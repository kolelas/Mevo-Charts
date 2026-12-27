export type MultiAssetClass =
  | 'crypto'
  | 'forex'
  | 'equity'
  | 'etf'
  | 'index'
  | 'commodity';

export type CustomerAssetCategory =
  | 'Crypto'
  | 'Forex'
  | 'Stocks'
  | 'ETFs'
  | 'Indices'
  | 'Commodities';

export type DataFreshnessLabel =
  | 'live'
  | 'delayed'
  | 'end_of_day'
  | 'reference_rate'
  | 'demo'
  | 'unavailable';

export type PriceKind =
  | 'trade'
  | 'mid'
  | 'bid_ask'
  | 'central_bank_reference'
  | 'index_level'
  | 'synthetic_demo';

export type VolumeUnit =
  | 'base_asset'
  | 'contracts'
  | 'shares'
  | 'quote_currency'
  | 'none';

export type BackendTimeframe =
  | '1m'
  | '5m'
  | '15m'
  | '30m'
  | '1h'
  | '4h'
  | '1d'
  | '1w'
  | '1mo';

export type InternalProviderId =
  | 'binance-spot'
  | 'binance-usdm'
  | 'binance-coinm'
  | 'ecb-exr'
  | 'boc-valet'
  | 'alpha-vantage-fx'
  | 'alpha-vantage-equities'
  | 'dukascopy-fx'
  | 'mevo-synthetic-demo';

export type DataSourceTier =
  | 'broker'
  | 'mevo_market_data'
  | 'demo_sample'
  | 'unavailable';

export interface CanonicalInstrument {
  /** Globally unique namespaced ID, e.g. FX:EURUSD, NYSE:AAPL, XJSE:NPN, XLON:BHP, CRYPTO:BTCUSDT */
  canonicalId: string;
  /** Display ticker symbol, e.g. EUR/USD, AAPL, NPN, BHP, BTCUSDT */
  symbol: string;
  /** Compact symbol without slashes used for internal lookups */
  pairCode: string;
  name: string;
  assetClass: MultiAssetClass;
  /** Exchange / venue MIC or code (e.g. FX, XNYS, XNAS, XJSE, XLON, XPAR, XTSE, XHKG, BINANCE) */
  exchange: string;
  /** Short customer-friendly venue label (e.g. NYSE, NASDAQ, JSE, LSE, Euronext, TSX, HKEX, FX) */
  exchangeLabel: string;
  /** ISO 4217 trading currency (e.g. USD, ZAR, GBP, GBX, EUR, CAD, HKD, JPY) */
  currency: string;
  baseAsset: string;
  quoteAsset: string;
  /** IANA timezone for exchange session calendar */
  timezone: string;
  pricePrecision: number;
  tickSize: number;
  volumeUnit: VolumeUnit;
  /** Default price kind delivered by primary source */
  priceKind: PriceKind;
  /** Whether historical adjustments (splits/dividends) apply */
  supportsAdjustments: boolean;
  /** Supported backend timeframes */
  supportedTimeframes: BackendTimeframe[];
  /** Internal primary provider ID (never exposed to customers) */
  primaryProviderId: InternalProviderId;
  /** Ordered fallback internal provider IDs (only used when switching explicitly as a full series) */
  fallbackProviderIds: InternalProviderId[];
  /** Provider-specific symbol mapping */
  providerSymbols: Partial<Record<InternalProviderId, string>>;
  /** Optional exchange sector / industry / description */
  sector?: string;
  country?: string;
  /** Priority weight for background ingestion (1 = highest) */
  ingestionPriority: number;
  /** Whether instrument is active and selectable */
  active: boolean;
  /** Whether instrument is a reference-rate instrument vs intraday tradable market */
  isReferenceRateOnly?: boolean;
  /** Optional note for reference rates or currency subdivisions (e.g. GBX = pence) */
  currencySubunitFactor?: number;
  /** Current known status label */
  freshnessLabel: DataFreshnessLabel;
  /** Last successful data timestamp in UTC ms */
  lastDataTimestampMs: number | null;
  /** Last update check timestamp in UTC ms */
  lastUpdatedAtMs: number | null;
  /** Available bar count in shared backend store */
  storedBarCount: number;
  /** Earliest stored bar timestamp in UTC ms */
  earliestBarTimestampMs: number | null;
  /** Latest stored bar timestamp in UTC ms */
  latestBarTimestampMs: number | null;
  /** Optional tags for search discovery */
  tags: string[];
}

export interface NormalizedBar {
  /** UTC epoch ms at bar open */
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  /** Optional bid/ask close or OHLC snapshot when provided natively */
  bid?: number;
  ask?: number;
  /** Original unadjusted close for equities when adjusted prices are present */
  rawClose?: number;
  /** Split/dividend adjusted close when provided */
  adjustedClose?: number;
  /** Dividend cash amount on ex-date if embedded by provider */
  dividendAmount?: number;
  /** Split coefficient on effective date if embedded by provider */
  splitCoefficient?: number;
  /** Explicit provenance tags */
  volumeUnit: VolumeUnit;
  priceKind: PriceKind;
  isClosed: boolean;
  /** True if mathematically derived (e.g. EUR cross rate via ECB) */
  isDerived?: boolean;
  /** Internal provider ID stored server-side only */
  providerId: InternalProviderId;
}

export interface CorporateActionRecord {
  id: string;
  canonicalId: string;
  type: 'dividend' | 'split' | 'reverse_split';
  exDateMs: number;
  /** ISO YYYY-MM-DD */
  exDate: string;
  /** Cash amount per share for dividends */
  amount?: number;
  /** ISO currency for dividend */
  currency?: string;
  /** Split ratio (e.g. 4 means 4-for-1 split; 0.1 means 1-for-10 reverse split) */
  splitRatio?: number;
  providerId: InternalProviderId;
  recordedAtMs: number;
}

export interface IngestionQualityReport {
  canonicalId: string;
  timeframe: BackendTimeframe;
  providerId: InternalProviderId;
  totalBars: number;
  earliestMs: number | null;
  latestMs: number | null;
  duplicateCount: number;
  invalidOhlcCount: number;
  missingSessionBars: number;
  closedSessionBarsSkipped: number;
  checksumSha256: string;
  auditedAtMs: number;
}

export interface IngestionCheckpoint {
  key: string; // `${canonicalId}|${timeframe}|${providerId}`
  canonicalId: string;
  timeframe: BackendTimeframe;
  providerId: InternalProviderId;
  earliestTimestampMs: number | null;
  latestTimestampMs: number | null;
  totalStoredBars: number;
  lastAttemptAtMs: number | null;
  lastSuccessAtMs: number | null;
  nextScheduledAtMs: number | null;
  consecutiveFailures: number;
  lastError: string | null;
  status: 'idle' | 'running' | 'ok' | 'degraded' | 'unavailable';
  /** Optional asset class priority group used by the rotating scheduler */
  assetClass?: MultiAssetClass;
}

export interface StoredSeriesChunk {
  canonicalId: string;
  timeframe: BackendTimeframe;
  providerId: InternalProviderId;
  /** Partition key (e.g. '2025' or 'all' for daily; '2025-01' for intraday) */
  partitionKey: string;
  bars: NormalizedBar[];
  updatedAtMs: number;
  checksumSha256: string;
}

export interface SourceSelectionDecision {
  sourceTier: DataSourceTier;
  selectedProviderId: InternalProviderId | null;
  brokerId: string | null;
  freshnessLabel: DataFreshnessLabel;
  priceKind: PriceKind | null;
  /** Simple customer-safe label; never leaks API keys or internal provider limits */
  customerLabel: string;
  /** Customer-safe explanation when degraded, demo, or unavailable */
  customerNote: string | null;
  /** Internal diagnostic reason (admin/server logs only) */
  internalReason: string;
}

export interface CustomerInstrumentDTO {
  canonicalId: string;
  symbol: string;
  pairCode: string;
  name: string;
  assetClass: MultiAssetClass;
  category: CustomerAssetCategory;
  exchange: string;
  exchangeLabel: string;
  currency: string;
  baseAsset: string;
  quoteAsset: string;
  timezone: string;
  pricePrecision: number;
  tickSize: number;
  volumeUnit: VolumeUnit;
  priceKind: PriceKind;
  supportsAdjustments: boolean;
  supportedTimeframes: BackendTimeframe[];
  freshnessLabel: DataFreshnessLabel;
  lastUpdatedAtMs: number | null;
  storedBarCount: number;
  earliestBarTimestampMs: number | null;
  latestBarTimestampMs: number | null;
  isReferenceRateOnly: boolean;
  sector?: string;
  country?: string;
  marketOpenNow: boolean;
  sessionLabel: string;
}

export interface CustomerBarDTO {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  bid?: number;
  ask?: number;
  rawClose?: number;
  adjustedClose?: number;
  volumeUnit: VolumeUnit;
  priceKind: PriceKind;
  isClosed: boolean;
  isDerived?: boolean;
}

export interface CustomerBarsResponseDTO {
  canonicalId: string;
  symbol: string;
  name: string;
  assetClass: MultiAssetClass;
  exchangeLabel: string;
  currency: string;
  timeframe: BackendTimeframe;
  adjusted: boolean;
  sourceTier: DataSourceTier;
  freshnessLabel: DataFreshnessLabel;
  priceKind: PriceKind | null;
  volumeUnit: VolumeUnit;
  isReferenceRateOnly: boolean;
  sourceLabel: string;
  note: string | null;
  isDemoData: boolean;
  evidenceEligible: boolean;
  isDerivedTimeframe?: boolean;
  derivedFrom?: BackendTimeframe | null;
  lastUpdatedAtMs: number | null;
  earliestTimestampMs: number | null;
  latestTimestampMs: number | null;
  totalAvailableBars: number;
  bars: CustomerBarDTO[];
  corporateActions: Array<{
    type: 'dividend' | 'split' | 'reverse_split';
    exDate: string;
    exDateMs: number;
    amount?: number;
    currency?: string;
    splitRatio?: number;
  }>;
  sessionInfo: {
    timezone: string;
    marketOpenNow: boolean;
    sessionLabel: string;
  };
}

export function assetClassToCategory(assetClass: MultiAssetClass): CustomerAssetCategory {
  switch (assetClass) {
    case 'crypto':
      return 'Crypto';
    case 'forex':
      return 'Forex';
    case 'equity':
      return 'Stocks';
    case 'etf':
      return 'ETFs';
    case 'index':
      return 'Indices';
    case 'commodity':
      return 'Commodities';
  }
}

export function categoryToAssetClass(category: string): MultiAssetClass | null {
  switch (category.trim().toLowerCase()) {
    case 'crypto':
      return 'crypto';
    case 'forex':
    case 'fx':
      return 'forex';
    case 'stocks':
    case 'stock':
    case 'equity':
    case 'equities':
      return 'equity';
    case 'etfs':
    case 'etf':
      return 'etf';
    case 'indices':
    case 'index':
      return 'index';
    case 'commodities':
    case 'commodity':
      return 'commodity';
    default:
      return null;
  }
}
