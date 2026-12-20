import { Router, type Request, type Response } from 'express';
import {
  buildBinanceVisionArchiveUrl,
  extractZipBuffer,
  verifySha256Checksum,
  type ArchiveCadence,
  type ArchiveMarket,
} from './binanceArchive.js';
import { sharedRateLimiter, type RateLimitError } from './binanceRateLimiter.js';

const VALID_MARKETS = new Set<ArchiveMarket>(['spot', 'usdm', 'coinm']);
const VALID_INTERVALS = new Set([
  '1s',
  '1m',
  '3m',
  '5m',
  '15m',
  '30m',
  '1h',
  '2h',
  '4h',
  '6h',
  '8h',
  '12h',
  '1d',
  '3d',
  '1w',
  '1mo',
]);
const VALID_CONTRACT_TYPES = new Set(['PERPETUAL', 'CURRENT_QUARTER', 'NEXT_QUARTER']);
const SYMBOL_RE = /^[A-Z0-9_-]{3,28}$/;

const REST_HOSTS: Record<ArchiveMarket, string> = {
  spot: 'https://api.binance.com',
  usdm: 'https://fapi.binance.com',
  coinm: 'https://dapi.binance.com',
};

interface CachedItem<T> {
  ts: number;
  value: T;
}

class SimpleTtlCache<T> {
  private map = new Map<string, CachedItem<T>>();
  constructor(private maxItems = 120, private ttlMs = 180_000) {}

  get(key: string): T | null {
    const hit = this.map.get(key);
    if (!hit) return null;
    if (Date.now() - hit.ts > this.ttlMs) {
      this.map.delete(key);
      return null;
    }
    this.map.delete(key);
    this.map.set(key, hit);
    return hit.value;
  }

  set(key: string, value: T): void {
    if (this.map.has(key)) this.map.delete(key);
    else if (this.map.size >= this.maxItems) {
      const oldest = this.map.keys().next().value;
      if (oldest) this.map.delete(oldest);
    }
    this.map.set(key, { ts: Date.now(), value });
  }
}

const exchangeInfoCache = new SimpleTtlCache<unknown[]>(10, 300_000);
const tickersCache = new SimpleTtlCache<{ updatedAt: number; tickers: unknown[] }>(6, 5_000);
const archiveCsvCache = new SimpleTtlCache<{ csvText: string; checksumVerified: boolean }>(60, 600_000);
const historicalKlinesCache = new SimpleTtlCache<unknown[]>(150, 90_000);

function countDecimals(numStr: string | undefined): number {
  if (!numStr) return 2;
  const trimmed = numStr.replace(/0+$/, '');
  const dot = trimmed.indexOf('.');
  return dot === -1 ? 0 : Math.min(8, trimmed.length - dot - 1);
}

function parseMarket(raw: unknown): ArchiveMarket | null {
  const s = String(raw || '').toLowerCase();
  return VALID_MARKETS.has(s as ArchiveMarket) ? (s as ArchiveMarket) : null;
}

function sendProxyError(res: Response, err: unknown, fallbackStatus = 502): void {
  const rl = err as RateLimitError;
  const status = rl?.status || fallbackStatus;
  if (rl?.retryAfterMs) {
    res.setHeader('Retry-After', String(Math.ceil(rl.retryAfterMs / 1000)));
  }
  if (!res.headersSent) {
    res.status(status).json({
      error: err instanceof Error ? err.message : 'Binance upstream request failed',
      isIpBan: Boolean(rl?.isIpBan),
    });
  }
}

export function createBinanceRouter(): Router {
  const router = Router();

  // 1. Dynamic Exchange Metadata (Spot, USD-M, COIN-M)
  router.get('/exchangeInfo', async (req: Request, res: Response) => {
    const market = parseMarket(req.query.market);
    if (!market) {
      res.status(400).json({ error: 'Invalid market parameter (expected spot|usdm|coinm)' });
      return;
    }

    const cached = exchangeInfoCache.get(market);
    if (cached && req.query.refresh !== '1') {
      res.json({ market, symbols: cached, cached: true });
      return;
    }

    const path =
      market === 'spot'
        ? '/api/v3/exchangeInfo'
        : market === 'usdm'
          ? '/fapi/v1/exchangeInfo'
          : '/dapi/v1/exchangeInfo';

    const ctrl = new AbortController();
    req.on('close', () => ctrl.abort());

    try {
      const { response, note } = await sharedRateLimiter.fetchWithGovernance(
        market,
        `${REST_HOSTS[market]}${path}`,
        { timeoutMs: 14_000, signal: ctrl.signal }
      );
      if (note) res.setHeader('x-mevo-rate-limit-note', note);
      if (!response.ok) {
        res.status(response.status).json({ error: `Binance exchangeInfo HTTP ${response.status}` });
        return;
      }

      const raw = (await response.json()) as {
        symbols?: Array<{
          symbol: string;
          pair?: string;
          status?: string;
          contractStatus?: string;
          baseAsset: string;
          quoteAsset: string;
          marginAsset?: string;
          contractType?: string;
          pricePrecision?: number;
          quantityPrecision?: number;
          onboardDate?: number;
          filters?: Array<{ filterType?: string; tickSize?: string }>;
        }>;
      };

      const symbols = (raw.symbols || [])
        .filter((s) => (s.status || s.contractStatus) === 'TRADING')
        .map((s) => {
          const pf = s.filters?.find((f) => f.filterType === 'PRICE_FILTER');
          const tickSize = pf?.tickSize ? Number(pf.tickSize) : undefined;
          const inferredDec = pf?.tickSize ? countDecimals(pf.tickSize) : undefined;
          return {
            symbol: s.symbol,
            pair: s.pair || `${s.baseAsset}${s.quoteAsset}`,
            name:
              market === 'spot'
                ? `${s.baseAsset} / ${s.quoteAsset} Spot`
                : `${s.baseAsset} / ${s.quoteAsset} ${s.contractType || (market === 'usdm' ? 'USD-M' : 'COIN-M')}`,
            marketType: market,
            baseAsset: s.baseAsset,
            quoteAsset: s.quoteAsset,
            marginAsset: s.marginAsset,
            contractType: (s.contractType || (market === 'spot' ? 'SPOT' : 'PERPETUAL')) as string,
            status: s.status || s.contractStatus || 'TRADING',
            pricePrecision: s.pricePrecision ?? inferredDec ?? 2,
            quantityPrecision: s.quantityPrecision ?? 3,
            tickSize,
            exchange: market === 'spot' ? 'BINANCE-SPOT' : market === 'usdm' ? 'BINANCE-USDM' : 'BINANCE-COINM',
            onboardDate: s.onboardDate,
          };
        });

      exchangeInfoCache.set(market, symbols);
      res.json({ market, symbols, cached: false });
    } catch (err) {
      sendProxyError(res, err);
    }
  });

  // 2. REST Klines (Spot, USD-M, COIN-M)
  router.get('/klines', async (req: Request, res: Response) => {
    const market = parseMarket(req.query.market);
    const symbol = String(req.query.symbol || '').toUpperCase();
    const interval = String(req.query.interval || '');
    const limitRaw = Number(req.query.limit || 500);
    const startTime = req.query.startTime ? Number(req.query.startTime) : undefined;
    const endTime = req.query.endTime ? Number(req.query.endTime) : undefined;

    if (!market || !SYMBOL_RE.test(symbol) || !VALID_INTERVALS.has(interval)) {
      res.status(400).json({ error: 'Invalid market, symbol, or interval' });
      return;
    }
    if (market !== 'spot' && interval === '1s') {
      res.status(400).json({ error: '1s native klines are only supported on Binance Spot' });
      return;
    }

    const maxLim = market === 'spot' ? 1000 : 1500;
    const limit = Math.max(1, Math.min(maxLim, Math.floor(Number.isFinite(limitRaw) ? limitRaw : 500)));

    const path =
      market === 'spot' ? '/api/v3/klines' : market === 'usdm' ? '/fapi/v1/klines' : '/dapi/v1/klines';
    const qs = new URLSearchParams({ symbol, interval, limit: String(limit) });
    if (startTime != null && Number.isFinite(startTime)) qs.set('startTime', String(Math.floor(startTime)));
    if (endTime != null && Number.isFinite(endTime)) qs.set('endTime', String(Math.floor(endTime)));

    const cacheKey = `k:${market}:${qs.toString()}`;
    if (endTime != null && endTime < Date.now() - 120_000) {
      const hit = historicalKlinesCache.get(cacheKey);
      if (hit) {
        res.json({ market, symbol, interval, klines: hit, cached: true });
        return;
      }
    }

    const ctrl = new AbortController();
    req.on('close', () => ctrl.abort());

    try {
      const { response, note } = await sharedRateLimiter.fetchWithGovernance(
        market,
        `${REST_HOSTS[market]}${path}?${qs.toString()}`,
        { signal: ctrl.signal }
      );
      if (note) res.setHeader('x-mevo-rate-limit-note', note);
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        res.status(response.status).json({ error: `Binance REST ${response.status}: ${text.slice(0, 180)}` });
        return;
      }
      const klines = (await response.json()) as unknown[];
      if (endTime != null && endTime < Date.now() - 120_000 && klines.length) {
        historicalKlinesCache.set(cacheKey, klines);
      }
      res.json({ market, symbol, interval, klines, cached: false });
    } catch (err) {
      sendProxyError(res, err);
    }
  });

  // 3. Continuous Futures Klines (USD-M & COIN-M)
  router.get('/continuousKlines', async (req: Request, res: Response) => {
    const market = parseMarket(req.query.market);
    const pair = String(req.query.pair || '').toUpperCase();
    const contractType = String(req.query.contractType || '').toUpperCase();
    const interval = String(req.query.interval || '');
    const limitRaw = Number(req.query.limit || 500);
    const startTime = req.query.startTime ? Number(req.query.startTime) : undefined;
    const endTime = req.query.endTime ? Number(req.query.endTime) : undefined;

    if (
      (market !== 'usdm' && market !== 'coinm') ||
      !SYMBOL_RE.test(pair) ||
      !VALID_CONTRACT_TYPES.has(contractType) ||
      !VALID_INTERVALS.has(interval) ||
      interval === '1s'
    ) {
      res.status(400).json({ error: 'Invalid continuousKlines parameters' });
      return;
    }

    const limit = Math.max(1, Math.min(1500, Math.floor(Number.isFinite(limitRaw) ? limitRaw : 500)));
    const path = market === 'usdm' ? '/fapi/v1/continuousKlines' : '/dapi/v1/continuousKlines';
    const qs = new URLSearchParams({ pair, contractType, interval, limit: String(limit) });
    if (startTime != null && Number.isFinite(startTime)) qs.set('startTime', String(Math.floor(startTime)));
    if (endTime != null && Number.isFinite(endTime)) qs.set('endTime', String(Math.floor(endTime)));

    const ctrl = new AbortController();
    req.on('close', () => ctrl.abort());

    try {
      const { response, note } = await sharedRateLimiter.fetchWithGovernance(
        market,
        `${REST_HOSTS[market]}${path}?${qs.toString()}`,
        { signal: ctrl.signal }
      );
      if (note) res.setHeader('x-mevo-rate-limit-note', note);
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        res.status(response.status).json({ error: `Binance continuousKlines ${response.status}: ${text.slice(0, 180)}` });
        return;
      }
      const klines = (await response.json()) as unknown[];
      res.json({ market, pair, contractType, interval, klines });
    } catch (err) {
      sendProxyError(res, err);
    }
  });

  // 4. Bulk Historical ZIP/CSV Archive Proxy (data.binance.vision)
  router.get('/archive', async (req: Request, res: Response) => {
    const market = parseMarket(req.query.market);
    const cadence = String(req.query.cadence || '').toLowerCase() as ArchiveCadence;
    const symbol = String(req.query.symbol || '').toUpperCase();
    const interval = String(req.query.interval || '');
    const period = String(req.query.period || '');

    const validPeriod =
      (cadence === 'daily' && /^\d{4}-\d{2}-\d{2}$/.test(period)) ||
      (cadence === 'monthly' && /^\d{4}-\d{2}$/.test(period));

    if (!market || !SYMBOL_RE.test(symbol) || !VALID_INTERVALS.has(interval) || !validPeriod) {
      res.status(400).json({ error: 'Invalid Binance archive request parameters' });
      return;
    }

    const cacheKey = `arch:${market}:${cadence}:${symbol}:${interval}:${period}`;
    const hit = archiveCsvCache.get(cacheKey);
    if (hit) {
      res.json({ market, symbol, interval, period, ...hit, cached: true });
      return;
    }

    const zipUrl = buildBinanceVisionArchiveUrl({ market, cadence, symbol, interval, period });
    const ctrl = new AbortController();
    req.on('close', () => ctrl.abort());

    try {
      const { response } = await sharedRateLimiter.fetchWithGovernance('vision', zipUrl, {
        timeoutMs: 18_000,
        maxRetries: 2,
        signal: ctrl.signal,
      });

      if (response.status === 404) {
        res.status(404).json({ error: 'Archive file not found on data.binance.vision' });
        return;
      }
      if (!response.ok) {
        res.status(response.status).json({ error: `data.binance.vision HTTP ${response.status}` });
        return;
      }

      const zipBuf = Buffer.from(await response.arrayBuffer());

      // Optional SHA-256 checksum verification when .CHECKSUM exists
      let checksumVerified = false;
      try {
        const chkRes = await sharedRateLimiter.fetchWithGovernance('vision', `${zipUrl}.CHECKSUM`, {
          timeoutMs: 6_000,
          maxRetries: 1,
          signal: ctrl.signal,
        });
        if (chkRes.response.ok) {
          const chkText = await chkRes.response.text();
          if (!verifySha256Checksum(zipBuf, chkText)) {
            res.status(502).json({ error: 'Binance archive SHA-256 checksum verification failed' });
            return;
          }
          checksumVerified = true;
        }
      } catch {
        // Checksum file unavailable; CRC32 check inside extractZipBuffer still enforces integrity
      }

      const entries = extractZipBuffer(zipBuf);
      const csvEntry = entries.find((e) => e.filename.endsWith('.csv')) || entries[0];
      if (!csvEntry) {
        res.status(502).json({ error: 'ZIP archive contained no CSV data' });
        return;
      }

      const csvText = csvEntry.content.toString('utf8');
      archiveCsvCache.set(cacheKey, { csvText, checksumVerified });
      res.json({ market, symbol, interval, period, csvText, checksumVerified, cached: false });
    } catch (err) {
      sendProxyError(res, err);
    }
  });

  // 5. Live Order Book Depth Snapshot (Spot, USD-M, COIN-M)
  router.get('/depth', async (req: Request, res: Response) => {
    const market = parseMarket(req.query.market);
    const symbol = String(req.query.symbol || '').toUpperCase();
    const lim = Math.max(5, Math.min(50, Number(req.query.limit || 20)));
    if (!market || !SYMBOL_RE.test(symbol)) {
      res.status(400).json({ error: 'Invalid market or symbol for depth' });
      return;
    }

    const path =
      market === 'spot' ? '/api/v3/depth' : market === 'usdm' ? '/fapi/v1/depth' : '/dapi/v1/depth';
    const ctrl = new AbortController();
    req.on('close', () => ctrl.abort());

    try {
      const { response } = await sharedRateLimiter.fetchWithGovernance(
        market,
        `${REST_HOSTS[market]}${path}?symbol=${symbol}&limit=${lim}`,
        { timeoutMs: 8_000, maxRetries: 1, signal: ctrl.signal }
      );
      if (!response.ok) {
        res.status(response.status).json({ error: `Depth HTTP ${response.status}` });
        return;
      }
      const data = await response.json();
      res.json(data);
    } catch (err) {
      sendProxyError(res, err);
    }
  });

  // 6. Live Recent Trades Tape (Spot, USD-M, COIN-M)
  router.get('/trades', async (req: Request, res: Response) => {
    const market = parseMarket(req.query.market);
    const symbol = String(req.query.symbol || '').toUpperCase();
    const lim = Math.max(5, Math.min(50, Number(req.query.limit || 25)));
    if (!market || !SYMBOL_RE.test(symbol)) {
      res.status(400).json({ error: 'Invalid market or symbol for trades' });
      return;
    }

    const path =
      market === 'spot' ? '/api/v3/aggTrades' : market === 'usdm' ? '/fapi/v1/aggTrades' : '/dapi/v1/aggTrades';
    const ctrl = new AbortController();
    req.on('close', () => ctrl.abort());

    try {
      const { response } = await sharedRateLimiter.fetchWithGovernance(
        market,
        `${REST_HOSTS[market]}${path}?symbol=${symbol}&limit=${lim}`,
        { timeoutMs: 8_000, maxRetries: 1, signal: ctrl.signal }
      );
      if (!response.ok) {
        res.status(response.status).json({ error: `Trades HTTP ${response.status}` });
        return;
      }
      const trades = await response.json();
      res.json({ market, symbol, trades });
    } catch (err) {
      sendProxyError(res, err);
    }
  });

  // 7. Live 24h Tickers for ALL symbols (Spot, USD-M, COIN-M)
  router.get('/tickers', async (req: Request, res: Response) => {
    const market = parseMarket(req.query.market);
    if (!market) {
      res.status(400).json({ error: 'Invalid market parameter (expected spot|usdm|coinm)' });
      return;
    }

    const cached = tickersCache.get(market);
    if (cached && req.query.refresh !== '1') {
      res.json({ market, updatedAt: cached.updatedAt, tickers: cached.tickers, cached: true });
      return;
    }

    const endpoint =
      market === 'spot'
        ? '/api/v3/ticker/24hr'
        : market === 'usdm'
          ? '/fapi/v1/ticker/24hr'
          : '/dapi/v1/ticker/24hr';

    const ctrl = new AbortController();
    req.on('close', () => ctrl.abort());

    try {
      const { response, note } = await sharedRateLimiter.fetchWithGovernance(
        market,
        `${REST_HOSTS[market]}${endpoint}`,
        { timeoutMs: 12_000, maxRetries: 1, signal: ctrl.signal }
      );
      if (note) res.setHeader('x-mevo-rate-limit-note', note);
      if (!response.ok) {
        res.status(response.status).json({ error: `Binance ticker/24hr HTTP ${response.status}` });
        return;
      }

      const raw = (await response.json()) as Array<{
        symbol?: string;
        lastPrice?: string;
        priceChangePercent?: string;
        volume?: string;
        quoteVolume?: string;
        baseVolume?: string;
        count?: number;
      }>;

      const tickers = (Array.isArray(raw) ? raw : [])
        .map((t) => {
          const lastPrice = Number(t.lastPrice);
          const priceChangePercent = Number(t.priceChangePercent);
          const volume = Number(t.volume);
          if (!t.symbol || !Number.isFinite(lastPrice) || lastPrice <= 0) return null;
          const quoteVol = t.quoteVolume != null ? Number(t.quoteVolume) : null;
          const baseVol = t.baseVolume != null ? Number(t.baseVolume) : null;
          return {
            symbol: t.symbol,
            lastPrice,
            priceChangePercent: Number.isFinite(priceChangePercent) ? priceChangePercent : 0,
            volume: Number.isFinite(volume) ? volume : 0,
            quoteVolume: quoteVol != null && Number.isFinite(quoteVol) ? quoteVol : null,
            baseVolume: baseVol != null && Number.isFinite(baseVol) ? baseVol : null,
            count: typeof t.count === 'number' && Number.isFinite(t.count) ? t.count : null,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const updatedAt = Date.now();
      tickersCache.set(market, { updatedAt, tickers });
      res.json({ market, updatedAt, tickers, cached: false });
    } catch (err) {
      sendProxyError(res, err);
    }
  });

  return router;
}
