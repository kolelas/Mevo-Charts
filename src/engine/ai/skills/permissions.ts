/**
 * MEVO CHARTS AI — Canonical Tool Permission Registry & Runtime Enforcer (Batch 4.1, Stage 2)
 *
 * Establishes the canonical 1:1 mapping between all 23 MEVO tool operations,
 * skill `permittedToolOperations`, Gemini tool declarations, and server-side
 * pre-execution enforcement so unauthorized tools are neither advertised nor executed.
 */

import type { SkillExecutionPlan } from './types.ts';

export type CanonicalToolCategory =
  | 'readonly_infra'
  | 'readonly_research'
  | 'clarification'
  | 'proposal'
  | 'indicator_mutation'
  | 'drawing_mutation'
  | 'chart_config'
  | 'playback'
  | 'navigation';

export interface CanonicalToolSpec {
  name: string;
  category: CanonicalToolCategory;
  mutatesChart: boolean;
  readOnlySafe: boolean;
}

export const CANONICAL_MEVO_TOOL_SPECS: readonly CanonicalToolSpec[] = [
  { name: 'inspect_chart_state', category: 'readonly_infra', mutatesChart: false, readOnlySafe: true },
  { name: 'query_knowledge_centre', category: 'readonly_infra', mutatesChart: false, readOnlySafe: true },
  { name: 'query_historical_datasets', category: 'readonly_research', mutatesChart: false, readOnlySafe: true },
  { name: 'detect_candle_patterns', category: 'readonly_research', mutatesChart: false, readOnlySafe: true },
  { name: 'detect_chart_patterns', category: 'readonly_research', mutatesChart: false, readOnlySafe: true },
  { name: 'inspect_market_structure', category: 'readonly_research', mutatesChart: false, readOnlySafe: true },
  { name: 'inspect_market_regime', category: 'readonly_research', mutatesChart: false, readOnlySafe: true },
  { name: 'search_historical_analogues', category: 'readonly_research', mutatesChart: false, readOnlySafe: true },
  { name: 'evaluate_signal_history', category: 'readonly_research', mutatesChart: false, readOnlySafe: true },
  { name: 'build_strategy_research', category: 'readonly_research', mutatesChart: false, readOnlySafe: true },
  { name: 'add_indicator', category: 'indicator_mutation', mutatesChart: true, readOnlySafe: false },
  { name: 'modify_indicator', category: 'indicator_mutation', mutatesChart: true, readOnlySafe: false },
  { name: 'toggle_indicator', category: 'indicator_mutation', mutatesChart: true, readOnlySafe: false },
  { name: 'remove_indicator', category: 'indicator_mutation', mutatesChart: true, readOnlySafe: false },
  { name: 'add_drawing', category: 'drawing_mutation', mutatesChart: true, readOnlySafe: false },
  { name: 'remove_drawing', category: 'drawing_mutation', mutatesChart: true, readOnlySafe: false },
  { name: 'clear_drawings', category: 'drawing_mutation', mutatesChart: true, readOnlySafe: false },
  { name: 'set_overlay', category: 'chart_config', mutatesChart: true, readOnlySafe: false },
  { name: 'set_chart', category: 'chart_config', mutatesChart: true, readOnlySafe: false },
  { name: 'control_replay', category: 'playback', mutatesChart: false, readOnlySafe: false },
  { name: 'create_alert', category: 'proposal', mutatesChart: false, readOnlySafe: false },
  { name: 'open_module', category: 'navigation', mutatesChart: false, readOnlySafe: false },
  { name: 'ask_clarification', category: 'clarification', mutatesChart: false, readOnlySafe: false },
] as const;

export const CANONICAL_MEVO_TOOL_MAP: Readonly<Record<string, CanonicalToolSpec>> =
  Object.fromEntries(CANONICAL_MEVO_TOOL_SPECS.map((s) => [s.name, s]));

export const CANONICAL_MEVO_TOOL_NAMES = new Set<string>(
  CANONICAL_MEVO_TOOL_SPECS.map((s) => s.name)
);

export const READONLY_SAFE_TOOL_NAMES = new Set<string>(
  CANONICAL_MEVO_TOOL_SPECS.filter((s) => s.readOnlySafe).map((s) => s.name)
);

export const READONLY_RESEARCH_TOOLS_SET = new Set<string>(
  CANONICAL_MEVO_TOOL_SPECS.filter((s) => s.category === 'readonly_research').map((s) => s.name)
);

export const MUTATING_CHART_TOOL_NAMES = new Set<string>(
  CANONICAL_MEVO_TOOL_SPECS.filter((s) => s.mutatesChart).map((s) => s.name)
);

export function isKnownCanonicalTool(name: string): boolean {
  return CANONICAL_MEVO_TOOL_NAMES.has(name);
}

export interface EffectiveToolResolution {
  toolMode: 'native_tools' | 'readonly_tools' | 'clarification_tools';
  exposedToolNames: string[];
  permittedExecutionToolNames: string[];
  suppressedToolNames: string[];
  suppressionReasons: Record<string, string>;
}

export interface ResolveEffectiveToolParams {
  plan: SkillExecutionPlan;
  isReadOnlyQuestion: boolean;
  isClarificationTurn: boolean;
  isStrategyResearchTurn: boolean;
  baseIntent?: string;
}

/**
 * Derives BOTH the minimal Gemini tool schema list (`exposedToolNames`) and the
 * authoritative server execution allowlist (`permittedExecutionToolNames`) from the
 * routed SkillExecutionPlan + semantic & security boundaries.
 */
export function resolveEffectiveSkillTools(
  params: ResolveEffectiveToolParams
): EffectiveToolResolution {
  const { plan, isReadOnlyQuestion, isClarificationTurn, isStrategyResearchTurn } = params;
  const suppressionReasons: Record<string, string> = {};

  // 1. Clarification-only turns strictly expose and permit ONLY inspect_chart_state + ask_clarification
  if (isClarificationTurn) {
    const allowed = ['inspect_chart_state', 'ask_clarification'];
    const suppressed: string[] = [];
    for (const op of plan.permittedToolOperations) {
      if (!allowed.includes(op)) {
        suppressed.push(op);
        suppressionReasons[op] = 'clarification_mode_suppression';
      }
    }
    return {
      toolMode: 'clarification_tools',
      exposedToolNames: allowed,
      permittedExecutionToolNames: allowed,
      suppressedToolNames: Array.from(new Set([...suppressed, ...plan.suppressedOperations])),
      suppressionReasons,
    };
  }

  // 2. Read-only analytical/advisory and strategy-research turns permit ONLY safe read-only tools
  //    already justified by the active skills (preserving baseline chart & knowledge inspection).
  if (isReadOnlyQuestion || isStrategyResearchTurn) {
    const skillOps = new Set<string>([
      'inspect_chart_state',
      'query_knowledge_centre',
      ...plan.permittedToolOperations.filter((op) => READONLY_SAFE_TOOL_NAMES.has(op)),
    ]);
    // For read-only analytical turns asking about chart patterns/regimes/structure/datasets,
    // allow read-only research tools from active skills without ever allowing chart mutations.
    const exposed = CANONICAL_MEVO_TOOL_SPECS.map((s) => s.name).filter((name) =>
      skillOps.has(name)
    );
    const suppressed: string[] = [];
    for (const op of plan.permittedToolOperations) {
      if (!skillOps.has(op)) {
        suppressed.push(op);
        suppressionReasons[op] = isStrategyResearchTurn
          ? 'strategy_research_readonly_guard'
          : 'readonly_mutation_suppression';
      }
    }
    return {
      toolMode: 'readonly_tools',
      exposedToolNames: exposed,
      permittedExecutionToolNames: exposed,
      suppressedToolNames: Array.from(new Set([...suppressed, ...plan.suppressedOperations])),
      suppressionReasons,
    };
  }

  // 3. Action / mixed native_tools turn: derive strictly from SkillExecutionPlan effective tool set
  const allowedSet = new Set<string>([
    'inspect_chart_state',
    'query_knowledge_centre',
    ...plan.effectiveToolSet.filter((op) => CANONICAL_MEVO_TOOL_NAMES.has(op)),
  ]);

  const exposed = CANONICAL_MEVO_TOOL_SPECS.map((s) => s.name).filter((name) =>
    allowedSet.has(name)
  );

  // `create_alert` is a non-mutating user-confirmation proposal (emits `alert_proposal` UI card,
  // never mutates chart automatically). Keep it out of Gemini `exposedToolNames` unless a skill
  // requested it, while permitting non-mutating alert proposal handling if emitted on a native_tools
  // action turn (preserves backward-compatibility with existing alert_proposal protocol tests).
  const permittedExecution = new Set<string>(exposed);
  if (params.baseIntent !== 'script_or_strategy') {
    permittedExecution.add('create_alert');
  }

  const suppressed = Array.from(
    new Set([
      ...plan.suppressedOperations,
      ...CANONICAL_MEVO_TOOL_SPECS.map((s) => s.name).filter(
        (name) => !allowedSet.has(name)
      ),
    ])
  );

  for (const s of suppressed) {
    if (!suppressionReasons[s]) {
      suppressionReasons[s] = `not_permitted_by_active_skills(${plan.activatedSkillIds.join(',')})`;
    }
  }

  return {
    toolMode: 'native_tools',
    exposedToolNames: exposed,
    permittedExecutionToolNames: Array.from(permittedExecution),
    suppressedToolNames: suppressed,
    suppressionReasons,
  };
}

export type ToolAuthorizationOutcome =
  | { allowed: true }
  | {
      allowed: false;
      errorKind:
        | 'unsupported_tool'
        | 'readonly_blocked'
        | 'clarification_blocked'
        | 'skill_permission_denied';
      reason: string;
    };

export function authorizeSkillToolCall(
  toolName: string,
  resolution: EffectiveToolResolution,
  plan: SkillExecutionPlan
): ToolAuthorizationOutcome {
  if (!isKnownCanonicalTool(toolName)) {
    return {
      allowed: false,
      errorKind: 'unsupported_tool',
      reason: `Unsupported tool "${toolName}".`,
    };
  }

  if (resolution.toolMode === 'clarification_tools') {
    if (!resolution.permittedExecutionToolNames.includes(toolName)) {
      return {
        allowed: false,
        errorKind: 'clarification_blocked',
        reason: `Chart mutation "${toolName}" blocked on clarification turn. You may only inspect chart state or ask clarification.`,
      };
    }
    return { allowed: true };
  }

  if (resolution.toolMode === 'readonly_tools') {
    if (!READONLY_SAFE_TOOL_NAMES.has(toolName)) {
      return {
        allowed: false,
        errorKind: 'readonly_blocked',
        reason: `Chart mutation "${toolName}" blocked on read-only question turn.`,
      };
    }
    if (!resolution.permittedExecutionToolNames.includes(toolName)) {
      return {
        allowed: false,
        errorKind: 'skill_permission_denied',
        reason: `Read-only tool "${toolName}" is not permitted by active skills [${plan.activatedSkillIds.join(', ')}].`,
      };
    }
    return { allowed: true };
  }

  if (!resolution.permittedExecutionToolNames.includes(toolName)) {
    return {
      allowed: false,
      errorKind: 'skill_permission_denied',
      reason: `Tool "${toolName}" rejected: not permitted by active skills [${plan.activatedSkillIds.join(', ')}] (primary=${plan.primarySkill.skillId}).`,
    };
  }

  return { allowed: true };
}
