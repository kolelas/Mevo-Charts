import type { Bar, DrawingObject, SharedCrosshairState, VisibleTimeRange } from '../types/mevo';

export interface NearestBarMatch {
  index: number;
  bar: Bar;
  exact: boolean;
  withinTolerance: boolean;
  deltaMs: number;
}

/**
 * Estimates median positive timestamp step across bars (used for sane crosshair tolerance).
 */
export function estimateBarStepMs(bars: Bar[]): number {
  if (bars.length < 2) return 0;
  const diffs: number[] = [];
  const start = Math.max(1, bars.length - 64);
  for (let i = start; i < bars.length; i++) {
    const d = bars[i].t - bars[i - 1].t;
    if (Number.isFinite(d) && d > 0) diffs.push(d);
  }
  if (!diffs.length) return 0;
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)];
}

/**
 * Binary-searches sorted bars by timestamp to find the nearest candle.
 * Handles exact hits, missing candles, different timeframes, and out-of-coverage timestamps.
 */
export function findNearestBarIndexByTimestamp(
  bars: Bar[],
  targetTs: number,
  maxToleranceMs?: number
): NearestBarMatch | null {
  if (!bars.length || !Number.isFinite(targetTs)) return null;

  let lo = 0;
  let hi = bars.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const t = bars[mid].t;
    if (t === targetTs) {
      return { index: mid, bar: bars[mid], exact: true, withinTolerance: true, deltaMs: 0 };
    }
    if (t < targetTs) lo = mid + 1;
    else hi = mid - 1;
  }

  let bestIdx: number;
  if (lo >= bars.length) bestIdx = bars.length - 1;
  else if (hi < 0) bestIdx = 0;
  else {
    const dHi = Math.abs(targetTs - bars[hi].t);
    const dLo = Math.abs(bars[lo].t - targetTs);
    bestIdx = dHi <= dLo ? hi : lo;
  }

  const deltaMs = Math.abs(targetTs - bars[bestIdx].t);
  const step = estimateBarStepMs(bars);
  // Default tolerance: allow matching inside the bar bucket or within 1.5× bar step
  const tol = maxToleranceMs != null ? maxToleranceMs : step > 0 ? step * 1.5 : Infinity;

  return {
    index: bestIdx,
    bar: bars[bestIdx],
    exact: deltaMs === 0,
    withinTolerance: deltaMs <= tol,
    deltaMs,
  };
}

/**
 * Returns the visible [startTs, endTs] timestamp window for a chart slice.
 */
export function getVisibleTimeRange(
  bars: Bar[],
  viewCount: number,
  offset: number
): VisibleTimeRange | null {
  if (!bars.length) return null;
  const vc = Math.max(15, Math.min(bars.length, Math.round(viewCount)));
  const safeOff = Math.max(0, Math.min(Math.max(0, bars.length - 15), Math.round(offset)));
  const endIdx = Math.max(vc, bars.length - safeOff);
  const startIdx = Math.max(0, endIdx - vc);
  const startBar = bars[startIdx];
  const endBar = bars[Math.min(bars.length - 1, endIdx - 1)];
  if (!startBar || !endBar) return null;
  return { startTs: startBar.t, endTs: endBar.t };
}

/**
 * Computes `{ viewCount, offset }` for a target chart so it displays the same
 * visible time range `[startTs, endTs]` while preserving its own timeframe interval.
 * Returns null if the target chart has no bars overlapping the range at all.
 */
export function computeSyncedRangeForChart(
  bars: Bar[],
  range: VisibleTimeRange,
  minViewCount = 15,
  maxViewCount = 450
): { viewCount: number; offset: number } | null {
  if (!bars.length || !Number.isFinite(range.startTs) || !Number.isFinite(range.endTs)) return null;
  if (range.endTs < range.startTs) return null;

  const firstTs = bars[0].t;
  const lastTs = bars[bars.length - 1].t;
  const step = estimateBarStepMs(bars);
  const edgeTol = step > 0 ? step * 1.5 : 0;

  // No overlap with this chart's historical coverage
  if (range.endTs < firstTs - edgeTol || range.startTs > lastTs + edgeTol) {
    return null;
  }

  const startMatch = findNearestBarIndexByTimestamp(bars, Math.max(range.startTs, firstTs), Infinity);
  const endMatch = findNearestBarIndexByTimestamp(bars, Math.min(range.endTs, lastTs), Infinity);
  if (!startMatch || !endMatch) return null;

  const sIdx = Math.min(startMatch.index, endMatch.index);
  const eIdx = Math.max(startMatch.index, endMatch.index);

  const rawCount = eIdx - sIdx + 1;
  const viewCount = Math.max(
    Math.min(minViewCount, bars.length),
    Math.min(maxViewCount, Math.min(bars.length, rawCount))
  );
  const endExclusive = Math.min(bars.length, Math.max(viewCount, eIdx + 1));
  const rawOffset = bars.length - endExclusive;
  const maxOffset = Math.max(0, bars.length - Math.min(minViewCount, bars.length));
  const offset = Math.max(0, Math.min(maxOffset, rawOffset));

  return { viewCount, offset };
}

/**
 * Attaches timestamp anchors (`t1`, `t2`) to a drawing from its source bars so it survives
 * historical backfill prepends and multi-timeframe synchronization.
 */
export function anchorDrawingWithTimestamps(drawing: DrawingObject, bars: Bar[]): DrawingObject {
  const b1 = bars[drawing.i1];
  const b2 = bars[drawing.i2];
  return {
    ...drawing,
    t1: drawing.t1 ?? (b1 ? b1.t : undefined),
    t2: drawing.t2 ?? (b2 ? b2.t : undefined),
  };
}

/**
 * Resolves a drawing's bar indices against `bars`.
 * Prefers timestamp anchors (`t1`, `t2`) when available so backfill and differing timeframes
 * keep drawings locked to the exact market moment; falls back to legacy index anchors.
 */
export function resolveDrawingIndicesForBars(
  drawing: DrawingObject,
  bars: Bar[]
): { i1: number; i2: number; anchoredByTime: boolean; inCoverage: boolean } {
  if (!bars.length) {
    return { i1: drawing.i1, i2: drawing.i2, anchoredByTime: false, inCoverage: false };
  }
  const hasT1 = typeof drawing.t1 === 'number' && Number.isFinite(drawing.t1);
  const hasT2 = typeof drawing.t2 === 'number' && Number.isFinite(drawing.t2);

  if (hasT1 || hasT2) {
    const m1 = hasT1 ? findNearestBarIndexByTimestamp(bars, drawing.t1!, Infinity) : null;
    const m2 = hasT2 ? findNearestBarIndexByTimestamp(bars, drawing.t2!, Infinity) : m1;
    const step = estimateBarStepMs(bars);
    const tol = step > 0 ? step * 2 : Infinity;
    const t1InRange = !hasT1 || (drawing.t1! >= bars[0].t - tol && drawing.t1! <= bars[bars.length - 1].t + tol);
    const t2InRange = !hasT2 || (drawing.t2! >= bars[0].t - tol && drawing.t2! <= bars[bars.length - 1].t + tol);
    return {
      i1: m1 ? m1.index : drawing.i1,
      i2: m2 ? m2.index : m1 ? m1.index : drawing.i2,
      anchoredByTime: true,
      inCoverage: t1InRange || t2InRange,
    };
  }

  return {
    i1: drawing.i1,
    i2: drawing.i2,
    anchoredByTime: false,
    inCoverage: drawing.i1 >= 0 && drawing.i1 < bars.length || drawing.i2 >= 0 && drawing.i2 < bars.length,
  };
}

/**
 * Clears stale crosshair state if its source chart is no longer visible.
 */
export function sanitizeSharedCrosshair(
  crosshair: SharedCrosshairState | null,
  visibleChartIds: string[]
): SharedCrosshairState | null {
  if (!crosshair) return null;
  if (crosshair.sourceChartId && !visibleChartIds.includes(crosshair.sourceChartId)) {
    return null;
  }
  return crosshair;
}
