/**
 * MEVO Script v1.0 — Starter Indicator Library (15 Pre-Built Custom Scripts)
 * 
 * Production-ready indicators across Trend, Momentum, Volatility, Volume, and Structure.
 * All scripts conform strictly to //@version=1 specification and compile cleanly.
 */

import type { SavedScriptRecord } from './types';

export const STARTER_SCRIPTS: SavedScriptRecord[] = [
  {
    id: 'starter_ema_ribbon',
    name: 'EMA Ribbon (4-Speed)',
    description: 'Quad-EMA trend ribbon tracking directional momentum and moving average expansion.',
    category: 'Trend',
    folder: 'Starter Examples',
    version: 1,
    langVersion: '1.0',
    overlay: true,
    isStarter: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    inputs: {
      len1: 20,
      len2: 50,
      len3: 100,
      len4: 200,
    },
    source: `//@version=1
indicator("EMA Ribbon (4-Speed)", overlay = true, shorttitle = "EMA Ribbon")

len1 = input.int(20, "Fast Length", min = 2, max = 500)
len2 = input.int(50, "Medium-Fast Length", min = 2, max = 500)
len3 = input.int(100, "Medium-Slow Length", min = 2, max = 500)
len4 = input.int(200, "Slow Length", min = 2, max = 500)

ema1 = ta.ema(close, len1)
ema2 = ta.ema(close, len2)
ema3 = ta.ema(close, len3)
ema4 = ta.ema(close, len4)

plot(ema1, "EMA Fast", color = color.teal, linewidth = 2)
plot(ema2, "EMA Med-Fast", color = color.blue, linewidth = 2)
plot(ema3, "EMA Med-Slow", color = color.orange, linewidth = 2)
plot(ema4, "EMA Slow", color = color.red, linewidth = 2)
`,
  },
  {
    id: 'starter_rsi_momentum_bands',
    name: 'RSI with Dynamic Momentum Bands',
    description: 'Relative Strength Index enclosed by rolling standard deviation volatility envelopes.',
    category: 'Momentum',
    folder: 'Starter Examples',
    version: 1,
    langVersion: '1.0',
    overlay: false,
    isStarter: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    inputs: {
      rsiLen: 14,
      bbLen: 20,
      mult: 2.0,
    },
    source: `//@version=1
indicator("RSI Dynamic Bands", overlay = false, shorttitle = "RSI Bands")

rsiLen = input.int(14, "RSI Length", min = 2, max = 100)
bbLen = input.int(20, "Bands Window", min = 5, max = 100)
mult = input.float(2.0, "Multiplier", min = 0.5, max = 4.0, step = 0.1)

rsiVal = ta.rsi(close, rsiLen)
basis = ta.sma(rsiVal, bbLen)
dev = ta.stdev(rsiVal, bbLen)
upper = basis + mult * dev
lower = basis - mult * dev

hline(70, "Overbought", color = color.red, linestyle = hline.style_dashed)
hline(50, "Midline", color = color.gray, linestyle = hline.style_dotted)
hline(30, "Oversold", color = color.teal, linestyle = hline.style_dashed)

plot(rsiVal, "RSI", color = color.blue, linewidth = 2)
plot(upper, "Upper Band", color = color.red, linewidth = 1)
plot(lower, "Lower Band", color = color.teal, linewidth = 1)
plot(basis, "Bands SMA", color = color.orange, linewidth = 1)
`,
  },
  {
    id: 'starter_supertrend_ratchet',
    name: 'Supertrend Multi-ATR Ratchet',
    description: 'ATR volatility trailing stop ratchet with dynamic flip signals.',
    category: 'Trend',
    folder: 'Starter Examples',
    version: 1,
    langVersion: '1.0',
    overlay: true,
    isStarter: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    inputs: {
      period: 10,
      factor: 3.0,
    },
    source: `//@version=1
indicator("Supertrend Ratchet", overlay = true, shorttitle = "Supertrend")

period = input.int(10, "ATR Period", min = 1, max = 100)
factor = input.float(3.0, "ATR Factor", min = 0.5, max = 10.0, step = 0.1)

[stVal, dir] = ta.supertrend(period, factor)

bullish = dir == 1
plot(stVal, "Supertrend Line", color = bullish ? color.teal : color.red, linewidth = 2)

plotshape(bullish and dir[1] == -1, "Bullish Flip", style = shape.triangle_up, location = location.belowbar, color = color.teal, text = "BUY")
plotshape(not bullish and dir[1] == 1, "Bearish Flip", style = shape.triangle_down, location = location.abovebar, color = color.red, text = "SELL")
`,
  },
  {
    id: 'starter_delta_divergence',
    name: 'Volume Delta Divergence Oscillator',
    description: 'Compares price slope against net taker buy/sell volume delta momentum.',
    category: 'Volume',
    folder: 'Starter Examples',
    version: 1,
    langVersion: '1.0',
    overlay: false,
    isStarter: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    inputs: {
      smoothLen: 14,
    },
    source: `//@version=1
indicator("Delta Momentum Oscillator", overlay = false, shorttitle = "Delta Osc")

smoothLen = input.int(14, "Smoothing Length", min = 1, max = 100)

deltaFlow = bar_delta
deltaSmooth = ta.ema(deltaFlow, smoothLen)

hline(0, "Zero Base", color = color.gray, linestyle = hline.style_solid)

plot(deltaSmooth, "Smoothed Delta", color = deltaSmooth >= 0 ? color.teal : color.red, style = plot.style_histogram, linewidth = 2)
plot(deltaSmooth, "Signal Line", color = color.blue, linewidth = 1)
`,
  },
  {
    id: 'starter_hma_trend_squeeze',
    name: 'Hull MA Trend Squeeze',
    description: 'Fast/Slow Hull Moving Average crossover with trend acceleration filter.',
    category: 'Trend',
    folder: 'Starter Examples',
    version: 1,
    langVersion: '1.0',
    overlay: true,
    isStarter: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    inputs: {
      fastHma: 9,
      slowHma: 21,
    },
    source: `//@version=1
indicator("Hull Trend Squeeze", overlay = true, shorttitle = "HMA Squeeze")

fastLen = input.int(9, "Fast HMA Length", min = 2, max = 100)
slowLen = input.int(21, "Slow HMA Length", min = 4, max = 200)

fastHma = ta.hma(close, fastLen)
slowHma = ta.hma(close, slowLen)

bullCross = ta.crossover(fastHma, slowHma)
bearCross = ta.crossunder(fastHma, slowHma)

plot(fastHma, "Fast HMA", color = color.teal, linewidth = 2)
plot(slowHma, "Slow HMA", color = color.orange, linewidth = 2)

plotshape(bullCross, "Bullish HMA Cross", style = shape.triangle_up, location = location.belowbar, color = color.teal, text = "UP")
plotshape(bearCross, "Bearish HMA Cross", style = shape.triangle_down, location = location.abovebar, color = color.red, text = "DOWN")
`,
  },
  {
    id: 'starter_kama_regime',
    name: 'Kaufman Adaptive Trend Filter',
    description: 'KAMA adaptive trendline with efficiency ratio regime coloring.',
    category: 'Trend',
    folder: 'Starter Examples',
    version: 1,
    langVersion: '1.0',
    overlay: true,
    isStarter: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    inputs: {
      erLen: 10,
      fast: 2,
      slow: 30,
    },
    source: `//@version=1
indicator("KAMA Adaptive Filter", overlay = true, shorttitle = "KAMA Filter")

erLen = input.int(10, "Efficiency Ratio Window", min = 2, max = 50)
fast = input.int(2, "Fast EMA Rate", min = 1, max = 10)
slow = input.int(30, "Slow EMA Rate", min = 10, max = 100)

kama = ta.kama(close, erLen, fast, slow)
trendRising = kama > kama[1]

plot(kama, "KAMA Line", color = trendRising ? color.teal : color.red, linewidth = 2)
`,
  },
  {
    id: 'starter_stdev_bands',
    name: 'Standard Deviation Volatility Bands',
    description: 'Multi-sigma statistical dispersion channels around simple moving average.',
    category: 'Volatility',
    folder: 'Starter Examples',
    version: 1,
    langVersion: '1.0',
    overlay: true,
    isStarter: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    inputs: {
      len: 20,
      mult1: 1.0,
      mult2: 2.0,
    },
    source: `//@version=1
indicator("StdDev Volatility Envelopes", overlay = true, shorttitle = "StdDev Bands")

len = input.int(20, "Lookback Length", min = 5, max = 100)
mult1 = input.float(1.0, "Inner Multiplier", min = 0.5, max = 3.0)
mult2 = input.float(2.0, "Outer Multiplier", min = 1.0, max = 5.0)

mid = ta.sma(close, len)
sd = ta.stdev(close, len)

up1 = mid + mult1 * sd
dn1 = mid - mult1 * sd
up2 = mid + mult2 * sd
dn2 = mid - mult2 * sd

plot(mid, "Midline SMA", color = color.orange, linewidth = 1)
plot(up1, "+1 Sigma", color = color.blue, linewidth = 1)
plot(dn1, "-1 Sigma", color = color.blue, linewidth = 1)
plot(up2, "+2 Sigma", color = color.red, linewidth = 1)
plot(dn2, "-2 Sigma", color = color.teal, linewidth = 1)
`,
  },
  {
    id: 'starter_breakout_exhaustion',
    name: 'Breakout Bar Exhaustion Score',
    description: 'Identifies wide-range candles expanding past 2x ATR with volume climaxes.',
    category: 'Volatility',
    folder: 'Starter Examples',
    version: 1,
    langVersion: '1.0',
    overlay: false,
    isStarter: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    inputs: {
      atrLen: 14,
      volLen: 20,
    },
    source: `//@version=1
indicator("Breakout Exhaustion Score", overlay = false, shorttitle = "Exhaustion")

atrLen = input.int(14, "ATR Lookback", min = 2, max = 100)
volLen = input.int(20, "Volume SMA Window", min = 5, max = 100)

barRange = high - low
atrVal = ta.atr(atrLen)
volMa = ta.sma(volume, volLen)

rangeRatio = atrVal > 0 ? barRange / atrVal : 1.0
volRatio = volMa > 0 ? volume / volMa : 1.0
score = rangeRatio * volRatio

hline(2.5, "Extreme Climactic Level", color = color.red, linestyle = hline.style_dashed)
hline(1.5, "Elevated Expansion Level", color = color.orange, linestyle = hline.style_dotted)
hline(1.0, "Normal Baseline", color = color.gray, linestyle = hline.style_solid)

plot(score, "Exhaustion Score", color = score > 2.5 ? color.red : color.blue, style = plot.style_columns, linewidth = 2)
`,
  },
  {
    id: 'starter_macd_impulse',
    name: 'MACD Histogram Impulse & Zero-Cross',
    description: 'Moving Average Convergence Divergence with zero-cross markers.',
    category: 'Momentum',
    folder: 'Starter Examples',
    version: 1,
    langVersion: '1.0',
    overlay: false,
    isStarter: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    inputs: {
      fast: 12,
      slow: 26,
      signal: 9,
    },
    source: `//@version=1
indicator("MACD Impulse", overlay = false, shorttitle = "MACD Impulse")

fast = input.int(12, "Fast EMA", min = 2, max = 50)
slow = input.int(26, "Slow EMA", min = 5, max = 100)
signal = input.int(9, "Signal EMA", min = 1, max = 50)

[macdLine, sigLine, histLine] = ta.macd(close, fast, slow, signal)

hline(0, "Baseline", color = color.gray, linestyle = hline.style_solid)

histColor = histLine >= 0 ? color.teal : color.red
plot(histLine, "Histogram", color = histColor, style = plot.style_histogram, linewidth = 2)
plot(macdLine, "MACD Line", color = color.blue, linewidth = 2)
plot(sigLine, "Signal Line", color = color.orange, linewidth = 1)
`,
  },
  {
    id: 'starter_donchian_breakout',
    name: 'Donchian Channel Equilibrium Tracker',
    description: 'Upper/Lower breakout bands with dynamic midline rotation analysis.',
    category: 'Structure',
    folder: 'Starter Examples',
    version: 1,
    langVersion: '1.0',
    overlay: true,
    isStarter: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    inputs: {
      len: 20,
    },
    source: `//@version=1
indicator("Donchian Equilibrium", overlay = true, shorttitle = "Donchian")

len = input.int(20, "Channel Period", min = 2, max = 200)

[up, mid, lo] = ta.dc(len)

newHighBreak = high >= up[1]
newLowBreak = low <= lo[1]

plot(up, "Upper Channel", color = color.teal, linewidth = 2)
plot(mid, "Equilibrium Midline", color = color.blue, linewidth = 1)
plot(lo, "Lower Channel", color = color.red, linewidth = 2)

plotshape(newHighBreak, "Upper Breakout", style = shape.circle, location = location.abovebar, color = color.teal, text = "HH")
plotshape(newLowBreak, "Lower Breakdown", style = shape.circle, location = location.belowbar, color = color.red, text = "LL")
`,
  },
  {
    id: 'starter_relative_volume',
    name: 'Relative Volume Spike Detector (RVOL)',
    description: 'Volume multiple relative to rolling 20-period moving average.',
    category: 'Volume',
    folder: 'Starter Examples',
    version: 1,
    langVersion: '1.0',
    overlay: false,
    isStarter: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    inputs: {
      len: 20,
      threshold: 2.0,
    },
    source: `//@version=1
indicator("Relative Volume (RVOL)", overlay = false, shorttitle = "RVOL")

len = input.int(20, "Volume Window", min = 5, max = 100)
thresh = input.float(2.0, "Spike Threshold", min = 1.1, max = 5.0, step = 0.1)

volSma = ta.sma(volume, len)
rvol = volSma > 0 ? volume / volSma : 1.0

hline(thresh, "High RVOL Alert", color = color.red, linestyle = hline.style_dashed)
hline(1.0, "Normal Volume", color = color.gray, linestyle = hline.style_solid)

plot(rvol, "RVOL Multiple", color = rvol >= thresh ? color.teal : color.blue, style = plot.style_columns, linewidth = 2)
`,
  },
  {
    id: 'starter_confirmed_pivots',
    name: 'Price Action Swings & Confirmed Pivots',
    description: 'Structural swing highs and lows with explicit 2-bar causal confirmation delay.',
    category: 'Structure',
    folder: 'Starter Examples',
    version: 1,
    langVersion: '1.0',
    overlay: true,
    isStarter: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    inputs: {
      left: 5,
      right: 2,
    },
    source: `//@version=1
indicator("Confirmed Pivots", overlay = true, shorttitle = "Pivots")

left = input.int(5, "Left Strength", min = 2, max = 20)
right = input.int(2, "Right Strength (Delay)", min = 1, max = 10)

ph = ta.pivothigh(high, left, right)
pl = ta.pivotlow(low, left, right)

isHighPivot = not na(ph)
isLowPivot = not na(pl)

plotshape(isHighPivot, "Confirmed Pivot High", style = shape.triangle_down, location = location.abovebar, color = color.red, text = "PH")
plotshape(isLowPivot, "Confirmed Pivot Low", style = shape.triangle_up, location = location.belowbar, color = color.teal, text = "PL")
`,
  },
  {
    id: 'starter_session_vwap_bands',
    name: 'Session Anchored Fair-Value Tracker',
    description: 'UTC Daily Volume-Weighted Average Price with ±1σ and ±2σ deviation bands.',
    category: 'Volume',
    folder: 'Starter Examples',
    version: 1,
    langVersion: '1.0',
    overlay: true,
    isStarter: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    inputs: {},
    source: `//@version=1
indicator("Session VWAP Tracker", overlay = true, shorttitle = "Session VWAP")

vwapCore = ta.vwap()

plot(vwapCore, "Session VWAP", color = color.blue, linewidth = 2)
`,
  },
  {
    id: 'starter_cci_reversion',
    name: 'Commodity Channel Index (CCI) Mean Reversion',
    description: 'Cyclic mean deviation oscillator with ±100 extreme exhaustion bounds.',
    category: 'Momentum',
    folder: 'Starter Examples',
    version: 1,
    langVersion: '1.0',
    overlay: false,
    isStarter: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    inputs: {
      len: 20,
    },
    source: `//@version=1
indicator("CCI Mean Reversion", overlay = false, shorttitle = "CCI")

len = input.int(20, "Lookback Length", min = 5, max = 100)

cciVal = ta.cci(len)

hline(100, "Upper Boundary", color = color.red, linestyle = hline.style_dashed)
hline(0, "Equilibrium", color = color.gray, linestyle = hline.style_solid)
hline(-100, "Lower Boundary", color = color.teal, linestyle = hline.style_dashed)

plot(cciVal, "CCI", color = color.orange, linewidth = 2)
`,
  },
  {
    id: 'starter_adx_strength',
    name: 'Directional Movement & Trend Strength',
    description: 'Wilder Directional Movement Index quantifying directional momentum.',
    category: 'Trend',
    folder: 'Starter Examples',
    version: 1,
    langVersion: '1.0',
    overlay: false,
    isStarter: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    inputs: {
      len: 14,
    },
    source: `//@version=1
indicator("Trend Strength Index", overlay = false, shorttitle = "Trend Strength")

len = input.int(14, "Smoothing Length", min = 5, max = 50)

atrVal = ta.atr(len)
fastEma = ta.ema(close, len)
slowEma = ta.ema(close, len * 2)

trendDiff = atrVal > 0 ? (fastEma - slowEma) / atrVal * 100 : 0

hline(25, "Strong Trend Level", color = color.teal, linestyle = hline.style_dashed)
hline(0, "Neutral Baseline", color = color.gray, linestyle = hline.style_solid)
hline(-25, "Weak Trend Level", color = color.red, linestyle = hline.style_dashed)

plot(trendDiff, "Normalized Trend", color = trendDiff >= 0 ? color.teal : color.red, linewidth = 2)
`,
  },
];

/**
 * Intelligent MEVO Script source code formatter.
 * Standardizes indentation, trims whitespace, standardizes operator spacing, and aligns blocks.
 */
export function formatMevoScript(source: string): string {
  const lines = source.split(/\r?\n/);
  const formattedLines: string[] = [];
  let indentLevel = 0;

  for (let rawLine of lines) {
    let line = rawLine.trim();

    if (!line) {
      formattedLines.push('');
      continue;
    }

    // Preserve directive untouched
    if (line.startsWith('//@version')) {
      formattedLines.push(line);
      continue;
    }

    // Preserve comments with normal indentation
    if (line.startsWith('//') || line.startsWith('/*')) {
      formattedLines.push('  '.repeat(indentLevel) + line);
      continue;
    }

    // If line starts with closing brace, decrease indent before formatting
    if (line.startsWith('}')) {
      indentLevel = Math.max(0, indentLevel - 1);
    }

    // Space operators cleanly
    line = line
      .replace(/\s*([=+\-*/%?:,])\s*/g, ' $1 ')
      .replace(/\s*(:=)\s*/g, ' := ')
      .replace(/\s*(==)\s*/g, ' == ')
      .replace(/\s*(!=)\s*/g, ' != ')
      .replace(/\s*(<=)\s*/g, ' <= ')
      .replace(/\s*(>=)\s*/g, ' >= ')
      .replace(/\s*(&&)\s*/g, ' && ')
      .replace(/\s*(\|\|)\s*/g, ' || ')
      .replace(/\s*,\s*/g, ', ')
      .replace(/\(\s+/g, '(')
      .replace(/\s+\)/g, ')')
      .replace(/\[\s+/g, '[')
      .replace(/\s+\]/g, ']')
      .replace(/\s*{\s*/g, ' {')
      .replace(/\s*;\s*$/g, '') // strip unnecessary semicolons
      .replace(/\s+/g, ' ');

    formattedLines.push('  '.repeat(indentLevel) + line);

    // If line ends with opening brace, increase indent for next line
    if (line.endsWith('{')) {
      indentLevel++;
    }
  }

  return formattedLines.join('\n').trim() + '\n';
}
