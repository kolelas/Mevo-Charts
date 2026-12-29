import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  type AtomicRedisSetClient,
  createClarificationVerifyHandler,
  createExecutionVerifyHandler,
  createServerProcessId,
  InMemoryClarificationReplayStore,
  issueClarificationIntentGrant,
  RedisAtomicClarificationReplayStore,
  validateClarificationSigningSecret,
  verifyAndConsumeExecutionGrant,
  verifyAndExchangeClarificationGrant,
} from '../server/clarificationGrant';
import {
  type ActionExecutionAdapters,
  type ActionExecutionItem,
  executeValidatedActionBatch,
  type OverlayStateSnapshot,
} from '../src/engine/ai/actionExecutor';
import { doesActionRequireApproval } from '../src/engine/ai/chatActions';
import * as clarificationCapabilityModule from '../src/engine/ai/clarificationCapability';
import { verifyExecutionGrantWithServer } from '../src/engine/ai/clarificationClient';
import {
  createActionAuthorizationContext,
  planSkillsForRequest,
  resolveEffectiveSkillTools,
} from '../src/engine/ai/skills/index';
import { IND_CATALOG } from '../src/engine/indicators';
import type {
  AiActionAuthorizationContext,
  Bar,
  ChartConfig,
  DrawingObject,
} from '../src/types/mevo';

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


const TEST_SECRET = randomBytes(32).toString('base64');

function makeBars(count = 40): Bar[] {
  const start = Date.UTC(2026, 0, 1);
  return Array.from({ length: count }, (_, i) => {
    const c = 90_000 + i * 20;
    return {
      t: start + i * 3_600_000,
      o: c - 10,
      h: c + 30,
      l: c - 30,
      c,
      v: 100,
      buyVol: 50,
      sellVol: 50,
      delta: 0,
      marketType: 'spot',
      volumeClass: 'ACTUAL_EXCHANGE_BASE',
      deltaProvenance: 'EXCHANGE_TAKER_BASE',
      hasVerifiedTakerDelta: true,
      baseAssetVolume: 100,
      takerBuyBaseVolume: 50,
    };
  });
}

function makeHarness() {
  let chart: ChartConfig = {
    id: 'chart_4133',
    viewId: 'view_4133',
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

  let openedModules: string[] = [];
  const bars = makeBars();

  const adapters: ActionExecutionAdapters = {
    addIndicator: (indicatorId, opts) => {
      const meta = IND_CATALOG.find((x) => x.id === indicatorId);
      if (!meta) return;
      chart = {
        ...chart,
        indicators: [
          ...chart.indicators,
          {
            uid: opts?.uid || `uid_${chart.indicators.length + 1}`,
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
    removeIndicator: (uidOrAll) => {
      chart = {
        ...chart,
        indicators:
          uidOrAll === 'all'
            ? []
            : chart.indicators.filter((ind) => ind.uid !== uidOrAll && ind.id !== uidOrAll),
      };
    },
    setOverlay: (k, enabled) => {
      if (k === 'vp') overlays = { ...overlays, showVP: enabled ?? !overlays.showVP };
    },
    addDrawing: (d: DrawingObject) => {
      chart = { ...chart, drawings: [...chart.drawings, d] };
    },
    removeDrawing: (target) => {
      const before = chart.drawings.length;
      chart = {
        ...chart,
        drawings:
          target.drawingId !== undefined
            ? chart.drawings.filter((d) => d.id !== target.drawingId)
            : chart.drawings.slice(0, -1),
      };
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
    changeSymbol: (sym) => {
      chart = { ...chart, symbol: sym };
    },
    changeTimeframe: (tf) => {
      chart = { ...chart, tf };
    },
    changeChartType: (t) => {
      chart = { ...chart, type: t };
    },
    controlReplay: () => true,
    openModule: (mod) => {
      openedModules = [...openedModules, mod];
    },
  };

  return {
    getChart: () => chart,
    setChart: (next: ChartConfig) => {
      chart = next;
    },
    getOpenedModules: () => [...openedModules],
    snapshot: () => JSON.stringify({ chart, overlays, openedModules }),
    adapters,
    run: (
      items: ActionExecutionItem[],
      opts: {
        autoApply?: boolean;
        approvedIds?: ReadonlySet<string>;
        authorizationContext?: AiActionAuthorizationContext | null;
        enforceAuthorization?: boolean;
        origin?: 'ai_model' | 'user_confirmed';
        executionCapability?: clarificationCapabilityModule.VerifiedExecutionCapability | null;
      }
    ) =>
      executeValidatedActionBatch(
        items,
        {
          getChart: () => chart,
          getBars: () => bars,
          getOverlays: () => overlays,
          autoApply: opts.autoApply ?? false,
          approvedIds: opts.approvedIds,
          authorizationContext: opts.authorizationContext,
          enforceAuthorization: opts.enforceAuthorization ?? true,
          origin: opts.origin ?? 'ai_model',
          executionCapability: opts.executionCapability,
        },
        adapters
      ),
  };
}

function makeOriginAuth(prompt: string, symbol = 'BTCUSDT', timeframe = '1h') {
  const plan = planSkillsForRequest({ prompt });
  const effectiveToolRes = resolveEffectiveSkillTools({
    plan,
    isReadOnlyQuestion: false,
    isClarificationTurn: true,
    isStrategyResearchTurn: false,
  });
  const ctx = createActionAuthorizationContext({
    plan,
    effectiveToolRes,
    effectiveToolMode: 'native_tools',
    isReadOnlyQuestion: false,
    isClarificationTurn: true,
    originatingRequestId: 'req_4133',
    originatingMessageId: 'msg_4133',
  });
  ctx.conversationId = 'conv_4133';
  ctx.originatingChartSymbol = symbol;
  ctx.originatingChartTimeframe = timeframe;
  return ctx;
}

function makeSharedRedisBackend() {
  const store = new Map<string, number>();
  let now = Date.now();
  let failNext: Error | null = null;
  let hangNext = false;

  const client: AtomicRedisSetClient = {
    async set(key, _value, nx, px, ttlMs) {
      if (hangNext) {
        hangNext = false;
        return new Promise<string>(() => {
          // Intentionally never resolves to simulate hung Redis connection
        });
      }
      if (failNext) {
        const err = failNext;
        failNext = null;
        throw err;
      }
      assert.equal(nx, 'NX');
      assert.equal(px, 'PX');
      const exp = store.get(key);
      if (exp !== undefined && exp > now) {
        return null;
      }
      store.set(key, now + ttlMs);
      return 'OK';
    },
  };

  return {
    client,
    advanceMs: (ms: number) => {
      now += ms;
    },
    injectFailure: (err: Error) => {
      failNext = err;
    },
    injectHang: () => {
      hangNext = true;
    },
  };
}

function bridgeP2Fetch(
  handler: ReturnType<typeof createExecutionVerifyHandler>
): typeof fetch {
  return async (_url, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    let statusCode = 200;
    let payload: unknown = null;
    const req = { body } as Parameters<typeof handler>[0];
    const res = {
      status(code: number) {
        statusCode = code;
        return res;
      },
      json(data: unknown) {
        payload = data;
        return res;
      },
    } as unknown as Parameters<typeof handler>[1];
    await handler(req, res);
    return new Response(JSON.stringify(payload), {
      status: statusCode,
      headers: { 'Content-Type': 'application/json' },
    });
  };
}

function makeHttpMocks(body: Record<string, unknown>) {
  let statusCode = 200;
  let payload: Record<string, unknown> = {};
  const req = { body } as Parameters<ReturnType<typeof createClarificationVerifyHandler>>[0];
  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(data: Record<string, unknown>) {
      payload = data;
      return res;
    },
  } as unknown as Parameters<ReturnType<typeof createClarificationVerifyHandler>>[1];
  return { req, res, getStatus: () => statusCode, getPayload: () => payload };
}

describe('MEVO CHARTS — Batch 4.1.3.3 Part A: Restart & Process Boot ID Binding', () => {
  it('rejects unexpired Phase 1 and Phase 2 tokens after server restart even with the same signing secret', async () => {
    const bootA = createServerProcessId();
    const bootB = createServerProcessId();
    assert.notEqual(bootA, bootB);

    const storeA = new InMemoryClarificationReplayStore();
    const storeB = new InMemoryClarificationReplayStore();
    const authCtx = makeOriginAuth('Change EMA period to 21');
    authCtx.originatingPermittedToolNames = ['modify_indicator'];

    const issued = issueClarificationIntentGrant({
      secret: TEST_SECRET,
      replayStore: storeA,
      replayMode: 'single-instance-memory',
      serverProcessId: bootA,
      authContext: authCtx,
      pendingClarificationId: 'clar_restart_1',
      operation: 'modify_indicator',
      candidates: [{ uid: 'ema_20', id: 'ema', name: 'EMA (20)' }],
      pendingParameters: { period: 21 },
    });
    assert.equal(issued.ok, true);
    if (!issued.ok) return;

    const activeChart = {
      symbol: 'BTCUSDT',
      timeframe: '1h',
      indicators: [{ uid: 'ema_20', id: 'ema' }],
      drawings: [],
    };
    const action = { type: 'modify_indicator', uid: 'ema_20', indicatorId: 'ema', period: 21 };

    // Process A exchanges Phase 1 -> Phase 2
    const p1A = await verifyAndExchangeClarificationGrant({
      secret: TEST_SECRET,
      replayStore: storeA,
      replayMode: 'single-instance-memory',
      serverProcessId: bootA,
      input: {
        clarificationGrantToken: issued.token,
        conversationId: 'conv_4133',
        pendingClarificationId: 'clar_restart_1',
        originatingRequestId: 'req_4133',
        originatingMessageId: 'msg_4133',
        activeChart,
        selectedCandidate: { uid: 'ema_20', id: 'ema', name: 'EMA (20)' },
        action,
      },
    });
    assert.equal(p1A.ok, true);
    if (!p1A.ok) return;

    // Server restarts (fresh memory store, SAME secret, NEW boot ID bootB)
    // Previously consumed Phase 1 grant is rejected with process_mismatch
    const p1Restart = await verifyAndExchangeClarificationGrant({
      secret: TEST_SECRET,
      replayStore: storeB,
      replayMode: 'single-instance-memory',
      serverProcessId: bootB,
      input: {
        clarificationGrantToken: issued.token,
        conversationId: 'conv_4133',
        pendingClarificationId: 'clar_restart_1',
        originatingRequestId: 'req_4133',
        originatingMessageId: 'msg_4133',
        activeChart,
        selectedCandidate: { uid: 'ema_20', id: 'ema', name: 'EMA (20)' },
        action,
      },
    });
    assert.equal(p1Restart.ok, false);
    if (!p1Restart.ok) {
      assert.equal(p1Restart.status, 403);
      assert.equal(p1Restart.errorKind, 'process_mismatch');
    }

    // Consume Phase 2 on process A, then replay it on restarted process B
    const p2A = await verifyAndConsumeExecutionGrant({
      secret: TEST_SECRET,
      replayStore: storeA,
      replayMode: 'single-instance-memory',
      serverProcessId: bootA,
      input: {
        executionGrantToken: p1A.executionGrantToken,
        parentGrantId: p1A.grantId,
        conversationId: 'conv_4133',
        pendingClarificationId: 'clar_restart_1',
        originatingRequestId: 'req_4133',
        originatingMessageId: 'msg_4133',
        activeChart,
        action,
      },
    });
    assert.equal(p2A.ok, true);

    const p2Restart = await verifyAndConsumeExecutionGrant({
      secret: TEST_SECRET,
      replayStore: storeB,
      replayMode: 'single-instance-memory',
      serverProcessId: bootB,
      input: {
        executionGrantToken: p1A.executionGrantToken,
        parentGrantId: p1A.grantId,
        conversationId: 'conv_4133',
        pendingClarificationId: 'clar_restart_1',
        originatingRequestId: 'req_4133',
        originatingMessageId: 'msg_4133',
        activeChart,
        action,
      },
    });
    assert.equal(p2Restart.ok, false);
    if (!p2Restart.ok) {
      assert.equal(p2Restart.status, 403);
      assert.equal(p2Restart.errorKind, 'process_mismatch');
    }

    // Omitting serverProcessId when verifying a process-bound token also fails closed
    const p2NoBootId = await verifyAndConsumeExecutionGrant({
      secret: TEST_SECRET,
      replayStore: storeB,
      replayMode: 'single-instance-memory',
      input: {
        executionGrantToken: p1A.executionGrantToken,
        parentGrantId: p1A.grantId,
        conversationId: 'conv_4133',
        pendingClarificationId: 'clar_restart_1',
        originatingRequestId: 'req_4133',
        originatingMessageId: 'msg_4133',
        activeChart,
        action,
      },
    });
    assert.equal(p2NoBootId.ok, false);
    if (!p2NoBootId.ok) {
      assert.equal(p2NoBootId.errorKind, 'process_mismatch');
    }
  });

  it('HTTP handlers share injected serverProcessId and reject cross-process tokens without consuming', async () => {
    const bootA = createServerProcessId();
    const bootB = createServerProcessId();
    const sharedMockStore = new InMemoryClarificationReplayStore();
    const authCtx = makeOriginAuth('Change EMA period to 21');
    authCtx.originatingPermittedToolNames = ['modify_indicator'];

    const issued = issueClarificationIntentGrant({
      secret: TEST_SECRET,
      replayStore: sharedMockStore,
      replayMode: 'single-instance-memory',
      serverProcessId: bootA,
      authContext: authCtx,
      pendingClarificationId: 'clar_proc_http',
      operation: 'modify_indicator',
      candidates: [{ uid: 'ema_20', id: 'ema', name: 'EMA (20)' }],
      pendingParameters: { period: 21 },
    });
    assert.equal(issued.ok, true);
    if (!issued.ok) return;

    const handlerB = createClarificationVerifyHandler({
      signingSecret: TEST_SECRET,
      replayStore: sharedMockStore,
      replayMode: 'single-instance-memory',
      serverProcessId: bootB,
    });
    const mockB = makeHttpMocks({
      clarificationGrantToken: issued.token,
      conversationId: 'conv_4133',
      pendingClarificationId: 'clar_proc_http',
      originatingRequestId: 'req_4133',
      originatingMessageId: 'msg_4133',
      activeChart: {
        symbol: 'BTCUSDT',
        timeframe: '1h',
        indicators: [{ uid: 'ema_20', id: 'ema' }],
        drawings: [],
      },
      selectedCandidate: { uid: 'ema_20', id: 'ema', name: 'EMA (20)' },
      action: { type: 'modify_indicator', uid: 'ema_20', indicatorId: 'ema', period: 21 },
    });
    await handlerB(mockB.req, mockB.res);
    assert.equal(mockB.getStatus(), 403);
    assert.equal(mockB.getPayload().errorKind, 'process_mismatch');
    assert.equal(sharedMockStore.size(), 0);
  });
});

describe('MEVO CHARTS — Batch 4.1.3.3 Part B: Shared External Replay Store', () => {
  it('supports atomic cross-instance consumption, concurrency race, TTL expiry, outage, and timeout fail-closed', async () => {
    const backend = makeSharedRedisBackend();
    const storeInstanceA = new RedisAtomicClarificationReplayStore(backend.client, 'mevo:t:', 80);
    const storeInstanceB = new RedisAtomicClarificationReplayStore(backend.client, 'mevo:t:', 80);

    // Concurrent race across two instances: exactly 1 winner
    const race = await Promise.all([
      storeInstanceA.consumeOnce('exec:race_1', Date.now() + 30_000),
      storeInstanceB.consumeOnce('exec:race_1', Date.now() + 30_000),
      storeInstanceA.consumeOnce('exec:race_1', Date.now() + 30_000),
      storeInstanceB.consumeOnce('exec:race_1', Date.now() + 30_000),
      storeInstanceA.consumeOnce('exec:race_1', Date.now() + 30_000),
      storeInstanceB.consumeOnce('exec:race_1', Date.now() + 30_000),
    ]);
    assert.equal(race.filter((x) => x === 'consumed').length, 1);
    assert.equal(race.filter((x) => x === 'replayed').length, 5);

    // Outage fails closed with store_error
    backend.injectFailure(new Error('ECONNREFUSED'));
    assert.equal(await storeInstanceA.consumeOnce('exec:outage_1', Date.now() + 30_000), 'store_error');

    // Timeout fails closed with store_error instead of hanging
    backend.injectHang();
    assert.equal(await storeInstanceA.consumeOnce('exec:timeout_1', Date.now() + 30_000), 'store_error');

    // TTL expiry allows reuse after key expires
    const first = await storeInstanceA.consumeOnce('exec:ttl_1', Date.now() + 1_000);
    assert.equal(first, 'consumed');
    assert.equal(await storeInstanceB.consumeOnce('exec:ttl_1', Date.now() + 1_000), 'replayed');
    backend.advanceMs(65_000);
    assert.equal(await storeInstanceB.consumeOnce('exec:ttl_1', Date.now() + 1_000), 'consumed');
  });

  it('allows cross-instance verification in shared-external mode while blocking cross-instance replay', async () => {
    const backend = makeSharedRedisBackend();
    const storeA = new RedisAtomicClarificationReplayStore(backend.client);
    const storeB = new RedisAtomicClarificationReplayStore(backend.client);
    const authCtx = makeOriginAuth('Change EMA period to 21');
    authCtx.originatingPermittedToolNames = ['modify_indicator'];

    const issued = issueClarificationIntentGrant({
      secret: TEST_SECRET,
      replayStore: storeA,
      replayMode: 'shared-external',
      serverProcessId: createServerProcessId(),
      authContext: authCtx,
      pendingClarificationId: 'clar_shared_1',
      operation: 'modify_indicator',
      candidates: [{ uid: 'ema_20', id: 'ema', name: 'EMA (20)' }],
      pendingParameters: { period: 21 },
    });
    assert.equal(issued.ok, true);
    if (!issued.ok) return;

    const activeChart = {
      symbol: 'BTCUSDT',
      timeframe: '1h',
      indicators: [{ uid: 'ema_20', id: 'ema' }],
      drawings: [],
    };
    const action = { type: 'modify_indicator', uid: 'ema_20', indicatorId: 'ema', period: 21 };

    // Instance B accepts valid shared-external token from instance A
    const p1B = await verifyAndExchangeClarificationGrant({
      secret: TEST_SECRET,
      replayStore: storeB,
      replayMode: 'shared-external',
      serverProcessId: createServerProcessId(),
      input: {
        clarificationGrantToken: issued.token,
        conversationId: 'conv_4133',
        pendingClarificationId: 'clar_shared_1',
        originatingRequestId: 'req_4133',
        originatingMessageId: 'msg_4133',
        activeChart,
        selectedCandidate: { uid: 'ema_20', id: 'ema', name: 'EMA (20)' },
        action,
      },
    });
    assert.equal(p1B.ok, true);

    // Instance A immediately rejects replay
    const p1AReplay = await verifyAndExchangeClarificationGrant({
      secret: TEST_SECRET,
      replayStore: storeA,
      replayMode: 'shared-external',
      serverProcessId: createServerProcessId(),
      input: {
        clarificationGrantToken: issued.token,
        conversationId: 'conv_4133',
        pendingClarificationId: 'clar_shared_1',
        originatingRequestId: 'req_4133',
        originatingMessageId: 'msg_4133',
        activeChart,
        selectedCandidate: { uid: 'ema_20', id: 'ema', name: 'EMA (20)' },
        action,
      },
    });
    assert.equal(p1AReplay.ok, false);
    if (!p1AReplay.ok) {
      assert.equal(p1AReplay.errorKind, 'grant_replayed');
    }
  });

  it('fails closed at capacity exhaustion without evicting unexpired keys', () => {
    const store = new InMemoryClarificationReplayStore(2);
    const now = Date.now();
    assert.equal(store.consumeOnce('intent:1', now + 60_000, now), 'consumed');
    assert.equal(store.consumeOnce('intent:2', now + 60_000, now), 'consumed');
    assert.equal(store.consumeOnce('intent:3', now + 60_000, now), 'capacity_exhausted');
    // Previously consumed keys remain protected
    assert.equal(store.consumeOnce('intent:1', now + 60_000, now), 'replayed');
  });
});

describe('MEVO CHARTS — Batch 4.1.3.3 Parts C, D & E: Approval Lifecycle, Mint Lockdown & Stale-Target Safety', () => {
  it('clarificationCapability does not export any public mint factory', () => {
    const exports = Object.keys(clarificationCapabilityModule);
    assert.equal(exports.includes('mintVerifiedExecutionCapability'), false);
    assert.equal(exports.includes('mintCapabilityInternal'), false);
    assert.equal(typeof clarificationCapabilityModule.verifyExecutionGrantWithServer, 'function');
    assert.equal(
      typeof clarificationCapabilityModule.consumeVerifiedExecutionCapability,
      'function'
    );
  });

  it('doesActionRequireApproval covers destructive ops and auto-applied open_module', () => {
    assert.equal(
      doesActionRequireApproval({ type: 'remove_indicator', indicatorId: 'all' }, { autoApply: true }),
      true
    );
    assert.equal(
      doesActionRequireApproval({ type: 'clear_drawings' }, { autoApply: true }),
      true
    );
    assert.equal(
      doesActionRequireApproval({ type: 'open_module', module: 'script_studio' }, { autoApply: true }),
      true
    );
    assert.equal(
      doesActionRequireApproval(
        { type: 'open_module', module: 'script_studio' },
        { autoApply: true, approvedIds: new Set(['m1']), actionId: 'm1' }
      ),
      false
    );
    assert.equal(
      doesActionRequireApproval(
        { type: 'modify_indicator', uid: 'ema_20', indicatorId: 'ema', period: 21 },
        { autoApply: true }
      ),
      false
    );
  });

  it('open_module approval pauses WITHOUT consuming Phase 2 capability, supports cancel, confirm, and blocks replay', async () => {
    const harness = makeHarness();
    const bootId = createServerProcessId();
    const replayStore = new InMemoryClarificationReplayStore();
    const authCtx = makeOriginAuth('Open script studio');
    authCtx.originatingPermittedToolNames = ['open_module'];

    const issued = issueClarificationIntentGrant({
      secret: TEST_SECRET,
      replayStore,
      replayMode: 'single-instance-memory',
      serverProcessId: bootId,
      authContext: authCtx,
      pendingClarificationId: 'clar_open_mod',
      operation: 'open_module',
    });
    assert.equal(issued.ok, true);
    if (!issued.ok) return;

    const action = { type: 'open_module', module: 'script_studio' };
    const p1 = await verifyAndExchangeClarificationGrant({
      secret: TEST_SECRET,
      replayStore,
      replayMode: 'single-instance-memory',
      serverProcessId: bootId,
      input: {
        clarificationGrantToken: issued.token,
        conversationId: 'conv_4133',
        pendingClarificationId: 'clar_open_mod',
        originatingRequestId: 'req_4133',
        originatingMessageId: 'msg_4133',
        activeChart: {
          symbol: 'BTCUSDT',
          timeframe: '1h',
          indicators: [],
          drawings: [],
        },
        action,
      },
    });
    assert.equal(p1.ok, true);
    if (!p1.ok) return;

    const execHandler = createExecutionVerifyHandler({
      signingSecret: TEST_SECRET,
      replayStore,
      replayMode: 'single-instance-memory',
      serverProcessId: bootId,
    });
    const fetchFn = bridgeP2Fetch(execHandler);

    // Pause before approval: chart & openedModules untouched
    const snapBefore = harness.snapshot();
    const paused = harness.run([{ id: 'om_1', raw: action }], {
      autoApply: true,
      approvedIds: new Set<string>(),
      authorizationContext: p1.authorizationContext,
      origin: 'ai_model',
      // No capability needed/consumed while awaiting_approval!
    });
    assert.equal(paused.results[0].status, 'awaiting_approval');
    assert.equal(paused.results[0].destructive, false);
    assert.equal(harness.snapshot(), snapBefore);

    // Even if a caller mistakenly passes a valid capability on an unapproved open_module,
    // the executor MUST pause WITHOUT consuming it, leaving it usable on actual confirmation.
    const p2 = await withStubbedGlobalFetch(fetchFn, () => verifyExecutionGrantWithServer({
      authorizationContext: p1.authorizationContext,
      action,
      activeConversationId: 'conv_4133',
      activeChart: harness.getChart(),    }));
    assert.equal(p2.ok, true);
    if (!p2.ok) return;

    const pausedWithCap = harness.run([{ id: 'om_1', raw: action }], {
      autoApply: true,
      approvedIds: new Set<string>(),
      authorizationContext: p1.authorizationContext,
      origin: 'ai_model',
      executionCapability: p2.executionCapability,
    });
    assert.equal(pausedWithCap.results[0].status, 'awaiting_approval');
    assert.equal(harness.snapshot(), snapBefore);

    // Explicit confirm now consumes that exact unconsumed capability and executes once
    const confirmed = harness.run([{ id: 'om_1', raw: action }], {
      autoApply: true,
      approvedIds: new Set<string>(['om_1']),
      authorizationContext: p1.authorizationContext,
      origin: 'user_confirmed',
      executionCapability: p2.executionCapability,
    });
    assert.equal(confirmed.results[0].status, 'applied');
    assert.deepEqual(harness.getOpenedModules(), ['script_studio']);

    // Duplicate confirm with same capability fails closed
    const dup = harness.run([{ id: 'om_1', raw: action }], {
      autoApply: true,
      approvedIds: new Set<string>(['om_1']),
      authorizationContext: p1.authorizationContext,
      origin: 'user_confirmed',
      executionCapability: p2.executionCapability,
    });
    assert.equal(dup.results[0].status, 'failed');
    assert.deepEqual(harness.getOpenedModules(), ['script_studio']);

    // Replaying Phase 2 on the server fails closed
    const p2Replay = await withStubbedGlobalFetch(fetchFn, () => verifyExecutionGrantWithServer({
      authorizationContext: p1.authorizationContext,
      action,
      activeConversationId: 'conv_4133',
      activeChart: harness.getChart(),    }));
    assert.equal(p2Replay.ok, false);
    if (!p2Replay.ok) {
      assert.equal(p2Replay.errorKind, 'execution_grant_replayed');
    }
  });

  it('blocks chart change and expired Phase 2 grant while destructive clear_drawings awaits confirmation', async () => {
    const harness = makeHarness();
    harness.adapters.addDrawing?.({
      id: 77,
      tool: 'hline',
      name: 'Support',
      i1: 0,
      p1: 90000,
      t1: Date.UTC(2026, 0, 1),
      i2: 10,
      p2: 90000,
      t2: Date.UTC(2026, 0, 1),
      color: '#2EC4B6',
      lineWidth: 1,
      lineStyle: 'solid',
    });
    const bootId = createServerProcessId();
    const replayStore = new InMemoryClarificationReplayStore();
    const authCtx = makeOriginAuth('Clear all drawings');
    authCtx.originatingPermittedToolNames = ['clear_drawings'];

    const issued = issueClarificationIntentGrant({
      secret: TEST_SECRET,
      replayStore,
      replayMode: 'single-instance-memory',
      serverProcessId: bootId,
      authContext: authCtx,
      pendingClarificationId: 'clar_clear_drw',
      operation: 'clear_drawings',
    });
    assert.equal(issued.ok, true);
    if (!issued.ok) return;

    const action = { type: 'clear_drawings' };
    const p1 = await verifyAndExchangeClarificationGrant({
      secret: TEST_SECRET,
      replayStore,
      replayMode: 'single-instance-memory',
      serverProcessId: bootId,
      executionTtlMs: 1,
      input: {
        clarificationGrantToken: issued.token,
        conversationId: 'conv_4133',
        pendingClarificationId: 'clar_clear_drw',
        originatingRequestId: 'req_4133',
        originatingMessageId: 'msg_4133',
        activeChart: {
          symbol: 'BTCUSDT',
          timeframe: '1h',
          indicators: [],
          drawings: [{ id: 77, tool: 'hline' }],
        },
        action,
      },
    });
    assert.equal(p1.ok, true);
    if (!p1.ok) return;

    const snapBefore = harness.snapshot();
    const paused = harness.run([{ id: 'clr_1', raw: action }], {
      autoApply: true,
      approvedIds: new Set<string>(),
      authorizationContext: p1.authorizationContext,
      origin: 'ai_model',
    });
    assert.equal(paused.results[0].status, 'awaiting_approval');
    assert.equal(paused.results[0].destructive, true);
    assert.equal(harness.snapshot(), snapBefore);

    // Chart symbol changed while pending
    const changedChartRes = await verifyAndConsumeExecutionGrant({
      secret: TEST_SECRET,
      replayStore,
      replayMode: 'single-instance-memory',
      serverProcessId: bootId,
      nowMs: Date.now(),
      input: {
        executionGrantToken: p1.executionGrantToken,
        parentGrantId: p1.grantId,
        conversationId: 'conv_4133',
        pendingClarificationId: 'clar_clear_drw',
        originatingRequestId: 'req_4133',
        originatingMessageId: 'msg_4133',
        activeChart: {
          symbol: 'ETHUSDT',
          timeframe: '1h',
          indicators: [],
          drawings: [{ id: 77, tool: 'hline' }],
        },
        action,
      },
    });
    assert.equal(changedChartRes.ok, false);
    assert.equal(harness.snapshot(), snapBefore);

    // Phase 2 expired while pending
    const expiredRes = await verifyAndConsumeExecutionGrant({
      secret: TEST_SECRET,
      replayStore,
      replayMode: 'single-instance-memory',
      serverProcessId: bootId,
      nowMs: Date.now() + 5_000,
      input: {
        executionGrantToken: p1.executionGrantToken,
        parentGrantId: p1.grantId,
        conversationId: 'conv_4133',
        pendingClarificationId: 'clar_clear_drw',
        originatingRequestId: 'req_4133',
        originatingMessageId: 'msg_4133',
        activeChart: {
          symbol: 'BTCUSDT',
          timeframe: '1h',
          indicators: [],
          drawings: [{ id: 77, tool: 'hline' }],
        },
        action,
      },
    });
    assert.equal(expiredRes.ok, false);
    if (!expiredRes.ok) {
      assert.equal(expiredRes.errorKind, 'expired_execution_grant');
    }
    assert.equal(harness.snapshot(), snapBefore);
  });

  it('stale removed indicator/drawing fails without consuming capability or substituting another target', async () => {
    const harness = makeHarness();
    harness.adapters.addIndicator?.('ema', { uid: 'ema_20', period: 20 });
    harness.adapters.addIndicator?.('ema', { uid: 'ema_50', period: 50 });

    const bootId = createServerProcessId();
    const replayStore = new InMemoryClarificationReplayStore();
    const authCtx = makeOriginAuth('Change EMA period to 21');
    authCtx.originatingPermittedToolNames = ['modify_indicator'];

    const issued = issueClarificationIntentGrant({
      secret: TEST_SECRET,
      replayStore,
      replayMode: 'single-instance-memory',
      serverProcessId: bootId,
      authContext: authCtx,
      pendingClarificationId: 'clar_stale_ind',
      operation: 'modify_indicator',
      candidates: [{ uid: 'ema_20', id: 'ema', name: 'EMA (20)' }],
      pendingParameters: { period: 21 },
    });
    assert.equal(issued.ok, true);
    if (!issued.ok) return;

    const action = { type: 'modify_indicator', uid: 'ema_20', indicatorId: 'ema', period: 21 };
    const p1 = await verifyAndExchangeClarificationGrant({
      secret: TEST_SECRET,
      replayStore,
      replayMode: 'single-instance-memory',
      serverProcessId: bootId,
      input: {
        clarificationGrantToken: issued.token,
        conversationId: 'conv_4133',
        pendingClarificationId: 'clar_stale_ind',
        originatingRequestId: 'req_4133',
        originatingMessageId: 'msg_4133',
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
        action,
      },
    });
    assert.equal(p1.ok, true);
    if (!p1.ok) return;

    const p2 = await withStubbedGlobalFetch(bridgeP2Fetch(
        createExecutionVerifyHandler({
          signingSecret: TEST_SECRET,
          replayStore,
          replayMode: 'single-instance-memory',
          serverProcessId: bootId,
        })
      ), () => verifyExecutionGrantWithServer({
      authorizationContext: p1.authorizationContext,
      action,
      activeConversationId: 'conv_4133',
      activeChart: harness.getChart(),    }));
    assert.equal(p2.ok, true);
    if (!p2.ok) return;

    // Remove ema_20 BEFORE execution; ema_50 remains
    harness.adapters.removeIndicator?.('ema_20');
    const snapWithout20 = harness.snapshot();
    const staleRun = harness.run([{ id: 'mod_stale', raw: action }], {
      autoApply: true,
      authorizationContext: p1.authorizationContext,
      origin: 'ai_model',
      executionCapability: p2.executionCapability,
    });
    assert.equal(staleRun.results[0].status, 'failed');
    // Chart untouched — MUST NOT substitute ema_50!
    assert.equal(harness.snapshot(), snapWithout20);
    assert.equal(harness.getChart().indicators.find((i) => i.uid === 'ema_50')?.period, 50);

    // Re-adding ema_20 proves the capability was NOT burned by the stale-target failure
    harness.adapters.addIndicator?.('ema', { uid: 'ema_20', period: 20 });
    const retryRun = harness.run([{ id: 'mod_retry', raw: action }], {
      autoApply: true,
      authorizationContext: p1.authorizationContext,
      origin: 'ai_model',
      executionCapability: p2.executionCapability,
    });
    assert.equal(retryRun.results[0].status, 'applied');
    assert.equal(harness.getChart().indicators.find((i) => i.uid === 'ema_20')?.period, 21);
  });
});

describe('MEVO CHARTS — Batch 4.1.3.3 Part F: Signing Secret Validation', () => {
  it('validates byte length accurately including multi-byte UTF-8 and clarifies entropy requirement', () => {
    assert.equal(validateClarificationSigningSecret(undefined).ok, false);
    assert.equal(validateClarificationSigningSecret('').ok, false);
    assert.equal(validateClarificationSigningSecret('     ').ok, false);
    assert.equal(validateClarificationSigningSecret('a'.repeat(16)).ok, false);

    const thirtyOne = validateClarificationSigningSecret('a'.repeat(31));
    assert.equal(thirtyOne.ok, false);
    if (!thirtyOne.ok) {
      assert.equal(thirtyOne.reason, 'too_short');
      assert.match(thirtyOne.message, /entropy/i);
      assert.match(thirtyOne.message, /CSPRNG/i);
    }

    assert.equal(validateClarificationSigningSecret('a'.repeat(32)).ok, true);
    assert.equal(validateClarificationSigningSecret('a'.repeat(64)).ok, true);
    // 15 x 2-byte UTF-8 char = 30 bytes (fails); 16 x 2-byte UTF-8 char = 32 bytes (passes)
    assert.equal(validateClarificationSigningSecret('é'.repeat(15)).ok, false);
    const multibyte32 = validateClarificationSigningSecret('é'.repeat(16));
    assert.equal(multibyte32.ok, true);
    if (multibyte32.ok) assert.equal(multibyte32.byteLength, 32);
  });
});
