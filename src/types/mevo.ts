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

export type MarketType =
  | 'spot'
  | 'usdm'
  | 'coinm'
  | 'forex'
  | 'equity'
  | 'etf'
  | 'index'
  | 'commodity'
  | 'synthetic'
  | 'csv';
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
  | 'step'
  | 'hl'
  | 'line-markers'
  | 'heikin'
  | 'renko'
  | 'range'
  | 'linebreak'
  | 'kagi'
  | 'pnf';

export type DrawingTool =
  | 'cursor'
  | 'eraser'
  // Trend & Line Tools
  | 'trend'
  | 'ext_trend'
  | 'ray'
  | 'info_line'
  | 'trend_angle'
  | 'crossline'
  | 'parallel_channel'
  | 'disjoint_channel'
  | 'flat_top_bottom'
  | 'hray'
  | 'vray'
  | 'hline'
  | 'ext_hline'
  | 'vline'
  | 'ext_vline'
  | 'regression_channel'
  | 'measure'
  // Geometric Shapes
  | 'rect'
  | 'rotated_rect'
  | 'path'
  | 'circle'
  | 'ellipse'
  | 'triangle'
  | 'polygon'
  | 'polyline'
  // Annotation Tools
  | 'brush'
  | 'highlighter'
  | 'arrow'
  | 'arrow_marker'
  | 'arrow_mark_up'
  | 'arrow_mark_down'
  | 'callout'
  | 'text'
  | 'anchored_text'
  | 'price_label'
  | 'note'
  | 'price_note'
  | 'pin'
  | 'comment'
  // Fibonacci, Gann & Pitchfork Tools
  | 'fib'
  | 'fib_ext'
  | 'fib_proj'
  | 'fib_channel'
  | 'fib_fan'
  | 'fib_arcs'
  | 'fib_time'
  | 'fib_time_trend'
  | 'fib_circles'
  | 'fib_spiral'
  | 'fib_wedge'
  | 'pitchfork'
  | 'schiff_pitchfork'
  | 'mod_schiff_pitchfork'
  | 'pitchfan'
  | 'gann_fan'
  | 'gann_box'
  // Pattern Tools
  | 'xabcd_pattern'
  | 'cypher_pattern'
  | 'head_shoulders'
  | 'abcd_pattern'
  | 'three_drives_pattern'
  | 'elliott_impulse'
  | 'elliott_correction'
  | 'elliott_triangle'
  | 'elliott_double_combo'
  | 'elliott_triple_combo'
  | 'cyclic_lines'
  // Forecasting & Measurement Tools
  | 'long_pos'
  | 'short_pos'
  | 'position_forecast'
  | 'bar_pattern'
  | 'ghost_feed'
  | 'sector'
  | 'anchored_vwap'
  | 'fixed_range_vp'
  | 'anchored_vp'
  // Rich Annotation Tools
  | 'table'
  | 'signpost'
  | 'flag_mark'
  | 'image';

export type DrawingLineStyle = 'solid' | 'dashed' | 'dotted';
export type DrawingTextAlign = 'left' | 'center' | 'right';
export type DrawingLabelPlacement = 'left' | 'center' | 'right' | 'top' | 'bottom';
export type MagnetMode = 'off' | 'weak' | 'strong';
export type SnapTarget = 'ohlc' | 'hl' | 'oc' | 'nearest' | 'anchors';
export type PriceScaleMode = 'normal' | 'log' | 'percent' | 'indexed100';

export interface DrawingAnchor {
  i: number;
  p: number;
  t?: number;
  interpolated?: boolean;
}

export interface FibLevelConfig {
  id: string;
  ratio: number;
  label?: string;
  color: string;
  lineStyle?: DrawingLineStyle;
  visible: boolean;
  labelPos?: 'left' | 'center' | 'right';
}

export interface FibTemplate {
  id: string;
  name: string;
  levels: FibLevelConfig[];
  extendRight?: boolean;
  showPrices?: boolean;
  isDefault?: boolean;
}

export interface DrawingVisibilityRules {
  timeframes?: Timeframe[] | 'all';
  minTfMs?: number;
  maxTfMs?: number;
  showOnAllSymbols?: boolean;
}

export interface DrawingGroup {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  collapsed?: boolean;
}

export interface ScaleConfig {
  mode: PriceScaleMode;
  inverted: boolean;
  autoScale: boolean;
  scaleMult: number;
  manualMin?: number | null;
  manualMax?: number | null;
  visible: boolean;
  topMarginPct: number;
  bottomMarginPct: number;
  independentOverlays?: boolean;
}

export interface TimeAxisConfig {
  timezone: string; // 'UTC' | 'local' | 'exchange' | IANA timezone string
  showTimeAxis: boolean;
  rightMarginBars: number;
  barSpacingPx?: number | null;
  showSessionSeparators: boolean;
}

export interface CustomSessionDef {
  id: string;
  name: string;
  startHour: number;
  startMinute: number;
  endHour: number;
  endMinute: number;
  timezone: string;
  color: string;
  enabled: boolean;
}

export interface SessionOverlayConfig {
  showAsia: boolean;
  showLondon: boolean;
  showNewYork: boolean;
  showSeparators: boolean;
  showOpenCloseMarkers: boolean;
  showPrevSessionHL: boolean;
  showPDHL: boolean;
  showPWHL: boolean;
  showPMHL: boolean;
  showOpeningRange: boolean;
  openingRangeMinutes: number;
  showInitialBalance: boolean;
  initialBalanceMinutes: number;
  shadeOpacity: number;
  customSessions: CustomSessionDef[];
}

export interface ChartTemplateRecord {
  id: string;
  name: string;
  schemaVersion: 1;
  createdAt: string;
  updatedAt: string;
  isDefault?: boolean;
  chartType: ChartType;
  appearance: Partial<ChartAppearancePrefs>;
  scaleConfig: Partial<ScaleConfig>;
  timeAxisConfig: Partial<TimeAxisConfig>;
  sessionConfig: Partial<SessionOverlayConfig>;
  indicators: IndicatorConfig[];
  showDrawings: boolean;
  showVP: boolean;
  showSessions: boolean;
  showStructure: boolean;
  showFootprint: boolean;
  footprintSettings?: Partial<FootprintSettings>;
}

export interface ShortcutBinding {
  id: string;
  label: string;
  category: 'Tools' | 'Edit' | 'Chart' | 'View';
  key: string; // e.g. 'Escape', 'Alt+t', 'Ctrl+z', 'Ctrl+Shift+z', '+'
  defaultKey: string;
}

export interface DrawingToolDefault {
  color: string;
  lineWidth: number;
  lineStyle: DrawingLineStyle;
  fillColor?: string;
  fillOpacity: number;
  textSize: number;
  textAlign: DrawingTextAlign;
  labelPlacement: DrawingLabelPlacement;
  showLabel: boolean;
  showPrice: boolean;
  showPercent: boolean;
  showCoords: boolean;
  extendLeft: boolean;
  extendRight: boolean;
}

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
  marketType: MarketType;
  baseAsset: string;
  quoteAsset: string;
  marginAsset?: string;
  contractType:
    | ContinuousContractType
    | 'SPOT'
    | 'DELIVERY'
    | 'SYNTHETIC'
    | 'IMPORTED'
    | 'FOREX'
    | 'EQUITY'
    | 'ETF'
    | 'INDEX'
    | 'COMMODITY'
    | 'UNRESOLVED';
  status: string;
  pricePrecision: number;
  quantityPrecision: number;
  tickSize?: number;
  exchange: string;
  onboardDate?: number;
  /** Optional multi-asset canonical MIC-namespaced ID (e.g. FX:EURUSD, XNYS:BHP, XLON:BHP) */
  canonicalId?: string;
  currency?: string;
  volumeUnit?: string;
  freshnessLabel?: 'live' | 'delayed' | 'end_of_day' | 'reference_rate' | 'demo' | 'unavailable';
  priceKind?: 'trade' | 'mid' | 'bid_ask' | 'central_bank_reference' | 'index_level' | 'synthetic_demo';
  isReferenceRateOnly?: boolean;
  storedBarCount?: number;
  lastUpdatedAtMs?: number | null;
  sector?: string;
  country?: string;
  marketOpenNow?: boolean;
  sessionLabel?: string;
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
  kind?: 'builtin' | 'mevo-script';
  scriptId?: string;
  scriptName?: string;
  scriptSource?: string;
  scriptLangVersion?: string;
  scriptOverlay?: boolean;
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
  /** Additional anchors for 3+ point tools (channels, pitchforks, triangle, fib_proj, polygon, polyline, brush) */
  points?: DrawingAnchor[];
  name?: string;
  groupId?: string | null;
  visible?: boolean;
  locked?: boolean;
  zIndex?: number;
  color?: string;
  fillColor?: string;
  fillOpacity?: number;
  lineWidth?: number;
  lineStyle?: DrawingLineStyle;
  text?: string;
  textSize?: number;
  textAlign?: DrawingTextAlign;
  labelPlacement?: DrawingLabelPlacement;
  showLabel?: boolean;
  showPrice?: boolean;
  showPercent?: boolean;
  showCoords?: boolean;
  extendLeft?: boolean;
  extendRight?: boolean;
  /** Fib custom levels & settings */
  fibLevels?: FibLevelConfig[];
  fibTemplateId?: string;
  /** Long/Short position parameters */
  stopPrice?: number;
  targetPrice?: number;
  /** Rotation angle in radians for rotated_rect */
  angle?: number;
  /** Visibility rules per timeframe / symbol */
  visibility?: DrawingVisibilityRules;
  /** True if any anchor was placed in extrapolated future space */
  usesInterpolatedTime?: boolean;
  /** Cloned relative OHLC snapshot for `bar_pattern` (never mutates market bars) */
  patternBars?: PatternBarOffset[];
  /** Synthetic projected candle offsets for `ghost_feed` (strictly isolated from market bars) */
  ghostBars?: PatternBarOffset[];
  ghostConfig?: { count: number; volatility: number; seed: number };
  /** Drawing-anchored volume profile options (`fixed_range_vp` / `anchored_vp`) */
  vpRows?: number;
  vpValueAreaPct?: number;
  /** Editable chart-anchored table state (`table`) */
  tableData?: DrawingTableData;
  /** Local uploaded data URL for `image` drawings (strictly validated image MIME, quota-capped) */
  imageDataUrl?: string;
  imageOpacity?: number;
  /** Reverse spiral winding direction for `fib_spiral` */
  spiralReverse?: boolean;
  /** Explicit provenance tag */
  createdAt?: number;
}

export interface PatternBarOffset {
  relIdx: number;
  dO: number;
  dH: number;
  dL: number;
  dC: number;
}

export interface DrawingTableData {
  rows: string[][];
  hasHeader?: boolean;
  widthPx?: number;
  rowHeightPx?: number;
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
  /** Total visible slots including right-side future margin */
  totalSlots?: number;
  rightMarginBars?: number;
  futureOffsetBars?: number;
  pMin: number;
  pMax: number;
  basePrice?: number;
  scaleMode?: PriceScaleMode;
  inverted?: boolean;
  stepX: number;
  barStepMs?: number;
  yToPx: (p: number) => number;
  pxToY: (y: number) => number;
  idxToX?: (barIdx: number) => number;
  xToIdx?: (x: number) => number;
  timeToX?: (ts: number) => number;
  xToTime?: (x: number) => { ts: number; barIdx: number; interpolated: boolean };
}

export interface ChartAppearancePrefs {
  bullColor: string;
  bearColor: string;
  bgColor: string;
  /** True when bgColor was explicitly selected by the user; false/undefined uses active theme gradient unless legacy non-default color. */
  bgColorIsCustom?: boolean;
  showGrid: boolean;
  priceDecimalsMode: 'auto' | 'fixed2' | 'fixed4' | 'fixed6';
  showTimeAxis: boolean;
  showMarkers: boolean;
  // Batch 4 Extended Styling (all optional for backward compatibility)
  candleOpacity?: number;
  wickUpColor?: string;
  wickDownColor?: string;
  borderUpColor?: string;
  borderDownColor?: string;
  gridColor?: string;
  gridStyle?: DrawingLineStyle;
  crosshairColor?: string;
  crosshairStyle?: DrawingLineStyle;
  axisTextColor?: string;
  showLastPriceLine?: boolean;
  showLastPriceLabel?: boolean;
  showPrevCloseLine?: boolean;
  showBidAskLines?: boolean;
  showWatermark?: boolean;
  watermarkText?: string;
  showTitle?: boolean;
  showStatusLine?: boolean;
  showAlertLines?: boolean;
  showAlertMarkers?: boolean;
  showEconomicEvents?: boolean;
  sessionShadeOpacity?: number;
  marginTopPct?: number;
  marginBottomPct?: number;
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
  /** Future whitespace offset scrolled beyond latest bar (bars) */
  futureOffsetBars?: number;
  compareSym: string | null;
  showStructure?: boolean;
  showFootprint?: boolean;
  footprintSettings?: Partial<FootprintSettings>;
  appearance?: Partial<ChartAppearancePrefs>;
  scaleConfig?: Partial<ScaleConfig>;
  timeAxisConfig?: Partial<TimeAxisConfig>;
  sessionConfig?: Partial<SessionOverlayConfig>;
  drawingGroups?: DrawingGroup[];
  selectedDrawingIds?: number[];
  indicators: IndicatorConfig[];
  drawings: DrawingObject[];
  tempDraw: DrawingObject | null;
  hoverBarIdx: number | null;
  hoverY?: number | null;
  hoverX?: number | null;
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
  | 'mevo-forex'
  | 'mevo-equities'
  | 'mevo-etfs'
  | 'mevo-indices'
  | 'mevo-commodities'
  | 'local-csv'
  | 'synthetic-demo';

export type DataProvenanceKind =
  | 'exchange-observed'
  | 'reference-rate'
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
  futureOffsetBars?: number;
  compareSym: string | null;
  showStructure: boolean;
  showFootprint?: boolean;
  footprintSettings?: Partial<FootprintSettings>;
  appearance?: Partial<ChartAppearancePrefs>;
  scaleConfig?: Partial<ScaleConfig>;
  timeAxisConfig?: Partial<TimeAxisConfig>;
  sessionConfig?: Partial<SessionOverlayConfig>;
  drawingGroups?: DrawingGroup[];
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

export type UiThemeId = 'modern' | 'legacy';

export interface MevoInterfaceSettings {
  uiTheme?: UiThemeId;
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
  alertDraft?: import('../engine/alerts/types').InstitutionalAlert;
  unsupportedClauses?: string[];
  validationErrors?: string[];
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

export type AiActionExecutionStatus =
  | 'requested'
  | 'validated'
  | 'executing'
  | 'applied'
  | 'partially_applied'
  | 'failed'
  | 'awaiting_clarification'
  | 'awaiting_approval'
  | 'cancelled';

export interface AiActionResultRecord {
  id: string;
  label: string;
  status: AiActionExecutionStatus;
  message: string;
  rawAction?: unknown;
  destructive?: boolean;
  verifiedState?: Record<string, unknown>;
}

export interface PendingClarificationCandidate {
  uid?: string;
  id?: string;
  name: string;
  kind?: string;
  type?: string;
  period?: number;
  color?: string;
  drawingId?: number;
  description?: string;
}

export interface PendingClarification {
  id: string;
  conversationId?: string;
  originalInstruction: string;
  question: string;
  operation:
    | 'remove_indicator'
    | 'add_drawing'
    | 'modify_indicator'
    | 'toggle_indicator'
    | 'remove_drawing'
    | 'general';
  candidates: PendingClarificationCandidate[];
  pendingParameters?: Record<string, unknown>;
  createdAtMs?: number;
  expiresAtMs?: number;
  chartContext?: {
    symbol?: string;
    timeframe?: string;
  };
  originatingRequestId?: string;
  originatingMessageId?: string;
  actionAuthorization?: AiActionAuthorizationContext | null;
  serverGrantToken?: string;
  grantId?: string;
  grantStatus?: 'signed' | 'unconfigured_secret' | 'not_applicable';
}

export type ActionLedgerStatus =
  | 'pending'
  | 'executing'
  | 'applied'
  | 'partially_completed'
  | 'failed'
  | 'rejected'
  | 'awaiting_clarification'
  | 'awaiting_approval'
  | 'cancelled';

export interface ActionLedgerEntry {
  requestId?: string;
  conversationId?: string;
  actionId: string;
  modelUsed?: string;
  toolName: string;
  targetChart?: {
    id?: string;
    symbol?: string;
    timeframe?: string;
  };
  targetObjectUid?: string;
  requestedOperation?: string;
  validationResult?: 'valid' | 'invalid' | 'needs_clarification' | 'needs_confirmation';
  status: ActionLedgerStatus;
  actualResult?: Record<string, unknown>;
  errorDetails?: string;
  timestamp: number;
  payload: unknown;
  detail?: string;
}

export type ConversationalIntentCategory =
  | 'general_conversation'
  | 'educational_explanation'
  | 'chart_inspection'
  | 'market_analysis'
  | 'historical_research'
  | 'comparison'
  | 'recommendation'
  | 'chart_mutation'
  | 'indicator_operation'
  | 'drawing_operation'
  | 'workspace_operation'
  | 'clarification'
  | 'approval'
  | 'correction'
  | 'cancellation'
  | 'compound_task';

export type CompoundSubtaskStatus =
  | 'pending'
  | 'in_progress'
  | 'completed'
  | 'awaiting_approval'
  | 'awaiting_clarification'
  | 'failed'
  | 'skipped'
  | 'cancelled';

export interface CompoundSubtaskRecord {
  id: string;
  order: number;
  action: string;
  kind?: string;
  readOnly: boolean;
  requiresMutation: boolean;
  approvalRequired: boolean;
  dependsOn: number[];
  status: CompoundSubtaskStatus;
  toolName?: string;
  resultSummary?: string;
  updatedAtMs?: number;
}

export interface TaskScopedParameterRecord {
  conversationId: string;
  taskId: string;
  operation?: string;
  targetObject?: string;
  symbol?: string;
  timeframe?: string;
  parameters: Record<string, unknown>;
  createdAtMs: number;
  updatedAtMs: number;
  expiresAtMs: number;
}

export interface SemanticInterpretation {
  primaryIntent:
    | 'chart_action'
    | 'modify_indicator'
    | 'draw_object'
    | 'create_alert'
    | 'open_module'
    | 'script_or_strategy'
    | 'follow_up_clarification'
    | 'follow_up_correction'
    | 'explain'
    | 'analyze';
  conversationalIntent?: ConversationalIntentCategory;
  secondaryIntents?: ConversationalIntentCategory[];
  originalPrompt?: string;
  normalizedMeaning?: string;
  requiresChartMutation: boolean;
  requiresToolCall: boolean;
  shouldClarify: boolean;
  readOnlyIntent?: boolean;
  ambiguousReferences: string[];
  targetObjects: string[];
  requestedOperations: string[];
  targetChartOrWorkspace?: {
    symbol?: string;
    timeframe?: string;
    workspaceAction?: string;
  };
  requestedParameters?: Record<string, unknown>;
  inheritedReferences?: string[];
  subtaskDependencies?: Array<{
    id?: string;
    order: number;
    action: string;
    kind?: string;
    readOnly: boolean;
    requiresMutation?: boolean;
    approvalRequired?: boolean;
    dependsOn: number[];
    status?: CompoundSubtaskStatus;
    toolName?: string;
    resultSummary?: string;
  }>;
  confidence: number;
  reasoningSummary: string;
}

export interface ToolResultStepPayload {
  callId: string;
  name: string;
  status: 'applied' | 'partially_applied' | 'failed' | 'awaiting_approval' | 'awaiting_clarification' | 'inspected';
  ok: boolean;
  summary: string;
  result: Record<string, unknown>;
}

/** Batch 3 Prep Contract: Voice / Audio Session Turn Metadata (no audio streaming implemented in Batch 2) */
export interface VoiceSessionTurnInput {
  inputModality: 'text' | 'voice_transcript';
  transcriptConfidence?: number;
  bargeInInterrupted?: boolean;
  spokenResponseStyle?: 'concise' | 'detailed';
}

/** Batch 3 Prep Contract: Knowledge Centre / RAG Source Reference */
export interface KnowledgeRetrievalRef {
  sourceId: string;
  title: string;
  category: 'documentation' | 'strategy_playbook' | 'quant_note' | 'journal_lesson';
  relevanceScore?: number;
}

/** Batch 3: Grounded RAG Citation & Evidence Summary attached to AI responses */
export interface AiKnowledgeCitation {
  entryId: string;
  title: string;
  domain: string;
  score: number;
  sourceIds: string[];
  sourceNames: string[];
  relatedIndicatorIds?: string[];
  mevoNote?: string;
}

export interface AiKnowledgeContextSummary {
  primarySpecialist: string;
  primarySpecialistId?: string;
  coordinatedWithSkillId?: string;
  specialistAlignmentStatus?: 'aligned' | 'supplemented' | 'fallback';
  secondarySpecialists: string[];
  evidenceLevel:
    | 'Strongly supported'
    | 'Partially supported'
    | 'Interpretative'
    | 'Unsupported or unavailable';
  evidenceBasis: string;
  prioritizedDomains: string[];
  citations: AiKnowledgeCitation[];
  cacheHit?: boolean;
}

export interface AiSkillPlanSummary {
  planId: string;
  registryVersion: string;
  primarySkillId: string;
  primarySkillName: string;
  supportingSkillIds: string[];
  auditorAttached: boolean;
  resolvedKnowledgeDomains: string[];
  actionFastPath: boolean;
  allocatedChars: number;
  requiredChars?: number;
  renderedChars?: number;
  wasTruncated?: boolean;
  excludedOptionalSkillSections?: string[];
  routingReason: string;
  routingConfidence?: 'high' | 'medium' | 'low';
  needsRoutingClarification?: boolean;
  routingClarificationReason?: string;
  routingSignals?: string[];
  isVoiceNormalized?: boolean;
  selfCorrectionApplied?: boolean;
  planStatus?: 'complete' | 'error' | 'clarification_required';
  planningError?: string;
  unsatisfiableBudget?: boolean;
  prunedOptionalSkillsCount?: number;
}

export interface AiActionAuthorizationContext {
  planId: string;
  planStatus: 'complete' | 'error' | 'clarification_required';
  planValid: boolean;
  planningError?: string;
  primarySkillId: string;
  activatedSkillIds: string[];
  toolMode: 'native_tools' | 'readonly_tools' | 'clarification_tools' | 'structured_fallback';
  permittedExecutionToolNames: string[];
  suppressedToolNames: string[];
  isReadOnlyQuestion: boolean;
  isClarificationTurn: boolean;
  isStrategyResearchTurn?: boolean;
  requiresClarification: boolean;
  conversationId?: string;
  pendingClarificationId?: string;
  originatingRequestId?: string;
  originatingMessageId?: string;
  originatingChartSymbol?: string;
  originatingChartTimeframe?: string;
  originatingPermittedToolNames?: string[];
  resolvedOperation?: string;
  resolvedFromPendingClarificationId?: string;
  resolvedAtMs?: number;
  isResolvedClarification?: boolean;
  serverProvenanceVerified?: boolean;
  serverGrantId?: string;
  serverExecutionGrantId?: string;
  serverActionDigest?: string;
  boundActionCanonical?: string;
  boundTargetUid?: string;
  boundDrawingId?: number;
  boundIndicatorId?: string;
  executionGrantToken?: string;
  replayScope?: 'single-instance-memory' | 'shared-external';
}

export interface AiAuditorStatisticalDetails {
  testMethod: string;
  alpha: number;
  pValue?: number;
  sampleSize?: number;
  independentObservations?: number;
  effectSize?: number;
  statistic?: number;
  interpretation: 'significant_at_alpha' | 'not_significant_at_alpha' | 'inconclusive';
  caveats: string[];
}

export interface AiAuditorChallengeSummary {
  code: string;
  severity: 'info' | 'warning' | 'blocker';
  summary: string;
  userFacingLabel?: string;
  userFacingExplanation?: string;
  statisticalDetails?: AiAuditorStatisticalDetails;
  affectedSkillIds: string[];
}

export interface AiCapabilityReadinessSummaryCounts {
  configuredCount: number;
  activatedCount: number;
  executionAttemptCount: number;
  executedCount: number;
  completedCount: number;
  validatedDeterministicCount: number;
  partiallyCompletedCount: number;
  challengedCount: number;
  failedCount: number;
  unavailableCount: number;
  insufficientDataCount: number;
  awaitingInputCount: number;
  notExecutedCount: number;
  inactiveCount: number;
}

export interface AiSkillReadinessEntry {
  skillId: string;
  skillName: string;
  available: boolean;
  activated: boolean;
  executionState: string;
  executionBackingKind: string;
  evidenceSupportLevel:
    | 'Strongly supported'
    | 'Partially supported'
    | 'Interpretative'
    | 'Unsupported or unavailable'
    | 'Not assessed';
  evidenceBasis?: string;
  validationStatus: string;
  isSharedEvidence: boolean;
  originatingSpecialistId?: string;
  toolCallsAttempted?: number;
  toolCallsSucceeded?: number;
  toolCallsFailed?: number;
  knownGaps: string[];
}

export interface AiCapabilityReadinessSnapshot {
  planId: string;
  requestId?: string;
  primarySkillId: string;
  requestEvidenceSupportLevel?:
    | 'Strongly supported'
    | 'Partially supported'
    | 'Interpretative'
    | 'Unsupported or unavailable';
  routingConfidence?: 'high' | 'medium' | 'low';
  needsRoutingClarification?: boolean;
  entries: AiSkillReadinessEntry[];
  summaryCounts: AiCapabilityReadinessSummaryCounts;
  summaryNote: string;
  updatedAtMs?: number;
}

/** Batch 3 Prep Contract: Structured AI Evaluation & Fine-Tuning Telemetry Record */
export interface AiEvaluationRecord {
  requestId: string;
  conversationId?: string;
  modelUsed: string;
  failoverOccurred?: boolean;
  interpretationIntent?: SemanticInterpretation['primaryIntent'];
  interpreterSource?: 'gemini_structured' | 'deterministic_fallback';
  usedStructuredInterpreter?: boolean;
  interpreterFallbackReason?: string;
  interpreterConsistencyAdjusted?: boolean;
  primarySkillId?: string;
  activatedSkillCount?: number;
  toolCallCount: number;
  appliedCount: number;
  failedCount: number;
  latencyMs: number;
}

export interface ConversationExecutedActionSummary {
  actionId: string;
  fingerprint: string;
  toolName: string;
  targetObjectUid?: string;
  targetId?: string;
  status: ActionLedgerStatus;
  summary: string;
  parameters?: Record<string, unknown>;
  timestamp: number;
}

export interface ConversationCorrectionRecord {
  timestamp: number;
  userText: string;
  resolvedToolName: string;
  targetObjectUid?: string;
  updatedParameters?: Record<string, unknown>;
}

export type DialogueFollowUpIntent =
  | 'continue_task'
  | 'confirm_proposal'
  | 'answer_pending_question'
  | 'select_option'
  | 'reject_proposal'
  | 'revise_instruction'
  | 'cancel_task'
  | 'request_next_step'
  | 'repeat_or_explain'
  | 'new_request'
  | 'ambiguous_intent';

export type DialogueConfidenceBand = 'high' | 'medium' | 'low';

export type DialogueAuthorizationScope =
  | 'explanation'
  | 'research_task'
  | 'workflow_step'
  | 'chart_modification'
  | 'destructive_action'
  | 'none';

export interface DialogueOptionItem {
  index: number;
  label: string;
  description?: string;
  objectUid?: string;
  objectId?: string;
  objectKind?: 'indicator' | 'drawing' | 'option';
}

export interface ConversationDialogueState {
  conversationId: string;
  taskStatus: 'idle' | 'active' | 'awaiting_decision' | 'completed' | 'cancelled';
  activeTask?: string;
  pendingQuestion?: string;
  pendingDecision?: string;
  pendingOptions: DialogueOptionItem[];
  lastUserInstruction?: string;
  lastAssistantProposal?: string;
  currentWorkflowStage?: string;
  lastCompletedStep?: string;
  unresolvedClarification?: PendingClarification | null;
  pendingActionReferences: string[];
  conversationConstraints: string[];
  presentedChartItems: DialogueOptionItem[];
  proposalTimestampMs?: number;
  expiresAtMs?: number;
  updatedAtMs: number;
}

export interface DialogueResolutionDecision {
  intent: DialogueFollowUpIntent;
  conversationalIntent?: ConversationalIntentCategory;
  confidence: DialogueConfidenceBand;
  authorizationScope: DialogueAuthorizationScope;
  requiresExplicitApproval: boolean;
  /** Always false for chart_modification / destructive_action — conversational intent never bypasses server/approval gates. */
  canAutoAuthorizeExecution: boolean;
  shouldRespondLocally: boolean;
  clarificationMessage?: string;
  enrichedPrompt?: string;
  selectedOption?: DialogueOptionItem;
  resolvedChartTarget?: {
    uid?: string;
    id?: string;
    label: string;
    kind: 'indicator' | 'drawing';
  };
  preservedConstraints: string[];
  revisedParameters?: Record<string, unknown>;
  inheritedParameters?: Record<string, unknown>;
  reason: string;
  nextDialogueState: ConversationDialogueState;
}

export interface ConversationMemoryRecord {
  conversationId: string;
  activeSymbol?: string;
  activeTimeframe?: string;
  summary?: string;
  chartRefs: {
    lastIndicatorUid?: string;
    lastIndicatorId?: string;
    lastModifiedIndicator?: {
      uid?: string;
      id: string;
      name?: string;
      period?: number;
      color?: string;
      width?: number;
      visible?: boolean;
      updatedAtMs: number;
    };
    lastDrawingId?: number;
    lastDrawingTool?: DrawingTool;
    lastDrawingLabel?: string;
    lastReferencedObjectLabel?: string;
  };
  lastInspectedObject?: {
    kind: 'indicator' | 'drawing' | 'chart';
    uid?: string;
    id?: string;
    drawingId?: number;
    tool?: DrawingTool;
    symbol?: string;
    timeframe?: string;
    label: string;
    updatedAtMs: number;
  };
  lastRequestedParameters?: Record<string, unknown>;
  lastRequestedParameterContext?: TaskScopedParameterRecord | null;
  incompleteCompoundTask?: {
    taskId?: string;
    conversationId?: string;
    symbol?: string;
    timeframe?: string;
    taskText: string;
    status?: CompoundSubtaskStatus;
    subtasks?: CompoundSubtaskRecord[];
    completedClauses: string[];
    remainingClauses: string[];
    createdAtMs?: number;
    expiresAtMs?: number;
    updatedAtMs: number;
  } | null;
  pendingClarification: PendingClarification | null;
  dialogueState?: ConversationDialogueState;
  executedActions: ConversationExecutedActionSummary[];
  completedActionIds: string[];
  previousCorrections: ConversationCorrectionRecord[];
  voiceTurnContext?: VoiceSessionTurnInput;
  knowledgeRefs?: KnowledgeRetrievalRef[];
  activeSkillPlan?: AiSkillPlanSummary;
  updatedAtMs: number;
}

export interface AiMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  status: 'complete' | 'interrupted' | 'error';
  staleSuppressed?: boolean;
  streaming?: boolean;
  toolUsed?: string | null;
  startedAtMs?: number;
  workedMs?: number;
  chartUpdated?: boolean;
  processNotes?: string[];
  actionResults?: AiActionResultRecord[];
  pendingClarification?: PendingClarification | null;
  actionLedger?: ActionLedgerEntry[];
  modelUsed?: string;
  failoverInfo?: {
    fromModel: string;
    toModel: string;
    reason: string;
  } | null;
  knowledgeContext?: AiKnowledgeContextSummary | null;
  skillPlan?: AiSkillPlanSummary | null;
  capabilityReadiness?: AiCapabilityReadinessSnapshot | null;
  actionAuthorization?: AiActionAuthorizationContext | null;
  auditorChallenges?: AiAuditorChallengeSummary[];
  methodologyNote?: string;
  evaluationRecord?: AiEvaluationRecord;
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
  memory?: ConversationMemoryRecord;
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
  specialistId?: string;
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
    liveDepthAvailable?: boolean;
    orderFlowAvailable?: boolean;
    isDemoSample?: boolean;
    isDelayedOrEod?: boolean;
    repaintWarnings?: string[];
    hasLookaheadBias?: boolean;
  };
  structure: MarketStructureReport;
  stats: QuantStatsReport;
  volumeProfile: VolumeProfileResult | null;
  tpoProfile?: TpoProfileResult | null;
  backtest: BacktestReport | null;
  specialists: SpecialistAgentReport[];
  validationChallenges: string[];
}

// ============================================================
// Batch 2: Institutional Order Flow, Footprint, DOM & Liquidity Types
// ============================================================

export type OrderFlowConnectionState =
  | 'live-sync'
  | 'historical'
  | 'incomplete'
  | 'reconnecting'
  | 'stale'
  | 'synthetic'
  | 'unsupported';

export interface OrderFlowDataQuality {
  exchange: string;
  marketType: MarketType;
  symbol: string;
  dataSource: string;
  eventTimeMs: number | null;
  receiptTimeMs: number | null;
  classification: 'historical' | 'live' | 'mixed' | 'synthetic' | 'unavailable';
  aggregationMethod: string;
  completeness: 'complete' | 'partial' | 'incomplete' | 'unavailable';
  coveragePct?: number | null;
  lastUpdateMs: number | null;
  connectionState: OrderFlowConnectionState;
  isSynthetic: boolean;
  notes: string[];
}

export interface NormalizedTrade {
  id: number;
  firstTradeId?: number;
  lastTradeId?: number;
  symbol: string;
  marketType: MarketType;
  exchange: string;
  price: number;
  qty: number;
  quoteValue: number;
  eventTimeMs: number;
  receiptTimeMs: number;
  /** buyerIsMaker=true => Seller-initiated ('SELL'); buyerIsMaker=false => Buyer-initiated ('BUY') */
  aggressorSide: 'BUY' | 'SELL';
  buyerIsMaker: boolean;
  source: 'binance-aggtrades-rest' | 'binance-aggtrades-ws' | 'synthetic-demo';
  isSynthetic: boolean;
}

export type FootprintMode = 'bid-ask' | 'bid-ask-vol' | 'volume' | 'delta' | 'delta-pct';

export interface FootprintSettings {
  mode: FootprintMode;
  tickMultiplier: number;
  imbalanceRatio: number;
  minVolumeFilter: number;
  minLevelImbalanceVol: number;
  stackedRunLength: number;
  colorIntensity: number;
  showText: boolean;
  showPoc: boolean;
  showValueArea: boolean;
  showImbalances: boolean;
  candleWidthPx: number;
  candleSpacingPx: number;
  valueAreaPct: number;
  sessionFilter: 'all' | 'utc-today';
}

export interface FootprintPriceLevel {
  price: number;
  bidVol: number;
  askVol: number;
  totalVol: number;
  delta: number;
  deltaPct: number;
  vwap: number;
  tradeCount: number;
  imbBuy: boolean;
  imbSell: boolean;
  stackedBuy: boolean;
  stackedSell: boolean;
  isPoc: boolean;
  inValueArea: boolean;
}

export interface FootprintBar {
  openTime: number;
  closeTime: number;
  levels: FootprintPriceLevel[];
  totalBidVol: number;
  totalAskVol: number;
  totalVol: number;
  totalDelta: number;
  deltaPct: number;
  pocPrice: number | null;
  vah: number | null;
  val: number | null;
  barImbalancePct: number;
  tradeCount: number;
  stackedBuyZones: number;
  stackedSellZones: number;
  coverageStatus: 'complete' | 'partial' | 'unavailable';
  quality: OrderFlowDataQuality;
}

export type CvdResetMode = 'none' | 'daily-utc' | 'exchange-session' | 'custom-session';

export interface CvdConfig {
  resetMode: CvdResetMode;
  customResetHourUtc: number;
  maPeriod: number;
  anomalyZThreshold: number;
  zLookback?: number;
}

export interface CvdPoint {
  t: number;
  barDelta: number;
  deltaPct: number;
  cvd: number;
  cvdMa: number | null;
  deltaMomentum: number;
  buyVol: number;
  sellVol: number;
  totalVol: number;
  deltaZScore: number | null;
  volumeZScore: number | null;
  isAnomaly: boolean;
  sessionBoundary: boolean;
  hasVerifiedDelta: boolean;
}

export interface DeltaDivergenceObs {
  startIndex: number;
  endIndex: number;
  startTimeMs: number;
  endTimeMs: number;
  kind: 'BULLISH_DIVERGENCE' | 'BEARISH_DIVERGENCE';
  observation: string;
  heuristicNote: string;
  priceDeltaPct: number;
  cvdChange: number;
}

export interface OrderFlowAnalyticsSummary {
  points: CvdPoint[];
  latestBarDelta: number | null;
  latestDeltaPct: number | null;
  cumulativeCvd: number | null;
  sessionCvd: number | null;
  dailyCvd: number | null;
  buyVolumeTotal: number;
  sellVolumeTotal: number;
  buySharePct: number | null;
  divergences: DeltaDivergenceObs[];
  anomalyIndices: number[];
  quality: OrderFlowDataQuality;
}

export type OrderFlowSignalKind =
  | 'BUY_IMBALANCE'
  | 'SELL_IMBALANCE'
  | 'STACKED_BUY_IMBALANCE'
  | 'STACKED_SELL_IMBALANCE'
  | 'UNUSUAL_VOLUME'
  | 'DELTA_PRICE_DIVERGENCE'
  | 'POTENTIAL_ABSORPTION'
  | 'POTENTIAL_EXHAUSTION'
  | 'VALUE_ACCEPTANCE'
  | 'PRICE_REJECTION';

export interface OrderFlowSignalItem {
  id: string;
  kind: OrderFlowSignalKind;
  direction: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  label: string;
  classification: 'OBSERVATION' | 'POTENTIAL_SIGNAL_HEURISTIC';
  timestampMs: number;
  price: number;
  barIndex: number;
  strength: number;
  ruleSummary: string;
  evidence: Record<string, string | number>;
}

export interface OrderFlowSignalsReport {
  signals: OrderFlowSignalItem[];
  quality: OrderFlowDataQuality;
  unavailableReason?: string;
}

export type OrderBookDepthMode =
  | 'incremental-sync'
  | 'snapshot-only'
  | 'partial-depth'
  | 'synthetic-demo'
  | 'unavailable';

export type OrderBookSyncStatus =
  | 'initializing'
  | 'synchronized'
  | 'resyncing'
  | 'stale'
  | 'snapshot'
  | 'synthetic'
  | 'unsupported';

export interface PriceDistanceDepthBand {
  bps: number;
  bidDepth: number;
  askDepth: number;
  imbalancePct: number;
}

export interface LiveOrderBookState {
  symbol: string;
  marketType: MarketType;
  exchange: string;
  tickSize: number;
  aggregationStep: number;
  mid: number;
  bestBid: number;
  bestAsk: number;
  spread: number;
  spreadBps: number;
  rawBids: OrderBookLevel[];
  rawAsks: OrderBookLevel[];
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  bidDepthTotal: number;
  askDepthTotal: number;
  depthImbalancePct: number;
  concentrationTop5BidPct: number;
  concentrationTop5AskPct: number;
  distanceBands: PriceDistanceDepthBand[];
  depthMode: OrderBookDepthMode;
  syncStatus: OrderBookSyncStatus;
  firstUpdateId: number | null;
  lastUpdateId: number | null;
  prevFinalUpdateId: number | null;
  eventTimeMs: number | null;
  receiptTimeMs: number | null;
  resyncCount: number;
  gapCount: number;
  lastError: string | null;
  quality: OrderFlowDataQuality;
}

export interface CapturedDepthSlice {
  id: string;
  seriesKey: string;
  symbol: string;
  marketType: MarketType;
  exchange: string;
  timestampMs: number;
  syncStatus: OrderBookSyncStatus;
  depthMode: OrderBookDepthMode;
  mid: number;
  bestBid: number;
  bestAsk: number;
  spread: number;
  bids: Array<[number, number]>;
  asks: Array<[number, number]>;
}

export interface LiquidityDeltaEvent {
  timestampMs: number;
  price: number;
  side: 'BID' | 'ASK';
  prevSize: number;
  nextSize: number;
  deltaSize: number;
  action: 'ADDITION' | 'CANCELLATION' | 'REDUCTION' | 'FILL_OR_MOVE';
}

export interface HeatmapCaptureConfig {
  enabled: boolean;
  sampleIntervalMs: number;
  retentionMinutes: number;
  maxSlicesPerSymbol: number;
  levelsPerSide: number;
}

export interface HeatmapCaptureStatus {
  seriesKey: string;
  isRecording: boolean;
  startedAtMs: number | null;
  sliceCount: number;
  oldestTs: number | null;
  newestTs: number | null;
  approxBytes: number;
  storageBackend: 'indexeddb' | 'memory-fallback';
  lastError: string | null;
}

export interface TapeFilterConfig {
  minQty: number;
  minValueUsd: number;
  side: 'ALL' | 'BUY' | 'SELL';
  windowMs: number;
  minPrice: number | null;
  maxPrice: number | null;
  sortBy: 'time-desc' | 'time-asc' | 'size-desc' | 'value-desc';
  largeTradeMult: number;
}

export interface EnrichedTapeEntry extends TapeEntry {
  quoteValue: number;
  firstTradeId?: number;
  lastTradeId?: number;
  aggCount: number;
  exchange: string;
  marketType: MarketType;
  source: string;
  isLargeReportedTrade: boolean;
}

export type VolumeProfileScope = 'visible' | 'session' | 'fixed' | 'developing';

export interface TradeVolumeProfileResult extends VolumeProfileResult {
  scope: VolumeProfileScope;
  method: 'trade-derived' | 'candle-range-weighted';
  isApproximate: boolean;
  tradeCount: number;
  valueAreaPct: number;
  tickGroupSize: number;
  developingPocSeries: Array<{ t: number; poc: number; vah: number; val: number }>;
  quality: OrderFlowDataQuality;
}

