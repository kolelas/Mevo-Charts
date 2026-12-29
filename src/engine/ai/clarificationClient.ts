/**
 * MEVO CHARTS AI — Client Helper for Two-Stage Server-Side Grant Verification (Batch 4.1.3.3)
 *
 *   - Phase 1 (`verifyClarificationGrantWithServer`): exchanges `pending.serverGrantToken`
 *     with `POST /api/ai/clarification/verify` (zero LLM calls) and receives a short-lived
 *     Phase 2 `executionGrantToken` bound to the exact action, target, and parameters.
 *   - Phase 2 (`verifyExecutionGrantWithServer`): re-exported from `./clarificationCapability`
 *     where the private WeakMap and mint helper are strictly encapsulated.
 *
 * Fails closed on any missing token, mismatch, replay, expiry, weak/unconfigured secret,
 * incomplete response, or network error.
 */

export {
  type ServerExecutionVerifyOutcome,
  verifyExecutionGrantWithServer,
} from './clarificationCapability';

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
  const {
    pendingClarification: pending,
    action,
    selectedCandidate,
    activeConversationId,
    activeChart,
  } = params;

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
