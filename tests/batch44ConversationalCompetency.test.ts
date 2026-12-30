import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Request, Response } from 'express';
import { createAiChatHandler, type GeminiInteractionsClientLike } from '../server/aiChatHandler';
import {
  interpretUserPromptDeterministic,
  isAdvisoryOrEducationalPrompt,
  shouldUseStructuredInterpreter,
} from '../server/aiSemanticInterpreter';
import { ConcurrencyGuard } from '../server/requestProtection';
import { ApprovalLifecycleController } from '../src/engine/ai/approvalLifecycle';
import {
  createEmptyConversationMemory,
  detectStaleChartContext,
} from '../src/engine/ai/conversationMemory';
import {
  deriveDialogueStateFromConversation,
  resolveContextualFollowUp,
} from '../src/engine/ai/dialogueContext';
import {
  decomposeCompoundRequest,
  detectSpecialistConflicts,
  formatEpistemicGroundingSummary,
  normalizeConversationalPrompt,
  planSkillsForRequest,
  synthesizeSpecialistEvidence,
} from '../src/engine/ai/skills/index';
import type {
  AiConversation,
  AiMessage,
  ChartConfig,
  ConversationMemoryRecord,
  QuantAnalysisReport,
} from '../src/types/mevo';

function makeChart(overrides?: Partial<ChartConfig>): ChartConfig {
  return {
    id: 'chart_b44',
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
    timestamp: '14:00',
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
    title: `B44 ${id}`,
    symbol,
    updatedAt: '14:00',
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
  const fakeClient: GeminiInteractionsClientLike = {
    interactions: {
      async create(params) {
        capturedSystemInstruction = params.system_instruction ?? '';
        async function* gen() {
          yield {
            event_type: 'content.delta',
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
    interpretPrompt: async ({ prompt }) =>
      interpretUserPromptDeterministic({ prompt }),
  });
  return { handler, getSystemInstruction: () => capturedSystemInstruction };
}

describe('Batch 4.4 — Conversational Competency Suite (Scenarios A–O)', () => {
  // Scenario A: Simple follow-ups (rationale, clarity, reuse settings)
  it('A: resolves rationale, clarity, and settings-reuse follow-ups without mutating the chart', () => {
    const chart = makeChart();
    const mem = createEmptyConversationMemory('conv_a', chart);
    mem.chartRefs.lastModifiedIndicator = {
      uid: 'ind_ema_21',
      id: 'ema',
      name: 'EMA (21)',
      period: 21,
      updatedAtMs: Date.now(),
    };
    const conv = makeConv(
      'conv_a',
      [
        makeMsg('u1', 'user', 'What would be useful on this choppy 1h BTC chart?'),
        makeMsg(
          'a1',
          'assistant',
          'I can explain why EMA 21 helps track mean reversion here. Would you like me to focus on momentum or trend first?'
        ),
      ],
      mem
    );

    const rationale = resolveContextualFollowUp({
      userText: 'Why did you choose that?',
      conversation: conv,
      memory: mem,
      chart,
    });
    assert.equal(rationale.intent, 'repeat_or_explain');
    assert.equal(rationale.authorizationScope, 'explanation');
    assert.equal(rationale.canAutoAuthorizeExecution, false);
    assert.equal(rationale.shouldRespondLocally, false);
    assert.match(rationale.enrichedPrompt ?? '', /rationale/i);

    const clarity = resolveContextualFollowUp({
      userText: 'Can you make that clearer?',
      conversation: conv,
      memory: mem,
      chart,
    });
    assert.equal(clarity.intent, 'repeat_or_explain');
    assert.equal(clarity.authorizationScope, 'explanation');
    assert.equal(clarity.canAutoAuthorizeExecution, false);
    assert.match(clarity.enrichedPrompt ?? '', /simpler|clearer/i);

    const reuse = resolveContextualFollowUp({
      userText: 'Use the same settings.',
      conversation: conv,
      memory: mem,
      chart,
    });
    assert.equal(reuse.intent, 'revise_instruction');
    assert.equal(reuse.authorizationScope, 'chart_modification');
    assert.equal(reuse.requiresExplicitApproval, true);
    assert.equal(reuse.canAutoAuthorizeExecution, false);
    assert.match(reuse.enrichedPrompt ?? '', /EMA \(21\)/i);
  });

  // Scenario B: Ambiguous references with multiple chart targets
  it('B: asks for clarification instead of guessing when removing an ambiguous reference', () => {
    const chart = makeChart({
      indicators: [
        { uid: 'u_ema_20', id: 'ema', period: 20, visible: true, color: '#0ff', width: 1.5 },
        { uid: 'u_ema_50', id: 'ema', period: 50, visible: true, color: '#f0f', width: 1.5 },
      ] as unknown as ChartConfig['indicators'],
    });
    const conv = makeConv('conv_b', [
      makeMsg('u1', 'user', 'Check my moving averages.'),
      makeMsg(
        'a1',
        'assistant',
        'Both indicators are visible:\n1. EMA (20)\n2. EMA (50)\nWhich one would you like to update?'
      ),
    ]);

    const res = resolveContextualFollowUp({
      userText: 'Remove that one.',
      conversation: conv,
      chart,
    });
    assert.equal(res.intent, 'ambiguous_intent');
    assert.equal(res.shouldRespondLocally, true);
    assert.equal(res.canAutoAuthorizeExecution, false);
    assert.equal(res.authorizationScope, 'none');

    const sem = interpretUserPromptDeterministic({
      prompt: 'Remove the indicator.',
      conversationMemory: {},
    });
    assert.equal(sem.shouldClarify, true);
    assert.equal(sem.requiresChartMutation, false);
  });

  // Scenario C: Multiple proposed alternatives ("Yes, compare both.")
  it('C: resolves "Yes, compare both." against named indicators even when not yet on the chart', () => {
    const chart = makeChart();
    const conv = makeConv('conv_c', [
      makeMsg('u1', 'user', 'Which oscillator fits this range better?'),
      makeMsg(
        'a1',
        'assistant',
        'I found two indicators worth comparing here: RSI and MACD. Would you like me to compare them side by side?'
      ),
    ]);

    const res = resolveContextualFollowUp({
      userText: 'Yes, compare both.',
      conversation: conv,
      chart,
    });
    assert.equal(res.intent, 'select_option');
    assert.equal(res.authorizationScope, 'research_task');
    assert.equal(res.canAutoAuthorizeExecution, false);
    assert.equal(res.shouldRespondLocally, false);
    assert.match(res.enrichedPrompt ?? '', /RSI/i);
    assert.match(res.enrichedPrompt ?? '', /MACD/i);
    assert.match(res.enrichedPrompt ?? '', /read-only/i);

    assert.equal(isAdvisoryOrEducationalPrompt('Yes, compare both.'), true);
    const sem = interpretUserPromptDeterministic({ prompt: 'Yes, compare both.' });
    assert.equal(sem.requiresChartMutation, false);
    assert.equal(
      shouldUseStructuredInterpreter({
        prompt: 'Yes, compare both.',
        hasAttachment: false,
        isContinuationTurn: false,
        deterministic: sem,
      }),
      true
    );
  });

  // Scenario D: Corrections to previous instructions & misunderstanding recovery
  it('D: handles numeric revision, misunderstanding correction, strategy pivot, and keep-everything-else-same', () => {
    const chart = makeChart();
    const conv = makeConv('conv_d', [
      makeMsg('u1', 'user', 'Add an EMA with period 20.'),
      makeMsg('a1', 'assistant', 'I can add EMA (20) to your BTCUSDT 1h chart. Would you like me to proceed?'),
    ]);

    const revise = resolveContextualFollowUp({
      userText: 'Actually, change it to 50.',
      conversation: conv,
      chart,
    });
    assert.equal(revise.intent, 'revise_instruction');
    assert.deepEqual(revise.revisedParameters, { period: 50 });
    assert.equal(revise.requiresExplicitApproval, true);
    assert.equal(revise.canAutoAuthorizeExecution, false);

    const misunderstood = resolveContextualFollowUp({
      userText: "That isn't what I meant.",
      conversation: conv,
      chart,
    });
    assert.equal(misunderstood.intent, 'ambiguous_intent');
    assert.equal(misunderstood.shouldRespondLocally, true);
    assert.equal(misunderstood.nextDialogueState.lastAssistantProposal, undefined);

    const corrected = resolveContextualFollowUp({
      userText: "That isn't what I meant, compare RSI with VWAP instead.",
      conversation: conv,
      chart,
    });
    assert.equal(corrected.intent, 'revise_instruction');
    assert.equal(corrected.canAutoAuthorizeExecution, false);
    assert.match(corrected.enrichedPrompt ?? '', /compare RSI with VWAP instead/i);

    const pivot = resolveContextualFollowUp({
      userText: "Let's take a different approach.",
      conversation: conv,
      chart,
    });
    assert.equal(pivot.intent, 'revise_instruction');
    assert.equal(pivot.authorizationScope, 'research_task');
    assert.match(pivot.enrichedPrompt ?? '', /BTCUSDT/i);

    const keepSame = resolveContextualFollowUp({
      userText: 'Keep everything else the same.',
      conversation: conv,
      chart,
    });
    assert.equal(keepSame.intent, 'revise_instruction');
    assert.ok(keepSame.preservedConstraints.some((c) => /unchanged/i.test(c)));
  });

  // Scenario E: Long conversation with completed stages (avoid restarting)
  it('E: remembers completed stages and resumes at the remaining incomplete stage', () => {
    const chart = makeChart();
    const conv = makeConv('conv_e', [
      makeMsg('u1', 'user', 'Run a full audit of BTCUSDT structure, indicators, and risk.'),
      makeMsg(
        'a1',
        'assistant',
        'I have completed the market structure review. The next step is to inspect indicator momentum and volatility.'
      ),
      makeMsg('u2', 'user', 'Keep the tone concise.'),
      makeMsg('a2', 'assistant', 'Understood, keeping it concise.'),
    ]);

    const res = resolveContextualFollowUp({
      userText: 'Keep going.',
      conversation: conv,
      chart,
    });
    assert.equal(res.intent, 'continue_task');
    assert.equal(res.canAutoAuthorizeExecution, false);
    assert.match(res.enrichedPrompt ?? '', /DO NOT repeat/i);
    assert.match(res.enrichedPrompt ?? '', /market structure review/i);
    assert.match(res.enrichedPrompt ?? '', /indicator momentum and volatility/i);
  });

  // Scenario F: Compound explanation & drawing/action requests + no-mutation constraint
  it('F: decomposes compound requests into ordered subtasks and enforces explicit no-mutation constraints', () => {
    const compound = decomposeCompoundRequest(
      'Explain the swing structure, mark the key resistance level, and ask me before applying any changes.'
    );
    assert.ok(compound.length >= 2);
    assert.ok(compound.some((s) => s.kind === 'explain'));
    assert.ok(compound.some((s) => s.kind === 'approval_gate' || s.requiresApproval));

    const normReadOnly = normalizeConversationalPrompt(
      'Analyze BTCUSDT momentum and explain what you would adjust without changing my chart.'
    );
    assert.equal(normReadOnly.hasExplicitNoMutationConstraint, true);
    assert.equal(normReadOnly.isCompoundExplainAndAction, false);
    assert.equal(isAdvisoryOrEducationalPrompt(normReadOnly.originalPrompt), true);

    const explainFirst = resolveContextualFollowUp({
      userText: 'Explain that before doing anything.',
      conversation: makeConv('conv_f', [
        makeMsg('u1', 'user', 'Add Bollinger Bands.'),
        makeMsg('a1', 'assistant', 'I can add Bollinger Bands (20, 2) to the chart. Proceed?'),
      ]),
      chart: makeChart(),
    });
    assert.equal(explainFirst.authorizationScope, 'explanation');
    assert.equal(explainFirst.requiresExplicitApproval, true);
    assert.equal(explainFirst.canAutoAuthorizeExecution, false);
    assert.match(explainFirst.enrichedPrompt ?? '', /Do NOT add, remove, modify, or draw/i);
  });

  // Scenario G: Voice-transcribed requests (stutters, spoken numbers, correction kind)
  it('G: normalizes voice stutters, spoken multi-word numbers, and distinguishes transcript vs instruction corrections', () => {
    const voiceNorm = normalizeConversationalPrompt(
      'uh add add e m a twenty five on btc u s d t',
      { isVoiceTranscript: true }
    );
    assert.equal(voiceNorm.isVoiceTranscript, true);
    assert.ok(voiceNorm.strippedFillers.length > 0);
    assert.match(voiceNorm.normalizedPrompt, /\bema\b/i);
    assert.match(voiceNorm.normalizedPrompt, /\b25\b/);
    assert.doesNotMatch(voiceNorm.normalizedPrompt, /\badd\s+add\b/i);

    const transcriptFix = normalizeConversationalPrompt(
      'add RSI wait no sorry I meant MACD on this chart',
      { isVoiceTranscript: true }
    );
    assert.equal(transcriptFix.selfCorrection.detected, true);
    assert.ok(
      transcriptFix.selfCorrection.kind === 'transcript_correction' ||
        transcriptFix.selfCorrection.kind === 'instruction_revision'
    );
    assert.match(transcriptFix.selfCorrection.retainedClause, /MACD/i);
  });

  // Scenario H: Conversation interruption & resumption
  it('H: resumes an interrupted workflow task cleanly after a brief side question', () => {
    const chart = makeChart();
    const conv = makeConv('conv_h', [
      makeMsg('u1', 'user', 'Review volume and structure on BTCUSDT 1h.'),
      makeMsg(
        'a1',
        'assistant',
        'I have completed the swing structure pass. The next step is to audit volume profile alignment.'
      ),
      makeMsg('u2', 'user', 'Quick side question: what is ATR?'),
      makeMsg('a2', 'assistant', 'ATR measures average true range volatility over N bars.'),
    ]);

    const res = resolveContextualFollowUp({
      userText: 'Go back to what we were doing.',
      conversation: conv,
      chart,
    });
    assert.equal(res.intent, 'continue_task');
    assert.match(res.enrichedPrompt ?? '', /audit volume profile alignment/i);
    assert.match(res.enrichedPrompt ?? '', /DO NOT repeat/i);
  });

  // Scenario I: Stale chart references (symbol/timeframe switch, deleted object)
  it('I: detects stale symbol/timeframe/object references and refuses silent reuse', () => {
    const mem = createEmptyConversationMemory('conv_i', { symbol: 'BTCUSDT', tf: '1h' });
    mem.chartRefs.lastIndicatorUid = 'ema_old_uid';
    mem.chartRefs.lastDrawingId = 42;

    const switchedChart = makeChart({ symbol: 'ETHUSDT', tf: '15m', indicators: [], drawings: [] });
    const report = detectStaleChartContext(mem, switchedChart);
    assert.equal(report.isStale, true);
    assert.equal(report.symbolChanged, true);
    assert.equal(report.timeframeChanged, true);
    assert.deepEqual(report.removedIndicatorUids, ['ema_old_uid']);
    assert.deepEqual(report.removedDrawingIds, [42]);

    const conv = makeConv(
      'conv_i',
      [
        makeMsg('u1', 'user', 'Inspect BTCUSDT 1h.'),
        makeMsg('a1', 'assistant', 'I can mark the BTCUSDT 1h resistance level. Would you like me to proceed?'),
      ],
      mem,
      'BTCUSDT'
    );
    const res = resolveContextualFollowUp({
      userText: 'Proceed.',
      conversation: conv,
      memory: mem,
      chart: switchedChart,
    });
    assert.equal(res.intent, 'ambiguous_intent');
    assert.equal(res.shouldRespondLocally, true);
    assert.match(res.clarificationMessage ?? '', /ETHUSDT/i);
    assert.match(res.clarificationMessage ?? '', /15m/i);
  });

  // Scenario J: Missing chart data & unavailable order flow
  it('J: marks unavailable order flow explicitly and formats 5-tier epistemic grounding', () => {
    const plan = planSkillsForRequest({
      prompt: 'Analyze BTCUSDT delta and order flowCVD plus market structure.',
      hasChartState: true,
      volumeProvenance: 'unavailable_on_feed',
      sampleBars: 120,
    });
    const synthesis = synthesizeSpecialistEvidence({
      plan,
      chartSummary: {
        symbol: 'BTCUSDT',
        timeframe: '1h',
        provider: 'DemoFeed',
        barCount: 120,
        orderFlowAvailable: false,
        liveDepthAvailable: false,
      },
      quantReport: {
        dataQuality: {
          volumeProvenance: 'unavailable',
          orderFlowAvailable: false,
          liveDepthAvailable: false,
        } as unknown as QuantAnalysisReport['dataQuality'],
      },
    });
    assert.equal(synthesis.evidenceSupportLevel, 'Unsupported or unavailable');
    assert.ok(synthesis.unavailableInformation.length > 0);
    const grounding = formatEpistemicGroundingSummary(synthesis);
    assert.match(grounding, /1\. Available Chart State/i);
    assert.match(grounding, /5\. Unavailable Data/i);
  });

  // Scenario K: Conflicting specialist evidence detection & server prompt injection
  it('K: detects conflicting specialist signals and injects SpecialistConflicts, CompoundRequestPlan, and StaleContextWarning into Gemini system prompt', async () => {
    const plan = planSkillsForRequest({
      prompt: 'Explain the trend, check volume order flow, and mark resistance.',
      hasChartState: true,
      sampleBars: 180,
    });
    const quantReport: Partial<QuantAnalysisReport> = {
      symbol: 'ETHUSDT',
      timeframe: '15m',
      sampleBars: 180,
      specialists: [
        {
          specialistId: 'chart_intelligence_engine',
          agent: 'Chart Intelligence',
          status: 'VERIFIED',
          findings: ['Confirmed uptrend with higher highs above EMA 20.'],
          metrics: { slope: 0.42 },
        },
        {
          specialistId: 'market_structure_engine',
          agent: 'Market Structure',
          status: 'VERIFIED',
          findings: ['Bullish BOS breakout above prior swing high.'],
          metrics: {},
        },
        {
          specialistId: 'order_flow_engine',
          agent: 'Order Flow & Volume',
          status: 'CAUTION',
          findings: ['Cooling momentum with bearish divergence and weak volume.'],
          metrics: {},
        },
      ],
      stats: {
        sampleSize: 180,
        twoSidedPValue: 0.34,
        mlClustering: { patterns: [{ name: 'double_top' }] },
      } as unknown as QuantAnalysisReport['stats'],
      backtest: {
        inSample: { sharpeApprox: 1.8 },
        outOfSample: { sharpeApprox: 0.25, trades: 22 },
      } as unknown as QuantAnalysisReport['backtest'],
    };

    const synthesis = synthesizeSpecialistEvidence({
      plan,
      quantReport,
      chartSummary: { symbol: 'ETHUSDT', timeframe: '15m', barCount: 180, orderFlowAvailable: true },
    });
    const conflicts = synthesis.specialistConflicts ?? detectSpecialistConflicts(synthesis.specialistPackets, quantReport);
    const topics = new Set(conflicts.map((c) => c.topic));
    assert.ok(topics.has('trend_vs_momentum'));
    assert.ok(topics.has('breakout_vs_volume_confirmation'));
    assert.ok(topics.has('pattern_vs_statistical_significance'));
    assert.ok(topics.has('in_sample_vs_out_of_sample'));

    const { handler, getSystemInstruction } = makeCapturingHandler('Acknowledged conflicts.');
    const { res, chunks } = makeSseMockRes();
    const req = {
      body: {
        prompt: 'Explain the trend, check volume order flow, and mark resistance.',
        requestedModel: 'gemini-flash-latest',
        history: [],
        chartContext: 'Symbol=ETHUSDT | TF=15m | Bars=180',
        conversationMemory: {
          conversationId: 'conv_k',
          activeSymbol: 'BTCUSDT',
          activeTimeframe: '1h',
        },
        quantReport,
      },
    } as unknown as Request;

    await handler(req, res);
    assert.ok(chunks.length > 0);
    const sys = getSystemInstruction();
    assert.match(sys, /CompoundRequestPlan/i);
    assert.match(sys, /SpecialistConflicts/i);
    assert.match(sys, /StaleContextWarning/i);
    assert.match(sys, /BTCUSDT -> ETHUSDT/i);
  });

  // Scenario L: Cross-conversation isolation prevents context leakage
  it('L: isolates conversation memory strictly by conversationId', () => {
    const otherMem = createEmptyConversationMemory('conv_other', { symbol: 'SOLUSDT', tf: '4h' });
    const conv = makeConv('conv_current', [makeMsg('u1', 'user', 'Check BTCUSDT.')]);
    const res = resolveContextualFollowUp({
      userText: 'Proceed.',
      conversation: conv,
      memory: otherMem,
      chart: makeChart(),
    });
    assert.equal(res.intent, 'ambiguous_intent');
    assert.equal(res.shouldRespondLocally, true);
    assert.equal(res.canAutoAuthorizeExecution, false);
    assert.match(res.clarificationMessage ?? '', /different conversation/i);
  });

  // Scenario M: User cancellation
  it('M: cancels active proposals cleanly without mutating chart state', () => {
    const conv = makeConv('conv_m', [
      makeMsg('u1', 'user', 'Add EMA 20.'),
      makeMsg('a1', 'assistant', 'I can add EMA (20) to the chart. Would you like me to proceed?'),
    ]);
    const res = resolveContextualFollowUp({
      userText: 'Cancel that.',
      conversation: conv,
      chart: makeChart(),
    });
    assert.equal(res.intent, 'cancel_task');
    assert.equal(res.shouldRespondLocally, true);
    assert.equal(res.authorizationScope, 'none');
    assert.equal(res.canAutoAuthorizeExecution, false);
    assert.equal(res.nextDialogueState.taskStatus, 'cancelled');
    assert.equal(res.nextDialogueState.lastAssistantProposal, undefined);
  });

  // Scenario N: Pending chart action requires explicit approval button (no verbal bypass)
  it('N: refuses to auto-authorize a pending chart mutation from verbal "Yes" or "Proceed"', () => {
    const conv = makeConv('conv_n', [
      makeMsg('u1', 'user', 'Remove all drawings.'),
      makeMsg('a1', 'assistant', 'Please confirm the pending action below.', {
        actionResults: [
          {
            id: 'act_clear_1',
            type: 'clear_drawings',
            label: 'Clear all drawings',
            status: 'awaiting_approval',
            destructive: true,
          } as unknown as NonNullable<AiMessage['actionResults']>[number],
        ],
      }),
    ]);

    const state = deriveDialogueStateFromConversation(conv, null, makeChart());
    assert.equal(state.pendingActionReferences.length, 1);

    const res = resolveContextualFollowUp({
      userText: 'Yes, go ahead.',
      conversation: conv,
      chart: makeChart(),
    });
    assert.equal(res.canAutoAuthorizeExecution, false);
    assert.equal(res.requiresExplicitApproval, true);
    assert.equal(res.shouldRespondLocally, true);
    assert.match(res.clarificationMessage ?? '', /Confirm button/i);
  });

  // Scenario O: Confirmation followed by independent lifecycle guard preventing duplicate execution
  it('O: blocks duplicate execution and stale verification completion via ApprovalLifecycleController', () => {
    const rawAction = { type: 'add_indicator', indicatorId: 'ema', period: 20 };
    const conv = makeConv('conv_o', [
      makeMsg('u1', 'user', 'Add EMA 20.'),
      makeMsg('msg_1', 'assistant', 'Ready for confirmation.', {
        actionResults: [
          {
            id: 'act_1',
            type: 'add_indicator',
            label: 'Add EMA 20',
            status: 'awaiting_approval',
            rawAction,
          } as unknown as NonNullable<AiMessage['actionResults']>[number],
        ],
      }),
    ]);
    const snapshot = { activeConversationId: 'conv_o', conversations: [conv] };

    const ctrl = new ApprovalLifecycleController();
    const first = ctrl.begin({
      conversationId: 'conv_o',
      messageId: 'msg_1',
      actionId: 'act_1',
      snapshot,
      expectedRawAction: rawAction,
    });
    assert.equal(first.ok, true);
    if (!first.ok) return;

    // Duplicate concurrent confirmation attempt must be rejected
    const duplicate = ctrl.begin({
      conversationId: 'conv_o',
      messageId: 'msg_1',
      actionId: 'act_1',
      snapshot,
      expectedRawAction: rawAction,
    });
    assert.equal(duplicate.ok, false);
    if (!duplicate.ok) assert.equal(duplicate.reason, 'already_confirming');

    // Revalidate passes while active, fails closed after cancellation
    assert.equal(ctrl.revalidate(first.token, snapshot).ok, true);
    assert.equal(ctrl.cancel('conv_o', 'msg_1', 'act_1'), true);
    const afterCancel = ctrl.revalidate(first.token, snapshot);
    assert.equal(afterCancel.ok, false);
    if (!afterCancel.ok) assert.equal(afterCancel.reason, 'stale_generation');
  });
});
