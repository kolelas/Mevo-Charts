import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createAiChatHandler } from '../server/aiChatHandler';
import { type ConnectedAiModel, SUPPORTED_GEMINI_MODELS } from '../server/aiModels';
import {
  CLARIFICATION_REPLAY_DEPLOYMENT_LIMITATION,
  CLARIFICATION_SECRET_ENV_VAR,
  InMemoryClarificationReplayStore,
  createClarificationVerifyHandler,
  createExecutionVerifyHandler,
  createServerProcessId,
  issueClarificationIntentGrant,
  verifyAndConsumeExecutionGrant,
  verifyAndExchangeClarificationGrant,
} from '../server/clarificationGrant';
import { ConcurrencyGuard } from '../server/requestProtection';
import {
  type ActionExecutionAdapters,
  type ActionExecutionItem,
  executeValidatedActionBatch,
  mintLocalFollowUpToken,
  type LocalFollowUpToken,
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
  authorizeChartActionExecution,
  CLARIFICATION_TTL_MS,
  createActionAuthorizationContext,
  deriveClarificationResolutionAuthorization,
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


const TEST_SIGNING_SECRET = 'batch4131_test_only_hmac_secret_do_not_reuse';
const TEST_CONNECTED_MODELS: ConnectedAiModel[] = SUPPORTED_GEMINI_MODELS.map((m) => ({
  ...m,
  connected: true,
}));

function makeMockBars(count = 60): Bar[] {
  const bars: Bar[] = [];
  const start = Date.UTC(2026, 0, 1);
  for (let i = 0; i < count; i++) {
    const c = 90_000 + i * 25;
    bars.push({
      t: start + i * 3600000,
      o: c - 10,
      h: c + 30,
      l: c - 30,
      c,
      v: 200,
      buyVol: 100,
      sellVol: 100,
      delta: 0,
      marketType: 'spot',
      volumeClass: 'ACTUAL_EXCHANGE_BASE',
      deltaProvenance: 'EXCHANGE_TAKER_BASE',
      hasVerifiedTakerDelta: true,
      baseAssetVolume: 200,
      takerBuyBaseVolume: 100,
    });
  }
  return bars;
}

function makeChartHarness() {
  let chart: ChartConfig = {
    id: 'chart_b4131',
    viewId: 'view_b4131',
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
      const canonicalUid = opts?.uid || `uid_b4131_${indSeq++}`;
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
      localFollowUpToken?: LocalFollowUpToken | null;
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
        localFollowUpToken: opts?.localFollowUpToken,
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
  isReadOnlyQuestion?: boolean;
  isStrategyResearchTurn?: boolean;
}) {
  const isRO = Boolean(params.isReadOnlyQuestion);
  const isSR = Boolean(params.isStrategyResearchTurn);
  const plan = planSkillsForRequest({
    prompt: params.prompt,
    semantic: {
      primaryIntent: isRO ? 'explain' : params.primaryIntent ?? 'modify_indicator',
      requiresChartMutation: !isRO && !isSR,
      requiresToolCall: !isRO,
      shouldClarify: !isRO,
      ambiguousReferences: ['EMA'],
      targetObjects: ['EMA'],
      requestedOperations: params.requestedOperations ?? ['modify_indicator'],
      confidence: 0.8,
      reasoningSummary: 'Test skill plan for Batch 4.1.3.1.',
    },
  });
  const effectiveToolRes = resolveEffectiveSkillTools({
    plan,
    isReadOnlyQuestion: isRO,
    isClarificationTurn: !isRO,
    isStrategyResearchTurn: isSR,
  });
  const authContext = createActionAuthorizationContext({
    plan,
    effectiveToolRes,
    effectiveToolMode: effectiveToolRes.toolMode,
    isReadOnlyQuestion: isRO,
    isClarificationTurn: !isRO,
    isStrategyResearchTurn: isSR,
    conversationId: params.conversationId ?? 'conv_b4131',
    originatingRequestId: params.originatingRequestId ?? 'req_b4131_1',
    originatingMessageId: params.originatingMessageId ?? 'amsg_b4131_1',
    originatingChartSymbol: params.symbol ?? 'BTCUSDT',
    originatingChartTimeframe: params.timeframe ?? '1h',
  });
  return { plan, effectiveToolRes, authContext };
}

function makeSignedPendingClarification(params: {
  id?: string;
  prompt: string;
  operation: PendingClarification['operation'];
  pendingParameters?: Record<string, unknown>;
  candidates: PendingClarification['candidates'];
  conversationId?: string;
  originatingRequestId?: string;
  originatingMessageId?: string;
  symbol?: string;
  timeframe?: string;
  secret?: string | null;
  nowMs?: number;
  ttlMs?: number;
  originatingPermittedToolNamesOverride?: string[];
  primaryIntent?: 'modify_indicator' | 'chart_action' | 'draw_object' | 'explain';
  requestedOperations?: string[];
  serverProcessId?: string | null;
}): PendingClarification {
  const convId = params.conversationId ?? 'conv_b4131';
  const reqId = params.originatingRequestId ?? 'req_b4131_1';
  const msgId = params.originatingMessageId ?? 'amsg_b4131_1';
  const sym = params.symbol ?? 'BTCUSDT';
  const tf = params.timeframe ?? '1h';
  const id = params.id ?? 'clar_b4131_1';
  const { authContext } = makeRealAuthContext({
    prompt: params.prompt,
    primaryIntent: params.primaryIntent,
    requestedOperations: params.requestedOperations ?? [params.operation],
    conversationId: convId,
    originatingRequestId: reqId,
    originatingMessageId: msgId,
    symbol: sym,
    timeframe: tf,
  });
  const effectiveAuthCtx: ActionAuthorizationContext = params.originatingPermittedToolNamesOverride
    ? {
        ...authContext,
        originatingPermittedToolNames: params.originatingPermittedToolNamesOverride,
      }
    : authContext;

  const grant = issueClarificationIntentGrant({
    secret: params.secret === undefined ? TEST_SIGNING_SECRET : params.secret,
    authContext: effectiveAuthCtx,
    pendingClarificationId: id,
    operation: params.operation,
    candidates: params.candidates,
    pendingParameters: params.pendingParameters,
    conversationId: convId,
    originatingRequestId: reqId,
    originatingMessageId: msgId,
    chartSymbol: sym,
    chartTimeframe: tf,
    nowMs: params.nowMs,
    ttlMs: params.ttlMs,
    serverProcessId: params.serverProcessId,
  });

  const createdAtMs = params.nowMs ?? Date.now();
  return {
    id,
    conversationId: convId,
    originalInstruction: params.prompt,
    question: 'Which item do you mean?',
    operation: params.operation,
    pendingParameters: params.pendingParameters,
    candidates: params.candidates,
    createdAtMs,
    expiresAtMs: grant.ok ? grant.expiresAtMs : createdAtMs + (params.ttlMs ?? CLARIFICATION_TTL_MS),
    chartContext: { symbol: sym, timeframe: tf },
    originatingRequestId: reqId,
    originatingMessageId: msgId,
    actionAuthorization: effectiveAuthCtx,
    ...(grant.ok
      ? {
          serverGrantToken: grant.token,
          grantId: grant.grantId,
          grantStatus: 'signed' as const,
        }
      : {
          grantStatus:
            grant.reason === 'unconfigured_secret'
              ? ('unconfigured_secret' as const)
              : ('not_applicable' as const),
        }),
  };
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

function createBridgedVerifyFetch(
  verifyHandler: ReturnType<typeof createClarificationVerifyHandler>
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
    await verifyHandler(fakeReq as never, fakeRes as never);
    return new Response(JSON.stringify(bodyJson), {
      status: statusCode,
      headers: { 'Content-Type': 'application/json' },
    });
  };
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

describe('MEVO CHARTS — Batch 4.1.3.1 Part A: modify_indicator / toggle_indicator Resolution', () => {
  it('Case 1: normal modify_indicator clarification with pendingParameters resolves strictly to modify_indicator', async () => {
    const harness = makeChartHarness();
    harness.adapters.addIndicator?.('ema', { uid: 'ema_20', period: 20 });
    harness.adapters.addIndicator?.('ema', { uid: 'ema_50', period: 50 });

    const serverProcessId = createServerProcessId();
    const pending = makeSignedPendingClarification({
      prompt: 'Change the EMA to 21',
      operation: 'modify_indicator',
      pendingParameters: { period: 21 },
      candidates: [
        { uid: 'ema_20', id: 'ema', name: 'EMA (20)' },
        { uid: 'ema_50', id: 'ema', name: 'EMA (50)' },
      ],
      serverProcessId,
    });

    const mem = {
      ...createEmptyConversationMemory('conv_b4131', harness.getChart()),
      pendingClarification: pending,
    };

    const resolved = resolveFollowUpWithMemory('the second', mem, harness.getChart());
    assert.equal(resolved.kind, 'action');
    if (resolved.kind !== 'action') return;
    assert.equal(resolved.action.type, 'modify_indicator');
    assert.equal(resolved.action.uid, 'ema_50');
    assert.equal(resolved.action.period, 21);

    const replayStore = new InMemoryClarificationReplayStore();
    const verifyHandler = createClarificationVerifyHandler({
      signingSecret: TEST_SIGNING_SECRET,
      replayStore,
      serverProcessId,
    });
    const verified = await withStubbedGlobalFetch(createBridgedVerifyFetch(verifyHandler), () => verifyClarificationGrantWithServer({
      pendingClarification: resolved.pendingClarification,
      action: resolved.action,
      selectedCandidate: resolved.selectedCandidate,
      activeConversationId: 'conv_b4131',
      activeChart: harness.getChart(),    }));
    assert.equal(verified.ok, true);
    if (!verified.ok) return;
    assert.equal(verified.canonicalOperation, 'modify_indicator');
    assert.equal(verified.authorizationContext.serverProvenanceVerified, true);

    const execHandler = createExecutionVerifyHandler({
      signingSecret: TEST_SIGNING_SECRET,
      replayStore,
      serverProcessId,
    });
    const execVerified = await withStubbedGlobalFetch(createBridgedVerifyFetch(execHandler), () => verifyExecutionGrantWithServer({
      authorizationContext: verified.authorizationContext,
      action: resolved.action,
      activeConversationId: 'conv_b4131',
      activeChart: harness.getChart(),    }));
    assert.equal(execVerified.ok, true);
    if (!execVerified.ok) return;

    const batch = harness.runActionBatch(
      [{ id: 'act_mod_1', raw: resolved.action }],
      {
        autoApplyMode: true,
        authorizationContext: verified.authorizationContext,
        enforceAuthorization: true,
        origin: 'ai_model',
        executionCapability: execVerified.executionCapability,
      }
    );
    assert.equal(batch.results[0].status, 'applied');
    assert.equal(harness.getChart().indicators.find((i) => i.uid === 'ema_20')?.period, 20);
    assert.equal(harness.getChart().indicators.find((i) => i.uid === 'ema_50')?.period, 21);
  });

  it('Case 2: modify_indicator missing parameters NEVER converts to toggle_indicator; asks follow-up and preserves grant', async () => {
    const harness = makeChartHarness();
    harness.adapters.addIndicator?.('ema', { uid: 'ema_20', period: 20 });
    harness.adapters.addIndicator?.('ema', { uid: 'ema_50', period: 50 });
    const beforeSnapshot = harness.snapshot();

    const serverProcessId = createServerProcessId();
    const pending = makeSignedPendingClarification({
      prompt: 'Modify my EMA',
      operation: 'modify_indicator',
      pendingParameters: undefined,
      candidates: [
        { uid: 'ema_20', id: 'ema', name: 'EMA (20)' },
        { uid: 'ema_50', id: 'ema', name: 'EMA (50)' },
      ],
      serverProcessId,
    });
    assert.equal(pending.grantStatus, 'signed');
    assert.ok(pending.serverGrantToken);

    const mem0 = {
      ...createEmptyConversationMemory('conv_b4131', harness.getChart()),
      pendingClarification: pending,
    };

    // Step 1: User identifies indicator without giving modification parameters
    const step1 = resolveFollowUpWithMemory('EMA 50', mem0, harness.getChart());
    assert.equal(step1.kind, 'clarification', 'Must NOT silently emit toggle_indicator');
    if (step1.kind !== 'clarification') return;
    assert.equal(step1.clarification.operation, 'modify_indicator');
    assert.equal(step1.clarification.serverGrantToken, pending.serverGrantToken);
    assert.equal(step1.clarification.grantId, pending.grantId);
    assert.equal(step1.clarification.candidates.length, 1);
    assert.equal(step1.clarification.candidates[0].uid, 'ema_50');
    assert.match(step1.clarification.question, /period|color|width|visibility/i);
    assert.equal(harness.snapshot(), beforeSnapshot, 'Chart MUST remain completely untouched');

    // Step 2: User supplies only the parameter change ("set period to 21")
    const step2 = resolveFollowUpWithMemory('set period to 21', step1.nextMemory, harness.getChart());
    assert.equal(step2.kind, 'action');
    if (step2.kind !== 'action') return;
    assert.equal(step2.action.type, 'modify_indicator');
    assert.equal(step2.action.uid, 'ema_50');
    assert.equal(step2.action.period, 21);

    const verifyHandler = createClarificationVerifyHandler({
      signingSecret: TEST_SIGNING_SECRET,
      replayStore: new InMemoryClarificationReplayStore(),
      serverProcessId,
    });
    const verified = await withStubbedGlobalFetch(createBridgedVerifyFetch(verifyHandler), () => verifyClarificationGrantWithServer({
      pendingClarification: step2.pendingClarification,
      action: step2.action,
      selectedCandidate: step2.selectedCandidate,
      activeConversationId: 'conv_b4131',
      activeChart: harness.getChart(),    }));
    assert.equal(verified.ok, true);
    if (!verified.ok) return;

    const p2ReplayStore = new InMemoryClarificationReplayStore();
    const execHandler = createExecutionVerifyHandler({
      signingSecret: TEST_SIGNING_SECRET,
      replayStore: p2ReplayStore,
      serverProcessId,
    });
    const execVerified = await withStubbedGlobalFetch(createBridgedVerifyFetch(execHandler), () => verifyExecutionGrantWithServer({
      authorizationContext: verified.authorizationContext,
      action: step2.action,
      activeConversationId: 'conv_b4131',
      activeChart: harness.getChart(),    }));
    assert.equal(execVerified.ok, true);
    if (!execVerified.ok) return;

    const batch = harness.runActionBatch(
      [{ id: 'act_mod_step2', raw: step2.action }],
      {
        autoApplyMode: true,
        authorizationContext: verified.authorizationContext,
        enforceAuthorization: true,
        origin: 'ai_model',
        executionCapability: execVerified.executionCapability,
      }
    );
    assert.equal(batch.results[0].status, 'applied');
    assert.equal(harness.getChart().indicators.find((i) => i.uid === 'ema_50')?.period, 21);
    assert.equal(harness.getChart().indicators.find((i) => i.uid === 'ema_50')?.visible, true);
    assert.equal(harness.getChart().indicators.find((i) => i.uid === 'ema_20')?.period, 20);
  });

  it('Case 3: genuine toggle_indicator works end-to-end strictly under toggle_indicator permission', async () => {
    const harness = makeChartHarness();
    harness.adapters.addIndicator?.('ema', { uid: 'ema_20', period: 20 });
    harness.adapters.addIndicator?.('ema', { uid: 'ema_50', period: 50 });

    const pending = makeSignedPendingClarification({
      prompt: 'Toggle visibility of EMA',
      operation: 'toggle_indicator',
      pendingParameters: { visible: false },
      candidates: [
        { uid: 'ema_20', id: 'ema', name: 'EMA (20)' },
        { uid: 'ema_50', id: 'ema', name: 'EMA (50)' },
      ],
    });
    assert.equal(pending.grantStatus, 'signed');

    const mem = {
      ...createEmptyConversationMemory('conv_b4131', harness.getChart()),
      pendingClarification: pending,
    };

    const resolved = resolveFollowUpWithMemory('EMA 20', mem, harness.getChart());
    assert.equal(resolved.kind, 'action');
    if (resolved.kind !== 'action') return;
    assert.equal(resolved.action.type, 'toggle_indicator');
    assert.equal(resolved.action.uid, 'ema_20');
    assert.equal(resolved.action.visible, false);

    const replayStore = new InMemoryClarificationReplayStore();
    const verified = await verifyAndExchangeClarificationGrant({
      secret: TEST_SIGNING_SECRET,
      replayStore,
      input: {
        clarificationGrantToken: resolved.pendingClarification!.serverGrantToken!,
        conversationId: 'conv_b4131',
        pendingClarificationId: resolved.pendingClarification!.id,
        originatingRequestId: resolved.pendingClarification!.originatingRequestId!,
        originatingMessageId: resolved.pendingClarification!.originatingMessageId!,
        activeChart: {
          symbol: harness.getChart().symbol,
          timeframe: harness.getChart().tf,
          indicators: harness.getChart().indicators.map((i) => ({ uid: i.uid, id: i.id })),
          drawings: [],
        },
        selectedCandidate: resolved.selectedCandidate,
        action: resolved.action,
      },
    });
    assert.equal(verified.ok, true);
    if (!verified.ok) return;
    assert.equal(verified.canonicalOperation, 'toggle_indicator');

    const execVerified = await withStubbedGlobalFetch(async () => {
        const res = await verifyAndConsumeExecutionGrant({
          secret: TEST_SIGNING_SECRET,
          replayStore,
          input: {
            executionGrantToken: verified.executionGrantToken,
            parentGrantId: verified.grantId,
            conversationId: 'conv_b4131',
            pendingClarificationId: resolved.pendingClarification?.id ?? '',
            originatingRequestId: resolved.pendingClarification?.originatingRequestId ?? '',
            originatingMessageId: resolved.pendingClarification?.originatingMessageId ?? '',
            activeChart: {
              symbol: harness.getChart().symbol,
              timeframe: harness.getChart().tf,
              indicators: harness.getChart().indicators.map((i) => ({ uid: i.uid, id: i.id })),
              drawings: [],
            },
            action: resolved.action,
          },
        });
        return new Response(
          JSON.stringify(
            res.ok ? res : { ok: false, errorKind: res.errorKind, error: res.reason }
          ),
          { status: res.ok ? 200 : res.status, headers: { 'Content-Type': 'application/json' } }
        );
      }, () => verifyExecutionGrantWithServer({
      authorizationContext: verified.authorizationContext,
      action: resolved.action,
      activeConversationId: 'conv_b4131',
      activeChart: harness.getChart(),    }));
    assert.equal(execVerified.ok, true);
    if (!execVerified.ok) return;

    const batch = harness.runActionBatch(
      [{ id: 'act_toggle_1', raw: resolved.action }],
      {
        autoApplyMode: true,
        authorizationContext: verified.authorizationContext,
        enforceAuthorization: true,
        origin: 'ai_model',
        executionCapability: execVerified.executionCapability,
      }
    );
    assert.equal(batch.results[0].status, 'applied');
    assert.equal(harness.getChart().indicators.find((i) => i.uid === 'ema_20')?.visible, false);
    assert.equal(harness.getChart().indicators.find((i) => i.uid === 'ema_50')?.visible, true);

    // Denial check: toggle_indicator MUST be denied when originating plan only permitted modify_indicator
    const modifyOnlyPending = makeSignedPendingClarification({
      prompt: 'Modify EMA',
      operation: 'modify_indicator',
      pendingParameters: { period: 21 },
      originatingPermittedToolNamesOverride: ['modify_indicator'],
      candidates: [{ uid: 'ema_20', id: 'ema', name: 'EMA (20)' }],
    });
    const deniedToggle = await verifyAndExchangeClarificationGrant({
      secret: TEST_SIGNING_SECRET,
      replayStore: new InMemoryClarificationReplayStore(),
      input: {
        clarificationGrantToken: modifyOnlyPending.serverGrantToken!,
        conversationId: 'conv_b4131',
        pendingClarificationId: modifyOnlyPending.id,
        originatingRequestId: modifyOnlyPending.originatingRequestId!,
        originatingMessageId: modifyOnlyPending.originatingMessageId!,
        activeChart: {
          symbol: 'BTCUSDT',
          timeframe: '1h',
          indicators: [{ uid: 'ema_20', id: 'ema' }],
          drawings: [],
        },
        selectedCandidate: { uid: 'ema_20', id: 'ema', name: 'EMA (20)' },
        action: { type: 'toggle_indicator', uid: 'ema_20', indicatorId: 'ema', visible: true },
      },
    });
    assert.equal(deniedToggle.ok, false);
    if (!deniedToggle.ok) assert.equal(deniedToggle.errorKind, 'operation_mismatch');
  });

  it('Case 4: operation substitution modify_indicator <-> toggle_indicator is rejected with zero chart change', async () => {
    const harness = makeChartHarness();
    harness.adapters.addIndicator?.('ema', { uid: 'ema_20', period: 20 });
    const beforeSnapshot = harness.snapshot();

    const pending = makeSignedPendingClarification({
      prompt: 'Modify EMA',
      operation: 'modify_indicator',
      pendingParameters: { period: 21 },
      candidates: [{ uid: 'ema_20', id: 'ema', name: 'EMA (20)' }],
    });

    const clientCheck = deriveClarificationResolutionAuthorization({
      pendingClarification: pending,
      action: { type: 'toggle_indicator', uid: 'ema_20', indicatorId: 'ema' },
      selectedCandidate: { uid: 'ema_20', id: 'ema', name: 'EMA (20)' },
      activeConversationId: 'conv_b4131',
      activeChart: harness.getChart(),
    });
    assert.equal(clientCheck.ok, false);
    if (!clientCheck.ok) assert.equal(clientCheck.errorKind, 'operation_mismatch');

    const serverCheck = await verifyAndExchangeClarificationGrant({
      secret: TEST_SIGNING_SECRET,
      replayStore: new InMemoryClarificationReplayStore(),
      input: {
        clarificationGrantToken: pending.serverGrantToken!,
        conversationId: 'conv_b4131',
        pendingClarificationId: pending.id,
        originatingRequestId: pending.originatingRequestId!,
        originatingMessageId: pending.originatingMessageId!,
        activeChart: {
          symbol: 'BTCUSDT',
          timeframe: '1h',
          indicators: [{ uid: 'ema_20', id: 'ema' }],
          drawings: [],
        },
        selectedCandidate: { uid: 'ema_20', id: 'ema', name: 'EMA (20)' },
        action: { type: 'toggle_indicator', uid: 'ema_20', indicatorId: 'ema', visible: false },
      },
    });
    assert.equal(serverCheck.ok, false);
    if (!serverCheck.ok) assert.equal(serverCheck.errorKind, 'operation_mismatch');
    assert.equal(harness.snapshot(), beforeSnapshot);
  });

  it('Case 5: stale indicator UID and stale drawing ID are rejected with zero chart change', async () => {
    const harness = makeChartHarness();
    harness.adapters.addIndicator?.('ema', { uid: 'ema_other', period: 99 });
    harness.adapters.addDrawing?.({
      id: 77,
      tool: 'trend',
      p1: 90000,
      p2: 91000,
      i1: 1,
      i2: 10,
      color: '#FFFFFF',
    });
    const beforeSnapshot = harness.snapshot();

    // Stale indicator
    const staleIndPending = makeSignedPendingClarification({
      prompt: 'Modify EMA',
      operation: 'modify_indicator',
      pendingParameters: { period: 21 },
      candidates: [{ uid: 'ema_deleted', id: 'ema', name: 'EMA (20)' }],
    });
    const indMem = {
      ...createEmptyConversationMemory('conv_b4131', harness.getChart()),
      pendingClarification: staleIndPending,
    };
    const indRes = resolveFollowUpWithMemory('EMA 20', indMem, harness.getChart());
    assert.equal(indRes.kind, 'stale_reference');

    const indServer = await verifyAndExchangeClarificationGrant({
      secret: TEST_SIGNING_SECRET,
      replayStore: new InMemoryClarificationReplayStore(),
      input: {
        clarificationGrantToken: staleIndPending.serverGrantToken!,
        conversationId: 'conv_b4131',
        pendingClarificationId: staleIndPending.id,
        originatingRequestId: staleIndPending.originatingRequestId!,
        originatingMessageId: staleIndPending.originatingMessageId!,
        activeChart: {
          symbol: 'BTCUSDT',
          timeframe: '1h',
          indicators: [{ uid: 'ema_other', id: 'ema' }],
          drawings: [{ id: 77, tool: 'trend' }],
        },
        selectedCandidate: { uid: 'ema_deleted', id: 'ema', name: 'EMA (20)' },
        action: { type: 'modify_indicator', uid: 'ema_deleted', indicatorId: 'ema', period: 21 },
      },
    });
    assert.equal(indServer.ok, false);
    if (!indServer.ok) assert.equal(indServer.errorKind, 'invalid_candidate');

    // Stale drawing
    const staleDrawPending = makeSignedPendingClarification({
      prompt: 'Remove drawing',
      operation: 'remove_drawing',
      primaryIntent: 'draw_object',
      candidates: [{ drawingId: 404, name: 'Trendline #404' }],
    });
    const drawMem = {
      ...createEmptyConversationMemory('conv_b4131', harness.getChart()),
      pendingClarification: staleDrawPending,
    };
    const drawRes = resolveFollowUpWithMemory('Trendline #404', drawMem, harness.getChart());
    assert.equal(drawRes.kind, 'stale_reference');

    const drawServer = await verifyAndExchangeClarificationGrant({
      secret: TEST_SIGNING_SECRET,
      replayStore: new InMemoryClarificationReplayStore(),
      input: {
        clarificationGrantToken: staleDrawPending.serverGrantToken!,
        conversationId: 'conv_b4131',
        pendingClarificationId: staleDrawPending.id,
        originatingRequestId: staleDrawPending.originatingRequestId!,
        originatingMessageId: staleDrawPending.originatingMessageId!,
        activeChart: {
          symbol: 'BTCUSDT',
          timeframe: '1h',
          indicators: [{ uid: 'ema_other', id: 'ema' }],
          drawings: [{ id: 77, tool: 'trend' }],
        },
        selectedCandidate: { drawingId: 404, name: 'Trendline #404' },
        action: { type: 'remove_drawing', drawingId: 404 },
      },
    });
    assert.equal(drawServer.ok, false);
    if (!drawServer.ok) assert.equal(drawServer.errorKind, 'invalid_candidate');
    assert.equal(harness.snapshot(), beforeSnapshot);
  });

  it('Real server E2E: aiChatHandler -> runIterativeAiTurn -> resolveFollowUpWithMemory -> verify endpoint -> executeValidatedActionBatch', async () => {
    const harness = makeChartHarness();
    harness.adapters.addIndicator?.('ema', { uid: 'ema_20', period: 20 });
    harness.adapters.addIndicator?.('ema', { uid: 'ema_50', period: 50 });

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
                  id: 'fc_b4131_clar',
                  name: 'ask_clarification',
                  arguments: {
                    operation: 'modify_indicator',
                    question: 'Which EMA should I update to period 34?',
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
    const handler = createAiChatHandler({
      concurrencyGuard: new ConcurrencyGuard(2, 1),
      discoverConnectedModels: async () => ({ models: TEST_CONNECTED_MODELS, error: null }),
      formatErrorMessage: (err) => ({ status: 500, message: (err as Error).message }),
      createGeminiClient: () => fakeClient as never,
      clarificationSigningSecret: TEST_SIGNING_SECRET,
      clarificationServerProcessId: serverProcessId,
    });
    const replayStore = new InMemoryClarificationReplayStore();
    const verifyHandler = createClarificationVerifyHandler({
      signingSecret: TEST_SIGNING_SECRET,
      replayStore,
      serverProcessId,
    });

    const turn = await runIterativeAiTurn({
      prompt: 'Change that EMA to 34',
      requestedModel: 'gemini-flash-latest',
      history: [],
      conversationId: 'conv_e2e_4131',
      requestId: 'req_e2e_4131',
      aMsgId: 'amsg_e2e_4131',
      initialMemory: createEmptyConversationMemory('conv_e2e_4131', harness.getChart()),
      autoApply: true,
      signal: new AbortController().signal,
      fetchFn: createBridgedAiChatFetch(handler),
      buildQuantPayload: () => ({
        report: { symbol: 'BTCUSDT', timeframe: '1h', marketType: 'spot' },
        telemetry: 'Symbol=BTCUSDT | TF=1h | ActiveIndicators=[EMA(20), EMA(50)]',
      }),
      getChart: harness.getChart,
      getBars: harness.getBars,
      getOverlays: harness.getOverlays,
      runActionBatch: harness.runActionBatch,
    });

    const pending = turn.pendingClarification;
    assert.ok(pending, 'Expected server turn to emit pendingClarification');
    assert.ok(pending.serverGrantToken);
    assert.equal(pending.grantStatus, 'signed');
    assert.equal(replayStore.scope, 'single-instance-memory');
    assert.match(CLARIFICATION_REPLAY_DEPLOYMENT_LIMITATION, /multi-instance/i);

    const resolved = resolveFollowUpWithMemory('the second', turn.workingMemory, harness.getChart());
    assert.equal(resolved.kind, 'action');
    if (resolved.kind !== 'action') return;
    assert.equal(resolved.action.type, 'modify_indicator');
    assert.equal(resolved.action.uid, 'ema_50');

    const verified = await withStubbedGlobalFetch(createBridgedVerifyFetch(verifyHandler), () => verifyClarificationGrantWithServer({
      pendingClarification: resolved.pendingClarification,
      action: resolved.action,
      selectedCandidate: resolved.selectedCandidate,
      activeConversationId: 'conv_e2e_4131',
      activeChart: harness.getChart(),    }));
    assert.equal(verified.ok, true);
    if (!verified.ok) return;
    assert.equal(verified.replayScope, 'single-instance-memory');

    const execHandler = createExecutionVerifyHandler({
      signingSecret: TEST_SIGNING_SECRET,
      replayStore,
      serverProcessId,
    });
    const execVerified = await withStubbedGlobalFetch(createBridgedVerifyFetch(execHandler), () => verifyExecutionGrantWithServer({
      authorizationContext: verified.authorizationContext,
      action: resolved.action,
      activeConversationId: 'conv_e2e_4131',
      activeChart: harness.getChart(),    }));
    assert.equal(execVerified.ok, true);
    if (!execVerified.ok) return;

    const batch = harness.runActionBatch(
      [{ id: 'e2e_act_1', raw: resolved.action }],
      {
        autoApplyMode: true,
        authorizationContext: verified.authorizationContext,
        enforceAuthorization: true,
        origin: 'ai_model',
        executionCapability: execVerified.executionCapability,
      }
    );
    assert.equal(batch.results[0].status, 'applied');
    assert.equal(harness.getChart().indicators.find((i) => i.uid === 'ema_50')?.period, 34);

    // Replay of the exact same grant MUST fail with 409 grant_replayed
    const replayed = await withStubbedGlobalFetch(createBridgedVerifyFetch(verifyHandler), () => verifyClarificationGrantWithServer({
      pendingClarification: resolved.pendingClarification,
      action: resolved.action,
      selectedCandidate: resolved.selectedCandidate,
      activeConversationId: 'conv_e2e_4131',
      activeChart: harness.getChart(),    }));
    assert.equal(replayed.ok, false);
    if (!replayed.ok) assert.equal(replayed.errorKind, 'grant_replayed');
  });

  it('unconfigured signing secret on aiChatHandler emits no grant token and fails closed', async () => {
    const harness = makeChartHarness();
    harness.adapters.addIndicator?.('ema', { uid: 'ema_20', period: 20 });
    harness.adapters.addIndicator?.('ema', { uid: 'ema_50', period: 50 });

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
                  id: 'fc_b4131_nosecret',
                  name: 'ask_clarification',
                  arguments: {
                    operation: 'modify_indicator',
                    question: 'Which EMA should I update?',
                    pendingParameters: { period: 21 },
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

    const savedEnv = process.env[CLARIFICATION_SECRET_ENV_VAR];
    delete process.env[CLARIFICATION_SECRET_ENV_VAR];
    try {
      const handler = createAiChatHandler({
        concurrencyGuard: new ConcurrencyGuard(2, 1),
        discoverConnectedModels: async () => ({ models: TEST_CONNECTED_MODELS, error: null }),
        formatErrorMessage: (err) => ({ status: 500, message: (err as Error).message }),
        createGeminiClient: () => fakeClient as never,
        clarificationSigningSecret: null,
      });

      const turn = await runIterativeAiTurn({
        prompt: 'Change that EMA to 21',
        requestedModel: 'gemini-flash-latest',
        history: [],
        conversationId: 'conv_nosecret',
        requestId: 'req_nosecret',
        aMsgId: 'amsg_nosecret',
        initialMemory: createEmptyConversationMemory('conv_nosecret', harness.getChart()),
        autoApply: true,
        signal: new AbortController().signal,
        fetchFn: createBridgedAiChatFetch(handler),
        buildQuantPayload: () => ({
          report: { symbol: 'BTCUSDT', timeframe: '1h', marketType: 'spot' },
          telemetry: 'Symbol=BTCUSDT | TF=1h | ActiveIndicators=[EMA(20), EMA(50)]',
        }),
        getChart: harness.getChart,
        getBars: harness.getBars,
        getOverlays: harness.getOverlays,
        runActionBatch: harness.runActionBatch,
      });

      assert.ok(turn.pendingClarification);
      assert.equal(turn.pendingClarification?.serverGrantToken, undefined);
      assert.equal(turn.pendingClarification?.grantStatus, 'unconfigured_secret');

      const verifyRes = await verifyClarificationGrantWithServer({
        pendingClarification: turn.pendingClarification,
        action: { type: 'modify_indicator', uid: 'ema_20', indicatorId: 'ema', period: 21 },
        activeConversationId: 'conv_nosecret',
        activeChart: harness.getChart(),
      });
      assert.equal(verifyRes.ok, false);
      if (!verifyRes.ok) assert.equal(verifyRes.errorKind, 'signing_secret_missing');
    } finally {
      if (savedEnv !== undefined) process.env[CLARIFICATION_SECRET_ENV_VAR] = savedEnv;
    }
  });
});

describe('MEVO CHARTS — Batch 4.1.3.1 Part B: Server-Side HMAC Provenance Matrix', () => {
  it('rejects missing, invalid-signature, tampered-payload, wrong-ID, wrong-chart, wrong-target, wrong-param, expired, and unconfigured-secret grants', async () => {
    const harness = makeChartHarness();
    harness.adapters.addIndicator?.('ema', { uid: 'ema_20', period: 20 });
    harness.adapters.addIndicator?.('ema', { uid: 'ema_50', period: 50 });
    const beforeSnapshot = harness.snapshot();

    const basePending = makeSignedPendingClarification({
      prompt: 'Change EMA to 21',
      operation: 'modify_indicator',
      pendingParameters: { period: 21 },
      candidates: [{ uid: 'ema_20', id: 'ema', name: 'EMA (20)' }],
    });
    const baseInput = {
      clarificationGrantToken: basePending.serverGrantToken!,
      conversationId: 'conv_b4131',
      pendingClarificationId: basePending.id,
      originatingRequestId: basePending.originatingRequestId!,
      originatingMessageId: basePending.originatingMessageId!,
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
      action: { type: 'modify_indicator', uid: 'ema_20', indicatorId: 'ema', period: 21 },
    };

    const replayStore = new InMemoryClarificationReplayStore();

    // 1. Missing grant token
    const missing = await verifyAndExchangeClarificationGrant({
      secret: TEST_SIGNING_SECRET,
      replayStore,
      input: { ...baseInput, clarificationGrantToken: '' },
    });
    assert.equal(missing.ok, false);
    if (!missing.ok) assert.equal(missing.errorKind, 'missing_grant');

    // 2. Invalid signature
    const badSig = await verifyAndExchangeClarificationGrant({
      secret: TEST_SIGNING_SECRET,
      replayStore,
      input: {
        ...baseInput,
        clarificationGrantToken: `${basePending.serverGrantToken!.split('.')[0]}.AAAA_forged_sig`,
      },
    });
    assert.equal(badSig.ok, false);
    if (!badSig.ok) assert.equal(badSig.errorKind, 'invalid_signature');

    // 3. Tampered payload attempting privilege escalation
    const tampered = tamperTokenPayload(basePending.serverGrantToken!, (p) => {
      p.originatingPermittedToolNames = ['modify_indicator', 'remove_indicator', 'clear_drawings'];
    });
    const tamperedRes = await verifyAndExchangeClarificationGrant({
      secret: TEST_SIGNING_SECRET,
      replayStore,
      input: { ...baseInput, clarificationGrantToken: tampered },
    });
    assert.equal(tamperedRes.ok, false);
    if (!tamperedRes.ok) assert.equal(tamperedRes.errorKind, 'invalid_signature');

    // 4. Altered target UID (not in allowedCandidates)
    const wrongTarget = await verifyAndExchangeClarificationGrant({
      secret: TEST_SIGNING_SECRET,
      replayStore,
      input: {
        ...baseInput,
        selectedCandidate: { uid: 'ema_50', id: 'ema', name: 'EMA (50)' },
        action: { type: 'modify_indicator', uid: 'ema_50', indicatorId: 'ema', period: 21 },
      },
    });
    assert.equal(wrongTarget.ok, false);
    if (!wrongTarget.ok) assert.equal(wrongTarget.errorKind, 'invalid_candidate');

    // 5. Altered server-locked pendingParameters
    const wrongParam = await verifyAndExchangeClarificationGrant({
      secret: TEST_SIGNING_SECRET,
      replayStore,
      input: {
        ...baseInput,
        action: { type: 'modify_indicator', uid: 'ema_20', indicatorId: 'ema', period: 200 },
      },
    });
    assert.equal(wrongParam.ok, false);
    if (!wrongParam.ok) assert.equal(wrongParam.errorKind, 'parameter_mismatch');

    // 6. Wrong conversation / request / message / clarification IDs / chart context
    for (const override of [
      { conversationId: 'conv_other' },
      { originatingRequestId: 'req_other' },
      { originatingMessageId: 'amsg_other' },
      { pendingClarificationId: 'clar_other' },
      { activeChart: { ...baseInput.activeChart, symbol: 'ETHUSDT' } },
      { activeChart: { ...baseInput.activeChart, timeframe: '4h' } },
    ]) {
      const mismatch = await verifyAndExchangeClarificationGrant({
        secret: TEST_SIGNING_SECRET,
        replayStore,
        input: { ...baseInput, ...override },
      });
      assert.equal(mismatch.ok, false);
      if (!mismatch.ok) assert.equal(mismatch.errorKind, 'context_mismatch');
    }

    // 7. Stateless failures above must NOT have burned the valid grant
    const validAfterFailures = await verifyAndExchangeClarificationGrant({
      secret: TEST_SIGNING_SECRET,
      replayStore,
      input: baseInput,
    });
    assert.equal(validAfterFailures.ok, true);

    // 8. Replayed grant after success MUST fail
    const replay = await verifyAndExchangeClarificationGrant({
      secret: TEST_SIGNING_SECRET,
      replayStore,
      input: baseInput,
    });
    assert.equal(replay.ok, false);
    if (!replay.ok) assert.equal(replay.errorKind, 'grant_replayed');

    // 9. Expired grant MUST fail
    const pastNow = Date.now() - CLARIFICATION_TTL_MS - 10_000;
    const expiredPending = makeSignedPendingClarification({
      prompt: 'Change EMA to 21',
      operation: 'modify_indicator',
      pendingParameters: { period: 21 },
      candidates: [{ uid: 'ema_20', id: 'ema', name: 'EMA (20)' }],
      nowMs: pastNow,
      ttlMs: 1_000,
    });
    const expired = await verifyAndExchangeClarificationGrant({
      secret: TEST_SIGNING_SECRET,
      replayStore: new InMemoryClarificationReplayStore(),
      input: { ...baseInput, clarificationGrantToken: expiredPending.serverGrantToken! },
    });
    assert.equal(expired.ok, false);
    if (!expired.ok) assert.equal(expired.errorKind, 'expired_clarification');

    // 10. Unconfigured signing secret MUST fail closed (never invent a fallback secret)
    const savedEnv = process.env[CLARIFICATION_SECRET_ENV_VAR];
    delete process.env[CLARIFICATION_SECRET_ENV_VAR];
    try {
      const noSecretPending = makeSignedPendingClarification({
        prompt: 'Change EMA to 21',
        operation: 'modify_indicator',
        pendingParameters: { period: 21 },
        candidates: [{ uid: 'ema_20', id: 'ema', name: 'EMA (20)' }],
        secret: null,
      });
      assert.equal(noSecretPending.grantStatus, 'unconfigured_secret');
      assert.equal(noSecretPending.serverGrantToken, undefined);

      const noSecretClient = await verifyClarificationGrantWithServer({
        pendingClarification: noSecretPending,
        action: baseInput.action,
        activeConversationId: 'conv_b4131',
        activeChart: harness.getChart(),
      });
      assert.equal(noSecretClient.ok, false);
      if (!noSecretClient.ok) assert.equal(noSecretClient.errorKind, 'signing_secret_missing');

      const noSecretServer = await verifyAndExchangeClarificationGrant({
        secret: null,
        replayStore: new InMemoryClarificationReplayStore(),
        input: baseInput,
      });
      assert.equal(noSecretServer.ok, false);
      if (!noSecretServer.ok) {
        assert.equal(noSecretServer.status, 503);
        assert.equal(noSecretServer.errorKind, 'signing_secret_missing');
      }
    } finally {
      if (savedEnv !== undefined) process.env[CLARIFICATION_SECRET_ENV_VAR] = savedEnv;
    }

    // 11. Client-only grant WITHOUT server provenance MUST be denied by authorizeChartActionExecution
    const unverifiedClientGrant = deriveClarificationResolutionAuthorization({
      pendingClarification: basePending,
      action: baseInput.action,
      selectedCandidate: baseInput.selectedCandidate,
      activeConversationId: 'conv_b4131',
      activeChart: harness.getChart(),
    });
    assert.equal(unverifiedClientGrant.ok, true);
    if (unverifiedClientGrant.ok) {
      assert.equal(unverifiedClientGrant.authorizationContext.serverProvenanceVerified, false);
      const authCheck = authorizeChartActionExecution(
        baseInput.action,
        unverifiedClientGrant.authorizationContext
      );
      assert.equal(authCheck.allowed, false);
      assert.equal(authCheck.errorKind, 'skill_permission_denied');
      assert.match(authCheck.reason || '', /verified server provenance/i);
    }

    assert.equal(harness.snapshot(), beforeSnapshot, 'Chart MUST be untouched after all denials');
  });

  it('keeps destructive confirmation separate even after valid server-signed clarification', async () => {
    const harness = makeChartHarness();
    harness.adapters.addIndicator?.('ema', { uid: 'ema_20', period: 20 });
    const beforeSnapshot = harness.snapshot();

    const pending = makeSignedPendingClarification({
      prompt: 'Remove all indicators',
      operation: 'remove_indicator',
      primaryIntent: 'chart_action',
      candidates: [{ id: 'all', name: 'All indicators' }],
    });
    const verified = await verifyAndExchangeClarificationGrant({
      secret: TEST_SIGNING_SECRET,
      replayStore: new InMemoryClarificationReplayStore(),
      input: {
        clarificationGrantToken: pending.serverGrantToken!,
        conversationId: 'conv_b4131',
        pendingClarificationId: pending.id,
        originatingRequestId: pending.originatingRequestId!,
        originatingMessageId: pending.originatingMessageId!,
        activeChart: {
          symbol: 'BTCUSDT',
          timeframe: '1h',
          indicators: [{ uid: 'ema_20', id: 'ema' }],
          drawings: [],
        },
        selectedCandidate: { id: 'all', name: 'All indicators' },
        action: { type: 'remove_indicator', indicatorId: 'all' },
      },
    });
    assert.equal(verified.ok, true);
    if (!verified.ok) return;

    // Without explicit approval -> awaiting_confirmation, chart untouched
    const unapproved = harness.runActionBatch(
      [{ id: 'rm_act_1', raw: { type: 'remove_indicator', indicatorId: 'all' } }],
      {
        autoApplyMode: true,
        approvedIds: new Set<string>(),
        authorizationContext: verified.authorizationContext,
        enforceAuthorization: true,
        origin: 'ai_model',
      }
    );
    assert.equal(unapproved.results[0].status, 'awaiting_approval');
    assert.equal(harness.snapshot(), beforeSnapshot);

    // With explicit approval -> Phase 2 verification runs and action applies
    const destrExecVerified = await withStubbedGlobalFetch(async () => {
        const res = await verifyAndConsumeExecutionGrant({
          secret: TEST_SIGNING_SECRET,
          replayStore: new InMemoryClarificationReplayStore(),
          input: {
            executionGrantToken: verified.executionGrantToken,
            parentGrantId: verified.grantId,
            conversationId: 'conv_b4131',
            pendingClarificationId: pending.id,
            originatingRequestId: pending.originatingRequestId ?? '',
            originatingMessageId: pending.originatingMessageId ?? '',
            activeChart: {
              symbol: 'BTCUSDT',
              timeframe: '1h',
              indicators: [{ uid: 'ema_20', id: 'ema' }],
              drawings: [],
            },
            action: { type: 'remove_indicator', indicatorId: 'all' },
          },
        });
        return new Response(
          JSON.stringify(
            res.ok ? res : { ok: false, errorKind: res.errorKind, error: res.reason }
          ),
          { status: res.ok ? 200 : res.status, headers: { 'Content-Type': 'application/json' } }
        );
      }, () => verifyExecutionGrantWithServer({
      authorizationContext: verified.authorizationContext,
      action: { type: 'remove_indicator', indicatorId: 'all' },
      activeConversationId: 'conv_b4131',
      activeChart: harness.getChart(),    }));
    assert.equal(destrExecVerified.ok, true);
    if (!destrExecVerified.ok) return;

    const approved = harness.runActionBatch(
      [{ id: 'rm_act_1', raw: { type: 'remove_indicator', indicatorId: 'all' } }],
      {
        autoApplyMode: true,
        approvedIds: new Set<string>(['rm_act_1']),
        authorizationContext: verified.authorizationContext,
        enforceAuthorization: true,
        origin: 'user_confirmed',
        executionCapability: destrExecVerified.executionCapability,
      }
    );
    assert.equal(approved.results[0].status, 'applied');
    assert.equal(harness.getChart().indicators.length, 0);
  });
});

describe('MEVO CHARTS — Batch 4.1.3.1 Part C: trusted_app Hardening & Local Follow-Up Capability', () => {
  it('allows legitimate deterministic local follow-up ("Actually, make it 50" & "Change it back") via unforgeable single-use token', () => {
    const harness = makeChartHarness();
    harness.adapters.addIndicator?.('ema', { uid: 'ema_20', period: 20 });

    let mem = createEmptyConversationMemory('conv_local', harness.getChart());
    mem = recordExecutionInMemory(mem, {
      actionId: 'seed_1',
      fingerprint: 'modify_indicator:ema:20',
      toolName: 'modify_indicator',
      status: 'applied',
      summary: 'Modified EMA to 20',
      rawAction: { type: 'modify_indicator', uid: 'ema_20', indicatorId: 'ema', period: 20 },
      updatedRefs: {
        lastIndicatorUid: 'ema_20',
        lastIndicatorId: 'ema',
      },
      chartAfter: harness.getChart(),
    });

    const modRes = resolveFollowUpWithMemory('Actually, make it 50', mem, harness.getChart());
    assert.equal(modRes.kind, 'action');
    if (modRes.kind !== 'action') return;
    assert.ok(modRes.localFollowUpToken, 'Must mint unforgeable localFollowUpToken');

    const batch1 = harness.runActionBatch(
      [{ id: 'local_mod_1', raw: modRes.action }],
      {
        autoApplyMode: true,
        localFollowUpToken: modRes.localFollowUpToken,
      }
    );
    assert.equal(batch1.results[0].status, 'applied');
    assert.equal(harness.getChart().indicators[0].period, 50);

    // Replaying the same localFollowUpToken MUST fail
    const snapshotAfterMod = harness.snapshot();
    const replayedBatch = harness.runActionBatch(
      [{ id: 'local_mod_replay', raw: modRes.action }],
      {
        autoApplyMode: true,
        localFollowUpToken: modRes.localFollowUpToken,
      }
    );
    assert.equal(replayedBatch.results[0].status, 'failed');
    assert.equal(harness.snapshot(), snapshotAfterMod);

    // "Change it back" uses previousCorrections saved by modRes.nextMemory
    const revertRes = resolveFollowUpWithMemory('Change it back', modRes.nextMemory, harness.getChart());
    assert.equal(revertRes.kind, 'action');
    if (revertRes.kind !== 'action') return;
    assert.ok(revertRes.localFollowUpToken);

    const batch2 = harness.runActionBatch(
      [{ id: 'local_revert_1', raw: revertRes.action }],
      {
        autoApplyMode: true,
        localFollowUpToken: revertRes.localFollowUpToken,
      }
    );
    assert.equal(batch2.results[0].status, 'applied');
    assert.equal(harness.getChart().indicators[0].period, 20);
  });

  it('rejects string origin "trusted_app", forged flags, cloned tokens, tampered actions, and structured fallbacks on read-only turns', () => {
    const harness = makeChartHarness();
    harness.adapters.addIndicator?.('ema', { uid: 'ema_20', period: 20 });
    const beforeSnapshot = harness.snapshot();

    // 1. String origin: 'trusted_app' MUST fail closed
    const forgedOrigin = harness.runActionBatch(
      [
        {
          id: 'forged_1',
          raw: { type: 'modify_indicator', uid: 'ema_20', indicatorId: 'ema', period: 99 },
        },
      ],
      {
        autoApplyMode: true,
        origin: 'trusted_app',
      }
    );
    assert.equal(forgedOrigin.results[0].status, 'failed');
    assert.equal(harness.snapshot(), beforeSnapshot);

    // 2. Forged flags on action payload
    const { authContext: readOnlyCtx } = makeRealAuthContext({
      prompt: 'Explain EMA',
      isReadOnlyQuestion: true,
    });
    const forgedPayload = harness.runActionBatch(
      [
        {
          id: 'forged_2',
          raw: {
            type: 'modify_indicator',
            uid: 'ema_20',
            indicatorId: 'ema',
            period: 99,
            origin: 'trusted_app',
            bypassAuth: true,
            serverProvenanceVerified: true,
          },
        },
      ],
      {
        autoApplyMode: true,
        authorizationContext: readOnlyCtx,
        enforceAuthorization: true,
        origin: 'ai_model',
      }
    );
    assert.equal(forgedPayload.results[0].status, 'failed');
    assert.equal(harness.snapshot(), beforeSnapshot);

    // 3. Cloned / serialized token object fails WeakMap verification
    const genuineToken = mintLocalFollowUpToken({
      type: 'modify_indicator',
      uid: 'ema_20',
      indicatorId: 'ema',
      period: 55,
    });
    assert.ok(genuineToken);
    const clonedToken = JSON.parse(JSON.stringify(genuineToken)) as LocalFollowUpToken;
    const clonedAttempt = harness.runActionBatch(
      [
        {
          id: 'cloned_1',
          raw: { type: 'modify_indicator', uid: 'ema_20', indicatorId: 'ema', period: 55 },
        },
      ],
      {
        autoApplyMode: true,
        localFollowUpToken: clonedToken,
      }
    );
    assert.equal(clonedAttempt.results[0].status, 'failed');
    assert.equal(harness.snapshot(), beforeSnapshot);

    // 4. Valid token used with tampered action (period changed) MUST fail
    const tamperedAttempt = harness.runActionBatch(
      [
        {
          id: 'tampered_1',
          raw: { type: 'modify_indicator', uid: 'ema_20', indicatorId: 'ema', period: 200 },
        },
      ],
      {
        autoApplyMode: true,
        localFollowUpToken: genuineToken,
      }
    );
    assert.equal(tamperedAttempt.results[0].status, 'failed');
    assert.equal(harness.snapshot(), beforeSnapshot);

    // 5. Minting a local follow-up token for destructive remove_indicator is refused
    assert.equal(
      mintLocalFollowUpToken({ type: 'remove_indicator', uid: 'ema_20', indicatorId: 'ema' }),
      null
    );
  });
});
