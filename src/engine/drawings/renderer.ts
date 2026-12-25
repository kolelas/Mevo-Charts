/**
 * MEVO Charts — Canvas 2D Drawing Object Renderer
 * Renders every tool in DRAWING_TOOL_CATALOG cleanly onto the existing
 * Canvas 2D context with selection highlights, anchor handles, coordinate
 * tags, and customizable Fibonacci level templates.
 */

import type {
  Bar,
  ChartGeometry,
  DrawingLineStyle,
  DrawingObject,
  FibLevelConfig,
} from '../../types/mevo';
import { fmtPx } from '../marketData';
import { formatTimestampInTimezone } from '../sessions';
import {
  DEFAULT_FIB_EXTENSION_LEVELS,
  DEFAULT_FIB_RETRACEMENT_LEVELS,
  TOOL_META_MAP,
  isToolVisibleForTimeframe,
} from './catalog';
import {
  computeDrawingVolumeProfile,
  computeFibSpiralPoints,
  evaluateComboRatios,
  evaluateThreeDrivesRatios,
  normalizeTableData,
  projectPatternBars,
  sanitizeImageDataUrl,
} from './compute';
import {
  computeAnchoredVwap,
  computeRegressionChannel,
  getEditableHandles,
  resolveDrawingScreenPoints,
} from './geometry';
import { canvasFont } from '../typography';

const IMAGE_CACHE = new Map<string, { img: HTMLImageElement; failed: boolean }>();
function getCachedImage(dataUrl: string): { img: HTMLImageElement | null; failed: boolean } {
  if (typeof Image === 'undefined') return { img: null, failed: false };
  let entry = IMAGE_CACHE.get(dataUrl);
  if (!entry) {
    const img = new Image();
    entry = { img, failed: false };
    const notifyRedraw = () => {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('mevo-drawing-image-loaded'));
      }
    };
    img.onload = notifyRedraw;
    img.onerror = () => {
      if (entry) entry.failed = true;
      notifyRedraw();
    };
    img.src = dataUrl;
    if (IMAGE_CACHE.size > 48) {
      const oldest = IMAGE_CACHE.keys().next().value;
      if (oldest) IMAGE_CACHE.delete(oldest);
    }
    IMAGE_CACHE.set(dataUrl, entry);
  }
  if (entry.failed) return { img: null, failed: true };
  return {
    img: entry.img.complete && entry.img.naturalWidth > 0 ? entry.img : null,
    failed: false,
  };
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
  return `rgba(37,99,235,${alpha})`;
}

export function applyLineStyle(ctx: CanvasRenderingContext2D, style: DrawingLineStyle | undefined, lw = 1.4): void {
  if (style === 'dashed') ctx.setLineDash([Math.max(4, lw * 3.5), Math.max(3, lw * 2.5)]);
  else if (style === 'dotted') ctx.setLineDash([Math.max(1.5, lw), Math.max(3, lw * 2.2)]);
  else ctx.setLineDash([]);
}

function drawArrowHead(
  ctx: CanvasRenderingContext2D,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  size = 9,
  color = '#2EC4B6'
): void {
  const angle = Math.atan2(toY - fromY, toX - fromX);
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(toX, toY);
  ctx.lineTo(toX - size * Math.cos(angle - Math.PI / 6), toY - size * Math.sin(angle - Math.PI / 6));
  ctx.lineTo(toX - size * Math.cos(angle + Math.PI / 6), toY - size * Math.sin(angle + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function extendSegmentToBounds(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  plotW: number,
  mainH: number,
  extendLeft: boolean,
  extendRight: boolean
): { sx: number; sy: number; ex: number; ey: number } {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return { sx: x1, sy: y1, ex: x2, ey: y2 };
  const scale = Math.max(plotW, mainH) * 4 / (Math.hypot(dx, dy) || 1);
  return {
    sx: extendLeft ? x1 - dx * scale : x1,
    sy: extendLeft ? y1 - dy * scale : y1,
    ex: extendRight ? x2 + dx * scale : x2,
    ey: extendRight ? y2 + dy * scale : y2,
  };
}

function drawTextPill(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  bgColor: string,
  textColor: string,
  font = canvasFont(600, 11, 'mono'),
  align: CanvasTextAlign = 'left'
): void {
  ctx.save();
  ctx.font = font;
  const tw = ctx.measureText(text).width;
  const padX = 5;
  const h = 15;
  const boxX = align === 'center' ? x - tw / 2 - padX : align === 'right' ? x - tw - padX * 2 : x;
  const boxY = y - h / 2;
  ctx.fillStyle = bgColor;
  ctx.fillRect(boxX, boxY, tw + padX * 2, h);
  ctx.fillStyle = textColor;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, boxX + padX, y + 0.5);
  ctx.restore();
}

export interface DrawObjectsContext {
  ctx: CanvasRenderingContext2D;
  drawings: DrawingObject[];
  tempDraw: DrawingObject | null;
  bars: Bar[];
  geom: ChartGeometry;
  symbol: string;
  timeframe: string;
  overrideDec?: number;
  selectedIds?: number[];
  timezone?: string;
  hiddenGroupIds?: Set<string>;
}

export function renderAllDrawings(params: DrawObjectsContext): void {
  const {
    ctx,
    drawings,
    tempDraw,
    bars,
    geom,
    symbol,
    timeframe,
    overrideDec,
    selectedIds = [],
    timezone = 'UTC',
    hiddenGroupIds,
  } = params;

  const selectedSet = new Set(selectedIds);
  const sorted = drawings
    .map((d, idx) => ({ d, idx, z: d.zIndex ?? idx }))
    .sort((a, b) => a.z - b.z || a.idx - b.idx)
    .map((item) => item.d);

  const allToRender = tempDraw ? [...sorted, tempDraw] : sorted;
  const plotW = geom.plotW;
  const mainH = geom.mainH;

  for (const d of allToRender) {
    if (d.visible === false) continue;
    if (d.groupId && hiddenGroupIds?.has(d.groupId)) continue;
    if (!isToolVisibleForTimeframe(d.visibility, timeframe)) continue;

    const isSelected = selectedSet.has(d.id);
    const color = d.color || '#2563EB';
    const fillColor = d.fillColor || color;
    const fillOpacity = d.fillOpacity ?? 0.14;
    const lw = d.lineWidth ?? 1.4;
    const textSize = d.textSize ?? 11;
    const textAlign = d.textAlign ?? 'left';

    const { p1, p2, extra, all, resolvedI1, resolvedI2 } = resolveDrawingScreenPoints(d, bars, geom);

    ctx.save();
    // Clip main-pane tools cleanly except ext_vline & axis labels
    if (d.tool !== 'ext_vline' && d.tool !== 'ext_hline') {
      ctx.beginPath();
      ctx.rect(0, 0, plotW, mainH);
      ctx.clip();
    }

    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = isSelected ? lw + 0.6 : lw;
    applyLineStyle(ctx, d.lineStyle, lw);

    const t = d.tool;

    if (t === 'hline' || t === 'ext_hline') {
      ctx.beginPath();
      ctx.moveTo(0, p1.y);
      ctx.lineTo(plotW, p1.y);
      ctx.stroke();
      ctx.setLineDash([]);
      if (d.showPrice !== false) {
        const lbl = d.name && d.showLabel ? `${d.name} ${fmtPx(d.p1, symbol, overrideDec)}` : fmtPx(d.p1, symbol, overrideDec);
        if (t === 'ext_hline') {
          drawTextPill(ctx, lbl, plotW - 4, p1.y, hexToRgba(color, 0.9), '#090D16', canvasFont(600, 11, 'mono'), 'right');
        } else {
          ctx.font = canvasFont(500, 11, 'mono');
          ctx.textAlign = 'left';
          ctx.fillStyle = color;
          ctx.fillText(lbl, 8, p1.y - 4);
        }
      }
      if (t === 'ext_hline') {
        ctx.restore();
        ctx.save();
        drawTextPill(ctx, fmtPx(d.p1, symbol, overrideDec), plotW + 2, p1.y, color, '#090D16', canvasFont(700, 11, 'mono'), 'left');
      }
    } else if (t === 'hray') {
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(plotW, p1.y);
      ctx.stroke();
      if (d.showPrice !== false) {
        ctx.setLineDash([]);
        ctx.font = canvasFont(500, 11, 'mono');
        ctx.textAlign = 'left';
        ctx.fillText(fmtPx(d.p1, symbol, overrideDec), p1.x + 6, p1.y - 4);
      }
    } else if (t === 'vline' || t === 'ext_vline') {
      ctx.beginPath();
      ctx.moveTo(p1.x, 0);
      ctx.lineTo(p1.x, t === 'ext_vline' ? mainH + geom.subH : mainH);
      ctx.stroke();
      if (d.showLabel !== false && (d.t1 || t === 'ext_vline')) {
        const ts = d.t1 ?? bars[resolvedI1]?.t;
        const lbl = ts ? formatTimestampInTimezone(ts, timezone, 'date-time') : `Bar #${resolvedI1}`;
        drawTextPill(ctx, lbl, p1.x + 3, 12, hexToRgba(color, 0.85), '#090D16', canvasFont(600, 11, 'mono'));
      }
    } else if (t === 'vray') {
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p1.x, 0);
      ctx.stroke();
    } else if (t === 'crossline') {
      ctx.beginPath();
      ctx.moveTo(0, p1.y);
      ctx.lineTo(plotW, p1.y);
      ctx.moveTo(p1.x, 0);
      ctx.lineTo(p1.x, mainH);
      ctx.stroke();
      ctx.setLineDash([]);
      if (d.showPrice !== false) {
        drawTextPill(ctx, fmtPx(d.p1, symbol, overrideDec), plotW - 4, p1.y - 9, hexToRgba(color, 0.9), '#090D16', canvasFont(700, 11, 'mono'), 'right');
      }
      if (d.showLabel !== false) {
        const ts = d.t1 ?? bars[resolvedI1]?.t;
        const lbl = ts ? formatTimestampInTimezone(ts, timezone, 'date-time') : `Bar #${resolvedI1}`;
        drawTextPill(ctx, lbl, p1.x + 4, mainH - 12, hexToRgba(color, 0.85), '#090D16', canvasFont(600, 11, 'mono'));
      }
    } else if (t === 'info_line') {
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
      const diff = d.p2 - d.p1;
      const pct = d.p1 !== 0 ? (diff / Math.abs(d.p1)) * 100 : 0;
      const barDiff = Math.abs(resolvedI2 - resolvedI1);
      const deg = (Math.atan2(-(p2.y - p1.y), p2.x - p1.x) * 180) / Math.PI;
      const lbl = `${diff >= 0 ? '+' : ''}${fmtPx(diff, symbol, overrideDec)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%) · ${barDiff}b · ${deg.toFixed(1)}°`;
      drawTextPill(
        ctx,
        lbl,
        (p1.x + p2.x) * 0.5,
        (p1.y + p2.y) * 0.5 - 12,
        'rgba(10,11,18,0.92)',
        '#E6EAF2',
        canvasFont(600, 11, 'mono'),
        'center'
      );
    } else if (t === 'trend_angle') {
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const angleRad = Math.atan2(dy, dx);
      const deg = (-angleRad * 180) / Math.PI;
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
      // Horizontal baseline + angle arc
      const arcR = Math.max(18, Math.min(48, Math.hypot(dx, dy) * 0.55));
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = hexToRgba(color, 0.65);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p1.x + arcR + 12, p1.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(p1.x, p1.y, arcR, angleRad < 0 ? angleRad : 0, angleRad < 0 ? 0 : angleRad);
      ctx.stroke();
      ctx.restore();
      drawTextPill(ctx, `${deg >= 0 ? '+' : ''}${deg.toFixed(1)}°`, p1.x + arcR + 8, p1.y + (dy < 0 ? -12 : 12), 'rgba(10,11,18,0.92)', color, canvasFont(700, 11, 'mono'));
    } else if (t === 'trend' || t === 'ext_trend' || t === 'ray' || t === 'arrow') {
      const extL = t === 'ext_trend' || Boolean(d.extendLeft);
      const extR = t === 'ext_trend' || t === 'ray' || Boolean(d.extendRight);
      const seg = extendSegmentToBounds(p1.x, p1.y, p2.x, p2.y, plotW, mainH, extL, extR);
      ctx.beginPath();
      ctx.moveTo(seg.sx, seg.sy);
      ctx.lineTo(seg.ex, seg.ey);
      ctx.stroke();
      if (t === 'arrow') {
        drawArrowHead(ctx, p1.x, p1.y, p2.x, p2.y, Math.max(8, lw * 5), color);
      }
      if (d.showPercent && t !== 'arrow' && d.p1 !== 0) {
        const pct = ((d.p2 - d.p1) / Math.abs(d.p1)) * 100;
        const barsDiff = Math.abs(resolvedI2 - resolvedI1);
        if (d.showCoords) {
          drawTextPill(
            ctx,
            `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}% · ${barsDiff}b`,
            (p1.x + p2.x) * 0.5,
            (p1.y + p2.y) * 0.5 - 10,
            'rgba(9,14,27,0.88)',
            '#E6EAF0',
            canvasFont(500, 11, 'mono'),
            'center'
          );
        }
      }
    } else if (t === 'parallel_channel') {
      const p3 = extra[0] || { x: p1.x, y: p1.y - 36 };
      const slope = (p2.y - p1.y) / (p2.x - p1.x || 1);
      const offY = p3.y - p1.y - slope * (p3.x - p1.x);
      const s1 = extendSegmentToBounds(p1.x, p1.y, p2.x, p2.y, plotW, mainH, Boolean(d.extendLeft), Boolean(d.extendRight));
      const s2 = extendSegmentToBounds(p1.x, p1.y + offY, p2.x, p2.y + offY, plotW, mainH, Boolean(d.extendLeft), Boolean(d.extendRight));
      ctx.fillStyle = hexToRgba(fillColor, fillOpacity);
      ctx.beginPath();
      ctx.moveTo(s1.sx, s1.sy);
      ctx.lineTo(s1.ex, s1.ey);
      ctx.lineTo(s2.ex, s2.ey);
      ctx.lineTo(s2.sx, s2.sy);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(s1.sx, s1.sy);
      ctx.lineTo(s1.ex, s1.ey);
      ctx.moveTo(s2.sx, s2.sy);
      ctx.lineTo(s2.ex, s2.ey);
      ctx.stroke();
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = Math.max(0.8, lw * 0.7);
      ctx.beginPath();
      ctx.moveTo(s1.sx, s1.sy + offY * 0.5);
      ctx.lineTo(s1.ex, s1.ey + offY * 0.5);
      ctx.stroke();
    } else if (t === 'flat_top_bottom') {
      const p3 = extra[0] || { x: p1.x, y: p1.y - 36 };
      const flatY = p3.y;
      ctx.fillStyle = hexToRgba(fillColor, fillOpacity);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.lineTo(p2.x, flatY);
      ctx.lineTo(p1.x, flatY);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.moveTo(p1.x, flatY);
      ctx.lineTo(p2.x, flatY);
      ctx.stroke();
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = Math.max(0.8, lw * 0.7);
      ctx.beginPath();
      ctx.moveTo(p1.x, (p1.y + flatY) * 0.5);
      ctx.lineTo(p2.x, (p2.y + flatY) * 0.5);
      ctx.stroke();
    } else if (t === 'fib_channel') {
      const p3 = extra[0] || { x: p1.x, y: p1.y - 40 };
      const slope = (p2.y - p1.y) / (p2.x - p1.x || 1);
      const offY = p3.y - p1.y - slope * (p3.x - p1.x);
      const levels = (d.fibLevels && d.fibLevels.length > 0 ? d.fibLevels : DEFAULT_FIB_RETRACEMENT_LEVELS)
        .filter((lv) => lv.visible)
        .sort((a, b) => a.ratio - b.ratio);
      for (let k = 0; k < levels.length; k++) {
        const lv = levels[k];
        const dy = offY * lv.ratio;
        const seg = extendSegmentToBounds(p1.x, p1.y + dy, p2.x, p2.y + dy, plotW, mainH, Boolean(d.extendLeft), Boolean(d.extendRight));
        if (k > 0) {
          const pdy = offY * levels[k - 1].ratio;
          const pseg = extendSegmentToBounds(p1.x, p1.y + pdy, p2.x, p2.y + pdy, plotW, mainH, Boolean(d.extendLeft), Boolean(d.extendRight));
          ctx.fillStyle = hexToRgba(lv.color || color, Math.min(0.16, fillOpacity * 0.6));
          ctx.beginPath();
          ctx.moveTo(pseg.sx, pseg.sy);
          ctx.lineTo(pseg.ex, pseg.ey);
          ctx.lineTo(seg.ex, seg.ey);
          ctx.lineTo(seg.sx, seg.sy);
          ctx.closePath();
          ctx.fill();
        }
        ctx.save();
        ctx.strokeStyle = lv.color || color;
        applyLineStyle(ctx, lv.lineStyle || 'solid', lw);
        ctx.beginPath();
        ctx.moveTo(seg.sx, seg.sy);
        ctx.lineTo(seg.ex, seg.ey);
        ctx.stroke();
        if (d.showLabel !== false) {
          ctx.fillStyle = lv.color || color;
          ctx.font = canvasFont(500, 11, 'mono');
          ctx.fillText(lv.label || `${(lv.ratio * 100).toFixed(1)}%`, p1.x + 4, p1.y + dy - 3);
        }
        ctx.restore();
      }
    } else if (t === 'disjoint_channel') {
      const p3 = extra[0] || { x: p1.x, y: p1.y - 36 };
      const dy = p3.y - p1.y;
      const p4 = { x: p2.x, y: p2.y + dy };
      ctx.fillStyle = hexToRgba(fillColor, fillOpacity);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.lineTo(p4.x, p4.y);
      ctx.lineTo(p3.x, p3.y);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.moveTo(p3.x, p3.y);
      ctx.lineTo(p4.x, p4.y);
      ctx.stroke();
    } else if (t === 'regression_channel') {
      const reg = computeRegressionChannel(bars, resolvedI1, resolvedI2);
      if (reg) {
        const xOf = (idx: number) => (geom.idxToX ? geom.idxToX(idx) : (idx - geom.startIdx) * geom.stepX + geom.stepX * 0.5);
        const sx = xOf(reg.startIdx);
        const ex = xOf(reg.endIdx);
        const span = reg.endIdx - reg.startIdx;
        const yS = geom.yToPx(reg.intercept);
        const yE = geom.yToPx(reg.intercept + reg.slope * span);
        const ySU = geom.yToPx(reg.intercept + reg.stdDev * 2);
        const yEU = geom.yToPx(reg.intercept + reg.slope * span + reg.stdDev * 2);
        const ySL = geom.yToPx(reg.intercept - reg.stdDev * 2);
        const yEL = geom.yToPx(reg.intercept + reg.slope * span - reg.stdDev * 2);
        ctx.fillStyle = hexToRgba(fillColor, fillOpacity * 0.85);
        ctx.beginPath();
        ctx.moveTo(sx, ySU);
        ctx.lineTo(ex, yEU);
        ctx.lineTo(ex, yEL);
        ctx.lineTo(sx, ySL);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(sx, ySU);
        ctx.lineTo(ex, yEU);
        ctx.moveTo(sx, ySL);
        ctx.lineTo(ex, yEL);
        ctx.stroke();
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(sx, yS);
        ctx.lineTo(ex, yE);
        ctx.stroke();
        drawTextPill(ctx, `OLS R²=${reg.r2.toFixed(2)} ±2σ`, sx + 4, ySU - 8, 'rgba(9,14,27,0.86)', color, canvasFont(500, 11, 'mono'));
      }
    } else if (t === 'measure') {
      const pct = ((d.p2 - d.p1) / (d.p1 || 1)) * 100;
      const diff = d.p2 - d.p1;
      const barDiff = Math.abs(resolvedI2 - resolvedI1);
      const isUp = pct >= 0;
      const mc = isUp ? '#2EC4B6' : '#E05A5A';
      ctx.fillStyle = hexToRgba(mc, 0.13);
      ctx.strokeStyle = mc;
      ctx.fillRect(Math.min(p1.x, p2.x), Math.min(p1.y, p2.y), Math.abs(p2.x - p1.x), Math.abs(p2.y - p1.y));
      ctx.strokeRect(Math.min(p1.x, p2.x), Math.min(p1.y, p2.y), Math.abs(p2.x - p1.x), Math.abs(p2.y - p1.y));
      // Center arrows
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo((p1.x + p2.x) * 0.5, p1.y);
      ctx.lineTo((p1.x + p2.x) * 0.5, p2.y);
      ctx.stroke();
      const lbl = `${diff >= 0 ? '+' : ''}${fmtPx(diff, symbol, overrideDec)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%) · ${barDiff}b`;
      drawTextPill(ctx, lbl, (p1.x + p2.x) * 0.5, isUp ? Math.min(p1.y, p2.y) - 10 : Math.max(p1.y, p2.y) + 10, mc, '#090D16', canvasFont(700, 11, 'mono'), 'center');
    } else if (t === 'polyline' || t === 'path' || t === 'brush' || t === 'highlighter') {
      if (all.length >= 2) {
        ctx.save();
        if (t === 'highlighter') {
          ctx.globalAlpha = Math.max(0.18, Math.min(0.45, fillOpacity > 0 ? fillOpacity * 2 : 0.3));
          ctx.lineWidth = Math.max(8, lw);
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
        }
        ctx.beginPath();
        ctx.moveTo(all[0].x, all[0].y);
        for (let i = 1; i < all.length; i++) ctx.lineTo(all[i].x, all[i].y);
        ctx.stroke();
        if (t === 'path' && all.length >= 2) {
          const prev = all[all.length - 2];
          const last = all[all.length - 1];
          drawArrowHead(ctx, prev.x, prev.y, last.x, last.y, Math.max(8, lw * 5), color);
        }
        ctx.restore();
      }
    } else if (t === 'rect') {
      const rx = Math.min(p1.x, p2.x);
      const ry = Math.min(p1.y, p2.y);
      const rw = Math.abs(p2.x - p1.x);
      const rh = Math.abs(p2.y - p1.y);
      ctx.fillStyle = hexToRgba(fillColor, fillOpacity);
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx, ry, rw, rh);
      if (d.text) {
        ctx.setLineDash([]);
        ctx.fillStyle = color;
        ctx.font = canvasFont(600, Math.max(11, textSize), 'sans');
        ctx.textAlign = textAlign;
        const tx = textAlign === 'center' ? rx + rw * 0.5 : textAlign === 'right' ? rx + rw - 6 : rx + 6;
        ctx.fillText(d.text, tx, ry + Math.min(14, rh * 0.5));
      }
    } else if (t === 'rotated_rect') {
      const p3 = extra[0] || { x: p2.x, y: p2.y - 30 };
      const vx = p2.x - p1.x;
      const vy = p2.y - p1.y;
      const len = Math.hypot(vx, vy) || 1;
      const nx = -vy / len;
      const ny = vx / len;
      const offset = (p3.x - p1.x) * nx + (p3.y - p1.y) * ny;
      ctx.fillStyle = hexToRgba(fillColor, fillOpacity);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.lineTo(p2.x + nx * offset, p2.y + ny * offset);
      ctx.lineTo(p1.x + nx * offset, p1.y + ny * offset);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (t === 'circle') {
      const r = Math.max(2, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      ctx.fillStyle = hexToRgba(fillColor, fillOpacity);
      ctx.beginPath();
      ctx.arc(p1.x, p1.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (t === 'ellipse') {
      const cx = (p1.x + p2.x) * 0.5;
      const cy = (p1.y + p2.y) * 0.5;
      const rx = Math.max(2, Math.abs(p2.x - p1.x) * 0.5);
      const ry = Math.max(2, Math.abs(p2.y - p1.y) * 0.5);
      ctx.fillStyle = hexToRgba(fillColor, fillOpacity);
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (t === 'triangle' || t === 'polygon') {
      if (all.length >= 2) {
        ctx.fillStyle = hexToRgba(fillColor, fillOpacity);
        ctx.beginPath();
        ctx.moveTo(all[0].x, all[0].y);
        for (let i = 1; i < all.length; i++) ctx.lineTo(all[i].x, all[i].y);
        if (all.length >= 3) {
          ctx.closePath();
          ctx.fill();
        }
        ctx.stroke();
      }
    } else if (t === 'callout') {
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
      drawArrowHead(ctx, p2.x, p2.y, p1.x, p1.y, 7, color);
      const msg = d.text || 'Callout';
      ctx.setLineDash([]);
      ctx.font = canvasFont(600, Math.max(11, textSize), 'sans');
      const tw = ctx.measureText(msg).width + 14;
      const bh = textSize + 12;
      ctx.fillStyle = 'rgba(9,14,27,0.92)';
      ctx.strokeStyle = color;
      ctx.fillRect(p2.x, p2.y - bh * 0.5, tw, bh);
      ctx.strokeRect(p2.x, p2.y - bh * 0.5, tw, bh);
      ctx.fillStyle = '#E6EAF0';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(msg, p2.x + 7, p2.y);
    } else if (t === 'text') {
      ctx.setLineDash([]);
      ctx.fillStyle = color;
      ctx.font = canvasFont(600, Math.max(11, textSize), 'sans');
      ctx.textAlign = textAlign;
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(d.text || 'Note', p1.x, p1.y);
    } else if (t === 'anchored_text') {
      const txt = d.text || 'Anchored Text';
      ctx.setLineDash([]);
      ctx.font = canvasFont(600, Math.max(11, textSize), 'sans');
      const tw = ctx.measureText(txt).width + 14;
      const bh = textSize + 10;
      ctx.fillStyle = 'rgba(14,15,24,0.92)';
      ctx.strokeStyle = color;
      ctx.fillRect(p1.x, p1.y - bh * 0.5, tw, bh);
      ctx.strokeRect(p1.x, p1.y - bh * 0.5, tw, bh);
      ctx.fillStyle = color;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(txt, p1.x + 7, p1.y);
    } else if (t === 'price_label') {
      const txt = d.text ? `${d.text} · ${fmtPx(d.p1, symbol, overrideDec)}` : fmtPx(d.p1, symbol, overrideDec);
      drawTextPill(ctx, txt, p1.x + 4, p1.y, color, '#090D16', canvasFont(700, Math.max(11, textSize - 1), 'mono'));
    } else if (t === 'price_note') {
      const pxTxt = fmtPx(d.p1, symbol, overrideDec);
      const txt = d.text ? `${pxTxt} · ${d.text}` : pxTxt;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(p1.x, p1.y, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p1.x + 12, p1.y - 16);
      ctx.stroke();
      drawTextPill(ctx, txt, p1.x + 12, p1.y - 18, 'rgba(14,15,24,0.94)', '#E6EAF2', canvasFont(600, Math.max(11, textSize - 0.5), 'mono'));
    } else if (t === 'pin') {
      ctx.setLineDash([]);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(p1.x, p1.y - 12, 6, Math.PI * 0.85, Math.PI * 0.15, false);
      ctx.lineTo(p1.x, p1.y);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#0A0B12';
      ctx.beginPath();
      ctx.arc(p1.x, p1.y - 12, 2.2, 0, Math.PI * 2);
      ctx.fill();
      if (d.text) {
        drawTextPill(ctx, d.text, p1.x + 9, p1.y - 12, 'rgba(14,15,24,0.92)', '#E6EAF2', canvasFont(600, Math.max(11, textSize - 1), 'sans'));
      }
    } else if (t === 'comment') {
      const txt = d.text || 'Comment';
      ctx.setLineDash([]);
      ctx.font = canvasFont(600, Math.max(11, textSize - 0.5), 'sans');
      const tw = Math.max(40, ctx.measureText(txt).width + 14);
      const bh = textSize + 10;
      const bx = p1.x;
      const by = p1.y - bh - 7;
      ctx.fillStyle = 'rgba(14,15,24,0.94)';
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.roundRect(bx, by, tw, bh, 5);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(p1.x + 6, by + bh);
      ctx.lineTo(p1.x + 2, p1.y);
      ctx.lineTo(p1.x + 14, by + bh);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#E6EAF2';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(txt, bx + 7, by + bh * 0.5);
    } else if (t === 'note') {
      const txt = d.text || 'Note';
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(p1.x, p1.y, 4, 0, Math.PI * 2);
      ctx.fill();
      drawTextPill(ctx, `✎ ${txt}`, p1.x + 8, p1.y - 10, 'rgba(9,14,27,0.92)', '#E6EAF0', canvasFont(600, Math.max(11, textSize - 0.5), 'sans'));
    } else if (t === 'arrow_marker' || t === 'arrow_mark_up' || t === 'arrow_mark_down') {
      const isDown =
        t === 'arrow_mark_down'
          ? true
          : t === 'arrow_mark_up'
            ? false
            : (d.color || '').toUpperCase().includes('E05') || (d.text || '').toLowerCase().includes('sell');
      ctx.setLineDash([]);
      ctx.fillStyle = color;
      ctx.beginPath();
      if (isDown) {
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p1.x - 6, p1.y - 12);
        ctx.lineTo(p1.x + 6, p1.y - 12);
      } else {
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p1.x - 6, p1.y + 12);
        ctx.lineTo(p1.x + 6, p1.y + 12);
      }
      ctx.closePath();
      ctx.fill();
      if (d.text) {
        ctx.font = canvasFont(700, Math.max(11, textSize - 1), 'mono');
        ctx.textAlign = 'center';
        ctx.fillText(d.text, p1.x, isDown ? p1.y - 16 : p1.y + 22);
      }
    } else if (t === 'signpost') {
      const msg = d.text || 'Milestone';
      ctx.setLineDash([]);
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p1.x, p1.y - 34);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(p1.x, p1.y, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = canvasFont(700, Math.max(11, textSize - 0.5), 'sans');
      const tw = Math.max(54, ctx.measureText(msg).width + 18);
      const bh = 20;
      const bx = p1.x;
      const by = p1.y - 36;
      ctx.fillStyle = 'rgba(14,15,24,0.94)';
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + tw - 8, by);
      ctx.lineTo(bx + tw, by + bh * 0.5);
      ctx.lineTo(bx + tw - 8, by + bh);
      ctx.lineTo(bx, by + bh);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#E6EAF2';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(msg, bx + 7, by + bh * 0.5);
    } else if (t === 'flag_mark') {
      const msg = d.text || 'Flag';
      ctx.setLineDash([]);
      ctx.strokeStyle = '#94A3B8';
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p1.x, p1.y - 34);
      ctx.stroke();
      ctx.font = canvasFont(700, Math.max(11, textSize - 1), 'sans');
      const fw = Math.max(46, ctx.measureText(msg).width + 20);
      const fh = 18;
      const fy = p1.y - 34;
      ctx.fillStyle = hexToRgba(color, 0.9);
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(p1.x, fy);
      ctx.lineTo(p1.x + fw, fy);
      ctx.lineTo(p1.x + fw - 7, fy + fh * 0.5);
      ctx.lineTo(p1.x + fw, fy + fh);
      ctx.lineTo(p1.x, fy + fh);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#090D16';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(msg, p1.x + 6, fy + fh * 0.5);
    } else if (t === 'table') {
      const td = normalizeTableData(d.tableData);
      const rows = td?.rows || [
        ['Metric', 'Value', 'Notes'],
        ['Support', fmtPx(d.p1, symbol, overrideDec), 'Key level'],
        ['Bias', 'Neutral', 'Edit in panel'],
      ];
      const numRows = rows.length;
      const numCols = rows[0]?.length || 3;
      const totalW = td?.widthPx ?? Math.max(180, numCols * 76);
      const rowH = td?.rowHeightPx ?? 22;
      const totalH = numRows * rowH;
      const colW = totalW / numCols;
      const hasHeader = td?.hasHeader !== false;
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(13,14,22,0.94)';
      ctx.strokeStyle = color;
      ctx.fillRect(p1.x, p1.y, totalW, totalH);
      ctx.strokeRect(p1.x, p1.y, totalW, totalH);
      ctx.font = canvasFont(600, Math.max(11, textSize - 1), 'mono');
      ctx.textBaseline = 'middle';
      for (let ri = 0; ri < numRows; ri++) {
        const ry = p1.y + ri * rowH;
        if (ri === 0 && hasHeader) {
          ctx.fillStyle = hexToRgba(color, 0.24);
          ctx.fillRect(p1.x, ry, totalW, rowH);
        }
        ctx.strokeStyle = hexToRgba(color, 0.35);
        ctx.beginPath();
        ctx.moveTo(p1.x, ry);
        ctx.lineTo(p1.x + totalW, ry);
        ctx.stroke();
        for (let ci = 0; ci < numCols; ci++) {
          const cx = p1.x + ci * colW;
          if (ci > 0) {
            ctx.beginPath();
            ctx.moveTo(cx, p1.y);
            ctx.lineTo(cx, p1.y + totalH);
            ctx.stroke();
          }
          const cell = (rows[ri]?.[ci] || '').slice(0, 18);
          ctx.fillStyle = ri === 0 && hasHeader ? '#E6EAF2' : '#CBD5E1';
          ctx.textAlign = 'left';
          ctx.fillText(cell, cx + 6, ry + rowH * 0.5);
        }
      }
    } else if (t === 'image') {
      const rx = Math.min(p1.x, p2.x);
      const ry = Math.min(p1.y, p2.y);
      const rw = Math.max(48, Math.abs(p2.x - p1.x));
      const rh = Math.max(36, Math.abs(p2.y - p1.y));
      const safeUrl = sanitizeImageDataUrl(d.imageDataUrl);
      const cached = safeUrl ? getCachedImage(safeUrl) : { img: null, failed: Boolean(d.imageDataUrl) };
      ctx.setLineDash([]);
      if (cached.img) {
        ctx.save();
        ctx.globalAlpha = d.imageOpacity ?? 0.85;
        ctx.drawImage(cached.img, rx, ry, rw, rh);
        ctx.restore();
        if (isSelected) {
          ctx.strokeStyle = color;
          ctx.strokeRect(rx, ry, rw, rh);
        }
      } else {
        ctx.fillStyle = hexToRgba(color, 0.08);
        ctx.strokeStyle = cached.failed ? '#E05A5A' : color;
        ctx.setLineDash([4, 3]);
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeRect(rx, ry, rw, rh);
        drawTextPill(
          ctx,
          cached.failed ? 'Image unavailable or invalid' : safeUrl ? 'Loading image…' : 'Upload image in Properties',
          rx + rw * 0.5,
          ry + rh * 0.5,
          'rgba(13,14,22,0.92)',
          cached.failed ? '#FCA5A5' : '#E6EAF2',
          canvasFont(600, 11, 'sans'),
          'center'
        );
      }
    } else if (t === 'fib' || t === 'fib_ext' || t === 'fib_proj') {
      const defaultLevels =
        t === 'fib_ext' || t === 'fib_proj' ? DEFAULT_FIB_EXTENSION_LEVELS : DEFAULT_FIB_RETRACEMENT_LEVELS;
      const levels: FibLevelConfig[] = (d.fibLevels && d.fibLevels.length > 0 ? d.fibLevels : defaultLevels).filter(
        (lv) => lv.visible
      );
      // Anchor swing line
      ctx.save();
      ctx.strokeStyle = hexToRgba(color, 0.55);
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      if (t === 'fib_proj' && extra[0]) {
        ctx.lineTo(extra[0].x, extra[0].y);
      }
      ctx.stroke();
      ctx.restore();

      const minX = Math.min(p1.x, p2.x);
      const maxX = d.extendRight !== false ? plotW : Math.max(p1.x, p2.x);
      const anchorC = t === 'fib_proj' && d.points?.[0] ? d.points[0].p : d.p1;
      const diff = d.p2 - d.p1;

      const sortedLv = [...levels].sort((a, b) => a.ratio - b.ratio);
      for (let k = 0; k < sortedLv.length; k++) {
        const lv = sortedLv[k];
        const px = anchorC + diff * lv.ratio;
        const y = geom.yToPx(px);
        if (k > 0) {
          const prevPx = anchorC + diff * sortedLv[k - 1].ratio;
          const prevY = geom.yToPx(prevPx);
          ctx.fillStyle = hexToRgba(lv.color || color, Math.min(0.18, fillOpacity * 0.65));
          ctx.fillRect(minX, Math.min(prevY, y), maxX - minX, Math.abs(y - prevY));
        }
        ctx.save();
        ctx.strokeStyle = lv.color || color;
        ctx.lineWidth = lw;
        applyLineStyle(ctx, lv.lineStyle || 'solid', lw);
        ctx.beginPath();
        ctx.moveTo(minX, y);
        ctx.lineTo(maxX, y);
        ctx.stroke();
        ctx.restore();

        if (d.showLabel !== false) {
          const lblPos = lv.labelPos || 'left';
          const lx = lblPos === 'right' ? maxX - 6 : lblPos === 'center' ? (minX + maxX) * 0.5 : minX + 4;
          ctx.font = canvasFont(500, 11, 'mono');
          ctx.textAlign = lblPos === 'right' ? 'right' : lblPos === 'center' ? 'center' : 'left';
          ctx.fillStyle = lv.color || color;
          const nameTxt = lv.label || `${(lv.ratio * 100).toFixed(1)}%`;
          const fullTxt = d.showPrice !== false ? `${nameTxt} (${fmtPx(px, symbol, overrideDec)})` : nameTxt;
          ctx.fillText(fullTxt, lx, y - 3);
        }
      }
    } else if (t === 'fib_fan') {
      const ratios = [0.236, 0.382, 0.5, 0.618, 0.786, 1];
      ctx.save();
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
      ctx.restore();
      ratios.forEach((r) => {
        const ty = p1.y + (p2.y - p1.y) * r;
        const seg = extendSegmentToBounds(p1.x, p1.y, p2.x, ty, plotW, mainH, false, true);
        ctx.save();
        ctx.strokeStyle = r === 0.618 || r === 0.5 ? '#F59E0B' : hexToRgba(color, 0.68);
        ctx.beginPath();
        ctx.moveTo(seg.sx, seg.sy);
        ctx.lineTo(seg.ex, seg.ey);
        ctx.stroke();
        ctx.fillStyle = r === 0.618 || r === 0.5 ? '#F59E0B' : color;
        ctx.font = canvasFont(500, 11, 'mono');
        ctx.fillText(`${(r * 100).toFixed(1)}%`, p2.x + 4, ty);
        ctx.restore();
      });
    } else if (t === 'fib_arcs') {
      const rad = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const ratios = [0.236, 0.382, 0.5, 0.618, 0.786, 1];
      const upper = p1.y > p2.y;
      ratios.forEach((r) => {
        ctx.save();
        ctx.strokeStyle = r === 0.618 || r === 0.5 ? '#F59E0B' : hexToRgba(color, 0.62);
        ctx.beginPath();
        ctx.arc(p2.x, p2.y, Math.max(4, rad * r), upper ? 0 : Math.PI, upper ? Math.PI : Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = r === 0.618 || r === 0.5 ? '#F59E0B' : color;
        ctx.font = canvasFont(500, 11, 'mono');
        ctx.fillText(`${(r * 100).toFixed(1)}%`, p2.x + 4, p2.y + (upper ? 1 : -1) * rad * r);
        ctx.restore();
      });
    } else if (t === 'fib_circles') {
      const rad = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const ratios = [0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618];
      ctx.save();
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = hexToRgba(color, 0.5);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
      ctx.restore();
      ratios.forEach((r) => {
        const cr = Math.max(3, rad * r);
        ctx.save();
        ctx.strokeStyle = r === 0.618 || r === 1 ? '#F59E0B' : hexToRgba(color, 0.58);
        ctx.beginPath();
        ctx.arc(p1.x, p1.y, cr, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = r === 0.618 || r === 1 ? '#F59E0B' : color;
        ctx.font = canvasFont(500, 11, 'mono');
        ctx.fillText(`${(r * 100).toFixed(1)}%`, p1.x + cr + 3, p1.y);
        ctx.restore();
      });
    } else if (t === 'fib_spiral') {
      const pts = computeFibSpiralPoints(p1.x, p1.y, p2.x, p2.y, {
        reverse: d.spiralReverse,
        maxRadiusPx: Math.max(plotW, mainH) * 1.4,
      });
      ctx.save();
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = hexToRgba(color, 0.45);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
      ctx.restore();
      if (pts.length >= 2) {
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.stroke();
      }
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(p1.x, p1.y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (t === 'fib_wedge') {
      const p3 = extra[0] || { x: p2.x, y: p2.y - 50 };
      const r = Math.max(20, Math.hypot(p2.x - p1.x, p2.y - p1.y), Math.hypot(p3.x - p1.x, p3.y - p1.y));
      let a1 = Math.atan2(p2.y - p1.y, p2.x - p1.x);
      let a2 = Math.atan2(p3.y - p1.y, p3.x - p1.x);
      let diff = a2 - a1;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const ccw = diff < 0;
      const s1 = extendSegmentToBounds(p1.x, p1.y, p2.x, p2.y, plotW, mainH, false, true);
      const s2 = extendSegmentToBounds(p1.x, p1.y, p3.x, p3.y, plotW, mainH, false, true);
      ctx.beginPath();
      ctx.moveTo(s1.sx, s1.sy);
      ctx.lineTo(s1.ex, s1.ey);
      ctx.moveTo(s2.sx, s2.sy);
      ctx.lineTo(s2.ex, s2.ey);
      ctx.stroke();
      [0.382, 0.5, 0.618, 0.786, 1].forEach((ratio) => {
        ctx.save();
        ctx.strokeStyle = ratio === 0.618 || ratio === 0.5 ? '#F59E0B' : hexToRgba(color, 0.62);
        ctx.beginPath();
        ctx.arc(p1.x, p1.y, r * ratio, a1, a1 + diff, ccw);
        ctx.stroke();
        ctx.restore();
      });
      // Mid-angle ray
      const midAngle = a1 + diff * 0.5;
      const ms = extendSegmentToBounds(p1.x, p1.y, p1.x + Math.cos(midAngle) * r, p1.y + Math.sin(midAngle) * r, plotW, mainH, false, true);
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = hexToRgba(color, 0.55);
      ctx.beginPath();
      ctx.moveTo(ms.sx, ms.sy);
      ctx.lineTo(ms.ex, ms.ey);
      ctx.stroke();
      ctx.restore();
    } else if (t === 'fib_time') {
      const dx = Math.max(3, Math.abs(p2.x - p1.x));
      const dir = p2.x >= p1.x ? 1 : -1;
      const seq = [0, 1, 2, 3, 5, 8, 13, 21, 34];
      seq.forEach((n) => {
        const lx = p1.x + n * dx * dir;
        if (lx < 0 || lx > plotW) return;
        ctx.save();
        ctx.strokeStyle = n === 0 || n === 1 ? color : hexToRgba(color, 0.58);
        ctx.beginPath();
        ctx.moveTo(lx, 0);
        ctx.lineTo(lx, mainH);
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.font = canvasFont(500, 11, 'mono');
        ctx.fillText(String(n), lx + 3, 12);
        ctx.restore();
      });
    } else if (t === 'cyclic_lines') {
      const step = Math.max(8, Math.abs(p2.x - p1.x));
      const minN = Math.ceil((0 - p1.x) / step);
      const maxN = Math.floor((plotW - p1.x) / step);
      const barPeriod = Math.max(1, Math.abs(resolvedI2 - resolvedI1));
      for (let n = minN; n <= maxN; n++) {
        const lx = p1.x + n * step;
        ctx.save();
        ctx.strokeStyle = n === 0 || n === 1 ? color : hexToRgba(color, 0.58);
        ctx.beginPath();
        ctx.moveTo(lx, 0);
        ctx.lineTo(lx, mainH);
        ctx.stroke();
        if (n >= 0 && n <= 12) {
          ctx.fillStyle = color;
          ctx.font = canvasFont(500, 11, 'mono');
          ctx.fillText(`${n * barPeriod}b`, lx + 3, 12);
        }
        ctx.restore();
      }
    } else if (t === 'fib_time_trend') {
      const p3 = extra[0] || p2;
      const span = p2.x - p1.x;
      const ratios = [0, 0.382, 0.618, 1, 1.618, 2.618, 4.236];
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = hexToRgba(color, 0.5);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.lineTo(p3.x, p3.y);
      ctx.stroke();
      ctx.restore();
      ratios.forEach((r) => {
        const lx = p3.x + span * r;
        if (lx < 0 || lx > plotW) return;
        ctx.save();
        ctx.strokeStyle = r === 0.618 || r === 1 || r === 1.618 ? '#F59E0B' : hexToRgba(color, 0.58);
        ctx.beginPath();
        ctx.moveTo(lx, 0);
        ctx.lineTo(lx, mainH);
        ctx.stroke();
        ctx.fillStyle = r === 0.618 || r === 1 || r === 1.618 ? '#F59E0B' : color;
        ctx.font = canvasFont(500, 11, 'mono');
        ctx.fillText(r.toFixed(3), lx + 3, 12);
        ctx.restore();
      });
    } else if (t === 'pitchfan') {
      const p3 = extra[0] || { x: p2.x, y: p2.y + 40 };
      const ratios = [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1];
      ctx.save();
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = hexToRgba(color, 0.5);
      ctx.beginPath();
      ctx.moveTo(p2.x, p2.y);
      ctx.lineTo(p3.x, p3.y);
      ctx.stroke();
      ctx.restore();
      ratios.forEach((r) => {
        const tx = p2.x + (p3.x - p2.x) * r;
        const ty = p2.y + (p3.y - p2.y) * r;
        const seg = extendSegmentToBounds(p1.x, p1.y, tx, ty, plotW, mainH, false, true);
        ctx.save();
        ctx.strokeStyle = r === 0.5 ? '#F59E0B' : r === 0 || r === 1 ? color : hexToRgba(color, 0.62);
        ctx.beginPath();
        ctx.moveTo(seg.sx, seg.sy);
        ctx.lineTo(seg.ex, seg.ey);
        ctx.stroke();
        ctx.restore();
      });
    } else if (t === 'pitchfork' || t === 'schiff_pitchfork' || t === 'mod_schiff_pitchfork') {
      const p3 = extra[0] || { x: p2.x, y: p2.y + 40 };
      const ox = t === 'mod_schiff_pitchfork' ? (p1.x + p2.x) * 0.5 : p1.x;
      const oy = t === 'schiff_pitchfork' || t === 'mod_schiff_pitchfork' ? (p1.y + p2.y) * 0.5 : p1.y;
      const mx = (p2.x + p3.x) * 0.5;
      const my = (p2.y + p3.y) * 0.5;
      const dx = mx - ox;
      const dy = my - oy;
      const med = extendSegmentToBounds(ox, oy, mx, my, plotW, mainH, false, true);
      const t1 = extendSegmentToBounds(p2.x, p2.y, p2.x + dx, p2.y + dy, plotW, mainH, false, true);
      const t2 = extendSegmentToBounds(p3.x, p3.y, p3.x + dx, p3.y + dy, plotW, mainH, false, true);
      ctx.fillStyle = hexToRgba(fillColor, fillOpacity * 0.7);
      ctx.beginPath();
      ctx.moveTo(t1.sx, t1.sy);
      ctx.lineTo(t1.ex, t1.ey);
      ctx.lineTo(t2.ex, t2.ey);
      ctx.lineTo(t2.sx, t2.sy);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(med.sx, med.sy);
      ctx.lineTo(med.ex, med.ey);
      ctx.moveTo(t1.sx, t1.sy);
      ctx.lineTo(t1.ex, t1.ey);
      ctx.moveTo(t2.sx, t2.sy);
      ctx.lineTo(t2.ex, t2.ey);
      ctx.stroke();
    } else if (t === 'gann_fan') {
      const ratios = [
        { r: 0.125, lbl: '1×8' },
        { r: 0.25, lbl: '1×4' },
        { r: 0.333, lbl: '1×3' },
        { r: 0.5, lbl: '1×2' },
        { r: 1, lbl: '1×1' },
        { r: 2, lbl: '2×1' },
        { r: 3, lbl: '3×1' },
        { r: 4, lbl: '4×1' },
        { r: 8, lbl: '8×1' },
      ];
      ratios.forEach(({ r, lbl }) => {
        const ty = p1.y + (p2.y - p1.y) * r;
        const seg = extendSegmentToBounds(p1.x, p1.y, p2.x, ty, plotW, mainH, false, true);
        ctx.save();
        ctx.strokeStyle = r === 1 ? '#F59E0B' : hexToRgba(color, 0.56);
        ctx.lineWidth = r === 1 ? lw + 0.5 : lw * 0.85;
        ctx.beginPath();
        ctx.moveTo(seg.sx, seg.sy);
        ctx.lineTo(seg.ex, seg.ey);
        ctx.stroke();
        ctx.fillStyle = r === 1 ? '#F59E0B' : color;
        ctx.font = canvasFont(500, 11, 'mono');
        const lx = Math.min(plotW - 24, p2.x + 3);
        const ly = Math.max(10, Math.min(mainH - 6, ty));
        ctx.fillText(lbl, lx, ly);
        ctx.restore();
      });
    } else if (t === 'gann_box') {
      const rx = Math.min(p1.x, p2.x);
      const ry = Math.min(p1.y, p2.y);
      const rw = Math.abs(p2.x - p1.x);
      const rh = Math.abs(p2.y - p1.y);
      ctx.fillStyle = hexToRgba(fillColor, fillOpacity * 0.4);
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx, ry, rw, rh);
      [0.25, 0.5, 0.75].forEach((f) => {
        ctx.save();
        ctx.strokeStyle = f === 0.5 ? color : hexToRgba(color, 0.45);
        ctx.setLineDash(f === 0.5 ? [] : [3, 3]);
        ctx.beginPath();
        ctx.moveTo(rx + rw * f, ry);
        ctx.lineTo(rx + rw * f, ry + rh);
        ctx.moveTo(rx, ry + rh * f);
        ctx.lineTo(rx + rw, ry + rh * f);
        ctx.stroke();
        ctx.restore();
      });
      // Diagonals
      ctx.save();
      ctx.strokeStyle = hexToRgba(color, 0.55);
      ctx.beginPath();
      ctx.moveTo(rx, ry + rh);
      ctx.lineTo(rx + rw, ry);
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx + rw, ry + rh);
      ctx.stroke();
      ctx.restore();
    } else if (t === 'long_pos' || t === 'short_pos') {
      const isLong = t === 'long_pos';
      const entryPx = d.p1;
      const targetPx = d.targetPrice ?? d.p2;
      const defaultRisk = Math.max(Math.abs(targetPx - entryPx) * 0.5, Math.abs(entryPx) * 0.005);
      const stopPx = d.stopPrice ?? (isLong ? entryPx - defaultRisk : entryPx + defaultRisk);
      const yEntry = geom.yToPx(entryPx);
      const yTarget = geom.yToPx(targetPx);
      const yStop = geom.yToPx(stopPx);
      const leftX = Math.min(p1.x, p2.x);
      const width = Math.max(40, Math.abs(p2.x - p1.x));

      // Profit zone
      ctx.fillStyle = 'rgba(46,196,182,0.18)';
      ctx.fillRect(leftX, Math.min(yEntry, yTarget), width, Math.abs(yTarget - yEntry));
      ctx.strokeStyle = '#2EC4B6';
      ctx.strokeRect(leftX, Math.min(yEntry, yTarget), width, Math.abs(yTarget - yEntry));
      // Loss zone
      ctx.fillStyle = 'rgba(224,90,90,0.18)';
      ctx.fillRect(leftX, Math.min(yEntry, yStop), width, Math.abs(yStop - yEntry));
      ctx.strokeStyle = '#E05A5A';
      ctx.strokeRect(leftX, Math.min(yEntry, yStop), width, Math.abs(yStop - yEntry));

      const risk = Math.abs(entryPx - stopPx);
      const reward = Math.abs(targetPx - entryPx);
      const rr = risk > 1e-9 ? reward / risk : 0;
      const tgtPct = ((targetPx - entryPx) / (entryPx || 1)) * 100;
      const stpPct = ((stopPx - entryPx) / (entryPx || 1)) * 100;

      drawTextPill(
        ctx,
        `${isLong ? 'LONG' : 'SHORT'} · R:R ${rr.toFixed(2)}`,
        leftX + width * 0.5,
        yEntry,
        '#090D16',
        '#E6EAF0',
        canvasFont(700, 11, 'mono'),
        'center'
      );
      drawTextPill(
        ctx,
        `TP ${fmtPx(targetPx, symbol, overrideDec)} (${tgtPct >= 0 ? '+' : ''}${tgtPct.toFixed(2)}%)`,
        leftX + 4,
        yTarget + (yTarget < yEntry ? -8 : 8),
        'rgba(46,196,182,0.9)',
        '#090D16',
        canvasFont(600, 11, 'mono')
      );
      drawTextPill(
        ctx,
        `SL ${fmtPx(stopPx, symbol, overrideDec)} (${stpPct >= 0 ? '+' : ''}${stpPct.toFixed(2)}%)`,
        leftX + 4,
        yStop + (yStop > yEntry ? 8 : -8),
        'rgba(224,90,90,0.9)',
        '#090D16',
        canvasFont(600, 11, 'mono')
      );
    } else if (t === 'position_forecast') {
      const isUp = d.p2 >= d.p1;
      const fc = isUp ? '#2EC4B6' : '#E05A5A';
      const pct = d.p1 !== 0 ? ((d.p2 - d.p1) / Math.abs(d.p1)) * 100 : 0;
      const barDiff = Math.abs(resolvedI2 - resolvedI1);
      ctx.fillStyle = hexToRgba(fc, 0.12);
      ctx.strokeStyle = fc;
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
      ctx.restore();
      drawTextPill(
        ctx,
        `FORECAST ${fmtPx(d.p2, symbol, overrideDec)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%) · ${barDiff}b`,
        (p1.x + p2.x) * 0.5,
        isUp ? Math.min(p1.y, p2.y) - 10 : Math.max(p1.y, p2.y) + 10,
        fc,
        '#090D16',
        canvasFont(700, 11, 'mono'),
        'center'
      );
    } else if (t === 'anchored_vwap') {
      const pts = computeAnchoredVwap(bars, resolvedI1);
      const xOf = (idx: number) => (geom.idxToX ? geom.idxToX(idx) : (idx - geom.startIdx) * geom.stepX + geom.stepX * 0.5);
      // Anchor vertical marker
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = hexToRgba(color, 0.45);
      ctx.beginPath();
      ctx.moveTo(p1.x, 0);
      ctx.lineTo(p1.x, mainH);
      ctx.stroke();
      ctx.restore();
      if (pts.length >= 2) {
        ctx.beginPath();
        ctx.moveTo(xOf(pts[0].idx), geom.yToPx(pts[0].vwap));
        for (let i = 1; i < pts.length; i++) {
          ctx.lineTo(xOf(pts[i].idx), geom.yToPx(pts[i].vwap));
        }
        ctx.stroke();
        const last = pts[pts.length - 1];
        drawTextPill(
          ctx,
          `AVWAP ${fmtPx(last.vwap, symbol, overrideDec)}`,
          Math.min(plotW - 4, xOf(last.idx) - 4),
          geom.yToPx(last.vwap) - 10,
          'rgba(14,15,24,0.92)',
          color,
          canvasFont(700, 11, 'mono'),
          'right'
        );
      } else {
        drawTextPill(ctx, 'AVWAP (no vol)', p1.x + 6, p1.y - 10, 'rgba(14,15,24,0.92)', '#FBBF24', canvasFont(600, 11, 'mono'));
      }
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(p1.x, p1.y, 4, 0, Math.PI * 2);
      ctx.fill();
    } else if (t === 'fixed_range_vp' || t === 'anchored_vp') {
      const endIdx = t === 'anchored_vp' ? Math.max(resolvedI1, bars.length - 1) : resolvedI2;
      const vp = computeDrawingVolumeProfile(bars, resolvedI1, endIdx, d.vpRows ?? 24, d.vpValueAreaPct ?? 0.7);
      const xOf = (idx: number) => (geom.idxToX ? geom.idxToX(idx) : (idx - geom.startIdx) * geom.stepX + geom.stepX * 0.5);
      if (vp) {
        const minX = Math.min(xOf(vp.startBar), xOf(vp.endBar));
        const maxX = Math.max(xOf(vp.startBar), xOf(vp.endBar), minX + 60);
        const spanW = Math.min(Math.max(48, (maxX - minX) * 0.68), 180);
        // Range boundary lines
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = hexToRgba(color, 0.4);
        ctx.beginPath();
        ctx.moveTo(xOf(vp.startBar), 0);
        ctx.lineTo(xOf(vp.startBar), mainH);
        if (t === 'fixed_range_vp') {
          ctx.moveTo(xOf(vp.endBar), 0);
          ctx.lineTo(xOf(vp.endBar), mainH);
        }
        ctx.stroke();
        ctx.restore();

        const maxBinVol = Math.max(1e-9, ...vp.profile.bins.map((b) => b.totalVolume));
        for (const bin of vp.profile.bins) {
          const yTop = geom.yToPx(bin.high);
          const yBot = geom.yToPx(bin.low);
          const barH = Math.max(1.5, Math.abs(yBot - yTop) - 1);
          const bw = (bin.totalVolume / maxBinVol) * spanW;
          const isVa = bin.mid >= vp.profile.val && bin.mid <= vp.profile.vah;
          const isPoc = Math.abs(bin.mid - vp.profile.poc) < (bin.high - bin.low) * 0.51;
          ctx.fillStyle = isPoc
            ? 'rgba(245,158,11,0.72)'
            : isVa
              ? hexToRgba(color, 0.42)
              : hexToRgba(color, 0.18);
          ctx.fillRect(minX, Math.min(yTop, yBot), bw, barH);
        }
        // POC / VAH / VAL lines
        const pocY = geom.yToPx(vp.profile.poc);
        ctx.save();
        ctx.strokeStyle = '#F59E0B';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(minX, pocY);
        ctx.lineTo(maxX, pocY);
        ctx.stroke();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = hexToRgba(color, 0.65);
        const vahY = geom.yToPx(vp.profile.vah);
        const valY = geom.yToPx(vp.profile.val);
        ctx.beginPath();
        ctx.moveTo(minX, vahY);
        ctx.lineTo(maxX, vahY);
        ctx.moveTo(minX, valY);
        ctx.lineTo(maxX, valY);
        ctx.stroke();
        ctx.restore();
        drawTextPill(
          ctx,
          `${t === 'anchored_vp' ? 'AVP' : 'FRVP'} POC ${fmtPx(vp.profile.poc, symbol, overrideDec)}`,
          minX + 4,
          pocY - 9,
          'rgba(13,14,22,0.92)',
          '#F59E0B',
          canvasFont(700, 11, 'mono')
        );
      } else {
        drawTextPill(ctx, `${t === 'anchored_vp' ? 'AVP' : 'FRVP'} (no vol)`, p1.x + 6, p1.y - 10, 'rgba(13,14,22,0.92)', '#FBBF24', canvasFont(600, 11, 'mono'));
      }
    } else if (t === 'sector') {
      const p3 = extra[0] || { x: p2.x, y: p2.y - 40 };
      const rad = Math.max(8, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      const a1 = Math.atan2(p2.y - p1.y, p2.x - p1.x);
      const a2 = Math.atan2(p3.y - p1.y, p3.x - p1.x);
      let diff = a2 - a1;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      ctx.fillStyle = hexToRgba(fillColor, Math.max(0.1, fillOpacity));
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.arc(p1.x, p1.y, rad, a1, a1 + diff, diff < 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      const deg = Math.abs((diff * 180) / Math.PI);
      const midA = a1 + diff * 0.5;
      drawTextPill(
        ctx,
        `${deg.toFixed(1)}°`,
        p1.x + Math.cos(midA) * (rad * 0.65),
        p1.y + Math.sin(midA) * (rad * 0.65),
        'rgba(13,14,22,0.9)',
        color,
        canvasFont(700, 11, 'mono'),
        'center'
      );
    } else if (t === 'bar_pattern') {
      // Source selection box A -> B
      const bx = Math.min(p1.x, p2.x);
      const by = Math.min(p1.y, p2.y);
      const bw = Math.max(6, Math.abs(p2.x - p1.x));
      const bh = Math.max(6, Math.abs(p2.y - p1.y));
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = hexToRgba(color, 0.7);
      ctx.fillStyle = hexToRgba(fillColor, 0.08);
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeRect(bx, by, bw, bh);
      ctx.restore();
      const cAnchor = d.points?.[0];
      if (cAnchor && d.patternBars && d.patternBars.length > 0) {
        const proj = projectPatternBars(d.patternBars, cAnchor.i, cAnchor.p);
        const xOf = (idx: number) => (geom.idxToX ? geom.idxToX(idx) : (idx - geom.startIdx) * geom.stepX + geom.stepX * 0.5);
        const candleW = Math.max(2, geom.stepX * 0.62);
        ctx.save();
        ctx.globalAlpha = 0.72;
        for (const pb of proj) {
          const cx = xOf(pb.idx);
          const yO = geom.yToPx(pb.o);
          const yH = geom.yToPx(pb.h);
          const yL = geom.yToPx(pb.l);
          const yC = geom.yToPx(pb.c);
          const up = pb.c >= pb.o;
          ctx.strokeStyle = up ? '#2EC4B6' : '#E05A5A';
          ctx.fillStyle = up ? 'rgba(46,196,182,0.45)' : 'rgba(224,90,90,0.45)';
          ctx.beginPath();
          ctx.moveTo(cx, yH);
          ctx.lineTo(cx, yL);
          ctx.stroke();
          const bodyTop = Math.min(yO, yC);
          const bodyH = Math.max(1.5, Math.abs(yC - yO));
          ctx.fillRect(cx - candleW * 0.5, bodyTop, candleW, bodyH);
          ctx.strokeRect(cx - candleW * 0.5, bodyTop, candleW, bodyH);
        }
        ctx.restore();
        const cPt = extra[0] || p2;
        drawTextPill(ctx, `CLONED PATTERN (${proj.length}b)`, cPt.x, cPt.y - 12, 'rgba(13,14,22,0.9)', color, canvasFont(700, 11, 'mono'));
      }
    } else if (t === 'ghost_feed') {
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = hexToRgba(color, 0.55);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
      ctx.restore();
      if (d.ghostBars && d.ghostBars.length > 0) {
        const xOf = (idx: number) => (geom.idxToX ? geom.idxToX(idx) : (idx - geom.startIdx) * geom.stepX + geom.stepX * 0.5);
        const proj = projectPatternBars(d.ghostBars, resolvedI1, d.p1);
        const candleW = Math.max(2, geom.stepX * 0.58);
        ctx.save();
        ctx.setLineDash([2, 2]);
        for (const gb of proj) {
          const cx = xOf(gb.idx);
          const yO = geom.yToPx(gb.o);
          const yH = geom.yToPx(gb.h);
          const yL = geom.yToPx(gb.l);
          const yC = geom.yToPx(gb.c);
          const up = gb.c >= gb.o;
          ctx.strokeStyle = up ? 'rgba(167,139,250,0.85)' : 'rgba(244,114,182,0.85)';
          ctx.fillStyle = up ? 'rgba(167,139,250,0.22)' : 'rgba(244,114,182,0.22)';
          ctx.beginPath();
          ctx.moveTo(cx, yH);
          ctx.lineTo(cx, yL);
          ctx.stroke();
          const bodyTop = Math.min(yO, yC);
          const bodyH = Math.max(1.5, Math.abs(yC - yO));
          ctx.fillRect(cx - candleW * 0.5, bodyTop, candleW, bodyH);
          ctx.strokeRect(cx - candleW * 0.5, bodyTop, candleW, bodyH);
        }
        ctx.restore();
        drawTextPill(ctx, `PROJECTED · GHOST (${proj.length}b)`, p1.x, Math.min(p1.y, p2.y) - 12, 'rgba(13,14,22,0.92)', '#A78BFA', canvasFont(700, 11, 'mono'));
      }
    } else if (
      t === 'xabcd_pattern' ||
      t === 'cypher_pattern' ||
      t === 'abcd_pattern' ||
      t === 'three_drives_pattern' ||
      t === 'head_shoulders' ||
      t === 'elliott_impulse' ||
      t === 'elliott_correction' ||
      t === 'elliott_triangle' ||
      t === 'elliott_double_combo' ||
      t === 'elliott_triple_combo'
    ) {
      const labels = TOOL_META_MAP[t]?.vertexLabels || [];
      const pricePts = [d.p1, d.p2, ...(d.points || []).map((pt) => pt.p)];
      // Wing shading for harmonic patterns
      if ((t === 'xabcd_pattern' || t === 'cypher_pattern') && all.length >= 3) {
        ctx.fillStyle = hexToRgba(fillColor, Math.max(0.1, fillOpacity));
        ctx.beginPath();
        ctx.moveTo(all[0].x, all[0].y);
        ctx.lineTo(all[1].x, all[1].y);
        ctx.lineTo(all[2].x, all[2].y);
        ctx.closePath();
        ctx.fill();
        if (all.length >= 5) {
          ctx.beginPath();
          ctx.moveTo(all[2].x, all[2].y);
          ctx.lineTo(all[3].x, all[3].y);
          ctx.lineTo(all[4].x, all[4].y);
          ctx.closePath();
          ctx.fill();
        }
      }
      // Head & Shoulders neckline
      if (t === 'head_shoulders' && all.length >= 5) {
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = hexToRgba(color, 0.8);
        ctx.beginPath();
        ctx.moveTo(all[2].x, all[2].y);
        ctx.lineTo(all[4].x, all[4].y);
        ctx.stroke();
        ctx.restore();
      }
      // Connecting legs
      if (all.length >= 2) {
        ctx.beginPath();
        ctx.moveTo(all[0].x, all[0].y);
        for (let i = 1; i < all.length; i++) ctx.lineTo(all[i].x, all[i].y);
        ctx.stroke();
      }
      // Live ratio dashed diagonals for harmonics, Three Drives, & Combos
      if ((t === 'xabcd_pattern' || t === 'cypher_pattern') && all.length >= 3) {
        const xa = Math.abs(pricePts[1] - pricePts[0]);
        const ab = Math.abs(pricePts[2] - pricePts[1]);
        if (xa > 1e-9) {
          drawTextPill(ctx, `${(ab / xa).toFixed(3)}`, (all[0].x + all[2].x) * 0.5, (all[0].y + all[2].y) * 0.5, 'rgba(10,11,18,0.86)', color, canvasFont(600, 11, 'mono'), 'center');
        }
        if (all.length >= 5) {
          const bc = Math.abs(pricePts[3] - pricePts[2]);
          const cd = Math.abs(pricePts[4] - pricePts[3]);
          if (bc > 1e-9) {
            drawTextPill(ctx, `${(cd / bc).toFixed(3)}`, (all[2].x + all[4].x) * 0.5, (all[2].y + all[4].y) * 0.5, 'rgba(10,11,18,0.86)', color, canvasFont(600, 11, 'mono'), 'center');
          }
        }
      } else if (t === 'abcd_pattern' && all.length >= 4) {
        const ab = Math.abs(pricePts[1] - pricePts[0]);
        const bc = Math.abs(pricePts[2] - pricePts[1]);
        const cd = Math.abs(pricePts[3] - pricePts[2]);
        if (ab > 1e-9) {
          drawTextPill(ctx, `BC/AB ${(bc / ab).toFixed(3)}`, (all[0].x + all[2].x) * 0.5, (all[0].y + all[2].y) * 0.5, 'rgba(10,11,18,0.86)', color, canvasFont(600, 11, 'mono'), 'center');
          drawTextPill(ctx, `CD/AB ${(cd / ab).toFixed(3)}`, (all[1].x + all[3].x) * 0.5, (all[1].y + all[3].y) * 0.5, 'rgba(10,11,18,0.86)', color, canvasFont(600, 11, 'mono'), 'center');
        }
      } else if (t === 'three_drives_pattern' && all.length >= 4) {
        const checks = evaluateThreeDrivesRatios(pricePts);
        checks.forEach((chk, idx) => {
          if (idx + 2 < all.length) {
            const pA = all[idx];
            const pB = all[idx + 2];
            drawTextPill(
              ctx,
              `${chk.label} ${chk.value.toFixed(3)}`,
              (pA.x + pB.x) * 0.5,
              (pA.y + pB.y) * 0.5,
              'rgba(10,11,18,0.88)',
              chk.valid ? '#2EC4B6' : '#FBBF24',
              canvasFont(600, 11, 'mono'),
              'center'
            );
          }
        });
      } else if ((t === 'elliott_double_combo' || t === 'elliott_triple_combo') && all.length >= 4) {
        const ratios = evaluateComboRatios(pricePts);
        ratios.forEach((r, idx) => {
          const a = all[idx];
          const b = all[Math.min(all.length - 1, idx + 2)];
          if (a && b) {
            drawTextPill(
              ctx,
              `${r.label} ${r.value.toFixed(2)}`,
              (a.x + b.x) * 0.5,
              (a.y + b.y) * 0.5,
              'rgba(10,11,18,0.88)',
              color,
              canvasFont(600, 11, 'mono'),
              'center'
            );
          }
        });
      }
      // Vertex dots & labels
      all.forEach((pt, idx) => {
        const lbl = labels[idx];
        ctx.save();
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 2.8, 0, Math.PI * 2);
        ctx.fill();
        if (lbl) {
          const prevY = idx > 0 ? all[idx - 1].y : pt.y + 10;
          const above = pt.y <= prevY;
          drawTextPill(ctx, lbl, pt.x, pt.y + (above ? -11 : 11), 'rgba(10,11,18,0.9)', '#E6EAF2', canvasFont(700, 11, 'mono'), 'center');
        }
        ctx.restore();
      });
    }

    // Selected object anchor handles
    if (isSelected && d.id !== tempDraw?.id) {
      ctx.setLineDash([]);
      const handles = getEditableHandles(d, bars, geom);
      for (const h of handles) {
        ctx.fillStyle = d.locked ? '#94A3B8' : h.kind === 'stop' ? '#E05A5A' : h.kind === 'target' ? '#2EC4B6' : '#090D16';
        ctx.strokeStyle = d.locked ? '#64748B' : h.kind === 'stop' ? '#FCA5A5' : h.kind === 'target' ? '#99F6E4' : '#F59E0B';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(h.x, h.y, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      if (d.usesInterpolatedTime) {
        drawTextPill(ctx, 'EXTRAPOLATED TIME', p1.x, Math.max(12, p1.y - 16), 'rgba(226,168,86,0.9)', '#090D16', canvasFont(600, 11, 'mono'));
      }
    }

    ctx.restore();
  }
}
