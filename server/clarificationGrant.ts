/**
 * MEVO CHARTS — Server-Side Two-Stage Clarification & Execution Grant Authority (Batch 4.1.3.2)
 *
 * Server-only module using Node's `node:crypto` to issue and independently verify:
 *   - Phase 1 (`clarification_intent`): HMAC-SHA256 signed intent grant bound to conversation,
 *     request, message, pending clarification ID, canonical operation, originating skill-plan
 *     permissions, allowed candidates, server-locked pendingParameters, chart symbol/timeframe,
 *     timestamps, and single-use `grantId`.
 *   - Phase 2 (`clarification_execution`): Short-lived HMAC-SHA256 signed execution grant issued
 *     only after Phase 1 is verified and consumed exactly once. Independently verified and
 *     consumed exactly once at `POST /api/ai/clarification/verify-execution` immediately before
 *     the client applies the local chart mutation.
 *
 * SECURITY INVARIANTS:
 *   - Requires `MEVO_CLARIFICATION_SIGNING_SECRET` with at least 32 UTF-8 bytes.
 *     NOTE: A 32-byte length check does NOT verify cryptographic randomness or entropy;
 *     operators must generate this value from a CSPRNG (e.g., `openssl rand -base64 32`).
 *   - Never hardcodes or invents a fallback signing secret.
 *   - Never exposes signing secrets or full tokens in browser bundles, logs, or API responses.
 *   - Fails closed when signing secret is missing/weak OR production replay topology is unconfigured.
 *   - `InMemoryClarificationReplayStore` NEVER evicts unexpired consumed grant IDs; if capacity
 *     is reached, it fails closed instead of allowing a previously consumed grant to reappear.
 *   - In `single-instance-memory` mode, both Phase 1 and Phase 2 grants are bound to the server
 *     process boot ID (`processBootId`) generated once at startup so a server restart invalidates
 *     all previously issued grants even if `MEVO_CLARIFICATION_SIGNING_SECRET` stays the same.
 *   - Multi-instance deployments MUST inject an atomic `shared-external` store
 *     (e.g., `RedisAtomicClarificationReplayStore` using `SET key consumed NX PX ttlMs`).
 *   - Browser trust boundary note: no client-side mechanism can make an entirely user-controlled
 *     browser's local chart state tamper-proof. This protects the normal application workflow via
 *     independent server-side verification without claiming immunity to arbitrary client JS edits.
 */

import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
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
export const CLARIFICATION_REPLAY_MODE_ENV_VAR = 'MEVO_CLARIFICATION_REPLAY_MODE';
export const MIN_SIGNING_SECRET_BYTES = 32;
export const CLARIFICATION_EXECUTION_GRANT_TTL_MS = 60 * 1000;
export const MAX_ISSUED_AT_CLOCK_SKEW_MS = 60 * 1000;
export const DEFAULT_REDIS_REPLAY_TIMEOUT_MS = 5_000;

/**
 * Generates a cryptographically random per-process boot ID once at server startup.
 * Inject the same value into chat, Phase 1 verify, and Phase 2 verify handlers.
 */
export function createServerProcessId(): string {
  return randomBytes(16).toString('hex');
}

function constantTimeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export const CLARIFICATION_REPLAY_DEPLOYMENT_LIMITATION =
  'In-memory clarification replay tracking applies to a single persistent server process only and resets on restart (grants in this mode are bound to the server process boot ID so restarts invalidate prior tokens); multi-instance production deployments require a shared external atomic store (e.g., Redis SET NX PX).';

export type ClarificationReplayScope = 'single-instance-memory' | 'shared-external';
export type ClarificationReplayConsumeResult =
  | 'consumed'
  | 'replayed'
  | 'capacity_exhausted'
  | 'store_error';

export interface ClarificationReplayStore {
  readonly scope: ClarificationReplayScope;
  readonly description?: string;
  /**
   * Atomically marks `replayKey` as consumed until `expiresAtMs`.
   * Must NEVER evict unexpired consumed keys.
   */
  consumeOnce(
    replayKey: string,
    expiresAtMs: number,
    nowMs?: number
  ): ClarificationReplayConsumeResult | Promise<ClarificationReplayConsumeResult>;
  has?(replayKey: string, nowMs?: number): boolean | Promise<boolean>;
  size?(): number;
}

export class InMemoryClarificationReplayStore implements ClarificationReplayStore {
  readonly scope = 'single-instance-memory' as const;
  readonly description = CLARIFICATION_REPLAY_DEPLOYMENT_LIMITATION;
  private consumed = new Map<string, number>();
  private maxEntries: number;

  constructor(maxEntries = 10_000) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new Error('InMemoryClarificationReplayStore maxEntries must be a positive integer.');
    }
    this.maxEntries = maxEntries;
  }

  private pruneExpired(nowMs: number): void {
    for (const [id, exp] of this.consumed.entries()) {
      if (exp <= nowMs) this.consumed.delete(id);
    }
  }

  consumeOnce(
    replayKey: string,
    expiresAtMs: number,
    nowMs = Date.now()
  ): ClarificationReplayConsumeResult {
    if (!replayKey || typeof replayKey !== 'string') return 'store_error';
    this.pruneExpired(nowMs);

    const existingExp = this.consumed.get(replayKey);
    if (existingExp !== undefined && existingExp > nowMs) {
      return 'replayed';
    }

    // NEVER evict unexpired consumed entries to make room. Fail closed at capacity.
    if (this.consumed.size >= this.maxEntries) {
      return 'capacity_exhausted';
    }

    const retainUntil = Math.max(expiresAtMs, nowMs + CLARIFICATION_EXECUTION_GRANT_TTL_MS);
    this.consumed.set(replayKey, retainUntil);
    return 'consumed';
  }

  has(replayKey: string, nowMs = Date.now()): boolean {
    this.pruneExpired(nowMs);
    const exp = this.consumed.get(replayKey);
    return exp !== undefined && exp > nowMs;
  }

  size(): number {
    this.pruneExpired(Date.now());
    return this.consumed.size;
  }
}

/**
 * Minimal Redis-compatible atomic SET client contract (no new npm dependencies required).
 * Implementations must execute `SET key value NX PX ttlMs` atomically and return `'OK'`
 * only when the key did not previously exist.
 */
export interface AtomicRedisSetClient {
  set(
    key: string,
    value: string,
    nx: 'NX',
    px: 'PX',
    ttlMs: number
  ): Promise<string | null | undefined>;
}

export class RedisAtomicClarificationReplayStore implements ClarificationReplayStore {
  readonly scope = 'shared-external' as const;
  readonly description =
    'Shared atomic replay protection backed by Redis-compatible SET NX PX semantics.';
  private client: AtomicRedisSetClient;
  private keyPrefix: string;
  private timeoutMs: number;

  constructor(
    client: AtomicRedisSetClient,
    keyPrefix = 'mevo:clarification:replay:',
    timeoutMs = DEFAULT_REDIS_REPLAY_TIMEOUT_MS
  ) {
    if (!Number.isFinite(timeoutMs) || timeoutMs < 1) {
      throw new Error('RedisAtomicClarificationReplayStore timeoutMs must be a positive number.');
    }
    this.client = client;
    this.keyPrefix = keyPrefix;
    this.timeoutMs = timeoutMs;
  }

  async consumeOnce(
    replayKey: string,
    expiresAtMs: number,
    nowMs = Date.now()
  ): Promise<ClarificationReplayConsumeResult> {
    if (!replayKey || typeof replayKey !== 'string') return 'store_error';
    const ttlMs = Math.max(
      1_000,
      Math.ceil(Math.max(expiresAtMs, nowMs + CLARIFICATION_EXECUTION_GRANT_TTL_MS) - nowMs)
    );
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const setPromise = this.client.set(
        `${this.keyPrefix}${replayKey}`,
        'consumed',
        'NX',
        'PX',
        ttlMs
      );
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('replay_store_timeout')), this.timeoutMs);
      });
      const res = await Promise.race([setPromise, timeoutPromise]);
      return res === 'OK' ? 'consumed' : 'replayed';
    } catch {
      return 'store_error';
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

export type ReplayTopologyConfigResult =
  | {
      ok: true;
      mode: ClarificationReplayScope;
      explicitlyConfigured: boolean;
      warning?: string;
    }
  | {
      ok: false;
      reason: 'replay_store_unconfigured' | 'invalid_replay_mode' | 'shared_store_required';
      message: string;
    };

export function resolveReplayProtectionConfig(params: {
  replayStore?: ClarificationReplayStore;
  envMode?: string | null;
  nodeEnv?: string | null;
}): ReplayTopologyConfigResult {
  const nodeEnv = (params.nodeEnv ?? process.env.NODE_ENV ?? 'development').trim().toLowerCase();
  const isProd = nodeEnv === 'production';
  const rawMode =
    params.envMode !== undefined
      ? params.envMode
      : process.env[CLARIFICATION_REPLAY_MODE_ENV_VAR];
  const mode = typeof rawMode === 'string' ? rawMode.trim().toLowerCase() : '';
  const storeScope = params.replayStore?.scope;

  if (mode && mode !== 'single-instance-memory' && mode !== 'shared-external') {
    return {
      ok: false,
      reason: 'invalid_replay_mode',
      message: `${CLARIFICATION_REPLAY_MODE_ENV_VAR}="${mode}" is invalid. Use "single-instance-memory" (single persistent process only) or "shared-external" (requires injected shared atomic replay store).`,
    };
  }

  if (mode === 'shared-external') {
    if (storeScope !== 'shared-external') {
      return {
        ok: false,
        reason: 'shared_store_required',
        message: `${CLARIFICATION_REPLAY_MODE_ENV_VAR}="shared-external" requires an injected shared-external atomic ClarificationReplayStore (e.g., Redis SET NX PX). Failing closed.`,
      };
    }
    return { ok: true, mode: 'shared-external', explicitlyConfigured: true };
  }

  if (mode === 'single-instance-memory') {
    if (storeScope && storeScope !== 'single-instance-memory') {
      return {
        ok: true,
        mode: storeScope,
        explicitlyConfigured: true,
      };
    }
    return {
      ok: true,
      mode: 'single-instance-memory',
      explicitlyConfigured: true,
      warning: CLARIFICATION_REPLAY_DEPLOYMENT_LIMITATION,
    };
  }

  // Env mode is unset:
  if (storeScope === 'shared-external') {
    return { ok: true, mode: 'shared-external', explicitlyConfigured: true };
  }

  if (isProd) {
    return {
      ok: false,
      reason: 'replay_store_unconfigured',
      message: `Production clarification grants fail closed until ${CLARIFICATION_REPLAY_MODE_ENV_VAR} is explicitly configured ("single-instance-memory" for a single persistent process, or "shared-external" with an atomic shared replay store).`,
    };
  }

  return {
    ok: true,
    mode: 'single-instance-memory',
    explicitlyConfigured: false,
    warning: `Development mode defaults to single-instance-memory replay tracking. ${CLARIFICATION_REPLAY_DEPLOYMENT_LIMITATION}`,
  };
}

export type SecretValidationResult =
  | { ok: true; secret: string; byteLength: number }
  | { ok: false; reason: 'missing' | 'too_short' | 'invalid'; message: string };

export function validateClarificationSigningSecret(
  explicitSecret?: string | null
): SecretValidationResult {
  const candidate =
    explicitSecret !== undefined ? explicitSecret : process.env[CLARIFICATION_SECRET_ENV_VAR];
  if (candidate === undefined || candidate === null) {
    return {
      ok: false,
      reason: 'missing',
      message: `${CLARIFICATION_SECRET_ENV_VAR} is not configured on the server; clarification grants fail closed.`,
    };
  }
  if (typeof candidate !== 'string') {
    return {
      ok: false,
      reason: 'invalid',
      message: `${CLARIFICATION_SECRET_ENV_VAR} must be a valid string of at least ${MIN_SIGNING_SECRET_BYTES} UTF-8 bytes.`,
    };
  }
  const trimmed = candidate.trim();
  if (!trimmed) {
    return {
      ok: false,
      reason: 'missing',
      message: `${CLARIFICATION_SECRET_ENV_VAR} is empty or whitespace-only; provision a random ${MIN_SIGNING_SECRET_BYTES}+ byte server secret.`,
    };
  }
  const byteLength = Buffer.byteLength(trimmed, 'utf8');
  if (byteLength < MIN_SIGNING_SECRET_BYTES) {
    return {
      ok: false,
      reason: 'too_short',
      message: `${CLARIFICATION_SECRET_ENV_VAR} must be at least ${MIN_SIGNING_SECRET_BYTES} UTF-8 bytes. Note that length alone does not guarantee entropy — generate it with a CSPRNG (e.g., openssl rand -base64 32).`,
    };
  }
  return { ok: true, secret: trimmed, byteLength };
}

export function resolveClarificationSigningSecret(explicitSecret?: string | null): string | null {
  const res = validateClarificationSigningSecret(explicitSecret);
  return res.ok ? res.secret : null;
}

export function validateClarificationRuntimeConfig(params?: {
  signingSecret?: string | null;
  replayStore?: ClarificationReplayStore;
  envMode?: string | null;
  nodeEnv?: string | null;
}): {
  ok: boolean;
  secretValid: boolean;
  replayValid: boolean;
  messages: string[];
  replayScope: ClarificationReplayScope | null;
} {
  const secretRes = validateClarificationSigningSecret(params?.signingSecret);
  const replayRes = resolveReplayProtectionConfig({
    replayStore: params?.replayStore,
    envMode: params?.envMode,
    nodeEnv: params?.nodeEnv,
  });
  const messages: string[] = [];
  if (!secretRes.ok) messages.push(secretRes.message);
  if (!replayRes.ok) messages.push(replayRes.message);
  else if (replayRes.warning) messages.push(replayRes.warning);

  return {
    ok: secretRes.ok && replayRes.ok,
    secretValid: secretRes.ok,
    replayValid: replayRes.ok,
    messages,
    replayScope: replayRes.ok ? replayRes.mode : null,
  };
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
  /** Bound when issued in single-instance-memory mode so restarts invalidate old grants. */
  processBootId?: string;
}

export interface ClarificationExecutionPayload {
  v: 2;
  kind: 'clarification_execution';
  executionGrantId: string;
  parentGrantId: string;
  grantId: string; // Equals parentGrantId for compatibility with existing diagnostics
  conversationId: string;
  originatingRequestId: string;
  originatingMessageId: string;
  pendingClarificationId: string;
  canonicalOperation: string;
  actionDigest: string;
  canonicalActionKey: string;
  targetUid?: string;
  drawingId?: number;
  indicatorId?: string;
  parameters: Record<string, unknown>;
  chartSymbol: string;
  chartTimeframe: string;
  issuedAtMs: number;
  expiresAtMs: number;
  /** Bound when issued in single-instance-memory mode so restarts invalidate old grants. */
  processBootId?: string;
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

function verifyTokenPayload<T>(
  token: string,
  secret: string
):
  | { ok: true; payload: T }
  | { ok: false; errorKind: 'invalid_token' | 'invalid_signature'; reason: string } {
  if (typeof token !== 'string' || !token.includes('.')) {
    return {
      ok: false,
      errorKind: 'invalid_token',
      reason: 'Grant token is missing or malformed.',
    };
  }
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return {
      ok: false,
      errorKind: 'invalid_token',
      reason: 'Grant token format is invalid.',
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
      reason: 'Grant signature encoding is invalid.',
    };
  }
  if (
    expectedSigBuf.length !== providedSigBuf.length ||
    !timingSafeEqual(expectedSigBuf, providedSigBuf)
  ) {
    return {
      ok: false,
      errorKind: 'invalid_signature',
      reason: 'Grant signature verification failed.',
    };
  }

  try {
    const parsed = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8')) as T;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        ok: false,
        errorKind: 'invalid_token',
        reason: 'Grant payload is invalid.',
      };
    }
    return { ok: true, payload: parsed };
  } catch {
    return {
      ok: false,
      errorKind: 'invalid_token',
      reason: 'Grant payload could not be decoded.',
    };
  }
}

export function intentReplayKey(grantId: string): string {
  return `intent:${grantId}`;
}

export function executionReplayKey(executionGrantId: string): string {
  return `exec:${executionGrantId}`;
}

function stableJsonEqual(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keysA = Object.keys(a).sort();
  const keysB = Object.keys(b).sort();
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    if (keysA[i] !== keysB[i]) return false;
    if (a[keysA[i]] !== b[keysB[i]]) return false;
  }
  return true;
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
        | 'weak_signing_secret'
        | 'replay_store_unconfigured'
        | 'invalid_context'
        | 'readonly_blocked'
        | 'unsupported_operation'
        | 'skill_permission_denied';
      message: string;
    };

export function issueClarificationIntentGrant(params: {
  secret?: string | null;
  replayStore?: ClarificationReplayStore;
  replayMode?: string | null;
  nodeEnv?: string | null;
  serverProcessId?: string | null;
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
  const secretCheck = validateClarificationSigningSecret(params.secret);
  if (!secretCheck.ok) {
    return {
      ok: false,
      reason: secretCheck.reason === 'too_short' ? 'weak_signing_secret' : 'unconfigured_secret',
      message: secretCheck.message,
    };
  }

  const replayCheck = resolveReplayProtectionConfig({
    replayStore: params.replayStore,
    envMode: params.replayMode,
    nodeEnv: params.nodeEnv,
  });
  if (!replayCheck.ok) {
    return {
      ok: false,
      reason: 'replay_store_unconfigured',
      message: replayCheck.message,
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
      message:
        'Cannot issue clarification mutation grant on a read-only or strategy-research turn.',
    };
  }

  const conversationId = (params.conversationId || ctx.conversationId || '').trim();
  const originatingRequestId = (
    params.originatingRequestId ||
    ctx.originatingRequestId ||
    ''
  ).trim();
  const originatingMessageId = (
    params.originatingMessageId ||
    ctx.originatingMessageId ||
    ''
  ).trim();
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
      message:
        'Clarification grant requires conversation, request, message, clarification, and chart identities.',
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
    ...(replayCheck.mode === 'single-instance-memory' &&
    typeof params.serverProcessId === 'string' &&
    params.serverProcessId.trim()
      ? { processBootId: params.serverProcessId.trim() }
      : {}),
  };

  return {
    ok: true,
    token: signTokenPayload(payload, secretCheck.secret),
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
  | 'signing_secret_weak'
  | 'replay_store_unconfigured'
  | 'replay_capacity_exhausted'
  | 'replay_store_error'
  | 'missing_grant'
  | 'invalid_token'
  | 'invalid_signature'
  | 'invalid_skill_plan'
  | 'readonly_blocked'
  | 'context_mismatch'
  | 'process_mismatch'
  | 'expired_clarification'
  | 'expired_execution_grant'
  | 'grant_replayed'
  | 'execution_grant_replayed'
  | 'invalid_candidate'
  | 'operation_mismatch'
  | 'target_mismatch'
  | 'parameter_mismatch'
  | 'action_mismatch'
  | 'invalid_parameters'
  | 'unsupported_tool'
  | 'skill_permission_denied';

export type ClarificationVerifyResult =
  | {
      ok: true;
      grantId: string;
      executionGrantId: string;
      canonicalOperation: string;
      actionDigest: string;
      canonicalActionKey: string;
      executionGrantToken: string;
      executionExpiresAtMs: number;
      replayScope: ClarificationReplayScope;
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
    if (actionScope?.drawingId !== undefined && actionScope.drawingId !== bound.drawingId) {
      return false;
    }
    return Boolean(
      candidate?.drawingId === bound.drawingId || actionScope?.drawingId === bound.drawingId
    );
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
  replayMode?: string | null;
  nodeEnv?: string | null;
  serverProcessId?: string | null;
  input: ClarificationVerifyRequestInput;
  nowMs?: number;
  executionTtlMs?: number;
}): Promise<ClarificationVerifyResult> {
  const { input, replayStore, nowMs = Date.now() } = params;

  const secretCheck = validateClarificationSigningSecret(params.secret);
  if (!secretCheck.ok) {
    return {
      ok: false,
      status: 503,
      errorKind:
        secretCheck.reason === 'too_short' ? 'signing_secret_weak' : 'signing_secret_missing',
      reason: secretCheck.message,
    };
  }

  const replayCheck = resolveReplayProtectionConfig({
    replayStore,
    envMode: params.replayMode,
    nodeEnv: params.nodeEnv,
  });
  if (!replayCheck.ok) {
    return {
      ok: false,
      status: 503,
      errorKind: 'replay_store_unconfigured',
      reason: replayCheck.message,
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
    secretCheck.secret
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

  const expectedBootId =
    typeof params.serverProcessId === 'string' && params.serverProcessId.trim()
      ? params.serverProcessId.trim()
      : null;
  if (replayCheck.mode === 'single-instance-memory') {
    const tokenBootId =
      typeof payload.processBootId === 'string' && payload.processBootId.trim()
        ? payload.processBootId.trim()
        : null;
    if (
      (expectedBootId && (!tokenBootId || !constantTimeStringEqual(tokenBootId, expectedBootId))) ||
      (!expectedBootId && tokenBootId)
    ) {
      return {
        ok: false,
        status: 403,
        errorKind: 'process_mismatch',
        reason:
          'This clarification grant was issued by a previous or different server process and is no longer valid after restart. Please submit a new request.',
      };
    }
  }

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
      reason:
        'Clarification grant identity does not match the active conversation, request, or message.',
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

  if (canonicalOp === 'modify_indicator' && !hasExplicitModificationParameters(input.action)) {
    return {
      ok: false,
      status: 400,
      errorKind: 'invalid_parameters',
      reason:
        'modify_indicator clarification requires at least one explicit modification parameter (period, color, width, or visible).',
    };
  }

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

  if (payload.candidatesBound) {
    const matched = payload.allowedCandidates.some((bound) =>
      candidateMatchesBound(bound, input.selectedCandidate, actionScope)
    );
    if (!matched) {
      return {
        ok: false,
        status: 403,
        errorKind: 'invalid_candidate',
        reason:
          'Selected target does not match any candidate authorized by the server-signed clarification grant.',
      };
    }
  }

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

  // Single-use Phase 1 consumption AFTER all stateless checks pass
  const consumeRes = await replayStore.consumeOnce(
    intentReplayKey(payload.grantId),
    payload.expiresAtMs,
    nowMs
  );
  if (consumeRes === 'replayed') {
    return {
      ok: false,
      status: 409,
      errorKind: 'grant_replayed',
      reason: 'This clarification grant has already been used. Please submit a new request.',
    };
  }
  if (consumeRes === 'capacity_exhausted') {
    return {
      ok: false,
      status: 503,
      errorKind: 'replay_capacity_exhausted',
      reason:
        'Clarification replay store is at safe capacity; failing closed until expired entries clear.',
    };
  }
  if (consumeRes !== 'consumed') {
    return {
      ok: false,
      status: 503,
      errorKind: 'replay_store_error',
      reason: 'Clarification replay store is temporarily unavailable. Failing closed.',
    };
  }

  const executionGrantId = randomUUID();
  const actionDigest = sha256Hex(actionScope.canonicalKey);
  const executionExpiresAtMs =
    nowMs + (params.executionTtlMs ?? CLARIFICATION_EXECUTION_GRANT_TTL_MS);

  const execPayload: ClarificationExecutionPayload = {
    v: 2,
    kind: 'clarification_execution',
    executionGrantId,
    parentGrantId: payload.grantId,
    grantId: payload.grantId,
    conversationId: payload.conversationId,
    originatingRequestId: payload.originatingRequestId,
    originatingMessageId: payload.originatingMessageId,
    pendingClarificationId: payload.pendingClarificationId,
    canonicalOperation: canonicalOp,
    actionDigest,
    canonicalActionKey: actionScope.canonicalKey,
    ...(actionScope.targetUid !== undefined ? { targetUid: actionScope.targetUid } : {}),
    ...(actionScope.drawingId !== undefined ? { drawingId: actionScope.drawingId } : {}),
    ...(actionScope.indicatorId !== undefined ? { indicatorId: actionScope.indicatorId } : {}),
    parameters: { ...actionScope.parameters },
    chartSymbol: payload.chartSymbol,
    chartTimeframe: payload.chartTimeframe,
    issuedAtMs: nowMs,
    expiresAtMs: executionExpiresAtMs,
    ...(replayCheck.mode === 'single-instance-memory' && expectedBootId
      ? { processBootId: expectedBootId }
      : {}),
  };
  const executionGrantToken = signTokenPayload(execPayload, secretCheck.secret);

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
    serverExecutionGrantId: executionGrantId,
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
    executionGrantId,
    canonicalOperation: canonicalOp,
    actionDigest,
    canonicalActionKey: actionScope.canonicalKey,
    executionGrantToken,
    executionExpiresAtMs,
    replayScope: replayStore.scope,
    authorizationContext,
  };
}

export interface ExecutionVerifyRequestInput {
  executionGrantToken: string;
  parentGrantId?: string;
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
  action: Record<string, unknown>;
}

export type ExecutionVerifyResult =
  | {
      ok: true;
      executionGrantId: string;
      parentGrantId: string;
      canonicalOperation: string;
      actionDigest: string;
      canonicalActionKey: string;
      verifiedAtMs: number;
      replayScope: ClarificationReplayScope;
    }
  | {
      ok: false;
      status: number;
      errorKind: ClarificationVerifyErrorKind;
      reason: string;
    };

/**
 * Phase 2 independent verification & single-use consumption executed immediately before
 * the client performs the local chart mutation.
 */
export async function verifyAndConsumeExecutionGrant(params: {
  secret?: string | null;
  replayStore: ClarificationReplayStore;
  replayMode?: string | null;
  nodeEnv?: string | null;
  serverProcessId?: string | null;
  input: ExecutionVerifyRequestInput;
  nowMs?: number;
}): Promise<ExecutionVerifyResult> {
  const { input, replayStore, nowMs = Date.now() } = params;

  const secretCheck = validateClarificationSigningSecret(params.secret);
  if (!secretCheck.ok) {
    return {
      ok: false,
      status: 503,
      errorKind:
        secretCheck.reason === 'too_short' ? 'signing_secret_weak' : 'signing_secret_missing',
      reason: secretCheck.message,
    };
  }

  const replayCheck = resolveReplayProtectionConfig({
    replayStore,
    envMode: params.replayMode,
    nodeEnv: params.nodeEnv,
  });
  if (!replayCheck.ok) {
    return {
      ok: false,
      status: 503,
      errorKind: 'replay_store_unconfigured',
      reason: replayCheck.message,
    };
  }

  if (!input.executionGrantToken || typeof input.executionGrantToken !== 'string') {
    return {
      ok: false,
      status: 403,
      errorKind: 'missing_grant',
      reason: 'Missing Phase 2 execution grant token. Please submit a new request.',
    };
  }

  const verified = verifyTokenPayload<ClarificationExecutionPayload>(
    input.executionGrantToken,
    secretCheck.secret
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
  if (
    payload.v !== 2 ||
    payload.kind !== 'clarification_execution' ||
    typeof payload.executionGrantId !== 'string' ||
    !payload.executionGrantId.trim() ||
    typeof payload.parentGrantId !== 'string' ||
    !payload.parentGrantId.trim() ||
    payload.grantId !== payload.parentGrantId
  ) {
    return {
      ok: false,
      status: 403,
      errorKind: 'invalid_token',
      reason: 'Execution grant token version, type, or grant identity is invalid.',
    };
  }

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
      reason: 'Execution grant timestamps are invalid.',
    };
  }

  if (nowMs > payload.expiresAtMs) {
    return {
      ok: false,
      status: 403,
      errorKind: 'expired_execution_grant',
      reason: 'The execution grant has expired. Please submit a fresh request.',
    };
  }

  const expectedExecBootId =
    typeof params.serverProcessId === 'string' && params.serverProcessId.trim()
      ? params.serverProcessId.trim()
      : null;
  if (replayCheck.mode === 'single-instance-memory') {
    const tokenBootId =
      typeof payload.processBootId === 'string' && payload.processBootId.trim()
        ? payload.processBootId.trim()
        : null;
    if (
      (expectedExecBootId &&
        (!tokenBootId || !constantTimeStringEqual(tokenBootId, expectedExecBootId))) ||
      (!expectedExecBootId && tokenBootId)
    ) {
      return {
        ok: false,
        status: 403,
        errorKind: 'process_mismatch',
        reason:
          'This execution grant was issued by a previous or different server process and is no longer valid after restart. Please submit a new request.',
      };
    }
  }

  if (
    (input.parentGrantId && payload.parentGrantId !== input.parentGrantId) ||
    payload.conversationId !== input.conversationId ||
    payload.pendingClarificationId !== input.pendingClarificationId ||
    payload.originatingRequestId !== input.originatingRequestId ||
    payload.originatingMessageId !== input.originatingMessageId
  ) {
    return {
      ok: false,
      status: 403,
      errorKind: 'context_mismatch',
      reason:
        'Execution grant identity does not match the active conversation, request, message, or clarification.',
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
      reason: `Active chart (${input.activeChart.symbol} ${input.activeChart.timeframe}) does not match the signed execution context (${payload.chartSymbol} ${payload.chartTimeframe}).`,
    };
  }

  const actionScope = canonicalizeActionScope(input.action);
  if (!actionScope.canonicalTool) {
    return {
      ok: false,
      status: 403,
      errorKind: 'unsupported_tool',
      reason: 'Submitted execution action is not a recognized canonical MEVO tool.',
    };
  }

  if (actionScope.canonicalTool !== payload.canonicalOperation) {
    return {
      ok: false,
      status: 403,
      errorKind: 'operation_mismatch',
      reason: `Action operation "${actionScope.canonicalTool}" does not match signed execution grant operation "${payload.canonicalOperation}".`,
    };
  }

  if (
    actionScope.canonicalTool === 'modify_indicator' &&
    !hasExplicitModificationParameters(input.action)
  ) {
    return {
      ok: false,
      status: 400,
      errorKind: 'invalid_parameters',
      reason: 'modify_indicator execution requires explicit modification parameters.',
    };
  }

  if (
    (payload.targetUid ?? undefined) !== (actionScope.targetUid ?? undefined) ||
    (payload.drawingId ?? undefined) !== (actionScope.drawingId ?? undefined) ||
    (payload.indicatorId ?? undefined) !== (actionScope.indicatorId ?? undefined)
  ) {
    return {
      ok: false,
      status: 403,
      errorKind: 'target_mismatch',
      reason: 'Action target does not match the signed execution grant target.',
    };
  }

  const expectedParams =
    payload.parameters && typeof payload.parameters === 'object' && !Array.isArray(payload.parameters)
      ? payload.parameters
      : {};
  if (!stableJsonEqual(expectedParams, actionScope.parameters)) {
    return {
      ok: false,
      status: 403,
      errorKind: 'parameter_mismatch',
      reason: 'Action parameters do not match the signed execution grant parameters.',
    };
  }

  const actualDigest = sha256Hex(actionScope.canonicalKey);
  if (
    actionScope.canonicalKey !== payload.canonicalActionKey ||
    actualDigest !== payload.actionDigest
  ) {
    return {
      ok: false,
      status: 403,
      errorKind: 'action_mismatch',
      reason: 'Canonical action digest does not match the signed execution grant.',
    };
  }

  // Live target verification before consuming single-use execution grant
  if (
    actionScope.canonicalTool === 'modify_indicator' ||
    actionScope.canonicalTool === 'toggle_indicator' ||
    (actionScope.canonicalTool === 'remove_indicator' && actionScope.indicatorId !== 'all')
  ) {
    if (
      actionScope.targetUid &&
      !input.activeChart.indicators.some((i) => i.uid === actionScope.targetUid)
    ) {
      return {
        ok: false,
        status: 409,
        errorKind: 'invalid_candidate',
        reason: `Target indicator "${actionScope.targetUid}" is no longer present on the active chart.`,
      };
    }
  } else if (actionScope.canonicalTool === 'remove_drawing' && actionScope.drawingId !== undefined) {
    if (!input.activeChart.drawings.some((d) => d.id === actionScope.drawingId)) {
      return {
        ok: false,
        status: 409,
        errorKind: 'invalid_candidate',
        reason: `Target drawing #${actionScope.drawingId} is no longer present on the active chart.`,
      };
    }
  }

  // Atomically consume Phase 2 execution grant AFTER all stateless checks pass
  const consumeRes = await replayStore.consumeOnce(
    executionReplayKey(payload.executionGrantId),
    payload.expiresAtMs,
    nowMs
  );
  if (consumeRes === 'replayed') {
    return {
      ok: false,
      status: 409,
      errorKind: 'execution_grant_replayed',
      reason: 'This execution grant has already been consumed. Please submit a fresh request.',
    };
  }
  if (consumeRes === 'capacity_exhausted') {
    return {
      ok: false,
      status: 503,
      errorKind: 'replay_capacity_exhausted',
      reason:
        'Execution replay store is at safe capacity; failing closed until expired entries clear.',
    };
  }
  if (consumeRes !== 'consumed') {
    return {
      ok: false,
      status: 503,
      errorKind: 'replay_store_error',
      reason: 'Execution replay store is temporarily unavailable. Failing closed.',
    };
  }

  return {
    ok: true,
    executionGrantId: payload.executionGrantId,
    parentGrantId: payload.parentGrantId,
    canonicalOperation: payload.canonicalOperation,
    actionDigest: payload.actionDigest,
    canonicalActionKey: payload.canonicalActionKey,
    verifiedAtMs: nowMs,
    replayScope: replayStore.scope,
  };
}

function parseActiveChart(raw: unknown):
  | {
      ok: true;
      activeChart: {
        symbol: string;
        timeframe: string;
        indicators: Array<{ uid: string; id: string }>;
        drawings: Array<{ id: number; tool?: string }>;
      };
    }
  | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'activeChart must be a JSON object.' };
  }
  const chartObj = raw as Record<string, unknown>;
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
  return { ok: true, activeChart: { symbol, timeframe, indicators, drawings } };
}

function reqBoundedStr(obj: Record<string, unknown>, key: string, maxLen = 4096): string | null {
  const v = obj[key];
  return typeof v === 'string' && v.trim() && v.length <= maxLen ? v.trim() : null;
}

function parseVerifyRequestBody(body: unknown):
  | { ok: true; value: ClarificationVerifyRequestInput }
  | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const obj = body as Record<string, unknown>;
  const clarificationGrantToken = reqBoundedStr(obj, 'clarificationGrantToken', 16384);
  const conversationId = reqBoundedStr(obj, 'conversationId');
  const pendingClarificationId = reqBoundedStr(obj, 'pendingClarificationId');
  const originatingRequestId = reqBoundedStr(obj, 'originatingRequestId');
  const originatingMessageId = reqBoundedStr(obj, 'originatingMessageId');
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
  const chartParsed = parseActiveChart(obj.activeChart);
  if (!chartParsed.ok) return chartParsed;

  let selectedCandidate: PendingClarificationCandidate | null = null;
  if (
    obj.selectedCandidate &&
    typeof obj.selectedCandidate === 'object' &&
    !Array.isArray(obj.selectedCandidate)
  ) {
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
      activeChart: chartParsed.activeChart,
      selectedCandidate,
      action: obj.action as Record<string, unknown>,
    },
  };
}

function parseExecutionVerifyRequestBody(body: unknown):
  | { ok: true; value: ExecutionVerifyRequestInput }
  | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const obj = body as Record<string, unknown>;
  const executionGrantToken = reqBoundedStr(obj, 'executionGrantToken', 16384);
  const conversationId = reqBoundedStr(obj, 'conversationId');
  const pendingClarificationId = reqBoundedStr(obj, 'pendingClarificationId');
  const originatingRequestId = reqBoundedStr(obj, 'originatingRequestId');
  const originatingMessageId = reqBoundedStr(obj, 'originatingMessageId');
  const parentGrantId =
    obj.parentGrantId !== undefined ? reqBoundedStr(obj, 'parentGrantId') ?? undefined : undefined;

  if (
    !executionGrantToken ||
    !conversationId ||
    !pendingClarificationId ||
    !originatingRequestId ||
    !originatingMessageId
  ) {
    return {
      ok: false,
      error:
        'executionGrantToken, conversationId, pendingClarificationId, originatingRequestId, and originatingMessageId are required strings.',
    };
  }
  if (!obj.action || typeof obj.action !== 'object' || Array.isArray(obj.action)) {
    return { ok: false, error: 'action must be a JSON object.' };
  }
  const chartParsed = parseActiveChart(obj.activeChart);
  if (!chartParsed.ok) return chartParsed;

  return {
    ok: true,
    value: {
      executionGrantToken,
      ...(parentGrantId ? { parentGrantId } : {}),
      conversationId,
      pendingClarificationId,
      originatingRequestId,
      originatingMessageId,
      activeChart: chartParsed.activeChart,
      action: obj.action as Record<string, unknown>,
    },
  };
}

export interface ClarificationVerifyHandlerDeps {
  signingSecret?: string | null;
  replayStore?: ClarificationReplayStore;
  replayMode?: string | null;
  nodeEnv?: string | null;
  serverProcessId?: string | null;
}

export function createClarificationVerifyHandler(deps: ClarificationVerifyHandlerDeps = {}) {
  const replayStore = deps.replayStore ?? new InMemoryClarificationReplayStore();
  const serverProcessId =
    deps.serverProcessId !== undefined ? deps.serverProcessId : createServerProcessId();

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
      replayMode: deps.replayMode,
      nodeEnv: deps.nodeEnv,
      serverProcessId,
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
      executionGrantId: result.executionGrantId,
      canonicalOperation: result.canonicalOperation,
      actionDigest: result.actionDigest,
      canonicalActionKey: result.canonicalActionKey,
      executionGrantToken: result.executionGrantToken,
      executionExpiresAtMs: result.executionExpiresAtMs,
      replayScope: result.replayScope,
      authorizationContext: result.authorizationContext,
    });
  };
}

export function createExecutionVerifyHandler(deps: ClarificationVerifyHandlerDeps = {}) {
  const replayStore = deps.replayStore ?? new InMemoryClarificationReplayStore();
  const serverProcessId =
    deps.serverProcessId !== undefined ? deps.serverProcessId : createServerProcessId();

  return async (req: Request, res: Response): Promise<void> => {
    const parsed = parseExecutionVerifyRequestBody(req.body);
    if (!parsed.ok) {
      res.status(400).json({
        ok: false,
        errorKind: 'invalid_token',
        error: parsed.error,
      });
      return;
    }

    const result = await verifyAndConsumeExecutionGrant({
      secret: deps.signingSecret,
      replayStore,
      replayMode: deps.replayMode,
      nodeEnv: deps.nodeEnv,
      serverProcessId,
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
      executionGrantId: result.executionGrantId,
      parentGrantId: result.parentGrantId,
      canonicalOperation: result.canonicalOperation,
      actionDigest: result.actionDigest,
      canonicalActionKey: result.canonicalActionKey,
      verifiedAtMs: result.verifiedAtMs,
      replayScope: result.replayScope,
    });
  };
}
