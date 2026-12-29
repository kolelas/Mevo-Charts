import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import type { Request, Response as ExpressResponse } from 'express';
import {
  createClarificationVerifyHandler,
  createExecutionVerifyHandler,
  createServerProcessId,
  InMemoryClarificationReplayStore,
  issueClarificationIntentGrant,
  verifyAndExchangeClarificationGrant,
} from '../server/clarificationGrant';
import {
  ApprovalLifecycleController,
  computeActionBindingFingerprint,
  executeApprovedActionWithLifecycle,
  makeApprovalKey,
  markActionResultCancelled,
  validateApprovalRecordFailClosed,
} from '../src/engine/ai/approvalLifecycle';
import * as clarificationCapabilityModule from '../src/engine/ai/clarificationCapability';
import {
  verifyClarificationGrantWithServer,
  verifyExecutionGrantWithServer,
} from '../src/engine/ai/clarificationClient';
import { createActionLedgerEntry } from '../src/engine/ai/conversationMemory';
import {
  createActionAuthorizationContext,
  planSkillsForRequest,
  resolveEffectiveSkillTools,
} from '../src/engine/ai/skills/index';
import type {
  AiActionAuthorizationContext,
  AiActionResultRecord,
  AiConversation,
  ChartConfig,
  PendingClarification,
} from '../src/types/mevo';

const TEST_SECRET = randomBytes(32).toString('base64');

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

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeChart(): ChartConfig {
  return {
    id: 'chart_main',
    symbol: 'BTCUSDT',
    tf: '1h',
    type: 'candles',
    marketType: 'spot',
    indicators: [
      { uid: 'ema_20', id: 'ema', period: 20, color: '#2EC4B6', width: 1.5, visible: true },
      { uid: 'ema_50', id: 'ema', period: 50, color: '#FF9F1C', width: 1.5, visible: true },
    ],
    drawings: [],
    logScale: false,
    autoScale: true,
    viewCount: 120,
    scrollOffset: 0,
    priceOffset: 0,
    priceScale: 1,
    showVolume: true,
  } as unknown as ChartConfig;
}

function makeOriginAuth(
  prompt: string,
  permittedTools: string[] = ['remove_indicator', 'modify_indicator', 'open_module']
): AiActionAuthorizationContext {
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
    originatingRequestId: 'req_1',
    originatingMessageId: 'msg_orig_1',
  });
  return {
    ...ctx,
    conversationId: 'conv_1',
    originatingChartSymbol: 'BTCUSDT',
    originatingChartTimeframe: '1h',
    originatingPermittedToolNames: permittedTools,
    permittedExecutionToolNames: permittedTools,
  };
}

function bridgeExpressHandler(
  handler: (req: Request, res: ExpressResponse) => unknown | Promise<unknown>
): typeof fetch {
  return async (_input, init) => {
    const body =
      typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    let statusCode = 200;
    let payload: unknown = {};
    const mockReq = {
      body,
      headers: { 'content-type': 'application/json' },
      header: (name: string) =>
        name.toLowerCase() === 'content-type' ? 'application/json' : undefined,
    } as unknown as Request;
    const mockRes = {
      status(code: number) {
        statusCode = code;
        return mockRes;
      },
      json(data: unknown) {
        payload = data;
        return mockRes;
      },
    } as unknown as ExpressResponse;
    await handler(mockReq, mockRes);
    return new Response(JSON.stringify(payload), {
      status: statusCode,
      headers: { 'Content-Type': 'application/json' },
    });
  };
}

function makeConversation(
  id: string,
  actionResults: AiActionResultRecord[],
  actionAuthorization?: AiActionAuthorizationContext | null
): AiConversation {
  return {
    id,
    title: `Conv ${id}`,
    symbol: 'BTCUSDT',
    updatedAt: '12:00',
    messages: [
      {
        id: 'msg_1',
        role: 'assistant',
        text: 'Please confirm this action.',
        timestamp: '12:00',
        status: 'complete',
        actionResults,
        ...(actionAuthorization !== undefined ? { actionAuthorization } : {}),
      },
    ],
  };
}

function pendingAction(overrides: Partial<AiActionResultRecord> = {}): AiActionResultRecord {
  return {
    id: 'act_1',
    label: 'Remove all indicators',
    status: 'awaiting_approval',
    message: 'Requires confirmation.',
    destructive: true,
    rawAction: { type: 'remove_indicator', indicatorId: 'all' },
    ...overrides,
  };
}

async function issueRealPhase1And2(params: {
  action?: Record<string, unknown>;
  ttlMs?: number;
  replayStore?: InMemoryClarificationReplayStore;
  bootId?: string;
  operation?: 'remove_indicator' | 'modify_indicator' | 'open_module';
}) {
  const replayStore = params.replayStore ?? new InMemoryClarificationReplayStore();
  const bootId = params.bootId ?? createServerProcessId();
  const op = params.operation ?? 'remove_indicator';
  const action = params.action ?? { type: 'remove_indicator', indicatorId: 'all' };
  const authCtx = makeOriginAuth('Remove all indicators', [op]);
  const issued = issueClarificationIntentGrant({
    secret: TEST_SECRET,
    replayStore,
    replayMode: 'single-instance-memory',
    serverProcessId: bootId,
    authContext: authCtx,
    pendingClarificationId: 'clar_1',
    operation: op,
    ...(params.ttlMs !== undefined ? { ttlMs: params.ttlMs } : {}),
  });
  assert.equal(issued.ok, true);
  if (!issued.ok) throw new Error('Failed to issue Phase 1 grant');

  const pending: PendingClarification = {
    id: 'clar_1',
    conversationId: 'conv_1',
    originalInstruction: 'Remove all indicators',
    question: 'Which indicator?',
    operation: op === 'open_module' ? 'general' : op,
    candidates: [{ id: 'all', name: 'All indicators' }],
    originatingRequestId: 'req_1',
    originatingMessageId: 'msg_orig_1',
    serverGrantToken: issued.token,
    grantId: issued.grantId,
    grantStatus: 'signed',
    actionAuthorization: authCtx,
  };

  const p1Handler = createClarificationVerifyHandler({
    signingSecret: TEST_SECRET,
    replayStore,
    replayMode: 'single-instance-memory',
    serverProcessId: bootId,
  });
  const p2Handler = createExecutionVerifyHandler({
    signingSecret: TEST_SECRET,
    replayStore,
    replayMode: 'single-instance-memory',
    serverProcessId: bootId,
  });

  return { replayStore, bootId, action, authCtx, issued, pending, p1Handler, p2Handler };
}

describe('MEVO CHARTS — Batch 4.1.3.4: Drawer Wiring & Verifier Bypass Lockdown', () => {
  it('integrates ApprovalLifecycleController into MevoAiDrawer and removes confirmingActionIdsRef', () => {
    const drawerSrc = readFileSync('src/components/MevoAiDrawer.tsx', 'utf8');
    assert.equal(drawerSrc.includes('confirmingActionIdsRef'), false);
    assert.equal(drawerSrc.includes('new ApprovalLifecycleController()'), true);
    assert.equal(drawerSrc.includes('executeApprovedActionWithLifecycle('), true);
    assert.equal(drawerSrc.includes('signal: token.signal'), true);
    assert.equal(drawerSrc.includes('invalidateMessage('), true);
    assert.equal(drawerSrc.includes('invalidateConversation('), true);
    assert.equal(drawerSrc.includes('invalidateAllExcept('), true);
    assert.equal(drawerSrc.includes('markActionResultCancelled('), true);
    assert.equal(drawerSrc.includes('applyExecutedApprovalResultIfStillPending('), true);
    assert.equal(drawerSrc.includes("'Cancelled'"), true);

    const capSrc = readFileSync('src/engine/ai/clarificationCapability.ts', 'utf8');
    const clientSrc = readFileSync('src/engine/ai/clarificationClient.ts', 'utf8');
    assert.equal(capSrc.includes('fetchFn'), false);
    assert.equal(clientSrc.includes('fetchFn'), false);
  });

  it('does not export capability minting helpers and ignores caller-supplied fetchFn', async () => {
    const exports = Object.keys(clarificationCapabilityModule);
    assert.equal(exports.includes('mintVerifiedExecutionCapability'), false);
    assert.equal(exports.includes('mintCapabilityInternal'), false);

    let callerFetchCalled = false;
    let globalFetchCalled = false;
    const { pending, action, p1Handler } = await issueRealPhase1And2({});
    const realHandlerFetch = bridgeExpressHandler(p1Handler);

    const p1 = await withStubbedGlobalFetch(
      async (input, init) => {
        globalFetchCalled = true;
        return realHandlerFetch(input, init);
      },
      () =>
        verifyClarificationGrantWithServer({
          pendingClarification: pending,
          action,
          selectedCandidate: { id: 'all', name: 'All indicators' },
          activeConversationId: 'conv_1',
          activeChart: makeChart(),
          ...({
            fetchFn: async () => {
              callerFetchCalled = true;
              return new Response(JSON.stringify({ ok: false }), { status: 403 });
            },
          } as Record<string, unknown>),
        })
    );
    assert.equal(callerFetchCalled, false);
    assert.equal(globalFetchCalled, true);
    assert.equal(p1.ok, true);
    if (!p1.ok) return;

    let callerP2FetchCalled = false;
    let globalP2FetchCalled = false;
    const p2 = await withStubbedGlobalFetch(
      async () => {
        globalP2FetchCalled = true;
        return new Response(
          JSON.stringify({ ok: false, errorKind: 'denied', error: 'nope' }),
          { status: 403 }
        );
      },
      () =>
        verifyExecutionGrantWithServer({
          authorizationContext: p1.authorizationContext,
          action,
          activeConversationId: 'conv_1',
          activeChart: makeChart(),
          ...({
            fetchFn: async () => {
              callerP2FetchCalled = true;
              return new Response(JSON.stringify({ ok: true }), { status: 200 });
            },
          } as Record<string, unknown>),
        })
    );
    assert.equal(callerP2FetchCalled, false);
    assert.equal(globalP2FetchCalled, true);
    assert.equal(p2.ok, false);
  });

  it('fails closed with errorKind aborted when Phase 2 signal is pre-aborted or aborted mid-request', async () => {
    const { pending, action, replayStore, bootId, p2Handler } = await issueRealPhase1And2({});
    const p1 = await verifyAndExchangeClarificationGrant({
      secret: TEST_SECRET,
      replayStore,
      replayMode: 'single-instance-memory',
      serverProcessId: bootId,
      input: {
        clarificationGrantToken: pending.serverGrantToken ?? '',
        conversationId: 'conv_1',
        pendingClarificationId: pending.id,
        originatingRequestId: 'req_1',
        originatingMessageId: 'msg_orig_1',
        activeChart: { symbol: 'BTCUSDT', timeframe: '1h', indicators: [], drawings: [] },
        selectedCandidate: { id: 'all', name: 'All indicators' },
        action,
      },
    });
    assert.equal(p1.ok, true);
    if (!p1.ok) return;

    let fetchCalls = 0;
    const preAborted = new AbortController();
    preAborted.abort();
    const p2PreAborted = await withStubbedGlobalFetch(
      async () => {
        fetchCalls++;
        throw new Error('Should not fetch');
      },
      () =>
        verifyExecutionGrantWithServer({
          authorizationContext: p1.authorizationContext,
          action,
          activeConversationId: 'conv_1',
          activeChart: makeChart(),
          signal: preAborted.signal,
        })
    );
    assert.equal(fetchCalls, 0);
    assert.equal(p2PreAborted.ok, false);
    if (!p2PreAborted.ok) assert.equal(p2PreAborted.errorKind, 'aborted');

    // Aborted AFTER HTTP 200 response still fails closed and never mints capability
    const midAbort = new AbortController();
    const realP2Fetch = bridgeExpressHandler(p2Handler);
    const p2MidAbort = await withStubbedGlobalFetch(
      async (input, init) => {
        const res = await realP2Fetch(input, init);
        midAbort.abort();
        return res;
      },
      () =>
        verifyExecutionGrantWithServer({
          authorizationContext: p1.authorizationContext,
          action,
          activeConversationId: 'conv_1',
          activeChart: makeChart(),
          signal: midAbort.signal,
        })
    );
    assert.equal(p2MidAbort.ok, false);
    if (!p2MidAbort.ok) assert.equal(p2MidAbort.errorKind, 'aborted');
  });

  it('verifies genuine Phase 1 and Phase 2 failures: invalid, expired, replay, mismatch, network, server 500', async () => {
    const exp = await issueRealPhase1And2({ ttlMs: 1 });
    await new Promise((r) => setTimeout(r, 15));
    const p1Exp = await withStubbedGlobalFetch(bridgeExpressHandler(exp.p1Handler), () =>
      verifyClarificationGrantWithServer({
        pendingClarification: exp.pending,
        action: exp.action,
        selectedCandidate: { id: 'all', name: 'All indicators' },
        activeConversationId: 'conv_1',
        activeChart: makeChart(),
      })
    );
    assert.equal(p1Exp.ok, false);
    if (!p1Exp.ok) assert.equal(p1Exp.errorKind, 'expired_clarification');

    const valid = await issueRealPhase1And2({});
    const p1Tampered = await withStubbedGlobalFetch(bridgeExpressHandler(valid.p1Handler), () =>
      verifyClarificationGrantWithServer({
        pendingClarification: {
          ...valid.pending,
          serverGrantToken: `${valid.pending.serverGrantToken}x`,
        },
        action: valid.action,
        activeConversationId: 'conv_1',
        activeChart: makeChart(),
      })
    );
    assert.equal(p1Tampered.ok, false);

    const p1Ok = await withStubbedGlobalFetch(bridgeExpressHandler(valid.p1Handler), () =>
      verifyClarificationGrantWithServer({
        pendingClarification: valid.pending,
        action: valid.action,
        selectedCandidate: { id: 'all', name: 'All indicators' },
        activeConversationId: 'conv_1',
        activeChart: makeChart(),
      })
    );
    assert.equal(p1Ok.ok, true);
    if (!p1Ok.ok) return;

    const mod = await issueRealPhase1And2({
      operation: 'modify_indicator',
      action: { type: 'modify_indicator', uid: 'ema_20', indicatorId: 'ema', period: 21 },
    });
    const modP1 = await withStubbedGlobalFetch(bridgeExpressHandler(mod.p1Handler), () =>
      verifyClarificationGrantWithServer({
        pendingClarification: mod.pending,
        action: mod.action,
        selectedCandidate: { uid: 'ema_20', id: 'ema', name: 'EMA 20' },
        activeConversationId: 'conv_1',
        activeChart: makeChart(),
      })
    );
    assert.equal(modP1.ok, true);
    if (!modP1.ok) return;

    const targetMismatch = await withStubbedGlobalFetch(bridgeExpressHandler(mod.p2Handler), () =>
      verifyExecutionGrantWithServer({
        authorizationContext: modP1.authorizationContext,
        action: { type: 'modify_indicator', uid: 'ema_50', indicatorId: 'ema', period: 21 },
        activeConversationId: 'conv_1',
        activeChart: makeChart(),
      })
    );
    assert.equal(targetMismatch.ok, false);

    const paramMismatch = await withStubbedGlobalFetch(bridgeExpressHandler(mod.p2Handler), () =>
      verifyExecutionGrantWithServer({
        authorizationContext: modP1.authorizationContext,
        action: { type: 'modify_indicator', uid: 'ema_20', indicatorId: 'ema', period: 99 },
        activeConversationId: 'conv_1',
        activeChart: makeChart(),
      })
    );
    assert.equal(paramMismatch.ok, false);

    const netErr = await withStubbedGlobalFetch(
      async () => {
        throw new TypeError('Failed to fetch');
      },
      () =>
        verifyExecutionGrantWithServer({
          authorizationContext: p1Ok.authorizationContext,
          action: valid.action,
          activeConversationId: 'conv_1',
          activeChart: makeChart(),
        })
    );
    assert.equal(netErr.ok, false);
    if (!netErr.ok) assert.equal(netErr.errorKind, 'network_error');

    const srvErr = await withStubbedGlobalFetch(
      async () => new Response(JSON.stringify({ ok: false, error: 'boom' }), { status: 500 }),
      () =>
        verifyExecutionGrantWithServer({
          authorizationContext: p1Ok.authorizationContext,
          action: valid.action,
          activeConversationId: 'conv_1',
          activeChart: makeChart(),
        })
    );
    assert.equal(srvErr.ok, false);

    const realP2 = bridgeExpressHandler(valid.p2Handler);
    const p2Ok = await withStubbedGlobalFetch(realP2, () =>
      verifyExecutionGrantWithServer({
        authorizationContext: p1Ok.authorizationContext,
        action: valid.action,
        activeConversationId: 'conv_1',
        activeChart: makeChart(),
      })
    );
    assert.equal(p2Ok.ok, true);

    const p2Replay = await withStubbedGlobalFetch(realP2, () =>
      verifyExecutionGrantWithServer({
        authorizationContext: p1Ok.authorizationContext,
        action: valid.action,
        activeConversationId: 'conv_1',
        activeChart: makeChart(),
      })
    );
    assert.equal(p2Replay.ok, false);
    if (!p2Replay.ok) assert.equal(p2Replay.errorKind, 'execution_grant_replayed');
  });
});

describe('MEVO CHARTS — Batch 4.1.3.4: Integrated Lifecycle, Message Invalidation & Auth Binding', () => {
  it('passes AbortSignal from lifecycle directly into Phase 2 verification and blocks execution on cancel', async () => {
    const controller = new ApprovalLifecycleController();
    const { pending, action, p1Handler, p2Handler } = await issueRealPhase1And2({});
    const p1 = await withStubbedGlobalFetch(bridgeExpressHandler(p1Handler), () =>
      verifyClarificationGrantWithServer({
        pendingClarification: pending,
        action,
        selectedCandidate: { id: 'all', name: 'All indicators' },
        activeConversationId: 'conv_1',
        activeChart: makeChart(),
      })
    );
    assert.equal(p1.ok, true);
    if (!p1.ok) return;

    let conversations = [makeConversation('conv_1', [pendingAction()], p1.authorizationContext)];
    const deferred = createDeferred<Response>();
    let observedSignal: AbortSignal | undefined;
    let executed = 0;

    const p = withStubbedGlobalFetch(
      async (_input, init) => {
        observedSignal = init?.signal ?? undefined;
        return deferred.promise;
      },
      () =>
        executeApprovedActionWithLifecycle({
          controller,
          conversationId: 'conv_1',
          messageId: 'msg_1',
          actionId: 'act_1',
          expectedRawAction: action,
          getSnapshot: () => ({ activeConversationId: 'conv_1', conversations }),
          beforeExecute: async ({ token, message, rawAction }) => {
            const check = await verifyExecutionGrantWithServer({
              authorizationContext: message.actionAuthorization,
              action: rawAction as Record<string, unknown>,
              activeConversationId: 'conv_1',
              activeChart: makeChart(),
              signal: token.signal,
            });
            return check.ok ? { ok: true } : { ok: false, message: check.reason };
          },
          execute: () => {
            executed++;
          },
        })
    );

    await new Promise((r) => setTimeout(r, 10));
    assert.ok(observedSignal);
    assert.equal(observedSignal?.aborted, false);

    // User cancels while server request is still in flight
    controller.cancel('conv_1', 'msg_1', 'act_1');
    conversations = markActionResultCancelled(conversations, 'conv_1', 'msg_1', 'act_1');
    assert.equal(observedSignal?.aborted, true);

    // Server returns HTTP 200 anyway
    const realRes = await bridgeExpressHandler(p2Handler)('/api/ai/clarification/verify-execution', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        executionGrantToken: p1.executionGrantToken,
        parentGrantId: p1.grantId,
        conversationId: 'conv_1',
        pendingClarificationId: pending.id,
        originatingRequestId: 'req_1',
        originatingMessageId: 'msg_orig_1',
        activeChart: { symbol: 'BTCUSDT', timeframe: '1h', indicators: [], drawings: [] },
        action,
      }),
    });
    deferred.resolve(realRes);

    const outcome = await p;
    assert.equal(outcome.status, 'blocked');
    assert.equal(executed, 0);
    assert.equal(conversations[0].messages[0].actionResults?.[0].status, 'cancelled');
    assert.equal(controller.getActiveCount(), 0);
  });

  it('invalidates pending approvals on message delete and rejects actionAuthorization conversation mismatch', async () => {
    const controller = new ApprovalLifecycleController();
    const conv = makeConversation('conv_1', [pendingAction()]);
    const d = createDeferred<{ ok: true }>();
    let executed = 0;

    const p = executeApprovedActionWithLifecycle({
      controller,
      conversationId: 'conv_1',
      messageId: 'msg_1',
      actionId: 'act_1',
      getSnapshot: () => ({ activeConversationId: 'conv_1', conversations: [conv] }),
      beforeExecute: () => d.promise,
      execute: () => {
        executed++;
      },
    });
    assert.equal(controller.invalidateMessage('conv_1', 'msg_1'), 1);
    d.resolve({ ok: true });
    assert.equal((await p).status, 'blocked');
    assert.equal(executed, 0);

    const wrongConvAuth: AiActionAuthorizationContext = {
      ...makeOriginAuth('Remove all'),
      conversationId: 'conv_other',
    };
    const res = validateApprovalRecordFailClosed({
      conversationId: 'conv_1',
      messageId: 'msg_1',
      actionId: 'act_1',
      snapshot: {
        activeConversationId: 'conv_1',
        conversations: [makeConversation('conv_1', [pendingAction()], wrongConvAuth)],
      },
    });
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.reason, 'conversation_mismatch');

    const fpA = computeActionBindingFingerprint({ type: 'modify_indicator', nested: { b: 2, a: 1 } });
    const fpB = computeActionBindingFingerprint({ nested: { a: 1, b: 2 }, type: 'modify_indicator' });
    assert.equal(fpA, fpB);
    assert.equal(makeApprovalKey('c', 'm', 'a'), 'c::m::a');

    const ledgerEntry = createActionLedgerEntry({
      requestId: 'req_1',
      conversationId: 'conv_1',
      actionId: 'act_1',
      toolName: 'remove_indicator',
      chart: makeChart(),
      rawPayload: { type: 'remove_indicator', indicatorId: 'all' },
      result: { ...pendingAction(), status: 'cancelled', message: 'Cancelled by user.' },
    });
    assert.equal(ledgerEntry.status, 'cancelled');
  });
});
