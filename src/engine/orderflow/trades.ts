import type {
  MarketType,
  NormalizedTrade,
  OrderFlowConnectionState,
  OrderFlowDataQuality,
} from '../../types/mevo.ts';
import type { BinanceMarket } from '../binanceAdapters.ts';

export interface BinanceWsAggTradeRaw {
  e?: string; // 'aggTrade'
  E?: number; // Event time (ms)
  s?: string; // Symbol
  a?: number; // Aggregate trade ID
  p?: string; // Price
  q?: string; // Quantity
  f?: number; // First trade ID
  l?: number; // Last trade ID
  T?: number; // Trade time (ms)
  m?: boolean; // Is the buyer the market maker? (true => SELL aggressor, false => BUY aggressor)
}

export interface BinanceWsAggTradeEnvelope {
  stream?: string;
  data?: BinanceWsAggTradeRaw;
  e?: string;
  E?: number;
  s?: string;
  a?: number;
  p?: string;
  q?: string;
  f?: number;
  l?: number;
  T?: number;
  m?: boolean;
}

export function orderFlowSeriesKey(marketType: MarketType, symbol: string): string {
  return `${marketType}:${symbol.trim().toUpperCase()}`;
}

export function buildAggTradeWsUrl(market: BinanceMarket, symbol: string): string {
  const sym = symbol.trim().toLowerCase();
  if (market === 'usdm') return `wss://fstream.binance.com/ws/${sym}@aggTrade`;
  if (market === 'coinm') return `wss://dstream.binance.com/ws/${sym}@aggTrade`;
  return `wss://stream.binance.com:9443/ws/${sym}@aggTrade`;
}

export function exchangeLabelForMarket(market: MarketType): string {
  if (market === 'spot') return 'BINANCE-SPOT';
  if (market === 'usdm') return 'BINANCE-USDM';
  if (market === 'coinm') return 'BINANCE-COINM';
  if (market === 'csv') return 'USER-FILE';
  return 'SYNTH-SIM';
}

/**
 * Normalizes a Binance `@aggTrade` WebSocket payload into a canonical NormalizedTrade.
 * Strictly maps `m === true` => `'SELL'` aggressor, `m === false` => `'BUY'` aggressor.
 */
export function normalizeWsAggTrade(
  envelope: BinanceWsAggTradeEnvelope,
  marketType: BinanceMarket,
  fallbackSymbol: string,
  receiptTimeMs: number = Date.now()
): NormalizedTrade | null {
  const raw = (envelope && envelope.data ? envelope.data : envelope) as BinanceWsAggTradeRaw | undefined;
  if (!raw || typeof raw !== 'object') return null;
  if (raw.e && raw.e !== 'aggTrade') return null;

  const price = Number(raw.p);
  const qty = Number(raw.q);
  const id = Number(raw.a);
  const eventTimeMs = Number(raw.T ?? raw.E);
  if (
    !Number.isFinite(price) ||
    price <= 0 ||
    !Number.isFinite(qty) ||
    qty <= 0 ||
    !Number.isFinite(id) ||
    !Number.isFinite(eventTimeMs)
  ) {
    return null;
  }

  const buyerIsMaker = Boolean(raw.m);
  const sym = String(raw.s || fallbackSymbol || '').toUpperCase();
  return {
    id,
    firstTradeId: typeof raw.f === 'number' && Number.isFinite(raw.f) ? raw.f : undefined,
    lastTradeId: typeof raw.l === 'number' && Number.isFinite(raw.l) ? raw.l : undefined,
    symbol: sym,
    marketType,
    exchange: exchangeLabelForMarket(marketType),
    price,
    qty,
    quoteValue: price * qty,
    eventTimeMs,
    receiptTimeMs,
    aggressorSide: buyerIsMaker ? 'SELL' : 'BUY',
    buyerIsMaker,
    source: 'binance-aggtrades-ws',
    isSynthetic: false,
  };
}

export interface TradeBufferStats {
  count: number;
  oldestEventMs: number | null;
  newestEventMs: number | null;
  lastReceiptMs: number | null;
  duplicateCount: number;
  outOfOrderCount: number;
  gapCount: number;
  historicalLoaded: boolean;
  hasRest: boolean;
  hasWs: boolean;
  lastAggId: number | null;
  connectionState: OrderFlowConnectionState;
  statusNote: string | null;
}

/**
 * Deduplicated, chronologically sorted trade store for a single `market:symbol` series.
 * Handles duplicates (same `id`), out-of-order arrivals, historical REST backfill,
 * and bounded memory retention.
 */
export class TradeBufferStore {
  private byId = new Map<number, NormalizedTrade>();
  private sorted: NormalizedTrade[] = [];
  private dirtySort = false;

  private oldestEventMs: number | null = null;
  private newestEventMs: number | null = null;
  private lastReceiptMs: number | null = null;
  private lastAggId: number | null = null;
  private duplicateCount = 0;
  private outOfOrderCount = 0;
  private gapCount = 0;
  private historicalLoaded = false;
  private hasRest = false;
  private hasWs = false;
  private connectionState: OrderFlowConnectionState = 'incomplete';
  private statusNote: string | null = null;
  private readonly maxTrades: number;

  constructor(maxTrades = 15_000) {
    this.maxTrades = maxTrades;
  }

  setConnectionState(state: OrderFlowConnectionState, note: string | null = null): void {
    this.connectionState = state;
    if (note !== undefined) this.statusNote = note;
  }

  markHistoricalLoaded(): void {
    this.historicalLoaded = true;
  }

  markGapDetected(): void {
    this.gapCount += 1;
  }

  ingest(trades: NormalizedTrade[]): { added: number; duplicates: number; outOfOrder: number } {
    if (!trades.length) return { added: 0, duplicates: 0, outOfOrder: 0 };

    let added = 0;
    let duplicates = 0;
    let outOfOrder = 0;

    for (const t of trades) {
      if (
        !t ||
        !Number.isFinite(t.id) ||
        !Number.isFinite(t.price) ||
        !Number.isFinite(t.qty) ||
        !Number.isFinite(t.eventTimeMs) ||
        t.qty <= 0
      ) {
        continue;
      }

      if (this.byId.has(t.id)) {
        duplicates++;
        this.duplicateCount++;
        continue;
      }

      // Check ID discontinuity only for sequential live WS aggTrades
      if (t.source === 'binance-aggtrades-ws' && this.lastAggId != null && t.id > this.lastAggId + 1) {
        // Note: gaps can also reflect missed trades during brief reconnect; track explicitly
        if (t.id - this.lastAggId > 1 && this.hasWs) {
          this.gapCount++;
        }
      }
      if (t.source === 'binance-aggtrades-ws') {
        this.hasWs = true;
        if (this.lastAggId == null || t.id > this.lastAggId) {
          this.lastAggId = t.id;
        }
      } else if (t.source === 'binance-aggtrades-rest') {
        this.hasRest = true;
      }

      this.byId.set(t.id, t);
      if (this.sorted.length > 0 && t.eventTimeMs < this.sorted[this.sorted.length - 1].eventTimeMs) {
        outOfOrder++;
        this.outOfOrderCount++;
        this.dirtySort = true;
      } else if (
        this.sorted.length > 0 &&
        t.eventTimeMs === this.sorted[this.sorted.length - 1].eventTimeMs &&
        t.id < this.sorted[this.sorted.length - 1].id
      ) {
        outOfOrder++;
        this.outOfOrderCount++;
        this.dirtySort = true;
      }

      this.sorted.push(t);
      added++;

      if (this.oldestEventMs == null || t.eventTimeMs < this.oldestEventMs) {
        this.oldestEventMs = t.eventTimeMs;
      }
      if (this.newestEventMs == null || t.eventTimeMs > this.newestEventMs) {
        this.newestEventMs = t.eventTimeMs;
      }
      if (this.lastReceiptMs == null || t.receiptTimeMs > this.lastReceiptMs) {
        this.lastReceiptMs = t.receiptTimeMs;
      }
    }

    if (added > 0) {
      if (this.dirtySort) {
        this.sorted.sort((a, b) => (a.eventTimeMs !== b.eventTimeMs ? a.eventTimeMs - b.eventTimeMs : a.id - b.id));
        this.dirtySort = false;
      }
      if (this.sorted.length > this.maxTrades) {
        const overflow = this.sorted.length - this.maxTrades;
        const removed = this.sorted.splice(0, overflow);
        for (const r of removed) {
          this.byId.delete(r.id);
        }
        this.oldestEventMs = this.sorted[0]?.eventTimeMs ?? null;
      }
    }

    return { added, duplicates, outOfOrder };
  }

  getSortedTrades(): NormalizedTrade[] {
    if (this.dirtySort) {
      this.sorted.sort((a, b) => (a.eventTimeMs !== b.eventTimeMs ? a.eventTimeMs - b.eventTimeMs : a.id - b.id));
      this.dirtySort = false;
    }
    return this.sorted;
  }

  getTradesInRange(startMs: number, endMs: number): NormalizedTrade[] {
    const arr = this.getSortedTrades();
    if (!arr.length) return [];
    // Binary search lower bound for eventTimeMs >= startMs
    let lo = 0;
    let hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid].eventTimeMs < startMs) lo = mid + 1;
      else hi = mid;
    }
    const out: NormalizedTrade[] = [];
    for (let i = lo; i < arr.length; i++) {
      if (arr[i].eventTimeMs > endMs) break;
      out.push(arr[i]);
    }
    return out;
  }

  getRecentTrades(limit = 100): NormalizedTrade[] {
    const arr = this.getSortedTrades();
    if (arr.length <= limit) return arr.slice().reverse();
    return arr.slice(arr.length - limit).reverse();
  }

  getStats(): TradeBufferStats {
    return {
      count: this.sorted.length,
      oldestEventMs: this.oldestEventMs,
      newestEventMs: this.newestEventMs,
      lastReceiptMs: this.lastReceiptMs,
      duplicateCount: this.duplicateCount,
      outOfOrderCount: this.outOfOrderCount,
      gapCount: this.gapCount,
      historicalLoaded: this.historicalLoaded,
      hasRest: this.hasRest,
      hasWs: this.hasWs,
      lastAggId: this.lastAggId,
      connectionState: this.connectionState,
      statusNote: this.statusNote,
    };
  }

  buildDataQuality(marketType: MarketType, symbol: string): OrderFlowDataQuality {
    const stats = this.getStats();
    const hasTrades = stats.count > 0;
    const notes: string[] = [];
    if (!hasTrades) {
      notes.push('No aggregate trades received yet for this symbol/market.');
    } else {
      notes.push(
        `Trade window: ${new Date(stats.oldestEventMs!).toISOString().slice(11, 19)}–${new Date(
          stats.newestEventMs!
        )
          .toISOString()
          .slice(11, 19)} UTC (${stats.count.toLocaleString()} aggTrades)`
      );
    }
    if (stats.gapCount > 0) {
      notes.push(`${stats.gapCount} aggTrade sequence gap(s) detected; coverage may have minor holes.`);
    }
    if (stats.statusNote) {
      notes.push(stats.statusNote);
    }

    const classification: OrderFlowDataQuality['classification'] =
      marketType === 'synthetic'
        ? 'synthetic'
        : !hasTrades
          ? 'unavailable'
          : stats.hasWs && stats.hasRest
            ? 'mixed'
            : stats.hasWs
              ? 'live'
              : 'historical';

    const completeness: OrderFlowDataQuality['completeness'] = !hasTrades
      ? 'unavailable'
      : stats.gapCount > 0
        ? 'partial'
        : stats.hasWs && stats.historicalLoaded
          ? 'complete'
          : 'partial';

    return {
      exchange: exchangeLabelForMarket(marketType),
      marketType,
      symbol: symbol.toUpperCase(),
      dataSource:
        marketType === 'synthetic'
          ? 'synthetic-prng'
          : stats.hasWs && stats.hasRest
            ? 'binance-aggTrades (REST+WS)'
            : stats.hasWs
              ? 'binance-aggTrades (WS)'
              : stats.hasRest
                ? 'binance-aggTrades (REST)'
                : 'binance-aggTrades (None)',
      eventTimeMs: stats.newestEventMs,
      receiptTimeMs: stats.lastReceiptMs,
      classification,
      aggregationMethod: 'exact-buyerIsMaker-aggTrade',
      completeness,
      lastUpdateMs: stats.lastReceiptMs,
      connectionState: stats.connectionState,
      isSynthetic: marketType === 'synthetic',
      notes,
    };
  }

  clear(): void {
    this.byId.clear();
    this.sorted = [];
    this.dirtySort = false;
    this.oldestEventMs = null;
    this.newestEventMs = null;
    this.lastReceiptMs = null;
    this.lastAggId = null;
    this.duplicateCount = 0;
    this.outOfOrderCount = 0;
    this.gapCount = 0;
    this.historicalLoaded = false;
    this.hasRest = false;
    this.hasWs = false;
  }
}

export interface AggTradeWsCallbacks {
  onTrades: (trades: NormalizedTrade[]) => void;
  onStatusChange: (state: OrderFlowConnectionState, note?: string) => void;
  onReconnectNeedCatchup: () => void;
}

const PROACTIVE_ROTATION_MS = (23 * 60 + 40) * 60 * 1000;
const AGGTRADE_STALE_MS = 45_000;

/**
 * WebSocket client for Binance `<symbol>@aggTrade` across Spot, USD-M, and COIN-M.
 */
export class BinanceAggTradeWsClient {
  private ws: WebSocket | null = null;
  private closedManually = false;
  private attempt = 0;
  private hadConnectedOnce = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private staleTimer: ReturnType<typeof setTimeout> | null = null;
  private rotationTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingBatch: NormalizedTrade[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly marketType: BinanceMarket;
  private readonly symbol: string;
  private readonly callbacks: AggTradeWsCallbacks;

  constructor(
    marketType: BinanceMarket,
    symbol: string,
    callbacks: AggTradeWsCallbacks
  ) {
    this.marketType = marketType;
    this.symbol = symbol;
    this.callbacks = callbacks;
  }

  start(): void {
    this.closedManually = false;
    this.connect();
  }

  stop(): void {
    this.closedManually = true;
    this.clearTimers();
    this.flushBatch();
    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // ignore close errors
      }
      this.ws = null;
    }
    this.callbacks.onStatusChange('stale', 'Stopped');
  }

  private clearTimers(): void {
    if (this.reconnectTimer != null) globalThis.clearTimeout(this.reconnectTimer);
    if (this.staleTimer != null) globalThis.clearTimeout(this.staleTimer);
    if (this.rotationTimer != null) globalThis.clearTimeout(this.rotationTimer);
    if (this.flushTimer != null) globalThis.clearTimeout(this.flushTimer);
    this.reconnectTimer = null;
    this.staleTimer = null;
    this.rotationTimer = null;
    this.flushTimer = null;
  }

  private flushBatch(): void {
    if (!this.pendingBatch.length) return;
    const batch = this.pendingBatch;
    this.pendingBatch = [];
    this.callbacks.onTrades(batch);
  }

  private scheduleFlush(): void {
    if (this.flushTimer != null) return;
    this.flushTimer = globalThis.setTimeout(() => {
      this.flushTimer = null;
      this.flushBatch();
    }, 90);
  }

  private resetStaleWatchdog(): void {
    if (this.staleTimer != null) globalThis.clearTimeout(this.staleTimer);
    this.staleTimer = globalThis.setTimeout(() => {
      if (!this.closedManually && this.ws) {
        this.callbacks.onStatusChange('stale', 'aggTrade heartbeat timeout — reconnecting');
        try {
          this.ws.close();
        } catch {
          // ignore
        }
      }
    }, AGGTRADE_STALE_MS);
  }

  private connect(): void {
    if (this.closedManually || typeof WebSocket === 'undefined') return;
    this.clearTimers();
    const url = buildAggTradeWsUrl(this.marketType, this.symbol);

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        const reconnected = this.hadConnectedOnce;
        this.hadConnectedOnce = true;
        this.attempt = 0;
        this.resetStaleWatchdog();
        this.callbacks.onStatusChange('live-sync', reconnected ? 'aggTrade reconnected' : 'aggTrade live');
        if (reconnected) {
          this.callbacks.onReconnectNeedCatchup();
        }

        this.rotationTimer = globalThis.setTimeout(() => {
          if (!this.closedManually) {
            this.callbacks.onStatusChange('reconnecting', 'Proactive <24h rotation');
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
          const parsed = JSON.parse(String(evt.data)) as BinanceWsAggTradeEnvelope;
          const trade = normalizeWsAggTrade(parsed, this.marketType, this.symbol, Date.now());
          if (trade) {
            this.pendingBatch.push(trade);
            this.scheduleFlush();
          }
        } catch {
          // ignore non-JSON or heartbeat payloads
        }
      };

      ws.onerror = () => {
        this.callbacks.onStatusChange('reconnecting', 'aggTrade transport error');
      };

      ws.onclose = () => {
        this.clearTimers();
        this.flushBatch();
        this.ws = null;
        if (this.closedManually) return;
        this.callbacks.onStatusChange('reconnecting', 'aggTrade reconnecting…');
        const delay = Math.min(30_000, 1000 * Math.pow(2, this.attempt));
        const jitter = Math.floor(Math.random() * 600);
        this.attempt++;
        this.reconnectTimer = globalThis.setTimeout(() => this.connect(), delay + jitter);
      };
    } catch {
      this.callbacks.onStatusChange('stale', 'aggTrade WebSocket init failed');
    }
  }
}
