import type { Bar } from '../../types/mevo.ts';
import { normalCdf } from '../quant/mathAndMl.ts';
import { assignChronologicalSplit, type ForwardHorizon } from './outcomeResearch.ts';

export type QualitativeEvidenceRating =
  | 'Strongly supported'
  | 'Partially supported'
  | 'Mixed / weak'
  | 'Insufficient sample';

export interface SignalEvaluationReport {
  signalName: string;
  direction: 'BULLISH' | 'BEARISH';
  horizonBars: ForwardHorizon;
  totalObservations: number;
  positiveSignals: number;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  trueNegatives: number;
  precision: number | null;
  recall: number | null;
  falsePositiveRate: number | null;
  brierScore: number | null;
  baselinePositiveRate: number | null;
  signalMeanForwardReturnPct: number | null;
  tStatistic: number | null;
  twoSidedPValue: number | null;
  outOfSamplePrecision: number | null;
  outOfSampleCount: number;
  qualitativeEvidence: QualitativeEvidenceRating;
  warnings: string[];
}

/**
 * Evaluates a causal directional signal vector against strictly future forward returns.
 * Outputs Precision, Recall, False Positive Rate, Brier Score calibration, t-stat/p-value,
 * OOS precision, and honest qualitative evidence rating without inflated certainty.
 */
export function evaluateCausalSignalPerformance(input: {
  signalName: string;
  bars: Bar[];
  triggers: Array<{ barIndex: number; probability?: number }>;
  direction: 'BULLISH' | 'BEARISH';
  horizonBars?: ForwardHorizon;
  minMoveThresholdPct?: number;
}): SignalEvaluationReport {
  const h: ForwardHorizon = input.horizonBars ?? 5;
  const moveThresh = input.minMoveThresholdPct ?? 0;
  const closedEnd =
    input.bars.length > 0 && input.bars[input.bars.length - 1].isClosed === false
      ? input.bars.length - 1
      : input.bars.length;

  const triggerMap = new Map<number, number>();
  for (const t of input.triggers) {
    if (t.barIndex >= 0 && t.barIndex + h < closedEnd) {
      const prob = t.probability != null ? Math.min(1, Math.max(0, t.probability)) : 0.65;
      triggerMap.set(t.barIndex, prob);
    }
  }

  const maxEvalIdx = closedEnd - h - 1;
  if (maxEvalIdx < 10) {
    return {
      signalName: input.signalName,
      direction: input.direction,
      horizonBars: h,
      totalObservations: 0,
      positiveSignals: 0,
      truePositives: 0,
      falsePositives: 0,
      falseNegatives: 0,
      trueNegatives: 0,
      precision: null,
      recall: null,
      falsePositiveRate: null,
      brierScore: null,
      baselinePositiveRate: null,
      signalMeanForwardReturnPct: null,
      tStatistic: null,
      twoSidedPValue: null,
      outOfSamplePrecision: null,
      outOfSampleCount: 0,
      qualitativeEvidence: 'Insufficient sample',
      warnings: ['Insufficient closed historical bars to evaluate forward signal performance safely.'],
    };
  }

  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  let brierSum = 0;
  let brierCount = 0;
  const signalForwardReturns: number[] = [];
  let oosTp = 0;
  let oosFp = 0;

  for (let i = 0; i <= maxEvalIdx; i++) {
    const c0 = input.bars[i].c;
    const ch = input.bars[i + h].c;
    if (!(c0 > 0) || !(ch > 0)) continue;
    const rawRetPct = ((ch - c0) / c0) * 100;
    const directionalRet = input.direction === 'BULLISH' ? rawRetPct : -rawRetPct;
    const actualSuccess = directionalRet > moveThresh;

    const prob = triggerMap.get(i);
    const predictedPositive = prob !== undefined;

    if (predictedPositive) {
      signalForwardReturns.push(directionalRet);
      brierSum += Math.pow(prob - (actualSuccess ? 1 : 0), 2);
      brierCount++;
      if (actualSuccess) tp++;
      else fp++;

      const split = assignChronologicalSplit(i, closedEnd);
      if (split === 'OUT_OF_SAMPLE') {
        if (actualSuccess) oosTp++;
        else oosFp++;
      }
    } else {
      if (actualSuccess) fn++;
      else tn++;
    }
  }

  const totalObs = tp + fp + fn + tn;
  const posSignals = tp + fp;
  const precision = posSignals > 0 ? Number((tp / posSignals).toFixed(4)) : null;
  const recall = tp + fn > 0 ? Number((tp / (tp + fn)).toFixed(4)) : null;
  const falsePositiveRate = fp + tn > 0 ? Number((fp / (fp + tn)).toFixed(4)) : null;
  const brierScore = brierCount > 0 ? Number((brierSum / brierCount).toFixed(4)) : null;
  const baselinePositiveRate = totalObs > 0 ? Number(((tp + fn) / totalObs).toFixed(4)) : null;

  let signalMeanForwardReturnPct: number | null = null;
  let tStatistic: number | null = null;
  let twoSidedPValue: number | null = null;

  if (signalForwardReturns.length >= 2) {
    const mean = signalForwardReturns.reduce((s, x) => s + x, 0) / signalForwardReturns.length;
    signalMeanForwardReturnPct = Number(mean.toFixed(4));
    const variance =
      signalForwardReturns.reduce((s, x) => s + Math.pow(x - mean, 2), 0) /
      Math.max(1, signalForwardReturns.length - 1);
    const sd = Math.sqrt(variance);
    if (sd > 1e-12) {
      tStatistic = Number((mean / (sd / Math.sqrt(signalForwardReturns.length))).toFixed(3));
      twoSidedPValue = Number((2 * (1 - normalCdf(Math.abs(tStatistic)))).toFixed(4));
    }
  }

  const oosCount = oosTp + oosFp;
  const outOfSamplePrecision = oosCount > 0 ? Number((oosTp / oosCount).toFixed(4)) : null;

  const warnings: string[] = [];
  if (posSignals < 15) {
    warnings.push(`Small trigger count (n=${posSignals}); precision and p-value estimates are unstable.`);
  }
  if (precision != null && baselinePositiveRate != null && precision <= baselinePositiveRate + 0.02) {
    warnings.push(
      `Signal precision (${(precision * 100).toFixed(1)}%) does not materially exceed unconditional base rate (${(baselinePositiveRate * 100).toFixed(1)}%).`
    );
  }
  if (outOfSamplePrecision != null && precision != null && outOfSamplePrecision < precision - 0.12) {
    warnings.push(
      `Out-of-sample precision (${(outOfSamplePrecision * 100).toFixed(1)}%) degraded materially from full-sample precision.`
    );
  }

  let qualitativeEvidence: QualitativeEvidenceRating = 'Insufficient sample';
  if (posSignals >= 12) {
    const liftOverBase =
      precision != null && baselinePositiveRate != null ? precision - baselinePositiveRate : 0;
    if (
      liftOverBase >= 0.08 &&
      (twoSidedPValue == null || twoSidedPValue <= 0.1) &&
      (outOfSamplePrecision == null || outOfSamplePrecision > (baselinePositiveRate ?? 0.5))
    ) {
      qualitativeEvidence = 'Strongly supported';
    } else if (liftOverBase >= 0.02 || (signalMeanForwardReturnPct ?? 0) > 0) {
      qualitativeEvidence = 'Partially supported';
    } else {
      qualitativeEvidence = 'Mixed / weak';
    }
  }

  return {
    signalName: input.signalName,
    direction: input.direction,
    horizonBars: h,
    totalObservations: totalObs,
    positiveSignals: posSignals,
    truePositives: tp,
    falsePositives: fp,
    falseNegatives: fn,
    trueNegatives: tn,
    precision,
    recall,
    falsePositiveRate,
    brierScore,
    baselinePositiveRate,
    signalMeanForwardReturnPct,
    tStatistic,
    twoSidedPValue,
    outOfSamplePrecision,
    outOfSampleCount: oosCount,
    qualitativeEvidence,
    warnings,
  };
}
