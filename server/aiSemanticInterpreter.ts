/**
 * MEVO CHARTS AI — Semantic Natural-Language Interpreter
 *
 * Moves conversational routing beyond fragile keyword/regex matching by:
 * 1. Providing strict validation for Gemini structured `SemanticInterpretation` objects.
 * 2. Distinguishing conversational advisory/educational questions ("Would RSI be useful here?",
 *    "Why is RSI useful?") from chart mutations, follow-ups, corrections, and multi-action commands.
 * 3. Offering optional Gemini-backed structured JSON pre-interpretation (`interpretUserPromptWithGemini`)
 *    that enriches the main execution turn with resolved references and safety checks.
 */

import type { ConversationalIntentCategory, SemanticInterpretation } from '../src/types/mevo.ts';
import {
  checkMevoScriptClarificationNeed,
  normalizeConversationalPrompt,
} from '../src/engine/ai/skills/index.ts';
import { classifyUserIntent, type AiRequestIntent } from './aiTools.ts';

const VALID_PRIMARY_INTENTS = new Set<SemanticInterpretation['primaryIntent']>([
  'chart_action',
  'modify_indicator',
  'draw_object',
  'create_alert',
  'open_module',
  'script_or_strategy',
  'follow_up_clarification',
  'follow_up_correction',
  'explain',
  'analyze',
]);

const VALID_CONVERSATIONAL_INTENTS = new Set<ConversationalIntentCategory>([
  'general_conversation',
  'educational_explanation',
  'chart_inspection',
  'market_analysis',
  'historical_research',
  'comparison',
  'recommendation',
  'chart_mutation',
  'indicator_operation',
  'drawing_operation',
  'workspace_operation',
  'clarification',
  'approval',
  'correction',
  'cancellation',
  'compound_task',
]);

export const SEMANTIC_INTERPRETATION_SCHEMA = {
  type: 'object',
  properties: {
    primaryIntent: {
      type: 'string',
      enum: Array.from(VALID_PRIMARY_INTENTS),
    },
    conversationalIntent: {
      type: 'string',
      enum: Array.from(VALID_CONVERSATIONAL_INTENTS),
    },
    secondaryIntents: {
      type: 'array',
      items: { type: 'string', enum: Array.from(VALID_CONVERSATIONAL_INTENTS) },
    },
    normalizedMeaning: { type: 'string' },
    requiresChartMutation: { type: 'boolean' },
    requiresToolCall: { type: 'boolean' },
    shouldClarify: { type: 'boolean' },
    readOnlyIntent: { type: 'boolean' },
    ambiguousReferences: { type: 'array', items: { type: 'string' } },
    targetObjects: { type: 'array', items: { type: 'string' } },
    requestedOperations: { type: 'array', items: { type: 'string' } },
    inheritedReferences: { type: 'array', items: { type: 'string' } },
    subtaskDependencies: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          order: { type: 'number' },
          action: { type: 'string' },
          kind: { type: 'string' },
          readOnly: { type: 'boolean' },
          requiresMutation: { type: 'boolean' },
          approvalRequired: { type: 'boolean' },
          dependsOn: { type: 'array', items: { type: 'number' } },
          status: { type: 'string' },
        },
        required: ['order', 'action', 'readOnly', 'dependsOn'],
      },
    },
    confidence: { type: 'number' },
    reasoningSummary: { type: 'string' },
  },
  required: [
    'primaryIntent',
    'requiresChartMutation',
    'requiresToolCall',
    'shouldClarify',
    'targetObjects',
    'requestedOperations',
    'confidence',
    'reasoningSummary',
  ],
};

export type SemanticInterpreterSource = 'gemini_structured' | 'deterministic_fallback';

export interface SemanticInterpretationResult {
  interpretation: SemanticInterpretation;
  source: SemanticInterpreterSource;
  usedStructuredInterpreter: boolean;
  fallbackReason?: string;
  consistencyAdjusted: boolean;
  consistencyNotes: string[];
}

const READONLY_PRIMARY_INTENTS = new Set<SemanticInterpretation['primaryIntent']>([
  'explain',
  'analyze',
  'script_or_strategy',
]);

const MUTATION_PRIMARY_INTENTS = new Set<SemanticInterpretation['primaryIntent']>([
  'chart_action',
  'modify_indicator',
  'draw_object',
  'open_module',
]);

/**
 * Returns true for pure educational, analytical, or advisory questions that do not
 * contain an imperative request to mutate the chart.
 */
const EXPLICIT_NO_MUTATION_RE =
  /\b(?:without\s+(?:changing|modifying|touching|mutating|altering)\s+(?:my\s+|the\s+)?chart|don'?t\s+(?:change|modify|touch|mutate|alter)\s+(?:anything|my\s+chart|the\s+chart)|don'?t\s+(?:start|stop|play|pause|resume|step|move|jump|seek)\s+(?:the\s+)?replay|do\s+not\s+(?:start|stop|play|pause|resume|step|move|jump|seek)\s+(?:the\s+)?replay|explain(?:\s+that|\s+it)?\s+before\s+(?:doing|making|applying|changing)\s+(?:anything|any\s+changes?)|ask\s+me\s+before\s+(?:applying|making|doing)\s+(?:any\s+)?changes?)\b/i;

const READONLY_FOLLOWUP_RE =
  /^(?:why\s+did\s+you\s+(?:choose|pick|select|recommend|suggest|use)\s+(?:that|this|it)|(?:can|could)\s+you\s+(?:make|put|explain)\s+(?:that|this|it)\s+(?:clearer|simpler|in\s+simpler\s+terms)|make\s+(?:that|it)\s+(?:clearer|simpler)|(?:(?:yes|yeah|sure|ok|okay)\s*[,!]?\s*)?compare\s+both(?:\s+of\s+them)?|what(?:'s|\s+is)\s+happening\s+here|can\s+you\s+show\s+me\s+where\s+(?:the\s+)?(?:previous|last|current)\s+(?:move|leg|swing|rally|drop|trend)\s+started)[.!?]*$/i;

export function isAdvisoryOrEducationalPrompt(prompt: string): boolean {
  const ql = prompt.trim().toLowerCase();
  if (!ql) return false;
  if (EXPLICIT_NO_MUTATION_RE.test(ql) || READONLY_FOLLOWUP_RE.test(ql)) {
    return true;
  }
  const hasAdvisoryPattern =
    /^(why|would|should|could\s+you\s+(explain|recommend|suggest|advise|compare)|can\s+you\s+(explain|recommend|suggest|advise|compare|show\s+me\s+where)|what(?:['’]?s|\s+is|\s+are|\s+does|\s+would|\s+do)|how\s+(does|do|to\s+read|much|many|far)|are\s+(?:any|there)|is\s+replay\s+active|explain|define|describe|compare|tell\s+me\s+about|is\s+.+\s+(useful|worth|good|different))\b/i.test(
      ql
    ) ||
    /\b(useful here|good here|help on this|would you recommend|what would you recommend|what should i add|would .* be useful|looking weaker|looking stronger|difference between|different reading|what do you see|still\s+warming\s+up|historical\s+data\s+gaps?|historical\s+coverage)\b/i.test(
      ql
    );
  const hasImperativeMutation =
    /\b(and\s+(add|put|remove|drop|delete|draw|plot|show|hide|change|switch|mark|set|start|stop|pause|play|step|jump|seek)|then\s+(add|put|remove|drop|delete|draw|plot|show|hide|change|switch|mark|set|start|stop|pause|play|step|jump|seek)|please\s+(add|put|remove|drop|delete|draw|plot|change|switch|mark|set|start|stop|pause|play|step|jump|seek)|go\s+ahead\s+and\s+(add|put|remove|drop|delete|draw|change|switch|set|start|stop|pause|play|step|jump|seek))\b/i.test(
      ql
    ) ||
    /^(add|put|throw\s+on|attach|apply|remove|drop|delete|draw|plot|mark|change|switch|set|hide|show|make|start|stop|play|pause|resume|step|move\s+(?:forward|back)|go\s+back|jump|take\s+me|seek|rewind)\b/i.test(
      ql
    );
  return hasAdvisoryPattern && !hasImperativeMutation;
}

export interface SemanticConsistencyReport {
  ok: boolean;
  violations: string[];
  rejectReason?: string;
  adjusted: boolean;
  resolved: SemanticInterpretation;
}

/**
 * Validates and enforces consistency invariants across `primaryIntent`,
 * `requiresChartMutation`, `requiresToolCall`, and `shouldClarify`.
 */
export function validateSemanticConsistency(sem: SemanticInterpretation): SemanticConsistencyReport {
  const violations: string[] = [];
  let adjusted = false;
  const resolved: SemanticInterpretation = {
    ...sem,
    ambiguousReferences: [...sem.ambiguousReferences],
    targetObjects: [...sem.targetObjects],
    requestedOperations: [...sem.requestedOperations],
  };

  if (READONLY_PRIMARY_INTENTS.has(sem.primaryIntent)) {
    if (sem.requiresChartMutation || sem.requiresToolCall) {
      violations.push(
        `Contradictory interpretation: primaryIntent "${sem.primaryIntent}" must remain read-only (requiresChartMutation=false, requiresToolCall=false).`
      );
      resolved.requiresChartMutation = false;
      resolved.requiresToolCall = false;
      resolved.requestedOperations = [];
      adjusted = true;
    }
    return { ok: violations.length === 0, violations, adjusted, resolved };
  }

  if (sem.primaryIntent === 'create_alert') {
    if (sem.requiresChartMutation) {
      violations.push(
        'Contradictory interpretation: "create_alert" creates a confirmation proposal and must not set requiresChartMutation=true.'
      );
      resolved.requiresChartMutation = false;
      adjusted = true;
    }
    return { ok: violations.length === 0, violations, adjusted, resolved };
  }

  if (MUTATION_PRIMARY_INTENTS.has(sem.primaryIntent)) {
    if (!sem.requiresChartMutation && !sem.requiresToolCall) {
      if (sem.shouldClarify) {
        resolved.requiresToolCall = true;
        adjusted = true;
      } else {
        const rejectReason = `Contradictory interpretation: mutation intent "${sem.primaryIntent}" has requiresChartMutation=false and requiresToolCall=false.`;
        return { ok: false, violations: [rejectReason], rejectReason, adjusted: false, resolved };
      }
    }
    if (sem.requiresChartMutation && !sem.requiresToolCall && !sem.shouldClarify) {
      const rejectReason = `Contradictory interpretation: "${sem.primaryIntent}" has requiresChartMutation=true but requiresToolCall=false.`;
      return { ok: false, violations: [rejectReason], rejectReason, adjusted: false, resolved };
    }
  }

  if (
    (sem.primaryIntent === 'follow_up_clarification' || sem.primaryIntent === 'follow_up_correction') &&
    sem.requiresChartMutation &&
    !sem.requiresToolCall &&
    !sem.shouldClarify
  ) {
    const rejectReason = `Contradictory interpretation: "${sem.primaryIntent}" has requiresChartMutation=true but requiresToolCall=false.`;
    return { ok: false, violations: [rejectReason], rejectReason, adjusted: false, resolved };
  }

  if (sem.shouldClarify && resolved.requiresChartMutation) {
    violations.push(
      'Clarification-required instruction must not perform speculative chart mutations (forced requiresChartMutation=false).'
    );
    resolved.requiresChartMutation = false;
    adjusted = true;
  }

  if (
    MUTATION_PRIMARY_INTENTS.has(sem.primaryIntent) &&
    resolved.ambiguousReferences.length > 0 &&
    resolved.confidence < 0.72 &&
    !resolved.shouldClarify
  ) {
    violations.push(
      'Low-confidence ambiguous instruction must request clarification instead of speculative chart mutation.'
    );
    resolved.shouldClarify = true;
    resolved.requiresChartMutation = false;
    adjusted = true;
  }

  return { ok: violations.length === 0, violations, adjusted, resolved };
}

/**
 * Ensures advisory or educational prompts never expose mutation tools even if
 * an upstream structured interpretation misclassified them as a chart mutation.
 */
export function enforcePromptSafetyOnInterpretation(
  prompt: string,
  sem: SemanticInterpretation
): { interpretation: SemanticInterpretation; adjusted: boolean; notes: string[] } {
  const consistency = validateSemanticConsistency(sem);
  const notes = [...consistency.violations];
  let adjusted = consistency.adjusted;
  let current = consistency.resolved;

  if (isAdvisoryOrEducationalPrompt(prompt)) {
    const needsAnalysis = /\b(here|this chart|current|market|price|4h|1h|15m|trend|setup|looking|structure|price action)\b/i.test(
      prompt.toLowerCase()
    );
    if (
      current.requiresChartMutation ||
      current.requiresToolCall ||
      (current.primaryIntent !== 'explain' && current.primaryIntent !== 'analyze')
    ) {
      notes.push(
        `Advisory/educational prompt override: coerced intent "${current.primaryIntent}" to read-only "${needsAnalysis ? 'analyze' : 'explain'}".`
      );
      current = {
        ...current,
        primaryIntent: needsAnalysis ? 'analyze' : 'explain',
        requiresChartMutation: false,
        requiresToolCall: false,
        requestedOperations: [],
      };
      adjusted = true;
    }
  }

  return { interpretation: current, adjusted, notes };
}

export function validateSemanticInterpretation(raw: unknown): SemanticInterpretation | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const primaryIntent = String(obj.primaryIntent || '').trim() as SemanticInterpretation['primaryIntent'];
  if (!VALID_PRIMARY_INTENTS.has(primaryIntent)) return null;

  const toStringList = (val: unknown): string[] =>
    Array.isArray(val)
      ? val.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim())
      : [];

  const confRaw = typeof obj.confidence === 'number' && Number.isFinite(obj.confidence) ? obj.confidence : 0.7;
  const confidence = Math.max(0, Math.min(1, confRaw));
  const convIntentRaw = String(obj.conversationalIntent || '').trim() as ConversationalIntentCategory;
  const conversationalIntent = VALID_CONVERSATIONAL_INTENTS.has(convIntentRaw) ? convIntentRaw : undefined;
  const secondaryIntents = Array.isArray(obj.secondaryIntents)
    ? obj.secondaryIntents
        .map((x) => String(x || '').trim() as ConversationalIntentCategory)
        .filter((x) => VALID_CONVERSATIONAL_INTENTS.has(x))
    : undefined;

  const VALID_SUBTASK_STATUS = new Set([
    'pending',
    'in_progress',
    'completed',
    'awaiting_approval',
    'awaiting_clarification',
    'failed',
    'skipped',
    'cancelled',
  ]);
  const subtaskDependencies = Array.isArray(obj.subtaskDependencies)
    ? obj.subtaskDependencies
        .slice(0, 10)
        .map((item, idx) => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
          const st = item as Record<string, unknown>;
          const action = typeof st.action === 'string' ? st.action.trim().slice(0, 180) : '';
          if (!action) return null;
          const order =
            typeof st.order === 'number' && Number.isFinite(st.order) && st.order >= 1
              ? Math.round(st.order)
              : idx + 1;
          const readOnly = Boolean(st.readOnly);
          const requiresMutation =
            typeof st.requiresMutation === 'boolean' ? st.requiresMutation : !readOnly;
          const approvalRequired =
            typeof st.approvalRequired === 'boolean' ? st.approvalRequired : false;
          const dependsOn = Array.isArray(st.dependsOn)
            ? Array.from(
                new Set(
                  st.dependsOn
                    .filter((d): d is number => typeof d === 'number' && Number.isFinite(d) && d >= 1)
                    .map((d) => Math.round(d))
                )
              ).slice(0, 8)
            : [];
          const status =
            typeof st.status === 'string' && VALID_SUBTASK_STATUS.has(st.status)
              ? (st.status as NonNullable<SemanticInterpretation['subtaskDependencies']>[number]['status'])
              : undefined;
          const id =
            typeof st.id === 'string' && st.id.trim() ? st.id.trim().slice(0, 48) : `st_${order}`;
          return {
            id,
            order,
            action,
            ...(typeof st.kind === 'string' && st.kind.trim() ? { kind: st.kind.trim().slice(0, 32) } : {}),
            readOnly,
            requiresMutation,
            approvalRequired,
            dependsOn,
            ...(status ? { status } : {}),
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
    : undefined;

  const candidate: SemanticInterpretation = {
    primaryIntent,
    ...(conversationalIntent ? { conversationalIntent } : {}),
    ...(secondaryIntents && secondaryIntents.length > 0 ? { secondaryIntents } : {}),
    ...(typeof obj.normalizedMeaning === 'string' && obj.normalizedMeaning.trim()
      ? { normalizedMeaning: obj.normalizedMeaning.trim().slice(0, 300) }
      : {}),
    requiresChartMutation: Boolean(obj.requiresChartMutation),
    requiresToolCall: Boolean(obj.requiresToolCall),
    shouldClarify: Boolean(obj.shouldClarify),
    ...(typeof obj.readOnlyIntent === 'boolean' ? { readOnlyIntent: obj.readOnlyIntent } : {}),
    ambiguousReferences: toStringList(obj.ambiguousReferences),
    targetObjects: toStringList(obj.targetObjects),
    requestedOperations: toStringList(obj.requestedOperations),
    ...(Array.isArray(obj.inheritedReferences)
      ? { inheritedReferences: toStringList(obj.inheritedReferences) }
      : {}),
    ...(subtaskDependencies && subtaskDependencies.length > 0 ? { subtaskDependencies } : {}),
    confidence,
    reasoningSummary:
      typeof obj.reasoningSummary === 'string' && obj.reasoningSummary.trim()
        ? obj.reasoningSummary.trim().slice(0, 400)
        : 'Validated semantic interpretation.',
  };

  const consistency = validateSemanticConsistency(candidate);
  if (consistency.rejectReason) {
    return null;
  }
  return consistency.resolved;
}

export interface InterpretHeuristicContext {
  prompt: string;
  hasAttachment?: boolean;
  isVoiceTranscript?: boolean;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  conversationMemory?: Record<string, unknown> | null;
  conversationId?: string;
}

export function isClarificationAnswerPattern(text: string): boolean {
  const ql = text.trim().toLowerCase().replace(/[.!?,;:]+$/, '');
  if (!ql) return false;
  return (
    /^(the\s+)?(former|later|latter|first(\s+one)?|second(\s+one)?|third(\s+one)?|other(\s+one)?|last(\s+one)?|1|2|3|#1|#2|#3|option\s+[1-3]|swing\s+(lows|highs)|that(?:'s|\s+is)\s+the\s+one|yes,?\s*that(?:'s|\s+is)\s+the\s+one)$/i.test(ql) ||
    /\b(the\s+)?(former|later|latter|first\s+one|second\s+one|third\s+one|other\s+one|other\s+line)\b/i.test(ql) ||
    /^(use\s+)?(the\s+)?(first|second|third|other)\s+(one|ema|sma|indicator|line|drawing|level)\b/i.test(ql) ||
    /\b(the\s+one\s+with\s+(the\s+)?\d+(\s+period)?|with\s+(the\s+)?\d+(\s+period)?|period\s+\d+)\b/i.test(ql) ||
    /\b(no,?\s+)?(i\s+meant\s+)?the\s+[a-z]+\s+(line|drawing|ema|indicator|one)\b/i.test(ql) ||
    /\b(leave\s+that\s+one\s+alone\s+and\s+change\s+the\s+other(\s+one)?|change\s+the\s+other(\s+one)?)\b/i.test(ql)
  );
}

const VERBAL_APPROVAL_RE =
  /^(?:proceed|go\s+ahead|yes(?:\s*,?\s*(?:proceed|go\s+ahead|do\s+it|that'?s\s+(?:right|the\s+one)|confirm))?|do\s+it|continue|that'?s\s+right|yes)$/i;
const GENERAL_CONVERSATION_RE =
  /^(?:hi|hello|hey|yo|sup|good\s+(?:morning|afternoon|evening)|thanks?|thank\s+you|ok(?:ay)?|cool|got\s+it|bye|how\s+are\s+you)[.!?]*$/i;
const TIMEFRAME_TOKEN_RE = /\b(1s|1m|2m|3m|5m|10m|15m|30m|45m|1h|90m|2h|4h|6h|8h|12h|1d|3d|1w)\b/i;
const SYMBOL_ON_RE = /\bon\s+(?:the\s+)?([A-Z]{2,10}(?:USDT|USD|EUR|GBP|JPY|ZAR)?)\b/i;

function extractTargetChartOrWorkspace(
  prompt: string
): SemanticInterpretation['targetChartOrWorkspace'] | undefined {
  const tfMatch = prompt.match(TIMEFRAME_TOKEN_RE);
  const symMatch = prompt.match(SYMBOL_ON_RE);
  let symbol: string | undefined;
  if (symMatch?.[1]) {
    const candidate = symMatch[1].toUpperCase();
    if (!['THE', 'THIS', 'THERE', 'HERE', 'CHART', 'LINE', 'DAILY', 'WEEKLY'].includes(candidate)) {
      symbol = candidate;
    }
  }
  const workspaceAction = /\b(workspace|dock|undock|popout|template|settings|preferences|layout)\b/i.test(prompt)
    ? 'workspace_or_settings'
    : undefined;
  if (!symbol && !tfMatch && !workspaceAction) return undefined;
  return {
    ...(symbol ? { symbol } : {}),
    ...(tfMatch ? { timeframe: tfMatch[1].toLowerCase() } : {}),
    ...(workspaceAction ? { workspaceAction } : {}),
  };
}

function deriveConversationalIntent16(params: {
  primaryIntent: SemanticInterpretation['primaryIntent'];
  prompt: string;
  ql: string;
  hasCompound: boolean;
  isSelfCorrection: boolean;
  hasPendingClarification: boolean;
}): {
  conversationalIntent: ConversationalIntentCategory;
  secondaryIntents: ConversationalIntentCategory[];
} {
  const { primaryIntent, ql, hasCompound, isSelfCorrection, hasPendingClarification } = params;
  const secondary: ConversationalIntentCategory[] = [];

  if (/\b(?:cancel|never\s*mind|forget\s+it|dismiss|stop|abort)\b/i.test(ql) && primaryIntent !== 'chart_action') {
    return { conversationalIntent: 'cancellation', secondaryIntents: [] };
  }
  if (VERBAL_APPROVAL_RE.test(ql.replace(/[.!?,;:]+$/, ''))) {
    return {
      conversationalIntent: hasPendingClarification ? 'clarification' : 'approval',
      secondaryIntents: [],
    };
  }
  if (hasCompound) {
    if (/\b(explain|why|how)\b/i.test(ql)) secondary.push('educational_explanation');
    if (/\b(compare|versus|\bvs\b)\b/i.test(ql)) secondary.push('comparison');
    if (/\b(draw|mark|plot|line|trendline|support|resistance|fib)\b/i.test(ql)) secondary.push('drawing_operation');
    if (/\b(add|put|remove|change|modify|ema|rsi|macd|sma|vwap|bollinger)\b/i.test(ql)) {
      secondary.push('indicator_operation');
    }
    return { conversationalIntent: 'compound_task', secondaryIntents: secondary };
  }
  if (primaryIntent === 'follow_up_clarification') {
    return { conversationalIntent: 'clarification', secondaryIntents: [] };
  }
  if (primaryIntent === 'follow_up_correction' || isSelfCorrection) {
    return { conversationalIntent: 'correction', secondaryIntents: [] };
  }
  if (GENERAL_CONVERSATION_RE.test(ql)) {
    return { conversationalIntent: 'general_conversation', secondaryIntents: [] };
  }
  if (primaryIntent === 'open_module' || /\b(workspace|dock|undock|popout|template|settings|preferences)\b/i.test(ql)) {
    return { conversationalIntent: 'workspace_operation', secondaryIntents: [] };
  }
  if (primaryIntent === 'draw_object') {
    return { conversationalIntent: 'drawing_operation', secondaryIntents: [] };
  }
  if (primaryIntent === 'modify_indicator') {
    return { conversationalIntent: 'indicator_operation', secondaryIntents: [] };
  }
  if (
    primaryIntent === 'chart_action' &&
    /\b(rsi|ema|sma|wma|hma|kama|macd|vwap|avwap|bollinger|bb|keltner|donchian|supertrend|ichimoku|stoch|atr|adx|cci|mfi|obv|cvd|moving\s+average|indicator)\b/i.test(ql) &&
    !/\b(timeframe|tf|symbol|switch\s+to|do\s+the\s+same)\b/i.test(ql)
  ) {
    return { conversationalIntent: 'indicator_operation', secondaryIntents: [] };
  }
  if (primaryIntent === 'chart_action' || primaryIntent === 'create_alert') {
    return { conversationalIntent: 'chart_mutation', secondaryIntents: [] };
  }
  if (/\b(compare|comparison|versus|\bvs\.?\b|difference\s+between)\b/i.test(ql)) {
    return { conversationalIntent: 'comparison', secondaryIntents: [] };
  }
  if (/\b(recommend|suggest|what\s+should\s+i|would\s+.*\s+be\s+useful|should\s+i\s+add)\b/i.test(ql)) {
    return { conversationalIntent: 'recommendation', secondaryIntents: [] };
  }
  if (/\b(historical|backtest|analogues?|signal\s+history|worked\s+historically|in\s+the\s+past)\b/i.test(ql)) {
    return { conversationalIntent: 'historical_research', secondaryIntents: [] };
  }
  if (
    /\b(what(?:'s|\s+is)\s+happening|show\s+me\s+where|what\s+is\s+on\s+(?:my|the)\s+chart|inspect|where\s+(?:the\s+)?(?:previous|last)\s+move\s+started)\b/i.test(
      ql
    )
  ) {
    return { conversationalIntent: 'chart_inspection', secondaryIntents: [] };
  }
  if (primaryIntent === 'analyze' || /\b(regime|structure|order\s+flow|trend|setup|looking)\b/i.test(ql)) {
    return { conversationalIntent: 'market_analysis', secondaryIntents: [] };
  }
  return { conversationalIntent: 'educational_explanation', secondaryIntents: [] };
}

/**
 * Deterministic semantic analysis used alongside/in fallback of Gemini JSON classification.
 * Handles conversational questions vs mutations, follow-ups, corrections, and ordinal references.
 */
export function interpretUserPromptDeterministic(ctx: InterpretHeuristicContext): SemanticInterpretation {
  const rawPrompt = ctx.prompt.trim();
  const normalizedNlp = normalizeConversationalPrompt(rawPrompt, {
    isVoiceTranscript: ctx.isVoiceTranscript,
  });
  const prompt = normalizedNlp.selfCorrection.detected
    ? normalizedNlp.selfCorrection.retainedClause
    : normalizedNlp.normalizedPrompt || rawPrompt;
  const ql = prompt.toLowerCase();
  const mem = ctx.conversationMemory ?? {};
  const pendingClarification =
    mem.pendingClarification && typeof mem.pendingClarification === 'object'
      ? (mem.pendingClarification as Record<string, unknown>)
      : null;
  const isTargetConversation =
    !ctx.conversationId ||
    !pendingClarification?.conversationId ||
    pendingClarification.conversationId === ctx.conversationId;
  const hasValidPendingClarification = Boolean(pendingClarification) && isTargetConversation;

  const chartRefs =
    mem.chartRefs && typeof mem.chartRefs === 'object' ? (mem.chartRefs as Record<string, unknown>) : {};
  const hasRecentIndicator = Boolean(chartRefs.lastIndicatorUid || chartRefs.lastIndicatorId);
  const hasRecentDrawing = Boolean(chartRefs.lastDrawingId !== undefined || chartRefs.lastDrawingTool);
  const targetChartOrWorkspace = extractTargetChartOrWorkspace(prompt);
  const requestedParameters: Record<string, unknown> = {};
  const periodNumMatch = prompt.match(/\b(\d{1,3})\b/);
  if (periodNumMatch && !/\b\d+[smhdw]\b/i.test(periodNumMatch[0])) {
    requestedParameters.period = Number(periodNumMatch[1]);
  }
  if (normalizedNlp.relativeAdjustments && normalizedNlp.relativeAdjustments.length > 0) {
    requestedParameters.relativeAdjustment = normalizedNlp.relativeAdjustments[0];
  }
  if (normalizedNlp.negatedTargets && normalizedNlp.negatedTargets.length > 0) {
    requestedParameters.excludedTargets = normalizedNlp.negatedTargets;
  }
  if (targetChartOrWorkspace?.timeframe) {
    requestedParameters.timeframe = targetChartOrWorkspace.timeframe;
  }
  if (targetChartOrWorkspace?.symbol) {
    requestedParameters.symbol = targetChartOrWorkspace.symbol;
  }

  const subtaskDependencies =
    normalizedNlp.compoundSubtasks && normalizedNlp.compoundSubtasks.length >= 2
      ? normalizedNlp.compoundSubtasks.map((st) => ({
          id: `st_${st.order}`,
          order: st.order,
          action: st.clause,
          kind: st.kind,
          readOnly: st.readOnlyConstraint,
          requiresMutation: st.requiresMutation,
          approvalRequired: st.requiresApproval,
          dependsOn: st.dependsOn,
          status: 'pending' as const,
        }))
      : undefined;

  const inheritedReferences: string[] = [];
  if (/\b(?:that\s+one|the\s+other\s+one|the\s+other\s+line|same\s+thing|same\s+settings|same\s+changes)\b/i.test(ql)) {
    inheritedReferences.push(ql.match(/\b(?:that\s+one|the\s+other\s+one|the\s+other\s+line|same\s+thing|same\s+settings|same\s+changes)\b/i)![0]);
  } else if (/\b(it|that|this|its)\b/i.test(ql)) {
    inheritedReferences.push(ql.match(/\b(it|that|this|its)\b/i)![0]);
  }

  const buildBaseExtras = (
    primaryIntent: SemanticInterpretation['primaryIntent'],
    readOnlyIntent: boolean
  ): Partial<SemanticInterpretation> => {
    const { conversationalIntent, secondaryIntents } = deriveConversationalIntent16({
      primaryIntent,
      prompt,
      ql,
      hasCompound: Boolean(subtaskDependencies && subtaskDependencies.length >= 2),
      isSelfCorrection: normalizedNlp.selfCorrection.detected,
      hasPendingClarification: hasValidPendingClarification,
    });
    return {
      originalPrompt: rawPrompt,
      normalizedMeaning: prompt,
      conversationalIntent,
      ...(secondaryIntents.length > 0 ? { secondaryIntents } : {}),
      readOnlyIntent,
      ...(targetChartOrWorkspace ? { targetChartOrWorkspace } : {}),
      ...(Object.keys(requestedParameters).length > 0 ? { requestedParameters } : {}),
      ...(inheritedReferences.length > 0 ? { inheritedReferences } : {}),
      ...(subtaskDependencies ? { subtaskDependencies } : {}),
    };
  };

  // Cancellation of pending clarification ("cancel", "nevermind", "forget it", "dismiss", "stop")
  if (
    hasValidPendingClarification &&
    /^(cancel(\s+that)?|never\s*mind(\s+that)?|forget\s+it|dismiss|stop|abort)$/i.test(ql.replace(/[.!?,;:]+$/, ''))
  ) {
    return {
      primaryIntent: 'explain',
      ...buildBaseExtras('explain', true),
      conversationalIntent: 'cancellation',
      requiresChartMutation: false,
      requiresToolCall: false,
      shouldClarify: false,
      ambiguousReferences: [],
      targetObjects: [],
      requestedOperations: ['cancel_pending_clarification'],
      confidence: 0.95,
      reasoningSummary: 'User explicitly cancelled pending clarification.',
    };
  }

  // Follow-up clarification turn
  if (hasValidPendingClarification && isClarificationAnswerPattern(prompt)) {
    return {
      primaryIntent: 'follow_up_clarification',
      ...buildBaseExtras('follow_up_clarification', false),
      requiresChartMutation: true,
      requiresToolCall: true,
      shouldClarify: false,
      ambiguousReferences: [prompt],
      targetObjects: ['pending_clarification'],
      requestedOperations: ['resolve_pending_clarification'],
      confidence: 0.94,
      reasoningSummary: 'Resolved conversational response against active pending clarification.',
    };
  }

  // Standalone short verbal approval ("Proceed.", "Go ahead.", "Do it.", "Continue.") without bypassing ApprovalLifecycleController
  if (VERBAL_APPROVAL_RE.test(ql.replace(/[.!?,;:]+$/, ''))) {
    return {
      primaryIntent: hasValidPendingClarification ? 'follow_up_clarification' : 'explain',
      ...buildBaseExtras(hasValidPendingClarification ? 'follow_up_clarification' : 'explain', !hasValidPendingClarification),
      conversationalIntent: hasValidPendingClarification ? 'clarification' : 'approval',
      requiresChartMutation: false,
      requiresToolCall: false,
      shouldClarify: !hasValidPendingClarification,
      ambiguousReferences: hasValidPendingClarification ? [prompt] : ['pending_approval_or_action'],
      targetObjects: [],
      requestedOperations: ['confirm_or_proceed'],
      confidence: 0.85,
      reasoningSummary: 'Short approval/continuation phrase requires active pending context and explicit confirmation policy.',
    };
  }

  // Follow-up parameter correction ("Actually, make it 50", "Actually, use 21 instead", "Make that one a little slower", "change it back")
  if (
    !/\b(?:twice\s+as\s+fast|twice\s+the\s+speed|half\s+(?:as\s+fast|the\s+speed)|replay|playback)\b/i.test(ql) &&
    (/^(?:actually,?\s*)?(?:use\s+\d+(?:\s+instead)?|make\s+(?:it|that(?:\s+one)?)\s+(?:\d+|(?:a\s+little\s+|slightly\s+)?(?:slower|faster|quicker)))$/i.test(
      ql.replace(/[.!?]+$/, '')
    ) ||
      ((hasRecentIndicator || hasRecentDrawing) &&
        (/^(actually|instead|nevermind that|oops|make\s+it|change\s+it|switch\s+it|back\s+to|use\s+\d+)\b/i.test(ql) ||
          /\b(change|update|modify|set|make|revert)\s+(it|that|that\s+one|that\s+line|its\s+period|that\s+indicator)\b/i.test(ql))))
  ) {
    const isDrawingTarget = hasRecentDrawing && /\bline|trend|drawing\b/i.test(ql);
    const targetId = isDrawingTarget
      ? String(chartRefs.lastDrawingTool || `drawing#${String(chartRefs.lastDrawingId ?? '')}`)
      : hasRecentIndicator
        ? String(chartRefs.lastIndicatorId || chartRefs.lastIndicatorUid || 'recent_indicator')
        : 'referenced_indicator';
    const needsClarifyMissingTarget = !hasRecentIndicator && !hasRecentDrawing;
    return {
      primaryIntent: 'follow_up_correction',
      ...buildBaseExtras('follow_up_correction', needsClarifyMissingTarget),
      requiresChartMutation: !needsClarifyMissingTarget,
      requiresToolCall: true,
      shouldClarify: needsClarifyMissingTarget,
      ambiguousReferences: needsClarifyMissingTarget
        ? ['referenced_target']
        : [/\bthat\s+line\b/i.test(ql) ? 'that line' : 'it'],
      targetObjects: needsClarifyMissingTarget ? [] : [targetId],
      requestedOperations: ['modify'],
      confidence: needsClarifyMissingTarget ? 0.65 : 0.85,
      reasoningSummary: needsClarifyMissingTarget
        ? 'Follow-up parameter adjustment lacks a clear recent target object; clarification needed.'
        : `Conversational follow-up correction targeting recent object (${targetId}).`,
    };
  }

  // Explicit no-mutation / explain-before-acting / rationale / compare-both turns must remain strictly read-only
  if (
    EXPLICIT_NO_MUTATION_RE.test(rawPrompt) ||
    normalizedNlp.hasExplicitNoMutationConstraint ||
    READONLY_FOLLOWUP_RE.test(ql)
  ) {
    const needsAnalysis = /\b(compare|here|this chart|current|market|price|trend|setup|structure|rsi|macd|ema|move|4h|1h|15m|1d|1w)\b/i.test(
      ql
    );
    return {
      primaryIntent: needsAnalysis ? 'analyze' : 'explain',
      ...buildBaseExtras(needsAnalysis ? 'analyze' : 'explain', true),
      requiresChartMutation: false,
      requiresToolCall: false,
      shouldClarify: false,
      ambiguousReferences: [],
      targetObjects: [],
      requestedOperations: [],
      confidence: 0.91,
      reasoningSummary: 'Explicit read-only, no-mutation, inspection, or rationale/comparison follow-up constraint.',
    };
  }

  // Pure discussion / advisory / comparative / educational questions
  const asksAdvisoryOrWhy =
    (/^(why|would|should|could|what(?:['’]?s|\s+is|\s+are|\s+was|\s+were|\s+does|\s+would|\s+do|\s+happens|\s+would\s+happen)|how\s+(?:does|do|to\s+read|much|many|far)|are\s+(?:any|there)|is\s+replay\s+active|explain|compare|define|describe)\b/i.test(ql) ||
      /\b(useful here|good here|help on this|would you recommend|what would you recommend|what should i add|would .* be useful|looking weaker|looking stronger|difference between|different reading|what do you see|still\s+warming\s+up|historical\s+data\s+gaps?|historical\s+coverage|confirmed\s+(?:candle|bar)|available\s+before\s+(?:this|the)\s+(?:candle|bar))\b/i.test(ql)) &&
    !/\b(add|put|throw\s+on|attach|apply|remove|drop|delete|draw|plot|mark|change|switch|set|hide|show|make|start|stop|play|pause|resume|step|jump|seek|rewind)\b/i.test(ql);
  if (asksAdvisoryOrWhy) {
    const needsAnalysis = /\b(here|this chart|current|market|price|4h|1h|15m|1d|1w|trend|setup|looking|structure|price action|move|replay|timestamp|coverage|warm(?:ing)?[\s-]*up|gaps?|candle|bar|data\s+is\s+available)\b/i.test(ql);
    return {
      primaryIntent: needsAnalysis ? 'analyze' : 'explain',
      ...buildBaseExtras(needsAnalysis ? 'analyze' : 'explain', true),
      requiresChartMutation: false,
      requiresToolCall: false,
      shouldClarify: false,
      ambiguousReferences: [],
      targetObjects: [],
      requestedOperations: [],
      confidence: 0.86,
      reasoningSummary: 'Advisory, comparative, or educational question without chart mutation request.',
    };
  }

  let baseIntent = classifyUserIntent(prompt, Boolean(ctx.hasAttachment));
  if (
    normalizedNlp.selfCorrection.detected &&
    (baseIntent === 'explain' || baseIntent === 'analyze')
  ) {
    const fullIntent = classifyUserIntent(normalizedNlp.normalizedPrompt, Boolean(ctx.hasAttachment));
    if (
      fullIntent === 'chart_action' ||
      fullIntent === 'modify_indicator' ||
      fullIntent === 'draw_object'
    ) {
      baseIntent = fullIntent;
    }
  }

  const scriptClarification = checkMevoScriptClarificationNeed(prompt);
  if (baseIntent === 'script_or_strategy' && scriptClarification.needsClarification) {
    return {
      primaryIntent: 'script_or_strategy',
      ...buildBaseExtras('script_or_strategy', true),
      requiresChartMutation: false,
      requiresToolCall: true,
      shouldClarify: true,
      ambiguousReferences: ['unspecified_custom_indicator'],
      targetObjects: ['custom_indicator'],
      requestedOperations: ['create_script'],
      confidence: 0.66,
      reasoningSummary: 'Underspecified custom MEVO Script request requires logic/output clarification before code generation.',
    };
  }

  const requiresMutation =
    baseIntent === 'chart_action' ||
    baseIntent === 'modify_indicator' ||
    baseIntent === 'draw_object' ||
    baseIntent === 'open_module';

  const negatedSet = new Set((normalizedNlp.negatedTargets ?? []).map((t) => t.toLowerCase()));
  const isTargetProtected = (candidate: string) => {
    const cl = candidate.toLowerCase();
    for (const neg of negatedSet) {
      if (neg === cl || neg.includes(cl) || cl.includes(neg)) return true;
    }
    return false;
  };

  const targetObjects: string[] = [];
  for (const ind of [
    'rsi', 'macd', 'ema', 'sma', 'moving average', 'vwap', 'bollinger', 'bollinger bands', 'bb', 'atr',
    'stoch', 'supertrend', '10am open key levels', 'indicators', 'extra indicators',
  ]) {
    if (ql.includes(ind) && !isTargetProtected(ind)) targetObjects.push(ind);
  }
  for (const obj of ['trendline', 'line', 'support', 'resistance', 'fibonacci', 'fib', 'rectangle', 'hline', 'lows', 'highs']) {
    if (ql.includes(obj) && !isTargetProtected(obj)) targetObjects.push(obj);
  }

  const isExplicitReplayControlTurn =
    baseIntent === 'chart_action' &&
    /\b(replay|playback|pause\s+it|resume\s+it|make\s+it\s+run|twice\s+as\s+fast|half\s+(?:the\s+)?speed|step\s+(?:forward|back)|move\s+(?:forward|back)|go\s+back\s+(?:one|to\s+(?:yesterday|the\s+(?:beginning|last|previous)))|jump\s+to\s+(?:the\s+)?(?:beginning|start|end|next\s+session|previous\s+session)|last\s+candle|yesterday'?s\s+session|seek\s+(?:replay\s+)?to)\b/i.test(
      ql
    );
  if (isExplicitReplayControlTurn && !targetObjects.includes('replay')) {
    targetObjects.push('replay');
  }

  const requestedOperations: string[] = [];
  if (isExplicitReplayControlTurn) requestedOperations.push('control_replay');
  if (/\b(add|put|throw|attach|apply|enable|show)\b/i.test(ql)) requestedOperations.push('add');
  if (/\b(remove|delete|drop|get rid of|hide|disable|clean)\b/i.test(ql)) requestedOperations.push('remove');
  if (/\b(change|modify|update|set|adjust|make|use)\b/i.test(ql)) requestedOperations.push('modify');
  if (/\b(draw|mark|plot|connect|sketch)\b/i.test(ql)) requestedOperations.push('draw');
  if (/\b(explain|what you changed|summarize|summarise|tell me)\b/i.test(ql)) requestedOperations.push('explain');
  if (/\b(do\s+the\s+same|same\s+thing|same\s+changes)\b/i.test(ql)) requestedOperations.push('replay_previous_operation');

  const isCompoundExplainAndDraw =
    normalizedNlp.isCompoundExplainAndAction && baseIntent === 'draw_object';
  const ambiguousReferences: string[] = [];
  if (/\b(the\s+other\s+one)\b/i.test(ql)) ambiguousReferences.push('the other one');
  else if (/\b(the\s+other\s+line)\b/i.test(ql)) ambiguousReferences.push('the other line');
  else if (/\b(that\s+line)\b/i.test(ql)) ambiguousReferences.push('that line');
  else if (/\b(same\s+changes|do\s+the\s+same(?:\s+thing)?)\b/i.test(ql)) ambiguousReferences.push('same changes');
  else if (/\b(extra\s+indicators)\b/i.test(ql)) ambiguousReferences.push('extra indicators');
  else if (
    !isCompoundExplainAndDraw &&
    !isExplicitReplayControlTurn &&
    targetObjects.length === 0 &&
    !/\bthis\s+(?:chart|setup|pattern|strategy|indicator|market|move|trend|level|approach)\b/i.test(
      ql
    ) &&
    /\b(it|that|this|former|later|latter|other)\b/i.test(ql)
  ) {
    ambiguousReferences.push('pronoun_or_ordinal');
  }

  const isGenericIndTarget =
    /\b(remove|delete|drop|modify|change)\s+(the\s+)?indicator\b/i.test(ql) &&
    (targetObjects.length === 0 || (targetObjects.length === 1 && targetObjects[0] === 'indicators'));
  const isGenericLineTarget =
    /\b(remove|delete|drop)\s+(the\s+|that\s+|this\s+)?(line|drawing)\b/i.test(ql) && !hasRecentDrawing;

  if (isGenericIndTarget) ambiguousReferences.push('unspecified_indicator');
  if (isGenericLineTarget) ambiguousReferences.push('unspecified_drawing');

  const hasAnyPriorActionOrParams = Boolean(
    (Array.isArray(mem.executedActions) && mem.executedActions.length > 0) ||
      (mem.lastRequestedParameters && typeof mem.lastRequestedParameters === 'object') ||
      hasRecentIndicator ||
      hasRecentDrawing
  );

  const isAmbiguousChartTarget =
    ambiguousReferences.includes('the other one') ||
    ambiguousReferences.includes('the other line') ||
    ambiguousReferences.includes('extra indicators') ||
    ambiguousReferences.includes('unspecified_indicator') ||
    ambiguousReferences.includes('unspecified_drawing') ||
    (ambiguousReferences.includes('pronoun_or_ordinal') && !hasRecentIndicator && !hasRecentDrawing) ||
    (ambiguousReferences.includes('that line') && !hasRecentDrawing) ||
    (ambiguousReferences.includes('same changes') && !hasAnyPriorActionOrParams);

  const shouldClarify =
    isAmbiguousChartTarget && requiresMutation && !isCompoundExplainAndDraw && !isExplicitReplayControlTurn;

  const explicitTargetAndOp =
    targetObjects.length > 0 && requestedOperations.length > 0 && ambiguousReferences.length === 0;
  const confidence =
    ambiguousReferences.length > 0
      ? 0.68
      : explicitTargetAndOp
        ? 0.92
        : 0.78;

  return {
    primaryIntent: baseIntent,
    ...buildBaseExtras(baseIntent, !requiresMutation),
    requiresChartMutation: shouldClarify ? false : requiresMutation,
    requiresToolCall: shouldClarify ? true : requiresMutation || baseIntent === 'create_alert',
    shouldClarify,
    ambiguousReferences,
    targetObjects,
    requestedOperations,
    confidence,
    reasoningSummary: shouldClarify
      ? `Ambiguous target (${ambiguousReferences.join(', ')}) requires clarification before chart execution.`
      : normalizedNlp.selfCorrection.detected
        ? `Classified as "${baseIntent}" after applying self-correction (${normalizedNlp.selfCorrection.cuePhrase}).`
        : `Classified as "${baseIntent}" from natural-language phrasing.`,
  };
}

/**
 * Decides whether a prompt warrants calling Gemini's structured semantic interpreter
 * before main tool execution, avoiding unnecessary extra round-trips on unambiguous commands,
 * attachments, scripts, or continuation turns while ensuring conversational/implicit prompts get rich NLU.
 */
export function shouldUseStructuredInterpreter(params: {
  prompt: string;
  hasAttachment: boolean;
  isContinuationTurn: boolean;
  deterministic: SemanticInterpretation;
}): boolean {
  if (params.isContinuationTurn || params.hasAttachment) return false;
  if (params.deterministic.primaryIntent === 'script_or_strategy') return false;

  const trimmed = params.prompt.trim();
  const ql = trimmed.toLowerCase();
  if (!ql) return false;

  const words = ql.split(/\s+/).filter(Boolean);
  if (words.length < 3 && !ql.includes('?')) {
    return false;
  }

  if (/^(run quant audit|analyze\s+[a-z0-9]+)$/i.test(ql)) {
    return false;
  }

  const hasConversationalPhrase =
    params.deterministic.ambiguousReferences.length > 0 ||
    ql.includes('?') ||
    /\b(on here|let's|as well|other one|that line|actually|those two|keep the chart|extra indicator|recommend|suggest|weaker|stronger|same changes|why|would|should|could|compare both|different approach|what i meant|same settings|before doing anything|without changing)\b/i.test(
      ql
    );

  if (hasConversationalPhrase) {
    return true;
  }

  if (params.deterministic.confidence >= 0.9) {
    return false;
  }

  const hasChartCue =
    params.deterministic.targetObjects.length > 0 ||
    params.deterministic.requestedOperations.length > 0;
  return hasChartCue && params.deterministic.confidence < 0.88 && words.length >= 4;
}

export interface GeminiJsonInterpretClient {
  interactions: {
    create: (
      params: Record<string, unknown>,
      options?: { signal?: AbortSignal }
    ) => Promise<unknown>;
  };
}

/**
 * Detailed variant of `interpretWithGeminiStructured` that truthfully reports whether
 * the accepted interpretation originated from Gemini or the deterministic fallback,
 * plus any consistency adjustments or fallback reasons.
 */
export async function interpretWithGeminiStructuredDetailed(params: {
  client: GeminiJsonInterpretClient;
  model: string;
  prompt: string;
  chartContext: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  conversationMemory?: Record<string, unknown> | null;
  signal?: AbortSignal;
}): Promise<SemanticInterpretationResult> {
  const deterministicRaw = interpretUserPromptDeterministic({
    prompt: params.prompt,
    history: params.history,
    conversationMemory: params.conversationMemory,
  });
  const deterministicSafe = enforcePromptSafetyOnInterpretation(params.prompt, deterministicRaw);

  const fallback = (reason: string): SemanticInterpretationResult => ({
    interpretation: deterministicSafe.interpretation,
    source: 'deterministic_fallback',
    usedStructuredInterpreter: false,
    fallbackReason: reason,
    consistencyAdjusted: deterministicSafe.adjusted,
    consistencyNotes: deterministicSafe.notes,
  });

  try {
    const resp = (await params.client.interactions.create(
      {
        model: params.model,
        input: [
          ...params.history.slice(-4).map((h) => ({
            type: h.role === 'user' ? 'user_input' : 'model_output',
            content: [{ type: 'text', text: h.text }],
          })),
          {
            type: 'user_input',
            content: [
              {
                type: 'text',
                text: `Classify user intent and resolve references.\nMemory: ${JSON.stringify(params.conversationMemory || {})}\nTelemetry: ${params.chartContext.slice(0, 1200)}\nUser: ${params.prompt}`,
              },
            ],
          },
        ],
        system_instruction:
          'Classify the MEVO Charts user message into valid JSON matching the schema. Distinguish advisory/educational/recommendation questions ("What would you recommend adding?", "Why is this setup looking weaker?", "Why is RSI useful?") with requiresChartMutation=false and requiresToolCall=false from explicit or conversational chart change requests with requiresChartMutation=true. Resolve references ("the other one", "that line", "make it 50", "same changes") using Memory and Telemetry.',
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: SEMANTIC_INTERPRETATION_SCHEMA,
        },
        stream: false,
        store: false,
      },
      params.signal ? { signal: params.signal } : undefined
    )) as {
      output_text?: string;
      text?: string;
      outputs?: Array<{ text?: string }>;
      steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
      [Symbol.asyncIterator]?: unknown;
    } | null;

    if (!resp) {
      return fallback('Empty response from Gemini structured interpreter.');
    }
    if (typeof resp[Symbol.asyncIterator] === 'function') {
      return fallback('Unexpected streaming response from Gemini structured interpreter.');
    }

    const stepsText = Array.isArray(resp.steps)
      ? resp.steps
          .filter((s) => s.type === 'model_output')
          .flatMap((s) => s.content || [])
          .filter((c) => c.type === 'text' && typeof c.text === 'string')
          .map((c) => c.text || '')
          .join('')
      : '';

    const rawText =
      resp.output_text ||
      resp.text ||
      resp.outputs?.map((o) => o.text || '').join('') ||
      stepsText ||
      '';

    if (!rawText.trim()) {
      return fallback('Gemini structured interpreter returned no text payload.');
    }

    const cleaned = rawText
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    const rawJson: unknown = JSON.parse(cleaned);
    const validated = validateSemanticInterpretation(rawJson);
    if (!validated) {
      return fallback('Gemini structured interpretation failed schema or consistency validation.');
    }

    const safety = enforcePromptSafetyOnInterpretation(params.prompt, validated);
    const preObj = (rawJson && typeof rawJson === 'object' ? rawJson : {}) as Record<string, unknown>;
    const rawReadonlyContradiction =
      READONLY_PRIMARY_INTENTS.has(validated.primaryIntent) &&
      (Boolean(preObj.requiresChartMutation) || Boolean(preObj.requiresToolCall));
    const rawClarifyContradiction = Boolean(preObj.shouldClarify) && Boolean(preObj.requiresChartMutation);
    const consistencyNotes = [...safety.notes];
    if (rawReadonlyContradiction) {
      consistencyNotes.push(
        `Coerced contradictory read-only flags on "${validated.primaryIntent}" to false.`
      );
    }
    if (rawClarifyContradiction) {
      consistencyNotes.push('Coerced shouldClarify+requiresChartMutation to requiresChartMutation=false.');
    }

    return {
      interpretation: safety.interpretation,
      source: 'gemini_structured',
      usedStructuredInterpreter: true,
      consistencyAdjusted: safety.adjusted || rawReadonlyContradiction || rawClarifyContradiction,
      consistencyNotes,
    };
  } catch (err) {
    return fallback(
      err instanceof Error && err.message
        ? `Gemini structured interpreter failed: ${err.message}`
        : 'Gemini structured interpreter failed.'
    );
  }
}

/**
 * Gemini-backed structured semantic interpreter wired into the production chat flow.
 * Safely falls back to deterministic interpretation when upstream mocks, non-JSON stream responses,
 * or timeout constraints apply.
 */
export async function interpretWithGeminiStructured(params: {
  client: GeminiJsonInterpretClient;
  model: string;
  prompt: string;
  chartContext: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  conversationMemory?: Record<string, unknown> | null;
  signal?: AbortSignal;
}): Promise<SemanticInterpretation> {
  const res = await interpretWithGeminiStructuredDetailed(params);
  return res.interpretation;
}

export function semanticIntentToAiIntent(sem: SemanticInterpretation): AiRequestIntent {
  if (sem.primaryIntent === 'follow_up_correction') return 'modify_indicator';
  if (sem.primaryIntent === 'follow_up_clarification') return 'chart_action';
  return sem.primaryIntent;
}

const UNSAFE_MEM_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_MEM_CONTEXT_CHARS = 3500;
const MAX_MEM_PARAMS_CHARS = 1200;

function safeJsonBounded(value: unknown, maxLen: number): string {
  try {
    const clean = (v: unknown, depth = 0): unknown => {
      if (depth > 4) return undefined;
      if (v === null || typeof v === 'boolean' || typeof v === 'number') {
        return typeof v === 'number' && !Number.isFinite(v) ? undefined : v;
      }
      if (typeof v === 'string') return v.slice(0, 120);
      if (Array.isArray(v)) return v.slice(0, 10).map((item) => clean(item, depth + 1));
      if (typeof v === 'object') {
        const out: Record<string, unknown> = {};
        let count = 0;
        for (const k of Object.keys(v as Record<string, unknown>)) {
          if (UNSAFE_MEM_KEYS.has(k) || count >= 12) continue;
          if (!Object.prototype.hasOwnProperty.call(v, k)) continue;
          const nextVal = clean((v as Record<string, unknown>)[k], depth + 1);
          if (nextVal !== undefined) {
            out[k] = nextVal;
            count++;
          }
        }
        return out;
      }
      return undefined;
    };
    const serialized = JSON.stringify(clean(value));
    if (!serialized || serialized === '{}') return '';
    return serialized.length <= maxLen ? serialized : serialized.slice(0, maxLen);
  } catch {
    return '';
  }
}

export function formatConversationMemoryContext(
  mem?: Record<string, unknown> | null,
  opts?: { conversationId?: string; symbol?: string; timeframe?: string; nowMs?: number }
): string {
  if (!mem || typeof mem !== 'object') return '';
  const nowMs = opts?.nowMs ?? Date.now();
  const activeConvId = opts?.conversationId?.trim();
  const activeSymbol = opts?.symbol?.trim().toUpperCase();
  const activeTf = opts?.timeframe?.trim().toLowerCase();
  const parts: string[] = [];

  if (typeof mem.summary === 'string' && mem.summary.trim()) {
    parts.push(`Summary: ${mem.summary.trim().slice(0, 400)}`);
  }
  if (mem.chartRefs && typeof mem.chartRefs === 'object' && !Array.isArray(mem.chartRefs)) {
    const refs = mem.chartRefs as Record<string, unknown>;
    const refItems: string[] = [];
    if (refs.lastIndicatorUid || refs.lastIndicatorId) {
      refItems.push(
        `lastIndicator=${String(refs.lastIndicatorId || '').slice(0, 48)}(uid=${String(refs.lastIndicatorUid || '').slice(0, 64)})`
      );
    }
    if (refs.lastModifiedIndicator && typeof refs.lastModifiedIndicator === 'object') {
      const lm = refs.lastModifiedIndicator as Record<string, unknown>;
      refItems.push(
        `lastModified=${String(lm.id || '').slice(0, 48)}(uid=${String(lm.uid || '').slice(0, 64)},period=${String(lm.period ?? '').slice(0, 16)})`
      );
    }
    if (refs.lastDrawingId !== undefined || refs.lastDrawingTool) {
      refItems.push(
        `lastDrawing=#${String(refs.lastDrawingId ?? '').slice(0, 24)}(${String(refs.lastDrawingTool || '').slice(0, 32)}${refs.lastDrawingLabel ? `,label=${String(refs.lastDrawingLabel).slice(0, 60)}` : ''})`
      );
    }
    if (refItems.length) parts.push(`ActiveReferences: ${refItems.join(', ')}`);
  }
  if (mem.lastInspectedObject && typeof mem.lastInspectedObject === 'object' && !Array.isArray(mem.lastInspectedObject)) {
    const ins = mem.lastInspectedObject as Record<string, unknown>;
    const insSymbol = typeof ins.symbol === 'string' ? ins.symbol.trim().toUpperCase() : '';
    const insTf = typeof ins.timeframe === 'string' ? ins.timeframe.trim().toLowerCase() : '';
    const matchesChart = (!activeSymbol || !insSymbol || insSymbol === activeSymbol) && (!activeTf || !insTf || insTf === activeTf);
    if (matchesChart) {
      if (ins.kind === 'drawing') {
        parts.push(
          `LastInspectedObject: drawing:#${String(ins.drawingId ?? '').slice(0, 24)}(tool=${String(ins.tool || ins.id || '').slice(0, 32)},label="${String(ins.label || '').slice(0, 60)}"${insSymbol ? `,symbol=${insSymbol}` : ''}${insTf ? `,tf=${insTf}` : ''})`
        );
      } else {
        parts.push(
          `LastInspectedObject: ${String(ins.kind || 'chart').slice(0, 24)}:${String(ins.label || ins.id || ins.uid || '').slice(0, 80)}`
        );
      }
    }
  }

  // Prefer task-scoped parameter context and exclude expired or cross-conversation/cross-chart contexts
  if (mem.lastRequestedParameterContext && typeof mem.lastRequestedParameterContext === 'object' && !Array.isArray(mem.lastRequestedParameterContext)) {
    const ctx = mem.lastRequestedParameterContext as Record<string, unknown>;
    const ctxConvId = typeof ctx.conversationId === 'string' ? ctx.conversationId.trim() : '';
    const ctxSymbol = typeof ctx.symbol === 'string' ? ctx.symbol.trim().toUpperCase() : '';
    const ctxTf = typeof ctx.timeframe === 'string' ? ctx.timeframe.trim().toLowerCase() : '';
    const expiresAt = typeof ctx.expiresAtMs === 'number' && Number.isFinite(ctx.expiresAtMs) ? ctx.expiresAtMs : undefined;
    const validConv = !activeConvId || !ctxConvId || ctxConvId === activeConvId;
    const validTtl = expiresAt === undefined || nowMs <= expiresAt;
    const validChart = (!activeSymbol || !ctxSymbol || ctxSymbol === activeSymbol) && (!activeTf || !ctxTf || ctxTf === activeTf);
    if (validConv && validTtl && validChart && ctx.parameters && typeof ctx.parameters === 'object') {
      const json = safeJsonBounded(ctx.parameters, MAX_MEM_PARAMS_CHARS);
      if (json) {
        const taskTag = typeof ctx.taskId === 'string' ? ` task=${ctx.taskId.slice(0, 48)}` : '';
        parts.push(`LastRequestedParameters(${taskTag.trim() || 'active'}): ${json}`);
      }
    }
  } else if (mem.lastRequestedParameters && typeof mem.lastRequestedParameters === 'object' && !Array.isArray(mem.lastRequestedParameters)) {
    const json = safeJsonBounded(mem.lastRequestedParameters, MAX_MEM_PARAMS_CHARS);
    if (json) parts.push(`LastRequestedParameters: ${json}`);
  }

  if (mem.incompleteCompoundTask && typeof mem.incompleteCompoundTask === 'object' && !Array.isArray(mem.incompleteCompoundTask)) {
    const ct = mem.incompleteCompoundTask as Record<string, unknown>;
    const ctConvId = typeof ct.conversationId === 'string' ? ct.conversationId.trim() : '';
    const ctSymbol = typeof ct.symbol === 'string' ? ct.symbol.trim().toUpperCase() : '';
    const ctTf = typeof ct.timeframe === 'string' ? ct.timeframe.trim().toLowerCase() : '';
    const ctExpires = typeof ct.expiresAtMs === 'number' && Number.isFinite(ct.expiresAtMs) ? ct.expiresAtMs : undefined;
    const ctStatus = typeof ct.status === 'string' ? ct.status : 'in_progress';
    const validCt =
      ctStatus !== 'cancelled' &&
      ctStatus !== 'completed' &&
      (!activeConvId || !ctConvId || ctConvId === activeConvId) &&
      (ctExpires === undefined || nowMs <= ctExpires) &&
      (!activeSymbol || !ctSymbol || ctSymbol === activeSymbol) &&
      (!activeTf || !ctTf || ctTf === activeTf);
    if (validCt) {
      const completed = Array.isArray(ct.completedClauses)
        ? ct.completedClauses.slice(0, 8).map((c) => String(c).slice(0, 80))
        : [];
      const remaining = Array.isArray(ct.remainingClauses)
        ? ct.remainingClauses.slice(0, 8).map((c) => String(c).slice(0, 80))
        : [];
      const subtaskSummary = Array.isArray(ct.subtasks)
        ? ct.subtasks
            .slice(0, 8)
            .map((s) => {
              const st = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
              return `${String(st.id || `st_${st.order ?? ''}`).slice(0, 24)}:${String(st.status || 'pending').slice(0, 24)}`;
            })
            .join(', ')
        : '';
      parts.push(
        `IncompleteCompoundTask: "${String(ct.taskText || '').slice(0, 120)}" | status=${ctStatus} | completed=[${completed.join('; ')}] | remaining=[${remaining.join('; ')}]${subtaskSummary ? ` | subtasks=[${subtaskSummary}]` : ''}`
      );
    }
  }
  if (mem.pendingClarification && typeof mem.pendingClarification === 'object' && !Array.isArray(mem.pendingClarification)) {
    const pc = mem.pendingClarification as Record<string, unknown>;
    const pcConvId = typeof pc.conversationId === 'string' ? pc.conversationId.trim() : '';
    const pcExpires = typeof pc.expiresAtMs === 'number' && Number.isFinite(pc.expiresAtMs) ? pc.expiresAtMs : undefined;
    if ((!activeConvId || !pcConvId || pcConvId === activeConvId) && (pcExpires === undefined || nowMs <= pcExpires)) {
      const paramsJson = safeJsonBounded(pc.pendingParameters || {}, 400);
      parts.push(
        `PendingClarification: op=${String(pc.operation || '').slice(0, 40)}, question="${String(pc.question || '').slice(0, 180)}"${paramsJson ? `, params=${paramsJson}` : ''}`
      );
    }
  }
  if (Array.isArray(mem.previousCorrections) && mem.previousCorrections.length > 0) {
    const corrJson = safeJsonBounded(mem.previousCorrections.slice(-3), 400);
    if (corrJson) parts.push(`RecentCorrections: ${corrJson}`);
  }
  if (Array.isArray(mem.executedActions) && mem.executedActions.length > 0) {
    const recent = mem.executedActions
      .slice(-5)
      .map((a: unknown) => {
        const obj = (a && typeof a === 'object' ? a : {}) as Record<string, unknown>;
        return `${String(obj.toolName || '').slice(0, 40)}:${String(obj.status || '').slice(0, 24)}(${String(obj.summary || '').slice(0, 80)})`;
      })
      .join('; ');
    if (recent) parts.push(`RecentExecutedActions: ${recent}`);
  }
  if (mem.dialogueState && typeof mem.dialogueState === 'object' && !Array.isArray(mem.dialogueState)) {
    const ds = mem.dialogueState as Record<string, unknown>;
    const dsParts: string[] = [];
    if (typeof ds.taskStatus === 'string' && ds.taskStatus !== 'idle') {
      dsParts.push(`status=${ds.taskStatus.slice(0, 32)}`);
    }
    if (typeof ds.activeTask === 'string' && ds.activeTask.trim()) {
      dsParts.push(`activeTask="${ds.activeTask.trim().slice(0, 140)}"`);
    }
    if (typeof ds.lastCompletedStep === 'string' && ds.lastCompletedStep.trim()) {
      dsParts.push(`completed="${ds.lastCompletedStep.trim().slice(0, 100)}"`);
    }
    if (typeof ds.currentWorkflowStage === 'string' && ds.currentWorkflowStage.trim()) {
      dsParts.push(`nextStage="${ds.currentWorkflowStage.trim().slice(0, 100)}"`);
    }
    if (typeof ds.lastAssistantProposal === 'string' && ds.lastAssistantProposal.trim()) {
      dsParts.push(`proposal="${ds.lastAssistantProposal.trim().slice(0, 120)}"`);
    }
    if (typeof ds.pendingQuestion === 'string' && ds.pendingQuestion.trim()) {
      dsParts.push(`pendingQ="${ds.pendingQuestion.trim().slice(0, 120)}"`);
    }
    if (Array.isArray(ds.pendingOptions) && ds.pendingOptions.length > 0) {
      const opts = ds.pendingOptions
        .slice(0, 6)
        .map((o: unknown, idx: number) => {
          const item = (o && typeof o === 'object' ? o : {}) as Record<string, unknown>;
          return `${idx + 1}:${String(item.label || '').slice(0, 40)}`;
        })
        .join('; ');
      dsParts.push(`options=[${opts}]`);
    }
    if (Array.isArray(ds.conversationConstraints) && ds.conversationConstraints.length > 0) {
      dsParts.push(
        `constraints=[${ds.conversationConstraints
          .slice(-4)
          .map((c: unknown) => String(c).slice(0, 80))
          .join('; ')}]`
      );
    }
    if (dsParts.length > 0) {
      parts.push(`DialogueState: ${dsParts.join(' | ')}`);
    }
  }
  const combined = parts.join('\n');
  return combined.length <= MAX_MEM_CONTEXT_CHARS ? combined : combined.slice(0, MAX_MEM_CONTEXT_CHARS);
}
