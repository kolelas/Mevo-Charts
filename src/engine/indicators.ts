import type { Bar, IndicatorMeta, TpoProfileResult, VolumeProfileBin, VolumeProfileResult } from '../types/mevo.ts';
import { hashStr, seededRandom } from './marketData.ts';

export const IND_CATALOG: IndicatorMeta[] = [
  {
    id: 'ema',
    name: 'EMA',
    full: 'Exponential Moving Average',
    cat: 'Trend',
    overlay: true,
    period: 20,
    color: '#2563EB',
    spec: {
      formula: 'EMA_t = α · C_t + (1 - α) · EMA_{t-1}, α = 2 / (N + 1)',
      calculation: 'Seeded cleanly on initial valid window, then recursive exponential weighting with smoothing factor α = 2/(N+1).',
      parameters: [{ name: 'period', defaultValue: 20, description: 'Lookback smoothing window N >= 2' }],
      outputs: ['ema'],
      rendering: 'Continuous price-pane line overlay',
      historicalBehavior: 'Deterministic recursive decay; no look-ahead bias.',
      realtimeBehavior: 'Updates on current unclosed close and locks on bar finalize (k.x=true).',
      errorHandling: 'Returns null while index < period - 1 or input length < period.',
    },
  },
  {
    id: 'sma',
    name: 'SMA',
    full: 'Simple Moving Average',
    cat: 'Trend',
    overlay: true,
    period: 50,
    color: '#7FA8D9',
    spec: {
      formula: 'SMA_t = (1/N) · Σ_{i=0}^{N-1} C_{t-i}',
      calculation: 'O(n) sliding-window arithmetic mean across last N closes.',
      parameters: [{ name: 'period', defaultValue: 50, description: 'Window length N >= 2' }],
      outputs: ['sma'],
      rendering: 'Continuous price-pane line overlay',
      historicalBehavior: 'Zero lag compensation; equal weight per bar in window.',
      realtimeBehavior: 'Recalculates last point from active bar close without mutating past bars.',
      errorHandling: 'Returns null for indices < period - 1.',
    },
  },
  {
    id: 'wma',
    name: 'WMA',
    full: 'Weighted Moving Average',
    cat: 'Trend',
    overlay: true,
    period: 21,
    color: '#B48EAD',
    spec: {
      formula: 'WMA_t = Σ_{k=1}^{N} k · C_{t-N+k} / (N(N+1)/2)',
      calculation: 'Linearly increasing weights from oldest (1) to newest (N) close in window.',
      parameters: [{ name: 'period', defaultValue: 21, description: 'Lookback length N >= 2' }],
      outputs: ['wma'],
      rendering: 'Continuous price-pane line overlay',
      historicalBehavior: 'Finite-impulse response; unaffected by bars older than N.',
      realtimeBehavior: 'Re-evaluates trailing bar only; non-repainting on closed bars.',
      errorHandling: 'Returns null while index < period - 1.',
    },
  },
  {
    id: 'hma',
    name: 'HMA',
    full: 'Hull Moving Average',
    cat: 'Trend',
    overlay: true,
    period: 16,
    color: '#88C0D0',
    spec: {
      formula: 'HMA(N) = WMA(2 · WMA(N/2) - WMA(N), floor(sqrt(N)))',
      calculation: 'Combines fast/slow WMAs to cancel lag, then smooths difference via sqrt(N) WMA.',
      parameters: [{ name: 'period', defaultValue: 16, description: 'Base period N >= 4' }],
      outputs: ['hma'],
      rendering: 'Continuous price-pane line overlay',
      historicalBehavior: 'Strict causal calculation; may overshoot sharp reversals.',
      realtimeBehavior: 'Recalculates trailing bar only.',
      errorHandling: 'Requires N + floor(sqrt(N)) bars before emitting values.',
    },
  },
  {
    id: 'kama',
    name: 'KAMA',
    full: 'Kaufman Adaptive Moving Average',
    cat: 'Trend',
    overlay: true,
    period: 10,
    color: '#F59E0B',
    spec: {
      formula: 'ER = |C_t - C_{t-N}| / Σ|C_i - C_{i-1}|; SC = [ER·(f - s) + s]^2; KAMA_t = KAMA_{t-1} + SC·(C_t - KAMA_{t-1})',
      calculation: 'Adapts smoothing speed automatically using Efficiency Ratio (ER) between fast EMA(2) and slow EMA(30).',
      parameters: [{ name: 'period', defaultValue: 10, description: 'Efficiency Ratio window N' }],
      outputs: ['kama'],
      rendering: 'Adaptive price-pane trend curve',
      historicalBehavior: 'Flattens in noise/chop; tracks tight during directional expansion.',
      realtimeBehavior: 'Updates trailing point monotonically from prior closed KAMA.',
      errorHandling: 'Guards zero-volatility ER division cleanly (ER = 0 -> slowest smoothing).',
    },
  },
  {
    id: 'vwap',
    name: 'VWAP',
    full: 'Session VWAP (±1σ/±2σ Bands)',
    cat: 'Volume',
    overlay: true,
    period: 0,
    color: '#60A5FA',
    spec: {
      formula: 'VWAP = Σ(TP_i · V_i) / Σ(V_i), reset when UTC date changes; σ = sqrt(Σ V_i (TP_i - VWAP)^2 / Σ V_i)',
      calculation: 'Resets cumulative price-volume numerator and volume denominator cleanly at 00:00 UTC session boundaries, with volume-weighted standard deviation bands (±1σ, ±2σ).',
      parameters: [{ name: 'period', defaultValue: 0, description: 'Session-anchored (UTC daily reset)' }],
      outputs: ['vwap', 'upper1', 'lower1', 'upper2', 'lower2'],
      rendering: 'Dashed VWAP core with translucent ±1σ / ±2σ institutional execution envelopes',
      historicalBehavior: 'Session resets prevent cross-day drift error.',
      realtimeBehavior: 'Accumulates live bar typical price and volume snapshot without double counting.',
      errorHandling: 'Falls back cleanly to TP when cumulative session volume equals 0.',
    },
  },
  {
    id: 'avwap',
    name: 'Anchored VWAP',
    full: 'Anchored VWAP (Swing Low Anchor)',
    cat: 'Volume',
    overlay: true,
    period: 60,
    color: '#38BDF8',
    spec: {
      formula: 'AVWAP_t = Σ_{i=anchor}^{t} (TP_i · V_i) / Σ_{i=anchor}^{t} V_i',
      calculation: 'Automatically anchors to the lowest structural low within the lookback window (or user-selected anchorTime / anchorMode) and accumulates volume-weighted fair value forward.',
      parameters: [
        { name: 'period', defaultValue: 60, description: 'Lookback window to locate structural anchor low/high' },
        { name: 'anchorMode', defaultValue: 'swing-low', description: 'swing-low, swing-high, or custom timestamp' },
      ],
      outputs: ['avwap'],
      rendering: 'Cyan dotted execution curve with anchor candle marker',
      historicalBehavior: 'Null prior to anchor index; strictly causal forward accumulation.',
      realtimeBehavior: 'Re-anchors only if a new extreme forms within the lookback window or locked anchorTime is set.',
      errorHandling: 'Returns null/N/A if bars are empty or explicit anchorTime lies beyond loaded data.',
    },
  },
  {
    id: 'bb',
    name: 'Bollinger Bands',
    full: 'Bollinger Bands (20, 2)',
    cat: 'Volatility',
    overlay: true,
    period: 20,
    color: '#6380A6',
    spec: {
      formula: 'Mid = SMA(C, N); Upper/Lower = Mid ± k · sqrt(Σ(C_i - Mid)^2 / N)',
      calculation: 'Population standard deviation envelope around rolling SMA(N).',
      parameters: [{ name: 'period', defaultValue: 20, description: 'SMA and σ window N' }],
      outputs: ['mid', 'up', 'dn'],
      rendering: 'Upper, midline, and lower price envelopes',
      historicalBehavior: 'Zero look-ahead bias.',
      realtimeBehavior: 'Live bar updates envelope width incrementally.',
      errorHandling: 'Returns null for indices < period - 1.',
    },
  },
  {
    id: 'kc',
    name: 'Keltner Channels',
    full: 'Keltner Channels (20, 1.5)',
    cat: 'Volatility',
    overlay: true,
    period: 20,
    color: '#5E9B95',
    spec: {
      formula: 'Mid = EMA(C, N); Upper/Lower = Mid ± 1.5 · ATR(14)',
      calculation: 'Wilder ATR envelope centered on EMA(N) for squeeze comparison against Bollinger Bands.',
      parameters: [{ name: 'period', defaultValue: 20, description: 'Centerline EMA period N' }],
      outputs: ['mid', 'up', 'dn'],
      rendering: 'Dashed upper and lower ATR envelopes',
      historicalBehavior: 'Causal ATR and EMA warmup.',
      realtimeBehavior: 'Tracks true range expansion on forming bar.',
      errorHandling: 'Returns null until both EMA(N) and ATR(14) are warmed.',
    },
  },
  {
    id: 'dc',
    name: 'Donchian Channels',
    full: 'Donchian Channels (20)',
    cat: 'Volatility',
    overlay: true,
    period: 20,
    color: '#818CF8',
    spec: {
      formula: 'Upper = max(H_{t-N+1..t}); Lower = min(L_{t-N+1..t}); Mid = (Upper + Lower)/2',
      calculation: 'Rolling highest high, lowest low, and equilibrium midpoint over N periods.',
      parameters: [{ name: 'period', defaultValue: 20, description: 'Breakout channel length N' }],
      outputs: ['upper', 'mid', 'lower'],
      rendering: 'Stepwise breakout envelope lines on price pane',
      historicalBehavior: 'Exact window extrema; non-repainting.',
      realtimeBehavior: 'Updates upper/lower if live candle sets new rolling extreme.',
      errorHandling: 'Null while index < period - 1.',
    },
  },
  {
    id: 'supertrend',
    name: 'Supertrend',
    full: 'Supertrend (10, 3)',
    cat: 'Trend',
    overlay: true,
    period: 10,
    color: '#2EC4B6',
    spec: {
      formula: 'BasicUp = HL2 + m·ATR(N); BasicDn = HL2 - m·ATR(N); Ratchet bands flip on Close cross',
      calculation: 'ATR trailing stop ratchet using Wilder ATR(N) and multiplier 3.0.',
      parameters: [{ name: 'period', defaultValue: 10, description: 'ATR period N' }],
      outputs: ['st', 'dir'],
      rendering: 'Bi-color trailing trend step line (teal bullish / coral bearish)',
      historicalBehavior: 'Strict close-based flip confirmation prevents mid-bar ghost flips after bar close.',
      realtimeBehavior: 'Trailing flip on unclosed bar can revert until k.x=true bar close.',
      errorHandling: 'Null during initial ATR warmup.',
    },
  },
  {
    id: 'ichimoku',
    name: 'Ichimoku',
    full: 'Ichimoku Cloud (9, 26, 52)',
    cat: 'Structure',
    overlay: true,
    period: 26,
    color: '#8FBCBB',
    spec: {
      formula: 'Tenkan = midpoint(9), Kijun = midpoint(26), SpanA = (Tenkan+Kijun)/2, SpanB = midpoint(52)',
      calculation: 'Midpoint equilibrium system visualizing trend balance and dynamic support clouds.',
      parameters: [{ name: 'period', defaultValue: 26, description: 'Kijun base period' }],
      outputs: ['conv', 'base', 'spanA', 'spanB'],
      rendering: 'Conversion/Base lines + translucent SpanA/SpanB cloud fill',
      historicalBehavior: 'Plotted at exact causal indices to prevent visual forward-shift confusion.',
      realtimeBehavior: 'Updates equilibrium midpoints on forming highs/lows.',
      errorHandling: 'Null until each component window warms up.',
    },
  },
  {
    id: 'pivots',
    name: 'Pivot Points',
    full: 'Floor Pivot Levels (PP/R1/S1)',
    cat: 'Structure',
    overlay: true,
    period: 24,
    color: '#9AA5B4',
    spec: {
      formula: 'PP = (H + L + C)/3; R1 = 2·PP - L; S1 = 2·PP - H',
      calculation: 'Computed strictly over the preceding completed aligned block window (excluding the active forming block for non-repainting stability).',
      parameters: [{ name: 'period', defaultValue: 24, description: 'Completed reference block length' }],
      outputs: ['pp', 'r1', 's1'],
      rendering: 'Horizontal dashed structural levels with PP/R1/S1 labels on price pane',
      historicalBehavior: 'Uses prior completed aligned block rather than current or forward bars.',
      realtimeBehavior: 'Static across the entire active block; rolls only when a new block begins.',
      errorHandling: 'Returns null/N/A until at least period + 1 bars exist.',
    },
  },
  {
    id: 'structure',
    name: 'Market Structure',
    full: 'SMC Structure (BOS / CHoCH / FVG)',
    cat: 'Structure',
    overlay: true,
    period: 3,
    color: '#F59E0B',
    spec: {
      formula: 'Causal Fractal Pivot(L=R=k) confirmed after k closed bars + Close break of prior opposing Swing -> BOS / CHoCH + 3-bar FVG imbalance',
      calculation: 'Requires R right-side bars strictly before declaring a swing pivot (causal zero-lookahead confirmation). Marks Break of Structure (BOS), Change of Character (CHoCH), and unmitigated Fair Value Gaps.',
      parameters: [{ name: 'period', defaultValue: 3, description: 'Pivot left/right confirmation radius' }],
      outputs: ['swings', 'events', 'fvgs'],
      rendering: 'Canvas structure tags (BOS/CHoCH), broken level segments, and subtle FVG boxes',
      historicalBehavior: 'Pivot point is confirmed only at bar i+R to guarantee zero future-peek.',
      realtimeBehavior: 'Evaluated on closed bars up to last completed bar.',
      errorHandling: 'Requires minimum 2*R+3 bars; skips flat/zero-range FVG noise.',
    },
  },
  {
    id: 'rsi',
    name: 'RSI',
    full: 'Relative Strength Index',
    cat: 'Momentum',
    overlay: false,
    period: 14,
    color: '#2563EB',
    spec: {
      formula: 'RSI = 100 - 100 / (1 + AvgGain_RMA / AvgLoss_RMA)',
      calculation: 'Wilder smoothed moving average (RMA) of positive vs negative close deltas.',
      parameters: [{ name: 'period', defaultValue: 14, description: 'Wilder smoothing period N' }],
      outputs: ['rsi'],
      rendering: 'Sub-pane oscillator (0–100) with 30/70 reference lines',
      historicalBehavior: 'Exact Wilder seeding over first N differences.',
      realtimeBehavior: 'Updates trailing point monotonically from previous closed RMA state.',
      errorHandling: 'Returns 100 if AvgLoss === 0; 50 if both 0; null while i < N.',
    },
  },
  {
    id: 'macd',
    name: 'MACD',
    full: 'MACD (12, 26, 9)',
    cat: 'Momentum',
    overlay: false,
    period: 12,
    color: '#2EC4B6',
    spec: {
      formula: 'MACD = EMA(12) - EMA(26); Signal = EMA(MACD, 9); Hist = MACD - Signal',
      calculation: 'Two-speed exponential momentum spread with 9-period signal line and histogram.',
      parameters: [{ name: 'period', defaultValue: 12, description: 'Fast EMA period (slow=26, signal=9)' }],
      outputs: ['macd', 'sig', 'hist'],
      rendering: 'Sub-pane line + signal + histogram bars around zero baseline',
      historicalBehavior: 'Causal EMA cascade; stabilizes after ~50 bars.',
      realtimeBehavior: 'Tracks live close momentum.',
      errorHandling: 'Null during EMA26 & Signal9 warmup.',
    },
  },
  {
    id: 'cci',
    name: 'CCI',
    full: 'Commodity Channel Index',
    cat: 'Momentum',
    overlay: false,
    period: 20,
    color: '#A3BE8C',
    spec: {
      formula: 'CCI = (TP - SMA(TP, N)) / (0.015 · MeanDeviation(TP, N))',
      calculation: 'Lambert scaling constant 0.015 keeps ~75% of cyclic observations within ±100.',
      parameters: [{ name: 'period', defaultValue: 20, description: 'Typical price lookback window N' }],
      outputs: ['cci'],
      rendering: 'Sub-pane unbounded oscillator (±100 bands)',
      historicalBehavior: 'Deterministic rolling window.',
      realtimeBehavior: 'Updates trailing value from live bar typical price.',
      errorHandling: 'Returns 0 if MeanDeviation === 0.',
    },
  },
  {
    id: 'adx',
    name: 'ADX',
    full: 'Average Directional Index',
    cat: 'Trend',
    overlay: false,
    period: 14,
    color: '#E2A856',
    spec: {
      formula: '+DI = 100·RMA(+DM)/RMA(TR); -DI = 100·RMA(-DM)/RMA(TR); ADX = RMA(100·|+DI - -DI|/(+DI + -DI))',
      calculation: 'Wilder directional movement smoothing separating trend intensity (ADX) from direction (+DI/-DI).',
      parameters: [{ name: 'period', defaultValue: 14, description: 'Wilder period N' }],
      outputs: ['adx', 'pdi', 'mdi'],
      rendering: 'Sub-pane ADX + teal +DI + coral -DI lines',
      historicalBehavior: 'Requires 2*N bars for full ADX convergence.',
      realtimeBehavior: 'Updates from latest True Range and Directional Movement.',
      errorHandling: 'Guards zero True Range / zero DI sum.',
    },
  },
  {
    id: 'atr',
    name: 'ATR',
    full: 'Average True Range (Wilder)',
    cat: 'Volatility',
    overlay: false,
    period: 14,
    color: '#B48EAD',
    spec: {
      formula: 'TR = max(H - L, |H - C_{t-1}|, |L - C_{t-1}|); ATR_t = (ATR_{t-1}·(N-1) + TR_t)/N',
      calculation: 'Standard Wilder RMA smoothing of True Range seeded with initial N-bar arithmetic mean.',
      parameters: [{ name: 'period', defaultValue: 14, description: 'Wilder ATR period N' }],
      outputs: ['atr'],
      rendering: 'Sub-pane volatility curve in quote currency units',
      historicalBehavior: 'Matches TradingView ta.atr() and MetaTrader iATR().',
      realtimeBehavior: 'Expands immediately if forming bar widens true range.',
      errorHandling: 'Returns null for i < period - 1.',
    },
  },
  {
    id: 'stoch',
    name: 'Stochastic',
    full: 'Stochastic Oscillator',
    cat: 'Momentum',
    overlay: false,
    period: 14,
    color: '#7FA8D9',
    spec: {
      formula: '%K = 100 · (C - LowestLow(N)) / (HighestHigh(N) - LowestLow(N))',
      calculation: 'Normalized close placement within rolling N-bar high-low range.',
      parameters: [{ name: 'period', defaultValue: 14, description: 'Lookback range length N' }],
      outputs: ['k'],
      rendering: 'Sub-pane oscillator (0–100)',
      historicalBehavior: 'Bounded [0, 100].',
      realtimeBehavior: 'Live price updates %K inside active bar range.',
      errorHandling: 'Returns 50 if HighestHigh === LowestLow.',
    },
  },
  {
    id: 'obv',
    name: 'OBV',
    full: 'On-Balance Volume',
    cat: 'Volume',
    overlay: false,
    period: 0,
    color: '#2EC4B6',
    spec: {
      formula: 'OBV_t = OBV_{t-1} + sign(C_t - C_{t-1}) · V_t',
      calculation: 'Cumulative signed volume flow using primary market volume unit.',
      parameters: [{ name: 'period', defaultValue: 0, description: 'Cumulative series (no window)' }],
      outputs: ['obv'],
      rendering: 'Sub-pane cumulative volume trajectory',
      historicalBehavior: 'Path-dependent cumulative total from start of loaded window.',
      realtimeBehavior: 'Sign flips cleanly when forming close crosses previous close.',
      errorHandling: 'Starts at 0 on index 0.',
    },
  },
  {
    id: 'mfi',
    name: 'MFI',
    full: 'Money Flow Index',
    cat: 'Volume',
    overlay: false,
    period: 14,
    color: '#E05A5A',
    spec: {
      formula: 'MF = TP · V; MFI = 100 - 100 / (1 + PosMF(N) / NegMF(N))',
      calculation: 'Volume-weighted RSI equivalent using typical price direction.',
      parameters: [{ name: 'period', defaultValue: 14, description: 'Money flow summation window N' }],
      outputs: ['mfi'],
      rendering: 'Sub-pane oscillator (0–100)',
      historicalBehavior: 'Finite rolling window sum.',
      realtimeBehavior: 'Updates trailing typical price flow.',
      errorHandling: 'Returns 100 if NegMF === 0.',
    },
  },
  {
    id: 'cvd',
    name: 'CVD',
    full: 'Cumulative Volume Delta (Taker)',
    cat: 'Volume',
    overlay: false,
    period: 14,
    color: '#2EC4B6',
    spec: {
      formula: 'Delta_t = TakerBuyVol_t - SellerInitVol_t; CVD_t = sum(Delta_i) per reset session',
      calculation: 'Accumulates verified exchange taker-buy minus taker-sell volume across UTC daily or session resets with rolling MA.',
      parameters: [{ name: 'period', defaultValue: 14, description: 'CVD moving average smoothing window' }],
      outputs: ['cvd', 'cvdMa'],
      rendering: 'Sub-pane CVD trajectory + dashed CVD MA',
      historicalBehavior: 'Uses verified exchange taker columns or normalized aggTrades; never fabricated from candle closes.',
      realtimeBehavior: 'Updates continuously on incoming aggTrades or WebSocket kline taker-buy snapshot.',
      errorHandling: 'Displays UNAVAILABLE if taker provenance is missing or mixed across contract units.',
    },
  },
  {
    id: 'bardelta',
    name: 'Bar Delta',
    full: 'Bar Delta Histogram (Taker)',
    cat: 'Volume',
    overlay: false,
    period: 24,
    color: '#F59E0B',
    spec: {
      formula: 'Delta_t = TakerBuy_t - (TotalVol_t - TakerBuy_t)',
      calculation: 'Per-candle net aggressive order flow histogram highlighting Z-score spikes and anomalous delta bursts.',
      parameters: [{ name: 'period', defaultValue: 24, description: 'Z-score lookback window N' }],
      outputs: ['barDelta', 'deltaZScore'],
      rendering: 'Sub-pane zero-centered delta histogram with anomaly highlights',
      historicalBehavior: 'Strictly derived from verified exchange taker volume or normalized aggTrades.',
      realtimeBehavior: 'Updates live on forming candle without double-counting.',
      errorHandling: 'Displays UNAVAILABLE cleanly on unverified OHLCV files.',
    },
  },
];

export const IND_DESC: Record<string, { tag: string; date: string; desc: string }> = Object.fromEntries(
  IND_CATALOG.map((m) => [
    m.id,
    {
      tag: m.cat === 'Volume' ? 'Order flow' : m.cat,
      date: m.period === 0 ? 'Session' : 'Built-in',
      desc: m.spec?.calculation || m.full,
    },
  ])
);

const LEGACY_INDICATOR_ID_ALIASES: Record<string, string> = {
  donchian: 'dc',
};

/**
 * Canonicalizes legacy built-in indicator IDs (e.g. 'donchian' -> 'dc')
 * without modifying unknown or custom script IDs.
 */
export function normalizeIndicatorId(id: string): string {
  const trimmed = String(id || '').trim();
  const lower = trimmed.toLowerCase();
  return LEGACY_INDICATOR_ID_ALIASES[lower] || trimmed;
}

const INDICATOR_ALPHA_COLLATOR = new Intl.Collator('en', {
  sensitivity: 'base',
  numeric: true,
});

/**
 * Deterministically sorts built-in indicator catalogue entries A–Z by full display name,
 * using locale-aware case-insensitive comparison with canonical ID as tie-breaker.
 */
export function sortIndicatorsAlphabetically<T extends Pick<IndicatorMeta, 'id' | 'full'>>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    const byName = INDICATOR_ALPHA_COLLATOR.compare(a.full, b.full);
    if (byName !== 0) return byName;
    return INDICATOR_ALPHA_COLLATOR.compare(a.id, b.id);
  });
}

export interface SubPaneLayout {
  visibleCount: number;
  hiddenCount: number;
  eachSubH: number;
  totalSubH: number;
  mainH: number;
}

/**
 * Dynamically computes sub-pane heights for a given chart viewport height.
 * Allows more than 3 simultaneous sub-panes when vertical space permits while
 * keeping the main price pane legible and reporting exact overflow count honestly.
 */
export function computeSubPaneLayout(
  chartHeight: number,
  axisB: number,
  totalSubCount: number,
  paneGap = 4
): SubPaneLayout {
  const usableH = Math.max(60, chartHeight - axisB);
  if (totalSubCount <= 0) {
    return { visibleCount: 0, hiddenCount: 0, eachSubH: 0, totalSubH: 0, mainH: usableH };
  }

  const minMainH = Math.max(90, Math.floor(usableH * 0.38));
  const minSubH = 38;
  const maxSubTotalRatio = Math.floor(usableH * 0.58);
  const availableSubSpace = Math.max(0, Math.min(usableH - minMainH, maxSubTotalRatio));

  const maxPanesByHeight =
    availableSubSpace >= minSubH + paneGap
      ? Math.floor(availableSubSpace / (minSubH + paneGap))
      : 0;

  const visibleCount = Math.min(totalSubCount, maxPanesByHeight);
  const hiddenCount = Math.max(0, totalSubCount - visibleCount);

  if (visibleCount === 0) {
    return { visibleCount: 0, hiddenCount, eachSubH: 0, totalSubH: 0, mainH: usableH };
  }

  const targetTotalForPreferred = Math.max(
    visibleCount * (minSubH + paneGap),
    Math.min(availableSubSpace, Math.floor(usableH * Math.min(0.56, 0.24 + visibleCount * 0.08)))
  );
  const eachSubH = Math.min(
    84,
    Math.max(minSubH, Math.floor((targetTotalForPreferred - visibleCount * paneGap) / visibleCount))
  );
  const totalSubH = visibleCount * (eachSubH + paneGap);
  const mainH = Math.max(60, usableH - totalSubH);

  return { visibleCount, hiddenCount, eachSubH, totalSubH, mainH };
}

export function calcSMA(arr: number[], p: number): (number | null)[] {
  const out: (number | null)[] = new Array(arr.length).fill(null);
  if (p < 1 || arr.length < p) return out;
  let sum = 0;
  for (let i = 0; i < arr.length; i++) {
    sum += arr[i];
    if (i >= p) sum -= arr[i - p];
    if (i >= p - 1) out[i] = sum / p;
  }
  return out;
}

export function calcEMA(arr: (number | null)[], p: number): (number | null)[] {
  const out: (number | null)[] = new Array(arr.length).fill(null);
  if (p < 1 || arr.length === 0) return out;
  const k = 2 / (p + 1);
  let seedSum = 0;
  let seedCount = 0;
  let prev: number | null = null;
  for (let i = 0; i < arr.length; i++) {
    const val = arr[i];
    if (val == null || !Number.isFinite(val)) continue;
    if (prev == null) {
      seedSum += val;
      seedCount++;
      if (seedCount === p) {
        prev = seedSum / p;
        out[i] = prev;
      }
    } else {
      prev = val * k + prev * (1 - k);
      out[i] = prev;
    }
  }
  return out;
}

export function calcWMA(arr: number[], p: number): (number | null)[] {
  const out: (number | null)[] = new Array(arr.length).fill(null);
  if (p < 1 || arr.length < p) return out;
  const denom = (p * (p + 1)) / 2;
  for (let i = p - 1; i < arr.length; i++) {
    let s = 0;
    for (let j = 0; j < p; j++) s += arr[i - p + 1 + j] * (j + 1);
    out[i] = s / denom;
  }
  return out;
}

export function calcHMA(arr: number[], p: number): (number | null)[] {
  const out: (number | null)[] = new Array(arr.length).fill(null);
  if (p < 2 || arr.length < p) return out;
  const half = Math.max(1, Math.floor(p / 2));
  const sq = Math.max(1, Math.floor(Math.sqrt(p)));
  const w1 = calcWMA(arr, half);
  const w2 = calcWMA(arr, p);
  const diff = arr.map((_, i) => (w1[i] != null && w2[i] != null ? 2 * w1[i]! - w2[i]! : null));
  const denom = (sq * (sq + 1)) / 2;
  for (let i = 0; i < diff.length; i++) {
    if (i < p + sq - 2) continue;
    let ok = true;
    let s = 0;
    for (let j = 0; j < sq; j++) {
      const v = diff[i - sq + 1 + j];
      if (v == null) {
        ok = false;
        break;
      }
      s += v * (j + 1);
    }
    if (ok) out[i] = s / denom;
  }
  return out;
}

export function calcKAMA(closes: number[], erPeriod = 10, fast = 2, slow = 30): (number | null)[] {
  const out: (number | null)[] = new Array(closes.length).fill(null);
  if (closes.length <= erPeriod || erPeriod < 1) return out;
  const fastSC = 2 / (fast + 1);
  const slowSC = 2 / (slow + 1);
  let prev = closes[erPeriod - 1];
  out[erPeriod - 1] = prev;
  for (let i = erPeriod; i < closes.length; i++) {
    const change = Math.abs(closes[i] - closes[i - erPeriod]);
    let volatility = 0;
    for (let j = i - erPeriod + 1; j <= i; j++) {
      volatility += Math.abs(closes[j] - closes[j - 1]);
    }
    const er = volatility > 0 ? change / volatility : 0;
    const sc = Math.pow(er * (fastSC - slowSC) + slowSC, 2);
    prev = prev + sc * (closes[i] - prev);
    out[i] = prev;
  }
  return out;
}

/**
 * Standard Wilder's Average True Range (RMA smoothing seeded by initial SMA of TR).
 */
export function calcATR(bars: Bar[], p = 14): (number | null)[] {
  const out: (number | null)[] = new Array(bars.length).fill(null);
  if (p < 1 || bars.length < p) return out;
  const tr: number[] = new Array(bars.length);
  for (let i = 0; i < bars.length; i++) {
    if (i === 0) {
      tr[i] = bars[i].h - bars[i].l;
    } else {
      const pc = bars[i - 1].c;
      tr[i] = Math.max(bars[i].h - bars[i].l, Math.abs(bars[i].h - pc), Math.abs(bars[i].l - pc));
    }
  }
  let sum = 0;
  for (let i = 0; i < p; i++) sum += tr[i];
  let prev = sum / p;
  out[p - 1] = prev;
  for (let i = p; i < bars.length; i++) {
    prev = (prev * (p - 1) + tr[i]) / p;
    out[i] = prev;
  }
  return out;
}

export function calcRSI(closes: number[], p = 14): (number | null)[] {
  const out: (number | null)[] = new Array(closes.length).fill(null);
  if (p < 1 || closes.length <= p) return out;
  let ag = 0;
  let al = 0;
  for (let i = 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    const g = d > 0 ? d : 0;
    const l = d < 0 ? -d : 0;
    if (i <= p) {
      ag += g;
      al += l;
      if (i === p) {
        ag /= p;
        al /= p;
        out[i] = al === 0 ? (ag === 0 ? 50 : 100) : 100 - 100 / (1 + ag / al);
      }
    } else {
      ag = (ag * (p - 1) + g) / p;
      al = (al * (p - 1) + l) / p;
      out[i] = al === 0 ? (ag === 0 ? 50 : 100) : 100 - 100 / (1 + ag / al);
    }
  }
  return out;
}

export interface SessionVWAPResult {
  vwap: number[];
  upper1: number[];
  lower1: number[];
  upper2: number[];
  lower2: number[];
}

/**
 * Institutional Session VWAP with strict 00:00 UTC session boundary resets
 * and volume-weighted ±1σ / ±2σ standard deviation bands.
 */
export function calcSessionVWAP(bars: Bar[]): SessionVWAPResult {
  const vwap: number[] = [];
  const upper1: number[] = [];
  const lower1: number[] = [];
  const upper2: number[] = [];
  const lower2: number[] = [];

  let pv = 0;
  let pv2 = 0;
  let vv = 0;
  let currentDayKey: number | null = null;

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const dayKey = Math.floor(b.t / 86_400_000);
    if (currentDayKey === null || dayKey !== currentDayKey) {
      pv = 0;
      pv2 = 0;
      vv = 0;
      currentDayKey = dayKey;
    }
    const tp = (b.h + b.l + b.c) / 3;
    const vol = Math.max(0, b.v);
    pv += tp * vol;
    pv2 += tp * tp * vol;
    vv += vol;
    const v = vv > 0 ? pv / vv : tp;
    const variance = vv > 0 ? Math.max(0, pv2 / vv - v * v) : 0;
    const stdev = Math.sqrt(variance);
    vwap.push(v);
    upper1.push(v + stdev);
    lower1.push(v - stdev);
    upper2.push(v + stdev * 2);
    lower2.push(v - stdev * 2);
  }

  return { vwap, upper1, lower1, upper2, lower2 };
}

export function calcVWAP(bars: Bar[]): number[] {
  return calcSessionVWAP(bars).vwap;
}

export interface AnchoredVwapResolution {
  anchorIdx: number;
  anchorTime: number | null;
  anchorPrice: number | null;
  mode: 'custom' | 'swing-low' | 'swing-high' | 'first-bar';
}

/**
 * Resolves the anchor index for Anchored VWAP:
 * - Honors an explicit finite `params.anchorTime` if provided (returns anchorIdx = -1 if past loaded data).
 * - Supports `params.anchorMode` ('swing-low' default, 'swing-high', or 'first-bar').
 * - In 'swing-low'/'swing-high' mode, scans the lookback window of `lookbackPeriod` bars.
 */
export function resolveAnchoredVwapAnchor(
  bars: Bar[],
  lookbackPeriod = 60,
  params?: Record<string, number | string | boolean>
): AnchoredVwapResolution {
  if (!bars.length) {
    return { anchorIdx: -1, anchorTime: null, anchorPrice: null, mode: 'swing-low' };
  }

  const rawAnchorTime = params?.anchorTime;
  if (typeof rawAnchorTime === 'number' && Number.isFinite(rawAnchorTime) && rawAnchorTime > 0) {
    const foundIdx = bars.findIndex((b) => b.t >= rawAnchorTime);
    if (foundIdx < 0) {
      return { anchorIdx: -1, anchorTime: rawAnchorTime, anchorPrice: null, mode: 'custom' };
    }
    return {
      anchorIdx: foundIdx,
      anchorTime: bars[foundIdx].t,
      anchorPrice: bars[foundIdx].l,
      mode: 'custom',
    };
  }

  const rawMode = params?.anchorMode;
  if (rawMode === 'first-bar') {
    return {
      anchorIdx: 0,
      anchorTime: bars[0].t,
      anchorPrice: bars[0].l,
      mode: 'first-bar',
    };
  }

  const win = Math.max(2, Math.min(bars.length, Math.round(lookbackPeriod || 60)));
  const start = Math.max(0, bars.length - win);

  if (rawMode === 'swing-high') {
    let bestIdx = start;
    let bestHigh = -Infinity;
    for (let i = start; i < bars.length; i++) {
      if (bars[i].h > bestHigh) {
        bestHigh = bars[i].h;
        bestIdx = i;
      }
    }
    return {
      anchorIdx: bestIdx,
      anchorTime: bars[bestIdx].t,
      anchorPrice: bars[bestIdx].h,
      mode: 'swing-high',
    };
  }

  let bestIdx = start;
  let bestLow = Infinity;
  for (let i = start; i < bars.length; i++) {
    if (bars[i].l < bestLow) {
      bestLow = bars[i].l;
      bestIdx = i;
    }
  }
  return {
    anchorIdx: bestIdx,
    anchorTime: bars[bestIdx].t,
    anchorPrice: bars[bestIdx].l,
    mode: 'swing-low',
  };
}

export function calcAnchoredVWAP(bars: Bar[], anchorIdx: number): (number | null)[] {
  const out: (number | null)[] = new Array(bars.length).fill(null);
  if (!bars.length || anchorIdx < 0 || anchorIdx >= bars.length) return out;
  let pv = 0;
  let vv = 0;
  for (let i = anchorIdx; i < bars.length; i++) {
    const tp = (bars[i].h + bars[i].l + bars[i].c) / 3;
    const vol = Math.max(0, bars[i].v);
    pv += tp * vol;
    vv += vol;
    out[i] = vv > 0 ? pv / vv : tp;
  }
  return out;
}

export function calcBB(closes: number[], p = 20, mult = 2) {
  const mid = calcSMA(closes, p);
  const up: (number | null)[] = new Array(closes.length).fill(null);
  const dn: (number | null)[] = new Array(closes.length).fill(null);
  for (let i = p - 1; i < closes.length; i++) {
    if (mid[i] == null) continue;
    let s = 0;
    for (let j = i - p + 1; j <= i; j++) s += Math.pow(closes[j] - mid[i]!, 2);
    const sd = Math.sqrt(s / p);
    up[i] = mid[i]! + sd * mult;
    dn[i] = mid[i]! - sd * mult;
  }
  return { mid, up, dn };
}

export function calcDonchian(bars: Bar[], p = 20) {
  const upper: (number | null)[] = new Array(bars.length).fill(null);
  const lower: (number | null)[] = new Array(bars.length).fill(null);
  const mid: (number | null)[] = new Array(bars.length).fill(null);
  if (p < 1 || bars.length < p) return { upper, mid, lower };
  for (let i = p - 1; i < bars.length; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - p + 1; j <= i; j++) {
      if (bars[j].h > hh) hh = bars[j].h;
      if (bars[j].l < ll) ll = bars[j].l;
    }
    upper[i] = hh;
    lower[i] = ll;
    mid[i] = (hh + ll) / 2;
  }
  return { upper, mid, lower };
}

export function calcMACD(closes: number[], fast = 12, slow = 26, signal = 9) {
  const f = Math.max(1, Math.round(fast || 12));
  const s = Math.max(f + 1, Math.round(slow || 26));
  const sigP = Math.max(1, Math.round(signal || 9));
  const eFast = calcEMA(closes, f);
  const eSlow = calcEMA(closes, s);
  const macd = closes.map((_, i) => (eFast[i] != null && eSlow[i] != null ? eFast[i]! - eSlow[i]! : null));
  const sig = calcEMA(macd, sigP);
  const hist = macd.map((m, i) => (m != null && sig[i] != null ? m - sig[i]! : null));
  return { macd, sig, hist };
}

export function calcOBV(bars: Bar[]): number[] {
  if (!bars.length) return [];
  const out = [0];
  for (let i = 1; i < bars.length; i++) {
    out.push(out[i - 1] + (bars[i].c > bars[i - 1].c ? bars[i].v : bars[i].c < bars[i - 1].c ? -bars[i].v : 0));
  }
  return out;
}

export function calcCCI(bars: Bar[], p = 20): (number | null)[] {
  const tp = bars.map((b) => (b.h + b.l + b.c) / 3);
  const sma = calcSMA(tp, p);
  return tp.map((v, i) => {
    if (sma[i] == null) return null;
    let md = 0;
    for (let j = i - p + 1; j <= i; j++) md += Math.abs(tp[j] - sma[i]!);
    md /= p;
    return md === 0 ? 0 : (v - sma[i]!) / (0.015 * md);
  });
}

export function calcStoch(bars: Bar[], p = 14): (number | null)[] {
  return bars.map((b, i) => {
    if (i < p - 1) return null;
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - p + 1; j <= i; j++) {
      hh = Math.max(hh, bars[j].h);
      ll = Math.min(ll, bars[j].l);
    }
    return hh === ll ? 50 : ((b.c - ll) / (hh - ll)) * 100;
  });
}

export function calcMFI(bars: Bar[], p = 14): (number | null)[] {
  const tp = bars.map((b) => (b.h + b.l + b.c) / 3);
  return bars.map((_, i) => {
    if (p < 1 || i < p) return null;
    let pos = 0;
    let neg = 0;
    for (let j = i - p + 1; j <= i; j++) {
      const vol = Math.max(0, bars[j].v);
      const mf = tp[j] * vol;
      if (tp[j] > tp[j - 1]) pos += mf;
      else if (tp[j] < tp[j - 1]) neg += mf;
    }
    if (pos === 0 && neg === 0) return 50;
    if (neg === 0) return 100;
    return 100 - 100 / (1 + pos / neg);
  });
}

export interface IchimokuResult {
  conv: (number | null)[];
  base: (number | null)[];
  spanA: (number | null)[];
  spanB: (number | null)[];
}

/**
 * Causal Ichimoku equilibrium lines (Tenkan/Kijun/SpanA/SpanB) plotted at exact bar indices.
 */
export function calcIchimoku(bars: Bar[], convP = 9, baseP = 26, spanBP = 52): IchimokuResult {
  const len = bars.length;
  const calcMid = (period: number): (number | null)[] => {
    const out: (number | null)[] = new Array(len).fill(null);
    const p = Math.max(1, Math.round(period));
    if (len < p) return out;
    for (let i = p - 1; i < len; i++) {
      let hi = -Infinity;
      let lo = Infinity;
      for (let k = i - p + 1; k <= i; k++) {
        if (bars[k].h > hi) hi = bars[k].h;
        if (bars[k].l < lo) lo = bars[k].l;
      }
      out[i] = (hi + lo) / 2;
    }
    return out;
  };
  const conv = calcMid(convP);
  const base = calcMid(baseP);
  const spanA = conv.map((v, i) => (v != null && base[i] != null ? (v + base[i]!) / 2 : null));
  const spanB = calcMid(spanBP);
  return { conv, base, spanA, spanB };
}

export interface CompletedBlockPivotsResult {
  pp: number;
  r1: number;
  s1: number;
  blockLen: number;
  refStart: number;
  refEnd: number;
  activeBlockStart: number;
}

/**
 * Computes Floor Pivot Levels (PP / R1 / S1) strictly from the preceding
 * COMPLETED aligned block of length `blockPeriod`, excluding the active forming block.
 * Remains completely static (non-repainting) across all bars inside the active block.
 */
export function calcCompletedBlockPivots(bars: Bar[], blockPeriod = 24): CompletedBlockPivotsResult | null {
  const blockLen = Math.max(2, Math.round(blockPeriod || 24));
  if (bars.length < blockLen + 1) return null;

  const activeBlockStart = Math.floor((bars.length - 1) / blockLen) * blockLen;
  const refStart = activeBlockStart - blockLen;
  const refEnd = activeBlockStart;
  if (refStart < 0 || refEnd <= refStart) return null;

  let ph = -Infinity;
  let pl = Infinity;
  for (let i = refStart; i < refEnd; i++) {
    if (bars[i].h > ph) ph = bars[i].h;
    if (bars[i].l < pl) pl = bars[i].l;
  }
  const pc = bars[refEnd - 1].c;
  if (!Number.isFinite(ph) || !Number.isFinite(pl) || !Number.isFinite(pc)) return null;

  const pp = (ph + pl + pc) / 3;
  const r1 = 2 * pp - pl;
  const s1 = 2 * pp - ph;
  return { pp, r1, s1, blockLen, refStart, refEnd, activeBlockStart };
}

/**
 * Correct institutional Volume Profile:
 * Distributes each candle's volume across price bins intersecting its [low, high] range
 * proportionally to price overlap (never assigns 100% solely to close),
 * and computes POC, Value Area High (VAH), and Value Area Low (VAL) covering 70% of volume.
 */
export function calcVolumeProfile(
  bars: Bar[],
  numBins = 24,
  valueAreaPct = 0.7,
  rangeMin?: number,
  rangeMax?: number
): VolumeProfileResult | null {
  if (!bars.length || numBins < 2) return null;

  let lo = rangeMin ?? Infinity;
  let hi = rangeMax ?? -Infinity;
  if (rangeMin == null || rangeMax == null) {
    for (const b of bars) {
      if (b.l < lo) lo = b.l;
      if (b.h > hi) hi = b.h;
    }
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  if (hi <= lo) hi = lo + Math.max(1e-6, Math.abs(lo) * 0.001);

  const binSize = (hi - lo) / numBins;
  const bins: VolumeProfileBin[] = Array.from({ length: numBins }, (_, i) => {
    const bLow = lo + i * binSize;
    const bHigh = bLow + binSize;
    return {
      low: bLow,
      high: bHigh,
      mid: (bLow + bHigh) / 2,
      totalVolume: 0,
      buyVolume: 0,
      sellVolume: 0,
    };
  });

  let totalVolume = 0;
  for (const b of bars) {
    const vol = Math.max(0, b.v);
    if (vol <= 0) continue;
    totalVolume += vol;
    const buy = b.buyVol != null && b.buyVol > 0 ? Math.min(vol, b.buyVol) : b.c >= b.o ? vol * 0.58 : vol * 0.42;
    const sell = Math.max(0, vol - buy);

    const barLow = Math.max(lo, Math.min(hi, b.l));
    const barHigh = Math.max(lo, Math.min(hi, b.h));
    const span = barHigh - barLow;

    if (span <= 1e-12) {
      const idx = Math.max(0, Math.min(numBins - 1, Math.floor(((barLow - lo) / (hi - lo)) * numBins)));
      bins[idx].totalVolume += vol;
      bins[idx].buyVolume += buy;
      bins[idx].sellVolume += sell;
      continue;
    }

    const startBin = Math.max(0, Math.floor((barLow - lo) / binSize));
    const endBin = Math.min(numBins - 1, Math.floor((barHigh - lo) / binSize));

    let overlapSum = 0;
    const overlaps: number[] = [];
    for (let bi = startBin; bi <= endBin; bi++) {
      const ovLow = Math.max(barLow, bins[bi].low);
      const ovHigh = Math.min(barHigh, bins[bi].high);
      const ov = Math.max(0, ovHigh - ovLow);
      overlaps.push(ov);
      overlapSum += ov;
    }

    if (overlapSum <= 0) {
      const idx = Math.max(0, Math.min(numBins - 1, Math.floor(((b.c - lo) / (hi - lo)) * numBins)));
      bins[idx].totalVolume += vol;
      bins[idx].buyVolume += buy;
      bins[idx].sellVolume += sell;
    } else {
      for (let k = 0; k < overlaps.length; k++) {
        const w = overlaps[k] / overlapSum;
        const bi = startBin + k;
        bins[bi].totalVolume += vol * w;
        bins[bi].buyVolume += buy * w;
        bins[bi].sellVolume += sell * w;
      }
    }
  }

  let pocIdx = 0;
  for (let i = 1; i < bins.length; i++) {
    if (bins[i].totalVolume > bins[pocIdx].totalVolume) pocIdx = i;
  }

  // Value Area expansion from POC (70% standard CME TPO/VP rule)
  const targetVaVol = totalVolume * valueAreaPct;
  let vaLowIdx = pocIdx;
  let vaHighIdx = pocIdx;
  let vaVol = bins[pocIdx].totalVolume;

  while (vaVol < targetVaVol && (vaLowIdx > 0 || vaHighIdx < numBins - 1)) {
    const downVol = vaLowIdx > 0 ? bins[vaLowIdx - 1].totalVolume : -1;
    const upVol = vaHighIdx < numBins - 1 ? bins[vaHighIdx + 1].totalVolume : -1;
    if (upVol >= downVol && vaHighIdx < numBins - 1) {
      vaHighIdx++;
      vaVol += bins[vaHighIdx].totalVolume;
    } else if (vaLowIdx > 0) {
      vaLowIdx--;
      vaVol += bins[vaLowIdx].totalVolume;
    } else {
      break;
    }
  }

  return {
    bins,
    poc: bins[pocIdx].mid,
    vah: bins[vaHighIdx].high,
    val: bins[vaLowIdx].low,
    totalVolume,
    valueAreaVolume: vaVol,
    distributionMethod: 'range-weighted',
  };
}

export interface TpoProfileOptions {
  sessionStartHour?: number;
  sessionStartMinute?: number;
  sessionStartHourUtc?: number;
  sessionTimezone?: string;
  expectedStepMs?: number;
}

const tpoDateFormatters = new Map<string, Intl.DateTimeFormat>();

function getTpoDateFormatter(timeZone: string): Intl.DateTimeFormat | null {
  const cached = tpoDateFormatters.get(timeZone);
  if (cached) return cached;
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    tpoDateFormatters.set(timeZone, fmt);
    return fmt;
  } catch {
    return null;
  }
}

function getZonedClockParts(epochMs: number, fmt: Intl.DateTimeFormat): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const parts = fmt.formatToParts(new Date(epochMs));
  let year = 1970;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const p of parts) {
    if (p.type === 'year') year = Number(p.value);
    else if (p.type === 'month') month = Number(p.value);
    else if (p.type === 'day') day = Number(p.value);
    else if (p.type === 'hour') {
      const h = Number(p.value);
      hour = h === 24 ? 0 : h;
    } else if (p.type === 'minute') minute = Number(p.value);
    else if (p.type === 'second') second = Number(p.value);
  }
  return { year, month, day, hour, minute, second };
}

function addCalendarDays(year: number, month: number, day: number, deltaDays: number): {
  year: number;
  month: number;
  day: number;
} {
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays, 12, 0, 0, 0));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

function zonedWallClockToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  fmt: Intl.DateTimeFormat
): number {
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let guess = targetAsUtc;
  for (let i = 0; i < 4; i++) {
    const shown = getZonedClockParts(guess, fmt);
    const shownAsUtc = Date.UTC(shown.year, shown.month - 1, shown.day, shown.hour, shown.minute, shown.second, 0);
    const diff = targetAsUtc - shownAsUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

function resolveTpoSessionBounds(
  lastTs: number,
  timeZone: string,
  startHour: number,
  startMinute: number
): { sessionStartMs: number; sessionEndMs: number; tzAbbrev: string } | null {
  if (timeZone === 'UTC' || timeZone === 'Etc/UTC' || timeZone === 'GMT') {
    const offsetMs = (startHour * 60 + startMinute) * 60_000;
    const shiftedDay = Math.floor((lastTs - offsetMs) / 86_400_000);
    const sessionStartMs = shiftedDay * 86_400_000 + offsetMs;
    return {
      sessionStartMs,
      sessionEndMs: sessionStartMs + 86_400_000,
      tzAbbrev: timeZone,
    };
  }

  const fmt = getTpoDateFormatter(timeZone);
  if (!fmt) return null;

  const localNow = getZonedClockParts(lastTs, fmt);
  const nowMinutes = localNow.hour * 60 + localNow.minute;
  const startMinutes = startHour * 60 + startMinute;
  const startCal =
    nowMinutes < startMinutes
      ? addCalendarDays(localNow.year, localNow.month, localNow.day, -1)
      : { year: localNow.year, month: localNow.month, day: localNow.day };
  const nextCal = addCalendarDays(startCal.year, startCal.month, startCal.day, 1);

  const sessionStartMs = zonedWallClockToUtcMs(
    startCal.year,
    startCal.month,
    startCal.day,
    startHour,
    startMinute,
    fmt
  );
  const sessionEndMs = zonedWallClockToUtcMs(
    nextCal.year,
    nextCal.month,
    nextCal.day,
    startHour,
    startMinute,
    fmt
  );

  let tzAbbrev = timeZone;
  try {
    const tzNamePart = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'short',
    })
      .formatToParts(new Date(sessionStartMs))
      .find((p) => p.type === 'timeZoneName')?.value;
    if (tzNamePart) tzAbbrev = `${timeZone} (${tzNamePart})`;
  } catch {
    tzAbbrev = timeZone;
  }

  return { sessionStartMs, sessionEndMs, tzAbbrev };
}

const TPO_BRACKET_MS = 1_800_000;

function isValidTpoOhlcvBar(b: Bar): boolean {
  return (
    Number.isFinite(b.t) &&
    Number.isFinite(b.o) &&
    Number.isFinite(b.h) &&
    Number.isFinite(b.l) &&
    Number.isFinite(b.c) &&
    Number.isFinite(b.v) &&
    b.v >= 0 &&
    b.h >= b.l &&
    b.h >= b.o &&
    b.h >= b.c &&
    b.l <= b.o &&
    b.l <= b.c
  );
}

/**
 * Infers the source bar interval from validated, unique, chronologically sorted bars.
 *
 * Automatic inference requirements & limitations:
 * - Evaluates all valid positive timestamp differences (no tail truncation).
 * - Requires repeated exact-interval evidence (`count >= 2`) and >= 60% integer-multiple
 *   coverage across all observed positive diffs.
 * - Prioritises candidates explaining the largest proportion of intervals (integer-multiple
 *   coverage), using exact frequency and smaller interval size as secondary criteria.
 * - Rejects ambiguous evidence: if any other repeated exact interval (`count >= 2`) is NOT
 *   an integer multiple of the winning candidate (e.g., `10, 10, 10, 10, 15, 15` minutes,
 *   which could be a finer timeframe with missing bars), returns `null` rather than guessing.
 * - Single isolated non-multiple anomalies (`count === 1`) remain tolerated.
 * - Returns `null` when the winning interval cannot evenly divide a 30-minute TPO bracket.
 * - Timestamp gaps alone cannot guarantee the true source timeframe when bars are missing;
 *   supply `options.expectedStepMs` whenever the chart timeframe is known.
 */
function inferRobustTpoStepMs(
  cleanUniqueBars: Bar[],
  conflictingDupTsSet: Set<number>
): number | null {
  if (cleanUniqueBars.length < 2) return null;

  let totalDiffs = 0;
  let onlyPositiveDiff = 0;
  const freq = new Map<number, number>();

  for (let i = 1; i < cleanUniqueBars.length; i++) {
    const d = cleanUniqueBars[i].t - cleanUniqueBars[i - 1].t;
    if (d > 0 && Number.isFinite(d)) {
      totalDiffs++;
      onlyPositiveDiff = d;
      if (Number.isInteger(d)) {
        freq.set(d, (freq.get(d) ?? 0) + 1);
      }
    }
  }

  if (totalDiffs === 0) return null;

  // With only a single interval (2 bars), only an exact 30m bracket pair with no
  // conflicting timestamp excluded between them is accepted without `expectedStepMs`;
  // sub-30m intervals and conflict-bridged intervals require repeat evidence.
  if (totalDiffs === 1) {
    if (!Number.isInteger(onlyPositiveDiff) || onlyPositiveDiff !== TPO_BRACKET_MS) return null;
    const t0 = cleanUniqueBars[0].t;
    const t1 = cleanUniqueBars[1].t;
    for (const cTs of conflictingDupTsSet) {
      if (cTs > t0 && cTs < t1) return null;
    }
    return TPO_BRACKET_MS;
  }

  const minMultipleSupport = Math.ceil(totalDiffs * 0.6);
  let bestStep: number | null = null;
  let bestMultipleCount = 0;
  let bestCount = 0;

  for (const [candidate, count] of freq.entries()) {
    if (count < 2) continue;
    let multipleCount = 0;
    for (const [d, dCount] of freq.entries()) {
      if (d % candidate === 0) {
        multipleCount += dCount;
      }
    }
    if (multipleCount < minMultipleSupport) continue;

    if (
      bestStep === null ||
      multipleCount > bestMultipleCount ||
      (multipleCount === bestMultipleCount && count > bestCount) ||
      (multipleCount === bestMultipleCount && count === bestCount && candidate < bestStep)
    ) {
      bestStep = candidate;
      bestMultipleCount = multipleCount;
      bestCount = count;
    }
  }

  if (
    bestStep === null ||
    bestStep <= 0 ||
    bestStep > TPO_BRACKET_MS ||
    TPO_BRACKET_MS % bestStep !== 0
  ) {
    return null;
  }

  // Reject ambiguous series containing a competing repeated non-multiple interval
  for (const [other, otherCount] of freq.entries()) {
    if (other !== bestStep && otherCount >= 2 && other % bestStep !== 0) {
      return null;
    }
  }

  return bestStep;
}

/**
 * Session-anchored Market Profile / TPO (Time Price Opportunity) calculator:
 * 1. Validates timestamp and full OHLCV integrity (`v >= 0`, `h >= max(o,l,c)`, `l <= min(o,h,c)`).
 * 2. Sorts records chronologically, consolidates identical duplicates conservatively,
 *    and excludes conflicting duplicate timestamp groups completely.
 * 3. Uses authoritative `expectedStepMs` or infers the step robustly from clean unique timestamps.
 * 4. Groups into genuine DST-aware IANA `sessionTimezone` sessions and selects the latest
 *    sufficiently supported session (>= 2 aligned bars with at least 1 IB bracket 0/1 bar).
 * 5. Derives price range, Initial Balance, TPO POC/VAH/VAL (70% VA), Range Extension,
 *    Single Prints, and AMT state strictly from the selected session's valid aligned bars.
 */
export function calcTpoMarketProfile(
  bars: Bar[],
  numBins = 24,
  options: TpoProfileOptions = {}
): TpoProfileResult | null {
  if (bars.length < 2 || numBins < 4) return null;

  // Step 1: Validate basic timestamp and complete OHLCV integrity before sorting/grouping
  const groupedByTs = new Map<number, Bar[]>();
  for (const b of bars) {
    if (!isValidTpoOhlcvBar(b)) continue;
    const group = groupedByTs.get(b.t);
    if (group) {
      group.push(b);
    } else {
      groupedByTs.set(b.t, [b]);
    }
  }

  if (groupedByTs.size < 2) return null;

  // Step 2: Sort unique timestamps chronologically for order-independent processing
  const sortedTimestamps = Array.from(groupedByTs.keys()).sort((a, b) => a - b);

  // Steps 3 & 4: Consolidate identical duplicates conservatively; exclude conflicting groups completely
  const conflictingDupTsSet = new Set<number>();
  const cleanUniqueBars: Bar[] = [];

  for (const ts of sortedTimestamps) {
    const group = groupedByTs.get(ts)!;
    if (group.length === 1) {
      cleanUniqueBars.push(group[0]);
      continue;
    }

    const ref = group[0];
    let hasConflict = false;
    for (let i = 1; i < group.length; i++) {
      const cand = group[i];
      if (
        cand.o !== ref.o ||
        cand.h !== ref.h ||
        cand.l !== ref.l ||
        cand.c !== ref.c ||
        cand.v !== ref.v
      ) {
        hasConflict = true;
        break;
      }
    }

    if (hasConflict) {
      conflictingDupTsSet.add(ts);
      continue;
    }

    cleanUniqueBars.push({
      ...ref,
      hasMissingBaseBars: group.some((x) => Boolean(x.hasMissingBaseBars)),
      isIncomplete: group.some((x) => Boolean(x.isIncomplete)),
      isClosed: group.every((x) => x.isClosed !== false),
    });
  }

  if (cleanUniqueBars.length < 2) return null;

  // Step 5: Use authoritative explicit step or robustly infer from clean unique sorted timestamps
  const sourceBarStepMs =
    options.expectedStepMs !== undefined
      ? options.expectedStepMs
      : inferRobustTpoStepMs(cleanUniqueBars, conflictingDupTsSet);

  if (
    sourceBarStepMs == null ||
    !Number.isFinite(sourceBarStepMs) ||
    !Number.isInteger(sourceBarStepMs) ||
    sourceBarStepMs <= 0 ||
    sourceBarStepMs > TPO_BRACKET_MS ||
    TPO_BRACKET_MS % sourceBarStepMs !== 0
  ) {
    return null;
  }

  const sessionTimezone = options.sessionTimezone ?? 'UTC';
  const sessionStartHour = Math.max(
    0,
    Math.min(23, Math.floor(options.sessionStartHour ?? options.sessionStartHourUtc ?? 0))
  );
  const sessionStartMinute = Math.max(0, Math.min(59, Math.floor(options.sessionStartMinute ?? 0)));

  // Step 6: Group clean unique bars into DST-aware timezone sessions (memoizing active range for speed)
  interface SessionBucket {
    bounds: { sessionStartMs: number; sessionEndMs: number; tzAbbrev: string };
    bars: Bar[];
  }
  const sessionBuckets: SessionBucket[] = [];
  let currentBucket: SessionBucket | null = null;

  for (const b of cleanUniqueBars) {
    if (
      currentBucket &&
      b.t >= currentBucket.bounds.sessionStartMs &&
      b.t < currentBucket.bounds.sessionEndMs
    ) {
      currentBucket.bars.push(b);
      continue;
    }

    const resolved = resolveTpoSessionBounds(b.t, sessionTimezone, sessionStartHour, sessionStartMinute);
    if (!resolved || resolved.sessionEndMs <= resolved.sessionStartMs) return null;

    if (currentBucket && currentBucket.bounds.sessionStartMs === resolved.sessionStartMs) {
      currentBucket.bars.push(b);
    } else {
      currentBucket = { bounds: resolved, bars: [b] };
      sessionBuckets.push(currentBucket);
    }
  }

  // Select the latest sufficiently supported valid session (>= 2 aligned bars with >= 1 IB bracket 0/1 bar)
  let selectedBounds: SessionBucket['bounds'] | null = null;
  let validBars: Bar[] = [];
  let ibMisalignedCounts: [number, number] = [0, 0];
  let otherMisalignedCount = 0;

  for (let sIdx = sessionBuckets.length - 1; sIdx >= 0; sIdx--) {
    const bucket = sessionBuckets[sIdx];
    const { sessionStartMs } = bucket.bounds;
    const aligned: Bar[] = [];
    const localIbMisaligned: [number, number] = [0, 0];
    let localOtherMisaligned = 0;
    let hasIbBar = false;

    for (const b of bucket.bars) {
      const elapsedMs = b.t - sessionStartMs;
      const isAligned =
        Number.isInteger(elapsedMs) &&
        elapsedMs >= 0 &&
        elapsedMs % sourceBarStepMs === 0;

      if (!isAligned) {
        const rawBracket = Math.floor(elapsedMs / TPO_BRACKET_MS);
        if (rawBracket === 0 || rawBracket === 1) {
          localIbMisaligned[rawBracket]++;
        } else {
          localOtherMisaligned++;
        }
        continue;
      }

      const bracket = Math.floor(elapsedMs / TPO_BRACKET_MS);
      if (bracket === 0 || bracket === 1) {
        hasIbBar = true;
      }
      aligned.push(b);
    }

    if (aligned.length >= 2 && hasIbBar) {
      selectedBounds = bucket.bounds;
      validBars = aligned;
      ibMisalignedCounts = localIbMisaligned;
      otherMisalignedCount = localOtherMisaligned;
      break;
    }
  }

  if (!selectedBounds || validBars.length < 2) return null;

  const { sessionStartMs, sessionEndMs, tzAbbrev } = selectedBounds;
  const sessionLabel = `${String(sessionStartHour).padStart(2, '0')}:${String(sessionStartMinute).padStart(2, '0')} ${tzAbbrev}`;

  let conflictingDupTimestamps = 0;
  let ibConflictingDupCount = 0;
  for (const ts of conflictingDupTsSet) {
    if (ts >= sessionStartMs && ts < sessionEndMs) {
      const elapsedMs = ts - sessionStartMs;
      if (Number.isInteger(elapsedMs) && elapsedMs >= 0 && elapsedMs % sourceBarStepMs === 0) {
        conflictingDupTimestamps++;
        const bracket = Math.floor(elapsedMs / TPO_BRACKET_MS);
        if (bracket === 0 || bracket === 1) {
          ibConflictingDupCount++;
        }
      }
    }
  }

  let lo = Infinity;
  let hi = -Infinity;
  for (const b of validBars) {
    if (b.l < lo) lo = b.l;
    if (b.h > hi) hi = b.h;
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  if (hi <= lo) hi = lo + Math.max(1e-6, Math.abs(lo) * 0.001);

  const expectedBarsPerBracket = Math.max(1, Math.round(TPO_BRACKET_MS / sourceBarStepMs));
  const ibSlotSets: [Set<number>, Set<number>] = [new Set<number>(), new Set<number>()];
  const ibIncompleteFlags: [boolean, boolean] = [false, false];

  const binSize = (hi - lo) / numBins;
  const binTpoSets: Array<Set<number>> = Array.from({ length: numBins }, () => new Set<number>());
  const bracketHighs = new Map<number, number>();
  const bracketLows = new Map<number, number>();

  for (const b of validBars) {
    const elapsedMs = b.t - sessionStartMs;
    const bracket = Math.floor(elapsedMs / TPO_BRACKET_MS);
    if (bracket < 0) continue;

    if (bracket === 0 || bracket === 1) {
      const bracketOffsetMs = elapsedMs - bracket * TPO_BRACKET_MS;
      if (b.hasMissingBaseBars || b.isIncomplete || b.isClosed === false) {
        ibIncompleteFlags[bracket] = true;
      } else {
        const slotIdx = bracketOffsetMs / sourceBarStepMs;
        if (Number.isInteger(slotIdx) && slotIdx >= 0 && slotIdx < expectedBarsPerBracket) {
          ibSlotSets[bracket].add(slotIdx);
        }
      }
    }

    bracketHighs.set(bracket, Math.max(bracketHighs.get(bracket) ?? -Infinity, b.h));
    bracketLows.set(bracket, Math.min(bracketLows.get(bracket) ?? Infinity, b.l));

    for (let i = 0; i < numBins; i++) {
      const bLo = lo + i * binSize;
      const bHi = bLo + binSize;
      if (b.h >= bLo && b.l <= bHi) {
        binTpoSets[i].add(bracket);
      }
    }
  }

  const orderedBrackets = Array.from(bracketHighs.keys()).sort((a, b) => a - b);
  if (!orderedBrackets.length) return null;

  // Initial Balance strictly requires session-open brackets 0 and/or 1 — never later hours
  const ibBrackets = orderedBrackets.filter((k) => k === 0 || k === 1);
  if (!ibBrackets.length) return null;

  const b0Present = ibSlotSets[0].size;
  const b1Present = ibSlotSets[1].size;
  const b0Complete = !ibIncompleteFlags[0] && b0Present === expectedBarsPerBracket;
  const b1Complete = !ibIncompleteFlags[1] && b1Present === expectedBarsPerBracket;
  const missingIbBarCount =
    Math.max(0, expectedBarsPerBracket - b0Present) + Math.max(0, expectedBarsPerBracket - b1Present);

  const status: TpoProfileResult['status'] =
    b0Complete && b1Complete ? 'COMPLETE' : 'PARTIAL_IB';
  const ibHigh = Math.max(...ibBrackets.map((k) => bracketHighs.get(k)!));
  const ibLow = Math.min(...ibBrackets.map((k) => bracketLows.get(k)!));

  const postIb = orderedBrackets.filter((k) => k >= 2);
  const postMax = postIb.length ? Math.max(...postIb.map((k) => bracketHighs.get(k)!)) : ibHigh;
  const postMin = postIb.length ? Math.min(...postIb.map((k) => bracketLows.get(k)!)) : ibLow;
  const extUp = postMax > ibHigh;
  const extDown = postMin < ibLow;
  const rangeExtension: TpoProfileResult['rangeExtension'] =
    extUp && extDown ? 'BOTH' : extUp ? 'UP' : extDown ? 'DOWN' : 'NONE';

  const counts = binTpoSets.map((s) => s.size);
  const totalTpos = counts.reduce((s, c) => s + c, 0);
  if (totalTpos === 0) return null;

  let pocIdx = 0;
  for (let i = 1; i < counts.length; i++) {
    if (counts[i] > counts[pocIdx]) pocIdx = i;
  }

  const targetVa = totalTpos * 0.7;
  let vaLo = pocIdx;
  let vaHi = pocIdx;
  let vaCount = counts[pocIdx];
  while (vaCount < targetVa && (vaLo > 0 || vaHi < numBins - 1)) {
    const dn = vaLo > 0 ? counts[vaLo - 1] : -1;
    const up = vaHi < numBins - 1 ? counts[vaHi + 1] : -1;
    if (up >= dn && vaHi < numBins - 1) {
      vaHi++;
      vaCount += counts[vaHi];
    } else if (vaLo > 0) {
      vaLo--;
      vaCount += counts[vaLo];
    } else {
      break;
    }
  }

  const tpoPoc = lo + (pocIdx + 0.5) * binSize;
  const tpoVah = lo + (vaHi + 1) * binSize;
  const tpoVal = lo + vaLo * binSize;

  let singlePrintCount = 0;
  for (let i = 1; i < counts.length - 1; i++) {
    if (counts[i] === 1 && counts[i - 1] >= 1 && counts[i + 1] >= 1) {
      singlePrintCount++;
    }
  }

  const lastC = validBars[validBars.length - 1].c;
  const amtState: TpoProfileResult['amtState'] =
    lastC > tpoVah && extUp
      ? 'IMBALANCED_TREND_UP'
      : lastC < tpoVal && extDown
        ? 'IMBALANCED_TREND_DOWN'
        : 'BALANCED_ROTATION';

  const totalMisaligned = ibMisalignedCounts[0] + ibMisalignedCounts[1] + otherMisalignedCount;
  const exclusionNotes: string[] = [];
  if (totalMisaligned > 0) {
    exclusionNotes.push(`excluded ${totalMisaligned} misaligned bar${totalMisaligned === 1 ? '' : 's'}`);
  }
  if (conflictingDupTimestamps > 0) {
    exclusionNotes.push(
      `excluded ${conflictingDupTimestamps} conflicting duplicate timestamp${conflictingDupTimestamps === 1 ? '' : 's'}${ibConflictingDupCount > 0 ? ` (${ibConflictingDupCount} in IB)` : ''}`
    );
  }

  const note =
    status === 'PARTIAL_IB'
      ? (() => {
          const extras: string[] = [];
          if (ibIncompleteFlags[0]) extras.push('incomplete bar in bracket 0');
          if (ibIncompleteFlags[1]) extras.push('incomplete bar in bracket 1');
          extras.push(...exclusionNotes);
          return `Partial Initial Balance (Bracket 0: ${b0Present}/${expectedBarsPerBracket}, Bracket 1: ${b1Present}/${expectedBarsPerBracket} source bars; missing ${missingIbBarCount}${extras.length ? `, ${extras.join(', ')}` : ''}) anchored at ${sessionLabel}.`;
        })()
      : exclusionNotes.length > 0
        ? `Complete Initial Balance anchored at ${sessionLabel}; ${exclusionNotes.join(', ')}.`
        : undefined;

  return {
    sessionStartMs,
    sessionEndMs,
    sessionTimezone,
    sessionStartHour,
    sessionStartMinute,
    sessionLabel,
    sourceBarStepMs,
    isExact30m: sourceBarStepMs === TPO_BRACKET_MS,
    expectedBarsPerBracket,
    ibBracket0Coverage: { present: b0Present, expected: expectedBarsPerBracket, complete: b0Complete },
    ibBracket1Coverage: { present: b1Present, expected: expectedBarsPerBracket, complete: b1Complete },
    missingIbBarCount,
    status,
    note,
    ibHigh,
    ibLow,
    tpoPoc,
    tpoVah,
    tpoVal,
    rangeExtension,
    amtState,
    singlePrintCount,
    bracketCount: orderedBrackets.length,
  };
}

export function calcHeikinAshi(bars: Bar[]): Bar[] {
  const out: Bar[] = [];
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const c = (b.o + b.h + b.l + b.c) / 4;
    const o = i === 0 ? (b.o + b.c) / 2 : (out[i - 1].o + out[i - 1].c) / 2;
    out.push({ ...b, o, c, h: Math.max(b.h, o, c), l: Math.min(b.l, o, c) });
  }
  return out;
}

export function calcADX(bars: Bar[], p = 14) {
  const len = bars.length;
  const adx: (number | null)[] = new Array(len).fill(null);
  const pdi: (number | null)[] = new Array(len).fill(null);
  const mdi: (number | null)[] = new Array(len).fill(null);
  if (len < p + 2) return { adx, pdi, mdi };
  const tr = [0];
  const pdm = [0];
  const mdm = [0];
  for (let i = 1; i < len; i++) {
    const up = bars[i].h - bars[i - 1].h;
    const dn = bars[i - 1].l - bars[i].l;
    pdm.push(up > dn && up > 0 ? up : 0);
    mdm.push(dn > up && dn > 0 ? dn : 0);
    tr.push(Math.max(bars[i].h - bars[i].l, Math.abs(bars[i].h - bars[i - 1].c), Math.abs(bars[i].l - bars[i - 1].c)));
  }
  let sTR = 0;
  let sP = 0;
  let sM = 0;
  const dx: (number | null)[] = new Array(len).fill(null);
  for (let i = 1; i < len; i++) {
    if (i <= p) {
      sTR += tr[i];
      sP += pdm[i];
      sM += mdm[i];
    } else {
      sTR = sTR - sTR / p + tr[i];
      sP = sP - sP / p + pdm[i];
      sM = sM - sM / p + mdm[i];
    }
    if (i >= p && sTR > 0) {
      pdi[i] = (100 * sP) / sTR;
      mdi[i] = (100 * sM) / sTR;
      const denom = pdi[i]! + mdi[i]!;
      dx[i] = denom === 0 ? 0 : (100 * Math.abs(pdi[i]! - mdi[i]!)) / denom;
    }
  }
  let aSum = 0;
  let aCnt = 0;
  let prevA: number | null = null;
  for (let i = p; i < len; i++) {
    if (dx[i] == null) continue;
    if (prevA == null) {
      aSum += dx[i]!;
      aCnt++;
      if (aCnt === p) {
        prevA = aSum / p;
        adx[i] = prevA;
      }
    } else {
      prevA = (prevA * (p - 1) + dx[i]!) / p;
      adx[i] = prevA;
    }
  }
  return { adx, pdi, mdi };
}

export function calcSupertrend(bars: Bar[], p = 10, mult = 3) {
  const atr = calcATR(bars, p);
  const st: (number | null)[] = new Array(bars.length).fill(null);
  const dir: number[] = new Array(bars.length).fill(1);
  let fUp: number | null = null;
  let fDn: number | null = null;
  let curDir = 1;
  for (let i = 0; i < bars.length; i++) {
    if (atr[i] == null) continue;
    const hl2 = (bars[i].h + bars[i].l) / 2;
    const bUp = hl2 + mult * atr[i]!;
    const bDn = hl2 - mult * atr[i]!;
    if (fUp == null || fDn == null) {
      fUp = bUp;
      fDn = bDn;
    } else {
      fUp = bUp < fUp || bars[i - 1].c > fUp ? bUp : fUp;
      fDn = bDn > fDn || bars[i - 1].c < fDn ? bDn : fDn;
    }
    if (bars[i].c > fUp) curDir = 1;
    else if (bars[i].c < fDn) curDir = -1;
    dir[i] = curDir;
    st[i] = curDir === 1 ? fDn : fUp;
  }
  return { st, dir };
}

export function calcRenko(bars: Bar[]): Bar[] {
  if (!bars.length) return [];
  const avgRange = bars.reduce((s, b) => s + (b.h - b.l), 0) / bars.length || 1;
  const brick = Math.max(avgRange * 0.85, bars[0].c * 0.002);
  const out: Bar[] = [];
  let ref = Math.floor(bars[0].c / brick) * brick;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    let guard = 0;
    while (b.c - ref >= brick && guard++ < 8) {
      out.push({ t: b.t, o: ref, c: ref + brick, h: ref + brick, l: ref, v: b.v, buyVol: b.buyVol, sellVol: b.sellVol, delta: b.delta });
      ref += brick;
    }
    guard = 0;
    while (ref - b.c >= brick && guard++ < 8) {
      out.push({ t: b.t, o: ref, c: ref - brick, h: ref, l: ref - brick, v: b.v, buyVol: b.buyVol, sellVol: b.sellVol, delta: b.delta });
      ref -= brick;
    }
  }
  return out.length >= 20 ? out.slice(-bars.length) : bars;
}

export function calcRangeBars(bars: Bar[]): Bar[] {
  if (!bars.length) return [];
  const avgRange = bars.reduce((s, b) => s + (b.h - b.l), 0) / bars.length || 1;
  const target = Math.max(avgRange * 0.9, bars[0].c * 0.0025);
  const out: Bar[] = [];
  let cur: Bar = { ...bars[0] };
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i];
    cur.h = Math.max(cur.h, b.h);
    cur.l = Math.min(cur.l, b.l);
    cur.c = b.c;
    cur.v += b.v;
    cur.delta = (cur.delta || 0) + (b.delta || 0);
    if (cur.h - cur.l >= target) {
      out.push(cur);
      cur = { t: b.t, o: b.c, h: b.c, l: b.c, c: b.c, v: 0, buyVol: 0, sellVol: 0, delta: 0 };
    }
  }
  if (cur.v > 0) out.push(cur);
  return out.length >= 20 ? out : bars;
}

export function drawIndPreview(canvas: HTMLCanvasElement | null, id: string): void {
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(120, Math.floor(rect.width || 220));
  const h = Math.max(68, Math.floor(rect.height || 124));
  const dpr = window.devicePixelRatio || 1;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#070B14';
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = 'rgba(31,38,48,0.55)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) {
    const y = (h / 4) * i;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  const meta = IND_CATALOG.find((m) => m.id === id) || IND_CATALOG[0];
  const rng = seededRandom(hashStr(`prev|${id}`));
  const n = 36;
  const bars = [];
  let p = 50;
  for (let i = 0; i < n; i++) {
    const o = p;
    const d = (rng() - 0.46) * 5.2 + (id === 'supertrend' || id === 'ema' || id === 'kama' ? 0.55 : 0);
    const c = o + d;
    const hi = Math.max(o, c) + rng() * 2.4;
    const lo = Math.min(o, c) - rng() * 2.4;
    bars.push({ o, c, h: hi, l: lo });
    p = c;
  }
  const min = Math.min(...bars.map((b) => b.l)) - 2;
  const max = Math.max(...bars.map((b) => b.h)) + 2;
  const mainH = meta.overlay ? h - 10 : h * 0.62;
  const toY = (v: number) => mainH - ((v - min) / (max - min || 1)) * (mainH - 12) - 4;
  const step = (w - 16) / n;

  bars.forEach((b, i) => {
    const x = 8 + i * step + step / 2;
    const col = b.c >= b.o ? '#2EC4B6' : '#E05A5A';
    ctx.strokeStyle = col;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, toY(b.h));
    ctx.lineTo(x, toY(b.l));
    ctx.stroke();
    const yo = toY(b.o);
    const yc = toY(b.c);
    ctx.fillStyle = col;
    ctx.fillRect(x - Math.max(1, step * 0.28), Math.min(yo, yc), Math.max(1.8, step * 0.56), Math.max(1.2, Math.abs(yc - yo)));
  });

  const drawCurve = (vals: number[], col: string, lw = 1.6, dash: number[] | null = null) => {
    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = lw;
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    vals.forEach((v, i) => {
      const x = 8 + i * step + step / 2;
      const y = toY(v);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.restore();
  };

  const closes = bars.map((b) => b.c);
  if (meta.overlay) {
    if (id === 'bb' || id === 'kc' || id === 'dc') {
      const sm = closes.map((_, i) => closes.slice(Math.max(0, i - 5), i + 1).reduce((a, c) => a + c, 0) / Math.min(i + 1, 6));
      drawCurve(sm, meta.color, 1, [3, 2]);
      drawCurve(sm.map((v) => v + 4.8), meta.color, 1.3);
      drawCurve(sm.map((v) => v - 4.8), meta.color, 1.3);
    } else if (id === 'pivots' || id === 'structure') {
      [min + (max - min) * 0.72, min + (max - min) * 0.5, min + (max - min) * 0.28].forEach((lv, k) => {
        ctx.save();
        ctx.strokeStyle = k === 1 ? '#F59E0B' : k === 0 ? '#E05A5A' : '#2EC4B6';
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(8, toY(lv));
        ctx.lineTo(w - 8, toY(lv));
        ctx.stroke();
        ctx.restore();
      });
    } else if (id === 'ichimoku') {
      const a = closes.map((_, i) => closes.slice(Math.max(0, i - 4), i + 1).reduce((x, y) => x + y, 0) / Math.min(i + 1, 5));
      const b = closes.map((_, i) => closes.slice(Math.max(0, i - 9), i + 1).reduce((x, y) => x + y, 0) / Math.min(i + 1, 10));
      drawCurve(a, '#2EC4B6', 1.3);
      drawCurve(b, '#E05A5A', 1.3);
    } else if (id === 'supertrend') {
      drawCurve(bars.map((b) => (b.h + b.l) / 2 - 3.6), '#2EC4B6', 1.7);
    } else {
      const ma = closes.map((_, i) => closes.slice(Math.max(0, i - 5), i + 1).reduce((a, c) => a + c, 0) / Math.min(i + 1, 6));
      drawCurve(ma, meta.color, 1.7, id === 'vwap' || id === 'avwap' ? [4, 2] : null);
    }
  } else {
    const top = mainH + 5;
    const subH = h - top - 5;
    ctx.strokeStyle = '#1F2630';
    ctx.beginPath();
    ctx.moveTo(0, top - 2);
    ctx.lineTo(w, top - 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(13,17,24,0.85)';
    ctx.fillRect(0, top, w, subH);
    if (id === 'macd' || id === 'bardelta') {
      for (let i = 0; i < n; i++) {
        const val = Math.sin(i * 0.32 + (id === 'bardelta' ? 1.1 : 0)) * (subH * 0.36);
        const x = 8 + i * step + step / 2;
        ctx.fillStyle = val >= 0 ? 'rgba(46,196,182,0.55)' : 'rgba(224,90,90,0.55)';
        ctx.fillRect(x - 1.5, top + subH / 2 - (val > 0 ? val : 0), 3, Math.abs(val));
      }
    }
    ctx.strokeStyle = meta.color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = 8 + i * step + step / 2;
      const y = top + subH * 0.5 + Math.sin(i * 0.38 + id.length) * (subH * 0.34);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Honest preview disclosure so seeded illustrations are never mistaken for live market data
  ctx.save();
  ctx.font = '600 8px "Geist Mono", ui-monospace, monospace';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
  ctx.fillText('SCHEMATIC', w - 5, h - 4);
  ctx.restore();
}
