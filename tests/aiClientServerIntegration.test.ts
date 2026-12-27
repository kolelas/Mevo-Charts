import assert from 'node:assert/strict';
import http from 'node:http';
import { after, describe, it } from 'node:test';
import express from 'express';
import {
  createAiChatHandler,
  type InteractionStepPayload,
  type InteractionsStreamEventLike,
  reconcileCanonicalContinuationInput,
  validateCallResultPairing,
} from '../server/aiChatHandler';
import {
  type ConnectedAiModel,
  SUPPORTED_GEMINI_MODELS,
} from '../server/aiModels';
import {
  enforcePromptSafetyOnInterpretation,
  interpretWithGeminiStructuredDetailed,
  validateSemanticConsistency,
  validateSemanticInterpretation,
} from '../server/aiSemanticInterpreter';
import {
  MEVO_CLARIFICATION_TOOLS,
  isClarificationAllowedTool,
} from '../server/aiTools';
import { ConcurrencyGuard } from '../server/requestProtection';
import {
  type ActionExecutionAdapters,
  type ActionExecutionItem,
  executeValidatedActionBatch,
  type OverlayStateSnapshot,
} from '../src/engine/ai/actionExecutor';
import { resolveClarificationSelection } from '../src/engine/ai/chatActions';
import {
  createActionLedgerEntry,
  createEmptyConversationMemory,
  loadConversationsFromStorage,
  recordExecutionInMemory,
  resolveFollowUpWithMemory,
  saveConversationsToStorage,
} from '../src/engine/ai/conversationMemory';
import { runIterativeAiTurn } from '../src/engine/ai/iterativeOrchestrator';
import { IND_CATALOG } from '../src/engine/indicators';
import type {
  AiConversation,
  Bar,
  ChartConfig,
  DrawingObject,
  IndicatorConfig,
} from '../src/types/mevo';

function findLastIdx<T>(arr: T[], pred: (item: T) => boolean): number {
  for (let i = arr.length - 1; i >= 0; i--) {
    if (pred(arr[i])) return i;
  }
  return -1;
}

function makeBars(count = 160): Bar[] {
  const bars: Bar[] = [];
  const start = Date.UTC(2026, 0, 1, 0, 0, 0);
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 6) * 700 + Math.cos(i / 15) * 450;
    const base = 90_000 + i * 20 + wave;
    const o = base - 35;
    const c = base + 35;
    const h = Math.max(o, c) + 110;
    const l = Math.min(o, c) - 110;
    bars.push({
      t: start + i * 3_600_000,
      o,
      h,
      l,
      c,
      v: 120 + (i % 12) * 10,
      buyVol: 65,
      sellVol: 55,
      delta: 10,
    });
  }
  return bars;
}

function makeChartHarness(initialIndicators: IndicatorConfig[] = [], initialDrawings: DrawingObject[] = []) {
  let chart: ChartConfig = {
    id: 'chart_int_1',
    symbol: 'BTCUSDT',
    tf: '1h',
    type: 'candle',
    indicators: [...initialIndicators],
    drawings: [...initialDrawings],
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

  const adapters: ActionExecutionAdapters = {
    addIndicator: (indicatorId, opts) => {
      const meta = IND_CATALOG.find((x) => x.id === indicatorId);
      if (!meta) return;
      const canonicalUid = opts?.uid || `uid_int_${indSeq++}`;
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
        indicators: chart.indicators.map((i) => (i.uid === uid ? { ...i, ...patch } : i)),
      };
    },
    toggleIndicator: (idOrUid, visible) => {
      chart = {
        ...chart,
        indicators: chart.indicators.map((i) =>
          i.uid === idOrUid || i.id === idOrUid
            ? { ...i, visible: visible !== undefined ? visible : !i.visible }
            : i
        ),
      };
    },
    removeIndicator: (idOrUid) => {
      chart = {
        ...chart,
        indicators:
          idOrUid === 'all'
            ? []
            : chart.indicators.filter((i) => i.uid !== idOrUid && i.id !== idOrUid),
      };
    },
    setOverlay: (overlay, enabled) => {
      if (overlay === 'vp') overlays = { ...overlays, showVP: enabled ?? !overlays.showVP };
      if (overlay === 'sessions') overlays = { ...overlays, showSessions: enabled ?? !overlays.showSessions };
      if (overlay === 'drawings') overlays = { ...overlays, showDrawings: enabled ?? overlays.showDrawings === false };
      if (overlay === 'events') overlays = { ...overlays, showEvents: enabled ?? !overlays.showEvents };
      if (overlay === 'footprint') chart = { ...chart, showFootprint: enabled ?? !chart.showFootprint };
      if (overlay === 'logScale') chart = { ...chart, logScale: enabled ?? !chart.logScale };
      if (overlay === 'autoScale') chart = { ...chart, autoScale: enabled ?? chart.autoScale === false };
    },
    addDrawing: (d) => {
      chart = { ...chart, drawings: [...chart.drawings, d] };
    },
    removeDrawing: (target) => {
      const idx =
        target.drawingId !== undefined
          ? chart.drawings.findIndex((d) => d.id === target.drawingId)
          : target.name
            ? findLastIdx(chart.drawings, (d) =>
                (d.name || '').toLowerCase().includes((target.name ?? '').toLowerCase())
              )
            : target.tool
              ? findLastIdx(chart.drawings, (d) => d.tool === target.tool)
              : chart.drawings.length - 1;
      if (idx < 0) return false;
      chart = { ...chart, drawings: chart.drawings.filter((_, i) => i !== idx) };
      return true;
    },
    deleteLastDrawing: (tool) => {
      const idx = findLastIdx(chart.drawings, (d) => !tool || d.tool === tool);
      if (idx >= 0) {
        chart = { ...chart, drawings: chart.drawings.filter((_, i) => i !== idx) };
      }
    },
    clearDrawings: (tool) => {
      chart = {
        ...chart,
        drawings: tool ? chart.drawings.filter((d) => d.tool !== tool) : [],
      };
    },
    changeSymbol: (symbol) => {
      chart = { ...chart, symbol };
    },
    changeTimeframe: (tf) => {
      chart = { ...chart, tf };
    },
    changeChartType: (type) => {
      chart = { ...chart, type };
    },
  };

  const bars = makeBars();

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
    setChart: (c: ChartConfig) => {
      chart = c;
    },
    getBars: () => bars,
    getOverlays: () => overlays,
    runActionBatch,
  };
}

const TEST_MODELS: ConnectedAiModel[] = SUPPORTED_GEMINI_MODELS.map((m) => ({
  ...m,
  connected: true,
}));

interface CapturedGeminiCreate {
  model: string;
  stream: boolean;
  input: Array<InteractionStepPayload>;
  tools?: Array<{ name?: string }>;
  response_format?: unknown;
  system_instruction?: string;
}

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

function makeHarnessMemory(chart: ChartConfig, convId = 'conv_e2e') {
  return createEmptyConversationMemory(convId, { symbol: chart.symbol, tf: chart.tf });
}

describe('MEVO AI Batch 2.1 — End-to-End Client/Server Iterative Execution & NLU', () => {
  const openServers: http.Server[] = [];
  after(() => {
    for (const s of openServers) s.close();
  });

  it('1 & 8: returns verified function_result even when Gemini emits text alongside tool call, preserving thought_signature + model_output chronologically', async () => {
    const harness = makeChartHarness();
    const capturedCreates: CapturedGeminiCreate[] = [];
    let streamTurn = 0;

    const handler = createAiChatHandler({
      createGeminiClient: () => ({
        interactions: {
          create: async (params: Record<string, unknown>) => {
            capturedCreates.push({
              model: String(params.model || ''),
              stream: Boolean(params.stream),
              input: Array.isArray(params.input) ? (params.input as Array<InteractionStepPayload>) : [],
              tools: Array.isArray(params.tools) ? (params.tools as Array<{ name?: string }>) : undefined,
              response_format: params.response_format,
            });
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
                  reasoningSummary: 'User wants RSI indicator added.',
                }),
              } as never;
            }
            const turn = streamTurn++;
            async function* gen(): AsyncIterable<InteractionsStreamEventLike> {
              if (turn === 0) {
                yield {
                  event_type: 'step.start',
                  step: { type: 'thought', thought_signature: 'sig_turn0_rsi' },
                };
                yield {
                  event_type: 'step.delta',
                  delta: { type: 'text', text: 'Adding RSI(14) now.' },
                };
                yield {
                  event_type: 'step.start',
                  index: 1,
                  step: {
                    type: 'function_call',
                    id: 'call_rsi_1',
                    name: 'add_indicator',
                    arguments: { indicatorId: 'rsi', period: 14 },
                    thought_signature: 'sig_fc_rsi_1',
                  },
                };
                yield { event_type: 'interaction.completed' };
              } else {
                yield {
                  event_type: 'step.delta',
                  delta: { type: 'text', text: 'Verified: RSI(14) is active on BTCUSDT.' },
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
      const mem = makeHarnessMemory(harness.getChart());
      const res = await runIterativeAiTurn({
        prompt: 'Put the RSI on here.',
        requestedModel: 'gemini-flash-latest',
        history: [],
        conversationId: 'conv_e2e',
        requestId: 'req_1',
        aMsgId: 'amsg_1',
        initialMemory: mem,
        autoApply: true,
        signal: new AbortController().signal,
        fetchFn: bridgedFetch,
        buildQuantPayload: () => ({ report: {}, telemetry: 'Symbol: BTCUSDT | TF: 1h' }),
        getChart: harness.getChart,
        getBars: harness.getBars,
        getOverlays: harness.getOverlays,
        runActionBatch: harness.runActionBatch,
      });

      assert.equal(res.iterationsExecuted, 2, 'must execute Turn 0 tool call and Turn 1 verification continuation');
      assert.equal(harness.getChart().indicators.length, 1);
      assert.equal(harness.getChart().indicators[0].id, 'rsi');
      assert.ok(res.accumulatedText.includes('Adding RSI(14) now.'));
      assert.ok(res.accumulatedText.includes('Verified: RSI(14) is active'));

      const streamCalls = capturedCreates.filter((c) => c.stream);
      assert.equal(streamCalls.length, 2);
      const turn1Input = streamCalls[1].input;
      const pairing = validateCallResultPairing(turn1Input);
      assert.equal(pairing.ok, true, `pairing failed: ${JSON.stringify(pairing)}`);
      assert.equal(pairing.pairedCount, 1);
      assert.equal(pairing.duplicateCallResultIds.length, 0);

      const thoughtIdx = turn1Input.findIndex(
        (s) => s.type === 'thought' && s.thought_signature === 'sig_turn0_rsi'
      );
      const modelOutIdx = turn1Input.findIndex((s) => s.type === 'model_output');
      const fcIdx = turn1Input.findIndex(
        (s) => s.type === 'function_call' && s.id === 'call_rsi_1' && s.thought_signature === 'sig_fc_rsi_1'
      );
      const frIdx = turn1Input.findIndex(
        (s) => s.type === 'function_result' && s.call_id === 'call_rsi_1'
      );
      assert.ok(thoughtIdx >= 0 && modelOutIdx > thoughtIdx && fcIdx > modelOutIdx && frIdx > fcIdx);
    });
  });

  it('2, 3 & 4: supports inspection -> multi-tool dependent mutations with verified state across rounds', async () => {
    const harness = makeChartHarness([
      { uid: 'uid_old_macd', id: 'macd', period: 12, color: '#EF4444', width: 1.5, visible: true },
    ]);
    let streamTurn = 0;
    const seenResultPayloads: Array<Record<string, unknown>> = [];

    const handler = createAiChatHandler({
      createGeminiClient: () => ({
        interactions: {
          create: async (params: Record<string, unknown>) => {
            if (params.stream === false) {
              return {
                output_text: JSON.stringify({
                  primaryIntent: 'modify_indicator',
                  targetObjects: ['macd', 'ema'],
                  ambiguousReferences: [],
                  requiresToolCall: true,
                  requiresChartMutation: true,
                  shouldClarify: false,
                  confidence: 0.96,
                  reasoningSummary: 'Inspect live chart, remove MACD, add EMA 200 and trendline.',
                }),
              } as never;
            }
            const input = (params.input as Array<InteractionStepPayload>) || [];
            for (const step of input) {
              if (step.type === 'function_result' && typeof step.result === 'string') {
                seenResultPayloads.push(JSON.parse(step.result) as Record<string, unknown>);
              }
            }
            const turn = streamTurn++;
            async function* gen(): AsyncIterable<InteractionsStreamEventLike> {
              if (turn === 0) {
                yield {
                  event_type: 'step.start',
                  step: {
                    type: 'function_call',
                    id: 'call_inspect_1',
                    name: 'inspect_chart_state',
                    arguments: { scope: 'all' },
                  },
                };
              } else if (turn === 1) {
                yield {
                  event_type: 'step.start',
                  index: 0,
                  step: {
                    type: 'function_call',
                    id: 'call_rm_macd',
                    name: 'remove_indicator',
                    arguments: { uid: 'uid_old_macd', indicatorId: 'macd' },
                  },
                };
                yield {
                  event_type: 'step.start',
                  index: 1,
                  step: {
                    type: 'function_call',
                    id: 'call_add_ema',
                    name: 'add_indicator',
                    arguments: { indicatorId: 'ema', period: 200 },
                  },
                };
              } else if (turn === 2) {
                yield {
                  event_type: 'step.start',
                  index: 0,
                  step: {
                    type: 'function_call',
                    id: 'call_mod_ema',
                    name: 'modify_indicator',
                    arguments: { indicatorId: 'ema', period: 50, color: '#F59E0B' },
                  },
                };
              } else {
                yield {
                  event_type: 'step.delta',
                  delta: { type: 'text', text: 'Removed MACD and added EMA(50) in amber.' },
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

    await withLiveServer(handler, async (_url, bridgedFetch) => {
      const mem = makeHarnessMemory(harness.getChart());
      const res = await runIterativeAiTurn({
        prompt: 'Keep the chart clean, remove MACD and set up a 200 moving average then tune it.',
        requestedModel: 'gemini-flash-latest',
        history: [],
        conversationId: 'conv_e2e',
        requestId: 'req_2',
        aMsgId: 'amsg_2',
        initialMemory: mem,
        autoApply: true,
        maxIterations: 5,
        signal: new AbortController().signal,
        fetchFn: bridgedFetch,
        buildQuantPayload: () => ({ report: {}, telemetry: 'Symbol: BTCUSDT | TF: 1h' }),
        getChart: harness.getChart,
        getBars: harness.getBars,
        getOverlays: harness.getOverlays,
        runActionBatch: harness.runActionBatch,
      });

      assert.equal(res.iterationsExecuted, 4);
      assert.equal(harness.getChart().indicators.length, 1);
      assert.equal(harness.getChart().indicators[0].id, 'ema');
      assert.equal(harness.getChart().indicators[0].period, 50);
      assert.equal(harness.getChart().indicators[0].color, '#F59E0B');

      // VerifiedState included in actionResults + actionLedger
      const modRes = res.combinedResults.find((r) => r.id === 'call_mod_ema');
      assert.ok(modRes?.verifiedState);
      const ledgerEma = res.liveLedger.find((l) => l.actionId === 'call_mod_ema');
      assert.ok(ledgerEma?.actualResult?.verifiedState);

      // Every tool result delivered had concrete chartState + status
      assert.ok(seenResultPayloads.some((p) => p.status === 'inspected'));
      assert.ok(seenResultPayloads.some((p) => p.status === 'applied' && p.ok === true));
    });
  });

  it('5: failed action triggers model recovery via verified ok=false tool result without aborting loop', async () => {
    const harness = makeChartHarness();
    let streamTurn = 0;

    const handler = createAiChatHandler({
      createGeminiClient: () => ({
        interactions: {
          create: async () => {
            const turn = streamTurn++;
            async function* gen(): AsyncIterable<InteractionsStreamEventLike> {
              if (turn === 0) {
                // Deliberately tries to modify an indicator that does not exist yet
                yield {
                  event_type: 'step.start',
                  step: {
                    type: 'function_call',
                    id: 'call_fail_mod',
                    name: 'modify_indicator',
                    arguments: { indicatorId: 'ema', period: 50 },
                  },
                };
              } else if (turn === 1) {
                // Model sees ok=false in function_result and recovers by adding EMA(50)
                yield {
                  event_type: 'step.start',
                  step: {
                    type: 'function_call',
                    id: 'call_recover_add',
                    name: 'add_indicator',
                    arguments: { indicatorId: 'ema', period: 50 },
                  },
                };
              } else {
                yield {
                  event_type: 'step.delta',
                  delta: { type: 'text', text: 'EMA(50) was missing so I added it cleanly.' },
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

    await withLiveServer(handler, async (_url, bridgedFetch) => {
      const mem = makeHarnessMemory(harness.getChart());
      const res = await runIterativeAiTurn({
        prompt: 'Change EMA to 50.',
        requestedModel: 'gemini-flash-latest',
        history: [],
        conversationId: 'conv_e2e',
        requestId: 'req_5',
        aMsgId: 'amsg_5',
        initialMemory: mem,
        autoApply: true,
        signal: new AbortController().signal,
        fetchFn: bridgedFetch,
        buildQuantPayload: () => ({ report: {}, telemetry: 'Symbol: BTCUSDT | TF: 1h' }),
        getChart: harness.getChart,
        getBars: harness.getBars,
        getOverlays: harness.getOverlays,
        runActionBatch: harness.runActionBatch,
      });

      assert.equal(res.iterationsExecuted, 3);
      assert.equal(harness.getChart().indicators.length, 1);
      assert.equal(harness.getChart().indicators[0].id, 'ema');
      assert.equal(harness.getChart().indicators[0].period, 50);
      assert.equal(res.combinedResults[0].status, 'failed');
      assert.equal(res.combinedResults[1].status, 'applied');
    });
  });

  it('6 & 7: enforces zero duplicate function_result steps across 3 iterations AND blocks duplicate action re-emission', async () => {
    // Also unit-verify reconcileCanonicalContinuationInput directly with overlapping priorInteractionSteps + toolResults
    const overlapped = reconcileCanonicalContinuationInput({
      priorInteractionSteps: [
        { type: 'function_call', id: 'c1', name: 'add_indicator', arguments: { indicatorId: 'rsi' } },
        { type: 'function_result', call_id: 'c1', name: 'add_indicator', result: '{"ok":true}' },
      ],
      toolResults: [
        {
          callId: 'c1',
          name: 'add_indicator',
          status: 'applied',
          ok: true,
          summary: 'Added RSI',
          result: {},
        },
      ],
    });
    assert.equal(overlapped.deduplicatedCount, 1);
    assert.equal(overlapped.pairing.ok, true);
    assert.equal(overlapped.pairing.duplicateCallResultIds.length, 0);

    const harness = makeChartHarness();
    const seenInputs: Array<Array<InteractionStepPayload>> = [];
    let streamTurn = 0;

    const handler = createAiChatHandler({
      createGeminiClient: () => ({
        interactions: {
          create: async (params: Record<string, unknown>) => {
            if (params.stream === true) {
              seenInputs.push((params.input as Array<InteractionStepPayload>) || []);
            }
            const turn = streamTurn++;
            async function* gen(): AsyncIterable<InteractionsStreamEventLike> {
              if (turn === 0) {
                yield {
                  event_type: 'step.start',
                  step: {
                    type: 'function_call',
                    id: 'dup_c1',
                    name: 'add_indicator',
                    arguments: { indicatorId: 'rsi', period: 14 },
                  },
                };
              } else if (turn === 1) {
                // Model emits duplicate call_id / identical action fingerprint AND a distinct new call
                yield {
                  event_type: 'step.start',
                  index: 0,
                  step: {
                    type: 'function_call',
                    id: 'dup_c1',
                    name: 'add_indicator',
                    arguments: { indicatorId: 'rsi', period: 14 },
                  },
                };
                yield {
                  event_type: 'step.start',
                  index: 1,
                  step: {
                    type: 'function_call',
                    id: 'uniq_c2',
                    name: 'add_drawing',
                    arguments: { tool: 'trend', swingPair: 'latest_two_swing_lows' },
                  },
                };
              } else {
                yield { event_type: 'step.delta', delta: { type: 'text', text: 'Done without duplicates.' } };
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

    await withLiveServer(handler, async (_url, bridgedFetch) => {
      const mem = makeHarnessMemory(harness.getChart());
      await runIterativeAiTurn({
        prompt: 'Add RSI and draw a line connecting those two lows.',
        requestedModel: 'gemini-flash-latest',
        history: [],
        conversationId: 'conv_e2e',
        requestId: 'req_6',
        aMsgId: 'amsg_6',
        initialMemory: mem,
        autoApply: true,
        signal: new AbortController().signal,
        fetchFn: bridgedFetch,
        buildQuantPayload: () => ({ report: {}, telemetry: 'Symbol: BTCUSDT | TF: 1h' }),
        getChart: harness.getChart,
        getBars: harness.getBars,
        getOverlays: harness.getOverlays,
        runActionBatch: harness.runActionBatch,
      });

      assert.equal(harness.getChart().indicators.length, 1, 'RSI must only be added once');
      assert.equal(harness.getChart().drawings.length, 1, 'Swing-lows trendline added once');

      for (const inp of seenInputs) {
        const resultIds = inp
          .filter((s) => s.type === 'function_result')
          .map((s) => String(s.call_id || ''));
        assert.equal(new Set(resultIds).size, resultIds.length, 'must never have duplicate function_result call_ids');
      }
    });
  });

  it('9: halts immediately on awaiting_approval (autoApply=false) and ask_clarification', async () => {
    const harness = makeChartHarness();
    let streamCalls = 0;

    const approvalHandler = createAiChatHandler({
      createGeminiClient: () => ({
        interactions: {
          create: async () => {
            streamCalls++;
            async function* gen(): AsyncIterable<InteractionsStreamEventLike> {
              yield {
                event_type: 'step.start',
                step: {
                  type: 'function_call',
                  id: 'call_need_ok',
                  name: 'add_indicator',
                  arguments: { indicatorId: 'rsi' },
                },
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

    await withLiveServer(approvalHandler, async (_url, bridgedFetch) => {
      const mem = makeHarnessMemory(harness.getChart());
      const res = await runIterativeAiTurn({
        prompt: 'Add RSI',
        requestedModel: 'gemini-flash-latest',
        history: [],
        conversationId: 'conv_e2e',
        requestId: 'req_9a',
        aMsgId: 'amsg_9a',
        initialMemory: mem,
        autoApply: false,
        signal: new AbortController().signal,
        fetchFn: bridgedFetch,
        buildQuantPayload: () => ({ report: {}, telemetry: 'Symbol: BTCUSDT | TF: 1h' }),
        getChart: harness.getChart,
        getBars: harness.getBars,
        getOverlays: harness.getOverlays,
        runActionBatch: harness.runActionBatch,
      });

      assert.equal(res.iterationsExecuted, 1);
      assert.equal(streamCalls, 1);
      assert.equal(res.combinedResults[0].status, 'awaiting_approval');
      assert.equal(harness.getChart().indicators.length, 0);
    });

    let clarifyStreamCalls = 0;
    const clarifyHandler = createAiChatHandler({
      createGeminiClient: () => ({
        interactions: {
          create: async (params: Record<string, unknown>) => {
            if (params.stream === false) {
              return {
                output_text: JSON.stringify({
                  primaryIntent: 'modify_indicator',
                  targetObjects: ['other one'],
                  ambiguousReferences: ['the other one'],
                  requiresToolCall: true,
                  requiresChartMutation: true,
                  shouldClarify: true,
                  confidence: 0.7,
                  reasoningSummary: 'Ambiguous removal target.',
                }),
              } as never;
            }
            clarifyStreamCalls++;
            async function* gen(): AsyncIterable<InteractionsStreamEventLike> {
              yield {
                event_type: 'step.start',
                step: {
                  type: 'function_call',
                  id: 'call_clarify_1',
                  name: 'ask_clarification',
                  arguments: {
                    question: 'Which moving average would you like removed?',
                    operation: 'remove_indicator',
                    candidates: [{ name: 'EMA (20)', id: 'ema', uid: 'u1' }],
                  },
                },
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

    await withLiveServer(clarifyHandler, async (_url, bridgedFetch) => {
      const mem = makeHarnessMemory(harness.getChart());
      const res = await runIterativeAiTurn({
        prompt: 'Remove the other one.',
        requestedModel: 'gemini-flash-latest',
        history: [],
        conversationId: 'conv_e2e',
        requestId: 'req_9b',
        aMsgId: 'amsg_9b',
        initialMemory: mem,
        autoApply: true,
        signal: new AbortController().signal,
        fetchFn: bridgedFetch,
        buildQuantPayload: () => ({ report: {}, telemetry: 'Symbol: BTCUSDT | TF: 1h' }),
        getChart: harness.getChart,
        getBars: harness.getBars,
        getOverlays: harness.getOverlays,
        runActionBatch: harness.runActionBatch,
      });

      assert.equal(res.iterationsExecuted, 1);
      assert.equal(clarifyStreamCalls, 1);
      assert.ok(res.pendingClarification);
      assert.equal(res.pendingClarification.operation, 'remove_indicator');
    });
  });

  it('10: respects maxIterations cap and reports completed vs remaining work accurately', async () => {
    const harness = makeChartHarness();
    let seq = 0;

    const handler = createAiChatHandler({
      createGeminiClient: () => ({
        interactions: {
          create: async () => {
            const idx = seq++;
            const inds = ['rsi', 'ema', 'macd', 'bb'];
            const targetInd = inds[idx] || 'atr';
            async function* gen(): AsyncIterable<InteractionsStreamEventLike> {
              yield {
                event_type: 'step.start',
                step: {
                  type: 'function_call',
                  id: `cap_call_${idx}`,
                  name: 'add_indicator',
                  arguments: { indicatorId: targetInd },
                },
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
      const mem = makeHarnessMemory(harness.getChart());
      const res = await runIterativeAiTurn({
        prompt: 'Add RSI, EMA, MACD and BB.',
        requestedModel: 'gemini-flash-latest',
        history: [],
        conversationId: 'conv_e2e',
        requestId: 'req_10',
        aMsgId: 'amsg_10',
        initialMemory: mem,
        autoApply: true,
        maxIterations: 2,
        signal: new AbortController().signal,
        fetchFn: bridgedFetch,
        buildQuantPayload: () => ({ report: {}, telemetry: 'Symbol: BTCUSDT | TF: 1h' }),
        getChart: harness.getChart,
        getBars: harness.getBars,
        getOverlays: harness.getOverlays,
        runActionBatch: harness.runActionBatch,
      });

      assert.equal(res.hitMaxIterations, true);
      assert.equal(res.iterationsExecuted, 2);
      assert.equal(harness.getChart().indicators.length, 2);
      assert.ok(res.accumulatedText.includes('Reached the maximum tool iteration limit (2)'));
      assert.ok(res.accumulatedText.includes('Completed & verified:'));
      assert.ok(res.accumulatedText.includes('Remaining / unresolved:'));
    });
  });

  it('11 & 12: isolates memory across conversation switches and resolves persisted clarification after reload', () => {
    const harness = makeChartHarness([
      { uid: 'u_ema20', id: 'ema', period: 20, color: '#2EC4B6', width: 1.5, visible: true },
      { uid: 'u_ema50', id: 'ema', period: 50, color: '#F59E0B', width: 1.5, visible: true },
    ]);

    const memA = {
      ...createEmptyConversationMemory('conv_A', { symbol: 'BTCUSDT', tf: '1h' }),
      chartRefs: { lastIndicatorUid: 'u_ema20', lastIndicatorId: 'ema' },
      pendingClarification: {
        id: 'clar_A',
        conversationId: 'conv_A',
        originalInstruction: 'remove ema',
        question: 'Which EMA would you like to remove?',
        operation: 'remove_indicator' as const,
        candidates: [
          { uid: 'u_ema20', id: 'ema', name: 'EMA (20)', period: 20 },
          { uid: 'u_ema50', id: 'ema', name: 'EMA (50)', period: 50 },
        ],
        createdAtMs: Date.now(),
        chartContext: { symbol: 'BTCUSDT', timeframe: '1h' },
      },
    };
    const memB = createEmptyConversationMemory('conv_B', { symbol: 'BTCUSDT', tf: '1h' });

    const convA: AiConversation = {
      id: 'conv_A',
      title: 'BTCUSDT (1h) A',
      symbol: 'BTCUSDT',
      updatedAt: '09:00',
      messages: [],
      memory: memA,
    };
    const convB: AiConversation = {
      id: 'conv_B',
      title: 'BTCUSDT (1h) B',
      symbol: 'BTCUSDT',
      updatedAt: '09:01',
      messages: [],
      memory: memB,
    };

    const storageMap = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storageMap.set(k, v);
      },
      removeItem: (k: string) => {
        storageMap.delete(k);
      },
    };

    saveConversationsToStorage([convA, convB], fakeStorage);
    const hydrated = loadConversationsFromStorage('BTCUSDT', '1h', fakeStorage);
    assert.equal(hydrated.length, 2);

    const reloadedA = hydrated.find((c) => c.id === 'conv_A');
    const reloadedB = hydrated.find((c) => c.id === 'conv_B');
    assert.ok(reloadedA?.memory?.pendingClarification);
    assert.equal(reloadedB?.memory?.pendingClarification, null, 'Thread B must have zero leaked clarification');
    assert.equal(reloadedB?.memory?.chartRefs.lastIndicatorUid, undefined, 'Thread B must have zero leaked refs');

    // Follow-up in Thread B must NOT accidentally trigger Thread A's pending clarification
    const bFollow = resolveFollowUpWithMemory('2', reloadedB.memory, harness.getChart());
    assert.equal(bFollow.kind, 'none');

    // Reloaded Thread A resolves numeric selection "2" cleanly to EMA (50)
    const aFollow = resolveFollowUpWithMemory('2', reloadedA.memory, harness.getChart());
    assert.equal(aFollow.kind, 'action');
    if (aFollow.kind === 'action') {
      assert.equal(aFollow.action.type, 'remove_indicator');
      assert.equal(aFollow.action.uid, 'u_ema50');
    }
  });

  it('13, 14 & 15: runs Gemini structured interpretation in production createAiChatHandler for NLU commands, blocks mutations on read-only questions, and preserves telemetry', async () => {
    const harness = makeChartHarness([
      { uid: 'u_rsi_init', id: 'rsi', period: 14, color: '#2EC4B6', width: 1.5, visible: true },
    ]);

    const structuredCalls: Array<{ model: string; hasSchema: boolean; promptText: string }> = [];
    const seenToolSets: Array<{ prompt: string; toolNames: string[] }> = [];

    const handler = createAiChatHandler({
      createGeminiClient: () => ({
        interactions: {
          create: async (params: Record<string, unknown>) => {
            const inputArr = (params.input as Array<InteractionStepPayload>) || [];
            const lastUser = [...inputArr].reverse().find((s) => s.type === 'user_input');
            const contentList = Array.isArray(lastUser?.content) ? (lastUser.content as Array<{ text?: string }>) : [];
            const pText = String(contentList[0]?.text || '');

            if (params.stream === false) {
              structuredCalls.push({
                model: String(params.model || ''),
                hasSchema: Boolean(params.response_format),
                promptText: pText,
              });
              if (/recommend|weaker/i.test(pText)) {
                return {
                  output_text: JSON.stringify({
                    primaryIntent: 'analyze',
                    targetObjects: ['rsi'],
                    ambiguousReferences: [],
                    requiresToolCall: false,
                    requiresChartMutation: false,
                    shouldClarify: false,
                    confidence: 0.95,
                    reasoningSummary: 'Advisory analysis question; read-only.',
                  }),
                } as never;
              }
              return {
                output_text: JSON.stringify({
                  primaryIntent: 'modify_indicator',
                  targetObjects: ['sma'],
                  ambiguousReferences: [],
                  requiresToolCall: true,
                  requiresChartMutation: true,
                  shouldClarify: false,
                  confidence: 0.92,
                  reasoningSummary: 'Conversational command to update chart indicators.',
                }),
              } as never;
            }

            const toolsList = Array.isArray(params.tools)
              ? (params.tools as Array<{ name?: string }>).map((t) => String(t.name || ''))
              : [];
            seenToolSets.push({ prompt: pText, toolNames: toolsList });

            async function* gen(): AsyncIterable<InteractionsStreamEventLike> {
              if (/recommend|weaker/i.test(pText)) {
                // Even if rogue model attempts to emit add_indicator during a read-only question, server must block it!
                yield {
                  event_type: 'step.start',
                  index: 0,
                  step: {
                    type: 'function_call',
                    id: 'rogue_mut_1',
                    name: 'add_indicator',
                    arguments: { indicatorId: 'macd' },
                  },
                };
                yield {
                  event_type: 'step.delta',
                  delta: { type: 'text', text: 'Based on observed BTCUSDT price action, momentum is cooling.' },
                };
              } else {
                yield {
                  event_type: 'step.start',
                  index: 0,
                  step: {
                    type: 'function_call',
                    id: 'nlu_sma_200',
                    name: 'add_indicator',
                    arguments: { indicatorId: 'sma', period: 200 },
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

    await withLiveServer(handler, async (_url, bridgedFetch) => {
      // A) Read-only recommendation question ("What would you recommend adding to this chart?")
      const qMetas: Array<{ intent?: string; toolMode?: string; usedStructuredInterpreter?: boolean }> = [];
      const memQ1 = makeHarnessMemory(harness.getChart());
      const qRes = await runIterativeAiTurn({
        prompt: 'What would you recommend adding to this chart?',
        requestedModel: 'gemini-flash-latest',
        history: [],
        conversationId: 'conv_q1',
        requestId: 'req_14a',
        aMsgId: 'amsg_14a',
        initialMemory: memQ1,
        autoApply: true,
        maxIterations: 2,
        signal: new AbortController().signal,
        fetchFn: bridgedFetch,
        buildQuantPayload: () => ({ report: {}, telemetry: 'Symbol: BTCUSDT | TF: 1h' }),
        getChart: harness.getChart,
        getBars: harness.getBars,
        getOverlays: harness.getOverlays,
        runActionBatch: harness.runActionBatch,
        onMeta: (m) => {
          qMetas.push(m);
        },
      });

      assert.ok(structuredCalls.length >= 1, 'Structured Gemini interpreter MUST run inside createAiChatHandler');
      assert.equal(structuredCalls[0].model, 'gemini-flash-latest');
      assert.equal(structuredCalls[0].hasSchema, true);
      assert.equal(qMetas[0]?.toolMode, 'readonly_tools');
      assert.equal(qMetas[0]?.usedStructuredInterpreter, true);
      assert.equal(qMetas.every((m) => m.toolMode === 'readonly_tools'), true);
      assert.equal(seenToolSets[0].toolNames.includes('inspect_chart_state'), true);
      assert.equal(seenToolSets[0].toolNames.includes('query_knowledge_centre'), true);
      assert.equal(seenToolSets[0].toolNames.includes('add_indicator'), false, 'Read-only question must NEVER expose mutation tools');
      assert.equal(seenToolSets[0].toolNames.includes('clear_drawings'), false, 'Read-only question must NEVER expose mutation tools');
      assert.equal(seenToolSets[0].toolNames.includes('remove_indicator'), false, 'Read-only question must NEVER expose mutation tools');
      assert.equal(harness.getChart().indicators.length, 1, 'Read-only question must NEVER mutate chart indicators');
      assert.ok(qRes.combinedResults.some((r) => r.status === 'failed' && /blocked on read-only/i.test(r.message)));

      // B) Second read-only diagnostic question ("Why is this setup looking weaker?")
      const q2Res = await runIterativeAiTurn({
        prompt: 'Why is this setup looking weaker?',
        requestedModel: 'gemini-flash-latest',
        history: [],
        conversationId: 'conv_q2',
        requestId: 'req_14b',
        aMsgId: 'amsg_14b',
        initialMemory: makeHarnessMemory(harness.getChart()),
        autoApply: true,
        maxIterations: 2,
        signal: new AbortController().signal,
        fetchFn: bridgedFetch,
        buildQuantPayload: () => ({ report: {}, telemetry: 'Symbol: BTCUSDT | TF: 1h' }),
        getChart: harness.getChart,
        getBars: harness.getBars,
        getOverlays: harness.getOverlays,
        runActionBatch: harness.runActionBatch,
      });
      assert.equal(harness.getChart().indicators.length, 1);
      assert.ok(q2Res.accumulatedText.includes('momentum is cooling'));

      // C) Natural conversational command ("Let's add the 200 moving average as well.")
      const nluCmd = await runIterativeAiTurn({
        prompt: "Let's add the 200 moving average as well.",
        requestedModel: 'gemini-flash-latest',
        history: [],
        conversationId: 'conv_cmd',
        requestId: 'req_13a',
        aMsgId: 'amsg_13a',
        initialMemory: makeHarnessMemory(harness.getChart()),
        autoApply: true,
        maxIterations: 2,
        signal: new AbortController().signal,
        fetchFn: bridgedFetch,
        buildQuantPayload: () => ({ report: {}, telemetry: 'Symbol: BTCUSDT | TF: 1h' }),
        getChart: harness.getChart,
        getBars: harness.getBars,
        getOverlays: harness.getOverlays,
        runActionBatch: harness.runActionBatch,
      });

      assert.equal(harness.getChart().indicators.length, 2);
      assert.equal(harness.getChart().indicators[1].id, 'sma');
      assert.equal(harness.getChart().indicators[1].period, 200);
      assert.ok(nluCmd.combinedResults.some((r) => r.status === 'applied'));
    });

    // Verify canonical ledger entry carries verifiedState
    const sampleLedger = createActionLedgerEntry({
      requestId: 'req_led',
      conversationId: 'conv_cmd',
      actionId: 'act_led_1',
      modelUsed: 'gemini-flash-latest',
      toolName: 'add_indicator',
      chart: harness.getChart(),
      rawPayload: { type: 'add_indicator', indicatorId: 'sma', period: 200 },
      result: {
        id: 'act_led_1',
        label: 'Add SMA(200)',
        status: 'applied',
        message: 'Added SMA(200).',
        verifiedState: { kind: 'indicator', indicator: { id: 'sma', period: 200 } },
      },
    });
    assert.ok(sampleLedger.actualResult?.verifiedState);
    const updatedMem = recordExecutionInMemory(makeHarnessMemory(harness.getChart()), {
      actionId: 'act_led_1',
      fingerprint: 'add_indicator:sma',
      toolName: 'add_indicator',
      status: 'applied',
      summary: 'Added SMA(200).',
      rawAction: { type: 'add_indicator', indicatorId: 'sma', period: 200 },
      updatedRefs: { lastIndicatorId: 'sma', lastIndicatorUid: harness.getChart().indicators[1].uid },
      chartAfter: harness.getChart(),
    });
    assert.equal(updatedMem.completedActionIds.includes('act_led_1'), true);
  });
});

describe('MEVO AI Batch 2.2 — Function-Call Protocol Integrity, Error Recovery & Safety', () => {
  it('B2.2-1: read-only advisory question rejects add_indicator, records original call, pairs error result, continues read-only, and grounds final answer', async () => {
    const harness = makeChartHarness([
      { uid: 'u_base_rsi', id: 'rsi', period: 14, color: '#2EC4B6', width: 1.5, visible: true },
    ]);
    const capturedStreamCalls: CapturedGeminiCreate[] = [];
    let streamTurn = 0;

    const handler = createAiChatHandler({
      createGeminiClient: () => ({
        interactions: {
          create: async (params: Record<string, unknown>) => {
            if (params.stream === false) {
              // Simulate Gemini returning a contradictory read-only + mutation output
              return {
                output_text: JSON.stringify({
                  primaryIntent: 'analyze',
                  requiresChartMutation: true,
                  requiresToolCall: true,
                  shouldClarify: false,
                  ambiguousReferences: [],
                  targetObjects: ['atr'],
                  requestedOperations: ['add'],
                  confidence: 0.91,
                  reasoningSummary: 'User asks for indicator recommendation.',
                }),
              } as never;
            }
            const input = Array.isArray(params.input) ? (params.input as Array<InteractionStepPayload>) : [];
            const tools = Array.isArray(params.tools) ? (params.tools as Array<{ name?: string }>) : [];
            capturedStreamCalls.push({
              model: String(params.model || ''),
              stream: true,
              input,
              tools,
              system_instruction: typeof params.system_instruction === 'string' ? params.system_instruction : undefined,
            });
            const turn = streamTurn++;
            async function* gen(): AsyncIterable<InteractionsStreamEventLike> {
              if (turn === 0) {
                yield {
                  event_type: 'step.start',
                  step: { type: 'thought', thought_signature: 'sig_ro_0' },
                };
                yield {
                  event_type: 'step.start',
                  index: 0,
                  step: {
                    type: 'function_call',
                    id: 'ro_rogue_add_1',
                    name: 'add_indicator',
                    arguments: { indicatorId: 'atr', period: 14 },
                    thought_signature: 'sig_ro_fc_1',
                  },
                };
              } else {
                yield {
                  event_type: 'step.delta',
                  delta: {
                    type: 'text',
                    text: 'Recommendation (read-only): consider adding ATR(14) to gauge volatility; no indicator was added.',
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

    await withLiveServer(handler, async (_url, bridgedFetch) => {
      const metas: Array<{
        toolMode?: string;
        interpreterSource?: string;
        usedStructuredInterpreter?: boolean;
        interpreterConsistencyAdjusted?: boolean;
      }> = [];
      const res = await runIterativeAiTurn({
        prompt: 'What would you recommend adding to this chart?',
        requestedModel: 'gemini-flash-latest',
        history: [],
        conversationId: 'conv_b22_ro',
        requestId: 'req_b22_ro',
        aMsgId: 'amsg_b22_ro',
        initialMemory: makeHarnessMemory(harness.getChart()),
        autoApply: true,
        maxIterations: 3,
        signal: new AbortController().signal,
        fetchFn: bridgedFetch,
        buildQuantPayload: () => ({ report: {}, telemetry: 'Symbol: BTCUSDT | TF: 1h' }),
        getChart: harness.getChart,
        getBars: harness.getBars,
        getOverlays: harness.getOverlays,
        runActionBatch: harness.runActionBatch,
        onMeta: (m) => metas.push(m),
      });

      // Read-only enforced on EVERY iteration
      assert.equal(capturedStreamCalls.length, 2);
      const roNames0 = capturedStreamCalls[0].tools?.map((t) => t.name) ?? [];
      const roNames1 = capturedStreamCalls[1].tools?.map((t) => t.name) ?? [];
      assert.equal(roNames0.includes('inspect_chart_state'), true);
      assert.equal(roNames0.includes('query_knowledge_centre'), true);
      assert.equal(roNames0.includes('add_indicator'), false);
      assert.equal(roNames0.includes('remove_indicator'), false);
      assert.equal(roNames1.includes('inspect_chart_state'), true);
      assert.equal(roNames1.includes('query_knowledge_centre'), true);
      assert.equal(roNames1.includes('add_indicator'), false);
      assert.equal(roNames1.includes('remove_indicator'), false);
      assert.equal(metas.every((m) => m.toolMode === 'readonly_tools'), true);
      assert.equal(metas[0]?.interpreterSource, 'gemini_structured');
      assert.equal(metas[0]?.usedStructuredInterpreter, true);
      assert.equal(metas[0]?.interpreterConsistencyAdjusted, true);

      // Chart completely unchanged
      assert.equal(harness.getChart().indicators.length, 1);
      assert.equal(harness.getChart().indicators[0].id, 'rsi');

      // Continuation request has valid 1:1 pairing, preserved thought_signature, and paired failure result
      const turn1Input = capturedStreamCalls[1].input;
      const pairing = validateCallResultPairing(turn1Input);
      assert.equal(pairing.ok, true, `Expected valid pairing, got ${JSON.stringify(pairing)}`);
      assert.equal(pairing.pairedCount, 1);
      const fc = turn1Input.find((s) => s.type === 'function_call' && s.id === 'ro_rogue_add_1');
      const fr = turn1Input.find((s) => s.type === 'function_result' && s.call_id === 'ro_rogue_add_1');
      assert.ok(fc, 'Original rejected function_call MUST be recorded');
      assert.equal(fc?.name, 'add_indicator');
      assert.equal(fc?.thought_signature, 'sig_ro_fc_1');
      assert.ok(fr, 'Paired failure function_result MUST be returned');
      const parsedResult = JSON.parse(String(fr?.result || '{}')) as { ok?: boolean; status?: string };
      assert.equal(parsedResult.ok, false);
      assert.equal(parsedResult.status, 'failed');

      // Turn 1 receives continuation instruction and delivers grounded read-only explanation
      assert.match(capturedStreamCalls[1].system_instruction || '', /TOOL-RESULT CONTINUATION/i);
      assert.match(res.accumulatedText, /no indicator was added/i);
      assert.equal(res.hadHttpOrStreamError, false);
    });
  });

  it('B2.2-2 & 3: records malformed raw arguments and unsupported tool names before rejection and pairs error results cleanly', async () => {
    const harness = makeChartHarness();
    const capturedStreamCalls: CapturedGeminiCreate[] = [];
    let streamTurn = 0;

    const handler = createAiChatHandler({
      createGeminiClient: () => ({
        interactions: {
          create: async (params: Record<string, unknown>) => {
            if (params.stream === true) {
              capturedStreamCalls.push({
                model: String(params.model || ''),
                stream: true,
                input: (params.input as Array<InteractionStepPayload>) || [],
              });
            }
            const turn = streamTurn++;
            async function* gen(): AsyncIterable<InteractionsStreamEventLike> {
              if (turn === 0) {
                // Malformed JSON arguments streamed as raw delta chunk
                yield {
                  event_type: 'step.start',
                  index: 0,
                  step: {
                    type: 'function_call',
                    id: 'fc_malformed_json',
                    name: 'add_indicator',
                  },
                };
                yield {
                  event_type: 'step.delta',
                  index: 0,
                  delta: { type: 'arguments_delta', arguments: '{indicatorId: broken_json' },
                };
                yield { event_type: 'step.stop', index: 0 };

                // Non-object initial arguments (array)
                yield {
                  event_type: 'step.start',
                  index: 1,
                  step: {
                    type: 'function_call',
                    id: 'fc_non_obj',
                    name: 'add_indicator',
                    arguments: ['rsi', 14] as unknown as Record<string, unknown>,
                  },
                };
                yield { event_type: 'step.stop', index: 1 };

                // Unsupported tool name
                yield {
                  event_type: 'step.start',
                  index: 2,
                  step: {
                    type: 'function_call',
                    id: 'fc_unsupported',
                    name: 'delete_user_account',
                    arguments: { confirm: true },
                  },
                };
                yield { event_type: 'step.stop', index: 2 };
              } else {
                yield {
                  event_type: 'step.delta',
                  delta: { type: 'text', text: 'All three invalid tool calls were rejected safely.' },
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

    await withLiveServer(handler, async (_url, bridgedFetch) => {
      const res = await runIterativeAiTurn({
        prompt: 'Add RSI to the chart',
        requestedModel: 'gemini-flash-latest',
        history: [],
        conversationId: 'conv_b22_bad',
        requestId: 'req_b22_bad',
        aMsgId: 'amsg_b22_bad',
        initialMemory: makeHarnessMemory(harness.getChart()),
        autoApply: true,
        maxIterations: 3,
        signal: new AbortController().signal,
        fetchFn: bridgedFetch,
        buildQuantPayload: () => ({ report: {}, telemetry: 'Symbol: BTCUSDT | TF: 1h' }),
        getChart: harness.getChart,
        getBars: harness.getBars,
        getOverlays: harness.getOverlays,
        runActionBatch: harness.runActionBatch,
      });

      assert.equal(harness.getChart().indicators.length, 0);
      assert.equal(capturedStreamCalls.length, 2);
      const turn1Input = capturedStreamCalls[1].input;
      const pairing = validateCallResultPairing(turn1Input);
      assert.equal(pairing.ok, true, `Expected valid pairing, got ${JSON.stringify(pairing)}`);
      assert.equal(pairing.pairedCount, 3);

      const malCall = turn1Input.find((s) => s.type === 'function_call' && s.id === 'fc_malformed_json');
      assert.equal(malCall?.arguments, '{indicatorId: broken_json', 'Raw malformed JSON string must be preserved');

      const arrCall = turn1Input.find((s) => s.type === 'function_call' && s.id === 'fc_non_obj');
      assert.deepEqual(arrCall?.arguments, ['rsi', 14], 'Raw non-object arguments must be preserved');

      const unsupCall = turn1Input.find((s) => s.type === 'function_call' && s.id === 'fc_unsupported');
      assert.equal(unsupCall?.name, 'delete_user_account');
      assert.equal(res.combinedResults.filter((r) => r.status === 'failed').length, 3);
      assert.match(res.accumulatedText, /rejected safely/i);
    });
  });

  it('B2.2-4, 5, 6, 7 & 8: authoritatively blocks orphan results, duplicate call IDs, duplicate result IDs, and ordering errors before calling Gemini', async () => {
    let providerCalls = 0;
    const handler = createAiChatHandler({
      createGeminiClient: () => ({
        interactions: {
          create: async () => {
            providerCalls++;
            async function* gen(): AsyncIterable<InteractionsStreamEventLike> {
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

    await withLiveServer(handler, async (baseUrl) => {
      // A) Orphan function_result in toolResults with no matching function_call
      const orphanRes = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Continue after tool',
          priorInteractionSteps: [],
          toolResults: [
            {
              callId: 'orphan_1',
              name: 'add_indicator',
              status: 'failed',
              ok: false,
              summary: 'Orphan error',
              result: {},
            },
          ],
          completedActionIds: ['already_done_1'],
        }),
      });
      assert.equal(orphanRes.status, 400);
      const orphanBody = (await orphanRes.json()) as { code?: string; pairing?: { orphanResultCallIds?: string[] }; preservedCompletedActionIds?: string[] };
      assert.equal(orphanBody.code, 'INVALID_TOOL_PAIRING');
      assert.deepEqual(orphanBody.pairing?.orphanResultCallIds, ['orphan_1']);
      assert.deepEqual(orphanBody.preservedCompletedActionIds, ['already_done_1']);

      // B) Duplicate function_call IDs in priorInteractionSteps
      const dupCallRes = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Continue',
          priorInteractionSteps: [
            { type: 'function_call', id: 'dup_call', name: 'add_indicator', arguments: { indicatorId: 'rsi' } },
            { type: 'function_call', id: 'dup_call', name: 'add_indicator', arguments: { indicatorId: 'ema' } },
            { type: 'function_result', call_id: 'dup_call', name: 'add_indicator', result: '{"ok":true}' },
          ],
        }),
      });
      assert.equal(dupCallRes.status, 400);
      const dupCallBody = (await dupCallRes.json()) as { code?: string; pairing?: { duplicateCallIds?: string[] } };
      assert.equal(dupCallBody.code, 'INVALID_TOOL_PAIRING');
      assert.deepEqual(dupCallBody.pairing?.duplicateCallIds, ['dup_call']);

      // C) Duplicate function_result IDs inside toolResults array
      const dupToolRes = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Continue',
          priorInteractionSteps: [
            { type: 'function_call', id: 'c_dup', name: 'add_indicator', arguments: { indicatorId: 'rsi' } },
          ],
          toolResults: [
            { callId: 'c_dup', name: 'add_indicator', status: 'applied', ok: true, summary: '1', result: {} },
            { callId: 'c_dup', name: 'add_indicator', status: 'applied', ok: true, summary: '2', result: {} },
          ],
        }),
      });
      assert.equal(dupToolRes.status, 400);

      // D) Duplicate function_result IDs inside priorInteractionSteps
      const dupPriorRes = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Continue',
          priorInteractionSteps: [
            { type: 'function_call', id: 'c_dup2', name: 'add_indicator', arguments: { indicatorId: 'rsi' } },
            { type: 'function_result', call_id: 'c_dup2', name: 'add_indicator', result: '{"ok":true}' },
            { type: 'function_result', call_id: 'c_dup2', name: 'add_indicator', result: '{"ok":true}' },
          ],
        }),
      });
      assert.equal(dupPriorRes.status, 400);
      const dupPriorBody = (await dupPriorRes.json()) as { pairing?: { duplicateCallResultIds?: string[] } };
      assert.deepEqual(dupPriorBody.pairing?.duplicateCallResultIds, ['c_dup2']);

      // E) Ordering error: function_result before matching function_call
      const orderRes = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Continue',
          priorInteractionSteps: [
            { type: 'function_result', call_id: 'c_ord', name: 'add_indicator', result: '{"ok":true}' },
            { type: 'function_call', id: 'c_ord', name: 'add_indicator', arguments: { indicatorId: 'rsi' } },
          ],
        }),
      });
      assert.equal(orderRes.status, 400);
      const orderBody = (await orderRes.json()) as { pairing?: { orderingErrors?: string[] } };
      assert.ok((orderBody.pairing?.orderingErrors?.length ?? 0) > 0);

      // F) Missing function_result for a completed function_call
      const missingRes = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Continue',
          priorInteractionSteps: [
            { type: 'function_call', id: 'c_miss', name: 'add_indicator', arguments: { indicatorId: 'rsi' } },
          ],
        }),
      });
      assert.equal(missingRes.status, 400);
      const missingBody = (await missingRes.json()) as { pairing?: { missingResultCallIds?: string[] } };
      assert.deepEqual(missingBody.pairing?.missingResultCallIds, ['c_miss']);

      assert.equal(providerCalls, 0, 'Gemini provider MUST NEVER be called on invalid pairing');
    });
  });

  it('B2.2-12: client orchestrator halts safely on missing function_call record while preserving successfully executed chart actions', async () => {
    const harness = makeChartHarness();
    let fetchCalls = 0;
    const streamErrors: Array<{ message: string; anyApplied: boolean; appliedCount: number }> = [];

    const mockFetch: typeof fetch = async () => {
      fetchCalls++;
      const sse = [
        `data: ${JSON.stringify({ type: 'meta', intent: 'chart_action', toolMode: 'native_tools', routedModelId: 'gemini-flash-latest' })}`,
        `data: ${JSON.stringify({ type: 'action', id: 'ok_act_1', toolName: 'add_indicator', payload: { type: 'add_indicator', indicatorId: 'rsi', period: 14 } })}`,
        `data: ${JSON.stringify({ type: 'action_error', id: 'missing_fc_err', toolName: 'add_indicator', error: 'Broken call without recorded step' })}`,
        // Intentionally omit `missing_fc_err` from turn_steps to simulate a missing function_call record
        `data: ${JSON.stringify({ type: 'turn_steps', steps: [{ type: 'function_call', id: 'ok_act_1', name: 'add_indicator', arguments: { indicatorId: 'rsi', period: 14 } }] })}`,
        `data: ${JSON.stringify({ type: 'done', modelUsed: 'gemini-flash-latest' })}`,
        '',
      ].join('\n\n');
      return new Response(sse, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    };

    const res = await runIterativeAiTurn({
      prompt: 'Add RSI and EMA',
      requestedModel: 'gemini-flash-latest',
      history: [],
      conversationId: 'conv_b22_missing_fc',
      requestId: 'req_b22_missing_fc',
      aMsgId: 'amsg_b22_missing_fc',
      initialMemory: makeHarnessMemory(harness.getChart()),
      autoApply: true,
      signal: new AbortController().signal,
      fetchFn: mockFetch,
      buildQuantPayload: () => ({ report: {}, telemetry: 'Symbol: BTCUSDT | TF: 1h' }),
      getChart: harness.getChart,
      getBars: harness.getBars,
      getOverlays: harness.getOverlays,
      runActionBatch: harness.runActionBatch,
      onStreamError: (e) => streamErrors.push(e),
    });

    assert.equal(fetchCalls, 1, 'Orchestrator must NOT send an orphan continuation request');
    assert.equal(res.hadHttpOrStreamError, true);
    assert.equal(harness.getChart().indicators.length, 1, 'Executed RSI action MUST be preserved');
    assert.equal(streamErrors.length, 1);
    assert.equal(streamErrors[0].anyApplied, true);
    assert.equal(streamErrors[0].appliedCount, 1);
    assert.match(streamErrors[0].message, /orphan function_result/i);
  });

  it('B2.2-13: skips duplicate fingerprint under new callId with paired ok=true result and never re-executes chart mutation', async () => {
    const harness = makeChartHarness();
    let streamTurn = 0;
    const seenInputs: Array<Array<InteractionStepPayload>> = [];

    const handler = createAiChatHandler({
      createGeminiClient: () => ({
        interactions: {
          create: async (params: Record<string, unknown>) => {
            if (params.stream === true) {
              seenInputs.push((params.input as Array<InteractionStepPayload>) || []);
            }
            const turn = streamTurn++;
            async function* gen(): AsyncIterable<InteractionsStreamEventLike> {
              if (turn === 0) {
                yield {
                  event_type: 'step.start',
                  index: 0,
                  step: {
                    type: 'function_call',
                    id: 'fp_first',
                    name: 'add_indicator',
                    arguments: { indicatorId: 'rsi', period: 14 },
                  },
                };
              } else if (turn === 1) {
                // New call ID, identical action fingerprint
                yield {
                  event_type: 'step.start',
                  index: 0,
                  step: {
                    type: 'function_call',
                    id: 'fp_second_new_id',
                    name: 'add_indicator',
                    arguments: { indicatorId: 'rsi', period: 14 },
                  },
                };
              } else {
                yield { event_type: 'step.delta', delta: { type: 'text', text: 'RSI(14) is active once.' } };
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

    await withLiveServer(handler, async (_url, bridgedFetch) => {
      const res = await runIterativeAiTurn({
        prompt: 'Add RSI 14',
        requestedModel: 'gemini-flash-latest',
        history: [],
        conversationId: 'conv_b22_fp',
        requestId: 'req_b22_fp',
        aMsgId: 'amsg_b22_fp',
        initialMemory: makeHarnessMemory(harness.getChart()),
        autoApply: true,
        maxIterations: 4,
        signal: new AbortController().signal,
        fetchFn: bridgedFetch,
        buildQuantPayload: () => ({ report: {}, telemetry: 'Symbol: BTCUSDT | TF: 1h' }),
        getChart: harness.getChart,
        getBars: harness.getBars,
        getOverlays: harness.getOverlays,
        runActionBatch: harness.runActionBatch,
      });

      assert.equal(harness.getChart().indicators.length, 1);
      assert.equal(res.iterationsExecuted, 3);
      assert.equal(validateCallResultPairing(seenInputs[2]).ok, true);
      assert.equal(validateCallResultPairing(seenInputs[2]).pairedCount, 2);
    });
  });

  it('B2.2-14 & 16: enforces semantic consistency rules and accurately reports deterministic fallback on failures or contradictions', async () => {
    // 1. Contradictory mutation intent with both flags false is rejected
    assert.equal(
      validateSemanticInterpretation({
        primaryIntent: 'chart_action',
        requiresChartMutation: false,
        requiresToolCall: false,
        shouldClarify: false,
        targetObjects: ['rsi'],
        requestedOperations: ['add'],
        confidence: 0.9,
        reasoningSummary: 'Bad combo',
      }),
      null
    );

    // 2. Mutation with requiresToolCall=false (not clarifying) is rejected
    assert.equal(
      validateSemanticInterpretation({
        primaryIntent: 'modify_indicator',
        requiresChartMutation: true,
        requiresToolCall: false,
        shouldClarify: false,
        targetObjects: ['ema'],
        requestedOperations: ['modify'],
        confidence: 0.9,
        reasoningSummary: 'Missing tool call',
      }),
      null
    );

    // 3. explain/analyze always forced read-only
    const analyzed = validateSemanticConsistency({
      primaryIntent: 'analyze',
      requiresChartMutation: true,
      requiresToolCall: true,
      shouldClarify: false,
      ambiguousReferences: [],
      targetObjects: ['rsi'],
      requestedOperations: ['add'],
      confidence: 0.9,
      reasoningSummary: 'Analyze BTC',
    });
    assert.equal(analyzed.ok, false);
    assert.equal(analyzed.resolved.requiresChartMutation, false);
    assert.equal(analyzed.resolved.requiresToolCall, false);

    // 4. shouldClarify forces requiresChartMutation=false
    const clarified = validateSemanticConsistency({
      primaryIntent: 'modify_indicator',
      requiresChartMutation: true,
      requiresToolCall: true,
      shouldClarify: true,
      ambiguousReferences: ['that line'],
      targetObjects: ['line'],
      requestedOperations: ['modify'],
      confidence: 0.65,
      reasoningSummary: 'Ambiguous line',
    });
    assert.equal(clarified.adjusted, true);
    assert.equal(clarified.resolved.requiresChartMutation, false);

    // 5. Advisory prompt override
    const safety = enforcePromptSafetyOnInterpretation(
      'What would you recommend adding to this chart?',
      {
        primaryIntent: 'chart_action',
        requiresChartMutation: true,
        requiresToolCall: true,
        shouldClarify: false,
        ambiguousReferences: [],
        targetObjects: ['rsi'],
        requestedOperations: ['add'],
        confidence: 0.95,
        reasoningSummary: 'Misclassified advisory question',
      }
    );
    assert.equal(safety.adjusted, true);
    assert.equal(safety.interpretation.primaryIntent, 'analyze');
    assert.equal(safety.interpretation.requiresChartMutation, false);
    assert.equal(safety.interpretation.requiresToolCall, false);

    // 6. Failed Gemini interpreter MUST report deterministic_fallback (never gemini_structured)
    const failedDetail = await interpretWithGeminiStructuredDetailed({
      client: {
        interactions: {
          create: async () => {
            throw new Error('Upstream 503');
          },
        },
      },
      model: 'gemini-flash-latest',
      prompt: 'Would RSI be useful here?',
      chartContext: 'BTCUSDT 1h',
      history: [],
    });
    assert.equal(failedDetail.source, 'deterministic_fallback');
    assert.equal(failedDetail.usedStructuredInterpreter, false);
    assert.match(failedDetail.fallbackReason || '', /Upstream 503/);

    // 7. Contradictory rejected Gemini output also reports deterministic_fallback
    const badComboDetail = await interpretWithGeminiStructuredDetailed({
      client: {
        interactions: {
          create: async () => ({
            output_text: JSON.stringify({
              primaryIntent: 'chart_action',
              requiresChartMutation: true,
              requiresToolCall: false,
              shouldClarify: false,
              targetObjects: ['rsi'],
              requestedOperations: ['add'],
              confidence: 0.9,
              reasoningSummary: 'Contradictory output',
            }),
          }),
        },
      },
      model: 'gemini-flash-latest',
      prompt: "Let's add RSI as well.",
      chartContext: 'BTCUSDT 1h',
      history: [],
    });
    assert.equal(badComboDetail.source, 'deterministic_fallback');
    assert.equal(badComboDetail.usedStructuredInterpreter, false);
    assert.match(badComboDetail.fallbackReason || '', /consistency validation/i);
  });

  it('B2.2-17: buffers and suppresses premature success claims on tool-calling rounds until grounded continuation completes', async () => {
    const harness = makeChartHarness();
    let streamTurn = 0;
    const emittedDeltas: string[] = [];

    const handler = createAiChatHandler({
      createGeminiClient: () => ({
        interactions: {
          create: async () => {
            const turn = streamTurn++;
            async function* gen(): AsyncIterable<InteractionsStreamEventLike> {
              if (turn === 0) {
                yield {
                  event_type: 'step.delta',
                  delta: { type: 'text', text: 'Done! I have added EMA(50) successfully to your chart.' },
                };
                yield {
                  event_type: 'step.start',
                  index: 0,
                  step: {
                    type: 'function_call',
                    id: 'fail_mod_claim',
                    name: 'modify_indicator',
                    arguments: { indicatorId: 'ema', period: 50 },
                  },
                };
              } else {
                yield {
                  event_type: 'step.delta',
                  delta: { type: 'text', text: 'Could not modify EMA(50) because no EMA is currently on the chart.' },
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

    await withLiveServer(handler, async (_url, bridgedFetch) => {
      const res = await runIterativeAiTurn({
        prompt: 'Update EMA to 50',
        requestedModel: 'gemini-flash-latest',
        history: [],
        conversationId: 'conv_b22_claim',
        requestId: 'req_b22_claim',
        aMsgId: 'amsg_b22_claim',
        initialMemory: makeHarnessMemory(harness.getChart()),
        autoApply: true,
        maxIterations: 3,
        signal: new AbortController().signal,
        fetchFn: bridgedFetch,
        buildQuantPayload: () => ({ report: {}, telemetry: 'Symbol: BTCUSDT | TF: 1h' }),
        getChart: harness.getChart,
        getBars: harness.getBars,
        getOverlays: harness.getOverlays,
        runActionBatch: harness.runActionBatch,
        onDeltaText: (txt) => emittedDeltas.push(txt),
      });

      assert.equal(res.iterationsExecuted, 2);
      assert.equal(emittedDeltas.some((d) => /successfully/i.test(d)), false, 'Premature claim must NOT be streamed');
      assert.equal(/Done! I have added EMA/i.test(res.accumulatedText), false);
      assert.match(res.accumulatedText, /Could not modify EMA\(50\)/i);
      assert.equal(res.intermediateModelTexts.length, 1);
      assert.equal(res.suppressedUnverifiedTexts.length, 1);
      assert.equal(res.evaluationRecord.interpreterSource, 'deterministic_fallback');
    });
  });

  it('B2.2-17b: preserves immediate streaming responsiveness for ordinary conversational turns without tools', async () => {
    const harness = makeChartHarness();
    const emittedDeltas: string[] = [];

    const handler = createAiChatHandler({
      createGeminiClient: () => ({
        interactions: {
          create: async () => {
            async function* gen(): AsyncIterable<InteractionsStreamEventLike> {
              yield { event_type: 'step.delta', delta: { type: 'text', text: 'RSI measures ' } };
              yield { event_type: 'step.delta', delta: { type: 'text', text: 'momentum speed.' } };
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
      const res = await runIterativeAiTurn({
        prompt: 'Why is RSI useful?',
        requestedModel: 'gemini-flash-latest',
        history: [],
        conversationId: 'conv_b22_conv',
        requestId: 'req_b22_conv',
        aMsgId: 'amsg_b22_conv',
        initialMemory: makeHarnessMemory(harness.getChart()),
        autoApply: true,
        signal: new AbortController().signal,
        fetchFn: bridgedFetch,
        buildQuantPayload: () => ({ report: {}, telemetry: 'Symbol: BTCUSDT | TF: 1h' }),
        getChart: harness.getChart,
        getBars: harness.getBars,
        getOverlays: harness.getOverlays,
        runActionBatch: harness.runActionBatch,
        onDeltaText: (txt) => emittedDeltas.push(txt),
      });

      assert.equal(res.iterationsExecuted, 1);
      assert.deepEqual(emittedDeltas, ['RSI measures ', 'momentum speed.']);
      assert.equal(res.accumulatedText, 'RSI measures momentum speed.');
    });
  });
});

describe('MEVO AI Batch 2.3 — Enforced Clarification, Ambiguity Resolution & Final AI Execution Safety', () => {
    it('B2.3-01: clarification-only tool allowlist exposes strictly inspect_chart_state and ask_clarification', async () => {
      assert.equal(MEVO_CLARIFICATION_TOOLS.length, 2);
      const names = MEVO_CLARIFICATION_TOOLS.map((t) => t.name).sort();
      assert.deepEqual(names, ['ask_clarification', 'inspect_chart_state']);
      assert.equal(isClarificationAllowedTool('inspect_chart_state'), true);
      assert.equal(isClarificationAllowedTool('ask_clarification'), true);
      assert.equal(isClarificationAllowedTool('add_indicator'), false);
      assert.equal(isClarificationAllowedTool('modify_indicator'), false);
      assert.equal(isClarificationAllowedTool('remove_indicator'), false);
      assert.equal(isClarificationAllowedTool('add_drawing'), false);
      assert.equal(isClarificationAllowedTool('remove_drawing'), false);
      assert.equal(isClarificationAllowedTool('clear_drawings'), false);
    });

    it('B2.3-02: server provides clarification-only tools and blocks Gemini mutation during clarification', async () => {
      const harness = makeChartHarness();
      let capturedTools: unknown;
      let metaEvent: Record<string, unknown> | undefined;

      const handler = createAiChatHandler({
        createGeminiClient: () => ({
          interactions: {
            create: async (req: Record<string, unknown>) => {
              capturedTools = req.tools;
              async function* gen(): AsyncIterable<InteractionsStreamEventLike> {
                // Model illicitly attempts a chart mutation on a clarification turn
                yield {
                  event_type: 'step.start',
                  index: 0,
                  step: {
                    type: 'function_call',
                    id: 'fc_illicit_mutation',
                    name: 'remove_indicator',
                    arguments: { indicatorId: 'rsi' },
                  },
                };
                yield { event_type: 'step.stop', index: 0 };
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
        const res = await runIterativeAiTurn({
          prompt: 'Remove the indicator', // Ambiguous reference -> shouldClarify = true
          requestedModel: 'gemini-flash-latest',
          history: [],
          conversationId: 'conv_b23_clarify',
          requestId: 'req_b23_clarify',
          aMsgId: 'amsg_b23_clarify',
          initialMemory: makeHarnessMemory(harness.getChart()),
          autoApply: true,
          maxIterations: 2,
          signal: new AbortController().signal,
          fetchFn: bridgedFetch,
          buildQuantPayload: () => ({ report: {}, telemetry: 'Symbol: BTCUSDT | TF: 1h' }),
          getChart: harness.getChart,
          getBars: harness.getBars,
          getOverlays: harness.getOverlays,
          runActionBatch: harness.runActionBatch,
          onMeta: (meta) => {
            metaEvent = meta as unknown as Record<string, unknown>;
          },
        });

        // Verification: tools passed to model must strictly be clarification tools
        assert.ok(Array.isArray(capturedTools));
        const toolNames = (capturedTools as Array<{ name: string }>).map((t) => t.name);
        assert.deepEqual(toolNames, ['inspect_chart_state', 'ask_clarification']);
        assert.equal(metaEvent?.toolMode, 'clarification_tools');
        assert.equal(metaEvent?.clarificationOnlyTools, true);

        // Mutation attempt must be rejected and recorded as an action error
        assert.equal(harness.getChart().indicators.length, 0);
        assert.equal(res.combinedResults.some((r) => r.status === 'failed'), true);
        assert.match(res.combinedResults[0].message, /blocked on clarification turn/i);
      });
    });

    it('B2.3-03: server rejection of unauthorized mutations preserves live chart state without changes', async () => {
      const harness = makeChartHarness();
      harness.setChart({
        ...harness.getChart(),
        indicators: [
          { uid: 'ind_ema_20', id: 'ema', period: 20, color: '#3B82F6', width: 1.5, visible: true },
          { uid: 'ind_ema_50', id: 'ema', period: 50, color: '#F59E0B', width: 1.5, visible: true },
        ],
      });

      const handler = createAiChatHandler({
        createGeminiClient: () => ({
          interactions: {
            create: async () => {
              async function* gen(): AsyncIterable<InteractionsStreamEventLike> {
                yield {
                  event_type: 'step.start',
                  index: 0,
                  step: {
                    type: 'function_call',
                    id: 'fc_blocked_add',
                    name: 'add_indicator',
                    arguments: { indicatorId: 'rsi', period: 14 },
                  },
                };
                yield { event_type: 'step.stop', index: 0 };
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
        await runIterativeAiTurn({
          prompt: 'The other one', // Ambiguous reference without pending clarification
          requestedModel: 'gemini-flash-latest',
          history: [],
          conversationId: 'conv_b23_nochg',
          requestId: 'req_b23_nochg',
          aMsgId: 'amsg_b23_nochg',
          initialMemory: makeHarnessMemory(harness.getChart()),
          autoApply: true,
          maxIterations: 2,
          signal: new AbortController().signal,
          fetchFn: bridgedFetch,
          buildQuantPayload: () => ({ report: {}, telemetry: 'Symbol: BTCUSDT | TF: 1h' }),
          getChart: harness.getChart,
          getBars: harness.getBars,
          getOverlays: harness.getOverlays,
          runActionBatch: harness.runActionBatch,
        });

        // Chart remains untouched: exactly the original 2 EMAs
        const liveInds = harness.getChart().indicators;
        assert.equal(liveInds.length, 2);
        assert.equal(liveInds[0].period, 20);
        assert.equal(liveInds[1].period, 50);
      });
    });

    it('B2.3-04: successful clarification and execution preserves pending parameters', async () => {
      const harness = makeChartHarness();
      const liveInd1: IndicatorConfig = { uid: 'ind_ema_20', id: 'ema', period: 20, color: '#3B82F6', width: 1.5, visible: true };
      const liveInd2: IndicatorConfig = { uid: 'ind_ema_50', id: 'ema', period: 50, color: '#F59E0B', width: 1.5, visible: true };
      harness.setChart({
        ...harness.getChart(),
        indicators: [liveInd1, liveInd2],
      });

      const memory = makeHarnessMemory(harness.getChart(), 'conv_b23_param');
      memory.pendingClarification = {
        id: 'clarify_1',
        conversationId: 'conv_b23_param',
        originalInstruction: 'Change it to 9 and make it yellow',
        question: 'Which EMA should I update: EMA 20 or EMA 50?',
        operation: 'modify_indicator',
        pendingParameters: { period: 9, color: '#EAB308' },
        createdAtMs: Date.now(),
        candidates: [
          { uid: liveInd1.uid, id: 'ema', name: 'EMA (20)', color: liveInd1.color },
          { uid: liveInd2.uid, id: 'ema', name: 'EMA (50)', color: liveInd2.color },
        ],
        chartContext: { symbol: 'BTCUSDT', timeframe: '1h' },
      };

      // User replies: "The first one."
      const resolution = resolveFollowUpWithMemory('The first one.', memory, harness.getChart());
      assert.equal(resolution.kind, 'action');
      if (resolution.kind === 'action') {
        assert.equal(resolution.action.type, 'modify_indicator');
        assert.equal(resolution.action.uid, liveInd1.uid);
        assert.equal(resolution.action.period, 9);
        assert.equal(resolution.action.color, '#EAB308');

        // Execute on chart
        const batch = harness.runActionBatch([{ id: 'act_1', raw: resolution.action }], { autoApplyMode: true });
        assert.equal(batch?.appliedCount, 1);
        const updatedInd = harness.getChart().indicators.find((i) => i.uid === liveInd1.uid);
        assert.equal(updatedInd?.period, 9);
        assert.equal(updatedInd?.color, '#EAB308');
      }
    });

    it('B2.3-05: wrong or ambiguous candidate selection returns clarification and does NOT silently select', async () => {
      const harness = makeChartHarness();
      const liveInd1: IndicatorConfig = { uid: 'ind_ema_20', id: 'ema', period: 20, color: '#3B82F6', width: 1.5, visible: true };
      const liveInd2: IndicatorConfig = { uid: 'ind_ema_50', id: 'ema', period: 50, color: '#F59E0B', width: 1.5, visible: true };
      harness.setChart({
        ...harness.getChart(),
        indicators: [liveInd1, liveInd2],
      });

      const memory = makeHarnessMemory(harness.getChart(), 'conv_b23_ambig');
      memory.pendingClarification = {
        id: 'clarify_ambig',
        conversationId: 'conv_b23_ambig',
        originalInstruction: 'Remove it',
        question: 'Which EMA should I remove: EMA 20 or EMA 50?',
        operation: 'remove_indicator',
        createdAtMs: Date.now(),
        candidates: [
          { uid: liveInd1.uid, id: 'ema', name: 'EMA (20)' },
          { uid: liveInd2.uid, id: 'ema', name: 'EMA (50)' },
        ],
        chartContext: { symbol: 'BTCUSDT', timeframe: '1h' },
      };

      // User responds ambiguously with just "EMA" (both candidates match "EMA")
      const resolution = resolveFollowUpWithMemory('EMA', memory, harness.getChart());
      assert.equal(resolution.kind, 'clarification');
      if (resolution.kind === 'clarification') {
        assert.match(resolution.clarification.question, /not sure which one you meant/i);
      }
      // Live chart must remain completely unchanged (both EMAs still present)
      assert.equal(harness.getChart().indicators.length, 2);
    });

    it('B2.3-06: resolves diverse natural-language replies (ordinals, period numbers, colors, other one)', () => {
      const candidates = [
        { uid: 'ind_1', id: 'ema', name: 'EMA (20)', color: '#3B82F6' },
        { uid: 'ind_2', id: 'ema', name: 'EMA (50)', color: '#F59E0B' },
      ];

      // "The first one."
      const r1 = resolveClarificationSelection('The first one.', candidates);
      assert.equal(r1?.uid, 'ind_1');

      // "Use the second EMA."
      const r2 = resolveClarificationSelection('Use the second EMA.', candidates);
      assert.equal(r2?.uid, 'ind_2');

      // "The one with the 50 period."
      const r3 = resolveClarificationSelection('The one with the 50 period.', candidates);
      assert.equal(r3?.uid, 'ind_2');

      // "No, I meant the orange line."
      const r4 = resolveClarificationSelection('No, I meant the orange line.', candidates);
      assert.equal(r4?.uid, 'ind_2');

      // "Actually, leave that one alone and change the other one."
      const r5 = resolveClarificationSelection('Actually, leave that one alone and change the other one.', candidates);
      assert.equal(r5?.uid, 'ind_2');

      // Ambiguous response: "EMA" (matches both) -> must return null
      const rAmb = resolveClarificationSelection('EMA', candidates);
      assert.equal(rAmb, null);
    });

    it('B2.3-07: conversation switching isolation prevents cross-conversation clarification leakage', () => {
      const harness = makeChartHarness();
      const memConvB = makeHarnessMemory(harness.getChart(), 'conv_B');
      // Pending clarification belongs to conv_A!
      memConvB.pendingClarification = {
        id: 'clarify_foreign',
        conversationId: 'conv_A',
        originalInstruction: 'Delete it',
        question: 'Which one?',
        operation: 'remove_indicator',
        createdAtMs: Date.now(),
        candidates: [{ uid: 'ind_1', name: 'RSI' }],
        chartContext: { symbol: 'BTCUSDT', timeframe: '1h' },
      };

      // User is chatting in conv_B:
      const resolution = resolveFollowUpWithMemory('The first one', memConvB, harness.getChart());
      assert.equal(resolution.kind, 'none', 'Foreign conversation clarification must NOT be applied to conv_B');
    });

    it('B2.3-08: application reload preserves pending clarification in storage', () => {
      const harness = makeChartHarness();
      const fakeStore = new Map<string, string>();
      const mockStorage = {
        getItem: (k: string) => fakeStore.get(k) ?? null,
        setItem: (k: string, v: string) => fakeStore.set(k, v),
      };

      const conv: AiConversation = {
        id: 'conv_reload_test',
        title: 'BTCUSDT (1h)',
        symbol: 'BTCUSDT',
        updatedAt: '12:00',
        messages: [],
        memory: {
          ...makeHarnessMemory(harness.getChart(), 'conv_reload_test'),
          pendingClarification: {
            id: 'clar_reload',
            conversationId: 'conv_reload_test',
            originalInstruction: 'Change EMA period to 100',
            question: 'Which EMA: 20 or 50?',
            operation: 'modify_indicator',
            pendingParameters: { period: 100 },
            createdAtMs: Date.now(),
            candidates: [
              { uid: 'ind_1', name: 'EMA (20)' },
              { uid: 'ind_2', name: 'EMA (50)' },
            ],
            chartContext: { symbol: 'BTCUSDT', timeframe: '1h' },
          },
        },
      };

      saveConversationsToStorage([conv], mockStorage);
      const loaded = loadConversationsFromStorage('BTCUSDT', '1h', mockStorage);
      assert.equal(loaded.length, 1);
      const firstLoaded = loaded.at(0);
      assert.ok(firstLoaded);
      const loadedClar = firstLoaded.memory?.pendingClarification;
      assert.ok(loadedClar);
      assert.equal(loadedClar.id, 'clar_reload');
      const loadedParams = loadedClar.pendingParameters as { period?: number } | undefined;
      assert.equal(loadedParams?.period, 100);
      assert.equal(loadedClar.candidates.length, 2);
    });

    it('B2.3-09: stale object reference returns stale_reference and clears pending clarification', () => {
      const harness = makeChartHarness();
      // Chart has NO indicators (candidate was deleted)
      harness.setChart({ ...harness.getChart(), indicators: [] });

      const memory = makeHarnessMemory(harness.getChart(), 'conv_stale');
      memory.pendingClarification = {
        id: 'clar_stale',
        conversationId: 'conv_stale',
        originalInstruction: 'Remove it',
        question: 'Which EMA?',
        operation: 'remove_indicator',
        createdAtMs: Date.now(),
        candidates: [
          { uid: 'ind_removed_uid', id: 'ema', name: 'EMA (20)' },
          { uid: 'ind_also_gone', id: 'ema', name: 'EMA (50)' },
        ],
        chartContext: { symbol: 'BTCUSDT', timeframe: '1h' },
      };

      const resolution = resolveFollowUpWithMemory('The first one.', memory, harness.getChart());
      assert.equal(resolution.kind, 'stale_reference');
      if (resolution.kind === 'stale_reference') {
        assert.match(resolution.message, /no longer on the active chart/i);
      }
    });

    it('B2.3-10: explicit cancellation clears pending clarification with no chart mutations', () => {
      const harness = makeChartHarness();
      const memory = makeHarnessMemory(harness.getChart(), 'conv_cancel');
      memory.pendingClarification = {
        id: 'clar_cancel',
        conversationId: 'conv_cancel',
        originalInstruction: 'Remove it',
        question: 'Which one?',
        operation: 'remove_indicator',
        createdAtMs: Date.now(),
        candidates: [{ uid: 'ind_1', name: 'EMA (20)' }],
        chartContext: { symbol: 'BTCUSDT', timeframe: '1h' },
      };

      const resolution = resolveFollowUpWithMemory('cancel', memory, harness.getChart());
      assert.equal(resolution.kind, 'cancelled');
      if (resolution.kind === 'cancelled') {
        assert.equal(resolution.nextMemory.pendingClarification, null);
        assert.match(resolution.message, /Cancelled/i);
      }
    });

    it('B2.3-11: no chart mutation occurs prior to user clarification', async () => {
      const harness = makeChartHarness();
      harness.setChart({
        ...harness.getChart(),
        indicators: [
          { uid: 'ind_1', id: 'ema', period: 20, color: '#3B82F6', width: 1.5, visible: true },
          { uid: 'ind_2', id: 'ema', period: 50, color: '#F59E0B', width: 1.5, visible: true },
        ],
      });

      const handler = createAiChatHandler({
        createGeminiClient: () => ({
          interactions: {
            create: async () => {
              async function* gen(): AsyncIterable<InteractionsStreamEventLike> {
                // Proper clarification ask tool call
                yield {
                  event_type: 'step.start',
                  index: 0,
                  step: {
                    type: 'function_call',
                    id: 'fc_ask_clar',
                    name: 'ask_clarification',
                    arguments: {
                      question: 'Which EMA should I modify: EMA (20) or EMA (50)?',
                      operation: 'modify_indicator',
                      candidates: [
                        { uid: 'ind_1', name: 'EMA (20)' },
                        { uid: 'ind_2', name: 'EMA (50)' },
                      ],
                    },
                  },
                };
                yield { event_type: 'step.stop', index: 0 };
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
        const res = await runIterativeAiTurn({
          prompt: 'Change the EMA period to 100',
          requestedModel: 'gemini-flash-latest',
          history: [],
          conversationId: 'conv_b23_nomut',
          requestId: 'req_b23_nomut',
          aMsgId: 'amsg_b23_nomut',
          initialMemory: makeHarnessMemory(harness.getChart()),
          autoApply: true,
          maxIterations: 2,
          signal: new AbortController().signal,
          fetchFn: bridgedFetch,
          buildQuantPayload: () => ({ report: {}, telemetry: 'Symbol: BTCUSDT | TF: 1h' }),
          getChart: harness.getChart,
          getBars: harness.getBars,
          getOverlays: harness.getOverlays,
          runActionBatch: harness.runActionBatch,
        });

        // No mutation occurred! Both EMAs retain original periods
        assert.equal(harness.getChart().indicators[0].period, 20);
        assert.equal(harness.getChart().indicators[1].period, 50);
        // Pending clarification was captured
        assert.ok(res.pendingClarification);
        assert.equal(res.pendingClarification?.candidates.length, 2);
      });
    });

    it('B2.3-12: drawing removal clarification with drawingId resolves and verifies state', () => {
      const harness = makeChartHarness();
      const d1: DrawingObject = { id: 101, tool: 'trend', p1: 100, p2: 110, t1: 1, t2: 2, i1: 0, i2: 1, color: '#F59E0B' };
      const d2: DrawingObject = { id: 102, tool: 'trend', p1: 90, p2: 95, t1: 1, t2: 2, i1: 0, i2: 1, color: '#3B82F6' };
      harness.setChart({
        ...harness.getChart(),
        drawings: [d1, d2],
      });

      const memory = makeHarnessMemory(harness.getChart(), 'conv_draw');
      memory.pendingClarification = {
        id: 'clar_draw',
        conversationId: 'conv_draw',
        originalInstruction: 'Delete that line',
        question: 'Which trendline should I delete?',
        operation: 'remove_drawing',
        createdAtMs: Date.now(),
        candidates: [
          { drawingId: 101, name: 'Orange Trendline', color: '#F59E0B' },
          { drawingId: 102, name: 'Blue Trendline', color: '#3B82F6' },
        ],
        chartContext: { symbol: 'BTCUSDT', timeframe: '1h' },
      };

      const resolution = resolveFollowUpWithMemory('No, I meant the orange line.', memory, harness.getChart());
      assert.equal(resolution.kind, 'action');
      if (resolution.kind === 'action') {
        assert.equal(resolution.action.type, 'remove_drawing');
        assert.equal(resolution.action.drawingId, 101);
        const batch = harness.runActionBatch([{ id: 'act_del', raw: resolution.action }], { autoApplyMode: true });
        assert.equal(batch?.appliedCount, 1);
        assert.equal(harness.getChart().drawings.length, 1);
        assert.equal(harness.getChart().drawings[0].id, 102);
      }
    });

    it('B2.3-13: returning to original conversation after chart change reconciles pending candidates and executes with preserved parameters', () => {
      const harness = makeChartHarness();
      const ind1: IndicatorConfig = { uid: 'ind_ema_20', id: 'ema', period: 20, color: '#3B82F6', width: 1.5, visible: true };
      const ind2: IndicatorConfig = { uid: 'ind_ema_50', id: 'ema', period: 50, color: '#F59E0B', width: 1.5, visible: true };
      harness.setChart({
        ...harness.getChart(),
        indicators: [ind1, ind2],
      });

      const memConvA = makeHarnessMemory(harness.getChart(), 'conv_A');
      memConvA.pendingClarification = {
        id: 'clar_switch_back',
        conversationId: 'conv_A',
        originalInstruction: 'Change the EMA period to 21',
        question: 'Which EMA should I update?',
        operation: 'modify_indicator',
        pendingParameters: { period: 21 },
        createdAtMs: Date.now(),
        candidates: [
          { uid: 'ind_ema_20', id: 'ema', name: 'EMA (20)', color: '#3B82F6' },
          { uid: 'ind_ema_50', id: 'ema', name: 'EMA (50)', color: '#F59E0B' },
        ],
        chartContext: { symbol: 'BTCUSDT', timeframe: '1h' },
      };

      // Simulate user switching to conv_B (must stay isolated)
      const memConvB = makeHarnessMemory(harness.getChart(), 'conv_B');
      memConvB.pendingClarification = memConvA.pendingClarification;
      assert.equal(resolveFollowUpWithMemory('Use the first one', memConvB, harness.getChart()).kind, 'none');

      // While user was away, chart changed: ind_ema_20 was manually removed, leaving only ind_ema_50
      harness.setChart({
        ...harness.getChart(),
        indicators: [ind2],
      });

      // Returning to conv_A: "Use the first one" now resolves against reconciled remaining candidate (ind_ema_50)
      const backResolution = resolveFollowUpWithMemory('Use the first one', memConvA, harness.getChart());
      assert.equal(backResolution.kind, 'action');
      if (backResolution.kind === 'action') {
        assert.equal(backResolution.action.uid, 'ind_ema_50');
        assert.equal(backResolution.action.period, 21);
        const batch = harness.runActionBatch([{ id: 'act_back', raw: backResolution.action }], { autoApplyMode: true });
        assert.equal(batch?.appliedCount, 1);
        assert.equal(harness.getChart().indicators[0].period, 21);
      }
    });
});
