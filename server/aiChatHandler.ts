import type { Request, Response } from 'express';
import type { GoogleGenAI, GoogleGenAIRequestOptions } from '@google/genai';
import {
  reduceQuantReport,
  selectOptimumModel,
  type ConnectedAiModel,
} from './aiModels.ts';
import {
  CONCISE_ACTION_SYSTEM_PROMPT,
  MEVO_CHART_TOOLS,
  classifyUserIntent,
  isActionIntent,
  mapToolCallToActionPayload,
  type GeminiFunctionDeclaration,
} from './aiTools.ts';
import { QUANT_SPECIALIST_SYSTEM_PROMPT } from './quantKnowledge.ts';
import {
  bindClientDisconnect,
  ConcurrencyGuard,
  getClientIdentifier,
  validateAiChatRequest,
} from './requestProtection.ts';

export interface InteractionsStreamEventLike {
  event_type?: string;
  index?: number;
  step?: {
    type?: string;
    id?: string;
    name?: string;
    arguments?: Record<string, unknown> | string;
  } | null;
  delta?: {
    type?: string;
    text?: string | null;
    arguments?: string | null;
  } | null;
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
        tools?: GeminiFunctionDeclaration[];
        generation_config?: {
          thinking_level?: 'minimal' | 'low' | 'medium' | 'high';
        };
        stream: true;
        store: false;
      },
      options?: GoogleGenAIRequestOptions
    ): Promise<AsyncIterable<InteractionsStreamEventLike>>;
  };
}

export interface AiChatHandlerDeps {
  createGeminiClient: () => GoogleGenAI | GeminiInteractionsClientLike | null;
  discoverConnectedModels: (
    force?: boolean,
    signal?: AbortSignal
  ) => Promise<{ models: ConnectedAiModel[]; error: string | null; aborted?: boolean }>;
  concurrencyGuard: ConcurrencyGuard;
  formatErrorMessage: (err: unknown) => { status: number; message: string };
  slotWaitMs?: number;
  requestTimeoutMs?: number;
  discoveryTimeoutMs?: number;
  firstTokenTimeoutMs?: number;
  actionTimeoutMs?: number;
}

interface PendingFunctionCall {
  id: string;
  name: string;
  initialArgs?: Record<string, unknown>;
  argChunks: string[];
}

function isToolsUnsupportedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  const status = (err as { status?: number }).status;
  return (
    (status === 400 || msg.includes('400') || msg.includes('invalid argument')) &&
    (msg.includes('tool') || msg.includes('function') || msg.includes('declaration'))
  );
}

function parseFunctionCallArgs(call: PendingFunctionCall): {
  ok: true;
  args: Record<string, unknown>;
} | {
  ok: false;
  error: string;
} {
  const rawBuffer = call.argChunks.join('').trim();
  if (rawBuffer.length > 0) {
    try {
      const parsed: unknown = JSON.parse(rawBuffer);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { ok: true, args: parsed as Record<string, unknown> };
      }
      return { ok: false, error: `Tool "${call.name}" returned non-object arguments.` };
    } catch (err) {
      return {
        ok: false,
        error: `Malformed tool arguments for "${call.name}": ${err instanceof Error ? err.message : 'invalid JSON'}.`,
      };
    }
  }
  if (call.initialArgs && typeof call.initialArgs === 'object' && !Array.isArray(call.initialArgs)) {
    return { ok: true, args: call.initialArgs };
  }
  return { ok: true, args: {} };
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
    let timeoutStage: 'queue' | 'discovery' | 'setup' | 'first_token' | 'tool_call' | 'streaming' | 'complete' | null = null;
    let stage: 'queue' | 'discovery' | 'setup' | 'first_token' | 'tool_call' | 'streaming' | 'complete' = 'queue';
    const stageTimings: Partial<Record<string, number>> = {};
    const overallStartMs = Date.now();
    let stageStartMs = Date.now();

    const setStage = (next: typeof stage) => {
      stageTimings[stage] = Date.now() - stageStartMs;
      stage = next;
      stageStartMs = Date.now();
    };

    let clientDisconnected = false;
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    let firstTokenTimer: ReturnType<typeof setTimeout> | null = null;
    let unbindDisconnect: (() => void) | null = bindClientDisconnect(res, controller, () => {
      clientDisconnected = true;
    });
    let releaseSlot: (() => void) | null = null;

    const armOverallTimeout = (timeoutMs: number) => {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      if (timeoutMs > 0) {
        timeoutHandle = setTimeout(() => {
          if (!clientDisconnected && !controller.signal.aborted) {
            timedOut = true;
            timeoutStage = stage;
            controller.abort();
          }
        }, timeoutMs);
        if (typeof timeoutHandle.unref === 'function') {
          timeoutHandle.unref();
        }
      }
    };

    armOverallTimeout(requestTimeoutMs);

    try {
      releaseSlot = await deps.concurrencyGuard.acquire(getClientIdentifier(req), {
        signal: controller.signal,
        maxWaitMs: slotWaitMs,
      });

      if (!releaseSlot) {
        if (timedOut && !clientDisconnected && !res.writableEnded) {
          res.status(504).json({
            error: 'AI request timed out while waiting for an available slot.',
            stage: 'queue',
            elapsedMs: Date.now() - overallStartMs,
          });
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

      setStage('discovery');

      if (controller.signal.aborted) {
        if (timedOut && !clientDisconnected && !res.writableEnded) {
          res.status(504).json({
            error: 'AI request timed out before generation started.',
            stage: 'discovery',
            elapsedMs: Date.now() - overallStartMs,
          });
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
          res.status(504).json({
            error: 'AI request timed out during model discovery.',
            stage: 'discovery',
            elapsedMs: Date.now() - overallStartMs,
          });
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

      setStage('setup');
      const hasAttachment = attachmentText.trim().length > 0;
      const intent = classifyUserIntent(prompt, hasAttachment);
      const isActionRequest = isActionIntent(intent);

      // Tighten timeout for responsive interactive chart commands
      if (isActionRequest) {
        const actionTimeout = Math.min(requestTimeoutMs, deps.actionTimeoutMs ?? 30_000);
        armOverallTimeout(actionTimeout);
      }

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
          res.status(504).json({
            error: 'AI request timed out before generation started.',
            stage: 'setup',
            elapsedMs: Date.now() - overallStartMs,
          });
        }
        return;
      }

      // Send concise report & focused prompt for direct chart commands so the model
      // executes native tools decisively instead of writing an essay or hitting limits.
      const reportBudget = isActionRequest ? 3_500 : 14_000;
      const reduced = isActionRequest
        ? { json: '', reduced: false, omittedFields: [] as string[] }
        : reduceQuantReport(quantReport, reportBudget);
      const reductionNotice = reduced.reduced
        ? `\nReport Size Notice: Optional fields omitted to stay within ${reportBudget} bytes valid JSON (${reduced.omittedFields.join(', ')}).`
        : '';

      const systemInstruction = isActionRequest
        ? [
            CONCISE_ACTION_SYSTEM_PROMPT,
            chartContext ? `\nActive Chart State & Telemetry:\n${chartContext}` : '',
            hasAttachment ? `\nAttached Context:\n${attachmentText}` : '',
          ]
            .filter(Boolean)
            .join('\n')
        : [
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
      if (typeof (res as { flushHeaders?: () => void }).flushHeaders === 'function') {
        (res as { flushHeaders: () => void }).flushHeaders();
      }
      if (!res.headersSent) {
        (res as { headersSent: boolean }).headersSent = true;
      }

      const sendEvent = (payload: Record<string, unknown>) => {
        if (!res.writableEnded) {
          res.write(`data: ${JSON.stringify(payload)}\n\n`);
        }
      };

      const generationConfig =
        chosen.id === 'gemini-3.5-flash-lite'
          ? { thinking_level: 'minimal' as const }
          : chosen.thinkingLevel
            ? { thinking_level: chosen.thinkingLevel }
            : undefined;

      // Enable native Gemini function/tool calling on every request except pure script/strategy essays
      // so natural-language chart instructions always have structured tool definitions available.
      const useTools = intent !== 'script_or_strategy';
      let toolMode: 'native_tools' | 'structured_fallback' = useTools
        ? 'native_tools'
        : 'structured_fallback';

      setStage('first_token');
      const ttftLimit = deps.firstTokenTimeoutMs ?? 15_000;
      if (ttftLimit > 0) {
        firstTokenTimer = setTimeout(() => {
          if (!clientDisconnected && !controller.signal.aborted) {
            timedOut = true;
            timeoutStage = 'first_token';
            controller.abort();
          }
        }, ttftLimit);
        if (typeof firstTokenTimer.unref === 'function') {
          firstTokenTimer.unref();
        }
      }

      const interactionsClient = (ai as unknown as GeminiInteractionsClientLike).interactions;
      let stream: AsyncIterable<InteractionsStreamEventLike>;
      try {
        stream = await interactionsClient.create(
          {
            model: chosen.id,
            input: inputSteps,
            system_instruction: systemInstruction,
            ...(useTools ? { tools: MEVO_CHART_TOOLS } : {}),
            ...(generationConfig ? { generation_config: generationConfig } : {}),
            stream: true,
            store: false,
          },
          {
            signal: controller.signal,
          }
        );
      } catch (toolErr) {
        if (useTools && !controller.signal.aborted && isToolsUnsupportedError(toolErr)) {
          toolMode = 'structured_fallback';
          const fallbackInstruction = `${systemInstruction}\n\nFallback Output Mode: Emit chart operations inside a \`\`\`mevo-action JSON array block using valid action types (add_indicator, modify_indicator, toggle_indicator, remove_indicator, add_drawing, remove_drawing, clear_drawings, set_overlay, set_chart, control_replay, open_module).`;
          stream = await interactionsClient.create(
            {
              model: chosen.id,
              input: inputSteps,
              system_instruction: fallbackInstruction,
              ...(generationConfig ? { generation_config: generationConfig } : {}),
              stream: true,
              store: false,
            },
            {
              signal: controller.signal,
            }
          );
        } else {
          throw toolErr;
        }
      }

      sendEvent({
        type: 'meta',
        requestedModel,
        routedModelId: chosen.id,
        routedModelLabel: chosen.label,
        routedModelShort: chosen.shortLabel,
        routeReason,
        intent,
        toolMode,
        timings: stageTimings,
      });

      const pendingCalls = new Map<number, PendingFunctionCall>();
      const flushedCallIds = new Set<string>();
      let fallbackCallSeq = 0;

      const emitFunctionCall = (call: PendingFunctionCall) => {
        if (flushedCallIds.has(call.id)) return;
        flushedCallIds.add(call.id);

        const parsedArgs = parseFunctionCallArgs(call);
        if (!parsedArgs.ok) {
          sendEvent({
            type: 'action_error',
            id: call.id,
            toolName: call.name,
            error: parsedArgs.error,
          });
          return;
        }

        const mapped = mapToolCallToActionPayload(call.name, parsedArgs.args);
        if (mapped.kind === 'error') {
          sendEvent({
            type: 'action_error',
            id: call.id,
            toolName: call.name,
            error: mapped.error,
          });
          return;
        }

        if (mapped.kind === 'alert') {
          sendEvent({
            type: 'alert_proposal',
            id: call.id,
            toolName: call.name,
            payload: mapped.payload,
          });
          return;
        }

        if (mapped.kind === 'clarification') {
          sendEvent({
            type: 'clarification_request',
            id: call.id,
            toolName: call.name,
            payload: mapped.payload,
          });
          return;
        }

        sendEvent({
          type: 'action',
          id: call.id,
          toolName: call.name,
          payload: mapped.payload,
        });
      };

      for await (const event of stream) {
        if (controller.signal.aborted) break;

        if (firstTokenTimer) {
          clearTimeout(firstTokenTimer);
          firstTokenTimer = null;
          setStage(event.step?.type === 'function_call' ? 'tool_call' : 'streaming');
        }

        if (event.event_type === 'step.start' && event.step?.type === 'function_call') {
          const stepIdx = typeof event.index === 'number' ? event.index : fallbackCallSeq++;
          const callId = event.step.id || `tc_${Date.now()}_${stepIdx}`;
          const initialArgs =
            event.step.arguments && typeof event.step.arguments === 'object' && !Array.isArray(event.step.arguments)
              ? event.step.arguments
              : undefined;
          const rawArgStr =
            typeof event.step.arguments === 'string' && event.step.arguments.trim()
              ? [event.step.arguments]
              : [];
          pendingCalls.set(stepIdx, {
            id: callId,
            name: event.step.name || '',
            initialArgs,
            argChunks: rawArgStr,
          });
          continue;
        }

        if (event.event_type === 'step.delta') {
          if (event.delta?.type === 'text' && event.delta.text) {
            sendEvent({ type: 'delta', text: event.delta.text });
          } else if (event.delta?.type === 'arguments_delta' && event.delta.arguments) {
            const stepIdx = typeof event.index === 'number' ? event.index : 0;
            const call = pendingCalls.get(stepIdx);
            if (call) {
              call.argChunks.push(event.delta.arguments);
            }
          }
          continue;
        }

        if (event.event_type === 'step.stop' && typeof event.index === 'number') {
          const call = pendingCalls.get(event.index);
          if (call) {
            emitFunctionCall(call);
            pendingCalls.delete(event.index);
          }
        }
      }

      // Flush any trailing function_call steps that ended without an explicit step.stop
      for (const call of pendingCalls.values()) {
        if (!controller.signal.aborted) {
          emitFunctionCall(call);
        }
      }
      pendingCalls.clear();

      setStage('complete');

      if (timedOut && !res.writableEnded) {
        sendEvent({
          type: 'error',
          status: 504,
          stage: timeoutStage || stage,
          elapsedMs: Date.now() - overallStartMs,
          message: `AI generation request timed out during stage "${timeoutStage || stage}".`,
        });
        res.end();
      } else if (!controller.signal.aborted && !res.writableEnded) {
        sendEvent({ type: 'done' });
        res.end();
      }
    } catch (err) {
      if (timedOut && !clientDisconnected && !res.writableEnded) {
        const timeoutMsg = `AI generation request timed out during stage "${timeoutStage || stage}" after ${Date.now() - overallStartMs}ms.`;
        if (!res.headersSent) {
          res.status(504).json({
            error: timeoutMsg,
            stage: timeoutStage || stage,
            elapsedMs: Date.now() - overallStartMs,
          });
        } else {
          res.write(
            `data: ${JSON.stringify({
              type: 'error',
              status: 504,
              stage: timeoutStage || stage,
              elapsedMs: Date.now() - overallStartMs,
              message: timeoutMsg,
            })}\n\n`
          );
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
      if (firstTokenTimer) {
        clearTimeout(firstTokenTimer);
        firstTokenTimer = null;
      }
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
