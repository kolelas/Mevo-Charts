import type {
  Bar,
  ChartAppearancePrefs,
  ChartConfig,
  FootprintBar,
  IndicatorConfig,
  LiveOrderBookState,
  PriceScaleMode,
  SharedCrosshairState,
  SyncState,
} from '../types/mevo';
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
  calcDonchian,
  calcEMA,
  calcHMA,
  calcHeikinAshi,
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
  timestampMs: number;
  title: string;
  country: string;
  currency: string;
  impact: 'high' | 'medium' | 'low' | 'none';
  actual?: string;
  forecast?: string;
  previous?: string;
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

export interface ChartReplayMarkerOverlay {
  id: string;
  kind:
    | 'trade_entry_long'
    | 'trade_entry_short'
    | 'trade_exit'
    | 'annotation'
    | 'alert_event'
    | 'economic_event'
    | 'structure_obs';
  timestampMs: number;
  price?: number | null;
  title: string;
  detail: string;
  sourceId?: string;
  tone: 'gold' | 'emerald' | 'rose' | 'purple' | 'amber' | 'slate';
}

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
  if (customBg && customBg !== '#090E1B') {
    ctx.fillStyle = customBg;
    ctx.fillRect(0, 0, w, h);
  } else {
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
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
  }

  if (!rawBars.length) {
    const effMkt = adapter.getEffectiveMarket(chart.marketType);
    const key = seriesKeyOf(effMkt, chart.symbol, chart.tf, chart.seriesType, chart.contractType, chart.pair);
    const st = adapter.getSeriesState(key);
    ctx.textAlign = 'center';
    if (adapter.mode === 'disconnected') {
      ctx.fillStyle = '#E2A856';
      ctx.font = '600 12px Plus Jakarta Sans, sans-serif';
      ctx.fillText('MARKET DATA UNAVAILABLE — ADAPTER DISCONNECTED', w / 2, h / 2 - 8);
      ctx.fillStyle = '#9AA5B4';
      ctx.font = '11px Plus Jakarta Sans, sans-serif';
      ctx.fillText('Switch feed mode above or import a Binance/OHLC CSV file.', w / 2, h / 2 + 12);
    } else if (st?.error) {
      ctx.fillStyle = '#E05A5A';
      ctx.font = '600 12px Plus Jakarta Sans, sans-serif';
      ctx.fillText(`BINANCE FEED ERROR — ${chart.symbol} (${chart.tf})`, w / 2, h / 2 - 8);
      ctx.fillStyle = '#9AA5B4';
      ctx.font = '11px Plus Jakarta Sans, sans-serif';
      ctx.fillText(st.error.slice(0, 90), w / 2, h / 2 + 12);
    } else {
      ctx.fillStyle = '#60A5FA';
      ctx.font = '600 12px Plus Jakarta Sans, sans-serif';
      ctx.fillText(`SYNCING ${effMkt.toUpperCase()} · ${chart.symbol} (${chart.tf})…`, w / 2, h / 2 - 8);
      ctx.fillStyle = '#9AA5B4';
      ctx.font = '11px Plus Jakarta Sans, sans-serif';
      ctx.fillText('Fetching Binance archives, REST gap-fill, and opening live WebSocket stream.', w / 2, h / 2 + 12);
    }
    return { ohlcBar: null, badges: [] };
  }

  const rawSig = computeBarsSignature(rawBars);
  const cachedCalc = <T,>(key: string, sig: string, fn: () => T): T => {
    const t0 = nowPerfMs();
    const res = sharedIndicatorCache.getOrCompute(chart.id, key, sig, fn);
    indicatorMs += nowPerfMs() - t0;
    if (res.hit) cacheHits++;
    else cacheMisses++;
    return res.value;
  };

  let transformedLabel: string | null = null;
  let transformedMeta: Array<{ kind: string; boxCount?: number }> | undefined;
  let transformedBoxSize: number | undefined;
  let bars: Bar[] = rawBars;

  if (chart.type === 'heikin') {
    bars = cachedCalc('derived:heikin', rawSig, () => calcHeikinAshi(rawBars));
    transformedLabel = 'HEIKIN ASHI (Smoothed)';
  } else if (chart.type === 'renko') {
    const r = cachedCalc('derived:renko', rawSig, () => calcRenkoWithMeta(rawBars));
    bars = r.bars;
    transformedLabel = r.label;
    transformedBoxSize = r.boxSize;
  } else if (chart.type === 'range') {
    const r = cachedCalc('derived:range', rawSig, () => calcRangeBarsWithMeta(rawBars));
    bars = r.bars;
    transformedLabel = r.label;
    transformedBoxSize = r.boxSize;
  } else if (chart.type === 'linebreak') {
    const r = cachedCalc('derived:linebreak', rawSig, () => calcLineBreak(rawBars, 3));
    bars = r.bars;
    transformedMeta = r.meta;
    transformedLabel = r.label;
  } else if (chart.type === 'kagi') {
    const r = cachedCalc('derived:kagi', rawSig, () => calcKagi(rawBars, 1.2));
    bars = r.bars;
    transformedMeta = r.meta;
    transformedLabel = r.label;
    transformedBoxSize = r.boxSize;
  } else if (chart.type === 'pnf') {
    const r = cachedCalc('derived:pnf', rawSig, () => calcPointAndFigure(rawBars, 3));
    bars = r.bars;
    transformedMeta = r.meta;
    transformedLabel = r.label;
    transformedBoxSize = r.boxSize;
  }

  const barSig = bars === rawBars ? rawSig : computeBarsSignature(bars);
  const effMkt = adapter.getEffectiveMarket(chart.marketType);
  const effectiveTimezone = resolveEffectiveTimezone(chart.timeAxisConfig?.timezone, effMkt);
  const timezoneLabel = formatShortTzLabel(chart.timeAxisConfig?.timezone, effMkt);
  const stepMs = TF_MS[chart.tf] || 3_600_000;
  const trades = adapter.getTrades(chart.symbol, chart.marketType);
  const tradeQuality = adapter.getTradeDataQuality(chart.symbol, chart.marketType);
  const tradesSig = `${trades.length}:${trades[0]?.id ?? 0}:${trades[trades.length - 1]?.id ?? 0}:${tradeQuality.connectionState}`;

  const isIndicatorOverlay = (ind: IndicatorConfig): boolean => {
    if (ind.kind === 'mevo-script') {
      return ind.scriptOverlay !== false;
    }
    return Boolean(IND_CATALOG.find((c) => c.id === ind.id)?.overlay);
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

  const subInds = chart.indicators
    .filter((i) => i.visible && !isIndicatorOverlay(i))
    .slice(0, 3);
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
  const eachSubH = subInds.length
    ? Math.min(84, Math.max(46, Math.floor(((h - axisB) * 0.34) / subInds.length)))
    : 0;
  const totalSubH = subInds.length ? subInds.length * (eachSubH + paneGap) : 0;
  const mainH = Math.max(60, h - axisB - totalSubH);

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

  chart.geom = {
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

  // Background Watermark
  if (showWatermark) {
    ctx.save();
    ctx.fillStyle = 'rgba(148, 180, 230, 0.055)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const wmText = app.watermarkText?.trim() || `${chart.symbol} · ${chart.tf.toUpperCase()}`;
    ctx.font = `700 ${Math.max(24, Math.min(54, Math.floor(plotW * 0.08)))}px Plus Jakarta Sans, sans-serif`;
    ctx.fillText(wmText, plotW * 0.5, mainH * 0.48);
    ctx.restore();
  }

  // Subtle Grid & Price/Time Axes
  ctx.strokeStyle = gridColor;
  ctx.lineWidth = 1;
  const gridRows = 5;
  ctx.font = '10px JetBrains Mono, monospace';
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

  const isDailyOrHigher =
    chart.tf === '1d' ||
    chart.tf === '2d' ||
    chart.tf === '3d' ||
    chart.tf === '1w' ||
    chart.tf === '10d' ||
    chart.tf === '1mo';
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
    ctx.font = '600 9px JetBrains Mono, monospace';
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
    // Session shading windows
    for (const sp of sessRes.spans) {
      const sx = iToX(sp.startIdx - startIdx) - stepX * 0.5;
      const ex = iToX(sp.endIdx - startIdx) + stepX * 0.5;
      ctx.fillStyle = hexToRgba(sp.color, shadeAlpha);
      ctx.fillRect(sx, 0, Math.max(2, ex - sx), mainH);
      ctx.fillStyle = hexToRgba(sp.color, 0.72);
      ctx.font = '600 8.5px JetBrains Mono, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(sp.name.toUpperCase(), sx + 3, 10);
    }
    // Day/session separators
    if (!isDailyOrHigher && sessRes.separators.length > 0) {
      ctx.strokeStyle = 'rgba(96, 165, 250, 0.28)';
      ctx.fillStyle = 'rgba(147, 197, 253, 0.55)';
      ctx.font = '9px JetBrains Mono, monospace';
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
    // Open / Close markers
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
    // Reference levels (PDH/PDL, PWH/PWL, PMH/PML, OR, IB, prev session H/L)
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
      ctx.font = '600 8.5px JetBrains Mono, monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`${lv.label} ${fmtPx(lv.price, chart.symbol, overrideDec)}`, x2 - 3, y - 3);
    }
    ctx.restore();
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

      // POC, VAH, VAL horizontal lines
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
      ctx.font = '600 9px JetBrains Mono, monospace';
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
  } else if (chart.type === 'kagi') {
    for (let i = 0; i < slice.length; i++) {
      const b = slice[i];
      const meta = transformedMeta?.[startIdx + i];
      const isYang = meta?.kind === 'YANG';
      const x = iToX(i);
      const y1 = yToPx(b.o);
      const y2 = yToPx(b.c);
      ctx.strokeStyle = isYang ? bullColor : bearColor;
      ctx.lineWidth = isYang ? 2.6 : 1.1;
      ctx.beginPath();
      ctx.moveTo(x, y1);
      ctx.lineTo(x, y2);
      if (i + 1 < slice.length) {
        ctx.lineTo(iToX(i + 1), y2);
      }
      ctx.stroke();
    }
  } else if (chart.type === 'pnf') {
    const boxSz = transformedBoxSize || (pMax - pMin) / 40 || 1;
    ctx.font = `700 ${Math.max(8, Math.min(12, Math.floor(bw * 0.95)))}px JetBrains Mono, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    slice.forEach((b, i) => {
      const meta = transformedMeta?.[startIdx + i];
      const isX = meta?.kind === 'X' || b.c >= b.o;
      const x = iToX(i);
      const col = isX ? bullColor : bearColor;
      ctx.fillStyle = col;
      const lo = Math.min(b.l, b.h);
      const hi = Math.max(b.l, b.h);
      const count = Math.max(1, Math.min(40, Math.round((hi - lo) / boxSz) || 1));
      for (let k = 0; k <= count; k++) {
        const px = lo + k * boxSz;
        ctx.fillText(isX ? 'X' : 'O', x, yToPx(px));
      }
    });
  } else {
    slice.forEach((b, i) => {
      const x = iToX(i);
      const up = b.c >= b.o;
      const prevC = i > 0 ? slice[i - 1].c : b.o;
      const colorUp = chart.type === 'hollow' ? b.c >= prevC : up;
      const fillCol = colorUp ? bullColor : bearColor;
      const wickCol = colorUp ? wickUpColor : wickDownColor;
      const bdrCol = colorUp ? borderUpColor : borderDownColor;
      const yo = yToPx(b.o);
      const yc = yToPx(b.c);
      const yh = yToPx(b.h);
      const yl = yToPx(b.l);
      ctx.strokeStyle = wickCol;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, yh);
      ctx.lineTo(x, yl);
      ctx.stroke();
      const top = Math.min(yo, yc);
      const bHeight = Math.max(1.5, Math.abs(yc - yo));
      if (chart.type === 'hollow' && up) {
        ctx.fillStyle = customBg || '#080C17';
        ctx.strokeStyle = bdrCol;
        ctx.fillRect(x - bw / 2, top, bw, bHeight);
        ctx.strokeRect(x - bw / 2, top, bw, bHeight);
      } else {
        ctx.fillStyle = fillCol;
        ctx.fillRect(x - bw / 2, top, bw, bHeight);
        if (borderUpColor !== bullColor || borderDownColor !== bearColor) {
          ctx.strokeStyle = bdrCol;
          ctx.strokeRect(x - bw / 2, top, bw, bHeight);
        }
      }
      // Subtle marker for resampled bars with missing base candles
      if (showMarkers && b.hasMissingBaseBars) {
        ctx.fillStyle = '#F59E0B';
        ctx.fillRect(x - 1.5, 4, 3, 3);
      }
    });
  }
  ctx.restore();

  if (transformedLabel) {
    ctx.save();
    ctx.fillStyle = 'rgba(226, 168, 86, 0.14)';
    ctx.strokeStyle = 'rgba(226, 168, 86, 0.42)';
    ctx.lineWidth = 1;
    ctx.font = '600 8.5px JetBrains Mono, monospace';
    const tw = ctx.measureText(transformedLabel).width + 12;
    ctx.fillRect(8, mainH - 22, tw, 15);
    ctx.strokeRect(8, mainH - 22, tw, 15);
    ctx.fillStyle = '#E2A856';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(transformedLabel, 14, mainH - 14.5);
    ctx.restore();
  }

  // Compare Overlay (aligned by tail count rather than hardcoded 260)
  if (chart.compareSym) {
    const cmpAll = adapter.getBars(chart.compareSym, chart.tf, bars.length, chart.marketType);
    if (cmpAll.length >= 10) {
      const cb = cmpAll.slice(-slice.length);
      const c0 = cb[0].c || 1;
      const b0 = slice[0].c || 1;
      const xOff = slice.length - cb.length;
      ctx.save();
      ctx.strokeStyle = '#7FA8D9';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 2]);
      ctx.beginPath();
      cb.forEach((b, i) => {
        const pct = (b.c - c0) / c0;
        const mapped = b0 * (1 + pct);
        const x = iToX(xOff + i);
        const y = yToPx(mapped);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.restore();
    }
  }

  // Overlay Indicators (cached closes & derived arrays)
  const closes = cachedCalc('closes', barSig, () => bars.map((b) => b.c));
  const badgeLines: IndicatorBadge[] = [];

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
              ctx.strokeRect(
                lv.stackedBuy ? cx + 1 : cx - halfW,
                topY,
                halfW - 1,
                boxH
              );
            }

            if (fpCfg.showText && boxH >= 8.5 && stepX >= 58) {
              ctx.font = `${lv.isPoc ? '700 ' : ''}8.5px JetBrains Mono, monospace`;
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
              ctx.font = '8.5px JetBrains Mono, monospace';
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
        // Compact LOD when zoomed out: mark POC dot & stacked imbalance indicator cleanly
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

    // Transparent coverage watermark on canvas when Footprint is active
    const fpStatusText =
      coveredCount === 0
        ? `FP: NO AGGTRADES LOADED (${effMkt.toUpperCase()})`
        : completeCount === coveredCount
          ? `FP: ${coveredCount}/${slice.length} BARS · TRADE-DERIVED`
          : `FP: ${coveredCount}/${slice.length} BARS (${completeCount} COMPLETE · PARTIAL)`;
    ctx.font = '600 9px JetBrains Mono, monospace';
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

  let structOverlayDrawn = false;

  const drawStructureOverlay = (pivotRadius = 3) => {
    if (structOverlayDrawn) return;
    structOverlayDrawn = true;
    const ms = cachedCalc(`smc:${pivotRadius}`, barSig, () => analyzeMarketStructure(bars, pivotRadius));

    // Draw Unmitigated Fair Value Gaps
    ctx.save();
    ms.fvgs.forEach((fvg) => {
      if (fvg.mitigated || fvg.index < startIdx - 10) return;
      const xStart = iToX(Math.max(0, fvg.index - startIdx));
      const yTop = yToPx(fvg.high);
      const yBot = yToPx(fvg.low);
      ctx.fillStyle = fvg.direction === 'BULLISH' ? 'rgba(46, 196, 182, 0.12)' : 'rgba(224, 90, 90, 0.12)';
      ctx.fillRect(xStart, yTop, plotW - xStart, Math.max(2, yBot - yTop));
      ctx.strokeStyle = fvg.direction === 'BULLISH' ? 'rgba(46, 196, 182, 0.4)' : 'rgba(224, 90, 90, 0.4)';
      ctx.lineWidth = 0.8;
      ctx.strokeRect(xStart, yTop, plotW - xStart, Math.max(2, yBot - yTop));
    });

    // Draw BOS / CHoCH horizontal break segments & badges (skip duplicate MSS at same bar/level as CHoCH)
    const structuralBreaks = ms.events.filter((ev) => ev.type === 'BOS' || ev.type === 'CHoCH');
    ctx.font = '700 9px JetBrains Mono, monospace';
    structuralBreaks.slice(-8).forEach((ev) => {
      if (ev.index < startIdx) return;
      const x1 = iToX(Math.max(0, ev.brokenSwingIndex - startIdx));
      const x2 = iToX(ev.index - startIdx);
      const y = yToPx(ev.level);
      const col = ev.direction === 'BULLISH' ? '#2EC4B6' : '#E05A5A';
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.1;
      ctx.setLineDash(ev.type === 'CHoCH' ? [2, 2] : [5, 2]);
      ctx.beginPath();
      ctx.moveTo(x1, y);
      ctx.lineTo(x2, y);
      ctx.stroke();
      ctx.fillStyle = col;
      ctx.textAlign = 'center';
      ctx.fillText(ev.type, (x1 + x2) / 2, y - 3);
    });
    ctx.restore();
    badgeLines.push({
      name: 'SMC',
      val: ms.regime.replace('_', ' '),
      color: '#F59E0B',
    });
  };

  if (chart.showStructure) {
    drawStructureOverlay(3);
  }

  chart.indicators.forEach((ind) => {
    if (!ind.visible) return;
    if (ind.kind === 'mevo-script') {
      if (ind.scriptOverlay === false) return; // handled in subInds
      const res = getMevoScriptResult(ind);
      if (!res || !res.success) {
        badgeLines.push({
          name: ind.scriptName || 'MEVO Script',
          val: res ? 'EXEC ERROR' : 'COMPILE ERROR',
          color: '#E05A5A',
        });
        return;
      }

      // Draw Hlines
      res.hlines.forEach((hl) => {
        const y = yToPx(hl.price);
        ctx.save();
        ctx.strokeStyle = hl.color || '#78909C';
        ctx.lineWidth = hl.lineWidth || 1;
        ctx.setLineDash(hl.linestyle === 'dashed' ? [4, 4] : hl.linestyle === 'dotted' ? [2, 2] : []);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(plotW, y);
        ctx.stroke();
        ctx.restore();
      });

      // Draw Plots
      res.plots.forEach((pl) => {
        if (pl.style === 'histogram' || pl.style === 'columns') {
          const zeroY = yToPx(0);
          for (let i = startIdx; i < endIdx; i++) {
            const v = pl.values[i];
            if (v == null || !Number.isFinite(v)) continue;
            const x = iToX(i - startIdx);
            const y = yToPx(v);
            ctx.fillStyle = pl.colors?.[i] || pl.color || '#2EC4B6';
            const colW = Math.max(2, stepX * 0.6);
            ctx.fillRect(x - colW / 2, Math.min(zeroY, y), colW, Math.abs(y - zeroY));
          }
        } else if (pl.style === 'circles') {
          for (let i = startIdx; i < endIdx; i++) {
            const v = pl.values[i];
            if (v == null || !Number.isFinite(v)) continue;
            const x = iToX(i - startIdx);
            const y = yToPx(v);
            ctx.fillStyle = pl.colors?.[i] || pl.color || '#2EC4B6';
            ctx.beginPath();
            ctx.arc(x, y, (pl.lineWidth || 1.4) * 1.5, 0, Math.PI * 2);
            ctx.fill();
          }
        } else {
          drawLine(pl.values, pl.color || ind.color, pl.lineWidth || ind.width, null);
        }
      });

      // Draw Markers
      res.markers.forEach((m) => {
        if (m.barIndex < startIdx || m.barIndex >= endIdx) return;
        const x = iToX(m.barIndex - startIdx);
        const y = yToPx(m.price);
        ctx.save();
        ctx.fillStyle = m.color;
        ctx.beginPath();
        if (m.shape === 'triangle_up') {
          ctx.moveTo(x, y + 12);
          ctx.lineTo(x - 5, y + 20);
          ctx.lineTo(x + 5, y + 20);
        } else {
          ctx.moveTo(x, y - 12);
          ctx.lineTo(x - 5, y - 20);
          ctx.lineTo(x + 5, y - 20);
        }
        ctx.fill();
        if (m.text) {
          ctx.font = '700 9px JetBrains Mono, monospace';
          ctx.textAlign = 'center';
          ctx.fillText(m.text, x, m.shape === 'triangle_up' ? y + 30 : y - 24);
        }
        ctx.restore();
      });

      const lastPlot = res.plots[0];
      const lastVal = lastPlot?.values[endIdx - 1];
      const valStr = lastVal != null ? fmtPx(lastVal, chart.symbol, overrideDec) : res.repaintAudit.rating;
      badgeLines.push({
        name: `${ind.scriptName || 'MEVO Script'} (${res.repaintAudit.rating === 'CONFIRMED_CAUSAL' ? '🛡' : '⏱'})`,
        val: valStr,
        color: ind.color || '#2EC4B6',
      });
      return;
    }

    const meta = IND_CATALOG.find((m) => m.id === ind.id);
    if (!meta || !meta.overlay) return;
    const p = ind.period || meta.period || 20;
    if (ind.id === 'ema') {
      const s = cachedCalc(`ema:${p}`, barSig, () => calcEMA(closes, p));
      drawLine(s, ind.color, ind.width);
      badgeLines.push({ name: `EMA ${p}`, val: fmtPx(s[endIdx - 1], chart.symbol, overrideDec), color: ind.color });
    } else if (ind.id === 'sma') {
      const s = cachedCalc(`sma:${p}`, barSig, () => calcSMA(closes, p));
      drawLine(s, ind.color, ind.width);
      badgeLines.push({ name: `SMA ${p}`, val: fmtPx(s[endIdx - 1], chart.symbol, overrideDec), color: ind.color });
    } else if (ind.id === 'wma') {
      const s = cachedCalc(`wma:${p}`, barSig, () => calcWMA(closes, p));
      drawLine(s, ind.color, ind.width);
      badgeLines.push({ name: `WMA ${p}`, val: fmtPx(s[endIdx - 1], chart.symbol, overrideDec), color: ind.color });
    } else if (ind.id === 'hma') {
      const s = cachedCalc(`hma:${p}`, barSig, () => calcHMA(closes, p));
      drawLine(s, ind.color, ind.width);
      badgeLines.push({ name: `HMA ${p}`, val: fmtPx(s[endIdx - 1], chart.symbol, overrideDec), color: ind.color });
    } else if (ind.id === 'kama') {
      const s = cachedCalc(`kama:${p}`, barSig, () => calcKAMA(closes, p));
      drawLine(s, ind.color, ind.width);
      badgeLines.push({ name: `KAMA ${p}`, val: fmtPx(s[endIdx - 1], chart.symbol, overrideDec), color: ind.color });
    } else if (ind.id === 'vwap') {
      const res = cachedCalc('vwap', barSig, () => calcSessionVWAP(bars));
      drawLine(res.vwap, ind.color, ind.width, [4, 3]);
      drawLine(res.upper1, 'rgba(96, 165, 250, 0.35)', 0.9, [2, 3]);
      drawLine(res.lower1, 'rgba(96, 165, 250, 0.35)', 0.9, [2, 3]);
      badgeLines.push({ name: 'VWAP(UTC)', val: fmtPx(res.vwap[endIdx - 1], chart.symbol, overrideDec), color: ind.color });
    } else if (ind.id === 'avwap') {
      const lookbackStart = Math.max(0, endIdx - p);
      let minIdx = lookbackStart;
      for (let k = lookbackStart; k < endIdx; k++) {
        if (bars[k].l < bars[minIdx].l) minIdx = k;
      }
      const av = cachedCalc(`avwap:${minIdx}`, barSig, () => calcAnchoredVWAP(bars, minIdx));
      drawLine(av, ind.color, ind.width, [2, 2]);
      badgeLines.push({ name: `AVWAP(#${minIdx})`, val: fmtPx(av[endIdx - 1], chart.symbol, overrideDec), color: ind.color });
    } else if (ind.id === 'bb') {
      const bb = cachedCalc(`bb:${p}:2`, barSig, () => calcBB(closes, p, 2));
      drawLine(bb.mid, ind.color, 1, [2, 2]);
      drawLine(bb.up, ind.color, 1.1);
      drawLine(bb.dn, ind.color, 1.1);
      badgeLines.push({ name: `BB(${p})`, val: fmtPx(bb.mid[endIdx - 1], chart.symbol, overrideDec), color: ind.color });
    } else if (ind.id === 'dc') {
      const dc = cachedCalc(`dc:${p}`, barSig, () => calcDonchian(bars, p));
      drawLine(dc.upper, ind.color, 1.1);
      drawLine(dc.mid, ind.color, 0.9, [3, 2]);
      drawLine(dc.lower, ind.color, 1.1);
      badgeLines.push({ name: `DC(${p})`, val: fmtPx(dc.mid[endIdx - 1], chart.symbol, overrideDec), color: ind.color });
    } else if (ind.id === 'kc') {
      const kc = cachedCalc(`kc:${p}:14:1.5`, barSig, () => {
        const mid = calcEMA(closes, p);
        const atr = calcATR(bars, 14);
        const up = mid.map((m, i) => (m != null && atr[i] != null ? m + atr[i]! * 1.5 : null));
        const dn = mid.map((m, i) => (m != null && atr[i] != null ? m - atr[i]! * 1.5 : null));
        return { mid, up, dn };
      });
      drawLine(kc.up, ind.color, 1.1, [3, 2]);
      drawLine(kc.dn, ind.color, 1.1, [3, 2]);
      badgeLines.push({ name: `KC(${p})`, val: fmtPx(kc.mid[endIdx - 1], chart.symbol, overrideDec), color: ind.color });
    } else if (ind.id === 'supertrend') {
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
    } else if (ind.id === 'ichimoku') {
      const conv = bars.map((_, i) =>
        i < 8 ? null : (Math.max(...bars.slice(i - 8, i + 1).map((x) => x.h)) + Math.min(...bars.slice(i - 8, i + 1).map((x) => x.l))) / 2
      );
      const base = bars.map((_, i) =>
        i < 25 ? null : (Math.max(...bars.slice(i - 25, i + 1).map((x) => x.h)) + Math.min(...bars.slice(i - 25, i + 1).map((x) => x.l))) / 2
      );
      const spanA = conv.map((v, i) => (v != null && base[i] != null ? (v + base[i]!) / 2 : null));
      const spanB = bars.map((_, i) =>
        i < 51 ? null : (Math.max(...bars.slice(i - 51, i + 1).map((x) => x.h)) + Math.min(...bars.slice(i - 51, i + 1).map((x) => x.l))) / 2
      );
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
      badgeLines.push({ name: 'Ichimoku', val: fmtPx(base[endIdx - 1], chart.symbol), color: ind.color });
    } else if (ind.id === 'pivots') {
      const segStart = Math.max(0, endIdx - Math.max(4, p));
      const seg = bars.slice(segStart, endIdx);
      const ph = Math.max(...seg.map((x) => x.h));
      const pl = Math.min(...seg.map((x) => x.l));
      const pc = seg[seg.length - 1].c;
      const pp = (ph + pl + pc) / 3;
      const r1 = 2 * pp - pl;
      const s1 = 2 * pp - ph;
      [pp, r1, s1].forEach((lv, k) => {
        const y = yToPx(lv);
        ctx.save();
        ctx.strokeStyle = k === 0 ? '#2563EB' : k === 1 ? 'rgba(224,90,90,.55)' : 'rgba(46,196,182,.55)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(plotW, y);
        ctx.stroke();
        ctx.restore();
      });
      badgeLines.push({ name: 'Pivot', val: fmtPx(pp, chart.symbol), color: '#2563EB' });
    } else if (ind.id === 'structure') {
      drawStructureOverlay(Math.max(2, Math.min(8, p || 3)));
    }
  });

  if (chart.compareSym) {
    badgeLines.push({ name: `CMP: ${chart.compareSym}`, val: '% rel', color: '#7FA8D9' });
  }

  // Drawings Layer (unified Batch 4 Canvas 2D engine — never invalidates indicator cache)
  if (options.showDrawings && chart.geom) {
    renderAllDrawings({
      ctx,
      drawings: chart.drawings,
      tempDraw: chart.tempDraw,
      bars,
      geom: chart.geom,
      symbol: chart.symbol,
      timeframe: chart.tf,
      overrideDec,
      selectedIds: options.selectedDrawingIds || chart.selectedDrawingIds || [],
      timezone: effectiveTimezone,
      hiddenGroupIds: options.hiddenGroupIds,
    });
  }

  // Optional Previous Close line
  const lastB = slice[slice.length - 1];
  const prevB = slice.length >= 2 ? slice[slice.length - 2] : null;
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

  // Live Bid / Ask reference lines (strictly suppressed during historical replay so live prices never leak)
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
        ctx.font = '600 8.5px JetBrains Mono, monospace';
        ctx.textAlign = 'right';
        ctx.fillText(`BID ${fmtPx(options.orderBook.bestBid, chart.symbol, overrideDec)}`, plotW - 4, by + 9);
        ctx.fillStyle = bearColor;
        ctx.fillText(`ASK ${fmtPx(options.orderBook.bestAsk, chart.symbol, overrideDec)}`, plotW - 4, ay - 3);
      }
      ctx.restore();
    }
  }

  // Last Price Line & Tag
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
    ctx.font = '700 10px JetBrains Mono, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(formatScaleVal(lastB.c), plotW + 5, lastY + 3.5);
  }

  // Batch 7 Alert Overlay Layer (horizontal price thresholds + triggered historical markers, separate from drawings)
  const alertHitboxes: AlertOverlayHitbox[] = [];
  const economicEventHitboxes: EconomicEventHitbox[] = [];
  const replayMarkerHitboxes: ReplayMarkerHitbox[] = [];
  if (options.alertLines && options.alertLines.length > 0) {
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

      const shortName = al.name.length > 18 ? `${al.name.slice(0, 17)}…` : al.name;
      const tagText = `${isPaused ? '⏸' : '🔔'} ${shortName} · ${formatScaleVal(al.price)}`;
      ctx.setLineDash([]);
      ctx.font = '600 9px JetBrains Mono, monospace';
      const tw = ctx.measureText(tagText).width + 12;
      const bx = Math.max(4, plotW - tw - 8);
      const by = Math.max(4, Math.min(mainH - 20, ay - 9));
      ctx.fillStyle = isPaused ? 'rgba(15, 23, 42, 0.92)' : 'rgba(9, 14, 27, 0.94)';
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = 1;
      ctx.fillRect(bx, by, tw, 17);
      ctx.strokeRect(bx, by, tw, 17);
      ctx.fillStyle = isPaused ? '#94A3B8' : '#E2E8F0';
      ctx.textAlign = 'left';
      ctx.fillText(tagText, bx + 6, by + 11.5);
      ctx.restore();

      alertHitboxes.push({
        alertId: al.alertId,
        x1: bx,
        y1: by,
        x2: bx + tw,
        y2: by + 17,
        tooltip: `${al.name} (${al.status.toUpperCase()}) · ${al.summary}`,
      });
    });
  }

  if (options.alertMarkers && options.alertMarkers.length > 0 && bars.length > 0) {
    const minVisibleTs = slice[0]?.t ?? 0;
    const maxVisibleTs = (slice[slice.length - 1]?.t ?? 0) + stepMs;
    options.alertMarkers.forEach((am) => {
      if (am.timeMs < minVisibleTs - stepMs || am.timeMs > maxVisibleTs + stepMs) return;
      const match = findNearestBarIndexByTimestamp(bars, am.timeMs, stepMs * 1.5);
      if (!match || match.index < startIdx || match.index >= endIdx) return;
      const cx = iToX(match.index - startIdx);
      const refPrice = am.price != null && Number.isFinite(am.price) ? am.price : match.bar.h;
      const cy = Math.max(12, Math.min(mainH - 12, yToPx(refPrice) - 10));
      const badgeCol =
        am.priority === 'critical'
          ? '#F87171'
          : am.priority === 'high'
            ? '#FBBF24'
            : '#38BDF8';

      ctx.save();
      ctx.fillStyle = badgeCol;
      ctx.strokeStyle = '#090E1B';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 6);
      ctx.lineTo(cx + 6, cy);
      ctx.lineTo(cx, cy + 6);
      ctx.lineTo(cx - 6, cy);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      alertHitboxes.push({
        alertId: am.alertId,
        x1: cx - 8,
        y1: cy - 8,
        x2: cx + 8,
        y2: cy + 8,
        tooltip: `Triggered: ${am.name} · ${am.summary}`,
      });
    });
  }

  // Batch 8 On-Chart Economic Events Layer (flags/pins along bottom axis)
  if (options.showEconomicEvents !== false && options.economicEvents && options.economicEvents.length > 0 && bars.length > 0) {
    const minVisibleTs = slice[0]?.t ?? 0;
    const maxVisibleTs = (slice[slice.length - 1]?.t ?? 0) + stepMs;

    options.economicEvents.forEach((ev) => {
      if (ev.timestampMs < minVisibleTs - stepMs || ev.timestampMs > maxVisibleTs + stepMs) return;
      const match = findNearestBarIndexByTimestamp(bars, ev.timestampMs, stepMs * 1.5);
      if (!match || match.index < startIdx || match.index >= endIdx) return;

      const cx = iToX(match.index - startIdx);
      const pinY = mainH - 14;

      // Color coding by impact
      const isHigh = ev.impact === 'high';
      const isMed = ev.impact === 'medium';
      const pinColor = isHigh ? '#F43F5E' : isMed ? '#F59E0B' : '#64748B';
      const pinBorder = '#090E1B';

      ctx.save();
      // Vertical dashed reference line from bottom pin to low of candle
      const candleLowY = Math.min(mainH - 26, yToPx(match.bar.l));
      ctx.strokeStyle = isHigh ? 'rgba(244, 63, 94, 0.25)' : 'rgba(255, 255, 255, 0.12)';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(cx, pinY - 10);
      ctx.lineTo(cx, Math.max(10, candleLowY));
      ctx.stroke();
      ctx.setLineDash([]);

      // Draw pin circle
      ctx.fillStyle = pinColor;
      ctx.strokeStyle = pinBorder;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, pinY, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Pin text / badge (cluster count or event mark)
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 8.5px JetBrains Mono, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (ev.clusterCount && ev.clusterCount > 1) {
        ctx.fillText(String(ev.clusterCount), cx, pinY + 0.5);
      } else {
        ctx.fillText(ev.country.slice(0, 2) || '📅', cx, pinY + 0.5);
      }
      ctx.restore();

      const tooltipText = `📅 [${ev.country}] ${ev.title} (${ev.impact.toUpperCase()})\nActual: ${ev.actual || '—'} | Exp: ${ev.forecast || '—'} | Prior: ${ev.previous || '—'}${ev.surpriseDiff ? ` | Surprise: ${ev.surpriseDiff}` : ''}${ev.clusterCount && ev.clusterCount > 1 ? ` (+${ev.clusterCount - 1} more releases)` : ''}`;

      economicEventHitboxes.push({
        eventId: ev.id,
        event: ev,
        x1: cx - 11,
        y1: pinY - 11,
        x2: cx + 11,
        y2: pinY + 11,
        tooltip: tooltipText
      });
    });
  }

  // Batch 9 Replay Event & Journal Markers Layer (strictly <= current replay timestamp)
  if (options.replayMarkers && options.replayMarkers.length > 0 && bars.length > 0) {
    const minVisibleTs = slice[0]?.t ?? 0;
    const maxVisibleTs = (slice[slice.length - 1]?.t ?? 0) + stepMs;
    const toneColor = (tone: ChartReplayMarkerOverlay['tone']) => {
      switch (tone) {
        case 'emerald':
          return '#34D399';
        case 'rose':
          return '#FB7185';
        case 'gold':
          return '#FBBF24';
        case 'purple':
          return '#A78BFA';
        case 'amber':
          return '#F59E0B';
        default:
          return '#94A3B8';
      }
    };

    options.replayMarkers.forEach((rm) => {
      if (rm.timestampMs < minVisibleTs - stepMs || rm.timestampMs > maxVisibleTs + stepMs) return;
      const match = findNearestBarIndexByTimestamp(bars, rm.timestampMs, stepMs * 1.5);
      if (!match || match.index < startIdx || match.index >= endIdx) return;

      const cx = iToX(match.index - startIdx);
      const col = toneColor(rm.tone);
      const isLong = rm.kind === 'trade_entry_long';
      const isShort = rm.kind === 'trade_entry_short';
      const isExit = rm.kind === 'trade_exit';

      const anchorY =
        rm.price != null && Number.isFinite(rm.price)
          ? Math.max(12, Math.min(mainH - 18, yToPx(rm.price)))
          : isLong
            ? Math.min(mainH - 22, yToPx(match.bar.l) + 14)
            : Math.max(14, yToPx(match.bar.h) - 14);

      ctx.save();
      ctx.fillStyle = col;
      ctx.strokeStyle = '#090A0F';
      ctx.lineWidth = 1.4;

      if (isLong) {
        ctx.beginPath();
        ctx.moveTo(cx, anchorY - 5);
        ctx.lineTo(cx - 5.5, anchorY + 5);
        ctx.lineTo(cx + 5.5, anchorY + 5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (isShort) {
        ctx.beginPath();
        ctx.moveTo(cx, anchorY + 5);
        ctx.lineTo(cx - 5.5, anchorY - 5);
        ctx.lineTo(cx + 5.5, anchorY - 5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (isExit) {
        ctx.beginPath();
        ctx.moveTo(cx, anchorY - 6);
        ctx.lineTo(cx + 6, anchorY);
        ctx.lineTo(cx, anchorY + 6);
        ctx.lineTo(cx - 6, anchorY);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(cx, anchorY, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();

      replayMarkerHitboxes.push({
        markerId: rm.id,
        marker: rm,
        x1: cx - 9,
        y1: anchorY - 9,
        x2: cx + 9,
        y2: anchorY + 9,
        tooltip: `${rm.title}\n${rm.detail}`,
      });
    });
  }

  // Multi-Pane Sub-Indicators (renders all active sub-panes cleanly up to 3)
  subInds.forEach((si, paneIdx) => {
    const top = mainH + paneGap + paneIdx * (eachSubH + paneGap);
    const subH = eachSubH;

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
    let label = si.id.toUpperCase();
    let skipLineStroke = false;
    let unavailableNote: string | null = null;

    if (si.kind === 'mevo-script') {
      const res = getMevoScriptResult(si);
      if (!res || !res.success) {
        unavailableNote = res ? 'EXECUTION ERROR' : 'COMPILATION ERROR';
        label = si.scriptName || 'MEVO Script';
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

        // Draw Hlines
        res.hlines.forEach((hl) => {
          const y = subYToPx(hl.price);
          ctx.save();
          ctx.strokeStyle = hl.color || 'rgba(148, 180, 230, 0.25)';
          ctx.lineWidth = hl.lineWidth || 1;
          ctx.setLineDash(hl.linestyle === 'dashed' ? [3, 3] : hl.linestyle === 'dotted' ? [2, 2] : []);
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(plotW, y);
          ctx.stroke();
          ctx.restore();
        });

        // Draw Plots
        res.plots.forEach((pl) => {
          if (pl.style === 'histogram' || pl.style === 'columns') {
            const zeroY = subYToPx(0);
            for (let i = startIdx; i < endIdx; i++) {
              const v = pl.values[i];
              if (v == null || !Number.isFinite(v)) continue;
              const x = iToX(i - startIdx);
              const y = subYToPx(v);
              ctx.fillStyle = pl.colors?.[i] || pl.color || '#2EC4B6';
              const colW = Math.max(2, stepX * 0.6);
              ctx.fillRect(x - colW / 2, Math.min(zeroY, y), colW, Math.abs(y - zeroY));
            }
          } else {
            ctx.save();
            ctx.strokeStyle = pl.color || si.color || '#2EC4B6';
            ctx.lineWidth = pl.lineWidth || si.width || 1.3;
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
              } else {
                ctx.lineTo(x, y);
              }
            }
            ctx.stroke();
            ctx.restore();
          }
        });

        // Draw Markers
        res.markers.forEach((m) => {
          if (m.barIndex < startIdx || m.barIndex >= endIdx) return;
          const x = iToX(m.barIndex - startIdx);
          const y = subYToPx(m.price);
          ctx.fillStyle = m.color;
          ctx.beginPath();
          ctx.arc(x, y, 4, 0, Math.PI * 2);
          ctx.fill();
        });

        skipLineStroke = true;
      }
    } else if (si.id === 'cvd' || si.id === 'bardelta') {
      const ofRes = cachedCalc(`of:${chart.tf}`, `${barSig}:${tradesSig}`, () =>
        computeOrderFlowAnalytics({
          bars,
          trades,
          stepMs,
          marketType: effMkt,
          symbol: chart.symbol,
          baseQuality: tradeQuality,
        })
      );

      if (ofRes.quality.completeness === 'unavailable') {
        unavailableNote = 'UNAVAILABLE (Requires verified taker volume or aggTrades)';
        label = si.id === 'cvd' ? 'CVD' : 'Bar Delta';
      } else if (si.id === 'cvd') {
        sData = ofRes.points.map((pt) => (pt.hasVerifiedDelta ? pt.cvd : null));
        const maSeries = ofRes.points.map((pt) => (pt.hasVerifiedDelta ? pt.cvdMa : null));
        const vals = sData.slice(startIdx, endIdx).filter((v): v is number => v != null);
        const maVals = maSeries.slice(startIdx, endIdx).filter((v): v is number => v != null);
        const lo = vals.length ? Math.min(...vals, ...maVals, 0) : -1;
        const hi = vals.length ? Math.max(...vals, ...maVals, 0) : 1;
        const span = hi - lo || 1;
        sMin = lo - span * 0.1;
        sMax = hi + span * 0.1;
        label = `CVD (${ofRes.quality.completeness.toUpperCase()})`;

        // Zero reference & session reset lines
        const zeroY = top + subH - ((0 - sMin) / (sMax - sMin || 1)) * subH;
        ctx.save();
        ctx.strokeStyle = 'rgba(154,165,180,0.25)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(0, zeroY);
        ctx.lineTo(plotW, zeroY);
        ctx.stroke();
        for (let i = startIdx; i < endIdx; i++) {
          if (ofRes.points[i]?.sessionBoundary) {
            const x = iToX(i - startIdx);
            ctx.strokeStyle = 'rgba(96,165,250,0.32)';
            ctx.beginPath();
            ctx.moveTo(x, top);
            ctx.lineTo(x, top + subH);
            ctx.stroke();
          }
        }
        // Dashed CVD MA
        ctx.strokeStyle = '#F59E0B';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 2]);
        ctx.beginPath();
        let maStarted = false;
        for (let i = startIdx; i < endIdx; i++) {
          const mv = maSeries[i];
          if (mv == null) continue;
          const x = iToX(i - startIdx);
          const y = top + subH - ((mv - sMin) / (sMax - sMin || 1)) * subH;
          if (!maStarted) {
            ctx.moveTo(x, y);
            maStarted = true;
          } else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      } else {
        skipLineStroke = true;
        sData = ofRes.points.map((pt) => (pt.hasVerifiedDelta ? pt.barDelta : null));
        const vals = sData.slice(startIdx, endIdx).filter((v): v is number => v != null);
        const mx = Math.max(0.0001, ...vals.map(Math.abs));
        sMin = -mx * 1.18;
        sMax = mx * 1.18;
        label = `Bar Delta (${ofRes.quality.dataSource.includes('aggTrades') ? 'AGG+KLINE' : 'TAKER'})`;
        const zeroY = top + subH - ((0 - sMin) / (sMax - sMin)) * subH;
        ctx.save();
        ctx.strokeStyle = 'rgba(154,165,180,0.28)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(0, zeroY);
        ctx.lineTo(plotW, zeroY);
        ctx.stroke();
        ctx.restore();

        for (let i = startIdx; i < endIdx; i++) {
          const dv = sData[i];
          if (dv == null) continue;
          const pt = ofRes.points[i];
          const x = iToX(i - startIdx);
          const vy = top + subH - ((dv - sMin) / (sMax - sMin)) * subH;
          ctx.fillStyle = dv >= 0 ? hexToRgba(bullColor, 0.72) : hexToRgba(bearColor, 0.72);
          ctx.fillRect(
            x - Math.max(1, stepX * 0.34),
            Math.min(zeroY, vy),
            Math.max(1.5, stepX * 0.68),
            Math.max(1, Math.abs(vy - zeroY))
          );
          if (pt?.isAnomaly) {
            ctx.fillStyle = '#F59E0B';
            ctx.fillRect(x - 2, dv >= 0 ? Math.max(top + 2, vy - 5) : Math.min(top + subH - 5, vy + 2), 4, 3);
          }
        }
      }
    } else if (si.id === 'rsi') {
      const rp = si.period || 14;
      sData = cachedCalc(`rsi:${rp}`, barSig, () => calcRSI(closes, rp));
      sMin = 0;
      sMax = 100;
      label = `RSI (${rp})`;
    } else if (si.id === 'macd') {
      const m = cachedCalc('macd:12:26:9', barSig, () => calcMACD(closes));
      sData = m.macd;
      const vals = m.macd.slice(startIdx, endIdx).filter((v): v is number => v != null);
      const sigVals = m.sig.slice(startIdx, endIdx).filter((v): v is number => v != null);
      const mx = Math.max(0.0001, ...vals.map(Math.abs), ...sigVals.map(Math.abs));
      sMin = -mx * 1.2;
      sMax = mx * 1.2;
      label = 'MACD (12,26,9)';
      m.hist.slice(startIdx, endIdx).forEach((hv, k) => {
        if (hv == null) return;
        const x = iToX(k);
        const zeroY = top + subH - ((0 - sMin) / (sMax - sMin)) * subH;
        const vy = top + subH - ((hv - sMin) / (sMax - sMin)) * subH;
        ctx.fillStyle = hv >= 0 ? hexToRgba(bullColor, 0.45) : hexToRgba(bearColor, 0.45);
        ctx.fillRect(
          x - Math.max(1, stepX * 0.3),
          Math.min(zeroY, vy),
          Math.max(1.5, stepX * 0.6),
          Math.abs(vy - zeroY)
        );
      });
      // Signal line
      ctx.save();
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 1;
      ctx.beginPath();
      let sigStarted = false;
      for (let i = startIdx; i < endIdx; i++) {
        const sv = m.sig[i];
        if (sv == null) continue;
        const x = iToX(i - startIdx);
        const y = top + subH - ((sv - sMin) / (sMax - sMin)) * subH;
        if (!sigStarted) {
          ctx.moveTo(x, y);
          sigStarted = true;
        } else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    } else if (si.id === 'atr') {
      const ap = si.period || 14;
      sData = cachedCalc(`atr:${ap}`, barSig, () => calcATR(bars, ap));
      const vals = sData.slice(startIdx, endIdx).filter((v): v is number => v != null);
      sMin = vals.length ? Math.min(...vals) * 0.9 : 0;
      sMax = vals.length ? Math.max(...vals) * 1.1 : 1;
      label = `ATR (${ap})`;
    } else if (si.id === 'cci') {
      const cp = si.period || 20;
      sData = cachedCalc(`cci:${cp}`, barSig, () => calcCCI(bars, cp));
      sMin = -220;
      sMax = 220;
      label = `CCI (${cp})`;
    } else if (si.id === 'stoch') {
      const sp = si.period || 14;
      sData = cachedCalc(`stoch:${sp}`, barSig, () => calcStoch(bars, sp));
      sMin = 0;
      sMax = 100;
      label = `Stoch (${sp})`;
    } else if (si.id === 'obv') {
      sData = cachedCalc('obv', barSig, () => calcOBV(bars));
      const vals = sData.slice(startIdx, endIdx).filter((v): v is number => v != null);
      sMin = vals.length ? Math.min(...vals) : 0;
      sMax = vals.length ? Math.max(...vals) : 1;
      label = 'OBV';
    } else if (si.id === 'mfi') {
      const mp = si.period || 14;
      sData = cachedCalc(`mfi:${mp}`, barSig, () => calcMFI(bars, mp));
      sMin = 0;
      sMax = 100;
      label = `MFI (${mp})`;
    } else {
      const axp = si.period || 14;
      const ax = cachedCalc(`adx:${axp}`, barSig, () => calcADX(bars, axp));
      sData = ax.adx;
      sMin = 0;
      sMax = 65;
      label = `ADX (${si.period || 14})`;
      (
        [
          ['pdi', '#2EC4B6'],
          ['mdi', '#E05A5A'],
        ] as const
      ).forEach(([k, col]) => {
        ctx.save();
        ctx.strokeStyle = col;
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        let startedDI = false;
        for (let i = startIdx; i < endIdx; i++) {
          const v = ax[k][i];
          if (v == null) continue;
          const x = iToX(i - startIdx);
          const y = top + subH - ((v - sMin) / (sMax - sMin || 1)) * subH;
          if (!startedDI) {
            ctx.moveTo(x, y);
            startedDI = true;
          } else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      });
    }

    if (unavailableNote) {
      ctx.fillStyle = '#E2A856';
      ctx.font = '600 10px JetBrains Mono, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`${label}: ${unavailableNote}`, plotW / 2, top + subH / 2 + 3);
      return;
    }

    if (si.id === 'rsi' || si.id === 'stoch' || si.id === 'mfi') {
      [30, 70].forEach((lv) => {
        const y = top + subH - ((lv - sMin) / (sMax - sMin || 1)) * subH;
        ctx.save();
        ctx.strokeStyle = 'rgba(154,165,180,0.22)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(plotW, y);
        ctx.stroke();
        ctx.restore();
      });
    }

    if (!skipLineStroke) {
      ctx.strokeStyle = si.color || '#2563EB';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      let st = false;
      for (let i = startIdx; i < endIdx; i++) {
        const v = sData[i];
        if (v == null || Number.isNaN(v)) continue;
        const x = iToX(i - startIdx);
        const y = top + subH - ((v - sMin) / (sMax - sMin || 1)) * subH;
        if (!st) {
          ctx.moveTo(x, y);
          st = true;
        } else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    const lastS = sData[endIdx - 1];
    ctx.fillStyle = si.color || '#2563EB';
    ctx.font = '10px JetBrains Mono, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(
      `${label}: ${lastS != null && !Number.isNaN(lastS) ? lastS.toFixed(2) : 'N/A'}`,
      8,
      top + 12
    );
    ctx.fillStyle = '#6E7A8A';
    ctx.fillText(sMax.toFixed(1), plotW + 6, top + 11);
    ctx.fillText(sMin.toFixed(1), plotW + 6, top + subH - 4);
  });

  // Crosshair (timestamp-primary sync with honest no-match indicator)
  let crosshairNoMatch = false;
  let ch: { localIdx: number; y: number | null; matchedTs?: number } | null = null;
  if (chart.hoverBarIdx != null) {
    ch = {
      localIdx: chart.hoverBarIdx - startIdx,
      y: chart.hoverY ?? null,
      matchedTs: bars[chart.hoverBarIdx]?.t,
    };
  } else if (options.sync.crosshair && options.sharedCrosshair) {
    const targetTs = options.sharedCrosshair.ts;
    if (Number.isFinite(targetTs) && targetTs > 0) {
      const m = findNearestBarIndexByTimestamp(bars, targetTs);
      if (m && m.withinTolerance) {
        ch = { localIdx: m.index - startIdx, y: null, matchedTs: m.bar.t };
      } else {
        crosshairNoMatch = true;
      }
    } else if (typeof options.sharedCrosshair.ratio === 'number') {
      ch = { localIdx: Math.round(options.sharedCrosshair.ratio * (slice.length - 1)), y: null };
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
        ctx.font = '10px JetBrains Mono, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(formatScaleVal(pxToY(ch.y)), plotW + 5, ch.y + 3);
      }
    }
    if (showTimeAxis && crosshairTs != null) {
      const tsLabel = formatTimestampInTimezone(crosshairTs, effectiveTimezone, isDailyOrHigher ? 'date' : 'date-time');
      ctx.font = '600 9.5px JetBrains Mono, monospace';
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
    ctx.font = '600 9px JetBrains Mono, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('SYNC: NO MATCH', bx + 50, 18);
    ctx.restore();
  }

  // Magnet Snap Ring Indicator
  if (options.snapIndicator) {
    const si = options.snapIndicator;
    ctx.save();
    ctx.strokeStyle = si.interpolated ? '#E2A856' : '#2EC4B6';
    ctx.fillStyle = si.interpolated ? 'rgba(226,168,86,0.18)' : 'rgba(46,196,182,0.18)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(si.x, si.y, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.font = '700 8.5px JetBrains Mono, monospace';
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

  const totalRenderMs = nowPerfMs() - renderStartMs;
  perfDiagnostics.recordChartRender(chart.id, totalRenderMs, indicatorMs, cacheHits, cacheMisses, bars.length);

  const isHistoricalHover =
    chart.hoverBarIdx != null && chart.hoverBarIdx >= 0 && chart.hoverBarIdx < bars.length - 1;
  const ohlcBar =
    ch && ch.localIdx >= 0 && ch.localIdx < slice.length
      ? slice[ch.localIdx]
      : chart.hoverBarIdx != null && bars[chart.hoverBarIdx]
        ? bars[chart.hoverBarIdx]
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
    alertHitboxes,
    economicEventHitboxes,
    replayMarkerHitboxes,
  };
}
