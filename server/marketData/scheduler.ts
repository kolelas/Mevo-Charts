import {
  INTERNAL_PROVIDER_REGISTRY,
  isIngestionPermitted,
} from './providerRegistry.ts';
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
  rotatedEquityIds: string[];
  skippedBackoffCount: number;
  rateLimited: boolean;
  reports: IngestionQualityReport[];
  errors: string[];
}

export interface IngestionServiceOptions {
  /** Optional override used strictly in automated tests to exercise provider rotation without altering registry policy */
  allowedProvidersOverride?: Partial<Record<InternalProviderId, boolean>>;
  nowFn?: () => number;
}

export class MarketDataIngestionService {
  private readonly store: SharedMarketDataStore;
  private readonly fetchImpl: typeof fetch;
  private readonly allowedProvidersOverride?: Partial<Record<InternalProviderId, boolean>>;
  private readonly nowFn: () => number;
  private readonly rateBuckets = new Map<InternalProviderId, RateLimitBucket>();
  private readonly providerHealth = new Map<
    InternalProviderId,
    { lastRunAtMs: number | null; lastSuccessAtMs: number | null; lastError: string | null }
  >();
  private timer: NodeJS.Timeout | null = null;
  private bootTimer: NodeJS.Timeout | null = null;
  private running = false;
  private lastCycle: IngestionCycleSummary | null = null;

  constructor(
    store: SharedMarketDataStore,
    fetchImpl: typeof fetch = fetch,
    options?: IngestionServiceOptions
  ) {
    this.store = store;
    this.fetchImpl = fetchImpl;
    this.allowedProvidersOverride = options?.allowedProvidersOverride;
    this.nowFn = options?.nowFn ?? Date.now;
  }

  private isAllowed(providerId: InternalProviderId): boolean {
    if (
      this.allowedProvidersOverride &&
      typeof this.allowedProvidersOverride[providerId] === 'boolean'
    ) {
      return Boolean(this.allowedProvidersOverride[providerId]);
    }
    return isIngestionPermitted(providerId);
  }

  private getBucket(providerId: InternalProviderId): RateLimitBucket {
    const now = this.nowFn();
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
    if (!reg || !this.isAllowed(providerId)) return false;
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
    const now = this.nowFn();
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
    nextIntervalMs: number,
    assetClass?: CanonicalInstrument['assetClass']
  ): Promise<void> {
    const key = `${canonicalId}|${timeframe}|${providerId}`;
    const prev = this.store.getCheckpoint(canonicalId, timeframe, providerId);
    const now = this.nowFn();
    const failures = error ? (prev?.consecutiveFailures || 0) + 1 : 0;
    const backoffMs = error
      ? Math.min(nextIntervalMs * 2 ** Math.min(failures, 4), 24 * 60 * 60_000)
      : nextIntervalMs;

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
      assetClass: assetClass ?? prev?.assetClass,
    };
    await this.store.saveCheckpoint(cp);
  }

  /**
   * Selects the next batch of equity/ETF candidates using fair rotating least-recently-attempted
   * ordering with persistent checkpoints, due-time backoff awareness, and priority tie-breaking.
   * Prevents starving symbols beyond the first few items in the catalogue.
   */
  selectRotatingEquityCandidates(
    maxCount: number,
    nowMs: number = this.nowFn()
  ): { selected: CanonicalInstrument[]; skippedBackoffCount: number } {
    if (maxCount <= 0) return { selected: [], skippedBackoffCount: 0 };

    const all = [
      ...this.store.listInstruments({ assetClass: 'equity' }),
      ...this.store.listInstruments({ assetClass: 'etf' }),
    ].filter((i) => i.primaryProviderId === 'alpha-vantage-equities');

    const due: Array<{ inst: CanonicalInstrument; lastAttempt: number }> = [];
    let skippedBackoffCount = 0;

    for (const inst of all) {
      const cp = this.store.getCheckpoint(inst.canonicalId, '1d', 'alpha-vantage-equities');
      if (cp && cp.consecutiveFailures > 0 && cp.nextScheduledAtMs && cp.nextScheduledAtMs > nowMs) {
        skippedBackoffCount++;
        continue;
      }
      due.push({ inst, lastAttempt: cp?.lastAttemptAtMs ?? 0 });
    }

    due.sort(
      (a, b) =>
        a.lastAttempt - b.lastAttempt ||
        a.inst.ingestionPriority - b.inst.ingestionPriority ||
        a.inst.canonicalId.localeCompare(b.inst.canonicalId)
    );

    return {
      selected: due.slice(0, maxCount).map((d) => d.inst),
      skippedBackoffCount,
    };
  }

  /**
   * Runs one bounded, rate-limit-aware ingestion cycle across permitted public FX sources
   * (ECB EXR & Bank of Canada Valet) and optional permitted equities sources.
   */
  async runCycle(
    opts: { lastNObservations?: number; maxEquitySymbolsPerCycle?: number; respectBackoff?: boolean } = {}
  ): Promise<IngestionCycleSummary> {
    if (this.running) {
      return (
        this.lastCycle || {
          startedAtMs: this.nowFn(),
          finishedAtMs: this.nowFn(),
          ecbPairsUpdated: 0,
          bocPairsUpdated: 0,
          equitiesUpdated: 0,
          rotatedEquityIds: [],
          skippedBackoffCount: 0,
          rateLimited: false,
          reports: [],
          errors: ['Cycle already in progress'],
        }
      );
    }

    this.running = true;
    const startedAtMs = this.nowFn();
    const reports: IngestionQualityReport[] = [];
    const errors: string[] = [];
    const rotatedEquityIds: string[] = [];
    let ecbPairsUpdated = 0;
    let bocPairsUpdated = 0;
    let equitiesUpdated = 0;
    let skippedBackoffCount = 0;
    let rateLimited = false;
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
            await this.updateCheckpoint(
              inst.canonicalId,
              '1d',
              'ecb-exr',
              report,
              null,
              DAILY_REFRESH_MS,
              'forex'
            );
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
            await this.updateCheckpoint(
              inst.canonicalId,
              '1d',
              'boc-valet',
              report,
              null,
              DAILY_REFRESH_MS,
              'forex'
            );
            bocPairsUpdated++;
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Bank of Canada Valet fetch failed';
          this.updateHealth('boc-valet', false, msg);
          errors.push(`Bank of Canada: ${msg}`);
        }
      }

      // 3. Rotating, rate-limit-aware Equities / ETFs queue (strictly gated by provider permissions)
      const maxEq = Math.min(Math.max(opts.maxEquitySymbolsPerCycle ?? 2, 0), 10);
      if (maxEq > 0 && this.isAllowed('alpha-vantage-equities')) {
        const queue = this.selectRotatingEquityCandidates(maxEq, startedAtMs);
        skippedBackoffCount = queue.skippedBackoffCount;

        for (const inst of queue.selected) {
          if (!this.canSpendRequest('alpha-vantage-equities')) {
            rateLimited = true;
            break;
          }
          rotatedEquityIds.push(inst.canonicalId);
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
                DAILY_REFRESH_MS,
                inst.assetClass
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
                DAILY_REFRESH_MS,
                inst.assetClass
              );
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Alpha Vantage equities fetch failed';
            this.updateHealth('alpha-vantage-equities', false, msg);
            errors.push(`${inst.canonicalId}: ${msg}`);
            await this.updateCheckpoint(
              inst.canonicalId,
              '1d',
              'alpha-vantage-equities',
              null,
              msg,
              DAILY_REFRESH_MS,
              inst.assetClass
            );
          }
        }
      }
    } finally {
      this.running = false;
    }

    this.lastCycle = {
      startedAtMs,
      finishedAtMs: this.nowFn(),
      ecbPairsUpdated,
      bocPairsUpdated,
      equitiesUpdated,
      rotatedEquityIds,
      skippedBackoffCount,
      rateLimited,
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
    if (
      instrument.assetClass === 'forex' &&
      (timeframe === '1d' || timeframe === '1w' || timeframe === '1mo')
    ) {
      const existing = await this.store.queryBars({
        canonicalId: instrument.canonicalId,
        timeframe: '1d',
        providerId: instrument.primaryProviderId,
        limit: 1,
      });
      if (existing.length > 0) return true;
      if (!this.canSpendRequest(instrument.primaryProviderId)) return false;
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
   * NOTE: In-process timers only run while the Node.js process is alive (not guaranteed on ephemeral scale-to-zero hosts).
   */
  startScheduler(intervalMs = 6 * 60 * 60_000): void {
    if (this.timer || this.bootTimer) return;
    this.bootTimer = setTimeout(() => {
      this.bootTimer = null;
      void this.runCycle({ lastNObservations: 365, maxEquitySymbolsPerCycle: 1 }).catch(() => {
        // Logged internally; never crash host process
      });
    }, 1500);
    this.bootTimer.unref();

    this.timer = setInterval(() => {
      void this.runCycle({ lastNObservations: 30, maxEquitySymbolsPerCycle: 1 }).catch(() => {
        // Logged internally
      });
    }, intervalMs);
    this.timer.unref();
  }

  stopScheduler(): void {
    if (this.bootTimer) {
      clearTimeout(this.bootTimer);
      this.bootTimer = null;
    }
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  getSchedulerStatus(): { active: boolean; running: boolean; persistenceNote: string } {
    return {
      active: Boolean(this.timer || this.bootTimer),
      running: this.running,
      persistenceNote:
        this.store.getBackendKind() === 'filesystem_chunked'
          ? 'In-process scheduler with local filesystem storage; durability across ephemeral container restarts requires mounted persistent volume or external DB.'
          : 'In-memory store (non-persistent).',
    };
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
        ingestionPermitted: this.isAllowed(providerId),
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
