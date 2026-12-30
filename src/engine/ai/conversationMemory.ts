/**
 * MEVO CHARTS AI — Conversation-Scoped Persistent Memory & Reference Resolution
 *
 * Isolates references (`lastIndicatorUid`, `lastDrawingId`, `lastModifiedIndicator`),
 * `pendingClarification`, completed action IDs (deduplication across restarts),
 * and recent parameter corrections per `conversationId`.
 */

import { IND_CATALOG } from '../indicators';
import type {
  ActionLedgerEntry,
  ActionLedgerStatus,
  AiActionAuthorizationContext,
  AiActionResultRecord,
  AiConversation,
  Bar,
  ChartConfig,
  ConversationMemoryRecord,
  PendingClarification,
  PendingClarificationCandidate,
} from '../../types/mevo';
import { type LocalFollowUpToken, mintLocalFollowUpToken } from './actionExecutor';
import { type AiConversationRefs, resolveClarificationSelection } from './chatActions';
import { CLARIFICATION_TTL_MS, hasExplicitModificationParameters } from './skills/permissions';

const STORAGE_KEY = 'mevo_ai_convs';

export function createEmptyConversationMemory(
  conversationId: string,
  chart?: Pick<ChartConfig, 'symbol' | 'tf'>
): ConversationMemoryRecord {
  return {
    conversationId,
    activeSymbol: chart?.symbol,
    activeTimeframe: chart?.tf,
    summary: '',
    chartRefs: {},
    pendingClarification: null,
    executedActions: [],
    completedActionIds: [],
    previousCorrections: [],
    updatedAtMs: Date.now(),
  };
}

export function normalizeConversationMemory(
  conv: AiConversation,
  chart?: Pick<ChartConfig, 'symbol' | 'tf'>
): ConversationMemoryRecord {
  const existing = conv.memory;
  if (!existing || typeof existing !== 'object') {
    return createEmptyConversationMemory(conv.id, chart || { symbol: conv.symbol, tf: '1h' });
  }
  return {
    conversationId: conv.id,
    activeSymbol: existing.activeSymbol ?? conv.symbol ?? chart?.symbol,
    activeTimeframe: existing.activeTimeframe ?? chart?.tf,
    summary: typeof existing.summary === 'string' ? existing.summary : '',
    chartRefs:
      existing.chartRefs && typeof existing.chartRefs === 'object' ? { ...existing.chartRefs } : {},
    pendingClarification:
      existing.pendingClarification && typeof existing.pendingClarification === 'object'
        ? {
            ...existing.pendingClarification,
            conversationId: conv.id,
          }
        : null,
    executedActions: Array.isArray(existing.executedActions) ? existing.executedActions.slice(-40) : [],
    completedActionIds: Array.isArray(existing.completedActionIds)
      ? Array.from(new Set(existing.completedActionIds)).slice(-80)
      : [],
    previousCorrections: Array.isArray(existing.previousCorrections)
      ? existing.previousCorrections.slice(-16)
      : [],
    lastInspectedObject:
      existing.lastInspectedObject && typeof existing.lastInspectedObject === 'object'
        ? { ...existing.lastInspectedObject }
        : undefined,
    lastRequestedParameters:
      existing.lastRequestedParameters && typeof existing.lastRequestedParameters === 'object'
        ? { ...existing.lastRequestedParameters }
        : undefined,
    incompleteCompoundTask:
      existing.incompleteCompoundTask && typeof existing.incompleteCompoundTask === 'object'
        ? {
            ...existing.incompleteCompoundTask,
            completedClauses: Array.isArray(existing.incompleteCompoundTask.completedClauses)
              ? existing.incompleteCompoundTask.completedClauses.slice(-10)
              : [],
            remainingClauses: Array.isArray(existing.incompleteCompoundTask.remainingClauses)
              ? existing.incompleteCompoundTask.remainingClauses.slice(-10)
              : [],
          }
        : null,
    voiceTurnContext: existing.voiceTurnContext,
    knowledgeRefs: existing.knowledgeRefs,
    activeSkillPlan: existing.activeSkillPlan,
    dialogueState:
      existing.dialogueState && typeof existing.dialogueState === 'object'
        ? {
            ...existing.dialogueState,
            conversationId: conv.id,
          }
        : undefined,
    updatedAtMs: typeof existing.updatedAtMs === 'number' ? existing.updatedAtMs : Date.now(),
  };
}

export function hydrateConversationsFromStorage(
  rawJson: string | null,
  fallbackSymbol: string,
  fallbackTf: string
): AiConversation[] {
  try {
    const parsed = JSON.parse(rawJson || 'null');
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((c: AiConversation) => {
        const cleanedMessages = Array.isArray(c.messages)
          ? c.messages.filter((m) => {
              if (!m || !m.text) return false;
              if (m.id === 'welcome' || m.id.startsWith('welcome_')) return false;
              if (m.text.includes('chartContext exceeds')) return false;
              if (m.text.includes('Test strategy on')) return false;
              return true;
            })
          : [];

        // Restore ledger-derived completedActionIds so reload never replays already executed actions
        const ledgerCompletedIds: string[] = [];
        for (const msg of cleanedMessages) {
          for (const entry of msg.actionLedger || []) {
            if (entry.status === 'applied' && entry.actionId) {
              ledgerCompletedIds.push(entry.actionId);
            }
          }
        }
        const mem = normalizeConversationMemory(
          { ...c, messages: cleanedMessages },
          { symbol: c.symbol || fallbackSymbol, tf: fallbackTf as ChartConfig['tf'] }
        );
        mem.completedActionIds = Array.from(new Set([...mem.completedActionIds, ...ledgerCompletedIds])).slice(-80);

        return {
          ...c,
          messages: cleanedMessages.map((m) => ({
            ...m,
            streaming: false,
            toolUsed: null,
          })),
          memory: mem,
        };
      });
    }
  } catch {
    // fallback to fresh thread below
  }
  const ts = new Date().toISOString().slice(11, 16);
  const id = `conv_${Date.now()}`;
  return [
    {
      id,
      title: `${fallbackSymbol} (${fallbackTf})`,
      symbol: fallbackSymbol,
      updatedAt: ts,
      messages: [],
      memory: createEmptyConversationMemory(id, {
        symbol: fallbackSymbol,
        tf: fallbackTf as ChartConfig['tf'],
      }),
    },
  ];
}

export function saveConversationsToStorage(
  conversations: AiConversation[],
  storage: Pick<Storage, 'setItem'> | undefined = typeof localStorage !== 'undefined' ? localStorage : undefined
): void {
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(conversations.slice(0, 30)));
  } catch {
    // ignore storage quota failures
  }
}

export function loadConversationsFromStorage(
  fallbackSymbol: string,
  fallbackTf: string,
  storage: Pick<Storage, 'getItem'> | undefined = typeof localStorage !== 'undefined' ? localStorage : undefined
): AiConversation[] {
  let raw: string | null = null;
  if (storage) {
    try {
      raw = storage.getItem(STORAGE_KEY);
    } catch {
      raw = null;
    }
  }
  return hydrateConversationsFromStorage(raw, fallbackSymbol, fallbackTf);
}

/**
 * Reconciles persisted references and pending clarifications against live chart state
 * so stale UIDs / deleted objects never silently mutate the wrong indicator or drawing.
 */
export function reconcileChartRefsAgainstChart(
  memory: ConversationMemoryRecord,
  chart: ChartConfig
): ConversationMemoryRecord {
  const nextRefs = { ...memory.chartRefs };

  if (nextRefs.lastIndicatorUid) {
    const exact = chart.indicators.find((i) => i.uid === nextRefs.lastIndicatorUid);
    if (!exact) {
      // Check if an indicator with the same canonical ID uniquely exists; otherwise clear stale UID
      const sameId = nextRefs.lastIndicatorId
        ? chart.indicators.filter((i) => i.id.toLowerCase() === nextRefs.lastIndicatorId?.toLowerCase())
        : [];
      if (sameId.length === 1) {
        nextRefs.lastIndicatorUid = sameId[0].uid;
      } else {
        nextRefs.lastIndicatorUid = undefined;
      }
    }
  }

  if (nextRefs.lastDrawingId !== undefined) {
    const exactDrawing = chart.drawings.find((d) => d.id === nextRefs.lastDrawingId);
    if (!exactDrawing) {
      nextRefs.lastDrawingId = undefined;
      nextRefs.lastDrawingTool = undefined;
    }
  }

  let nextClarification = memory.pendingClarification;
  if (
    nextClarification &&
    (nextClarification.operation === 'remove_indicator' ||
      nextClarification.operation === 'modify_indicator' ||
      nextClarification.operation === 'toggle_indicator')
  ) {
    const validCandidates = nextClarification.candidates.filter((cand) => {
      if (cand.uid) {
        return chart.indicators.some((ind) => ind.uid === cand.uid);
      }
      if (cand.id || cand.name) {
        const needle = (cand.id || cand.name).toLowerCase();
        return chart.indicators.some(
          (ind) =>
            ind.id.toLowerCase() === needle ||
            (ind.scriptName || '').toLowerCase() === needle ||
            (IND_CATALOG.find((m) => m.id === ind.id)?.name || '').toLowerCase() === needle
        );
      }
      return true;
    });
    if (validCandidates.length === 0) {
      nextClarification = null;
    } else if (validCandidates.length !== nextClarification.candidates.length) {
      nextClarification = {
        ...nextClarification,
        candidates: validCandidates,
      };
    }
  } else if (nextClarification && nextClarification.operation === 'remove_drawing') {
    const validCandidates = nextClarification.candidates.filter((cand) => {
      if (cand.drawingId !== undefined) {
        return chart.drawings.some((d) => d.id === cand.drawingId);
      }
      if (cand.uid) {
        return chart.drawings.some((d) => String(d.id) === cand.uid);
      }
      return true;
    });
    if (validCandidates.length === 0) {
      nextClarification = null;
    } else if (validCandidates.length !== nextClarification.candidates.length) {
      nextClarification = {
        ...nextClarification,
        candidates: validCandidates,
      };
    }
  }

  return {
    ...memory,
    activeSymbol: chart.symbol,
    activeTimeframe: chart.tf,
    chartRefs: nextRefs,
    pendingClarification: nextClarification,
  };
}

export interface StaleChartContextReport {
  isStale: boolean;
  symbolChanged: boolean;
  timeframeChanged: boolean;
  previousSymbol?: string;
  previousTimeframe?: string;
  removedIndicatorUids: string[];
  removedDrawingIds: number[];
  reason?: string;
}

/**
 * Pure staleness check comparing persisted conversation memory against the live chart.
 * Used to warn before carrying stale symbol/timeframe proposals or deleted object references forward.
 */
export function detectStaleChartContext(
  memory: ConversationMemoryRecord | null | undefined,
  chart: ChartConfig
): StaleChartContextReport {
  if (!memory) {
    return {
      isStale: false,
      symbolChanged: false,
      timeframeChanged: false,
      removedIndicatorUids: [],
      removedDrawingIds: [],
    };
  }
  const symbolChanged = Boolean(
    memory.activeSymbol && memory.activeSymbol.toUpperCase() !== chart.symbol.toUpperCase()
  );
  const timeframeChanged = Boolean(
    memory.activeTimeframe && memory.activeTimeframe.toLowerCase() !== chart.tf.toLowerCase()
  );
  const removedIndicatorUids: string[] = [];
  if (
    memory.chartRefs?.lastIndicatorUid &&
    !chart.indicators.some((i) => i.uid === memory.chartRefs.lastIndicatorUid)
  ) {
    removedIndicatorUids.push(memory.chartRefs.lastIndicatorUid);
  }
  const removedDrawingIds: number[] = [];
  if (
    memory.chartRefs?.lastDrawingId !== undefined &&
    !chart.drawings.some((d) => d.id === memory.chartRefs.lastDrawingId)
  ) {
    removedDrawingIds.push(memory.chartRefs.lastDrawingId);
  }

  const reasons: string[] = [];
  if (symbolChanged) reasons.push(`symbol changed (${memory.activeSymbol} -> ${chart.symbol})`);
  if (timeframeChanged) reasons.push(`timeframe changed (${memory.activeTimeframe} -> ${chart.tf})`);
  if (removedIndicatorUids.length > 0) reasons.push('referenced indicator was removed from the chart');
  if (removedDrawingIds.length > 0) reasons.push('referenced drawing was removed from the chart');

  return {
    isStale: reasons.length > 0,
    symbolChanged,
    timeframeChanged,
    previousSymbol: memory.activeSymbol,
    previousTimeframe: memory.activeTimeframe,
    removedIndicatorUids,
    removedDrawingIds,
    ...(reasons.length > 0 ? { reason: reasons.join('; ') } : {}),
  };
}

export function extractActionFingerprint(action: Record<string, unknown>): string {
  const type = String(action.type || '').toLowerCase();
  const key =
    type === 'add_indicator' ||
    type === 'modify_indicator' ||
    type === 'toggle_indicator' ||
    type === 'remove_indicator'
      ? `${type}:${String(action.indicatorId || action.name || action.uid || '')}:${String(action.period ?? '')}:${String(action.color ?? '')}:${String(action.width ?? '')}:${String(action.visible ?? '')}`
      : type === 'set_chart'
        ? `${type}:${String(action.symbol || '')}:${String(action.timeframe || '')}:${String(action.chartType || '')}`
        : type === 'add_drawing'
          ? `${type}:${String(action.tool || '')}:${String(action.swingPair || action.levelMode || JSON.stringify([action.anchor1 || {}, action.anchor2 || {}]))}`
          : type === 'set_overlay'
            ? `${type}:${String(action.overlay || '')}:${String(action.enabled ?? '')}`
            : JSON.stringify(action);
  return key.toLowerCase();
}

export function extractModifiedParamsFromPrompt(
  q: string,
  currentPeriod?: number
): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  const ql = q.toLowerCase();

  const periodMatch =
    q.match(/\b(?:period|length|to|it|at|use)\s+(\d{1,3})\b/i) ||
    q.match(/\b(\d{1,3})\s+instead\b/i) ||
    q.match(/^(?:make\s+it|actually|instead|set\s+to|change\s+to)?\s*(\d{1,3})$/i);
  if (periodMatch) {
    const val = Number(periodMatch[1]);
    if (Number.isFinite(val) && val >= 1 && val <= 500) {
      params.period = val;
    }
  } else if (
    typeof currentPeriod === 'number' &&
    Number.isFinite(currentPeriod) &&
    currentPeriod >= 2
  ) {
    if (/\b(?:slower|longer\s+period|higher\s+period)\b/i.test(ql)) {
      params.period = Math.min(500, Math.max(currentPeriod + 2, Math.round(currentPeriod * 1.4)));
    } else if (/\b(?:faster|quicker|shorter\s+period|lower\s+period)\b/i.test(ql)) {
      params.period = Math.max(2, Math.min(currentPeriod - 1, Math.round(currentPeriod * 0.7)));
    }
  }

  const hexMatch = q.match(/#[0-9a-f]{6}\b/i);
  if (hexMatch) {
    params.color = hexMatch[0];
  } else {
    const namedColors: Record<string, string> = {
      red: '#EF4444',
      green: '#22C55E',
      blue: '#3B82F6',
      yellow: '#EAB308',
      orange: '#F59E0B',
      purple: '#A855F7',
      cyan: '#06B6D4',
      teal: '#2EC4B6',
      white: '#F8FAFC',
    };
    for (const [name, hex] of Object.entries(namedColors)) {
      if (new RegExp(`\\b${name}\\b`, 'i').test(ql)) {
        params.color = hex;
        break;
      }
    }
  }

  if (/\b(hide|invisible|off)\b/i.test(ql)) params.visible = false;
  else if (/\b(show|visible|unhide|on)\b/i.test(ql)) params.visible = true;

  return params;
}

export type FollowUpResolution =
  | { kind: 'none' }
  | { kind: 'cancelled'; message: string; nextMemory: ConversationMemoryRecord }
  | {
      kind: 'action';
      action: Record<string, unknown>;
      resolvedLabel: string;
      note: string;
      nextMemory: ConversationMemoryRecord;
      clearPendingClarification: boolean;
      originatingRequestId?: string;
      originatingMessageId?: string;
      actionAuthorization?: AiActionAuthorizationContext | null;
      pendingClarification?: PendingClarification;
      selectedCandidate?: PendingClarificationCandidate;
      fromPendingClarification?: boolean;
      localFollowUpToken?: LocalFollowUpToken | null;
    }
  | {
      kind: 'clarification';
      clarification: PendingClarification;
      nextMemory: ConversationMemoryRecord;
    }
  | { kind: 'stale_reference'; message: string; nextMemory?: ConversationMemoryRecord };

/**
 * Resolves follow-up clarification replies ("the later", "the former", "swing lows", "RSI")
 * AND follow-up parameter corrections ("Actually, make it 50", "Change it back") cleanly
 * using conversation-scoped memory and live chart state.
 */
export function resolveFollowUpWithMemory(
  userText: string,
  rawMemory: ConversationMemoryRecord,
  chart: ChartConfig
): FollowUpResolution {
  const q = userText.trim();
  if (!q) return { kind: 'none' };

  const rawPending = rawMemory.pendingClarification;
  const memory = reconcileChartRefsAgainstChart(rawMemory, chart);
  const pending = memory.pendingClarification;

  // 1. Handle active pending clarification (check rawPending first so cancellation & all-stale detection work)
  if (rawPending) {
    // Conversation isolation: do not apply pending clarification from a different conversation
    if (rawPending.conversationId && memory.conversationId && rawPending.conversationId !== memory.conversationId) {
      return { kind: 'none' };
    }

    // Expiration check (honors expiresAtMs or defaults to CLARIFICATION_TTL_MS)
    const expiresAtMs =
      typeof rawPending.expiresAtMs === 'number' && Number.isFinite(rawPending.expiresAtMs)
        ? rawPending.expiresAtMs
        : typeof rawPending.createdAtMs === 'number' && Number.isFinite(rawPending.createdAtMs)
          ? rawPending.createdAtMs + CLARIFICATION_TTL_MS
          : null;
    if (expiresAtMs !== null && Date.now() > expiresAtMs) {
      return {
        kind: 'stale_reference',
        message: 'The previous clarification context has expired. Please state your request again.',
        nextMemory: {
          ...memory,
          pendingClarification: null,
          updatedAtMs: Date.now(),
        },
      };
    }

    // Chart context mismatch check
    if (
      rawPending.chartContext &&
      ((rawPending.chartContext.symbol && rawPending.chartContext.symbol !== chart.symbol) ||
        (rawPending.chartContext.timeframe && rawPending.chartContext.timeframe !== chart.tf))
    ) {
      return {
        kind: 'stale_reference',
        message: `The chart context has changed (${chart.symbol} ${chart.tf}) since the clarification was requested.`,
        nextMemory: {
          ...memory,
          pendingClarification: null,
          updatedAtMs: Date.now(),
        },
      };
    }

    if (
      /^(cancel(\s+that)?|never\s*mind(\s+that)?|nevermind|no|neither|stop|forget\s+it|dismiss|abort)$/i.test(
        q.replace(/[.!?,;:]+$/, '').trim()
      )
    ) {
      return {
        kind: 'cancelled',
        message: 'Cancelled — no changes were made to the chart.',
        nextMemory: {
          ...memory,
          pendingClarification: null,
          updatedAtMs: Date.now(),
        },
      };
    }

    // All candidates were pruned by live chart reconciliation (objects deleted while waiting)
    if (!pending || pending.candidates.length === 0) {
      return {
        kind: 'stale_reference',
        message: 'The previously referenced chart objects are no longer on the active chart.',
        nextMemory: {
          ...memory,
          pendingClarification: null,
          updatedAtMs: Date.now(),
        },
      };
    }

    const inlineParamsForMatch = extractModifiedParamsFromPrompt(q);
    const hasInlineModParams = hasExplicitModificationParameters(inlineParamsForMatch);
    let chosen = resolveClarificationSelection(q, pending.candidates);
    // When a previous modify_indicator clarification already narrowed to one exact candidate
    // and asked for missing parameters, allow direct parameter replies ("21", "make it red", "hide it").
    if (
      !chosen &&
      pending.operation === 'modify_indicator' &&
      pending.candidates.length === 1 &&
      hasInlineModParams
    ) {
      chosen = pending.candidates[0];
    }
    if (!chosen) {
      // The user reply was ambiguous or did not match any candidate.
      // Do not silently select an arbitrary candidate; ask again with explicit numbered options.
      return {
        kind: 'clarification',
        clarification: {
          ...pending,
          question: `I'm not sure which one you meant. Please choose: ${pending.candidates.map((c, i) => `${i + 1}. ${c.name}`).join(' or ')}?`,
        },
        nextMemory: memory,
      };
    }

    // Verify chosen candidate is still present on the live chart (detect stale object references)
    if (
      chosen.uid &&
      (pending.operation === 'remove_indicator' ||
        pending.operation === 'modify_indicator' ||
        pending.operation === 'toggle_indicator')
    ) {
      const stillExists = chart.indicators.some((i) => i.uid === chosen.uid);
      if (!stillExists) {
        return {
          kind: 'stale_reference',
          message: `The selected indicator "${chosen.name}" is no longer on the active chart.`,
          nextMemory: {
            ...memory,
            pendingClarification: null,
            updatedAtMs: Date.now(),
          },
        };
      }
    }
    if (chosen.drawingId !== undefined && pending.operation === 'remove_drawing') {
      const stillExists = chart.drawings.some((d) => d.id === chosen.drawingId);
      if (!stillExists) {
        return {
          kind: 'stale_reference',
          message: `The selected drawing "${chosen.name}" is no longer on the active chart.`,
          nextMemory: {
            ...memory,
            pendingClarification: null,
            updatedAtMs: Date.now(),
          },
        };
      }
    }

    let rawAction: Record<string, unknown> | null = null;
    if (pending.operation === 'remove_indicator') {
      rawAction = {
        type: 'remove_indicator',
        indicatorId: chosen.id || chosen.name,
        name: chosen.name,
        uid: chosen.uid,
        label: `Remove ${chosen.name}`,
      };
    } else if (pending.operation === 'remove_drawing') {
      rawAction = {
        type: 'remove_drawing',
        drawingId: chosen.drawingId !== undefined ? chosen.drawingId : Number(chosen.uid) || undefined,
        name: chosen.name,
        label: `Remove ${chosen.name}`,
      };
    } else if (pending.operation === 'add_drawing') {
      const wantsLow = chosen.id === 'swing_lows' || /low|support/i.test(chosen.name);
      rawAction = {
        type: 'add_drawing',
        tool: 'trend',
        swingPair: wantsLow ? 'latest_two_swing_lows' : 'latest_two_swing_highs',
        label: wantsLow ? 'Trendline (swing lows)' : 'Trendline (swing highs)',
      };
    } else if (pending.operation === 'toggle_indicator') {
      const inlineParams = extractModifiedParamsFromPrompt(q);
      const mergedParams = {
        ...(pending.pendingParameters || {}),
        ...inlineParams,
      };
      rawAction = {
        type: 'toggle_indicator',
        indicatorId: chosen.id || chosen.name,
        uid: chosen.uid,
        ...(typeof mergedParams.visible === 'boolean' ? { visible: mergedParams.visible } : {}),
        label: `Toggle ${chosen.name}`,
      };
    } else if (pending.operation === 'modify_indicator') {
      const inlineParams = extractModifiedParamsFromPrompt(q);
      const mergedParams = {
        ...(pending.pendingParameters || {}),
        ...inlineParams,
      };
      const hasModificationParams = hasExplicitModificationParameters(mergedParams);

      if (!hasModificationParams) {
        // NEVER silently convert modify_indicator into toggle_indicator when parameters are missing.
        // Preserve the selected indicator & original authorization grant, and ask what change is intended.
        const followUpClarification: PendingClarification = {
          ...rawPending,
          operation: 'modify_indicator',
          candidates: [chosen],
          question: `What change should I make to ${chosen.name} (for example, period, color, line width, or visibility)?`,
        };
        return {
          kind: 'clarification',
          clarification: followUpClarification,
          nextMemory: {
            ...memory,
            pendingClarification: followUpClarification,
            chartRefs: {
              ...memory.chartRefs,
              ...(chosen.uid ? { lastIndicatorUid: chosen.uid } : {}),
              ...(chosen.id ? { lastIndicatorId: chosen.id } : {}),
              lastReferencedObjectLabel: chosen.name,
            },
            updatedAtMs: Date.now(),
          },
        };
      }

      rawAction = {
        type: 'modify_indicator',
        indicatorId: chosen.id || chosen.name,
        uid: chosen.uid,
        ...(mergedParams.period !== undefined ? { period: mergedParams.period } : {}),
        ...(mergedParams.color !== undefined ? { color: mergedParams.color } : {}),
        ...(mergedParams.width !== undefined ? { width: mergedParams.width } : {}),
        ...(mergedParams.visible !== undefined ? { visible: mergedParams.visible } : {}),
        label: `Update ${chosen.name}`,
      };
    }

    if (rawAction) {
      return {
        kind: 'action',
        action: rawAction,
        resolvedLabel: chosen.name,
        note: `Clarification resolved: "${chosen.name}"`,
        clearPendingClarification: true,
        originatingRequestId: rawPending.originatingRequestId,
        originatingMessageId: rawPending.originatingMessageId,
        actionAuthorization: rawPending.actionAuthorization ?? null,
        pendingClarification: rawPending,
        selectedCandidate: chosen,
        fromPendingClarification: true,
        nextMemory: {
          ...memory,
          pendingClarification: null,
          chartRefs: {
            ...memory.chartRefs,
            ...(chosen.uid ? { lastIndicatorUid: chosen.uid } : {}),
            ...(chosen.id ? { lastIndicatorId: chosen.id } : {}),
            ...(chosen.drawingId !== undefined ? { lastDrawingId: chosen.drawingId } : {}),
            lastReferencedObjectLabel: chosen.name,
          },
          updatedAtMs: Date.now(),
        },
      };
    }
  }

  // 2. Handle conversational follow-up corrections ("Actually, make it 50", "Actually, use 21 instead", "Make that one a little slower", "Change it back")
  const ql = q.toLowerCase();
  const isRevertPhrase = /\b(change|switch|put|revert|go)\s+(it\s+)?back\b|\bundo\s+(that|last)\b/i.test(ql);
  const isRelativeSpeedPhrase = /\b(?:a\s+little\s+|slightly\s+)?(?:slower|faster|quicker|longer\s+period|shorter\s+period)\b/i.test(ql);
  const isCorrectionPhrase =
    /^(actually|instead|make\s+it|make\s+that|change\s+it|change\s+that|set\s+it|switch\s+it|use\s+\d)\b/i.test(ql) ||
    /\b(change|modify|update|set|make)\s+(its|it|that|that\s+one)\b/i.test(ql) ||
    /\b\d+\s+instead\b/i.test(ql) ||
    isRelativeSpeedPhrase ||
    isRevertPhrase;

  if (isCorrectionPhrase) {
    const targetUid = memory.chartRefs.lastModifiedIndicator?.uid || memory.chartRefs.lastIndicatorUid;
    const targetId = memory.chartRefs.lastModifiedIndicator?.id || memory.chartRefs.lastIndicatorId;
    const liveByUid = targetUid ? chart.indicators.find((i) => i.uid === targetUid) : undefined;
    const fallbackSingleInd =
      !liveByUid && !targetId && chart.indicators.length === 1 ? chart.indicators[0] : undefined;
    const currentPeriod =
      liveByUid?.period ??
      memory.chartRefs.lastModifiedIndicator?.period ??
      fallbackSingleInd?.period;

    const params = extractModifiedParamsFromPrompt(q, currentPeriod);
    const hasParam =
      params.period !== undefined ||
      params.color !== undefined ||
      params.width !== undefined ||
      params.visible !== undefined;

    if (isRevertPhrase && memory.previousCorrections.length > 0) {
      const lastCorr = memory.previousCorrections[memory.previousCorrections.length - 1];
      const liveInd = lastCorr.targetObjectUid
        ? chart.indicators.find((i) => i.uid === lastCorr.targetObjectUid)
        : undefined;
      if (liveInd && lastCorr.updatedParameters) {
        const revertAction: Record<string, unknown> = {
          type: 'modify_indicator',
          uid: liveInd.uid,
          indicatorId: liveInd.id,
          ...lastCorr.updatedParameters,
          label: `Revert ${liveInd.id.toUpperCase()}`,
        };
        return {
          kind: 'action',
          action: revertAction,
          resolvedLabel: `${liveInd.id.toUpperCase()} (${liveInd.uid})`,
          note: `Reverted recent change on ${liveInd.id.toUpperCase()}`,
          clearPendingClarification: false,
          localFollowUpToken: mintLocalFollowUpToken(revertAction),
          nextMemory: memory,
        };
      }
    }

    if (hasParam) {
      const directTarget = liveByUid ?? fallbackSingleInd;
      if (directTarget) {
        const previousSnapshot: Record<string, unknown> = {
          period: directTarget.period,
          color: directTarget.color,
          width: directTarget.width,
          visible: directTarget.visible,
        };
        const corrAction: Record<string, unknown> = {
          type: 'modify_indicator',
          uid: directTarget.uid,
          indicatorId: directTarget.id,
          ...params,
          label: `Update ${directTarget.id.toUpperCase()}`,
        };
        return {
          kind: 'action',
          action: corrAction,
          resolvedLabel: directTarget.scriptName || directTarget.id.toUpperCase(),
          note: `Follow-up adjustment applied to ${directTarget.id.toUpperCase()}`,
          clearPendingClarification: false,
          localFollowUpToken: mintLocalFollowUpToken(corrAction),
          nextMemory: {
            ...memory,
            lastRequestedParameters: params,
            previousCorrections: [
              ...memory.previousCorrections.slice(-15),
              {
                timestamp: Date.now(),
                userText: q,
                resolvedToolName: 'modify_indicator',
                targetObjectUid: directTarget.uid,
                updatedParameters: previousSnapshot,
              },
            ],
            updatedAtMs: Date.now(),
          },
        };
      }

      if (targetId) {
        const matching = chart.indicators.filter(
          (i) => i.id.toLowerCase() === targetId.toLowerCase()
        );
        if (matching.length === 1) {
          const ind = matching[0];
          const previousSnapshot: Record<string, unknown> = {
            period: ind.period,
            color: ind.color,
            width: ind.width,
            visible: ind.visible,
          };
          const indParams =
            params.period === undefined && isRelativeSpeedPhrase && typeof ind.period === 'number'
              ? extractModifiedParamsFromPrompt(q, ind.period)
              : params;
          const corrAction: Record<string, unknown> = {
            type: 'modify_indicator',
            uid: ind.uid,
            indicatorId: ind.id,
            ...indParams,
            label: `Update ${ind.id.toUpperCase()}`,
          };
          return {
            kind: 'action',
            action: corrAction,
            resolvedLabel: ind.scriptName || ind.id.toUpperCase(),
            note: `Follow-up adjustment applied to ${ind.id.toUpperCase()}`,
            clearPendingClarification: false,
            localFollowUpToken: mintLocalFollowUpToken(corrAction),
            nextMemory: {
              ...memory,
              lastRequestedParameters: indParams,
              chartRefs: {
                ...memory.chartRefs,
                lastIndicatorUid: ind.uid,
                lastIndicatorId: ind.id,
              },
              previousCorrections: [
                ...memory.previousCorrections.slice(-15),
                {
                  timestamp: Date.now(),
                  userText: q,
                  resolvedToolName: 'modify_indicator',
                  targetObjectUid: ind.uid,
                  updatedParameters: previousSnapshot,
                },
              ],
              updatedAtMs: Date.now(),
            },
          };
        }
        if (matching.length > 1) {
          const clar: PendingClarification = {
            id: `clarify_corr_${Date.now()}`,
            conversationId: memory.conversationId,
            originalInstruction: q,
            question: `Multiple ${targetId.toUpperCase()} instances are on the chart. Which one should I update?`,
            operation: 'modify_indicator',
            pendingParameters: params,
            createdAtMs: Date.now(),
            candidates: matching.map((ind) => ({
              uid: ind.uid,
              id: ind.id,
              name: `${ind.id.toUpperCase()} (${ind.period || 'auto'})`,
              period: ind.period,
            })),
            chartContext: { symbol: chart.symbol, timeframe: chart.tf },
          };
          return {
            kind: 'clarification',
            clarification: clar,
            nextMemory: {
              ...memory,
              pendingClarification: clar,
              updatedAtMs: Date.now(),
            },
          };
        }
        return {
          kind: 'stale_reference',
          message: `The previously referenced ${targetId.toUpperCase()} indicator is no longer on the active chart.`,
        };
      }
    }
  }

  return { kind: 'none' };
}

/**
 * Executes the read-only `inspect_chart_state` tool directly against live chart & bars.
 */
export function buildInspectChartStateResult(
  chart: ChartConfig,
  bars: Bar[],
  overlays: { showVP?: boolean; showSessions?: boolean; showDrawings?: boolean },
  args?: { scope?: string; filterName?: string }
): Record<string, unknown> {
  const scope = (args?.scope || 'all').toLowerCase();
  const filter = (args?.filterName || '').trim().toLowerCase();

  const indicators = chart.indicators
    .filter((ind) => {
      if (!filter) return true;
      return (
        ind.id.toLowerCase().includes(filter) ||
        (ind.scriptName || '').toLowerCase().includes(filter) ||
        ind.uid.toLowerCase().includes(filter)
      );
    })
    .map((ind) => ({
      uid: ind.uid,
      id: ind.id,
      name: ind.scriptName || IND_CATALOG.find((x) => x.id === ind.id)?.name || ind.id.toUpperCase(),
      kind: ind.kind || 'builtin',
      period: ind.period,
      color: ind.color,
      width: ind.width,
      visible: ind.visible,
    }));

  const drawings = chart.drawings
    .filter((d) => {
      if (!filter) return true;
      return (
        d.tool.toLowerCase().includes(filter) ||
        (d.name || '').toLowerCase().includes(filter) ||
        (d.text || '').toLowerCase().includes(filter)
      );
    })
    .map((d) => ({
      id: d.id,
      tool: d.tool,
      name: d.name || d.text || undefined,
      price1: d.p1,
      price2: d.p2,
      t1: d.t1,
      t2: d.t2,
    }));

  const lastBar = bars[bars.length - 1];
  const prevBar = bars[bars.length - 2];

  const payload: Record<string, unknown> = {
    symbol: chart.symbol,
    timeframe: chart.tf,
    chartType: chart.type,
    marketType: chart.marketType || 'spot',
  };

  if (scope === 'all' || scope === 'indicators') {
    payload.indicators = indicators;
    payload.indicatorCount = indicators.length;
  }
  if (scope === 'all' || scope === 'drawings') {
    payload.drawings = drawings;
    payload.drawingCount = drawings.length;
  }
  if (scope === 'all' || scope === 'overlays') {
    payload.overlays = {
      vp: Boolean(overlays.showVP),
      sessions: Boolean(overlays.showSessions),
      drawings: overlays.showDrawings !== false,
      footprint: Boolean(chart.showFootprint),
      logScale: Boolean(chart.logScale),
      autoScale: chart.autoScale !== false,
    };
  }
  if (scope === 'all' || scope === 'market') {
    payload.barCount = bars.length;
    payload.latestBar = lastBar
      ? {
          t: lastBar.t,
          o: lastBar.o,
          h: lastBar.h,
          l: lastBar.l,
          c: lastBar.c,
          v: lastBar.v,
          prevClose: prevBar?.c ?? null,
        }
      : null;
  }

  return payload;
}

export function createActionLedgerEntry(params: {
  requestId: string;
  conversationId: string;
  actionId: string;
  modelUsed?: string;
  toolName: string;
  chart: Pick<ChartConfig, 'symbol' | 'tf'> & { id?: string };
  rawPayload: unknown;
  result?: AiActionResultRecord;
  statusOverride?: ActionLedgerStatus;
  actualResult?: Record<string, unknown>;
  errorDetails?: string;
}): ActionLedgerEntry {
  const payloadObj =
    params.rawPayload && typeof params.rawPayload === 'object' && !Array.isArray(params.rawPayload)
      ? (params.rawPayload as Record<string, unknown>)
      : {};
  const targetObjectUid =
    typeof payloadObj.uid === 'string'
      ? payloadObj.uid
      : payloadObj.drawingId !== undefined
        ? String(payloadObj.drawingId)
        : typeof payloadObj.indicatorId === 'string'
          ? payloadObj.indicatorId
          : undefined;

  const status: ActionLedgerStatus =
    params.statusOverride ??
    (params.result?.status === 'applied'
      ? 'applied'
      : params.result?.status === 'partially_applied'
        ? 'partially_completed'
        : params.result?.status === 'cancelled'
          ? 'cancelled'
          : params.result?.status === 'awaiting_approval'
            ? 'awaiting_approval'
            : params.result?.status === 'awaiting_clarification'
              ? 'awaiting_clarification'
              : 'failed');

  const validationResult: ActionLedgerEntry['validationResult'] =
    status === 'awaiting_approval'
      ? 'needs_confirmation'
      : status === 'awaiting_clarification'
        ? 'needs_clarification'
        : status === 'failed'
          ? 'invalid'
          : 'valid';

  return {
    requestId: params.requestId,
    conversationId: params.conversationId,
    actionId: params.actionId,
    modelUsed: params.modelUsed,
    toolName: params.toolName,
    targetChart: {
      id: params.chart.id,
      symbol: params.chart.symbol,
      timeframe: params.chart.tf,
    },
    targetObjectUid,
    requestedOperation:
      typeof payloadObj.type === 'string' ? payloadObj.type : params.toolName,
    validationResult,
    status,
    actualResult:
      params.actualResult ??
      (params.result
        ? {
            message: params.result.message,
            label: params.result.label,
            ...(params.result.verifiedState ? { verifiedState: params.result.verifiedState } : {}),
          }
        : undefined),
    errorDetails:
      params.errorDetails ?? (status === 'failed' ? params.result?.message : undefined),
    timestamp: Date.now(),
    payload: params.rawPayload,
    detail: params.result?.message,
  };
}

export function recordExecutionInMemory(
  memory: ConversationMemoryRecord,
  params: {
    actionId: string;
    fingerprint: string;
    toolName: string;
    status: ActionLedgerStatus;
    summary: string;
    rawAction?: Record<string, unknown>;
    updatedRefs: AiConversationRefs;
    chartAfter: ChartConfig;
  }
): ConversationMemoryRecord {
  const { rawAction, updatedRefs, chartAfter } = params;
  const actionType = String(rawAction?.type || params.toolName || '');
  const completedIds =
    params.status === 'applied' && params.actionId
      ? Array.from(new Set([...memory.completedActionIds, params.actionId])).slice(-80)
      : memory.completedActionIds;

  let lastModifiedIndicator = memory.chartRefs.lastModifiedIndicator;
  if (
    params.status === 'applied' &&
    (actionType === 'add_indicator' || actionType === 'modify_indicator' || actionType === 'toggle_indicator')
  ) {
    const uid = updatedRefs.lastIndicatorUid;
    const ind = uid
      ? chartAfter.indicators.find((i) => i.uid === uid)
      : chartAfter.indicators.find(
          (i) => i.id.toLowerCase() === String(rawAction?.indicatorId || updatedRefs.lastIndicatorId || '').toLowerCase()
        );
    if (ind) {
      lastModifiedIndicator = {
        uid: ind.uid,
        id: ind.id,
        name: ind.scriptName || ind.id.toUpperCase(),
        period: ind.period,
        color: ind.color,
        width: ind.width,
        visible: ind.visible,
        updatedAtMs: Date.now(),
      };
    }
  }

  const nextExecuted = [
    ...memory.executedActions.filter((a) => a.actionId !== params.actionId),
    {
      actionId: params.actionId,
      fingerprint: params.fingerprint,
      toolName: params.toolName,
      targetObjectUid:
        typeof rawAction?.uid === 'string'
          ? rawAction.uid
          : updatedRefs.lastIndicatorUid,
      targetId:
        typeof rawAction?.indicatorId === 'string'
          ? rawAction.indicatorId
          : typeof rawAction?.tool === 'string'
            ? rawAction.tool
            : undefined,
      status: params.status,
      summary: params.summary,
      timestamp: Date.now(),
    },
  ].slice(-40);

  const recentSummaries = nextExecuted
    .filter((a) => a.status === 'applied')
    .slice(-5)
    .map((a) => a.summary);

  const extractedRequestedParams: Record<string, unknown> = {};
  if (rawAction) {
    for (const key of ['indicatorId', 'period', 'color', 'width', 'tool', 'levelMode', 'swingPair', 'timeframe', 'chartType', 'overlay', 'enabled']) {
      if (rawAction[key] !== undefined) extractedRequestedParams[key] = rawAction[key];
    }
  }

  const lastDrawingLabel =
    params.status === 'applied' && (actionType === 'add_drawing' || actionType === 'modify_drawing')
      ? params.summary
      : memory.chartRefs.lastDrawingLabel;

  return {
    ...memory,
    activeSymbol: chartAfter.symbol,
    activeTimeframe: chartAfter.tf,
    summary: recentSummaries.length
      ? `${chartAfter.symbol} (${chartAfter.tf}): ${recentSummaries.join(' | ')}`
      : memory.summary,
    chartRefs: {
      ...memory.chartRefs,
      lastIndicatorUid: updatedRefs.lastIndicatorUid,
      lastIndicatorId: updatedRefs.lastIndicatorId,
      lastModifiedIndicator,
      lastDrawingId: updatedRefs.lastDrawingId,
      lastDrawingTool: updatedRefs.lastDrawingTool,
      ...(lastDrawingLabel ? { lastDrawingLabel } : {}),
      lastReferencedObjectLabel: params.summary,
    },
    ...(Object.keys(extractedRequestedParams).length > 0
      ? { lastRequestedParameters: extractedRequestedParams }
      : {}),
    executedActions: nextExecuted,
    completedActionIds: completedIds,
    updatedAtMs: Date.now(),
  };
}
