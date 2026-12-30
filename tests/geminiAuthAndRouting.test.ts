import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, it } from 'node:test';
import { createAiChatHandler } from '../server/aiChatHandler.ts';
import {
  classifyGeminiError,
  createModelDiscoveryCache,
  ModelCircuitBreaker,
  probeSupportedGeminiModels,
  selectFailoverModel,
  selectOptimumModel,
  type ConnectedAiModel,
  type ModelListClient,
} from '../server/aiModels.ts';
import {
  buildGeminiAuthDiagnostics,
  createSharedGeminiClient,
  MISSING_GEMINI_CREDENTIAL_MESSAGE,
  resolveGeminiCredential,
  sanitizeGeminiDiagnosticText,
} from '../server/geminiAuth.ts';
import { ConcurrencyGuard } from '../server/requestProtection.ts';

class MockRes extends EventEmitter {
  statusCode = 200;
  headers: Record<string, string> = {};
  writableEnded = false;
  chunks: string[] = [];
  jsonBody: unknown = null;

  status(code: number): this {
    this.statusCode = code;
    return this;
  }

  setHeader(k: string, v: string): this {
    this.headers[k.toLowerCase()] = v;
    return this;
  }

  flushHeaders(): void {
    // no-op
  }

  write(chunk: string): boolean {
    this.chunks.push(String(chunk));
    return true;
  }

  json(body: unknown): this {
    this.jsonBody = body;
    this.writableEnded = true;
    this.emit('finish');
    return this;
  }

  end(chunk?: string): this {
    if (chunk) this.chunks.push(String(chunk));
    this.writableEnded = true;
    this.emit('finish');
    return this;
  }
}

function makeMockModelClient(ids: string[], throwErr?: Error): ModelListClient {
  return {
    models: {
      async list() {
        if (throwErr) throw throwErr;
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

function parseSseEvents(chunks: string[]): Array<Record<string, unknown>> {
  return chunks
    .join('')
    .split('\n\n')
    .map((block) => block.trim())
    .filter((block) => block.startsWith('data: '))
    .map((block) => JSON.parse(block.slice(6)) as Record<string, unknown>);
}

const ALL_THREE_CONNECTED: ConnectedAiModel[] = [
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    shortLabel: 'Gemini 4H',
    provider: 'Google Gemini',
    tier: 'reasoning',
    badge: 'REASONING',
    description: 'Reasoning model',
    thinkingLevel: 'high',
    connected: true,
  },
  {
    id: 'gemini-helium',
    label: 'Gemini 4 Flash (Helium)',
    shortLabel: 'Gemini Helium',
    provider: 'Google Gemini',
    tier: 'balanced',
    badge: 'FAST',
    description: 'Balanced model',
    thinkingLevel: 'low',
    connected: true,
  },
  {
    id: 'gemini-flash-latest',
    label: 'Gemini Flash Latest',
    shortLabel: 'Flash Latest',
    provider: 'Google Gemini',
    tier: 'fast',
    badge: 'FLASH',
    description: 'Fallback model',
    thinkingLevel: 'low',
    connected: true,
  },
];

describe('Gemini AI Studio-managed authentication and routing recovery', () => {
  it('1. prefers GEMINI_API_KEY when both GEMINI_API_KEY and GOOGLE_API_KEY are set', () => {
    const res = resolveGeminiCredential({
      GEMINI_API_KEY: 'test-gemini-primary-value',
      GOOGLE_API_KEY: 'test-google-fallback-value',
    });
    assert.equal(res.detected, true);
    assert.equal(res.source, 'GEMINI_API_KEY');
    assert.equal(res.apiKey, 'test-gemini-primary-value');
    assert.equal(res.placeholderRejected, false);
  });

  it('2. falls back to GOOGLE_API_KEY when GEMINI_API_KEY is missing', () => {
    const res = resolveGeminiCredential({
      GOOGLE_API_KEY: 'test-google-only-value',
    });
    assert.equal(res.detected, true);
    assert.equal(res.source, 'GOOGLE_API_KEY');
    assert.equal(res.apiKey, 'test-google-only-value');

    const created = createSharedGeminiClient({
      GOOGLE_API_KEY: 'test-google-only-value',
    });
    assert.ok(created.client);
    assert.deepEqual(created.diagnostics, {
      credentialDetected: true,
      credentialSource: 'GOOGLE_API_KEY',
      clientInitialized: true,
    });
  });

  it('3. handles missing credentials cleanly without initializing a client', () => {
    const res = resolveGeminiCredential({});
    assert.equal(res.detected, false);
    assert.equal(res.source, null);
    assert.equal(res.apiKey, null);

    const created = createSharedGeminiClient({});
    assert.equal(created.client, null);
    assert.deepEqual(created.diagnostics, {
      credentialDetected: false,
      credentialSource: null,
      clientInitialized: false,
    });
  });

  it('4. rejects empty, whitespace, and placeholder values and falls through to valid GOOGLE_API_KEY', () => {
    for (const bad of ['', '   ', 'MY_GEMINI_API_KEY', 'YOUR_API_KEY', 'REPLACE_ME', '<insert-key>', 'TODO']) {
      const onlyBad = resolveGeminiCredential({ GEMINI_API_KEY: bad });
      assert.equal(onlyBad.detected, false, `expected placeholder rejected: ${bad}`);
      assert.equal(onlyBad.apiKey, null);
      assert.equal(onlyBad.placeholderRejected, true);
    }

    const fallback = resolveGeminiCredential({
      GEMINI_API_KEY: 'MY_GEMINI_API_KEY',
      GOOGLE_API_KEY: 'valid-managed-google-value',
    });
    assert.equal(fallback.detected, true);
    assert.equal(fallback.source, 'GOOGLE_API_KEY');
    assert.equal(fallback.placeholderRejected, true);
  });

  it('5. uses one shared credential resolver path for both model discovery and chat execution', async () => {
    let resolverCalls = 0;
    const sharedEnv = { GOOGLE_API_KEY: 'shared-managed-token-xyz' };
    const sharedMockClient = {
      models: makeMockModelClient(['gemini-4-hydrogen', 'gemini-helium', 'gemini-flash-latest']).models,
      interactions: {
        async create() {
          return {
            async *[Symbol.asyncIterator]() {
              yield { event_type: 'step.delta', delta: { type: 'text', text: 'Verified reply.' } };
            },
          };
        },
      },
    };

    const sharedResolver = () => {
      resolverCalls++;
      const auth = createSharedGeminiClient(sharedEnv);
      return {
        client: auth.client ? (sharedMockClient as never) : null,
        diagnostics: auth.diagnostics,
      };
    };

    const cache = createModelDiscoveryCache({
      createClient: () => sharedResolver().client,
      createClientWithDiagnostics: sharedResolver,
    });

    const discovery = await cache.discover(true);
    assert.equal(resolverCalls, 1);
    assert.equal(discovery.error, null);
    assert.equal(discovery.models.length, 3);
    assert.deepEqual(discovery.diagnostics, {
      credentialDetected: true,
      credentialSource: 'GOOGLE_API_KEY',
      clientInitialized: true,
      modelDiscoveryOk: true,
    });

    const handler = createAiChatHandler({
      createGeminiClient: () => sharedResolver().client,
      createGeminiClientWithDiagnostics: sharedResolver,
      discoverConnectedModels: (force, signal) => cache.discover(force, signal),
      concurrencyGuard: new ConcurrencyGuard(2, 1),
      formatErrorMessage: (err) => ({ status: 500, message: classifyGeminiError(err).summary }),
    });

    const req = { ip: '127.0.0.1', body: { prompt: 'hi', requestedModel: 'auto' } } as never;
    const res = new MockRes();
    await handler(req, res as never);
    assert.equal(res.statusCode, 200);
    assert.equal(resolverCalls, 2); // Cached discovery reused; chat resolved via the exact same shared factory
    const events = parseSseEvents(res.chunks);
    assert.ok(events.some((e) => e.type === 'delta' && e.text === 'Verified reply.'));
  });

  it('6. never leaks credential values in diagnostics, error classification, or HTTP responses', async () => {
    const fakeSecret = 'AIzaSyFakeSecretValueForLeakTest123456789';
    const env = { GOOGLE_API_KEY: fakeSecret };
    const resolution = resolveGeminiCredential(env);
    const diag = buildGeminiAuthDiagnostics(resolution, {
      clientInitialized: true,
      modelDiscoveryOk: false,
    });
    assert.equal(JSON.stringify(diag).includes(fakeSecret), false);
    assert.deepEqual(Object.keys(diag).sort(), [
      'clientInitialized',
      'credentialDetected',
      'credentialSource',
      'modelDiscoveryOk',
    ]);

    const redacted = sanitizeGeminiDiagnosticText(
      `Upstream failed for key ${fakeSecret} with status 403`,
      env
    );
    assert.equal(redacted.includes(fakeSecret), false);
    assert.ok(redacted.includes('[REDACTED]'));

    const prevGoogle = process.env.GOOGLE_API_KEY;
    process.env.GOOGLE_API_KEY = fakeSecret;
    try {
      const classified = classifyGeminiError(new Error(`Bad request echoing ${fakeSecret}`));
      assert.equal(classified.summary.includes(fakeSecret), false);
      assert.ok(classified.summary.includes('[REDACTED]'));

      const probe = await probeSupportedGeminiModels(
        makeMockModelClient([], new Error(`403 API_KEY_INVALID key=${fakeSecret}`))
      );
      assert.equal((probe.error || '').includes(fakeSecret), false);
      assert.equal(probe.diagnostics?.modelDiscoveryOk, false);
    } finally {
      if (prevGoogle === undefined) delete process.env.GOOGLE_API_KEY;
      else process.env.GOOGLE_API_KEY = prevGoogle;
    }
  });

  it('7. discovers only verified supported models and attaches accurate diagnostics', async () => {
    const probe = await probeSupportedGeminiModels(
      makeMockModelClient([
        'gemini-4-hydrogen',
        'gemini-helium',
        'gemini-flash-latest',
        'gemini-3.5-flash-lite',
        'gemini-2.0-flash',
        'gemini-4-neon',
      ]),
      120,
      undefined,
      {
        credentialDetected: true,
        credentialSource: 'GOOGLE_API_KEY',
        clientInitialized: true,
      }
    );
    assert.equal(probe.error, null);
    assert.deepEqual(
      probe.models.map((m) => m.id),
      ['gemini-4-hydrogen', 'gemini-helium', 'gemini-flash-latest']
    );
    assert.ok(probe.models.every((m) => m.connected === true));
    assert.deepEqual(probe.diagnostics, {
      credentialDetected: true,
      credentialSource: 'GOOGLE_API_KEY',
      clientInitialized: true,
      modelDiscoveryOk: true,
    });
  });

  it('8. routes deep reasoning to Hydrogen, normal chart commands to Helium, and short lookups to Flash Latest', () => {
    const deep = selectOptimumModel(
      'Run a multi-timeframe volatility regime backtest with Sharpe and drawdown stress-test analysis',
      ALL_THREE_CONNECTED,
      false,
      0
    );
    assert.equal(deep?.model.id, 'gemini-4-hydrogen');

    const chartCmd = selectOptimumModel('add ema 20 to the chart', ALL_THREE_CONNECTED, false, 0);
    assert.equal(chartCmd?.model.id, 'gemini-helium');

    const shortLookup = selectOptimumModel('hi there', ALL_THREE_CONNECTED, false, 0);
    assert.equal(shortLookup?.model.id, 'gemini-flash-latest');
  });

  it('9. fails over from Hydrogen/Helium to Gemini Flash Latest on eligible quota or rate failures', () => {
    const breaker = new ModelCircuitBreaker();
    const quotaErr = classifyGeminiError(new Error('RESOURCE_EXHAUSTED: quota exceeded'));
    assert.equal(quotaErr.category, 'quota_exhausted');
    assert.equal(quotaErr.failoverEligible, true);

    breaker.recordFailure('gemini-4-hydrogen', 'quota_exhausted');
    const failoverFromHydrogen = selectFailoverModel(
      'gemini-4-hydrogen',
      quotaErr,
      ALL_THREE_CONNECTED,
      breaker
    );
    assert.equal(failoverFromHydrogen?.model.id, 'gemini-flash-latest');

    const failoverFromHelium = selectFailoverModel(
      'gemini-helium',
      classifyGeminiError(new Error('429 rate limit exceeded')),
      ALL_THREE_CONNECTED,
      breaker
    );
    assert.equal(failoverFromHelium?.model.id, 'gemini-flash-latest');
  });

  it('10. pauses cleanly with HTTP 429 and no paid fallback when all free-tier models are quota-exhausted', async () => {
    const breaker = new ModelCircuitBreaker();
    for (const m of ALL_THREE_CONNECTED) {
      breaker.recordFailure(m.id, 'quota_exhausted');
    }

    const handler = createAiChatHandler({
      createGeminiClient: () =>
        ({
          interactions: {
            async create() {
              throw new Error('Should not be invoked when all free-tier models are exhausted');
            },
          },
        }) as never,
      discoverConnectedModels: async () => ({
        models: ALL_THREE_CONNECTED,
        error: null,
        diagnostics: {
          credentialDetected: true,
          credentialSource: 'GEMINI_API_KEY',
          clientInitialized: true,
          modelDiscoveryOk: true,
        },
      }),
      circuitBreaker: breaker,
      concurrencyGuard: new ConcurrencyGuard(2, 1),
      formatErrorMessage: (err) => ({ status: 500, message: classifyGeminiError(err).summary }),
    });

    const req = { ip: '127.0.0.1', body: { prompt: 'analyze btc', requestedModel: 'auto' } } as never;
    const res = new MockRes();
    await handler(req, res as never);

    assert.equal(res.statusCode, 429);
    const body = res.jsonBody as { quotaExhausted?: boolean; error?: string };
    assert.equal(body.quotaExhausted, true);
    assert.match(body.error || '', /without using any paid fallback/i);
  });

  it('11. returns accurate missing-credential diagnostic on HTTP 503 and does not reject when GOOGLE_API_KEY client is present', async () => {
    const missingHandler = createAiChatHandler({
      createGeminiClient: () => null,
      createGeminiClientWithDiagnostics: () => createSharedGeminiClient({}),
      discoverConnectedModels: async () => ({ models: [], error: MISSING_GEMINI_CREDENTIAL_MESSAGE }),
      concurrencyGuard: new ConcurrencyGuard(2, 1),
      formatErrorMessage: () => ({ status: 500, message: 'err' }),
    });

    const resMissing = new MockRes();
    await missingHandler(
      { ip: '127.0.0.1', body: { prompt: 'hello', requestedModel: 'auto' } } as never,
      resMissing as never
    );
    assert.equal(resMissing.statusCode, 503);
    const missingBody = resMissing.jsonBody as {
      error?: string;
      diagnostics?: Record<string, unknown>;
    };
    assert.equal(missingBody.error, MISSING_GEMINI_CREDENTIAL_MESSAGE);
    assert.doesNotMatch(missingBody.error || '', /purchase|upgrade to paid/i);
    assert.deepEqual(missingBody.diagnostics, {
      credentialDetected: false,
      credentialSource: null,
      clientInitialized: false,
      modelDiscoveryOk: false,
    });

    // When GOOGLE_API_KEY is supplied, chat succeeds end-to-end (no missing-key rejection).
    const googleAuth = createSharedGeminiClient({ GOOGLE_API_KEY: 'managed-google-token-abc' });
    assert.ok(googleAuth.client);
    const workingHandler = createAiChatHandler({
      createGeminiClient: () => googleAuth.client,
      createGeminiClientWithDiagnostics: () => ({
        client: {
          interactions: {
            async create() {
              return {
                async *[Symbol.asyncIterator]() {
                  yield { event_type: 'step.delta', delta: { type: 'text', text: 'Helium ready.' } };
                },
              };
            },
          },
        } as never,
        diagnostics: googleAuth.diagnostics,
      }),
      discoverConnectedModels: async () => ({
        models: ALL_THREE_CONNECTED,
        error: null,
        diagnostics: { ...googleAuth.diagnostics, modelDiscoveryOk: true },
      }),
      concurrencyGuard: new ConcurrencyGuard(2, 1),
      formatErrorMessage: () => ({ status: 500, message: 'err' }),
    });

    const resOk = new MockRes();
    await workingHandler(
      { ip: '127.0.0.1', body: { prompt: 'Check the current RSI trend on BTC', requestedModel: 'auto' } } as never,
      resOk as never
    );
    assert.equal(resOk.statusCode, 200);
    const events = parseSseEvents(resOk.chunks);
    const meta = events.find((e) => e.type === 'meta');
    assert.equal(meta?.routedModelId, 'gemini-helium');
    assert.ok(events.some((e) => e.type === 'delta' && e.text === 'Helium ready.'));
  });
});
