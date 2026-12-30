import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import express from 'express';
import { createAiChatHandler, type InteractionsStreamEventLike } from '../server/aiChatHandler';
import { type ConnectedAiModel, SUPPORTED_GEMINI_MODELS } from '../server/aiModels';
import { interpretUserPromptDeterministic } from '../server/aiSemanticInterpreter';
import { classifyUserIntent } from '../server/aiTools';
import { ConcurrencyGuard } from '../server/requestProtection';
import {
  type ActionExecutionAdapters,
  type ActionExecutionItem,
  executeValidatedActionBatch,
  type OverlayStateSnapshot,
} from '../src/engine/ai/actionExecutor';
import { createEmptyConversationMemory } from '../src/engine/ai/conversationMemory';
import { resolveContextualFollowUp } from '../src/engine/ai/dialogueContext';
import { runIterativeAiTurn } from '../src/engine/ai/iterativeOrchestrator';
import {
  buildCapabilityReadinessSnapshot,
  buildRuntimeCapabilityReadinessSnapshot,
  describeAuditorChallenge,
  EXECUTED_SUCCESS_STATES,
  EXECUTION_ATTEMPT_STATES,
  formatExecutionStateLabel,
  formatValidationStatusLabel,
  isExecutedSkillState,
  isExecutionAttemptSkillState,
  planSkillsForRequest,
  summarizeReadinessEntries,
  synthesizeSpecialistEvidence,
} from '../src/engine/ai/skills/index';
import { runQuantAnalysis } from '../src/engine/quant/agents';
import type {
  AiCapabilityReadinessSnapshot,
  AiConversation,
  AiMessage,
  Bar,
  ChartConfig,
} from '../src/types/mevo';

function makeSampleBars(count = 140): Bar[] {
  const bars: Bar[] = [];
  const start = Date.UTC(2026, 0, 1, 0, 0, 0);
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 6) * 420 + Math.cos(i / 11) * 240;
    const base = 91_500 + i * 15 + wave;
    const o = base - 20;
    const c = base + 20;
    bars.push({
      t: start + i * 3_600_000,
      o,
      h: Math.max(o, c) + 90,
      l: Math.min(o, c) - 90,
      c,
      v: 140 + (i % 9) * 15,
      buyVol: 78,
      sellVol: 62,
      delta: 16,
    });
  }
  return bars;
}

function makeSampleChart(overrides?: Partial<ChartConfig>): ChartConfig {
  return {
    id: 'chart_b431',
    symbol: 'BTCUSDT',
    tf: '1h',
    type: 'candle',
    marketType: 'spot',
    viewCount: 120,
    indicators: [{ uid: 'u_ema', id: 'ema', period: 20, color: '#2EC4B6', width: 1.5, visible: true }],
    drawings: [],
    logScale: false,
    autoScale: true,
    showFootprint: false,
    ...(overrides ?? {}),
  } as unknown as ChartConfig;
}

function createNoopAdapters(
  counters?: { addedIndicators?: string[]; addedDrawings?: number },
  chartRef?: ChartConfig
): ActionExecutionAdapters {
  return {
    addIndicator: (id, opts) => {
      counters?.addedIndicators?.push(id);
      if (chartRef) {
        chartRef.indicators = [
          ...chartRef.indicators,
          {
            uid: opts?.uid || `u_${id}_${chartRef.indicators.length}`,
            id,
            period: opts?.period ?? 14,
            color: opts?.color || '#2EC4B6',
            width: opts?.width ?? 1.5,
            visible: true,
          },
        ];
      }
    },
    updateIndicator: () => undefined,
    toggleIndicator: () => undefined,
    removeIndicator: () => undefined,
    setOverlay: () => undefined,
    addDrawing: () => {
      if (counters) counters.addedDrawings = (counters.addedDrawings ?? 0) + 1;
    },
    removeDrawing: () => true,
    deleteLastDrawing: () => undefined,
    clearDrawings: () => undefined,
    changeSymbol: () => undefined,
    changeTimeframe: () => undefined,
    changeChartType: () => undefined,
  };
}

function makeQuantStub() {
  return {
    report: {
      symbol: 'BTCUSDT',
      timeframe: '1h',
      marketType: 'spot',
      sampleBars: 100,
    },
    telemetry: 'Symbol: BTCUSDT | TF: 1h | ActiveIndicators: ema[uid=u_ema,p=20]',
  };
}

async function withAiServer(
  mockInteractionsCreate: (params: Record<string, unknown>) => Promise<unknown>,
  fn: (bridgedFetch: typeof fetch) => Promise<void>
): Promise<void> {
  const models: ConnectedAiModel[] = SUPPORTED_GEMINI_MODELS.map((m) => ({ ...m, connected: true }));
  const handler = createAiChatHandler({
    createGeminiClient: () =>
      ({
        interactions: {
          create: mockInteractionsCreate,
        },
      }) as never,
    discoverConnectedModels: async () => ({ models, error: null }),
    concurrencyGuard: new ConcurrencyGuard(8, 4),
    formatErrorMessage: (e) => ({ status: 500, message: e instanceof Error ? e.message : String(e) }),
  });

  const app = express();
  app.use(express.json({ limit: '4mb' }));
  app.post('/api/ai/chat', handler);
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  const bridgedFetch: typeof fetch = (input, init) =>
    fetch(typeof input === 'string' && input.startsWith('/') ? `${baseUrl}${input}` : String(input), init);

  try {
    await fn(bridgedFetch);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

describe('MEVO Batch 4.3.1 — Low-Confidence Routing Enforcement & Contextual Resolution', () => {
  it('enforces clarification mode for low-confidence "Check this." end-to-end and suppresses speculative chart mutations', async () => {
    const mutationCounts = { addedIndicators: [] as string[], addedDrawings: 0 };
    const chart = makeSampleChart();
    const bars = makeSampleBars(100);
    const overlays: OverlayStateSnapshot = { showVP: false, showSessions: false, showDrawings: true, showEvents: false };

    let streamedTextCalls = 0;
    await withAiServer(
      async (params) => {
        if (params.stream === false) {
          return {
            output_text: JSON.stringify({
              primaryIntent: 'chart_action',
              targetObjects: [],
              ambiguousReferences: ['this'],
              requiresToolCall: true,
              requiresChartMutation: true,
              shouldClarify: false,
              confidence: 0.45,
              reasoningSummary: 'User said check this.',
            }),
          } as never;
        }
        streamedTextCalls += 1;
        async function* gen(): AsyncIterable<InteractionsStreamEventLike> {
          // Simulate model attempting a speculative function_call anyway via real step.start + step.end
          yield {
            event_type: 'step.start',
            index: 0,
            step: {
              type: 'function_call',
              id: 'call_spec_add',
              name: 'add_indicator',
              arguments: { id: 'rsi', period: 14 },
            },
          } as never;
          yield {
            event_type: 'step.end',
            index: 0,
          } as never;
          yield {
            event_type: 'step.delta',
            delta: { type: 'text', text: '' },
          };
          yield { event_type: 'interaction.completed' };
        }
        return gen();
      },
      async (bridgedFetch) => {
        const res = await runIterativeAiTurn({
          prompt: 'Check this.',
          requestedModel: 'gemini-4-hydrogen',
          history: [],
          conversationId: 'conv_b431_vague',
          requestId: 'req_b431_vague',
          aMsgId: 'amsg_b431_vague',
          initialMemory: createEmptyConversationMemory('conv_b431_vague', { symbol: 'BTCUSDT', tf: '1h' }),
          autoApply: true,
          signal: new AbortController().signal,
          fetchFn: bridgedFetch,
          buildQuantPayload: makeQuantStub,
          getChart: () => chart,
          getBars: () => bars,
          getOverlays: () => overlays,
          runActionBatch: (items: ActionExecutionItem[]) =>
            executeValidatedActionBatch(
              items,
              { getChart: () => chart, getBars: () => bars, getOverlays: () => overlays, recentRefs: {}, autoApply: true },
              createNoopAdapters(mutationCounts)
            ),
        });

        assert.ok(streamedTextCalls >= 1);
        assert.equal(res.skillPlan?.needsRoutingClarification, true);
        assert.equal(res.skillPlan?.routingConfidence, 'low');
        assert.equal(res.skillPlan?.planStatus, 'clarification_required');
        assert.equal(
          mutationCounts.addedIndicators.length,
          0,
          'Must suppress speculative indicator mutation when routing confidence is low'
        );
        assert.equal(
          mutationCounts.addedDrawings,
          0,
          'Must suppress speculative drawing mutation when routing confidence is low'
        );
        assert.ok(
          res.capabilityReadiness?.needsRoutingClarification,
          'Capability readiness must record needsRoutingClarification'
        );
        const primaryReadiness = res.capabilityReadiness?.entries.find(
          (e) => e.skillId === res.capabilityReadiness?.primarySkillId
        );
        assert.equal(primaryReadiness?.executionState, 'awaiting_input');
        assert.equal(primaryReadiness?.evidenceSupportLevel, 'Not assessed');
        assert.ok(
          res.accumulatedText.includes('active indicators') || res.pendingClarification?.question,
          'Low-confidence turn must respond with a helpful clarifying question instead of executing tools'
        );
      }
    );

    // Also verify router + planStatus contract directly
    const directPlan = planSkillsForRequest({
      prompt: 'Check this.',
      activeIndicatorIds: ['ema', 'rsi'],
      activeDrawingTools: ['trendline'],
    });
    assert.equal(directPlan.needsRoutingClarification, true);
    assert.equal(directPlan.planStatus, 'clarification_required');
    assert.equal(directPlan.deferredClarificationOperations?.length ?? 0, 0);
  });

  it('resolves contextual follow-ups, suppresses repeated clarification loops, and lets strong new explicit requests override weak prior context', () => {
    // Follow-up WITH context resolves instead of clarifying
    const followed = planSkillsForRequest({
      prompt: 'Check this.',
      conversationContextTerms: ['strategy backtest walk-forward sharpe'],
      activeTask: 'evaluate breakout strategy effectiveness',
    });
    assert.equal(followed.primarySkill.skillId, 'strategy_research');
    assert.equal(followed.needsRoutingClarification, false);

    // "Use that." with single active proposal resolves cleanly via resolveContextualFollowUp
    const memoryWithTask = createEmptyConversationMemory('conv_follow', { symbol: 'BTCUSDT', tf: '1h' });
    memoryWithTask.dialogueState = {
      conversationId: 'conv_follow',
      activeTask: 'compare EMA 20 vs SMA 50 strategy',
      taskStatus: 'awaiting_decision',
      lastAssistantProposal: 'Run historical evaluation on EMA 20 trend filter',
      pendingOptions: [],
      pendingActionReferences: [],
      conversationConstraints: [],
      presentedChartItems: [],
      updatedAtMs: Date.now(),
    };
    const conversationWithTask: AiConversation = {
      id: 'conv_follow',
      title: 'Strategy check',
      symbol: 'BTCUSDT',
      updatedAt: '2026-12-29T00:00:00.000Z',
      messages: [
        {
          id: 'm1',
          role: 'user',
          text: 'Check EMA 20 strategy reliability',
          timestamp: '2026-12-29T00:00:00.000Z',
          status: 'complete',
        },
        {
          id: 'm2',
          role: 'assistant',
          text: 'I recommend running a historical evaluation on the EMA 20 trend filter.',
          timestamp: '2026-12-29T00:00:01.000Z',
          status: 'complete',
        },
      ],
    };
    const followDecision = resolveContextualFollowUp({
      userText: 'Use that.',
      conversation: conversationWithTask,
      memory: memoryWithTask,
      chart: makeSampleChart(),
    });
    assert.ok(
      followDecision.intent === 'confirm_proposal' || followDecision.intent === 'continue_task',
      `Expected confirm_proposal or continue_task, got ${followDecision.intent}`
    );
    assert.equal(followDecision.shouldRespondLocally, false);
    assert.ok(followDecision.enrichedPrompt?.includes('EMA 20'));

    // Without context, "Use that." asks clarification rather than guessing
    const emptyConv: AiConversation = {
      id: 'conv_empty',
      title: 'Empty',
      symbol: 'BTCUSDT',
      updatedAt: '2026-12-29T00:00:00.000Z',
      messages: [],
    };
    const noContextDecision = resolveContextualFollowUp({
      userText: 'Use that.',
      conversation: emptyConv,
      memory: createEmptyConversationMemory('conv_empty', { symbol: 'BTCUSDT', tf: '1h' }),
      chart: makeSampleChart(),
    });
    assert.equal(noContextDecision.intent, 'ambiguous_intent');
    assert.equal(noContextDecision.confidence, 'low');
    assert.equal(noContextDecision.shouldRespondLocally, true);

    // Strong explicit new request overrides weak prior context cleanly
    const strongOverride = planSkillsForRequest({
      prompt: 'Draw a trendline across recent swing lows on this chart.',
      conversationContextTerms: ['volume profile cvd order flow'],
      activeTask: 'inspect cvd divergence',
    });
    assert.equal(strongOverride.primarySkill.skillId, 'chart_visualization_rendering');
    assert.equal(strongOverride.needsRoutingClarification, false);
  });

  it('routes natural paraphrased effectiveness and compound explain+draw requests accurately without over-blocking', () => {
    const setupPrompt = 'I want to know whether this setup actually works.';
    assert.equal(classifyUserIntent(setupPrompt), 'analyze');
    const setupPlan = planSkillsForRequest({ prompt: setupPrompt, activeMarketType: 'spot' });
    assert.equal(setupPlan.primarySkill.skillId, 'strategy_research');
    assert.ok(setupPlan.supportingSkills.some((s) => s.skillId === 'quantitative_mathematics'));
    assert.equal(setupPlan.needsRoutingClarification, false);
    const setupSem = interpretUserPromptDeterministic({
      prompt: setupPrompt,
    });
    assert.equal(setupSem.shouldClarify, false);

    const compoundPrompts = [
      'Can you explain this and draw it?',
      'Explain what is happening here, then mark it on my chart.',
    ];
    for (const p of compoundPrompts) {
      assert.equal(classifyUserIntent(p), 'draw_object', `Compound prompt "${p}" must classify as draw_object`);
      const sem = interpretUserPromptDeterministic({
        prompt: p,
      });
      assert.equal(sem.requiresChartMutation, true);
      assert.equal(sem.shouldClarify, false);
      const plan = planSkillsForRequest({ prompt: p });
      const activeIds = [plan.primarySkill.skillId, ...plan.supportingSkills.map((s) => s.skillId)];
      assert.ok(
        activeIds.includes('chart_intelligence') && activeIds.includes('chart_visualization_rendering'),
        `Compound prompt "${p}" must coordinate chart_intelligence + chart_visualization_rendering (got ${activeIds.join(', ')})`
      );
      assert.equal(plan.needsRoutingClarification, false);
    }
  });
});

describe('MEVO Batch 4.3.1 — Per-Skill Evidence, Inactive Assessment & Execution Summary Counts', () => {
  it('Problem A & B: inactive skills are "Not assessed" and activated skills compute divergent per-skill evidenceSupportLevel', () => {
    const bars = makeSampleBars(140);
    const chart = makeSampleChart();
    const report = runQuantAnalysis({
      chart,
      bars,
      meta: {
        provider: 'Binance',
        exchange: 'Binance Spot',
        marketType: 'spot',
        hasL2: false,
        status: 'LIVE',
        resolution: '1h',
      } as never,
    });
    // Force missing order flow provenance so volume_order_flow becomes unavailable
    report.dataQuality.orderFlowAvailable = false;

    const plan = planSkillsForRequest({
      prompt: 'Compare higher timeframe structure with CVD order flow on this chart.',
    });
    const synthesis = synthesizeSpecialistEvidence({
      plan,
      quantReport: report,
      chartSummary: { symbol: 'BTCUSDT', timeframe: '1h', barCount: 140, provider: 'Binance', orderFlowAvailable: false },
    });
    const snapshot = buildCapabilityReadinessSnapshot(plan, synthesis, {
      requestId: 'req_per_skill',
    });

    assert.equal(snapshot.requestId, 'req_per_skill');
    assert.ok(snapshot.requestEvidenceSupportLevel, 'Snapshot retains request-level evidence rating separately');
    assert.equal(/\d+\s*%/.test(snapshot.summaryNote), false, 'Never emit fake percentages');

    const inactive = snapshot.entries.filter((e) => !e.activated);
    assert.ok(inactive.length >= 1);
    for (const entry of inactive) {
      assert.equal(entry.evidenceSupportLevel, 'Not assessed', `Inactive skill ${entry.skillId} must be Not assessed`);
    }

    const ci = snapshot.entries.find((e) => e.skillId === 'chart_intelligence');
    const mtf = snapshot.entries.find((e) => e.skillId === 'multi_timeframe_sessions');
    const flow = snapshot.entries.find((e) => e.skillId === 'volume_order_flow');
    const quant = snapshot.entries.find((e) => e.skillId === 'quantitative_mathematics');

    assert.equal(ci?.executionState, 'validated_deterministic');
    assert.equal(ci?.evidenceSupportLevel, 'Strongly supported');
    if (mtf?.activated) {
      assert.equal(mtf.isSharedEvidence, true);
      assert.equal(mtf.evidenceSupportLevel, 'Partially supported');
    }
    if (flow?.activated) {
      assert.equal(flow.executionState, 'unavailable');
      assert.equal(flow.evidenceSupportLevel, 'Unsupported or unavailable');
    }
    if (quant && !quant.activated) {
      assert.equal(quant.evidenceSupportLevel, 'Not assessed');
    }
  });

  it('Problem C: excludes challenged/failed/unavailable/insufficient_data from EXECUTED_SUCCESS_STATES and guards unbacked completed claims', () => {
    assert.equal(isExecutedSkillState('completed'), true);
    assert.equal(isExecutedSkillState('partially_completed'), true);
    assert.equal(isExecutedSkillState('partial'), true);
    assert.equal(isExecutedSkillState('validated_deterministic'), true);

    for (const excluded of [
      'challenged',
      'failed',
      'unavailable',
      'insufficient_data',
      'awaiting_input',
      'configured_not_executed',
      'executing',
    ] as const) {
      assert.equal(isExecutedSkillState(excluded), false, `${excluded} must NOT count in EXECUTED_SUCCESS_STATES`);
    }
    assert.equal(EXECUTED_SUCCESS_STATES.has('challenged'), false);
    assert.equal(EXECUTION_ATTEMPT_STATES.has('challenged'), true);
    assert.equal(isExecutionAttemptSkillState('failed'), true);
    assert.equal(isExecutionAttemptSkillState('configured_not_executed'), false);

    const counts = summarizeReadinessEntries([
      { activated: true, executionState: 'completed' },
      { activated: true, executionState: 'validated_deterministic' },
      { activated: true, executionState: 'partially_completed' },
      { activated: true, executionState: 'challenged' },
      { activated: true, executionState: 'failed' },
      { activated: true, executionState: 'unavailable' },
      { activated: true, executionState: 'insufficient_data' },
      { activated: true, executionState: 'awaiting_input' },
      { activated: true, executionState: 'configured_not_executed' },
      { activated: false, executionState: 'configured_not_executed' },
    ]);

    assert.equal(counts.configuredCount, 10);
    assert.equal(counts.activatedCount, 9);
    assert.equal(counts.executedCount, 3);
    assert.equal(counts.executionAttemptCount, 7);
    assert.equal(counts.challengedCount, 1);
    assert.equal(counts.failedCount, 1);
    assert.equal(counts.unavailableCount, 1);
    assert.equal(counts.insufficientDataCount, 1);
    assert.equal(counts.awaitingInputCount, 1);
    assert.equal(counts.notExecutedCount, 1);
    assert.equal(counts.inactiveCount, 1);

    // Guard against unbacked "completed" state in buildRuntimeCapabilityReadinessSnapshot
    const unbackedPlan = planSkillsForRequest({ prompt: 'Add EMA 20 on chart', isActionFastPath: true });
    const unbackedBase = buildCapabilityReadinessSnapshot(unbackedPlan, null);
    const corrupted: AiCapabilityReadinessSnapshot = {
      ...unbackedBase,
      entries: unbackedBase.entries.map((e) =>
        e.skillId === unbackedBase.primarySkillId ? { ...e, executionState: 'completed', validationStatus: 'verified' } : e
      ),
    };
    const guarded = buildRuntimeCapabilityReadinessSnapshot({
      previousSnapshot: corrupted,
      toolObservations: [],
    });
    const repaired = guarded?.entries.find((e) => e.skillId === corrupted.primarySkillId);
    assert.equal(repaired?.executionState, 'configured_not_executed');
    assert.equal(repaired?.evidenceSupportLevel, 'Not assessed');
  });
});

describe('MEVO Batch 4.3.1 — Live Orchestrator Readiness Lifecycle, Message Isolation & Human-Readable Labels', () => {
  it('updates capabilityReadiness live across action approval, execution, failure, and fallback blocks, isolated per turn', async () => {
    const chart = makeSampleChart();
    const bars = makeSampleBars(100);
    const overlays: OverlayStateSnapshot = { showVP: false, showSessions: false, showDrawings: true, showEvents: false };
    const progressSnapshots: AiCapabilityReadinessSnapshot[] = [];

    let turn = 0;
    await withAiServer(
      async (params) => {
        if (params.stream === false) {
          return {
            output_text: JSON.stringify({
              primaryIntent: 'chart_action',
              targetObjects: ['rsi'],
              ambiguousReferences: [],
              requiresToolCall: true,
              requiresChartMutation: true,
              shouldClarify: false,
              confidence: 0.94,
              reasoningSummary: 'Explicit chart action.',
            }),
          } as never;
        }
        turn += 1;
        if (turn === 1) {
          async function* gen1(): AsyncIterable<InteractionsStreamEventLike> {
            yield {
              event_type: 'step.start',
              index: 0,
              step: {
                type: 'function_call',
                id: 'call_add_rsi',
                name: 'add_indicator',
                arguments: { id: 'rsi', period: 14 },
              },
            } as never;
            yield {
              event_type: 'step.end',
              index: 0,
            } as never;
            yield { event_type: 'interaction.completed' };
          }
          return gen1();
        }
        async function* gen2(): AsyncIterable<InteractionsStreamEventLike> {
          yield {
            event_type: 'step.delta',
            delta: {
              type: 'text',
              text: 'Here is the chart update.\n```mevo-action\n{"type":"add_indicator","id":"macd"}\n```',
            },
          };
          yield { event_type: 'interaction.completed' };
        }
        return gen2();
      },
      async (bridgedFetch) => {
        // Turn 1: autoApply=false stages approval card -> awaiting_input
        const res1 = await runIterativeAiTurn({
          prompt: 'Add RSI 14 to my chart.',
          requestedModel: 'gemini-4-hydrogen',
          history: [],
          conversationId: 'conv_live_readiness',
          requestId: 'req_turn_1',
          aMsgId: 'amsg_turn_1',
          initialMemory: createEmptyConversationMemory('conv_live_readiness', { symbol: 'BTCUSDT', tf: '1h' }),
          autoApply: false,
          signal: new AbortController().signal,
          fetchFn: bridgedFetch,
          buildQuantPayload: makeQuantStub,
          getChart: () => chart,
          getBars: () => bars,
          getOverlays: () => overlays,
          onProgressUpdate: (update) => {
            if (update.capabilityReadiness) progressSnapshots.push(update.capabilityReadiness);
          },
          runActionBatch: (items) =>
            executeValidatedActionBatch(
              items,
              { getChart: () => chart, getBars: () => bars, getOverlays: () => overlays, recentRefs: {}, autoApply: false },
              createNoopAdapters()
            ),
        });

        assert.equal(res1.capabilityReadiness?.requestId, 'req_turn_1');
        assert.equal(res1.capabilityReadiness?.primarySkillId, 'technical_indicator_engineering');
        const primaryTurn1 = res1.capabilityReadiness?.entries.find(
          (e) => e.skillId === 'technical_indicator_engineering'
        );
        assert.equal(primaryTurn1?.executionState, 'awaiting_input');
        assert.equal(res1.capabilityReadiness?.summaryCounts.awaitingInputCount, 1);
        assert.equal(res1.capabilityReadiness?.summaryCounts.executedCount, 0);

        // Turn 2: fallback ```mevo-action block with autoApply=true -> completed + requestId isolation
        const histItem: { role: 'user' | 'assistant'; text: string } = {
          role: 'user',
          text: 'Add RSI 14 to my chart.',
        };
        const res2 = await runIterativeAiTurn({
          prompt: 'Add MACD indicator.',
          requestedModel: 'gemini-4-hydrogen',
          history: [histItem],
          conversationId: 'conv_live_readiness',
          requestId: 'req_turn_2',
          aMsgId: 'amsg_turn_2',
          initialMemory: res1.workingMemory,
          autoApply: true,
          signal: new AbortController().signal,
          fetchFn: bridgedFetch,
          buildQuantPayload: makeQuantStub,
          getChart: () => chart,
          getBars: () => bars,
          getOverlays: () => overlays,
          runActionBatch: (items) =>
            executeValidatedActionBatch(
              items,
              { getChart: () => chart, getBars: () => bars, getOverlays: () => overlays, recentRefs: {}, autoApply: true },
              createNoopAdapters(undefined, chart)
            ),
        });

        assert.equal(res2.capabilityReadiness?.requestId, 'req_turn_2');
        const primaryTurn2 = res2.capabilityReadiness?.entries.find(
          (e) => e.skillId === 'technical_indicator_engineering'
        );
        assert.equal(primaryTurn2?.executionState, 'completed');
        assert.equal(primaryTurn2?.validationStatus, 'verified');
        assert.ok((primaryTurn2?.toolCallsSucceeded ?? 0) >= 1);
        assert.ok(progressSnapshots.length >= 1);
      }
    );

    // Mixed pass + fail runtime observations -> partially_completed
    const actionPlan = planSkillsForRequest({ prompt: 'Add EMA 20 and RSI 14', isActionFastPath: true });
    const baseSnap = buildCapabilityReadinessSnapshot(actionPlan, null, { requestId: 'req_partial' });
    const partialSnap = buildRuntimeCapabilityReadinessSnapshot({
      previousSnapshot: baseSnap,
      requestId: 'req_partial',
      toolObservations: [
        { toolName: 'add_indicator', kind: 'action', status: 'applied', ok: true, timestampMs: Date.now() },
        { toolName: 'modify_indicator', kind: 'action', status: 'failed', ok: false, timestampMs: Date.now() },
      ],
    });
    const partialEntry = partialSnap?.entries.find((e) => e.skillId === actionPlan.primarySkill.skillId);
    assert.equal(partialEntry?.executionState, 'partially_completed');
    assert.equal(partialEntry?.validationStatus, 'partial');
    assert.equal(partialSnap?.summaryCounts.partiallyCompletedCount, 1);
    assert.equal(partialSnap?.summaryCounts.executedCount, 1);
  });

  it('formats all execution, validation, and auditor labels in clean human-readable English with zero raw internal enums', () => {
    const rawExecutionStates = [
      'configured_not_executed',
      'awaiting_input',
      'executing',
      'completed',
      'partially_completed',
      'partial',
      'validated_deterministic',
      'challenged',
      'insufficient_data',
      'unavailable',
      'failed',
    ];
    for (const s of rawExecutionStates) {
      const label = formatExecutionStateLabel(s);
      assert.equal(label.includes('_'), false, `Execution label "${label}" must not leak underscores`);
    }

    const rawValidationStatuses = [
      'verified',
      'partial',
      'challenged',
      'insufficient_data',
      'unavailable',
      'not_executed',
    ];
    for (const v of rawValidationStatuses) {
      const label = formatValidationStatusLabel(v);
      assert.equal(label.includes('_'), false, `Validation label "${label}" must not leak underscores`);
    }

    const challengeDisplay = describeAuditorChallenge({
      code: 'high_p_value_noise',
      severity: 'warning',
      summary: 'Two-sided test p=0.61 does not reject the null at alpha=0.05.',
    });
    assert.equal(challengeDisplay.label.includes('_'), false);
    assert.doesNotMatch(challengeDisplay.label, /high_p_value_noise/i);

    // Silence unused AiMessage type check if referenced for structural typing
    const msgCheck: Pick<AiMessage, 'id' | 'role'> = { id: 'x', role: 'assistant' };
    assert.equal(msgCheck.role, 'assistant');
  });
});
