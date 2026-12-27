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
  | 'supertrend_trend'
  | 'bollinger_rsi_mean_reversion'
  | 'donchian_breakout'
  | 'macd_momentum';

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

function extractNumberAfter(text: string, regex: RegExp, fallback: number): { value: number; matched: boolean } {
  const m = text.match(regex);
  if (!m) return { value: fallback, matched: false };
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? { value: n, matched: true } : { value: fallback, matched: false };
}

/**
 * Translates natural language strategy requests into an explicit structured rule & parameter intent.
 * Refuses to invent undisclosed core entry logic when prompt lacks strategy family or rule specification.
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
  if (/\b(bollinger|bb|upper band|lower band|mean reversion|fade|reversion)\b/.test(q)) {
    family = 'bollinger_rsi_mean_reversion';
  } else if (/\b(donchian|breakout|channel break|compression)\b/.test(q)) {
    family = 'donchian_breakout';
  } else if (/\b(supertrend)\b/.test(q)) {
    family = 'supertrend_trend';
  } else if (/\b(macd)\b/.test(q)) {
    family = 'macd_momentum';
  } else if (/\b(ema|sma|moving average|crossover|trend[- ]?following|cross)\b/.test(q)) {
    family = 'ema_trend_crossover';
  } else if (/\b(rsi)\b/.test(q)) {
    family = 'bollinger_rsi_mean_reversion';
  }

  if (!family) {
    missingElements.push('entry_rule_or_indicator_signal');
    clarifyingQuestions.push(
      'Which entry mechanism should define signals (e.g., EMA crossover, Bollinger+RSI mean reversion, Donchian breakout, Supertrend, or MACD momentum)?'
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

  if (family === 'bollinger_rsi_mean_reversion') {
    base.category = 'mean_reversion';
    base.tags = ['bollinger', 'rsi', 'mean-reversion', 'nl-generated'];
    base.parameters = [
      { id: 'bbLen', label: 'BB Period', type: 'int', value: intent.bbPeriod, min: 10, max: 40, step: 5 },
      { id: 'rsiLen', label: 'RSI Period', type: 'int', value: intent.rsiPeriod, min: 7, max: 21, step: 7 },
      { id: 'stopMult', label: 'Stop Loss Mult', type: 'float', value: intent.stopLossValue, min: 1.0, max: 3.0, step: 0.5 },
      { id: 'rrTarget', label: 'Target R:R', type: 'float', value: intent.takeProfitValue, min: 1.0, max: 3.5, step: 0.5 },
    ];
    base.entryLong = {
      kind: 'group',
      id: 'grp_long_bb_rsi',
      logic: 'AND',
      items: [
        createDefaultRule(
          { kind: 'price', priceField: 'close', offset: 0 },
          '<',
          { kind: 'indicator', indicatorId: 'bb', output: 'dn', periodParamId: 'bbLen', period: intent.bbPeriod, mult: intent.bbMult }
        ),
        createDefaultRule(
          { kind: 'indicator', indicatorId: 'rsi', output: 'value', periodParamId: 'rsiLen', period: intent.rsiPeriod },
          '<',
          { kind: 'literal', literalValue: intent.rsiOversold }
        ),
      ],
    };
    base.entryShort = {
      kind: 'group',
      id: 'grp_short_bb_rsi',
      logic: 'AND',
      items: [
        createDefaultRule(
          { kind: 'price', priceField: 'close', offset: 0 },
          '>',
          { kind: 'indicator', indicatorId: 'bb', output: 'up', periodParamId: 'bbLen', period: intent.bbPeriod, mult: intent.bbMult }
        ),
        createDefaultRule(
          { kind: 'indicator', indicatorId: 'rsi', output: 'value', periodParamId: 'rsiLen', period: intent.rsiPeriod },
          'falling',
          { kind: 'literal', literalValue: 0 }
        ),
      ],
    };
    base.exitLong = {
      kind: 'group',
      id: 'grp_exit_long_bb',
      logic: 'OR',
      items: [
        createDefaultRule(
          { kind: 'price', priceField: 'close', offset: 0 },
          '>',
          { kind: 'indicator', indicatorId: 'bb', output: 'mid', periodParamId: 'bbLen', period: intent.bbPeriod, mult: intent.bbMult }
        ),
      ],
    };
    base.exitShort = {
      kind: 'group',
      id: 'grp_exit_short_bb',
      logic: 'OR',
      items: [
        createDefaultRule(
          { kind: 'price', priceField: 'close', offset: 0 },
          '<',
          { kind: 'indicator', indicatorId: 'bb', output: 'mid', periodParamId: 'bbLen', period: intent.bbPeriod, mult: intent.bbMult }
        ),
      ],
    };
  } else if (family === 'donchian_breakout') {
    base.category = 'breakout';
    base.tags = ['donchian', 'breakout', 'nl-generated'];
    base.parameters = [
      { id: 'dcLen', label: 'Donchian Lookback', type: 'int', value: intent.donchianPeriod, min: 10, max: 50, step: 10 },
      { id: 'stopMult', label: 'Stop ATR Mult', type: 'float', value: intent.stopLossValue, min: 1.0, max: 3.0, step: 0.5 },
      { id: 'rrTarget', label: 'Target R:R', type: 'float', value: intent.takeProfitValue, min: 1.5, max: 4.0, step: 0.5 },
    ];
    base.entryLong = {
      kind: 'group',
      id: 'grp_long_dc',
      logic: 'AND',
      items: [
        createDefaultRule(
          { kind: 'price', priceField: 'close', offset: 0 },
          '>',
          { kind: 'indicator', indicatorId: 'dc', output: 'upper', periodParamId: 'dcLen', period: intent.donchianPeriod, offset: 1 }
        ),
        ...(adxRule ? [adxRule] : []),
      ],
    };
    base.entryShort = {
      kind: 'group',
      id: 'grp_short_dc',
      logic: 'AND',
      items: [
        createDefaultRule(
          { kind: 'price', priceField: 'close', offset: 0 },
          '<',
          { kind: 'indicator', indicatorId: 'dc', output: 'lower', periodParamId: 'dcLen', period: intent.donchianPeriod, offset: 1 }
        ),
        ...(adxRule ? [adxRule] : []),
      ],
    };
  } else if (family === 'supertrend_trend') {
    base.category = 'trend';
    base.tags = ['supertrend', 'trend', 'nl-generated'];
    base.parameters = [
      { id: 'stLen', label: 'Supertrend ATR Len', type: 'int', value: 10, min: 7, max: 21, step: 3 },
      { id: 'stopMult', label: 'Stop ATR Mult', type: 'float', value: intent.stopLossValue, min: 1.0, max: 3.0, step: 0.5 },
    ];
    base.entryLong = {
      kind: 'group',
      id: 'grp_long_st',
      logic: 'AND',
      items: [
        createDefaultRule(
          { kind: 'indicator', indicatorId: 'supertrend', output: 'dir', periodParamId: 'stLen', period: 10, mult: 3 },
          'crosses_above',
          { kind: 'literal', literalValue: 0 }
        ),
      ],
    };
    base.entryShort = {
      kind: 'group',
      id: 'grp_short_st',
      logic: 'AND',
      items: [
        createDefaultRule(
          { kind: 'indicator', indicatorId: 'supertrend', output: 'dir', periodParamId: 'stLen', period: 10, mult: 3 },
          'crosses_below',
          { kind: 'literal', literalValue: 0 }
        ),
      ],
    };
  } else if (family === 'macd_momentum') {
    base.category = 'momentum';
    base.tags = ['macd', 'momentum', 'nl-generated'];
    base.parameters = [
      { id: 'stopMult', label: 'Stop ATR Mult', type: 'float', value: intent.stopLossValue, min: 1.0, max: 3.0, step: 0.5 },
      { id: 'rrTarget', label: 'Target R:R', type: 'float', value: intent.takeProfitValue, min: 1.5, max: 3.5, step: 0.5 },
    ];
    base.entryLong = {
      kind: 'group',
      id: 'grp_long_macd',
      logic: 'AND',
      items: [
        createDefaultRule(
          { kind: 'indicator', indicatorId: 'macd', output: 'macd', period: 12 },
          'crosses_above',
          { kind: 'indicator', indicatorId: 'macd', output: 'sig', period: 12 }
        ),
      ],
    };
    base.entryShort = {
      kind: 'group',
      id: 'grp_short_macd',
      logic: 'AND',
      items: [
        createDefaultRule(
          { kind: 'indicator', indicatorId: 'macd', output: 'macd', period: 12 },
          'crosses_below',
          { kind: 'indicator', indicatorId: 'macd', output: 'sig', period: 12 }
        ),
      ],
    };
  } else {
    base.category = 'trend';
    base.tags = ['ema', 'crossover', 'trend', 'nl-generated'];
    base.parameters = [
      { id: 'fastLen', label: 'Fast EMA Period', type: 'int', value: intent.fastPeriod, min: 5, max: 30, step: 5 },
      { id: 'slowLen', label: 'Slow EMA Period', type: 'int', value: intent.slowPeriod, min: 20, max: 80, step: 10 },
      { id: 'stopMult', label: 'Stop ATR Mult', type: 'float', value: intent.stopLossValue, min: 1.0, max: 3.0, step: 0.5 },
    ];
    base.entryLong = {
      kind: 'group',
      id: 'grp_long_ema',
      logic: 'AND',
      items: [
        createDefaultRule(
          { kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'fastLen', period: intent.fastPeriod },
          'crosses_above',
          { kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'slowLen', period: intent.slowPeriod }
        ),
        ...(adxRule ? [adxRule] : []),
      ],
    };
    base.entryShort = {
      kind: 'group',
      id: 'grp_short_ema',
      logic: 'AND',
      items: [
        createDefaultRule(
          { kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'fastLen', period: intent.fastPeriod },
          'crosses_below',
          { kind: 'indicator', indicatorId: 'ema', output: 'value', periodParamId: 'slowLen', period: intent.slowPeriod }
        ),
        ...(adxRule ? [adxRule] : []),
      ],
    };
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
  if (family === 'bollinger_rsi_mean_reversion') {
    return [
      '//@version=1',
      'indicator("NL Bollinger + RSI Signal Study", overlay=true, shorttitle="NL_BB_RSI")',
      `bbLen = input.int(${intent.bbPeriod}, "BB Period", 5, 100)`,
      `bbMult = input.float(${intent.bbMult}, "BB Std Mult", 1.0, 4.0)`,
      `rsiLen = input.int(${intent.rsiPeriod}, "RSI Period", 5, 50)`,
      '[mid, upper, lower] = ta.bb(close, bbLen, bbMult)',
      'r = ta.rsi(close, rsiLen)',
      `longCond = close < lower and r < ${intent.rsiOversold}`,
      'shortCond = close > upper and r < nz(r[1], r)',
      'plot(mid, "BB Mid", color.blue)',
      'plot(upper, "BB Upper", color.amber)',
      'plot(lower, "BB Lower", color.teal)',
      'plotshape(longCond, style=shape.triangle_up, location=location.belowbar, color=color.green, text="L")',
      'plotshape(shortCond, style=shape.triangle_down, location=location.abovebar, color=color.red, text="S")',
    ].join('\n');
  }
  if (family === 'donchian_breakout') {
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
  }
  if (family === 'supertrend_trend') {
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
  }
  if (family === 'macd_momentum') {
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
  }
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

/**
 * Full pipeline: Natural Language -> Clarification Check OR Structured StrategyDefinition +
 * Compiled & Verified MEVO Script v1.0 + Historical Simulation + Baseline Comparison +
 * Walk-Forward + Monte Carlo + Parameter Sensitivity.
 */
export function buildAndEvaluateNaturalLanguageStrategy(input: {
  promptText: string;
  bars: Bar[];
  symbol: string;
  timeframe: Timeframe;
  marketType: MarketType;
  startingCapital?: number;
}): GeneratedStrategyBundle {
  const intent = parseNaturalLanguageStrategy(input.promptText);
  const honestScopeDisclosure =
    'MEVO performs offline historical research simulation and compiles verified MEVO Script v1.0 indicator/signal studies. It does NOT connect to live exchange accounts, execute automated real-money orders, compile external MetaTrader MQL5 binaries, or forecast/guarantee future profitability.';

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
  const mevoScriptExecution = executeMevoScript(mevoScriptCompiled, input.bars, {}, { symbol: input.symbol });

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

  if (closedBars.length >= 60) {
    backtestReport = runUniversalBacktest(closedBars, strategyDefinition, runConfig);

    // Buy & Hold comparison on exact same window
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

    // Parameter Sensitivity Sweep on primary parameters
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

    // Walk-Forward validation when sample >= 120 bars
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

    // Monte Carlo robustness when >= 3 simulated trades executed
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
