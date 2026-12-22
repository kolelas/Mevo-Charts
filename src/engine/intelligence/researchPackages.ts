// src/engine/intelligence/researchPackages.ts
// MEVO CHARTS — Batch 10: Reproducible Research Packages & Institutional Markdown Reports

import type { IndicatorConfig, MarketType, Timeframe } from '../../types/mevo';
import {
  INTELLIGENCE_SCHEMA_VERSION,
  type DataQualityState,
  type RegimeLabel,
  type ResearchPackageRecord,
} from './types';

export const RESEARCH_PACKAGES_KEY = 'mevo_research_packages_v1';

const VALID_PACKAGE_STATUSES = new Set(['active', 'archived']);
const VALID_MARKET_TYPES = new Set<MarketType>(['spot', 'usdm', 'coinm', 'synthetic', 'csv']);
const VALID_TIMEFRAMES = new Set<Timeframe>([
  '1s', '1m', '2m', '3m', '5m', '10m', '15m', '30m', '45m',
  '1h', '90m', '2h', '4h', '6h', '8h', '12h',
  '1d', '2d', '3d', '1w', '10d', '1mo',
]);
const VALID_QUALITY_STATES = new Set<DataQualityState>([
  'verified', 'available', 'delayed', 'stale', 'incomplete', 'unavailable', 'conflicting', 'unknown',
]);
const VALID_REGIME_LABELS = new Set<RegimeLabel>([
  'trending_up', 'trending_down', 'range_bound', 'high_volatility', 'low_volatility',
  'breakout', 'compression', 'expansion', 'transition_uncertain', 'insufficient_data',
]);
const VALID_REPRODUCIBILITY_STATUSES = new Set([
  'exact_fingerprint', 'partial_live_feed', 'metadata_only',
]);

function safeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    return null;
  }
  return null;
}

export function generatePackageId(): string {
  return `pkg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function isNonEmptyString(val: unknown): val is string {
  return typeof val === 'string' && val.trim().length > 0;
}

function isStringArray(val: unknown): val is string[] {
  return Array.isArray(val) && val.every((x) => typeof x === 'string');
}

function isValidIsoTimestamp(val: unknown): val is string {
  return isNonEmptyString(val) && Number.isFinite(Date.parse(val));
}

const VALID_PRICE_FIELDS = new Set([
  'open', 'high', 'low', 'close', 'hl2', 'hlc3', 'ohlc4',
  'volume', 'range', 'body', 'upper_wick', 'lower_wick',
]);
const VALID_INDICATOR_IDS = new Set([
  'ema', 'sma', 'wma', 'hma', 'kama', 'rsi', 'atr', 'bb', 'kc', 'dc',
  'macd', 'adx', 'supertrend', 'stoch', 'cci', 'mfi', 'obv', 'vwap',
  'avwap', 'roc', 'stdev', 'highest', 'lowest',
]);
const VALID_COMPARISON_OPS = new Set([
  '>', '>=', '<', '<=', '==', '!=', 'crosses_above', 'crosses_below', 'rising', 'falling',
]);
const VALID_LOGICAL_OPS = new Set(['AND', 'OR']);
const VALID_DIRECTION_MODES = new Set(['both', 'long', 'short']);
const VALID_STRATEGY_CATEGORIES = new Set([
  'trend', 'mean_reversion', 'breakout', 'momentum', 'hybrid', 'custom_script',
]);
const VALID_ORDER_TYPES = new Set(['market', 'limit', 'stop']);
const VALID_INTRABAR_POLICIES = new Set([
  'conservative_sl_first', 'optimistic_tp_first', 'ohlc_path_heuristic',
]);
const VALID_GAP_FILL_POLICIES = new Set(['realistic_gap_open', 'trigger_price_assumed']);
const VALID_SIZING_MODES = new Set([
  'fixed_qty', 'fixed_cash_risk', 'pct_equity_risk', 'stop_distance', 'volatility_atr',
]);
const VALID_SESSION_BUCKETS = new Set(['asia', 'london', 'ny', 'overlap', 'off_hours']);
const VALID_QUANT_REGIMES = new Set(['trending_up', 'trending_down', 'ranging', 'high_vol', 'low_vol']);
const VALID_COST_PROVENANCE = new Set(['provider', 'user', 'estimated']);
const VALID_MARGIN_MODES = new Set(['spot', 'cross', 'isolated']);
const VALID_DATA_SOURCE_KINDS = new Set([
  'live', 'delayed', 'historical', 'cached', 'imported', 'synthetic', 'demo', 'unknown',
]);
const VALID_OPT_METHODS = new Set(['grid', 'random', 'coarse_to_fine', 'genetic', 'bayesian']);
const VALID_OPT_OBJECTIVES = new Set([
  'net_profit', 'net_return_pct', 'profit_factor', 'sharpe_ratio', 'sortino_ratio',
  'calmar_ratio', 'expectancy', 'drawdown_adjusted_return', 'custom_weighted',
]);
const VALID_MC_METHODS = new Set([
  'resample', 'block_bootstrap', 'shuffle', 'cost_slippage_perturbation', 'parameter_perturbation',
]);
const VALID_WF_MODES = new Set(['rolling', 'anchored']);
const VALID_SL_TYPES = new Set(['none', 'fixed_pct', 'atr_mult']);
const VALID_TP_TYPES = new Set(['none', 'fixed_pct', 'rr_mult', 'atr_mult']);

function isFiniteNumber(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val);
}

function isFiniteInRange(val: unknown, min: number, max: number): val is number {
  return isFiniteNumber(val) && val >= min && val <= max;
}

function isIntInRange(val: unknown, min: number, max: number): val is number {
  return typeof val === 'number' && Number.isInteger(val) && val >= min && val <= max;
}

function hasOnlyAllowedKeys(obj: Record<string, unknown>, allowed: Set<string>): string | null {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return key;
  }
  return null;
}

function validateParamSearchSpecs(raw: unknown, fieldPath: string): string | null {
  if (!Array.isArray(raw)) return `${fieldPath} must be an array`;
  for (let i = 0; i < raw.length; i++) {
    const spec = raw[i];
    if (!isPlainObject(spec)) return `${fieldPath}[${i}] must be an object`;
    const unknown = hasOnlyAllowedKeys(
      spec,
      new Set(['paramId', 'label', 'min', 'max', 'step', 'enabled', 'allowedValues'])
    );
    if (unknown) return `${fieldPath}[${i}].${unknown} is not an allowed field`;
    if (!isNonEmptyString(spec.paramId)) return `${fieldPath}[${i}].paramId must be a non-empty string`;
    if (!isNonEmptyString(spec.label)) return `${fieldPath}[${i}].label must be a non-empty string`;
    if (!isFiniteNumber(spec.min) || !isFiniteNumber(spec.max) || spec.min > spec.max) {
      return `${fieldPath}[${i}] requires finite min <= max`;
    }
    if (!isFiniteNumber(spec.step) || spec.step <= 0) {
      return `${fieldPath}[${i}].step must be a finite number > 0`;
    }
    if (typeof spec.enabled !== 'boolean') {
      return `${fieldPath}[${i}].enabled must be a boolean`;
    }
    if (spec.allowedValues !== undefined) {
      if (!Array.isArray(spec.allowedValues) || !spec.allowedValues.every(isFiniteNumber)) {
        return `${fieldPath}[${i}].allowedValues must be an array of finite numbers`;
      }
    }
  }
  return null;
}

function validateOperandRef(raw: unknown, fieldPath: string): string | null {
  if (!isPlainObject(raw)) return `${fieldPath} must be an object`;
  const allowed = new Set([
    'kind', 'priceField', 'indicatorId', 'output', 'period', 'periodParamId',
    'mult', 'multParamId', 'literalValue', 'paramId', 'scriptId', 'scriptPlotIdx',
    'offset', 'timeframe', 'symbol',
  ]);
  const unknown = hasOnlyAllowedKeys(raw, allowed);
  if (unknown) return `${fieldPath}.${unknown} is not an allowed field`;
  if (!isNonEmptyString(raw.kind) || !['price', 'indicator', 'literal', 'param', 'mevo_script'].includes(raw.kind)) {
    return `${fieldPath}.kind is invalid`;
  }
  if (raw.priceField !== undefined && (typeof raw.priceField !== 'string' || !VALID_PRICE_FIELDS.has(raw.priceField))) {
    return `${fieldPath}.priceField is invalid`;
  }
  if (raw.indicatorId !== undefined && (typeof raw.indicatorId !== 'string' || !VALID_INDICATOR_IDS.has(raw.indicatorId))) {
    return `${fieldPath}.indicatorId is invalid`;
  }
  if (raw.output !== undefined && typeof raw.output !== 'string') return `${fieldPath}.output must be a string`;
  if (raw.period !== undefined && !isFiniteInRange(raw.period, 0, 5000)) return `${fieldPath}.period out of range`;
  if (raw.periodParamId !== undefined && !isNonEmptyString(raw.periodParamId)) return `${fieldPath}.periodParamId must be a non-empty string`;
  if (raw.mult !== undefined && !isFiniteInRange(raw.mult, -1000, 1000)) return `${fieldPath}.mult out of range`;
  if (raw.multParamId !== undefined && !isNonEmptyString(raw.multParamId)) return `${fieldPath}.multParamId must be a non-empty string`;
  if (raw.literalValue !== undefined && !isFiniteNumber(raw.literalValue)) return `${fieldPath}.literalValue must be finite`;
  if (raw.paramId !== undefined && !isNonEmptyString(raw.paramId)) return `${fieldPath}.paramId must be a non-empty string`;
  if (raw.scriptId !== undefined && !isNonEmptyString(raw.scriptId)) return `${fieldPath}.scriptId must be a non-empty string`;
  if (raw.scriptPlotIdx !== undefined && !isIntInRange(raw.scriptPlotIdx, 0, 100)) return `${fieldPath}.scriptPlotIdx out of range`;
  if (raw.offset !== undefined && !isIntInRange(raw.offset, 0, 1000)) return `${fieldPath}.offset must be integer 0..1000`;
  if (raw.timeframe !== undefined && (typeof raw.timeframe !== 'string' || !VALID_TIMEFRAMES.has(raw.timeframe as Timeframe))) {
    return `${fieldPath}.timeframe is invalid`;
  }
  if (raw.symbol !== undefined && !isNonEmptyString(raw.symbol)) return `${fieldPath}.symbol must be a non-empty string`;
  return null;
}

function validateConditionGroup(raw: unknown, fieldPath: string, depth = 0): string | null {
  if (depth > 12) return `${fieldPath} nesting depth exceeds limit (12)`;
  if (!isPlainObject(raw)) return `${fieldPath} must be an object`;
  const unknown = hasOnlyAllowedKeys(raw, new Set(['kind', 'id', 'logic', 'negate', 'items']));
  if (unknown) return `${fieldPath}.${unknown} is not an allowed field`;
  if (raw.kind !== 'group') return `${fieldPath}.kind must be "group"`;
  if (!isNonEmptyString(raw.id)) return `${fieldPath}.id must be a non-empty string`;
  if (typeof raw.logic !== 'string' || !VALID_LOGICAL_OPS.has(raw.logic)) return `${fieldPath}.logic must be AND | OR`;
  if (raw.negate !== undefined && typeof raw.negate !== 'boolean') return `${fieldPath}.negate must be a boolean`;
  if (!Array.isArray(raw.items)) return `${fieldPath}.items must be an array`;
  for (let i = 0; i < raw.items.length; i++) {
    const item = raw.items[i];
    if (!isPlainObject(item)) return `${fieldPath}.items[${i}] must be an object`;
    if (item.kind === 'group') {
      const err = validateConditionGroup(item, `${fieldPath}.items[${i}]`, depth + 1);
      if (err) return err;
    } else if (item.kind === 'condition') {
      const uCond = hasOnlyAllowedKeys(item, new Set(['kind', 'id', 'label', 'left', 'op', 'right']));
      if (uCond) return `${fieldPath}.items[${i}].${uCond} is not an allowed field`;
      if (!isNonEmptyString(item.id)) return `${fieldPath}.items[${i}].id must be a non-empty string`;
      if (item.label !== undefined && typeof item.label !== 'string') return `${fieldPath}.items[${i}].label must be a string`;
      if (typeof item.op !== 'string' || !VALID_COMPARISON_OPS.has(item.op)) return `${fieldPath}.items[${i}].op is invalid`;
      const leftErr = validateOperandRef(item.left, `${fieldPath}.items[${i}].left`);
      if (leftErr) return leftErr;
      const rightErr = validateOperandRef(item.right, `${fieldPath}.items[${i}].right`);
      if (rightErr) return rightErr;
    } else {
      return `${fieldPath}.items[${i}].kind must be "condition" | "group"`;
    }
  }
  return null;
}

function validateStrategyConfig(raw: unknown): string | null {
  if (!isPlainObject(raw)) return '"strategyConfig" must be an object';
  const allowed = new Set([
    'presetId', 'id', 'name', 'version', 'description', 'category', 'tags',
    'directionMode', 'entryLong', 'entryShort', 'exitLong', 'exitShort',
    'exits', 'orders', 'risk', 'sessionFilter', 'regimeFilter',
    'parameters', 'isPreset', 'createdAt', 'updatedAt',
  ]);
  const unknown = hasOnlyAllowedKeys(raw, allowed);
  if (unknown) return `strategyConfig.${unknown} is not an allowed field`;

  if (raw.presetId !== undefined && !isNonEmptyString(raw.presetId)) return 'strategyConfig.presetId must be a non-empty string';
  if (raw.id !== undefined && !isNonEmptyString(raw.id)) return 'strategyConfig.id must be a non-empty string';
  if (raw.name !== undefined && !isNonEmptyString(raw.name)) return 'strategyConfig.name must be a non-empty string';
  if (raw.version !== undefined && !isIntInRange(raw.version, 1, 100000)) return 'strategyConfig.version must be integer >= 1';
  if (raw.description !== undefined && typeof raw.description !== 'string') return 'strategyConfig.description must be a string';
  if (raw.category !== undefined && (typeof raw.category !== 'string' || !VALID_STRATEGY_CATEGORIES.has(raw.category))) {
    return 'strategyConfig.category is invalid';
  }
  if (raw.tags !== undefined && !isStringArray(raw.tags)) return 'strategyConfig.tags must be an array of strings';
  if (raw.directionMode !== undefined && (typeof raw.directionMode !== 'string' || !VALID_DIRECTION_MODES.has(raw.directionMode))) {
    return 'strategyConfig.directionMode is invalid';
  }
  for (const grpKey of ['entryLong', 'entryShort', 'exitLong', 'exitShort'] as const) {
    if (raw[grpKey] !== undefined) {
      const err = validateConditionGroup(raw[grpKey], `strategyConfig.${grpKey}`);
      if (err) return err;
    }
  }
  if (raw.exits !== undefined) {
    if (!isPlainObject(raw.exits)) return 'strategyConfig.exits must be an object';
    const ex = raw.exits;
    const exUnknown = hasOnlyAllowedKeys(
      ex,
      new Set([
        'stopLossType', 'stopLossValue', 'stopLossParamId', 'atrPeriod',
        'takeProfitType', 'takeProfitValue', 'takeProfitParamId',
        'trailingStopType', 'trailingStopValue', 'breakEvenEnabled',
        'breakEvenTriggerR', 'breakEvenOffsetBps', 'partialExits',
        'maxHoldBars', 'exitOnOppositeSignal', 'reverseOnOppositeSignal',
      ])
    );
    if (exUnknown) return `strategyConfig.exits.${exUnknown} is not an allowed field`;
    if (ex.stopLossType !== undefined && (typeof ex.stopLossType !== 'string' || !VALID_SL_TYPES.has(ex.stopLossType))) {
      return 'strategyConfig.exits.stopLossType is invalid';
    }
    if (ex.stopLossValue !== undefined && !isFiniteInRange(ex.stopLossValue, 0, 10000)) return 'strategyConfig.exits.stopLossValue out of range';
    if (ex.stopLossParamId !== undefined && !isNonEmptyString(ex.stopLossParamId)) return 'strategyConfig.exits.stopLossParamId must be a non-empty string';
    if (ex.atrPeriod !== undefined && !isIntInRange(ex.atrPeriod, 1, 1000)) return 'strategyConfig.exits.atrPeriod must be integer 1..1000';
    if (ex.takeProfitType !== undefined && (typeof ex.takeProfitType !== 'string' || !VALID_TP_TYPES.has(ex.takeProfitType))) {
      return 'strategyConfig.exits.takeProfitType is invalid';
    }
    if (ex.takeProfitValue !== undefined && !isFiniteInRange(ex.takeProfitValue, 0, 10000)) return 'strategyConfig.exits.takeProfitValue out of range';
    if (ex.takeProfitParamId !== undefined && !isNonEmptyString(ex.takeProfitParamId)) return 'strategyConfig.exits.takeProfitParamId must be a non-empty string';
    if (ex.trailingStopType !== undefined && (typeof ex.trailingStopType !== 'string' || !VALID_SL_TYPES.has(ex.trailingStopType))) {
      return 'strategyConfig.exits.trailingStopType is invalid';
    }
    if (ex.trailingStopValue !== undefined && !isFiniteInRange(ex.trailingStopValue, 0, 10000)) return 'strategyConfig.exits.trailingStopValue out of range';
    if (ex.breakEvenEnabled !== undefined && typeof ex.breakEvenEnabled !== 'boolean') return 'strategyConfig.exits.breakEvenEnabled must be boolean';
    if (ex.breakEvenTriggerR !== undefined && !isFiniteInRange(ex.breakEvenTriggerR, 0, 1000)) return 'strategyConfig.exits.breakEvenTriggerR out of range';
    if (ex.breakEvenOffsetBps !== undefined && !isFiniteInRange(ex.breakEvenOffsetBps, -10000, 10000)) return 'strategyConfig.exits.breakEvenOffsetBps out of range';
    if (ex.partialExits !== undefined) {
      if (!Array.isArray(ex.partialExits)) return 'strategyConfig.exits.partialExits must be an array';
      for (let i = 0; i < ex.partialExits.length; i++) {
        const pe = ex.partialExits[i];
        if (!isPlainObject(pe)) return `strategyConfig.exits.partialExits[${i}] must be an object`;
        const peUnknown = hasOnlyAllowedKeys(pe, new Set(['id', 'triggerType', 'triggerValue', 'closePct']));
        if (peUnknown) return `strategyConfig.exits.partialExits[${i}].${peUnknown} is not an allowed field`;
        if (!isNonEmptyString(pe.id)) return `strategyConfig.exits.partialExits[${i}].id must be a non-empty string`;
        if (pe.triggerType !== 'rr' && pe.triggerType !== 'pct') return `strategyConfig.exits.partialExits[${i}].triggerType invalid`;
        if (!isFiniteInRange(pe.triggerValue, 0.0001, 10000)) return `strategyConfig.exits.partialExits[${i}].triggerValue out of range`;
        if (!isFiniteInRange(pe.closePct, 0.0001, 100)) return `strategyConfig.exits.partialExits[${i}].closePct must be in (0, 100]`;
      }
    }
    if (ex.maxHoldBars !== undefined && ex.maxHoldBars !== null && !isIntInRange(ex.maxHoldBars, 1, 1000000)) {
      return 'strategyConfig.exits.maxHoldBars must be null or integer >= 1';
    }
    if (ex.exitOnOppositeSignal !== undefined && typeof ex.exitOnOppositeSignal !== 'boolean') return 'strategyConfig.exits.exitOnOppositeSignal must be boolean';
    if (ex.reverseOnOppositeSignal !== undefined && typeof ex.reverseOnOppositeSignal !== 'boolean') return 'strategyConfig.exits.reverseOnOppositeSignal must be boolean';
  }
  if (raw.orders !== undefined) {
    if (!isPlainObject(raw.orders)) return 'strategyConfig.orders must be an object';
    const ord = raw.orders;
    const ordUnknown = hasOnlyAllowedKeys(ord, new Set(['entryOrderType', 'entryOffsetBps', 'orderExpiryBars']));
    if (ordUnknown) return `strategyConfig.orders.${ordUnknown} is not an allowed field`;
    if (ord.entryOrderType !== undefined && (typeof ord.entryOrderType !== 'string' || !VALID_ORDER_TYPES.has(ord.entryOrderType))) {
      return 'strategyConfig.orders.entryOrderType is invalid';
    }
    if (ord.entryOffsetBps !== undefined && !isFiniteInRange(ord.entryOffsetBps, 0, 10000)) return 'strategyConfig.orders.entryOffsetBps out of range';
    if (ord.orderExpiryBars !== undefined && !isIntInRange(ord.orderExpiryBars, 0, 100000)) return 'strategyConfig.orders.orderExpiryBars must be integer >= 0';
  }
  if (raw.risk !== undefined) {
    if (!isPlainObject(raw.risk)) return 'strategyConfig.risk must be an object';
    const r = raw.risk;
    const rUnknown = hasOnlyAllowedKeys(
      r,
      new Set([
        'sizingMode', 'fixedQty', 'fixedCashRisk', 'pctEquityRisk',
        'volatilityTargetPct', 'maxPositionExposurePct', 'maxConcurrentPositions',
        'maxPortfolioExposurePct', 'maxDailyLossPct', 'maxDrawdownPct',
        'leverage', 'allowPyramiding',
      ])
    );
    if (rUnknown) return `strategyConfig.risk.${rUnknown} is not an allowed field`;
    if (r.sizingMode !== undefined && (typeof r.sizingMode !== 'string' || !VALID_SIZING_MODES.has(r.sizingMode))) {
      return 'strategyConfig.risk.sizingMode is invalid';
    }
    if (r.fixedQty !== undefined && !isFiniteInRange(r.fixedQty, 0, 1e12)) return 'strategyConfig.risk.fixedQty out of range';
    if (r.fixedCashRisk !== undefined && !isFiniteInRange(r.fixedCashRisk, 0, 1e12)) return 'strategyConfig.risk.fixedCashRisk out of range';
    if (r.pctEquityRisk !== undefined && !isFiniteInRange(r.pctEquityRisk, 0, 100)) return 'strategyConfig.risk.pctEquityRisk must be 0..100';
    if (r.volatilityTargetPct !== undefined && !isFiniteInRange(r.volatilityTargetPct, 0, 1000)) return 'strategyConfig.risk.volatilityTargetPct out of range';
    if (r.maxPositionExposurePct !== undefined && !isFiniteInRange(r.maxPositionExposurePct, 0, 10000)) return 'strategyConfig.risk.maxPositionExposurePct out of range';
    if (r.maxConcurrentPositions !== undefined && !isIntInRange(r.maxConcurrentPositions, 1, 1000)) return 'strategyConfig.risk.maxConcurrentPositions must be integer 1..1000';
    if (r.maxPortfolioExposurePct !== undefined && !isFiniteInRange(r.maxPortfolioExposurePct, 0, 10000)) return 'strategyConfig.risk.maxPortfolioExposurePct out of range';
    if (r.maxDailyLossPct !== undefined && r.maxDailyLossPct !== null && !isFiniteInRange(r.maxDailyLossPct, 0.0001, 100)) {
      return 'strategyConfig.risk.maxDailyLossPct must be null or in (0, 100]';
    }
    if (r.maxDrawdownPct !== undefined && r.maxDrawdownPct !== null && !isFiniteInRange(r.maxDrawdownPct, 0.0001, 100)) {
      return 'strategyConfig.risk.maxDrawdownPct must be null or in (0, 100]';
    }
    if (r.leverage !== undefined && !isFiniteInRange(r.leverage, 0.01, 200)) return 'strategyConfig.risk.leverage must be in [0.01, 200]';
    if (r.allowPyramiding !== undefined && typeof r.allowPyramiding !== 'boolean') return 'strategyConfig.risk.allowPyramiding must be boolean';
  }
  if (raw.sessionFilter !== undefined) {
    if (!isPlainObject(raw.sessionFilter)) return 'strategyConfig.sessionFilter must be an object';
    const sf = raw.sessionFilter;
    const sfUnknown = hasOnlyAllowedKeys(sf, new Set(['enabled', 'allowedSessions', 'allowedDaysUtc', 'startHourUtc', 'endHourUtc']));
    if (sfUnknown) return `strategyConfig.sessionFilter.${sfUnknown} is not an allowed field`;
    if (sf.enabled !== undefined && typeof sf.enabled !== 'boolean') return 'strategyConfig.sessionFilter.enabled must be boolean';
    if (sf.allowedSessions !== undefined && (!Array.isArray(sf.allowedSessions) || !sf.allowedSessions.every((x) => typeof x === 'string' && VALID_SESSION_BUCKETS.has(x)))) {
      return 'strategyConfig.sessionFilter.allowedSessions contains invalid session';
    }
    if (sf.allowedDaysUtc !== undefined && (!Array.isArray(sf.allowedDaysUtc) || !sf.allowedDaysUtc.every((d) => isIntInRange(d, 0, 6)))) {
      return 'strategyConfig.sessionFilter.allowedDaysUtc must contain integers 0..6';
    }
    if (sf.startHourUtc !== undefined && !isIntInRange(sf.startHourUtc, 0, 23)) return 'strategyConfig.sessionFilter.startHourUtc must be integer 0..23';
    if (sf.endHourUtc !== undefined && !isIntInRange(sf.endHourUtc, 0, 23)) return 'strategyConfig.sessionFilter.endHourUtc must be integer 0..23';
  }
  if (raw.regimeFilter !== undefined) {
    if (!isPlainObject(raw.regimeFilter)) return 'strategyConfig.regimeFilter must be an object';
    const rf = raw.regimeFilter;
    const rfUnknown = hasOnlyAllowedKeys(rf, new Set(['enabled', 'allowedRegimes']));
    if (rfUnknown) return `strategyConfig.regimeFilter.${rfUnknown} is not an allowed field`;
    if (rf.enabled !== undefined && typeof rf.enabled !== 'boolean') return 'strategyConfig.regimeFilter.enabled must be boolean';
    if (rf.allowedRegimes !== undefined && (!Array.isArray(rf.allowedRegimes) || !rf.allowedRegimes.every((x) => typeof x === 'string' && VALID_QUANT_REGIMES.has(x)))) {
      return 'strategyConfig.regimeFilter.allowedRegimes contains invalid regime';
    }
  }
  if (raw.parameters !== undefined) {
    if (!Array.isArray(raw.parameters)) return 'strategyConfig.parameters must be an array';
    for (let i = 0; i < raw.parameters.length; i++) {
      const p = raw.parameters[i];
      if (!isPlainObject(p)) return `strategyConfig.parameters[${i}] must be an object`;
      const pUnknown = hasOnlyAllowedKeys(p, new Set(['id', 'label', 'type', 'value', 'min', 'max', 'step', 'description']));
      if (pUnknown) return `strategyConfig.parameters[${i}].${pUnknown} is not an allowed field`;
      if (!isNonEmptyString(p.id) || !isNonEmptyString(p.label)) return `strategyConfig.parameters[${i}] requires non-empty id and label`;
      if (p.type !== 'int' && p.type !== 'float') return `strategyConfig.parameters[${i}].type must be int | float`;
      if (!isFiniteNumber(p.value) || !isFiniteNumber(p.min) || !isFiniteNumber(p.max) || p.min > p.max) {
        return `strategyConfig.parameters[${i}] requires finite value/min/max with min <= max`;
      }
      if (!isFiniteNumber(p.step) || p.step <= 0) return `strategyConfig.parameters[${i}].step must be > 0`;
      if (p.description !== undefined && typeof p.description !== 'string') return `strategyConfig.parameters[${i}].description must be a string`;
    }
  }
  if (raw.isPreset !== undefined && typeof raw.isPreset !== 'boolean') return 'strategyConfig.isPreset must be boolean';
  if (raw.createdAt !== undefined && !isValidIsoTimestamp(raw.createdAt)) return 'strategyConfig.createdAt must be a valid ISO timestamp';
  if (raw.updatedAt !== undefined && !isValidIsoTimestamp(raw.updatedAt)) return 'strategyConfig.updatedAt must be a valid ISO timestamp';
  return null;
}

function validateBacktestConfig(raw: unknown): string | null {
  if (!isPlainObject(raw)) return '"backtestConfig" must be an object';
  const allowed = new Set([
    'startingCapital', 'intrabarPolicy', 'gapFillPolicy', 'costModel',
    'paramOverrides', 'startIdx', 'endIdx', 'suppressDiagnostics',
    'symbol', 'timeframe', 'provider', 'providerId', 'sourceKind',
    'quoteAsset', 'freshnessAgeMs', 'freshnessLabel', 'strategyId',
    'strategyName', 'useActualFundingRate', 'costMultiplier',
    'slippageMultiplier', 'dataFingerprint',
  ]);
  const unknown = hasOnlyAllowedKeys(raw, allowed);
  if (unknown) return `backtestConfig.${unknown} is not an allowed field`;

  if (raw.startingCapital !== undefined && !isFiniteInRange(raw.startingCapital, 0.01, 1e15)) {
    return 'backtestConfig.startingCapital must be finite > 0';
  }
  if (raw.intrabarPolicy !== undefined && (typeof raw.intrabarPolicy !== 'string' || !VALID_INTRABAR_POLICIES.has(raw.intrabarPolicy))) {
    return 'backtestConfig.intrabarPolicy is invalid';
  }
  if (raw.gapFillPolicy !== undefined && (typeof raw.gapFillPolicy !== 'string' || !VALID_GAP_FILL_POLICIES.has(raw.gapFillPolicy))) {
    return 'backtestConfig.gapFillPolicy is invalid';
  }
  if (raw.costModel !== undefined) {
    if (!isPlainObject(raw.costModel)) return 'backtestConfig.costModel must be an object';
    const cm = raw.costModel;
    const cmUnknown = hasOnlyAllowedKeys(
      cm,
      new Set([
        'id', 'label', 'marketType', 'spreadBps', 'commissionMakerBps', 'commissionTakerBps',
        'slippageBps', 'exchangeFeeBps', 'fundingRateBpsPer8h', 'borrowRateAnnualPct',
        'contractMultiplier', 'tickSize', 'minLotSize', 'lotStepSize',
        'maxPositionNotional', 'maxVolumeParticipationPct', 'marginMode', 'provenance', 'notes',
      ])
    );
    if (cmUnknown) return `backtestConfig.costModel.${cmUnknown} is not an allowed field`;
    if (cm.id !== undefined && !isNonEmptyString(cm.id)) return 'backtestConfig.costModel.id must be non-empty string';
    if (cm.label !== undefined && !isNonEmptyString(cm.label)) return 'backtestConfig.costModel.label must be non-empty string';
    if (cm.marketType !== undefined && (typeof cm.marketType !== 'string' || !VALID_MARKET_TYPES.has(cm.marketType as MarketType))) {
      return 'backtestConfig.costModel.marketType is invalid';
    }
    for (const bpsKey of ['spreadBps', 'commissionMakerBps', 'commissionTakerBps', 'slippageBps', 'exchangeFeeBps'] as const) {
      if (cm[bpsKey] !== undefined && !isFiniteInRange(cm[bpsKey], 0, 10000)) {
        return `backtestConfig.costModel.${bpsKey} must be in [0, 10000]`;
      }
    }
    if (cm.fundingRateBpsPer8h !== undefined && !isFiniteInRange(cm.fundingRateBpsPer8h, -1000, 1000)) {
      return 'backtestConfig.costModel.fundingRateBpsPer8h out of range';
    }
    if (cm.borrowRateAnnualPct !== undefined && !isFiniteInRange(cm.borrowRateAnnualPct, 0, 500)) {
      return 'backtestConfig.costModel.borrowRateAnnualPct out of range';
    }
    for (const posKey of ['contractMultiplier', 'tickSize', 'lotStepSize'] as const) {
      if (cm[posKey] !== undefined && !isFiniteInRange(cm[posKey], 1e-12, 1e12)) {
        return `backtestConfig.costModel.${posKey} must be > 0`;
      }
    }
    if (cm.minLotSize !== undefined && !isFiniteInRange(cm.minLotSize, 0, 1e12)) {
      return 'backtestConfig.costModel.minLotSize must be >= 0';
    }
    if (cm.maxPositionNotional !== undefined && cm.maxPositionNotional !== null && !isFiniteInRange(cm.maxPositionNotional, 0.01, 1e15)) {
      return 'backtestConfig.costModel.maxPositionNotional must be null or > 0';
    }
    if (cm.maxVolumeParticipationPct !== undefined && cm.maxVolumeParticipationPct !== null && !isFiniteInRange(cm.maxVolumeParticipationPct, 0.0001, 100)) {
      return 'backtestConfig.costModel.maxVolumeParticipationPct must be null or in (0, 100]';
    }
    if (cm.marginMode !== undefined && (typeof cm.marginMode !== 'string' || !VALID_MARGIN_MODES.has(cm.marginMode))) {
      return 'backtestConfig.costModel.marginMode is invalid';
    }
    if (cm.provenance !== undefined) {
      if (!isPlainObject(cm.provenance)) return 'backtestConfig.costModel.provenance must be an object';
      for (const [k, v] of Object.entries(cm.provenance)) {
        if (!['spread', 'commission', 'slippage', 'funding', 'contractSpec'].includes(k)) {
          return `backtestConfig.costModel.provenance.${k} is not an allowed field`;
        }
        if (typeof v !== 'string' || !VALID_COST_PROVENANCE.has(v)) {
          return `backtestConfig.costModel.provenance.${k} is invalid`;
        }
      }
    }
    if (cm.notes !== undefined && typeof cm.notes !== 'string') return 'backtestConfig.costModel.notes must be a string';
  }
  if (raw.paramOverrides !== undefined) {
    if (!isPlainObject(raw.paramOverrides)) return 'backtestConfig.paramOverrides must be an object';
    for (const [k, v] of Object.entries(raw.paramOverrides)) {
      if (!k.trim() || !isFiniteNumber(v)) return `backtestConfig.paramOverrides.${k} must be a finite number`;
    }
  }
  if (raw.startIdx !== undefined && !isIntInRange(raw.startIdx, 0, 10000000)) return 'backtestConfig.startIdx must be integer >= 0';
  if (raw.endIdx !== undefined && !isIntInRange(raw.endIdx, 0, 10000000)) return 'backtestConfig.endIdx must be integer >= 0';
  if (isFiniteNumber(raw.startIdx) && isFiniteNumber(raw.endIdx) && raw.endIdx < raw.startIdx) {
    return 'backtestConfig.endIdx must be >= startIdx';
  }
  if (raw.suppressDiagnostics !== undefined && typeof raw.suppressDiagnostics !== 'boolean') {
    return 'backtestConfig.suppressDiagnostics must be boolean';
  }
  for (const sKey of ['symbol', 'provider', 'providerId', 'quoteAsset', 'freshnessLabel', 'strategyId', 'strategyName', 'dataFingerprint'] as const) {
    if (raw[sKey] !== undefined && typeof raw[sKey] !== 'string') return `backtestConfig.${sKey} must be a string`;
  }
  if (raw.timeframe !== undefined && (typeof raw.timeframe !== 'string' || !VALID_TIMEFRAMES.has(raw.timeframe as Timeframe))) {
    return 'backtestConfig.timeframe is invalid';
  }
  if (raw.sourceKind !== undefined && (typeof raw.sourceKind !== 'string' || !VALID_DATA_SOURCE_KINDS.has(raw.sourceKind))) {
    return 'backtestConfig.sourceKind is invalid';
  }
  if (raw.freshnessAgeMs !== undefined && raw.freshnessAgeMs !== null && !isFiniteInRange(raw.freshnessAgeMs, 0, 1e15)) {
    return 'backtestConfig.freshnessAgeMs must be null or >= 0';
  }
  if (raw.useActualFundingRate !== undefined && raw.useActualFundingRate !== null && !isFiniteInRange(raw.useActualFundingRate, -1, 1)) {
    return 'backtestConfig.useActualFundingRate must be null or in [-1, 1]';
  }
  if (raw.costMultiplier !== undefined && !isFiniteInRange(raw.costMultiplier, 0, 1000)) {
    return 'backtestConfig.costMultiplier must be in [0, 1000]';
  }
  if (raw.slippageMultiplier !== undefined && !isFiniteInRange(raw.slippageMultiplier, 0, 1000)) {
    return 'backtestConfig.slippageMultiplier must be in [0, 1000]';
  }
  return null;
}

function validateOptimizationConfig(raw: unknown): string | null {
  if (!isPlainObject(raw)) return '"optimizationConfig" must be an object';
  const allowed = new Set([
    'method', 'objective', 'customWeights', 'paramSpecs',
    'maxEvaluations', 'maxDurationMs', 'seed', 'populationSize',
    'generations', 'holdoutRatio',
  ]);
  const unknown = hasOnlyAllowedKeys(raw, allowed);
  if (unknown) return `optimizationConfig.${unknown} is not an allowed field`;

  if (raw.method !== undefined && (typeof raw.method !== 'string' || !VALID_OPT_METHODS.has(raw.method))) {
    return 'optimizationConfig.method is invalid';
  }
  if (raw.objective !== undefined && (typeof raw.objective !== 'string' || !VALID_OPT_OBJECTIVES.has(raw.objective))) {
    return 'optimizationConfig.objective is invalid';
  }
  if (raw.customWeights !== undefined) {
    if (!isPlainObject(raw.customWeights)) return 'optimizationConfig.customWeights must be an object';
    const cw = raw.customWeights;
    const cwUnknown = hasOnlyAllowedKeys(
      cw,
      new Set(['returnWeight', 'profitFactorWeight', 'sharpeWeight', 'drawdownPenaltyWeight', 'minTradesRequired'])
    );
    if (cwUnknown) return `optimizationConfig.customWeights.${cwUnknown} is not an allowed field`;
    for (const wk of ['returnWeight', 'profitFactorWeight', 'sharpeWeight', 'drawdownPenaltyWeight'] as const) {
      if (cw[wk] !== undefined && !isFiniteInRange(cw[wk], 0, 10000)) {
        return `optimizationConfig.customWeights.${wk} must be in [0, 10000]`;
      }
    }
    if (cw.minTradesRequired !== undefined && !isIntInRange(cw.minTradesRequired, 0, 100000)) {
      return 'optimizationConfig.customWeights.minTradesRequired must be integer >= 0';
    }
  }
  if (raw.paramSpecs !== undefined) {
    const err = validateParamSearchSpecs(raw.paramSpecs, 'optimizationConfig.paramSpecs');
    if (err) return err;
  }
  if (raw.maxEvaluations !== undefined && !isIntInRange(raw.maxEvaluations, 1, 100000)) {
    return 'optimizationConfig.maxEvaluations must be integer 1..100000';
  }
  if (raw.maxDurationMs !== undefined && !isFiniteInRange(raw.maxDurationMs, 100, 86400000)) {
    return 'optimizationConfig.maxDurationMs must be in [100, 86400000]';
  }
  if (raw.seed !== undefined && !isIntInRange(raw.seed, -2147483648, 2147483647)) {
    return 'optimizationConfig.seed must be a 32-bit integer';
  }
  if (raw.populationSize !== undefined && !isIntInRange(raw.populationSize, 1, 10000)) {
    return 'optimizationConfig.populationSize must be integer 1..10000';
  }
  if (raw.generations !== undefined && !isIntInRange(raw.generations, 1, 10000)) {
    return 'optimizationConfig.generations must be integer 1..10000';
  }
  if (raw.holdoutRatio !== undefined && !isFiniteInRange(raw.holdoutRatio, 0, 0.9)) {
    return 'optimizationConfig.holdoutRatio must be in [0, 0.9]';
  }
  return null;
}

function validateMonteCarloConfig(raw: unknown): string | null {
  if (!isPlainObject(raw)) return '"monteCarloConfig" must be an object';
  const allowed = new Set([
    'method', 'iterations', 'seed', 'blockSize',
    'costPerturbPct', 'slippagePerturbPct', 'paramPerturbPct', 'ruinDrawdownPct',
  ]);
  const unknown = hasOnlyAllowedKeys(raw, allowed);
  if (unknown) return `monteCarloConfig.${unknown} is not an allowed field`;

  if (raw.method !== undefined && (typeof raw.method !== 'string' || !VALID_MC_METHODS.has(raw.method))) {
    return 'monteCarloConfig.method is invalid';
  }
  if (raw.iterations !== undefined && !isIntInRange(raw.iterations, 1, 100000)) {
    return 'monteCarloConfig.iterations must be integer 1..100000';
  }
  if (raw.seed !== undefined && !isIntInRange(raw.seed, -2147483648, 2147483647)) {
    return 'monteCarloConfig.seed must be a 32-bit integer';
  }
  if (raw.blockSize !== undefined && !isIntInRange(raw.blockSize, 1, 10000)) {
    return 'monteCarloConfig.blockSize must be integer 1..10000';
  }
  for (const pctKey of ['costPerturbPct', 'slippagePerturbPct', 'paramPerturbPct'] as const) {
    if (raw[pctKey] !== undefined && !isFiniteInRange(raw[pctKey], 0, 1000)) {
      return `monteCarloConfig.${pctKey} must be in [0, 1000]`;
    }
  }
  if (raw.ruinDrawdownPct !== undefined && !isFiniteInRange(raw.ruinDrawdownPct, 0.0001, 100)) {
    return 'monteCarloConfig.ruinDrawdownPct must be in (0, 100]';
  }
  return null;
}

function validateWalkForwardConfig(raw: unknown): string | null {
  if (!isPlainObject(raw)) return '"walkForwardConfig" must be an object';
  const allowed = new Set([
    'windowMode', 'folds', 'trainRatio', 'validationRatio',
    'optimizeInSample', 'optimizerMethod', 'objective', 'paramSpecs',
    'maxEvalsPerFold', 'seed',
  ]);
  const unknown = hasOnlyAllowedKeys(raw, allowed);
  if (unknown) return `walkForwardConfig.${unknown} is not an allowed field`;

  if (raw.windowMode !== undefined && (typeof raw.windowMode !== 'string' || !VALID_WF_MODES.has(raw.windowMode))) {
    return 'walkForwardConfig.windowMode must be rolling | anchored';
  }
  if (raw.folds !== undefined && !isIntInRange(raw.folds, 1, 200)) {
    return 'walkForwardConfig.folds must be integer 1..200';
  }
  if (raw.trainRatio !== undefined && !isFiniteInRange(raw.trainRatio, 0.01, 0.99)) {
    return 'walkForwardConfig.trainRatio must be in [0.01, 0.99]';
  }
  if (raw.validationRatio !== undefined && !isFiniteInRange(raw.validationRatio, 0, 0.9)) {
    return 'walkForwardConfig.validationRatio must be in [0, 0.9]';
  }
  if (isFiniteNumber(raw.trainRatio) && isFiniteNumber(raw.validationRatio) && raw.trainRatio + raw.validationRatio >= 1) {
    return 'walkForwardConfig trainRatio + validationRatio must be < 1';
  }
  if (raw.optimizeInSample !== undefined && typeof raw.optimizeInSample !== 'boolean') {
    return 'walkForwardConfig.optimizeInSample must be boolean';
  }
  if (raw.optimizerMethod !== undefined && (typeof raw.optimizerMethod !== 'string' || !VALID_OPT_METHODS.has(raw.optimizerMethod))) {
    return 'walkForwardConfig.optimizerMethod is invalid';
  }
  if (raw.objective !== undefined && (typeof raw.objective !== 'string' || !VALID_OPT_OBJECTIVES.has(raw.objective))) {
    return 'walkForwardConfig.objective is invalid';
  }
  if (raw.paramSpecs !== undefined) {
    const err = validateParamSearchSpecs(raw.paramSpecs, 'walkForwardConfig.paramSpecs');
    if (err) return err;
  }
  if (raw.maxEvalsPerFold !== undefined && !isIntInRange(raw.maxEvalsPerFold, 1, 100000)) {
    return 'walkForwardConfig.maxEvalsPerFold must be integer 1..100000';
  }
  if (raw.seed !== undefined && !isIntInRange(raw.seed, -2147483648, 2147483647)) {
    return 'walkForwardConfig.seed must be a 32-bit integer';
  }
  return null;
}

function validatePortfolioSettings(raw: unknown): string | null {
  if (!isPlainObject(raw)) return '"portfolioSettings" must be an object';
  const allowed = new Set([
    'maxCombinedExposurePct', 'maxConcurrentPositions', 'maxLeverage',
    'maxDailyLossPct', 'maxDrawdownPct', 'baseCurrency',
    'startingCapital', 'intrabarPolicy', 'allocations',
  ]);
  const unknown = hasOnlyAllowedKeys(raw, allowed);
  if (unknown) return `portfolioSettings.${unknown} is not an allowed field`;

  if (raw.maxCombinedExposurePct !== undefined && !isFiniteInRange(raw.maxCombinedExposurePct, 0.01, 10000)) {
    return 'portfolioSettings.maxCombinedExposurePct must be in [0.01, 10000]';
  }
  if (raw.maxConcurrentPositions !== undefined && !isIntInRange(raw.maxConcurrentPositions, 1, 1000)) {
    return 'portfolioSettings.maxConcurrentPositions must be integer 1..1000';
  }
  if (raw.maxLeverage !== undefined && !isFiniteInRange(raw.maxLeverage, 0.01, 200)) {
    return 'portfolioSettings.maxLeverage must be in [0.01, 200]';
  }
  if (raw.maxDailyLossPct !== undefined && raw.maxDailyLossPct !== null && !isFiniteInRange(raw.maxDailyLossPct, 0.0001, 100)) {
    return 'portfolioSettings.maxDailyLossPct must be null or in (0, 100]';
  }
  if (raw.maxDrawdownPct !== undefined && raw.maxDrawdownPct !== null && !isFiniteInRange(raw.maxDrawdownPct, 0.0001, 100)) {
    return 'portfolioSettings.maxDrawdownPct must be null or in (0, 100]';
  }
  if (raw.baseCurrency !== undefined && !isNonEmptyString(raw.baseCurrency)) {
    return 'portfolioSettings.baseCurrency must be a non-empty string';
  }
  if (raw.startingCapital !== undefined && !isFiniteInRange(raw.startingCapital, 0.01, 1e15)) {
    return 'portfolioSettings.startingCapital must be finite > 0';
  }
  if (raw.intrabarPolicy !== undefined && (typeof raw.intrabarPolicy !== 'string' || !VALID_INTRABAR_POLICIES.has(raw.intrabarPolicy))) {
    return 'portfolioSettings.intrabarPolicy is invalid';
  }
  if (raw.allocations !== undefined) {
    if (!Array.isArray(raw.allocations)) return 'portfolioSettings.allocations must be an array';
    for (let i = 0; i < raw.allocations.length; i++) {
      const al = raw.allocations[i];
      if (!isPlainObject(al)) return `portfolioSettings.allocations[${i}] must be an object`;
      const alUnknown = hasOnlyAllowedKeys(
        al,
        new Set(['id', 'strategyId', 'symbol', 'marketType', 'timeframe', 'capitalWeightPct', 'enabled'])
      );
      if (alUnknown) return `portfolioSettings.allocations[${i}].${alUnknown} is not an allowed field`;
      if (!isNonEmptyString(al.id) || !isNonEmptyString(al.strategyId) || !isNonEmptyString(al.symbol)) {
        return `portfolioSettings.allocations[${i}] requires non-empty id, strategyId, symbol`;
      }
      if (typeof al.marketType !== 'string' || !VALID_MARKET_TYPES.has(al.marketType as MarketType)) {
        return `portfolioSettings.allocations[${i}].marketType is invalid`;
      }
      if (typeof al.timeframe !== 'string' || !VALID_TIMEFRAMES.has(al.timeframe as Timeframe)) {
        return `portfolioSettings.allocations[${i}].timeframe is invalid`;
      }
      if (!isFiniteInRange(al.capitalWeightPct, 0, 100)) {
        return `portfolioSettings.allocations[${i}].capitalWeightPct must be in [0, 100]`;
      }
      if (typeof al.enabled !== 'boolean') {
        return `portfolioSettings.allocations[${i}].enabled must be boolean`;
      }
    }
  }
  return null;
}

function validateIndicatorConfig(item: unknown): IndicatorConfig | null {
  if (!isPlainObject(item)) return null;
  if (!isNonEmptyString(item.uid) || !isNonEmptyString(item.id)) return null;
  if (!isFiniteInRange(item.period, 0, 5000)) return null;
  if (!isNonEmptyString(item.color) || typeof item.visible !== 'boolean') return null;
  const width = item.width === undefined ? 1.4 : item.width;
  if (!isFiniteInRange(width, 0.01, 20)) return null;

  let cleanParams: Record<string, number | string | boolean> | undefined;
  if (item.params !== undefined) {
    if (!isPlainObject(item.params)) return null;
    const entries = Object.entries(item.params);
    if (entries.length > 100) return null;
    cleanParams = {};
    for (const [k, v] of entries) {
      if (!k.trim()) return null;
      if (typeof v !== 'string' && !isFiniteNumber(v) && typeof v !== 'boolean') {
        return null;
      }
      cleanParams[k] = v;
    }
  }

  if (item.kind !== undefined && item.kind !== 'builtin' && item.kind !== 'mevo-script') return null;
  if (item.scriptId !== undefined && !isNonEmptyString(item.scriptId)) return null;
  if (item.scriptName !== undefined && !isNonEmptyString(item.scriptName)) return null;
  if (item.scriptSource !== undefined && (typeof item.scriptSource !== 'string' || item.scriptSource.length > 200_000)) return null;
  if (item.scriptLangVersion !== undefined && !isNonEmptyString(item.scriptLangVersion)) return null;
  if (item.scriptOverlay !== undefined && typeof item.scriptOverlay !== 'boolean') return null;
  if (item.kind === 'mevo-script' && !isNonEmptyString(item.scriptId) && !isNonEmptyString(item.scriptSource)) {
    return null;
  }

  return {
    uid: item.uid,
    id: item.id,
    period: item.period,
    color: item.color,
    width,
    visible: item.visible,
    ...(cleanParams !== undefined ? { params: cleanParams } : {}),
    ...(item.kind !== undefined ? { kind: item.kind } : {}),
    ...(item.scriptId !== undefined ? { scriptId: item.scriptId } : {}),
    ...(item.scriptName !== undefined ? { scriptName: item.scriptName } : {}),
    ...(item.scriptSource !== undefined ? { scriptSource: item.scriptSource } : {}),
    ...(item.scriptLangVersion !== undefined ? { scriptLangVersion: item.scriptLangVersion } : {}),
    ...(item.scriptOverlay !== undefined ? { scriptOverlay: item.scriptOverlay } : {}),
  };
}

export function validateResearchPackageRecord(
  raw: unknown
): { ok: true; record: ResearchPackageRecord } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'package entry must be a JSON object' };
  }

  const obj = raw;
  if (!isNonEmptyString(obj.id)) return { ok: false, error: 'missing or empty "id"' };
  if (typeof obj.schemaVersion !== 'number' || !Number.isInteger(obj.schemaVersion) || obj.schemaVersion < 1) {
    return { ok: false, error: 'invalid "schemaVersion" (must be integer >= 1)' };
  }
  if (!isNonEmptyString(obj.title)) return { ok: false, error: 'missing or empty "title"' };
  if (typeof obj.description !== 'string') return { ok: false, error: 'missing or invalid "description"' };
  if (typeof obj.status !== 'string' || !VALID_PACKAGE_STATUSES.has(obj.status)) {
    return { ok: false, error: 'invalid "status" (expected active | archived)' };
  }
  if (!isNonEmptyString(obj.symbol)) return { ok: false, error: 'missing or empty "symbol"' };
  if (!isNonEmptyString(obj.exchange)) return { ok: false, error: 'missing or empty "exchange"' };
  if (typeof obj.marketType !== 'string' || !VALID_MARKET_TYPES.has(obj.marketType as MarketType)) {
    return { ok: false, error: 'invalid "marketType"' };
  }
  if (
    !Array.isArray(obj.timeframes) ||
    obj.timeframes.length === 0 ||
    !obj.timeframes.every((tf) => typeof tf === 'string' && VALID_TIMEFRAMES.has(tf as Timeframe))
  ) {
    return { ok: false, error: 'invalid "timeframes" (must be non-empty array of supported Timeframe codes)' };
  }
  if (!isNonEmptyString(obj.historicalPeriodLabel)) {
    return { ok: false, error: 'missing or empty "historicalPeriodLabel"' };
  }
  if (!isNonEmptyString(obj.providerIdentity)) {
    return { ok: false, error: 'missing or empty "providerIdentity"' };
  }
  if (!isNonEmptyString(obj.datasetFingerprint)) {
    return { ok: false, error: 'missing or empty "datasetFingerprint"' };
  }
  if (
    typeof obj.dataQualityState !== 'string' ||
    !VALID_QUALITY_STATES.has(obj.dataQualityState as DataQualityState)
  ) {
    return { ok: false, error: 'invalid "dataQualityState"' };
  }
  if (typeof obj.dataQualitySummary !== 'string') {
    return { ok: false, error: 'missing or invalid "dataQualitySummary"' };
  }
  if (!Array.isArray(obj.indicators)) {
    return { ok: false, error: '"indicators" must be an array' };
  }
  const validatedIndicators: IndicatorConfig[] = [];
  for (let i = 0; i < obj.indicators.length; i++) {
    const ind = validateIndicatorConfig(obj.indicators[i]);
    if (!ind) {
      return { ok: false, error: `invalid indicator entry at indicators[${i}]` };
    }
    validatedIndicators.push(ind);
  }

  const nestedValidators: Array<[keyof ResearchPackageRecord, (v: unknown) => string | null]> = [
    ['strategyConfig', validateStrategyConfig],
    ['backtestConfig', validateBacktestConfig],
    ['optimizationConfig', validateOptimizationConfig],
    ['monteCarloConfig', validateMonteCarloConfig],
    ['walkForwardConfig', validateWalkForwardConfig],
    ['portfolioSettings', validatePortfolioSettings],
  ];
  for (const [key, validator] of nestedValidators) {
    if (obj[key] !== undefined) {
      const err = validator(obj[key]);
      if (err) return { ok: false, error: err };
    }
  }

  if (!isStringArray(obj.replaySessionIds)) {
    return { ok: false, error: '"replaySessionIds" must be an array of strings' };
  }
  if (!isStringArray(obj.journalTradeIds)) {
    return { ok: false, error: '"journalTradeIds" must be an array of strings' };
  }
  if (typeof obj.regimeSummary !== 'string') {
    return { ok: false, error: 'missing or invalid "regimeSummary"' };
  }
  if (
    typeof obj.regimePrimaryLabel !== 'string' ||
    !VALID_REGIME_LABELS.has(obj.regimePrimaryLabel as RegimeLabel)
  ) {
    return { ok: false, error: 'invalid "regimePrimaryLabel"' };
  }
  if (!isStringArray(obj.evidenceIds)) {
    return { ok: false, error: '"evidenceIds" must be an array of strings' };
  }
  if (
    typeof obj.evidenceSnapshotCount !== 'number' ||
    !Number.isInteger(obj.evidenceSnapshotCount) ||
    obj.evidenceSnapshotCount < 0
  ) {
    return { ok: false, error: 'invalid "evidenceSnapshotCount" (must be integer >= 0)' };
  }
  if (typeof obj.annotationsSummary !== 'string') {
    return { ok: false, error: 'missing or invalid "annotationsSummary"' };
  }
  if (typeof obj.aiAnalysisSummary !== 'string') {
    return { ok: false, error: 'missing or invalid "aiAnalysisSummary"' };
  }
  if (typeof obj.conclusions !== 'string') {
    return { ok: false, error: 'missing or invalid "conclusions"' };
  }
  if (!isStringArray(obj.limitations)) {
    return { ok: false, error: '"limitations" must be an array of strings' };
  }
  if (!isStringArray(obj.tags)) {
    return { ok: false, error: '"tags" must be an array of strings' };
  }
  if (
    typeof obj.reproducibilityStatus !== 'string' ||
    !VALID_REPRODUCIBILITY_STATUSES.has(obj.reproducibilityStatus)
  ) {
    return { ok: false, error: 'invalid "reproducibilityStatus"' };
  }
  if (!isValidIsoTimestamp(obj.createdAt)) {
    return { ok: false, error: 'invalid "createdAt" ISO timestamp' };
  }
  if (!isValidIsoTimestamp(obj.updatedAt)) {
    return { ok: false, error: 'invalid "updatedAt" ISO timestamp' };
  }

  return {
    ok: true,
    record: {
      id: obj.id.trim(),
      schemaVersion: INTELLIGENCE_SCHEMA_VERSION,
      title: obj.title.trim(),
      description: obj.description,
      status: obj.status as 'active' | 'archived',
      symbol: obj.symbol.trim(),
      exchange: obj.exchange.trim(),
      marketType: obj.marketType as MarketType,
      timeframes: [...(obj.timeframes as Timeframe[])],
      historicalPeriodLabel: obj.historicalPeriodLabel.trim(),
      providerIdentity: obj.providerIdentity.trim(),
      datasetFingerprint: obj.datasetFingerprint.trim(),
      dataQualityState: obj.dataQualityState as DataQualityState,
      dataQualitySummary: obj.dataQualitySummary,
      indicators: validatedIndicators,
      ...(obj.strategyConfig !== undefined ? { strategyConfig: obj.strategyConfig as Record<string, unknown> } : {}),
      ...(obj.backtestConfig !== undefined ? { backtestConfig: obj.backtestConfig as Record<string, unknown> } : {}),
      ...(obj.optimizationConfig !== undefined ? { optimizationConfig: obj.optimizationConfig as Record<string, unknown> } : {}),
      ...(obj.monteCarloConfig !== undefined ? { monteCarloConfig: obj.monteCarloConfig as Record<string, unknown> } : {}),
      ...(obj.walkForwardConfig !== undefined ? { walkForwardConfig: obj.walkForwardConfig as Record<string, unknown> } : {}),
      ...(obj.portfolioSettings !== undefined ? { portfolioSettings: obj.portfolioSettings as Record<string, unknown> } : {}),
      replaySessionIds: [...obj.replaySessionIds],
      journalTradeIds: [...obj.journalTradeIds],
      regimeSummary: obj.regimeSummary,
      regimePrimaryLabel: obj.regimePrimaryLabel as RegimeLabel,
      evidenceIds: [...obj.evidenceIds],
      evidenceSnapshotCount: obj.evidenceSnapshotCount,
      annotationsSummary: obj.annotationsSummary,
      aiAnalysisSummary: obj.aiAnalysisSummary,
      conclusions: obj.conclusions,
      limitations: [...obj.limitations],
      tags: [...obj.tags],
      reproducibilityStatus: obj.reproducibilityStatus as ResearchPackageRecord['reproducibilityStatus'],
      createdAt: obj.createdAt,
      updatedAt: obj.updatedAt,
    },
  };
}

export function loadResearchPackages(): {
  packages: ResearchPackageRecord[];
  warning: string | null;
  rawStorageJson: string | null;
  droppedCount: number;
  validationErrors: string[];
} {
  const store = safeStorage();
  if (!store) {
    return {
      packages: [],
      warning: 'localStorage unavailable.',
      rawStorageJson: null,
      droppedCount: 0,
      validationErrors: [],
    };
  }
  let raw: string | null = null;
  try {
    raw = store.getItem(RESEARCH_PACKAGES_KEY);
    if (!raw) {
      return { packages: [], warning: null, rawStorageJson: null, droppedCount: 0, validationErrors: [] };
    }
    const parsed = sanitizeImportedValue(JSON.parse(raw));
    if (!Array.isArray(parsed)) {
      return {
        packages: [],
        warning: 'Research package store invalid (expected JSON array). Original raw data preserved for recovery export.',
        rawStorageJson: raw,
        droppedCount: 1,
        validationErrors: ['Root JSON value is not an array.'],
      };
    }
    const valid: ResearchPackageRecord[] = [];
    const validationErrors: string[] = [];
    for (let i = 0; i < parsed.length; i++) {
      const checked = validateResearchPackageRecord(parsed[i]);
      if (checked.ok) {
        valid.push(checked.record);
      } else {
        validationErrors.push(`Stored entry #${i + 1}: ${checked.error}`);
      }
    }
    const dropped = parsed.length - valid.length;
    return {
      packages: valid,
      warning:
        dropped > 0
          ? `Skipped ${dropped} malformed stored research package(s). Original stored data was NOT overwritten — export a recovery backup before cleaning storage.`
          : null,
      rawStorageJson: dropped > 0 ? raw : null,
      droppedCount: dropped,
      validationErrors,
    };
  } catch (err) {
    return {
      packages: [],
      warning: `${err instanceof Error ? err.message : 'Failed to load packages.'} Original raw data preserved for recovery export.`,
      rawStorageJson: raw,
      droppedCount: raw ? 1 : 0,
      validationErrors: [err instanceof Error ? err.message : 'JSON parse error'],
    };
  }
}

export function saveResearchPackages(packages: ResearchPackageRecord[]): { ok: boolean; error?: string } {
  const store = safeStorage();
  if (!store) return { ok: false, error: 'localStorage unavailable.' };
  try {
    store.setItem(RESEARCH_PACKAGES_KEY, JSON.stringify(packages));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Research package storage quota error.' };
  }
}

export function duplicateResearchPackage(source: ResearchPackageRecord): ResearchPackageRecord {
  const now = new Date().toISOString();
  return {
    ...JSON.parse(JSON.stringify(source)),
    id: generatePackageId(),
    title: `${source.title} (Copy)`,
    status: 'active',
    createdAt: now,
    updatedAt: now,
  };
}

export function exportResearchPackageJson(packages: ResearchPackageRecord[]): string {
  return JSON.stringify(
    {
      format: 'mevo_research_packages',
      schemaVersion: INTELLIGENCE_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      count: packages.length,
      packages,
    },
    null,
    2
  );
}

function sanitizeImportedValue(val: unknown): unknown {
  if (Array.isArray(val)) return val.map(sanitizeImportedValue);
  if (val && typeof val === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      clean[k] = sanitizeImportedValue(v);
    }
    return clean;
  }
  return val;
}

export function importResearchPackagesJson(
  existing: ResearchPackageRecord[],
  rawJson: string
): {
  packages: ResearchPackageRecord[];
  imported: number;
  skipped: number;
  validationErrors?: string[];
  error?: string;
} {
  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    return { packages: existing, imported: 0, skipped: 0, error: 'Empty research packages input.' };
  }
  if (rawJson.length > 5 * 1024 * 1024) {
    return { packages: existing, imported: 0, skipped: 0, error: 'Research package bundle exceeds the 5MB limit.' };
  }
  try {
    const parsed = sanitizeImportedValue(JSON.parse(rawJson)) as Record<string, unknown>;
    const rawList = Array.isArray(parsed)
      ? parsed
      : isPlainObject(parsed) && Array.isArray(parsed.packages)
        ? parsed.packages
        : null;
    if (!rawList) {
      return {
        packages: existing,
        imported: 0,
        skipped: 0,
        error: 'Expected a JSON array of research packages or an object with a "packages" array.',
      };
    }
    if (!rawList.length) {
      return { packages: existing, imported: 0, skipped: 0, error: 'No packages found in import payload.' };
    }
    const ids = new Set(existing.map((p) => p.id));
    const added: ResearchPackageRecord[] = [];
    const validationErrors: string[] = [];
    let skipped = 0;

    for (let i = 0; i < rawList.length; i++) {
      const checked = validateResearchPackageRecord(rawList[i]);
      if (!checked.ok) {
        skipped++;
        validationErrors.push(`Entry #${i + 1}: ${checked.error}`);
        continue;
      }
      if (ids.has(checked.record.id)) {
        skipped++;
        validationErrors.push(`Entry #${i + 1} (${checked.record.id}): duplicate package id`);
        continue;
      }
      ids.add(checked.record.id);
      added.push(checked.record);
    }

    if (added.length === 0 && validationErrors.length > 0) {
      return {
        packages: existing,
        imported: 0,
        skipped,
        validationErrors,
        error: `No valid research packages imported (${validationErrors[0]}).`,
      };
    }

    return {
      packages: [...added, ...existing],
      imported: added.length,
      skipped,
      ...(validationErrors.length > 0 ? { validationErrors } : {}),
    };
  } catch (err) {
    return {
      packages: existing,
      imported: 0,
      skipped: 0,
      error: err instanceof Error ? err.message : 'Invalid JSON file.',
    };
  }
}

export function formatResearchPackageMarkdown(pkg: ResearchPackageRecord): string {
  const lines = [
    `# ${pkg.title}`,
    `Package ID: \`${pkg.id}\` | Status: ${pkg.status.toUpperCase()} | Updated: ${pkg.updatedAt}`,
    '',
    '## 1. Research Objective',
    pkg.description || 'No description provided.',
    '',
    '## 2. Instrument & Data Provenance',
    `- **Instrument**: ${pkg.symbol} (${pkg.marketType.toUpperCase()} · ${pkg.exchange})`,
    `- **Timeframes**: ${pkg.timeframes.join(', ')}`,
    `- **Historical Period**: ${pkg.historicalPeriodLabel}`,
    `- **Provider Identity**: ${pkg.providerIdentity}`,
    `- **Dataset Fingerprint**: \`${pkg.datasetFingerprint}\``,
    `- **Reproducibility Scope**: ${pkg.reproducibilityStatus.replace(/_/g, ' ').toUpperCase()}`,
    '',
    '## 3. Data Quality Assessment',
    `- **State**: ${pkg.dataQualityState.toUpperCase()}`,
    `- **Summary**: ${pkg.dataQualitySummary}`,
    '',
    '## 4. Configuration & Regime Context',
    `- **Active Indicators**: ${pkg.indicators.filter((i) => i.visible).map((i) => `${i.id.toUpperCase()}(${i.period || 'auto'})`).join(', ') || 'None'}`,
    `- **Market Regime**: ${pkg.regimePrimaryLabel.replace(/_/g, ' ').toUpperCase()} — ${pkg.regimeSummary}`,
    `- **Linked Replay Sessions**: ${pkg.replaySessionIds.length}`,
    `- **Linked Journal Trades**: ${pkg.journalTradeIds.length}`,
    `- **Linked Evidence Records**: ${pkg.evidenceIds.length}`,
    '',
    '## 5. Findings & AI Analysis Draft',
    pkg.aiAnalysisSummary || 'No AI analysis draft attached.',
    '',
    '## 6. Research Conclusions',
    pkg.conclusions || 'Pending user review and conclusion.',
    '',
    '## 7. Known Limitations',
    ...pkg.limitations.map((l) => `- ${l}`),
  ];
  return lines.join('\n');
}
