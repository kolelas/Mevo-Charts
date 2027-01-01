// src/engine/replay/types.ts
// MEVO CHARTS — Batch 9: Historical Market Replay Engine Types

import type {
  Bar,
  ChartAppearancePrefs,
  ChartType,
  ContinuousContractType,
  DrawingObject,
  IndicatorConfig,
  LayoutCount,
  MarketType,
  SeriesType,
  Timeframe,
} from '../../types/mevo';

export const REPLAY_SCHEMA_VERSION = 1;

export interface ReplaySpeedOption {
  label: string;
  intervalMs: number;
  description: string;
}

export const REPLAY_SPEED_OPTIONS: ReplaySpeedOption[] = [
  { label: '0.2×', intervalMs: 2000, description: 'Slow analytical step (1 bar / 2s)' },
  { label: '0.5×', intervalMs: 850, description: 'Deliberate review (1 bar / 0.85s)' },
  { label: '1×', intervalMs: 420, description: 'Standard playback' },
  { label: '2×', intervalMs: 210, description: 'Active review' },
  { label: '5×', intervalMs: 90, description: 'Fast historical scan' },
  { label: '10×', intervalMs: 45, description: 'Rapid review' },
];

export type ReplayMarkerKind =
  | 'trade_entry_long'
  | 'trade_entry_short'
  | 'trade_exit'
  | 'annotation'
  | 'alert_event'
  | 'economic_event'
  | 'structure_obs';

export interface ReplayEventMarker {
  id: string;
  kind: ReplayMarkerKind;
  timestampMs: number;
  price?: number | null;
  symbol: string;
  title: string;
  detail: string;
  sourceId?: string;
  tone: 'gold' | 'emerald' | 'rose' | 'purple' | 'amber' | 'slate';
}

export interface HistoricalGapInterval {
  fromMs: number;
  toMs: number;
  expectedStepMs: number;
  missingBarsEstimate: number;
}

export interface IndicatorWarmupStatus {
  id: string;
  label: string;
  requiredBars: number;
  availableBars: number;
  ready: boolean;
}

export interface ReplaySliceResult {
  visibleBars: Bar[];
  currentIndex: number;
  totalBars: number;
  currentTimestampMs: number | null;
  coverageStartMs: number | null;
  coverageEndMs: number | null;
  hasGapBeforeCurrent: boolean;
  currentGapMs: number;
  isInsufficientData: boolean;
  outOfCoverage: boolean;
  coverageNote: string | null;
}

export interface ReplayDataSourceIdentity {
  providerId: string;
  provider: string;
  exchange: string;
  marketType: MarketType;
  symbol: string;
  timeframe: Timeframe;
  seriesType?: SeriesType;
  contractType?: ContinuousContractType;
  sourceKind: string;
  datasetFingerprint: string;
  coverageStartMs: number | null;
  coverageEndMs: number | null;
  barCount: number;
  missingIntervalsCount: number;
  capturedAtIso: string;
}

export interface ReplayAnnotation {
  id: string;
  timestampMs: number;
  price?: number | null;
  symbol: string;
  timeframe: Timeframe;
  category: 'observation' | 'structure' | 'execution' | 'risk' | 'hypothesis';
  title: string;
  body: string;
  tags: string[];
  createdAt: string;
}

export interface ReplaySessionRecord {
  id: string;
  schemaVersion: number;
  name: string;
  symbol: string;
  exchange: string;
  marketType: MarketType;
  seriesType?: SeriesType;
  contractType?: ContinuousContractType;
  pair?: string;
  timeframe: Timeframe;
  startTimestampMs: number;
  currentTimestampMs: number;
  playbackSpeedMs: number;
  layout: LayoutCount;
  chartType: ChartType;
  chartAppearance?: Partial<ChartAppearancePrefs>;
  logScale: boolean;
  indicators: IndicatorConfig[];
  drawings: DrawingObject[];
  linkedJournalIds: string[];
  annotations: ReplayAnnotation[];
  researchNotes: string;
  dataSource: ReplayDataSourceIdentity;
  missingIntervals: HistoricalGapInterval[];
  tags: string[];
  multiChartSync: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ReplaySessionFilter {
  search: string;
  symbol: string;
  marketType: MarketType | 'ALL';
  timeframe: Timeframe | 'ALL';
  tag: string;
}

export interface ReplayRuntimeState {
  active: boolean;
  playing: boolean;
  sessionId: string | null;
  currentTimestampMs: number | null;
  startTimestampMs: number | null;
  speedMs: number;
  multiChartSync: boolean;
  showMarkers: boolean;
  timezone: string;
}

export interface ReplayInspectionSnapshot {
  status: 'active' | 'inactive' | 'no_history';
  active: boolean;
  playing: boolean;
  currentTimestampMs: number | null;
  currentTimestampIso: string | null;
  formattedTimestamp: string | null;
  timezone: string;
  speedMs: number;
  speedLabel: string;
  activeSessionId: string | null;
  activeSessionName: string | null;
  chart: {
    symbol: string;
    timeframe: Timeframe;
    marketType: MarketType;
    exchange: string | null;
    seriesType: SeriesType | null;
    contractType: ContinuousContractType | null;
  };
  coverage: {
    totalBars: number;
    visibleBars: number;
    currentIndex: number | null;
    coverageStartMs: number | null;
    coverageEndMs: number | null;
    coverageStartIso: string | null;
    coverageEndIso: string | null;
    outOfCoverage: boolean;
    isInsufficientData: boolean;
    coverageNote: string | null;
    hasGapBeforeCurrent: boolean;
    currentGapMs: number | null;
  };
  gaps: {
    count: number;
    truncated: boolean;
    intervals: HistoricalGapInterval[];
  };
  warmup: {
    totalIndicators: number;
    pendingCount: number;
    pendingLabels: string[];
    items: IndicatorWarmupStatus[];
  };
  dataSource: {
    providerId: string | null;
    provider: string | null;
    exchange: string | null;
    sourceKind: string | null;
    datasetFingerprint: string | null;
    missingIntervalsCount: number | null;
    limitations: string[];
  };
  markers: {
    totalPastOnly: number;
    truncated: boolean;
    actualHistoricalCount: number;
    hypotheticalReplayCount: number;
    actualImportedTradesCount: number;
    manualHistoricalTradesCount: number;
    hypotheticalReplayTradesCount: number;
    replayAnnotationsCount: number;
    structureObservationsCount: number;
    historicalAlertsCount: number;
    historicalEconomicEventsCount: number;
    verifiedExchangeHistoryCount: number;
    items: ReplayEventMarker[];
  };
  annotationsPastCount: number;
  supportedSpeedsMs: number[];
  noLookAheadEnforced: boolean;
  researchOnlyNote: string;
}

