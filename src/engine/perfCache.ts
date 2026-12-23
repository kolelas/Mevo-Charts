import type { Bar, ChartPerfEntry, PerfDiagnosticsSnapshot } from '../types/mevo';

// Reusable scratch buffer for zero-allocation deterministic IEEE-754 float64 hashing
const _sigBuf = new ArrayBuffer(8);
const _sigView = new DataView(_sigBuf);

function mixFloat64(state: { h1: number; h2: number }, val: number | undefined, salt: number): void {
  const num = typeof val === 'number' && Number.isFinite(val) ? val : 0;
  _sigView.setFloat64(0, num, true);
  const lo = _sigView.getUint32(0, true);
  const hi = _sigView.getUint32(4, true);
  state.h1 = Math.imul(state.h1 ^ (lo + salt), 16777619) >>> 0;
  state.h2 = Math.imul(state.h2 ^ (hi + salt), 2246822519) >>> 0;
}

/**
 * Builds a deterministic, collision-resistant full-history 64-bit FNV-1a fingerprint of a Bar array.
 * Any insertion, deletion, reorder, historical correction, OHLCV edit, volume/order-flow update,
 * or provenance flag flip at ANY bar index invalidates cached indicator series immediately.
 */
export function computeBarsSignature(bars: Bar[]): string {
  const len = bars.length;
  if (len === 0) return '0';
  const state = { h1: 2166136261, h2: 2654435761 };
  mixFloat64(state, len, 0);
  for (let i = 0; i < len; i++) {
    const b = bars[i];
    // Include index salt so reordered identical candles always produce a distinct signature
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
      (b.hasMissingBaseBars ? 4 : 0);
    mixFloat64(state, flags, idxSalt + 10);
  }
  const last = bars[len - 1];
  return `${len}:${last.t}:${state.h1.toString(36)}_${state.h2.toString(36)}`;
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
