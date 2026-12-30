import { classifyUserIntent, isActionIntent } from './aiTools.ts';
import {
  type GeminiAuthDiagnostics,
  GEMINI_AUTH_FAILURE_MESSAGE,
  MISSING_GEMINI_CREDENTIAL_MESSAGE,
  sanitizeGeminiDiagnosticText,
} from './geminiAuth.ts';

export interface ConnectedAiModel {
  id: string;
  label: string;
  shortLabel: string;
  provider: string;
  tier: 'reasoning' | 'balanced' | 'fast';
  badge: string;
  description: string;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  connected: boolean;
}

export const SUPPORTED_GEMINI_MODELS: Array<Omit<ConnectedAiModel, 'connected'>> = [
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    shortLabel: 'Gemini 4H',
    provider: 'Google Gemini',
    tier: 'reasoning',
    badge: 'REASONING',
    description: 'Deep quantitative reasoning, multi-timeframe structure, backtests & strategy synthesis',
    thinkingLevel: 'high',
  },
  {
    id: 'gemini-helium',
    label: 'Gemini 4 Flash (Helium)',
    shortLabel: 'Gemini Helium',
    provider: 'Google Gemini',
    tier: 'balanced',
    badge: 'FAST',
    description: 'Low-latency chart scans, indicator alignment, order-flow & alert evaluation',
    thinkingLevel: 'low',
  },
  {
    id: 'gemini-flash-latest',
    label: 'Gemini Flash Latest',
    shortLabel: 'Flash Latest',
    provider: 'Google Gemini',
    tier: 'fast',
    badge: 'FLASH',
    description: 'Fast lightweight lookups, telemetry checks, & resilient free-tier quota failover',
    thinkingLevel: 'low',
  },
];

export const APPROVED_FREE_TIER_MODEL_IDS = new Set(
  SUPPORTED_GEMINI_MODELS.map((m) => m.id)
);

export const BLOCKED_OR_DEPRECATED = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
  'gemini-2.0-flash',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-4-argon',
  'gemini-3-pro-image',
  'gemini-nano-banana-3',
  'gemini-3.1-flash-lite-image',
  'gemini-omni-1.2-flash',
  'genie-4',
  'lyria-4',
  'lyria-3.5',
  'lyria-3-clip-preview',
]);

export interface ModelListClient {
  models: {
    list: (args: {
      config: { pageSize: number; abortSignal?: AbortSignal };
    }) => Promise<AsyncIterable<{ name?: string }>>;
  };
}

export interface ModelDiscoveryResult {
  models: ConnectedAiModel[];
  error: string | null;
  aborted?: boolean;
  diagnostics?: GeminiAuthDiagnostics;
}

function isAbortLikeError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  return name === 'AbortError' || name === 'TimeoutError';
}

/**
 * Verifies which supported MEVO models are actually reported by the Gemini API.
 * Never marks unmatched or missing models as connected.
 * Propagates `signal` to `client.models.list({ config: { pageSize, abortSignal } })`
 * and stops paginated iteration immediately if aborted.
 */
export async function probeSupportedGeminiModels(
  client: ModelListClient | null,
  maxInspect = 120,
  signal?: AbortSignal,
  authDiagnostics?: Omit<GeminiAuthDiagnostics, 'modelDiscoveryOk'>
): Promise<ModelDiscoveryResult> {
  if (!client) {
    return {
      models: [],
      error: MISSING_GEMINI_CREDENTIAL_MESSAGE,
      diagnostics: {
        credentialDetected: authDiagnostics?.credentialDetected ?? false,
        credentialSource: authDiagnostics?.credentialSource ?? null,
        clientInitialized: false,
        modelDiscoveryOk: false,
      },
    };
  }

  const baseDiagnostics: Omit<GeminiAuthDiagnostics, 'modelDiscoveryOk'> = {
    credentialDetected: authDiagnostics?.credentialDetected ?? true,
    credentialSource: authDiagnostics?.credentialSource ?? null,
    clientInitialized: authDiagnostics?.clientInitialized ?? true,
  };

  if (signal?.aborted) {
    return {
      models: [],
      error: 'Model discovery aborted.',
      aborted: true,
      diagnostics: { ...baseDiagnostics, modelDiscoveryOk: false },
    };
  }

  try {
    const discoveredIds = new Set<string>();
    const pager = await client.models.list({
      config: {
        pageSize: 50,
        ...(signal ? { abortSignal: signal } : {}),
      },
    });
    if (signal?.aborted) {
      return {
        models: [],
        error: 'Model discovery aborted.',
        aborted: true,
        diagnostics: { ...baseDiagnostics, modelDiscoveryOk: false },
      };
    }

    let count = 0;
    for await (const m of pager) {
      if (signal?.aborted) {
        return {
          models: [],
          error: 'Model discovery aborted.',
          aborted: true,
          diagnostics: { ...baseDiagnostics, modelDiscoveryOk: false },
        };
      }
      const rawName = (m.name || '').replace(/^models\//, '').trim();
      if (rawName && !BLOCKED_OR_DEPRECATED.has(rawName)) {
        discoveredIds.add(rawName);
      }
      if (++count >= maxInspect) break;
    }

    if (signal?.aborted) {
      return {
        models: [],
        error: 'Model discovery aborted.',
        aborted: true,
        diagnostics: { ...baseDiagnostics, modelDiscoveryOk: false },
      };
    }

    if (discoveredIds.size === 0) {
      return {
        models: [],
        error: 'Gemini model list returned no active models for the configured server credential.',
        diagnostics: { ...baseDiagnostics, modelDiscoveryOk: false },
      };
    }

    const verified = SUPPORTED_GEMINI_MODELS.filter(
      (def) =>
        APPROVED_FREE_TIER_MODEL_IDS.has(def.id) &&
        !BLOCKED_OR_DEPRECATED.has(def.id) &&
        discoveredIds.has(def.id)
    ).map((def) => ({
      ...def,
      connected: true,
    }));

    if (verified.length === 0) {
      return {
        models: [],
        error: `None of the supported MEVO models (${SUPPORTED_GEMINI_MODELS.map((m) => m.id).join(', ')}) were reported as available by the Gemini endpoint.`,
        diagnostics: { ...baseDiagnostics, modelDiscoveryOk: false },
      };
    }

    return {
      models: verified,
      error: null,
      diagnostics: { ...baseDiagnostics, modelDiscoveryOk: true },
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Unable to query connected AI models.';
    const msg = sanitizeGeminiDiagnosticText(rawMsg);
    if (signal?.aborted || isAbortLikeError(err)) {
      return {
        models: [],
        error: msg,
        aborted: true,
        diagnostics: { ...baseDiagnostics, modelDiscoveryOk: false },
      };
    }
    return {
      models: [],
      error: msg,
      diagnostics: { ...baseDiagnostics, modelDiscoveryOk: false },
    };
  }
}

export interface ModelDiscoveryCacheOptions {
  createClient: () => ModelListClient | null;
  createClientWithDiagnostics?: () => {
    client: ModelListClient | null;
    diagnostics: Omit<GeminiAuthDiagnostics, 'modelDiscoveryOk'>;
  };
  ttlMs?: number;
  maxInspect?: number;
  now?: () => number;
}

export interface ModelDiscoveryCache {
  discover: (force?: boolean, signal?: AbortSignal) => Promise<ModelDiscoveryResult>;
  getSnapshot: () => {
    ts: number;
    models: ConnectedAiModel[];
    error: string | null;
    diagnostics?: GeminiAuthDiagnostics;
  } | null;
}

/**
 * Caches Gemini model discovery results for `ttlMs`, ensuring aborted or timed-out
 * discovery requests never poison or overwrite the cache.
 */
export function createModelDiscoveryCache(options: ModelDiscoveryCacheOptions): ModelDiscoveryCache {
  const ttlMs = options.ttlMs ?? 45_000;
  const maxInspect = options.maxInspect ?? 120;
  const nowFn = options.now ?? (() => Date.now());
  let cached: {
    ts: number;
    models: ConnectedAiModel[];
    error: string | null;
    diagnostics?: GeminiAuthDiagnostics;
  } | null = null;

  return {
    async discover(force = false, signal?: AbortSignal): Promise<ModelDiscoveryResult> {
      if (signal?.aborted) {
        return { models: [], error: 'Model discovery aborted.', aborted: true };
      }
      if (!force && cached && nowFn() - cached.ts < ttlMs) {
        return { models: cached.models, error: cached.error, diagnostics: cached.diagnostics };
      }

      const resolved = options.createClientWithDiagnostics
        ? options.createClientWithDiagnostics()
        : { client: options.createClient(), diagnostics: undefined };
      const result = await probeSupportedGeminiModels(
        resolved.client,
        maxInspect,
        signal,
        resolved.diagnostics
      );

      // Only cache real upstream probe results (never poison cache when aborted or when key is missing).
      if (resolved.client && !result.aborted && !signal?.aborted) {
        cached = {
          ts: nowFn(),
          models: result.models,
          error: result.error,
          diagnostics: result.diagnostics,
        };
      }

      return result;
    },
    getSnapshot() {
      return cached
        ? {
            ts: cached.ts,
            models: [...cached.models],
            error: cached.error,
            ...(cached.diagnostics ? { diagnostics: { ...cached.diagnostics } } : {}),
          }
        : null;
    },
  };
}

export type GeminiErrorCategory =
  | 'quota_exhausted'
  | 'rate_limit'
  | 'context_overflow'
  | 'invalid_model'
  | 'auth_failure'
  | 'network_error'
  | 'tool_call_error'
  | 'generation_timeout'
  | 'unsupported_capability'
  | 'unknown';

export interface ClassifiedGeminiError {
  category: GeminiErrorCategory;
  retryable: boolean;
  failoverEligible: boolean;
  statusHint: number;
  summary: string;
}

export function classifyGeminiError(err: unknown): ClassifiedGeminiError {
  const raw = sanitizeGeminiDiagnosticText(
    err instanceof Error ? err.message : String(err || 'Unknown AI service error')
  );
  const lower = raw.toLowerCase();
  const status = (err && typeof err === 'object' ? (err as { status?: number }).status : undefined) ?? 0;

  if (
    status === 401 ||
    status === 403 ||
    /api_key_invalid|permission_denied|unauthorized|forbidden|invalid api key/i.test(raw)
  ) {
    return {
      category: 'auth_failure',
      retryable: false,
      failoverEligible: false,
      statusHint: 403,
      summary: GEMINI_AUTH_FAILURE_MESSAGE,
    };
  }

  if (/quota|resource_exhausted|daily limit|billing|insufficient quota/i.test(lower)) {
    return {
      category: 'quota_exhausted',
      retryable: false,
      failoverEligible: true,
      statusHint: 429,
      summary: 'Quota exhausted on the selected Gemini model.',
    };
  }

  if (status === 429 || /rate limit|too many requests|throttl/i.test(lower)) {
    return {
      category: 'rate_limit',
      retryable: true,
      failoverEligible: true,
      statusHint: 429,
      summary: 'Rate limit reached on the selected Gemini model.',
    };
  }

  if (/context.*length|token limit|too many tokens|maximum context|payload too large/i.test(lower) || status === 413) {
    return {
      category: 'context_overflow',
      retryable: false,
      failoverEligible: false,
      statusHint: 413,
      summary: 'Request context exceeded the model input limit.',
    };
  }

  if (status === 404 || /not_found|model.*not found|unknown model|deprecated model/i.test(lower)) {
    return {
      category: 'invalid_model',
      retryable: false,
      failoverEligible: true,
      statusHint: 404,
      summary: 'Selected model was unavailable or not found on the Gemini endpoint.',
    };
  }

  if (/timed out|timeout|aborted due to timeout/i.test(lower) || status === 504) {
    return {
      category: 'generation_timeout',
      retryable: true,
      failoverEligible: true,
      statusHint: 504,
      summary: 'Gemini model generation timed out.',
    };
  }

  if (
    /econnreset|etimedout|enotfound|fetch failed|network|socket hang up|service unavailable|bad gateway/i.test(lower) ||
    status === 502 ||
    status === 503
  ) {
    return {
      category: 'network_error',
      retryable: true,
      failoverEligible: true,
      statusHint: status >= 500 ? status : 503,
      summary: 'Transient Gemini network or service error.',
    };
  }

  if (/tool|function_call|function declaration|schema/i.test(lower) && (status === 400 || lower.includes('invalid'))) {
    return {
      category: 'unsupported_capability',
      retryable: false,
      failoverEligible: false,
      statusHint: 400,
      summary: 'Tool schema or capability rejected by model.',
    };
  }

  if (/malformed tool|tool execution|invalid tool/i.test(lower)) {
    return {
      category: 'tool_call_error',
      retryable: false,
      failoverEligible: false,
      statusHint: 400,
      summary: raw,
    };
  }

  return {
    category: 'unknown',
    retryable: false,
    failoverEligible: false,
    statusHint: status >= 400 ? status : 500,
    summary: raw,
  };
}

interface BreakerEntry {
  failures: number;
  openUntilMs: number;
  lastCategory: GeminiErrorCategory;
}

export class ModelCircuitBreaker {
  private readonly entries = new Map<string, BreakerEntry>();
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly nowFn: () => number;

  constructor(opts?: { failureThreshold?: number; cooldownMs?: number; now?: () => number }) {
    this.failureThreshold = opts?.failureThreshold ?? 2;
    this.cooldownMs = opts?.cooldownMs ?? 60_000;
    this.nowFn = opts?.now ?? (() => Date.now());
  }

  isOpen(modelId: string): boolean {
    const entry = this.entries.get(modelId);
    if (!entry) return false;
    if (this.nowFn() >= entry.openUntilMs) {
      this.entries.delete(modelId);
      return false;
    }
    return entry.openUntilMs > this.nowFn();
  }

  isQuotaBlocked(modelId: string): boolean {
    if (!this.isOpen(modelId)) return false;
    return this.entries.get(modelId)?.lastCategory === 'quota_exhausted';
  }

  recordFailure(modelId: string, category: GeminiErrorCategory): void {
    const now = this.nowFn();
    const prev = this.entries.get(modelId);
    const failures = (prev?.failures ?? 0) + 1;
    // Open immediately on quota_exhausted or invalid_model; open after threshold on rate/network/timeout
    const shouldOpen =
      category === 'quota_exhausted' ||
      category === 'invalid_model' ||
      failures >= this.failureThreshold;
    const cooldown =
      category === 'quota_exhausted' ? Math.max(this.cooldownMs, 120_000) : this.cooldownMs;
    this.entries.set(modelId, {
      failures,
      openUntilMs: shouldOpen ? now + cooldown : 0,
      lastCategory: category,
    });
  }

  recordSuccess(modelId: string): void {
    this.entries.delete(modelId);
  }

  getSnapshot(): Record<string, BreakerEntry> {
    const out: Record<string, BreakerEntry> = {};
    for (const [k, v] of this.entries.entries()) {
      out[k] = { ...v };
    }
    return out;
  }
}

export function selectOptimumModel(
  prompt: string,
  connectedModels: ConnectedAiModel[],
  hasAttachment: boolean,
  historyCount: number,
  circuitBreaker?: ModelCircuitBreaker
): { model: ConnectedAiModel; reason: string } | null {
  const allAvailable = connectedModels.filter(
    (m) =>
      m.connected &&
      APPROVED_FREE_TIER_MODEL_IDS.has(m.id) &&
      !BLOCKED_OR_DEPRECATED.has(m.id)
  );
  if (!allAvailable.length) return null;

  // Never send requests to models whose free-tier quota is already known exhausted.
  const nonQuotaExhausted = circuitBreaker
    ? allAvailable.filter((m) => !circuitBreaker.isQuotaBlocked(m.id))
    : allAvailable;
  if (!nonQuotaExhausted.length) return null;

  const healthy = circuitBreaker
    ? nonQuotaExhausted.filter((m) => !circuitBreaker.isOpen(m.id))
    : nonQuotaExhausted;
  const pool = healthy.length > 0 ? healthy : nonQuotaExhausted;

  const ql = prompt.toLowerCase();
  const byId = (id: string) => pool.find((m) => m.id === id);
  const intent = classifyUserIntent(prompt, hasAttachment);

  // Ordinary chart commands -> Gemini 4 Flash (Helium) with Gemini Flash Latest fallback.
  if (!hasAttachment && isActionIntent(intent)) {
    const preferred = byId('gemini-helium') || byId('gemini-flash-latest') || pool[0];
    return {
      model: preferred,
      reason: 'Chart command routed to Gemini 4 Flash (Helium)',
    };
  }

  const needsDeepQuant =
    hasAttachment ||
    prompt.length > 95 ||
    historyCount >= 6 ||
    intent === 'script_or_strategy' ||
    /\b(backtest|strategy|test strategy|blueprint|structure|bos|multi-timeframe|mtf|order flow|cvd|poc|divergence|pine|drawdown|risk|sharpe|volatility|sigma|stress-test|plan)\b/i.test(
      ql
    );

  const isUltraShortLookup =
    !hasAttachment &&
    prompt.length <= 36 &&
    !/\b(backtest|strategy|structure|scan|analyze|ema|rsi|atr|alert|volume|footprint)\b/i.test(ql);

  // Deep quantitative reasoning, complex strategy questions, and substantial research -> Gemini 4 Hydrogen.
  if (needsDeepQuant) {
    const preferred =
      byId('gemini-4-hydrogen') || byId('gemini-helium') || byId('gemini-flash-latest') || pool[0];
    return {
      model: preferred,
      reason: hasAttachment
        ? 'Attached dataset/context routed to Gemini 4 Hydrogen reasoning'
        : 'Strategy, structure, or multi-factor analysis routed to Gemini 4 Hydrogen',
    };
  }

  // Short, lightweight questions -> Gemini Flash Latest.
  if (isUltraShortLookup) {
    const preferred = byId('gemini-flash-latest') || byId('gemini-helium') || pool[0];
    return {
      model: preferred,
      reason: 'Short lookup routed to Gemini Flash Latest',
    };
  }

  // Ordinary chart analysis -> Gemini 4 Flash (Helium).
  const preferred = byId('gemini-helium') || byId('gemini-flash-latest') || pool[0];
  return {
    model: preferred,
    reason: 'Live desk scan & indicator check routed to Gemini 4 Flash (Helium)',
  };
}

export function selectFailoverModel(
  failedModelId: string,
  classified: ClassifiedGeminiError,
  connectedModels: ConnectedAiModel[],
  circuitBreaker?: ModelCircuitBreaker
): { model: ConnectedAiModel; reason: string } | null {
  if (!classified.failoverEligible) return null;

  const candidates = connectedModels.filter(
    (m) =>
      m.connected &&
      APPROVED_FREE_TIER_MODEL_IDS.has(m.id) &&
      !BLOCKED_OR_DEPRECATED.has(m.id) &&
      m.id !== failedModelId &&
      (!circuitBreaker || (!circuitBreaker.isOpen(m.id) && !circuitBreaker.isQuotaBlocked(m.id)))
  );
  if (!candidates.length) return null;

  // Prefer verified Gemini Flash Latest fallback cleanly before other connected free-tier models
  const flashLatestFallback = candidates.find((m) => m.id === 'gemini-flash-latest');
  if (flashLatestFallback) {
    return {
      model: flashLatestFallback,
      reason: `Automatic failover to Gemini Flash Latest (${classified.category})`,
    };
  }

  const heliumFallback = candidates.find((m) => m.id === 'gemini-helium');
  if (heliumFallback) {
    return {
      model: heliumFallback,
      reason: `Automatic failover to ${heliumFallback.label} (${classified.category})`,
    };
  }

  return {
    model: candidates[0],
    reason: `Automatic failover to ${candidates[0].label} (${classified.category})`,
  };
}

export interface ReducedReportResult {
  json: string;
  reduced: boolean;
  omittedFields: string[];
}

/**
 * Safely reduces a quantitative report so serialized output is ALWAYS valid JSON
 * within `maxBytes`, preserving core data quality, provenance, structure, stats,
 * volume profile, TPO, backtest summary, and validation challenges.
 */
export function reduceQuantReport(report: unknown, maxBytes = 14_000): ReducedReportResult {
  if (report === null || report === undefined) {
    return { json: '', reduced: false, omittedFields: [] };
  }

  const trySerialize = (val: unknown): string | null => {
    try {
      const s = JSON.stringify(val);
      return Buffer.byteLength(s, 'utf8') <= maxBytes ? s : null;
    } catch {
      return null;
    }
  };

  const full = trySerialize(report);
  if (full !== null) {
    return { json: full, reduced: false, omittedFields: [] };
  }

  if (typeof report !== 'object' || Array.isArray(report)) {
    const fallback = {
      _reduction: { reduced: true, omittedFields: ['root'], reason: `Payload exceeded ${maxBytes} bytes` },
    };
    return { json: JSON.stringify(fallback), reduced: true, omittedFields: ['root'] };
  }

  const src = report as Record<string, unknown>;
  const omitted: string[] = [];
  const clone: Record<string, unknown> = { ...src };

  const stampReduction = () => {
    clone._reduction = {
      reduced: true,
      omittedFields: Array.from(new Set(omitted)),
      maxBytes,
    };
  };

  // Stage 1: Trim dense histogram bins in volumeProfile while keeping POC/VAH/VAL/totals
  if (clone.volumeProfile && typeof clone.volumeProfile === 'object') {
    const vp = { ...(clone.volumeProfile as Record<string, unknown>) };
    if ('bins' in vp) {
      delete vp.bins;
      omitted.push('volumeProfile.bins');
      clone.volumeProfile = vp;
      stampReduction();
      const s = trySerialize(clone);
      if (s !== null) return { json: s, reduced: true, omittedFields: Array.from(new Set(omitted)) };
    }
  }

  // Stage 2: Trim historical structure arrays to most recent confirmed entries
  if (clone.structure && typeof clone.structure === 'object') {
    const st = { ...(clone.structure as Record<string, unknown>) };
    for (const [k, cap] of [
      ['swings', 12],
      ['events', 10],
      ['zones', 6],
      ['fvgs', 5],
      ['orderBlocks', 4],
    ] as const) {
      if (Array.isArray(st[k]) && st[k].length > cap) {
        st[k] = st[k].slice(-cap);
        omitted.push(`structure.${k} (trimmed to last ${cap})`);
      }
    }
    clone.structure = st;
    stampReduction();
    const s = trySerialize(clone);
    if (s !== null) return { json: s, reduced: true, omittedFields: Array.from(new Set(omitted)) };
  }

  // Stage 3: Trim dataQuality gapIntervals & specialist verbose text
  if (clone.dataQuality && typeof clone.dataQuality === 'object') {
    const dq = { ...(clone.dataQuality as Record<string, unknown>) };
    if (dq.integrityAudit && typeof dq.integrityAudit === 'object') {
      const ia = { ...(dq.integrityAudit as Record<string, unknown>) };
      if (Array.isArray(ia.gapIntervals) && ia.gapIntervals.length > 5) {
        ia.gapIntervals = ia.gapIntervals.slice(-5);
        omitted.push('dataQuality.integrityAudit.gapIntervals (trimmed to last 5)');
      }
      dq.integrityAudit = ia;
      clone.dataQuality = dq;
    }
    stampReduction();
    const s = trySerialize(clone);
    if (s !== null) return { json: s, reduced: true, omittedFields: Array.from(new Set(omitted)) };
  }

  // Stage 4: Drop detailed specialist findings arrays while preserving statuses & metrics
  if (Array.isArray(clone.specialists)) {
    clone.specialists = clone.specialists.map((sp) => {
      if (!sp || typeof sp !== 'object') return sp;
      const obj = sp as Record<string, unknown>;
      return {
        agent: obj.agent,
        status: obj.status,
        metrics: obj.metrics,
      };
    });
    omitted.push('specialists[].findings');
    stampReduction();
    const s = trySerialize(clone);
    if (s !== null) return { json: s, reduced: true, omittedFields: Array.from(new Set(omitted)) };
  }

  // Stage 5: Compact backtest folds & structure lists while preserving key summary metrics
  if (clone.backtest && typeof clone.backtest === 'object') {
    const bt = { ...(clone.backtest as Record<string, unknown>) };
    if (Array.isArray(bt.walkForwardWindows)) {
      bt.walkForwardWindowsCount = bt.walkForwardWindows.length;
      delete bt.walkForwardWindows;
      omitted.push('backtest.walkForwardWindows');
    }
    if (Array.isArray(bt.parameterSweep)) {
      delete bt.parameterSweep;
      omitted.push('backtest.parameterSweep');
    }
    clone.backtest = bt;
    stampReduction();
    const s = trySerialize(clone);
    if (s !== null) return { json: s, reduced: true, omittedFields: Array.from(new Set(omitted)) };
  }

  // Stage 6: Compact structure arrays down to counts + regime + latest event
  if (clone.structure && typeof clone.structure === 'object') {
    const st = clone.structure as Record<string, unknown>;
    clone.structure = {
      regime: st.regime,
      compressionRatio: st.compressionRatio,
      mtfConfluence: st.mtfConfluence,
      counts: {
        swings: Array.isArray(st.swings) ? st.swings.length : 0,
        events: Array.isArray(st.events) ? st.events.length : 0,
        fvgs: Array.isArray(st.fvgs) ? st.fvgs.length : 0,
        orderBlocks: Array.isArray(st.orderBlocks) ? st.orderBlocks.length : 0,
        zones: Array.isArray(st.zones) ? st.zones.length : 0,
      },
      latestEvent: Array.isArray(st.events) && st.events.length > 0 ? st.events[st.events.length - 1] : null,
    };
    omitted.push('structure detail arrays');
    stampReduction();
    const s = trySerialize(clone);
    if (s !== null) return { json: s, reduced: true, omittedFields: Array.from(new Set(omitted)) };
  }

  // Stage 7: Minimal guaranteed-valid summary
  const minimal = {
    symbol: src.symbol ?? null,
    timeframe: src.timeframe ?? null,
    marketType: src.marketType ?? null,
    sampleBars: src.sampleBars ?? null,
    dataQuality:
      src.dataQuality && typeof src.dataQuality === 'object'
        ? {
            volumeProvenance: (src.dataQuality as Record<string, unknown>).volumeProvenance,
            missingBarsDetected: (src.dataQuality as Record<string, unknown>).missingBarsDetected,
            incompleteTrailingBar: (src.dataQuality as Record<string, unknown>).incompleteTrailingBar,
            volumeClass: ((src.dataQuality as Record<string, unknown>).integrityAudit as Record<string, unknown> | undefined)
              ?.volumeClass,
          }
        : null,
    validationChallenges: Array.isArray(src.validationChallenges) ? src.validationChallenges.slice(0, 6) : [],
    _reduction: {
      reduced: true,
      omittedFields: [...Array.from(new Set(omitted)), 'remaining detail fields'],
      maxBytes,
    },
  };
  const minStr = trySerialize(minimal);
  if (minStr !== null) {
    return {
      json: minStr,
      reduced: true,
      omittedFields: minimal._reduction.omittedFields,
    };
  }

  const ultraMinimal = JSON.stringify({
    symbol: typeof src.symbol === 'string' ? src.symbol.slice(0, 32) : null,
    timeframe: typeof src.timeframe === 'string' ? src.timeframe.slice(0, 16) : null,
    _reduction: { reduced: true, omittedFields: ['all optional fields'], maxBytes },
  });
  return { json: ultraMinimal, reduced: true, omittedFields: ['all optional fields'] };
}
