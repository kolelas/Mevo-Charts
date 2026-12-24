import type { Request, Response } from 'express';
import type { GoogleGenAIRequestOptions } from '@google/genai';
import {
  reduceQuantReport,
  selectOptimumModel,
  type ConnectedAiModel,
} from './aiModels.ts';
import { QUANT_SPECIALIST_SYSTEM_PROMPT } from './quantKnowledge.ts';
import {
  bindClientDisconnect,
  ConcurrencyGuard,
  getClientIdentifier,
  validateAiChatRequest,
} from './requestProtection.ts';

export interface InteractionsStreamEventLike {
  event_type?: string;
  delta?: { type?: string; text?: string | null } | null;
}

export interface GeminiInteractionsClientLike {
  interactions: {
    create(
      params: {
        model: string;
        input: Array<{
          type: 'user_input' | 'model_output';
          content: Array<{ type: 'text'; text: string }>;
        }>;
        system_instruction?: string;
        generation_config?: Record<string, unknown>;
        stream: true;
        store: false;
      },
      options?: GoogleGenAIRequestOptions
    ): Promise<AsyncIterable<InteractionsStreamEventLike>>;
  };
}

export interface AiChatHandlerDeps {
  createGeminiClient: () => GeminiInteractionsClientLike | null;
  discoverConnectedModels: (
    force?: boolean,
    signal?: AbortSignal
  ) => Promise<{ models: ConnectedAiModel[]; error: string | null; aborted?: boolean }>;
  concurrencyGuard: ConcurrencyGuard;
  formatErrorMessage: (err: unknown) => { status: number; message: string };
  slotWaitMs?: number;
  requestTimeoutMs?: number;
}

export function createAiChatHandler(deps: AiChatHandlerDeps) {
  const slotWaitMs = deps.slotWaitMs ?? 2_500;
  const requestTimeoutMs = deps.requestTimeoutMs ?? 120_000;

  return async (req: Request, res: Response): Promise<void> => {
    const validation = validateAiChatRequest(req.body);
    if (!validation.ok) {
      res.status(validation.status).json({ error: validation.error });
      return;
    }

    const { prompt, requestedModel, history, chartContext, attachmentText, quantReport } =
      validation.value;

    const controller = new AbortController();
    let timedOut = false;
    let clientDisconnected = false;
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    let unbindDisconnect: (() => void) | null = bindClientDisconnect(res, controller, () => {
      clientDisconnected = true;
    });
    let releaseSlot: (() => void) | null = null;

    if (requestTimeoutMs > 0) {
      // NOTE: In @google/genai v2.32.0 (`_createRequest`), providing `options.signal` disables the SDK's
      // internal `context.timeout_ms` attempt timer, and `TimeoutError` triggers retry attempts.
      // Aborting our shared `AbortController` with standard `AbortError` cancels upstream immediately
      // without retries while `timedOut` lets us return HTTP/SSE 504 cleanly.
      timeoutHandle = setTimeout(() => {
        if (!clientDisconnected && !controller.signal.aborted) {
          timedOut = true;
          controller.abort();
        }
      }, requestTimeoutMs);
      if (typeof timeoutHandle.unref === 'function') {
        timeoutHandle.unref();
      }
    }

    try {
      releaseSlot = await deps.concurrencyGuard.acquire(getClientIdentifier(req), {
        signal: controller.signal,
        maxWaitMs: slotWaitMs,
      });

      if (!releaseSlot) {
        if (timedOut && !clientDisconnected && !res.writableEnded) {
          res.status(504).json({ error: 'AI request timed out while waiting for an available slot.' });
          return;
        }
        if (controller.signal.aborted || res.writableEnded) {
          return;
        }
        res.status(429).json({
          error: 'Too many concurrent AI requests in progress. Wait for the current response to complete.',
        });
        return;
      }

      if (controller.signal.aborted) {
        if (timedOut && !clientDisconnected && !res.writableEnded) {
          res.status(504).json({ error: 'AI request timed out before generation started.' });
        }
        return;
      }

      const ai = deps.createGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
        });
        return;
      }

      const discovery = await deps.discoverConnectedModels(false, controller.signal);
      if (controller.signal.aborted || discovery.aborted) {
        if (timedOut && !clientDisconnected && !res.writableEnded) {
          res.status(504).json({ error: 'AI request timed out during model discovery.' });
        }
        return;
      }

      const { models, error: probeError } = discovery;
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

      if (controller.signal.aborted) {
        if (timedOut && !clientDisconnected && !res.writableEnded) {
          res.status(504).json({ error: 'AI request timed out before generation started.' });
        }
        return;
      }

      const reduced = reduceQuantReport(quantReport, 14_000);
      const reductionNotice = reduced.reduced
        ? `\nReport Size Notice: Optional fields omitted to stay within 14KB valid JSON (${reduced.omittedFields.join(', ')}).`
        : '';

      const systemInstruction = [
        QUANT_SPECIALIST_SYSTEM_PROMPT.trim(),
        chartContext ? `\nObserved Chart Telemetry:\n${chartContext}` : '',
        reduced.json
          ? `\nDeterministic Quantitative Engine Output (Valid JSON):\n${reduced.json}${reductionNotice}`
          : '',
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

      // Pass the AbortSignal through `GoogleGenAIRequestOptions.signal` (`ai.interactions.create(params, options)`),
      // which propagates to the SDK's underlying Fetch Request & streaming reader for genuine upstream cancellation.
      const stream = await ai.interactions.create(
        {
          model: chosen.id,
          input: inputSteps,
          system_instruction: systemInstruction,
          ...(generationConfig ? { generation_config: generationConfig } : {}),
          stream: true,
          store: false,
        },
        {
          signal: controller.signal,
        }
      );

      for await (const event of stream) {
        if (controller.signal.aborted) break;
        if (event.event_type === 'step.delta' && event.delta?.type === 'text' && event.delta.text) {
          sendEvent({ type: 'delta', text: event.delta.text });
        }
      }

      if (timedOut && !res.writableEnded) {
        sendEvent({ type: 'error', status: 504, message: 'AI generation request timed out.' });
        res.end();
      } else if (!controller.signal.aborted && !res.writableEnded) {
        sendEvent({ type: 'done' });
        res.end();
      }
    } catch (err) {
      if (timedOut && !clientDisconnected && !res.writableEnded) {
        const timeoutMsg = `AI generation request timed out after ${requestTimeoutMs}ms.`;
        if (!res.headersSent) {
          res.status(504).json({ error: timeoutMsg });
        } else {
          res.write(`data: ${JSON.stringify({ type: 'error', status: 504, message: timeoutMsg })}\n\n`);
          res.end();
        }
        return;
      }
      if (controller.signal.aborted) {
        if (!res.writableEnded) {
          res.end();
        }
        return;
      }
      if (!res.headersSent) {
        const formatted = deps.formatErrorMessage(err);
        res.status(formatted.status).json({ error: formatted.message });
      } else if (!res.writableEnded) {
        const formatted = deps.formatErrorMessage(err);
        res.write(
          `data: ${JSON.stringify({ type: 'error', status: formatted.status, message: formatted.message })}\n\n`
        );
        res.end();
      }
    } finally {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
        timeoutHandle = null;
      }
      unbindDisconnect?.();
      unbindDisconnect = null;
      releaseSlot?.();
      releaseSlot = null;
    }
  };
}
