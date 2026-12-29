/**
 * MEVO CHARTS AI — Unforgeable Phase 2 Execution Capability Token (Batch 4.1.3.2)
 *
 * Non-serializable, WeakMap-backed single-use capability minted exclusively by
 * `verifyExecutionGrantWithServer` immediately after `POST /api/ai/clarification/verify-execution`
 * independently verifies and consumes a Phase 2 execution grant.
 *
 * Client-side metadata (`serverProvenanceVerified: true`, `serverGrantId`, `executionGrantToken`)
 * is NEVER sufficient on its own to authorize execution of a resolved clarification action.
 *
 * Note on browser trust boundary: this protects the application's normal execution workflow
 * without claiming immunity against arbitrary user modifications to client-side JavaScript.
 */

import { canonicalizeActionScope } from './skills/permissions';
import type { AiActionAuthorizationContext, ChartConfig } from '../../types/mevo';

export interface VerifiedExecutionCapability {
  readonly __mevoVerifiedExecutionCapability: unique symbol;
}

export interface VerifiedExecutionBinding {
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

export function mintVerifiedExecutionCapability(
  binding: VerifiedExecutionBinding
): VerifiedExecutionCapability {
  const cap = Object.freeze({}) as VerifiedExecutionCapability;
  mintedExecutionCapabilities.set(cap, {
    ...binding,
    used: false,
  });
  return cap;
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
    if (
      activeChart.symbol !== entry.chartSymbol ||
      activeChart.tf !== entry.chartTimeframe
    ) {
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
      (authContext.conversationId && authContext.conversationId !== entry.conversationId) ||
      (authContext.pendingClarificationId &&
        authContext.pendingClarificationId !== entry.pendingClarificationId) ||
      (authContext.originatingRequestId &&
        authContext.originatingRequestId !== entry.originatingRequestId) ||
      (authContext.originatingMessageId &&
        authContext.originatingMessageId !== entry.originatingMessageId) ||
      (authContext.serverGrantId && authContext.serverGrantId !== entry.parentGrantId) ||
      (authContext.serverExecutionGrantId &&
        authContext.serverExecutionGrantId !== entry.executionGrantId) ||
      (authContext.serverActionDigest && authContext.serverActionDigest !== entry.actionDigest)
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
