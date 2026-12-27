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
import { ConcurrencyGuard } from '../server/requestProtection';
import {
  type ActionExecutionAdapters,
  type ActionExecutionItem,
  executeValidatedActionBatch,
  type OverlayStateSnapshot,
} from '../src/engine/ai/actionExecutor';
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

function makeHarnessMemory(chart: ChartConfig) {
  return createEmptyConversationMemory('conv_e2e', { symbol: chart.symbol, tf: chart.tf });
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
        requestedModel: 'gemini-3.8-flash',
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
        requestedModel: 'gemini-3.8-flash',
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
        requestedModel: 'gemini-3.8-flash',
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
        requestedModel: 'gemini-3.8-flash',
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
        requestedModel: 'gemini-3.8-flash',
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
        requestedModel: 'gemini-3.8-flash',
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
        requestedModel: 'gemini-3.8-flash',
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
        requestedModel: 'gemini-3.8-flash',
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
      assert.equal(structuredCalls[0].model, 'gemini-3.8-flash');
      assert.equal(structuredCalls[0].hasSchema, true);
      assert.equal(qMetas[0]?.toolMode, 'readonly_tools');
      assert.equal(qMetas[0]?.usedStructuredInterpreter, true);
      assert.equal(qMetas.every((m) => m.toolMode === 'readonly_tools'), true);
      assert.deepEqual(seenToolSets[0].toolNames, ['inspect_chart_state'], 'Read-only question must only expose inspect_chart_state');
      assert.equal(harness.getChart().indicators.length, 1, 'Read-only question must NEVER mutate chart indicators');
      assert.ok(qRes.combinedResults.some((r) => r.status === 'failed' && /blocked on read-only/i.test(r.message)));

      // B) Second read-only diagnostic question ("Why is this setup looking weaker?")
      const q2Res = await runIterativeAiTurn({
        prompt: 'Why is this setup looking weaker?',
        requestedModel: 'gemini-3.8-flash',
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
        requestedModel: 'gemini-3.8-flash',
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
      modelUsed: 'gemini-3.8-flash',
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
