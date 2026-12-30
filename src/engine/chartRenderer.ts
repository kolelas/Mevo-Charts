import type {
  Bar,
  ChartAppearancePrefs,
  ChartConfig,
  ChartGeometry,
  DrawingLineStyle,
  DrawingObject,
  FootprintBar,
  IndicatorConfig,
  LiveOrderBookState,
  MarketType,
  PriceScaleMode,
  SharedCrosshairState,
  SyncState,
} from '../types/mevo';
import type { ReplayEventMarker } from './replay/types';
import {
  calcKagi,
  calcLineBreak,
  calcPointAndFigure,
  calcRangeBarsWithMeta,
  calcRenkoWithMeta,
} from './chartTypes';
import { applyLineStyle, renderAllDrawings } from './drawings/renderer';
import { compileMevoScript, executeMevoScript, hashString } from './mevoscript/runtime';
import type { ScriptExecutionResult } from './mevoscript/types';
import {
  IND_CATALOG,
  calcADX,
  calcATR,
  calcAnchoredVWAP,
  calcBB,
  calcCCI,
  calcCompletedBlockPivots,
  calcDonchian,
  calcEMA,
  calcHMA,
  calcHeikinAshi,
  calcIchimoku,
  calcKAMA,
  calcMACD,
  calcMFI,
  calcOBV,
  calcRSI,
  calcSMA,
  calcSessionVWAP,
  calcStoch,
  calcSupertrend,
  calcVolumeProfile,
  calcWMA,
  computeSubPaneLayout,
  normalizeIndicatorId,
  resolveAnchoredVwapAnchor,
} from './indicators';
import { fmtPx, MarketDataAdapter, seriesKeyOf } from './marketData';
import { computeOrderFlowAnalytics } from './orderflow/cvdAndSignals';
import { aggregateFootprintBars, DEFAULT_FOOTPRINT_SETTINGS } from './orderflow/footprint';
import { computeBarsSignature, perfDiagnostics, sharedIndicatorCache } from './perfCache';
import { analyzeMarketStructure } from './quant/structure';
import {
  computeSessionOverlays,
  formatShortTzLabel,
  formatTimestampInTimezone,
  resolveEffectiveTimezone,
} from './sessions';
import { findNearestBarIndexByTimestamp } from './sync';
import { TF_MS } from './timeframes';
import type { ChartHoverState } from './transientStore';
import { canvasFont } from './typography';

export interface IndicatorBadge {
  name: string;
  val: string;
  color: string;
}

export interface SnapIndicatorState {
  x: number;
  y: number;
  label: string;
  interpolated?: boolean;
}

export interface ChartAlertLineOverlay {
  alertId: string;
  name: string;
  price: number;
  direction: 'above' | 'below' | 'neutral';
  status: 'active' | 'paused' | 'triggered';
  summary: string;
}

export interface ChartAlertMarkerOverlay {
  alertId: string;
  eventId: string;
  name: string;
  timeMs: number;
  price: number | null;
  priority: 'low' | 'medium' | 'high' | 'critical';
  summary: string;
}

export interface AlertOverlayHitbox {
  alertId: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  tooltip: string;
}

export interface ChartEconomicEventOverlay {
  id: string;
  title: string;
  country: string;
  currency?: string;
  impact: 'low' | 'medium' | 'high' | 'none';
  timestampMs: number;
  actual?: string | null;
  forecast?: string | null;
  previous?: string | null;
  unit?: string | null;
  surpriseDiff?: string;
  clusterCount?: number;
}

export interface EconomicEventHitbox {
  eventId: string;
  event: ChartEconomicEventOverlay;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  tooltip: string;
}

export type ChartReplayMarkerOverlay = ReplayEventMarker;

export interface ReplayMarkerHitbox {
  markerId: string;
  marker: ChartReplayMarkerOverlay;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  tooltip: string;
}

export interface ChartRenderResult {
  ohlcBar: Bar | null;
  lastBar?: Bar | null;
  isHistoricalHover?: boolean;
  badges: IndicatorBadge[];
  crosshairNoMatch?: boolean;
  transformedLabel?: string | null;
  timezoneLabel?: string;
  crosshairTs?: number | null;
  alertHitboxes?: AlertOverlayHitbox[];
  economicEventHitboxes?: EconomicEventHitbox[];
  replayMarkerHitboxes?: ReplayMarkerHitbox[];
  hiddenSubPaneCount?: number;
  hiddenSubPaneNames?: string[];
  geom?: ChartGeometry;
}

export interface ChartLayerCanvases {
  layer0: HTMLCanvasElement;
  layer1: HTMLCanvasElement;
  layer2: HTMLCanvasElement;
}

export interface DirtyLayers {
  layer0?: boolean;
  layer1?: boolean;
  layer2?: boolean;
}

export interface LayeredRenderOptions {
  showDrawings: boolean;
  showVP: boolean;
  showSessions: boolean;
  sync: SyncState;
  sharedCrosshair: SharedCrosshairState | null;
  appearance?: Partial<ChartAppearancePrefs>;
  selectedDrawingIds?: number[];
  hiddenGroupIds?: Set<string>;
  snapIndicator?: SnapIndicatorState | null;
  orderBook?: LiveOrderBookState | null;
  alertLines?: ChartAlertLineOverlay[];
  alertMarkers?: ChartAlertMarkerOverlay[];
  economicEvents?: ChartEconomicEventOverlay[];
  showEconomicEvents?: boolean;
  isReplayActive?: boolean;
  replayMarkers?: ChartReplayMarkerOverlay[];
  transientHover?: ChartHoverState | null;
  tempDraw?: DrawingObject | null;
}

function nowPerfMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.trim().replace('#', '');
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return `rgba(${r},${g},${b},${alpha})`;
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if ([r, g, b].every(Number.isFinite)) {
      return `rgba(${r},${g},${b},${alpha})`;
    }
  }
  return `rgba(46,196,182,${alpha})`;
}

function resolvePriceOverrideDec(mode: ChartAppearancePrefs['priceDecimalsMode'] | undefined): number | undefined {
  if (mode === 'fixed2') return 2;
  if (mode === 'fixed4') return 4;
  if (mode === 'fixed6') return 6;
  return undefined;
}

export interface PreparedChartData {
  w: number;
  h: number;
  dpr: number;
  app: Partial<ChartAppearancePrefs>;
  bullColor: string;
  bearColor: string;
  wickUpColor: string;
  wickDownColor: string;
  borderUpColor: string;
  borderDownColor: string;
  candleOpacity: number;
  customBg?: string;
  showGrid: boolean;
  gridColor: string;
  crosshairColor: string;
  crosshairStyle: DrawingLineStyle;
  axisTextColor: string;
  showLastPriceLine: boolean;
  showLastPriceLabel: boolean;
  showPrevCloseLine: boolean;
  showBidAskLines: boolean;
  showWatermark: boolean;
  showTimeAxis: boolean;
  showMarkers: boolean;
  overrideDec?: number;
  bullVolFill: string;
  bearVolFill: string;
  bullVpStrong: string;
  bullVpSoft: string;
  bearVpStrong: string;
  bearVpSoft: string;
  rawBarsEmpty: boolean;
  emptyNotice?: { title: string; subtitle: string; color: string };
  bars: Bar[];
  rawSig: string;
  barSig: string;
  transformedLabel: string | null;
  effMkt: MarketType;
  effectiveTimezone: string;
  timezoneLabel: string;
  stepMs: number;
  trades: any[];
  tradeQuality: any;
  tradesSig: string;
  subInds: IndicatorConfig[];
  hiddenSubInds: IndicatorConfig[];
  scaleMode: PriceScaleMode;
  scaleVisible: boolean;
  scaleInverted: boolean;
  autoScale: boolean;
  axisR: number;
  axisB: number;
  plotW: number;
  paneGap: number;
  eachSubH: number;
  totalSubH: number;
  mainH: number;
  rightMarginBars: number;
  futureOffsetBars: number;
  startIdx: number;
  endIdx: number;
  slice: Bar[];
  basePrice: number;
  totalSlots: number;
  pMin: number;
  pMax: number;
  vMax: number;
  yToPx: (p: number) => number;
  pxToY: (y: number) => number;
  stepX: number;
  iToX: (localIdx: number) => number;
  idxToX: (barIdx: number) => number;
  xToIdx: (x: number) => number;
  timeToX: (ts: number) => number;
  xToTime: (x: number) => { ts: number; barIdx: number; interpolated: boolean };
  formatScaleVal: (pv: number) => string;
  geom: ChartGeometry;
  closes: number[];
  badgeLines: IndicatorBadge[];
  lastB: Bar | null;
  prevB: Bar | null;
  isDailyOrHigher: boolean;
  cachedCalc: <T>(key: string, sig: string, fn: () => T) => T;
  getMevoScriptResult: (ind: IndicatorConfig) => ScriptExecutionResult | null;
  indicatorMs: number;
  cacheHits: number;
  cacheMisses: number;
}

/**
 * Prepares chart geometry, scaling functions, indicators, and slices ONCE.
 * Does NOT mutate chart.geom. Returns PreparedChartData for layer passes.
 */
export function prepareChartGeometryAndData(
  wrap: HTMLElement,
  w: number,
  h: number,
  chart: ChartConfig,
  rawBars: Bar[],
  adapter: MarketDataAdapter,
  options: {
    appearance?: Partial<ChartAppearancePrefs>;
    alertLines?: ChartAlertLineOverlay[];
    isReplayActive?: boolean;
    orderBook?: LiveOrderBookState | null;
  },
  renderStartMs: number
): PreparedChartData {
  let indicatorMs = 0;
  let cacheHits = 0;
  let cacheMisses = 0;

  const app: Partial<ChartAppearancePrefs> = {
    ...(options.appearance || {}),
    ...(chart.appearance || {}),
  };
  const bullColor = app.bullColor || '#2EC4B6';
  const bearColor = app.bearColor || '#E05A5A';
  const wickUpColor = app.wickUpColor || bullColor;
  const wickDownColor = app.wickDownColor || bearColor;
  const borderUpColor = app.borderUpColor || bullColor;
  const borderDownColor = app.borderDownColor || bearColor;
  const candleOpacity = typeof app.candleOpacity === 'number' ? Math.max(0.15, Math.min(1, app.candleOpacity)) : 1;
  const customBg = app.bgColor;
  const showGrid = app.showGrid !== false;
  const gridColor = app.gridColor || 'rgba(148, 180, 230, 0.08)';
  const crosshairColor = app.crosshairColor || 'rgba(37,99,235,0.55)';
  const crosshairStyle = app.crosshairStyle || 'dashed';
  const axisTextColor = app.axisTextColor || '#6E7A8A';
  const showLastPriceLine = app.showLastPriceLine !== false;
  const showLastPriceLabel = app.showLastPriceLabel !== false;
  const showPrevCloseLine = Boolean(app.showPrevCloseLine);
  const showBidAskLines = Boolean(app.showBidAskLines);
  const showWatermark = Boolean(app.showWatermark);
  const showTimeAxis = (chart.timeAxisConfig?.showTimeAxis ?? app.showTimeAxis) !== false;
  const showMarkers = app.showMarkers !== false;
  const overrideDec = resolvePriceOverrideDec(app.priceDecimalsMode);
  const bullVolFill = hexToRgba(bullColor, 0.18);
  const bearVolFill = hexToRgba(bearColor, 0.18);
  const bullVpStrong = hexToRgba(bullColor, 0.26);
  const bullVpSoft = hexToRgba(bullColor, 0.12);
  const bearVpStrong = hexToRgba(bearColor, 0.22);
  const bearVpSoft = hexToRgba(bearColor, 0.10);

  const dpr = window.devicePixelRatio || 1;

  if (!rawBars.length) {
    const effMkt = adapter.getEffectiveMarket(chart.marketType);
    const key = seriesKeyOf(effMkt, chart.symbol, chart.tf, chart.seriesType, chart.contractType, chart.pair);
    const st = adapter.getSeriesState(key);
    let emptyNotice = {
      title: `SYNCING ${effMkt.toUpperCase()} · ${chart.symbol} (${chart.tf})…`,
      subtitle: 'Fetching Binance archives, REST gap-fill, and opening live WebSocket stream.',
      color: '#60A5FA',
    };
    if (adapter.mode === 'disconnected') {
      emptyNotice = {
        title: 'MARKET DATA UNAVAILABLE — ADAPTER DISCONNECTED',
        subtitle: 'Switch feed mode above or import a Binance/OHLC CSV file.',
        color: '#E2A856',
      };
    } else if (st?.error) {
      emptyNotice = {
        title: `BINANCE FEED ERROR — ${chart.symbol} (${chart.tf})`,
        subtitle: st.error.slice(0, 90),
        color: '#E05A5A',
      };
    }
    const emptyGeom: ChartGeometry = {
      plotW: w,
      mainH: h,
      subH: 0,
      axisR: 0,
      axisB: 0,
      startIdx: 0,
      endIdx: 0,
      sliceLen: 0,
      totalSlots: 0,
      pMin: 0,
      pMax: 1,
      stepX: 1,
      yToPx: () => h / 2,
      pxToY: () => 0,
    };
    return {
      w,
      h,
      dpr,
      app,
      bullColor,
      bearColor,
      wickUpColor,
      wickDownColor,
      borderUpColor,
      borderDownColor,
      candleOpacity,
      customBg,
      showGrid,
      gridColor,
      crosshairColor,
      crosshairStyle,
      axisTextColor,
      showLastPriceLine,
      showLastPriceLabel,
      showPrevCloseLine,
      showBidAskLines,
      showWatermark,
      showTimeAxis,
      showMarkers,
      overrideDec,
      bullVolFill,
      bearVolFill,
      bullVpStrong,
      bullVpSoft,
      bearVpStrong,
      bearVpSoft,
      rawBarsEmpty: true,
      emptyNotice,
      bars: [],
      rawSig: '',
      barSig: '',
      transformedLabel: null,
      effMkt,
      effectiveTimezone: 'UTC',
      timezoneLabel: 'UTC',
      stepMs: 3_600_000,
      trades: [],
      tradeQuality: {},
      tradesSig: '',
      subInds: [],
      hiddenSubInds: [],
      scaleMode: 'normal',
      scaleVisible: false,
      scaleInverted: false,
      autoScale: true,
      axisR: 0,
      axisB: 0,
      plotW: w,
      paneGap: 4,
      eachSubH: 0,
      totalSubH: 0,
      mainH: h,
      rightMarginBars: 0,
      futureOffsetBars: 0,
      startIdx: 0,
      endIdx: 0,
      slice: [],
      basePrice: 1,
      totalSlots: 0,
      pMin: 0,
      pMax: 1,
      vMax: 1,
      yToPx: () => h / 2,
      pxToY: () => 0,
      stepX: 1,
      iToX: () => 0,
      idxToX: () => 0,
      xToIdx: () => 0,
      timeToX: () => 0,
      xToTime: () => ({ ts: Date.now(), barIdx: 0, interpolated: true }),
      formatScaleVal: (pv) => fmtPx(pv, chart.symbol, overrideDec),
      geom: emptyGeom,
      closes: [],
      badgeLines: [],
      lastB: null,
      prevB: null,
      isDailyOrHigher: false,
      cachedCalc: ((_k: string, _s: string, fn: () => any) => fn()) as any,
      getMevoScriptResult: () => null,
      indicatorMs: 0,
      cacheHits: 0,
      cacheMisses: 0,
    };
  }

  const rawSig = computeBarsSignature(rawBars);
  const effMkt = adapter.getEffectiveMarket(chart.marketType);
  const seriesCtx = `${effMkt}:${chart.symbol}:${chart.tf}:${chart.seriesType || 'std'}:${chart.contractType || ''}:${chart.pair || ''}`;
  const cachedCalc = <T,>(key: string, sig: string, fn: () => T): T => {
    const t0 = nowPerfMs();
    const res = sharedIndicatorCache.getOrCompute(chart.id, `${seriesCtx}|${key}`, sig, fn);
    indicatorMs += nowPerfMs() - t0;
    if (res.hit) cacheHits++;
    else cacheMisses++;
    return res.value;
  };

  let transformedLabel: string | null = null;
  let bars: Bar[] = rawBars;

  if (chart.type === 'heikin') {
    bars = cachedCalc('derived:heikin', rawSig, () => calcHeikinAshi(rawBars));
    transformedLabel = 'HEIKIN ASHI (Smoothed)';
  } else if (chart.type === 'renko') {
    const r = cachedCalc('derived:renko', rawSig, () => calcRenkoWithMeta(rawBars));
    bars = r.bars;
    transformedLabel = r.label;
  } else if (chart.type === 'range') {
    const r = cachedCalc('derived:range', rawSig, () => calcRangeBarsWithMeta(rawBars));
    bars = r.bars;
    transformedLabel = r.label;
  } else if (chart.type === 'linebreak') {
    const r = cachedCalc('derived:linebreak', rawSig, () => calcLineBreak(rawBars, 3));
    bars = r.bars;
    transformedLabel = r.label;
  } else if (chart.type === 'kagi') {
    const r = cachedCalc('derived:kagi', rawSig, () => calcKagi(rawBars, 1.2));
    bars = r.bars;
    transformedLabel = r.label;
  } else if (chart.type === 'pnf') {
    const r = cachedCalc('derived:pnf', rawSig, () => calcPointAndFigure(rawBars, 3));
    bars = r.bars;
    transformedLabel = r.label;
  }

  const barSig = bars === rawBars ? rawSig : computeBarsSignature(bars);
  const effectiveTimezone = resolveEffectiveTimezone(chart.timeAxisConfig?.timezone, effMkt);
  const timezoneLabel = formatShortTzLabel(chart.timeAxisConfig?.timezone, effMkt);
  const stepMs = TF_MS[chart.tf] || 3_600_000;
  const trades = adapter.getTrades(chart.symbol, chart.marketType);
  const tradeQuality = adapter.getTradeDataQuality(chart.symbol, chart.marketType);
  const tradesSig = `${trades.length}:${trades[0]?.id ?? 0}:${trades[trades.length - 1]?.id ?? 0}:${tradeQuality.connectionState}:${tradeQuality.completeness}`;

  const isIndicatorOverlay = (ind: IndicatorConfig): boolean => {
    if (ind.kind === 'mevo-script') {
      return ind.scriptOverlay !== false;
    }
    const cid = normalizeIndicatorId(ind.id);
    return Boolean(IND_CATALOG.find((c) => c.id === cid)?.overlay);
  };

  const getMevoScriptResult = (ind: IndicatorConfig): ScriptExecutionResult | null => {
    const src = ind.scriptSource || '';
    if (!src) return null;
    const paramsSig = JSON.stringify(ind.params || {});
    const scriptSig = `${ind.uid}:${ind.scriptId || ''}:${hashString(src)}:${paramsSig}:${barSig}`;
    return cachedCalc(`mevoscript:${ind.uid}`, scriptSig, () => {
      const compiled = compileMevoScript(src);
      return executeMevoScript(compiled, bars, ind.params || {}, {
        symbol: chart.symbol,
        mintick: 0.01,
      });
    });
  };

  const allVisibleSubInds = chart.indicators.filter((i) => i.visible && !isIndicatorOverlay(i));
  const scaleCfg = chart.scaleConfig || {};
  const scaleMode: PriceScaleMode = scaleCfg.mode || (chart.logScale ? 'log' : 'normal');
  const scaleVisible = scaleCfg.visible !== false;
  const scaleInverted = Boolean(scaleCfg.inverted);
  const autoScale = scaleCfg.autoScale ?? chart.autoScale !== false;
  const topMarginPct = scaleCfg.topMarginPct ?? app.marginTopPct ?? 8;
  const bottomMarginPct = scaleCfg.bottomMarginPct ?? app.marginBottomPct ?? 12;

  const axisR = scaleVisible ? 72 : 4;
  const axisB = showTimeAxis ? 22 : 4;
  const plotW = Math.max(40, w - axisR);
  const paneGap = 4;
  const subLayout = computeSubPaneLayout(h, axisB, allVisibleSubInds.length, paneGap);
  const subInds = allVisibleSubInds.slice(0, subLayout.visibleCount);
  const hiddenSubInds = allVisibleSubInds.slice(subLayout.visibleCount);
  const eachSubH = subLayout.eachSubH;
  const totalSubH = subLayout.totalSubH;
  const mainH = subLayout.mainH;

  const rightMarginBars = Math.max(0, Math.min(60, chart.timeAxisConfig?.rightMarginBars ?? 4));
  const futureOffsetBars = Math.max(0, Math.min(100, chart.futureOffsetBars ?? 0));
  const vc = Math.max(15, Math.min(bars.length, chart.viewCount));
  const endIdx = Math.max(vc, bars.length - chart.offset);
  const startIdx = Math.max(0, endIdx - vc);
  const slice = bars.slice(startIdx, endIdx);
  const basePrice = slice[0]?.c || 1;
  const trailingSpaceBars = chart.offset === 0 ? rightMarginBars + futureOffsetBars : 0;
  const totalSlots = Math.max(slice.length, slice.length + trailingSpaceBars);

  let pMin = Infinity;
  let pMax = -Infinity;
  let vMax = 1;
  slice.forEach((b) => {
    if (b.l < pMin) pMin = b.l;
    if (b.h > pMax) pMax = b.h;
    if (b.v > vMax) vMax = b.v;
  });

  if (!autoScale && scaleCfg.manualMin != null && scaleCfg.manualMax != null && scaleCfg.manualMax > scaleCfg.manualMin) {
    pMin = scaleCfg.manualMin;
    pMax = scaleCfg.manualMax;
  } else {
    const rawSpan = pMax - pMin || pMax * 0.01 || 1;
    pMin -= rawSpan * (bottomMarginPct / 100);
    pMax += rawSpan * (topMarginPct / 100);
    if (!autoScale && chart.scaleMult && chart.scaleMult !== 1) {
      const mid = (pMin + pMax) / 2;
      const half = ((pMax - pMin) / 2) * chart.scaleMult;
      pMin = mid - half;
      pMax = mid + half;
    }
  }
  if (scaleMode === 'log') {
    pMin = Math.max(1e-6, pMin);
  }

  const yToPx = (p: number) => {
    let frac = 0;
    if (scaleMode === 'log') {
      const l0 = Math.log(Math.max(1e-6, pMin));
      const l1 = Math.log(Math.max(1e-6, pMax));
      frac = (Math.log(Math.max(1e-6, p)) - l0) / (l1 - l0 || 1);
    } else {
      frac = (p - pMin) / (pMax - pMin || 1);
    }
    return scaleInverted ? frac * mainH : mainH - frac * mainH;
  };
  const pxToY = (y: number) => {
    const frac = scaleInverted ? y / mainH : 1 - y / mainH;
    if (scaleMode === 'log') {
      const l0 = Math.log(Math.max(1e-6, pMin));
      const l1 = Math.log(Math.max(1e-6, pMax));
      return Math.exp(l0 + frac * (l1 - l0));
    }
    return pMin + frac * (pMax - pMin);
  };

  const stepX = plotW / Math.max(1, totalSlots);
  const iToX = (localIdx: number) => localIdx * stepX + stepX / 2;
  const idxToX = (barIdx: number) => (barIdx - startIdx) * stepX + stepX / 2;
  const xToIdx = (x: number) => startIdx + (x - stepX / 2) / (stepX || 1);
  const timeToX = (ts: number): number => {
    if (!bars.length) return 0;
    if (ts >= bars[bars.length - 1].t && stepMs > 0) {
      return idxToX(bars.length - 1 + (ts - bars[bars.length - 1].t) / stepMs);
    }
    if (ts <= bars[0].t && stepMs > 0) {
      return idxToX((ts - bars[0].t) / stepMs);
    }
    const m = findNearestBarIndexByTimestamp(bars, ts);
    return idxToX(m ? m.index : startIdx);
  };
  const xToTime = (x: number): { ts: number; barIdx: number; interpolated: boolean } => {
    const rawIdx = Math.round(xToIdx(x));
    if (!bars.length) return { ts: Date.now(), barIdx: 0, interpolated: true };
    if (rawIdx >= bars.length) {
      return {
        ts: bars[bars.length - 1].t + (rawIdx - (bars.length - 1)) * stepMs,
        barIdx: rawIdx,
        interpolated: true,
      };
    }
    if (rawIdx < 0) {
      return {
        ts: bars[0].t + rawIdx * stepMs,
        barIdx: rawIdx,
        interpolated: true,
      };
    }
    return { ts: bars[rawIdx].t, barIdx: rawIdx, interpolated: false };
  };

  const formatScaleVal = (pv: number): string => {
    if (scaleMode === 'percent') {
      const pct = ((pv - basePrice) / (basePrice || 1)) * 100;
      return `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`;
    }
    if (scaleMode === 'indexed100') {
      const idxVal = (pv / (basePrice || 1)) * 100;
      return idxVal.toFixed(2);
    }
    return fmtPx(pv, chart.symbol, overrideDec);
  };

  const geom: ChartGeometry = {
    plotW,
    mainH,
    subH: totalSubH,
    axisR,
    axisB,
    startIdx,
    endIdx,
    sliceLen: slice.length,
    totalSlots,
    rightMarginBars,
    futureOffsetBars,
    pMin,
    pMax,
    basePrice,
    scaleMode,
    inverted: scaleInverted,
    stepX,
    barStepMs: stepMs,
    yToPx,
    pxToY,
    idxToX,
    xToIdx,
    timeToX,
    xToTime,
  };

  const closes = cachedCalc('closes', barSig, () => bars.map((b) => b.c));
  const badgeLines: IndicatorBadge[] = [];
  const lastB = slice[slice.length - 1] || null;
  const prevB = slice.length >= 2 ? slice[slice.length - 2] : null;

  const isDailyOrHigher =
    chart.tf === '1d' ||
    chart.tf === '2d' ||
    chart.tf === '3d' ||
    chart.tf === '1w' ||
    chart.tf === '10d' ||
    chart.tf === '1mo';

  return {
    w,
    h,
    dpr,
    app,
    bullColor,
    bearColor,
    wickUpColor,
    wickDownColor,
    borderUpColor,
    borderDownColor,
    candleOpacity,
    customBg,
    showGrid,
    gridColor,
    crosshairColor,
    crosshairStyle,
    axisTextColor,
    showLastPriceLine,
    showLastPriceLabel,
    showPrevCloseLine,
    showBidAskLines,
    showWatermark,
    showTimeAxis,
    showMarkers,
    overrideDec,
    bullVolFill,
    bearVolFill,
    bullVpStrong,
    bullVpSoft,
    bearVpStrong,
    bearVpSoft,
    rawBarsEmpty: false,
    bars,
    rawSig,
    barSig,
    transformedLabel,
    effMkt,
    effectiveTimezone,
    timezoneLabel,
    stepMs,
    trades,
    tradeQuality,
    tradesSig,
    subInds,
    hiddenSubInds,
    scaleMode,
    scaleVisible,
    scaleInverted,
    autoScale,
    axisR,
    axisB,
    plotW,
    paneGap,
    eachSubH,
    totalSubH,
    mainH,
    rightMarginBars,
    futureOffsetBars,
    startIdx,
    endIdx,
    slice,
    basePrice,
    totalSlots,
    pMin,
    pMax,
    vMax,
    yToPx,
    pxToY,
    stepX,
    iToX,
    idxToX,
    xToIdx,
    timeToX,
    xToTime,
    formatScaleVal,
    geom,
    closes,
    badgeLines,
    lastB,
    prevB,
    isDailyOrHigher,
    cachedCalc,
    getMevoScriptResult,
    indicatorMs,
    cacheHits,
    cacheMisses,
  };
}

function isLegacyUiTheme(): boolean {
  return typeof document !== 'undefined' && document.documentElement?.getAttribute('data-theme') === 'legacy';
}

/**
 * Single source of truth distinguishing an explicit user-selected background color
 * from an automatic theme default gradient.
 * - `bgColorIsCustom === true`: ALWAYS custom (even if equal to '#090E1B' or '#0B0C14').
 * - `bgColorIsCustom === false`: ALWAYS use active theme gradient.
 * - `bgColorIsCustom === undefined` (legacy saved state): only empty/undefined or legacy sentinel '#090E1B'
 *   defaults to theme gradient; any other color (including '#0B0C14') is honored as custom.
 */
export function resolveEffectiveChartBg(
  customBg?: string,
  bgColorIsCustom?: boolean,
  isLegacyTheme: boolean = isLegacyUiTheme()
): { isCustom: boolean; fill: string } {
  const themeFill = isLegacyTheme ? '#090E1B' : '#0B0C14';
  const trimmed = typeof customBg === 'string' ? customBg.trim() : '';
  if (bgColorIsCustom === true && trimmed) {
    return { isCustom: true, fill: trimmed };
  }
  if (bgColorIsCustom === false || !trimmed) {
    return { isCustom: false, fill: themeFill };
  }
  // Legacy persisted configs written before bgColorIsCustom existed
  if (trimmed.toUpperCase() === '#090E1B') {
    return { isCustom: false, fill: themeFill };
  }
  return { isCustom: true, fill: trimmed };
}

/**
 * Layer 0: Static background, watermark, grid, static price/time axes, sessions.
 */
export function renderLayer0Background(
  ctx: CanvasRenderingContext2D,
  prep: PreparedChartData,
  chart: ChartConfig,
  options: {
    showSessions: boolean;
  }
): void {
  const {
    w,
    h,
    customBg,
    showWatermark,
    app,
    plotW,
    mainH,
    totalSubH,
    gridColor,
    showGrid,
    scaleVisible,
    axisTextColor,
    slice,
    isDailyOrHigher,
    effectiveTimezone,
    timezoneLabel,
    showTimeAxis,
    bars,
    startIdx,
    endIdx,
    effMkt,
    stepX,
    pxToY,
    iToX,
    yToPx,
    formatScaleVal,
    rawBarsEmpty,
    emptyNotice,
  } = prep;

  ctx.clearRect(0, 0, w, h);

  const isLegacyTheme = isLegacyUiTheme();
  const effectiveBg = resolveEffectiveChartBg(customBg, app.bgColorIsCustom, isLegacyTheme);
  if (effectiveBg.isCustom) {
    ctx.fillStyle = effectiveBg.fill;
    ctx.fillRect(0, 0, w, h);
  } else {
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    if (isLegacyTheme) {
      bgGrad.addColorStop(0, '#0E1628');
      bgGrad.addColorStop(0.45, '#090E1B');
      bgGrad.addColorStop(1, '#050810');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);

      const sheen = ctx.createLinearGradient(0, 0, 0, Math.min(120, h * 0.35));
      sheen.addColorStop(0, 'rgba(147, 197, 253, 0.08)');
      sheen.addColorStop(1, 'rgba(147, 197, 253, 0)');
      ctx.fillStyle = sheen;
      ctx.fillRect(0, 0, w, Math.min(120, h * 0.35));
    } else {
      // Smoked obsidian-indigo glossy glass default canvas matching src/index.css
      bgGrad.addColorStop(0, '#0E101C');
      bgGrad.addColorStop(0.5, '#090B13');
      bgGrad.addColorStop(1, '#06070D');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);

      const topSheen = ctx.createLinearGradient(0, 0, 0, Math.min(130, h * 0.34));
      topSheen.addColorStop(0, 'rgba(165, 180, 252, 0.065)');
      topSheen.addColorStop(0.45, 'rgba(129, 140, 248, 0.022)');
      topSheen.addColorStop(1, 'rgba(129, 140, 248, 0)');
      ctx.fillStyle = topSheen;
      ctx.fillRect(0, 0, w, Math.min(130, h * 0.34));
    }
  }

  if (rawBarsEmpty && emptyNotice) {
    ctx.textAlign = 'center';
    ctx.fillStyle = emptyNotice.color;
    ctx.font = canvasFont(600, 12, 'sans');
    ctx.fillText(emptyNotice.title, w / 2, h / 2 - 8);
    ctx.fillStyle = '#9AA5B4';
    ctx.font = canvasFont(400, 11, 'sans');
    ctx.fillText(emptyNotice.subtitle, w / 2, h / 2 + 12);
    return;
  }

  // Background Watermark
  if (showWatermark) {
    ctx.save();
    ctx.fillStyle = isLegacyTheme ? 'rgba(148, 180, 230, 0.055)' : 'rgba(165, 172, 200, 0.055)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const wmText = app.watermarkText?.trim() || `${chart.symbol} · ${chart.tf.toUpperCase()}`;
    ctx.font = canvasFont(700, Math.max(24, Math.min(54, Math.floor(plotW * 0.08))), 'sans');
    ctx.fillText(wmText, plotW * 0.5, mainH * 0.48);
    ctx.restore();
  }

  // Subtle Grid & Price/Time Axes
  ctx.strokeStyle = gridColor;
  ctx.lineWidth = 1;
  const gridRows = 5;
  ctx.font = '10px "Geist Mono", ui-monospace, monospace';
  ctx.fillStyle = axisTextColor;
  ctx.textAlign = 'left';
  for (let r = 0; r <= gridRows; r++) {
    const y = Math.round((mainH / gridRows) * r) + 0.5;
    if (showGrid) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(plotW, y);
      ctx.stroke();
    }
    if (scaleVisible) {
      const pv = pxToY(y);
      ctx.fillText(formatScaleVal(pv), plotW + 6, Math.min(mainH - 4, Math.max(10, y + 3)));
    }
  }

  const vStep = Math.max(1, Math.floor(slice.length / 7));
  ctx.textAlign = 'center';
  for (let i = 0; i < slice.length; i += vStep) {
    const x = Math.round(iToX(i)) + 0.5;
    if (showGrid) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, mainH + totalSubH);
      ctx.stroke();
    }
    if (showTimeAxis) {
      const lbl = isDailyOrHigher
        ? formatTimestampInTimezone(slice[i].t, effectiveTimezone, 'date')
        : formatTimestampInTimezone(slice[i].t, effectiveTimezone, 'time');
      ctx.fillText(lbl, x, h - 7);
    }
  }

  // Timezone badge in bottom-right corner
  if (showTimeAxis && scaleVisible) {
    ctx.fillStyle = axisTextColor;
    ctx.font = canvasFont(600, 11, 'mono');
    ctx.textAlign = 'left';
    ctx.fillText(timezoneLabel, plotW + 6, h - 7);
  }

  // Session Overlays (DST-safe Asia/LDN/NY shading, separators, PDH/PDL/PWH/PWL/PMH/PML/OR/IB, custom sessions)
  const sessCfg = chart.sessionConfig;
  const hasRichSessions = Boolean(
    sessCfg &&
      (sessCfg.showAsia ||
        sessCfg.showLondon ||
        sessCfg.showNewYork ||
        sessCfg.showSeparators ||
        sessCfg.showOpenCloseMarkers ||
        sessCfg.showPrevSessionHL ||
        sessCfg.showPDHL ||
        sessCfg.showPWHL ||
        sessCfg.showPMHL ||
        sessCfg.showOpeningRange ||
        sessCfg.showInitialBalance ||
        (sessCfg.customSessions && sessCfg.customSessions.some((cs) => cs.enabled)))
  );

  if (options.showSessions || hasRichSessions) {
    const effSessCfg = {
      ...(sessCfg || {}),
      showSeparators:
        sessCfg?.showSeparators ?? (chart.timeAxisConfig?.showSessionSeparators ?? (options.showSessions && !isDailyOrHigher)),
    };
    const sessRes = computeSessionOverlays(bars, startIdx, endIdx - 1, effSessCfg, effectiveTimezone, effMkt);
    const shadeAlpha = effSessCfg.shadeOpacity ?? app.sessionShadeOpacity ?? 0.08;

    ctx.save();
    for (const sp of sessRes.spans) {
      const sx = iToX(sp.startIdx - startIdx) - stepX * 0.5;
      const ex = iToX(sp.endIdx - startIdx) + stepX * 0.5;
      ctx.fillStyle = hexToRgba(sp.color, shadeAlpha);
      ctx.fillRect(sx, 0, Math.max(2, ex - sx), mainH);
      ctx.fillStyle = hexToRgba(sp.color, 0.72);
      ctx.font = canvasFont(600, 11, 'mono');
      ctx.textAlign = 'left';
      ctx.fillText(sp.name.toUpperCase(), sx + 3, 10);
    }
    if (!isDailyOrHigher && sessRes.separators.length > 0) {
      ctx.strokeStyle = 'rgba(96, 165, 250, 0.28)';
      ctx.fillStyle = 'rgba(147, 197, 253, 0.55)';
      ctx.font = canvasFont(400, 11, 'mono');
      ctx.textAlign = 'left';
      ctx.setLineDash([3, 4]);
      let lastLblX = -999;
      for (const sepIdx of sessRes.separators) {
        const x = iToX(sepIdx - startIdx);
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, mainH);
        ctx.stroke();
        if (x - lastLblX >= 48) {
          ctx.fillText(formatTimestampInTimezone(bars[sepIdx].t, effectiveTimezone, 'date'), x + 3, 21);
          lastLblX = x;
        }
      }
      ctx.setLineDash([]);
    }
    for (const m of sessRes.openMarkers) {
      const x = iToX(m.idx - startIdx);
      const y = yToPx(m.price);
      ctx.fillStyle = m.color;
      ctx.fillRect(x - 2, y - 2, 4, 4);
    }
    for (const m of sessRes.closeMarkers) {
      const x = iToX(m.idx - startIdx);
      const y = yToPx(m.price);
      ctx.strokeStyle = m.color;
      ctx.strokeRect(x - 2.5, y - 2.5, 5, 5);
    }
    for (const lv of sessRes.levels) {
      const x1 = Math.max(0, iToX(lv.startIdx - startIdx));
      const x2 = Math.min(plotW, iToX(lv.endIdx - startIdx) + stepX * 0.5);
      const y = yToPx(lv.price);
      if (y < 0 || y > mainH) continue;
      ctx.strokeStyle = hexToRgba(lv.color, 0.72);
      ctx.lineWidth = 1;
      ctx.setLineDash(lv.dashed ? [4, 3] : []);
      ctx.beginPath();
      ctx.moveTo(x1, y);
      ctx.lineTo(x2, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = lv.color;
      ctx.font = canvasFont(600, 11, 'mono');
      ctx.textAlign = 'right';
      ctx.fillText(`${lv.label} ${fmtPx(lv.price, chart.symbol, prep.overrideDec)}`, x2 - 3, y - 3);
    }
    ctx.restore();
  }
}

/**
 * Layer 1: Market data, 15 series types, VP, Footprint, Indicators, SMC,
 * Committed Drawings, Alerts, Economic Events, Replay Markers, Sub-panes.
 */
export function renderLayer1Data(
  ctx: CanvasRenderingContext2D,
  prep: PreparedChartData,
  chart: ChartConfig,
  adapter: MarketDataAdapter,
  options: {
    showDrawings: boolean;
    showVP: boolean;
    selectedDrawingIds?: number[];
    hiddenGroupIds?: Set<string>;
    orderBook?: LiveOrderBookState | null;
    alertLines?: ChartAlertLineOverlay[];
    alertMarkers?: ChartAlertMarkerOverlay[];
    economicEvents?: ChartEconomicEventOverlay[];
    showEconomicEvents?: boolean;
    isReplayActive?: boolean;
    replayMarkers?: ChartReplayMarkerOverlay[];
  }
): {
  alertHitboxes: AlertOverlayHitbox[];
  economicEventHitboxes: EconomicEventHitbox[];
  replayMarkerHitboxes: ReplayMarkerHitbox[];
} {
  const alertHitboxes: AlertOverlayHitbox[] = [];
  const economicEventHitboxes: EconomicEventHitbox[] = [];
  const replayMarkerHitboxes: ReplayMarkerHitbox[] = [];

  const {
    w,
    h,
    customBg,
    app,
    rawBarsEmpty,
    slice,
    pMin,
    pMax,
    vMax,
    plotW,
    mainH,
    stepX,
    bullVpStrong,
    bullVpSoft,
    bearVpStrong,
    bearVpSoft,
    bullVolFill,
    bearVolFill,
    bullColor,
    bearColor,
    wickUpColor,
    wickDownColor,
    borderUpColor,
    borderDownColor,
    candleOpacity,
    yToPx,
    iToX,
    showPrevCloseLine,
    showBidAskLines,
    showLastPriceLine,
    showLastPriceLabel,
    showMarkers,
    scaleVisible,
    axisR,
    bars,
    barSig,
    stepMs,
    effMkt,
    trades,
    tradeQuality,
    tradesSig,
    cachedCalc,
    closes,
    badgeLines,
    startIdx,
    endIdx,
    effectiveTimezone,
    overrideDec,
    geom,
    prevB,
    lastB,
    subInds,
    hiddenSubInds,
    paneGap,
    eachSubH,
    getMevoScriptResult,
    formatScaleVal,
  } = prep;

  ctx.clearRect(0, 0, w, h);
  if (rawBarsEmpty || !slice.length) {
    return { alertHitboxes, economicEventHitboxes, replayMarkerHitboxes };
  }

  // Institutional Range-Weighted Volume Profile + POC / VAH / VAL
  if (options.showVP) {
    const vpRes = calcVolumeProfile(slice, 24, 0.7, pMin, pMax);
    if (vpRes) {
      const maxBinVol = Math.max(1e-9, ...vpRes.bins.map((b) => b.totalVolume));
      const maxBarW = Math.min(96, plotW * 0.16);
      const binH = mainH / vpRes.bins.length;
      vpRes.bins.forEach((bin, i) => {
        const bw = (bin.totalVolume / maxBinVol) * maxBarW;
        const buyW = (bin.buyVolume / maxBinVol) * maxBarW;
        const y = mainH - (i + 1) * binH;
        const inVa = bin.mid >= vpRes.val && bin.mid <= vpRes.vah;
        ctx.fillStyle = inVa ? bearVpStrong : bearVpSoft;
        ctx.fillRect(plotW - bw, y + 1, bw, Math.max(1, binH - 2));
        ctx.fillStyle = inVa ? bullVpStrong : bullVpSoft;
        ctx.fillRect(plotW - buyW, y + 1, buyW, Math.max(1, binH - 2));
      });

      ctx.save();
      const pocY = yToPx(vpRes.poc);
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.72)';
      ctx.lineWidth = 1.1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(plotW - maxBarW - 24, pocY);
      ctx.lineTo(plotW, pocY);
      ctx.stroke();
      ctx.fillStyle = '#F59E0B';
      ctx.font = canvasFont(600, 11, 'mono');
      ctx.textAlign = 'right';
      ctx.fillText('POC', plotW - maxBarW - 2, pocY - 2);

      const vahY = yToPx(vpRes.vah);
      const valY = yToPx(vpRes.val);
      ctx.strokeStyle = 'rgba(96, 165, 250, 0.42)';
      ctx.setLineDash([2, 3]);
      [vahY, valY].forEach((vy, idx) => {
        ctx.beginPath();
        ctx.moveTo(plotW - maxBarW, vy);
        ctx.lineTo(plotW, vy);
        ctx.stroke();
        ctx.fillStyle = 'rgba(96, 165, 250, 0.85)';
        ctx.fillText(idx === 0 ? 'VAH' : 'VAL', plotW - maxBarW - 2, vy - 2);
      });
      ctx.restore();
    }
  }

  // Subtle volume histogram bars at bottom of main pane
  const volH = mainH * 0.14;
  slice.forEach((b, i) => {
    const x = iToX(i);
    const bWidth = Math.max(1, stepX * 0.65);
    const bh = (b.v / vMax) * volH;
    ctx.fillStyle = b.c >= b.o ? bullVolFill : bearVolFill;
    ctx.fillRect(x - bWidth / 2, mainH - bh, bWidth, bh);
  });

  // Main Series Rendering (all 15 chart types)
  const bw = Math.max(1.5, Math.min(18, stepX * 0.68));
  ctx.save();
  ctx.globalAlpha = candleOpacity;
  if (chart.type === 'line' || chart.type === 'line-markers' || chart.type === 'area' || chart.type === 'baseline' || chart.type === 'step') {
    const basePx = slice[0].c;
    const baseY = yToPx(basePx);
    ctx.beginPath();
    slice.forEach((b, i) => {
      const x = iToX(i);
      const y = yToPx(b.c);
      if (i === 0) ctx.moveTo(x, y);
      else if (chart.type === 'step') {
        const prevY = yToPx(slice[i - 1].c);
        ctx.lineTo(x, prevY);
        ctx.lineTo(x, y);
      } else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = chart.type === 'baseline' ? '#2563EB' : bullColor;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    if (chart.type === 'line-markers') {
      ctx.fillStyle = bullColor;
      slice.forEach((b, i) => {
        ctx.beginPath();
        ctx.arc(iToX(i), yToPx(b.c), Math.max(1.8, Math.min(3.5, stepX * 0.25)), 0, Math.PI * 2);
        ctx.fill();
      });
    }
    if (chart.type === 'area' || chart.type === 'baseline') {
      ctx.lineTo(iToX(slice.length - 1), chart.type === 'baseline' ? baseY : mainH);
      ctx.lineTo(iToX(0), chart.type === 'baseline' ? baseY : mainH);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, 0, 0, mainH);
      grad.addColorStop(0, chart.type === 'baseline' ? 'rgba(37,99,235,0.25)' : hexToRgba(bullColor, 0.26));
      grad.addColorStop(1, 'rgba(9,11,14,0)');
      ctx.fillStyle = grad;
      ctx.fill();
    }
  } else if (chart.type === 'hl') {
    slice.forEach((b, i) => {
      const x = iToX(i);
      const col = b.c >= b.o ? bullColor : bearColor;
      ctx.fillStyle = col;
      const top = yToPx(b.h);
      const bot = yToPx(b.l);
      ctx.fillRect(x - Math.max(1, bw * 0.25), top, Math.max(2, bw * 0.5), Math.max(1.5, bot - top));
    });
  } else if (chart.type === 'ohlc') {
    slice.forEach((b, i) => {
      const x = iToX(i);
      const col = b.c >= b.o ? bullColor : bearColor;
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(x, yToPx(b.h));
      ctx.lineTo(x, yToPx(b.l));
      ctx.moveTo(x - bw / 2, yToPx(b.o));
      ctx.lineTo(x, yToPx(b.o));
      ctx.moveTo(x, yToPx(b.c));
      ctx.lineTo(x + bw / 2, yToPx(b.c));
      ctx.stroke();
    });
  } else if (chart.type === 'hollow') {
    slice.forEach((b, i) => {
      const x = iToX(i);
      const isUp = b.c >= b.o;
      const col = isUp ? bullColor : bearColor;
      ctx.strokeStyle = isUp ? borderUpColor : borderDownColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, yToPx(b.h));
      ctx.lineTo(x, yToPx(b.l));
      ctx.stroke();
      const top = Math.min(yToPx(b.o), yToPx(b.c));
      const bodyH = Math.max(1.5, Math.abs(yToPx(b.o) - yToPx(b.c)));
      if (isUp) {
        ctx.fillStyle = resolveEffectiveChartBg(customBg, app.bgColorIsCustom, isLegacyUiTheme()).fill;
        ctx.fillRect(x - bw / 2, top, bw, bodyH);
        ctx.strokeRect(x - bw / 2, top, bw, bodyH);
      } else {
        ctx.fillStyle = col;
        ctx.fillRect(x - bw / 2, top, bw, bodyH);
      }
    });
  } else {
    // Standard Candlestick & Derived (Heikin-Ashi, Renko, Kagi, P&F, Line Break, Range, Trend)
    slice.forEach((b, i) => {
      const x = iToX(i);
      const isUp = b.c >= b.o;
      const col = isUp ? bullColor : bearColor;
      const wickCol = isUp ? wickUpColor : wickDownColor;
      const borderCol = isUp ? borderUpColor : borderDownColor;

      ctx.strokeStyle = wickCol;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, yToPx(b.h));
      ctx.lineTo(x, yToPx(b.l));
      ctx.stroke();

      const top = Math.min(yToPx(b.o), yToPx(b.c));
      const bodyH = Math.max(1.5, Math.abs(yToPx(b.o) - yToPx(b.c)));
      ctx.fillStyle = col;
      ctx.fillRect(x - bw / 2, top, bw, bodyH);
      ctx.strokeStyle = borderCol;
      ctx.strokeRect(x - bw / 2, top, bw, bodyH);

      // Missing base bar quality marker
      if (b.hasMissingBaseBars) {
        ctx.fillStyle = '#F59E0B';
        ctx.beginPath();
        ctx.arc(x, yToPx(b.h) - 4, 2, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  }
  ctx.restore();

  // Compare Overlay (aligned by tail count rather than hardcoded 260)
  if (chart.compareSym) {
    const cmpBars = adapter.getBars(chart.compareSym, chart.tf, slice.length, effMkt);
    if (cmpBars.length > 0) {
      const cmpSlice = cmpBars.slice(Math.max(0, cmpBars.length - slice.length));
      const cmpBase = cmpSlice[0]?.c || 1;
      const curBase = slice[0]?.c || 1;
      ctx.save();
      ctx.strokeStyle = '#7FA8D9';
      ctx.lineWidth = 1.3;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      cmpSlice.forEach((cb, i) => {
        const x = iToX(i);
        const relPct = (cb.c - cmpBase) / cmpBase;
        const equivPrice = curBase * (1 + relPct);
        const y = yToPx(equivPrice);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.restore();
    }
  }

  // Institutional Trade-Derived Footprint Overlay (adaptive LOD, never fabricated from OHLC)
  if (chart.showFootprint) {
    const fpCfg = { ...DEFAULT_FOOTPRINT_SETTINGS, ...(chart.footprintSettings || {}) };
    const pricePrecision = adapter.resolveSymbolMeta(chart.symbol, effMkt)?.pricePrecision;
    const fpSig = `${barSig}:${tradesSig}:${fpCfg.tickMultiplier}:${fpCfg.imbalanceRatio}:${fpCfg.minVolumeFilter}:${fpCfg.minLevelImbalanceVol}:${fpCfg.stackedRunLength}:${fpCfg.valueAreaPct}:${fpCfg.sessionFilter}`;
    const fpBars = cachedCalc(`footprint:${chart.tf}`, fpSig, () =>
      aggregateFootprintBars({
        bars,
        trades,
        settings: fpCfg,
        stepMs,
        marketType: effMkt,
        symbol: chart.symbol,
        pricePrecision,
        baseQuality: tradeQuality,
      })
    );
    const fpByOpen = new Map<number, FootprintBar>();
    for (const fb of fpBars) {
      fpByOpen.set(fb.openTime, fb);
    }

    const fmtFpQty = (v: number): string => {
      if (v >= 1000) return `${(v / 1000).toFixed(1)}k`;
      if (v >= 10) return v.toFixed(1);
      if (v >= 1) return v.toFixed(2);
      return v.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
    };

    let coveredCount = 0;
    let completeCount = 0;
    const intensityScale = Math.max(0.2, Math.min(1, (fpCfg.colorIntensity ?? 75) / 100));
    const halfW = Math.min(54, Math.max(4, stepX * 0.44));

    ctx.save();
    for (let i = 0; i < slice.length; i++) {
      const b = slice[i];
      const fp = fpByOpen.get(b.openTime ?? b.t);
      if (!fp || fp.coverageStatus === 'unavailable' || !fp.levels.length) continue;

      coveredCount++;
      if (fp.coverageStatus === 'complete') completeCount++;

      const cx = iToX(i);
      const maxLvlVol = Math.max(1e-9, ...fp.levels.map((l) => l.totalVol));

      let rowStepPx = 10;
      if (fp.levels.length >= 2) {
        rowStepPx = Math.abs(yToPx(fp.levels[0].price) - yToPx(fp.levels[1].price));
      } else {
        rowStepPx = Math.max(6, Math.abs(yToPx(b.h) - yToPx(b.l)));
      }
      const boxH = Math.max(2, Math.min(15, rowStepPx * 0.88));

      if (stepX >= 42) {
        for (const lv of fp.levels) {
          const ly = yToPx(lv.price);
          if (ly < -boxH || ly > mainH + boxH) continue;
          const topY = ly - boxH / 2;

          if (fpCfg.mode === 'bid-ask' || fpCfg.mode === 'bid-ask-vol') {
            const bidAlpha = (0.14 + (lv.bidVol / maxLvlVol) * 0.56) * intensityScale;
            const askAlpha = (0.14 + (lv.askVol / maxLvlVol) * 0.56) * intensityScale;

            ctx.fillStyle = lv.imbSell
              ? `rgba(224,90,90,${Math.min(0.88, bidAlpha + 0.22)})`
              : `rgba(224,90,90,${bidAlpha})`;
            ctx.fillRect(cx - halfW, topY, halfW - 1, boxH);

            ctx.fillStyle = lv.imbBuy
              ? `rgba(46,196,182,${Math.min(0.88, askAlpha + 0.22)})`
              : `rgba(46,196,182,${askAlpha})`;
            ctx.fillRect(cx + 1, topY, halfW - 1, boxH);

            if (fpCfg.showImbalances && (lv.stackedBuy || lv.stackedSell)) {
              ctx.strokeStyle = lv.stackedBuy ? '#2EC4B6' : '#E05A5A';
              ctx.lineWidth = 1;
              ctx.strokeRect(lv.stackedBuy ? cx + 1 : cx - halfW, topY, halfW - 1, boxH);
            }

            if (fpCfg.showText && boxH >= 8.5 && stepX >= 58) {
              ctx.font = canvasFont(lv.isPoc ? 700 : 500, 11, 'mono');
              ctx.textBaseline = 'middle';
              ctx.fillStyle = lv.imbSell ? '#FFFFFF' : '#F3A7A7';
              ctx.textAlign = 'right';
              ctx.fillText(fmtFpQty(lv.bidVol), cx - 3, ly);
              ctx.fillStyle = lv.imbBuy ? '#FFFFFF' : '#96EAE1';
              ctx.textAlign = 'left';
              ctx.fillText(fmtFpQty(lv.askVol), cx + 3, ly);
            }
          } else {
            const valAlpha =
              fpCfg.mode === 'volume'
                ? (0.14 + (lv.totalVol / maxLvlVol) * 0.62) * intensityScale
                : (0.16 + (Math.abs(lv.delta) / maxLvlVol) * 0.62) * intensityScale;
            ctx.fillStyle =
              fpCfg.mode === 'volume'
                ? `rgba(96,165,250,${valAlpha})`
                : lv.delta >= 0
                  ? `rgba(46,196,182,${valAlpha})`
                  : `rgba(224,90,90,${valAlpha})`;
            ctx.fillRect(cx - halfW, topY, halfW * 2, boxH);

            if (fpCfg.showText && boxH >= 8.5 && stepX >= 52) {
              ctx.font = canvasFont(500, 11, 'mono');
              ctx.textBaseline = 'middle';
              ctx.textAlign = 'center';
              ctx.fillStyle = '#E6EAF0';
              const txt =
                fpCfg.mode === 'volume'
                  ? fmtFpQty(lv.totalVol)
                  : fpCfg.mode === 'delta-pct'
                    ? `${lv.deltaPct >= 0 ? '+' : ''}${lv.deltaPct.toFixed(0)}%`
                    : `${lv.delta >= 0 ? '+' : ''}${fmtFpQty(lv.delta)}`;
              ctx.fillText(txt, cx, ly);
            }
          }

          if (fpCfg.showValueArea && lv.inValueArea) {
            ctx.fillStyle = 'rgba(96,165,250,0.72)';
            ctx.fillRect(cx - halfW - 2, topY, 1.5, boxH);
          }
          if (fpCfg.showPoc && lv.isPoc) {
            ctx.strokeStyle = '#F59E0B';
            ctx.lineWidth = 1.2;
            ctx.strokeRect(cx - halfW, topY, halfW * 2, boxH);
          }
        }
      } else {
        if (fpCfg.showPoc && fp.pocPrice != null) {
          const py = yToPx(fp.pocPrice);
          ctx.fillStyle = '#F59E0B';
          ctx.fillRect(cx - Math.max(2, bw * 0.45), py - 1.5, Math.max(4, bw * 0.9), 3);
        }
        if (fp.stackedBuyZones > 0) {
          ctx.fillStyle = '#2EC4B6';
          ctx.fillRect(cx - 2, Math.max(4, yToPx(b.h) - 6), 4, 3);
        }
        if (fp.stackedSellZones > 0) {
          ctx.fillStyle = '#E05A5A';
          ctx.fillRect(cx - 2, Math.min(mainH - 6, yToPx(b.l) + 3), 4, 3);
        }
      }
    }

    const fpStatusText =
      coveredCount === 0
        ? `FP: NO AGGTRADES LOADED (${effMkt.toUpperCase()})`
        : completeCount === coveredCount
          ? `FP: ${coveredCount}/${slice.length} BARS · TRADE-DERIVED`
          : `FP: ${coveredCount}/${slice.length} BARS (${completeCount} COMPLETE · PARTIAL)`;
    ctx.font = canvasFont(600, 11, 'mono');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = coveredCount === 0 ? 'rgba(226,168,86,0.9)' : 'rgba(56,189,248,0.88)';
    ctx.fillText(fpStatusText, 8, mainH - 6);
    ctx.restore();

    badgeLines.push({
      name: 'FP',
      val:
        coveredCount === 0
          ? 'NO AGGTRADES'
          : `${fpCfg.mode.toUpperCase()} (${coveredCount}/${slice.length})`,
      color: coveredCount === 0 ? '#E2A856' : '#38BDF8',
    });
  }

  const drawLine = (series: (number | null)[], color: string, lw = 1.3, dash: number[] | null = null) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    let started = false;
    for (let i = startIdx; i < endIdx; i++) {
      const v = series[i];
      if (v == null || Number.isNaN(v)) continue;
      const x = iToX(i - startIdx);
      const y = yToPx(v);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  };

  const drawStructureOverlay = (swingLen: number) => {
    const struct = cachedCalc(`struct:${swingLen}`, barSig, () => analyzeMarketStructure(bars, swingLen));
    ctx.save();
    for (const ob of struct.orderBlocks) {
      if (ob.index < startIdx - 40) continue;
      const x1 = Math.max(0, iToX(ob.index - startIdx));
      const x2 = plotW;
      const y1 = yToPx(ob.high);
      const y2 = yToPx(ob.low);
      ctx.fillStyle = ob.direction === 'BULLISH' ? 'rgba(46,196,182,0.14)' : 'rgba(224,90,90,0.14)';
      ctx.fillRect(x1, Math.min(y1, y2), Math.max(2, x2 - x1), Math.abs(y2 - y1));
      ctx.strokeStyle = ob.direction === 'BULLISH' ? '#2EC4B6' : '#E05A5A';
      ctx.lineWidth = 1;
      ctx.strokeRect(x1, Math.min(y1, y2), Math.max(2, x2 - x1), Math.abs(y2 - y1));
    }
    for (const fvg of struct.fvgs) {
      const endI = fvg.mitigationIndex ?? endIdx - 1;
      if (fvg.mitigated && endI < startIdx) continue;
      const x1 = Math.max(0, iToX(fvg.index - startIdx));
      const x2 = fvg.mitigated ? iToX(Math.min(endIdx - 1, endI) - startIdx) : plotW;
      const y1 = yToPx(fvg.high);
      const y2 = yToPx(fvg.low);
      ctx.fillStyle = fvg.direction === 'BULLISH' ? 'rgba(56,189,248,0.12)' : 'rgba(244,114,182,0.12)';
      ctx.fillRect(x1, Math.min(y1, y2), Math.max(2, x2 - x1), Math.abs(y2 - y1));
    }
    for (const ev of struct.events) {
      if (ev.type !== 'BOS' && ev.type !== 'CHoCH' && ev.type !== 'MSS') continue;
      if (ev.index < startIdx || ev.brokenSwingIndex >= endIdx) continue;
      const x1 = Math.max(0, iToX(Math.max(startIdx, ev.brokenSwingIndex) - startIdx));
      const x2 = Math.min(plotW, iToX(Math.min(endIdx - 1, ev.index) - startIdx));
      const y = yToPx(ev.level);
      const col = ev.direction === 'BULLISH' ? bullColor : bearColor;
      ctx.strokeStyle = hexToRgba(col, 0.78);
      ctx.lineWidth = 1;
      ctx.setLineDash(ev.type === 'BOS' ? [3, 2] : [5, 2]);
      ctx.beginPath();
      ctx.moveTo(x1, y);
      ctx.lineTo(Math.max(x1 + 2, x2), y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = col;
      ctx.font = canvasFont(600, 10, 'mono');
      ctx.textAlign = 'center';
      ctx.fillText(ev.type, (x1 + Math.max(x1 + 2, x2)) * 0.5, ev.direction === 'BULLISH' ? y - 3 : y + 10);
    }
    ctx.restore();
    badgeLines.push({
      name: `SMC(${swingLen})`,
      val: struct.regime,
      color: bullColor,
    });
  };

  // Overlay Indicators Loop
  chart.indicators.forEach((ind) => {
    if (!ind.visible) return;
    const p = ind.period || 14;

    if (ind.kind === 'mevo-script') {
      if (ind.scriptOverlay === false) return;
      const res = getMevoScriptResult(ind);
      if (!res || !res.success) {
        badgeLines.push({
          name: ind.scriptName || 'Script',
          val: res ? 'ERROR' : 'UNCOMPILED',
          color: '#E05A5A',
        });
        return;
      }
      ctx.save();
      for (const pl of res.plots) {
        ctx.strokeStyle = pl.color || '#2EC4B6';
        ctx.lineWidth = pl.lineWidth || 1.3;
        ctx.beginPath();
        let started = false;
        for (let i = startIdx; i < endIdx; i++) {
          const v = pl.values[i];
          if (v == null || !Number.isFinite(v)) continue;
          const x = iToX(i - startIdx);
          const y = yToPx(v);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.restore();
      badgeLines.push({
        name: ind.scriptName || 'Script',
        val: `${res.plots.length}P`,
        color: '#2EC4B6',
      });
      return;
    }

    const indId = normalizeIndicatorId(ind.id);

    if (indId === 'sma') {
      const s = cachedCalc(`sma:${p}`, barSig, () => calcSMA(closes, p));
      drawLine(s, ind.color);
      badgeLines.push({ name: `SMA(${p})`, val: fmtPx(s[endIdx - 1], chart.symbol, overrideDec), color: ind.color });
    } else if (indId === 'ema') {
      const s = cachedCalc(`ema:${p}`, barSig, () => calcEMA(closes, p));
      drawLine(s, ind.color);
      badgeLines.push({ name: `EMA(${p})`, val: fmtPx(s[endIdx - 1], chart.symbol, overrideDec), color: ind.color });
    } else if (indId === 'wma') {
      const s = cachedCalc(`wma:${p}`, barSig, () => calcWMA(closes, p));
      drawLine(s, ind.color);
      badgeLines.push({ name: `WMA(${p})`, val: fmtPx(s[endIdx - 1], chart.symbol, overrideDec), color: ind.color });
    } else if (indId === 'hma') {
      const s = cachedCalc(`hma:${p}`, barSig, () => calcHMA(closes, p));
      drawLine(s, ind.color);
      badgeLines.push({ name: `HMA(${p})`, val: fmtPx(s[endIdx - 1], chart.symbol, overrideDec), color: ind.color });
    } else if (indId === 'kama') {
      const s = cachedCalc(`kama:${p}`, barSig, () => calcKAMA(closes, p));
      drawLine(s, ind.color);
      badgeLines.push({ name: `KAMA(${p})`, val: fmtPx(s[endIdx - 1], chart.symbol, overrideDec), color: ind.color });
    } else if (indId === 'vwap') {
      const s = cachedCalc('vwap', barSig, () => calcSessionVWAP(bars));
      drawLine(s.vwap, ind.color, 1.5);
      drawLine(s.upper1, ind.color, 0.9, [2, 3]);
      drawLine(s.lower1, ind.color, 0.9, [2, 3]);
      drawLine(s.upper2, hexToRgba(ind.color, 0.55), 0.85, [4, 4]);
      drawLine(s.lower2, hexToRgba(ind.color, 0.55), 0.85, [4, 4]);
      badgeLines.push({ name: 'VWAP', val: fmtPx(s.vwap[endIdx - 1], chart.symbol, overrideDec), color: ind.color });
    } else if (indId === 'avwap') {
      const res = resolveAnchoredVwapAnchor(bars, p, ind.params);
      if (res.anchorIdx < 0) {
        badgeLines.push({ name: 'AVWAP', val: 'N/A', color: '#E2A856' });
      } else {
        const s = cachedCalc(`avwap:${res.anchorIdx}:${res.mode}`, barSig, () => calcAnchoredVWAP(bars, res.anchorIdx));
        drawLine(s, ind.color, 1.5, [4, 2]);
        if (res.anchorIdx >= startIdx && res.anchorIdx < endIdx) {
          const ax = iToX(res.anchorIdx - startIdx);
          const ay = yToPx(res.anchorPrice ?? bars[res.anchorIdx].l);
          ctx.save();
          ctx.fillStyle = ind.color;
          ctx.strokeStyle = '#090D16';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(ax, ay, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.font = canvasFont(600, 10, 'mono');
          ctx.textAlign = 'center';
          ctx.fillText('AVWAP', ax, res.mode === 'swing-high' ? ay - 8 : ay + 13);
          ctx.restore();
        }
        badgeLines.push({ name: 'AVWAP', val: fmtPx(s[endIdx - 1], chart.symbol, overrideDec), color: ind.color });
      }
    } else if (indId === 'bb') {
      const bb = cachedCalc(`bb:${p}:2`, barSig, () => calcBB(closes, p, 2));
      drawLine(bb.mid, ind.color);
      drawLine(bb.up, ind.color, 1, [2, 2]);
      drawLine(bb.dn, ind.color, 1, [2, 2]);
      ctx.save();
      ctx.fillStyle = hexToRgba(ind.color, 0.05);
      ctx.beginPath();
      let started = false;
      for (let i = startIdx; i < endIdx; i++) {
        const u = bb.up[i];
        if (u == null) continue;
        const x = iToX(i - startIdx);
        if (!started) {
          ctx.moveTo(x, yToPx(u));
          started = true;
        } else ctx.lineTo(x, yToPx(u));
      }
      for (let i = endIdx - 1; i >= startIdx; i--) {
        const l = bb.dn[i];
        if (l == null) continue;
        ctx.lineTo(iToX(i - startIdx), yToPx(l));
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      badgeLines.push({ name: `BB(${p},2)`, val: fmtPx(bb.mid[endIdx - 1], chart.symbol, overrideDec), color: ind.color });
    } else if (indId === 'dc') {
      const dc = cachedCalc(`dc:${p}`, barSig, () => calcDonchian(bars, p));
      drawLine(dc.upper, ind.color, 1.1);
      drawLine(dc.lower, ind.color, 1.1);
      drawLine(dc.mid, ind.color, 1, [2, 2]);
      badgeLines.push({ name: `DC(${p})`, val: fmtPx(dc.mid[endIdx - 1], chart.symbol, overrideDec), color: ind.color });
    } else if (indId === 'kc') {
      const kc = cachedCalc(`kc:${p}:14:1.5`, barSig, () => {
        const mid = calcEMA(closes, p);
        const atr = calcATR(bars, 14);
        const up = mid.map((m, i) => (m != null && atr[i] != null ? m + atr[i]! * 1.5 : null));
        const dn = mid.map((m, i) => (m != null && atr[i] != null ? m - atr[i]! * 1.5 : null));
        return { mid, up, dn };
      });
      drawLine(kc.mid, hexToRgba(ind.color, 0.7), 0.9, [2, 3]);
      drawLine(kc.up, ind.color, 1.1, [3, 2]);
      drawLine(kc.dn, ind.color, 1.1, [3, 2]);
      badgeLines.push({ name: `KC(${p})`, val: fmtPx(kc.mid[endIdx - 1], chart.symbol, overrideDec), color: ind.color });
    } else if (indId === 'supertrend') {
      const { st, dir } = cachedCalc(`st:${p}:3`, barSig, () => calcSupertrend(bars, p, 3));
      ctx.save();
      ctx.lineWidth = 1.6;
      for (let i = startIdx + 1; i < endIdx; i++) {
        if (st[i] == null || st[i - 1] == null) continue;
        ctx.strokeStyle = dir[i] === 1 ? bullColor : bearColor;
        ctx.beginPath();
        ctx.moveTo(iToX(i - 1 - startIdx), yToPx(st[i - 1]!));
        ctx.lineTo(iToX(i - startIdx), yToPx(st[i]!));
        ctx.stroke();
      }
      ctx.restore();
      badgeLines.push({
        name: `ST(${p})`,
        val: fmtPx(st[endIdx - 1], chart.symbol, overrideDec),
        color: dir[endIdx - 1] === 1 ? bullColor : bearColor,
      });
    } else if (indId === 'ichimoku') {
      const { conv, base, spanA, spanB } = cachedCalc('ichimoku:9:26:52', barSig, () => calcIchimoku(bars, 9, 26, 52));
      ctx.save();
      for (let i = startIdx + 1; i < endIdx; i++) {
        if (spanA[i] == null || spanB[i] == null || spanA[i - 1] == null || spanB[i - 1] == null) continue;
        ctx.fillStyle = spanA[i]! >= spanB[i]! ? 'rgba(46,196,182,0.11)' : 'rgba(224,90,90,0.11)';
        ctx.beginPath();
        ctx.moveTo(iToX(i - 1 - startIdx), yToPx(spanA[i - 1]!));
        ctx.lineTo(iToX(i - startIdx), yToPx(spanA[i]!));
        ctx.lineTo(iToX(i - startIdx), yToPx(spanB[i]!));
        ctx.lineTo(iToX(i - 1 - startIdx), yToPx(spanB[i - 1]!));
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
      drawLine(conv, '#2EC4B6', 1.1);
      drawLine(base, '#E05A5A', 1.1);
      badgeLines.push({ name: 'Ichimoku', val: fmtPx(base[endIdx - 1], chart.symbol, overrideDec), color: ind.color });
    } else if (indId === 'pivots') {
      const blockLen = Math.max(2, Math.round(p));
      const piv = cachedCalc(`pivots:${blockLen}:${endIdx}`, barSig, () =>
        calcCompletedBlockPivots(bars.slice(0, endIdx), blockLen)
      );
      if (!piv) {
        badgeLines.push({ name: `Pivot(${blockLen})`, val: 'N/A', color: '#E2A856' });
      } else {
        const levels: Array<{ lv: number; tag: string; col: string }> = [
          { lv: piv.pp, tag: 'PP', col: '#2563EB' },
          { lv: piv.r1, tag: 'R1', col: 'rgba(224,90,90,.75)' },
          { lv: piv.s1, tag: 'S1', col: 'rgba(46,196,182,.75)' },
        ];
        levels.forEach(({ lv, tag, col }) => {
          const y = yToPx(lv);
          ctx.save();
          ctx.strokeStyle = col;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(plotW, y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = col;
          ctx.font = canvasFont(600, 10, 'mono');
          ctx.textAlign = 'right';
          ctx.fillText(tag, plotW - 6, y - 3);
          ctx.restore();
        });
        badgeLines.push({
          name: `Pivot(${blockLen})`,
          val: fmtPx(piv.pp, chart.symbol, overrideDec),
          color: '#2563EB',
        });
      }
    } else if (indId === 'structure') {
      drawStructureOverlay(Math.max(2, Math.min(8, p || 3)));
    }
  });

  if (chart.compareSym) {
    badgeLines.push({ name: `CMP: ${chart.compareSym}`, val: '% rel', color: '#7FA8D9' });
  }

  // Drawings Layer (unified Batch 4 Canvas 2D engine — committed drawings only on Layer 1)
  if (options.showDrawings && geom) {
    renderAllDrawings({
      ctx,
      drawings: chart.drawings,
      tempDraw: null, // tempDraw strictly isolated on Layer 2!
      bars,
      geom,
      symbol: chart.symbol,
      timeframe: chart.tf,
      overrideDec,
      selectedIds: options.selectedDrawingIds || chart.selectedDrawingIds || [],
      timezone: effectiveTimezone,
      hiddenGroupIds: options.hiddenGroupIds,
    });
  }

  // Optional Previous Close line
  if (showPrevCloseLine && prevB) {
    const py = yToPx(prevB.c);
    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, py);
    ctx.lineTo(plotW, py);
    ctx.stroke();
    ctx.restore();
  }

  // Live Bid / Ask reference lines (strictly suppressed during historical replay)
  if (!options.isReplayActive && showBidAskLines && options.orderBook && options.orderBook.bestBid > 0 && options.orderBook.bestAsk > 0) {
    const isReal = options.orderBook.depthMode !== 'synthetic-demo' && options.orderBook.depthMode !== 'unavailable';
    if (isReal) {
      const by = yToPx(options.orderBook.bestBid);
      const ay = yToPx(options.orderBook.bestAsk);
      ctx.save();
      ctx.setLineDash([2, 3]);
      ctx.lineWidth = 1;
      ctx.strokeStyle = hexToRgba(bullColor, 0.72);
      ctx.beginPath();
      ctx.moveTo(0, by);
      ctx.lineTo(plotW, by);
      ctx.stroke();
      ctx.strokeStyle = hexToRgba(bearColor, 0.72);
      ctx.beginPath();
      ctx.moveTo(0, ay);
      ctx.lineTo(plotW, ay);
      ctx.stroke();
      if (scaleVisible) {
        ctx.fillStyle = bullColor;
        ctx.font = canvasFont(600, 11, 'mono');
        ctx.textAlign = 'right';
        ctx.fillText(`BID ${fmtPx(options.orderBook.bestBid, chart.symbol, overrideDec)}`, plotW - 4, by + 9);
        ctx.fillStyle = bearColor;
        ctx.fillText(`ASK ${fmtPx(options.orderBook.bestAsk, chart.symbol, overrideDec)}`, plotW - 4, ay - 3);
      }
      ctx.restore();
    }
  }

  // Last Price Line & Tag
  if (lastB) {
    const lastY = yToPx(lastB.c);
    const lastCol = lastB.c >= lastB.o ? bullColor : bearColor;
    if (showLastPriceLine) {
      ctx.save();
      ctx.strokeStyle = lastCol;
      ctx.setLineDash([2, 2]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, lastY);
      ctx.lineTo(plotW, lastY);
      ctx.stroke();
      ctx.restore();
    }
    if (showLastPriceLabel && scaleVisible) {
      ctx.fillStyle = lastCol;
      ctx.fillRect(plotW, lastY - 9, axisR, 18);
      ctx.fillStyle = '#090B0E';
      ctx.font = canvasFont(700, 11, 'mono');
      ctx.textAlign = 'left';
      ctx.fillText(formatScaleVal(lastB.c), plotW + 5, lastY + 3.5);
    }
  }

  // Batch 7 Alert Overlay Layer (horizontal price thresholds + triggered historical markers)
  if (app.showAlertLines !== false && options.alertLines && options.alertLines.length > 0) {
    options.alertLines.forEach((al) => {
      if (!Number.isFinite(al.price) || al.price <= 0) return;
      const ay = yToPx(al.price);
      if (ay < -12 || ay > mainH + 12) return;
      const isPaused = al.status === 'paused';
      const strokeCol =
        isPaused
          ? 'rgba(148, 163, 184, 0.55)'
          : al.direction === 'above'
            ? '#2EC4B6'
            : al.direction === 'below'
              ? '#E05A5A'
              : '#E2A856';

      ctx.save();
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = isPaused ? 1 : 1.3;
      ctx.setLineDash(isPaused ? [2, 4] : [6, 4]);
      ctx.beginPath();
      ctx.moveTo(0, ay);
      ctx.lineTo(plotW, ay);
      ctx.stroke();

      const tagText = `${isPaused ? '⏸ ' : al.direction === 'above' ? '▲ ' : '▼ '}${al.name.slice(0, 14)}`;
      ctx.font = canvasFont(600, 11, 'mono');
      const tw = ctx.measureText(tagText).width + 8;
      const tagX = Math.max(8, plotW - tw - 6);
      ctx.fillStyle = isPaused ? 'rgba(30, 41, 59, 0.85)' : strokeCol;
      ctx.fillRect(tagX, ay - 8, tw, 16);
      ctx.strokeStyle = '#090D16';
      ctx.strokeRect(tagX, ay - 8, tw, 16);
      ctx.fillStyle = isPaused ? '#94A3B8' : '#090D16';
      ctx.textAlign = 'left';
      ctx.fillText(tagText, tagX + 4, ay + 3.5);

      if (scaleVisible) {
        ctx.fillStyle = strokeCol;
        ctx.fillRect(plotW, ay - 8, axisR, 16);
        ctx.fillStyle = '#090D16';
        ctx.font = canvasFont(700, 11, 'mono');
        ctx.fillText(formatScaleVal(al.price), plotW + 4, ay + 3.5);
      }
      ctx.restore();

      alertHitboxes.push({
        alertId: al.alertId,
        x1: tagX,
        y1: ay - 9,
        x2: tagX + tw + (scaleVisible ? axisR : 0),
        y2: ay + 9,
        tooltip: `${al.name} · ${al.summary}`,
      });
    });
  }

  if (app.showAlertMarkers !== false && options.alertMarkers && options.alertMarkers.length > 0) {
    options.alertMarkers.forEach((am) => {
      const idx = findNearestBarIndexByTimestamp(bars, am.timeMs);
      if (!idx || idx.index < startIdx || idx.index >= endIdx) return;
      const cx = iToX(idx.index - startIdx);
      const matchedBar = bars[idx.index];
      const anchorY = am.price != null && Number.isFinite(am.price) ? yToPx(am.price) : yToPx(matchedBar.h) - 10;
      const markerCol =
        am.priority === 'critical'
          ? '#EF4444'
          : am.priority === 'high'
            ? '#F97316'
            : am.priority === 'medium'
              ? '#E2A856'
              : '#38BDF8';

      ctx.save();
      ctx.fillStyle = markerCol;
      ctx.strokeStyle = '#090D16';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(cx, anchorY - 6);
      ctx.lineTo(cx + 5, anchorY);
      ctx.lineTo(cx, anchorY + 6);
      ctx.lineTo(cx - 5, anchorY);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      alertHitboxes.push({
        alertId: am.alertId,
        x1: cx - 7,
        y1: anchorY - 7,
        x2: cx + 7,
        y2: anchorY + 7,
        tooltip: `${am.name} · ${am.summary}`,
      });
    });
  }

  // Batch 8 On-Chart Economic Events Layer (pins along bottom axis)
  if (options.showEconomicEvents !== false && options.economicEvents && options.economicEvents.length > 0) {
    options.economicEvents.forEach((ev) => {
      const nearest = findNearestBarIndexByTimestamp(bars, ev.timestampMs);
      if (!nearest || nearest.index < startIdx || nearest.index >= endIdx) return;
      const cx = iToX(nearest.index - startIdx);
      const cy = mainH - 12;
      const col = ev.impact === 'high' ? '#EF4444' : ev.impact === 'medium' ? '#F59E0B' : '#3B82F6';

      ctx.save();
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx, 0);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = canvasFont(700, 11, 'mono');
      ctx.fillStyle = '#090D16';
      ctx.textAlign = 'center';
      ctx.fillText(ev.country.slice(0, 2), cx, cy + 2.5);
      ctx.restore();

      economicEventHitboxes.push({
        eventId: ev.id,
        event: ev,
        x1: cx - 6,
        y1: cy - 6,
        x2: cx + 6,
        y2: cy + 6,
        tooltip: `${ev.country} · ${ev.title} [${ev.impact.toUpperCase()}]\nActual: ${ev.actual ?? 'N/A'} Forecast: ${ev.forecast ?? 'N/A'} Prev: ${ev.previous ?? 'N/A'}`,
      });
    });
  }

  // Batch 9 Replay Event & Journal Markers Layer
  if (showMarkers !== false && options.replayMarkers && options.replayMarkers.length > 0) {
    const toneColors: Record<ReplayEventMarker['tone'], string> = {
      gold: '#F59E0B',
      emerald: '#10B981',
      rose: '#F43F5E',
      purple: '#A855F7',
      amber: '#FBBF24',
      slate: '#94A3B8',
    };
    options.replayMarkers.forEach((rm) => {
      const idx = findNearestBarIndexByTimestamp(bars, rm.timestampMs);
      if (!idx || idx.index < startIdx || idx.index >= endIdx) return;
      const cx = iToX(idx.index - startIdx);
      const matchedBar = bars[idx.index];
      const anchorY = rm.price != null && Number.isFinite(rm.price) ? yToPx(rm.price) : yToPx(matchedBar.l) + 12;

      ctx.save();
      ctx.fillStyle = toneColors[rm.tone] || '#F59E0B';
      ctx.strokeStyle = '#090D16';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(cx, anchorY, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      replayMarkerHitboxes.push({
        markerId: rm.id,
        marker: rm,
        x1: cx - 8,
        y1: anchorY - 8,
        x2: cx + 8,
        y2: anchorY + 8,
        tooltip: `${rm.title}\n${rm.detail}`,
      });
    });
  }

  // Multi-Pane Sub-Indicators (dynamic height layout; honest overflow disclosure when constrained)
  if (hiddenSubInds.length > 0) {
    const names = hiddenSubInds
      .map((hi) => (hi.kind === 'mevo-script' ? hi.scriptName || 'Script' : normalizeIndicatorId(hi.id).toUpperCase()))
      .join(', ');
    badgeLines.push({
      name: `+${hiddenSubInds.length} sub-pane`,
      val: 'RESIZE TO SHOW',
      color: '#F59E0B',
    });
    ctx.save();
    ctx.font = canvasFont(600, 10, 'mono');
    ctx.fillStyle = '#F59E0B';
    ctx.textAlign = 'right';
    ctx.fillText(`+${hiddenSubInds.length} hidden (${names}) · Resize to show`, plotW - 8, mainH - 6);
    ctx.restore();
  }

  subInds.forEach((si, paneIdx) => {
    const top = mainH + paneGap + paneIdx * (eachSubH + paneGap);
    const subH = eachSubH;
    const sid = normalizeIndicatorId(si.id);

    ctx.fillStyle = 'rgba(7, 11, 20, 0.72)';
    ctx.fillRect(0, top, plotW, subH);
    ctx.strokeStyle = 'rgba(148, 180, 230, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, top);
    ctx.lineTo(w, top);
    ctx.stroke();

    let sData: (number | null)[] = [];
    let sMin = 0;
    let sMax = 100;
    let label = sid.toUpperCase();
    let skipLineStroke = false;
    let unavailableNote: string | null = null;
    let customReadout: string | null = null;
    let hideAxisBounds = false;

    const drawSubHLine = (lv: number, color = 'rgba(148, 180, 230, 0.2)', dash: number[] = [2, 3]) => {
      const ly = top + subH - ((lv - sMin) / (sMax - sMin || 1)) * subH;
      if (ly < top || ly > top + subH) return;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.setLineDash(dash);
      ctx.beginPath();
      ctx.moveTo(0, ly);
      ctx.lineTo(plotW, ly);
      ctx.stroke();
      ctx.restore();
    };

    if (si.kind === 'mevo-script') {
      const res = getMevoScriptResult(si);
      if (!res || !res.success) {
        unavailableNote = res ? 'EXECUTION ERROR' : 'COMPILATION ERROR';
        label = si.scriptName || 'MEVO Script';
        hideAxisBounds = true;
      } else {
        label = `${si.scriptName || 'MEVO Script'} [${res.repaintAudit.rating === 'CONFIRMED_CAUSAL' ? '🛡' : '⏱'}]`;
        let pLo = Infinity;
        let pHi = -Infinity;
        for (const pl of res.plots) {
          for (let i = startIdx; i < endIdx; i++) {
            const v = pl.values[i];
            if (v != null && Number.isFinite(v)) {
              if (v < pLo) pLo = v;
              if (v > pHi) pHi = v;
            }
          }
        }
        for (const hl of res.hlines) {
          if (hl.price < pLo) pLo = hl.price;
          if (hl.price > pHi) pHi = hl.price;
        }

        if (!Number.isFinite(pLo) || !Number.isFinite(pHi) || pHi <= pLo) {
          pLo = 0;
          pHi = 100;
        }
        const span = pHi - pLo || 1;
        sMin = pLo - span * 0.08;
        sMax = pHi + span * 0.08;

        const subYToPx = (v: number) => top + subH - ((v - sMin) / (sMax - sMin || 1)) * subH;

        for (const hl of res.hlines) {
          const hy = subYToPx(hl.price);
          ctx.save();
          ctx.strokeStyle = hl.color || 'rgba(148, 180, 230, 0.25)';
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(0, hy);
          ctx.lineTo(plotW, hy);
          ctx.stroke();
          ctx.restore();
        }

        for (const pl of res.plots) {
          ctx.save();
          ctx.strokeStyle = pl.color || '#2EC4B6';
          ctx.lineWidth = pl.lineWidth || 1.3;
          ctx.beginPath();
          let started = false;
          for (let i = startIdx; i < endIdx; i++) {
            const v = pl.values[i];
            if (v == null || !Number.isFinite(v)) continue;
            const x = iToX(i - startIdx);
            const y = subYToPx(v);
            if (!started) {
              ctx.moveTo(x, y);
              started = true;
            } else ctx.lineTo(x, y);
          }
          ctx.stroke();
          ctx.restore();
        }
        skipLineStroke = true;
      }
    } else if (sid === 'rsi') {
      const rp = Math.max(2, Math.round(si.period || 14));
      sData = cachedCalc(`rsi:${rp}`, barSig, () => calcRSI(closes, rp));
      sMin = 0;
      sMax = 100;
      label = `RSI(${rp})`;
      drawSubHLine(30);
      drawSubHLine(70);
    } else if (sid === 'stoch') {
      const sp = Math.max(2, Math.round(si.period || 14));
      sData = cachedCalc(`stoch:${sp}`, barSig, () => calcStoch(bars, sp));
      sMin = 0;
      sMax = 100;
      label = `STOCH(${sp})`;
      drawSubHLine(20);
      drawSubHLine(80);
    } else if (sid === 'macd') {
      const fast = Math.max(1, Math.round(si.period || 12));
      const slow = Math.max(fast + 1, 26);
      const sigP = 9;
      const m = cachedCalc(`macd:${fast}:${slow}:${sigP}`, barSig, () => calcMACD(closes, fast, slow, sigP));
      sData = m.macd;
      let minM = 0;
      let maxM = 0;
      for (let i = startIdx; i < endIdx; i++) {
        if (m.macd[i] != null) {
          minM = Math.min(minM, m.macd[i]!);
          maxM = Math.max(maxM, m.macd[i]!);
        }
        if (m.sig[i] != null) {
          minM = Math.min(minM, m.sig[i]!);
          maxM = Math.max(maxM, m.sig[i]!);
        }
        if (m.hist[i] != null) {
          minM = Math.min(minM, m.hist[i]!);
          maxM = Math.max(maxM, m.hist[i]!);
        }
      }
      const span = maxM - minM || 1;
      sMin = minM - span * 0.1;
      sMax = maxM + span * 0.1;
      label = `MACD(${fast},${slow},${sigP})`;

      const zeroY = top + subH - ((0 - sMin) / (sMax - sMin || 1)) * subH;
      drawSubHLine(0, 'rgba(148, 180, 230, 0.25)', []);

      for (let i = startIdx; i < endIdx; i++) {
        const hv = m.hist[i];
        if (hv == null) continue;
        const x = iToX(i - startIdx);
        const hy = top + subH - ((hv - sMin) / (sMax - sMin || 1)) * subH;
        ctx.fillStyle = hv >= 0 ? bullColor : bearColor;
        ctx.fillRect(x - Math.max(1, stepX * 0.35), Math.min(zeroY, hy), Math.max(1, stepX * 0.7), Math.abs(hy - zeroY));
      }

      ctx.save();
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      let sigStarted = false;
      for (let i = startIdx; i < endIdx; i++) {
        const sv = m.sig[i];
        if (sv == null || !Number.isFinite(sv)) continue;
        const x = iToX(i - startIdx);
        const y = top + subH - ((sv - sMin) / (sMax - sMin || 1)) * subH;
        if (!sigStarted) {
          ctx.moveTo(x, y);
          sigStarted = true;
        } else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();

      const lastMacd = m.macd[endIdx - 1];
      const lastSig = m.sig[endIdx - 1];
      const lastHist = m.hist[endIdx - 1];
      customReadout = `${label}: ${lastMacd != null && Number.isFinite(lastMacd) ? lastMacd.toFixed(2) : 'N/A'} / SIG ${lastSig != null && Number.isFinite(lastSig) ? lastSig.toFixed(2) : 'N/A'} / H ${lastHist != null && Number.isFinite(lastHist) ? lastHist.toFixed(2) : 'N/A'}`;
    } else if (sid === 'atr') {
      const ap = Math.max(1, Math.round(si.period || 14));
      sData = cachedCalc(`atr:${ap}`, barSig, () => calcATR(bars, ap));
      const valid = sData.slice(startIdx, endIdx).filter((v): v is number => v != null && Number.isFinite(v));
      let lo = valid.length ? Math.min(...valid) * 0.9 : 0;
      let hi = valid.length ? Math.max(...valid) * 1.1 : 1;
      if (hi <= lo) {
        const pad = Math.abs(lo) * 0.05 || 1;
        lo -= pad;
        hi += pad;
      }
      sMin = lo;
      sMax = hi;
      label = `ATR(${ap})`;
    } else if (sid === 'cci') {
      const cp = Math.max(2, Math.round(si.period || 20));
      sData = cachedCalc(`cci:${cp}`, barSig, () => calcCCI(bars, cp));
      let lo = -200;
      let hi = 200;
      for (let i = startIdx; i < endIdx; i++) {
        const v = sData[i];
        if (v == null || !Number.isFinite(v)) continue;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      if (lo < -200 || hi > 200) {
        const pad = (hi - lo) * 0.08;
        lo -= pad;
        hi += pad;
      }
      sMin = lo;
      sMax = hi;
      label = `CCI(${cp})`;
      drawSubHLine(-100);
      drawSubHLine(100);
    } else if (sid === 'mfi') {
      const mp = Math.max(1, Math.round(si.period || 14));
      sData = cachedCalc(`mfi:${mp}`, barSig, () => calcMFI(bars, mp));
      sMin = 0;
      sMax = 100;
      label = `MFI(${mp})`;
      drawSubHLine(20);
      drawSubHLine(80);
    } else if (sid === 'obv') {
      sData = cachedCalc('obv', barSig, () => calcOBV(bars));
      const valid = sData.slice(startIdx, endIdx).filter((v): v is number => v != null && Number.isFinite(v));
      let lo = valid.length ? Math.min(...valid) : 0;
      let hi = valid.length ? Math.max(...valid) : 1;
      if (hi <= lo) {
        const pad = Math.abs(lo) * 0.05 || 1;
        lo -= pad;
        hi += pad;
      }
      sMin = lo;
      sMax = hi;
      label = 'OBV';
    } else if (sid === 'adx') {
      const ap = Math.max(2, Math.round(si.period || 14));
      const a = cachedCalc(`adx:${ap}`, barSig, () => calcADX(bars, ap));
      sData = a.adx;
      sMin = 0;
      sMax = 100;
      label = `ADX(${ap})`;
      drawSubHLine(20);
      drawSubHLine(25);
      const drawDiSeries = (series: (number | null)[], col: string) => {
        ctx.save();
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        let started = false;
        for (let i = startIdx; i < endIdx; i++) {
          const v = series[i];
          if (v == null || !Number.isFinite(v)) continue;
          const x = iToX(i - startIdx);
          const y = top + subH - ((v - sMin) / (sMax - sMin || 1)) * subH;
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      };
      drawDiSeries(a.pdi, bullColor);
      drawDiSeries(a.mdi, bearColor);
      const lastAdx = a.adx[endIdx - 1];
      const lastPdi = a.pdi[endIdx - 1];
      const lastMdi = a.mdi[endIdx - 1];
      customReadout = `${label}: ${lastAdx != null && Number.isFinite(lastAdx) ? lastAdx.toFixed(1) : 'N/A'} / +DI ${lastPdi != null && Number.isFinite(lastPdi) ? lastPdi.toFixed(1) : 'N/A'} / -DI ${lastMdi != null && Number.isFinite(lastMdi) ? lastMdi.toFixed(1) : 'N/A'}`;
    } else if (sid === 'cvd') {
      const rawReset = si.params?.resetMode;
      const resetMode =
        rawReset === 'exchange-session' || rawReset === 'none' || rawReset === 'custom-session' || rawReset === 'daily-utc'
          ? rawReset
          : 'daily-utc';
      const maPeriod = Math.max(2, Math.round(si.period || 14));
      const ofSig = `${barSig}|${tradesSig}|${effMkt}`;
      const ofRes = cachedCalc(`cvd:${resetMode}:${maPeriod}`, ofSig, () =>
        computeOrderFlowAnalytics({
          bars,
          trades,
          stepMs,
          marketType: effMkt,
          symbol: chart.symbol,
          baseQuality: tradeQuality,
          config: { resetMode, maPeriod, anomalyZThreshold: 2.2 },
        })
      );
      const isSynth = ofRes.quality.isSynthetic || ofRes.quality.classification === 'synthetic';
      const provTag = isSynth ? ' [SYNTHETIC]' : ofRes.quality.completeness === 'partial' ? ' [PARTIAL]' : '';
      label = `CVD(${resetMode}, MA${maPeriod})${provTag}`;
      if (ofRes.quality.completeness === 'unavailable' || !ofRes.points.length) {
        unavailableNote = `${label}: UNAVAILABLE — ${(ofRes.quality.notes[0] || 'No verified trade delta').slice(0, 56)}`;
        skipLineStroke = true;
        hideAxisBounds = true;
      } else {
        sData = ofRes.points.map((pt) => pt.cvd);
        let lo = Infinity;
        let hi = -Infinity;
        for (let i = startIdx; i < endIdx; i++) {
          const pt = ofRes.points[i];
          if (!pt) continue;
          if (Number.isFinite(pt.cvd)) {
            if (pt.cvd < lo) lo = pt.cvd;
            if (pt.cvd > hi) hi = pt.cvd;
          }
          if (pt.cvdMa != null && Number.isFinite(pt.cvdMa)) {
            if (pt.cvdMa < lo) lo = pt.cvdMa;
            if (pt.cvdMa > hi) hi = pt.cvdMa;
          }
        }
        if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
          lo = -1;
          hi = 1;
        } else if (hi <= lo) {
          const pad = Math.abs(lo) * 0.1 || 1;
          lo -= pad;
          hi += pad;
        } else {
          const pad = (hi - lo) * 0.08;
          lo -= pad;
          hi += pad;
        }
        sMin = lo;
        sMax = hi;

        // Session-reset vertical dividers
        ctx.save();
        ctx.strokeStyle = 'rgba(148, 180, 230, 0.22)';
        ctx.setLineDash([2, 3]);
        ctx.lineWidth = 1;
        for (let i = startIdx; i < endIdx; i++) {
          if (ofRes.points[i]?.sessionBoundary) {
            const bx = iToX(i - startIdx);
            ctx.beginPath();
            ctx.moveTo(bx, top);
            ctx.lineTo(bx, top + subH);
            ctx.stroke();
          }
        }
        ctx.restore();

        if (sMin <= 0 && sMax >= 0) {
          drawSubHLine(0, 'rgba(148, 180, 230, 0.25)', [3, 3]);
        }

        // CVD moving average overlay line
        ctx.save();
        ctx.strokeStyle = '#F59E0B';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        let maStarted = false;
        for (let i = startIdx; i < endIdx; i++) {
          const v = ofRes.points[i]?.cvdMa;
          if (v == null || !Number.isFinite(v)) continue;
          const x = iToX(i - startIdx);
          const y = top + subH - ((v - sMin) / (sMax - sMin || 1)) * subH;
          if (!maStarted) {
            ctx.moveTo(x, y);
            maStarted = true;
          } else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();

        const lastPt = ofRes.points[endIdx - 1];
        customReadout = `${label}: ${lastPt && Number.isFinite(lastPt.cvd) ? lastPt.cvd.toFixed(2) : 'N/A'}`;
      }
    } else if (sid === 'bardelta') {
      skipLineStroke = true;
      const zLookback = Math.max(6, Math.round(si.period || 24));
      const ofSig = `${barSig}|${tradesSig}|${effMkt}`;
      const ofRes = cachedCalc(`bardelta:${zLookback}`, ofSig, () =>
        computeOrderFlowAnalytics({
          bars,
          trades,
          stepMs,
          marketType: effMkt,
          symbol: chart.symbol,
          baseQuality: tradeQuality,
          config: { resetMode: 'none', maPeriod: 14, anomalyZThreshold: 2.2, zLookback },
        })
      );
      const isSynth = ofRes.quality.isSynthetic || ofRes.quality.classification === 'synthetic';
      const provTag = isSynth ? ' [SYNTHETIC]' : ofRes.quality.completeness === 'partial' ? ' [PARTIAL]' : '';
      label = `DELTA(Z${zLookback})${provTag}`;
      if (ofRes.quality.completeness === 'unavailable' || !ofRes.points.length) {
        unavailableNote = `${label}: UNAVAILABLE — ${(ofRes.quality.notes[0] || 'No verified trade delta').slice(0, 56)}`;
        hideAxisBounds = true;
      } else {
        sData = ofRes.points.map((pt) => pt.barDelta);
        let lo = 0;
        let hi = 0;
        for (let i = startIdx; i < endIdx; i++) {
          const d = ofRes.points[i]?.barDelta;
          if (d != null && Number.isFinite(d)) {
            if (d < lo) lo = d;
            if (d > hi) hi = d;
          }
        }
        const maxAbs = Math.max(Math.abs(lo), Math.abs(hi));
        const span = maxAbs > 0 ? maxAbs * 1.15 : 1;
        sMin = -span;
        sMax = span;

        const zeroY = top + subH - ((0 - sMin) / (sMax - sMin || 1)) * subH;
        drawSubHLine(0, 'rgba(148, 180, 230, 0.25)', []);

        const bw = Math.max(1, stepX * 0.7);
        for (let i = startIdx; i < endIdx; i++) {
          const pt = ofRes.points[i];
          if (!pt || !Number.isFinite(pt.barDelta)) continue;
          const x = iToX(i - startIdx);
          const dy = top + subH - ((pt.barDelta - sMin) / (sMax - sMin || 1)) * subH;
          const rectTop = Math.min(zeroY, dy);
          const rectH = Math.max(1, Math.abs(dy - zeroY));
          ctx.fillStyle = pt.barDelta >= 0 ? bullColor : bearColor;
          ctx.fillRect(x - bw * 0.5, rectTop, bw, rectH);
          if (pt.isAnomaly) {
            ctx.save();
            ctx.strokeStyle = '#F59E0B';
            ctx.lineWidth = 1.2;
            ctx.strokeRect(x - bw * 0.5, rectTop, bw, rectH);
            ctx.fillStyle = '#F59E0B';
            ctx.beginPath();
            ctx.arc(x, pt.barDelta >= 0 ? Math.max(top + 3, dy - 3) : Math.min(top + subH - 3, dy + 3), 2, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        }
        const lastPt = ofRes.points[endIdx - 1];
        const zStr = lastPt?.deltaZScore != null && Number.isFinite(lastPt.deltaZScore) ? lastPt.deltaZScore.toFixed(2) : 'N/A';
        customReadout = `${label}: ${lastPt && Number.isFinite(lastPt.barDelta) ? lastPt.barDelta.toFixed(2) : 'N/A'} / Z ${zStr}`;
      }
    }

    if (!skipLineStroke && sData.length > 0) {
      ctx.save();
      ctx.strokeStyle = sid === 'adx' ? si.color || '#E2A856' : si.color || '#38BDF8';
      ctx.lineWidth = sid === 'adx' ? 1.4 : 1.3;
      ctx.beginPath();
      let started = false;
      for (let i = startIdx; i < endIdx; i++) {
        const v = sData[i];
        if (v == null || !Number.isFinite(v)) continue;
        const x = iToX(i - startIdx);
        const y = top + subH - ((v - sMin) / (sMax - sMin || 1)) * subH;
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    }

    const lastS = sData[endIdx - 1];
    ctx.font = canvasFont(600, 11, 'mono');
    ctx.fillStyle = unavailableNote ? '#F59E0B' : si.color || '#38BDF8';
    ctx.textAlign = 'left';
    ctx.fillText(
      unavailableNote ||
        customReadout ||
        `${label}: ${lastS != null && !Number.isNaN(lastS) ? lastS.toFixed(2) : 'N/A'}`,
      8,
      top + 12
    );
    ctx.fillStyle = '#6E7A8A';
    if (hideAxisBounds) {
      ctx.fillText('N/A', plotW + 6, top + 11);
    } else {
      ctx.fillText(sMax.toFixed(1), plotW + 6, top + 11);
      ctx.fillText(sMin.toFixed(1), plotW + 6, top + subH - 4);
    }
  });

  return { alertHitboxes, economicEventHitboxes, replayMarkerHitboxes };
}

/**
 * Layer 2: Interactive layer. Crosshair, transient hover readout, tempDraw preview,
 * magnetic snap ring, right border separator.
 */
export function renderLayer2Interactive(
  ctx: CanvasRenderingContext2D,
  prep: PreparedChartData,
  chart: ChartConfig,
  transientHover: ChartHoverState | null,
  sharedCrosshair: SharedCrosshairState | null,
  tempDraw: DrawingObject | null,
  snapIndicator: SnapIndicatorState | null | undefined,
  selectedDrawingIds: number[] | undefined,
  options: {
    showDrawings: boolean;
    sync: SyncState;
    hiddenGroupIds?: Set<string>;
  }
): {
  ohlcBar: Bar | null;
  lastBar: Bar | null;
  isHistoricalHover: boolean;
  badges: IndicatorBadge[];
  crosshairNoMatch: boolean;
  transformedLabel: string | null;
  timezoneLabel: string;
  crosshairTs: number | null;
} {
  const {
    w,
    h,
    rawBarsEmpty,
    slice,
    plotW,
    mainH,
    totalSubH,
    axisR,
    crosshairColor,
    crosshairStyle,
    scaleVisible,
    showTimeAxis,
    effectiveTimezone,
    isDailyOrHigher,
    timezoneLabel,
    transformedLabel,
    badgeLines,
    lastB,
    bars,
    startIdx,
    pxToY,
    iToX,
    formatScaleVal,
    geom,
  } = prep;

  ctx.clearRect(0, 0, w, h);
  if (rawBarsEmpty || !slice.length) {
    return {
      ohlcBar: null,
      lastBar: null,
      isHistoricalHover: false,
      badges: [],
      crosshairNoMatch: false,
      transformedLabel: null,
      timezoneLabel,
      crosshairTs: null,
    };
  }

  // Active in-progress drawing preview (tempDraw) isolated on Layer 2!
  if (options.showDrawings && tempDraw && geom) {
    renderAllDrawings({
      ctx,
      drawings: [],
      tempDraw,
      bars,
      geom,
      symbol: chart.symbol,
      timeframe: chart.tf,
      overrideDec: prep.overrideDec,
      selectedIds: [],
      timezone: effectiveTimezone,
      hiddenGroupIds: options.hiddenGroupIds,
    });
  }

  // Crosshair (timestamp-primary sync with honest no-match indicator)
  let crosshairNoMatch = false;
  let ch: { localIdx: number; y: number | null; matchedTs?: number } | null = null;
  const effHover = transientHover ?? (chart.hoverBarIdx != null ? { barIdx: chart.hoverBarIdx, y: chart.hoverY } : null);

  if (effHover && effHover.barIdx != null) {
    ch = {
      localIdx: effHover.barIdx - startIdx,
      y: effHover.y ?? null,
      matchedTs: bars[effHover.barIdx]?.t,
    };
  } else if (options.sync.crosshair && sharedCrosshair) {
    const targetTs = sharedCrosshair.ts;
    if (Number.isFinite(targetTs) && targetTs > 0) {
      const m = findNearestBarIndexByTimestamp(bars, targetTs);
      if (m && m.withinTolerance) {
        ch = { localIdx: m.index - startIdx, y: null, matchedTs: m.bar.t };
      } else {
        crosshairNoMatch = true;
      }
    } else if (typeof sharedCrosshair.ratio === 'number') {
      ch = { localIdx: Math.round(sharedCrosshair.ratio * (slice.length - 1)), y: null };
    }
  }

  let crosshairTs: number | null = null;
  if (ch && ch.localIdx >= 0 && ch.localIdx < slice.length) {
    const cx = iToX(ch.localIdx);
    crosshairTs = slice[ch.localIdx]?.t ?? null;
    ctx.save();
    ctx.strokeStyle = crosshairColor;
    applyLineStyle(ctx, crosshairStyle, 1);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, mainH + totalSubH);
    ctx.stroke();
    if (ch.y != null && ch.y <= mainH) {
      ctx.beginPath();
      ctx.moveTo(0, ch.y);
      ctx.lineTo(plotW, ch.y);
      ctx.stroke();
      if (scaleVisible) {
        ctx.fillStyle = '#1D2430';
        ctx.fillRect(plotW, ch.y - 8, axisR, 16);
        ctx.fillStyle = '#E6EAF0';
        ctx.font = canvasFont(500, 11, 'mono');
        ctx.textAlign = 'left';
        ctx.fillText(formatScaleVal(pxToY(ch.y)), plotW + 5, ch.y + 3);
      }
    }
    if (showTimeAxis && crosshairTs != null) {
      const tsLabel = formatTimestampInTimezone(crosshairTs, effectiveTimezone, isDailyOrHigher ? 'date' : 'date-time');
      ctx.font = canvasFont(600, 11, 'mono');
      const tw = ctx.measureText(tsLabel).width + 10;
      const bx = Math.max(2, Math.min(plotW - tw - 2, cx - tw * 0.5));
      ctx.fillStyle = '#1D2430';
      ctx.fillRect(bx, mainH + totalSubH + 2, tw, 17);
      ctx.strokeStyle = crosshairColor;
      ctx.setLineDash([]);
      ctx.strokeRect(bx, mainH + totalSubH + 2, tw, 17);
      ctx.fillStyle = '#E6EAF0';
      ctx.textAlign = 'center';
      ctx.fillText(tsLabel, bx + tw * 0.5, mainH + totalSubH + 14);
    }
    ctx.restore();
  } else if (crosshairNoMatch) {
    ctx.save();
    ctx.fillStyle = 'rgba(226, 168, 86, 0.16)';
    ctx.strokeStyle = 'rgba(226, 168, 86, 0.45)';
    ctx.lineWidth = 1;
    const bx = Math.max(8, plotW - 108);
    ctx.fillRect(bx, 6, 100, 18);
    ctx.strokeRect(bx, 6, 100, 18);
    ctx.fillStyle = '#E2A856';
    ctx.font = canvasFont(600, 11, 'mono');
    ctx.textAlign = 'center';
    ctx.fillText('SYNC: NO MATCH', bx + 50, 18);
    ctx.restore();
  }

  // Magnet Snap Ring Indicator
  if (snapIndicator) {
    const si = snapIndicator;
    ctx.save();
    ctx.strokeStyle = si.interpolated ? '#E2A856' : '#2EC4B6';
    ctx.fillStyle = si.interpolated ? 'rgba(226,168,86,0.18)' : 'rgba(46,196,182,0.18)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(si.x, si.y, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.font = canvasFont(700, 11, 'mono');
    ctx.fillStyle = si.interpolated ? '#E2A856' : '#2EC4B6';
    ctx.textAlign = 'left';
    ctx.fillText(si.label, si.x + 9, si.y - 6);
    ctx.restore();
  }

  // Right border separator
  ctx.strokeStyle = 'rgba(148, 180, 230, 0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(plotW + 0.5, 0);
  ctx.lineTo(plotW + 0.5, h);
  ctx.stroke();

  const isHistoricalHover =
    effHover?.barIdx != null && effHover.barIdx >= 0 && effHover.barIdx < bars.length - 1;
  const ohlcBar =
    ch && ch.localIdx >= 0 && ch.localIdx < slice.length
      ? slice[ch.localIdx]
      : effHover?.barIdx != null && bars[effHover.barIdx]
        ? bars[effHover.barIdx]
        : lastB;

  return {
    ohlcBar,
    lastBar: lastB,
    isHistoricalHover,
    badges: badgeLines,
    crosshairNoMatch,
    transformedLabel,
    timezoneLabel,
    crosshairTs,
  };
}

const preparedChartCache = new Map<string, PreparedChartData>();
const lastChartBadgesCache = new Map<string, IndicatorBadge[]>();

/**
 * Releases cached PreparedChartData and indicator badge snapshots for a closed chart
 * (or all charts when chartId is omitted).
 */
export function clearChartRenderCache(chartId?: string): void {
  if (chartId) {
    preparedChartCache.delete(chartId);
    lastChartBadgesCache.delete(chartId);
  } else {
    preparedChartCache.clear();
    lastChartBadgesCache.clear();
  }
}

/**
 * Composites all 3 coordinated chart layers (background, market data, interactive overlay)
 * into a single offscreen canvas suitable for faithful PNG export or snapshots.
 */
export function compositeChartLayers(target: ChartLayerCanvases | HTMLCanvasElement | null): HTMLCanvasElement | null {
  if (!target) return null;
  if (typeof HTMLCanvasElement !== 'undefined' && target instanceof HTMLCanvasElement) {
    return target;
  }
  const layers = target as ChartLayerCanvases;
  const w = layers.layer0.width;
  const h = layers.layer0.height;
  if (w <= 0 || h <= 0) return layers.layer2;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  if (!ctx) return layers.layer2;
  ctx.drawImage(layers.layer0, 0, 0);
  ctx.drawImage(layers.layer1, 0, 0);
  ctx.drawImage(layers.layer2, 0, 0);
  return out;
}

/**
 * Coordinated 3-Layer Chart Rendering Pipeline (Stage 1A primary path).
 * Only invalidates and redraws canvases marked in dirtyLayers.
 * Layer 2-only redraws reuse cached PreparedChartData to skip geometry/scale/bar-signature recomputation.
 */
export function renderLayeredChart(
  canvases: ChartLayerCanvases,
  wrap: HTMLElement,
  chart: ChartConfig,
  rawBars: Bar[],
  adapter: MarketDataAdapter,
  options: LayeredRenderOptions,
  dirtyLayers: DirtyLayers
): ChartRenderResult {
  const renderStartMs = nowPerfMs();

  const rect = wrap.getBoundingClientRect();
  const w = Math.max(100, Math.floor(rect.width));
  const h = Math.max(80, Math.floor(rect.height));
  const dpr = window.devicePixelRatio || 1;

  let sizeChanged = false;
  const layers = [canvases.layer0, canvases.layer1, canvases.layer2];
  for (const c of layers) {
    if (c.width !== w * dpr || c.height !== h * dpr) {
      c.width = w * dpr;
      c.height = h * dpr;
      sizeChanged = true;
    }
  }

  const effectiveDirty: DirtyLayers = sizeChanged
    ? { layer0: true, layer1: true, layer2: true }
    : { ...dirtyLayers };

  const ctx0 = canvases.layer0.getContext('2d');
  const ctx1 = canvases.layer1.getContext('2d');
  const ctx2 = canvases.layer2.getContext('2d');
  if (!ctx0 || !ctx1 || !ctx2) {
    return { ohlcBar: null, badges: [] };
  }

  ctx0.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx1.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx2.setTransform(dpr, 0, 0, dpr, 0, 0);

  const cachedPrep = preparedChartCache.get(chart.id);
  const canReusePrep =
    !effectiveDirty.layer0 &&
    !effectiveDirty.layer1 &&
    Boolean(cachedPrep) &&
    cachedPrep!.w === w &&
    cachedPrep!.h === h &&
    cachedPrep!.dpr === dpr;

  const prep = canReusePrep
    ? cachedPrep!
    : prepareChartGeometryAndData(wrap, w, h, chart, rawBars, adapter, options, renderStartMs);

  if (!canReusePrep) {
    preparedChartCache.set(chart.id, prep);
  }

  if (effectiveDirty.layer0) {
    renderLayer0Background(ctx0, prep, chart, options);
  }

  let hitboxes: {
    alertHitboxes?: AlertOverlayHitbox[];
    economicEventHitboxes?: EconomicEventHitbox[];
    replayMarkerHitboxes?: ReplayMarkerHitbox[];
  } = {};
  if (effectiveDirty.layer1) {
    // Reset badge list if prep was reused across a layer1-only invalidation
    prep.badgeLines = [];
    hitboxes = renderLayer1Data(ctx1, prep, chart, adapter, options);
    lastChartBadgesCache.set(chart.id, prep.badgeLines);
  } else if (canReusePrep && lastChartBadgesCache.has(chart.id)) {
    prep.badgeLines = lastChartBadgesCache.get(chart.id)!;
  }

  let interactiveRes: {
    ohlcBar: Bar | null;
    lastBar?: Bar | null;
    isHistoricalHover?: boolean;
    badges: IndicatorBadge[];
    crosshairNoMatch?: boolean;
    transformedLabel?: string | null;
    timezoneLabel?: string;
    crosshairTs?: number | null;
  } = {
    ohlcBar: prep.lastB,
    lastBar: prep.lastB,
    badges: prep.badgeLines,
  };
  if (effectiveDirty.layer2) {
    interactiveRes = renderLayer2Interactive(
      ctx2,
      prep,
      chart,
      options.transientHover ?? (chart.hoverBarIdx != null ? { barIdx: chart.hoverBarIdx, y: chart.hoverY ?? null } : null),
      options.sharedCrosshair,
      options.tempDraw ?? chart.tempDraw ?? null,
      options.snapIndicator,
      options.selectedDrawingIds || chart.selectedDrawingIds,
      options
    );
  }

  const totalRenderMs = nowPerfMs() - renderStartMs;
  perfDiagnostics.recordChartRender(chart.id, totalRenderMs, prep.indicatorMs, prep.cacheHits, prep.cacheMisses, prep.bars.length);

  return {
    ...interactiveRes,
    ...hitboxes,
    hiddenSubPaneCount: prep.hiddenSubInds.length,
    hiddenSubPaneNames: prep.hiddenSubInds.map((i) =>
      i.kind === 'mevo-script' ? i.scriptName || 'Script' : normalizeIndicatorId(i.id)
    ),
    geom: prep.geom,
  };
}

/**
 * Backward-compatible single-canvas wrapper.
 * Runs all 3 coordinated passes onto a single canvas without mutating chart.geom.
 */
export function renderChartCanvas(
  canvas: HTMLCanvasElement,
  wrap: HTMLElement,
  chart: ChartConfig,
  rawBars: Bar[],
  adapter: MarketDataAdapter,
  options: {
    showDrawings: boolean;
    showVP: boolean;
    showSessions: boolean;
    sync: SyncState;
    sharedCrosshair: SharedCrosshairState | null;
    appearance?: Partial<ChartAppearancePrefs>;
    selectedDrawingIds?: number[];
    hiddenGroupIds?: Set<string>;
    snapIndicator?: SnapIndicatorState | null;
    orderBook?: LiveOrderBookState | null;
    alertLines?: ChartAlertLineOverlay[];
    alertMarkers?: ChartAlertMarkerOverlay[];
    economicEvents?: ChartEconomicEventOverlay[];
    showEconomicEvents?: boolean;
    isReplayActive?: boolean;
    replayMarkers?: ChartReplayMarkerOverlay[];
  }
): ChartRenderResult {
  const renderStartMs = nowPerfMs();
  const rect = wrap.getBoundingClientRect();
  const w = Math.max(100, Math.floor(rect.width));
  const h = Math.max(80, Math.floor(rect.height));
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return { ohlcBar: null, badges: [] };

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const prep = prepareChartGeometryAndData(wrap, w, h, chart, rawBars, adapter, options, renderStartMs);

  renderLayer0Background(ctx, prep, chart, options);
  const hitboxes = renderLayer1Data(ctx, prep, chart, adapter, options);
  const interactiveRes = renderLayer2Interactive(
    ctx,
    prep,
    chart,
    chart.hoverBarIdx != null ? { barIdx: chart.hoverBarIdx, y: chart.hoverY ?? null } : null,
    options.sharedCrosshair,
    chart.tempDraw ?? null,
    options.snapIndicator,
    options.selectedDrawingIds || chart.selectedDrawingIds,
    options
  );

  const totalRenderMs = nowPerfMs() - renderStartMs;
  perfDiagnostics.recordChartRender(chart.id, totalRenderMs, prep.indicatorMs, prep.cacheHits, prep.cacheMisses, prep.bars.length);

  return {
    ...interactiveRes,
    ...hitboxes,
    hiddenSubPaneCount: prep.hiddenSubInds.length,
    hiddenSubPaneNames: prep.hiddenSubInds.map((i) =>
      i.kind === 'mevo-script' ? i.scriptName || 'Script' : normalizeIndicatorId(i.id)
    ),
    geom: prep.geom,
  };
}
