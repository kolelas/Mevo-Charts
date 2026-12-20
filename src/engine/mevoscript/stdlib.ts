/**
 * MEVO Script v1.0 — Standard Library & Technical Analysis Functions
 * 
 * Reuses verified mathematics from src/engine/indicators.ts and provides
 * complete causal implementations of indicators, statistical metrics, math,
 * and built-in symbol documentation for autocompletion and runtime.
 */

import type { Bar } from '../../types/mevo';
import {
  calcATR,
  calcBB,
  calcCCI,
  calcDonchian,
  calcEMA,
  calcHMA,
  calcKAMA,
  calcMACD,
  calcMFI,
  calcOBV,
  calcRSI,
  calcSessionVWAP,
  calcSMA,
  calcStoch,
  calcWMA,
} from '../indicators';
import type { ScriptDocEntry } from './types';

export const MEVO_COLORS = {
  teal: '#2EC4B6',
  green: '#2EC4B6',
  red: '#E05A5A',
  blue: '#2563EB',
  sky: '#38BDF8',
  yellow: '#F59E0B',
  orange: '#F59E0B',
  purple: '#8B5CF6',
  gray: '#78909C',
  white: '#FFFFFF',
  black: '#000000',
  navy: '#0F172A',
};

export function colorWithAlpha(hexColor: string, alpha: number): string {
  const clean = hexColor.replace('#', '');
  let r = 0;
  let g = 0;
  let b = 0;
  if (clean.length === 6) {
    r = parseInt(clean.slice(0, 2), 16);
    g = parseInt(clean.slice(2, 4), 16);
    b = parseInt(clean.slice(4, 6), 16);
  } else if (clean.length === 3) {
    r = parseInt(clean[0] + clean[0], 16);
    g = parseInt(clean[1] + clean[1], 16);
    b = parseInt(clean[2] + clean[2], 16);
  }
  const safeAlpha = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${safeAlpha})`;
}

// ============================================================
// Technical Analysis Library Helpers
// ============================================================

/**
 * Wilder's Moving Average (RMA) — Exponential smoothing with alpha = 1 / length
 */
export function calcRMA(arr: (number | null)[], length: number): (number | null)[] {
  const out: (number | null)[] = new Array(arr.length).fill(null);
  if (length < 1 || arr.length === 0) return out;
  const alpha = 1 / length;
  let seedSum = 0;
  let seedCount = 0;
  let prev: number | null = null;

  for (let i = 0; i < arr.length; i++) {
    const val = arr[i];
    if (val == null || !Number.isFinite(val)) continue;
    if (prev == null) {
      seedSum += val;
      seedCount++;
      if (seedCount === length) {
        prev = seedSum / length;
        out[i] = prev;
      }
    } else {
      prev = alpha * val + (1 - alpha) * prev;
      out[i] = prev;
    }
  }
  return out;
}

/**
 * Volume-Weighted Moving Average (VWMA)
 */
export function calcVWMA(prices: number[], volumes: number[], length: number): (number | null)[] {
  const out: (number | null)[] = new Array(prices.length).fill(null);
  if (length < 1 || prices.length < length) return out;

  let pvSum = 0;
  let vSum = 0;

  for (let i = 0; i < prices.length; i++) {
    const p = prices[i];
    const v = Math.max(0, volumes[i] ?? 0);
    pvSum += p * v;
    vSum += v;

    if (i >= length) {
      const oldP = prices[i - length];
      const oldV = Math.max(0, volumes[i - length] ?? 0);
      pvSum -= oldP * oldV;
      vSum -= oldV;
    }

    if (i >= length - 1) {
      out[i] = vSum > 0 ? pvSum / vSum : p;
    }
  }
  return out;
}

/**
 * True Range per candle
 */
export function calcTrueRange(bars: Bar[]): number[] {
  const tr: number[] = new Array(bars.length);
  for (let i = 0; i < bars.length; i++) {
    if (i === 0) {
      tr[i] = bars[i].h - bars[i].l;
    } else {
      const pc = bars[i - 1].c;
      tr[i] = Math.max(bars[i].h - bars[i].l, Math.abs(bars[i].h - pc), Math.abs(bars[i].l - pc));
    }
  }
  return tr;
}

/**
 * Rolling Highest value in window
 */
export function calcHighest(arr: (number | null)[], length: number): (number | null)[] {
  const out: (number | null)[] = new Array(arr.length).fill(null);
  if (length < 1 || arr.length < length) return out;

  for (let i = length - 1; i < arr.length; i++) {
    let max = -Infinity;
    let valid = false;
    for (let j = i - length + 1; j <= i; j++) {
      const v = arr[j];
      if (v != null && Number.isFinite(v)) {
        if (v > max) max = v;
        valid = true;
      }
    }
    out[i] = valid ? max : null;
  }
  return out;
}

/**
 * Rolling Lowest value in window
 */
export function calcLowest(arr: (number | null)[], length: number): (number | null)[] {
  const out: (number | null)[] = new Array(arr.length).fill(null);
  if (length < 1 || arr.length < length) return out;

  for (let i = length - 1; i < arr.length; i++) {
    let min = Infinity;
    let valid = false;
    for (let j = i - length + 1; j <= i; j++) {
      const v = arr[j];
      if (v != null && Number.isFinite(v)) {
        if (v < min) min = v;
        valid = true;
      }
    }
    out[i] = valid ? min : null;
  }
  return out;
}

/**
 * Rolling Standard Deviation
 */
export function calcStdev(arr: (number | null)[], length: number): (number | null)[] {
  const out: (number | null)[] = new Array(arr.length).fill(null);
  if (length < 2 || arr.length < length) return out;

  for (let i = length - 1; i < arr.length; i++) {
    let sum = 0;
    let count = 0;
    for (let j = i - length + 1; j <= i; j++) {
      const v = arr[j];
      if (v != null && Number.isFinite(v)) {
        sum += v;
        count++;
      }
    }
    if (count < length) continue;
    const mean = sum / count;
    let varSum = 0;
    for (let j = i - length + 1; j <= i; j++) {
      const v = arr[j]!;
      varSum += Math.pow(v - mean, 2);
    }
    out[i] = Math.sqrt(varSum / count);
  }
  return out;
}

/**
 * Linear Regression Line Endpoint
 */
export function calcLinreg(arr: (number | null)[], length: number): (number | null)[] {
  const out: (number | null)[] = new Array(arr.length).fill(null);
  if (length < 2 || arr.length < length) return out;

  const n = length;
  const sumX = (n * (n - 1)) / 2;
  const sumX2 = (n * (n - 1) * (2 * n - 1)) / 6;
  const denom = n * sumX2 - sumX * sumX;
  if (denom === 0) return out;

  for (let i = length - 1; i < arr.length; i++) {
    let sumY = 0;
    let sumXY = 0;
    let valid = true;

    for (let k = 0; k < length; k++) {
      const y = arr[i - length + 1 + k];
      if (y == null || !Number.isFinite(y)) {
        valid = false;
        break;
      }
      sumY += y;
      sumXY += k * y;
    }

    if (!valid) continue;
    const slope = (n * sumXY - sumX * sumY) / denom;
    const intercept = (sumY - slope * sumX) / n;
    out[i] = intercept + slope * (n - 1);
  }
  return out;
}

/**
 * Supertrend indicator with ATR multiplier
 */
export function calcSupertrendSeries(
  bars: Bar[],
  period = 10,
  multiplier = 3
): { supertrend: (number | null)[]; direction: (number | null)[] } {
  const n = bars.length;
  const supertrend: (number | null)[] = new Array(n).fill(null);
  const direction: (number | null)[] = new Array(n).fill(null);
  if (n < period) return { supertrend, direction };

  const atr = calcATR(bars, period);

  let prevUpper = 0;
  let prevLower = 0;
  let prevST = 0;
  let prevDir = 1; // 1 = bullish, -1 = bearish

  for (let i = 0; i < n; i++) {
    const curAtr = atr[i];
    if (curAtr == null) continue;

    const hl2 = (bars[i].h + bars[i].l) / 2;
    const basicUpper = hl2 + multiplier * curAtr;
    const basicLower = hl2 - multiplier * curAtr;

    let finalUpper = basicUpper;
    let finalLower = basicLower;

    if (i > 0 && atr[i - 1] != null) {
      finalUpper = basicUpper < prevUpper || bars[i - 1].c > prevUpper ? basicUpper : prevUpper;
      finalLower = basicLower > prevLower || bars[i - 1].c < prevLower ? basicLower : prevLower;
    }

    let curDir = prevDir;
    if (prevDir === 1 && bars[i].c < prevLower) {
      curDir = -1;
    } else if (prevDir === -1 && bars[i].c > prevUpper) {
      curDir = 1;
    }

    const curST = curDir === 1 ? finalLower : finalUpper;

    supertrend[i] = curST;
    direction[i] = curDir;

    prevUpper = finalUpper;
    prevLower = finalLower;
    prevST = curST;
    prevDir = curDir;
  }

  return { supertrend, direction };
}

/**
 * Confirmed Pivot High with strict right-bar causal confirmation delay
 */
export function calcPivotHighSeries(
  highs: number[],
  leftBars = 5,
  rightBars = 2
): (number | null)[] {
  const n = highs.length;
  const out: (number | null)[] = new Array(n).fill(null);
  if (leftBars < 1 || rightBars < 1 || n < leftBars + rightBars + 1) return out;

  for (let i = leftBars + rightBars; i < n; i++) {
    const candidateIdx = i - rightBars;
    const candidateVal = highs[candidateIdx];
    let isPivot = true;

    // Check left bars
    for (let j = candidateIdx - leftBars; j < candidateIdx; j++) {
      if (highs[j] >= candidateVal) {
        isPivot = false;
        break;
      }
    }

    // Check right bars
    if (isPivot) {
      for (let j = candidateIdx + 1; j <= candidateIdx + rightBars; j++) {
        if (highs[j] > candidateVal) {
          isPivot = false;
          break;
        }
      }
    }

    if (isPivot) {
      out[i] = candidateVal;
    }
  }
  return out;
}

/**
 * Confirmed Pivot Low with strict right-bar causal confirmation delay
 */
export function calcPivotLowSeries(
  lows: number[],
  leftBars = 5,
  rightBars = 2
): (number | null)[] {
  const n = lows.length;
  const out: (number | null)[] = new Array(n).fill(null);
  if (leftBars < 1 || rightBars < 1 || n < leftBars + rightBars + 1) return out;

  for (let i = leftBars + rightBars; i < n; i++) {
    const candidateIdx = i - rightBars;
    const candidateVal = lows[candidateIdx];
    let isPivot = true;

    // Check left bars
    for (let j = candidateIdx - leftBars; j < candidateIdx; j++) {
      if (lows[j] <= candidateVal) {
        isPivot = false;
        break;
      }
    }

    // Check right bars
    if (isPivot) {
      for (let j = candidateIdx + 1; j <= candidateIdx + rightBars; j++) {
        if (lows[j] < candidateVal) {
          isPivot = false;
          break;
        }
      }
    }

    if (isPivot) {
      out[i] = candidateVal;
    }
  }
  return out;
}

// ============================================================
// Comprehensive Built-in Documentation Catalog
// ============================================================

export const MEVO_SCRIPT_DOCS: ScriptDocEntry[] = [
  // ta.*
  {
    name: 'ta.sma',
    category: 'ta',
    signature: 'ta.sma(source, length)',
    description: 'Calculates the simple moving average (SMA) of a series over length periods.',
    returnType: 'series float',
    parameters: [
      { name: 'source', type: 'series float', description: 'Series of values to smooth (e.g. close).' },
      { name: 'length', type: 'int', description: 'Window lookback length >= 1.' },
    ],
    example: 'fast_ma = ta.sma(close, 20)',
    causalityNote: 'Deterministic sliding-window arithmetic mean. Non-repainting.',
  },
  {
    name: 'ta.ema',
    category: 'ta',
    signature: 'ta.ema(source, length)',
    description: 'Calculates the exponential moving average (EMA) with smoothing weight alpha = 2 / (length + 1).',
    returnType: 'series float',
    parameters: [
      { name: 'source', type: 'series float', description: 'Input series.' },
      { name: 'length', type: 'int', description: 'Lookback period.' },
    ],
    example: 'ema20 = ta.ema(close, 20)',
    causalityNote: 'Strict causal exponential decay.',
  },
  {
    name: 'ta.wma',
    category: 'ta',
    signature: 'ta.wma(source, length)',
    description: 'Linearly weighted moving average with greatest weight on the most recent bar.',
    returnType: 'series float',
    parameters: [
      { name: 'source', type: 'series float', description: 'Input series.' },
      { name: 'length', type: 'int', description: 'Window size.' },
    ],
    example: 'wma21 = ta.wma(close, 21)',
    causalityNote: 'Finite impulse response. Zero lookahead.',
  },
  {
    name: 'ta.hma',
    category: 'ta',
    signature: 'ta.hma(source, length)',
    description: 'Hull Moving Average combining fast and slow WMAs to cancel lag while smoothing curve.',
    returnType: 'series float',
    parameters: [
      { name: 'source', type: 'series float', description: 'Input series.' },
      { name: 'length', type: 'int', description: 'Base period.' },
    ],
    example: 'hma = ta.hma(close, 16)',
    causalityNote: 'Strict causal calculation.',
  },
  {
    name: 'ta.kama',
    category: 'ta',
    signature: 'ta.kama(source, length, fast = 2, slow = 30)',
    description: 'Kaufman Adaptive Moving Average responding dynamically to market efficiency ratio (ER).',
    returnType: 'series float',
    parameters: [
      { name: 'source', type: 'series float', description: 'Price series.' },
      { name: 'length', type: 'int', description: 'Efficiency ratio lookback.' },
      { name: 'fast', type: 'int', description: 'Fast EMA window (default 2).' },
      { name: 'slow', type: 'int', description: 'Slow EMA window (default 30).' },
    ],
    example: 'kama = ta.kama(close, 10, 2, 30)',
    causalityNote: 'Adaptive causal tracking.',
  },
  {
    name: 'ta.rma',
    category: 'ta',
    signature: 'ta.rma(source, length)',
    description: "Wilder's Moving Average with smoothing factor alpha = 1 / length (used by RSI, ATR, ADX).",
    returnType: 'series float',
    parameters: [
      { name: 'source', type: 'series float', description: 'Input series.' },
      { name: 'length', type: 'int', description: 'Wilder period.' },
    ],
    example: 'rma = ta.rma(close, 14)',
    causalityNote: 'Wilder exponential decay.',
  },
  {
    name: 'ta.vwma',
    category: 'ta',
    signature: 'ta.vwma(source, length)',
    description: 'Volume-weighted moving average weighting price bars proportionally to volume.',
    returnType: 'series float',
    parameters: [
      { name: 'source', type: 'series float', description: 'Price series.' },
      { name: 'length', type: 'int', description: 'Rolling window length.' },
    ],
    example: 'vwma20 = ta.vwma(close, 20)',
    causalityNote: 'Uses observed candle volumes.',
  },
  {
    name: 'ta.rsi',
    category: 'ta',
    signature: 'ta.rsi(source, length)',
    description: "Relative Strength Index (0–100) using Wilder's smoothed gains and losses.",
    returnType: 'series float',
    parameters: [
      { name: 'source', type: 'series float', description: 'Price series (usually close).' },
      { name: 'length', type: 'int', description: 'Smoothing period (usually 14).' },
    ],
    example: 'rsi14 = ta.rsi(close, 14)',
    causalityNote: 'Oscillator bounded in [0, 100]. Non-repainting.',
  },
  {
    name: 'ta.atr',
    category: 'ta',
    signature: 'ta.atr(length)',
    description: "Average True Range using Wilder's RMA smoothing over true range.",
    returnType: 'series float',
    parameters: [{ name: 'length', type: 'int', description: 'ATR period (default 14).' }],
    example: 'atr = ta.atr(14)',
    causalityNote: 'Measures volatility in currency units.',
  },
  {
    name: 'ta.bb',
    category: 'ta',
    signature: 'ta.bb(source, length, mult)',
    description: 'Bollinger Bands returning tuple [mid, upper, lower].',
    returnType: '[series float, series float, series float]',
    parameters: [
      { name: 'source', type: 'series float', description: 'Input series.' },
      { name: 'length', type: 'int', description: 'SMA period.' },
      { name: 'mult', type: 'float', description: 'Standard deviation multiplier (usually 2.0).' },
    ],
    example: '[mid, up, dn] = ta.bb(close, 20, 2.0)',
    causalityNote: 'Standard normal distribution bands.',
  },
  {
    name: 'ta.dc',
    category: 'ta',
    signature: 'ta.dc(length)',
    description: 'Donchian Channels returning tuple [upper, mid, lower].',
    returnType: '[series float, series float, series float]',
    parameters: [{ name: 'length', type: 'int', description: 'Breakout lookback window.' }],
    example: '[dc_up, dc_mid, dc_dn] = ta.dc(20)',
    causalityNote: 'Rolling extremes.',
  },
  {
    name: 'ta.macd',
    category: 'ta',
    signature: 'ta.macd(source, fast, slow, signal)',
    description: 'Moving Average Convergence Divergence returning [macd, signal, hist].',
    returnType: '[series float, series float, series float]',
    parameters: [
      { name: 'source', type: 'series float', description: 'Price series.' },
      { name: 'fast', type: 'int', description: 'Fast EMA (e.g. 12).' },
      { name: 'slow', type: 'int', description: 'Slow EMA (e.g. 26).' },
      { name: 'signal', type: 'int', description: 'Signal EMA (e.g. 9).' },
    ],
    example: '[macdLine, sigLine, histLine] = ta.macd(close, 12, 26, 9)',
    causalityNote: 'Two-speed momentum spread.',
  },
  {
    name: 'ta.supertrend',
    category: 'ta',
    signature: 'ta.supertrend(period, factor)',
    description: 'Supertrend trailing volatility ratchet returning [supertrend, direction].',
    returnType: '[series float, series int]',
    parameters: [
      { name: 'period', type: 'int', description: 'ATR window.' },
      { name: 'factor', type: 'float', description: 'ATR multiplier.' },
    ],
    example: '[st, dir] = ta.supertrend(10, 3.0)',
    causalityNote: 'Direction flips on candle close cross.',
  },
  {
    name: 'ta.vwap',
    category: 'ta',
    signature: 'ta.vwap()',
    description: 'Daily Session VWAP with 00:00 UTC boundary reset.',
    returnType: 'series float',
    parameters: [],
    example: 'session_vwap = ta.vwap()',
    causalityNote: 'Session anchored. Accumulates price-volume.',
  },
  {
    name: 'ta.pivothigh',
    category: 'ta',
    signature: 'ta.pivothigh(source, leftBars, rightBars)',
    description: 'Identifies structural pivot high confirmed after rightBars completed candles.',
    returnType: 'series float',
    parameters: [
      { name: 'source', type: 'series float', description: 'Input series (e.g. high).' },
      { name: 'leftBars', type: 'int', description: 'Left confirmation bars.' },
      { name: 'rightBars', type: 'int', description: 'Right confirmation bars (must be >= 1).' },
    ],
    example: 'ph = ta.pivothigh(high, 5, 2)',
    causalityNote: 'Strict causal delayed confirmation. Confirms at bar i without repainting past bars.',
  },
  {
    name: 'ta.pivotlow',
    category: 'ta',
    signature: 'ta.pivotlow(source, leftBars, rightBars)',
    description: 'Identifies structural pivot low confirmed after rightBars completed candles.',
    returnType: 'series float',
    parameters: [
      { name: 'source', type: 'series float', description: 'Input series (e.g. low).' },
      { name: 'leftBars', type: 'int', description: 'Left confirmation bars.' },
      { name: 'rightBars', type: 'int', description: 'Right confirmation bars (must be >= 1).' },
    ],
    example: 'pl = ta.pivotlow(low, 5, 2)',
    causalityNote: 'Strict causal delayed confirmation.',
  },
  {
    name: 'ta.crossover',
    category: 'ta',
    signature: 'ta.crossover(series1, series2)',
    description: 'Returns true when series1 crosses above series2 on the current bar.',
    returnType: 'series bool',
    parameters: [
      { name: 'series1', type: 'series float', description: 'Fast series.' },
      { name: 'series2', type: 'series float', description: 'Slow series.' },
    ],
    example: 'bullish_cross = ta.crossover(fast_ma, slow_ma)',
    causalityNote: 'Evaluates current vs previous bar.',
  },
  {
    name: 'ta.crossunder',
    category: 'ta',
    signature: 'ta.crossunder(series1, series2)',
    description: 'Returns true when series1 crosses below series2 on the current bar.',
    returnType: 'series bool',
    parameters: [
      { name: 'series1', type: 'series float', description: 'Fast series.' },
      { name: 'series2', type: 'series float', description: 'Slow series.' },
    ],
    example: 'bearish_cross = ta.crossunder(fast_ma, slow_ma)',
    causalityNote: 'Evaluates current vs previous bar.',
  },
  {
    name: 'ta.highest',
    category: 'ta',
    signature: 'ta.highest(source, length)',
    description: 'Highest value of source over length periods.',
    returnType: 'series float',
    parameters: [
      { name: 'source', type: 'series float', description: 'Input series.' },
      { name: 'length', type: 'int', description: 'Lookback length.' },
    ],
    example: 'hh20 = ta.highest(high, 20)',
    causalityNote: 'Rolling maximum.',
  },
  {
    name: 'ta.lowest',
    category: 'ta',
    signature: 'ta.lowest(source, length)',
    description: 'Lowest value of source over length periods.',
    returnType: 'series float',
    parameters: [
      { name: 'source', type: 'series float', description: 'Input series.' },
      { name: 'length', type: 'int', description: 'Lookback length.' },
    ],
    example: 'll20 = ta.lowest(low, 20)',
    causalityNote: 'Rolling minimum.',
  },
  {
    name: 'ta.stdev',
    category: 'ta',
    signature: 'ta.stdev(source, length)',
    description: 'Population standard deviation over length periods.',
    returnType: 'series float',
    parameters: [
      { name: 'source', type: 'series float', description: 'Input series.' },
      { name: 'length', type: 'int', description: 'Window length.' },
    ],
    example: 'vol = ta.stdev(close, 20)',
    causalityNote: 'Dispersion from rolling mean.',
  },
  {
    name: 'ta.linreg',
    category: 'ta',
    signature: 'ta.linreg(source, length)',
    description: 'Linear regression endpoint value over length bars.',
    returnType: 'series float',
    parameters: [
      { name: 'source', type: 'series float', description: 'Input series.' },
      { name: 'length', type: 'int', description: 'Lookback length.' },
    ],
    example: 'trend = ta.linreg(close, 20)',
    causalityNote: 'Least-squares linear trend fit.',
  },

  // inputs
  {
    name: 'input.int',
    category: 'input',
    signature: 'input.int(defval, title = "", min = null, max = null, step = 1, tooltip = "", group = "")',
    description: 'Declares an integer user parameter adjustable directly on the chart.',
    returnType: 'int',
    parameters: [
      { name: 'defval', type: 'int', description: 'Default integer value.' },
      { name: 'title', type: 'string', description: 'Display label.' },
      { name: 'min', type: 'int', description: 'Minimum allowed value.' },
      { name: 'max', type: 'int', description: 'Maximum allowed value.' },
      { name: 'step', type: 'int', description: 'Step increment.' },
    ],
    example: 'len = input.int(14, "Length", min = 1, max = 200)',
  },
  {
    name: 'input.float',
    category: 'input',
    signature: 'input.float(defval, title = "", min = null, max = null, step = 0.1, tooltip = "", group = "")',
    description: 'Declares a floating point parameter.',
    returnType: 'float',
    parameters: [
      { name: 'defval', type: 'float', description: 'Default float value.' },
      { name: 'title', type: 'string', description: 'Display label.' },
    ],
    example: 'mult = input.float(2.0, "Multiplier", min = 0.1, max = 10.0, step = 0.1)',
  },
  {
    name: 'input.bool',
    category: 'input',
    signature: 'input.bool(defval, title = "", tooltip = "", group = "")',
    description: 'Declares a toggle checkbox parameter.',
    returnType: 'bool',
    parameters: [
      { name: 'defval', type: 'bool', description: 'Default boolean value.' },
      { name: 'title', type: 'string', description: 'Display label.' },
    ],
    example: 'show_bands = input.bool(true, "Show Bands")',
  },
  {
    name: 'input.source',
    category: 'input',
    signature: 'input.source(defval, title = "", tooltip = "", group = "")',
    description: 'Declares a price source input (close, open, high, low, hl2, hlc3, ohlc4).',
    returnType: 'series float',
    parameters: [
      { name: 'defval', type: 'series float', description: 'Default source series (e.g. close).' },
      { name: 'title', type: 'string', description: 'Display label.' },
    ],
    example: 'src = input.source(close, "Source")',
  },

  // plot & annotations
  {
    name: 'plot',
    category: 'plot',
    signature: 'plot(series, title = "", color = color.blue, linewidth = 1, style = plot.style_line)',
    description: 'Renders a curve, stepline, histogram, columns or dots on the chart.',
    returnType: 'void',
    parameters: [
      { name: 'series', type: 'series float', description: 'Series to plot.' },
      { name: 'title', type: 'string', description: 'Legend title.' },
      { name: 'color', type: 'color', description: 'Series line color.' },
      { name: 'linewidth', type: 'int', description: 'Line stroke width.' },
      { name: 'style', type: 'plot.style_*', description: 'Plot display style.' },
    ],
    example: 'plot(ema20, "EMA 20", color = color.teal, linewidth = 2)',
  },
  {
    name: 'hline',
    category: 'plot',
    signature: 'hline(price, title = "", color = color.gray, linestyle = hline.style_dashed, linewidth = 1)',
    description: 'Renders a static horizontal reference line at a specific price level.',
    returnType: 'void',
    parameters: [
      { name: 'price', type: 'float', description: 'Price level.' },
      { name: 'title', type: 'string', description: 'Label.' },
      { name: 'color', type: 'color', description: 'Line color.' },
    ],
    example: 'hline(70, "Overbought", color = color.red)',
  },
  {
    name: 'plotshape',
    category: 'plot',
    signature: 'plotshape(condition, title = "", style = shape.triangle_up, location = location.belowbar, color = color.green, text = "")',
    description: 'Places visual markers/shapes on candles when condition evaluates to true.',
    returnType: 'void',
    parameters: [
      { name: 'condition', type: 'series bool', description: 'Trigger condition.' },
      { name: 'style', type: 'shape.*', description: 'Shape kind.' },
      { name: 'location', type: 'location.*', description: 'Above or below candle.' },
      { name: 'color', type: 'color', description: 'Marker color.' },
      { name: 'text', type: 'string', description: 'Optional text badge.' },
    ],
    example: 'plotshape(bull_signal, "Buy", style = shape.triangle_up, location = location.belowbar, color = color.teal, text = "BUY")',
  },

  // built-in variables
  {
    name: 'open',
    category: 'builtins',
    signature: 'open',
    description: 'Current bar open price. Historical values accessed via open[n].',
    returnType: 'series float',
    parameters: [],
    example: 'gap = open - close[1]',
  },
  {
    name: 'high',
    category: 'builtins',
    signature: 'high',
    description: 'Current bar high price.',
    returnType: 'series float',
    parameters: [],
    example: 'range = high - low',
  },
  {
    name: 'low',
    category: 'builtins',
    signature: 'low',
    description: 'Current bar low price.',
    returnType: 'series float',
    parameters: [],
    example: 'wick = math.min(open, close) - low',
  },
  {
    name: 'close',
    category: 'builtins',
    signature: 'close',
    description: 'Current bar close price (latest trade on unclosed bar).',
    returnType: 'series float',
    parameters: [],
    example: 'change = close - close[1]',
  },
  {
    name: 'volume',
    category: 'builtins',
    signature: 'volume',
    description: 'Primary volume of the current candle in market units.',
    returnType: 'series float',
    parameters: [],
    example: 'vol_ma = ta.sma(volume, 20)',
  },
  {
    name: 'bar_index',
    category: 'builtins',
    signature: 'bar_index',
    description: 'Zero-based sequential index of the current bar (0 to n - 1).',
    returnType: 'int',
    parameters: [],
    example: 'if bar_index > 20 { ... }',
  },
  {
    name: 'taker_buy_vol',
    category: 'builtins',
    signature: 'taker_buy_vol',
    description: 'Verified institutional taker buy volume for the current candle.',
    returnType: 'series float',
    parameters: [],
    example: 'delta = taker_buy_vol - taker_sell_vol',
  },
  {
    name: 'bar_delta',
    category: 'builtins',
    signature: 'bar_delta',
    description: 'Net aggressive taker volume delta (buyVol - sellVol) on verified feeds.',
    returnType: 'series float',
    parameters: [],
    example: 'cvd = bar_delta',
  },
  {
    name: 'hl2',
    category: 'builtins',
    signature: 'hl2',
    description: 'Median price: (high + low) / 2.',
    returnType: 'series float',
    parameters: [],
    example: 'median = hl2',
  },
  {
    name: 'hlc3',
    category: 'builtins',
    signature: 'hlc3',
    description: 'Typical price: (high + low + close) / 3.',
    returnType: 'series float',
    parameters: [],
    example: 'tp = hlc3',
  },
  {
    name: 'ohlc4',
    category: 'builtins',
    signature: 'ohlc4',
    description: 'Average bar price: (open + high + low + close) / 4.',
    returnType: 'series float',
    parameters: [],
    example: 'avg = ohlc4',
  },
];
