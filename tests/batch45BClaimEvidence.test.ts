import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Request, Response } from 'express';
import { createAiChatHandler, type GeminiInteractionsClientLike } from '../server/aiChatHandler.ts';
import { interpretUserPromptDeterministic } from '../server/aiSemanticInterpreter.ts';
import type { ConnectedAiModel } from '../server/aiModels.ts';
import { ConcurrencyGuard } from '../server/requestProtection.ts';
import {
  buildChartEvidenceSnapshot,
  type ChartEvidenceSnapshot,
} from '../src/engine/ai/chartEvidenceSnapshot.ts';
import {
  CLAIM_VERIFIER_LIMITS,
  type ClaimVerificationSummary,
} from '../src/engine/ai/claimEvidenceVerifier.ts';
import { createEmptyConversationMemory } from '../src/engine/ai/conversationMemory.ts';
import { runIterativeAiTurn } from '../src/engine/ai/iterativeOrchestrator.ts';
import type { AdapterMeta, Bar, ChartConfig } from '../src/types/mevo.ts';

const HOUR_MS = 3_600_000;
const BASE_TIME = Date.UTC(2026, 0, 1, 0, 0, 0);

const TEST_MODELS: ConnectedAiModel[] = [
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    shortLabel: 'H4',
    tier: 'primary',
    connected: true,
    latencyMs: 10,
    description: 'Primary test model',
  } as unknown as ConnectedAiModel,
  {
    id: 'gemini-flash-latest',
    label: 'Gemini Flash Latest',
    shortLabel: 'FL',
    tier: 'fast',
    connected: true,
    latencyMs: 12,
    description: 'Fallback test model',
  } as unknown as ConnectedAiModel,
];

function makeChart(overrides?: Partial<ChartConfig>): ChartConfig {
  return {
    id: 'chart_b45b_srv',
    symbol: 'BTCUSDT',
    marketType: 'spot',
    tf: '1h',
    type: 'candle',
    seriesType: 'kline',
    indicators: [
      { uid: 'ind_rsi_14', id: 'rsi', name: 'RSI', period: 14, visible: true },
    ],
    drawings: [],
    logScale: false,
    autoScale: true,
    showFootprint: false,
    ...overrides,
  } as unknown as ChartConfig;
}

function makeBars(count = 60, openLast = true): Bar[] {
  const bars: Bar[] = [];
  for (let i = 0; i < count; i++) {
    const o = 64_000 + i * 20;
    const c = o + (i % 2 === 0 ? 45 : -20);
    const openT = BASE_TIME + i * HOUR_MS;
    const isLastOpen = openLast && i === count - 1;
    const v = 150 + i;
    const buyVol = v * 0.52;
    const sellVol = v - buyVol;
    bars.push({
      t: openT,
      closeTime: isLastOpen ? openT + HOUR_MS * 2 : openT + HOUR_MS - 1,
      o,
      h: Math.max(o, c) + 120,
      l: Math.min(o, c) - 100,
      c,
      v,
      buyVol,
      sellVol,
      delta: buyVol - sellVol,
      isClosed: !isLastOpen,
      volumeClass: 'ACTUAL_EXCHANGE_BASE',
      marketType: 'spot',
    });
  }
  return bars;
}

function makeMeta(): AdapterMeta {
  return {
    provider: 'Binance Spot Public Market Data',
    exchange: 'BINANCE-SPOT',
    marketType: 'spot',
    seriesType: 'kline',
    status: 'LIVE',
    layersLoaded: ['rest'],
    hasL2: false,
    hasFootprint: false,
    resolution: '1h',
    timestamp: new Date(BASE_TIME + 59 * HOUR_MS).toISOString(),
  };
}

function makeSnapshot(chart?: ChartConfig, bars?: Bar[]): ChartEvidenceSnapshot {
  const b = bars ?? makeBars(60, true);
  return buildChartEvidenceSnapshot({
    chart: chart ?? makeChart(),
    bars: b,
    meta: makeMeta(),
    overlays: { showVP: true, showSessions: false, showDrawings: true },
    nowMs: BASE_TIME + 59 * HOUR_MS + 5_000,
  });
}

interface ParsedSseEvent {
  type?: string;
  text?: string;
  toolName?: string;
  id?: string;
  claimVerification?: ClaimVerificationSummary | null;
  fromModel?: string;
  toModel?: string;
  [key: string]: unknown;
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
  return {
    res: res as unknown as Response,
    chunks,
    events(): ParsedSseEvent[] {
      const out: ParsedSseEvent[] = [];
      const raw = chunks.join('');
      for (const block of raw.split('\n\n')) {
        for (const line of block.split('\n')) {
          if (line.startsWith('data: ')) {
            out.push(JSON.parse(line.slice(6)) as ParsedSseEvent);
          }
        }
      }
      return out;
    },
  };
}

function makeHandlerWithClient(fakeClient: GeminiInteractionsClientLike) {
  return createAiChatHandler({
    createGeminiClient: () => fakeClient,
    discoverConnectedModels: async () => ({
      models: TEST_MODELS,
      error: null,
    }),
    concurrencyGuard: new ConcurrencyGuard(8, 8),
    requestTimeoutMs: 15_000,
    firstTokenTimeoutMs: 5_000,
    actionTimeoutMs: 15_000,
    formatErrorMessage: (err) => ({
      status: 500,
      message: err instanceof Error ? err.message : String(err),
    }),
    interpretPrompt: async ({ prompt, history, conversationMemory }) =>
      interpretUserPromptDeterministic({ prompt, history, conversationMemory }),
  });
}

function makeTextStreamClient(
  textOrChunks: string | string[],
  onCreate?: (params: { model: string; system_instruction?: string; input?: unknown }) => void
): GeminiInteractionsClientLike {
  const chunks = Array.isArray(textOrChunks) ? textOrChunks : [textOrChunks];
  return {
    interactions: {
      async create(params) {
        onCreate?.(params);
        async function* gen() {
          for (const ch of chunks) {
            yield {
              event_type: 'step.delta',
              delta: { type: 'text', text: ch },
            };
          }
          yield { event_type: 'interaction.complete' };
        }
        return gen();
      },
    },
  };
}

describe('Batch 4.5B.3 — Server integration & SSE audit gating', () => {
  it('transports a valid snapshot from runIterativeAiTurn and regenerates it per iteration', async () => {
    const receivedSnapshotIds: string[] = [];
    let callIdx = 0;
    const chart = makeChart();
    let activeBars = makeBars(60, true);

    const fakeClient: GeminiInteractionsClientLike = {
      interactions: {
        async create() {
          callIdx++;
          async function* gen() {
            if (callIdx === 1) {
              yield {
                event_type: 'step.delta',
                delta: { type: 'text', text: 'The latest completed close is 11111.' },
              };
              yield {
                event_type: 'step.start',
                index: 0,
                step: { type: 'function_call', id: 'tc_insp_1', name: 'inspect_chart_state', arguments: {} },
              };
              yield { event_type: 'step.stop', index: 0 };
              yield { event_type: 'interaction.complete' };
            } else {
              const latestClose = activeBars[activeBars.length - 2].c;
              yield {
                event_type: 'step.delta',
                delta: {
                  type: 'text',
                  text: `The latest completed close is ${latestClose.toFixed(2)}.`,
                },
              };
              yield { event_type: 'interaction.complete' };
            }
          }
          return gen();
        },
      },
    };
    const handler = makeHandlerWithClient(fakeClient);

    const fetchFn: typeof fetch = async (_url, init) => {
      const parsedBody = JSON.parse(String(init?.body ?? '{}')) as {
        chartEvidenceSnapshot?: ChartEvidenceSnapshot;
      };
      if (parsedBody.chartEvidenceSnapshot) {
        receivedSnapshotIds.push(parsedBody.chartEvidenceSnapshot.snapshotId);
      }
      const mock = makeSseMockRes();
      await handler(
        { body: parsedBody, ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' } } as Request,
        mock.res
      );
      // Mutate bars between iteration 0 and iteration 1 to verify fresh snapshot regeneration
      activeBars = makeBars(61, true);
      const bodyStr = mock.chunks.join('');
      return new Response(bodyStr, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    };

    const result = await runIterativeAiTurn({
      prompt: 'Analyze the current chart and latest completed candle.',
      requestedModel: 'auto',
      history: [],
      conversationId: 'conv_b45b_1',
      requestId: 'req_b45b_1',
      aMsgId: 'msg_b45b_1',
      initialMemory: createEmptyConversationMemory('conv_b45b_1', {
        symbol: 'BTCUSDT',
        tf: '1h',
      }),
      autoApply: false,
      maxIterations: 3,
      signal: new AbortController().signal,
      fetchFn,
      buildQuantPayload: () => ({
        report: {},
        telemetry: 'Symbol: BTCUSDT | TF: 1h | Market: spot',
        chartEvidenceSnapshot: makeSnapshot(chart, activeBars),
      }),
      getChart: () => chart,
      getBars: () => activeBars,
      getOverlays: () => ({ showVP: true, showSessions: false, showDrawings: true }),
      runActionBatch: () => null,
    });

    assert.equal(receivedSnapshotIds.length, 2);
    assert.notEqual(
      receivedSnapshotIds[0],
      receivedSnapshotIds[1],
      'Each iteration must regenerate a fresh snapshot from current chart state'
    );
    assert.doesNotMatch(result.accumulatedText, /11111/);
    assert.equal(result.claimVerification?.audited, true);
    assert.equal(result.claimVerification?.supportedCount, 1);
  });

  it('validates snapshot, injects bounded packet + 9-point evidence contract into Gemini prompt', async () => {
    let capturedSystem = '';
    const snap = makeSnapshot();
    const close = snap.marketData.latestCompletedBar?.c ?? 0;
    const handler = makeHandlerWithClient(
      makeTextStreamClient(`The latest completed close is ${close.toFixed(2)}.`, (p) => {
        capturedSystem = p.system_instruction ?? '';
      })
    );
    const mock = makeSseMockRes();
    await handler(
      {
        body: {
          prompt: 'Analyze the latest completed close on this chart.',
          requestedModel: 'auto',
          chartContext: 'Symbol: BTCUSDT | TF: 1h | Market: spot',
          chartEvidenceSnapshot: snap,
        },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
      } as Request,
      mock.res
    );

    assert.match(capturedSystem, /Structured Chart Evidence Snapshot/);
    assert.match(capturedSystem, /Chart Evidence Contract:/);
    assert.match(capturedSystem, /Separate observed values from calculated metrics/);
    assert.match(capturedSystem, /Distinguish completed bars from forming bars/);
    assert.match(capturedSystem, /Never expose internal evidence paths/);

    const blockStart = capturedSystem.indexOf('Structured Chart Evidence Snapshot');
    const contractStart = capturedSystem.indexOf('Chart Evidence Contract:');
    const packetLen = contractStart - blockStart;
    assert.ok(packetLen > 40 && packetLen <= 3_100, `Packet should be bounded, got ${packetLen}`);
  });

  it('handles invalid snapshot safely without crashing AI chat and marks audit unavailable', async () => {
    let capturedSystem = '';
    const badSnap = structuredClone(makeSnapshot());
    if (badSnap.marketData.latestCompletedBar) {
      badSnap.marketData.latestCompletedBar.c += 999; // tampers material without updating snapshotId
    }
    const handler = makeHandlerWithClient(
      makeTextStreamClient('General chart summary text.', (p) => {
        capturedSystem = p.system_instruction ?? '';
      })
    );
    const mock = makeSseMockRes();
    await handler(
      {
        body: {
          prompt: 'Analyze the current chart.',
          requestedModel: 'auto',
          chartContext: 'Symbol: BTCUSDT | TF: 1h | Market: spot',
          chartEvidenceSnapshot: badSnap,
        },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
      } as Request,
      mock.res
    );

    assert.equal(mock.res.statusCode, 200);
    assert.doesNotMatch(capturedSystem, /Structured Chart Evidence Snapshot/);
    const evts = mock.events();
    const done = evts.find((e) => e.type === 'done');
    assert.ok(done?.claimVerification);
    assert.equal(done.claimVerification.audited, false);
    assert.equal(done.claimVerification.coverage, 'unavailable');
    assert.equal(done.claimVerification.skipReason, 'snapshot_invalid');
  });

  it('preserves previous streaming behavior when snapshot is missing', async () => {
    const handler = makeHandlerWithClient(makeTextStreamClient(['Chunk one. ', 'Chunk two.']));
    const mock = makeSseMockRes();
    await handler(
      {
        body: {
          prompt: 'Analyze the current chart.',
          requestedModel: 'auto',
          chartContext: 'Symbol: BTCUSDT | TF: 1h | Market: spot',
        },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
      } as Request,
      mock.res
    );

    const evts = mock.events();
    const deltas = evts.filter((e) => e.type === 'delta');
    assert.equal(deltas.length, 2);
    const done = evts.find((e) => e.type === 'done');
    assert.equal(done?.claimVerification?.audited, false);
    assert.equal(done?.claimVerification?.skipReason, 'snapshot_missing');
  });

  it('delivers supported factual claims verbatim after audit', async () => {
    const snap = makeSnapshot();
    const close = snap.marketData.latestCompletedBar?.c ?? 0;
    const text = `The latest completed close is ${close.toFixed(2)}.`;
    const handler = makeHandlerWithClient(makeTextStreamClient([text.slice(0, 15), text.slice(15)]));
    const mock = makeSseMockRes();
    await handler(
      {
        body: {
          prompt: 'Explain the latest completed candle on this chart.',
          requestedModel: 'auto',
          chartContext: 'Symbol: BTCUSDT | TF: 1h | Market: spot',
          chartEvidenceSnapshot: snap,
        },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
      } as Request,
      mock.res
    );

    const evts = mock.events();
    const deltas = evts.filter((e) => e.type === 'delta');
    assert.equal(deltas.length, 1, 'Audited read-only response should emit one verified delta after buffering');
    assert.equal(deltas[0].text, text);
    const done = evts.find((e) => e.type === 'done');
    assert.equal(done?.claimVerification?.audited, true);
    assert.equal(done?.claimVerification?.supportedCount, 1);
    assert.equal(done?.claimVerification?.suppressedSentenceCount, 0);
  });

  it('withholds contradicted and unsupported sentences BEFORE emission and keeps interpretations + caveat', async () => {
    const snap = makeSnapshot();
    const handler = makeHandlerWithClient(
      makeTextStreamClient([
        'The latest completed close is 12345. ',
        'Live L2 depth is connected. ',
        'Momentum appears to be cooling near the recent high.',
      ])
    );
    const mock = makeSseMockRes();
    await handler(
      {
        body: {
          prompt: 'Analyze the current chart price and depth.',
          requestedModel: 'auto',
          chartContext: 'Symbol: BTCUSDT | TF: 1h | Market: spot',
          chartEvidenceSnapshot: snap,
        },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
      } as Request,
      mock.res
    );

    const evts = mock.events();
    const allDeltaText = evts
      .filter((e) => e.type === 'delta')
      .map((e) => e.text ?? '')
      .join('');
    assert.doesNotMatch(allDeltaText, /12345/);
    assert.doesNotMatch(allDeltaText, /L2 depth is connected/i);
    assert.match(allDeltaText, /Momentum appears to be cooling/);
    assert.match(allDeltaText, /withheld|could not be verified/i);
    assert.doesNotMatch(allDeltaText, /marketData\.|orderFlow\.|ev_[a-f0-9]{10}|contradicted_by_snapshot/);

    const metaIdx = evts.findIndex((e) => e.type === 'meta');
    const deltaIdx = evts.findIndex((e) => e.type === 'delta');
    const doneIdx = evts.findIndex((e) => e.type === 'done');
    assert.ok(metaIdx >= 0 && deltaIdx > metaIdx && doneIdx > deltaIdx);
    const done = evts[doneIdx];
    assert.equal(done.claimVerification?.audited, true);
    assert.equal(done.claimVerification?.suppressedSentenceCount, 2);
  });

  it('returns an honest fallback message when all factual content is withheld', async () => {
    const snap = makeSnapshot();
    const handler = makeHandlerWithClient(
      makeTextStreamClient('The latest completed close is 12345. Live L2 depth is connected.')
    );
    const mock = makeSseMockRes();
    await handler(
      {
        body: {
          prompt: 'Explain the latest close and depth on this chart.',
          requestedModel: 'auto',
          chartContext: 'Symbol: BTCUSDT | TF: 1h | Market: spot',
          chartEvidenceSnapshot: snap,
        },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
      } as Request,
      mock.res
    );

    const evts = mock.events();
    const delivered = evts.filter((e) => e.type === 'delta').map((e) => e.text ?? '').join('');
    assert.doesNotMatch(delivered, /12345/);
    assert.match(delivered, /cannot verify those specific chart details/i);
    const done = evts.find((e) => e.type === 'done');
    assert.equal(done?.claimVerification?.suppressedSentenceCount, 2);
  });

  it('does not leak preliminary buffered text during read-only inspect/knowledge tool rounds', async () => {
    const snap = makeSnapshot();
    const fakeClient: GeminiInteractionsClientLike = {
      interactions: {
        async create() {
          async function* gen() {
            yield {
              event_type: 'step.delta',
              delta: { type: 'text', text: 'Preliminary guess: the latest completed close is 99999.' },
            };
            yield {
              event_type: 'step.start',
              index: 0,
              step: {
                type: 'function_call',
                id: 'tc_read_1',
                name: 'query_knowledge_centre',
                arguments: { query: 'RSI interpretation' },
              },
            };
            yield { event_type: 'step.stop', index: 0 };
            yield { event_type: 'interaction.complete' };
          }
          return gen();
        },
      },
    };
    const handler = makeHandlerWithClient(fakeClient);
    const mock = makeSseMockRes();
    await handler(
      {
        body: {
          prompt: 'Analyze the chart RSI and latest close.',
          requestedModel: 'auto',
          chartContext: 'Symbol: BTCUSDT | TF: 1h | Market: spot',
          chartEvidenceSnapshot: snap,
        },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
      } as Request,
      mock.res
    );

    const evts = mock.events();
    const deltas = evts.filter((e) => e.type === 'delta');
    assert.equal(deltas.length, 0, 'Preliminary text before a tool call must NOT be flushed');
    assert.ok(evts.some((e) => e.type === 'knowledge_request'));
    assert.ok(evts.some((e) => e.type === 'turn_steps'));
    const done = evts.find((e) => e.type === 'done');
    assert.equal(done?.claimVerification?.audited, false);
    assert.equal(done?.claimVerification?.skipReason, 'tool_call_round_pending_continuation');
  });

  it('preserves action request streaming and approval/execution behavior without claim gating', async () => {
    const snap = makeSnapshot();
    const fakeClient: GeminiInteractionsClientLike = {
      interactions: {
        async create() {
          async function* gen() {
            yield {
              event_type: 'step.delta',
              delta: { type: 'text', text: 'Adding EMA 20 to your chart.' },
            };
            yield {
              event_type: 'step.start',
              index: 0,
              step: {
                type: 'function_call',
                id: 'tc_add_ema',
                name: 'add_indicator',
                arguments: { id: 'ema', period: 20 },
              },
            };
            yield { event_type: 'step.stop', index: 0 };
            yield { event_type: 'interaction.complete' };
          }
          return gen();
        },
      },
    };
    const handler = makeHandlerWithClient(fakeClient);
    const mock = makeSseMockRes();
    await handler(
      {
        body: {
          prompt: 'Add an EMA 20 indicator to the chart.',
          requestedModel: 'auto',
          chartContext: 'Symbol: BTCUSDT | TF: 1h | Market: spot',
          chartEvidenceSnapshot: snap,
        },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
      } as Request,
      mock.res
    );

    const evts = mock.events();
    assert.ok(evts.some((e) => e.type === 'action' && e.toolName === 'add_indicator'));
    assert.ok(evts.some((e) => e.type === 'delta'));
    const done = evts.find((e) => e.type === 'done');
    assert.equal(done?.claimVerification?.audited, false);
    assert.equal(done?.claimVerification?.skipReason, 'action_request');
  });

  it('clears buffered text cleanly on mid-stream model failover and audits the fallback response', async () => {
    const snap = makeSnapshot();
    const validClose = snap.marketData.latestCompletedBar?.c ?? 0;
    let attempt = 0;
    const fakeClient: GeminiInteractionsClientLike = {
      interactions: {
        async create() {
          attempt++;
          if (attempt === 1) {
            async function* failingGen() {
              yield {
                event_type: 'step.delta',
                delta: { type: 'text', text: 'The latest completed close is 88888. ' },
              };
              throw Object.assign(new Error('503 temporary overload'), { status: 503 });
            }
            return failingGen();
          }
          async function* okGen() {
            yield {
              event_type: 'step.delta',
              delta: { type: 'text', text: `The latest completed close is ${validClose.toFixed(2)}.` },
            };
            yield { event_type: 'interaction.complete' };
          }
          return okGen();
        },
      },
    };
    const handler = makeHandlerWithClient(fakeClient);
    const mock = makeSseMockRes();
    await handler(
      {
        body: {
          prompt: 'Analyze the latest completed candle.',
          requestedModel: 'auto',
          chartContext: 'Symbol: BTCUSDT | TF: 1h | Market: spot',
          chartEvidenceSnapshot: snap,
        },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
      } as Request,
      mock.res
    );

    const evts = mock.events();
    assert.ok(evts.some((e) => e.type === 'model_failover'));
    const delivered = evts.filter((e) => e.type === 'delta').map((e) => e.text ?? '').join('');
    assert.doesNotMatch(delivered, /88888/);
    assert.match(delivered, new RegExp(validClose.toFixed(2).replace('.', '\\.')));
    const done = evts.find((e) => e.type === 'done');
    assert.equal(done?.claimVerification?.audited, true);
    assert.equal(done?.claimVerification?.supportedCount, 1);
    assert.equal(done?.claimVerification?.contradictedCount, 0);
  });

  it('withholds the entire SSE response when sentence limit is exceeded and propagates truncation summary', async () => {
    const snap = makeSnapshot();
    const lines = Array.from(
      { length: CLAIM_VERIFIER_LIMITS.maxSentences + 10 },
      (_, i) => `Qualitative commentary line ${i + 1}`
    );
    lines.push('The latest completed close is 98765');
    const fullText = lines.join('\n');

    const handler = makeHandlerWithClient(
      makeTextStreamClient([fullText.slice(0, 120), fullText.slice(120)])
    );
    const mock = makeSseMockRes();
    await handler(
      {
        body: {
          prompt: 'Provide a full qualitative chart review.',
          requestedModel: 'auto',
          chartContext: 'Symbol: BTCUSDT | TF: 1h | Market: spot',
          chartEvidenceSnapshot: snap,
        },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
      } as Request,
      mock.res
    );

    const evts = mock.events();
    const deltas = evts.filter((e) => e.type === 'delta');
    assert.equal(deltas.length, 1, 'Must emit exactly one withheld delta with no preliminary leaks');
    const delivered = deltas[0].text ?? '';
    assert.match(delivered, /exceeded the verification limits/i);
    assert.doesNotMatch(delivered, /Qualitative commentary line 1\b/);
    assert.doesNotMatch(delivered, /98765/);
    assert.doesNotMatch(delivered, /marketData\.|clm_|ev_[a-f0-9]{10}|contradicted_by_snapshot/);

    const done = evts.find((e) => e.type === 'done');
    assert.equal(done?.claimVerification?.audited, true);
    assert.equal(done?.claimVerification?.truncatedClaims, true);
    assert.equal(
      done?.claimVerification?.skippedOutOfScopeSentenceCount,
      CLAIM_VERIFIER_LIMITS.maxSentences
    );
    assert.ok((done?.claimVerification?.suppressedSentenceCount ?? 0) > CLAIM_VERIFIER_LIMITS.maxSentences);
  });

  it('withholds the entire SSE response when input char limit is exceeded and prevents suffix leak', async () => {
    const snap = makeSnapshot();
    const close = snap.marketData.latestCompletedBar?.c ?? 0;
    const text = `The latest completed close is ${close.toFixed(2)}. ${'Balanced structure. '.repeat(2_000)}UNINSPECTED_TAIL_55555`;
    assert.ok(text.length > CLAIM_VERIFIER_LIMITS.maxInputChars);

    const handler = makeHandlerWithClient(
      makeTextStreamClient([text.slice(0, 500), text.slice(500)])
    );
    const mock = makeSseMockRes();
    await handler(
      {
        body: {
          prompt: 'Summarize the latest completed candle and structure.',
          requestedModel: 'auto',
          chartContext: 'Symbol: BTCUSDT | TF: 1h | Market: spot',
          chartEvidenceSnapshot: snap,
        },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
      } as Request,
      mock.res
    );

    const evts = mock.events();
    const deltas = evts.filter((e) => e.type === 'delta');
    assert.equal(deltas.length, 1);
    const delivered = deltas[0].text ?? '';
    assert.match(delivered, /exceeded the verification limits/i);
    assert.doesNotMatch(delivered, /UNINSPECTED_TAIL_55555/);
    assert.doesNotMatch(delivered, /Balanced structure/);
    assert.doesNotMatch(delivered, new RegExp(close.toFixed(2).replace('.', '\\.')));

    const done = evts.find((e) => e.type === 'done');
    assert.equal(done?.claimVerification?.audited, true);
    assert.equal(done?.claimVerification?.truncatedClaims, true);
    assert.equal(typeof done?.claimVerification?.skippedOutOfScopeSentenceCount, 'number');
  });
});
