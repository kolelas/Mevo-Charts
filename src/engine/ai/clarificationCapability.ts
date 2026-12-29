/**
 * MEVO CHARTS AI — Encapsulated Phase 2 Execution Verification & Capability Module (Batch 4.1.3.3)
 *
 * The WeakMap and capability-minting helper are strictly private to this module and are NEVER
 * exported. Only `verifyExecutionGrantWithServer()` can mint a single-use
 * `VerifiedExecutionCapability`, and only after `POST /api/ai/clarification/verify-execution`
 * returns HTTP 200 with exact matching identity, operation, canonical action, and digest fields.
 *
 * Client-side metadata (`serverProvenanceVerified: true`, `serverGrantId`, `executionGrantToken`)
 * is NEVER sufficient on its own to authorize execution of a resolved clarification action.
 *
 * Note on browser trust boundary: no client-side mechanism can make an entirely user-controlled
 * browser's local chart state tamper-proof. This protects the normal application workflow against
 * accidental bypass, forgery, or capability reuse without claiming immunity to arbitrary client JS edits.
 */

import { canonicalizeActionScope } from './skills/permissions';
import type { AiActionAuthorizationContext, ChartConfig } from '../../types/mevo';

export interface VerifiedExecutionCapability {
  readonly __mevoVerifiedExecutionCapability: unique symbol;
}

interface VerifiedExecutionBinding {
  executionGrantId: string;
  parentGrantId: string;
  canonicalOperation: string;
  canonicalActionKey: string;
  actionDigest: string;
  conversationId: string;
  pendingClarificationId: string;
  originatingRequestId: string;
  originatingMessageId: string;
  chartSymbol: string;
  chartTimeframe: string;
}

interface MintedExecutionEntry extends VerifiedExecutionBinding {
  used: boolean;
}

const mintedExecutionCapabilities = new WeakMap<object, MintedExecutionEntry>();

function mintCapabilityInternal(binding: VerifiedExecutionBinding): VerifiedExecutionCapability {
  const cap = Object.freeze({}) as VerifiedExecutionCapability;
  mintedExecutionCapabilities.set(cap, {
    executionGrantId: binding.executionGrantId,
    parentGrantId: binding.parentGrantId,
    canonicalOperation: binding.canonicalOperation,
    canonicalActionKey: binding.canonicalActionKey,
    actionDigest: binding.actionDigest,
    conversationId: binding.conversationId,
    pendingClarificationId: binding.pendingClarificationId,
    originatingRequestId: binding.originatingRequestId,
    originatingMessageId: binding.originatingMessageId,
    chartSymbol: binding.chartSymbol,
    chartTimeframe: binding.chartTimeframe,
    used: false,
  });
  return cap;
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
  signal?: AbortSignal;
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
      reason:
        'Execution grant context is missing required conversation/request/message identifiers.',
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

  if (params.signal?.aborted) {
    return {
      ok: false,
      errorKind: 'aborted',
      reason: 'Execution grant verification was cancelled or aborted. No chart changes were made.',
    };
  }

  try {
    const res = await fetch('/api/ai/clarification/verify-execution', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: params.signal,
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

    if (params.signal?.aborted) {
      return {
        ok: false,
        errorKind: 'aborted',
        reason: 'Execution grant verification was cancelled or aborted. No chart changes were made.',
      };
    }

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

    const executionCapability = mintCapabilityInternal({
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
    const isAborted =
      Boolean(params.signal?.aborted) ||
      (err instanceof Error && err.name === 'AbortError') ||
      (typeof DOMException !== 'undefined' &&
        err instanceof DOMException &&
        err.name === 'AbortError');
    if (isAborted) {
      return {
        ok: false,
        errorKind: 'aborted',
        reason: 'Execution grant verification was cancelled or aborted. No chart changes were made.',
      };
    }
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

export type ExecutionCapabilityCheckResult =
  | { ok: true; executionGrantId: string; parentGrantId: string }
  | { ok: false; errorKind: string; reason: string };

export function consumeVerifiedExecutionCapability(params: {
  capability: unknown;
  actionOrRaw: unknown;
  authContext: AiActionAuthorizationContext | null | undefined;
  activeChart?: Pick<ChartConfig, 'symbol' | 'tf'> | null;
}): ExecutionCapabilityCheckResult {
  const { capability, actionOrRaw, authContext, activeChart } = params;

  if (!capability || typeof capability !== 'object') {
    return {
      ok: false,
      errorKind: 'missing_execution_verification',
      reason:
        'Final Phase 2 server execution grant verification is required before applying this clarified action. No chart changes were made.',
    };
  }

  const entry = mintedExecutionCapabilities.get(capability);
  if (!entry) {
    return {
      ok: false,
      errorKind: 'invalid_execution_capability',
      reason:
        'Execution verification capability is invalid or forged. No chart changes were made.',
    };
  }

  if (entry.used) {
    return {
      ok: false,
      errorKind: 'execution_capability_replayed',
      reason:
        'Execution verification capability has already been consumed. Please submit a fresh request.',
    };
  }

  const scope = canonicalizeActionScope(actionOrRaw);
  if (
    !scope.canonicalTool ||
    scope.canonicalTool !== entry.canonicalOperation ||
    scope.canonicalKey !== entry.canonicalActionKey
  ) {
    return {
      ok: false,
      errorKind: 'action_mismatch',
      reason:
        'Action operation, target, or parameters do not match the server-verified Phase 2 execution grant. No chart changes were made.',
    };
  }

  if (activeChart) {
    if (activeChart.symbol !== entry.chartSymbol || activeChart.tf !== entry.chartTimeframe) {
      return {
        ok: false,
        errorKind: 'context_mismatch',
        reason:
          'Active chart symbol or timeframe changed after Phase 2 execution grant verification. No chart changes were made.',
      };
    }
  }

  if (authContext) {
    if (
      authContext.conversationId !== entry.conversationId ||
      authContext.pendingClarificationId !== entry.pendingClarificationId ||
      authContext.originatingRequestId !== entry.originatingRequestId ||
      authContext.originatingMessageId !== entry.originatingMessageId ||
      authContext.serverGrantId !== entry.parentGrantId ||
      authContext.serverExecutionGrantId !== entry.executionGrantId ||
      authContext.serverActionDigest !== entry.actionDigest
    ) {
      return {
        ok: false,
        errorKind: 'context_mismatch',
        reason:
          'Authorization context does not match the server-verified Phase 2 execution grant. No chart changes were made.',
      };
    }
  }

  entry.used = true;
  return {
    ok: true,
    executionGrantId: entry.executionGrantId,
    parentGrantId: entry.parentGrantId,
  };
}
