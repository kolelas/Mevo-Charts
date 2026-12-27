import { INTERNAL_PROVIDER_REGISTRY, isIngestionPermitted } from './providerRegistry.ts';
import {
  buildBocPairBars,
  buildEcbPairBars,
  fetchAlphaVantageFxBars,
  fetchBocValetRates,
  fetchEcbDailyRates,
} from './providers/forexProviders.ts';
import { fetchAlphaVantageEquityBars } from './providers/equitiesProviders.ts';
import { SharedMarketDataStore } from './store.ts';
import type {
  BackendTimeframe,
  CanonicalInstrument,
  IngestionCheckpoint,
  IngestionQualityReport,
  InternalProviderId,
} from './types.ts';

interface RateLimitBucket {
  minuteWindowStart: number;
  minuteCount: number;
  dayWindowStart: string;
  dayCount: number;
}

export interface ProviderHealthSnapshot {
  providerId: InternalProviderId;
  displayNameInternal: string;
  availability: string;
  ingestionPermitted: boolean;
  commercialRedistributionPermitted: boolean;
  lastRunAtMs: number | null;
  lastSuccessAtMs: number | null;
  lastError: string | null;
  requestsToday: number;
  runtimeStatusNote: string;
}

export interface IngestionCycleSummary {
  startedAtMs: number;
  finishedAtMs: number;
  ecbPairsUpdated: number;
  bocPairsUpdated: number;
  equitiesUpdated: number;
  reports: IngestionQualityReport[];
  errors: string[];
}

export class MarketDataIngestionService {
  private readonly store: SharedMarketDataStore;
  private readonly fetchImpl: typeof fetch;
  private readonly rateBuckets = new Map<InternalProviderId, RateLimitBucket>();
  private readonly providerHealth = new Map<InternalProviderId, { lastRunAtMs: number | null; lastSuccessAtMs: number | null; lastError: string | null }>();
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private lastCycle: IngestionCycleSummary | null = null;

  constructor(store: SharedMarketDataStore, fetchImpl: typeof fetch = fetch) {
    this.store = store;
    this.fetchImpl = fetchImpl;
  }

  private getBucket(providerId: InternalProviderId): RateLimitBucket {
    const now = Date.now();
    const today = new Date(now).toISOString().slice(0, 10);
    let bucket = this.rateBuckets.get(providerId);
    if (!bucket) {
      bucket = { minuteWindowStart: now, minuteCount: 0, dayWindowStart: today, dayCount: 0 };
      this.rateBuckets.set(providerId, bucket);
    }
    if (now - bucket.minuteWindowStart >= 60_000) {
      bucket.minuteWindowStart = now;
      bucket.minuteCount = 0;
    }
    if (bucket.dayWindowStart !== today) {
      bucket.dayWindowStart = today;
      bucket.dayCount = 0;
    }
    return bucket;
  }

  canSpendRequest(providerId: InternalProviderId): boolean {
    const reg = INTERNAL_PROVIDER_REGISTRY[providerId];
    if (!reg || !isIngestionPermitted(providerId)) return false;
    const bucket = this.getBucket(providerId);
    if (reg.maxRequestsPerMinute > 0 && bucket.minuteCount >= reg.maxRequestsPerMinute) {
      return false;
    }
    if (reg.maxRequestsPerDay > 0 && bucket.dayCount >= reg.maxRequestsPerDay) {
      return false;
    }
    return true;
  }

  private recordRequest(providerId: InternalProviderId): void {
    const bucket = this.getBucket(providerId);
    bucket.minuteCount++;
    bucket.dayCount++;
  }

  private updateHealth(providerId: InternalProviderId, ok: boolean, error: string | null): void {
    const now = Date.now();
    const prev = this.providerHealth.get(providerId) || {
      lastRunAtMs: null,
      lastSuccessAtMs: null,
      lastError: null,
    };
    this.providerHealth.set(providerId, {
      lastRunAtMs: now,
      lastSuccessAtMs: ok ? now : prev.lastSuccessAtMs,
      lastError: ok ? null : error,
    });
  }

  private async updateCheckpoint(
    canonicalId: string,
    timeframe: BackendTimeframe,
    providerId: InternalProviderId,
    report: IngestionQualityReport | null,
    error: string | null,
    nextIntervalMs: number
  ): Promise<void> {
    const key = `${canonicalId}|${timeframe}|${providerId}`;
    const prev = this.store.getCheckpoint(canonicalId, timeframe, providerId);
    const now = Date.now();
    const failures = error ? (prev?.consecutiveFailures || 0) + 1 : 0;
    const backoffMs = error ? Math.min(nextIntervalMs * 2 ** Math.min(failures, 4), 24 * 60 * 60_000) : nextIntervalMs;

    const cp: IngestionCheckpoint = {
      key,
      canonicalId,
      timeframe,
      providerId,
      earliestTimestampMs: report?.earliestMs ?? prev?.earliestTimestampMs ?? null,
      latestTimestampMs: report?.latestMs ?? prev?.latestTimestampMs ?? null,
      totalStoredBars: report?.totalBars ?? prev?.totalStoredBars ?? 0,
      lastAttemptAtMs: now,
      lastSuccessAtMs: report ? now : (prev?.lastSuccessAtMs ?? null),
      nextScheduledAtMs: now + backoffMs,
      consecutiveFailures: failures,
      lastError: error,
      status: report ? 'ok' : failures >= 3 ? 'unavailable' : 'degraded',
    };
    await this.store.saveCheckpoint(cp);
  }

  /**
   * Runs one bounded, rate-limit-aware ingestion cycle across reachable public FX sources
   * (ECB EXR & Bank of Canada Valet) and optional keyed Alpha Vantage sources.
   */
  async runCycle(opts: { lastNObservations?: number; maxEquitySymbolsPerCycle?: number } = {}): Promise<IngestionCycleSummary> {
    if (this.running) {
      return (
        this.lastCycle || {
          startedAtMs: Date.now(),
          finishedAtMs: Date.now(),
          ecbPairsUpdated: 0,
          bocPairsUpdated: 0,
          equitiesUpdated: 0,
          reports: [],
          errors: ['Cycle already in progress'],
        }
      );
    }

    this.running = true;
    const startedAtMs = Date.now();
    const reports: IngestionQualityReport[] = [];
    const errors: string[] = [];
    let ecbPairsUpdated = 0;
    let bocPairsUpdated = 0;
    let equitiesUpdated = 0;
    const obsCount = Math.min(Math.max(opts.lastNObservations ?? 365, 5), 1000);
    const DAILY_REFRESH_MS = 6 * 60 * 60_000;

    try {
      const fxInstruments = this.store.listInstruments({ assetClass: 'forex' });

      // 1. ECB EXR bulk fetch (ONE request powers EUR/USD, GBP/USD, USD/JPY, USD/ZAR, EUR/ZAR, GBP/ZAR, etc.)
      if (this.canSpendRequest('ecb-exr')) {
        try {
          this.recordRequest('ecb-exr');
          const ecbData = await fetchEcbDailyRates(undefined, {
            fetchImpl: this.fetchImpl,
            lastNObservations: obsCount,
          });
          this.updateHealth('ecb-exr', true, null);

          for (const inst of fxInstruments) {
            const bars = buildEcbPairBars(ecbData, inst.baseAsset, inst.quoteAsset);
            if (!bars.length) continue;
            const report = await this.store.upsertBars({
              canonicalId: inst.canonicalId,
              timeframe: '1d',
              providerId: 'ecb-exr',
              bars,
              freshnessLabel: 'reference_rate',
            });
            reports.push(report);
            await this.updateCheckpoint(inst.canonicalId, '1d', 'ecb-exr', report, null, DAILY_REFRESH_MS);
            ecbPairsUpdated++;
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'ECB EXR fetch failed';
          this.updateHealth('ecb-exr', false, msg);
          errors.push(`ECB EXR: ${msg}`);
        }
      }

      // 2. Bank of Canada Valet bulk fetch (ONE request powers CAD pairs & cross-rates)
      if (this.canSpendRequest('boc-valet')) {
        try {
          this.recordRequest('boc-valet');
          const bocData = await fetchBocValetRates(undefined, {
            fetchImpl: this.fetchImpl,
            lastNObservations: Math.min(obsCount, 500),
          });
          this.updateHealth('boc-valet', true, null);

          for (const inst of fxInstruments) {
            if (!inst.pairCode.includes('CAD')) continue;
            const bars = buildBocPairBars(bocData, inst.baseAsset, inst.quoteAsset);
            if (!bars.length) continue;
            const report = await this.store.upsertBars({
              canonicalId: inst.canonicalId,
              timeframe: '1d',
              providerId: 'boc-valet',
              bars,
              freshnessLabel: 'reference_rate',
            });
            reports.push(report);
            await this.updateCheckpoint(inst.canonicalId, '1d', 'boc-valet', report, null, DAILY_REFRESH_MS);
            bocPairsUpdated++;
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Bank of Canada Valet fetch failed';
          this.updateHealth('boc-valet', false, msg);
          errors.push(`Bank of Canada: ${msg}`);
        }
      }

      // 3. Optional keyed Alpha Vantage Equities / ETFs (strictly bounded to stay within API limits)
      const maxEq = Math.min(Math.max(opts.maxEquitySymbolsPerCycle ?? 2, 0), 5);
      if (maxEq > 0 && this.canSpendRequest('alpha-vantage-equities')) {
        const eqCandidates = [
          ...this.store.listInstruments({ assetClass: 'equity' }),
          ...this.store.listInstruments({ assetClass: 'etf' }),
        ]
          .filter((i) => i.primaryProviderId === 'alpha-vantage-equities')
          .slice(0, maxEq);

        for (const inst of eqCandidates) {
          if (!this.canSpendRequest('alpha-vantage-equities')) break;
          try {
            this.recordRequest('alpha-vantage-equities');
            const res = await fetchAlphaVantageEquityBars({
              instrument: inst,
              timeframe: '1d',
              fetchImpl: this.fetchImpl,
            });
            if (res.bars.length) {
              const report = await this.store.upsertBars({
                canonicalId: inst.canonicalId,
                timeframe: '1d',
                providerId: 'alpha-vantage-equities',
                bars: res.bars,
                freshnessLabel: 'end_of_day',
              });
              if (res.corporateActions.length) {
                await this.store.upsertCorporateActions(inst.canonicalId, res.corporateActions);
              }
              reports.push(report);
              await this.updateCheckpoint(
                inst.canonicalId,
                '1d',
                'alpha-vantage-equities',
                report,
                null,
                DAILY_REFRESH_MS
              );
              this.updateHealth('alpha-vantage-equities', true, null);
              equitiesUpdated++;
            } else if (res.unavailableReason) {
              this.updateHealth('alpha-vantage-equities', false, res.unavailableReason);
              await this.updateCheckpoint(
                inst.canonicalId,
                '1d',
                'alpha-vantage-equities',
                null,
                res.unavailableReason,
                DAILY_REFRESH_MS
              );
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Alpha Vantage equities fetch failed';
            this.updateHealth('alpha-vantage-equities', false, msg);
            errors.push(`${inst.canonicalId}: ${msg}`);
          }
        }
      }
    } finally {
      this.running = false;
    }

    this.lastCycle = {
      startedAtMs,
      finishedAtMs: Date.now(),
      ecbPairsUpdated,
      bocPairsUpdated,
      equitiesUpdated,
      reports,
      errors,
    };
    return this.lastCycle;
  }

  /**
   * On-demand bounded backfill for a requested instrument when permitted and not yet cached.
   */
  async ensureInstrumentAcquired(
    instrument: CanonicalInstrument,
    timeframe: BackendTimeframe
  ): Promise<boolean> {
    if (instrument.assetClass === 'forex' && timeframe === '1d') {
      const existing = await this.store.queryBars({
        canonicalId: instrument.canonicalId,
        timeframe: '1d',
        providerId: instrument.primaryProviderId,
        limit: 1,
      });
      if (existing.length > 0) return true;
      await this.runCycle({ lastNObservations: 365, maxEquitySymbolsPerCycle: 0 });
      return true;
    }

    if (
      instrument.primaryProviderId === 'alpha-vantage-equities' &&
      this.canSpendRequest('alpha-vantage-equities') &&
      (timeframe === '1d' || timeframe === '1w' || timeframe === '1mo')
    ) {
      this.recordRequest('alpha-vantage-equities');
      const res = await fetchAlphaVantageEquityBars({
        instrument,
        timeframe,
        fetchImpl: this.fetchImpl,
      });
      if (res.bars.length) {
        await this.store.upsertBars({
          canonicalId: instrument.canonicalId,
          timeframe,
          providerId: 'alpha-vantage-equities',
          bars: res.bars,
          freshnessLabel: 'end_of_day',
        });
        if (res.corporateActions.length) {
          await this.store.upsertCorporateActions(instrument.canonicalId, res.corporateActions);
        }
        return true;
      }
    }

    if (
      instrument.assetClass === 'forex' &&
      this.canSpendRequest('alpha-vantage-fx') &&
      timeframe !== '1d'
    ) {
      this.recordRequest('alpha-vantage-fx');
      const res = await fetchAlphaVantageFxBars({
        baseAsset: instrument.baseAsset,
        quoteAsset: instrument.quoteAsset,
        timeframe,
        fetchImpl: this.fetchImpl,
      });
      if (res.bars.length) {
        await this.store.upsertBars({
          canonicalId: instrument.canonicalId,
          timeframe,
          providerId: 'alpha-vantage-fx',
          bars: res.bars,
          freshnessLabel: res.freshnessLabel,
        });
        return true;
      }
    }

    return false;
  }

  /**
   * Starts non-blocking background scheduler. Uses `.unref()` so tests and graceful shutdown exit cleanly.
   */
  startScheduler(intervalMs = 6 * 60 * 60_000): void {
    if (this.timer) return;
    // Initial non-blocking backfill shortly after boot
    const bootTimer = setTimeout(() => {
      void this.runCycle({ lastNObservations: 365, maxEquitySymbolsPerCycle: 1 }).catch(() => {
        // Logged internally; never crash host process
      });
    }, 1500);
    bootTimer.unref();

    this.timer = setInterval(() => {
      void this.runCycle({ lastNObservations: 30, maxEquitySymbolsPerCycle: 1 }).catch(() => {
        // Logged internally
      });
    }, intervalMs);
    this.timer.unref();
  }

  stopScheduler(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  getProviderHealth(): ProviderHealthSnapshot[] {
    return (Object.keys(INTERNAL_PROVIDER_REGISTRY) as InternalProviderId[]).map((providerId) => {
      const reg = INTERNAL_PROVIDER_REGISTRY[providerId];
      const h = this.providerHealth.get(providerId);
      const bucket = this.getBucket(providerId);
      return {
        providerId,
        displayNameInternal: reg.displayNameInternal,
        availability: reg.availability,
        ingestionPermitted: isIngestionPermitted(providerId),
        commercialRedistributionPermitted: reg.commercialRedistributionPermitted,
        lastRunAtMs: h?.lastRunAtMs ?? null,
        lastSuccessAtMs: h?.lastSuccessAtMs ?? null,
        lastError: h?.lastError ?? null,
        requestsToday: bucket.dayCount,
        runtimeStatusNote: reg.runtimeStatusNote,
      };
    });
  }

  getLastCycleSummary(): IngestionCycleSummary | null {
    return this.lastCycle;
  }
}
