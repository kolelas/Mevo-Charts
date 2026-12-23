import type { Bar, ChartPerfEntry, PerfDiagnosticsSnapshot } from '../types/mevo';

/**
 * Builds a deterministic, collision-resistant signature of a Bar array's identity & tail state.
 * Any prepend, length change, bar rollover, or live OHLCV mutation invalidates cached series immediately.
 */
export function computeBarsSignature(bars: Bar[]): string {
  const len = bars.length;
  if (len === 0) return '0';
  const first = bars[0];
  const mid = bars[len >> 1];
  const last = bars[len - 1];
  const prev = len > 1 ? bars[len - 2] : last;
  const closedFlag = last.isClosed === false ? 0 : 1;
  return `${len}:${first.t}:${mid.t}:${mid.c}:${prev.t}:${prev.c}:${prev.v}:${last.t}:${last.o}:${last.h}:${last.l}:${last.c}:${last.v}:${last.delta}:${closedFlag}`;
}

export class IndicatorCache {
  private map = new Map<string, unknown>();
  private chartKeys = new Map<string, Set<string>>();
  private hits = 0;
  private misses = 0;

  constructor(private readonly maxEntries = 240) {}

  getOrCompute<T>(
    chartId: string,
    seriesKey: string,
    barsSig: string,
    compute: () => T
  ): { value: T; hit: boolean } {
    const fullKey = `${chartId}::${seriesKey}::${barsSig}`;
    if (this.map.has(fullKey)) {
      const value = this.map.get(fullKey) as T;
      // Refresh insertion order for simple LRU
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
    const sep = fullKey.indexOf('::');
    if (sep > 0) {
      const cid = fullKey.slice(0, sep);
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
    }
    this.chartKeys.delete(chartId);
  }

  clearAll(): void {
    this.map.clear();
    this.chartKeys.clear();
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
