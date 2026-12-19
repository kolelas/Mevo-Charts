import type { Bar, ChartConfig, DrawingObject, SyncState } from '../types/mevo';
import {
  IND_CATALOG,
  calcADX,
  calcATR,
  calcBB,
  calcCCI,
  calcEMA,
  calcHMA,
  calcHeikinAshi,
  calcMACD,
  calcMFI,
  calcOBV,
  calcRSI,
  calcRangeBars,
  calcRenko,
  calcSMA,
  calcStoch,
  calcSupertrend,
  calcVWAP,
  calcWMA,
} from './indicators';
import { fmtPx, MarketDataAdapter } from './marketData';

export interface IndicatorBadge {
  name: string;
  val: string;
  color: string;
}

export interface ChartRenderResult {
  ohlcBar: Bar | null;
  badges: IndicatorBadge[];
}

function drawObject(
  ctx: CanvasRenderingContext2D,
  d: DrawingObject,
  startIdx: number,
  stepX: number,
  yToPx: (p: number) => number,
  plotW: number,
  mainH: number,
  sym: string
) {
  const x1 = (d.i1 - startIdx) * stepX + stepX / 2;
  const y1 = yToPx(d.p1);
  const x2 = (d.i2 - startIdx) * stepX + stepX / 2;
  const y2 = yToPx(d.p2);
  ctx.save();
  ctx.strokeStyle = d.color || '#2563EB';
  ctx.lineWidth = 1.4;
  if (d.tool === 'hline') {
    ctx.beginPath();
    ctx.moveTo(0, y1);
    ctx.lineTo(plotW, y1);
    ctx.stroke();
    ctx.fillStyle = '#2563EB';
    ctx.font = '10px JetBrains Mono, monospace';
    ctx.fillText(fmtPx(d.p1, sym), 8, y1 - 4);
  } else if (d.tool === 'vline') {
    ctx.beginPath();
    ctx.moveTo(x1, 0);
    ctx.lineTo(x1, mainH);
    ctx.stroke();
  } else if (d.tool === 'trend') {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  } else if (d.tool === 'ray') {
    const dx = x2 - x1 || 1;
    const dy = y2 - y1;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x1 + dx * 20, y1 + dy * 20);
    ctx.stroke();
  } else if (d.tool === 'rect') {
    ctx.fillStyle = 'rgba(37,99,235,0.12)';
    ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
  } else if (d.tool === 'fib') {
    const levels = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
    ctx.font = '9.5px JetBrains Mono, monospace';
    levels.forEach((lv) => {
      const px = d.p1 + (d.p2 - d.p1) * lv;
      const y = yToPx(px);
      ctx.strokeStyle = lv === 0.618 || lv === 0.5 ? '#2563EB' : 'rgba(154,165,180,0.45)';
      ctx.beginPath();
      ctx.moveTo(Math.min(x1, x2), y);
      ctx.lineTo(Math.max(x1, x2, plotW - 10), y);
      ctx.stroke();
      ctx.fillStyle = '#2563EB';
      ctx.fillText(`${(lv * 100).toFixed(1)}% (${fmtPx(px, sym)})`, Math.min(x1, x2) + 4, y - 3);
    });
  } else if (d.tool === 'measure') {
    const pct = ((d.p2 - d.p1) / (d.p1 || 1)) * 100;
    const barDiff = Math.abs(d.i2 - d.i1);
    ctx.fillStyle = pct >= 0 ? 'rgba(46,196,182,0.12)' : 'rgba(224,90,90,0.12)';
    ctx.strokeStyle = pct >= 0 ? '#2EC4B6' : '#E05A5A';
    ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    ctx.fillStyle = '#E6EAF0';
    ctx.font = '10px JetBrains Mono, monospace';
    ctx.fillText(`${pct >= 0 ? '+' : ''}${pct.toFixed(2)}% · ${barDiff} bars`, (x1 + x2) / 2 - 40, (y1 + y2) / 2);
  } else if (d.tool === 'text') {
    ctx.fillStyle = '#60A5FA';
    ctx.font = '600 11px Plus Jakarta Sans, sans-serif';
    ctx.fillText(d.text || 'Note', x1, y1);
  }
  ctx.restore();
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
    sharedCrosshair: { ratio: number } | null;
  }
): ChartRenderResult {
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

  if (!rawBars.length) {
    ctx.fillStyle = '#E2A856';
    ctx.font = '600 12px Plus Jakarta Sans, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('MARKET DATA UNAVAILABLE — ADAPTER DISCONNECTED', w / 2, h / 2 - 8);
    ctx.fillStyle = '#9AA5B4';
    ctx.font = '11px Plus Jakarta Sans, sans-serif';
    ctx.fillText('Toggle the feed pill above or import a real OHLC CSV/JSON file.', w / 2, h / 2 + 12);
    return { ohlcBar: null, badges: [] };
  }

  const bars =
    chart.type === 'heikin'
      ? calcHeikinAshi(rawBars)
      : chart.type === 'renko'
        ? calcRenko(rawBars)
        : chart.type === 'range'
          ? calcRangeBars(rawBars)
          : rawBars;

  const subInds = chart.indicators.filter((i) => i.visible && !IND_CATALOG.find((c) => c.id === i.id)?.overlay);
  const axisR = 66;
  const axisB = 22;
  const plotW = w - axisR;
  const subH = subInds.length ? Math.min(92, Math.max(54, Math.floor((h - axisB) * 0.24))) : 0;
  const mainH = h - axisB - subH - (subH ? 4 : 0);

  const vc = Math.max(20, Math.min(bars.length, chart.viewCount));
  const endIdx = Math.max(vc, bars.length - chart.offset);
  const startIdx = Math.max(0, endIdx - vc);
  const slice = bars.slice(startIdx, endIdx);

  let pMin = Infinity;
  let pMax = -Infinity;
  let vMax = 1;
  slice.forEach((b) => {
    if (b.l < pMin) pMin = b.l;
    if (b.h > pMax) pMax = b.h;
    if (b.v > vMax) vMax = b.v;
  });
  const pad = (pMax - pMin) * 0.08 || pMax * 0.01 || 1;
  pMin -= pad;
  pMax += pad;
  if (!chart.autoScale && chart.scaleMult && chart.scaleMult !== 1) {
    const mid = (pMin + pMax) / 2;
    const half = ((pMax - pMin) / 2) * chart.scaleMult;
    pMin = mid - half;
    pMax = mid + half;
  }
  if (chart.logScale) {
    pMin = Math.max(1e-6, pMin);
  }

  const yToPx = (p: number) => {
    if (chart.logScale) {
      const l0 = Math.log(pMin);
      const l1 = Math.log(pMax);
      return mainH - ((Math.log(Math.max(1e-6, p)) - l0) / (l1 - l0 || 1)) * mainH;
    }
    return mainH - ((p - pMin) / (pMax - pMin || 1)) * mainH;
  };
  const pxToY = (y: number) => {
    const ratio = 1 - y / mainH;
    if (chart.logScale) return Math.exp(Math.log(pMin) + ratio * (Math.log(pMax) - Math.log(pMin)));
    return pMin + ratio * (pMax - pMin);
  };
  const stepX = plotW / slice.length;
  const iToX = (localIdx: number) => localIdx * stepX + stepX / 2;

  chart.geom = { plotW, mainH, subH, axisR, axisB, startIdx, endIdx, sliceLen: slice.length, pMin, pMax, stepX, yToPx, pxToY };

  // Subtle Grid
  ctx.strokeStyle = 'rgba(148, 180, 230, 0.08)';
  ctx.lineWidth = 1;
  const gridRows = 5;
  ctx.font = '10px JetBrains Mono, monospace';
  ctx.fillStyle = '#6E7A8A';
  ctx.textAlign = 'left';
  for (let r = 0; r <= gridRows; r++) {
    const y = Math.round((mainH / gridRows) * r) + 0.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(plotW, y);
    ctx.stroke();
    const pv = pxToY(y);
    ctx.fillText(fmtPx(pv, chart.symbol), plotW + 6, Math.min(mainH - 4, Math.max(10, y + 3)));
  }

  const vStep = Math.max(1, Math.floor(slice.length / 7));
  ctx.textAlign = 'center';
  for (let i = 0; i < slice.length; i += vStep) {
    const x = Math.round(iToX(i)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, mainH + (subH ? subH + 4 : 0));
    ctx.stroke();
    const d = new Date(slice[i].t);
    const lbl = chart.tf === '1D' || chart.tf === '1W' ? d.toISOString().slice(5, 10) : d.toISOString().slice(11, 16);
    ctx.fillText(lbl, x, h - 7);
  }

  // Session Markers
  if (options.showSessions) {
    ctx.save();
    ctx.strokeStyle = 'rgba(37, 99, 235, 0.16)';
    ctx.setLineDash([3, 4]);
    for (let i = 1; i < slice.length; i++) {
      const d1 = new Date(slice[i - 1].t).getUTCHours();
      const d2 = new Date(slice[i].t).getUTCHours();
      if (d2 === 0 && d1 !== 0) {
        const x = iToX(i);
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, mainH);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Volume Profile
  if (options.showVP) {
    const bins = 24;
    const vp = new Array(bins).fill(0);
    const vpBuy = new Array(bins).fill(0);
    slice.forEach((b) => {
      const bi = Math.max(0, Math.min(bins - 1, Math.floor(((b.c - pMin) / (pMax - pMin || 1)) * bins)));
      vp[bi] += b.v;
      vpBuy[bi] += b.buyVol || b.v * 0.5;
    });
    const vpMax = Math.max(1, ...vp);
    const maxBarW = Math.min(90, plotW * 0.15);
    const binH = mainH / bins;
    for (let i = 0; i < bins; i++) {
      const bw = (vp[i] / vpMax) * maxBarW;
      const buyW = (vpBuy[i] / vpMax) * maxBarW;
      const y = mainH - (i + 1) * binH;
      ctx.fillStyle = 'rgba(224,90,90,0.16)';
      ctx.fillRect(plotW - bw, y + 1, bw, Math.max(1, binH - 2));
      ctx.fillStyle = 'rgba(46,196,182,0.18)';
      ctx.fillRect(plotW - buyW, y + 1, buyW, Math.max(1, binH - 2));
    }
  }

  // Subtle volume bars
  const volH = mainH * 0.14;
  slice.forEach((b, i) => {
    const x = iToX(i);
    const bw = Math.max(1, stepX * 0.65);
    const bh = (b.v / vMax) * volH;
    ctx.fillStyle = b.c >= b.o ? 'rgba(46,196,182,0.18)' : 'rgba(224,90,90,0.18)';
    ctx.fillRect(x - bw / 2, mainH - bh, bw, bh);
  });

  // Main Series Rendering
  const bw = Math.max(1.5, Math.min(12, stepX * 0.68));
  if (chart.type === 'line' || chart.type === 'area' || chart.type === 'baseline') {
    const basePx = slice[0].c;
    const baseY = yToPx(basePx);
    ctx.beginPath();
    slice.forEach((b, i) => {
      const x = iToX(i);
      const y = yToPx(b.c);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = chart.type === 'baseline' ? '#2563EB' : '#2EC4B6';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    if (chart.type === 'area' || chart.type === 'baseline') {
      ctx.lineTo(iToX(slice.length - 1), chart.type === 'baseline' ? baseY : mainH);
      ctx.lineTo(iToX(0), chart.type === 'baseline' ? baseY : mainH);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, 0, 0, mainH);
      grad.addColorStop(0, chart.type === 'baseline' ? 'rgba(37,99,235,0.25)' : 'rgba(46,196,182,0.26)');
      grad.addColorStop(1, 'rgba(9,11,14,0)');
      ctx.fillStyle = grad;
      ctx.fill();
    }
  } else if (chart.type === 'ohlc') {
    slice.forEach((b, i) => {
      const x = iToX(i);
      const col = b.c >= b.o ? '#2EC4B6' : '#E05A5A';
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
  } else {
    slice.forEach((b, i) => {
      const x = iToX(i);
      const up = b.c >= b.o;
      const col = up ? '#2EC4B6' : '#E05A5A';
      const yo = yToPx(b.o);
      const yc = yToPx(b.c);
      const yh = yToPx(b.h);
      const yl = yToPx(b.l);
      ctx.strokeStyle = col;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, yh);
      ctx.lineTo(x, yl);
      ctx.stroke();
      const top = Math.min(yo, yc);
      const bh = Math.max(1.5, Math.abs(yc - yo));
      if (chart.type === 'hollow' && up) {
        ctx.fillStyle = '#080C17';
        ctx.fillRect(x - bw / 2, top, bw, bh);
        ctx.strokeRect(x - bw / 2, top, bw, bh);
      } else {
        ctx.fillStyle = col;
        ctx.fillRect(x - bw / 2, top, bw, bh);
      }
    });
  }

  // Compare Overlay
  if (chart.compareSym) {
    const cb = adapter.getBars(chart.compareSym, chart.tf, 260).slice(startIdx, endIdx);
    if (cb.length === slice.length) {
      const c0 = cb[0].c || 1;
      const b0 = slice[0].c || 1;
      ctx.save();
      ctx.strokeStyle = '#7FA8D9';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 2]);
      ctx.beginPath();
      cb.forEach((b, i) => {
        const pct = (b.c - c0) / c0;
        const mapped = b0 * (1 + pct);
        const x = iToX(i);
        const y = yToPx(mapped);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.restore();
    }
  }

  // Overlay Indicators
  const closes = bars.map((b) => b.c);
  const badgeLines: IndicatorBadge[] = [];
  const drawLine = (series: (number | null)[], color: string, lw = 1.3, dash: number[] | null = null) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    let started = false;
    for (let i = startIdx; i < endIdx; i++) {
      const v = series[i];
      if (v == null) continue;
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

  chart.indicators.forEach((ind) => {
    if (!ind.visible) return;
    const meta = IND_CATALOG.find((m) => m.id === ind.id);
    if (!meta || !meta.overlay) return;
    const p = ind.period || meta.period || 20;
    if (ind.id === 'ema') {
      const s = calcEMA(closes, p);
      drawLine(s, ind.color, ind.width);
      badgeLines.push({ name: `EMA ${p}`, val: fmtPx(s[endIdx - 1], chart.symbol), color: ind.color });
    } else if (ind.id === 'sma') {
      const s = calcSMA(closes, p);
      drawLine(s, ind.color, ind.width);
      badgeLines.push({ name: `SMA ${p}`, val: fmtPx(s[endIdx - 1], chart.symbol), color: ind.color });
    } else if (ind.id === 'wma') {
      const s = calcWMA(closes, p);
      drawLine(s, ind.color, ind.width);
      badgeLines.push({ name: `WMA ${p}`, val: fmtPx(s[endIdx - 1], chart.symbol), color: ind.color });
    } else if (ind.id === 'hma') {
      const s = calcHMA(closes, p);
      drawLine(s, ind.color, ind.width);
      badgeLines.push({ name: `HMA ${p}`, val: fmtPx(s[endIdx - 1], chart.symbol), color: ind.color });
    } else if (ind.id === 'vwap') {
      const s = calcVWAP(bars);
      drawLine(s, ind.color, ind.width, [4, 3]);
      badgeLines.push({ name: 'VWAP', val: fmtPx(s[endIdx - 1], chart.symbol), color: ind.color });
    } else if (ind.id === 'bb') {
      const bb = calcBB(closes, p, 2);
      drawLine(bb.mid, ind.color, 1, [2, 2]);
      drawLine(bb.up, ind.color, 1.1);
      drawLine(bb.dn, ind.color, 1.1);
      badgeLines.push({ name: `BB(${p})`, val: fmtPx(bb.mid[endIdx - 1], chart.symbol), color: ind.color });
    } else if (ind.id === 'kc') {
      const mid = calcEMA(closes, p);
      const atr = calcATR(bars, 14);
      const up = mid.map((m, i) => (m != null && atr[i] != null ? m + atr[i]! * 1.5 : null));
      const dn = mid.map((m, i) => (m != null && atr[i] != null ? m - atr[i]! * 1.5 : null));
      drawLine(up, ind.color, 1.1, [3, 2]);
      drawLine(dn, ind.color, 1.1, [3, 2]);
      badgeLines.push({ name: `KC(${p})`, val: fmtPx(mid[endIdx - 1], chart.symbol), color: ind.color });
    } else if (ind.id === 'supertrend') {
      const { st, dir } = calcSupertrend(bars, p, 3);
      ctx.save();
      ctx.lineWidth = 1.6;
      for (let i = startIdx + 1; i < endIdx; i++) {
        if (st[i] == null || st[i - 1] == null) continue;
        ctx.strokeStyle = dir[i] === 1 ? '#2EC4B6' : '#E05A5A';
        ctx.beginPath();
        ctx.moveTo(iToX(i - 1 - startIdx), yToPx(st[i - 1]!));
        ctx.lineTo(iToX(i - startIdx), yToPx(st[i]!));
        ctx.stroke();
      }
      ctx.restore();
      badgeLines.push({
        name: `ST(${p})`,
        val: fmtPx(st[endIdx - 1], chart.symbol),
        color: dir[endIdx - 1] === 1 ? '#2EC4B6' : '#E05A5A',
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
      const seg = bars.slice(Math.max(0, startIdx - 20), endIdx);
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
    }
  });

  if (chart.compareSym) {
    badgeLines.push({ name: `CMP: ${chart.compareSym}`, val: '% rel', color: '#7FA8D9' });
  }

  // Drawings Layer
  if (options.showDrawings) {
    const allDraw = chart.tempDraw ? [...chart.drawings, chart.tempDraw] : chart.drawings;
    allDraw.forEach((d) => drawObject(ctx, d, startIdx, stepX, yToPx, plotW, mainH, chart.symbol));
  }

  // Last Price Line & Tag
  const lastB = slice[slice.length - 1];
  const lastY = yToPx(lastB.c);
  const lastCol = lastB.c >= lastB.o ? '#2EC4B6' : '#E05A5A';
  ctx.save();
  ctx.strokeStyle = lastCol;
  ctx.setLineDash([2, 2]);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, lastY);
  ctx.lineTo(plotW, lastY);
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = lastCol;
  ctx.fillRect(plotW, lastY - 9, axisR, 18);
  ctx.fillStyle = '#090B0E';
  ctx.font = '700 10px JetBrains Mono, monospace';
  ctx.textAlign = 'left';
  ctx.fillText(fmtPx(lastB.c, chart.symbol), plotW + 5, lastY + 3.5);

  // Sub-pane Oscillator
  if (subH > 0) {
    const si = subInds[0];
    const top = mainH + 4;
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

    if (si.id === 'rsi') {
      sData = calcRSI(closes, si.period || 14);
      sMin = 0;
      sMax = 100;
      label = `RSI (${si.period || 14})`;
    } else if (si.id === 'macd') {
      const m = calcMACD(closes);
      sData = m.macd;
      const vals = m.macd.slice(startIdx, endIdx).filter((v): v is number => v != null);
      const mx = Math.max(0.0001, ...vals.map(Math.abs));
      sMin = -mx * 1.2;
      sMax = mx * 1.2;
      label = 'MACD (12,26,9)';
      m.hist.slice(startIdx, endIdx).forEach((hv, k) => {
        if (hv == null) return;
        const x = iToX(k);
        const zeroY = top + subH - ((0 - sMin) / (sMax - sMin)) * subH;
        const vy = top + subH - ((hv - sMin) / (sMax - sMin)) * subH;
        ctx.fillStyle = hv >= 0 ? 'rgba(46,196,182,0.45)' : 'rgba(224,90,90,0.45)';
        ctx.fillRect(x - Math.max(1, stepX * 0.3), Math.min(zeroY, vy), Math.max(1.5, stepX * 0.6), Math.abs(vy - zeroY));
      });
    } else if (si.id === 'atr') {
      sData = calcATR(bars, si.period || 14);
      const vals = sData.slice(startIdx, endIdx).filter((v): v is number => v != null);
      sMin = Math.min(...vals) * 0.9;
      sMax = Math.max(...vals) * 1.1;
      label = `ATR (${si.period || 14})`;
    } else if (si.id === 'cci') {
      sData = calcCCI(bars, si.period || 20);
      sMin = -220;
      sMax = 220;
      label = `CCI (${si.period || 20})`;
    } else if (si.id === 'stoch') {
      sData = calcStoch(bars, si.period || 14);
      sMin = 0;
      sMax = 100;
      label = `Stoch (${si.period || 14})`;
    } else if (si.id === 'obv') {
      sData = calcOBV(bars);
      const vals = sData.slice(startIdx, endIdx).filter((v): v is number => v != null);
      sMin = Math.min(...vals);
      sMax = Math.max(...vals);
      label = 'OBV';
    } else if (si.id === 'mfi') {
      sData = calcMFI(bars, si.period || 14);
      sMin = 0;
      sMax = 100;
      label = `MFI (${si.period || 14})`;
    } else {
      const ax = calcADX(bars, si.period || 14);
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

    const lastS = sData[endIdx - 1];
    ctx.fillStyle = si.color || '#2563EB';
    ctx.font = '10px JetBrains Mono, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`${label}: ${lastS != null && !Number.isNaN(lastS) ? lastS.toFixed(2) : 'N/A'}`, 8, top + 12);
    ctx.fillStyle = '#6E7A8A';
    ctx.fillText(sMax.toFixed(1), plotW + 6, top + 11);
    ctx.fillText(sMin.toFixed(1), plotW + 6, top + subH - 4);
  }

  // Crosshair
  const ch =
    chart.hoverBarIdx != null
      ? { localIdx: chart.hoverBarIdx - startIdx, y: chart.hoverY ?? null }
      : options.sync.crosshair && options.sharedCrosshair
        ? { localIdx: Math.round(options.sharedCrosshair.ratio * (slice.length - 1)), y: null }
        : null;

  if (ch && ch.localIdx >= 0 && ch.localIdx < slice.length) {
    const cx = iToX(ch.localIdx);
    ctx.save();
    ctx.strokeStyle = 'rgba(37,99,235,0.5)';
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, mainH + subH);
    ctx.stroke();
    if (ch.y != null && ch.y <= mainH) {
      ctx.beginPath();
      ctx.moveTo(0, ch.y);
      ctx.lineTo(plotW, ch.y);
      ctx.stroke();
      ctx.fillStyle = '#1D2430';
      ctx.fillRect(plotW, ch.y - 8, axisR, 16);
      ctx.fillStyle = '#E6EAF0';
      ctx.font = '10px JetBrains Mono, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(fmtPx(pxToY(ch.y), chart.symbol), plotW + 5, ch.y + 3);
    }
    ctx.restore();
  }

  // Right border separator
  ctx.strokeStyle = 'rgba(148, 180, 230, 0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(plotW + 0.5, 0);
  ctx.lineTo(plotW + 0.5, h);
  ctx.stroke();

  const ohlcBar = chart.hoverBarIdx != null && bars[chart.hoverBarIdx] ? bars[chart.hoverBarIdx] : lastB;
  return { ohlcBar, badges: badgeLines };
}
