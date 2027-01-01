/**
 * MEVO AI — Deterministic, State-Verified Chart Action Executor
 *
 * Pure orchestration layer shared by `MevoAiDrawer.tsx` and automated
 * integration tests. Enforces:
 *   1. Schema validation & canonical indicator/tool lookup
 *   2. Missing active chart guard
 *   3. Conversational reference resolution ("that indicator", "its period", "last line")
 *   4. Duplicate indicator prevention (unless allowDuplicate=true)
 *   5. Explicit confirmation gating for destructive actions (remove all indicators, clear drawings)
 *   6. Strict real-data drawing anchor resolution (never fabricates coordinates)
 *   7. Sequential multi-action execution with accurate partial failure reporting
 *   8. Post-execution state verification on the live chart before reporting `applied`
 */

import { IND_CATALOG } from '../indicators';
import {
  type AiConversationRefs,
  type ChatModuleTarget,
  type ChatOverlayKey,
  doesActionRequireApproval,
  isDestructiveAction,
  type LogJournalEntryAction,
  type ManageAlertAction,
  type ManageWorkspaceSettingsAction,
  type MevoChatAction,
  type ReplayCommand,
  resolveDrawingFromActionStrict,
  summarizeActionLabel,
  validateMevoChatAction,
} from './chatActions';
import {
  executeLogJournalEntryAction,
  executeManageAlertAction,
} from './terminalToolExecutor';
import {
  consumeVerifiedExecutionCapability,
  type VerifiedExecutionCapability,
} from './clarificationCapability';
import {
  authorizeChartActionExecution,
  canonicalizeActionScope,
  type ActionAuthorizationContext,
} from './skills/permissions';
import type {
  AiActionExecutionStatus,
  AiActionResultRecord,
  Bar,
  ChartConfig,
  ChartType,
  DrawingObject,
  DrawingTool,
  IndicatorConfig,
  Timeframe,
} from '../../types/mevo';

export interface OverlayStateSnapshot {
  showVP?: boolean;
  showSessions?: boolean;
  showDrawings?: boolean;
  showEvents?: boolean;
}

export interface ActionExecutionItem {
  id: string;
  raw?: unknown;
  action?: MevoChatAction;
}

export interface ActionExecutionAdapters {
  addIndicator?: (
    indicatorId: string,
    opts?: { period?: number; color?: string; width?: number; uid?: string }
  ) => void;
  updateIndicator?: (uid: string, patch: Partial<IndicatorConfig>) => void;
  toggleIndicator?: (indicatorIdOrUid: string, visible?: boolean) => void;
  removeIndicator?: (indicatorIdOrUid: string) => void;
  setOverlay?: (overlay: ChatOverlayKey, enabled?: boolean) => void;
  addDrawing?: (drawing: DrawingObject) => void;
  modifyDrawing?: (drawingId: number, patch: Partial<DrawingObject>) => boolean | void;
  removeDrawing?: (target: { drawingId?: number; tool?: DrawingTool; name?: string }) => boolean | void;
  deleteLastDrawing?: (tool?: DrawingTool) => void;
  clearDrawings?: (tool?: DrawingTool) => void;
  changeSymbol?: (symbol: string) => void;
  changeTimeframe?: (tf: Timeframe) => void;
  changeChartType?: (type: ChartType) => void;
  controlReplay?: (
    command: ReplayCommand,
    opts?: { timestampMs?: number; speedMs?: number; stepBars?: number }
  ) => boolean | { ok: boolean; message?: string } | void;
  openModule?: (module: ChatModuleTarget) => void;
  manageAlert?: (action: ManageAlertAction) => { ok: boolean; message: string };
  logJournalEntry?: (action: LogJournalEntryAction) => { ok: boolean; message: string };
  manageWorkspaceSettings?: (action: ManageWorkspaceSettingsAction) => { ok: boolean; message: string };
}

export type ActionExecutionOrigin = 'ai_model' | 'user_confirmed';

/**
 * Unforgeable, non-serializable in-memory capability token minted exclusively by
 * deterministic local user follow-up correction logic (`conversationMemory.ts`).
 * Cannot be constructed from JSON, model output, tool-call arguments, or persisted memory.
 */
export interface LocalFollowUpToken {
  readonly __mevoLocalFollowUpCapability: unique symbol;
}

interface MintedTokenEntry {
  canonicalActionKey: string;
  used: boolean;
}

const mintedLocalFollowUpTokens = new WeakMap<object, MintedTokenEntry>();

/**
 * Mints a single-use capability token strictly for deterministic local `modify_indicator`
 * follow-up corrections initiated directly by user text ("Actually, make it 50", "Change it back").
 * Never call this for Gemini responses, structured fallbacks, or pending clarification resolutions.
 */
export function mintLocalFollowUpToken(action: Record<string, unknown>): LocalFollowUpToken | null {
  const scope = canonicalizeActionScope(action);
  if (scope.canonicalTool !== 'modify_indicator' || !scope.targetUid) {
    return null;
  }
  const token = Object.freeze({}) as LocalFollowUpToken;
  mintedLocalFollowUpTokens.set(token, {
    canonicalActionKey: scope.canonicalKey,
    used: false,
  });
  return token;
}

function consumeValidLocalFollowUpToken(
  token: unknown,
  rawCandidate: unknown
): boolean {
  if (!token || typeof token !== 'object') return false;
  const entry = mintedLocalFollowUpTokens.get(token);
  if (!entry || entry.used) return false;
  const actualScope = canonicalizeActionScope(rawCandidate);
  if (
    actualScope.canonicalTool !== 'modify_indicator' ||
    actualScope.canonicalKey !== entry.canonicalActionKey
  ) {
    return false;
  }
  entry.used = true;
  return true;
}

export interface ActionExecutionContext {
  getChart: () => ChartConfig | null;
  getBars: () => Bar[];
  getOverlays: () => OverlayStateSnapshot;
  recentRefs?: AiConversationRefs;
  autoApply?: boolean;
  approvedIds?: ReadonlySet<string>;
  authorizationContext?: ActionAuthorizationContext | null;
  enforceAuthorization?: boolean;
  origin?: ActionExecutionOrigin;
  localFollowUpToken?: LocalFollowUpToken | null;
  executionCapability?: VerifiedExecutionCapability | null;
}

export interface ExecutedActionBatchResult {
  overallStatus: AiActionExecutionStatus;
  results: AiActionResultRecord[];
  appliedCount: number;
  failedCount: number;
  awaitingApprovalCount: number;
  awaitingClarificationCount: number;
  summary: string;
  updatedRefs: AiConversationRefs;
}

function getIndicatorMeta(indicatorId: string) {
  return IND_CATALOG.find((i) => i.id === indicatorId) || null;
}

function findMatchingIndicator(
  chart: ChartConfig,
  opts: { uid?: string; indicatorId?: string; name?: string; period?: number },
  recentRefs: AiConversationRefs
): IndicatorConfig | null {
  if (opts.uid) {
    const byUid = chart.indicators.find((i) => i.uid === opts.uid);
    if (byUid) return byUid;
  }

  const targetName = (opts.name || opts.indicatorId || '').trim().toLowerCase();

  // 1. If period is specified along with indicator ID / name, match both
  if (opts.period !== undefined && targetName) {
    const periodMatch = chart.indicators.find(
      (i) =>
        (i.id.toLowerCase() === targetName ||
          (i.scriptName && i.scriptName.toLowerCase() === targetName) ||
          (i.kind && i.kind.toLowerCase() === targetName)) &&
        i.period === opts.period
    );
    if (periodMatch) return periodMatch;
  }

  if (opts.indicatorId) {
    const canonical = opts.indicatorId.trim().toLowerCase();
    // 2. Exact match by id
    const idMatches = chart.indicators.filter((i) => i.id.toLowerCase() === canonical);
    if (idMatches.length > 0) {
      if (opts.period !== undefined) {
        const pMatch = idMatches.find((i) => i.period === opts.period);
        if (pMatch) return pMatch;
      }
      return idMatches[idMatches.length - 1];
    }

    // 3. Match custom script by scriptName (exact or substring)
    const scriptMatch = chart.indicators.find(
      (i) =>
        i.scriptName &&
        (i.scriptName.toLowerCase() === canonical ||
          i.scriptName.toLowerCase().includes(canonical) ||
          canonical.includes(i.scriptName.toLowerCase()))
    );
    if (scriptMatch) return scriptMatch;

    // 4. Match by kind or custom name property
    const kindMatch = chart.indicators.find(
      (i) =>
        (i.kind && i.kind.toLowerCase() === canonical) ||
        ((i as unknown as { name?: string }).name &&
          (i as unknown as { name: string }).name.toLowerCase().includes(canonical))
    );
    if (kindMatch) return kindMatch;
  }

  if (opts.name) {
    const n = opts.name.trim().toLowerCase();
    const named = chart.indicators.find(
      (i) =>
        (i.scriptName && i.scriptName.toLowerCase().includes(n)) ||
        i.id.toLowerCase().includes(n) ||
        (i.kind && i.kind.toLowerCase().includes(n))
    );
    if (named) return named;
  }

  if (!opts.uid && !opts.indicatorId && !opts.name) {
    if (recentRefs.lastIndicatorUid) {
      const refUid = chart.indicators.find((i) => i.uid === recentRefs.lastIndicatorUid);
      if (refUid) return refUid;
    }
    if (recentRefs.lastIndicatorId) {
      const refId = [...chart.indicators]
        .reverse()
        .find((i) => i.id === recentRefs.lastIndicatorId);
      if (refId) return refId;
    }
    if (chart.indicators.length === 1) {
      return chart.indicators[0];
    }
  }
  return null;
}

function readOverlayFlag(
  chart: ChartConfig,
  overlays: OverlayStateSnapshot,
  overlay: ChatOverlayKey
): boolean {
  switch (overlay) {
    case 'vp':
      return Boolean(overlays.showVP);
    case 'sessions':
      return Boolean(overlays.showSessions);
    case 'drawings':
      return overlays.showDrawings !== false;
    case 'events':
      return Boolean(overlays.showEvents);
    case 'footprint':
      return Boolean(chart.showFootprint);
    case 'logScale':
      return Boolean(chart.logScale);
    case 'autoScale':
      return chart.autoScale !== false;
  }
}

export function executeValidatedActionBatch(
  items: ActionExecutionItem[],
  ctx: ActionExecutionContext,
  adapters: ActionExecutionAdapters
): ExecutedActionBatchResult {
  const updatedRefs: AiConversationRefs = { ...(ctx.recentRefs || {}) };
  const results: AiActionResultRecord[] = [];
  const approvedIds = ctx.approvedIds ?? new Set<string>();
  // String-based `origin: 'trusted_app'` is NEVER accepted to bypass authorization.
  // Only a single-use, WeakMap-verified `localFollowUpToken` bound to the exact
  // `modify_indicator` action (and not carrying an AI/user_confirmed origin) qualifies.
  const hasExplicitTokenField = Object.prototype.hasOwnProperty.call(ctx, 'localFollowUpToken');
  const rawOriginStr = typeof (ctx as { origin?: unknown }).origin === 'string'
    ? (ctx as { origin?: string }).origin
    : undefined;
  const isUntrustedClaimedOrigin = rawOriginStr === 'trusted_app';
  const canUseLocalFollowUpToken =
    hasExplicitTokenField &&
    ctx.localFollowUpToken != null &&
    items.length === 1 &&
    !ctx.enforceAuthorization &&
    ctx.origin !== 'ai_model' &&
    ctx.origin !== 'user_confirmed' &&
    !isUntrustedClaimedOrigin &&
    consumeValidLocalFollowUpToken(ctx.localFollowUpToken, items[0].raw ?? items[0].action);

  const shouldEnforceAuth =
    !canUseLocalFollowUpToken &&
    (Boolean(ctx.enforceAuthorization) ||
      ctx.origin === 'ai_model' ||
      ctx.origin === 'user_confirmed' ||
      isUntrustedClaimedOrigin ||
      hasExplicitTokenField ||
      Object.prototype.hasOwnProperty.call(ctx, 'authorizationContext'));

  for (const item of items) {
    const rawCandidate = item.raw ?? item.action;
    if (shouldEnforceAuth) {
      const authDecision = authorizeChartActionExecution(rawCandidate, ctx.authorizationContext);
      if (!authDecision.allowed) {
        const deniedLabel = item.action
          ? summarizeActionLabel(item.action)
          : authDecision.canonicalTool || 'Unauthorized action';
        results.push({
          id: item.id,
          label: deniedLabel,
          status: 'failed',
          message: authDecision.reason,
          rawAction:
            rawCandidate && typeof rawCandidate === 'object' && !Array.isArray(rawCandidate)
              ? (rawCandidate as Record<string, unknown>)
              : undefined,
        });
        continue;
      }
    }

    let action: MevoChatAction;
    if (item.action) {
      const recheck = validateMevoChatAction(item.action);
      if (!recheck.ok) {
        results.push({
          id: item.id,
          label: summarizeActionLabel(item.action),
          status: 'failed',
          message: recheck.error,
          rawAction: item.action as unknown as Record<string, unknown>,
        });
        continue;
      }
      action = recheck.action;
    } else {
      const parsed = validateMevoChatAction(item.raw);
      if (!parsed.ok) {
        results.push({
          id: item.id,
          label: 'Invalid action',
          status: 'failed',
          message: parsed.error,
          rawAction:
            item.raw && typeof item.raw === 'object' && !Array.isArray(item.raw)
              ? (item.raw as Record<string, unknown>)
              : undefined,
        });
        continue;
      }
      action = parsed.action;
    }

    const label = summarizeActionLabel(action);
    const destructive = isDestructiveAction(action);

    // Approval gate runs BEFORE consuming any single-use Phase 2 execution capability
    // (covers destructive actions AND unapproved auto-applied `open_module`).
    if (
      doesActionRequireApproval(action, {
        autoApply: ctx.autoApply,
        approvedIds,
        actionId: item.id,
      })
    ) {
      if (action.type === 'open_module') {
        results.push({
          id: item.id,
          label,
          status: 'awaiting_approval',
          message: 'Click Open to switch modules.',
          rawAction: action as unknown as Record<string, unknown>,
          destructive: false,
        });
      } else if (
        action.type === 'manage_alert' ||
        action.type === 'log_journal_entry' ||
        action.type === 'manage_workspace_settings'
      ) {
        results.push({
          id: item.id,
          label,
          status: 'awaiting_approval',
          message: `Explicit confirmation required before executing ${action.type.replace(/_/g, ' ')}.`,
          rawAction: action as unknown as Record<string, unknown>,
          destructive: action.type === 'manage_alert' && action.operation === 'delete',
        });
      } else {
        const chartNow = ctx.getChart();
        const targetCount =
          action.type === 'clear_drawings'
            ? (chartNow?.drawings.filter((d) => !action.tool || d.tool === action.tool).length ?? 0)
            : (chartNow?.indicators.length ?? 0);
        results.push({
          id: item.id,
          label,
          status: 'awaiting_approval',
          message:
            targetCount > 0
              ? `Confirmation required before removing ${targetCount} item${targetCount === 1 ? '' : 's'}.`
              : 'Confirmation required for this destructive action.',
          rawAction: action as unknown as Record<string, unknown>,
          destructive: true,
        });
      }
      continue;
    }

    const chartBefore = ctx.getChart();
    if (
      !chartBefore &&
      action.type !== 'open_module' &&
      action.type !== 'manage_alert' &&
      action.type !== 'log_journal_entry' &&
      action.type !== 'manage_workspace_settings'
    ) {
      results.push({
        id: item.id,
        label,
        status: 'failed',
        message: 'No active chart is available. Open a chart tab and try again.',
        rawAction: action as unknown as Record<string, unknown>,
        destructive,
      });
      continue;
    }

    // For resolved clarification actions, validate live target existence, adapter readiness,
    // and exact UID/drawingId binding BEFORE consuming the single-use Phase 2 capability so
    // invalid/stale targets or missing adapters never burn the capability or mutate the chart.
    const isResolvedClarificationAuth = Boolean(
      shouldEnforceAuth && ctx.authorizationContext?.isResolvedClarification
    );
    if (isResolvedClarificationAuth) {
      let preCheckError: { status: AiActionExecutionStatus; message: string } | null = null;
      const chart = chartBefore as ChartConfig;
      if (action.type === 'modify_indicator') {
        const exactUid = action.uid ?? ctx.authorizationContext?.boundTargetUid;
        if (exactUid) {
          if (!chart.indicators.some((i) => i.uid === exactUid)) {
            preCheckError = {
              status: 'failed',
              message: `Target indicator "${exactUid}" is no longer present on the active chart. No chart changes were made.`,
            };
          }
        } else if (!findMatchingIndicator(chart, { indicatorId: action.indicatorId }, updatedRefs)) {
          preCheckError = {
            status: 'failed',
            message: action.indicatorId
              ? `${action.indicatorId.toUpperCase()} is not currently on the chart.`
              : 'No target indicator found on the chart to modify. Specify which indicator.',
          };
        }
        if (!preCheckError && !adapters.updateIndicator) {
          preCheckError = { status: 'failed', message: 'Modify indicator adapter is not connected.' };
        }
      } else if (action.type === 'toggle_indicator') {
        const exactUid = action.uid ?? ctx.authorizationContext?.boundTargetUid;
        if (exactUid) {
          if (!chart.indicators.some((i) => i.uid === exactUid)) {
            preCheckError = {
              status: 'failed',
              message: `Target indicator "${exactUid}" is no longer present on the active chart. No chart changes were made.`,
            };
          }
        } else if (!findMatchingIndicator(chart, { indicatorId: action.indicatorId }, updatedRefs)) {
          preCheckError = {
            status: 'failed',
            message: `${action.indicatorId ? action.indicatorId.toUpperCase() : 'Indicator'} is not currently on the chart.`,
          };
        }
        if (!preCheckError && !adapters.updateIndicator && !adapters.toggleIndicator) {
          preCheckError = { status: 'failed', message: 'Toggle indicator adapter is not connected.' };
        }
      } else if (action.type === 'remove_indicator' && action.indicatorId.toLowerCase() !== 'all') {
        const exactUid = action.uid ?? ctx.authorizationContext?.boundTargetUid;
        if (exactUid) {
          if (!chart.indicators.some((i) => i.uid === exactUid)) {
            preCheckError = {
              status: 'failed',
              message: `Target indicator "${exactUid}" is no longer present on the active chart. No chart changes were made.`,
            };
          }
        } else if (!findMatchingIndicator(chart, { indicatorId: action.indicatorId }, updatedRefs)) {
          preCheckError = {
            status: 'failed',
            message: `${action.indicatorId ? action.indicatorId.toUpperCase() : 'Indicator'} is not currently on the chart.`,
          };
        }
        if (!preCheckError && !adapters.removeIndicator) {
          preCheckError = { status: 'failed', message: 'Remove indicator adapter is not connected.' };
        }
      } else if (action.type === 'remove_indicator') {
        if (!adapters.removeIndicator) {
          preCheckError = { status: 'failed', message: 'Remove indicator adapter is not connected.' };
        }
      } else if (action.type === 'remove_drawing') {
        const exactDrawingId = action.drawingId ?? ctx.authorizationContext?.boundDrawingId;
        if (exactDrawingId !== undefined) {
          if (!chart.drawings.some((d) => d.id === exactDrawingId)) {
            preCheckError = {
              status: 'failed',
              message: `Target drawing #${exactDrawingId} is no longer present on the active chart. No chart changes were made.`,
            };
          }
        }
        if (!preCheckError && !adapters.removeDrawing && !adapters.deleteLastDrawing) {
          preCheckError = { status: 'failed', message: 'Remove drawing adapter is not connected.' };
        }
      } else if (action.type === 'add_drawing') {
        if (!adapters.addDrawing) {
          preCheckError = { status: 'failed', message: 'Add drawing adapter is not connected.' };
        } else {
          const anchorCheck = resolveDrawingFromActionStrict(action, ctx.getBars());
          if (!anchorCheck.ok) {
            preCheckError = { status: anchorCheck.status, message: anchorCheck.reason };
          }
        }
      } else if (action.type === 'clear_drawings' && !adapters.clearDrawings) {
        preCheckError = { status: 'failed', message: 'Clear drawings adapter is not connected.' };
      } else if (action.type === 'add_indicator' && !getIndicatorMeta(action.indicatorId)) {
        preCheckError = { status: 'failed', message: `Unknown indicator "${action.indicatorId}".` };
      } else if (action.type === 'open_module' && !adapters.openModule) {
        preCheckError = { status: 'failed', message: 'Module navigation is not connected.' };
      } else if (action.type === 'set_overlay' && !adapters.setOverlay) {
        preCheckError = { status: 'failed', message: 'Overlay adapter is not connected.' };
      } else if (action.type === 'control_replay' && !adapters.controlReplay) {
        preCheckError = { status: 'failed', message: 'Replay control is not connected on this view.' };
      }

      if (preCheckError) {
        results.push({
          id: item.id,
          label,
          status: preCheckError.status,
          message: preCheckError.message,
          rawAction: action as unknown as Record<string, unknown>,
          destructive,
        });
        continue;
      }

      const capCheck = consumeVerifiedExecutionCapability({
        capability: ctx.executionCapability,
        actionOrRaw: rawCandidate,
        authContext: ctx.authorizationContext,
        activeChart: ctx.getChart(),
      });
      if (!capCheck.ok) {
        results.push({
          id: item.id,
          label,
          status: 'failed',
          message: capCheck.reason,
          rawAction:
            rawCandidate && typeof rawCandidate === 'object' && !Array.isArray(rawCandidate)
              ? (rawCandidate as Record<string, unknown>)
              : undefined,
        });
        continue;
      }
    }

    try {
      switch (action.type) {
        case 'add_indicator': {
          const chart = chartBefore as ChartConfig;
          const meta = getIndicatorMeta(action.indicatorId);
          if (!meta) {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: `Unknown indicator "${action.indicatorId}".`,
              rawAction: action as unknown as Record<string, unknown>,
            });
            break;
          }
          const existing = chart.indicators.find(
            (i) => i.id === action.indicatorId && (action.period === undefined || i.period === action.period)
          );
          if (existing && !action.allowDuplicate) {
            updatedRefs.lastIndicatorUid = existing.uid;
            updatedRefs.lastIndicatorId = existing.id;
            results.push({
              id: item.id,
              label,
              status: 'applied',
              message: `${meta.name}${existing.period ? ` (${existing.period})` : ''} is already on the chart.`,
              rawAction: action as unknown as Record<string, unknown>,
              verifiedState: {
                kind: 'indicator',
                alreadyPresent: true,
                indicator: {
                  uid: existing.uid,
                  id: existing.id,
                  name: meta.name,
                  period: existing.period,
                  color: existing.color,
                  width: existing.width,
                  visible: existing.visible,
                  kind: existing.kind || 'builtin',
                },
              },
            });
            break;
          }
          if (!adapters.addIndicator) {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: 'Add indicator adapter is not connected.',
            });
            break;
          }
          const beforeIds = new Set(chart.indicators.map((i) => i.uid));
          const beforeCount = chart.indicators.length;
          adapters.addIndicator(action.indicatorId, {
            period: action.period,
            color: action.color,
            width: action.width,
          });
          const after = ctx.getChart();
          const added = after?.indicators.find((i) => !beforeIds.has(i.uid));
          const target = added || (after && after.indicators.length > beforeCount ? after.indicators[after.indicators.length - 1] : undefined);
          const periodMatches = action.period === undefined || target?.period === action.period;
          if (after && (after.indicators.length > beforeCount || added) && target && periodMatches) {
            updatedRefs.lastIndicatorUid = target.uid;
            updatedRefs.lastIndicatorId = target.id;
            results.push({
              id: item.id,
              label,
              status: 'applied',
              message: `Added ${meta.name}${target.period ? ` (${target.period})` : ''} to ${after.symbol}.`,
              rawAction: action as unknown as Record<string, unknown>,
              verifiedState: {
                kind: 'indicator',
                indicator: {
                  uid: target.uid,
                  id: target.id,
                  name: meta.name,
                  period: target.period,
                  color: target.color,
                  width: target.width,
                  visible: target.visible,
                  params: target.params,
                  kind: target.kind || 'builtin',
                },
              },
            });
          } else {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: `Tried to add ${meta.name}, but chart state did not confirm it.`,
              rawAction: action as unknown as Record<string, unknown>,
            });
          }
          break;
        }

        case 'modify_indicator': {
          const chart = chartBefore as ChartConfig;
          const target = findMatchingIndicator(
            chart,
            { uid: action.uid, indicatorId: action.indicatorId },
            updatedRefs
          );
          if (!target) {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: action.indicatorId
                ? `${action.indicatorId.toUpperCase()} is not currently on the chart.`
                : 'No target indicator found on the chart to modify. Specify which indicator.',
              rawAction: action as unknown as Record<string, unknown>,
            });
            break;
          }
          if (!adapters.updateIndicator) {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: 'Modify indicator adapter is not connected.',
            });
            break;
          }
          const patch: Partial<IndicatorConfig> = {};
          if (action.period !== undefined) patch.period = action.period;
          if (action.color !== undefined) patch.color = action.color;
          if (action.width !== undefined) patch.width = action.width;
          if (action.visible !== undefined) patch.visible = action.visible;
          adapters.updateIndicator(target.uid, patch);
          const after = ctx.getChart();
          const updated = after?.indicators.find((i) => i.uid === target.uid);
          const verified =
            Boolean(updated) &&
            (patch.period === undefined || updated?.period === patch.period) &&
            (patch.color === undefined || updated?.color === patch.color) &&
            (patch.width === undefined || updated?.width === patch.width) &&
            (patch.visible === undefined || updated?.visible === patch.visible);
          if (verified && updated) {
            updatedRefs.lastIndicatorUid = updated.uid;
            updatedRefs.lastIndicatorId = updated.id;
            const details: string[] = [];
            if (patch.period !== undefined) details.push(`period=${patch.period}`);
            if (patch.color !== undefined) details.push(`color=${patch.color}`);
            if (patch.width !== undefined) details.push(`width=${patch.width}`);
            if (patch.visible !== undefined) details.push(patch.visible ? 'visible' : 'hidden');
            results.push({
              id: item.id,
              label,
              status: 'applied',
              message: `Updated ${updated.id.toUpperCase()} (${details.join(', ')}).`,
              rawAction: action as unknown as Record<string, unknown>,
              verifiedState: {
                kind: 'indicator',
                indicator: {
                  uid: updated.uid,
                  id: updated.id,
                  name: updated.scriptName || getIndicatorMeta(updated.id)?.name || updated.id.toUpperCase(),
                  period: updated.period,
                  color: updated.color,
                  width: updated.width,
                  visible: updated.visible,
                  params: updated.params,
                  kind: updated.kind || 'builtin',
                },
              },
            });
          } else {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: `Tried to update ${target.id.toUpperCase()}, but chart state did not confirm the change.`,
              rawAction: action as unknown as Record<string, unknown>,
            });
          }
          break;
        }

        case 'toggle_indicator': {
          const chart = chartBefore as ChartConfig;
          const target = findMatchingIndicator(
            chart,
            { uid: action.uid, indicatorId: action.indicatorId },
            updatedRefs
          );
          if (!target) {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: `${action.indicatorId ? action.indicatorId.toUpperCase() : 'Indicator'} is not currently on the chart.`,
              rawAction: action as unknown as Record<string, unknown>,
            });
            break;
          }
          const expectedVis = action.visible !== undefined ? action.visible : !target.visible;
          if (adapters.updateIndicator) {
            adapters.updateIndicator(target.uid, { visible: expectedVis });
          } else if (adapters.toggleIndicator) {
            adapters.toggleIndicator(target.uid, expectedVis);
          } else {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: 'Toggle indicator adapter is not connected.',
            });
            break;
          }
          const after = ctx.getChart();
          const updated = after?.indicators.find((i) => i.uid === target.uid);
          if (updated && updated.visible === expectedVis) {
            updatedRefs.lastIndicatorUid = updated.uid;
            updatedRefs.lastIndicatorId = updated.id;
            results.push({
              id: item.id,
              label,
              status: 'applied',
              message: `${expectedVis ? 'Shown' : 'Hidden'} ${updated.id.toUpperCase()}.`,
              rawAction: action as unknown as Record<string, unknown>,
              verifiedState: {
                kind: 'indicator',
                indicator: {
                  uid: updated.uid,
                  id: updated.id,
                  name: updated.scriptName || getIndicatorMeta(updated.id)?.name || updated.id.toUpperCase(),
                  period: updated.period,
                  color: updated.color,
                  width: updated.width,
                  visible: updated.visible,
                  kind: updated.kind || 'builtin',
                },
              },
            });
          } else {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: `Could not verify visibility change for ${target.id.toUpperCase()}.`,
              rawAction: action as unknown as Record<string, unknown>,
            });
          }
          break;
        }

        case 'remove_indicator': {
          const chart = chartBefore as ChartConfig;
          if (!adapters.removeIndicator) {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: 'Remove indicator adapter is not connected.',
            });
            break;
          }
          if (action.indicatorId.toLowerCase() === 'all') {
            const removedCount = chart.indicators.length;
            adapters.removeIndicator('all');
            const after = ctx.getChart();
            if (after && after.indicators.length === 0) {
              updatedRefs.lastIndicatorUid = undefined;
              updatedRefs.lastIndicatorId = undefined;
              results.push({
                id: item.id,
                label,
                status: 'applied',
                message:
                  removedCount > 0
                    ? `Removed all ${removedCount} indicator${removedCount === 1 ? '' : 's'}.`
                    : 'No indicators were on the chart.',
                rawAction: action as unknown as Record<string, unknown>,
                destructive: true,
                verifiedState: {
                  kind: 'indicator_removed',
                  removedAll: true,
                  removedCount,
                  remainingIndicatorCount: 0,
                },
              });
            } else {
              results.push({
                id: item.id,
                label,
                status: 'failed',
                message: 'Tried to remove all indicators, but some remain on the chart.',
                rawAction: action as unknown as Record<string, unknown>,
                destructive: true,
              });
            }
            break;
          }

          const target = findMatchingIndicator(
            chart,
            { uid: action.uid, indicatorId: action.indicatorId },
            updatedRefs
          );
          if (!target) {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: `${action.indicatorId ? action.indicatorId.toUpperCase() : 'Indicator'} is not currently on the chart.`,
              rawAction: action as unknown as Record<string, unknown>,
            });
            break;
          }
          const beforeCount = chart.indicators.length;
          const displayName = target.scriptName || getIndicatorMeta(target.id)?.name || target.id.toUpperCase();
          adapters.removeIndicator(target.uid);
          const after = ctx.getChart();
          const stillThere = after?.indicators.some((i) => i.uid === target.uid);
          if (after && !stillThere && after.indicators.length < beforeCount) {
            if (updatedRefs.lastIndicatorUid === target.uid) {
              updatedRefs.lastIndicatorUid = undefined;
              updatedRefs.lastIndicatorId = undefined;
            }
            results.push({
              id: item.id,
              label,
              status: 'applied',
              message: `Removed ${displayName}.`,
              rawAction: action as unknown as Record<string, unknown>,
              verifiedState: {
                kind: 'indicator_removed',
                removedUid: target.uid,
                removedId: target.id,
                removedName: displayName,
                remainingIndicatorCount: after.indicators.length,
              },
            });
          } else {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: `Tried to remove ${displayName}, but it is still on the chart.`,
              rawAction: action as unknown as Record<string, unknown>,
            });
          }
          break;
        }

        case 'set_overlay': {
          const chart = chartBefore as ChartConfig;
          if (!adapters.setOverlay) {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: 'Overlay adapter is not connected.',
            });
            break;
          }
          const beforeVal = readOverlayFlag(chart, ctx.getOverlays(), action.overlay);
          const expected = action.enabled !== undefined ? action.enabled : !beforeVal;
          adapters.setOverlay(action.overlay, expected);
          const afterChart = ctx.getChart();
          const afterOv = ctx.getOverlays();
          const afterVal = afterChart
            ? readOverlayFlag(afterChart, afterOv, action.overlay)
            : beforeVal;
          if (afterVal === expected) {
            results.push({
              id: item.id,
              label,
              status: 'applied',
              message: `${expected ? 'Enabled' : 'Disabled'} ${action.overlay}.`,
              rawAction: action as unknown as Record<string, unknown>,
              verifiedState: {
                kind: 'overlay_settings',
                overlay: action.overlay,
                enabled: afterVal,
                overlays: {
                  vp: Boolean(afterOv.showVP),
                  sessions: Boolean(afterOv.showSessions),
                  drawings: afterOv.showDrawings !== false,
                  events: Boolean(afterOv.showEvents),
                  footprint: Boolean(afterChart?.showFootprint),
                  logScale: Boolean(afterChart?.logScale),
                  autoScale: afterChart ? afterChart.autoScale !== false : true,
                },
              },
            });
          } else {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: `Could not verify ${action.overlay} state change.`,
              rawAction: action as unknown as Record<string, unknown>,
            });
          }
          break;
        }

        case 'add_drawing': {
          const chart = chartBefore as ChartConfig;
          if (!adapters.addDrawing) {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: 'Add drawing adapter is not connected.',
            });
            break;
          }
          const bars = ctx.getBars();
          const resolution = resolveDrawingFromActionStrict(action, bars);
          if (!resolution.ok) {
            results.push({
              id: item.id,
              label,
              status: resolution.status,
              message: resolution.reason,
              rawAction: action as unknown as Record<string, unknown>,
            });
            break;
          }
          const beforeCount = chart.drawings.length;
          adapters.addDrawing(resolution.drawing);
          const after = ctx.getChart();
          const added =
            after?.drawings.find((d) => d.id === resolution.drawing.id) ||
            (after && after.drawings.length > beforeCount
              ? after.drawings[after.drawings.length - 1]
              : undefined);
          if (added) {
            updatedRefs.lastDrawingId = added.id;
            updatedRefs.lastDrawingTool = added.tool;
            results.push({
              id: item.id,
              label,
              status: 'applied',
              message: `Drew ${added.name || added.tool} (#${added.id}) at ${added.p1.toPrecision(6)}${
                added.p2 !== added.p1 ? ` → ${added.p2.toPrecision(6)}` : ''
              }.`,
              rawAction: action as unknown as Record<string, unknown>,
              verifiedState: {
                kind: 'drawing',
                drawing: {
                  id: added.id,
                  tool: added.tool,
                  name: added.name || added.text || undefined,
                  color: added.color,
                  lineWidth: added.lineWidth,
                  lineStyle: added.lineStyle,
                  anchors: {
                    i1: added.i1,
                    p1: added.p1,
                    t1: added.t1,
                    i2: added.i2,
                    p2: added.p2,
                    t2: added.t2,
                    ...(added.points ? { points: added.points } : {}),
                  },
                },
              },
            });
          } else {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: 'Drawing was submitted, but chart state did not confirm it.',
              rawAction: action as unknown as Record<string, unknown>,
            });
          }
          break;
        }

        case 'modify_drawing': {
          const chart = chartBefore as ChartConfig;
          if (!adapters.modifyDrawing) {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: 'Modify drawing adapter is not connected.',
              rawAction: action as unknown as Record<string, unknown>,
            });
            break;
          }
          let target: DrawingObject | undefined;
          let ambiguousMessage: string | null = null;
          if (action.drawingId !== undefined) {
            target = chart.drawings.find((d) => d.id === action.drawingId);
          } else if (action.tool) {
            const toolMatches = chart.drawings.filter((d) => d.tool === action.tool);
            if (toolMatches.length > 1 && action.name) {
              const nameQuery = action.name.toLowerCase();
              const narrowed = toolMatches.filter((d) =>
                (d.name || d.text || '').toLowerCase() === nameQuery
              );
              if (narrowed.length === 1) {
                target = narrowed[0];
              } else {
                ambiguousMessage = `Multiple ${action.tool} drawings (${toolMatches.length}) exist on the active chart. Specify an exact drawingId to avoid modifying the wrong drawing.`;
              }
            } else if (toolMatches.length > 1) {
              ambiguousMessage = `Multiple ${action.tool} drawings (${toolMatches.length}) exist on the active chart. Specify an exact drawingId to avoid modifying the wrong drawing.`;
            } else {
              target = toolMatches[0];
            }
          } else if (action.name) {
            const nameQuery = action.name.toLowerCase();
            const exactNameMatches = chart.drawings.filter(
              (d) => (d.name || d.text || '').toLowerCase() === nameQuery
            );
            if (exactNameMatches.length === 1) {
              target = exactNameMatches[0];
            } else if (exactNameMatches.length > 1) {
              ambiguousMessage = `Multiple drawings match name "${action.name}" (${exactNameMatches.length}). Specify an exact drawingId.`;
            } else {
              // No exact name match: only fall back to lastDrawingId/sole drawing if user is renaming it
              if (updatedRefs.lastDrawingId !== undefined) {
                target = chart.drawings.find((d) => d.id === updatedRefs.lastDrawingId);
              } else if (chart.drawings.length === 1) {
                target = chart.drawings[0];
              } else if (chart.drawings.length > 1) {
                ambiguousMessage = `Drawing target is ambiguous (${chart.drawings.length} drawings on chart). Specify an exact drawingId.`;
              }
            }
          } else if (updatedRefs.lastDrawingId !== undefined) {
            target = chart.drawings.find((d) => d.id === updatedRefs.lastDrawingId);
          } else if (chart.drawings.length === 1) {
            target = chart.drawings[0];
          } else if (chart.drawings.length > 1) {
            ambiguousMessage = `Drawing target is ambiguous (${chart.drawings.length} drawings on chart). Specify an exact drawingId.`;
          }
          if (ambiguousMessage) {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: ambiguousMessage,
              rawAction: action as unknown as Record<string, unknown>,
            });
            break;
          }
          if (!target) {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message:
                action.drawingId !== undefined
                  ? `Drawing #${action.drawingId} was not found on the active chart.`
                  : 'No matching drawing found on the active chart to modify.',
              rawAction: action as unknown as Record<string, unknown>,
            });
            break;
          }
          const patch: Partial<DrawingObject> = {};
          if (action.color !== undefined) patch.color = action.color;
          if (action.fillColor !== undefined) patch.fillColor = action.fillColor;
          if (action.fillOpacity !== undefined) patch.fillOpacity = action.fillOpacity;
          if (action.lineWidth !== undefined) patch.lineWidth = action.lineWidth;
          if (action.lineStyle !== undefined) patch.lineStyle = action.lineStyle;
          if (action.text !== undefined) {
            patch.text = action.text;
            patch.showLabel = true;
          }
          if (action.name !== undefined) patch.name = action.name;
          if (action.visible !== undefined) patch.visible = action.visible;
          if (action.locked !== undefined) patch.locked = action.locked;
          if (action.extendLeft !== undefined) patch.extendLeft = action.extendLeft;
          if (action.extendRight !== undefined) patch.extendRight = action.extendRight;
          const adapterOutcome = adapters.modifyDrawing(target.id, patch);
          if (adapterOutcome === false) {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: `Drawing modification handler rejected update for #${target.id}.`,
              rawAction: action as unknown as Record<string, unknown>,
            });
            break;
          }
          const after = ctx.getChart();
          const updated = after?.drawings.find((d) => d.id === target?.id);
          const mismatchedFields: string[] = [];
          if (!updated) {
            mismatchedFields.push('drawingMissing');
          } else {
            if (patch.color !== undefined && updated.color !== patch.color) mismatchedFields.push('color');
            if (patch.fillColor !== undefined && updated.fillColor !== patch.fillColor) mismatchedFields.push('fillColor');
            if (patch.fillOpacity !== undefined && updated.fillOpacity !== patch.fillOpacity) mismatchedFields.push('fillOpacity');
            if (patch.lineWidth !== undefined && updated.lineWidth !== patch.lineWidth) mismatchedFields.push('lineWidth');
            if (patch.lineStyle !== undefined && updated.lineStyle !== patch.lineStyle) mismatchedFields.push('lineStyle');
            if (patch.text !== undefined && updated.text !== patch.text) mismatchedFields.push('text');
            if (patch.showLabel !== undefined && updated.showLabel !== patch.showLabel) mismatchedFields.push('showLabel');
            if (patch.name !== undefined && updated.name !== patch.name) mismatchedFields.push('name');
            if (patch.visible !== undefined && updated.visible !== patch.visible) mismatchedFields.push('visible');
            if (patch.locked !== undefined && updated.locked !== patch.locked) mismatchedFields.push('locked');
            if (patch.extendLeft !== undefined && updated.extendLeft !== patch.extendLeft) mismatchedFields.push('extendLeft');
            if (patch.extendRight !== undefined && updated.extendRight !== patch.extendRight) mismatchedFields.push('extendRight');
          }
          const verified = Boolean(updated) && mismatchedFields.length === 0;
          if (verified && updated) {
            updatedRefs.lastDrawingId = updated.id;
            updatedRefs.lastDrawingTool = updated.tool;
            results.push({
              id: item.id,
              label,
              status: 'applied',
              message: `Modified drawing ${updated.name || updated.tool} (#${updated.id}) and verified ${Object.keys(patch).length} field(s).`,
              rawAction: action as unknown as Record<string, unknown>,
              verifiedState: {
                kind: 'drawing',
                drawing: {
                  id: updated.id,
                  tool: updated.tool,
                  name: updated.name || updated.text || undefined,
                  color: updated.color,
                  lineWidth: updated.lineWidth,
                  lineStyle: updated.lineStyle,
                  anchors: {
                    i1: updated.i1,
                    p1: updated.p1,
                    t1: updated.t1,
                    i2: updated.i2,
                    p2: updated.p2,
                    t2: updated.t2,
                    ...(updated.points ? { points: updated.points } : {}),
                  },
                },
              },
            });
          } else {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: `Tried to modify drawing #${target.id}, but chart state did not verify: ${mismatchedFields.join(', ') || 'unknown'}.`,
              rawAction: action as unknown as Record<string, unknown>,
            });
          }
          break;
        }

        case 'remove_drawing':
        case 'delete_last_drawing': {
          const chart = chartBefore as ChartConfig;
          const drawingId = action.type === 'remove_drawing' ? action.drawingId : undefined;
          const nameFilter = action.type === 'remove_drawing' ? action.name?.toLowerCase() : undefined;
          const toolFilter = action.tool;

          let target: DrawingObject | undefined;
          if (drawingId !== undefined) {
            target = chart.drawings.find((d) => d.id === drawingId);
          } else if (nameFilter) {
            target = [...chart.drawings]
              .reverse()
              .find((d) => (d.name || d.text || '').toLowerCase().includes(nameFilter));
          } else if (toolFilter) {
            target = [...chart.drawings].reverse().find((d) => d.tool === toolFilter);
          } else if (updatedRefs.lastDrawingId !== undefined) {
            target =
              chart.drawings.find((d) => d.id === updatedRefs.lastDrawingId) ||
              chart.drawings[chart.drawings.length - 1];
          } else {
            target = chart.drawings[chart.drawings.length - 1];
          }

          if (!target) {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: toolFilter
                ? `No ${toolFilter} drawing found on the chart to remove.`
                : 'No matching drawing found on the chart to remove.',
              rawAction: action as unknown as Record<string, unknown>,
            });
            break;
          }

          const beforeCount = chart.drawings.length;
          if (adapters.removeDrawing) {
            adapters.removeDrawing({ drawingId: target.id, tool: toolFilter, name: nameFilter });
          } else if (adapters.deleteLastDrawing) {
            adapters.deleteLastDrawing(toolFilter ?? target.tool);
          } else {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: 'Remove drawing adapter is not connected.',
            });
            break;
          }
          const after = ctx.getChart();
          const stillExists = after?.drawings.some((d) => d.id === target?.id);
          if (after && (!stillExists || after.drawings.length < beforeCount)) {
            if (updatedRefs.lastDrawingId === target.id) {
              updatedRefs.lastDrawingId = undefined;
              updatedRefs.lastDrawingTool = undefined;
            }
            results.push({
              id: item.id,
              label,
              status: 'applied',
              message: `Removed drawing ${target.name || target.tool} (#${target.id}).`,
              rawAction: action as unknown as Record<string, unknown>,
              verifiedState: {
                kind: 'drawing_removed',
                removedDrawingId: target.id,
                removedTool: target.tool,
                remainingDrawingCount: after.drawings.length,
              },
            });
          } else {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: `Could not verify removal of drawing #${target.id}.`,
              rawAction: action as unknown as Record<string, unknown>,
            });
          }
          break;
        }

        case 'clear_drawings': {
          const chart = chartBefore as ChartConfig;
          if (!adapters.clearDrawings) {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: 'Clear drawings adapter is not connected.',
              destructive: true,
            });
            break;
          }
          const matchingBefore = chart.drawings.filter((d) => !action.tool || d.tool === action.tool).length;
          adapters.clearDrawings(action.tool);
          const after = ctx.getChart();
          const matchingAfter = after
            ? after.drawings.filter((d) => !action.tool || d.tool === action.tool).length
            : matchingBefore;
          if (matchingAfter === 0) {
            updatedRefs.lastDrawingId = undefined;
            updatedRefs.lastDrawingTool = undefined;
            results.push({
              id: item.id,
              label,
              status: 'applied',
              message:
                matchingBefore > 0
                  ? `Cleared ${matchingBefore} drawing${matchingBefore === 1 ? '' : 's'}.`
                  : 'No matching drawings were on the chart.',
              rawAction: action as unknown as Record<string, unknown>,
              destructive: true,
              verifiedState: {
                kind: 'drawing_removed',
                clearedCount: matchingBefore,
                tool: action.tool || 'all',
                remainingDrawingCount: after?.drawings.length ?? 0,
              },
            });
          } else {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: `Tried to clear drawings, but ${matchingAfter} remain.`,
              rawAction: action as unknown as Record<string, unknown>,
              destructive: true,
            });
          }
          break;
        }

        case 'set_chart': {
          const chart = chartBefore as ChartConfig;
          const updates: string[] = [];
          const failures: string[] = [];

          if (action.symbol && action.symbol !== chart.symbol) {
            if (!adapters.changeSymbol) {
              failures.push('symbol switching is unavailable');
            } else {
              adapters.changeSymbol(action.symbol);
              if (ctx.getChart()?.symbol === action.symbol) updates.push(`symbol=${action.symbol}`);
              else failures.push(`symbol did not switch to ${action.symbol}`);
            }
          } else if (action.symbol) {
            updates.push(`symbol=${action.symbol} (already active)`);
          }

          if (action.timeframe && action.timeframe !== chart.tf) {
            if (!adapters.changeTimeframe) {
              failures.push('timeframe switching is unavailable');
            } else {
              adapters.changeTimeframe(action.timeframe);
              if (ctx.getChart()?.tf === action.timeframe) updates.push(`timeframe=${action.timeframe}`);
              else failures.push(`timeframe did not switch to ${action.timeframe}`);
            }
          } else if (action.timeframe) {
            updates.push(`timeframe=${action.timeframe} (already active)`);
          }

          if (action.chartType && action.chartType !== chart.type) {
            if (!adapters.changeChartType) {
              failures.push('chart type switching is unavailable');
            } else {
              adapters.changeChartType(action.chartType);
              if (ctx.getChart()?.type === action.chartType) updates.push(`type=${action.chartType}`);
              else failures.push(`chart type did not switch to ${action.chartType}`);
            }
          } else if (action.chartType) {
            updates.push(`type=${action.chartType} (already active)`);
          }

          const afterChart = ctx.getChart();
          const verifiedChartState = afterChart
            ? {
                kind: 'chart_settings',
                chart: {
                  symbol: afterChart.symbol,
                  timeframe: afterChart.tf,
                  chartType: afterChart.type,
                  marketType: afterChart.marketType || 'spot',
                  logScale: Boolean(afterChart.logScale),
                  autoScale: afterChart.autoScale !== false,
                  showFootprint: Boolean(afterChart.showFootprint),
                },
              }
            : undefined;

          if (failures.length === 0) {
            results.push({
              id: item.id,
              label,
              status: 'applied',
              message: `Chart updated (${updates.join(', ')}).`,
              rawAction: action as unknown as Record<string, unknown>,
              verifiedState: verifiedChartState,
            });
          } else if (updates.length > 0) {
            results.push({
              id: item.id,
              label,
              status: 'partially_applied',
              message: `Updated ${updates.join(', ')}; failed: ${failures.join(', ')}.`,
              rawAction: action as unknown as Record<string, unknown>,
              verifiedState: verifiedChartState,
            });
          } else {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: `Failed to update chart: ${failures.join(', ')}.`,
              rawAction: action as unknown as Record<string, unknown>,
              verifiedState: verifiedChartState,
            });
          }
          break;
        }

        case 'control_replay': {
          if (!adapters.controlReplay) {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: 'Replay control is not connected on this view.',
              rawAction: action as unknown as Record<string, unknown>,
            });
            break;
          }
          const replayOpts =
            action.timestampMs !== undefined ||
            action.speedMs !== undefined ||
            action.stepBars !== undefined
              ? {
                  ...(action.timestampMs !== undefined ? { timestampMs: action.timestampMs } : {}),
                  ...(action.speedMs !== undefined ? { speedMs: action.speedMs } : {}),
                  ...(action.stepBars !== undefined ? { stepBars: action.stepBars } : {}),
                }
              : undefined;
          const outcome = replayOpts
            ? adapters.controlReplay(action.command, replayOpts)
            : adapters.controlReplay(action.command);
          const failed =
            outcome === false ||
            (typeof outcome === 'object' && outcome !== null && outcome.ok === false);
          const customMsg =
            typeof outcome === 'object' && outcome !== null && typeof outcome.message === 'string'
              ? outcome.message
              : undefined;
          results.push({
            id: item.id,
            label,
            status: failed ? 'failed' : 'applied',
            message:
              customMsg ||
              (failed
                ? `Could not run replay command "${action.command}".`
                : `Replay command "${action.command}" executed.`),
            rawAction: action as unknown as Record<string, unknown>,
          });
          break;
        }

        case 'open_module': {
          if (!adapters.openModule) {
            results.push({
              id: item.id,
              label,
              status: 'failed',
              message: 'Module navigation is not connected.',
              rawAction: action as unknown as Record<string, unknown>,
            });
            break;
          }
          adapters.openModule(action.module);
          results.push({
            id: item.id,
            label,
            status: 'applied',
            message: `Opened ${action.module.replace(/_/g, ' ')}.`,
            rawAction: action as unknown as Record<string, unknown>,
          });
          break;
        }

        case 'manage_alert': {
          const fallbackChart = chartBefore
            ? { symbol: chartBefore.symbol, tf: chartBefore.tf, marketType: chartBefore.marketType }
            : { symbol: 'BTCUSDT', tf: '1h' as Timeframe, marketType: 'spot' as const };
          const out = adapters.manageAlert
            ? adapters.manageAlert(action)
            : executeManageAlertAction(action, fallbackChart);
          results.push({
            id: item.id,
            label,
            status: out.ok ? 'applied' : 'failed',
            message: out.message,
            rawAction: action as unknown as Record<string, unknown>,
          });
          break;
        }

        case 'log_journal_entry': {
          const fallbackChart = chartBefore
            ? { symbol: chartBefore.symbol, tf: chartBefore.tf, marketType: chartBefore.marketType }
            : { symbol: 'BTCUSDT', tf: '1h' as Timeframe, marketType: 'spot' as const };
          const out = adapters.logJournalEntry
            ? adapters.logJournalEntry(action)
            : executeLogJournalEntryAction(
                {
                  ...action,
                  direction:
                    action.direction === 'SHORT'
                      ? 'short'
                      : action.direction === 'LONG'
                        ? 'long'
                        : undefined,
                },
                fallbackChart
              );
          results.push({
            id: item.id,
            label,
            status: out.ok ? 'applied' : 'failed',
            message: out.message,
            rawAction: action as unknown as Record<string, unknown>,
          });
          break;
        }

        case 'manage_workspace_settings': {
          const out = adapters.manageWorkspaceSettings
            ? adapters.manageWorkspaceSettings(action)
            : {
                ok: false,
                message:
                  'Workspace operation could not execute because the application handler is not connected.',
              };
          results.push({
            id: item.id,
            label,
            status: out.ok ? 'applied' : 'failed',
            message: out.message,
            rawAction: action as unknown as Record<string, unknown>,
          });
          break;
        }
      }
    } catch (err) {
      results.push({
        id: item.id,
        label,
        status: 'failed',
        message: err instanceof Error ? err.message : 'Unexpected execution error.',
        rawAction: action as unknown as Record<string, unknown>,
        destructive,
      });
    }
  }

  const appliedCount = results.filter((r) => r.status === 'applied').length;
  const failedCount = results.filter((r) => r.status === 'failed').length;
  const awaitingApprovalCount = results.filter((r) => r.status === 'awaiting_approval').length;
  const awaitingClarificationCount = results.filter((r) => r.status === 'awaiting_clarification').length;
  const partialCount = results.filter((r) => r.status === 'partially_applied').length;

  let overallStatus: AiActionExecutionStatus = 'applied';
  if (results.length === 0) {
    overallStatus = 'failed';
  } else if (appliedCount === results.length) {
    overallStatus = 'applied';
  } else if (appliedCount > 0 || partialCount > 0) {
    overallStatus = 'partially_applied';
  } else if (awaitingApprovalCount > 0 && failedCount === 0 && awaitingClarificationCount === 0) {
    overallStatus = 'awaiting_approval';
  } else if (awaitingClarificationCount > 0 && failedCount === 0) {
    overallStatus = 'awaiting_clarification';
  } else {
    overallStatus = 'failed';
  }

  const parts: string[] = [];
  if (appliedCount > 0) parts.push(`${appliedCount} applied`);
  if (awaitingApprovalCount > 0) parts.push(`${awaitingApprovalCount} awaiting confirmation`);
  if (awaitingClarificationCount > 0) parts.push(`${awaitingClarificationCount} need clarification`);
  if (failedCount > 0) parts.push(`${failedCount} failed`);

  return {
    overallStatus,
    results,
    appliedCount,
    failedCount,
    awaitingApprovalCount,
    awaitingClarificationCount,
    summary: parts.length ? parts.join(' · ') : 'No actions executed.',
    updatedRefs,
  };
}
