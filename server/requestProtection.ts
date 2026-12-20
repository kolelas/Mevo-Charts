import type { Request, Response, NextFunction } from 'express';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAtMs: number;
  retryAfterSec: number;
}

/**
 * Storage contract for per-client rate limiting.
 * Default `InMemoryRateLimitStore` protects a single Node.js process;
 * for multi-instance deployments inject a shared external store (e.g. Redis).
 */
export interface RateLimitStore {
  hit(key: string, windowMs: number, maxRequests: number, nowMs?: number): RateLimitResult;
  readonly scope: 'single-instance-memory' | 'shared-external';
}

export class InMemoryRateLimitStore implements RateLimitStore {
  readonly scope = 'single-instance-memory' as const;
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
  return (req: Request, res: Response, next: NextFunction): void => {
    const client = getClientIdentifier(req);
    const result = store.hit(`${opts.name}:${client}`, opts.windowMs, opts.maxRequests);
    res.setHeader('X-RateLimit-Limit', String(opts.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));
    res.setHeader('X-RateLimit-Scope', store.scope);

    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      res.status(429).json({
        error: opts.message || `Rate limit exceeded for ${opts.name}. Retry in ${result.retryAfterSec}s.`,
        retryAfterSec: result.retryAfterSec,
      });
      return;
    }
    next();
  };
}

/**
 * Tracks active concurrent requests with single-release safety.
 */
export class ConcurrencyGuard {
  private globalActive = 0;
  private perClientActive = new Map<string, number>();

  constructor(
    private maxGlobal: number,
    private maxPerClient: number
  ) {}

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
    };
  }

  getStats(): { globalActive: number; activeClients: number } {
    return { globalActive: this.globalActive, activeClients: this.perClientActive.size };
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
  maxChartContextChars: 4_000,
} as const;

export interface ValidatedAiChatInput {
  prompt: string;
  requestedModel: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  chartContext: string;
  attachmentText: string;
  quantReport: unknown;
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
    if (obj.chartContext.length > AI_REQUEST_LIMITS.maxChartContextChars) {
      return {
        ok: false,
        status: 413,
        error: `chartContext exceeds maximum length of ${AI_REQUEST_LIMITS.maxChartContextChars} characters.`,
      };
    }
    chartContext = obj.chartContext;
  }

  if (obj.quantReport !== undefined && obj.quantReport !== null && typeof obj.quantReport !== 'object') {
    return { ok: false, status: 400, error: 'quantReport must be a JSON object when provided.' };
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
    },
  };
}
