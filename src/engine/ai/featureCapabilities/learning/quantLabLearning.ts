/**
 * MEVO CHARTS AI — Quant Lab Backtesting, Signal Evaluation, Structure & Pattern Detection Learning
 */

import type { FeatureLearningPackage } from '../types.ts';

export const QUANT_LAB_LEARNING_PACKAGE: FeatureLearningPackage = {
  id: 'learn_quant_lab_and_statistics',
  title: 'Quant Lab Walk-Forward Backtest, Signal Statistics, Structure/Regime & Analogues',
  moduleId: 'quant_lab',
  featureIds: [
    'quant_lab.backtest_and_walkforward',
    'quant_lab.statistical_signal_eval',
    'research.pattern_and_structure_inspectors',
    'research.historical_datasets_and_analogues',
  ],
  skillIds: [
    'strategy_research',
    'quantitative_mathematics',
    'market_structure_price_action',
    'validation_quality_auditor',
  ],
  learningResourceIds: [
    'src_mevo_quant_strategy',
    'src_sklearn_timeseriessplit',
    'src_lopez_prado_afml',
    'src_riskmetrics_parkinson',
  ],
  triggerKeywords: [
    'quant lab',
    'backtest',
    'walk-forward',
    'walk forward',
    'out-of-sample',
    'sharpe',
    'drawdown',
    'signal history',
    'forward return',
    'analogue',
    'historical dataset',
    'regime',
    'market structure',
    'candle pattern',
    'chart pattern',
    'setup works',
  ],
  summary:
    'Covers QuantLabModal, purged chronological walk-forward strategy research (`build_strategy_research`), signal forward-return stats (`evaluate_signal_history`), historical analogues (`search_historical_analogues`), and candle/chart/structure/regime detectors.',
  workflowChecklist: [
    'Run appropriate read-only research tools (`build_strategy_research`, `evaluate_signal_history`, `inspect_market_structure`, `inspect_market_regime`, `detect_candle_patterns`, `detect_chart_patterns`, `search_historical_analogues`, `query_historical_datasets`) BEFORE quoting statistics.',
    'Always separate In-Sample (IS) vs Purged Out-of-Sample (OOS), state sample count N, and apply realistic commission/slippage.',
    'Separate SMC, ICT, Wyckoff, and Classical Dow terminology strictly rather than conflating frameworks.',
    'Respect active Replay cutoff timestamps on every research inspection.',
  ],
  parameterGuide: [
    'Read-only research tools are always permitted safely on analytical questions (`READONLY_RESEARCH_TOOL_NAMES`).',
    'Use `open_module("quant_lab")` when user asks to open Quant Lab UI.',
  ],
  positiveExamples: [
    {
      prompt: 'Does an RSI < 30 mean reversion setup historically work on BTCUSDT 4h?',
      expectedOutcome: 'Calls evaluate_signal_history / build_strategy_research and reports sample N, OOS win rate, net payoff after costs, and regime sensitivity.',
      why: 'Grounds effectiveness questions in reproducible purged walk-forward statistics.',
    },
  ],
  negativeAndFailureExamples: [
    {
      prompt: 'Guarantee what tomorrow’s return will be from these historical analogues.',
      expectedOutcome: 'Refuses predictive certainty, reports dispersion and sample N cleanly, and emphasizes correlation != causation.',
      why: 'Prevents deterministic profit/forecast hallucinations.',
    },
  ],
  constraintsAndLimitations: [
    'OHLCV bar backtests approximate intra-bar fills and do not model orderbook queue priority.',
    'Low sample count N weakens t-stat and Sharpe inference.',
  ],
  compactPromptSnippet:
    'QUANT & RESEARCH: Run read-only research tools (build_strategy_research, evaluate_signal_history, inspect_market_structure/regime, search_historical_analogues, detect_patterns) before citing numbers. Always report sample N, costs, and IS vs purged OOS separation; never guarantee profits.',
};
