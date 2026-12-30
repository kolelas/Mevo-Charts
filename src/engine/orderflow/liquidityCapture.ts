import type {
  CapturedDepthSlice,
  HeatmapCaptureConfig,
  HeatmapCaptureStatus,
  LiquidityDeltaEvent,
  LiveOrderBookState,
} from '../../types/mevo.ts';
import { groupPriceToTick } from './footprint.ts';
import { orderFlowSeriesKey } from './trades.ts';

export const HEATMAP_CAPTURE_CONFIG_KEY = 'mevo_heatmap_capture_cfg_v1';
const DB_NAME = 'mevo_liquidity_v1';
const STORE_NAME = 'slices';

export const DEFAULT_HEATMAP_CAPTURE_CONFIG: HeatmapCaptureConfig = {
  enabled: false,
  sampleIntervalMs: 1200,
  retentionMinutes: 60,
  maxSlicesPerSymbol: 720,
  levelsPerSide: 36,
};

export function loadSavedCaptureConfig(): HeatmapCaptureConfig {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_HEATMAP_CAPTURE_CONFIG };
    const raw = localStorage.getItem(HEATMAP_CAPTURE_CONFIG_KEY);
    if (!raw) return { ...DEFAULT_HEATMAP_CAPTURE_CONFIG };
    const parsed = JSON.parse(raw) as Partial<HeatmapCaptureConfig>;
    return {
      enabled: Boolean(parsed.enabled),
      sampleIntervalMs: Math.max(400, Math.min(10_000, Number(parsed.sampleIntervalMs) || 1200)),
      retentionMinutes: Math.max(5, Math.min(720, Number(parsed.retentionMinutes) || 60)),
      maxSlicesPerSymbol: Math.max(60, Math.min(2000, Number(parsed.maxSlicesPerSymbol) || 720)),
      levelsPerSide: Math.max(12, Math.min(80, Number(parsed.levelsPerSide) || 36)),
    };
  } catch {
    return { ...DEFAULT_HEATMAP_CAPTURE_CONFIG };
  }
}

export function saveCaptureConfig(cfg: HeatmapCaptureConfig): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(HEATMAP_CAPTURE_CONFIG_KEY, JSON.stringify(cfg));
    }
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Computes resting liquidity additions, cancellations, and reductions near mid-price
 * between two consecutive DOM snapshots / slices.
 */
export function computeLiquidityDeltas(
  prev: Pick<CapturedDepthSlice, 'bids' | 'asks' | 'mid'> | null,
  next: Pick<CapturedDepthSlice, 'bids' | 'asks' | 'mid' | 'timestampMs'>,
  nearMidPct = 0.008
): LiquidityDeltaEvent[] {
  if (!prev) return [];
  const mid = next.mid || prev.mid;
  if (!mid || mid <= 0) return [];
  const minPx = mid * (1 - nearMidPct);
  const maxPx = mid * (1 + nearMidPct);

  const prevBids = new Map<number, number>(prev.bids);
  const prevAsks = new Map<number, number>(prev.asks);
  const nextBids = new Map<number, number>(next.bids);
  const nextAsks = new Map<number, number>(next.asks);

  const events: LiquidityDeltaEvent[] = [];

  const diffSide = (side: 'BID' | 'ASK', oldMap: Map<number, number>, newMap: Map<number, number>) => {
    const prices = new Set<number>([...oldMap.keys(), ...newMap.keys()]);
    for (const px of prices) {
      if (px < minPx || px > maxPx) continue;
      const oldSz = oldMap.get(px) ?? 0;
      const newSz = newMap.get(px) ?? 0;
      const delta = newSz - oldSz;
      const minMeaningful = Math.max(oldSz, newSz) * 0.15;
      if (Math.abs(delta) <= Math.max(1e-7, minMeaningful)) continue;

      let action: LiquidityDeltaEvent['action'] = 'ADDITION';
      if (delta < 0) {
        action = newSz === 0 ? 'CANCELLATION' : 'REDUCTION';
      }
      events.push({
        timestampMs: next.timestampMs,
        price: px,
        side,
        prevSize: oldSz,
        nextSize: newSz,
        deltaSize: delta,
        action,
      });
    }
  };

  diffSide('BID', prevBids, nextBids);
  diffSide('ASK', prevAsks, nextAsks);

  events.sort((a, b) => Math.abs(b.deltaSize) - Math.abs(a.deltaSize));
  return events.slice(0, 12);
}

export interface LiquidityHeatmapMatrix {
  slices: CapturedDepthSlice[];
  historyStartMs: number | null;
  minPrice: number;
  maxPrice: number;
  tickStep: number;
  maxIntensitySize: number;
  hasPreCaptureGap: boolean;
}

export function buildLiquidityHeatmapMatrix(params: {
  slices: CapturedDepthSlice[];
  liveBook?: LiveOrderBookState | null;
  tickStep: number;
  maxCols?: number;
}): LiquidityHeatmapMatrix | null {
  const { slices, liveBook, tickStep, maxCols = 96 } = params;
  const combined: CapturedDepthSlice[] = slices.slice(-maxCols);

  if (liveBook && liveBook.bids.length && liveBook.asks.length) {
    const liveSlice: CapturedDepthSlice = {
      id: `live_${liveBook.receiptTimeMs ?? Date.now()}`,
      seriesKey: orderFlowSeriesKey(liveBook.marketType, liveBook.symbol),
      symbol: liveBook.symbol,
      marketType: liveBook.marketType,
      exchange: liveBook.exchange,
      timestampMs: liveBook.receiptTimeMs ?? Date.now(),
      syncStatus: liveBook.syncStatus,
      depthMode: liveBook.depthMode,
      mid: liveBook.mid,
      bestBid: liveBook.bestBid,
      bestAsk: liveBook.bestAsk,
      spread: liveBook.spread,
      bids: liveBook.bids.slice(0, 36).map((b) => [b.px, b.sz]),
      asks: liveBook.asks.slice(0, 36).map((a) => [a.px, a.sz]),
    };
    const tail = combined[combined.length - 1];
    if (!tail || Math.abs(liveSlice.timestampMs - tail.timestampMs) > 250) {
      combined.push(liveSlice);
    }
  }

  if (!combined.length) return null;

  let minPrice = Infinity;
  let maxPrice = -Infinity;
  let maxIntensitySize = 1e-9;

  for (const s of combined) {
    for (const [p, q] of s.bids) {
      const gp = groupPriceToTick(p, tickStep);
      if (gp < minPrice) minPrice = gp;
      if (gp > maxPrice) maxPrice = gp;
      if (q > maxIntensitySize) maxIntensitySize = q;
    }
    for (const [p, q] of s.asks) {
      const gp = groupPriceToTick(p, tickStep);
      if (gp < minPrice) minPrice = gp;
      if (gp > maxPrice) maxPrice = gp;
      if (q > maxIntensitySize) maxIntensitySize = q;
    }
  }

  if (!Number.isFinite(minPrice) || !Number.isFinite(maxPrice)) return null;
  if (maxPrice <= minPrice) maxPrice = minPrice + tickStep * 4;

  return {
    slices: combined,
    historyStartMs: slices[0]?.timestampMs ?? null,
    minPrice,
    maxPrice,
    tickStep,
    maxIntensitySize,
    hasPreCaptureGap: combined.length < maxCols,
  };
}

/**
 * Local IndexedDB + memory-fallback store for captured historical L2 order-book depth slices.
 * Explicitly discloses capture window bounds: historical resting liquidity prior to capture start cannot be recovered.
 */
export class LiquidityHistoryStore {
  private config: HeatmapCaptureConfig = loadSavedCaptureConfig();
  private startedAtMs: number | null = this.config.enabled ? Date.now() : null;
  private db: IDBDatabase | null = null;
  private dbInitPromise: Promise<IDBDatabase | null> | null = null;
  private storageBackend: 'indexeddb' | 'memory-fallback' =
    typeof indexedDB !== 'undefined' ? 'indexeddb' : 'memory-fallback';

  private memoryBySeries = new Map<string, CapturedDepthSlice[]>();
  private lastSampleTsBySeries = new Map<string, number>();
  private deltaEventsBySeries = new Map<string, LiquidityDeltaEvent[]>();
  private lastError: string | null = null;

  constructor() {
    if (this.storageBackend === 'indexeddb') {
      void this.ensureDb();
    }
  }

  getConfig(): HeatmapCaptureConfig {
    return { ...this.config };
  }

  setConfig(partial: Partial<HeatmapCaptureConfig>): HeatmapCaptureConfig {
    this.config = {
      ...this.config,
      ...partial,
      sampleIntervalMs: Math.max(400, Math.min(10_000, partial.sampleIntervalMs ?? this.config.sampleIntervalMs)),
      retentionMinutes: Math.max(5, Math.min(720, partial.retentionMinutes ?? this.config.retentionMinutes)),
      maxSlicesPerSymbol: Math.max(60, Math.min(2000, partial.maxSlicesPerSymbol ?? this.config.maxSlicesPerSymbol)),
      levelsPerSide: Math.max(12, Math.min(80, partial.levelsPerSide ?? this.config.levelsPerSide)),
    };
    saveCaptureConfig(this.config);
    return this.getConfig();
  }

  startCapture(): HeatmapCaptureConfig {
    this.startedAtMs = Date.now();
    return this.setConfig({ enabled: true });
  }

  stopCapture(): HeatmapCaptureConfig {
    return this.setConfig({ enabled: false });
  }

  private async ensureDb(): Promise<IDBDatabase | null> {
    if (this.db) return this.db;
    if (typeof indexedDB === 'undefined') {
      this.storageBackend = 'memory-fallback';
      return null;
    }
    if (this.dbInitPromise) return this.dbInitPromise;

    this.dbInitPromise = new Promise<IDBDatabase | null>((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
            store.createIndex('bySeriesTs', ['seriesKey', 'timestampMs'], { unique: false });
            store.createIndex('byTs', 'timestampMs', { unique: false });
          }
        };
        req.onsuccess = () => {
          this.db = req.result;
          this.storageBackend = 'indexeddb';
          resolve(this.db);
        };
        req.onerror = () => {
          this.storageBackend = 'memory-fallback';
          this.lastError = req.error?.message || 'IndexedDB open failed; using session memory';
          resolve(null);
        };
      } catch (err) {
        this.storageBackend = 'memory-fallback';
        this.lastError = err instanceof Error ? err.message : 'IndexedDB unavailable';
        resolve(null);
      }
    });

    return this.dbInitPromise;
  }

  async hydrateSeries(seriesKey: string): Promise<CapturedDepthSlice[]> {
    const db = await this.ensureDb();
    const cutoffMs = Date.now() - this.config.retentionMinutes * 60_000;
    if (!db) {
      const existing = (this.memoryBySeries.get(seriesKey) || []).filter((s) => s.timestampMs >= cutoffMs);
      this.memoryBySeries.set(seriesKey, existing);
      return existing.slice();
    }

    return new Promise<CapturedDepthSlice[]>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const index = tx.objectStore(STORE_NAME).index('bySeriesTs');
        const range = IDBKeyRange.bound([seriesKey, cutoffMs], [seriesKey, Date.now() + 60_000]);
        const req = index.getAll(range);
        req.onsuccess = () => {
          const rows = ((req.result || []) as CapturedDepthSlice[])
            .sort((a, b) => a.timestampMs - b.timestampMs)
            .slice(-this.config.maxSlicesPerSymbol);
          this.memoryBySeries.set(seriesKey, rows);
          resolve(rows);
        };
        req.onerror = () => resolve(this.memoryBySeries.get(seriesKey) || []);
      } catch {
        resolve(this.memoryBySeries.get(seriesKey) || []);
      }
    });
  }

  async recordLiveBook(book: LiveOrderBookState): Promise<boolean> {
    if (!this.config.enabled || book.quality.isSynthetic || book.depthMode === 'synthetic-demo') return false;
    if (!book.bids.length || !book.asks.length) return false;

    const seriesKey = orderFlowSeriesKey(book.marketType, book.symbol);
    const now = book.receiptTimeMs ?? Date.now();
    const lastSample = this.lastSampleTsBySeries.get(seriesKey) ?? 0;
    if (now - lastSample < this.config.sampleIntervalMs) {
      return false;
    }
    this.lastSampleTsBySeries.set(seriesKey, now);

    const slice: CapturedDepthSlice = {
      id: `${seriesKey}:${now}:${book.lastUpdateId ?? Math.random().toString(36).slice(2, 6)}`,
      seriesKey,
      symbol: book.symbol,
      marketType: book.marketType,
      exchange: book.exchange,
      timestampMs: now,
      syncStatus: book.syncStatus,
      depthMode: book.depthMode,
      mid: book.mid,
      bestBid: book.bestBid,
      bestAsk: book.bestAsk,
      spread: book.spread,
      bids: book.bids.slice(0, this.config.levelsPerSide).map((b) => [b.px, b.sz]),
      asks: book.asks.slice(0, this.config.levelsPerSide).map((a) => [a.px, a.sz]),
    };

    const list = this.memoryBySeries.get(seriesKey) || [];
    const prev = list[list.length - 1] ?? null;
    if (prev) {
      const deltas = computeLiquidityDeltas(prev, slice);
      if (deltas.length) {
        const curDeltas = this.deltaEventsBySeries.get(seriesKey) || [];
        this.deltaEventsBySeries.set(seriesKey, [...deltas, ...curDeltas].slice(0, 60));
      }
    }

    const cutoffMs = now - this.config.retentionMinutes * 60_000;
    const pruned = [...list, slice].filter((s) => s.timestampMs >= cutoffMs);
    if (pruned.length > this.config.maxSlicesPerSymbol) {
      pruned.splice(0, pruned.length - this.config.maxSlicesPerSymbol);
    }
    this.memoryBySeries.set(seriesKey, pruned);

    const db = await this.ensureDb();
    if (db) {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(slice);
        // Opportunistic expired prune via byTs index
        const idx = store.index('byTs');
        const expiredReq = idx.openCursor(IDBKeyRange.upperBound(cutoffMs - 1));
        expiredReq.onsuccess = () => {
          const cursor = expiredReq.result;
          if (cursor) {
            cursor.delete();
            cursor.continue();
          }
        };
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : 'IndexedDB write error';
      }
    }

    return true;
  }

  getCachedSlices(seriesKey: string): CapturedDepthSlice[] {
    return this.memoryBySeries.get(seriesKey) || [];
  }

  getRecentLiquidityDeltas(seriesKey: string): LiquidityDeltaEvent[] {
    return this.deltaEventsBySeries.get(seriesKey) || [];
  }

  getStatus(seriesKey: string): HeatmapCaptureStatus {
    const list = this.memoryBySeries.get(seriesKey) || [];
    const approxBytes = list.reduce(
      (s, x) => s + 180 + (x.bids.length + x.asks.length) * 24,
      0
    );
    return {
      seriesKey,
      isRecording: this.config.enabled,
      startedAtMs: this.startedAtMs,
      sliceCount: list.length,
      oldestTs: list[0]?.timestampMs ?? null,
      newestTs: list[list.length - 1]?.timestampMs ?? null,
      approxBytes,
      storageBackend: this.storageBackend,
      lastError: this.lastError,
    };
  }

  async clearSeries(seriesKey: string): Promise<void> {
    this.memoryBySeries.delete(seriesKey);
    this.deltaEventsBySeries.delete(seriesKey);
    this.lastSampleTsBySeries.delete(seriesKey);

    const db = await this.ensureDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const index = tx.objectStore(STORE_NAME).index('bySeriesTs');
        const req = index.openCursor(IDBKeyRange.bound([seriesKey, 0], [seriesKey, Date.now() + 86_400_000]));
        req.onsuccess = () => {
          const cur = req.result;
          if (cur) {
            cur.delete();
            cur.continue();
          } else {
            resolve();
          }
        };
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
}
