/**
 * MEVO Charts — Pure Geometry & Data Computations for Advanced Drawing Tools
 *
 * Strictly pure, deterministic, and isolated from live market datasets:
 * - Bar Pattern clones OHLC offsets read-only from `bars[]`.
 * - Ghost Feed generates deterministic user-configured projected candles stored
 *   only on the drawing object (never mixed into `bars[]`).
 * - Fixed Range / Anchored Volume Profile reuse the exact OHLC-range binning
 *   semantics of `calcVolumeProfile` on the selected real `bars` slice.
 * - Image data URL sanitization restricts uploads to safe raster MIME types
 *   and enforces a quota-safe byte ceiling.
 */

import type { Bar, DrawingTableData, PatternBarOffset, VolumeProfileResult } from '../../types/mevo';
import { calcVolumeProfile } from '../indicators';

const GOLDEN_RATIO = (1 + Math.sqrt(5)) / 2;
const FIB_SPIRAL_GROWTH = (2 * Math.log(GOLDEN_RATIO)) / Math.PI;

export const MAX_IMAGE_DATA_URL_LENGTH = 700_000;
const ALLOWED_IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/;

export interface SpiralPoint {
  x: number;
  y: number;
}

/**
 * Generates an aspect-locked logarithmic golden spiral in screen pixels:
 *   r(theta) = r0 * exp(b * theta), where b = 2 * ln(phi) / pi
 * Anchored at center (cx, cy) with initial radius/phase passing through (ex, ey).
 */
export function computeFibSpiralPoints(
  cx: number,
  cy: number,
  ex: number,
  ey: number,
  options?: { reverse?: boolean; turns?: number; stepsPerTurn?: number; maxRadiusPx?: number }
): SpiralPoint[] {
  const dx = ex - cx;
  const dy = ey - cy;
  const r0 = Math.max(4, Math.hypot(dx, dy) * 0.25);
  const startAngle = Math.atan2(dy, dx);
  const turns = options?.turns ?? 3.25;
  const stepsPerTurn = options?.stepsPerTurn ?? 48;
  const maxRadius = options?.maxRadiusPx ?? 1600;
  const sign = options?.reverse ? -1 : 1;
  const totalSteps = Math.max(24, Math.round(turns * stepsPerTurn));
  const out: SpiralPoint[] = [];

  for (let i = 0; i <= totalSteps; i++) {
    const t = (i / stepsPerTurn) * 2 * Math.PI;
    const r = r0 * Math.exp(FIB_SPIRAL_GROWTH * t);
    if (!Number.isFinite(r) || r > maxRadius) break;
    const theta = startAngle + sign * t;
    out.push({
      x: cx + r * Math.cos(theta),
      y: cy + r * Math.sin(theta),
    });
  }
  return out;
}

/**
 * Computes a drawing-scoped Volume Profile strictly from real `bars[start..end]`.
 * Returns null if no bars or zero volume exist in the selected range.
 */
export function computeDrawingVolumeProfile(
  bars: Bar[],
  startIdx: number,
  endIdx: number,
  numBins = 24,
  valueAreaPct = 0.7
): { profile: VolumeProfileResult; startBar: number; endBar: number } | null {
  if (!bars.length) return null;
  const lo = Math.max(0, Math.min(bars.length - 1, Math.round(Math.min(startIdx, endIdx))));
  const hi = Math.max(0, Math.min(bars.length - 1, Math.round(Math.max(startIdx, endIdx))));
  if (hi < lo) return null;
  const slice = bars.slice(lo, hi + 1);
  const clampedBins = Math.max(8, Math.min(64, Math.round(numBins)));
  const clampedVa = Math.max(0.4, Math.min(0.95, valueAreaPct));
  const profile = calcVolumeProfile(slice, clampedBins, clampedVa);
  if (!profile || profile.totalVolume <= 0) return null;
  return { profile, startBar: lo, endBar: hi };
}

/**
 * Extracts a read-only relative OHLC snapshot from `bars[i1..i2]` for `bar_pattern`.
 * Never mutates the source market array.
 */
export function extractBarPatternSnapshot(bars: Bar[], i1: number, i2: number): PatternBarOffset[] {
  if (!bars.length) return [];
  const lo = Math.max(0, Math.min(bars.length - 1, Math.round(Math.min(i1, i2))));
  const hi = Math.max(0, Math.min(bars.length - 1, Math.round(Math.max(i1, i2))));
  const slice = bars.slice(lo, hi + 1);
  if (slice.length === 0) return [];
  const base = slice[0].o;
  return slice.map((b, idx) => ({
    relIdx: idx,
    dO: b.o - base,
    dH: b.h - base,
    dL: b.l - base,
    dC: b.c - base,
  }));
}

/**
 * Projects a cloned `PatternBarOffset[]` onto an anchor bar/price origin.
 */
export function projectPatternBars(
  pattern: PatternBarOffset[],
  targetIdx: number,
  targetPrice: number
): Array<{ idx: number; o: number; h: number; l: number; c: number }> {
  return pattern.map((pb) => ({
    idx: targetIdx + pb.relIdx,
    o: targetPrice + pb.dO,
    h: targetPrice + pb.dH,
    l: targetPrice + pb.dL,
    c: targetPrice + pb.dC,
  }));
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates a deterministic user-created Ghost Feed candle projection strictly
 * stored on the drawing object (never mixed into market OHLCV data).
 */
export function generateGhostFeedBars(
  p1: number,
  p2: number,
  count = 16,
  volatility = 0.012,
  seed = 1337
): PatternBarOffset[] {
  const n = Math.max(4, Math.min(60, Math.round(count)));
  const vol = Math.max(0.001, Math.min(0.15, volatility));
  const rng = mulberry32(seed);
  const totalMove = p2 - p1;
  const driftPerBar = totalMove / n;
  const scale = Math.max(1e-6, Math.abs(p1) * vol);

  // Build raw random walk then linearly bridge endpoint so last close hits p2 cleanly
  const rawDeltas: number[] = [];
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const r = (rng() - 0.5) * 2 * scale + driftPerBar;
    rawDeltas.push(r);
    sum += r;
  }
  const bridgeAdj = (totalMove - sum) / n;

  const out: PatternBarOffset[] = [];
  let cur = 0;
  for (let i = 0; i < n; i++) {
    const dO = cur;
    const dC = cur + rawDeltas[i] + bridgeAdj;
    const bodyHi = Math.max(dO, dC);
    const bodyLo = Math.min(dO, dC);
    const wickUp = rng() * scale * 0.75;
    const wickDn = rng() * scale * 0.75;
    out.push({
      relIdx: i,
      dO,
      dH: bodyHi + wickUp,
      dL: bodyLo - wickDn,
      dC,
    });
    cur = dC;
  }
  return out;
}

export interface RatioCheck {
  label: string;
  value: number;
  valid: boolean;
  target: string;
}

/**
 * Evaluates Fibonacci ratio structure for a 7-point Three Drives Pattern:
 * Vertices: [0, D1, A, D2, B, D3, C] (or indices 0..6).
 */
export function evaluateThreeDrivesRatios(prices: number[]): RatioCheck[] {
  if (prices.length < 4) return [];
  const checks: RatioCheck[] = [];
  const d1Len = Math.abs(prices[1] - prices[0]);
  if (d1Len > 1e-9) {
    const aRetrace = Math.abs(prices[2] - prices[1]) / d1Len;
    checks.push({
      label: 'A/D1',
      value: aRetrace,
      valid: aRetrace >= 0.55 && aRetrace <= 0.85,
      target: '0.618–0.786',
    });
  }
  const aLeg = Math.abs(prices[2] - prices[1]);
  if (aLeg > 1e-9 && prices.length >= 4) {
    const d2Ext = Math.abs(prices[3] - prices[2]) / aLeg;
    checks.push({
      label: 'D2/A',
      value: d2Ext,
      valid: d2Ext >= 1.15 && d2Ext <= 1.72,
      target: '1.272–1.618',
    });
  }
  if (prices.length >= 5) {
    const d2Len = Math.abs(prices[3] - prices[2]);
    if (d2Len > 1e-9) {
      const bRetrace = Math.abs(prices[4] - prices[3]) / d2Len;
      checks.push({
        label: 'B/D2',
        value: bRetrace,
        valid: bRetrace >= 0.55 && bRetrace <= 0.85,
        target: '0.618–0.786',
      });
    }
  }
  if (prices.length >= 6) {
    const bLeg = Math.abs(prices[4] - prices[3]);
    if (bLeg > 1e-9) {
      const d3Ext = Math.abs(prices[5] - prices[4]) / bLeg;
      checks.push({
        label: 'D3/B',
        value: d3Ext,
        valid: d3Ext >= 1.15 && d3Ext <= 1.72,
        target: '1.272–1.618',
      });
    }
  }
  return checks;
}

/**
 * Evaluates structural wave ratios for Elliott Double (0-W-X-Y) and Triple (0-W-X-Y-X-Z) Combos.
 */
export function evaluateComboRatios(prices: number[]): Array<{ label: string; value: number }> {
  const out: Array<{ label: string; value: number }> = [];
  if (prices.length >= 4) {
    const w = Math.abs(prices[1] - prices[0]);
    if (w > 1e-9) {
      out.push({ label: 'X/W', value: Math.abs(prices[2] - prices[1]) / w });
      out.push({ label: 'Y/W', value: Math.abs(prices[3] - prices[2]) / w });
    }
  }
  if (prices.length >= 6) {
    const y = Math.abs(prices[3] - prices[2]);
    if (y > 1e-9) {
      out.push({ label: 'X2/Y', value: Math.abs(prices[4] - prices[3]) / y });
      out.push({ label: 'Z/Y', value: Math.abs(prices[5] - prices[4]) / y });
    }
  }
  return out;
}

/**
 * Strictly validates local uploaded image data URLs (MIME + base64 + size cap).
 */
export function sanitizeImageDataUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_IMAGE_DATA_URL_LENGTH) return undefined;
  if (!ALLOWED_IMAGE_DATA_URL_RE.test(trimmed)) return undefined;
  return trimmed;
}

export function defaultTableData(rows = 3, cols = 3): DrawingTableData {
  const r = Math.max(1, Math.min(12, Math.round(rows)));
  const c = Math.max(1, Math.min(8, Math.round(cols)));
  const grid: string[][] = Array.from({ length: r }, (_, ri) =>
    Array.from({ length: c }, (_, ci) => {
      if (ri === 0) return `Col ${ci + 1}`;
      return `R${ri}C${ci + 1}`;
    })
  );
  return {
    rows: grid,
    hasHeader: true,
    widthPx: Math.max(180, c * 76),
    rowHeightPx: 22,
  };
}

export function normalizeTableData(raw: unknown): DrawingTableData | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Partial<DrawingTableData>;
  if (!Array.isArray(obj.rows) || obj.rows.length === 0) return undefined;
  const rawMaxCols = obj.rows.reduce((m, r) => Math.max(m, Array.isArray(r) ? r.length : 0), 1);
  const maxCols = Math.max(1, Math.min(8, rawMaxCols));
  const rows = obj.rows.slice(0, 12).map((r) => {
    const arr = Array.isArray(r) ? r : [];
    return Array.from({ length: maxCols }, (_, ci) => {
      const val = arr[ci];
      return typeof val === 'string' ? val.slice(0, 64) : val != null ? String(val).slice(0, 64) : '';
    });
  });
  const widthPx =
    typeof obj.widthPx === 'number' && Number.isFinite(obj.widthPx)
      ? Math.max(120, Math.min(640, Math.round(obj.widthPx)))
      : Math.max(180, maxCols * 76);
  const rowHeightPx =
    typeof obj.rowHeightPx === 'number' && Number.isFinite(obj.rowHeightPx)
      ? Math.max(16, Math.min(44, Math.round(obj.rowHeightPx)))
      : 22;
  return {
    rows,
    hasHeader: obj.hasHeader !== false,
    widthPx,
    rowHeightPx,
  };
}

export function sanitizePatternBars(raw: unknown): PatternBarOffset[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: PatternBarOffset[] = [];
  for (const item of raw.slice(0, 200)) {
    if (!item || typeof item !== 'object') continue;
    const b = item as Partial<PatternBarOffset>;
    if (
      typeof b.relIdx === 'number' &&
      Number.isFinite(b.relIdx) &&
      typeof b.dO === 'number' &&
      Number.isFinite(b.dO) &&
      typeof b.dH === 'number' &&
      Number.isFinite(b.dH) &&
      typeof b.dL === 'number' &&
      Number.isFinite(b.dL) &&
      typeof b.dC === 'number' &&
      Number.isFinite(b.dC)
    ) {
      out.push({ relIdx: Math.round(b.relIdx), dO: b.dO, dH: b.dH, dL: b.dL, dC: b.dC });
    }
  }
  return out.length > 0 ? out : undefined;
}
