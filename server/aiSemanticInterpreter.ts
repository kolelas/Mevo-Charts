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

import type { SemanticInterpretation } from '../src/types/mevo.ts';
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

export const SEMANTIC_INTERPRETATION_SCHEMA = {
  type: 'object',
  properties: {
    primaryIntent: {
      type: 'string',
      enum: Array.from(VALID_PRIMARY_INTENTS),
    },
    requiresChartMutation: { type: 'boolean' },
    requiresToolCall: { type: 'boolean' },
    shouldClarify: { type: 'boolean' },
    ambiguousReferences: { type: 'array', items: { type: 'string' } },
    targetObjects: { type: 'array', items: { type: 'string' } },
    requestedOperations: { type: 'array', items: { type: 'string' } },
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
  /\b(?:without\s+(?:changing|modifying|touching|mutating|altering)\s+(?:my\s+|the\s+)?chart|don'?t\s+(?:change|modify|touch|mutate|alter)\s+(?:anything|my\s+chart|the\s+chart)|explain(?:\s+that|\s+it)?\s+before\s+(?:doing|making|applying|changing)\s+(?:anything|any\s+changes?)|ask\s+me\s+before\s+(?:applying|making|doing)\s+(?:any\s+)?changes?)\b/i;

const READONLY_FOLLOWUP_RE =
  /^(?:why\s+did\s+you\s+(?:choose|pick|select|recommend|suggest|use)\s+(?:that|this|it)|(?:can|could)\s+you\s+(?:make|put|explain)\s+(?:that|this|it)\s+(?:clearer|simpler|in\s+simpler\s+terms)|make\s+(?:that|it)\s+(?:clearer|simpler)|(?:(?:yes|yeah|sure|ok|okay)\s*[,!]?\s*)?compare\s+both(?:\s+of\s+them)?)[.!?]*$/i;

export function isAdvisoryOrEducationalPrompt(prompt: string): boolean {
  const ql = prompt.trim().toLowerCase();
  if (!ql) return false;
  if (EXPLICIT_NO_MUTATION_RE.test(ql) || READONLY_FOLLOWUP_RE.test(ql)) {
    return true;
  }
  const hasAdvisoryPattern =
    /^(why|would|should|could\s+you\s+(explain|recommend|suggest|advise|compare)|can\s+you\s+(explain|recommend|suggest|advise|compare)|what(?:['’]?s|\s+is|\s+are|\s+does|\s+would|\s+do)|how\s+(does|do|to\s+read)|explain|define|describe|compare|tell\s+me\s+about|is\s+.+\s+(useful|worth|good|different))\b/i.test(
      ql
    ) ||
    /\b(useful here|good here|help on this|would you recommend|what would you recommend|what should i add|would .* be useful|looking weaker|looking stronger|difference between|different reading|what do you see)\b/i.test(
      ql
    );
  const hasImperativeMutation =
    /\b(and\s+(add|put|remove|drop|delete|draw|plot|show|hide|change|switch|mark|set)|please\s+(add|put|remove|drop|delete|draw|plot|change|switch|mark|set)|go\s+ahead\s+and\s+(add|put|remove|drop|delete|draw|change|switch|set))\b/i.test(
      ql
    ) ||
    /^(add|put|throw\s+on|attach|apply|remove|drop|delete|draw|plot|mark|change|switch|set|hide|show|make)\b/i.test(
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

  const candidate: SemanticInterpretation = {
    primaryIntent,
    requiresChartMutation: Boolean(obj.requiresChartMutation),
    requiresToolCall: Boolean(obj.requiresToolCall),
    shouldClarify: Boolean(obj.shouldClarify),
    ambiguousReferences: toStringList(obj.ambiguousReferences),
    targetObjects: toStringList(obj.targetObjects),
    requestedOperations: toStringList(obj.requestedOperations),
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
    /^(the\s+)?(former|later|latter|first(\s+one)?|second(\s+one)?|third(\s+one)?|other(\s+one)?|last(\s+one)?|1|2|3|#1|#2|#3|option\s+[1-3]|swing\s+(lows|highs))$/i.test(ql) ||
    /\b(the\s+)?(former|later|latter|first\s+one|second\s+one|third\s+one|other\s+one)\b/i.test(ql) ||
    /^(use\s+)?(the\s+)?(first|second|third|other)\s+(one|ema|sma|indicator|line|drawing|level)\b/i.test(ql) ||
    /\b(the\s+one\s+with\s+(the\s+)?\d+(\s+period)?|with\s+(the\s+)?\d+(\s+period)?|period\s+\d+)\b/i.test(ql) ||
    /\b(no,?\s+)?(i\s+meant\s+)?the\s+[a-z]+\s+(line|drawing|ema|indicator|one)\b/i.test(ql) ||
    /\b(leave\s+that\s+one\s+alone\s+and\s+change\s+the\s+other(\s+one)?|change\s+the\s+other(\s+one)?)\b/i.test(ql)
  );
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

  // Cancellation of pending clarification ("cancel", "nevermind", "forget it", "dismiss", "stop")
  if (
    hasValidPendingClarification &&
    /^(cancel(\s+that)?|never\s*mind(\s+that)?|forget\s+it|dismiss|stop|abort)$/i.test(ql.replace(/[.!?,;:]+$/, ''))
  ) {
    return {
      primaryIntent: 'explain',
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

  // Follow-up parameter correction ("Actually, make it 50", "Actually, change it to 50", "change it back")
  if (
    (hasRecentIndicator || hasRecentDrawing) &&
    (/^(actually|instead|nevermind that|oops|make\s+it|change\s+it|switch\s+it|back\s+to)\b/i.test(ql) ||
      /\b(change|update|modify|set|make|revert)\s+(it|that|that\s+line|its\s+period|that\s+indicator)\b/i.test(ql))
  ) {
    const targetId = hasRecentDrawing && /\bline|trend|drawing\b/i.test(ql)
      ? String(chartRefs.lastDrawingTool || `drawing#${String(chartRefs.lastDrawingId ?? '')}`)
      : String(chartRefs.lastIndicatorId || chartRefs.lastIndicatorUid || 'recent_indicator');
    return {
      primaryIntent: 'follow_up_correction',
      requiresChartMutation: true,
      requiresToolCall: true,
      shouldClarify: false,
      ambiguousReferences: [/\bthat\s+line\b/i.test(ql) ? 'that line' : 'it'],
      targetObjects: [targetId],
      requestedOperations: ['modify'],
      confidence: 0.85,
      reasoningSummary: `Conversational follow-up correction targeting recent object (${targetId}).`,
    };
  }

  // Explicit no-mutation / explain-before-acting / rationale / compare-both turns must remain strictly read-only
  if (
    EXPLICIT_NO_MUTATION_RE.test(rawPrompt) ||
    normalizedNlp.hasExplicitNoMutationConstraint ||
    READONLY_FOLLOWUP_RE.test(ql)
  ) {
    const needsAnalysis = /\b(compare|here|this chart|current|market|price|trend|setup|structure|rsi|macd|ema)\b/i.test(ql);
    return {
      primaryIntent: needsAnalysis ? 'analyze' : 'explain',
      requiresChartMutation: false,
      requiresToolCall: false,
      shouldClarify: false,
      ambiguousReferences: [],
      targetObjects: [],
      requestedOperations: [],
      confidence: 0.91,
      reasoningSummary: 'Explicit read-only, no-mutation, or rationale/comparison follow-up constraint.',
    };
  }

  // Pure discussion / advisory / comparative / educational questions
  const asksAdvisoryOrWhy =
    (/^(why|would|should|could|what(?:['’]?s|\s+is|\s+are|\s+does|\s+would|\s+do)|how\s+(?:does|do|to\s+read)|explain|compare|define|describe)\b/i.test(ql) ||
      /\b(useful here|good here|help on this|would you recommend|what would you recommend|what should i add|would .* be useful|looking weaker|looking stronger|difference between|different reading|what do you see)\b/i.test(ql)) &&
    !/\b(add|put|throw\s+on|attach|apply|remove|drop|delete|draw|plot|mark|change|switch|set|hide|show|make)\b/i.test(ql);
  if (asksAdvisoryOrWhy) {
    const needsAnalysis = /\b(here|this chart|current|market|price|4h|1h|15m|trend|setup|looking|structure|price action)\b/i.test(ql);
    return {
      primaryIntent: needsAnalysis ? 'analyze' : 'explain',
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

  const targetObjects: string[] = [];
  for (const ind of [
    'rsi', 'macd', 'ema', 'sma', 'moving average', 'vwap', 'bollinger', 'bollinger bands', 'bb', 'atr',
    'stoch', 'supertrend', '10am open key levels', 'indicators', 'extra indicators',
  ]) {
    if (ql.includes(ind)) targetObjects.push(ind);
  }
  for (const obj of ['trendline', 'line', 'support', 'resistance', 'fibonacci', 'fib', 'rectangle', 'hline', 'lows', 'highs']) {
    if (ql.includes(obj)) targetObjects.push(obj);
  }

  const requestedOperations: string[] = [];
  if (/\b(add|put|throw|attach|apply|enable|show)\b/i.test(ql)) requestedOperations.push('add');
  if (/\b(remove|delete|drop|get rid of|hide|disable|clean)\b/i.test(ql)) requestedOperations.push('remove');
  if (/\b(change|modify|update|set|adjust|make)\b/i.test(ql)) requestedOperations.push('modify');
  if (/\b(draw|mark|plot|connect|sketch)\b/i.test(ql)) requestedOperations.push('draw');
  if (/\b(explain|what you changed|summarize|summarise|tell me)\b/i.test(ql)) requestedOperations.push('explain');

  const isCompoundExplainAndDraw =
    normalizedNlp.isCompoundExplainAndAction && baseIntent === 'draw_object';
  const ambiguousReferences: string[] = [];
  if (/\b(the\s+other\s+one)\b/i.test(ql)) ambiguousReferences.push('the other one');
  else if (/\b(that\s+line)\b/i.test(ql)) ambiguousReferences.push('that line');
  else if (/\b(same\s+changes)\b/i.test(ql)) ambiguousReferences.push('same changes');
  else if (/\b(extra\s+indicators)\b/i.test(ql)) ambiguousReferences.push('extra indicators');
  else if (
    !isCompoundExplainAndDraw &&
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

  const isAmbiguousChartTarget =
    ambiguousReferences.includes('the other one') ||
    ambiguousReferences.includes('extra indicators') ||
    ambiguousReferences.includes('unspecified_indicator') ||
    ambiguousReferences.includes('unspecified_drawing') ||
    (ambiguousReferences.includes('pronoun_or_ordinal') && !hasRecentIndicator && !hasRecentDrawing) ||
    (ambiguousReferences.includes('that line') && !hasRecentDrawing) ||
    (ambiguousReferences.includes('same changes') &&
      (!Array.isArray(mem.executedActions) || mem.executedActions.length === 0));

  const shouldClarify = isAmbiguousChartTarget && requiresMutation && !isCompoundExplainAndDraw;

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

export function formatConversationMemoryContext(mem?: Record<string, unknown> | null): string {
  if (!mem || typeof mem !== 'object') return '';
  const parts: string[] = [];
  if (typeof mem.summary === 'string' && mem.summary.trim()) {
    parts.push(`Summary: ${mem.summary.trim()}`);
  }
  if (mem.chartRefs && typeof mem.chartRefs === 'object') {
    const refs = mem.chartRefs as Record<string, unknown>;
    const refItems: string[] = [];
    if (refs.lastIndicatorUid || refs.lastIndicatorId) {
      refItems.push(`lastIndicator=${String(refs.lastIndicatorId || '')}(uid=${String(refs.lastIndicatorUid || '')})`);
    }
    if (refs.lastModifiedIndicator && typeof refs.lastModifiedIndicator === 'object') {
      const lm = refs.lastModifiedIndicator as Record<string, unknown>;
      refItems.push(
        `lastModified=${String(lm.id || '')}(uid=${String(lm.uid || '')},period=${String(lm.period ?? '')})`
      );
    }
    if (refs.lastDrawingId !== undefined || refs.lastDrawingTool) {
      refItems.push(`lastDrawing=#${String(refs.lastDrawingId ?? '')}(${String(refs.lastDrawingTool || '')})`);
    }
    if (refItems.length) parts.push(`ActiveReferences: ${refItems.join(', ')}`);
  }
  if (mem.pendingClarification && typeof mem.pendingClarification === 'object') {
    const pc = mem.pendingClarification as Record<string, unknown>;
    parts.push(
      `PendingClarification: op=${String(pc.operation || '')}, question="${String(pc.question || '')}", params=${JSON.stringify(pc.pendingParameters || {})}`
    );
  }
  if (Array.isArray(mem.previousCorrections) && mem.previousCorrections.length > 0) {
    parts.push(`RecentCorrections: ${JSON.stringify(mem.previousCorrections.slice(-3))}`);
  }
  if (Array.isArray(mem.executedActions) && mem.executedActions.length > 0) {
    const recent = mem.executedActions
      .slice(-5)
      .map((a: unknown) => {
        const obj = (a && typeof a === 'object' ? a : {}) as Record<string, unknown>;
        return `${String(obj.toolName || '')}:${String(obj.status || '')}(${String(obj.summary || '')})`;
      })
      .join('; ');
    if (recent) parts.push(`RecentExecutedActions: ${recent}`);
  }
  if (mem.dialogueState && typeof mem.dialogueState === 'object') {
    const ds = mem.dialogueState as Record<string, unknown>;
    const dsParts: string[] = [];
    if (typeof ds.taskStatus === 'string' && ds.taskStatus !== 'idle') {
      dsParts.push(`status=${ds.taskStatus}`);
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
          .map((c: unknown) => String(c))
          .join('; ')}]`
      );
    }
    if (dsParts.length > 0) {
      parts.push(`DialogueState: ${dsParts.join(' | ')}`);
    }
  }
  return parts.join('\n');
}
