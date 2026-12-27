import type { Request, Response } from 'express';
import type { GoogleGenAI, GoogleGenAIRequestOptions } from '@google/genai';
import {
  classifyGeminiError,
  ModelCircuitBreaker,
  reduceQuantReport,
  selectFailoverModel,
  selectOptimumModel,
  type ConnectedAiModel,
} from './aiModels.ts';
import {
  formatConversationMemoryContext,
  interpretUserPromptDeterministic,
  semanticIntentToAiIntent,
} from './aiSemanticInterpreter.ts';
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
  type ToolResultInput,
  validateAiChatRequest,
} from './requestProtection.ts';

export type AiExecutionStage =
  | 'queue'
  | 'discovery'
  | 'setup'
  | 'connection'
  | 'first_token'
  | 'tool_call'
  | 'tool_execution'
  | 'tool_result'
  | 'streaming'
  | 'complete';

export interface InteractionsStreamEventLike {
  event_type?: string;
  index?: number;
  step?: {
    type?: string;
    id?: string;
    name?: string;
    arguments?: Record<string, unknown> | string;
    content?: unknown;
    thought_signature?: string;
  } | null;
  delta?: {
    type?: string;
    text?: string | null;
    arguments?: string | null;
    thought?: string | null;
  } | null;
}

export type InteractionStepPayload = Record<string, unknown>;

export interface GeminiInteractionsClientLike {
  interactions: {
    create(
      params: {
        model: string;
        input: Array<InteractionStepPayload>;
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
  circuitBreaker?: ModelCircuitBreaker;
  slotWaitMs?: number;
  requestTimeoutMs?: number;
  discoveryTimeoutMs?: number;
  firstTokenTimeoutMs?: number;
  actionTimeoutMs?: number;
  toolResultTimeoutMs?: number;
  maxFailovers?: number;
}

interface PendingFunctionCall {
  id: string;
  name: string;
  initialArgs?: Record<string, unknown>;
  argChunks: string[];
  thoughtSignature?: string;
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

function parseFunctionCallArgs(call: PendingFunctionCall):
  | { ok: true; args: Record<string, unknown> }
  | { ok: false; error: string } {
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

function formatToolResultStep(tr: ToolResultInput): InteractionStepPayload {
  return {
    type: 'function_result',
    call_id: tr.callId,
    name: tr.name,
    result: JSON.stringify({
      status: tr.status,
      ok: tr.ok,
      summary: tr.summary,
      data: tr.result,
    }),
  };
}

function delayWithSignal(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function createAiChatHandler(deps: AiChatHandlerDeps) {
  const slotWaitMs = deps.slotWaitMs ?? 2_500;
  const requestTimeoutMs = deps.requestTimeoutMs ?? 120_000;
  const maxFailovers = deps.maxFailovers ?? 2;
  const circuitBreaker = deps.circuitBreaker ?? new ModelCircuitBreaker();

  return async (req: Request, res: Response): Promise<void> => {
    const validation = validateAiChatRequest(req.body);
    if (!validation.ok) {
      res.status(validation.status).json({ error: validation.error });
      return;
    }

    const {
      prompt,
      requestedModel,
      history,
      chartContext,
      attachmentText,
      quantReport,
      conversationId,
      requestId,
      conversationMemory,
      toolResults,
      priorInteractionSteps,
      completedActionIds,
    } = validation.value;

    const isContinuationTurn = Boolean(toolResults && toolResults.length > 0);
    const controller = new AbortController();
    let timedOut = false;
    let timeoutStage: AiExecutionStage | null = null;
    let stage: AiExecutionStage = 'queue';
    const stageTimings: Partial<Record<string, number>> = {};
    const overallStartMs = Date.now();
    let stageStartMs = Date.now();

    const setStage = (next: AiExecutionStage) => {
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
      const semantic = interpretUserPromptDeterministic({
        prompt,
        hasAttachment,
        history,
        conversationMemory,
      });
      const baseIntent = semanticIntentToAiIntent(semantic) || classifyUserIntent(prompt, hasAttachment);
      const isActionRequest = isActionIntent(baseIntent) || isContinuationTurn;

      // Bounded timeouts separated by stage: responsive timeout for tool actions vs deeper reasoning budget
      if (isContinuationTurn) {
        const contTimeout = Math.min(requestTimeoutMs, deps.toolResultTimeoutMs ?? deps.actionTimeoutMs ?? 30_000);
        armOverallTimeout(contTimeout);
      } else if (isActionRequest) {
        const actionTimeout = Math.min(requestTimeoutMs, deps.actionTimeoutMs ?? 30_000);
        armOverallTimeout(actionTimeout);
      }

      let chosen: ConnectedAiModel;
      let routeReason: string;

      if (requestedModel === 'auto') {
        const routed = selectOptimumModel(
          prompt,
          verifiedModels,
          hasAttachment,
          history.length,
          circuitBreaker
        );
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

      const reportBudget = isActionRequest ? 3_500 : 14_000;
      const reduced = isActionRequest
        ? { json: '', reduced: false, omittedFields: [] as string[] }
        : reduceQuantReport(quantReport, reportBudget);
      const reductionNotice = reduced.reduced
        ? `\nReport Size Notice: Optional fields omitted to stay within ${reportBudget} bytes valid JSON (${reduced.omittedFields.join(', ')}).`
        : '';

      const memorySummaryBlock = formatConversationMemoryContext(conversationMemory);
      const alreadyAppliedNotice =
        completedActionIds && completedActionIds.length > 0
          ? `\nAlreadyCompletedActionIds (DO NOT repeat these): ${completedActionIds.join(', ')}`
          : '';
      const continuationInstruction = isContinuationTurn
        ? '\nTOOL-RESULT CONTINUATION: Verified tool results have been returned below. Inspect them carefully, call any next dependent tool if needed, or give a concise factual summary strictly matching the actual verified results.'
        : '';

      const semanticHint =
        semantic.primaryIntent === 'explain' || semantic.primaryIntent === 'analyze'
          ? `\nSemanticNote: This prompt appears to be conversational/analytical (${semantic.reasoningSummary}). Answer directly using observed telemetry without mutating the chart unless explicitly requested.`
          : semantic.primaryIntent === 'follow_up_correction' || semantic.primaryIntent === 'follow_up_clarification'
            ? `\nSemanticNote: Follow-up resolution (${semantic.reasoningSummary}). Use ActiveReferences and PendingClarification to target the exact object.`
            : '';

      const systemInstruction = isActionRequest
        ? [
            CONCISE_ACTION_SYSTEM_PROMPT,
            memorySummaryBlock ? `\nConversation Memory:\n${memorySummaryBlock}` : '',
            chartContext ? `\nActive Chart State & Telemetry:\n${chartContext}` : '',
            semanticHint,
            alreadyAppliedNotice,
            continuationInstruction,
            hasAttachment ? `\nAttached Context:\n${attachmentText}` : '',
          ]
            .filter(Boolean)
            .join('\n')
        : [
            QUANT_SPECIALIST_SYSTEM_PROMPT.trim(),
            memorySummaryBlock ? `\nConversation Memory:\n${memorySummaryBlock}` : '',
            chartContext ? `\nObserved Chart Telemetry:\n${chartContext}` : '',
            semanticHint,
            reduced.json
              ? `\nDeterministic Quantitative Engine Output (Valid JSON):\n${reduced.json}${reductionNotice}`
              : '',
            hasAttachment ? `\nAttached Research File Context:\n${attachmentText}` : '',
          ]
            .filter(Boolean)
            .join('\n');

      // Build stateless interaction input array, replaying prior tool calls & verified results
      const inputSteps: Array<InteractionStepPayload> = [
        ...history.map((h) => ({
          type: h.role === 'user' ? 'user_input' : 'model_output',
          content: [{ type: 'text', text: h.text }],
        })),
        {
          type: 'user_input',
          content: [{ type: 'text', text: prompt }],
        },
        ...(priorInteractionSteps ?? []),
        ...(toolResults ?? []).map(formatToolResultStep),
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

      const useTools = baseIntent !== 'script_or_strategy';
      let toolMode: 'native_tools' | 'structured_fallback' = useTools
        ? 'native_tools'
        : 'structured_fallback';

      const interactionsClient = (ai as unknown as GeminiInteractionsClientLike).interactions;
      const attemptStreamOpen = async (
        modelCandidate: ConnectedAiModel
      ): Promise<AsyncIterable<InteractionsStreamEventLike>> => {
        const generationConfig = modelCandidate.thinkingLevel
          ? { thinking_level: modelCandidate.thinkingLevel }
          : undefined;
        try {
          return await interactionsClient.create(
            {
              model: modelCandidate.id,
              input: inputSteps,
              system_instruction: systemInstruction,
              ...(useTools ? { tools: MEVO_CHART_TOOLS } : {}),
              ...(generationConfig ? { generation_config: generationConfig } : {}),
              stream: true,
              store: false,
            },
            { signal: controller.signal }
          );
        } catch (toolErr) {
          if (useTools && !controller.signal.aborted && isToolsUnsupportedError(toolErr)) {
            toolMode = 'structured_fallback';
            const fallbackInstruction = `${systemInstruction}\n\nFallback Output Mode: Emit chart operations inside a \`\`\`mevo-action JSON array block using valid action types (add_indicator, modify_indicator, toggle_indicator, remove_indicator, add_drawing, remove_drawing, clear_drawings, set_overlay, set_chart, control_replay, open_module).`;
            return await interactionsClient.create(
              {
                model: modelCandidate.id,
                input: inputSteps,
                system_instruction: fallbackInstruction,
                ...(generationConfig ? { generation_config: generationConfig } : {}),
                stream: true,
                store: false,
              },
              { signal: controller.signal }
            );
          }
          throw toolErr;
        }
      };

      const openWithBoundedRetryAndFailover = async (): Promise<{
        stream: AsyncIterable<InteractionsStreamEventLike>;
        activeModel: ConnectedAiModel;
        failoverInfo: { fromModel: string; toModel: string; reason: string } | null;
      }> => {
        let activeModel = chosen;
        let failoverInfo: { fromModel: string; toModel: string; reason: string } | null = null;
        let failoversUsed = 0;

        for (;;) {
          let lastAttemptErr: unknown;
          const maxTransientRetries = 1;
          for (let attempt = 0; attempt <= maxTransientRetries; attempt++) {
            try {
              setStage('connection');
              const opened = await attemptStreamOpen(activeModel);
              return { stream: opened, activeModel, failoverInfo };
            } catch (err) {
              lastAttemptErr = err;
              if (timedOut || controller.signal.aborted) {
                throw err;
              }
              const classified = classifyGeminiError(err);
              if (classified.retryable && attempt < maxTransientRetries && classified.category !== 'rate_limit') {
                const ok = await delayWithSignal(180 * (attempt + 1), controller.signal);
                if (!ok) throw err;
                continue;
              }
              circuitBreaker.recordFailure(activeModel.id, classified.category);

              if (failoversUsed < maxFailovers && classified.failoverEligible) {
                const next = selectFailoverModel(
                  activeModel.id,
                  classified,
                  verifiedModels,
                  circuitBreaker
                );
                if (next) {
                  failoverInfo = {
                    fromModel: activeModel.id,
                    toModel: next.model.id,
                    reason: next.reason,
                  };
                  activeModel = next.model;
                  failoversUsed++;
                  break;
                }
              }
              throw err;
            }
          }
          if (!lastAttemptErr) break;
        }
        throw new Error('Exhausted Gemini connection retries.');
      };

      const runStreamConsume = async (
        initialOpened: {
          stream: AsyncIterable<InteractionsStreamEventLike>;
          activeModel: ConnectedAiModel;
          failoverInfo: { fromModel: string; toModel: string; reason: string } | null;
        }
      ) => {
        let currentStream = initialOpened.stream;
        let activeModel = initialOpened.activeModel;
        let failoversRemaining = Math.max(0, maxFailovers - (initialOpened.failoverInfo ? 1 : 0));

        sendEvent({
          type: 'meta',
          requestId,
          conversationId,
          requestedModel,
          routedModelId: activeModel.id,
          routedModelLabel: activeModel.label,
          routedModelShort: activeModel.shortLabel,
          routeReason,
          intent: baseIntent,
          semantic,
          toolMode,
          isContinuationTurn,
          timings: stageTimings,
        });

        if (initialOpened.failoverInfo) {
          sendEvent({
            type: 'model_failover',
            fromModel: initialOpened.failoverInfo.fromModel,
            toModel: initialOpened.failoverInfo.toModel,
            reason: initialOpened.failoverInfo.reason,
            modelLabel: activeModel.label,
            preservedCompletedActionIds: completedActionIds ?? [],
          });
        }

        const pendingCalls = new Map<number, PendingFunctionCall>();
        const flushedCallIds = new Set<string>(completedActionIds ?? []);
        const recordedSteps: InteractionStepPayload[] = [];
        let emittedToolCallsCount = 0;
        let emittedChunksCount = 0;
        let fallbackCallSeq = 0;

        const armFirstTokenTimer = () => {
          setStage('first_token');
          if (firstTokenTimer) clearTimeout(firstTokenTimer);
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
        };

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

          // Preserve exact Gemini function_call step for stateless multi-turn tool-result replay
          recordedSteps.push({
            type: 'function_call',
            id: call.id,
            name: call.name,
            arguments: parsedArgs.args,
            ...(call.thoughtSignature ? { thought_signature: call.thoughtSignature } : {}),
          });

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

          emittedToolCallsCount++;

          if (mapped.kind === 'inspect') {
            sendEvent({
              type: 'inspect_request',
              id: call.id,
              toolName: call.name,
              payload: mapped.payload,
              modelUsed: activeModel.id,
            });
            return;
          }

          if (mapped.kind === 'alert') {
            sendEvent({
              type: 'alert_proposal',
              id: call.id,
              toolName: call.name,
              payload: mapped.payload,
              modelUsed: activeModel.id,
            });
            return;
          }

          if (mapped.kind === 'clarification') {
            sendEvent({
              type: 'clarification_request',
              id: call.id,
              toolName: call.name,
              payload: mapped.payload,
              modelUsed: activeModel.id,
            });
            return;
          }

          sendEvent({
            type: 'action',
            id: call.id,
            toolName: call.name,
            payload: mapped.payload,
            modelUsed: activeModel.id,
          });
        };

        for (;;) {
          armFirstTokenTimer();
          let streamTextBuffer = '';

          try {
            for await (const event of currentStream) {
              if (controller.signal.aborted) break;

              if (firstTokenTimer) {
                clearTimeout(firstTokenTimer);
                firstTokenTimer = null;
                setStage(event.step?.type === 'function_call' ? 'tool_call' : 'streaming');
              }

              if (event.event_type === 'step.start' && event.step?.type === 'thought') {
                if (event.step.thought_signature) {
                  recordedSteps.push({
                    type: 'thought',
                    thought_signature: event.step.thought_signature,
                  });
                }
                continue;
              }

              if (event.event_type === 'step.start' && event.step?.type === 'function_call') {
                const stepIdx = typeof event.index === 'number' ? event.index : fallbackCallSeq++;
                const callId = event.step.id || `tc_${Date.now()}_${stepIdx}`;
                const initialArgs =
                  event.step.arguments &&
                  typeof event.step.arguments === 'object' &&
                  !Array.isArray(event.step.arguments)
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
                  thoughtSignature: event.step.thought_signature,
                });
                continue;
              }

              if (event.event_type === 'step.delta') {
                if (event.delta?.type === 'text' && event.delta.text) {
                  emittedChunksCount++;
                  streamTextBuffer += event.delta.text;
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

            // Flush trailing function calls without explicit step.stop
            for (const call of pendingCalls.values()) {
              if (!controller.signal.aborted) {
                emitFunctionCall(call);
              }
            }
            pendingCalls.clear();

            if (streamTextBuffer.trim()) {
              recordedSteps.push({
                type: 'model_output',
                content: [{ type: 'text', text: streamTextBuffer }],
              });
            }

            circuitBreaker.recordSuccess(activeModel.id);

            return {
              recordedSteps,
              emittedToolCallsCount,
              emittedChunksCount,
              activeModel,
            };
          } catch (streamErr) {
            if (timedOut || controller.signal.aborted) {
              throw streamErr;
            }
            const classified = classifyGeminiError(streamErr);
            circuitBreaker.recordFailure(activeModel.id, classified.category);

            // Failover seamlessly mid-turn ONLY if no partial output or before repeating tools
            if (failoversRemaining > 0 && classified.failoverEligible) {
              const next = selectFailoverModel(
                activeModel.id,
                classified,
                verifiedModels,
                circuitBreaker
              );
              if (next) {
                const fromId = activeModel.id;
                activeModel = next.model;
                failoversRemaining--;
                pendingCalls.clear();
                sendEvent({
                  type: 'model_failover',
                  fromModel: fromId,
                  toModel: activeModel.id,
                  reason: next.reason,
                  modelLabel: activeModel.label,
                  preservedCompletedActionIds: Array.from(flushedCallIds),
                });
                currentStream = await attemptStreamOpen(activeModel);
                continue;
              }
            }
            throw streamErr;
          }
        }
      };

      const opened = await openWithBoundedRetryAndFailover();
      const consumeResult = await runStreamConsume(opened);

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
        if (
          consumeResult.recordedSteps.some(
            (s) => s.type === 'function_call' || s.type === 'thought'
          )
        ) {
          sendEvent({
            type: 'turn_steps',
            modelUsed: consumeResult.activeModel.id,
            steps: consumeResult.recordedSteps,
            toolCallsEmitted: consumeResult.emittedToolCallsCount,
          });
        }
        sendEvent({
          type: 'done',
          modelUsed: consumeResult.activeModel.id,
          toolCallsEmitted: consumeResult.emittedToolCallsCount,
          timings: stageTimings,
        });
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
      const classified = classifyGeminiError(err);
      const formatted = deps.formatErrorMessage(err);
      const outStatus = formatted.status !== 500 ? formatted.status : classified.statusHint;
      const outMsg = formatted.message || classified.summary;
      if (!res.headersSent) {
        res.status(outStatus).json({ error: outMsg, category: classified.category });
      } else if (!res.writableEnded) {
        res.write(
          `data: ${JSON.stringify({
            type: 'error',
            status: outStatus,
            category: classified.category,
            stage,
            message: outMsg,
          })}\n\n`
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
