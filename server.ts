import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import {
  probeSupportedGeminiModels,
  reduceQuantReport,
  selectOptimumModel,
  type ConnectedAiModel,
} from './server/aiModels.js';
import { createBinanceRouter } from './server/binanceProxy.js';
import { QUANT_SPECIALIST_SYSTEM_PROMPT } from './server/quantKnowledge.js';
import {
  bindClientDisconnect,
  ConcurrencyGuard,
  createRateLimitMiddleware,
  getClientIdentifier,
  validateAiChatRequest,
} from './server/requestProtection.js';

export type { ConnectedAiModel };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let cachedProbe: { ts: number; models: ConnectedAiModel[]; error: string | null } | null = null;
const PROBE_TTL_MS = 45_000;

function createGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

async function discoverConnectedModels(force = false): Promise<{
  models: ConnectedAiModel[];
  error: string | null;
}> {
  if (!force && cachedProbe && Date.now() - cachedProbe.ts < PROBE_TTL_MS) {
    return { models: cachedProbe.models, error: cachedProbe.error };
  }

  const ai = createGeminiClient();
  const result = await probeSupportedGeminiModels(ai);
  cachedProbe = { ts: Date.now(), ...result };
  return result;
}

function formatErrorMessage(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown AI service error');
  if (/API_KEY_INVALID|403|PERMISSION_DENIED/i.test(raw)) {
    return {
      status: 403,
      message: 'Gemini API authentication failed. Verify GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (/429|RESOURCE_EXHAUSTED|quota/i.test(raw)) {
    return {
      status: 429,
      message: 'Rate limit or quota reached on the selected model. Retry shortly or switch models.',
    };
  }
  if (/404|NOT_FOUND/i.test(raw)) {
    return {
      status: 404,
      message: 'Selected model was not found on the Gemini endpoint.',
    };
  }
  return { status: 500, message: raw };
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

  app.get('/api/ai/models', aiModelsLimiter, async (req: Request, res: Response) => {
    const force = req.query.refresh === '1';
    const { models, error } = await discoverConnectedModels(force);
    res.json({
      autoSupported: true,
      models,
      error,
    });
  });

  // Live Economic Calendar + Binance USD-M Funding Schedule (30m cache for macro events, 15s for funding)
  let calendarCache: {
    ts: number;
    eventsTs: number;
    eventsStatus: number | null;
    events: Array<{
      title: string;
      country: string;
      dateIso: string;
      timestampMs: number;
      impact: string;
      forecast: string;
      previous: string;
    }>;
    funding: { symbol: string; markPrice: number; lastFundingRate: number; nextFundingTime: number } | null;
    fundingList: Array<{ symbol: string; markPrice: number; indexPrice: number; lastFundingRate: number; nextFundingTime: number }>;
  } | null = null;

  app.get('/api/calendar', calendarLimiter, async (req: Request, res: Response) => {
    const force = req.query.refresh === '1';
    const now = Date.now();
    const fundingFresh = calendarCache && now - calendarCache.ts < 15_000;
    const eventsFresh =
      calendarCache &&
      ((calendarCache.events.length > 0 && now - calendarCache.eventsTs < 1_800_000) ||
        (calendarCache.events.length === 0 && now - calendarCache.eventsTs < 60_000));

    if (!force && fundingFresh && eventsFresh && calendarCache) {
      res.json({
        updatedAt: calendarCache.ts,
        source: 'ForexFactory Weekly Feed + Binance USD-M Funding',
        events: calendarCache.events,
        eventsStatus: calendarCache.eventsStatus,
        funding: calendarCache.funding,
        fundingList: calendarCache.fundingList,
        cached: true,
      });
      return;
    }

    try {
      const MAJOR_PERPS = new Set(['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT']);
      const shouldFetchEvents = force || !eventsFresh;

      const [ffRes, fundRes] = await Promise.allSettled([
        shouldFetchEvents
          ? fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json', {
              signal: AbortSignal.timeout(10_000),
            })
          : Promise.resolve(null),
        fetch('https://fapi.binance.com/fapi/v1/premiumIndex', {
          signal: AbortSignal.timeout(8_000),
        }),
      ]);

      let events = calendarCache?.events || [];
      let eventsTs = calendarCache?.eventsTs || 0;
      let eventsStatus: number | null = calendarCache?.eventsStatus ?? null;
      if (shouldFetchEvents && ffRes.status === 'fulfilled' && ffRes.value) {
        eventsStatus = ffRes.value.status;
        if (ffRes.value.ok) {
          const raw = (await ffRes.value.json()) as Array<{
            title?: string;
            country?: string;
            date?: string;
            impact?: string;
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
                  forecast: e.forecast || '—',
                  previous: e.previous || '—',
                };
              })
              .filter((x): x is NonNullable<typeof x> => x !== null)
              .sort((a, b) => a.timestampMs - b.timestampMs);
            eventsTs = now;
          }
        } else {
          // Record failed attempt timestamp so we retry after 60s without spamming upstream
          eventsTs = now;
        }
      }

      let funding = calendarCache?.funding || null;
      let fundingList = calendarCache?.fundingList || [];
      if (fundRes.status === 'fulfilled' && fundRes.value.ok) {
        const rawList = (await fundRes.value.json()) as Array<{
          symbol?: string;
          markPrice?: string;
          indexPrice?: string;
          lastFundingRate?: string;
          nextFundingTime?: number;
        }>;
        if (Array.isArray(rawList)) {
          fundingList = rawList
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
          const btc = fundingList.find((x) => x.symbol === 'BTCUSDT') || fundingList[0];
          if (btc) {
            funding = {
              symbol: btc.symbol,
              markPrice: btc.markPrice,
              lastFundingRate: btc.lastFundingRate,
              nextFundingTime: btc.nextFundingTime,
            };
          }
        }
      }

      if (!events.length && !fundingList.length) {
        res.status(502).json({ error: 'Live economic calendar and funding endpoints are temporarily unavailable.' });
        return;
      }

      calendarCache = { ts: now, eventsTs, eventsStatus, events, funding, fundingList };
      res.json({
        updatedAt: calendarCache.ts,
        source: 'ForexFactory Weekly Feed + Binance USD-M Funding',
        events,
        eventsStatus,
        funding,
        fundingList,
        cached: false,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to reach live calendar feeds.',
      });
    }
  });

  app.post('/api/ai/chat', aiChatLimiter, async (req: Request, res: Response) => {
    const validation = validateAiChatRequest(req.body);
    if (!validation.ok) {
      res.status(validation.status).json({ error: validation.error });
      return;
    }

    const { prompt, requestedModel, history, chartContext, attachmentText, quantReport } = validation.value;

    const releaseSlot = aiChatConcurrency.tryAcquire(getClientIdentifier(req));
    if (!releaseSlot) {
      res.status(429).json({
        error: 'Too many concurrent AI requests in progress. Wait for the current response to complete.',
      });
      return;
    }

    let unbindDisconnect: (() => void) | null = null;

    try {
      const ai = createGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
        });
        return;
      }

      const { models, error: probeError } = await discoverConnectedModels(false);
      const verifiedModels = models.filter((m) => m.connected);
      if (!verifiedModels.length) {
        res.status(503).json({
          error: probeError || 'No supported AI models are currently verified as available.',
        });
        return;
      }

      const hasAttachment = attachmentText.trim().length > 0;

      let chosen: ConnectedAiModel;
      let routeReason: string;

      if (requestedModel === 'auto') {
        const routed = selectOptimumModel(prompt, verifiedModels, hasAttachment, history.length);
        if (!routed) {
          res.status(503).json({ error: 'No verified AI model available for automatic routing.' });
          return;
        }
        chosen = routed.model;
        routeReason = routed.reason;
      } else {
        const exact = verifiedModels.find((m) => m.id === requestedModel);
        if (!exact) {
          res.status(400).json({
            error: `Requested model "${requestedModel}" is not verified as available on the connected Gemini endpoint.`,
          });
          return;
        }
        chosen = exact;
        routeReason = `Manually selected ${exact.label}`;
      }

      const reduced = reduceQuantReport(quantReport, 14_000);
      const reductionNotice = reduced.reduced
        ? `\nReport Size Notice: Optional fields omitted to stay within 14KB valid JSON (${reduced.omittedFields.join(', ')}).`
        : '';

      const systemInstruction = [
        QUANT_SPECIALIST_SYSTEM_PROMPT.trim(),
        chartContext ? `\nObserved Chart Telemetry:\n${chartContext}` : '',
        reduced.json ? `\nDeterministic Quantitative Engine Output (Valid JSON):\n${reduced.json}${reductionNotice}` : '',
        hasAttachment ? `\nAttached Research File Context:\n${attachmentText}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const inputSteps = [
        ...history.map((h) => ({
          type: h.role === 'user' ? ('user_input' as const) : ('model_output' as const),
          content: [{ type: 'text' as const, text: h.text }],
        })),
        {
          type: 'user_input' as const,
          content: [{ type: 'text' as const, text: prompt }],
        },
      ];

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');

      const sendEvent = (payload: Record<string, unknown>) => {
        if (!res.writableEnded) {
          res.write(`data: ${JSON.stringify(payload)}\n\n`);
        }
      };

      const controller = new AbortController();
      unbindDisconnect = bindClientDisconnect(res, controller);

      sendEvent({
        type: 'meta',
        requestedModel,
        routedModelId: chosen.id,
        routedModelLabel: chosen.label,
        routedModelShort: chosen.shortLabel,
        routeReason,
      });

      const generationConfig =
        chosen.id === 'gemini-3.5-flash-lite'
          ? { thinking_level: 'minimal' as const }
          : chosen.thinkingLevel
            ? { thinking_level: chosen.thinkingLevel }
            : undefined;

      const stream = await ai.interactions.create({
        model: chosen.id,
        input: inputSteps,
        system_instruction: systemInstruction,
        ...(generationConfig ? { generation_config: generationConfig } : {}),
        stream: true,
        store: false,
      });

      for await (const event of stream) {
        if (controller.signal.aborted) break;
        if (event.event_type === 'step.delta' && event.delta?.type === 'text' && event.delta.text) {
          sendEvent({ type: 'delta', text: event.delta.text });
        }
      }

      if (!controller.signal.aborted && !res.writableEnded) {
        sendEvent({ type: 'done' });
        res.end();
      }
    } catch (err) {
      if (!res.headersSent) {
        const formatted = formatErrorMessage(err);
        res.status(formatted.status).json({ error: formatted.message });
      } else if (!res.writableEnded) {
        const formatted = formatErrorMessage(err);
        res.write(`data: ${JSON.stringify({ type: 'error', status: formatted.status, message: formatted.message })}\n\n`);
        res.end();
      }
    } finally {
      unbindDisconnect?.();
      releaseSlot();
    }
  });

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
  app.listen(port, '0.0.0.0', () => {
    console.log(`MEVO server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start MEVO server:', err);
  process.exit(1);
});
