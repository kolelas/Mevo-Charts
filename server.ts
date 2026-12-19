import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface ConnectedAiModel {
  id: string;
  label: string;
  shortLabel: string;
  provider: string;
  tier: 'reasoning' | 'balanced' | 'fast';
  badge: string;
  description: string;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  connected: boolean;
}

const SUPPORTED_GEMINI_MODELS: Array<Omit<ConnectedAiModel, 'connected'>> = [
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    shortLabel: 'Gemini 4H',
    provider: 'Google Gemini',
    tier: 'reasoning',
    badge: 'REASONING',
    description: 'Deep quantitative reasoning, multi-timeframe structure, backtests & strategy synthesis',
    thinkingLevel: 'high',
  },
  {
    id: 'gemini-helium',
    label: 'Gemini 4 Flash (Helium)',
    shortLabel: 'Gemini Helium',
    provider: 'Google Gemini',
    tier: 'balanced',
    badge: 'FAST',
    description: 'Low-latency chart scans, indicator alignment, order-flow & alert evaluation',
    thinkingLevel: 'low',
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash Lite',
    shortLabel: 'Flash Lite',
    provider: 'Google Gemini',
    tier: 'fast',
    badge: 'LITE',
    description: 'Ultra-fast telemetry checks, concise summaries & quick definitions',
    thinkingLevel: 'minimal',
  },
];

const BLOCKED_OR_DEPRECATED = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
  'gemini-2.0-flash',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-4-argon',
  'gemini-3-pro-image',
  'gemini-nano-banana-3',
  'gemini-3.1-flash-lite-image',
  'gemini-omni-1.2-flash',
  'genie-4',
  'lyria-4',
  'lyria-3.5',
  'lyria-3-clip-preview',
]);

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
  if (!ai) {
    const result = {
      models: [] as ConnectedAiModel[],
      error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
    };
    cachedProbe = { ts: Date.now(), ...result };
    return result;
  }

  try {
    const discoveredIds = new Set<string>();
    const pager = await ai.models.list({ config: { pageSize: 50 } });
    let count = 0;
    for await (const m of pager) {
      const rawName = (m.name || '').replace(/^models\//, '');
      if (rawName && !BLOCKED_OR_DEPRECATED.has(rawName)) {
        discoveredIds.add(rawName);
      }
      if (++count >= 60) break;
    }

    // Match verified catalog models first; if list succeeded and a verified alias
    // resolves on the endpoint, expose the verified models cleanly.
    const matched = SUPPORTED_GEMINI_MODELS.filter(
      (def) => discoveredIds.size === 0 || discoveredIds.has(def.id)
    ).map((def) => ({ ...def, connected: true }));

    // Fallback to all verified non-paid Gemini text models if the API key authenticated
    // cleanly via models.list() (some endpoints alias preview model names).
    const models: ConnectedAiModel[] =
      matched.length > 0
        ? matched
        : SUPPORTED_GEMINI_MODELS.map((def) => ({ ...def, connected: true }));

    const result = { models, error: null };
    cachedProbe = { ts: Date.now(), ...result };
    return result;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to query connected AI models.';
    const result = { models: [] as ConnectedAiModel[], error: msg };
    cachedProbe = { ts: Date.now(), ...result };
    return result;
  }
}

function selectOptimumModel(
  prompt: string,
  connectedModels: ConnectedAiModel[],
  hasAttachment: boolean,
  historyCount: number
): { model: ConnectedAiModel; reason: string } {
  const ql = prompt.toLowerCase();
  const byId = (id: string) => connectedModels.find((m) => m.id === id);

  const needsDeepQuant =
    hasAttachment ||
    prompt.length > 95 ||
    historyCount >= 6 ||
    /\b(backtest|strategy|test strategy|blueprint|structure|bos|multi-timeframe|mtf|order flow|cvd|poc|divergence|indicator|pine|drawdown|risk|sharpe|volatility|sigma|stress-test|explain|plan)\b/i.test(
      ql
    );

  const isUltraShortLookup =
    !hasAttachment &&
    prompt.length <= 36 &&
    !/\b(backtest|strategy|structure|scan|analyze|ema|rsi|atr|alert|volume|footprint)\b/i.test(ql);

  if (needsDeepQuant) {
    const preferred = byId('gemini-4-hydrogen') || connectedModels[0];
    return {
      model: preferred,
      reason: hasAttachment
        ? 'Attached dataset/context routed to deep quantitative reasoning'
        : 'Strategy, structure, or multi-factor analysis routed for deep reasoning',
    };
  }

  if (isUltraShortLookup) {
    const preferred = byId('gemini-3.5-flash-lite') || byId('gemini-helium') || connectedModels[0];
    return {
      model: preferred,
      reason: 'Short lookup routed to ultra-low-latency response model',
    };
  }

  const preferred = byId('gemini-helium') || connectedModels[0];
  return {
    model: preferred,
    reason: 'Live desk scan & indicator check routed to fast balanced model',
  };
}

interface ChatHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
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
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/ai/models', async (req: Request, res: Response) => {
    const force = req.query.refresh === '1';
    const { models, error } = await discoverConnectedModels(force);
    res.json({
      autoSupported: true,
      models,
      error,
    });
  });

  app.post('/api/ai/chat', async (req: Request, res: Response) => {
    const body = req.body as {
      prompt?: string;
      requestedModel?: string;
      history?: ChatHistoryTurn[];
      chartContext?: string;
      attachmentText?: string;
    };

    const prompt = (body?.prompt || '').trim();
    if (!prompt) {
      res.status(400).json({ error: 'Prompt is required.' });
      return;
    }

    const ai = createGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
      });
      return;
    }

    const { models, error: probeError } = await discoverConnectedModels(false);
    if (!models.length) {
      res.status(503).json({
        error: probeError || 'No AI models are currently connected.',
      });
      return;
    }

    const requested = body?.requestedModel || 'auto';
    const history = Array.isArray(body?.history) ? body.history.slice(-8) : [];
    const hasAttachment = Boolean(body?.attachmentText && body.attachmentText.trim().length > 0);

    let chosen: ConnectedAiModel;
    let routeReason: string;

    if (requested === 'auto') {
      const routed = selectOptimumModel(prompt, models, hasAttachment, history.length);
      chosen = routed.model;
      routeReason = routed.reason;
    } else {
      const exact = models.find((m) => m.id === requested);
      if (!exact) {
        res.status(400).json({
          error: `Requested model "${requested}" is not among connected models.`,
        });
        return;
      }
      chosen = exact;
      routeReason = `Manually selected ${exact.label}`;
    }

    const systemInstruction = [
      'You are MEVO AI, an institutional quantitative trading and charting analyst inside the MEVO Charting Terminal.',
      'Strict rules:',
      '1. Strictly separate Observed Market Data (values explicitly supplied in the Chart Telemetry block below) from Analytical Interpretation.',
      '2. Never fabricate live prices, order fills, broker executions, or unseen bars. If telemetry states the feed is disconnected, explicitly state no OHLC data is available.',
      '3. Be concise, structured with bold section headers and bullet points, and directly reference the active symbol, timeframe, chart mode, and indicators.',
      '4. Do not claim real-money profitability certainty; frame trade ideas and backtest levels as research/paper simulation only.',
      body?.chartContext ? `\nChart Telemetry:\n${body.chartContext}` : '',
      hasAttachment ? `\nAttached Context:\n${String(body.attachmentText).slice(0, 6000)}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const inputSteps = [
      ...history
        .filter((h) => h.text && (h.role === 'user' || h.role === 'assistant'))
        .map((h) => ({
          type: h.role === 'user' ? ('user_input' as const) : ('model_output' as const),
          content: [{ type: 'text' as const, text: h.text.slice(0, 2000) }],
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

    sendEvent({
      type: 'meta',
      requestedModel: requested,
      routedModelId: chosen.id,
      routedModelLabel: chosen.label,
      routedModelShort: chosen.shortLabel,
      routeReason,
    });

    const controller = new AbortController();
    req.on('close', () => controller.abort());

    try {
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

      sendEvent({ type: 'done' });
      res.end();
    } catch (err) {
      if (controller.signal.aborted) {
        res.end();
        return;
      }
      const formatted = formatErrorMessage(err);
      sendEvent({ type: 'error', status: formatted.status, message: formatted.message });
      res.end();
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
