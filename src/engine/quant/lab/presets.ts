/**
 * MEVO Charts — Quant Research Lab Strategy Presets, Factories & Validator
 *
 * All presets use the generic StrategyDefinition rule schema executed by the
 * universal simulator — zero strategy-specific hardcoded engines.
 */

import { DEFAULT_RISK_CONFIG } from './costsAndRisk';
import type {
  ConditionGroup,
  OperandRef,
  RuleCondition,
  StrategyDefinition,
} from './types';

function uid(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}`;
}

export function createEmptyConditionGroup(logic: 'AND' | 'OR' = 'AND'): ConditionGroup {
  return { kind: 'group', id: uid('grp'), logic, items: [] };
}

export function createDefaultRule(
  left?: OperandRef,
  op: RuleCondition['op'] = '>',
  right?: OperandRef
): RuleCondition {
  return {
    kind: 'condition',
    id: uid('cond'),
    left: left || { kind: 'price', priceField: 'close', offset: 0 },
    op,
    right: right || { kind: 'indicator', indicatorId: 'ema', period: 20, output: 'value', offset: 0 },
  };
}

export function createBlankStrategy(name = 'New Custom Strategy'): StrategyDefinition {
  const now = new Date().toISOString();
  return {
    id: `strat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    version: 1,
    description: 'Custom visual rule strategy.',
    category: 'hybrid',
    tags: ['custom'],
    directionMode: 'both',
    entryLong: {
      kind: 'group',
      id: uid('grp'),
      logic: 'AND',
      items: [
        createDefaultRule(
          { kind: 'indicator', indicatorId: 'ema', periodParamId: 'fastLen', period: 12, output: 'value' },
          'crosses_above',
          { kind: 'indicator', indicatorId: 'ema', periodParamId: 'slowLen', period: 26, output: 'value' }
        ),
      ],
    },
    entryShort: {
      kind: 'group',
      id: uid('grp'),
      logic: 'AND',
      items: [
        createDefaultRule(
          { kind: 'indicator', indicatorId: 'ema', periodParamId: 'fastLen', period: 12, output: 'value' },
          'crosses_below',
          { kind: 'indicator', indicatorId: 'ema', periodParamId: 'slowLen', period: 26, output: 'value' }
        ),
      ],
    },
    exitLong: createEmptyConditionGroup('OR'),
    exitShort: createEmptyConditionGroup('OR'),
    exits: {
      stopLossType: 'atr_mult',
      stopLossValue: 1.5,
      stopLossParamId: 'stopMult',
      atrPeriod: 14,
      takeProfitType: 'rr_mult',
      takeProfitValue: 2.0,
      takeProfitParamId: 'rrTarget',
      trailingStopType: 'none',
      trailingStopValue: 2.0,
      breakEvenEnabled: false,
      breakEvenTriggerR: 1.0,
      breakEvenOffsetBps: 5,
      partialExits: [],
      maxHoldBars: null,
      exitOnOppositeSignal: true,
      reverseOnOppositeSignal: false,
    },
    orders: {
      entryOrderType: 'market',
      entryOffsetBps: 0,
      orderExpiryBars: 3,
    },
    risk: { ...DEFAULT_RISK_CONFIG },
    sessionFilter: {
      enabled: false,
      allowedSessions: ['london', 'overlap', 'ny'],
      allowedDaysUtc: [0, 1, 2, 3, 4, 5, 6],
      startHourUtc: 0,
      endHourUtc: 0,
    },
    regimeFilter: {
      enabled: false,
      allowedRegimes: ['trending_up', 'trending_down'],
    },
    parameters: [
      { id: 'fastLen', label: 'Fast EMA Length', type: 'int', value: 12, min: 4, max: 40, step: 2 },
      { id: 'slowLen', label: 'Slow EMA Length', type: 'int', value: 26, min: 14, max: 100, step: 4 },
      { id: 'stopMult', label: 'ATR Stop Mult', type: 'float', value: 1.5, min: 0.75, max: 4.0, step: 0.25 },
      { id: 'rrTarget', label: 'Reward:Risk Target', type: 'float', value: 2.0, min: 1.0, max: 5.0, step: 0.5 },
    ],
    createdAt: now,
    updatedAt: now,
  };
}

const TS_BASE = '2026-01-01T00:00:00.000Z';

export const PRESET_STRATEGIES: StrategyDefinition[] = [
  {
    id: 'preset_ema_rsi_trend',
    name: 'EMA Cross + RSI Trend',
    version: 1,
    description: 'Momentum-filtered moving average crossover with ATR stop-loss and R-multiple take-profit.',
    category: 'trend',
    tags: ['trend', 'ema', 'rsi', 'preset'],
    directionMode: 'both',
    entryLong: {
      kind: 'group',
      id: 'p1_el',
      logic: 'AND',
      items: [
        {
          kind: 'condition',
          id: 'p1_el_1',
          left: { kind: 'indicator', indicatorId: 'ema', periodParamId: 'fastLen', period: 12, output: 'value' },
          op: 'crosses_above',
          right: { kind: 'indicator', indicatorId: 'ema', periodParamId: 'slowLen', period: 26, output: 'value' },
        },
        {
          kind: 'condition',
          id: 'p1_el_2',
          left: { kind: 'indicator', indicatorId: 'rsi', period: 14, output: 'value' },
          op: '>=',
          right: { kind: 'literal', literalValue: 48 },
        },
        {
          kind: 'condition',
          id: 'p1_el_3',
          left: { kind: 'indicator', indicatorId: 'rsi', period: 14, output: 'value' },
          op: '<=',
          right: { kind: 'literal', literalValue: 74 },
        },
      ],
    },
    entryShort: {
      kind: 'group',
      id: 'p1_es',
      logic: 'AND',
      items: [
        {
          kind: 'condition',
          id: 'p1_es_1',
          left: { kind: 'indicator', indicatorId: 'ema', periodParamId: 'fastLen', period: 12, output: 'value' },
          op: 'crosses_below',
          right: { kind: 'indicator', indicatorId: 'ema', periodParamId: 'slowLen', period: 26, output: 'value' },
        },
        {
          kind: 'condition',
          id: 'p1_es_2',
          left: { kind: 'indicator', indicatorId: 'rsi', period: 14, output: 'value' },
          op: '<=',
          right: { kind: 'literal', literalValue: 52 },
        },
        {
          kind: 'condition',
          id: 'p1_es_3',
          left: { kind: 'indicator', indicatorId: 'rsi', period: 14, output: 'value' },
          op: '>=',
          right: { kind: 'literal', literalValue: 26 },
        },
      ],
    },
    exitLong: createEmptyConditionGroup('OR'),
    exitShort: createEmptyConditionGroup('OR'),
    exits: {
      stopLossType: 'atr_mult',
      stopLossValue: 1.5,
      stopLossParamId: 'stopMult',
      atrPeriod: 14,
      takeProfitType: 'rr_mult',
      takeProfitValue: 2.0,
      takeProfitParamId: 'rrTarget',
      trailingStopType: 'none',
      trailingStopValue: 2.0,
      breakEvenEnabled: true,
      breakEvenTriggerR: 1.0,
      breakEvenOffsetBps: 6,
      partialExits: [],
      maxHoldBars: null,
      exitOnOppositeSignal: true,
      reverseOnOppositeSignal: false,
    },
    orders: { entryOrderType: 'market', entryOffsetBps: 0, orderExpiryBars: 3 },
    risk: { ...DEFAULT_RISK_CONFIG },
    sessionFilter: { enabled: false, allowedSessions: [], allowedDaysUtc: [0, 1, 2, 3, 4, 5, 6], startHourUtc: 0, endHourUtc: 0 },
    regimeFilter: { enabled: false, allowedRegimes: ['trending_up', 'trending_down'] },
    parameters: [
      { id: 'fastLen', label: 'Fast EMA', type: 'int', value: 12, min: 5, max: 30, step: 1 },
      { id: 'slowLen', label: 'Slow EMA', type: 'int', value: 26, min: 15, max: 80, step: 5 },
      { id: 'stopMult', label: 'ATR Stop Mult', type: 'float', value: 1.5, min: 0.75, max: 3.5, step: 0.25 },
      { id: 'rrTarget', label: 'Reward:Risk', type: 'float', value: 2.0, min: 1.0, max: 4.5, step: 0.5 },
    ],
    isPreset: true,
    createdAt: TS_BASE,
    updatedAt: TS_BASE,
  },
  {
    id: 'preset_bb_mean_rev',
    name: 'Bollinger Mean Reversion',
    version: 1,
    description: 'Fades extreme closes outside Bollinger Bands when confirmed by RSI exhaustion; exits at band midline.',
    category: 'mean_reversion',
    tags: ['mean-reversion', 'bollinger', 'rsi', 'preset'],
    directionMode: 'both',
    entryLong: {
      kind: 'group',
      id: 'p2_el',
      logic: 'AND',
      items: [
        {
          kind: 'condition',
          id: 'p2_el_1',
          left: { kind: 'price', priceField: 'close' },
          op: '<',
          right: { kind: 'indicator', indicatorId: 'bb', periodParamId: 'bbLen', period: 20, multParamId: 'bbMult', mult: 2.0, output: 'dn' },
        },
        {
          kind: 'condition',
          id: 'p2_el_2',
          left: { kind: 'indicator', indicatorId: 'rsi', period: 14, output: 'value' },
          op: '<=',
          right: { kind: 'param', paramId: 'rsiLow' },
        },
      ],
    },
    entryShort: {
      kind: 'group',
      id: 'p2_es',
      logic: 'AND',
      items: [
        {
          kind: 'condition',
          id: 'p2_es_1',
          left: { kind: 'price', priceField: 'close' },
          op: '>',
          right: { kind: 'indicator', indicatorId: 'bb', periodParamId: 'bbLen', period: 20, multParamId: 'bbMult', mult: 2.0, output: 'up' },
        },
        {
          kind: 'condition',
          id: 'p2_es_2',
          left: { kind: 'indicator', indicatorId: 'rsi', period: 14, output: 'value' },
          op: '>=',
          right: { kind: 'param', paramId: 'rsiHigh' },
        },
      ],
    },
    exitLong: {
      kind: 'group',
      id: 'p2_xl',
      logic: 'OR',
      items: [
        {
          kind: 'condition',
          id: 'p2_xl_1',
          left: { kind: 'price', priceField: 'close' },
          op: '>=',
          right: { kind: 'indicator', indicatorId: 'bb', periodParamId: 'bbLen', period: 20, multParamId: 'bbMult', mult: 2.0, output: 'mid' },
        },
      ],
    },
    exitShort: {
      kind: 'group',
      id: 'p2_xs',
      logic: 'OR',
      items: [
        {
          kind: 'condition',
          id: 'p2_xs_1',
          left: { kind: 'price', priceField: 'close' },
          op: '<=',
          right: { kind: 'indicator', indicatorId: 'bb', periodParamId: 'bbLen', period: 20, multParamId: 'bbMult', mult: 2.0, output: 'mid' },
        },
      ],
    },
    exits: {
      stopLossType: 'atr_mult',
      stopLossValue: 2.0,
      atrPeriod: 14,
      takeProfitType: 'none',
      takeProfitValue: 2.5,
      trailingStopType: 'none',
      trailingStopValue: 2.0,
      breakEvenEnabled: false,
      breakEvenTriggerR: 1.0,
      breakEvenOffsetBps: 4,
      partialExits: [],
      maxHoldBars: 48,
      exitOnOppositeSignal: true,
      reverseOnOppositeSignal: false,
    },
    orders: { entryOrderType: 'market', entryOffsetBps: 0, orderExpiryBars: 3 },
    risk: { ...DEFAULT_RISK_CONFIG, pctEquityRisk: 0.75 },
    sessionFilter: { enabled: false, allowedSessions: [], allowedDaysUtc: [0, 1, 2, 3, 4, 5, 6], startHourUtc: 0, endHourUtc: 0 },
    regimeFilter: { enabled: false, allowedRegimes: ['ranging', 'low_vol'] },
    parameters: [
      { id: 'bbLen', label: 'BB Period', type: 'int', value: 20, min: 10, max: 50, step: 5 },
      { id: 'bbMult', label: 'BB Std Mult', type: 'float', value: 2.0, min: 1.5, max: 3.0, step: 0.25 },
      { id: 'rsiLow', label: 'RSI Oversold', type: 'int', value: 32, min: 20, max: 45, step: 3 },
      { id: 'rsiHigh', label: 'RSI Overbought', type: 'int', value: 68, min: 55, max: 80, step: 3 },
    ],
    isPreset: true,
    createdAt: TS_BASE,
    updatedAt: TS_BASE,
  },
  {
    id: 'preset_donchian_breakout',
    name: 'Donchian ADX Breakout',
    version: 1,
    description: 'Breaks prior Donchian channel extremes with ADX trend-strength filter, partial take-profit, and trailing stop.',
    category: 'breakout',
    tags: ['breakout', 'donchian', 'adx', 'partial-tp', 'preset'],
    directionMode: 'both',
    entryLong: {
      kind: 'group',
      id: 'p3_el',
      logic: 'AND',
      items: [
        {
          kind: 'condition',
          id: 'p3_el_1',
          left: { kind: 'price', priceField: 'close' },
          op: '>',
          right: { kind: 'indicator', indicatorId: 'dc', periodParamId: 'dcLen', period: 20, output: 'upper', offset: 1 },
        },
        {
          kind: 'condition',
          id: 'p3_el_2',
          left: { kind: 'indicator', indicatorId: 'adx', period: 14, output: 'adx' },
          op: '>=',
          right: { kind: 'param', paramId: 'minAdx' },
        },
      ],
    },
    entryShort: {
      kind: 'group',
      id: 'p3_es',
      logic: 'AND',
      items: [
        {
          kind: 'condition',
          id: 'p3_es_1',
          left: { kind: 'price', priceField: 'close' },
          op: '<',
          right: { kind: 'indicator', indicatorId: 'dc', periodParamId: 'dcLen', period: 20, output: 'lower', offset: 1 },
        },
        {
          kind: 'condition',
          id: 'p3_es_2',
          left: { kind: 'indicator', indicatorId: 'adx', period: 14, output: 'adx' },
          op: '>=',
          right: { kind: 'param', paramId: 'minAdx' },
        },
      ],
    },
    exitLong: createEmptyConditionGroup('OR'),
    exitShort: createEmptyConditionGroup('OR'),
    exits: {
      stopLossType: 'atr_mult',
      stopLossValue: 2.0,
      atrPeriod: 14,
      takeProfitType: 'rr_mult',
      takeProfitValue: 3.0,
      trailingStopType: 'atr_mult',
      trailingStopValue: 2.5,
      breakEvenEnabled: true,
      breakEvenTriggerR: 1.2,
      breakEvenOffsetBps: 8,
      partialExits: [
        { id: 'pe_1', triggerType: 'rr', triggerValue: 1.5, closePct: 50 },
      ],
      maxHoldBars: null,
      exitOnOppositeSignal: true,
      reverseOnOppositeSignal: true,
    },
    orders: { entryOrderType: 'market', entryOffsetBps: 0, orderExpiryBars: 3 },
    risk: { ...DEFAULT_RISK_CONFIG },
    sessionFilter: { enabled: false, allowedSessions: [], allowedDaysUtc: [0, 1, 2, 3, 4, 5, 6], startHourUtc: 0, endHourUtc: 0 },
    regimeFilter: { enabled: false, allowedRegimes: ['trending_up', 'trending_down', 'high_vol'] },
    parameters: [
      { id: 'dcLen', label: 'Donchian Length', type: 'int', value: 20, min: 10, max: 55, step: 5 },
      { id: 'minAdx', label: 'Min ADX', type: 'int', value: 20, min: 12, max: 35, step: 4 },
    ],
    isPreset: true,
    createdAt: TS_BASE,
    updatedAt: TS_BASE,
  },
  {
    id: 'preset_supertrend_session',
    name: 'Supertrend Active Sessions',
    version: 1,
    description: 'Trades Supertrend direction flips restricted to London, NY, and Overlap UTC sessions.',
    category: 'trend',
    tags: ['supertrend', 'session', 'preset'],
    directionMode: 'both',
    entryLong: {
      kind: 'group',
      id: 'p4_el',
      logic: 'AND',
      items: [
        {
          kind: 'condition',
          id: 'p4_el_1',
          left: { kind: 'indicator', indicatorId: 'supertrend', periodParamId: 'stLen', period: 10, multParamId: 'stMult', mult: 3, output: 'dir' },
          op: '==',
          right: { kind: 'literal', literalValue: 1 },
        },
        {
          kind: 'condition',
          id: 'p4_el_2',
          left: { kind: 'indicator', indicatorId: 'supertrend', periodParamId: 'stLen', period: 10, multParamId: 'stMult', mult: 3, output: 'dir', offset: 1 },
          op: '==',
          right: { kind: 'literal', literalValue: -1 },
        },
      ],
    },
    entryShort: {
      kind: 'group',
      id: 'p4_es',
      logic: 'AND',
      items: [
        {
          kind: 'condition',
          id: 'p4_es_1',
          left: { kind: 'indicator', indicatorId: 'supertrend', periodParamId: 'stLen', period: 10, multParamId: 'stMult', mult: 3, output: 'dir' },
          op: '==',
          right: { kind: 'literal', literalValue: -1 },
        },
        {
          kind: 'condition',
          id: 'p4_es_2',
          left: { kind: 'indicator', indicatorId: 'supertrend', periodParamId: 'stLen', period: 10, multParamId: 'stMult', mult: 3, output: 'dir', offset: 1 },
          op: '==',
          right: { kind: 'literal', literalValue: 1 },
        },
      ],
    },
    exitLong: {
      kind: 'group',
      id: 'p4_xl',
      logic: 'OR',
      items: [
        {
          kind: 'condition',
          id: 'p4_xl_1',
          left: { kind: 'indicator', indicatorId: 'supertrend', periodParamId: 'stLen', period: 10, multParamId: 'stMult', mult: 3, output: 'dir' },
          op: '==',
          right: { kind: 'literal', literalValue: -1 },
        },
      ],
    },
    exitShort: {
      kind: 'group',
      id: 'p4_xs',
      logic: 'OR',
      items: [
        {
          kind: 'condition',
          id: 'p4_xs_1',
          left: { kind: 'indicator', indicatorId: 'supertrend', periodParamId: 'stLen', period: 10, multParamId: 'stMult', mult: 3, output: 'dir' },
          op: '==',
          right: { kind: 'literal', literalValue: 1 },
        },
      ],
    },
    exits: {
      stopLossType: 'atr_mult',
      stopLossValue: 2.0,
      atrPeriod: 14,
      takeProfitType: 'none',
      takeProfitValue: 3.0,
      trailingStopType: 'atr_mult',
      trailingStopValue: 2.5,
      breakEvenEnabled: false,
      breakEvenTriggerR: 1.0,
      breakEvenOffsetBps: 5,
      partialExits: [],
      maxHoldBars: null,
      exitOnOppositeSignal: true,
      reverseOnOppositeSignal: false,
    },
    orders: { entryOrderType: 'market', entryOffsetBps: 0, orderExpiryBars: 3 },
    risk: { ...DEFAULT_RISK_CONFIG },
    sessionFilter: {
      enabled: true,
      allowedSessions: ['london', 'overlap', 'ny'],
      allowedDaysUtc: [0, 1, 2, 3, 4, 5, 6],
      startHourUtc: 7,
      endHourUtc: 21,
    },
    regimeFilter: { enabled: false, allowedRegimes: ['trending_up', 'trending_down'] },
    parameters: [
      { id: 'stLen', label: 'Supertrend Period', type: 'int', value: 10, min: 7, max: 21, step: 2 },
      { id: 'stMult', label: 'Supertrend Mult', type: 'float', value: 3.0, min: 1.5, max: 4.5, step: 0.5 },
    ],
    isPreset: true,
    createdAt: TS_BASE,
    updatedAt: TS_BASE,
  },
  {
    id: 'preset_macd_mtf',
    name: 'MACD + 4H EMA Filter (MTF)',
    version: 1,
    description: 'MACD momentum crossover filtered by strictly causal closed-bar 4H EMA trend direction.',
    category: 'momentum',
    tags: ['macd', 'mtf', '4h', 'preset'],
    directionMode: 'both',
    entryLong: {
      kind: 'group',
      id: 'p5_el',
      logic: 'AND',
      items: [
        {
          kind: 'condition',
          id: 'p5_el_1',
          left: { kind: 'indicator', indicatorId: 'macd', output: 'macd' },
          op: 'crosses_above',
          right: { kind: 'indicator', indicatorId: 'macd', output: 'sig' },
        },
        {
          kind: 'condition',
          id: 'p5_el_2',
          left: { kind: 'price', priceField: 'close' },
          op: '>',
          right: { kind: 'indicator', indicatorId: 'ema', periodParamId: 'htfEma', period: 50, output: 'value', timeframe: '4h' },
        },
      ],
    },
    entryShort: {
      kind: 'group',
      id: 'p5_es',
      logic: 'AND',
      items: [
        {
          kind: 'condition',
          id: 'p5_es_1',
          left: { kind: 'indicator', indicatorId: 'macd', output: 'macd' },
          op: 'crosses_below',
          right: { kind: 'indicator', indicatorId: 'macd', output: 'sig' },
        },
        {
          kind: 'condition',
          id: 'p5_es_2',
          left: { kind: 'price', priceField: 'close' },
          op: '<',
          right: { kind: 'indicator', indicatorId: 'ema', periodParamId: 'htfEma', period: 50, output: 'value', timeframe: '4h' },
        },
      ],
    },
    exitLong: createEmptyConditionGroup('OR'),
    exitShort: createEmptyConditionGroup('OR'),
    exits: {
      stopLossType: 'atr_mult',
      stopLossValue: 1.75,
      stopLossParamId: 'stopMult',
      atrPeriod: 14,
      takeProfitType: 'rr_mult',
      takeProfitValue: 2.2,
      takeProfitParamId: 'rrTarget',
      trailingStopType: 'none',
      trailingStopValue: 2.0,
      breakEvenEnabled: true,
      breakEvenTriggerR: 1.0,
      breakEvenOffsetBps: 5,
      partialExits: [],
      maxHoldBars: 72,
      exitOnOppositeSignal: true,
      reverseOnOppositeSignal: false,
    },
    orders: { entryOrderType: 'market', entryOffsetBps: 0, orderExpiryBars: 3 },
    risk: { ...DEFAULT_RISK_CONFIG },
    sessionFilter: { enabled: false, allowedSessions: [], allowedDaysUtc: [0, 1, 2, 3, 4, 5, 6], startHourUtc: 0, endHourUtc: 0 },
    regimeFilter: { enabled: false, allowedRegimes: ['trending_up', 'trending_down'] },
    parameters: [
      { id: 'htfEma', label: '4H Trend EMA', type: 'int', value: 50, min: 20, max: 120, step: 10 },
      { id: 'stopMult', label: 'ATR Stop Mult', type: 'float', value: 1.75, min: 1.0, max: 3.5, step: 0.25 },
      { id: 'rrTarget', label: 'Reward:Risk', type: 'float', value: 2.2, min: 1.0, max: 4.5, step: 0.4 },
    ],
    isPreset: true,
    createdAt: TS_BASE,
    updatedAt: TS_BASE,
  },
];

export interface StrategyValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function validateStrategyDefinition(def: unknown): StrategyValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!def || typeof def !== 'object') {
    return { valid: false, errors: ['Strategy definition must be an object.'], warnings };
  }
  const s = def as Partial<StrategyDefinition>;
  if (!s.name || typeof s.name !== 'string' || !s.name.trim()) {
    errors.push('Strategy name is required.');
  }
  if (!s.entryLong || s.entryLong.kind !== 'group') {
    errors.push('entryLong condition group is missing.');
  }
  if (!s.entryShort || s.entryShort.kind !== 'group') {
    errors.push('entryShort condition group is missing.');
  }
  if (!s.exits || typeof s.exits !== 'object') {
    errors.push('exits configuration is missing.');
  }
  if (!s.risk || typeof s.risk !== 'object') {
    errors.push('risk configuration is missing.');
  }

  const allowLong = s.directionMode === 'both' || s.directionMode === 'long';
  const allowShort = s.directionMode === 'both' || s.directionMode === 'short';
  const longCount = s.entryLong?.items?.length ?? 0;
  const shortCount = s.entryShort?.items?.length ?? 0;
  if (allowLong && longCount === 0 && (!allowShort || shortCount === 0)) {
    warnings.push('No entry conditions defined for enabled directions — backtest will emit 0 trades.');
  }
  if (s.exits?.stopLossType === 'none' && s.exits?.takeProfitType === 'none' && !s.exits?.maxHoldBars && !(s.exitLong?.items?.length) && !(s.exitShort?.items?.length)) {
    warnings.push('No stop-loss, take-profit, time stop, or exit rule configured — positions will only close at end of test or opposite signal.');
  }
  if ((s.risk?.leverage ?? 1) > 20) {
    warnings.push('Leverage exceeds 20x — liquidation physics are not modeled in OHLC bars.');
  }
  return { valid: errors.length === 0, errors, warnings };
}
