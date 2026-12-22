// src/engine/intelligence/types.ts
// MEVO CHARTS — Batch 10: Institutional Intelligence, Evidence Engine & Research Platform Types

import type { MevoDiagnostic, MevoRepaintAudit } from '../mevoscript/types';
import type { IndicatorConfig, MarketType, Timeframe } from '../../types/mevo';

export const INTELLIGENCE_SCHEMA_VERSION = 1;

// ============================================================
// 1. Evidence Engine
// ============================================================

export type EvidenceCategory =
  | 'price_volume'
  | 'technical_indicator'
  | 'market_structure'
  | 'order_flow'
  | 'liquidity'
  | 'market_breadth'
  | 'cross_market'
  | 'economic_event'
  | 'fundamental'
  | 'strategy_backtest'
  | 'replay_observation';

export type EvidenceProvenance =
  | 'raw_market_data'
  | 'local_historical'
  | 'calculated_indicator'
  | 'derived_metric'
  | 'ai_interpretation'
  | 'user_observation';

export type DataQualityState =
  | 'verified'
  | 'available'
  | 'delayed'
  | 'stale'
  | 'incomplete'
  | 'unavailable'
  | 'conflicting'
  | 'unknown';

export interface EvidenceRecord {
  id: string;
  schemaVersion: number;
  category: EvidenceCategory;
  provenance: EvidenceProvenance;
  title: string;
  symbol: string;
  marketType: MarketType;
  provider: string;
  sourceDataset: string;
  sourceTimestampMs: number;
  retrievalTimestampMs: number;
  timeframe: Timeframe;
  historicalRangeLabel: string;
  dataFreshnessMs: number | null;
  qualityState: DataQualityState;
  calculationOrIndicator: string;
  parameters: Record<string, string | number | boolean | null>;
  rawObservations: string[];
  derivedResult: string;
  confidenceLimitations: string[];
  associatedSessionId?: string;
  associatedAiRunId?: string;
  datasetFingerprint?: string;
  tags: string[];
  createdAt: string;
}

export interface EvidenceFilter {
  search: string;
  symbol: string;
  provider: string;
  category: EvidenceCategory | 'ALL';
  provenance: EvidenceProvenance | 'ALL';
  dateFrom?: string;
  dateTo?: string;
}

// ============================================================
// 2. Market Regime Intelligence
// ============================================================

export type RegimeLabel =
  | 'trending_up'
  | 'trending_down'
  | 'range_bound'
  | 'high_volatility'
  | 'low_volatility'
  | 'breakout'
  | 'compression'
  | 'expansion'
  | 'transition_uncertain'
  | 'insufficient_data';

export interface RegimeMetricsSnapshot {
  close: number;
  emaFast: number | null;
  emaSlow: number | null;
  emaSpreadPct: number | null;
  adx: number | null;
  rsi: number | null;
  atrPct: number | null;
  realizedVolPct: number | null;
  volPercentile: number | null;
  volumeRatio: number | null;
  rangeWidthPct: number | null;
  structureRegime: string;
  sampleSize: number;
}

export interface RegimeSnapshot {
  timestampMs: number;
  timeframe: Timeframe;
  symbol: string;
  primaryRegime: RegimeLabel;
  secondaryFlags: RegimeLabel[];
  metrics: RegimeMetricsSnapshot;
  evidenceSummary: string[];
  limitations: string[];
  isConfirmed: boolean;
}

export interface RegimeTransition {
  id: string;
  timestampMs: number;
  timeframe: Timeframe;
  previousRegime: RegimeLabel;
  newRegime: RegimeLabel;
  isConfirmed: boolean;
  supportingEvidence: string[];
  metricsSummary: string;
  limitations: string;
}

export interface RegimeHistoricalPerf {
  regime: RegimeLabel;
  barsObserved: number;
  avgForwardReturnPct: number | null;
  medianForwardReturnPct: number | null;
  winRatePositivePct: number | null;
  avgAbsMovePct: number | null;
  insufficientData: boolean;
}

export interface MultiTimeframeRegimeEntry {
  horizonLabel: 'Short-Term' | 'Intraday' | 'Medium-Term' | 'Higher-TF';
  timeframe: Timeframe;
  availableBars: number;
  regime: RegimeLabel;
  secondaryFlags: RegimeLabel[];
  adx: number | null;
  atrPct: number | null;
  trendBias: 'bullish' | 'bearish' | 'neutral' | 'insufficient';
  qualityNote: string;
}

export interface MarketRegimeReport {
  symbol: string;
  marketType: MarketType;
  timeframe: Timeframe;
  generatedAtIso: string;
  current: RegimeSnapshot;
  timeline: Array<{ timestampMs: number; regime: RegimeLabel; close: number }>;
  transitions: RegimeTransition[];
  historicalPerformance: RegimeHistoricalPerf[];
  multiTimeframe: MultiTimeframeRegimeEntry[];
  alignmentSummary: string;
  evidenceLimitations: string[];
}

// ============================================================
// 3. AI Chart Builder
// ============================================================

export interface ChartBuilderSpec {
  id: string;
  prompt: string;
  title: string;
  kind: 'indicator' | 'strategy_draft';
  overlay: boolean;
  requiredInputs: Array<{ name: string; type: string; defaultValue: string | number; rationale: string }>;
  calculations: string[];
  entryExitConditions?: { entry: string; exit: string; riskNote: string };
  supportedNativeIndicator?: Partial<IndicatorConfig>;
  timeframeReference?: Timeframe;
}

export interface ChartBuilderDraft {
  id: string;
  revision: number;
  createdAtIso: string;
  spec: ChartBuilderSpec;
  scriptSource: string;
  isValid: boolean;
  diagnostics: MevoDiagnostic[];
  repaintAudit: MevoRepaintAudit;
  safetyChecks: Array<{
    check: string;
    status: 'pass' | 'warning' | 'fail' | 'unknown';
    detail: string;
  }>;
  approved: boolean;
  revisionNotes: string;
}

// ============================================================
// 4. Cross-Market Intelligence
// ============================================================

export interface CrossMarketPairMetric {
  symbolA: string;
  symbolB: string;
  correlation: number | null;
  priorWindowCorrelation: number | null;
  correlationShift: number | null;
  alignedObservations: number;
  coveragePct: number;
  insufficientData: boolean;
  warning: string | null;
}

export interface RelativeStrengthEntry {
  symbol: string;
  marketType: MarketType;
  observations: number;
  returnPct: number | null;
  realizedVolPct: number | null;
  momentumScore: number | null; // Return / Vol risk-adjusted ratio (disclosed formula)
  volumeRatioVsAvg: number | null;
  dataQuality: DataQualityState;
  relativeToBasePct: number | null;
}

export interface LeadLagResult {
  leaderSymbol: string;
  followerSymbol: string;
  bestLagBars: number;
  correlationAtLag: number | null;
  alignedObservations: number;
  note: string;
}

export interface CrossMarketReport {
  generatedAtIso: string;
  baseSymbol: string;
  timeframe: Timeframe;
  lookbackBars: number;
  rollingWindow: number;
  symbolsAnalyzed: string[];
  missingSymbols: string[];
  matrix: Record<string, Record<string, number | null>>;
  pairMetrics: CrossMarketPairMetric[];
  rollingSeries: Array<{ timestampMs: number; correlation: number }>;
  rollingPairLabel: string;
  relativeStrength: RelativeStrengthEntry[];
  leadLag: LeadLagResult[];
  breadthAdvancePct: number | null;
  breadthAdvancing: number;
  breadthDeclining: number;
  disclosures: string[];
}

// ============================================================
// 5. Data Quality & Coverage Monitor
// ============================================================

export interface SymbolDataQualityReport {
  symbol: string;
  marketType: MarketType;
  timeframe: Timeframe;
  provider: string;
  connectionState: string;
  qualityState: DataQualityState;
  barCount: number;
  coverageStartMs: number | null;
  coverageEndMs: number | null;
  freshnessLagMs: number | null;
  missingIntervals: number;
  duplicateTimestamps: number;
  nonMonotonicTimestamps: number;
  invalidOhlcBars: number;
  volumeAnomalyBars: number;
  incompleteTrailingBar: boolean;
  issues: string[];
  verifiedChecksPassed: string[];
  auditedAtIso: string;
}

// ============================================================
// 6. Reproducible Research Packages
// ============================================================

export interface ResearchPackageRecord {
  id: string;
  schemaVersion: number;
  title: string;
  description: string;
  status: 'active' | 'archived';
  symbol: string;
  exchange: string;
  marketType: MarketType;
  timeframes: Timeframe[];
  historicalPeriodLabel: string;
  providerIdentity: string;
  datasetFingerprint: string;
  dataQualityState: DataQualityState;
  dataQualitySummary: string;
  indicators: IndicatorConfig[];
  strategyConfig?: Record<string, unknown>;
  backtestConfig?: Record<string, unknown>;
  optimizationConfig?: Record<string, unknown>;
  monteCarloConfig?: Record<string, unknown>;
  walkForwardConfig?: Record<string, unknown>;
  portfolioSettings?: Record<string, unknown>;
  replaySessionIds: string[];
  journalTradeIds: string[];
  regimeSummary: string;
  regimePrimaryLabel: RegimeLabel;
  evidenceIds: string[];
  evidenceSnapshotCount: number;
  annotationsSummary: string;
  aiAnalysisSummary: string;
  conclusions: string;
  limitations: string[];
  tags: string[];
  reproducibilityStatus: 'exact_fingerprint' | 'partial_live_feed' | 'metadata_only';
  createdAt: string;
  updatedAt: string;
}
