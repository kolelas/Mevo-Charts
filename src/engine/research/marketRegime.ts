import type { Bar } from '../../types/mevo.ts';
import { calcADX, calcATR, calcBB, calcEMA, calcRSI } from '../indicators.ts';

export type DetailedMarketRegime =
  | 'strong_uptrend'
  | 'strong_downtrend'
  | 'weak_trend'
  | 'sideways'
  | 'range_bound'
  | 'high_volatility_expansion'
  | 'low_volatility_compression'
  | 'momentum_acceleration'
  | 'momentum_exhaustion'
  | 'volatility_transition'
  | 'trend_to_range_transition'
  | 'range_to_trend_transition';

export interface RegimeObservation {
  barIndex: number;
  t: number;
  regime: DetailedMarketRegime;
  secondaryFlags: DetailedMarketRegime[];
  metrics: {
    adx14: number | null;
    emaSpreadPct: number | null;
    bbBandwidthPct: number | null;
    compressionRatio: number | null;
    linearRSquared20: number | null;
    rsi14: number | null;
    roc5Pct: number | null;
  };
}

export interface RegimeTransitionEvent {
  barIndex: number;
  t: number;
  fromRegime: DetailedMarketRegime;
  toRegime: DetailedMarketRegime;
}

export interface RegimeBreakdownRow {
  regime: DetailedMarketRegime;
  barCount: number;
  sharePct: number;
  avgNextBarReturnPct: number | null;
  avgNext5BarReturnPct: number | null;
  avgBarRangePct: number | null;
  avgRsi14: number | null;
}

export interface MarketRegimeReport {
  barCount: number;
  currentRegime: DetailedMarketRegime;
  currentSecondaryFlags: DetailedMarketRegime[];
  currentExplanation: string;
  observations: RegimeObservation[];
  countsByRegime: Partial<Record<DetailedMarketRegime, number>>;
  transitions: RegimeTransitionEvent[];
  breakdown: RegimeBreakdownRow[];
  noLookaheadGuaranteed: true;
}

function causalWindowRSquared(closes: number[], endIdx: number, len = 20): number | null {
  const start = endIdx - len + 1;
  if (start < 0 || endIdx >= closes.length) return null;
  let sx = 0;
  let sy = 0;
  for (let i = start; i <= endIdx; i++) {
    sx += i - start;
    sy += closes[i];
  }
  const mx = sx / len;
  const my = sy / len;
  let num = 0;
  let dx2 = 0;
  let dy2 = 0;
  for (let i = start; i <= endIdx; i++) {
    const dx = i - start - mx;
    const dy = closes[i] - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  if (dx2 <= 1e-12 || dy2 <= 1e-12) return 0;
  return (num * num) / (dx2 * dy2);
}

/**
 * Causal, bar-by-bar multi-method Market Regime Classifier across 12 distinct structural,
 * directional, volatility, momentum, and transition regimes.
 */
export function classifyMarketRegimes(bars: Bar[]): MarketRegimeReport {
  const closedEnd = bars.length > 0 && bars[bars.length - 1].isClosed === false ? bars.length - 1 : bars.length;
  if (closedEnd < 25) {
    return {
      barCount: closedEnd,
      currentRegime: 'sideways',
      currentSecondaryFlags: [],
      currentExplanation: 'Insufficient closed bars (< 25) for multi-method regime classification; defaulting to neutral sideways.',
      observations: [],
      countsByRegime: {},
      transitions: [],
      breakdown: [],
      noLookaheadGuaranteed: true,
    };
  }

  const slice = bars.slice(0, closedEnd);
  const closes = slice.map((b) => b.c);
  const ema20 = calcEMA(closes, 20);
  const ema50 = calcEMA(closes, 50);
  const atr14 = calcATR(slice, 14);
  const adxRes = calcADX(slice, 14);
  const bb = calcBB(closes, 20, 2);
  const rsi14 = calcRSI(closes, 14);

  const observations: RegimeObservation[] = [];
  const countsByRegime: Partial<Record<DetailedMarketRegime, number>> = {};
  const transitions: RegimeTransitionEvent[] = [];

  for (let i = 0; i < closedEnd; i++) {
    const adx = adxRes.adx[i] ?? null;
    const pdi = adxRes.pdi[i] ?? null;
    const mdi = adxRes.mdi[i] ?? null;
    const e20 = ema20[i] ?? null;
    const e50 = ema50[i] ?? null;
    const atr = atr14[i] ?? null;
    const mid = bb.mid[i] ?? null;
    const up = bb.up[i] ?? null;
    const dn = bb.dn[i] ?? null;
    const rsi = rsi14[i] ?? null;

    const emaSpreadPct = e20 != null && e50 != null && e50 > 0 ? ((e20 - e50) / e50) * 100 : null;
    const bbBandwidthPct = mid != null && up != null && dn != null && mid > 0 ? ((up - dn) / mid) * 100 : null;

    let compressionRatio: number | null = null;
    if (i >= 35 && atr != null) {
      let sum5 = 0;
      let cnt5 = 0;
      let sum35 = 0;
      let cnt35 = 0;
      for (let k = Math.max(0, i - 34); k <= i; k++) {
        const a = atr14[k];
        if (a != null && a > 0) {
          sum35 += a;
          cnt35++;
          if (k >= i - 4) {
            sum5 += a;
            cnt5++;
          }
        }
      }
      if (cnt5 > 0 && cnt35 > 0) {
        compressionRatio = (sum5 / cnt5) / (sum35 / cnt35);
      }
    }

    const linearRSquared20 = causalWindowRSquared(closes, i, 20);
    const roc5Pct = i >= 5 && closes[i - 5] > 0 ? ((closes[i] - closes[i - 5]) / closes[i - 5]) * 100 : null;
    const prevRoc5Pct = i >= 10 && closes[i - 10] > 0 ? ((closes[i - 5] - closes[i - 10]) / closes[i - 10]) * 100 : null;

    const secondaryFlags: DetailedMarketRegime[] = [];
    const curRange = slice[i].h - slice[i].l;

    if (compressionRatio != null && compressionRatio <= 0.72) {
      secondaryFlags.push('low_volatility_compression');
    } else if (
      (compressionRatio != null && compressionRatio >= 1.38) ||
      (atr != null && curRange >= atr * 1.85)
    ) {
      secondaryFlags.push('high_volatility_expansion');
    }

    // Momentum acceleration / exhaustion checks
    const prevRegime = observations.length ? observations[observations.length - 1].regime : null;
    if (
      roc5Pct != null &&
      prevRoc5Pct != null &&
      Math.abs(roc5Pct) > Math.abs(prevRoc5Pct) * 1.35 &&
      Math.abs(roc5Pct) >= 1.2
    ) {
      secondaryFlags.push('momentum_acceleration');
    }
    if (
      i >= 6 &&
      rsi != null &&
      rsi14[i - 5] != null &&
      ((closes[i] > closes[i - 5] && rsi < (rsi14[i - 5] as number) - 4) ||
        (closes[i] < closes[i - 5] && rsi > (rsi14[i - 5] as number) + 4))
    ) {
      secondaryFlags.push('momentum_exhaustion');
    }

    // Determine primary regime cleanly
    let primary: DetailedMarketRegime = 'sideways';
    const isTrendingStrong = adx != null && adx >= 26 && (linearRSquared20 == null || linearRSquared20 >= 0.42);
    const isBullDir = (emaSpreadPct ?? 0) > 0.25 && (pdi ?? 0) >= (mdi ?? 0);
    const isBearDir = (emaSpreadPct ?? 0) < -0.25 && (mdi ?? 0) >= (pdi ?? 0);

    // Check regime transitions first when volatility or trend breaks from prior state
    if (
      prevRegime === 'low_volatility_compression' &&
      compressionRatio != null &&
      compressionRatio >= 1.15
    ) {
      primary = 'range_to_trend_transition';
    } else if (
      (prevRegime === 'strong_uptrend' || prevRegime === 'strong_downtrend') &&
      adx != null &&
      adx < 21 &&
      (linearRSquared20 ?? 1) < 0.35
    ) {
      primary = 'trend_to_range_transition';
    } else if (
      i >= 2 &&
      observations[i - 1]?.metrics.compressionRatio != null &&
      compressionRatio != null &&
      Math.abs(compressionRatio - (observations[i - 1].metrics.compressionRatio as number)) >= 0.28
    ) {
      primary = 'volatility_transition';
    } else if (secondaryFlags.includes('high_volatility_expansion') && (adx == null || adx < 28)) {
      primary = 'high_volatility_expansion';
    } else if (secondaryFlags.includes('low_volatility_compression')) {
      primary = 'low_volatility_compression';
    } else if (secondaryFlags.includes('momentum_exhaustion') && isTrendingStrong) {
      primary = 'momentum_exhaustion';
    } else if (isTrendingStrong && isBullDir) {
      primary = secondaryFlags.includes('momentum_acceleration') && (adx ?? 0) >= 30 ? 'momentum_acceleration' : 'strong_uptrend';
    } else if (isTrendingStrong && isBearDir) {
      primary = secondaryFlags.includes('momentum_acceleration') && (adx ?? 0) >= 30 ? 'momentum_acceleration' : 'strong_downtrend';
    } else if (adx != null && adx >= 18 && adx < 26) {
      primary = 'weak_trend';
    } else if (bbBandwidthPct != null && bbBandwidthPct < 6.0 && (linearRSquared20 ?? 0) < 0.35) {
      primary = 'range_bound';
    } else {
      primary = 'sideways';
    }

    countsByRegime[primary] = (countsByRegime[primary] ?? 0) + 1;
    if (prevRegime && prevRegime !== primary) {
      transitions.push({
        barIndex: i,
        t: slice[i].t,
        fromRegime: prevRegime,
        toRegime: primary,
      });
    }

    observations.push({
      barIndex: i,
      t: slice[i].t,
      regime: primary,
      secondaryFlags,
      metrics: {
        adx14: adx != null ? Number(adx.toFixed(2)) : null,
        emaSpreadPct: emaSpreadPct != null ? Number(emaSpreadPct.toFixed(3)) : null,
        bbBandwidthPct: bbBandwidthPct != null ? Number(bbBandwidthPct.toFixed(3)) : null,
        compressionRatio: compressionRatio != null ? Number(compressionRatio.toFixed(3)) : null,
        linearRSquared20: linearRSquared20 != null ? Number(linearRSquared20.toFixed(3)) : null,
        rsi14: rsi != null ? Number(rsi.toFixed(2)) : null,
        roc5Pct: roc5Pct != null ? Number(roc5Pct.toFixed(3)) : null,
      },
    });
  }

  // Empirical causal breakdown per regime (using realized outcomes strictly after barIndex inside historical sample)
  const breakdown: RegimeBreakdownRow[] = [];
  const allRegimes = Object.keys(countsByRegime) as DetailedMarketRegime[];
  for (const reg of allRegimes) {
    const matching = observations.filter((o) => o.regime === reg);
    let r1Sum = 0;
    let r1Cnt = 0;
    let r5Sum = 0;
    let r5Cnt = 0;
    let rangePctSum = 0;
    let rsiSum = 0;
    let rsiCnt = 0;

    for (const o of matching) {
      const idx = o.barIndex;
      const c0 = slice[idx].c;
      if (c0 > 0) {
        rangePctSum += ((slice[idx].h - slice[idx].l) / c0) * 100;
        if (idx + 1 < closedEnd) {
          r1Sum += ((slice[idx + 1].c - c0) / c0) * 100;
          r1Cnt++;
        }
        if (idx + 5 < closedEnd) {
          r5Sum += ((slice[idx + 5].c - c0) / c0) * 100;
          r5Cnt++;
        }
      }
      if (o.metrics.rsi14 != null) {
        rsiSum += o.metrics.rsi14;
        rsiCnt++;
      }
    }

    breakdown.push({
      regime: reg,
      barCount: matching.length,
      sharePct: Number(((matching.length / observations.length) * 100).toFixed(2)),
      avgNextBarReturnPct: r1Cnt > 0 ? Number((r1Sum / r1Cnt).toFixed(4)) : null,
      avgNext5BarReturnPct: r5Cnt > 0 ? Number((r5Sum / r5Cnt).toFixed(4)) : null,
      avgBarRangePct: Number((rangePctSum / Math.max(1, matching.length)).toFixed(4)),
      avgRsi14: rsiCnt > 0 ? Number((rsiSum / rsiCnt).toFixed(2)) : null,
    });
  }
  breakdown.sort((a, b) => b.barCount - a.barCount);

  const latest = observations[observations.length - 1];
  const currentExplanation =
    `Regime=${latest.regime}` +
    (latest.secondaryFlags.length ? ` (secondary: ${latest.secondaryFlags.join(', ')})` : '') +
    `: ADX(14)=${latest.metrics.adx14 ?? 'n/a'}, EMA20/50 spread=${latest.metrics.emaSpreadPct ?? 'n/a'}%, ` +
    `R²(20)=${latest.metrics.linearRSquared20 ?? 'n/a'}, compression=${latest.metrics.compressionRatio ?? 'n/a'}.`;

  return {
    barCount: closedEnd,
    currentRegime: latest.regime,
    currentSecondaryFlags: latest.secondaryFlags,
    currentExplanation,
    observations,
    countsByRegime,
    transitions: transitions.slice(-24),
    breakdown,
    noLookaheadGuaranteed: true,
  };
}
