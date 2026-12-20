import type { Bar, ContinuousContractType, SeriesType, Timeframe } from '../types/mevo';
import type { BinanceMarket } from './binanceAdapters';
import { getBaseSourceTimeframe, resampleBars } from './timeframes';

export interface BinanceWsKlineRaw {
  t: number; // Kline start time (ms)
  T: number; // Kline close time (ms)
  s?: string; // Symbol
  i: string; // Interval
  o: string;
  c: string;
  h: string;
  l: string;
  v: string; // Base asset volume (Spot/USD-M) or Contract volume (COIN-M)
  n: number; // Number of trades
  x: boolean; // Is this kline closed?
  q: string; // Quote asset volume (Spot/USD-M) or Base asset volume (COIN-M)
  V: string; // Taker buy base asset volume (Spot/USD-M) or Taker buy contract volume (COIN-M)
  Q: string; // Taker buy quote asset volume (Spot/USD-M) or Taker buy base asset volume (COIN-M)
}

export interface BinanceWsEnvelope {
  e?: string;
  E?: number;
  s?: string;
  ps?: string;
  ct?: string;
  k?: BinanceWsKlineRaw;
  data?: BinanceWsEnvelope;
}

function parseOptionalWsNumber(raw: unknown): number | null {
  if (raw == null) return null;
  if (typeof raw === 'string' && raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

export function normalizeWsKline(
  envelope: BinanceWsEnvelope,
  marketType: BinanceMarket,
  seriesType: SeriesType = 'kline',
  contractType?: ContinuousContractType
): Bar | null {
  const inner = envelope.data ?? envelope;
  const k = inner.k;
  if (!k) return null;

  const o = Number(k.o);
  const h = Number(k.h);
  const l = Number(k.l);
  const c = Number(k.c);
  const colV = Number(k.v);
  const colQ = parseOptionalWsNumber(k.q);
  const colTakerV = parseOptionalWsNumber(k.V);
  const colTakerQ = parseOptionalWsNumber(k.Q);

  if (![o, h, l, c, colV].every((n) => Number.isFinite(n))) return null;

  if (marketType === 'coinm') {
    const contractVolume = colV;
    const baseAssetVolume = colQ;
    const takerBuyContractVolume = colTakerV != null && colTakerV >= 0 ? colTakerV : null;
    const takerBuyBaseVolume = colTakerQ != null && colTakerQ >= 0 ? colTakerQ : null;
    const hasVerifiedTakerDelta = takerBuyContractVolume != null && contractVolume >= 0;
    const buyVol = hasVerifiedTakerDelta ? takerBuyContractVolume! : 0;
    const sellVol = hasVerifiedTakerDelta ? Math.max(0, contractVolume - buyVol) : 0;
    const delta = hasVerifiedTakerDelta ? buyVol - sellVol : 0;

    return {
      t: k.t,
      openTime: k.t,
      closeTime: k.T,
      rawOpenTime: String(k.t),
      timestampUnit: 'ms',
      o,
      h,
      l,
      c,
      v: contractVolume,
      buyVol,
      sellVol,
      delta,
      contractVolume,
      baseAssetVolume,
      quoteAssetVolume: null,
      numberOfTrades: parseOptionalWsNumber(k.n),
      takerBuyContractVolume,
      takerBuyBaseVolume,
      takerBuyQuoteVolume: null,
      volumeClass: 'ACTUAL_EXCHANGE_CONTRACT',
      hasVerifiedTakerDelta,
      deltaProvenance: hasVerifiedTakerDelta ? 'EXCHANGE_TAKER_CONTRACT' : 'UNAVAILABLE',
      marketType,
      seriesType,
      contractType,
      isClosed: Boolean(k.x),
      isResampled: false,
      isIncomplete: !k.x,
      hasMissingBaseBars: false,
      sourceLayer: 'ws',
    };
  }

  const baseAssetVolume = colV;
  const quoteAssetVolume = colQ;
  const takerBuyBaseVolume = colTakerV != null && colTakerV >= 0 ? colTakerV : null;
  const takerBuyQuoteVolume = colTakerQ != null && colTakerQ >= 0 ? colTakerQ : null;
  const hasVerifiedTakerDelta = takerBuyBaseVolume != null && baseAssetVolume >= 0;
  const buyVol = hasVerifiedTakerDelta ? takerBuyBaseVolume! : 0;
  const sellVol = hasVerifiedTakerDelta ? Math.max(0, baseAssetVolume - buyVol) : 0;
  const delta = hasVerifiedTakerDelta ? buyVol - sellVol : 0;

  return {
    t: k.t,
    openTime: k.t,
    closeTime: k.T,
    rawOpenTime: String(k.t),
    timestampUnit: 'ms',
    o,
    h,
    l,
    c,
    v: baseAssetVolume,
    buyVol,
    sellVol,
    delta,
    contractVolume: null,
    baseAssetVolume,
    quoteAssetVolume,
    numberOfTrades: parseOptionalWsNumber(k.n),
    takerBuyBaseVolume,
    takerBuyQuoteVolume,
    takerBuyContractVolume: null,
    volumeClass: 'ACTUAL_EXCHANGE_BASE',
    hasVerifiedTakerDelta,
    deltaProvenance: hasVerifiedTakerDelta ? 'EXCHANGE_TAKER_BASE' : 'UNAVAILABLE',
    marketType,
    seriesType,
    contractType,
    isClosed: Boolean(k.x),
    isResampled: false,
    isIncomplete: !k.x,
    hasMissingBaseBars: false,
    sourceLayer: 'ws',
  };
}

/**
 * Snapshot-replaces forming or finalized base candle without duplicating volume,
 * deduplicates by openTime `t`, and derives target-timeframe bars cleanly.
 */
export function applyLiveBarUpdate(
  existingBaseBars: Bar[],
  liveBar: Bar,
  targetTf: Timeframe,
  marketType: BinanceMarket
): { baseBars: Bar[]; displayBars: Bar[] } {
  const baseTf = getBaseSourceTimeframe(targetTf, marketType);
  const nextBase = existingBaseBars.slice();
  const idx = nextBase.findIndex((b) => b.t === liveBar.t);
  if (idx >= 0) {
    // Snapshot replacement — never accumulates volume from prior forming updates
    nextBase[idx] = liveBar;
  } else if (!nextBase.length || liveBar.t > nextBase[nextBase.length - 1].t) {
    nextBase.push(liveBar);
  } else {
    // Out-of-order historical patch
    nextBase.push(liveBar);
    nextBase.sort((a, b) => a.t - b.t);
  }

  const displayBars =
    targetTf === baseTf ? nextBase : resampleBars(nextBase, targetTf, baseTf, Date.now());
  return { baseBars: nextBase, displayBars };
}

export interface WsSubscriptionCallbacks {
  onBar: (bar: Bar) => void;
  onStatusChange: (connected: boolean, note?: string) => void;
  onReconnectNeedGapFill: () => void;
}

const PROACTIVE_RECONNECT_MS = (23 * 60 + 45) * 60 * 1000; // 23h45m (< 24h Binance cap)
const STALE_TIMEOUT_MS = 45_000;

export class BinanceWsStreamClient {
  private ws: WebSocket | null = null;
  private closedManually = false;
  private attempt = 0;
  private hadConnectedOnce = false;
  private reconnectTimer: number | null = null;
  private staleTimer: number | null = null;
  private rotationTimer: number | null = null;

  constructor(
    private url: string,
    private marketType: BinanceMarket,
    private seriesType: SeriesType,
    private contractType: ContinuousContractType | undefined,
    private callbacks: WsSubscriptionCallbacks
  ) {}

  start(): void {
    this.closedManually = false;
    this.connect();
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
        // ignore close errors
      }
      this.ws = null;
    }
    this.callbacks.onStatusChange(false, 'Stopped');
  }

  private clearTimers(): void {
    if (this.reconnectTimer != null) window.clearTimeout(this.reconnectTimer);
    if (this.staleTimer != null) window.clearTimeout(this.staleTimer);
    if (this.rotationTimer != null) window.clearTimeout(this.rotationTimer);
    this.reconnectTimer = null;
    this.staleTimer = null;
    this.rotationTimer = null;
  }

  private resetStaleWatchdog(): void {
    if (this.staleTimer != null) window.clearTimeout(this.staleTimer);
    this.staleTimer = window.setTimeout(() => {
      if (!this.closedManually && this.ws) {
        this.callbacks.onStatusChange(false, 'Heartbeat timeout — reconnecting');
        try {
          this.ws.close();
        } catch {
          // ignore
        }
      }
    }, STALE_TIMEOUT_MS);
  }

  private connect(): void {
    if (this.closedManually || typeof WebSocket === 'undefined') return;
    this.clearTimers();

    try {
      const ws = new WebSocket(this.url);
      this.ws = ws;

      ws.onopen = () => {
        const reconnected = this.hadConnectedOnce;
        this.hadConnectedOnce = true;
        this.attempt = 0;
        this.resetStaleWatchdog();
        this.callbacks.onStatusChange(true, reconnected ? 'Reconnected' : 'Live');

        if (reconnected) {
          this.callbacks.onReconnectNeedGapFill();
        }

        this.rotationTimer = window.setTimeout(() => {
          if (!this.closedManually) {
            this.callbacks.onStatusChange(false, 'Proactive <24h rotation');
            try {
              ws.close();
            } catch {
              // ignore
            }
          }
        }, PROACTIVE_RECONNECT_MS);
      };

      ws.onmessage = (evt) => {
        this.resetStaleWatchdog();
        try {
          const parsed = JSON.parse(String(evt.data)) as BinanceWsEnvelope;
          const bar = normalizeWsKline(parsed, this.marketType, this.seriesType, this.contractType);
          if (bar) {
            this.callbacks.onBar(bar);
          }
        } catch {
          // ignore non-kline or heartbeat payloads
        }
      };

      ws.onerror = () => {
        this.callbacks.onStatusChange(false, 'WebSocket transport error');
      };

      ws.onclose = () => {
        this.clearTimers();
        this.ws = null;
        if (this.closedManually) return;
        this.callbacks.onStatusChange(false, 'Reconnecting…');
        const baseDelay = Math.min(30_000, 1000 * Math.pow(2, this.attempt));
        const jitter = Math.floor(Math.random() * 600);
        this.attempt++;
        this.reconnectTimer = window.setTimeout(() => this.connect(), baseDelay + jitter);
      };
    } catch {
      this.callbacks.onStatusChange(false, 'WebSocket init failed');
    }
  }
}
