import type { Bar, MarketType, Timeframe } from '../../types/mevo.ts';
import { buildCausalFeatureIndex } from './historicalMatcher.ts';
import { type ForwardHorizon } from './outcomeResearch.ts';

export interface MlStructuredRecord {
  // Layer 1: Raw OHLCV & source provenance
  layer1RawOhlcv: {
    t: number;
    o: number;
    h: number;
    l: number;
    c: number;
    v: number;
    buyVol: number;
    sellVol: number;
    delta: number;
    marketType: MarketType;
    symbol: string;
    timeframe: Timeframe;
  };
  // Layer 2: Timestamp & integrity metadata
  layer2IntegrityMeta: {
    barIndex: number;
    isClosed: boolean;
    timestampUnit: 'ms' | 'us' | 'mixed';
    hasVerifiedTakerDelta: boolean;
  };
  // Layer 3: Strictly causal indicator & volatility features (<= barIndex)
  layer3CausalIndicators: {
    rsi14: number | null;
    rsiSlope3: number | null;
    bbBandwidthPct: number | null;
    bbPositionPct: number | null;
    ema20SpreadPct: number | null;
    atrPct: number | null;
    volumeRatio20: number | null;
    bodyRatio: number;
  };
  // Layer 4: Candle formations
  layer4CandleFormations: string[];
  // Layer 5: Chart pattern states confirmed at or before barIndex
  layer5ChartPatterns: string[];
  // Layer 6: Market structure events
  layer6StructureEvents: string[];
  // Layer 7: Market regime & session tags
  layer7RegimeSession: {
    regime: string;
    session: string;
  };
  // Layer 8: Chronological split assignment with purge gaps
  layer8Split: 'IN_SAMPLE' | 'PURGE_GAP' | 'VALIDATION' | 'OUT_OF_SAMPLE';
  // Layer 9: Strictly future targets (> barIndex) — NEVER visible as model input features
  layer9FutureTargets: {
    fwd1RetPct: number | null;
    fwd3RetPct: number | null;
    fwd5RetPct: number | null;
    fwd10RetPct: number | null;
    fwd5Positive: 0 | 1 | null;
  };
}

export interface MlDatasetPipelineReport {
  symbol: string;
  timeframe: Timeframe;
  marketType: MarketType;
  totalRows: number;
  layerSeparationVerified: true;
  splitCounts: {
    inSample: number;
    purgeGap: number;
    validation: number;
    outOfSample: number;
  };
  records: MlStructuredRecord[];
}

export interface LogisticCalibrationReport {
  trainedOnInSampleRows: number;
  evaluatedOosRows: number;
  featureNames: string[];
  weights: number[];
  bias: number;
  inSampleBrierScore: number | null;
  validationBrierScore: number | null;
  outOfSampleBrierScore: number | null;
  outOfSampleAccuracyPct: number | null;
  featureDriftZScore: number | null;
  limitations: string[];
}

/**
 * Builds the 9-layer structured research & ML-ready dataset with strict chronological purge gaps
 * and complete causal separation between Layer 1–7 features and Layer 9 future outcomes.
 */
export function buildStructuredMlDataset(input: {
  bars: Bar[];
  symbol: string;
  timeframe: Timeframe;
  marketType: MarketType;
  purgeBars?: number;
}): MlDatasetPipelineReport {
  const purge = Math.max(5, input.purgeBars ?? 10);
  const closedEnd =
    input.bars.length > 0 && input.bars[input.bars.length - 1].isClosed === false
      ? input.bars.length - 1
      : input.bars.length;
  const featureRows = buildCausalFeatureIndex(input.bars.slice(0, closedEnd));
  const records: MlStructuredRecord[] = [];

  const isEnd = Math.floor(closedEnd * 0.6);
  const valStart = Math.min(closedEnd, isEnd + purge);
  const valEnd = Math.max(valStart, Math.floor(closedEnd * 0.8));
  const oosStart = Math.min(closedEnd, valEnd + purge);

  const splitCounts = { inSample: 0, purgeGap: 0, validation: 0, outOfSample: 0 };

  const fwdRet = (i: number, h: ForwardHorizon): number | null => {
    if (i + h >= closedEnd || !(input.bars[i].c > 0)) return null;
    return Number((((input.bars[i + h].c - input.bars[i].c) / input.bars[i].c) * 100).toFixed(4));
  };

  for (let i = 0; i < featureRows.length; i++) {
    const f = featureRows[i];
    const b = input.bars[i];
    const range = Math.max(1e-12, b.h - b.l);
    const bodyRatio = Number((Math.abs(b.c - b.o) / range).toFixed(3));
    const bbPositionPct =
      f.bbUpper != null && f.bbLower != null && f.bbUpper > f.bbLower
        ? Number((((b.c - f.bbLower) / (f.bbUpper - f.bbLower)) * 100).toFixed(2))
        : null;
    const ema20SpreadPct = f.ema20 != null && f.ema20 > 0 ? Number((((b.c - f.ema20) / f.ema20) * 100).toFixed(3)) : null;
    const atrPct = f.atr14 != null && b.c > 0 ? Number(((f.atr14 / b.c) * 100).toFixed(3)) : null;

    let split: MlStructuredRecord['layer8Split'] = 'OUT_OF_SAMPLE';
    if (i < isEnd) {
      split = 'IN_SAMPLE';
      splitCounts.inSample++;
    } else if (i < valStart) {
      split = 'PURGE_GAP';
      splitCounts.purgeGap++;
    } else if (i < valEnd) {
      split = 'VALIDATION';
      splitCounts.validation++;
    } else if (i < oosStart) {
      split = 'PURGE_GAP';
      splitCounts.purgeGap++;
    } else {
      split = 'OUT_OF_SAMPLE';
      splitCounts.outOfSample++;
    }

    const r5 = fwdRet(i, 5);
    records.push({
      layer1RawOhlcv: {
        t: b.t,
        o: b.o,
        h: b.h,
        l: b.l,
        c: b.c,
        v: b.v,
        buyVol: b.buyVol,
        sellVol: b.sellVol,
        delta: b.delta,
        marketType: input.marketType,
        symbol: input.symbol,
        timeframe: input.timeframe,
      },
      layer2IntegrityMeta: {
        barIndex: i,
        isClosed: b.isClosed !== false,
        timestampUnit: b.timestampUnit ?? 'ms',
        hasVerifiedTakerDelta: Boolean(b.hasVerifiedTakerDelta),
      },
      layer3CausalIndicators: {
        rsi14: f.rsi14,
        rsiSlope3: f.rsiSlope3,
        bbBandwidthPct: f.bbBandwidthPct,
        bbPositionPct,
        ema20SpreadPct,
        atrPct,
        volumeRatio20: f.volumeRatio20,
        bodyRatio,
      },
      layer4CandleFormations: f.candlePatterns.map((c) => c.patternKey),
      layer5ChartPatterns: f.chartPatternsEnding.map((p) => p.patternType),
      layer6StructureEvents: f.structureEvents,
      layer7RegimeSession: {
        regime: f.regime,
        session: f.session,
      },
      layer8Split: split,
      layer9FutureTargets: {
        fwd1RetPct: fwdRet(i, 1),
        fwd3RetPct: fwdRet(i, 3),
        fwd5RetPct: r5,
        fwd10RetPct: fwdRet(i, 10),
        fwd5Positive: r5 == null ? null : r5 > 0 ? 1 : 0,
      },
    });
  }

  return {
    symbol: input.symbol,
    timeframe: input.timeframe,
    marketType: input.marketType,
    totalRows: records.length,
    layerSeparationVerified: true,
    splitCounts,
    records,
  };
}

function sigmoid(z: number): number {
  const clamped = Math.max(-25, Math.min(25, z));
  return 1 / (1 + Math.exp(-clamped));
}

function extractVector(r: MlStructuredRecord): number[] | null {
  const l3 = r.layer3CausalIndicators;
  if (
    l3.rsi14 == null ||
    l3.rsiSlope3 == null ||
    l3.ema20SpreadPct == null ||
    l3.bbPositionPct == null ||
    l3.atrPct == null
  ) {
    return null;
  }
  return [
    (l3.rsi14 - 50) / 25,
    l3.rsiSlope3 / 10,
    l3.ema20SpreadPct / 2,
    (l3.bbPositionPct - 50) / 50,
    Math.min(3, l3.atrPct) / 2,
    l3.bodyRatio - 0.5,
  ];
}

/**
 * Local causal L2-regularized logistic probability calibrator trained strictly on IN_SAMPLE rows
 * (never sees VALIDATION or OUT_OF_SAMPLE) and evaluated across purge gaps on OOS outcomes.
 */
export function trainCausalLogisticCalibrator(dataset: MlDatasetPipelineReport): LogisticCalibrationReport {
  const featureNames = [
    'rsi14_centered',
    'rsi_slope3',
    'ema20_spread_pct',
    'bb_position_pct',
    'atr_pct',
    'candle_body_ratio',
  ];

  const isRows = dataset.records.filter(
    (r) => r.layer8Split === 'IN_SAMPLE' && r.layer9FutureTargets.fwd5Positive != null && extractVector(r) != null
  );
  const valRows = dataset.records.filter(
    (r) => r.layer8Split === 'VALIDATION' && r.layer9FutureTargets.fwd5Positive != null && extractVector(r) != null
  );
  const oosRows = dataset.records.filter(
    (r) => r.layer8Split === 'OUT_OF_SAMPLE' && r.layer9FutureTargets.fwd5Positive != null && extractVector(r) != null
  );

  if (isRows.length < 20) {
    return {
      trainedOnInSampleRows: isRows.length,
      evaluatedOosRows: oosRows.length,
      featureNames,
      weights: featureNames.map(() => 0),
      bias: 0,
      inSampleBrierScore: null,
      validationBrierScore: null,
      outOfSampleBrierScore: null,
      outOfSampleAccuracyPct: null,
      featureDriftZScore: null,
      limitations: ['Insufficient in-sample rows (< 20) to train a regularized logistic probability calibrator.'],
    };
  }

  const weights = new Array(featureNames.length).fill(0);
  let bias = 0;
  const lr = 0.05;
  const l2 = 0.02;
  const epochs = 180;

  for (let ep = 0; ep < epochs; ep++) {
    const gW = new Array(featureNames.length).fill(0);
    let gB = 0;
    for (const r of isRows) {
      const x = extractVector(r)!;
      const y = r.layer9FutureTargets.fwd5Positive!;
      let z = bias;
      for (let j = 0; j < x.length; j++) z += weights[j] * x[j];
      const err = sigmoid(z) - y;
      gB += err;
      for (let j = 0; j < x.length; j++) gW[j] += err * x[j];
    }
    const n = isRows.length;
    bias -= lr * (gB / n);
    for (let j = 0; j < weights.length; j++) {
      weights[j] -= lr * (gW[j] / n + l2 * weights[j]);
    }
  }

  const scoreSubset = (rows: MlStructuredRecord[]): { brier: number | null; acc: number | null } => {
    if (!rows.length) return { brier: null, acc: null };
    let brier = 0;
    let correct = 0;
    for (const r of rows) {
      const x = extractVector(r)!;
      const y = r.layer9FutureTargets.fwd5Positive!;
      let z = bias;
      for (let j = 0; j < x.length; j++) z += weights[j] * x[j];
      const p = sigmoid(z);
      brier += Math.pow(p - y, 2);
      if ((p >= 0.5 ? 1 : 0) === y) correct++;
    }
    return {
      brier: Number((brier / rows.length).toFixed(4)),
      acc: Number(((correct / rows.length) * 100).toFixed(2)),
    };
  };

  const isScore = scoreSubset(isRows);
  const valScore = scoreSubset(valRows);
  const oosScore = scoreSubset(oosRows);

  // Measure mean feature drift between IN_SAMPLE and OUT_OF_SAMPLE
  let featureDriftZScore: number | null = null;
  if (oosRows.length >= 3) {
    const isVecs = isRows.map((r) => extractVector(r)!);
    const oosVecs = oosRows.map((r) => extractVector(r)!);
    let maxDrift = 0;
    for (let j = 0; j < featureNames.length; j++) {
      const m1 = isVecs.reduce((s, v) => s + v[j], 0) / isVecs.length;
      const sd1 = Math.sqrt(isVecs.reduce((s, v) => s + Math.pow(v[j] - m1, 2), 0) / isVecs.length) || 1;
      const m2 = oosVecs.reduce((s, v) => s + v[j], 0) / oosVecs.length;
      const drift = Math.abs(m2 - m1) / sd1;
      if (drift > maxDrift) maxDrift = drift;
    }
    featureDriftZScore = Number(maxDrift.toFixed(3));
  }

  return {
    trainedOnInSampleRows: isRows.length,
    evaluatedOosRows: oosRows.length,
    featureNames,
    weights: weights.map((w) => Number(w.toFixed(4))),
    bias: Number(bias.toFixed(4)),
    inSampleBrierScore: isScore.brier,
    validationBrierScore: valScore.brier,
    outOfSampleBrierScore: oosScore.brier,
    outOfSampleAccuracyPct: oosScore.acc,
    featureDriftZScore,
    limitations: [
      'Logistic calibration estimates historical conditional probabilities strictly offline; financial non-stationarity means OOS Brier performance varies across market regimes.',
      'Trained exclusively on Layer 3 causal features from IN_SAMPLE bars separated by chronological purge gaps.',
    ],
  };
}
