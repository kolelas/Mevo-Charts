import type { Bar, MarketType, Timeframe } from '../../types/mevo.ts';
import {
  type BinanceMarket,
  mergeAndSortBars,
  parseBinanceCsvContent,
} from '../binanceAdapters.ts';
import {
  ALL_TIMEFRAMES,
  getBaseSourceTimeframe,
  isNativeTimeframe,
  isTimeframeSupportedOnMarket,
  resampleBars,
  TF_MS,
} from '../timeframes.ts';
import {
  type CrossTimeframeCheckResult,
  type HistoricalDatasetRecord,
  type HistoricalDatasetRegistry,
  sharedHistoricalDatasetRegistry,
  validateCrossTimeframeConsistency,
} from './datasetRegistry.ts';
import {
  type HistoricalAggTradeRecord,
  HistoricalDataStore,
  type HistoricalImportJob,
  type PersistedDatasetRecord,
  sharedHistoricalDataStore,
} from './historicalStore.ts';

export interface IngestBinanceArchiveInput {
  marketType: BinanceMarket;
  symbol: string;
  timeframe: Timeframe;
  csvText: string;
  source?: string;
  checksumSha256?: string | null;
  checksumVerified?: boolean;
  dataVersion?: string;
  registry?: HistoricalDatasetRegistry;
}

export interface IngestBinanceArchiveResult {
  bars: Bar[];
  record: HistoricalDatasetRecord;
}

/**
 * Ingests real Binance Vision CSV data (Spot, USD-M, or COIN-M), normalizes timestamps & volume classes,
 * preserves missing-bar gaps honestly without fabrication, and registers dataset metadata & quality audit.
 */
export function ingestBinanceCsvArchive(input: IngestBinanceArchiveInput): IngestBinanceArchiveResult {
  const registry = input.registry ?? sharedHistoricalDatasetRegistry;
  const parsed = parseBinanceCsvContent(input.csvText, input.marketType, 'archive');
  const stepMs = TF_MS[input.timeframe] || 3_600_000;
  const nowMs = Date.now();
  const normalizedBars = parsed.map((b) => ({
    ...b,
    closeTime: b.closeTime ?? b.t + stepMs - 1,
    isClosed: b.closeTime != null ? b.closeTime <= nowMs : true,
    isIncomplete: false,
  }));

  const record = registry.upsertFromBars(normalizedBars, {
    marketType: input.marketType,
    symbol: input.symbol,
    timeframe: input.timeframe,
    source: input.source ?? `binance-vision-${input.marketType}`,
    checksumSha256: input.checksumSha256 ?? null,
    checksumVerified: Boolean(input.checksumVerified),
    licensingStatus: 'binance_vision_non_commercial_only',
    dataVersion: input.dataVersion ?? '1.0.0',
  });

  return { bars: normalizedBars, record };
}

/**
 * Parses Binance Vision `aggTrades` CSV rows into a dedicated `HistoricalAggTradeRecord[]` schema.
 * Handles both 13-digit ms (Futures & pre-2025 Spot) and 16-digit µs (2025+ Spot) Unix epochs.
 * NEVER parses aggregate trades as OHLCV candles.
 */
export function parseBinanceAggTradesCsv(
  csvText: string,
  marketType: BinanceMarket,
  symbol: string,
  source = `binance-vision-${marketType}-aggtrades`
): { trades: HistoricalAggTradeRecord[]; skippedRows: number } {
  const lines = csvText.split(/\r?\n/);
  const trades: HistoricalAggTradeRecord[] = [];
  let skippedRows = 0;
  const symUpper = symbol.toUpperCase();

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const cols = line.split(',');
    if (cols.length < 7) {
      skippedRows++;
      continue;
    }
    const idRaw = Number(cols[0]);
    if (!Number.isFinite(idRaw)) {
      // Header row or invalid row
      if (!/^agg_trade_id$/i.test(cols[0].trim())) skippedRows++;
      continue;
    }
    const price = Number(cols[1]);
    const quantity = Number(cols[2]);
    const firstTradeId = Number(cols[3]);
    const lastTradeId = Number(cols[4]);
    const tsRaw = Number(cols[5]);
    const buyerIsMakerRaw = cols[6].trim().toLowerCase();
    const isBestMatchRaw = cols[7]?.trim().toLowerCase();

    if (
      !Number.isFinite(price) ||
      price <= 0 ||
      !Number.isFinite(quantity) ||
      quantity < 0 ||
      !Number.isFinite(tsRaw) ||
      tsRaw <= 0
    ) {
      skippedRows++;
      continue;
    }

    const isMicros = tsRaw >= 1e14;
    const timestampMs = isMicros ? Math.floor(tsRaw / 1000) : Math.floor(tsRaw);
    const buyerIsMaker = buyerIsMakerRaw === 'true' || buyerIsMakerRaw === '1';

    trades.push({
      aggTradeId: Math.floor(idRaw),
      price,
      quantity,
      firstTradeId: Number.isFinite(firstTradeId) ? Math.floor(firstTradeId) : Math.floor(idRaw),
      lastTradeId: Number.isFinite(lastTradeId) ? Math.floor(lastTradeId) : Math.floor(idRaw),
      timestampMs,
      timestampUnit: isMicros ? 'us' : 'ms',
      buyerIsMaker,
      ...(isBestMatchRaw === 'true' || isBestMatchRaw === 'false'
        ? { isBestMatch: isBestMatchRaw === 'true' }
        : {}),
      marketType,
      symbol: symUpper,
      source,
    });
  }

  return { trades, skippedRows };
}

/**
 * Resamples verified lower-timeframe bars into a higher timeframe cleanly, rejecting missing base intervals
 * without inventing synthetic candles, registers the derived series, and runs cross-TF OHLC consistency check.
 */
export function buildResampledHistoricalSeries(input: {
  baseBars: Bar[];
  baseTimeframe: Timeframe;
  targetTimeframe: Timeframe;
  marketType: MarketType;
  symbol: string;
  source?: string;
  registry?: HistoricalDatasetRegistry;
}): {
  bars: Bar[];
  record: HistoricalDatasetRecord;
  consistency: CrossTimeframeCheckResult;
} {
  const registry = input.registry ?? sharedHistoricalDatasetRegistry;
  const sortedBase = mergeAndSortBars([], input.baseBars);
  const resampled = resampleBars(sortedBase, input.baseTimeframe, input.targetTimeframe);
  const consistency = validateCrossTimeframeConsistency(
    sortedBase,
    input.baseTimeframe,
    resampled,
    input.targetTimeframe
  );

  const record = registry.upsertFromBars(resampled, {
    marketType: input.marketType,
    symbol: input.symbol,
    timeframe: input.targetTimeframe,
    source: input.source ?? `resampled-from-${input.baseTimeframe}`,
    dataVersion: '1.0.0',
  });

  return { bars: resampled, record, consistency };
}

/**
 * Returns market-accurate timeframe capabilities for Spot, USD-M Futures, COIN-M Futures,
 * synthetic, or CSV datasets (e.g., `1s` is native ONLY on Spot and never on Futures).
 */
export function getSupportedResearchTimeframes(marketType: MarketType = 'spot'): Array<{
  timeframe: Timeframe;
  marketType: MarketType;
  supportedOnMarket: boolean;
  nativeOrResampled: 'native' | 'resampled';
  baseTimeframe: Timeframe;
}> {
  return ALL_TIMEFRAMES.map((tf) => {
    const supported = isTimeframeSupportedOnMarket(tf, marketType);
    const native = isNativeTimeframe(tf, marketType);
    const base = getBaseSourceTimeframe(tf, marketType);
    return {
      timeframe: tf,
      marketType,
      supportedOnMarket: supported,
      nativeOrResampled: native ? 'native' : 'resampled',
      baseTimeframe: base,
    };
  });
}

export function registerLoadedChartDataset(input: {
  bars: Bar[];
  marketType: MarketType;
  symbol: string;
  timeframe: Timeframe;
  source?: string;
  registry?: HistoricalDatasetRegistry;
}): HistoricalDatasetRecord {
  const registry = input.registry ?? sharedHistoricalDatasetRegistry;
  return registry.upsertFromBars(input.bars, {
    marketType: input.marketType,
    symbol: input.symbol,
    timeframe: input.timeframe,
    source:
      input.source ??
      (input.marketType === 'synthetic'
        ? 'synthetic-demo'
        : input.marketType === 'csv'
          ? 'user-csv'
          : `binance-${input.marketType}-workspace`),
  });
}

export interface ResumableArchiveImportOptions {
  marketType: BinanceMarket;
  datasetType: 'klines' | 'aggTrades';
  symbol: string;
  interval?: Timeframe;
  cadence: 'monthly' | 'daily';
  periods: string[];
  store?: HistoricalDataStore;
  fetchImpl?: typeof fetch;
  existingJobId?: string;
  signal?: AbortSignal;
  onJobUpdate?: (job: HistoricalImportJob) => void;
}

/**
 * Controlled, resumable, cancellable multi-period archive importer via `/api/binance/archive`.
 * Persists checkpoints after every completed period so interrupted imports resume cleanly without
 * duplicating records or keeping millions of rows in a single JS Map.
 */
export async function importBinanceArchivesWithResume(
  opts: ResumableArchiveImportOptions
): Promise<{
  job: HistoricalImportJob;
  dataset: PersistedDatasetRecord | null;
}> {
  const store = opts.store ?? sharedHistoricalDataStore;
  const fetchFn = opts.fetchImpl ?? fetch;
  const sym = opts.symbol.toUpperCase();
  const tf: Timeframe = opts.datasetType === 'aggTrades' ? '1s' : opts.interval ?? '1h';
  const source =
    opts.datasetType === 'aggTrades'
      ? `binance-vision-${opts.marketType}-aggtrades`
      : `binance-vision-${opts.marketType}`;
  const datasetId = HistoricalDataStore.buildDatasetId({
    marketType: opts.marketType,
    symbol: sym,
    timeframe: tf,
    source,
    datasetKind: opts.datasetType,
  });

  const jobId =
    opts.existingJobId ??
    `imp_${opts.marketType}_${opts.datasetType}_${sym}_${tf}_${opts.cadence}_${opts.periods.join('_').slice(0, 32)}`;

  const existingJob = await store.getImportJob(jobId);
  const nowIso = new Date().toISOString();
  const job: HistoricalImportJob = existingJob
    ? {
        ...existingJob,
        status: 'running',
        lastError: null,
        updatedAtIso: nowIso,
      }
    : {
        id: jobId,
        datasetId,
        marketType: opts.marketType,
        datasetType: opts.datasetType,
        symbol: sym,
        interval: opts.datasetType === 'aggTrades' ? null : tf,
        cadence: opts.cadence,
        periods: [...opts.periods],
        completedPeriods: [],
        failedPeriods: [],
        totalRecordsIngested: 0,
        duplicatesSkipped: 0,
        checksumVerifiedCount: 0,
        status: 'running',
        progressPct: 0,
        lastError: null,
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
      };

  const completedSet = new Set(job.completedPeriods);
  await store.saveImportJob(job);
  opts.onJobUpdate?.({ ...job });

  let lastDataset: PersistedDatasetRecord | null = (await store.getDataset(datasetId)) ?? null;

  for (let i = 0; i < job.periods.length; i++) {
    const period = job.periods[i];
    if (completedSet.has(period)) continue;

    if (opts.signal?.aborted) {
      job.status = 'cancelled';
      job.lastError = 'Import cancelled by user; progress saved for resume.';
      await store.saveImportJob(job);
      opts.onJobUpdate?.({ ...job });
      return { job, dataset: lastDataset };
    }

    try {
      const qs = new URLSearchParams({
        datasetType: opts.datasetType,
        market: opts.marketType,
        cadence: opts.cadence,
        symbol: sym,
        period,
      });
      if (opts.datasetType === 'klines') {
        qs.set('interval', tf);
      }

      const res = await fetchFn(`/api/binance/archive?${qs.toString()}`, {
        signal: opts.signal,
      });
      const payload = (await res.json()) as {
        error?: string;
        csvText?: string;
        checksumSha256?: string;
        checksumVerified?: boolean;
      };
      if (!res.ok || !payload.csvText) {
        throw new Error(payload.error || `Archive HTTP ${res.status}`);
      }

      if (opts.datasetType === 'aggTrades') {
        const { trades } = parseBinanceAggTradesCsv(payload.csvText, opts.marketType, sym, source);
        const saved = await store.saveAggTradesDataset({
          marketType: opts.marketType,
          symbol: sym,
          source,
          trades,
          checksumSha256: payload.checksumSha256 ?? null,
          checksumVerified: Boolean(payload.checksumVerified),
          mergeWithExisting: true,
          signal: opts.signal,
        });
        lastDataset = saved.record;
        job.totalRecordsIngested += saved.newlyAdded;
        job.duplicatesSkipped += saved.duplicatesSkipped;
      } else {
        const parsed = parseBinanceCsvContent(payload.csvText, opts.marketType, 'archive');
        const stepMs = TF_MS[tf] || 3_600_000;
        const nowMs = Date.now();
        const normalizedBars = parsed.map((b) => ({
          ...b,
          closeTime: b.closeTime ?? b.t + stepMs - 1,
          isClosed: b.closeTime != null ? b.closeTime <= nowMs : true,
          isIncomplete: false,
        }));
        const saved = await store.saveBarsDataset({
          marketType: opts.marketType,
          symbol: sym,
          timeframe: tf,
          source,
          bars: normalizedBars,
          checksumSha256: payload.checksumSha256 ?? null,
          checksumVerified: Boolean(payload.checksumVerified),
          licensingStatus: 'binance_vision_non_commercial_only',
          mergeWithExisting: true,
          signal: opts.signal,
        });
        lastDataset = saved.record;
        job.totalRecordsIngested += saved.newlyAdded;
        job.duplicatesSkipped += saved.duplicatesSkipped;
      }

      if (payload.checksumVerified) job.checksumVerifiedCount += 1;
      completedSet.add(period);
      job.completedPeriods = [...completedSet];
      job.failedPeriods = job.failedPeriods.filter((f) => f.period !== period);
      job.progressPct = Math.round((job.completedPeriods.length / Math.max(1, job.periods.length)) * 100);
      await store.saveImportJob(job);
      opts.onJobUpdate?.({ ...job });
    } catch (err) {
      if (opts.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        job.status = 'cancelled';
        job.lastError = 'Import cancelled by user; progress saved for resume.';
        await store.saveImportJob(job);
        opts.onJobUpdate?.({ ...job });
        return { job, dataset: lastDataset };
      }
      const msg = err instanceof Error ? err.message : 'Archive period download failed';
      job.failedPeriods = [
        ...job.failedPeriods.filter((f) => f.period !== period),
        { period, error: msg },
      ];
      job.lastError = `${period}: ${msg}`;
      job.status = 'failed';
      await store.saveImportJob(job);
      opts.onJobUpdate?.({ ...job });
    }
  }

  if (job.completedPeriods.length === job.periods.length) {
    job.status = 'completed';
    job.progressPct = 100;
    job.lastError = null;
  } else if (job.failedPeriods.length > 0) {
    job.status = 'failed';
  } else {
    job.status = 'paused';
  }
  await store.saveImportJob(job);
  opts.onJobUpdate?.({ ...job });
  return { job, dataset: lastDataset };
}
