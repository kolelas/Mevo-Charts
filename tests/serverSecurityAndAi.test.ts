import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EventEmitter } from 'node:events';

import {
  probeSupportedGeminiModels,
  reduceQuantReport,
  selectOptimumModel,
  type ModelListClient,
} from '../server/aiModels';
import {
  ArchiveSizeLimitError,
  computeCrc32,
  extractZipBuffer,
  isValidArchivePeriod,
  readResponseBufferWithLimit,
  verifySha256Checksum,
} from '../server/binanceArchive';
import { BinanceRateLimiter } from '../server/binanceRateLimiter';
import {
  AI_REQUEST_LIMITS,
  bindClientDisconnect,
  ConcurrencyGuard,
  InMemoryRateLimitStore,
  validateAiChatRequest,
} from '../server/requestProtection';

function makeMockModelClient(ids: string[], shouldThrow?: Error): ModelListClient {
  return {
    models: {
      list: async () => {
        if (shouldThrow) throw shouldThrow;
        return {
          async *[Symbol.asyncIterator]() {
            for (const id of ids) {
              yield { name: `models/${id}` };
            }
          },
        };
      },
    },
  };
}

function makeZipBuffer(filename: string, payload: Buffer): Buffer {
  const nameBuf = Buffer.from(filename, 'utf8');
  const crc = computeCrc32(payload);

  const localHeader = Buffer.alloc(30 + nameBuf.length);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(0, 8); // store
  localHeader.writeUInt32LE(crc, 14);
  localHeader.writeUInt32LE(payload.length, 18);
  localHeader.writeUInt32LE(payload.length, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  nameBuf.copy(localHeader, 30);

  const cdOffset = localHeader.length + payload.length;
  const cdHeader = Buffer.alloc(46 + nameBuf.length);
  cdHeader.writeUInt32LE(0x02014b50, 0);
  cdHeader.writeUInt16LE(20, 4);
  cdHeader.writeUInt16LE(20, 6);
  cdHeader.writeUInt16LE(0, 10);
  cdHeader.writeUInt32LE(crc, 16);
  cdHeader.writeUInt32LE(payload.length, 20);
  cdHeader.writeUInt32LE(payload.length, 24);
  cdHeader.writeUInt16LE(nameBuf.length, 28);
  cdHeader.writeUInt32LE(0, 42);
  nameBuf.copy(cdHeader, 46);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdHeader.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([localHeader, payload, cdHeader, eocd]);
}

describe('Priority 1 & 2: Request protection, disconnect cancellation, model discovery & report reduction', () => {
  it('enforces per-client sliding-window rate limits and exposes scope', () => {
    const store = new InMemoryRateLimitStore(10);
    assert.equal(store.scope, 'single-instance-memory');
    const t0 = 1_700_000_000_000;

    assert.equal(store.hit('ai:ip1', 60_000, 2, t0).allowed, true);
    assert.equal(store.hit('ai:ip1', 60_000, 2, t0 + 1000).allowed, true);
    const blocked = store.hit('ai:ip1', 60_000, 2, t0 + 2000);
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterSec >= 1);

    // Separate client unaffected
    assert.equal(store.hit('ai:ip2', 60_000, 2, t0 + 2000).allowed, true);
    // Window expires cleanly
    assert.equal(store.hit('ai:ip1', 60_000, 2, t0 + 61_000).allowed, true);
  });

  it('enforces ConcurrencyGuard limits with single-release safety', () => {
    const guard = new ConcurrencyGuard(2, 1);
    const r1 = guard.tryAcquire('c1');
    assert.ok(r1);
    assert.equal(guard.tryAcquire('c1'), null); // per-client limit 1

    const r2 = guard.tryAcquire('c2');
    assert.ok(r2);
    assert.equal(guard.tryAcquire('c3'), null); // global limit 2

    // Double-release must NOT decrement below actual active count
    r1!();
    r1!();
    assert.equal(guard.getStats().globalActive, 1);
    const r3 = guard.tryAcquire('c3');
    assert.ok(r3);
    r2!();
    r3!();
    assert.equal(guard.getStats().globalActive, 0);
  });

  it('validates AI chat request payloads and rejects oversized/malformed inputs', () => {
    assert.equal(validateAiChatRequest(null).ok, false);
    assert.equal(validateAiChatRequest({ prompt: '   ' }).ok, false);

    const longPrompt = validateAiChatRequest({ prompt: 'a'.repeat(AI_REQUEST_LIMITS.maxPromptChars + 1) });
    assert.equal(longPrompt.ok, false);
    if (!longPrompt.ok) assert.equal(longPrompt.status, 413);

    const badHistory = validateAiChatRequest({
      prompt: 'Check BTC',
      history: [{ role: 'system', text: 'bad' }],
    });
    assert.equal(badHistory.ok, false);

    const tooManyTurns = validateAiChatRequest({
      prompt: 'Check BTC',
      history: Array.from({ length: AI_REQUEST_LIMITS.maxHistoryTurns + 1 }, () => ({ role: 'user', text: 'x' })),
    });
    assert.equal(tooManyTurns.ok, false);
    if (!tooManyTurns.ok) assert.equal(tooManyTurns.status, 413);

    const hugeAttach = validateAiChatRequest({
      prompt: 'Read CSV',
      attachmentText: 'x'.repeat(AI_REQUEST_LIMITS.maxAttachmentChars + 1),
    });
    assert.equal(hugeAttach.ok, false);
    if (!hugeAttach.ok) assert.equal(hugeAttach.status, 413);

    const valid = validateAiChatRequest({
      prompt: 'Analyze BTCUSDT 1h structure',
      requestedModel: 'auto',
      history: [{ role: 'user', text: 'hi' }],
      attachmentText: 't,o,h,l,c',
      chartContext: 'BTCUSDT 1h',
      quantReport: { symbol: 'BTCUSDT' },
    });
    assert.equal(valid.ok, true);
  });

  it('bindClientDisconnect only aborts when response closes before writableEnded', () => {
    // Case 1: Normal completion (writableEnded === true before close)
    const resDone = Object.assign(new EventEmitter(), { writableEnded: false });
    const ctrlDone = new AbortController();
    const unbindDone = bindClientDisconnect(resDone as never, ctrlDone);
    resDone.writableEnded = true;
    resDone.emit('close');
    assert.equal(ctrlDone.signal.aborted, false);
    unbindDone();

    // Case 2: Client disconnects mid-stream (writableEnded === false)
    const resAbort = Object.assign(new EventEmitter(), { writableEnded: false });
    const ctrlAbort = new AbortController();
    let disconnectedCount = 0;
    const unbindAbort = bindClientDisconnect(resAbort as never, ctrlAbort, () => {
      disconnectedCount++;
    });
    resAbort.emit('close');
    assert.equal(ctrlAbort.signal.aborted, true);
    assert.equal(disconnectedCount, 1);
    unbindAbort();
  });

  it('probeSupportedGeminiModels never marks missing, empty, or unmatched models as connected', async () => {
    const noClient = await probeSupportedGeminiModels(null);
    assert.equal(noClient.models.length, 0);
    assert.ok(noClient.error);

    const empty = await probeSupportedGeminiModels(makeMockModelClient([]));
    assert.equal(empty.models.length, 0);
    assert.ok(empty.error?.includes('no active models'));

    const unmatched = await probeSupportedGeminiModels(makeMockModelClient(['gemini-2.0-flash', 'unknown-model-x']));
    assert.equal(unmatched.models.length, 0);
    assert.ok(unmatched.error?.includes('None of the supported'));

    const matched = await probeSupportedGeminiModels(
      makeMockModelClient(['gemini-2.0-flash', 'gemini-helium', 'gemini-4-hydrogen'])
    );
    assert.equal(matched.error, null);
    assert.equal(matched.models.length, 2);
    assert.ok(matched.models.every((m) => m.connected === true));

    const errored = await probeSupportedGeminiModels(makeMockModelClient([], new Error('API quota exceeded')));
    assert.equal(errored.models.length, 0);
    assert.equal(errored.error, 'API quota exceeded');

    assert.equal(selectOptimumModel('backtest BTC', [], false, 0), null);
    const picked = selectOptimumModel('backtest BTC', matched.models, false, 0);
    assert.equal(picked?.model.id, 'gemini-4-hydrogen');
  });

  it('reduceQuantReport always outputs valid JSON within maxBytes and flags reduction metadata', () => {
    const small = reduceQuantReport({ symbol: 'BTCUSDT', sampleBars: 10 }, 1024);
    assert.equal(small.reduced, false);
    assert.deepEqual(JSON.parse(small.json), { symbol: 'BTCUSDT', sampleBars: 10 });

    const oversized = {
      symbol: 'BTCUSDT',
      timeframe: '1h',
      marketType: 'spot',
      sampleBars: 1000,
      dataQuality: {
        missingBarsDetected: 0,
        incompleteTrailingBar: false,
        volumeProvenance: 'Actual Traded Base Asset Volume',
        integrityAudit: {
          volumeClass: 'ACTUAL_EXCHANGE_BASE',
          gapIntervals: Array.from({ length: 20 }, (_, i) => ({ afterIndex: i, fromTs: i, toTs: i + 1, missingCount: 1 })),
        },
      },
      volumeProfile: {
        poc: 100,
        vah: 110,
        val: 90,
        bins: Array.from({ length: 200 }, (_, i) => ({ low: i, high: i + 1, totalVolume: 1234.567 })),
      },
      structure: {
        regime: 'BULLISH_TREND',
        swings: Array.from({ length: 120 }, (_, i) => ({ index: i, t: i, price: 100 + i, kind: 'HIGH', label: 'HH' })),
        events: Array.from({ length: 80 }, (_, i) => ({ index: i, type: 'BOS', evidence: 'x'.repeat(200) })),
        zones: [],
        fvgs: [],
        orderBlocks: [],
      },
      specialists: Array.from({ length: 8 }, (_, i) => ({
        agent: `Agent ${i}`,
        status: 'VERIFIED',
        findings: Array.from({ length: 5 }, () => 'Long quantitative finding '.repeat(12)),
        metrics: { idx: i },
      })),
      validationChallenges: ['Challenge 1'],
    };

    const reduced = reduceQuantReport(oversized, 3_000);
    assert.equal(reduced.reduced, true);
    assert.ok(Buffer.byteLength(reduced.json, 'utf8') <= 3_000);
    const parsed = JSON.parse(reduced.json) as Record<string, unknown>;
    assert.equal(parsed.symbol, 'BTCUSDT');
    assert.ok(parsed._reduction && (parsed._reduction as { reduced: boolean }).reduced === true);
    assert.ok(reduced.omittedFields.length > 0);
  });
});

describe('Priority 7: BinanceRateLimiter per-host queues & Archive streaming/validation safety', () => {
  it('isolates per-host concurrency queues and removes aborted waiters cleanly', async () => {
    const limiter = new BinanceRateLimiter();
    let releaseVisionBlock!: () => void;
    const visionStarted = new Promise<void>((resolve) => {
      releaseVisionBlock = resolve;
    });
    let unblockVision!: () => void;
    const visionGate = new Promise<void>((resolve) => {
      unblockVision = resolve;
    });

    const slowFetch: typeof fetch = async () => {
      releaseVisionBlock();
      await visionGate;
      return new Response('ok', { status: 200 });
    };
    const fastFetch: typeof fetch = async () => new Response('fast-ok', { status: 200 });

    // Saturate vision host (maxConcurrency = 2)
    const v1 = limiter.fetchWithGovernance('vision', 'https://data.binance.vision/1', { fetchImpl: slowFetch, maxRetries: 0 });
    const v2 = limiter.fetchWithGovernance('vision', 'https://data.binance.vision/2', { fetchImpl: slowFetch, maxRetries: 0 });
    await visionStarted;

    // Queue a 3rd vision call and abort it before slot opens
    const abortCtrl = new AbortController();
    const v3 = limiter.fetchWithGovernance('vision', 'https://data.binance.vision/3', {
      fetchImpl: fastFetch,
      signal: abortCtrl.signal,
      maxRetries: 0,
    });
    await Promise.resolve();
    assert.equal(limiter.getQueueLength('vision'), 1);

    // Spot host MUST proceed immediately without being blocked by vision's saturated queue
    const spotRes = await limiter.fetchWithGovernance('spot', 'https://api.binance.com/api/v3/ping', {
      fetchImpl: fastFetch,
      maxRetries: 0,
    });
    assert.equal(spotRes.response.status, 200);
    assert.equal(limiter.getQueueLength('spot'), 0);

    // Abort queued vision waiter and confirm removal
    abortCtrl.abort();
    await assert.rejects(() => v3, /aborted/i);
    assert.equal(limiter.getQueueLength('vision'), 0);

    unblockVision();
    await Promise.all([v1, v2]);
    assert.equal(limiter.getHostState('vision').activeCount, 0);
  });

  it('caps streaming archive downloads, validates calendar periods, and rejects path-traversal ZIP entries', async () => {
    // Calendar period validation
    assert.equal(isValidArchivePeriod('daily', '2025-02-28'), true);
    assert.equal(isValidArchivePeriod('daily', '2025-02-29'), false);
    assert.equal(isValidArchivePeriod('daily', '2024-02-29'), true);
    assert.equal(isValidArchivePeriod('daily', '2025-13-01'), false);
    assert.equal(isValidArchivePeriod('daily', '2016-12-31'), false);
    assert.equal(isValidArchivePeriod('monthly', '2025-01'), true);
    assert.equal(isValidArchivePeriod('monthly', '2025-00'), false);

    // Streaming cap cancels reader once exceeded even without Content-Length
    let cancelled = false;
    let chunksSent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksSent++;
        controller.enqueue(new Uint8Array(600));
        if (chunksSent > 20) controller.close();
      },
      cancel() {
        cancelled = true;
      },
    });
    const fakeRes = new Response(stream, { status: 200 });
    let limitHookFired = false;
    await assert.rejects(
      () =>
        readResponseBufferWithLimit(fakeRes, 1_000, undefined, () => {
          limitHookFired = true;
        }),
      ArchiveSizeLimitError
    );
    assert.equal(limitHookFired, true);
    assert.equal(cancelled, true);

    // Safe ZIP extraction + SHA-256 verification
    const csvPayload = Buffer.from('1700000000000,100,101,99,100,10\n', 'utf8');
    const validZip = makeZipBuffer('BTCUSDT-1h-2025-01-01.csv', csvPayload);
    const extracted = extractZipBuffer(validZip);
    assert.equal(extracted.length, 1);
    assert.equal(extracted[0].content.toString('utf8'), csvPayload.toString('utf8'));

    const { createHash } = await import('node:crypto');
    const sha = createHash('sha256').update(validZip).digest('hex');
    assert.equal(verifySha256Checksum(validZip, `${sha}  BTCUSDT-1h-2025-01-01.zip`), true);

    // Traversal entry rejected
    const badZip = makeZipBuffer('../evil.csv', csvPayload);
    assert.throws(() => extractZipBuffer(badZip), /Unsafe ZIP entry filename/);
  });
});

describe('Follow-Up Priority 4: Gemini upstream SSE request cancellation & abort-aware slot queue', () => {
  class MockExpressResponse extends EventEmitter {
    statusCode = 200;
    headersSent = false;
    writableEnded = false;
    headers = new Map<string, string>();
    chunks: string[] = [];
    jsonBody: unknown = undefined;

    setHeader(k: string, v: string) {
      this.headers.set(k.toLowerCase(), v);
      return this;
    }
    status(code: number) {
      this.statusCode = code;
      return this;
    }
    json(body: unknown) {
      this.headersSent = true;
      this.jsonBody = body;
      this.writableEnded = true;
      return this;
    }
    write(chunk: string) {
      this.headersSent = true;
      this.chunks.push(chunk);
      return true;
    }
    end() {
      this.writableEnded = true;
      return this;
    }
    disconnectClient() {
      this.emit('close');
    }
  }

  function makeConnectedDiscovery(models = [
    {
      id: 'gemini-flash-latest',
      label: 'Gemini Flash Latest',
      shortLabel: 'Flash Latest',
      provider: 'Google Gemini',
      tier: 'fast' as const,
      badge: 'FLASH',
      thinkingLevel: 'low' as const,
      connected: true,
      description: 'Fast model',
    },
  ]) {
    return async () => ({ models, error: null });
  }

  function parseSseEvents(chunks: string[]): Array<Record<string, unknown>> {
    return chunks
      .join('')
      .split('\n\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('data: '))
      .map((line) => JSON.parse(line.slice(6)) as Record<string, unknown>);
  }

  it('aborts upstream interactions.create AbortSignal on mid-stream client disconnect and releases concurrency slot', async () => {
    const { createAiChatHandler } = await import('../server/aiChatHandler');
    const guard = new ConcurrencyGuard(2, 1);
    let capturedSignal: AbortSignal | null | undefined;
    let upstreamAbortCallbackFired = false;
    let releaseSecondChunk!: () => void;
    const secondChunkGate = new Promise<void>((resolve) => {
      releaseSecondChunk = resolve;
    });

    const handler = createAiChatHandler({
      concurrencyGuard: guard,
      discoverConnectedModels: makeConnectedDiscovery(),
      formatErrorMessage: () => ({ status: 500, message: 'Internal error' }),
      createGeminiClient: () => ({
        interactions: {
          async create(_params: unknown, options?: { signal?: AbortSignal }) {
            capturedSignal = options?.signal;
            capturedSignal?.addEventListener('abort', () => {
              upstreamAbortCallbackFired = true;
              releaseSecondChunk();
            });
            return {
              async *[Symbol.asyncIterator]() {
                yield { event_type: 'step.delta', delta: { type: 'text', text: 'First token ' } };
                await secondChunkGate;
                if (!capturedSignal?.aborted) {
                  yield { event_type: 'step.delta', delta: { type: 'text', text: 'Second token' } };
                }
              },
            };
          },
        },
      }),
    });

    const req = { ip: '10.0.0.1', body: { prompt: 'Analyze BTCUSDT structure' } } as never;
    const res = new MockExpressResponse();
    const runPromise = handler(req, res as never);

    // Wait until first SSE delta arrives
    for (let i = 0; i < 30 && res.chunks.length < 2; i++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.ok(capturedSignal);
    assert.equal(capturedSignal.aborted, false);
    assert.equal(guard.getStats().globalActive, 1);

    // Client disconnects mid-stream
    res.disconnectClient();
    await runPromise;

    assert.equal(capturedSignal.aborted, true);
    assert.equal(upstreamAbortCallbackFired, true);
    assert.equal(guard.getStats().globalActive, 0);
    assert.equal(guard.getStats().waitingCount, 0);
  });

  it('cancels before generation starts when client disconnects during model discovery', async () => {
    const { createAiChatHandler } = await import('../server/aiChatHandler');
    const guard = new ConcurrencyGuard(2, 1);
    let interactionsCalled = 0;
    let resolveDiscovery!: () => void;
    const discoveryGate = new Promise<void>((resolve) => {
      resolveDiscovery = resolve;
    });

    const handler = createAiChatHandler({
      concurrencyGuard: guard,
      discoverConnectedModels: async () => {
        await discoveryGate;
        return makeConnectedDiscovery()();
      },
      formatErrorMessage: () => ({ status: 500, message: 'err' }),
      createGeminiClient: () => ({
        interactions: {
          async create() {
            interactionsCalled++;
            return { async *[Symbol.asyncIterator]() {} };
          },
        },
      }),
    });

    const req = { ip: '10.0.0.2', body: { prompt: 'Check ETHUSDT' } } as never;
    const res = new MockExpressResponse();
    const p = handler(req, res as never);
    await Promise.resolve();
    assert.equal(guard.getStats().globalActive, 1);

    res.disconnectClient();
    resolveDiscovery();
    await p;

    assert.equal(interactionsCalled, 0);
    assert.equal(guard.getStats().globalActive, 0);
  });

  it('completes normally, emits meta/delta/done without false abort on post-end close, and cleans up listener/slot', async () => {
    const { createAiChatHandler } = await import('../server/aiChatHandler');
    const guard = new ConcurrencyGuard(2, 1);
    let capturedSignal: AbortSignal | null | undefined;
    let upstreamAbortFired = false;

    const handler = createAiChatHandler({
      concurrencyGuard: guard,
      discoverConnectedModels: makeConnectedDiscovery(),
      formatErrorMessage: () => ({ status: 500, message: 'err' }),
      createGeminiClient: () => ({
        interactions: {
          async create(_params: unknown, options?: { signal?: AbortSignal }) {
            capturedSignal = options?.signal;
            capturedSignal?.addEventListener('abort', () => {
              upstreamAbortFired = true;
            });
            return {
              async *[Symbol.asyncIterator]() {
                yield { event_type: 'step.delta', delta: { type: 'text', text: 'Complete analysis.' } };
              },
            };
          },
        },
      }),
    });

    const req = { ip: '10.0.0.3', body: { prompt: 'Run quant audit' } } as never;
    const res = new MockExpressResponse();
    await handler(req, res as never);
    // Simulate Node closing connection after res.end()
    res.disconnectClient();

    assert.equal(res.writableEnded, true);
    assert.equal(capturedSignal?.aborted, false);
    assert.equal(upstreamAbortFired, false);
    assert.equal(res.listenerCount('close'), 0);
    assert.equal(guard.getStats().globalActive, 0);

    const events = parseSseEvents(res.chunks);
    assert.equal(events[0]?.type, 'meta');
    assert.equal(events[1]?.type, 'delta');
    assert.equal(events[2]?.type, 'done');
  });

  it('handles upstream generation errors cleanly and always releases concurrency slot', async () => {
    const { createAiChatHandler } = await import('../server/aiChatHandler');
    const guard = new ConcurrencyGuard(1, 1);

    const handler = createAiChatHandler({
      concurrencyGuard: guard,
      discoverConnectedModels: makeConnectedDiscovery(),
      formatErrorMessage: () => ({ status: 502, message: 'Upstream failed cleanly' }),
      createGeminiClient: () => ({
        interactions: {
          async create() {
            throw new Error('upstream boom');
          },
        },
      }),
    });

    const req = { ip: '10.0.0.4', body: { prompt: 'Test failure path' } } as never;
    const res = new MockExpressResponse();
    await handler(req, res as never);

    const events = parseSseEvents(res.chunks);
    assert.equal(events.some((e) => e.type === 'error' && e.status === 502), true);
    assert.equal(res.writableEnded, true);
    assert.equal(guard.getStats().globalActive, 0);
  });

  it('cancels queued request while waiting for concurrency slot without blocking active request or invoking Gemini', async () => {
    const { createAiChatHandler } = await import('../server/aiChatHandler');
    const guard = new ConcurrencyGuard(1, 1);
    let releaseFirstStream!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirstStream = resolve;
    });
    const invokedPrompts: string[] = [];

    const handler = createAiChatHandler({
      concurrencyGuard: guard,
      discoverConnectedModels: makeConnectedDiscovery(),
      formatErrorMessage: () => ({ status: 500, message: 'err' }),
      slotWaitMs: 5_000,
      createGeminiClient: (() => ({
        interactions: {
          async create(params: { input?: Array<{ content?: Array<{ text?: string }> }> }) {
            const inputArr = Array.isArray(params.input) ? params.input : [];
            const text = inputArr[inputArr.length - 1]?.content?.[0]?.text ?? '';
            invokedPrompts.push(text);
            return {
              async *[Symbol.asyncIterator]() {
                if (text === 'first') await firstGate;
                yield { event_type: 'step.delta', delta: { type: 'text', text: `ok:${text}` } };
              },
            };
          },
        },
      })) as never,
    });

    const res1 = new MockExpressResponse();
    const res2 = new MockExpressResponse();
    const p1 = handler({ ip: '10.0.0.10', body: { prompt: 'first' } } as never, res1 as never);
    // Let first acquire active slot
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(guard.getStats().globalActive, 1);

    const p2 = handler({ ip: '10.0.0.10', body: { prompt: 'queued-second' } } as never, res2 as never);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(guard.getStats().waitingCount, 1);

    // Client 2 disconnects while queued
    res2.disconnectClient();
    await p2;
    assert.equal(guard.getStats().waitingCount, 0);
    assert.equal(guard.getStats().globalActive, 1);

    // Complete request 1 normally
    releaseFirstStream();
    await p1;
    assert.deepEqual(invokedPrompts, ['first']);
    assert.equal(guard.getStats().globalActive, 0);
    assert.equal(res1.writableEnded, true);
  });
});

describe('Follow-Up Priority 6: Rate-limit deployment scope metadata & external shared store support', () => {
  it('exposes explicit single-instance-memory scope in headers/429 responses and supports async shared-external stores', async () => {
    const {
      createRateLimitMiddleware,
      RATE_LIMIT_DEPLOYMENT_LIMITATION,
    } = await import('../server/requestProtection');
    assert.ok(RATE_LIMIT_DEPLOYMENT_LIMITATION.toLowerCase().includes('single') || RATE_LIMIT_DEPLOYMENT_LIMITATION.toLowerCase().includes('per server process'));

    const memStore = new InMemoryRateLimitStore();
    assert.equal(memStore.scope, 'single-instance-memory');
    const mwLocal = createRateLimitMiddleware({ name: 'test-ai', windowMs: 60_000, maxRequests: 1, store: memStore });

    const makeMockRes = () => {
      const headers = new Map<string, string>();
      let status = 200;
      let body: Record<string, unknown> | undefined;
      return {
        headers,
        getStatus: () => status,
        getBody: () => body,
        setHeader(k: string, v: string) {
          headers.set(k.toLowerCase(), v);
        },
        status(code: number) {
          status = code;
          return this;
        },
        json(payload: Record<string, unknown>) {
          body = payload;
          return this;
        },
      };
    };

    const resOk = makeMockRes();
    let nextCalled = 0;
    await mwLocal({ ip: '192.0.2.1' } as never, resOk as never, () => {
      nextCalled++;
    });
    assert.equal(nextCalled, 1);
    assert.equal(resOk.headers.get('x-ratelimit-scope'), 'single-instance-memory');

    const resBlocked = makeMockRes();
    await mwLocal({ ip: '192.0.2.1' } as never, resBlocked as never, () => {
      nextCalled++;
    });
    assert.equal(resBlocked.getStatus(), 429);
    assert.equal(resBlocked.getBody()?.scope, 'single-instance-memory');
    assert.equal(resBlocked.headers.get('x-ratelimit-scope'), 'single-instance-memory');

    // Async shared external store contract (e.g., Redis)
    const externalStore: import('../server/requestProtection').RateLimitStore = {
      scope: 'shared-external',
      async hit() {
        return { allowed: true, remaining: 42, resetAtMs: Date.now() + 60_000, retryAfterSec: 0 };
      },
    };
    const mwShared = createRateLimitMiddleware({ name: 'test-shared', windowMs: 60_000, maxRequests: 50, store: externalStore });
    const resShared = makeMockRes();
    await mwShared({ ip: '192.0.2.2' } as never, resShared as never, () => {
      nextCalled++;
    });
    assert.equal(nextCalled, 2);
    assert.equal(resShared.headers.get('x-ratelimit-scope'), 'shared-external');
    assert.equal(resShared.headers.get('x-ratelimit-remaining'), '42');
  });
});

describe('Outstanding Defect Priority 2: Real @google/genai SDK HTTP/SSE cancellation integration tests', () => {
  class RealSdkMockRes extends EventEmitter {
    statusCode = 200;
    headersSent = false;
    writableEnded = false;
    headers = new Map<string, string>();
    chunks: string[] = [];
    jsonBody: unknown = undefined;

    setHeader(k: string, v: string) {
      this.headers.set(k.toLowerCase(), v);
      return this;
    }
    status(code: number) {
      this.statusCode = code;
      return this;
    }
    json(body: unknown) {
      this.headersSent = true;
      this.jsonBody = body;
      this.writableEnded = true;
      return this;
    }
    write(chunk: string) {
      this.headersSent = true;
      this.chunks.push(chunk);
      return true;
    }
    end() {
      this.writableEnded = true;
      return this;
    }
    disconnectClient() {
      this.emit('close');
    }
  }

  function parseSse(chunks: string[]): Array<Record<string, unknown>> {
    return chunks
      .join('')
      .split('\n\n')
      .map((s) => s.trim())
      .filter((s) => s.startsWith('data: '))
      .map((s) => JSON.parse(s.slice(6)) as Record<string, unknown>);
  }

  function makeConnectedModels() {
    return async () => ({
      models: [
        {
          id: 'gemini-flash-latest',
          label: 'Gemini Flash Latest',
          shortLabel: 'Flash Latest',
          provider: 'Google Gemini',
          tier: 'fast' as const,
          badge: 'FLASH',
          thinkingLevel: 'low' as const,
          connected: true,
          description: 'Fast model',
        },
      ],
      error: null,
    });
  }

  async function startLocalSseServer(mode: 'hold-after-first' | 'stall-forever' | 'complete-normal') {
    const http = await import('node:http');
    let requestCount = 0;
    let closedCount = 0;
    const openTimers = new Set<ReturnType<typeof setTimeout>>();
    const activeResponses = new Set<import('node:http').ServerResponse>();
    const onCloseResolvers: Array<() => void> = [];

    const waitForClosed = (target: number, timeoutMs = 2_000) =>
      new Promise<boolean>((resolve) => {
        if (closedCount >= target) {
          resolve(true);
          return;
        }
        const timer = setTimeout(() => resolve(false), timeoutMs);
        const check = () => {
          if (closedCount >= target) {
            clearTimeout(timer);
            resolve(true);
          } else {
            onCloseResolvers.push(check);
          }
        };
        onCloseResolvers.push(check);
      });

    const server = http.createServer((req, res) => {
      requestCount++;
      activeResponses.add(res);
      let cleaned = false;
      const markClosed = () => {
        if (cleaned) return;
        cleaned = true;
        activeResponses.delete(res);
        closedCount++;
        const pending = onCloseResolvers.splice(0);
        for (const fn of pending) fn();
      };

      req.on('aborted', markClosed);
      res.on('close', markClosed);

      // Drain request body
      req.resume();
      req.on('end', () => {
        if (mode === 'stall-forever') {
          // Intentionally keep HTTP request hanging without sending headers until aborted
          const t = setTimeout(() => {
            openTimers.delete(t);
            if (!res.writableEnded) res.end();
          }, 15_000);
          t.unref();
          openTimers.add(t);
          return;
        }

        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });

        const firstEvent = JSON.stringify({
          event_type: 'step.delta',
          delta: { type: 'text', text: 'Real SDK chunk 1 ' },
        });
        res.write(`data: ${firstEvent}\n\n`);

        if (mode === 'complete-normal') {
          const secondEvent = JSON.stringify({
            event_type: 'step.delta',
            delta: { type: 'text', text: 'chunk 2' },
          });
          res.write(`data: ${secondEvent}\n\n`);
          res.write('data: [DONE]\n\n');
          res.end();
          return;
        }

        // hold-after-first: stay open until client aborts or long safety timeout
        const t = setTimeout(() => {
          openTimers.delete(t);
          if (!res.writableEnded) {
            res.write('data: [DONE]\n\n');
            res.end();
          }
        }, 15_000);
        t.unref();
        openTimers.add(t);
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Expected TCP address');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const close = async () => {
      for (const t of openTimers) clearTimeout(t);
      openTimers.clear();
      for (const r of activeResponses) r.destroy();
      activeResponses.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    };

    return {
      baseUrl,
      getRequestCount: () => requestCount,
      getClosedCount: () => closedCount,
      waitForClosed,
      close,
    };
  }

  it('cancels real @google/genai upstream HTTP SSE request on client disconnect and releases concurrency slot', async () => {
    const { GoogleGenAI } = await import('@google/genai');
    const { createAiChatHandler } = await import('../server/aiChatHandler');
    const upstream = await startLocalSseServer('hold-after-first');
    const guard = new ConcurrencyGuard(2, 1);

    try {
      const handler = createAiChatHandler({
        concurrencyGuard: guard,
        discoverConnectedModels: makeConnectedModels(),
        formatErrorMessage: (err) => ({
          status: 500,
          message: err instanceof Error ? err.message : 'err',
        }),
        createGeminiClient: () =>
          new GoogleGenAI({
            apiKey: 'local-test-placeholder-not-secret',
            httpOptions: { baseUrl: upstream.baseUrl },
          }),
      });

      const res = new RealSdkMockRes();
      const run = handler({ ip: '127.0.0.10', body: { prompt: 'Check real SDK cancel' } } as never, res as never);

      // Wait until real HTTP SSE chunk 1 flows through GoogleGenAI -> createAiChatHandler
      for (let i = 0; i < 60 && res.chunks.length < 2; i++) {
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.equal(upstream.getRequestCount(), 1);
      assert.equal(guard.getStats().globalActive, 1);
      assert.ok(res.chunks.some((c) => c.includes('Real SDK chunk 1')));

      // Disconnect downstream client mid-stream
      res.disconnectClient();
      await run;

      // Confirm REAL upstream TCP/HTTP request closed promptly (NOT held for 15s)
      const closedPromptly = await upstream.waitForClosed(1, 2_000);
      assert.equal(closedPromptly, true);
      assert.equal(guard.getStats().globalActive, 0);
      assert.equal(guard.getStats().activeClients, 0);
      assert.equal(guard.getStats().waitingCount, 0);
      assert.equal(res.listenerCount('close'), 0);
    } finally {
      await upstream.close();
    }
  });

  it('cancels real @google/genai interactions.create directly via explicit AbortController signal', async () => {
    const { GoogleGenAI } = await import('@google/genai');
    const upstream = await startLocalSseServer('hold-after-first');
    try {
      const realAi = new GoogleGenAI({
        apiKey: 'local-test-placeholder-not-secret',
        httpOptions: { baseUrl: upstream.baseUrl },
      });
      const ctrl = new AbortController();
      const stream = await realAi.interactions.create(
        {
          model: 'gemini-flash-latest',
          input: [{ type: 'user_input', content: [{ type: 'text', text: 'Abort me' }] }],
          stream: true,
          store: false,
        },
        { signal: ctrl.signal }
      );

      let receivedFirst = false;
      await assert.rejects(async () => {
        for await (const ev of stream) {
          if (ev.event_type === 'step.delta') {
            receivedFirst = true;
            ctrl.abort();
          }
        }
      });

      assert.equal(receivedFirst, true);
      assert.equal(ctrl.signal.aborted, true);
      assert.equal(await upstream.waitForClosed(1, 2_000), true);
    } finally {
      await upstream.close();
    }
  });

  it('enforces request timeout with real @google/genai SDK, emits 504 without retries, closes upstream socket, and releases slot', async () => {
    const { GoogleGenAI } = await import('@google/genai');
    const { createAiChatHandler } = await import('../server/aiChatHandler');
    const upstream = await startLocalSseServer('stall-forever');
    const guard = new ConcurrencyGuard(1, 1);

    try {
      const handler = createAiChatHandler({
        concurrencyGuard: guard,
        discoverConnectedModels: makeConnectedModels(),
        requestTimeoutMs: 120,
        formatErrorMessage: (err) => ({
          status: 500,
          message: err instanceof Error ? err.message : 'err',
        }),
        createGeminiClient: () =>
          new GoogleGenAI({
            apiKey: 'local-test-placeholder-not-secret',
            httpOptions: { baseUrl: upstream.baseUrl },
          }),
      });

      const res = new RealSdkMockRes();
      const startedAt = Date.now();
      await handler({ ip: '127.0.0.11', body: { prompt: 'Trigger timeout' } } as never, res as never);
      const elapsedMs = Date.now() - startedAt;

      assert.ok(elapsedMs < 2_500);
      assert.equal(upstream.getRequestCount(), 1, 'timeout abort must NOT trigger SDK retry loop');
      assert.equal(await upstream.waitForClosed(1, 2_000), true);
      assert.equal(res.writableEnded, true);
      assert.equal(guard.getStats().globalActive, 0);
      assert.equal(res.listenerCount('close'), 0);

      const events = parseSse(res.chunks);
      assert.equal(events.some((e) => e.type === 'error' && e.status === 504), true);
    } finally {
      await upstream.close();
    }
  });

  it('streams normal responses end-to-end with real @google/genai SDK and leaves zero leaked resources across repeated cancellations', async () => {
    const { GoogleGenAI } = await import('@google/genai');
    const { createAiChatHandler } = await import('../server/aiChatHandler');

    // 1. Normal completion
    const normalUpstream = await startLocalSseServer('complete-normal');
    const guard = new ConcurrencyGuard(2, 1);
    try {
      const handler = createAiChatHandler({
        concurrencyGuard: guard,
        discoverConnectedModels: makeConnectedModels(),
        formatErrorMessage: (err) => ({ status: 500, message: err instanceof Error ? err.message : 'err' }),
        createGeminiClient: () =>
          new GoogleGenAI({
            apiKey: 'local-test-placeholder-not-secret',
            httpOptions: { baseUrl: normalUpstream.baseUrl },
          }),
      });
      const res = new RealSdkMockRes();
      await handler({ ip: '127.0.0.12', body: { prompt: 'Normal real SDK stream' } } as never, res as never);
      res.disconnectClient(); // post-end close must not abort/error

      const events = parseSse(res.chunks);
      assert.equal(events[0]?.type, 'meta');
      assert.equal(events.filter((e) => e.type === 'delta').map((e) => e.text).join(''), 'Real SDK chunk 1 chunk 2');
      assert.equal(events[events.length - 1]?.type, 'done');
      assert.equal(res.writableEnded, true);
      assert.equal(res.listenerCount('close'), 0);
      assert.equal(guard.getStats().globalActive, 0);
    } finally {
      await normalUpstream.close();
    }

    // 2. Repeated cancellation stress check (5 cycles)
    const cancelUpstream = await startLocalSseServer('hold-after-first');
    try {
      const handler = createAiChatHandler({
        concurrencyGuard: guard,
        discoverConnectedModels: makeConnectedModels(),
        formatErrorMessage: (err) => ({ status: 500, message: err instanceof Error ? err.message : 'err' }),
        createGeminiClient: () =>
          new GoogleGenAI({
            apiKey: 'local-test-placeholder-not-secret',
            httpOptions: { baseUrl: cancelUpstream.baseUrl },
          }),
      });

      for (let cycle = 1; cycle <= 5; cycle++) {
        const res = new RealSdkMockRes();
        const run = handler({ ip: `127.0.0.${20 + cycle}`, body: { prompt: `Cancel cycle ${cycle}` } } as never, res as never);
        for (let i = 0; i < 60 && res.chunks.length < 2; i++) {
          await new Promise((r) => setTimeout(r, 10));
        }
        res.disconnectClient();
        await run;
        assert.equal(res.listenerCount('close'), 0);
        assert.equal(guard.getStats().globalActive, 0);
      }

      assert.equal(cancelUpstream.getRequestCount(), 5);
      assert.equal(await cancelUpstream.waitForClosed(5, 2_500), true);
      assert.equal(guard.getStats().globalActive, 0);
      assert.equal(guard.getStats().activeClients, 0);
      assert.equal(guard.getStats().waitingCount, 0);
    } finally {
      await cancelUpstream.close();
    }
  });
});

describe('Final Mandate Priority 4: Real @google/genai SDK model discovery cancellation & cache safety', () => {
  class DiscoveryMockRes extends EventEmitter {
    statusCode = 200;
    headersSent = false;
    writableEnded = false;
    headers = new Map<string, string>();
    chunks: string[] = [];
    jsonBody: unknown = undefined;

    setHeader(k: string, v: string) {
      this.headers.set(k.toLowerCase(), v);
      return this;
    }
    status(code: number) {
      this.statusCode = code;
      return this;
    }
    json(body: unknown) {
      this.headersSent = true;
      this.jsonBody = body;
      this.writableEnded = true;
      return this;
    }
    write(chunk: string) {
      this.headersSent = true;
      this.chunks.push(chunk);
      return true;
    }
    end() {
      this.writableEnded = true;
      return this;
    }
    disconnectClient() {
      this.emit('close');
    }
  }

  async function startLocalDiscoveryServer(
    behavior: 'stall' | 'normal' | 'paginate-then-stall' | 'stall-then-normal'
  ) {
    const http = await import('node:http');
    let discoveryRequests = 0;
    let generationRequests = 0;
    let closedDiscoveryCount = 0;
    let page2OpenedCount = 0;
    let page2ClosedCount = 0;
    let firstDiscoveryStartedResolve: (() => void) | null = null;
    const firstDiscoveryStarted = new Promise<void>((resolve) => {
      firstDiscoveryStartedResolve = resolve;
    });
    const openTimers = new Set<ReturnType<typeof setTimeout>>();
    const activeResponses = new Set<import('node:http').ServerResponse>();
    const waiters: Array<() => void> = [];
    const notify = () => {
      const pending = waiters.splice(0);
      for (const fn of pending) fn();
    };

    const waitFor = (predicate: () => boolean, timeoutMs = 2_500) =>
      new Promise<boolean>((resolve) => {
        if (predicate()) {
          resolve(true);
          return;
        }
        const timer = setTimeout(() => resolve(false), timeoutMs);
        const check = () => {
          if (predicate()) {
            clearTimeout(timer);
            resolve(true);
          } else {
            waiters.push(check);
          }
        };
        waiters.push(check);
      });

    const server = http.createServer((req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (url.pathname.includes('/interactions')) {
        generationRequests++;
        req.resume();
        req.on('end', () => {
          res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
          res.write(
            `data: ${JSON.stringify({ event_type: 'step.delta', delta: { type: 'text', text: 'ok' } })}\n\n`
          );
          res.write('data: [DONE]\n\n');
          res.end();
        });
        return;
      }

      if (url.pathname.endsWith('/models')) {
        discoveryRequests++;
        const reqNum = discoveryRequests;
        const pageToken = url.searchParams.get('pageToken');
        const isPage2 = Boolean(pageToken);
        if (isPage2) page2OpenedCount++;

        activeResponses.add(res);
        let cleaned = false;
        const markClosed = () => {
          if (cleaned) return;
          cleaned = true;
          activeResponses.delete(res);
          closedDiscoveryCount++;
          if (isPage2) page2ClosedCount++;
          notify();
        };
        req.on('aborted', markClosed);
        res.on('close', markClosed);

        req.resume();
        req.on('end', () => {
          if (reqNum === 1 && firstDiscoveryStartedResolve) {
            firstDiscoveryStartedResolve();
            firstDiscoveryStartedResolve = null;
          }

          if (behavior === 'stall' || (behavior === 'stall-then-normal' && reqNum === 1)) {
            const t = setTimeout(() => {
              openTimers.delete(t);
              if (!res.writableEnded) res.end();
            }, 15_000);
            t.unref();
            openTimers.add(t);
            return;
          }

          if (behavior === 'paginate-then-stall') {
            if (!isPage2) {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  models: [{ name: 'models/gemini-helium' }],
                  nextPageToken: 'page-2-token',
                })
              );
              return;
            }
            const t = setTimeout(() => {
              openTimers.delete(t);
              if (!res.writableEnded) res.end();
            }, 15_000);
            t.unref();
            openTimers.add(t);
            return;
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              models: [
                { name: 'models/gemini-4-hydrogen' },
                { name: 'models/gemini-helium' },
                { name: 'models/gemini-flash-latest' },
                { name: 'models/gemini-3.5-flash-lite' },
                { name: 'models/gemini-3.8-flash' },
              ],
            })
          );
        });
        return;
      }

      res.writeHead(404);
      res.end('not found');
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Expected TCP address');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const close = async () => {
      for (const t of openTimers) clearTimeout(t);
      openTimers.clear();
      for (const r of activeResponses) r.destroy();
      activeResponses.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    };

    return {
      baseUrl,
      firstDiscoveryStarted,
      getDiscoveryRequests: () => discoveryRequests,
      getGenerationRequests: () => generationRequests,
      getClosedDiscoveryCount: () => closedDiscoveryCount,
      getPage2OpenedCount: () => page2OpenedCount,
      getPage2ClosedCount: () => page2ClosedCount,
      waitForClosed: (target: number, timeoutMs = 2_500) =>
        waitFor(() => closedDiscoveryCount >= target, timeoutMs),
      waitForPage2Closed: (target: number, timeoutMs = 2_500) =>
        waitFor(() => page2ClosedCount >= target, timeoutMs),
      close,
    };
  }

  it('Test A: cancels real @google/genai model discovery on client disconnect and releases slot/listeners', async () => {
    const { GoogleGenAI } = await import('@google/genai');
    const { createAiChatHandler } = await import('../server/aiChatHandler');
    const { createModelDiscoveryCache } = await import('../server/aiModels');

    const upstream = await startLocalDiscoveryServer('stall');
    const guard = new ConcurrencyGuard(2, 1);
    const cache = createModelDiscoveryCache({
      createClient: () =>
        new GoogleGenAI({
          apiKey: 'local-test-placeholder-not-secret',
          httpOptions: { baseUrl: upstream.baseUrl },
        }),
    });

    try {
      const handler = createAiChatHandler({
        concurrencyGuard: guard,
        discoverConnectedModels: cache.discover,
        formatErrorMessage: (err) => ({ status: 500, message: err instanceof Error ? err.message : 'err' }),
        createGeminiClient: () =>
          new GoogleGenAI({
            apiKey: 'local-test-placeholder-not-secret',
            httpOptions: { baseUrl: upstream.baseUrl },
          }),
      });

      const res = new DiscoveryMockRes();
      const run = handler({ ip: '127.0.1.1', body: { prompt: 'Check model discovery abort' } } as never, res as never);
      await upstream.firstDiscoveryStarted;

      assert.equal(upstream.getDiscoveryRequests(), 1);
      assert.equal(guard.getStats().globalActive, 1);

      res.disconnectClient();
      await run;

      assert.equal(await upstream.waitForClosed(1, 2_000), true);
      assert.equal(upstream.getGenerationRequests(), 0);
      assert.equal(guard.getStats().globalActive, 0);
      assert.equal(guard.getStats().waitingCount, 0);
      assert.equal(res.listenerCount('close'), 0);
      assert.equal(cache.getSnapshot(), null);
    } finally {
      await upstream.close();
    }
  });

  it('Test B: enforces request timeout during real @google/genai model discovery, returns HTTP 504, performs no retry, and starts 0 generation requests', async () => {
    const { GoogleGenAI } = await import('@google/genai');
    const { createAiChatHandler } = await import('../server/aiChatHandler');
    const { createModelDiscoveryCache } = await import('../server/aiModels');

    const upstream = await startLocalDiscoveryServer('stall');
    const guard = new ConcurrencyGuard(1, 1);
    const cache = createModelDiscoveryCache({
      createClient: () =>
        new GoogleGenAI({
          apiKey: 'local-test-placeholder-not-secret',
          httpOptions: { baseUrl: upstream.baseUrl },
        }),
    });

    try {
      const handler = createAiChatHandler({
        concurrencyGuard: guard,
        discoverConnectedModels: cache.discover,
        requestTimeoutMs: 120,
        formatErrorMessage: (err) => ({ status: 500, message: err instanceof Error ? err.message : 'err' }),
        createGeminiClient: () =>
          new GoogleGenAI({
            apiKey: 'local-test-placeholder-not-secret',
            httpOptions: { baseUrl: upstream.baseUrl },
          }),
      });

      const res = new DiscoveryMockRes();
      const startedAt = Date.now();
      await handler({ ip: '127.0.1.2', body: { prompt: 'Trigger discovery timeout' } } as never, res as never);
      const elapsedMs = Date.now() - startedAt;

      assert.ok(elapsedMs < 2_500);
      assert.equal(res.statusCode, 504);
      assert.equal(res.writableEnded, true);
      assert.equal(upstream.getDiscoveryRequests(), 1, 'timeout abort must NOT retry discovery');
      assert.equal(upstream.getGenerationRequests(), 0, 'generation must NOT start after discovery timeout');
      assert.equal(await upstream.waitForClosed(1, 2_000), true);
      assert.equal(guard.getStats().globalActive, 0);
      assert.equal(guard.getStats().waitingCount, 0);
      assert.equal(res.listenerCount('close'), 0);
      assert.equal(cache.getSnapshot(), null);
    } finally {
      await upstream.close();
    }
  });

  it('Test C: aborted discovery never poisons cache so a subsequent request succeeds cleanly', async () => {
    const { GoogleGenAI } = await import('@google/genai');
    const { createModelDiscoveryCache } = await import('../server/aiModels');

    const upstream = await startLocalDiscoveryServer('stall-then-normal');
    const cache = createModelDiscoveryCache({
      createClient: () =>
        new GoogleGenAI({
          apiKey: 'local-test-placeholder-not-secret',
          httpOptions: { baseUrl: upstream.baseUrl },
        }),
      ttlMs: 45_000,
    });

    try {
      // Pre-aborted signal makes zero upstream requests and leaves cache empty
      const preCtrl = new AbortController();
      preCtrl.abort();
      const preRes = await cache.discover(false, preCtrl.signal);
      assert.equal(preRes.aborted, true);
      assert.equal(upstream.getDiscoveryRequests(), 0);
      assert.equal(cache.getSnapshot(), null);

      // Abort mid-flight on request #1
      const ctrl1 = new AbortController();
      const p1 = cache.discover(false, ctrl1.signal);
      await upstream.firstDiscoveryStarted;
      ctrl1.abort();
      const res1 = await p1;
      assert.equal(res1.aborted, true);
      assert.equal(res1.models.length, 0);
      assert.equal(await upstream.waitForClosed(1, 2_000), true);
      assert.equal(cache.getSnapshot(), null, 'aborted discovery must NOT be cached');

      // Fresh request #2 succeeds and populates cache
      const res2 = await cache.discover(false);
      assert.equal(res2.aborted, undefined);
      assert.equal(res2.error, null);
      assert.deepEqual(
        res2.models.map((m) => m.id),
        ['gemini-4-hydrogen', 'gemini-helium', 'gemini-flash-latest']
      );
      assert.equal(upstream.getDiscoveryRequests(), 2);
      assert.equal(cache.getSnapshot()?.models.length, 3);

      // Cached request #3 hits cache without calling upstream again
      const res3 = await cache.discover(false);
      assert.equal(res3.models.length, 3);
      assert.equal(upstream.getDiscoveryRequests(), 2);
    } finally {
      await upstream.close();
    }
  });

  it('Test D: normal real @google/genai model discovery returns verified supported models', async () => {
    const { GoogleGenAI } = await import('@google/genai');
    const { probeSupportedGeminiModels } = await import('../server/aiModels');

    const upstream = await startLocalDiscoveryServer('normal');
    try {
      const client = new GoogleGenAI({
        apiKey: 'local-test-placeholder-not-secret',
        httpOptions: { baseUrl: upstream.baseUrl },
      });
      const result = await probeSupportedGeminiModels(client);
      assert.equal(result.error, null);
      assert.equal(result.aborted, undefined);
      assert.deepEqual(
        result.models.map((m) => m.id),
        ['gemini-4-hydrogen', 'gemini-helium', 'gemini-flash-latest']
      );
      assert.equal(upstream.getDiscoveryRequests(), 1);
    } finally {
      await upstream.close();
    }
  });

  it('Test E: abort while iterating paginated real @google/genai model-list results closes page 2 promptly', async () => {
    const { GoogleGenAI } = await import('@google/genai');
    const { probeSupportedGeminiModels } = await import('../server/aiModels');

    const upstream = await startLocalDiscoveryServer('paginate-then-stall');
    try {
      const client = new GoogleGenAI({
        apiKey: 'local-test-placeholder-not-secret',
        httpOptions: { baseUrl: upstream.baseUrl },
      });
      const ctrl = new AbortController();
      const discoveryPromise = probeSupportedGeminiModels(client, 120, ctrl.signal);

      // Wait until page 2 request is opened after page 1 item iteration
      for (let i = 0; i < 60 && upstream.getPage2OpenedCount() < 1; i++) {
        await new Promise((r) => setTimeout(r, 10));
      }
      assert.equal(upstream.getPage2OpenedCount(), 1);

      ctrl.abort();
      const result = await discoveryPromise;
      assert.equal(result.aborted, true);
      assert.equal(result.models.length, 0);
      assert.equal(await upstream.waitForPage2Closed(1, 2_000), true);
    } finally {
      await upstream.close();
    }
  });
});


