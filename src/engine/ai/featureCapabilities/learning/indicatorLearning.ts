/**
 * MEVO CHARTS AI — Technical Indicators Catalog (24 Indicators) & Lifecycle Learning
 */

import type { FeatureLearningPackage } from '../types.ts';

export const INDICATOR_LEARNING_PACKAGE: FeatureLearningPackage = {
  id: 'learn_indicators_and_lifecycle',
  title: '24 Built-In Indicators, Parameter Defaults, Ambiguity Disambiguation & Lifecycle',
  moduleId: 'indicators',
  featureIds: [
    'indicators.library_modal',
    'indicators.trend_moving_averages',
    'indicators.vwap_anchored_overlays',
    'indicators.volatility_channels',
    'indicators.structure_trend_overlays',
    'indicators.momentum_oscillators',
    'indicators.volume_orderflow_indicators',
    'indicators.lifecycle_and_defaults',
  ],
  skillIds: ['technical_indicator_engineering', 'volume_order_flow', 'validation_quality_auditor'],
  learningResourceIds: ['src_mevo_indicators', 'src_wilder_1978', 'src_bollinger_2001', 'src_cmt_bok'],
  triggerKeywords: [
    'indicator',
    'ema',
    'sma',
    'wma',
    'hma',
    'kama',
    'vwap',
    'avwap',
    'bollinger',
    'keltner',
    'donchian',
    'atr',
    'supertrend',
    'ichimoku',
    'pivots',
    'smc',
    'rsi',
    'macd',
    'stochastic',
    'adx',
    'cci',
    'mfi',
    'obv',
    'cvd',
    'bar delta',
  ],
  summary:
    'Documents all 24 built-in IND_CATALOG indicators across 5 categories (Trend, Volume, Volatility, Structure, Momentum), causal computation rules, per-indicator defaults, and safe add/modify/toggle/remove workflows.',
  workflowChecklist: [
    'Call `inspect_chart_state` before modifying, toggling, or removing indicators so exact active UIDs and periods are known.',
    'Invoke `ask_clarification` whenever multiple matching indicator instances exist or target UID is ambiguous — NEVER bulk-delete all indicators.',
    'Apply closed-bar causal Wilder smoothing (RSI, ATR, ADX, Supertrend) and session/anchor VWAP awareness without claiming future look-ahead.',
    'Separate true cumulative trade delta (`cvd`, `bardelta`) provenance from Spot/Forex/Equity tick approximations.',
  ],
  parameterGuide: [
    'add_indicator(id, period, color, width, ...); modify_indicator(uid, period|color|width|visible|style); toggle_indicator(uid); remove_indicator(uid|indicatorId).',
    'Built-in categories: Trend (ema, sma, wma, hma, kama), Volume (vwap, avwap, obv, mfi, cvd, bardelta), Volatility (bb, kc, dc, atr), Structure (supertrend, ichimoku, pivots, smc), Momentum (rsi, macd, stoch, adx, cci).',
  ],
  positiveExamples: [
    {
      prompt: 'Change the RSI period to 21.',
      expectedOutcome: 'Inspects active RSI UID via inspect_chart_state and invokes modify_indicator (or ask_clarification if multiple RSI instances exist).',
      why: 'Prevents mutating the wrong oscillator instance or guessing parameters.',
    },
  ],
  negativeAndFailureExamples: [
    {
      prompt: 'Would RSI or Bollinger Bands help here?',
      expectedOutcome: 'Read-only advisory answer referencing live chart values and limitations; zero indicator mutations permitted.',
      why: 'Advisory question must not fire add_indicator.',
    },
  ],
  constraintsAndLimitations: [
    'Only the 24 IND_CATALOG IDs exist as built-in indicators; arbitrary custom formulas belong in MEVO Script Studio (`script_studio`).',
    'VWAP/AVWAP require intraday anchor bounds; CVD/BarDelta fidelity depends on Futures aggTrade availability.',
  ],
  compactPromptSnippet:
    'INDICATORS (24 built-in): Trend(ema,sma,wma,hma,kama) Volume(vwap,avwap,obv,mfi,cvd,bardelta) Volatility(bb,kc,dc,atr) Structure(supertrend,ichimoku,pivots,smc) Momentum(rsi,macd,stoch,adx,cci). Inspect active UIDs first; clarify ambiguous multi-instance targets via ask_clarification; never invent uncataloged built-ins.',
};
