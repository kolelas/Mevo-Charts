import type { Bar, MarketType, Timeframe } from '../types/mevo.ts';

export const NATIVE_SPOT_TIMEFRAMES: Timeframe[] = [
  '1s',
  '1m',
  '3m',
  '5m',
  '15m',
  '30m',
  '1h',
  '2h',
  '4h',
  '6h',
  '8h',
  '12h',
  '1d',
  '3d',
  '1w',
  '1mo',
];

export const NATIVE_FUTURES_TIMEFRAMES: Timeframe[] = [
  '1m',
  '3m',
  '5m',
  '15m',
  '30m',
  '1h',
  '2h',
  '4h',
  '6h',
  '8h',
  '12h',
  '1d',
  '3d',
  '1w',
  '1mo',
];

export const CUSTOM_RESAMPLED_TIMEFRAMES: Timeframe[] = ['2m', '10m', '45m', '90m', '2d', '10d'];

export const ALL_TIMEFRAMES: Timeframe[] = [
  '1s',
  '1m',
  '2m',
  '3m',
  '5m',
  '10m',
  '15m',
  '30m',
  '45m',
  '1h',
  '90m',
  '2h',
  '4h',
  '6h',
  '8h',
  '12h',
  '1d',
  '2d',
  '3d',
  '1w',
  '10d',
  '1mo',
];

export const PRIMARY_UI_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];

export const TF_MS: Record<Timeframe, number> = {
  '1s': 1_000,
  '1m': 60_000,
  '2m': 120_000,
  '3m': 180_000,
  '5m': 300_000,
  '10m': 600_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '45m': 2_700_000,
  '1h': 3_600_000,
  '90m': 5_400_000,
  '2h': 7_200_000,
  '4h': 14_400_000,
  '6h': 21_600_000,
  '8h': 28_800_000,
  '12h': 43_200_000,
  '1d': 86_400_000,
  '2d': 172_800_000,
  '3d': 259_200_000,
  '1w': 604_800_000,
  '10d': 864_000_000,
  '1mo': 2_592_000_000, // approx 30d for scaling; calendar bounds handled explicitly
};

export function normalizeTimeframe(tf: string | undefined | null): Timeframe {
  if (!tf) return '1h';
  if (tf === '1D') return '1d';
  if (tf === '1W') return '1w';
  if (tf === '1M') return '1mo';
  if ((ALL_TIMEFRAMES as string[]).includes(tf)) return tf as Timeframe;
  return '1h';
}

export function isNativeTimeframe(tf: Timeframe, marketType: MarketType): boolean {
  if (marketType === 'spot') return NATIVE_SPOT_TIMEFRAMES.includes(tf);
  if (marketType === 'usdm' || marketType === 'coinm') return NATIVE_FUTURES_TIMEFRAMES.includes(tf);
  if (marketType === 'synthetic') return tf !== '1s' && !CUSTOM_RESAMPLED_TIMEFRAMES.includes(tf);
  return false;
}

export function isTimeframeSupportedOnMarket(tf: Timeframe, marketType: MarketType): boolean {
  if (tf === '1s') return marketType === 'spot' || marketType === 'csv';
  if (marketType === 'synthetic') return !CUSTOM_RESAMPLED_TIMEFRAMES.includes(tf);
  return true;
}

export function getBaseSourceTimeframe(targetTf: Timeframe, marketType: MarketType): Timeframe {
  if (isNativeTimeframe(targetTf, marketType)) return targetTf;
  switch (targetTf) {
    case '1s':
      return marketType === 'spot' ? '1s' : '1m';
    case '2m':
    case '10m':
      return '1m';
    case '45m':
      return '15m';
    case '90m':
      return '30m';
    case '2d':
    case '10d':
      return '1d';
    default:
      return '1m';
  }
}

export function getBucketBounds(timestampMs: number, tf: Timeframe): { start: number; end: number } {
  const d = new Date(timestampMs);
  if (tf === '1mo') {
    const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 0, 0, 0, 0);
    const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 0, 0, 0);
    return { start, end: next - 1 };
  }
  if (tf === '1w') {
    // Monday 00:00:00 UTC alignment (Binance native 1w boundary)
    const midnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0);
    const dow = (d.getUTCDay() + 6) % 7; // Mon=0..Sun=6
    const start = midnight - dow * 86_400_000;
    return { start, end: start + 7 * 86_400_000 - 1 };
  }
  const step = TF_MS[tf] || 3_600_000;
  // Epoch 0 (1970-01-01T00:00:00Z) is midnight UTC, deterministic for 2d, 3d, 10d, 1d and intraday steps
  const start = Math.floor(timestampMs / step) * step;
  return { start, end: start + step - 1 };
}

function sumNullable(a: number | null | undefined, b: number | null | undefined): number | null {
  if (a == null && b == null) return null;
  return (a ?? 0) + (b ?? 0);
}

function expectedBarsInBucket(
  bucketStart: number,
  bucketEnd: number,
  baseTf: Timeframe,
  effectiveEndMs: number
): number {
  const windowEnd = Math.min(bucketEnd, effectiveEndMs);
  if (windowEnd < bucketStart) return 0;

  if (baseTf === '1mo') {
    const startD = new Date(bucketStart);
    const endD = new Date(windowEnd);
    return (
      (endD.getUTCFullYear() - startD.getUTCFullYear()) * 12 +
      (endD.getUTCMonth() - startD.getUTCMonth()) +
      1
    );
  }

  if (baseTf === '1w') {
    return Math.max(0, Math.floor((windowEnd - bucketStart) / TF_MS['1w']) + 1);
  }

  const baseStep = TF_MS[baseTf] || 60_000;
  return Math.max(0, Math.floor((windowEnd - bucketStart + 1) / baseStep));
}

/**
 * Deterministic candle resampling engine.
 * Aggregates chronological base-timeframe candles into higher target-timeframe buckets.
 * Never fabricates missing intermediate candles; marks gaps & incomplete buckets explicitly.
 */
export function resampleBars(
  baseBars: Bar[],
  targetTf: Timeframe,
  baseTf: Timeframe,
  nowMs: number = Date.now()
): Bar[] {
  if (!baseBars.length) return [];
  if (targetTf === baseTf) return baseBars;

  const sorted = baseBars
    .slice()
    .sort((a, b) => a.t - b.t)
    .filter((b, i, arr) => i === 0 || b.t !== arr[i - 1].t);

  const baseStep = TF_MS[baseTf] || 60_000;
  const buckets = new Map<number, { start: number; end: number; items: Bar[] }>();

  for (const bar of sorted) {
    const bounds = getBucketBounds(bar.t, targetTf);
    let bucket = buckets.get(bounds.start);
    if (!bucket) {
      bucket = { start: bounds.start, end: bounds.end, items: [] };
      buckets.set(bounds.start, bucket);
    }
    bucket.items.push(bar);
  }

  const out: Bar[] = [];
  const orderedKeys = Array.from(buckets.keys()).sort((a, b) => a - b);

  for (let idx = 0; idx < orderedKeys.length; idx++) {
    const key = orderedKeys[idx];
    const bucket = buckets.get(key)!;
    const items = bucket.items;
    const first = items[0];
    const last = items[items.length - 1];

    let hi = -Infinity;
    let lo = Infinity;
    let v = 0;
    let buyVol = 0;
    let sellVol = 0;
    let qVol: number | null = null;
    let trades: number | null = null;
    let tbBase: number | null = null;
    let tbQuote: number | null = null;
    let cVol: number | null = null;
    let bVol: number | null = null;
    let tbContract: number | null = null;
    let internalMissingCount = 0;
    let childMissingCount = 0;
    let hasChildMissing = false;

    const effectiveVolClass = (x: Bar) =>
      x.volumeClass ??
      (x.marketType === 'coinm'
        ? 'ACTUAL_EXCHANGE_CONTRACT'
        : x.marketType === 'synthetic'
          ? 'SYNTHETIC_DEMO'
          : x.marketType === 'csv'
            ? 'IMPORTED_FILE'
            : 'ACTUAL_EXCHANGE_BASE');

    const firstVolClass = effectiveVolClass(first);
    let uniformVolClass = true;
    const firstProv = first.deltaProvenance;
    let uniformDeltaProv = Boolean(firstProv);
    const firstMarketType = first.marketType;
    let uniformMarketType = Boolean(firstMarketType);
    let anyInvalidRelation = false;
    let allVerifiedTaker = items.every((x) => {
      if (x.deltaProvenance === 'INVALID_VOLUME_RELATION' || Boolean(x.volumeValidationError)) {
        anyInvalidRelation = true;
        return false;
      }
      if (x.marketType === 'synthetic' || x.volumeClass === 'SYNTHETIC_DEMO' || x.deltaProvenance === 'SYNTHETIC' || x.deltaProvenance === 'ESTIMATED') {
        return false;
      }
      if (x.hasVerifiedTakerDelta === true) return true;
      if (x.hasVerifiedTakerDelta === false) return false;
      // Backwards compatibility for legacy constructed fixtures with explicit taker-buy fields
      return x.marketType !== 'csv' && (x.takerBuyBaseVolume != null || x.takerBuyContractVolume != null);
    });

    for (let j = 0; j < items.length; j++) {
      const b = items[j];
      if (b.h > hi) hi = b.h;
      if (b.l < lo) lo = b.l;
      v += b.v;
      buyVol += b.buyVol || 0;
      sellVol += b.sellVol || 0;
      qVol = sumNullable(qVol, b.quoteAssetVolume);
      trades = sumNullable(trades, b.numberOfTrades);
      tbBase = sumNullable(tbBase, b.takerBuyBaseVolume);
      tbQuote = sumNullable(tbQuote, b.takerBuyQuoteVolume);
      cVol = sumNullable(cVol, b.contractVolume);
      bVol = sumNullable(bVol, b.baseAssetVolume);
      tbContract = sumNullable(tbContract, b.takerBuyContractVolume);

      if (effectiveVolClass(b) !== firstVolClass) uniformVolClass = false;
      if (b.deltaProvenance !== firstProv) uniformDeltaProv = false;
      if (b.marketType !== firstMarketType) uniformMarketType = false;
      if (b.hasMissingBaseBars) {
        hasChildMissing = true;
        childMissingCount += b.missingBaseBarCount ?? 0;
      }

      if (j > 0) {
        if (baseTf === '1mo') {
          const prevD = new Date(items[j - 1].t);
          const curD = new Date(b.t);
          const monthDiff =
            (curD.getUTCFullYear() - prevD.getUTCFullYear()) * 12 +
            (curD.getUTCMonth() - prevD.getUTCMonth());
          if (monthDiff > 1) internalMissingCount += monthDiff - 1;
        } else {
          const diff = b.t - items[j - 1].t;
          if (diff > baseStep * 1.5) {
            internalMissingCount += Math.max(1, Math.round(diff / baseStep) - 1);
          }
        }
      }
    }

    if (!uniformVolClass || !uniformMarketType) {
      allVerifiedTaker = false;
    }

    const isBucketClosedByClock = bucket.end < nowMs;
    const isTrailingUnclosed = !isBucketClosedByClock || items.some((x) => x.isClosed === false);
    const fullExpectedCount = expectedBarsInBucket(bucket.start, bucket.end, baseTf, bucket.end);
    const elapsedExpectedCount = isBucketClosedByClock
      ? fullExpectedCount
      : expectedBarsInBucket(bucket.start, bucket.end, baseTf, nowMs);

    // Check missing bars at start/end of bucket cleanly without treating unelapsed future bars as missing.
    // For the very first bucket in a partial history fetch, truncated leading history marks isIncomplete
    // rather than inflating missingBaseBarCount unless there are internal or trailing gaps.
    let leadingMissingCount = 0;
    let trailingMissingCount = 0;
    if (baseTf !== '1mo') {
      if (idx > 0 && items[0].t > bucket.start + baseStep * 0.5) {
        leadingMissingCount = Math.max(1, Math.round((items[0].t - bucket.start) / baseStep));
      }
      const expectedEndStart = isBucketClosedByClock
        ? bucket.end + 1 - baseStep
        : bucket.start + Math.max(0, elapsedExpectedCount - 1) * baseStep;
      if (
        (idx < orderedKeys.length - 1 || isBucketClosedByClock) &&
        last.t < expectedEndStart - baseStep * 0.5
      ) {
        trailingMissingCount = Math.max(1, Math.round((expectedEndStart - last.t) / baseStep));
      } else if (
        !isBucketClosedByClock &&
        elapsedExpectedCount > items.length &&
        last.t < expectedEndStart - baseStep * 0.5
      ) {
        trailingMissingCount = Math.max(1, Math.round((expectedEndStart - last.t) / baseStep));
      }
    } else if (idx > 0 && elapsedExpectedCount > items.length) {
      trailingMissingCount = Math.max(0, elapsedExpectedCount - items.length - internalMissingCount);
    }

    const missingBaseBarCount = leadingMissingCount + internalMissingCount + trailingMissingCount + childMissingCount;
    const hasMissingBaseBars =
      internalMissingCount > 0 ||
      leadingMissingCount > 0 ||
      trailingMissingCount > 0 ||
      hasChildMissing;

    const startsAfterBucketOpen =
      baseTf !== '1mo' ? items[0].t > bucket.start + baseStep * 0.5 : false;
    const isIncomplete =
      isTrailingUnclosed ||
      (idx === 0 && startsAfterBucketOpen) ||
      (isBucketClosedByClock && items.length < fullExpectedCount && idx === orderedKeys.length - 1);

    const deltaProvenance = !uniformVolClass
      ? 'MIXED_VOLUME_UNITS'
      : anyInvalidRelation
        ? 'INVALID_VOLUME_RELATION'
        : !uniformMarketType
          ? 'MIXED_PROVENANCE'
          : allVerifiedTaker
            ? uniformDeltaProv && firstProv
              ? firstProv
              : first.marketType === 'coinm'
                ? 'EXCHANGE_TAKER_CONTRACT'
                : 'EXCHANGE_TAKER_BASE'
            : uniformDeltaProv && (firstProv === 'SYNTHETIC' || firstProv === 'ESTIMATED')
              ? firstProv
              : 'UNAVAILABLE';

    const shouldPreserveDelta = allVerifiedTaker || deltaProvenance === 'SYNTHETIC' || deltaProvenance === 'ESTIMATED';

    out.push({
      t: bucket.start,
      openTime: bucket.start,
      closeTime: bucket.end,
      rawOpenTime: String(bucket.start),
      timestampUnit: 'ms',
      o: first.o,
      h: hi,
      l: lo,
      c: last.c,
      v,
      buyVol: shouldPreserveDelta ? buyVol : 0,
      sellVol: shouldPreserveDelta ? sellVol : 0,
      delta: shouldPreserveDelta ? buyVol - sellVol : 0,
      quoteAssetVolume: qVol,
      numberOfTrades: trades,
      takerBuyBaseVolume: allVerifiedTaker ? tbBase : null,
      takerBuyQuoteVolume: allVerifiedTaker ? tbQuote : null,
      takerBuyContractVolume: allVerifiedTaker ? tbContract : null,
      contractVolume: cVol,
      baseAssetVolume: bVol,
      volumeClass: uniformVolClass ? firstVolClass : undefined,
      hasVerifiedTakerDelta: allVerifiedTaker,
      deltaProvenance,
      marketType: uniformMarketType ? first.marketType : undefined,
      seriesType: first.seriesType,
      contractType: first.contractType,
      isClosed: !isTrailingUnclosed,
      isResampled: true,
      isIncomplete,
      hasMissingBaseBars,
      missingBaseBarCount,
      sourceLayer: 'resampled',
    });
  }

  return out;
}
