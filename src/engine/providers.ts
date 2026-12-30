import type {
  Bar,
  DataProvenanceKind,
  FeedMode,
  MarketDataProvider,
  MarketDataProviderCapabilities,
  MarketDataProviderId,
  MarketType,
  OrderBook,
  ProviderDescriptor,
  ProviderSeriesRequest,
  ProviderSeriesResponse,
  SymbolMetadata,
  TapeEntry,
  Ticker24h,
  Timeframe,
} from '../types/mevo.ts';
import type { IBinanceMarketAdapter } from './binanceAdapters.ts';
import {
  CUSTOM_RESAMPLED_TIMEFRAMES,
  NATIVE_FUTURES_TIMEFRAMES,
  NATIVE_SPOT_TIMEFRAMES,
  isTimeframeSupportedOnMarket,
} from './timeframes.ts';

/**
 * Resolves a provider-neutral DataProvenanceKind from normalized bars
 * without modifying or loosening existing strict taker-volume/CVD validation.
 */
export function resolveProvenanceKind(bars: Bar[], fallback: DataProvenanceKind = 'unavailable'): DataProvenanceKind {
  if (!bars.length) return fallback;
  const sample = bars[bars.length - 1];
  if (sample.sourceLayer === 'synthetic' || sample.marketType === 'synthetic' || sample.volumeClass === 'SYNTHETIC_DEMO') {
    return 'synthetic-research';
  }
  if (sample.sourceLayer === 'csv' || sample.marketType === 'csv' || sample.volumeClass === 'IMPORTED_FILE') {
    return 'imported-historical';
  }
  if (sample.isResampled || sample.sourceLayer === 'resampled') {
    return 'derived-resampled';
  }
  if (sample.deltaProvenance === 'ESTIMATED') {
    return 'estimated';
  }
  if (
    sample.sourceLayer === 'ws' ||
    sample.sourceLayer === 'rest' ||
    sample.sourceLayer === 'archive' ||
    sample.volumeClass === 'ACTUAL_EXCHANGE_BASE' ||
    sample.volumeClass === 'ACTUAL_EXCHANGE_CONTRACT'
  ) {
    return 'exchange-observed';
  }
  return fallback;
}

export function marketTypeToProviderId(market: MarketType): MarketDataProviderId {
  if (market === 'usdm') return 'binance-usdm';
  if (market === 'coinm') return 'binance-coinm';
  if (market === 'forex') return 'mevo-forex';
  if (market === 'equity') return 'mevo-equities';
  if (market === 'etf') return 'mevo-etfs';
  if (market === 'index') return 'mevo-indices';
  if (market === 'commodity') return 'mevo-commodities';
  if (market === 'synthetic') return 'synthetic-demo';
  if (market === 'csv') return 'local-csv';
  return 'binance-spot';
}

export function providerIdToFeedMode(providerId: MarketDataProviderId): FeedMode {
  if (providerId === 'binance-usdm') return 'binance-usdm';
  if (providerId === 'binance-coinm') return 'binance-coinm';
  if (providerId === 'synthetic-demo') return 'synthetic';
  return 'binance-spot';
}

export function providerIdToMarketType(providerId: MarketDataProviderId): MarketType {
  if (providerId === 'binance-usdm') return 'usdm';
  if (providerId === 'binance-coinm') return 'coinm';
  if (providerId === 'mevo-forex') return 'forex';
  if (providerId === 'mevo-equities') return 'equity';
  if (providerId === 'mevo-etfs') return 'etf';
  if (providerId === 'mevo-indices') return 'index';
  if (providerId === 'mevo-commodities') return 'commodity';
  if (providerId === 'synthetic-demo') return 'synthetic';
  if (providerId === 'local-csv') return 'csv';
  return 'spot';
}

function buildBinanceCapabilities(adapter: IBinanceMarketAdapter): MarketDataProviderCapabilities {
  const isSpot = adapter.marketType === 'spot';
  const isCoinm = adapter.marketType === 'coinm';
  const providerId = marketTypeToProviderId(adapter.marketType);
  const label = isSpot
    ? 'Binance Spot'
    : isCoinm
      ? 'Binance COIN-M Futures'
      : 'Binance USDⓈ-M Futures';

  const limitations: string[] = [
    'Public REST klines & archive snapshots do not provide per-tick L2 bid×ask footprint histograms.',
    isSpot
      ? 'Spot archive timestamps on >=2025-01-01 datasets use 16-digit microseconds (normalized to ms).'
      : '1s native kline interval is not offered on Binance Futures markets.',
  ];
  if (isCoinm) {
    limitations.push('Primary volume is expressed in contracts; base asset volume is tracked separately.');
  }

  return {
    providerId,
    label,
    exchangeLabel: adapter.exchangeLabel,
    marketType: adapter.marketType,
    assetClasses: ['Crypto'],
    isLive: true,
    isImplemented: true,
    supportsHistoricalOhlcv: true,
    supportsIncrementalBackfill: true,
    supportsLiveStream: true,
    supportsOrderBookL2: true,
    supportsRecentTrades: true,
    supportsVerifiedTakerVolume: true,
    supportsContinuousContracts: !isSpot,
    supportsSubMinute1s: isSpot,
    supportedNativeTimeframes: isSpot ? [...NATIVE_SPOT_TIMEFRAMES] : [...NATIVE_FUTURES_TIMEFRAMES],
    supportedResampledTimeframes: [...CUSTOM_RESAMPLED_TIMEFRAMES],
    volumeUnit: isCoinm ? 'Contracts (Base Asset vol separate)' : 'Base Asset (Quote vol separate)',
    provenanceDefault: 'exchange-observed',
    limitations,
  };
}

class BinanceProviderWrapper implements MarketDataProvider {
  readonly descriptor: ProviderDescriptor;
  private readonly adapter: IBinanceMarketAdapter;

  constructor(adapter: IBinanceMarketAdapter) {
    this.adapter = adapter;
    const capabilities = buildBinanceCapabilities(adapter);
    this.descriptor = {
      id: capabilities.providerId,
      name: capabilities.label,
      marketType: adapter.marketType,
      capabilities,
    };
  }

  getCapabilities(): MarketDataProviderCapabilities {
    return this.descriptor.capabilities;
  }

  isTimeframeSupported(tf: Timeframe): boolean {
    return isTimeframeSupportedOnMarket(tf, this.adapter.marketType);
  }

  listSymbols(force?: boolean, signal?: AbortSignal): Promise<SymbolMetadata[]> {
    return this.adapter.getExchangeInfo(force, signal);
  }

  async fetchHistorical(req: ProviderSeriesRequest): Promise<ProviderSeriesResponse> {
    const res = await this.adapter.loadBars({
      symbol: req.symbol,
      pair: req.pair,
      interval: req.tf,
      seriesType: req.seriesType,
      contractType: req.contractType,
      limit: req.limit,
      endTime: req.beforeTimestamp,
      includeArchive: req.includeArchive,
      signal: req.signal,
    });
    return {
      providerId: this.descriptor.id,
      provenance: this.resolveProvenance(res.bars),
      bars: res.bars,
      baseBars: res.baseBars,
      baseInterval: res.baseInterval,
      layersUsed: res.layersUsed,
      hasMoreHistory: res.hasMoreHistory,
      rateLimitNote: res.rateLimitNote,
      fetchedAtMs: Date.now(),
    };
  }

  async fetchBackfill(
    existingBaseBars: Bar[],
    req: ProviderSeriesRequest & { beforeTimestamp: number }
  ): Promise<ProviderSeriesResponse> {
    const res = await this.adapter.loadMoreHistory(existingBaseBars, {
      symbol: req.symbol,
      pair: req.pair,
      interval: req.tf,
      seriesType: req.seriesType,
      contractType: req.contractType,
      limit: req.limit,
      beforeTimestamp: req.beforeTimestamp,
      signal: req.signal,
    });
    return {
      providerId: this.descriptor.id,
      provenance: this.resolveProvenance(res.bars),
      bars: res.bars,
      baseBars: res.baseBars,
      baseInterval: res.baseInterval,
      layersUsed: res.layersUsed,
      hasMoreHistory: res.hasMoreHistory,
      rateLimitNote: res.rateLimitNote,
      fetchedAtMs: Date.now(),
    };
  }

  fetchOrderBook(symbol: string, limit?: number, signal?: AbortSignal): Promise<OrderBook | null> {
    return this.adapter.fetchOrderBook(symbol, limit, signal);
  }

  fetchRecentTrades(symbol: string, limit?: number, signal?: AbortSignal): Promise<TapeEntry[] | null> {
    return this.adapter.fetchRecentTrades(symbol, limit, signal);
  }

  fetchTickers24h(force?: boolean, signal?: AbortSignal): Promise<{ updatedAt: number; tickers: Ticker24h[] }> {
    return this.adapter.fetchTickers24h(force, signal);
  }

  buildStreamTopic(
    req: Pick<ProviderSeriesRequest, 'symbol' | 'tf' | 'pair' | 'seriesType' | 'contractType'>
  ): string | null {
    return this.adapter.buildWsStreamName(req.symbol, req.tf, req.seriesType, req.pair, req.contractType);
  }

  resolveProvenance(bars: Bar[]): DataProvenanceKind {
    return resolveProvenanceKind(bars, 'exchange-observed');
  }
}

class LocalCsvProvider implements MarketDataProvider {
  readonly descriptor: ProviderDescriptor;
  private readonly getSeries: (symbol: string) => Bar[] | undefined;

  constructor(getSeries: (symbol: string) => Bar[] | undefined) {
    this.getSeries = getSeries;
    const capabilities: MarketDataProviderCapabilities = {
      providerId: 'local-csv',
      label: 'Local CSV / JSON Import',
      exchangeLabel: 'USER-FILE',
      marketType: 'csv',
      assetClasses: ['Crypto', 'Commodities', 'FX', 'Indices', 'Equities'],
      isLive: false,
      isImplemented: true,
      supportsHistoricalOhlcv: true,
      supportsIncrementalBackfill: false,
      supportsLiveStream: false,
      supportsOrderBookL2: false,
      supportsRecentTrades: false,
      supportsVerifiedTakerVolume: false,
      supportsContinuousContracts: false,
      supportsSubMinute1s: true,
      supportedNativeTimeframes: [...NATIVE_SPOT_TIMEFRAMES],
      supportedResampledTimeframes: [],
      volumeUnit: 'Imported File Volume',
      provenanceDefault: 'imported-historical',
      limitations: [
        'Static user-imported file; live WebSocket updates, L2 depth, and recent trades are unavailable.',
        'Taker buy/sell delta is only marked verified if valid taker-buy columns are supplied in the file.',
      ],
    };
    this.descriptor = {
      id: 'local-csv',
      name: capabilities.label,
      marketType: 'csv',
      capabilities,
    };
  }

  getCapabilities(): MarketDataProviderCapabilities {
    return this.descriptor.capabilities;
  }

  isTimeframeSupported(_tf: Timeframe): boolean {
    return true;
  }

  async listSymbols(): Promise<SymbolMetadata[]> {
    return [];
  }

  async fetchHistorical(req: ProviderSeriesRequest): Promise<ProviderSeriesResponse> {
    const bars = this.getSeries(req.symbol) || [];
    return {
      providerId: 'local-csv',
      provenance: bars.length ? this.resolveProvenance(bars) : 'unavailable',
      bars: bars.slice(),
      baseBars: bars.slice(),
      baseInterval: req.tf,
      layersUsed: bars.length ? ['local-csv'] : [],
      hasMoreHistory: false,
      rateLimitNote: null,
      fetchedAtMs: Date.now(),
    };
  }

  async fetchBackfill(
    existingBaseBars: Bar[],
    req: ProviderSeriesRequest & { beforeTimestamp: number }
  ): Promise<ProviderSeriesResponse> {
    return {
      providerId: 'local-csv',
      provenance: existingBaseBars.length ? this.resolveProvenance(existingBaseBars) : 'unavailable',
      bars: existingBaseBars.slice(),
      baseBars: existingBaseBars.slice(),
      baseInterval: req.tf,
      layersUsed: [],
      hasMoreHistory: false,
      rateLimitNote: 'Local imported files do not support incremental backfill.',
      fetchedAtMs: Date.now(),
    };
  }

  resolveProvenance(bars: Bar[]): DataProvenanceKind {
    return resolveProvenanceKind(bars, 'imported-historical');
  }
}

class SyntheticDemoProvider implements MarketDataProvider {
  readonly descriptor: ProviderDescriptor;
  private readonly listCatalog: () => SymbolMetadata[];
  private readonly generateBars: (symbol: string, tf: Timeframe, count: number) => Bar[];

  constructor(
    listCatalog: () => SymbolMetadata[],
    generateBars: (symbol: string, tf: Timeframe, count: number) => Bar[]
  ) {
    this.listCatalog = listCatalog;
    this.generateBars = generateBars;
    const capabilities: MarketDataProviderCapabilities = {
      providerId: 'synthetic-demo',
      label: 'MEVO Synthetic Research Demo',
      exchangeLabel: 'SYNTH-SIM',
      marketType: 'synthetic',
      assetClasses: ['Crypto', 'Commodities', 'FX', 'Indices'],
      isLive: false,
      isImplemented: true,
      supportsHistoricalOhlcv: true,
      supportsIncrementalBackfill: false,
      supportsLiveStream: false,
      supportsOrderBookL2: true,
      supportsRecentTrades: true,
      supportsVerifiedTakerVolume: false,
      supportsContinuousContracts: false,
      supportsSubMinute1s: false,
      supportedNativeTimeframes: [...NATIVE_FUTURES_TIMEFRAMES],
      supportedResampledTimeframes: [],
      volumeUnit: 'Synthetic Units',
      provenanceDefault: 'synthetic-research',
      limitations: [
        'Explicit non-live deterministic PRNG research data for offline UI/workflow testing only.',
        'Must never be presented or treated as observed exchange market data.',
      ],
    };
    this.descriptor = {
      id: 'synthetic-demo',
      name: capabilities.label,
      marketType: 'synthetic',
      capabilities,
    };
  }

  getCapabilities(): MarketDataProviderCapabilities {
    return this.descriptor.capabilities;
  }

  isTimeframeSupported(tf: Timeframe): boolean {
    return isTimeframeSupportedOnMarket(tf, 'synthetic');
  }

  async listSymbols(): Promise<SymbolMetadata[]> {
    return this.listCatalog();
  }

  async fetchHistorical(req: ProviderSeriesRequest): Promise<ProviderSeriesResponse> {
    const bars = this.generateBars(req.symbol, req.tf, req.limit ?? 300);
    return {
      providerId: 'synthetic-demo',
      provenance: 'synthetic-research',
      bars,
      baseBars: bars,
      baseInterval: req.tf,
      layersUsed: ['synthetic-prng'],
      hasMoreHistory: false,
      rateLimitNote: 'Non-live synthetic research dataset.',
      fetchedAtMs: Date.now(),
    };
  }

  async fetchBackfill(
    existingBaseBars: Bar[],
    req: ProviderSeriesRequest & { beforeTimestamp: number }
  ): Promise<ProviderSeriesResponse> {
    return {
      providerId: 'synthetic-demo',
      provenance: 'synthetic-research',
      bars: existingBaseBars.slice(),
      baseBars: existingBaseBars.slice(),
      baseInterval: req.tf,
      layersUsed: [],
      hasMoreHistory: false,
      rateLimitNote: 'Synthetic demo datasets have no external archive.',
      fetchedAtMs: Date.now(),
    };
  }

  resolveProvenance(_bars: Bar[]): DataProvenanceKind {
    return 'synthetic-research';
  }
}

export class ProviderRegistry {
  private providers = new Map<MarketDataProviderId, MarketDataProvider>();

  register(provider: MarketDataProvider): void {
    this.providers.set(provider.descriptor.id, provider);
  }

  get(id: MarketDataProviderId): MarketDataProvider | undefined {
    return this.providers.get(id);
  }

  getByMarketType(market: MarketType): MarketDataProvider | undefined {
    return this.providers.get(marketTypeToProviderId(market));
  }

  getByFeedMode(mode: FeedMode): MarketDataProvider | undefined {
    if (mode === 'disconnected') return undefined;
    return this.providers.get(mode === 'synthetic' ? 'synthetic-demo' : mode);
  }

  list(): ProviderDescriptor[] {
    return Array.from(this.providers.values()).map((p) => p.descriptor);
  }

  listLive(): ProviderDescriptor[] {
    return this.list().filter((d) => d.capabilities.isLive && d.capabilities.isImplemented);
  }

  getCapabilities(idOrMarket: MarketDataProviderId | MarketType): MarketDataProviderCapabilities | null {
    const direct = this.providers.get(idOrMarket as MarketDataProviderId);
    if (direct) return direct.getCapabilities();
    const byMkt = this.getByMarketType(idOrMarket as MarketType);
    return byMkt ? byMkt.getCapabilities() : null;
  }

  resolveProvenance(bars: Bar[], fallback: DataProvenanceKind = 'unavailable'): DataProvenanceKind {
    return resolveProvenanceKind(bars, fallback);
  }
}

export function createDefaultProviderRegistry(deps: {
  spotAdapter: IBinanceMarketAdapter;
  usdmAdapter: IBinanceMarketAdapter;
  coinmAdapter: IBinanceMarketAdapter;
  getCustomSeries: (symbol: string) => Bar[] | undefined;
  listSyntheticSymbols: () => SymbolMetadata[];
  generateSyntheticBars: (symbol: string, tf: Timeframe, count: number) => Bar[];
}): ProviderRegistry {
  const registry = new ProviderRegistry();
  registry.register(new BinanceProviderWrapper(deps.spotAdapter));
  registry.register(new BinanceProviderWrapper(deps.usdmAdapter));
  registry.register(new BinanceProviderWrapper(deps.coinmAdapter));
  registry.register(new LocalCsvProvider(deps.getCustomSeries));
  registry.register(new SyntheticDemoProvider(deps.listSyntheticSymbols, deps.generateSyntheticBars));
  return registry;
}
