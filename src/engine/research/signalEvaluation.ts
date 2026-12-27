import type { Bar } from '../../types/mevo.ts';
import { twoSidedStudentTPValue } from '../quant/mathAndMl.ts';
import { classifyMarketRegimes, type DetailedMarketRegime } from './marketRegime.ts';
import { assignChronologicalSplitWithPurge, type ForwardHorizon } from './outcomeResearch.ts';

export type QualitativeEvidenceRating =
  | 'Strongly supported'
  | 'Partially supported'
  | 'Mixed / weak'
  | 'Insufficient sample';

export interface SignalRegimeBreakdownRow {
  regime: DetailedMarketRegime;
  triggerCount: number;
  positiveOutcomes: number;
  precision: number | null;
  regimeBaselinePositiveRate: number | null;
  meanForwardReturnPct: number | null;
}

export interface SignalEvaluationReport {
  signalName: string;
  direction: 'BULLISH' | 'BEARISH';
  horizonBars: ForwardHorizon;
  totalObservations: number;
  positiveSignals: number;
  negativeOutcomes: number;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  trueNegatives: number;
  precision: number | null;
  recall: number | null;
  falsePositiveRate: number | null;
  brierScore: number | null;
  brierSampleCount: number;
  brierPopulationNote: string;
  baselinePositiveRate: number | null;
  unconditionalMeanReturnPct: number | null;
  signalMeanForwardReturnPct: number | null;
  excessMeanReturnPct: number | null;
  tStatistic: number | null;
  degreesOfFreedom: number | null;
  twoSidedPValue: number | null;
  pValueMethod: 'students_t_two_sided';
  outOfSamplePrecision: number | null;
  outOfSampleCount: number;
  purgedCount: number;
  regimeSensitivity: SignalRegimeBreakdownRow[];
  qualitativeEvidence: QualitativeEvidenceRating;
  warnings: string[];
}

/**
 * Evaluates a causal directional signal vector against strictly future forward returns.
 * Uses exact two-sided Student's t-distribution p-values (df = n - 1), chronological splits
 * with purge gaps around forward outcome windows, market-regime sensitivity baselines, and
 * NEVER fabricates arbitrary probability scores for Brier evaluation.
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

  const triggerMap = new Map<number, { probability: number | null }>();
  for (const t of input.triggers) {
    if (t.barIndex >= 0 && t.barIndex + h < closedEnd) {
      const prob =
        typeof t.probability === 'number' && Number.isFinite(t.probability)
          ? Math.min(1, Math.max(0, t.probability))
          : null;
      triggerMap.set(t.barIndex, { probability: prob });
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
      negativeOutcomes: 0,
      truePositives: 0,
      falsePositives: 0,
      falseNegatives: 0,
      trueNegatives: 0,
      precision: null,
      recall: null,
      falsePositiveRate: null,
      brierScore: null,
      brierSampleCount: 0,
      brierPopulationNote: 'Brier score unavailable: insufficient closed bars.',
      baselinePositiveRate: null,
      unconditionalMeanReturnPct: null,
      signalMeanForwardReturnPct: null,
      excessMeanReturnPct: null,
      tStatistic: null,
      degreesOfFreedom: null,
      twoSidedPValue: null,
      pValueMethod: 'students_t_two_sided',
      outOfSamplePrecision: null,
      outOfSampleCount: 0,
      purgedCount: 0,
      regimeSensitivity: [],
      qualitativeEvidence: 'Insufficient sample',
      warnings: ['Insufficient closed historical bars to evaluate forward signal performance safely.'],
    };
  }

  const closedSlice = input.bars.slice(0, closedEnd);
  const regimeMap = new Map<number, DetailedMarketRegime>();
  if (closedSlice.length >= 25) {
    const regReport = classifyMarketRegimes(closedSlice);
    for (const obs of regReport.observations) {
      regimeMap.set(obs.barIndex, obs.regime);
    }
  }

  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  let brierSum = 0;
  let brierCount = 0;
  let purgedCount = 0;
  const signalForwardReturns: number[] = [];
  const allForwardReturns: number[] = [];
  let oosTp = 0;
  let oosFp = 0;

  const regimeAll = new Map<DetailedMarketRegime, { total: number; pos: number }>();
  const regimeSig = new Map<DetailedMarketRegime, { total: number; pos: number; retSum: number }>();

  for (let i = 0; i <= maxEvalIdx; i++) {
    const c0 = closedSlice[i].c;
    const ch = closedSlice[i + h].c;
    if (!(c0 > 0) || !(ch > 0)) continue;
    const rawRetPct = ((ch - c0) / c0) * 100;
    const directionalRet = input.direction === 'BULLISH' ? rawRetPct : -rawRetPct;
    const actualSuccess = directionalRet > moveThresh;
    allForwardReturns.push(directionalRet);

    const reg: DetailedMarketRegime = regimeMap.get(i) ?? 'sideways';
    const rAll = regimeAll.get(reg) ?? { total: 0, pos: 0 };
    rAll.total++;
    if (actualSuccess) rAll.pos++;
    regimeAll.set(reg, rAll);

    const trigger = triggerMap.get(i);
    const predictedPositive = trigger !== undefined;

    if (predictedPositive) {
      signalForwardReturns.push(directionalRet);
      if (trigger.probability !== null) {
        brierSum += Math.pow(trigger.probability - (actualSuccess ? 1 : 0), 2);
        brierCount++;
      }
      if (actualSuccess) tp++;
      else fp++;

      const rSig = regimeSig.get(reg) ?? { total: 0, pos: 0, retSum: 0 };
      rSig.total++;
      if (actualSuccess) rSig.pos++;
      rSig.retSum += directionalRet;
      regimeSig.set(reg, rSig);

      const split = assignChronologicalSplitWithPurge(i, closedEnd, h);
      if (split === 'PURGED') {
        purgedCount++;
      } else if (split === 'OUT_OF_SAMPLE') {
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
  const negativeOutcomes = fp;
  const precision = posSignals > 0 ? Number((tp / posSignals).toFixed(4)) : null;
  const recall = tp + fn > 0 ? Number((tp / (tp + fn)).toFixed(4)) : null;
  const falsePositiveRate = fp + tn > 0 ? Number((fp / (fp + tn)).toFixed(4)) : null;
  const brierScore = brierCount > 0 ? Number((brierSum / brierCount).toFixed(4)) : null;
  const brierPopulationNote =
    brierCount === 0
      ? 'Not computed: no calibrated probability estimates were supplied for these triggers (MEVO refuses to assign an arbitrary placeholder probability).'
      : `Computed strictly over ${brierCount} of ${posSignals} triggered event(s) that carried explicit probability estimates.`;
  const baselinePositiveRate = totalObs > 0 ? Number(((tp + fn) / totalObs).toFixed(4)) : null;
  const unconditionalMeanReturnPct =
    allForwardReturns.length > 0
      ? Number((allForwardReturns.reduce((s, x) => s + x, 0) / allForwardReturns.length).toFixed(4))
      : null;

  let signalMeanForwardReturnPct: number | null = null;
  let excessMeanReturnPct: number | null = null;
  let tStatistic: number | null = null;
  let degreesOfFreedom: number | null = null;
  let twoSidedPValue: number | null = null;

  if (signalForwardReturns.length >= 2) {
    const n = signalForwardReturns.length;
    const mean = signalForwardReturns.reduce((s, x) => s + x, 0) / n;
    signalMeanForwardReturnPct = Number(mean.toFixed(4));
    if (unconditionalMeanReturnPct != null) {
      excessMeanReturnPct = Number((mean - unconditionalMeanReturnPct).toFixed(4));
    }
    const variance =
      signalForwardReturns.reduce((s, x) => s + Math.pow(x - mean, 2), 0) / (n - 1);
    const sd = Math.sqrt(variance);
    if (sd > 1e-12) {
      degreesOfFreedom = n - 1;
      // One-sample t-test against H0: mean directional forward return == 0
      tStatistic = Number((mean / (sd / Math.sqrt(n))).toFixed(4));
      const pVal = twoSidedStudentTPValue(tStatistic, degreesOfFreedom);
      twoSidedPValue = Number.isFinite(pVal) ? Number(pVal.toFixed(6)) : null;
    }
  }

  const regimeSensitivity: SignalRegimeBreakdownRow[] = [...regimeSig.entries()]
    .map(([regime, stats]) => {
      const base = regimeAll.get(regime);
      return {
        regime,
        triggerCount: stats.total,
        positiveOutcomes: stats.pos,
        precision: stats.total > 0 ? Number((stats.pos / stats.total).toFixed(4)) : null,
        regimeBaselinePositiveRate:
          base && base.total > 0 ? Number((base.pos / base.total).toFixed(4)) : null,
        meanForwardReturnPct:
          stats.total > 0 ? Number((stats.retSum / stats.total).toFixed(4)) : null,
      };
    })
    .sort((a, b) => b.triggerCount - a.triggerCount);

  const oosCount = oosTp + oosFp;
  const outOfSamplePrecision = oosCount > 0 ? Number((oosTp / oosCount).toFixed(4)) : null;

  const warnings: string[] = [];
  if (posSignals < 20) {
    warnings.push(
      `Small trigger count (n=${posSignals}); Student's t-test (df=${degreesOfFreedom ?? 0}) and precision carry high sampling variance.`
    );
  }
  if (h > 1 && posSignals >= 5) {
    warnings.push(
      `Forward horizon h=${h} bars introduces overlapping return autocorrelation; naive t-stat p-values may understate true variance.`
    );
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
  if (oosCount < 5 && posSignals > 0) {
    warnings.push(
      `Only ${oosCount} purged out-of-sample trigger(s) available (${purgedCount} boundary event(s) purged to prevent overlap leakage).`
    );
  }
  if (brierCount === 0 && posSignals > 0) {
    warnings.push(brierPopulationNote);
  }

  let qualitativeEvidence: QualitativeEvidenceRating = 'Insufficient sample';
  if (posSignals >= 15) {
    const liftOverBase =
      precision != null && baselinePositiveRate != null ? precision - baselinePositiveRate : 0;
    const positiveExcess = (excessMeanReturnPct ?? 0) > 0;
    if (
      posSignals >= 25 &&
      oosCount >= 8 &&
      liftOverBase >= 0.08 &&
      positiveExcess &&
      twoSidedPValue != null &&
      twoSidedPValue <= 0.05 &&
      outOfSamplePrecision != null &&
      outOfSamplePrecision > (baselinePositiveRate ?? 0.5) + 0.02
    ) {
      qualitativeEvidence = 'Strongly supported';
    } else if (liftOverBase >= 0.03 && positiveExcess) {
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
    negativeOutcomes,
    truePositives: tp,
    falsePositives: fp,
    falseNegatives: fn,
    trueNegatives: tn,
    precision,
    recall,
    falsePositiveRate,
    brierScore,
    brierSampleCount: brierCount,
    brierPopulationNote,
    baselinePositiveRate,
    unconditionalMeanReturnPct,
    signalMeanForwardReturnPct,
    excessMeanReturnPct,
    tStatistic,
    degreesOfFreedom,
    twoSidedPValue,
    pValueMethod: 'students_t_two_sided',
    outOfSamplePrecision,
    outOfSampleCount: oosCount,
    purgedCount,
    regimeSensitivity,
    qualitativeEvidence,
    warnings,
  };
}
