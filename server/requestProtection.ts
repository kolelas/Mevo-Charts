import type { Request, Response, NextFunction } from 'express';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAtMs: number;
  retryAfterSec: number;
}

/**
 * Explicit operational disclosure for rate limiting & concurrency protection:
 * `InMemoryRateLimitStore` and `ConcurrencyGuard` store counters strictly inside
 * a single Node.js process (`scope: 'single-instance-memory'`).
 * In horizontally scaled / multi-instance deployments, each instance maintains
 * independent counters; production clusters requiring global enforcement must
 * supply a shared external `RateLimitStore` (e.g., Redis atomic INCR/PEXPIRE)
 * and external coordination.
 */
export const RATE_LIMIT_DEPLOYMENT_LIMITATION =
  'In-memory rate limiting and concurrency guards apply per server process only; multi-instance production deployments require a shared external store (e.g., Redis) for cluster-wide enforcement.';

/**
 * Storage contract for per-client rate limiting.
 * Default `InMemoryRateLimitStore` protects a single Node.js process (`single-instance-memory`);
 * for multi-instance deployments inject a shared external store (`shared-external`, e.g., Redis).
 */
export interface RateLimitStore {
  hit(
    key: string,
    windowMs: number,
    maxRequests: number,
    nowMs?: number
  ): RateLimitResult | Promise<RateLimitResult>;
  readonly scope: 'single-instance-memory' | 'shared-external';
  readonly description?: string;
}

export class InMemoryRateLimitStore implements RateLimitStore {
  readonly scope = 'single-instance-memory' as const;
  readonly description = RATE_LIMIT_DEPLOYMENT_LIMITATION;
  private buckets = new Map<string, number[]>();
  private maxKeys: number;

  constructor(maxKeys = 5_000) {
    this.maxKeys = maxKeys;
  }

  hit(key: string, windowMs: number, maxRequests: number, nowMs = Date.now()): RateLimitResult {
    const cutoff = nowMs - windowMs;
    const prev = this.buckets.get(key) || [];
    const active = prev.filter((ts) => ts > cutoff);

    if (active.length >= maxRequests) {
      const oldest = active[0] ?? nowMs;
      const resetAtMs = oldest + windowMs;
      const retryAfterSec = Math.max(1, Math.ceil((resetAtMs - nowMs) / 1000));
      this.buckets.set(key, active);
      return { allowed: false, remaining: 0, resetAtMs, retryAfterSec };
    }

    active.push(nowMs);
    this.buckets.delete(key);
    this.buckets.set(key, active);

    // Opportunistic bound on memory usage
    if (this.buckets.size > this.maxKeys) {
      const firstKey = this.buckets.keys().next().value;
      if (firstKey) this.buckets.delete(firstKey);
    }

    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - active.length),
      resetAtMs: nowMs + windowMs,
      retryAfterSec: 0,
    };
  }
}

export function getClientIdentifier(req: Request): string {
  // Rely on Express's req.ip (respects `trust proxy` only when explicitly enabled).
  // Fall back to socket remoteAddress.
  return (req.ip || req.socket?.remoteAddress || 'unknown').trim();
}

export interface RateLimitMiddlewareOptions {
  name: string;
  windowMs: number;
  maxRequests: number;
  store?: RateLimitStore;
  message?: string;
}

export function createRateLimitMiddleware(opts: RateLimitMiddlewareOptions) {
  const store = opts.store ?? new InMemoryRateLimitStore();
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const client = getClientIdentifier(req);
      const result = await store.hit(`${opts.name}:${client}`, opts.windowMs, opts.maxRequests);
      res.setHeader('X-RateLimit-Limit', String(opts.maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(result.remaining));
      res.setHeader('X-RateLimit-Scope', store.scope);

      if (!result.allowed) {
        res.setHeader('Retry-After', String(result.retryAfterSec));
        res.status(429).json({
          error: opts.message || `Rate limit exceeded for ${opts.name}. Retry in ${result.retryAfterSec}s.`,
          retryAfterSec: result.retryAfterSec,
          scope: store.scope,
        });
        return;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

interface PendingSlotWaiter {
  clientKey: string;
  resolve: (release: (() => void) | null) => void;
  timer: ReturnType<typeof setTimeout> | null;
  cleanupAbort: () => void;
}

/**
 * Tracks active concurrent requests per single server instance with single-release safety
 * and abort-aware queue waiting. Note: global concurrency limits are process-local.
 */
export class ConcurrencyGuard {
  private globalActive = 0;
  private perClientActive = new Map<string, number>();
  private waiters: PendingSlotWaiter[] = [];
  private maxGlobal: number;
  private maxPerClient: number;

  constructor(maxGlobal: number, maxPerClient: number) {
    this.maxGlobal = maxGlobal;
    this.maxPerClient = maxPerClient;
  }

  tryAcquire(clientKey: string): (() => void) | null {
    const clientCount = this.perClientActive.get(clientKey) ?? 0;
    if (this.globalActive >= this.maxGlobal || clientCount >= this.maxPerClient) {
      return null;
    }
    this.globalActive++;
    this.perClientActive.set(clientKey, clientCount + 1);

    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.globalActive = Math.max(0, this.globalActive - 1);
      const cur = (this.perClientActive.get(clientKey) ?? 1) - 1;
      if (cur <= 0) this.perClientActive.delete(clientKey);
      else this.perClientActive.set(clientKey, cur);
      this.dispatchWaiters();
    };
  }

  /**
   * Attempts to acquire a concurrency slot immediately, or waits up to `maxWaitMs`
   * until a slot opens or `signal` aborts. Returns `null` cleanly if canceled/aborted
   * while waiting so abandoned requests never occupy a slot or start upstream work.
   */
  acquire(
    clientKey: string,
    opts?: { signal?: AbortSignal; maxWaitMs?: number }
  ): Promise<(() => void) | null> {
    if (opts?.signal?.aborted) {
      return Promise.resolve(null);
    }
    const immediate = this.tryAcquire(clientKey);
    if (immediate) {
      return Promise.resolve(immediate);
    }
    const maxWaitMs = opts?.maxWaitMs ?? 0;
    if (maxWaitMs <= 0) {
      return Promise.resolve(null);
    }

    return new Promise((resolve) => {
      let settled = false;
      const finish = (release: (() => void) | null) => {
        if (settled) return;
        settled = true;
        const idx = this.waiters.indexOf(waiter);
        if (idx >= 0) this.waiters.splice(idx, 1);
        if (waiter.timer) clearTimeout(waiter.timer);
        waiter.cleanupAbort();
        resolve(release);
      };

      const onAbort = () => {
        finish(null);
      };

      const waiter: PendingSlotWaiter = {
        clientKey,
        resolve: finish,
        timer: null,
        cleanupAbort: () => {
          opts?.signal?.removeEventListener('abort', onAbort);
        },
      };

      opts?.signal?.addEventListener('abort', onAbort, { once: true });
      waiter.timer = setTimeout(() => {
        finish(null);
      }, maxWaitMs);

      this.waiters.push(waiter);
      // Re-check synchronously in case signal aborted between listener attachment and enqueue
      if (opts?.signal?.aborted) {
        finish(null);
      }
    });
  }

  private dispatchWaiters(): void {
    if (!this.waiters.length || this.globalActive >= this.maxGlobal) return;
    for (let i = 0; i < this.waiters.length; i++) {
      const waiter = this.waiters[i];
      const rel = this.tryAcquire(waiter.clientKey);
      if (rel) {
        waiter.resolve(rel);
        if (this.globalActive >= this.maxGlobal) break;
        i--; // element removed inside waiter.resolve(rel)
      }
    }
  }

  getStats(): { globalActive: number; activeClients: number; waitingCount: number } {
    return {
      globalActive: this.globalActive,
      activeClients: this.perClientActive.size,
      waitingCount: this.waiters.length,
    };
  }
}

/**
 * Reliably aborts `controller` ONLY when the client disconnects before the response ends.
 * Unlike `req.on('close')` (which fires as soon as the request body finishes reading in Node >= 18),
 * watching `res.on('close')` and verifying `!res.writableEnded` avoids false cancellations.
 */
export function bindClientDisconnect(
  res: Pick<Response, 'on' | 'off' | 'writableEnded'>,
  controller: AbortController,
  onDisconnect?: () => void
): () => void {
  let fired = false;
  const handleClose = () => {
    if (fired || res.writableEnded) return;
    fired = true;
    controller.abort();
    onDisconnect?.();
  };
  res.on('close', handleClose);
  return () => {
    res.off('close', handleClose);
  };
}

export const AI_REQUEST_LIMITS = {
  maxPromptChars: 4_000,
  maxHistoryTurns: 12,
  maxHistoryMessageChars: 2_500,
  maxAttachmentChars: 12_000,
  maxChartContextChars: 16_000,
  maxToolResultsPerTurn: 16,
  maxPriorSteps: 48,
  maxMemoryChars: 8_000,
} as const;

export interface ToolResultInput {
  callId: string;
  name: string;
  status: string;
  ok: boolean;
  summary: string;
  result: Record<string, unknown>;
}

export interface ValidatedAiChatInput {
  prompt: string;
  requestedModel: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  chartContext: string;
  attachmentText: string;
  quantReport: unknown;
  chartEvidenceSnapshot?: unknown;
  previousChartEvidenceSnapshot?: unknown;
  conversationId?: string;
  requestId?: string;
  assistantMessageId?: string;
  conversationMemory?: Record<string, unknown> | null;
  toolResults?: ToolResultInput[];
  priorInteractionSteps?: Array<Record<string, unknown>>;
  completedActionIds?: string[];
  voiceTurnContext?: Record<string, unknown> | null;
}

export type AiValidationResult =
  | { ok: true; value: ValidatedAiChatInput }
  | { ok: false; status: number; error: string };

export function validateAiChatRequest(body: unknown): AiValidationResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, status: 400, error: 'Request body must be a JSON object.' };
  }
  const obj = body as Record<string, unknown>;

  if (typeof obj.prompt !== 'string') {
    return { ok: false, status: 400, error: 'Prompt must be a non-empty string.' };
  }
  const prompt = obj.prompt.trim();
  if (!prompt) {
    return { ok: false, status: 400, error: 'Prompt is required.' };
  }
  if (prompt.length > AI_REQUEST_LIMITS.maxPromptChars) {
    return {
      ok: false,
      status: 413,
      error: `Prompt exceeds maximum length of ${AI_REQUEST_LIMITS.maxPromptChars} characters.`,
    };
  }

  let requestedModel = 'auto';
  if (obj.requestedModel !== undefined) {
    if (typeof obj.requestedModel !== 'string' || !obj.requestedModel.trim() || obj.requestedModel.length > 80) {
      return { ok: false, status: 400, error: 'requestedModel must be a valid model identifier.' };
    }
    requestedModel = obj.requestedModel.trim();
  }

  const history: Array<{ role: 'user' | 'assistant'; text: string }> = [];
  if (obj.history !== undefined) {
    if (!Array.isArray(obj.history)) {
      return { ok: false, status: 400, error: 'history must be an array.' };
    }
    if (obj.history.length > AI_REQUEST_LIMITS.maxHistoryTurns) {
      return {
        ok: false,
        status: 413,
        error: `History exceeds maximum of ${AI_REQUEST_LIMITS.maxHistoryTurns} messages.`,
      };
    }
    for (let i = 0; i < obj.history.length; i++) {
      const turn = obj.history[i];
      if (!turn || typeof turn !== 'object') {
        return { ok: false, status: 400, error: `history[${i}] must be an object.` };
      }
      const { role, text } = turn as { role?: unknown; text?: unknown };
      if (role !== 'user' && role !== 'assistant') {
        return { ok: false, status: 400, error: `history[${i}].role must be 'user' or 'assistant'.` };
      }
      if (typeof text !== 'string') {
        return { ok: false, status: 400, error: `history[${i}].text must be a string.` };
      }
      if (text.length > AI_REQUEST_LIMITS.maxHistoryMessageChars) {
        return {
          ok: false,
          status: 413,
          error: `history[${i}].text exceeds maximum length of ${AI_REQUEST_LIMITS.maxHistoryMessageChars} characters.`,
        };
      }
      if (text.trim()) {
        history.push({ role, text });
      }
    }
  }

  let attachmentText = '';
  if (obj.attachmentText !== undefined && obj.attachmentText !== null) {
    if (typeof obj.attachmentText !== 'string') {
      return { ok: false, status: 400, error: 'attachmentText must be a string.' };
    }
    if (obj.attachmentText.length > AI_REQUEST_LIMITS.maxAttachmentChars) {
      return {
        ok: false,
        status: 413,
        error: `attachmentText exceeds maximum length of ${AI_REQUEST_LIMITS.maxAttachmentChars} characters.`,
      };
    }
    attachmentText = obj.attachmentText;
  }

  let chartContext = '';
  if (obj.chartContext !== undefined && obj.chartContext !== null) {
    if (typeof obj.chartContext !== 'string') {
      return { ok: false, status: 400, error: 'chartContext must be a string.' };
    }
    chartContext =
      obj.chartContext.length > AI_REQUEST_LIMITS.maxChartContextChars
        ? obj.chartContext.slice(0, AI_REQUEST_LIMITS.maxChartContextChars)
        : obj.chartContext;
  }

  if (obj.quantReport !== undefined && obj.quantReport !== null && typeof obj.quantReport !== 'object') {
    return { ok: false, status: 400, error: 'quantReport must be a JSON object when provided.' };
  }

  const conversationId =
    typeof obj.conversationId === 'string' && obj.conversationId.trim()
      ? obj.conversationId.trim().slice(0, 120)
      : undefined;
  const requestId =
    typeof obj.requestId === 'string' && obj.requestId.trim()
      ? obj.requestId.trim().slice(0, 120)
      : undefined;
  const assistantMessageId =
    typeof obj.assistantMessageId === 'string' && obj.assistantMessageId.trim()
      ? obj.assistantMessageId.trim().slice(0, 120)
      : undefined;

  const stripUnsafeKeysDeep = (val: unknown, depth = 0): unknown => {
    if (depth > 8 || val === null || typeof val !== 'object') return val;
    if (Array.isArray(val)) return val.map((item) => stripUnsafeKeysDeep(item, depth + 1));
    const clean: Record<string, unknown> = {};
    for (const k of Object.keys(val as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      clean[k] = stripUnsafeKeysDeep((val as Record<string, unknown>)[k], depth + 1);
    }
    return clean;
  };

  let conversationMemory: Record<string, unknown> | null = null;
  if (obj.conversationMemory !== undefined && obj.conversationMemory !== null) {
    if (typeof obj.conversationMemory !== 'object' || Array.isArray(obj.conversationMemory)) {
      return { ok: false, status: 400, error: 'conversationMemory must be a JSON object.' };
    }
    try {
      const sanitized = stripUnsafeKeysDeep(obj.conversationMemory) as Record<string, unknown>;
      const encoded = JSON.stringify(sanitized);
      if (encoded.length <= AI_REQUEST_LIMITS.maxMemoryChars) {
        conversationMemory = sanitized;
      } else {
        conversationMemory = { summary: encoded.slice(0, AI_REQUEST_LIMITS.maxMemoryChars - 20) };
      }
    } catch {
      return { ok: false, status: 400, error: 'conversationMemory could not be serialized.' };
    }
  }

  let toolResults: ToolResultInput[] | undefined;
  if (obj.toolResults !== undefined) {
    if (!Array.isArray(obj.toolResults)) {
      return { ok: false, status: 400, error: 'toolResults must be an array.' };
    }
    if (obj.toolResults.length > AI_REQUEST_LIMITS.maxToolResultsPerTurn) {
      return { ok: false, status: 413, error: 'toolResults exceeds per-turn limit.' };
    }
    toolResults = [];
    const seenCallIds = new Set<string>();
    for (let i = 0; i < obj.toolResults.length; i++) {
      const tr = obj.toolResults[i];
      if (!tr || typeof tr !== 'object' || Array.isArray(tr)) {
        return { ok: false, status: 400, error: `toolResults[${i}] must be an object.` };
      }
      const rec = tr as Record<string, unknown>;
      if (typeof rec.callId !== 'string' || !rec.callId.trim() || typeof rec.name !== 'string' || !rec.name.trim()) {
        return { ok: false, status: 400, error: `toolResults[${i}] requires callId and name strings.` };
      }
      const cleanCallId = rec.callId.trim().slice(0, 120);
      if (seenCallIds.has(cleanCallId)) {
        return {
          ok: false,
          status: 400,
          error: `Duplicate toolResults entry for callId "${cleanCallId}".`,
        };
      }
      seenCallIds.add(cleanCallId);
      toolResults.push({
        callId: cleanCallId,
        name: rec.name.trim().slice(0, 80),
        status: typeof rec.status === 'string' ? rec.status : 'applied',
        ok: Boolean(rec.ok),
        summary: typeof rec.summary === 'string' ? rec.summary.slice(0, 800) : '',
        result:
          rec.result && typeof rec.result === 'object' && !Array.isArray(rec.result)
            ? (rec.result as Record<string, unknown>)
            : {},
      });
    }
  }

  let priorInteractionSteps: Array<Record<string, unknown>> | undefined;
  if (obj.priorInteractionSteps !== undefined) {
    if (!Array.isArray(obj.priorInteractionSteps)) {
      return { ok: false, status: 400, error: 'priorInteractionSteps must be an array.' };
    }
    if (obj.priorInteractionSteps.length > AI_REQUEST_LIMITS.maxPriorSteps) {
      return { ok: false, status: 413, error: 'priorInteractionSteps exceeds maximum step limit.' };
    }
    priorInteractionSteps = obj.priorInteractionSteps.filter(
      (s): s is Record<string, unknown> => Boolean(s && typeof s === 'object' && !Array.isArray(s))
    );
  }

  let completedActionIds: string[] | undefined;
  if (obj.completedActionIds !== undefined) {
    if (!Array.isArray(obj.completedActionIds)) {
      return { ok: false, status: 400, error: 'completedActionIds must be an array.' };
    }
    completedActionIds = obj.completedActionIds
      .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      .slice(-64);
  }

  let voiceTurnContext: Record<string, unknown> | null = null;
  if (obj.voiceTurnContext !== undefined && obj.voiceTurnContext !== null) {
    if (typeof obj.voiceTurnContext !== 'object' || Array.isArray(obj.voiceTurnContext)) {
      return { ok: false, status: 400, error: 'voiceTurnContext must be a JSON object.' };
    }
    const rawVtc = obj.voiceTurnContext as Record<string, unknown>;
    const modality = rawVtc.inputModality === 'voice_transcript' ? 'voice_transcript' : 'text';
    const cleanVtc: Record<string, unknown> = { inputModality: modality };
    if (typeof rawVtc.locale === 'string' && rawVtc.locale.trim()) {
      cleanVtc.locale = rawVtc.locale.trim().slice(0, 24);
    }
    if (typeof rawVtc.transcriptConfidence === 'number' && Number.isFinite(rawVtc.transcriptConfidence)) {
      cleanVtc.transcriptConfidence = Math.min(1, Math.max(0, rawVtc.transcriptConfidence));
    }
    if (typeof rawVtc.bargeInInterrupted === 'boolean') {
      cleanVtc.bargeInInterrupted = rawVtc.bargeInInterrupted;
    }
    if (rawVtc.spokenResponseStyle === 'concise' || rawVtc.spokenResponseStyle === 'detailed') {
      cleanVtc.spokenResponseStyle = rawVtc.spokenResponseStyle;
    }
    voiceTurnContext = cleanVtc;
  }

  return {
    ok: true,
    value: {
      prompt,
      requestedModel,
      history,
      chartContext,
      attachmentText,
      quantReport: obj.quantReport ?? null,
      ...(obj.chartEvidenceSnapshot !== undefined
        ? { chartEvidenceSnapshot: obj.chartEvidenceSnapshot }
        : {}),
      ...(obj.previousChartEvidenceSnapshot !== undefined
        ? { previousChartEvidenceSnapshot: obj.previousChartEvidenceSnapshot }
        : {}),
      conversationId,
      requestId,
      assistantMessageId,
      conversationMemory,
      toolResults,
      priorInteractionSteps,
      completedActionIds,
      voiceTurnContext,
    },
  };
}
