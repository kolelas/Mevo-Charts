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
  CompoundSubtaskRecord,
  CompoundSubtaskStatus,
  ConversationMemoryRecord,
  PendingClarification,
  PendingClarificationCandidate,
  TaskScopedParameterRecord,
} from '../../types/mevo';
import { type LocalFollowUpToken, mintLocalFollowUpToken } from './actionExecutor';
import { type AiConversationRefs, resolveClarificationSelection } from './chatActions';
import { CLARIFICATION_TTL_MS, hasExplicitModificationParameters } from './skills/permissions';

const STORAGE_KEY = 'mevo_ai_convs';

export const TASK_PARAMETER_TTL_MS = 20 * 60 * 1000;
export const COMPOUND_TASK_TTL_MS = 30 * 60 * 1000;
export const MAX_PARAM_COUNT = 12;
export const MAX_PARAM_STRING_LENGTH = 120;
export const MAX_SERIALIZED_PARAM_LENGTH = 1200;
export const MAX_SERIALIZED_SUBTASKS = 10;

const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const ALLOWED_PARAMETER_KEYS = new Set([
  'indicatorId',
  'period',
  'color',
  'width',
  'visible',
  'lineWidth',
  'lineStyle',
  'fillColor',
  'fillOpacity',
  'tool',
  'levelMode',
  'swingPair',
  'timeframe',
  'symbol',
  'chartType',
  'overlay',
  'enabled',
  'relativeAdjustment',
  'excludedTargets',
  'extendLeft',
  'extendRight',
  'locked',
  'text',
  'name',
]);

const VALID_SUBTASK_STATUSES = new Set<CompoundSubtaskStatus>([
  'pending',
  'in_progress',
  'completed',
  'awaiting_approval',
  'awaiting_clarification',
  'failed',
  'skipped',
  'cancelled',
]);

function isUnsafeKey(key: string): boolean {
  return UNSAFE_OBJECT_KEYS.has(key);
}

function sanitizeParameterValue(key: string, value: unknown): unknown {
  if (value === undefined || value === null) return undefined;
  if (key === 'period') {
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n) || n < 1 || n > 500) return undefined;
    return Math.round(n);
  }
  if (key === 'width' || key === 'lineWidth') {
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n) || n < 0.5 || n > 6) return undefined;
    return Number(n.toFixed(2));
  }
  if (key === 'fillOpacity') {
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n) || n < 0 || n > 1) return undefined;
    return Number(n.toFixed(2));
  }
  if (key === 'visible' || key === 'enabled' || key === 'extendLeft' || key === 'extendRight' || key === 'locked') {
    return typeof value === 'boolean' ? value : undefined;
  }
  if (key === 'relativeAdjustment') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const obj = value as Record<string, unknown>;
    const direction = obj.direction === 'increase' || obj.direction === 'decrease' ? obj.direction : undefined;
    if (!direction) return undefined;
    const target = typeof obj.target === 'string' ? obj.target.trim().slice(0, 60) : 'referenced_indicator';
    const parameter = typeof obj.parameter === 'string' ? obj.parameter.trim().slice(0, 40) : 'period';
    return { target, parameter, direction };
  }
  if (key === 'excludedTargets') {
    if (!Array.isArray(value)) return undefined;
    const list = value
      .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      .map((x) => x.trim().slice(0, 60))
      .slice(0, 8);
    return list.length > 0 ? list : undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    return trimmed.slice(0, MAX_PARAM_STRING_LENGTH);
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'boolean') {
    return value;
  }
  return undefined;
}

export function sanitizeRequestedParameters(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const src = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  let count = 0;

  for (const key of Object.keys(src)) {
    if (count >= MAX_PARAM_COUNT) break;
    if (isUnsafeKey(key) || !ALLOWED_PARAMETER_KEYS.has(key)) continue;
    if (!Object.prototype.hasOwnProperty.call(src, key)) continue;
    const cleaned = sanitizeParameterValue(key, src[key]);
    if (cleaned === undefined) continue;
    out[key] = cleaned;
    try {
      if (JSON.stringify(out).length > MAX_SERIALIZED_PARAM_LENGTH) {
        delete out[key];
        break;
      }
    } catch {
      delete out[key];
      break;
    }
    count++;
  }
  return out;
}

export function computeTaskFingerprint(params: {
  conversationId: string;
  operation?: string;
  targetObject?: string;
  taskText?: string;
}): string {
  const parts = [
    params.conversationId.trim().slice(0, 64),
    (params.operation || '').trim().toLowerCase().slice(0, 40),
    (params.targetObject || '').trim().toLowerCase().slice(0, 60),
  ];
  const seed = parts.some(Boolean)
    ? parts.join('|')
    : `${params.conversationId}|${(params.taskText || '').trim().toLowerCase().slice(0, 80)}`;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `task_${(hash >>> 0).toString(36)}`;
}

export function buildTaskScopedParameterContext(params: {
  conversationId: string;
  taskId: string;
  operation?: string;
  targetObject?: string;
  symbol?: string;
  timeframe?: string;
  parameters: Record<string, unknown>;
  createdAtMs?: number;
  nowMs?: number;
  ttlMs?: number;
}): TaskScopedParameterRecord | null {
  const cleanParams = sanitizeRequestedParameters(params.parameters);
  if (Object.keys(cleanParams).length === 0) return null;
  const now = params.nowMs ?? Date.now();
  const ttl = params.ttlMs ?? TASK_PARAMETER_TTL_MS;
  return {
    conversationId: params.conversationId,
    taskId: params.taskId,
    ...(params.operation ? { operation: params.operation.trim().slice(0, 40) } : {}),
    ...(params.targetObject ? { targetObject: params.targetObject.trim().slice(0, 60) } : {}),
    ...(params.symbol ? { symbol: params.symbol.trim().toUpperCase().slice(0, 24) } : {}),
    ...(params.timeframe ? { timeframe: params.timeframe.trim().toLowerCase().slice(0, 12) } : {}),
    parameters: cleanParams,
    createdAtMs: params.createdAtMs ?? now,
    updatedAtMs: now,
    expiresAtMs: now + ttl,
  };
}

export function resolveActiveParameterContext(
  memory: ConversationMemoryRecord | null | undefined,
  opts: {
    conversationId?: string;
    taskId?: string;
    symbol?: string;
    timeframe?: string;
    allowCrossSymbol?: boolean;
    allowCrossTask?: boolean;
    nowMs?: number;
  }
): TaskScopedParameterRecord | null {
  if (!memory) return null;
  const now = opts.nowMs ?? Date.now();
  const ctx = memory.lastRequestedParameterContext;
  if (ctx && typeof ctx === 'object') {
    if (opts.conversationId && ctx.conversationId && ctx.conversationId !== opts.conversationId) {
      return null;
    }
    if (typeof ctx.expiresAtMs === 'number' && Number.isFinite(ctx.expiresAtMs) && now > ctx.expiresAtMs) {
      return null;
    }
    if (
      !opts.allowCrossSymbol &&
      opts.symbol &&
      ctx.symbol &&
      ctx.symbol.toUpperCase() !== opts.symbol.toUpperCase()
    ) {
      return null;
    }
    if (
      !opts.allowCrossSymbol &&
      opts.timeframe &&
      ctx.timeframe &&
      ctx.timeframe.toLowerCase() !== opts.timeframe.toLowerCase()
    ) {
      return null;
    }
    if (!opts.allowCrossTask && opts.taskId && ctx.taskId && ctx.taskId !== opts.taskId) {
      return null;
    }
    const clean = sanitizeRequestedParameters(ctx.parameters);
    if (Object.keys(clean).length === 0) return null;
    return { ...ctx, parameters: clean };
  }
  return null;
}

export function sanitizeCompoundSubtasks(raw: unknown): CompoundSubtaskRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: CompoundSubtaskRecord[] = [];
  for (let i = 0; i < raw.length && out.length < MAX_SERIALIZED_SUBTASKS; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const order =
      typeof obj.order === 'number' && Number.isFinite(obj.order) && obj.order >= 1
        ? Math.round(obj.order)
        : out.length + 1;
    const action = typeof obj.action === 'string' ? obj.action.trim().slice(0, 180) : '';
    if (!action) continue;
    const readOnly = Boolean(obj.readOnly);
    const requiresMutation =
      typeof obj.requiresMutation === 'boolean' ? obj.requiresMutation : !readOnly;
    const approvalRequired =
      typeof obj.approvalRequired === 'boolean' ? obj.approvalRequired : false;
    const dependsOn = Array.isArray(obj.dependsOn)
      ? Array.from(
          new Set(
            obj.dependsOn
              .filter((d): d is number => typeof d === 'number' && Number.isFinite(d) && d >= 1)
              .map((d) => Math.round(d))
          )
        ).slice(0, 8)
      : [];
    const statusRaw = typeof obj.status === 'string' ? obj.status : 'pending';
    const status: CompoundSubtaskStatus = VALID_SUBTASK_STATUSES.has(statusRaw as CompoundSubtaskStatus)
      ? (statusRaw as CompoundSubtaskStatus)
      : 'pending';
    const id =
      typeof obj.id === 'string' && obj.id.trim()
        ? obj.id.trim().slice(0, 48)
        : `st_${order}`;
    out.push({
      id,
      order,
      action,
      ...(typeof obj.kind === 'string' && obj.kind.trim() ? { kind: obj.kind.trim().slice(0, 32) } : {}),
      readOnly,
      requiresMutation,
      approvalRequired,
      dependsOn,
      status,
      ...(typeof obj.toolName === 'string' && obj.toolName.trim()
        ? { toolName: obj.toolName.trim().slice(0, 60) }
        : {}),
      ...(typeof obj.resultSummary === 'string' && obj.resultSummary.trim()
        ? { resultSummary: obj.resultSummary.trim().slice(0, 180) }
        : {}),
      ...(typeof obj.updatedAtMs === 'number' && Number.isFinite(obj.updatedAtMs)
        ? { updatedAtMs: obj.updatedAtMs }
        : {}),
    });
  }
  return out;
}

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
        ? {
            ...existing.lastInspectedObject,
            label:
              typeof existing.lastInspectedObject.label === 'string'
                ? existing.lastInspectedObject.label.slice(0, 120)
                : '',
          }
        : undefined,
    lastRequestedParameterContext: (() => {
      const ctx = existing.lastRequestedParameterContext;
      if (!ctx || typeof ctx !== 'object' || Array.isArray(ctx)) return undefined;
      if (ctx.conversationId && ctx.conversationId !== conv.id) return null;
      if (typeof ctx.expiresAtMs === 'number' && Number.isFinite(ctx.expiresAtMs) && Date.now() > ctx.expiresAtMs) {
        return null;
      }
      const cleanParams = sanitizeRequestedParameters(ctx.parameters);
      if (Object.keys(cleanParams).length === 0) return null;
      return {
        ...ctx,
        conversationId: conv.id,
        parameters: cleanParams,
      };
    })(),
    lastRequestedParameters: (() => {
      const ctx = existing.lastRequestedParameterContext;
      if (ctx && typeof ctx === 'object' && !Array.isArray(ctx)) {
        if (ctx.conversationId && ctx.conversationId !== conv.id) return undefined;
        if (typeof ctx.expiresAtMs === 'number' && Number.isFinite(ctx.expiresAtMs) && Date.now() > ctx.expiresAtMs) {
          return undefined;
        }
        const cleaned = sanitizeRequestedParameters(ctx.parameters);
        return Object.keys(cleaned).length > 0 ? cleaned : undefined;
      }
      if (existing.lastRequestedParameters && typeof existing.lastRequestedParameters === 'object') {
        const cleaned = sanitizeRequestedParameters(existing.lastRequestedParameters);
        return Object.keys(cleaned).length > 0 ? cleaned : undefined;
      }
      return undefined;
    })(),
    incompleteCompoundTask:
      existing.incompleteCompoundTask && typeof existing.incompleteCompoundTask === 'object'
        ? (() => {
            const ct = existing.incompleteCompoundTask;
            if (ct.conversationId && ct.conversationId !== conv.id) return null;
            if (typeof ct.expiresAtMs === 'number' && Number.isFinite(ct.expiresAtMs) && Date.now() > ct.expiresAtMs) {
              return null;
            }
            const subtasks = sanitizeCompoundSubtasks(ct.subtasks);
            return {
              ...ct,
              conversationId: conv.id,
              taskText: typeof ct.taskText === 'string' ? ct.taskText.slice(0, 220) : '',
              ...(subtasks.length > 0 ? { subtasks } : {}),
              completedClauses: Array.isArray(ct.completedClauses)
                ? ct.completedClauses.map((s) => String(s).slice(0, 140)).slice(-10)
                : [],
              remainingClauses: Array.isArray(ct.remainingClauses)
                ? ct.remainingClauses.map((s) => String(s).slice(0, 140)).slice(-10)
                : [],
            };
          })()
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
      nextRefs.lastDrawingLabel = undefined;
    }
  }

  let nextInspected = memory.lastInspectedObject;
  if (nextInspected) {
    const symMismatch = Boolean(
      nextInspected.symbol && nextInspected.symbol.toUpperCase() !== chart.symbol.toUpperCase()
    );
    const tfMismatch = Boolean(
      nextInspected.timeframe && nextInspected.timeframe.toLowerCase() !== chart.tf.toLowerCase()
    );
    if (symMismatch || tfMismatch) {
      nextInspected = undefined;
    } else if (nextInspected.kind === 'drawing' && nextInspected.drawingId !== undefined) {
      const stillExists = chart.drawings.some((d) => d.id === nextInspected?.drawingId);
      if (!stillExists) nextInspected = undefined;
    } else if (nextInspected.kind === 'indicator' && nextInspected.uid) {
      const stillExists = chart.indicators.some((i) => i.uid === nextInspected?.uid);
      if (!stillExists) nextInspected = undefined;
    }
  }

  const nowMs = Date.now();
  const symChanged = Boolean(
    memory.activeSymbol && memory.activeSymbol.toUpperCase() !== chart.symbol.toUpperCase()
  );
  const tfChanged = Boolean(
    memory.activeTimeframe && memory.activeTimeframe.toLowerCase() !== chart.tf.toLowerCase()
  );
  let nextParamCtx = memory.lastRequestedParameterContext;
  let nextParams = memory.lastRequestedParameters;
  if (nextParamCtx) {
    const expired =
      typeof nextParamCtx.expiresAtMs === 'number' && nowMs > nextParamCtx.expiresAtMs;
    const paramSymMismatch = Boolean(
      nextParamCtx.symbol && nextParamCtx.symbol.toUpperCase() !== chart.symbol.toUpperCase()
    );
    const paramTfMismatch = Boolean(
      nextParamCtx.timeframe && nextParamCtx.timeframe.toLowerCase() !== chart.tf.toLowerCase()
    );
    if (expired || paramSymMismatch || paramTfMismatch) {
      nextParamCtx = null;
      nextParams = undefined;
    }
  } else if (symChanged || tfChanged) {
    nextParams = undefined;
  }

  let nextCompound = memory.incompleteCompoundTask;
  if (
    nextCompound &&
    typeof nextCompound.expiresAtMs === 'number' &&
    Number.isFinite(nextCompound.expiresAtMs) &&
    nowMs > nextCompound.expiresAtMs
  ) {
    nextCompound = null;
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
    lastInspectedObject: nextInspected,
    lastRequestedParameterContext: nextParamCtx,
    lastRequestedParameters: nextParams,
    incompleteCompoundTask: nextCompound,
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
            lastRequestedParameters: sanitizeRequestedParameters(params),
            lastRequestedParameterContext: buildTaskScopedParameterContext({
              conversationId: memory.conversationId,
              taskId: computeTaskFingerprint({
                conversationId: memory.conversationId,
                operation: 'modify_indicator',
                targetObject: directTarget.uid,
              }),
              operation: 'modify_indicator',
              targetObject: directTarget.uid,
              symbol: chart.symbol,
              timeframe: chart.tf,
              parameters: params,
            }),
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
              lastRequestedParameters: sanitizeRequestedParameters(indParams),
              lastRequestedParameterContext: buildTaskScopedParameterContext({
                conversationId: memory.conversationId,
                taskId: computeTaskFingerprint({
                  conversationId: memory.conversationId,
                  operation: 'modify_indicator',
                  targetObject: ind.uid,
                }),
                operation: 'modify_indicator',
                targetObject: ind.uid,
                symbol: chart.symbol,
                timeframe: chart.tf,
                parameters: indParams,
              }),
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

  const extractedRequestedParams: Record<string, unknown> = rawAction
    ? sanitizeRequestedParameters(rawAction)
    : {};
  const isDrawingAction =
    actionType === 'add_drawing' ||
    actionType === 'modify_drawing' ||
    actionType === 'remove_drawing';
  const liveDrawingAfter =
    isDrawingAction && updatedRefs.lastDrawingId !== undefined
      ? chartAfter.drawings.find((d) => d.id === updatedRefs.lastDrawingId)
      : undefined;

  const lastDrawingLabel =
    params.status === 'applied' && (actionType === 'add_drawing' || actionType === 'modify_drawing') && liveDrawingAfter
      ? liveDrawingAfter.name || liveDrawingAfter.text || params.summary.slice(0, 80)
      : liveDrawingAfter
        ? memory.chartRefs.lastDrawingLabel
        : undefined;

  const targetObjForParams =
    typeof rawAction?.uid === 'string'
      ? rawAction.uid
      : typeof rawAction?.indicatorId === 'string'
        ? rawAction.indicatorId
        : liveDrawingAfter
          ? `drawing#${liveDrawingAfter.id}`
          : typeof rawAction?.tool === 'string'
            ? rawAction.tool
            : undefined;
  const nextTaskId = computeTaskFingerprint({
    conversationId: memory.conversationId,
    operation: actionType,
    targetObject: targetObjForParams,
  });
  const nextParamContext =
    Object.keys(extractedRequestedParams).length > 0
      ? buildTaskScopedParameterContext({
          conversationId: memory.conversationId,
          taskId: nextTaskId,
          operation: actionType,
          targetObject: targetObjForParams,
          symbol: chartAfter.symbol,
          timeframe: chartAfter.tf,
          parameters: extractedRequestedParams,
        })
      : memory.lastRequestedParameterContext;

  const nextChartRefs: ConversationMemoryRecord['chartRefs'] = {
    ...memory.chartRefs,
    ...(!isDrawingAction
      ? {
          lastIndicatorUid: updatedRefs.lastIndicatorUid,
          lastIndicatorId: updatedRefs.lastIndicatorId,
          lastModifiedIndicator,
        }
      : {}),
    ...(isDrawingAction && liveDrawingAfter
      ? {
          lastDrawingId: liveDrawingAfter.id,
          lastDrawingTool: liveDrawingAfter.tool,
          ...(lastDrawingLabel ? { lastDrawingLabel } : {}),
        }
      : !isDrawingAction
        ? {
            lastDrawingId: memory.chartRefs.lastDrawingId,
            lastDrawingTool: memory.chartRefs.lastDrawingTool,
            lastDrawingLabel: memory.chartRefs.lastDrawingLabel,
          }
        : {
            lastDrawingId: undefined,
            lastDrawingTool: undefined,
            lastDrawingLabel: undefined,
          }),
    lastReferencedObjectLabel: params.summary,
  };

  return {
    ...memory,
    activeSymbol: chartAfter.symbol,
    activeTimeframe: chartAfter.tf,
    summary: recentSummaries.length
      ? `${chartAfter.symbol} (${chartAfter.tf}): ${recentSummaries.join(' | ')}`
      : memory.summary,
    chartRefs: nextChartRefs,
    ...(Object.keys(extractedRequestedParams).length > 0
      ? {
          lastRequestedParameters: extractedRequestedParams,
          lastRequestedParameterContext: nextParamContext,
        }
      : {}),
    executedActions: nextExecuted,
    completedActionIds: completedIds,
    updatedAtMs: Date.now(),
  };
}
