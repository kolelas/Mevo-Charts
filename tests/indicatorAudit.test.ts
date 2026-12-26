import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  clearChartRenderCache,
  renderChartCanvas,
} from '../src/engine/chartRenderer';
import {
  resolveNewIndicatorConfig,
  sanitizeIndicatorDefaults,
} from '../src/engine/indicatorDefaults';
import {
  calcADX,
  calcATR,
  calcAnchoredVWAP,
  calcBB,
  calcCCI,
  calcCompletedBlockPivots,
  calcDonchian,
  calcEMA,
  calcHMA,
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
  calcWMA,
  computeSubPaneLayout,
  IND_CATALOG,
  normalizeIndicatorId,
  resolveAnchoredVwapAnchor,
  sortIndicatorsAlphabetically,
} from '../src/engine/indicators';
import type { MarketDataAdapter } from '../src/engine/marketData';
import { computeOrderFlowAnalytics } from '../src/engine/orderflow/cvdAndSignals';
import { analyzeMarketStructure } from '../src/engine/quant/structure';
import { cloneIndicator } from '../src/engine/storage';
import type {
  Bar,
  ChartConfig,
  IndicatorConfig,
  MarketType,
  NormalizedTrade,
  OrderFlowDataQuality,
} from '../src/types/mevo';

function mkBar(
  idx: number,
  o: number,
  h: number,
  l: number,
  c: number,
  v: number,
  opts?: { startMs?: number; stepMs?: number; buyVol?: number | null; isClosed?: boolean; marketType?: MarketType }
): Bar {
  const startMs = opts?.startMs ?? Date.UTC(2025, 2, 1, 0, 0, 0);
  const stepMs = opts?.stepMs ?? 3_600_000;
  const t = startMs + idx * stepMs;
  const buyVol = opts?.buyVol === undefined ? v * 0.55 : opts.buyVol;
  const sellVol = buyVol == null ? undefined : Math.max(0, v - buyVol);
  return {
    t,
    openTime: t,
    closeTime: t + stepMs - 1,
    o,
    h,
    l,
    c,
    v,
    buyVol: buyVol ?? 0,
    sellVol: sellVol ?? 0,
    delta: buyVol == null || sellVol == null ? 0 : buyVol - sellVol,
    quoteAssetVolume: c * v,
    numberOfTrades: 25,
    takerBuyBaseVolume: buyVol ?? undefined,
    takerBuyQuoteVolume: buyVol == null ? undefined : c * buyVol,
    baseAssetVolume: v,
    marketType: opts?.marketType ?? 'spot',
    isClosed: opts?.isClosed ?? true,
    sourceLayer: 'rest',
  };
}

function mkBars(count = 120, basePrice = 100, startMs = Date.UTC(2025, 2, 1, 0, 0, 0)): Bar[] {
  const out: Bar[] = [];
  let p = basePrice;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * 0.35) * 3.2 + Math.cos(i * 0.13) * 1.4;
    const drift = i * 0.08;
    const o = p;
    const c = basePrice + drift + wave;
    const h = Math.max(o, c) + 1.1 + (i % 4) * 0.35;
    const l = Math.min(o, c) - 1.0 - ((i + 1) % 3) * 0.3;
    const v = 100 + (i % 9) * 20;
    const buyShare = c >= o ? 0.62 : 0.38;
    out.push(mkBar(i, o, h, l, c, v, { startMs, buyVol: v * buyShare }));
    p = c;
  }
  return out;
}

interface RecordedCanvasCalls {
  texts: string[];
  strokes: Array<{ strokeStyle: string; dash: number[]; lineWidth: number }>;
  fillRects: Array<{ fillStyle: string; x: number; y: number; w: number; h: number }>;
  arcs: Array<{ x: number; y: number; r: number; fillStyle: string }>;
}

function createMockCanvas(width = 960, height = 640): {
  canvas: HTMLCanvasElement;
  wrap: HTMLElement;
  calls: RecordedCanvasCalls;
} {
  const calls: RecordedCanvasCalls = {
    texts: [],
    strokes: [],
    fillRects: [],
    arcs: [],
  };
  let curStroke = '#000';
  let curFill = '#000';
  let curLw = 1;
  let curDash: number[] = [];
  const stack: Array<{ stroke: string; fill: string; lw: number; dash: number[] }> = [];

  const ctx: any = {
    font: '11px monospace',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    get strokeStyle() {
      return curStroke;
    },
    set strokeStyle(v: string) {
      curStroke = String(v);
    },
    get fillStyle() {
      return curFill;
    },
    set fillStyle(v: string) {
      curFill = String(v);
    },
    get lineWidth() {
      return curLw;
    },
    set lineWidth(v: number) {
      curLw = v;
    },
    setTransform() {},
    clearRect() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    bezierCurveTo() {},
    rect() {},
    clip() {},
    translate() {},
    rotate() {},
    scale() {},
    save() {
      stack.push({ stroke: curStroke, fill: curFill, lw: curLw, dash: curDash.slice() });
    },
    restore() {
      const s = stack.pop();
      if (s) {
        curStroke = s.stroke;
        curFill = s.fill;
        curLw = s.lw;
        curDash = s.dash;
      }
    },
    setLineDash(d: number[]) {
      curDash = Array.isArray(d) ? d.slice() : [];
    },
    getLineDash() {
      return curDash.slice();
    },
    stroke() {
      calls.strokes.push({ strokeStyle: curStroke, dash: curDash.slice(), lineWidth: curLw });
    },
    fill() {},
    strokeRect() {
      calls.strokes.push({ strokeStyle: curStroke, dash: curDash.slice(), lineWidth: curLw });
    },
    fillRect(x: number, y: number, w: number, h: number) {
      calls.fillRects.push({ fillStyle: curFill, x, y, w, h });
    },
    arc(x: number, y: number, r: number) {
      calls.arcs.push({ x, y, r, fillStyle: curFill });
    },
    fillText(txt: string) {
      calls.texts.push(String(txt));
    },
    measureText(txt: string) {
      return { width: String(txt).length * 6.5 };
    },
    createLinearGradient() {
      return { addColorStop() {} };
    },
  };

  const canvas: any = {
    width,
    height,
    getContext() {
      return ctx;
    },
  };
  const wrap: any = {
    getBoundingClientRect() {
      return { width, height, left: 0, top: 0, right: width, bottom: height };
    },
  };
  return { canvas, wrap, calls };
}

function createMockAdapter(opts?: {
  mode?: 'live' | 'disconnected' | 'synthetic';
  trades?: NormalizedTrade[];
  quality?: Partial<OrderFlowDataQuality>;
}): MarketDataAdapter {
  const mode = opts?.mode ?? 'live';
  const trades = opts?.trades ?? [];
  const baseQuality: OrderFlowDataQuality = {
    exchange: 'Binance',
    marketType: mode === 'synthetic' ? 'synthetic' : 'spot',
    symbol: 'BTCUSDT',
    dataSource: trades.length ? 'aggTrade' : 'none',
    eventTimeMs: trades.length ? trades[trades.length - 1].eventTimeMs : null,
    receiptTimeMs: trades.length ? trades[trades.length - 1].receiptTimeMs : null,
    classification:
      mode === 'synthetic'
        ? 'synthetic'
        : trades.length
          ? 'live'
          : 'unavailable',
    aggregationMethod: 'aggTrade',
    completeness:
      mode === 'synthetic'
        ? 'complete'
        : trades.length
          ? 'complete'
          : 'unavailable',
    lastUpdateMs: trades.length ? trades[trades.length - 1].eventTimeMs : null,
    connectionState: mode === 'synthetic' ? 'synthetic' : trades.length ? 'live-sync' : 'incomplete',
    isSynthetic: mode === 'synthetic',
    notes: trades.length ? [] : ['No aggTrade stream loaded'],
    ...(opts?.quality || {}),
  };

  return {
    mode,
    getEffectiveMarket: (mkt?: MarketType) => (mode === 'synthetic' ? 'synthetic' : mkt || 'spot'),
    getSeriesState: () => null,
    getTrades: () => trades,
    getTradeDataQuality: () => baseQuality,
    getFootprintBars: () => [],
  } as unknown as MarketDataAdapter;
}

function mkChart(indicators: IndicatorConfig[], overrides?: Partial<ChartConfig>): ChartConfig {
  return {
    id: `chart_test_${Math.random().toString(36).slice(2, 8)}`,
    symbol: 'BTCUSDT',
    marketType: 'spot',
    tf: '1h',
    type: 'candles',
    viewCount: 80,
    offset: 0,
    autoScale: true,
    logScale: false,
    indicators,
    drawings: [],
    ...overrides,
  } as ChartConfig;
}

const DEFAULT_RENDER_OPTS = {
  showDrawings: false,
  showVP: false,
  showSessions: false,
  sync: {
    crosshair: false,
    time: false,
    zoom: false,
    symbol: false,
    timeframe: false,
    range: false,
    drawings: false,
  },
  sharedCrosshair: null,
};

// Polyfill window.devicePixelRatio for Node tests
if (typeof (globalThis as any).window === 'undefined') {
  (globalThis as any).window = { devicePixelRatio: 1 };
}

test('IND_CATALOG has 24 unique built-in indicators (14 overlays, 10 sub-panes)', () => {
  assert.equal(IND_CATALOG.length, 24);
  const ids = new Set(IND_CATALOG.map((m) => m.id));
  assert.equal(ids.size, 24);
  const overlays = IND_CATALOG.filter((m) => m.overlay);
  const subs = IND_CATALOG.filter((m) => !m.overlay);
  assert.equal(overlays.length, 14);
  assert.equal(subs.length, 10);
});

test('Legacy donchian ID normalizes to canonical dc across defaults, resolver, and cloneIndicator', () => {
  assert.equal(normalizeIndicatorId('donchian'), 'dc');
  assert.equal(normalizeIndicatorId('DONCHIAN'), 'dc');
  assert.equal(normalizeIndicatorId('dc'), 'dc');
  assert.equal(normalizeIndicatorId('mevo_custom_123'), 'mevo_custom_123');

  const sanitized = sanitizeIndicatorDefaults({
    donchian: { period: 30, color: '#ABCDEF', width: 2 },
  });
  assert.ok(sanitized.dc, 'legacy donchian key should normalize to dc');
  assert.equal(sanitized.donchian, undefined);
  assert.equal(sanitized.dc.period, 30);

  const resolved = resolveNewIndicatorConfig(
    { id: 'donchian', period: 20, color: '#112233' },
    sanitized,
    'uid_dc_1'
  );
  assert.equal(resolved.id, 'dc');
  assert.equal(resolved.period, 30);
  assert.equal(resolved.color, '#ABCDEF');

  const cloned = cloneIndicator({
    uid: 'u1',
    id: 'donchian',
    period: 25,
    color: '#2EC4B6',
    width: 1.5,
    visible: true,
    params: { note: 'keep' },
  });
  assert.equal(cloned.id, 'dc');
  assert.equal(cloned.period, 25);
  assert.deepEqual(cloned.params, { note: 'keep' });
});

test('All 24 indicators calculate valid math and handle warm-up / edge cases honestly', () => {
  const bars = mkBars(120);
  const closes = bars.map((b) => b.c);

  const isFin = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);

  // Moving averages
  assert.equal(calcSMA(closes, 10)[8], null);
  assert.ok(isFin(calcSMA(closes, 10)[9]));
  assert.equal(calcEMA(closes, 10).length, 120);
  assert.ok(isFin(calcEMA(closes, 10)[119]));
  assert.equal(calcWMA(closes, 10)[8], null);
  assert.ok(isFin(calcWMA(closes, 10)[9]));
  assert.ok(isFin(calcHMA(closes, 14)[119]));
  assert.ok(isFin(calcKAMA(closes, 10)[119]));

  // VWAP with ±1σ and ±2σ
  const vwap = calcSessionVWAP(bars);
  const last = bars.length - 1;
  assert.ok(
    isFin(vwap.upper2[last]) &&
      isFin(vwap.upper1[last]) &&
      isFin(vwap.vwap[last]) &&
      isFin(vwap.lower1[last]) &&
      isFin(vwap.lower2[last]) &&
      vwap.upper2[last] >= vwap.upper1[last] &&
      vwap.upper1[last] >= vwap.vwap[last] &&
      vwap.vwap[last] >= vwap.lower1[last] &&
      vwap.lower1[last] >= vwap.lower2[last]
  );

  // AVWAP anchor modes + out-of-range anchor
  const rLow = resolveAnchoredVwapAnchor(bars, 40, { anchorMode: 'swing-low' });
  const rHigh = resolveAnchoredVwapAnchor(bars, 40, { anchorMode: 'swing-high' });
  const rFirst = resolveAnchoredVwapAnchor(bars, 40, { anchorMode: 'first-bar' });
  assert.equal(rFirst.anchorIdx, 0);
  assert.ok(rLow.anchorIdx >= 80 && rLow.anchorIdx < 120);
  assert.ok(rHigh.anchorIdx >= 80 && rHigh.anchorIdx < 120);
  const rOor = resolveAnchoredVwapAnchor(bars, 40, { anchorTime: bars[last].t + 86_400_000 * 10 });
  assert.equal(rOor.anchorIdx, -1);
  assert.equal(calcAnchoredVWAP(bars, rLow.anchorIdx)[rLow.anchorIdx - 1], null);
  assert.ok(isFin(calcAnchoredVWAP(bars, rLow.anchorIdx)[last]));

  // BB / DC / KC / Supertrend
  const bb = calcBB(closes, 20, 2);
  assert.ok(isFin(bb.up[last]) && isFin(bb.mid[last]) && isFin(bb.dn[last]) && bb.up[last] > bb.mid[last] && bb.mid[last] > bb.dn[last]);
  const dc = calcDonchian(bars, 20);
  assert.ok(isFin(dc.upper[last]) && isFin(dc.mid[last]) && isFin(dc.lower[last]) && dc.upper[last] >= dc.mid[last] && dc.mid[last] >= dc.lower[last]);
  const st = calcSupertrend(bars, 10, 3);
  assert.ok(isFin(st.st[last]));
  assert.ok(st.dir[last] === 1 || st.dir[last] === -1);

  // Ichimoku
  const ichi = calcIchimoku(bars, 9, 26, 52);
  assert.equal(ichi.conv[7], null);
  assert.ok(isFin(ichi.conv[8]));
  assert.equal(ichi.spanB[50], null);
  assert.ok(isFin(ichi.spanB[51]));
  assert.ok(isFin(ichi.conv[last]) && isFin(ichi.base[last]));
  assert.equal(ichi.spanA[last], (ichi.conv[last] + ichi.base[last]) / 2);

  // Completed-block Pivots (null when insufficient, static inside active block)
  assert.equal(calcCompletedBlockPivots(bars.slice(0, 24), 24), null);
  const pivA = calcCompletedBlockPivots(bars.slice(0, 25), 24);
  const pivB = calcCompletedBlockPivots(bars.slice(0, 47), 24);
  assert.ok(pivA && pivB);
  assert.equal(pivA.pp, pivB.pp);
  assert.equal(pivA.r1, pivB.r1);
  assert.equal(pivA.s1, pivB.s1);
  const pivNext = calcCompletedBlockPivots(bars.slice(0, 49), 24);
  assert.ok(pivNext);
  assert.equal(pivNext.refStart, 24);
  assert.equal(pivNext.refEnd, 48);

  // Market Structure causal check (insufficient data & unclosed trailing bar excluded)
  assert.equal(analyzeMarketStructure(bars.slice(0, 5), 3).regime, 'INSUFFICIENT_DATA');
  const closedStruct = analyzeMarketStructure(bars, 3);
  const withOpenBar = [...bars, mkBar(bars.length, 200, 300, 50, 290, 500, { isClosed: false })];
  const openStruct = analyzeMarketStructure(withOpenBar, 3);
  assert.deepEqual(openStruct.events, closedStruct.events);

  // Oscillators & volume indicators
  const rsi = calcRSI(closes, 14);
  assert.ok(isFin(rsi[last]) && rsi[last] >= 0 && rsi[last] <= 100);
  const stoch = calcStoch(bars, 14);
  assert.ok(isFin(stoch[last]) && stoch[last] >= 0 && stoch[last] <= 100);
  const m1 = calcMACD(closes, 12, 26, 9);
  const m2 = calcMACD(closes, 6, 26, 9);
  assert.ok(isFin(m1.hist[last]) && isFin(m1.macd[last]) && isFin(m1.sig[last]));
  assert.ok(Math.abs(m1.hist[last] - (m1.macd[last] - m1.sig[last])) < 1e-9);
  assert.notEqual(m1.macd[last], m2.macd[last]);
  const atr = calcATR(bars, 14);
  assert.ok(isFin(atr[last]) && atr[last] > 0);
  const cci = calcCCI(bars, 20);
  assert.ok(isFin(cci[last]));
  const obv = calcOBV(bars);
  assert.ok(isFin(obv[last]));
  const adx = calcADX(bars, 14);
  assert.ok(isFin(adx.adx[last]) && adx.adx[last] >= 0 && adx.adx[last] <= 100);
  assert.ok(isFin(adx.pdi[last]) && isFin(adx.mdi[last]) && adx.pdi[last] >= 0 && adx.mdi[last] >= 0);

  // MFI strict unchanged TP => 50
  const flatBars = Array.from({ length: 30 }, (_, i) => mkBar(i, 100, 100, 100, 100, 50));
  const flatMfi = calcMFI(flatBars, 14);
  assert.equal(flatMfi[29], 50);
  const trendMfi = calcMFI(bars, 14);
  assert.ok(isFin(trendMfi[last]) && trendMfi[last] >= 0 && trendMfi[last] <= 100);
});

test('Order flow CVD & Bar Delta handle verified trades, unavailable honesty, synthetic tag, and configurable zLookback', () => {
  const startMs = Date.UTC(2025, 2, 1, 0, 0, 0);
  const barsNoDelta = Array.from({ length: 30 }, (_, i) =>
    mkBar(i, 100, 102, 99, 101, 100, { startMs, buyVol: null })
  );

  // Unavailable when neither trades nor taker-buy delta exist
  const unavail = computeOrderFlowAnalytics({
    bars: barsNoDelta,
    trades: [],
    stepMs: 3_600_000,
    marketType: 'spot',
    symbol: 'BTCUSDT',
    config: { resetMode: 'daily-utc', maPeriod: 14, anomalyZThreshold: 2.2 },
  });
  assert.equal(unavail.quality.completeness, 'unavailable');

  // Verified trades path + no double counting on bar update
  const trades: NormalizedTrade[] = [
    {
      id: 1,
      symbol: 'BTCUSDT',
      marketType: 'spot',
      exchange: 'Binance Spot',
      price: 100,
      qty: 12,
      quoteValue: 1200,
      eventTimeMs: startMs + 1000,
      receiptTimeMs: startMs + 1050,
      buyerIsMaker: false,
      aggressorSide: 'BUY',
      source: 'binance-aggtrades-rest',
      isSynthetic: false,
    },
    {
      id: 2,
      symbol: 'BTCUSDT',
      marketType: 'spot',
      exchange: 'Binance Spot',
      price: 101,
      qty: 4,
      quoteValue: 404,
      eventTimeMs: startMs + 3_590_000,
      receiptTimeMs: startMs + 3_590_050,
      buyerIsMaker: true,
      aggressorSide: 'SELL',
      source: 'binance-aggtrades-rest',
      isSynthetic: false,
    },
  ];
  const verified = computeOrderFlowAnalytics({
    bars: barsNoDelta.slice(0, 10),
    trades,
    stepMs: 3_600_000,
    marketType: 'spot',
    symbol: 'BTCUSDT',
    config: { resetMode: 'daily-utc', maPeriod: 5, anomalyZThreshold: 2.2, zLookback: 8 },
  });
  assert.equal(verified.points[0].barDelta, 8);
  assert.equal(verified.points[0].cvd, 8);
  assert.notEqual(verified.quality.completeness, 'unavailable');

  // Synthetic honesty classification
  const synthBars = mkBars(30, 100, startMs).map((b) => ({
    ...b,
    marketType: 'synthetic' as const,
    volumeClass: 'SYNTHETIC_DEMO' as const,
  }));
  const synth = computeOrderFlowAnalytics({
    bars: synthBars,
    trades: [],
    stepMs: 3_600_000,
    marketType: 'synthetic',
    symbol: 'BTCUSDT',
    config: { resetMode: 'none', maPeriod: 14, anomalyZThreshold: 2.2, zLookback: 10 },
  });
  assert.equal(synth.quality.isSynthetic, true);
  assert.equal(synth.quality.classification, 'synthetic');
});

test('Chart renderer draws all key defect fixes end-to-end (dc/donchian, vwap ±2σ, avwap marker, kc mid, pivots, structure, macd sig, adx +DI/-DI, cci dynamic, cvd/bardelta honesty)', () => {
  const bars = mkBars(120);
  const adapterLive = createMockAdapter({ mode: 'live', trades: [] });

  // 1. dc and legacy donchian render identically
  for (const id of ['dc', 'donchian']) {
    const chart = mkChart([{ uid: `u_${id}`, id, period: 20, color: '#38BDF8', width: 1.2, visible: true }]);
    const { canvas, wrap, calls } = createMockCanvas();
    const res = renderChartCanvas(canvas, wrap, chart, bars, adapterLive, DEFAULT_RENDER_OPTS);
    assert.ok(res.badges.some((b) => b.name === 'DC(20)'));
    assert.ok(calls.strokes.length >= 3, `${id} should stroke upper, lower, and mid lines`);
    clearChartRenderCache(chart.id);
  }

  // 2. VWAP renders ±1σ [2,3] and ±2σ [4,4]
  {
    const chart = mkChart([{ uid: 'u_vwap', id: 'vwap', period: 0, color: '#E2A856', width: 1.5, visible: true }]);
    const { canvas, wrap, calls } = createMockCanvas();
    renderChartCanvas(canvas, wrap, chart, bars, adapterLive, DEFAULT_RENDER_OPTS);
    assert.ok(calls.strokes.some((s) => s.dash.length === 2 && s.dash[0] === 2 && s.dash[1] === 3), '±1σ dashed line');
    assert.ok(calls.strokes.some((s) => s.dash.length === 2 && s.dash[0] === 4 && s.dash[1] === 4), '±2σ dashed line');
    clearChartRenderCache(chart.id);
  }

  // 3. AVWAP draws marker & label; out-of-range anchor shows N/A badge
  {
    const chartOk = mkChart([{ uid: 'u_av1', id: 'avwap', period: 40, color: '#2EC4B6', width: 1.5, visible: true, params: { anchorMode: 'swing-low' } }]);
    const m1 = createMockCanvas();
    const r1 = renderChartCanvas(m1.canvas, m1.wrap, chartOk, bars, adapterLive, DEFAULT_RENDER_OPTS);
    assert.ok(r1.badges.some((b) => b.name === 'AVWAP' && b.val !== 'N/A'));
    assert.ok(m1.calls.texts.includes('AVWAP'));
    clearChartRenderCache(chartOk.id);

    const chartOor = mkChart([{
      uid: 'u_av2',
      id: 'avwap',
      period: 40,
      color: '#2EC4B6',
      width: 1.5,
      visible: true,
      params: { anchorTime: bars[bars.length - 1].t + 10 * 86_400_000 },
    }]);
    const m2 = createMockCanvas();
    const r2 = renderChartCanvas(m2.canvas, m2.wrap, chartOor, bars, adapterLive, DEFAULT_RENDER_OPTS);
    assert.ok(r2.badges.some((b) => b.name === 'AVWAP' && b.val === 'N/A'));
    clearChartRenderCache(chartOor.id);
  }

  // 4. KC midline, Ichimoku, Pivots (PP/R1/S1 & N/A), Structure badge
  {
    const chart = mkChart([
      { uid: 'u_kc', id: 'kc', period: 20, color: '#60A5FA', width: 1.2, visible: true },
      { uid: 'u_ichi', id: 'ichimoku', period: 26, color: '#A855F7', width: 1.2, visible: true },
      { uid: 'u_piv', id: 'pivots', period: 24, color: '#2563EB', width: 1.2, visible: true },
      { uid: 'u_smc', id: 'structure', period: 3, color: '#2EC4B6', width: 1.2, visible: true },
    ]);
    const { canvas, wrap, calls } = createMockCanvas();
    const res = renderChartCanvas(canvas, wrap, chart, bars, adapterLive, DEFAULT_RENDER_OPTS);
    assert.ok(res.badges.some((b) => b.name === 'KC(20)'));
    assert.ok(res.badges.some((b) => b.name === 'Ichimoku'));
    assert.ok(res.badges.some((b) => b.name === 'Pivot(24)' && b.val !== 'N/A'));
    assert.ok(res.badges.some((b) => b.name === 'SMC(3)'));
    assert.ok(calls.texts.includes('PP') && calls.texts.includes('R1') && calls.texts.includes('S1'));
    clearChartRenderCache(chart.id);

    const shortChart = mkChart([{ uid: 'u_piv_short', id: 'pivots', period: 24, color: '#2563EB', width: 1.2, visible: true }]);
    const ms = createMockCanvas();
    const rs = renderChartCanvas(ms.canvas, ms.wrap, shortChart, bars.slice(0, 20), adapterLive, DEFAULT_RENDER_OPTS);
    assert.ok(rs.badges.some((b) => b.name === 'Pivot(24)' && b.val === 'N/A'));
    clearChartRenderCache(shortChart.id);
  }

  // 5. MACD signal line & custom fast period, ADX +DI/-DI, CCI dynamic scale beyond ±200
  {
    const spikeBars = mkBars(80);
    spikeBars[78] = mkBar(78, 100, 180, 99, 175, 400);
    spikeBars[79] = mkBar(79, 175, 220, 170, 215, 500);
    const chart = mkChart([
      { uid: 'u_macd', id: 'macd', period: 8, color: '#38BDF8', width: 1.2, visible: true },
      { uid: 'u_adx', id: 'adx', period: 14, color: '#E2A856', width: 1.2, visible: true },
      { uid: 'u_cci', id: 'cci', period: 20, color: '#A855F7', width: 1.2, visible: true },
    ], { viewCount: 80 });
    const { canvas, wrap, calls } = createMockCanvas(960, 720);
    renderChartCanvas(canvas, wrap, chart, spikeBars, adapterLive, DEFAULT_RENDER_OPTS);
    assert.ok(calls.texts.some((t) => t.startsWith('MACD(8,26,9):') && t.includes('/ SIG ') && t.includes('/ H ')));
    assert.ok(calls.strokes.some((s) => s.strokeStyle === '#F59E0B'), 'MACD signal line rendered in amber');
    assert.ok(calls.texts.some((t) => t.startsWith('ADX(14):') && t.includes('/ +DI ') && t.includes('/ -DI ')));
    assert.ok(calls.texts.some((t) => t.startsWith('CCI(20):')));
    const numericBounds = calls.texts
      .filter((t) => /^-?\d+\.\d$/.test(t))
      .map((t) => Number(t));
    assert.ok(numericBounds.some((v) => v > 200), 'CCI dynamic scale should expand above 200 on spike');
    clearChartRenderCache(chart.id);
  }

  // 6. CVD & Bar Delta render UNAVAILABLE honestly when verified trade data is absent
  {
    const noDeltaBars = Array.from({ length: 40 }, (_, i) => mkBar(i, 100, 102, 99, 101, 100, { buyVol: null }));
    const chart = mkChart([
      { uid: 'u_cvd_u', id: 'cvd', period: 10, color: '#2EC4B6', width: 1.2, visible: true, params: { resetMode: 'daily-utc' } },
      { uid: 'u_bd_u', id: 'bardelta', period: 12, color: '#38BDF8', width: 1.2, visible: true },
    ]);
    const { canvas, wrap, calls } = createMockCanvas(960, 640);
    renderChartCanvas(canvas, wrap, chart, noDeltaBars, adapterLive, DEFAULT_RENDER_OPTS);
    assert.ok(calls.texts.some((t) => t.includes('CVD(') && t.includes('UNAVAILABLE')));
    assert.ok(calls.texts.some((t) => t.includes('DELTA(') && t.includes('UNAVAILABLE')));
    clearChartRenderCache(chart.id);
  }

  // 7. CVD & Bar Delta render line/MA/histogram with [SYNTHETIC] tag on synthetic feed
  {
    const synthBars = mkBars(50).map((b) => ({
      ...b,
      marketType: 'synthetic' as const,
      volumeClass: 'SYNTHETIC_DEMO' as const,
    }));
    const synthAdapter = createMockAdapter({ mode: 'synthetic' });
    const chart = mkChart([
      { uid: 'u_cvd_s', id: 'cvd', period: 10, color: '#2EC4B6', width: 1.2, visible: true, params: { resetMode: 'exchange-session' } },
      { uid: 'u_bd_s', id: 'bardelta', period: 12, color: '#38BDF8', width: 1.2, visible: true },
    ]);
    const { canvas, wrap, calls } = createMockCanvas(960, 640);
    renderChartCanvas(canvas, wrap, chart, synthBars, synthAdapter, DEFAULT_RENDER_OPTS);
    assert.ok(calls.texts.some((t) => t.includes('CVD(exchange-session, MA10) [SYNTHETIC]:')));
    assert.ok(calls.texts.some((t) => t.includes('DELTA(Z12) [SYNTHETIC]:')));
    assert.ok(calls.strokes.some((s) => s.strokeStyle === '#F59E0B' && s.dash.length === 2), 'CVD MA dashed line');
    clearChartRenderCache(chart.id);
  }
});

test('computeSubPaneLayout dynamically scales >3 sub-panes on tall charts and discloses overflow on compact charts', () => {
  const tall = computeSubPaneLayout(900, 22, 4, 4);
  assert.equal(tall.visibleCount, 4);
  assert.equal(tall.hiddenCount, 0);
  assert.ok(tall.mainH >= 300);

  const compact = computeSubPaneLayout(260, 22, 4, 4);
  assert.ok(compact.hiddenCount > 0);
  assert.equal(compact.visibleCount + compact.hiddenCount, 4);

  const bars = mkBars(60);
  const adapter = createMockAdapter();
  const chart = mkChart([
    { uid: 's1', id: 'rsi', period: 14, color: '#38BDF8', width: 1.2, visible: true },
    { uid: 's2', id: 'stoch', period: 14, color: '#2EC4B6', width: 1.2, visible: true },
    { uid: 's3', id: 'mfi', period: 14, color: '#A855F7', width: 1.2, visible: true },
    { uid: 's4', id: 'atr', period: 14, color: '#E2A856', width: 1.2, visible: true },
  ]);
  const { canvas, wrap, calls } = createMockCanvas(640, 260);
  const res = renderChartCanvas(canvas, wrap, chart, bars, adapter, DEFAULT_RENDER_OPTS);
  assert.ok((res.hiddenSubPaneCount ?? 0) > 0);
  assert.ok(res.badges.some((b) => b.name.includes('sub-pane') && b.val === 'RESIZE TO SHOW'));
  assert.ok(calls.texts.some((t) => t.includes('Resize to show')));
  clearChartRenderCache(chart.id);
});

test('A–Z sorting is locale-aware, deterministic, and IndicatorModal preserves nav order with A–Z after All indicators', () => {
  const sorted = sortIndicatorsAlphabetically(IND_CATALOG);
  assert.equal(sorted.length, 24);
  const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
  for (let i = 1; i < sorted.length; i++) {
    const cmp = collator.compare(sorted[i - 1].full, sorted[i].full);
    assert.ok(cmp <= 0, `Out of order: ${sorted[i - 1].full} vs ${sorted[i].full}`);
  }
  const tieSorted = sortIndicatorsAlphabetically([
    { id: 'b', full: 'Alpha' },
    { id: 'a', full: 'alpha' },
  ]);
  assert.equal(tieSorted[0].id, 'a');
  assert.equal(tieSorted[1].id, 'b');

  // Regression guard on IndicatorModal navigation structure
  const modalSrc = fs.readFileSync(path.resolve('src/components/IndicatorModal.tsx'), 'utf8');
  const expectedSequence = [
    "title: 'Yours'",
    "id: 'favorites'",
    "id: 'scripts'",
    "id: 'bring'",
    "title: 'Built-in'",
    "id: 'basic'",
    "id: 'orderflow'",
    "id: 'active'",
    "title: 'Library'",
    "id: 'discover'",
    "id: 'templates'",
    "id: 'all'",
    "id: 'az'",
    "title: 'Families'",
    "id: 'Trend'",
    "id: 'Momentum'",
    "id: 'Volatility'",
    "id: 'Volume'",
    "id: 'Structure'",
  ];
  let cursor = -1;
  for (const token of expectedSequence) {
    const idx = modalSrc.indexOf(token);
    assert.ok(idx > cursor, `Expected ${token} after previous nav token`);
    cursor = idx;
  }
  assert.ok(modalSrc.includes('Schematic preview'), 'IndicatorModal should disclose schematic preview');

  // Ensure chartRenderer has no silent .slice(0, 3) sub-pane cap or legacy === 'donchian' check
  const rendererSrc = fs.readFileSync(path.resolve('src/engine/chartRenderer.ts'), 'utf8');
  assert.ok(!rendererSrc.includes("ind.id === 'donchian'"));
  assert.ok(!rendererSrc.includes('.slice(0, 3)'));
});
