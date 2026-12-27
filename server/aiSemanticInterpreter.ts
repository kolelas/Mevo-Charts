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

  // Follow-up parameter correction ("Actually, make it 50", "change it back", "switch its color to orange")
  if (
    hasRecentIndicator &&
    (/^(actually|instead|nevermind that|oops|make\s+it|change\s+it|switch\s+it|back\s+to)\b/i.test(ql) ||
      /\b(change|update|modify|set|make|revert)\s+(it|that|its\s+period|that\s+indicator)\b/i.test(ql))
  ) {
    const targetId = String(chartRefs.lastIndicatorId || chartRefs.lastIndicatorUid || 'recent_indicator');
    return {
      primaryIntent: 'follow_up_correction',
      requiresChartMutation: true,
      requiresToolCall: true,
      shouldClarify: false,
      ambiguousReferences: ['it'],
      targetObjects: [targetId],
      requestedOperations: ['modify_indicator'],
      confidence: 0.9,
      reasoningSummary: `Conversational follow-up correction targeting recent indicator (${targetId}).`,
    };
  }

  // Pure discussion / advisory / educational questions ("Why is RSI useful?", "Would RSI be useful here?")
  const asksAdvisoryOrWhy =
    (/^(why|would|should|could|what|how)\b/i.test(ql) || /\b(useful here|good here|help on this)\b/i.test(ql)) &&
    !/\b(add|put|throw\s+on|attach|remove|drop|delete|draw|plot|mark|change|switch|set|hide|show)\b/i.test(ql);
  if (asksAdvisoryOrWhy) {
    const needsAnalysis = /\b(here|this chart|current|market|price|4h|1h|15m|trend)\b/i.test(ql);
    return {
      primaryIntent: needsAnalysis ? 'analyze' : 'explain',
      requiresChartMutation: false,
      requiresToolCall: false,
      shouldClarify: false,
      ambiguousReferences: [],
      targetObjects: [],
      requestedOperations: [],
      confidence: 0.88,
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
  for (const ind of ['rsi', 'macd', 'ema', 'sma', 'vwap', 'bollinger', 'bb', 'atr', 'stoch', 'supertrend', '10am open key levels']) {
    if (ql.includes(ind)) targetObjects.push(ind);
  }
  for (const obj of ['trendline', 'support', 'resistance', 'fibonacci', 'fib', 'rectangle', 'hline']) {
    if (ql.includes(obj)) targetObjects.push(obj);
  }

  const requestedOperations: string[] = [];
  if (/\b(add|put|throw|attach|apply|enable|show)\b/i.test(ql)) requestedOperations.push('add');
  if (/\b(remove|delete|drop|get rid of|hide|disable)\b/i.test(ql)) requestedOperations.push('remove');
  if (/\b(change|modify|update|set|adjust|make)\b/i.test(ql)) requestedOperations.push('modify');
  if (/\b(draw|mark|plot|connect|sketch)\b/i.test(ql)) requestedOperations.push('draw');
  if (/\b(explain|what you changed|summarize|summarise|tell me)\b/i.test(ql)) requestedOperations.push('explain');

  return {
    primaryIntent: baseIntent,
    requiresChartMutation: requiresMutation,
    requiresToolCall: requiresMutation || baseIntent === 'create_alert',
    shouldClarify: false,
    ambiguousReferences: /\b(it|that|this|former|later|latter|other)\b/i.test(ql) ? ['pronoun_or_ordinal'] : [],
    targetObjects,
    requestedOperations,
    confidence: 0.82,
    reasoningSummary: `Classified as "${baseIntent}" from natural-language phrasing.`,
  };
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
 * Optional Gemini-backed structured semantic interpreter.
 * Safely falls back to deterministic interpretation when upstream mocks or timeout constraints apply.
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

  // Skip redundant LLM round-trip for unambiguous or already-mocked fast turns unless explicit clarification/reference ambiguity exists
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
                text: `Classify user intent and references.\nMemory: ${JSON.stringify(params.conversationMemory || {})}\nTelemetry: ${params.chartContext.slice(0, 1200)}\nUser: ${params.prompt}`,
              },
            ],
          },
        ],
        system_instruction:
          'Classify the MEVO Charts user message into valid JSON matching the SemanticInterpretation schema. Distinguish questions/opinions ("Would RSI be useful?") with requiresChartMutation=false from action requests with requiresChartMutation=true.',
        response_mime_type: 'application/json',
        response_format: SEMANTIC_INTERPRETATION_SCHEMA,
        stream: false,
        store: false,
      },
      params.signal ? { signal: params.signal } : undefined
    )) as { outputs?: Array<{ text?: string }>; text?: string };

    const rawText =
      resp?.text ||
      resp?.outputs?.map((o) => o.text || '').join('') ||
      '';
    if (rawText.trim()) {
      const parsed = validateSemanticInterpretation(JSON.parse(rawText));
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
