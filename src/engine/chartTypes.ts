/**
 * MEVO Charts — Chart Type Transformations & Documentation Registry
 *
 * Documents construction rules and volume provenance transparently for every
 * supported chart type. Transformed price-based series (Heikin Ashi, Renko,
 * Range, Line Break, Kagi, Point & Figure) allocate source volume proportionally
 * rather than duplicating full candle volume across multiple emitted bricks.
 */

import type { Bar, ChartType } from '../types/mevo';

export interface ChartTypeDoc {
  id: ChartType;
  label: string;
  shortLabel: string;
  isTransformed: boolean;
  rule: string;
  volumeNote: string;
}

export const CHART_TYPE_DOCS: ChartTypeDoc[] = [
  { id: 'candle', label: 'Candles', shortLabel: 'Candles', isTransformed: false, rule: 'Exchange OHLC candlesticks', volumeNote: 'Native bar volume' },
  { id: 'hollow', label: 'Hollow Candles', shortLabel: 'Hollow', isTransformed: false, rule: 'Hollow when close > open, filled when close ≤ open; colored by close vs prev close', volumeNote: 'Native bar volume' },
  { id: 'ohlc', label: 'OHLC Bars', shortLabel: 'OHLC', isTransformed: false, rule: 'Vertical high–low bar with left open tick and right close tick', volumeNote: 'Native bar volume' },
  { id: 'hl', label: 'High–Low', shortLabel: 'H–L', isTransformed: false, rule: 'High–low range bars without open/close ticks', volumeNote: 'Native bar volume' },
  { id: 'line', label: 'Line', shortLabel: 'Line', isTransformed: false, rule: 'Connected closing prices', volumeNote: 'Native bar volume' },
  { id: 'line-markers', label: 'Line with Markers', shortLabel: 'Markers', isTransformed: false, rule: 'Connected closing prices with per-bar point markers', volumeNote: 'Native bar volume' },
  { id: 'step', label: 'Step Line', shortLabel: 'Step', isTransformed: false, rule: 'Horizontal-then-vertical step transitions between closes', volumeNote: 'Native bar volume' },
  { id: 'area', label: 'Area', shortLabel: 'Area', isTransformed: false, rule: 'Closing price line with vertical gradient fill', volumeNote: 'Native bar volume' },
  { id: 'baseline', label: 'Baseline', shortLabel: 'Baseline', isTransformed: false, rule: 'Splits bullish/bearish fills around visible midpoint close', volumeNote: 'Native bar volume' },
  { id: 'heikin', label: 'Heikin Ashi', shortLabel: 'HA', isTransformed: true, rule: 'HA Close=(O+H+L+C)/4; HA Open=midpoint of prior HA O/C', volumeNote: 'Original bar volume retained; prices are smoothed (not tradable fills)' },
  { id: 'renko', label: 'Renko Bricks', shortLabel: 'Renko', isTransformed: true, rule: 'Close-derived fixed brick size (default ATR(14)×0.8); ignores time axis uniformity', volumeNote: 'Source bar volume split evenly across emitted bricks (non-native)' },
  { id: 'range', label: 'Range Bars', shortLabel: 'Range', isTransformed: true, rule: 'New bar emitted whenever H−L reaches fixed range threshold (default ATR(14)×0.8)', volumeNote: 'Source bar volume & buy/sell split proportionally across emitted bars' },
  { id: 'linebreak', label: 'Line Break (3)', shortLabel: 'LineBrk', isTransformed: true, rule: 'Adds line on new close extreme; reverses when close breaks prior 3-line range', volumeNote: 'Volume accumulated across skipped bars (price-driven, non-time-uniform)' },
  { id: 'kagi', label: 'Kagi (ATR)', shortLabel: 'Kagi', isTransformed: true, rule: 'Reverses vertical direction only when close moves ≥ reversal threshold from extreme', volumeNote: 'Volume accumulated per directional leg (price-driven)' },
  { id: 'pnf', label: 'Point & Figure', shortLabel: 'P&F', isTransformed: true, rule: '3-box reversal X (up) / O (down) columns based on ATR-derived box size', volumeNote: 'Volume summed per column (price-driven, no native intrabar fills)' },
];

export const CHART_TYPE_DOC_MAP: Record<ChartType, ChartTypeDoc> = Object.fromEntries(
  CHART_TYPE_DOCS.map((d) => [d.id, d])
) as Record<ChartType, ChartTypeDoc>;

export function isTransformedChartType(type: ChartType): boolean {
  return Boolean(CHART_TYPE_DOC_MAP[type]?.isTransformed);
}

function estimateAtrBoxSize(bars: Bar[], mult = 0.8): number {
  if (!bars.length) return 1;
  const n = Math.min(bars.length, 30);
  const start = bars.length - n;
  let sum = 0;
  let count = 0;
  for (let i = Math.max(1, start); i < bars.length; i++) {
    const tr = Math.max(
      bars[i].h - bars[i].l,
      Math.abs(bars[i].h - bars[i - 1].c),
      Math.abs(bars[i].l - bars[i - 1].c)
    );
    if (Number.isFinite(tr) && tr > 0) {
      sum += tr;
      count++;
    }
  }
  const avg = count > 0 ? sum / count : bars[bars.length - 1].c * 0.005;
  return Math.max(avg * mult, bars[bars.length - 1].c * 0.0005, 1e-8);
}

export interface TransformedSeriesResult {
  bars: Bar[];
  label: string;
  isTransformed: true;
  /** Direction per emitted element (used by Kagi thick/thin and PnF X/O) */
  meta?: Array<{ kind: 'X' | 'O' | 'YANG' | 'YIN' | 'UP' | 'DOWN'; boxCount?: number }>;
  boxSize?: number;
}

/**
 * Close-based Renko bricks with honest proportional volume allocation.
 */
export function calcRenkoWithMeta(bars: Bar[], customBoxSize?: number): TransformedSeriesResult {
  if (bars.length < 2) return { bars: bars.slice(), label: 'RENKO (TRANSFORMED)', isTransformed: true };
  const box = customBoxSize && customBoxSize > 0 ? customBoxSize : estimateAtrBoxSize(bars, 0.8);
  const out: Bar[] = [];
  let brickPrice = Math.round(bars[0].c / box) * box;

  for (let i = 1; i < bars.length; i++) {
    const b = bars[i];
    const diff = b.c - brickPrice;
    const steps = Math.floor(Math.abs(diff) / box);
    if (steps >= 1) {
      const capped = Math.min(steps, 12);
      const dir = diff > 0 ? 1 : -1;
      const volShare = b.v / capped;
      const buyShare = b.buyVol / capped;
      const sellShare = b.sellVol / capped;
      for (let s = 0; s < capped; s++) {
        const nextPrice = brickPrice + dir * box;
        out.push({
          ...b,
          o: brickPrice,
          c: nextPrice,
          h: Math.max(brickPrice, nextPrice),
          l: Math.min(brickPrice, nextPrice),
          v: volShare,
          buyVol: buyShare,
          sellVol: sellShare,
          delta: buyShare - sellShare,
          isResampled: true,
        });
        brickPrice = nextPrice;
      }
    }
  }

  return {
    bars: out.length > 0 ? out : bars.slice(-1),
    label: `RENKO · Box ${box >= 1 ? box.toFixed(2) : box.toPrecision(3)} (Transformed)`,
    isTransformed: true,
    boxSize: box,
  };
}

/**
 * Range bars with proportional volume & taker buy/sell allocation.
 */
export function calcRangeBarsWithMeta(bars: Bar[], customRange?: number): TransformedSeriesResult {
  if (bars.length < 2) return { bars: bars.slice(), label: 'RANGE (TRANSFORMED)', isTransformed: true };
  const range = customRange && customRange > 0 ? customRange : estimateAtrBoxSize(bars, 0.8);
  const out: Bar[] = [];
  let curO = bars[0].o;
  let curH = bars[0].h;
  let curL = bars[0].l;
  let curV = bars[0].v;
  let curBuy = bars[0].buyVol;
  let curSell = bars[0].sellVol;
  let curT = bars[0].t;
  let template = bars[0];

  for (let i = 1; i < bars.length; i++) {
    const b = bars[i];
    curH = Math.max(curH, b.h);
    curL = Math.min(curL, b.l);
    curV += b.v;
    curBuy += b.buyVol;
    curSell += b.sellVol;

    const span = curH - curL;
    if (span >= range) {
      const count = Math.min(10, Math.max(1, Math.floor(span / range)));
      const volShare = curV / count;
      const buyShare = curBuy / count;
      const sellShare = curSell / count;
      const up = b.c >= curO;
      for (let k = 0; k < count; k++) {
        const subO = k === 0 ? curO : out[out.length - 1].c;
        const subC = up ? subO + range : subO - range;
        out.push({
          ...template,
          t: b.t,
          o: subO,
          c: k === count - 1 ? b.c : subC,
          h: Math.max(subO, k === count - 1 ? b.c : subC),
          l: Math.min(subO, k === count - 1 ? b.c : subC),
          v: volShare,
          buyVol: buyShare,
          sellVol: sellShare,
          delta: buyShare - sellShare,
          isResampled: true,
        });
      }
      curO = b.c;
      curH = b.c;
      curL = b.c;
      curV = 0;
      curBuy = 0;
      curSell = 0;
      curT = b.t;
      template = b;
    }
  }

  if (curV > 0 || out.length === 0) {
    out.push({
      ...template,
      t: curT,
      o: curO,
      h: curH,
      l: curL,
      c: bars[bars.length - 1].c,
      v: curV,
      buyVol: curBuy,
      sellVol: curSell,
      delta: curBuy - curSell,
      isResampled: true,
    });
  }

  return {
    bars: out,
    label: `RANGE · ${range >= 1 ? range.toFixed(2) : range.toPrecision(3)} (Transformed)`,
    isTransformed: true,
    boxSize: range,
  };
}

/**
 * 3-Line Break chart (close-based reversal against prior N lines).
 */
export function calcLineBreak(bars: Bar[], lookback = 3): TransformedSeriesResult {
  if (bars.length < 2) return { bars: bars.slice(), label: `LINE BREAK (${lookback})`, isTransformed: true };
  const out: Bar[] = [];
  const meta: Array<{ kind: 'UP' | 'DOWN' }> = [];

  out.push({ ...bars[0], isResampled: true });
  meta.push({ kind: bars[0].c >= bars[0].o ? 'UP' : 'DOWN' });

  let accV = 0;
  let accBuy = 0;
  let accSell = 0;

  for (let i = 1; i < bars.length; i++) {
    const b = bars[i];
    accV += b.v;
    accBuy += b.buyVol;
    accSell += b.sellVol;

    const last = out[out.length - 1];
    const recent = out.slice(Math.max(0, out.length - lookback));
    const maxRecent = Math.max(...recent.map((r) => Math.max(r.o, r.c)));
    const minRecent = Math.min(...recent.map((r) => Math.min(r.o, r.c)));
    const lastUp = last.c >= last.o;

    if (lastUp) {
      if (b.c > last.c) {
        out.push({ ...b, o: last.c, h: b.c, l: last.c, c: b.c, v: accV, buyVol: accBuy, sellVol: accSell, delta: accBuy - accSell, isResampled: true });
        meta.push({ kind: 'UP' });
        accV = accBuy = accSell = 0;
      } else if (b.c < minRecent) {
        out.push({ ...b, o: last.o, h: last.o, l: b.c, c: b.c, v: accV, buyVol: accBuy, sellVol: accSell, delta: accBuy - accSell, isResampled: true });
        meta.push({ kind: 'DOWN' });
        accV = accBuy = accSell = 0;
      }
    } else {
      if (b.c < last.c) {
        out.push({ ...b, o: last.c, h: last.c, l: b.c, c: b.c, v: accV, buyVol: accBuy, sellVol: accSell, delta: accBuy - accSell, isResampled: true });
        meta.push({ kind: 'DOWN' });
        accV = accBuy = accSell = 0;
      } else if (b.c > maxRecent) {
        out.push({ ...b, o: last.o, h: b.c, l: last.o, c: b.c, v: accV, buyVol: accBuy, sellVol: accSell, delta: accBuy - accSell, isResampled: true });
        meta.push({ kind: 'UP' });
        accV = accBuy = accSell = 0;
      }
    }
  }

  return {
    bars: out,
    meta,
    label: `LINE BREAK (${lookback}) · Transformed`,
    isTransformed: true,
  };
}

/**
 * Kagi chart (ATR-based reversal; Yang = thick/bullish above prior waist/shoulder).
 */
export function calcKagi(bars: Bar[], reversalMult = 1.2): TransformedSeriesResult {
  if (bars.length < 2) return { bars: bars.slice(), label: 'KAGI (TRANSFORMED)', isTransformed: true };
  const rev = estimateAtrBoxSize(bars, reversalMult);
  const out: Bar[] = [];
  const meta: Array<{ kind: 'YANG' | 'YIN' }> = [];

  let dir: 1 | -1 = bars[1].c >= bars[0].c ? 1 : -1;
  let lineStart = bars[0].c;
  let extreme = bars[1].c;
  let lastShoulder = Math.max(bars[0].c, bars[1].c);
  let lastWaist = Math.min(bars[0].c, bars[1].c);
  let accV = bars[0].v + bars[1].v;
  let accBuy = bars[0].buyVol + bars[1].buyVol;
  let accSell = bars[0].sellVol + bars[1].sellVol;
  let phase: 'YANG' | 'YIN' = dir === 1 ? 'YANG' : 'YIN';

  for (let i = 2; i < bars.length; i++) {
    const b = bars[i];
    accV += b.v;
    accBuy += b.buyVol;
    accSell += b.sellVol;

    if (dir === 1) {
      if (b.c > extreme) {
        extreme = b.c;
        if (extreme > lastShoulder) phase = 'YANG';
      } else if (extreme - b.c >= rev) {
        out.push({
          ...b,
          o: lineStart,
          c: extreme,
          h: Math.max(lineStart, extreme),
          l: Math.min(lineStart, extreme),
          v: accV,
          buyVol: accBuy,
          sellVol: accSell,
          delta: accBuy - accSell,
          isResampled: true,
        });
        meta.push({ kind: phase });
        lastShoulder = extreme;
        lineStart = extreme;
        extreme = b.c;
        dir = -1;
        if (extreme < lastWaist) phase = 'YIN';
        accV = accBuy = accSell = 0;
      }
    } else {
      if (b.c < extreme) {
        extreme = b.c;
        if (extreme < lastWaist) phase = 'YIN';
      } else if (b.c - extreme >= rev) {
        out.push({
          ...b,
          o: lineStart,
          c: extreme,
          h: Math.max(lineStart, extreme),
          l: Math.min(lineStart, extreme),
          v: accV,
          buyVol: accBuy,
          sellVol: accSell,
          delta: accBuy - accSell,
          isResampled: true,
        });
        meta.push({ kind: phase });
        lastWaist = extreme;
        lineStart = extreme;
        extreme = b.c;
        dir = 1;
        if (extreme > lastShoulder) phase = 'YANG';
        accV = accBuy = accSell = 0;
      }
    }
  }

  // Trailing open leg
  out.push({
    ...bars[bars.length - 1],
    o: lineStart,
    c: extreme,
    h: Math.max(lineStart, extreme),
    l: Math.min(lineStart, extreme),
    v: accV,
    buyVol: accBuy,
    sellVol: accSell,
    delta: accBuy - accSell,
    isResampled: true,
  });
  meta.push({ kind: phase });

  return {
    bars: out,
    meta,
    boxSize: rev,
    label: `KAGI · Rev ${rev >= 1 ? rev.toFixed(2) : rev.toPrecision(3)} (Transformed)`,
    isTransformed: true,
  };
}

/**
 * Point & Figure (3-box reversal X / O columns).
 */
export function calcPointAndFigure(bars: Bar[], reversalBoxes = 3): TransformedSeriesResult {
  if (bars.length < 2) return { bars: bars.slice(), label: 'P&F (TRANSFORMED)', isTransformed: true };
  const box = estimateAtrBoxSize(bars, 0.7);
  const revAmount = box * Math.max(1, reversalBoxes);

  const out: Bar[] = [];
  const meta: Array<{ kind: 'X' | 'O'; boxCount: number }> = [];

  let colDir: 'X' | 'O' = bars[1].c >= bars[0].c ? 'X' : 'O';
  let colStart = Math.round(bars[0].c / box) * box;
  let colEnd = colStart;
  let accV = bars[0].v;
  let accBuy = bars[0].buyVol;
  let accSell = bars[0].sellVol;

  const pushCol = (b: Bar) => {
    const low = Math.min(colStart, colEnd);
    const high = Math.max(colStart, colEnd);
    const boxes = Math.max(1, Math.round((high - low) / box));
    out.push({
      ...b,
      o: colDir === 'X' ? low : high,
      c: colDir === 'X' ? high : low,
      l: low,
      h: high,
      v: accV,
      buyVol: accBuy,
      sellVol: accSell,
      delta: accBuy - accSell,
      isResampled: true,
    });
    meta.push({ kind: colDir, boxCount: boxes });
  };

  for (let i = 1; i < bars.length; i++) {
    const b = bars[i];
    accV += b.v;
    accBuy += b.buyVol;
    accSell += b.sellVol;

    if (colDir === 'X') {
      if (b.h >= colEnd + box) {
        colEnd = Math.floor(b.h / box) * box;
      } else if (colEnd - b.l >= revAmount) {
        pushCol(b);
        colDir = 'O';
        colStart = colEnd - box;
        colEnd = Math.ceil(b.l / box) * box;
        accV = accBuy = accSell = 0;
      }
    } else {
      if (b.l <= colEnd - box) {
        colEnd = Math.ceil(b.l / box) * box;
      } else if (b.h - colEnd >= revAmount) {
        pushCol(b);
        colDir = 'X';
        colStart = colEnd + box;
        colEnd = Math.floor(b.h / box) * box;
        accV = accBuy = accSell = 0;
      }
    }
  }

  pushCol(bars[bars.length - 1]);

  return {
    bars: out,
    meta,
    boxSize: box,
    label: `P&F · Box ${box >= 1 ? box.toFixed(2) : box.toPrecision(3)} × ${reversalBoxes} (Transformed)`,
    isTransformed: true,
  };
}
