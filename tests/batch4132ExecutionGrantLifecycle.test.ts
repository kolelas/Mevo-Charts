import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createAiChatHandler } from '../server/aiChatHandler';
import { type ConnectedAiModel, SUPPORTED_GEMINI_MODELS } from '../server/aiModels';
import {
  CLARIFICATION_EXECUTION_GRANT_TTL_MS,
  CLARIFICATION_REPLAY_DEPLOYMENT_LIMITATION,
  CLARIFICATION_REPLAY_MODE_ENV_VAR,
  CLARIFICATION_SECRET_ENV_VAR,
  createClarificationVerifyHandler,
  createExecutionVerifyHandler,
  createServerProcessId,
  InMemoryClarificationReplayStore,
  issueClarificationIntentGrant,
  MIN_SIGNING_SECRET_BYTES,
  RedisAtomicClarificationReplayStore,
  resolveReplayProtectionConfig,
  validateClarificationRuntimeConfig,
  validateClarificationSigningSecret,
  verifyAndConsumeExecutionGrant,
  verifyAndExchangeClarificationGrant,
  type AtomicRedisSetClient,
} from '../server/clarificationGrant';
import { ConcurrencyGuard } from '../server/requestProtection';
import {
  type ActionExecutionAdapters,
  type ActionExecutionItem,
  executeValidatedActionBatch,
  mintLocalFollowUpToken,
  type OverlayStateSnapshot,
} from '../src/engine/ai/actionExecutor';
import type { VerifiedExecutionCapability } from '../src/engine/ai/clarificationCapability';
import {
  verifyClarificationGrantWithServer,
  verifyExecutionGrantWithServer,
} from '../src/engine/ai/clarificationClient';
import {
  createEmptyConversationMemory,
  recordExecutionInMemory,
  resolveFollowUpWithMemory,
} from '../src/engine/ai/conversationMemory';
import { runIterativeAiTurn } from '../src/engine/ai/iterativeOrchestrator';
import {
  CLARIFICATION_TTL_MS,
  createActionAuthorizationContext,
  planSkillsForRequest,
  resolveEffectiveSkillTools,
  type ActionAuthorizationContext,
} from '../src/engine/ai/skills/index';
import { IND_CATALOG } from '../src/engine/indicators';
import type { Bar, ChartConfig, PendingClarification } from '../src/types/mevo';

async function withStubbedGlobalFetch<T>(
  stub: typeof fetch,
  run: () => Promise<T>
): Promise<T> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = stub;
  try {
    return await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}


const TEST_SECRET_32_PLUS = 'batch4132_test_only_hmac_signing_secret_48bytes!';
const TEST_CONNECTED_MODELS: ConnectedAiModel[] = SUPPORTED_GEMINI_MODELS.map((m) => ({
  ...m,
  connected: true,
}));

function makeMockBars(count = 60): Bar[] {
  const bars: Bar[] = [];
  const start = Date.UTC(2026, 0, 1);
  for (let i = 0; i < count; i++) {
    const c = 91_000 + i * 20;
    bars.push({
      t: start + i * 3600000,
      o: c - 10,
      h: c + 30,
      l: c - 30,
      c,
      v: 180,
      buyVol: 90,
      sellVol: 90,
      delta: 0,
      marketType: 'spot',
      volumeClass: 'ACTUAL_EXCHANGE_BASE',
      deltaProvenance: 'EXCHANGE_TAKER_BASE',
      hasVerifiedTakerDelta: true,
      baseAssetVolume: 180,
      takerBuyBaseVolume: 90,
    });
  }
  return bars;
}

function makeChartHarness() {
  let chart: ChartConfig = {
    id: 'chart_b4132',
    viewId: 'view_b4132',
    viewCount: 1,
    symbol: 'BTCUSDT',
    tf: '1h',
    type: 'candle',
    marketType: 'spot',
    indicators: [],
    drawings: [],
    logScale: false,
    autoScale: true,
    showFootprint: false,
  } as unknown as ChartConfig;

  let overlays: OverlayStateSnapshot = {
    showVP: false,
    showSessions: false,
    showDrawings: true,
    showEvents: false,
  };

  let indSeq = 1;
  const bars = makeMockBars();

  const adapters: ActionExecutionAdapters = {
    addIndicator: (indicatorId, opts) => {
      const meta = IND_CATALOG.find((x) => x.id === indicatorId);
      if (!meta) return;
      const canonicalUid = opts?.uid || `uid_b4132_${indSeq++}`;
      chart = {
        ...chart,
        indicators: [
          ...chart.indicators,
          {
            uid: canonicalUid,
            id: indicatorId,
            period: opts?.period ?? meta.period ?? 14,
            color: opts?.color ?? meta.color ?? '#2EC4B6',
            width: opts?.width ?? 1.5,
            visible: true,
          },
        ],
      };
    },
    updateIndicator: (uid, patch) => {
      chart = {
        ...chart,
        indicators: chart.indicators.map((ind) => (ind.uid === uid ? { ...ind, ...patch } : ind)),
      };
    },
    toggleIndicator: (uid, visible) => {
      chart = {
        ...chart,
        indicators: chart.indicators.map((ind) =>
          ind.uid === uid ? { ...ind, visible: visible ?? !ind.visible } : ind
        ),
      };
    },
    removeIndicator: (uid) => {
      chart = {
        ...chart,
        indicators: uid === 'all' ? [] : chart.indicators.filter((ind) => ind.uid !== uid),
      };
    },
    setOverlay: (k, enabled) => {
      if (k === 'autoScale') chart = { ...chart, autoScale: enabled ?? !chart.autoScale };
      else if (k === 'logScale') chart = { ...chart, logScale: enabled ?? !chart.logScale };
      else if (k === 'vp') overlays = { ...overlays, showVP: enabled ?? !overlays.showVP };
      else if (k === 'sessions')
        overlays = { ...overlays, showSessions: enabled ?? !overlays.showSessions };
      else if (k === 'drawings')
        overlays = { ...overlays, showDrawings: enabled ?? !overlays.showDrawings };
    },
    addDrawing: (d) => {
      chart = { ...chart, drawings: [...chart.drawings, d] };
    },
    removeDrawing: (target) => {
      const before = chart.drawings.length;
      if (target.drawingId !== undefined) {
        chart = { ...chart, drawings: chart.drawings.filter((d) => d.id !== target.drawingId) };
      }
      return chart.drawings.length < before;
    },
    deleteLastDrawing: () => {
      chart = { ...chart, drawings: chart.drawings.slice(0, -1) };
    },
    clearDrawings: (tool) => {
      chart = {
        ...chart,
        drawings: tool ? chart.drawings.filter((d) => d.tool !== tool) : [],
      };
    },
    changeSymbol: (s) => {
      chart = { ...chart, symbol: s };
    },
    changeTimeframe: (tf) => {
      chart = { ...chart, tf };
    },
    changeChartType: (t) => {
      chart = { ...chart, type: t };
    },
    controlReplay: () => true,
    openModule: () => undefined,
  };

  const snapshot = () => JSON.stringify({ chart, overlays });

  const runActionBatch = (
    items: ActionExecutionItem[],
    opts?: {
      approvedIds?: ReadonlySet<string>;
      autoApplyMode?: boolean;
      authorizationContext?: ActionAuthorizationContext | null;
      enforceAuthorization?: boolean;
      origin?: string;
      localFollowUpToken?: unknown;
      executionCapability?: VerifiedExecutionCapability | null;
    }
  ) =>
    executeValidatedActionBatch(
      items,
      {
        getChart: () => chart,
        getBars: () => bars,
        getOverlays: () => overlays,
        autoApply: opts?.autoApplyMode ?? false,
        approvedIds: opts?.approvedIds,
        authorizationContext: opts?.authorizationContext,
        enforceAuthorization: opts?.enforceAuthorization,
        origin: opts?.origin as never,
        localFollowUpToken: opts?.localFollowUpToken as never,
        executionCapability: opts?.executionCapability,
      },
      adapters
    );

  return {
    getChart: () => chart,
    getBars: () => bars,
    getOverlays: () => overlays,
    snapshot,
    adapters,
    runActionBatch,
  };
}

function makeRealAuthContext(params: {
  prompt: string;
  primaryIntent?: 'modify_indicator' | 'chart_action' | 'draw_object' | 'explain';
  requestedOperations?: string[];
  conversationId?: string;
  originatingRequestId?: string;
  originatingMessageId?: string;
  symbol?: string;
  timeframe?: string;
}) {
  const plan = planSkillsForRequest({
    prompt: params.prompt,
    semantic: {
      primaryIntent: params.primaryIntent ?? 'modify_indicator',
      requiresChartMutation: true,
      requiresToolCall: true,
      shouldClarify: true,
      ambiguousReferences: ['EMA'],
      targetObjects: ['EMA'],
      requestedOperations: params.requestedOperations ?? ['modify_indicator'],
      confidence: 0.85,
      reasoningSummary: 'Test skill plan for Batch 4.1.3.2.',
    },
  });
  const effectiveToolRes = resolveEffectiveSkillTools({
    plan,
    isReadOnlyQuestion: false,
    isClarificationTurn: true,
    isStrategyResearchTurn: false,
  });
  return createActionAuthorizationContext({
    plan,
    effectiveToolRes,
    effectiveToolMode: effectiveToolRes.toolMode,
    isReadOnlyQuestion: false,
    isClarificationTurn: true,
    isStrategyResearchTurn: false,
    conversationId: params.conversationId ?? 'conv_b4132',
    originatingRequestId: params.originatingRequestId ?? 'req_b4132_1',
    originatingMessageId: params.originatingMessageId ?? 'amsg_b4132_1',
    originatingChartSymbol: params.symbol ?? 'BTCUSDT',
    originatingChartTimeframe: params.timeframe ?? '1h',
  });
}

function tamperTokenPayload(token: string, mutate: (p: Record<string, unknown>) => void): string {
  const [bodyB64, sigB64] = token.split('.');
  const decoded = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8')) as Record<
    string,
    unknown
  >;
  mutate(decoded);
  const newBodyB64 = Buffer.from(JSON.stringify(decoded), 'utf8').toString('base64url');
  return `${newBodyB64}.${sigB64}`;
}

function createBridgedAiChatFetch(handler: ReturnType<typeof createAiChatHandler>): typeof fetch {
  return async (_url, init) => {
    const chunks: string[] = [];
    let statusCode = 200;
    const fakeReq = {
      headers: { 'content-type': 'application/json' },
      body: JSON.parse(String(init?.body || '{}')),
    };
    const fakeRes = {
      headersSent: false,
      writableEnded: false,
      status(code: number) {
        statusCode = code;
        return this;
      },
      setHeader() {
        this.headersSent = true;
      },
      json(body: unknown) {
        chunks.push(JSON.stringify(body));
        this.writableEnded = true;
        return this;
      },
      write(chunk: string) {
        chunks.push(chunk);
      },
      end() {
        this.writableEnded = true;
      },
      on() {
        return this;
      },
      off() {
        return this;
      },
    };
    await handler(fakeReq as never, fakeRes as never);
    return new Response(chunks.join(''), {
      status: statusCode,
      headers: { 'Content-Type': 'text/event-stream' },
    });
  };
}

function createBridgedJsonFetch(
  handler: ReturnType<typeof createClarificationVerifyHandler> | ReturnType<typeof createExecutionVerifyHandler>
): typeof fetch {
  return async (_url, init) => {
    let statusCode = 200;
    let bodyJson: unknown = null;
    const fakeReq = {
      headers: { 'content-type': 'application/json' },
      body: JSON.parse(String(init?.body || '{}')),
    };
    const fakeRes = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: unknown) {
        bodyJson = payload;
        return this;
      },
    };
    await handler(fakeReq as never, fakeRes as never);
    return new Response(JSON.stringify(bodyJson), {
      status: statusCode,
      headers: { 'Content-Type': 'application/json' },
    });
  };
}

/** In-memory fake Redis backend strictly implementing atomic `SET key value NX PX ttlMs`. */
function createFakeAtomicRedisBackend() {
  const keys = new Map<string, { value: string; expiresAt: number }>();
  const createClient = (): AtomicRedisSetClient => ({
    async set(key, value, nx, _px, ttlMs) {
      const now = Date.now();
      const existing = keys.get(key);
      if (existing && existing.expiresAt <= now) {
        keys.delete(key);
      }
      if (nx === 'NX' && keys.has(key)) {
        return null;
      }
      keys.set(key, { value, expiresAt: now + ttlMs });
      return 'OK';
    },
  });
  return { createClient, size: () => keys.size };
}

function makeSignedPending(params: {
  id?: string;
  operation: PendingClarification['operation'];
  candidates: PendingClarification['candidates'];
  pendingParameters?: Record<string, unknown>;
  primaryIntent?: 'modify_indicator' | 'chart_action' | 'draw_object';
  secret?: string | null;
  nowMs?: number;
  ttlMs?: number;
  replayStore?: InMemoryClarificationReplayStore;
  serverProcessId?: string | null;
}): PendingClarification {
  const id = params.id ?? 'clar_b4132_1';
  const authContext = makeRealAuthContext({
    prompt: `Perform ${params.operation}`,
    primaryIntent: params.primaryIntent ?? 'modify_indicator',
    requestedOperations: [params.operation],
  });
  const issued = issueClarificationIntentGrant({
    secret: params.secret === undefined ? TEST_SECRET_32_PLUS : params.secret,
    replayStore: params.replayStore,
    authContext,
    pendingClarificationId: id,
    operation: params.operation,
    candidates: params.candidates,
    pendingParameters: params.pendingParameters,
    conversationId: 'conv_b4132',
    originatingRequestId: 'req_b4132_1',
    originatingMessageId: 'amsg_b4132_1',
    chartSymbol: 'BTCUSDT',
    chartTimeframe: '1h',
    nowMs: params.nowMs,
    ttlMs: params.ttlMs,
    serverProcessId: params.serverProcessId,
  });
  const createdAtMs = params.nowMs ?? Date.now();
  return {
    id,
    conversationId: 'conv_b4132',
    originalInstruction: `Perform ${params.operation}`,
    question: 'Which item?',
    operation: params.operation,
    pendingParameters: params.pendingParameters,
    candidates: params.candidates,
    createdAtMs,
    expiresAtMs: issued.ok ? issued.expiresAtMs : createdAtMs + CLARIFICATION_TTL_MS,
    chartContext: { symbol: 'BTCUSDT', timeframe: '1h' },
    originatingRequestId: 'req_b4132_1',
    originatingMessageId: 'amsg_b4132_1',
    actionAuthorization: authContext,
    ...(issued.ok
      ? {
          serverGrantToken: issued.token,
          grantId: issued.grantId,
          grantStatus: 'signed' as const,
        }
      : { grantStatus: 'unconfigured_secret' as const }),
  };
}

describe('MEVO CHARTS — Batch 4.1.3.2 Part C: Signing-Secret Strength Validation', () => {
  it('enforces 32 UTF-8 byte minimum and rejects missing, empty, whitespace, 16-byte, and 31-byte secrets', () => {
    assert.equal(MIN_SIGNING_SECRET_BYTES, 32);

    const saved = process.env[CLARIFICATION_SECRET_ENV_VAR];
    delete process.env[CLARIFICATION_SECRET_ENV_VAR];
    try {
      assert.equal(validateClarificationSigningSecret(undefined).ok, false);
      assert.equal(validateClarificationSigningSecret(null).ok, false);
      assert.equal(validateClarificationSigningSecret('').ok, false);
      assert.equal(validateClarificationSigningSecret('    \t\n  ').ok, false);

      const s16 = validateClarificationSigningSecret('a'.repeat(16));
      assert.equal(s16.ok, false);
      if (!s16.ok) assert.equal(s16.reason, 'too_short');

      const s31 = validateClarificationSigningSecret('a'.repeat(31));
      assert.equal(s31.ok, false);
      if (!s31.ok) assert.equal(s31.reason, 'too_short');

      // 32 ASCII bytes -> valid
      const s32 = validateClarificationSigningSecret('a'.repeat(32));
      assert.equal(s32.ok, true);
      if (s32.ok) assert.equal(s32.byteLength, 32);

      // Multi-byte UTF-8: 16 emojis (16*4 = 64 bytes) or 16 'é' (16*2 = 32 bytes) uses UTF-8 byte length
      const sUtf8 = validateClarificationSigningSecret('é'.repeat(16));
      assert.equal(sUtf8.ok, true);
      if (sUtf8.ok) assert.equal(sUtf8.byteLength, 32);

      const sUtf8Short = validateClarificationSigningSecret('é'.repeat(15));
      assert.equal(sUtf8Short.ok, false);
      if (!sUtf8Short.ok) assert.equal(sUtf8Short.reason, 'too_short');

      // Must fail closed during grant issuance and never echo secret characters
      const weakSecret = 'short_secret_123456';
      const issueWeak = issueClarificationIntentGrant({
        secret: weakSecret,
        authContext: makeRealAuthContext({ prompt: 'Modify EMA' }),
        pendingClarificationId: 'c1',
        operation: 'modify_indicator',
      });
      assert.equal(issueWeak.ok, false);
      if (!issueWeak.ok) {
        assert.equal(issueWeak.reason, 'weak_signing_secret');
        assert.equal(issueWeak.message.includes(weakSecret), false);
      }
    } finally {
      if (saved !== undefined) process.env[CLARIFICATION_SECRET_ENV_VAR] = saved;
    }
  });
});

describe('MEVO CHARTS — Batch 4.1.3.2 Part B: Replay Store Capacity, Concurrency & Topology', () => {
  it('never evicts unexpired consumed grants, prunes expired entries, and fails closed on capacity exhaustion', () => {
    const store = new InMemoryClarificationReplayStore(2);
    const t0 = 1_000_000;

    assert.equal(store.consumeOnce('g1', t0 + 10_000, t0), 'consumed');
    assert.equal(store.consumeOnce('g2', t0 + 100_000, t0), 'consumed');

    // Capacity reached: g3 MUST be rejected, and g1 MUST remain consumed (NOT evicted!)
    assert.equal(store.consumeOnce('g3', t0 + 100_000, t0), 'capacity_exhausted');
    assert.equal(store.consumeOnce('g1', t0 + 10_000, t0), 'replayed');
    assert.equal(store.consumeOnce('g2', t0 + 100_000, t0), 'replayed');

    // Advance past g1's minimum retention window -> g1 expires and is pruned, freeing 1 slot
    const tLater = t0 + CLARIFICATION_EXECUTION_GRANT_TTL_MS + 1;
    assert.equal(store.consumeOnce('g3', tLater + 10_000, tLater), 'consumed');
    // g2 is STILL unexpired and MUST remain protected
    assert.equal(store.consumeOnce('g2', t0 + 100_000, tLater), 'replayed');
  });

  it('prevents concurrent duplicate consumption across both in-memory and shared atomic Redis stores', async () => {
    const memStore = new InMemoryClarificationReplayStore(10);
    const memResults = await Promise.all(
      Array.from({ length: 12 }, () => Promise.resolve(memStore.consumeOnce('exec:race1', Date.now() + 30_000)))
    );
    assert.equal(memResults.filter((r) => r === 'consumed').length, 1);
    assert.equal(memResults.filter((r) => r === 'replayed').length, 11);

    // Two distinct server instances sharing one atomic Redis backend (SET NX PX)
    const fakeRedis = createFakeAtomicRedisBackend();
    const instanceA = new RedisAtomicClarificationReplayStore(fakeRedis.createClient());
    const instanceB = new RedisAtomicClarificationReplayStore(fakeRedis.createClient());

    const clusterResults = await Promise.all([
      instanceA.consumeOnce('exec:cluster1', Date.now() + 30_000),
      instanceB.consumeOnce('exec:cluster1', Date.now() + 30_000),
      instanceA.consumeOnce('exec:cluster1', Date.now() + 30_000),
      instanceB.consumeOnce('exec:cluster1', Date.now() + 30_000),
    ]);
    assert.equal(clusterResults.filter((r) => r === 'consumed').length, 1);
    assert.equal(clusterResults.filter((r) => r === 'replayed').length, 3);
  });

  it('fails closed in production when replay mode is unset or shared-external lacks a shared store', () => {
    const savedMode = process.env[CLARIFICATION_REPLAY_MODE_ENV_VAR];
    delete process.env[CLARIFICATION_REPLAY_MODE_ENV_VAR];
    try {
      const memStore = new InMemoryClarificationReplayStore();

      // Production with unset mode -> MUST fail closed
      const prodUnset = resolveReplayProtectionConfig({
        replayStore: memStore,
        nodeEnv: 'production',
        envMode: null,
      });
      assert.equal(prodUnset.ok, false);
      if (!prodUnset.ok) assert.equal(prodUnset.reason, 'replay_store_unconfigured');

      // Production with invalid mode -> MUST fail closed
      const prodInvalid = resolveReplayProtectionConfig({
        replayStore: memStore,
        nodeEnv: 'production',
        envMode: 'cluster-magic',
      });
      assert.equal(prodInvalid.ok, false);
      if (!prodInvalid.ok) assert.equal(prodInvalid.reason, 'invalid_replay_mode');

      // shared-external mode with in-memory store -> MUST fail closed
      const prodMissingShared = resolveReplayProtectionConfig({
        replayStore: memStore,
        nodeEnv: 'production',
        envMode: 'shared-external',
      });
      assert.equal(prodMissingShared.ok, false);
      if (!prodMissingShared.ok) assert.equal(prodMissingShared.reason, 'shared_store_required');

      // Explicit single-instance-memory in production -> allowed WITH explicit limitation warning
      const prodSingle = resolveReplayProtectionConfig({
        replayStore: memStore,
        nodeEnv: 'production',
        envMode: 'single-instance-memory',
      });
      assert.equal(prodSingle.ok, true);
      if (prodSingle.ok) {
        assert.equal(prodSingle.mode, 'single-instance-memory');
        assert.match(prodSingle.warning || '', /single persistent server process/i);
        assert.match(CLARIFICATION_REPLAY_DEPLOYMENT_LIMITATION, /restart/i);
      }

      // Issuance MUST fail closed in production without replay mode
      const blockedIssue = issueClarificationIntentGrant({
        secret: TEST_SECRET_32_PLUS,
        replayStore: memStore,
        nodeEnv: 'production',
        replayMode: null,
        authContext: makeRealAuthContext({ prompt: 'Modify EMA' }),
        pendingClarificationId: 'c_prod',
        operation: 'modify_indicator',
      });
      assert.equal(blockedIssue.ok, false);
      if (!blockedIssue.ok) assert.equal(blockedIssue.reason, 'replay_store_unconfigured');

      // validateClarificationRuntimeConfig returns diagnostic messages without exposing secrets
      const diag = validateClarificationRuntimeConfig({
        signingSecret: TEST_SECRET_32_PLUS,
        replayStore: memStore,
        nodeEnv: 'production',
        envMode: null,
      });
      assert.equal(diag.ok, false);
      assert.equal(diag.secretValid, true);
      assert.equal(diag.replayValid, false);
      assert.ok(diag.messages.some((m) => m.includes(CLARIFICATION_REPLAY_MODE_ENV_VAR)));
    } finally {
      if (savedMode !== undefined) process.env[CLARIFICATION_REPLAY_MODE_ENV_VAR] = savedMode;
    }
  });
});

describe('MEVO CHARTS — Batch 4.1.3.2 Part A & E: Full Two-Stage Execution Grant Lifecycle', () => {
  it('Phase 2 matrix: rejects invalid sig, tampered payload, expired, wrong op/uid/drawing/params/IDs/chart, replay, weak/missing secret, and leaves chart unchanged', async () => {
    const harness = makeChartHarness();
    harness.adapters.addIndicator?.('ema', { uid: 'ema_20', period: 20 });
    harness.adapters.addIndicator?.('ema', { uid: 'ema_50', period: 50 });
    const beforeSnapshot = harness.snapshot();

    const replayStore = new InMemoryClarificationReplayStore();
    const pending = makeSignedPending({
      operation: 'modify_indicator',
      pendingParameters: { period: 21 },
      candidates: [{ uid: 'ema_20', id: 'ema', name: 'EMA (20)' }],
      replayStore,
    });
    const baseAction = { type: 'modify_indicator', uid: 'ema_20', indicatorId: 'ema', period: 21 };

    const p1 = await verifyAndExchangeClarificationGrant({
      secret: TEST_SECRET_32_PLUS,
      replayStore,
      input: {
        clarificationGrantToken: pending.serverGrantToken!,
        conversationId: 'conv_b4132',
        pendingClarificationId: pending.id,
        originatingRequestId: pending.originatingRequestId!,
        originatingMessageId: pending.originatingMessageId!,
        activeChart: {
          symbol: 'BTCUSDT',
          timeframe: '1h',
          indicators: [
            { uid: 'ema_20', id: 'ema' },
            { uid: 'ema_50', id: 'ema' },
          ],
          drawings: [],
        },
        selectedCandidate: { uid: 'ema_20', id: 'ema', name: 'EMA (20)' },
        action: baseAction,
      },
    });
    assert.equal(p1.ok, true);
    if (!p1.ok) return;

    const baseP2Input = {
      executionGrantToken: p1.executionGrantToken,
      parentGrantId: p1.grantId,
      conversationId: 'conv_b4132',
      pendingClarificationId: pending.id,
      originatingRequestId: pending.originatingRequestId!,
      originatingMessageId: pending.originatingMessageId!,
      activeChart: {
        symbol: 'BTCUSDT',
        timeframe: '1h',
        indicators: [
          { uid: 'ema_20', id: 'ema' },
          { uid: 'ema_50', id: 'ema' },
        ],
        drawings: [],
      },
      action: baseAction,
    };

    // 1. Invalid signature
    const badSig = await verifyAndConsumeExecutionGrant({
      secret: TEST_SECRET_32_PLUS,
      replayStore,
      input: { ...baseP2Input, executionGrantToken: `${p1.executionGrantToken.split('.')[0]}.bad_sig` },
    });
    assert.equal(badSig.ok, false);
    if (!badSig.ok) assert.equal(badSig.errorKind, 'invalid_signature');

    // 2. Tampered payload
    const tampered = tamperTokenPayload(p1.executionGrantToken, (p) => {
      p.parameters = { period: 999 };
    });
    const tamperedRes = await verifyAndConsumeExecutionGrant({
      secret: TEST_SECRET_32_PLUS,
      replayStore,
      input: { ...baseP2Input, executionGrantToken: tampered },
    });
    assert.equal(tamperedRes.ok, false);
    if (!tamperedRes.ok) assert.equal(tamperedRes.errorKind, 'invalid_signature');

    // 3. Wrong operation
    const wrongOp = await verifyAndConsumeExecutionGrant({
      secret: TEST_SECRET_32_PLUS,
      replayStore,
      input: {
        ...baseP2Input,
        action: { type: 'toggle_indicator', uid: 'ema_20', indicatorId: 'ema', visible: false },
      },
    });
    assert.equal(wrongOp.ok, false);
    if (!wrongOp.ok) assert.equal(wrongOp.errorKind, 'operation_mismatch');

    // 4. Wrong target UID
    const wrongUid = await verifyAndConsumeExecutionGrant({
      secret: TEST_SECRET_32_PLUS,
      replayStore,
      input: {
        ...baseP2Input,
        action: { type: 'modify_indicator', uid: 'ema_50', indicatorId: 'ema', period: 21 },
      },
    });
    assert.equal(wrongUid.ok, false);
    if (!wrongUid.ok) assert.equal(wrongUid.errorKind, 'target_mismatch');

    // 5. Changed parameters
    const wrongParams = await verifyAndConsumeExecutionGrant({
      secret: TEST_SECRET_32_PLUS,
      replayStore,
      input: {
        ...baseP2Input,
        action: { type: 'modify_indicator', uid: 'ema_20', indicatorId: 'ema', period: 200 },
      },
    });
    assert.equal(wrongParams.ok, false);
    if (!wrongParams.ok) assert.equal(wrongParams.errorKind, 'parameter_mismatch');

    // 6. Wrong IDs & chart context
    for (const override of [
      { conversationId: 'conv_other' },
      { originatingRequestId: 'req_other' },
      { originatingMessageId: 'amsg_other' },
      { pendingClarificationId: 'clar_other' },
      { parentGrantId: 'grant_other' },
      { activeChart: { ...baseP2Input.activeChart, symbol: 'ETHUSDT' } },
      { activeChart: { ...baseP2Input.activeChart, timeframe: '4h' } },
    ]) {
      const ctxErr = await verifyAndConsumeExecutionGrant({
        secret: TEST_SECRET_32_PLUS,
        replayStore,
        input: { ...baseP2Input, ...override },
      });
      assert.equal(ctxErr.ok, false);
      if (!ctxErr.ok) assert.equal(ctxErr.errorKind, 'context_mismatch');
    }

    // 7. Missing / weak secret
    const missingSecret = await verifyAndConsumeExecutionGrant({
      secret: null,
      replayStore,
      input: baseP2Input,
    });
    assert.equal(missingSecret.ok, false);
    if (!missingSecret.ok) assert.equal(missingSecret.errorKind, 'signing_secret_missing');

    const weakSecret = await verifyAndConsumeExecutionGrant({
      secret: 'too_short_secret',
      replayStore,
      input: baseP2Input,
    });
    assert.equal(weakSecret.ok, false);
    if (!weakSecret.ok) assert.equal(weakSecret.errorKind, 'signing_secret_weak');

    // 8. Expired Phase 2 grant
    const expiredP2 = await verifyAndConsumeExecutionGrant({
      secret: TEST_SECRET_32_PLUS,
      replayStore,
      input: baseP2Input,
      nowMs: Date.now() + CLARIFICATION_EXECUTION_GRANT_TTL_MS + 5_000,
    });
    assert.equal(expiredP2.ok, false);
    if (!expiredP2.ok) assert.equal(expiredP2.errorKind, 'expired_execution_grant');

    // 9. None of the invalid checks burned the valid Phase 2 grant!
    // Concurrent replay attempts -> EXACTLY ONE succeeds
    const raceResults = await Promise.all(
      Array.from({ length: 6 }, () =>
        verifyAndConsumeExecutionGrant({
          secret: TEST_SECRET_32_PLUS,
          replayStore,
          input: baseP2Input,
        })
      )
    );
    assert.equal(raceResults.filter((r) => r.ok).length, 1);
    assert.equal(
      raceResults.filter((r) => !r.ok && r.errorKind === 'execution_grant_replayed').length,
      5
    );

    // 10. Plain authorizationContext flags WITHOUT VerifiedExecutionCapability MUST fail closed
    const bypassAttempt = harness.runActionBatch([{ id: 'bypass_1', raw: baseAction }], {
      autoApplyMode: true,
      authorizationContext: p1.authorizationContext,
      enforceAuthorization: true,
      origin: 'ai_model',
      // No executionCapability passed!
    });
    assert.equal(bypassAttempt.results[0].status, 'failed');
    assert.equal(harness.snapshot(), beforeSnapshot);

    // 11. Legitimate Phase 2 capability minted for a different action (ema_50) cannot be substituted onto ema_20
    const otherAction = { type: 'modify_indicator', uid: 'ema_50', indicatorId: 'ema', period: 21 };
    const otherPending = makeSignedPending({
      operation: 'modify_indicator',
      pendingParameters: { period: 21 },
      candidates: [{ uid: 'ema_50', id: 'ema', name: 'EMA (50)' }],
    });
    const otherP1 = await verifyAndExchangeClarificationGrant({
      secret: TEST_SECRET_32_PLUS,
      replayStore: new InMemoryClarificationReplayStore(),
      input: {
        clarificationGrantToken: otherPending.serverGrantToken ?? '',
        conversationId: 'conv_b4132',
        pendingClarificationId: otherPending.id,
        originatingRequestId: otherPending.originatingRequestId ?? '',
        originatingMessageId: otherPending.originatingMessageId ?? '',
        activeChart: {
          symbol: 'BTCUSDT',
          timeframe: '1h',
          indicators: harness.getChart().indicators.map((i) => ({ uid: i.uid, id: i.id })),
          drawings: [],
        },
        selectedCandidate: { uid: 'ema_50', id: 'ema', name: 'EMA (50)' },
        action: otherAction,
      },
    });
    assert.equal(otherP1.ok, true);
    if (!otherP1.ok) return;
    const otherP2 = await withStubbedGlobalFetch(async () => {
        const res = await verifyAndConsumeExecutionGrant({
          secret: TEST_SECRET_32_PLUS,
          replayStore: new InMemoryClarificationReplayStore(),
          input: {
            executionGrantToken: otherP1.executionGrantToken,
            parentGrantId: otherP1.grantId,
            conversationId: 'conv_b4132',
            pendingClarificationId: otherPending.id,
            originatingRequestId: otherPending.originatingRequestId ?? '',
            originatingMessageId: otherPending.originatingMessageId ?? '',
            activeChart: {
              symbol: 'BTCUSDT',
              timeframe: '1h',
              indicators: harness.getChart().indicators.map((i) => ({ uid: i.uid, id: i.id })),
              drawings: [],
            },
            action: otherAction,
          },
        });
        return new Response(
          JSON.stringify(res.ok ? res : { ok: false, errorKind: res.errorKind, error: res.reason }),
          { status: res.ok ? 200 : res.status, headers: { 'Content-Type': 'application/json' } }
        );
      }, () => verifyExecutionGrantWithServer({
      authorizationContext: otherP1.authorizationContext,
      action: otherAction,
      activeConversationId: 'conv_b4132',
      activeChart: harness.getChart(),    }));
    assert.equal(otherP2.ok, true);
    if (!otherP2.ok) return;
    const subAttempt = harness.runActionBatch([{ id: 'sub_1', raw: baseAction }], {
      autoApplyMode: true,
      authorizationContext: p1.authorizationContext,
      enforceAuthorization: true,
      origin: 'ai_model',
      executionCapability: otherP2.executionCapability,
    });
    assert.equal(subAttempt.results[0].status, 'failed');
    assert.equal(harness.snapshot(), beforeSnapshot);

    // 12. Forged plain object impersonating VerifiedExecutionCapability is rejected
    const forgedAttempt = harness.runActionBatch([{ id: 'forge_1', raw: baseAction }], {
      autoApplyMode: true,
      authorizationContext: p1.authorizationContext,
      enforceAuthorization: true,
      origin: 'ai_model',
      executionCapability: {
        executionGrantId: p1.executionGrantId,
        parentGrantId: p1.grantId,
        actionDigest: p1.actionDigest,
      } as unknown as VerifiedExecutionCapability,
    });
    assert.equal(forgedAttempt.results[0].status, 'failed');
    assert.equal(harness.snapshot(), beforeSnapshot);
  });

  it('Full E2E: aiChatHandler -> user selection -> Phase 1 verify -> Phase 2 verify -> local chart mutation (plus replay denial & destructive confirmation)', async () => {
    const harness = makeChartHarness();
    harness.adapters.addIndicator?.('ema', { uid: 'ema_20', period: 20 });
    harness.adapters.addIndicator?.('ema', { uid: 'ema_50', period: 50 });

    const replayStore = new InMemoryClarificationReplayStore();
    const fakeClient = {
      interactions: {
        create: async (params: Record<string, unknown>) => {
          if (!params.stream) return { output_text: '' };
          return {
            async *[Symbol.asyncIterator]() {
              yield {
                event_type: 'step.start',
                index: 0,
                step: {
                  type: 'function_call',
                  id: 'fc_e2e_4132',
                  name: 'ask_clarification',
                  arguments: {
                    operation: 'modify_indicator',
                    question: 'Which EMA should I update to 34?',
                    pendingParameters: { period: 34 },
                    candidates: [
                      { uid: 'ema_20', id: 'ema', name: 'EMA (20)' },
                      { uid: 'ema_50', id: 'ema', name: 'EMA (50)' },
                    ],
                  },
                },
              };
              yield { event_type: 'step.stop', index: 0 };
            },
          };
        },
      },
    };

    const serverProcessId = createServerProcessId();
    const aiHandler = createAiChatHandler({
      concurrencyGuard: new ConcurrencyGuard(2, 1),
      discoverConnectedModels: async () => ({ models: TEST_CONNECTED_MODELS, error: null }),
      formatErrorMessage: (err) => ({ status: 500, message: (err as Error).message }),
      createGeminiClient: () => fakeClient as never,
      clarificationSigningSecret: TEST_SECRET_32_PLUS,
      clarificationReplayStore: replayStore,
      clarificationServerProcessId: serverProcessId,
    });
    const phase1Handler = createClarificationVerifyHandler({
      signingSecret: TEST_SECRET_32_PLUS,
      replayStore,
      serverProcessId,
    });
    const phase2Handler = createExecutionVerifyHandler({
      signingSecret: TEST_SECRET_32_PLUS,
      replayStore,
      serverProcessId,
    });

    // Step 1: AI clarification
    const turn = await runIterativeAiTurn({
      prompt: 'Change that EMA to 34',
      requestedModel: 'gemini-flash-latest',
      history: [],
      conversationId: 'conv_e2e_4132',
      requestId: 'req_e2e_4132',
      aMsgId: 'amsg_e2e_4132',
      initialMemory: createEmptyConversationMemory('conv_e2e_4132', harness.getChart()),
      autoApply: true,
      signal: new AbortController().signal,
      fetchFn: createBridgedAiChatFetch(aiHandler),
      buildQuantPayload: () => ({
        report: { symbol: 'BTCUSDT', timeframe: '1h', marketType: 'spot' },
        telemetry: 'Symbol=BTCUSDT | TF=1h | ActiveIndicators=[EMA(20), EMA(50)]',
      }),
      getChart: harness.getChart,
      getBars: harness.getBars,
      getOverlays: harness.getOverlays,
      runActionBatch: harness.runActionBatch,
    });

    assert.ok(turn.pendingClarification?.serverGrantToken);

    // Step 2: User selects second EMA
    const resolved = resolveFollowUpWithMemory('the second', turn.workingMemory, harness.getChart());
    assert.equal(resolved.kind, 'action');
    if (resolved.kind !== 'action') return;

    // Step 3: Phase 1 verification & consumption -> Phase 2 issuance
    const p1 = await withStubbedGlobalFetch(createBridgedJsonFetch(phase1Handler), () => verifyClarificationGrantWithServer({
      pendingClarification: resolved.pendingClarification,
      action: resolved.action,
      selectedCandidate: resolved.selectedCandidate,
      activeConversationId: 'conv_e2e_4132',
      activeChart: harness.getChart(),    }));
    assert.equal(p1.ok, true);
    if (!p1.ok) return;

    // Step 4: Phase 2 independent verification & consumption
    const p2 = await withStubbedGlobalFetch(createBridgedJsonFetch(phase2Handler), () => verifyExecutionGrantWithServer({
      authorizationContext: p1.authorizationContext,
      action: resolved.action,
      activeConversationId: 'conv_e2e_4132',
      activeChart: harness.getChart(),    }));
    assert.equal(p2.ok, true);
    if (!p2.ok) return;

    // Step 5: Execute local chart mutation with unforgeable Phase 2 capability
    const applied = harness.runActionBatch([{ id: 'e2e_4132_act', raw: resolved.action }], {
      autoApplyMode: true,
      authorizationContext: p1.authorizationContext,
      enforceAuthorization: true,
      origin: 'ai_model',
      executionCapability: p2.executionCapability,
    });
    assert.equal(applied.results[0].status, 'applied');
    assert.equal(harness.getChart().indicators.find((i) => i.uid === 'ema_50')?.period, 34);
    assert.equal(harness.getChart().indicators.find((i) => i.uid === 'ema_20')?.period, 20);

    // Reusing the local capability MUST fail
    const snapAfter = harness.snapshot();
    const capReplay = harness.runActionBatch([{ id: 'e2e_4132_cap_replay', raw: resolved.action }], {
      autoApplyMode: true,
      authorizationContext: p1.authorizationContext,
      enforceAuthorization: true,
      origin: 'ai_model',
      executionCapability: p2.executionCapability,
    });
    assert.equal(capReplay.results[0].status, 'failed');
    assert.equal(harness.snapshot(), snapAfter);

    // Replaying Phase 2 on server MUST fail
    const p2Replay = await withStubbedGlobalFetch(createBridgedJsonFetch(phase2Handler), () => verifyExecutionGrantWithServer({
      authorizationContext: p1.authorizationContext,
      action: resolved.action,
      activeConversationId: 'conv_e2e_4132',
      activeChart: harness.getChart(),    }));
    assert.equal(p2Replay.ok, false);
    if (!p2Replay.ok) assert.equal(p2Replay.errorKind, 'execution_grant_replayed');

    // Step 6: Destructive action confirmation remains independent of both phases
    const dPending = makeSignedPending({
      id: 'clar_destr_4132',
      operation: 'remove_indicator',
      primaryIntent: 'chart_action',
      candidates: [{ id: 'all', name: 'All indicators' }],
      replayStore,
      serverProcessId,
    });
    const dAction = { type: 'remove_indicator', indicatorId: 'all' };
    const dp1 = await withStubbedGlobalFetch(createBridgedJsonFetch(phase1Handler), () => verifyClarificationGrantWithServer({
      pendingClarification: dPending,
      action: dAction,
      selectedCandidate: { id: 'all', name: 'All indicators' },
      activeConversationId: 'conv_b4132',
      activeChart: harness.getChart(),    }));
    assert.equal(dp1.ok, true);
    if (!dp1.ok) return;

    // Pauses for approval BEFORE consuming Phase 2
    const paused = harness.runActionBatch([{ id: 'rm_all_4132', raw: dAction }], {
      autoApplyMode: true,
      approvedIds: new Set<string>(),
      authorizationContext: dp1.authorizationContext,
      enforceAuthorization: true,
      origin: 'ai_model',
    });
    assert.equal(paused.results[0].status, 'awaiting_approval');
    assert.equal(harness.getChart().indicators.length, 2);

    // On explicit Confirm: Phase 2 verifies & consumes, then mutation applies
    const dp2 = await withStubbedGlobalFetch(createBridgedJsonFetch(phase2Handler), () => verifyExecutionGrantWithServer({
      authorizationContext: dp1.authorizationContext,
      action: dAction,
      activeConversationId: 'conv_b4132',
      activeChart: harness.getChart(),    }));
    assert.equal(dp2.ok, true);
    if (!dp2.ok) return;

    const confirmed = harness.runActionBatch([{ id: 'rm_all_4132', raw: dAction }], {
      autoApplyMode: false,
      approvedIds: new Set<string>(['rm_all_4132']),
      authorizationContext: dp1.authorizationContext,
      enforceAuthorization: true,
      origin: 'user_confirmed',
      executionCapability: dp2.executionCapability,
    });
    assert.equal(confirmed.results[0].status, 'applied');
    assert.equal(harness.getChart().indicators.length, 0);
  });

  it('preserves deterministic LocalFollowUpToken behavior and keeps trusted_app string blocked', () => {
    const harness = makeChartHarness();
    harness.adapters.addIndicator?.('ema', { uid: 'ema_20', period: 20 });

    let mem = createEmptyConversationMemory('conv_local_4132', harness.getChart());
    mem = recordExecutionInMemory(mem, {
      actionId: 'seed_4132',
      fingerprint: 'modify_indicator:ema:20',
      toolName: 'modify_indicator',
      status: 'applied',
      summary: 'Seeded EMA 20',
      rawAction: { type: 'modify_indicator', uid: 'ema_20', indicatorId: 'ema', period: 20 },
      updatedRefs: { lastIndicatorUid: 'ema_20', lastIndicatorId: 'ema' },
      chartAfter: harness.getChart(),
    });

    const corr = resolveFollowUpWithMemory('Actually, make it 50', mem, harness.getChart());
    assert.equal(corr.kind, 'action');
    if (corr.kind !== 'action') return;
    assert.ok(corr.localFollowUpToken);

    const applied = harness.runActionBatch([{ id: 'lf_1', raw: corr.action }], {
      autoApplyMode: true,
      localFollowUpToken: corr.localFollowUpToken,
    });
    assert.equal(applied.results[0].status, 'applied');
    assert.equal(harness.getChart().indicators[0].period, 50);

    // String trusted_app remains blocked
    const snap = harness.snapshot();
    const blocked = harness.runActionBatch(
      [{ id: 'ta_1', raw: { type: 'modify_indicator', uid: 'ema_20', indicatorId: 'ema', period: 77 } }],
      { autoApplyMode: true, origin: 'trusted_app' }
    );
    assert.equal(blocked.results[0].status, 'failed');
    assert.equal(harness.snapshot(), snap);

    // Cannot mint LocalFollowUpToken for destructive ops
    assert.equal(mintLocalFollowUpToken({ type: 'remove_indicator', indicatorId: 'all' }), null);
  });
});
