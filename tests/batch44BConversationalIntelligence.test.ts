import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Request, Response } from 'express';
import { createAiChatHandler, type GeminiInteractionsClientLike } from '../server/aiChatHandler';
import {
  formatConversationMemoryContext,
  interpretUserPromptDeterministic,
  isAdvisoryOrEducationalPrompt,
  validateSemanticInterpretation,
} from '../server/aiSemanticInterpreter';
import { classifyUserIntent } from '../server/aiTools';
import { ConcurrencyGuard } from '../server/requestProtection';
import { resolveClarificationSelection } from '../src/engine/ai/chatActions';
import {
  buildTaskScopedParameterContext,
  COMPOUND_TASK_TTL_MS,
  createEmptyConversationMemory,
  extractModifiedParamsFromPrompt,
  reconcileChartRefsAgainstChart,
  recordExecutionInMemory,
  resolveActiveParameterContext,
  resolveFollowUpWithMemory,
  sanitizeRequestedParameters,
  TASK_PARAMETER_TTL_MS,
} from '../src/engine/ai/conversationMemory';
import { resolveContextualFollowUp } from '../src/engine/ai/dialogueContext';
import { runIterativeAiTurn } from '../src/engine/ai/iterativeOrchestrator';
import {
  decomposeCompoundRequest,
  normalizeConversationalPrompt,
  planSkillsForRequest,
} from '../src/engine/ai/skills/index';
import type {
  AiConversation,
  AiMessage,
  Bar,
  ChartConfig,
  ConversationMemoryRecord,
  PendingClarification,
} from '../src/types/mevo';

function makeChart(overrides?: Partial<ChartConfig>): ChartConfig {
  return {
    id: 'chart_b44b',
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
    timestamp: '10:30',
    status: 'complete',
    ...extra,
  };
}

function makeConv(
  id: string,
  messages: AiMessage[],
  memory?: ConversationMemoryRecord,
  symbol = 'BTCUSDT'
): AiConversation {
  return {
    id,
    title: `B44B ${id}`,
    symbol,
    updatedAt: '10:30',
    messages,
    memory,
  };
}

function makeSseMockRes() {
  const chunks: string[] = [];
  const res = {
    statusCode: 200,
    headersSent: false,
    writableEnded: false,
    setHeader: () => res,
    flushHeaders: () => {},
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      chunks.push(JSON.stringify(body));
      this.writableEnded = true;
      return this;
    },
    write(chunk: string) {
      chunks.push(chunk);
      return true;
    },
    end() {
      this.writableEnded = true;
      return this;
    },
    on: () => res,
    off: () => res,
    removeListener: () => res,
  };
  return { res: res as unknown as Response, chunks };
}

function makeCapturingHandler(responseText: string) {
  let capturedSystemInstruction = '';
  let capturedToolNames: string[] = [];
  const fakeClient: GeminiInteractionsClientLike = {
    interactions: {
      async create(params) {
        capturedSystemInstruction = params.system_instruction ?? '';
        capturedToolNames = (params.tools ?? []).map((t) => t.name);
        async function* gen() {
          yield {
            event_type: 'step.delta',
            delta: { type: 'text', text: responseText },
          };
          yield { event_type: 'interaction.complete' };
        }
        return gen();
      },
    },
  };
  const handler = createAiChatHandler({
    createGeminiClient: () => fakeClient,
    discoverConnectedModels: async () => ({
      models: [
        {
          id: 'gemini-flash-latest',
          label: 'Gemini Flash',
          connected: true,
          latencyMs: 10,
        } as unknown as import('../server/aiModels').ConnectedAiModel,
      ],
      error: null,
    }),
    concurrencyGuard: new ConcurrencyGuard(4, 10),
    formatErrorMessage: (err) => ({
      status: 500,
      message: err instanceof Error ? err.message : String(err),
    }),
    interpretPrompt: async ({ prompt, history, conversationMemory }) =>
      interpretUserPromptDeterministic({ prompt, history, conversationMemory }),
  });
  return {
    handler,
    getSystemInstruction: () => capturedSystemInstruction,
    getToolNames: () => capturedToolNames,
  };
}

describe('Batch 4.4B — Deeper Conversational Understanding & Context Management', () => {
  it('1: handles informal indicator commands like "Put the RSI on there." without needing tool names', () => {
    const sem = interpretUserPromptDeterministic({
      prompt: 'Put the RSI on there.',
      conversationMemory: {},
    });
    assert.equal(sem.primaryIntent, 'chart_action');
    assert.equal(sem.conversationalIntent, 'indicator_operation');
    assert.equal(sem.requiresChartMutation, true);
    assert.equal(sem.readOnlyIntent, false);
    assert.ok(sem.targetObjects.includes('rsi'));
    assert.equal(classifyUserIntent('Put the RSI on there.', false), 'chart_action');
  });

  it('2: resolves relative adjustments ("Make that one a little slower.") and explicit numeric revisions ("Actually, use 21 instead.")', () => {
    const chart = makeChart({
      indicators: [
        { uid: 'u_ema_20', id: 'ema', period: 20, visible: true, color: '#3b82f6', width: 1.5 },
      ] as unknown as ChartConfig['indicators'],
    });
    const mem = createEmptyConversationMemory('conv_speed', chart);
    mem.chartRefs.lastModifiedIndicator = {
      uid: 'u_ema_20',
      id: 'ema',
      name: 'EMA (20)',
      period: 20,
      updatedAtMs: Date.now(),
    };
    const conv = makeConv(
      'conv_speed',
      [
        makeMsg('u1', 'user', 'Add EMA 20.'),
        makeMsg('a1', 'assistant', 'Added EMA (20) to BTCUSDT (1h).'),
      ],
      mem
    );

    const slower = resolveContextualFollowUp({
      userText: 'Make that one a little slower.',
      conversation: conv,
      memory: mem,
      chart,
    });
    assert.equal(slower.intent, 'revise_instruction');
    assert.equal(slower.conversationalIntent, 'correction');
    assert.equal(slower.canAutoAuthorizeExecution, false);
    assert.equal(slower.shouldRespondLocally, false);
    assert.equal(typeof slower.revisedParameters?.period, 'number');
    assert.ok((slower.revisedParameters?.period as number) > 20);

    const exactRevision = resolveContextualFollowUp({
      userText: 'Actually, use 21 instead.',
      conversation: conv,
      memory: mem,
      chart,
    });
    assert.equal(exactRevision.intent, 'revise_instruction');
    assert.equal(exactRevision.revisedParameters?.period, 21);

    const memFollowUp = resolveFollowUpWithMemory('Actually, use 21 instead.', mem, chart);
    assert.equal(memFollowUp.kind, 'action');
    if (memFollowUp.kind === 'action') {
      assert.equal(memFollowUp.action.type, 'modify_indicator');
      assert.equal(memFollowUp.action.period, 21);
    }

    // Ambiguous relative adjustment when chart has 2 indicators and no lastModifiedIndicator
    const chartTwo = makeChart({
      indicators: [
        { uid: 'u_ema_20', id: 'ema', period: 20, visible: true, color: '#3b82f6', width: 1.5 },
        { uid: 'u_rsi_14', id: 'rsi', period: 14, visible: true, color: '#a855f7', width: 1.5 },
      ] as unknown as ChartConfig['indicators'],
    });
    const memEmpty = createEmptyConversationMemory('conv_ambig_rel', chartTwo);
    const ambigSlower = resolveContextualFollowUp({
      userText: 'Make that one a little slower.',
      conversation: makeConv(
        'conv_ambig_rel',
        [makeMsg('u1', 'user', 'Check EMA and RSI.'), makeMsg('a1', 'assistant', 'Both EMA and RSI are active.')],
        memEmpty
      ),
      memory: memEmpty,
      chart: chartTwo,
    });
    assert.equal(ambigSlower.shouldRespondLocally, true);
    assert.equal(ambigSlower.canAutoAuthorizeExecution, false);
    assert.match(ambigSlower.clarificationMessage ?? '', /which indicator/i);
  });

  it('3: classifies read-only chart inspection & historical lookup ("What\'s happening here?", "Can you show me where the previous move started?") cleanly', () => {
    const whatsHappening = interpretUserPromptDeterministic({
      prompt: "What's happening here?",
      conversationMemory: {},
    });
    assert.equal(whatsHappening.primaryIntent, 'analyze');
    assert.ok(
      whatsHappening.conversationalIntent === 'chart_inspection' ||
        whatsHappening.conversationalIntent === 'market_analysis'
    );
    assert.equal(whatsHappening.requiresChartMutation, false);
    assert.equal(whatsHappening.readOnlyIntent, true);
    assert.equal(classifyUserIntent("What's happening here?", false), 'analyze');

    const prevMove = interpretUserPromptDeterministic({
      prompt: 'Can you show me where the previous move started?',
      conversationMemory: {},
    });
    assert.equal(prevMove.primaryIntent, 'analyze');
    assert.ok(
      prevMove.conversationalIntent === 'chart_inspection' ||
        prevMove.conversationalIntent === 'historical_research'
    );
    assert.equal(prevMove.requiresChartMutation, false);
    assert.equal(prevMove.readOnlyIntent, true);
    assert.equal(classifyUserIntent('Can you show me where the previous move started?', false), 'analyze');
    assert.equal(isAdvisoryOrEducationalPrompt('Can you show me where the previous move started?'), true);
  });

  it('4: handles comparative timeframe and cross-symbol replay ("Compare that with the four-hour chart.", "Do the same thing on ETH.")', () => {
    const chart = makeChart();
    const mem = createEmptyConversationMemory('conv_cmp', chart);
    mem.lastInspectedObject = {
      kind: 'indicator',
      id: 'rsi',
      label: 'RSI (14)',
      updatedAtMs: Date.now(),
    };
    mem.executedActions = [
      {
        actionId: 'act_1',
        fingerprint: 'add_indicator:rsi:14',
        toolName: 'add_indicator',
        status: 'applied',
        summary: 'Added RSI (14)',
        timestamp: Date.now(),
      },
    ];
    const conv = makeConv(
      'conv_cmp',
      [makeMsg('u1', 'user', 'Put RSI on BTC.'), makeMsg('a1', 'assistant', 'Added RSI (14) on BTCUSDT.')],
      mem
    );

    const compare4h = resolveContextualFollowUp({
      userText: 'Compare that with the four-hour chart.',
      conversation: conv,
      memory: mem,
      chart,
    });
    assert.equal(compare4h.conversationalIntent, 'comparison');
    assert.equal(compare4h.authorizationScope, 'research_task');
    assert.equal(compare4h.requiresExplicitApproval, false);
    assert.equal(compare4h.canAutoAuthorizeExecution, false);
    assert.match(compare4h.enrichedPrompt ?? '', /4h/);
    assert.match(compare4h.enrichedPrompt ?? '', /RSI \(14\)/i);

    const semCompare = interpretUserPromptDeterministic({
      prompt: 'Compare that with the four-hour chart.',
      conversationMemory: {},
    });
    assert.equal(semCompare.conversationalIntent, 'comparison');
    assert.equal(semCompare.readOnlyIntent, true);
    assert.equal(semCompare.targetChartOrWorkspace?.timeframe, '4h');

    const replayEth = resolveContextualFollowUp({
      userText: 'Do the same thing on ETH.',
      conversation: conv,
      memory: mem,
      chart,
    });
    assert.equal(replayEth.conversationalIntent, 'chart_mutation');
    assert.equal(replayEth.authorizationScope, 'chart_modification');
    assert.equal(replayEth.requiresExplicitApproval, true);
    assert.equal(replayEth.canAutoAuthorizeExecution, false);
    assert.match(replayEth.enrichedPrompt ?? '', /ETH/i);
    assert.match(replayEth.enrichedPrompt ?? '', /Added RSI \(14\)/i);

    // Without prior action -> asks clarification cleanly
    const noPrior = resolveContextualFollowUp({
      userText: 'Do the same thing on ETH.',
      conversation: makeConv('conv_noprior', [], createEmptyConversationMemory('conv_noprior', chart)),
      memory: createEmptyConversationMemory('conv_noprior', chart),
      chart,
    });
    assert.equal(noPrior.shouldRespondLocally, true);
    assert.equal(noPrior.intent, 'ambiguous_intent');
  });

  it('5: resolves drawing ordinals ("No, I meant the other line.") and respects negations ("Remove that and leave the moving average.")', () => {
    const chart = makeChart({
      indicators: [
        { uid: 'u_ema_20', id: 'ema', period: 20, visible: true, color: '#3b82f6', width: 1.5 },
        { uid: 'u_rsi_14', id: 'rsi', period: 14, visible: true, color: '#a855f7', width: 1.5 },
      ] as unknown as ChartConfig['indicators'],
      drawings: [
        { id: 101, tool: 'trend', name: 'Trendline #1' },
        { id: 102, tool: 'hline', name: 'Horizontal Support #2' },
      ] as unknown as ChartConfig['drawings'],
    });
    const mem = createEmptyConversationMemory('conv_neg', chart);
    mem.chartRefs.lastDrawingId = 101;
    const conv = makeConv(
      'conv_neg',
      [makeMsg('u1', 'user', 'Check the trendline.'), makeMsg('a1', 'assistant', 'Looking at Trendline #1.')],
      mem
    );

    const otherLine = resolveContextualFollowUp({
      userText: 'No, I meant the other line.',
      conversation: conv,
      memory: mem,
      chart,
    });
    assert.equal(otherLine.intent, 'select_option');
    assert.equal(otherLine.selectedOption?.objectUid, '102');
    assert.equal(otherLine.resolvedChartTarget?.kind, 'drawing');

    const removeLeaveMa = resolveContextualFollowUp({
      userText: 'Remove that and leave the moving average.',
      conversation: conv,
      memory: mem,
      chart,
    });
    assert.equal(removeLeaveMa.intent, 'select_option');
    assert.equal(removeLeaveMa.resolvedChartTarget?.id, 'rsi');
    assert.equal(removeLeaveMa.canAutoAuthorizeExecution, false);
    assert.equal(removeLeaveMa.requiresExplicitApproval, true);
    assert.ok(removeLeaveMa.preservedConstraints.some((c) => c.includes('moving average')));

    const oldLineNewOne = resolveContextualFollowUp({
      userText: 'Remove the old line, but leave the new one.',
      conversation: conv,
      memory: mem,
      chart,
    });
    assert.equal(oldLineNewOne.intent, 'select_option');
    assert.equal(oldLineNewOne.selectedOption?.objectUid, '101');
  });

  it('6: keeps short confirmations safe ("Proceed.", "Yes, that\'s the one.") and never auto-authorizes mutations', () => {
    const chart = makeChart({
      indicators: [
        { uid: 'u_rsi_14', id: 'rsi', period: 14, visible: true, color: '#a855f7', width: 1.5 },
      ] as unknown as ChartConfig['indicators'],
    });
    const convWithPendingApproval = makeConv('conv_proc', [
      makeMsg('u1', 'user', 'Remove all drawings.'),
      makeMsg('a1', 'assistant', 'Ready to clear all drawings. Click Confirm to execute.', {
        actionResults: [
          {
            id: 'act_clear',
            label: 'Clear all drawings',
            status: 'awaiting_approval',
            message: 'Confirmation required',
            destructive: true,
          },
        ],
      }),
    ]);

    const proceedPending = resolveContextualFollowUp({
      userText: 'Proceed.',
      conversation: convWithPendingApproval,
      chart,
    });
    assert.equal(proceedPending.canAutoAuthorizeExecution, false);
    assert.equal(proceedPending.requiresExplicitApproval, true);
    assert.equal(proceedPending.shouldRespondLocally, true);
    assert.match(proceedPending.clarificationMessage ?? '', /Confirm button/i);

    const narrowedPending: PendingClarification = {
      id: 'clar_1',
      conversationId: 'conv_narrow',
      originalInstruction: 'Modify RSI to 21',
      question: 'Did you mean RSI (14)?',
      operation: 'modify_indicator',
      candidates: [{ uid: 'u_rsi_14', id: 'rsi', name: 'RSI (14)' }],
      pendingParameters: { period: 21 },
      createdAtMs: Date.now(),
    };
    const resolvedClar = resolveClarificationSelection("Yes, that's the one.", narrowedPending.candidates);
    assert.ok(resolvedClar);
    assert.equal(resolvedClar?.id, 'rsi');

    // Dialogue context resolution with 1 narrowed option
    const convSingleOpt = makeConv(
      'conv_narrow',
      [
        makeMsg('u1', 'user', 'Modify RSI'),
        makeMsg('a1', 'assistant', 'Did you mean RSI (14)?'),
      ],
      {
        ...createEmptyConversationMemory('conv_narrow', chart),
        pendingClarification: narrowedPending,
      }
    );
    const yesThatsOne = resolveContextualFollowUp({
      userText: "Yes, that's the one.",
      conversation: convSingleOpt,
      memory: convSingleOpt.memory,
      chart,
    });
    assert.equal(yesThatsOne.intent, 'select_option');
    assert.equal(yesThatsOne.selectedOption?.objectUid, 'u_rsi_14');
    assert.equal(yesThatsOne.canAutoAuthorizeExecution, false);
  });

  it('7: handles voice transcripts, self-corrections, negated replacements, and ordered compound tasks ("Explain it first, then add it.")', () => {
    const voiceNorm = normalizeConversationalPrompt('add uh add e m a twenty five on four-hour chart', {
      isVoiceTranscript: true,
    });
    assert.ok(!/\buh\b/i.test(voiceNorm.normalizedPrompt));
    assert.ok(!/\badd\s+add\b/i.test(voiceNorm.normalizedPrompt));
    assert.match(voiceNorm.normalizedPrompt, /\b4h\b/i);

    const decimals = normalizeConversationalPrompt('set level to 0.382 and risk 1.5% on vwop', {
      isVoiceTranscript: true,
    });
    assert.match(decimals.normalizedPrompt, /0\.382/);
    assert.match(decimals.normalizedPrompt, /1\.5%/);
    assert.match(decimals.normalizedPrompt, /\bvwap\b/i);

    const dailyNotWeekly = normalizeConversationalPrompt('I said the daily chart, not weekly.');
    assert.equal(dailyNotWeekly.selfCorrection.detected, true);
    assert.match(dailyNotWeekly.selfCorrection.retainedClause, /\b1d\b/i);
    assert.ok(dailyNotWeekly.negatedTargets?.some((n) => /\b1w\b|weekly/i.test(n)));

    const replaceSentence = normalizeConversationalPrompt('Add RSI. Actually, make it MACD.');
    assert.equal(replaceSentence.selfCorrection.detected, true);
    assert.match(replaceSentence.selfCorrection.retainedClause, /\bMACD\b/i);
    assert.ok(!/\bRSI\b/i.test(replaceSentence.selfCorrection.retainedClause));

    const dropOne = normalizeConversationalPrompt('Add RSI and MACD — actually drop MACD');
    assert.equal(dropOne.selfCorrection.detected, true);
    assert.ok(dropOne.retainedValidSubtasks?.some((s) => /\bRSI\b/i.test(s)));
    assert.ok(dropOne.negatedTargets?.some((n) => /\bMACD\b/i.test(n)));

    const explainThenAdd = interpretUserPromptDeterministic({
      prompt: 'Explain it first, then add it.',
      conversationMemory: {
        chartRefs: { lastIndicatorId: 'rsi' },
      },
    });
    assert.equal(explainThenAdd.conversationalIntent, 'compound_task');
    assert.ok(explainThenAdd.secondaryIntents?.includes('educational_explanation'));
    assert.ok(explainThenAdd.subtaskDependencies && explainThenAdd.subtaskDependencies.length >= 2);
    const subtasks = decomposeCompoundRequest('Explain it first, then add it.');
    assert.equal(subtasks[0]?.kind, 'explain');
    assert.equal(subtasks[0]?.readOnlyConstraint, true);
    assert.equal(subtasks[1]?.kind, 'chart_mutation');
    assert.equal(subtasks[1]?.requiresApproval, true);
  });

  it('8: injects clean ConversationalUnderstanding into Gemini server handler and enforces read-only & hygiene rules', async () => {
    const cap = makeCapturingHandler('Here is what the current structure shows.');
    const { res, chunks } = makeSseMockRes();

    await cap.handler(
      {
        body: {
          prompt: 'Remove that and leave the moving average.',
          requestedModel: 'auto',
          history: [],
          chartContext: 'Symbol=BTCUSDT | TF=1h | ActiveIndicators=[EMA(20), RSI(14)]',
          conversationId: 'conv_srv_1',
          requestId: 'req_srv_1',
          assistantMessageId: 'amsg_srv_1',
          conversationMemory: {
            conversationId: 'conv_srv_1',
            chartRefs: { lastIndicatorId: 'rsi' },
            lastRequestedParameters: { period: 14 },
          },
        },
        headers: {},
        ip: '127.0.0.1',
      } as unknown as Request,
      res
    );

    const sys = cap.getSystemInstruction();
    assert.match(sys, /ConversationalUnderstanding:/);
    assert.match(sys, /DO_NOT_TOUCH \/ EXCLUDED=\[.*moving average.*\]/i);
    assert.match(sys, /NEVER expose internal skill IDs/i);
    assert.ok(chunks.some((c) => c.includes('"type":"done"')));

    // Verify read-only inspection prompt blocks mutation tools
    const roCap = makeCapturingHandler('The previous move started around swing low 62100.');
    const roRes = makeSseMockRes();
    await roCap.handler(
      {
        body: {
          prompt: 'Can you show me where the previous move started?',
          requestedModel: 'auto',
          history: [],
          chartContext: 'Symbol=BTCUSDT | TF=1h | ActiveIndicators=[EMA(20)]',
          conversationId: 'conv_srv_2',
          requestId: 'req_srv_2',
          assistantMessageId: 'amsg_srv_2',
        },
        headers: {},
        ip: '127.0.0.1',
      } as unknown as Request,
      roRes.res
    );
    const exposedTools = roCap.getToolNames();
    assert.ok(!exposedTools.includes('add_indicator'));
    assert.ok(!exposedTools.includes('draw_chart_object'));
    assert.ok(exposedTools.includes('inspect_chart_state'));

    // Routing produces clean user-facing summary free of raw internal skill IDs
    const sem = interpretUserPromptDeterministic({ prompt: "What's happening here?", conversationMemory: {} });
    const plan = planSkillsForRequest({
      prompt: "What's happening here?",
      semantic: sem,
      intent: 'analyze',
      isActionFastPath: false,
      hasAttachment: false,
      activeIndicatorIds: ['ema'],
      activeDrawingTools: [],
      hasChartState: true,
    });
    assert.ok(plan.primarySkill.skillId);
    assert.equal(plan.normalization.originalPrompt, "What's happening here?");
    assert.equal(extractModifiedParamsFromPrompt('use 21 instead').period, 21);
  });

  it('9: tracks lastInspectedObject, lastRequestedParameters, and partial compound execution in orchestrator workingMemory', async () => {
    const chart = makeChart({
      indicators: [
        { uid: 'u_ema_20', id: 'ema', period: 20, visible: true, color: '#3b82f6', width: 1.5 },
      ] as unknown as ChartConfig['indicators'],
    });
    const mem = createEmptyConversationMemory('conv_orch', chart);

    const round0Body = [
      `data: ${JSON.stringify({
        type: 'meta',
        intent: 'chart_action',
        toolMode: 'native_tools',
        semantic: {
          primaryIntent: 'chart_action',
          conversationalIntent: 'compound_task',
          secondaryIntents: ['educational_explanation', 'indicator_operation'],
          requestedParameters: { period: 14 },
          subtaskDependencies: [
            { order: 1, action: 'explain RSI', readOnly: true, dependsOn: [] },
            { order: 2, action: 'add RSI', readOnly: false, dependsOn: [1] },
          ],
          requiresChartMutation: true,
          requiresToolCall: true,
          shouldClarify: false,
          ambiguousReferences: [],
          targetObjects: ['rsi'],
          confidence: 'high',
          reasoningSummary: 'Explain then add RSI.',
        },
      })}\n\n`,
      `data: ${JSON.stringify({
        type: 'inspect_request',
        id: 'call_insp_1',
        toolName: 'inspect_chart_state',
        payload: { scope: 'all' },
      })}\n\n`,
      `data: ${JSON.stringify({
        type: 'delta',
        text: 'RSI measures momentum.',
      })}\n\n`,
      `data: ${JSON.stringify({
        type: 'turn_steps',
        steps: [
          { type: 'function_call', id: 'call_insp_1', name: 'inspect_chart_state', arguments: { scope: 'all' } },
        ],
      })}\n\n`,
      `data: ${JSON.stringify({ type: 'done' })}\n\n`,
    ].join('');

    const round1Body = [
      `data: ${JSON.stringify({
        type: 'meta',
        intent: 'chart_action',
        toolMode: 'native_tools',
      })}\n\n`,
      `data: ${JSON.stringify({
        type: 'action',
        id: 'call_add_1',
        toolName: 'add_indicator',
        payload: { type: 'add_indicator', indicator: 'rsi', period: 14, label: 'Add RSI (14)' },
      })}\n\n`,
      `data: ${JSON.stringify({
        type: 'turn_steps',
        steps: [
          { type: 'function_call', id: 'call_add_1', name: 'add_indicator', arguments: { indicator: 'rsi' } },
        ],
      })}\n\n`,
      `data: ${JSON.stringify({ type: 'done' })}\n\n`,
    ].join('');

    let callNum = 0;
    const encoder = new TextEncoder();
    const fakeFetch: typeof fetch = async () => {
      const bodyStr = callNum++ === 0 ? round0Body : round1Body;
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(bodyStr));
            controller.close();
          },
        }),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
      );
    };

    const turnResult = await runIterativeAiTurn({
      prompt: 'Explain it first, then add RSI 14.',
      requestedModel: 'auto',
      history: [],
      conversationId: 'conv_orch',
      requestId: 'req_orch_1',
      aMsgId: 'amsg_orch_1',
      initialMemory: mem,
      autoApply: false,
      maxIterations: 2,
      signal: new AbortController().signal,
      fetchFn: fakeFetch,
      buildQuantPayload: () => ({ report: null, telemetry: 'Symbol=BTCUSDT | TF=1h' }),
      getChart: () => chart,
      getBars: () => [] as Bar[],
      getOverlays: () => ({ showVP: false, showSessions: false, showDrawings: true, showEvents: false }),
      runActionBatch: () => null,
    });

    assert.equal(turnResult.workingMemory.lastInspectedObject?.kind, 'indicator');
    assert.equal(turnResult.workingMemory.lastRequestedParameters?.period, 14);
    assert.ok(turnResult.workingMemory.incompleteCompoundTask);
    assert.ok(
      turnResult.workingMemory.incompleteCompoundTask?.completedClauses.some((s) =>
        s.includes('explained')
      )
    );
    assert.ok(
      turnResult.workingMemory.incompleteCompoundTask?.remainingClauses.some((s) => s.includes('RSI'))
    );
  });

  it('10: enforces task-scoped parameter isolation, TTL expiry, chart-switch invalidation, and sanitization', async () => {
    const poisoned = JSON.parse(
      '{"__proto__":{"polluted":true},"constructor":{"bad":1},"prototype":{"bad":2},"period":9999,"width":99,"fillOpacity":5,"color":"' +
        'a'.repeat(200) +
        '"}'
    );
    const cleaned = sanitizeRequestedParameters(poisoned);
    assert.equal(Object.prototype.hasOwnProperty.call(cleaned, '__proto__'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(cleaned, 'constructor'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(cleaned, 'prototype'), false);
    assert.equal(cleaned.period, undefined);
    assert.equal(cleaned.width, undefined);
    assert.equal(cleaned.fillOpacity, undefined);
    assert.equal(typeof cleaned.color, 'string');
    assert.equal((cleaned.color as string).length, 120);
    assert.equal(({} as Record<string, unknown>).polluted, undefined);

    const chartBtc = makeChart({ symbol: 'BTCUSDT', tf: '1h' });
    const chartEth = makeChart({ symbol: 'ETHUSDT', tf: '4h' });
    const baseTime = 1_700_000_000_000;
    const paramCtx = buildTaskScopedParameterContext({
      conversationId: 'conv_A',
      taskId: 'task_ema_1',
      operation: 'modify',
      targetObject: 'ema',
      symbol: 'BTCUSDT',
      timeframe: '1h',
      parameters: { period: 50, color: '#22c55e' },
      nowMs: baseTime,
    });
    assert.ok(paramCtx);

    const mem = {
      ...createEmptyConversationMemory('conv_A', chartBtc),
      lastRequestedParameterContext: paramCtx,
      lastRequestedParameters: { period: 50, color: '#22c55e' },
    };

    // Valid match
    assert.equal(
      resolveActiveParameterContext(mem, {
        conversationId: 'conv_A',
        taskId: 'task_ema_1',
        symbol: 'BTCUSDT',
        timeframe: '1h',
        nowMs: baseTime + 1000,
      })?.parameters.period,
      50
    );
    // Expired
    assert.equal(
      resolveActiveParameterContext(mem, {
        conversationId: 'conv_A',
        taskId: 'task_ema_1',
        symbol: 'BTCUSDT',
        timeframe: '1h',
        nowMs: baseTime + TASK_PARAMETER_TTL_MS + 1,
      }),
      null
    );
    // Cross-conversation
    assert.equal(
      resolveActiveParameterContext(mem, {
        conversationId: 'conv_B',
        taskId: 'task_ema_1',
        symbol: 'BTCUSDT',
        timeframe: '1h',
        nowMs: baseTime + 1000,
      }),
      null
    );
    // Symbol/timeframe switch
    assert.equal(
      resolveActiveParameterContext(mem, {
        conversationId: 'conv_A',
        taskId: 'task_ema_1',
        symbol: 'ETHUSDT',
        timeframe: '4h',
        nowMs: baseTime + 1000,
      }),
      null
    );
    // Cross-task
    assert.equal(
      resolveActiveParameterContext(mem, {
        conversationId: 'conv_A',
        taskId: 'task_other',
        symbol: 'BTCUSDT',
        timeframe: '1h',
        nowMs: baseTime + 1000,
      }),
      null
    );

    // Reconciliation clears mismatched params
    const reconciled = reconcileChartRefsAgainstChart(mem, chartEth);
    assert.equal(reconciled.lastRequestedParameterContext, null);
    assert.equal(reconciled.lastRequestedParameters, undefined);

    // Prompt formatter excludes expired or cross-conversation contexts
    assert.equal(
      formatConversationMemoryContext(mem as unknown as Record<string, unknown>, {
        conversationId: 'conv_B',
        symbol: 'BTCUSDT',
        timeframe: '1h',
        nowMs: baseTime + 1000,
      }).includes('LastRequestedParameters'),
      false
    );
    assert.equal(
      formatConversationMemoryContext(mem as unknown as Record<string, unknown>, {
        conversationId: 'conv_A',
        symbol: 'BTCUSDT',
        timeframe: '1h',
        nowMs: baseTime + TASK_PARAMETER_TTL_MS + 5,
      }).includes('LastRequestedParameters'),
      false
    );

    // Unrelated task in orchestrator does NOT inherit old period=50
    const encoder = new TextEncoder();
    const makeSse = (events: unknown[]) =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(encoder.encode(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')));
            c.close();
          },
        }),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
      );

    const freshNow = Date.now();
    const activeMem = {
      ...createEmptyConversationMemory('conv_A', chartBtc),
      lastRequestedParameterContext: buildTaskScopedParameterContext({
        conversationId: 'conv_A',
        taskId: 'task_prior_ema',
        operation: 'modify',
        targetObject: 'ema',
        symbol: 'BTCUSDT',
        timeframe: '1h',
        parameters: { period: 50, color: '#22c55e' },
        nowMs: freshNow,
      }),
      lastRequestedParameters: { period: 50, color: '#22c55e' },
    };

    const unrelatedRes = await runIterativeAiTurn({
      prompt: 'Draw a red horizontal line at 70000.',
      requestedModel: 'auto',
      history: [],
      conversationId: 'conv_A',
      requestId: 'req_unrel_1',
      aMsgId: 'amsg_unrel_1',
      initialMemory: activeMem,
      autoApply: false,
      maxIterations: 1,
      signal: new AbortController().signal,
      fetchFn: async () =>
        makeSse([
          {
            type: 'meta',
            intent: 'draw_object',
            toolMode: 'native_tools',
            semantic: {
              primaryIntent: 'draw_object',
              conversationalIntent: 'drawing_operation',
              requestedParameters: { color: '#ef4444' },
              requestedOperations: ['draw'],
              requiresChartMutation: true,
              requiresToolCall: true,
              shouldClarify: false,
              ambiguousReferences: [],
              targetObjects: ['hline'],
              confidence: 0.9,
              reasoningSummary: 'Draw horizontal line.',
            },
          },
          { type: 'delta', text: 'Ready to draw.' },
          { type: 'done' },
        ]),
      buildQuantPayload: () => ({ report: null, telemetry: 'Symbol=BTCUSDT | TF=1h' }),
      getChart: () => chartBtc,
      getBars: () => [] as Bar[],
      getOverlays: () => ({ showVP: false, showSessions: false, showDrawings: true, showEvents: false }),
      runActionBatch: () => null,
    });
    assert.equal(unrelatedRes.workingMemory.lastRequestedParameters?.color, '#ef4444');
    assert.equal(unrelatedRes.workingMemory.lastRequestedParameters?.period, undefined);

    // Explicit follow-up correction merges into prior task context
    const correctionRes = await runIterativeAiTurn({
      prompt: 'Actually, use 21 instead and keep everything else the same.',
      requestedModel: 'auto',
      history: [],
      conversationId: 'conv_A',
      requestId: 'req_corr_1',
      aMsgId: 'amsg_corr_1',
      initialMemory: activeMem,
      autoApply: false,
      maxIterations: 1,
      signal: new AbortController().signal,
      fetchFn: async () =>
        makeSse([
          {
            type: 'meta',
            intent: 'modify_indicator',
            toolMode: 'native_tools',
            semantic: {
              primaryIntent: 'follow_up_correction',
              conversationalIntent: 'correction',
              requestedParameters: { period: 21 },
              requestedOperations: ['modify'],
              requiresChartMutation: true,
              requiresToolCall: true,
              shouldClarify: false,
              ambiguousReferences: ['it'],
              targetObjects: ['ema'],
              confidence: 0.9,
              reasoningSummary: 'Correction to period.',
            },
          },
          { type: 'delta', text: 'Updating period to 21.' },
          { type: 'done' },
        ]),
      buildQuantPayload: () => ({ report: null, telemetry: 'Symbol=BTCUSDT | TF=1h' }),
      getChart: () => chartBtc,
      getBars: () => [] as Bar[],
      getOverlays: () => ({ showVP: false, showSessions: false, showDrawings: true, showEvents: false }),
      runActionBatch: () => null,
    });
    assert.equal(correctionRes.workingMemory.lastRequestedParameters?.period, 21);
    assert.equal(correctionRes.workingMemory.lastRequestedParameters?.color, '#22c55e');
  });

  it('11: preserves approvalRequired in subtasks, blocks out-of-order mutations, and prevents text-only completion of analyze steps', async () => {
    const det = interpretUserPromptDeterministic({
      prompt: 'Analyze BTC trend first, then add RSI 14.',
    });
    assert.ok(det.subtaskDependencies && det.subtaskDependencies.length >= 2);
    const mutationSubtask = det.subtaskDependencies.find((d) => !d.readOnly);
    assert.ok(mutationSubtask);
    assert.equal(mutationSubtask.approvalRequired, true);
    assert.equal(mutationSubtask.requiresMutation, true);
    assert.ok(mutationSubtask.id?.startsWith('st_'));

    const validated = validateSemanticInterpretation({
      primaryIntent: 'chart_action',
      requiresChartMutation: true,
      requiresToolCall: true,
      shouldClarify: false,
      targetObjects: ['rsi'],
      requestedOperations: ['add'],
      subtaskDependencies: det.subtaskDependencies,
      confidence: 0.9,
      reasoningSummary: 'Ordered compound task.',
    });
    assert.ok(validated?.subtaskDependencies?.some((d) => d.approvalRequired === true));

    const chart = makeChart();
    const mem = createEmptyConversationMemory('conv_dep', chart);
    let batchCalled = false;
    const encoder = new TextEncoder();
    const makeSse = (events: unknown[]) =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(encoder.encode(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')));
            c.close();
          },
        }),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
      );

    // Out-of-order mutation before predecessor analyze subtask completes MUST be blocked
    const blockedRes = await runIterativeAiTurn({
      prompt: 'Analyze the chart first, then add RSI 14.',
      requestedModel: 'auto',
      history: [],
      conversationId: 'conv_dep',
      requestId: 'req_dep_block',
      aMsgId: 'amsg_dep_block',
      initialMemory: mem,
      autoApply: true,
      maxIterations: 1,
      signal: new AbortController().signal,
      fetchFn: async () =>
        makeSse([
          {
            type: 'meta',
            intent: 'chart_action',
            toolMode: 'native_tools',
            semantic: {
              primaryIntent: 'chart_action',
              conversationalIntent: 'compound_task',
              subtaskDependencies: [
                { id: 'st_1', order: 1, action: 'analyze market structure', kind: 'analyze', readOnly: true, requiresMutation: false, approvalRequired: false, dependsOn: [] },
                { id: 'st_2', order: 2, action: 'add RSI 14', kind: 'chart_mutation', readOnly: false, requiresMutation: true, approvalRequired: true, dependsOn: [1] },
              ],
              requiresChartMutation: true,
              requiresToolCall: true,
              shouldClarify: false,
              ambiguousReferences: [],
              targetObjects: ['rsi'],
              confidence: 0.9,
              reasoningSummary: 'Analyze then add RSI.',
            },
          },
          { type: 'delta', text: 'Here is a quick opinion without calling any analysis tool.' },
          {
            type: 'action',
            id: 'call_premature_add',
            toolName: 'add_indicator',
            payload: { type: 'add_indicator', indicator: 'rsi', period: 14, label: 'Add RSI (14)' },
          },
          {
            type: 'turn_steps',
            steps: [{ type: 'function_call', id: 'call_premature_add', name: 'add_indicator', arguments: { indicator: 'rsi' } }],
          },
          { type: 'done' },
        ]),
      buildQuantPayload: () => ({ report: null, telemetry: 'Symbol=BTCUSDT | TF=1h' }),
      getChart: () => chart,
      getBars: () => [] as Bar[],
      getOverlays: () => ({ showVP: false, showSessions: false, showDrawings: true, showEvents: false }),
      runActionBatch: () => {
        batchCalled = true;
        return null;
      },
    });

    assert.equal(batchCalled, false);
    assert.ok(blockedRes.liveLedger.some((l) => l.status === 'rejected'));
    assert.ok(blockedRes.combinedResults.some((r) => r.status === 'failed' && r.message.includes('Blocked')));
    // Text alone must NOT mark analyze subtask as completed
    const analyzeSt = blockedRes.workingMemory.incompleteCompoundTask?.subtasks?.find((s) => s.id === 'st_1');
    const mutSt = blockedRes.workingMemory.incompleteCompoundTask?.subtasks?.find((s) => s.id === 'st_2');
    assert.equal(analyzeSt?.status, 'pending');
    assert.equal(mutSt?.status, 'failed');

    // Valid ordered execution: inspect_request completes st_1, then round 1 mutation runs and completes task
    let round = 0;
    let appliedOk = false;
    const orderedRes = await runIterativeAiTurn({
      prompt: 'Inspect the chart first, then add RSI 14.',
      requestedModel: 'auto',
      history: [],
      conversationId: 'conv_dep',
      requestId: 'req_dep_ok',
      aMsgId: 'amsg_dep_ok',
      initialMemory: createEmptyConversationMemory('conv_dep', chart),
      autoApply: true,
      maxIterations: 2,
      signal: new AbortController().signal,
      fetchFn: async () => {
        if (round++ === 0) {
          return makeSse([
            {
              type: 'meta',
              intent: 'chart_action',
              toolMode: 'native_tools',
              semantic: {
                primaryIntent: 'chart_action',
                conversationalIntent: 'compound_task',
                subtaskDependencies: [
                  { id: 'st_1', order: 1, action: 'inspect chart', kind: 'inspect', readOnly: true, requiresMutation: false, approvalRequired: false, dependsOn: [] },
                  { id: 'st_2', order: 2, action: 'add RSI 14', kind: 'chart_mutation', readOnly: false, requiresMutation: true, approvalRequired: true, dependsOn: [1] },
                ],
                requiresChartMutation: true,
                requiresToolCall: true,
                shouldClarify: false,
                ambiguousReferences: [],
                targetObjects: ['rsi'],
                confidence: 0.9,
                reasoningSummary: 'Inspect then add RSI.',
              },
            },
            { type: 'inspect_request', id: 'call_insp_ok', toolName: 'inspect_chart_state', payload: { scope: 'all' } },
            { type: 'turn_steps', steps: [{ type: 'function_call', id: 'call_insp_ok', name: 'inspect_chart_state', arguments: { scope: 'all' } }] },
            { type: 'done' },
          ]);
        }
        return makeSse([
          { type: 'meta', intent: 'chart_action', toolMode: 'native_tools' },
          {
            type: 'action',
            id: 'call_add_ok',
            toolName: 'add_indicator',
            payload: { type: 'add_indicator', indicator: 'rsi', period: 14, label: 'Add RSI (14)' },
          },
          { type: 'turn_steps', steps: [{ type: 'function_call', id: 'call_add_ok', name: 'add_indicator', arguments: { indicator: 'rsi' } }] },
          { type: 'done' },
        ]);
      },
      buildQuantPayload: () => ({ report: null, telemetry: 'Symbol=BTCUSDT | TF=1h' }),
      getChart: () => chart,
      getBars: () => [] as Bar[],
      getOverlays: () => ({ showVP: false, showSessions: false, showDrawings: true, showEvents: false }),
      runActionBatch: (items) => {
        appliedOk = true;
        return {
          results: items.map((it) => ({
            id: it.id,
            label: 'Add RSI (14)',
            status: 'applied' as const,
            message: 'Added RSI (14)',
          })),
          updatedRefs: {},
          overallStatus: 'applied' as const,
          appliedCount: items.length,
          failedCount: 0,
          awaitingApprovalCount: 0,
          awaitingClarificationCount: 0,
          totalCount: items.length,
          summary: 'Applied 1 action.',
        };
      },
    });
    assert.equal(appliedOk, true);
    assert.equal(orderedRes.workingMemory.incompleteCompoundTask, null);
  });

  it('12: refuses to revive cancelled/expired compound tasks, resumes active tasks skipping completed steps, and keeps unrelated turns isolated', async () => {
    const chart = makeChart();
    const now = Date.now();
    const cancelledMem: ConversationMemoryRecord = {
      ...createEmptyConversationMemory('conv_ct', chart),
      incompleteCompoundTask: {
        taskId: 'ct_1',
        conversationId: 'conv_ct',
        taskText: 'Inspect then add RSI',
        symbol: 'BTCUSDT',
        timeframe: '1h',
        status: 'cancelled',
        subtasks: [
          { id: 'st_1', order: 1, action: 'inspect chart', kind: 'inspect', readOnly: true, requiresMutation: false, approvalRequired: false, dependsOn: [], status: 'completed' },
          { id: 'st_2', order: 2, action: 'add RSI', kind: 'chart_mutation', readOnly: false, requiresMutation: true, approvalRequired: true, dependsOn: [1], status: 'cancelled' },
        ],
        completedClauses: ['inspect chart'],
        remainingClauses: [],
        createdAtMs: now - 1000,
        updatedAtMs: now - 1000,
        expiresAtMs: now + COMPOUND_TASK_TTL_MS,
      },
    };
    const conv = makeConv('conv_ct', [makeMsg('m1', 'user', 'Inspect then add RSI')], cancelledMem);
    const cancelledDec = resolveContextualFollowUp({
      userText: 'Proceed.',
      conversation: conv,
      memory: cancelledMem,
      chart,
      nowMs: now,
    });
    assert.equal(cancelledDec.shouldRespondLocally, true);
    assert.equal(cancelledDec.canAutoAuthorizeExecution, false);
    assert.match(cancelledDec.clarificationMessage || '', /cancelled/i);

    const expiredMem: ConversationMemoryRecord = {
      ...createEmptyConversationMemory('conv_ct', chart),
      incompleteCompoundTask: {
        ...cancelledMem.incompleteCompoundTask!,
        status: 'in_progress',
        expiresAtMs: now - 5000,
      },
    };
    const expiredDec = resolveContextualFollowUp({
      userText: 'Continue.',
      conversation: makeConv('conv_ct', [], expiredMem),
      memory: expiredMem,
      chart,
      nowMs: now,
    });
    assert.equal(expiredDec.shouldRespondLocally, true);
    assert.match(expiredDec.clarificationMessage || '', /expired/i);

    const activeMem: ConversationMemoryRecord = {
      ...createEmptyConversationMemory('conv_ct', chart),
      incompleteCompoundTask: {
        taskId: 'ct_live',
        conversationId: 'conv_ct',
        taskText: 'Inspect then add RSI',
        symbol: 'BTCUSDT',
        timeframe: '1h',
        status: 'in_progress',
        subtasks: [
          { id: 'st_1', order: 1, action: 'inspect chart', kind: 'inspect', readOnly: true, requiresMutation: false, approvalRequired: false, dependsOn: [], status: 'completed' },
          { id: 'st_2', order: 2, action: 'add RSI 14', kind: 'chart_mutation', readOnly: false, requiresMutation: true, approvalRequired: true, dependsOn: [1], status: 'pending' },
        ],
        completedClauses: ['inspect chart'],
        remainingClauses: ['add RSI 14'],
        createdAtMs: now - 1000,
        updatedAtMs: now - 1000,
        expiresAtMs: now + COMPOUND_TASK_TTL_MS,
      },
    };
    const resumeDec = resolveContextualFollowUp({
      userText: 'Proceed.',
      conversation: makeConv('conv_ct', [], activeMem),
      memory: activeMem,
      chart,
      nowMs: now,
    });
    assert.equal(resumeDec.shouldRespondLocally, false);
    assert.equal(resumeDec.canAutoAuthorizeExecution, false);
    assert.match(resumeDec.enrichedPrompt || '', /DO NOT repeat.*inspect chart/i);
    assert.match(resumeDec.enrichedPrompt || '', /add RSI 14/i);

    // Cross-conversation compound task is ignored
    const crossConvDec = resolveContextualFollowUp({
      userText: 'Proceed.',
      conversation: makeConv('conv_OTHER', [], activeMem),
      memory: { ...activeMem, conversationId: 'conv_OTHER' },
      chart,
      nowMs: now,
    });
    assert.equal(crossConvDec.shouldRespondLocally, true);
    assert.equal(crossConvDec.canAutoAuthorizeExecution, false);

    // Unrelated non-compound prompt must NOT overwrite or resume activeMem.incompleteCompoundTask
    const encoder = new TextEncoder();
    const unrelatedTurn = await runIterativeAiTurn({
      prompt: 'What is MACD?',
      requestedModel: 'auto',
      history: [],
      conversationId: 'conv_ct',
      requestId: 'req_unrel_ct',
      aMsgId: 'amsg_unrel_ct',
      initialMemory: activeMem,
      autoApply: false,
      maxIterations: 1,
      signal: new AbortController().signal,
      fetchFn: async () =>
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({
                    type: 'meta',
                    intent: 'explain',
                    toolMode: 'none',
                    semantic: {
                      primaryIntent: 'explain',
                      conversationalIntent: 'educational_explanation',
                      readOnlyIntent: true,
                      requiresChartMutation: false,
                      requiresToolCall: false,
                      shouldClarify: false,
                      ambiguousReferences: [],
                      targetObjects: ['macd'],
                      confidence: 0.9,
                      reasoningSummary: 'Explain MACD.',
                    },
                  })}\n\n` +
                    `data: ${JSON.stringify({ type: 'delta', text: 'MACD tracks momentum convergence/divergence.' })}\n\n` +
                    `data: ${JSON.stringify({ type: 'done' })}\n\n`
                )
              );
              c.close();
            },
          }),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        ),
      buildQuantPayload: () => ({ report: null, telemetry: 'Symbol=BTCUSDT | TF=1h' }),
      getChart: () => chart,
      getBars: () => [] as Bar[],
      getOverlays: () => ({ showVP: false, showSessions: false, showDrawings: true, showEvents: false }),
      runActionBatch: () => null,
    });
    assert.equal(unrelatedTurn.workingMemory.incompleteCompoundTask?.taskId, 'ct_live');
    assert.deepEqual(unrelatedTurn.workingMemory.incompleteCompoundTask?.completedClauses, ['inspect chart']);
  });

  it('13: tracks live drawing inspection without clobbering indicator refs, handles ambiguity/deletion, and keeps order-flow separate', async () => {
    const chartTwo = makeChart({
      indicators: [{ uid: 'u_ema_20', id: 'ema', period: 20, visible: true, color: '#3b82f6', width: 1.5 }] as unknown as ChartConfig['indicators'],
      drawings: [
        { id: 11, tool: 'trend', name: 'Support trend', color: '#22c55e', width: 1.5, points: [] },
        { id: 22, tool: 'hline', name: 'Key resistance', color: '#ef4444', width: 2, points: [] },
      ] as unknown as ChartConfig['drawings'],
    });
    const baseMem: ConversationMemoryRecord = {
      ...createEmptyConversationMemory('conv_draw', chartTwo),
      chartRefs: { lastIndicatorUid: 'u_ema_20', lastIndicatorId: 'ema' },
    };

    // Inspecting a single drawing records drawingId/tool/label/symbol/tf WITHOUT overwriting indicator refs
    const encoder = new TextEncoder();
    const inspRes = await runIterativeAiTurn({
      prompt: 'Inspect the Support trend line.',
      requestedModel: 'auto',
      history: [],
      conversationId: 'conv_draw',
      requestId: 'req_draw_insp',
      aMsgId: 'amsg_draw_insp',
      initialMemory: baseMem,
      autoApply: false,
      maxIterations: 1,
      signal: new AbortController().signal,
      fetchFn: async () =>
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({ type: 'meta', intent: 'analyze', toolMode: 'native_tools' })}\n\n` +
                    `data: ${JSON.stringify({ type: 'inspect_request', id: 'call_d_1', toolName: 'inspect_chart_state', payload: { scope: 'drawings', filterName: 'Support trend' } })}\n\n` +
                    `data: ${JSON.stringify({ type: 'turn_steps', steps: [{ type: 'function_call', id: 'call_d_1', name: 'inspect_chart_state', arguments: { scope: 'drawings' } }] })}\n\n` +
                    `data: ${JSON.stringify({ type: 'done' })}\n\n`
                )
              );
              c.close();
            },
          }),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        ),
      buildQuantPayload: () => ({ report: null, telemetry: 'Symbol=BTCUSDT | TF=1h' }),
      getChart: () => chartTwo,
      getBars: () => [] as Bar[],
      getOverlays: () => ({ showVP: false, showSessions: false, showDrawings: true, showEvents: false }),
      runActionBatch: () => null,
    });

    assert.equal(inspRes.workingMemory.lastInspectedObject?.kind, 'drawing');
    assert.equal(inspRes.workingMemory.lastInspectedObject?.drawingId, 11);
    assert.equal(inspRes.workingMemory.lastInspectedObject?.tool, 'trend');
    assert.equal(inspRes.workingMemory.lastInspectedObject?.symbol, 'BTCUSDT');
    assert.equal(inspRes.workingMemory.lastInspectedObject?.timeframe, '1h');
    assert.equal(inspRes.workingMemory.chartRefs.lastIndicatorUid, 'u_ema_20');
    assert.equal(inspRes.workingMemory.chartRefs.lastDrawingId, 11);
    assert.equal(inspRes.workingMemory.chartRefs.lastDrawingLabel, 'Support trend');

    // "Move that line." & "Change its colour." resolve to live drawing #11
    const moveDec = resolveContextualFollowUp({
      userText: 'Move that line.',
      conversation: makeConv('conv_draw', [], inspRes.workingMemory),
      memory: inspRes.workingMemory,
      chart: chartTwo,
    });
    assert.equal(moveDec.resolvedChartTarget?.kind, 'drawing');
    assert.equal(moveDec.resolvedChartTarget?.uid, '11');
    assert.equal(moveDec.canAutoAuthorizeExecution, false);

    const colorDec = resolveContextualFollowUp({
      userText: 'Change its colour.',
      conversation: makeConv('conv_draw', [], inspRes.workingMemory),
      memory: inspRes.workingMemory,
      chart: chartTwo,
    });
    assert.equal(colorDec.resolvedChartTarget?.kind, 'drawing');
    assert.equal(colorDec.resolvedChartTarget?.uid, '11');

    // "Make the other line thinner." resolves to drawing #22
    const otherDec = resolveContextualFollowUp({
      userText: 'Make the other line thinner.',
      conversation: makeConv('conv_draw', [], inspRes.workingMemory),
      memory: inspRes.workingMemory,
      chart: chartTwo,
    });
    assert.equal(otherDec.resolvedChartTarget?.kind, 'drawing');
    assert.equal(otherDec.resolvedChartTarget?.uid, '22');

    // Deleted drawing MUST be rejected instead of silently picking #22
    const chartDeleted = makeChart({
      drawings: [{ id: 22, tool: 'hline', name: 'Key resistance', color: '#ef4444', width: 2, points: [] }] as unknown as ChartConfig['drawings'],
    });
    const staleDec = resolveContextualFollowUp({
      userText: 'Move that line.',
      conversation: makeConv('conv_draw', [], inspRes.workingMemory),
      memory: inspRes.workingMemory,
      chart: chartDeleted,
    });
    assert.equal(staleDec.shouldRespondLocally, true);
    assert.equal(staleDec.intent, 'ambiguous_intent');
    assert.match(staleDec.clarificationMessage || '', /no longer on the active chart/i);

    // Same-label ambiguity triggers clarification listing IDs instead of guessing
    const chartAmbig = makeChart({
      drawings: [
        { id: 31, tool: 'hline', name: 'Key level', color: '#ef4444', width: 1.5, points: [] },
        { id: 32, tool: 'hline', name: 'Key level', color: '#22c55e', width: 1.5, points: [] },
      ] as unknown as ChartConfig['drawings'],
    });
    const ambigDec = resolveContextualFollowUp({
      userText: 'Move the Key level line.',
      conversation: makeConv('conv_draw', [], createEmptyConversationMemory('conv_draw', chartAmbig)),
      memory: createEmptyConversationMemory('conv_draw', chartAmbig),
      chart: chartAmbig,
    });
    assert.equal(ambigDec.shouldRespondLocally, true);
    assert.match(ambigDec.clarificationMessage || '', /#31/);
    assert.match(ambigDec.clarificationMessage || '', /#32/);

    // recordExecutionInMemory for drawing action must NOT overwrite lastIndicatorUid
    const afterDrawMem = recordExecutionInMemory(baseMem, {
      actionId: 'a_draw_1',
      fingerprint: 'fp_draw_1',
      toolName: 'add_drawing',
      status: 'applied',
      summary: 'Added trendline',
      rawAction: { type: 'add_drawing', tool: 'trend' },
      updatedRefs: { lastDrawingId: 11, lastDrawingTool: 'trend' },
      chartAfter: chartTwo,
    });
    assert.equal(afterDrawMem.chartRefs.lastIndicatorUid, 'u_ema_20');
    assert.equal(afterDrawMem.chartRefs.lastDrawingId, 11);
  });

  it('14: keeps vague proceed safe and resolves single vs multiple clarification candidates without auto-authorizing mutations', () => {
    const chart = makeChart({
      indicators: [{ uid: 'u_rsi', id: 'rsi', period: 14, visible: true, color: '#a855f7', width: 1.5 }] as unknown as ChartConfig['indicators'],
    });
    const emptyMem = createEmptyConversationMemory('conv_safe', chart);
    const vague = resolveContextualFollowUp({
      userText: 'Proceed.',
      conversation: makeConv('conv_safe', [], emptyMem),
      memory: emptyMem,
      chart,
    });
    assert.equal(vague.shouldRespondLocally, true);
    assert.equal(vague.canAutoAuthorizeExecution, false);

    // Single narrowed option confirms safely without auto-authorizing execution
    const singleMem: ConversationMemoryRecord = {
      ...emptyMem,
      pendingClarification: {
        id: 'clar_single',
        conversationId: 'conv_safe',
        originalInstruction: 'Remove RSI',
        question: 'Did you mean RSI (14)?',
        operation: 'remove_indicator',
        candidates: [{ uid: 'u_rsi', id: 'rsi', name: 'Remove RSI (14)' }],
        createdAtMs: Date.now(),
      },
    };
    const singleConfirm = resolveContextualFollowUp({
      userText: "Yes, that's the one.",
      conversation: makeConv('conv_safe', [], singleMem),
      memory: singleMem,
      chart,
    });
    assert.equal(singleConfirm.intent, 'select_option');
    assert.equal(singleConfirm.canAutoAuthorizeExecution, false);
    assert.equal(singleConfirm.requiresExplicitApproval, true);

    // Multiple candidates stay ambiguous
    const multiMem: ConversationMemoryRecord = {
      ...emptyMem,
      pendingClarification: {
        id: 'clar_multi',
        conversationId: 'conv_safe',
        originalInstruction: 'Remove indicator',
        question: 'Which indicator?',
        operation: 'remove_indicator',
        candidates: [
          { uid: 'u_rsi', id: 'rsi', name: 'RSI (14)' },
          { uid: 'u_ema', id: 'ema', name: 'EMA (20)' },
        ],
        createdAtMs: Date.now(),
      },
    };
    const multiConfirm = resolveContextualFollowUp({
      userText: 'Proceed.',
      conversation: makeConv('conv_safe', [], multiMem),
      memory: multiMem,
      chart,
    });
    assert.equal(multiConfirm.shouldRespondLocally, true);
    assert.equal(multiConfirm.intent, 'ambiguous_intent');
    assert.equal(multiConfirm.canAutoAuthorizeExecution, false);
  });
});
