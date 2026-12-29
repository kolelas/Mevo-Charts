/**
 * MEVO CHARTS AI — Canonical Tool Permission Registry & Runtime Enforcer (Batch 4.1, Stage 2)
 *
 * Establishes the canonical 1:1 mapping between all 23 MEVO tool operations,
 * skill `permittedToolOperations`, Gemini tool declarations, and server-side
 * pre-execution enforcement so unauthorized tools are neither advertised nor executed.
 */

import type { AiActionAuthorizationContext } from '../../../types/mevo.ts';
import type { SkillExecutionPlan } from './types.ts';

export type ActionAuthorizationContext = AiActionAuthorizationContext;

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

  // 0. Broken or unsatisfiable skill plans MUST fail closed on mutations and non-basic ops
  const planHasErrors =
    plan.planStatus === 'error' ||
    Boolean(plan.unsatisfiableBudget) ||
    plan.missingRequiredDependencies.length > 0 ||
    plan.circularDependencies.length > 0;
  if (planHasErrors) {
    const allowed = isClarificationTurn
      ? ['inspect_chart_state', 'ask_clarification']
      : ['inspect_chart_state', 'query_knowledge_centre'];
    const suppressed: string[] = [];
    for (const op of CANONICAL_MEVO_TOOL_SPECS.map((s) => s.name)) {
      if (!allowed.includes(op)) {
        suppressed.push(op);
        suppressionReasons[op] = plan.planningError
          ? `skill_plan_error:${plan.planningError}`
          : 'skill_plan_error';
      }
    }
    return {
      toolMode: isClarificationTurn ? 'clarification_tools' : 'readonly_tools',
      exposedToolNames: allowed,
      permittedExecutionToolNames: allowed,
      suppressedToolNames: Array.from(new Set([...suppressed, ...plan.suppressedOperations])),
      suppressionReasons,
    };
  }

  // 1. Clarification-only turns strictly expose and permit ONLY inspect_chart_state + ask_clarification
  if (isClarificationTurn || plan.planStatus === 'clarification_required') {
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

export interface CanonicalActionMapping {
  canonicalTool: string | null;
  rawType: string | null;
  mutatesChart: boolean;
  readOnlySafe: boolean;
}

const ACTION_TYPE_ALIASES: Readonly<Record<string, string>> = {
  delete_last_drawing: 'remove_drawing',
};

/**
 * Maps any parsed or raw chart action object (never trusting permission or autoApply flags)
 * to its canonical tool specification. Unknown operations resolve to `canonicalTool: null`.
 */
export function mapChatActionToCanonicalTool(actionOrRaw: unknown): CanonicalActionMapping {
  if (!actionOrRaw || typeof actionOrRaw !== 'object' || Array.isArray(actionOrRaw)) {
    return {
      canonicalTool: null,
      rawType: null,
      mutatesChart: false,
      readOnlySafe: false,
    };
  }
  const obj = actionOrRaw as Record<string, unknown>;
  const rawType = typeof obj.type === 'string' ? obj.type.trim() : '';
  if (!rawType) {
    return {
      canonicalTool: null,
      rawType: null,
      mutatesChart: false,
      readOnlySafe: false,
    };
  }

  const normalized = ACTION_TYPE_ALIASES[rawType] ?? rawType;
  const spec = CANONICAL_MEVO_TOOL_MAP[normalized];
  if (!spec) {
    return {
      canonicalTool: null,
      rawType,
      mutatesChart: false,
      readOnlySafe: false,
    };
  }

  return {
    canonicalTool: spec.name,
    rawType,
    mutatesChart: spec.mutatesChart,
    readOnlySafe: spec.readOnlySafe,
  };
}

export type ActionAuthorizationDecision =
  | { allowed: true; canonicalTool: string }
  | {
      allowed: false;
      canonicalTool: string | null;
      errorKind:
        | 'missing_authorization_context'
        | 'invalid_skill_plan'
        | 'unsupported_tool'
        | 'readonly_blocked'
        | 'clarification_blocked'
        | 'skill_permission_denied';
      reason: string;
    };

export function createActionAuthorizationContext(params: {
  plan: SkillExecutionPlan;
  effectiveToolRes: EffectiveToolResolution;
  effectiveToolMode: ActionAuthorizationContext['toolMode'];
  isReadOnlyQuestion: boolean;
  isClarificationTurn: boolean;
  isStrategyResearchTurn?: boolean;
  originatingRequestId?: string;
  originatingMessageId?: string;
  isResolvedClarification?: boolean;
}): ActionAuthorizationContext {
  const {
    plan,
    effectiveToolRes,
    effectiveToolMode,
    isReadOnlyQuestion,
    isClarificationTurn,
    isStrategyResearchTurn,
    originatingRequestId,
    originatingMessageId,
    isResolvedClarification,
  } = params;
  const planValid =
    plan.planStatus !== 'error' &&
    !plan.unsatisfiableBudget &&
    plan.missingRequiredDependencies.length === 0 &&
    plan.circularDependencies.length === 0;

  const requiresClarification = Boolean(
    isClarificationTurn || plan.planStatus === 'clarification_required'
  );

  const permittedExecutionToolNames = planValid
    ? [...effectiveToolRes.permittedExecutionToolNames]
    : requiresClarification
      ? ['inspect_chart_state', 'ask_clarification']
      : ['inspect_chart_state', 'query_knowledge_centre'];

  return {
    planId: plan.planId,
    planStatus: plan.planStatus,
    planValid,
    ...(plan.planningError ? { planningError: plan.planningError } : {}),
    primarySkillId: plan.primarySkill.skillId,
    activatedSkillIds: [...plan.activatedSkillIds],
    toolMode: effectiveToolMode,
    permittedExecutionToolNames,
    suppressedToolNames: [...effectiveToolRes.suppressedToolNames],
    isReadOnlyQuestion,
    isClarificationTurn: requiresClarification,
    isStrategyResearchTurn: Boolean(isStrategyResearchTurn),
    requiresClarification,
    ...(originatingRequestId ? { originatingRequestId } : {}),
    ...(originatingMessageId ? { originatingMessageId } : {}),
    ...(isResolvedClarification !== undefined ? { isResolvedClarification } : {}),
  };
}

/**
 * Authoritative runtime authorization boundary shared by:
 *   1. Native Gemini function calls (`server/aiChatHandler.ts`)
 *   2. Structured fallback ```mevo-action JSON extraction (server & client orchestrator)
 *   3. Client inline action cards & confirmation buttons (`MevoAiDrawer.tsx` / `MevoAiStudioCards.tsx`)
 *   4. `executeValidatedActionBatch` (`src/engine/ai/actionExecutor.ts`)
 *
 * Security invariants:
 *   - Ignores any model-supplied permission claims, `autoApply`, or `bypassAuth` flags on actions.
 *   - Unknown operations are always denied.
 *   - Missing or invalid active skill plans fail closed for mutations while keeping valid read-only ops working.
 *   - Resolved clarifications preserve originating plan tool permissions and read-only restrictions.
 */
export function authorizeChartActionExecution(
  actionOrRaw: unknown,
  authContext: ActionAuthorizationContext | null | undefined
): ActionAuthorizationDecision {
  const mapping = mapChatActionToCanonicalTool(actionOrRaw);
  if (!mapping.canonicalTool) {
    return {
      allowed: false,
      canonicalTool: null,
      errorKind: 'unsupported_tool',
      reason: mapping.rawType
        ? `Unsupported or unrecognized action "${mapping.rawType}" rejected.`
        : 'Action payload is missing a canonical operation type.',
    };
  }

  const canonicalTool = mapping.canonicalTool;
  const spec = CANONICAL_MEVO_TOOL_MAP[canonicalTool];

  if (!authContext || typeof authContext !== 'object') {
    if (spec.readOnlySafe) {
      return { allowed: true, canonicalTool };
    }
    return {
      allowed: false,
      canonicalTool,
      errorKind: 'missing_authorization_context',
      reason: `Action "${canonicalTool}" refused: missing server-derived active skill authorization context.`,
    };
  }

  if (!authContext.planValid || authContext.planStatus === 'error') {
    if (spec.readOnlySafe) {
      return { allowed: true, canonicalTool };
    }
    return {
      allowed: false,
      canonicalTool,
      errorKind: 'invalid_skill_plan',
      reason: authContext.planningError
        ? `Action "${canonicalTool}" refused: ${authContext.planningError}`
        : `Action "${canonicalTool}" refused: active skill execution plan is invalid.`,
    };
  }

  const permittedSet = new Set(
    Array.isArray(authContext.permittedExecutionToolNames)
      ? authContext.permittedExecutionToolNames
      : []
  );

  if (
    !authContext.isResolvedClarification &&
    (authContext.isClarificationTurn ||
      authContext.requiresClarification ||
      authContext.toolMode === 'clarification_tools')
  ) {
    if (!permittedSet.has(canonicalTool)) {
      return {
        allowed: false,
        canonicalTool,
        errorKind: 'clarification_blocked',
        reason: `Chart mutation "${canonicalTool}" blocked on clarification turn while clarification is required.`,
      };
    }
    return { allowed: true, canonicalTool };
  }

  if (
    authContext.isReadOnlyQuestion ||
    authContext.isStrategyResearchTurn ||
    authContext.toolMode === 'readonly_tools'
  ) {
    if (!spec.readOnlySafe) {
      return {
        allowed: false,
        canonicalTool,
        errorKind: 'readonly_blocked',
        reason: `Chart mutation "${canonicalTool}" blocked on read-only turn.`,
      };
    }
    if (!permittedSet.has(canonicalTool)) {
      return {
        allowed: false,
        canonicalTool,
        errorKind: 'skill_permission_denied',
        reason: `Read-only tool "${canonicalTool}" is not permitted by active skills [${authContext.activatedSkillIds.join(', ')}].`,
      };
    }
    return { allowed: true, canonicalTool };
  }

  if (!permittedSet.has(canonicalTool)) {
    return {
      allowed: false,
      canonicalTool,
      errorKind: 'skill_permission_denied',
      reason: `Action "${canonicalTool}" rejected: not permitted by active skills [${authContext.activatedSkillIds.join(', ')}] (primary=${authContext.primarySkillId}).`,
    };
  }

  return { allowed: true, canonicalTool };
}

export interface RawFallbackActionBlockEntry {
  blockIndex: number;
  entryIndex: number;
  raw: unknown;
}

export interface RawFallbackActionExtraction {
  entries: RawFallbackActionBlockEntry[];
  parseErrors: Array<{ blockIndex: number; error: string }>;
}

/**
 * Extracts raw JSON entries from all ```mevo-action blocks without pre-filtering unknown
 * operation types so authorization rejects every disallowed or unrecognized action explicitly.
 */
export function extractRawFallbackActionEntries(text: string): RawFallbackActionExtraction {
  const entries: RawFallbackActionBlockEntry[] = [];
  const parseErrors: Array<{ blockIndex: number; error: string }> = [];
  if (!text || !text.toLowerCase().includes('```mevo-action')) {
    return { entries, parseErrors };
  }

  const regex = /```mevo-action\s*\n([\s\S]*?)```/gi;
  let blockIndex = 0;
  for (let match = regex.exec(text); match !== null; match = regex.exec(text)) {
    const rawJson = (match[1] || '').trim();
    try {
      const parsed: unknown = JSON.parse(rawJson);
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { actions?: unknown[] }).actions)
          ? (parsed as { actions: unknown[] }).actions
          : [parsed];
      list.forEach((entry, entryIndex) => {
        entries.push({ blockIndex, entryIndex, raw: entry });
      });
    } catch (err) {
      parseErrors.push({
        blockIndex,
        error: err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid mevo-action JSON',
      });
    }
    blockIndex++;
  }

  return { entries, parseErrors };
}
