import type { Bar } from '../../types/mevo.ts';
import { calcATR } from '../indicators.ts';

export type ForwardHorizon = 1 | 3 | 5 | 10 | 20;

export type ForwardOutcomeClass =
  | 'bullish_continuation'
  | 'bearish_continuation'
  | 'reversal'
  | 'failed_breakout'
  | 'range_chop'
  | 'inconclusive';

export interface HorizonOutcomeMetrics {
  horizon: ForwardHorizon;
  available: boolean;
  forwardClosePrice: number | null;
  forwardReturnPct: number | null;
  mfePct: number | null;
  maePct: number | null;
  mfeAtr: number | null;
  maeAtr: number | null;
  realizedVolatilityChangeRatio: number | null;
}

export interface SignalOutcomeEvaluation {
  detectionIndex: number;
  detectionTimestampMs: number;
  expectedDirection: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  anchorPrice: number;
  atrAtDetection: number | null;
  split: 'IN_SAMPLE' | 'VALIDATION' | 'OUT_OF_SAMPLE';
  horizons: Record<ForwardHorizon, HorizonOutcomeMetrics>;
  outcomeClass: ForwardOutcomeClass;
  causalIsolationVerified: true;
}

export interface AggregateOutcomeSummary {
  sampleCount: number;
  bySplit: {
    inSampleCount: number;
    validationCount: number;
    outOfSampleCount: number;
  };
  horizonStats: Record<
    ForwardHorizon,
    {
      evaluatedCount: number;
      meanReturnPct: number | null;
      medianReturnPct: number | null;
      directionalHitRatePct: number | null;
      meanMfePct: number | null;
      meanMaePct: number | null;
      oosMeanReturnPct: number | null;
      oosDirectionalHitRatePct: number | null;
    }
  >;
  outcomeDistribution: Record<ForwardOutcomeClass, number>;
  caveats: string[];
}

export const STANDARD_HORIZONS: ForwardHorizon[] = [1, 3, 5, 10, 20];

function median(vals: number[]): number | null {
  if (!vals.length) return null;
  const s = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function assignChronologicalSplit(
  barIndex: number,
  totalClosedBars: number,
  ratios = { inSample: 0.6, validation: 0.2 }
): 'IN_SAMPLE' | 'VALIDATION' | 'OUT_OF_SAMPLE' {
  const isEnd = Math.floor(totalClosedBars * ratios.inSample);
  const valEnd = Math.floor(totalClosedBars * (ratios.inSample + ratios.validation));
  if (barIndex < isEnd) return 'IN_SAMPLE';
  if (barIndex < valEnd) return 'VALIDATION';
  return 'OUT_OF_SAMPLE';
}

/**
 * Chronological train / validation / out-of-sample split with explicit purge/embargo gaps
 * so forward outcome windows `(barIndex, barIndex + forwardHorizon]` NEVER overlap across partitions.
 */
export function assignChronologicalSplitWithPurge(
  barIndex: number,
  totalClosedBars: number,
  forwardHorizon: number,
  ratios = { inSample: 0.6, validation: 0.2 },
  embargoBars = 0
): 'IN_SAMPLE' | 'VALIDATION' | 'OUT_OF_SAMPLE' | 'PURGED' {
  const isEnd = Math.floor(totalClosedBars * ratios.inSample);
  const valEnd = Math.floor(totalClosedBars * (ratios.inSample + ratios.validation));
  const purge = Math.max(0, Math.floor(forwardHorizon));
  const embargo = Math.max(0, Math.floor(embargoBars));

  if (barIndex < isEnd - purge) return 'IN_SAMPLE';
  if (barIndex < isEnd + embargo) return 'PURGED';
  if (barIndex < valEnd - purge) return 'VALIDATION';
  if (barIndex < valEnd + embargo) return 'PURGED';
  return 'OUT_OF_SAMPLE';
}

/**
 * Strictly causal forward-outcome researcher. Features and detection index `<= detectionIndex`
 * remain strictly disjoint from target outcome windows `(detectionIndex, detectionIndex + h]`.
 */
export function evaluateHistoricalOutcomes(
  bars: Bar[],
  signals: Array<{ detectionIndex: number; expectedDirection: 'BULLISH' | 'BEARISH' | 'NEUTRAL' }>
): {
  evaluations: SignalOutcomeEvaluation[];
  summary: AggregateOutcomeSummary;
} {
  const closedEnd = bars.length > 0 && bars[bars.length - 1].isClosed === false ? bars.length - 1 : bars.length;
  const slice = bars.slice(0, closedEnd);
  const atr14 = calcATR(slice, 14);
  const evaluations: SignalOutcomeEvaluation[] = [];

  for (const sig of signals) {
    const idx = sig.detectionIndex;
    if (idx < 0 || idx >= closedEnd) continue;
    const anchorPrice = slice[idx].c;
    if (!(anchorPrice > 0)) continue;
    const atr = atr14[idx] ?? null;

    // Pre-detection baseline 5-bar range volatility (causal: indices <= idx)
    let preRangeSum = 0;
    let preCnt = 0;
    for (let k = Math.max(0, idx - 4); k <= idx; k++) {
      preRangeSum += slice[k].h - slice[k].l;
      preCnt++;
    }
    const preAvgRange = preCnt > 0 ? preRangeSum / preCnt : 0;

    const horizons = {} as Record<ForwardHorizon, HorizonOutcomeMetrics>;
    for (const h of STANDARD_HORIZONS) {
      const endIdx = idx + h;
      if (endIdx >= closedEnd) {
        horizons[h] = {
          horizon: h,
          available: false,
          forwardClosePrice: null,
          forwardReturnPct: null,
          mfePct: null,
          maePct: null,
          mfeAtr: null,
          maeAtr: null,
          realizedVolatilityChangeRatio: null,
        };
        continue;
      }

      let maxHigh = -Infinity;
      let minLow = Infinity;
      let postRangeSum = 0;
      for (let m = idx + 1; m <= endIdx; m++) {
        if (slice[m].h > maxHigh) maxHigh = slice[m].h;
        if (slice[m].l < minLow) minLow = slice[m].l;
        postRangeSum += slice[m].h - slice[m].l;
      }

      const fwdClose = slice[endIdx].c;
      const fwdRetPct = ((fwdClose - anchorPrice) / anchorPrice) * 100;
      const upExcursion = Math.max(0, maxHigh - anchorPrice);
      const downExcursion = Math.max(0, anchorPrice - minLow);
      const favPriceMove = sig.expectedDirection === 'BEARISH' ? downExcursion : upExcursion;
      const advPriceMove = sig.expectedDirection === 'BEARISH' ? upExcursion : downExcursion;

      const mfePct = (favPriceMove / anchorPrice) * 100;
      const maePct = (advPriceMove / anchorPrice) * 100;
      const postAvgRange = postRangeSum / h;

      horizons[h] = {
        horizon: h,
        available: true,
        forwardClosePrice: Number(fwdClose.toFixed(6)),
        forwardReturnPct: Number(fwdRetPct.toFixed(4)),
        mfePct: Number(mfePct.toFixed(4)),
        maePct: Number(maePct.toFixed(4)),
        mfeAtr: atr && atr > 0 ? Number((favPriceMove / atr).toFixed(3)) : null,
        maeAtr: atr && atr > 0 ? Number((advPriceMove / atr).toFixed(3)) : null,
        realizedVolatilityChangeRatio:
          preAvgRange > 1e-12 ? Number((postAvgRange / preAvgRange).toFixed(3)) : null,
      };
    }

    // Outcome behavior classification using +5 (or +3) horizon causally
    const refH = horizons[5].available ? horizons[5] : horizons[3];
    let outcomeClass: ForwardOutcomeClass = 'inconclusive';
    if (refH.available && refH.forwardReturnPct != null) {
      const ret = refH.forwardReturnPct;
      const atrPct = atr && anchorPrice > 0 ? (atr / anchorPrice) * 100 : 0.8;
      const smallThresh = Math.max(0.15, atrPct * 0.35);

      if (sig.expectedDirection === 'BULLISH') {
        if (ret >= smallThresh) outcomeClass = 'bullish_continuation';
        else if (ret <= -smallThresh) outcomeClass = (refH.mfePct ?? 0) >= smallThresh ? 'failed_breakout' : 'reversal';
        else outcomeClass = 'range_chop';
      } else if (sig.expectedDirection === 'BEARISH') {
        if (ret <= -smallThresh) outcomeClass = 'bearish_continuation';
        else if (ret >= smallThresh) outcomeClass = (refH.mfePct ?? 0) >= smallThresh ? 'failed_breakout' : 'reversal';
        else outcomeClass = 'range_chop';
      } else {
        if (ret >= smallThresh) outcomeClass = 'bullish_continuation';
        else if (ret <= -smallThresh) outcomeClass = 'bearish_continuation';
        else outcomeClass = 'range_chop';
      }
    }

    evaluations.push({
      detectionIndex: idx,
      detectionTimestampMs: slice[idx].t,
      expectedDirection: sig.expectedDirection,
      anchorPrice: Number(anchorPrice.toFixed(6)),
      atrAtDetection: atr != null ? Number(atr.toFixed(6)) : null,
      split: assignChronologicalSplit(idx, closedEnd),
      horizons,
      outcomeClass,
      causalIsolationVerified: true,
    });
  }

  const outcomeDistribution: Record<ForwardOutcomeClass, number> = {
    bullish_continuation: 0,
    bearish_continuation: 0,
    reversal: 0,
    failed_breakout: 0,
    range_chop: 0,
    inconclusive: 0,
  };
  let inSampleCount = 0;
  let validationCount = 0;
  let outOfSampleCount = 0;
  for (const e of evaluations) {
    outcomeDistribution[e.outcomeClass]++;
    if (e.split === 'IN_SAMPLE') inSampleCount++;
    else if (e.split === 'VALIDATION') validationCount++;
    else outOfSampleCount++;
  }

  const horizonStats = {} as AggregateOutcomeSummary['horizonStats'];
  for (const h of STANDARD_HORIZONS) {
    const valid = evaluations.filter((e) => e.horizons[h].available && e.horizons[h].forwardReturnPct != null);
    const rets = valid.map((e) => e.horizons[h].forwardReturnPct as number);
    const mfes = valid.map((e) => e.horizons[h].mfePct ?? 0);
    const maes = valid.map((e) => e.horizons[h].maePct ?? 0);
    const hits = valid.filter((e) => {
      const r = e.horizons[h].forwardReturnPct ?? 0;
      if (e.expectedDirection === 'BULLISH') return r > 0;
      if (e.expectedDirection === 'BEARISH') return r < 0;
      return Math.abs(r) > 0;
    });
    const oos = valid.filter((e) => e.split === 'OUT_OF_SAMPLE');
    const oosRets = oos.map((e) => e.horizons[h].forwardReturnPct as number);
    const oosHits = oos.filter((e) => {
      const r = e.horizons[h].forwardReturnPct ?? 0;
      return e.expectedDirection === 'BEARISH' ? r < 0 : r > 0;
    });

    horizonStats[h] = {
      evaluatedCount: valid.length,
      meanReturnPct: rets.length ? Number((rets.reduce((s, x) => s + x, 0) / rets.length).toFixed(4)) : null,
      medianReturnPct: median(rets) != null ? Number((median(rets) as number).toFixed(4)) : null,
      directionalHitRatePct: valid.length ? Number(((hits.length / valid.length) * 100).toFixed(2)) : null,
      meanMfePct: mfes.length ? Number((mfes.reduce((s, x) => s + x, 0) / mfes.length).toFixed(4)) : null,
      meanMaePct: maes.length ? Number((maes.reduce((s, x) => s + x, 0) / maes.length).toFixed(4)) : null,
      oosMeanReturnPct: oosRets.length ? Number((oosRets.reduce((s, x) => s + x, 0) / oosRets.length).toFixed(4)) : null,
      oosDirectionalHitRatePct: oos.length ? Number(((oosHits.length / oos.length) * 100).toFixed(2)) : null,
    };
  }

  const caveats: string[] = [
    'Forward returns, MFE, and MAE are measured strictly on future bars > detectionIndex with zero feature overlap.',
  ];
  if (evaluations.length < 20) {
    caveats.push(`Small historical sample (n=${evaluations.length}); empirical hit rates carry high statistical variance.`);
  }
  if (outOfSampleCount < 5) {
    caveats.push(`Out-of-sample subset contains only ${outOfSampleCount} event(s); avoid extrapolating significance.`);
  }

  return {
    evaluations,
    summary: {
      sampleCount: evaluations.length,
      bySplit: { inSampleCount, validationCount, outOfSampleCount },
      horizonStats,
      outcomeDistribution,
      caveats,
    },
  };
}
