import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { GoogleGenAI } from '@google/genai';
import { createAiChatHandler } from './server/aiChatHandler.ts';
import {
  createClarificationVerifyHandler,
  createExecutionVerifyHandler,
  createServerProcessId,
  InMemoryClarificationReplayStore,
  validateClarificationRuntimeConfig,
} from './server/clarificationGrant.ts';
import {
  classifyGeminiError,
  createModelDiscoveryCache,
  type ConnectedAiModel,
  type ModelDiscoveryResult,
} from './server/aiModels.ts';
import {
  createSharedGeminiClient,
  sanitizeGeminiDiagnosticText,
  type SharedGeminiClientResult,
} from './server/geminiAuth.ts';
import { createBinanceRouter } from './server/binanceProxy.ts';
import { createMarketDataSubsystem } from './server/marketData/router.ts';
import {
  bindClientDisconnect,
  ConcurrencyGuard,
  createRateLimitMiddleware,
} from './server/requestProtection.ts';

export type { ConnectedAiModel };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PROBE_TTL_MS = 45_000;

function getRuntimeGeminiEnv(): {
  GEMINI_API_KEY: string | undefined;
  GOOGLE_API_KEY: string | undefined;
} {
  return {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GOOGLE_API_KEY: process.env.GOOGLE_API_KEY,
  };
}

function getSharedGeminiClientWithDiagnostics(): SharedGeminiClientResult {
  return createSharedGeminiClient(getRuntimeGeminiEnv());
}

function createGeminiClient(): GoogleGenAI | null {
  return getSharedGeminiClientWithDiagnostics().client;
}

const modelDiscoveryCache = createModelDiscoveryCache({
  createClient: createGeminiClient,
  createClientWithDiagnostics: getSharedGeminiClientWithDiagnostics,
  ttlMs: PROBE_TTL_MS,
});

async function discoverConnectedModels(
  force = false,
  signal?: AbortSignal
): Promise<ModelDiscoveryResult> {
  return modelDiscoveryCache.discover(force, signal);
}

function formatErrorMessage(err: unknown): { status: number; message: string } {
  const classified = classifyGeminiError(err);
  const envSnapshot = getRuntimeGeminiEnv();
  if (classified.category === 'quota_exhausted' || classified.category === 'rate_limit') {
    return {
      status: 429,
      message: sanitizeGeminiDiagnosticText(
        `${classified.summary} Automatic failover applies only across available free-tier Gemini models; otherwise requests pause cleanly with your conversation state preserved.`,
        envSnapshot
      ),
    };
  }
  return {
    status: classified.statusHint,
    message: sanitizeGeminiDiagnosticText(classified.summary, envSnapshot),
  };
}

async function startServer() {
  const app = express();
  if (process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true') {
    app.set('trust proxy', 1);
  }

  app.use(express.json({ limit: '512kb' }));
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    const e = (err && typeof err === 'object' ? err : {}) as {
      type?: string;
      status?: number;
      message?: string;
    };
    const errType = e.type;
    const errStatus = e.status;
    if (errType === 'entity.parse.failed' || (err instanceof SyntaxError && errStatus === 400)) {
      res.status(400).json({ error: 'Malformed JSON request body.' });
      return;
    }
    if (errType === 'entity.too.large' || errStatus === 413) {
      res.status(413).json({ error: 'Request payload exceeds the 512KB limit.' });
      return;
    }
    next(err);
  });

  app.use('/api/binance', createBinanceRouter());

  const marketDataLimiter = createRateLimitMiddleware({
    name: 'market-data',
    windowMs: 60_000,
    maxRequests: 120,
    message: 'Market data request rate limit exceeded. Please retry shortly.',
  });
  const marketDataSubsystem = createMarketDataSubsystem({ startScheduler: true });
  app.use('/api/market-data', marketDataLimiter, marketDataSubsystem.router);

  const aiModelsLimiter = createRateLimitMiddleware({
    name: 'ai-models',
    windowMs: 60_000,
    maxRequests: 30,
    message: 'AI model discovery rate limit exceeded. Retry shortly.',
  });
  const aiChatLimiter = createRateLimitMiddleware({
    name: 'ai-chat',
    windowMs: 60_000,
    maxRequests: 15,
    message: 'AI chat rate limit exceeded (15 requests/minute). Please wait before sending another prompt.',
  });
  const calendarLimiter = createRateLimitMiddleware({
    name: 'calendar',
    windowMs: 60_000,
    maxRequests: 30,
    message: 'Calendar request rate limit exceeded. Retry shortly.',
  });
  const aiChatConcurrency = new ConcurrencyGuard(8, 2);
  const clarificationVerifyLimiter = createRateLimitMiddleware({
    name: 'ai-clarification-verify',
    windowMs: 60_000,
    maxRequests: 30,
    message: 'Too many clarification verification attempts. Please retry shortly.',
  });
  const clarificationReplayStore = new InMemoryClarificationReplayStore();
  const clarificationServerProcessId = createServerProcessId();
  const clarRuntimeCheck = validateClarificationRuntimeConfig({
    replayStore: clarificationReplayStore,
  });
  if (!clarRuntimeCheck.ok || clarRuntimeCheck.messages.length > 0) {
    for (const msg of clarRuntimeCheck.messages) {
      console.warn(`[MEVO Clarification Security] ${msg}`);
    }
  }

  app.get('/api/ai/models', aiModelsLimiter, async (req: Request, res: Response) => {
    const force = req.query.refresh === '1';
    const controller = new AbortController();
    const unbind = bindClientDisconnect(res, controller);
    try {
      const { models, error, aborted, diagnostics } = await discoverConnectedModels(
        force,
        controller.signal
      );
      if (aborted || controller.signal.aborted || res.writableEnded) {
        return;
      }
      res.json({
        autoSupported: true,
        models,
        error,
        ...(diagnostics ? { diagnostics } : {}),
      });
    } finally {
      unbind();
    }
  });

  // Live Economic Calendar + Binance USD-M Funding Schedule (30m cache for macro events, 15s for funding)
  let calendarCache: {
    ts: number;
    eventsTs: number;
    eventsLastAttemptTs: number;
    eventsStatus: number | null;
    eventsError: string | null;
    events: Array<{
      title: string;
      country: string;
      dateIso: string;
      timestampMs: number;
      impact: string;
      actual?: string;
      forecast: string;
      previous: string;
    }>;
    funding: { symbol: string; markPrice: number; lastFundingRate: number; nextFundingTime: number } | null;
    fundingList: Array<{ symbol: string; markPrice: number; indexPrice: number; lastFundingRate: number; nextFundingTime: number }>;
    fundingTs: number;
    fundingLastAttemptTs: number;
    fundingStatus: number | null;
    fundingError: string | null;
  } | null = null;

  app.get('/api/calendar', calendarLimiter, async (req: Request, res: Response) => {
    const force = req.query.refresh === '1';
    const now = Date.now();
    const EVENT_TTL_MS = 1_800_000;
    const FUNDING_TTL_MS = 15_000;
    const FAILURE_BACKOFF_MS = 60_000;

    const fundingHealthyFresh = Boolean(
      calendarCache &&
        calendarCache.fundingStatus === 200 &&
        !calendarCache.fundingError &&
        calendarCache.fundingList.length > 0 &&
        calendarCache.fundingTs > 0 &&
        now - calendarCache.fundingTs < FUNDING_TTL_MS
    );
    const fundingFailureBackoff = Boolean(
      calendarCache &&
        (calendarCache.fundingError != null ||
          calendarCache.fundingStatus !== 200 ||
          calendarCache.fundingList.length === 0) &&
        calendarCache.fundingLastAttemptTs > 0 &&
        now - calendarCache.fundingLastAttemptTs < FUNDING_TTL_MS
    );
    const fundingFresh = fundingHealthyFresh || fundingFailureBackoff;
    const eventsHealthyFresh = Boolean(
      calendarCache &&
        calendarCache.eventsStatus === 200 &&
        !calendarCache.eventsError &&
        calendarCache.events.length > 0 &&
        now - calendarCache.eventsTs < EVENT_TTL_MS
    );
    const eventsFailureBackoff = Boolean(
      calendarCache &&
        (calendarCache.eventsError != null || calendarCache.eventsStatus !== 200 || calendarCache.events.length === 0) &&
        now - calendarCache.eventsLastAttemptTs < FAILURE_BACKOFF_MS
    );
    const eventsFresh = eventsHealthyFresh || eventsFailureBackoff;

    const computeEventsHealth = (params: {
      eventsCount: number;
      eventsStatus: number | null;
      eventsError: string | null;
      eventsTs: number;
      eventsCached: boolean;
    }): 'live' | 'cached_fresh' | 'cached_stale' | 'unavailable' => {
      const healthy = params.eventsStatus === 200 && !params.eventsError && params.eventsCount > 0;
      if (healthy && !params.eventsCached) return 'live';
      if (healthy && params.eventsCached && params.eventsTs > 0 && now - params.eventsTs < EVENT_TTL_MS) {
        return 'cached_fresh';
      }
      if (params.eventsCount > 0) return 'cached_stale';
      return 'unavailable';
    };

    const computeFundingHealth = (params: {
      fundingCount: number;
      fundingStatus: number | null;
      fundingError: string | null;
      fundingTs: number;
      fundingCached: boolean;
    }): 'live' | 'cached_fresh' | 'stale_live' | 'unavailable' => {
      const healthy =
        params.fundingStatus === 200 &&
        !params.fundingError &&
        params.fundingCount > 0 &&
        params.fundingTs > 0;
      if (healthy && !params.fundingCached) return 'live';
      if (healthy && params.fundingCached && now - params.fundingTs < FUNDING_TTL_MS) {
        return 'cached_fresh';
      }
      if (params.fundingCount > 0 && params.fundingTs > 0) return 'stale_live';
      return 'unavailable';
    };

    if (!force && fundingFresh && eventsFresh && calendarCache) {
      const eventsHealth = computeEventsHealth({
        eventsCount: calendarCache.events.length,
        eventsStatus: calendarCache.eventsStatus,
        eventsError: calendarCache.eventsError,
        eventsTs: calendarCache.eventsTs,
        eventsCached: true,
      });
      const fundingHealth = computeFundingHealth({
        fundingCount: calendarCache.fundingList.length,
        fundingStatus: calendarCache.fundingStatus,
        fundingError: calendarCache.fundingError,
        fundingTs: calendarCache.fundingTs,
        fundingCached: true,
      });
      res.json({
        updatedAt: calendarCache.ts,
        source: 'ForexFactory Weekly Feed + Binance USD-M Funding',
        events: calendarCache.events,
        eventsStatus: calendarCache.eventsStatus,
        eventsError: calendarCache.eventsError,
        eventsTs: calendarCache.eventsTs || null,
        eventsCached: calendarCache.events.length > 0,
        eventsHealth,
        funding: calendarCache.funding,
        fundingList: calendarCache.fundingList,
        fundingTs: calendarCache.fundingTs || null,
        fundingLastAttemptTs: calendarCache.fundingLastAttemptTs || null,
        fundingCached: calendarCache.fundingList.length > 0,
        fundingStatus: calendarCache.fundingStatus,
        fundingError: calendarCache.fundingError,
        fundingHealth,
        cached: true,
      });
      return;
    }

    try {
      const MAJOR_PERPS = new Set(['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT']);
      const shouldFetchEvents = force || !eventsFresh;
      const shouldFetchFunding = force || !fundingFresh;

      const [ffRes, fundRes] = await Promise.allSettled([
        shouldFetchEvents
          ? fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json', {
              signal: AbortSignal.timeout(10_000),
            })
          : Promise.resolve(null),
        shouldFetchFunding
          ? fetch('https://fapi.binance.com/fapi/v1/premiumIndex', {
              signal: AbortSignal.timeout(8_000),
            })
          : Promise.resolve(null),
      ]);

      let events = calendarCache?.events || [];
      let eventsTs = calendarCache?.eventsTs || 0;
      let eventsLastAttemptTs = calendarCache?.eventsLastAttemptTs || 0;
      let eventsStatus: number | null = calendarCache?.eventsStatus ?? null;
      let eventsError: string | null = calendarCache?.eventsError ?? null;
      let eventsCached = !shouldFetchEvents && events.length > 0;

      if (shouldFetchEvents) {
        eventsLastAttemptTs = now;
        if (ffRes.status === 'fulfilled' && ffRes.value) {
          eventsStatus = ffRes.value.status;
          if (ffRes.value.ok) {
            try {
              const raw = (await ffRes.value.json()) as Array<{
                title?: string;
                country?: string;
                date?: string;
                impact?: string;
                actual?: string;
                forecast?: string;
                previous?: string;
              }>;
              if (Array.isArray(raw)) {
                events = raw
                  .map((e) => {
                    const ts = e.date ? Date.parse(e.date) : NaN;
                    if (!e.title || !Number.isFinite(ts)) return null;
                    return {
                      title: e.title,
                      country: e.country || 'GLB',
                      dateIso: new Date(ts).toISOString(),
                      timestampMs: ts,
                      impact: e.impact || 'Low',
                      actual: e.actual?.trim() || '',
                      forecast: e.forecast?.trim() || '',
                      previous: e.previous?.trim() || '',
                    };
                  })
                  .filter((x): x is NonNullable<typeof x> => x !== null)
                  .sort((a, b) => a.timestampMs - b.timestampMs);
                eventsTs = now;
                eventsError = events.length === 0 ? 'Upstream economic calendar returned zero valid events.' : null;
                eventsCached = false;
              } else {
                eventsStatus = 502;
                eventsError = 'Upstream economic calendar returned an invalid JSON payload.';
                eventsCached = events.length > 0;
              }
            } catch (parseErr) {
              eventsStatus = 502;
              eventsError = parseErr instanceof Error ? `Invalid calendar JSON: ${parseErr.message}` : 'Invalid calendar JSON.';
              eventsCached = events.length > 0;
            }
          } else {
            eventsError = `Economic calendar upstream HTTP ${ffRes.value.status}`;
            eventsCached = events.length > 0;
          }
        } else if (ffRes.status === 'rejected') {
          eventsStatus = null;
          eventsError =
            ffRes.reason instanceof Error
              ? `Economic calendar request failed: ${ffRes.reason.message}`
              : 'Economic calendar upstream unreachable.';
          eventsCached = events.length > 0;
        }
      }

      let funding = calendarCache?.funding || null;
      let fundingList = calendarCache?.fundingList || [];
      let fundingTs = calendarCache?.fundingTs || 0;
      let fundingLastAttemptTs = calendarCache?.fundingLastAttemptTs || 0;
      let fundingStatus: number | null = calendarCache?.fundingStatus ?? null;
      let fundingError: string | null = calendarCache?.fundingError ?? null;
      let fundingCached = !shouldFetchFunding && fundingList.length > 0;

      if (shouldFetchFunding) {
        fundingLastAttemptTs = now;
        if (fundRes.status === 'fulfilled' && fundRes.value) {
          fundingStatus = fundRes.value.status;
          if (fundRes.value.ok) {
            try {
              const rawList = (await fundRes.value.json()) as Array<{
                symbol?: string;
                markPrice?: string;
                indexPrice?: string;
                lastFundingRate?: string;
                nextFundingTime?: number;
              }>;
              if (Array.isArray(rawList)) {
                const nextFundingList = rawList
                  .filter((pm) => pm.symbol && MAJOR_PERPS.has(pm.symbol))
                  .map((pm) => ({
                    symbol: pm.symbol!,
                    markPrice: Number(pm.markPrice),
                    indexPrice: Number(pm.indexPrice),
                    lastFundingRate: Number(pm.lastFundingRate),
                    nextFundingTime: typeof pm.nextFundingTime === 'number' ? pm.nextFundingTime : 0,
                  }))
                  .filter((x) => Number.isFinite(x.markPrice) && Number.isFinite(x.lastFundingRate))
                  .sort((a, b) => a.symbol.localeCompare(b.symbol));
                if (nextFundingList.length > 0) {
                  fundingList = nextFundingList;
                  const btc = fundingList.find((x) => x.symbol === 'BTCUSDT') || fundingList[0];
                  funding = {
                    symbol: btc.symbol,
                    markPrice: btc.markPrice,
                    lastFundingRate: btc.lastFundingRate,
                    nextFundingTime: btc.nextFundingTime,
                  };
                  fundingTs = now;
                  fundingError = null;
                  fundingCached = false;
                } else {
                  // Preserve any previously verified rows & original fundingTs instead of fabricating a fresh timestamp
                  fundingError = 'Binance funding endpoint returned no matching symbols.';
                  fundingCached = fundingList.length > 0;
                }
              } else {
                fundingStatus = 502;
                fundingError = 'Binance funding endpoint returned an invalid payload.';
                fundingCached = fundingList.length > 0;
              }
            } catch (parseErr) {
              fundingStatus = 502;
              fundingError = parseErr instanceof Error ? parseErr.message : 'Invalid Binance funding JSON.';
              fundingCached = fundingList.length > 0;
            }
          } else {
            fundingError = `Binance funding upstream HTTP ${fundRes.value.status}`;
            fundingCached = fundingList.length > 0;
          }
        } else if (fundRes.status === 'rejected') {
          fundingStatus = null;
          fundingError =
            fundRes.reason instanceof Error
              ? `Binance funding request failed: ${fundRes.reason.message}`
              : 'Binance funding endpoint unreachable.';
          fundingCached = fundingList.length > 0;
        }
      }

      if (!events.length && !fundingList.length) {
        res.status(502).json({
          error: eventsError || fundingError || 'Live economic calendar and funding endpoints are temporarily unavailable.',
          eventsStatus,
          eventsError,
          eventsTs: eventsTs || null,
          eventsCached: false,
          eventsHealth: 'unavailable',
          fundingTs: fundingTs || null,
          fundingLastAttemptTs: fundingLastAttemptTs || null,
          fundingCached: false,
          fundingStatus,
          fundingError,
          fundingHealth: 'unavailable',
        });
        return;
      }

      calendarCache = {
        ts: now,
        eventsTs,
        eventsLastAttemptTs,
        eventsStatus,
        eventsError,
        events,
        funding,
        fundingList,
        fundingTs,
        fundingLastAttemptTs,
        fundingStatus,
        fundingError,
      };

      const eventsHealth = computeEventsHealth({
        eventsCount: events.length,
        eventsStatus,
        eventsError,
        eventsTs,
        eventsCached,
      });
      const fundingHealth = computeFundingHealth({
        fundingCount: fundingList.length,
        fundingStatus,
        fundingError,
        fundingTs,
        fundingCached,
      });

      res.json({
        updatedAt: calendarCache.ts,
        source: 'ForexFactory Weekly Feed + Binance USD-M Funding',
        events,
        eventsStatus,
        eventsError,
        eventsTs: eventsTs || null,
        eventsCached,
        eventsHealth,
        funding,
        fundingList,
        fundingTs: fundingTs || null,
        fundingLastAttemptTs: fundingLastAttemptTs || null,
        fundingCached,
        fundingStatus,
        fundingError,
        fundingHealth,
        cached: eventsCached && fundingCached,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to reach live calendar feeds.',
        eventsTs: calendarCache?.eventsTs || null,
        eventsCached: Boolean(calendarCache?.events.length),
        eventsHealth:
          calendarCache && calendarCache.events.length > 0 && calendarCache.eventsTs > 0
            ? 'cached_stale'
            : 'unavailable',
        fundingTs: calendarCache?.fundingTs || null,
        fundingLastAttemptTs: calendarCache?.fundingLastAttemptTs || null,
        fundingCached: Boolean(calendarCache?.fundingList.length),
        fundingHealth:
          calendarCache && calendarCache.fundingList.length > 0 && calendarCache.fundingTs > 0
            ? 'stale_live'
            : 'unavailable',
      });
    }
  });

  app.post(
    '/api/ai/chat',
    aiChatLimiter,
    createAiChatHandler({
      createGeminiClient,
      createGeminiClientWithDiagnostics: getSharedGeminiClientWithDiagnostics,
      discoverConnectedModels,
      concurrencyGuard: aiChatConcurrency,
      formatErrorMessage,
      clarificationReplayStore,
      clarificationServerProcessId,
    })
  );

  app.post(
    '/api/ai/clarification/verify',
    clarificationVerifyLimiter,
    createClarificationVerifyHandler({
      replayStore: clarificationReplayStore,
      serverProcessId: clarificationServerProcessId,
    })
  );

  app.post(
    '/api/ai/clarification/verify-execution',
    clarificationVerifyLimiter,
    createExecutionVerifyHandler({
      replayStore: clarificationReplayStore,
      serverProcessId: clarificationServerProcessId,
    })
  );

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  const port = Number(process.env.PORT) || 3000;
  const startupAuth = getSharedGeminiClientWithDiagnostics().diagnostics;
  const httpServer = app.listen(port, '0.0.0.0', () => {
    console.log(`MEVO server listening on http://0.0.0.0:${port}`);
    console.log(
      `[MEVO AI Auth] credentialDetected=${startupAuth.credentialDetected} source=${startupAuth.credentialSource ?? 'none'} clientInitialized=${startupAuth.clientInitialized}`
    );
  });

  const handleShutdown = (signal: string) => {
    marketDataSubsystem.ingestion.stopScheduler();
    httpServer.close(() => {
      console.log(`MEVO server closed on ${signal}`);
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.once('SIGTERM', () => handleShutdown('SIGTERM'));
  process.once('SIGINT', () => handleShutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start MEVO server:', err);
  process.exit(1);
});
