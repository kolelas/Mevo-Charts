/**
 * MEVO Charts — Batch 6: Reusable Market Scanner Orchestration Engine
 *
 * Reuses the existing MarketDataAdapter & ProviderRegistry without creating
 * a competing data pipeline. Supports incremental calculation caching,
 * duplicate-scan prevention, concurrency caps, AbortController cancellation,
 * per-instrument error isolation, and honest provider/data-quality tagging.
 */

import type { Bar, MarketType, SymbolMetadata, Timeframe } from '../../types/mevo';
import type { MarketDataAdapter } from '../marketData';
import { evaluateFilterGroup } from './filters';
import { computeScannerMetrics } from './metrics';
import { classifyMarketRegime, detectScanSignals, scoreScannerRow } from './regimeAndRanking';
import type {
  RankingProfile,
  ScanDefinition,
  ScannerResultRow,
  ScannerRunStatus,
  WatchlistRecord,
} from './types';

interface CacheEntry {
  sig: string;
  row: ScannerResultRow;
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
  }): { targets: SymbolMetadata[]; totalCatalogCount: number; universeLabel: string } {
    const { adapter, scan, activeMarket, watchlists, favorites, previousRowKeys = [] } = params;
    const targets: SymbolMetadata[] = [];
    const seen = new Set<string>();
    const addMeta = (m: SymbolMetadata | undefined) => {
      if (!m) return;
      const key = `${m.marketType}:${m.symbol}`;
      if (seen.has(key)) return;
      seen.add(key);
      targets.push(m);
    };

    let totalCatalogCount = 0;
    let universeLabel = '';

    const pushMarketTop = (mkt: MarketType) => {
      const cat = adapter.getSymbolCatalog(mkt);
      totalCatalogCount += cat.length;
      const isLive = mkt === 'spot' || mkt === 'usdm' || mkt === 'coinm';
      // Prioritize highest-volume tickers (or trading status) so resource cap surfaces active instruments
      const scored = cat
        .filter((s) => s.status === 'TRADING' || mkt === 'synthetic')
        .map((s) => {
          const tk = isLive ? adapter.getTicker24h(mkt, s.symbol) : null;
          return { meta: s, vol: tk?.quoteVolume ?? tk?.baseVolume ?? tk?.volume ?? 0 };
        })
        .sort((a, b) => b.vol - a.vol);
      for (const item of scored) addMeta(item.meta);
    };

    if (scan.universeMode === 'watchlist' && scan.watchlistId) {
      const wl = watchlists.find((w) => w.id === scan.watchlistId);
      universeLabel = wl ? `Watchlist: ${wl.name}` : 'Watchlist';
      if (wl) {
        totalCatalogCount = wl.items.length;
        for (const it of wl.items) {
          addMeta(
            adapter.resolveSymbolMeta(it.symbol, it.marketType) || {
              symbol: it.symbol,
              pair: it.symbol,
              name: it.symbol,
              marketType: it.marketType === 'csv' ? 'spot' : it.marketType,
              baseAsset: it.symbol,
              quoteAsset: 'QUOTE',
              contractType: it.marketType === 'synthetic' ? 'SYNTHETIC' : 'SPOT',
              status: 'TRADING',
              pricePrecision: 2,
              quantityPrecision: 3,
              exchange: it.marketType.toUpperCase(),
            }
          );
        }
      }
    } else if (scan.universeMode === 'favorites') {
      universeLabel = 'Favorites';
      totalCatalogCount = favorites.length;
      for (const fk of favorites) {
        const [mktStr, sym] = fk.includes(':') ? fk.split(':') : [activeMarket, fk];
        const mkt = mktStr as MarketType;
        if (!sym) continue;
        addMeta(adapter.resolveSymbolMeta(sym, mkt));
      }
    } else if (scan.universeMode === 'custom_symbols') {
      universeLabel = 'Custom Symbols';
      const list = scan.customSymbols.filter(Boolean);
      totalCatalogCount = list.length;
      const mkt = scan.marketTypes[0] || activeMarket;
      for (const sym of list) {
        addMeta(adapter.resolveSymbolMeta(sym.toUpperCase(), mkt));
      }
    } else if (scan.universeMode === 'previous_scan') {
      universeLabel = 'Previous Scan';
      totalCatalogCount = previousRowKeys.length;
      for (const k of previousRowKeys) {
        const [mktStr, sym] = k.split(':');
        if (sym) addMeta(adapter.resolveSymbolMeta(sym, mktStr as MarketType));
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

    const capped = targets.slice(0, Math.max(1, Math.min(120, scan.maxSymbols || 40)));
    return { targets: capped, totalCatalogCount, universeLabel };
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
  }): Promise<{
    rows: ScannerResultRow[];
    totalCatalogCount: number;
    universeLabel: string;
    status: ScannerRunStatus;
  }> {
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
        return { rows: [], totalCatalogCount: 0, universeLabel: '', status: this.getStatus() };
      }

      const { targets, totalCatalogCount, universeLabel } = this.resolveUniverse({
        adapter,
        scan,
        activeMarket,
        watchlists,
        favorites,
        previousRowKeys,
      });

      this.status.total = targets.length;
      this.status.message = `Preparing benchmark ${scan.benchmarkSymbol}…`;
      onProgress?.(this.getStatus());

      // Load benchmark bars once for relative strength & correlation
      const benchMarket: MarketType =
        activeMarket === 'synthetic' || targets[0]?.marketType === 'synthetic' ? 'synthetic' : 'spot';
      const benchSym = benchMarket === 'synthetic' ? 'SYNTH-BTC' : scan.benchmarkSymbol.toUpperCase();
      let benchmarkBars = adapter.getBars(benchSym, scan.timeframe, 220, benchMarket);
      if (
        scan.loadHistoricalBars &&
        benchmarkBars.length < 25 &&
        (benchMarket === 'spot' || benchMarket === 'usdm' || benchMarket === 'coinm')
      ) {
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

      const rows: ScannerResultRow[] = [];
      const concurrency = 4;
      let cursor = 0;

      const processOne = async (meta: SymbolMetadata) => {
        if (ctrl.signal.aborted) return;
        const key = `${meta.marketType}:${meta.symbol}`;
        const isLive = meta.marketType === 'spot' || meta.marketType === 'usdm' || meta.marketType === 'coinm';
        try {
          let bars = adapter.getBars(meta.symbol, scan.timeframe, 240, meta.marketType);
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
            htfBars = adapter.getBars(meta.symbol, scan.higherTimeframe as Timeframe, 120, meta.marketType);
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
          const trades = isLive ? adapter.getTrades(meta.symbol, meta.marketType) : [];
          const orderBook = isLive ? adapter.getLiveOrderBookState(meta.symbol, meta.marketType) : null;

          const lastBar = bars[bars.length - 1];
          const cacheSig = [
            scan.timeframe,
            scan.higherTimeframe || 'none',
            scan.lookbackBars,
            bars.length,
            lastBar?.t ?? 0,
            lastBar?.c ?? 0,
            ticker?.lastPrice ?? 0,
            trades.length,
            orderBook?.lastUpdateId ?? 0,
            benchmarkBars.length,
            JSON.stringify(scan.filterGroup),
            JSON.stringify(scan.rankingWeights),
          ].join('|');

          const cached = this.metricCache.get(key);
          if (cached && cached.sig === cacheSig) {
            this.status.cachedHitCount++;
            rows.push(cached.row);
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
            nowMs: Date.now(),
            isLiveFeed: isLive,
          });

          const regimeAssessment = classifyMarketRegime(metrics, Date.now());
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
            lastUpdatedMs: Date.now(),
          };

          // Bound cache memory
          if (this.metricCache.size > 400) {
            const firstKey = this.metricCache.keys().next().value;
            if (firstKey) this.metricCache.delete(firstKey);
          }
          this.metricCache.set(key, { sig: cacheSig, row });
          rows.push(row);
        } catch (err) {
          this.status.errorCount++;
          const msg = err instanceof Error ? err.message : 'Instrument scan failed';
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
              nowMs: Date.now(),
              isLiveFeed: isLive,
            }),
            regimeAssessment: {
              regime: 'transition',
              label: 'Unavailable',
              evidenceScore: 0,
              timeframe: scan.timeframe,
              calculatedAtMs: Date.now(),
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
            lastUpdatedMs: Date.now(),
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
            }
          })()
        );
      }
      await Promise.all(workers);

      rows.sort((a, b) => b.score.overallScore - a.score.overallScore);

      this.status.cancelled = ctrl.signal.aborted;
      this.status.message = ctrl.signal.aborted
        ? `Cancelled at ${this.status.completed}/${targets.length}.`
        : `Completed ${rows.length} instruments (${this.status.cachedHitCount} cached, ${this.status.errorCount} errors).`;
      this.status.lastRunAtMs = Date.now();
      return { rows, totalCatalogCount, universeLabel, status: this.getStatus() };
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
