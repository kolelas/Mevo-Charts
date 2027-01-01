/**
 * MEVO CHARTS AI — Transparent Skill Capability Readiness Model (Batch 4.3 + 4.3.1)
 *
 * Separates five distinct dimensions honestly WITHOUT fake percentages or maturity scores:
 *   1. Availability (configured in registry)
 *   2. Activation (selected by Skill Router for the current turn)
 *   3. Execution State (did an actual deterministic engine/tool run? Strictly distinguishes executed vs failed/challenged/unavailable/insufficient_data)
 *   4. Per-Skill Evidence Support Level (computed per skill from that skill's own engine/tool/RAG/challenge state, never flatly inherited)
 *   5. Validation Status (verified / partial / challenged / insufficient_data / unavailable / not_executed)
 */

import type { EvidenceSupportLevel, KnowledgeRagPacket } from '../../knowledge/types.ts';
import type {
  AiCapabilityReadinessSnapshot,
  AiSkillReadinessEntry,
  AiSkillPlanSummary,
} from '../../../types/mevo.ts';
import { MEVO_AI_SKILLS } from './registry.ts';
import type {
  AuditorChallengeFlag,
  CapabilityReadinessSnapshot,
  CapabilityReadinessSummaryCounts,
  CompactSkillPlanSummary,
  LiveSkillReadinessEntry,
  RuntimeSkillToolObservation,
  SkillCapabilityReadinessSpec,
  SkillEvidenceSupportLevel,
  SkillExecutionPlan,
  SkillId,
  SpecialistCollaborationPacket,
  SpecialistExecutionState,
  SpecialistValidationStatus,
  StructuredEvidenceSynthesis,
} from './types.ts';

export type { RuntimeSkillToolObservation };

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
    realTools: ['inspect_chart_state', 'inspect_orderflow_state', 'set_overlay', 'query_knowledge_centre'],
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
    realTools: ['add_drawing', 'modify_drawing', 'remove_drawing', 'clear_drawings', 'set_overlay', 'set_chart'],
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
  alerts_monitoring: {
    skillId: 'alerts_monitoring',
    availability: 'configured',
    executionBackingKind: 'tool_backed',
    realModules: ['src/engine/alerts/catalog.ts', 'src/engine/alerts/manager.ts', 'src/engine/alerts/validator.ts'],
    realTools: ['inspect_alerts', 'create_alert', 'manage_alert'],
    activationCriteria: 'Alert inspection, condition lookup, creation proposals, pause/resume/modify/delete, or trigger history',
    evidenceSupportCeiling: 'Strongly supported',
    validationBasis: 'Reads live AlertEngineManager snapshot and validates mutations against 53-condition ALERT_CONDITION_CATALOG',
    knownGaps: ['Alerts evaluate locally in the browser; email/Telegram/webhook channels require external backend setup'],
  },
  market_scanner_discovery: {
    skillId: 'market_scanner_discovery',
    availability: 'configured',
    executionBackingKind: 'feed_dependent',
    realModules: ['src/engine/scanner/scannerEngine.ts', 'src/engine/scanner/templates.ts', 'server/marketData/catalog.ts'],
    realTools: ['inspect_scanner_state', 'run_market_scanner', 'discover_instruments', 'query_historical_datasets'],
    activationCriteria: 'Market scanning, watchlists, ranking profiles, screener templates, or instrument/provider discovery',
    evidenceSupportCeiling: 'Partially supported',
    validationBasis: 'Bounded deterministic scan engine plus live multi-asset catalog metadata and freshness disclosure',
    knownGaps: ['Free-tier equities/ETFs/indices/commodities have licensing and quota limits; scans are capped at 40 symbols'],
  },
  journal_research_attribution: {
    skillId: 'journal_research_attribution',
    availability: 'configured',
    executionBackingKind: 'tool_backed',
    realModules: ['src/engine/journal/storage.ts', 'src/engine/journal/calculations.ts', 'src/engine/intelligence/researchPackages.ts'],
    realTools: ['query_journal', 'log_journal_entry', 'inspect_intelligence_hub'],
    activationCriteria: 'Trading journal queries, R-multiple/expectancy attribution, confirmed logging, or saved research packages',
    evidenceSupportCeiling: 'Strongly supported',
    validationBasis: 'Computed deterministically from persisted browser localStorage journal and research-package records',
    knownGaps: ['Local browser storage only; cross-device sync is not enabled for Journal/Intelligence Hub records'],
  },
  macro_calendar_fundamentals: {
    skillId: 'macro_calendar_fundamentals',
    availability: 'configured',
    executionBackingKind: 'feed_dependent',
    realModules: ['src/engine/calendar/manager.ts', 'src/engine/fundamentals/providers.ts', 'src/engine/fundamentals/calculator.ts'],
    realTools: ['query_calendar_funding', 'query_fundamentals'],
    activationCriteria: 'Economic calendar, event surprise/health, Binance USD-M funding rates, or fundamental/macro snapshots',
    evidenceSupportCeiling: 'Partially supported',
    validationBasis: 'Reports live feed health honestly and labels 2024-12-20 fundamental snapshots as baseline_snapshot',
    knownGaps: ['Static 2024-12-20 baseline snapshots are not live fundamentals; only Binance USD-M perpetual funding is live'],
  },
  workspace_settings_docking: {
    skillId: 'workspace_settings_docking',
    availability: 'configured',
    executionBackingKind: 'tool_backed',
    realModules: ['src/engine/storage.ts', 'src/engine/templates.ts', 'src/engine/docking/dockingManager.ts'],
    realTools: ['inspect_workspace_settings', 'manage_workspace_settings', 'open_module'],
    activationCriteria: 'Workspaces, chart templates, preferences, layouts, or module docking state inspection/management',
    evidenceSupportCeiling: 'Strongly supported',
    validationBasis: 'Reads and validates through existing workspace, settings, template, and docking repositories',
    knownGaps: ['Mutations require explicit user confirmation and persist in browser localStorage'],
  },
  mevo_software_engineering: {
    skillId: 'mevo_software_engineering',
    availability: 'configured',
    executionBackingKind: 'guidance_and_audit',
    realModules: ['src/engine/knowledge/domains/terminalArchitecture.ts', 'src/engine/ai/skills/mevoScriptWorkflow.ts'],
    realTools: ['query_knowledge_centre', 'inspect_chart_state'],
    activationCriteria: 'MEVO architecture, TS 7/React 19/Node 22/Biome/node:test/Canvas 2D questions, error diagnosis, or MEVO Script v1.0 coding',
    evidenceSupportCeiling: 'Partially supported',
    validationBasis: 'Grounded in Domain J verified repository specifications and compiler rules; no shell execution',
    knownGaps: ['No unrestricted filesystem, shell, package-install, or repository modification tools are exposed to AI'],
  },
  market_replay_intelligence: {
    skillId: 'market_replay_intelligence',
    availability: 'configured',
    executionBackingKind: 'tool_backed',
    realModules: ['src/engine/replay/engine.ts', 'src/engine/replay/types.ts'],
    realTools: ['inspect_replay_state', 'control_replay', 'inspect_chart_state', 'open_module', 'query_knowledge_centre'],
    activationCriteria: 'Historical replay state inspection, coverage/gap/warm-up audits, past-only replay explanations, or validated playback navigation commands',
    evidenceSupportCeiling: 'Strongly supported',
    validationBasis: 'Backed deterministically by existing replay engine slicing, gap detection, warm-up, provenance fingerprinting, past-only event markers, and validated runtime replay callbacks',
    knownGaps: [
      'Coverage is bounded to loaded chart bars; no live brokerage orders or future-bar synthesis',
      'Saved replay sessions persist in local browser storage and are not mutated by inspect_replay_state',
    ],
  },
};

export function getSkillCapabilityReadinessSpec(skillId: SkillId): SkillCapabilityReadinessSpec {
  return SKILL_CAPABILITY_READINESS_SPECS[skillId];
}

/**
 * Execution states that represent successful/partial deterministic or runtime tool execution.
 * Explicitly EXCLUDES challenged, failed, unavailable, insufficient_data, awaiting_input,
 * executing, and configured_not_executed.
 */
export const EXECUTED_SUCCESS_STATES: ReadonlySet<SpecialistExecutionState> = new Set<SpecialistExecutionState>([
  'completed',
  'partially_completed',
  'partial',
  'validated_deterministic',
]);

/**
 * Execution states where execution was attempted or evaluated (including blocked/challenged/failed outcomes).
 */
export const EXECUTION_ATTEMPT_STATES: ReadonlySet<SpecialistExecutionState> = new Set<SpecialistExecutionState>([
  'completed',
  'partially_completed',
  'partial',
  'validated_deterministic',
  'challenged',
  'failed',
  'unavailable',
  'insufficient_data',
]);

export function isExecutedSkillState(state?: SpecialistExecutionState | string | null): boolean {
  if (!state) return false;
  return EXECUTED_SUCCESS_STATES.has(state as SpecialistExecutionState);
}

export function isExecutionAttemptSkillState(state?: SpecialistExecutionState | string | null): boolean {
  if (!state) return false;
  return EXECUTION_ATTEMPT_STATES.has(state as SpecialistExecutionState);
}

const EXECUTION_STATE_DISPLAY_LABELS: Readonly<Record<string, string>> = {
  configured_not_executed: 'Ready — Not Executed',
  awaiting_input: 'Awaiting Your Input',
  executing: 'Running',
  completed: 'Executed via Tool',
  partially_completed: 'Partially Executed',
  partial: 'Partially Executed',
  validated_deterministic: 'Verified Engine Run',
  challenged: 'Executed with Audit Caution',
  insufficient_data: 'Insufficient Market Data',
  unavailable: 'Unavailable on Current Feed',
  failed: 'Execution Failed',
};

const VALIDATION_STATUS_DISPLAY_LABELS: Readonly<Record<string, string>> = {
  verified: 'Verified',
  partial: 'Partially Verified',
  challenged: 'Audit Caution',
  insufficient_data: 'Insufficient Data',
  unavailable: 'Feed / Provenance Unavailable',
  not_executed: 'Not Yet Validated',
};

export function formatExecutionStateLabel(state?: string | null): string {
  if (!state) return 'Not Executed';
  return EXECUTION_STATE_DISPLAY_LABELS[state] ?? 'Status Unavailable';
}

export function formatValidationStatusLabel(status?: string | null): string {
  if (!status) return 'Not Yet Validated';
  return VALIDATION_STATUS_DISPLAY_LABELS[status] ?? 'Pending Validation';
}

export function summarizeReadinessEntries(
  entries: ReadonlyArray<Pick<LiveSkillReadinessEntry | AiSkillReadinessEntry, 'activated' | 'executionState'>>
): CapabilityReadinessSummaryCounts {
  const activated = entries.filter((e) => e.activated);
  const executedCount = activated.filter((e) => isExecutedSkillState(e.executionState)).length;
  const executionAttemptCount = activated.filter((e) => isExecutionAttemptSkillState(e.executionState)).length;

  return {
    configuredCount: entries.length,
    activatedCount: activated.length,
    executionAttemptCount,
    executedCount,
    completedCount: activated.filter((e) => e.executionState === 'completed').length,
    validatedDeterministicCount: activated.filter((e) => e.executionState === 'validated_deterministic').length,
    partiallyCompletedCount: activated.filter(
      (e) => e.executionState === 'partially_completed' || e.executionState === 'partial'
    ).length,
    challengedCount: activated.filter((e) => e.executionState === 'challenged').length,
    failedCount: activated.filter((e) => e.executionState === 'failed').length,
    unavailableCount: activated.filter((e) => e.executionState === 'unavailable').length,
    insufficientDataCount: activated.filter((e) => e.executionState === 'insufficient_data').length,
    awaitingInputCount: activated.filter((e) => e.executionState === 'awaiting_input').length,
    notExecutedCount: activated.filter((e) => e.executionState === 'configured_not_executed').length,
    inactiveCount: entries.length - activated.length,
  };
}

const EVIDENCE_RANK: Readonly<Record<EvidenceSupportLevel, number>> = {
  'Unsupported or unavailable': 0,
  Interpretative: 1,
  'Partially supported': 2,
  'Strongly supported': 3,
};

function capEvidenceSupportLevel(
  candidate: EvidenceSupportLevel,
  ceiling: EvidenceSupportLevel
): EvidenceSupportLevel {
  return EVIDENCE_RANK[candidate] <= EVIDENCE_RANK[ceiling] ? candidate : ceiling;
}

interface SkillToolAggregates {
  attempted: number;
  succeeded: number;
  failed: number;
  unavailable: number;
  executing: number;
  awaitingApproval: number;
  awaitingClarification: number;
  cancelled: number;
}

function createEmptyToolAggregates(): SkillToolAggregates {
  return {
    attempted: 0,
    succeeded: 0,
    failed: 0,
    unavailable: 0,
    executing: 0,
    awaitingApproval: 0,
    awaitingClarification: 0,
    cancelled: 0,
  };
}

function aggregateToolObservationsBySkill(
  observations: ReadonlyArray<RuntimeSkillToolObservation>,
  activatedSet: ReadonlySet<SkillId>,
  primarySkillId: SkillId
): Map<SkillId, SkillToolAggregates> {
  const result = new Map<SkillId, SkillToolAggregates>();
  for (const skillId of activatedSet) {
    result.set(skillId, createEmptyToolAggregates());
  }

  for (const obs of observations) {
    const matchedSkills: SkillId[] = [];

    if (obs.toolName === 'ask_clarification' || obs.kind === 'clarification') {
      if (activatedSet.has(primarySkillId)) {
        matchedSkills.push(primarySkillId);
      }
    } else {
      for (const skillId of activatedSet) {
        const spec = SKILL_CAPABILITY_READINESS_SPECS[skillId];
        if (spec?.realTools.includes(obs.toolName)) {
          matchedSkills.push(skillId);
        }
      }
      // Fallback: if no activated skill lists the tool, attribute action/research tools to primarySkillId
      if (matchedSkills.length === 0 && activatedSet.has(primarySkillId) && obs.kind === 'action') {
        matchedSkills.push(primarySkillId);
      }
    }

    for (const skillId of matchedSkills) {
      const agg = result.get(skillId);
      if (!agg) continue;
      agg.attempted += 1;
      if (obs.status === 'executing') {
        agg.executing += 1;
      } else if (obs.status === 'awaiting_approval') {
        agg.awaitingApproval += 1;
      } else if (obs.status === 'awaiting_clarification') {
        agg.awaitingClarification += 1;
      } else if (obs.status === 'cancelled') {
        agg.cancelled += 1;
      } else if (obs.status === 'unavailable') {
        agg.unavailable += 1;
      } else if (obs.status === 'failed' || obs.status === 'rejected' || obs.ok === false) {
        agg.failed += 1;
      } else if (obs.status === 'applied' || obs.status === 'partially_applied' || obs.status === 'inspected' || obs.ok === true) {
        agg.succeeded += 1;
      }
    }
  }

  return result;
}

function computePerSkillEvidence(params: {
  skillId: SkillId;
  activated: boolean;
  spec: SkillCapabilityReadinessSpec;
  packet?: SpecialistCollaborationPacket;
  executionState: SpecialistExecutionState;
  validationStatus: SpecialistValidationStatus;
  ragPacket?: KnowledgeRagPacket | null;
  auditorChallenges: ReadonlyArray<AuditorChallengeFlag>;
  toolAgg: SkillToolAggregates;
}): { level: SkillEvidenceSupportLevel; basis: string } {
  const {
    skillId,
    activated,
    spec,
    packet,
    executionState,
    validationStatus,
    ragPacket,
    auditorChallenges,
    toolAgg,
  } = params;

  // Problem A: Inactive skills are never assessed and never inherit evidence or ceilings.
  if (!activated) {
    return {
      level: 'Not assessed',
      basis: 'Inactive for this request; capability readiness was not evaluated.',
    };
  }

  const skillDef = MEVO_AI_SKILLS.find((s) => s.skillId === skillId);
  const skillDomains = skillDef?.knowledgeDomains ?? [];
  const skillDomainHits = ragPacket
    ? ragPacket.hits.filter((h) => skillDomains.includes(h.entry.domain))
    : [];
  const skillChallenges = auditorChallenges.filter((c) => c.affectedSkillIds.includes(skillId));
  const blockers = skillChallenges.filter((c) => c.severity === 'blocker');
  const warnings = skillChallenges.filter((c) => c.severity === 'warning');

  if (
    executionState === 'unavailable' ||
    validationStatus === 'unavailable' ||
    blockers.length > 0
  ) {
    const reason =
      blockers[0]?.userFacingLabel ||
      blockers[0]?.summary ||
      packet?.missingInformation[0] ||
      'Required feed provenance or market data is unavailable.';
    return {
      level: 'Unsupported or unavailable',
      basis: `${spec.skillId}: ${reason}`,
    };
  }

  if (executionState === 'insufficient_data' || validationStatus === 'insufficient_data') {
    const reason =
      packet?.missingInformation[0] ||
      warnings[0]?.summary ||
      'Loaded bar or trade sample size is too small for reliable conclusions.';
    return {
      level: 'Interpretative',
      basis: `${reason} Evidence support is limited below quantitative thresholds.`,
    };
  }

  if (executionState === 'failed') {
    return {
      level: 'Not assessed',
      basis: `Runtime tool execution failed (${toolAgg.failed} failed) before verified evidence could be collected.`,
    };
  }

  if (
    executionState === 'configured_not_executed' ||
    executionState === 'awaiting_input' ||
    executionState === 'executing'
  ) {
    if (executionState === 'awaiting_input') {
      return {
        level: 'Not assessed',
        basis: 'Awaiting user clarification or explicit action approval before execution.',
      };
    }
    if (skillDomainHits.length > 0 && !packet?.missingInformation.length) {
      const candidate = capEvidenceSupportLevel('Interpretative', spec.evidenceSupportCeiling);
      return {
        level: candidate,
        basis: `Knowledge guidance retrieved (${skillDomainHits.length} matching doc(s)), without runtime execution evidence yet.`,
      };
    }
    return {
      level: 'Not assessed',
      basis: 'Activated for this request, but no deterministic engine or tool execution evidence exists yet.',
    };
  }

  // Executed states: validated_deterministic, completed, partially_completed, partial, challenged
  const hasDirectEngineReport = Boolean(packet?.originatingSpecialistId) && !packet?.isSharedEvidence;
  const hasSharedEngineReport = Boolean(packet?.originatingSpecialistId) && Boolean(packet?.isSharedEvidence);
  const hasToolEvidence = toolAgg.succeeded > 0;
  const hasMissingInfo = (packet?.missingInformation.length ?? 0) > 0;

  let candidate: EvidenceSupportLevel;
  if (
    executionState === 'challenged' ||
    executionState === 'partially_completed' ||
    executionState === 'partial' ||
    validationStatus === 'challenged' ||
    validationStatus === 'partial' ||
    warnings.length > 0 ||
    toolAgg.failed > 0 ||
    hasMissingInfo ||
    hasSharedEngineReport
  ) {
    if (warnings.length >= 2 || (toolAgg.failed > 0 && toolAgg.failed >= toolAgg.succeeded)) {
      candidate = 'Interpretative';
    } else {
      candidate = 'Partially supported';
    }
  } else if (hasDirectEngineReport || hasToolEvidence) {
    candidate = 'Strongly supported';
  } else {
    return {
      level: 'Not assessed',
      basis: 'No verified engine or tool execution evidence was attached for this skill.',
    };
  }

  const capped = capEvidenceSupportLevel(candidate, spec.evidenceSupportCeiling);
  const parts: string[] = [];
  if (hasDirectEngineReport) parts.push(`direct ${packet?.originatingSpecialistId} report`);
  if (hasSharedEngineReport) parts.push(`shared ${packet?.originatingSpecialistId} report`);
  if (hasToolEvidence) parts.push(`${toolAgg.succeeded} succeeded tool call(s)`);
  if (skillDomainHits.length > 0) parts.push(`${skillDomainHits.length} Knowledge hit(s)`);
  if (warnings.length > 0) parts.push(`${warnings.length} audit caution(s)`);
  if (capped !== candidate) parts.push(`capped at skill ceiling (${spec.evidenceSupportCeiling})`);

  return {
    level: capped,
    basis: `Backed by ${parts.join(', ')}.`,
  };
}

export interface BuildCapabilityReadinessOptions {
  ragPacket?: KnowledgeRagPacket | null;
  toolObservations?: ReadonlyArray<RuntimeSkillToolObservation>;
  requestId?: string;
}

/**
 * Builds a live capability readiness snapshot for all 17 skills separating availability,
 * activation, actual execution state, per-skill evidence support level, and validation status.
 * Intentionally emits NO fabricated percentage scores or maturity ratings.
 */
export function buildCapabilityReadinessSnapshot(
  plan: SkillExecutionPlan,
  synthesis?: StructuredEvidenceSynthesis | null,
  options?: BuildCapabilityReadinessOptions
): CapabilityReadinessSnapshot {
  const activatedSet = new Set<SkillId>(plan.activatedSkillIds);
  const packetMap = new Map(
    (synthesis?.specialistPackets ?? []).map((p) => [p.skillId, p])
  );
  const auditorChallenges = synthesis?.auditorChallenges ?? [];
  const observations = options?.toolObservations ?? [];
  const toolAggBySkill = aggregateToolObservationsBySkill(
    observations,
    activatedSet,
    plan.primarySkill.skillId
  );
  const clarificationRequired = Boolean(
    plan.needsRoutingClarification || plan.planStatus === 'clarification_required'
  );

  const entries: LiveSkillReadinessEntry[] = MEVO_AI_SKILLS.map((skill) => {
    const spec = SKILL_CAPABILITY_READINESS_SPECS[skill.skillId];
    const packet = packetMap.get(skill.skillId);
    const activated = activatedSet.has(skill.skillId);
    const agg = toolAggBySkill.get(skill.skillId) ?? createEmptyToolAggregates();

    let executionState: SpecialistExecutionState = 'configured_not_executed';
    let validationStatus: SpecialistValidationStatus = 'not_executed';

    if (activated) {
      executionState = packet?.executionState ?? 'configured_not_executed';
      validationStatus = packet?.validationStatus ?? 'not_executed';

      const skillBlockers = auditorChallenges.filter(
        (c) => c.severity === 'blocker' && c.affectedSkillIds.includes(skill.skillId)
      );
      const isProvenanceUnavailable =
        executionState === 'unavailable' ||
        validationStatus === 'unavailable' ||
        skillBlockers.some(
          (b) =>
            b.code === 'unavailable_order_flow' ||
            b.code === 'unavailable_l2_depth' ||
            b.code === 'missing_market_data'
        );

      if (agg.awaitingApproval > 0 || agg.awaitingClarification > 0 || (clarificationRequired && skill.skillId === plan.primarySkill.skillId && agg.succeeded === 0)) {
        if (!isProvenanceUnavailable) {
          executionState = 'awaiting_input';
          validationStatus = 'not_executed';
        }
      } else if (agg.executing > 0 && agg.succeeded === 0 && agg.failed === 0 && agg.unavailable === 0) {
        if (!isProvenanceUnavailable) {
          executionState = 'executing';
        }
      } else if (agg.succeeded > 0 && (agg.failed > 0 || agg.unavailable > 0)) {
        executionState = 'partially_completed';
        validationStatus = 'partial';
      } else if (agg.unavailable > 0 && agg.succeeded === 0 && agg.failed === 0 && !packet?.originatingSpecialistId) {
        executionState = 'unavailable';
        validationStatus = 'unavailable';
      } else if (agg.failed > 0 && agg.succeeded === 0 && !packet?.originatingSpecialistId) {
        executionState = isProvenanceUnavailable ? 'unavailable' : 'failed';
        validationStatus = isProvenanceUnavailable ? 'unavailable' : 'challenged';
      } else if (agg.cancelled > 0 && agg.succeeded === 0 && !packet?.originatingSpecialistId) {
        executionState = 'configured_not_executed';
        validationStatus = 'not_executed';
      } else if (agg.succeeded > 0) {
        if (
          !isProvenanceUnavailable &&
          executionState !== 'insufficient_data' &&
          executionState !== 'challenged' &&
          executionState !== 'validated_deterministic'
        ) {
          executionState = 'completed';
          validationStatus = 'verified';
        }
      }

      // Guard against claiming completed/validated_deterministic without execution evidence
      if (
        (executionState === 'completed' || executionState === 'validated_deterministic') &&
        !packet?.originatingSpecialistId &&
        agg.succeeded === 0
      ) {
        executionState = 'configured_not_executed';
        validationStatus = 'not_executed';
      }
    }

    const evidence = computePerSkillEvidence({
      skillId: skill.skillId,
      activated,
      spec,
      packet,
      executionState,
      validationStatus,
      ragPacket: options?.ragPacket,
      auditorChallenges,
      toolAgg: agg,
    });

    return {
      skillId: skill.skillId,
      skillName: skill.name,
      available: spec.availability === 'configured',
      activated,
      executionState,
      executionBackingKind: spec.executionBackingKind,
      evidenceSupportLevel: evidence.level,
      evidenceBasis: evidence.basis,
      validationStatus,
      isSharedEvidence: Boolean(packet?.isSharedEvidence),
      originatingSpecialistId: packet?.originatingSpecialistId,
      toolCallsAttempted: activated && agg.attempted > 0 ? agg.attempted : undefined,
      toolCallsSucceeded: activated && agg.attempted > 0 ? agg.succeeded : undefined,
      toolCallsFailed: activated && agg.attempted > 0 ? agg.failed : undefined,
      knownGaps: packet?.missingInformation?.length
        ? [...new Set([...spec.knownGaps, ...packet.missingInformation])]
        : [...spec.knownGaps],
    };
  });

  const summaryCounts = summarizeReadinessEntries(entries);
  const issueParts: string[] = [];
  if (summaryCounts.challengedCount > 0) issueParts.push(`${summaryCounts.challengedCount} challenged`);
  if (summaryCounts.failedCount > 0) issueParts.push(`${summaryCounts.failedCount} failed`);
  if (summaryCounts.unavailableCount > 0) issueParts.push(`${summaryCounts.unavailableCount} unavailable`);
  if (summaryCounts.insufficientDataCount > 0) issueParts.push(`${summaryCounts.insufficientDataCount} insufficient data`);
  if (summaryCounts.awaitingInputCount > 0) issueParts.push(`${summaryCounts.awaitingInputCount} awaiting input`);

  const issueSuffix = issueParts.length > 0 ? `; ${issueParts.join(', ')}` : '';

  return {
    planId: plan.planId,
    ...(options?.requestId ? { requestId: options.requestId } : {}),
    primarySkillId: plan.primarySkill.skillId,
    ...(synthesis?.evidenceSupportLevel ? { requestEvidenceSupportLevel: synthesis.evidenceSupportLevel } : {}),
    ...(plan.routingConfidence ? { routingConfidence: plan.routingConfidence } : {}),
    needsRoutingClarification: Boolean(plan.needsRoutingClarification),
    entries,
    summaryCounts,
    summaryNote: `${summaryCounts.configuredCount} skills configured; ${summaryCounts.activatedCount} activated; ${summaryCounts.executedCount} executed cleanly${issueSuffix}. Qualitative status only.`,
    updatedAtMs: Date.now(),
  };
}

export interface BuildRuntimeCapabilityReadinessParams {
  compactPlan?: CompactSkillPlanSummary | AiSkillPlanSummary | null;
  previousSnapshot?: CapabilityReadinessSnapshot | AiCapabilityReadinessSnapshot | null;
  toolObservations?: ReadonlyArray<RuntimeSkillToolObservation>;
  requestId?: string;
}

/**
 * Recomputes a client-safe runtime CapabilityReadinessSnapshot from the initial server
 * snapshot / compact plan + real observed tool execution states in the active turn.
 * Strictly respects existing unavailable/insufficient_data/challenged/shared-evidence provenance
 * and never invents execution records or percentages.
 */
export function buildRuntimeCapabilityReadinessSnapshot(
  params: BuildRuntimeCapabilityReadinessParams
): AiCapabilityReadinessSnapshot | null {
  const base = params.previousSnapshot;
  const compact = params.compactPlan;
  if (!base && !compact) return null;

  const primarySkillId = (base?.primarySkillId || compact?.primarySkillId || 'chart_intelligence') as SkillId;
  const activatedSet = new Set<SkillId>(
    base
      ? base.entries.filter((e) => e.activated).map((e) => e.skillId as SkillId)
      : [
          primarySkillId,
          ...((compact?.supportingSkillIds ?? []) as SkillId[]),
          ...(compact?.auditorAttached ? (['validation_quality_auditor'] as SkillId[]) : []),
        ]
  );

  const observations = params.toolObservations ?? [];
  const toolAggBySkill = aggregateToolObservationsBySkill(
    observations,
    activatedSet,
    primarySkillId
  );

  const needsClarification = Boolean(
    base?.needsRoutingClarification ?? compact?.needsRoutingClarification
  );

  const entries: AiSkillReadinessEntry[] = MEVO_AI_SKILLS.map((skill) => {
    const spec = SKILL_CAPABILITY_READINESS_SPECS[skill.skillId];
    const prevEntry = base?.entries.find((e) => e.skillId === skill.skillId);
    const activated = prevEntry ? prevEntry.activated : activatedSet.has(skill.skillId);
    const agg = toolAggBySkill.get(skill.skillId) ?? createEmptyToolAggregates();

    if (!activated) {
      return {
        skillId: skill.skillId,
        skillName: skill.name,
        available: spec.availability === 'configured',
        activated: false,
        executionState: 'configured_not_executed',
        executionBackingKind: spec.executionBackingKind,
        evidenceSupportLevel: 'Not assessed',
        evidenceBasis: 'Inactive for this request; capability readiness was not evaluated.',
        validationStatus: 'not_executed',
        isSharedEvidence: false,
        knownGaps: [...spec.knownGaps],
      };
    }

    let executionState = (prevEntry?.executionState ?? 'configured_not_executed') as SpecialistExecutionState;
    let validationStatus = (prevEntry?.validationStatus ?? 'not_executed') as SpecialistValidationStatus;
    let evidenceSupportLevel = prevEntry?.evidenceSupportLevel ?? 'Not assessed';
    let evidenceBasis = prevEntry?.evidenceBasis;

    const isProvenanceUnavailable =
      executionState === 'unavailable' ||
      validationStatus === 'unavailable' ||
      evidenceSupportLevel === 'Unsupported or unavailable';

    if (agg.attempted > 0) {
      if (agg.awaitingApproval > 0 || agg.awaitingClarification > 0) {
        if (!isProvenanceUnavailable) {
          executionState = 'awaiting_input';
          validationStatus = 'not_executed';
          evidenceSupportLevel = 'Not assessed';
          evidenceBasis =
            agg.awaitingApproval > 0
              ? 'Action staged cleanly and awaiting your explicit approval.'
              : 'Clarification requested; awaiting your selection.';
        }
      } else if (agg.executing > 0 && agg.succeeded === 0 && agg.failed === 0 && agg.unavailable === 0) {
        if (!isProvenanceUnavailable) {
          executionState = 'executing';
          evidenceBasis = 'Executing tool operation...';
        }
      } else if (agg.succeeded > 0 && (agg.failed > 0 || agg.unavailable > 0)) {
        executionState = 'partially_completed';
        validationStatus = 'partial';
        evidenceSupportLevel = capEvidenceSupportLevel('Partially supported', spec.evidenceSupportCeiling);
        evidenceBasis = `Partial execution: ${agg.succeeded} tool call(s) succeeded and ${agg.failed + agg.unavailable} did not complete cleanly.`;
      } else if (agg.unavailable > 0 && agg.succeeded === 0 && agg.failed === 0 && !prevEntry?.originatingSpecialistId) {
        executionState = 'unavailable';
        validationStatus = 'unavailable';
        evidenceSupportLevel = 'Unsupported or unavailable';
        evidenceBasis = `Runtime tool or state provider unavailable (${agg.unavailable} unavailable call(s)).`;
      } else if (agg.failed > 0 && agg.succeeded === 0 && !prevEntry?.originatingSpecialistId) {
        executionState = isProvenanceUnavailable ? 'unavailable' : 'failed';
        validationStatus = isProvenanceUnavailable ? 'unavailable' : 'challenged';
        evidenceSupportLevel = isProvenanceUnavailable ? 'Unsupported or unavailable' : 'Not assessed';
        evidenceBasis = `Tool execution failed (${agg.failed} failed) without verified completion.`;
      } else if (agg.cancelled > 0 && agg.succeeded === 0 && !prevEntry?.originatingSpecialistId) {
        executionState = 'configured_not_executed';
        validationStatus = 'not_executed';
        evidenceSupportLevel = 'Not assessed';
        evidenceBasis = 'Pending action was cancelled before execution.';
      } else if (agg.succeeded > 0) {
        if (
          !isProvenanceUnavailable &&
          executionState !== 'insufficient_data' &&
          executionState !== 'challenged' &&
          executionState !== 'validated_deterministic'
        ) {
          executionState = 'completed';
          validationStatus = 'verified';
          const candidate: EvidenceSupportLevel = prevEntry?.isSharedEvidence
            ? 'Partially supported'
            : 'Strongly supported';
          evidenceSupportLevel = capEvidenceSupportLevel(candidate, spec.evidenceSupportCeiling);
          evidenceBasis = `Confirmed ${agg.succeeded} live tool execution(s).`;
        }
      }
    } else if (needsClarification && skill.skillId === primarySkillId && !prevEntry?.originatingSpecialistId) {
      executionState = 'awaiting_input';
      validationStatus = 'not_executed';
      evidenceSupportLevel = 'Not assessed';
      evidenceBasis = 'Low-confidence routing requested clarification before executing tools.';
    }

    // Enforce execution-evidence invariant on completed / validated_deterministic
    if (
      (executionState === 'completed' || executionState === 'validated_deterministic') &&
      !prevEntry?.originatingSpecialistId &&
      agg.succeeded === 0
    ) {
      executionState = 'configured_not_executed';
      validationStatus = 'not_executed';
      evidenceSupportLevel = 'Not assessed';
      evidenceBasis = 'No deterministic report or succeeded tool execution evidence recorded.';
    }

    return {
      skillId: skill.skillId,
      skillName: skill.name,
      available: spec.availability === 'configured',
      activated: true,
      executionState,
      executionBackingKind: spec.executionBackingKind,
      evidenceSupportLevel,
      ...(evidenceBasis ? { evidenceBasis } : {}),
      validationStatus,
      isSharedEvidence: Boolean(prevEntry?.isSharedEvidence),
      ...(prevEntry?.originatingSpecialistId ? { originatingSpecialistId: prevEntry.originatingSpecialistId } : {}),
      ...(agg.attempted > 0
        ? {
            toolCallsAttempted: agg.attempted,
            toolCallsSucceeded: agg.succeeded,
            toolCallsFailed: agg.failed,
          }
        : {}),
      knownGaps: prevEntry?.knownGaps?.length ? [...prevEntry.knownGaps] : [...spec.knownGaps],
    };
  });

  const summaryCounts = summarizeReadinessEntries(entries);
  const issueParts: string[] = [];
  if (summaryCounts.challengedCount > 0) issueParts.push(`${summaryCounts.challengedCount} challenged`);
  if (summaryCounts.failedCount > 0) issueParts.push(`${summaryCounts.failedCount} failed`);
  if (summaryCounts.unavailableCount > 0) issueParts.push(`${summaryCounts.unavailableCount} unavailable`);
  if (summaryCounts.insufficientDataCount > 0) issueParts.push(`${summaryCounts.insufficientDataCount} insufficient data`);
  if (summaryCounts.awaitingInputCount > 0) issueParts.push(`${summaryCounts.awaitingInputCount} awaiting input`);
  const issueSuffix = issueParts.length > 0 ? `; ${issueParts.join(', ')}` : '';

  return {
    planId: base?.planId || compact?.planId || 'plan_runtime',
    ...(params.requestId || base?.requestId ? { requestId: params.requestId || base?.requestId } : {}),
    primarySkillId,
    ...(base?.requestEvidenceSupportLevel ? { requestEvidenceSupportLevel: base.requestEvidenceSupportLevel } : {}),
    ...(base?.routingConfidence || compact?.routingConfidence
      ? { routingConfidence: base?.routingConfidence || compact?.routingConfidence }
      : {}),
    needsRoutingClarification: needsClarification,
    entries,
    summaryCounts,
    summaryNote: `${summaryCounts.configuredCount} skills configured; ${summaryCounts.activatedCount} activated; ${summaryCounts.executedCount} executed cleanly${issueSuffix}. Qualitative status only.`,
    updatedAtMs: Date.now(),
  };
}
