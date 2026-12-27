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

  return {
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
}

export interface InterpretHeuristicContext {
  prompt: string;
  hasAttachment?: boolean;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  conversationMemory?: Record<string, unknown> | null;
}

/**
 * Deterministic semantic analysis used alongside/in fallback of Gemini JSON classification.
 * Handles conversational questions vs mutations, follow-ups, corrections, and ordinal references.
 */
export function interpretUserPromptDeterministic(ctx: InterpretHeuristicContext): SemanticInterpretation {
  const prompt = ctx.prompt.trim();
  const ql = prompt.toLowerCase();
  const mem = ctx.conversationMemory ?? {};
  const hasPendingClarification = Boolean(mem.pendingClarification);
  const chartRefs =
    mem.chartRefs && typeof mem.chartRefs === 'object' ? (mem.chartRefs as Record<string, unknown>) : {};
  const hasRecentIndicator = Boolean(chartRefs.lastIndicatorUid || chartRefs.lastIndicatorId);
  const hasRecentDrawing = Boolean(chartRefs.lastDrawingId !== undefined || chartRefs.lastDrawingTool);

  // Follow-up clarification turn
  if (
    hasPendingClarification &&
    (/^(the\s+)?(former|later|latter|first(\s+one)?|second(\s+one)?|other(\s+one)?|last(\s+one)?|1|2|#1|#2|option\s+[12]|swing\s+(lows|highs))$/i.test(ql) ||
      /\b(the\s+)?(former|later|latter|first\s+one|second\s+one|other\s+one)\b/i.test(ql))
  ) {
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

  // Pure discussion / advisory / educational questions ("Why is RSI useful?", "What would you recommend adding to this chart?", "Why is this setup looking weaker?")
  const asksAdvisoryOrWhy =
    (/^(why|would|should|could|what\s+(is|are|does|would)|how\s+(does|to\s+read))\b/i.test(ql) ||
      /\b(useful here|good here|help on this|would you recommend|what would you recommend|what should i add|looking weaker|looking stronger)\b/i.test(ql)) &&
    !/\b(add|put|throw\s+on|attach|remove|drop|delete|draw|plot|mark|change|switch|set|hide|show|make)\b/i.test(ql);
  if (asksAdvisoryOrWhy) {
    const needsAnalysis = /\b(here|this chart|current|market|price|4h|1h|15m|trend|setup|looking)\b/i.test(ql);
    return {
      primaryIntent: needsAnalysis ? 'analyze' : 'explain',
      requiresChartMutation: false,
      requiresToolCall: false,
      shouldClarify: false,
      ambiguousReferences: [],
      targetObjects: [],
      requestedOperations: [],
      confidence: 0.84,
      reasoningSummary: 'Advisory or educational question without chart mutation request.',
    };
  }

  const baseIntent = classifyUserIntent(prompt, Boolean(ctx.hasAttachment));
  const requiresMutation =
    baseIntent === 'chart_action' ||
    baseIntent === 'modify_indicator' ||
    baseIntent === 'draw_object' ||
    baseIntent === 'open_module';

  const targetObjects: string[] = [];
  for (const ind of [
    'rsi', 'macd', 'ema', 'sma', 'moving average', 'vwap', 'bollinger', 'bb', 'atr',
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

  const ambiguousReferences: string[] = [];
  if (/\b(the\s+other\s+one)\b/i.test(ql)) ambiguousReferences.push('the other one');
  else if (/\b(that\s+line)\b/i.test(ql)) ambiguousReferences.push('that line');
  else if (/\b(those\s+two\s+(lows|highs))\b/i.test(ql)) ambiguousReferences.push('those two swings');
  else if (/\b(same\s+changes)\b/i.test(ql)) ambiguousReferences.push('same changes');
  else if (/\b(extra\s+indicators)\b/i.test(ql)) ambiguousReferences.push('extra indicators');
  else if (/\b(it|that|this|former|later|latter|other)\b/i.test(ql)) ambiguousReferences.push('pronoun_or_ordinal');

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
    requiresChartMutation: requiresMutation,
    requiresToolCall: requiresMutation || baseIntent === 'create_alert',
    shouldClarify:
      ambiguousReferences.includes('the other one') ||
      ambiguousReferences.includes('extra indicators') ||
      (ambiguousReferences.includes('same changes') &&
        (!Array.isArray(mem.executedActions) || mem.executedActions.length === 0)),
    ambiguousReferences,
    targetObjects,
    requestedOperations,
    confidence,
    reasoningSummary: `Classified as "${baseIntent}" from natural-language phrasing.`,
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
    /\b(on here|let's|as well|other one|that line|actually|those two|keep the chart|extra indicator|recommend|suggest|weaker|stronger|same changes|why|would|should|could)\b/i.test(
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
  const deterministic = interpretUserPromptDeterministic({
    prompt: params.prompt,
    history: params.history,
    conversationMemory: params.conversationMemory,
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

    if (!resp || typeof resp[Symbol.asyncIterator] === 'function') {
      return deterministic;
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

    if (rawText.trim()) {
      const cleaned = rawText
        .trim()
        .replace(/^```json\s*/i, '')
        .replace(/```$/i, '')
        .trim();
      const parsed = validateSemanticInterpretation(JSON.parse(cleaned));
      if (parsed) return parsed;
    }
  } catch {
    // Graceful fallback to validated deterministic semantic interpretation
  }

  return deterministic;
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
  return parts.join('\n');
}
