export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1D' | '1W';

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
  name: string;
  assetClass: 'Crypto' | 'Commodities' | 'FX' | 'Indices' | 'Equities';
  exchange: string;
  base: number;
  dec: number;
  vol: number;
}

export interface Bar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  buyVol: number;
  sellVol: number;
  delta: number;
}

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
}

export interface AdapterMeta {
  provider: string;
  exchange: string;
  status: string;
  hasL2: boolean;
  hasFootprint: boolean;
  resolution: string;
  timestamp: string | null;
}

export interface IndicatorConfig {
  uid: string;
  id: string;
  period: number;
  color: string;
  width: number;
  visible: boolean;
}

export interface IndicatorMeta {
  id: string;
  name: string;
  full: string;
  cat: 'Trend' | 'Volume' | 'Volatility' | 'Structure' | 'Momentum';
  overlay: boolean;
  period: number;
  color: string;
}

export interface DrawingObject {
  id: number;
  tool: DrawingTool;
  i1: number;
  p1: number;
  i2: number;
  p2: number;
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

export interface ChartConfig {
  id: string;
  symbol: string;
  tf: Timeframe;
  type: ChartType;
  logScale: boolean;
  autoScale: boolean;
  scaleMult?: number;
  viewCount: number;
  offset: number;
  compareSym: string | null;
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
