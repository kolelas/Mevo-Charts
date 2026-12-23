/**
 * MEVO Charts — Batch 6: Reusable Market Scanner Orchestration Engine
 *
 * Reuses the existing MarketDataAdapter & ProviderRegistry without creating
 * a competing data pipeline. Supports deterministic full-series caching,
 * duplicate-scan prevention, chunked non-blocking execution, AbortController
 * cancellation, per-instrument error isolation, honest provider/provenance
 * tagging, and explicit unresolved/exclusion accounting.
 */

import type {
  Bar,
  DataProvenanceKind,
  LiveOrderBookState,
  MarketType,
  NormalizedTrade,
  SymbolMetadata,
  Timeframe,
} from '../../types/mevo';
import type { MarketDataAdapter } from '../marketData';
import { TF_MS } from '../timeframes';
import { evaluateFilterGroup } from './filters';
import { computeDataQualityScore, computeScannerMetrics, resolveDataStatus } from './metrics';
import { classifyMarketRegime, detectScanSignals, scoreScannerRow } from './regimeAndRanking';
import type {
  RankingProfile,
  ScanDefinition,
  ScannerExcludedReasons,
  ScannerProviderId,
  ScannerResultRow,
  ScannerRunResult,
  ScannerRunStatus,
  ScannerUnresolvedEntry,
  WatchlistRecord,
} from './types';

interface CacheEntry {
  sig: string;
  row: ScannerResultRow;
}

// Reusable DataView for zero-allocation deterministic 64-bit IEEE-754 hashing
const _hashBuf = new ArrayBuffer(8);
const _hashView = new DataView(_hashBuf);

function mixFnvFloat(acc: { h1: number; h2: number }, val: number): void {
  _hashView.setFloat64(0, Number.isFinite(val) ? val : 0, true);
  const lo = _hashView.getUint32(0, true);
  const hi = _hashView.getUint32(4, true);
  acc.h1 = Math.imul(acc.h1 ^ lo, 16777619) >>> 0;
  acc.h2 = Math.imul(acc.h2 ^ hi, 16777619) >>> 0;
}

function mixFnvStr(acc: { h1: number; h2: number }, str: string): void {
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    acc.h1 = Math.imul(acc.h1 ^ code, 16777619) >>> 0;
    acc.h2 = Math.imul(acc.h2 ^ (code + i), 16777619) >>> 0;
  }
}

function fingerprintBars(bars: Bar[]): string {
  const acc = { h1: 2166136261, h2: 33554467 };
  mixFnvFloat(acc, bars.length);
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    mixFnvFloat(acc, b.t);
    mixFnvFloat(acc, b.o);
    mixFnvFloat(acc, b.h);
    mixFnvFloat(acc, b.l);
    mixFnvFloat(acc, b.c);
    mixFnvFloat(acc, b.v);
    mixFnvFloat(acc, b.buyVol);
    mixFnvFloat(acc, b.isClosed === false ? 0 : 1);
    mixFnvFloat(acc, b.isResampled ? 1 : 0);
    if (b.sourceLayer) mixFnvStr(acc, b.sourceLayer);
  }
  return `${bars.length}:${acc.h1.toString(36)}_${acc.h2.toString(36)}`;
}

function fingerprintTrades(trades: NormalizedTrade[]): string {
  if (!trades.length) return '0';
  const acc = { h1: 2166136261, h2: 33554467 };
  mixFnvFloat(acc, trades.length);
  mixFnvStr(acc, String(trades[0]?.id ?? ''));
  mixFnvStr(acc, String(trades[trades.length - 1]?.id ?? ''));
  for (let i = 0; i < trades.length; i++) {
    const t = trades[i];
    mixFnvFloat(acc, t.eventTimeMs);
    mixFnvFloat(acc, t.price);
    mixFnvFloat(acc, t.qty);
    mixFnvFloat(acc, t.aggressorSide === 'BUY' ? 1 : 2);
  }
  return `${trades.length}:${acc.h1.toString(36)}_${acc.h2.toString(36)}`;
}

function fingerprintOrderBook(ob: LiveOrderBookState | null): string {
  if (!ob) return 'none';
  const acc = { h1: 2166136261, h2: 33554467 };
  mixFnvFloat(acc, ob.lastUpdateId ?? -1);
  mixFnvFloat(acc, ob.receiptTimeMs ?? 0);
  mixFnvFloat(acc, ob.spreadBps);
  mixFnvFloat(acc, ob.bidDepthTotal);
  mixFnvFloat(acc, ob.askDepthTotal);
  mixFnvFloat(acc, ob.depthImbalancePct);
  mixFnvFloat(acc, ob.quality.isSynthetic ? 1 : 0);
  const topBids = ob.bids.slice(0, 3);
  const topAsks = ob.asks.slice(0, 3);
  for (const l of topBids) {
    mixFnvFloat(acc, l.px);
    mixFnvFloat(acc, l.sz);
  }
  for (const l of topAsks) {
    mixFnvFloat(acc, l.px);
    mixFnvFloat(acc, l.sz);
  }
  return `${acc.h1.toString(36)}_${acc.h2.toString(36)}`;
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function buildCsvMetadata(symbol: string): SymbolMetadata {
  return {
    symbol,
    pair: symbol,
    name: `${symbol} (Local CSV/JSON)`,
    marketType: 'csv',
    baseAsset: symbol,
    quoteAsset: 'IMPORTED',
    contractType: 'IMPORTED',
    status: 'STATIC_FILE',
    pricePrecision: 4,
    quantityPrecision: 4,
    exchange: 'USER-FILE',
  };
}

function buildUnresolvedRow(params: {
  symbol: string;
  marketType: MarketType;
  reason: string;
  scan: ScanDefinition;
  nowMs: number;
}): ScannerResultRow {
  const { symbol, marketType, reason, scan, nowMs } = params;
  const key = `${marketType}:${symbol}`;
  const unresolvedMeta: SymbolMetadata = {
    symbol,
    pair: symbol,
    name: `${symbol} (Unresolved)`,
    marketType,
    baseAsset: symbol,
    quoteAsset: 'UNRESOLVED',
    contractType: 'UNRESOLVED',
    status: 'UNRESOLVED',
    pricePrecision: 4,
    quantityPrecision: 4,
    exchange: 'UNRESOLVED',
  };
  const metrics = computeScannerMetrics({
    meta: unresolvedMeta,
    timeframe: scan.timeframe,
    higherTimeframe: scan.higherTimeframe,
    bars: [],
    htfBars: [],
    ticker: null,
    trades: [],
    orderBook: null,
    benchmarkBars: [],
    lookbackBars: scan.lookbackBars,
    nowMs,
    isLiveFeed: false,
    providerId: 'unknown',
    provenance: 'unavailable',
    isUnresolved: true,
  });

  return {
    key,
    metrics,
    regimeAssessment: {
      regime: 'transition',
      label: 'Unresolved',
      evidenceScore: 0,
      timeframe: scan.timeframe,
      calculatedAtMs: nowMs,
      inputsUsed: {},
      supportingFactors: [],
      conflictingFactors: [reason],
      explanation: `Unresolved instrument ${symbol} (${marketType}): ${reason}`,
      dataQuality: 'unavailable',
      isUncertain: true,
    },
    signals: [],
    score: {
      overallScore: 0,
      coveragePct: 0,
      factors: [],
      positiveDrivers: [],
      negativeDrivers: [],
      missingEvidence: [reason],
      limitations: ['Instrument metadata could not be resolved in active provider catalogs.'],
      disclaimer: 'Heuristic weighted ranking score (0–100), NOT a calibrated probability of profit.',
    },
    matchedFilters: false,
    matchedFilterReasons: [],
    lastUpdatedMs: nowMs,
    error: reason,
    isUnresolved: true,
    unresolvedReason: reason,
  };
}

export class MarketScannerEngine {
  private abortCtrl: AbortController | null = null;
  private running = false;
  private metricCache = new Map<string, CacheEntry>();
  private lastRunBarsByKey = new Map<string, Bar[]>();
  private status: ScannerRunStatus = {
    running: false,
    progressPct: 0,
    completed: 0,
    total: 0,
    message: 'Idle',
    cancelled: false,
    lastRunAtMs: null,
    lastError: null,
    skippedCount: 0,
    errorCount: 0,
    cachedHitCount: 0,
  };

  public getStatus(): ScannerRunStatus {
    return { ...this.status };
  }

  public isRunning(): boolean {
    return this.running;
  }

  public cancel(): void {
    if (this.abortCtrl) {
      this.abortCtrl.abort();
    }
  }

  public clearCache(): void {
    this.metricCache.clear();
  }

  public getLoadedBarsForKey(key: string): Bar[] {
    return this.lastRunBarsByKey.get(key) || [];
  }

  public resolveUniverse(params: {
    adapter: MarketDataAdapter;
    scan: ScanDefinition;
    activeMarket: MarketType;
    watchlists: WatchlistRecord[];
    favorites: string[];
    previousRowKeys?: string[];
  }): {
    targets: SymbolMetadata[];
    totalCatalogCount: number;
    eligibleCount: number;
    excludedReasons: ScannerExcludedReasons;
    unresolvedSymbols: ScannerUnresolvedEntry[];
    universeLabel: string;
  } {
    const { adapter, scan, activeMarket, watchlists, favorites, previousRowKeys = [] } = params;
    const targets: SymbolMetadata[] = [];
    const seen = new Set<string>();
    const excludedReasons: ScannerExcludedReasons = {
      nonTrading: 0,
      unresolved: 0,
      duplicate: 0,
      cappedByLimit: 0,
    };
    const unresolvedSymbols: ScannerUnresolvedEntry[] = [];
    const unresolvedSeen = new Set<string>();

    const addResolved = (m: SymbolMetadata): void => {
      const key = `${m.marketType}:${m.symbol}`;
      if (seen.has(key)) {
        excludedReasons.duplicate++;
        return;
      }
      seen.add(key);
      targets.push(m);
    };

    const recordUnresolved = (symbol: string, marketType: MarketType, reason: string): void => {
      const key = `${marketType}:${symbol}`;
      if (unresolvedSeen.has(key) || seen.has(key)) {
        excludedReasons.duplicate++;
        return;
      }
      unresolvedSeen.add(key);
      excludedReasons.unresolved++;
      unresolvedSymbols.push({ symbol, marketType, reason });
    };

    const resolveMetaOrCsv = (rawSymbol: string, mkt: MarketType): SymbolMetadata | undefined => {
      const sym = rawSymbol.trim().toUpperCase();
      if (!sym) return undefined;
      if (mkt === 'csv') {
        return adapter.customSeries[sym]?.length || adapter.customSeries[rawSymbol]?.length
          ? buildCsvMetadata(sym)
          : undefined;
      }
      if (mkt === 'synthetic') {
        return adapter.getSymbolCatalog('synthetic').find((s) => s.symbol === sym);
      }
      const catalogHit = adapter.resolveSymbolMeta(sym, mkt);
      if (catalogHit) return catalogHit;
      if (adapter.customSeries[sym]?.length || adapter.customSeries[rawSymbol]?.length) {
        return buildCsvMetadata(sym);
      }
      return undefined;
    };

    let totalCatalogCount = 0;
    let universeLabel = '';

    const pushMarketTop = (mkt: MarketType) => {
      if (mkt === 'csv') {
        const csvSyms = Object.keys(adapter.customSeries).filter((k) => adapter.customSeries[k]?.length);
        totalCatalogCount += csvSyms.length;
        for (const sym of csvSyms) {
          addResolved(buildCsvMetadata(sym.toUpperCase()));
        }
        return;
      }
      const cat = adapter.getSymbolCatalog(mkt);
      totalCatalogCount += cat.length;
      const isLive = mkt === 'spot' || mkt === 'usdm' || mkt === 'coinm';
      const trading: Array<{ meta: SymbolMetadata; vol: number }> = [];
      for (const s of cat) {
        if (s.status !== 'TRADING' && mkt !== 'synthetic') {
          excludedReasons.nonTrading++;
          continue;
        }
        const tk = isLive ? adapter.getTicker24h(mkt, s.symbol) : null;
        trading.push({ meta: s, vol: tk?.quoteVolume ?? tk?.baseVolume ?? tk?.volume ?? 0 });
      }
      trading.sort((a, b) => b.vol - a.vol);
      for (const item of trading) addResolved(item.meta);
    };

    if (scan.universeMode === 'watchlist' && scan.watchlistId) {
      const wl = watchlists.find((w) => w.id === scan.watchlistId);
      universeLabel = wl ? `Watchlist: ${wl.name}` : 'Watchlist';
      if (wl) {
        totalCatalogCount = wl.items.length;
        for (const it of wl.items) {
          const clean = it.symbol.trim().toUpperCase();
          if (!clean) continue;
          const resolved = resolveMetaOrCsv(clean, it.marketType);
          if (resolved) addResolved(resolved);
          else {
            recordUnresolved(
              clean,
              it.marketType,
              `Watchlist entry "${clean}" (${it.marketType.toUpperCase()}) not found in provider catalog or CSV imports.`
            );
          }
        }
      }
    } else if (scan.universeMode === 'favorites') {
      universeLabel = 'Favorites';
      totalCatalogCount = favorites.length;
      for (const fk of favorites) {
        const [mktStr, sym] = fk.includes(':') ? fk.split(':') : [activeMarket, fk];
        const mkt = mktStr as MarketType;
        if (!sym) continue;
        const clean = sym.trim().toUpperCase();
        const resolved = resolveMetaOrCsv(clean, mkt);
        if (resolved) addResolved(resolved);
        else {
          recordUnresolved(
            clean,
            mkt,
            `Favorite "${clean}" (${mkt.toUpperCase()}) not found in provider catalog.`
          );
        }
      }
    } else if (scan.universeMode === 'custom_symbols') {
      universeLabel = 'Custom Symbols';
      const list = scan.customSymbols.map((s) => s.trim().toUpperCase()).filter(Boolean);
      totalCatalogCount = list.length;
      const mkt = scan.marketTypes[0] || activeMarket;
      for (const sym of list) {
        const resolved = resolveMetaOrCsv(sym, mkt);
        if (resolved) addResolved(resolved);
        else {
          recordUnresolved(
            sym,
            mkt,
            `Custom symbol "${sym}" (${mkt.toUpperCase()}) not found in provider catalog.`
          );
        }
      }
    } else if (scan.universeMode === 'previous_scan') {
      universeLabel = 'Previous Scan';
      totalCatalogCount = previousRowKeys.length;
      for (const k of previousRowKeys) {
        const [mktStr, sym] = k.split(':');
        if (!sym) continue;
        const mkt = mktStr as MarketType;
        const clean = sym.trim().toUpperCase();
        const resolved = resolveMetaOrCsv(clean, mkt);
        if (resolved) addResolved(resolved);
        else {
          recordUnresolved(
            clean,
            mkt,
            `Previous scan symbol "${clean}" (${mkt.toUpperCase()}) unavailable in catalog.`
          );
        }
      }
    } else if (scan.universeMode === 'all_crypto_live') {
      universeLabel = 'All Live Crypto (Spot + USD-M + COIN-M)';
      pushMarketTop('spot');
      pushMarketTop('usdm');
      pushMarketTop('coinm');
    } else if (scan.universeMode === 'provider') {
      const mkts = scan.marketTypes.length ? scan.marketTypes : [activeMarket];
      universeLabel = `Providers: ${mkts.map((m) => m.toUpperCase()).join(', ')}`;
      for (const m of mkts) pushMarketTop(m);
    } else {
      universeLabel = `Active Market (${activeMarket.toUpperCase()})`;
      pushMarketTop(activeMarket);
    }

    const eligibleCount = targets.length;
    const rawMax = scan.maxSymbols;
    const hasCap = typeof rawMax === 'number' && Number.isFinite(rawMax) && rawMax > 0;
    const capped = hasCap ? targets.slice(0, Math.max(1, Math.floor(rawMax))) : targets;
    excludedReasons.cappedByLimit = Math.max(0, targets.length - capped.length);

    return {
      targets: capped,
      totalCatalogCount,
      eligibleCount,
      excludedReasons,
      unresolvedSymbols,
      universeLabel,
    };
  }

  public async runScan(params: {
    adapter: MarketDataAdapter;
    scan: ScanDefinition;
    activeMarket: MarketType;
    rankingProfile?: RankingProfile;
    watchlists: WatchlistRecord[];
    favorites: string[];
    previousRowKeys?: string[];
    onProgress?: (status: ScannerRunStatus) => void;
  }): Promise<ScannerRunResult> {
    if (this.running) {
      throw new Error('A scan is already running. Cancel or wait for it to finish.');
    }

    const { adapter, scan, activeMarket, rankingProfile, watchlists, favorites, previousRowKeys, onProgress } = params;
    const ctrl = new AbortController();
    this.abortCtrl = ctrl;
    this.running = true;
    this.lastRunBarsByKey.clear();

    const startedAt = Date.now();
    this.status = {
      running: true,
      progressPct: 2,
      completed: 0,
      total: 0,
      message: 'Syncing provider catalogs & 24h tickers…',
      cancelled: false,
      lastRunAtMs: startedAt,
      lastError: null,
      skippedCount: 0,
      errorCount: 0,
      cachedHitCount: 0,
    };
    onProgress?.(this.getStatus());

    try {
      // Warm symbol catalogs & live 24h tickers for requested live markets
      const mktsToWarm = new Set<MarketType>(
        scan.universeMode === 'all_crypto_live'
          ? ['spot', 'usdm', 'coinm']
          : scan.universeMode === 'active_market'
            ? [activeMarket]
            : scan.marketTypes.length
              ? scan.marketTypes
              : [activeMarket]
      );
      if (scan.universeMode === 'watchlist' && scan.watchlistId) {
        const wl = watchlists.find((w) => w.id === scan.watchlistId);
        if (wl) {
          for (const it of wl.items) mktsToWarm.add(it.marketType);
        }
      }
      if (scan.universeMode === 'favorites') {
        for (const fk of favorites) {
          if (fk.includes(':')) mktsToWarm.add(fk.split(':')[0] as MarketType);
        }
      }

      await Promise.all(
        Array.from(mktsToWarm)
          .filter((m) => m === 'spot' || m === 'usdm' || m === 'coinm')
          .map(async (m) => {
            await Promise.all([
              adapter.loadSymbolCatalog(m, false),
              adapter.loadTickers24h(m, false),
            ]);
          })
      );

      if (ctrl.signal.aborted) {
        this.status.cancelled = true;
        this.status.message = 'Scan cancelled.';
        return {
          rows: [],
          totalCatalogCount: 0,
          eligibleCount: 0,
          scannedCount: 0,
          excludedCount: 0,
          excludedReasons: { nonTrading: 0, unresolved: 0, duplicate: 0, cappedByLimit: 0 },
          unresolvedSymbols: [],
          coveragePct: 0,
          universeLabel: '',
          status: this.getStatus(),
        };
      }

      const {
        targets,
        totalCatalogCount,
        eligibleCount,
        excludedReasons,
        unresolvedSymbols,
        universeLabel,
      } = this.resolveUniverse({
        adapter,
        scan,
        activeMarket,
        watchlists,
        favorites,
        previousRowKeys,
      });

      this.status.total = targets.length;
      this.status.skippedCount =
        excludedReasons.nonTrading +
        excludedReasons.unresolved +
        excludedReasons.duplicate +
        excludedReasons.cappedByLimit;
      this.status.message = `Preparing benchmark ${scan.benchmarkSymbol}…`;
      onProgress?.(this.getStatus());

      // Load benchmark bars once for relative strength & correlation
      const benchMarket: MarketType =
        activeMarket === 'synthetic' || targets[0]?.marketType === 'synthetic' ? 'synthetic' : 'spot';
      const benchSym = benchMarket === 'synthetic' ? 'SYNTH-BTC' : scan.benchmarkSymbol.toUpperCase();
      let benchmarkBars = adapter.getBars(benchSym, scan.timeframe, 220, benchMarket);
      if (scan.loadHistoricalBars && benchmarkBars.length < 25 && benchMarket === 'spot') {
        try {
          const loaded = await adapter.ensureSeriesLoaded({
            symbol: benchSym,
            tf: scan.timeframe,
            marketType: benchMarket,
            includeArchive: false,
          });
          if (loaded) benchmarkBars = loaded.displayBars;
        } catch {
          // benchmark optional; relative strength simply stays null
        }
      }
      const benchmarkSig = fingerprintBars(benchmarkBars);
      const filterSig = JSON.stringify(scan.filterGroup);
      const weightsSig = JSON.stringify(scan.rankingWeights);
      const profileSig = `${rankingProfile?.id || 'default'}:${rankingProfile?.preferHighVolatility ? 1 : 0}`;

      const rows: ScannerResultRow[] = [];
      const concurrency = 4;
      let cursor = 0;

      const processOne = async (meta: SymbolMetadata) => {
        if (ctrl.signal.aborted) return;
        const key = `${meta.marketType}:${meta.symbol}`;
        const hasCsvSeries = Boolean(adapter.customSeries[meta.symbol]?.length) || meta.marketType === 'csv';
        const caps = adapter.getProviderCapabilities(hasCsvSeries ? 'csv' : meta.marketType);
        const isLive = Boolean(caps?.isLive && !hasCsvSeries);
        const providerId: ScannerProviderId = hasCsvSeries
          ? 'local-csv'
          : (caps?.providerId ?? 'unknown');

        try {
          let bars = adapter.getBars(
            meta.symbol,
            scan.timeframe,
            240,
            hasCsvSeries ? 'csv' : meta.marketType
          );
          if (scan.loadHistoricalBars && isLive && bars.length < 60 && !ctrl.signal.aborted) {
            const loaded = await adapter.ensureSeriesLoaded({
              symbol: meta.symbol,
              tf: scan.timeframe,
              marketType: meta.marketType,
              includeArchive: false,
            });
            if (loaded) bars = loaded.displayBars;
          }

          let htfBars: Bar[] = [];
          if (scan.higherTimeframe && !ctrl.signal.aborted) {
            htfBars = adapter.getBars(
              meta.symbol,
              scan.higherTimeframe as Timeframe,
              120,
              hasCsvSeries ? 'csv' : meta.marketType
            );
            if (scan.loadHistoricalBars && isLive && htfBars.length < 25) {
              const loadedHtf = await adapter.ensureSeriesLoaded({
                symbol: meta.symbol,
                tf: scan.higherTimeframe as Timeframe,
                marketType: meta.marketType,
                includeArchive: false,
              });
              if (loadedHtf) htfBars = loadedHtf.displayBars;
            }
          }

          if (bars.length > 0) this.lastRunBarsByKey.set(key, bars);

          const ticker = isLive ? adapter.getTicker24h(meta.marketType, meta.symbol) : null;
          const tickersUpdatedAtMs = isLive ? adapter.getTickersUpdatedAt(meta.marketType) : null;
          const feedDisconnected = adapter.mode === 'disconnected';
          const rawWsConnected =
            isLive && !feedDisconnected
              ? adapter.getMeta(meta.symbol, scan.timeframe, meta.marketType)?.wsConnected
              : undefined;
          const wsConnected: boolean | undefined = feedDisconnected
            ? false
            : typeof rawWsConnected === 'boolean'
              ? rawWsConnected
              : undefined;
          const trades = isLive ? adapter.getTrades(meta.symbol, meta.marketType) : [];
          const orderBook = isLive ? adapter.getLiveOrderBookState(meta.symbol, meta.marketType) : null;

          const provenance: DataProvenanceKind = adapter.resolveProvenance(
            bars,
            bars.length
              ? undefined
              : meta.marketType === 'synthetic'
                ? 'synthetic-research'
                : hasCsvSeries
                  ? 'imported-historical'
                  : ticker
                    ? 'exchange-observed'
                    : 'unavailable'
          );

          const cacheSig = [
            providerId,
            provenance,
            meta.marketType,
            meta.status,
            isLive ? 1 : 0,
            feedDisconnected ? 1 : 0,
            wsConnected === true ? '1' : wsConnected === false ? '0' : 'u',
            tickersUpdatedAtMs ?? -1,
            scan.timeframe,
            scan.higherTimeframe || 'none',
            scan.benchmarkSymbol,
            scan.lookbackBars,
            fingerprintBars(bars),
            fingerprintBars(htfBars),
            ticker?.lastPrice ?? 0,
            ticker?.priceChangePercent ?? 0,
            ticker?.quoteVolume ?? 0,
            ticker?.baseVolume ?? 0,
            fingerprintTrades(trades),
            fingerprintOrderBook(orderBook),
            benchmarkSig,
            profileSig,
            filterSig,
            weightsSig,
          ].join('|');

          const nowMs = Date.now();
          const cached = this.metricCache.get(key);
          if (cached && cached.sig === cacheSig) {
            this.status.cachedHitCount++;
            // Refresh LRU recency
            this.metricCache.delete(key);
            this.metricCache.set(key, cached);

            // Re-evaluate time-dependent freshness, dataStatus, dataQualityScore & conditional scoring/filtering
            const prevRow = cached.row;
            const prevMetrics = prevRow.metrics;
            const lastBar = bars.length ? bars[bars.length - 1] : null;
            const stepMs = TF_MS[scan.timeframe] || 3_600_000;
            const newFreshnessMs =
              tickersUpdatedAtMs != null && Number.isFinite(tickersUpdatedAtMs)
                ? Math.max(0, nowMs - tickersUpdatedAtMs)
                : lastBar
                  ? Math.max(0, nowMs - lastBar.t)
                  : null;
            const newIsDevelopingBar = Boolean(
              lastBar && (lastBar.isClosed === false || nowMs - lastBar.t < stepMs)
            );
            const newDataStatus = resolveDataStatus({
              meta,
              timeframe: scan.timeframe,
              higherTimeframe: scan.higherTimeframe,
              bars,
              htfBars,
              ticker,
              trades,
              orderBook,
              benchmarkBars,
              lookbackBars: scan.lookbackBars,
              nowMs,
              isLiveFeed: isLive,
              providerId,
              provenance,
              tickersUpdatedAtMs,
              wsConnected,
              feedDisconnected,
            });
            const newQualityScore = computeDataQualityScore({
              dataStatus: newDataStatus,
              barCount: prevMetrics.barCount,
              missingBarCount: prevMetrics.missingBarCount,
              cvdVerified: prevMetrics.cvdVerified,
              isResampled: prevMetrics.isResampled,
            });

            const refreshedMetrics = {
              ...prevMetrics,
              freshnessMs: newFreshnessMs,
              isDevelopingBar: newIsDevelopingBar,
              dataStatus: newDataStatus,
              dataQualityScore: newQualityScore,
            };
            const refreshedRegime = {
              ...prevRow.regimeAssessment,
              calculatedAtMs: nowMs,
              dataQuality: newDataStatus,
            };

            const statusOrQualityChanged =
              newDataStatus !== prevMetrics.dataStatus ||
              newQualityScore !== prevMetrics.dataQualityScore ||
              newIsDevelopingBar !== prevMetrics.isDevelopingBar;

            const refreshedScore = statusOrQualityChanged
              ? scoreScannerRow(
                  refreshedMetrics,
                  scan.rankingWeights,
                  Boolean(rankingProfile?.preferHighVolatility)
                )
              : prevRow.score;
            const refreshedFilter =
              newDataStatus !== prevMetrics.dataStatus || newQualityScore !== prevMetrics.dataQualityScore
                ? evaluateFilterGroup(refreshedMetrics, scan.filterGroup)
                : { matched: prevRow.matchedFilters, reasons: prevRow.matchedFilterReasons };

            rows.push({
              ...prevRow,
              metrics: refreshedMetrics,
              regimeAssessment: refreshedRegime,
              score: refreshedScore,
              matchedFilters: refreshedFilter.matched,
              matchedFilterReasons: refreshedFilter.reasons,
              lastUpdatedMs: nowMs,
            });
            return;
          }

          const metrics = computeScannerMetrics({
            meta,
            timeframe: scan.timeframe,
            higherTimeframe: scan.higherTimeframe,
            bars,
            htfBars,
            ticker,
            trades,
            orderBook,
            benchmarkBars,
            lookbackBars: scan.lookbackBars,
            nowMs,
            isLiveFeed: isLive,
            providerId,
            provenance,
            tickersUpdatedAtMs,
            wsConnected,
            feedDisconnected,
          });

          const regimeAssessment = classifyMarketRegime(metrics, nowMs);
          metrics.regime = regimeAssessment.regime;
          metrics.regimeEvidenceScore = regimeAssessment.evidenceScore;

          const signals = detectScanSignals(metrics);
          const score = scoreScannerRow(
            metrics,
            scan.rankingWeights,
            Boolean(rankingProfile?.preferHighVolatility)
          );
          const filterRes = evaluateFilterGroup(metrics, scan.filterGroup);

          const row: ScannerResultRow = {
            key,
            metrics,
            regimeAssessment,
            signals,
            score,
            matchedFilters: filterRes.matched,
            matchedFilterReasons: filterRes.reasons,
            lastUpdatedMs: nowMs,
          };

          // Bound cache memory cleanly
          if (this.metricCache.size > 800) {
            const firstKey = this.metricCache.keys().next().value;
            if (firstKey) this.metricCache.delete(firstKey);
          }
          this.metricCache.set(key, { sig: cacheSig, row });
          rows.push(row);
        } catch (err) {
          this.status.errorCount++;
          const msg = err instanceof Error ? err.message : 'Instrument scan failed';
          const nowMs = Date.now();
          rows.push({
            key,
            metrics: computeScannerMetrics({
              meta,
              timeframe: scan.timeframe,
              higherTimeframe: scan.higherTimeframe,
              bars: [],
              htfBars: [],
              ticker: null,
              trades: [],
              orderBook: null,
              benchmarkBars: [],
              lookbackBars: scan.lookbackBars,
              nowMs,
              isLiveFeed: isLive,
              providerId,
              provenance: 'unavailable',
            }),
            regimeAssessment: {
              regime: 'transition',
              label: 'Unavailable',
              evidenceScore: 0,
              timeframe: scan.timeframe,
              calculatedAtMs: nowMs,
              inputsUsed: {},
              supportingFactors: [],
              conflictingFactors: [msg],
              explanation: `Error loading ${meta.symbol}: ${msg}`,
              dataQuality: 'unavailable',
              isUncertain: true,
            },
            signals: [],
            score: {
              overallScore: 0,
              coveragePct: 0,
              factors: [],
              positiveDrivers: [],
              negativeDrivers: [],
              missingEvidence: [msg],
              limitations: ['Instrument scan error isolated.'],
              disclaimer: 'Heuristic weighted ranking score (0–100), NOT a calibrated probability of profit.',
            },
            matchedFilters: false,
            matchedFilterReasons: [],
            lastUpdatedMs: nowMs,
            error: msg,
          });
        } finally {
          this.status.completed++;
          this.status.progressPct = Math.round((this.status.completed / Math.max(1, targets.length)) * 100);
          this.status.message = `Scanned ${this.status.completed}/${targets.length}: ${meta.symbol}`;
          onProgress?.(this.getStatus());
        }
      };

      const workers: Promise<void>[] = [];
      for (let w = 0; w < Math.min(concurrency, targets.length); w++) {
        workers.push(
          (async () => {
            while (cursor < targets.length && !ctrl.signal.aborted) {
              const idx = cursor++;
              await processOne(targets[idx]);
              // Chunked cooperative yield so large scans never lock UI or delay cancel
              if ((idx + 1) % 8 === 0 && !ctrl.signal.aborted) {
                await yieldToEventLoop();
              }
            }
          })()
        );
      }
      await Promise.all(workers);

      rows.sort((a, b) => b.score.overallScore - a.score.overallScore);

      // Append explicit unresolved rows (never fabricated as TRADING, always excluded from breadth/matches)
      const nowEnd = Date.now();
      for (const unres of unresolvedSymbols) {
        rows.push(
          buildUnresolvedRow({
            symbol: unres.symbol,
            marketType: unres.marketType,
            reason: unres.reason,
            scan,
            nowMs: nowEnd,
          })
        );
      }

      const resolvedScannedCount = rows.filter((r) => !r.isUnresolved).length;
      const excludedCount =
        excludedReasons.nonTrading +
        excludedReasons.unresolved +
        excludedReasons.duplicate +
        excludedReasons.cappedByLimit;
      const coveragePct =
        totalCatalogCount > 0
          ? Math.min(100, (resolvedScannedCount / totalCatalogCount) * 100)
          : 0;

      this.status.cancelled = ctrl.signal.aborted;
      this.status.message = ctrl.signal.aborted
        ? `Cancelled at ${this.status.completed}/${targets.length}.`
        : `Completed ${resolvedScannedCount} instruments (${this.status.cachedHitCount} cached, ${this.status.errorCount} errors${unresolvedSymbols.length ? `, ${unresolvedSymbols.length} unresolved` : ''}).`;
      this.status.lastRunAtMs = nowEnd;

      return {
        rows,
        totalCatalogCount,
        eligibleCount,
        scannedCount: resolvedScannedCount,
        excludedCount,
        excludedReasons,
        unresolvedSymbols,
        coveragePct,
        universeLabel,
        status: this.getStatus(),
      };
    } catch (err) {
      this.status.lastError = err instanceof Error ? err.message : 'Scan failed';
      this.status.message = this.status.lastError;
      throw err;
    } finally {
      this.running = false;
      this.status.running = false;
      this.abortCtrl = null;
      onProgress?.(this.getStatus());
    }
  }
}

export const marketScannerEngine = new MarketScannerEngine();
