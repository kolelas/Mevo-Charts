import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  deriveDialogueStateFromConversation,
  formatDialogueStateForContext,
  resolveContextualFollowUp,
  selectRelevantHistoryMessages,
} from '../src/engine/ai/dialogueContext';
import {
  createEmptyConversationMemory,
  normalizeConversationMemory,
} from '../src/engine/ai/conversationMemory';
import { ApprovalLifecycleController } from '../src/engine/ai/approvalLifecycle';
import { formatConversationMemoryContext } from '../server/aiSemanticInterpreter';
import {
  classifyGeminiError,
  selectFailoverModel,
  selectOptimumModel,
  SUPPORTED_GEMINI_MODELS,
} from '../server/aiModels';
import type {
  AiConversation,
  AiMessage,
  ChartConfig,
  ConversationMemoryRecord,
} from '../src/types/mevo';

function makeChart(overrides?: Partial<ChartConfig>): ChartConfig {
  return {
    id: 'chart_conv_test',
    symbol: 'BTCUSDT',
    tf: '1h',
    type: 'candle',
    indicators: [],
    drawings: [],
    logScale: false,
    autoScale: true,
    showFootprint: false,
    ...overrides,
  } as unknown as ChartConfig;
}

function makeMsg(
  id: string,
  role: 'user' | 'assistant',
  text: string,
  extra?: Partial<AiMessage>
): AiMessage {
  return {
    id,
    role,
    text,
    timestamp: '12:00',
    status: 'complete',
    ...extra,
  };
}

function makeConv(
  id: string,
  messages: AiMessage[],
  memory?: ConversationMemoryRecord
): AiConversation {
  return {
    id,
    title: `Conversation ${id}`,
    symbol: 'BTCUSDT',
    updatedAt: '12:00',
    messages,
    memory,
  };
}

describe('Conversational Intelligence — Short follow-ups & context variations', () => {
  it('resolves all common short follow-ups against a single clear proposal', () => {
    const conv = makeConv('conv_single_proposal', [
      makeMsg('u1', 'user', 'Check the indicators and organize the results.'),
      makeMsg(
        'a1',
        'assistant',
        'I can now generate a comparison table summarizing the RSI and MACD findings. Would you like me to proceed?'
      ),
    ]);
    const chart = makeChart();

    const followUps = [
      'Proceed.',
      'Continue.',
      'Go ahead.',
      'Yes.',
      'Do it.',
      "That's fine.",
      'Keep going.',
      'Carry on.',
      'Next.',
      'Same.',
      'Do the previous one.',
    ];

    for (const phrase of followUps) {
      const decision = resolveContextualFollowUp({
        userText: phrase,
        conversation: conv,
        memory: createEmptyConversationMemory(conv.id, { symbol: 'BTCUSDT', tf: '1h' }),
        chart,
      });
      assert.equal(decision.shouldRespondLocally, false, `Expected "${phrase}" to continue via AI`);
      assert.equal(decision.confidence, 'high', `Expected high confidence for "${phrase}"`);
      assert.equal(decision.canAutoAuthorizeExecution, false);
      assert.ok(
        decision.enrichedPrompt?.includes('comparison table'),
        `Expected enriched prompt for "${phrase}" to carry proposal context`
      );
    }
  });

  it('captures question-style proposals without requiring declarative "I can" wording', () => {
    const conv = makeConv('conv_question_proposal', [
      makeMsg('u1', 'user', 'Review my BTCUSDT setup.'),
      makeMsg(
        'a1',
        'assistant',
        'Would you like me to generate a structured comparison table for momentum vs volume?'
      ),
    ]);
    const decision = resolveContextualFollowUp({
      userText: 'Yes, go ahead.',
      conversation: conv,
      chart: makeChart(),
    });
    assert.equal(decision.intent, 'confirm_proposal');
    assert.equal(decision.authorizationScope, 'explanation');
    assert.equal(decision.requiresExplicitApproval, false);
    assert.equal(decision.shouldRespondLocally, false);
    assert.ok(decision.enrichedPrompt?.includes('comparison table'));
  });

  it('refuses to guess when multiple alternatives are presented', () => {
    const conv = makeConv('conv_multi_options', [
      makeMsg('u1', 'user', 'How should we audit this chart?'),
      makeMsg(
        'a1',
        'assistant',
        'I can proceed in two ways:\n1. Compare volume indicators\n2. Compare momentum indicators\nWhich would you prefer?'
      ),
    ]);

    for (const vague of ['Proceed.', 'Yes.', 'Do it.', 'Go ahead.']) {
      const decision = resolveContextualFollowUp({
        userText: vague,
        conversation: conv,
        chart: makeChart(),
      });
      assert.equal(decision.intent, 'ambiguous_intent');
      assert.equal(decision.confidence, 'low');
      assert.equal(decision.shouldRespondLocally, true);
      assert.equal(decision.canAutoAuthorizeExecution, false);
      assert.ok(decision.clarificationMessage?.includes('1. Compare volume indicators'));
      assert.ok(decision.clarificationMessage?.includes('2. Compare momentum indicators'));
    }
  });

  it('asks honestly when there is no pending task or proposal', () => {
    const conv = makeConv('conv_empty', []);
    const decision = resolveContextualFollowUp({
      userText: 'Proceed.',
      conversation: conv,
      chart: makeChart(),
    });
    assert.equal(decision.intent, 'ambiguous_intent');
    assert.equal(decision.confidence, 'low');
    assert.equal(decision.shouldRespondLocally, true);
    assert.equal(decision.canAutoAuthorizeExecution, false);
    assert.match(decision.clarificationMessage || '', /what would you like/i);
  });

  it('handles partially completed workflows without repeating finished stages', () => {
    const conv = makeConv('conv_partial', [
      makeMsg('u1', 'user', 'Audit my chart indicators step by step.'),
      makeMsg(
        'a1',
        'assistant',
        'We have completed the volume indicator validation. The remaining task is reviewing the momentum indicators.'
      ),
    ]);

    const decision = resolveContextualFollowUp({
      userText: 'Continue.',
      conversation: conv,
      chart: makeChart(),
    });
    assert.equal(decision.confidence, 'high');
    assert.equal(decision.shouldRespondLocally, false);
    assert.equal(decision.nextDialogueState.lastCompletedStep, 'the volume indicator validation');
    assert.equal(
      decision.nextDialogueState.currentWorkflowStage,
      'reviewing the momentum indicators'
    );
    assert.notEqual(decision.nextDialogueState.taskStatus, 'completed');
    assert.ok(
      decision.enrichedPrompt?.includes('Already completed (DO NOT repeat): "the volume indicator validation"')
    );
    assert.ok(
      decision.enrichedPrompt?.includes('Resume at next incomplete stage: "reviewing the momentum indicators"')
    );
  });

  it('recognizes completed tasks and avoids falsely restarting them', () => {
    const conv = makeConv('conv_done', [
      makeMsg('u1', 'user', 'Review all chart indicators.'),
      makeMsg('a1', 'assistant', 'The review is complete with no further pending stages.'),
    ]);
    const decision = resolveContextualFollowUp({
      userText: 'Proceed.',
      conversation: conv,
      chart: makeChart(),
    });
    assert.equal(decision.intent, 'ambiguous_intent');
    assert.equal(decision.shouldRespondLocally, true);
    assert.match(decision.clarificationMessage || '', /already complete/i);
  });

  it('handles inline parameter revisions like "No, make it 50." without losing context', () => {
    const conv = makeConv('conv_revision', [
      makeMsg('u1', 'user', 'Add an EMA 20 to the chart.'),
      makeMsg('a1', 'assistant', 'I can add EMA 20 to BTCUSDT. Would you like me to proceed?'),
    ]);
    const decision = resolveContextualFollowUp({
      userText: 'No, make it 50.',
      conversation: conv,
      chart: makeChart(),
    });
    assert.equal(decision.intent, 'revise_instruction');
    assert.equal(decision.confidence, 'high');
    assert.deepEqual(decision.revisedParameters, { period: 50 });
    assert.equal(decision.canAutoAuthorizeExecution, false);
    assert.equal(decision.requiresExplicitApproval, true);
    assert.ok(decision.enrichedPrompt?.includes('"period":50'));
  });

  it('handles explicit cancellation and bare rejection cleanly without chart changes', () => {
    const conv = makeConv('conv_cancel', [
      makeMsg('u1', 'user', 'Remove the MACD indicator.'),
      makeMsg('a1', 'assistant', 'I can remove MACD from the chart. Would you like me to proceed?'),
    ]);

    const cancelDecision = resolveContextualFollowUp({
      userText: 'Cancel.',
      conversation: conv,
      chart: makeChart(),
    });
    assert.equal(cancelDecision.intent, 'cancel_task');
    assert.equal(cancelDecision.shouldRespondLocally, true);
    assert.equal(cancelDecision.nextDialogueState.taskStatus, 'cancelled');
    assert.equal(cancelDecision.canAutoAuthorizeExecution, false);

    const rejectDecision = resolveContextualFollowUp({
      userText: 'Not that one.',
      conversation: conv,
      chart: makeChart(),
    });
    assert.equal(rejectDecision.intent, 'reject_proposal');
    assert.equal(rejectDecision.shouldRespondLocally, true);
    assert.equal(rejectDecision.canAutoAuthorizeExecution, false);
  });

  it('preserves repeat/explain follow-ups against the active proposal', () => {
    const conv = makeConv('conv_explain', [
      makeMsg('u1', 'user', 'Check divergence on BTCUSDT.'),
      makeMsg('a1', 'assistant', 'I can inspect bearish RSI divergence on the 1h chart.'),
    ]);
    const decision = resolveContextualFollowUp({
      userText: 'Explain that.',
      conversation: conv,
      chart: makeChart(),
    });
    assert.equal(decision.intent, 'repeat_or_explain');
    assert.equal(decision.authorizationScope, 'explanation');
    assert.equal(decision.shouldRespondLocally, false);
    assert.ok(decision.enrichedPrompt?.includes('bearish RSI divergence'));
  });
});

describe('Conversational Intelligence — Reference resolution & live chart validation', () => {
  it('resolves positional and "other one" references accurately for 2 options', () => {
    const conv = makeConv('conv_ref_two', [
      makeMsg('u1', 'user', 'What should we compare?'),
      makeMsg(
        'a1',
        'assistant',
        'Options:\n1. Compare volume indicators\n2. Compare momentum indicators'
      ),
    ]);

    const second = resolveContextualFollowUp({
      userText: 'Use the second one.',
      conversation: conv,
      chart: makeChart(),
    });
    assert.equal(second.intent, 'select_option');
    assert.equal(second.selectedOption?.label, 'Compare momentum indicators');

    const other = resolveContextualFollowUp({
      userText: 'What about the other one?',
      conversation: conv,
      chart: makeChart(),
    });
    assert.equal(other.intent, 'select_option');
    assert.equal(other.selectedOption?.label, 'Compare momentum indicators');

    const last = resolveContextualFollowUp({
      userText: 'Use the last one.',
      conversation: conv,
      chart: makeChart(),
    });
    assert.equal(last.intent, 'select_option');
    assert.equal(last.selectedOption?.label, 'Compare momentum indicators');
  });

  it('treats "the other one" as ambiguous when 3+ options are presented', () => {
    const conv = makeConv('conv_ref_three', [
      makeMsg('u1', 'user', 'What should we inspect?'),
      makeMsg(
        'a1',
        'assistant',
        'Options:\n1. RSI indicator\n2. MACD indicator\n3. Bollinger Bands'
      ),
    ]);
    const other = resolveContextualFollowUp({
      userText: 'What about the other one?',
      conversation: conv,
      chart: makeChart(),
    });
    assert.equal(other.intent, 'ambiguous_intent');
    assert.equal(other.shouldRespondLocally, true);
    assert.equal(other.confidence, 'low');
  });

  it('binds chart removal commands to live presented indicators and enforces approval scope', () => {
    const chart = makeChart({
      indicators: [
        { id: 'rsi', uid: 'ind_rsi_1', period: 14, color: '#fff', visible: true },
        { id: 'macd', uid: 'ind_macd_1', color: '#0ff', visible: true },
      ] as ChartConfig['indicators'],
    });
    const conv = makeConv('conv_chart_items', [
      makeMsg('u1', 'user', 'What indicators are on the chart?'),
      makeMsg('a1', 'assistant', 'The current chart has an RSI indicator and an MACD indicator.'),
    ]);

    const decision = resolveContextualFollowUp({
      userText: 'Remove the second one.',
      conversation: conv,
      chart,
    });
    assert.equal(decision.intent, 'select_option');
    assert.equal(decision.resolvedChartTarget?.uid, 'ind_macd_1');
    assert.equal(decision.resolvedChartTarget?.kind, 'indicator');
    assert.equal(decision.authorizationScope, 'chart_modification');
    assert.equal(decision.requiresExplicitApproval, true);
    assert.equal(decision.canAutoAuthorizeExecution, false);
  });

  it('rejects stale references when the referenced indicator was removed from the live chart', () => {
    const fullChart = makeChart({
      indicators: [
        { id: 'rsi', uid: 'ind_rsi_1', period: 14, color: '#fff', visible: true },
        { id: 'macd', uid: 'ind_macd_1', color: '#0ff', visible: true },
      ] as ChartConfig['indicators'],
    });
    const staleMem = createEmptyConversationMemory('conv_stale_ref', {
      symbol: 'BTCUSDT',
      tf: '1h',
    });
    staleMem.pendingClarification = {
      id: 'clar_stale_1',
      conversationId: 'conv_stale_ref',
      operation: 'remove_indicator',
      question: 'Which indicator should I remove?',
      originalInstruction: 'Remove that indicator.',
      candidates: [
        { name: 'RSI (14)', id: 'rsi', uid: 'ind_rsi_1' },
        { name: 'MACD', id: 'macd', uid: 'ind_macd_deleted' },
      ],
      pendingParameters: {},
      createdAtMs: Date.now(),
    };
    const conv = makeConv(
      'conv_stale_ref',
      [
        makeMsg('u1', 'user', 'Remove that indicator.'),
        makeMsg('a1', 'assistant', 'Which indicator should I remove?'),
      ],
      staleMem
    );

    // Chart only still has RSI, MACD uid was deleted
    const chartAfterDelete = makeChart({
      indicators: [fullChart.indicators[0]] as ChartConfig['indicators'],
    });
    const decision = resolveContextualFollowUp({
      userText: 'The second one.',
      conversation: conv,
      memory: staleMem,
      chart: chartAfterDelete,
    });
    assert.equal(decision.intent, 'ambiguous_intent');
    assert.equal(decision.shouldRespondLocally, true);
    assert.match(decision.clarificationMessage || '', /no longer on the active chart/i);
  });
});

describe('Conversational Intelligence — Multi-turn continuity, constraints, TTL & isolation', () => {
  it('keeps the original active task when the user narrows focus with a constraint', () => {
    const conv = makeConv('conv_constraint', [
      makeMsg('u1', 'user', 'Review the indicators and identify which ones are not functioning correctly.'),
      makeMsg('a1', 'assistant', 'Which group of indicators would you like me to inspect first?'),
      makeMsg('u2', 'user', 'Start with the volume indicators.'),
      makeMsg('a2', 'assistant', 'I can audit the volume indicators first. Would you like me to proceed?'),
    ]);

    const decision = resolveContextualFollowUp({
      userText: 'Proceed.',
      conversation: conv,
      chart: makeChart(),
    });
    assert.equal(decision.confidence, 'high');
    assert.equal(
      decision.nextDialogueState.activeTask,
      'Review the indicators and identify which ones are not functioning correctly'
    );
    assert.ok(
      decision.preservedConstraints.some((c) => /start with the volume indicators/i.test(c))
    );
    assert.ok(
      decision.enrichedPrompt?.includes('start with the volume indicators') ||
        decision.enrichedPrompt?.includes('Start with the volume indicators')
    );
  });

  it('expires stale pending decisions past TTL', () => {
    const oldMs = 1_000_000;
    const nowMs = oldMs + 45 * 60 * 1000; // 45 minutes later (> 30m TTL)
    const mem = createEmptyConversationMemory('conv_expired', { symbol: 'BTCUSDT', tf: '1h' });
    mem.dialogueState = {
      conversationId: 'conv_expired',
      taskStatus: 'awaiting_decision',
      activeTask: 'Review volume indicators',
      lastAssistantProposal: 'generate a comparison table',
      pendingOptions: [],
      pendingActionReferences: [],
      conversationConstraints: [],
      presentedChartItems: [],
      proposalTimestampMs: oldMs,
      expiresAtMs: oldMs + 30 * 60 * 1000,
      updatedAtMs: oldMs,
    };
    const conv = makeConv('conv_expired', [], mem);

    const decision = resolveContextualFollowUp({
      userText: 'Proceed.',
      conversation: conv,
      memory: mem,
      chart: makeChart(),
      nowMs,
    });
    assert.equal(decision.intent, 'ambiguous_intent');
    assert.equal(decision.shouldRespondLocally, true);
    assert.match(decision.clarificationMessage || '', /expired/i);
  });

  it('blocks cross-conversation memory leakage', () => {
    const foreignMem = createEmptyConversationMemory('conv_OTHER', {
      symbol: 'ETHUSDT',
      tf: '4h',
    });
    foreignMem.dialogueState = {
      conversationId: 'conv_OTHER',
      taskStatus: 'awaiting_decision',
      activeTask: 'Secret ETH task',
      lastAssistantProposal: 'delete all ETH drawings',
      pendingOptions: [],
      pendingActionReferences: [],
      conversationConstraints: [],
      presentedChartItems: [],
      updatedAtMs: Date.now(),
    };
    const conv = makeConv('conv_CURRENT', [
      makeMsg('u1', 'user', 'Check BTCUSDT.'),
      makeMsg('a1', 'assistant', 'I can review BTCUSDT trend structure. Would you like me to proceed?'),
    ]);

    const decision = resolveContextualFollowUp({
      userText: 'Proceed.',
      conversation: conv,
      memory: foreignMem,
      chart: makeChart(),
    });
    assert.equal(decision.intent, 'ambiguous_intent');
    assert.equal(decision.shouldRespondLocally, true);
    assert.equal(decision.canAutoAuthorizeExecution, false);
    assert.match(decision.clarificationMessage || '', /different conversation/i);
  });

  it('normalizes persisted dialogueState strictly to owning conversationId', () => {
    const mem = createEmptyConversationMemory('conv_WRONG', { symbol: 'BTCUSDT', tf: '1h' });
    mem.dialogueState = {
      conversationId: 'conv_WRONG',
      taskStatus: 'active',
      activeTask: 'Audit indicators',
      pendingOptions: [],
      pendingActionReferences: [],
      conversationConstraints: ['focus on volume'],
      presentedChartItems: [],
      updatedAtMs: Date.now(),
    };
    const normalized = normalizeConversationMemory(makeConv('conv_OWNER', [], mem));
    assert.equal(normalized.conversationId, 'conv_OWNER');
    assert.equal(normalized.dialogueState?.conversationId, 'conv_OWNER');
    assert.equal(normalized.dialogueState?.activeTask, 'Audit indicators');
  });

  it('retains the originating active task turn when rolling history window fills up', () => {
    const messages: AiMessage[] = [
      makeMsg('u0', 'user', 'Perform a complete indicator audit focusing on volume reliability.'),
    ];
    for (let i = 1; i <= 14; i++) {
      messages.push(
        makeMsg(`u${i}`, 'user', `Follow-up check ${i}`),
        makeMsg(`a${i}`, 'assistant', `Intermediate result ${i}`)
      );
    }
    const conv = makeConv('conv_history', messages);
    const state = deriveDialogueStateFromConversation(conv, undefined, makeChart());
    state.activeTask = 'Perform a complete indicator audit focusing on volume reliability';

    const selected = selectRelevantHistoryMessages(messages, state, 10);
    assert.equal(selected.length, 10);
    assert.ok(
      selected[0].text.includes('Perform a complete indicator audit'),
      'Expected originating active-task message to be retained at index 0'
    );
  });

  it('distinguishes genuine new requests from continuations', () => {
    const conv = makeConv('conv_new_req', [
      makeMsg('u1', 'user', 'Audit my RSI indicator.'),
      makeMsg('a1', 'assistant', 'I can audit RSI divergence. Would you like me to proceed?'),
    ]);
    const decision = resolveContextualFollowUp({
      userText: 'Switch the chart timeframe to 4h and plot Bollinger Bands.',
      conversation: conv,
      chart: makeChart(),
    });
    assert.equal(decision.intent, 'new_request');
    assert.equal(decision.shouldRespondLocally, false);
    assert.equal(decision.nextDialogueState.activeTask, 'Switch the chart timeframe to 4h and plot Bollinger Bands.');
    assert.deepEqual(decision.nextDialogueState.conversationConstraints, []);
  });
});

describe('Conversational Intelligence — Authorization safety & context formatting', () => {
  it('never authorizes multiple pending chart actions via vague continuation', () => {
    const conv = makeConv('conv_multi_pending', [
      makeMsg('u1', 'user', 'Clean up my chart.'),
      makeMsg('a1', 'assistant', 'Two actions require confirmation.', {
        actionResults: [
          {
            id: 'act_1',
            label: 'Clear all drawings',
            status: 'awaiting_approval',
            message: 'Pending approval',
            destructive: true,
          },
          {
            id: 'act_2',
            label: 'Remove MACD',
            status: 'awaiting_approval',
            message: 'Pending approval',
            destructive: true,
          },
        ],
      }),
    ]);

    const decision = resolveContextualFollowUp({
      userText: 'Yes, go ahead.',
      conversation: conv,
      chart: makeChart(),
    });
    assert.equal(decision.intent, 'ambiguous_intent');
    assert.equal(decision.shouldRespondLocally, true);
    assert.equal(decision.requiresExplicitApproval, true);
    assert.equal(decision.canAutoAuthorizeExecution, false);
    assert.match(decision.clarificationMessage || '', /multiple pending actions/i);
  });

  it('requires explicit Confirm button even when only a single destructive chart action is pending', () => {
    const conv = makeConv('conv_single_pending_destructive', [
      makeMsg('u1', 'user', 'Clear all drawings.'),
      makeMsg('a1', 'assistant', 'This action requires confirmation.', {
        actionResults: [
          {
            id: 'act_clear',
            label: 'Clear all drawings',
            status: 'awaiting_approval',
            message: 'Pending approval',
            destructive: true,
          },
        ],
      }),
    ]);

    const decision = resolveContextualFollowUp({
      userText: 'Do it.',
      conversation: conv,
      chart: makeChart(),
    });
    assert.equal(decision.intent, 'confirm_proposal');
    assert.equal(decision.authorizationScope, 'destructive_action');
    assert.equal(decision.requiresExplicitApproval, true);
    assert.equal(decision.canAutoAuthorizeExecution, false);
    assert.equal(decision.shouldRespondLocally, true);
    assert.match(decision.clarificationMessage || '', /confirm button/i);
  });

  it('formats compact DialogueState consistently on client and server', () => {
    const mem = createEmptyConversationMemory('conv_fmt', { symbol: 'BTCUSDT', tf: '1h' });
    mem.dialogueState = {
      conversationId: 'conv_fmt',
      taskStatus: 'awaiting_decision',
      activeTask: 'Audit indicators',
      lastCompletedStep: 'volume check',
      currentWorkflowStage: 'momentum check',
      lastAssistantProposal: 'generate comparison table',
      pendingQuestion: 'Should I proceed?',
      pendingOptions: [
        { index: 0, label: 'Option A', objectKind: 'option' },
        { index: 1, label: 'Option B', objectKind: 'option' },
      ],
      pendingActionReferences: [],
      conversationConstraints: ['focus on volume'],
      presentedChartItems: [],
      updatedAtMs: Date.now(),
    };

    const clientLine = formatDialogueStateForContext(mem.dialogueState);
    assert.ok(clientLine.startsWith('DialogueState: '));
    assert.ok(clientLine.includes('status=awaiting_decision'));
    assert.ok(clientLine.includes('activeTask="Audit indicators"'));
    assert.ok(clientLine.includes('completed="volume check"'));
    assert.ok(clientLine.includes('nextStage="momentum check"'));
    assert.ok(clientLine.includes('proposal="generate comparison table"'));
    assert.ok(clientLine.includes('options=[1:Option A; 2:Option B]'));
    assert.ok(clientLine.includes('constraints=[focus on volume]'));

    const serverCtx = formatConversationMemoryContext(mem as unknown as Record<string, unknown>);
    assert.ok(serverCtx.includes('DialogueState: '));
    assert.ok(serverCtx.includes('activeTask="Audit indicators"'));
    assert.ok(serverCtx.includes('nextStage="momentum check"'));
  });
});

describe('Conversational Intelligence — Typed and voice transcript parity', () => {
  it('produces equivalent resolution decisions for typed and voice-transcribed phrases', () => {
    const proposalConv = makeConv('conv_voice_proposal', [
      makeMsg('u1', 'user', 'Check my indicators.'),
      makeMsg(
        'a1',
        'assistant',
        'I can generate a comparison table of the results. Would you like me to proceed?'
      ),
    ]);
    const optionsConv = makeConv('conv_voice_options', [
      makeMsg('u1', 'user', 'Compare options.'),
      makeMsg(
        'a1',
        'assistant',
        'Choose an option:\n1. Compare volume indicators\n2. Compare momentum indicators'
      ),
    ]);
    const chart = makeChart();

    const pairs: Array<{ conv: AiConversation; typed: string; voice: string; expectedIntent: string }> = [
      { conv: proposalConv, typed: 'Carry on.', voice: 'Yeah, carry on.', expectedIntent: 'confirm_proposal' },
      { conv: proposalConv, typed: 'Do that.', voice: 'Okay, do that.', expectedIntent: 'confirm_proposal' },
      { conv: proposalConv, typed: 'Keep going from there.', voice: 'um, keep going from there', expectedIntent: 'confirm_proposal' },
      { conv: optionsConv, typed: 'Use the other one.', voice: 'No, the other one.', expectedIntent: 'select_option' },
      { conv: optionsConv, typed: 'The second option.', voice: "Let's go with the second option.", expectedIntent: 'select_option' },
      { conv: proposalConv, typed: 'Change that.', voice: 'Actually, change that.', expectedIntent: 'revise_instruction' },
    ];

    for (const pair of pairs) {
      const typedRes = resolveContextualFollowUp({
        userText: pair.typed,
        conversation: pair.conv,
        chart,
        isVoiceTranscript: false,
      });
      const voiceRes = resolveContextualFollowUp({
        userText: pair.voice,
        conversation: pair.conv,
        chart,
        isVoiceTranscript: true,
      });
      assert.equal(typedRes.intent, pair.expectedIntent, `Typed "${pair.typed}" intent mismatch`);
      assert.equal(voiceRes.intent, pair.expectedIntent, `Voice "${pair.voice}" intent mismatch`);
      assert.equal(voiceRes.shouldRespondLocally, typedRes.shouldRespondLocally);
      assert.equal(voiceRes.canAutoAuthorizeExecution, false);
      assert.equal(typedRes.canAutoAuthorizeExecution, false);
      if (pair.expectedIntent === 'select_option') {
        assert.equal(voiceRes.selectedOption?.label, typedRes.selectedOption?.label);
      }
    }
  });
});

describe('Batch 4.2 — Multi-turn real-world evaluation & failure hardening', () => {
  it('recovers unfinished multi-step workflows after an off-topic interruption', () => {
    const conv = makeConv('conv_b42_interrupt', [
      makeMsg('u1', 'user', 'Audit all chart indicators step by step.'),
      makeMsg(
        'a1',
        'assistant',
        'We have completed the volume indicator validation. The next step is reviewing momentum indicators.'
      ),
      makeMsg('u2', 'user', 'Quick side question: what is the current BTCUSDT funding rate?'),
      makeMsg('a2', 'assistant', 'Funding rate data is not available on this spot feed.'),
    ]);
    const decision = resolveContextualFollowUp({
      userText: 'Continue where we left off.',
      conversation: conv,
      chart: makeChart(),
    });
    assert.equal(decision.intent, 'continue_task');
    assert.equal(decision.confidence, 'high');
    assert.equal(decision.shouldRespondLocally, false);
    assert.equal(decision.canAutoAuthorizeExecution, false);
    assert.equal(decision.nextDialogueState.lastCompletedStep, 'the volume indicator validation');
    assert.equal(decision.nextDialogueState.currentWorkflowStage, 'reviewing momentum indicators');
    assert.ok(decision.enrichedPrompt?.includes('Audit all chart indicators step by step'));
    assert.ok(decision.enrichedPrompt?.includes('DO NOT repeat'));
  });

  it('handles "Yes, that one." safely for both multi-option ambiguity and single proposal', () => {
    const multiOptConv = makeConv('conv_b42_yes_that_multi', [
      makeMsg('u1', 'user', 'Which check should I run?'),
      makeMsg('a1', 'assistant', 'Options:\n1. Compare volume\n2. Compare momentum'),
    ]);
    const ambig = resolveContextualFollowUp({
      userText: 'Yes, that one.',
      conversation: multiOptConv,
      chart: makeChart(),
    });
    assert.equal(ambig.intent, 'ambiguous_intent');
    assert.equal(ambig.shouldRespondLocally, true);
    assert.equal(ambig.canAutoAuthorizeExecution, false);

    const singlePropConv = makeConv('conv_b42_yes_that_single', [
      makeMsg('u1', 'user', 'Add a moving average.'),
      makeMsg('a1', 'assistant', 'I can add EMA 20 to the chart. Would you like me to proceed?'),
    ]);
    const confirm = resolveContextualFollowUp({
      userText: 'Yes, that one.',
      conversation: singlePropConv,
      chart: makeChart(),
    });
    assert.equal(confirm.intent, 'confirm_proposal');
    assert.equal(confirm.authorizationScope, 'chart_modification');
    assert.equal(confirm.requiresExplicitApproval, true);
    assert.equal(confirm.canAutoAuthorizeExecution, false);
  });

  it('resolves "Remove the one we just added" and "I meant the previous indicator" against live chart only', () => {
    const liveChart = makeChart({
      indicators: [
        { id: 'rsi', uid: 'ind_rsi_1', period: 14, color: '#fff', visible: true },
        { id: 'ema', uid: 'ind_ema_1', period: 20, color: '#0ff', visible: true },
      ] as ChartConfig['indicators'],
    });
    const mem = createEmptyConversationMemory('conv_b42_recent_obj', {
      symbol: 'BTCUSDT',
      tf: '1h',
    });
    mem.chartRefs = {
      lastIndicatorUid: 'ind_ema_1',
      lastIndicatorId: 'ema',
      lastModifiedIndicator: {
        id: 'ema',
        uid: 'ind_ema_1',
        name: 'EMA (20)',
        period: 20,
        updatedAtMs: Date.now(),
      },
    };
    const conv = makeConv(
      'conv_b42_recent_obj',
      [
        makeMsg('u1', 'user', 'Add EMA 20.'),
        makeMsg('a1', 'assistant', 'Added EMA (20) to BTCUSDT.'),
      ],
      mem
    );

    const removeRes = resolveContextualFollowUp({
      userText: 'Remove the one we just added.',
      conversation: conv,
      memory: mem,
      chart: liveChart,
    });
    assert.equal(removeRes.intent, 'select_option');
    assert.equal(removeRes.resolvedChartTarget?.uid, 'ind_ema_1');
    assert.equal(removeRes.authorizationScope, 'chart_modification');
    assert.equal(removeRes.requiresExplicitApproval, true);
    assert.equal(removeRes.canAutoAuthorizeExecution, false);

    const prevIndRes = resolveContextualFollowUp({
      userText: 'I meant the previous indicator.',
      conversation: conv,
      memory: mem,
      chart: liveChart,
    });
    assert.equal(prevIndRes.intent, 'select_option');
    assert.equal(prevIndRes.resolvedChartTarget?.uid, 'ind_ema_1');
    assert.equal(prevIndRes.canAutoAuthorizeExecution, false);

    // Same reference after the indicator was deleted from live chart must ask locally
    const deletedChart = makeChart({
      indicators: [liveChart.indicators[0]] as ChartConfig['indicators'],
    });
    const staleRes = resolveContextualFollowUp({
      userText: 'Remove the one we just added.',
      conversation: conv,
      memory: mem,
      chart: deletedChart,
    });
    assert.equal(staleRes.intent, 'ambiguous_intent');
    assert.equal(staleRes.shouldRespondLocally, true);
    assert.equal(staleRes.canAutoAuthorizeExecution, false);
  });

  it('refuses bulk / cross-chart ambiguous instructions without guessing targets', () => {
    const conv = makeConv('conv_b42_bulk', [
      makeMsg('u1', 'user', 'Set RSI period to 14.'),
      makeMsg('a1', 'assistant', 'I can set RSI period to 14 on BTCUSDT.'),
    ]);
    const chart = makeChart({
      indicators: [
        { id: 'rsi', uid: 'ind_rsi_1', period: 14, color: '#fff', visible: true },
        { id: 'ema', uid: 'ind_ema_1', period: 20, color: '#0ff', visible: true },
      ] as ChartConfig['indicators'],
    });

    for (const phrase of ['Do the same for the other chart.', 'Apply that to all of them.']) {
      const res = resolveContextualFollowUp({ userText: phrase, conversation: conv, chart });
      assert.equal(res.intent, 'ambiguous_intent');
      assert.equal(res.confidence, 'low');
      assert.equal(res.shouldRespondLocally, true);
      assert.equal(res.requiresExplicitApproval, true);
      assert.equal(res.canAutoAuthorizeExecution, false);
    }
  });

  it('never misclassifies "Undo that last change." as positional option "last" and enforces approval', () => {
    const emptyConv = makeConv('conv_b42_undo_empty', [
      makeMsg('u1', 'user', 'Check BTCUSDT.'),
      makeMsg('a1', 'assistant', 'BTCUSDT looks range-bound.'),
    ]);
    const noAction = resolveContextualFollowUp({
      userText: 'Undo that last change.',
      conversation: emptyConv,
      chart: makeChart(),
    });
    assert.equal(noAction.intent, 'ambiguous_intent');
    assert.equal(noAction.shouldRespondLocally, true);
    assert.equal(noAction.canAutoAuthorizeExecution, false);

    const appliedConv = makeConv('conv_b42_undo_applied', [
      makeMsg('u1', 'user', 'Add EMA 20.'),
      makeMsg('a1', 'assistant', 'Added EMA (20).', {
        actionResults: [{ id: 'act_ema', label: 'Add EMA (20)', status: 'applied', message: 'Added' }],
      }),
    ]);
    const undo = resolveContextualFollowUp({
      userText: 'Undo that last change.',
      conversation: appliedConv,
      chart: makeChart(),
    });
    assert.equal(undo.intent, 'revise_instruction');
    assert.equal(undo.authorizationScope, 'chart_modification');
    assert.equal(undo.requiresExplicitApproval, true);
    assert.equal(undo.canAutoAuthorizeExecution, false);
    assert.ok(undo.enrichedPrompt?.includes('Add EMA (20)'));
  });

  it('treats "Do that again." as ambiguous after multiple actions and approval-gated after one', () => {
    const multiConv = makeConv('conv_b42_repeat_multi', [
      makeMsg('u1', 'user', 'Add RSI and EMA.'),
      makeMsg('a1', 'assistant', 'Done.', {
        actionResults: [
          { id: 'a1', label: 'Add RSI (14)', status: 'applied', message: 'Applied' },
          { id: 'a2', label: 'Add EMA (20)', status: 'applied', message: 'Applied' },
        ],
      }),
    ]);
    const multiRes = resolveContextualFollowUp({
      userText: 'Do that again.',
      conversation: multiConv,
      chart: makeChart(),
    });
    assert.equal(multiRes.intent, 'ambiguous_intent');
    assert.equal(multiRes.shouldRespondLocally, true);
    assert.equal(multiRes.canAutoAuthorizeExecution, false);
    assert.ok(multiRes.clarificationMessage?.includes('Add RSI (14)'));
    assert.ok(multiRes.clarificationMessage?.includes('Add EMA (20)'));

    const singleConv = makeConv('conv_b42_repeat_single', [
      makeMsg('u1', 'user', 'Add EMA 20.'),
      makeMsg('a1', 'assistant', 'Done.', {
        actionResults: [{ id: 'a1', label: 'Add EMA (20)', status: 'applied', message: 'Applied' }],
      }),
    ]);
    const singleRes = resolveContextualFollowUp({
      userText: 'Do that again.',
      conversation: singleConv,
      chart: makeChart(),
    });
    assert.equal(singleRes.intent, 'confirm_proposal');
    assert.equal(singleRes.authorizationScope, 'chart_modification');
    assert.equal(singleRes.requiresExplicitApproval, true);
    assert.equal(singleRes.canAutoAuthorizeExecution, false);
  });

  it('parses natural corrections, spoken numbers, fillers, and keep-else-same instructions', () => {
    const proposalConv = makeConv('conv_b42_voice_rev', [
      makeMsg('u1', 'user', 'Add EMA 20 in blue.'),
      makeMsg('a1', 'assistant', 'I can add EMA 20 in blue on BTCUSDT. Would you like me to proceed?'),
    ]);
    const chart = makeChart();

    const r1 = resolveContextualFollowUp({
      userText: 'Actually, use 20.',
      conversation: proposalConv,
      chart,
    });
    assert.equal(r1.intent, 'revise_instruction');
    assert.deepEqual(r1.revisedParameters, { period: 20 });
    assert.equal(r1.authorizationScope, 'chart_modification');
    assert.equal(r1.requiresExplicitApproval, true);

    const r2 = resolveContextualFollowUp({
      userText: 'uh no wait actually use 50',
      conversation: proposalConv,
      chart,
      isVoiceTranscript: true,
    });
    assert.equal(r2.intent, 'revise_instruction');
    assert.deepEqual(r2.revisedParameters, { period: 50 });

    const r3 = resolveContextualFollowUp({
      userText: 'change that to fifty',
      conversation: proposalConv,
      chart,
      isVoiceTranscript: true,
    });
    assert.equal(r3.intent, 'revise_instruction');
    assert.deepEqual(r3.revisedParameters, { period: 50 });

    const r4 = resolveContextualFollowUp({
      userText: 'yeah ok go ahead and continue',
      conversation: proposalConv,
      chart,
      isVoiceTranscript: true,
    });
    assert.equal(r4.intent, 'confirm_proposal');
    assert.equal(r4.canAutoAuthorizeExecution, false);

    const r5 = resolveContextualFollowUp({
      userText: 'Keep everything else the same.',
      conversation: proposalConv,
      chart,
    });
    assert.equal(r5.intent, 'revise_instruction');
    assert.ok(r5.preservedConstraints.includes('keep everything else unchanged'));
    assert.equal(r5.canAutoAuthorizeExecution, false);

    // Revision targeting lastModifiedIndicator must always require explicit approval
    const indMem = createEmptyConversationMemory('conv_b42_ind_rev', {
      symbol: 'BTCUSDT',
      tf: '1h',
    });
    indMem.chartRefs = {
      lastModifiedIndicator: {
        id: 'ema',
        uid: 'ind_ema_1',
        name: 'EMA (20)',
        period: 20,
        updatedAtMs: Date.now(),
      },
    };
    const indConv = makeConv(
      'conv_b42_ind_rev',
      [makeMsg('u1', 'user', 'Check BTC.'), makeMsg('a1', 'assistant', 'Range bound.')],
      indMem
    );
    const r6 = resolveContextualFollowUp({
      userText: 'Change that to 50.',
      conversation: indConv,
      memory: indMem,
      chart,
    });
    assert.equal(r6.intent, 'revise_instruction');
    assert.deepEqual(r6.revisedParameters, { period: 50 });
    assert.equal(r6.authorizationScope, 'chart_modification');
    assert.equal(r6.requiresExplicitApproval, true);
    assert.equal(r6.canAutoAuthorizeExecution, false);
  });

  it('keeps ApprovalLifecycleController, conversation switching, and model routing intact', () => {
    const controller = new ApprovalLifecycleController();
    const convId = 'conv_b42_sec';
    const pendingConv = makeConv(convId, [
      makeMsg('u1', 'user', 'Clear all drawings.'),
      makeMsg('m1', 'assistant', 'Confirmation required.', {
        actionResults: [
          {
            id: 'act_clear',
            label: 'Clear all drawings',
            status: 'awaiting_approval',
            message: 'Pending approval',
            destructive: true,
            rawAction: { type: 'clear_drawings' },
          },
        ],
      }),
    ]);
    const snapshot = { activeConversationId: convId, conversations: [pendingConv] };

    const first = controller.begin({
      conversationId: convId,
      messageId: 'm1',
      actionId: 'act_clear',
      snapshot,
    });
    assert.equal(first.ok, true);
    if (!first.ok) throw new Error('Expected first begin() to succeed');

    // Duplicate confirmation is rejected fail-closed
    const duplicate = controller.begin({
      conversationId: convId,
      messageId: 'm1',
      actionId: 'act_clear',
      snapshot,
    });
    assert.equal(duplicate.ok, false);
    if (!duplicate.ok) assert.equal(duplicate.reason, 'already_confirming');

    // Conversation switch invalidates active approval lifecycle
    controller.invalidateAllExcept('conv_other');
    const afterSwitch = controller.revalidate(first.token, {
      activeConversationId: 'conv_other',
      conversations: [pendingConv],
    });
    assert.equal(afterSwitch.ok, false);

    // Conversational "Proceed." with pending approval NEVER auto-authorizes
    const decision = resolveContextualFollowUp({
      userText: 'Proceed.',
      conversation: pendingConv,
      chart: makeChart(),
    });
    assert.equal(decision.canAutoAuthorizeExecution, false);
    assert.equal(decision.requiresExplicitApproval, true);
    assert.equal(decision.shouldRespondLocally, true);

    // Production verification modules must not reintroduce caller-controlled fetchFn
    const capSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/engine/ai/clarificationCapability.ts'),
      'utf8'
    );
    const clientSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/engine/ai/clarificationClient.ts'),
      'utf8'
    );
    assert.equal(/\bfetchFn\b/.test(capSrc), false);
    assert.equal(/\bfetchFn\b/.test(clientSrc), false);

    // Existing Gemini model routing & Flash failover remain preserved
    const connected = SUPPORTED_GEMINI_MODELS.map((m) => ({ ...m, connected: true }));
    const routed = selectOptimumModel('add EMA 50 to BTCUSDT', connected, false, 2);
    assert.equal(routed?.model.id, 'gemini-helium');
    const failover = selectFailoverModel(
      'gemini-helium',
      classifyGeminiError({ status: 429, message: 'RESOURCE_EXHAUSTED quota' }),
      connected
    );
    assert.equal(failover?.model.id, 'gemini-flash-latest');
  });
});
