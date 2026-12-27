import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import express from 'express';
import {
  createAiChatHandler,
  type InteractionsStreamEventLike,
  validateCallResultPairing,
} from '../server/aiChatHandler';
import { type ConnectedAiModel, SUPPORTED_GEMINI_MODELS } from '../server/aiModels';
import { ConcurrencyGuard, validateAiChatRequest } from '../server/requestProtection';
import {
  type ActionExecutionAdapters,
  type ActionExecutionItem,
  executeValidatedActionBatch,
  type OverlayStateSnapshot,
} from '../src/engine/ai/actionExecutor';
import { createEmptyConversationMemory } from '../src/engine/ai/conversationMemory';
import { runIterativeAiTurn } from '../src/engine/ai/iterativeOrchestrator';
import {
  authorizeSkillToolCall,
  extractAndInspectMevoScriptBlocks,
  getSkillById,
  MEVO_AI_SKILLS,
  normalizeConversationalPrompt,
  planSkillsForRequest,
  resolveEffectiveSkillTools,
  resolveSkillDependencyOrder,
  synthesizeSpecialistEvidence,
  validateSkillRegistryIntegrity,
  type MevoSkillDefinition,
} from '../src/engine/ai/skills/index';
import { IND_CATALOG } from '../src/engine/indicators';
import { buildKnowledgeRagPacket } from '../src/engine/knowledge/index';
import { runQuantAnalysis } from '../src/engine/quant/agents';
import type { AdapterMeta, Bar, ChartConfig } from '../src/types/mevo';

function makeSampleBars(count = 120, opts?: { synthetic?: boolean; withTaker?: boolean }): Bar[] {
  const bars: Bar[] = [];
  const start = Date.UTC(2026, 0, 1, 0, 0, 0);
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 6) * 320 + Math.cos(i / 10) * 180;
    const base = 90_000 + i * 18 + wave;
    const o = base - 22;
    const c = base + 22;
    const v = 140 + (i % 9) * 12;
    const buyVol = opts?.withTaker === false ? 0 : 80;
    const sellVol = opts?.withTaker === false ? 0 : v - 80;
    bars.push({
      t: start + i * 3_600_000,
      o,
      h: Math.max(o, c) + 85,
      l: Math.min(o, c) - 85,
      c,
      v,
      buyVol,
      sellVol,
      delta: opts?.withTaker === false ? 0 : buyVol - sellVol,
      marketType: opts?.synthetic ? 'synthetic' : 'spot',
      volumeClass: opts?.synthetic ? 'SYNTHETIC_DEMO' : 'ACTUAL_EXCHANGE_BASE',
      deltaProvenance: opts?.synthetic
        ? 'SYNTHETIC'
        : opts?.withTaker === false
          ? 'UNAVAILABLE'
          : 'EXCHANGE_TAKER_BASE',
      hasVerifiedTakerDelta: opts?.synthetic ? false : opts?.withTaker !== false,
      baseAssetVolume: v,
      takerBuyBaseVolume: opts?.withTaker === false ? undefined : buyVol,
    });
  }
  return bars;
}

function makeChartHarness() {
  let chart: ChartConfig = {
    id: 'chart_b41_test',
    viewId: 'view_b41',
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
  let recentRefs = {};
  const bars = makeSampleBars();

  const adapters: ActionExecutionAdapters = {
    addIndicator: (indicatorId, opts) => {
      const meta = IND_CATALOG.find((x) => x.id === indicatorId);
      if (!meta) return;
      const canonicalUid = opts?.uid || `uid_b41_${indSeq++}`;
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
        indicators: chart.indicators.map((ind) =>
          ind.uid === uid ? { ...ind, ...patch } : ind
        ),
      };
    },
    toggleIndicator: () => undefined,
    removeIndicator: (uid) => {
      chart = {
        ...chart,
        indicators: chart.indicators.filter((ind) => ind.uid !== uid),
      };
    },
    setOverlay: (k, enabled) => {
      if (k === 'autoScale') chart = { ...chart, autoScale: enabled ?? !chart.autoScale };
      else if (k === 'logScale') chart = { ...chart, logScale: enabled ?? !chart.logScale };
      else if (k === 'vp') overlays = { ...overlays, showVP: enabled ?? !overlays.showVP };
      else if (k === 'sessions') overlays = { ...overlays, showSessions: enabled ?? !overlays.showSessions };
      else if (k === 'drawings') overlays = { ...overlays, showDrawings: enabled ?? !overlays.showDrawings };
    },
    addDrawing: (d) => {
      chart = { ...chart, drawings: [...chart.drawings, d] };
    },
    removeDrawing: () => true,
    deleteLastDrawing: () => undefined,
    clearDrawings: () => {
      chart = { ...chart, drawings: [] };
    },
    changeSymbol: (sym) => {
      chart = { ...chart, symbol: sym };
    },
    changeTimeframe: (tf) => {
      chart = { ...chart, tf };
    },
    changeChartType: (type) => {
      chart = { ...chart, type };
    },
  };

  const runActionBatch = (
    items: ActionExecutionItem[],
    opts?: { approvedIds?: ReadonlySet<string>; autoApplyMode?: boolean; silent?: boolean }
  ) => {
    const batch = executeValidatedActionBatch(
      items,
      {
        getChart: () => chart,
        getBars: () => bars,
        getOverlays: () => overlays,
        recentRefs,
        autoApply: opts?.autoApplyMode ?? true,
        approvedIds: opts?.approvedIds,
      },
      adapters
    );
    recentRefs = batch.updatedRefs;
    return batch;
  };

  return {
    getChart: () => chart,
    getBars: () => bars,
    getOverlays: () => overlays,
    runActionBatch,
  };
}

const TEST_MODELS: ConnectedAiModel[] = SUPPORTED_GEMINI_MODELS.map((m) => ({
  ...m,
  connected: true,
}));

async function withLiveServer(
  handler: express.RequestHandler,
  fn: (baseUrl: string, bridgedFetch: typeof fetch) => Promise<void>
): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '4mb' }));
  app.post('/api/ai/chat', handler);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;
  const bridgedFetch: typeof fetch = (input, init) => {
    const urlStr = typeof input === 'string' && input.startsWith('/') ? `${baseUrl}${input}` : String(input);
    return fetch(urlStr, init);
  };

  try {
    await fn(baseUrl, bridgedFetch);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function collectSseEvents(res: globalThis.Response): Promise<Array<Record<string, unknown>>> {
  const text = await res.text();
  const events: Array<Record<string, unknown>> = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('data: ')) continue;
    const raw = line.slice(6).trim();
    if (!raw || raw === '[DONE]') continue;
    try {
      events.push(JSON.parse(raw) as Record<string, unknown>);
    } catch {
      // ignore non-json heartbeat
    }
  }
  return events;
}

describe('MEVO Batch 4.1 Stage 2 — Skill Tool Permission Filtering & Pre-Execution Enforcement', () => {
  it('filters Gemini tools strictly to active skill permissions and blocks unauthorized tool calls with paired action_error', async () => {
    const capturedToolSets: string[][] = [];
    let callTurn = 0;

    const handler = createAiChatHandler({
      createGeminiClient: () => ({
        interactions: {
          create: async (params: Record<string, unknown>) => {
            if (params.stream !== false && Array.isArray(params.tools)) {
              capturedToolSets.push(
                params.tools.map((t) => String((t as { name?: unknown }).name || ''))
              );
            }
            const cur = callTurn++;
            async function* gen(): AsyncIterable<InteractionsStreamEventLike> {
              if (cur === 0) {
                yield {
                  event_type: 'step.start',
                  index: 0,
                  step: {
                    type: 'function_call',
                    id: 'call_unauthorized_draw',
                    name: 'add_drawing',
                    arguments: { tool: 'hline', price: 90000 },
                  },
                };
                yield {
                  event_type: 'step.start',
                  index: 1,
                  step: {
                    type: 'function_call',
                    id: 'call_authorized_rsi',
                    name: 'add_indicator',
                    arguments: { indicatorId: 'rsi', period: 14 },
                  },
                };
                yield { event_type: 'interaction.completed' };
              } else {
                yield {
                  event_type: 'step.delta',
                  delta: { type: 'text', text: 'Added RSI(14) only.' },
                };
                yield { event_type: 'interaction.completed' };
              }
            }
            return gen();
          },
        },
      }) as never,
      discoverConnectedModels: async () => ({ models: TEST_MODELS, error: null }),
      concurrencyGuard: new ConcurrencyGuard(8, 4),
      formatErrorMessage: (e) => ({ status: 500, message: e instanceof Error ? e.message : String(e) }),
    });

    await withLiveServer(handler, async (_url, bridgedFetch) => {
      const res = await bridgedFetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Add RSI 14',
          requestedModel: 'gemini-4-hydrogen',
          chartContext: 'Symbol: BTCUSDT | TF: 1h',
        }),
      });
      assert.equal(res.status, 200);
      const events = await collectSseEvents(res);

      // Verify Gemini only received permitted tools for `technical_indicator_engineering`
      assert.ok(capturedToolSets.length >= 1);
      const exposed = capturedToolSets[0];
      assert.ok(exposed.includes('add_indicator'));
      assert.equal(exposed.includes('add_drawing'), false);
      assert.equal(exposed.includes('clear_drawings'), false);
      assert.equal(exposed.includes('open_module'), false);
      assert.equal(exposed.includes('build_strategy_research'), false);

      // Verify unauthorized `add_drawing` triggered paired action_error while `add_indicator` proceeded
      const actionError = events.find(
        (e) => e.type === 'action_error' && e.id === 'call_unauthorized_draw'
      );
      assert.ok(actionError, 'Expected action_error for unauthorized add_drawing call');
      assert.equal(actionError?.skillPermissionDenied, true);
      assert.equal(actionError?.recorded, true);
      assert.equal(actionError?.errorKind, 'skill_permission_denied');

      const authorizedAction = events.find(
        (e) => e.type === 'action' && e.id === 'call_authorized_rsi'
      );
      assert.ok(authorizedAction, 'Expected authorized add_indicator action event');

      // Verify pairing invariant holds cleanly for emitted turn_steps
      const turnStepsEvt = events.find((e) => e.type === 'turn_steps') as
        | { steps?: Array<Record<string, unknown>> }
        | undefined;
      assert.ok(turnStepsEvt?.steps);
      const callStep = turnStepsEvt?.steps?.find(
        (s) => s.type === 'function_call' && s.id === 'call_unauthorized_draw'
      );
      assert.ok(callStep, 'Unauthorized call must still be recorded for valid call_id pairing');

      const pairing = validateCallResultPairing([
        { type: 'function_call', id: 'call_unauthorized_draw', name: 'add_drawing' },
        { type: 'function_result', call_id: 'call_unauthorized_draw', name: 'add_drawing' },
      ]);
      assert.equal(pairing.ok, true);
    });
  });

  it('prevents permission deadlock on compound fast actions and enforces read-only + clarification guards', () => {
    const compoundPlan = planSkillsForRequest({
      prompt: 'Remove MACD, add RSI, draw a support line and explain what you changed.',
      isActionFastPath: true,
    });
    assert.ok(compoundPlan.effectiveToolSet.includes('remove_indicator'));
    assert.ok(compoundPlan.effectiveToolSet.includes('add_indicator'));
    assert.ok(compoundPlan.effectiveToolSet.includes('add_drawing'));

    const clarPlan = planSkillsForRequest({
      prompt: 'Fix it on the chart',
      semantic: {
        primaryIntent: 'follow_up_clarification',
        targetObjects: [],
        requestedOperations: [],
        ambiguousReferences: ['it'],
        requiresToolCall: true,
        requiresChartMutation: false,
        shouldClarify: true,
        confidence: 0.4,
        reasoningSummary: 'Ambiguous pronoun',
      },
    });
    const clarRes = resolveEffectiveSkillTools({
      plan: clarPlan,
      isReadOnlyQuestion: false,
      isClarificationTurn: true,
      isStrategyResearchTurn: false,
    });
    assert.deepEqual(clarRes.permittedExecutionToolNames, ['inspect_chart_state', 'ask_clarification']);
    const clarAuth = authorizeSkillToolCall('add_indicator', clarRes, clarPlan);
    assert.equal(clarAuth.allowed, false);
    if (!clarAuth.allowed) assert.equal(clarAuth.errorKind, 'clarification_blocked');

    const roPlan = planSkillsForRequest({
      prompt: 'What would you recommend adding to this chart?',
      semantic: {
        primaryIntent: 'analyze',
        targetObjects: [],
        requestedOperations: [],
        ambiguousReferences: [],
        requiresToolCall: false,
        requiresChartMutation: false,
        shouldClarify: false,
        confidence: 0.9,
        reasoningSummary: 'Read-only recommendation question',
      },
    });
    const roRes = resolveEffectiveSkillTools({
      plan: roPlan,
      isReadOnlyQuestion: true,
      isClarificationTurn: false,
      isStrategyResearchTurn: false,
    });
    const roAuth = authorizeSkillToolCall('add_indicator', roRes, roPlan);
    assert.equal(roAuth.allowed, false);
    if (!roAuth.allowed) assert.equal(roAuth.errorKind, 'readonly_blocked');
  });
});

describe('MEVO Batch 4.1 Stage 3 — Dependency DAG Integrity & Conflict Resolution', () => {
  it('validates the live 11-skill DAG and catches missing dependencies, cycles, self-loops, and unknown tools', () => {
    const liveAudit = validateSkillRegistryIntegrity();
    assert.equal(liveAudit.ok, true, liveAudit.errors.join('; '));
    assert.equal(liveAudit.missingDependencies.length, 0);
    assert.equal(liveAudit.circularDependencies.length, 0);
    assert.equal(liveAudit.unknownToolOperations.length, 0);

    const brokenMissing: MevoSkillDefinition[] = MEVO_AI_SKILLS.map((s) =>
      s.skillId === 'strategy_research'
        ? { ...s, dependencies: ['non_existent_skill' as never] }
        : s
    );
    const missingRes = validateSkillRegistryIntegrity(brokenMissing);
    assert.equal(missingRes.ok, false);
    assert.equal(missingRes.missingDependencies.length, 1);

    const brokenSelf: MevoSkillDefinition[] = MEVO_AI_SKILLS.map((s) =>
      s.skillId === 'chart_intelligence' ? { ...s, dependencies: ['chart_intelligence'] } : s
    );
    const selfRes = validateSkillRegistryIntegrity(brokenSelf);
    assert.equal(selfRes.ok, false);
    assert.ok(selfRes.circularDependencies.some((c) => c.includes('chart_intelligence->chart_intelligence')));

    const brokenCycle: MevoSkillDefinition[] = MEVO_AI_SKILLS.map((s) => {
      if (s.skillId === 'strategy_research') {
        return { ...s, dependencies: ['quantitative_mathematics'] };
      }
      if (s.skillId === 'quantitative_mathematics') {
        return { ...s, dependencies: ['strategy_research'] };
      }
      return s;
    });
    const cycleRes = validateSkillRegistryIntegrity(brokenCycle);
    assert.equal(cycleRes.ok, false);
    assert.ok(cycleRes.circularDependencies.length >= 1);

    const brokenTool: MevoSkillDefinition[] = MEVO_AI_SKILLS.map((s) =>
      s.skillId === 'chart_intelligence'
        ? { ...s, permittedToolOperations: ['invented_unknown_tool'] }
        : s
    );
    const toolRes = validateSkillRegistryIntegrity(brokenTool);
    assert.equal(toolRes.ok, false);
    assert.equal(toolRes.unknownToolOperations.length, 1);
  });

  it('orders skill dependencies topologically before dependents and resolves conflicts cleanly', () => {
    const { ordered } = resolveSkillDependencyOrder(['strategy_research']);
    const ids = ordered.map((s) => s.skillId);
    const mathIdx = ids.indexOf('quantitative_mathematics');
    const stratIdx = ids.indexOf('strategy_research');
    assert.ok(mathIdx >= 0 && stratIdx >= 0);
    assert.ok(mathIdx < stratIdx, `Expected quantitative_mathematics before strategy_research: ${ids.join(', ')}`);

    const scriptPlan = planSkillsForRequest({
      prompt: 'Write a custom MEVO Script RSI slope indicator without repainting',
    });
    assert.equal(scriptPlan.primarySkill.skillId, 'indicator_mevo_script_creation');
    assert.ok(scriptPlan.conflictDecisions.some((c) => c.code === 'script_vs_builtin_priority'));
    assert.ok(scriptPlan.suppressedOperations.includes('add_indicator'));
    assert.equal(scriptPlan.effectiveToolSet.includes('open_module'), false);
    assert.equal(scriptPlan.suppressedOperations.includes('open_module'), true);
  });
});

describe('MEVO Batch 4.1 Stages 4 & 5 — Evidence Precedence & Real Chart Telemetry Wiring', () => {
  it('forces evidenceSupportLevel to Unsupported or unavailable when auditor raises a blocker, overriding strong RAG', () => {
    const plan = planSkillsForRequest({
      prompt: 'Analyze CVD cumulative delta and DOM resting liquidity on BTCUSDT',
      activeMarketType: 'forex',
      volumeProvenance: 'UNAVAILABLE',
    });
    const ragPacket = buildKnowledgeRagPacket('cumulative volume delta order flow dom');
    assert.equal(ragPacket.evidenceAssessment.level, 'Strongly supported');

    const synthesis = synthesizeSpecialistEvidence({
      plan,
      ragPacket,
      chartSummary: {
        symbol: 'EURUSD',
        timeframe: '1h',
        marketType: 'forex',
        barCount: 120,
        provider: 'Frankfurter',
        orderFlowAvailable: false,
        liveDepthAvailable: false,
      },
      quantReport: {
        sampleBars: 120,
        dataQuality: {
          missingBarsDetected: 0,
          incompleteTrailingBar: false,
          volumeProvenance: 'UNAVAILABLE',
          timestampUnit: 'ms',
          orderFlowAvailable: false,
          liveDepthAvailable: false,
        },
      },
    });

    assert.ok(synthesis.auditorChallenges.some((c) => c.severity === 'blocker'));
    assert.equal(synthesis.evidenceSupportLevel, 'Unsupported or unavailable');
  });

  it('downgrades Strongly supported RAG to Partially supported on Demo/Sample Preview datasets', () => {
    const plan = planSkillsForRequest({
      prompt: 'Explain RSI and backtest performance on Demo EURUSD',
      isDemoOrDelayed: true,
      activeMarketType: 'forex',
    });
    const ragPacket = buildKnowledgeRagPacket('rsi smoothed moving average');
    assert.equal(ragPacket.evidenceAssessment.level, 'Strongly supported');

    const synthesis = synthesizeSpecialistEvidence({
      plan,
      ragPacket,
      chartSummary: {
        symbol: 'EURUSD',
        timeframe: '1d',
        marketType: 'forex',
        barCount: 120,
        provider: 'MEVO Demo Preview',
        isDemoSample: true,
      },
    });
    assert.equal(synthesis.evidenceSupportLevel, 'Partially supported');
  });

  it('compiles active MEVO Script indicators into real repaintWarnings, hasLookaheadBias, and telemetry flags in runQuantAnalysis', () => {
    const chart: ChartConfig = {
      id: 'chart_tele',
      viewId: 'view_tele',
      viewCount: 1,
      symbol: 'BTCUSDT',
      tf: '1h',
      type: 'candle',
      marketType: 'spot',
      logScale: false,
      autoScale: true,
      showFootprint: false,
      drawings: [],
      indicators: [
        {
          uid: 'ind_lookahead_1',
          id: 'ms_lookahead',
          kind: 'mevo-script',
          scriptName: 'FuturePeek',
          scriptSource: '//@version=1\nindicator("FuturePeek", overlay=true)\nplot(close[-1])',
          period: 14,
          color: '#2EC4B6',
          width: 1.5,
          visible: true,
        },
      ],
    } as unknown as ChartConfig;

    const bars = makeSampleBars(100, { withTaker: true });
    const meta: AdapterMeta = {
      provider: 'Binance Spot',
      exchange: 'Binance',
      status: 'LIVE',
      hasL2: false,
      hasFootprint: false,
      resolution: '1h',
      timestamp: null,
      marketType: 'spot',
    };

    const report = runQuantAnalysis({ chart, bars, meta });
    assert.equal(report.dataQuality.liveDepthAvailable, false);
    assert.equal(report.dataQuality.orderFlowAvailable, true);
    assert.equal(report.dataQuality.isDemoSample, false);
    assert.equal(report.dataQuality.hasLookaheadBias, true);
    assert.ok((report.dataQuality.repaintWarnings?.length ?? 0) >= 1);
    assert.ok(report.validationChallenges.some((c) => c.includes('FuturePeek')));

    // Inline script inspection helper catches negative-offset lookahead blocks in prompt/attachment
    const blockSummary = extractAndInspectMevoScriptBlocks(
      'Review this:\n```mevoscript\n//@version=1\nindicator("Bad")\nplot(close[-1])\n```'
    );
    assert.equal(blockSummary.blockCount, 1);
    assert.equal(blockSummary.hasLookaheadRisk, true);
    assert.ok(blockSummary.repaintWarnings.length >= 1);
  });

  it('propagates blocker-forced evidenceLevel into SSE meta & knowledgeContext over HTTP', async () => {
    const handler = createAiChatHandler({
      createGeminiClient: () => ({
        interactions: {
          create: async () => {
            async function* gen(): AsyncIterable<InteractionsStreamEventLike> {
              yield {
                event_type: 'step.delta',
                delta: { type: 'text', text: 'Reviewed script causality warning.' },
              };
              yield { event_type: 'interaction.completed' };
            }
            return gen();
          },
        },
      }) as never,
      discoverConnectedModels: async () => ({ models: TEST_MODELS, error: null }),
      concurrencyGuard: new ConcurrencyGuard(8, 4),
      formatErrorMessage: (e) => ({ status: 500, message: e instanceof Error ? e.message : String(e) }),
    });

    await withLiveServer(handler, async (_url, bridgedFetch) => {
      const res = await bridgedFetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Audit this custom script for repainting:\n```mevoscript\n//@version=1\nindicator("Peek")\nplot(close[-1])\n```',
          requestedModel: 'gemini-4-hydrogen',
          chartContext: 'Symbol: BTCUSDT | TF: 1h | Bars: 120 | L2Depth=false | OrderFlow=false',
          quantReport: {
            sampleBars: 120,
            dataQuality: {
              missingBarsDetected: 0,
              incompleteTrailingBar: false,
              volumeProvenance: 'EXCHANGE_TAKER_SPOT',
              timestampUnit: 'ms',
            },
          },
        }),
      });
      assert.equal(res.status, 200);
      const events = await collectSseEvents(res);
      const metaEvt = events.find((e) => e.type === 'meta') as
        | {
            knowledgeContext?: { evidenceLevel?: string };
            auditorChallenges?: Array<{ code: string; severity: string }>;
          }
        | undefined;
      assert.ok(metaEvt?.knowledgeContext);
      assert.equal(metaEvt?.knowledgeContext?.evidenceLevel, 'Unsupported or unavailable');
      assert.ok(
        metaEvt?.auditorChallenges?.some(
          (c) => c.code === 'anti_repainting_violation' && c.severity === 'blocker'
        )
      );
    });
  });
});

describe('MEVO Batch 4.1 Stages 6 & 7 — Selective Auditor Activation, Voice Hardening & Token Budgets', () => {
  it('skips auditor for greetings, simple terminology, and clean fast actions; attaches on quant/integrity risk', () => {
    const greeting = planSkillsForRequest({ prompt: 'hi' });
    assert.equal(greeting.auditorSkill, null);

    const terminology = planSkillsForRequest({ prompt: 'What is an EMA?' });
    assert.equal(terminology.auditorSkill, null);

    const cleanFast = planSkillsForRequest({ prompt: 'Add RSI 14', isActionFastPath: true });
    assert.equal(cleanFast.auditorSkill, null);
    assert.ok(
      cleanFast.promptGuidanceBlock.length <= 620,
      `Fast action guidance exceeded 620 chars (${cleanFast.promptGuidanceBlock.length})`
    );

    const quantQuery = planSkillsForRequest({
      prompt: 'Calculate two-sided p-value, Sharpe and walk-forward drawdown on BTCUSDT',
      isActionFastPath: false,
    });
    assert.equal(quantQuery.auditorSkill?.skillId, 'validation_quality_auditor');
    assert.ok(
      quantQuery.promptGuidanceBlock.length <= 2100,
      `Analytical guidance exceeded 2100 chars (${quantQuery.promptGuidanceBlock.length})`
    );

    const riskyFast = planSkillsForRequest({
      prompt: 'Add RSI 14',
      isActionFastPath: true,
      hasRepaintWarnings: true,
    });
    assert.equal(riskyFast.auditorSkill?.skillId, 'validation_quality_auditor');
  });

  it('validates & sanitizes voiceTurnContext in requestProtection and normalizes ASR trading terms', () => {
    const bad = validateAiChatRequest({
      prompt: 'Add MACD',
      voiceTurnContext: 'not-an-object',
    });
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.equal(bad.status, 400);

    const valid = validateAiChatRequest({
      prompt: 'uh add mac d and super trend please',
      voiceTurnContext: {
        inputModality: 'voice_transcript',
        locale: 'en-ZA',
        transcriptConfidence: 1.75,
        bargeInInterrupted: true,
        spokenResponseStyle: 'concise',
      },
    });
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.value.voiceTurnContext?.inputModality, 'voice_transcript');
      assert.equal(valid.value.voiceTurnContext?.transcriptConfidence, 1);
      assert.equal(valid.value.voiceTurnContext?.locale, 'en-ZA');
      assert.equal(valid.value.voiceTurnContext?.bargeInInterrupted, true);
    }

    const norm = normalizeConversationalPrompt(
      'uh hey mevo add mac d and super trend plus each i moku and stock astic on b o s with kelter channels',
      { isVoiceTranscript: true }
    );
    assert.equal(norm.isVoiceTranscript, true);
    assert.ok(norm.normalizedPrompt.includes('MACD'));
    assert.ok(norm.normalizedPrompt.includes('SuperTrend'));
    assert.ok(norm.normalizedPrompt.includes('Ichimoku'));
    assert.ok(norm.normalizedPrompt.includes('Stochastic'));
    assert.ok(norm.normalizedPrompt.includes('BOS'));
    assert.ok(norm.normalizedPrompt.includes('Keltner'));
    assert.notEqual(norm.originalPrompt, norm.normalizedPrompt);
  });

  it('verifies end-to-end orchestrator rejects unauthorized tool call without mutating drawings while applying valid RSI', async () => {
    const harness = makeChartHarness();
    let stepTurn = 0;
    const handler = createAiChatHandler({
      createGeminiClient: () => ({
        interactions: {
          create: async () => {
            const cur = stepTurn++;
            async function* gen(): AsyncIterable<InteractionsStreamEventLike> {
              if (cur === 0) {
                yield {
                  event_type: 'step.start',
                  index: 0,
                  step: {
                    type: 'function_call',
                    id: 'call_orch_unauth',
                    name: 'add_drawing',
                    arguments: { tool: 'hline', price: 90000 },
                  },
                };
                yield {
                  event_type: 'step.start',
                  index: 1,
                  step: {
                    type: 'function_call',
                    id: 'call_orch_rsi',
                    name: 'add_indicator',
                    arguments: { indicatorId: 'rsi', period: 14 },
                  },
                };
                yield { event_type: 'interaction.completed' };
              } else {
                yield {
                  event_type: 'step.delta',
                  delta: { type: 'text', text: 'Applied RSI(14) and skipped unpermitted drawing.' },
                };
                yield { event_type: 'interaction.completed' };
              }
            }
            return gen();
          },
        },
      }) as never,
      discoverConnectedModels: async () => ({ models: TEST_MODELS, error: null }),
      concurrencyGuard: new ConcurrencyGuard(8, 4),
      formatErrorMessage: (e) => ({ status: 500, message: e instanceof Error ? e.message : String(e) }),
    });

    await withLiveServer(handler, async (_url, bridgedFetch) => {
      const mem = createEmptyConversationMemory('conv_b41_orch', { symbol: 'BTCUSDT', tf: '1h' });
      const res = await runIterativeAiTurn({
        prompt: 'Add RSI 14',
        requestedModel: 'gemini-4-hydrogen',
        history: [],
        conversationId: 'conv_b41_orch',
        requestId: 'req_b41_orch',
        aMsgId: 'amsg_b41_orch',
        initialMemory: mem,
        autoApply: true,
        signal: new AbortController().signal,
        fetchFn: bridgedFetch,
        buildQuantPayload: () => ({
          report: {
            sampleBars: 120,
            dataQuality: {
              missingBarsDetected: 0,
              incompleteTrailingBar: false,
              volumeProvenance: 'EXCHANGE_TAKER_SPOT',
              timestampUnit: 'ms',
            },
          },
          telemetry: 'Symbol: BTCUSDT | TF: 1h | L2Depth=false | OrderFlow=true',
        }),
        getChart: harness.getChart,
        getBars: harness.getBars,
        getOverlays: harness.getOverlays,
        runActionBatch: harness.runActionBatch,
      });

      assert.equal(harness.getChart().indicators.length, 1);
      assert.equal(harness.getChart().indicators[0].id, 'rsi');
      assert.equal(harness.getChart().drawings.length, 0);
      assert.ok(res.skillPlan);
      assert.ok(
        getSkillById('strategy_research').dependencies.includes('quantitative_mathematics')
      );
    });
  });

  it('keeps typed prompts marked as typed (non-voice) and preserves auditor blockers across failover and continuation', async () => {
    const harness = makeChartHarness();
    let attempt = 0;
    const seenSystems: Array<{ model: string; sys: string }> = [];

    const handler = createAiChatHandler({
      createGeminiClient: () => ({
        interactions: {
          create: async (params: Record<string, unknown>) => {
            if (params.stream !== false) {
              seenSystems.push({
                model: String(params.model || ''),
                sys: String(params.system_instruction || ''),
              });
            }
            const cur = attempt++;
            if (cur === 0) {
              throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
            }
            async function* gen(): AsyncIterable<InteractionsStreamEventLike> {
              if (cur === 1) {
                yield {
                  event_type: 'step.start',
                  index: 0,
                  step: {
                    type: 'function_call',
                    id: 'call_inspect_fx',
                    name: 'inspect_chart_state',
                    arguments: { scope: 'summary' },
                  },
                };
              } else {
                yield {
                  event_type: 'step.delta',
                  delta: {
                    type: 'text',
                    text: 'Forex tick volume cannot verify centralized exchange taker CVD or L2 order book depth.',
                  },
                };
              }
              yield { event_type: 'interaction.completed' };
            }
            return gen();
          },
        },
      }) as never,
      discoverConnectedModels: async () => ({ models: TEST_MODELS, error: null }),
      concurrencyGuard: new ConcurrencyGuard(8, 4),
      formatErrorMessage: (e) => ({ status: 500, message: e instanceof Error ? e.message : String(e) }),
    });

    const fxPlan = planSkillsForRequest({
      prompt: 'Show Forex EUR/USD cumulative volume delta and L2 DOM depth',
      activeMarketType: 'forex',
      volumeProvenance: 'BROKER_TICK_VOLUME',
    });
    assert.ok(
      fxPlan.conflictDecisions.some((d) => d.code === 'orderflow_asset_provenance'),
      'Expected Forex vs Order-Flow provenance conflict decision'
    );

    await withLiveServer(handler, async (_url, bridgedFetch) => {
      const mem = createEmptyConversationMemory('conv_b41_typed_fx', { symbol: 'EURUSD', tf: '1h' });
      const res = await runIterativeAiTurn({
        prompt: 'Analyze Forex EURUSD cumulative volume delta and DOM depth',
        requestedModel: 'gemini-4-hydrogen',
        history: [],
        conversationId: 'conv_b41_typed_fx',
        requestId: 'req_b41_typed_fx',
        aMsgId: 'amsg_b41_typed_fx',
        initialMemory: mem,
        autoApply: true,
        usedVoiceInput: false,
        signal: new AbortController().signal,
        fetchFn: bridgedFetch,
        buildQuantPayload: () => ({
          report: {
            sampleBars: 120,
            marketType: 'forex',
            dataQuality: {
              missingBarsDetected: 0,
              incompleteTrailingBar: false,
              volumeProvenance: 'BROKER_TICK_VOLUME_NOT_EXCHANGE_TAKER',
              timestampUnit: 'ms',
              orderFlowAvailable: false,
              liveDepthAvailable: false,
            },
          },
          telemetry:
            'Symbol: EURUSD | TF: 1h | MarketType: forex | L2Depth=false | OrderFlow=false',
        }),
        getChart: harness.getChart,
        getBars: harness.getBars,
        getOverlays: harness.getOverlays,
        runActionBatch: harness.runActionBatch,
      });

      assert.ok(res.failoverInfo, 'Expected seamless failover on 429');
      assert.equal(Boolean(res.skillPlan?.isVoiceNormalized), false);
      assert.equal(res.knowledgeContext?.evidenceLevel, 'Unsupported or unavailable');
      assert.ok(
        res.auditorChallenges?.some(
          (c) =>
            (c.code === 'unavailable_order_flow' || c.code === 'unavailable_l2_depth') &&
            c.severity === 'blocker'
        ),
        'Auditor blocker must survive both failover and tool-result continuation rounds'
      );
      assert.ok(
        seenSystems.every((s) => s.sys.includes('Auditor Safeguards:')),
        'Every stream invocation (initial, failover, continuation) must carry Auditor Safeguards'
      );
    });
  });
});

