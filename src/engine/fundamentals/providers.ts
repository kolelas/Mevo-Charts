// src/engine/fundamentals/providers.ts
// MEVO CHARTS — Multi-Asset Fundamental Intelligence Data Providers

import {
  FundamentalRecord,
  LiveFundingProvenance,
  CryptoFundamentals,
  ForexMacroFundamentals,
  EquityFundamentals,
  CommoditiesFuturesFundamentals,
  SyntheticFundamentals,
} from './types';

export interface FxPairFundamentalContext {
  baseCurrency: string;
  quoteCurrency: string;
  baseRecord?: FundamentalRecord;
  quoteRecord?: FundamentalRecord;
  rateDifferentialBps?: number;
  note: string;
}

export type LiveFundingStatus =
  | 'idle'
  | 'live'
  | 'cached_fresh'
  | 'stale'
  | 'unavailable'
  | 'error';

export interface LiveFundingHealth {
  lastFetchedMs: number;
  lastAttemptMs: number | null;
  error: string | null;
  status: LiveFundingStatus;
  updatedCount: number;
}

export interface FundingDisplayState {
  state: LiveFundingProvenance;
  badgeText: string;
  cardTitle: string;
  subText: string;
  footerLabel: string;
  footerValue: string;
  syncNotice: string | null;
  showWarning: boolean;
  warningPrefix: string;
  warningMessage: string | null;
  isLiveGreen: boolean;
}

function parseUpstreamFundingTs(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : null;
}

/**
 * Returns true when an ISO date string (YYYY-MM-DD or full ISO timestamp) precedes the start of
 * the current UTC day, preventing historical baseline schedule dates from displaying as upcoming.
 */
export function isSnapshotDatePast(dateStr: string | undefined | null, nowMs: number = Date.now()): boolean {
  if (!dateStr || typeof dateStr !== 'string') return false;
  const trimmed = dateStr.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  const parsed = match
    ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    : Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return false;
  const nowDate = new Date(nowMs);
  const todayUtcMs = Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), nowDate.getUTCDate());
  return parsed < todayUtcMs;
}

export function describeFundingDisplayState(
  record: FundamentalRecord,
  fundingStatus: LiveFundingHealth
): FundingDisplayState {
  const hasTimestamp =
    typeof record.liveFundingUpdatedMs === 'number' &&
    Number.isFinite(record.liveFundingUpdatedMs) &&
    record.liveFundingUpdatedMs > 0;
  const shortTime = hasTimestamp
    ? new Date(record.liveFundingUpdatedMs!).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : null;
  const fullTime = hasTimestamp
    ? new Date(record.liveFundingUpdatedMs!).toLocaleString()
    : null;
  const clockTime = hasTimestamp
    ? new Date(record.liveFundingUpdatedMs!).toLocaleTimeString()
    : null;
  const err = record.liveFundingError || (record.liveFundingProvenance !== 'live_verified' ? fundingStatus.error : null);
  const prov: LiveFundingProvenance = record.liveFundingProvenance ?? 'baseline_snapshot';
  const rate8h =
    record.crypto?.fundingRate8h != null
      ? `${(record.crypto.fundingRate8h * 100).toFixed(4)}%`
      : '—';
  const hasNumericFunding =
    record.crypto?.fundingRateAnnualizedPct !== undefined ||
    record.crypto?.fundingRate8h !== undefined;

  if (!hasNumericFunding || prov === 'unavailable') {
    return {
      state: 'unavailable',
      badgeText: 'Funding Unavailable',
      cardTitle: 'Funding Unavailable',
      subText: `8h: ${rate8h} · Unavailable`,
      footerLabel: 'Last Funding Update',
      footerValue: hasTimestamp ? `${clockTime} (Unavailable)` : 'Unavailable',
      syncNotice: hasTimestamp ? `Last upstream update ${fullTime} (unavailable)` : null,
      showWarning: true,
      warningPrefix: 'Funding data unavailable: ',
      warningMessage: err || 'No usable funding rate data is currently available.',
      isLiveGreen: false,
    };
  }

  if (prov === 'live_verified' && hasTimestamp) {
    return {
      state: 'live_verified',
      badgeText: `Live Funding (${shortTime})`,
      cardTitle: 'Live Funding (Annualized)',
      subText: `8h: ${rate8h} · Live ${shortTime}`,
      footerLabel: 'Last Upstream Funding Update',
      footerValue: clockTime!,
      syncNotice: `Upstream verified ${fullTime}`,
      showWarning: false,
      warningPrefix: '',
      warningMessage: null,
      isLiveGreen: true,
    };
  }

  if (prov === 'cached_fresh' && hasTimestamp) {
    return {
      state: 'cached_fresh',
      badgeText: `Cached Funding (${shortTime})`,
      cardTitle: 'Cached Funding (Annualized)',
      subText: `8h: ${rate8h} · Cached ${shortTime}`,
      footerLabel: 'Last Upstream Funding Update',
      footerValue: `${clockTime} (Cached)`,
      syncNotice: `Served from fresh cache · Upstream ${fullTime}`,
      showWarning: false,
      warningPrefix: '',
      warningMessage: null,
      isLiveGreen: false,
    };
  }

  if (prov === 'stale_live') {
    return {
      state: 'stale_live',
      badgeText: hasTimestamp ? `Stale Funding (${shortTime})` : 'Stale Funding',
      cardTitle: 'Stale Funding (Ann.)',
      subText: hasTimestamp ? `8h: ${rate8h} · Stale ${shortTime}` : `8h: ${rate8h} · Stale`,
      footerLabel: 'Last Upstream Funding Update',
      footerValue: hasTimestamp ? `${clockTime} (Stale)` : 'Unavailable',
      syncNotice: hasTimestamp ? `Last verified upstream update ${fullTime} (stale)` : 'Stale funding data (upstream timestamp unavailable)',
      showWarning: true,
      warningPrefix: 'Showing last known live funding (stale): ',
      warningMessage: err || 'Upstream funding feed is degraded or incomplete.',
      isLiveGreen: false,
    };
  }

  // Historical baseline snapshot
  const offline = Boolean(err);
  return {
    state: 'baseline_snapshot',
    badgeText: offline ? 'Funding Feed Offline — Baseline' : 'Funding: Baseline Snapshot',
    cardTitle: 'Baseline Funding (Annualized)',
    subText: offline ? `8h: ${rate8h} · Baseline (Feed offline)` : `8h: ${rate8h} · Baseline Snapshot`,
    footerLabel: 'Last Upstream Funding Update',
    footerValue: offline ? 'Unavailable (Baseline shown)' : 'Never (Baseline shown)',
    syncNotice: null,
    showWarning: offline,
    warningPrefix: 'Showing historical baseline funding: ',
    warningMessage: err || null,
    isLiveGreen: false,
  };
}

export class FundamentalDataProvider {
  private cache: Map<string, FundamentalRecord> = new Map();
  private lastLiveFundingFetch: number = 0;
  private lastLiveFundingAttemptMs: number | null = null;
  private lastLiveFundingError: string | null = null;
  private lastLiveFundingStatus: LiveFundingStatus = 'idle';
  private lastLiveFundingUpdatedCount: number = 0;

  constructor() {
    this.seedVerifiedBaselines();
    if (typeof fetch === 'function' && typeof window !== 'undefined') {
      void this.fetchLiveFundingRates();
    }
  }

  public getLiveFundingStatus(): LiveFundingHealth {
    return {
      lastFetchedMs: this.lastLiveFundingFetch,
      lastAttemptMs: this.lastLiveFundingAttemptMs,
      error: this.lastLiveFundingError,
      status: this.lastLiveFundingStatus,
      updatedCount: this.lastLiveFundingUpdatedCount,
    };
  }

  private markRecordFundingDegraded(rec: FundamentalRecord, errorMsg: string): boolean {
    if (!rec.crypto) return false;
    const hadPriorLive =
      rec.liveFundingProvenance === 'live_verified' ||
      rec.liveFundingProvenance === 'cached_fresh' ||
      rec.liveFundingProvenance === 'stale_live' ||
      rec.liveFundingUpdatedMs != null;
    if (hadPriorLive) {
      rec.liveFundingProvenance = 'stale_live';
    } else if (!rec.liveFundingProvenance) {
      rec.liveFundingProvenance = 'baseline_snapshot';
    }
    rec.liveFundingError = errorMsg;
    return hadPriorLive;
  }

  private markAllCryptoFundingDegraded(errorMsg: string): boolean {
    let hadPriorLive = false;
    this.cache.forEach((rec) => {
      if (this.markRecordFundingDegraded(rec, errorMsg)) {
        hadPriorLive = true;
      }
    });
    return hadPriorLive;
  }

  /**
   * Fetches USD-M funding rates from server proxy `/api/calendar`, preserving
   * true upstream `fundingTs` and strict health/provenance semantics.
   */
  public async fetchLiveFundingRates(): Promise<void> {
    const attemptAt = Date.now();
    this.lastLiveFundingAttemptMs = attemptAt;
    try {
      const res = await fetch('/api/calendar');
      if (!res.ok) {
        let serverMsg: string | null = null;
        try {
          const errBody = (await res.json()) as { fundingError?: unknown; error?: unknown };
          if (typeof errBody.fundingError === 'string' && errBody.fundingError.trim()) {
            serverMsg = errBody.fundingError.trim();
          } else if (typeof errBody.error === 'string' && errBody.error.trim()) {
            serverMsg = errBody.error.trim();
          }
        } catch {
          // ignore non-JSON error bodies
        }
        const msg = serverMsg || `Funding feed HTTP ${res.status}`;
        const hadPriorLive = this.markAllCryptoFundingDegraded(msg);
        this.lastLiveFundingError = msg;
        this.lastLiveFundingUpdatedCount = 0;
        this.lastLiveFundingStatus = hadPriorLive ? 'stale' : 'unavailable';
        return;
      }

      const data = (await res.json()) as {
        fundingList?: Array<{ symbol: string; lastFundingRate: number | string }>;
        fundingRates?: Array<{ symbol: string; lastFundingRate: number | string }>;
        fundingTs?: number | null;
        fundingLastAttemptTs?: number | null;
        fundingStatus?: number | null;
        fundingError?: string | null;
        fundingHealth?: string | null;
        fundingCached?: boolean;
      };

      const upstreamTs = parseUpstreamFundingTs(data.fundingTs);
      const serverFundingError =
        typeof data.fundingError === 'string' && data.fundingError.trim().length > 0
          ? data.fundingError.trim()
          : null;
      const rawHealth =
        typeof data.fundingHealth === 'string' ? data.fundingHealth.trim().toLowerCase() : null;
      const hasHttpFailure =
        typeof data.fundingStatus === 'number' && data.fundingStatus >= 400;
      const serverDegraded =
        serverFundingError !== null ||
        hasHttpFailure ||
        rawHealth === 'unavailable' ||
        rawHealth === 'error' ||
        rawHealth === 'stale_live' ||
        rawHealth === 'stale';

      const isHealthyLive =
        !serverDegraded &&
        data.fundingStatus === 200 &&
        data.fundingCached !== true &&
        rawHealth === 'live' &&
        upstreamTs !== null;

      const isHealthyCached =
        !serverDegraded &&
        data.fundingStatus === 200 &&
        (rawHealth === 'cached_fresh' || rawHealth === 'cached' || data.fundingCached === true) &&
        upstreamTs !== null;

      // Never treat non-empty fallback/unverified rows as live_verified or fabricate Date.now()
      if (!isHealthyLive && !isHealthyCached) {
        const msg =
          serverFundingError ||
          (hasHttpFailure
            ? `Funding feed HTTP ${data.fundingStatus}`
            : rawHealth === 'unavailable' || rawHealth === 'error'
              ? 'Live funding feed unavailable.'
              : rawHealth === 'stale_live' || rawHealth === 'stale'
                ? 'Upstream funding refresh failed; retained values are stale.'
                : upstreamTs === null
                  ? 'Funding feed response missing verified upstream timestamp.'
                  : `Funding feed health unverified (${rawHealth || 'unknown'}).`);
        const hadPriorLive = this.markAllCryptoFundingDegraded(msg);
        this.lastLiveFundingError = msg;
        this.lastLiveFundingUpdatedCount = 0;
        this.lastLiveFundingStatus = hadPriorLive
          ? 'stale'
          : rawHealth === 'unavailable' || hasHttpFailure
            ? 'unavailable'
            : 'error';
        return;
      }

      const fundingItems = Array.isArray(data.fundingList)
        ? data.fundingList
        : Array.isArray(data.fundingRates)
          ? data.fundingRates
          : [];

      const targetProvenance: LiveFundingProvenance = isHealthyLive ? 'live_verified' : 'cached_fresh';
      const updatedSymbols = new Set<string>();
      for (const item of fundingItems) {
        const sym = item?.symbol?.toUpperCase();
        if (!sym) continue;
        const existing = this.cache.get(sym);
        const rate8h = Number(item.lastFundingRate);
        if (Number.isFinite(rate8h) && existing && existing.crypto) {
          existing.crypto.fundingRate8h = rate8h;
          existing.crypto.fundingRateAnnualizedPct = rate8h * 3 * 365 * 100;
          existing.liveFundingProvenance = targetProvenance;
          existing.liveFundingUpdatedMs = upstreamTs;
          existing.liveFundingError = null;
          updatedSymbols.add(sym);
        }
      }

      if (updatedSymbols.size === 0) {
        const msg = 'No matching funding rate symbols returned by live feed.';
        const hadPriorLive = this.markAllCryptoFundingDegraded(msg);
        this.lastLiveFundingError = msg;
        this.lastLiveFundingUpdatedCount = 0;
        this.lastLiveFundingStatus = hadPriorLive ? 'stale' : 'unavailable';
        return;
      }

      let missingPriorLive = false;
      const missingSymbols: string[] = [];
      this.cache.forEach((rec, sym) => {
        if (rec.crypto && !updatedSymbols.has(sym)) {
          missingSymbols.push(sym);
          if (
            this.markRecordFundingDegraded(
              rec,
              `Live funding missing for ${sym} in latest feed response.`
            )
          ) {
            missingPriorLive = true;
          }
        }
      });

      this.lastLiveFundingFetch = upstreamTs;
      this.lastLiveFundingUpdatedCount = updatedSymbols.size;

      if (missingSymbols.length > 0) {
        this.lastLiveFundingError = `Partial funding update: missing ${missingSymbols.join(', ')}.`;
        this.lastLiveFundingStatus = missingPriorLive
          ? 'stale'
          : isHealthyLive
            ? 'live'
            : 'cached_fresh';
      } else {
        this.lastLiveFundingError = null;
        this.lastLiveFundingStatus = isHealthyLive ? 'live' : 'cached_fresh';
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Unable to reach live funding feed.';
      const hadPriorLive = this.markAllCryptoFundingDegraded(msg);
      this.lastLiveFundingError = msg;
      this.lastLiveFundingUpdatedCount = 0;
      this.lastLiveFundingStatus = hadPriorLive ? 'stale' : 'error';
    }
  }

  public getFxPairContext(symbol: string): FxPairFundamentalContext | undefined {
    const clean = symbol.toUpperCase().trim().replace(/[^A-Z]/g, '');
    if (clean.length !== 6) return undefined;
    const base = clean.slice(0, 3);
    const quote = clean.slice(3, 6);
    const baseRecord = this.cache.get(base);
    const quoteRecord = this.cache.get(quote);
    if (!baseRecord && !quoteRecord) return undefined;

    const rateDifferentialBps =
      baseRecord?.forexMacro && quoteRecord?.forexMacro
        ? Math.round((baseRecord.forexMacro.policyRatePct - quoteRecord.forexMacro.policyRatePct) * 100)
        : undefined;

    let note = '';
    if (baseRecord && quoteRecord) {
      note = `Comparing ${base} (${baseRecord.forexMacro?.centralBankName}) vs ${quote} (${quoteRecord.forexMacro?.centralBankName}).`;
    } else if (baseRecord) {
      note = `Displaying ${base} base currency macro baseline; ${quote} sovereign profile is not seeded locally.`;
    } else {
      note = `Displaying ${quote} quote currency macro baseline; ${base} sovereign profile is not seeded locally.`;
    }

    return {
      baseCurrency: base,
      quoteCurrency: quote,
      baseRecord,
      quoteRecord,
      rateDifferentialBps,
      note,
    };
  }

  public getRecord(symbol: string): FundamentalRecord | undefined {
    const s = symbol.toUpperCase().trim();
    if (this.cache.has(s)) {
      return this.cache.get(s);
    }

    // FX pairs: resolve explicitly via base or quote currency if available
    const fx = this.getFxPairContext(s);
    if (fx) {
      return fx.baseRecord || fx.quoteRecord;
    }

    // Explicit synthetic demo pairs only
    if (s.startsWith('SIM_') || s.startsWith('SYN_') || s.startsWith('SYNTH-')) {
      return this.cache.get('SYNTHETIC_DEFAULT');
    }

    return undefined;
  }

  public getAllRecords(): FundamentalRecord[] {
    return Array.from(this.cache.values());
  }

  private seedVerifiedBaselines(): void {
    const snapshotIso = '2024-12-20';
    const snapshotMs = Date.parse('2024-12-20T00:00:00Z');

    // 1. Bitcoin (BTCUSDT)
    this.cache.set('BTCUSDT', {
      symbol: 'BTCUSDT',
      assetClass: 'crypto',
      lastUpdatedMs: snapshotMs,
      observationDate: snapshotIso,
      retrievalDateMs: null,
      provenance: 'baseline_snapshot',
      liveFundingProvenance: 'baseline_snapshot',
      liveFundingUpdatedMs: null,
      dataSource: 'Bitcoin Core Protocol Snapshot (2024-12-20) + Live Binance USD-M Funding',
      crypto: {
        circulatingSupply: 19800000,
        maxSupply: 21000000,
        totalSupply: 19800000,
        marketCapUsd: 1900000000000,
        fullyDilutedValuationUsd: 2016000000000,
        fdvToMarketCapRatio: 1.06,
        volume24hUsd: 48500000000,
        consensusMechanism: 'Proof-of-Work (SHA-256)',
        nextMajorEvent: '5th Halving (~April 2028 at block 1,050,000)',
        issuanceInflationRatePct: 0.83,
        hashrateEhOrTps: '680 EH/s',
        blockHeight: 875000,
        fundingRate8h: 0.0001,
        fundingRateAnnualizedPct: 10.95
      },
      notes: 'Monetary baseline for decentralized digital stores of value. Post-4th halving emission is 3.125 BTC per block.'
    });

    // 2. Ethereum (ETHUSDT)
    this.cache.set('ETHUSDT', {
      symbol: 'ETHUSDT',
      assetClass: 'crypto',
      lastUpdatedMs: snapshotMs,
      observationDate: snapshotIso,
      retrievalDateMs: null,
      provenance: 'baseline_snapshot',
      liveFundingProvenance: 'baseline_snapshot',
      liveFundingUpdatedMs: null,
      dataSource: 'Ethereum Execution Specs Snapshot (2024-12-20) + Live Binance USD-M Funding',
      crypto: {
        circulatingSupply: 120400000,
        totalSupply: 120400000,
        marketCapUsd: 410000000000,
        fullyDilutedValuationUsd: 410000000000,
        fdvToMarketCapRatio: 1.0,
        volume24hUsd: 24000000000,
        tvlUsd: 62000000000,
        consensusMechanism: 'Proof-of-Stake (Casper/Gasper)',
        stakingYieldPct: 3.42,
        issuanceInflationRatePct: 0.28,
        burnRate24hUsd: 8500000,
        fundingRate8h: 0.00008,
        fundingRateAnnualizedPct: 8.76,
        nextMajorEvent: 'Pectra Upgrade (Execution & Consensus Enhancements)'
      },
      notes: 'Leading smart-contract settlement network with EIP-1559 base fee burn mechanism and Proof-of-Stake validator yield.'
    });

    // 3. Solana (SOLUSDT)
    this.cache.set('SOLUSDT', {
      symbol: 'SOLUSDT',
      assetClass: 'crypto',
      lastUpdatedMs: snapshotMs,
      observationDate: snapshotIso,
      retrievalDateMs: null,
      provenance: 'baseline_snapshot',
      liveFundingProvenance: 'baseline_snapshot',
      liveFundingUpdatedMs: null,
      dataSource: 'Solana Ledger Metrics Snapshot (2024-12-20) + Live Binance USD-M Funding',
      crypto: {
        circulatingSupply: 472000000,
        totalSupply: 588000000,
        marketCapUsd: 95000000000,
        fullyDilutedValuationUsd: 118000000000,
        fdvToMarketCapRatio: 1.24,
        volume24hUsd: 8200000000,
        tvlUsd: 8500000000,
        consensusMechanism: 'Proof-of-History + PoS (Tower BFT)',
        stakingYieldPct: 6.85,
        issuanceInflationRatePct: 5.1,
        hashrateEhOrTps: '2,800 TPS (Non-vote)',
        fundingRate8h: 0.00012,
        fundingRateAnnualizedPct: 13.14
      },
      notes: 'High-throughput monolithic Layer 1 with sub-second slot finality and disinflationary schedule decaying toward 1.5% terminal inflation.'
    });

    // 4. Macro Profile: USD (Federal Reserve System)
    this.cache.set('USD', {
      symbol: 'USD',
      assetClass: 'forex',
      lastUpdatedMs: Date.parse('2024-12-18T19:00:00Z'),
      observationDate: '2024-12-18',
      retrievalDateMs: null,
      provenance: 'baseline_snapshot',
      dataSource: 'Federal Reserve & US Bureau of Labor Statistics (Dec 2024 Snapshot)',
      forexMacro: {
        currency: 'USD',
        centralBankName: 'Federal Reserve (FOMC)',
        policyRatePct: 4.50,
        realInterestRatePct: 1.80,
        cpiYoYPct: 2.70,
        gdpGrowthYoYPct: 2.80,
        unemploymentRatePct: 4.20,
        tradeBalancePctGdp: -3.2,
        sovereignYield10yPct: 4.42,
        sovereignYield2yPct: 4.18,
        yieldSpread10y2yBps: 24,
        debtToGdpPct: 122.5,
        creditRating: 'AA+ (S&P) / Aaa (Moody\'s)',
        lastRateDecisionDate: '2024-12-18',
        nextRateDecisionDate: '2025-01-29'
      },
      notes: 'Global reserve currency. Fed transitioned to recalibration easing phase while maintaining quantitative tightening (QT).'
    });

    // 5. Macro Profile: EUR (European Central Bank)
    this.cache.set('EUR', {
      symbol: 'EUR',
      assetClass: 'forex',
      lastUpdatedMs: Date.parse('2024-12-12T13:15:00Z'),
      observationDate: '2024-12-12',
      retrievalDateMs: null,
      provenance: 'baseline_snapshot',
      dataSource: 'European Central Bank & Eurostat (Dec 2024 Snapshot)',
      forexMacro: {
        currency: 'EUR',
        centralBankName: 'European Central Bank (ECB)',
        policyRatePct: 3.00,
        realInterestRatePct: 0.70,
        cpiYoYPct: 2.30,
        gdpGrowthYoYPct: 0.90,
        unemploymentRatePct: 6.30,
        tradeBalancePctGdp: 2.4,
        sovereignYield10yPct: 2.28,
        sovereignYield2yPct: 2.05,
        yieldSpread10y2yBps: 23,
        debtToGdpPct: 88.6,
        creditRating: 'AAA (Germany Benchmark)',
        lastRateDecisionDate: '2024-12-12',
        nextRateDecisionDate: '2025-01-30'
      },
      notes: 'Eurozone economy balancing sluggish industrial manufacturing growth in Germany with services sector resilience.'
    });

    // 6. Macro Profile: ZAR (South African Reserve Bank)
    this.cache.set('ZAR', {
      symbol: 'ZAR',
      assetClass: 'forex',
      lastUpdatedMs: Date.parse('2024-11-21T13:00:00Z'),
      observationDate: '2024-11-21',
      retrievalDateMs: null,
      provenance: 'baseline_snapshot',
      dataSource: 'South African Reserve Bank (SARB) & Stats SA (Nov 2024 Snapshot)',
      forexMacro: {
        currency: 'ZAR',
        centralBankName: 'South African Reserve Bank (SARB MPC)',
        policyRatePct: 7.75,
        realInterestRatePct: 4.95,
        cpiYoYPct: 2.80,
        gdpGrowthYoYPct: 0.60,
        unemploymentRatePct: 32.10,
        tradeBalancePctGdp: 1.1,
        sovereignYield10yPct: 10.45,
        sovereignYield2yPct: 8.15,
        yieldSpread10y2yBps: 230,
        debtToGdpPct: 74.2,
        creditRating: 'BB- (S&P) / Ba2 (Moody\'s)',
        lastRateDecisionDate: '2024-11-21',
        nextRateDecisionDate: '2025-01-30'
      },
      notes: 'High real carrying yield supported by structural reform agenda and disinflation.'
    });

    // 7. Equities: S&P 500 Benchmark (SPX500)
    this.cache.set('SPX500', {
      symbol: 'SPX500',
      assetClass: 'equity',
      lastUpdatedMs: snapshotMs,
      observationDate: snapshotIso,
      retrievalDateMs: null,
      provenance: 'baseline_snapshot',
      dataSource: 'S&P Dow Jones Indices (Q4 2024 Snapshot)',
      equity: {
        peRatioTtm: 27.4,
        forwardPe: 22.1,
        pegRatio: 1.85,
        dividendYieldPct: 1.32,
        priceToBook: 4.95,
        operatingMarginPct: 12.8,
        roePct: 19.4,
        beta: 1.0,
        reportingQuarter: 'Q4 2024'
      },
      notes: 'Benchmark large-cap US equity index. Valuations elevated driven by mega-cap technology and AI capital expenditures.'
    });

    // 8. Commodities: Crude Oil (USOIL)
    this.cache.set('USOIL', {
      symbol: 'USOIL',
      assetClass: 'commodity',
      lastUpdatedMs: snapshotMs,
      observationDate: snapshotIso,
      retrievalDateMs: null,
      provenance: 'baseline_snapshot',
      dataSource: 'U.S. Energy Information Administration (EIA) & NYMEX (Dec 2024 Snapshot)',
      commodity: {
        promptContractCode: 'CL1!',
        promptFuturesPrice: 71.45,
        basis: -0.25,
        termStructure: 'contango',
        storageInventoryLevel: '425.8M Barrels',
        inventoryVersus5yAvgPct: -4.2,
        commercialNetPositioning: -245000,
        nonCommercialNetPositioning: 195000
      },
      notes: 'WTI crude oil prompt futures contract. Balances OPEC+ voluntary production cuts against non-OPEC Americas output.'
    });

    // 9. Commodities: Gold (XAUUSD)
    this.cache.set('XAUUSD', {
      symbol: 'XAUUSD',
      assetClass: 'commodity',
      lastUpdatedMs: snapshotMs,
      observationDate: snapshotIso,
      retrievalDateMs: null,
      provenance: 'baseline_snapshot',
      dataSource: 'World Gold Council & LBMA (Dec 2024 Snapshot)',
      commodity: {
        promptContractCode: 'GC1!',
        promptFuturesPrice: 2650.00,
        basis: 1.50,
        termStructure: 'backwardation',
        storageInventoryLevel: 'Official Central Bank Reserves: 36,200 Tonnes',
        inventoryVersus5yAvgPct: 8.5
      },
      notes: 'Global monetary safe haven asset supported by sovereign central bank reserve diversification and geopolitical hedging.'
    });

    // 10. Synthetic Default
    this.cache.set('SYNTHETIC_DEFAULT', {
      symbol: 'SIMULATED',
      assetClass: 'synthetic',
      lastUpdatedMs: snapshotMs,
      observationDate: 'N/A (Simulated)',
      retrievalDateMs: null,
      provenance: 'synthetic',
      dataSource: 'MEVO Quantitative Simulation Core',
      synthetic: {
        driftAnnualizedPct: 4.5,
        volatilityAnnualizedPct: 18.2,
        meanReversionSpeed: 0.12,
        simulationModel: 'Stochastic Geometric Brownian Motion + Jump Diffusion',
        regimeState: 'Stationary / Moderate Volatility'
      },
      notes: 'Synthetically generated price feed for testing, sandbox backtesting, and algorithmic modeling.'
    });
  }
}

export const fundamentalDataProvider = new FundamentalDataProvider();
