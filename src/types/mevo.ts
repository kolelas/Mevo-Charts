export type Timeframe =
  | '1s'
  | '1m'
  | '2m'
  | '3m'
  | '5m'
  | '10m'
  | '15m'
  | '30m'
  | '45m'
  | '1h'
  | '90m'
  | '2h'
  | '4h'
  | '6h'
  | '8h'
  | '12h'
  | '1d'
  | '2d'
  | '3d'
  | '1w'
  | '10d'
  | '1mo';

export type MarketType = 'spot' | 'usdm' | 'coinm' | 'synthetic' | 'csv';
export type SeriesType = 'kline' | 'continuous';
export type ContinuousContractType = 'PERPETUAL' | 'CURRENT_QUARTER' | 'NEXT_QUARTER';
export type FeedMode = 'binance-spot' | 'binance-usdm' | 'binance-coinm' | 'synthetic' | 'disconnected';

export type ChartType =
  | 'candle'
  | 'hollow'
  | 'ohlc'
  | 'line'
  | 'area'
  | 'baseline'
  | 'heikin'
  | 'renko'
  | 'range';

export type DrawingTool =
  | 'cursor'
  | 'trend'
  | 'ray'
  | 'hline'
  | 'vline'
  | 'rect'
  | 'fib'
  | 'measure'
  | 'text';

export type RightTab = 'scanner' | 'footprint' | 'book' | 'data' | 'journal';
export type BottomTab = 'depth' | 'alerts' | 'analytics' | 'calendar';
export type LayoutCount = 1 | 2 | 4 | 6 | 8;

export interface Instrument {
  symbol: string;
  pair?: string;
  name: string;
  assetClass: 'Crypto' | 'Commodities' | 'FX' | 'Indices' | 'Equities';
  exchange: string;
  base: number;
  dec: number;
  vol: number;
  marketType?: MarketType;
  baseAsset?: string;
  quoteAsset?: string;
  contractType?: string;
  status?: string;
}

export interface SymbolMetadata {
  symbol: string;
  pair: string;
  name: string;
  marketType: 'spot' | 'usdm' | 'coinm' | 'synthetic';
  baseAsset: string;
  quoteAsset: string;
  marginAsset?: string;
  contractType: ContinuousContractType | 'SPOT' | 'DELIVERY' | 'SYNTHETIC';
  status: string;
  pricePrecision: number;
  quantityPrecision: number;
  tickSize?: number;
  exchange: string;
  onboardDate?: number;
}

export interface Ticker24h {
  symbol: string;
  lastPrice: number;
  priceChangePercent: number;
  volume: number; // base asset on Spot/USD-M, contracts on COIN-M
  quoteVolume: number | null;
  baseVolume: number | null; // populated on COIN-M
  count: number | null;
}

export interface Bar {
  t: number; // openTime in UTC ms
  o: number;
  h: number;
  l: number;
  c: number;
  v: number; // primary display volume (base asset on Spot/USD-M, contracts on COIN-M)
  buyVol: number; // taker buy base volume (or buy contracts when mapped)
  sellVol: number; // derived maker/sell volume (max(0, v - buyVol))
  delta: number; // buyVol - sellVol when taker buy volume is present
  openTime?: number;
  closeTime?: number;
  rawOpenTime?: string;
  timestampUnit?: 'ms' | 'us' | 'mixed';
  quoteAssetVolume?: number | null;
  numberOfTrades?: number | null;
  takerBuyBaseVolume?: number | null;
  takerBuyQuoteVolume?: number | null;
  takerBuyContractVolume?: number | null;
  contractVolume?: number | null;
  baseAssetVolume?: number | null;
  marketType?: MarketType;
  seriesType?: SeriesType;
  contractType?: ContinuousContractType;
  isClosed?: boolean;
  isResampled?: boolean;
  isIncomplete?: boolean;
  hasMissingBaseBars?: boolean;
  missingBaseBarCount?: number;
  volumeClass?: VolumeClass;
  hasVerifiedTakerDelta?: boolean;
  deltaProvenance?: DeltaProvenance;
  volumeValidationError?: string;
  sourceLayer?: 'archive' | 'rest' | 'ws' | 'csv' | 'synthetic' | 'resampled';
}

export type VolumeClass =
  | 'ACTUAL_EXCHANGE_BASE'
  | 'ACTUAL_EXCHANGE_CONTRACT'
  | 'SYNTHETIC_DEMO'
  | 'IMPORTED_FILE'
  | 'UNAVAILABLE';

export type DeltaProvenance =
  | 'EXCHANGE_TAKER_BASE'
  | 'EXCHANGE_TAKER_CONTRACT'
  | 'IMPORTED_TAKER_BASE'
  | 'ESTIMATED'
  | 'SYNTHETIC'
  | 'INVALID_VOLUME_RELATION'
  | 'MIXED_PROVENANCE'
  | 'MIXED_VOLUME_UNITS'
  | 'UNAVAILABLE';

export interface OrderBookLevel {
  px: number;
  sz: number;
}

export interface OrderBook {
  mid: number;
  tick: number;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  spread: number;
  isSimulated?: boolean;
  lastUpdateId?: number;
  timestamp?: number;
}

export interface FootprintLevel {
  px: number;
  bid: number;
  ask: number;
  delta: number;
  imbBuy: boolean;
  imbSell: boolean;
}

export interface TapeEntry {
  ts: number;
  px: number;
  sz: number;
  side: 'BUY' | 'SELL';
  tradeId?: number;
  isSimulated?: boolean;
}

export interface AdapterMeta {
  provider: string;
  exchange: string;
  status: string;
  hasL2: boolean;
  hasFootprint: boolean;
  resolution: string;
  timestamp: string | null;
  marketType?: MarketType;
  seriesType?: SeriesType;
  contractType?: ContinuousContractType;
  wsConnected?: boolean;
  dataPrecision?: string;
  volumeUnit?: string;
  layersLoaded?: string[];
  rateLimitNote?: string | null;
  historyComplete?: boolean;
}

export interface IndicatorConfig {
  uid: string;
  id: string;
  period: number;
  color: string;
  width: number;
  visible: boolean;
  params?: Record<string, number | string | boolean>;
}

export interface IndicatorEngineeringSpec {
  formula: string;
  calculation: string;
  parameters: Array<{ name: string; defaultValue: number | string; description: string }>;
  outputs: string[];
  rendering: string;
  historicalBehavior: string;
  realtimeBehavior: string;
  errorHandling: string;
}

export interface IndicatorMeta {
  id: string;
  name: string;
  full: string;
  cat: 'Trend' | 'Volume' | 'Volatility' | 'Structure' | 'Momentum';
  overlay: boolean;
  period: number;
  color: string;
  spec?: IndicatorEngineeringSpec;
}

export interface DrawingObject {
  id: number;
  tool: DrawingTool;
  i1: number;
  p1: number;
  i2: number;
  p2: number;
  t1?: number;
  t2?: number;
  visible?: boolean;
  color?: string;
  text?: string;
}

export interface ChartGeometry {
  plotW: number;
  mainH: number;
  subH: number;
  axisR: number;
  axisB: number;
  startIdx: number;
  endIdx: number;
  sliceLen: number;
  pMin: number;
  pMax: number;
  stepX: number;
  yToPx: (p: number) => number;
  pxToY: (y: number) => number;
}

export interface ChartAppearancePrefs {
  bullColor: string;
  bearColor: string;
  bgColor: string;
  showGrid: boolean;
  priceDecimalsMode: 'auto' | 'fixed2' | 'fixed4' | 'fixed6';
  showTimeAxis: boolean;
  showMarkers: boolean;
}

export interface ChartConfig {
  id: string;
  symbol: string;
  tf: Timeframe;
  providerId?: MarketDataProviderId;
  marketType?: MarketType;
  seriesType?: SeriesType;
  contractType?: ContinuousContractType;
  pair?: string;
  type: ChartType;
  logScale: boolean;
  autoScale: boolean;
  scaleMult?: number;
  viewCount: number;
  offset: number;
  compareSym: string | null;
  showStructure?: boolean;
  appearance?: Partial<ChartAppearancePrefs>;
  indicators: IndicatorConfig[];
  drawings: DrawingObject[];
  tempDraw: DrawingObject | null;
  hoverBarIdx: number | null;
  hoverY?: number | null;
  geom?: ChartGeometry;
}

export interface AlertItem {
  id: number;
  sym: string;
  cond: string;
  val: number;
  status: 'WATCHING' | 'TRIGGERED';
  note: string;
  ts: string;
}

export interface PaperTrade {
  id: number;
  sym: string;
  side: 'LONG' | 'SHORT';
  qty: number;
  entry: number;
  note: string;
  ts: string;
}

export interface SavedWorkspace {
  id?: string;
  name: string;
  layout: LayoutCount;
  syms: string[];
}

export interface SyncState {
  crosshair: boolean;
  symbol: boolean;
  timeframe: boolean;
  range: boolean;
  drawings: boolean;
}

export type MarketDataProviderId =
  | 'binance-spot'
  | 'binance-usdm'
  | 'binance-coinm'
  | 'local-csv'
  | 'synthetic-demo';

export type DataProvenanceKind =
  | 'exchange-observed'
  | 'imported-historical'
  | 'derived-resampled'
  | 'calculated'
  | 'estimated'
  | 'synthetic-research'
  | 'unavailable';

export interface MarketDataProviderCapabilities {
  providerId: MarketDataProviderId;
  label: string;
  exchangeLabel: string;
  marketType: MarketType;
  assetClasses: Array<'Crypto' | 'Commodities' | 'FX' | 'Indices' | 'Equities'>;
  isLive: boolean;
  isImplemented: boolean;
  supportsHistoricalOhlcv: boolean;
  supportsIncrementalBackfill: boolean;
  supportsLiveStream: boolean;
  supportsOrderBookL2: boolean;
  supportsRecentTrades: boolean;
  supportsVerifiedTakerVolume: boolean;
  supportsContinuousContracts: boolean;
  supportsSubMinute1s: boolean;
  supportedNativeTimeframes: Timeframe[];
  supportedResampledTimeframes: Timeframe[];
  volumeUnit: string;
  provenanceDefault: DataProvenanceKind;
  limitations: string[];
}

export interface ProviderDescriptor {
  id: MarketDataProviderId;
  name: string;
  marketType: MarketType;
  capabilities: MarketDataProviderCapabilities;
}

export interface ProviderSeriesRequest {
  symbol: string;
  tf: Timeframe;
  pair?: string;
  seriesType?: SeriesType;
  contractType?: ContinuousContractType;
  limit?: number;
  beforeTimestamp?: number;
  includeArchive?: boolean;
  signal?: AbortSignal;
}

export interface ProviderSeriesResponse {
  providerId: MarketDataProviderId;
  provenance: DataProvenanceKind;
  bars: Bar[];
  baseBars: Bar[];
  baseInterval: Timeframe;
  layersUsed: string[];
  hasMoreHistory: boolean;
  rateLimitNote: string | null;
  fetchedAtMs: number;
}

export interface MarketDataProvider {
  readonly descriptor: ProviderDescriptor;
  getCapabilities(): MarketDataProviderCapabilities;
  isTimeframeSupported(tf: Timeframe): boolean;
  listSymbols(force?: boolean, signal?: AbortSignal): Promise<SymbolMetadata[]>;
  fetchHistorical(req: ProviderSeriesRequest): Promise<ProviderSeriesResponse>;
  fetchBackfill(existingBaseBars: Bar[], req: ProviderSeriesRequest & { beforeTimestamp: number }): Promise<ProviderSeriesResponse>;
  fetchOrderBook?(symbol: string, limit?: number, signal?: AbortSignal): Promise<OrderBook | null>;
  fetchRecentTrades?(symbol: string, limit?: number, signal?: AbortSignal): Promise<TapeEntry[] | null>;
  fetchTickers24h?(force?: boolean, signal?: AbortSignal): Promise<{ updatedAt: number; tickers: Ticker24h[] }>;
  buildStreamTopic?(req: Pick<ProviderSeriesRequest, 'symbol' | 'tf' | 'pair' | 'seriesType' | 'contractType'>): string | null;
  resolveProvenance(bars: Bar[]): DataProvenanceKind;
}

export interface SharedCrosshairState {
  ts: number;
  sourceChartId?: string;
  sourceIdx?: number;
  ratio?: number;
}

export interface VisibleTimeRange {
  startTs: number;
  endTs: number;
}

export interface SerializedChartConfig {
  id: string;
  symbol: string;
  tf: Timeframe;
  providerId?: MarketDataProviderId;
  marketType: MarketType;
  seriesType: SeriesType;
  contractType: ContinuousContractType;
  pair: string;
  type: ChartType;
  logScale: boolean;
  autoScale: boolean;
  scaleMult: number;
  viewCount: number;
  offset: number;
  compareSym: string | null;
  showStructure: boolean;
  appearance?: Partial<ChartAppearancePrefs>;
  indicators: IndicatorConfig[];
  drawings: DrawingObject[];
}

export interface WorkspaceDisplayPrefs {
  showDrawings: boolean;
  showVP: boolean;
  showSessions: boolean;
}

export interface WorkspaceDockPrefs {
  rightCollapsed: boolean;
  bottomCollapsed: boolean;
  rightTab: RightTab;
  bottomTab: BottomTab;
  rightWidth: number;
  bottomHeight: number;
}

export interface WorkspaceRecord {
  id: string;
  name: string;
  schemaVersion: 2;
  createdAt: string;
  updatedAt: string;
  layout: LayoutCount;
  focusedIdx: number;
  feedMode: FeedMode;
  charts: SerializedChartConfig[];
  sync: SyncState;
  display: WorkspaceDisplayPrefs;
  dock: WorkspaceDockPrefs;
  appearanceOverrides?: Partial<ChartAppearancePrefs>;
  /** Backwards compatibility summary list */
  syms: string[];
}

export interface WorkspaceStorePayload {
  schemaVersion: 2;
  activeWorkspaceId: string | null;
  workspaces: WorkspaceRecord[];
}

export type SettingsCategory = 'general' | 'appearance' | 'behaviour' | 'data' | 'interface';

export interface MevoGeneralSettings {
  defaultProviderId: MarketDataProviderId;
  defaultSymbol: string;
  defaultTimeframe: Timeframe;
  defaultChartType: ChartType;
  defaultWorkspaceId: string | null;
  restoreLastWorkspace: boolean;
}

export interface MevoBehaviourSettings {
  defaultAutoScale: boolean;
  defaultLogScale: boolean;
  defaultViewCount: number;
  defaultShowVP: boolean;
  defaultShowSessions: boolean;
  defaultShowStructure: boolean;
  defaultShowDrawings: boolean;
  defaultSync: SyncState;
}

export interface MevoDataSettings {
  historyLoadDepth: 'standard' | 'deep-archive' | 'rest-only';
  showDataFreshness: boolean;
  showDataQualityFlags: boolean;
  preferredResamplingLabel: boolean;
}

export interface MevoInterfaceSettings {
  defaultRightCollapsed: boolean;
  defaultBottomCollapsed: boolean;
  defaultRightTab: RightTab;
  defaultBottomTab: BottomTab;
  defaultRightWidth: number;
  defaultBottomHeight: number;
  preferredStartupLayout: LayoutCount;
}

export interface MevoSettings {
  schemaVersion: 1;
  general: MevoGeneralSettings;
  appearance: ChartAppearancePrefs;
  behaviour: MevoBehaviourSettings;
  data: MevoDataSettings;
  interface: MevoInterfaceSettings;
}

export interface ResolvedChartPreferences {
  appearance: ChartAppearancePrefs;
  autoScale: boolean;
  logScale: boolean;
  viewCount: number;
  showVP: boolean;
  showSessions: boolean;
  showStructure: boolean;
  showDrawings: boolean;
  showDataFreshness: boolean;
  showDataQualityFlags: boolean;
  preferredResamplingLabel: boolean;
}

export interface ChartPerfEntry {
  chartId: string;
  lastRenderMs: number;
  avgRenderMs: number;
  lastIndicatorMs: number;
  cacheHits: number;
  cacheMisses: number;
  barCount: number;
  renderCount: number;
  updatedAtMs: number;
}

export interface PerfDiagnosticsSnapshot {
  visibleChartCount: number;
  subscriptionCount: number;
  totalLastRenderMs: number;
  totalIndicatorMs: number;
  rafScheduledCount: number;
  rafExecutedCount: number;
  cacheEntries: number;
  cacheHitsTotal: number;
  cacheMissesTotal: number;
  charts: Record<string, ChartPerfEntry>;
}

export interface ProposedAction {
  type: 'alert';
  title: string;
  status: 'Pending Approval' | 'Completed' | 'Rejected' | 'Cancelled';
  price: number;
  rationale: string;
  guard: string;
  ticket?: string;
}

export interface ConnectedAiModel {
  id: string;
  label: string;
  shortLabel: string;
  provider: string;
  tier: 'reasoning' | 'balanced' | 'fast';
  badge: string;
  description: string;
  connected: boolean;
}

export interface AiMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  status: 'complete' | 'interrupted' | 'error';
  streaming?: boolean;
  toolUsed?: string | null;
  isContext?: boolean;
  label?: string;
  summaryText?: string;
  fullText?: string;
  displayMode?: 'summary' | 'full';
  proposedAction?: ProposedAction | null;
}

export interface AiConversation {
  id: string;
  title: string;
  symbol: string;
  updatedAt: string;
  messages: AiMessage[];
}

export interface AiAttachment {
  name: string;
  size: number;
  chars: number;
  content?: string;
}

// Quantitative Research & Institutional Intelligence Types
export interface SwingPoint {
  index: number;
  t: number;
  price: number;
  kind: 'HIGH' | 'LOW';
  label: 'HH' | 'LH' | 'HL' | 'LL' | 'H' | 'L';
}

export interface StructureEvent {
  index: number;
  t: number;
  type: 'BOS' | 'CHoCH' | 'MSS' | 'BREAKOUT' | 'FALSE_BREAKOUT';
  direction: 'BULLISH' | 'BEARISH';
  level: number;
  brokenSwingIndex: number;
  evidence: string;
}

export interface PriceZone {
  id: string;
  kind: 'SUPPORT' | 'RESISTANCE' | 'SUPPLY' | 'DEMAND' | 'LIQUIDITY';
  low: number;
  high: number;
  mid: number;
  startIndex: number;
  endIndex: number;
  touches: number;
  swept: boolean;
}

export interface FairValueGap {
  index: number;
  t: number;
  direction: 'BULLISH' | 'BEARISH';
  low: number;
  high: number;
  mitigated: boolean;
  mitigationIndex: number | null;
}

export interface OrderBlock {
  index: number;
  t: number;
  direction: 'BULLISH' | 'BEARISH';
  low: number;
  high: number;
  mitigated: boolean;
}

export interface VolumeProfileBin {
  low: number;
  high: number;
  mid: number;
  totalVolume: number;
  buyVolume: number;
  sellVolume: number;
}

export interface VolumeProfileResult {
  bins: VolumeProfileBin[];
  poc: number;
  vah: number;
  val: number;
  totalVolume: number;
  valueAreaVolume: number;
  distributionMethod: 'range-weighted';
}

export interface MarketStructureReport {
  regime: 'BULLISH_TREND' | 'BEARISH_TREND' | 'CONSOLIDATION' | 'EXPANSION' | 'INSUFFICIENT_DATA';
  swings: SwingPoint[];
  events: StructureEvent[];
  zones: PriceZone[];
  fvgs: FairValueGap[];
  orderBlocks: OrderBlock[];
  fibAnchor: {
    high: number;
    low: number;
    direction: 'UPSWING' | 'DOWNSWING';
    levels: Array<{ ratio: number; price: number }>;
  } | null;
  compressionRatio: number | null;
  mtfConfluence?: string;
}

export interface MarketSessionInfo {
  timestampMs: number;
  utcIso: string;
  activeSessions: Array<'ASIA_TOKYO' | 'LONDON' | 'NEW_YORK' | 'LDN_NY_OVERLAP' | 'OFF_HOURS'>;
  primarySession: 'ASIA_TOKYO' | 'LONDON' | 'NEW_YORK' | 'LDN_NY_OVERLAP' | 'OFF_HOURS';
  newYorkLocalHour: number;
  londonLocalHour: number;
  tokyoLocalHour: number;
  isNewYorkDst: boolean;
  isLondonDst: boolean;
}

export interface DataIntegrityAudit {
  barCount: number;
  volumeClass: VolumeClass;
  expectedStepMs: number;
  gapIntervals: Array<{ afterIndex: number; fromTs: number; toTs: number; missingCount: number }>;
  totalMissingBars: number;
  duplicateTimestamps: number;
  freshnessLagMs: number | null;
  latestSession: MarketSessionInfo | null;
}

export interface TpoProfileResult {
  sessionStartMs: number;
  sessionEndMs?: number;
  sessionTimezone?: string;
  sessionStartHour?: number;
  sessionStartMinute?: number;
  sessionLabel?: string;
  sourceBarStepMs?: number;
  isExact30m?: boolean;
  expectedBarsPerBracket?: number;
  ibBracket0Coverage?: { present: number; expected: number; complete: boolean };
  ibBracket1Coverage?: { present: number; expected: number; complete: boolean };
  missingIbBarCount?: number;
  status?: 'COMPLETE' | 'PARTIAL_IB' | 'NO_IB';
  note?: string;
  ibHigh: number;
  ibLow: number;
  tpoPoc: number;
  tpoVah: number;
  tpoVal: number;
  rangeExtension: 'UP' | 'DOWN' | 'BOTH' | 'NONE';
  amtState: 'BALANCED_ROTATION' | 'IMBALANCED_TREND_UP' | 'IMBALANCED_TREND_DOWN';
  singlePrintCount: number;
  bracketCount: number;
}

export interface KernelPatternHit {
  pattern: 'DOUBLE_BOTTOM' | 'DOUBLE_TOP' | 'HEAD_AND_SHOULDERS' | 'INV_HEAD_AND_SHOULDERS' | 'COMPRESSION_TRIANGLE';
  startIndex: number;
  endIndex: number;
  direction: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  neckline: number | null;
  evidence: string;
}

export interface RegimeClusterSummary {
  currentCluster: 'QUIET_MEAN_REVERTING' | 'TRENDING_EXPANSION' | 'HIGH_VOL_CHOP';
  clusterCounts: Record<'QUIET_MEAN_REVERTING' | 'TRENDING_EXPANSION' | 'HIGH_VOL_CHOP', number>;
  directionalBrierScore: number | null;
  patterns: KernelPatternHit[];
}

export interface QuantStatsReport {
  sampleSize: number;
  meanReturnPct: number | null;
  stdDevPct: number | null;
  tStatistic: number | null;
  twoSidedPValue: number | null;
  skewness: number | null;
  excessKurtosis: number | null;
  linearSlopePerBar: number | null;
  linearRSquared: number | null;
  parkinsonVolPct: number | null;
  ewmaVolPct: number | null;
  volatilityRegime: 'QUIET' | 'NORMAL' | 'ELEVATED' | 'EXTREME' | 'INSUFFICIENT_DATA';
  latestReturnZScore: number | null;
  anomalousBarIndices: number[];
  bayesianBullPosterior: number | null;
  empiricalUpRate: number | null;
  mlClustering?: RegimeClusterSummary | null;
}

export interface StrategyMetrics {
  trades: number;
  winRatePct: number;
  profitFactor: number | null;
  expectancyR: number;
  totalReturnPct: number;
  maxDrawdownPct: number;
  sharpeApprox: number | null;
  avgHoldingBars: number;
}

export interface StrategySweepEntry {
  label: string;
  fastPeriod: number;
  slowPeriod: number;
  atrStopMult: number;
  oosTrades: number;
  oosReturnPct: number;
  oosExpectancyR: number;
}

export interface BacktestReport {
  strategyName: string;
  evaluationMode?: 'walk-forward-evaluation' | 'walk-forward-optimization';
  parameterSweepScope?: 'sensitivity-only-oos';
  methodologyNote?: string;
  limitations?: string[];
  assumptions: {
    commissionBpsPerSide: number;
    slippageBpsPerSide: number;
    spreadBps: number;
    executionTiming: 'next-bar-open';
    lookaheadProtected: true;
  };
  inSample: StrategyMetrics;
  outOfSample: StrategyMetrics;
  walkForwardWindows: Array<{
    fold: number;
    trainRange: [number, number];
    testRange: [number, number];
    trainReturnPct: number;
    trainTrades?: number;
    testReturnPct: number;
    testTrades: number;
    testWinRatePct: number;
    selectedParams?: {
      fastEma: number;
      slowEma: number;
      atrStopMult: number;
    };
  }>;
  parameterSweep?: StrategySweepEntry[];
  regimeComparison?: {
    trendingExpansion: StrategyMetrics;
    rangingCompression: StrategyMetrics;
  };
  auditFlags: string[];
  hasLookaheadBias: boolean;
  isOverfitRisk: boolean;
}

export interface SpecialistAgentReport {
  agent:
    | 'Chart Intelligence'
    | 'Market Structure'
    | 'Order Flow & Volume'
    | 'Indicator Engineering'
    | 'Strategy Research'
    | 'Quantitative Mathematics'
    | 'Chart Rendering'
    | 'Validation & Quality';
  status: 'VERIFIED' | 'CAUTION' | 'INSUFFICIENT_DATA';
  findings: string[];
  metrics: Record<string, string | number | null>;
}

export interface QuantAnalysisReport {
  symbol: string;
  timeframe: Timeframe;
  marketType: MarketType;
  sampleBars: number;
  dataQuality: {
    missingBarsDetected: number;
    incompleteTrailingBar: boolean;
    volumeProvenance: string;
    timestampUnit: string;
    integrityAudit?: DataIntegrityAudit;
  };
  structure: MarketStructureReport;
  stats: QuantStatsReport;
  volumeProfile: VolumeProfileResult | null;
  tpoProfile?: TpoProfileResult | null;
  backtest: BacktestReport | null;
  specialists: SpecialistAgentReport[];
  validationChallenges: string[];
}
