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
  type GeminiAuthDiagnostics,
  MISSING_GEMINI_CREDENTIAL_MESSAGE,
} from './geminiAuth.ts';
import {
  enforcePromptSafetyOnInterpretation,
  formatConversationMemoryContext,
  interpretUserPromptDeterministic,
  type interpretWithGeminiStructured,
  interpretWithGeminiStructuredDetailed,
  semanticIntentToAiIntent,
  shouldUseStructuredInterpreter,
  validateSemanticInterpretation,
  type GeminiJsonInterpretClient,
  type SemanticInterpreterSource,
} from './aiSemanticInterpreter.ts';
import {
  CONCISE_ACTION_SYSTEM_PROMPT,
  MEVO_CHART_TOOLS,
  classifyUserIntent,
  filterToolsByEffectiveResolution,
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
import {
  formatPairingErrorSummary,
  validateCallResultPairing,
  type CallResultPairingReport,
  type InteractionStepPayload,
} from '../src/engine/ai/callResultPairing.ts';
import { buildKnowledgeRagPacket } from '../src/engine/knowledge/index.ts';
import {
  authorizeChartActionExecution,
  buildCapabilityReadinessSnapshot,
  createActionAuthorizationContext,
  extractAndInspectMevoScriptBlocks,
  extractRawFallbackActionEntries,
  planSkillsForRequest,
  resolveEffectiveSkillTools,
  summarizeSkillPlan,
  synthesizeSpecialistEvidence,
  type ActionAuthorizationContext,
} from '../src/engine/ai/skills/index.ts';
import {
  formatChartEvidenceForPrompt,
  validateChartEvidenceSnapshot,
  type ChartEvidenceSnapshot,
} from '../src/engine/ai/chartEvidenceSnapshot.ts';
import {
  sanitizeResponseWithClaimAudit,
  summarizeClaimVerification,
  verifyClaimsAgainstSnapshot,
  type ClaimVerificationSummary,
} from '../src/engine/ai/claimEvidenceVerifier.ts';
import {
  coordinateSpecialistEvidence,
  formatCoordinatedEvidenceForPrompt,
  reconcileClaimReportWithCoordination,
} from '../src/engine/ai/specialistEvidenceCoordinator.ts';
import {
  detectAmbiguousReferenceNeedingClarification,
  detectAndResolveFollowUp,
  formatConversationalGroundingContract,
  sanitizeUserFacingMetadata,
} from '../src/engine/ai/conversationalGrounding.ts';
import {
  issueClarificationIntentGrant,
  type ClarificationReplayStore,
} from './clarificationGrant.ts';
import { selectRelevantFeatureLearning } from '../src/engine/ai/featureCapabilities/learning/retriever.ts';

export { validateCallResultPairing, formatPairingErrorSummary };
export type { CallResultPairingReport, InteractionStepPayload };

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
  createGeminiClientWithDiagnostics?: () => {
    client: GoogleGenAI | GeminiInteractionsClientLike | null;
    diagnostics: Omit<GeminiAuthDiagnostics, 'modelDiscoveryOk'>;
  };
  discoverConnectedModels: (
    force?: boolean,
    signal?: AbortSignal
  ) => Promise<{
    models: ConnectedAiModel[];
    error: string | null;
    aborted?: boolean;
    diagnostics?: GeminiAuthDiagnostics;
  }>;
  concurrencyGuard: ConcurrencyGuard;
  formatErrorMessage: (err: unknown) => { status: number; message: string };
  circuitBreaker?: ModelCircuitBreaker;
  slotWaitMs?: number;
  requestTimeoutMs?: number;
  discoveryTimeoutMs?: number;
  firstTokenTimeoutMs?: number;
  actionTimeoutMs?: number;
  toolResultTimeoutMs?: number;
  interpretTimeoutMs?: number;
  maxFailovers?: number;
  interpretPrompt?: typeof interpretWithGeminiStructured;
  clarificationSigningSecret?: string | null;
  clarificationReplayStore?: ClarificationReplayStore;
  clarificationReplayMode?: string | null;
  clarificationServerProcessId?: string | null;
  nodeEnv?: string | null;
}

interface PendingFunctionCall {
  id: string;
  name: string;
  initialArgs?: Record<string, unknown>;
  rawInitialArguments?: unknown;
  hasRawNonObjectInitialArgs?: boolean;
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

function extractActiveIndicatorsForRag(
  chartContext: string,
  conversationMemory?: Record<string, unknown> | null
): string[] {
  const found = new Set<string>();
  const activeMatch = chartContext.match(/ActiveIndicators=\[([^\]]*)\]/i);
  if (activeMatch?.[1]) {
    for (const item of activeMatch[1].split(',')) {
      const idPart = item.trim().split(/[\[\s]/)[0]?.toLowerCase();
      if (idPart && idPart !== 'none') found.add(idPart);
    }
  }
  const refs = conversationMemory?.chartRefs;
  if (refs && typeof refs === 'object' && !Array.isArray(refs)) {
    const lastId = (refs as Record<string, unknown>).lastIndicatorId;
    if (typeof lastId === 'string' && lastId.trim()) {
      found.add(lastId.trim().toLowerCase());
    }
  }
  return [...found];
}

function parseFunctionCallArgs(call: PendingFunctionCall):
  | { ok: true; args: Record<string, unknown> }
  | { ok: false; error: string; rawArguments: unknown } {
  const rawBuffer = call.argChunks.join('');
  if (rawBuffer.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(rawBuffer.trim());
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { ok: true, args: parsed as Record<string, unknown> };
      }
      return {
        ok: false,
        rawArguments: rawBuffer,
        error: `Tool "${call.name}" returned non-object arguments.`,
      };
    } catch (err) {
      return {
        ok: false,
        rawArguments: rawBuffer,
        error: `Malformed tool arguments for "${call.name}": ${err instanceof Error ? err.message : 'invalid JSON'}.`,
      };
    }
  }
  if (call.hasRawNonObjectInitialArgs) {
    return {
      ok: false,
      rawArguments: call.rawInitialArguments,
      error: `Tool "${call.name}" returned non-object arguments.`,
    };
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

/**
 * Builds the canonical `priorInteractionSteps + toolResults` sequence.
 * Preserves chronological order, `thought` steps (including `thought_signature`), `model_output`,
 * and exact 1:1 `function_call` -> `function_result` pairing.
 *
 * - Deduplicates overlapping incoming `toolResults` ONLY when the matching `call_id` already
 *   exists as both a `function_call` and a `function_result` in `priorInteractionSteps`.
 * - Preserves duplicate `function_call` IDs, duplicate `function_result` IDs already in
 *   `priorInteractionSteps`, ordering violations, and orphan `function_result`s so that
 *   `validateCallResultPairing()` authoritatively catches and blocks invalid provider requests.
 */
export function reconcileCanonicalContinuationInput(params: {
  priorInteractionSteps?: InteractionStepPayload[];
  toolResults?: ToolResultInput[];
}): {
  steps: InteractionStepPayload[];
  deduplicatedCount: number;
  pairing: CallResultPairingReport;
} {
  const prior = params.priorInteractionSteps ?? [];
  const incoming = params.toolResults ?? [];

  const canonicalSteps: InteractionStepPayload[] = [];
  const knownCallIds = new Set<string>();
  const seenPriorResultCallIds = new Set<string>();
  let deduplicatedCount = 0;

  for (const step of prior) {
    if (!step || typeof step !== 'object' || Array.isArray(step)) continue;
    const t = String(step.type || '');
    if (t === 'function_call') {
      const id = typeof step.id === 'string' ? step.id.trim() : '';
      if (id) knownCallIds.add(id);
      canonicalSteps.push(step);
      continue;
    }
    if (t === 'function_result') {
      const cid = typeof step.call_id === 'string' ? step.call_id.trim() : '';
      if (cid) seenPriorResultCallIds.add(cid);
      canonicalSteps.push(step);
      continue;
    }
    // Preserve thought (with thought_signature), model_output, user_input chronologically
    canonicalSteps.push(step);
  }

  for (const tr of incoming) {
    const cid = tr.callId.trim();
    if (cid && knownCallIds.has(cid) && seenPriorResultCallIds.has(cid)) {
      deduplicatedCount++;
      continue;
    }
    canonicalSteps.push(formatToolResultStep(tr));
  }

  return {
    steps: canonicalSteps,
    deduplicatedCount,
    pairing: validateCallResultPairing(canonicalSteps),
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
      chartEvidenceSnapshot: rawChartEvidenceSnapshot,
      previousChartEvidenceSnapshot: rawPreviousChartEvidenceSnapshot,
      conversationId,
      requestId,
      assistantMessageId,
      conversationMemory,
      toolResults,
      priorInteractionSteps,
      completedActionIds,
      voiceTurnContext,
    } = validation.value;
    const isVoiceTranscript = voiceTurnContext?.inputModality === 'voice_transcript';

    const hasRawSnapshot = rawChartEvidenceSnapshot !== undefined;
    const snapshotValidation = hasRawSnapshot
      ? validateChartEvidenceSnapshot(rawChartEvidenceSnapshot)
      : null;
    const validatedSnapshot: ChartEvidenceSnapshot | null = snapshotValidation?.ok
      ? snapshotValidation.snapshot
      : null;
    const snapshotUnavailableReason: string | undefined = !hasRawSnapshot
      ? 'snapshot_missing'
      : !snapshotValidation?.ok
        ? 'snapshot_invalid'
        : undefined;

    // Previous snapshot is validated strictly for historical comparison — NEVER used as current evidence!
    const hasRawPreviousSnapshot = rawPreviousChartEvidenceSnapshot !== undefined;
    const previousSnapshotValidation = hasRawPreviousSnapshot
      ? validateChartEvidenceSnapshot(rawPreviousChartEvidenceSnapshot)
      : null;
    const validatedPreviousSnapshot: ChartEvidenceSnapshot | null = previousSnapshotValidation?.ok
      ? previousSnapshotValidation.snapshot
      : null;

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

      const resolvedAuth = deps.createGeminiClientWithDiagnostics
        ? deps.createGeminiClientWithDiagnostics()
        : {
            client: deps.createGeminiClient(),
            diagnostics: undefined,
          };
      const ai = resolvedAuth.client;
      if (!ai) {
        res.status(503).json({
          error: MISSING_GEMINI_CREDENTIAL_MESSAGE,
          diagnostics: {
            credentialDetected: resolvedAuth.diagnostics?.credentialDetected ?? false,
            credentialSource: resolvedAuth.diagnostics?.credentialSource ?? null,
            clientInitialized: false,
            modelDiscoveryOk: false,
          },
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
          ...(discovery.diagnostics ? { diagnostics: discovery.diagnostics } : {}),
        });
        return;
      }

      setStage('setup');
      const hasAttachment = attachmentText.trim().length > 0;
      const deterministicRaw = interpretUserPromptDeterministic({
        prompt,
        hasAttachment,
        isVoiceTranscript,
        history,
        conversationMemory,
        conversationId: conversationMemory?.conversationId as string | undefined,
      });
      const deterministicSafety = enforcePromptSafetyOnInterpretation(prompt, deterministicRaw);

      let semantic = deterministicSafety.interpretation;
      let interpreterSource: SemanticInterpreterSource = 'deterministic_fallback';
      let usedStructuredInterpreter = false;
      let interpreterFallbackReason: string | undefined;
      let interpreterConsistencyAdjusted = deterministicSafety.adjusted;
      let interpreterConsistencyNotes = deterministicSafety.notes;

      if (
        shouldUseStructuredInterpreter({
          prompt,
          hasAttachment,
          isContinuationTurn,
          deterministic: deterministicSafety.interpretation,
        })
      ) {
        const availableForInterpret = verifiedModels.filter(
          (m) => !circuitBreaker.isQuotaBlocked(m.id)
        );
        const fastInterpretModel =
          availableForInterpret.find((m) => m.id === 'gemini-flash-latest') ||
          availableForInterpret.find((m) => m.id === 'gemini-helium') ||
          availableForInterpret[0];
        if (fastInterpretModel) {
          const interpretController = new AbortController();
          const onOuterAbort = () => interpretController.abort();
          controller.signal.addEventListener('abort', onOuterAbort, { once: true });
          const interpretTimer = setTimeout(
            () => interpretController.abort(),
            Math.min(deps.interpretTimeoutMs ?? 4_500, deps.actionTimeoutMs ?? 30_000)
          );
          if (typeof interpretTimer.unref === 'function') interpretTimer.unref();
          try {
            if (deps.interpretPrompt) {
              const customOut = await deps.interpretPrompt({
                client: ai as unknown as GeminiJsonInterpretClient,
                model: fastInterpretModel.id,
                prompt,
                chartContext,
                history,
                conversationMemory,
                signal: interpretController.signal,
              });
              const validatedCustom = validateSemanticInterpretation(customOut);
              if (validatedCustom) {
                const safetyCustom = enforcePromptSafetyOnInterpretation(prompt, validatedCustom);
                semantic = safetyCustom.interpretation;
                interpreterSource = 'gemini_structured';
                usedStructuredInterpreter = true;
                interpreterConsistencyAdjusted = safetyCustom.adjusted;
                interpreterConsistencyNotes = safetyCustom.notes;
              } else {
                interpreterFallbackReason =
                  'Custom semantic interpreter output failed schema or consistency validation.';
              }
            } else {
              const detailed = await interpretWithGeminiStructuredDetailed({
                client: ai as unknown as GeminiJsonInterpretClient,
                model: fastInterpretModel.id,
                prompt,
                chartContext,
                history,
                conversationMemory,
                signal: interpretController.signal,
              });
              semantic = detailed.interpretation;
              interpreterSource = detailed.source;
              usedStructuredInterpreter = detailed.usedStructuredInterpreter;
              interpreterFallbackReason = detailed.fallbackReason;
              interpreterConsistencyAdjusted = detailed.consistencyAdjusted;
              interpreterConsistencyNotes = detailed.consistencyNotes;
            }
          } catch (interpretErr) {
            interpreterSource = 'deterministic_fallback';
            usedStructuredInterpreter = false;
            interpreterFallbackReason =
              interpretErr instanceof Error && interpretErr.message
                ? `Semantic interpreter failed: ${interpretErr.message}`
                : 'Semantic interpreter failed.';
          } finally {
            clearTimeout(interpretTimer);
            controller.signal.removeEventListener('abort', onOuterAbort);
          }
        } else {
          interpreterFallbackReason = 'No verified model available for structured interpretation.';
        }
      } else {
        interpreterFallbackReason = isContinuationTurn
          ? 'Continuation turn reuses prior semantic context.'
          : hasAttachment
            ? 'Attachment turn uses deterministic routing.'
            : 'Prompt qualified for fast deterministic routing.';
      }

      if (controller.signal.aborted) {
        if (timedOut && !clientDisconnected && !res.writableEnded) {
          res.status(504).json({
            error: 'AI request timed out during semantic interpretation.',
            stage: 'setup',
            elapsedMs: Date.now() - overallStartMs,
          });
        }
        return;
      }

      const activeIndicatorIdsForRag = extractActiveIndicatorsForRag(chartContext, conversationMemory);
      const activeDrawingMatch = chartContext.match(/ActiveDrawings=\[([^\]]*)\]/i);
      const activeDrawingTools = activeDrawingMatch?.[1]
        ? activeDrawingMatch[1]
            .split(',')
            .map((s) => s.trim().split(/[\s[#]/)[0]?.toLowerCase())
            .filter((s): s is string => Boolean(s && s !== 'none'))
        : [];
      const quantReportObj =
        quantReport && typeof quantReport === 'object' && !Array.isArray(quantReport)
          ? (quantReport as Record<string, unknown>)
          : null;
      const dataQualityObj =
        quantReportObj?.dataQuality && typeof quantReportObj.dataQuality === 'object'
          ? (quantReportObj.dataQuality as Record<string, unknown>)
          : null;
      const provStr = String(dataQualityObj?.volumeProvenance ?? '').toLowerCase();
      const orderFlowAvailable =
        typeof dataQualityObj?.orderFlowAvailable === 'boolean'
          ? dataQualityObj.orderFlowAvailable
          : provStr.length > 0
            ? !provStr.includes('unavailable') &&
              !provStr.includes('synthetic') &&
              !provStr.includes('tick')
            : undefined;
      const liveDepthAvailable =
        typeof dataQualityObj?.liveDepthAvailable === 'boolean'
          ? dataQualityObj.liveDepthAvailable
          : undefined;
      const sampleBars =
        typeof quantReportObj?.sampleBars === 'number' ? quantReportObj.sampleBars : undefined;
      const scriptInspection = extractAndInspectMevoScriptBlocks(`${prompt}\n${attachmentText}`);
      const reportRepaintWarnings = Array.isArray(dataQualityObj?.repaintWarnings)
        ? dataQualityObj.repaintWarnings.filter((x): x is string => typeof x === 'string')
        : [];
      const mergedRepaintWarnings = Array.from(
        new Set([...reportRepaintWarnings, ...scriptInspection.repaintWarnings])
      );
      const activeMarketMatch = chartContext.match(/Market(?:Type)?[=:]\s*([a-z0-9_-]+)/i);
      const activeSymbolMatch = chartContext.match(/Symbol[=:]\s*([^\s|]+)/i);
      const activeTfMatch = chartContext.match(/TF[=:]\s*([a-z0-9]+)/i);
      const providerMatch = chartContext.match(/Provider[=:]\s*([^|\n]+)/i);
      const activeMarketType =
        (typeof quantReportObj?.marketType === 'string' && quantReportObj.marketType) ||
        activeMarketMatch?.[1] ||
        undefined;
      const activeSymbol =
        (typeof quantReportObj?.symbol === 'string' && quantReportObj.symbol) ||
        activeSymbolMatch?.[1] ||
        (typeof conversationMemory?.activeSymbol === 'string' ? conversationMemory.activeSymbol : undefined);
      const activeTimeframe =
        (typeof quantReportObj?.timeframe === 'string' && quantReportObj.timeframe) ||
        activeTfMatch?.[1] ||
        (typeof conversationMemory?.activeTimeframe === 'string'
          ? conversationMemory.activeTimeframe
          : undefined);
      const providerLabel = providerMatch?.[1]?.trim();
      const isDelayedOrEod =
        Boolean(dataQualityObj?.isDelayedOrEod) ||
        /\b(delayed|end of day|eod|reference rate)\b/i.test(chartContext);
      const isDemoSample =
        Boolean(dataQualityObj?.isDemoSample) ||
        /\b(demo|sample preview|synthetic)\b/i.test(chartContext) ||
        provStr.includes('synthetic');
      const feedStatus = /\bNO OHLCV BARS LOADED\b/i.test(chartContext)
        ? 'NO OHLCV BARS LOADED'
        : undefined;

      const memTyped = conversationMemory as {
        summary?: string;
        dialogueState?: {
          activeTask?: string;
          lastAssistantProposal?: string;
          currentWorkflowStage?: string;
          pendingQuestion?: string;
          lastUserInstruction?: string;
        };
        chartRefs?: {
          lastIndicatorId?: string;
          lastDrawingTool?: string;
        };
        activeSkillPlan?: { needsRoutingClarification?: boolean };
        pendingClarification?: unknown;
      } | null;

      const lastAssistantMsg = [...history].reverse().find((h) => h.role === 'assistant');
      const lastAssistantWasRoutingClarification = Boolean(
        history.length >= 2 &&
          (memTyped?.activeSkillPlan?.needsRoutingClarification ||
            (lastAssistantMsg &&
              /\?/.test(lastAssistantMsg.text) &&
              /\b(?:clarif|which\s+(?:part|focus|option|one|analysis)|would\s+you\s+like\s+me\s+to\s+(?:check|focus|review)|active\s+indicators.*market\s+structure)\b/i.test(
                lastAssistantMsg.text
              )))
      );

      const recentHistoryTerms = history
        .slice(-4)
        .filter(
          (h) =>
            h.text.trim().length > 0 &&
            !(h.role === 'assistant' && lastAssistantWasRoutingClarification && h.text === lastAssistantMsg?.text)
        )
        .map((h) => h.text.trim().slice(0, 180));

      const conversationContextTerms = [
        typeof memTyped?.summary === 'string' ? memTyped.summary : '',
        typeof memTyped?.dialogueState?.activeTask === 'string' ? memTyped.dialogueState.activeTask : '',
        typeof memTyped?.dialogueState?.lastAssistantProposal === 'string'
          ? memTyped.dialogueState.lastAssistantProposal
          : '',
        typeof memTyped?.dialogueState?.currentWorkflowStage === 'string'
          ? memTyped.dialogueState.currentWorkflowStage
          : '',
        typeof memTyped?.dialogueState?.lastUserInstruction === 'string'
          ? memTyped.dialogueState.lastUserInstruction
          : '',
        typeof memTyped?.chartRefs?.lastIndicatorId === 'string'
          ? memTyped.chartRefs.lastIndicatorId
          : '',
        typeof memTyped?.chartRefs?.lastDrawingTool === 'string'
          ? memTyped.chartRefs.lastDrawingTool
          : '',
        ...recentHistoryTerms,
      ].filter((s) => s.trim().length > 0);

      let baseIntent = semanticIntentToAiIntent(semantic) || classifyUserIntent(prompt, hasAttachment);
      const initialIsReadOnly =
        !semantic.requiresChartMutation &&
        (semantic.primaryIntent === 'explain' || semantic.primaryIntent === 'analyze');
      const initialIsClarification = Boolean(semantic.shouldClarify && !initialIsReadOnly);
      const initialIsAction =
        !initialIsReadOnly &&
        !initialIsClarification &&
        (isActionIntent(baseIntent) || isContinuationTurn);

      const skillPlan = planSkillsForRequest({
        prompt,
        semantic,
        intent: baseIntent,
        isActionFastPath: initialIsAction,
        isVoiceTranscript,
        hasAttachment,
        activeIndicatorIds: activeIndicatorIdsForRag,
        activeDrawingTools,
        activeSymbol,
        activeMarketType,
        volumeProvenance: String(dataQualityObj?.volumeProvenance ?? ''),
        sampleBars,
        hasRepaintWarnings: mergedRepaintWarnings.length > 0,
        isDemoOrDelayed: isDemoSample || isDelayedOrEod,
        hasChartState: Boolean(chartContext.trim()) || Boolean(quantReportObj),
        conversationContextTerms,
        activeTask: memTyped?.dialogueState?.activeTask,
      });

      const enforceLowConfidenceClarification = Boolean(
        skillPlan.needsRoutingClarification &&
          !lastAssistantWasRoutingClarification &&
          !isContinuationTurn
      );

      if (enforceLowConfidenceClarification) {
        semantic = {
          ...semantic,
          shouldClarify: true,
          requiresChartMutation: false,
          requiresToolCall: false,
          ambiguousReferences: Array.from(
            new Set([...semantic.ambiguousReferences, 'low_confidence_skill_routing'])
          ),
          reasoningSummary:
            skillPlan.routingClarificationReason ||
            'Low-confidence skill routing requires user clarification before executing analytical or mutating operations.',
        };
        baseIntent = semanticIntentToAiIntent(semantic) || classifyUserIntent(prompt, hasAttachment);
      }

      const isReadOnlyQuestion =
        !enforceLowConfidenceClarification &&
        !semantic.requiresChartMutation &&
        (semantic.primaryIntent === 'explain' || semantic.primaryIntent === 'analyze');
      const isClarificationTurn = Boolean(
        enforceLowConfidenceClarification || (semantic.shouldClarify && !isReadOnlyQuestion)
      );
      const isActionRequest =
        !isReadOnlyQuestion &&
        !isClarificationTurn &&
        (isActionIntent(baseIntent) || isContinuationTurn);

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
          const allQuotaExhausted =
            verifiedModels.length > 0 &&
            verifiedModels.every((m) => circuitBreaker.isQuotaBlocked(m.id));
          if (allQuotaExhausted) {
            res.status(429).json({
              error:
                'Gemini free-tier quota has been reached across available models. Requests are paused without using any paid fallback; your conversation and unfinished tasks are preserved so you can resume later.',
              category: 'quota_exhausted',
              quotaExhausted: true,
              preservedConversationId: conversationId,
              preservedCompletedActionIds: completedActionIds ?? [],
            });
            return;
          }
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
        if (circuitBreaker.isQuotaBlocked(exact.id)) {
          const fallback = selectFailoverModel(
            exact.id,
            {
              category: 'quota_exhausted',
              retryable: false,
              failoverEligible: true,
              statusHint: 429,
              summary: 'Quota exhausted on the selected Gemini model.',
            },
            verifiedModels,
            circuitBreaker
          );
          if (!fallback) {
            res.status(429).json({
              error:
                'Gemini free-tier quota has been reached across available models. Requests are paused without using any paid fallback; your conversation and unfinished tasks are preserved so you can resume later.',
              category: 'quota_exhausted',
              quotaExhausted: true,
              preservedConversationId: conversationId,
              preservedCompletedActionIds: completedActionIds ?? [],
            });
            return;
          }
          chosen = fallback.model;
          routeReason = fallback.reason;
        } else {
          chosen = exact;
          routeReason = `Manually selected ${exact.label}`;
        }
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

      const memorySummaryBlock = formatConversationMemoryContext(conversationMemory, {
        conversationId,
        symbol: activeSymbol,
        timeframe: activeTimeframe,
      });
      const alreadyAppliedNotice =
        completedActionIds && completedActionIds.length > 0
          ? `\nAlreadyCompletedActionIds (DO NOT repeat these): ${completedActionIds.join(', ')}`
          : '';
      const continuationInstruction = isContinuationTurn
        ? '\nTOOL-RESULT CONTINUATION: Verified tool results have been returned below. Inspect them carefully, call any next dependent tool if needed, or give a concise factual summary strictly matching the actual verified results.'
        : '';

      const semanticHint =
        isReadOnlyQuestion
          ? `\nSemanticNote: READ-ONLY QUESTION/ADVISORY TURN (${semantic.reasoningSummary}). Answer using observed telemetry or inspect_chart_state only; DO NOT add, remove, modify, or draw anything on the chart.`
          : semantic.shouldClarify
            ? `\nSemanticNote: AMBIGUOUS INSTRUCTION (${semantic.reasoningSummary}; refs=${semantic.ambiguousReferences.join(', ')}). Invoke ask_clarification rather than performing speculative chart mutations.`
            : semantic.primaryIntent === 'follow_up_correction' || semantic.primaryIntent === 'follow_up_clarification'
              ? `\nSemanticNote: Follow-up resolution (${semantic.reasoningSummary}; targets=${semantic.targetObjects.join(', ')}; refs=${semantic.ambiguousReferences.join(', ')}). Use ActiveReferences and PendingClarification to target the exact object.`
              : `\nSemanticNote: ${semantic.reasoningSummary}${semantic.targetObjects.length ? ` Targets: ${semantic.targetObjects.join(', ')}.` : ''}`;

      const clarificationMandate = enforceLowConfidenceClarification
        ? '\nLOW-CONFIDENCE ROUTING CLARIFICATION MANDATE: The user prompt does not specify a clear target or analysis workflow. Do NOT run speculative chart mutations or historical backtests. Ask one brief, helpful clarifying question presenting 4 relevant MEVO options: checking active indicators, inspecting market structure, reviewing volume & order flow, or evaluating historical setups.'
        : isClarificationTurn
          ? '\nCLARIFICATION MANDATE: The user instruction has ambiguity. You are strictly in clarification mode. Do NOT attempt to add, remove, or modify indicators or drawings. Call inspect_chart_state to check active objects, then call ask_clarification with candidate options so the user can choose.'
          : '';

      const isStrategyResearchTurn = baseIntent === 'script_or_strategy';
      const effectiveToolRes = resolveEffectiveSkillTools({
        plan: skillPlan,
        isReadOnlyQuestion,
        isClarificationTurn,
        isStrategyResearchTurn,
        baseIntent,
      });

      const ragPacket = buildKnowledgeRagPacket(
        skillPlan.normalization.selfCorrection.detected
          ? skillPlan.normalization.selfCorrection.retainedClause
          : skillPlan.normalization.normalizedPrompt || prompt,
        {
          maxResults: isActionRequest ? 3 : 4,
          maxContextChars: isActionRequest ? 1500 : 2800,
          activeIndicatorIds: activeIndicatorIdsForRag,
          activeDrawingTools,
          preferredDomains: skillPlan.resolvedKnowledgeDomains,
          primarySkillId: skillPlan.primarySkill.skillId,
          supportingSkillIds: skillPlan.supportingSkills.map((s) => s.skillId),
          conversationContextTerms,
          hasChartState: Boolean(chartContext.trim()) || Boolean(quantReportObj),
          orderFlowAvailable,
          liveDepthAvailable,
        }
      );

      const specialistSynthesis = synthesizeSpecialistEvidence({
        plan: skillPlan,
        quantReport: quantReportObj as Record<string, unknown> | null,
        ragPacket,
        chartSummary: {
          symbol: activeSymbol,
          timeframe: activeTimeframe,
          marketType: activeMarketType,
          barCount: sampleBars,
          provider: providerLabel,
          feedStatus,
          isDelayedOrEod,
          isDemoSample,
          orderFlowAvailable,
          liveDepthAvailable,
          ...(mergedRepaintWarnings.length > 0 ? { repaintWarnings: mergedRepaintWarnings } : {}),
        },
      });
      let coordinatedEvidence = coordinateSpecialistEvidence({
        snapshot: validatedSnapshot,
        synthesis: specialistSynthesis,
      });
      const coordinatedEvidenceNote = formatCoordinatedEvidenceForPrompt(coordinatedEvidence);
      const auditorChallengesMeta = specialistSynthesis.auditorChallenges.slice(0, 5);
      const skillPlanSummary = summarizeSkillPlan(skillPlan);
      const capabilityReadinessMeta = buildCapabilityReadinessSnapshot(
        skillPlan,
        specialistSynthesis,
        { ragPacket, requestId }
      );
      const blockerAuditorNote = specialistSynthesis.auditorChallenges
        .filter((c) => c.severity === 'blocker' || c.severity === 'warning')
        .slice(0, 3)
        .map((c) => `[${c.severity.toUpperCase()} · ${c.userFacingLabel || c.code}] ${c.summary}`)
        .join('\n');

      const shouldInjectRagContext =
        ragPacket.hits.length > 0 &&
        (!isClarificationTurn ||
          isReadOnlyQuestion ||
          baseIntent === 'draw_object' ||
          baseIntent === 'analyze' ||
          baseIntent === 'explain');

      const knowledgeContextMeta =
        ragPacket.citations.length > 0 ||
        isReadOnlyQuestion ||
        specialistSynthesis.evidenceSupportLevel === 'Unsupported or unavailable'
          ? {
              primarySpecialist: ragPacket.specialistPlan.primaryRole.title,
              primarySpecialistId: ragPacket.specialistPlan.primaryRole.id,
              ...(ragPacket.specialistPlan.coordinatedWithSkillId
                ? { coordinatedWithSkillId: ragPacket.specialistPlan.coordinatedWithSkillId }
                : {}),
              ...(ragPacket.specialistPlan.alignmentStatus
                ? { specialistAlignmentStatus: ragPacket.specialistPlan.alignmentStatus }
                : {}),
              secondarySpecialists: ragPacket.specialistPlan.secondaryRoles.map((r) => r.title),
              evidenceLevel: specialistSynthesis.evidenceSupportLevel,
              evidenceBasis:
                specialistSynthesis.evidenceSupportLevel !== ragPacket.evidenceAssessment.level
                  ? `${ragPacket.evidenceAssessment.basisSummary} [Auditor adjusted to "${specialistSynthesis.evidenceSupportLevel}"]`
                  : ragPacket.evidenceAssessment.basisSummary,
              prioritizedDomains: ragPacket.specialistPlan.prioritizedDomains,
              citations: ragPacket.citations.slice(0, 4).map((c) => ({
                entryId: c.entryId,
                title: c.title,
                domain: c.domain,
                score: c.score,
                sourceIds: c.sourceIds,
                sourceNames: c.sourceNames,
                ...(c.relatedIndicatorIds ? { relatedIndicatorIds: c.relatedIndicatorIds } : {}),
                ...(c.mevoNote ? { mevoNote: c.mevoNote } : {}),
              })),
              cacheHit: ragPacket.cacheHit,
            }
          : undefined;

      const voiceTraceNote =
        isVoiceTranscript &&
        skillPlan.normalization.normalizedPrompt !== skillPlan.normalization.originalPrompt
          ? `\nVoiceNormalizationTrace: original="${skillPlan.normalization.originalPrompt.slice(0, 140)}" -> normalized="${skillPlan.normalization.normalizedPrompt.slice(0, 140)}"`
          : '';

      const compoundSubtasks = skillPlan.normalization.compoundSubtasks ?? [];
      const compoundPlanNote =
        compoundSubtasks.length >= 2
          ? `\nCompoundRequestPlan (${compoundSubtasks.length} ordered stages — address each in order without skipping):\n${compoundSubtasks
              .map(
                (st) =>
                  `${st.order}. [${st.kind}${st.readOnlyConstraint ? ', read-only' : st.requiresApproval ? ', approval-gated' : ''}] ${st.clause}`
              )
              .join('\n')}`
          : '';

      const specialistConflicts = specialistSynthesis.specialistConflicts ?? [];
      const specialistConflictNote =
        specialistConflicts.length > 0
          ? `\nSpecialistConflicts (surface these disagreements honestly instead of forcing a one-sided conclusion):\n${specialistConflicts
              .map((cf) => `- [${cf.topic}] ${cf.summary}`)
              .join('\n')}`
          : '';

      const memSymbol =
        typeof conversationMemory?.activeSymbol === 'string'
          ? conversationMemory.activeSymbol.trim()
          : '';
      const memTf =
        typeof conversationMemory?.activeTimeframe === 'string'
          ? conversationMemory.activeTimeframe.trim()
          : '';
      const staleParts: string[] = [];
      if (memSymbol && activeSymbol && memSymbol.toUpperCase() !== activeSymbol.toUpperCase()) {
        staleParts.push(`symbol changed ${memSymbol} -> ${activeSymbol}`);
      }
      if (memTf && activeTimeframe && memTf.toLowerCase() !== activeTimeframe.toLowerCase()) {
        staleParts.push(`timeframe changed ${memTf} -> ${activeTimeframe}`);
      }
      const staleContextNote =
        staleParts.length > 0
          ? `\nStaleContextWarning: Active chart differs from prior conversation memory (${staleParts.join('; ')}). Ground analysis strictly in the LIVE chart telemetry and do not silently carry old symbol/timeframe proposals forward.`
          : '';

      const negatedTargets = skillPlan.normalization.negatedTargets ?? [];
      const relativeAdjustments = skillPlan.normalization.relativeAdjustments ?? [];
      const retainedValidSubtasks = skillPlan.normalization.retainedValidSubtasks ?? [];
      const requestedParamPairs = Object.entries(semantic.requestedParameters ?? {}).filter(
        ([, v]) => v !== undefined && v !== null && String(v).trim() !== ''
      );
      const semanticDeps = semantic.subtaskDependencies ?? [];

      const understandingParts: string[] = [];
      if (semantic.conversationalIntent) {
        understandingParts.push(
          `intent=${semantic.conversationalIntent}${semantic.secondaryIntents?.length ? ` (secondary: ${semantic.secondaryIntents.join(', ')})` : ''}`
        );
      }
      if (semantic.normalizedMeaning && semantic.normalizedMeaning !== prompt.trim()) {
        understandingParts.push(`normalizedMeaning="${semantic.normalizedMeaning.slice(0, 180)}"`);
      }
      if (semantic.readOnlyIntent || isReadOnlyQuestion) {
        understandingParts.push('readOnly=true (do not mutate chart)');
      }
      if (semantic.targetChartOrWorkspace) {
        const tgtParts = [
          semantic.targetChartOrWorkspace.symbol ? `symbol=${semantic.targetChartOrWorkspace.symbol}` : '',
          semantic.targetChartOrWorkspace.timeframe ? `timeframe=${semantic.targetChartOrWorkspace.timeframe}` : '',
          semantic.targetChartOrWorkspace.workspaceAction ? `workspace=${semantic.targetChartOrWorkspace.workspaceAction}` : '',
        ].filter(Boolean);
        if (tgtParts.length > 0) {
          understandingParts.push(`targetContext={${tgtParts.join(', ')}}`);
        }
      }
      if (requestedParamPairs.length > 0) {
        understandingParts.push(
          `requestedParameters={${requestedParamPairs.map(([k, v]) => `${k}:${String(v)}`).join(', ')}}`
        );
      }
      if (relativeAdjustments.length > 0) {
        understandingParts.push(
          `relativeAdjustments=[${relativeAdjustments.map((r) => `${r.target}.${r.parameter}:${r.direction}`).join('; ')}]`
        );
      }
      if (semantic.inheritedReferences?.length) {
        understandingParts.push(`inheritedRefs=[${semantic.inheritedReferences.join(', ')}]`);
      }
      if (negatedTargets.length > 0) {
        understandingParts.push(
          `DO_NOT_TOUCH / EXCLUDED=[${negatedTargets.join('; ')}]`
        );
      }
      if (retainedValidSubtasks.length > 0) {
        understandingParts.push(`retainedSubtasks=[${retainedValidSubtasks.join('; ')}]`);
      }
      if (semanticDeps.length >= 2) {
        understandingParts.push(
          `orderedDependencies=[${semanticDeps
            .map((d) => {
              const flags = [
                d.readOnly ? 'read-only' : '',
                d.approvalRequired ? 'approval-gated' : '',
                d.status && d.status !== 'pending' ? d.status : '',
              ]
                .filter(Boolean)
                .join(',');
              return `${d.order}.${d.action}${flags ? `(${flags})` : ''}`;
            })
            .join(' -> ')}]`
        );
      }
      const conversationalUnderstandingNote =
        understandingParts.length > 0
          ? `\nConversationalUnderstanding: ${understandingParts.join(' | ')}\nOutputHygiene: Reply in natural trader language only. NEVER expose internal skill IDs, routing scores, plan IDs, JSON field names, or internal context tag labels to the user.`
          : '\nOutputHygiene: Reply in natural trader language only. NEVER expose internal skill IDs, routing scores, plan IDs, JSON field names, or internal context tag labels to the user.';

      const isAttachmentOnlyResearch = Boolean(
        hasAttachment &&
          /\b(attach(?:ed|ment)|uploaded|document|file|pdf|csv|transcript|paper)\b/i.test(prompt) &&
          !/\b(chart|candle|bar|rsi|ema|sma|macd|bos|choch|cvd|poc|vah|val|symbol|timeframe|structure|order\s*flow|indicator|volume\s+profile|l2|depth|footprint|htf)\b/i.test(
            prompt
          )
      );
      const shouldAuditReadOnlyResponse = Boolean(
        validatedSnapshot &&
          isReadOnlyQuestion &&
          !isActionRequest &&
          !isClarificationTurn &&
          !isStrategyResearchTurn &&
          !isAttachmentOnlyResearch
      );
      const auditSkipReason: string | undefined = !validatedSnapshot
        ? snapshotUnavailableReason
        : isActionRequest
          ? 'action_request'
          : isClarificationTurn
            ? 'clarification_turn'
            : isStrategyResearchTurn
              ? 'script_or_strategy'
              : isAttachmentOnlyResearch
                ? 'attachment_only_research'
                : !isReadOnlyQuestion
                  ? 'not_read_only'
                  : undefined;

      const structuredEvidenceBlock =
        validatedSnapshot && !isActionRequest
          ? `\nStructured Chart Evidence Snapshot (content-integrity verified, client-supplied):\n${formatChartEvidenceForPrompt(validatedSnapshot, { maxChars: 2_800 })}\n\nChart Evidence Contract:\n1. Use the current structured snapshot for specific chart facts.\n2. Separate observed values from calculated metrics and interpretation.\n3. Distinguish completed bars from forming bars.\n4. Acknowledge unavailable data.\n5. Avoid invented prices, indicator readings, structural events and order-flow measurements.\n6. Avoid claiming live data when the snapshot does not establish live and sufficiently fresh data.\n7. Avoid claiming verified HTF confluence without verified HTF evidence.\n8. Avoid presenting hypotheses as confirmed observations.\n9. Never expose internal evidence paths, verifier implementation details, snapshot IDs or internal metadata to the user.`
          : '';

      const followUpResolution = detectAndResolveFollowUp({
        prompt,
        history,
        currentSnapshot: validatedSnapshot,
        previousSnapshot: validatedPreviousSnapshot,
        previousChartMeta: {
          symbol: memSymbol || undefined,
          timeframe: memTf || undefined,
        },
      });
      const conversationalGroundingBlock = !isActionRequest
        ? `\n${formatConversationalGroundingContract({
            followUp: followUpResolution,
            snapshot: validatedSnapshot,
            coordination: coordinatedEvidence,
            hasUnverifiedProvenance: Boolean(
              validatedSnapshot && !validatedSnapshot.marketData.provenance.verified
            ),
            isPartialCoverage: shouldAuditReadOnlyResponse,
          })}`
        : '';

      const featureLearning = selectRelevantFeatureLearning({
        prompt,
        primarySkillId: skillPlan.primarySkill.skillId,
        supportingSkillIds: skillPlan.supportingSkills.map((s) => s.skillId),
        conversationContextTerms,
        maxChars: 520,
      });

      const systemInstruction = isActionRequest
        ? [
            CONCISE_ACTION_SYSTEM_PROMPT,
            `\n${skillPlan.promptGuidanceBlock}`,
            featureLearning.promptBlock ? `\n${featureLearning.promptBlock}` : '',
            blockerAuditorNote ? `\nAuditor Safeguards:\n${blockerAuditorNote}` : '',
            conversationalUnderstandingNote,
            compoundPlanNote,
            specialistConflictNote,
            staleContextNote,
            voiceTraceNote,
            memorySummaryBlock ? `\nConversation Memory:\n${memorySummaryBlock}` : '',
            chartContext ? `\nActive Chart State & Telemetry:\n${chartContext}` : '',
            shouldInjectRagContext ? `\n${ragPacket.promptContextBlock}` : '',
            semanticHint,
            clarificationMandate,
            alreadyAppliedNotice,
            continuationInstruction,
            hasAttachment ? `\nAttached Context:\n${attachmentText}` : '',
          ]
            .filter(Boolean)
            .join('\n')
        : [
            QUANT_SPECIALIST_SYSTEM_PROMPT.trim(),
            `\n${skillPlan.promptGuidanceBlock}`,
            featureLearning.promptBlock ? `\n${featureLearning.promptBlock}` : '',
            blockerAuditorNote ? `\nAuditor Safeguards:\n${blockerAuditorNote}` : '',
            conversationalUnderstandingNote,
            compoundPlanNote,
            specialistConflictNote,
            staleContextNote,
            specialistSynthesis.unavailableInformation.length > 0
              ? `\nUnavailable Data Guardrails:\n${specialistSynthesis.unavailableInformation.slice(0, 3).join(' ; ')}`
              : '',
            voiceTraceNote,
            memorySummaryBlock ? `\nConversation Memory:\n${memorySummaryBlock}` : '',
            chartContext ? `\nObserved Chart Telemetry:\n${chartContext}` : '',
            structuredEvidenceBlock,
            coordinatedEvidenceNote ? `\nCoordinated Evidence Summary:\n${coordinatedEvidenceNote}` : '',
            conversationalGroundingBlock,
            shouldInjectRagContext ? `\n${ragPacket.promptContextBlock}` : '',
            semanticHint,
            clarificationMandate,
            continuationInstruction,
            reduced.json
              ? `\nDeterministic Quantitative Engine Output (Valid JSON):\n${reduced.json}${reductionNotice}`
              : '',
            hasAttachment ? `\nAttached Research File Context:\n${attachmentText}` : '',
          ]
            .filter(Boolean)
            .join('\n');

      // Reconcile stateless interaction steps and enforce authoritative 1:1 pairing BEFORE contacting Gemini
      const reconciledContinuation = reconcileCanonicalContinuationInput({
        priorInteractionSteps,
        toolResults,
      });

      const hasToolProtocolSteps =
        isContinuationTurn ||
        Boolean(
          priorInteractionSteps?.some(
            (s) => s.type === 'function_call' || s.type === 'function_result'
          )
        );
      if (hasToolProtocolSteps && !reconciledContinuation.pairing.ok) {
        res.status(400).json({
          error: `Invalid function-call/result protocol pairing: ${formatPairingErrorSummary(reconciledContinuation.pairing)}`,
          code: 'INVALID_TOOL_PAIRING',
          pairing: reconciledContinuation.pairing,
          preservedCompletedActionIds: completedActionIds ?? [],
        });
        return;
      }

      const inputSteps: Array<InteractionStepPayload> = [
        ...history.map((h) => ({
          type: h.role === 'user' ? 'user_input' : 'model_output',
          content: [{ type: 'text', text: h.text }],
        })),
        {
          type: 'user_input',
          content: [{ type: 'text', text: prompt }],
        },
        ...reconciledContinuation.steps,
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

      // Batch 4.5E runtime ambiguity clarification: resolve genuinely unresolvable follow-ups
      // (zero extra Gemini call, zero tool exposure, never intercepts actions/continuations/educational/pending clarifications).
      const hasExistingPendingClarification = Boolean(memTyped?.pendingClarification);
      if (
        !isActionRequest &&
        !isContinuationTurn &&
        !isStrategyResearchTurn &&
        !isAttachmentOnlyResearch &&
        !hasExistingPendingClarification &&
        followUpResolution.kind !== 'general_educational'
      ) {
        const ambiguity = detectAmbiguousReferenceNeedingClarification({
          prompt,
          history,
          hasPendingClarification: hasExistingPendingClarification,
        });
        if (ambiguity.needsClarification && ambiguity.question) {
          sendEvent({
            type: 'meta',
            requestId,
            conversationId,
            requestedModel,
            routedModelId: chosen.id,
            routedModelLabel: chosen.label,
            routedModelShort: chosen.shortLabel,
            routeReason: 'ambiguous_followup_clarification',
            intent: 'clarify',
            semantic: {
              ...semantic,
              shouldClarify: true,
              requiresChartMutation: false,
              requiresToolCall: false,
            },
            interpreterSource,
            usedStructuredInterpreter,
            readOnlyToolsOnly: true,
            clarificationOnlyTools: true,
            evidenceAuditPending: false,
            toolMode: 'none',
            isContinuationTurn: false,
            skillPlan: skillPlanSummary,
            capabilityReadiness: capabilityReadinessMeta,
            evidenceSupportLevel: specialistSynthesis.evidenceSupportLevel,
            effectiveToolSet: [],
            suppressedTools: effectiveToolRes.suppressedToolNames,
            methodologyNote: specialistSynthesis.methodologyNote,
            timings: stageTimings,
          });
          sendEvent({ type: 'delta', text: ambiguity.question });
          sendEvent({
            type: 'done',
            requestId,
            conversationId,
            modelUsed: chosen.id,
            claimVerification: summarizeClaimVerification(null, {
              audited: false,
              snapshotId: validatedSnapshot?.snapshotId ?? null,
              skipReason: 'ambiguous_followup_clarification',
            }),
            timings: stageTimings,
          });
          res.end();
          return;
        }
      }

      const useTools = true;
      const activeToolsList = filterToolsByEffectiveResolution(MEVO_CHART_TOOLS, effectiveToolRes);
      let toolMode: 'native_tools' | 'readonly_tools' | 'clarification_tools' | 'structured_fallback' =
        effectiveToolRes.toolMode;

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
              ...(activeToolsList ? { tools: activeToolsList } : {}),
              ...(generationConfig ? { generation_config: generationConfig } : {}),
              stream: true,
              store: false,
            },
            { signal: controller.signal }
          );
        } catch (toolErr) {
          if (useTools && !controller.signal.aborted && isToolsUnsupportedError(toolErr)) {
            toolMode = 'structured_fallback';
            const permittedFallbackOps = effectiveToolRes.permittedExecutionToolNames.filter(
              (t) =>
                t !== 'inspect_chart_state' &&
                t !== 'query_knowledge_centre' &&
                t !== 'ask_clarification'
            );
            const fallbackDisallowsActions =
              isReadOnlyQuestion ||
              isClarificationTurn ||
              isStrategyResearchTurn ||
              skillPlan.planStatus !== 'complete' ||
              permittedFallbackOps.length === 0;
            const fallbackInstruction = fallbackDisallowsActions
              ? `${systemInstruction}\n\nFallback Output Mode: Tools are unavailable on this model. Do NOT emit any \`\`\`mevo-action JSON blocks or chart mutations on this turn.`
              : `${systemInstruction}\n\nFallback Output Mode: Emit ONLY permitted chart operations (${permittedFallbackOps.join(', ')}) inside a \`\`\`mevo-action JSON array block. Do NOT emit any unpermitted, destructive-unrequested, or unknown action types.`;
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

      const buildCurrentActionAuthorizationContext = (): ActionAuthorizationContext =>
        createActionAuthorizationContext({
          plan: skillPlan,
          effectiveToolRes,
          effectiveToolMode: toolMode,
          isReadOnlyQuestion,
          isClarificationTurn,
          isStrategyResearchTurn,
          conversationId,
          originatingRequestId: requestId,
          originatingMessageId: assistantMessageId,
          originatingChartSymbol: activeSymbol,
          originatingChartTimeframe: activeTimeframe,
        });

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
        const actionAuthorizationMeta = buildCurrentActionAuthorizationContext();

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
          interpreterSource,
          usedStructuredInterpreter,
          ...(interpreterFallbackReason ? { interpreterFallbackReason } : {}),
          interpreterConsistencyAdjusted,
          ...(interpreterConsistencyNotes.length > 0
            ? { interpreterConsistencyNotes }
            : {}),
          readOnlyToolsOnly: isReadOnlyQuestion,
          clarificationOnlyTools: isClarificationTurn,
          evidenceAuditPending: shouldAuditReadOnlyResponse,
          deduplicatedResultsCount: reconciledContinuation.deduplicatedCount,
          toolMode,
          isContinuationTurn,
          ...(knowledgeContextMeta ? { knowledgeContext: knowledgeContextMeta } : {}),
          skillPlan: skillPlanSummary,
          capabilityReadiness: capabilityReadinessMeta,
          actionAuthorization: actionAuthorizationMeta,
          evidenceSupportLevel: specialistSynthesis.evidenceSupportLevel,
          effectiveToolSet: effectiveToolRes.exposedToolNames,
          suppressedTools: effectiveToolRes.suppressedToolNames,
          ...(auditorChallengesMeta.length > 0 ? { auditorChallenges: auditorChallengesMeta } : {}),
          methodologyNote: specialistSynthesis.methodologyNote,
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
        let rejectedToolCallsCount = 0;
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

        let streamTextBuffer = '';
        let totalStreamedText = '';
        const flushModelOutputStep = () => {
          if (streamTextBuffer.trim()) {
            recordedSteps.push({
              type: 'model_output',
              content: [{ type: 'text', text: streamTextBuffer }],
            });
            streamTextBuffer = '';
          }
        };

        const emitFunctionCall = (call: PendingFunctionCall) => {
          if (flushedCallIds.has(call.id)) return;
          flushedCallIds.add(call.id);

          // Preserve exact chronological order: flush any prior model text BEFORE recording the function_call step
          flushModelOutputStep();

          const parsedArgs = parseFunctionCallArgs(call);

          // ALWAYS record the model-produced function_call BEFORE validation or policy rejection
          // so that call ID, tool name, raw arguments, and thought_signature remain pairable and auditable.
          recordedSteps.push({
            type: 'function_call',
            id: call.id,
            name: call.name,
            arguments: parsedArgs.ok ? parsedArgs.args : parsedArgs.rawArguments,
            ...(call.thoughtSignature ? { thought_signature: call.thoughtSignature } : {}),
          });

          if (!parsedArgs.ok) {
            rejectedToolCallsCount++;
            sendEvent({
              type: 'action_error',
              id: call.id,
              toolName: call.name,
              error: parsedArgs.error,
              rawArguments: parsedArgs.rawArguments,
              recorded: true,
              errorKind: 'malformed_arguments',
            });
            return;
          }

          const auth = authorizeChartActionExecution(
            { type: call.name },
            buildCurrentActionAuthorizationContext()
          );
          if (!auth.allowed) {
            rejectedToolCallsCount++;
            sendEvent({
              type: 'action_error',
              id: call.id,
              toolName: call.name,
              error: auth.reason,
              recorded: true,
              errorKind: auth.errorKind,
              ...(auth.errorKind === 'readonly_blocked' ? { readOnlyBlocked: true } : {}),
              ...(auth.errorKind === 'clarification_blocked' ? { clarificationBlocked: true } : {}),
              ...(auth.errorKind === 'skill_permission_denied' ? { skillPermissionDenied: true } : {}),
            });
            return;
          }

          const mapped = mapToolCallToActionPayload(call.name, parsedArgs.args);
          if (mapped.kind === 'error') {
            rejectedToolCallsCount++;
            sendEvent({
              type: 'action_error',
              id: call.id,
              toolName: call.name,
              error: mapped.error,
              recorded: true,
              errorKind: 'unsupported_tool',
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

          if (mapped.kind === 'knowledge') {
            sendEvent({
              type: 'knowledge_request',
              id: call.id,
              toolName: call.name,
              payload: mapped.payload,
              modelUsed: activeModel.id,
            });
            return;
          }

          if (mapped.kind === 'research') {
            sendEvent({
              type: 'research_request',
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
            const clarAuthCtx = buildCurrentActionAuthorizationContext();
            const issued = issueClarificationIntentGrant({
              secret: deps.clarificationSigningSecret,
              replayStore: deps.clarificationReplayStore,
              replayMode: deps.clarificationReplayMode,
              nodeEnv: deps.nodeEnv,
              serverProcessId: deps.clarificationServerProcessId,
              authContext: clarAuthCtx,
              pendingClarificationId: call.id,
              operation: mapped.payload.operation,
              candidates: mapped.payload.candidates,
              pendingParameters: mapped.payload.pendingParameters,
              conversationId,
              originatingRequestId: requestId,
              originatingMessageId: assistantMessageId,
              chartSymbol: activeSymbol,
              chartTimeframe: activeTimeframe,
            });
            sendEvent({
              type: 'clarification_request',
              id: call.id,
              toolName: call.name,
              payload: mapped.payload,
              modelUsed: activeModel.id,
              ...(issued.ok
                ? {
                    clarificationGrantToken: issued.token,
                    grantId: issued.grantId,
                    grantStatus: 'signed',
                    expiresAtMs: issued.expiresAtMs,
                  }
                : {
                    grantStatus:
                      issued.reason === 'unconfigured_secret' ||
                      issued.reason === 'weak_signing_secret' ||
                      issued.reason === 'replay_store_unconfigured'
                        ? 'unconfigured_secret'
                        : 'not_applicable',
                  }),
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
          streamTextBuffer = '';

          try {
            for await (const event of currentStream) {
              if (controller.signal.aborted) break;

              if (firstTokenTimer) {
                clearTimeout(firstTokenTimer);
                firstTokenTimer = null;
                setStage(event.step?.type === 'function_call' ? 'tool_call' : 'streaming');
              }

              if (event.event_type === 'step.start' && event.step?.type === 'thought') {
                flushModelOutputStep();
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
                const rawStepId = typeof event.step.id === 'string' ? event.step.id.trim() : '';
                const callId = rawStepId || `tc_${Date.now()}_${stepIdx}`;
                const stepArgs = event.step.arguments;
                const isPlainObjectArgs =
                  Boolean(stepArgs) && typeof stepArgs === 'object' && !Array.isArray(stepArgs);
                const initialArgs = isPlainObjectArgs
                  ? (stepArgs as Record<string, unknown>)
                  : undefined;
                const rawArgStr =
                  typeof stepArgs === 'string' && stepArgs.length > 0 ? [stepArgs] : [];
                const hasRawNonObjectInitialArgs =
                  stepArgs !== undefined && typeof stepArgs !== 'string' && !isPlainObjectArgs;
                pendingCalls.set(stepIdx, {
                  id: callId,
                  name: event.step.name || '',
                  initialArgs,
                  ...(hasRawNonObjectInitialArgs
                    ? { rawInitialArguments: stepArgs, hasRawNonObjectInitialArgs: true }
                    : {}),
                  argChunks: rawArgStr,
                  thoughtSignature: event.step.thought_signature,
                });
                continue;
              }

              if (event.event_type === 'step.delta') {
                if (event.delta?.type === 'text' && event.delta.text) {
                  emittedChunksCount++;
                  streamTextBuffer += event.delta.text;
                  totalStreamedText += event.delta.text;
                  if (!shouldAuditReadOnlyResponse) {
                    sendEvent({ type: 'delta', text: event.delta.text });
                  }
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

            flushModelOutputStep();

            // Authorize all structured-fallback ```mevo-action blocks against the same active skill boundary
            if (totalStreamedText.toLowerCase().includes('```mevo-action')) {
              const fallbackAuthCtx = buildCurrentActionAuthorizationContext();
              const extractedFallback = extractRawFallbackActionEntries(totalStreamedText);
              let authorizedFallbackCount = 0;
              const deniedFallbackActions: Array<{
                blockIndex: number;
                entryIndex: number;
                toolName: string;
                errorKind: string;
                reason: string;
              }> = [];

              for (const parseErr of extractedFallback.parseErrors) {
                rejectedToolCallsCount++;
                const fbId = `fb_parse_${parseErr.blockIndex}`;
                sendEvent({
                  type: 'action_error',
                  id: fbId,
                  toolName: 'mevo-action',
                  error: parseErr.error,
                  recorded: true,
                  errorKind: 'malformed_arguments',
                  fallbackActionBlocked: true,
                });
                deniedFallbackActions.push({
                  blockIndex: parseErr.blockIndex,
                  entryIndex: -1,
                  toolName: 'mevo-action',
                  errorKind: 'malformed_arguments',
                  reason: parseErr.error,
                });
              }

              for (const entry of extractedFallback.entries) {
                const decision = authorizeChartActionExecution(entry.raw, fallbackAuthCtx);
                if (!decision.allowed) {
                  rejectedToolCallsCount++;
                  const rawType =
                    entry.raw &&
                    typeof entry.raw === 'object' &&
                    !Array.isArray(entry.raw) &&
                    typeof (entry.raw as Record<string, unknown>).type === 'string'
                      ? String((entry.raw as Record<string, unknown>).type).trim()
                      : 'unknown_tool';
                  const toolName = decision.canonicalTool || rawType || 'unknown_tool';
                  const fbId = `fb_${entry.blockIndex}_${entry.entryIndex}`;
                  sendEvent({
                    type: 'action_error',
                    id: fbId,
                    toolName,
                    error: decision.reason,
                    recorded: true,
                    errorKind: decision.errorKind,
                    fallbackActionBlocked: true,
                    ...(decision.errorKind === 'readonly_blocked' ? { readOnlyBlocked: true } : {}),
                    ...(decision.errorKind === 'clarification_blocked'
                      ? { clarificationBlocked: true }
                      : {}),
                    ...(decision.errorKind === 'skill_permission_denied'
                      ? { skillPermissionDenied: true }
                      : {}),
                  });
                  deniedFallbackActions.push({
                    blockIndex: entry.blockIndex,
                    entryIndex: entry.entryIndex,
                    toolName,
                    errorKind: decision.errorKind,
                    reason: decision.reason,
                  });
                } else {
                  authorizedFallbackCount++;
                }
              }

              if (extractedFallback.entries.length > 0 || extractedFallback.parseErrors.length > 0) {
                sendEvent({
                  type: 'fallback_authorization',
                  planId: fallbackAuthCtx.planId,
                  toolMode: fallbackAuthCtx.toolMode,
                  authorizedCount: authorizedFallbackCount,
                  deniedCount: deniedFallbackActions.length,
                  deniedActions: deniedFallbackActions,
                });
              }
            }

            let claimVerification: ClaimVerificationSummary;
            if (shouldAuditReadOnlyResponse && validatedSnapshot) {
              const hasToolCallsThisRound =
                emittedToolCallsCount > 0 || rejectedToolCallsCount > 0;
              const lowerBuffered = totalStreamedText.toLowerCase();
              const isCodeOrActionBlockOutput =
                lowerBuffered.includes('```mevoscript') ||
                lowerBuffered.includes('```mevo-script') ||
                lowerBuffered.includes('```mevo-action');

              if (hasToolCallsThisRound) {
                // Do not flush buffered factual prose before tool execution & continuation.
                claimVerification = summarizeClaimVerification(null, {
                  audited: false,
                  snapshotId: validatedSnapshot.snapshotId,
                  skipReason: 'tool_call_round_pending_continuation',
                });
              } else if (isCodeOrActionBlockOutput) {
                if (!controller.signal.aborted && totalStreamedText.length > 0) {
                  sendEvent({ type: 'delta', text: totalStreamedText });
                }
                claimVerification = summarizeClaimVerification(null, {
                  audited: false,
                  snapshotId: validatedSnapshot.snapshotId,
                  skipReason: 'code_or_action_output',
                });
              } else if (!controller.signal.aborted && totalStreamedText.length > 0) {
                const claimReport = verifyClaimsAgainstSnapshot(
                  totalStreamedText,
                  validatedSnapshot
                );
                coordinatedEvidence = reconcileClaimReportWithCoordination(
                  coordinatedEvidence,
                  claimReport
                );
                const sanitized = sanitizeResponseWithClaimAudit(totalStreamedText, claimReport);
                const hygieneCleaned = sanitizeUserFacingMetadata(sanitized.text);
                const finalText =
                  hygieneCleaned.text.trim().length > 0
                    ? hygieneCleaned.text
                    : 'I cannot include internal diagnostic details in this reply. Please ask about a specific chart reading or concept.';
                sendEvent({ type: 'delta', text: finalText });
                claimVerification = summarizeClaimVerification(claimReport, {
                  audited: true,
                  snapshotId: validatedSnapshot.snapshotId,
                  suppressedSentenceCount: sanitized.suppressedCount,
                });
              } else {
                claimVerification = summarizeClaimVerification(null, {
                  audited: false,
                  snapshotId: validatedSnapshot.snapshotId,
                  skipReason: 'empty_response',
                });
              }
            } else {
              claimVerification = summarizeClaimVerification(null, {
                audited: false,
                snapshotId: validatedSnapshot?.snapshotId ?? null,
                skipReason: auditSkipReason ?? 'unavailable',
              });
            }

            circuitBreaker.recordSuccess(activeModel.id);

            return {
              recordedSteps,
              emittedToolCallsCount,
              rejectedToolCallsCount,
              emittedChunksCount,
              activeModel,
              claimVerification,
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
                if (shouldAuditReadOnlyResponse) {
                  streamTextBuffer = '';
                  totalStreamedText = '';
                  emittedChunksCount = 0;
                }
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
            rejectedToolCalls: consumeResult.rejectedToolCallsCount,
          });
        }
        sendEvent({
          type: 'done',
          modelUsed: consumeResult.activeModel.id,
          toolCallsEmitted: consumeResult.emittedToolCallsCount,
          rejectedToolCalls: consumeResult.rejectedToolCallsCount,
          claimVerification: consumeResult.claimVerification,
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
      const quotaSuffix =
        classified.category === 'quota_exhausted'
          ? ' Free-tier quota exhausted; no paid fallback was used and your conversation state is preserved so you can resume later.'
          : '';
      const rawOutMsg = formatted.message || classified.summary;
      const outMsg =
        quotaSuffix && !/conversation state is preserved|paid fallback/i.test(rawOutMsg)
          ? `${rawOutMsg}${quotaSuffix}`
          : rawOutMsg;
      if (!res.headersSent) {
        res.status(outStatus).json({
          error: outMsg,
          category: classified.category,
          ...(classified.category === 'quota_exhausted'
            ? {
                quotaExhausted: true,
                preservedConversationId: conversationId,
                preservedCompletedActionIds: completedActionIds ?? [],
              }
            : {}),
        });
      } else if (!res.writableEnded) {
        res.write(
          `data: ${JSON.stringify({
            type: 'error',
            status: outStatus,
            category: classified.category,
            stage,
            message: outMsg,
            ...(classified.category === 'quota_exhausted'
              ? {
                  quotaExhausted: true,
                  preservedConversationId: conversationId,
                  preservedCompletedActionIds: completedActionIds ?? [],
                }
              : {}),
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
