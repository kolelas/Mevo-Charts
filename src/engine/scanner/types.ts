/**
 * MEVO Charts — Batch 6: Market Scanner, Multi-Market Screener & Intelligence Types
 *
 * Strategy- and UI-independent data contracts supporting multiple providers,
 * nested logical filter groups, documented multi-factor regime classification,
 * transparent opportunity ranking, cross-market analysis, breadth summaries,
 * multi-watchlist persistence, and immutable scan history snapshots.
 */

import type {
  DataProvenanceKind,
  MarketDataProviderId,
  MarketType,
  Timeframe,
} from '../../types/mevo';

export const SCANNER_ENGINE_VERSION = '6.0.0';

export type ScannerProviderId = MarketDataProviderId | 'unknown';

export type DataStatusKind =
  | 'live'
  | 'delayed'
  | 'historical'
  | 'cached'
  | 'stale'
  | 'disconnected'
  | 'unknown'
  | 'resampled'
  | 'synthetic'
  | 'unavailable';

export type MarketRegimeId =
  | 'trending_up'
  | 'trending_down'
  | 'range_bound'
  | 'high_volatility'
  | 'low_volatility'
  | 'vol_expansion'
  | 'vol_contraction'
  | 'transition';

export type MetricCategory =
  | 'price'
  | 'volume'
  | 'trend'
  | 'volatility'
  | 'structure'
  | 'orderflow'
  | 'context';

export type MetricDataType = 'number' | 'boolean' | 'string';

export interface MetricFieldDef {
  id: keyof ScannerMetrics;
  label: string;
  category: MetricCategory;
  type: MetricDataType;
  unit?: string;
  requiresBars?: boolean;
  requiresOrderFlow?: boolean;
  requiresDepth?: boolean;
  requiresBenchmark?: boolean;
  requiresMtf?: boolean;
  description: string;
}

export interface ScannerMetrics {
  // Identity & Context
  symbol: string;
  name: string;
  marketType: MarketType;
  providerId: ScannerProviderId;
  exchange: string;
  contractType: string;
  baseAsset: string;
  quoteAsset: string;
  assetClass: string;
  timeframe: Timeframe;
  higherTimeframe: Timeframe | null;
  sessionUtc: string;
  regime: MarketRegimeId;
  regimeEvidenceScore: number | null; // 0-100 documented evidence score (NOT calibrated prob)
  freshnessMs: number | null;
  dataStatus: DataStatusKind;
  provenance: DataProvenanceKind;
  isResampled: boolean;
  isSynthetic: boolean;
  isDevelopingBar: boolean;

  // Price & Movement
  price: number | null;
  prevClose: number | null;
  priceChangeAbs: number | null;
  priceChangePct: number | null;
  change24hPct: number | null;
  dailyHigh: number | null;
  dailyLow: number | null;
  distFromHighPct: number | null;
  distFromLowPct: number | null;
  priceRangePct: number | null;
  distFromEma20Pct: number | null;
  distFromEma50Pct: number | null;
  distFromEma200Pct: number | null;
  distFromVwapPct: number | null;
  gapPct: number | null; // null on 24/7 continuous crypto unless bar gap exists

  // Volume & Liquidity
  baseVolume: number | null;
  quoteVolume: number | null;
  avgVolume20: number | null;
  relativeVolume: number | null;
  volumeAcceleration: number | null; // recent 5-bar avg / prior 20-bar avg
  volumeExpansion: boolean | null;
  spreadBps: number | null;
  topDepthTotal: number | null;
  liquidityBandScore: number | null; // 0-100 heuristic liquidity estimate

  // Trend & Momentum
  ema20: number | null;
  ema50: number | null;
  ema200: number | null;
  sma50: number | null;
  ema20SlopePct: number | null;
  ema50SlopePct: number | null;
  aboveEma20: boolean | null;
  aboveEma50: boolean | null;
  aboveEma200: boolean | null;
  ema20AboveEma50: boolean | null;
  emaCrossBull: boolean | null;
  emaCrossBear: boolean | null;
  rsi14: number | null;
  macdHist: number | null;
  macdLine: number | null;
  macdSignal: number | null;
  roc10Pct: number | null;
  momentum10: number | null;
  adx14: number | null;
  supertrendDir: number | null; // +1 bull / -1 bear
  htfTrendDir: number | null; // +1 / -1 / 0
  mtfAligned: boolean | null;
  mtfConflict: boolean | null;

  // Volatility
  atr14: number | null;
  atrPct: number | null;
  histVolAnnualPct: number | null;
  volPercentile: number | null; // 0-100 causal trailing ATR% percentile
  rangeExpansionRatio: number | null; // current range / avg 20 range
  bbWidthPct: number | null;
  volExpansionFlag: boolean | null;
  volCompressionFlag: boolean | null;

  // Price Action & Structure
  swingHigh: number | null;
  swingLow: number | null;
  rangePositionPct: number | null; // 0 = at range low, 100 = at range high
  isBreakoutConfirmed: boolean | null;
  isBreakdownConfirmed: boolean | null;
  isBreakoutDeveloping: boolean | null;
  isBreakdownDeveloping: boolean | null;
  isNewHigh20: boolean | null;
  isNewLow20: boolean | null;
  structurePattern: string | null; // HH/HL | LH/LL | Mixed | Insufficient
  distToResistancePct: number | null;
  distToSupportPct: number | null;
  displacementPct: number | null; // current body / avg body ratio
  vwapReclaim: boolean | null;

  // Order Flow (strictly null when underlying verified trade/depth data unavailable)
  cvd20: number | null;
  cvdVerified: boolean;
  buySellImbalancePct: number | null;
  aggressiveTradeRatio: number | null;
  largeTradeCount: number | null;
  domImbalancePct: number | null;
  volumeProfilePoc: number | null;

  // Cross-Market & Relative Strength
  relativeStrengthPct: number | null; // instrument return - benchmark return over lookback
  perfLookbackPct: number | null;
  benchmarkCorr: number | null;
  benchmarkOverlapBars: number;

  // Completeness
  barCount: number;
  missingBarCount: number;
  missingFields: string[];
  dataQualityScore: number; // 0-100
}

export type FilterOperator =
  | '>'
  | '>='
  | '<'
  | '<='
  | '=='
  | '!='
  | 'between'
  | 'contains'
  | 'starts_with'
  | 'is_true'
  | 'is_false';

export interface ScanFilterRule {
  kind: 'rule';
  id: string;
  field: keyof ScannerMetrics;
  op: FilterOperator;
  value?: number | string | boolean;
  value2?: number; // upper bound for 'between'
  compareField?: keyof ScannerMetrics; // optional field-vs-field comparison
}

export interface ScanFilterGroup {
  kind: 'group';
  id: string;
  logic: 'AND' | 'OR';
  negate?: boolean;
  items: Array<ScanFilterRule | ScanFilterGroup>;
}

export interface ScanSignalBadge {
  id: string;
  label: string;
  direction: 'bull' | 'bear' | 'neutral';
  status: 'confirmed' | 'developing';
  rule: string;
}

export interface MarketRegimeAssessment {
  regime: MarketRegimeId;
  label: string;
  evidenceScore: number; // 0-100 documented heuristic evidence (NOT probability)
  timeframe: Timeframe;
  calculatedAtMs: number;
  inputsUsed: Record<string, number | string | boolean | null>;
  supportingFactors: string[];
  conflictingFactors: string[];
  explanation: string;
  dataQuality: DataStatusKind;
  isUncertain: boolean;
}

export interface RankingWeights {
  trendStrength: number;
  momentum: number;
  relativeVolume: number;
  volatilityCondition: number;
  breakoutStrength: number;
  liquidity: number;
  spreadTightness: number;
  relativeStrength: number;
  mtfAlignment: number;
  orderFlowConfirmation: number;
  dataQuality: number;
}

export interface RankingProfile {
  id: string;
  name: string;
  description: string;
  weights: RankingWeights;
  preferHighVolatility: boolean;
  isBuiltIn?: boolean;
}

export interface FactorScoreEntry {
  factor: keyof RankingWeights;
  label: string;
  rawScore: number | null; // 0-100, null = missing evidence
  weight: number;
  weightedContribution: number;
  note: string;
}

export interface ScoreExplanation {
  overallScore: number; // 0-100 weighted over available factors
  coveragePct: number; // % of total weight backed by actual data
  factors: FactorScoreEntry[];
  positiveDrivers: string[];
  negativeDrivers: string[];
  missingEvidence: string[];
  limitations: string[];
  disclaimer: string;
}

export interface ScannerResultRow {
  key: string; // `${marketType}:${symbol}`
  metrics: ScannerMetrics;
  regimeAssessment: MarketRegimeAssessment;
  signals: ScanSignalBadge[];
  score: ScoreExplanation;
  matchedFilters: boolean;
  matchedFilterReasons: string[];
  lastUpdatedMs: number;
  error?: string;
  isUnresolved?: boolean;
  unresolvedReason?: string;
}

export type UniverseMode =
  | 'active_market'
  | 'all_crypto_live'
  | 'provider'
  | 'watchlist'
  | 'favorites'
  | 'custom_symbols'
  | 'previous_scan';

export interface ScanDefinition {
  id: string;
  name: string;
  version: number;
  description: string;
  category: 'momentum' | 'volume' | 'volatility' | 'breakout' | 'trend' | 'range' | 'mtf' | 'orderflow' | 'custom';
  universeMode: UniverseMode;
  marketTypes: MarketType[];
  customSymbols: string[];
  watchlistId?: string;
  maxSymbols: number; // resource cap per scan run (0 = All eligible)
  timeframe: Timeframe;
  higherTimeframe: Timeframe | null;
  benchmarkSymbol: string;
  lookbackBars: number;
  loadHistoricalBars: boolean; // false = fast ticker/cache pass, true = fetch klines
  filterGroup: ScanFilterGroup;
  rankingProfileId: string;
  rankingWeights: RankingWeights;
  visibleColumns: string[];
  isTemplate?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BreadthSummary {
  universeLabel: string;
  totalCatalogSymbols: number;
  scannedCount: number;
  availableCount: number;
  unresolvedCount: number;
  withBarHistoryCount: number;
  coveragePct: number;
  advDecSampleCount: number;
  advancingCount: number;
  decliningCount: number;
  unchangedCount: number;
  newHighsCount: number;
  newLowsCount: number;
  ema20AboveCount: number;
  ema20EligibleCount: number;
  ema50AboveCount: number;
  ema50EligibleCount: number;
  ema200AboveCount: number;
  ema200EligibleCount: number;
  pctAboveEma20: number | null;
  pctAboveEma50: number | null;
  pctAboveEma200: number | null;
  atrSampleCount: number;
  relVolSampleCount: number;
  quoteVolSampleCount: number;
  regimeCounts: Record<MarketRegimeId, number>;
  avgAtrPct: number | null;
  avgRelVol: number | null;
  topVolumeSharePct: number | null; // top 5 share of total quote volume
  leaders: Array<{ symbol: string; marketType: MarketType; chgPct: number | null; score: number }>;
  laggards: Array<{ symbol: string; marketType: MarketType; chgPct: number | null; score: number }>;
  byQuoteAsset: Array<{ quote: string; count: number; advPct: number | null }>;
  completenessNote: string;
  warnings: string[];
}

export interface CorrelationPair {
  a: string;
  b: string;
  correlation: number | null;
  rollingCorrelation20: number | null;
  overlappingBars: number;
  sessionWarning: string | null;
}

export interface CorrelationUniverseMeta {
  candidateCount: number;
  eligibleBarCount: number;
  includedCount: number;
  included: Array<{ symbol: string; marketType: string; barCount: number }>;
  excluded: Array<{ symbol: string; marketType: string; reason: string }>;
  timeframe: Timeframe;
  lookbackBars: number;
  minOverlapRequired: number;
}

export interface CorrelationReport {
  pairs: CorrelationPair[];
  universe: CorrelationUniverseMeta;
}

export interface WatchlistRecord {
  id: string;
  name: string;
  items: Array<{ symbol: string; marketType: MarketType; addedAt: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface ScanSnapshotRowCompact {
  key: string;
  symbol: string;
  marketType: MarketType;
  providerId?: ScannerProviderId;
  provenance?: DataProvenanceKind;
  freshnessMs?: number | null;
  dataQualityScore?: number;
  price: number | null;
  change24hPct: number | null;
  relativeVolume: number | null;
  rsi14?: number | null;
  adx14?: number | null;
  atrPct?: number | null;
  relativeStrengthPct?: number | null;
  regime: MarketRegimeId;
  regimeEvidenceScore?: number | null;
  score: number;
  dataStatus: DataStatusKind;
  matched: boolean;
  isUnresolved?: boolean;
}

export interface ScanHistorySnapshot {
  id: string;
  scanId: string;
  scanName: string;
  scanVersion: number;
  engineVersion: string;
  executedAt: string;
  timeframe: Timeframe;
  higherTimeframe: Timeframe | null;
  benchmarkSymbol: string;
  marketTypes: MarketType[];
  universeMode: UniverseMode;
  rankingProfileId?: string;
  totalScanned: number;
  matchedCount: number;
  withBarsCount: number;
  universeCoverage?: {
    totalCatalogCount: number;
    eligibleCount: number;
    unresolvedCount: number;
    coveragePct: number;
  };
  originalRowCount?: number;
  storedRowCount?: number;
  isCompactedSummary?: boolean;
  storageNotice?: string;
  warnings: string[];
  filterSnapshot: ScanFilterGroup;
  rankingWeights: RankingWeights;
  rows: ScanSnapshotRowCompact[];
  fullRows?: ScannerResultRow[];
}

export interface ScanSnapshotDiff {
  newMatches: string[];
  droppedMatches: string[];
  scoreChanges: Array<{ symbol: string; prev: number; next: number; delta: number }>;
  regimeFlips: Array<{ symbol: string; prev: MarketRegimeId; next: MarketRegimeId }>;
  mismatchWarnings: string[];
}

export interface ScannerRunStatus {
  running: boolean;
  progressPct: number;
  completed: number;
  total: number;
  message: string;
  cancelled: boolean;
  lastRunAtMs: number | null;
  lastError: string | null;
  skippedCount: number;
  errorCount: number;
  cachedHitCount: number;
}

export interface ScannerExcludedReasons {
  nonTrading: number;
  unresolved: number;
  duplicate: number;
  cappedByLimit: number;
}

export interface ScannerUnresolvedEntry {
  symbol: string;
  marketType: MarketType;
  reason: string;
}

export interface ScannerRunResult {
  rows: ScannerResultRow[];
  totalCatalogCount: number;
  eligibleCount: number;
  scannedCount: number;
  excludedCount: number;
  excludedReasons: ScannerExcludedReasons;
  unresolvedSymbols: ScannerUnresolvedEntry[];
  coveragePct: number;
  universeLabel: string;
  status: ScannerRunStatus;
}

export interface ScannerStorageWriteResult {
  ok: boolean;
  warning?: string;
  error?: string;
}

export interface ScanSnapshotSaveResult extends ScannerStorageWriteResult {
  snapshots: ScanHistorySnapshot[];
  truncatedRows: number;
  trimmedSnapshots: number;
}
