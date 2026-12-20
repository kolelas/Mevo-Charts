import type {
  AdapterMeta,
  Bar,
  ContinuousContractType,
  DataProvenanceKind,
  FeedMode,
  FootprintLevel,
  Instrument,
  MarketDataProviderCapabilities,
  MarketDataProviderId,
  MarketType,
  OrderBook,
  ProviderDescriptor,
  SeriesType,
  SymbolMetadata,
  TapeEntry,
  Ticker24h,
  Timeframe,
} from '../types/mevo';
import {
  BinanceCoinmAdapter,
  BinanceSpotAdapter,
  BinanceUsdmAdapter,
  mergeAndSortBars,
  parseBinanceCsvContent,
  type BinanceMarket,
  type IBinanceMarketAdapter,
} from './binanceAdapters';
import { applyLiveBarUpdate, BinanceWsStreamClient } from './binanceWs';
import { createDefaultProviderRegistry, type ProviderRegistry } from './providers';
import { getBaseSourceTimeframe, normalizeTimeframe, resampleBars, TF_MS } from './timeframes';

export { TF_MS };

// Seeded synthetic research fallback + initial default Binance symbol specs
export const SYNTHETIC_INSTRUMENTS: Instrument[] = [
  { symbol: 'SYNTH-BTC', name: 'Bitcoin (Synthetic Research)', assetClass: 'Crypto', exchange: 'SYNTH-SIM', base: 68420, dec: 2, vol: 0.011, marketType: 'synthetic' },
  { symbol: 'SYNTH-ETH', name: 'Ethereum (Synthetic Research)', assetClass: 'Crypto', exchange: 'SYNTH-SIM', base: 3520, dec: 2, vol: 0.014, marketType: 'synthetic' },
  { symbol: 'SYNTH-XAU', name: 'Gold Spot (Synthetic Research)', assetClass: 'Commodities', exchange: 'SYNTH-SIM', base: 2385.4, dec: 2, vol: 0.005, marketType: 'synthetic' },
  { symbol: 'SYNTH-EUR', name: 'EUR/USD (Synthetic Research)', assetClass: 'FX', exchange: 'SYNTH-SIM', base: 1.0842, dec: 4, vol: 0.0022, marketType: 'synthetic' },
  { symbol: 'SYNTH-ZAR', name: 'USD/ZAR (Synthetic Research)', assetClass: 'FX', exchange: 'SYNTH-SIM', base: 18.245, dec: 3, vol: 0.0045, marketType: 'synthetic' },
  { symbol: 'SYNTH-SPX', name: 'S&P 500 (Synthetic Research)', assetClass: 'Indices', exchange: 'SYNTH-SIM', base: 5412.5, dec: 1, vol: 0.0045, marketType: 'synthetic' },
];

export const DEFAULT_BINANCE_SYMBOLS: Record<BinanceMarket, SymbolMetadata[]> = {
  spot: [
    { symbol: 'BTCUSDT', pair: 'BTCUSDT', name: 'BTC / USDT Spot', marketType: 'spot', baseAsset: 'BTC', quoteAsset: 'USDT', contractType: 'SPOT', status: 'TRADING', pricePrecision: 2, quantityPrecision: 5, exchange: 'BINANCE-SPOT' },
    { symbol: 'ETHUSDT', pair: 'ETHUSDT', name: 'ETH / USDT Spot', marketType: 'spot', baseAsset: 'ETH', quoteAsset: 'USDT', contractType: 'SPOT', status: 'TRADING', pricePrecision: 2, quantityPrecision: 4, exchange: 'BINANCE-SPOT' },
    { symbol: 'SOLUSDT', pair: 'SOLUSDT', name: 'SOL / USDT Spot', marketType: 'spot', baseAsset: 'SOL', quoteAsset: 'USDT', contractType: 'SPOT', status: 'TRADING', pricePrecision: 2, quantityPrecision: 3, exchange: 'BINANCE-SPOT' },
    { symbol: 'BNBUSDT', pair: 'BNBUSDT', name: 'BNB / USDT Spot', marketType: 'spot', baseAsset: 'BNB', quoteAsset: 'USDT', contractType: 'SPOT', status: 'TRADING', pricePrecision: 2, quantityPrecision: 3, exchange: 'BINANCE-SPOT' },
    { symbol: 'XRPUSDT', pair: 'XRPUSDT', name: 'XRP / USDT Spot', marketType: 'spot', baseAsset: 'XRP', quoteAsset: 'USDT', contractType: 'SPOT', status: 'TRADING', pricePrecision: 4, quantityPrecision: 1, exchange: 'BINANCE-SPOT' },
    { symbol: 'BTCFDUSD', pair: 'BTCFDUSD', name: 'BTC / FDUSD Spot', marketType: 'spot', baseAsset: 'BTC', quoteAsset: 'FDUSD', contractType: 'SPOT', status: 'TRADING', pricePrecision: 2, quantityPrecision: 5, exchange: 'BINANCE-SPOT' },
  ],
  usdm: [
    { symbol: 'BTCUSDT', pair: 'BTCUSDT', name: 'BTC / USDT Perpetual USD-M', marketType: 'usdm', baseAsset: 'BTC', quoteAsset: 'USDT', marginAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING', pricePrecision: 1, quantityPrecision: 3, exchange: 'BINANCE-USDM' },
    { symbol: 'ETHUSDT', pair: 'ETHUSDT', name: 'ETH / USDT Perpetual USD-M', marketType: 'usdm', baseAsset: 'ETH', quoteAsset: 'USDT', marginAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING', pricePrecision: 2, quantityPrecision: 3, exchange: 'BINANCE-USDM' },
    { symbol: 'SOLUSDT', pair: 'SOLUSDT', name: 'SOL / USDT Perpetual USD-M', marketType: 'usdm', baseAsset: 'SOL', quoteAsset: 'USDT', marginAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING', pricePrecision: 3, quantityPrecision: 1, exchange: 'BINANCE-USDM' },
    { symbol: 'BNBUSDT', pair: 'BNBUSDT', name: 'BNB / USDT Perpetual USD-M', marketType: 'usdm', baseAsset: 'BNB', quoteAsset: 'USDT', marginAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING', pricePrecision: 2, quantityPrecision: 2, exchange: 'BINANCE-USDM' },
  ],
  coinm: [
    { symbol: 'BTCUSD_PERP', pair: 'BTCUSD', name: 'BTC / USD Perpetual COIN-M', marketType: 'coinm', baseAsset: 'BTC', quoteAsset: 'USD', marginAsset: 'BTC', contractType: 'PERPETUAL', status: 'TRADING', pricePrecision: 1, quantityPrecision: 0, exchange: 'BINANCE-COINM' },
    { symbol: 'ETHUSD_PERP', pair: 'ETHUSD', name: 'ETH / USD Perpetual COIN-M', marketType: 'coinm', baseAsset: 'ETH', quoteAsset: 'USD', marginAsset: 'ETH', contractType: 'PERPETUAL', status: 'TRADING', pricePrecision: 2, quantityPrecision: 0, exchange: 'BINANCE-COINM' },
    { symbol: 'SOLUSD_PERP', pair: 'SOLUSD', name: 'SOL / USD Perpetual COIN-M', marketType: 'coinm', baseAsset: 'SOL', quoteAsset: 'USD', marginAsset: 'SOL', contractType: 'PERPETUAL', status: 'TRADING', pricePrecision: 3, quantityPrecision: 0, exchange: 'BINANCE-COINM' },
  ],
};

// Dynamic compatibility list used by scanners / legacy dropdowns
export const INSTRUMENTS: Instrument[] = [
  ...DEFAULT_BINANCE_SYMBOLS.spot.map((s) => ({
    symbol: s.symbol,
    pair: s.pair,
    name: s.name,
    assetClass: 'Crypto' as const,
    exchange: s.exchange,
    base: s.symbol.startsWith('BTC') ? 95000 : s.symbol.startsWith('ETH') ? 3400 : 180,
    dec: s.pricePrecision,
    vol: 0.015,
    marketType: 'spot' as const,
    baseAsset: s.baseAsset,
    quoteAsset: s.quoteAsset,
    contractType: s.contractType,
    status: s.status,
  })),
  ...SYNTHETIC_INSTRUMENTS,
];

export function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

export function hashStr(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  }
  return Math.abs(h);
}

const precisionRegistry = new Map<string, number>();

export function registerSymbolPrecision(symbol: string, decimals: number): void {
  if (Number.isFinite(decimals)) {
    precisionRegistry.set(symbol.toUpperCase(), Math.max(0, Math.min(8, Math.floor(decimals))));
  }
}

export function inferDecimalsFromSymbol(sym: string): number {
  const upper = sym.toUpperCase();
  const cached = precisionRegistry.get(upper);
  if (cached != null) return cached;
  const known = INSTRUMENTS.find((x) => x.symbol === upper);
  if (known) return known.dec;
  if (/XRP|DOGE|ADA|TRX|EUR|GBP|AUD/.test(upper)) return 4;
  if (/SHIB|PEPE|BONK|FLOKI/.test(upper)) return 6;
  if (/ZAR|JPY/.test(upper)) return 3;
  return 2;
}

export function instOf(sym: string): Instrument {
  const upper = sym.toUpperCase();
  const hit = INSTRUMENTS.find((x) => x.symbol === upper);
  if (hit) return hit;
  return {
    symbol: upper,
    pair: upper,
    name: upper,
    assetClass: 'Crypto',
    exchange: 'BINANCE',
    base: 100,
    dec: inferDecimalsFromSymbol(upper),
    vol: 0.015,
  };
}

export function fmtPx(px: number | null | undefined, sym: string, overrideDec?: number): string {
  if (px == null || Number.isNaN(px)) return 'N/A';
  const dec = overrideDec ?? inferDecimalsFromSymbol(sym);
  return Number(px).toLocaleString('en-US', {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  });
}

export function feedModeToMarketType(mode: FeedMode): MarketType {
  if (mode === 'binance-spot') return 'spot';
  if (mode === 'binance-usdm') return 'usdm';
  if (mode === 'binance-coinm') return 'coinm';
  return 'synthetic';
}

export interface SeriesStoreEntry {
  baseBars: Bar[];
  displayBars: Bar[];
  baseInterval: Timeframe;
  layersLoaded: string[];
  loading: boolean;
  loadingMore: boolean;
  hasMoreHistory: boolean;
  error: string | null;
  rateLimitNote: string | null;
  wsConnected: boolean;
  wsNote: string | null;
  lastSyncMs: number | null;
}

export interface SeriesSubscriptionSpec {
  symbol: string;
  tf: Timeframe;
  marketType?: MarketType;
  seriesType?: SeriesType;
  contractType?: ContinuousContractType;
  pair?: string;
  includeArchive?: boolean;
}

export function seriesKeyOf(
  market: MarketType,
  symbol: string,
  tf: Timeframe,
  seriesType: SeriesType = 'kline',
  contractType?: ContinuousContractType,
  pair?: string
): string {
  if (seriesType === 'continuous' && (market === 'usdm' || market === 'coinm')) {
    return `${market}:continuous:${pair || symbol}:${contractType || 'PERPETUAL'}:${tf}`;
  }
  return `${market}:kline:${symbol}:${tf}`;
}

export class MarketDataAdapter {
  mode: FeedMode;
  customSeries: Record<string, Bar[]> = {};
  readonly spotAdapter = new BinanceSpotAdapter();
  readonly usdmAdapter = new BinanceUsdmAdapter();
  readonly coinmAdapter = new BinanceCoinmAdapter();
  readonly providerRegistry: ProviderRegistry;

  private symbolCatalog: Record<BinanceMarket, SymbolMetadata[]> = {
    spot: DEFAULT_BINANCE_SYMBOLS.spot.slice(),
    usdm: DEFAULT_BINANCE_SYMBOLS.usdm.slice(),
    coinm: DEFAULT_BINANCE_SYMBOLS.coinm.slice(),
  };
  private seriesStore = new Map<string, SeriesStoreEntry>();
  private wsClients = new Map<string, BinanceWsStreamClient>();
  private requiredSubscriptionKeys = new Set<string>();
  private inflightSeriesLoads = new Map<string, Promise<SeriesStoreEntry | null>>();
  private orderBooks = new Map<string, OrderBook>();
  private tapes = new Map<string, TapeEntry[]>();
  private tickerMaps: Record<BinanceMarket, Map<string, Ticker24h>> = {
    spot: new Map(),
    usdm: new Map(),
    coinm: new Map(),
  };
  private tickersUpdatedAt: Record<BinanceMarket, number | null> = {
    spot: null,
    usdm: null,
    coinm: null,
  };
  private onUpdateListeners = new Set<() => void>();

  constructor(mode: FeedMode = 'binance-spot') {
    this.mode = mode;
    for (const list of Object.values(DEFAULT_BINANCE_SYMBOLS)) {
      list.forEach((s) => registerSymbolPrecision(s.symbol, s.pricePrecision));
    }
    this.providerRegistry = createDefaultProviderRegistry({
      spotAdapter: this.spotAdapter,
      usdmAdapter: this.usdmAdapter,
      coinmAdapter: this.coinmAdapter,
      getCustomSeries: (symbol) => this.customSeries[symbol],
      listSyntheticSymbols: () => this.getSymbolCatalog('synthetic'),
      generateSyntheticBars: (symbol, tf, count) => this.generateSyntheticBars(symbol, tf, count),
    });
  }

  getProviderCapabilities(idOrMarket: MarketDataProviderId | MarketType): MarketDataProviderCapabilities | null {
    return this.providerRegistry.getCapabilities(idOrMarket);
  }

  getProviderDescriptors(): ProviderDescriptor[] {
    return this.providerRegistry.list();
  }

  resolveProvenance(bars: Bar[], fallback: DataProvenanceKind = 'unavailable'): DataProvenanceKind {
    return this.providerRegistry.resolveProvenance(bars, fallback);
  }

  subscribeUpdates(fn: () => void): () => void {
    this.onUpdateListeners.add(fn);
    return () => {
      this.onUpdateListeners.delete(fn);
    };
  }

  private emitUpdate(): void {
    this.onUpdateListeners.forEach((fn) => fn());
  }

  getBinanceAdapter(market: BinanceMarket): IBinanceMarketAdapter {
    if (market === 'usdm') return this.usdmAdapter;
    if (market === 'coinm') return this.coinmAdapter;
    return this.spotAdapter;
  }

  async loadSymbolCatalog(market: BinanceMarket, force = false): Promise<SymbolMetadata[]> {
    try {
      const list = await this.getBinanceAdapter(market).getExchangeInfo(force);
      if (list.length) {
        this.symbolCatalog[market] = list;
        list.forEach((s) => registerSymbolPrecision(s.symbol, s.pricePrecision));
        this.emitUpdate();
      }
      return this.symbolCatalog[market];
    } catch {
      return this.symbolCatalog[market];
    }
  }

  async loadTickers24h(market: BinanceMarket, force = false): Promise<number> {
    if (this.mode === 'disconnected' || this.mode === 'synthetic') return 0;
    try {
      const { updatedAt, tickers } = await this.getBinanceAdapter(market).fetchTickers24h(force);
      if (tickers.length) {
        const nextMap = new Map<string, Ticker24h>();
        for (const t of tickers) nextMap.set(t.symbol, t);
        this.tickerMaps[market] = nextMap;
        this.tickersUpdatedAt[market] = updatedAt;
        this.emitUpdate();
      }
      return tickers.length;
    } catch {
      return this.tickerMaps[market].size;
    }
  }

  getTicker24h(market: MarketType, symbol: string): Ticker24h | null {
    if (market === 'spot' || market === 'usdm' || market === 'coinm') {
      return this.tickerMaps[market].get(symbol.toUpperCase()) || null;
    }
    return null;
  }

  getTickersUpdatedAt(market: MarketType): number | null {
    if (market === 'spot' || market === 'usdm' || market === 'coinm') {
      return this.tickersUpdatedAt[market];
    }
    return null;
  }

  getSymbolCatalog(market: MarketType): SymbolMetadata[] {
    if (market === 'spot' || market === 'usdm' || market === 'coinm') {
      return this.symbolCatalog[market];
    }
    return SYNTHETIC_INSTRUMENTS.map((s) => ({
      symbol: s.symbol,
      pair: s.symbol,
      name: s.name,
      marketType: 'synthetic',
      baseAsset: s.symbol,
      quoteAsset: 'SIM',
      contractType: 'SYNTHETIC',
      status: 'SYNTHETIC_DEMO',
      pricePrecision: s.dec,
      quantityPrecision: 2,
      exchange: s.exchange,
    }));
  }

  resolveSymbolMeta(symbol: string, market?: MarketType): SymbolMetadata | undefined {
    const upper = symbol.toUpperCase();
    if (market && (market === 'spot' || market === 'usdm' || market === 'coinm')) {
      return this.symbolCatalog[market].find((x) => x.symbol === upper || x.pair === upper);
    }
    for (const m of ['spot', 'usdm', 'coinm'] as BinanceMarket[]) {
      const hit = this.symbolCatalog[m].find((x) => x.symbol === upper || x.pair === upper);
      if (hit) return hit;
    }
    return undefined;
  }

  getSeriesState(key: string): SeriesStoreEntry | undefined {
    return this.seriesStore.get(key);
  }

  getEffectiveMarket(chartMarket?: MarketType): MarketType {
    if (this.mode === 'disconnected') return chartMarket || 'spot';
    if (this.mode === 'synthetic') return 'synthetic';
    return chartMarket && chartMarket !== 'synthetic' ? chartMarket : feedModeToMarketType(this.mode);
  }

  getMeta(
    sym: string,
    tf: Timeframe = '1h',
    chartMarket?: MarketType,
    seriesType: SeriesType = 'kline',
    contractType?: ContinuousContractType,
    pair?: string
  ): AdapterMeta {
    const isCustom = Boolean(this.customSeries[sym]);
    if (isCustom) {
      return {
        provider: 'Local CSV/JSON Import',
        exchange: 'USER-FILE',
        status: 'STATIC FILE',
        hasL2: false,
        hasFootprint: false,
        resolution: 'Imported OHLCV (No L2/Tape)',
        timestamp: new Date().toISOString(),
        marketType: 'csv',
        dataPrecision: this.customSeries[sym]?.[0]?.timestampUnit || 'ms',
        volumeUnit: 'Imported File Volume',
        layersLoaded: ['local-csv'],
        wsConnected: false,
      };
    }

    if (this.mode === 'disconnected') {
      return {
        provider: 'None (Disconnected)',
        exchange: 'N/A',
        status: 'OFFLINE',
        hasL2: false,
        hasFootprint: false,
        resolution: 'N/A',
        timestamp: null,
        wsConnected: false,
      };
    }

    const effMarket = this.getEffectiveMarket(chartMarket);
    if (effMarket === 'synthetic') {
      const inst = instOf(sym);
      return {
        provider: 'MEVO Synthetic Research Adapter (DEMO ONLY)',
        exchange: inst.exchange,
        status: 'SYNTHETIC DEMO · NON-LIVE',
        hasL2: true,
        hasFootprint: true,
        resolution: 'Generated OHLCV + Sim L2',
        timestamp: new Date().toISOString(),
        marketType: 'synthetic',
        dataPrecision: 'ms',
        volumeUnit: 'Synthetic Units',
        layersLoaded: ['synthetic-prng'],
        wsConnected: false,
      };
    }

    const binanceMkt = effMarket as BinanceMarket;
    const key = seriesKeyOf(binanceMkt, sym, tf, seriesType, contractType, pair);
    const st = this.seriesStore.get(key);
    const book = this.orderBooks.get(`${binanceMkt}:${sym}`);
    const providerMap: Record<BinanceMarket, string> = {
      spot: 'Binance Spot Public Market Data',
      usdm: 'Binance USDⓈ-M Futures Public Data',
      coinm: 'Binance COIN-M Futures Public Data',
    };
    const exchangeMap: Record<BinanceMarket, string> = {
      spot: 'BINANCE-SPOT',
      usdm: 'BINANCE-USDM',
      coinm: 'BINANCE-COINM',
    };
    const volUnit = binanceMkt === 'coinm' ? 'Contracts (Base Asset vol separate)' : 'Base Asset (Quote vol separate)';
    const precision = st?.displayBars.some((b) => b.timestampUnit === 'us') ? 'us+ms' : 'ms';

    return {
      provider: providerMap[binanceMkt],
      exchange: exchangeMap[binanceMkt],
      status: st?.error
        ? `ERROR · ${st.error}`
        : st?.loading
          ? 'SYNCING…'
          : st?.wsConnected
            ? 'LIVE · BINANCE WS'
            : st?.displayBars.length
              ? 'REST ARCHIVE · POLLING'
              : 'CONNECTING…',
      hasL2: Boolean(book),
      hasFootprint: false, // Honest provenance: footprint clusters require tick L2+aggTrade capture
      resolution: `${seriesType === 'continuous' ? `Continuous (${contractType})` : 'Kline'} · ${volUnit}`,
      timestamp: st?.lastSyncMs ? new Date(st.lastSyncMs).toISOString() : null,
      marketType: binanceMkt,
      seriesType,
      contractType,
      wsConnected: Boolean(st?.wsConnected),
      dataPrecision: precision,
      volumeUnit: volUnit,
      layersLoaded: st?.layersLoaded || [],
      rateLimitNote: st?.rateLimitNote || null,
      historyComplete: st ? !st.hasMoreHistory : false,
    };
  }

  /**
   * Synchronous accessor used by Canvas renderer & charts.
   * For Binance modes, returns cached merged bars (archive + REST + live WS).
   * Never returns synthetic bars when in Binance or Disconnected modes!
   */
  getBars(
    symbol: string,
    tfRaw: Timeframe | string,
    count = 500,
    marketHint?: MarketType,
    seriesType: SeriesType = 'kline',
    contractType?: ContinuousContractType,
    pair?: string
  ): Bar[] {
    const tf = normalizeTimeframe(tfRaw);
    const custom = this.customSeries[symbol];
    if (custom && custom.length) {
      return custom.slice();
    }
    if (this.mode === 'disconnected') return [];

    const effMarket = this.getEffectiveMarket(marketHint);
    if (effMarket === 'synthetic') {
      return this.generateSyntheticBars(symbol, tf, count);
    }

    const key = seriesKeyOf(effMarket, symbol, tf, seriesType, contractType, pair);
    const entry = this.seriesStore.get(key);
    return entry ? entry.displayBars : [];
  }

  async ensureSeriesLoaded(params: {
    symbol: string;
    tf: Timeframe;
    marketType?: MarketType;
    seriesType?: SeriesType;
    contractType?: ContinuousContractType;
    pair?: string;
    includeArchive?: boolean;
  }): Promise<SeriesStoreEntry | null> {
    const market = this.getEffectiveMarket(params.marketType);
    if (this.mode === 'disconnected' || market === 'synthetic' || market === 'csv') return null;
    if (this.customSeries[params.symbol]) return null;

    const bMarket = market as BinanceMarket;
    const tf = normalizeTimeframe(params.tf);
    const key = seriesKeyOf(bMarket, params.symbol, tf, params.seriesType, params.contractType, params.pair);

    const entry = this.seriesStore.get(key);
    if (entry && !entry.loading && entry.displayBars.length > 0 && entry.lastSyncMs && Date.now() - entry.lastSyncMs < 20_000) {
      return entry;
    }

    const existingLoad = this.inflightSeriesLoads.get(key);
    if (existingLoad) {
      return existingLoad;
    }

    const baseEntry: SeriesStoreEntry = entry || {
      baseBars: [],
      displayBars: [],
      baseInterval: getBaseSourceTimeframe(tf, bMarket),
      layersLoaded: [],
      loading: true,
      loadingMore: false,
      hasMoreHistory: true,
      error: null,
      rateLimitNote: null,
      wsConnected: false,
      wsNote: null,
      lastSyncMs: null,
    };
    baseEntry.loading = true;
    baseEntry.error = null;
    this.seriesStore.set(key, baseEntry);
    this.emitUpdate();

    const loadPromise = (async (): Promise<SeriesStoreEntry | null> => {
      try {
        const adapter = this.getBinanceAdapter(bMarket);
        // Warm exchange metadata cleanly
        void this.loadSymbolCatalog(bMarket, false);

        const res = await adapter.loadBars({
          symbol: params.symbol,
          pair: params.pair,
          interval: tf,
          seriesType: params.seriesType,
          contractType: params.contractType,
          limit: 1000,
          includeArchive: params.includeArchive ?? true,
        });

        const latestBeforeSave = this.seriesStore.get(key) || baseEntry;
        const mergedBase = mergeAndSortBars(latestBeforeSave.baseBars, res.baseBars);
        const displayBars =
          tf === res.baseInterval ? mergedBase : resampleBars(mergedBase, tf, res.baseInterval, Date.now());

        const updated: SeriesStoreEntry = {
          ...latestBeforeSave,
          baseBars: mergedBase,
          displayBars,
          baseInterval: res.baseInterval,
          layersLoaded: Array.from(new Set([...latestBeforeSave.layersLoaded, ...res.layersUsed])),
          loading: false,
          hasMoreHistory: res.hasMoreHistory,
          rateLimitNote: res.rateLimitNote,
          error: null,
          lastSyncMs: Date.now(),
        };
        this.seriesStore.set(key, updated);

        // Authoritative subscription rule: async historical completion NEVER independently starts
        // or restarts a WebSocket unless `key` is still permitted by `reconcileSubscriptions()`.
        if (this.isSubscriptionRequired(key)) {
          this.ensureWsSubscribed(bMarket, params.symbol, tf, params.seriesType, params.contractType, params.pair);
          void this.refreshMicrostructure(bMarket, params.symbol);
        }
        this.emitUpdate();
        return updated;
      } catch (err) {
        const latestOnErr = this.seriesStore.get(key) || baseEntry;
        const failed: SeriesStoreEntry = {
          ...latestOnErr,
          loading: false,
          error: err instanceof Error ? err.message : 'Failed to load Binance market data',
        };
        this.seriesStore.set(key, failed);
        this.emitUpdate();
        return failed;
      } finally {
        this.inflightSeriesLoads.delete(key);
      }
    })();

    this.inflightSeriesLoads.set(key, loadPromise);
    return loadPromise;
  }

  /**
   * Loads older bars before `beforeTimestamp` using Vision bulk archives + REST pagination.
   * Returns exact number of newly prepended display bars so UI can shift viewport offset seamlessly.
   */
  async loadMoreHistory(params: {
    symbol: string;
    tf: Timeframe;
    beforeTimestamp: number;
    marketType?: MarketType;
    seriesType?: SeriesType;
    contractType?: ContinuousContractType;
    pair?: string;
  }): Promise<{ addedDisplayBars: number; hasMoreHistory: boolean }> {
    const market = this.getEffectiveMarket(params.marketType);
    if (this.mode === 'disconnected' || market === 'synthetic' || market === 'csv') {
      return { addedDisplayBars: 0, hasMoreHistory: false };
    }
    const bMarket = market as BinanceMarket;
    const tf = normalizeTimeframe(params.tf);
    const key = seriesKeyOf(bMarket, params.symbol, tf, params.seriesType, params.contractType, params.pair);
    const entry = this.seriesStore.get(key);
    if (!entry || entry.loadingMore || !entry.hasMoreHistory || !entry.baseBars.length) {
      return { addedDisplayBars: 0, hasMoreHistory: entry?.hasMoreHistory ?? false };
    }

    entry.loadingMore = true;
    this.emitUpdate();

    try {
      const prevLen = entry.displayBars.length;
      const adapter = this.getBinanceAdapter(bMarket);
      const res = await adapter.loadMoreHistory(entry.baseBars, {
        symbol: params.symbol,
        pair: params.pair,
        interval: tf,
        seriesType: params.seriesType,
        contractType: params.contractType,
        limit: 750,
        beforeTimestamp: params.beforeTimestamp,
      });

      const mergedBase = mergeAndSortBars(entry.baseBars, res.baseBars);
      const displayBars =
        tf === res.baseInterval ? mergedBase : resampleBars(mergedBase, tf, res.baseInterval, Date.now());
      const addedDisplayBars = Math.max(0, displayBars.length - prevLen);

      this.seriesStore.set(key, {
        ...entry,
        baseBars: mergedBase,
        displayBars,
        layersLoaded: Array.from(new Set([...entry.layersLoaded, ...res.layersUsed])),
        loadingMore: false,
        hasMoreHistory: res.hasMoreHistory && addedDisplayBars > 0,
        rateLimitNote: res.rateLimitNote,
        lastSyncMs: Date.now(),
      });
      this.emitUpdate();
      return { addedDisplayBars, hasMoreHistory: res.hasMoreHistory && addedDisplayBars > 0 };
    } catch (err) {
      entry.loadingMore = false;
      entry.rateLimitNote = err instanceof Error ? err.message : 'History backfill failed';
      this.emitUpdate();
      return { addedDisplayBars: 0, hasMoreHistory: false };
    }
  }

  private isSubscriptionRequired(key: string): boolean {
    return (
      this.mode !== 'disconnected' &&
      this.mode !== 'synthetic' &&
      this.requiredSubscriptionKeys.has(key)
    );
  }

  private ensureWsSubscribed(
    market: BinanceMarket,
    symbol: string,
    tf: Timeframe,
    seriesType: SeriesType = 'kline',
    contractType?: ContinuousContractType,
    pair?: string
  ): void {
    const key = seriesKeyOf(market, symbol, tf, seriesType, contractType, pair);
    if (!this.isSubscriptionRequired(key)) return;
    if (this.wsClients.has(key)) return;

    const adapter = this.getBinanceAdapter(market);
    const stream = adapter.buildWsStreamName(symbol, tf, seriesType, pair, contractType);
    const url = `${adapter.wsBaseUrl}/${stream}`;

    const client = new BinanceWsStreamClient(url, market, seriesType, contractType, {
      onBar: (liveBar) => {
        if (this.wsClients.get(key) !== client) return;
        const cur = this.seriesStore.get(key);
        if (!cur) return;
        const next = applyLiveBarUpdate(cur.baseBars, liveBar, tf, market);
        this.seriesStore.set(key, {
          ...cur,
          baseBars: next.baseBars,
          displayBars: next.displayBars,
          layersLoaded: cur.layersLoaded.includes('ws-live')
            ? cur.layersLoaded
            : [...cur.layersLoaded, 'ws-live'],
          lastSyncMs: Date.now(),
        });
        this.emitUpdate();
      },
      onStatusChange: (connected, note) => {
        if (this.wsClients.get(key) !== client && connected) return;
        const cur = this.seriesStore.get(key);
        if (!cur) return;
        this.seriesStore.set(key, {
          ...cur,
          wsConnected: connected,
          wsNote: note || null,
        });
        this.emitUpdate();
      },
      onReconnectNeedGapFill: () => {
        if (!this.isSubscriptionRequired(key) || this.wsClients.get(key) !== client) return;
        const cur = this.seriesStore.get(key);
        if (!cur) return;
        // Reconcile gap cleanly via REST after WebSocket drop
        void adapter
          .loadBars({
            symbol,
            pair,
            interval: tf,
            seriesType,
            contractType,
            limit: 120,
            includeArchive: false,
          })
          .then((res) => {
            if (!this.isSubscriptionRequired(key) || this.wsClients.get(key) !== client) return;
            const latest = this.seriesStore.get(key);
            if (!latest) return;
            const merged = mergeAndSortBars(latest.baseBars, res.baseBars);
            const display =
              tf === res.baseInterval ? merged : resampleBars(merged, tf, res.baseInterval, Date.now());
            this.seriesStore.set(key, {
              ...latest,
              baseBars: merged,
              displayBars: display,
              lastSyncMs: Date.now(),
            });
            this.emitUpdate();
          })
          .catch(() => {
            // Leave existing state intact if gap fill fails transiently
          });
      },
    });

    this.wsClients.set(key, client);
    client.start();
  }

  async refreshMicrostructure(market: BinanceMarket, symbol: string): Promise<void> {
    if (this.mode === 'disconnected' || this.mode === 'synthetic') return;
    const adapter = this.getBinanceAdapter(market);
    const cacheKey = `${market}:${symbol}`;
    const [book, tape] = await Promise.all([
      adapter.fetchOrderBook(symbol, 20),
      adapter.fetchRecentTrades(symbol, 25),
    ]);
    if (book) this.orderBooks.set(cacheKey, book);
    if (tape) this.tapes.set(cacheKey, tape);
    if (book || tape) this.emitUpdate();
  }

  getActiveSubscriptionKeys(): string[] {
    return Array.from(this.wsClients.keys());
  }

  getRequiredSubscriptionKeys(): string[] {
    return Array.from(this.requiredSubscriptionKeys);
  }

  /**
   * Reconciles active WebSocket stream subscriptions with the exact set of currently visible charts.
   * Acts as the single authoritative owner of `requiredSubscriptionKeys`:
   * stops and removes obsolete streams, retains matching streams without reconnecting,
   * and deduplicates identical subscription keys.
   */
  reconcileSubscriptions(required: SeriesSubscriptionSpec[]): {
    activeKeys: string[];
    stoppedKeys: string[];
    startedKeys: string[];
  } {
    if (this.mode === 'disconnected' || this.mode === 'synthetic') {
      const stoppedKeys = Array.from(this.wsClients.keys());
      this.stopAllStreams();
      return { activeKeys: [], stoppedKeys, startedKeys: [] };
    }

    const desired = new Map<string, { bMarket: BinanceMarket; spec: SeriesSubscriptionSpec; tf: Timeframe }>();
    for (const spec of required) {
      const effMarket = this.getEffectiveMarket(spec.marketType);
      if (effMarket === 'synthetic' || effMarket === 'csv') continue;
      if (this.customSeries[spec.symbol]) continue;
      const bMarket = effMarket as BinanceMarket;
      const tf = normalizeTimeframe(spec.tf);
      const key = seriesKeyOf(bMarket, spec.symbol, tf, spec.seriesType, spec.contractType, spec.pair);
      if (!desired.has(key)) {
        desired.set(key, { bMarket, spec, tf });
      }
    }

    this.requiredSubscriptionKeys = new Set(desired.keys());

    const stoppedKeys: string[] = [];
    for (const [key, client] of Array.from(this.wsClients.entries())) {
      if (!this.requiredSubscriptionKeys.has(key)) {
        client.stop();
        this.wsClients.delete(key);
        stoppedKeys.push(key);
      }
    }

    const startedKeys: string[] = [];
    for (const [key, entry] of desired.entries()) {
      if (!this.wsClients.has(key)) {
        // Ensure store entry exists so incoming ticks are retained safely
        if (!this.seriesStore.has(key)) {
          this.seriesStore.set(key, {
            baseBars: [],
            displayBars: [],
            baseInterval: getBaseSourceTimeframe(entry.tf, entry.bMarket),
            layersLoaded: [],
            loading: false,
            loadingMore: false,
            hasMoreHistory: true,
            error: null,
            rateLimitNote: null,
            wsConnected: false,
            wsNote: null,
            lastSyncMs: null,
          });
        }
        this.ensureWsSubscribed(
          entry.bMarket,
          entry.spec.symbol,
          entry.tf,
          entry.spec.seriesType,
          entry.spec.contractType,
          entry.spec.pair
        );
        startedKeys.push(key);
      }
    }

    return {
      activeKeys: Array.from(this.wsClients.keys()),
      stoppedKeys,
      startedKeys,
    };
  }

  stopAllStreams(): void {
    this.requiredSubscriptionKeys.clear();
    this.wsClients.forEach((c) => c.stop());
    this.wsClients.clear();
  }

  /**
   * Upgraded CSV / JSON importer supporting both:
   * - Standard 6-column OHLCV CSV/JSON
   * - Binance 12-column headered or headerless Spot (13-digit ms & 16-digit us), USD-M, and COIN-M archives
   */
  importCsvOrJson(
    rawText: string,
    targetSymbol: string,
    marketHint: BinanceMarket = 'spot'
  ): Bar[] {
    const trimmed = rawText.trim();
    if (!trimmed) throw new Error('File is empty');

    if (trimmed.startsWith('[')) {
      const parsed = JSON.parse(trimmed) as Array<Record<string, unknown> | Array<string | number>>;
      if (Array.isArray(parsed) && Array.isArray(parsed[0])) {
        // Raw Binance array-of-arrays JSON
        const rows = (parsed as Array<Array<string | number>>)
          .map((r) => {
            const firstLine = r.join(',');
            return parseBinanceCsvContent(firstLine, marketHint, 'csv')[0];
          })
          .filter((x): x is Bar => Boolean(x));
        if (!rows.length) throw new Error('No valid Binance kline tuples found');
        this.customSeries[targetSymbol] = mergeAndSortBars([], rows);
        return this.customSeries[targetSymbol];
      }

      const objs: Bar[] = [];
      for (const x of parsed as Array<Record<string, unknown>>) {
        const t = Number(x.t ?? x.openTime ?? Date.parse(String(x.date || x.time || '')));
        const o = Number(x.o ?? x.open);
        const h = Number(x.h ?? x.high);
        const l = Number(x.l ?? x.low);
        const c = Number(x.c ?? x.close);
        const vRaw = x.v ?? x.volume;
        const v = vRaw != null && String(vRaw).trim() !== '' ? Number(vRaw) : 0;
        if (!Number.isFinite(t) || ![o, h, l, c].every(Number.isFinite) || !Number.isFinite(v)) continue;
        const normT = t > 1e14 ? Math.floor(t / 1000) : t;
        const rawTakerBuy = x.buyVol ?? x.takerBuyBaseVolume;
        const takerBuyNum =
          rawTakerBuy != null && String(rawTakerBuy).trim() !== '' ? Number(rawTakerBuy) : NaN;
        const tol = Math.max(1e-9, Math.abs(v) * 1e-6);
        const invalidRelation =
          v < 0 ||
          (Number.isFinite(takerBuyNum) && (takerBuyNum < 0 || takerBuyNum > v + tol));
        const hasVerifiedTakerDelta =
          !invalidRelation && Number.isFinite(takerBuyNum) && takerBuyNum >= 0 && v >= 0;
        const buyVol = hasVerifiedTakerDelta ? Math.min(v, takerBuyNum) : 0;
        const sellVol = hasVerifiedTakerDelta ? Math.max(0, v - buyVol) : 0;
        const delta = hasVerifiedTakerDelta ? buyVol - sellVol : 0;

        objs.push({
          t: normT,
          openTime: normT,
          o,
          h,
          l,
          c,
          v,
          buyVol,
          sellVol,
          delta,
          takerBuyBaseVolume: hasVerifiedTakerDelta ? buyVol : null,
          volumeClass: 'IMPORTED_FILE',
          hasVerifiedTakerDelta,
          deltaProvenance: invalidRelation
            ? 'INVALID_VOLUME_RELATION'
            : hasVerifiedTakerDelta
              ? 'IMPORTED_TAKER_BASE'
              : 'UNAVAILABLE',
          ...(invalidRelation
            ? { volumeValidationError: `Invalid imported taker buy volume (${takerBuyNum}) vs volume (${v})` }
            : {}),
          marketType: 'csv',
          sourceLayer: 'csv',
          isClosed: true,
        });
      }

      if (!objs.length) throw new Error('No valid OHLC JSON objects found');
      this.customSeries[targetSymbol] = mergeAndSortBars([], objs);
      return this.customSeries[targetSymbol];
    }

    // Check first non-empty line column count for Binance 11/12-column format vs 6-column OHLCV
    const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (!lines.length) throw new Error('No CSV rows');
    const firstCols = lines[0].split(',').map((s) => s.trim());

    if (firstCols.length >= 11) {
      const binanceParsed = parseBinanceCsvContent(trimmed, marketHint, 'csv');
      if (!binanceParsed.length) throw new Error('Invalid 12-column Binance CSV rows');
      this.customSeries[targetSymbol] = binanceParsed;
      return binanceParsed;
    }

    // Standard 5-6 column OHLC(V) CSV (headered or headerless)
    const startIdx = /^-?\d/.test(firstCols[0]) ? 0 : 1;
    const rows: Bar[] = [];
    for (let i = startIdx; i < lines.length; i++) {
      const p = lines[i].split(',').map((s) => s.trim());
      if (p.length < 5) continue;
      const numT = Number(p[0]);
      const parsedT = Number.isFinite(numT)
        ? p[0].length >= 15 || numT >= 1e14
          ? Math.floor(numT / 1000)
          : numT
        : Date.parse(p[0]);
      const o = Number(p[1]);
      const h = Number(p[2]);
      const l = Number(p[3]);
      const c = Number(p[4]);
      const v = Number(p[5] || 0);
      if (!Number.isFinite(parsedT) || ![o, h, l, c].every(Number.isFinite)) continue;
      rows.push({
        t: parsedT,
        openTime: parsedT,
        o,
        h,
        l,
        c,
        v: Number.isFinite(v) ? v : 0,
        buyVol: 0,
        sellVol: 0,
        delta: 0,
        takerBuyBaseVolume: null,
        volumeClass: 'IMPORTED_FILE',
        hasVerifiedTakerDelta: false,
        deltaProvenance: 'UNAVAILABLE',
        marketType: 'csv',
        sourceLayer: 'csv',
        isClosed: true,
      });
    }
    if (!rows.length) throw new Error('No valid OHLC rows found in CSV');
    this.customSeries[targetSymbol] = mergeAndSortBars([], rows);
    return this.customSeries[targetSymbol];
  }

  private generateSyntheticBars(symbol: string, tf: Timeframe, count = 300): Bar[] {
    const inst = instOf(symbol);
    const rng = seededRandom(hashStr(`${symbol}|${tf}`));
    const stepMs = TF_MS[tf] || 3_600_000;
    const tfScale = Math.sqrt(stepMs / 3_600_000);
    const now = Math.floor(Date.now() / stepMs) * stepMs;
    let price = inst.base * (0.94 + rng() * 0.08);
    const bars: Bar[] = [];
    let trend = (rng() - 0.48) * 0.0025;

    for (let i = count; i >= 0; i--) {
      if (i % 28 === 0) trend = (rng() - 0.48) * 0.004 * tfScale;
      const t = now - i * stepMs;
      const o = price;
      const drift = trend + (rng() - 0.495) * inst.vol * tfScale;
      const c = Math.max(inst.base * 0.3, o * (1 + drift));
      const wickUp = Math.abs((rng() - 0.2) * inst.vol * tfScale * 0.65);
      const wickDn = Math.abs((rng() - 0.2) * inst.vol * tfScale * 0.65);
      const h = Math.max(o, c) * (1 + wickUp);
      const l = Math.min(o, c) * (1 - wickDn);
      const vol = Math.round((800 + rng() * 4200) * (1 + Math.abs(drift) * 45));
      const deltaRatio = (c - o) / (h - l || 1);
      const buyVol = Math.round(vol * (0.5 + deltaRatio * 0.32));
      const sellVol = Math.max(0, vol - buyVol);
      bars.push({
        t,
        openTime: t,
        closeTime: t + stepMs - 1,
        rawOpenTime: String(t),
        timestampUnit: 'ms',
        o,
        h,
        l,
        c,
        v: vol,
        buyVol,
        sellVol,
        delta: buyVol - sellVol,
        volumeClass: 'SYNTHETIC_DEMO',
        hasVerifiedTakerDelta: false,
        deltaProvenance: 'SYNTHETIC',
        marketType: 'synthetic',
        isClosed: i > 0,
        sourceLayer: 'synthetic',
      });
      price = c;
    }
    return bars;
  }

  getOrderBook(symbol: string, lastBar: Bar | undefined, marketHint?: MarketType): OrderBook | null {
    if (this.mode === 'disconnected' || this.customSeries[symbol]) return null;
    const effMarket = this.getEffectiveMarket(marketHint);
    if (effMarket === 'spot' || effMarket === 'usdm' || effMarket === 'coinm') {
      return this.orderBooks.get(`${effMarket}:${symbol}`) || null;
    }
    if (this.mode !== 'synthetic' || !lastBar) return null;

    const inst = instOf(symbol);
    const rng = seededRandom(hashStr(`${symbol}|book|${Math.round(lastBar.c * 100)}`));
    const tick = Math.pow(10, -inst.dec) * (inst.base > 1000 ? 50 : inst.base > 100 ? 5 : 2);
    const mid = lastBar.c;
    const bids = [];
    const asks = [];
    for (let i = 1; i <= 12; i++) {
      bids.push({ px: mid - tick * i, sz: +(0.4 + rng() * 14.5).toFixed(2) });
      asks.push({ px: mid + tick * i, sz: +(0.4 + rng() * 14.5).toFixed(2) });
    }
    return { mid, tick, bids, asks, spread: +(asks[0].px - bids[0].px).toFixed(inst.dec), isSimulated: true };
  }

  getFootprint(symbol: string, bar: Bar | undefined, marketHint?: MarketType): FootprintLevel[] | null {
    if (this.mode === 'disconnected' || !bar || this.customSeries[symbol]) return null;
    const effMarket = this.getEffectiveMarket(marketHint);
    // Honest data policy: real REST klines/aggTrades do not carry per-tick bid×ask L2 cluster histograms.
    // Footprint clusters are explicitly unavailable unless in synthetic research demo mode.
    if (effMarket !== 'synthetic' || this.mode !== 'synthetic') return null;

    const inst = instOf(symbol);
    const rng = seededRandom(hashStr(`${symbol}|fp|${bar.t}`));
    const rows = 10;
    const step = (bar.h - bar.l) / rows || Math.pow(10, -inst.dec);
    const levels: FootprintLevel[] = [];
    for (let i = rows; i >= 0; i--) {
      const px = bar.l + step * i;
      const weight = 0.4 + (1 - Math.abs(i / rows - 0.5) * 1.4);
      const bid = Math.round(rng() * 180 * weight);
      const ask = Math.round(rng() * 180 * weight);
      levels.push({
        px,
        bid,
        ask,
        delta: ask - bid,
        imbBuy: ask > bid * 2.4 && ask > 35,
        imbSell: bid > ask * 2.4 && bid > 35,
      });
    }
    return levels;
  }

  getTimeAndSales(symbol: string, lastBar: Bar | undefined, marketHint?: MarketType): TapeEntry[] | null {
    if (this.mode === 'disconnected' || this.customSeries[symbol]) return null;
    const effMarket = this.getEffectiveMarket(marketHint);
    if (effMarket === 'spot' || effMarket === 'usdm' || effMarket === 'coinm') {
      return this.tapes.get(`${effMarket}:${symbol}`) || null;
    }
    if (this.mode !== 'synthetic' || !lastBar) return null;

    const rng = seededRandom(hashStr(`${symbol}|ts|${Math.round(lastBar.c * 10)}`));
    const list: TapeEntry[] = [];
    let ts = Date.now();
    for (let i = 0; i < 18; i++) {
      ts -= Math.round(300 + rng() * 1800);
      const side: 'BUY' | 'SELL' = rng() > 0.48 ? 'BUY' : 'SELL';
      const px = lastBar.c + (rng() - 0.5) * (lastBar.h - lastBar.l) * 0.2;
      list.push({ ts, px, sz: +(0.05 + rng() * 4.2).toFixed(2), side, isSimulated: true });
    }
    return list;
  }
}
