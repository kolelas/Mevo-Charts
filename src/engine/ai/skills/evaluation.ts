/**
 * MEVO CHARTS AI — Skill Self-Evaluation & Regression Benchmark Suite (Batch 4 + Batch 4.6)
 *
 * Deterministic offline evaluation harness checking:
 * - canonical 17-skill registry integrity and readiness spec coverage
 * - primary skill routing across all 17 canonical skills
 * - supporting coordination, conditional auditor gating, and selective activation caps
 * - permitted vs forbidden effective tool resolution (read-only vs mutation boundaries)
 * - voice/informal normalization, self-corrections, paraphrases, and negative/near-miss cases
 * - low-confidence clarification gating for genuinely ambiguous requests
 * - provenance auditing, MEVO Script diagnostics, and prompt token budgets
 *
 * Runs completely offline without external network calls, live Gemini calls, or paid APIs.
 * Passing this deterministic suite does NOT prove live-model reasoning quality.
 */

import { synthesizeSpecialistEvidence } from './collaboration.ts';
import { inspectMevoScriptSource } from './mevoScriptWorkflow.ts';
import { resolveEffectiveSkillTools } from './permissions.ts';
import { SKILL_CAPABILITY_READINESS_SPECS } from './readiness.ts';
import {
  MEVO_AI_SKILLS,
  MEVO_SKILL_REGISTRY_VERSION,
  REQUIRED_SKILL_IDS,
  validateSkillRegistryIntegrity,
} from './registry.ts';
import { planSkillsForRequest } from './router.ts';
import type {
  SkillEvaluationCaseResult,
  SkillId,
  SkillSelfEvaluationReport,
} from './types.ts';

export interface SkillBenchmarkCase {
  caseId: string;
  title: string;
  prompt: string;
  expectedPrimarySkill: SkillId;
  expectSupportingSkill?: SkillId;
  expectExcludedSkills?: SkillId[];
  expectAuditor?: boolean;
  isActionFastPath?: boolean;
  isVoiceTranscript?: boolean;
  isReadOnlyQuestion?: boolean;
  isClarificationTurn?: boolean;
  activeMarketType?: string;
  volumeProvenance?: string;
  orderFlowAvailable?: boolean;
  liveDepthAvailable?: boolean;
  activeTask?: string;
  conversationContextTerms?: string[];
  mevoScriptSnippet?: string;
  expectSelfCorrection?: boolean;
  expectPermittedTools?: string[];
  expectForbiddenTools?: string[];
  expectNeedsClarification?: boolean;
}

export const DEFAULT_BENCHMARK_CASES: readonly SkillBenchmarkCase[] = [
  // --- Core Chart & Indicator Skills ---
  {
    caseId: 'b43_chart_intel_overview',
    title: 'Chart overview & active symbol/timeframe context',
    prompt: 'Give me an overview of this chart, current symbol, timeframe, and active indicators.',
    expectedPrimarySkill: 'chart_intelligence',
    isReadOnlyQuestion: true,
    expectPermittedTools: ['inspect_chart_state'],
    expectForbiddenTools: ['add_indicator', 'remove_drawing', 'clear_drawings'],
  },
  {
    caseId: 'b43_chart_intel_gap_audit',
    title: 'Chart data completeness & missing-bar gap audit',
    prompt: 'Audit the loaded bars on this chart for missing bar gaps, stale candles, and data quality.',
    expectedPrimarySkill: 'chart_intelligence',
    isReadOnlyQuestion: true,
    expectPermittedTools: ['inspect_chart_state'],
    expectForbiddenTools: ['add_indicator', 'set_chart'],
  },
  {
    caseId: 'eval_indicator_reading_diff',
    title: 'Indicator calculation mismatch (MEVO vs TradingView)',
    prompt: 'Why is this Bollinger Band and Stochastic indicator giving me a different reading than TradingView?',
    expectedPrimarySkill: 'technical_indicator_engineering',
    expectAuditor: true,
    isReadOnlyQuestion: true,
    expectForbiddenTools: ['add_indicator', 'modify_indicator'],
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
    caseId: 'b43_flow_provenance_audit',
    title: 'Volume profile & taker-delta provenance audit',
    prompt: 'Audit the volume profile and VWAP volume provenance on this feed before interpreting order flow delta.',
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
    expectForbiddenTools: ['add_indicator', 'open_module'],
    mevoScriptSnippet:
      '//@version=1\nindicator("Causal EMA Cross", overlay = true)\nfast = ta.ema(close, 9)\nslow = ta.ema(close, 21)\nplot(fast, "Fast", color = color.teal, linewidth = 2)\nplot(slow, "Slow", color = color.orange, linewidth = 2)',
  },
  {
    caseId: 'eval_strategy_research_walkforward',
    title: 'Strategy research with TimeSeriesSplit OOS validation',
    prompt: 'Build and backtest an ATR trend breakout strategy using TimeSeriesSplit purged walk-forward validation.',
    expectedPrimarySkill: 'strategy_research',
    expectAuditor: true,
    expectForbiddenTools: ['add_indicator', 'remove_drawing'],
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
    caseId: 'b43_multi_asset_demo_disclosure',
    title: 'Multi-asset synthetic/delayed feed disclosure',
    prompt: 'Check whether this stock equity feed is live, delayed, EOD, or demo sample preview data.',
    expectedPrimarySkill: 'multi_asset_market_intelligence',
    expectAuditor: true,
    activeMarketType: 'equity',
  },
  {
    caseId: 'eval_voice_self_correction_chart_action',
    title: 'Voice transcript filler cleanup & self-correction on fast action',
    prompt: 'uh hey mevo add e m a twenty no wait make it fifty period ema please',
    expectedPrimarySkill: 'technical_indicator_engineering',
    isActionFastPath: true,
    isVoiceTranscript: true,
    expectSelfCorrection: true,
    expectPermittedTools: ['add_indicator'],
  },
  {
    caseId: 'eval_compound_explain_and_draw',
    title: 'Compound explanation + Fibonacci / swing trendline drawing',
    prompt: 'Draw a trendline across recent swing lows and explain why those structural levels matter.',
    expectedPrimarySkill: 'chart_visualization_rendering',
    expectSupportingSkill: 'market_structure_price_action',
    expectAuditor: true,
    expectPermittedTools: ['add_drawing'],
  },
  {
    caseId: 'eval_selective_auditor_skip_simple_q',
    title: 'Selective auditor skips simple educational terminology question',
    prompt: 'What is an EMA?',
    expectedPrimarySkill: 'technical_indicator_engineering',
    expectAuditor: false,
    isReadOnlyQuestion: true,
    expectForbiddenTools: ['add_indicator', 'clear_drawings'],
  },
  {
    caseId: 'eval_selective_auditor_skip_fast_action',
    title: 'Selective auditor skips straightforward fast chart action',
    prompt: 'Add RSI 14',
    expectedPrimarySkill: 'technical_indicator_engineering',
    isActionFastPath: true,
    expectAuditor: false,
    expectPermittedTools: ['add_indicator'],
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

  // --- Batch 4.3 Paraphrased Competency Cases ---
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

  // --- Dedicated Validation & Quality Auditor Cases ---
  {
    caseId: 'b43_auditor_statistical_rigor',
    title: 'Explicit validation & statistical rigor audit request',
    prompt: 'Audit this analysis for overfitting, lookahead bias, small sample size, and repainting risks.',
    expectedPrimarySkill: 'validation_quality_auditor',
    expectAuditor: false,
    isReadOnlyQuestion: true,
    expectForbiddenTools: ['add_indicator', 'remove_drawing', 'manage_alert'],
  },
  {
    caseId: 'b43_auditor_shared_evidence_honesty',
    title: 'Explicit evidence honesty & quality audit check',
    prompt: 'Perform a quality audit checking for fabricated confidence, data gaps, and unverified claims.',
    expectedPrimarySkill: 'validation_quality_auditor',
    expectAuditor: false,
    isReadOnlyQuestion: true,
    expectPermittedTools: ['inspect_chart_state', 'query_knowledge_centre'],
    expectForbiddenTools: ['add_drawing', 'clear_drawings'],
  },

  // --- Full-Terminal Specialist Skills (Batch 4.4A / 4.6) ---
  {
    caseId: 'b44a_alerts_inspect',
    title: 'Alerts inspection & condition lookup',
    prompt: 'Show my active alerts and supported alert conditions.',
    expectedPrimarySkill: 'alerts_monitoring',
    isReadOnlyQuestion: true,
    expectPermittedTools: ['inspect_alerts'],
    expectForbiddenTools: ['create_alert', 'manage_alert', 'add_indicator'],
  },
  {
    caseId: 'b44a_alerts_mutation_gate',
    title: 'Alerts mutation proposal & management tool gating',
    prompt: 'Pause my BTCUSDT RSI alert and update its threshold.',
    expectedPrimarySkill: 'alerts_monitoring',
    expectPermittedTools: ['inspect_alerts', 'manage_alert'],
    expectForbiddenTools: ['clear_drawings', 'log_journal_entry', 'manage_workspace_settings'],
  },
  {
    caseId: 'b44a_scanner_inspect',
    title: 'Market scanner run & screener state inspection',
    prompt: 'Run the market scanner screener template and show watchlist rankings.',
    expectedPrimarySkill: 'market_scanner_discovery',
    expectAuditor: true,
    isReadOnlyQuestion: true,
    expectPermittedTools: ['inspect_scanner_state', 'run_market_scanner'],
    expectForbiddenTools: ['add_indicator', 'manage_alert', 'manage_workspace_settings'],
  },
  {
    caseId: 'b44a_instrument_discovery',
    title: 'Instrument & provider discovery via scanner skill',
    prompt: 'Discover available instruments and supported market data providers for gold and indices.',
    expectedPrimarySkill: 'market_scanner_discovery',
    expectAuditor: true,
    isReadOnlyQuestion: true,
    expectPermittedTools: ['discover_instruments'],
    expectForbiddenTools: ['set_chart', 'add_drawing'],
  },
  {
    caseId: 'b44a_journal_query',
    title: 'Trading journal query & R-multiple attribution',
    prompt: 'Check my trading journal win rate, expectancy, and R-multiple breakdown.',
    expectedPrimarySkill: 'journal_research_attribution',
    expectAuditor: true,
    isReadOnlyQuestion: true,
    expectPermittedTools: ['query_journal'],
    expectForbiddenTools: ['log_journal_entry', 'manage_alert'],
  },
  {
    caseId: 'b44a_journal_write_gate',
    title: 'Trading journal write entry gated via log_journal_entry',
    prompt: 'Log a new trading journal entry for my completed BTCUSDT breakout trade with 2R profit.',
    expectedPrimarySkill: 'journal_research_attribution',
    expectPermittedTools: ['query_journal', 'log_journal_entry'],
    expectForbiddenTools: ['clear_drawings', 'manage_workspace_settings', 'manage_alert'],
  },
  {
    caseId: 'b44a_intelligence_hub_inspect',
    title: 'Intelligence Hub saved research packages inspection',
    prompt: 'Inspect my saved Intelligence Hub research packages and review trade attribution notes.',
    expectedPrimarySkill: 'journal_research_attribution',
    isReadOnlyQuestion: true,
    expectPermittedTools: ['inspect_intelligence_hub'],
    expectForbiddenTools: ['log_journal_entry', 'add_indicator'],
  },
  {
    caseId: 'b44a_calendar_funding_health',
    title: 'Economic calendar & Binance USD-M funding health check',
    prompt: 'Check economic calendar events and live Binance USD-M perpetual funding rate health.',
    expectedPrimarySkill: 'macro_calendar_fundamentals',
    expectAuditor: true,
    isReadOnlyQuestion: true,
    expectPermittedTools: ['query_calendar_funding'],
    expectForbiddenTools: ['manage_alert', 'log_journal_entry'],
  },
  {
    caseId: 'b44a_fundamentals_baseline_disclosure',
    title: 'Fundamentals snapshot query with baseline disclosure',
    prompt: 'Check the macro fundamentals snapshot valuation ratios and revenue metrics.',
    expectedPrimarySkill: 'macro_calendar_fundamentals',
    expectAuditor: true,
    isReadOnlyQuestion: true,
    expectPermittedTools: ['query_fundamentals'],
    expectForbiddenTools: ['add_indicator', 'manage_workspace_settings'],
  },
  {
    caseId: 'b44a_workspace_inspect',
    title: 'Workspace, chart templates & dock layout inspection',
    prompt: 'Show my saved workspaces, chart templates, and dock module locations.',
    expectedPrimarySkill: 'workspace_settings_docking',
    isReadOnlyQuestion: true,
    expectPermittedTools: ['inspect_workspace_settings'],
    expectForbiddenTools: ['manage_workspace_settings', 'open_module', 'clear_drawings'],
  },
  {
    caseId: 'b44a_workspace_mutation_gate',
    title: 'Workspace preference/docking mutation tool gating',
    prompt: 'Save my current layout as a chart template and dock the scanner module on the right.',
    expectedPrimarySkill: 'workspace_settings_docking',
    expectPermittedTools: ['inspect_workspace_settings', 'manage_workspace_settings'],
    expectForbiddenTools: ['log_journal_entry', 'manage_alert', 'clear_drawings'],
  },
  {
    caseId: 'b44a_domain_j_stack_accuracy',
    title: 'MEVO Domain J architecture & verified stack query',
    prompt: 'Explain MEVO Charts architecture, Biome linting, node:test suite, and MEVO Script v1.0.',
    expectedPrimarySkill: 'mevo_software_engineering',
    isReadOnlyQuestion: true,
    expectPermittedTools: ['query_knowledge_centre'],
    expectForbiddenTools: ['manage_workspace_settings', 'add_indicator', 'clear_drawings'],
  },
  {
    caseId: 'b44a_coding_error_diagnosis',
    title: 'TypeScript/Canvas rendering error diagnosis via engineering skill',
    prompt: 'Diagnose this TypeScript compile error in the custom Canvas 2D renderer and React hook dependency array.',
    expectedPrimarySkill: 'mevo_software_engineering',
    isReadOnlyQuestion: true,
    expectPermittedTools: ['query_knowledge_centre'],
    expectForbiddenTools: ['add_drawing', 'manage_alert', 'open_module'],
  },

  // --- Batch 4.6 Paraphrases, Voice, Multi-Module, Negative/Near-Miss & Clarification ---
  {
    caseId: 'b46_voice_alerts_paraphrase',
    title: 'Voice-style alert check paraphrase',
    prompt: 'uh hey mevo did any of my price triggers go off earlier',
    expectedPrimarySkill: 'alerts_monitoring',
    isVoiceTranscript: true,
    isReadOnlyQuestion: true,
    expectPermittedTools: ['inspect_alerts'],
    expectForbiddenTools: ['manage_alert', 'create_alert'],
  },
  {
    caseId: 'b46_scanner_explain_no_nav',
    title: 'Negative/near-miss: explain scanner without opening module or mutating',
    prompt: 'Explain how the market scanner ranks candidates without opening it.',
    expectedPrimarySkill: 'market_scanner_discovery',
    isReadOnlyQuestion: true,
    expectForbiddenTools: ['open_module', 'manage_workspace_settings', 'add_indicator'],
  },
  {
    caseId: 'b46_journal_explain_no_write',
    title: 'Negative/near-miss: explain journal calculations without logging',
    prompt: 'What does the trading journal calculate for expectancy and profit factor?',
    expectedPrimarySkill: 'journal_research_attribution',
    isReadOnlyQuestion: true,
    expectForbiddenTools: ['log_journal_entry', 'open_module'],
  },
  {
    caseId: 'b46_near_miss_direct_comparison',
    title: 'Near-miss: "direct comparison" must not falsely trigger workspace docking or drawings',
    prompt: 'Give me a direct comparison of EMA 20 and SMA 20 lag on this chart.',
    expectedPrimarySkill: 'technical_indicator_engineering',
    expectExcludedSkills: ['workspace_settings_docking', 'chart_visualization_rendering'],
    isReadOnlyQuestion: true,
    expectForbiddenTools: ['add_indicator', 'add_drawing', 'open_module'],
  },
  {
    caseId: 'b46_combo_scanner_macro',
    title: 'Multi-module combo: scanner discovery + macro funding check',
    prompt: 'Run the market scanner on crypto majors and check live perpetual funding rates.',
    expectedPrimarySkill: 'market_scanner_discovery',
    expectSupportingSkill: 'macro_calendar_fundamentals',
    expectAuditor: true,
    isReadOnlyQuestion: true,
  },
  {
    caseId: 'b46_combo_journal_auditor',
    title: 'Multi-module combo: journal attribution + statistical auditor',
    prompt: 'Review my trading journal expectancy and audit whether the trade sample is statistically significant.',
    expectedPrimarySkill: 'journal_research_attribution',
    expectAuditor: true,
    isReadOnlyQuestion: true,
    expectForbiddenTools: ['log_journal_entry'],
  },
  {
    caseId: 'b46_followup_alerts_context',
    title: 'Contextual follow-up staying inside alerts domain',
    prompt: 'Can you check the trigger history for that?',
    expectedPrimarySkill: 'alerts_monitoring',
    activeTask: 'Manage BTCUSDT alerts',
    conversationContextTerms: ['alert', 'trigger', 'notification'],
    isReadOnlyQuestion: true,
  },
  {
    caseId: 'b46_ambiguous_low_confidence_clarify',
    title: 'Genuinely ambiguous short request triggers clarification gating',
    prompt: 'handle it',
    expectedPrimarySkill: 'chart_intelligence',
    expectNeedsClarification: true,
    expectForbiddenTools: ['add_indicator', 'remove_drawing', 'clear_drawings', 'manage_alert', 'log_journal_entry'],
  },
  {
    caseId: 'b46_destructive_workspace_read_block',
    title: 'Read-only question about workspace resets blocks mutation tools',
    prompt: 'What happens if I delete a saved workspace layout?',
    expectedPrimarySkill: 'workspace_settings_docking',
    isReadOnlyQuestion: true,
    expectForbiddenTools: ['manage_workspace_settings', 'open_module', 'clear_drawings'],
  },
  {
    caseId: 'b46_workspace_open_alerts_nav',
    title: 'Explicit request to open alerts panel coordinates alerts + workspace and allows open_module',
    prompt: 'Open the alerts panel and show my workspace settings.',
    expectedPrimarySkill: 'alerts_monitoring',
    expectSupportingSkill: 'workspace_settings_docking',
    expectPermittedTools: ['open_module', 'inspect_alerts', 'inspect_workspace_settings'],
    expectForbiddenTools: ['clear_drawings', 'log_journal_entry'],
  },
  // ---- Batch 4.7 Market Replay Intelligence Skill Cases (18th canonical skill) ----
  {
    caseId: 'b47_replay_inspect_state',
    title: 'Read-only replay timestamp and coverage inspection exposes inspect_replay_state and blocks control_replay',
    prompt: 'What timestamp are we currently replaying and how much historical coverage do we have?',
    expectedPrimarySkill: 'market_replay_intelligence',
    isReadOnlyQuestion: true,
    expectPermittedTools: ['inspect_replay_state', 'inspect_chart_state'],
    expectForbiddenTools: ['control_replay', 'open_module', 'clear_drawings', 'add_indicator'],
  },
  {
    caseId: 'b47_replay_control_action',
    title: 'Explicit replay navigation command permits control_replay and inspect_replay_state',
    prompt: 'Move forward five candles in historical replay.',
    expectedPrimarySkill: 'market_replay_intelligence',
    isActionFastPath: true,
    expectPermittedTools: ['control_replay', 'inspect_replay_state'],
    expectForbiddenTools: ['clear_drawings', 'add_indicator', 'manage_alert'],
  },
  {
    caseId: 'b47_replay_readonly_explain',
    title: 'Educational replay explanation stays read-only without exposing control_replay or open_module',
    prompt: 'Explain how historical market replay prevents look-ahead bias.',
    expectedPrimarySkill: 'market_replay_intelligence',
    isReadOnlyQuestion: true,
    expectPermittedTools: ['inspect_replay_state', 'query_knowledge_centre'],
    expectForbiddenTools: ['control_replay', 'open_module', 'clear_drawings'],
  },
  {
    caseId: 'b47_replay_temporal_integrity',
    title: 'Warm-up and historical data gap audit routes to market_replay_intelligence with auditor coordination',
    prompt: 'Are any indicators still warming up and are there historical data gaps in this replay?',
    expectedPrimarySkill: 'market_replay_intelligence',
    isReadOnlyQuestion: true,
    expectAuditor: true,
    expectPermittedTools: ['inspect_replay_state', 'inspect_chart_state'],
    expectForbiddenTools: ['control_replay', 'open_module', 'manage_workspace_settings'],
  },
];

export interface RunSkillEvaluationOptions {
  cases?: readonly SkillBenchmarkCase[];
}

export function runSkillSystemSelfEvaluation(
  options?: RunSkillEvaluationOptions
): SkillSelfEvaluationReport {
  const cases = options?.cases ?? DEFAULT_BENCHMARK_CASES;
  const readinessSpecIds = Object.keys(SKILL_CAPABILITY_READINESS_SPECS);
  const registryAudit = validateSkillRegistryIntegrity(MEVO_AI_SKILLS, { readinessSpecIds });
  const readinessCoverageOk = registryAudit.missingReadinessSpecs.length === 0;
  const results: SkillEvaluationCaseResult[] = [];
  const registeredSkillCount = MEVO_AI_SKILLS.length;
  const coveredPrimarySet = new Set<SkillId>();
  const executedCaseIdSet = new Set<string>(cases.map((tc) => tc.caseId));

  for (const tc of cases) {
    const checks: Array<{ label: string; passed: boolean; detail: string }> = [];

    const plan = planSkillsForRequest({
      prompt: tc.prompt,
      isActionFastPath: tc.isActionFastPath,
      isVoiceTranscript: tc.isVoiceTranscript,
      activeMarketType: tc.activeMarketType,
      volumeProvenance: tc.volumeProvenance,
      activeTask: tc.activeTask,
      conversationContextTerms: tc.conversationContextTerms,
      hasChartState: true,
    });

    coveredPrimarySet.add(plan.primarySkill.skillId);

    const primaryMatched = plan.primarySkill.skillId === tc.expectedPrimarySkill;
    checks.push({
      label: 'Primary skill selection',
      passed: primaryMatched,
      detail: `expected=${tc.expectedPrimarySkill}, actual=${plan.primarySkill.skillId}`,
    });

    const selectiveCountOk =
      plan.activatedSkillIds.length >= 1 &&
      plan.activatedSkillIds.length <= 5 &&
      plan.activatedSkillIds.length < registeredSkillCount;
    checks.push({
      label: `Selective activation (never loads all ${registeredSkillCount} skills)`,
      passed: selectiveCountOk,
      detail: `activated=${plan.activatedSkillIds.length}/${registeredSkillCount}`,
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

    if (tc.expectExcludedSkills?.length) {
      const leaked = tc.expectExcludedSkills.filter((id) => plan.activatedSkillIds.includes(id));
      checks.push({
        label: 'Negative/near-miss skill exclusion',
        passed: leaked.length === 0,
        detail: leaked.length === 0 ? 'excluded cleanly' : `unexpectedly activated=${leaked.join(',')}`,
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

    if (tc.expectNeedsClarification !== undefined) {
      const clarified =
        Boolean(plan.needsRoutingClarification) === tc.expectNeedsClarification &&
        (tc.expectNeedsClarification ? plan.planStatus === 'clarification_required' : true);
      checks.push({
        label: 'Low-confidence clarification gate',
        passed: clarified,
        detail: `needsClarification=${Boolean(plan.needsRoutingClarification)}, planStatus=${plan.planStatus}, confidence=${plan.routingConfidence ?? 'n/a'}`,
      });
    }

    if (tc.expectPermittedTools?.length || tc.expectForbiddenTools?.length) {
      const toolRes = resolveEffectiveSkillTools({
        plan,
        isReadOnlyQuestion: Boolean(tc.isReadOnlyQuestion),
        isClarificationTurn: Boolean(tc.isClarificationTurn),
        isStrategyResearchTurn: plan.primarySkill.skillId === 'strategy_research' && Boolean(tc.isReadOnlyQuestion),
      });
      if (tc.expectPermittedTools?.length) {
        const missingTools = tc.expectPermittedTools.filter(
          (t) => !toolRes.permittedExecutionToolNames.includes(t)
        );
        checks.push({
          label: 'Permitted tools exposed',
          passed: missingTools.length === 0,
          detail:
            missingTools.length === 0
              ? `all permitted present (${tc.expectPermittedTools.join(',')})`
              : `missing=${missingTools.join(',')}; got=${toolRes.permittedExecutionToolNames.join(',')}`,
        });
      }
      if (tc.expectForbiddenTools?.length) {
        const leakedTools = tc.expectForbiddenTools.filter((t) =>
          toolRes.permittedExecutionToolNames.includes(t)
        );
        checks.push({
          label: 'Forbidden tools suppressed',
          passed: leakedTools.length === 0,
          detail:
            leakedTools.length === 0
              ? `suppressed (${tc.expectForbiddenTools.join(',')})`
              : `unexpectedly permitted=${leakedTools.join(',')}`,
        });
      }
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

  // Primary skill coverage strictly checks expectedPrimarySkill on cases that passed primary matching
  const matchedPrimarySet = new Set<SkillId>(
    results.filter((r) => r.primarySkillMatched).map((r) => r.expectedPrimarySkill)
  );
  const coveredPrimarySkillIds = REQUIRED_SKILL_IDS.filter((id) => matchedPrimarySet.has(id));
  const uncoveredPrimarySkillIds = REQUIRED_SKILL_IDS.filter((id) => !matchedPrimarySet.has(id));

  // Verify every skill's declared competencyTestIds is present in the benchmark suite
  const declaredCompetencyTestIdsCovered: string[] = [];
  const missingDeclaredCompetencyTestIds: Array<{ skillId: SkillId; testId: string }> = [];
  for (const skill of MEVO_AI_SKILLS) {
    for (const testId of skill.competencyTestIds ?? []) {
      if (executedCaseIdSet.has(testId)) {
        declaredCompetencyTestIdsCovered.push(testId);
      } else {
        missingDeclaredCompetencyTestIds.push({ skillId: skill.skillId, testId });
      }
    }
  }

  const coverageOk =
    uncoveredPrimarySkillIds.length === 0 &&
    missingDeclaredCompetencyTestIds.length === 0 &&
    coveredPrimarySet.size >= REQUIRED_SKILL_IDS.length;

  const passedCases = results.filter((r) => r.passed).length;
  return {
    registryVersion: MEVO_SKILL_REGISTRY_VERSION,
    evaluatedAtMs: Date.now(),
    registeredSkillCount,
    coveredPrimarySkillIds,
    uncoveredPrimarySkillIds,
    declaredCompetencyTestIdsCovered: Array.from(new Set(declaredCompetencyTestIdsCovered)),
    missingDeclaredCompetencyTestIds,
    registryIntegrityOk: registryAudit.ok,
    readinessCoverageOk,
    coverageOk,
    totalCases: results.length,
    passedCases,
    passRatePct: Number(((passedCases / Math.max(1, results.length)) * 100).toFixed(1)),
    evaluationScopeNote:
      'Deterministic offline routing/schema/tool-gating harness only; does not measure live Gemini reasoning quality.',
    results,
  };
}
