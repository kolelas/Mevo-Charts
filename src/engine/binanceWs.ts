import type { Bar, ContinuousContractType, SeriesType, Timeframe } from '../types/mevo.ts';
import type { BinanceMarket } from './binanceAdapters.ts';
import {
  computeBarsSeriesDigest,
  normalizeProvenanceSymbol,
  recordBinanceDirectSeriesProvenance,
  recordResampledSeriesProvenance,
  resolveTrustedSeriesProvenance,
} from './marketDataProvenance.ts';
import { ALL_TIMEFRAMES, getBaseSourceTimeframe, resampleBars } from './timeframes.ts';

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
  stream?: string;
}

interface VerifiedWsBarOrigin {
  readonly marketType: BinanceMarket;
  readonly symbol: string;
  readonly pair: string | null;
  readonly timeframe: Timeframe;
  readonly seriesType: SeriesType;
  readonly contractType: ContinuousContractType | undefined;
  readonly streamHost: string;
  readonly barDigest: string;
}

interface ExpectedBinanceStreamSpec {
  readonly host: string;
  readonly streamName: string;
  readonly symbol: string;
  readonly pair: string | null;
  readonly timeframe: Timeframe;
  readonly seriesType: SeriesType;
  readonly contractType: ContinuousContractType | undefined;
}

const VALID_TIMEFRAME_SET = new Set<string>(ALL_TIMEFRAMES);

const EXPECTED_BINANCE_WS_HOSTS: Readonly<Record<BinanceMarket, readonly string[]>> = Object.freeze({
  spot: Object.freeze(['stream.binance.com']),
  usdm: Object.freeze(['fstream.binance.com']),
  coinm: Object.freeze(['dstream.binance.com']),
});

const CONTRACT_TYPE_SUFFIX_MAP: Readonly<Record<string, ContinuousContractType>> = Object.freeze({
  perpetual: 'PERPETUAL',
  current_quarter: 'CURRENT_QUARTER',
  next_quarter: 'NEXT_QUARTER',
});

/**
 * Module-private identity registry for normalized Bar objects produced directly
 * by `BinanceWsStreamClient` after validating the Binance WebSocket URL, stream
 * name, event type, symbol, marketType, and timeframe. Never exported.
 */
const TRUSTED_WS_BAR_ORIGINS = new WeakMap<Bar, VerifiedWsBarOrigin>();

function resolveVerifiedWsBarOrigin(bar: Bar): VerifiedWsBarOrigin | null {
  const origin = TRUSTED_WS_BAR_ORIGINS.get(bar);
  if (!origin) return null;
  if (bar.sourceLayer !== 'ws' || bar.marketType !== origin.marketType) return null;
  if (origin.seriesType === 'continuous') {
    if (
      bar.seriesType !== 'continuous' ||
      !origin.contractType ||
      bar.contractType !== origin.contractType
    ) {
      return null;
    }
  } else if (bar.seriesType !== 'kline' || bar.contractType !== undefined) {
    return null;
  }
  if (computeBarsSeriesDigest([bar]) !== origin.barDigest) return null;
  return origin;
}

function normalizeWsInterval(raw: string): Timeframe | null {
  const trimmed = raw.trim();
  if (trimmed === '1M') return '1mo';
  return VALID_TIMEFRAME_SET.has(trimmed) ? (trimmed as Timeframe) : null;
}

function rawStreamInterval(streamName: string): string {
  const idx = streamName.lastIndexOf('_');
  return idx >= 0 ? streamName.slice(idx + 1) : '';
}

function parseExpectedBinanceStream(
  rawUrl: string,
  marketType: BinanceMarket,
  seriesType: SeriesType,
  contractType: ContinuousContractType | undefined
): ExpectedBinanceStreamSpec | null {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsedUrl.protocol !== 'wss:') return null;
  const host = parsedUrl.hostname.toLowerCase();
  if (!EXPECTED_BINANCE_WS_HOSTS[marketType].includes(host)) return null;
  if (marketType === 'spot' && parsedUrl.port && parsedUrl.port !== '9443' && parsedUrl.port !== '443') {
    return null;
  }
  if (marketType !== 'spot' && parsedUrl.port && parsedUrl.port !== '443') {
    return null;
  }

  let streamName = '';
  if (parsedUrl.pathname.startsWith('/ws/') && parsedUrl.pathname.length > 4) {
    streamName = decodeURIComponent(parsedUrl.pathname.slice(4)).trim();
  } else if (parsedUrl.pathname === '/stream') {
    const streamsParam = parsedUrl.searchParams.get('streams');
    if (!streamsParam || streamsParam.includes('/')) return null;
    streamName = streamsParam.trim();
  } else {
    return null;
  }

  const lowerStream = streamName.toLowerCase();
  const tf = normalizeWsInterval(rawStreamInterval(streamName));
  if (!tf) return null;

  if (seriesType === 'continuous' && (marketType === 'usdm' || marketType === 'coinm')) {
    const m = /^([a-z0-9._-]+)_(perpetual|current_quarter|next_quarter)@continuouskline_([a-z0-9]+)$/.exec(
      lowerStream
    );
    if (!m) return null;
    const [, rawPair, suffix] = m;
    const parsedContract = CONTRACT_TYPE_SUFFIX_MAP[suffix];
    if (!parsedContract) return null;
    if (contractType && contractType !== parsedContract) return null;
    const normPair = normalizeProvenanceSymbol(rawPair);
    if (!normPair) return null;
    return {
      host,
      streamName: lowerStream,
      symbol: normPair,
      pair: normPair,
      timeframe: tf,
      seriesType,
      contractType: parsedContract,
    };
  }

  if (seriesType === 'kline') {
    const m = /^([a-z0-9._-]+)@kline_([a-z0-9]+)$/.exec(lowerStream);
    if (!m) return null;
    const [, rawSym] = m;
    const normSym = normalizeProvenanceSymbol(rawSym);
    if (!normSym) return null;
    return {
      host,
      streamName: lowerStream,
      symbol: normSym,
      pair: null,
      timeframe: tf,
      seriesType: 'kline',
      contractType: undefined,
    };
  }

  return null;
}

function isTrustedWsMessageForStream(
  envelope: BinanceWsEnvelope,
  expected: ExpectedBinanceStreamSpec
): boolean {
  if (!envelope || typeof envelope !== 'object') return false;
  if (envelope.stream !== undefined) {
    if (typeof envelope.stream !== 'string') return false;
    if (envelope.stream.trim().toLowerCase() !== expected.streamName) return false;
  }

  const inner = envelope.data ?? envelope;
  if (!inner || typeof inner !== 'object') return false;

  const k = inner.k;
  if (!k || typeof k !== 'object') return false;
  if (typeof k.t !== 'number' || !Number.isFinite(k.t) || k.t < 0) return false;
  if (typeof k.T !== 'number' || !Number.isFinite(k.T) || k.T < k.t) return false;
  if (typeof k.x !== 'boolean') return false;
  if (typeof k.i !== 'string' || normalizeWsInterval(k.i) !== expected.timeframe) return false;

  if (expected.seriesType === 'continuous') {
    if (inner.e !== 'continuous_kline') return false;
    const msgPair = normalizeProvenanceSymbol(
      typeof inner.ps === 'string' ? inner.ps : typeof inner.s === 'string' ? inner.s : k.s
    );
    if (!msgPair || !expected.pair || msgPair !== expected.pair) return false;
    if (!expected.contractType || typeof inner.ct !== 'string') return false;
    if (inner.ct.trim().toUpperCase() !== expected.contractType) return false;
    return true;
  }

  if (inner.e !== 'kline') return false;
  const msgSymbol = normalizeProvenanceSymbol(typeof inner.s === 'string' ? inner.s : k.s);
  if (!msgSymbol || msgSymbol !== expected.symbol) return false;
  if (typeof k.s === 'string' && normalizeProvenanceSymbol(k.s) !== expected.symbol) return false;
  return true;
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
  opts?: { symbol?: string }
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

  // Fail closed:
  //  - Never establish verified provenance for an empty/unregistered base series via WebSocket alone.
  //  - Never preserve verified lineage unless `liveBar` is the exact unmutated object delivered by
  //    `BinanceWsStreamClient` with matching marketType, symbol/pair, base timeframe, seriesType,
  //    and contractType.
  let canPreserveVerifiedLineage = false;
  if (existingBaseBars.length > 0) {
    const existingProv = resolveTrustedSeriesProvenance(existingBaseBars);
    const wsOrigin = resolveVerifiedWsBarOrigin(liveBar);
    if (
      existingProv.registered &&
      existingProv.valid &&
      existingProv.record &&
      existingProv.record.verificationStatus === 'verified' &&
      !existingProv.record.hasImportedOrSynthetic &&
      existingProv.record.marketType === marketType &&
      existingProv.record.timeframe === baseTf &&
      wsOrigin &&
      wsOrigin.marketType === marketType &&
      wsOrigin.timeframe === baseTf &&
      existingProv.record.seriesType === wsOrigin.seriesType &&
      (existingProv.record.contractType ?? null) === (wsOrigin.contractType ?? null)
    ) {
      const rec = existingProv.record;
      const recSymbol = normalizeProvenanceSymbol(rec.symbol);
      const recPair = normalizeProvenanceSymbol(rec.pair) || recSymbol;
      const callerSymbol = opts?.symbol ? normalizeProvenanceSymbol(opts.symbol) : null;
      const seriesIdentityMatches =
        rec.seriesType === 'continuous'
          ? (rec.marketType === 'usdm' || rec.marketType === 'coinm') &&
            rec.contractType !== null &&
            wsOrigin.contractType === rec.contractType &&
            wsOrigin.pair !== null &&
            wsOrigin.pair === recPair
          : rec.contractType === null &&
            wsOrigin.contractType === undefined &&
            wsOrigin.pair === null &&
            wsOrigin.symbol === recSymbol;
      const symbolMatches =
        recSymbol.length > 0 &&
        seriesIdentityMatches &&
        (callerSymbol === null || callerSymbol === recSymbol);
      if (symbolMatches) {
        recordBinanceDirectSeriesProvenance({
          bars: nextBase,
          marketType,
          symbol: rec.symbol,
          pair: rec.pair,
          timeframe: baseTf,
          seriesType: rec.seriesType,
          contractType: rec.contractType,
          previousParents: [existingBaseBars],
        });
        canPreserveVerifiedLineage = true;
      }
    }
  }

  const displayBars =
    targetTf === baseTf ? nextBase : resampleBars(nextBase, targetTf, baseTf, Date.now());
  if (canPreserveVerifiedLineage && targetTf !== baseTf && displayBars.length > 0) {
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
  private url: string;
  private marketType: BinanceMarket;
  private seriesType: SeriesType;
  private contractType: ContinuousContractType | undefined;
  private callbacks: WsSubscriptionCallbacks;

  constructor(
    url: string,
    marketType: BinanceMarket,
    seriesType: SeriesType,
    contractType: ContinuousContractType | undefined,
    callbacks: WsSubscriptionCallbacks
  ) {
    this.url = url;
    this.marketType = marketType;
    this.seriesType = seriesType;
    this.contractType = contractType;
    this.callbacks = callbacks;
  }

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
          const expected = parseExpectedBinanceStream(
            this.url,
            this.marketType,
            this.seriesType,
            this.contractType
          );
          const barSeriesType = expected ? expected.seriesType : this.seriesType;
          const barContractType = expected
            ? expected.contractType
            : this.seriesType === 'continuous'
              ? this.contractType
              : undefined;
          const bar = normalizeWsKline(parsed, this.marketType, barSeriesType, barContractType);
          if (bar) {
            if (expected && isTrustedWsMessageForStream(parsed, expected)) {
              TRUSTED_WS_BAR_ORIGINS.set(
                bar,
                Object.freeze({
                  marketType: this.marketType,
                  symbol: expected.symbol,
                  pair: expected.pair,
                  timeframe: expected.timeframe,
                  seriesType: expected.seriesType,
                  contractType: expected.contractType,
                  streamHost: expected.host,
                  barDigest: computeBarsSeriesDigest([bar]),
                })
              );
            }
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
