/**
 * MEVO CHARTS AI — Client Helper for Two-Stage Server-Side Grant Verification (Batch 4.1.3.2)
 *
 *   - Phase 1 (`verifyClarificationGrantWithServer`): exchanges `pending.serverGrantToken`
 *     with `POST /api/ai/clarification/verify` (zero LLM calls) and receives a short-lived
 *     Phase 2 `executionGrantToken` bound to the exact action, target, and parameters.
 *   - Phase 2 (`verifyExecutionGrantWithServer`): immediately before applying the local
 *     chart mutation, submits `executionGrantToken` to `POST /api/ai/clarification/verify-execution`
 *     (zero LLM calls). Only after HTTP 200 with exact matching identity/digest fields does it
 *     mint an unforgeable, single-use WeakMap-backed `VerifiedExecutionCapability`.
 *
 * Fails closed on any missing token, mismatch, replay, expiry, weak/unconfigured secret,
 * incomplete response, or network error.
 */

import {
  mintVerifiedExecutionCapability,
  type VerifiedExecutionCapability,
} from './clarificationCapability';
import { canonicalizeActionScope } from './skills/permissions';
import type {
  AiActionAuthorizationContext,
  ChartConfig,
  PendingClarification,
  PendingClarificationCandidate,
} from '../../types/mevo';

export type ServerClarificationVerifyOutcome =
  | {
      ok: true;
      grantId: string;
      executionGrantId: string;
      canonicalOperation: string;
      actionDigest: string;
      canonicalActionKey: string;
      executionGrantToken: string;
      replayScope: 'single-instance-memory' | 'shared-external';
      authorizationContext: AiActionAuthorizationContext;
    }
  | {
      ok: false;
      errorKind: string;
      reason: string;
    };

export async function verifyClarificationGrantWithServer(params: {
  pendingClarification: PendingClarification | null | undefined;
  action: Record<string, unknown>;
  selectedCandidate?: PendingClarificationCandidate | null;
  activeConversationId: string;
  activeChart: Pick<ChartConfig, 'symbol' | 'tf' | 'indicators' | 'drawings'>;
  fetchFn?: typeof fetch;
}): Promise<ServerClarificationVerifyOutcome> {
  const { pendingClarification: pending, action, selectedCandidate, activeConversationId, activeChart } =
    params;

  if (!pending) {
    return {
      ok: false,
      errorKind: 'context_mismatch',
      reason: 'Pending clarification context is missing.',
    };
  }

  if (!pending.serverGrantToken) {
    return {
      ok: false,
      errorKind:
        pending.grantStatus === 'unconfigured_secret'
          ? 'signing_secret_missing'
          : 'missing_grant',
      reason:
        pending.grantStatus === 'unconfigured_secret'
          ? 'Server clarification signing is not configured (MEVO_CLARIFICATION_SIGNING_SECRET, 32+ bytes). Failing closed — please state the complete instruction directly.'
          : 'Pending clarification is missing a server-signed authorization grant. Please state your request again.',
    };
  }

  if (!pending.originatingRequestId || !pending.originatingMessageId) {
    return {
      ok: false,
      errorKind: 'context_mismatch',
      reason: 'Pending clarification is missing originating request/message identity.',
    };
  }

  const fetchImpl = params.fetchFn ?? fetch;
  try {
    const res = await fetchImpl('/api/ai/clarification/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clarificationGrantToken: pending.serverGrantToken,
        conversationId: activeConversationId,
        pendingClarificationId: pending.id,
        originatingRequestId: pending.originatingRequestId,
        originatingMessageId: pending.originatingMessageId,
        activeChart: {
          symbol: activeChart.symbol,
          timeframe: activeChart.tf,
          indicators: activeChart.indicators.map((i) => ({ uid: i.uid, id: i.id })),
          drawings: activeChart.drawings.map((d) => ({ id: d.id, tool: d.tool })),
        },
        selectedCandidate: selectedCandidate ?? null,
        action,
      }),
    });

    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      errorKind?: string;
      error?: string;
      grantId?: string;
      executionGrantId?: string;
      canonicalOperation?: string;
      actionDigest?: string;
      canonicalActionKey?: string;
      executionGrantToken?: string;
      replayScope?: 'single-instance-memory' | 'shared-external';
      authorizationContext?: AiActionAuthorizationContext;
    } | null;

    if (!res.ok || !data || data.ok !== true) {
      return {
        ok: false,
        errorKind: data?.errorKind || 'verification_failed',
        reason:
          data?.error ||
          `Server rejected clarification grant (HTTP ${res.status}). No chart changes were made.`,
      };
    }

    if (
      !data.grantId ||
      !data.executionGrantId ||
      !data.canonicalOperation ||
      !data.actionDigest ||
      !data.canonicalActionKey ||
      !data.executionGrantToken ||
      !data.authorizationContext ||
      data.authorizationContext.serverProvenanceVerified !== true
    ) {
      return {
        ok: false,
        errorKind: 'invalid_response',
        reason:
          'Server returned an incomplete clarification verification response. Failing closed.',
      };
    }

    return {
      ok: true,
      grantId: data.grantId,
      executionGrantId: data.executionGrantId,
      canonicalOperation: data.canonicalOperation,
      actionDigest: data.actionDigest,
      canonicalActionKey: data.canonicalActionKey,
      executionGrantToken: data.executionGrantToken,
      replayScope: data.replayScope ?? 'single-instance-memory',
      authorizationContext: {
        ...data.authorizationContext,
        serverExecutionGrantId: data.executionGrantId,
      },
    };
  } catch (err) {
    return {
      ok: false,
      errorKind: 'network_error',
      reason:
        err instanceof Error
          ? `Could not verify clarification grant with server (${err.message}). No chart changes were made.`
          : 'Could not verify clarification grant with server. No chart changes were made.',
    };
  }
}

export type ServerExecutionVerifyOutcome =
  | {
      ok: true;
      executionGrantId: string;
      parentGrantId: string;
      canonicalOperation: string;
      actionDigest: string;
      canonicalActionKey: string;
      verifiedAtMs: number;
      replayScope: 'single-instance-memory' | 'shared-external';
      executionCapability: VerifiedExecutionCapability;
    }
  | {
      ok: false;
      errorKind: string;
      reason: string;
    };

/**
 * Phase 2 final server-side verification & single-use consumption immediately before
 * executing the corresponding local chart mutation.
 */
export async function verifyExecutionGrantWithServer(params: {
  authorizationContext: AiActionAuthorizationContext | null | undefined;
  action: Record<string, unknown>;
  activeConversationId: string;
  activeChart: Pick<ChartConfig, 'symbol' | 'tf' | 'indicators' | 'drawings'>;
  fetchFn?: typeof fetch;
}): Promise<ServerExecutionVerifyOutcome> {
  const { authorizationContext: ctx, action, activeConversationId, activeChart } = params;

  if (!ctx || !ctx.executionGrantToken) {
    return {
      ok: false,
      errorKind: 'missing_grant',
      reason: 'Missing Phase 2 execution grant token. Please submit a fresh request.',
    };
  }

  if (
    !ctx.pendingClarificationId ||
    !ctx.originatingRequestId ||
    !ctx.originatingMessageId
  ) {
    return {
      ok: false,
      errorKind: 'context_mismatch',
      reason: 'Execution grant context is missing required conversation/request/message identifiers.',
    };
  }

  const submittedScope = canonicalizeActionScope(action);
  if (!submittedScope.canonicalTool) {
    return {
      ok: false,
      errorKind: 'unsupported_tool',
      reason: 'Submitted action is not a recognized canonical MEVO tool.',
    };
  }

  const fetchImpl = params.fetchFn ?? fetch;
  try {
    const res = await fetchImpl('/api/ai/clarification/verify-execution', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        executionGrantToken: ctx.executionGrantToken,
        ...(ctx.serverGrantId ? { parentGrantId: ctx.serverGrantId } : {}),
        conversationId: activeConversationId,
        pendingClarificationId: ctx.pendingClarificationId,
        originatingRequestId: ctx.originatingRequestId,
        originatingMessageId: ctx.originatingMessageId,
        activeChart: {
          symbol: activeChart.symbol,
          timeframe: activeChart.tf,
          indicators: activeChart.indicators.map((i) => ({ uid: i.uid, id: i.id })),
          drawings: activeChart.drawings.map((d) => ({ id: d.id, tool: d.tool })),
        },
        action,
      }),
    });

    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      errorKind?: string;
      error?: string;
      executionGrantId?: string;
      parentGrantId?: string;
      canonicalOperation?: string;
      actionDigest?: string;
      canonicalActionKey?: string;
      verifiedAtMs?: number;
      replayScope?: 'single-instance-memory' | 'shared-external';
    } | null;

    if (!res.ok || !data || data.ok !== true) {
      return {
        ok: false,
        errorKind: data?.errorKind || 'execution_verification_failed',
        reason:
          data?.error ||
          `Server rejected execution grant (HTTP ${res.status}). No chart changes were made.`,
      };
    }

    if (
      !data.executionGrantId ||
      !data.parentGrantId ||
      !data.canonicalOperation ||
      !data.actionDigest ||
      !data.canonicalActionKey ||
      typeof data.verifiedAtMs !== 'number'
    ) {
      return {
        ok: false,
        errorKind: 'invalid_response',
        reason:
          'Server returned an incomplete execution grant verification response. Failing closed.',
      };
    }

    // Refuse verification-result substitution if server echo doesn't match the exact action
    if (
      data.canonicalOperation !== submittedScope.canonicalTool ||
      data.canonicalActionKey !== submittedScope.canonicalKey ||
      (ctx.serverGrantId && data.parentGrantId !== ctx.serverGrantId) ||
      (ctx.serverExecutionGrantId && data.executionGrantId !== ctx.serverExecutionGrantId) ||
      (ctx.serverActionDigest && data.actionDigest !== ctx.serverActionDigest)
    ) {
      return {
        ok: false,
        errorKind: 'action_mismatch',
        reason:
          'Server execution verification response did not match the submitted action scope. No chart changes were made.',
      };
    }

    const executionCapability = mintVerifiedExecutionCapability({
      executionGrantId: data.executionGrantId,
      parentGrantId: data.parentGrantId,
      canonicalOperation: data.canonicalOperation,
      canonicalActionKey: data.canonicalActionKey,
      actionDigest: data.actionDigest,
      conversationId: activeConversationId,
      pendingClarificationId: ctx.pendingClarificationId,
      originatingRequestId: ctx.originatingRequestId,
      originatingMessageId: ctx.originatingMessageId,
      chartSymbol: activeChart.symbol,
      chartTimeframe: activeChart.tf,
    });

    return {
      ok: true,
      executionGrantId: data.executionGrantId,
      parentGrantId: data.parentGrantId,
      canonicalOperation: data.canonicalOperation,
      actionDigest: data.actionDigest,
      canonicalActionKey: data.canonicalActionKey,
      verifiedAtMs: data.verifiedAtMs,
      replayScope: data.replayScope ?? 'single-instance-memory',
      executionCapability,
    };
  } catch (err) {
    return {
      ok: false,
      errorKind: 'network_error',
      reason:
        err instanceof Error
          ? `Could not verify execution grant with server (${err.message}). No chart changes were made.`
          : 'Could not verify execution grant with server. No chart changes were made.',
    };
  }
}
