/**
 * MEVO CHARTS AI — Transparent Skill Capability Readiness Model (Batch 4.3)
 *
 * Separates five distinct dimensions honestly WITHOUT fake percentages or maturity scores:
 *   1. Availability (configured in registry)
 *   2. Activation (selected by Skill Router for the current turn)
 *   3. Execution State (did an actual deterministic engine/tool run?)
 *   4. Evidence Support Level (qualitative rubric tier)
 *   5. Validation Status (verified / partial / challenged / insufficient_data / unavailable / not_executed)
 */

import { MEVO_AI_SKILLS } from './registry.ts';
import type {
  CapabilityReadinessSnapshot,
  LiveSkillReadinessEntry,
  SkillCapabilityReadinessSpec,
  SkillExecutionPlan,
  SkillId,
  StructuredEvidenceSynthesis,
} from './types.ts';

export const SKILL_CAPABILITY_READINESS_SPECS: Readonly<Record<SkillId, SkillCapabilityReadinessSpec>> = {
  chart_intelligence: {
    skillId: 'chart_intelligence',
    availability: 'configured',
    executionBackingKind: 'deterministic_engine',
    realModules: ['src/engine/quant/agents.ts', 'src/engine/data/integrity.ts'],
    realTools: ['inspect_chart_state', 'query_knowledge_centre', 'set_chart'],
    activationCriteria: 'Chart overview, symbol/TF switch, data completeness, or required context dependency',
    evidenceSupportCeiling: 'Strongly supported',
    validationBasis: 'Live OHLCV bar count, gap audit, and trailing candle closure check',
    knownGaps: ['OHLCV bars do not capture intrabar tick ordering or off-book liquidity'],
  },
  technical_indicator_engineering: {
    skillId: 'technical_indicator_engineering',
    availability: 'configured',
    executionBackingKind: 'deterministic_engine',
    realModules: ['src/engine/indicators.ts', 'src/engine/quant/agents.ts'],
    realTools: ['add_indicator', 'modify_indicator', 'toggle_indicator', 'remove_indicator', 'inspect_chart_state'],
    activationCriteria: 'Built-in indicator questions, formula comparisons, regime behavior, or indicator actions',
    evidenceSupportCeiling: 'Strongly supported',
    validationBasis: 'Verified against IND_CATALOG and exact source math implementations',
    knownGaps: ['Lags price during fast reversals; suffers whipsaws in sideways compression'],
  },
  market_structure_price_action: {
    skillId: 'market_structure_price_action',
    availability: 'configured',
    executionBackingKind: 'deterministic_engine',
    realModules: ['src/engine/quant/structure.ts', 'src/engine/quant/agents.ts'],
    realTools: ['inspect_market_structure', 'detect_candle_patterns', 'detect_chart_patterns', 'inspect_market_regime'],
    activationCriteria: 'Swings, BOS/CHoCH/MSS, FVG/OB, liquidity sweeps, breakouts, or candle/chart patterns',
    evidenceSupportCeiling: 'Partially supported',
    validationBasis: 'Causal right-side pivot confirmation with explicit school convention presets',
    knownGaps: ['Discretionary schools (SMC/ICT/Wyckoff) differ in labeling; OHLC hides intrabar sweep sequence'],
  },
  volume_order_flow: {
    skillId: 'volume_order_flow',
    availability: 'configured',
    executionBackingKind: 'feed_dependent',
    realModules: ['src/engine/quant/agents.ts', 'src/engine/orderflow/'],
    realTools: ['inspect_chart_state', 'set_overlay', 'query_knowledge_centre'],
    activationCriteria: 'VWAP/AVWAP, Volume Profile, TPO, CVD, delta, footprint, DOM, or volume provenance',
    evidenceSupportCeiling: 'Strongly supported',
    validationBasis: 'Provenance gate blocks CVD/Footprint/DOM when verified taker or L2 WS schema is absent',
    knownGaps: ['L2 depth and verified taker delta unavailable on FX, delayed equities, and synthetic demos'],
  },
  multi_timeframe_sessions: {
    skillId: 'multi_timeframe_sessions',
    availability: 'configured',
    executionBackingKind: 'deterministic_engine',
    realModules: ['src/engine/quant/agents.ts', 'src/engine/data/integrity.ts'],
    realTools: ['inspect_chart_state', 'inspect_market_structure', 'set_chart', 'set_overlay'],
    activationCriteria: 'HTF/LTF alignment, DST sessions, resampling, or cross-timeframe structure comparisons',
    evidenceSupportCeiling: 'Partially supported',
    validationBasis: 'Shares chart_intelligence_engine report; enforces closed-bar anti-lookahead discipline',
    knownGaps: ['Dedicated multi-timeframe live bar-sync engine is scoped to active loaded TF plus context metadata'],
  },
  quantitative_mathematics: {
    skillId: 'quantitative_mathematics',
    availability: 'configured',
    executionBackingKind: 'deterministic_engine',
    realModules: ['src/engine/quant/mathAndMl.ts', 'src/engine/quant/agents.ts'],
    realTools: ['inspect_market_regime', 'search_historical_analogues', 'evaluate_signal_history', 'query_historical_datasets'],
    activationCriteria: 'Statistical reliability, t-stat/p-value, moments, volatility, regimes, or historical analogues',
    evidenceSupportCeiling: 'Strongly supported',
    validationBasis: 'Deterministic Student-t, OLS, EWMA/Parkinson, and Brier calculations with non-conclusive alpha checks',
    knownGaps: ['Kernel pattern smoothers are retrospective; overlapping forward horizons induce autocorrelation'],
  },
  indicator_mevo_script_creation: {
    skillId: 'indicator_mevo_script_creation',
    availability: 'configured',
    executionBackingKind: 'compiler_backed',
    realModules: ['src/engine/ai/skills/mevoScriptWorkflow.ts', 'src/engine/script/'],
    realTools: ['inspect_chart_state', 'query_knowledge_centre', 'ask_clarification'],
    activationCriteria: 'Authoring, modifying, repairing, or auditing custom MEVO Script v1.0 indicators',
    evidenceSupportCeiling: 'Strongly supported',
    validationBasis: 'Verified inline by deterministic compiler and causal repainting audit',
    knownGaps: ['Supports indicator plots/inputs only; strategy order execution belongs in Quant Lab'],
  },
  strategy_research: {
    skillId: 'strategy_research',
    availability: 'configured',
    executionBackingKind: 'simulation_backed',
    realModules: ['src/engine/quant/backtest.ts', 'src/engine/quant/agents.ts'],
    realTools: ['build_strategy_research', 'evaluate_signal_history', 'inspect_market_regime', 'query_historical_datasets'],
    activationCriteria: 'Strategy authoring, historical setup testing, baseline comparison, backtesting, or walk-forward OOS',
    evidenceSupportCeiling: 'Partially supported',
    validationBasis: 'Offline next-bar-open simulator with explicit friction and chronological TimeSeriesSplit folds',
    knownGaps: ['OHLC bar simulation excludes tick-level queue priority; strictly offline educational research'],
  },
  multi_asset_market_intelligence: {
    skillId: 'multi_asset_market_intelligence',
    availability: 'configured',
    executionBackingKind: 'feed_dependent',
    realModules: ['src/engine/data/', 'src/engine/quant/agents.ts'],
    realTools: ['inspect_chart_state', 'query_historical_datasets', 'query_knowledge_centre', 'set_chart'],
    activationCriteria: 'Forex, equities, ETFs, indices, commodities, delayed/EOD cadence, or corporate adjustments',
    evidenceSupportCeiling: 'Partially supported',
    validationBasis: 'Shares chart_intelligence_engine report; enforces Live vs Delayed vs EOD vs Demo disclosure',
    knownGaps: ['Free-tier external feeds have quota caps and may fall back to delayed/EOD or Demo/Sample previews'],
  },
  chart_visualization_rendering: {
    skillId: 'chart_visualization_rendering',
    availability: 'configured',
    executionBackingKind: 'tool_backed',
    realModules: ['src/engine/drawings/catalog.ts', 'src/engine/ai/actionExecutor.ts'],
    realTools: ['add_drawing', 'remove_drawing', 'clear_drawings', 'set_overlay', 'set_chart'],
    activationCriteria: 'Drawing primitives, swing-anchored lines/zones, overlays, scales, or explain-then-mark tasks',
    evidenceSupportCeiling: 'Strongly supported',
    validationBasis: 'Tool execution ledger confirms post-mutation drawing/overlay state before claiming completion',
    knownGaps: ['Linear trendlines shift visually when switching to logarithmic scale unless log-projected'],
  },
  validation_quality_auditor: {
    skillId: 'validation_quality_auditor',
    availability: 'configured',
    executionBackingKind: 'guidance_and_audit',
    realModules: ['src/engine/ai/skills/collaboration.ts', 'src/engine/quant/agents.ts'],
    realTools: ['inspect_chart_state', 'query_knowledge_centre'],
    activationCriteria: 'Data provenance risk, analytical/research turns, repaint warnings, ambiguity, or explicit audits',
    evidenceSupportCeiling: 'Strongly supported',
    validationBasis: 'Cross-checks sample size, gaps, forming bars, provenance, repainting, OOS decay, and alpha tests',
    knownGaps: ['Enforces methodological rigor on supplied data only; cannot guarantee future market performance'],
  },
};

export function getSkillCapabilityReadinessSpec(skillId: SkillId): SkillCapabilityReadinessSpec {
  return SKILL_CAPABILITY_READINESS_SPECS[skillId];
}

/**
 * Builds a live capability readiness snapshot for all 11 skills separating availability,
 * activation, actual execution state, evidence support level, and validation status.
 * Intentionally emits NO fabricated percentage scores or maturity ratings.
 */
export function buildCapabilityReadinessSnapshot(
  plan: SkillExecutionPlan,
  synthesis?: StructuredEvidenceSynthesis | null
): CapabilityReadinessSnapshot {
  const activatedSet = new Set<SkillId>(plan.activatedSkillIds);
  const packetMap = new Map(
    (synthesis?.specialistPackets ?? []).map((p) => [p.skillId, p])
  );

  const entries: LiveSkillReadinessEntry[] = MEVO_AI_SKILLS.map((skill) => {
    const spec = SKILL_CAPABILITY_READINESS_SPECS[skill.skillId];
    const packet = packetMap.get(skill.skillId);
    const activated = activatedSet.has(skill.skillId);

    return {
      skillId: skill.skillId,
      skillName: skill.name,
      available: spec.availability === 'configured',
      activated,
      executionState: activated
        ? (packet?.executionState ?? 'configured_not_executed')
        : 'configured_not_executed',
      executionBackingKind: spec.executionBackingKind,
      evidenceSupportLevel: activated
        ? (synthesis?.evidenceSupportLevel ?? 'Interpretative')
        : spec.evidenceSupportCeiling,
      validationStatus: activated
        ? (packet?.validationStatus ?? 'not_executed')
        : 'not_executed',
      isSharedEvidence: Boolean(packet?.isSharedEvidence),
      originatingSpecialistId: packet?.originatingSpecialistId,
      knownGaps: packet?.missingInformation?.length
        ? [...new Set([...spec.knownGaps, ...packet.missingInformation])]
        : [...spec.knownGaps],
    };
  });

  const executedCount = entries.filter(
    (e) => e.activated && e.executionState !== 'configured_not_executed' && e.executionState !== 'awaiting_input'
  ).length;
  const activatedCount = entries.filter((e) => e.activated).length;

  return {
    planId: plan.planId,
    primarySkillId: plan.primarySkill.skillId,
    entries,
    summaryNote: `${entries.length} skills configured; ${activatedCount} activated for this request; ${executedCount} backed by deterministic/tool execution evidence. Qualitative status only (no arbitrary readiness percentages).`,
  };
}
