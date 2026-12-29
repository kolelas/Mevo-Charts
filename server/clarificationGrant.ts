/**
 * MEVO CHARTS — Server-Side Verifiable Clarification Grant Authority (Batch 4.1.3.1)
 *
 * Server-only module using Node's `node:crypto` to issue and verify HMAC-SHA256 signed
 * clarification grants bound to:
 *   - conversationId, originatingRequestId, originatingMessageId, pendingClarificationId
 *   - canonical operation & original validated skill-plan permissions
 *   - allowed candidate list & server-locked pendingParameters (when provided)
 *   - active chart symbol & timeframe
 *   - issuedAtMs / expiresAtMs
 *   - unique single-use grantId (replay-protected via ClarificationReplayStore)
 *
 * SECURITY INVARIANTS:
 *   - Never hardcodes or invents a fallback signing secret.
 *   - Never exposes the secret to Vite/browser bundles, logs, or API responses.
 *   - Fails closed whenever `MEVO_CLARIFICATION_SIGNING_SECRET` is unset/empty.
 *   - Default `InMemoryClarificationReplayStore` protects a single Node process only
 *     (`scope: 'single-instance-memory'`). Multi-instance deployments MUST inject a
 *     shared external store (e.g., Redis atomic SET NX PX) for cluster-wide replay checks.
 */

import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import {
  CANONICAL_MEVO_TOOL_NAMES,
  CLARIFICATION_TTL_MS,
  canonicalizeActionScope,
  hasExplicitModificationParameters,
  mapChatActionToCanonicalTool,
} from '../src/engine/ai/skills/permissions.ts';
import type {
  AiActionAuthorizationContext,
  PendingClarificationCandidate,
} from '../src/types/mevo.ts';

export const CLARIFICATION_SECRET_ENV_VAR = 'MEVO_CLARIFICATION_SIGNING_SECRET';
export const MIN_RECOMMENDED_SECRET_LENGTH = 16;
export const CLARIFICATION_EXECUTION_GRANT_TTL_MS = 60 * 1000;
export const MAX_ISSUED_AT_CLOCK_SKEW_MS = 60 * 1000;

export const CLARIFICATION_REPLAY_DEPLOYMENT_LIMITATION =
  'In-memory clarification replay tracking applies per server process only; multi-instance production deployments require a shared external atomic store (e.g., Redis SET NX PX).';

export interface ClarificationReplayStore {
  readonly scope: 'single-instance-memory' | 'shared-external';
  readonly description?: string;
  /**
   * Atomically marks `grantId` as consumed until `expiresAtMs`.
   * Returns `true` if newly consumed, `false` if already consumed (replay).
   */
  consumeOnce(
    grantId: string,
    expiresAtMs: number,
    nowMs?: number
  ): boolean | Promise<boolean>;
  has?(grantId: string, nowMs?: number): boolean | Promise<boolean>;
}

export class InMemoryClarificationReplayStore implements ClarificationReplayStore {
  readonly scope = 'single-instance-memory' as const;
  readonly description = CLARIFICATION_REPLAY_DEPLOYMENT_LIMITATION;
  private consumed = new Map<string, number>();
  private maxEntries: number;

  constructor(maxEntries = 10_000) {
    this.maxEntries = maxEntries;
  }

  private prune(nowMs: number): void {
    for (const [id, exp] of this.consumed.entries()) {
      if (exp <= nowMs) this.consumed.delete(id);
    }
  }

  consumeOnce(grantId: string, expiresAtMs: number, nowMs = Date.now()): boolean {
    if (!grantId) return false;
    this.prune(nowMs);
    const existingExp = this.consumed.get(grantId);
    if (existingExp !== undefined && existingExp > nowMs) {
      return false;
    }
    this.consumed.set(grantId, Math.max(expiresAtMs, nowMs + CLARIFICATION_EXECUTION_GRANT_TTL_MS));
    if (this.consumed.size > this.maxEntries) {
      const oldest = this.consumed.keys().next().value;
      if (oldest) this.consumed.delete(oldest);
    }
    return true;
  }

  has(grantId: string, nowMs = Date.now()): boolean {
    this.prune(nowMs);
    const exp = this.consumed.get(grantId);
    return exp !== undefined && exp > nowMs;
  }
}

export interface BoundCandidateSnapshot {
  uid?: string;
  id?: string;
  drawingId?: number;
  name: string;
}

export interface ClarificationIntentPayload {
  v: 1;
  kind: 'clarification_intent';
  grantId: string;
  conversationId: string;
  originatingRequestId: string;
  originatingMessageId: string;
  pendingClarificationId: string;
  operation: string;
  planId: string;
  planValid: true;
  primarySkillId: string;
  activatedSkillIds: string[];
  isReadOnlyQuestion: false;
  isStrategyResearchTurn: false;
  originatingPermittedToolNames: string[];
  candidatesBound: boolean;
  allowedCandidates: BoundCandidateSnapshot[];
  pendingParametersHash: string | null;
  chartSymbol: string;
  chartTimeframe: string;
  issuedAtMs: number;
  expiresAtMs: number;
}

export interface ClarificationExecutionPayload {
  v: 1;
  kind: 'clarification_execution';
  grantId: string;
  conversationId: string;
  originatingRequestId: string;
  originatingMessageId: string;
  pendingClarificationId: string;
  canonicalOperation: string;
  actionDigest: string;
  canonicalActionKey: string;
  chartSymbol: string;
  chartTimeframe: string;
  issuedAtMs: number;
  expiresAtMs: number;
}

export function resolveClarificationSigningSecret(explicitSecret?: string | null): string | null {
  const candidate =
    explicitSecret !== undefined ? explicitSecret : process.env[CLARIFICATION_SECRET_ENV_VAR];
  if (typeof candidate !== 'string') return null;
  const trimmed = candidate.trim();
  if (!trimmed) return null;
  return trimmed;
}

function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

function canonicalizePendingParameters(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const clean: Record<string, unknown> = {};
  for (const key of ['period', 'color', 'width', 'visible'] as const) {
    const val = obj[key];
    if (val === undefined) continue;
    if (key === 'period' && typeof val === 'number' && Number.isFinite(val)) clean.period = val;
    else if (key === 'width' && typeof val === 'number' && Number.isFinite(val)) clean.width = val;
    else if (key === 'color' && typeof val === 'string' && val.trim()) {
      clean.color = val.trim().toLowerCase();
    } else if (key === 'visible' && typeof val === 'boolean') clean.visible = val;
  }
  const keys = Object.keys(clean).sort();
  if (!keys.length) return null;
  return keys.reduce<Record<string, unknown>>((acc, k) => {
    acc[k] = clean[k];
    return acc;
  }, {});
}

function signTokenPayload<T extends object>(payload: T, secret: string): string {
  const bodyB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = createHmac('sha256', secret).update(bodyB64, 'utf8').digest('base64url');
  return `${bodyB64}.${sigB64}`;
}

function verifyTokenPayload<T>(token: string, secret: string):
  | { ok: true; payload: T }
  | { ok: false; errorKind: 'invalid_token' | 'invalid_signature'; reason: string } {
  if (typeof token !== 'string' || !token.includes('.')) {
    return {
      ok: false,
      errorKind: 'invalid_token',
      reason: 'Clarification grant token is missing or malformed.',
    };
  }
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return {
      ok: false,
      errorKind: 'invalid_token',
      reason: 'Clarification grant token format is invalid.',
    };
  }
  const [bodyB64, sigB64] = parts;
  const expectedSigBuf = createHmac('sha256', secret).update(bodyB64, 'utf8').digest();
  let providedSigBuf: Buffer;
  try {
    providedSigBuf = Buffer.from(sigB64, 'base64url');
  } catch {
    return {
      ok: false,
      errorKind: 'invalid_signature',
      reason: 'Clarification grant signature encoding is invalid.',
    };
  }
  if (
    expectedSigBuf.length !== providedSigBuf.length ||
    !timingSafeEqual(expectedSigBuf, providedSigBuf)
  ) {
    return {
      ok: false,
      errorKind: 'invalid_signature',
      reason: 'Clarification grant signature verification failed.',
    };
  }

  try {
    const parsed = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8')) as T;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        ok: false,
        errorKind: 'invalid_token',
        reason: 'Clarification grant payload is invalid.',
      };
    }
    return { ok: true, payload: parsed };
  } catch {
    return {
      ok: false,
      errorKind: 'invalid_token',
      reason: 'Clarification grant payload could not be decoded.',
    };
  }
}

export type IssueClarificationGrantResult =
  | {
      ok: true;
      token: string;
      grantId: string;
      expiresAtMs: number;
      issuedAtMs: number;
      canonicalOperation: string;
    }
  | {
      ok: false;
      reason:
        | 'unconfigured_secret'
        | 'invalid_context'
        | 'readonly_blocked'
        | 'unsupported_operation'
        | 'skill_permission_denied';
      message: string;
    };

export function issueClarificationIntentGrant(params: {
  secret?: string | null;
  authContext: AiActionAuthorizationContext;
  pendingClarificationId: string;
  operation: unknown;
  candidates?: unknown;
  pendingParameters?: unknown;
  conversationId?: string;
  originatingRequestId?: string;
  originatingMessageId?: string;
  chartSymbol?: string;
  chartTimeframe?: string;
  nowMs?: number;
  ttlMs?: number;
}): IssueClarificationGrantResult {
  const secret = resolveClarificationSigningSecret(params.secret);
  if (!secret) {
    return {
      ok: false,
      reason: 'unconfigured_secret',
      message: `${CLARIFICATION_SECRET_ENV_VAR} is not configured on the server; clarification execution will fail closed.`,
    };
  }

  const ctx = params.authContext;
  if (!ctx || !ctx.planValid || ctx.planStatus === 'error') {
    return {
      ok: false,
      reason: 'invalid_context',
      message: 'Cannot issue clarification grant for an invalid skill execution plan.',
    };
  }
  if (ctx.isReadOnlyQuestion || ctx.isStrategyResearchTurn) {
    return {
      ok: false,
      reason: 'readonly_blocked',
      message: 'Cannot issue clarification mutation grant on a read-only or strategy-research turn.',
    };
  }

  const conversationId = (params.conversationId || ctx.conversationId || '').trim();
  const originatingRequestId = (params.originatingRequestId || ctx.originatingRequestId || '').trim();
  const originatingMessageId = (params.originatingMessageId || ctx.originatingMessageId || '').trim();
  const chartSymbol = (params.chartSymbol || ctx.originatingChartSymbol || '').trim();
  const chartTimeframe = (params.chartTimeframe || ctx.originatingChartTimeframe || '').trim();
  const pendingClarificationId = params.pendingClarificationId.trim();

  if (
    !conversationId ||
    !originatingRequestId ||
    !originatingMessageId ||
    !pendingClarificationId ||
    !chartSymbol ||
    !chartTimeframe
  ) {
    return {
      ok: false,
      reason: 'invalid_context',
      message: 'Clarification grant requires conversation, request, message, clarification, and chart identities.',
    };
  }

  const mappedOp = mapChatActionToCanonicalTool({ type: params.operation });
  if (!mappedOp.canonicalTool) {
    return {
      ok: false,
      reason: 'unsupported_operation',
      message: `Clarification operation "${String(params.operation || '')}" is not a canonical MEVO tool.`,
    };
  }

  const origPermitted = Array.isArray(ctx.originatingPermittedToolNames)
    ? ctx.originatingPermittedToolNames.filter((op) => CANONICAL_MEVO_TOOL_NAMES.has(op))
    : [];
  if (!origPermitted.includes(mappedOp.canonicalTool)) {
    return {
      ok: false,
      reason: 'skill_permission_denied',
      message: `Operation "${mappedOp.canonicalTool}" is not permitted by the originating validated skill plan.`,
    };
  }

  const allowedCandidates: BoundCandidateSnapshot[] = [];
  if (Array.isArray(params.candidates)) {
    for (const raw of params.candidates) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const c = raw as Record<string, unknown>;
      if (typeof c.name !== 'string' || !c.name.trim()) continue;
      allowedCandidates.push({
        ...(typeof c.uid === 'string' && c.uid.trim() ? { uid: c.uid.trim() } : {}),
        ...(typeof c.id === 'string' && c.id.trim() ? { id: c.id.trim() } : {}),
        ...(typeof c.drawingId === 'number' && Number.isFinite(c.drawingId)
          ? { drawingId: c.drawingId }
          : {}),
        name: c.name.trim(),
      });
    }
  }

  const canonicalPendingParams = canonicalizePendingParameters(params.pendingParameters);
  const pendingParametersHash = canonicalPendingParams
    ? sha256Hex(JSON.stringify(canonicalPendingParams))
    : null;

  const issuedAtMs = params.nowMs ?? Date.now();
  const expiresAtMs = issuedAtMs + (params.ttlMs ?? CLARIFICATION_TTL_MS);
  const grantId = randomUUID();

  const payload: ClarificationIntentPayload = {
    v: 1,
    kind: 'clarification_intent',
    grantId,
    conversationId,
    originatingRequestId,
    originatingMessageId,
    pendingClarificationId,
    operation: mappedOp.canonicalTool,
    planId: ctx.planId,
    planValid: true,
    primarySkillId: ctx.primarySkillId,
    activatedSkillIds: [...ctx.activatedSkillIds],
    isReadOnlyQuestion: false,
    isStrategyResearchTurn: false,
    originatingPermittedToolNames: Array.from(new Set(origPermitted)),
    candidatesBound: allowedCandidates.length > 0,
    allowedCandidates,
    pendingParametersHash,
    chartSymbol,
    chartTimeframe,
    issuedAtMs,
    expiresAtMs,
  };

  return {
    ok: true,
    token: signTokenPayload(payload, secret),
    grantId,
    issuedAtMs,
    expiresAtMs,
    canonicalOperation: mappedOp.canonicalTool,
  };
}

export interface ClarificationVerifyRequestInput {
  clarificationGrantToken: string;
  conversationId: string;
  pendingClarificationId: string;
  originatingRequestId: string;
  originatingMessageId: string;
  activeChart: {
    symbol: string;
    timeframe: string;
    indicators: Array<{ uid: string; id: string }>;
    drawings: Array<{ id: number; tool?: string }>;
  };
  selectedCandidate?: PendingClarificationCandidate | null;
  action: Record<string, unknown>;
}

export type ClarificationVerifyErrorKind =
  | 'signing_secret_missing'
  | 'missing_grant'
  | 'invalid_token'
  | 'invalid_signature'
  | 'invalid_skill_plan'
  | 'readonly_blocked'
  | 'context_mismatch'
  | 'expired_clarification'
  | 'grant_replayed'
  | 'invalid_candidate'
  | 'operation_mismatch'
  | 'parameter_mismatch'
  | 'invalid_parameters'
  | 'unsupported_tool'
  | 'skill_permission_denied';

export type ClarificationVerifyResult =
  | {
      ok: true;
      grantId: string;
      canonicalOperation: string;
      actionDigest: string;
      canonicalActionKey: string;
      executionGrantToken: string;
      replayScope: 'single-instance-memory' | 'shared-external';
      authorizationContext: AiActionAuthorizationContext;
    }
  | {
      ok: false;
      status: number;
      errorKind: ClarificationVerifyErrorKind;
      reason: string;
    };

function candidateMatchesBound(
  bound: BoundCandidateSnapshot,
  candidate?: PendingClarificationCandidate | null,
  actionScope?: ReturnType<typeof canonicalizeActionScope>
): boolean {
  if (bound.uid) {
    if (candidate?.uid && candidate.uid !== bound.uid) return false;
    if (actionScope?.targetUid && actionScope.targetUid !== bound.uid) return false;
    return Boolean(candidate?.uid === bound.uid || actionScope?.targetUid === bound.uid);
  }
  if (bound.drawingId !== undefined) {
    if (candidate?.drawingId !== undefined && candidate.drawingId !== bound.drawingId) return false;
    if (actionScope?.drawingId !== undefined && actionScope.drawingId !== bound.drawingId) return false;
    return Boolean(candidate?.drawingId === bound.drawingId || actionScope?.drawingId === bound.drawingId);
  }
  if (bound.id) {
    if (candidate?.id && candidate.id.toLowerCase() === bound.id.toLowerCase()) {
      return !bound.name || candidate.name === bound.name;
    }
    if (
      actionScope?.indicatorId &&
      actionScope.indicatorId.toLowerCase() === bound.id.toLowerCase()
    ) {
      return true;
    }
  }
  return Boolean(candidate?.name && candidate.name === bound.name);
}

export async function verifyAndExchangeClarificationGrant(params: {
  secret?: string | null;
  replayStore: ClarificationReplayStore;
  input: ClarificationVerifyRequestInput;
  nowMs?: number;
}): Promise<ClarificationVerifyResult> {
  const { input, replayStore, nowMs = Date.now() } = params;
  const secret = resolveClarificationSigningSecret(params.secret);
  if (!secret) {
    return {
      ok: false,
      status: 503,
      errorKind: 'signing_secret_missing',
      reason: `Server clarification authorization is unavailable (${CLARIFICATION_SECRET_ENV_VAR} is not configured). Failing closed.`,
    };
  }

  if (!input.clarificationGrantToken || typeof input.clarificationGrantToken !== 'string') {
    return {
      ok: false,
      status: 403,
      errorKind: 'missing_grant',
      reason: 'Missing server-signed clarification grant token. Please restate your request.',
    };
  }

  const verified = verifyTokenPayload<ClarificationIntentPayload>(
    input.clarificationGrantToken,
    secret
  );
  if (!verified.ok) {
    return {
      ok: false,
      status: 403,
      errorKind: verified.errorKind,
      reason: verified.reason,
    };
  }

  const payload = verified.payload;
  if (payload.v !== 1 || payload.kind !== 'clarification_intent' || !payload.grantId) {
    return {
      ok: false,
      status: 403,
      errorKind: 'invalid_token',
      reason: 'Clarification grant token type or version is invalid.',
    };
  }

  if (payload.planValid !== true) {
    return {
      ok: false,
      status: 403,
      errorKind: 'invalid_skill_plan',
      reason: 'Clarification grant references an invalid originating skill plan.',
    };
  }

  if (payload.isReadOnlyQuestion || payload.isStrategyResearchTurn) {
    return {
      ok: false,
      status: 403,
      errorKind: 'readonly_blocked',
      reason: 'Cannot execute a chart mutation from a read-only or strategy-research clarification.',
    };
  }

  // Timestamp & expiry checks
  if (
    typeof payload.issuedAtMs !== 'number' ||
    typeof payload.expiresAtMs !== 'number' ||
    !Number.isFinite(payload.issuedAtMs) ||
    !Number.isFinite(payload.expiresAtMs) ||
    payload.issuedAtMs > nowMs + MAX_ISSUED_AT_CLOCK_SKEW_MS ||
    payload.expiresAtMs < payload.issuedAtMs
  ) {
    return {
      ok: false,
      status: 403,
      errorKind: 'invalid_token',
      reason: 'Clarification grant timestamps are invalid.',
    };
  }
  if (nowMs > payload.expiresAtMs) {
    return {
      ok: false,
      status: 403,
      errorKind: 'expired_clarification',
      reason: 'The server-signed clarification grant has expired. Please state your request again.',
    };
  }

  // Exact identity & chart bindings
  if (
    payload.conversationId !== input.conversationId ||
    payload.pendingClarificationId !== input.pendingClarificationId ||
    payload.originatingRequestId !== input.originatingRequestId ||
    payload.originatingMessageId !== input.originatingMessageId
  ) {
    return {
      ok: false,
      status: 403,
      errorKind: 'context_mismatch',
      reason: 'Clarification grant identity does not match the active conversation, request, or message.',
    };
  }

  if (
    payload.chartSymbol !== input.activeChart.symbol ||
    payload.chartTimeframe !== input.activeChart.timeframe
  ) {
    return {
      ok: false,
      status: 403,
      errorKind: 'context_mismatch',
      reason: `Active chart (${input.activeChart.symbol} ${input.activeChart.timeframe}) does not match the signed clarification context (${payload.chartSymbol} ${payload.chartTimeframe}).`,
    };
  }

  // Canonical operation match & originating skill plan permission check
  const actionMapping = mapChatActionToCanonicalTool(input.action);
  if (!actionMapping.canonicalTool) {
    return {
      ok: false,
      status: 403,
      errorKind: 'unsupported_tool',
      reason: 'Clarified action is not a recognized canonical MEVO tool.',
    };
  }
  const canonicalOp = actionMapping.canonicalTool;
  if (canonicalOp !== payload.operation) {
    return {
      ok: false,
      status: 403,
      errorKind: 'operation_mismatch',
      reason: `Action operation "${canonicalOp}" does not match signed clarification operation "${payload.operation}".`,
    };
  }
  if (
    !Array.isArray(payload.originatingPermittedToolNames) ||
    !payload.originatingPermittedToolNames.includes(canonicalOp)
  ) {
    return {
      ok: false,
      status: 403,
      errorKind: 'skill_permission_denied',
      reason: `Operation "${canonicalOp}" was not permitted by the original signed skill plan.`,
    };
  }

  // Reject empty modify_indicator actions
  if (canonicalOp === 'modify_indicator' && !hasExplicitModificationParameters(input.action)) {
    return {
      ok: false,
      status: 400,
      errorKind: 'invalid_parameters',
      reason:
        'modify_indicator clarification requires at least one explicit modification parameter (period, color, width, or visible).',
    };
  }

  // If the server locked pendingParameters when issuing the grant, parameters MUST match exactly
  if (payload.pendingParametersHash) {
    const actionPendingParams = canonicalizePendingParameters(input.action);
    const actualHash = actionPendingParams
      ? sha256Hex(JSON.stringify(actionPendingParams))
      : null;
    if (!actualHash || actualHash !== payload.pendingParametersHash) {
      return {
        ok: false,
        status: 403,
        errorKind: 'parameter_mismatch',
        reason: 'Action parameters do not match the server-signed clarification parameters.',
      };
    }
  }

  const actionScope = canonicalizeActionScope(input.action);

  // Candidate binding check when the server bound explicit candidates
  if (payload.candidatesBound) {
    const matched = payload.allowedCandidates.some((bound) =>
      candidateMatchesBound(bound, input.selectedCandidate, actionScope)
    );
    if (!matched) {
      return {
        ok: false,
        status: 403,
        errorKind: 'invalid_candidate',
        reason: 'Selected target does not match any candidate authorized by the server-signed clarification grant.',
      };
    }
  }

  // Live target verification against the submitted active chart snapshot
  if (
    canonicalOp === 'modify_indicator' ||
    canonicalOp === 'toggle_indicator' ||
    (canonicalOp === 'remove_indicator' && actionScope.indicatorId !== 'all')
  ) {
    if (actionScope.targetUid) {
      const exists = input.activeChart.indicators.some((i) => i.uid === actionScope.targetUid);
      if (!exists) {
        return {
          ok: false,
          status: 409,
          errorKind: 'invalid_candidate',
          reason: `Target indicator "${actionScope.targetUid}" is no longer present on the active chart.`,
        };
      }
    } else if (input.selectedCandidate?.uid) {
      const exists = input.activeChart.indicators.some(
        (i) => i.uid === input.selectedCandidate?.uid
      );
      if (!exists) {
        return {
          ok: false,
          status: 409,
          errorKind: 'invalid_candidate',
          reason: `Selected indicator "${input.selectedCandidate.name}" is no longer present on the active chart.`,
        };
      }
    }
  } else if (canonicalOp === 'remove_drawing') {
    const targetDrawingId = actionScope.drawingId ?? input.selectedCandidate?.drawingId;
    if (targetDrawingId !== undefined) {
      const exists = input.activeChart.drawings.some((d) => d.id === targetDrawingId);
      if (!exists) {
        return {
          ok: false,
          status: 409,
          errorKind: 'invalid_candidate',
          reason: `Target drawing #${targetDrawingId} is no longer present on the active chart.`,
        };
      }
    }
  }

  // Single-use replay check (after all stateless checks pass so bad requests don't burn a valid grant)
  const consumed = await replayStore.consumeOnce(payload.grantId, payload.expiresAtMs, nowMs);
  if (!consumed) {
    return {
      ok: false,
      status: 409,
      errorKind: 'grant_replayed',
      reason: 'This clarification grant has already been used. Please submit a new request.',
    };
  }

  const actionDigest = sha256Hex(actionScope.canonicalKey);
  const execPayload: ClarificationExecutionPayload = {
    v: 1,
    kind: 'clarification_execution',
    grantId: payload.grantId,
    conversationId: payload.conversationId,
    originatingRequestId: payload.originatingRequestId,
    originatingMessageId: payload.originatingMessageId,
    pendingClarificationId: payload.pendingClarificationId,
    canonicalOperation: canonicalOp,
    actionDigest,
    canonicalActionKey: actionScope.canonicalKey,
    chartSymbol: payload.chartSymbol,
    chartTimeframe: payload.chartTimeframe,
    issuedAtMs: nowMs,
    expiresAtMs: nowMs + CLARIFICATION_EXECUTION_GRANT_TTL_MS,
  };
  const executionGrantToken = signTokenPayload(execPayload, secret);

  const authorizationContext: AiActionAuthorizationContext = {
    planId: payload.planId,
    planStatus: 'complete',
    planValid: true,
    primarySkillId: payload.primarySkillId,
    activatedSkillIds: [...payload.activatedSkillIds],
    toolMode: 'native_tools',
    permittedExecutionToolNames: [canonicalOp],
    suppressedToolNames: [],
    isReadOnlyQuestion: false,
    isClarificationTurn: false,
    isStrategyResearchTurn: false,
    requiresClarification: false,
    conversationId: payload.conversationId,
    pendingClarificationId: payload.pendingClarificationId,
    resolvedFromPendingClarificationId: payload.pendingClarificationId,
    originatingRequestId: payload.originatingRequestId,
    originatingMessageId: payload.originatingMessageId,
    originatingChartSymbol: payload.chartSymbol,
    originatingChartTimeframe: payload.chartTimeframe,
    originatingPermittedToolNames: [...payload.originatingPermittedToolNames],
    resolvedOperation: canonicalOp,
    resolvedAtMs: nowMs,
    isResolvedClarification: true,
    serverProvenanceVerified: true,
    serverGrantId: payload.grantId,
    serverActionDigest: actionDigest,
    boundActionCanonical: actionScope.canonicalKey,
    ...(actionScope.targetUid !== undefined ? { boundTargetUid: actionScope.targetUid } : {}),
    ...(actionScope.drawingId !== undefined ? { boundDrawingId: actionScope.drawingId } : {}),
    ...(actionScope.indicatorId !== undefined ? { boundIndicatorId: actionScope.indicatorId } : {}),
    executionGrantToken,
    replayScope: replayStore.scope,
  };

  return {
    ok: true,
    grantId: payload.grantId,
    canonicalOperation: canonicalOp,
    actionDigest,
    canonicalActionKey: actionScope.canonicalKey,
    executionGrantToken,
    replayScope: replayStore.scope,
    authorizationContext,
  };
}

function parseVerifyRequestBody(body: unknown):
  | { ok: true; value: ClarificationVerifyRequestInput }
  | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const obj = body as Record<string, unknown>;
  const reqStr = (key: string): string | null => {
    const v = obj[key];
    return typeof v === 'string' && v.trim() && v.length <= 4096 ? v.trim() : null;
  };
  const clarificationGrantToken = reqStr('clarificationGrantToken');
  const conversationId = reqStr('conversationId');
  const pendingClarificationId = reqStr('pendingClarificationId');
  const originatingRequestId = reqStr('originatingRequestId');
  const originatingMessageId = reqStr('originatingMessageId');
  if (
    !clarificationGrantToken ||
    !conversationId ||
    !pendingClarificationId ||
    !originatingRequestId ||
    !originatingMessageId
  ) {
    return {
      ok: false,
      error:
        'clarificationGrantToken, conversationId, pendingClarificationId, originatingRequestId, and originatingMessageId are required strings.',
    };
  }
  if (!obj.action || typeof obj.action !== 'object' || Array.isArray(obj.action)) {
    return { ok: false, error: 'action must be a JSON object.' };
  }
  if (!obj.activeChart || typeof obj.activeChart !== 'object' || Array.isArray(obj.activeChart)) {
    return { ok: false, error: 'activeChart must be a JSON object.' };
  }
  const chartObj = obj.activeChart as Record<string, unknown>;
  const symbol = typeof chartObj.symbol === 'string' ? chartObj.symbol.trim() : '';
  const timeframe = typeof chartObj.timeframe === 'string' ? chartObj.timeframe.trim() : '';
  if (!symbol || !timeframe) {
    return { ok: false, error: 'activeChart.symbol and activeChart.timeframe are required.' };
  }
  const indicators = Array.isArray(chartObj.indicators)
    ? chartObj.indicators
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
        .map((x) => ({
          uid: typeof x.uid === 'string' ? x.uid.trim() : '',
          id: typeof x.id === 'string' ? x.id.trim() : '',
        }))
        .filter((x) => x.uid || x.id)
    : [];
  const drawings = Array.isArray(chartObj.drawings)
    ? chartObj.drawings
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
        .map((x) => ({
          id: typeof x.id === 'number' && Number.isFinite(x.id) ? x.id : NaN,
          ...(typeof x.tool === 'string' ? { tool: x.tool.trim() } : {}),
        }))
        .filter((x) => Number.isFinite(x.id))
    : [];

  let selectedCandidate: PendingClarificationCandidate | null = null;
  if (obj.selectedCandidate && typeof obj.selectedCandidate === 'object' && !Array.isArray(obj.selectedCandidate)) {
    const c = obj.selectedCandidate as Record<string, unknown>;
    if (typeof c.name === 'string' && c.name.trim()) {
      selectedCandidate = {
        name: c.name.trim(),
        ...(typeof c.uid === 'string' ? { uid: c.uid.trim() } : {}),
        ...(typeof c.id === 'string' ? { id: c.id.trim() } : {}),
        ...(typeof c.drawingId === 'number' && Number.isFinite(c.drawingId)
          ? { drawingId: c.drawingId }
          : {}),
      };
    }
  }

  return {
    ok: true,
    value: {
      clarificationGrantToken,
      conversationId,
      pendingClarificationId,
      originatingRequestId,
      originatingMessageId,
      activeChart: { symbol, timeframe, indicators, drawings },
      selectedCandidate,
      action: obj.action as Record<string, unknown>,
    },
  };
}

export interface ClarificationVerifyHandlerDeps {
  signingSecret?: string | null;
  replayStore?: ClarificationReplayStore;
}

export function createClarificationVerifyHandler(deps: ClarificationVerifyHandlerDeps = {}) {
  const replayStore = deps.replayStore ?? new InMemoryClarificationReplayStore();

  return async (req: Request, res: Response): Promise<void> => {
    const parsed = parseVerifyRequestBody(req.body);
    if (!parsed.ok) {
      res.status(400).json({
        ok: false,
        errorKind: 'invalid_token',
        error: parsed.error,
      });
      return;
    }

    const result = await verifyAndExchangeClarificationGrant({
      secret: deps.signingSecret,
      replayStore,
      input: parsed.value,
    });

    if (!result.ok) {
      res.status(result.status).json({
        ok: false,
        errorKind: result.errorKind,
        error: result.reason,
      });
      return;
    }

    res.status(200).json({
      ok: true,
      grantId: result.grantId,
      canonicalOperation: result.canonicalOperation,
      actionDigest: result.actionDigest,
      canonicalActionKey: result.canonicalActionKey,
      executionGrantToken: result.executionGrantToken,
      replayScope: result.replayScope,
      authorizationContext: result.authorizationContext,
    });
  };
}
