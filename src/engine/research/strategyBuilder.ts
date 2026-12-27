import type { Bar, MarketType, Timeframe } from '../../types/mevo.ts';
import { compileMevoScript, executeMevoScript } from '../mevoscript/runtime.ts';
import type { CompiledScript, ScriptExecutionResult } from '../mevoscript/types.ts';
import { DEFAULT_RISK_CONFIG, getDefaultCostModelForMarket } from '../quant/lab/costsAndRisk.ts';
import { runMonteCarloAnalysis } from '../quant/lab/monteCarlo.ts';
import { runStrategyOptimizer } from '../quant/lab/optimizer.ts';
import { createBlankStrategy, createDefaultRule, createEmptyConditionGroup } from '../quant/lab/presets.ts';
import { runUniversalBacktest } from '../quant/lab/simulator.ts';
import type {
  MonteCarloReport,
  OptimizerReport,
  PerformanceReport,
  StrategyDefinition,
  WalkForwardReport,
} from '../quant/lab/types.ts';
import { runUniversalWalkForward } from '../quant/lab/walkForward.ts';

export type StrategyTemplateFamily =
  | 'ema_trend_crossover'
  | 'trend_following'
  | 'supertrend_trend'
  | 'momentum_continuation'
  | 'pullback_continuation'
  | 'mean_reversion'
  | 'bollinger_rsi_mean_reversion'
  | 'vwap_reversion'
  | 'donchian_breakout'
  | 'volatility_expansion'
  | 'range_trading'
  | 'price_action_engulfing'
  | 'candle_pattern_combo'
  | 'market_structure_bos_choch'
  | 'liquidity_fvg_sweep'
  | 'multi_timeframe_pullback'
  | 'volume_spike_flow'
  | 'statistical_zscore'
  | 'regime_adaptive'
  | 'macd_momentum';

export const ALL_STRATEGY_TEMPLATE_FAMILIES: readonly StrategyTemplateFamily[] = [
  'ema_trend_crossover',
  'trend_following',
  'supertrend_trend',
  'momentum_continuation',
  'pullback_continuation',
  'mean_reversion',
  'bollinger_rsi_mean_reversion',
  'vwap_reversion',
  'donchian_breakout',
  'volatility_expansion',
  'range_trading',
  'price_action_engulfing',
  'candle_pattern_combo',
  'market_structure_bos_choch',
  'liquidity_fvg_sweep',
  'multi_timeframe_pullback',
  'volume_spike_flow',
  'statistical_zscore',
  'regime_adaptive',
  'macd_momentum',
] as const;

const VALID_FAMILY_SET = new Set<string>(ALL_STRATEGY_TEMPLATE_FAMILIES);

export interface ParsedStrategyIntent {
  needsClarification: boolean;
  clarifyingQuestions: string[];
  missingElements: string[];
  family: StrategyTemplateFamily | null;
  directionMode: 'both' | 'long' | 'short';
  fastPeriod: number;
  slowPeriod: number;
  rsiPeriod: number;
  rsiOversold: number;
  rsiOverbought: number;
  bbPeriod: number;
  bbMult: number;
  donchianPeriod: number;
  stopLossType: 'atr_mult' | 'fixed_pct';
  stopLossValue: number;
  takeProfitType: 'rr_mult' | 'fixed_pct';
  takeProfitValue: number;
  requireAdxFilter: boolean;
  adxThreshold: number;
  assumedDefaultsNote: string[];
  specSource?: 'natural_language' | 'structured_json';
}

export interface GeneratedStrategyBundle {
  intent: ParsedStrategyIntent;
  strategyDefinition: StrategyDefinition | null;
  mevoScriptSource: string | null;
  mevoScriptCompiled: CompiledScript | null;
  mevoScriptExecution: ScriptExecutionResult | null;
  backtestReport: PerformanceReport | null;
  buyAndHoldBaseline: {
    returnPct: number | null;
    maxDrawdownPct: number | null;
    strategyVsBuyAndHoldPct: number | null;
  } | null;
  walkForwardReport: WalkForwardReport | null;
  monteCarloReport: MonteCarloReport | null;
  parameterSensitivityReport: OptimizerReport | null;
  limitations: string[];
  honestScopeDisclosure: string;
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function extractNumberAfter(text: string, regex: RegExp, fallback: number): { value: number; matched: boolean } {
  const m = text.match(regex);
  if (!m) return { value: fallback, matched: false };
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? { value: n, matched: true } : { value: fallback, matched: false };
}

/**
 * Deterministically validates a structured JSON strategy specification (e.g. proposed by Gemini
 * or entered by an advanced researcher) without trusting arbitrary keys or out-of-range values.
 */
export function parseStrategySpecFromStructuredJson(
  raw: unknown
): { ok: true; intent: ParsedStrategyIntent } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Strategy spec must be a JSON object.' };
  }
  const obj = raw as Record<string, unknown>;
  const familyRaw = typeof obj.family === 'string' ? obj.family.trim().toLowerCase() : '';
  if (!VALID_FAMILY_SET.has(familyRaw)) {
    return {
      ok: false,
      error: `Unsupported or missing strategy family "${familyRaw}". Valid families: ${ALL_STRATEGY_TEMPLATE_FAMILIES.join(', ')}.`,
    };
  }
  const family = familyRaw as StrategyTemplateFamily;

  const dirRaw = typeof obj.directionMode === 'string' ? obj.directionMode.trim().toLowerCase() : 'both';
  if (dirRaw !== 'both' && dirRaw !== 'long' && dirRaw !== 'short') {
    return { ok: false, error: `Invalid directionMode "${dirRaw}". Expected "both", "long", or "short".` };
  }

  const slTypeRaw = typeof obj.stopLossType === 'string' ? obj.stopLossType.trim() : 'atr_mult';
  if (slTypeRaw !== 'atr_mult' && slTypeRaw !== 'fixed_pct') {
    return { ok: false, error: `Invalid stopLossType "${slTypeRaw}". Expected "atr_mult" or "fixed_pct".` };
  }

  const tpTypeRaw = typeof obj.takeProfitType === 'string' ? obj.takeProfitType.trim() : 'rr_mult';
  if (tpTypeRaw !== 'rr_mult' && tpTypeRaw !== 'fixed_pct') {
    return { ok: false, error: `Invalid takeProfitType "${tpTypeRaw}". Expected "rr_mult" or "fixed_pct".` };
  }

  const fastPeriod = Math.round(clampNum(obj.fastPeriod, 2, 100, 12));
  const slowRaw = Math.round(clampNum(obj.slowPeriod, 5, 250, 26));
  const slowPeriod = Math.max(fastPeriod + 1, slowRaw);
  const rsiPeriod = Math.round(clampNum(obj.rsiPeriod, 4, 60, 14));
  const rsiOversold = clampNum(obj.rsiOversold, 5, 49, 32);
  const rsiOverbought = clampNum(obj.rsiOverbought, 51, 95, 68);
  const bbPeriod = Math.round(clampNum(obj.bbPeriod, 5, 100, 20));
  const bbMult = clampNum(obj.bbMult, 0.5, 4.5, 2.0);
  const donchianPeriod = Math.round(clampNum(obj.donchianPeriod, 5, 120, 20));
  const stopLossValue = clampNum(obj.stopLossValue, slTypeRaw === 'atr_mult' ? 0.4 : 0.2, slTypeRaw === 'atr_mult' ? 8 : 25, 1.5);
  const takeProfitValue = clampNum(obj.takeProfitValue, tpTypeRaw === 'rr_mult' ? 0.5 : 0.3, tpTypeRaw === 'rr_mult' ? 10 : 50, 2.0);
  const requireAdxFilter = Boolean(obj.requireAdxFilter);
  const adxThreshold = clampNum(obj.adxThreshold, 10, 60, 20);

  const assumedDefaultsNote: string[] = [];
  if (obj.stopLossValue === undefined) {
    assumedDefaultsNote.push('Stop loss defaulted to 1.5x ATR(14) because stopLossValue was omitted.');
  }
  if (obj.takeProfitValue === undefined) {
    assumedDefaultsNote.push('Take profit defaulted to 2.0R because takeProfitValue was omitted.');
  }

  return {
    ok: true,
    intent: {
      needsClarification: false,
      clarifyingQuestions: [],
      missingElements: [],
      family,
      directionMode: dirRaw,
      fastPeriod,
      slowPeriod,
      rsiPeriod,
      rsiOversold,
      rsiOverbought,
      bbPeriod,
      bbMult,
      donchianPeriod,
      stopLossType: slTypeRaw,
      stopLossValue,
      takeProfitType: tpTypeRaw,
      takeProfitValue,
      requireAdxFilter,
      adxThreshold,
      assumedDefaultsNote,
      specSource: 'structured_json',
    },
  };
}

/**
 * Translates natural language strategy requests into an explicit structured rule & parameter intent.
 * Covers all 20 MEVO strategy families and refuses to invent undisclosed core entry logic when
 * prompt lacks a clear strategy family or rule specification.
 */
export function parseNaturalLanguageStrategy(promptText: string): ParsedStrategyIntent {
  const q = promptText.toLowerCase().trim();
  const missingElements: string[] = [];
  const clarifyingQuestions: string[] = [];
  const assumedDefaultsNote: string[] = [];

  const directionMode: 'both' | 'long' | 'short' =
    /\blong[- ]?only\b|\bonly long\b|\bbuy only\b/.test(q)
      ? 'long'
      : /\bshort[- ]?only\b|\bonly short\b|\bsell only\b/.test(q)
        ? 'short'
        : 'both';

  let family: StrategyTemplateFamily | null = null;
  if (/\b(z[- ]?score|statistical|stdev reversion|standard deviation reversion)\b/.test(q)) {
    family = 'statistical_zscore';
  } else if (/\b(liquidity|sweep|fvg|fair value gap|order block|imbalance)\b/.test(q)) {
    family = 'liquidity_fvg_sweep';
  } else if (/\b(bos|choch|mss|break of structure|change of character|market structure)\b/.test(q)) {
    family = 'market_structure_bos_choch';
  } else if (/\b(multi[- ]?timeframe|mtf)\b.*\b(pullback|trend|ema|entry)\b|\bmtf\b/.test(q)) {
    family = 'multi_timeframe_pullback';
  } else if (/\b(regime[- ]?adaptive|adaptive regime|switch.*regime)\b/.test(q)) {
    family = 'regime_adaptive';
  } else if (/\b(engulfing|price action)\b/.test(q)) {
    family = 'price_action_engulfing';
  } else if (/\b(hammer|doji|shooting star|pin ?bar|candle(?:stick)? pattern|marubozu)\b/.test(q)) {
    family = 'candle_pattern_combo';
  } else if (/\b(volume spike|volume surge|order ?flow|obv|mfi)\b/.test(q)) {
    family = 'volume_spike_flow';
  } else if (/\b(vwap)\b.*\b(reversion|fade|mean|band|revert)\b|\bvwap\b/.test(q)) {
    family = 'vwap_reversion';
  } else if (/\b(volatility expansion|squeeze|keltner|bb.*kc|expansion breakout)\b/.test(q)) {
    family = 'volatility_expansion';
  } else if (/\b(range trading|range[- ]?bound|support.*resistance.*range|oscillator range)\b/.test(q)) {
    family = 'range_trading';
  } else if (/\b(bollinger|bb|upper band|lower band)\b/.test(q)) {
    family = 'bollinger_rsi_mean_reversion';
  } else if (/\b(mean reversion|fade|reversion)\b/.test(q)) {
    family = 'mean_reversion';
  } else if (/\b(pullback|dip buy|retrace(?:ment)?)\b/.test(q)) {
    family = 'pullback_continuation';
  } else if (/\b(donchian|breakout|channel break|compression)\b/.test(q)) {
    family = 'donchian_breakout';
  } else if (/\b(supertrend)\b/.test(q)) {
    family = 'supertrend_trend';
  } else if (/\b(macd)\b/.test(q)) {
    family = 'macd_momentum';
  } else if (/\b(momentum continuation|momentum)\b/.test(q)) {
    family = 'momentum_continuation';
  } else if (/\b(trend[- ]?following)\b/.test(q) && !/\b(cross|crossover)\b/.test(q)) {
    family = 'trend_following';
  } else if (/\b(ema|sma|moving average|crossover|cross)\b/.test(q)) {
    family = 'ema_trend_crossover';
  } else if (/\b(rsi|stoch|cci)\b/.test(q)) {
    family = 'bollinger_rsi_mean_reversion';
  }

  if (!family) {
    missingElements.push('entry_rule_or_indicator_signal');
    clarifyingQuestions.push(
      'Which entry mechanism should define signals (e.g., EMA crossover, trend following, pullback continuation, Bollinger+RSI or VWAP mean reversion, Donchian breakout, volatility expansion, engulfing/candle pattern, BOS/CHoCH structure, liquidity/FVG sweep, volume spike, z-score, regime-adaptive, Supertrend, or MACD momentum)?'
    );
  }

  const fastMatch = extractNumberAfter(q, /(?:fast|ema|sma)\s*\(?\s*(\d{1,3})/i, 12);
  const slowMatch = extractNumberAfter(q, /(?:slow|long)\s*(?:ema|sma)?\s*\(?\s*(\d{1,3})/i, 26);
  const pairCross = q.match(/(?:ema|sma)\s*\(?\s*(\d{1,3})\s*(?:\/|,|and|vs|cross(?:es)?)\s*(\d{1,3})/i);
  const fastPeriod = pairCross ? Number(pairCross[1]) : fastMatch.value;
  const slowPeriod = pairCross ? Math.max(Number(pairCross[1]) + 1, Number(pairCross[2])) : Math.max(fastPeriod + 1, slowMatch.value);

  const rsiPeriod = extractNumberAfter(q, /rsi\s*\(?\s*(\d{1,3})/i, 14).value;
  const rsiOversold = extractNumberAfter(q, /(?:oversold|rsi\s*<)\s*(\d{1,2})/i, 32).value;
  const rsiOverbought = extractNumberAfter(q, /(?:overbought|rsi\s*>)\s*(\d{1,2})/i, 68).value;
  const bbPeriod = extractNumberAfter(q, /(?:bb|bollinger)\s*\(?\s*(\d{1,3})/i, 20).value;
  const bbMult = extractNumberAfter(q, /(?:std|mult|sd)\s*[:=]?\s*(\d+(?:\.\d+)?)/i, 2.0).value;
  const donchianPeriod = extractNumberAfter(q, /(?:donchian|dc|breakout)\s*\(?\s*(\d{1,3})/i, 20).value;

  const hasAtrStop = /(\d+(?:\.\d+)?)\s*\*?\s*atr\s*(?:stop|sl)?/i.exec(q);
  const hasPctStop = /(\d+(?:\.\d+)?)\s*%\s*(?:stop|sl|risk)/i.exec(q);
  let stopLossType: 'atr_mult' | 'fixed_pct' = 'atr_mult';
  let stopLossValue = 1.5;
  if (hasAtrStop) {
    stopLossType = 'atr_mult';
    stopLossValue = Math.max(0.4, Number(hasAtrStop[1]));
  } else if (hasPctStop) {
    stopLossType = 'fixed_pct';
    stopLossValue = Math.max(0.2, Number(hasPctStop[1]));
  } else {
    assumedDefaultsNote.push('Stop loss defaulted to 1.5x ATR(14) because no explicit SL distance was specified.');
  }

  const hasRr = /(\d+(?:\.\d+)?)\s*(?:r\b|:1|rr\b|risk[- ]?reward)/i.exec(q);
  const hasPctTp = /(\d+(?:\.\d+)?)\s*%\s*(?:tp|target|take[- ]?profit)/i.exec(q);
  let takeProfitType: 'rr_mult' | 'fixed_pct' = 'rr_mult';
  let takeProfitValue = 2.0;
  if (hasRr) {
    takeProfitType = 'rr_mult';
    takeProfitValue = Math.max(0.5, Number(hasRr[1]));
  } else if (hasPctTp) {
    takeProfitType = 'fixed_pct';
    takeProfitValue = Math.max(0.3, Number(hasPctTp[1]));
  } else {
    assumedDefaultsNote.push('Take profit defaulted to 2.0R multiple because no explicit TP rule was specified.');
  }

  const requireAdxFilter = /\badx\b/.test(q);
  const adxThreshold = extractNumberAfter(q, /adx\s*(?:>|>=|above)\s*(\d{1,2})/i, 20).value;

  const needsClarification = !family;
  if (needsClarification) {
    clarifyingQuestions.push(
      'Specify preferred direction (long-only, short-only, or both) and risk/stop rules (e.g., 1.5x ATR stop, 2R target).'
    );
  }

  return {
    needsClarification,
    clarifyingQuestions,
    missingElements,
    family,
    directionMode,
    fastPeriod,
    slowPeriod,
    rsiPeriod,
    rsiOversold,
    rsiOverbought,
    bbPeriod,
    bbMult,
    donchianPeriod,
    stopLossType,
    stopLossValue,
    takeProfitType,
    takeProfitValue,
    requireAdxFilter,
    adxThreshold,
    assumedDefaultsNote,
    specSource: 'natural_language',
  };
}

function buildStrategyDefinitionFromIntent(intent: ParsedStrategyIntent): StrategyDefinition {
  const family = intent.family ?? 'ema_trend_crossover';
  const base = createBlankStrategy(`MEVO Research: ${family.replace(/_/g, ' ').toUpperCase()}`);
  base.directionMode = intent.directionMode;
  base.exits.stopLossType = intent.stopLossType;
  base.exits.stopLossValue = intent.stopLossValue;
  base.exits.takeProfitType = intent.takeProfitType;
  base.exits.takeProfitValue = intent.takeProfitValue;
  base.risk = { ...DEFAULT_RISK_CONFIG };

  const adxRule = intent.requireAdxFilter
    ? createDefaultRule(
        { kind: 'indicator', indicatorId: 'adx', output: 'adx', period: 14, offset: 0 },
        '>',
        { kind: 'literal', literalValue: intent.adxThreshold }
      )
    : null;

  const addAdx = (items: StrategyDefinition['entryLong']['items']) => (adxRule ? [...items, adxRule] : items);

  switch (family) {
    case 'bollinger_rsi_mean_reversion':
      base.category = 'mean_reversion';
      base.tags = ['bollinger', 'rsi', 'mean-reversion', 'nl-generated'];
      base.parameters = [
        { id: 'bbLen', label: 'BB Period', type: 'int', value: intent.bbPeriod, min: 10, max: 40, step: 5 },
        { id: 'rsiLen', label: 'RSI Period', type: 'int', value: intent.rsiPeriod, min: 7, max: 21, step: 7 },
        { id: 'stopMult', label: 'Stop Loss Mult', type: 'float', value: intent.stopLossValue, min: 1.0, max: 3.0, step: 0.5 },
        { id: 'rrTarget', label: 'Target R:R', type: 'float', value: intent.takeProfitValue, min: 1.0, max: 3.5, step: 0.5 },
      ];
      base.entryLong = {
        kind: 'group', id: 'grp_long_bb_rsi', logic: 'AND',
        items: addAdx([
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '<', { kind: 'indicator', indicatorId: 'bb', output: 'dn', periodParamId: 'bbLen', period: intent.bbPeriod, mult: intent.bbMult }),
          createDefaultRule({ kind: 'indicator', indicatorId: 'rsi', output: 'value', periodParamId: 'rsiLen', period: intent.rsiPeriod }, '<', { kind: 'literal', literalValue: intent.rsiOversold }),
        ]),
      };
      base.entryShort = {
        kind: 'group', id: 'grp_short_bb_rsi', logic: 'AND',
        items: addAdx([
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '>', { kind: 'indicator', indicatorId: 'bb', output: 'up', periodParamId: 'bbLen', period: intent.bbPeriod, mult: intent.bbMult }),
          createDefaultRule({ kind: 'indicator', indicatorId: 'rsi', output: 'value', periodParamId: 'rsiLen', period: intent.rsiPeriod }, '>', { kind: 'literal', literalValue: intent.rsiOverbought }),
        ]),
      };
      base.exitLong = { kind: 'group', id: 'grp_exit_long_bb', logic: 'OR', items: [createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '>', { kind: 'indicator', indicatorId: 'bb', output: 'mid', periodParamId: 'bbLen', period: intent.bbPeriod, mult: intent.bbMult })] };
      base.exitShort = { kind: 'group', id: 'grp_exit_short_bb', logic: 'OR', items: [createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '<', { kind: 'indicator', indicatorId: 'bb', output: 'mid', periodParamId: 'bbLen', period: intent.bbPeriod, mult: intent.bbMult })] };
      break;

    case 'mean_reversion':
      base.category = 'mean_reversion';
      base.tags = ['mean-reversion', 'rsi', 'sma', 'nl-generated'];
      base.parameters = [
        { id: 'rsiLen', label: 'RSI Period', type: 'int', value: intent.rsiPeriod, min: 7, max: 21, step: 7 },
        { id: 'smaLen', label: 'Mean SMA Period', type: 'int', value: intent.bbPeriod, min: 10, max: 50, step: 10 },
      ];
      base.entryLong = {
        kind: 'group', id: 'grp_long_mr', logic: 'AND',
        items: addAdx([
          createDefaultRule({ kind: 'indicator', indicatorId: 'rsi', output: 'value', periodParamId: 'rsiLen', period: intent.rsiPeriod }, '<', { kind: 'literal', literalValue: intent.rsiOversold }),
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '<', { kind: 'indicator', indicatorId: 'sma', output: 'value', periodParamId: 'smaLen', period: intent.bbPeriod }),
        ]),
      };
      base.entryShort = {
        kind: 'group', id: 'grp_short_mr', logic: 'AND',
        items: addAdx([
          createDefaultRule({ kind: 'indicator', indicatorId: 'rsi', output: 'value', periodParamId: 'rsiLen', period: intent.rsiPeriod }, '>', { kind: 'literal', literalValue: intent.rsiOverbought }),
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '>', { kind: 'indicator', indicatorId: 'sma', output: 'value', periodParamId: 'smaLen', period: intent.bbPeriod }),
        ]),
      };
      base.exitLong = { kind: 'group', id: 'grp_exit_long_mr', logic: 'OR', items: [createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, 'crosses_above', { kind: 'indicator', indicatorId: 'sma', output: 'value', periodParamId: 'smaLen', period: intent.bbPeriod })] };
      base.exitShort = { kind: 'group', id: 'grp_exit_short_mr', logic: 'OR', items: [createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, 'crosses_below', { kind: 'indicator', indicatorId: 'sma', output: 'value', periodParamId: 'smaLen', period: intent.bbPeriod })] };
      break;

    case 'vwap_reversion':
      base.category = 'mean_reversion';
      base.tags = ['vwap', 'mean-reversion', 'bands', 'nl-generated'];
      base.parameters = [
        { id: 'rsiLen', label: 'RSI Period', type: 'int', value: intent.rsiPeriod, min: 7, max: 21, step: 7 },
        { id: 'stopMult', label: 'Stop ATR Mult', type: 'float', value: intent.stopLossValue, min: 1.0, max: 3.0, step: 0.5 },
      ];
      base.entryLong = {
        kind: 'group', id: 'grp_long_vwap', logic: 'AND',
        items: addAdx([
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '<', { kind: 'indicator', indicatorId: 'vwap', output: 'lower2', period: 0 }),
          createDefaultRule({ kind: 'indicator', indicatorId: 'rsi', output: 'value', periodParamId: 'rsiLen', period: intent.rsiPeriod }, '<', { kind: 'literal', literalValue: 40 }),
        ]),
      };
      base.entryShort = {
        kind: 'group', id: 'grp_short_vwap', logic: 'AND',
        items: addAdx([
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '>', { kind: 'indicator', indicatorId: 'vwap', output: 'upper2', period: 0 }),
          createDefaultRule({ kind: 'indicator', indicatorId: 'rsi', output: 'value', periodParamId: 'rsiLen', period: intent.rsiPeriod }, '>', { kind: 'literal', literalValue: 60 }),
        ]),
      };
      base.exitLong = { kind: 'group', id: 'grp_exit_long_vwap', logic: 'OR', items: [createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '>', { kind: 'indicator', indicatorId: 'vwap', output: 'vwap', period: 0 })] };
      base.exitShort = { kind: 'group', id: 'grp_exit_short_vwap', logic: 'OR', items: [createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '<', { kind: 'indicator', indicatorId: 'vwap', output: 'vwap', period: 0 })] };
      break;

    case 'donchian_breakout':
      base.category = 'breakout';
      base.tags = ['donchian', 'breakout', 'nl-generated'];
      base.parameters = [
        { id: 'dcLen', label: 'Donchian Lookback', type: 'int', value: intent.donchianPeriod, min: 10, max: 50, step: 10 },
        { id: 'stopMult', label: 'Stop ATR Mult', type: 'float', value: intent.stopLossValue, min: 1.0, max: 3.0, step: 0.5 },
        { id: 'rrTarget', label: 'Target R:R', type: 'float', value: intent.takeProfitValue, min: 1.5, max: 4.0, step: 0.5 },
      ];
      base.entryLong = {
        kind: 'group', id: 'grp_long_dc', logic: 'AND',
        items: addAdx([createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '>', { kind: 'indicator', indicatorId: 'dc', output: 'upper', periodParamId: 'dcLen', period: intent.donchianPeriod, offset: 1 })]),
      };
      base.entryShort = {
        kind: 'group', id: 'grp_short_dc', logic: 'AND',
        items: addAdx([createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '<', { kind: 'indicator', indicatorId: 'dc', output: 'lower', periodParamId: 'dcLen', period: intent.donchianPeriod, offset: 1 })]),
      };
      break;

    case 'volatility_expansion':
      base.category = 'breakout';
      base.tags = ['volatility-expansion', 'keltner', 'squeeze', 'nl-generated'];
      base.parameters = [
        { id: 'kcLen', label: 'Keltner Period', type: 'int', value: intent.bbPeriod, min: 10, max: 40, step: 5 },
        { id: 'adxMin', label: 'ADX Threshold', type: 'float', value: Math.max(18, intent.adxThreshold), min: 15, max: 35, step: 5 },
      ];
      base.entryLong = {
        kind: 'group', id: 'grp_long_ve', logic: 'AND',
        items: [
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '>', { kind: 'indicator', indicatorId: 'kc', output: 'up', periodParamId: 'kcLen', period: intent.bbPeriod, mult: 1.5 }),
          createDefaultRule({ kind: 'indicator', indicatorId: 'adx', output: 'adx', period: 14 }, '>', { kind: 'literal', literalValue: Math.max(18, intent.adxThreshold) }),
        ],
      };
      base.entryShort = {
        kind: 'group', id: 'grp_short_ve', logic: 'AND',
        items: [
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '<', { kind: 'indicator', indicatorId: 'kc', output: 'dn', periodParamId: 'kcLen', period: intent.bbPeriod, mult: 1.5 }),
          createDefaultRule({ kind: 'indicator', indicatorId: 'adx', output: 'adx', period: 14 }, '>', { kind: 'literal', literalValue: Math.max(18, intent.adxThreshold) }),
        ],
      };
      break;

    case 'range_trading':
      base.category = 'mean_reversion';
      base.tags = ['range', 'adx-filter', 'stoch', 'nl-generated'];
      base.parameters = [
        { id: 'bbLen', label: 'Range BB Period', type: 'int', value: intent.bbPeriod, min: 14, max: 40, step: 6 },
        { id: 'stopMult', label: 'Stop ATR Mult', type: 'float', value: intent.stopLossValue, min: 1.0, max: 3.0, step: 0.5 },
      ];
      base.entryLong = {
        kind: 'group', id: 'grp_long_rng', logic: 'AND',
        items: [
          createDefaultRule({ kind: 'indicator', indicatorId: 'adx', output: 'adx', period: 14 }, '<', { kind: 'literal', literalValue: 22 }),
          createDefaultRule({ kind: 'indicator', indicatorId: 'stoch', output: 'value', period: 14 }, '<', { kind: 'literal', literalValue: 25 }),
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '<', { kind: 'indicator', indicatorId: 'bb', output: 'mid', periodParamId: 'bbLen', period: intent.bbPeriod, mult: 2 }),
        ],
      };
      base.entryShort = {
        kind: 'group', id: 'grp_short_rng', logic: 'AND',
        items: [
          createDefaultRule({ kind: 'indicator', indicatorId: 'adx', output: 'adx', period: 14 }, '<', { kind: 'literal', literalValue: 22 }),
          createDefaultRule({ kind: 'indicator', indicatorId: 'stoch', output: 'value', period: 14 }, '>', { kind: 'literal', literalValue: 75 }),
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '>', { kind: 'indicator', indicatorId: 'bb', output: 'mid', periodParamId: 'bbLen', period: intent.bbPeriod, mult: 2 }),
        ],
      };
      break;

    case 'supertrend_trend':
      base.category = 'trend';
      base.tags = ['supertrend', 'trend', 'nl-generated'];
      base.parameters = [
        { id: 'stLen', label: 'Supertrend ATR Len', type: 'int', value: 10, min: 7, max: 21, step: 3 },
        { id: 'stopMult', label: 'Stop ATR Mult', type: 'float', value: intent.stopLossValue, min: 1.0, max: 3.0, step: 0.5 },
      ];
      base.entryLong = {
        kind: 'group', id: 'grp_long_st', logic: 'AND',
        items: addAdx([createDefaultRule({ kind: 'indicator', indicatorId: 'supertrend', output: 'dir', periodParamId: 'stLen', period: 10, mult: 3 }, 'crosses_above', { kind: 'literal', literalValue: 0 })]),
      };
      base.entryShort = {
        kind: 'group', id: 'grp_short_st', logic: 'AND',
        items: addAdx([createDefaultRule({ kind: 'indicator', indicatorId: 'supertrend', output: 'dir', periodParamId: 'stLen', period: 10, mult: 3 }, 'crosses_below', { kind: 'literal', literalValue: 0 })]),
      };
      break;

    case 'trend_following':
      base.category = 'trend';
      base.tags = ['trend-following', 'ema', 'adx', 'nl-generated'];
      base.parameters = [
        { id: 'fastLen', label: 'Trend Fast EMA', type: 'int', value: 20, min: 10, max: 30, step: 5 },
        { id: 'slowLen', label: 'Trend Slow EMA', type: 'int', value: 50, min: 40, max: 100, step: 10 },
      ];
      base.entryLong = {
        kind: 'group', id: 'grp_long_tf', logic: 'AND',
        items: [
          createDefaultRule({ kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'fastLen', period: 20 }, '>', { kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'slowLen', period: 50 }),
          createDefaultRule({ kind: 'indicator', indicatorId: 'adx', output: 'adx', period: 14 }, '>', { kind: 'literal', literalValue: 22 }),
          createDefaultRule({ kind: 'indicator', indicatorId: 'adx', output: 'pdi', period: 14 }, '>', { kind: 'indicator', indicatorId: 'adx', output: 'mdi', period: 14 }),
        ],
      };
      base.entryShort = {
        kind: 'group', id: 'grp_short_tf', logic: 'AND',
        items: [
          createDefaultRule({ kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'fastLen', period: 20 }, '<', { kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'slowLen', period: 50 }),
          createDefaultRule({ kind: 'indicator', indicatorId: 'adx', output: 'adx', period: 14 }, '>', { kind: 'literal', literalValue: 22 }),
          createDefaultRule({ kind: 'indicator', indicatorId: 'adx', output: 'mdi', period: 14 }, '>', { kind: 'indicator', indicatorId: 'adx', output: 'pdi', period: 14 }),
        ],
      };
      break;

    case 'momentum_continuation':
      base.category = 'momentum';
      base.tags = ['momentum', 'roc', 'ema', 'nl-generated'];
      base.parameters = [
        { id: 'rocLen', label: 'ROC Lookback', type: 'int', value: 10, min: 5, max: 25, step: 5 },
        { id: 'emaLen', label: 'EMA Filter', type: 'int', value: 30, min: 15, max: 60, step: 15 },
      ];
      base.entryLong = {
        kind: 'group', id: 'grp_long_mc', logic: 'AND',
        items: addAdx([
          createDefaultRule({ kind: 'indicator', indicatorId: 'roc', output: 'value', periodParamId: 'rocLen', period: 10 }, 'crosses_above', { kind: 'literal', literalValue: 0 }),
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '>', { kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'emaLen', period: 30 }),
        ]),
      };
      base.entryShort = {
        kind: 'group', id: 'grp_short_mc', logic: 'AND',
        items: addAdx([
          createDefaultRule({ kind: 'indicator', indicatorId: 'roc', output: 'value', periodParamId: 'rocLen', period: 10 }, 'crosses_below', { kind: 'literal', literalValue: 0 }),
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '<', { kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'emaLen', period: 30 }),
        ]),
      };
      break;

    case 'pullback_continuation':
      base.category = 'trend';
      base.tags = ['pullback', 'continuation', 'ema', 'rsi', 'nl-generated'];
      base.parameters = [
        { id: 'fastLen', label: 'Pullback EMA', type: 'int', value: 20, min: 10, max: 35, step: 5 },
        { id: 'slowLen', label: 'Trend EMA', type: 'int', value: 50, min: 40, max: 120, step: 10 },
      ];
      base.entryLong = {
        kind: 'group', id: 'grp_long_pb', logic: 'AND',
        items: addAdx([
          createDefaultRule({ kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'fastLen', period: 20 }, '>', { kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'slowLen', period: 50 }),
          createDefaultRule({ kind: 'price', priceField: 'low', offset: 0 }, '<=', { kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'fastLen', period: 20 }),
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '>', { kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'fastLen', period: 20 }),
          createDefaultRule({ kind: 'indicator', indicatorId: 'rsi', output: 'value', period: 14 }, '<', { kind: 'literal', literalValue: 62 }),
        ]),
      };
      base.entryShort = {
        kind: 'group', id: 'grp_short_pb', logic: 'AND',
        items: addAdx([
          createDefaultRule({ kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'fastLen', period: 20 }, '<', { kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'slowLen', period: 50 }),
          createDefaultRule({ kind: 'price', priceField: 'high', offset: 0 }, '>=', { kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'fastLen', period: 20 }),
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '<', { kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'fastLen', period: 20 }),
          createDefaultRule({ kind: 'indicator', indicatorId: 'rsi', output: 'value', period: 14 }, '>', { kind: 'literal', literalValue: 38 }),
        ]),
      };
      break;

    case 'price_action_engulfing':
      base.category = 'hybrid';
      base.tags = ['price-action', 'engulfing', 'candle', 'nl-generated'];
      base.parameters = [
        { id: 'emaLen', label: 'Context EMA', type: 'int', value: 20, min: 10, max: 50, step: 10 },
      ];
      base.entryLong = {
        kind: 'group', id: 'grp_long_eng', logic: 'AND',
        items: [
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '>', { kind: 'price', priceField: 'open', offset: 0 }),
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 1 }, '<', { kind: 'price', priceField: 'open', offset: 1 }),
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '>', { kind: 'price', priceField: 'open', offset: 1 }),
          createDefaultRule({ kind: 'price', priceField: 'open', offset: 0 }, '<=', { kind: 'price', priceField: 'close', offset: 1 }),
        ],
      };
      base.entryShort = {
        kind: 'group', id: 'grp_short_eng', logic: 'AND',
        items: [
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '<', { kind: 'price', priceField: 'open', offset: 0 }),
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 1 }, '>', { kind: 'price', priceField: 'open', offset: 1 }),
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '<', { kind: 'price', priceField: 'open', offset: 1 }),
          createDefaultRule({ kind: 'price', priceField: 'open', offset: 0 }, '>=', { kind: 'price', priceField: 'close', offset: 1 }),
        ],
      };
      break;

    case 'candle_pattern_combo':
      base.category = 'hybrid';
      base.tags = ['candle-pattern', 'wick-rejection', 'rsi', 'nl-generated'];
      base.parameters = [
        { id: 'rsiLen', label: 'RSI Period', type: 'int', value: intent.rsiPeriod, min: 7, max: 21, step: 7 },
      ];
      base.entryLong = {
        kind: 'group', id: 'grp_long_cp', logic: 'AND',
        items: [
          createDefaultRule({ kind: 'price', priceField: 'lower_wick', offset: 0 }, '>', { kind: 'price', priceField: 'body', offset: 0 }),
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '>', { kind: 'price', priceField: 'open', offset: 0 }),
          createDefaultRule({ kind: 'indicator', indicatorId: 'rsi', output: 'value', periodParamId: 'rsiLen', period: intent.rsiPeriod }, '<', { kind: 'literal', literalValue: 45 }),
        ],
      };
      base.entryShort = {
        kind: 'group', id: 'grp_short_cp', logic: 'AND',
        items: [
          createDefaultRule({ kind: 'price', priceField: 'upper_wick', offset: 0 }, '>', { kind: 'price', priceField: 'body', offset: 0 }),
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '<', { kind: 'price', priceField: 'open', offset: 0 }),
          createDefaultRule({ kind: 'indicator', indicatorId: 'rsi', output: 'value', periodParamId: 'rsiLen', period: intent.rsiPeriod }, '>', { kind: 'literal', literalValue: 55 }),
        ],
      };
      break;

    case 'market_structure_bos_choch':
      base.category = 'breakout';
      base.tags = ['market-structure', 'bos', 'choch', 'proxy', 'nl-generated'];
      base.parameters = [
        { id: 'structLen', label: 'Swing Structure Lookback', type: 'int', value: 15, min: 8, max: 35, step: 5 },
      ];
      base.entryLong = {
        kind: 'group', id: 'grp_long_bos', logic: 'AND',
        items: [
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '>', { kind: 'indicator', indicatorId: 'highest', output: 'value', periodParamId: 'structLen', period: 15, offset: 1 }),
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 1 }, '<=', { kind: 'indicator', indicatorId: 'highest', output: 'value', periodParamId: 'structLen', period: 15, offset: 2 }),
        ],
      };
      base.entryShort = {
        kind: 'group', id: 'grp_short_bos', logic: 'AND',
        items: [
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '<', { kind: 'indicator', indicatorId: 'lowest', output: 'value', periodParamId: 'structLen', period: 15, offset: 1 }),
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 1 }, '>=', { kind: 'indicator', indicatorId: 'lowest', output: 'value', periodParamId: 'structLen', period: 15, offset: 2 }),
        ],
      };
      break;

    case 'liquidity_fvg_sweep':
      base.category = 'mean_reversion';
      base.tags = ['liquidity-sweep', 'fvg-proxy', 'reversal', 'nl-generated'];
      base.parameters = [
        { id: 'sweepLen', label: 'Pool Lookback', type: 'int', value: 12, min: 6, max: 30, step: 6 },
      ];
      base.entryLong = {
        kind: 'group', id: 'grp_long_liq', logic: 'AND',
        items: [
          createDefaultRule({ kind: 'price', priceField: 'low', offset: 0 }, '<', { kind: 'indicator', indicatorId: 'lowest', output: 'value', periodParamId: 'sweepLen', period: 12, offset: 1 }),
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '>', { kind: 'indicator', indicatorId: 'lowest', output: 'value', periodParamId: 'sweepLen', period: 12, offset: 1 }),
        ],
      };
      base.entryShort = {
        kind: 'group', id: 'grp_short_liq', logic: 'AND',
        items: [
          createDefaultRule({ kind: 'price', priceField: 'high', offset: 0 }, '>', { kind: 'indicator', indicatorId: 'highest', output: 'value', periodParamId: 'sweepLen', period: 12, offset: 1 }),
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '<', { kind: 'indicator', indicatorId: 'highest', output: 'value', periodParamId: 'sweepLen', period: 12, offset: 1 }),
        ],
      };
      break;

    case 'multi_timeframe_pullback':
      base.category = 'trend';
      base.tags = ['mtf-proxy', 'pullback', 'trend', 'nl-generated'];
      base.parameters = [
        { id: 'htfLen', label: 'HTF Proxy EMA', type: 'int', value: 100, min: 50, max: 200, step: 25 },
        { id: 'ltfLen', label: 'LTF Entry EMA', type: 'int', value: 20, min: 10, max: 40, step: 5 },
      ];
      base.entryLong = {
        kind: 'group', id: 'grp_long_mtf', logic: 'AND',
        items: [
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '>', { kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'htfLen', period: 100 }),
          createDefaultRule({ kind: 'indicator', indicatorId: 'rsi', output: 'value', period: 14 }, '<', { kind: 'literal', literalValue: 45 }),
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '>', { kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'ltfLen', period: 20 }),
        ],
      };
      base.entryShort = {
        kind: 'group', id: 'grp_short_mtf', logic: 'AND',
        items: [
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '<', { kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'htfLen', period: 100 }),
          createDefaultRule({ kind: 'indicator', indicatorId: 'rsi', output: 'value', period: 14 }, '>', { kind: 'literal', literalValue: 55 }),
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '<', { kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'ltfLen', period: 20 }),
        ],
      };
      break;

    case 'volume_spike_flow':
      base.category = 'momentum';
      base.tags = ['volume-spike', 'mfi', 'flow', 'nl-generated'];
      base.parameters = [
        { id: 'mfiLen', label: 'MFI Period', type: 'int', value: 14, min: 7, max: 28, step: 7 },
      ];
      base.entryLong = {
        kind: 'group', id: 'grp_long_vol', logic: 'AND',
        items: [
          createDefaultRule({ kind: 'indicator', indicatorId: 'mfi', output: 'value', periodParamId: 'mfiLen', period: 14 }, 'crosses_above', { kind: 'literal', literalValue: 50 }),
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '>', { kind: 'indicator', indicatorId: 'ema', output: 'value', period: 20 }),
        ],
      };
      base.entryShort = {
        kind: 'group', id: 'grp_short_vol', logic: 'AND',
        items: [
          createDefaultRule({ kind: 'indicator', indicatorId: 'mfi', output: 'value', periodParamId: 'mfiLen', period: 14 }, 'crosses_below', { kind: 'literal', literalValue: 50 }),
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '<', { kind: 'indicator', indicatorId: 'ema', output: 'value', period: 20 }),
        ],
      };
      break;

    case 'statistical_zscore':
      base.category = 'mean_reversion';
      base.tags = ['zscore', 'statistical', 'cci', 'bb', 'nl-generated'];
      base.parameters = [
        { id: 'bbLen', label: 'Lookback Period', type: 'int', value: intent.bbPeriod, min: 14, max: 40, step: 6 },
      ];
      base.entryLong = {
        kind: 'group', id: 'grp_long_zs', logic: 'AND',
        items: [
          createDefaultRule({ kind: 'indicator', indicatorId: 'cci', output: 'value', periodParamId: 'bbLen', period: intent.bbPeriod }, 'crosses_above', { kind: 'literal', literalValue: -150 }),
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '<', { kind: 'indicator', indicatorId: 'bb', output: 'mid', periodParamId: 'bbLen', period: intent.bbPeriod, mult: 2 }),
        ],
      };
      base.entryShort = {
        kind: 'group', id: 'grp_short_zs', logic: 'AND',
        items: [
          createDefaultRule({ kind: 'indicator', indicatorId: 'cci', output: 'value', periodParamId: 'bbLen', period: intent.bbPeriod }, 'crosses_below', { kind: 'literal', literalValue: 150 }),
          createDefaultRule({ kind: 'price', priceField: 'close', offset: 0 }, '>', { kind: 'indicator', indicatorId: 'bb', output: 'mid', periodParamId: 'bbLen', period: intent.bbPeriod, mult: 2 }),
        ],
      };
      break;

    case 'regime_adaptive':
      base.category = 'hybrid';
      base.tags = ['regime-adaptive', 'adx', 'ema', 'rsi', 'nl-generated'];
      base.parameters = [
        { id: 'fastLen', label: 'Trend Fast EMA', type: 'int', value: intent.fastPeriod, min: 5, max: 30, step: 5 },
        { id: 'slowLen', label: 'Trend Slow EMA', type: 'int', value: intent.slowPeriod, min: 20, max: 80, step: 10 },
      ];
      base.entryLong = {
        kind: 'group', id: 'grp_long_ra', logic: 'OR',
        items: [
          {
            kind: 'group', id: 'grp_long_ra_trend', logic: 'AND',
            items: [
              createDefaultRule({ kind: 'indicator', indicatorId: 'adx', output: 'adx', period: 14 }, '>=', { kind: 'literal', literalValue: 25 }),
              createDefaultRule({ kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'fastLen', period: intent.fastPeriod }, 'crosses_above', { kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'slowLen', period: intent.slowPeriod }),
            ],
          },
          {
            kind: 'group', id: 'grp_long_ra_range', logic: 'AND',
            items: [
              createDefaultRule({ kind: 'indicator', indicatorId: 'adx', output: 'adx', period: 14 }, '<', { kind: 'literal', literalValue: 20 }),
              createDefaultRule({ kind: 'indicator', indicatorId: 'rsi', output: 'value', period: 14 }, '<', { kind: 'literal', literalValue: 30 }),
            ],
          },
        ],
      };
      base.entryShort = {
        kind: 'group', id: 'grp_short_ra', logic: 'OR',
        items: [
          {
            kind: 'group', id: 'grp_short_ra_trend', logic: 'AND',
            items: [
              createDefaultRule({ kind: 'indicator', indicatorId: 'adx', output: 'adx', period: 14 }, '>=', { kind: 'literal', literalValue: 25 }),
              createDefaultRule({ kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'fastLen', period: intent.fastPeriod }, 'crosses_below', { kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'slowLen', period: intent.slowPeriod }),
            ],
          },
          {
            kind: 'group', id: 'grp_short_ra_range', logic: 'AND',
            items: [
              createDefaultRule({ kind: 'indicator', indicatorId: 'adx', output: 'adx', period: 14 }, '<', { kind: 'literal', literalValue: 20 }),
              createDefaultRule({ kind: 'indicator', indicatorId: 'rsi', output: 'value', period: 14 }, '>', { kind: 'literal', literalValue: 70 }),
            ],
          },
        ],
      };
      break;

    case 'macd_momentum':
      base.category = 'momentum';
      base.tags = ['macd', 'momentum', 'nl-generated'];
      base.parameters = [
        { id: 'stopMult', label: 'Stop ATR Mult', type: 'float', value: intent.stopLossValue, min: 1.0, max: 3.0, step: 0.5 },
        { id: 'rrTarget', label: 'Target R:R', type: 'float', value: intent.takeProfitValue, min: 1.5, max: 3.5, step: 0.5 },
      ];
      base.entryLong = {
        kind: 'group', id: 'grp_long_macd', logic: 'AND',
        items: addAdx([createDefaultRule({ kind: 'indicator', indicatorId: 'macd', output: 'macd', period: 12 }, 'crosses_above', { kind: 'indicator', indicatorId: 'macd', output: 'sig', period: 12 })]),
      };
      base.entryShort = {
        kind: 'group', id: 'grp_short_macd', logic: 'AND',
        items: addAdx([createDefaultRule({ kind: 'indicator', indicatorId: 'macd', output: 'macd', period: 12 }, 'crosses_below', { kind: 'indicator', indicatorId: 'macd', output: 'sig', period: 12 })]),
      };
      break;

    case 'ema_trend_crossover':
    default:
      base.category = 'trend';
      base.tags = ['ema', 'crossover', 'trend', 'nl-generated'];
      base.parameters = [
        { id: 'fastLen', label: 'Fast EMA Period', type: 'int', value: intent.fastPeriod, min: 5, max: 30, step: 5 },
        { id: 'slowLen', label: 'Slow EMA Period', type: 'int', value: intent.slowPeriod, min: 20, max: 80, step: 10 },
        { id: 'stopMult', label: 'Stop ATR Mult', type: 'float', value: intent.stopLossValue, min: 1.0, max: 3.0, step: 0.5 },
      ];
      base.entryLong = {
        kind: 'group', id: 'grp_long_ema', logic: 'AND',
        items: addAdx([createDefaultRule({ kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'fastLen', period: intent.fastPeriod }, 'crosses_above', { kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'slowLen', period: intent.slowPeriod })]),
      };
      base.entryShort = {
        kind: 'group', id: 'grp_short_ema', logic: 'AND',
        items: addAdx([createDefaultRule({ kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'fastLen', period: intent.fastPeriod }, 'crosses_below', { kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'slowLen', period: intent.slowPeriod })]),
      };
      break;
  }

  if (intent.directionMode === 'long') {
    base.entryShort = createEmptyConditionGroup('AND');
  } else if (intent.directionMode === 'short') {
    base.entryLong = createEmptyConditionGroup('AND');
  }

  return base;
}

function generateMevoScriptForIntent(intent: ParsedStrategyIntent): string {
  const family = intent.family ?? 'ema_trend_crossover';
  switch (family) {
    case 'bollinger_rsi_mean_reversion':
      return [
        '//@version=1',
        'indicator("NL Bollinger + RSI Signal Study", overlay=true, shorttitle="NL_BB_RSI")',
        `bbLen = input.int(${intent.bbPeriod}, "BB Period", 5, 100)`,
        `bbMult = input.float(${intent.bbMult}, "BB Std Mult", 1.0, 4.0)`,
        `rsiLen = input.int(${intent.rsiPeriod}, "RSI Period", 5, 50)`,
        '[mid, upper, lower] = ta.bb(close, bbLen, bbMult)',
        'r = ta.rsi(close, rsiLen)',
        `longCond = close < lower and r < ${intent.rsiOversold}`,
        `shortCond = close > upper and r > ${intent.rsiOverbought}`,
        'plot(mid, "BB Mid", color.blue)',
        'plot(upper, "BB Upper", color.amber)',
        'plot(lower, "BB Lower", color.teal)',
        'plotshape(longCond, style=shape.triangle_up, location=location.belowbar, color=color.green, text="L")',
        'plotshape(shortCond, style=shape.triangle_down, location=location.abovebar, color=color.red, text="S")',
      ].join('\n');
    case 'mean_reversion':
      return [
        '//@version=1',
        'indicator("NL Mean Reversion Study", overlay=true, shorttitle="NL_MR")',
        `smaLen = input.int(${intent.bbPeriod}, "Mean SMA", 5, 100)`,
        `rsiLen = input.int(${intent.rsiPeriod}, "RSI Period", 5, 50)`,
        'basis = ta.sma(close, smaLen)',
        'r = ta.rsi(close, rsiLen)',
        `longCond = close < basis and r < ${intent.rsiOversold}`,
        `shortCond = close > basis and r > ${intent.rsiOverbought}`,
        'plot(basis, "Mean SMA", color.blue)',
        'plotshape(longCond, style=shape.triangle_up, location=location.belowbar, color=color.green, text="MR+")',
        'plotshape(shortCond, style=shape.triangle_down, location=location.abovebar, color=color.red, text="MR-")',
      ].join('\n');
    case 'vwap_reversion':
      return [
        '//@version=1',
        'indicator("NL VWAP Reversion Study", overlay=true, shorttitle="NL_VWAP_MR")',
        'v = ta.vwap(hlc3)',
        'dev = ta.stdev(close, 20)',
        'upper2 = v + dev * 2',
        'lower2 = v - dev * 2',
        'longCond = close < lower2',
        'shortCond = close > upper2',
        'plot(v, "VWAP", color.blue)',
        'plot(upper2, "VWAP +2sd", color.amber)',
        'plot(lower2, "VWAP -2sd", color.teal)',
        'plotshape(longCond, style=shape.triangle_up, location=location.belowbar, color=color.green, text="V+")',
        'plotshape(shortCond, style=shape.triangle_down, location=location.abovebar, color=color.red, text="V-")',
      ].join('\n');
    case 'donchian_breakout':
      return [
        '//@version=1',
        'indicator("NL Donchian Breakout Study", overlay=true, shorttitle="NL_DC_BRK")',
        `dcLen = input.int(${intent.donchianPeriod}, "Donchian Period", 5, 120)`,
        '[dcUp, dcMid, dcDn] = ta.dc(dcLen)',
        'longCond = close > nz(dcUp[1], close)',
        'shortCond = close < nz(dcDn[1], close)',
        'plot(dcUp, "DC Upper", color.teal)',
        'plot(dcDn, "DC Lower", color.red)',
        'plotshape(longCond, style=shape.triangle_up, location=location.belowbar, color=color.green, text="BRK+")',
        'plotshape(shortCond, style=shape.triangle_down, location=location.abovebar, color=color.red, text="BRK-")',
      ].join('\n');
    case 'volatility_expansion':
      return [
        '//@version=1',
        'indicator("NL Volatility Expansion Study", overlay=true, shorttitle="NL_VOL_EXP")',
        'len = input.int(20, "EMA/ATR Length", 5, 100)',
        'mid = ta.ema(close, len)',
        'rng = ta.atr(len) * 1.5',
        'up = mid + rng',
        'dn = mid - rng',
        'longCond = close > up',
        'shortCond = close < dn',
        'plot(up, "KC Upper", color.teal)',
        'plot(dn, "KC Lower", color.red)',
        'plotshape(longCond, style=shape.triangle_up, location=location.belowbar, color=color.green, text="VE+")',
        'plotshape(shortCond, style=shape.triangle_down, location=location.abovebar, color=color.red, text="VE-")',
      ].join('\n');
    case 'range_trading':
      return [
        '//@version=1',
        'indicator("NL Range Trading Study", overlay=true, shorttitle="NL_RANGE")',
        '[mid, up, dn] = ta.bb(close, 20, 2.0)',
        'k = ta.stoch(close, high, low, 14)',
        'longCond = close < mid and k < 25',
        'shortCond = close > mid and k > 75',
        'plot(mid, "Range Mid", color.blue)',
        'plotshape(longCond, style=shape.triangle_up, location=location.belowbar, color=color.green, text="R+")',
        'plotshape(shortCond, style=shape.triangle_down, location=location.abovebar, color=color.red, text="R-")',
      ].join('\n');
    case 'supertrend_trend':
      return [
        '//@version=1',
        'indicator("NL Supertrend Trend Study", overlay=true, shorttitle="NL_ST")',
        'stLen = input.int(10, "Supertrend ATR", 5, 50)',
        'stFactor = input.float(3.0, "Supertrend Factor", 1.0, 8.0)',
        '[stVal, stDir] = ta.supertrend(stLen, stFactor)',
        'longSig = ta.crossover(stDir, 0)',
        'shortSig = ta.crossunder(stDir, 0)',
        'plot(stVal, "Supertrend", color.blue)',
        'plotshape(longSig, style=shape.triangle_up, location=location.belowbar, color=color.green, text="ST+")',
        'plotshape(shortSig, style=shape.triangle_down, location=location.abovebar, color=color.red, text="ST-")',
      ].join('\n');
    case 'trend_following':
      return [
        '//@version=1',
        'indicator("NL Trend Following Study", overlay=true, shorttitle="NL_TF")',
        'fastEma = ta.ema(close, 20)',
        'slowEma = ta.ema(close, 50)',
        'longCond = fastEma > slowEma and close > fastEma',
        'shortCond = fastEma < slowEma and close < fastEma',
        'plot(fastEma, "EMA 20", color.teal)',
        'plot(slowEma, "EMA 50", color.amber)',
        'plotshape(longCond, style=shape.triangle_up, location=location.belowbar, color=color.green, text="TF+")',
        'plotshape(shortCond, style=shape.triangle_down, location=location.abovebar, color=color.red, text="TF-")',
      ].join('\n');
    case 'momentum_continuation':
      return [
        '//@version=1',
        'indicator("NL Momentum Continuation Study", overlay=true, shorttitle="NL_MOM")',
        'ema30 = ta.ema(close, 30)',
        'prevC = nz(close[10], close)',
        'longCond = close > ema30 and close > prevC',
        'shortCond = close < ema30 and close < prevC',
        'plot(ema30, "EMA 30", color.blue)',
        'plotshape(longCond, style=shape.triangle_up, location=location.belowbar, color=color.green, text="MC+")',
        'plotshape(shortCond, style=shape.triangle_down, location=location.abovebar, color=color.red, text="MC-")',
      ].join('\n');
    case 'pullback_continuation':
      return [
        '//@version=1',
        'indicator("NL Pullback Continuation Study", overlay=true, shorttitle="NL_PB")',
        'fastEma = ta.ema(close, 20)',
        'slowEma = ta.ema(close, 50)',
        'r = ta.rsi(close, 14)',
        'longCond = fastEma > slowEma and low <= fastEma and close > fastEma and r < 62',
        'shortCond = fastEma < slowEma and high >= fastEma and close < fastEma and r > 38',
        'plot(fastEma, "EMA 20", color.teal)',
        'plot(slowEma, "EMA 50", color.amber)',
        'plotshape(longCond, style=shape.triangle_up, location=location.belowbar, color=color.green, text="PB+")',
        'plotshape(shortCond, style=shape.triangle_down, location=location.abovebar, color=color.red, text="PB-")',
      ].join('\n');
    case 'price_action_engulfing':
      return [
        '//@version=1',
        'indicator("NL Price Action Engulfing Study", overlay=true, shorttitle="NL_ENG")',
        'prevO = nz(open[1], open)',
        'prevC = nz(close[1], close)',
        'bullEng = close > open and prevC < prevO and close > prevO and open <= prevC',
        'bearEng = close < open and prevC > prevO and close < prevO and open >= prevC',
        'plotshape(bullEng, style=shape.triangle_up, location=location.belowbar, color=color.green, text="E+")',
        'plotshape(bearEng, style=shape.triangle_down, location=location.abovebar, color=color.red, text="E-")',
      ].join('\n');
    case 'candle_pattern_combo':
      return [
        '//@version=1',
        'indicator("NL Candle Wick Rejection Study", overlay=true, shorttitle="NL_CANDLE")',
        'bodySz = math.abs(close - open)',
        'lowWick = math.min(open, close) - low',
        'upWick = high - math.max(open, close)',
        'r = ta.rsi(close, 14)',
        'longCond = lowWick > bodySz and close > open and r < 45',
        'shortCond = upWick > bodySz and close < open and r > 55',
        'plotshape(longCond, style=shape.triangle_up, location=location.belowbar, color=color.green, text="CP+")',
        'plotshape(shortCond, style=shape.triangle_down, location=location.abovebar, color=color.red, text="CP-")',
      ].join('\n');
    case 'market_structure_bos_choch':
      return [
        '//@version=1',
        'indicator("NL Structure Break Proxy Study", overlay=true, shorttitle="NL_BOS")',
        'len = input.int(15, "Swing Lookback", 5, 60)',
        'hh = ta.highest(high, len)',
        'll = ta.lowest(low, len)',
        'bosUp = close > nz(hh[1], high)',
        'bosDn = close < nz(ll[1], low)',
        'plot(hh, "Prior High", color.teal)',
        'plot(ll, "Prior Low", color.red)',
        'plotshape(bosUp, style=shape.triangle_up, location=location.belowbar, color=color.green, text="BOS+")',
        'plotshape(bosDn, style=shape.triangle_down, location=location.abovebar, color=color.red, text="BOS-")',
      ].join('\n');
    case 'liquidity_fvg_sweep':
      return [
        '//@version=1',
        'indicator("NL Liquidity Sweep Reclaim Study", overlay=true, shorttitle="NL_SWEEP")',
        'len = input.int(12, "Pool Lookback", 5, 50)',
        'poolHi = nz(ta.highest(high, len)[1], high)',
        'poolLo = nz(ta.lowest(low, len)[1], low)',
        'bullSweep = low < poolLo and close > poolLo',
        'bearSweep = high > poolHi and close < poolHi',
        'plot(poolHi, "BSL Pool", color.amber)',
        'plot(poolLo, "SSL Pool", color.teal)',
        'plotshape(bullSweep, style=shape.triangle_up, location=location.belowbar, color=color.green, text="SWP+")',
        'plotshape(bearSweep, style=shape.triangle_down, location=location.abovebar, color=color.red, text="SWP-")',
      ].join('\n');
    case 'multi_timeframe_pullback':
      return [
        '//@version=1',
        'indicator("NL MTF Proxy Pullback Study", overlay=true, shorttitle="NL_MTF_PB")',
        'htfEma = ta.ema(close, 100)',
        'ltfEma = ta.ema(close, 20)',
        'r = ta.rsi(close, 14)',
        'longCond = close > htfEma and r < 45 and close > ltfEma',
        'shortCond = close < htfEma and r > 55 and close < ltfEma',
        'plot(htfEma, "HTF Proxy EMA", color.amber)',
        'plot(ltfEma, "LTF Entry EMA", color.teal)',
        'plotshape(longCond, style=shape.triangle_up, location=location.belowbar, color=color.green, text="MP+")',
        'plotshape(shortCond, style=shape.triangle_down, location=location.abovebar, color=color.red, text="MP-")',
      ].join('\n');
    case 'volume_spike_flow':
      return [
        '//@version=1',
        'indicator("NL Volume Flow Study", overlay=true, shorttitle="NL_VFLOW")',
        'm = ta.mfi(14)',
        'e20 = ta.ema(close, 20)',
        'longCond = ta.crossover(m, 50) and close > e20',
        'shortCond = ta.crossunder(m, 50) and close < e20',
        'plot(e20, "EMA 20", color.blue)',
        'plotshape(longCond, style=shape.triangle_up, location=location.belowbar, color=color.green, text="VF+")',
        'plotshape(shortCond, style=shape.triangle_down, location=location.abovebar, color=color.red, text="VF-")',
      ].join('\n');
    case 'statistical_zscore':
      return [
        '//@version=1',
        'indicator("NL Statistical Z-Score Study", overlay=false, shorttitle="NL_ZSCORE")',
        'len = input.int(20, "Lookback", 5, 100)',
        'mu = ta.sma(close, len)',
        'sd = ta.stdev(close, len)',
        'z = sd > 0 ? (close - mu) / sd : 0',
        'longCond = ta.crossover(z, -1.8)',
        'shortCond = ta.crossunder(z, 1.8)',
        'plot(z, "Z-Score", color.blue)',
        'plotshape(longCond, style=shape.triangle_up, location=location.bottom, color=color.green, text="Z+")',
        'plotshape(shortCond, style=shape.triangle_down, location=location.top, color=color.red, text="Z-")',
      ].join('\n');
    case 'regime_adaptive':
      return [
        '//@version=1',
        'indicator("NL Regime Adaptive Study", overlay=true, shorttitle="NL_REGIME")',
        `fastEma = ta.ema(close, ${intent.fastPeriod})`,
        `slowEma = ta.ema(close, ${intent.slowPeriod})`,
        'r = ta.rsi(close, 14)',
        'bullX = ta.crossover(fastEma, slowEma)',
        'bearX = ta.crossunder(fastEma, slowEma)',
        'longCond = bullX or r < 30',
        'shortCond = bearX or r > 70',
        'plot(fastEma, "Fast EMA", color.teal)',
        'plot(slowEma, "Slow EMA", color.amber)',
        'plotshape(longCond, style=shape.triangle_up, location=location.belowbar, color=color.green, text="RA+")',
        'plotshape(shortCond, style=shape.triangle_down, location=location.abovebar, color=color.red, text="RA-")',
      ].join('\n');
    case 'macd_momentum':
      return [
        '//@version=1',
        'indicator("NL MACD Momentum Study", overlay=false, shorttitle="NL_MACD")',
        '[mLine, sLine, hLine] = ta.macd(close, 12, 26, 9)',
        'bullX = ta.crossover(mLine, sLine)',
        'bearX = ta.crossunder(mLine, sLine)',
        'plot(mLine, "MACD", color.blue)',
        'plot(sLine, "Signal", color.amber)',
        'plotshape(bullX, style=shape.triangle_up, location=location.bottom, color=color.green, text="M+")',
        'plotshape(bearX, style=shape.triangle_down, location=location.top, color=color.red, text="M-")',
      ].join('\n');
    case 'ema_trend_crossover':
    default:
      return [
        '//@version=1',
        'indicator("NL EMA Crossover Study", overlay=true, shorttitle="NL_EMA_X")',
        `fastLen = input.int(${intent.fastPeriod}, "Fast EMA", 2, 100)`,
        `slowLen = input.int(${intent.slowPeriod}, "Slow EMA", 5, 250)`,
        'fastEma = ta.ema(close, fastLen)',
        'slowEma = ta.ema(close, slowLen)',
        'bullCross = ta.crossover(fastEma, slowEma)',
        'bearCross = ta.crossunder(fastEma, slowEma)',
        'plot(fastEma, "Fast EMA", color.teal)',
        'plot(slowEma, "Slow EMA", color.amber)',
        'plotshape(bullCross, style=shape.triangle_up, location=location.belowbar, color=color.green, text="X+")',
        'plotshape(bearCross, style=shape.triangle_down, location=location.abovebar, color=color.red, text="X-")',
      ].join('\n');
  }
}

/**
 * Full pipeline: Natural Language or validated structured JSON -> Clarification Check OR
 * Structured StrategyDefinition + Compiled & Verified MEVO Script v1.0 + Historical Simulation +
 * Buy & Hold Baseline + Walk-Forward + Monte Carlo + Parameter Sensitivity.
 */
export function buildAndEvaluateNaturalLanguageStrategy(input: {
  promptText: string;
  structuredSpec?: unknown;
  bars: Bar[];
  symbol: string;
  timeframe: Timeframe;
  marketType: MarketType;
  startingCapital?: number;
}): GeneratedStrategyBundle {
  const honestScopeDisclosure =
    'MEVO performs offline historical research simulation and compiles verified MEVO Script v1.0 indicator/signal studies. It does NOT connect to live exchange accounts, execute automated real-money orders, compile external MetaTrader MQL5 binaries, or forecast/guarantee future profitability.';

  let intent: ParsedStrategyIntent;
  if (input.structuredSpec !== undefined) {
    const validated = parseStrategySpecFromStructuredJson(input.structuredSpec);
    if (!validated.ok) {
      intent = parseNaturalLanguageStrategy(input.promptText);
      intent.assumedDefaultsNote.push(`Structured spec rejected (${validated.error}); fell back to NL parsing.`);
    } else {
      intent = validated.intent;
    }
  } else {
    intent = parseNaturalLanguageStrategy(input.promptText);
  }

  if (intent.needsClarification) {
    return {
      intent,
      strategyDefinition: null,
      mevoScriptSource: null,
      mevoScriptCompiled: null,
      mevoScriptExecution: null,
      backtestReport: null,
      buyAndHoldBaseline: null,
      walkForwardReport: null,
      monteCarloReport: null,
      parameterSensitivityReport: null,
      limitations: [
        'Missing essential strategy entry rules; clarifying questions emitted instead of guessing arbitrary triggers.',
        ...intent.clarifyingQuestions,
      ],
      honestScopeDisclosure,
    };
  }

  const strategyDefinition = buildStrategyDefinitionFromIntent(intent);
  const mevoScriptSource = generateMevoScriptForIntent(intent);
  const mevoScriptCompiled = compileMevoScript(mevoScriptSource);
  const mevoScriptExecution = mevoScriptCompiled.isValid
    ? executeMevoScript(mevoScriptCompiled, input.bars, {}, { symbol: input.symbol })
    : null;

  const closedBars =
    input.bars.length > 0 && input.bars[input.bars.length - 1].isClosed === false
      ? input.bars.slice(0, -1)
      : input.bars;

  const costModel = getDefaultCostModelForMarket(input.marketType, input.symbol);
  const capital = Math.max(100, input.startingCapital ?? 10_000);
  const runConfig = {
    startingCapital: capital,
    intrabarPolicy: 'conservative_sl_first' as const,
    costModel,
    symbol: input.symbol,
    timeframe: input.timeframe,
    strategyId: strategyDefinition.id,
    strategyName: strategyDefinition.name,
  };

  let backtestReport: PerformanceReport | null = null;
  let buyAndHoldBaseline: GeneratedStrategyBundle['buyAndHoldBaseline'] = null;
  let walkForwardReport: WalkForwardReport | null = null;
  let monteCarloReport: MonteCarloReport | null = null;
  let parameterSensitivityReport: OptimizerReport | null = null;
  const limitations: string[] = [...intent.assumedDefaultsNote];

  const scriptErrors = mevoScriptCompiled.diagnostics.filter((d) => d.severity === 'error');
  if (scriptErrors.length > 0) {
    limitations.push(
      `Generated MEVO Script reported ${scriptErrors.length} compile error(s): ${scriptErrors[0].message}`
    );
  }
  if (intent.family === 'market_structure_bos_choch' || intent.family === 'liquidity_fvg_sweep' || intent.family === 'multi_timeframe_pullback') {
    limitations.push(
      `Backtest rules for "${intent.family}" use causal single-timeframe price-structure proxies inside the universal rule simulator; verify nuanced swing/FVG/MTF context with dedicated research analyzers.`
    );
  }

  if (closedBars.length >= 60) {
    backtestReport = runUniversalBacktest(closedBars, strategyDefinition, runConfig);

    const firstClose = closedBars[0].c;
    const lastClose = closedBars[closedBars.length - 1].c;
    if (firstClose > 0 && lastClose > 0) {
      let bhPeak = firstClose;
      let bhMaxDd = 0;
      for (const b of closedBars) {
        if (b.h > bhPeak) bhPeak = b.h;
        const dd = ((bhPeak - b.l) / bhPeak) * 100;
        if (dd > bhMaxDd) bhMaxDd = dd;
      }
      const bhRet = ((lastClose - firstClose) / firstClose) * 100;
      buyAndHoldBaseline = {
        returnPct: Number(bhRet.toFixed(2)),
        maxDrawdownPct: Number(bhMaxDd.toFixed(2)),
        strategyVsBuyAndHoldPct: Number((backtestReport.netReturnPct - bhRet).toFixed(2)),
      };
    }

    const paramSpecs = strategyDefinition.parameters.slice(0, 2).map((p) => ({
      paramId: p.id,
      label: p.label,
      min: p.min,
      max: p.max,
      step: p.step,
      enabled: true,
    }));
    if (paramSpecs.length > 0) {
      parameterSensitivityReport = runStrategyOptimizer(closedBars, strategyDefinition, runConfig, {
        method: 'grid',
        objective: 'sharpe_ratio',
        paramSpecs,
        maxEvaluations: 16,
        maxDurationMs: 2500,
        seed: 42,
        holdoutRatio: 0.25,
      });
    }

    if (closedBars.length >= 120) {
      walkForwardReport = runUniversalWalkForward(closedBars, strategyDefinition, runConfig, {
        windowMode: 'rolling',
        folds: 3,
        trainRatio: 0.65,
        validationRatio: 0.15,
        optimizeInSample: false,
        optimizerMethod: 'grid',
        objective: 'sharpe_ratio',
        paramSpecs,
        maxEvalsPerFold: 8,
        seed: 42,
      });
    } else {
      limitations.push(`Walk-forward requires >= 120 closed bars (loaded ${closedBars.length}); skipped.`);
    }

    if (backtestReport.totalTrades >= 3) {
      monteCarloReport = runMonteCarloAnalysis({
        baselineReport: backtestReport,
        config: {
          method: 'resample',
          iterations: 200,
          seed: 42,
          blockSize: 3,
          costPerturbPct: 15,
          slippagePerturbPct: 25,
          paramPerturbPct: 10,
          ruinDrawdownPct: 40,
        },
      });
    } else {
      limitations.push(`Monte Carlo resampling skipped due to sparse trades (${backtestReport.totalTrades} trade(s)).`);
    }
  } else {
    limitations.push(`Historical simulation requires >= 60 closed bars (loaded ${closedBars.length}).`);
  }

  return {
    intent,
    strategyDefinition,
    mevoScriptSource,
    mevoScriptCompiled,
    mevoScriptExecution,
    backtestReport,
    buyAndHoldBaseline,
    walkForwardReport,
    monteCarloReport,
    parameterSensitivityReport,
    limitations,
    honestScopeDisclosure,
  };
}
