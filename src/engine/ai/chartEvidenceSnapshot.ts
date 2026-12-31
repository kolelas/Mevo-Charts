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
 *  - Strict separation between latest completed candle and live forming candle;
 *    forming candles never influence confirmed structure, volume profile, or CVD.
 *  - Indicator values are bound to exact installed instance `uid` & parameters;
 *    forming-only readings never populate finalized `value` / `priorValue`.
 *  - Drawing references carry exact active chart IDs, coordinates, and visibility.
 *  - Higher-timeframe confluence is `verified: false` unless structured HTF input
 *    proves matching instrument, market type, provider, higher timeframe, and provenance.
 *  - Complete canonical material state hashed via synchronous SHA-256 so identical
 *    material inputs always yield the exact same `snapshotId`.
 *  - Conservative volume unit/provenance hierarchy that never infers exchange
 *    traded volume from market type alone.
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
  MarketDataProviderId,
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
import {
  BINANCE_PROVIDER_SPECS,
  canonicalizeJson,
  computeBarsSeriesDigest,
  normalizeProvenanceSymbol,
  type ProvenanceSourceTier,
  resolveTrustedSeriesProvenance,
  sha256Hex,
  type TrustedSeriesProvenanceCheck,
} from '../marketDataProvenance.ts';
import { evaluateCvdWindow, type CvdWindowEvaluation } from '../quant/agents.ts';
import { auditMarketDataIntegrity } from '../quant/marketIntelligence.ts';
import { analyzeMarketStructure } from '../quant/structure.ts';
import { ALL_TIMEFRAMES, TF_MS } from '../timeframes.ts';

export { sha256Hex };

export const CHART_EVIDENCE_SCHEMA_VERSION = '4.5a.9' as const;

export type VolumeUnitSource =
  | 'adapter_metadata'
  | 'verified_provider_mapping'
  | 'bar_metadata'
  | 'unverified_provider_fallback'
  | 'synthetic_demo'
  | 'imported_file'
  | 'unavailable';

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

export type FreshnessBand =
  | 'within_expected_interval'
  | 'one_to_three_intervals_old'
  | 'older_than_three_intervals'
  | 'unavailable';

export type FreshnessReference = 'forming_bar' | 'latest_completed_bar' | 'unavailable';

export interface SeriesProvenanceEvidence {
  providerId: MarketDataProviderId | null;
  sourceTier: ProvenanceSourceTier | 'unregistered';
  lineageKind: 'direct' | 'derived' | 'unknown';
  pair: string | null;
  seriesType: SeriesType | null;
  contractType: ContinuousContractType | null;
  verificationStatus: 'verified' | 'unverified';
  verified: boolean;
  sourceLayers: string[];
  hasMixedSourceLayers: boolean;
  parentSeriesDigest: string | null;
  baseTimeframe: Timeframe | null;
  targetTimeframe: Timeframe | null;
  volumeVerificationMethod: string | null;
  reason: string | null;
}

export interface MarketDataEvidence {
  barCount: number;
  closedBarCount: number;
  hasIncompleteBar: boolean;
  latestCompletedBar: CandleEvidence | null;
  priorCompletedBar: CandleEvidence | null;
  incompleteBar: CandleEvidence | null;
  volumeUnit: string;
  volumeUnitSource: VolumeUnitSource;
  volumeUnitVerified: boolean;
  timestampUnit: 'ms' | 'us' | 'mixed' | 'unavailable';
  /** Full-series synchronous SHA-256 digest covering all loaded bars (including forming). */
  seriesDigest: string;
  /** Synchronous SHA-256 digest covering all completed bars used for confirmed analysis. */
  completedSeriesDigest: string;
  /** Trusted internal series provenance record summary (canonical & serializable). */
  provenance: SeriesProvenanceEvidence;
  source: string;
  feedStatus: string;
  /** Volatile exact millisecond bar-age lag. Excluded from canonical `snapshotId`. */
  freshnessLagMs: number | null;
  /**
   * Deterministic observed bar-age classification relative to the active timeframe interval.
   * Boundaries (using `auditMarketDataIntegrity().freshnessLagMs` vs `TF_MS[tf]`):
   *  - `within_expected_interval`: lag <= 1x interval
   *  - `one_to_three_intervals_old`: 1x < lag <= 3x interval
   *  - `older_than_three_intervals`: lag > 3x interval
   *  - `unavailable`: no bars or non-finite lag
   * Note: This classifies observed candle age only and does NOT prove exchange
   * disconnection or market open/closed session state (session-aware freshness is unavailable).
   */
  freshnessBand: FreshnessBand;
  /** Reference candle used for observed bar-age calculation. */
  freshnessReference: FreshnessReference;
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

export interface ResamplingOriginProvenance {
  originalSymbol: string;
  originalMarketType: MarketType;
  originalExchange: string;
  originalProvider: string;
  originalTimeframe: Timeframe;
  originalSource: string;
  originalSourceLayer: 'archive' | 'rest' | 'ws';
  /** Must not be true; fails closed if any imported or synthetic bar entered the chain. */
  hasImportedOrSyntheticOrigin?: boolean;
}

export interface HigherTimeframeEvidenceInput {
  symbol: string;
  marketType: MarketType;
  exchange: string;
  provider: string;
  timeframe: Timeframe;
  bars: Bar[];
  /** Optional adapter metadata from the market-data layer establishing descriptive context. */
  meta?: Partial<AdapterMeta>;
  /** Explicit descriptive provenance label. Never establishes trust by itself. */
  source?: string;
  /**
   * @deprecated Caller-supplied `resamplingOrigin` objects can no longer establish
   * trusted provenance. Only internal registry-backed series lineage from trusted
   * market-data adapters qualifies.
   */
  resamplingOrigin?: ResamplingOriginProvenance | null;
}

export interface HigherTimeframeConfluenceEvidence {
  verified: boolean;
  status: string | null;
  timeframe: Timeframe | null;
  source?: string | null;
  providerId?: MarketDataProviderId | null;
  sourceTier?: ProvenanceSourceTier | 'unregistered';
  lineageKind?: 'direct' | 'derived' | 'unknown';
  pair?: string | null;
  seriesType?: SeriesType | null;
  contractType?: ContinuousContractType | null;
  parentSeriesDigest?: string | null;
  baseTimeframe?: Timeframe | null;
  completedBarCount?: number;
  excludedIncompleteBars?: number;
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
  volumeUnitSource: VolumeUnitSource;
  volumeUnitVerified: boolean;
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
  /**
   * Optional pre-computed report. Confirmed structure, volume profile, and volume
   * provenance are NOT blindly reused unless matching completed-bar provenance is proven.
   */
  quantReport?: QuantAnalysisReport | null;
  /** Structured higher-timeframe data with metadata/provenance required for verification. */
  higherTfData?: HigherTimeframeEvidenceInput | null;
  /** @deprecated Bare HTF bar arrays lack instrument/timeframe/provenance metadata and remain unverified. */
  higherTfBars?: Bar[];
  /** @deprecated Use `higherTfData` instead; a label alone does not prove HTF validity. */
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

const VALID_TIMEFRAME_SET = new Set<string>(ALL_TIMEFRAMES);
const DIRECT_VERIFIED_BAR_SOURCE_LAYERS = new Set<NonNullable<Bar['sourceLayer']>>([
  'archive',
  'rest',
  'ws',
]);
const UNKNOWN_IDENTITY_RE = /^(?:|unknown|n\/a|none|none\s*\(disconnected\)|unavailable)$/i;
const SYNTHETIC_STATUS_RE = /\b(demo|sample|preview|synthetic|mock|fake)\b/i;
const IMPORTED_SOURCE_RE =
  /\b(csv|json[\s_-]*import|local[\s_-]*csv|local[\s_-]*file|user[\s_-]*file|file[\s_-]*import|imported)\b/i;
const UNVERIFIED_PROVENANCE_RE = /\b(unverified|unknown|disconnected|error|demo|sample|preview|synthetic|mock|fake|estimated)\b/i;
const COMPLETED_HTF_MIN_BARS = 11; // pivotRadius(3) * 2 + 5

function classifyFreshnessBand(
  freshnessLagMs: number | null,
  timeframe: Timeframe,
  hasBars: boolean
): FreshnessBand {
  if (!hasBars || freshnessLagMs === null || !Number.isFinite(freshnessLagMs)) {
    return 'unavailable';
  }
  const expectedIntervalMs = TF_MS[timeframe] || 3_600_000;
  if (freshnessLagMs <= expectedIntervalMs) return 'within_expected_interval';
  if (freshnessLagMs <= expectedIntervalMs * 3) return 'one_to_three_intervals_old';
  return 'older_than_three_intervals';
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function isBarForming(bar: Bar): boolean {
  return bar.isClosed === false || bar.isIncomplete === true;
}

function normalizeIdentityToken(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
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

interface VolumeSemanticsResolution {
  unit: string;
  provenance: string;
  source: VolumeUnitSource;
  verified: boolean;
}

const VALID_SERIES_TYPE_SET = new Set<string>(['kline', 'continuous']);
const VALID_CONTRACT_TYPE_SET = new Set<string>([
  'PERPETUAL',
  'CURRENT_QUARTER',
  'NEXT_QUARTER',
]);

const VALID_PROVIDER_ID_SET = new Set<string>([
  'binance-spot',
  'binance-usdm',
  'binance-coinm',
  'mevo-forex',
  'mevo-equities',
  'mevo-etfs',
  'mevo-indices',
  'mevo-commodities',
  'local-csv',
  'synthetic-demo',
]);

interface CanonicalActiveChartIdentity {
  chartIdentity: ChartIdentityEvidence;
  normalizedSymbol: string;
  normalizedPair: string | null;
  hasExplicitProviderId: boolean;
  explicitProviderId: MarketDataProviderId | null;
  identityError: string | null;
}

/**
 * Computes ONE canonical effective identity for the active chart and uses it
 * consistently across `ChartIdentityEvidence`, active provenance validation,
 * volume semantics, and higher-timeframe confluence verification.
 *
 * - When both `chart` and `meta` explicitly supply `marketType`, `seriesType`,
 *   or (on continuous series) `contractType`, they must agree bidirectionally;
 *   conflicts fail closed across provenance, volume, and HTF confluence.
 * - Invalid explicit `seriesType` values are never silently converted to `kline`.
 * - Ordinary `kline` charts always resolve to `seriesType: 'kline'`,
 *   `contractType: null`, and `pair: null` (never mistaking human-readable
 *   display pairs such as `BTC/USDT` or UI default `contractType` values).
 * - Continuous charts resolve to `seriesType: 'continuous'`, require a valid
 *   non-null `contractType`, and require a non-empty normalized `pair`.
 */
function resolveEffectiveChartIdentity(
  chart: ChartConfig,
  meta: AdapterMeta
): CanonicalActiveChartIdentity {
  const identityErrors: string[] = [];

  const hasChartMarketProp = chart.marketType !== undefined;
  const hasMetaMarketProp = meta.marketType !== undefined;
  const rawChartMarket =
    typeof chart.marketType === 'string' && chart.marketType.trim().length > 0
      ? (chart.marketType as MarketType)
      : undefined;
  const rawMetaMarket =
    typeof meta.marketType === 'string' && meta.marketType.trim().length > 0
      ? (meta.marketType as MarketType)
      : undefined;
  if (hasChartMarketProp && rawChartMarket === undefined) {
    identityErrors.push(`Active chart marketType "${String(chart.marketType)}" is invalid.`);
  }
  if (hasMetaMarketProp && rawMetaMarket === undefined) {
    identityErrors.push(`Adapter metadata marketType "${String(meta.marketType)}" is invalid.`);
  }
  if (rawChartMarket !== undefined && rawMetaMarket !== undefined && rawChartMarket !== rawMetaMarket) {
    identityErrors.push(
      `Active chart marketType "${rawChartMarket}" conflicts with adapter metadata marketType "${rawMetaMarket}".`
    );
  }
  const marketType: MarketType = rawChartMarket ?? rawMetaMarket ?? 'spot';

  const exchange = meta.exchange || 'unknown';
  const provider = meta.provider || 'unknown';
  const normalizedSymbol = normalizeProvenanceSymbol(chart.symbol);
  const hasExplicitProviderId = Object.hasOwn(chart, 'providerId');
  let explicitProviderId: MarketDataProviderId | null = null;
  if (hasExplicitProviderId) {
    if (
      typeof chart.providerId === 'string' &&
      chart.providerId.length > 0 &&
      VALID_PROVIDER_ID_SET.has(chart.providerId)
    ) {
      explicitProviderId = chart.providerId as MarketDataProviderId;
    } else {
      identityErrors.push(
        `Active chart providerId "${String(chart.providerId)}" is empty or invalid.`
      );
    }
  }

  const hasExplicitChartSeries = chart.seriesType !== undefined;
  const hasExplicitMetaSeries = meta.seriesType !== undefined;
  const chartSeriesValid =
    hasExplicitChartSeries &&
    typeof chart.seriesType === 'string' &&
    VALID_SERIES_TYPE_SET.has(chart.seriesType);
  const metaSeriesValid =
    hasExplicitMetaSeries &&
    typeof meta.seriesType === 'string' &&
    VALID_SERIES_TYPE_SET.has(meta.seriesType);

  if (hasExplicitChartSeries && !chartSeriesValid) {
    identityErrors.push(`Active chart seriesType "${String(chart.seriesType)}" is invalid.`);
  }
  if (hasExplicitMetaSeries && !metaSeriesValid) {
    identityErrors.push(`Adapter metadata seriesType "${String(meta.seriesType)}" is invalid.`);
  }

  let effectiveSeriesType: SeriesType | null = null;
  if (hasExplicitChartSeries && hasExplicitMetaSeries && chart.seriesType !== meta.seriesType) {
    identityErrors.push(
      `Active chart seriesType "${String(chart.seriesType)}" conflicts with adapter metadata seriesType "${String(meta.seriesType)}".`
    );
    effectiveSeriesType = chartSeriesValid
      ? (chart.seriesType as SeriesType)
      : metaSeriesValid
        ? (meta.seriesType as SeriesType)
        : null;
  } else if (hasExplicitChartSeries) {
    effectiveSeriesType = chartSeriesValid ? (chart.seriesType as SeriesType) : null;
  } else if (hasExplicitMetaSeries) {
    effectiveSeriesType = metaSeriesValid ? (meta.seriesType as SeriesType) : null;
  } else {
    // Neither source supplied seriesType: preserve ordinary kline default.
    effectiveSeriesType = 'kline';
  }

  let effectivePair: string | null = null;
  let effectiveContractType: ContinuousContractType | null = null;

  if (effectiveSeriesType === 'continuous') {
    const normPair = typeof chart.pair === 'string' ? normalizeProvenanceSymbol(chart.pair) : '';
    effectivePair = normPair.length > 0 ? normPair : null;

    const hasExplicitChartContract = chart.contractType !== undefined;
    const hasExplicitMetaContract = meta.contractType !== undefined;
    const chartContractValid =
      hasExplicitChartContract &&
      typeof chart.contractType === 'string' &&
      VALID_CONTRACT_TYPE_SET.has(chart.contractType);
    const metaContractValid =
      hasExplicitMetaContract &&
      typeof meta.contractType === 'string' &&
      VALID_CONTRACT_TYPE_SET.has(meta.contractType);

    if (hasExplicitChartContract && !chartContractValid) {
      identityErrors.push(
        `Active continuous chart contractType "${String(chart.contractType)}" is invalid.`
      );
    }
    if (hasExplicitMetaContract && !metaContractValid) {
      identityErrors.push(
        `Adapter metadata contractType "${String(meta.contractType)}" is invalid.`
      );
    }
    if (
      hasExplicitChartContract &&
      hasExplicitMetaContract &&
      chart.contractType !== meta.contractType
    ) {
      identityErrors.push(
        `Active chart contractType "${String(chart.contractType)}" conflicts with adapter metadata contractType "${String(meta.contractType)}".`
      );
    }

    const rawContract = chart.contractType ?? meta.contractType ?? null;
    effectiveContractType =
      typeof rawContract === 'string' && VALID_CONTRACT_TYPE_SET.has(rawContract)
        ? (rawContract as ContinuousContractType)
        : null;

    if (marketType !== 'usdm' && marketType !== 'coinm') {
      identityErrors.push(`Continuous series is not valid for active marketType "${marketType}".`);
    }
    if (!effectivePair) {
      identityErrors.push('Active continuous chart is missing a valid non-empty pair identity.');
    }
    if (!effectiveContractType) {
      identityErrors.push('Active continuous chart is missing a valid continuous contractType.');
    }
  } else {
    // Ordinary kline (or invalid explicit seriesType) never carries continuous pair or contractType identities.
    effectivePair = null;
    effectiveContractType = null;
  }

  return {
    chartIdentity: {
      chartId: chart.id,
      symbol: chart.symbol,
      pair: effectivePair,
      marketType,
      exchange,
      provider,
      timeframe: chart.tf,
      chartType: chart.type,
      seriesType: effectiveSeriesType,
      contractType: effectiveContractType,
      compareSymbol: chart.compareSym ?? null,
    },
    normalizedSymbol,
    normalizedPair: effectivePair,
    hasExplicitProviderId,
    explicitProviderId,
    identityError: identityErrors.length > 0 ? identityErrors.join(' ') : null,
  };
}

function resolveActiveSeriesProvenance(params: {
  bars: Bar[];
  activeIdentity: CanonicalActiveChartIdentity;
  provenanceCheck: TrustedSeriesProvenanceCheck;
}): SeriesProvenanceEvidence {
  const { bars, activeIdentity, provenanceCheck } = params;
  const { chartIdentity, normalizedSymbol, normalizedPair, identityError } = activeIdentity;
  if (!bars.length) {
    return {
      providerId: null,
      sourceTier: 'unregistered',
      lineageKind: 'unknown',
      pair: null,
      seriesType: null,
      contractType: null,
      verificationStatus: 'unverified',
      verified: false,
      sourceLayers: [],
      hasMixedSourceLayers: false,
      parentSeriesDigest: null,
      baseTimeframe: null,
      targetTimeframe: null,
      volumeVerificationMethod: null,
      reason: 'No bars loaded on active chart.',
    };
  }

  if (!provenanceCheck.registered || !provenanceCheck.valid || !provenanceCheck.record) {
    return {
      providerId: null,
      sourceTier: 'unregistered',
      lineageKind: 'unknown',
      pair: null,
      seriesType: null,
      contractType: null,
      verificationStatus: 'unverified',
      verified: false,
      sourceLayers: [],
      hasMixedSourceLayers: false,
      parentSeriesDigest: null,
      baseTimeframe: null,
      targetTimeframe: null,
      volumeVerificationMethod: null,
      reason: provenanceCheck.reason || 'Series provenance is not registered.',
    };
  }

  const rec = provenanceCheck.record;
  const normEx = normalizeIdentityToken(chartIdentity.exchange);
  const normProv = normalizeIdentityToken(chartIdentity.provider);
  const recSym = normalizeProvenanceSymbol(rec.symbol);
  const recPair = rec.pair !== null ? normalizeProvenanceSymbol(rec.pair) : null;
  const recEx = normalizeIdentityToken(rec.exchange);
  const recProv = normalizeIdentityToken(rec.providerLabel);

  let mismatchReason: string | null = identityError;
  if (mismatchReason !== null) {
    // Active chart identity itself failed validation (e.g. missing pair or contractType on continuous).
  } else if (!normalizedSymbol || !recSym || recSym !== normalizedSymbol) {
    mismatchReason = `Registered series symbol "${rec.symbol}" does not match active chart symbol "${chartIdentity.symbol}".`;
  } else if (rec.marketType !== chartIdentity.marketType) {
    mismatchReason = `Registered series marketType "${rec.marketType}" does not match active "${chartIdentity.marketType}".`;
  } else if (activeIdentity.hasExplicitProviderId && !activeIdentity.explicitProviderId) {
    mismatchReason = 'Active chart explicit providerId is empty or invalid.';
  } else if (
    activeIdentity.hasExplicitProviderId &&
    rec.providerId !== activeIdentity.explicitProviderId
  ) {
    mismatchReason = `Registered series providerId "${rec.providerId}" does not match active chart providerId "${activeIdentity.explicitProviderId}".`;
  } else if (normEx !== recEx || normProv !== recProv) {
    mismatchReason = `Registered series exchange/provider "${rec.exchange} / ${rec.providerLabel}" does not match active "${chartIdentity.exchange} / ${chartIdentity.provider}".`;
  } else if (rec.timeframe !== chartIdentity.timeframe) {
    mismatchReason = `Registered series timeframe "${rec.timeframe}" does not match active timeframe "${chartIdentity.timeframe}".`;
  } else if (rec.seriesType !== chartIdentity.seriesType) {
    mismatchReason = `Registered seriesType "${rec.seriesType}" does not match active seriesType "${chartIdentity.seriesType}".`;
  } else if (chartIdentity.seriesType === 'continuous') {
    if (!recPair || !normalizedPair || recPair !== normalizedPair) {
      mismatchReason = `Registered continuous pair "${rec.pair ?? 'missing'}" does not match active chart pair "${chartIdentity.pair ?? 'missing'}".`;
    } else if (
      !rec.contractType ||
      !VALID_CONTRACT_TYPE_SET.has(rec.contractType) ||
      !chartIdentity.contractType ||
      rec.contractType !== chartIdentity.contractType
    ) {
      mismatchReason = `Registered contractType "${rec.contractType ?? 'none'}" does not match active contractType "${chartIdentity.contractType ?? 'none'}".`;
    }
  } else {
    // Ordinary kline series must have null registered pair and null contractType.
    if (rec.pair !== null) {
      mismatchReason = `Registered series carries continuous pair "${rec.pair}" incompatible with active kline series.`;
    } else if (rec.contractType !== null) {
      mismatchReason = `Registered series carries contractType "${rec.contractType}" incompatible with active kline series.`;
    }
  }

  const verified =
    rec.verificationStatus === 'verified' && !rec.hasImportedOrSynthetic && mismatchReason === null;

  return {
    providerId: rec.providerId,
    sourceTier: rec.sourceTier,
    lineageKind: rec.lineageKind,
    pair: rec.pair,
    seriesType: rec.seriesType,
    contractType: rec.contractType,
    verificationStatus: verified ? 'verified' : 'unverified',
    verified,
    sourceLayers: [...rec.sourceLayers],
    hasMixedSourceLayers: rec.hasMixedSourceLayers,
    parentSeriesDigest: rec.parentSeriesDigest,
    baseTimeframe: rec.resamplingRelation?.baseTimeframe ?? null,
    targetTimeframe: rec.resamplingRelation?.targetTimeframe ?? null,
    volumeVerificationMethod: verified ? (rec.verifiedVolumeSemantics?.method ?? null) : null,
    reason: verified ? null : (mismatchReason ?? rec.unverifiedReason),
  };
}

/**
 * Conservative volume unit & provenance resolver (Batch 4.5A.3).
 *
 * Verified volume requires:
 *   - Trusted internal series provenance registered by an actual market-data adapter.
 *   - Exact matching provider, exchange, marketType, symbol, and timeframe.
 *   - Zero imported, synthetic, or conflicting metadata/bars.
 *   - Provider-established `verifiedVolumeSemantics` (Binance Spot/USD-M/COIN-M).
 *
 * Neither arbitrary `AdapterMeta.volumeUnit` strings nor bar-level `volumeClass`
 * values (`ACTUAL_EXCHANGE_BASE` / `ACTUAL_EXCHANGE_CONTRACT`) can independently
 * confer verified volume status.
 */
function resolveVolumeSemantics(params: {
  marketType: MarketType;
  meta: AdapterMeta;
  bars: Bar[];
  provenanceEvidence: SeriesProvenanceEvidence;
  provenanceCheck: TrustedSeriesProvenanceCheck;
}): VolumeSemanticsResolution {
  const { marketType, meta, bars, provenanceEvidence, provenanceCheck } = params;
  if (bars.length === 0) {
    return {
      unit: 'unavailable',
      provenance: 'Unavailable (no bars loaded)',
      source: 'unavailable',
      verified: false,
    };
  }

  const providerNorm = normalizeIdentityToken(meta.provider);
  const exchangeNorm = normalizeIdentityToken(meta.exchange);
  const statusNorm = normalizeIdentityToken(meta.status);
  const combinedContext = `${providerNorm} ${exchangeNorm} ${statusNorm}`;

  const explicitVolClasses = bars
    .map((b) => b.volumeClass)
    .filter((vc): vc is NonNullable<Bar['volumeClass']> => typeof vc === 'string' && vc.length > 0);
  const allBarsHaveVolClass = explicitVolClasses.length === bars.length;
  const distinctVolClasses = new Set(explicitVolClasses);

  // Synthetic / demo data must never be labelled as verified exchange volume.
  const hasAnySyntheticBar = bars.some(
    (b) =>
      b.marketType === 'synthetic' ||
      b.volumeClass === 'SYNTHETIC_DEMO' ||
      b.deltaProvenance === 'SYNTHETIC' ||
      b.sourceLayer === 'synthetic'
  );
  if (
    marketType === 'synthetic' ||
    meta.marketType === 'synthetic' ||
    provenanceCheck.record?.sourceTier === 'synthetic_demo' ||
    SYNTHETIC_STATUS_RE.test(combinedContext) ||
    hasAnySyntheticBar
  ) {
    return {
      unit: 'synthetic_demo_units',
      provenance: 'Synthetic/demo units (non-real generated data)',
      source: 'synthetic_demo',
      verified: false,
    };
  }

  // Imported CSV/JSON files remain unverified.
  const hasAnyImportedBar = bars.some(
    (b) =>
      b.marketType === 'csv' ||
      b.volumeClass === 'IMPORTED_FILE' ||
      b.deltaProvenance === 'IMPORTED_TAKER_BASE' ||
      b.sourceLayer === 'csv'
  );
  if (
    marketType === 'csv' ||
    meta.marketType === 'csv' ||
    provenanceCheck.record?.sourceTier === 'imported_csv' ||
    exchangeNorm === 'user-file' ||
    IMPORTED_SOURCE_RE.test(providerNorm) ||
    hasAnyImportedBar
  ) {
    return {
      unit: 'imported_units_unverified',
      provenance: 'Imported volume with unverified units',
      source: 'imported_file',
      verified: false,
    };
  }

  // Explicitly unavailable volume class across all bars.
  if (allBarsHaveVolClass && distinctVolClasses.size === 1 && distinctVolClasses.has('UNAVAILABLE')) {
    return {
      unit: 'unavailable',
      provenance: 'Unavailable',
      source: 'unavailable',
      verified: false,
    };
  }

  // Forex / reference-rate / tick-volume feeds are not centralized exchange traded volume.
  if (
    marketType === 'forex' ||
    /\breference[\s_-]*rate\b|\btick[\s_-]*(vol|volume)\b/i.test(combinedContext)
  ) {
    return {
      unit: 'tick_or_reference_volume',
      provenance: 'Tick/reference volume (not verified exchange traded volume)',
      source: 'unverified_provider_fallback',
      verified: false,
    };
  }

  // Reject contradictory marketType between adapter metadata, bar metadata, and active chart.
  const hasConflictingMetaMarketType = Boolean(meta.marketType && meta.marketType !== marketType);
  const hasConflictingBarMarketType = bars.some((b) => b.marketType && b.marketType !== marketType);
  if (hasConflictingMetaMarketType || hasConflictingBarMarketType) {
    return {
      unit: 'provider_reported_units_unverified',
      provenance: 'Provider-reported units, not independently verified (conflicting marketType metadata)',
      source: 'unverified_provider_fallback',
      verified: false,
    };
  }

  // Inspect optional descriptive meta.volumeUnit for unavailable / synthetic / imported / conflict cues.
  const rawMetaUnit = meta.volumeUnit?.trim();
  const lowMetaUnit = rawMetaUnit ? rawMetaUnit.toLowerCase() : '';
  if (rawMetaUnit) {
    if (/^(none|unknown|n\/a|unavailable|not available)$/i.test(lowMetaUnit)) {
      return {
        unit: 'unavailable',
        provenance: 'Unavailable',
        source: 'unavailable',
        verified: false,
      };
    }
    if (/^synthetic|^demo/i.test(lowMetaUnit)) {
      return {
        unit: 'synthetic_demo_units',
        provenance: 'Synthetic/demo units (non-real generated data)',
        source: 'synthetic_demo',
        verified: false,
      };
    }
    if (/^imported/i.test(lowMetaUnit)) {
      return {
        unit: 'imported_units_unverified',
        provenance: 'Imported volume with unverified units',
        source: 'imported_file',
        verified: false,
      };
    }
    if (/\btick\b|\breference\b/i.test(lowMetaUnit)) {
      return {
        unit: 'tick_or_reference_volume',
        provenance: 'Tick/reference volume (not verified exchange traded volume)',
        source: 'adapter_metadata',
        verified: false,
      };
    }
  }

  // Mixed bar volume classes cannot be verified.
  if (allBarsHaveVolClass && distinctVolClasses.size > 1) {
    return {
      unit: 'mixed_unverified_units',
      provenance: 'Provider-reported units, not independently verified (mixed bar volume classes)',
      source: 'bar_metadata',
      verified: false,
    };
  }

  // Verified semantics ONLY when backed by valid trusted internal series provenance.
  const rec = provenanceCheck.record;
  const trustedVol = provenanceEvidence.verified && rec ? rec.verifiedVolumeSemantics : null;
  if (trustedVol && rec) {
    const spotSpec = BINANCE_PROVIDER_SPECS.spot;
    const usdmSpec = BINANCE_PROVIDER_SPECS.usdm;
    const coinmSpec = BINANCE_PROVIDER_SPECS.coinm;
    const isExactBinanceMatch =
      (rec.providerId === spotSpec.providerId &&
        marketType === 'spot' &&
        exchangeNorm === normalizeIdentityToken(spotSpec.exchange) &&
        providerNorm === normalizeIdentityToken(spotSpec.providerLabel)) ||
      (rec.providerId === usdmSpec.providerId &&
        marketType === 'usdm' &&
        exchangeNorm === normalizeIdentityToken(usdmSpec.exchange) &&
        providerNorm === normalizeIdentityToken(usdmSpec.providerLabel)) ||
      (rec.providerId === coinmSpec.providerId &&
        marketType === 'coinm' &&
        exchangeNorm === normalizeIdentityToken(coinmSpec.exchange) &&
        providerNorm === normalizeIdentityToken(coinmSpec.providerLabel));

    if (isExactBinanceMatch) {
      // Reject contradictory descriptive meta.volumeUnit strings even on a registered Binance series.
      const metaClaimsBase = /^base[\s_-]*(asset)?\b/i.test(lowMetaUnit);
      const metaClaimsQuote = /^quote[\s_-]*(asset)?\b/i.test(lowMetaUnit);
      const metaClaimsContract = /^contract/i.test(lowMetaUnit);
      const unitConflicts =
        metaClaimsQuote ||
        (trustedVol.unit === 'base_asset' && metaClaimsContract) ||
        (trustedVol.unit === 'contracts' && metaClaimsBase);
      if (unitConflicts) {
        return {
          unit: 'provider_reported_units_unverified',
          provenance: 'Provider-reported units, not independently verified (conflicting adapter volumeUnit)',
          source: 'unverified_provider_fallback',
          verified: false,
        };
      }

      // Reject contradictory bar volumeClass strings.
      const expectedBarClass =
        trustedVol.unit === 'contracts' ? 'ACTUAL_EXCHANGE_CONTRACT' : 'ACTUAL_EXCHANGE_BASE';
      if (allBarsHaveVolClass && explicitVolClasses[0] !== expectedBarClass) {
        return {
          unit: 'provider_reported_units_unverified',
          provenance: 'Provider-reported units, not independently verified (conflicting bar volumeClass)',
          source: 'unverified_provider_fallback',
          verified: false,
        };
      }

      return {
        unit: trustedVol.unit,
        provenance:
          trustedVol.method === 'binance_coinm_spec'
            ? 'Verified contract volume (Binance COIN-M kline specification)'
            : trustedVol.method === 'binance_usdm_spec'
              ? 'Verified base-asset volume (Binance USD-M kline specification)'
              : 'Verified base-asset volume (Binance Spot kline specification)',
        source: 'verified_provider_mapping',
        verified: true,
      };
    }
  }

  // Unverified descriptive fallback — preserve reported unit label when supplied,
  // but never treat arbitrary meta.volumeUnit or bar volumeClass as verified.
  if (rawMetaUnit && !/\bunverified\b|\bprovider_reported\b/i.test(lowMetaUnit)) {
    const reasonSuffix = provenanceEvidence.reason ? ` (${provenanceEvidence.reason})` : '';
    return {
      unit: rawMetaUnit,
      provenance: `Provider-reported units, not independently verified${reasonSuffix}`,
      source: 'adapter_metadata',
      verified: false,
    };
  }
  if (allBarsHaveVolClass) {
    const reasonSuffix = provenanceEvidence.reason ? ` (${provenanceEvidence.reason})` : '';
    return {
      unit: 'provider_reported_units_unverified',
      provenance: `Provider-reported units, not independently verified${reasonSuffix}`,
      source: 'bar_metadata',
      verified: false,
    };
  }
  const reasonSuffix = provenanceEvidence.reason ? ` (${provenanceEvidence.reason})` : '';
  return {
    unit: 'provider_reported_units_unverified',
    provenance: `Provider-reported units, not independently verified${reasonSuffix}`,
    source: 'unverified_provider_fallback',
    verified: false,
  };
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
    barIndex: isFromCompletedBar && evalIdx >= 0 && evalIdx < bars.length ? evalIdx : null,
    barTimestamp: isFromCompletedBar ? barTimestamp : null,
    isFromCompletedBar,
    value: null,
    priorValue: null,
    formingBarValue: null,
    outputs: {},
  };

  if (bars.length === 0 || (evalIdx < 0 && formingIdx === null)) {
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

  // Strict completed-bar isolation: when only forming candle(s) exist (`evalIdx < 0`),
  // never populate finalized `value`, `priorValue`, or `outputs` from the forming candle.
  const finishFormingOnly = (formingVal: number | null, detail?: string): IndicatorEvidenceEntry => ({
    ...baseEntry,
    status: 'insufficient_data',
    barIndex: null,
    barTimestamp: null,
    isFromCompletedBar: false,
    value: null,
    priorValue: null,
    formingBarValue: formingVal,
    outputs: {},
    reason:
      detail ??
      (formingVal !== null
        ? 'No completed candle available yet; formingBarValue reflects the unclosed forming bar only and is not finalized.'
        : 'No completed candle available yet and insufficient forming-bar data to compute a reading.'),
  });

  if (evalIdx < 0) {
    if (formingIdx === null) {
      return { ...baseEntry, status: 'insufficient_data', reason: 'No completed candle available.' };
    }
    switch (ind.id) {
      case 'ema':
        return finishFormingOnly(extractPairValues(calcEMA(closes, p), -1, formingIdx).formingValue);
      case 'sma':
        return finishFormingOnly(extractPairValues(calcSMA(closes, p), -1, formingIdx).formingValue);
      case 'wma':
        return finishFormingOnly(extractPairValues(calcWMA(closes, p), -1, formingIdx).formingValue);
      case 'hma':
        return finishFormingOnly(extractPairValues(calcHMA(closes, p), -1, formingIdx).formingValue);
      case 'kama':
        return finishFormingOnly(
          extractPairValues(
            calcKAMA(closes, p, numParam(ind, 'fast', 2), numParam(ind, 'slow', 30)),
            -1,
            formingIdx
          ).formingValue
        );
      case 'rsi':
        return finishFormingOnly(extractPairValues(calcRSI(closes, p), -1, formingIdx).formingValue);
      case 'atr':
        return finishFormingOnly(extractPairValues(calcATR(bars, p), -1, formingIdx).formingValue);
      case 'cci':
        return finishFormingOnly(extractPairValues(calcCCI(bars, p), -1, formingIdx).formingValue);
      case 'stoch':
        return finishFormingOnly(extractPairValues(calcStoch(bars, p), -1, formingIdx).formingValue);
      case 'mfi':
        return finishFormingOnly(extractPairValues(calcMFI(bars, p), -1, formingIdx).formingValue);
      case 'obv':
        return finishFormingOnly(extractPairValues(calcOBV(bars), -1, formingIdx).formingValue);
      case 'vwap':
        return finishFormingOnly(extractPairValues(calcSessionVWAP(bars).vwap, -1, formingIdx).formingValue);
      case 'bb':
        return finishFormingOnly(
          extractPairValues(calcBB(closes, p, numParam(ind, 'mult', 2)).mid, -1, formingIdx).formingValue
        );
      case 'dc':
        return finishFormingOnly(extractPairValues(calcDonchian(bars, p).mid, -1, formingIdx).formingValue);
      case 'macd':
        return finishFormingOnly(
          extractPairValues(
            calcMACD(closes, numParam(ind, 'fast', 12), numParam(ind, 'slow', 26), numParam(ind, 'signal', 9)).macd,
            -1,
            formingIdx
          ).formingValue
        );
      case 'adx':
        return finishFormingOnly(extractPairValues(calcADX(bars, p).adx, -1, formingIdx).formingValue);
      case 'supertrend':
        return finishFormingOnly(
          extractPairValues(calcSupertrend(bars, p, numParam(ind, 'mult', 3)).st, -1, formingIdx).formingValue
        );
      case 'ichimoku':
        return finishFormingOnly(
          extractPairValues(
            calcIchimoku(bars, numParam(ind, 'conv', 9), numParam(ind, 'base', 26), numParam(ind, 'spanB', 52)).conv,
            -1,
            formingIdx
          ).formingValue
        );
      case 'pivots':
        return finishFormingOnly(null, 'No completed candles available for block pivots.');
      case 'cvd':
        return {
          ...baseEntry,
          status: 'unavailable',
          reason: cvdEval.reason || 'CVD unavailable (no completed candles).',
        };
      case 'bardelta': {
        const fb = bars[formingIdx];
        const fVerified =
          fb.hasVerifiedTakerDelta === true &&
          fb.deltaProvenance !== 'SYNTHETIC' &&
          fb.deltaProvenance !== 'ESTIMATED' &&
          fb.deltaProvenance !== 'UNAVAILABLE' &&
          Number.isFinite(fb.delta);
        return fVerified
          ? finishFormingOnly(fb.delta)
          : {
              ...baseEntry,
              status: 'unavailable',
              reason: `No completed candle available and forming bar delta is not verified (${fb.deltaProvenance || 'UNAVAILABLE'}).`,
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

interface HtfVerificationResult {
  evidence: HigherTimeframeConfluenceEvidence;
  verifiedCompletedBars: Bar[] | undefined;
}

function medianPositiveIntervalMs(bars: Bar[]): number | null {
  const diffs: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    const d = bars[i].t - bars[i - 1].t;
    if (d > 0 && Number.isFinite(d)) diffs.push(d);
  }
  if (!diffs.length) return null;
  diffs.sort((a, b) => a - b);
  const mid = Math.floor(diffs.length / 2);
  return diffs.length % 2 === 1 ? diffs[mid] : (diffs[mid - 1] + diffs[mid]) / 2;
}

function verifyHigherTimeframeInput(params: {
  higherTfData?: HigherTimeframeEvidenceInput | null;
  legacyBars?: Bar[];
  legacyLabel?: Timeframe | null;
  activeIdentity: CanonicalActiveChartIdentity;
}): HtfVerificationResult {
  const reject = (reason: string): HtfVerificationResult => ({
    evidence: {
      verified: false,
      status: null,
      timeframe: null,
      reason,
    },
    verifiedCompletedBars: undefined,
  });

  const { higherTfData, legacyBars, legacyLabel, activeIdentity } = params;
  const activeSymbol = activeIdentity.chartIdentity.symbol;
  const activeMarketType = activeIdentity.chartIdentity.marketType;
  const activeExchange = activeIdentity.chartIdentity.exchange;
  const activeProvider = activeIdentity.chartIdentity.provider;
  const activeTimeframe = activeIdentity.chartIdentity.timeframe;
  const activeSeriesType = activeIdentity.chartIdentity.seriesType;
  const activeContractType = activeIdentity.chartIdentity.contractType;
  const activePair = activeIdentity.normalizedPair;

  if (!higherTfData) {
    if (legacyBars && legacyBars.length > 0) {
      return reject(
        `Higher-timeframe bars (${legacyLabel ?? 'unlabelled'}) lacked structured instrument, market type, exchange, provider, and provenance metadata for verification.`
      );
    }
    return reject('Higher-timeframe bar series was not supplied for this snapshot.');
  }

  if (activeIdentity.identityError !== null) {
    return reject(activeIdentity.identityError);
  }

  if (!Array.isArray(higherTfData.bars) || higherTfData.bars.length === 0) {
    return reject('Higher-timeframe bar series is empty.');
  }

  const htfSym = normalizeProvenanceSymbol(higherTfData.symbol);
  const actSym = activeIdentity.normalizedSymbol;
  if (!htfSym || !actSym || htfSym !== actSym) {
    return reject(
      `Higher-timeframe symbol "${higherTfData.symbol || 'missing'}" does not match active chart symbol "${activeSymbol}".`
    );
  }

  if (higherTfData.marketType !== activeMarketType) {
    return reject(
      `Higher-timeframe market type "${higherTfData.marketType}" is incompatible with active market type "${activeMarketType}".`
    );
  }

  if (activeMarketType === 'synthetic') {
    return reject('Synthetic demo market data cannot establish verified higher-timeframe confluence.');
  }

  if (activeMarketType === 'csv') {
    return reject('Imported CSV/file market data cannot establish verified exchange higher-timeframe confluence.');
  }

  const htfExchange = normalizeIdentityToken(higherTfData.exchange);
  const actExchange = normalizeIdentityToken(activeExchange);
  const htfProvider = normalizeIdentityToken(higherTfData.provider);
  const actProvider = normalizeIdentityToken(activeProvider);

  if (UNKNOWN_IDENTITY_RE.test(htfExchange) || UNKNOWN_IDENTITY_RE.test(htfProvider)) {
    return reject('Higher-timeframe exchange/provider identity is missing or unknown.');
  }
  if (UNKNOWN_IDENTITY_RE.test(actExchange) || UNKNOWN_IDENTITY_RE.test(actProvider)) {
    return reject('Active chart exchange/provider identity is missing or unknown.');
  }
  if (
    htfExchange === 'user-file' ||
    IMPORTED_SOURCE_RE.test(htfProvider) ||
    IMPORTED_SOURCE_RE.test(actProvider)
  ) {
    return reject('Imported CSV/local-file data cannot qualify as verified exchange higher-timeframe provenance.');
  }
  if (htfExchange !== actExchange || htfProvider !== actProvider) {
    return reject(
      `Higher-timeframe exchange/provider "${higherTfData.exchange} / ${higherTfData.provider}" does not match active "${activeExchange} / ${activeProvider}".`
    );
  }

  if (!VALID_TIMEFRAME_SET.has(activeTimeframe) || !VALID_TIMEFRAME_SET.has(higherTfData.timeframe)) {
    return reject(`Invalid timeframe value (active="${activeTimeframe}", HTF="${higherTfData.timeframe}").`);
  }

  const activeMs = TF_MS[activeTimeframe];
  const htfMs = TF_MS[higherTfData.timeframe];
  if (!(htfMs > activeMs)) {
    return reject(
      `Supplied timeframe "${higherTfData.timeframe}" is not strictly higher than active timeframe "${activeTimeframe}".`
    );
  }

  // Provenance verification (never rely on a caller boolean alone).
  const meta = higherTfData.meta;
  const sourceText = normalizeIdentityToken(higherTfData.source);
  if (sourceText && (UNVERIFIED_PROVENANCE_RE.test(sourceText) || IMPORTED_SOURCE_RE.test(sourceText))) {
    return reject(`Higher-timeframe source "${higherTfData.source}" is imported, unverified, or synthetic.`);
  }

  if (meta) {
    if (meta.marketType && meta.marketType !== higherTfData.marketType) {
      return reject(
        `Higher-timeframe adapter metadata marketType "${meta.marketType}" conflicts with "${higherTfData.marketType}".`
      );
    }
    if (meta.exchange && normalizeIdentityToken(meta.exchange) !== htfExchange) {
      return reject(
        `Higher-timeframe adapter metadata exchange "${meta.exchange}" conflicts with "${higherTfData.exchange}".`
      );
    }
    if (meta.provider && normalizeIdentityToken(meta.provider) !== htfProvider) {
      return reject(
        `Higher-timeframe adapter metadata provider "${meta.provider}" conflicts with "${higherTfData.provider}".`
      );
    }
    if (
      (meta.exchange && normalizeIdentityToken(meta.exchange) === 'user-file') ||
      (meta.provider && IMPORTED_SOURCE_RE.test(normalizeIdentityToken(meta.provider))) ||
      (meta.volumeUnit && IMPORTED_SOURCE_RE.test(normalizeIdentityToken(meta.volumeUnit)))
    ) {
      return reject('Higher-timeframe adapter metadata identifies imported CSV/local-file data.');
    }
    if (meta.layersLoaded?.some((l) => IMPORTED_SOURCE_RE.test(l) || UNVERIFIED_PROVENANCE_RE.test(l))) {
      return reject('Higher-timeframe adapter layersLoaded includes imported, synthetic, or unverified sources.');
    }
    const metaStatus = normalizeIdentityToken(meta.status);
    if (metaStatus && (UNVERIFIED_PROVENANCE_RE.test(metaStatus) || IMPORTED_SOURCE_RE.test(metaStatus))) {
      return reject(`Higher-timeframe adapter status "${meta.status}" is not a verified feed state.`);
    }
    if (meta.resolution) {
      const resTrimmed = meta.resolution.trim();
      if (VALID_TIMEFRAME_SET.has(resTrimmed) && resTrimmed !== higherTfData.timeframe) {
        return reject(
          `Higher-timeframe adapter resolution "${resTrimmed}" conflicts with declared timeframe "${higherTfData.timeframe}".`
        );
      }
    }
  }

  // Reject any synthetic or imported classification anywhere in the supplied HTF array
  // before checking adapter metadata (trusted metadata must never override imported/synthetic bars).
  for (let i = 0; i < higherTfData.bars.length; i++) {
    const b = higherTfData.bars[i];
    if (
      b.sourceLayer === 'csv' ||
      b.volumeClass === 'IMPORTED_FILE' ||
      b.deltaProvenance === 'IMPORTED_TAKER_BASE' ||
      b.marketType === 'csv'
    ) {
      return reject(
        `Higher-timeframe bar #${i} is classified as imported/CSV data and cannot qualify as verified exchange HTF provenance.`
      );
    }
    if (
      b.volumeClass === 'SYNTHETIC_DEMO' ||
      b.deltaProvenance === 'SYNTHETIC' ||
      b.sourceLayer === 'synthetic' ||
      b.marketType === 'synthetic'
    ) {
      return reject(`Higher-timeframe bar #${i} is synthetic demo data.`);
    }
  }

  // Separate trailing incomplete HTF bars strictly from completed HTF bars.
  let htfClosedEnd = higherTfData.bars.length;
  while (htfClosedEnd > 0 && isBarForming(higherTfData.bars[htfClosedEnd - 1])) {
    htfClosedEnd--;
  }
  const completedHtfBars = higherTfData.bars.slice(0, htfClosedEnd);
  if (completedHtfBars.some((b) => isBarForming(b))) {
    return reject('Higher-timeframe series contains incomplete bars inside its historical sequence.');
  }

  if (completedHtfBars.length < COMPLETED_HTF_MIN_BARS) {
    return reject(
      `Insufficient completed higher-timeframe bars (${completedHtfBars.length} < ${COMPLETED_HTF_MIN_BARS} required after excluding incomplete bars).`
    );
  }

  // Validate timestamps, chronological ordering, OHLCV sanity, and bar marketType.
  for (let i = 0; i < completedHtfBars.length; i++) {
    const b = completedHtfBars[i];
    if (
      !Number.isFinite(b.t) ||
      b.t <= 0 ||
      !Number.isFinite(b.o) ||
      !Number.isFinite(b.h) ||
      !Number.isFinite(b.l) ||
      !Number.isFinite(b.c) ||
      b.h < b.l ||
      !Number.isFinite(b.v) ||
      b.v < 0
    ) {
      return reject(`Higher-timeframe bar #${i} has invalid OHLCV or timestamp values.`);
    }
    if (i > 0 && b.t <= completedHtfBars[i - 1].t) {
      return reject('Higher-timeframe timestamps are not strictly ascending (out-of-order or duplicate).');
    }
    if (b.marketType && b.marketType !== activeMarketType) {
      return reject(
        `Higher-timeframe bar #${i} marketType "${b.marketType}" conflicts with active "${activeMarketType}".`
      );
    }
  }

  // Strict internal registry verification (Batch 4.5A.3 + 4.5A.6):
  // Neither caller-supplied `resamplingOrigin` nor `meta` labels alone can establish trust.
  // Series type, contract pair, and contract type must match from the trusted internal record.
  const htfProvCheck = resolveTrustedSeriesProvenance(higherTfData.bars);
  if (!htfProvCheck.registered || !htfProvCheck.valid || !htfProvCheck.record) {
    return reject(
      htfProvCheck.reason ||
        'Higher-timeframe series has no valid registered provenance from a trusted internal market-data adapter.'
    );
  }
  const htfRec = htfProvCheck.record;
  if (htfRec.hasImportedOrSynthetic) {
    return reject('Higher-timeframe registered lineage includes imported or synthetic data.');
  }
  if (htfRec.verificationStatus !== 'verified') {
    return reject(
      htfRec.unverifiedReason ||
        'Higher-timeframe registered lineage is unverified and cannot establish confluence.'
    );
  }
  if (normalizeProvenanceSymbol(htfRec.symbol) !== actSym) {
    return reject(
      `Higher-timeframe registered symbol "${htfRec.symbol}" does not match active symbol "${activeSymbol}".`
    );
  }
  if (htfRec.marketType !== activeMarketType) {
    return reject(
      `Higher-timeframe registered marketType "${htfRec.marketType}" does not match active "${activeMarketType}".`
    );
  }
  if (activeIdentity.hasExplicitProviderId) {
    if (!activeIdentity.explicitProviderId) {
      return reject('Active chart explicit providerId is empty or invalid.');
    }
    if (htfRec.providerId !== activeIdentity.explicitProviderId) {
      return reject(
        `Higher-timeframe registered providerId "${htfRec.providerId}" does not match active chart providerId "${activeIdentity.explicitProviderId}".`
      );
    }
  }
  if (
    normalizeIdentityToken(htfRec.exchange) !== actExchange ||
    normalizeIdentityToken(htfRec.providerLabel) !== actProvider
  ) {
    return reject(
      `Higher-timeframe registered exchange/provider "${htfRec.exchange} / ${htfRec.providerLabel}" does not match active "${activeExchange} / ${activeProvider}".`
    );
  }
  if (htfRec.timeframe !== higherTfData.timeframe) {
    return reject(
      `Higher-timeframe registered timeframe "${htfRec.timeframe}" does not match declared timeframe "${higherTfData.timeframe}".`
    );
  }

  if (htfRec.seriesType !== 'kline' && htfRec.seriesType !== 'continuous') {
    return reject('Higher-timeframe registered seriesType is missing or invalid.');
  }
  if (htfRec.seriesType !== activeSeriesType) {
    return reject(
      `Higher-timeframe registered seriesType "${htfRec.seriesType}" does not match active seriesType "${activeSeriesType}".`
    );
  }

  const htfRecPair = htfRec.pair !== null ? normalizeProvenanceSymbol(htfRec.pair) : null;
  if (activeSeriesType === 'continuous') {
    if (!htfRecPair || !activePair || htfRecPair !== activePair) {
      return reject(
        `Higher-timeframe registered continuous pair "${htfRec.pair ?? 'missing'}" does not match active pair "${activeIdentity.chartIdentity.pair ?? 'missing'}".`
      );
    }
    if (
      !htfRec.contractType ||
      !VALID_CONTRACT_TYPE_SET.has(htfRec.contractType) ||
      !activeContractType ||
      htfRec.contractType !== activeContractType
    ) {
      return reject(
        `Higher-timeframe registered contractType "${htfRec.contractType ?? 'none'}" does not match active contractType "${activeContractType ?? 'none'}".`
      );
    }
    for (let i = 0; i < completedHtfBars.length; i++) {
      const b = completedHtfBars[i];
      if (b.seriesType !== 'continuous' || b.contractType !== activeContractType) {
        return reject(
          `Higher-timeframe bar #${i} series/contract identity conflicts with active continuous "${activeContractType}".`
        );
      }
    }
  } else {
    if (htfRec.pair !== null) {
      return reject(
        `Higher-timeframe registered series carries continuous pair "${htfRec.pair}" incompatible with active kline series.`
      );
    }
    if (htfRec.contractType !== null) {
      return reject(
        `Higher-timeframe registered series carries contractType "${htfRec.contractType}" incompatible with active kline series.`
      );
    }
    for (let i = 0; i < completedHtfBars.length; i++) {
      const b = completedHtfBars[i];
      if ((b.seriesType !== undefined && b.seriesType !== 'kline') || b.contractType !== undefined) {
        return reject(
          `Higher-timeframe bar #${i} carries continuous contract identity incompatible with active kline series.`
        );
      }
    }
  }

  const hasResampledBars =
    completedHtfBars.some((b) => b.sourceLayer === 'resampled' || b.isResampled === true) ||
    Boolean(meta?.layersLoaded?.some((l) => /\bresampled\b/i.test(l)));

  if (hasResampledBars || htfRec.lineageKind === 'derived') {
    const rel = htfRec.resamplingRelation;
    if (
      htfRec.lineageKind !== 'derived' ||
      !rel ||
      !htfRec.parentSeriesDigest ||
      rel.parentSeriesDigest !== htfRec.parentSeriesDigest ||
      !VALID_TIMEFRAME_SET.has(rel.baseTimeframe) ||
      !(TF_MS[rel.baseTimeframe] < htfMs) ||
      rel.targetTimeframe !== higherTfData.timeframe
    ) {
      return reject(
        'Resampled higher-timeframe bars lack a valid internal base-series lineage chain (caller resamplingOrigin is not trusted).'
      );
    }
    const allResampledOrDirect = completedHtfBars.every(
      (b) =>
        b.sourceLayer === 'resampled' ||
        (b.sourceLayer !== undefined && DIRECT_VERIFIED_BAR_SOURCE_LAYERS.has(b.sourceLayer))
    );
    if (!allResampledOrDirect) {
      return reject('Resampled higher-timeframe series includes bars without verified direct or resampled sourceLayer.');
    }
  } else {
    const allDirectLayers =
      htfRec.sourceLayers.length > 0 &&
      htfRec.sourceLayers.every((l) =>
        DIRECT_VERIFIED_BAR_SOURCE_LAYERS.has(l as NonNullable<Bar['sourceLayer']>)
      );
    if (!allDirectLayers) {
      return reject(
        'Higher-timeframe registered series does not originate exclusively from verified direct exchange layers (archive, rest, ws).'
      );
    }
  }

  // Ensure observed bar cadence is not faster than the declared higher timeframe.
  const medianDeltaMs = medianPositiveIntervalMs(completedHtfBars);
  if (medianDeltaMs === null || medianDeltaMs < htfMs * 0.75) {
    return reject(
      `Higher-timeframe bar interval (${medianDeltaMs ?? 'invalid'}ms) does not match declared timeframe "${higherTfData.timeframe}" (${htfMs}ms).`
    );
  }

  return {
    evidence: {
      verified: true,
      status: null,
      timeframe: higherTfData.timeframe,
      source: higherTfData.source?.trim() || meta?.provider?.trim() || htfRec.providerLabel,
      providerId: htfRec.providerId,
      sourceTier: htfRec.sourceTier,
      lineageKind: htfRec.lineageKind,
      pair: htfRec.pair,
      seriesType: htfRec.seriesType,
      contractType: htfRec.contractType,
      parentSeriesDigest: htfRec.parentSeriesDigest,
      baseTimeframe: htfRec.resamplingRelation?.baseTimeframe ?? null,
      completedBarCount: completedHtfBars.length,
      excludedIncompleteBars: higherTfData.bars.length - completedHtfBars.length,
    },
    verifiedCompletedBars: completedHtfBars,
  };
}

/**
 * Produces the canonical material representation of a snapshot, omitting only
 * volatile non-state metadata (`snapshotId`, `capturedAtMs`, `freshnessLagMs`).
 */
function buildCanonicalMaterialObject(
  snapshot: Omit<ChartEvidenceSnapshot, 'snapshotId' | 'capturedAtMs'> | ChartEvidenceSnapshot
): Record<string, unknown> {
  const { freshnessLagMs: _volatileLag, ...stableMarketData } = snapshot.marketData;
  return {
    schemaVersion: snapshot.schemaVersion,
    identity: snapshot.identity,
    marketData: stableMarketData,
    indicators: snapshot.indicators,
    drawings: snapshot.drawings,
    structure: snapshot.structure,
    orderFlow: snapshot.orderFlow,
    dataQuality: snapshot.dataQuality,
    overlays: snapshot.overlays,
  };
}

function computeEvidenceSnapshotId(
  snapshot: Omit<ChartEvidenceSnapshot, 'snapshotId' | 'capturedAtMs'>
): string {
  const canonical = canonicalizeJson(buildCanonicalMaterialObject(snapshot));
  return `ev_${sha256Hex(canonical)}_${snapshot.marketData.barCount}`;
}

/**
 * Deterministically builds a structured, verified `ChartEvidenceSnapshot` from
 * the active chart state, market-data bars, adapter metadata, and existing
 * quantitative engines. Confirmed structure, volume profile, and CVD strictly
 * exclude forming/incomplete candles.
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

  const activeIdentity = resolveEffectiveChartIdentity(chart, meta);
  const marketType = activeIdentity.chartIdentity.marketType;
  const provenanceCheck = resolveTrustedSeriesProvenance(bars);
  const provenanceEvidence = resolveActiveSeriesProvenance({
    bars,
    activeIdentity,
    provenanceCheck,
  });
  const volumeSemantics = resolveVolumeSemantics({
    marketType,
    meta,
    bars,
    provenanceEvidence,
    provenanceCheck,
  });
  const volumeUnit = volumeSemantics.unit;
  const timestampUnit = normalizeTimestampUnit(bars);
  const statusProviderLower = `${meta.status || ''} ${meta.provider || ''} ${meta.resolution || ''}`.toLowerCase();
  const isDemoSynthetic =
    marketType === 'synthetic' ||
    volumeSemantics.source === 'synthetic_demo' ||
    SYNTHETIC_STATUS_RE.test(statusProviderLower);
  const isDelayedOrEod = /\b(delayed|end[\s_-]*of[\s_-]*day|eod|reference[\s_-]*rate)\b/i.test(
    statusProviderLower
  );
  const isEod = /\b(end[\s_-]*of[\s_-]*day|eod)\b/i.test(statusProviderLower);
  const isReplay = Boolean(params.isReplayActive);

  // Explicit completed-bar series excluding all forming/incomplete candles.
  let closedEnd = bars.length;
  while (closedEnd > 0 && isBarForming(bars[closedEnd - 1])) {
    closedEnd--;
  }
  const trailingIsIncomplete = bars.length > 0 && isBarForming(bars[bars.length - 1]);
  const completedBars = bars.slice(0, closedEnd).filter((b) => !isBarForming(b));
  const closedBarCount = completedBars.length;
  const latestCompletedIdx = closedBarCount - 1;
  const priorCompletedIdx = closedBarCount - 2;
  const incompleteIdx = trailingIsIncomplete ? bars.length - 1 : null;

  const latestCompletedBar =
    latestCompletedIdx >= 0
      ? toCandleEvidence(completedBars[latestCompletedIdx], latestCompletedIdx, volumeUnit, true)
      : null;
  const priorCompletedBar =
    priorCompletedIdx >= 0
      ? toCandleEvidence(completedBars[priorCompletedIdx], priorCompletedIdx, volumeUnit, true)
      : null;
  const incompleteBar =
    incompleteIdx !== null
      ? toCandleEvidence(bars[incompleteIdx], incompleteIdx, volumeUnit, false)
      : null;

  // Always audit integrity on exact current bars so stale quantReport audits cannot hide changes.
  const integrityAudit = auditMarketDataIntegrity(bars, chart.tf, marketType, params.nowMs);
  const missingBars = integrityAudit.totalMissingBars;

  let mode: EvidenceDataMode = 'unavailable';
  if (!bars.length) mode = 'unavailable';
  else if (isReplay) mode = 'replay';
  else if (isDemoSynthetic) mode = 'synthetic';
  else if (isEod) mode = 'eod';
  else if (isDelayedOrEod) mode = 'delayed';
  else if (meta.wsConnected === true || /\blive\b/i.test(meta.status || '')) mode = 'live';
  else mode = 'historical';

  const freshnessLagMs = finiteOrNull(integrityAudit.freshnessLagMs);
  const freshnessBand = classifyFreshnessBand(freshnessLagMs, chart.tf, bars.length > 0);
  const freshnessReference: FreshnessReference = !bars.length
    ? 'unavailable'
    : trailingIsIncomplete
      ? 'forming_bar'
      : 'latest_completed_bar';

  const marketData: MarketDataEvidence = {
    barCount: bars.length,
    closedBarCount,
    hasIncompleteBar: trailingIsIncomplete,
    latestCompletedBar,
    priorCompletedBar,
    incompleteBar,
    volumeUnit,
    volumeUnitSource: volumeSemantics.source,
    volumeUnitVerified: volumeSemantics.verified,
    timestampUnit,
    seriesDigest: computeBarsSeriesDigest(bars),
    completedSeriesDigest: computeBarsSeriesDigest(completedBars),
    provenance: provenanceEvidence,
    source: meta.provider || meta.exchange || 'unknown',
    feedStatus: meta.status || 'unknown',
    freshnessLagMs,
    freshnessBand,
    freshnessReference,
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

  // Evaluate CVD strictly over completed bars using the existing provenance-gated engine.
  const cvdEval = evaluateCvdWindow(completedBars, marketType, cvdWindowSize);

  const closes = bars.map((b) => b.c);
  const indicatorEvalIdx = latestCompletedIdx >= 0 ? closedEnd - 1 : -1;
  const hasCompletedEval = indicatorEvalIdx >= 0 && !isBarForming(bars[indicatorEvalIdx]);
  const indicators = chart.indicators.map((ind) =>
    evaluateIndicatorEvidence({
      ind,
      bars,
      closes,
      evalIdx: hasCompletedEval ? indicatorEvalIdx : -1,
      isFromCompletedBar: hasCompletedEval,
      formingIdx: incompleteIdx,
      cvdEval,
    })
  );

  const overlayDrawingsVisible = params.overlays?.showDrawings !== false;
  const drawings = buildDrawingEvidence(chart, overlayDrawingsVisible, maxDrawings);

  const identity: ChartIdentityEvidence = activeIdentity.chartIdentity;

  // Strict HTF verification: never treat bare arrays or labels as verified confluence.
  const htfVerification = verifyHigherTimeframeInput({
    higherTfData: params.higherTfData,
    legacyBars: params.higherTfBars,
    legacyLabel: params.higherTfLabel,
    activeIdentity,
  });

  // Always compute confirmed structure strictly from `completedBars` (and verified
  // completed HTF bars only). Never blindly reuse `params.quantReport.structure`
  // because `QuantAnalysisReport` carries no proof that it excluded forming/incomplete bars.
  const structureReport = analyzeMarketStructure(
    completedBars,
    3,
    htfVerification.verifiedCompletedBars
  );

  const lastSwingHigh = [...structureReport.swings].reverse().find((s) => s.kind === 'HIGH') ?? null;
  const lastSwingLow = [...structureReport.swings].reverse().find((s) => s.kind === 'LOW') ?? null;
  const lastEvent =
    structureReport.events.length > 0
      ? structureReport.events[structureReport.events.length - 1]
      : null;

  const htfConfluence: HigherTimeframeConfluenceEvidence =
    htfVerification.evidence.verified && structureReport.mtfConfluence
      ? {
          ...htfVerification.evidence,
          status: structureReport.mtfConfluence,
        }
      : {
          verified: false,
          status: null,
          timeframe: null,
          reason:
            htfVerification.evidence.reason ||
            'Higher-timeframe confluence could not be computed from verified completed bars.',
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

  // Completed-bar volume profile only (never blindly reuse `quantReport.volumeProfile`).
  const vpRaw =
    completedBars.length > 0 ? calcVolumeProfile(completedBars.slice(-120), 24, 0.7) : null;

  const flowDisclosures: string[] = [];
  if (!volumeSemantics.verified) {
    flowDisclosures.push(volumeSemantics.provenance);
  }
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
    flowDisclosures.push('Trailing bar is still forming; confirmed structure, CVD, and volume profile use completed bars only.');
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
    volumeProvenance: volumeSemantics.provenance,
    volumeUnitSource: volumeSemantics.source,
    volumeUnitVerified: volumeSemantics.verified,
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
    | 'freshness'
    | 'bars'
    | 'completedBar'
    | 'formingBar'
    | 'indicators'
    | 'drawings'
    | 'overlays'
    | 'structure'
    | 'orderFlow'
    | 'dataQuality'
    | 'evidence'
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
  const prevCanonical = canonicalizeJson(buildCanonicalMaterialObject(prev));
  const nextCanonical = canonicalizeJson(buildCanonicalMaterialObject(next));
  if (prevCanonical === nextCanonical && prev.snapshotId === next.snapshotId) {
    return { sameState: true, changedDimensions: [] };
  }

  const changed: ChartEvidenceDiff['changedDimensions'] = [];
  if (
    prev.identity.symbol !== next.identity.symbol ||
    prev.identity.pair !== next.identity.pair ||
    prev.identity.compareSymbol !== next.identity.compareSymbol
  ) {
    changed.push('symbol');
  }
  if (prev.identity.timeframe !== next.identity.timeframe) changed.push('timeframe');
  if (prev.identity.marketType !== next.identity.marketType) changed.push('marketType');
  if (
    prev.identity.exchange !== next.identity.exchange ||
    prev.identity.provider !== next.identity.provider ||
    prev.identity.seriesType !== next.identity.seriesType ||
    prev.identity.contractType !== next.identity.contractType
  ) {
    changed.push('exchange');
  }
  if (prev.identity.chartType !== next.identity.chartType) changed.push('chartType');
  if (prev.marketData.mode !== next.marketData.mode) changed.push('mode');
  if (prev.marketData.isReplay !== next.marketData.isReplay) changed.push('replay');
  if (
    prev.marketData.freshnessBand !== next.marketData.freshnessBand ||
    prev.marketData.freshnessReference !== next.marketData.freshnessReference
  ) {
    changed.push('freshness');
  }

  const {
    freshnessLagMs: _pLag,
    freshnessBand: _pBand,
    freshnessReference: _pRef,
    latestCompletedBar: _pLcb,
    priorCompletedBar: _pPcb,
    incompleteBar: _pInc,
    mode: _pMode,
    isReplay: _pRep,
    ...prevBarsMeta
  } = prev.marketData;
  const {
    freshnessLagMs: _nLag,
    freshnessBand: _nBand,
    freshnessReference: _nRef,
    latestCompletedBar: _nLcb,
    priorCompletedBar: _nPcb,
    incompleteBar: _nInc,
    mode: _nMode,
    isReplay: _nRep,
    ...nextBarsMeta
  } = next.marketData;
  if (canonicalizeJson(prevBarsMeta) !== canonicalizeJson(nextBarsMeta)) {
    changed.push('bars');
  }

  if (
    canonicalizeJson(prev.marketData.latestCompletedBar) !==
      canonicalizeJson(next.marketData.latestCompletedBar) ||
    canonicalizeJson(prev.marketData.priorCompletedBar) !==
      canonicalizeJson(next.marketData.priorCompletedBar)
  ) {
    changed.push('completedBar');
  }
  if (
    canonicalizeJson(prev.marketData.incompleteBar) !==
    canonicalizeJson(next.marketData.incompleteBar)
  ) {
    changed.push('formingBar');
  }
  if (canonicalizeJson(prev.indicators) !== canonicalizeJson(next.indicators)) {
    changed.push('indicators');
  }
  if (canonicalizeJson(prev.drawings) !== canonicalizeJson(next.drawings)) {
    changed.push('drawings');
  }
  if (canonicalizeJson(prev.overlays) !== canonicalizeJson(next.overlays)) {
    changed.push('overlays');
  }
  if (canonicalizeJson(prev.structure) !== canonicalizeJson(next.structure)) {
    changed.push('structure');
  }
  if (canonicalizeJson(prev.orderFlow) !== canonicalizeJson(next.orderFlow)) {
    changed.push('orderFlow');
  }
  if (canonicalizeJson(prev.dataQuality) !== canonicalizeJson(next.dataQuality)) {
    changed.push('dataQuality');
  }

  // Guarantee a changed material state or snapshotId can never report `sameState: true`.
  if (changed.length === 0) {
    changed.push('evidence');
  }

  return {
    sameState: false,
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

// ============================================================================
// Batch 4.5B.1 — Runtime Snapshot Validation (Content Integrity Only)
// ============================================================================

const UTF8_ENCODER = new TextEncoder();

export const SNAPSHOT_VALIDATION_LIMITS = {
  maxSerializedBytes: 250_000,
  maxStringLength: 512,
  maxLongStringLength: 1_024,
  maxIndicators: 64,
  maxDrawings: 128,
  maxDrawingPoints: 64,
  maxPriceLevels: 32,
  maxParamsPerIndicator: 24,
  maxOutputsPerIndicator: 24,
  maxSwings: 128,
  maxEvents: 128,
  maxFvgs: 128,
  maxOrderBlocks: 128,
  maxZones: 128,
  maxSourceLayers: 16,
  maxStringListItems: 32,
  maxNestingDepth: 8,
} as const;

export type ChartEvidenceSnapshotValidationResult =
  | { ok: true; snapshot: ChartEvidenceSnapshot }
  | { ok: false; reason: string };

const SNAPSHOT_ID_RE = /^ev_[a-f0-9]{64}_(\d+)$/;

const VALID_MARKET_TYPE_SET = new Set<string>([
  'spot',
  'usdm',
  'coinm',
  'forex',
  'equity',
  'etf',
  'index',
  'commodity',
  'synthetic',
  'csv',
]);

const VALID_CHART_TYPE_SET = new Set<string>([
  'candle',
  'hollow',
  'ohlc',
  'line',
  'area',
  'baseline',
  'step',
  'hl',
  'line-markers',
  'heikin',
  'renko',
  'range',
  'linebreak',
  'kagi',
  'pnf',
]);

const VALID_VOLUME_UNIT_SOURCE_SET = new Set<string>([
  'adapter_metadata',
  'verified_provider_mapping',
  'bar_metadata',
  'unverified_provider_fallback',
  'synthetic_demo',
  'imported_file',
  'unavailable',
]);

const VALID_DATA_MODE_SET = new Set<string>([
  'live',
  'historical',
  'replay',
  'synthetic',
  'delayed',
  'eod',
  'unavailable',
]);

const VALID_TIMESTAMP_UNIT_SET = new Set<string>(['ms', 'us', 'mixed', 'unavailable']);
const VALID_CANDLE_TS_UNIT_SET = new Set<string>(['ms', 'us', 'mixed']);
const VALID_FRESHNESS_BAND_SET = new Set<string>([
  'within_expected_interval',
  'one_to_three_intervals_old',
  'older_than_three_intervals',
  'unavailable',
]);
const VALID_FRESHNESS_REF_SET = new Set<string>([
  'forming_bar',
  'latest_completed_bar',
  'unavailable',
]);
const VALID_PROVENANCE_TIER_SET = new Set<string>([
  'binance_archive',
  'binance_rest',
  'binance_ws',
  'binance_hybrid',
  'multi_asset_broker',
  'multi_asset_mevo',
  'imported_csv',
  'synthetic_demo',
  'resampled_derived',
  'mixed_unverified',
  'unknown',
  'unregistered',
]);
const VALID_LINEAGE_KIND_SET = new Set<string>(['direct', 'derived', 'unknown']);
const VALID_VERIFICATION_STATUS_SET = new Set<string>(['verified', 'unverified']);
const VALID_INDICATOR_KIND_SET = new Set<string>(['builtin', 'mevo-script']);
const VALID_INDICATOR_STATUS_SET = new Set<string>(['valid', 'insufficient_data', 'unavailable']);
const VALID_REGIME_SET = new Set<string>([
  'BULLISH_TREND',
  'BEARISH_TREND',
  'CONSOLIDATION',
  'EXPANSION',
  'INSUFFICIENT_DATA',
]);
const VALID_SWING_KIND_SET = new Set<string>(['HIGH', 'LOW']);
const VALID_SWING_LABEL_SET = new Set<string>(['HH', 'LH', 'HL', 'LL', 'H', 'L']);
const VALID_EVENT_TYPE_SET = new Set<string>([
  'BOS',
  'CHoCH',
  'MSS',
  'BREAKOUT',
  'FALSE_BREAKOUT',
]);
const VALID_DIRECTION_SET = new Set<string>(['BULLISH', 'BEARISH']);
const VALID_ZONE_KIND_SET = new Set<string>([
  'SUPPORT',
  'RESISTANCE',
  'SUPPLY',
  'DEMAND',
  'LIQUIDITY',
]);
const VALID_CVD_PROVENANCE_SET = new Set<string>([
  'EXCHANGE_TAKER_SPOT',
  'EXCHANGE_TAKER_USDM',
  'EXCHANGE_TAKER_COINM',
  'IMPORTED_TAKER_BASE',
  'MIXED_VOLUME_UNITS',
  'MIXED_PROVENANCE',
  'INVALID_VOLUME_RELATION',
  'SYNTHETIC',
  'ESTIMATED',
  'UNAVAILABLE',
]);
const VALID_CVD_VOLUME_UNIT_SET = new Set<string>([
  'BASE_ASSET',
  'CONTRACTS',
  'IMPORTED_BASE',
  'MIXED',
  'SYNTHETIC',
  'UNAVAILABLE',
]);

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isNonNegativeInt(v: unknown): v is number {
  return isFiniteNumber(v) && Number.isInteger(v) && v >= 0;
}

function isBoundedString(
  v: unknown,
  maxLen: number = SNAPSHOT_VALIDATION_LIMITS.maxStringLength,
  requireNonEmpty = false
): v is string {
  if (typeof v !== 'string') return false;
  if (v.length > maxLen) return false;
  if (requireNonEmpty && v.trim().length === 0) return false;
  return true;
}

function isNullableBoundedString(
  v: unknown,
  maxLen: number = SNAPSHOT_VALIDATION_LIMITS.maxStringLength
): boolean {
  return v === null || isBoundedString(v, maxLen, false);
}

function isNullableFiniteNumber(v: unknown): boolean {
  return v === null || isFiniteNumber(v);
}

function hasUnsafeObjectKey(value: unknown, depth = 0): boolean {
  if (depth > SNAPSHOT_VALIDATION_LIMITS.maxNestingDepth) return true;
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (hasUnsafeObjectKey(value[i], depth + 1)) return true;
    }
    return false;
  }
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') return true;
    if (hasUnsafeObjectKey((value as Record<string, unknown>)[k], depth + 1)) return true;
  }
  return false;
}

function validateStringList(
  v: unknown,
  maxItems: number = SNAPSHOT_VALIDATION_LIMITS.maxStringListItems,
  maxItemLen: number = SNAPSHOT_VALIDATION_LIMITS.maxStringLength
): boolean {
  if (!Array.isArray(v) || v.length > maxItems) return false;
  for (let i = 0; i < v.length; i++) {
    if (!isBoundedString(v[i], maxItemLen, false)) return false;
  }
  return true;
}

function validateCandleEvidence(v: unknown): string | null {
  if (v === null) return null;
  if (!isPlainRecord(v)) return 'candle entry must be an object or null.';
  if (!isNonNegativeInt(v.index)) return 'candle.index must be a non-negative integer.';
  if (!isFiniteNumber(v.t)) return 'candle.t must be a finite number.';
  if (!isNullableFiniteNumber(v.closeTime)) return 'candle.closeTime must be finite or null.';
  if (
    !isFiniteNumber(v.o) ||
    !isFiniteNumber(v.h) ||
    !isFiniteNumber(v.l) ||
    !isFiniteNumber(v.c) ||
    !isFiniteNumber(v.v)
  ) {
    return 'candle OHLCV values must be finite numbers.';
  }
  if (!isBoundedString(v.volumeUnit)) return 'candle.volumeUnit must be a bounded string.';
  if (typeof v.timestampUnit !== 'string' || !VALID_CANDLE_TS_UNIT_SET.has(v.timestampUnit)) {
    return 'candle.timestampUnit is invalid.';
  }
  if (typeof v.isClosed !== 'boolean') return 'candle.isClosed must be a boolean.';
  return null;
}

function validateSeriesProvenance(v: unknown): string | null {
  if (!isPlainRecord(v)) return 'marketData.provenance must be an object.';
  if (
    v.providerId !== null &&
    (typeof v.providerId !== 'string' || !VALID_PROVIDER_ID_SET.has(v.providerId))
  ) {
    return 'marketData.provenance.providerId is invalid.';
  }
  if (typeof v.sourceTier !== 'string' || !VALID_PROVENANCE_TIER_SET.has(v.sourceTier)) {
    return 'marketData.provenance.sourceTier is invalid.';
  }
  if (typeof v.lineageKind !== 'string' || !VALID_LINEAGE_KIND_SET.has(v.lineageKind)) {
    return 'marketData.provenance.lineageKind is invalid.';
  }
  if (!isNullableBoundedString(v.pair)) return 'marketData.provenance.pair is invalid.';
  if (
    v.seriesType !== null &&
    (typeof v.seriesType !== 'string' || !VALID_SERIES_TYPE_SET.has(v.seriesType))
  ) {
    return 'marketData.provenance.seriesType is invalid.';
  }
  if (
    v.contractType !== null &&
    (typeof v.contractType !== 'string' || !VALID_CONTRACT_TYPE_SET.has(v.contractType))
  ) {
    return 'marketData.provenance.contractType is invalid.';
  }
  if (
    typeof v.verificationStatus !== 'string' ||
    !VALID_VERIFICATION_STATUS_SET.has(v.verificationStatus)
  ) {
    return 'marketData.provenance.verificationStatus is invalid.';
  }
  if (typeof v.verified !== 'boolean') return 'marketData.provenance.verified must be a boolean.';
  if (v.verified !== (v.verificationStatus === 'verified')) {
    return 'marketData.provenance.verified contradicts verificationStatus.';
  }
  if (!validateStringList(v.sourceLayers, SNAPSHOT_VALIDATION_LIMITS.maxSourceLayers, 64)) {
    return 'marketData.provenance.sourceLayers is invalid.';
  }
  if (typeof v.hasMixedSourceLayers !== 'boolean') {
    return 'marketData.provenance.hasMixedSourceLayers must be a boolean.';
  }
  if (!isNullableBoundedString(v.parentSeriesDigest, 128)) {
    return 'marketData.provenance.parentSeriesDigest is invalid.';
  }
  if (
    v.baseTimeframe !== null &&
    (typeof v.baseTimeframe !== 'string' || !VALID_TIMEFRAME_SET.has(v.baseTimeframe))
  ) {
    return 'marketData.provenance.baseTimeframe is invalid.';
  }
  if (
    v.targetTimeframe !== null &&
    (typeof v.targetTimeframe !== 'string' || !VALID_TIMEFRAME_SET.has(v.targetTimeframe))
  ) {
    return 'marketData.provenance.targetTimeframe is invalid.';
  }
  if (!isNullableBoundedString(v.volumeVerificationMethod, 128)) {
    return 'marketData.provenance.volumeVerificationMethod is invalid.';
  }
  if (!isNullableBoundedString(v.reason, SNAPSHOT_VALIDATION_LIMITS.maxLongStringLength)) {
    return 'marketData.provenance.reason is invalid.';
  }
  return null;
}

function validateHtfConfluence(v: unknown): string | null {
  if (!isPlainRecord(v)) return 'structure.higherTimeframeConfluence must be an object.';
  if (typeof v.verified !== 'boolean') {
    return 'structure.higherTimeframeConfluence.verified must be a boolean.';
  }
  if (!isNullableBoundedString(v.status, 128)) {
    return 'structure.higherTimeframeConfluence.status is invalid.';
  }
  if (
    v.timeframe !== null &&
    (typeof v.timeframe !== 'string' || !VALID_TIMEFRAME_SET.has(v.timeframe))
  ) {
    return 'structure.higherTimeframeConfluence.timeframe is invalid.';
  }
  if (v.source !== undefined && !isNullableBoundedString(v.source)) {
    return 'structure.higherTimeframeConfluence.source is invalid.';
  }
  if (
    v.providerId !== undefined &&
    v.providerId !== null &&
    (typeof v.providerId !== 'string' || !VALID_PROVIDER_ID_SET.has(v.providerId))
  ) {
    return 'structure.higherTimeframeConfluence.providerId is invalid.';
  }
  if (
    v.sourceTier !== undefined &&
    (typeof v.sourceTier !== 'string' || !VALID_PROVENANCE_TIER_SET.has(v.sourceTier))
  ) {
    return 'structure.higherTimeframeConfluence.sourceTier is invalid.';
  }
  if (
    v.lineageKind !== undefined &&
    (typeof v.lineageKind !== 'string' || !VALID_LINEAGE_KIND_SET.has(v.lineageKind))
  ) {
    return 'structure.higherTimeframeConfluence.lineageKind is invalid.';
  }
  if (v.pair !== undefined && !isNullableBoundedString(v.pair)) {
    return 'structure.higherTimeframeConfluence.pair is invalid.';
  }
  if (
    v.seriesType !== undefined &&
    v.seriesType !== null &&
    (typeof v.seriesType !== 'string' || !VALID_SERIES_TYPE_SET.has(v.seriesType))
  ) {
    return 'structure.higherTimeframeConfluence.seriesType is invalid.';
  }
  if (
    v.contractType !== undefined &&
    v.contractType !== null &&
    (typeof v.contractType !== 'string' || !VALID_CONTRACT_TYPE_SET.has(v.contractType))
  ) {
    return 'structure.higherTimeframeConfluence.contractType is invalid.';
  }
  if (v.parentSeriesDigest !== undefined && !isNullableBoundedString(v.parentSeriesDigest, 128)) {
    return 'structure.higherTimeframeConfluence.parentSeriesDigest is invalid.';
  }
  if (
    v.baseTimeframe !== undefined &&
    v.baseTimeframe !== null &&
    (typeof v.baseTimeframe !== 'string' || !VALID_TIMEFRAME_SET.has(v.baseTimeframe))
  ) {
    return 'structure.higherTimeframeConfluence.baseTimeframe is invalid.';
  }
  if (v.completedBarCount !== undefined && !isNonNegativeInt(v.completedBarCount)) {
    return 'structure.higherTimeframeConfluence.completedBarCount is invalid.';
  }
  if (v.excludedIncompleteBars !== undefined && !isNonNegativeInt(v.excludedIncompleteBars)) {
    return 'structure.higherTimeframeConfluence.excludedIncompleteBars is invalid.';
  }
  if (
    v.reason !== undefined &&
    !isBoundedString(v.reason, SNAPSHOT_VALIDATION_LIMITS.maxLongStringLength)
  ) {
    return 'structure.higherTimeframeConfluence.reason is invalid.';
  }
  return null;
}

/**
 * Strictly validates an untrusted (e.g., client-supplied) `ChartEvidenceSnapshot`
 * payload at runtime and recomputes its canonical SHA-256 `snapshotId`.
 *
 * Trust boundary note:
 * A passing result proves structural validity and internal content-hash consistency
 * only. It does NOT authenticate client origin, verify exchange-side data delivery,
 * authorize chart actions, or upgrade provenance/volume verification flags.
 *
 * Never mutates `value`.
 */
export function validateChartEvidenceSnapshot(
  value: unknown
): ChartEvidenceSnapshotValidationResult {
  if (!isPlainRecord(value)) {
    return { ok: false, reason: 'Snapshot must be a plain JSON object.' };
  }
  if (hasUnsafeObjectKey(value)) {
    return { ok: false, reason: 'Snapshot contains unsafe object keys or excessive nesting.' };
  }

  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch {
    return { ok: false, reason: 'Snapshot could not be serialized as JSON.' };
  }
  const serializedBytes = UTF8_ENCODER.encode(serialized).byteLength;
  if (serializedBytes > SNAPSHOT_VALIDATION_LIMITS.maxSerializedBytes) {
    return {
      ok: false,
      reason: `Snapshot exceeds maximum serialized size (${SNAPSHOT_VALIDATION_LIMITS.maxSerializedBytes} UTF-8 bytes).`,
    };
  }

  // 1. Schema version, snapshot ID format, and capture timestamp
  if (value.schemaVersion !== CHART_EVIDENCE_SCHEMA_VERSION) {
    return {
      ok: false,
      reason: `Unsupported snapshot schemaVersion (expected "${CHART_EVIDENCE_SCHEMA_VERSION}").`,
    };
  }
  if (typeof value.snapshotId !== 'string') {
    return { ok: false, reason: 'snapshotId must be a string.' };
  }
  const idMatch = SNAPSHOT_ID_RE.exec(value.snapshotId);
  if (!idMatch) {
    return { ok: false, reason: 'snapshotId does not match expected format.' };
  }
  if (
    !isFiniteNumber(value.capturedAtMs) ||
    !Number.isInteger(value.capturedAtMs) ||
    value.capturedAtMs < 0 ||
    value.capturedAtMs > 8_640_000_000_000_000
  ) {
    return { ok: false, reason: 'capturedAtMs must be a valid non-negative integer timestamp.' };
  }

  // 2. Identity
  const identity = value.identity;
  if (!isPlainRecord(identity)) {
    return { ok: false, reason: 'identity section is required and must be an object.' };
  }
  if (!isBoundedString(identity.chartId, 128, true)) {
    return { ok: false, reason: 'identity.chartId must be a non-empty bounded string.' };
  }
  if (!isBoundedString(identity.symbol, 64, true)) {
    return { ok: false, reason: 'identity.symbol must be a non-empty bounded string.' };
  }
  if (!isNullableBoundedString(identity.pair, 64)) {
    return { ok: false, reason: 'identity.pair must be a bounded string or null.' };
  }
  if (typeof identity.marketType !== 'string' || !VALID_MARKET_TYPE_SET.has(identity.marketType)) {
    return { ok: false, reason: 'identity.marketType is invalid.' };
  }
  if (!isBoundedString(identity.exchange, 128, true)) {
    return { ok: false, reason: 'identity.exchange must be a non-empty bounded string.' };
  }
  if (!isBoundedString(identity.provider, 160, true)) {
    return { ok: false, reason: 'identity.provider must be a non-empty bounded string.' };
  }
  if (typeof identity.timeframe !== 'string' || !VALID_TIMEFRAME_SET.has(identity.timeframe)) {
    return { ok: false, reason: 'identity.timeframe is invalid.' };
  }
  if (typeof identity.chartType !== 'string' || !VALID_CHART_TYPE_SET.has(identity.chartType)) {
    return { ok: false, reason: 'identity.chartType is invalid.' };
  }
  if (
    identity.seriesType !== null &&
    (typeof identity.seriesType !== 'string' || !VALID_SERIES_TYPE_SET.has(identity.seriesType))
  ) {
    return { ok: false, reason: 'identity.seriesType is invalid.' };
  }
  if (
    identity.contractType !== null &&
    (typeof identity.contractType !== 'string' || !VALID_CONTRACT_TYPE_SET.has(identity.contractType))
  ) {
    return { ok: false, reason: 'identity.contractType is invalid.' };
  }
  if (!isNullableBoundedString(identity.compareSymbol, 64)) {
    return { ok: false, reason: 'identity.compareSymbol must be a bounded string or null.' };
  }

  // 3. Market Data
  const marketData = value.marketData;
  if (!isPlainRecord(marketData)) {
    return { ok: false, reason: 'marketData section is required and must be an object.' };
  }
  if (!isNonNegativeInt(marketData.barCount) || !isNonNegativeInt(marketData.closedBarCount)) {
    return { ok: false, reason: 'marketData bar counts must be non-negative integers.' };
  }
  if (marketData.closedBarCount > marketData.barCount) {
    return { ok: false, reason: 'marketData.closedBarCount cannot exceed barCount.' };
  }
  if (Number(idMatch[1]) !== marketData.barCount) {
    return { ok: false, reason: 'snapshotId bar count suffix does not match marketData.barCount.' };
  }
  if (typeof marketData.hasIncompleteBar !== 'boolean') {
    return { ok: false, reason: 'marketData.hasIncompleteBar must be a boolean.' };
  }
  const latestCompletedErr = validateCandleEvidence(marketData.latestCompletedBar);
  if (latestCompletedErr) return { ok: false, reason: `latestCompletedBar: ${latestCompletedErr}` };
  const priorCompletedErr = validateCandleEvidence(marketData.priorCompletedBar);
  if (priorCompletedErr) return { ok: false, reason: `priorCompletedBar: ${priorCompletedErr}` };
  const incompleteErr = validateCandleEvidence(marketData.incompleteBar);
  if (incompleteErr) return { ok: false, reason: `incompleteBar: ${incompleteErr}` };
  if (!isBoundedString(marketData.volumeUnit, 128)) {
    return { ok: false, reason: 'marketData.volumeUnit must be a bounded string.' };
  }
  if (
    typeof marketData.volumeUnitSource !== 'string' ||
    !VALID_VOLUME_UNIT_SOURCE_SET.has(marketData.volumeUnitSource)
  ) {
    return { ok: false, reason: 'marketData.volumeUnitSource is invalid.' };
  }
  if (typeof marketData.volumeUnitVerified !== 'boolean') {
    return { ok: false, reason: 'marketData.volumeUnitVerified must be a boolean.' };
  }
  if (
    typeof marketData.timestampUnit !== 'string' ||
    !VALID_TIMESTAMP_UNIT_SET.has(marketData.timestampUnit)
  ) {
    return { ok: false, reason: 'marketData.timestampUnit is invalid.' };
  }
  if (!isBoundedString(marketData.seriesDigest, 128, true)) {
    return { ok: false, reason: 'marketData.seriesDigest must be a non-empty bounded string.' };
  }
  if (!isBoundedString(marketData.completedSeriesDigest, 128, true)) {
    return {
      ok: false,
      reason: 'marketData.completedSeriesDigest must be a non-empty bounded string.',
    };
  }
  const provErr = validateSeriesProvenance(marketData.provenance);
  if (provErr) return { ok: false, reason: provErr };
  if (!isBoundedString(marketData.source, 256)) {
    return { ok: false, reason: 'marketData.source must be a bounded string.' };
  }
  if (!isBoundedString(marketData.feedStatus, 128)) {
    return { ok: false, reason: 'marketData.feedStatus must be a bounded string.' };
  }
  if (
    marketData.freshnessLagMs !== null &&
    (!isFiniteNumber(marketData.freshnessLagMs) || marketData.freshnessLagMs < 0)
  ) {
    return {
      ok: false,
      reason: 'marketData.freshnessLagMs must be a non-negative finite number or null.',
    };
  }
  if (
    typeof marketData.freshnessBand !== 'string' ||
    !VALID_FRESHNESS_BAND_SET.has(marketData.freshnessBand)
  ) {
    return { ok: false, reason: 'marketData.freshnessBand is invalid.' };
  }
  if (
    typeof marketData.freshnessReference !== 'string' ||
    !VALID_FRESHNESS_REF_SET.has(marketData.freshnessReference)
  ) {
    return { ok: false, reason: 'marketData.freshnessReference is invalid.' };
  }
  if (
    !isNonNegativeInt(marketData.missingBars) ||
    !isNonNegativeInt(marketData.gapIntervalCount) ||
    !isNonNegativeInt(marketData.duplicateTimestamps)
  ) {
    return { ok: false, reason: 'marketData integrity counts must be non-negative integers.' };
  }
  if (typeof marketData.mode !== 'string' || !VALID_DATA_MODE_SET.has(marketData.mode)) {
    return { ok: false, reason: 'marketData.mode is invalid.' };
  }
  if (
    typeof marketData.isLive !== 'boolean' ||
    typeof marketData.isHistorical !== 'boolean' ||
    typeof marketData.isReplay !== 'boolean' ||
    typeof marketData.isDemoSynthetic !== 'boolean' ||
    typeof marketData.isDelayedOrEod !== 'boolean'
  ) {
    return { ok: false, reason: 'marketData mode flags must be booleans.' };
  }
  if (marketData.historyComplete !== null && typeof marketData.historyComplete !== 'boolean') {
    return { ok: false, reason: 'marketData.historyComplete must be a boolean or null.' };
  }

  // 4. Indicators
  if (
    !Array.isArray(value.indicators) ||
    value.indicators.length > SNAPSHOT_VALIDATION_LIMITS.maxIndicators
  ) {
    return { ok: false, reason: 'indicators must be a bounded array.' };
  }
  for (let i = 0; i < value.indicators.length; i++) {
    const ind = value.indicators[i];
    if (!isPlainRecord(ind)) return { ok: false, reason: `indicators[${i}] must be an object.` };
    if (
      !isBoundedString(ind.uid, 128, true) ||
      !isBoundedString(ind.id, 128, true) ||
      !isBoundedString(ind.name, 160, true)
    ) {
      return { ok: false, reason: `indicators[${i}] identity fields must be non-empty bounded strings.` };
    }
    if (typeof ind.kind !== 'string' || !VALID_INDICATOR_KIND_SET.has(ind.kind)) {
      return { ok: false, reason: `indicators[${i}].kind is invalid.` };
    }
    if (typeof ind.overlay !== 'boolean' || typeof ind.visible !== 'boolean') {
      return { ok: false, reason: `indicators[${i}] visibility/overlay flags must be booleans.` };
    }
    if (ind.period !== null && !isFiniteNumber(ind.period)) {
      return { ok: false, reason: `indicators[${i}].period must be finite or null.` };
    }
    if (!isPlainRecord(ind.parameters)) {
      return { ok: false, reason: `indicators[${i}].parameters must be an object.` };
    }
    const paramKeys = Object.keys(ind.parameters);
    if (paramKeys.length > SNAPSHOT_VALIDATION_LIMITS.maxParamsPerIndicator) {
      return { ok: false, reason: `indicators[${i}].parameters exceeds key limit.` };
    }
    for (const pk of paramKeys) {
      const pv = ind.parameters[pk];
      if (
        !(isFiniteNumber(pv) || isBoundedString(pv, 128) || typeof pv === 'boolean') ||
        pk.length > 64
      ) {
        return { ok: false, reason: `indicators[${i}].parameters.${pk} is invalid.` };
      }
    }
    if (typeof ind.status !== 'string' || !VALID_INDICATOR_STATUS_SET.has(ind.status)) {
      return { ok: false, reason: `indicators[${i}].status is invalid.` };
    }
    if (ind.barIndex !== null && !isNonNegativeInt(ind.barIndex)) {
      return { ok: false, reason: `indicators[${i}].barIndex must be non-negative int or null.` };
    }
    if (!isNullableFiniteNumber(ind.barTimestamp)) {
      return { ok: false, reason: `indicators[${i}].barTimestamp must be finite or null.` };
    }
    if (typeof ind.isFromCompletedBar !== 'boolean') {
      return { ok: false, reason: `indicators[${i}].isFromCompletedBar must be a boolean.` };
    }
    if (
      !isNullableFiniteNumber(ind.value) ||
      !isNullableFiniteNumber(ind.priorValue) ||
      !isNullableFiniteNumber(ind.formingBarValue)
    ) {
      return { ok: false, reason: `indicators[${i}] numeric values must be finite or null.` };
    }
    if (!isPlainRecord(ind.outputs)) {
      return { ok: false, reason: `indicators[${i}].outputs must be an object.` };
    }
    const outputKeys = Object.keys(ind.outputs);
    if (outputKeys.length > SNAPSHOT_VALIDATION_LIMITS.maxOutputsPerIndicator) {
      return { ok: false, reason: `indicators[${i}].outputs exceeds key limit.` };
    }
    for (const okKey of outputKeys) {
      if (okKey.length > 64 || !isNullableFiniteNumber(ind.outputs[okKey])) {
        return { ok: false, reason: `indicators[${i}].outputs.${okKey} is invalid.` };
      }
    }
    if (
      ind.reason !== undefined &&
      !isBoundedString(ind.reason, SNAPSHOT_VALIDATION_LIMITS.maxStringLength)
    ) {
      return { ok: false, reason: `indicators[${i}].reason is invalid.` };
    }
  }

  // 5. Drawings
  if (
    !Array.isArray(value.drawings) ||
    value.drawings.length > SNAPSHOT_VALIDATION_LIMITS.maxDrawings
  ) {
    return { ok: false, reason: 'drawings must be a bounded array.' };
  }
  for (let i = 0; i < value.drawings.length; i++) {
    const drw = value.drawings[i];
    if (!isPlainRecord(drw)) return { ok: false, reason: `drawings[${i}] must be an object.` };
    if (!isFiniteNumber(drw.id) || !isBoundedString(drw.tool, 64, true)) {
      return { ok: false, reason: `drawings[${i}] id/tool are invalid.` };
    }
    if (!isNullableBoundedString(drw.name, 160) || !isNullableBoundedString(drw.text, 512)) {
      return { ok: false, reason: `drawings[${i}] name/text are invalid.` };
    }
    if (drw.existsInActiveChart !== true) {
      return { ok: false, reason: `drawings[${i}].existsInActiveChart must be true.` };
    }
    if (
      typeof drw.visible !== 'boolean' ||
      typeof drw.drawingSelfVisible !== 'boolean' ||
      typeof drw.groupVisible !== 'boolean' ||
      typeof drw.overlayVisible !== 'boolean' ||
      typeof drw.locked !== 'boolean'
    ) {
      return { ok: false, reason: `drawings[${i}] flags must be booleans.` };
    }
    if (!isPlainRecord(drw.anchors)) {
      return { ok: false, reason: `drawings[${i}].anchors must be an object.` };
    }
    const a = drw.anchors;
    if (
      !isFiniteNumber(a.i1) ||
      !isFiniteNumber(a.p1) ||
      !isNullableFiniteNumber(a.t1) ||
      !isFiniteNumber(a.i2) ||
      !isFiniteNumber(a.p2) ||
      !isNullableFiniteNumber(a.t2) ||
      !isNonNegativeInt(a.extraPointsCount) ||
      !Array.isArray(a.points) ||
      a.points.length > SNAPSHOT_VALIDATION_LIMITS.maxDrawingPoints
    ) {
      return { ok: false, reason: `drawings[${i}].anchors fields are invalid.` };
    }
    for (let j = 0; j < a.points.length; j++) {
      const pt = a.points[j];
      if (
        !isPlainRecord(pt) ||
        !isFiniteNumber(pt.i) ||
        !isFiniteNumber(pt.p) ||
        (pt.t !== undefined && !isFiniteNumber(pt.t)) ||
        (pt.interpolated !== undefined && typeof pt.interpolated !== 'boolean')
      ) {
        return { ok: false, reason: `drawings[${i}].anchors.points[${j}] is invalid.` };
      }
    }
    if (
      !Array.isArray(drw.priceLevels) ||
      drw.priceLevels.length > SNAPSHOT_VALIDATION_LIMITS.maxPriceLevels ||
      !drw.priceLevels.every((pl) => isFiniteNumber(pl))
    ) {
      return { ok: false, reason: `drawings[${i}].priceLevels must be bounded finite numbers.` };
    }
    if (!isNullableFiniteNumber(drw.stopPrice) || !isNullableFiniteNumber(drw.targetPrice)) {
      return { ok: false, reason: `drawings[${i}] stopPrice/targetPrice must be finite or null.` };
    }
  }

  // 6. Structure
  const structure = value.structure;
  if (!isPlainRecord(structure)) {
    return { ok: false, reason: 'structure section is required and must be an object.' };
  }
  if (typeof structure.regime !== 'string' || !VALID_REGIME_SET.has(structure.regime)) {
    return { ok: false, reason: 'structure.regime is invalid.' };
  }
  if (!isNullableFiniteNumber(structure.compressionRatio)) {
    return { ok: false, reason: 'structure.compressionRatio must be finite or null.' };
  }
  if (
    !isNonNegativeInt(structure.totalSwingCount) ||
    !isNonNegativeInt(structure.totalEventCount)
  ) {
    return { ok: false, reason: 'structure counts must be non-negative integers.' };
  }
  if (
    !Array.isArray(structure.confirmedSwings) ||
    structure.confirmedSwings.length > SNAPSHOT_VALIDATION_LIMITS.maxSwings
  ) {
    return { ok: false, reason: 'structure.confirmedSwings must be a bounded array.' };
  }
  for (let i = 0; i < structure.confirmedSwings.length; i++) {
    const sw = structure.confirmedSwings[i];
    if (
      !isPlainRecord(sw) ||
      !isNonNegativeInt(sw.index) ||
      !isFiniteNumber(sw.t) ||
      !isFiniteNumber(sw.price) ||
      typeof sw.kind !== 'string' ||
      !VALID_SWING_KIND_SET.has(sw.kind) ||
      typeof sw.label !== 'string' ||
      !VALID_SWING_LABEL_SET.has(sw.label)
    ) {
      return { ok: false, reason: `structure.confirmedSwings[${i}] is invalid.` };
    }
  }
  if (
    !Array.isArray(structure.confirmedEvents) ||
    structure.confirmedEvents.length > SNAPSHOT_VALIDATION_LIMITS.maxEvents
  ) {
    return { ok: false, reason: 'structure.confirmedEvents must be a bounded array.' };
  }
  for (let i = 0; i < structure.confirmedEvents.length; i++) {
    const ev = structure.confirmedEvents[i];
    if (
      !isPlainRecord(ev) ||
      !isNonNegativeInt(ev.index) ||
      !isFiniteNumber(ev.t) ||
      typeof ev.type !== 'string' ||
      !VALID_EVENT_TYPE_SET.has(ev.type) ||
      typeof ev.direction !== 'string' ||
      !VALID_DIRECTION_SET.has(ev.direction) ||
      !isFiniteNumber(ev.level) ||
      !isFiniteNumber(ev.brokenSwingIndex) ||
      !isBoundedString(ev.evidence, SNAPSHOT_VALIDATION_LIMITS.maxStringLength)
    ) {
      return { ok: false, reason: `structure.confirmedEvents[${i}] is invalid.` };
    }
  }
  if (!isPlainRecord(structure.structuralLevels)) {
    return { ok: false, reason: 'structure.structuralLevels must be an object.' };
  }
  const sl = structure.structuralLevels;
  for (const key of ['latestSwingHigh', 'latestSwingLow'] as const) {
    const node = sl[key];
    if (node !== null) {
      if (
        !isPlainRecord(node) ||
        !isNonNegativeInt(node.index) ||
        !isFiniteNumber(node.t) ||
        !isFiniteNumber(node.price) ||
        typeof node.label !== 'string' ||
        !VALID_SWING_LABEL_SET.has(node.label)
      ) {
        return { ok: false, reason: `structure.structuralLevels.${key} is invalid.` };
      }
    }
  }
  if (sl.latestEventLevel !== null) {
    const lev = sl.latestEventLevel;
    if (
      !isPlainRecord(lev) ||
      !isNonNegativeInt(lev.index) ||
      !isFiniteNumber(lev.t) ||
      typeof lev.type !== 'string' ||
      !VALID_EVENT_TYPE_SET.has(lev.type) ||
      typeof lev.direction !== 'string' ||
      !VALID_DIRECTION_SET.has(lev.direction) ||
      !isFiniteNumber(lev.level)
    ) {
      return { ok: false, reason: 'structure.structuralLevels.latestEventLevel is invalid.' };
    }
  }
  if (
    !Array.isArray(structure.fairValueGaps) ||
    structure.fairValueGaps.length > SNAPSHOT_VALIDATION_LIMITS.maxFvgs
  ) {
    return { ok: false, reason: 'structure.fairValueGaps must be a bounded array.' };
  }
  for (let i = 0; i < structure.fairValueGaps.length; i++) {
    const fvg = structure.fairValueGaps[i];
    if (
      !isPlainRecord(fvg) ||
      !isNonNegativeInt(fvg.index) ||
      !isFiniteNumber(fvg.t) ||
      typeof fvg.direction !== 'string' ||
      !VALID_DIRECTION_SET.has(fvg.direction) ||
      !isFiniteNumber(fvg.low) ||
      !isFiniteNumber(fvg.high) ||
      typeof fvg.mitigated !== 'boolean' ||
      (fvg.mitigationIndex !== null && !isNonNegativeInt(fvg.mitigationIndex))
    ) {
      return { ok: false, reason: `structure.fairValueGaps[${i}] is invalid.` };
    }
  }
  if (
    !Array.isArray(structure.orderBlocks) ||
    structure.orderBlocks.length > SNAPSHOT_VALIDATION_LIMITS.maxOrderBlocks
  ) {
    return { ok: false, reason: 'structure.orderBlocks must be a bounded array.' };
  }
  for (let i = 0; i < structure.orderBlocks.length; i++) {
    const ob = structure.orderBlocks[i];
    if (
      !isPlainRecord(ob) ||
      !isNonNegativeInt(ob.index) ||
      !isFiniteNumber(ob.t) ||
      typeof ob.direction !== 'string' ||
      !VALID_DIRECTION_SET.has(ob.direction) ||
      !isFiniteNumber(ob.low) ||
      !isFiniteNumber(ob.high) ||
      typeof ob.mitigated !== 'boolean'
    ) {
      return { ok: false, reason: `structure.orderBlocks[${i}] is invalid.` };
    }
  }
  if (
    !Array.isArray(structure.supportResistanceZones) ||
    structure.supportResistanceZones.length > SNAPSHOT_VALIDATION_LIMITS.maxZones
  ) {
    return { ok: false, reason: 'structure.supportResistanceZones must be a bounded array.' };
  }
  for (let i = 0; i < structure.supportResistanceZones.length; i++) {
    const z = structure.supportResistanceZones[i];
    if (
      !isPlainRecord(z) ||
      !isBoundedString(z.id, 128, true) ||
      typeof z.kind !== 'string' ||
      !VALID_ZONE_KIND_SET.has(z.kind) ||
      !isFiniteNumber(z.low) ||
      !isFiniteNumber(z.high) ||
      !isFiniteNumber(z.mid) ||
      !isNonNegativeInt(z.startIndex) ||
      !isNonNegativeInt(z.endIndex) ||
      !isNonNegativeInt(z.touches) ||
      typeof z.swept !== 'boolean'
    ) {
      return { ok: false, reason: `structure.supportResistanceZones[${i}] is invalid.` };
    }
  }
  const htfErr = validateHtfConfluence(structure.higherTimeframeConfluence);
  if (htfErr) return { ok: false, reason: htfErr };

  // 7. Order Flow
  const orderFlow = value.orderFlow;
  if (!isPlainRecord(orderFlow)) {
    return { ok: false, reason: 'orderFlow section is required and must be an object.' };
  }
  if (
    typeof orderFlow.cvdAvailable !== 'boolean' ||
    typeof orderFlow.takerVolumeVerified !== 'boolean' ||
    typeof orderFlow.volumeProfileAvailable !== 'boolean' ||
    typeof orderFlow.footprintAvailable !== 'boolean' ||
    typeof orderFlow.liveDepthAvailable !== 'boolean'
  ) {
    return { ok: false, reason: 'orderFlow boolean flags are invalid.' };
  }
  if (!isNullableFiniteNumber(orderFlow.cvd)) {
    return { ok: false, reason: 'orderFlow.cvd must be finite or null.' };
  }
  if (
    typeof orderFlow.cvdProvenance !== 'string' ||
    !VALID_CVD_PROVENANCE_SET.has(orderFlow.cvdProvenance)
  ) {
    return { ok: false, reason: 'orderFlow.cvdProvenance is invalid.' };
  }
  if (
    typeof orderFlow.volumeUnit !== 'string' ||
    !VALID_CVD_VOLUME_UNIT_SET.has(orderFlow.volumeUnit)
  ) {
    return { ok: false, reason: 'orderFlow.volumeUnit is invalid.' };
  }
  if (orderFlow.volumeProfile !== null) {
    const vp = orderFlow.volumeProfile;
    if (
      !isPlainRecord(vp) ||
      !isFiniteNumber(vp.poc) ||
      !isFiniteNumber(vp.vah) ||
      !isFiniteNumber(vp.val) ||
      !isFiniteNumber(vp.totalVolume) ||
      vp.distributionMethod !== 'range-weighted'
    ) {
      return { ok: false, reason: 'orderFlow.volumeProfile is invalid.' };
    }
  }
  if (!validateStringList(orderFlow.disclosures)) {
    return { ok: false, reason: 'orderFlow.disclosures must be a bounded string array.' };
  }

  // 8. Data Quality
  const dq = value.dataQuality;
  if (!isPlainRecord(dq)) {
    return { ok: false, reason: 'dataQuality section is required and must be an object.' };
  }
  if (!isBoundedString(dq.volumeProvenance, SNAPSHOT_VALIDATION_LIMITS.maxStringLength)) {
    return { ok: false, reason: 'dataQuality.volumeProvenance is invalid.' };
  }
  if (
    typeof dq.volumeUnitSource !== 'string' ||
    !VALID_VOLUME_UNIT_SOURCE_SET.has(dq.volumeUnitSource)
  ) {
    return { ok: false, reason: 'dataQuality.volumeUnitSource is invalid.' };
  }
  if (typeof dq.volumeUnitVerified !== 'boolean') {
    return { ok: false, reason: 'dataQuality.volumeUnitVerified must be a boolean.' };
  }
  if (typeof dq.timestampUnit !== 'string' || !VALID_TIMESTAMP_UNIT_SET.has(dq.timestampUnit)) {
    return { ok: false, reason: 'dataQuality.timestampUnit is invalid.' };
  }
  if (
    !isNonNegativeInt(dq.missingBarsDetected) ||
    !isNonNegativeInt(dq.duplicateTimestamps)
  ) {
    return { ok: false, reason: 'dataQuality counts must be non-negative integers.' };
  }
  if (
    typeof dq.incompleteTrailingBar !== 'boolean' ||
    typeof dq.isDemoSample !== 'boolean' ||
    typeof dq.isDelayedOrEod !== 'boolean' ||
    typeof dq.hasLookaheadBias !== 'boolean'
  ) {
    return { ok: false, reason: 'dataQuality boolean flags are invalid.' };
  }
  if (
    !validateStringList(dq.repaintWarnings) ||
    !validateStringList(dq.validationChallenges)
  ) {
    return { ok: false, reason: 'dataQuality warning/challenge lists must be bounded string arrays.' };
  }

  // 9. Overlays
  const overlays = value.overlays;
  if (!isPlainRecord(overlays)) {
    return { ok: false, reason: 'overlays section is required and must be an object.' };
  }
  if (
    typeof overlays.vp !== 'boolean' ||
    typeof overlays.sessions !== 'boolean' ||
    typeof overlays.drawings !== 'boolean' ||
    typeof overlays.footprint !== 'boolean' ||
    typeof overlays.logScale !== 'boolean' ||
    typeof overlays.autoScale !== 'boolean' ||
    typeof overlays.structure !== 'boolean'
  ) {
    return { ok: false, reason: 'overlays flags must be booleans.' };
  }

  // 10. Canonical content-addressed SHA-256 verification (excludes snapshotId, capturedAtMs, freshnessLagMs)
  const candidate = value as unknown as ChartEvidenceSnapshot;
  let recomputedId: string;
  try {
    recomputedId = computeEvidenceSnapshotId(candidate);
  } catch {
    return { ok: false, reason: 'Failed to recompute canonical snapshot digest.' };
  }
  if (recomputedId !== value.snapshotId) {
    return {
      ok: false,
      reason: 'snapshotId digest mismatch against canonical snapshot contents.',
    };
  }

  return { ok: true, snapshot: candidate };
}

