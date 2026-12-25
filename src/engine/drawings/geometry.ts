/**
 * MEVO Charts — Drawing Geometry, Magnet Snapping & Hit-Testing Engine
 *
 * Uses one consistent coordinate transformation between market time/price
 * and screen pixels. Never snaps to invented values without flagging `interpolated`.
 */

import type {
  Bar,
  ChartGeometry,
  DrawingAnchor,
  DrawingObject,
  MagnetMode,
  SnapTarget,
} from '../../types/mevo';
import {
  computeDrawingVolumeProfile,
  computeFibSpiralPoints,
  normalizeTableData,
  projectPatternBars,
} from './compute';
import { estimateBarStepMs, resolveDrawingIndicesForBars } from '../sync';

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface SnapResult {
  barIdx: number;
  price: number;
  ts: number | undefined;
  snapped: boolean;
  snapKind: string | null;
  interpolated: boolean;
}

export interface HandleHit {
  drawingId: number;
  handleIndex: number; // 0 = anchor1, 1 = anchor2, 2+ = extra points, -1 = stopPrice, -2 = targetPrice
}

function isPointsOnlyTool(tool: DrawingObject['tool']): boolean {
  return tool === 'brush' || tool === 'highlighter' || tool === 'polyline' || tool === 'path' || tool === 'polygon';
}

export function getDrawingAnchors(d: DrawingObject): DrawingAnchor[] {
  const base: DrawingAnchor[] = [
    { i: d.i1, p: d.p1, t: d.t1 },
    { i: d.i2, p: d.p2, t: d.t2 },
  ];
  if (d.points && d.points.length > 0) {
    if (isPointsOnlyTool(d.tool)) {
      return d.points.slice();
    }
    return [...base, ...d.points];
  }
  return base;
}

export function resolveAnchorScreenPoint(
  anchor: { i: number; p: number; t?: number },
  bars: Bar[],
  geom: ChartGeometry
): ScreenPoint {
  let barIdx = anchor.i;
  if (typeof anchor.t === 'number' && Number.isFinite(anchor.t) && bars.length > 0) {
    if (geom.timeToX) {
      return { x: geom.timeToX(anchor.t), y: geom.yToPx(anchor.p) };
    }
    const lastBar = bars[bars.length - 1];
    const stepMs = geom.barStepMs || estimateBarStepMs(bars) || 3_600_000;
    if (anchor.t > lastBar.t && stepMs > 0) {
      barIdx = bars.length - 1 + (anchor.t - lastBar.t) / stepMs;
    } else {
      const dummy: DrawingObject = { id: 0, tool: 'trend', i1: anchor.i, p1: anchor.p, i2: anchor.i, p2: anchor.p, t1: anchor.t, t2: anchor.t };
      barIdx = resolveDrawingIndicesForBars(dummy, bars).i1;
    }
  }
  const x = geom.idxToX ? geom.idxToX(barIdx) : (barIdx - geom.startIdx) * geom.stepX + geom.stepX * 0.5;
  return { x, y: geom.yToPx(anchor.p) };
}

export function resolveDrawingScreenPoints(
  d: DrawingObject,
  bars: Bar[],
  geom: ChartGeometry
): { p1: ScreenPoint; p2: ScreenPoint; extra: ScreenPoint[]; all: ScreenPoint[]; resolvedI1: number; resolvedI2: number } {
  const resolved = resolveDrawingIndicesForBars(d, bars);
  const stepMs = geom.barStepMs || estimateBarStepMs(bars) || 3_600_000;
  const lastBar = bars[bars.length - 1];

  const resolveTimeOrIdx = (t: number | undefined, fallbackIdx: number): number => {
    if (typeof t === 'number' && Number.isFinite(t) && lastBar && t > lastBar.t && stepMs > 0) {
      return bars.length - 1 + (t - lastBar.t) / stepMs;
    }
    if (typeof t === 'number' && Number.isFinite(t) && bars.length > 0 && t < bars[0].t && stepMs > 0) {
      return (t - bars[0].t) / stepMs;
    }
    return fallbackIdx;
  };

  const f1 = resolveTimeOrIdx(d.t1, resolved.i1);
  const f2 = resolveTimeOrIdx(d.t2, resolved.i2);
  const xOf = (fIdx: number) =>
    geom.idxToX ? geom.idxToX(fIdx) : (fIdx - geom.startIdx) * geom.stepX + geom.stepX * 0.5;

  const p1: ScreenPoint = { x: xOf(f1), y: geom.yToPx(d.p1) };
  const p2: ScreenPoint = { x: xOf(f2), y: geom.yToPx(d.p2) };

  const extra = (d.points || []).map((pt) => resolveAnchorScreenPoint(pt, bars, geom));
  const all = isPointsOnlyTool(d.tool)
    ? extra.length > 0
      ? extra
      : [p1, p2]
    : [p1, p2, ...extra];

  return { p1, p2, extra, all, resolvedI1: resolved.i1, resolvedI2: resolved.i2 };
}

export function pxToBarCoord(
  x: number,
  y: number,
  bars: Bar[],
  geom: ChartGeometry
): { barIdx: number; price: number; ts: number | undefined; interpolated: boolean } {
  const price = geom.pxToY(y);
  if (geom.xToTime) {
    const info = geom.xToTime(x);
    return { barIdx: info.barIdx, price, ts: info.ts, interpolated: info.interpolated };
  }
  const rawIdx = geom.startIdx + Math.floor(x / (geom.stepX || 1));
  const stepMs = geom.barStepMs || estimateBarStepMs(bars) || 3_600_000;
  if (!bars.length) {
    return { barIdx: Math.max(0, rawIdx), price, ts: undefined, interpolated: true };
  }
  if (rawIdx >= bars.length) {
    const extra = rawIdx - (bars.length - 1);
    return {
      barIdx: rawIdx,
      price,
      ts: bars[bars.length - 1].t + extra * stepMs,
      interpolated: true,
    };
  }
  if (rawIdx < 0) {
    return {
      barIdx: rawIdx,
      price,
      ts: bars[0].t + rawIdx * stepMs,
      interpolated: true,
    };
  }
  return { barIdx: rawIdx, price, ts: bars[rawIdx].t, interpolated: false };
}

/**
 * Magnet snapping against actual loaded bar OHLC prices & existing drawing anchors.
 * Never fabricates price targets.
 */
export function snapPointToMarket(
  x: number,
  y: number,
  bars: Bar[],
  geom: ChartGeometry,
  magnetMode: MagnetMode,
  snapTargets: SnapTarget[],
  existingDrawings: DrawingObject[],
  ignoreDrawingId?: number
): SnapResult {
  const raw = pxToBarCoord(x, y, bars, geom);
  if (magnetMode === 'off' || !snapTargets.length) {
    return {
      barIdx: raw.barIdx,
      price: raw.price,
      ts: raw.ts,
      snapped: false,
      snapKind: null,
      interpolated: raw.interpolated,
    };
  }

  const maxDistPx = magnetMode === 'strong' ? 1e9 : 22;
  let bestDist = maxDistPx;
  let bestPrice = raw.price;
  let bestIdx = raw.barIdx;
  let bestTs = raw.ts;
  let bestKind: string | null = null;
  let bestInterp = raw.interpolated;

  // Snap to candle data only when within actual bar range
  if (raw.barIdx >= 0 && raw.barIdx < bars.length) {
    const bar = bars[raw.barIdx];
    const candidates: Array<{ label: string; p: number }> = [];
    if (snapTargets.includes('ohlc')) {
      candidates.push(
        { label: 'O', p: bar.o },
        { label: 'H', p: bar.h },
        { label: 'L', p: bar.l },
        { label: 'C', p: bar.c }
      );
    } else {
      if (snapTargets.includes('hl')) {
        candidates.push({ label: 'H', p: bar.h }, { label: 'L', p: bar.l });
      }
      if (snapTargets.includes('oc')) {
        candidates.push({ label: 'O', p: bar.o }, { label: 'C', p: bar.c });
      }
    }
    if (snapTargets.includes('nearest') && candidates.length === 0) {
      candidates.push(
        { label: 'O', p: bar.o },
        { label: 'H', p: bar.h },
        { label: 'L', p: bar.l },
        { label: 'C', p: bar.c }
      );
    }

    for (const c of candidates) {
      const py = geom.yToPx(c.p);
      const dist = Math.abs(py - y);
      if (dist < bestDist) {
        bestDist = dist;
        bestPrice = c.p;
        bestIdx = raw.barIdx;
        bestTs = bar.t;
        bestKind = c.label;
        bestInterp = false;
      }
    }
  }

  // Snap to existing drawing anchors (always pixel-distance bounded to avoid unwanted jumps)
  if (snapTargets.includes('anchors') && existingDrawings.length > 0) {
    const anchorThreshold = magnetMode === 'strong' ? 28 : 16;
    for (const d of existingDrawings) {
      if (d.visible === false || d.id === ignoreDrawingId) continue;
      if (d.tool === 'brush' || d.tool === 'highlighter') continue;
      const pts = resolveDrawingScreenPoints(d, bars, geom);
      const anchors = [
        { pt: pts.p1, p: d.p1, i: pts.resolvedI1, t: d.t1 },
        { pt: pts.p2, p: d.p2, i: pts.resolvedI2, t: d.t2 },
      ];
      for (const a of anchors) {
        const dist = Math.hypot(a.pt.x - x, a.pt.y - y);
        if (dist <= anchorThreshold && dist < bestDist) {
          bestDist = dist;
          bestPrice = a.p;
          bestIdx = a.i;
          bestTs = a.t;
          bestKind = 'Anchor';
          bestInterp = Boolean(d.usesInterpolatedTime);
        }
      }
    }
  }

  return {
    barIdx: bestIdx,
    price: bestPrice,
    ts: bestTs,
    snapped: bestKind != null,
    snapKind: bestKind,
    interpolated: bestInterp,
  };
}

/**
 * OLS Linear Regression helper for Regression Trend Channel.
 */
export function computeRegressionChannel(
  bars: Bar[],
  i1: number,
  i2: number
): { startIdx: number; endIdx: number; slope: number; intercept: number; stdDev: number; r2: number } | null {
  if (!bars.length) return null;
  const s = Math.max(0, Math.min(bars.length - 1, Math.min(i1, i2)));
  const e = Math.max(0, Math.min(bars.length - 1, Math.max(i1, i2)));
  const n = e - s + 1;
  if (n < 2) return null;

  let sumX = 0;
  let sumY = 0;
  let sumXX = 0;
  let sumXY = 0;
  for (let k = 0; k < n; k++) {
    const y = bars[s + k].c;
    sumX += k;
    sumY += y;
    sumXX += k * k;
    sumXY += k * y;
  }
  const denom = n * sumXX - sumX * sumX;
  const slope = denom === 0 ? 0 : (n * sumXY - sumX * sumY) / denom;
  const meanY = sumY / n;
  const intercept = meanY - slope * (sumX / n);

  let ssRes = 0;
  let ssTot = 0;
  for (let k = 0; k < n; k++) {
    const y = bars[s + k].c;
    const fit = intercept + slope * k;
    const err = y - fit;
    ssRes += err * err;
    const dy = y - meanY;
    ssTot += dy * dy;
  }
  const stdDev = Math.sqrt(ssRes / n);
  const r2 = ssTot > 0 ? Math.max(0, Math.min(1, 1 - ssRes / ssTot)) : 0;
  return { startIdx: s, endIdx: e, slope, intercept, stdDev, r2 };
}

/**
 * Computes real Anchored VWAP from `startIdx` forward using actual loaded OHLCV bars.
 * Returns empty array if bars lack volume or startIdx is out of range.
 */
export function computeAnchoredVwap(
  bars: Bar[],
  startIdx: number
): Array<{ idx: number; vwap: number }> {
  if (!bars.length) return [];
  const s = Math.max(0, Math.min(bars.length - 1, Math.round(startIdx)));
  const out: Array<{ idx: number; vwap: number }> = [];
  let cumPV = 0;
  let cumV = 0;
  for (let i = s; i < bars.length; i++) {
    const b = bars[i];
    const v = Number.isFinite(b.v) && b.v > 0 ? b.v : 0;
    const tp = (b.h + b.l + b.c) / 3;
    cumPV += tp * v;
    cumV += v;
    if (cumV > 0) {
      out.push({ idx: i, vwap: cumPV / cumV });
    }
  }
  return out;
}

/**
 * Returns visible editable handle coordinates for a selected drawing object.
 */
export function getEditableHandles(
  d: DrawingObject,
  bars: Bar[],
  geom: ChartGeometry
): Array<{ index: number; x: number; y: number; kind: 'anchor' | 'stop' | 'target' }> {
  const { p1, p2, extra } = resolveDrawingScreenPoints(d, bars, geom);
  if (d.tool === 'hline' || d.tool === 'ext_hline') {
    return [{ index: 0, x: Math.max(40, Math.min(geom.plotW - 40, p1.x)), y: p1.y, kind: 'anchor' }];
  }
  if (d.tool === 'vline' || d.tool === 'ext_vline') {
    return [{ index: 0, x: p1.x, y: Math.max(30, Math.min(geom.mainH - 30, p1.y)), kind: 'anchor' }];
  }
  if (
    d.tool === 'hray' ||
    d.tool === 'vray' ||
    d.tool === 'crossline' ||
    d.tool === 'anchored_vwap' ||
    d.tool === 'anchored_vp' ||
    d.tool === 'table' ||
    d.tool === 'signpost' ||
    d.tool === 'flag_mark' ||
    d.tool === 'text' ||
    d.tool === 'anchored_text' ||
    d.tool === 'price_label' ||
    d.tool === 'note' ||
    d.tool === 'price_note' ||
    d.tool === 'pin' ||
    d.tool === 'comment' ||
    d.tool === 'arrow_marker' ||
    d.tool === 'arrow_mark_up' ||
    d.tool === 'arrow_mark_down'
  ) {
    return [{ index: 0, x: p1.x, y: p1.y, kind: 'anchor' }];
  }
  if (d.tool === 'brush' || d.tool === 'highlighter') {
    return [];
  }
  if (d.tool === 'polyline' || d.tool === 'path' || d.tool === 'polygon') {
    return (d.points || []).map((pt, i) => {
      const sp = resolveAnchorScreenPoint(pt, bars, geom);
      return { index: i, x: sp.x, y: sp.y, kind: 'anchor' as const };
    });
  }

  const handles: Array<{ index: number; x: number; y: number; kind: 'anchor' | 'stop' | 'target' }> = [
    { index: 0, x: p1.x, y: p1.y, kind: 'anchor' },
    { index: 1, x: p2.x, y: p2.y, kind: 'anchor' },
  ];

  extra.forEach((pt, idx) => {
    handles.push({ index: 2 + idx, x: pt.x, y: pt.y, kind: 'anchor' });
  });

  if (d.tool === 'long_pos' || d.tool === 'short_pos') {
    const midX = (p1.x + p2.x) * 0.5;
    const stopPx = d.stopPrice ?? (d.tool === 'long_pos' ? d.p1 - Math.abs(d.p2 - d.p1) * 0.5 : d.p1 + Math.abs(d.p2 - d.p1) * 0.5);
    const targetPx = d.targetPrice ?? d.p2;
    handles.push({ index: -1, x: midX, y: geom.yToPx(stopPx), kind: 'stop' });
    handles.push({ index: -2, x: midX, y: geom.yToPx(targetPx), kind: 'target' });
  }

  return handles;
}

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function distToRay(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, ((px - x1) * dx + (py - y1) * dy) / lenSq);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function distToInfiniteLine(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return Math.hypot(px - x1, py - y1);
  return Math.abs(dy * px - dx * py + x2 * y1 - y2 * x1) / len;
}

function pointInPolygon(px: number, py: number, pts: ScreenPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x, yi = pts[i].y;
    const xj = pts[j].x, yj = pts[j].y;
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function hitTestHandle(
  x: number,
  y: number,
  selectedDrawings: DrawingObject[],
  bars: Bar[],
  geom: ChartGeometry,
  radiusPx = 8
): HandleHit | null {
  for (let k = selectedDrawings.length - 1; k >= 0; k--) {
    const d = selectedDrawings[k];
    if (d.visible === false || d.locked) continue;
    const handles = getEditableHandles(d, bars, geom);
    for (const h of handles) {
      if (Math.hypot(x - h.x, y - h.y) <= radiusPx) {
        return { drawingId: d.id, handleIndex: h.index };
      }
    }
  }
  return null;
}

export function hitTestDrawing(
  x: number,
  y: number,
  d: DrawingObject,
  bars: Bar[],
  geom: ChartGeometry,
  tolPx = 7
): boolean {
  if (d.visible === false) return false;
  const { p1, p2, extra, all, resolvedI1, resolvedI2 } = resolveDrawingScreenPoints(d, bars, geom);
  const t = d.tool;

  if (t === 'hline' || t === 'ext_hline') {
    return Math.abs(y - p1.y) <= tolPx && x >= 0 && x <= geom.plotW;
  }
  if (t === 'hray') {
    return Math.abs(y - p1.y) <= tolPx && x >= p1.x - tolPx && x <= geom.plotW;
  }
  if (t === 'vline' || t === 'ext_vline') {
    return Math.abs(x - p1.x) <= tolPx && y >= 0 && y <= geom.mainH + (t === 'ext_vline' ? geom.subH : 0);
  }
  if (t === 'vray') {
    return Math.abs(x - p1.x) <= tolPx && y >= 0 && y <= p1.y + tolPx;
  }
  if (t === 'crossline') {
    return (Math.abs(y - p1.y) <= tolPx && x >= 0 && x <= geom.plotW) || (Math.abs(x - p1.x) <= tolPx && y >= 0 && y <= geom.mainH);
  }
  if (t === 'trend' || t === 'arrow' || t === 'info_line' || t === 'trend_angle') {
    return distToSegment(x, y, p1.x, p1.y, p2.x, p2.y) <= tolPx;
  }
  if (t === 'ray') {
    return distToRay(x, y, p1.x, p1.y, p2.x, p2.y) <= tolPx;
  }
  if (t === 'ext_trend') {
    return distToInfiniteLine(x, y, p1.x, p1.y, p2.x, p2.y) <= tolPx;
  }
  if (t === 'rect' || t === 'measure' || t === 'gann_box' || t === 'position_forecast' || t === 'image') {
    const minX = Math.min(p1.x, p2.x) - tolPx;
    const maxX = Math.max(p1.x, p2.x) + tolPx;
    const minY = Math.min(p1.y, p2.y) - tolPx;
    const maxY = Math.max(p1.y, p2.y) + tolPx;
    return x >= minX && x <= maxX && y >= minY && y <= maxY;
  }
  if (t === 'long_pos' || t === 'short_pos') {
    const stopPx = d.stopPrice ?? (t === 'long_pos' ? d.p1 - Math.abs(d.p2 - d.p1) * 0.5 : d.p1 + Math.abs(d.p2 - d.p1) * 0.5);
    const targetPx = d.targetPrice ?? d.p2;
    const yEntry = p1.y;
    const yStop = geom.yToPx(stopPx);
    const yTarget = geom.yToPx(targetPx);
    const minX = Math.min(p1.x, p2.x) - tolPx;
    const maxX = Math.max(p1.x, p2.x) + tolPx;
    const minY = Math.min(yEntry, yStop, yTarget) - tolPx;
    const maxY = Math.max(yEntry, yStop, yTarget) + tolPx;
    return x >= minX && x <= maxX && y >= minY && y <= maxY;
  }
  if (t === 'circle') {
    const r = Math.max(4, Math.hypot(p2.x - p1.x, p2.y - p1.y));
    return Math.hypot(x - p1.x, y - p1.y) <= r + tolPx;
  }
  if (t === 'ellipse') {
    const cx = (p1.x + p2.x) * 0.5;
    const cy = (p1.y + p2.y) * 0.5;
    const rx = Math.max(4, Math.abs(p2.x - p1.x) * 0.5);
    const ry = Math.max(4, Math.abs(p2.y - p1.y) * 0.5);
    const norm = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
    return norm <= 1.25;
  }
  if (t === 'rotated_rect') {
    const p3 = extra[0] || p2;
    const vx = p2.x - p1.x;
    const vy = p2.y - p1.y;
    const len = Math.hypot(vx, vy) || 1;
    const nx = -vy / len;
    const ny = vx / len;
    const offset = (p3.x - p1.x) * nx + (p3.y - p1.y) * ny;
    const poly = [
      p1,
      p2,
      { x: p2.x + nx * offset, y: p2.y + ny * offset },
      { x: p1.x + nx * offset, y: p1.y + ny * offset },
    ];
    return pointInPolygon(x, y, poly) || poly.some((pt, i) => {
      const nxt = poly[(i + 1) % 4];
      return distToSegment(x, y, pt.x, pt.y, nxt.x, nxt.y) <= tolPx;
    });
  }
  if (t === 'triangle' || t === 'polygon') {
    if (all.length >= 3 && pointInPolygon(x, y, all)) return true;
    for (let i = 0; i < all.length; i++) {
      const a = all[i];
      const b = all[(i + 1) % all.length];
      if (distToSegment(x, y, a.x, a.y, b.x, b.y) <= tolPx) return true;
    }
    return false;
  }
  if (t === 'polyline' || t === 'path' || t === 'brush' || t === 'highlighter') {
    const extraTol = t === 'highlighter' ? Math.max(tolPx + 3, (d.lineWidth ?? 14) * 0.5) : tolPx + 1;
    for (let i = 1; i < all.length; i++) {
      if (distToSegment(x, y, all[i - 1].x, all[i - 1].y, all[i].x, all[i].y) <= extraTol) return true;
    }
    return false;
  }
  if (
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
    for (let i = 1; i < all.length; i++) {
      if (distToSegment(x, y, all[i - 1].x, all[i - 1].y, all[i].x, all[i].y) <= tolPx + 2) return true;
    }
    if ((t === 'xabcd_pattern' || t === 'cypher_pattern') && all.length >= 5) {
      if (pointInPolygon(x, y, [all[0], all[1], all[2]]) || pointInPolygon(x, y, [all[2], all[3], all[4]])) return true;
    }
    if (t === 'head_shoulders' && all.length >= 5) {
      if (distToSegment(x, y, all[2].x, all[2].y, all[4].x, all[4].y) <= tolPx) return true;
    }
    return false;
  }
  if (t === 'parallel_channel' || t === 'fib_channel') {
    const p3 = extra[0] || { x: p1.x, y: p1.y - 30 };
    const offY = p3.y - p1.y - ((p2.y - p1.y) / (p2.x - p1.x || 1)) * (p3.x - p1.x);
    if (distToSegment(x, y, p1.x, p1.y, p2.x, p2.y) <= tolPx) return true;
    if (distToSegment(x, y, p1.x, p1.y + offY, p2.x, p2.y + offY) <= tolPx) return true;
    const poly = [p1, p2, { x: p2.x, y: p2.y + offY }, { x: p1.x, y: p1.y + offY }];
    return pointInPolygon(x, y, poly);
  }
  if (t === 'flat_top_bottom') {
    const p3 = extra[0] || { x: p1.x, y: p1.y - 36 };
    const poly = [p1, p2, { x: p2.x, y: p3.y }, { x: p1.x, y: p3.y }];
    return (
      pointInPolygon(x, y, poly) ||
      distToSegment(x, y, p1.x, p1.y, p2.x, p2.y) <= tolPx ||
      distToSegment(x, y, p1.x, p3.y, p2.x, p3.y) <= tolPx
    );
  }
  if (t === 'disjoint_channel') {
    const p3 = extra[0] || { x: p1.x, y: p1.y - 30 };
    const dy = p3.y - p1.y;
    const poly = [p1, p2, { x: p2.x, y: p2.y + dy }, p3];
    return pointInPolygon(x, y, poly) || distToSegment(x, y, p1.x, p1.y, p2.x, p2.y) <= tolPx || distToSegment(x, y, p3.x, p3.y, p2.x, p2.y + dy) <= tolPx;
  }
  if (t === 'regression_channel') {
    const reg = computeRegressionChannel(bars, resolvedI1, resolvedI2);
    if (!reg) return distToSegment(x, y, p1.x, p1.y, p2.x, p2.y) <= tolPx;
    const xOf = (idx: number) => (geom.idxToX ? geom.idxToX(idx) : (idx - geom.startIdx) * geom.stepX + geom.stepX * 0.5);
    const sx = xOf(reg.startIdx);
    const ex = xOf(reg.endIdx);
    const yS = geom.yToPx(reg.intercept);
    const yE = geom.yToPx(reg.intercept + reg.slope * (reg.endIdx - reg.startIdx));
    const ySU = geom.yToPx(reg.intercept + reg.stdDev * 2);
    const yEU = geom.yToPx(reg.intercept + reg.slope * (reg.endIdx - reg.startIdx) + reg.stdDev * 2);
    const ySL = geom.yToPx(reg.intercept - reg.stdDev * 2);
    const yEL = geom.yToPx(reg.intercept + reg.slope * (reg.endIdx - reg.startIdx) - reg.stdDev * 2);
    return (
      distToSegment(x, y, sx, yS, ex, yE) <= tolPx ||
      distToSegment(x, y, sx, ySU, ex, yEU) <= tolPx ||
      distToSegment(x, y, sx, ySL, ex, yEL) <= tolPx
    );
  }
  if (t === 'anchored_vwap') {
    const pts = computeAnchoredVwap(bars, resolvedI1);
    if (!pts.length) return Math.hypot(x - p1.x, y - p1.y) <= tolPx + 4;
    const xOf = (idx: number) => (geom.idxToX ? geom.idxToX(idx) : (idx - geom.startIdx) * geom.stepX + geom.stepX * 0.5);
    for (let i = 1; i < pts.length; i++) {
      if (
        distToSegment(x, y, xOf(pts[i - 1].idx), geom.yToPx(pts[i - 1].vwap), xOf(pts[i].idx), geom.yToPx(pts[i].vwap)) <=
        tolPx + 2
      ) {
        return true;
      }
    }
    return Math.hypot(x - p1.x, y - p1.y) <= tolPx + 4;
  }
  if (
    t === 'text' ||
    t === 'anchored_text' ||
    t === 'price_label' ||
    t === 'note' ||
    t === 'price_note' ||
    t === 'pin' ||
    t === 'comment' ||
    t === 'arrow_marker' ||
    t === 'arrow_mark_up' ||
    t === 'arrow_mark_down'
  ) {
    return x >= p1.x - 18 && x <= p1.x + Math.max(64, (d.text?.length || 6) * 7.5 + 16) && y >= p1.y - 24 && y <= p1.y + 20;
  }
  if (t === 'callout') {
    return (
      distToSegment(x, y, p1.x, p1.y, p2.x, p2.y) <= tolPx ||
      (x >= p2.x - 10 && x <= p2.x + Math.max(90, (d.text?.length || 8) * 7 + 16) && y >= p2.y - 24 && y <= p2.y + 12)
    );
  }
  if (t === 'signpost' || t === 'flag_mark') {
    const labelW = Math.max(70, (d.text?.length || 6) * 7.2 + 24);
    return (
      (x >= p1.x - 10 && x <= p1.x + labelW && y >= p1.y - 38 && y <= p1.y + 8) ||
      distToSegment(x, y, p1.x, p1.y, p1.x, p1.y - 32) <= tolPx
    );
  }
  if (t === 'table') {
    const td = normalizeTableData(d.tableData);
    const rows = td?.rows.length ?? 3;
    const w = td?.widthPx ?? 228;
    const h = rows * (td?.rowHeightPx ?? 22);
    return x >= p1.x - tolPx && x <= p1.x + w + tolPx && y >= p1.y - tolPx && y <= p1.y + h + tolPx;
  }
  if (t === 'fib' || t === 'fib_ext' || t === 'fib_proj') {
    const levels = d.fibLevels?.filter((l) => l.visible) || [{ ratio: 0 }, { ratio: 0.382 }, { ratio: 0.5 }, { ratio: 0.618 }, { ratio: 1 }];
    const base = t === 'fib_proj' && extra[0] ? extra[0].y : p1.y;
    const minX = Math.min(p1.x, p2.x);
    const maxX = d.extendRight !== false ? geom.plotW : Math.max(p1.x, p2.x);
    for (const lv of levels) {
      const ly =
        t === 'fib_proj' && extra[0]
          ? geom.yToPx((d.points?.[0]?.p ?? d.p1) + (d.p2 - d.p1) * lv.ratio)
          : geom.yToPx(d.p1 + (d.p2 - d.p1) * lv.ratio);
      if (x >= minX - tolPx && x <= maxX + tolPx && Math.abs(y - ly) <= tolPx) return true;
    }
    return distToSegment(x, y, p1.x, p1.y, p2.x, p2.y) <= tolPx || (Math.abs(y - base) <= tolPx && x >= minX && x <= maxX);
  }
  if (t === 'fib_fan') {
    const ratios = [0.382, 0.5, 0.618, 0.786];
    for (const r of ratios) {
      const targetY = p1.y + (p2.y - p1.y) * r;
      if (distToRay(x, y, p1.x, p1.y, p2.x, targetY) <= tolPx) return true;
    }
    return distToSegment(x, y, p1.x, p1.y, p2.x, p2.y) <= tolPx;
  }
  if (t === 'fib_arcs') {
    const rad = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const dist = Math.hypot(x - p2.x, y - p2.y);
    return [0.382, 0.5, 0.618, 0.786, 1].some((r) => Math.abs(dist - rad * r) <= tolPx);
  }
  if (t === 'fib_circles') {
    const rad = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const dist = Math.hypot(x - p1.x, y - p1.y);
    return [0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618].some((r) => Math.abs(dist - rad * r) <= tolPx);
  }
  if (t === 'fib_spiral') {
    const pts = computeFibSpiralPoints(p1.x, p1.y, p2.x, p2.y, { reverse: d.spiralReverse });
    for (let i = 1; i < pts.length; i++) {
      if (distToSegment(x, y, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y) <= tolPx + 2) return true;
    }
    return distToSegment(x, y, p1.x, p1.y, p2.x, p2.y) <= tolPx;
  }
  if (t === 'fib_wedge') {
    const p3 = extra[0] || { x: p2.x, y: p2.y - 40 };
    if (distToRay(x, y, p1.x, p1.y, p2.x, p2.y) <= tolPx || distToRay(x, y, p1.x, p1.y, p3.x, p3.y) <= tolPx) {
      return true;
    }
    const r = Math.max(Math.hypot(p2.x - p1.x, p2.y - p1.y), Math.hypot(p3.x - p1.x, p3.y - p1.y));
    const dist = Math.hypot(x - p1.x, y - p1.y);
    return [0.382, 0.5, 0.618, 0.786, 1].some((ratio) => Math.abs(dist - r * ratio) <= tolPx);
  }
  if (t === 'pitchfan') {
    const p3 = extra[0] || { x: p2.x, y: p2.y + 40 };
    const ratios = [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1];
    return ratios.some((r) => {
      const tx = p2.x + (p3.x - p2.x) * r;
      const ty = p2.y + (p3.y - p2.y) * r;
      return distToRay(x, y, p1.x, p1.y, tx, ty) <= tolPx;
    });
  }
  if (t === 'sector') {
    const p3 = extra[0] || { x: p2.x, y: p2.y - 30 };
    const rad = Math.max(8, Math.hypot(p2.x - p1.x, p2.y - p1.y));
    if (distToSegment(x, y, p1.x, p1.y, p2.x, p2.y) <= tolPx) return true;
    const a1 = Math.atan2(p2.y - p1.y, p2.x - p1.x);
    const a2 = Math.atan2(p3.y - p1.y, p3.x - p1.x);
    let diff = a2 - a1;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    if (distToSegment(x, y, p1.x, p1.y, p1.x + rad * Math.cos(a2), p1.y + rad * Math.sin(a2)) <= tolPx) return true;
    const dist = Math.hypot(x - p1.x, y - p1.y);
    if (dist > rad + tolPx) return false;
    let rel = Math.atan2(y - p1.y, x - p1.x) - a1;
    while (rel > Math.PI) rel -= Math.PI * 2;
    while (rel < -Math.PI) rel += Math.PI * 2;
    if (diff >= 0 ? rel >= -0.05 && rel <= diff + 0.05 : rel <= 0.05 && rel >= diff - 0.05) {
      return true;
    }
    return Math.abs(dist - rad) <= tolPx * 2.5;
  }
  if (t === 'cyclic_lines') {
    const step = Math.max(8, Math.abs(p2.x - p1.x));
    const minN = Math.ceil((0 - p1.x) / step);
    const maxN = Math.floor((geom.plotW - p1.x) / step);
    for (let n = minN; n <= maxN; n++) {
      if (Math.abs(x - (p1.x + n * step)) <= tolPx) return true;
    }
    return false;
  }
  if (t === 'fib_time') {
    const dx = Math.max(2, Math.abs(p2.x - p1.x));
    const dir = p2.x >= p1.x ? 1 : -1;
    const seq = [0, 1, 2, 3, 5, 8, 13, 21];
    return seq.some((s) => Math.abs(x - (p1.x + s * dx * dir)) <= tolPx);
  }
  if (t === 'fib_time_trend') {
    const p3 = extra[0] || p2;
    const span = p2.x - p1.x;
    const ratios = [0, 0.382, 0.618, 1, 1.618, 2.618, 4.236];
    return ratios.some((r) => Math.abs(x - (p3.x + span * r)) <= tolPx);
  }
  if (t === 'fixed_range_vp' || t === 'anchored_vp') {
    const endIdx = t === 'anchored_vp' ? Math.max(resolvedI1, bars.length - 1) : resolvedI2;
    const vp = computeDrawingVolumeProfile(bars, resolvedI1, endIdx, d.vpRows ?? 24, d.vpValueAreaPct ?? 0.7);
    const xOf = (idx: number) => (geom.idxToX ? geom.idxToX(idx) : (idx - geom.startIdx) * geom.stepX + geom.stepX * 0.5);
    if (!vp) {
      return Math.abs(x - p1.x) <= tolPx + 4 && y >= 0 && y <= geom.mainH;
    }
    const minX = Math.min(xOf(vp.startBar), xOf(vp.endBar)) - tolPx;
    const maxX = Math.max(xOf(vp.startBar), xOf(vp.endBar), minX + 48) + tolPx;
    const minY = geom.yToPx(vp.profile.bins[vp.profile.bins.length - 1].high) - tolPx;
    const maxY = geom.yToPx(vp.profile.bins[0].low) + tolPx;
    return x >= minX && x <= maxX && y >= minY && y <= maxY;
  }
  if (t === 'bar_pattern') {
    if (distToSegment(x, y, p1.x, p1.y, p2.x, p2.y) <= tolPx) return true;
    const cPt = extra[0];
    const cAnchor = d.points?.[0];
    if (cPt && cAnchor && d.patternBars && d.patternBars.length > 0) {
      const proj = projectPatternBars(d.patternBars, cAnchor.i, cAnchor.p);
      const xOf = (idx: number) => (geom.idxToX ? geom.idxToX(idx) : (idx - geom.startIdx) * geom.stepX + geom.stepX * 0.5);
      for (const pb of proj) {
        const bx = xOf(pb.idx);
        const byHi = geom.yToPx(pb.h);
        const byLo = geom.yToPx(pb.l);
        if (Math.abs(x - bx) <= Math.max(tolPx, geom.stepX * 0.45) && y >= byHi - tolPx && y <= byLo + tolPx) {
          return true;
        }
      }
      return Math.hypot(x - cPt.x, y - cPt.y) <= tolPx + 6;
    }
    return false;
  }
  if (t === 'ghost_feed') {
    if (distToSegment(x, y, p1.x, p1.y, p2.x, p2.y) <= tolPx) return true;
    if (d.ghostBars && d.ghostBars.length > 0) {
      const xOf = (idx: number) => (geom.idxToX ? geom.idxToX(idx) : (idx - geom.startIdx) * geom.stepX + geom.stepX * 0.5);
      const proj = projectPatternBars(d.ghostBars, resolvedI1, d.p1);
      for (const gb of proj) {
        const bx = xOf(gb.idx);
        const byHi = geom.yToPx(gb.h);
        const byLo = geom.yToPx(gb.l);
        if (Math.abs(x - bx) <= Math.max(tolPx, geom.stepX * 0.45) && y >= byHi - tolPx && y <= byLo + tolPx) {
          return true;
        }
      }
    }
    return false;
  }
  if (t === 'pitchfork' || t === 'schiff_pitchfork' || t === 'mod_schiff_pitchfork') {
    const p3 = extra[0] || p2;
    const ox =
      t === 'mod_schiff_pitchfork' ? (p1.x + p2.x) * 0.5 : p1.x;
    const oy =
      t === 'schiff_pitchfork' || t === 'mod_schiff_pitchfork' ? (p1.y + p2.y) * 0.5 : p1.y;
    const midX = (p2.x + p3.x) * 0.5;
    const midY = (p2.y + p3.y) * 0.5;
    const dx = midX - ox;
    const dy = midY - oy;
    return (
      distToRay(x, y, ox, oy, midX, midY) <= tolPx ||
      distToRay(x, y, p2.x, p2.y, p2.x + dx, p2.y + dy) <= tolPx ||
      distToRay(x, y, p3.x, p3.y, p3.x + dx, p3.y + dy) <= tolPx
    );
  }
  if (t === 'gann_fan') {
    const ratios = [0.125, 0.25, 0.333, 0.5, 1, 2, 3, 4, 8];
    return ratios.some((r) => distToRay(x, y, p1.x, p1.y, p2.x, p1.y + (p2.y - p1.y) * r) <= tolPx);
  }
  return distToSegment(x, y, p1.x, p1.y, p2.x, p2.y) <= tolPx;
}

/**
 * Returns the topmost hit drawing (respecting zIndex and reverse creation order).
 */
export function pickTopDrawing(
  x: number,
  y: number,
  drawings: DrawingObject[],
  bars: Bar[],
  geom: ChartGeometry
): DrawingObject | null {
  const sorted = drawings
    .map((d, idx) => ({ d, idx, z: d.zIndex ?? idx }))
    .sort((a, b) => b.z - a.z || b.idx - a.idx);
  for (const { d } of sorted) {
    if (hitTestDrawing(x, y, d, bars, geom)) return d;
  }
  return null;
}

/**
 * Moves a drawing object by a delta in bar indices and price units,
 * keeping timestamp anchors strictly synchronized.
 */
export function moveDrawingByDelta(
  d: DrawingObject,
  deltaBars: number,
  deltaPrice: number,
  bars: Bar[],
  geom: ChartGeometry
): DrawingObject {
  if (d.locked) return d;
  const stepMs = geom.barStepMs || estimateBarStepMs(bars) || 3_600_000;
  const tsForIdx = (idx: number, fallbackTs?: number): { ts: number | undefined; interp: boolean } => {
    if (!bars.length) return { ts: fallbackTs, interp: true };
    const r = Math.round(idx);
    if (r >= 0 && r < bars.length) return { ts: bars[r].t, interp: false };
    if (r >= bars.length) return { ts: bars[bars.length - 1].t + (r - (bars.length - 1)) * stepMs, interp: true };
    return { ts: bars[0].t + r * stepMs, interp: true };
  };

  const resolved = resolveDrawingIndicesForBars(d, bars);
  const ni1 = resolved.i1 + deltaBars;
  const ni2 = resolved.i2 + deltaBars;
  const t1Info = tsForIdx(ni1, d.t1);
  const t2Info = tsForIdx(ni2, d.t2);

  const next: DrawingObject = {
    ...d,
    i1: Math.round(ni1),
    i2: Math.round(ni2),
    p1: d.p1 + deltaPrice,
    p2: d.p2 + deltaPrice,
    t1: t1Info.ts,
    t2: t2Info.ts,
    usesInterpolatedTime: t1Info.interp || t2Info.interp,
  };
  if (d.stopPrice != null) next.stopPrice = d.stopPrice + deltaPrice;
  if (d.targetPrice != null) next.targetPrice = d.targetPrice + deltaPrice;
  if (d.points) {
    next.points = d.points.map((pt) => {
      const pi = pt.i + deltaBars;
      const pInfo = tsForIdx(pi, pt.t);
      return { i: Math.round(pi), p: pt.p + deltaPrice, t: pInfo.ts, interpolated: pInfo.interp };
    });
  }
  return next;
}
