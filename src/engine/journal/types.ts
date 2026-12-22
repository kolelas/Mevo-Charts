// src/engine/journal/types.ts
// MEVO CHARTS — Batch 9: Professional Trading Journal & Research Analysis Types

import type { MarketType, Timeframe } from '../../types/mevo';

export const JOURNAL_SCHEMA_VERSION = 1;

export type TradeClassification =
  | 'actual_imported'       // Verified/imported actual broker/exchange trade record
  | 'manual_historical'     // Manually entered historical trade record
  | 'hypothetical_replay'   // Hypothetical trade recorded during historical replay
  | 'research_observation'; // Research-only chart/market observation (no execution claim)

export type TradeLifecycleStatus =
  | 'planned'
  | 'open'
  | 'partially_closed'
  | 'closed'
  | 'cancelled';

export type TradeDirection = 'long' | 'short';

export type TradeOutcome = 'win' | 'loss' | 'break_even' | 'open' | 'cancelled';

export interface TradeFillLeg {
  id: string;
  side: 'entry' | 'exit';
  timestampMs: number;
  price: number;
  quantity: number;
  fee: number;
  funding?: number;
  note?: string;
}

export interface TradeRevisionEntry {
  timestamp: string;
  summary: string;
  previous: {
    status: TradeLifecycleStatus;
    entryPrice: number;
    exitPrice?: number;
    positionSize: number;
    remainingSize: number;
    realizedPnl: number;
    stopLoss?: number;
    takeProfit?: number;
  };
}

export interface JournalAnnotationFields {
  preTradeThesis: string;
  entryReasoning: string;
  riskAssessment: string;
  exitReasoning: string;
  postTradeReview: string;
  lessonsLearned: string;
  mistakesAndRuleViolations: string;
  chartSnapshotDataUrl?: string;
}

export interface JournalTradeRecord {
  id: string;
  schemaVersion: number;
  classification: TradeClassification;
  status: TradeLifecycleStatus;
  outcome: TradeOutcome;

  symbol: string;
  exchange: string;
  marketType: MarketType;
  direction: TradeDirection;
  timeframe: Timeframe;

  entryTimestampMs: number;
  entryPrice: number;
  exitTimestampMs?: number;
  exitPrice?: number;

  positionSize: number;
  remainingSize: number;
  stopLoss?: number;
  takeProfit?: number;
  fees: number;
  fundingCost: number;

  grossPnl: number;
  realizedPnl: number;
  unrealizedPnl?: number;
  plannedRR?: number;
  realizedRMultiple?: number;
  holdingTimeMs?: number;

  strategyName: string;
  setupCategory: string;
  marketRegime: string;
  customCategory?: string;
  tags: string[];

  replaySessionId?: string;
  linkedQuantRunId?: string;
  externalTradeId?: string;
  importBatchId?: string;

  fills: TradeFillLeg[];
  annotations: JournalAnnotationFields;
  revisionHistory: TradeRevisionEntry[];

  createdAt: string;
  updatedAt: string;
}

export type JournalNoteTargetType =
  | 'replay_session'
  | 'symbol'
  | 'strategy'
  | 'market_event'
  | 'chart_timestamp'
  | 'general';

export interface JournalStandaloneNote {
  id: string;
  schemaVersion: number;
  targetType: JournalNoteTargetType;
  targetRef: string;
  timestampMs?: number;
  title: string;
  body: string;
  category: string;
  tags: string[];
  isAiDraft?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type JournalGroupBy = 'none' | 'strategy' | 'symbol' | 'marketType' | 'setupCategory';

export type JournalSortBy =
  | 'entryTimestampMs'
  | 'realizedPnl'
  | 'realizedRMultiple'
  | 'symbol'
  | 'holdingTimeMs';

export interface JournalFilterState {
  search: string;
  classifications: TradeClassification[];
  includeMixedPerformance: boolean;
  statuses: TradeLifecycleStatus[];
  direction: 'ALL' | TradeDirection;
  outcome: 'ALL' | TradeOutcome;
  symbol: string;
  strategy: string;
  setup: string;
  regime: string;
  timeframe: 'ALL' | Timeframe;
  tag: string;
  dateFrom?: string;
  dateTo?: string;
  groupBy: JournalGroupBy;
  sortBy: JournalSortBy;
  sortDir: 'asc' | 'desc';
}

export interface AnalyticsBucket {
  key: string;
  trades: number;
  wins: number;
  losses: number;
  breakEven: number;
  winRatePct: number | null;
  netPnl: number;
  grossProfit: number;
  grossLoss: number;
  profitFactor: number | null;
  avgR: number | null;
}

export interface EquityPoint {
  index: number;
  timestampMs: number;
  tradeId: string;
  symbol: string;
  pnl: number;
  cumulativePnl: number;
  drawdown: number;
  drawdownPct: number | null;
}

export interface DailyCalendarCell {
  dateKey: string; // YYYY-MM-DD
  trades: number;
  wins: number;
  losses: number;
  netPnl: number;
}

export interface JournalAnalyticsReport {
  sampleSize: number;
  closedCount: number;
  openCount: number;
  plannedCount: number;
  cancelledCount: number;
  observationCount: number;
  classificationsIncluded: TradeClassification[];
  isMixedActualAndHypothetical: boolean;
  insufficientDataWarning: string | null;

  winningTrades: number;
  losingTrades: number;
  breakEvenTrades: number;
  winRatePct: number | null;
  grossProfit: number;
  grossLoss: number;
  netRealizedPnl: number;
  totalUnrealizedPnl: number;
  totalFees: number;
  totalFunding: number;

  avgWin: number | null;
  avgLoss: number | null;
  avgPlannedRR: number | null;
  avgRealizedR: number | null;
  profitFactor: number | null;
  expectancy: number | null;
  maxDrawdown: number | null;
  avgHoldingTimeMs: number | null;
  maxConsecutiveWins: number;
  maxConsecutiveLosses: number;

  equityCurve: EquityPoint[];
  monthlyPerformance: AnalyticsBucket[];
  dailyCalendar: DailyCalendarCell[];
  pnlDistribution: Array<{ label: string; count: number; isPositive: boolean }>;

  bySymbol: AnalyticsBucket[];
  byTimeframe: AnalyticsBucket[];
  byStrategy: AnalyticsBucket[];
  byRegime: AnalyticsBucket[];
  byWeekday: AnalyticsBucket[];
  byHourUtc: AnalyticsBucket[];
  bySetup: AnalyticsBucket[];
}

export interface ResearchComparisonGroup {
  label: string;
  subtitle: string;
  classificationNote: string;
  analytics: JournalAnalyticsReport;
  tradeIds: string[];
}

export interface ResearchComparisonReport {
  id: string;
  generatedAtIso: string;
  title: string;
  dimension: 'replay_sessions' | 'strategies' | 'timeframes' | 'regimes' | 'periods' | 'actual_vs_hypothetical';
  groups: ResearchComparisonGroup[];
  limitations: string[];
  containsHypothetical: boolean;
}
