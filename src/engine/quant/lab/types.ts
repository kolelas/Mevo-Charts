/**
 * MEVO Charts — Batch 5: Universal Quant Research Lab Type System
 *
 * Strategy-agnostic representation for rules, execution costs, risk management,
 * historical backtesting, walk-forward optimization, general-purpose optimization,
 * Monte Carlo robustness, multi-instrument portfolios, and reproducible run logs.
 */

import type { Bar, MarketType, Timeframe } from '../../../types/mevo';

export const QUANT_ENGINE_VERSION = '5.1.0';

export type ResearchJobStatus =
  | 'idle'
  | 'queued'
  | 'running'
  | 'cancelling'
  | 'cancelled'
  | 'completed'
  | 'failed';

export type DataSourceKind =
  | 'live'
  | 'delayed'
  | 'historical'
  | 'cached'
  | 'imported'
  | 'synthetic'
  | 'demo'
  | 'unknown';

export type GapFillPolicy = 'realistic_gap_open' | 'trigger_price_assumed';

export type PriceField =
  | 'open'
  | 'high'
  | 'low'
  | 'close'
  | 'hl2'
  | 'hlc3'
  | 'ohlc4'
  | 'volume'
  | 'range'
  | 'body'
  | 'upper_wick'
  | 'lower_wick';

export type IndicatorId =
  | 'ema'
  | 'sma'
  | 'wma'
  | 'hma'
  | 'kama'
  | 'rsi'
  | 'atr'
  | 'bb'
  | 'kc'
  | 'dc'
  | 'macd'
  | 'adx'
  | 'supertrend'
  | 'stoch'
  | 'cci'
  | 'mfi'
  | 'obv'
  | 'vwap'
  | 'avwap'
  | 'roc'
  | 'stdev'
  | 'highest'
  | 'lowest';

export type ComparisonOp =
  | '>'
  | '>='
  | '<'
  | '<='
  | '=='
  | '!='
  | 'crosses_above'
  | 'crosses_below'
  | 'rising'
  | 'falling';

export type LogicalOp = 'AND' | 'OR';

export type DirectionMode = 'both' | 'long' | 'short';

export type OrderType = 'market' | 'limit' | 'stop';

export type IntrabarPolicy =
  | 'conservative_sl_first'
  | 'optimistic_tp_first'
  | 'ohlc_path_heuristic';

export type CostProvenance = 'provider' | 'user' | 'estimated';

export type MarketRegimeLabel =
  | 'trending_up'
  | 'trending_down'
  | 'ranging'
  | 'high_vol'
  | 'low_vol';

export type SessionBucket = 'asia' | 'london' | 'ny' | 'overlap' | 'off_hours';

export interface StrategyParamDef {
  id: string;
  label: string;
  type: 'int' | 'float';
  value: number;
  min: number;
  max: number;
  step: number;
  description?: string;
}

export interface OperandRef {
  kind: 'price' | 'indicator' | 'literal' | 'param' | 'mevo_script';
  /** Price field when kind === 'price' */
  priceField?: PriceField;
  /** Built-in indicator id when kind === 'indicator' */
  indicatorId?: IndicatorId;
  /** Output line key for multi-output indicators (e.g. mid/up/dn, macd/sig/hist, adx/pdi/mdi, st/dir, vwap/upper1/lower1) */
  output?: string;
  /** Numeric period or param link (e.g. { paramId: 'fastLen' }) */
  period?: number;
  periodParamId?: string;
  /** Secondary multiplier/parameter (e.g. BB std mult, KC mult, Supertrend mult) */
  mult?: number;
  multParamId?: string;
  /** Constant numeric value when kind === 'literal' */
  literalValue?: number;
  /** Parameter id when kind === 'param' */
  paramId?: string;
  /** MEVO Script library ID when kind === 'mevo_script' */
  scriptId?: string;
  /** Plot index/title within MEVO Script result */
  scriptPlotIdx?: number;
  /** Causal bar lag offset >= 0 (0 = current closed bar, 1 = prior bar, etc.) */
  offset?: number;
  /** Optional higher timeframe reference (causal closed-bar aligned) */
  timeframe?: Timeframe;
  /** Optional secondary instrument reference (causal as-of aligned) */
  symbol?: string;
}

export interface RuleCondition {
  kind: 'condition';
  id: string;
  label?: string;
  left: OperandRef;
  op: ComparisonOp;
  right: OperandRef;
}

export interface ConditionGroup {
  kind: 'group';
  id: string;
  logic: LogicalOp;
  negate?: boolean;
  items: Array<RuleCondition | ConditionGroup>;
}

export interface PartialExitLevel {
  id: string;
  triggerType: 'rr' | 'pct';
  triggerValue: number;
  closePct: number; // 0..100 of initial position
}

export interface ExitConfig {
  stopLossType: 'none' | 'fixed_pct' | 'atr_mult';
  stopLossValue: number;
  stopLossParamId?: string;
  atrPeriod: number;
  takeProfitType: 'none' | 'fixed_pct' | 'rr_mult' | 'atr_mult';
  takeProfitValue: number;
  takeProfitParamId?: string;
  trailingStopType: 'none' | 'fixed_pct' | 'atr_mult';
  trailingStopValue: number;
  breakEvenEnabled: boolean;
  breakEvenTriggerR: number;
  breakEvenOffsetBps: number;
  partialExits: PartialExitLevel[];
  maxHoldBars: number | null; // null = disabled
  exitOnOppositeSignal: boolean;
  reverseOnOppositeSignal: boolean;
}

export interface OrderExecutionConfig {
  entryOrderType: OrderType;
  /** Offset from reference close for limit/stop orders in bps */
  entryOffsetBps: number;
  /** Pending order expiration in bars */
  orderExpiryBars: number;
}

export type PositionSizingMode =
  | 'fixed_qty'
  | 'fixed_cash_risk'
  | 'pct_equity_risk'
  | 'stop_distance'
  | 'volatility_atr';

export interface RiskConfig {
  sizingMode: PositionSizingMode;
  fixedQty: number;
  fixedCashRisk: number;
  pctEquityRisk: number; // e.g. 1.0 = 1% equity risked per trade
  volatilityTargetPct: number; // used when sizingMode === 'volatility_atr'
  maxPositionExposurePct: number; // max notional % of equity per position
  maxConcurrentPositions: number;
  maxPortfolioExposurePct: number; // max total notional % of equity
  maxDailyLossPct: number | null; // null = disabled
  maxDrawdownPct: number | null; // null = disabled (circuit breaker)
  leverage: number;
  allowPyramiding: boolean;
}

export interface SessionFilterConfig {
  enabled: boolean;
  allowedSessions: SessionBucket[];
  allowedDaysUtc: number[]; // 0=Sun..6=Sat
  startHourUtc: number; // 0..23
  endHourUtc: number; // 0..23
}

export interface RegimeFilterConfig {
  enabled: boolean;
  allowedRegimes: MarketRegimeLabel[];
}

export interface StrategyDefinition {
  id: string;
  name: string;
  version: number;
  description: string;
  category: 'trend' | 'mean_reversion' | 'breakout' | 'momentum' | 'hybrid' | 'custom_script';
  tags: string[];
  directionMode: DirectionMode;
  entryLong: ConditionGroup;
  entryShort: ConditionGroup;
  exitLong: ConditionGroup;
  exitShort: ConditionGroup;
  exits: ExitConfig;
  orders: OrderExecutionConfig;
  risk: RiskConfig;
  sessionFilter: SessionFilterConfig;
  regimeFilter: RegimeFilterConfig;
  parameters: StrategyParamDef[];
  isPreset?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ExecutionCostModel {
  id: string;
  label: string;
  marketType: MarketType;
  spreadBps: number;
  commissionMakerBps: number;
  commissionTakerBps: number;
  slippageBps: number;
  exchangeFeeBps: number;
  fundingRateBpsPer8h: number; // positive = longs pay shorts
  borrowRateAnnualPct: number; // short borrow fee annualized
  contractMultiplier: number;
  tickSize: number;
  minLotSize: number;
  lotStepSize: number;
  maxPositionNotional: number | null;
  maxVolumeParticipationPct: number | null; // e.g. 5 = max 5% of bar volume per fill
  marginMode: 'spot' | 'cross' | 'isolated';
  provenance: {
    spread: CostProvenance;
    commission: CostProvenance;
    slippage: CostProvenance;
    funding: CostProvenance;
    contractSpec: CostProvenance;
  };
  notes?: string;
}

export interface BacktestDatasetInfo {
  symbol: string;
  marketType: MarketType;
  timeframe: Timeframe;
  provider: string;
  providerId?: string;
  sourceKind?: DataSourceKind;
  quoteAsset?: string;
  dataFingerprint?: string;
  barCount: number;
  closedBarCount: number;
  startTs: number | null;
  endTs: number | null;
  missingBarCount: number;
  completenessPct?: number | null;
  freshnessAgeMs?: number | null;
  freshnessLabel: string;
  secondarySymbols?: string[];
  secondaryTimeframes?: Timeframe[];
}

export interface BacktestRunConfig {
  startingCapital: number;
  intrabarPolicy: IntrabarPolicy;
  costModel: ExecutionCostModel;
  paramOverrides?: Record<string, number>;
  startIdx?: number;
  endIdx?: number;
  /** Optional external datasets for multi-instrument rule conditions */
  secondaryBarsBySymbol?: Record<string, Bar[]>;
  /** Optional MEVO Script source map keyed by scriptId */
  scriptSourcesById?: Record<string, { name: string; source: string; inputs?: Record<string, number | string | boolean> }>;
  /** Optional slice override flags used by walk-forward & optimizer */
  suppressDiagnostics?: boolean;
  /** Optional symbol/timeframe labels for provenance */
  symbol?: string;
  timeframe?: Timeframe;
  provider?: string;
  providerId?: string;
  sourceKind?: DataSourceKind;
  quoteAsset?: string;
  freshnessAgeMs?: number | null;
  freshnessLabel?: string;
  /** Gap handling policy for pending stop/limit entries & SL/TP exits */
  gapFillPolicy?: GapFillPolicy;
  /** Strategy identifier for portfolio attribution */
  strategyId?: string;
  strategyName?: string;
  /** Optional funding rate series or user constant */
  useActualFundingRate?: number | null;
  /** Optional deterministic trade/slippage multipliers for Monte Carlo perturbation */
  costMultiplier?: number;
  slippageMultiplier?: number;
  /** Optional dataset metadata override */
  dataFingerprint?: string;
}

export interface PartialFillEvent {
  barIdx: number;
  ts: number;
  price: number;
  qty: number;
  reason: 'entry' | 'partial_tp' | 'exit' | 'reversal' | 'stop_loss' | 'take_profit' | 'trailing_stop' | 'break_even' | 'time_stop' | 'signal_exit' | 'end_of_test';
  fee: number;
  slippageCost: number;
  triggerPrice?: number;
  gapAdjusted?: boolean;
  requestedQty?: number;
  availableQty?: number;
  remainingQty?: number;
  unfilledQty?: number;
  cancelledQty?: number;
  isPartialFill?: boolean;
}

export interface SimulatedTrade {
  id: number;
  strategyId: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  entryIdx: number;
  exitIdx: number;
  entryTs: number;
  exitTs: number;
  entryPx: number;
  exitPx: number;
  qty: number;
  initialNotional: number;
  grossPnl: number;
  netPnl: number;
  netReturnPct: number;
  rMultiple: number;
  fees: number;
  slippageCost: number;
  fundingCost: number;
  borrowCost: number;
  holdingBars: number;
  holdingHours: number;
  exitReason: PartialFillEvent['reason'];
  regimeAtEntry: MarketRegimeLabel;
  sessionAtEntry: SessionBucket;
  wasPartialExit: boolean;
  partialFills: PartialFillEvent[];
  maePct: number; // Maximum Adverse Excursion %
  mfePct: number; // Maximum Favorable Excursion %
  orderType: OrderType;
}

export interface RiskDecisionRecord {
  barIdx: number;
  ts: number;
  symbol: string;
  side: 'LONG' | 'SHORT';
  approved: boolean;
  reason: string;
  requestedQty: number;
  approvedQty: number;
  availableQty?: number;
  filledQty?: number;
  remainingQty?: number;
  unfilledQty?: number;
  cancelledQty?: number;
  isPartialFill?: boolean;
  partialFillNote?: string;
  equityAtCheck: number;
}

export interface EquityPoint {
  barIdx: number;
  ts: number;
  equity: number;
  balance: number;
  drawdownPct: number;
  exposurePct: number;
  openPositions: number;
}

export interface BreakdownRow {
  key: string;
  label: string;
  trades: number;
  winRatePct: number;
  netPnl: number;
  avgReturnPct: number;
  profitFactor: number | null;
  expectancyR: number;
  insufficientSample: boolean;
}

export interface DirectionStats {
  trades: number;
  winRatePct: number;
  netPnl: number;
  grossProfit: number;
  grossLoss: number;
  profitFactor: number | null;
  avgWin: number;
  avgLoss: number;
  expectancy: number;
  expectancyR: number;
}

export interface MonthlyReturnCell {
  year: number;
  month: number; // 1..12
  returnPct: number;
  netPnl: number;
  trades: number;
  startEquity?: number;
  endEquity?: number;
  cashFlow?: number;
  isIncompletePeriod?: boolean;
  startTs?: number;
  endTs?: number;
}

export interface HistogramBin {
  label: string;
  min: number;
  max: number;
  count: number;
}

export interface PerformanceReport {
  startingCapital: number;
  endingEquity: number;
  netProfit: number;
  grossProfit: number;
  grossLoss: number;
  netReturnPct: number;
  cumulativeReturnPct?: number;
  cagrPct: number | null;
  cagrNote: string;
  profitFactor: number | null;
  winRatePct: number;
  avgWin: number;
  avgLoss: number;
  payoffRatio: number | null;
  expectancy: number;
  expectancyR: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  breakevenTrades: number;
  avgHoldingBars: number;
  avgHoldingHours: number;
  maxDrawdownPct: number;
  maxDrawdownCash: number;
  recoveryFactor: number | null;
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  calmarRatio: number | null;
  maxConsecutiveWins: number;
  maxConsecutiveLosses: number;
  avgExposurePct: number;
  maxExposurePct: number;
  totalFees: number;
  totalSlippage: number;
  totalFunding: number;
  totalBorrow: number;
  rejectedOrdersCount: number;
  gapAdjustedFillCount?: number;
  partialFillCount?: number;
  unfilledOrderCount?: number;
  longStats: DirectionStats;
  shortStats: DirectionStats;
  equityCurve: EquityPoint[];
  monthlyReturns: MonthlyReturnCell[];
  yearlyReturns: Array<{
    year: number;
    returnPct: number;
    netPnl: number;
    trades: number;
    startEquity?: number;
    endEquity?: number;
    cashFlow?: number;
    isIncompletePeriod?: boolean;
  }>;
  returnHistogram: HistogramBin[];
  breakdowns: {
    bySession: BreakdownRow[];
    byDayOfWeek: BreakdownRow[];
    byHour: BreakdownRow[];
    byMonth: BreakdownRow[];
    byRegime: BreakdownRow[];
    byInstrument: BreakdownRow[];
    byDirection: BreakdownRow[];
  };
  insufficientSampleFlags: string[];
  trades: SimulatedTrade[];
  riskDecisions: RiskDecisionRecord[];
  intrabarPolicy: IntrabarPolicy;
  gapFillPolicy?: GapFillPolicy;
  costModelSnapshot?: ExecutionCostModel | null;
  riskConfigSnapshot?: RiskConfig | null;
  limitations: string[];
  datasetInfo: BacktestDatasetInfo;
  cancelled?: boolean;
  barsProcessed?: number;
  barsTotal?: number;
}

export type OptimizationMethod =
  | 'grid'
  | 'random'
  | 'coarse_to_fine'
  | 'genetic'
  | 'bayesian';

export type OptimizationObjective =
  | 'net_profit'
  | 'net_return_pct'
  | 'profit_factor'
  | 'sharpe_ratio'
  | 'sortino_ratio'
  | 'calmar_ratio'
  | 'expectancy'
  | 'drawdown_adjusted_return'
  | 'custom_weighted';

export interface ParamSearchSpec {
  paramId: string;
  label: string;
  min: number;
  max: number;
  step: number;
  enabled: boolean;
  /** Optional explicit allowed discrete values */
  allowedValues?: number[];
}

export interface CustomObjectiveWeights {
  returnWeight: number;
  profitFactorWeight: number;
  sharpeWeight: number;
  drawdownPenaltyWeight: number;
  minTradesRequired: number;
}

export interface OptimizerConfig {
  method: OptimizationMethod;
  objective: OptimizationObjective;
  customWeights?: CustomObjectiveWeights;
  paramSpecs: ParamSearchSpec[];
  maxEvaluations: number;
  maxDurationMs: number;
  seed: number;
  /** Population & generations for genetic optimization */
  populationSize?: number;
  generations?: number;
  /** Fraction of bars reserved as untouched OOS holdout when running standalone optimizer */
  holdoutRatio?: number;
}

export interface OptimizerCandidateResult {
  rank: number;
  params: Record<string, number>;
  objectiveScore: number;
  inSampleReturnPct: number;
  inSampleNetProfit: number;
  inSampleTrades: number;
  inSampleProfitFactor: number | null;
  inSampleSharpe: number | null;
  inSampleMaxDdPct: number;
  oosReturnPct: number | null;
  oosTrades: number | null;
  oosSharpe: number | null;
  oosMaxDdPct: number | null;
  stabilityScore: number | null;
}

export interface ParameterSensitivityPoint {
  paramId: string;
  value: number;
  avgScore: number;
  bestScore: number;
  count: number;
}

export interface OptimizationSurface2D {
  xParamId: string;
  yParamId: string;
  xValues: number[];
  yValues: number[];
  scores: Array<Array<number | null>>; // [yIdx][xIdx]
}

export interface OptimizerReport {
  method: OptimizationMethod;
  objective: OptimizationObjective;
  evaluationsCompleted: number;
  elapsedMs: number;
  cancelled: boolean;
  interruptedReason: string | null;
  totalSpaceHint: number | null;
  candidates: OptimizerCandidateResult[];
  sensitivity: Record<string, ParameterSensitivityPoint[]>;
  surface2D: OptimizationSurface2D | null;
  holdoutRange: { startTs: number; endTs: number; barCount: number } | null;
  inSampleRange: { startTs: number; endTs: number; barCount: number };
  limitations: string[];
}

export interface WalkForwardConfig {
  windowMode: 'rolling' | 'anchored';
  folds: number;
  trainRatio: number; // e.g. 0.65
  validationRatio: number; // e.g. 0.15 (0 = disabled)
  optimizeInSample: boolean;
  optimizerMethod: OptimizationMethod;
  objective: OptimizationObjective;
  paramSpecs: ParamSearchSpec[];
  maxEvalsPerFold: number;
  seed: number;
}

export interface WalkForwardFoldResult {
  fold: number;
  trainStartIdx: number;
  trainEndIdx: number;
  valStartIdx: number | null;
  valEndIdx: number | null;
  testStartIdx: number;
  testEndIdx: number;
  trainStartTs: number;
  trainEndTs: number;
  valStartTs: number | null;
  valEndTs: number | null;
  testStartTs: number;
  testEndTs: number;
  selectedParams: Record<string, number>;
  trainReturnPct: number;
  trainTrades: number;
  valReturnPct: number | null;
  valTrades: number | null;
  testReturnPct: number;
  testTrades: number;
  testWinRatePct: number;
  testMaxDdPct: number;
  testProfitFactor: number | null;
  testSharpe: number | null;
}

export interface ParameterStabilityEntry {
  paramId: string;
  label: string;
  values: number[];
  mean: number;
  std: number;
  cv: number | null;
  min: number;
  max: number;
}

export interface WalkForwardReport {
  mode: 'walk-forward-optimization' | 'fixed-parameter-walk-forward';
  windowMode: 'rolling' | 'anchored';
  folds: WalkForwardFoldResult[];
  combinedOosReport: PerformanceReport;
  parameterStability: ParameterStabilityEntry[];
  oosConsistencyPct: number; // % of folds with positive OOS return
  avgIsVsOosDegradationPct: number | null;
  overfitWarning: boolean;
  methodologyNote: string;
  limitations: string[];
  cancelled?: boolean;
  requestedFolds?: number;
  completedFolds?: number;
}

export type MonteCarloMethod =
  | 'resample'
  | 'block_bootstrap'
  | 'shuffle'
  | 'cost_slippage_perturbation'
  | 'parameter_perturbation';

export interface MonteCarloConfig {
  method: MonteCarloMethod;
  iterations: number;
  seed: number;
  blockSize: number; // for block_bootstrap
  costPerturbPct: number; // ±% range for cost perturbation
  slippagePerturbPct: number; // ±% range for slippage perturbation
  paramPerturbPct: number; // ±% range for parameter perturbation
  ruinDrawdownPct: number; // e.g. 50 = ruin if drawdown hits 50%
}

export interface PercentileStats {
  p5: number;
  p25: number;
  p50: number;
  p75: number;
  p95: number;
  mean: number;
  min: number;
  max: number;
}

export interface MonteCarloReport {
  method: MonteCarloMethod;
  seed: number;
  iterationsCompleted: number;
  baselineTrades: number;
  baselineReturnPct: number;
  baselineMaxDdPct: number;
  returnPctStats: PercentileStats;
  endingEquityStats: PercentileStats;
  maxDrawdownPctStats: PercentileStats;
  sharpeStats: PercentileStats | null;
  riskOfRuinPct: number;
  probabilityPositivePct: number;
  returnHistogram: HistogramBin[];
  drawdownHistogram: HistogramBin[];
  /** Subset of simulated equity curves (normalized to starting capital) for fan visualization */
  samplePaths: number[][];
  assumptions: string[];
  limitations: string[];
  cancelled?: boolean;
  requestedIterations?: number;
}

export interface PortfolioAllocation {
  id: string;
  strategyId: string;
  symbol: string;
  marketType: MarketType;
  timeframe: Timeframe;
  capitalWeightPct: number; // relative weight normalized across allocations
  enabled: boolean;
}

export interface PortfolioRiskConfig {
  maxCombinedExposurePct: number;
  maxConcurrentPositions: number;
  maxLeverage: number;
  maxDailyLossPct: number | null;
  maxDrawdownPct: number | null;
  baseCurrency: string;
}

export interface PortfolioMemberResult {
  allocationId: string;
  strategyId: string;
  strategyName: string;
  symbol: string;
  marketType: MarketType;
  timeframe: Timeframe;
  quoteAsset: string;
  allocatedCapital: number;
  report: PerformanceReport;
  contributionPnl: number;
  contributionPct: number;
  standaloneReturnPct?: number;
  rejectedByPortfolioRisk?: number;
  fxStatus?: 'base' | 'aligned' | 'missing' | 'stale';
  fxDetail?: string;
  liveSizedTradesCount?: number;
}

export interface CorrelationEntry {
  a: string;
  b: string;
  correlation: number | null;
  overlappingBars: number;
}

export interface PortfolioReport {
  startingCapital: number;
  endingEquity: number;
  netProfit: number;
  netReturnPct: number;
  maxDrawdownPct: number;
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  members: PortfolioMemberResult[];
  combinedCurve: EquityPoint[];
  correlations: CorrelationEntry[];
  alignmentSummary: {
    totalTimestamps: number;
    fullyCoveredTimestamps: number;
    partialTimestamps: number;
    missingObservationsNote: string;
  };
  sharedAccountMode?: boolean;
  portfolioRiskConfig?: PortfolioRiskConfig;
  peakLeverageUsed?: number;
  maxMarginUtilizationPct?: number;
  portfolioRejectedCount?: number;
  portfolioRiskDecisions?: RiskDecisionRecord[];
  fxStatus?: 'single_currency' | 'aligned' | 'blocked' | 'mixed_nominal' | 'unavailable';
  fxNotes?: string[];
  currencyWarnings: string[];
  limitations: string[];
  cancelled?: boolean;
  combinedTotalsValid?: boolean;
  blockedReasons?: string[];
  fxAffectedSymbols?: string[];
  liveDynamicSizingEnabled?: boolean;
}

export type ComparisonVerdict =
  | 'directly_comparable'
  | 'comparable_with_warnings'
  | 'not_directly_comparable';

export interface ComparisonCompatibilityReport {
  verdict: ComparisonVerdict;
  materialDifferences: string[];
  minorDifferences: string[];
  summary: string;
}

export interface StrategyComparisonItem {
  id: string;
  strategyId: string;
  strategyName: string;
  strategyVersion: number;
  report: PerformanceReport;
  datasetKey: string;
  assumptionsKey: string;
  costModel?: ExecutionCostModel | null;
  riskConfig?: RiskConfig | null;
  parameters?: Record<string, number>;
}

export type ResearchRunStatus = 'completed' | 'cancelled' | 'partially_completed' | 'failed';

export interface ResearchRunRecord {
  id: string;
  label: string;
  runType: 'backtest' | 'walk_forward' | 'optimizer' | 'monte_carlo' | 'portfolio';
  status?: ResearchRunStatus;
  cancelled?: boolean;
  isPartial?: boolean;
  completenessSummary?: string;
  engineVersion: string;
  runTimestamp: string;
  strategySnapshot: StrategyDefinition | null;
  parameters: Record<string, number>;
  datasetInfo: BacktestDatasetInfo | null;
  datasetFingerprint?: string;
  startingCapital: number;
  intrabarPolicy: IntrabarPolicy;
  gapFillPolicy?: GapFillPolicy;
  costModel: ExecutionCostModel | null;
  riskConfig: RiskConfig | null;
  mcSeed?: number;
  optimizerConfig?: OptimizerConfig;
  walkForwardConfig?: WalkForwardConfig;
  report?: PerformanceReport;
  walkForwardReport?: WalkForwardReport;
  optimizerReport?: OptimizerReport;
  monteCarloReport?: MonteCarloReport;
  portfolioReport?: PortfolioReport;
  isCompactedSummary?: boolean;
  storageNotice?: string;
  archivedCounts?: {
    trades: number;
    storedTrades: number;
    equityPoints: number;
    storedEquityPoints: number;
    riskDecisions: number;
    storedRiskDecisions: number;
    folds?: number;
    storedFolds?: number;
    samplePaths?: number;
    storedSamplePaths?: number;
    samplePathPoints?: number;
    storedSamplePathPoints?: number;
    memberEquityPoints?: number;
    storedMemberEquityPoints?: number;
    memberRiskDecisions?: number;
    storedMemberRiskDecisions?: number;
    candidates?: number;
    storedCandidates?: number;
  };
  limitations: string[];
}
