import type { Bar } from '../../types/mevo.ts';
import { calcATR, calcEMA } from '../indicators.ts';

export type CandlePatternKind = 'single' | 'two_candle' | 'three_candle' | 'sequence';
export type PatternBias = 'BULLISH' | 'BEARISH' | 'NEUTRAL';
export type PatternLifecycleStatus = 'completed' | 'developing';

export interface CandlePatternConfig {
  /** Max body/range ratio for standard Doji (default 0.1) */
  dojiMaxBodyRatio: number;
  /** Min lower shadow/body ratio for Hammer / Hanging Man (default 2.0) */
  pinMinWickBodyRatio: number;
  /** Max opposite wick/range ratio for pin bars (default 0.18) */
  pinMaxOppositeWickRatio: number;
  /** Min body/range ratio for Marubozu (default 0.85) */
  marubozuMinBodyRatio: number;
  /** Price tolerance pct for Tweezer matching highs/lows (default 0.12%) */
  tweezerTolerancePct: number;
  /** Lookback bars for prior trend context (default 8) */
  trendLookbackBars: number;
  /** Minimum consecutive bars for momentum sequences (default 3) */
  minConsecutiveMomentum: number;
  /** Include unclosed trailing bar marked strictly as 'developing' */
  includeDevelopingTrailingBar: boolean;
}

export const DEFAULT_CANDLE_PATTERN_CONFIG: CandlePatternConfig = {
  dojiMaxBodyRatio: 0.1,
  pinMinWickBodyRatio: 2.0,
  pinMaxOppositeWickRatio: 0.18,
  marubozuMinBodyRatio: 0.85,
  tweezerTolerancePct: 0.15,
  trendLookbackBars: 8,
  minConsecutiveMomentum: 3,
  includeDevelopingTrailingBar: true,
};

export interface CandlePatternDetection {
  id: string;
  patternKey: string;
  name: string;
  kind: CandlePatternKind;
  bias: PatternBias;
  status: PatternLifecycleStatus;
  startIndex: number;
  endIndex: number;
  tStart: number;
  tEnd: number;
  priorContext: 'UPTREND' | 'DOWNTREND' | 'RANGE' | 'NEUTRAL';
  metrics: {
    bodyRatio: number;
    upperWickRatio: number;
    lowerWickRatio: number;
    rangeAtrRatio: number | null;
    volumeRatio: number | null;
  };
  formulaDefinition: string;
  evidence: string;
  contextualCaveats: string[];
}

export interface CandlePatternScanReport {
  barCount: number;
  closedBarCount: number;
  configUsed: CandlePatternConfig;
  detections: CandlePatternDetection[];
  countsByPattern: Record<string, number>;
  latestPatterns: CandlePatternDetection[];
  noLookaheadGuaranteed: true;
}

function getCandleGeometry(b: Bar) {
  const range = Math.max(1e-12, b.h - b.l);
  const body = Math.abs(b.c - b.o);
  const bodyTop = Math.max(b.o, b.c);
  const bodyBot = Math.min(b.o, b.c);
  const upperWick = Math.max(0, b.h - bodyTop);
  const lowerWick = Math.max(0, bodyBot - b.l);
  const isBull = b.c > b.o;
  const isBear = b.c < b.o;
  const bodyRatio = body / range;
  const upperWickRatio = upperWick / range;
  const lowerWickRatio = lowerWick / range;
  return {
    range,
    body,
    bodyTop,
    bodyBot,
    upperWick,
    lowerWick,
    isBull,
    isBear,
    bodyRatio,
    upperWickRatio,
    lowerWickRatio,
  };
}

function inferCausalTrendContext(
  bars: Bar[],
  emaFast: Array<number | null>,
  idx: number,
  lookback: number
): CandlePatternDetection['priorContext'] {
  const prevIdx = Math.max(0, idx - 1);
  const startIdx = Math.max(0, prevIdx - lookback);
  if (prevIdx - startIdx < 3) return 'NEUTRAL';

  const startClose = bars[startIdx].c;
  const endClose = bars[prevIdx].c;
  const retPct = startClose > 0 ? ((endClose - startClose) / startClose) * 100 : 0;

  let hi = -Infinity;
  let lo = Infinity;
  for (let k = startIdx; k <= prevIdx; k++) {
    if (bars[k].h > hi) hi = bars[k].h;
    if (bars[k].l < lo) lo = bars[k].l;
  }
  const span = Math.max(1e-12, hi - lo);
  const posInSpan = (endClose - lo) / span;
  const ef = emaFast[prevIdx];
  const efPrev = emaFast[Math.max(0, prevIdx - 3)];
  const emaSlopeUp = ef != null && efPrev != null && ef > efPrev;
  const emaSlopeDown = ef != null && efPrev != null && ef < efPrev;

  if ((retPct > 0.6 && posInSpan > 0.55) || (emaSlopeUp && retPct > 0.25)) return 'UPTREND';
  if ((retPct < -0.6 && posInSpan < 0.45) || (emaSlopeDown && retPct < -0.25)) return 'DOWNTREND';
  return 'RANGE';
}

function avgPriorVolume(bars: Bar[], idx: number, lookback = 20): number | null {
  const start = Math.max(0, idx - lookback);
  if (idx <= start) return null;
  let sum = 0;
  let cnt = 0;
  for (let k = start; k < idx; k++) {
    if (Number.isFinite(bars[k].v) && bars[k].v > 0) {
      sum += bars[k].v;
      cnt++;
    }
  }
  return cnt > 0 ? sum / cnt : null;
}

/**
 * Causal, zero-lookahead scanner for single candles, two-candle patterns, three-candle patterns,
 * and multi-candle behavioural sequences. Only bar indices `<= end` are inspected.
 */
export function detectCandlePatterns(
  bars: Bar[],
  customConfig: Partial<CandlePatternConfig> = {}
): CandlePatternScanReport {
  const cfg: CandlePatternConfig = { ...DEFAULT_CANDLE_PATTERN_CONFIG, ...customConfig };
  const n = bars.length;
  const lastIsOpen = n > 0 && bars[n - 1].isClosed === false;
  const closedBarCount = lastIsOpen ? n - 1 : n;
  const scanEnd = cfg.includeDevelopingTrailingBar ? n : closedBarCount;

  if (scanEnd === 0) {
    return {
      barCount: n,
      closedBarCount,
      configUsed: cfg,
      detections: [],
      countsByPattern: {},
      latestPatterns: [],
      noLookaheadGuaranteed: true,
    };
  }

  const atr14 = calcATR(bars.slice(0, scanEnd), 14);
  const ema10 = calcEMA(
    bars.slice(0, scanEnd).map((b) => b.c),
    Math.min(10, Math.max(2, cfg.trendLookbackBars))
  );

  const detections: CandlePatternDetection[] = [];

  const pushDetection = (
    patternKey: string,
    name: string,
    kind: CandlePatternKind,
    bias: PatternBias,
    startIndex: number,
    endIndex: number,
    priorContext: CandlePatternDetection['priorContext'],
    formulaDefinition: string,
    evidence: string,
    contextualCaveats: string[]
  ) => {
    const endBar = bars[endIndex];
    const g = getCandleGeometry(endBar);
    const atr = atr14[endIndex] ?? null;
    const avgVol = avgPriorVolume(bars, endIndex, 20);
    const status: PatternLifecycleStatus = endBar.isClosed === false ? 'developing' : 'completed';

    const caveats = [...contextualCaveats];
    if (status === 'developing') {
      caveats.push('Trailing candle is unclosed/developing and may change shape before bar close.');
    }
    caveats.push('Candle geometry is descriptive and probabilistic; verify surrounding S/R, regime, and volume.');

    detections.push({
      id: `${patternKey}_${startIndex}_${endIndex}`,
      patternKey,
      name,
      kind,
      bias,
      status,
      startIndex,
      endIndex,
      tStart: bars[startIndex].t,
      tEnd: endBar.t,
      priorContext,
      metrics: {
        bodyRatio: Number(g.bodyRatio.toFixed(3)),
        upperWickRatio: Number(g.upperWickRatio.toFixed(3)),
        lowerWickRatio: Number(g.lowerWickRatio.toFixed(3)),
        rangeAtrRatio: atr && atr > 0 ? Number((g.range / atr).toFixed(3)) : null,
        volumeRatio: avgVol && avgVol > 0 ? Number((endBar.v / avgVol).toFixed(3)) : null,
      },
      formulaDefinition,
      evidence,
      contextualCaveats: caveats,
    });
  };

  for (let i = 0; i < scanEnd; i++) {
    const b = bars[i];
    const g = getCandleGeometry(b);
    const ctx = inferCausalTrendContext(bars, ema10, i, cfg.trendLookbackBars);

    // ---------------------------------------------------------
    // 1. SINGLE-CANDLE PATTERNS (12 formations)
    // ---------------------------------------------------------
    if (g.bodyRatio <= cfg.dojiMaxBodyRatio && b.h > b.l) {
      if (g.lowerWickRatio >= 0.6 && g.upperWickRatio <= 0.15) {
        pushDetection(
          'dragonfly_doji',
          'Dragonfly Doji',
          'single',
          ctx === 'DOWNTREND' ? 'BULLISH' : 'NEUTRAL',
          i,
          i,
          ctx,
          `body/range <= ${cfg.dojiMaxBodyRatio}, lowerWick/range >= 0.60, upperWick/range <= 0.15`,
          `Bar #${i}: open & close near high (${(g.bodyRatio * 100).toFixed(1)}% body, ${(g.lowerWickRatio * 100).toFixed(1)}% lower wick).`,
          ctx !== 'DOWNTREND' ? ['Dragonfly Doji carries stronger reversal relevance after a prior decline.'] : []
        );
      } else if (g.upperWickRatio >= 0.6 && g.lowerWickRatio <= 0.15) {
        pushDetection(
          'gravestone_doji',
          'Gravestone Doji',
          'single',
          ctx === 'UPTREND' ? 'BEARISH' : 'NEUTRAL',
          i,
          i,
          ctx,
          `body/range <= ${cfg.dojiMaxBodyRatio}, upperWick/range >= 0.60, lowerWick/range <= 0.15`,
          `Bar #${i}: open & close near low (${(g.bodyRatio * 100).toFixed(1)}% body, ${(g.upperWickRatio * 100).toFixed(1)}% upper wick).`,
          ctx !== 'UPTREND' ? ['Gravestone Doji is most informative at resistance after an advance.'] : []
        );
      } else if (
        g.upperWickRatio >= 0.35 &&
        g.lowerWickRatio >= 0.35 &&
        atr14[i] != null &&
        g.range >= (atr14[i] as number) * 1.15
      ) {
        pushDetection(
          'long_legged_doji',
          'Long-Legged Doji',
          'single',
          'NEUTRAL',
          i,
          i,
          ctx,
          `body/range <= ${cfg.dojiMaxBodyRatio}, both wicks >= 35% range, range >= 1.15*ATR(14)`,
          `Bar #${i}: two-sided volatility indecision (${(g.upperWickRatio * 100).toFixed(0)}% up / ${(g.lowerWickRatio * 100).toFixed(0)}% down wick).`,
          ['High two-sided volatility signals balanced disagreement rather than directional certainty.']
        );
      } else {
        pushDetection(
          'doji',
          'Doji',
          'single',
          'NEUTRAL',
          i,
          i,
          ctx,
          `abs(close - open) / (high - low) <= ${cfg.dojiMaxBodyRatio}`,
          `Bar #${i}: tiny real body (${(g.bodyRatio * 100).toFixed(1)}% of range).`,
          ['Doji marks temporary equilibrium and requires following bar confirmation.']
        );
      }
    }

    // Pin-bottom morphology: Hammer (downtrend) vs Hanging Man (uptrend)
    const isLowerPinMorphology =
      g.bodyRatio > cfg.dojiMaxBodyRatio &&
      g.bodyRatio <= 0.36 &&
      g.lowerWick >= g.body * cfg.pinMinWickBodyRatio &&
      g.upperWickRatio <= cfg.pinMaxOppositeWickRatio;

    if (isLowerPinMorphology) {
      if (ctx === 'UPTREND') {
        pushDetection(
          'hanging_man',
          'Hanging Man',
          'single',
          'BEARISH',
          i,
          i,
          ctx,
          `bodyRatio in (0.10,0.36], lowerWick >= ${cfg.pinMinWickBodyRatio}*body, upperWickRatio <= ${cfg.pinMaxOppositeWickRatio} after UPTREND`,
          `Bar #${i}: lower-wick test (${(g.lowerWick / Math.max(1e-12, g.body)).toFixed(2)}x body) near uptrend highs.`,
          ['Hanging Man without bearish next-bar follow-through often resolves as continued uptrend.']
        );
      } else {
        pushDetection(
          'hammer',
          'Hammer',
          'single',
          'BULLISH',
          i,
          i,
          ctx,
          `bodyRatio in (0.10,0.36], lowerWick >= ${cfg.pinMinWickBodyRatio}*body, upperWickRatio <= ${cfg.pinMaxOppositeWickRatio}`,
          `Bar #${i}: lower-wick rejection (${(g.lowerWick / Math.max(1e-12, g.body)).toFixed(2)}x body) closing near top.`,
          ctx === 'DOWNTREND' ? [] : ['Hammer outside a clear downtrend has weaker reversal meaning.']
        );
      }
    }

    // Pin-top morphology: Shooting Star (uptrend) vs Inverted Hammer (downtrend/base)
    const isUpperPinMorphology =
      g.bodyRatio > cfg.dojiMaxBodyRatio &&
      g.bodyRatio <= 0.36 &&
      g.upperWick >= g.body * cfg.pinMinWickBodyRatio &&
      g.lowerWickRatio <= cfg.pinMaxOppositeWickRatio;

    if (isUpperPinMorphology) {
      if (ctx === 'DOWNTREND') {
        pushDetection(
          'inverted_hammer',
          'Inverted Hammer',
          'single',
          'BULLISH',
          i,
          i,
          ctx,
          `bodyRatio in (0.10,0.36], upperWick >= ${cfg.pinMinWickBodyRatio}*body, lowerWickRatio <= ${cfg.pinMaxOppositeWickRatio} after DOWNTREND`,
          `Bar #${i}: upper-wick probe (${(g.upperWick / Math.max(1e-12, g.body)).toFixed(2)}x body) in downtrend.`,
          ['Inverted Hammer strictly requires next-candle confirmation above its body.']
        );
      } else {
        pushDetection(
          'shooting_star',
          'Shooting Star',
          'single',
          'BEARISH',
          i,
          i,
          ctx,
          `bodyRatio in (0.10,0.36], upperWick >= ${cfg.pinMinWickBodyRatio}*body, lowerWickRatio <= ${cfg.pinMaxOppositeWickRatio}`,
          `Bar #${i}: upper-wick rejection (${(g.upperWick / Math.max(1e-12, g.body)).toFixed(2)}x body) closing near lows.`,
          ctx === 'UPTREND' ? [] : ['Shooting Star outside an uptrend is weaker than at swing highs.']
        );
      }
    }

    // Marubozu (strong full-body momentum candle)
    if (g.bodyRatio >= cfg.marubozuMinBodyRatio) {
      if (g.isBull) {
        pushDetection(
          'marubozu_bullish',
          'Bullish Marubozu',
          'single',
          'BULLISH',
          i,
          i,
          ctx,
          `close > open and body/range >= ${cfg.marubozuMinBodyRatio}`,
          `Bar #${i}: full bullish body ${(g.bodyRatio * 100).toFixed(1)}% of range with minimal wicks.`,
          ['Late-trend Marubozu can represent climax buying near resistance rather than fresh continuation.']
        );
      } else if (g.isBear) {
        pushDetection(
          'marubozu_bearish',
          'Bearish Marubozu',
          'single',
          'BEARISH',
          i,
          i,
          ctx,
          `close < open and body/range >= ${cfg.marubozuMinBodyRatio}`,
          `Bar #${i}: full bearish body ${(g.bodyRatio * 100).toFixed(1)}% of range with minimal wicks.`,
          ['Late-decline Marubozu can mark capitulation exhaustion near support.']
        );
      }
    }

    // Spinning Top & High-Wave Candle
    if (
      g.bodyRatio > cfg.dojiMaxBodyRatio &&
      g.bodyRatio <= 0.30 &&
      g.upperWickRatio >= 0.25 &&
      g.lowerWickRatio >= 0.25
    ) {
      const atr = atr14[i];
      if (atr != null && g.range >= atr * 1.35) {
        pushDetection(
          'high_wave',
          'High-Wave Candle',
          'single',
          'NEUTRAL',
          i,
          i,
          ctx,
          'bodyRatio <= 0.30, both wicks >= 0.25*range, range >= 1.35*ATR(14)',
          `Bar #${i}: expanded range ${(g.range / atr).toFixed(2)}x ATR with wide dual wicks and small central body.`,
          ['Signals heightened confusion/liquidity sweep on both sides of value.']
        );
      } else {
        pushDetection(
          'spinning_top',
          'Spinning Top',
          'single',
          'NEUTRAL',
          i,
          i,
          ctx,
          '0.10 < bodyRatio <= 0.30, upperWickRatio >= 0.25, lowerWickRatio >= 0.25',
          `Bar #${i}: symmetric small body (${(g.bodyRatio * 100).toFixed(1)}%) flanked by upper & lower wicks.`,
          ['Neutral pause candle; direction depends on breakout side of its high/low.']
        );
      }
    }

    // ---------------------------------------------------------
    // 2. TWO-CANDLE PATTERNS (10 formations)
    // ---------------------------------------------------------
    if (i >= 1) {
      const b0 = bars[i - 1];
      const g0 = getCandleGeometry(b0);
      const ctx2 = inferCausalTrendContext(bars, ema10, i - 1, cfg.trendLookbackBars);

      // Inside Bar / Outside Bar (strict high/low containment)
      if (b.h <= b0.h && b.l >= b0.l && (b.h < b0.h || b.l > b0.l)) {
        pushDetection(
          'inside_bar',
          'Inside Bar',
          'two_candle',
          'NEUTRAL',
          i - 1,
          i,
          ctx2,
          'high[i] <= high[i-1] and low[i] >= low[i-1] with strictly smaller range',
          `Bars #${i - 1}..#${i}: child range [${b.l.toFixed(4)}, ${b.h.toFixed(4)}] contained inside mother bar [${b0.l.toFixed(4)}, ${b0.h.toFixed(4)}].`,
          ['Inside bar indicates short-term contraction; direction resolves on mother-bar breakout.']
        );
      } else if (b.h > b0.h && b.l < b0.l) {
        pushDetection(
          'outside_bar',
          'Outside Bar',
          'two_candle',
          g.isBull ? 'BULLISH' : g.isBear ? 'BEARISH' : 'NEUTRAL',
          i - 1,
          i,
          ctx2,
          'high[i] > high[i-1] and low[i] < low[i-1]',
          `Bars #${i - 1}..#${i}: bar #${i} engulfs entire high-low range of bar #${i - 1}.`,
          ['Outside bars frequently sweep stops on both sides before settling.']
        );
      }

      // Bullish Engulfing / Bearish Engulfing
      if (g0.isBear && g.isBull && b.o <= b0.c && b.c >= b0.o && g.body > g0.body) {
        pushDetection(
          'bullish_engulfing',
          'Bullish Engulfing',
          'two_candle',
          'BULLISH',
          i - 1,
          i,
          ctx2,
          'bar[i-1] bearish, bar[i] bullish, open[i] <= close[i-1] and close[i] >= open[i-1] and body[i] > body[i-1]',
          `Bars #${i - 1}..#${i}: bullish body (${g.body.toFixed(4)}) fully engulfs prior bearish body (${g0.body.toFixed(4)}).`,
          ctx2 !== 'DOWNTREND' ? ['Engulfing patterns occurring mid-range have lower reversal reliability.'] : []
        );
      } else if (g0.isBull && g.isBear && b.o >= b0.c && b.c <= b0.o && g.body > g0.body) {
        pushDetection(
          'bearish_engulfing',
          'Bearish Engulfing',
          'two_candle',
          'BEARISH',
          i - 1,
          i,
          ctx2,
          'bar[i-1] bullish, bar[i] bearish, open[i] >= close[i-1] and close[i] <= open[i-1] and body[i] > body[i-1]',
          `Bars #${i - 1}..#${i}: bearish body (${g.body.toFixed(4)}) fully engulfs prior bullish body (${g0.body.toFixed(4)}).`,
          ctx2 !== 'UPTREND' ? ['Engulfing patterns without prior upswing exhaustion carry more noise.'] : []
        );
      }

      // Bullish Harami / Bearish Harami
      if (g0.isBear && g0.bodyRatio >= 0.45 && g.isBull && b.o >= b0.c && b.c <= b0.o && g.body < g0.body * 0.65) {
        pushDetection(
          'bullish_harami',
          'Bullish Harami',
          'two_candle',
          'BULLISH',
          i - 1,
          i,
          ctx2,
          'large bearish mother body contains smaller bullish body inside [close[i-1], open[i-1]]',
          `Bars #${i - 1}..#${i}: small bullish body inside prior bearish body.`,
          ['Harami shows momentum pause rather than confirmed reversal; watch break of mother bar.']
        );
      } else if (
        g0.isBull &&
        g0.bodyRatio >= 0.45 &&
        g.isBear &&
        b.o <= b0.c &&
        b.c >= b0.o &&
        g.body < g0.body * 0.65
      ) {
        pushDetection(
          'bearish_harami',
          'Bearish Harami',
          'two_candle',
          'BEARISH',
          i - 1,
          i,
          ctx2,
          'large bullish mother body contains smaller bearish body inside [open[i-1], close[i-1]]',
          `Bars #${i - 1}..#${i}: small bearish body inside prior bullish body.`,
          ['Harami shows momentum pause rather than confirmed reversal; watch break of mother bar.']
        );
      }

      // Piercing Line & Dark Cloud Cover (adapted cleanly for both gapped markets and 24/7 crypto closes)
      const prevMid = (b0.o + b0.c) / 2;
      if (g0.isBear && g0.bodyRatio >= 0.45 && g.isBull && b.o <= b0.l * 1.002 && b.c > prevMid && b.c < b0.o) {
        pushDetection(
          'piercing_line',
          'Piercing Line',
          'two_candle',
          'BULLISH',
          i - 1,
          i,
          ctx2,
          'bearish bar[i-1], bullish bar[i] opens at/below prior low tolerance and closes > 50% into prior body',
          `Bars #${i - 1}..#${i}: close ${b.c.toFixed(4)} penetrated past prior midpoint ${prevMid.toFixed(4)}.`,
          ['Crypto 24/7 markets rarely print true overnight gaps; open <= prior close+tolerance evaluated.']
        );
      } else if (
        g0.isBull &&
        g0.bodyRatio >= 0.45 &&
        g.isBear &&
        b.o >= b0.h * 0.998 &&
        b.c < prevMid &&
        b.c > b0.o
      ) {
        pushDetection(
          'dark_cloud_cover',
          'Dark Cloud Cover',
          'two_candle',
          'BEARISH',
          i - 1,
          i,
          ctx2,
          'bullish bar[i-1], bearish bar[i] opens near/above prior high and closes < 50% into prior body',
          `Bars #${i - 1}..#${i}: close ${b.c.toFixed(4)} closed below prior midpoint ${prevMid.toFixed(4)}.`,
          ['Strength increases when upper wick also rejects key resistance.']
        );
      }

      // Tweezer Top & Tweezer Bottom
      const tolFrac = cfg.tweezerTolerancePct / 100;
      if (
        b.h > 0 &&
        Math.abs(b.h - b0.h) / b.h <= tolFrac &&
        g0.isBull &&
        g.isBear &&
        g0.upperWickRatio >= 0.15 &&
        g.upperWickRatio >= 0.15
      ) {
        pushDetection(
          'tweezer_top',
          'Tweezer Top',
          'two_candle',
          'BEARISH',
          i - 1,
          i,
          ctx2,
          `|high[i] - high[i-1]| / high[i] <= ${cfg.tweezerTolerancePct}%, bullish then bearish bar rejection`,
          `Bars #${i - 1}..#${i}: matching highs (${b0.h.toFixed(4)} & ${b.h.toFixed(4)}) with upper rejection.`,
          []
        );
      }
      if (
        b.l > 0 &&
        Math.abs(b.l - b0.l) / b.l <= tolFrac &&
        g0.isBear &&
        g.isBull &&
        g0.lowerWickRatio >= 0.15 &&
        g.lowerWickRatio >= 0.15
      ) {
        pushDetection(
          'tweezer_bottom',
          'Tweezer Bottom',
          'two_candle',
          'BULLISH',
          i - 1,
          i,
          ctx2,
          `|low[i] - low[i-1]| / low[i] <= ${cfg.tweezerTolerancePct}%, bearish then bullish bar bounce`,
          `Bars #${i - 1}..#${i}: matching lows (${b0.l.toFixed(4)} & ${b.l.toFixed(4)}) with lower rejection.`,
          []
        );
      }
    }

    // ---------------------------------------------------------
    // 3. THREE-CANDLE PATTERNS (10 formations)
    // ---------------------------------------------------------
    if (i >= 2) {
      const b0 = bars[i - 2];
      const b1 = bars[i - 1];
      const b2 = b;
      const g0 = getCandleGeometry(b0);
      const g1 = getCandleGeometry(b1);
      const g2 = getCandleGeometry(b2);
      const ctx3 = inferCausalTrendContext(bars, ema10, i - 2, cfg.trendLookbackBars);
      const mid0 = (b0.o + b0.c) / 2;

      // Morning Star / Morning Doji Star
      const smallMid = g1.body < g0.body * 0.45 && g1.bodyTop <= b0.o && g1.bodyBot <= Math.max(b0.c, b1.o) + b0.c * 0.002;
      if (g0.isBear && g0.bodyRatio >= 0.4 && smallMid && g2.isBull && b2.c > mid0 && g2.bodyRatio >= 0.4) {
        const isDojiStar = g1.bodyRatio <= cfg.dojiMaxBodyRatio;
        pushDetection(
          isDojiStar ? 'morning_doji_star' : 'morning_star',
          isDojiStar ? 'Morning Doji Star' : 'Morning Star',
          'three_candle',
          'BULLISH',
          i - 2,
          i,
          ctx3,
          'large bearish bar, small-body/doji middle star near lows, strong bullish 3rd bar closing above bar-1 midpoint',
          `Bars #${i - 2}..#${i}: 3-bar bullish transition reclaiming past ${mid0.toFixed(4)}.`,
          ctx3 !== 'DOWNTREND' ? ['Reversal reliability improves markedly when preceded by an extended downtrend.'] : []
        );
      }

      // Evening Star / Evening Doji Star
      const smallHighMid = g1.body < g0.body * 0.45 && g1.bodyBot >= b0.o && g1.bodyTop >= Math.min(b0.c, b1.o) - b0.c * 0.002;
      if (g0.isBull && g0.bodyRatio >= 0.4 && smallHighMid && g2.isBear && b2.c < mid0 && g2.bodyRatio >= 0.4) {
        const isDojiStar = g1.bodyRatio <= cfg.dojiMaxBodyRatio;
        pushDetection(
          isDojiStar ? 'evening_doji_star' : 'evening_star',
          isDojiStar ? 'Evening Doji Star' : 'Evening Star',
          'three_candle',
          'BEARISH',
          i - 2,
          i,
          ctx3,
          'large bullish bar, small-body/doji middle star near highs, strong bearish 3rd bar closing below bar-1 midpoint',
          `Bars #${i - 2}..#${i}: 3-bar bearish transition closing below ${mid0.toFixed(4)}.`,
          ctx3 !== 'UPTREND' ? ['Reversal reliability improves markedly when preceded by an extended uptrend.'] : []
        );
      }

      // Three White Soldiers
      if (
        g0.isBull &&
        g1.isBull &&
        g2.isBull &&
        g0.bodyRatio >= 0.5 &&
        g1.bodyRatio >= 0.5 &&
        g2.bodyRatio >= 0.5 &&
        b1.c > b0.c &&
        b2.c > b1.c &&
        b1.o >= b0.o &&
        b1.o <= b0.c &&
        b2.o >= b1.o &&
        b2.o <= b1.c
      ) {
        pushDetection(
          'three_white_soldiers',
          'Three White Soldiers',
          'three_candle',
          'BULLISH',
          i - 2,
          i,
          ctx3,
          'three consecutive strong bullish candles each closing higher with opens within prior body',
          `Bars #${i - 2}..#${i}: progressive closes ${b0.c.toFixed(4)} -> ${b1.c.toFixed(4)} -> ${b2.c.toFixed(4)}.`,
          ['After a steep rally, 3 wide-range candles can reflect short-term overextension/pullback risk.']
        );
      }

      // Three Black Crows
      if (
        g0.isBear &&
        g1.isBear &&
        g2.isBear &&
        g0.bodyRatio >= 0.5 &&
        g1.bodyRatio >= 0.5 &&
        g2.bodyRatio >= 0.5 &&
        b1.c < b0.c &&
        b2.c < b1.c &&
        b1.o <= b0.o &&
        b1.o >= b0.c &&
        b2.o <= b1.o &&
        b2.o >= b1.c
      ) {
        pushDetection(
          'three_black_crows',
          'Three Black Crows',
          'three_candle',
          'BEARISH',
          i - 2,
          i,
          ctx3,
          'three consecutive strong bearish candles each closing lower with opens within prior body',
          `Bars #${i - 2}..#${i}: progressive lower closes ${b0.c.toFixed(4)} -> ${b1.c.toFixed(4)} -> ${b2.c.toFixed(4)}.`,
          ['Watch for mean-reversion bounce if 3rd crow reaches oversold HTF support.']
        );
      }

      // Three Inside Up / Down (Harami + breakout confirmation)
      if (
        g0.isBear &&
        g0.bodyRatio >= 0.45 &&
        g1.isBull &&
        b1.o >= b0.c &&
        b1.c <= b0.o &&
        g2.isBull &&
        b2.c > b0.o
      ) {
        pushDetection(
          'three_inside_up',
          'Three Inside Up',
          'three_candle',
          'BULLISH',
          i - 2,
          i,
          ctx3,
          'bullish harami (bars i-2..i-1) confirmed by bar[i] closing above mother open',
          `Bars #${i - 2}..#${i}: bullish harami followed by close above ${b0.o.toFixed(4)}.`,
          []
        );
      } else if (
        g0.isBull &&
        g0.bodyRatio >= 0.45 &&
        g1.isBear &&
        b1.o <= b0.c &&
        b1.c >= b0.o &&
        g2.isBear &&
        b2.c < b0.o
      ) {
        pushDetection(
          'three_inside_down',
          'Three Inside Down',
          'three_candle',
          'BEARISH',
          i - 2,
          i,
          ctx3,
          'bearish harami (bars i-2..i-1) confirmed by bar[i] closing below mother open',
          `Bars #${i - 2}..#${i}: bearish harami followed by close below ${b0.o.toFixed(4)}.`,
          []
        );
      }

      // Three Outside Up / Down (Engulfing + continuation close)
      if (
        g0.isBear &&
        g1.isBull &&
        b1.o <= b0.c &&
        b1.c >= b0.o &&
        g1.body > g0.body &&
        g2.isBull &&
        b2.c > b1.c
      ) {
        pushDetection(
          'three_outside_up',
          'Three Outside Up',
          'three_candle',
          'BULLISH',
          i - 2,
          i,
          ctx3,
          'bullish engulfing confirmed by higher close on bar[i]',
          `Bars #${i - 2}..#${i}: bullish engulfing confirmed with higher close ${b2.c.toFixed(4)}.`,
          []
        );
      } else if (
        g0.isBull &&
        g1.isBear &&
        b1.o >= b0.c &&
        b1.c <= b0.o &&
        g1.body > g0.body &&
        g2.isBear &&
        b2.c < b1.c
      ) {
        pushDetection(
          'three_outside_down',
          'Three Outside Down',
          'three_candle',
          'BEARISH',
          i - 2,
          i,
          ctx3,
          'bearish engulfing confirmed by lower close on bar[i]',
          `Bars #${i - 2}..#${i}: bearish engulfing confirmed with lower close ${b2.c.toFixed(4)}.`,
          []
        );
      }
    }

    // ---------------------------------------------------------
    // 4. MULTI-CANDLE SEQUENCES (causal state machines)
    // ---------------------------------------------------------
    // 4a. Inside-Bar Breakout (bar i breaks mother bar of inside bar at i-1)
    if (i >= 2 && bars[i - 1].h <= bars[i - 2].h && bars[i - 1].l >= bars[i - 2].l) {
      if (b.c > bars[i - 2].h) {
        pushDetection(
          'inside_bar_breakout_up',
          'Inside Bar Upside Breakout',
          'sequence',
          'BULLISH',
          i - 2,
          i,
          ctx,
          'bar[i-1] inside bar[i-2], close[i] > high[i-2]',
          `Bars #${i - 2}..#${i}: upside expansion out of inside-bar compression above ${bars[i - 2].h.toFixed(4)}.`,
          []
        );
      } else if (b.c < bars[i - 2].l) {
        pushDetection(
          'inside_bar_breakout_down',
          'Inside Bar Downside Breakout',
          'sequence',
          'BEARISH',
          i - 2,
          i,
          ctx,
          'bar[i-1] inside bar[i-2], close[i] < low[i-2]',
          `Bars #${i - 2}..#${i}: downside expansion out of inside-bar compression below ${bars[i - 2].l.toFixed(4)}.`,
          []
        );
      }
    }

    // 4b. Failed Expansion Sequence (breakout bar immediately followed by engulfing/reclaiming failure)
    if (i >= 4) {
      const atr = atr14[i - 1];
      const priorHigh = Math.max(bars[i - 4].h, bars[i - 3].h, bars[i - 2].h);
      const priorLow = Math.min(bars[i - 4].l, bars[i - 3].l, bars[i - 2].l);
      const bPrev = bars[i - 1];
      if (atr && bPrev.h > priorHigh && bPrev.h - bPrev.l >= atr * 1.1 && b.c < priorHigh) {
        pushDetection(
          'failed_expansion_up',
          'Failed Upside Expansion Sequence',
          'sequence',
          'BEARISH',
          i - 4,
          i,
          ctx,
          'wide expansion bar[i-1] breaks 3-bar high, followed immediately by close[i] < breakout level',
          `Bars #${i - 4}..#${i}: failed expansion above ${priorHigh.toFixed(4)}; bar #${i} closed back at ${b.c.toFixed(4)}.`,
          []
        );
      } else if (atr && bPrev.l < priorLow && bPrev.h - bPrev.l >= atr * 1.1 && b.c > priorLow) {
        pushDetection(
          'failed_expansion_down',
          'Failed Downside Expansion Sequence',
          'sequence',
          'BULLISH',
          i - 4,
          i,
          ctx,
          'wide expansion bar[i-1] breaks 3-bar low, followed immediately by close[i] > breakdown level',
          `Bars #${i - 4}..#${i}: failed breakdown below ${priorLow.toFixed(4)}; bar #${i} reclaimed ${b.c.toFixed(4)}.`,
          []
        );
      }
    }

    // 4c. Wick Rejection Cluster (>= 2 long wicks on same side across 3 bars)
    if (i >= 2) {
      let upRejects = 0;
      let dnRejects = 0;
      for (let k = i - 2; k <= i; k++) {
        const gk = getCandleGeometry(bars[k]);
        if (gk.upperWickRatio >= 0.45) upRejects++;
        if (gk.lowerWickRatio >= 0.45) dnRejects++;
      }
      if (upRejects >= 2) {
        pushDetection(
          'wick_rejection_cluster_up',
          'Upper Wick Rejection Cluster',
          'sequence',
          'BEARISH',
          i - 2,
          i,
          ctx,
          '>= 2 bars within 3-bar window with upperWick/range >= 0.45',
          `Bars #${i - 2}..#${i}: repeated upper supply wicks (${upRejects}/3 bars >= 45% upper wick).`,
          []
        );
      }
      if (dnRejects >= 2) {
        pushDetection(
          'wick_rejection_cluster_down',
          'Lower Wick Rejection Cluster',
          'sequence',
          'BULLISH',
          i - 2,
          i,
          ctx,
          '>= 2 bars within 3-bar window with lowerWick/range >= 0.45',
          `Bars #${i - 2}..#${i}: repeated lower demand wicks (${dnRejects}/3 bars >= 45% lower wick).`,
          []
        );
      }
    }

    // 4d. Range Compression vs Volatility Expansion Sequences (5-bar causal windows)
    if (i >= 5 && atr14[i] != null && (atr14[i] as number) > 0) {
      const atr = atr14[i] as number;
      let maxTr = 0;
      let sumTr = 0;
      for (let k = i - 4; k <= i; k++) {
        const tr = bars[k].h - bars[k].l;
        sumTr += tr;
        if (tr > maxTr) maxTr = tr;
      }
      const avgTr5 = sumTr / 5;
      if (avgTr5 <= atr * 0.62 && maxTr <= atr * 0.85) {
        pushDetection(
          'range_compression',
          'Range Compression Sequence',
          'sequence',
          'NEUTRAL',
          i - 4,
          i,
          ctx,
          '5-bar average range <= 0.62*ATR(14) and max 5-bar range <= 0.85*ATR(14)',
          `Bars #${i - 4}..#${i}: tight compression (${(avgTr5 / atr).toFixed(2)}x ATR average bar range).`,
          ['Volatility compression does not predict breakout direction on its own.']
        );
      } else if (g.range >= atr * 1.85 && bars[i - 1].h - bars[i - 1].l <= atr * 1.1) {
        pushDetection(
          'volatility_expansion',
          'Volatility Expansion Impulse',
          'sequence',
          g.isBull ? 'BULLISH' : g.isBear ? 'BEARISH' : 'NEUTRAL',
          i - 2,
          i,
          ctx,
          'bar[i] range >= 1.85*ATR(14) expanding out of normal/compressed bar[i-1]',
          `Bars #${i - 2}..#${i}: range expansion ${(g.range / atr).toFixed(2)}x ATR(14).`,
          []
        );
      }
    }

    // 4e. Consecutive Directional Momentum Sequences (emit at threshold & avoid noisy duplicate every bar)
    const mLen = cfg.minConsecutiveMomentum;
    if (i >= mLen) {
      let bullRun = 0;
      let bearRun = 0;
      for (let k = i; k >= 0; k--) {
        if (bars[k].c > bars[k].o && (k === i || bars[k].c <= bars[k + 1].c)) bullRun++;
        else break;
      }
      for (let k = i; k >= 0; k--) {
        if (bars[k].c < bars[k].o && (k === i || bars[k].c >= bars[k + 1].c)) bearRun++;
        else break;
      }
      if (bullRun === mLen || (bullRun >= mLen + 2 && bullRun % 2 === 0)) {
        pushDetection(
          'consecutive_bullish_momentum',
          'Consecutive Bullish Momentum Sequence',
          'sequence',
          'BULLISH',
          i - bullRun + 1,
          i,
          ctx,
          `>= ${mLen} consecutive ascending bullish closes`,
          `Bars #${i - bullRun + 1}..#${i}: ${bullRun} consecutive bullish ascending closes.`,
          ['Extended momentum runs carry mean-reversion pullback risk near HTF supply.']
        );
      }
      if (bearRun === mLen || (bearRun >= mLen + 2 && bearRun % 2 === 0)) {
        pushDetection(
          'consecutive_bearish_momentum',
          'Consecutive Bearish Momentum Sequence',
          'sequence',
          'BEARISH',
          i - bearRun + 1,
          i,
          ctx,
          `>= ${mLen} consecutive descending bearish closes`,
          `Bars #${i - bearRun + 1}..#${i}: ${bearRun} consecutive bearish descending closes.`,
          ['Extended selloff runs can bounce sharply off liquidity pools.']
        );
      }
    }

    // 4f. Breakout & Retest Sequence (causal check: break bar at i-2..i-3, pullback bar tests level & holds, bar i resumes)
    if (i >= 10) {
      const boxEnd = i - 4;
      const boxStart = i - 10;
      let boxHi = -Infinity;
      let boxLo = Infinity;
      for (let k = boxStart; k <= boxEnd; k++) {
        if (bars[k].h > boxHi) boxHi = bars[k].h;
        if (bars[k].l < boxLo) boxLo = bars[k].l;
      }
      const brk = bars[i - 3];
      const pull = bars[i - 1];
      if (brk.c > boxHi && bars[i - 2].c >= boxHi * 0.997 && pull.l <= boxHi * 1.003 && pull.c >= boxHi * 0.998 && b.c > pull.h) {
        pushDetection(
          'breakout_retest_bullish',
          'Bullish Breakout & Retest Sequence',
          'sequence',
          'BULLISH',
          i - 6,
          i,
          ctx,
          'breakout close above prior 7-bar high, pullback holds near breakout level, continuation close above pullback high',
          `Bars #${i - 6}..#${i}: broke ${boxHi.toFixed(4)}, retested near ${(pull.l).toFixed(4)}, resumed to ${b.c.toFixed(4)}.`,
          []
        );
      } else if (brk.c < boxLo && bars[i - 2].c <= boxLo * 1.003 && pull.h >= boxLo * 0.997 && pull.c <= boxLo * 1.002 && b.c < pull.l) {
        pushDetection(
          'breakout_retest_bearish',
          'Bearish Breakdown & Retest Sequence',
          'sequence',
          'BEARISH',
          i - 6,
          i,
          ctx,
          'breakdown close below prior 7-bar low, bounce retests level from below, continuation close below pullback low',
          `Bars #${i - 6}..#${i}: broke below ${boxLo.toFixed(4)}, retested near ${pull.h.toFixed(4)}, resumed to ${b.c.toFixed(4)}.`,
          []
        );
      }
    }

    // 4g. Continuation Pullback & Exhaustion Sequences
    if (i >= 6) {
      // Measured impulse -> shallow 2-bar pullback -> resumption
      const impStart = bars[i - 6].o;
      const impPeak = Math.max(bars[i - 4].h, bars[i - 3].h);
      const impLow = Math.min(bars[i - 4].l, bars[i - 3].l);
      const avgVol = avgPriorVolume(bars, i, 12);
      if (
        bars[i - 4].c > impStart * 1.008 &&
        bars[i - 2].c < bars[i - 3].c &&
        bars[i - 1].l > impStart + (impPeak - impStart) * 0.35 &&
        g.isBull &&
        b.c > bars[i - 1].h
      ) {
        pushDetection(
          'bullish_continuation_sequence',
          'Bullish Impulse-Pullback Continuation',
          'sequence',
          'BULLISH',
          i - 6,
          i,
          ctx,
          'bullish impulse leg followed by shallow (<65%) contraction pullback and continuation close',
          `Bars #${i - 6}..#${i}: shallow pullback held >35% impulse before bullish trigger ${b.c.toFixed(4)}.`,
          []
        );
      } else if (
        bars[i - 4].c < impStart * 0.992 &&
        bars[i - 2].c > bars[i - 3].c &&
        bars[i - 1].h < impStart - (impStart - impLow) * 0.35 &&
        g.isBear &&
        b.c < bars[i - 1].l
      ) {
        pushDetection(
          'bearish_continuation_sequence',
          'Bearish Impulse-Pullback Continuation',
          'sequence',
          'BEARISH',
          i - 6,
          i,
          ctx,
          'bearish impulse leg followed by shallow (<65%) bounce and continuation close',
          `Bars #${i - 6}..#${i}: shallow bounce stayed below 65% retrace before bearish break ${b.c.toFixed(4)}.`,
          []
        );
      }

      // Reversal Exhaustion Sequence: climax range expansion + high volume + immediate counter-close
      if (
        atr14[i - 1] != null &&
        bars[i - 1].h - bars[i - 1].l >= (atr14[i - 1] as number) * 1.65 &&
        avgVol != null &&
        bars[i - 1].v >= avgVol * 1.6 &&
        ((bars[i - 1].c > bars[i - 1].o && g.isBear && b.c < (bars[i - 1].o + bars[i - 1].c) / 2) ||
          (bars[i - 1].c < bars[i - 1].o && g.isBull && b.c > (bars[i - 1].o + bars[i - 1].c) / 2))
      ) {
        const dir: PatternBias = g.isBull ? 'BULLISH' : 'BEARISH';
        pushDetection(
          'reversal_exhaustion_sequence',
          'Climax Exhaustion & Counter-Close Sequence',
          'sequence',
          dir,
          i - 2,
          i,
          ctx,
          'climax bar (>=1.65*ATR & >=1.6x avg volume) followed immediately by >50% opposing close reclaim',
          `Bars #${i - 2}..#${i}: climax bar rejected with immediate opposing close to ${b.c.toFixed(4)}.`,
          []
        );
      }
    }
  }

  const countsByPattern: Record<string, number> = {};
  for (const d of detections) {
    countsByPattern[d.patternKey] = (countsByPattern[d.patternKey] ?? 0) + 1;
  }

  const latestStart = Math.max(0, scanEnd - 10);
  const latestPatterns = detections.filter((d) => d.endIndex >= latestStart).slice(-12);

  return {
    barCount: n,
    closedBarCount,
    configUsed: cfg,
    detections,
    countsByPattern,
    latestPatterns,
    noLookaheadGuaranteed: true,
  };
}
