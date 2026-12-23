import type { Bar, ChartPerfEntry, PerfDiagnosticsSnapshot } from '../types/mevo';

// Reusable scratch buffer for zero-allocation deterministic IEEE-754 float64 hashing
const _sigBuf = new ArrayBuffer(8);
const _sigView = new DataView(_sigBuf);
const _sigF64 = new Float64Array(_sigBuf);
const _sigU32 = new Uint32Array(_sigBuf);
const _isLittleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

function mixFloat64(state: { h1: number; h2: number }, val: number | undefined, salt: number): void {
  const num = typeof val === 'number' && Number.isFinite(val) ? val : 0;
  let lo: number;
  let hi: number;
  if (_isLittleEndian) {
    _sigF64[0] = num;
    lo = _sigU32[0];
    hi = _sigU32[1];
  } else {
    _sigView.setFloat64(0, num, true);
    lo = _sigView.getUint32(0, true);
    hi = _sigView.getUint32(4, true);
  }
  state.h1 = Math.imul(state.h1 ^ (lo + salt), 16777619) >>> 0;
  state.h2 = Math.imul(state.h2 ^ (hi + salt), 2246822519) >>> 0;
}

const VOLUME_CLASS_CODE: Record<string, number> = {
  ACTUAL_EXCHANGE_BASE: 1,
  ACTUAL_EXCHANGE_CONTRACT: 2,
  SYNTHETIC_DEMO: 3,
  IMPORTED_FILE: 4,
  UNAVAILABLE: 5,
};

const DELTA_PROVENANCE_CODE: Record<string, number> = {
  EXCHANGE_TAKER_BASE: 1,
  EXCHANGE_TAKER_CONTRACT: 2,
  IMPORTED_TAKER_BASE: 3,
  ESTIMATED: 4,
  SYNTHETIC: 5,
  INVALID_VOLUME_RELATION: 6,
  MIXED_PROVENANCE: 7,
  MIXED_VOLUME_UNITS: 8,
  UNAVAILABLE: 9,
};

const SOURCE_LAYER_CODE: Record<string, number> = {
  archive: 1,
  rest: 2,
  ws: 3,
  csv: 4,
  synthetic: 5,
  resampled: 6,
};

function mixString(state: { h1: number; h2: number }, str: string, salt: number): void {
  state.h1 = Math.imul(state.h1 ^ (str.length + salt), 16777619) >>> 0;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    state.h1 = Math.imul(state.h1 ^ (c + salt), 16777619) >>> 0;
    state.h2 = Math.imul(state.h2 ^ (c + i + salt), 2246822519) >>> 0;
  }
}

/**
 * Builds a deterministic, collision-resistant full-history 64-bit FNV-1a fingerprint of a Bar array.
 * Includes every calculation-relevant OHLCV, order-flow, completeness, and provenance field:
 * - OHLCV + order flow: t, o, h, l, c, v, buyVol, sellVol, delta, missingBaseBarCount
 * - Flags: isClosed, isResampled, isIncomplete, hasMissingBaseBars, hasVerifiedTakerDelta
 * - Provenance: volumeClass, deltaProvenance, sourceLayer, volumeValidationError (when present)
 * Presentation-only fields (e.g. rawOpenTime duplicate string) are intentionally excluded.
 */
export function computeBarsSignature(bars: Bar[]): string {
  const len = bars.length;
  if (len === 0) return '0';
  let h1 = 2166136261;
  let h2 = 2654435761;

  if (_isLittleEndian) {
    _sigF64[0] = len;
    h1 = Math.imul(h1 ^ _sigU32[0], 16777619) >>> 0;
    h2 = Math.imul(h2 ^ _sigU32[1], 2246822519) >>> 0;

    for (let i = 0; i < len; i++) {
      const b = bars[i];
      // Include index salt so reordered identical candles always produce a distinct signature
      const s = (i + 1) * 31;

      _sigF64[0] = typeof b.t === 'number' && Number.isFinite(b.t) ? b.t : 0;
      h1 = Math.imul(h1 ^ (_sigU32[0] + s + 1), 16777619) >>> 0;
      h2 = Math.imul(h2 ^ (_sigU32[1] + s + 1), 2246822519) >>> 0;

      _sigF64[0] = typeof b.o === 'number' && Number.isFinite(b.o) ? b.o : 0;
      h1 = Math.imul(h1 ^ (_sigU32[0] + s + 2), 16777619) >>> 0;
      h2 = Math.imul(h2 ^ (_sigU32[1] + s + 2), 2246822519) >>> 0;

      _sigF64[0] = typeof b.h === 'number' && Number.isFinite(b.h) ? b.h : 0;
      h1 = Math.imul(h1 ^ (_sigU32[0] + s + 3), 16777619) >>> 0;
      h2 = Math.imul(h2 ^ (_sigU32[1] + s + 3), 2246822519) >>> 0;

      _sigF64[0] = typeof b.l === 'number' && Number.isFinite(b.l) ? b.l : 0;
      h1 = Math.imul(h1 ^ (_sigU32[0] + s + 4), 16777619) >>> 0;
      h2 = Math.imul(h2 ^ (_sigU32[1] + s + 4), 2246822519) >>> 0;

      _sigF64[0] = typeof b.c === 'number' && Number.isFinite(b.c) ? b.c : 0;
      h1 = Math.imul(h1 ^ (_sigU32[0] + s + 5), 16777619) >>> 0;
      h2 = Math.imul(h2 ^ (_sigU32[1] + s + 5), 2246822519) >>> 0;

      _sigF64[0] = typeof b.v === 'number' && Number.isFinite(b.v) ? b.v : 0;
      h1 = Math.imul(h1 ^ (_sigU32[0] + s + 6), 16777619) >>> 0;
      h2 = Math.imul(h2 ^ (_sigU32[1] + s + 6), 2246822519) >>> 0;

      _sigF64[0] = typeof b.buyVol === 'number' && Number.isFinite(b.buyVol) ? b.buyVol : 0;
      h1 = Math.imul(h1 ^ (_sigU32[0] + s + 7), 16777619) >>> 0;
      h2 = Math.imul(h2 ^ (_sigU32[1] + s + 7), 2246822519) >>> 0;

      _sigF64[0] = typeof b.sellVol === 'number' && Number.isFinite(b.sellVol) ? b.sellVol : 0;
      h1 = Math.imul(h1 ^ (_sigU32[0] + s + 8), 16777619) >>> 0;
      h2 = Math.imul(h2 ^ (_sigU32[1] + s + 8), 2246822519) >>> 0;

      _sigF64[0] = typeof b.delta === 'number' && Number.isFinite(b.delta) ? b.delta : 0;
      h1 = Math.imul(h1 ^ (_sigU32[0] + s + 9), 16777619) >>> 0;
      h2 = Math.imul(h2 ^ (_sigU32[1] + s + 9), 2246822519) >>> 0;

      const flags =
        (b.isClosed === false ? 0 : 1) |
        (b.isResampled ? 2 : 0) |
        (b.isIncomplete ? 4 : 0) |
        (b.hasMissingBaseBars ? 8 : 0) |
        (b.hasVerifiedTakerDelta ? 16 : 0);
      const provCode =
        flags |
        ((b.volumeClass ? VOLUME_CLASS_CODE[b.volumeClass] ?? 0 : 0) << 5) |
        ((b.deltaProvenance ? DELTA_PROVENANCE_CODE[b.deltaProvenance] ?? 0 : 0) << 9) |
        ((b.sourceLayer ? SOURCE_LAYER_CODE[b.sourceLayer] ?? 0 : 0) << 13);

      _sigF64[0] = provCode;
      h1 = Math.imul(h1 ^ (_sigU32[0] + s + 10), 16777619) >>> 0;
      h2 = Math.imul(h2 ^ (_sigU32[1] + s + 10), 2246822519) >>> 0;

      if (b.missingBaseBarCount) {
        _sigF64[0] = typeof b.missingBaseBarCount === 'number' && Number.isFinite(b.missingBaseBarCount) ? b.missingBaseBarCount : 0;
        h1 = Math.imul(h1 ^ (_sigU32[0] + s + 11), 16777619) >>> 0;
        h2 = Math.imul(h2 ^ (_sigU32[1] + s + 11), 2246822519) >>> 0;
      }

      if (b.volumeValidationError) {
        const str = b.volumeValidationError;
        const strSalt = s + 12;
        h1 = Math.imul(h1 ^ (str.length + strSalt), 16777619) >>> 0;
        for (let j = 0; j < str.length; j++) {
          const c = str.charCodeAt(j);
          h1 = Math.imul(h1 ^ (c + strSalt), 16777619) >>> 0;
          h2 = Math.imul(h2 ^ (c + j + strSalt), 2246822519) >>> 0;
        }
      }
    }
  } else {
    const state = { h1, h2 };
    mixFloat64(state, len, 0);
    for (let i = 0; i < len; i++) {
      const b = bars[i];
      const idxSalt = (i + 1) * 31;
      mixFloat64(state, b.t, idxSalt + 1);
      mixFloat64(state, b.o, idxSalt + 2);
      mixFloat64(state, b.h, idxSalt + 3);
      mixFloat64(state, b.l, idxSalt + 4);
      mixFloat64(state, b.c, idxSalt + 5);
      mixFloat64(state, b.v, idxSalt + 6);
      mixFloat64(state, b.buyVol, idxSalt + 7);
      mixFloat64(state, b.sellVol, idxSalt + 8);
      mixFloat64(state, b.delta, idxSalt + 9);
      const flags =
        (b.isClosed === false ? 0 : 1) |
        (b.isResampled ? 2 : 0) |
        (b.isIncomplete ? 4 : 0) |
        (b.hasMissingBaseBars ? 8 : 0) |
        (b.hasVerifiedTakerDelta ? 16 : 0);
      const provCode =
        flags |
        ((b.volumeClass ? VOLUME_CLASS_CODE[b.volumeClass] ?? 0 : 0) << 5) |
        ((b.deltaProvenance ? DELTA_PROVENANCE_CODE[b.deltaProvenance] ?? 0 : 0) << 9) |
        ((b.sourceLayer ? SOURCE_LAYER_CODE[b.sourceLayer] ?? 0 : 0) << 13);
      mixFloat64(state, provCode, idxSalt + 10);
      if (b.missingBaseBarCount) {
        mixFloat64(state, b.missingBaseBarCount, idxSalt + 11);
      }
      if (b.volumeValidationError) {
        mixString(state, b.volumeValidationError, idxSalt + 12);
      }
    }
    h1 = state.h1;
    h2 = state.h2;
  }

  const last = bars[len - 1];
  return `${len}:${last.t}:${h1.toString(36)}_${h2.toString(36)}`;
}

export class IndicatorCache {
  private map = new Map<string, unknown>();
  private chartKeys = new Map<string, Set<string>>();
  private keyToChart = new Map<string, string>();
  private hits = 0;
  private misses = 0;

  constructor(private readonly maxEntries = 240) {}

  getOrCompute<T>(
    chartId: string,
    seriesKey: string,
    barsSig: string,
    compute: () => T
  ): { value: T; hit: boolean } {
    const fullKey = `${JSON.stringify(chartId)}::${JSON.stringify(seriesKey)}::${barsSig}`;
    if (this.map.has(fullKey)) {
      const value = this.map.get(fullKey) as T;
      // Refresh insertion order for LRU eviction
      this.map.delete(fullKey);
      this.map.set(fullKey, value);
      this.hits++;
      return { value, hit: true };
    }

    this.misses++;
    const value = compute();
    if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey) this.deleteKey(oldestKey);
    }
    this.map.set(fullKey, value);
    this.keyToChart.set(fullKey, chartId);
    let set = this.chartKeys.get(chartId);
    if (!set) {
      set = new Set();
      this.chartKeys.set(chartId, set);
    }
    set.add(fullKey);
    return { value, hit: false };
  }

  private deleteKey(fullKey: string): void {
    this.map.delete(fullKey);
    const cid = this.keyToChart.get(fullKey);
    this.keyToChart.delete(fullKey);
    if (cid !== undefined) {
      const set = this.chartKeys.get(cid);
      if (set) {
        set.delete(fullKey);
        if (set.size === 0) this.chartKeys.delete(cid);
      }
    }
  }

  clearChartCache(chartId: string): void {
    const set = this.chartKeys.get(chartId);
    if (!set) return;
    for (const k of set) {
      this.map.delete(k);
      this.keyToChart.delete(k);
    }
    this.chartKeys.delete(chartId);
  }

  clearAll(): void {
    this.map.clear();
    this.chartKeys.clear();
    this.keyToChart.clear();
    this.hits = 0;
    this.misses = 0;
  }

  getStats(): { entries: number; hits: number; misses: number } {
    return { entries: this.map.size, hits: this.hits, misses: this.misses };
  }
}

export class PerfDiagnosticsCollector {
  private charts = new Map<string, ChartPerfEntry>();
  private rafScheduled = 0;
  private rafExecuted = 0;
  private visibleChartCount = 1;
  private subscriptionCount = 0;

  setCounts(visibleChartCount: number, subscriptionCount: number): void {
    this.visibleChartCount = visibleChartCount;
    this.subscriptionCount = subscriptionCount;
  }

  recordRafScheduled(): void {
    this.rafScheduled++;
  }

  recordRafExecuted(): void {
    this.rafExecuted++;
  }

  recordChartRender(
    chartId: string,
    renderMs: number,
    indicatorMs: number,
    cacheHits: number,
    cacheMisses: number,
    barCount: number
  ): void {
    const prev = this.charts.get(chartId);
    const nextCount = (prev?.renderCount ?? 0) + 1;
    const avgRenderMs = prev
      ? (prev.avgRenderMs * Math.min(prev.renderCount, 29) + renderMs) / (Math.min(prev.renderCount, 29) + 1)
      : renderMs;
    this.charts.set(chartId, {
      chartId,
      lastRenderMs: renderMs,
      avgRenderMs,
      lastIndicatorMs: indicatorMs,
      cacheHits,
      cacheMisses,
      barCount,
      renderCount: nextCount,
      updatedAtMs: Date.now(),
    });
  }

  removeChart(chartId: string): void {
    this.charts.delete(chartId);
  }

  reset(): void {
    this.charts.clear();
    this.rafScheduled = 0;
    this.rafExecuted = 0;
  }

  getSnapshot(cache: IndicatorCache = sharedIndicatorCache): PerfDiagnosticsSnapshot {
    const entries: Record<string, ChartPerfEntry> = {};
    let totalLastRenderMs = 0;
    let totalIndicatorMs = 0;
    for (const [id, entry] of this.charts.entries()) {
      entries[id] = { ...entry };
      totalLastRenderMs += entry.lastRenderMs;
      totalIndicatorMs += entry.lastIndicatorMs;
    }
    const cStats = cache.getStats();
    return {
      visibleChartCount: this.visibleChartCount,
      subscriptionCount: this.subscriptionCount,
      totalLastRenderMs,
      totalIndicatorMs,
      rafScheduledCount: this.rafScheduled,
      rafExecutedCount: this.rafExecuted,
      cacheEntries: cStats.entries,
      cacheHitsTotal: cStats.hits,
      cacheMissesTotal: cStats.misses,
      charts: entries,
    };
  }
}

export const sharedIndicatorCache = new IndicatorCache(240);
export const perfDiagnostics = new PerfDiagnosticsCollector();

export function evictChartPerformanceState(chartId: string): void {
  sharedIndicatorCache.clearChartCache(chartId);
  perfDiagnostics.removeChart(chartId);
}
