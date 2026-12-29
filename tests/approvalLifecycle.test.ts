import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyExecutedApprovalResultIfStillPending,
  ApprovalLifecycleController,
  computeActionBindingFingerprint,
  executeApprovedActionWithLifecycle,
  markActionResultCancelled,
  validateApprovalRecordFailClosed,
} from '../src/engine/ai/approvalLifecycle';
import { createActionLedgerEntry } from '../src/engine/ai/conversationMemory';
import type { AiActionResultRecord, AiConversation, ChartConfig } from '../src/types/mevo';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeChart(): ChartConfig {
  return {
    id: 'chart_test',
    symbol: 'BTCUSDT',
    tf: '1h',
    type: 'candle',
    indicators: [],
    drawings: [],
    logScale: false,
    autoScale: true,
    showFootprint: false,
  } as unknown as ChartConfig;
}

function makeConversation(
  id: string,
  actionResults: AiActionResultRecord[],
  msgId = 'msg_1'
): AiConversation {
  return {
    id,
    title: `Conv ${id}`,
    symbol: 'BTCUSDT',
    updatedAt: '10:00',
    messages: [
      {
        id: msgId,
        role: 'assistant',
        text: 'Pending action.',
        timestamp: '10:00',
        status: 'complete',
        actionResults,
      },
    ],
  };
}

function makePendingResult(
  id = 'act_1',
  rawAction: unknown = { type: 'remove_indicator', indicatorId: 'all' }
): AiActionResultRecord {
  return {
    id,
    label: 'Remove all indicators',
    status: 'awaiting_approval',
    message: 'Click Confirm to execute.',
    rawAction,
    destructive: true,
  };
}

describe('MEVO AI Batch 4.1.3.4 — Approval Cancellation, Async Race Protection & Fail-Closed Validation', () => {
  it('cancel before async verification starts prevents execution and preserves cancelled status', async () => {
    const controller = new ApprovalLifecycleController();
    let conversations = [makeConversation('conv_a', [makePendingResult('act_1')])];
    const activeConvId = 'conv_a';
    let executed = 0;

    controller.cancel('conv_a', 'msg_1', 'act_1');
    conversations = markActionResultCancelled(conversations, 'conv_a', 'msg_1', 'act_1');

    const outcome = await executeApprovedActionWithLifecycle({
      controller,
      conversationId: 'conv_a',
      messageId: 'msg_1',
      actionId: 'act_1',
      getSnapshot: () => ({ activeConversationId: activeConvId, conversations }),
      beforeExecute: async () => ({ ok: true }),
      execute: () => {
        executed++;
      },
    });

    assert.equal(outcome.status, 'blocked');
    assert.equal(outcome.reason, 'not_awaiting_approval');
    assert.equal(executed, 0);
    assert.equal(conversations[0].messages[0].actionResults?.[0].status, 'cancelled');
  });

  it('cancel while async verification is pending aborts signal, ignores late ok=true, preserves cancelled status, and releases tracking', async () => {
    const controller = new ApprovalLifecycleController();
    let conversations = [makeConversation('conv_a', [makePendingResult('act_1')])];
    const deferred = createDeferred<{ ok: true }>();
    const observedSignals: AbortSignal[] = [];
    let executed = 0;

    const pendingPromise = executeApprovedActionWithLifecycle({
      controller,
      conversationId: 'conv_a',
      messageId: 'msg_1',
      actionId: 'act_1',
      getSnapshot: () => ({ activeConversationId: 'conv_a', conversations }),
      beforeExecute: async ({ token }) => {
        observedSignals.push(token.signal);
        return deferred.promise;
      },
      execute: () => {
        executed++;
        conversations = applyExecutedApprovalResultIfStillPending(conversations, {
          conversationId: 'conv_a',
          messageId: 'msg_1',
          actionId: 'act_1',
          nextResult: { ...makePendingResult('act_1'), status: 'applied', message: 'Applied' },
          chartUpdated: true,
        });
      },
    });

    assert.equal(controller.isConfirming('conv_a', 'msg_1', 'act_1'), true);
    assert.equal(controller.getActiveCount(), 1);

    // Cancel while verification is in flight
    const cancelled = controller.cancel('conv_a', 'msg_1', 'act_1');
    assert.equal(cancelled, true);
    conversations = markActionResultCancelled(conversations, 'conv_a', 'msg_1', 'act_1');
    assert.equal(observedSignals[0]?.aborted, true);
    assert.equal(controller.isConfirming('conv_a', 'msg_1', 'act_1'), false);

    // Server ignores abort and resolves success anyway
    deferred.resolve({ ok: true });
    const outcome = await pendingPromise;

    assert.equal(outcome.status, 'blocked');
    assert.equal(executed, 0);
    assert.equal(conversations[0].messages[0].actionResults?.[0].status, 'cancelled');
    assert.equal(conversations[0].messages[0].actionResults?.[0].message, 'Cancelled by user.');
    assert.equal(controller.getActiveCount(), 0);
  });

  it('late callback cannot overwrite cancelled status with applied, awaiting_approval, or failed', () => {
    const cancelledConvs = markActionResultCancelled(
      [makeConversation('conv_a', [makePendingResult('act_1')])],
      'conv_a',
      'msg_1',
      'act_1'
    );

    const afterAppliedAttempt = applyExecutedApprovalResultIfStillPending(cancelledConvs, {
      conversationId: 'conv_a',
      messageId: 'msg_1',
      actionId: 'act_1',
      nextResult: { ...makePendingResult('act_1'), status: 'applied', message: 'Applied' },
      chartUpdated: true,
    });
    assert.equal(afterAppliedAttempt[0].messages[0].actionResults?.[0].status, 'cancelled');
    assert.equal(afterAppliedAttempt[0].messages[0].chartUpdated, undefined);

    const afterFailedAttempt = applyExecutedApprovalResultIfStillPending(cancelledConvs, {
      conversationId: 'conv_a',
      messageId: 'msg_1',
      actionId: 'act_1',
      nextResult: { ...makePendingResult('act_1'), status: 'failed', message: 'Failed' },
      chartUpdated: false,
    });
    assert.equal(afterFailedAttempt[0].messages[0].actionResults?.[0].status, 'cancelled');
  });

  it('maps cancelled AiActionResultRecord cleanly to cancelled ActionLedgerEntry status', () => {
    const entry = createActionLedgerEntry({
      requestId: 'req_c',
      conversationId: 'conv_a',
      actionId: 'act_1',
      toolName: 'remove_indicator',
      chart: makeChart(),
      rawPayload: { type: 'remove_indicator', indicatorId: 'all' },
      result: { ...makePendingResult('act_1'), status: 'cancelled', message: 'Cancelled by user.' },
    });
    assert.equal(entry.status, 'cancelled');
  });

  it('switching active conversation invalidates pending confirmations without touching unrelated completed actions', async () => {
    const controller = new ApprovalLifecycleController();
    const completed: AiActionResultRecord = {
      id: 'act_done',
      label: 'Add RSI',
      status: 'applied',
      message: 'Applied RSI.',
    };
    const conversations = [
      makeConversation('conv_a', [completed, makePendingResult('act_pending')]),
      makeConversation('conv_b', [makePendingResult('act_b')]),
    ];
    let activeConversationId: string | null = 'conv_a';
    let executed = 0;
    const deferred = createDeferred<{ ok: true }>();
    const observedSignals: AbortSignal[] = [];

    const confirmPromise = executeApprovedActionWithLifecycle({
      controller,
      conversationId: 'conv_a',
      messageId: 'msg_1',
      actionId: 'act_pending',
      getSnapshot: () => ({ activeConversationId, conversations }),
      beforeExecute: async ({ token }) => {
        observedSignals.push(token.signal);
        return deferred.promise;
      },
      execute: () => {
        executed++;
      },
    });

    // User switches to conv_b while conv_a verification is pending
    activeConversationId = 'conv_b';
    const invalidatedCount = controller.invalidateAllExcept(activeConversationId);
    assert.equal(invalidatedCount, 1);
    assert.equal(observedSignals[0]?.aborted, true);

    deferred.resolve({ ok: true });
    const outcome = await confirmPromise;

    assert.equal(outcome.status, 'blocked');
    assert.equal(executed, 0);
    assert.equal(conversations[0].messages[0].actionResults?.[0].status, 'applied');
    assert.equal(conversations[0].messages[0].actionResults?.[1].status, 'awaiting_approval');
    assert.equal(conversations[1].messages[0].actionResults?.[0].status, 'awaiting_approval');
  });

  it('fails closed for missing conversation, missing message, missing action-result record, wrong status, and stale binding', async () => {
    const baseRaw = { type: 'modify_indicator', indicatorId: 'ema', period: 50, uid: 'u1' };
    const fp = computeActionBindingFingerprint(baseRaw);
    assert.ok(fp);

    // 1. Missing conversation
    const missConv = validateApprovalRecordFailClosed({
      conversationId: 'conv_missing',
      messageId: 'msg_1',
      actionId: 'act_1',
      snapshot: { activeConversationId: 'conv_missing', conversations: [] },
    });
    assert.equal(missConv.ok, false);
    assert.equal(missConv.reason, 'missing_conversation');

    // 2. Missing message
    const missMsg = validateApprovalRecordFailClosed({
      conversationId: 'conv_a',
      messageId: 'msg_deleted',
      actionId: 'act_1',
      snapshot: {
        activeConversationId: 'conv_a',
        conversations: [makeConversation('conv_a', [makePendingResult('act_1', baseRaw)], 'msg_1')],
      },
    });
    assert.equal(missMsg.ok, false);
    assert.equal(missMsg.reason, 'missing_message');

    // 3. Missing action-result record (previously permissive!)
    const missRes = validateApprovalRecordFailClosed({
      conversationId: 'conv_a',
      messageId: 'msg_1',
      actionId: 'act_missing',
      snapshot: {
        activeConversationId: 'conv_a',
        conversations: [makeConversation('conv_a', [], 'msg_1')],
      },
    });
    assert.equal(missRes.ok, false);
    assert.equal(missRes.reason, 'missing_result');

    // 4. Status no longer awaiting_approval
    const wrongStatus = validateApprovalRecordFailClosed({
      conversationId: 'conv_a',
      messageId: 'msg_1',
      actionId: 'act_1',
      snapshot: {
        activeConversationId: 'conv_a',
        conversations: [
          makeConversation('conv_a', [{ ...makePendingResult('act_1', baseRaw), status: 'applied' }]),
        ],
      },
    });
    assert.equal(wrongStatus.ok, false);
    assert.equal(wrongStatus.reason, 'not_awaiting_approval');

    // 5. Target or parameter mutation during async verification fails closed
    const controller = new ApprovalLifecycleController();
    let conversations = [makeConversation('conv_a', [makePendingResult('act_1', baseRaw)])];
    const deferred = createDeferred<{ ok: true }>();
    let executed = 0;

    const p = executeApprovedActionWithLifecycle({
      controller,
      conversationId: 'conv_a',
      messageId: 'msg_1',
      actionId: 'act_1',
      expectedRawAction: baseRaw,
      getSnapshot: () => ({ activeConversationId: 'conv_a', conversations }),
      beforeExecute: () => deferred.promise,
      execute: () => {
        executed++;
      },
    });

    // Mutate parameters while awaiting verification
    conversations = [
      makeConversation('conv_a', [
        makePendingResult('act_1', { type: 'modify_indicator', indicatorId: 'ema', period: 200, uid: 'u1' }),
      ]),
    ];
    deferred.resolve({ ok: true });
    const outcome = await p;

    assert.equal(outcome.status, 'blocked');
    assert.equal(outcome.reason, 'binding_mismatch');
    assert.equal(executed, 0);
  });

  it('prevents duplicate simultaneous confirmations and stale finally blocks from clearing a newer confirmation', async () => {
    const controller = new ApprovalLifecycleController();
    const conversations = [makeConversation('conv_a', [makePendingResult('act_1')])];
    const deferred1 = createDeferred<{ ok: true }>();
    const deferred2 = createDeferred<{ ok: true }>();
    const executedGens: number[] = [];

    // Start Confirmation 1
    const c1Promise = executeApprovedActionWithLifecycle({
      controller,
      conversationId: 'conv_a',
      messageId: 'msg_1',
      actionId: 'act_1',
      getSnapshot: () => ({ activeConversationId: 'conv_a', conversations }),
      beforeExecute: () => deferred1.promise,
      execute: ({ token }) => {
        executedGens.push(token.generation);
      },
    });

    // Simultaneous duplicate Confirmation 1b MUST be rejected
    const dupOutcome = await executeApprovedActionWithLifecycle({
      controller,
      conversationId: 'conv_a',
      messageId: 'msg_1',
      actionId: 'act_1',
      getSnapshot: () => ({ activeConversationId: 'conv_a', conversations }),
      beforeExecute: async () => ({ ok: true }),
      execute: ({ token }) => {
        executedGens.push(token.generation);
      },
    });
    assert.equal(dupOutcome.status, 'blocked');
    assert.equal(dupOutcome.reason, 'already_confirming');

    // Cancel Confirmation 1 (note: in-flight promise is still awaiting deferred1)
    controller.cancel('conv_a', 'msg_1', 'act_1');

    // Begin newer Confirmation 2 on the same action key
    const c2Promise = executeApprovedActionWithLifecycle({
      controller,
      conversationId: 'conv_a',
      messageId: 'msg_1',
      actionId: 'act_1',
      getSnapshot: () => ({ activeConversationId: 'conv_a', conversations }),
      beforeExecute: () => deferred2.promise,
      execute: ({ token }) => {
        executedGens.push(token.generation);
      },
    });
    assert.equal(controller.isConfirming('conv_a', 'msg_1', 'act_1'), true);

    // Older Confirmation 1 finally resolves — must NOT execute AND its finally must NOT clear Confirmation 2
    deferred1.resolve({ ok: true });
    const c1Outcome = await c1Promise;
    assert.equal(c1Outcome.status, 'blocked');
    assert.equal(c1Outcome.reason, 'stale_generation');
    assert.equal(controller.isConfirming('conv_a', 'msg_1', 'act_1'), true, 'stale cleanup must not clear gen 2');
    assert.equal(controller.getActiveCount(), 1);
    assert.deepEqual(executedGens, []);

    // Now newer Confirmation 2 completes cleanly and executes exactly once
    deferred2.resolve({ ok: true });
    const c2Outcome = await c2Promise;
    assert.equal(c2Outcome.status, 'executed');
    assert.equal(executedGens.length, 1);
    assert.equal(controller.getActiveCount(), 0);
  });

  it('releases in-flight tracking cleanly on verification failure and unexpected exception', async () => {
    const controller = new ApprovalLifecycleController();
    const conversations = [makeConversation('conv_a', [makePendingResult('act_1')])];

    const failOutcome = await executeApprovedActionWithLifecycle({
      controller,
      conversationId: 'conv_a',
      messageId: 'msg_1',
      actionId: 'act_1',
      getSnapshot: () => ({ activeConversationId: 'conv_a', conversations }),
      beforeExecute: async () => ({ ok: false, message: 'Verification rejected' }),
      execute: () => {
        assert.fail('must not execute after verification rejection');
      },
    });
    assert.equal(failOutcome.status, 'error');
    assert.equal(controller.getActiveCount(), 0);

    const throwOutcome = await executeApprovedActionWithLifecycle({
      controller,
      conversationId: 'conv_a',
      messageId: 'msg_1',
      actionId: 'act_1',
      getSnapshot: () => ({ activeConversationId: 'conv_a', conversations }),
      beforeExecute: async () => {
        throw new Error('Network unavailable');
      },
      execute: () => {
        assert.fail('must not execute after exception');
      },
    });
    assert.equal(throwOutcome.status, 'error');
    assert.equal(throwOutcome.message, 'Network unavailable');
    assert.equal(controller.getActiveCount(), 0);
  });

  it('executes successful approval exactly once with final state transition to applied', async () => {
    const controller = new ApprovalLifecycleController();
    let conversations = [makeConversation('conv_a', [makePendingResult('act_1')])];
    let executeCount = 0;

    const outcome = await executeApprovedActionWithLifecycle({
      controller,
      conversationId: 'conv_a',
      messageId: 'msg_1',
      actionId: 'act_1',
      getSnapshot: () => ({ activeConversationId: 'conv_a', conversations }),
      beforeExecute: async () => ({ ok: true }),
      execute: ({ rawAction }) => {
        executeCount++;
        assert.deepEqual(rawAction, { type: 'remove_indicator', indicatorId: 'all' });
        conversations = applyExecutedApprovalResultIfStillPending(conversations, {
          conversationId: 'conv_a',
          messageId: 'msg_1',
          actionId: 'act_1',
          nextResult: {
            ...makePendingResult('act_1'),
            status: 'applied',
            message: 'All indicators removed.',
          },
          chartUpdated: true,
        });
      },
    });

    assert.equal(outcome.status, 'executed');
    assert.equal(executeCount, 1);
    assert.equal(conversations[0].messages[0].actionResults?.[0].status, 'applied');
    assert.equal(conversations[0].messages[0].chartUpdated, true);
    assert.equal(controller.getActiveCount(), 0);
  });
});
