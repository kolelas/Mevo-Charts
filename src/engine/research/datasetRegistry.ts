import type { Bar, MarketType, Timeframe } from '../../types/mevo.ts';
import { TF_MS } from '../timeframes.ts';

export type DatasetLicensingStatus =
  | 'binance_vision_non_commercial_only'
  | 'user_imported_csv'
  | 'synthetic_test_fixture'
  | 'exchange_rest_ephemeral';

export type DatasetQualityStatus = 'VERIFIED' | 'DEGRADED_GAPS' | 'ANOMALIES_DETECTED' | 'FAILED_INTEGRITY' | 'SYNTHETIC_FIXTURE';

export type DatasetNormalizationStatus =
  | 'normalized_utc_ms'
  | 'microsecond_to_ms_normalized'
  | 'unverified_timestamps';

export interface HistoricalDataQualityAudit {
  barCount: number;
  missingCandleCount: number;
  duplicateRecordCount: number;
  outOfOrderTimestampCount: number;
  incorrectTimestampCount: number;
  invalidOhlcCount: number;
  impossibleCandleCount: number;
  volumeValidationErrorCount: number;
  discontinuityFlags: string[];
  gapIntervals: Array<{ afterIndex: number; fromTs: number; toTs: number; missingCount: number }>;
  outlierJumpIndices: number[];
  contentRevisionHash: string;
  qualityStatus: DatasetQualityStatus;
}

export interface CrossTimeframeCheckResult {
  compatible: boolean;
  ltf: Timeframe;
  htf: Timeframe;
  comparedBuckets: number;
  mismatchedBuckets: number;
  maxCloseRelDiffPct: number;
  notes: string[];
}

export interface HistoricalDatasetRecord {
  id: string;
  exchange: string;
  marketType: MarketType;
  symbol: string;
  timeframe: Timeframe;
  startTimestampMs: number;
  endTimestampMs: number;
  recordCount: number;
  source: string;
  downloadDateIso: string;
  dataVersion: string;
  checksumSha256: string | null;
  checksumVerified: boolean;
  dataQualityStatus: DatasetQualityStatus;
  licensingStatus: DatasetLicensingStatus;
  licensingNotes: string;
  missingCandleCount: number;
  duplicateRecordCount: number;
  timestampUnit: 'ms' | 'us' | 'mixed';
  normalizationStatus: DatasetNormalizationStatus;
  isSynthetic: boolean;
  revisionCount: number;
  revisionDetected: boolean;
  revisionNotes: string[];
  audit: HistoricalDataQualityAudit;
}

export const BINANCE_VISION_LICENSING_POLICY = {
  sourceName: 'Binance Public Data / data.binance.vision',
  repositoryUrl: 'https://github.com/binance/binance-public-data',
  archiveHost: 'https://data.binance.vision/',
  permittedScope:
    'Free access is permitted strictly for personal trading, educational/academic research, and internal non-commercial historical backtesting.',
  commercialRestrictions:
    'Not public domain. Commercial redistribution, reselling, or third-party enterprise product redistribution requires a separate written license agreement with Binance (data.licensing@binance.com).',
  timestampNormalizationRule:
    'Spot klines/trades archives transitioned to 16-digit microsecond Unix epochs from 2025-01-01 UTC onward; USD-M and COIN-M futures remain 13-digit millisecond Unix epochs. Both are normalized to UTC ms while preserving raw timestampUnit.',
} as const;

export function computeSeriesRevisionHash(bars: Bar[]): string {
  // Deterministic 64-bit FNV-1a-style pair encoded as compact hex over canonical OHLCV values
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const line = `${b.t}|${b.o}|${b.h}|${b.l}|${b.c}|${b.v}|${b.numberOfTrades ?? ''}`;
    for (let k = 0; k < line.length; k++) {
      const ch = line.charCodeAt(k);
      h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
    }
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export function auditHistoricalDataset(
  bars: Bar[],
  tf: Timeframe,
  marketType: MarketType
): HistoricalDataQualityAudit {
  if (!bars.length) {
    return {
      barCount: 0,
      missingCandleCount: 0,
      duplicateRecordCount: 0,
      outOfOrderTimestampCount: 0,
      incorrectTimestampCount: 0,
      invalidOhlcCount: 0,
      impossibleCandleCount: 0,
      volumeValidationErrorCount: 0,
      discontinuityFlags: ['Empty dataset: zero candle records'],
      gapIntervals: [],
      outlierJumpIndices: [],
      contentRevisionHash: '0000000000000000',
      qualityStatus: marketType === 'synthetic' ? 'SYNTHETIC_FIXTURE' : 'FAILED_INTEGRITY',
    };
  }

  const expectedStepMs = TF_MS[tf] || 3_600_000;
  let duplicateRecordCount = 0;
  let missingCandleCount = 0;
  let outOfOrderTimestampCount = 0;
  let incorrectTimestampCount = 0;
  let invalidOhlcCount = 0;
  let impossibleCandleCount = 0;
  let volumeValidationErrorCount = 0;
  const gapIntervals: HistoricalDataQualityAudit['gapIntervals'] = [];
  const outlierJumpIndices: number[] = [];
  const seenTs = new Set<number>();

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];

    // Timestamp & alignment validity
    if (!Number.isFinite(b.t) || b.t <= 0 || b.t > 4_102_444_800_000) {
      incorrectTimestampCount++;
    } else if (b.closeTime != null && b.closeTime < b.t) {
      incorrectTimestampCount++;
    }

    if (seenTs.has(b.t)) {
      duplicateRecordCount++;
    } else {
      seenTs.add(b.t);
    }

    // OHLC geometric integrity
    const finiteOhlc =
      Number.isFinite(b.o) && Number.isFinite(b.h) && Number.isFinite(b.l) && Number.isFinite(b.c);
    if (!finiteOhlc || b.o <= 0 || b.h <= 0 || b.l <= 0 || b.c <= 0) {
      invalidOhlcCount++;
    } else {
      const topBody = Math.max(b.o, b.c);
      const botBody = Math.min(b.o, b.c);
      if (b.h < b.l || b.h + 1e-12 < topBody || b.l - 1e-12 > botBody) {
        impossibleCandleCount++;
      }
    }

    // Volume & taker provenance validation
    if (!Number.isFinite(b.v) || b.v < 0 || Boolean(b.volumeValidationError)) {
      volumeValidationErrorCount++;
    } else {
      const baseVol = b.baseAssetVolume ?? b.v;
      const takerVol = b.takerBuyBaseVolume ?? (b.hasVerifiedTakerDelta ? b.buyVol : null);
      if (
        takerVol != null &&
        Number.isFinite(takerVol) &&
        (takerVol < 0 || takerVol > baseVol + Math.max(1e-9, Math.abs(baseVol) * 1e-6))
      ) {
        volumeValidationErrorCount++;
      }
    }

    if (i > 0) {
      const prev = bars[i - 1];
      const diff = b.t - prev.t;
      if (diff < 0) {
        outOfOrderTimestampCount++;
      } else if (diff > 0) {
        if (tf === '1mo') {
          const pd = new Date(prev.t);
          const cd = new Date(b.t);
          const mDiff =
            (cd.getUTCFullYear() - pd.getUTCFullYear()) * 12 + (cd.getUTCMonth() - pd.getUTCMonth());
          if (mDiff > 1) {
            const miss = mDiff - 1;
            missingCandleCount += miss;
            gapIntervals.push({ afterIndex: i - 1, fromTs: prev.t, toTs: b.t, missingCount: miss });
          }
        } else if (diff > expectedStepMs * 1.5) {
          const miss = Math.max(1, Math.round(diff / expectedStepMs) - 1);
          missingCandleCount += miss;
          gapIntervals.push({ afterIndex: i - 1, fromTs: prev.t, toTs: b.t, missingCount: miss });
        }
      }

      if (prev.c > 0 && b.o > 0 && Math.abs(b.o - prev.c) / prev.c > 0.35) {
        outlierJumpIndices.push(i);
      }
    }

    if (b.isResampled && b.hasMissingBaseBars && (b.missingBaseBarCount ?? 0) > 0) {
      missingCandleCount += b.missingBaseBarCount ?? 0;
    }
  }

  const discontinuityFlags: string[] = [];
  if (outOfOrderTimestampCount > 0) discontinuityFlags.push(`${outOfOrderTimestampCount} out-of-order timestamp(s)`);
  if (incorrectTimestampCount > 0) discontinuityFlags.push(`${incorrectTimestampCount} malformed timestamp(s)`);
  if (invalidOhlcCount > 0) discontinuityFlags.push(`${invalidOhlcCount} non-positive/NaN OHLC row(s)`);
  if (impossibleCandleCount > 0) discontinuityFlags.push(`${impossibleCandleCount} geometrically impossible candle(s)`);
  if (volumeValidationErrorCount > 0) discontinuityFlags.push(`${volumeValidationErrorCount} invalid volume relationship(s)`);
  if (duplicateRecordCount > 0) discontinuityFlags.push(`${duplicateRecordCount} duplicate timestamp(s)`);
  if (missingCandleCount > 0) discontinuityFlags.push(`${missingCandleCount} missing historical bar(s) — NOT fabricated`);
  if (outlierJumpIndices.length > 0) discontinuityFlags.push(`${outlierJumpIndices.length} >35% open-vs-prevClose dislocation(s)`);

  let qualityStatus: DatasetQualityStatus = 'VERIFIED';
  if (marketType === 'synthetic') {
    qualityStatus = 'SYNTHETIC_FIXTURE';
  } else if (
    outOfOrderTimestampCount > 0 ||
    incorrectTimestampCount > 0 ||
    invalidOhlcCount > 0 ||
    impossibleCandleCount > 0
  ) {
    qualityStatus = 'FAILED_INTEGRITY';
  } else if (volumeValidationErrorCount > 0 || duplicateRecordCount > 0 || outlierJumpIndices.length > 0) {
    qualityStatus = 'ANOMALIES_DETECTED';
  } else if (missingCandleCount > 0) {
    qualityStatus = 'DEGRADED_GAPS';
  }

  return {
    barCount: bars.length,
    missingCandleCount,
    duplicateRecordCount,
    outOfOrderTimestampCount,
    incorrectTimestampCount,
    invalidOhlcCount,
    impossibleCandleCount,
    volumeValidationErrorCount,
    discontinuityFlags,
    gapIntervals: gapIntervals.slice(-24),
    outlierJumpIndices: outlierJumpIndices.slice(-24),
    contentRevisionHash: computeSeriesRevisionHash(bars),
    qualityStatus,
  };
}

/**
 * Verifies OHLC consistency when rolling up completed LTF candles into aligned HTF buckets.
 */
export function validateCrossTimeframeConsistency(
  ltfBars: Bar[],
  ltf: Timeframe,
  htfBars: Bar[],
  htf: Timeframe
): CrossTimeframeCheckResult {
  const ltfMs = TF_MS[ltf];
  const htfMs = TF_MS[htf];
  if (!ltfMs || !htfMs || ltfMs >= htfMs || !ltfBars.length || !htfBars.length) {
    return {
      compatible: false,
      ltf,
      htf,
      comparedBuckets: 0,
      mismatchedBuckets: 0,
      maxCloseRelDiffPct: 0,
      notes: ['Cross-timeframe validation requires valid strictly smaller LTF series and populated HTF series.'],
    };
  }

  const expectedSubBars = Math.round(htfMs / ltfMs);
  const buckets = new Map<number, Bar[]>();
  for (const b of ltfBars) {
    if (b.isClosed === false) continue;
    const bucketStart = Math.floor(b.t / htfMs) * htfMs;
    const list = buckets.get(bucketStart);
    if (list) list.push(b);
    else buckets.set(bucketStart, [b]);
  }

  let comparedBuckets = 0;
  let mismatchedBuckets = 0;
  let maxCloseRelDiffPct = 0;
  const notes: string[] = [];

  for (const hb of htfBars) {
    if (hb.isClosed === false) continue;
    const subs = buckets.get(hb.t);
    if (!subs || subs.length < expectedSubBars) continue; // Only compare complete LTF buckets
    comparedBuckets++;
    const sorted = [...subs].sort((a, b) => a.t - b.t);
    const aggOpen = sorted[0].o;
    const aggClose = sorted[sorted.length - 1].c;
    const aggHigh = Math.max(...sorted.map((s) => s.h));
    const aggLow = Math.min(...sorted.map((s) => s.l));

    const closeRelDiffPct = hb.c > 0 ? (Math.abs(hb.c - aggClose) / hb.c) * 100 : 0;
    if (closeRelDiffPct > maxCloseRelDiffPct) maxCloseRelDiffPct = closeRelDiffPct;

    const tol = Math.max(1e-6, Math.abs(hb.c) * 0.0005);
    if (
      Math.abs(hb.o - aggOpen) > tol ||
      Math.abs(hb.h - aggHigh) > tol ||
      Math.abs(hb.l - aggLow) > tol ||
      Math.abs(hb.c - aggClose) > tol
    ) {
      mismatchedBuckets++;
    }
  }

  if (comparedBuckets === 0) {
    notes.push(`No overlapping complete ${htf} buckets formed by ${expectedSubBars}x ${ltf} bars.`);
  } else if (mismatchedBuckets > 0) {
    notes.push(`${mismatchedBuckets}/${comparedBuckets} complete ${htf} bucket(s) diverged from ${ltf} OHLC rollup.`);
  }

  return {
    compatible: comparedBuckets > 0 && mismatchedBuckets === 0,
    ltf,
    htf,
    comparedBuckets,
    mismatchedBuckets,
    maxCloseRelDiffPct: Number(maxCloseRelDiffPct.toFixed(6)),
    notes,
  };
}

export interface UpsertDatasetMeta {
  exchange?: string;
  marketType: MarketType;
  symbol: string;
  timeframe: Timeframe;
  source: string;
  dataVersion?: string;
  checksumSha256?: string | null;
  checksumVerified?: boolean;
  licensingStatus?: DatasetLicensingStatus;
  downloadDateIso?: string;
}

export class HistoricalDatasetRegistry {
  private readonly records = new Map<string, HistoricalDatasetRecord>();

  public static buildKey(marketType: MarketType, symbol: string, timeframe: Timeframe, source: string): string {
    return `${marketType.toLowerCase()}::${symbol.toUpperCase()}::${timeframe}::${source.toLowerCase()}`;
  }

  public upsertFromBars(bars: Bar[], meta: UpsertDatasetMeta): HistoricalDatasetRecord {
    const id = HistoricalDatasetRegistry.buildKey(meta.marketType, meta.symbol, meta.timeframe, meta.source);
    const prev = this.records.get(id);
    const audit = auditHistoricalDataset(bars, meta.timeframe, meta.marketType);
    const isSynthetic =
      meta.marketType === 'synthetic' ||
      bars.some((b) => b.volumeClass === 'SYNTHETIC_DEMO' || b.deltaProvenance === 'SYNTHETIC');

    const hasUs = bars.some((b) => b.timestampUnit === 'us');
    const hasMs = bars.some((b) => b.timestampUnit !== 'us');
    const timestampUnit: HistoricalDatasetRecord['timestampUnit'] =
      hasUs && hasMs ? 'mixed' : hasUs ? 'us' : 'ms';
    const normalizationStatus: DatasetNormalizationStatus =
      audit.incorrectTimestampCount > 0
        ? 'unverified_timestamps'
        : hasUs
          ? 'microsecond_to_ms_normalized'
          : 'normalized_utc_ms';

    const licensingStatus: DatasetLicensingStatus =
      meta.licensingStatus ??
      (isSynthetic
        ? 'synthetic_test_fixture'
        : meta.source.includes('vision') || meta.source.includes('archive')
          ? 'binance_vision_non_commercial_only'
          : meta.marketType === 'csv'
            ? 'user_imported_csv'
            : 'exchange_rest_ephemeral');

    const licensingNotes =
      licensingStatus === 'binance_vision_non_commercial_only'
        ? `${BINANCE_VISION_LICENSING_POLICY.permittedScope} ${BINANCE_VISION_LICENSING_POLICY.commercialRestrictions}`
        : licensingStatus === 'synthetic_test_fixture'
          ? 'Synthetic mathematical test fixture only; NOT historical exchange market data.'
          : licensingStatus === 'user_imported_csv'
            ? 'User-supplied CSV dataset; verify upstream vendor rights before redistribution.'
            : 'Live/recent exchange REST cache subject to exchange API terms.';

    let revisionCount = prev?.revisionCount ?? 1;
    let revisionDetected = false;
    const revisionNotes = prev ? [...prev.revisionNotes] : [];

    if (prev && prev.audit.contentRevisionHash !== audit.contentRevisionHash) {
      // Check if an overlapping timestamp span altered previously stored bars (not merely extending tail)
      const prevEnd = prev.endTimestampMs;
      const prevStart = prev.startTimestampMs;
      const curStart = bars[0]?.t ?? 0;
      const curEnd = bars[bars.length - 1]?.t ?? 0;
      const overlapsSameWindow = curStart <= prevEnd && curEnd >= prevStart && prev.recordCount === bars.length;
      if (overlapsSameWindow || (meta.checksumSha256 && prev.checksumSha256 && meta.checksumSha256 !== prev.checksumSha256)) {
        revisionCount += 1;
        revisionDetected = true;
        revisionNotes.push(
          `Revision #${revisionCount} detected on ${new Date().toISOString()}: hash changed ${prev.audit.contentRevisionHash} -> ${audit.contentRevisionHash}.`
        );
      }
    }

    const exchange =
      meta.exchange ||
      (meta.marketType === 'spot'
        ? 'BINANCE-SPOT'
        : meta.marketType === 'usdm'
          ? 'BINANCE-USDM'
          : meta.marketType === 'coinm'
            ? 'BINANCE-COINM'
            : meta.marketType === 'synthetic'
              ? 'SYNTHETIC-FIXTURE'
              : 'USER-IMPORT');

    const record: HistoricalDatasetRecord = {
      id,
      exchange,
      marketType: meta.marketType,
      symbol: meta.symbol.toUpperCase(),
      timeframe: meta.timeframe,
      startTimestampMs: bars[0]?.t ?? 0,
      endTimestampMs: bars[bars.length - 1]?.t ?? 0,
      recordCount: bars.length,
      source: meta.source,
      downloadDateIso: meta.downloadDateIso || new Date().toISOString(),
      dataVersion: meta.dataVersion || '1.0.0',
      checksumSha256: meta.checksumSha256 ?? null,
      checksumVerified: Boolean(meta.checksumVerified),
      dataQualityStatus: isSynthetic ? 'SYNTHETIC_FIXTURE' : audit.qualityStatus,
      licensingStatus,
      licensingNotes,
      missingCandleCount: audit.missingCandleCount,
      duplicateRecordCount: audit.duplicateRecordCount,
      timestampUnit,
      normalizationStatus,
      isSynthetic,
      revisionCount,
      revisionDetected,
      revisionNotes: revisionNotes.slice(-10),
      audit,
    };

    this.records.set(id, record);
    return record;
  }

  public getRecord(id: string): HistoricalDatasetRecord | undefined {
    return this.records.get(id);
  }

  public listRecords(filters?: {
    marketType?: MarketType;
    symbol?: string;
    timeframe?: Timeframe;
    excludeSynthetic?: boolean;
  }): HistoricalDatasetRecord[] {
    let items = [...this.records.values()];
    if (filters?.marketType) items = items.filter((r) => r.marketType === filters.marketType);
    if (filters?.symbol) {
      const sym = filters.symbol.toUpperCase();
      items = items.filter((r) => r.symbol === sym);
    }
    if (filters?.timeframe) items = items.filter((r) => r.timeframe === filters.timeframe);
    if (filters?.excludeSynthetic) items = items.filter((r) => !r.isSynthetic);
    return items.sort((a, b) => b.endTimestampMs - a.endTimestampMs);
  }

  public getSummaryStats(): {
    totalDatasets: number;
    realDatasets: number;
    syntheticFixtures: number;
    totalRealCandles: number;
    totalSyntheticCandles: number;
    distinctRealSymbols: number;
    distinctTimeframes: Timeframe[];
    earliestRealTimestampMs: number | null;
    latestRealTimestampMs: number | null;
    totalMissingBarsReported: number;
  } {
    const all = [...this.records.values()];
    const real = all.filter((r) => !r.isSynthetic);
    const synth = all.filter((r) => r.isSynthetic);
    const syms = new Set(real.map((r) => `${r.marketType}:${r.symbol}`));
    const tfs = [...new Set(real.map((r) => r.timeframe))];
    const starts = real.map((r) => r.startTimestampMs).filter((t) => t > 0);
    const ends = real.map((r) => r.endTimestampMs).filter((t) => t > 0);

    return {
      totalDatasets: all.length,
      realDatasets: real.length,
      syntheticFixtures: synth.length,
      totalRealCandles: real.reduce((s, r) => s + r.recordCount, 0),
      totalSyntheticCandles: synth.reduce((s, r) => s + r.recordCount, 0),
      distinctRealSymbols: syms.size,
      distinctTimeframes: tfs,
      earliestRealTimestampMs: starts.length ? Math.min(...starts) : null,
      latestRealTimestampMs: ends.length ? Math.max(...ends) : null,
      totalMissingBarsReported: real.reduce((s, r) => s + r.missingCandleCount, 0),
    };
  }
}

export const sharedHistoricalDatasetRegistry = new HistoricalDatasetRegistry();
