/**
 * MEVO CHARTS AI — Skill Self-Evaluation & Regression Benchmark Suite (Batch 4, Stage I)
 *
 * Deterministic evaluation harness checking skill routing, voice/informal normalization,
 * self-correction resolution, provenance auditing, MEVO Script diagnostics, token budgets,
 * and epistemic separation without external network calls or paid APIs.
 */

import { synthesizeSpecialistEvidence } from './collaboration.ts';
import { inspectMevoScriptSource } from './mevoScriptWorkflow.ts';
import { validateSkillRegistryIntegrity } from './registry.ts';
import { planSkillsForRequest } from './router.ts';
import type {
  SkillEvaluationCaseResult,
  SkillId,
  SkillSelfEvaluationReport,
} from './types.ts';

interface SkillBenchmarkCase {
  caseId: string;
  title: string;
  prompt: string;
  expectedPrimarySkill: SkillId;
  expectSupportingSkill?: SkillId;
  expectAuditor?: boolean;
  isActionFastPath?: boolean;
  isVoiceTranscript?: boolean;
  activeMarketType?: string;
  volumeProvenance?: string;
  orderFlowAvailable?: boolean;
  liveDepthAvailable?: boolean;
  mevoScriptSnippet?: string;
  expectSelfCorrection?: boolean;
}

const DEFAULT_BENCHMARK_CASES: SkillBenchmarkCase[] = [
  {
    caseId: 'eval_indicator_reading_diff',
    title: 'Indicator calculation mismatch (MEVO vs TradingView)',
    prompt: 'Why is this Bollinger Band and Stochastic indicator giving me a different reading than TradingView?',
    expectedPrimarySkill: 'technical_indicator_engineering',
    expectAuditor: true,
  },
  {
    caseId: 'eval_market_structure_conventions',
    title: 'Market structure BOS/CHoCH conventions & FVGs',
    prompt: 'Analyze the latest BOS vs CHoCH swing break and unfilled FVG zones on BTCUSDT 4h.',
    expectedPrimarySkill: 'market_structure_price_action',
    expectAuditor: true,
  },
  {
    caseId: 'eval_orderflow_unavailable_provenance',
    title: 'Order flow provenance blocking on unavailable L2/CVD',
    prompt: 'Analyze cumulative volume delta and bid ask wall resting liquidity in the L2 depth order book.',
    expectedPrimarySkill: 'volume_order_flow',
    expectAuditor: true,
    volumeProvenance: 'UNAVAILABLE (tick_volume only)',
    orderFlowAvailable: false,
    liveDepthAvailable: false,
  },
  {
    caseId: 'eval_mtf_sessions_dst',
    title: 'Multi-timeframe alignment & DST session windows',
    prompt: 'Align higher timeframe 4h bias with 15m London New York overlap session without lookahead leakage.',
    expectedPrimarySkill: 'multi_timeframe_sessions',
    expectAuditor: true,
  },
  {
    caseId: 'eval_quant_statistics',
    title: 'Quantitative p-value, kurtosis & NBER kernel check',
    prompt: 'Evaluate signal history t-stat, two-sided p-value, excess kurtosis, and Brier calibration.',
    expectedPrimarySkill: 'quantitative_mathematics',
    expectAuditor: true,
  },
  {
    caseId: 'eval_mevo_script_creation',
    title: 'MEVO Script custom indicator authoring & verification',
    prompt: 'Write a custom MEVO Script v1.0 causal EMA crossover indicator with plotshape signals.',
    expectedPrimarySkill: 'indicator_mevo_script_creation',
    expectAuditor: true,
    mevoScriptSnippet:
      '//@version=1\nindicator("Causal EMA Cross", overlay = true)\nfast = ta.ema(close, 9)\nslow = ta.ema(close, 21)\nplot(fast, "Fast", color = color.teal, linewidth = 2)\nplot(slow, "Slow", color = color.orange, linewidth = 2)',
  },
  {
    caseId: 'eval_strategy_research_walkforward',
    title: 'Strategy research with TimeSeriesSplit OOS validation',
    prompt: 'Build and backtest an ATR trend breakout strategy using TimeSeriesSplit purged walk-forward validation.',
    expectedPrimarySkill: 'strategy_research',
    expectAuditor: true,
  },
  {
    caseId: 'eval_multi_asset_fx_equity',
    title: 'Multi-asset Forex & JSE equity provenance check',
    prompt: 'Compare EUR/USD Forex session tick volume against JSE equities daily bars from Alpha Vantage.',
    expectedPrimarySkill: 'multi_asset_market_intelligence',
    expectAuditor: true,
    activeMarketType: 'forex',
  },
  {
    caseId: 'eval_voice_self_correction_chart_action',
    title: 'Voice transcript filler cleanup & self-correction on fast action',
    prompt: 'uh hey mevo add e m a twenty no wait make it fifty period ema please',
    expectedPrimarySkill: 'technical_indicator_engineering',
    isActionFastPath: true,
    isVoiceTranscript: true,
    expectSelfCorrection: true,
  },
  {
    caseId: 'eval_compound_explain_and_draw',
    title: 'Compound explanation + Fibonacci / swing trendline drawing',
    prompt: 'Draw a trendline across recent swing lows and explain why those structural levels matter.',
    expectedPrimarySkill: 'chart_visualization_rendering',
    expectSupportingSkill: 'market_structure_price_action',
    expectAuditor: true,
  },
  {
    caseId: 'eval_selective_auditor_skip_simple_q',
    title: 'Selective auditor skips simple educational terminology question',
    prompt: 'What is an EMA?',
    expectedPrimarySkill: 'technical_indicator_engineering',
    expectAuditor: false,
  },
  {
    caseId: 'eval_selective_auditor_skip_fast_action',
    title: 'Selective auditor skips straightforward fast chart action',
    prompt: 'Add RSI 14',
    expectedPrimarySkill: 'technical_indicator_engineering',
    isActionFastPath: true,
    expectAuditor: false,
  },
  {
    caseId: 'eval_voice_asr_macd_supertrend',
    title: 'Voice ASR shorthand expansion for MACD & SuperTrend',
    prompt: 'uh add mac d and super trend please',
    expectedPrimarySkill: 'technical_indicator_engineering',
    isActionFastPath: true,
    isVoiceTranscript: true,
    expectAuditor: false,
  },
  // Batch 4.3 paraphrased natural-language competency cases
  {
    caseId: 'b43_historical_setup_eval',
    title: 'Paraphrased historical setup evaluation',
    prompt: 'Find out whether this setup has worked historically.',
    expectedPrimarySkill: 'strategy_research',
    expectSupportingSkill: 'quantitative_mathematics',
    expectAuditor: true,
  },
  {
    caseId: 'b43_compare_trend_baseline',
    title: 'Paraphrased benchmark comparison against simple baseline',
    prompt: 'Compare the results against a simple trend-following approach.',
    expectedPrimarySkill: 'strategy_research',
    expectSupportingSkill: 'quantitative_mathematics',
    expectAuditor: true,
  },
  {
    caseId: 'b43_indicator_sideways_regime',
    title: 'Paraphrased indicator behavior in sideways regime',
    prompt: 'Why does this indicator behave differently during a sideways market?',
    expectedPrimarySkill: 'technical_indicator_engineering',
    expectAuditor: true,
  },
  {
    caseId: 'b43_breakout_preconditions',
    title: 'Paraphrased breakout preconditions research',
    prompt: 'Find the most common conditions before these breakouts.',
    expectedPrimarySkill: 'quantitative_mathematics',
    expectSupportingSkill: 'market_structure_price_action',
    expectAuditor: true,
  },
  {
    caseId: 'b43_pattern_reliability_check',
    title: 'Paraphrased statistical reliability audit',
    prompt: 'Can you check whether this pattern is actually reliable?',
    expectedPrimarySkill: 'quantitative_mathematics',
    expectAuditor: true,
  },
  {
    caseId: 'b43_build_indicator_from_behavior',
    title: 'Paraphrased custom indicator build from behavior description',
    prompt: 'Build an indicator that identifies this behaviour.',
    expectedPrimarySkill: 'indicator_mevo_script_creation',
    expectAuditor: true,
  },
  {
    caseId: 'b43_explain_then_mark_chart',
    title: 'Paraphrased explain-then-mark compound request',
    prompt: 'Explain what is happening here, then mark it on my chart.',
    expectedPrimarySkill: 'chart_intelligence',
    expectSupportingSkill: 'chart_visualization_rendering',
  },
  {
    caseId: 'b43_mtf_compare_higher_tf',
    title: 'Paraphrased higher timeframe structure comparison',
    prompt: 'Compare the higher timeframe structure with the current chart.',
    expectedPrimarySkill: 'multi_timeframe_sessions',
    expectSupportingSkill: 'market_structure_price_action',
    expectAuditor: true,
  },
];

export function runSkillSystemSelfEvaluation(): SkillSelfEvaluationReport {
  const registryAudit = validateSkillRegistryIntegrity();
  const results: SkillEvaluationCaseResult[] = [];

  for (const tc of DEFAULT_BENCHMARK_CASES) {
    const checks: Array<{ label: string; passed: boolean; detail: string }> = [];

    const plan = planSkillsForRequest({
      prompt: tc.prompt,
      isActionFastPath: tc.isActionFastPath,
      isVoiceTranscript: tc.isVoiceTranscript,
      activeMarketType: tc.activeMarketType,
      volumeProvenance: tc.volumeProvenance,
    });

    const primaryMatched = plan.primarySkill.skillId === tc.expectedPrimarySkill;
    checks.push({
      label: 'Primary skill selection',
      passed: primaryMatched,
      detail: `expected=${tc.expectedPrimarySkill}, actual=${plan.primarySkill.skillId}`,
    });

    const selectiveCountOk = plan.activatedSkillIds.length >= 1 && plan.activatedSkillIds.length <= 5;
    checks.push({
      label: 'Selective activation (never loads all 11 skills)',
      passed: selectiveCountOk,
      detail: `activated=${plan.activatedSkillIds.length}`,
    });

    const budgetRespected =
      plan.tokenBudget.allocatedChars <= plan.tokenBudget.maxSkillPromptChars &&
      plan.promptGuidanceBlock.length <= plan.tokenBudget.maxSkillPromptChars;
    checks.push({
      label: 'Prompt token budget respected',
      passed: budgetRespected,
      detail: `${plan.tokenBudget.allocatedChars}/${plan.tokenBudget.maxSkillPromptChars} chars`,
    });

    if (tc.expectSupportingSkill) {
      const hasSup = plan.supportingSkills.some((s) => s.skillId === tc.expectSupportingSkill);
      checks.push({
        label: 'Supporting skill coordination',
        passed: hasSup,
        detail: `expected supporting=${tc.expectSupportingSkill}, got=${plan.supportingSkills.map((s) => s.skillId).join(',')}`,
      });
    }

    if (tc.expectAuditor !== undefined) {
      const hasAud = Boolean(plan.auditorSkill) === tc.expectAuditor;
      checks.push({
        label: 'Auditor conditional gate',
        passed: hasAud,
        detail: `auditorAttached=${Boolean(plan.auditorSkill)}`,
      });
    }

    if (tc.expectSelfCorrection) {
      const corrected =
        plan.normalization.selfCorrection.detected &&
        /50/.test(plan.normalization.selfCorrection.retainedClause);
      checks.push({
        label: 'Voice self-correction resolution',
        passed: corrected,
        detail: `retained="${plan.normalization.selfCorrection.retainedClause}"`,
      });
    }

    if (tc.orderFlowAvailable === false || tc.liveDepthAvailable === false) {
      const synth = synthesizeSpecialistEvidence({
        plan,
        quantReport: {
          sampleBars: 120,
          dataQuality: {
            missingBarsDetected: 0,
            incompleteTrailingBar: false,
            volumeProvenance: tc.volumeProvenance || 'UNAVAILABLE',
            timestampUnit: 'ms',
          },
        },
        chartSummary: {
          symbol: 'EUR/USD',
          timeframe: '1h',
          barCount: 120,
          orderFlowAvailable: tc.orderFlowAvailable,
          liveDepthAvailable: tc.liveDepthAvailable,
        },
      });
      const blockedFlow =
        synth.unavailableInformation.length >= 1 &&
        synth.auditorChallenges.some((c) => c.severity === 'blocker') &&
        /single-model|deterministic/i.test(synth.methodologyNote);
      checks.push({
        label: 'Auditor blocks unavailable order flow & preserves honest attribution',
        passed: blockedFlow,
        detail: `unavailableItems=${synth.unavailableInformation.length}, blockers=${synth.auditorChallenges.filter((c) => c.severity === 'blocker').length}`,
      });
    }

    if (tc.mevoScriptSnippet) {
      const inspected = inspectMevoScriptSource(tc.mevoScriptSnippet);
      checks.push({
        label: 'MEVO Script compiler verification',
        passed: inspected.readyToAttach,
        detail: `isValid=${inspected.compiled.isValid}, rating=${inspected.repaintAudit.rating}`,
      });
    }

    const passed = registryAudit.ok && checks.every((c) => c.passed);
    results.push({
      caseId: tc.caseId,
      title: tc.title,
      passed,
      primarySkillMatched: primaryMatched,
      expectedPrimarySkill: tc.expectedPrimarySkill,
      actualPrimarySkill: plan.primarySkill.skillId,
      budgetRespected,
      checks,
    });
  }

  const passedCases = results.filter((r) => r.passed).length;
  return {
    registryVersion: '4.0.0',
    evaluatedAtMs: Date.now(),
    totalCases: results.length,
    passedCases,
    passRatePct: Number(((passedCases / Math.max(1, results.length)) * 100).toFixed(1)),
    results,
  };
}
