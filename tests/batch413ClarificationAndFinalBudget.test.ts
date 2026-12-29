import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createAiChatHandler } from '../server/aiChatHandler';
import { type ConnectedAiModel, SUPPORTED_GEMINI_MODELS } from '../server/aiModels';
import {
  InMemoryClarificationReplayStore,
  verifyAndConsumeExecutionGrant,
  verifyAndExchangeClarificationGrant,
} from '../server/clarificationGrant';
import { ConcurrencyGuard } from '../server/requestProtection';
import {
  type ActionExecutionAdapters,
  type ActionExecutionItem,
  type ActionExecutionOrigin,
  executeValidatedActionBatch,
  type OverlayStateSnapshot,
} from '../src/engine/ai/actionExecutor';
import {
  createEmptyConversationMemory,
  resolveFollowUpWithMemory,
} from '../src/engine/ai/conversationMemory';
import { runIterativeAiTurn } from '../src/engine/ai/iterativeOrchestrator';
import type { VerifiedExecutionCapability } from '../src/engine/ai/clarificationCapability';
import { verifyExecutionGrantWithServer } from '../src/engine/ai/clarificationClient';
import {
  authorizeChartActionExecution,
  buildCompactGuidanceBlock,
  canonicalizeActionScope,
  CLARIFICATION_TTL_MS,
  computeNormalizationSummary,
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


const TEST_CONNECTED_MODELS: ConnectedAiModel[] = SUPPORTED_GEMINI_MODELS.map((m) => ({
  ...m,
  connected: true,
}));

function makeMockBars(count = 60): Bar[] {
  const bars: Bar[] = [];
  const start = Date.UTC(2026, 0, 1);
  for (let i = 0; i < count; i++) {
    const c = 92_000 + i * 20;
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
    id: 'chart_b413_test',
    viewId: 'view_b413',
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
      const canonicalUid = opts?.uid || `uid_b413_${indSeq++}`;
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
    removeDrawing: (id) => {
      const before = chart.drawings.length;
      chart = { ...chart, drawings: chart.drawings.filter((d) => d.id !== id) };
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

  const runActionBatch = (
    items: ActionExecutionItem[],
    opts?: {
      approvedIds?: ReadonlySet<string>;
      autoApplyMode?: boolean;
      authorizationContext?: ActionAuthorizationContext | null;
      enforceAuthorization?: boolean;
      origin?: ActionExecutionOrigin;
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
        origin: opts?.origin,
        executionCapability: opts?.executionCapability,
      },
      adapters
    );

  return {
    getChart: () => chart,
    getBars: () => bars,
    getOverlays: () => overlays,
    adapters,
    runActionBatch,
  };
}

/**
 * Helper building a genuine clarification_tools context derived from the server's
 * actual planSkillsForRequest + resolveEffectiveSkillTools + createActionAuthorizationContext.
 */
function makeRealClarificationContext(params: {
  prompt: string;
  conversationId?: string;
  originatingRequestId?: string;
  originatingMessageId?: string;
  symbol?: string;
  timeframe?: string;
  isReadOnlyQuestion?: boolean;
  isStrategyResearchTurn?: boolean;
}) {
  const plan = planSkillsForRequest({
    prompt: params.prompt,
    semantic: {
      primaryIntent: params.isReadOnlyQuestion
        ? 'explain'
        : params.isStrategyResearchTurn
          ? 'script_or_strategy'
          : 'modify_indicator',
      requiresChartMutation: !params.isReadOnlyQuestion && !params.isStrategyResearchTurn,
      requiresToolCall: true,
      shouldClarify: true,
      ambiguousReferences: ['EMA'],
      targetObjects: ['EMA'],
      requestedOperations: ['modify_indicator'],
      confidence: 0.72,
      reasoningSummary: 'Multiple matching EMA indicators require clarification.',
    },
  });
  const effectiveToolRes = resolveEffectiveSkillTools({
    plan,
    isReadOnlyQuestion: Boolean(params.isReadOnlyQuestion),
    isClarificationTurn: true,
    isStrategyResearchTurn: Boolean(params.isStrategyResearchTurn),
  });
  const authContext = createActionAuthorizationContext({
    plan,
    effectiveToolRes,
    effectiveToolMode: effectiveToolRes.toolMode,
    isReadOnlyQuestion: Boolean(params.isReadOnlyQuestion),
    isClarificationTurn: true,
    isStrategyResearchTurn: Boolean(params.isStrategyResearchTurn),
    conversationId: params.conversationId ?? 'conv_b413',
    originatingRequestId: params.originatingRequestId ?? 'req_b413_iter0',
    originatingMessageId: params.originatingMessageId ?? 'amsg_b413',
    originatingChartSymbol: params.symbol ?? 'BTCUSDT',
    originatingChartTimeframe: params.timeframe ?? '1h',
  });
  return { plan, effectiveToolRes, authContext };
}

function makePendingClarificationFromRealCtx(params: {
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
  createdAtMs?: number;
  expiresAtMs?: number;
  isReadOnlyQuestion?: boolean;
  isStrategyResearchTurn?: boolean;
}): PendingClarification {
  const { authContext } = makeRealClarificationContext({
    prompt: params.prompt,
    conversationId: params.conversationId,
    originatingRequestId: params.originatingRequestId,
    originatingMessageId: params.originatingMessageId,
    symbol: params.symbol,
    timeframe: params.timeframe,
    isReadOnlyQuestion: params.isReadOnlyQuestion,
    isStrategyResearchTurn: params.isStrategyResearchTurn,
  });
  const createdAtMs = params.createdAtMs ?? Date.now();
  return {
    id: params.id ?? 'clar_b413_1',
    conversationId: params.conversationId ?? 'conv_b413',
    originalInstruction: params.prompt,
    question: 'Which indicator would you like to target?',
    operation: params.operation,
    pendingParameters: params.pendingParameters,
    candidates: params.candidates,
    createdAtMs,
    expiresAtMs: params.expiresAtMs ?? createdAtMs + CLARIFICATION_TTL_MS,
    chartContext: { symbol: params.symbol ?? 'BTCUSDT', timeframe: params.timeframe ?? '1h' },
    originatingRequestId: params.originatingRequestId ?? 'req_b413_iter0',
    originatingMessageId: params.originatingMessageId ?? 'amsg_b413',
    actionAuthorization: authContext,
  };
}

function createBridgedFetch(handler: ReturnType<typeof createAiChatHandler>): typeof fetch {
  return async (_url, init) => {
    const chunks: string[] = [];
    const fakeReq = {
      headers: { 'content-type': 'application/json' },
      body: JSON.parse(String(init?.body || '{}')),
    };
    const fakeRes = {
      headersSent: false,
      writableEnded: false,
      status() {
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
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    });
  };
}

describe('MEVO CHARTS — Batch 4.1.3 A: Actual Clarification Permission Restoration', () => {
  it('B4.1.3-01..07: end-to-end server clarification -> memory -> user selection -> scoped grant allows ONLY modify_indicator', async () => {
    const harness = makeChartHarness();
    harness.adapters.addIndicator?.('ema', { uid: 'ema_20', period: 20 });
    harness.adapters.addIndicator?.('ema', { uid: 'ema_50', period: 50 });
    harness.adapters.addDrawing?.({
      id: 1,
      tool: 'trend',
      p1: 91000,
      p2: 92000,
      i1: 1,
      i2: 10,
      color: '#FFFFFF',
    });

    let callSeq = 0;
    const fakeClient = {
      interactions: {
        create: async (params: Record<string, unknown>) => {
          if (!params.stream) {
            // Structured interpreter call -> return nullish text so server uses deterministic fallback cleanly
            return { output_text: '' };
          }
          callSeq++;
          return {
            async *[Symbol.asyncIterator]() {
              if (callSeq === 1) {
                // Server emits real ask_clarification call on ambiguous EMA modification
                yield {
                  event_type: 'step.start',
                  index: 0,
                  step: {
                    type: 'function_call',
                    id: 'fc_clar_1',
                    name: 'ask_clarification',
                    arguments: {
                      operation: 'modify_indicator',
                      question: 'Which EMA should I change to 21?',
                      pendingParameters: { period: 21 },
                      candidates: [
                        { uid: 'ema_20', id: 'ema', name: 'EMA (20)' },
                        { uid: 'ema_50', id: 'ema', name: 'EMA (50)' },
                      ],
                    },
                  },
                };
                yield { event_type: 'step.stop', index: 0 };
              }
            },
          };
        },
      },
    };

    const testSecret = 'b413_test_only_signing_secret_32bytes_min';
    const replayStore = new InMemoryClarificationReplayStore();
    const handler = createAiChatHandler({
      concurrencyGuard: new ConcurrencyGuard(2, 1),
      discoverConnectedModels: async () => ({ models: TEST_CONNECTED_MODELS, error: null }),
      formatErrorMessage: (err) => ({ status: 500, message: (err as Error).message }),
      createGeminiClient: () => fakeClient as never,
      clarificationSigningSecret: testSecret,
    });

    const turn = await runIterativeAiTurn({
      prompt: 'Change that indicator to 21',
      requestedModel: 'gemini-flash-latest',
      history: [],
      conversationId: 'conv_e2e_clar',
      requestId: 'req_e2e_clar',
      aMsgId: 'amsg_e2e_clar',
      initialMemory: createEmptyConversationMemory('conv_e2e_clar', harness.getChart()),
      autoApply: true,
      signal: new AbortController().signal,
      fetchFn: createBridgedFetch(handler),
      buildQuantPayload: () => ({
        report: { symbol: 'BTCUSDT', timeframe: '1h', marketType: 'spot' },
        telemetry: 'Symbol=BTCUSDT | TF=1h | ActiveIndicators=[EMA(20), EMA(50)]',
      }),
      getChart: harness.getChart,
      getBars: harness.getBars,
      getOverlays: harness.getOverlays,
      runActionBatch: harness.runActionBatch,
    });

    // Real server clarification context captured
    const pending = turn.pendingClarification;
    assert.ok(pending, 'Expected server turn to emit pendingClarification');
    assert.ok(pending.serverGrantToken, 'Expected server-signed grant token on pendingClarification');
    assert.equal(pending.grantStatus, 'signed');
    assert.ok(pending.actionAuthorization, 'Expected actionAuthorization on pendingClarification');
    assert.equal(pending.actionAuthorization.toolMode, 'clarification_tools');
    assert.deepEqual(pending.actionAuthorization.permittedExecutionToolNames, [
      'inspect_chart_state',
      'ask_clarification',
    ]);
    assert.equal(pending.originatingRequestId, 'req_e2e_clar_iter0');
    assert.equal(pending.originatingMessageId, 'amsg_e2e_clar');
    assert.equal(pending.actionAuthorization.originatingRequestId, 'req_e2e_clar_iter0');
    assert.equal(pending.actionAuthorization.originatingMessageId, 'amsg_e2e_clar');
    assert.equal(pending.actionAuthorization.conversationId, 'conv_e2e_clar');
    assert.ok(pending.actionAuthorization.originatingPermittedToolNames?.includes('modify_indicator'));

    // While pending, mutations remain strictly blocked
    assert.equal(
      authorizeChartActionExecution(
        { type: 'modify_indicator', indicatorId: 'ema', uid: 'ema_20', period: 21 },
        pending.actionAuthorization
      ).allowed,
      false
    );

    // User selects "the first one"
    const resolution = resolveFollowUpWithMemory('the first one', turn.workingMemory, harness.getChart());
    assert.equal(resolution.kind, 'action');
    if (resolution.kind !== 'action') return;

    const exchanged = await verifyAndExchangeClarificationGrant({
      secret: testSecret,
      replayStore,
      input: {
        clarificationGrantToken: pending.serverGrantToken!,
        conversationId: 'conv_e2e_clar',
        pendingClarificationId: pending.id,
        originatingRequestId: 'req_e2e_clar_iter0',
        originatingMessageId: 'amsg_e2e_clar',
        activeChart: {
          symbol: harness.getChart().symbol,
          timeframe: harness.getChart().tf,
          indicators: harness.getChart().indicators.map((i) => ({ uid: i.uid, id: i.id })),
          drawings: harness.getChart().drawings.map((d) => ({ id: d.id, tool: d.tool })),
        },
        selectedCandidate: resolution.selectedCandidate ?? null,
        action: resolution.action,
      },
    });
    assert.equal(exchanged.ok, true);
    if (!exchanged.ok) return;

    const grant = deriveClarificationResolutionAuthorization({
      pendingClarification: resolution.pendingClarification,
      action: resolution.action,
      selectedCandidate: resolution.selectedCandidate,
      activeConversationId: 'conv_e2e_clar',
      activeChart: harness.getChart(),
      expectedPendingClarificationId: pending.id,
      expectedOriginatingRequestId: 'req_e2e_clar_iter0',
      expectedOriginatingMessageId: 'amsg_e2e_clar',
      serverProvenance: {
        verified: true,
        grantId: exchanged.grantId,
        actionDigest: exchanged.actionDigest,
        executionGrantToken: exchanged.executionGrantToken,
        replayScope: exchanged.replayScope,
      },
    });
    assert.equal(grant.ok, true);
    if (!grant.ok) return;

    // Narrow single-operation grant
    assert.deepEqual(grant.authorizationContext.permittedExecutionToolNames, ['modify_indicator']);
    assert.equal(grant.authorizationContext.resolvedOperation, 'modify_indicator');
    assert.equal(grant.authorizationContext.serverProvenanceVerified, true);

    // Phase 2 server verification & consumption via controlled client verification flow
    const p2Client = await withStubbedGlobalFetch(async () => {
        const res = await verifyAndConsumeExecutionGrant({
          secret: testSecret,
          replayStore,
          input: {
            executionGrantToken: exchanged.executionGrantToken,
            parentGrantId: exchanged.grantId,
            conversationId: 'conv_e2e_clar',
            pendingClarificationId: pending.id,
            originatingRequestId: 'req_e2e_clar_iter0',
            originatingMessageId: 'amsg_e2e_clar',
            activeChart: {
              symbol: harness.getChart().symbol,
              timeframe: harness.getChart().tf,
              indicators: harness.getChart().indicators.map((i) => ({ uid: i.uid, id: i.id })),
              drawings: harness.getChart().drawings.map((d) => ({ id: d.id, tool: d.tool })),
            },
            action: resolution.action,
          },
        });
        return new Response(
          JSON.stringify(
            res.ok
              ? res
              : { ok: false, errorKind: res.errorKind, error: res.reason }
          ),
          { status: res.ok ? 200 : res.status, headers: { 'Content-Type': 'application/json' } }
        );
      }, () => verifyExecutionGrantWithServer({
      authorizationContext: exchanged.authorizationContext,
      action: resolution.action,
      activeConversationId: 'conv_e2e_clar',
      activeChart: harness.getChart(),    }));
    assert.equal(p2Client.ok, true);
    if (!p2Client.ok) return;

    // Intended modification executes
    const batch = harness.runActionBatch([{ id: 'act_mod_1', raw: resolution.action }], {
      autoApplyMode: true,
      approvedIds: new Set<string>(),
      authorizationContext: exchanged.authorizationContext,
      enforceAuthorization: true,
      origin: 'ai_model',
      executionCapability: p2Client.executionCapability,
    });
    assert.equal(batch.appliedCount, 1);
    assert.equal(harness.getChart().indicators.find((i) => i.uid === 'ema_20')?.period, 21);

    // Unrelated chart operations remain strictly rejected under the resolved grant
    for (const blockedOp of [
      { type: 'clear_drawings' },
      { type: 'remove_indicator', indicatorId: 'ema', uid: 'ema_50' },
      { type: 'set_chart', symbol: 'ETHUSDT' },
      { type: 'set_overlay', overlay: 'vp', enabled: true },
      { type: 'add_drawing', tool: 'hline', p1: 90000 },
      { type: 'unknown_operation' },
    ]) {
      const dec = authorizeChartActionExecution(blockedOp, grant.authorizationContext);
      assert.equal(dec.allowed, false, `Expected ${blockedOp.type} to remain blocked`);
    }
    assert.equal(harness.getChart().drawings.length, 1);
  });

  it('B4.1.3-08: missing or invalid original permissions fail closed', () => {
    const harness = makeChartHarness();
    harness.adapters.addIndicator?.('ema', { uid: 'ema_20', period: 20 });

    const pendingMissing = makePendingClarificationFromRealCtx({
      prompt: 'Change EMA period to 21',
      operation: 'modify_indicator',
      candidates: [{ uid: 'ema_20', id: 'ema', name: 'EMA (20)' }],
    });
    pendingMissing.actionAuthorization = null;

    const missingGrant = deriveClarificationResolutionAuthorization({
      pendingClarification: pendingMissing,
      action: { type: 'modify_indicator', indicatorId: 'ema', uid: 'ema_20', period: 21 },
      selectedCandidate: pendingMissing.candidates[0],
      activeConversationId: 'conv_b413',
      activeChart: harness.getChart(),
    });
    assert.equal(missingGrant.ok, false);
    if (!missingGrant.ok) assert.equal(missingGrant.errorKind, 'missing_authorization_context');

    const pendingInvalid = makePendingClarificationFromRealCtx({
      prompt: 'Change EMA period to 21',
      operation: 'modify_indicator',
      candidates: [{ uid: 'ema_20', id: 'ema', name: 'EMA (20)' }],
    });
    pendingInvalid.actionAuthorization = {
      ...pendingInvalid.actionAuthorization!,
      planValid: false,
      planStatus: 'error',
      planningError: 'broken plan',
    };
    const invalidGrant = deriveClarificationResolutionAuthorization({
      pendingClarification: pendingInvalid,
      action: { type: 'modify_indicator', indicatorId: 'ema', uid: 'ema_20', period: 21 },
      selectedCandidate: pendingInvalid.candidates[0],
      activeConversationId: 'conv_b413',
      activeChart: harness.getChart(),
    });
    assert.equal(invalidGrant.ok, false);
    if (!invalidGrant.ok) assert.equal(invalidGrant.errorKind, 'invalid_skill_plan');
  });
});

describe('MEVO CHARTS — Batch 4.1.3 B: Request and Context Integrity', () => {
  it('B4.1.3-09..17: validates request ID, message ID, conversation ID, clarification ID, expiry, chart symbol/tf, candidate existence, and operation match', () => {
    const harness = makeChartHarness();
    harness.adapters.addIndicator?.('ema', { uid: 'ema_20', period: 20 });

    const pending = makePendingClarificationFromRealCtx({
      id: 'clar_strict_1',
      prompt: 'Change EMA period to 21',
      operation: 'modify_indicator',
      pendingParameters: { period: 21 },
      candidates: [{ uid: 'ema_20', id: 'ema', name: 'EMA (20)' }],
      conversationId: 'conv_strict',
      originatingRequestId: 'req_strict',
      originatingMessageId: 'msg_strict',
      symbol: 'BTCUSDT',
      timeframe: '1h',
    });
    const validAction = { type: 'modify_indicator', indicatorId: 'ema', uid: 'ema_20', period: 21 };

    // 9. Matching IDs allow resolution
    const okGrant = deriveClarificationResolutionAuthorization({
      pendingClarification: pending,
      action: validAction,
      selectedCandidate: pending.candidates[0],
      activeConversationId: 'conv_strict',
      activeChart: harness.getChart(),
      expectedPendingClarificationId: 'clar_strict_1',
      expectedOriginatingRequestId: 'req_strict',
      expectedOriginatingMessageId: 'msg_strict',
    });
    assert.equal(okGrant.ok, true);

    // 10. Mismatched originating request ID
    const badReq = deriveClarificationResolutionAuthorization({
      pendingClarification: pending,
      action: validAction,
      selectedCandidate: pending.candidates[0],
      activeConversationId: 'conv_strict',
      activeChart: harness.getChart(),
      expectedOriginatingRequestId: 'req_other',
    });
    assert.equal(badReq.ok, false);
    if (!badReq.ok) assert.equal(badReq.errorKind, 'context_mismatch');

    // 11. Mismatched originating message ID
    const badMsg = deriveClarificationResolutionAuthorization({
      pendingClarification: pending,
      action: validAction,
      selectedCandidate: pending.candidates[0],
      activeConversationId: 'conv_strict',
      activeChart: harness.getChart(),
      expectedOriginatingMessageId: 'msg_other',
    });
    assert.equal(badMsg.ok, false);
    if (!badMsg.ok) assert.equal(badMsg.errorKind, 'context_mismatch');

    // 12. Different conversation
    const badConv = deriveClarificationResolutionAuthorization({
      pendingClarification: pending,
      action: validAction,
      selectedCandidate: pending.candidates[0],
      activeConversationId: 'conv_other',
      activeChart: harness.getChart(),
    });
    assert.equal(badConv.ok, false);
    if (!badConv.ok) assert.equal(badConv.errorKind, 'context_mismatch');

    // 13. Different pending clarification ID
    const badClarId = deriveClarificationResolutionAuthorization({
      pendingClarification: pending,
      action: validAction,
      selectedCandidate: pending.candidates[0],
      activeConversationId: 'conv_strict',
      activeChart: harness.getChart(),
      expectedPendingClarificationId: 'clar_other',
    });
    assert.equal(badClarId.ok, false);
    if (!badClarId.ok) assert.equal(badClarId.errorKind, 'context_mismatch');

    // 14. Expired clarification
    const expiredGrant = deriveClarificationResolutionAuthorization({
      pendingClarification: pending,
      action: validAction,
      selectedCandidate: pending.candidates[0],
      activeConversationId: 'conv_strict',
      activeChart: harness.getChart(),
      nowMs: (pending.expiresAtMs ?? Date.now()) + 1_000,
    });
    assert.equal(expiredGrant.ok, false);
    if (!expiredGrant.ok) assert.equal(expiredGrant.errorKind, 'expired_clarification');

    // 15. Changed chart symbol / timeframe
    const badChart = deriveClarificationResolutionAuthorization({
      pendingClarification: pending,
      action: validAction,
      selectedCandidate: pending.candidates[0],
      activeConversationId: 'conv_strict',
      activeChart: { ...harness.getChart(), symbol: 'ETHUSDT', tf: '4h' },
    });
    assert.equal(badChart.ok, false);
    if (!badChart.ok) assert.equal(badChart.errorKind, 'context_mismatch');

    // 16. Unavailable selected object
    const badCand = deriveClarificationResolutionAuthorization({
      pendingClarification: pending,
      action: validAction,
      selectedCandidate: { uid: 'ema_deleted', id: 'ema', name: 'EMA (99)' },
      activeConversationId: 'conv_strict',
      activeChart: harness.getChart(),
    });
    assert.equal(badCand.ok, false);
    if (!badCand.ok) assert.equal(badCand.errorKind, 'invalid_candidate');

    // 17. Generated action differs from original requested operation
    const badOp = deriveClarificationResolutionAuthorization({
      pendingClarification: pending,
      action: { type: 'remove_indicator', indicatorId: 'ema', uid: 'ema_20' },
      selectedCandidate: pending.candidates[0],
      activeConversationId: 'conv_strict',
      activeChart: harness.getChart(),
    });
    assert.equal(badOp.ok, false);
    if (!badOp.ok) assert.equal(badOp.errorKind, 'operation_mismatch');
  });
});

describe('MEVO CHARTS — Batch 4.1.3 C: Read-Only & Scope Restrictions', () => {
  it('B4.1.3-18..20: read-only and strategy-research contexts never upgrade to chart mutations', () => {
    const harness = makeChartHarness();
    harness.adapters.addIndicator?.('rsi', { uid: 'rsi_1', period: 14 });

    const roPending = makePendingClarificationFromRealCtx({
      prompt: 'Explain which RSI indicator is currently on my chart',
      operation: 'modify_indicator',
      candidates: [{ uid: 'rsi_1', id: 'rsi', name: 'RSI (14)' }],
      isReadOnlyQuestion: true,
    });
    const roGrant = deriveClarificationResolutionAuthorization({
      pendingClarification: roPending,
      action: { type: 'modify_indicator', indicatorId: 'rsi', uid: 'rsi_1', period: 21 },
      selectedCandidate: roPending.candidates[0],
      activeConversationId: 'conv_b413',
      activeChart: harness.getChart(),
    });
    assert.equal(roGrant.ok, false);
    if (!roGrant.ok) assert.equal(roGrant.errorKind, 'readonly_blocked');

    const stratPending = makePendingClarificationFromRealCtx({
      prompt: 'Backtest a strategy using RSI signals',
      operation: 'modify_indicator',
      candidates: [{ uid: 'rsi_1', id: 'rsi', name: 'RSI (14)' }],
      isStrategyResearchTurn: true,
    });
    const stratGrant = deriveClarificationResolutionAuthorization({
      pendingClarification: stratPending,
      action: { type: 'modify_indicator', indicatorId: 'rsi', uid: 'rsi_1', period: 21 },
      selectedCandidate: stratPending.candidates[0],
      activeConversationId: 'conv_b413',
      activeChart: harness.getChart(),
    });
    assert.equal(stratGrant.ok, false);
    if (!stratGrant.ok) assert.equal(stratGrant.errorKind, 'readonly_blocked');

    // Original plan did not include clear_drawings -> clarification cannot grant extra permissions
    const scopePending = makePendingClarificationFromRealCtx({
      prompt: 'Modify EMA indicator period to 21',
      operation: 'modify_indicator',
      candidates: [{ uid: 'rsi_1', id: 'rsi', name: 'RSI (14)' }],
    });
    assert.equal(scopePending.actionAuthorization?.originatingPermittedToolNames?.includes('clear_drawings'), false);
    assert.equal(
      authorizeChartActionExecution(
        {
          ...scopePending.actionAuthorization!,
          isClarificationTurn: false,
          requiresClarification: false,
          isResolvedClarification: true,
          resolvedOperation: 'clear_drawings',
          permittedExecutionToolNames: ['clear_drawings'],
        },
        scopePending.actionAuthorization
      ).allowed,
      false
    );
  });
});

describe('MEVO CHARTS — Batch 4.1.3 D: Destructive Approval Separation', () => {
  it('B4.1.3-21..25: destructive clarification still pauses for approval, honors explicit confirm, rejects unauthorized, and leaves chart untouched', async () => {
    const harness = makeChartHarness();
    harness.adapters.addIndicator?.('rsi', { uid: 'rsi_1', period: 14 });
    harness.adapters.addIndicator?.('ema', { uid: 'ema_1', period: 20 });

    const pending = makePendingClarificationFromRealCtx({
      prompt: 'Remove RSI and EMA indicators from my chart',
      operation: 'remove_indicator',
      candidates: [{ id: 'all', name: 'All indicators' }],
    });
    const destrAction = { type: 'remove_indicator', indicatorId: 'all' };

    const grant = deriveClarificationResolutionAuthorization({
      pendingClarification: pending,
      action: destrAction,
      selectedCandidate: pending.candidates[0],
      activeConversationId: 'conv_b413',
      activeChart: harness.getChart(),
      serverProvenance: {
        verified: true,
        grantId: 'test_grant_destr_01',
        actionDigest: 'test_digest_destr_01',
        executionGrantToken: 'test_exec_destr_01',
        replayScope: 'single-instance-memory',
      },
    });
    assert.equal(grant.ok, true);
    if (!grant.ok) return;

    // 21 & 22: autoApply=true does NOT bypass confirmation
    const waitingBatch = harness.runActionBatch([{ id: 'rm_clar_1', raw: destrAction }], {
      autoApplyMode: true,
      approvedIds: new Set<string>(),
      authorizationContext: grant.authorizationContext,
      enforceAuthorization: true,
      origin: 'ai_model',
    });
    assert.equal(waitingBatch.appliedCount, 0);
    assert.equal(waitingBatch.results[0].status, 'awaiting_approval');
    assert.equal(harness.getChart().indicators.length, 2);

    // 24 & 25: unauthorized destructive op remains rejected even with user_confirmed
    const beforeDenied = JSON.stringify(harness.getChart());
    const deniedBatch = harness.runActionBatch([{ id: 'denied_clear_1', raw: { type: 'clear_drawings' } }], {
      autoApplyMode: false,
      approvedIds: new Set(['denied_clear_1']),
      authorizationContext: grant.authorizationContext,
      enforceAuthorization: true,
      origin: 'user_confirmed',
    });
    assert.equal(deniedBatch.appliedCount, 0);
    assert.equal(deniedBatch.results[0].status, 'failed');
    assert.equal(JSON.stringify(harness.getChart()), beforeDenied);

    // 23: explicit confirmation allows authorized destructive op with verified Phase 2 capability
    const destrScope = canonicalizeActionScope(destrAction);
    const destrAuthCtx: ActionAuthorizationContext = {
      ...grant.authorizationContext,
      serverExecutionGrantId: 'test_exec_id_destr_01',
    };
    const destrP2 = await withStubbedGlobalFetch(async () =>
        new Response(
          JSON.stringify({
            ok: true,
            executionGrantId: 'test_exec_id_destr_01',
            parentGrantId: 'test_grant_destr_01',
            canonicalOperation: destrScope.canonicalTool || 'remove_indicator',
            canonicalActionKey: destrScope.canonicalKey,
            actionDigest: 'test_digest_destr_01',
            verifiedAtMs: Date.now(),
            replayScope: 'single-instance-memory',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ), () => verifyExecutionGrantWithServer({
      authorizationContext: destrAuthCtx,
      action: destrAction,
      activeConversationId: 'conv_b413',
      activeChart: harness.getChart(),    }));
    assert.equal(destrP2.ok, true);
    if (!destrP2.ok) return;
    const confirmedBatch = harness.runActionBatch([{ id: 'rm_clar_1', raw: destrAction }], {
      autoApplyMode: false,
      approvedIds: new Set(['rm_clar_1']),
      authorizationContext: destrAuthCtx,
      enforceAuthorization: true,
      origin: 'user_confirmed',
      executionCapability: destrP2.executionCapability,
    });
    assert.equal(confirmedBatch.appliedCount, 1);
    assert.equal(confirmedBatch.results[0].status, 'applied');
    assert.equal(harness.getChart().indicators.length, 0);
  });
});

describe('MEVO CHARTS — Batch 4.1.3 E: Final Guidance Budget Enforcement', () => {
  it('B4.1.3-26..30: full guidance measurement includes normalization, self-correction, compound, auditor, and conflict-resolution sections', () => {
    const plan = planSkillsForRequest({
      prompt:
        'uh explain how RSI works and actually instead of that draw a trendline and analyze volume order flow on BTCUSDT',
      isVoiceTranscript: true,
      requireAuditor: true,
      maxSkillPromptChars: 2100,
    });

    const sizes = plan.tokenBudget.sectionSizes;
    assert.ok(sizes, 'Expected sectionSizes diagnostics on tokenBudget');
    assert.ok((sizes.primary ?? 0) > 0);
    assert.ok((sizes.auditor ?? 0) > 0);
    assert.ok((sizes.normalization ?? 0) > 0);
    assert.ok(plan.promptGuidanceBlock.includes('Quality Auditor Gate'));
    assert.ok(plan.promptGuidanceBlock.includes('Conversational Normalization'));
    assert.equal(plan.tokenBudget.requiredChars, plan.promptGuidanceBlock.length);

    if (plan.conflictsResolved.length > 0) {
      assert.ok((sizes.conflicts ?? 0) > 0);
      assert.ok(plan.promptGuidanceBlock.includes('Conflict Resolution:'));
    }

    // Long self-correction note cannot silently overrun without reporting error
    const longCorrectionPrompt = `add RSI 14 actually instead of that analyze ${'momentum '.repeat(120)}divergence on BTCUSDT`;
    const longPlan = planSkillsForRequest({
      prompt: longCorrectionPrompt,
      maxSkillPromptChars: 2100,
    });
    if (longPlan.tokenBudget.requiredChars > 2100) {
      assert.equal(longPlan.planStatus, 'error');
      assert.equal(longPlan.unsatisfiableBudget, true);
      assert.ok(longPlan.tokenBudget.renderedChars <= 2100);
    } else {
      assert.equal(longPlan.planStatus, 'complete');
      assert.ok(longPlan.tokenBudget.requiredChars <= 2100);
    }

    // Fast-path normalization summary participates in measurement
    const normSum = computeNormalizationSummary(plan.normalization);
    assert.ok(normSum && normSum.length > 0);
    const fastBlock = buildCompactGuidanceBlock({
      primarySkill: plan.primarySkill,
      supportingSkills: [],
      auditorSkill: null,
      actionFastPath: true,
      maxChars: 620,
      normalizationSummary: normSum,
      conflictsResolved: plan.conflictsResolved,
    });
    assert.ok(fastBlock.sectionSizes.normalization > 0);
    assert.ok(fastBlock.renderedChars <= 620);
  });

  it('B4.1.3-31..37: deterministic optional pruning, preserved mandatory deps/auditor, explicit error on unsatisfiable budget, and never exceeding maxChars', () => {
    const prompt =
      'Audit my momentum strategy backtest, analyze market structure, order flow delta, RSI divergence, and multi-timeframe sessions on BTCUSDT';

    const p1 = planSkillsForRequest({ prompt, requireAuditor: true, maxSkillPromptChars: 1500 });
    const p2 = planSkillsForRequest({ prompt, requireAuditor: true, maxSkillPromptChars: 1500 });
    assert.deepEqual(p1.activatedSkillIds, p2.activatedSkillIds);
    assert.deepEqual(
      p1.prunedOptionalSkills.map((p) => p.skillId),
      p2.prunedOptionalSkills.map((p) => p.skillId)
    );
    assert.ok(p1.activatedSkillIds.includes('validation_quality_auditor'));
    assert.equal(p1.missingRequiredDependencies.length, 0);
    assert.ok(p1.tokenBudget.renderedChars <= 1500);

    // Unsatisfiable budget: complete mandatory guidance exceeds maxChars -> error, never complete
    const errPlan = planSkillsForRequest({
      prompt: 'Analyze market structure with volume profile and order flow',
      requireAuditor: true,
      maxSkillPromptChars: 400,
    });
    assert.equal(errPlan.planStatus, 'error');
    assert.equal(errPlan.unsatisfiableBudget, true);
    assert.ok(errPlan.tokenBudget.requiredChars > 400);
    assert.ok(errPlan.tokenBudget.renderedChars <= 400);
    assert.match(errPlan.planningError || '', /unsatisfiable character budget/i);

    // Fast-path 620-char mode
    const fastPlan = planSkillsForRequest({
      prompt: 'Add RSI 14 and draw a trendline',
      isActionFastPath: true,
    });
    assert.equal(fastPlan.tokenBudget.maxSkillPromptChars, 620);
    assert.ok(fastPlan.tokenBudget.renderedChars <= 620);
    if (fastPlan.planStatus === 'complete') {
      assert.ok(fastPlan.tokenBudget.requiredChars <= 620);
    }

    // Analytical 2100-char mode
    const analyticalPlan = planSkillsForRequest({
      prompt: 'Explain BTCUSDT market structure and volume order flow',
      isActionFastPath: false,
    });
    assert.equal(analyticalPlan.tokenBudget.maxSkillPromptChars, 2100);
    assert.ok(analyticalPlan.tokenBudget.renderedChars <= 2100);
    if (analyticalPlan.planStatus === 'complete') {
      assert.ok(analyticalPlan.tokenBudget.requiredChars <= 2100);
    }
  });

  it('B4.1.3-38: exact promptGuidanceBlock measured by router is injected verbatim into Gemini system_instruction', async () => {
    let capturedSystemInstruction = '';
    const prompt = 'Explain BTCUSDT market structure and RSI divergence';
    const expectedPlan = planSkillsForRequest({
      prompt,
      semantic: {
        primaryIntent: 'analyze',
        requiresChartMutation: false,
        requiresToolCall: false,
        shouldClarify: false,
        ambiguousReferences: [],
        targetObjects: [],
        requestedOperations: [],
        confidence: 0.9,
        reasoningSummary: 'Read-only analysis request',
      },
      isActionFastPath: false,
      activeSymbol: 'BTCUSDT',
      activeMarketType: 'spot',
      hasChartState: true,
    });

    const fakeClient = {
      interactions: {
        create: async (params: Record<string, unknown>) => {
          capturedSystemInstruction = String(params.system_instruction || '');
          return {
            async *[Symbol.asyncIterator]() {
              yield {
                event_type: 'step.delta',
                index: 0,
                delta: { type: 'text', text: 'Analysis complete.' },
              };
            },
          };
        },
      },
    };

    const handler = createAiChatHandler({
      concurrencyGuard: new ConcurrencyGuard(2, 1),
      discoverConnectedModels: async () => ({ models: TEST_CONNECTED_MODELS, error: null }),
      formatErrorMessage: (err) => ({ status: 500, message: (err as Error).message }),
      createGeminiClient: () => fakeClient as never,
    });

    const bridged = createBridgedFetch(handler);
    await bridged('/api/ai/chat', {
      method: 'POST',
      body: JSON.stringify({
        prompt,
        requestedModel: 'gemini-flash-latest',
        chartContext: 'Symbol=BTCUSDT | TF=1h | Market=spot',
        conversationId: 'conv_exact_prompt',
        requestId: 'req_exact_prompt',
        assistantMessageId: 'amsg_exact_prompt',
      }),
    });

    assert.ok(capturedSystemInstruction.length > 0);
    assert.ok(
      capturedSystemInstruction.includes(expectedPlan.promptGuidanceBlock),
      'Expected server Gemini system_instruction to contain exact measured promptGuidanceBlock'
    );
  });
});
