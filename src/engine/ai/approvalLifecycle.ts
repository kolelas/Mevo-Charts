/**
 * MEVO AI — Approval Lifecycle, Cancellation & Fail-Closed Race Protection Controller
 *
 * Enforces:
 *   1. Generation-token + identity-keyed (`conversationId::messageId::actionId`) duplicate
 *      confirmation protection so stale callbacks or cleanup blocks can never interfere
 *      with newer confirmations.
 *   2. Immediate cancellation invalidation with `AbortController` signalling AND explicit
 *      generation/status revalidation after every asynchronous boundary (never relying on
 *      abort alone).
 *   3. Conversation-switch invalidation so confirmations started in one conversation can
 *      never execute against or mutate another conversation.
 *   4. Strict fail-closed validation of conversation, message, action result record,
 *      `awaiting_approval` status, and exact target/parameter binding fingerprint both
 *      before async verification and immediately before action execution.
 *   5. Zero caller-controlled fetch injection seams.
 */

import type { AiActionResultRecord, AiConversation, AiMessage } from '../../types/mevo';

export interface ApprovalSnapshot {
  activeConversationId: string | null;
  conversations: readonly AiConversation[];
}

export interface ApprovalToken {
  readonly key: string;
  readonly conversationId: string;
  readonly messageId: string;
  readonly actionId: string;
  readonly generation: number;
  readonly signal: AbortSignal;
  readonly bindingFingerprint: string;
}

export type ApprovalValidationFailureReason =
  | 'missing_conversation_id'
  | 'conversation_mismatch'
  | 'missing_conversation'
  | 'missing_message'
  | 'missing_result'
  | 'not_awaiting_approval'
  | 'missing_action_payload'
  | 'binding_mismatch'
  | 'already_confirming'
  | 'cancelled_or_aborted'
  | 'stale_generation';

export type ApprovalBeginResult =
  | {
      ok: true;
      token: ApprovalToken;
      message: AiMessage;
      result: AiActionResultRecord;
      rawAction: unknown;
    }
  | { ok: false; reason: ApprovalValidationFailureReason; message: string };

export type ApprovalValidationResult =
  | { ok: true; message: AiMessage; result: AiActionResultRecord; rawAction: unknown }
  | { ok: false; reason: ApprovalValidationFailureReason; message: string };

interface ActiveApprovalEntry {
  key: string;
  conversationId: string;
  messageId: string;
  actionId: string;
  generation: number;
  controller: AbortController;
  bindingFingerprint: string;
  cancelled: boolean;
}

export function makeApprovalKey(
  conversationId: string,
  messageId: string,
  actionId: string
): string {
  return `${conversationId}::${messageId}::${actionId}`;
}

function stableCanonicalize(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(stableCanonicalize);
  const obj = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    const v = obj[key];
    if (v !== undefined) {
      sorted[key] = stableCanonicalize(v);
    }
  }
  return sorted;
}

/**
 * Deterministic binding fingerprint covering action type, target, and all parameters.
 * Any change to target or parameters between confirmation start and execution fails closed.
 */
export function computeActionBindingFingerprint(rawAction: unknown): string | null {
  if (rawAction === null || rawAction === undefined) return null;
  if (typeof rawAction !== 'object' || Array.isArray(rawAction)) return null;
  try {
    return JSON.stringify(stableCanonicalize(rawAction));
  } catch {
    return null;
  }
}

export function validateApprovalRecordFailClosed(params: {
  conversationId: string | null | undefined;
  messageId: string;
  actionId: string;
  snapshot: ApprovalSnapshot;
  expectedBindingFingerprint?: string;
}): ApprovalValidationResult {
  const convId = typeof params.conversationId === 'string' ? params.conversationId.trim() : '';
  if (!convId) {
    return {
      ok: false,
      reason: 'missing_conversation_id',
      message: 'Originating conversation ID is missing.',
    };
  }

  if (params.snapshot.activeConversationId !== convId) {
    return {
      ok: false,
      reason: 'conversation_mismatch',
      message: 'Active conversation changed before the action could execute.',
    };
  }

  const conv = params.snapshot.conversations.find((c) => c.id === convId);
  if (!conv) {
    return {
      ok: false,
      reason: 'missing_conversation',
      message: 'Originating conversation no longer exists.',
    };
  }

  const msg = conv.messages.find((m) => m.id === params.messageId);
  if (!msg) {
    return {
      ok: false,
      reason: 'missing_message',
      message: 'Originating message no longer exists.',
    };
  }

  const actionResults = Array.isArray(msg.actionResults) ? msg.actionResults : [];
  const liveResult = actionResults.find((r) => r.id === params.actionId);
  if (!liveResult) {
    return {
      ok: false,
      reason: 'missing_result',
      message: 'Pending action-result record is missing.',
    };
  }

  if (liveResult.status !== 'awaiting_approval') {
    return {
      ok: false,
      reason: 'not_awaiting_approval',
      message: `Action status is "${liveResult.status}", not "awaiting_approval".`,
    };
  }

  const fingerprint = computeActionBindingFingerprint(liveResult.rawAction);
  if (!fingerprint) {
    return {
      ok: false,
      reason: 'missing_action_payload',
      message: 'Pending action payload is missing or invalid.',
    };
  }

  if (
    params.expectedBindingFingerprint !== undefined &&
    fingerprint !== params.expectedBindingFingerprint
  ) {
    return {
      ok: false,
      reason: 'binding_mismatch',
      message: 'Action target or parameters changed after confirmation started.',
    };
  }

  if (msg.actionAuthorization?.conversationId && msg.actionAuthorization.conversationId !== convId) {
    return {
      ok: false,
      reason: 'conversation_mismatch',
      message: 'Action authorization belongs to a different conversation.',
    };
  }

  return {
    ok: true,
    message: msg,
    result: liveResult,
    rawAction: liveResult.rawAction,
  };
}

export class ApprovalLifecycleController {
  private nextGeneration = 1;
  private active = new Map<string, ActiveApprovalEntry>();
  private listeners = new Set<() => void>();

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  begin(params: {
    conversationId: string | null | undefined;
    messageId: string;
    actionId: string;
    snapshot: ApprovalSnapshot;
    expectedRawAction?: unknown;
  }): ApprovalBeginResult {
    const expectedFingerprint =
      params.expectedRawAction !== undefined
        ? (computeActionBindingFingerprint(params.expectedRawAction) ?? undefined)
        : undefined;

    if (params.expectedRawAction !== undefined && expectedFingerprint === undefined) {
      return {
        ok: false,
        reason: 'missing_action_payload',
        message: 'Requested action payload is missing or invalid.',
      };
    }

    const validation = validateApprovalRecordFailClosed({
      conversationId: params.conversationId,
      messageId: params.messageId,
      actionId: params.actionId,
      snapshot: params.snapshot,
      expectedBindingFingerprint: expectedFingerprint,
    });
    if (!validation.ok) return validation;

    const convId = String(params.conversationId).trim();
    const key = makeApprovalKey(convId, params.messageId, params.actionId);
    const existing = this.active.get(key);
    if (existing && !existing.cancelled && !existing.controller.signal.aborted) {
      return {
        ok: false,
        reason: 'already_confirming',
        message: 'This action is already being confirmed.',
      };
    }

    const bindingFingerprint = computeActionBindingFingerprint(validation.rawAction);
    if (!bindingFingerprint) {
      return {
        ok: false,
        reason: 'missing_action_payload',
        message: 'Pending action payload is missing or invalid.',
      };
    }

    const generation = this.nextGeneration++;
    const controller = new AbortController();
    const entry: ActiveApprovalEntry = {
      key,
      conversationId: convId,
      messageId: params.messageId,
      actionId: params.actionId,
      generation,
      controller,
      bindingFingerprint,
      cancelled: false,
    };
    this.active.set(key, entry);
    this.notify();

    return {
      ok: true,
      token: {
        key,
        conversationId: convId,
        messageId: params.messageId,
        actionId: params.actionId,
        generation,
        signal: controller.signal,
        bindingFingerprint,
      },
      message: validation.message,
      result: validation.result,
      rawAction: validation.rawAction,
    };
  }

  revalidate(token: ApprovalToken, snapshot: ApprovalSnapshot): ApprovalValidationResult {
    const current = this.active.get(token.key);
    if (!current || current.generation !== token.generation) {
      return {
        ok: false,
        reason: 'stale_generation',
        message: 'Confirmation token is stale or superseded.',
      };
    }

    if (current.cancelled || current.controller.signal.aborted || token.signal.aborted) {
      return {
        ok: false,
        reason: 'cancelled_or_aborted',
        message: 'Confirmation was cancelled or aborted.',
      };
    }

    return validateApprovalRecordFailClosed({
      conversationId: token.conversationId,
      messageId: token.messageId,
      actionId: token.actionId,
      snapshot,
      expectedBindingFingerprint: token.bindingFingerprint,
    });
  }

  cancel(conversationId: string, messageId: string, actionId: string): boolean {
    const key = makeApprovalKey(conversationId, messageId, actionId);
    const entry = this.active.get(key);
    if (!entry) return false;
    entry.cancelled = true;
    this.active.delete(key);
    entry.controller.abort();
    this.notify();
    return true;
  }

  invalidateMessage(conversationId: string, messageId: string): number {
    let invalidated = 0;
    const toAbort: AbortController[] = [];
    for (const [key, entry] of this.active.entries()) {
      if (entry.conversationId === conversationId && entry.messageId === messageId) {
        entry.cancelled = true;
        this.active.delete(key);
        toAbort.push(entry.controller);
        invalidated++;
      }
    }
    for (const ctrl of toAbort) {
      ctrl.abort();
    }
    if (invalidated > 0) this.notify();
    return invalidated;
  }

  invalidateConversation(conversationId: string): number {
    let invalidated = 0;
    const toAbort: AbortController[] = [];
    for (const [key, entry] of this.active.entries()) {
      if (entry.conversationId === conversationId) {
        entry.cancelled = true;
        this.active.delete(key);
        toAbort.push(entry.controller);
        invalidated++;
      }
    }
    for (const ctrl of toAbort) {
      ctrl.abort();
    }
    if (invalidated > 0) this.notify();
    return invalidated;
  }

  invalidateAllExcept(activeConversationId: string | null): number {
    let invalidated = 0;
    const toAbort: AbortController[] = [];
    for (const [key, entry] of this.active.entries()) {
      if (entry.conversationId !== activeConversationId) {
        entry.cancelled = true;
        this.active.delete(key);
        toAbort.push(entry.controller);
        invalidated++;
      }
    }
    for (const ctrl of toAbort) {
      ctrl.abort();
    }
    if (invalidated > 0) this.notify();
    return invalidated;
  }

  /**
   * Generation-safe release: a stale `finally` block from an older confirmation can
   * NEVER delete or alter a newer confirmation's in-flight entry.
   */
  release(token: ApprovalToken): boolean {
    const current = this.active.get(token.key);
    if (!current || current.generation !== token.generation) {
      return false;
    }
    this.active.delete(token.key);
    this.notify();
    return true;
  }

  isConfirming(conversationId: string, messageId: string, actionId: string): boolean {
    const key = makeApprovalKey(conversationId, messageId, actionId);
    const entry = this.active.get(key);
    return Boolean(entry && !entry.cancelled && !entry.controller.signal.aborted);
  }

  getActiveKeys(): string[] {
    const keys: string[] = [];
    for (const [key, entry] of this.active.entries()) {
      if (!entry.cancelled && !entry.controller.signal.aborted) {
        keys.push(key);
      }
    }
    return keys;
  }

  getActiveCount(): number {
    return this.getActiveKeys().length;
  }
}

export type ExecuteApprovalOutcome =
  | { status: 'executed'; generation: number }
  | { status: 'blocked'; reason: ApprovalValidationFailureReason; message: string; generation?: number }
  | { status: 'error'; message: string; generation: number };

/**
 * Coordinates an approved action across optional async pre-execution verification boundaries
 * with strict pre-flight validation, post-async revalidation immediately before `execute`,
 * and generation-safe cleanup.
 */
export async function executeApprovedActionWithLifecycle(params: {
  controller: ApprovalLifecycleController;
  conversationId: string | null | undefined;
  messageId: string;
  actionId: string;
  expectedRawAction?: unknown;
  getSnapshot: () => ApprovalSnapshot;
  beforeExecute?: (ctx: {
    token: ApprovalToken;
    message: AiMessage;
    rawAction: unknown;
    result: AiActionResultRecord;
  }) => Promise<{ ok: true } | { ok: false; message: string }>;
  execute: (ctx: {
    token: ApprovalToken;
    message: AiMessage;
    rawAction: unknown;
    result: AiActionResultRecord;
  }) => void;
}): Promise<ExecuteApprovalOutcome> {
  const beginRes = params.controller.begin({
    conversationId: params.conversationId,
    messageId: params.messageId,
    actionId: params.actionId,
    snapshot: params.getSnapshot(),
    expectedRawAction: params.expectedRawAction,
  });
  if (!beginRes.ok) {
    return {
      status: 'blocked',
      reason: beginRes.reason,
      message: beginRes.message,
    };
  }

  const { token } = beginRes;
  try {
    if (params.beforeExecute) {
      const check = await params.beforeExecute({
        token,
        message: beginRes.message,
        rawAction: beginRes.rawAction,
        result: beginRes.result,
      });

      // Always revalidate immediately after async boundary — never trust AbortSignal alone.
      const postAsyncCheck = params.controller.revalidate(token, params.getSnapshot());
      if (!postAsyncCheck.ok) {
        return {
          status: 'blocked',
          reason: postAsyncCheck.reason,
          message: postAsyncCheck.message,
          generation: token.generation,
        };
      }

      if (!check.ok) {
        return {
          status: 'error',
          message: check.message,
          generation: token.generation,
        };
      }
    }

    // Final synchronous fail-closed revalidation immediately before invoking execution.
    const finalCheck = params.controller.revalidate(token, params.getSnapshot());
    if (!finalCheck.ok) {
      return {
        status: 'blocked',
        reason: finalCheck.reason,
        message: finalCheck.message,
        generation: token.generation,
      };
    }

    params.execute({
      token,
      message: finalCheck.message,
      rawAction: finalCheck.rawAction,
      result: finalCheck.result,
    });

    return {
      status: 'executed',
      generation: token.generation,
    };
  } catch (err) {
    return {
      status: 'error',
      message: err instanceof Error ? err.message : 'Unexpected approval execution error.',
      generation: token.generation,
    };
  } finally {
    params.controller.release(token);
  }
}

/**
 * Pure state-transition helper for marking a pending approval cancelled without overwriting
 * completed/unrelated actions.
 */
export function markActionResultCancelled(
  conversations: readonly AiConversation[],
  conversationId: string,
  messageId: string,
  actionId: string,
  reason = 'Cancelled by user.'
): AiConversation[] {
  return conversations.map((c) => {
    if (c.id !== conversationId) return c;
    return {
      ...c,
      messages: c.messages.map((m) => {
        if (m.id !== messageId) return m;
        return {
          ...m,
          actionResults: (m.actionResults || []).map((r) =>
            r.id === actionId && r.status === 'awaiting_approval'
              ? { ...r, status: 'cancelled' as const, message: reason }
              : r
          ),
        };
      }),
    };
  });
}

/**
 * Pure state-transition helper for applying an executed action result ONLY when the
 * originating conversation, message, and action result still exist and remain in
 * `awaiting_approval` status (never reviving cancelled or already-applied records).
 */
export function applyExecutedApprovalResultIfStillPending(
  conversations: readonly AiConversation[],
  params: {
    conversationId: string;
    messageId: string;
    actionId: string;
    nextResult: AiActionResultRecord;
    chartUpdated: boolean;
  }
): AiConversation[] {
  return conversations.map((c) => {
    if (c.id !== params.conversationId) return c;
    return {
      ...c,
      messages: c.messages.map((m) => {
        if (m.id !== params.messageId) return m;
        const target = (m.actionResults || []).find((r) => r.id === params.actionId);
        if (target?.status !== 'awaiting_approval') {
          return m;
        }
        return {
          ...m,
          actionResults: (m.actionResults || []).map((r) =>
            r.id === params.actionId ? params.nextResult : r
          ),
          chartUpdated: m.chartUpdated || params.chartUpdated,
        };
      }),
    };
  });
}
