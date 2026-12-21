import type {
  DataProvenanceKind,
  MarketDataProviderId,
  MarketType,
  Timeframe,
} from '../../types/mevo';

export const ALERT_SCHEMA_VERSION = 2;

export type AlertStatus = 'active' | 'triggered' | 'paused' | 'expired' | 'cancelled';

export type AlertPriority = 'low' | 'medium' | 'high' | 'critical';

export type AlertFrequencyMode = 'once' | 'every_bar_close' | 'cooldown' | 'recurring_rearm';

export type AlertEvalTiming = 'closed_bar' | 'intrabar';

export type AlertTargetMode = 'single' | 'multi_symbol' | 'watchlist';

export type AlertCategory = 'price' | 'indicator' | 'structure' | 'volume';

export type AlertConditionId =
  // Price
  | 'price_above'
  | 'price_below'
  | 'price_cross_above'
  | 'price_cross_below'
  | 'pct_change_above'
  | 'pct_change_below'
  | 'new_high_n'
  | 'new_low_n'
  | 'range_breakout_up'
  | 'range_breakout_down'
  // Indicator
  | 'rsi_above'
  | 'rsi_below'
  | 'rsi_cross_above'
  | 'rsi_cross_below'
  | 'ema_cross_above'
  | 'ema_cross_below'
  | 'price_cross_above_ema'
  | 'price_cross_below_ema'
  | 'macd_cross_up'
  | 'macd_cross_down'
  | 'macd_hist_positive'
  | 'macd_hist_negative'
  | 'bb_break_upper'
  | 'bb_break_lower'
  | 'vwap_cross_above'
  | 'vwap_cross_below'
  | 'vwap_above'
  | 'vwap_below'
  | 'supertrend_flip_bull'
  | 'supertrend_flip_bear'
  | 'adx_above'
  | 'mfi_above'
  | 'mfi_below'
  | 'cci_above'
  | 'cci_below'
  | 'stoch_cross_up'
  | 'stoch_cross_down'
  | 'atr_above'
  // Market Structure
  | 'bos_bullish'
  | 'bos_bearish'
  | 'choch_bullish'
  | 'choch_bearish'
  | 'mss_bullish'
  | 'mss_bearish'
  | 'liquidity_sweep_high'
  | 'liquidity_sweep_low'
  | 'zone_breakout_resistance'
  | 'zone_breakdown_support'
  | 'fvg_bullish_created'
  | 'fvg_bearish_created'
  // Volume & Volatility
  | 'volume_spike_mult'
  | 'rel_volume_above'
  | 'atr_pct_above';

export interface AlertConditionMetadata {
  id: AlertConditionId;
  category: AlertCategory;
  label: string;
  shortLabel: string;
  description: string;
  isEdgeTrigger: boolean;
  needsThreshold: boolean;
  thresholdLabel?: string;
  defaultThreshold?: number;
  minThreshold?: number;
  maxThreshold?: number;
  needsPeriod: boolean;
  periodLabel?: string;
  defaultPeriod?: number;
  needsFastSlow?: boolean;
  defaultFastPeriod?: number;
  defaultSlowPeriod?: number;
  needsMultiplier?: boolean;
  multiplierLabel?: string;
  defaultMultiplier?: number;
  needsLookback?: boolean;
  lookbackLabel?: string;
  defaultLookback?: number;
  minBarsRequired: number;
}

export interface AlertTargetSymbol {
  symbol: string;
  marketType: MarketType;
}

export interface AlertTargetSpec {
  mode: AlertTargetMode;
  symbol: string;
  marketType: MarketType;
  symbols?: AlertTargetSymbol[];
  watchlistId?: string;
  watchlistName?: string;
}

export interface AlertConditionLeaf {
  id: string;
  kind: 'condition';
  category: AlertCategory;
  conditionId: AlertConditionId;
  /** Optional per-condition symbol override for cross-market/pair confluence; blank uses active target symbol */
  symbol?: string;
  marketType?: MarketType;
  timeframe: Timeframe;
  evalTiming: AlertEvalTiming;
  threshold?: number;
  period?: number;
  fastPeriod?: number;
  slowPeriod?: number;
  lookback?: number;
  multiplier?: number;
}

export interface AlertConditionGroup {
  id: string;
  kind: 'group';
  operator: 'AND' | 'OR' | 'NOT';
  children: AlertConditionNode[];
}

export type AlertConditionNode = AlertConditionLeaf | AlertConditionGroup;

export type DeliveryChannelId =
  | 'in_app'
  | 'browser_desktop'
  | 'sound_chime'
  | 'email'
  | 'telegram'
  | 'webhook';

export interface AlertDeliverySettings {
  inApp: boolean;
  browserDesktop: boolean;
  soundChime: boolean;
  email: boolean;
  telegram: boolean;
  webhook: boolean;
}

export interface DeliveryProviderDescriptor {
  id: DeliveryChannelId;
  label: string;
  implemented: boolean;
  configured: boolean;
  requiresBackend: boolean;
  statusLabel: string;
  description: string;
  missingRequirements: string[];
}

export interface AlertRuntimeTargetState {
  lastEvaluatedBarTs?: number;
  lastFiredBarTs?: number;
  lastFiredAtMs?: number;
  lastConditionBooleans?: Record<string, boolean>;
}

export interface InstitutionalAlert {
  id: string;
  schemaVersion: number;
  name: string;
  note: string;
  status: AlertStatus;
  priority: AlertPriority;
  target: AlertTargetSpec;
  rootGroup: AlertConditionGroup;
  frequency: AlertFrequencyMode;
  cooldownSeconds: number;
  maxTriggers?: number | null;
  expiresAtMs?: number | null;
  delivery: AlertDeliverySettings;
  createdAtMs: number;
  updatedAtMs: number;
  lastTriggeredAtMs?: number | null;
  lastTriggeredSymbol?: string | null;
  lastTriggeredPrice?: number | null;
  triggerCount: number;
  lastEvaluatedAtMs?: number | null;
  lastEvalNote?: string | null;
  dataQualityWarning?: string | null;
  sourceOrigin?: 'user' | 'chart_price' | 'ai_draft' | 'imported' | 'migrated_v2';
  /** Causal bar/edge tracking keyed by `symbol:marketType` */
  runtimeState?: Record<string, AlertRuntimeTargetState>;
}

export interface AlertConditionEvaluation {
  conditionId: AlertConditionId;
  leafId: string;
  label: string;
  symbol: string;
  marketType: MarketType;
  timeframe: Timeframe;
  evalTiming: AlertEvalTiming;
  matched: boolean;
  unavailableReason?: string;
  observedValue?: number | string | null;
  previousValue?: number | string | null;
  referenceValue?: number | string | null;
  barTimestampMs?: number | null;
  isBarClosed?: boolean;
  providerId?: MarketDataProviderId;
  provenance?: DataProvenanceKind;
  freshnessMs?: number | null;
}

export interface AlertTriggerEvent {
  id: string;
  alertId: string;
  alertName: string;
  priority: AlertPriority;
  symbol: string;
  marketType: MarketType;
  timeframe: Timeframe;
  triggerPrice: number | null;
  triggeredAtMs: number;
  barTimestampMs: number;
  evalTiming: AlertEvalTiming;
  summary: string;
  note: string;
  providerId: MarketDataProviderId;
  provenance: DataProvenanceKind;
  freshnessMs: number | null;
  isSyntheticData: boolean;
  conditionSnapshots: AlertConditionEvaluation[];
}

export interface AlertNotification {
  id: string;
  eventId: string;
  alertId: string;
  title: string;
  body: string;
  symbol: string;
  marketType: MarketType;
  timeframe: Timeframe;
  triggerPrice: number | null;
  priority: AlertPriority;
  createdAtMs: number;
  read: boolean;
  dismissed: boolean;
  channelsAttempted: DeliveryChannelId[];
  channelsDelivered: DeliveryChannelId[];
  channelsBlockedReason?: string;
}

export interface NotificationPreferences {
  inAppEnabled: boolean;
  desktopEnabled: boolean;
  soundEnabled: boolean;
  soundVolume: number;
  minPriority: AlertPriority;
  quietHoursEnabled: boolean;
  quietStartHourUtc: number;
  quietEndHourUtc: number;
  allowCriticalInQuietHours: boolean;
}

export interface AlertValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  unsupportedRequested?: string[];
}

export interface AlertDraftProposal {
  id: string;
  title: string;
  rationale: string;
  alert: InstitutionalAlert;
  validation: AlertValidationResult;
  unsupportedClauses: string[];
  status: 'pending_confirmation' | 'confirmed' | 'rejected' | 'cancelled';
}

export interface AlertWriteResult {
  ok: boolean;
  error?: string;
  warning?: string;
}

export interface AlertArchiveExportV1 {
  archiveFormat: 'mevo-alerts-archive-v1';
  schemaVersion: number;
  exportedAt: string;
  alerts: InstitutionalAlert[];
  historyCount?: number;
}

export interface AlertStorageLoadResult {
  alerts: InstitutionalAlert[];
  history: AlertTriggerEvent[];
  notifications: AlertNotification[];
  preferences: NotificationPreferences;
  migratedLegacyCount: number;
  warning?: string;
}

export interface AlertStorageAdapter {
  readonly kind: string;
  loadAll(): AlertStorageLoadResult;
  saveAlerts(alerts: InstitutionalAlert[]): AlertWriteResult;
  saveHistory(history: AlertTriggerEvent[]): AlertWriteResult;
  saveNotifications(notifications: AlertNotification[]): AlertWriteResult;
  savePreferences(prefs: NotificationPreferences): AlertWriteResult;
}
