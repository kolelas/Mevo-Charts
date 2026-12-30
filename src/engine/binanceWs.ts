import type { Bar, ContinuousContractType, SeriesType, Timeframe } from '../types/mevo';
import type { BinanceMarket } from './binanceAdapters';
import {
  recordBinanceDirectSeriesProvenance,
  recordResampledSeriesProvenance,
  resolveTrustedSeriesProvenance,
} from './marketDataProvenance';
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
    const cTol = Math.max(1e-9, Math.abs(contractVolume) * 1e-6);
    const bTol = baseAssetVolume != null ? Math.max(1e-9, Math.abs(baseAssetVolume) * 1e-6) : 0;

    const invalidContractRelation =
      contractVolume < 0 || (colTakerV != null && (colTakerV < 0 || colTakerV > contractVolume + cTol));
    const invalidBaseSubRelation =
      (baseAssetVolume != null && baseAssetVolume < 0) ||
      (colTakerQ != null && (colTakerQ < 0 || (baseAssetVolume != null && colTakerQ > baseAssetVolume + bTol)));

    const invalidRelation = invalidContractRelation || invalidBaseSubRelation;
    const takerBuyContractVolume = !invalidRelation && colTakerV != null && colTakerV >= 0 ? colTakerV : null;
    const takerBuyBaseVolume = !invalidRelation && colTakerQ != null && colTakerQ >= 0 ? colTakerQ : null;
    const hasVerifiedTakerDelta = !invalidRelation && takerBuyContractVolume != null && contractVolume >= 0;
    const buyVol = hasVerifiedTakerDelta ? Math.min(contractVolume, takerBuyContractVolume!) : 0;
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
      deltaProvenance: invalidRelation
        ? 'INVALID_VOLUME_RELATION'
        : hasVerifiedTakerDelta
          ? 'EXCHANGE_TAKER_CONTRACT'
          : 'UNAVAILABLE',
      ...(invalidRelation
        ? {
            volumeValidationError: invalidContractRelation
              ? `Invalid WS COIN-M taker contract volume (${colTakerV}) vs total (${contractVolume})`
              : `Invalid WS COIN-M taker base volume (${colTakerQ}) vs base (${baseAssetVolume})`,
          }
        : {}),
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
  const vTol = Math.max(1e-9, Math.abs(baseAssetVolume) * 1e-6);
  const qTol = quoteAssetVolume != null ? Math.max(1e-9, Math.abs(quoteAssetVolume) * 1e-6) : 0;

  const invalidBaseRelation =
    baseAssetVolume < 0 || (colTakerV != null && (colTakerV < 0 || colTakerV > baseAssetVolume + vTol));
  const invalidQuoteSubRelation =
    (quoteAssetVolume != null && quoteAssetVolume < 0) ||
    (colTakerQ != null && (colTakerQ < 0 || (quoteAssetVolume != null && colTakerQ > quoteAssetVolume + qTol)));

  const invalidRelation = invalidBaseRelation || invalidQuoteSubRelation;
  const takerBuyBaseVolume = !invalidRelation && colTakerV != null && colTakerV >= 0 ? colTakerV : null;
  const takerBuyQuoteVolume = !invalidRelation && colTakerQ != null && colTakerQ >= 0 ? colTakerQ : null;
  const hasVerifiedTakerDelta = !invalidRelation && takerBuyBaseVolume != null && baseAssetVolume >= 0;
  const buyVol = hasVerifiedTakerDelta ? Math.min(baseAssetVolume, takerBuyBaseVolume!) : 0;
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
    deltaProvenance: invalidRelation
      ? 'INVALID_VOLUME_RELATION'
      : hasVerifiedTakerDelta
        ? 'EXCHANGE_TAKER_BASE'
        : 'UNAVAILABLE',
    ...(invalidRelation
      ? {
          volumeValidationError: invalidBaseRelation
            ? `Invalid WS taker buy base volume (${colTakerV}) vs total (${baseAssetVolume})`
            : `Invalid WS taker buy quote volume (${colTakerQ}) vs quote (${quoteAssetVolume})`,
        }
      : {}),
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
  marketType: BinanceMarket,
  opts?: { symbol?: string; fromTrustedWsClient?: boolean }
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

  const existingProv = existingBaseBars.length > 0 ? resolveTrustedSeriesProvenance(existingBaseBars) : null;
  if (existingBaseBars.length > 0 && existingProv?.registered && existingProv.valid && existingProv.record) {
    const rec = existingProv.record;
    if (
      rec.verificationStatus === 'verified' &&
      rec.marketType === marketType &&
      rec.timeframe === baseTf
    ) {
      recordBinanceDirectSeriesProvenance({
        bars: nextBase,
        marketType,
        symbol: opts?.symbol || rec.symbol,
        timeframe: baseTf,
        previousParents: [existingBaseBars],
      });
    }
  } else if (
    existingBaseBars.length === 0 &&
    opts?.fromTrustedWsClient &&
    opts.symbol &&
    liveBar.sourceLayer === 'ws'
  ) {
    recordBinanceDirectSeriesProvenance({
      bars: nextBase,
      marketType,
      symbol: opts.symbol,
      timeframe: baseTf,
    });
  }

  const displayBars =
    targetTf === baseTf ? nextBase : resampleBars(nextBase, targetTf, baseTf, Date.now());
  if (targetTf !== baseTf && displayBars.length > 0) {
    recordResampledSeriesProvenance({
      parentBars: nextBase,
      derivedBars: displayBars,
      baseTimeframe: baseTf,
      targetTimeframe: targetTf,
    });
  }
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
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private staleTimer: ReturnType<typeof setTimeout> | null = null;
  private rotationTimer: ReturnType<typeof setTimeout> | null = null;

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

        this.rotationTimer = globalThis.setTimeout(() => {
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
        this.reconnectTimer = globalThis.setTimeout(() => this.connect(), baseDelay + jitter);
      };
    } catch {
      this.callbacks.onStatusChange(false, 'WebSocket init failed');
    }
  }
}
