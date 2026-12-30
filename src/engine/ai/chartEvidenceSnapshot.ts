/**
 * MEVO CHARTS — Batch 4.5A: Deterministic Structured Chart Evidence Snapshot
 *
 * Bridges the active chart config, live/historical OHLCV bars, existing
 * indicator math (`src/engine/indicators.ts`), causal market structure
 * (`src/engine/quant/structure.ts`), CVD provenance checks
 * (`evaluateCvdWindow` in `src/engine/quant/agents.ts`), and data integrity
 * audits (`auditMarketDataIntegrity`) into one compact, deterministic,
 * versioned evidence snapshot.
 *
 * Non-negotiable guarantees:
 *  - Zero synthetic measurements or fabricated values for missing fields.
 *  - Strict separation between latest completed candle and live forming candle.
 *  - Indicator values are bound to exact installed instance `uid` & parameters.
 *  - Drawing references carry exact active chart IDs, coordinates, and visibility.
 *  - Higher-timeframe confluence is `verified: false` unless HTF bars are supplied.
 *  - Identical inputs always yield the exact same deterministic `snapshotId`.
 *  - Zero mutation of caller inputs and zero external/AI network calls.
 */

import type {
  AdapterMeta,
  Bar,
  ChartConfig,
  ChartType,
  ContinuousContractType,
  DrawingAnchor,
  DrawingTool,
  FairValueGap,
  IndicatorConfig,
  MarketStructureReport,
  MarketType,
  OrderBlock,
  PriceZone,
  QuantAnalysisReport,
  SeriesType,
  StructureEvent,
  SwingPoint,
  Timeframe,
} from '../../types/mevo.ts';
import {
  calcADX,
  calcATR,
  calcBB,
  calcCCI,
  calcCompletedBlockPivots,
  calcDonchian,
  calcEMA,
  calcHMA,
  calcIchimoku,
  calcKAMA,
  calcMACD,
  calcMFI,
  calcOBV,
  calcRSI,
  calcSessionVWAP,
  calcSMA,
  calcStoch,
  calcSupertrend,
  calcVolumeProfile,
  calcWMA,
  IND_CATALOG,
} from '../indicators.ts';
import { evaluateCvdWindow, type CvdWindowEvaluation } from '../quant/agents.ts';
import { auditMarketDataIntegrity } from '../quant/marketIntelligence.ts';
import { analyzeMarketStructure } from '../quant/structure.ts';

export const CHART_EVIDENCE_SCHEMA_VERSION = '4.5a.1' as const;

export type EvidenceDataMode =
  | 'live'
  | 'historical'
  | 'replay'
  | 'synthetic'
  | 'delayed'
  | 'eod'
  | 'unavailable';

export interface ChartIdentityEvidence {
  chartId: string;
  symbol: string;
  pair: string | null;
  marketType: MarketType;
  exchange: string;
  provider: string;
  timeframe: Timeframe;
  chartType: ChartType;
  seriesType: SeriesType | null;
  contractType: ContinuousContractType | null;
  compareSymbol: string | null;
}

export interface CandleEvidence {
  index: number;
  t: number;
  closeTime: number | null;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  volumeUnit: string;
  timestampUnit: 'ms' | 'us' | 'mixed';
  isClosed: boolean;
}

export interface MarketDataEvidence {
  barCount: number;
  closedBarCount: number;
  hasIncompleteBar: boolean;
  latestCompletedBar: CandleEvidence | null;
  priorCompletedBar: CandleEvidence | null;
  incompleteBar: CandleEvidence | null;
  volumeUnit: string;
  timestampUnit: 'ms' | 'us' | 'mixed' | 'unavailable';
  source: string;
  feedStatus: string;
  freshnessLagMs: number | null;
  missingBars: number;
  gapIntervalCount: number;
  duplicateTimestamps: number;
  mode: EvidenceDataMode;
  isLive: boolean;
  isHistorical: boolean;
  isReplay: boolean;
  isDemoSynthetic: boolean;
  isDelayedOrEod: boolean;
  historyComplete: boolean | null;
}

export interface IndicatorEvidenceEntry {
  uid: string;
  id: string;
  name: string;
  kind: 'builtin' | 'mevo-script';
  overlay: boolean;
  period: number | null;
  parameters: Record<string, number | string | boolean>;
  visible: boolean;
  status: 'valid' | 'insufficient_data' | 'unavailable';
  barIndex: number | null;
  barTimestamp: number | null;
  isFromCompletedBar: boolean;
  value: number | null;
  priorValue: number | null;
  formingBarValue: number | null;
  outputs: Record<string, number | null>;
  reason?: string;
}

export interface DrawingEvidenceEntry {
  id: number;
  tool: DrawingTool;
  name: string | null;
  text: string | null;
  existsInActiveChart: true;
  visible: boolean;
  drawingSelfVisible: boolean;
  groupVisible: boolean;
  overlayVisible: boolean;
  locked: boolean;
  anchors: {
    i1: number;
    p1: number;
    t1: number | null;
    i2: number;
    p2: number;
    t2: number | null;
    extraPointsCount: number;
    points: DrawingAnchor[];
  };
  priceLevels: number[];
  stopPrice: number | null;
  targetPrice: number | null;
}

export interface HigherTimeframeConfluenceEvidence {
  verified: boolean;
  status: string | null;
  timeframe: Timeframe | null;
  reason?: string;
}

export interface MarketStructureEvidence {
  regime: MarketStructureReport['regime'];
  compressionRatio: number | null;
  totalSwingCount: number;
  confirmedSwings: SwingPoint[];
  totalEventCount: number;
  confirmedEvents: StructureEvent[];
  structuralLevels: {
    latestSwingHigh: { index: number; t: number; price: number; label: SwingPoint['label'] } | null;
    latestSwingLow: { index: number; t: number; price: number; label: SwingPoint['label'] } | null;
    latestEventLevel: {
      index: number;
      t: number;
      type: StructureEvent['type'];
      direction: StructureEvent['direction'];
      level: number;
    } | null;
  };
  fairValueGaps: FairValueGap[];
  orderBlocks: OrderBlock[];
  supportResistanceZones: PriceZone[];
  higherTimeframeConfluence: HigherTimeframeConfluenceEvidence;
}

export interface OrderFlowEvidence {
  cvdAvailable: boolean;
  cvd: number | null;
  cvdProvenance: CvdWindowEvaluation['provenance'];
  volumeUnit: CvdWindowEvaluation['volumeUnit'];
  takerVolumeVerified: boolean;
  volumeProfileAvailable: boolean;
  volumeProfile: {
    poc: number;
    vah: number;
    val: number;
    totalVolume: number;
    distributionMethod: 'range-weighted';
  } | null;
  footprintAvailable: boolean;
  liveDepthAvailable: boolean;
  disclosures: string[];
}

export interface DataQualityEvidence {
  volumeProvenance: string;
  timestampUnit: 'ms' | 'us' | 'mixed' | 'unavailable';
  missingBarsDetected: number;
  duplicateTimestamps: number;
  incompleteTrailingBar: boolean;
  isDemoSample: boolean;
  isDelayedOrEod: boolean;
  hasLookaheadBias: boolean;
  repaintWarnings: string[];
  validationChallenges: string[];
}

export interface ChartOverlayEvidence {
  vp: boolean;
  sessions: boolean;
  drawings: boolean;
  footprint: boolean;
  logScale: boolean;
  autoScale: boolean;
  structure: boolean;
}

export interface ChartEvidenceSnapshot {
  schemaVersion: typeof CHART_EVIDENCE_SCHEMA_VERSION;
  /** Deterministic content-addressed fingerprint tying evidence to the exact active chart state. */
  snapshotId: string;
  capturedAtMs: number;
  identity: ChartIdentityEvidence;
  marketData: MarketDataEvidence;
  indicators: IndicatorEvidenceEntry[];
  drawings: DrawingEvidenceEntry[];
  structure: MarketStructureEvidence;
  orderFlow: OrderFlowEvidence;
  dataQuality: DataQualityEvidence;
  overlays: ChartOverlayEvidence;
}

export interface BuildChartEvidenceSnapshotParams {
  chart: ChartConfig;
  bars: Bar[];
  meta: AdapterMeta;
  overlays?: {
    showVP?: boolean;
    showSessions?: boolean;
    showDrawings?: boolean;
  };
  /** Optional pre-computed report from `runQuantAnalysis` to avoid duplicate computation. */
  quantReport?: QuantAnalysisReport | null;
  /** Genuine higher-timeframe bars ONLY when actually loaded & verified. */
  higherTfBars?: Bar[];
  higherTfLabel?: Timeframe | null;
  /** Explicit historical replay indicator from replay controller. */
  isReplayActive?: boolean;
  /** Optional deterministic timestamp for tests. Not hashed into `snapshotId`. */
  nowMs?: number;
  /** Optional bounds to keep snapshots compact for prompt budgets. */
  limits?: {
    maxSwings?: number;
    maxEvents?: number;
    maxFvgs?: number;
    maxOrderBlocks?: number;
    maxZones?: number;
    maxDrawings?: number;
    cvdWindowSize?: number;
  };
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function hashFnv1a(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function normalizeTimestampUnit(bars: Bar[]): 'ms' | 'us' | 'mixed' | 'unavailable' {
  if (!bars.length) return 'unavailable';
  const units = new Set<'ms' | 'us' | 'mixed'>();
  for (const b of bars) {
    units.add(b.timestampUnit ?? 'ms');
  }
  if (units.has('mixed') || (units.has('ms') && units.has('us'))) return 'mixed';
  return units.has('us') ? 'us' : 'ms';
}

function resolveVolumeUnit(marketType: MarketType, meta: AdapterMeta): string {
  if (meta.volumeUnit?.trim()) return meta.volumeUnit.trim();
  switch (marketType) {
    case 'coinm':
      return 'contracts';
    case 'spot':
    case 'usdm':
      return 'base_asset';
    case 'synthetic':
      return 'synthetic_demo_units';
    case 'csv':
      return 'imported_units';
    case 'forex':
      return 'tick_or_reference_unavailable';
    default:
      return 'provider_reported_units';
  }
}

function resolveVolumeProvenance(marketType: MarketType, quantReport?: QuantAnalysisReport | null): string {
  if (quantReport?.dataQuality?.volumeProvenance) {
    return quantReport.dataQuality.volumeProvenance;
  }
  if (marketType === 'coinm') {
    return 'Actual COIN-M Contract Volume (Base asset volume tracked separately)';
  }
  if (marketType === 'spot' || marketType === 'usdm') {
    return 'Actual Traded Base Asset Volume (Quote asset volume tracked separately)';
  }
  if (marketType === 'synthetic') {
    return 'SYNTHETIC DEMO VOLUME (Non-real generated data)';
  }
  if (marketType === 'csv') {
    return 'Imported CSV Volume';
  }
  return 'Provider Volume (Check provenance before order-flow claims)';
}

function toCandleEvidence(
  bar: Bar,
  index: number,
  volumeUnit: string,
  isClosed: boolean
): CandleEvidence {
  return {
    index,
    t: bar.t,
    closeTime: finiteOrNull(bar.closeTime),
    o: bar.o,
    h: bar.h,
    l: bar.l,
    c: bar.c,
    v: bar.v,
    volumeUnit,
    timestampUnit: bar.timestampUnit ?? 'ms',
    isClosed,
  };
}

function numParam(
  ind: IndicatorConfig,
  key: string,
  fallback: number
): number {
  const raw = ind.params?.[key];
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function cleanParams(params?: Record<string, number | string | boolean>): Record<string, number | string | boolean> {
  if (!params) return {};
  const out: Record<string, number | string | boolean> = {};
  for (const key of Object.keys(params).sort()) {
    const v = params[key];
    if (typeof v === 'number' && Number.isFinite(v)) out[key] = v;
    else if (typeof v === 'string' || typeof v === 'boolean') out[key] = v;
  }
  return out;
}

function extractPairValues(
  series: Array<number | null | undefined>,
  evalIdx: number,
  formingIdx: number | null
): { value: number | null; priorValue: number | null; formingValue: number | null } {
  return {
    value: evalIdx >= 0 && evalIdx < series.length ? finiteOrNull(series[evalIdx]) : null,
    priorValue: evalIdx - 1 >= 0 && evalIdx - 1 < series.length ? finiteOrNull(series[evalIdx - 1]) : null,
    formingValue:
      formingIdx !== null && formingIdx >= 0 && formingIdx < series.length
        ? finiteOrNull(series[formingIdx])
        : null,
  };
}

function evaluateIndicatorEvidence(params: {
  ind: IndicatorConfig;
  bars: Bar[];
  closes: number[];
  evalIdx: number;
  isFromCompletedBar: boolean;
  formingIdx: number | null;
  cvdEval: CvdWindowEvaluation;
}): IndicatorEvidenceEntry {
  const { ind, bars, closes, evalIdx, isFromCompletedBar, formingIdx, cvdEval } = params;
  const meta = IND_CATALOG.find((m) => m.id === ind.id);
  const kind: 'builtin' | 'mevo-script' = ind.kind === 'mevo-script' ? 'mevo-script' : 'builtin';
  const overlay =
    kind === 'mevo-script'
      ? Boolean(ind.scriptOverlay)
      : Boolean(meta?.overlay);
  const name = ind.scriptName || meta?.name || ind.id.toUpperCase();
  const period = finiteOrNull(ind.period) ?? finiteOrNull(meta?.period);
  const parameters = cleanParams(ind.params);
  const barTimestamp = evalIdx >= 0 && evalIdx < bars.length ? bars[evalIdx].t : null;

  const baseEntry: IndicatorEvidenceEntry = {
    uid: ind.uid,
    id: ind.id,
    name,
    kind,
    overlay,
    period,
    parameters,
    visible: ind.visible !== false,
    status: 'unavailable',
    barIndex: evalIdx >= 0 && evalIdx < bars.length ? evalIdx : null,
    barTimestamp,
    isFromCompletedBar,
    value: null,
    priorValue: null,
    formingBarValue: null,
    outputs: {},
  };

  if (evalIdx < 0 || bars.length === 0) {
    return { ...baseEntry, reason: 'No bars loaded on active chart.' };
  }

  if (kind === 'mevo-script') {
    return {
      ...baseEntry,
      status: 'unavailable',
      reason: 'Custom MEVO Script plotted values are not attached to this snapshot; avoid inventing script readings.',
    };
  }

  const p = Math.max(1, Math.round(period ?? 14));

  switch (ind.id) {
    case 'ema': {
      const pair = extractPairValues(calcEMA(closes, p), evalIdx, formingIdx);
      return pair.value !== null
        ? { ...baseEntry, status: 'valid', value: pair.value, priorValue: pair.priorValue, formingBarValue: pair.formingValue }
        : { ...baseEntry, status: 'insufficient_data', reason: `Requires at least ${p} bars for EMA(${p}).` };
    }
    case 'sma': {
      const pair = extractPairValues(calcSMA(closes, p), evalIdx, formingIdx);
      return pair.value !== null
        ? { ...baseEntry, status: 'valid', value: pair.value, priorValue: pair.priorValue, formingBarValue: pair.formingValue }
        : { ...baseEntry, status: 'insufficient_data', reason: `Requires at least ${p} bars for SMA(${p}).` };
    }
    case 'wma': {
      const pair = extractPairValues(calcWMA(closes, p), evalIdx, formingIdx);
      return pair.value !== null
        ? { ...baseEntry, status: 'valid', value: pair.value, priorValue: pair.priorValue, formingBarValue: pair.formingValue }
        : { ...baseEntry, status: 'insufficient_data', reason: `Requires at least ${p} bars for WMA(${p}).` };
    }
    case 'hma': {
      const pair = extractPairValues(calcHMA(closes, p), evalIdx, formingIdx);
      return pair.value !== null
        ? { ...baseEntry, status: 'valid', value: pair.value, priorValue: pair.priorValue, formingBarValue: pair.formingValue }
        : { ...baseEntry, status: 'insufficient_data', reason: `Requires sufficient bars for HMA(${p}).` };
    }
    case 'kama': {
      const fast = numParam(ind, 'fast', 2);
      const slow = numParam(ind, 'slow', 30);
      const pair = extractPairValues(calcKAMA(closes, p, fast, slow), evalIdx, formingIdx);
      return pair.value !== null
        ? { ...baseEntry, status: 'valid', value: pair.value, priorValue: pair.priorValue, formingBarValue: pair.formingValue }
        : { ...baseEntry, status: 'insufficient_data', reason: `Requires more than ${p} bars for KAMA(${p}).` };
    }
    case 'rsi': {
      const pair = extractPairValues(calcRSI(closes, p), evalIdx, formingIdx);
      return pair.value !== null
        ? { ...baseEntry, status: 'valid', value: pair.value, priorValue: pair.priorValue, formingBarValue: pair.formingValue }
        : { ...baseEntry, status: 'insufficient_data', reason: `Requires more than ${p} bars for RSI(${p}).` };
    }
    case 'atr': {
      const pair = extractPairValues(calcATR(bars, p), evalIdx, formingIdx);
      return pair.value !== null
        ? { ...baseEntry, status: 'valid', value: pair.value, priorValue: pair.priorValue, formingBarValue: pair.formingValue }
        : { ...baseEntry, status: 'insufficient_data', reason: `Requires at least ${p} bars for ATR(${p}).` };
    }
    case 'cci': {
      const pair = extractPairValues(calcCCI(bars, p), evalIdx, formingIdx);
      return pair.value !== null
        ? { ...baseEntry, status: 'valid', value: pair.value, priorValue: pair.priorValue, formingBarValue: pair.formingValue }
        : { ...baseEntry, status: 'insufficient_data', reason: `Requires at least ${p} bars for CCI(${p}).` };
    }
    case 'stoch': {
      const pair = extractPairValues(calcStoch(bars, p), evalIdx, formingIdx);
      return pair.value !== null
        ? { ...baseEntry, status: 'valid', value: pair.value, priorValue: pair.priorValue, formingBarValue: pair.formingValue }
        : { ...baseEntry, status: 'insufficient_data', reason: `Requires at least ${p} bars for Stoch(${p}).` };
    }
    case 'mfi': {
      const pair = extractPairValues(calcMFI(bars, p), evalIdx, formingIdx);
      return pair.value !== null
        ? { ...baseEntry, status: 'valid', value: pair.value, priorValue: pair.priorValue, formingBarValue: pair.formingValue }
        : { ...baseEntry, status: 'insufficient_data', reason: `Requires more than ${p} bars for MFI(${p}).` };
    }
    case 'obv': {
      const pair = extractPairValues(calcOBV(bars), evalIdx, formingIdx);
      return pair.value !== null
        ? { ...baseEntry, status: 'valid', value: pair.value, priorValue: pair.priorValue, formingBarValue: pair.formingValue }
        : { ...baseEntry, status: 'insufficient_data', reason: 'No valid OBV value.' };
    }
    case 'vwap': {
      const res = calcSessionVWAP(bars);
      const pair = extractPairValues(res.vwap, evalIdx, formingIdx);
      const upper1 = finiteOrNull(res.upper1[evalIdx]);
      const lower1 = finiteOrNull(res.lower1[evalIdx]);
      return pair.value !== null
        ? {
            ...baseEntry,
            status: 'valid',
            value: pair.value,
            priorValue: pair.priorValue,
            formingBarValue: pair.formingValue,
            outputs: { vwap: pair.value, upper1, lower1 },
          }
        : { ...baseEntry, status: 'insufficient_data', reason: 'VWAP value unavailable.' };
    }
    case 'bb': {
      const mult = numParam(ind, 'mult', 2);
      const res = calcBB(closes, p, mult);
      const midPair = extractPairValues(res.mid, evalIdx, formingIdx);
      const upper = finiteOrNull(res.up[evalIdx]);
      const lower = finiteOrNull(res.dn[evalIdx]);
      return midPair.value !== null
        ? {
            ...baseEntry,
            status: 'valid',
            value: midPair.value,
            priorValue: midPair.priorValue,
            formingBarValue: midPair.formingValue,
            outputs: { upper, mid: midPair.value, lower },
          }
        : { ...baseEntry, status: 'insufficient_data', reason: `Requires at least ${p} bars for BB(${p}, ${mult}).` };
    }
    case 'dc': {
      const res = calcDonchian(bars, p);
      const midPair = extractPairValues(res.mid, evalIdx, formingIdx);
      const upper = finiteOrNull(res.upper[evalIdx]);
      const lower = finiteOrNull(res.lower[evalIdx]);
      return midPair.value !== null
        ? {
            ...baseEntry,
            status: 'valid',
            value: midPair.value,
            priorValue: midPair.priorValue,
            formingBarValue: midPair.formingValue,
            outputs: { upper, mid: midPair.value, lower },
          }
        : { ...baseEntry, status: 'insufficient_data', reason: `Requires at least ${p} bars for Donchian(${p}).` };
    }
    case 'macd': {
      const fast = numParam(ind, 'fast', 12);
      const slow = numParam(ind, 'slow', 26);
      const signal = numParam(ind, 'signal', 9);
      const res = calcMACD(closes, fast, slow, signal);
      const macdPair = extractPairValues(res.macd, evalIdx, formingIdx);
      const sigVal = finiteOrNull(res.sig[evalIdx]);
      const histVal = finiteOrNull(res.hist[evalIdx]);
      return macdPair.value !== null
        ? {
            ...baseEntry,
            status: 'valid',
            value: macdPair.value,
            priorValue: macdPair.priorValue,
            formingBarValue: macdPair.formingValue,
            outputs: { macd: macdPair.value, signal: sigVal, histogram: histVal },
          }
        : {
            ...baseEntry,
            status: 'insufficient_data',
            reason: `Requires more bars for MACD(${fast}, ${slow}, ${signal}).`,
          };
    }
    case 'adx': {
      const res = calcADX(bars, p);
      const adxPair = extractPairValues(res.adx, evalIdx, formingIdx);
      return adxPair.value !== null
        ? {
            ...baseEntry,
            status: 'valid',
            value: adxPair.value,
            priorValue: adxPair.priorValue,
            formingBarValue: adxPair.formingValue,
            outputs: {
              adx: adxPair.value,
              plusDI: finiteOrNull(res.pdi[evalIdx]),
              minusDI: finiteOrNull(res.mdi[evalIdx]),
            },
          }
        : { ...baseEntry, status: 'insufficient_data', reason: `Requires at least ${p * 2} bars for ADX(${p}).` };
    }
    case 'supertrend': {
      const mult = numParam(ind, 'mult', 3);
      const res = calcSupertrend(bars, p, mult);
      const stPair = extractPairValues(res.st, evalIdx, formingIdx);
      const dirVal = finiteOrNull(res.dir[evalIdx]);
      return stPair.value !== null
        ? {
            ...baseEntry,
            status: 'valid',
            value: stPair.value,
            priorValue: stPair.priorValue,
            formingBarValue: stPair.formingValue,
            outputs: { line: stPair.value, direction: dirVal },
          }
        : { ...baseEntry, status: 'insufficient_data', reason: `Requires at least ${p} bars for Supertrend(${p}, ${mult}).` };
    }
    case 'ichimoku': {
      const convP = numParam(ind, 'conv', 9);
      const baseP = numParam(ind, 'base', 26);
      const spanBP = numParam(ind, 'spanB', 52);
      const res = calcIchimoku(bars, convP, baseP, spanBP);
      const convPair = extractPairValues(res.conv, evalIdx, formingIdx);
      const baseVal = finiteOrNull(res.base[evalIdx]);
      return convPair.value !== null || baseVal !== null
        ? {
            ...baseEntry,
            status: 'valid',
            value: convPair.value ?? baseVal,
            priorValue: convPair.priorValue,
            formingBarValue: convPair.formingValue,
            outputs: {
              tenkan: convPair.value,
              kijun: baseVal,
              spanA: finiteOrNull(res.spanA[evalIdx]),
              spanB: finiteOrNull(res.spanB[evalIdx]),
            },
          }
        : { ...baseEntry, status: 'insufficient_data', reason: 'Requires more bars for Ichimoku.' };
    }
    case 'pivots': {
      const pv = calcCompletedBlockPivots(bars.slice(0, evalIdx + 1), p);
      return pv
        ? {
            ...baseEntry,
            status: 'valid',
            value: pv.pp,
            outputs: { pp: pv.pp, r1: pv.r1, s1: pv.s1 },
          }
        : { ...baseEntry, status: 'insufficient_data', reason: `Requires at least ${p + 1} completed bars for block pivots.` };
    }
    case 'cvd': {
      if (!cvdEval.verified || cvdEval.cvd === null) {
        return {
          ...baseEntry,
          status: 'unavailable',
          reason: cvdEval.reason || `CVD unavailable (${cvdEval.provenance}).`,
        };
      }
      return {
        ...baseEntry,
        status: 'valid',
        value: cvdEval.cvd,
        outputs: { cvdWindow: cvdEval.cvd },
      };
    }
    case 'bardelta': {
      const b = bars[evalIdx];
      const verified =
        b.hasVerifiedTakerDelta === true &&
        b.deltaProvenance !== 'SYNTHETIC' &&
        b.deltaProvenance !== 'ESTIMATED' &&
        b.deltaProvenance !== 'UNAVAILABLE' &&
        Number.isFinite(b.delta);
      if (!verified) {
        return {
          ...baseEntry,
          status: 'unavailable',
          reason: `Bar delta is not verified (${b.deltaProvenance || 'UNAVAILABLE'}).`,
        };
      }
      const prevB = evalIdx > 0 ? bars[evalIdx - 1] : null;
      const prevVerified =
        prevB &&
        prevB.hasVerifiedTakerDelta === true &&
        prevB.deltaProvenance !== 'SYNTHETIC' &&
        prevB.deltaProvenance !== 'ESTIMATED' &&
        prevB.deltaProvenance !== 'UNAVAILABLE' &&
        Number.isFinite(prevB.delta);
      const formingB = formingIdx !== null ? bars[formingIdx] : null;
      const formingVerified =
        formingB &&
        formingB.hasVerifiedTakerDelta === true &&
        formingB.deltaProvenance !== 'SYNTHETIC' &&
        formingB.deltaProvenance !== 'ESTIMATED' &&
        formingB.deltaProvenance !== 'UNAVAILABLE' &&
        Number.isFinite(formingB.delta);
      return {
        ...baseEntry,
        status: 'valid',
        value: b.delta,
        priorValue: prevVerified ? prevB.delta : null,
        formingBarValue: formingVerified ? formingB.delta : null,
      };
    }
    default:
      return {
        ...baseEntry,
        status: 'unavailable',
        reason: `Scalar snapshot extraction not configured for indicator "${ind.id}".`,
      };
  }
}

function buildDrawingEvidence(
  chart: ChartConfig,
  overlayDrawingsVisible: boolean,
  maxDrawings: number
): DrawingEvidenceEntry[] {
  const hiddenGroupIds = new Set(
    (chart.drawingGroups || []).filter((g) => g.visible === false).map((g) => g.id)
  );
  const selected = chart.drawings.slice(-maxDrawings);

  return selected.map((d) => {
    const drawingSelfVisible = d.visible !== false;
    const groupVisible = !d.groupId || !hiddenGroupIds.has(d.groupId);
    const points = Array.isArray(d.points) ? d.points.map((pt) => ({ ...pt })) : [];
    const levelsSet = new Set<number>();
    for (const candidate of [d.p1, d.p2, d.stopPrice, d.targetPrice, ...points.map((pt) => pt.p)]) {
      if (typeof candidate === 'number' && Number.isFinite(candidate)) {
        levelsSet.add(candidate);
      }
    }
    return {
      id: d.id,
      tool: d.tool,
      name: d.name?.trim() ? d.name.trim() : null,
      text: d.text?.trim() ? d.text.trim() : null,
      existsInActiveChart: true,
      visible: overlayDrawingsVisible && drawingSelfVisible && groupVisible,
      drawingSelfVisible,
      groupVisible,
      overlayVisible: overlayDrawingsVisible,
      locked: Boolean(d.locked),
      anchors: {
        i1: d.i1,
        p1: d.p1,
        t1: finiteOrNull(d.t1),
        i2: d.i2,
        p2: d.p2,
        t2: finiteOrNull(d.t2),
        extraPointsCount: points.length,
        points,
      },
      priceLevels: Array.from(levelsSet),
      stopPrice: finiteOrNull(d.stopPrice),
      targetPrice: finiteOrNull(d.targetPrice),
    };
  });
}

function computeEvidenceSnapshotId(snapshot: Omit<ChartEvidenceSnapshot, 'snapshotId' | 'capturedAtMs'>): string {
  const canonical = JSON.stringify({
    v: snapshot.schemaVersion,
    id: snapshot.identity,
    bars: {
      n: snapshot.marketData.barCount,
      cn: snapshot.marketData.closedBarCount,
      inc: snapshot.marketData.hasIncompleteBar,
      lastC: snapshot.marketData.latestCompletedBar
        ? [
            snapshot.marketData.latestCompletedBar.t,
            snapshot.marketData.latestCompletedBar.o,
            snapshot.marketData.latestCompletedBar.h,
            snapshot.marketData.latestCompletedBar.l,
            snapshot.marketData.latestCompletedBar.c,
            snapshot.marketData.latestCompletedBar.v,
          ]
        : null,
      form: snapshot.marketData.incompleteBar
        ? [
            snapshot.marketData.incompleteBar.t,
            snapshot.marketData.incompleteBar.c,
            snapshot.marketData.incompleteBar.h,
            snapshot.marketData.incompleteBar.l,
            snapshot.marketData.incompleteBar.v,
          ]
        : null,
      mode: snapshot.marketData.mode,
      replay: snapshot.marketData.isReplay,
      miss: snapshot.marketData.missingBars,
      dup: snapshot.marketData.duplicateTimestamps,
    },
    inds: snapshot.indicators.map((i) => [
      i.uid,
      i.id,
      i.period,
      i.visible,
      i.parameters,
      i.status,
      i.value,
    ]),
    drws: snapshot.drawings.map((d) => [
      d.id,
      d.tool,
      d.name,
      d.visible,
      d.locked,
      d.anchors.p1,
      d.anchors.p2,
      d.anchors.t1,
      d.anchors.t2,
      d.anchors.extraPointsCount,
      d.stopPrice,
      d.targetPrice,
    ]),
    ov: snapshot.overlays,
    struct: [
      snapshot.structure.regime,
      snapshot.structure.totalSwingCount,
      snapshot.structure.totalEventCount,
      snapshot.structure.higherTimeframeConfluence.verified,
      snapshot.structure.higherTimeframeConfluence.status,
    ],
    flow: [
      snapshot.orderFlow.cvdAvailable,
      snapshot.orderFlow.cvdProvenance,
      snapshot.orderFlow.liveDepthAvailable,
      snapshot.orderFlow.footprintAvailable,
    ],
  });
  return `ev_${hashFnv1a(canonical)}_${snapshot.marketData.barCount}`;
}

/**
 * Deterministically builds a structured, verified `ChartEvidenceSnapshot` from
 * the active chart state, market-data bars, adapter metadata, and existing
 * quantitative engines. Reuses `quantReport` when provided to avoid duplicate work.
 */
export function buildChartEvidenceSnapshot(
  params: BuildChartEvidenceSnapshotParams
): ChartEvidenceSnapshot {
  const { chart, bars, meta } = params;
  const maxSwings = params.limits?.maxSwings ?? 12;
  const maxEvents = params.limits?.maxEvents ?? 10;
  const maxFvgs = params.limits?.maxFvgs ?? 6;
  const maxOrderBlocks = params.limits?.maxOrderBlocks ?? 4;
  const maxZones = params.limits?.maxZones ?? 8;
  const maxDrawings = params.limits?.maxDrawings ?? 24;
  const cvdWindowSize = params.limits?.cvdWindowSize ?? 20;

  const marketType: MarketType = chart.marketType || meta.marketType || 'spot';
  const volumeUnit = resolveVolumeUnit(marketType, meta);
  const timestampUnit = normalizeTimestampUnit(bars);
  const statusProviderLower = `${meta.status || ''} ${meta.provider || ''} ${meta.resolution || ''}`.toLowerCase();
  const isDemoSynthetic =
    marketType === 'synthetic' ||
    /\b(demo|sample|preview|synthetic)\b/i.test(statusProviderLower);
  const isDelayedOrEod = /\b(delayed|end[\s_-]*of[\s_-]*day|eod|reference[\s_-]*rate)\b/i.test(
    statusProviderLower
  );
  const isEod = /\b(end[\s_-]*of[\s_-]*day|eod)\b/i.test(statusProviderLower);
  const isReplay = Boolean(params.isReplayActive);

  // Separate incomplete trailing candle strictly from finalized completed candles.
  const trailingIsIncomplete =
    bars.length > 0 &&
    (bars[bars.length - 1].isClosed === false || Boolean(bars[bars.length - 1].isIncomplete));
  const closedBarCount = trailingIsIncomplete ? Math.max(0, bars.length - 1) : bars.length;
  const latestCompletedIdx = closedBarCount - 1;
  const priorCompletedIdx = closedBarCount - 2;
  const incompleteIdx = trailingIsIncomplete ? bars.length - 1 : null;

  const latestCompletedBar =
    latestCompletedIdx >= 0
      ? toCandleEvidence(bars[latestCompletedIdx], latestCompletedIdx, volumeUnit, true)
      : null;
  const priorCompletedBar =
    priorCompletedIdx >= 0
      ? toCandleEvidence(bars[priorCompletedIdx], priorCompletedIdx, volumeUnit, true)
      : null;
  const incompleteBar =
    incompleteIdx !== null
      ? toCandleEvidence(bars[incompleteIdx], incompleteIdx, volumeUnit, false)
      : null;

  const integrityAudit =
    params.quantReport?.dataQuality?.integrityAudit ??
    auditMarketDataIntegrity(bars, chart.tf, marketType);
  const missingBars = Math.max(
    integrityAudit.totalMissingBars,
    params.quantReport?.dataQuality?.missingBarsDetected ?? 0
  );

  let mode: EvidenceDataMode = 'unavailable';
  if (!bars.length) mode = 'unavailable';
  else if (isReplay) mode = 'replay';
  else if (isDemoSynthetic) mode = 'synthetic';
  else if (isEod) mode = 'eod';
  else if (isDelayedOrEod) mode = 'delayed';
  else if (meta.wsConnected === true || /\blive\b/i.test(meta.status || '')) mode = 'live';
  else mode = 'historical';

  const marketData: MarketDataEvidence = {
    barCount: bars.length,
    closedBarCount,
    hasIncompleteBar: trailingIsIncomplete,
    latestCompletedBar,
    priorCompletedBar,
    incompleteBar,
    volumeUnit,
    timestampUnit,
    source: meta.provider || meta.exchange || 'unknown',
    feedStatus: meta.status || 'unknown',
    freshnessLagMs: finiteOrNull(integrityAudit.freshnessLagMs),
    missingBars,
    gapIntervalCount: integrityAudit.gapIntervals.length,
    duplicateTimestamps: integrityAudit.duplicateTimestamps,
    mode,
    isLive: mode === 'live',
    isHistorical: mode === 'historical' || mode === 'replay' || mode === 'eod',
    isReplay,
    isDemoSynthetic,
    isDelayedOrEod,
    historyComplete: typeof meta.historyComplete === 'boolean' ? meta.historyComplete : null,
  };

  // Evaluate CVD using the exact existing provenance-gated engine.
  const evalBarsForCvd = trailingIsIncomplete ? bars.slice(0, closedBarCount) : bars;
  const cvdEval = evaluateCvdWindow(evalBarsForCvd, marketType, cvdWindowSize);

  const closes = bars.map((b) => b.c);
  const evalIdx = latestCompletedIdx >= 0 ? latestCompletedIdx : bars.length - 1;
  const indicators = chart.indicators.map((ind) =>
    evaluateIndicatorEvidence({
      ind,
      bars,
      closes,
      evalIdx,
      isFromCompletedBar: latestCompletedIdx >= 0,
      formingIdx: incompleteIdx,
      cvdEval,
    })
  );

  const overlayDrawingsVisible = params.overlays?.showDrawings !== false;
  const drawings = buildDrawingEvidence(chart, overlayDrawingsVisible, maxDrawings);

  const hasVerifiedHtfBars = Boolean(params.higherTfBars && params.higherTfBars.length >= 11);
  const structureReport =
    params.quantReport?.structure && !hasVerifiedHtfBars
      ? params.quantReport.structure
      : analyzeMarketStructure(bars, 3, hasVerifiedHtfBars ? params.higherTfBars : undefined);

  const lastSwingHigh = [...structureReport.swings].reverse().find((s) => s.kind === 'HIGH') ?? null;
  const lastSwingLow = [...structureReport.swings].reverse().find((s) => s.kind === 'LOW') ?? null;
  const lastEvent =
    structureReport.events.length > 0
      ? structureReport.events[structureReport.events.length - 1]
      : null;

  const htfConfluence: HigherTimeframeConfluenceEvidence = hasVerifiedHtfBars && structureReport.mtfConfluence
    ? {
        verified: true,
        status: structureReport.mtfConfluence,
        timeframe: params.higherTfLabel ?? null,
      }
    : {
        verified: false,
        status: null,
        timeframe: null,
        reason: 'Higher-timeframe bar series was not supplied for this snapshot.',
      };

  const structure: MarketStructureEvidence = {
    regime: structureReport.regime,
    compressionRatio: finiteOrNull(structureReport.compressionRatio),
    totalSwingCount: structureReport.swings.length,
    confirmedSwings: structureReport.swings.slice(-maxSwings),
    totalEventCount: structureReport.events.length,
    confirmedEvents: structureReport.events.slice(-maxEvents),
    structuralLevels: {
      latestSwingHigh: lastSwingHigh
        ? {
            index: lastSwingHigh.index,
            t: lastSwingHigh.t,
            price: lastSwingHigh.price,
            label: lastSwingHigh.label,
          }
        : null,
      latestSwingLow: lastSwingLow
        ? {
            index: lastSwingLow.index,
            t: lastSwingLow.t,
            price: lastSwingLow.price,
            label: lastSwingLow.label,
          }
        : null,
      latestEventLevel: lastEvent
        ? {
            index: lastEvent.index,
            t: lastEvent.t,
            type: lastEvent.type,
            direction: lastEvent.direction,
            level: lastEvent.level,
          }
        : null,
    },
    fairValueGaps: structureReport.fvgs.slice(-maxFvgs),
    orderBlocks: structureReport.orderBlocks.slice(-maxOrderBlocks),
    supportResistanceZones: structureReport.zones.slice(-maxZones),
    higherTimeframeConfluence: htfConfluence,
  };

  const vpRaw =
    params.quantReport?.volumeProfile !== undefined
      ? params.quantReport.volumeProfile
      : bars.length > 0
        ? calcVolumeProfile(evalBarsForCvd.slice(-120), 24, 0.7)
        : null;

  const flowDisclosures: string[] = [];
  if (!cvdEval.verified) {
    flowDisclosures.push(
      cvdEval.reason || `Verified taker-buy CVD is unavailable (${cvdEval.provenance}).`
    );
  }
  if (!meta.hasFootprint) {
    flowDisclosures.push('Cluster footprint data is unavailable on the active feed.');
  }
  if (!meta.hasL2) {
    flowDisclosures.push('Live L2 order-book depth is unavailable on the active feed.');
  }
  if (isDemoSynthetic) {
    flowDisclosures.push('Active series is synthetic/demo data and does not represent real exchange order flow.');
  }
  if (trailingIsIncomplete) {
    flowDisclosures.push('Trailing bar is still forming; CVD and volume profile use completed bars only.');
  }

  const orderFlow: OrderFlowEvidence = {
    cvdAvailable: cvdEval.verified && cvdEval.cvd !== null,
    cvd: cvdEval.verified ? finiteOrNull(cvdEval.cvd) : null,
    cvdProvenance: cvdEval.provenance,
    volumeUnit: cvdEval.volumeUnit,
    takerVolumeVerified: cvdEval.verified,
    volumeProfileAvailable: Boolean(vpRaw),
    volumeProfile: vpRaw
      ? {
          poc: vpRaw.poc,
          vah: vpRaw.vah,
          val: vpRaw.val,
          totalVolume: vpRaw.totalVolume,
          distributionMethod: vpRaw.distributionMethod,
        }
      : null,
    footprintAvailable: Boolean(meta.hasFootprint),
    liveDepthAvailable: Boolean(meta.hasL2),
    disclosures: flowDisclosures,
  };

  const overlays: ChartOverlayEvidence = {
    vp: Boolean(params.overlays?.showVP),
    sessions: Boolean(params.overlays?.showSessions),
    drawings: overlayDrawingsVisible,
    footprint: Boolean(chart.showFootprint),
    logScale: Boolean(chart.logScale),
    autoScale: chart.autoScale !== false,
    structure: Boolean(chart.showStructure),
  };

  const dataQuality: DataQualityEvidence = {
    volumeProvenance: resolveVolumeProvenance(marketType, params.quantReport),
    timestampUnit,
    missingBarsDetected: missingBars,
    duplicateTimestamps: integrityAudit.duplicateTimestamps,
    incompleteTrailingBar: trailingIsIncomplete,
    isDemoSample: isDemoSynthetic,
    isDelayedOrEod,
    hasLookaheadBias: Boolean(params.quantReport?.dataQuality?.hasLookaheadBias),
    repaintWarnings: [...(params.quantReport?.dataQuality?.repaintWarnings ?? [])],
    validationChallenges: [...(params.quantReport?.validationChallenges ?? [])],
  };

  const identity: ChartIdentityEvidence = {
    chartId: chart.id,
    symbol: chart.symbol,
    pair: chart.pair ?? null,
    marketType,
    exchange: meta.exchange || 'unknown',
    provider: meta.provider || 'unknown',
    timeframe: chart.tf,
    chartType: chart.type,
    seriesType: chart.seriesType ?? meta.seriesType ?? null,
    contractType: chart.contractType ?? meta.contractType ?? null,
    compareSymbol: chart.compareSym ?? null,
  };

  const body: Omit<ChartEvidenceSnapshot, 'snapshotId' | 'capturedAtMs'> = {
    schemaVersion: CHART_EVIDENCE_SCHEMA_VERSION,
    identity,
    marketData,
    indicators,
    drawings,
    structure,
    orderFlow,
    dataQuality,
    overlays,
  };

  return {
    ...body,
    snapshotId: computeEvidenceSnapshotId(body),
    capturedAtMs: params.nowMs ?? Date.now(),
  };
}

export interface ChartEvidenceDiff {
  sameState: boolean;
  changedDimensions: Array<
    | 'symbol'
    | 'timeframe'
    | 'marketType'
    | 'exchange'
    | 'chartType'
    | 'mode'
    | 'replay'
    | 'bars'
    | 'completedBar'
    | 'formingBar'
    | 'indicators'
    | 'drawings'
    | 'overlays'
    | 'structure'
    | 'orderFlow'
  >;
}

/**
 * Compares two `ChartEvidenceSnapshot` instances to deterministically detect
 * which chart dimensions changed between turns or during an async operation.
 */
export function compareChartEvidenceSnapshots(
  prev: ChartEvidenceSnapshot,
  next: ChartEvidenceSnapshot
): ChartEvidenceDiff {
  if (prev.snapshotId === next.snapshotId) {
    return { sameState: true, changedDimensions: [] };
  }

  const changed: ChartEvidenceDiff['changedDimensions'] = [];
  if (prev.identity.symbol !== next.identity.symbol) changed.push('symbol');
  if (prev.identity.timeframe !== next.identity.timeframe) changed.push('timeframe');
  if (prev.identity.marketType !== next.identity.marketType) changed.push('marketType');
  if (prev.identity.exchange !== next.identity.exchange) changed.push('exchange');
  if (prev.identity.chartType !== next.identity.chartType) changed.push('chartType');
  if (prev.marketData.mode !== next.marketData.mode) changed.push('mode');
  if (prev.marketData.isReplay !== next.marketData.isReplay) changed.push('replay');
  if (
    prev.marketData.barCount !== next.marketData.barCount ||
    prev.marketData.closedBarCount !== next.marketData.closedBarCount
  ) {
    changed.push('bars');
  }
  if (
    JSON.stringify(prev.marketData.latestCompletedBar) !==
    JSON.stringify(next.marketData.latestCompletedBar)
  ) {
    changed.push('completedBar');
  }
  if (
    JSON.stringify(prev.marketData.incompleteBar) !==
    JSON.stringify(next.marketData.incompleteBar)
  ) {
    changed.push('formingBar');
  }
  if (
    JSON.stringify(
      prev.indicators.map((i) => [i.uid, i.id, i.period, i.visible, i.parameters, i.status, i.value])
    ) !==
    JSON.stringify(
      next.indicators.map((i) => [i.uid, i.id, i.period, i.visible, i.parameters, i.status, i.value])
    )
  ) {
    changed.push('indicators');
  }
  if (
    JSON.stringify(
      prev.drawings.map((d) => [d.id, d.tool, d.name, d.visible, d.locked, d.priceLevels])
    ) !==
    JSON.stringify(
      next.drawings.map((d) => [d.id, d.tool, d.name, d.visible, d.locked, d.priceLevels])
    )
  ) {
    changed.push('drawings');
  }
  if (JSON.stringify(prev.overlays) !== JSON.stringify(next.overlays)) {
    changed.push('overlays');
  }
  if (
    prev.structure.regime !== next.structure.regime ||
    prev.structure.totalSwingCount !== next.structure.totalSwingCount ||
    prev.structure.totalEventCount !== next.structure.totalEventCount ||
    prev.structure.higherTimeframeConfluence.status !==
      next.structure.higherTimeframeConfluence.status
  ) {
    changed.push('structure');
  }
  if (
    prev.orderFlow.cvdAvailable !== next.orderFlow.cvdAvailable ||
    prev.orderFlow.cvdProvenance !== next.orderFlow.cvdProvenance ||
    prev.orderFlow.liveDepthAvailable !== next.orderFlow.liveDepthAvailable ||
    prev.orderFlow.footprintAvailable !== next.orderFlow.footprintAvailable
  ) {
    changed.push('orderFlow');
  }

  return {
    sameState: changed.length === 0,
    changedDimensions: changed,
  };
}

/**
 * Formats a compact, bounded text packet from a `ChartEvidenceSnapshot` suitable
 * for grounded context injection without exposing raw JSON or internal IDs.
 */
export function formatChartEvidenceForPrompt(
  snapshot: ChartEvidenceSnapshot,
  opts?: { maxChars?: number }
): string {
  const maxChars = opts?.maxChars ?? 3_200;
  const lines: string[] = [];

  lines.push(
    `Chart: ${snapshot.identity.symbol} (${snapshot.identity.marketType.toUpperCase()}, ${snapshot.identity.exchange}, ${snapshot.identity.timeframe}, ${snapshot.identity.chartType}) | Mode: ${snapshot.marketData.mode.toUpperCase()}`
  );
  lines.push(
    `Bars: ${snapshot.marketData.barCount} loaded (${snapshot.marketData.closedBarCount} completed${snapshot.marketData.hasIncompleteBar ? ', 1 live forming' : ''}) | Missing: ${snapshot.marketData.missingBars} | Duplicates: ${snapshot.marketData.duplicateTimestamps} | Volume Unit: ${snapshot.marketData.volumeUnit}`
  );

  if (snapshot.marketData.latestCompletedBar) {
    const b = snapshot.marketData.latestCompletedBar;
    lines.push(
      `Latest Completed Candle [t=${new Date(b.t).toISOString()}]: O=${b.o} H=${b.h} L=${b.l} C=${b.c} V=${b.v} (${b.volumeUnit})`
    );
  } else {
    lines.push('Latest Completed Candle: unavailable');
  }

  if (snapshot.marketData.incompleteBar) {
    const f = snapshot.marketData.incompleteBar;
    lines.push(
      `Live Forming Candle (NOT finalized) [t=${new Date(f.t).toISOString()}]: O=${f.o} H=${f.h} L=${f.l} C=${f.c} V=${f.v}`
    );
  }

  if (snapshot.indicators.length > 0) {
    const indSummary = snapshot.indicators.slice(0, 12).map((i) => {
      const pLabel = i.period !== null ? `(${i.period})` : '';
      const visLabel = i.visible ? 'visible' : 'hidden';
      const valLabel =
        i.status === 'valid' && i.value !== null
          ? `${Number(i.value.toPrecision(6))}${i.priorValue !== null ? ` (prev ${Number(i.priorValue.toPrecision(6))})` : ''}`
          : i.status;
      return `${i.name}${pLabel} [${visLabel}]: ${valLabel}`;
    });
    lines.push(`Installed Indicators: ${indSummary.join('; ')}`);
  } else {
    lines.push('Installed Indicators: none');
  }

  if (snapshot.drawings.length > 0) {
    const drwSummary = snapshot.drawings.slice(0, 10).map((d) => {
      const label = d.name ? `"${d.name}"` : d.tool;
      const levels = d.priceLevels.slice(0, 3).map((p) => Number(p.toPrecision(6))).join('/');
      return `#${d.id} ${label} [${d.visible ? 'visible' : 'hidden'}]${levels ? ` @ ${levels}` : ''}`;
    });
    lines.push(`Drawings: ${drwSummary.join('; ')}`);
  } else {
    lines.push('Drawings: none');
  }

  lines.push(
    `Structure: regime=${snapshot.structure.regime}, confirmedSwings=${snapshot.structure.totalSwingCount}, confirmedEvents=${snapshot.structure.totalEventCount}, FVGs=${snapshot.structure.fairValueGaps.length}, OBs=${snapshot.structure.orderBlocks.length}, S/R zones=${snapshot.structure.supportResistanceZones.length}`
  );
  if (snapshot.structure.structuralLevels.latestEventLevel) {
    const ev = snapshot.structure.structuralLevels.latestEventLevel;
    lines.push(
      `Latest Confirmed Event: ${ev.direction} ${ev.type} @ ${Number(ev.level.toPrecision(6))} (t=${new Date(ev.t).toISOString()})`
    );
  }
  lines.push(
    snapshot.structure.higherTimeframeConfluence.verified
      ? `Higher-TF Confluence: ${snapshot.structure.higherTimeframeConfluence.status}`
      : 'Higher-TF Confluence: unavailable (no higher-timeframe bar data supplied)'
  );

  lines.push(
    `Order Flow: CVD=${snapshot.orderFlow.cvdAvailable && snapshot.orderFlow.cvd !== null ? `${snapshot.orderFlow.cvd.toFixed(2)} (${snapshot.orderFlow.cvdProvenance})` : `unavailable (${snapshot.orderFlow.cvdProvenance})`} | Footprint=${snapshot.orderFlow.footprintAvailable ? 'available' : 'unavailable'} | L2 Depth=${snapshot.orderFlow.liveDepthAvailable ? 'available' : 'unavailable'}`
  );
  if (snapshot.orderFlow.volumeProfile) {
    const vp = snapshot.orderFlow.volumeProfile;
    lines.push(
      `Volume Profile: POC=${Number(vp.poc.toPrecision(6))}, VAH=${Number(vp.vah.toPrecision(6))}, VAL=${Number(vp.val.toPrecision(6))}`
    );
  }

  const text = lines.join('\n');
  return text.length > maxChars ? `${text.slice(0, maxChars - 3)}...` : text;
}
