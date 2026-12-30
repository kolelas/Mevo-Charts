import type {
  Bar,
  ContinuousContractType,
  NormalizedTrade,
  OrderBook,
  SeriesType,
  SymbolMetadata,
  TapeEntry,
  Ticker24h,
  Timeframe,
} from '../types/mevo.ts';
import {
  recordBinanceDirectSeriesProvenance,
  recordResampledSeriesProvenance,
} from './marketDataProvenance.ts';
import { getBaseSourceTimeframe, resampleBars, TF_MS } from './timeframes.ts';

export type BinanceMarket = 'spot' | 'usdm' | 'coinm';

export type KlineRawTuple = Array<string | number>;

/**
 * Normalizes a 13-digit millisecond OR 16-digit microsecond timestamp (Binance Spot >= 2025-01-01)
 * into UTC milliseconds while preserving original string and timestampUnit provenance.
 */
export function normalizeBinanceTimestamp(raw: string | number): {
  ms: number;
  unit: 'ms' | 'us';
  raw: string;
} {
  const rawStr = String(raw).trim();
  const num = Number(rawStr);
  if (!Number.isFinite(num)) {
    throw new Error(`Invalid Binance timestamp: "${rawStr}"`);
  }
  // 16-digit microsecond epoch (~1.7e15) vs 13-digit millisecond epoch (~1.7e12)
  const digits = rawStr.replace(/\..*$/, '').replace(/^-/, '').length;
  if (digits >= 15 || num >= 1e14) {
    return { ms: Math.floor(num / 1000), unit: 'us', raw: rawStr };
  }
  return { ms: Math.floor(num), unit: 'ms', raw: rawStr };
}

function parseOptionalFinite(raw: unknown): number | null {
  if (raw == null) return null;
  if (typeof raw === 'string' && raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * Maps any 12-column Binance kline tuple (from REST or CSV archive) into normalized Bar model,
 * strictly separating Spot/USD-M base+quote volumes from COIN-M contract+base volumes.
 */
export function normalizeBinanceKline(
  row: Array<string | number>,
  marketType: BinanceMarket,
  sourceLayer: Bar['sourceLayer'],
  seriesType: SeriesType = 'kline',
  contractType?: ContinuousContractType,
  nowMs: number = Date.now()
): Bar | null {
  if (!Array.isArray(row) || row.length < 11) return null;

  const openTs = normalizeBinanceTimestamp(row[0]);
  const closeTs = normalizeBinanceTimestamp(row[6]);

  const o = Number(row[1]);
  const h = Number(row[2]);
  const l = Number(row[3]);
  const c = Number(row[4]);
  const col5 = Number(row[5]);
  const col7 = parseOptionalFinite(row[7]);
  const trades = parseOptionalFinite(row[8]);
  const col9 = parseOptionalFinite(row[9]);
  const col10 = parseOptionalFinite(row[10]);

  if (![o, h, l, c, col5].every((n) => Number.isFinite(n))) return null;

  const isClosed = closeTs.ms <= nowMs;

  if (marketType === 'coinm') {
    const contractVolume = col5;
    const baseAssetVolume = col7;
    const cTol = Math.max(1e-9, Math.abs(contractVolume) * 1e-6);
    const bTol = baseAssetVolume != null ? Math.max(1e-9, Math.abs(baseAssetVolume) * 1e-6) : 0;

    const invalidContractRelation =
      contractVolume < 0 || (col9 != null && (col9 < 0 || col9 > contractVolume + cTol));
    const invalidBaseSubRelation =
      (baseAssetVolume != null && baseAssetVolume < 0) ||
      (col10 != null && (col10 < 0 || (baseAssetVolume != null && col10 > baseAssetVolume + bTol)));

    const invalidRelation = invalidContractRelation || invalidBaseSubRelation;
    const takerBuyContractVolume = !invalidRelation && col9 != null && col9 >= 0 ? col9 : null;
    const takerBuyBaseVolume = !invalidRelation && col10 != null && col10 >= 0 ? col10 : null;
    const hasVerifiedTakerDelta = !invalidRelation && takerBuyContractVolume != null && contractVolume >= 0;
    const buyVol = hasVerifiedTakerDelta ? Math.min(contractVolume, takerBuyContractVolume!) : 0;
    const sellVol = hasVerifiedTakerDelta ? Math.max(0, contractVolume - buyVol) : 0;
    const delta = hasVerifiedTakerDelta ? buyVol - sellVol : 0;

    return {
      t: openTs.ms,
      openTime: openTs.ms,
      closeTime: closeTs.ms,
      rawOpenTime: openTs.raw,
      timestampUnit: openTs.unit,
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
      numberOfTrades: trades,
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
              ? `Invalid COIN-M taker contract volume (${col9}) vs total contract volume (${contractVolume})`
              : `Invalid COIN-M taker base volume (${col10}) vs base volume (${baseAssetVolume})`,
          }
        : {}),
      marketType,
      seriesType,
      contractType,
      isClosed,
      isResampled: false,
      isIncomplete: !isClosed,
      hasMissingBaseBars: false,
      sourceLayer,
    };
  }

  // Spot & USD-M share base volume (col 5), quote volume (col 7), taker buy base (col 9), taker buy quote (col 10)
  const baseAssetVolume = col5;
  const quoteAssetVolume = col7;
  const vTol = Math.max(1e-9, Math.abs(baseAssetVolume) * 1e-6);
  const qTol = quoteAssetVolume != null ? Math.max(1e-9, Math.abs(quoteAssetVolume) * 1e-6) : 0;

  const invalidBaseRelation =
    baseAssetVolume < 0 || (col9 != null && (col9 < 0 || col9 > baseAssetVolume + vTol));
  const invalidQuoteSubRelation =
    (quoteAssetVolume != null && quoteAssetVolume < 0) ||
    (col10 != null && (col10 < 0 || (quoteAssetVolume != null && col10 > quoteAssetVolume + qTol)));

  const invalidRelation = invalidBaseRelation || invalidQuoteSubRelation;
  const takerBuyBaseVolume = !invalidRelation && col9 != null && col9 >= 0 ? col9 : null;
  const takerBuyQuoteVolume = !invalidRelation && col10 != null && col10 >= 0 ? col10 : null;
  const hasVerifiedTakerDelta = !invalidRelation && takerBuyBaseVolume != null && baseAssetVolume >= 0;
  const buyVol = hasVerifiedTakerDelta ? Math.min(baseAssetVolume, takerBuyBaseVolume!) : 0;
  const sellVol = hasVerifiedTakerDelta ? Math.max(0, baseAssetVolume - buyVol) : 0;
  const delta = hasVerifiedTakerDelta ? buyVol - sellVol : 0;

  return {
    t: openTs.ms,
    openTime: openTs.ms,
    closeTime: closeTs.ms,
    rawOpenTime: openTs.raw,
    timestampUnit: openTs.unit,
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
    numberOfTrades: trades,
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
            ? `Invalid taker buy base volume (${col9}) vs total base volume (${baseAssetVolume})`
            : `Invalid taker buy quote volume (${col10}) vs total quote volume (${quoteAssetVolume})`,
        }
      : {}),
    marketType,
    seriesType,
    contractType,
    isClosed,
    isResampled: false,
    isIncomplete: !isClosed,
    hasMissingBaseBars: false,
    sourceLayer,
  };
}

/**
 * Parses 12-column Binance CSV content (headered or headerless) and normalizes to Bar[].
 */
export function parseBinanceCsvContent(
  csvText: string,
  marketType: BinanceMarket,
  sourceLayer: Bar['sourceLayer'] = 'archive'
): Bar[] {
  const lines = csvText.split(/\r?\n/);
  const bars: Bar[] = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw) continue;
    const cols = raw.split(',').map((s) => s.trim());
    if (cols.length < 11) continue;
    // Detect header row cleanly
    if (i === 0 && !/^-?\d+(\.\d+)?$/.test(cols[0])) {
      continue;
    }
    try {
      const b = normalizeBinanceKline(cols, marketType, sourceLayer);
      if (b) bars.push(b);
    } catch {
      // Skip malformed row
    }
  }
  return mergeAndSortBars([], bars);
}

/**
 * Merges and deduplicates bars chronologically by openTime (t).
 * Incoming live/newer-layer bars replace earlier snapshots for the same timestamp without accumulating volume.
 */
export function mergeAndSortBars(existing: Bar[], incoming: Bar[]): Bar[] {
  const map = new Map<number, Bar>();
  for (const b of existing) map.set(b.t, b);
  for (const b of incoming) {
    const prev = map.get(b.t);
    if (!prev) {
      map.set(b.t, b);
    } else {
      // Prefer finalized or live ws/rest bar over archive/older snapshot
      const priority: Record<string, number> = {
        ws: 4,
        rest: 3,
        archive: 2,
        csv: 2,
        resampled: 1,
        synthetic: 0,
      };
      const pPrev = priority[prev.sourceLayer || 'archive'] ?? 0;
      const pNew = priority[b.sourceLayer || 'archive'] ?? 0;
      if (b.isClosed || !prev.isClosed || pNew >= pPrev) {
        map.set(b.t, b);
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => a.t - b.t);
}

export interface LoadBarsRequest {
  symbol: string;
  pair?: string;
  interval: Timeframe;
  seriesType?: SeriesType;
  contractType?: ContinuousContractType;
  limit?: number;
  endTime?: number;
  includeArchive?: boolean;
  signal?: AbortSignal;
}

export interface LoadBarsResult {
  bars: Bar[];
  baseBars: Bar[];
  baseInterval: Timeframe;
  layersUsed: string[];
  rateLimitNote: string | null;
  hasMoreHistory: boolean;
}

interface LruEntry<T> {
  value: T;
  ts: number;
}

class LruCache<T> {
  private map = new Map<string, LruEntry<T>>();
  private maxEntries: number;
  private ttlMs: number;

  constructor(maxEntries = 48, ttlMs = 120_000) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
  }

  get(key: string): T | null {
    const entry = this.map.get(key);
    if (!entry) return null;
    if (Date.now() - entry.ts > this.ttlMs) {
      this.map.delete(key);
      return null;
    }
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T): void {
    if (this.map.has(key)) this.map.delete(key);
    else if (this.map.size >= this.maxEntries) {
      const firstKey = this.map.keys().next().value;
      if (firstKey) this.map.delete(firstKey);
    }
    this.map.set(key, { value, ts: Date.now() });
  }
}

export interface IBinanceMarketAdapter {
  readonly marketType: BinanceMarket;
  readonly exchangeLabel: string;
  readonly wsBaseUrl: string;
  readonly maxRestLimit: number;
  getExchangeInfo(force?: boolean, signal?: AbortSignal): Promise<SymbolMetadata[]>;
  loadBars(req: LoadBarsRequest): Promise<LoadBarsResult>;
  loadMoreHistory(
    existingBaseBars: Bar[],
    req: Omit<LoadBarsRequest, 'endTime'> & { beforeTimestamp: number }
  ): Promise<LoadBarsResult>;
  fetchOrderBook(symbol: string, limit?: number, signal?: AbortSignal): Promise<OrderBook | null>;
  fetchDepthSnapshotRaw(
    symbol: string,
    limit?: number,
    signal?: AbortSignal
  ): Promise<{ lastUpdateId: number; bids: Array<[number, number]>; asks: Array<[number, number]>; receiptTimeMs: number } | null>;
  fetchRecentTrades(symbol: string, limit?: number, signal?: AbortSignal): Promise<TapeEntry[] | null>;
  fetchNormalizedAggTrades(
    symbol: string,
    options?: { limit?: number; startTime?: number; endTime?: number; fromId?: number; signal?: AbortSignal }
  ): Promise<NormalizedTrade[]>;
  fetchTickers24h(force?: boolean, signal?: AbortSignal): Promise<{ updatedAt: number; tickers: Ticker24h[] }>;
  buildWsStreamName(symbol: string, interval: Timeframe, seriesType?: SeriesType, pair?: string, contractType?: ContinuousContractType): string;
}

abstract class BaseBinanceAdapter implements IBinanceMarketAdapter {
  abstract readonly marketType: BinanceMarket;
  abstract readonly exchangeLabel: string;
  abstract readonly wsBaseUrl: string;
  abstract readonly maxRestLimit: number;

  private metaCache: { ts: number; list: SymbolMetadata[] } | null = null;
  private inflight = new Map<string, Promise<unknown>>();
  private klineCache = new LruCache<Bar[]>(48, 45_000);
  public lastRateLimitNote: string | null = null;

  protected dedupRequest<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inflight.get(key) as Promise<T> | undefined;
    if (existing) return existing;
    const p = fn().finally(() => {
      this.inflight.delete(key);
    });
    this.inflight.set(key, p);
    return p;
  }

  async getExchangeInfo(force = false, signal?: AbortSignal): Promise<SymbolMetadata[]> {
    if (!force && this.metaCache && Date.now() - this.metaCache.ts < 300_000) {
      return this.metaCache.list;
    }
    return this.dedupRequest(`exinfo:${this.marketType}`, async () => {
      const res = await fetch(`/api/binance/exchangeInfo?market=${this.marketType}`, { signal });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error((err as { error?: string }).error || `ExchangeInfo HTTP ${res.status}`);
      }
      const data = (await res.json()) as { symbols: SymbolMetadata[] };
      this.metaCache = { ts: Date.now(), list: data.symbols || [] };
      return this.metaCache.list;
    });
  }

  private resolveEffectiveSeriesIdentity(
    req: Pick<LoadBarsRequest, 'seriesType' | 'contractType' | 'pair'>
  ): {
    useContinuous: boolean;
    seriesType: SeriesType;
    contractType: ContinuousContractType | null;
    pair: string | null;
  } {
    const useContinuous =
      (this.marketType === 'usdm' || this.marketType === 'coinm') &&
      req.seriesType === 'continuous' &&
      Boolean(req.pair) &&
      Boolean(req.contractType);
    return {
      useContinuous,
      seriesType: useContinuous ? 'continuous' : 'kline',
      contractType: useContinuous ? (req.contractType ?? null) : null,
      pair: useContinuous ? (req.pair ?? null) : null,
    };
  }

  protected async fetchRestPage(
    req: LoadBarsRequest,
    interval: Timeframe,
    startTime?: number,
    endTime?: number,
    limit = this.maxRestLimit
  ): Promise<{ bars: Bar[]; rateLimitNote: string | null }> {
    const identity = this.resolveEffectiveSeriesIdentity(req);
    const useContinuous = identity.useContinuous;

    const params = new URLSearchParams({
      market: this.marketType,
      interval,
      limit: String(Math.min(limit, this.maxRestLimit)),
    });
    if (startTime != null) params.set('startTime', String(Math.floor(startTime)));
    if (endTime != null) params.set('endTime', String(Math.floor(endTime)));

    let endpoint = '/api/binance/klines';
    if (useContinuous) {
      endpoint = '/api/binance/continuousKlines';
      params.set('pair', req.pair!);
      params.set('contractType', req.contractType!);
    } else {
      params.set('symbol', req.symbol);
    }

    const cacheKey = `${endpoint}?${params.toString()}`;
    const cached = endTime != null ? this.klineCache.get(cacheKey) : null;
    if (cached) return { bars: cached, rateLimitNote: null };

    const res = await fetch(`${endpoint}?${params.toString()}`, { signal: req.signal });
    const rlNote = res.headers.get('x-mevo-rate-limit-note');
    if (rlNote) this.lastRateLimitNote = rlNote;

    if (!res.ok) {
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(payload.error || `Binance REST HTTP ${res.status}`);
    }
    const payload = (await res.json()) as { klines: KlineRawTuple[] };
    const bars: Bar[] = [];
    for (const row of payload.klines || []) {
      const b = normalizeBinanceKline(
        row,
        this.marketType,
        'rest',
        identity.seriesType,
        identity.contractType ?? undefined
      );
      if (b) bars.push(b);
    }
    if (endTime != null && bars.length > 0) {
      this.klineCache.set(cacheKey, bars);
    }
    return { bars, rateLimitNote: rlNote };
  }

  protected async fetchDailyArchive(
    symbol: string,
    interval: Timeframe,
    utcDateStr: string,
    signal?: AbortSignal
  ): Promise<Bar[]> {
    const params = new URLSearchParams({
      market: this.marketType,
      symbol,
      interval,
      cadence: 'daily',
      period: utcDateStr,
    });
    const key = `archive:${params.toString()}`;
    const cached = this.klineCache.get(key);
    if (cached) return cached;

    try {
      const res = await fetch(`/api/binance/archive?${params.toString()}`, { signal });
      if (!res.ok) return [];
      const data = (await res.json()) as { csvText?: string };
      if (!data.csvText) return [];
      const parsed = parseBinanceCsvContent(data.csvText, this.marketType, 'archive');
      if (parsed.length) this.klineCache.set(key, parsed);
      return parsed;
    } catch {
      return [];
    }
  }

  async loadBars(req: LoadBarsRequest): Promise<LoadBarsResult> {
    const baseInterval = getBaseSourceTimeframe(req.interval, this.marketType);
    const identity = this.resolveEffectiveSeriesIdentity(req);
    const key = `load:${this.marketType}:${req.symbol}:${identity.pair || ''}:${identity.contractType || ''}:${identity.seriesType}:${req.interval}:${req.endTime || 'now'}`;

    return this.dedupRequest(key, async () => {
      const layersUsed: string[] = [];
      let baseBars: Bar[] = [];

      // Layer 1 (Deep Historical Archive when loading prior days or requested)
      if (req.includeArchive && !identity.useContinuous && baseInterval !== '1mo') {
        const refMs = req.endTime ?? Date.now();
        const yesterday = new Date(refMs - 86_400_000).toISOString().slice(0, 10);
        const archiveBars = await this.fetchDailyArchive(req.symbol, baseInterval, yesterday, req.signal);
        if (archiveBars.length) {
          baseBars = mergeAndSortBars(baseBars, archiveBars);
          layersUsed.push(`vision-daily(${yesterday})`);
        }
      }

      // Layer 2 (REST API gap-fill / latest)
      const restPage = await this.fetchRestPage(
        req,
        baseInterval,
        undefined,
        req.endTime,
        req.limit || Math.min(this.maxRestLimit, 1000)
      );
      if (restPage.bars.length) {
        baseBars = mergeAndSortBars(baseBars, restPage.bars);
        layersUsed.push(identity.useContinuous ? 'rest-continuous' : 'rest-klines');
      }

      if (baseBars.length > 0) {
        recordBinanceDirectSeriesProvenance({
          bars: baseBars,
          marketType: this.marketType,
          symbol: req.symbol,
          pair: identity.pair,
          timeframe: baseInterval,
          seriesType: identity.seriesType,
          contractType: identity.contractType,
        });
      }

      // If resampled target requires more history cleanly, compute resampled bars
      const bars =
        req.interval === baseInterval
          ? baseBars
          : resampleBars(baseBars, req.interval, baseInterval, Date.now());
      if (req.interval !== baseInterval && bars.length > 0) {
        recordResampledSeriesProvenance({
          parentBars: baseBars,
          derivedBars: bars,
          baseTimeframe: baseInterval,
          targetTimeframe: req.interval,
        });
      }

      return {
        bars,
        baseBars,
        baseInterval,
        layersUsed,
        rateLimitNote: restPage.rateLimitNote,
        hasMoreHistory: baseBars.length > 0,
      };
    });
  }

  async loadMoreHistory(
    existingBaseBars: Bar[],
    req: Omit<LoadBarsRequest, 'endTime'> & { beforeTimestamp: number }
  ): Promise<LoadBarsResult> {
    const baseInterval = getBaseSourceTimeframe(req.interval, this.marketType);
    const identity = this.resolveEffectiveSeriesIdentity(req);
    const key = `more:${this.marketType}:${req.symbol}:${identity.pair || ''}:${identity.contractType || ''}:${identity.seriesType}:${baseInterval}:${req.beforeTimestamp}`;

    return this.dedupRequest(key, async () => {
      const layersUsed: string[] = [];
      let combined = existingBaseBars.slice();
      const targetEnd = req.beforeTimestamp - 1;
      const stepMs = TF_MS[baseInterval] || 60_000;
      const olderThanDays = (Date.now() - targetEnd) / 86_400_000;

      // Try bulk archive first when stepping back > 1.5 days and non-continuous
      if (olderThanDays > 1.5 && !identity.useContinuous && baseInterval !== '1mo') {
        const utcDay = new Date(targetEnd).toISOString().slice(0, 10);
        const archBars = await this.fetchDailyArchive(req.symbol, baseInterval, utcDay, req.signal);
        if (archBars.length) {
          combined = mergeAndSortBars(combined, archBars.filter((b) => b.t <= targetEnd));
          layersUsed.push(`vision-daily(${utcDay})`);
        }
      }

      // Also paginate REST backward up to targetEnd to eliminate any boundary gaps cleanly
      const restOlder = await this.fetchRestPage(
        { ...req, endTime: targetEnd },
        baseInterval,
        undefined,
        targetEnd,
        Math.min(this.maxRestLimit, req.limit || 750)
      );
      if (restOlder.bars.length) {
        combined = mergeAndSortBars(combined, restOlder.bars);
        layersUsed.push('rest-backfill');
      }

      // Check whether any new bars before existingBaseBars[0].t were added
      const earliestBefore = existingBaseBars[0]?.t ?? Infinity;
      const earliestAfter = combined[0]?.t ?? Infinity;
      const addedOlderCount = combined.filter((b) => b.t < earliestBefore).length;
      const hasMore = addedOlderCount > 0 || restOlder.bars.length >= 2 || earliestAfter > targetEnd - stepMs * 500;

      if (combined.length > 0) {
        recordBinanceDirectSeriesProvenance({
          bars: combined,
          marketType: this.marketType,
          symbol: req.symbol,
          pair: identity.pair,
          timeframe: baseInterval,
          seriesType: identity.seriesType,
          contractType: identity.contractType,
          previousParents: existingBaseBars.length > 0 ? [existingBaseBars] : undefined,
        });
      }

      const bars =
        req.interval === baseInterval
          ? combined
          : resampleBars(combined, req.interval, baseInterval, Date.now());
      if (req.interval !== baseInterval && bars.length > 0) {
        recordResampledSeriesProvenance({
          parentBars: combined,
          derivedBars: bars,
          baseTimeframe: baseInterval,
          targetTimeframe: req.interval,
        });
      }

      return {
        bars,
        baseBars: combined,
        baseInterval,
        layersUsed,
        rateLimitNote: restOlder.rateLimitNote,
        hasMoreHistory: addedOlderCount > 0 && hasMore,
      };
    });
  }

  async fetchDepthSnapshotRaw(
    symbol: string,
    limit = 500,
    signal?: AbortSignal
  ): Promise<{ lastUpdateId: number; bids: Array<[number, number]>; asks: Array<[number, number]>; receiptTimeMs: number } | null> {
    try {
      const res = await fetch(
        `/api/binance/depth?market=${this.marketType}&symbol=${encodeURIComponent(symbol)}&limit=${limit}`,
        { signal }
      );
      if (!res.ok) return null;
      const receiptTimeMs = Date.now();
      const data = (await res.json()) as {
        lastUpdateId?: number;
        bids?: Array<[string, string]>;
        asks?: Array<[string, string]>;
      };
      if (typeof data.lastUpdateId !== 'number' || !Number.isFinite(data.lastUpdateId)) return null;
      const bids: Array<[number, number]> = (data.bids || [])
        .map(([p, q]) => [Number(p), Number(q)] as [number, number])
        .filter(([p, q]) => Number.isFinite(p) && Number.isFinite(q) && q > 0);
      const asks: Array<[number, number]> = (data.asks || [])
        .map(([p, q]) => [Number(p), Number(q)] as [number, number])
        .filter(([p, q]) => Number.isFinite(p) && Number.isFinite(q) && q > 0);
      if (!bids.length || !asks.length) return null;
      return {
        lastUpdateId: data.lastUpdateId,
        bids,
        asks,
        receiptTimeMs,
      };
    } catch {
      return null;
    }
  }

  async fetchOrderBook(symbol: string, limit = 20, signal?: AbortSignal): Promise<OrderBook | null> {
    try {
      const res = await fetch(
        `/api/binance/depth?market=${this.marketType}&symbol=${encodeURIComponent(symbol)}&limit=${limit}`,
        { signal }
      );
      if (!res.ok) return null;
      const data = (await res.json()) as {
        lastUpdateId?: number;
        bids: Array<[string, string]>;
        asks: Array<[string, string]>;
      };
      const bids = (data.bids || []).map(([p, q]) => ({ px: Number(p), sz: Number(q) })).filter((x) => Number.isFinite(x.px));
      const asks = (data.asks || []).map(([p, q]) => ({ px: Number(p), sz: Number(q) })).filter((x) => Number.isFinite(x.px));
      if (!bids.length || !asks.length) return null;
      const mid = (bids[0].px + asks[0].px) / 2;
      const spread = Math.max(0, asks[0].px - bids[0].px);
      return {
        mid,
        tick: bids.length > 1 ? Math.abs(bids[0].px - bids[1].px) : spread || 0.01,
        bids,
        asks,
        spread: Number(spread.toPrecision(6)),
        isSimulated: false,
        lastUpdateId: data.lastUpdateId,
        timestamp: Date.now(),
      };
    } catch {
      return null;
    }
  }

  async fetchNormalizedAggTrades(
    symbol: string,
    options: { limit?: number; startTime?: number; endTime?: number; fromId?: number; signal?: AbortSignal } = {}
  ): Promise<NormalizedTrade[]> {
    try {
      const qs = new URLSearchParams({
        market: this.marketType,
        symbol: symbol.toUpperCase(),
        limit: String(Math.max(1, Math.min(1000, options.limit ?? 500))),
      });
      if (options.startTime != null) qs.set('startTime', String(Math.floor(options.startTime)));
      if (options.endTime != null) qs.set('endTime', String(Math.floor(options.endTime)));
      if (options.fromId != null) qs.set('fromId', String(Math.floor(options.fromId)));

      const res = await fetch(`/api/binance/trades?${qs.toString()}`, { signal: options.signal });
      if (!res.ok) return [];
      const receiptTimeMs = Date.now();
      const data = (await res.json()) as {
        trades: Array<{
          a?: number;
          id?: number;
          p?: string;
          price?: string;
          q?: string;
          qty?: string;
          f?: number;
          l?: number;
          T?: number;
          time?: number;
          m?: boolean;
          isBuyerMaker?: boolean;
        }>;
      };
      const out: NormalizedTrade[] = [];
      for (const t of data.trades || []) {
        const px = Number(t.p ?? t.price);
        const qty = Number(t.q ?? t.qty);
        const id = Number(t.a ?? t.id);
        const eventTimeMs = Number(t.T ?? t.time);
        const buyerIsMaker = Boolean(t.m ?? t.isBuyerMaker);
        if (!Number.isFinite(px) || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(id) || !Number.isFinite(eventTimeMs)) {
          continue;
        }
        out.push({
          id,
          firstTradeId: typeof t.f === 'number' ? t.f : undefined,
          lastTradeId: typeof t.l === 'number' ? t.l : undefined,
          symbol: symbol.toUpperCase(),
          marketType: this.marketType,
          exchange: this.exchangeLabel,
          price: px,
          qty,
          quoteValue: px * qty,
          eventTimeMs,
          receiptTimeMs,
          aggressorSide: buyerIsMaker ? 'SELL' : 'BUY',
          buyerIsMaker,
          source: 'binance-aggtrades-rest',
          isSynthetic: false,
        });
      }
      return out;
    } catch {
      return [];
    }
  }

  async fetchRecentTrades(symbol: string, limit = 25, signal?: AbortSignal): Promise<TapeEntry[] | null> {
    try {
      const res = await fetch(
        `/api/binance/trades?market=${this.marketType}&symbol=${encodeURIComponent(symbol)}&limit=${limit}`,
        { signal }
      );
      if (!res.ok) return null;
      const data = (await res.json()) as {
        trades: Array<{ id?: number; a?: number; price?: string; p?: string; qty?: string; q?: string; time?: number; T?: number; isBuyerMaker?: boolean; m?: boolean }>;
      };
      const list = (data.trades || [])
        .map((t) => {
          const px = Number(t.price ?? t.p);
          const sz = Number(t.qty ?? t.q);
          const ts = Number(t.time ?? t.T ?? Date.now());
          const buyerIsMaker = Boolean(t.isBuyerMaker ?? t.m);
          return {
            ts,
            px,
            sz,
            side: (buyerIsMaker ? 'SELL' : 'BUY') as 'BUY' | 'SELL',
            tradeId: t.id ?? t.a,
            isSimulated: false,
          };
        })
        .filter((x) => Number.isFinite(x.px) && Number.isFinite(x.sz));
      return list.reverse();
    } catch {
      return null;
    }
  }

  async fetchTickers24h(
    force = false,
    signal?: AbortSignal
  ): Promise<{ updatedAt: number; tickers: Ticker24h[] }> {
    return this.dedupRequest(`tickers:${this.marketType}`, async () => {
      const url = `/api/binance/tickers?market=${this.marketType}${force ? '&refresh=1' : ''}`;
      const res = await fetch(url, { signal });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error((err as { error?: string }).error || `Tickers HTTP ${res.status}`);
      }
      const data = (await res.json()) as { updatedAt?: number; tickers?: Ticker24h[] };
      return {
        updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : Date.now(),
        tickers: Array.isArray(data.tickers) ? data.tickers : [],
      };
    });
  }

  buildWsStreamName(
    symbol: string,
    interval: Timeframe,
    seriesType: SeriesType = 'kline',
    pair?: string,
    contractType?: ContinuousContractType
  ): string {
    const baseInterval = getBaseSourceTimeframe(interval, this.marketType);
    if ((this.marketType === 'usdm' || this.marketType === 'coinm') && seriesType === 'continuous' && pair && contractType) {
      const suffix =
        contractType === 'PERPETUAL'
          ? 'perpetual'
          : contractType === 'CURRENT_QUARTER'
            ? 'current_quarter'
            : 'next_quarter';
      return `${pair.toLowerCase()}_${suffix}@continuousKline_${baseInterval}`;
    }
    return `${symbol.toLowerCase()}@kline_${baseInterval}`;
  }
}

export class BinanceSpotAdapter extends BaseBinanceAdapter {
  readonly marketType = 'spot' as const;
  readonly exchangeLabel = 'BINANCE-SPOT';
  readonly wsBaseUrl = 'wss://stream.binance.com:9443/ws';
  readonly maxRestLimit = 1000;
}

export class BinanceUsdmAdapter extends BaseBinanceAdapter {
  readonly marketType = 'usdm' as const;
  readonly exchangeLabel = 'BINANCE-USDM';
  readonly wsBaseUrl = 'wss://fstream.binance.com/ws';
  readonly maxRestLimit = 1500;
}

export class BinanceCoinmAdapter extends BaseBinanceAdapter {
  readonly marketType = 'coinm' as const;
  readonly exchangeLabel = 'BINANCE-COINM';
  readonly wsBaseUrl = 'wss://dstream.binance.com/ws';
  readonly maxRestLimit = 1500;
}
