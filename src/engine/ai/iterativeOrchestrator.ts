/**
 * MEVO CHARTS AI — Canonical Client/Server Iterative Execution Orchestrator
 *
 * Shared execution engine used by `MevoAiDrawer.tsx` and automated end-to-end
 * client/server integration tests. Enforces:
 *   1. Single canonical step + `function_result` delivery (zero duplicate results).
 *   2. Exact continuation logic: any executed tool returns verified chart state to Gemini
 *      unless halted by confirmation/clarification/error/abort/maxIterations.
 *   3. Rich verified state payloads (indicator UID/settings/visibility, drawing ID/tool/anchors, chart settings).
 *   4. Duplicate execution prevention with safe failed-action model recovery.
 *   5. Honest reporting when `maxIterations` is reached or partial failures occur.
 */

import type {
  ActionLedgerEntry,
  AiActionAuthorizationContext,
  AiActionResultRecord,
  AiAuditorChallengeSummary,
  AiCapabilityReadinessSnapshot,
  AiEvaluationRecord,
  AiKnowledgeContextSummary,
  AiMessage,
  AiSkillPlanSummary,
  Bar,
  ChartConfig,
  CompoundSubtaskRecord,
  CompoundSubtaskStatus,
  ConversationMemoryRecord,
  PendingClarification,
  SemanticInterpretation,
  ToolResultStepPayload,
} from '../../types/mevo';
import {
  authorizeChartActionExecution,
  CLARIFICATION_TTL_MS,
  extractRawFallbackActionEntries,
  type ActionAuthorizationContext,
} from './skills/permissions';
import {
  buildRuntimeCapabilityReadinessSnapshot,
  type RuntimeSkillToolObservation,
} from './skills/readiness';
import { IND_CATALOG } from '../indicators';
import type { ReplayInspectionSnapshot } from '../replay/types';
import { buildKnowledgeRagPacket } from '../knowledge/index';
import type {
  ActionExecutionItem,
  ActionExecutionOrigin,
  ExecutedActionBatchResult,
  OverlayStateSnapshot,
} from './actionExecutor';
import { extractMevoActionsFromText, summarizeActionLabel } from './chatActions';
import type { ChartEvidenceSnapshot } from './chartEvidenceSnapshot';
import type { ClaimVerificationSummary } from './claimEvidenceVerifier';
import {
  createEvidenceTurnIdentity,
  evaluateEvidenceFreshnessGate,
  type StaleResponseRecord,
} from './staleEvidenceGuard';
import {
  buildInspectChartStateResult,
  buildTaskScopedParameterContext,
  COMPOUND_TASK_TTL_MS,
  computeTaskFingerprint,
  createActionLedgerEntry,
  extractActionFingerprint as actionFingerprint,
  extractModifiedParamsFromPrompt,
  recordExecutionInMemory,
  resolveActiveParameterContext,
  sanitizeCompoundSubtasks,
  sanitizeRequestedParameters,
} from './conversationMemory';

import {
  formatPairingErrorSummary,
  validateCallResultPairing,
  type CallResultPairingReport,
} from './callResultPairing';
import type { AlertEngineManager } from '../alerts/manager';
import type { MarketDataAdapter } from '../marketData';
import type { WatchlistRecord } from '../scanner/types';
import { executeResearchToolCall } from './researchToolExecutor';

/**
 * Detects premature completion claims stating that a chart operation has already
 * succeeded or been applied (e.g., "Done! I added RSI(14) to your chart.").
 * Leaves progressive phrasing ("Adding RSI(14) now.") and analytical/advisory
 * commentary ("Momentum is cooling.") untouched.
 */
export function hasPrematureSuccessClaim(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  return /\b(done[!.]?|completed\s+successfully|successfully\s+(?:added|removed|deleted|updated|modified|changed|applied|drew|drawn|created|set|turned|switched)|i(?:'ve|\s+have)\s+(?:added|removed|deleted|updated|modified|changed|applied|drawn|created|turned\s+(?:on|off)|switched)|(?:added|removed|deleted|updated|modified|changed|applied|drawn|created)\s+(?:the\s+|your\s+|a\s+|an\s+)?(?:indicator|rsi|ema|sma|wma|hma|kama|macd|bb|bollinger|vwap|avwap|atr|stoch|supertrend|ichimoku|trendline|line|drawing|overlay|chart|timeframe|symbol|period|volume\s+profile|sessions?|footprint)|has\s+been\s+(?:added|removed|deleted|updated|modified|changed|applied|drawn|created)|is\s+now\s+(?:active|added|on|off|removed|deleted|updated|modified|visible|hidden|applied))\b/i.test(
    t
  );
}

export interface ContinuationDecisionInput {
  iteration: number;
  maxIterations: number;
  roundHadError: boolean;
  aborted: boolean;
  hasPendingClarification: boolean;
  hasAlertProposal?: boolean;
  roundToolResults: ToolResultStepPayload[];
}

export function shouldContinueToolLoop(params: ContinuationDecisionInput): {
  continueLoop: boolean;
  hitMaxIterations: boolean;
} {
  if (
    params.aborted ||
    params.roundHadError ||
    params.hasPendingClarification ||
    params.hasAlertProposal
  ) {
    return { continueLoop: false, hitMaxIterations: false };
  }
  if (params.roundToolResults.length === 0) {
    return { continueLoop: false, hitMaxIterations: false };
  }
  if (params.roundToolResults.some((r) => r.status === 'awaiting_approval')) {
    return { continueLoop: false, hitMaxIterations: false };
  }
  if (params.iteration + 1 < params.maxIterations) {
    return { continueLoop: true, hitMaxIterations: false };
  }
  return { continueLoop: false, hitMaxIterations: true };
}

export function formatToolResultForStep(tr: ToolResultStepPayload): Record<string, unknown> {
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
 * Prepares `priorInteractionSteps` and `toolResults` for the next HTTP `/api/ai/chat` turn
 * without EVER placing the same `call_id` into both arrays simultaneously.
 * Commits any previously submitted `pendingToolResults` into `committedHistorySteps` only when
 * advancing to a subsequent turn, and keeps ONLY the newly executed `nextToolResults` in `toolResults`.
 */
export function buildNextContinuationPayload(params: {
  committedHistorySteps: Array<Record<string, unknown>>;
  previousTurnToolResults?: ToolResultStepPayload[];
  latestServerSteps: Array<Record<string, unknown>>;
  nextToolResults: ToolResultStepPayload[];
}): {
  nextCommittedHistorySteps: Array<Record<string, unknown>>;
  priorInteractionStepsToSend: Array<Record<string, unknown>>;
  toolResultsToSend: ToolResultStepPayload[];
  pairing: CallResultPairingReport;
} {
  const dedupedToolResults: ToolResultStepPayload[] = [];
  const nextResultCallIds = new Set<string>();
  for (const tr of params.nextToolResults) {
    if (!tr.callId || nextResultCallIds.has(tr.callId)) continue;
    nextResultCallIds.add(tr.callId);
    dedupedToolResults.push(tr);
  }

  const nextCommittedHistorySteps: Array<Record<string, unknown>> = [];
  const seenCommittedResults = new Set<string>();

  const pushStepClean = (step: Record<string, unknown>) => {
    if (step.type === 'function_result') {
      const cid = typeof step.call_id === 'string' ? step.call_id : '';
      if (!cid || seenCommittedResults.has(cid) || nextResultCallIds.has(cid)) return;
      seenCommittedResults.add(cid);
    }
    nextCommittedHistorySteps.push(step);
  };

  for (const s of params.committedHistorySteps) pushStepClean(s);
  for (const prevTr of params.previousTurnToolResults ?? []) {
    if (!nextResultCallIds.has(prevTr.callId)) {
      pushStepClean(formatToolResultForStep(prevTr));
    }
  }
  for (const s of params.latestServerSteps) pushStepClean(s);

  const pairing = validateCallResultPairing([
    ...nextCommittedHistorySteps,
    ...dedupedToolResults.map(formatToolResultForStep),
  ]);

  return {
    nextCommittedHistorySteps,
    priorInteractionStepsToSend: nextCommittedHistorySteps,
    toolResultsToSend: dedupedToolResults,
    pairing,
  };
}

export function buildVerifiedToolResultPayload(params: {
  callId: string;
  toolName: string;
  result: AiActionResultRecord;
  chartAfter: ChartConfig;
  overlaysAfter: OverlayStateSnapshot;
}): ToolResultStepPayload {
  const { result, chartAfter, overlaysAfter } = params;
  const activeIndicators = chartAfter.indicators.map((i) => ({
    uid: i.uid,
    id: i.id,
    name: i.scriptName || IND_CATALOG.find((m) => m.id === i.id)?.name || i.id.toUpperCase(),
    period: i.period,
    color: i.color,
    width: i.width,
    visible: i.visible,
    kind: i.kind || 'builtin',
  }));
  const activeDrawings = chartAfter.drawings.map((d) => ({
    id: d.id,
    tool: d.tool,
    name: d.name || d.text || undefined,
    p1: d.p1,
    p2: d.p2,
    t1: d.t1,
    t2: d.t2,
    color: d.color,
  }));

  return {
    callId: params.callId,
    name: params.toolName,
    status:
      result.status === 'applied'
        ? 'applied'
        : result.status === 'partially_applied'
          ? 'partially_applied'
          : result.status === 'awaiting_approval'
            ? 'awaiting_approval'
            : result.status === 'awaiting_clarification'
              ? 'awaiting_clarification'
              : 'failed',
    ok: result.status === 'applied',
    summary: result.message,
    result: {
      verified: result.status === 'applied',
      ...(result.verifiedState ? { verifiedState: result.verifiedState } : {}),
      chartState: {
        symbol: chartAfter.symbol,
        timeframe: chartAfter.tf,
        chartType: chartAfter.type,
        logScale: Boolean(chartAfter.logScale),
        autoScale: chartAfter.autoScale !== false,
        showFootprint: Boolean(chartAfter.showFootprint),
        overlays: {
          vp: Boolean(overlaysAfter.showVP),
          sessions: Boolean(overlaysAfter.showSessions),
          drawings: overlaysAfter.showDrawings !== false,
          events: Boolean(overlaysAfter.showEvents),
        },
        activeIndicators,
        activeDrawings,
      },
    },
  };
}

export function formatMaxIterationReport(params: {
  maxIterations: number;
  appliedResults: AiActionResultRecord[];
  remainingResults: AiActionResultRecord[];
}): string {
  const completedText =
    params.appliedResults.length > 0
      ? params.appliedResults.map((r) => `- ${r.message}`).join('\n')
      : '- No chart mutations were finalized.';
  const remainingText =
    params.remainingResults.length > 0
      ? params.remainingResults.map((r) => `- [${r.status}] ${r.label}: ${r.message}`).join('\n')
      : '- Additional follow-up reasoning steps remain incomplete.';

  return [
    `Reached the maximum tool iteration limit (${params.maxIterations}).`,
    `Completed & verified:\n${completedText}`,
    `Remaining / unresolved:\n${remainingText}`,
  ].join('\n\n');
}

export interface RunIterativeAiTurnParams {
  prompt: string;
  requestedModel: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  conversationId: string;
  requestId: string;
  aMsgId: string;
  initialMemory: ConversationMemoryRecord;
  autoApply: boolean;
  usedVoiceInput?: boolean;
  attachmentText?: string;
  maxIterations?: number;
  signal: AbortSignal;
  fetchFn?: typeof fetch;
  buildQuantPayload: (memory: ConversationMemoryRecord) => {
    report: unknown;
    telemetry: string;
    chartEvidenceSnapshot?: ChartEvidenceSnapshot;
  };
  getChart: () => ChartConfig;
  getBars: () => Bar[];
  getOverlays: () => OverlayStateSnapshot;
  getCurrentEvidenceSnapshot?: () => ChartEvidenceSnapshot | null;
  getPreviousEvidenceSnapshot?: () => ChartEvidenceSnapshot | null;
  getActiveConversationId?: () => string | null;
  isRequestSuperseded?: () => boolean;
  hasAlreadyPublished?: () => boolean;
  markRequestPublished?: () => void;
  adapter?: MarketDataAdapter;
  getAlertManager?: () => AlertEngineManager | null;
  getWatchlists?: () => WatchlistRecord[];
  getFavorites?: () => string[];
  getReplaySnapshot?: () => ReplayInspectionSnapshot | null;
  runActionBatch: (
    items: ActionExecutionItem[],
    opts?: {
      approvedIds?: ReadonlySet<string>;
      autoApplyMode?: boolean;
      silent?: boolean;
      authorizationContext?: ActionAuthorizationContext | null;
      enforceAuthorization?: boolean;
      origin?: ActionExecutionOrigin;
    }
  ) => ExecutedActionBatchResult | null;
  onMeta?: (meta: {
    routedModelId?: string;
    intent: string;
    toolMode: string;
    semantic?: SemanticInterpretation;
    interpreterSource?: 'gemini_structured' | 'deterministic_fallback';
    usedStructuredInterpreter?: boolean;
    interpreterFallbackReason?: string;
    interpreterConsistencyAdjusted?: boolean;
    clarificationOnlyTools?: boolean;
    knowledgeContext?: AiKnowledgeContextSummary;
    skillPlan?: AiSkillPlanSummary;
    capabilityReadiness?: AiCapabilityReadinessSnapshot | null;
    actionAuthorization?: AiActionAuthorizationContext | null;
    auditorChallenges?: AiAuditorChallengeSummary[];
    methodologyNote?: string;
  }) => void;
  onModelFailover?: (info: NonNullable<AiMessage['failoverInfo']>, note: string) => void;
  onDeltaText?: (chunkText: string, isNewRoundBoundary: boolean) => void;
  onReplaceText?: (fullText: string) => void;
  onProgressUpdate?: (patch: {
    toolUsed?: string | null;
    chartUpdated?: boolean;
    actionResults?: AiActionResultRecord[];
    actionLedger?: ActionLedgerEntry[];
    pendingClarification?: PendingClarification | null;
    capabilityReadiness?: AiCapabilityReadinessSnapshot | null;
    processNote?: string;
    clarificationFallbackText?: string;
  }) => void;
  onAlertProposal?: (payload: Record<string, unknown>) => void;
  onStreamError?: (err: {
    message: string;
    anyApplied: boolean;
    appliedCount: number;
    actionResults: AiActionResultRecord[];
    actionLedger: ActionLedgerEntry[];
  }) => void;
}

export interface RunIterativeAiTurnResult {
  aborted: boolean;
  hadHttpOrStreamError: boolean;
  hitMaxIterations: boolean;
  iterationsExecuted: number;
  accumulatedText: string;
  intermediateModelTexts: string[];
  suppressedUnverifiedTexts: string[];
  activeModelUsed: string;
  streamIntent: string;
  semantic?: SemanticInterpretation;
  interpreterSource?: 'gemini_structured' | 'deterministic_fallback';
  usedStructuredInterpreter?: boolean;
  interpreterFallbackReason?: string;
  interpreterConsistencyAdjusted?: boolean;
  toolMode: string;
  failoverInfo: AiMessage['failoverInfo'];
  knowledgeContext?: AiKnowledgeContextSummary;
  skillPlan?: AiSkillPlanSummary;
  capabilityReadiness?: AiCapabilityReadinessSnapshot | null;
  actionAuthorization?: AiActionAuthorizationContext | null;
  auditorChallenges?: AiAuditorChallengeSummary[];
  methodologyNote?: string;
  claimVerification?: ClaimVerificationSummary | null;
  staleResponse?: StaleResponseRecord | null;
  serverAlertProposal: Record<string, unknown> | null;
  combinedResults: AiActionResultRecord[];
  liveLedger: ActionLedgerEntry[];
  pendingClarification: PendingClarification | null;
  workingMemory: ConversationMemoryRecord;
  evaluationRecord: AiEvaluationRecord;
}

const FOLLOWUP_CORRECTION_RE =
  /\b(?:actually|instead|keep\s+everything\s+else|leave\s+everything\s+else|same\s+settings\s+otherwise|slower|faster|quicker|use\s+\d+\s+instead|make\s+(?:it|that(?:\s+one)?)\s+\d+|change\s+it\s+back|revert\s+it)\b/i;

const CONTINUATION_RESUME_RE =
  /^(?:(?:yes|yeah|sure|ok|okay|alright)\s*[,!]?\s*)?(?:proceed|continue|resume|go\s+ahead|carry\s+on|next(?:\s+step)?|pick\s+up\s+where\s+we\s+left\s+off|continue\s+from\s+there)[.!?]*$/i;

function isFollowUpCorrectionPrompt(semantic: SemanticInterpretation | undefined, prompt: string): boolean {
  if (
    semantic?.primaryIntent === 'follow_up_correction' ||
    semantic?.conversationalIntent === 'correction'
  ) {
    return true;
  }
  return FOLLOWUP_CORRECTION_RE.test(prompt.trim());
}

function isContinuationResumePrompt(semantic: SemanticInterpretation | undefined, prompt: string): boolean {
  if (semantic?.conversationalIntent === 'approval') return true;
  return CONTINUATION_RESUME_RE.test(prompt.trim());
}

function inferSubtaskKind(action: string, readOnly: boolean, rawKind?: string): string {
  if (rawKind && rawKind.trim()) return rawKind.trim().slice(0, 32);
  const lower = action.toLowerCase();
  if (readOnly) {
    if (/\b(explain|define|describe|what\s+is|why\s+is|tell\s+me)\b/.test(lower)) return 'explain';
    if (/\b(recommend|suggest|advise)\b/.test(lower)) return 'recommend';
    if (/\b(compare|versus|\bvs\b|difference)\b/.test(lower)) return 'compare';
    if (/\b(inspect|check|list|show\s+what)\b/.test(lower)) return 'inspect';
    return 'analyze';
  }
  if (/\b(draw|mark|plot|trendline|hline|vline|ray|fib|zone|level|line|rectangle)\b/.test(lower)) {
    return 'draw';
  }
  return 'chart_mutation';
}

function buildCompoundSubtasksFromSemantic(
  deps: NonNullable<SemanticInterpretation['subtaskDependencies']>
): CompoundSubtaskRecord[] {
  return sanitizeCompoundSubtasks(
    deps.map((d, idx) => {
      const order = typeof d.order === 'number' && Number.isFinite(d.order) && d.order >= 1 ? Math.round(d.order) : idx + 1;
      const readOnly = Boolean(d.readOnly);
      const kind = inferSubtaskKind(d.action, readOnly, d.kind);
      return {
        id: d.id || `st_${order}`,
        order,
        action: d.action,
        kind,
        readOnly,
        requiresMutation: typeof d.requiresMutation === 'boolean' ? d.requiresMutation : !readOnly,
        approvalRequired: typeof d.approvalRequired === 'boolean' ? d.approvalRequired : false,
        dependsOn: Array.isArray(d.dependsOn) ? d.dependsOn : [],
        status: 'pending' as CompoundSubtaskStatus,
      };
    })
  );
}

const DRAWING_TOOL_NAMES = new Set([
  'add_drawing',
  'remove_drawing',
  'modify_drawing',
  'clear_drawings',
  'draw_trendline',
  'draw_horizontal_line',
  'draw_level',
  'draw_fibonacci',
]);

function isDrawingToolCall(toolName: string, rawPayload?: Record<string, unknown>): boolean {
  const lower = toolName.toLowerCase();
  if (DRAWING_TOOL_NAMES.has(lower) || lower.includes('drawing')) return true;
  if (rawPayload && typeof rawPayload.type === 'string') {
    const t = rawPayload.type.toLowerCase();
    if (DRAWING_TOOL_NAMES.has(t) || t.includes('drawing')) return true;
  }
  return false;
}

const INCOMPLETE_SUBTASK_STATUSES = new Set<CompoundSubtaskStatus>([
  'pending',
  'in_progress',
  'awaiting_approval',
  'awaiting_clarification',
  'failed',
]);

function matchToolCallToSubtask(
  toolName: string,
  category: 'read_only' | 'mutation',
  subtasks: CompoundSubtaskRecord[],
  rawPayload?: Record<string, unknown>
): CompoundSubtaskRecord | undefined {
  const candidates = subtasks.filter((st) => INCOMPLETE_SUBTASK_STATUSES.has(st.status));
  if (candidates.length === 0) return undefined;
  const ordered = [...candidates].sort((a, b) => a.order - b.order);

  if (category === 'read_only') {
    if (toolName === 'inspect_chart_state') {
      return (
        ordered.find((s) => s.readOnly && s.kind === 'inspect') ||
        ordered.find((s) => s.readOnly && (s.kind === 'analyze' || s.kind === 'compare')) ||
        ordered.find((s) => s.readOnly && s.kind !== 'explain' && s.kind !== 'recommend')
      );
    }
    if (toolName === 'query_knowledge_centre') {
      return (
        ordered.find((s) => s.readOnly && (s.kind === 'explain' || s.kind === 'recommend')) ||
        ordered.find((s) => s.readOnly)
      );
    }
    return (
      ordered.find((s) => s.readOnly && (s.kind === 'analyze' || s.kind === 'compare' || s.kind === 'inspect')) ||
      ordered.find((s) => s.readOnly)
    );
  }

  const drawingCall = isDrawingToolCall(toolName, rawPayload);
  if (drawingCall) {
    return (
      ordered.find((s) => s.requiresMutation && s.kind === 'draw') ||
      ordered.find(
        (s) =>
          s.requiresMutation &&
          /\b(draw|mark|plot|line|trendline|fib|zone|level|support|resistance)\b/i.test(s.action)
      ) ||
      ordered.find((s) => s.requiresMutation)
    );
  }
  return (
    ordered.find((s) => s.requiresMutation && s.kind !== 'draw') ||
    ordered.find((s) => s.requiresMutation)
  );
}

function checkSubtaskDependencies(
  subtask: CompoundSubtaskRecord | undefined,
  subtasks: CompoundSubtaskRecord[],
  hasExplanationText: boolean
): { ok: boolean; pendingDependencies: string[] } {
  if (!subtask || subtask.dependsOn.length === 0) return { ok: true, pendingDependencies: [] };
  const pending: string[] = [];
  for (const depOrder of subtask.dependsOn) {
    const pred = subtasks.find((s) => s.order === depOrder);
    if (!pred) {
      pending.push(`st_${depOrder} (missing)`);
      continue;
    }
    if (pred.status === 'completed') continue;
    if (
      pred.readOnly &&
      (pred.kind === 'explain' || pred.kind === 'recommend') &&
      hasExplanationText
    ) {
      continue;
    }
    pending.push(`${pred.id}:${pred.action} (${pred.status})`);
  }
  return { ok: pending.length === 0, pendingDependencies: pending };
}

function formatCompletedSubtaskClause(st: CompoundSubtaskRecord): string {
  if (st.kind === 'explain' || st.kind === 'recommend') {
    return `explained: ${st.action}`;
  }
  return st.action;
}

function syncIncompleteCompoundTaskFromSubtasks(
  prev: NonNullable<ConversationMemoryRecord['incompleteCompoundTask']>,
  subtasks: CompoundSubtaskRecord[],
  nowMs: number,
  forceKeep: boolean
): ConversationMemoryRecord['incompleteCompoundTask'] {
  const completedClauses = subtasks
    .filter((s) => s.status === 'completed')
    .map(formatCompletedSubtaskClause)
    .slice(0, 8);
  const remainingClauses = subtasks
    .filter((s) => INCOMPLETE_SUBTASK_STATUSES.has(s.status))
    .map((s) => (s.status === 'pending' ? s.action : `${s.action} (${s.status})`))
    .slice(0, 8);
  const hasCancelled = subtasks.some((s) => s.status === 'cancelled');
  if (remainingClauses.length === 0 && !hasCancelled) {
    return null;
  }
  return {
    ...prev,
    status: hasCancelled && remainingClauses.length === 0 ? 'cancelled' : 'in_progress',
    subtasks: subtasks.map((s) => ({ ...s })),
    completedClauses,
    remainingClauses,
    updatedAtMs: nowMs,
  };
}

export async function runIterativeAiTurn(
  params: RunIterativeAiTurnParams
): Promise<RunIterativeAiTurnResult> {
  const startedAtMs = Date.now();
  const maxIterations = params.maxIterations ?? 4;
  const fetchImpl = params.fetchFn ?? fetch;

  const executedActionIds = new Set<string>(params.initialMemory.completedActionIds);
  const appliedFingerprints = new Set<string>();
  const failedAttemptCounts = new Map<string, number>();

  const liveActionResults: AiActionResultRecord[] = [];
  const liveLedger: ActionLedgerEntry[] = [];
  const streamActionErrors: AiActionResultRecord[] = [];

  let workingMemory: ConversationMemoryRecord = params.initialMemory;
  let activeCompoundSubtasks: CompoundSubtaskRecord[] = [];
  let compoundTaskInitializedThisTurn = false;
  let livePendingClarification: PendingClarification | null = null;
  let streamIntent = '';
  let semantic: SemanticInterpretation | undefined;
  let interpreterSource: 'gemini_structured' | 'deterministic_fallback' | undefined;
  let usedStructuredInterpreter: boolean | undefined;
  let interpreterFallbackReason: string | undefined;
  let interpreterConsistencyAdjusted: boolean | undefined;
  let toolMode = '';
  let activeModelUsed = params.requestedModel;
  let failoverNotice: AiMessage['failoverInfo'] = null;
  let knowledgeContextMeta: AiKnowledgeContextSummary | undefined;
  let skillPlanMeta: AiSkillPlanSummary | undefined;
  let capabilityReadinessMeta: AiCapabilityReadinessSnapshot | null = null;
  const runtimeToolObservations: RuntimeSkillToolObservation[] = [];
  const syncCapabilityReadiness = (): AiCapabilityReadinessSnapshot | null => {
    capabilityReadinessMeta = buildRuntimeCapabilityReadinessSnapshot({
      compactPlan: skillPlanMeta,
      previousSnapshot: capabilityReadinessMeta,
      toolObservations: runtimeToolObservations,
      requestId: params.requestId,
    });
    return capabilityReadinessMeta;
  };
  let actionAuthorizationMeta: AiActionAuthorizationContext | null = null;
  let currentIterRequestId = `${params.requestId}_iter0`;
  let auditorChallengesMeta: AiAuditorChallengeSummary[] | undefined;
  let methodologyNoteMeta: string | undefined;
  let claimVerificationMeta: ClaimVerificationSummary | null = null;
  let staleResponseMeta: StaleResponseRecord | null = null;
  let serverAlertProposal: Record<string, unknown> | null = null;
  let committedHistorySteps: Array<Record<string, unknown>> = [];
  let pendingToolResultsForNextTurn: ToolResultStepPayload[] | undefined;
  let accumulatedAssistantText = '';
  const intermediateModelTexts: string[] = [];
  const suppressedUnverifiedTexts: string[] = [];
  let hadHttpOrStreamError = false;
  let hitMaxIterations = false;
  let iterationsExecuted = 0;

  const appendVisibleText = (text: string) => {
    if (!text) return;
    const needsSep =
      accumulatedAssistantText.trim().length > 0 &&
      !accumulatedAssistantText.endsWith('\n') &&
      !text.startsWith('\n');
    accumulatedAssistantText += (needsSep ? '\n\n' : '') + text;
    params.onDeltaText?.(text, needsSep);
  };

  const buildClarificationFromPayload = (
    id: string,
    payload: Record<string, unknown>,
    grantMeta?: {
      clarificationGrantToken?: string;
      grantId?: string;
      grantStatus?: 'signed' | 'unconfigured_secret' | 'not_applicable';
      expiresAtMs?: number;
    }
  ): PendingClarification => {
    const liveChart = params.getChart();
    const opRaw = String(payload.operation || 'general');
    const operation: PendingClarification['operation'] =
      opRaw === 'remove_indicator' ||
      opRaw === 'add_drawing' ||
      opRaw === 'modify_indicator' ||
      opRaw === 'toggle_indicator' ||
      opRaw === 'remove_drawing'
        ? opRaw
        : 'general';
    let candidates: PendingClarification['candidates'] = Array.isArray(payload.candidates)
      ? (payload.candidates as Array<Record<string, unknown>>)
          .filter((c) => c && typeof c.name === 'string')
          .map((c) => ({
            uid: typeof c.uid === 'string' ? c.uid : undefined,
            id: typeof c.id === 'string' ? c.id : undefined,
            name: String(c.name),
            description: typeof c.description === 'string' ? c.description : undefined,
            color: typeof c.color === 'string' ? c.color : undefined,
            drawingId: typeof c.drawingId === 'number' ? c.drawingId : undefined,
          }))
      : [];

    if (
      candidates.length === 0 &&
      (operation === 'remove_indicator' ||
        operation === 'modify_indicator' ||
        operation === 'toggle_indicator')
    ) {
      candidates = liveChart.indicators.map((ind) => ({
        uid: ind.uid,
        id: ind.id,
        name: ind.scriptName || IND_CATALOG.find((x) => x.id === ind.id)?.name || ind.id.toUpperCase(),
        kind: ind.kind,
        period: ind.period,
        color: ind.color,
      }));
    } else if (candidates.length === 0 && operation === 'remove_drawing') {
      candidates = liveChart.drawings.map((d) => ({
        drawingId: d.id,
        uid: String(d.id),
        name: d.name || d.text || `${d.tool.toUpperCase()} line`,
        description: `Drawing #${d.id} (${d.tool})`,
        color: d.color,
      }));
    } else if (candidates.length === 0 && operation === 'add_drawing') {
      candidates = [
        { name: 'Connect latest swing lows (rising support)', id: 'swing_lows' },
        { name: 'Connect latest swing highs (falling resistance)', id: 'swing_highs' },
      ];
    }

    const inlinePromptParams = extractModifiedParamsFromPrompt(params.prompt);
    const rawPayloadParams =
      payload.pendingParameters &&
      typeof payload.pendingParameters === 'object' &&
      !Array.isArray(payload.pendingParameters)
        ? (payload.pendingParameters as Record<string, unknown>)
        : {
            ...(typeof payload.period === 'number' ? { period: payload.period } : {}),
            ...(typeof payload.color === 'string' ? { color: payload.color } : {}),
            ...(typeof payload.width === 'number' ? { width: payload.width } : {}),
            ...(typeof payload.visible === 'boolean' ? { visible: payload.visible } : {}),
          };
    const mergedPendingParams = {
      ...rawPayloadParams,
      ...inlinePromptParams,
    };
    const pendingParameters = Object.keys(mergedPendingParams).length > 0 ? mergedPendingParams : undefined;

    const nowCreatedAtMs = Date.now();
    return {
      id,
      conversationId: params.conversationId,
      originalInstruction: params.prompt,
      question:
        typeof payload.question === 'string' && payload.question.trim()
          ? payload.question.trim()
          : 'Which option would you like me to apply?',
      operation,
      candidates,
      pendingParameters,
      createdAtMs: nowCreatedAtMs,
      expiresAtMs:
        typeof grantMeta?.expiresAtMs === 'number' && Number.isFinite(grantMeta.expiresAtMs)
          ? grantMeta.expiresAtMs
          : nowCreatedAtMs + CLARIFICATION_TTL_MS,
      chartContext: { symbol: liveChart.symbol, timeframe: liveChart.tf },
      originatingRequestId: actionAuthorizationMeta?.originatingRequestId ?? currentIterRequestId,
      originatingMessageId: actionAuthorizationMeta?.originatingMessageId ?? params.aMsgId,
      actionAuthorization: actionAuthorizationMeta,
      ...(typeof grantMeta?.clarificationGrantToken === 'string'
        ? { serverGrantToken: grantMeta.clarificationGrantToken }
        : {}),
      ...(typeof grantMeta?.grantId === 'string' ? { grantId: grantMeta.grantId } : {}),
      ...(grantMeta?.grantStatus ? { grantStatus: grantMeta.grantStatus } : {}),
    };
  };

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    if (params.signal.aborted) break;
    iterationsExecuted = iteration + 1;
    currentIterRequestId = `${params.requestId}_iter${iteration}`;

    const { report, telemetry, chartEvidenceSnapshot } = params.buildQuantPayload(workingMemory);
    const previousChartEvidenceSnapshot = params.getPreviousEvidenceSnapshot?.() ?? null;
    const response = await fetchImpl('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: params.signal,
      body: JSON.stringify({
        prompt: params.prompt,
        requestedModel: params.requestedModel,
        history: params.history,
        chartContext: telemetry,
        quantReport: report,
        ...(chartEvidenceSnapshot !== undefined ? { chartEvidenceSnapshot } : {}),
        ...(previousChartEvidenceSnapshot ? { previousChartEvidenceSnapshot } : {}),
        attachmentText: params.attachmentText || '',
        conversationId: params.conversationId,
        requestId: currentIterRequestId,
        assistantMessageId: params.aMsgId,
        conversationMemory: workingMemory,
        completedActionIds: Array.from(executedActionIds),
        ...(params.usedVoiceInput ? { voiceTurnContext: { inputModality: 'voice_transcript' } } : {}),
        ...(pendingToolResultsForNextTurn && pendingToolResultsForNextTurn.length > 0
          ? {
              toolResults: pendingToolResultsForNextTurn,
              priorInteractionSteps: committedHistorySteps,
            }
          : {}),
      }),
    });

    if (!response.ok || !response.body) {
      hadHttpOrStreamError = true;
      let errText = `AI service returned HTTP ${response.status}.`;
      try {
        const errJson = (await response.json()) as { error?: string };
        if (errJson.error) errText = errJson.error;
      } catch {
        // ignore parse failure
      }
      const appliedCount = liveActionResults.filter((r) => r.status === 'applied').length;
      params.onStreamError?.({
        message: errText,
        anyApplied: appliedCount > 0,
        appliedCount,
        actionResults: [...liveActionResults, ...streamActionErrors],
        actionLedger: [...liveLedger],
      });
      break;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let roundText = '';
    let roundStreamedDirectlyText = '';
    let roundHadFirstDelta = false;
    let roundToolMode = toolMode;
    let roundShouldBufferText = false;
    let roundEvidenceAuditPending = false;
    let roundClaimVerification: ClaimVerificationSummary | null = null;
    let roundSuppressedByFreshnessGate = false;
    let roundInspectCalls = 0;
    let roundActionCalls = 0;
    let roundActionErrors = 0;
    let roundClarificationRequests = 0;
    let roundAlertProposals = 0;
    let roundHadBlockedMutation = false;
    let roundHadError = false;
    let roundDone = false;
    let roundStepsFromServer: Array<Record<string, unknown>> = [];
    const roundToolResults: ToolResultStepPayload[] = [];
    const roundSeenResultIds = new Set<string>();
    const serverBlockedFallbackKeys = new Set<string>();
    const pendingResearchTasks: Array<Promise<void>> = [];

    const pushRoundToolResultOnce = (tr: ToolResultStepPayload) => {
      if (!tr.callId || roundSeenResultIds.has(tr.callId)) return;
      roundSeenResultIds.add(tr.callId);
      roundToolResults.push(tr);
    };

    const handleSsePayload = (rawJson: string) => {
      if (!rawJson) return;
      try {
        const evt = JSON.parse(rawJson) as {
          type?: string;
          text?: string;
          message?: string;
          intent?: string;
          semantic?: SemanticInterpretation;
          interpreterSource?: 'gemini_structured' | 'deterministic_fallback';
          usedStructuredInterpreter?: boolean;
          interpreterFallbackReason?: string;
          interpreterConsistencyAdjusted?: boolean;
          toolMode?: string;
          id?: string;
          toolName?: string;
          modelUsed?: string;
          routedModelId?: string;
          fromModel?: string;
          toModel?: string;
          reason?: string;
          steps?: Array<Record<string, unknown>>;
          payload?: Record<string, unknown>;
          error?: string;
          readOnlyBlocked?: boolean;
          clarificationBlocked?: boolean;
          clarificationOnlyTools?: boolean;
          evidenceAuditPending?: boolean;
          fallbackActionBlocked?: boolean;
          knowledgeContext?: AiKnowledgeContextSummary;
          skillPlan?: AiSkillPlanSummary;
          capabilityReadiness?: AiCapabilityReadinessSnapshot | null;
          actionAuthorization?: AiActionAuthorizationContext | null;
          auditorChallenges?: AiAuditorChallengeSummary[];
          methodologyNote?: string;
          claimVerification?: ClaimVerificationSummary | null;
          recorded?: boolean;
          errorKind?: string;
          clarificationGrantToken?: string;
          grantId?: string;
          grantStatus?: 'signed' | 'unconfigured_secret' | 'not_applicable';
          expiresAtMs?: number;
        };

        if (evt.type === 'meta') {
          if (evt.intent) streamIntent = evt.intent;
          if (evt.semantic) {
            semantic = evt.semantic;
            const liveChartForMeta = params.getChart();
            const nowMetaMs = Date.now();
            const taskId = computeTaskFingerprint({
              conversationId: params.conversationId,
              operation: evt.semantic.requestedOperations?.[0] || evt.semantic.primaryIntent,
              targetObject: evt.semantic.targetObjects?.[0],
              taskText: params.prompt,
            });
            const prevParamCtx = resolveActiveParameterContext(workingMemory, {
              conversationId: params.conversationId,
              symbol: liveChartForMeta.symbol,
              timeframe: liveChartForMeta.tf,
              allowCrossTask: true,
              nowMs: nowMetaMs,
            });
            const isCorrection = isFollowUpCorrectionPrompt(evt.semantic, params.prompt);
            const isContinuation = isContinuationResumePrompt(evt.semantic, params.prompt);
            const isClarifyFollowUp = evt.semantic.primaryIntent === 'follow_up_clarification';
            const cleanIncomingParams = sanitizeRequestedParameters(
              evt.semantic.requestedParameters
            );
            const hasIncomingParams = Object.keys(cleanIncomingParams).length > 0;

            if (hasIncomingParams) {
              const shouldMergeWithPrev =
                Boolean(prevParamCtx) &&
                (prevParamCtx!.taskId === taskId || isCorrection);
              const mergedParams = shouldMergeWithPrev
                ? { ...prevParamCtx!.parameters, ...cleanIncomingParams }
                : cleanIncomingParams;
              const nextCtx = buildTaskScopedParameterContext({
                conversationId: params.conversationId,
                taskId: shouldMergeWithPrev ? prevParamCtx!.taskId : taskId,
                operation: evt.semantic.requestedOperations?.[0] || evt.semantic.primaryIntent,
                targetObject: evt.semantic.targetObjects?.[0],
                symbol: liveChartForMeta.symbol,
                timeframe: liveChartForMeta.tf,
                parameters: mergedParams,
                createdAtMs: shouldMergeWithPrev ? prevParamCtx!.createdAtMs : nowMetaMs,
                nowMs: nowMetaMs,
              });
              workingMemory = {
                ...workingMemory,
                lastRequestedParameterContext: nextCtx,
                lastRequestedParameters: nextCtx ? { ...nextCtx.parameters } : undefined,
              };
            } else if (!isCorrection && !isContinuation && !isClarifyFollowUp) {
              // Unrelated task without parameters must not leak stale prior task parameters
              workingMemory = {
                ...workingMemory,
                lastRequestedParameterContext: null,
                lastRequestedParameters: undefined,
              };
            }

            const existingCt = workingMemory.incompleteCompoundTask;
            const existingCtActive =
              existingCt &&
              existingCt.status !== 'cancelled' &&
              existingCt.status !== 'completed' &&
              (!existingCt.conversationId || existingCt.conversationId === params.conversationId) &&
              (!existingCt.expiresAtMs || nowMetaMs <= existingCt.expiresAtMs) &&
              (!existingCt.symbol || existingCt.symbol.toUpperCase() === liveChartForMeta.symbol.toUpperCase()) &&
              (!existingCt.timeframe || existingCt.timeframe.toLowerCase() === liveChartForMeta.tf.toLowerCase()) &&
              Array.isArray(existingCt.subtasks) &&
              existingCt.subtasks.length > 0;

            const isNewCompound =
              evt.semantic.conversationalIntent === 'compound_task' ||
              (evt.semantic.subtaskDependencies && evt.semantic.subtaskDependencies.length >= 2);

            if (!compoundTaskInitializedThisTurn && iteration === 0) {
              if (isContinuation && existingCtActive && !isNewCompound) {
                activeCompoundSubtasks = sanitizeCompoundSubtasks(existingCt.subtasks);
                compoundTaskInitializedThisTurn = true;
              } else if (isNewCompound) {
                const deps =
                  evt.semantic.subtaskDependencies && evt.semantic.subtaskDependencies.length >= 1
                    ? evt.semantic.subtaskDependencies
                    : [
                        {
                          id: 'st_1',
                          order: 1,
                          action: params.prompt.trim().slice(0, 140),
                          readOnly: Boolean(evt.semantic.readOnlyIntent),
                          requiresMutation: !evt.semantic.readOnlyIntent,
                          approvalRequired: !params.autoApply && !evt.semantic.readOnlyIntent,
                          dependsOn: [],
                        },
                      ];
                activeCompoundSubtasks = buildCompoundSubtasksFromSemantic(deps);
                compoundTaskInitializedThisTurn = true;
                workingMemory = {
                  ...workingMemory,
                  incompleteCompoundTask: {
                    taskId,
                    conversationId: params.conversationId,
                    taskText: (evt.semantic.originalPrompt || params.prompt).trim().slice(0, 220),
                    symbol: liveChartForMeta.symbol,
                    timeframe: liveChartForMeta.tf,
                    status: 'in_progress',
                    subtasks: activeCompoundSubtasks.map((s) => ({ ...s })),
                    completedClauses: [],
                    remainingClauses: activeCompoundSubtasks.map((s) => s.action),
                    createdAtMs: nowMetaMs,
                    updatedAtMs: nowMetaMs,
                    expiresAtMs: nowMetaMs + COMPOUND_TASK_TTL_MS,
                  },
                };
              }
            }
          }
          if (evt.interpreterSource) interpreterSource = evt.interpreterSource;
          if (typeof evt.usedStructuredInterpreter === 'boolean') {
            usedStructuredInterpreter = evt.usedStructuredInterpreter;
          }
          if (evt.interpreterFallbackReason !== undefined) {
            interpreterFallbackReason = evt.interpreterFallbackReason;
          }
          if (typeof evt.interpreterConsistencyAdjusted === 'boolean') {
            interpreterConsistencyAdjusted = evt.interpreterConsistencyAdjusted;
          }
          if (evt.toolMode) {
            toolMode = evt.toolMode;
            roundToolMode = evt.toolMode;
          }
          if (evt.knowledgeContext) {
            knowledgeContextMeta = evt.knowledgeContext;
          }
          if (evt.skillPlan) {
            skillPlanMeta = evt.skillPlan;
            workingMemory = {
              ...workingMemory,
              activeSkillPlan: evt.skillPlan,
            };
          }
          if (evt.capabilityReadiness) {
            capabilityReadinessMeta = evt.capabilityReadiness;
          }
          const updatedReadiness = syncCapabilityReadiness();
          if ('actionAuthorization' in evt) {
            actionAuthorizationMeta = evt.actionAuthorization ?? null;
          }
          if (Array.isArray(evt.auditorChallenges)) {
            auditorChallengesMeta = evt.auditorChallenges;
          }
          if (typeof evt.methodologyNote === 'string') {
            methodologyNoteMeta = evt.methodologyNote;
          }
          // Buffer text during native/clarification tool-capable rounds so premature success claims are
          // never streamed before tool calls execute and verify. Ordinary conversational
          // / read-only turns stream immediately for responsiveness.
          roundEvidenceAuditPending = Boolean(evt.evidenceAuditPending);
          roundShouldBufferText =
            roundToolMode === 'native_tools' ||
            roundToolMode === 'clarification_tools' ||
            roundEvidenceAuditPending;
          if (evt.routedModelId) activeModelUsed = evt.routedModelId;
          params.onMeta?.({
            routedModelId: evt.routedModelId,
            intent: streamIntent,
            toolMode,
            semantic: evt.semantic,
            interpreterSource: evt.interpreterSource,
            usedStructuredInterpreter: evt.usedStructuredInterpreter,
            interpreterFallbackReason: evt.interpreterFallbackReason,
            interpreterConsistencyAdjusted: evt.interpreterConsistencyAdjusted,
            clarificationOnlyTools: evt.clarificationOnlyTools,
            knowledgeContext: evt.knowledgeContext,
            skillPlan: evt.skillPlan,
            capabilityReadiness: updatedReadiness,
            actionAuthorization: actionAuthorizationMeta,
            auditorChallenges: evt.auditorChallenges,
            methodologyNote: evt.methodologyNote,
          });
        } else if (evt.type === 'model_failover') {
          const fromModel = evt.fromModel || activeModelUsed;
          const toModel = evt.toModel || 'gemini-flash-latest';
          activeModelUsed = toModel;
          failoverNotice = {
            fromModel,
            toModel,
            reason: evt.reason || 'Automatic failover',
          };
          params.onModelFailover?.(
            failoverNotice,
            `Model failover: ${fromModel} → ${toModel} (${evt.reason || 'failover'})`
          );
        } else if (evt.type === 'inspect_request' && evt.toolName) {
          roundInspectCalls++;
          const inspectId = evt.id || `${params.aMsgId}_inspect_${iteration}_${roundInspectCalls}`;
          const liveChart = params.getChart();
          const snapshot = buildInspectChartStateResult(
            liveChart,
            params.getBars(),
            params.getOverlays(),
            evt.payload as { scope?: string; filterName?: string }
          );
          const scope =
            typeof evt.payload?.scope === 'string' ? evt.payload.scope.trim().toLowerCase() : 'all';
          const filterHint =
            typeof evt.payload?.filterName === 'string' ? evt.payload.filterName.trim().toLowerCase() : '';
          const normalizedFilterId = filterHint.replace(/^#/, '');
          const matchedDrawings = liveChart.drawings.filter((d) => {
            if (!filterHint) return true;
            return (
              String(d.id) === normalizedFilterId ||
              d.tool.toLowerCase().includes(filterHint) ||
              (d.name || '').toLowerCase().includes(filterHint) ||
              (d.text || '').toLowerCase().includes(filterHint)
            );
          });
          const matchedIndicators = liveChart.indicators.filter((i) => {
            if (!filterHint) return true;
            return (
              i.id.toLowerCase().includes(filterHint) ||
              (i.scriptName || '').toLowerCase().includes(filterHint) ||
              i.uid.toLowerCase() === filterHint
            );
          });
          const isDrawingInspect =
            scope === 'drawings' ||
            (scope === 'all' &&
              filterHint.length > 0 &&
              matchedDrawings.length > 0 &&
              matchedIndicators.length === 0);

          if (isDrawingInspect) {
            if (matchedDrawings.length === 1) {
              const d = matchedDrawings[0];
              const dLabel = d.name || d.text || `${d.tool.toUpperCase()} #${d.id}`;
              workingMemory = {
                ...workingMemory,
                // Do not clobber indicator refs when inspecting a drawing
                chartRefs: {
                  ...workingMemory.chartRefs,
                  lastDrawingId: d.id,
                  lastDrawingTool: d.tool,
                  lastDrawingLabel: dLabel,
                },
                lastInspectedObject: {
                  kind: 'drawing',
                  drawingId: d.id,
                  tool: d.tool,
                  id: d.tool,
                  symbol: liveChart.symbol,
                  timeframe: liveChart.tf,
                  label: dLabel,
                  updatedAtMs: Date.now(),
                },
              };
            } else {
              // 0 or >1 ambiguous drawings: do not guess a drawing ID
              workingMemory = {
                ...workingMemory,
                lastInspectedObject: {
                  kind: 'chart',
                  id: `${liveChart.symbol}_${liveChart.tf}`,
                  symbol: liveChart.symbol,
                  timeframe: liveChart.tf,
                  label: `${liveChart.symbol} (${liveChart.tf}) drawings (${matchedDrawings.length})`,
                  updatedAtMs: Date.now(),
                },
              };
            }
          } else {
            const matchedInd = filterHint
              ? matchedIndicators.length === 1
                ? matchedIndicators[0]
                : undefined
              : liveChart.indicators.length === 1
                ? liveChart.indicators[0]
                : undefined;
            workingMemory = {
              ...workingMemory,
              lastInspectedObject: matchedInd
                ? {
                    kind: 'indicator',
                    uid: matchedInd.uid,
                    id: matchedInd.id,
                    symbol: liveChart.symbol,
                    timeframe: liveChart.tf,
                    label:
                      matchedInd.scriptName ||
                      `${matchedInd.id.toUpperCase()}${matchedInd.period ? ` (${matchedInd.period})` : ''}`,
                    updatedAtMs: Date.now(),
                  }
                : {
                    kind: 'chart',
                    id: `${liveChart.symbol}_${liveChart.tf}`,
                    symbol: liveChart.symbol,
                    timeframe: liveChart.tf,
                    label: `${liveChart.symbol} (${liveChart.tf}) chart state`,
                    updatedAtMs: Date.now(),
                  },
            };
          }

          if (activeCompoundSubtasks.length > 0) {
            const matchedSt = matchToolCallToSubtask('inspect_chart_state', 'read_only', activeCompoundSubtasks);
            if (matchedSt) {
              matchedSt.status = 'completed';
              matchedSt.toolName = 'inspect_chart_state';
              matchedSt.resultSummary = `Inspected ${liveChart.symbol} (${liveChart.tf})`;
              matchedSt.updatedAtMs = Date.now();
            }
          }
          const ledgerEntry = createActionLedgerEntry({
            requestId: params.requestId,
            conversationId: params.conversationId,
            actionId: inspectId,
            modelUsed: evt.modelUsed || activeModelUsed,
            toolName: 'inspect_chart_state',
            chart: liveChart,
            rawPayload: evt.payload || {},
            statusOverride: 'applied',
            actualResult: snapshot,
          });
          liveLedger.push(ledgerEntry);
          pushRoundToolResultOnce({
            callId: inspectId,
            name: 'inspect_chart_state',
            status: 'inspected',
            ok: true,
            summary: `Inspected ${liveChart.symbol} (${liveChart.tf}): ${liveChart.indicators.length} indicator(s), ${liveChart.drawings.length} drawing(s).`,
            result: snapshot,
          });
          runtimeToolObservations.push({
            toolName: 'inspect_chart_state',
            kind: 'inspect',
            status: 'inspected',
            ok: true,
            timestampMs: Date.now(),
          });
          params.onProgressUpdate?.({
            actionLedger: [...liveLedger],
            capabilityReadiness: syncCapabilityReadiness(),
            processNote: `Inspected live ${liveChart.symbol} (${liveChart.tf}) chart state`,
          });
        } else if (evt.type === 'knowledge_request' && evt.toolName) {
          roundInspectCalls++;
          const knowId = evt.id || `${params.aMsgId}_know_${iteration}_${roundInspectCalls}`;
          const liveChart = params.getChart();
          const knowQuery =
            typeof evt.payload?.query === 'string' && evt.payload.query.trim()
              ? evt.payload.query.trim()
              : params.prompt;
          const domains = Array.isArray(evt.payload?.domains)
            ? (evt.payload.domains.filter((d): d is string => typeof d === 'string') as import('../knowledge/types').KnowledgeDomainId[])
            : undefined;
          const packet = buildKnowledgeRagPacket(knowQuery, {
            domainFilter: domains,
            activeIndicatorIds: liveChart.indicators.map((i) => i.id),
            hasChartState: true,
            maxResults: 4,
          });
          knowledgeContextMeta = {
            primarySpecialist: packet.specialistPlan.primaryRole.title,
            secondarySpecialists: packet.specialistPlan.secondaryRoles.map((r) => r.title),
            evidenceLevel: packet.evidenceAssessment.level,
            evidenceBasis: packet.evidenceAssessment.basisSummary,
            prioritizedDomains: packet.specialistPlan.prioritizedDomains,
            citations: packet.citations,
            cacheHit: packet.cacheHit,
          };
          const ledgerEntry = createActionLedgerEntry({
            requestId: params.requestId,
            conversationId: params.conversationId,
            actionId: knowId,
            modelUsed: evt.modelUsed || activeModelUsed,
            toolName: 'query_knowledge_centre',
            chart: liveChart,
            rawPayload: evt.payload || {},
            statusOverride: 'applied',
            actualResult: {
              citations: packet.citations.map((c) => c.title),
              evidenceLevel: packet.evidenceAssessment.level,
            },
          });
          liveLedger.push(ledgerEntry);
          pushRoundToolResultOnce({
            callId: knowId,
            name: 'query_knowledge_centre',
            status: 'inspected',
            ok: true,
            summary: `Retrieved ${packet.hits.length} Knowledge Centre entries (${packet.specialistPlan.primaryRole.title}).`,
            result: {
              specialist: packet.specialistPlan.primaryRole.title,
              evidenceLevel: packet.evidenceAssessment.level,
              entries: packet.hits.map((h) => ({
                id: h.entry.id,
                title: h.entry.title,
                domain: h.entry.domain,
                summary: h.entry.summary,
                formula: h.entry.formula,
                mevoImplementationNotes: h.entry.mevoImplementationNotes,
                competingConventions: h.entry.competingConventions,
                sources: h.sourceTitles,
              })),
            },
          });
          if (activeCompoundSubtasks.length > 0) {
            const matchedSt = matchToolCallToSubtask('query_knowledge_centre', 'read_only', activeCompoundSubtasks);
            if (matchedSt && matchedSt.kind !== 'analyze' && matchedSt.kind !== 'compare') {
              matchedSt.status = 'completed';
              matchedSt.toolName = 'query_knowledge_centre';
              matchedSt.resultSummary = `Retrieved ${packet.hits.length} knowledge entries`;
              matchedSt.updatedAtMs = Date.now();
            }
          }
          runtimeToolObservations.push({
            toolName: 'query_knowledge_centre',
            kind: 'knowledge',
            status: 'inspected',
            ok: true,
            timestampMs: Date.now(),
          });
          params.onProgressUpdate?.({
            actionLedger: [...liveLedger],
            capabilityReadiness: syncCapabilityReadiness(),
            processNote: `Consulted Knowledge Centre (${packet.hits.length} entries)`,
          });
        } else if (evt.type === 'research_request' && evt.toolName) {
          roundInspectCalls++;
          const resId = evt.id || `${params.aMsgId}_research_${iteration}_${roundInspectCalls}`;
          const toolName = evt.toolName;
          const rawPayload = evt.payload || {};
          const modelUsed = evt.modelUsed || activeModelUsed;
          const liveChart = params.getChart();
          const liveBars = params.getBars();

          pendingResearchTasks.push(
            (async () => {
              const out = await executeResearchToolCall({
                toolName,
                args: rawPayload,
                chart: liveChart,
                bars: liveBars,
                adapter: params.adapter,
                alertManager: params.getAlertManager?.() ?? null,
                watchlists: params.getWatchlists?.(),
                favorites: params.getFavorites?.(),
                replaySnapshot: params.getReplaySnapshot?.() ?? null,
                signal: params.signal,
              });
              const ledgerEntry = createActionLedgerEntry({
                requestId: params.requestId,
                conversationId: params.conversationId,
                actionId: resId,
                modelUsed,
                toolName,
                chart: liveChart,
                rawPayload,
                statusOverride: out.ok ? 'applied' : 'failed',
                actualResult: { summary: out.summary },
              });
              liveLedger.push(ledgerEntry);
              if (out.ok) {
                workingMemory = {
                  ...workingMemory,
                  // Research / order-flow inspections must never be recorded as drawing inspections
                  lastInspectedObject: {
                    kind: toolName.includes('indicator') ? 'indicator' : 'chart',
                    id: toolName,
                    symbol: liveChart.symbol,
                    timeframe: liveChart.tf,
                    label: `${toolName.replace(/_/g, ' ')} on ${liveChart.symbol} (${liveChart.tf})`,
                    updatedAtMs: Date.now(),
                  },
                };
                if (activeCompoundSubtasks.length > 0) {
                  const matchedSt = matchToolCallToSubtask(toolName, 'read_only', activeCompoundSubtasks);
                  if (matchedSt) {
                    matchedSt.status = 'completed';
                    matchedSt.toolName = toolName;
                    matchedSt.resultSummary = out.summary.slice(0, 180);
                    matchedSt.updatedAtMs = Date.now();
                  }
                }
              }
              const isUnavailableResult =
                !out.ok &&
                Boolean(out.data) &&
                typeof out.data === 'object' &&
                ((out.data as Record<string, unknown>).status === 'unavailable' ||
                  (out.data as Record<string, unknown>).unavailable === true);
              pushRoundToolResultOnce({
                callId: resId,
                name: toolName,
                status: out.ok ? 'inspected' : 'failed',
                ok: out.ok,
                summary: out.summary,
                result: out.data,
              });
              runtimeToolObservations.push({
                toolName,
                kind: 'research',
                status: out.ok ? 'inspected' : isUnavailableResult ? 'unavailable' : 'failed',
                ok: out.ok,
                summary: out.summary,
                timestampMs: Date.now(),
              });
              params.onProgressUpdate?.({
                actionLedger: [...liveLedger],
                capabilityReadiness: syncCapabilityReadiness(),
                processNote: out.summary,
              });
            })()
          );
        } else if (evt.type === 'action' && evt.payload && evt.toolName) {
          roundActionCalls++;
          const actId = evt.id || `${params.aMsgId}_tool_${iteration}_${executedActionIds.size}`;
          const fp = actionFingerprint(evt.payload);
          const prevFailures = failedAttemptCounts.get(fp) ?? 0;

          if (!executedActionIds.has(actId) && !appliedFingerprints.has(fp) && prevFailures < 2) {
            if (actionAuthorizationMeta !== null) {
              const clientAuth = authorizeChartActionExecution(
                evt.payload,
                actionAuthorizationMeta
              );
              if (!clientAuth.allowed) {
                executedActionIds.add(actId);
                roundActionErrors++;
                if (
                  clientAuth.errorKind === 'readonly_blocked' ||
                  clientAuth.errorKind === 'clarification_blocked'
                ) {
                  roundHadBlockedMutation = true;
                }
                streamActionErrors.push({
                  id: actId,
                  label: evt.toolName,
                  status: 'failed',
                  message: clientAuth.reason,
                  rawAction: evt.payload,
                });
                liveLedger.push(
                  createActionLedgerEntry({
                    requestId: params.requestId,
                    conversationId: params.conversationId,
                    actionId: actId,
                    modelUsed: evt.modelUsed || activeModelUsed,
                    toolName: evt.toolName,
                    chart: params.getChart(),
                    rawPayload: evt.payload,
                    statusOverride: 'rejected',
                    errorDetails: clientAuth.reason,
                  })
                );
                if (evt.id?.trim()) {
                  pushRoundToolResultOnce({
                    callId: evt.id.trim(),
                    name: evt.toolName,
                    status: 'failed',
                    ok: false,
                    summary: clientAuth.reason,
                    result: {
                      error: clientAuth.reason,
                      errorKind: clientAuth.errorKind,
                    },
                  });
                }
                runtimeToolObservations.push({
                  toolName: evt.toolName,
                  kind: 'action',
                  status: 'rejected',
                  ok: false,
                  timestampMs: Date.now(),
                });
                params.onProgressUpdate?.({
                  actionResults: [...liveActionResults, ...streamActionErrors],
                  actionLedger: [...liveLedger],
                  capabilityReadiness: syncCapabilityReadiness(),
                });
                return;
              }
            }

            if (activeCompoundSubtasks.length > 0) {
              const matchedMutSt = matchToolCallToSubtask(
                evt.toolName,
                'mutation',
                activeCompoundSubtasks,
                evt.payload
              );
              const depCheck = checkSubtaskDependencies(
                matchedMutSt,
                activeCompoundSubtasks,
                roundText.trim().length > 0 || accumulatedAssistantText.trim().length > 0
              );
              if (!depCheck.ok) {
                executedActionIds.add(actId);
                roundActionErrors++;
                roundHadBlockedMutation = true;
                const blockReason = `Blocked "${evt.toolName}" because prerequisite subtask(s) are not yet completed: ${depCheck.pendingDependencies.join(', ')}.`;
                if (matchedMutSt) {
                  matchedMutSt.status = 'failed';
                  matchedMutSt.toolName = evt.toolName;
                  matchedMutSt.resultSummary = blockReason.slice(0, 180);
                  matchedMutSt.updatedAtMs = Date.now();
                }
                streamActionErrors.push({
                  id: actId,
                  label: evt.toolName,
                  status: 'failed',
                  message: blockReason,
                  rawAction: evt.payload,
                });
                liveLedger.push(
                  createActionLedgerEntry({
                    requestId: params.requestId,
                    conversationId: params.conversationId,
                    actionId: actId,
                    modelUsed: evt.modelUsed || activeModelUsed,
                    toolName: evt.toolName,
                    chart: params.getChart(),
                    rawPayload: evt.payload,
                    statusOverride: 'rejected',
                    errorDetails: blockReason,
                  })
                );
                if (evt.id?.trim()) {
                  pushRoundToolResultOnce({
                    callId: evt.id.trim(),
                    name: evt.toolName,
                    status: 'failed',
                    ok: false,
                    summary: blockReason,
                    result: {
                      error: blockReason,
                      dependencyBlocked: true,
                      blockedSubtaskId: matchedMutSt?.id,
                      pendingDependencies: depCheck.pendingDependencies,
                    },
                  });
                }
                runtimeToolObservations.push({
                  toolName: evt.toolName,
                  kind: 'action',
                  status: 'rejected',
                  ok: false,
                  timestampMs: Date.now(),
                });
                params.onProgressUpdate?.({
                  actionResults: [...liveActionResults, ...streamActionErrors],
                  actionLedger: [...liveLedger],
                  capabilityReadiness: syncCapabilityReadiness(),
                });
                return;
              }
            }

            executedActionIds.add(actId);

            if (params.autoApply) {
              const batch = params.runActionBatch([{ id: actId, raw: evt.payload }], {
                autoApplyMode: true,
                silent: false,
                authorizationContext: actionAuthorizationMeta,
                enforceAuthorization: actionAuthorizationMeta !== null,
                origin: 'ai_model',
              });
              if (batch) {
                for (const res of batch.results) {
                  liveActionResults.push(res);
                  if (res.status === 'applied') {
                    appliedFingerprints.add(fp);
                  } else if (res.status === 'failed') {
                    failedAttemptCounts.set(fp, prevFailures + 1);
                  }
                  const chartAfter = params.getChart();
                  const overlaysAfter = params.getOverlays();
                  const toolPayload = buildVerifiedToolResultPayload({
                    callId: actId,
                    toolName: evt.toolName,
                    result: res,
                    chartAfter,
                    overlaysAfter,
                  });
                  const ledgerEntry = createActionLedgerEntry({
                    requestId: params.requestId,
                    conversationId: params.conversationId,
                    actionId: res.id,
                    modelUsed: evt.modelUsed || activeModelUsed,
                    toolName: evt.toolName,
                    chart: chartAfter,
                    rawPayload: evt.payload,
                    result: res,
                    actualResult: {
                      message: res.message,
                      ...(res.verifiedState ? { verifiedState: res.verifiedState } : {}),
                      chartState: toolPayload.result.chartState,
                    },
                  });
                  liveLedger.push(ledgerEntry);
                  workingMemory = recordExecutionInMemory(workingMemory, {
                    actionId: res.id,
                    fingerprint: fp,
                    toolName: evt.toolName,
                    status: ledgerEntry.status,
                    summary: res.message,
                    rawAction: evt.payload,
                    updatedRefs: batch.updatedRefs,
                    chartAfter,
                  });
                  if (activeCompoundSubtasks.length > 0) {
                    const matchedMutSt = matchToolCallToSubtask(
                      evt.toolName,
                      'mutation',
                      activeCompoundSubtasks,
                      evt.payload
                    );
                    if (matchedMutSt) {
                      matchedMutSt.status =
                        res.status === 'applied'
                          ? 'completed'
                          : res.status === 'awaiting_approval'
                            ? 'awaiting_approval'
                            : res.status === 'awaiting_clarification'
                              ? 'awaiting_clarification'
                              : 'failed';
                      matchedMutSt.toolName = evt.toolName;
                      matchedMutSt.resultSummary = res.message.slice(0, 180);
                      matchedMutSt.updatedAtMs = Date.now();
                    }
                  }
                  pushRoundToolResultOnce(toolPayload);

                  if (
                    res.status === 'awaiting_clarification' &&
                    (evt.payload.tool === 'trend' ||
                      evt.payload.tool === 'ray' ||
                      evt.payload.tool === 'ext_trend')
                  ) {
                    livePendingClarification = {
                      id: `${actId}_clarify`,
                      conversationId: params.conversationId,
                      originalInstruction: params.prompt,
                      question: res.message,
                      operation: 'add_drawing',
                      candidates: [
                        { name: 'Connect latest swing lows (rising support)', id: 'swing_lows' },
                        { name: 'Connect latest swing highs (falling resistance)', id: 'swing_highs' },
                      ],
                      createdAtMs: Date.now(),
                      chartContext: {
                        symbol: chartAfter.symbol,
                        timeframe: chartAfter.tf,
                      },
                    };
                    workingMemory = {
                      ...workingMemory,
                      pendingClarification: livePendingClarification,
                    };
                  }
                }
                for (const res of batch.results) {
                  runtimeToolObservations.push({
                    toolName: evt.toolName,
                    kind: 'action',
                    status:
                      res.status === 'applied'
                        ? 'applied'
                        : res.status === 'partially_applied'
                          ? 'partially_applied'
                          : res.status === 'awaiting_clarification'
                            ? 'awaiting_clarification'
                            : res.status === 'awaiting_approval'
                              ? 'awaiting_approval'
                              : 'failed',
                    ok: res.status === 'applied',
                    timestampMs: Date.now(),
                  });
                }
                const anyApplied = liveActionResults.some((r) => r.status === 'applied');
                params.onProgressUpdate?.({
                  chartUpdated: anyApplied,
                  actionResults: [...liveActionResults, ...streamActionErrors],
                  actionLedger: [...liveLedger],
                  pendingClarification: livePendingClarification ?? undefined,
                  capabilityReadiness: syncCapabilityReadiness(),
                });
              }
            } else {
              const liveChart = params.getChart();
              const pendingRes: AiActionResultRecord = {
                id: actId,
                label: String(evt.payload.label || evt.toolName),
                status: 'awaiting_approval',
                message: 'Auto-Apply is OFF. Click Confirm to execute on the chart.',
                rawAction: evt.payload,
              };
              liveActionResults.push(pendingRes);
              const ledgerEntry = createActionLedgerEntry({
                requestId: params.requestId,
                conversationId: params.conversationId,
                actionId: actId,
                modelUsed: evt.modelUsed || activeModelUsed,
                toolName: evt.toolName,
                chart: liveChart,
                rawPayload: evt.payload,
                result: pendingRes,
              });
              liveLedger.push(ledgerEntry);
              if (activeCompoundSubtasks.length > 0) {
                const matchedMutSt = matchToolCallToSubtask(
                  evt.toolName,
                  'mutation',
                  activeCompoundSubtasks,
                  evt.payload
                );
                if (matchedMutSt) {
                  matchedMutSt.status = 'awaiting_approval';
                  matchedMutSt.toolName = evt.toolName;
                  matchedMutSt.resultSummary = pendingRes.message.slice(0, 180);
                  matchedMutSt.updatedAtMs = Date.now();
                }
              }
              pushRoundToolResultOnce({
                callId: actId,
                name: evt.toolName,
                status: 'awaiting_approval',
                ok: false,
                summary: pendingRes.message,
                result: { requiresUserConfirmation: true },
              });
              runtimeToolObservations.push({
                toolName: evt.toolName,
                kind: 'action',
                status: 'awaiting_approval',
                timestampMs: Date.now(),
              });
              params.onProgressUpdate?.({
                actionResults: [...liveActionResults, ...streamActionErrors],
                actionLedger: [...liveLedger],
                capabilityReadiness: syncCapabilityReadiness(),
              });
            }
          } else if (evt.id?.trim()) {
            // Preserve strict 1:1 pairing without inventing a success result for failed retries
            if (prevFailures >= 2 && !appliedFingerprints.has(fp)) {
              pushRoundToolResultOnce({
                callId: evt.id.trim(),
                name: evt.toolName,
                status: 'failed',
                ok: false,
                summary: 'Skipped repeated failing operation after maximum retry attempts.',
                result: { skippedAfterRepeatedFailure: true },
              });
            } else if (appliedFingerprints.has(fp)) {
              pushRoundToolResultOnce({
                callId: evt.id.trim(),
                name: evt.toolName,
                status: 'applied',
                ok: true,
                summary: 'Already applied earlier in this turn; skipped duplicate execution.',
                result: { deduplicated: true, skippedDuplicateExecution: true },
              });
            }
          }
        } else if (evt.type === 'clarification_request' && evt.payload) {
          roundClarificationRequests++;
          const clarId = evt.id || `${params.aMsgId}_clarify`;
          const clarObj = buildClarificationFromPayload(clarId, evt.payload, {
            clarificationGrantToken: evt.clarificationGrantToken,
            grantId: evt.grantId,
            grantStatus: evt.grantStatus,
            expiresAtMs: evt.expiresAtMs,
          });
          livePendingClarification = clarObj;
          workingMemory = {
            ...workingMemory,
            pendingClarification: clarObj,
          };
          runtimeToolObservations.push({
            toolName: 'ask_clarification',
            kind: 'clarification',
            status: 'awaiting_clarification',
            timestampMs: Date.now(),
          });
          params.onProgressUpdate?.({
            pendingClarification: clarObj,
            clarificationFallbackText: clarObj.question,
            capabilityReadiness: syncCapabilityReadiness(),
          });
        } else if (evt.type === 'action_error') {
          roundActionErrors++;
          if (evt.readOnlyBlocked || evt.clarificationBlocked) {
            roundHadBlockedMutation = true;
          }
          const errMsg = evt.error || 'Malformed tool action payload.';
          const rawErrId = typeof evt.id === 'string' ? evt.id.trim() : '';
          if (evt.fallbackActionBlocked && rawErrId) {
            serverBlockedFallbackKeys.add(rawErrId);
          }
          const errId = rawErrId || `${params.aMsgId}_err_${streamActionErrors.length}`;
          streamActionErrors.push({
            id: errId,
            label: evt.toolName || 'Action error',
            status: 'failed',
            message: errMsg,
          });
          runtimeToolObservations.push(
            evt.clarificationBlocked
              ? {
                  toolName: evt.toolName || 'ask_clarification',
                  kind: 'clarification',
                  status: 'awaiting_clarification',
                  timestampMs: Date.now(),
                }
              : {
                  toolName: evt.toolName || 'unknown_tool',
                  kind: 'action',
                  status: 'failed',
                  ok: false,
                  timestampMs: Date.now(),
                }
          );
          params.onProgressUpdate?.({
            actionResults: [...liveActionResults, ...streamActionErrors],
            capabilityReadiness: syncCapabilityReadiness(),
          });
          // Only create a pairable function_result when the server provided a real call ID.
          // Never fabricate a fake callId that would become an orphan function_result.
          // Server-side fallback block rejections are NOT Gemini function_call steps, so do not emit function_result for `fb_*` IDs.
          if (rawErrId && !evt.fallbackActionBlocked) {
            pushRoundToolResultOnce({
              callId: rawErrId,
              name: evt.toolName || 'unknown_tool',
              status: 'failed',
              ok: false,
              summary: errMsg,
              result: {
                error: errMsg,
                ...(evt.readOnlyBlocked ? { readOnlyBlocked: true } : {}),
                ...(evt.clarificationBlocked ? { clarificationBlocked: true } : {}),
                ...(evt.errorKind ? { errorKind: evt.errorKind } : {}),
              },
            });
          }
        } else if (evt.type === 'alert_proposal' && evt.payload) {
          roundAlertProposals++;
          serverAlertProposal = evt.payload;
          params.onAlertProposal?.(evt.payload);
        } else if (evt.type === 'delta' && evt.text) {
          roundText += evt.text;
          if (!roundShouldBufferText) {
            const isNewRoundBoundary =
              !roundHadFirstDelta &&
              accumulatedAssistantText.trim().length > 0 &&
              !accumulatedAssistantText.endsWith('\n');
            roundHadFirstDelta = true;
            roundStreamedDirectlyText += evt.text;
            accumulatedAssistantText += (isNewRoundBoundary ? '\n\n' : '') + evt.text;
            params.onDeltaText?.(evt.text, isNewRoundBoundary);
          }
        } else if (evt.type === 'turn_steps' && Array.isArray(evt.steps)) {
          roundStepsFromServer = evt.steps;
        } else if (evt.type === 'error') {
          roundHadError = true;
          hadHttpOrStreamError = true;
          const appliedCount = liveActionResults.filter((r) => r.status === 'applied').length;
          params.onStreamError?.({
            message: evt.message || 'Stream interrupted.',
            anyApplied: appliedCount > 0,
            appliedCount,
            actionResults: [...liveActionResults, ...streamActionErrors],
            actionLedger: [...liveLedger],
          });
        } else if (evt.type === 'done') {
          if (evt.claimVerification !== undefined) {
            claimVerificationMeta = evt.claimVerification;
            roundClaimVerification = evt.claimVerification;
          }
          roundDone = true;
        }
      } catch {
        // ignore malformed SSE JSON chunk
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        if (buffer.trim()) {
          for (const line of buffer.split('\n')) {
            if (line.startsWith('data: ')) handleSsePayload(line.slice(6).trim());
          }
        }
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split('\n\n');
      buffer = events.pop() || '';
      for (const chunk of events) {
        for (const line of chunk.split('\n')) {
          if (line.startsWith('data: ')) {
            handleSsePayload(line.slice(6).trim());
          }
        }
      }
    }

    if (pendingResearchTasks.length > 0) {
      await Promise.all(pendingResearchTasks);
    }

    if (roundHadError || params.signal.aborted) break;

    if (roundDone && roundText.toLowerCase().includes('```mevo-action')) {
      const blocks = extractMevoActionsFromText(roundText);
      const rawFallback = extractRawFallbackActionEntries(roundText);
      const fallbackItems: ActionExecutionItem[] = [];

      // First reject any unrecognized/unknown raw entries (never silently skipped by parser filtering)
      for (const rawEntry of rawFallback.entries) {
        const rawDecision = authorizeChartActionExecution(rawEntry.raw, actionAuthorizationMeta);
        if (!rawDecision.allowed) {
          const fbKey = `fb_${rawEntry.blockIndex}_${rawEntry.entryIndex}`;
          const rawObj =
            rawEntry.raw && typeof rawEntry.raw === 'object' && !Array.isArray(rawEntry.raw)
              ? (rawEntry.raw as Record<string, unknown>)
              : undefined;
          const rawType = typeof rawObj?.type === 'string' ? rawObj.type : 'unknown_tool';
          if (
            rawDecision.errorKind === 'readonly_blocked' ||
            rawDecision.errorKind === 'clarification_blocked'
          ) {
            roundHadBlockedMutation = true;
          }
          if (!serverBlockedFallbackKeys.has(fbKey)) {
            roundActionErrors++;
            streamActionErrors.push({
              id: `${params.aMsgId}_${fbKey}`,
              label: rawDecision.canonicalTool || rawType,
              status: 'failed',
              message: rawDecision.reason,
              rawAction: rawObj,
            });
          }
          runtimeToolObservations.push({
            toolName: rawDecision.canonicalTool || rawType || 'unknown_tool',
            kind: 'fallback',
            status: 'rejected',
            ok: false,
            timestampMs: Date.now(),
          });
          liveLedger.push(
            createActionLedgerEntry({
              requestId: params.requestId,
              conversationId: params.conversationId,
              actionId: `${params.aMsgId}_${fbKey}`,
              modelUsed: activeModelUsed,
              toolName: rawDecision.canonicalTool || rawType || 'fallback_block',
              chart: params.getChart(),
              rawPayload: rawEntry.raw,
              statusOverride: 'rejected',
              errorDetails: rawDecision.reason,
            })
          );
        }
      }

      blocks.forEach((blk, blkSeq) => {
        blk.errors.forEach((errMsg, errIdx) => {
          const parseFbKey = `fb_parse_${blkSeq}`;
          if (!serverBlockedFallbackKeys.has(parseFbKey)) {
            streamActionErrors.push({
              id: `${params.aMsgId}_blkerr_${blkSeq}_${errIdx}`,
              label: 'Invalid action block',
              status: 'failed',
              message: errMsg,
            });
          }
        });
        blk.actions.forEach((act, actIdx) => {
          const authDecision = authorizeChartActionExecution(act, actionAuthorizationMeta);
          if (!authDecision.allowed) {
            return;
          }
          if (activeCompoundSubtasks.length > 0) {
            const matchedMutSt = matchToolCallToSubtask(
              authDecision.canonicalTool || act.type,
              'mutation',
              activeCompoundSubtasks,
              act as unknown as Record<string, unknown>
            );
            const depCheck = checkSubtaskDependencies(
              matchedMutSt,
              activeCompoundSubtasks,
              roundText.trim().length > 0 || accumulatedAssistantText.trim().length > 0
            );
            if (!depCheck.ok) {
              const fbActId = `${params.aMsgId}_act_${blkSeq}_${act.type}_${actIdx}`;
              const blockReason = `Blocked "${act.type}" because prerequisite subtask(s) are not yet completed: ${depCheck.pendingDependencies.join(', ')}.`;
              roundActionErrors++;
              roundHadBlockedMutation = true;
              if (matchedMutSt) {
                matchedMutSt.status = 'failed';
                matchedMutSt.toolName = authDecision.canonicalTool || act.type;
                matchedMutSt.resultSummary = blockReason.slice(0, 180);
                matchedMutSt.updatedAtMs = Date.now();
              }
              streamActionErrors.push({
                id: fbActId,
                label: authDecision.canonicalTool || act.type,
                status: 'failed',
                message: blockReason,
                rawAction: act as unknown as Record<string, unknown>,
              });
              liveLedger.push(
                createActionLedgerEntry({
                  requestId: params.requestId,
                  conversationId: params.conversationId,
                  actionId: fbActId,
                  modelUsed: activeModelUsed,
                  toolName: authDecision.canonicalTool || act.type,
                  chart: params.getChart(),
                  rawPayload: act as unknown as Record<string, unknown>,
                  statusOverride: 'rejected',
                  errorDetails: blockReason,
                })
              );
              return;
            }
          }
          const fp = actionFingerprint(act as unknown as Record<string, unknown>);
          if (appliedFingerprints.has(fp)) return;
          fallbackItems.push({
            id: `${params.aMsgId}_act_${blkSeq}_${act.type}_${actIdx}`,
            action: act,
          });
        });
      });

      if (fallbackItems.length > 0 && params.autoApply) {
        const batch = params.runActionBatch(fallbackItems, {
          autoApplyMode: true,
          silent: false,
          authorizationContext: actionAuthorizationMeta,
          enforceAuthorization: true,
          origin: 'ai_model',
        });
        if (batch) {
          for (const r of batch.results) {
            liveActionResults.push(r);
            const fp = r.rawAction ? actionFingerprint(r.rawAction as Record<string, unknown>) : r.id;
            if (r.status === 'applied') appliedFingerprints.add(fp);
            const chartAfter = params.getChart();
            const canonicalFallbackTool =
              authorizeChartActionExecution(r.rawAction, null).canonicalTool ||
              (r.rawAction as { type?: string } | undefined)?.type ||
              'fallback_block';
            runtimeToolObservations.push({
              toolName: canonicalFallbackTool,
              kind: 'fallback',
              status: r.status === 'applied' ? 'applied' : 'failed',
              ok: r.status === 'applied',
              timestampMs: Date.now(),
            });
            const le = createActionLedgerEntry({
              requestId: params.requestId,
              conversationId: params.conversationId,
              actionId: r.id,
              modelUsed: activeModelUsed,
              toolName: canonicalFallbackTool,
              chart: chartAfter,
              rawPayload: r.rawAction,
              result: r,
            });
            liveLedger.push(le);
            workingMemory = recordExecutionInMemory(workingMemory, {
              actionId: r.id,
              fingerprint: fp,
              toolName: canonicalFallbackTool,
              status: le.status,
              summary: r.message,
              rawAction: r.rawAction as Record<string, unknown> | undefined,
              updatedRefs: batch.updatedRefs,
              chartAfter,
            });
            if (activeCompoundSubtasks.length > 0) {
              const matchedMutSt = matchToolCallToSubtask(
                canonicalFallbackTool,
                'mutation',
                activeCompoundSubtasks,
                r.rawAction as Record<string, unknown> | undefined
              );
              if (matchedMutSt) {
                matchedMutSt.status =
                  r.status === 'applied'
                    ? 'completed'
                    : r.status === 'awaiting_approval'
                      ? 'awaiting_approval'
                      : r.status === 'awaiting_clarification'
                        ? 'awaiting_clarification'
                        : 'failed';
                matchedMutSt.toolName = canonicalFallbackTool;
                matchedMutSt.resultSummary = r.message.slice(0, 180);
                matchedMutSt.updatedAtMs = Date.now();
              }
            }
          }
          params.onProgressUpdate?.({
            chartUpdated: liveActionResults.some((r) => r.status === 'applied'),
            actionResults: [...liveActionResults, ...streamActionErrors],
            actionLedger: [...liveLedger],
            capabilityReadiness: syncCapabilityReadiness(),
          });
        }
      } else if (fallbackItems.length > 0 && !params.autoApply) {
        for (const it of fallbackItems) {
          const canonicalFallbackTool =
            authorizeChartActionExecution(it.action || it.raw, null).canonicalTool ||
            it.action?.type ||
            'fallback_block';
          runtimeToolObservations.push({
            toolName: canonicalFallbackTool,
            kind: 'fallback',
            status: 'awaiting_approval',
            timestampMs: Date.now(),
          });
          liveActionResults.push({
            id: it.id,
            label: it.action ? summarizeActionLabel(it.action) : 'Action',
            status: 'awaiting_approval',
            message: 'Auto-Apply is OFF. Click Confirm to execute on the chart.',
            rawAction: (it.action || it.raw) as Record<string, unknown>,
          });
        }
        params.onProgressUpdate?.({
          actionResults: [...liveActionResults, ...streamActionErrors],
          capabilityReadiness: syncCapabilityReadiness(),
        });
      } else if (rawFallback.entries.length > 0) {
        params.onProgressUpdate?.({
          actionResults: [...liveActionResults, ...streamActionErrors],
          actionLedger: [...liveLedger],
          capabilityReadiness: syncCapabilityReadiness(),
        });
      }
    }

    const roundHadToolActivity =
      roundInspectCalls > 0 ||
      roundActionCalls > 0 ||
      roundActionErrors > 0 ||
      roundClarificationRequests > 0 ||
      roundAlertProposals > 0;

    // Guard streamed text against premature / unverified success claims on tool-calling rounds
    if (roundText.trim().length > 0) {
      if (roundShouldBufferText) {
        if (!roundHadToolActivity) {
          if (roundEvidenceAuditPending) {
            const expectedIdentity = createEvidenceTurnIdentity({
              requestId: params.requestId,
              conversationId: params.conversationId,
              iteration,
              snapshot: chartEvidenceSnapshot ?? null,
            });
            let currentSnapshot: ChartEvidenceSnapshot | null = chartEvidenceSnapshot ?? null;
            let snapshotBuildFailed = false;
            if (params.getCurrentEvidenceSnapshot) {
              try {
                currentSnapshot = params.getCurrentEvidenceSnapshot() ?? null;
              } catch {
                currentSnapshot = null;
                snapshotBuildFailed = true;
              }
            }
            const activeConvIdNow = params.getActiveConversationId?.() ?? params.conversationId;
            const gate = evaluateEvidenceFreshnessGate({
              expected: expectedIdentity,
              expectedSnapshot: chartEvidenceSnapshot ?? null,
              currentConversationId: activeConvIdNow,
              latestRequestId: params.isRequestSuperseded?.() ? '__superseded__' : params.requestId,
              aborted: params.signal.aborted,
              alreadyPublished: Boolean(params.hasAlreadyPublished?.()),
              currentSnapshot,
              serverClaimVerification: roundClaimVerification,
              snapshotBuildFailed,
            });
            if (!gate.allowed) {
              roundSuppressedByFreshnessGate = true;
              suppressedUnverifiedTexts.push(roundText);
              staleResponseMeta = {
                suppressed: true,
                reasons: gate.reasons,
                changedDimensions: gate.changedDimensions,
                userMessage: gate.userMessage ?? '',
                expectedSnapshotId: expectedIdentity.snapshotId,
                currentSnapshotId: currentSnapshot?.snapshotId ?? null,
              };
              if (!gate.suppressSilently && gate.userMessage) {
                params.markRequestPublished?.();
                appendVisibleText(gate.userMessage);
              }
            } else {
              params.markRequestPublished?.();
              appendVisibleText(roundText);
            }
          } else {
            const activeConvIdNow = params.getActiveConversationId?.() ?? params.conversationId;
            const shouldDropSilently =
              params.signal.aborted ||
              Boolean(params.hasAlreadyPublished?.()) ||
              activeConvIdNow !== params.conversationId ||
              Boolean(params.isRequestSuperseded?.());
            if (!shouldDropSilently) {
              params.markRequestPublished?.();
              appendVisibleText(roundText);
            } else {
              roundSuppressedByFreshnessGate = true;
              suppressedUnverifiedTexts.push(roundText);
            }
          }
        } else {
          intermediateModelTexts.push(roundText);
          const roundAllVerifiedOk =
            roundToolResults.length > 0 &&
            roundActionErrors === 0 &&
            roundToolResults.every((r) => r.ok === true);
          if (roundAllVerifiedOk && !hasPrematureSuccessClaim(roundText)) {
            appendVisibleText(roundText);
          } else {
            suppressedUnverifiedTexts.push(roundText);
          }
        }
      } else if (roundHadToolActivity) {
        intermediateModelTexts.push(roundText);
        if ((roundHadBlockedMutation || roundActionErrors > 0) && hasPrematureSuccessClaim(roundText)) {
          suppressedUnverifiedTexts.push(roundText);
          if (roundStreamedDirectlyText && accumulatedAssistantText.endsWith(roundStreamedDirectlyText)) {
            accumulatedAssistantText = accumulatedAssistantText
              .slice(0, accumulatedAssistantText.length - roundStreamedDirectlyText.length)
              .trimEnd();
          } else if (roundStreamedDirectlyText) {
            accumulatedAssistantText = accumulatedAssistantText
              .replace(roundStreamedDirectlyText, '')
              .trimEnd();
          }
          params.onReplaceText?.(accumulatedAssistantText);
        }
      }
    }

    // Only mark explain/recommend subtasks complete from verified non-suppressed explanation text.
    // Never mark analyze/compare/inspect subtasks complete from text alone.
    if (
      activeCompoundSubtasks.length > 0 &&
      accumulatedAssistantText.trim().length > 0 &&
      !roundHadBlockedMutation &&
      !roundSuppressedByFreshnessGate
    ) {
      for (const st of activeCompoundSubtasks) {
        if (
          st.status === 'pending' &&
          st.readOnly &&
          (st.kind === 'explain' || st.kind === 'recommend')
        ) {
          st.status = 'completed';
          st.resultSummary = 'Produced explanation response';
          st.updatedAtMs = Date.now();
        }
      }
    }

    const onlyClarificationBlocked =
      Boolean(skillPlanMeta?.needsRoutingClarification) &&
      roundToolResults.length > 0 &&
      roundToolResults.every((r) => Boolean((r.result as { clarificationBlocked?: boolean } | undefined)?.clarificationBlocked));
    if (onlyClarificationBlocked && !livePendingClarification) {
      break;
    }

    const decision = shouldContinueToolLoop({
      iteration,
      maxIterations,
      roundHadError,
      aborted: params.signal.aborted,
      hasPendingClarification: Boolean(livePendingClarification),
      hasAlertProposal: roundAlertProposals > 0,
      roundToolResults,
    });

    if (decision.continueLoop) {
      // Authoritatively verify every roundToolResult has a recorded function_call step
      // before advancing to a continuation request (zero orphan results).
      const nextPayload = buildNextContinuationPayload({
        committedHistorySteps,
        previousTurnToolResults: pendingToolResultsForNextTurn,
        latestServerSteps: roundStepsFromServer,
        nextToolResults: roundToolResults,
      });

      if (!nextPayload.pairing.ok) {
        hadHttpOrStreamError = true;
        const appliedCount = liveActionResults.filter((r) => r.status === 'applied').length;
        params.onStreamError?.({
          message: `Tool protocol pairing error: ${formatPairingErrorSummary(nextPayload.pairing)}. Completed chart actions were preserved.`,
          anyApplied: appliedCount > 0,
          appliedCount,
          actionResults: [...liveActionResults, ...streamActionErrors],
          actionLedger: [...liveLedger],
        });
        break;
      }

      committedHistorySteps = nextPayload.nextCommittedHistorySteps;
      pendingToolResultsForNextTurn = nextPayload.toolResultsToSend;

      params.onProgressUpdate?.({
        toolUsed: roundActionCalls > 0 ? 'tool_result_sync' : 'inspect_chart_state',
        processNote: `Returned ${pendingToolResultsForNextTurn.length} verified tool result(s) to Gemini for next reasoning step.`,
      });
      continue;
    }

    if (decision.hitMaxIterations) {
      hitMaxIterations = true;
      const applied = liveActionResults.filter((r) => r.status === 'applied');
      const remaining = liveActionResults.filter((r) => r.status !== 'applied');
      const capReport = formatMaxIterationReport({
        maxIterations,
        appliedResults: applied,
        remainingResults: remaining,
      });
      appendVisibleText(capReport);
    }

    break;
  }

  if (
    skillPlanMeta?.needsRoutingClarification &&
    !accumulatedAssistantText.trim() &&
    !livePendingClarification &&
    !hadHttpOrStreamError &&
    !params.signal.aborted
  ) {
    appendVisibleText(
      'Your request is a bit broad—which part would you like me to focus on? I can check your active indicators, inspect market structure, review volume & order flow, or evaluate historical setups.'
    );
  }

  const finishedWorkedMs = Math.max(0, Date.now() - startedAtMs);
  const combinedResults = [...liveActionResults, ...streamActionErrors];
  const finalCapabilityReadiness = syncCapabilityReadiness() ?? capabilityReadinessMeta;

  if (workingMemory.incompleteCompoundTask) {
    const nowEndMs = Date.now();
    if (activeCompoundSubtasks.length > 0) {
      // Only mark explain/recommend complete from non-empty final explanation text (never analyze/compare/inspect)
      if (accumulatedAssistantText.trim().length > 0) {
        for (const st of activeCompoundSubtasks) {
          if (
            st.status === 'pending' &&
            st.readOnly &&
            (st.kind === 'explain' || st.kind === 'recommend')
          ) {
            st.status = 'completed';
            st.resultSummary = 'Produced explanation response';
            st.updatedAtMs = nowEndMs;
          }
        }
      }
      workingMemory = {
        ...workingMemory,
        incompleteCompoundTask: syncIncompleteCompoundTaskFromSubtasks(
          workingMemory.incompleteCompoundTask,
          activeCompoundSubtasks,
          nowEndMs,
          hitMaxIterations
        ),
      };
    } else if (
      !Array.isArray(workingMemory.incompleteCompoundTask.subtasks) &&
      workingMemory.incompleteCompoundTask.status !== 'cancelled' &&
      (!workingMemory.incompleteCompoundTask.expiresAtMs ||
        nowEndMs <= workingMemory.incompleteCompoundTask.expiresAtMs)
    ) {
      const appliedLabels = combinedResults
        .filter((r) => r.status === 'applied')
        .map((r) => r.label);
      const awaitingOrFailedLabels = combinedResults
        .filter(
          (r) =>
            r.status === 'awaiting_approval' ||
            r.status === 'awaiting_clarification' ||
            r.status === 'failed'
        )
        .map((r) => `${r.label} (${r.status})`);
      const existingCompleted = workingMemory.incompleteCompoundTask.completedClauses;
      const completedClauses = Array.from(
        new Set([
          ...existingCompleted,
          ...(accumulatedAssistantText.trim().length > 0 &&
          semantic?.secondaryIntents?.includes('educational_explanation')
            ? ['explained requested concept/state']
            : []),
          ...appliedLabels,
        ])
      ).slice(0, 8);
      const remainingClauses = awaitingOrFailedLabels.slice(0, 8);
      workingMemory = {
        ...workingMemory,
        incompleteCompoundTask:
          remainingClauses.length > 0 || hitMaxIterations
            ? {
                ...workingMemory.incompleteCompoundTask,
                completedClauses,
                remainingClauses:
                  remainingClauses.length > 0
                    ? remainingClauses
                    : workingMemory.incompleteCompoundTask.remainingClauses.filter(
                        (c) => !completedClauses.includes(c)
                      ),
                updatedAtMs: nowEndMs,
              }
            : null,
      };
    }
  }

  return {
    aborted: params.signal.aborted,
    hadHttpOrStreamError,
    hitMaxIterations,
    iterationsExecuted,
    accumulatedText: accumulatedAssistantText,
    intermediateModelTexts,
    suppressedUnverifiedTexts,
    activeModelUsed,
    streamIntent,
    semantic,
    interpreterSource,
    usedStructuredInterpreter,
    interpreterFallbackReason,
    interpreterConsistencyAdjusted,
    toolMode,
    failoverInfo: failoverNotice,
    knowledgeContext: knowledgeContextMeta,
    skillPlan: skillPlanMeta,
    capabilityReadiness: finalCapabilityReadiness,
    actionAuthorization: actionAuthorizationMeta,
    auditorChallenges: auditorChallengesMeta,
    methodologyNote: methodologyNoteMeta,
    claimVerification: claimVerificationMeta,
    staleResponse: staleResponseMeta,
    serverAlertProposal,
    combinedResults,
    liveLedger,
    pendingClarification: livePendingClarification,
    workingMemory,
    evaluationRecord: {
      requestId: params.requestId,
      conversationId: params.conversationId,
      modelUsed: activeModelUsed,
      failoverOccurred: Boolean(failoverNotice),
      interpretationIntent: semantic?.primaryIntent,
      interpreterSource,
      usedStructuredInterpreter,
      interpreterFallbackReason,
      interpreterConsistencyAdjusted,
      primarySkillId: skillPlanMeta?.primarySkillId,
      activatedSkillCount: skillPlanMeta
        ? 1 + skillPlanMeta.supportingSkillIds.length + (skillPlanMeta.auditorAttached ? 1 : 0)
        : undefined,
      toolCallCount: liveLedger.length,
      appliedCount: combinedResults.filter((r) => r.status === 'applied').length,
      failedCount: combinedResults.filter((r) => r.status === 'failed').length,
      latencyMs: finishedWorkedMs,
    },
  };
}
