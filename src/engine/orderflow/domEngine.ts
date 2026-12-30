import type {
  LiveOrderBookState,
  MarketType,
  OrderBook,
  OrderBookDepthMode,
  OrderBookLevel,
  OrderBookSyncStatus,
  PriceDistanceDepthBand,
} from '../../types/mevo.ts';
import type { BinanceMarket } from '../binanceAdapters.ts';
import { exchangeLabelForMarket } from './trades.ts';

export interface DepthDiffEvent {
  eventTimeMs: number;
  transactionTimeMs?: number;
  symbol: string;
  firstUpdateId: number; // U
  finalUpdateId: number; // u
  prevFinalUpdateId: number | null; // pu (USD-M & COIN-M only)
  bids: Array<[number, number]>;
  asks: Array<[number, number]>;
  receiptTimeMs: number;
}

export interface DepthSnapshotPayload {
  lastUpdateId: number;
  bids: Array<[number, number]>;
  asks: Array<[number, number]>;
  receiptTimeMs: number;
}

export function buildDepthWsUrl(market: BinanceMarket, symbol: string): string {
  const sym = symbol.trim().toLowerCase();
  if (market === 'usdm') return `wss://fstream.binance.com/ws/${sym}@depth@100ms`;
  if (market === 'coinm') return `wss://dstream.binance.com/ws/${sym}@depth@100ms`;
  return `wss://stream.binance.com:9443/ws/${sym}@depth@100ms`;
}

export function parseWsDepthDiff(
  rawJson: unknown,
  marketType: BinanceMarket,
  fallbackSymbol: string,
  receiptTimeMs: number = Date.now()
): DepthDiffEvent | null {
  if (!rawJson || typeof rawJson !== 'object') return null;
  const envelope = rawJson as Record<string, unknown>;
  const data = (envelope.data && typeof envelope.data === 'object' ? envelope.data : envelope) as Record<
    string,
    unknown
  >;

  if (data.e && data.e !== 'depthUpdate') return null;
  const U = Number(data.U);
  const u = Number(data.u);
  if (!Number.isFinite(U) || !Number.isFinite(u)) return null;

  const puRaw = data.pu != null ? Number(data.pu) : null;
  const pu = puRaw != null && Number.isFinite(puRaw) ? puRaw : null;
  if ((marketType === 'usdm' || marketType === 'coinm') && pu == null) {
    // Expect pu on futures depth updates
  }

  const parseTupleList = (arr: unknown): Array<[number, number]> => {
    if (!Array.isArray(arr)) return [];
    const out: Array<[number, number]> = [];
    for (const row of arr) {
      if (!Array.isArray(row) || row.length < 2) continue;
      const p = Number(row[0]);
      const q = Number(row[1]);
      if (Number.isFinite(p) && p > 0 && Number.isFinite(q) && q >= 0) {
        out.push([p, q]);
      }
    }
    return out;
  };

  return {
    eventTimeMs: Number.isFinite(Number(data.E)) ? Number(data.E) : receiptTimeMs,
    transactionTimeMs: Number.isFinite(Number(data.T)) ? Number(data.T) : undefined,
    symbol: String(data.s || fallbackSymbol || '').toUpperCase(),
    firstUpdateId: U,
    finalUpdateId: u,
    prevFinalUpdateId: pu,
    bids: parseTupleList(data.b),
    asks: parseTupleList(data.a),
    receiptTimeMs,
  };
}

function decimalsFromStep(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 2;
  if (step >= 1) return 2;
  const s = step.toExponential();
  const m = /e-(\d+)/i.exec(s);
  if (m) return Math.min(8, Number(m[1]));
  const dot = String(step).indexOf('.');
  return dot >= 0 ? Math.min(8, String(step).length - dot - 1) : 2;
}

export function aggregateOrderBookLevels(
  levels: OrderBookLevel[],
  step: number,
  side: 'BID' | 'ASK',
  limit = 60
): OrderBookLevel[] {
  if (!levels.length) return [];
  if (!Number.isFinite(step) || step <= 0) return levels.slice(0, limit);

  const dec = decimalsFromStep(step);
  const buckets = new Map<number, number>();
  for (const lv of levels) {
    if (!Number.isFinite(lv.px) || !Number.isFinite(lv.sz) || lv.sz <= 0) continue;
    const grouped =
      side === 'BID'
        ? Math.floor(lv.px / step + 1e-12) * step
        : Math.ceil(lv.px / step - 1e-12) * step;
    const bucketPx = Number(grouped.toFixed(dec));
    buckets.set(bucketPx, (buckets.get(bucketPx) ?? 0) + lv.sz);
  }

  const out: OrderBookLevel[] = Array.from(buckets.entries()).map(([px, sz]) => ({ px, sz }));
  out.sort((a, b) => (side === 'BID' ? b.px - a.px : a.px - b.px));
  return out.slice(0, limit);
}

export function computeDomAnalytics(params: {
  symbol: string;
  marketType: MarketType;
  tickSize: number;
  aggregationStep: number;
  rawBids: OrderBookLevel[];
  rawAsks: OrderBookLevel[];
  depthMode: OrderBookDepthMode;
  syncStatus: OrderBookSyncStatus;
  firstUpdateId: number | null;
  lastUpdateId: number | null;
  prevFinalUpdateId: number | null;
  eventTimeMs: number | null;
  receiptTimeMs: number | null;
  resyncCount: number;
  gapCount: number;
  lastError: string | null;
  notes?: string[];
}): LiveOrderBookState {
  const {
    symbol,
    marketType,
    tickSize,
    aggregationStep,
    rawBids,
    rawAsks,
    depthMode,
    syncStatus,
    firstUpdateId,
    lastUpdateId,
    prevFinalUpdateId,
    eventTimeMs,
    receiptTimeMs,
    resyncCount,
    gapCount,
    lastError,
    notes = [],
  } = params;

  const sortedBids = rawBids.filter((b) => b.sz > 0).slice().sort((a, b) => b.px - a.px);
  const sortedAsks = rawAsks.filter((a) => a.sz > 0).slice().sort((a, b) => a.px - b.px);

  const effStep = Math.max(tickSize, aggregationStep);
  const bids = effStep > tickSize ? aggregateOrderBookLevels(sortedBids, effStep, 'BID', 60) : sortedBids.slice(0, 60);
  const asks = effStep > tickSize ? aggregateOrderBookLevels(sortedAsks, effStep, 'ASK', 60) : sortedAsks.slice(0, 60);

  const bestBid = sortedBids[0]?.px ?? 0;
  const bestAsk = sortedAsks[0]?.px ?? 0;
  const mid = bestBid > 0 && bestAsk > 0 ? (bestBid + bestAsk) / 2 : bestBid || bestAsk || 0;
  const spread = bestBid > 0 && bestAsk > 0 ? Math.max(0, bestAsk - bestBid) : 0;
  const spreadBps = mid > 0 ? (spread / mid) * 10_000 : 0;

  const bidDepthTotal = sortedBids.reduce((s, x) => s + x.sz, 0);
  const askDepthTotal = sortedAsks.reduce((s, x) => s + x.sz, 0);
  const totDepth = bidDepthTotal + askDepthTotal;
  const depthImbalancePct = totDepth > 0 ? ((bidDepthTotal - askDepthTotal) / totDepth) * 100 : 0;

  const top5Bid = sortedBids.slice(0, 5).reduce((s, x) => s + x.sz, 0);
  const top5Ask = sortedAsks.slice(0, 5).reduce((s, x) => s + x.sz, 0);
  const concentrationTop5BidPct = bidDepthTotal > 0 ? (top5Bid / bidDepthTotal) * 100 : 0;
  const concentrationTop5AskPct = askDepthTotal > 0 ? (top5Ask / askDepthTotal) * 100 : 0;

  const bpsTargets = [10, 25, 50, 100];
  const distanceBands: PriceDistanceDepthBand[] = bpsTargets.map((bps) => {
    if (mid <= 0) return { bps, bidDepth: 0, askDepth: 0, imbalancePct: 0 };
    const ratio = bps / 10_000;
    const bidFloor = mid * (1 - ratio);
    const askCeil = mid * (1 + ratio);
    const bidDepth = sortedBids
      .filter((b) => b.px >= bidFloor)
      .reduce((s, x) => s + x.sz, 0);
    const askDepth = sortedAsks
      .filter((a) => a.px <= askCeil)
      .reduce((s, x) => s + x.sz, 0);
    const sum = bidDepth + askDepth;
    return {
      bps,
      bidDepth,
      askDepth,
      imbalancePct: sum > 0 ? ((bidDepth - askDepth) / sum) * 100 : 0,
    };
  });

  const connState =
    depthMode === 'synthetic-demo'
      ? 'synthetic'
      : syncStatus === 'synchronized'
        ? 'live-sync'
        : syncStatus === 'resyncing' || syncStatus === 'initializing'
          ? 'reconnecting'
          : syncStatus === 'snapshot'
            ? 'incomplete'
            : 'stale';

  return {
    symbol: symbol.toUpperCase(),
    marketType,
    exchange: exchangeLabelForMarket(marketType),
    tickSize,
    aggregationStep: effStep,
    mid,
    bestBid,
    bestAsk,
    spread,
    spreadBps,
    rawBids: sortedBids,
    rawAsks: sortedAsks,
    bids,
    asks,
    bidDepthTotal,
    askDepthTotal,
    depthImbalancePct,
    concentrationTop5BidPct,
    concentrationTop5AskPct,
    distanceBands,
    depthMode,
    syncStatus,
    firstUpdateId,
    lastUpdateId,
    prevFinalUpdateId,
    eventTimeMs,
    receiptTimeMs,
    resyncCount,
    gapCount,
    lastError,
    quality: {
      exchange: exchangeLabelForMarket(marketType),
      marketType,
      symbol: symbol.toUpperCase(),
      dataSource:
        depthMode === 'incremental-sync'
          ? 'binance-rest-snapshot + @depth@100ms'
          : depthMode === 'snapshot-only'
            ? 'binance-rest-depth-snapshot'
            : depthMode === 'synthetic-demo'
              ? 'synthetic-l2-sim'
              : 'unavailable',
      eventTimeMs,
      receiptTimeMs,
      classification:
        depthMode === 'synthetic-demo'
          ? 'synthetic'
          : depthMode === 'incremental-sync'
            ? 'live'
            : depthMode === 'snapshot-only'
              ? 'mixed'
              : 'unavailable',
      aggregationMethod:
        effStep > tickSize ? `dom-step(${effStep})` : `native-price-levels(${sortedBids.length}b/${sortedAsks.length}a)`,
      completeness:
        syncStatus === 'synchronized'
          ? 'complete'
          : depthMode === 'snapshot-only' || syncStatus === 'snapshot'
            ? 'partial'
            : 'unavailable',
      lastUpdateMs: receiptTimeMs,
      connectionState: connState,
      isSynthetic: depthMode === 'synthetic-demo',
      notes: [
        ...notes,
        ...(depthMode === 'snapshot-only'
          ? ['Incremental WebSocket depth inactive; displaying REST snapshot fallback only.']
          : []),
        ...(gapCount > 0 ? [`Detected ${gapCount} sequence gap(s); auto-resync executed ${resyncCount} time(s).`] : []),
      ],
    },
  };
}

export interface OrderBookEngineCallbacks {
  fetchSnapshot: (limit: number) => Promise<DepthSnapshotPayload | null>;
  onUpdate: (state: LiveOrderBookState) => void;
}

const MAX_BOOK_LEVELS = 250;
const DEPTH_STALE_MS = 20_000;
const PROACTIVE_ROTATION_MS = (23 * 60 + 40) * 60 * 1000;

/**
 * Authoritative Binance L2 Order Book Synchronization Engine supporting:
 * - Spot (`U <= lastUpdateId + 1 && u >= lastUpdateId + 1`, sequential `U === prevU + 1`)
 * - USD-M & COIN-M (`U <= lastUpdateId && u >= lastUpdateId`, sequential `pu === prevU`)
 * - Buffered snapshot handover, sequence gap detection, and automatic resynchronization
 */
export class BinanceOrderBookEngine {
  private ws: WebSocket | null = null;
  private closedManually = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private staleTimer: ReturnType<typeof setTimeout> | null = null;
  private rotationTimer: ReturnType<typeof setTimeout> | null = null;

  private bidMap = new Map<number, number>();
  private askMap = new Map<number, number>();
  private buffer: DepthDiffEvent[] = [];
  private snapshotInFlight = false;
  private syncStatus: OrderBookSyncStatus = 'initializing';
  private depthMode: OrderBookDepthMode = 'incremental-sync';

  private firstUpdateId: number | null = null;
  private lastUpdateId: number | null = null;
  private prevFinalUpdateId: number | null = null;
  private eventTimeMs: number | null = null;
  private receiptTimeMs: number | null = null;
  private resyncCount = 0;
  private gapCount = 0;
  private lastError: string | null = null;
  private readonly marketType: BinanceMarket;
  private readonly symbol: string;
  private tickSize: number;
  private readonly callbacks: OrderBookEngineCallbacks;

  constructor(
    marketType: BinanceMarket,
    symbol: string,
    tickSize: number,
    callbacks: OrderBookEngineCallbacks
  ) {
    this.marketType = marketType;
    this.symbol = symbol;
    this.tickSize = tickSize;
    this.callbacks = callbacks;
  }

  setTickSize(tick: number): void {
    if (Number.isFinite(tick) && tick > 0) this.tickSize = tick;
  }

  start(): void {
    this.closedManually = false;
    this.connectWs();
  }

  stop(): void {
    this.closedManually = true;
    this.clearTimers();
    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.syncStatus = 'stale';
  }

  async forceResync(): Promise<void> {
    this.resyncCount += 1;
    this.lastUpdateId = null;
    this.prevFinalUpdateId = null;
    this.syncStatus = 'resyncing';
    this.emitState();
    await this.syncFromSnapshot();
  }

  /**
   * Public REST snapshot application when incremental WS cannot sync or isn't connected.
   */
  applyRestSnapshotFallback(snap: DepthSnapshotPayload): void {
    if (this.syncStatus === 'synchronized') return;
    this.bidMap.clear();
    this.askMap.clear();
    for (const [p, q] of snap.bids) {
      if (q > 0) this.bidMap.set(p, q);
    }
    for (const [p, q] of snap.asks) {
      if (q > 0) this.askMap.set(p, q);
    }
    this.lastUpdateId = snap.lastUpdateId;
    this.receiptTimeMs = snap.receiptTimeMs;
    this.depthMode = 'snapshot-only';
    this.syncStatus = 'snapshot';
    this.emitState();
  }

  getState(aggregationStep = this.tickSize): LiveOrderBookState {
    const rawBids: OrderBookLevel[] = Array.from(this.bidMap.entries()).map(([px, sz]) => ({ px, sz }));
    const rawAsks: OrderBookLevel[] = Array.from(this.askMap.entries()).map(([px, sz]) => ({ px, sz }));
    return computeDomAnalytics({
      symbol: this.symbol,
      marketType: this.marketType,
      tickSize: this.tickSize,
      aggregationStep,
      rawBids,
      rawAsks,
      depthMode: this.depthMode,
      syncStatus: this.syncStatus,
      firstUpdateId: this.firstUpdateId,
      lastUpdateId: this.lastUpdateId,
      prevFinalUpdateId: this.prevFinalUpdateId,
      eventTimeMs: this.eventTimeMs,
      receiptTimeMs: this.receiptTimeMs,
      resyncCount: this.resyncCount,
      gapCount: this.gapCount,
      lastError: this.lastError,
    });
  }

  toLegacyOrderBook(aggregationStep = this.tickSize): OrderBook | null {
    const st = this.getState(aggregationStep);
    if (!st.bids.length || !st.asks.length) return null;
    return {
      mid: st.mid,
      tick: st.aggregationStep,
      bids: st.bids.slice(0, 20),
      asks: st.asks.slice(0, 20),
      spread: Number(st.spread.toPrecision(6)),
      isSimulated: false,
      lastUpdateId: st.lastUpdateId ?? undefined,
      timestamp: st.receiptTimeMs ?? Date.now(),
    };
  }

  private emitState(): void {
    this.callbacks.onUpdate(this.getState());
  }

  private clearTimers(): void {
    if (this.reconnectTimer != null) globalThis.clearTimeout(this.reconnectTimer);
    if (this.staleTimer != null) globalThis.clearTimeout(this.staleTimer);
    if (this.rotationTimer != null) globalThis.clearTimeout(this.rotationTimer);
    this.reconnectTimer = null;
    this.staleTimer = null;
    this.rotationTimer = null;
  }

  private resetStaleWatchdog(): void {
    if (this.staleTimer != null) globalThis.clearTimeout(this.staleTimer);
    this.staleTimer = globalThis.setTimeout(() => {
      if (!this.closedManually && this.ws) {
        this.syncStatus = 'stale';
        this.lastError = 'Depth stream heartbeat timeout; reconnecting.';
        this.emitState();
        try {
          this.ws.close();
        } catch {
          // ignore
        }
      }
    }, DEPTH_STALE_MS);
  }

  private connectWs(): void {
    if (this.closedManually || typeof WebSocket === 'undefined') return;
    this.clearTimers();
    this.buffer = [];
    this.lastUpdateId = null;
    this.syncStatus = 'initializing';

    const url = buildDepthWsUrl(this.marketType, this.symbol);
    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        this.reconnectAttempt = 0;
        this.resetStaleWatchdog();
        this.lastError = null;
        void this.syncFromSnapshot();

        this.rotationTimer = globalThis.setTimeout(() => {
          if (!this.closedManually) {
            try {
              ws.close();
            } catch {
              // ignore
            }
          }
        }, PROACTIVE_ROTATION_MS);
      };

      ws.onmessage = (evt) => {
        this.resetStaleWatchdog();
        try {
          const parsed = JSON.parse(String(evt.data));
          const diff = parseWsDepthDiff(parsed, this.marketType, this.symbol, Date.now());
          if (!diff) return;
          this.handleDiffEvent(diff);
        } catch {
          // ignore malformed event
        }
      };

      ws.onerror = () => {
        this.lastError = 'Depth WebSocket transport error';
        if (this.syncStatus === 'synchronized') {
          this.syncStatus = 'resyncing';
        }
        this.emitState();
      };

      ws.onclose = () => {
        this.clearTimers();
        this.ws = null;
        if (this.closedManually) return;
        this.syncStatus = 'resyncing';
        this.emitState();
        const delay = Math.min(25_000, 1000 * Math.pow(2, this.reconnectAttempt));
        const jitter = Math.floor(Math.random() * 500);
        this.reconnectAttempt++;
        this.reconnectTimer = globalThis.setTimeout(() => this.connectWs(), delay + jitter);
      };
    } catch {
      this.lastError = 'Depth WebSocket initialization failed';
      this.syncStatus = 'stale';
      this.emitState();
    }
  }

  private async syncFromSnapshot(retryDepth = 0): Promise<void> {
    if (this.closedManually || this.snapshotInFlight) return;
    this.snapshotInFlight = true;
    try {
      const snap = await this.callbacks.fetchSnapshot(500);
      if (this.closedManually) return;
      if (!snap) {
        this.lastError = 'Failed to fetch depth REST snapshot';
        this.syncStatus = this.bidMap.size > 0 ? 'snapshot' : 'stale';
        if (this.bidMap.size > 0) this.depthMode = 'snapshot-only';
        this.emitState();
        return;
      }

      // Apply snapshot base
      this.bidMap.clear();
      this.askMap.clear();
      for (const [p, q] of snap.bids) {
        if (q > 0) this.bidMap.set(p, q);
      }
      for (const [p, q] of snap.asks) {
        if (q > 0) this.askMap.set(p, q);
      }
      this.receiptTimeMs = snap.receiptTimeMs;

      // Filter buffered WS events according to Binance Spot vs Futures rules
      const isFutures = this.marketType === 'usdm' || this.marketType === 'coinm';
      const relevant = this.buffer.filter((ev) =>
        isFutures ? ev.finalUpdateId >= snap.lastUpdateId : ev.finalUpdateId >= snap.lastUpdateId + 1
      );

      if (relevant.length > 0) {
        const first = relevant[0];
        const firstValid = isFutures
          ? first.firstUpdateId <= snap.lastUpdateId && first.finalUpdateId >= snap.lastUpdateId
          : first.firstUpdateId <= snap.lastUpdateId + 1 && first.finalUpdateId >= snap.lastUpdateId + 1;

        if (!firstValid) {
          // Buffered events start AFTER snapshot -> snapshot is too old relative to stream; retry snapshot once
          this.snapshotInFlight = false;
          if (retryDepth < 2) {
            await this.syncFromSnapshot(retryDepth + 1);
            return;
          }
          // Fall back cleanly with honest snapshot mode disclosure
          this.lastUpdateId = snap.lastUpdateId;
          this.depthMode = 'snapshot-only';
          this.syncStatus = 'snapshot';
          this.lastError = 'Depth event alignment gap during initial snapshot; running snapshot fallback.';
          this.emitState();
          return;
        }

        // Apply contiguous buffered diff updates cleanly
        let prevU = snap.lastUpdateId;
        let syncedFromBuf = false;
        for (let i = 0; i < relevant.length; i++) {
          const ev = relevant[i];
          if (syncedFromBuf) {
            const contiguous = isFutures
              ? ev.prevFinalUpdateId === prevU
              : ev.firstUpdateId === prevU + 1;
            if (!contiguous) {
              this.gapCount += 1;
              this.resyncCount += 1;
              this.buffer = [];
              this.snapshotInFlight = false;
              if (retryDepth < 2) {
                await this.syncFromSnapshot(retryDepth + 1);
              }
              return;
            }
          }
          this.applyDiffTuples(ev);
          prevU = ev.finalUpdateId;
          syncedFromBuf = true;
        }
        this.firstUpdateId = relevant[0].firstUpdateId;
        this.lastUpdateId = prevU;
        this.prevFinalUpdateId = relevant[relevant.length - 1].prevFinalUpdateId;
        this.eventTimeMs = relevant[relevant.length - 1].eventTimeMs;
      } else {
        this.lastUpdateId = snap.lastUpdateId;
        this.firstUpdateId = null;
        this.prevFinalUpdateId = null;
      }

      this.buffer = [];
      this.depthMode = 'incremental-sync';
      this.syncStatus = 'synchronized';
      this.lastError = null;
      this.pruneOuterLevels();
      this.emitState();
    } finally {
      this.snapshotInFlight = false;
    }
  }

  private handleDiffEvent(ev: DepthDiffEvent): void {
    // Still waiting for snapshot or currently resyncing -> buffer incoming events
    if (this.lastUpdateId == null || this.syncStatus === 'initializing' || this.syncStatus === 'resyncing') {
      this.buffer.push(ev);
      if (this.buffer.length > 400) {
        this.buffer.splice(0, this.buffer.length - 400);
      }
      return;
    }

    const isFutures = this.marketType === 'usdm' || this.marketType === 'coinm';

    if (isFutures) {
      if (ev.finalUpdateId < this.lastUpdateId) return;
      if (this.firstUpdateId == null) {
        // First event after snapshot without buffered overlap
        if (!(ev.firstUpdateId <= this.lastUpdateId && ev.finalUpdateId >= this.lastUpdateId)) {
          if (ev.firstUpdateId > this.lastUpdateId) {
            this.gapCount += 1;
            void this.forceResync();
          }
          return;
        }
      } else if (ev.prevFinalUpdateId !== this.lastUpdateId) {
        this.gapCount += 1;
        this.lastError = `Futures depth pu mismatch (${ev.prevFinalUpdateId} !== ${this.lastUpdateId})`;
        void this.forceResync();
        return;
      }
    } else {
      // Spot
      if (ev.finalUpdateId <= this.lastUpdateId) return;
      if (this.firstUpdateId == null) {
        if (!(ev.firstUpdateId <= this.lastUpdateId + 1 && ev.finalUpdateId >= this.lastUpdateId + 1)) {
          if (ev.firstUpdateId > this.lastUpdateId + 1) {
            this.gapCount += 1;
            void this.forceResync();
          }
          return;
        }
      } else if (ev.firstUpdateId !== this.lastUpdateId + 1) {
        this.gapCount += 1;
        this.lastError = `Spot depth sequence gap (${ev.firstUpdateId} !== ${this.lastUpdateId + 1})`;
        void this.forceResync();
        return;
      }
    }

    this.applyDiffTuples(ev);
    this.firstUpdateId = ev.firstUpdateId;
    this.lastUpdateId = ev.finalUpdateId;
    this.prevFinalUpdateId = ev.prevFinalUpdateId;
    this.eventTimeMs = ev.eventTimeMs;
    this.receiptTimeMs = ev.receiptTimeMs;
    this.depthMode = 'incremental-sync';
    this.syncStatus = 'synchronized';

    // Guard crossed-book anomaly triggered by corrupt delta
    const bestBid = this.getBestBid();
    const bestAsk = this.getBestAsk();
    if (bestBid > 0 && bestAsk > 0 && bestBid >= bestAsk) {
      this.gapCount += 1;
      this.lastError = 'Crossed book detected; executing resync.';
      void this.forceResync();
      return;
    }

    this.pruneOuterLevels();
    this.emitState();
  }

  private applyDiffTuples(ev: DepthDiffEvent): void {
    for (const [p, q] of ev.bids) {
      if (q === 0) this.bidMap.delete(p);
      else this.bidMap.set(p, q);
    }
    for (const [p, q] of ev.asks) {
      if (q === 0) this.askMap.delete(p);
      else this.askMap.set(p, q);
    }
  }

  private getBestBid(): number {
    let max = 0;
    for (const p of this.bidMap.keys()) if (p > max) max = p;
    return max;
  }

  private getBestAsk(): number {
    let min = Infinity;
    for (const p of this.askMap.keys()) if (p < min) min = p;
    return Number.isFinite(min) ? min : 0;
  }

  private pruneOuterLevels(): void {
    if (this.bidMap.size > MAX_BOOK_LEVELS + 60) {
      const sorted = Array.from(this.bidMap.keys()).sort((a, b) => b - a);
      for (let i = MAX_BOOK_LEVELS; i < sorted.length; i++) {
        this.bidMap.delete(sorted[i]);
      }
    }
    if (this.askMap.size > MAX_BOOK_LEVELS + 60) {
      const sorted = Array.from(this.askMap.keys()).sort((a, b) => a - b);
      for (let i = MAX_BOOK_LEVELS; i < sorted.length; i++) {
        this.askMap.delete(sorted[i]);
      }
    }
  }
}
