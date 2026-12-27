import type { Bar, MarketType, Timeframe } from '../../types/mevo.ts';
import {
  type BinanceMarket,
  mergeAndSortBars,
  parseBinanceCsvContent,
} from '../binanceAdapters.ts';
import { ALL_TIMEFRAMES, getBaseSourceTimeframe, resampleBars, TF_MS } from '../timeframes.ts';
import {
  type CrossTimeframeCheckResult,
  type HistoricalDatasetRecord,
  type HistoricalDatasetRegistry,
  sharedHistoricalDatasetRegistry,
  validateCrossTimeframeConsistency,
} from './datasetRegistry.ts';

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

export function getSupportedResearchTimeframes(): Array<{
  timeframe: Timeframe;
  nativeOrResampled: 'native' | 'resampled';
  baseTimeframe: Timeframe;
}> {
  return ALL_TIMEFRAMES.map((tf) => {
    const base = getBaseSourceTimeframe(tf);
    return {
      timeframe: tf,
      nativeOrResampled: base === tf ? 'native' : 'resampled',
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
