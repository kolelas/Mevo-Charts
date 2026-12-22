// src/engine/fundamentals/providers.ts
// MEVO CHARTS — Multi-Asset Fundamental Intelligence Data Providers

import { FundamentalRecord, CryptoFundamentals, ForexMacroFundamentals, EquityFundamentals, CommoditiesFuturesFundamentals, SyntheticFundamentals } from './types';

export interface FxPairFundamentalContext {
  baseCurrency: string;
  quoteCurrency: string;
  baseRecord?: FundamentalRecord;
  quoteRecord?: FundamentalRecord;
  rateDifferentialBps?: number;
  note: string;
}

export type LiveFundingStatus = 'idle' | 'live' | 'stale' | 'error';

export interface LiveFundingHealth {
  lastFetchedMs: number;
  lastAttemptMs: number | null;
  error: string | null;
  status: LiveFundingStatus;
  updatedCount: number;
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
    const hadPriorLive = rec.liveFundingProvenance === 'live_verified' || rec.liveFundingProvenance === 'stale_live' || rec.liveFundingUpdatedMs != null;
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
   * Fetches real live USD-M funding rates from server proxy `/api/calendar`
   * which returns `fundingList` from Binance Futures premiumIndex.
   */
  public async fetchLiveFundingRates(): Promise<void> {
    const attemptAt = Date.now();
    this.lastLiveFundingAttemptMs = attemptAt;
    try {
      const res = await fetch('/api/calendar');
      if (!res.ok) {
        const msg = `Funding feed HTTP ${res.status}`;
        const hadPriorLive = this.markAllCryptoFundingDegraded(msg);
        this.lastLiveFundingError = msg;
        this.lastLiveFundingUpdatedCount = 0;
        this.lastLiveFundingStatus = hadPriorLive ? 'stale' : 'error';
        return;
      }
      const data = (await res.json()) as {
        fundingList?: Array<{ symbol: string; lastFundingRate: number | string }>;
        fundingRates?: Array<{ symbol: string; lastFundingRate: number | string }>;
        fundingStatus?: number | null;
        fundingError?: string | null;
        fundingHealth?: string | null;
      };
      const serverFundingError =
        typeof data.fundingError === 'string' && data.fundingError.trim().length > 0
          ? data.fundingError.trim()
          : null;
      const serverFundingFailed =
        serverFundingError !== null ||
        (typeof data.fundingStatus === 'number' && data.fundingStatus >= 400) ||
        data.fundingHealth === 'unavailable' ||
        data.fundingHealth === 'error';

      const fundingItems = Array.isArray(data.fundingList)
        ? data.fundingList
        : Array.isArray(data.fundingRates)
          ? data.fundingRates
          : [];

      const fetchedAt = Date.now();
      const updatedSymbols = new Set<string>();
      for (const item of fundingItems) {
        const sym = item?.symbol?.toUpperCase();
        if (!sym) continue;
        const existing = this.cache.get(sym);
        const rate8h = Number(item.lastFundingRate);
        if (Number.isFinite(rate8h) && existing && existing.crypto) {
          existing.crypto.fundingRate8h = rate8h;
          existing.crypto.fundingRateAnnualizedPct = rate8h * 3 * 365 * 100;
          existing.liveFundingProvenance = 'live_verified';
          existing.liveFundingUpdatedMs = fetchedAt;
          existing.liveFundingError = null;
          updatedSymbols.add(sym);
        }
      }

      if (updatedSymbols.size === 0) {
        const msg =
          serverFundingError ||
          (typeof data.fundingStatus === 'number' && data.fundingStatus >= 400
            ? `Funding feed HTTP ${data.fundingStatus}`
            : serverFundingFailed
              ? 'Live funding feed unavailable.'
              : 'No matching funding rate symbols returned by live feed.');
        const hadPriorLive = this.markAllCryptoFundingDegraded(msg);
        this.lastLiveFundingError = msg;
        this.lastLiveFundingUpdatedCount = 0;
        this.lastLiveFundingStatus = hadPriorLive ? 'stale' : 'error';
        return;
      }

      let missingPriorLive = false;
      const missingSymbols: string[] = [];
      this.cache.forEach((rec, sym) => {
        if (rec.crypto && !updatedSymbols.has(sym)) {
          missingSymbols.push(sym);
          const reason =
            serverFundingError || `Live funding missing for ${sym} in latest feed response.`;
          if (this.markRecordFundingDegraded(rec, reason)) {
            missingPriorLive = true;
          }
        }
      });

      this.lastLiveFundingFetch = fetchedAt;
      this.lastLiveFundingUpdatedCount = updatedSymbols.size;

      if (serverFundingFailed) {
        this.lastLiveFundingError =
          serverFundingError || `Funding feed reported degraded status (${data.fundingHealth || data.fundingStatus}).`;
        this.lastLiveFundingStatus = 'stale';
      } else if (missingSymbols.length > 0) {
        this.lastLiveFundingError = `Partial funding update: missing ${missingSymbols.join(', ')}.`;
        this.lastLiveFundingStatus = missingPriorLive ? 'stale' : 'live';
      } else {
        this.lastLiveFundingError = null;
        this.lastLiveFundingStatus = 'live';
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
