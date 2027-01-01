import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  fmtPx,
  inferDecimalsFromSymbol,
  instOf,
  INSTRUMENTS,
  MarketDataAdapter,
} from '../engine/marketData';
import { buildAlertDraftProposalFromPrompt, type InstitutionalAlert } from '../engine/alerts';
import type { AlertEngineManager } from '../engine/alerts/manager';
import type { DockableModuleId, DockLocation } from '../engine/docking/dockingManager';
import type { WatchlistRecord } from '../engine/scanner/types';
import type { ReplayInspectionSnapshot } from '../engine/replay/types';
import { applyTemplateToChart } from '../engine/templates';
import type { ChartTemplateRecord } from '../types/mevo';
import {
  executeManageAlertAction,
  executeManageWorkspaceSettingsAction,
} from '../engine/ai/terminalToolExecutor';
import { IND_CATALOG } from '../engine/indicators';
import {
  type AiConversationRefs,
  buildStructureTelemetryForAi,
  type ChatModuleTarget,
  type ChatOverlayKey,
  doesActionRequireApproval,
  type MevoChatAction,
  type ReplayCommand,
  validateMevoChatAction,
} from '../engine/ai/chatActions';
import {
  type ActionExecutionAdapters,
  type ActionExecutionItem,
  type ActionExecutionOrigin,
  executeValidatedActionBatch,
  type LocalFollowUpToken,
  type OverlayStateSnapshot,
} from '../engine/ai/actionExecutor';
import {
  createActionLedgerEntry,
  createEmptyConversationMemory,
  extractActionFingerprint,
  hydrateConversationsFromStorage,
  normalizeConversationMemory,
  reconcileChartRefsAgainstChart,
  recordExecutionInMemory,
  resolveFollowUpWithMemory,
  saveConversationsToStorage,
} from '../engine/ai/conversationMemory';
import {
  deriveDialogueStateFromConversation,
  formatDialogueStateForContext,
  resolveContextualFollowUp,
  selectRelevantHistoryMessages,
} from '../engine/ai/dialogueContext';
import {
  ApprovalLifecycleController,
  applyExecutedApprovalResultIfStillPending,
  executeApprovedActionWithLifecycle,
  markActionResultCancelled,
} from '../engine/ai/approvalLifecycle';
import type { VerifiedExecutionCapability } from '../engine/ai/clarificationCapability';
import {
  verifyClarificationGrantWithServer,
  verifyExecutionGrantWithServer,
} from '../engine/ai/clarificationClient';
import { runIterativeAiTurn } from '../engine/ai/iterativeOrchestrator';
import {
  authorizeChartActionExecution,
  deriveClarificationResolutionAuthorization,
} from '../engine/ai/skills/permissions';
import { describeAuditorChallenge } from '../engine/ai/skills/collaboration';
import {
  buildRuntimeCapabilityReadinessSnapshot,
  formatExecutionStateLabel,
  formatValidationStatusLabel,
} from '../engine/ai/skills/readiness';
import {
  MevoActionInlineCard,
  MevoScriptInlineCard,
  MevoStrategyInlineCard,
} from './ai/MevoAiStudioCards';
import {
  buildChartEvidenceSnapshot,
  type ChartEvidenceSnapshot,
} from '../engine/ai/chartEvidenceSnapshot';
import { createActiveRequestTracker } from '../engine/ai/staleEvidenceGuard';
import {
  createBoundedSnapshotCache,
  recordAcceptedTurnSnapshot,
} from '../engine/ai/conversationalGrounding';
import { runQuantAnalysis } from '../engine/quant/agents';
import type {
  ActionLedgerEntry,
  AdapterMeta,
  AiActionAuthorizationContext,
  AiActionResultRecord,
  AiAttachment,
  AiConversation,
  AiMessage,
  Bar,
  ChartConfig,
  ChartType,
  ConnectedAiModel,
  ConversationMemoryRecord,
  DrawingObject,
  DrawingTool,
  IndicatorConfig,
  MarketType,
  PendingClarification,
  RightTab,
  Timeframe,
} from '../types/mevo';

interface MevoAiDrawerProps {
  open: boolean;
  minimized: boolean;
  chart: ChartConfig;
  bars: Bar[];
  adapter: MarketDataAdapter;
  rightTab: RightTab;
  showVP?: boolean;
  showSessions?: boolean;
  showDrawings?: boolean;
  externalPrompt: string | null;
  onConsumeExternalPrompt: () => void;
  onClose: () => void;
  onMinimize: () => void;
  onRestore: () => void;
  onJumpSymbol: (sym: string) => void;
  onApproveAlert: (sym: string, price: number) => void;
  onApproveStructuredAlert?: (alert: InstitutionalAlert) => void;
  onOpenAlertBuilderDraft?: (alert: InstitutionalAlert) => void;
  onToast: (msg: string) => void;
  onOpenScriptStudio?: (scriptSource?: string) => void;
  onApplyScriptToChart?: (cfg: IndicatorConfig) => void;
  onAddIndicator?: (
    indicatorId: string,
    opts?: { period?: number; color?: string; width?: number; uid?: string }
  ) => void;
  onUpdateIndicator?: (uid: string, patch: Partial<IndicatorConfig>) => void;
  onToggleIndicator?: (indicatorIdOrUid: string, visible?: boolean) => void;
  onRemoveIndicator?: (indicatorIdOrUid: string) => void;
  onSetOverlay?: (overlay: ChatOverlayKey, enabled?: boolean) => void;
  onAddDrawing?: (drawing: DrawingObject) => void;
  onUpdateDrawingById?: (drawingId: number, patch: Partial<DrawingObject>) => void;
  onRemoveDrawing?: (target: { drawingId?: number; tool?: DrawingTool; name?: string }) => boolean | void;
  onDeleteLastDrawing?: (tool?: DrawingTool) => void;
  onClearDrawings?: (tool?: DrawingTool) => void;
  onChangeTf?: (tf: Timeframe) => void;
  onChangeChartType?: (type: ChartType) => void;
  onControlReplay?: (
    command: ReplayCommand,
    opts?: { timestampMs?: number; speedMs?: number; stepBars?: number }
  ) => boolean | { ok: boolean; message?: string } | void;
  onOpenModule?: (module: ChatModuleTarget) => void;
  getAlertManager?: () => AlertEngineManager | null;
  onApplyTemplateById?: (templateId: string) => { ok: boolean; message: string; template?: ChartTemplateRecord };
  onSwitchWorkspaceById?: (workspaceId: string) => { ok: boolean; message: string };
  onSetDockLocation?: (moduleId: DockableModuleId, loc: DockLocation) => { ok: boolean; message: string };
  getWatchlists?: () => WatchlistRecord[];
  getFavorites?: () => string[];
  getReplaySnapshot?: () => ReplayInspectionSnapshot | null;
  replayContextSummary?: string;
  journalContextSummary?: string;
  intelligenceContextSummary?: string;
  onOpenIntelligence?: () => void;
  onOpenKnowledgeCentre?: (entryId?: string | null) => void;
}

function isExplicitAlertPrompt(q: string): boolean {
  return (
    /\b(create|set|add|make|send|propose)\b.*\b(alert|notification|reminder)\b/i.test(q) ||
    /\b(alert me|notify me|ping me|warn me)\b/i.test(q)
  );
}

function actionFingerprint(action: Record<string, unknown>): string {
  return extractActionFingerprint(action);
}

function formatInlineMarkdown(line: string, keyPrefix: string): React.ReactNode {
  const tokens = line.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`]+`)/g);
  const nodes: React.ReactNode[] = [];
  let offset = 0;
  let seq = 0;
  for (const part of tokens) {
    if (!part) continue;
    const k = `${keyPrefix}_${offset}_${seq++}`;
    offset += part.length;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      nodes.push(<strong key={k}>{part.slice(2, -2)}</strong>);
    } else if (part.startsWith('*') && part.endsWith('*') && !part.startsWith('**') && part.length > 2) {
      nodes.push(<em key={k}>{part.slice(1, -1)}</em>);
    } else if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      nodes.push(
        <code key={k} className="mai-inline-code">
          {part.slice(1, -1)}
        </code>
      );
    } else {
      nodes.push(<React.Fragment key={k}>{part}</React.Fragment>);
    }
  }
  return nodes;
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') || !trimmed.includes('-')) return false;
  const cells = trimmed.replace(/^\|/, '').replace(/\|$/, '').split('|');
  return cells.length >= 2 && cells.every((c) => /^:?-+:?$/.test(c.trim()));
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function formatMessageText(text: string): React.ReactNode {
  const lines = text.split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      blocks.push(<hr key={`hr_${i}`} />);
      i += 1;
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = formatInlineMarkdown(headingMatch[2], `h_${i}`);
      if (level === 1) blocks.push(<h1 key={`h_${i}`}>{content}</h1>);
      else if (level === 2) blocks.push(<h2 key={`h_${i}`}>{content}</h2>);
      else blocks.push(<h3 key={`h_${i}`}>{content}</h3>);
      i += 1;
      continue;
    }

    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1])
    ) {
      const start = i;
      const headers = splitTableRow(lines[i]);
      const headerEntries = headers.map((text, idx) => ({ id: `th_${start}_${idx}_${text.slice(0, 12)}`, text }));
      i += 2;
      const rows: { id: string; cells: { id: string; text: string }[] }[] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        const lineNum = i;
        const parsed = splitTableRow(lines[lineNum]);
        rows.push({
          id: `tr_${lineNum}`,
          cells: headerEntries.map((hdr, ci) => ({
            id: `td_${lineNum}_${hdr.id}`,
            text: parsed[ci] ?? '',
          })),
        });
        i += 1;
      }
      blocks.push(
        <div key={`tbl_${start}`} className="mai-prose-table-wrap">
          <table>
            <thead>
              <tr>
                {headerEntries.map((hdr) => (
                  <th key={hdr.id}>{formatInlineMarkdown(hdr.text, hdr.id)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  {row.cells.map((cell) => (
                    <td key={cell.id}>
                      {formatInlineMarkdown(cell.text, cell.id)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    if (trimmed.startsWith('> ')) {
      const start = i;
      const quoteLines: { id: string; text: string }[] = [];
      while (i < lines.length && lines[i].trim().startsWith('> ')) {
        quoteLines.push({ id: `bq_${i}`, text: lines[i].trim().slice(2) });
        i += 1;
      }
      blocks.push(
        <blockquote key={`bq_${start}`}>
          {quoteLines.map((ql, qi) => (
            <React.Fragment key={ql.id}>
              {formatInlineMarkdown(ql.text, ql.id)}
              {qi < quoteLines.length - 1 && <br />}
            </React.Fragment>
          ))}
        </blockquote>
      );
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      const start = i;
      const items: { id: string; text: string }[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push({ id: `ul_${i}`, text: lines[i].trim().replace(/^[-*]\s+/, '') });
        i += 1;
      }
      blocks.push(
        <ul key={`ul_${start}`}>
          {items.map((item) => (
            <li key={item.id}>{formatInlineMarkdown(item.text, item.id)}</li>
          ))}
        </ul>
      );
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const start = i;
      const items: { id: string; text: string }[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push({ id: `ol_${i}`, text: lines[i].trim().replace(/^\d+\.\s+/, '') });
        i += 1;
      }
      blocks.push(
        <ol key={`ol_${start}`}>
          {items.map((item) => (
            <li key={item.id}>{formatInlineMarkdown(item.text, item.id)}</li>
          ))}
        </ol>
      );
      continue;
    }

    const start = i;
    const paraLines: { id: string; text: string }[] = [];
    while (i < lines.length) {
      const cur = lines[i].trim();
      if (
        !cur ||
        /^(#{1,3})\s+/.test(cur) ||
        /^(-{3,}|\*{3,})$/.test(cur) ||
        cur.startsWith('> ') ||
        /^[-*]\s+/.test(cur) ||
        /^\d+\.\s+/.test(cur) ||
        (cur.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push({ id: `p_${i}`, text: lines[i] });
      i += 1;
    }
    blocks.push(
      <p key={`p_${start}`}>
        {paraLines.map((pl, pi) => (
          <React.Fragment key={pl.id}>
            {formatInlineMarkdown(pl.text, pl.id)}
            {pi < paraLines.length - 1 && <br />}
          </React.Fragment>
        ))}
      </p>
    );
  }

  return blocks.length > 0 ? blocks : <p>{text}</p>;
}

interface MessageRenderContext {
  msgId: string;
  bars: Bar[];
  chart: ChartConfig;
  marketType: MarketType;
  meta?: AdapterMeta;
  appliedActionKeys: Record<string, boolean>;
  actionResultsByKey?: Record<string, AiActionResultRecord>;
  onOpenScriptStudio?: (code: string) => void;
  onApplyScriptToChart?: (cfg: IndicatorConfig) => void;
  onOpenModule?: (module: ChatModuleTarget) => void;
  onExecuteAction: (action: MevoChatAction, actionKey: string, approved?: boolean) => void;
  onExecuteAllActions: (actions: Array<{ action: MevoChatAction; key: string }>, approved?: boolean) => void;
  onFixWithAi?: (prompt: string) => void;
  onToast?: (msg: string) => void;
}

function formatMessageContent(text: string, ctx: MessageRenderContext): React.ReactNode {
  if (!text.includes('```')) {
    return formatMessageText(text);
  }

  const codeBlockRegex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let blockSeq = 0;
  const elements: React.ReactNode[] = [];
  for (let match = codeBlockRegex.exec(text); match !== null; match = codeBlockRegex.exec(text)) {
    if (match.index > lastIndex) {
      const regularText = text.substring(lastIndex, match.index);
      elements.push(
        <React.Fragment key={`txt-${lastIndex}`}>{formatMessageText(regularText)}</React.Fragment>
      );
    }
    const lang = match[1]?.toLowerCase() || '';
    const code = match[2];
    const seq = blockSeq++;
    const isMevoAction = lang === 'mevo-action';
    const isMevoStrategy = lang === 'mevo-strategy';
    const isMevoScript =
      !isMevoAction &&
      !isMevoStrategy &&
      lang !== 'mevo-alert' &&
      lang !== 'mevo-scan' &&
      (lang === 'mevoscript' ||
        lang === 'pine' ||
        lang === 'pinescript' ||
        code.includes('//@version=1') ||
        /^\s*indicator\s*\(/m.test(code));

    if (isMevoAction) {
      const cardId = `${ctx.msgId}_act_${seq}`;
      elements.push(
        <MevoActionInlineCard
          key={cardId}
          cardId={cardId}
          rawJson={code}
          appliedKeys={ctx.appliedActionKeys}
          actionResults={ctx.actionResultsByKey}
          onExecuteAction={ctx.onExecuteAction}
          onExecuteAll={ctx.onExecuteAllActions}
        />
      );
    } else if (isMevoStrategy) {
      elements.push(
        <MevoStrategyInlineCard
          key={`${ctx.msgId}_strat_${seq}`}
          rawJson={code}
          bars={ctx.bars}
          chart={ctx.chart}
          marketType={ctx.marketType}
          meta={ctx.meta}
          onOpenQuantLab={ctx.onOpenModule ? () => ctx.onOpenModule?.('quant_lab') : undefined}
          onToast={ctx.onToast}
        />
      );
    } else if (isMevoScript) {
      elements.push(
        <MevoScriptInlineCard
          key={`${ctx.msgId}_scr_${seq}`}
          code={code}
          onApplyScriptToChart={ctx.onApplyScriptToChart}
          onOpenScriptStudio={ctx.onOpenScriptStudio}
          onFixWithAi={ctx.onFixWithAi}
          onToast={ctx.onToast}
        />
      );
    } else {
      elements.push(
        <div
          key={`code-${match.index}-${seq}`}
          className="mai-code-block"
        >
          <div className="mai-code-hdr">
            <span>{lang || 'code'}</span>
            <button
              type="button"
              className="mai-code-copy"
              onClick={() => {
                try {
                  navigator.clipboard?.writeText(code);
                  ctx.onToast?.('Code copied to clipboard');
                } catch {
                  // ignore
                }
              }}
            >
              Copy
            </button>
          </div>
          <pre className="mai-code-pre">
            <code>{code}</code>
          </pre>
        </div>
      );
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    elements.push(
      <React.Fragment key={`txt-${lastIndex}`}>{formatMessageText(text.substring(lastIndex))}</React.Fragment>
    );
  }

  return elements.length > 0 ? elements : formatMessageText(text);
}

export const MevoAiDrawer: React.FC<MevoAiDrawerProps> = ({
  open,
  minimized,
  chart,
  bars,
  adapter,
  rightTab,
  showVP,
  showSessions,
  showDrawings,
  externalPrompt,
  onConsumeExternalPrompt,
  onClose,
  onMinimize,
  onRestore,
  onJumpSymbol,
  onApproveAlert,
  onApproveStructuredAlert,
  onOpenAlertBuilderDraft,
  onToast,
  onOpenScriptStudio,
  onApplyScriptToChart,
  onAddIndicator,
  onUpdateIndicator,
  onToggleIndicator,
  onRemoveIndicator,
  onSetOverlay,
  onAddDrawing,
  onUpdateDrawingById,
  onRemoveDrawing,
  onDeleteLastDrawing,
  onClearDrawings,
  onChangeTf,
  onChangeChartType,
  onControlReplay,
  onOpenModule,
  getAlertManager,
  onApplyTemplateById,
  onSwitchWorkspaceById,
  onSetDockLocation,
  getWatchlists,
  getFavorites,
  getReplaySnapshot,
  replayContextSummary,
  journalContextSummary,
  intelligenceContextSummary,
  onOpenIntelligence,
  onOpenKnowledgeCentre,
}) => {
  void minimized;
  void onRestore;
  const [streaming, setStreaming] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [expandedWorkedIds, setExpandedWorkedIds] = useState<Record<string, boolean>>({});
  const [expandedAuditIds, setExpandedAuditIds] = useState<Record<string, boolean>>({});
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [histSearch, setHistSearch] = useState('');
  const [editingHistId, setEditingHistId] = useState<string | null>(null);
  const [editHistTitle, setEditHistTitle] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [attachment, setAttachment] = useState<AiAttachment | null>(null);
  const [inputVal, setInputVal] = useState('');
  const [showMoreChips, setShowMoreChips] = useState(false);
  const [modeOpen, setModeOpen] = useState(false);
  const [connectedModels, setConnectedModels] = useState<ConnectedAiModel[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [selectedModelId, setSelectedModelId] = useState<string>(() => {
    try {
      return localStorage.getItem('mevo_ai_model') || 'auto';
    } catch {
      return 'auto';
    }
  });
  const [autoApply, setAutoApply] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('mevo_ai_auto_apply');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [appliedActionKeys, setAppliedActionKeys] = useState<Record<string, boolean>>({});
  const [actionResultsByKey, setActionResultsByKey] = useState<Record<string, AiActionResultRecord>>({});
  const recentRefsRef = useRef<AiConversationRefs>({});
  const liveChartRef = useRef<ChartConfig>(chart);
  const liveBarsRef = useRef<Bar[]>(bars);
  const liveOverlaysRef = useRef<OverlayStateSnapshot>({ showVP, showSessions, showDrawings });
  const activeRequestTrackerRef = useRef(createActiveRequestTracker());
  const lastSnapshotByConvRef = useRef(createBoundedSnapshotCache(12));
  const [listening, setListening] = useState(false);

  const [conversations, setConversations] = useState<AiConversation[]>(() => {
    try {
      return hydrateConversationsFromStorage(
        localStorage.getItem('mevo_ai_convs'),
        chart.symbol,
        chart.tf
      );
    } catch {
      return hydrateConversationsFromStorage(null, chart.symbol, chart.tf);
    }
  });
  const [activeConvId, setActiveConvId] = useState<string | null>(() => conversations[0]?.id || null);
  const approvalControllerRef = useRef<ApprovalLifecycleController>(
    new ApprovalLifecycleController()
  );
  const [, setApprovalUiTick] = useState(0);
  const conversationsRef = useRef<AiConversation[]>(conversations);
  const activeConvIdRef = useRef<string | null>(activeConvId);
  conversationsRef.current = conversations;
  activeConvIdRef.current = activeConvId;

  useEffect(() => {
    const controller = approvalControllerRef.current;
    const unsubscribe = controller.subscribe(() => {
      setApprovalUiTick((tick) => tick + 1);
    });
    return () => {
      unsubscribe();
      controller.invalidateAllExcept(null);
    };
  }, []);

  useEffect(() => {
    activeConvIdRef.current = activeConvId;
    approvalControllerRef.current.invalidateAllExcept(activeConvId);
  }, [activeConvId]);

  const deleteMessage = (msgId: string) => {
    if (!activeConv) return;
    const targetConvId = activeConv.id;
    approvalControllerRef.current.invalidateMessage(targetConvId, msgId);
    conversationsRef.current = conversationsRef.current.map((c) =>
      c.id === targetConvId
        ? { ...c, messages: c.messages.filter((m) => m.id !== msgId) }
        : c
    );
    setConversations((prev) =>
      prev.map((c) =>
        c.id === targetConvId
          ? { ...c, messages: c.messages.filter((m) => m.id !== msgId) }
          : c
      )
    );
  };

  const clearCurrentChat = () => {
    if (!activeConv) return;
    const targetConvId = activeConv.id;
    approvalControllerRef.current.invalidateConversation(targetConvId);
    pendingClarificationRef.current = null;
    recentRefsRef.current = {};
    voiceUsedForInputRef.current = false;
    conversationsRef.current = conversationsRef.current.map((c) =>
      c.id === targetConvId
        ? {
            ...c,
            messages: [],
            memory: createEmptyConversationMemory(c.id, { symbol: chart.symbol, tf: chart.tf }),
          }
        : c
    );
    setConversations((prev) =>
      prev.map((c) =>
        c.id === targetConvId
          ? {
              ...c,
              messages: [],
              memory: createEmptyConversationMemory(c.id, { symbol: chart.symbol, tf: chart.tf }),
            }
          : c
      )
    );
  };

  const pendingClarificationRef = useRef<PendingClarification | null>(null);
  const voiceUsedForInputRef = useRef<boolean>(false);
  const recognitionRef = useRef<{ stop?: () => void; abort?: () => void } | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const msgEndRef = useRef<HTMLDivElement>(null);
  const bodyScrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const modeAnchorRef = useRef<HTMLDivElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.abort?.();
      } catch {
        // ignore cleanup error
      }
      recognitionRef.current = null;
    };
  }, []);

  const activeConv = conversations.find((c) => c.id === activeConvId) || conversations[0];
  const lastClarificationConvIdRef = useRef<string | null>(activeConvId);
  if (lastClarificationConvIdRef.current !== activeConvId) {
    lastClarificationConvIdRef.current = activeConvId;
    const restoredMem = activeConv ? normalizeConversationMemory(activeConv, chart) : null;
    pendingClarificationRef.current = restoredMem?.pendingClarification ?? null;
    recentRefsRef.current = restoredMem ? { ...restoredMem.chartRefs } : {};
  }
  useEffect(() => {
    if (!activeConv) return;
    const restoredMem = normalizeConversationMemory(activeConv, liveChartRef.current);
    pendingClarificationRef.current = restoredMem.pendingClarification;
    recentRefsRef.current = { ...restoredMem.chartRefs };
  }, [activeConv]);

  const fetchConnectedModels = useCallback(async (refresh = false) => {
    setModelsLoading(true);
    try {
      const res = await fetch(`/api/ai/models${refresh ? '?refresh=1' : ''}`);
      const data = (await res.json()) as {
        models?: ConnectedAiModel[];
        error?: string | null;
      };
      const list = Array.isArray(data.models) ? data.models.filter((m) => m.connected) : [];
      setConnectedModels(list);
      setModelsError(data.error || null);
      setSelectedModelId((prev) => {
        if (prev === 'auto') return 'auto';
        return list.some((m) => m.id === prev) ? prev : 'auto';
      });
    } catch {
      setConnectedModels([]);
      setModelsError('Unable to reach AI model registry on server.');
    } finally {
      setModelsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void fetchConnectedModels(false);
    }
  }, [open, fetchConnectedModels]);

  useEffect(() => {
    if (!streaming) return;
    setNowTick(Date.now());
    const id = window.setInterval(() => setNowTick(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [streaming]);

  useEffect(() => {
    try {
      localStorage.setItem('mevo_ai_model', selectedModelId);
    } catch {
      // ignore
    }
  }, [selectedModelId]);

  useEffect(() => {
    if (!modeOpen) return;
    const onDown = (e: MouseEvent) => {
      if (modeAnchorRef.current && !modeAnchorRef.current.contains(e.target as Node)) {
        setModeOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [modeOpen]);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [moreMenuOpen]);

  useEffect(() => {
    saveConversationsToStorage(conversations);
  }, [conversations]);

  const handleBodyScroll = useCallback(() => {
    const el = bodyScrollRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollDown(distFromBottom > 64);
  }, []);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    msgEndRef.current?.scrollIntoView({ behavior });
  }, []);

  useEffect(() => {
    void activeConv?.messages.length;
    void streaming;
    msgEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeConv?.messages.length, streaming]);

  const stopStream = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setStreaming(false);
    if (!activeConv) return;
    const endedAt = Date.now();
    setConversations((prev) =>
      prev.map((c) => {
        if (c.id !== activeConv.id) return c;
        const msgs = c.messages.map((m, idx) =>
          idx === c.messages.length - 1 && m.streaming
            ? {
                ...m,
                streaming: false,
                toolUsed: null,
                workedMs: m.startedAtMs ? Math.max(0, endedAt - m.startedAtMs) : m.workedMs,
                status: 'interrupted' as const,
              }
            : m
        );
        return { ...c, messages: msgs };
      })
    );
  };

  useEffect(() => {
    try {
      localStorage.setItem('mevo_ai_auto_apply', String(autoApply));
    } catch {
      // ignore
    }
  }, [autoApply]);

  useEffect(() => {
    liveChartRef.current = chart;
  }, [chart]);

  useEffect(() => {
    liveBarsRef.current = bars;
  }, [bars]);

  useEffect(() => {
    liveOverlaysRef.current = { showVP, showSessions, showDrawings };
  }, [showVP, showSessions, showDrawings]);

  const activeMeta = useMemo(
    () =>
      adapter.getMeta(
        chart.symbol,
        chart.tf,
        chart.marketType,
        chart.seriesType,
        chart.contractType,
        chart.pair
      ),
    [adapter, chart.symbol, chart.tf, chart.marketType, chart.seriesType, chart.contractType, chart.pair]
  );
  const liveMetaRef = useRef<AdapterMeta>(activeMeta);
  liveMetaRef.current = activeMeta;
  useEffect(() => {
    liveMetaRef.current = activeMeta;
  }, [activeMeta]);

  const activeMarketType: MarketType = adapter.getEffectiveMarket(chart.marketType);

  const runActionBatchVerified = useCallback(
    (
      items: ActionExecutionItem[],
      opts?: {
        approvedIds?: ReadonlySet<string>;
        autoApplyMode?: boolean;
        silent?: boolean;
        authorizationContext?: AiActionAuthorizationContext | null;
        enforceAuthorization?: boolean;
        origin?: ActionExecutionOrigin;
        localFollowUpToken?: LocalFollowUpToken | null;
        executionCapability?: VerifiedExecutionCapability | null;
      }
    ) => {
      if (!items.length) return null;

      // Build synchronous shadow-updating adapters so sequential actions
      // in the same batch verify against live mutated state immediately.
      const adapters: ActionExecutionAdapters = {
        addIndicator: onAddIndicator
          ? (indId, indOpts) => {
              const meta = IND_CATALOG.find((x) => x.id === indId);
              if (!meta) return;
              const shadowUid = indOpts?.uid || `i_ai_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
              onAddIndicator(indId, { ...indOpts, uid: shadowUid });
              const shadow: IndicatorConfig = {
                uid: shadowUid,
                id: indId,
                period: indOpts?.period ?? meta.period ?? 14,
                color: indOpts?.color ?? meta.color ?? '#2EC4B6',
                width: indOpts?.width ?? 1.5,
                visible: true,
              };
              liveChartRef.current = {
                ...liveChartRef.current,
                indicators: [...liveChartRef.current.indicators, shadow],
              };
            }
          : undefined,
        updateIndicator: onUpdateIndicator
          ? (uid, patch) => {
              onUpdateIndicator(uid, patch);
              liveChartRef.current = {
                ...liveChartRef.current,
                indicators: liveChartRef.current.indicators.map((ind) =>
                  ind.uid === uid ? { ...ind, ...patch } : ind
                ),
              };
            }
          : undefined,
        toggleIndicator: onToggleIndicator
          ? (idOrUid, visible) => {
              onToggleIndicator(idOrUid, visible);
              liveChartRef.current = {
                ...liveChartRef.current,
                indicators: liveChartRef.current.indicators.map((ind) =>
                  ind.uid === idOrUid || ind.id === idOrUid
                    ? { ...ind, visible: visible !== undefined ? visible : !ind.visible }
                    : ind
                ),
              };
            }
          : undefined,
        removeIndicator: onRemoveIndicator
          ? (idOrUid) => {
              onRemoveIndicator(idOrUid);
              liveChartRef.current = {
                ...liveChartRef.current,
                indicators:
                  idOrUid === 'all'
                    ? []
                    : liveChartRef.current.indicators.filter((ind) => ind.uid !== idOrUid && ind.id !== idOrUid),
              };
            }
          : undefined,
        setOverlay: onSetOverlay
          ? (overlay, enabled) => {
              onSetOverlay(overlay, enabled);
              const curOv = liveOverlaysRef.current;
              const curChart = liveChartRef.current;
              if (overlay === 'vp') {
                liveOverlaysRef.current = { ...curOv, showVP: enabled ?? !curOv.showVP };
              } else if (overlay === 'sessions') {
                liveOverlaysRef.current = { ...curOv, showSessions: enabled ?? !curOv.showSessions };
              } else if (overlay === 'drawings') {
                liveOverlaysRef.current = { ...curOv, showDrawings: enabled ?? curOv.showDrawings === false };
              } else if (overlay === 'events') {
                liveOverlaysRef.current = { ...curOv, showEvents: enabled ?? !curOv.showEvents };
              } else if (overlay === 'footprint') {
                liveChartRef.current = { ...curChart, showFootprint: enabled ?? !curChart.showFootprint };
              } else if (overlay === 'logScale') {
                liveChartRef.current = { ...curChart, logScale: enabled ?? !curChart.logScale };
              } else if (overlay === 'autoScale') {
                liveChartRef.current = { ...curChart, autoScale: enabled ?? curChart.autoScale === false };
              }
            }
          : undefined,
        addDrawing: onAddDrawing
          ? (drawing) => {
              onAddDrawing(drawing);
              liveChartRef.current = {
                ...liveChartRef.current,
                drawings: [...liveChartRef.current.drawings, drawing],
              };
            }
          : undefined,
        modifyDrawing: onUpdateDrawingById
          ? (drawingId, patch) => {
              const cur = liveChartRef.current;
              const exists = cur.drawings.some((d) => d.id === drawingId);
              if (!exists) return false;
              onUpdateDrawingById(drawingId, patch);
              liveChartRef.current = {
                ...cur,
                drawings: cur.drawings.map((d) => (d.id === drawingId ? { ...d, ...patch } : d)),
              };
              return true;
            }
          : undefined,
        removeDrawing: onRemoveDrawing
          ? (target) => {
              const cur = liveChartRef.current;
              let match =
                target.drawingId !== undefined
                  ? cur.drawings.find((d) => d.id === target.drawingId)
                  : undefined;
              if (!match && target.name) {
                const nq = target.name.toLowerCase();
                match = [...cur.drawings]
                  .reverse()
                  .find((d) => (d.name || d.text || '').toLowerCase().includes(nq));
              }
              if (!match && target.tool) {
                match = [...cur.drawings].reverse().find((d) => d.tool === target.tool);
              }
              if (!match && target.drawingId === undefined && !target.name && !target.tool) {
                match = cur.drawings[cur.drawings.length - 1];
              }
              const ok = onRemoveDrawing(target);
              if (ok !== false && match) {
                liveChartRef.current = {
                  ...cur,
                  drawings: cur.drawings.filter((d) => d.id !== match.id),
                };
              }
              return ok;
            }
          : undefined,
        deleteLastDrawing: onDeleteLastDrawing
          ? (tool) => {
              onDeleteLastDrawing(tool);
              const cur = liveChartRef.current;
              const match = [...cur.drawings].reverse().find((d) => !tool || d.tool === tool);
              if (match) {
                liveChartRef.current = {
                  ...cur,
                  drawings: cur.drawings.filter((d) => d.id !== match.id),
                };
              }
            }
          : undefined,
        clearDrawings: onClearDrawings
          ? (tool) => {
              onClearDrawings(tool);
              liveChartRef.current = {
                ...liveChartRef.current,
                drawings: tool ? liveChartRef.current.drawings.filter((d) => d.tool !== tool) : [],
              };
            }
          : undefined,
        changeSymbol: (sym) => {
          onJumpSymbol(sym);
          liveChartRef.current = { ...liveChartRef.current, symbol: sym };
        },
        changeTimeframe: onChangeTf
          ? (tf) => {
              onChangeTf(tf);
              liveChartRef.current = { ...liveChartRef.current, tf };
            }
          : undefined,
        changeChartType: onChangeChartType
          ? (t) => {
              onChangeChartType(t);
              liveChartRef.current = { ...liveChartRef.current, type: t };
            }
          : undefined,
        controlReplay: onControlReplay,
        openModule: onOpenModule,
        manageAlert: (alertAction) => {
          const curChart = liveChartRef.current;
          return executeManageAlertAction(
            alertAction,
            {
              symbol: curChart.symbol,
              tf: curChart.tf,
              marketType: curChart.marketType,
            },
            getAlertManager?.() ?? null
          );
        },
        manageWorkspaceSettings: (wsAction) =>
          executeManageWorkspaceSettingsAction(
            {
              operation: wsAction.operation,
              dockModule: wsAction.dockModule as DockableModuleId | undefined,
              dockLocation: wsAction.dockLocation,
              workspaceId: wsAction.workspaceId,
              templateId: wsAction.templateId,
            },
            {
              setDockLocation: onSetDockLocation,
              switchWorkspace: onSwitchWorkspaceById,
              applyTemplate: onApplyTemplateById
                ? (templateId) => {
                    const res = onApplyTemplateById(templateId);
                    if (res.ok && res.template) {
                      liveChartRef.current = applyTemplateToChart(liveChartRef.current, res.template);
                      liveOverlaysRef.current = {
                        ...liveOverlaysRef.current,
                        showVP: res.template.showVP,
                        showSessions: res.template.showSessions,
                        showDrawings: res.template.showDrawings,
                      };
                    }
                    return { ok: res.ok, message: res.message };
                  }
                : undefined,
            }
          ),
      };

      const batch = executeValidatedActionBatch(
        items,
        {
          getChart: () => liveChartRef.current,
          getBars: () => liveBarsRef.current,
          getOverlays: () => liveOverlaysRef.current,
          recentRefs: recentRefsRef.current,
          autoApply: opts?.autoApplyMode ?? false,
          approvedIds: opts?.approvedIds,
          authorizationContext: opts?.authorizationContext,
          enforceAuthorization: opts?.enforceAuthorization,
          origin:
            opts?.origin ??
            (opts?.enforceAuthorization || opts?.authorizationContext ? 'ai_model' : undefined),
          ...(opts?.localFollowUpToken !== undefined
            ? { localFollowUpToken: opts.localFollowUpToken }
            : {}),
          ...(opts?.executionCapability !== undefined
            ? { executionCapability: opts.executionCapability }
            : {}),
        },
        adapters
      );

      recentRefsRef.current = batch.updatedRefs;

      const appliedPatch: Record<string, boolean> = {};
      const resultPatch: Record<string, AiActionResultRecord> = {};
      for (const r of batch.results) {
        resultPatch[r.id] = r;
        if (r.status === 'applied') appliedPatch[r.id] = true;
      }
      setActionResultsByKey((prev) => ({ ...prev, ...resultPatch }));
      if (Object.keys(appliedPatch).length > 0) {
        setAppliedActionKeys((prev) => ({ ...prev, ...appliedPatch }));
      }
      if (!opts?.silent) {
        if (batch.results.length === 1) {
          onToast(batch.results[0].message);
        } else {
          onToast(`Chart actions: ${batch.summary}`);
        }
      }
      return batch;
    },
    [
      getAlertManager,
      onAddDrawing,
      onAddIndicator,
      onApplyTemplateById,
      onChangeChartType,
      onChangeTf,
      onClearDrawings,
      onControlReplay,
      onDeleteLastDrawing,
      onJumpSymbol,
      onOpenModule,
      onRemoveDrawing,
      onRemoveIndicator,
      onSetDockLocation,
      onSetOverlay,
      onSwitchWorkspaceById,
      onToast,
      onToggleIndicator,
      onUpdateDrawingById,
      onUpdateIndicator,
    ]
  );

  const executeChatAction = useCallback(
    (
      action: MevoChatAction,
      actionKey: string,
      approved = true,
      silent = false,
      authorizationContext?: AiActionAuthorizationContext | null
    ) => {
      const approvedIds = approved ? new Set([actionKey]) : new Set<string>();
      runActionBatchVerified([{ id: actionKey, action }], {
        approvedIds,
        autoApplyMode: false,
        silent,
        authorizationContext,
        enforceAuthorization: true,
        origin: 'ai_model',
      });
    },
    [runActionBatchVerified]
  );

  const executeAllChatActions = useCallback(
    (
      items: Array<{ action: MevoChatAction; key: string }>,
      approved = false,
      authorizationContext?: AiActionAuthorizationContext | null
    ) => {
      if (!items.length) return;
      const approvedIds = approved ? new Set(items.map((i) => i.key)) : new Set<string>();
      runActionBatchVerified(
        items.map((i) => ({ id: i.key, action: i.action })),
        {
          approvedIds,
          autoApplyMode: false,
          silent: false,
          authorizationContext,
          enforceAuthorization: true,
          origin: 'ai_model',
        }
      );
    },
    [runActionBatchVerified]
  );

  const confirmMessageAction = useCallback(
    async (msgId: string, result: AiActionResultRecord) => {
      const targetConvId = activeConvIdRef.current || activeConv?.id || null;
      if (!targetConvId || !result.rawAction) return;
      if (result.status !== 'awaiting_approval') return;

      let pendingCapability: VerifiedExecutionCapability | null = null;
      const outcome = await executeApprovedActionWithLifecycle({
        controller: approvalControllerRef.current,
        conversationId: targetConvId,
        messageId: msgId,
        actionId: result.id,
        expectedRawAction: result.rawAction,
        getSnapshot: () => ({
          activeConversationId: activeConvIdRef.current,
          conversations: conversationsRef.current,
        }),
        beforeExecute: async ({ token, message, rawAction }) => {
          const authCtx = message.actionAuthorization;
          if (!authCtx?.isResolvedClarification) {
            return { ok: true };
          }
          const execCheck = await verifyExecutionGrantWithServer({
            authorizationContext: authCtx,
            action: rawAction as Record<string, unknown>,
            activeConversationId: targetConvId,
            activeChart: liveChartRef.current,
            signal: token.signal,
          });
          if (!execCheck.ok) {
            return { ok: false, message: execCheck.reason };
          }
          pendingCapability = execCheck.executionCapability;
          return { ok: true };
        },
        execute: ({ message, rawAction }) => {
          const cap = pendingCapability;
          pendingCapability = null;
          const batch = runActionBatchVerified([{ id: result.id, raw: rawAction }], {
            approvedIds: new Set([result.id]),
            autoApplyMode: false,
            silent: false,
            authorizationContext: message.actionAuthorization,
            enforceAuthorization: true,
            origin: 'user_confirmed',
            ...(cap ? { executionCapability: cap } : {}),
          });
          if (!batch) return;
          const nextResult = batch.results[0];
          const chartUpdated = batch.appliedCount > 0;
          const withActionReadiness = (
            convs: AiConversation[],
            nextRes: AiActionResultRecord
          ): AiConversation[] =>
            convs.map((c) => {
              if (c.id !== targetConvId) return c;
              return {
                ...c,
                messages: c.messages.map((msg) => {
                  if (msg.id !== msgId) return msg;
                  if (!msg.capabilityReadiness && !msg.skillPlan) return msg;
                  const canonicalTool =
                    authorizeChartActionExecution(nextRes.rawAction, null).canonicalTool ||
                    nextRes.label ||
                    'action';
                  const updatedReadiness = buildRuntimeCapabilityReadinessSnapshot({
                    compactPlan: msg.skillPlan,
                    previousSnapshot: msg.capabilityReadiness,
                    toolObservations: [
                      {
                        toolName: canonicalTool,
                        kind: 'action',
                        status:
                          nextRes.status === 'applied'
                            ? 'applied'
                            : nextRes.status === 'partially_applied'
                              ? 'partially_applied'
                              : nextRes.status === 'cancelled'
                                ? 'cancelled'
                                : 'failed',
                        ok: nextRes.status === 'applied',
                        timestampMs: Date.now(),
                      },
                    ],
                  });
                  return updatedReadiness ? { ...msg, capabilityReadiness: updatedReadiness } : msg;
                }),
              };
            });

          conversationsRef.current = withActionReadiness(
            applyExecutedApprovalResultIfStillPending(conversationsRef.current, {
              conversationId: targetConvId,
              messageId: msgId,
              actionId: result.id,
              nextResult,
              chartUpdated,
            }),
            nextResult
          );
          setConversations((prev) =>
            withActionReadiness(
              applyExecutedApprovalResultIfStillPending(prev, {
                conversationId: targetConvId,
                messageId: msgId,
                actionId: result.id,
                nextResult,
                chartUpdated,
              }),
              nextResult
            )
          );
        },
      });

      pendingCapability = null;
      if (outcome.status === 'error') {
        const failedRecord: AiActionResultRecord = {
          id: result.id,
          label: result.label,
          status: 'failed',
          message: outcome.message,
          rawAction: result.rawAction,
        };
        const applyFailReadiness = (convs: AiConversation[]): AiConversation[] =>
          convs.map((c) => {
            if (c.id !== targetConvId) return c;
            return {
              ...c,
              messages: c.messages.map((msg) => {
                if (msg.id !== msgId) return msg;
                if (!msg.capabilityReadiness && !msg.skillPlan) return msg;
                const canonicalTool =
                  authorizeChartActionExecution(failedRecord.rawAction, null).canonicalTool ||
                  failedRecord.label ||
                  'action';
                const updatedReadiness = buildRuntimeCapabilityReadinessSnapshot({
                  compactPlan: msg.skillPlan,
                  previousSnapshot: msg.capabilityReadiness,
                  toolObservations: [
                    {
                      toolName: canonicalTool,
                      kind: 'action',
                      status: 'failed',
                      ok: false,
                      timestampMs: Date.now(),
                    },
                  ],
                });
                return updatedReadiness ? { ...msg, capabilityReadiness: updatedReadiness } : msg;
              }),
            };
          });
        conversationsRef.current = applyFailReadiness(
          applyExecutedApprovalResultIfStillPending(conversationsRef.current, {
            conversationId: targetConvId,
            messageId: msgId,
            actionId: result.id,
            nextResult: failedRecord,
            chartUpdated: false,
          })
        );
        setConversations((prev) =>
          applyFailReadiness(
            applyExecutedApprovalResultIfStillPending(prev, {
              conversationId: targetConvId,
              messageId: msgId,
              actionId: result.id,
              nextResult: failedRecord,
              chartUpdated: false,
            })
          )
        );
      }
    },
    [activeConv?.id, runActionBatchVerified]
  );

  const cancelMessageAction = useCallback(
    (msgId: string, resultId: string) => {
      const targetConvId = activeConvIdRef.current || activeConv?.id || null;
      if (!targetConvId) return;
      approvalControllerRef.current.cancel(targetConvId, msgId, resultId);
      const applyCancelReadiness = (convs: AiConversation[]): AiConversation[] =>
        convs.map((c) => {
          if (c.id !== targetConvId) return c;
          return {
            ...c,
            messages: c.messages.map((msg) => {
              if (msg.id !== msgId) return msg;
              if (!msg.capabilityReadiness && !msg.skillPlan) return msg;
              const targetAction = msg.actionResults?.find((ar) => ar.id === resultId);
              const canonicalTool =
                authorizeChartActionExecution(targetAction?.rawAction, null).canonicalTool ||
                targetAction?.label ||
                'action';
              const updatedReadiness = buildRuntimeCapabilityReadinessSnapshot({
                compactPlan: msg.skillPlan,
                previousSnapshot: msg.capabilityReadiness,
                toolObservations: [
                  {
                    toolName: canonicalTool,
                    kind: 'action',
                    status: 'cancelled',
                    ok: false,
                    timestampMs: Date.now(),
                  },
                ],
              });
              return updatedReadiness ? { ...msg, capabilityReadiness: updatedReadiness } : msg;
            }),
          };
        });
      conversationsRef.current = applyCancelReadiness(
        markActionResultCancelled(
          conversationsRef.current,
          targetConvId,
          msgId,
          resultId
        )
      );
      setConversations((prev) =>
        applyCancelReadiness(
          markActionResultCancelled(prev, targetConvId, msgId, resultId)
        )
      );
    },
    [activeConv?.id]
  );

  const getConversationMemorySnapshot = useCallback(
    (conv: AiConversation): ConversationMemoryRecord => {
      const normalized = normalizeConversationMemory(conv, liveChartRef.current);
      const isCurrentConvRef = lastClarificationConvIdRef.current === conv.id;
      const merged: ConversationMemoryRecord = {
        ...normalized,
        pendingClarification:
          isCurrentConvRef &&
          pendingClarificationRef.current &&
          pendingClarificationRef.current.conversationId === conv.id
            ? pendingClarificationRef.current
            : normalized.pendingClarification,
        chartRefs: isCurrentConvRef
          ? {
              ...normalized.chartRefs,
              ...(recentRefsRef.current.lastIndicatorUid
                ? { lastIndicatorUid: recentRefsRef.current.lastIndicatorUid }
                : {}),
              ...(recentRefsRef.current.lastIndicatorId
                ? { lastIndicatorId: recentRefsRef.current.lastIndicatorId }
                : {}),
              ...(recentRefsRef.current.lastDrawingId !== undefined
                ? { lastDrawingId: recentRefsRef.current.lastDrawingId }
                : {}),
              ...(recentRefsRef.current.lastDrawingTool
                ? { lastDrawingTool: recentRefsRef.current.lastDrawingTool }
                : {}),
            }
          : normalized.chartRefs,
      };
      return reconcileChartRefsAgainstChart(merged, liveChartRef.current);
    },
    []
  );

  const persistConversationMemory = useCallback(
    (convId: string, updater: (prev: ConversationMemoryRecord) => ConversationMemoryRecord) => {
      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== convId) return c;
          const base = normalizeConversationMemory(c, liveChartRef.current);
          const nextMem = updater(base);
          return { ...c, memory: nextMem };
        })
      );
    },
    []
  );

  const buildCurrentEvidenceSnapshot = (): ChartEvidenceSnapshot | null => {
    try {
      const liveOv = liveOverlaysRef.current;
      return buildChartEvidenceSnapshot({
        chart: liveChartRef.current,
        bars: liveBarsRef.current,
        meta: liveMetaRef.current,
        overlays: {
          showVP: liveOv.showVP,
          showSessions: liveOv.showSessions,
          showDrawings: liveOv.showDrawings,
        },
      });
    } catch {
      return null;
    }
  };

  const buildQuantPayload = (memorySnapshot?: ConversationMemoryRecord | null) => {
    const liveChart = liveChartRef.current;
    const liveBars = liveBarsRef.current;
    const liveOv = liveOverlaysRef.current;
    const meta = liveMetaRef.current;
    const report = runQuantAnalysis({ chart: liveChart, bars: liveBars, meta });
    const activeInds =
      liveChart.indicators
        .map((i) =>
          i.scriptName
            ? `${i.scriptName}[custom,uid=${i.uid},p=${i.period || 'auto'},vis=${i.visible}]`
            : `${i.id.toUpperCase()}(${i.period || 'auto'})[uid=${i.uid},vis=${i.visible}]`
        )
        .join(', ') || 'None';
    const structureTelemetry = buildStructureTelemetryForAi(
      liveBars,
      liveChart,
      {
        showVP: liveOv.showVP,
        showSessions: liveOv.showSessions,
        showDrawings: liveOv.showDrawings,
      },
      memorySnapshot ? memorySnapshot.chartRefs : recentRefsRef.current
    );
    const currentConvId = memorySnapshot?.conversationId || activeConvId;
    const pendingCtx =
      memorySnapshot?.pendingClarification &&
      (!memorySnapshot.pendingClarification.conversationId ||
        memorySnapshot.pendingClarification.conversationId === currentConvId)
        ? memorySnapshot.pendingClarification
        : pendingClarificationRef.current &&
            (!pendingClarificationRef.current.conversationId ||
              pendingClarificationRef.current.conversationId === currentConvId)
          ? pendingClarificationRef.current
          : null;
    const pendingClarificationLine = pendingCtx
      ? `\nPendingClarification: op=${pendingCtx.operation}, question="${pendingCtx.question}", params=${JSON.stringify(pendingCtx.pendingParameters || {})}, candidates=[${pendingCtx.candidates
          .map((c, idx) => `${idx + 1}:"${c.name}"(id=${c.id || ''},uid=${c.uid || ''})`)
          .join(', ')}]`
      : '';
    const activeDialogueState =
      memorySnapshot?.dialogueState &&
      memorySnapshot.dialogueState.conversationId === currentConvId
        ? memorySnapshot.dialogueState
        : null;
    const formattedDialogueState = formatDialogueStateForContext(activeDialogueState);
    const dialogueStateLine = formattedDialogueState ? `\n${formattedDialogueState}` : '';

    let chartEvidenceSnapshot: ChartEvidenceSnapshot | undefined;
    try {
      chartEvidenceSnapshot = buildChartEvidenceSnapshot({
        chart: liveChart,
        bars: liveBars,
        meta,
        overlays: {
          showVP: liveOv.showVP,
          showSessions: liveOv.showSessions,
          showDrawings: liveOv.showDrawings,
        },
        quantReport: report,
      });
    } catch {
      chartEvidenceSnapshot = undefined;
    }

    if (!liveBars.length) {
      return {
        report,
        telemetry: `Symbol: ${liveChart.symbol} | Market: ${(liveChart.marketType || meta.marketType || 'spot').toUpperCase()} | Timeframe: ${liveChart.tf} | Chart Mode: ${liveChart.type} | Dock Tab: ${rightTab} | Feed Status: ${meta.status} (NO OHLCV BARS LOADED) | Active Indicators: ${activeInds}\n${structureTelemetry}${pendingClarificationLine}${dialogueStateLine}`,
        ...(chartEvidenceSnapshot ? { chartEvidenceSnapshot } : {}),
      };
    }

    const last = liveBars[liveBars.length - 1];
    const specialistLines = report.specialists.map(
      (s) => `[${s.agent} · ${s.status}]: ${s.findings.join(' ')}`
    );
    const challengesLine = report.validationChallenges.length
      ? `Validation Challenges: ${report.validationChallenges.join(' ; ')}`
      : 'Validation Challenges: None flagged.';

    const batch9Lines: string[] = [];
    if (replayContextSummary) {
      batch9Lines.push(`Replay Context (STRICTLY HISTORICAL / NO LOOK-AHEAD): ${replayContextSummary}`);
    }
    if (journalContextSummary) {
      batch9Lines.push(`Trading Journal Summary: ${journalContextSummary}`);
    }
    if (intelligenceContextSummary) {
      batch9Lines.push(`Institutional Intelligence (Batch 10): ${intelligenceContextSummary}`);
      batch9Lines.push(
        'Batch 10 Evidence Policy: Organize findings across Specialist Roles (Technical, Structure, Order-Flow, Quant, Macro/Fundamental, Risk). Strictly separate: (1) Observed Facts, (2) Calculated Metrics, (3) AI Interpretation (Draft), (4) Unavailable/Stale Evidence, and (5) Uncertain Conclusions. Never fabricate prices, correlations, backtests, or events; never silently activate scripts or execute trades.'
      );
    }
    if (batch9Lines.length > 0 && !intelligenceContextSummary) {
      batch9Lines.push(
        'Integrity Policy: Strictly separate observed historical facts from interpretation, separate actual imported trades from hypothetical replay trades, NEVER fabricate trades or performance metrics, and treat all AI reviews/summaries as drafts until the user accepts them.'
      );
    }

    const statusParts = [
      `L2Depth=${report.dataQuality.liveDepthAvailable ? 'true' : 'false'}`,
      `OrderFlow=${report.dataQuality.orderFlowAvailable ? 'true' : 'false'}`,
      ...(report.dataQuality.isDemoSample ? ['DemoSample=true'] : []),
      ...(report.dataQuality.isDelayedOrEod ? ['DelayedOrEod=true'] : []),
      ...(report.dataQuality.repaintWarnings?.length
        ? [`RepaintWarnings=${report.dataQuality.repaintWarnings.length}`]
        : []),
    ].join(' | ');

    const headerLines = [
      `Symbol: ${liveChart.symbol} (${instOf(liveChart.symbol).name}) | Market: ${(meta.marketType || 'spot').toUpperCase()} | Series: ${liveChart.seriesType || 'kline'} | Timeframe: ${liveChart.tf} | Chart Mode: ${liveChart.type} | Dock Tab: ${rightTab}`,
      `Feed: ${meta.provider} (${meta.status}) | ${statusParts} | Layers: ${meta.layersLoaded?.join(' + ') || 'none'} | Timestamp Unit: ${report.dataQuality.timestampUnit} | Bars Loaded: ${liveBars.length} | Missing Base Bars: ${report.dataQuality.missingBarsDetected} | Incomplete Trailing: ${report.dataQuality.incompleteTrailingBar}`,
      `Volume Provenance: ${report.dataQuality.volumeProvenance} | Last Close=${fmtPx(last.c, liveChart.symbol)} O=${fmtPx(last.o, liveChart.symbol)} H=${fmtPx(last.h, liveChart.symbol)} L=${fmtPx(last.l, liveChart.symbol)} V=${last.v.toLocaleString()} (Quote=${last.quoteAssetVolume ?? 'N/A'}, Trades=${last.numberOfTrades ?? 'N/A'})`,
      `Active Indicators: ${activeInds}`,
      structureTelemetry + pendingClarificationLine + dialogueStateLine,
    ].join('\n');

    const bodyLines = [...specialistLines, challengesLine, ...batch9Lines].join('\n');
    const maxBody = Math.max(200, 3800 - headerLines.length - 1);
    const telemetry = `${headerLines}\n${bodyLines.length > maxBody ? bodyLines.slice(0, maxBody) : bodyLines}`;

    return {
      report,
      telemetry,
      ...(chartEvidenceSnapshot ? { chartEvidenceSnapshot } : {}),
    };
  };

  const resolvePendingClarificationOrFollowUp = async (
    q: string,
    targetConv: AiConversation,
    ts: string
  ): Promise<boolean> => {
    const targetConvId = targetConv.id;
    const baseMemory = getConversationMemorySnapshot(targetConv);
    const resolution = resolveFollowUpWithMemory(q, baseMemory, liveChartRef.current);
    if (resolution.kind === 'none') return false;

    const uMsg: AiMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: q,
      timestamp: ts,
      status: 'complete',
    };

    if (resolution.kind === 'cancelled') {
      pendingClarificationRef.current = null;
      const aMsg: AiMessage = {
        id: `a_${Date.now() + 1}`,
        role: 'assistant',
        text: resolution.message,
        timestamp: ts,
        status: 'complete',
        chartUpdated: false,
      };
      setConversations((prev) =>
        prev.map((c) =>
          c.id === targetConvId
            ? {
                ...c,
                updatedAt: ts,
                messages: [...c.messages, uMsg, aMsg],
                memory: resolution.nextMemory,
              }
            : c
        )
      );
      return true;
    }

    if (resolution.kind === 'stale_reference') {
      pendingClarificationRef.current = null;
      const aMsg: AiMessage = {
        id: `a_${Date.now() + 1}`,
        role: 'assistant',
        text: resolution.message,
        timestamp: ts,
        status: 'complete',
        chartUpdated: false,
      };
      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== targetConvId) return c;
          const nextMem = normalizeConversationMemory(c, liveChartRef.current);
          return {
            ...c,
            updatedAt: ts,
            messages: [...c.messages, uMsg, aMsg],
            memory: {
              ...nextMem,
              pendingClarification: null,
              updatedAtMs: Date.now(),
            },
          };
        })
      );
      return true;
    }

    if (resolution.kind === 'clarification') {
      pendingClarificationRef.current = resolution.clarification;
      const aMsg: AiMessage = {
        id: `a_${Date.now() + 1}`,
        role: 'assistant',
        text: resolution.clarification.question,
        timestamp: ts,
        status: 'complete',
        chartUpdated: false,
        pendingClarification: resolution.clarification,
      };
      setConversations((prev) =>
        prev.map((c) =>
          c.id === targetConvId
            ? {
                ...c,
                updatedAt: ts,
                messages: [...c.messages, uMsg, aMsg],
                memory: resolution.nextMemory,
              }
            : c
        )
      );
      return true;
    }

    const aMsgId = `a_${Date.now() + 1}`;
    const actionItem: ActionExecutionItem = {
      id: `${aMsgId}_followup`,
      raw: resolution.action,
    };

    if (resolution.clearPendingClarification) {
      pendingClarificationRef.current = null;
    }

    const isPendingClarificationResolution = Boolean(resolution.fromPendingClarification);
    const startedAtMs = Date.now();
    let resolvedAuthCtx: AiActionAuthorizationContext | null = null;

    if (isPendingClarificationResolution) {
      const preflight = deriveClarificationResolutionAuthorization({
        pendingClarification: resolution.pendingClarification,
        action: resolution.action,
        selectedCandidate: resolution.selectedCandidate,
        activeConversationId: targetConvId,
        activeChart: liveChartRef.current,
        expectedPendingClarificationId: resolution.pendingClarification?.id,
        expectedOriginatingRequestId: resolution.originatingRequestId,
        expectedOriginatingMessageId: resolution.originatingMessageId,
      });

      const recordDenied = (reason: string, errorKind: string) => {
        const deniedMsg: AiMessage = {
          id: aMsgId,
          role: 'assistant',
          text: reason,
          timestamp: ts,
          status: 'complete',
          chartUpdated: false,
          actionResults: [
            {
              id: actionItem.id,
              label: resolution.resolvedLabel || 'Clarified action',
              status: 'failed',
              message: reason,
              rawAction: resolution.action,
            },
          ],
          workedMs: Math.max(0, Date.now() - startedAtMs),
          processNotes: [resolution.note, `Clarification authorization denied: ${errorKind}`],
        };
        setConversations((prev) =>
          prev.map((c) =>
            c.id === targetConvId
              ? {
                  ...c,
                  updatedAt: ts,
                  messages: [...c.messages, uMsg, deniedMsg],
                  memory: resolution.nextMemory,
                }
              : c
          )
        );
      };

      if (!preflight.ok) {
        recordDenied(preflight.reason, preflight.errorKind);
        return true;
      }

      // Exchange server-signed Phase 1 grant token for a server-verified Phase 2 execution grant
      const serverCheck = await verifyClarificationGrantWithServer({
        pendingClarification: resolution.pendingClarification,
        action: resolution.action,
        selectedCandidate: resolution.selectedCandidate,
        activeConversationId: targetConvId,
        activeChart: liveChartRef.current,
      });

      if (!serverCheck.ok) {
        recordDenied(serverCheck.reason, serverCheck.errorKind);
        return true;
      }

      resolvedAuthCtx = serverCheck.authorizationContext;

      // For actions requiring explicit approval (destructive actions and unapproved
      // auto-applied open_module), defer Phase 2 execution grant verification/consumption
      // until the user explicitly clicks Confirm in confirmMessageAction.
      const prelimParsed = validateMevoChatAction(resolution.action);
      const requiresSeparateApproval =
        prelimParsed.ok && doesActionRequireApproval(prelimParsed.action, { autoApply });

      let executionCapability: VerifiedExecutionCapability | null = null;
      if (!requiresSeparateApproval) {
        const execCheck = await verifyExecutionGrantWithServer({
          authorizationContext: resolvedAuthCtx,
          action: resolution.action,
          activeConversationId: targetConvId,
          activeChart: liveChartRef.current,
        });
        if (!execCheck.ok) {
          recordDenied(execCheck.reason, execCheck.errorKind);
          return true;
        }
        executionCapability = execCheck.executionCapability;
      }

      const batch = runActionBatchVerified([actionItem], {
        autoApplyMode: autoApply,
        approvedIds: new Set<string>(), // Empty set keeps destructive actions awaiting approval
        silent: false,
        authorizationContext: resolvedAuthCtx,
        enforceAuthorization: true,
        origin: 'ai_model',
        executionCapability,
      });
      const results = batch?.results || [];
      const appliedCount = batch?.appliedCount ?? 0;
      const replyText =
        results.map((r) => r.message).join(' ') || `Resolved selection: ${resolution.resolvedLabel}.`;

      let nextMemory = resolution.nextMemory;
      const toolName = String(resolution.action.type || 'modify_indicator');
      const fp = actionFingerprint(resolution.action);
      const ledger: ActionLedgerEntry[] = results.map((r) => {
        const entry = createActionLedgerEntry({
          requestId: aMsgId,
          conversationId: targetConvId,
          actionId: r.id,
          modelUsed: 'conversation-memory',
          toolName,
          chart: liveChartRef.current,
          rawPayload: resolution.action,
          result: r,
        });
        nextMemory = recordExecutionInMemory(nextMemory, {
          actionId: r.id,
          fingerprint: fp,
          toolName,
          status: entry.status,
          summary: r.message,
          rawAction: resolution.action,
          updatedRefs: batch?.updatedRefs ?? recentRefsRef.current,
          chartAfter: liveChartRef.current,
        });
        return entry;
      });

      const aMsg: AiMessage = {
        id: aMsgId,
        role: 'assistant',
        text: replyText,
        timestamp: ts,
        status: 'complete',
        chartUpdated: appliedCount > 0,
        actionResults: results,
        actionLedger: ledger,
        actionAuthorization: resolvedAuthCtx,
        workedMs: Math.max(0, Date.now() - startedAtMs),
        processNotes: [resolution.note],
      };

      setConversations((prev) =>
        prev.map((c) =>
          c.id === targetConvId
            ? {
                ...c,
                updatedAt: ts,
                messages: [...c.messages, uMsg, aMsg],
                memory: nextMemory,
              }
            : c
        )
      );
      return true;
    }

    // Deterministic local user corrections ("Actually, make it 50", "Change it back") run
    // strictly under the unforgeable single-use WeakMap-backed LocalFollowUpToken.
    const batch = runActionBatchVerified([actionItem], {
      autoApplyMode: autoApply,
      approvedIds: new Set<string>(),
      silent: false,
      localFollowUpToken: resolution.localFollowUpToken ?? null,
    });
    const results = batch?.results || [];
    const appliedCount = batch?.appliedCount ?? 0;
    const replyText =
      results.map((r) => r.message).join(' ') || `Resolved selection: ${resolution.resolvedLabel}.`;

    let nextMemory = resolution.nextMemory;
    const toolName = String(resolution.action.type || 'modify_indicator');
    const fp = actionFingerprint(resolution.action);
    const ledger: ActionLedgerEntry[] = results.map((r) => {
      const entry = createActionLedgerEntry({
        requestId: aMsgId,
        conversationId: targetConvId,
        actionId: r.id,
        modelUsed: 'conversation-memory',
        toolName,
        chart: liveChartRef.current,
        rawPayload: resolution.action,
        result: r,
      });
      nextMemory = recordExecutionInMemory(nextMemory, {
        actionId: r.id,
        fingerprint: fp,
        toolName,
        status: entry.status,
        summary: r.message,
        rawAction: resolution.action,
        updatedRefs: batch?.updatedRefs ?? recentRefsRef.current,
        chartAfter: liveChartRef.current,
      });
      return entry;
    });

    const aMsg: AiMessage = {
      id: aMsgId,
      role: 'assistant',
      text: replyText,
      timestamp: ts,
      status: 'complete',
      chartUpdated: appliedCount > 0,
      actionResults: results,
      actionLedger: ledger,
      actionAuthorization: resolvedAuthCtx,
      workedMs: Math.max(0, Date.now() - startedAtMs),
      processNotes: [resolution.note],
    };

    setConversations((prev) =>
      prev.map((c) =>
        c.id === targetConvId
          ? {
              ...c,
              updatedAt: ts,
              messages: [...c.messages, uMsg, aMsg],
              memory: nextMemory,
            }
          : c
      )
    );
    return true;
  };

  const sendPrompt = async (promptText: string) => {
    const q = promptText.trim();
    if (!q || streaming || !activeConv) return;

    const targetConvId = activeConv.id;
    const ts = new Date().toISOString().slice(11, 16);
    const usedVoiceInput = voiceUsedForInputRef.current;
    voiceUsedForInputRef.current = false;

    // Resolve active pending clarification or follow-up correction deterministically using conversation memory
    if (await resolvePendingClarificationOrFollowUp(q, activeConv, ts)) {
      setAttachment(null);
      setInputVal('');
      if (textareaRef.current) textareaRef.current.style.height = '7rem';
      return;
    }

    const reconciledMemory = getConversationMemorySnapshot(activeConv);
    const dialogueDecision = resolveContextualFollowUp({
      userText: q,
      conversation: activeConv,
      memory: reconciledMemory,
      chart: liveChartRef.current,
      isVoiceTranscript: usedVoiceInput,
    });
    const workingMemory: ConversationMemoryRecord = {
      ...reconciledMemory,
      dialogueState: dialogueDecision.nextDialogueState,
    };

    if (dialogueDecision.shouldRespondLocally) {
      const localUserMsg: AiMessage = {
        id: `u_${Date.now()}`,
        role: 'user',
        text: q + (attachment ? ` [Attached: ${attachment.name}]` : ''),
        timestamp: ts,
        status: 'complete',
      };
      const localAssistantMsg: AiMessage = {
        id: `a_${Date.now() + 1}`,
        role: 'assistant',
        text: dialogueDecision.clarificationMessage || 'What would you like me to proceed with?',
        timestamp: ts,
        status: 'complete',
        chartUpdated: false,
      };
      setAttachment(null);
      setInputVal('');
      if (textareaRef.current) textareaRef.current.style.height = '7rem';
      setConversations((prev) =>
        prev.map((c) =>
          c.id === targetConvId
            ? {
                ...c,
                updatedAt: ts,
                messages: [...c.messages, localUserMsg, localAssistantMsg],
                memory: workingMemory,
              }
            : c
        )
      );
      return;
    }

    const wantsAlertProposal = isExplicitAlertPrompt(q);
    const lb = bars[bars.length - 1];
    const dec = inferDecimalsFromSymbol(chart.symbol);
    const aiDraft = wantsAlertProposal
      ? buildAlertDraftProposalFromPrompt({
          text: q,
          defaultSymbol: chart.symbol,
          defaultMarket: adapter.getEffectiveMarket(chart.marketType),
          defaultTimeframe: chart.tf,
          lastPrice: lb?.c ?? null,
          knownSymbols: INSTRUMENTS.map((i) => i.symbol),
        })
      : null;

    const proposedAction = aiDraft
      ? {
          type: 'alert' as const,
          title: aiDraft.title,
          status: 'Pending Approval' as const,
          price: lb ? Number(lb.c.toFixed(dec)) : 0,
          rationale: aiDraft.rationale,
          guard: 'Confirmation-gated notification rule only (no auto-trading)',
          alertDraft: aiDraft.alert,
          unsupportedClauses: aiDraft.unsupportedClauses,
          validationErrors: aiDraft.validation.errors,
        }
      : wantsAlertProposal && bars.length > 0 && lb
        ? {
            type: 'alert' as const,
            title: `Create Price Alert · ${chart.symbol}`,
            status: 'Pending Approval' as const,
            price: Number(lb.c.toFixed(dec)),
            rationale: `Alert at last observed close (${fmtPx(lb.c, chart.symbol)}).`,
            guard: 'Local terminal notification only',
          }
        : null;

    const currentAttachment = attachment;
    const priorHistory = selectRelevantHistoryMessages(
      activeConv.messages.filter((m) => !m.staleSuppressed),
      dialogueDecision.nextDialogueState
    );

    const uMsg: AiMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: q + (currentAttachment ? ` [Attached: ${currentAttachment.name}]` : ''),
      timestamp: ts,
      status: 'complete',
    };
    const aMsgId = `a_${Date.now() + 1}`;
    const requestId = `req_${aMsgId}`;
    activeRequestTrackerRef.current.register(targetConvId, requestId);
    const requestedModel = selectedModelId || 'auto';

    const startedAtMs = Date.now();
    const initialNotes = bars.length
      ? [`Inspecting ${bars.length} observed bars on ${chart.symbol} (${chart.tf}) · ${chart.type} mode.`]
      : [`Checking ${chart.symbol} (${chart.tf}) feed & adapter status.`];

    const aMsg: AiMessage = {
      id: aMsgId,
      role: 'assistant',
      text: '',
      streaming: true,
      toolUsed: bars.length ? `quant_agents(${chart.symbol}, ${chart.tf})` : 'adapter_status',
      startedAtMs,
      processNotes: initialNotes,
      timestamp: ts,
      status: 'complete',
      proposedAction,
    };

    setAttachment(null);
    setInputVal('');
    if (textareaRef.current) textareaRef.current.style.height = '7rem';
    setStreaming(true);
    setConversations((prev) =>
      prev.map((c) =>
        c.id === targetConvId
          ? {
              ...c,
              updatedAt: ts,
              messages: [...c.messages, uMsg, aMsg],
              memory: workingMemory,
            }
          : c
      )
    );

    const controller = new AbortController();
    abortControllerRef.current = controller;

    const updateAssistantMsg = (updater: (m: AiMessage) => AiMessage) => {
      setConversations((prev) =>
        prev.map((c) =>
          c.id === targetConvId
            ? {
                ...c,
                messages: c.messages.map((m) => (m.id === aMsgId ? updater(m) : m)),
              }
            : c
        )
      );
    };

    let latestWorkingMemory: ConversationMemoryRecord = workingMemory;
    const previousSnapshotForConv = lastSnapshotByConvRef.current.get(targetConvId);

    try {
      const turnResult = await runIterativeAiTurn({
        prompt: dialogueDecision.enrichedPrompt ?? q,
        requestedModel,
        history: priorHistory,
        conversationId: targetConvId,
        requestId,
        aMsgId,
        initialMemory: workingMemory,
        autoApply,
        usedVoiceInput,
        attachmentText: currentAttachment?.content || '',
        maxIterations: 4,
        signal: controller.signal,
        buildQuantPayload: (mem) => buildQuantPayload(mem),
        getChart: () => liveChartRef.current,
        getBars: () => liveBarsRef.current,
        getOverlays: () => liveOverlaysRef.current,
        getCurrentEvidenceSnapshot: buildCurrentEvidenceSnapshot,
        getPreviousEvidenceSnapshot: () => previousSnapshotForConv,
        getActiveConversationId: () => activeConvIdRef.current,
        isRequestSuperseded: () =>
          !activeRequestTrackerRef.current.isLatest(targetConvId, requestId),
        hasAlreadyPublished: () => activeRequestTrackerRef.current.hasPublished(requestId),
        markRequestPublished: () => {
          activeRequestTrackerRef.current.markPublished(requestId);
        },
        adapter,
        getAlertManager,
        getWatchlists,
        getFavorites,
        getReplaySnapshot,
        runActionBatch: runActionBatchVerified,
        onMeta: (meta) => {
          updateAssistantMsg((m) => ({
            ...m,
            modelUsed: meta.routedModelId || m.modelUsed,
            knowledgeContext: meta.knowledgeContext || m.knowledgeContext,
            skillPlan: meta.skillPlan || m.skillPlan,
            capabilityReadiness: meta.capabilityReadiness ?? m.capabilityReadiness,
            actionAuthorization: meta.actionAuthorization ?? m.actionAuthorization,
            auditorChallenges: meta.auditorChallenges || m.auditorChallenges,
            methodologyNote: meta.methodologyNote || m.methodologyNote,
          }));
        },
        onModelFailover: (info, note) => {
          updateAssistantMsg((m) => ({
            ...m,
            modelUsed: info.toModel,
            failoverInfo: info,
            processNotes: [...(m.processNotes || []), note],
          }));
        },
        onDeltaText: (chunkText, isNewRoundBoundary) => {
          updateAssistantMsg((m) => {
            const sep =
              isNewRoundBoundary && m.text.trim().length > 0 && !m.text.endsWith('\n') ? '\n\n' : '';
            return {
              ...m,
              text: m.text + sep + chunkText,
              toolUsed: null,
            };
          });
        },
        onReplaceText: (fullText) => {
          updateAssistantMsg((m) => ({
            ...m,
            text: fullText,
          }));
        },
        onProgressUpdate: (patch) => {
          if (patch.pendingClarification) {
            pendingClarificationRef.current = patch.pendingClarification;
          }
          updateAssistantMsg((m) => ({
            ...m,
            ...(patch.toolUsed !== undefined ? { toolUsed: patch.toolUsed } : {}),
            ...(patch.chartUpdated !== undefined
              ? { chartUpdated: m.chartUpdated || patch.chartUpdated }
              : {}),
            ...(patch.actionResults ? { actionResults: patch.actionResults } : {}),
            ...(patch.actionLedger ? { actionLedger: patch.actionLedger } : {}),
            ...(patch.pendingClarification ? { pendingClarification: patch.pendingClarification } : {}),
            ...(patch.capabilityReadiness ? { capabilityReadiness: patch.capabilityReadiness } : {}),
            ...(patch.clarificationFallbackText && m.text.trim().length === 0
              ? { text: patch.clarificationFallbackText }
              : {}),
            ...(patch.processNote
              ? { processNotes: [...(m.processNotes || []), patch.processNote] }
              : {}),
          }));
        },
        onStreamError: (errInfo) => {
          updateAssistantMsg((m) => ({
            ...m,
            text: errInfo.anyApplied
              ? `${m.text ? m.text + '\n\n' : ''}Applied ${errInfo.appliedCount} action(s) before error: ${errInfo.message}`
              : m.text
                ? `${m.text}\n\n**Error:** ${errInfo.message}`
                : errInfo.message,
            streaming: false,
            toolUsed: null,
            workedMs: Math.max(0, Date.now() - startedAtMs),
            status: 'error',
            chartUpdated: m.chartUpdated || errInfo.anyApplied,
            actionResults: errInfo.actionResults.length > 0 ? errInfo.actionResults : m.actionResults,
            actionLedger: errInfo.actionLedger.length > 0 ? errInfo.actionLedger : m.actionLedger,
          }));
        },
      });

      latestWorkingMemory = turnResult.workingMemory;

      if (turnResult.hadHttpOrStreamError) {
        persistConversationMemory(targetConvId, () => turnResult.workingMemory);
        return;
      }

      if (turnResult.aborted || controller.signal.aborted) {
        const errWorkedMs = Math.max(0, Date.now() - startedAtMs);
        const anyApplied = turnResult.combinedResults.some((r) => r.status === 'applied');
        updateAssistantMsg((m) => ({
          ...m,
          streaming: false,
          toolUsed: null,
          workedMs: errWorkedMs,
          status: 'interrupted',
          chartUpdated: m.chartUpdated || anyApplied,
          actionResults:
            turnResult.combinedResults.length > 0 ? turnResult.combinedResults : m.actionResults,
          actionLedger: turnResult.liveLedger.length > 0 ? turnResult.liveLedger : m.actionLedger,
        }));
        persistConversationMemory(targetConvId, () => turnResult.workingMemory);
        return;
      }

      const finishedWorkedMs = Math.max(0, Date.now() - startedAtMs);
      const combinedResults = turnResult.combinedResults;
      const anyApplied = combinedResults.some((r) => r.status === 'applied');
      const isActionRequest =
        turnResult.streamIntent === 'chart_action' ||
        turnResult.streamIntent === 'modify_indicator' ||
        turnResult.streamIntent === 'draw_object';

      const noteLines = combinedResults.map(
        (r) => `[${r.status.toUpperCase()}] ${r.label}: ${r.message}`
      );

      updateAssistantMsg((m) => {
        let nextAction = m.proposedAction;
        if (turnResult.serverAlertProposal && !nextAction) {
          const sap = turnResult.serverAlertProposal;
          const priceNum =
            typeof sap.price === 'number' && Number.isFinite(sap.price)
              ? sap.price
              : lb
                ? Number(lb.c.toFixed(dec))
                : 0;
          const condText =
            typeof sap.condition === 'string' && sap.condition.trim()
              ? sap.condition.trim()
              : `Alert at ${priceNum}`;
          const draftFromTool = buildAlertDraftProposalFromPrompt({
            text: `create alert ${condText} ${typeof sap.symbol === 'string' ? sap.symbol : chart.symbol}`,
            defaultSymbol:
              typeof sap.symbol === 'string' && sap.symbol.trim()
                ? sap.symbol.trim().toUpperCase()
                : chart.symbol,
            defaultMarket: adapter.getEffectiveMarket(chart.marketType),
            defaultTimeframe: chart.tf,
            lastPrice: priceNum || lb?.c || null,
            knownSymbols: INSTRUMENTS.map((i) => i.symbol),
          });
          nextAction = {
            type: 'alert',
            title: draftFromTool?.title || `Create Alert · ${chart.symbol}`,
            status: 'Pending Approval',
            price: priceNum,
            rationale:
              typeof sap.message === 'string' && sap.message.trim()
                ? sap.message.trim()
                : draftFromTool?.rationale || condText,
            guard: 'Confirmation-gated notification rule only (no auto-trading)',
            alertDraft: draftFromTool?.alert,
            unsupportedClauses: draftFromTool?.unsupportedClauses,
            validationErrors: draftFromTool?.validation.errors,
          };
        } else if (m.text.includes('```mevo-alert')) {
          const parsed = buildAlertDraftProposalFromPrompt({
            text: m.text,
            defaultSymbol: chart.symbol,
            defaultMarket: adapter.getEffectiveMarket(chart.marketType),
            defaultTimeframe: chart.tf,
            lastPrice: lb?.c ?? null,
            knownSymbols: INSTRUMENTS.map((i) => i.symbol),
          });
          if (parsed) {
            nextAction = {
              type: 'alert',
              title: parsed.title,
              status: 'Pending Approval',
              price: lb ? Number(lb.c.toFixed(dec)) : 0,
              rationale: parsed.rationale,
              guard: 'Confirmation-gated notification rule only (no auto-trading)',
              alertDraft: parsed.alert,
              unsupportedClauses: parsed.unsupportedClauses,
              validationErrors: parsed.validation.errors,
            };
          }
        }

        const finalFallbackResults =
          combinedResults.length === 0 &&
          !turnResult.pendingClarification &&
          isActionRequest &&
          !turnResult.serverAlertProposal &&
          turnResult.accumulatedText.trim().length > 0
            ? [
                {
                  id: `${aMsgId}_noact`,
                  label: 'No chart action executed',
                  status: 'awaiting_clarification' as const,
                  message:
                    'The model replied without issuing a chart action. Rephrase with the exact indicator, drawing, or timeframe if you want it applied.',
                },
              ]
            : combinedResults;

        const isStaleSuppressed = Boolean(turnResult.staleResponse?.suppressed);
        const staleSilentDrop =
          isStaleSuppressed &&
          !turnResult.staleResponse?.userMessage &&
          turnResult.accumulatedText.trim().length === 0;
        return {
          ...m,
          streaming: false,
          toolUsed: null,
          workedMs: finishedWorkedMs,
          ...(isStaleSuppressed ? { staleSuppressed: true } : {}),
          ...(staleSilentDrop ? { status: 'interrupted' as const } : {}),
          proposedAction: nextAction,
          modelUsed: turnResult.activeModelUsed,
          failoverInfo: turnResult.failoverInfo,
          evaluationRecord: turnResult.evaluationRecord,
          knowledgeContext: turnResult.knowledgeContext ?? m.knowledgeContext,
          skillPlan: turnResult.skillPlan ?? m.skillPlan,
          capabilityReadiness: turnResult.capabilityReadiness ?? m.capabilityReadiness,
          actionAuthorization: turnResult.actionAuthorization ?? m.actionAuthorization,
          auditorChallenges: turnResult.auditorChallenges ?? m.auditorChallenges,
          methodologyNote: turnResult.methodologyNote ?? m.methodologyNote,
          text:
            m.text.trim().length > 0
              ? m.text
              : turnResult.pendingClarification
                ? turnResult.pendingClarification.question
                : combinedResults.map((r) => r.message).join(' '),
          chartUpdated: m.chartUpdated || anyApplied,
          actionResults: finalFallbackResults.length > 0 ? finalFallbackResults : m.actionResults,
          actionLedger:
            turnResult.liveLedger.length > 0 ? [...turnResult.liveLedger] : m.actionLedger,
          pendingClarification: turnResult.pendingClarification ?? m.pendingClarification,
          processNotes: [
            ...(m.processNotes || []),
            ...(turnResult.toolMode ? [`Mode: ${turnResult.toolMode}`] : []),
            ...noteLines,
          ],
        };
      });

      const isStaleTurn = Boolean(turnResult.staleResponse?.suppressed);
      const isSupersededTurn = !activeRequestTrackerRef.current.isLatest(targetConvId, requestId);
      recordAcceptedTurnSnapshot({
        cache: lastSnapshotByConvRef.current,
        conversationId: targetConvId,
        snapshot: buildCurrentEvidenceSnapshot(),
        staleSuppressed: isStaleTurn,
        aborted: Boolean(turnResult.aborted || controller.signal.aborted),
        superseded: isSupersededTurn,
      });
      const refreshedAssistantMsg: AiMessage = {
        ...aMsg,
        streaming: false,
        toolUsed: null,
        ...(isStaleTurn ? { staleSuppressed: true } : {}),
        text:
          turnResult.accumulatedText.trim().length > 0
            ? turnResult.accumulatedText
            : turnResult.pendingClarification
              ? turnResult.pendingClarification.question
              : combinedResults.map((r) => r.message).join(' '),
        actionResults: combinedResults,
        pendingClarification: turnResult.pendingClarification ?? undefined,
      };
      const refreshedDialogueState = deriveDialogueStateFromConversation(
        {
          ...activeConv,
          messages: [
            ...activeConv.messages.filter((m) => !m.staleSuppressed),
            uMsg,
            ...(isStaleTurn ? [] : [refreshedAssistantMsg]),
          ],
        },
        turnResult.workingMemory,
        liveChartRef.current
      );
      persistConversationMemory(targetConvId, () => ({
        ...turnResult.workingMemory,
        dialogueState: refreshedDialogueState,
      }));
    } catch (err) {
      const errWorkedMs = Math.max(0, Date.now() - startedAtMs);
      if ((err as Error)?.name === 'AbortError') {
        updateAssistantMsg((m) => ({
          ...m,
          streaming: false,
          toolUsed: null,
          workedMs: errWorkedMs,
          status: 'interrupted',
        }));
      } else {
        updateAssistantMsg((m) => ({
          ...m,
          text:
            m.text && m.chartUpdated
              ? `${m.text}\n\nConnection error: ${err instanceof Error ? err.message : 'Stream interrupted.'}`
              : err instanceof Error
                ? err.message
                : 'Network error while communicating with MEVO AI server.',
          streaming: false,
          toolUsed: null,
          workedMs: errWorkedMs,
          status: 'error',
        }));
      }
      persistConversationMemory(targetConvId, () => latestWorkingMemory);
    } finally {
      setStreaming(false);
      abortControllerRef.current = null;
    }
  };

  const externalHandlersRef = useRef({ onConsumeExternalPrompt, sendPrompt });
  externalHandlersRef.current = { onConsumeExternalPrompt, sendPrompt };

  useEffect(() => {
    if (open && externalPrompt) {
      voiceUsedForInputRef.current = false;
      externalHandlersRef.current.onConsumeExternalPrompt();
      void externalHandlersRef.current.sendPrompt(externalPrompt);
    }
  }, [open, externalPrompt]);

  const createNewConversation = () => {
    const ts = new Date().toISOString().slice(11, 16);
    const id = `conv_${Date.now()}`;
    const cv: AiConversation = {
      id,
      title: `${chart.symbol} (${chart.tf})`,
      symbol: chart.symbol,
      updatedAt: ts,
      messages: [],
      memory: createEmptyConversationMemory(id, { symbol: chart.symbol, tf: chart.tf }),
    };
    pendingClarificationRef.current = null;
    recentRefsRef.current = {};
    voiceUsedForInputRef.current = false;
    activeConvIdRef.current = cv.id;
    approvalControllerRef.current.invalidateAllExcept(cv.id);
    setConversations((prev) => [cv, ...prev]);
    setActiveConvId(cv.id);
    setHistoryOpen(false);
  };

  const lastAssistantMsg = useMemo(() => {
    const msgs = activeConv?.messages || [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === 'assistant' && !msgs[i].streaming) return msgs[i];
    }
    return null;
  }, [activeConv?.messages]);

  const { primaryChips, extraChips } = useMemo(() => {
    const sym = chart.symbol;
    const tf = chart.tf;
    const modeLabelMap: Partial<Record<ChartConfig['type'], string>> = {
      candle: 'Candlestick',
      hollow: 'Hollow Candle',
      ohlc: 'OHLC Bar',
      line: 'Line',
      area: 'Area',
      baseline: 'Baseline',
      heikin: 'Heikin-Ashi',
      renko: 'Renko',
      range: 'Range Bar',
    };
    const modeLabel = modeLabelMap[chart.type] || chart.type;
    const visibleInds = chart.indicators.filter((i) => i.visible);
    const topInd = visibleInds[0];
    const replyLower = (lastAssistantMsg?.text || '').toLowerCase();
    const isInitialWelcome = !lastAssistantMsg || lastAssistantMsg.id.startsWith('welcome');

    const modeChip = (() => {
      if (chart.type === 'heikin') {
        return {
          label: `${sym} ${tf} Heikin trend flip`,
          prompt: `Analyze ${sym} (${tf}) in Heikin-Ashi mode: identify momentum continuation vs reversal wicks.`,
        };
      }
      if (chart.type === 'renko') {
        return {
          label: `${sym} Renko brick structure`,
          prompt: `Analyze ${sym} (${tf}) Renko brick structure: filter noise and map key structural pivots.`,
        };
      }
      if (chart.type === 'range') {
        return {
          label: `${sym} ${tf} range breakouts`,
          prompt: `Evaluate ${sym} (${tf}) Range Bar compression and breakout expansion thresholds.`,
        };
      }
      if (chart.type === 'baseline') {
        return {
          label: `${sym} ${tf} baseline regime`,
          prompt: `Check ${sym} (${tf}) Baseline deviation above/below reference equilibrium.`,
        };
      }
      if (chart.type === 'line' || chart.type === 'area') {
        return {
          label: `${sym} ${tf} ${modeLabel} slope`,
          prompt: `Assess ${sym} (${tf}) ${modeLabel} closing slope, EMA20 alignment, and regime drift.`,
        };
      }
      return {
        label: `${sym} ${tf} MTF structure`,
        prompt: `Mark multi-timeframe structure on ${sym} (${tf} · ${modeLabel} mode): swing highs, BOS, and POC.`,
      };
    })();

    const responseChip = (() => {
      if (lastAssistantMsg?.proposedAction?.status === 'Pending Approval') {
        return {
          label: `Verify ${sym} alert trigger`,
          prompt: `Verify risk/reward around the proposed ${sym} (${tf}) alert level at ${fmtPx(lastAssistantMsg.proposedAction.price, sym)}.`,
        };
      }
      if (!isInitialWelcome && (replyLower.includes('no market data') || replyLower.includes('disconnected'))) {
        return {
          label: `Diagnose ${sym} feed`,
          prompt: `Summarize ${sym} (${tf}) adapter status and what data is needed to resume analysis.`,
        };
      }
      if (!isInitialWelcome && (replyLower.includes('strategy') || replyLower.includes('backtest') || replyLower.includes('target projection'))) {
        return {
          label: `Stress-test ${tf} ATR stop`,
          prompt: `Stress-test the ${sym} (${tf}) 1.5x ATR invalidation stop and 2R target against recent bar volatility.`,
        };
      }
      if (!isInitialWelcome && (replyLower.includes('bos') || replyLower.includes('swing') || replyLower.includes('poc'))) {
        return {
          label: `Trace ${sym} POC & delta`,
          prompt: `Inspect ${sym} (${tf}) Point of Control reaction and 20-bar CVD order flow confirmation.`,
        };
      }
      if (!isInitialWelcome && (replyLower.includes('ema') || replyLower.includes('rsi') || replyLower.includes('atr'))) {
        return {
          label: `Build ${sym} ${tf} trade plan`,
          prompt: `Build a structured ${sym} (${tf}) strategy blueprint from the latest EMA/RSI/ATR readings.`,
        };
      }
      if (rightTab === 'footprint') {
        return {
          label: `${sym} footprint delta`,
          prompt: `Analyze ${sym} (${tf}) CVD delta imbalances and volume POC positioning.`,
        };
      }
      if (rightTab === 'book') {
        return {
          label: `${sym} L2 liquidity scan`,
          prompt: `Scan ${sym} (${tf}) liquidity zones, spread behavior, and near-term structural levels.`,
        };
      }
      if (rightTab === 'journal') {
        return {
          label: `Size ${sym} ATR risk`,
          prompt: `Calculate ATR(14)-based stop distance and position risk guidelines for ${sym} (${tf}).`,
        };
      }
      return {
        label: topInd ? `Check ${topInd.id.toUpperCase()} · ${sym}` : `Check ${sym} EMA alignment`,
        prompt: `Check indicator alignment (${visibleInds.map((i) => i.id.toUpperCase()).join(', ') || 'EMA20/RSI14'}) on ${sym} (${tf}).`,
      };
    })();

    const primary = [
      {
        label: 'Build & test strategy',
        prompt: `Create a rule-based trading strategy for ${sym} (${tf}) with EMA/RSI entry, ATR stop-loss, and 2R target. Emit a valid \`\`\`mevo-strategy JSON block so I can backtest it right here in chat.`,
        featured: true,
      },
      {
        label: 'Draw trendline & S/R',
        prompt: `Using the observed swing highs and lows on ${sym} (${tf}), emit a \`\`\`mevo-action block to draw a trendline connecting recent swings and mark key horizontal support and resistance levels directly on the chart.`,
        featured: false,
      },
      {
        label: 'Create custom indicator',
        prompt: `Write a causal //@version=1 MEVO Script indicator for ${sym} (${tf}) with clean inputs, non-repainting logic, and plot output inside a \`\`\`mevoscript block so I can compile and attach it straight to the chart.`,
        featured: false,
      },
      { ...modeChip, featured: false },
    ];

    const extra = [
      {
        label: 'Market Structure (BOS/FVG)',
        prompt: `Inspect causal swing structure, BOS/CHoCH breaks, unmitigated FVGs, and active Order Blocks on ${sym} (${tf}).`,
      },
      {
        label: 'VWAP & Volume Profile',
        prompt: `Analyze UTC Session VWAP bands, Range-Weighted Volume Profile (POC/VAH/VAL), and 20-bar taker delta on ${sym} (${tf}).`,
      },
      {
        label: 'Macro & Fundamental Context',
        prompt: `Evaluate upcoming macroeconomic calendar releases and fundamental valuation metrics (real yields, CPI, funding rates, supply dynamics) for ${sym}.`,
      },
      { ...responseChip },
      {
        label: 'Summarise replay session',
        prompt: `Draft a concise research summary of the current historical replay context on ${sym} (${tf}). Clearly distinguish observed historical facts from hypotheses, note any gaps or indicator warmup limits, and do not invent trades.`,
      },
      {
        label: 'Audit journal mistakes',
        prompt: `Review my Trading Journal summary and highlight recurring mistakes, risk-management patterns, or small-sample warnings. Keep actual imported and hypothetical replay trades strictly separated. Draft recommendations only.`,
      },
      {
        label: 'Compare strategy journal stats',
        prompt: `Draft a comparison of strategy, timeframe, and actual vs hypothetical performance strictly from the provided Trading Journal telemetry. Explicitly state data limitations where sample size is small.`,
      },
      {
        label: 'Audit market regime & evidence',
        prompt: `Audit the current causal market regime, multi-timeframe alignment, data quality, and evidence records for ${sym} (${tf}). Separate observed facts, calculated metrics, interpretation, missing evidence, and uncertain conclusions across specialist roles.`,
      },
      {
        label: 'Cross-market correlation check',
        prompt: `Review cross-market correlation, relative strength, and breadth context for ${sym} (${tf}). Flag any missing/unaligned timestamps or small-sample limitations. Draft analysis only.`,
      },
      {
        label: 'Draft research package report',
        prompt: `Draft a structured institutional research package summary for ${sym} (${tf}) referencing the active regime, data quality state, evidence snapshots, and methodology limitations.`,
      },
      {
        label: 'Build indicator from prompt',
        prompt: `Draft a causal //@version=1 MEVO Script indicator for ${sym} (${tf}) with zero look-ahead risk and explain inputs, calculations, and repaint considerations.`,
      },
      {
        label: `Propose ${sym} ${tf} alert`,
        prompt: `Propose ${sym} alert level above recent close on ${tf}.`,
      },
    ];

    return { primaryChips: primary, extraChips: extra };
  }, [chart.symbol, chart.tf, chart.type, chart.indicators, rightTab, lastAssistantMsg]);

  const handleMicToggle = () => {
    if (listening && recognitionRef.current) {
      try {
        recognitionRef.current.stop?.();
      } catch {
        // ignore stop failure
      }
      setListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
        abort: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
        abort: () => void;
      };
    };
    const SR = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SR) {
      onToast('Voice dictation unavailable in this browser — type in Reply to Quant');
      textareaRef.current?.focus();
      return;
    }
    try {
      const rec = new SR();
      rec.lang = typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en-US';
      rec.interimResults = false;
      recognitionRef.current = rec;
      setListening(true);
      rec.onresult = (e) => {
        const transcript = e.results?.[0]?.[0]?.transcript || '';
        if (transcript) {
          voiceUsedForInputRef.current = true;
          setInputVal((prev) => (prev ? `${prev} ${transcript}` : transcript));
          requestAnimationFrame(() => {
            const el = textareaRef.current;
            if (el) {
              el.style.height = 'auto';
              el.style.height = `${Math.min(256, Math.max(112, el.scrollHeight))}px`;
            }
          });
        }
      };
      rec.onerror = () => {
        recognitionRef.current = null;
        setListening(false);
      };
      rec.onend = () => {
        recognitionRef.current = null;
        setListening(false);
      };
      rec.start();
    } catch {
      recognitionRef.current = null;
      setListening(false);
      textareaRef.current?.focus();
    }
  };

  const filteredHistory = conversations.filter(
    (x) =>
      x.title.toLowerCase().includes(histSearch.toLowerCase()) ||
      (x.symbol || '').toLowerCase().includes(histSearch.toLowerCase())
  );

  return (
    <>
      {open && (
        <aside className="mevo-ai-drawer" aria-label="MEVO AI Copilot">
          <div className="mai-hdr">
            <div className="mai-hdr-top">
              <div className="mai-brand" title={activeConv?.title || `${chart.symbol} (${chart.tf})`}>
                <span className="mai-brand-glyph" aria-hidden="true">✦</span>
                <span className="mai-brand-title">
                  {activeConv?.title || `${chart.symbol} (${chart.tf})`}
                </span>
              </div>
              <div className="mai-hdr-actions" ref={moreMenuRef}>
                <button
                  type="button"
                  className={`mai-allchats-btn ${historyOpen ? 'active' : ''}`}
                  onClick={() => {
                    setMoreMenuOpen(false);
                    setHistoryOpen((v) => !v);
                  }}
                  title="All saved conversations"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                  </svg>
                  <span>All chats</span>
                </button>
                <div className="mai-more-wrap">
                  <button
                    type="button"
                    className="mai-hdr-icon-btn"
                    onClick={() => setMoreMenuOpen((v) => !v)}
                    title="Chat options"
                    aria-label="Chat options"
                    aria-expanded={moreMenuOpen}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <circle cx="12" cy="5" r="1.7" />
                      <circle cx="12" cy="12" r="1.7" />
                      <circle cx="12" cy="19" r="1.7" />
                    </svg>
                  </button>
                  {moreMenuOpen && (
                    <div className="mai-more-pop" role="menu">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          createNewConversation();
                          setMoreMenuOpen(false);
                        }}
                      >
                        <span>+ New chat</span>
                      </button>
                      {activeConv && activeConv.messages.length > 0 && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            clearCurrentChat();
                            setMoreMenuOpen(false);
                          }}
                        >
                          <span>Clear messages</span>
                        </button>
                      )}
                      {onOpenIntelligence && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onOpenIntelligence();
                            setMoreMenuOpen(false);
                          }}
                        >
                          <span>Intelligence Hub</span>
                        </button>
                      )}
                      {onOpenKnowledgeCentre && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onOpenKnowledgeCentre(null);
                            setMoreMenuOpen(false);
                          }}
                        >
                          <span>Knowledge Centre</span>
                        </button>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setAutoApply((v) => !v);
                          setMoreMenuOpen(false);
                        }}
                      >
                        <span>Auto-Apply actions: {autoApply ? 'ON' : 'OFF'}</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          onMinimize();
                        }}
                      >
                        <span>Minimize</span>
                      </button>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className="mai-hdr-icon-btn"
                  onClick={onClose}
                  title="Close (Esc)"
                  aria-label="Close chat"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </div>
          </div>

          <div className="mai-body-wrap">
            <div className="mai-body" ref={bodyScrollRef} onScroll={handleBodyScroll}>
              {(!activeConv || activeConv.messages.length === 0) && (
                <div className="mai-empty-state">
                  <p>Ask about {chart.symbol} ({chart.tf}), structure, scripts, or strategies.</p>
                </div>
              )}
              {activeConv?.messages.map((m, idx) => {
                const act = m.proposedAction;
                const liveElapsedSec = m.streaming && m.startedAtMs
                  ? Math.max(1, Math.round((nowTick - m.startedAtMs) / 1000))
                  : m.workedMs !== undefined
                    ? Math.max(1, Math.round(m.workedMs / 1000))
                    : null;
                const isWorkedExpanded = Boolean(expandedWorkedIds[m.id]);
                const hasInlineAppliedActions = Object.keys(appliedActionKeys).some((k) =>
                  k.startsWith(`${m.id}_act_`) && appliedActionKeys[k]
                );
                const chartWasUpdated = Boolean(m.chartUpdated || hasInlineAppliedActions);
                const showWorkedBar =
                  m.role === 'assistant' &&
                  !m.isContext &&
                  (m.streaming || liveElapsedSec !== null || chartWasUpdated || (m.processNotes && m.processNotes.length > 0));

                return (
                  <div key={m.id} className={`mai-msg ${m.role} ${m.isContext ? 'ctx' : ''}`}>
                    {m.role === 'user' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => deleteMessage(m.id)}
                          title="Remove this message"
                          aria-label="Remove message"
                          className="mai-msg-del-btn user-del"
                        >
                          ✕
                        </button>
                        <div className="mai-user-text">
                          {formatMessageContent(m.text, {
                            msgId: m.id,
                            bars,
                            chart,
                            marketType: activeMarketType,
                            meta: activeMeta,
                            appliedActionKeys,
                            actionResultsByKey,
                            onToast,
                            onExecuteAction: (action, key, approved) =>
                              executeChatAction(action, key, approved !== false, false, m.actionAuthorization),
                            onExecuteAllActions: (items, approved) =>
                              executeAllChatActions(items, Boolean(approved), m.actionAuthorization),
                          })}
                        </div>
                      </>
                    ) : (
                      <>
                        {m.isContext && (
                          <div className="mai-msg-meta">
                            <span>Context · {m.label}</span>
                            <span>{m.timestamp}</span>
                          </div>
                        )}
                        {showWorkedBar && (
                          <div className="mai-worked-block">
                            <button
                              type="button"
                              className="mai-worked-toggle"
                              onClick={() =>
                                setExpandedWorkedIds((prev) => ({
                                  ...prev,
                                  [m.id]: !prev[m.id],
                                }))
                              }
                              aria-expanded={m.streaming || isWorkedExpanded}
                            >
                              <svg
                                width="12"
                                height="12"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2.1"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                className={`mai-worked-chev ${m.streaming || isWorkedExpanded ? 'open' : ''}`}
                                aria-hidden="true"
                              >
                                <path d="m9 18 6-6-6-6" />
                              </svg>
                              <span>
                                {m.streaming
                                  ? `Working…${liveElapsedSec ? ` ${liveElapsedSec}s` : ''}`
                                  : `Worked for ${liveElapsedSec ?? 1}s`}
                                {m.modelUsed ? ` · ${m.modelUsed}` : ''}
                                {m.failoverInfo ? ' · failover' : ''}
                                {chartWasUpdated ? ' · chart updated' : ''}
                                {m.status === 'interrupted' ? ' · stopped' : ''}
                                {m.status === 'error' ? ' · error' : ''}
                              </span>
                            </button>
                            {(m.streaming || isWorkedExpanded) && (
                              <div className="mai-worked-notes">
                                {(() => {
                                  const notes =
                                    m.processNotes && m.processNotes.length > 0
                                      ? m.processNotes
                                      : [
                                          bars.length
                                            ? `Reading observed ${chart.symbol} (${chart.tf}) bars and structure.`
                                            : `Checking ${chart.symbol} (${chart.tf}) feed status.`,
                                        ];
                                  const seen = new Map<string, number>();
                                  return notes.map((note) => {
                                    const count = (seen.get(note) || 0) + 1;
                                    seen.set(note, count);
                                    return <p key={`${m.id}_${note}_${count}`}>{note}</p>;
                                  });
                                })()}
                              </div>
                            )}
                          </div>
                        )}
                        <div className="mai-prose">
                          {formatMessageContent(m.text, {
                            msgId: m.id,
                            bars,
                            chart,
                            marketType: activeMarketType,
                            meta: activeMeta,
                            appliedActionKeys,
                            actionResultsByKey,
                            onOpenScriptStudio,
                            onApplyScriptToChart,
                            onOpenModule,
                            onExecuteAction: (action, key, approved) =>
                              executeChatAction(
                                action,
                                key,
                                approved !== false,
                                false,
                                m.actionAuthorization
                              ),
                            onExecuteAllActions: (items, approved) =>
                              executeAllChatActions(
                                items,
                                Boolean(approved),
                                m.actionAuthorization
                              ),
                            onFixWithAi: (fixPrompt) => void sendPrompt(fixPrompt),
                            onToast,
                          })}
                          {m.streaming && <span className="mai-cursor" />}
                        </div>
                        {m.actionResults && m.actionResults.length > 0 && (
                          <div className="mai-studio-card" style={{ marginTop: 6 }}>
                            <div className="mai-action-list">
                              {m.actionResults.map((res) => {
                                const isConfirming = Boolean(
                                  activeConv &&
                                    approvalControllerRef.current.isConfirming(
                                      activeConv.id,
                                      m.id,
                                      res.id
                                    )
                                );
                                const badgeClass =
                                  res.status === 'applied'
                                    ? 'ok'
                                    : res.status === 'failed'
                                      ? 'bad'
                                      : res.status === 'cancelled'
                                        ? 'cancelled'
                                        : '';
                                const badgeLabel =
                                  res.status === 'applied'
                                    ? 'Applied'
                                    : res.status === 'partially_applied'
                                      ? 'Partial'
                                      : res.status === 'failed'
                                        ? 'Failed'
                                        : res.status === 'cancelled'
                                          ? 'Cancelled'
                                          : res.status === 'awaiting_approval'
                                            ? 'Confirm'
                                            : res.status === 'awaiting_clarification'
                                              ? 'Needs Info'
                                              : res.status;
                                return (
                                  <div
                                    key={res.id}
                                    className="mai-action-row"
                                    style={{ flexWrap: 'wrap', gap: 6, alignItems: 'center' }}
                                  >
                                    <span className="mai-action-row-lbl" style={{ flex: 1 }}>
                                      <strong>{res.label}</strong>
                                      <span style={{ display: 'block', fontSize: 11, color: 'var(--text-secondary)' }}>
                                        {res.message}
                                      </span>
                                    </span>
                                    <span className={`mai-status ${badgeClass}`}>{badgeLabel}</span>
                                    {res.status === 'awaiting_approval' && Boolean(res.rawAction) && (
                                      <div className="mai-action-btns" style={{ marginTop: 2 }}>
                                        <button
                                          type="button"
                                          className={res.destructive ? 'reject' : 'approve'}
                                          disabled={isConfirming}
                                          onClick={() => confirmMessageAction(m.id, res)}
                                        >
                                          {isConfirming ? 'Verifying...' : 'Confirm'}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => cancelMessageAction(m.id, res.id)}
                                        >
                                          Cancel
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                        {m.pendingClarification && m.pendingClarification.candidates.length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                            {m.pendingClarification.candidates.map((cand, idx) => (
                              <button
                                key={`${m.id}_cand_${cand.uid || cand.id || idx}`}
                                type="button"
                                className="mai-pill"
                                onClick={() => {
                                  if (!streaming && activeConv) {
                                    const clar = m.pendingClarification ?? null;
                                    pendingClarificationRef.current = clar;
                                    if (clar) {
                                      persistConversationMemory(activeConv.id, (prev) => ({
                                        ...prev,
                                        pendingClarification: clar,
                                      }));
                                    }
                                    void sendPrompt(cand.name);
                                  }
                                }}
                              >
                                {idx + 1}. {cand.name}
                              </button>
                            ))}
                          </div>
                        )}
                        {m.role === 'assistant' &&
                          !m.streaming &&
                          ((m.knowledgeContext && m.knowledgeContext.citations.length > 0) ||
                            m.skillPlan ||
                            m.capabilityReadiness ||
                            (m.auditorChallenges &&
                              m.auditorChallenges.some((c) => c.severity !== 'info'))) &&
                          (() => {
                            const readiness = m.capabilityReadiness ?? null;
                            const primarySkillId = m.skillPlan?.primarySkillId || readiness?.primarySkillId;
                            const primaryEntry = readiness?.entries.find((e) => e.skillId === primarySkillId);
                            const isClarificationRouting = Boolean(
                              m.skillPlan?.needsRoutingClarification || readiness?.needsRoutingClarification
                            );
                            const selectedSkillLabel = isClarificationRouting
                              ? 'Clarification Needed'
                              : m.skillPlan?.primarySkillName || primaryEntry?.skillName;
                            const execLabel = primaryEntry
                              ? formatExecutionStateLabel(primaryEntry.executionState)
                              : null;
                            const skillEvidenceLabel = primaryEntry
                              ? primaryEntry.evidenceSupportLevel
                              : m.knowledgeContext?.evidenceLevel || null;
                            const auditChallenges = m.auditorChallenges ?? [];
                            const primaryFlag = auditChallenges.find(
                              (c) => c.severity === 'blocker' || c.severity === 'warning'
                            );
                            const isAuditExpanded = Boolean(expandedAuditIds[m.id]);
                            const activatedEntries = readiness?.entries.filter((e) => e.activated) ?? [];
                            const validationLabel = primaryEntry
                              ? formatValidationStatusLabel(primaryEntry.validationStatus)
                              : 'Validation Details';

                            return (
                              <div
                                style={{
                                  marginTop: 8,
                                  paddingTop: 6,
                                  borderTop: '1px solid rgba(255,255,255,0.06)',
                                  display: 'flex',
                                  flexWrap: 'wrap',
                                  alignItems: 'center',
                                  gap: 5,
                                }}
                              >
                                {selectedSkillLabel && (
                                  <span
                                    style={{
                                      fontSize: 10,
                                      padding: '2px 6px',
                                      borderRadius: 4,
                                      background: isClarificationRouting
                                        ? 'rgba(245, 158, 11, 0.14)'
                                        : 'rgba(16, 185, 129, 0.12)',
                                      color: isClarificationRouting ? '#FCD34D' : '#6EE7B7',
                                      fontWeight: 600,
                                    }}
                                    title={`${m.skillPlan?.routingReason || ''}${m.skillPlan?.routingConfidence ? ` · Confidence: ${m.skillPlan.routingConfidence}` : ''}${m.methodologyNote ? ` · ${m.methodologyNote}` : ''}`}
                                  >
                                    {selectedSkillLabel}
                                  </span>
                                )}
                                {execLabel && (
                                  <span
                                    style={{
                                      fontSize: 10,
                                      padding: '2px 6px',
                                      borderRadius: 4,
                                      background:
                                        primaryEntry?.executionState === 'failed' ||
                                        primaryEntry?.executionState === 'unavailable'
                                          ? 'rgba(239, 68, 68, 0.14)'
                                          : primaryEntry?.executionState === 'awaiting_input' ||
                                              primaryEntry?.executionState === 'challenged'
                                            ? 'rgba(245, 158, 11, 0.14)'
                                            : 'rgba(148, 163, 184, 0.14)',
                                      color:
                                        primaryEntry?.executionState === 'failed' ||
                                        primaryEntry?.executionState === 'unavailable'
                                          ? '#FCA5A5'
                                          : primaryEntry?.executionState === 'awaiting_input' ||
                                              primaryEntry?.executionState === 'challenged'
                                            ? '#FCD34D'
                                            : '#CBD5E1',
                                      fontWeight: 600,
                                    }}
                                    title={readiness?.summaryNote || 'Actual tool & deterministic engine execution state'}
                                  >
                                    {execLabel}
                                  </span>
                                )}
                                {primaryFlag ? (
                                  <button
                                    key={`${m.id}_audit_${primaryFlag.code}`}
                                    type="button"
                                    onClick={() =>
                                      setExpandedAuditIds((prev) => ({
                                        ...prev,
                                        [m.id]: !prev[m.id],
                                      }))
                                    }
                                    aria-expanded={isAuditExpanded}
                                    style={{
                                      fontSize: 10,
                                      padding: '2px 6px',
                                      borderRadius: 4,
                                      border: 'none',
                                      cursor: 'pointer',
                                      background:
                                        primaryFlag.severity === 'blocker'
                                          ? 'rgba(239, 68, 68, 0.14)'
                                          : 'rgba(245, 158, 11, 0.14)',
                                      color: primaryFlag.severity === 'blocker' ? '#FCA5A5' : '#FCD34D',
                                      fontWeight: 600,
                                    }}
                                    title={`${describeAuditorChallenge(primaryFlag).explanation} (Click for capability readiness & audit details)`}
                                  >
                                    {describeAuditorChallenge(primaryFlag).severityLabel}:{' '}
                                    {describeAuditorChallenge(primaryFlag).label}
                                    {auditChallenges.filter((c) => c.severity !== 'info').length > 1
                                      ? ` (+${auditChallenges.filter((c) => c.severity !== 'info').length - 1})`
                                      : ''}
                                  </button>
                                ) : (readiness || auditChallenges.length > 0) ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedAuditIds((prev) => ({
                                        ...prev,
                                        [m.id]: !prev[m.id],
                                      }))
                                    }
                                    aria-expanded={isAuditExpanded}
                                    style={{
                                      fontSize: 10,
                                      padding: '2px 6px',
                                      borderRadius: 4,
                                      border: 'none',
                                      cursor: 'pointer',
                                      background: 'rgba(148, 163, 184, 0.12)',
                                      color: '#94A3B8',
                                      fontWeight: 600,
                                    }}
                                    title="Click to inspect capability readiness, execution state, and validation details"
                                  >
                                    {validationLabel}
                                  </button>
                                ) : null}
                                {skillEvidenceLabel && (
                                  <span
                                    style={{
                                      fontSize: 10,
                                      padding: '2px 6px',
                                      borderRadius: 4,
                                      background:
                                        skillEvidenceLabel === 'Not assessed'
                                          ? 'rgba(100, 116, 139, 0.16)'
                                          : skillEvidenceLabel === 'Unsupported or unavailable'
                                            ? 'rgba(239, 68, 68, 0.14)'
                                            : 'rgba(59, 130, 246, 0.14)',
                                      color:
                                        skillEvidenceLabel === 'Not assessed'
                                          ? '#94A3B8'
                                          : skillEvidenceLabel === 'Unsupported or unavailable'
                                            ? '#FCA5A5'
                                            : '#93C5FD',
                                      fontWeight: 600,
                                    }}
                                    title={
                                      primaryEntry?.evidenceBasis ||
                                      m.knowledgeContext?.evidenceBasis ||
                                      'Per-skill qualitative evidence assessment'
                                    }
                                  >
                                    {skillEvidenceLabel}
                                  </span>
                                )}
                                {m.knowledgeContext?.primarySpecialist && !isClarificationRouting && (
                                  <span
                                    style={{
                                      fontSize: 10,
                                      color: 'var(--text-secondary)',
                                      padding: '2px 4px',
                                    }}
                                    title={
                                      m.knowledgeContext.specialistAlignmentStatus === 'aligned'
                                        ? `Aligned with ${m.skillPlan?.primarySkillName || m.knowledgeContext.coordinatedWithSkillId || 'active skill plan'}`
                                        : 'Knowledge Centre specialist focus'
                                    }
                                  >
                                    {m.knowledgeContext.primarySpecialist}
                                  </span>
                                )}
                                {m.knowledgeContext?.citations.slice(0, 3).map((cite) => (
                                  <button
                                    key={`${m.id}_cite_${cite.entryId}`}
                                    type="button"
                                    className="mai-pill"
                                    style={{ fontSize: 10, padding: '2px 7px' }}
                                    title={`${cite.title} (${cite.sourceNames.join(', ')})`}
                                    onClick={() => {
                                      if (onOpenKnowledgeCentre) {
                                        onOpenKnowledgeCentre(cite.entryId);
                                      } else {
                                        onOpenModule?.('knowledge_centre');
                                      }
                                    }}
                                  >
                                    {cite.title}
                                  </button>
                                ))}
                                {onOpenKnowledgeCentre && m.knowledgeContext?.citations.length ? (
                                  <button
                                    type="button"
                                    style={{
                                      fontSize: 10,
                                      color: 'var(--text-secondary)',
                                      background: 'transparent',
                                      border: 'none',
                                      padding: '2px 4px',
                                      cursor: 'pointer',
                                      textDecoration: 'underline',
                                    }}
                                    onClick={() =>
                                      onOpenKnowledgeCentre(m.knowledgeContext?.citations[0]?.entryId ?? null)
                                    }
                                  >
                                    Knowledge Centre
                                  </button>
                                ) : null}
                                {isAuditExpanded &&
                                  (auditChallenges.length > 0 || activatedEntries.length > 0) && (
                                    <div
                                      style={{
                                        width: '100%',
                                        marginTop: 4,
                                        padding: '6px 8px',
                                        borderRadius: 5,
                                        background: 'rgba(15, 23, 42, 0.55)',
                                        border: '1px solid rgba(255,255,255,0.08)',
                                        fontSize: 10,
                                        color: 'var(--text-secondary)',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: 4,
                                      }}
                                    >
                                      {readiness && (
                                        <div style={{ paddingBottom: 4, borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                                          <strong style={{ color: '#E2E8F0' }}>
                                            Capability Readiness Summary:
                                          </strong>{' '}
                                          {readiness.summaryCounts.activatedCount} activated ·{' '}
                                          {readiness.summaryCounts.executedCount} executed ·{' '}
                                          {readiness.summaryCounts.notExecutedCount} unexecuted ·{' '}
                                          {readiness.summaryCounts.inactiveCount} inactive
                                          {readiness.requestEvidenceSupportLevel && (
                                            <span>
                                              {' '}
                                              · Request Evidence: {readiness.requestEvidenceSupportLevel}
                                            </span>
                                          )}
                                        </div>
                                      )}
                                      {activatedEntries.map((entry) => (
                                        <div
                                          key={`${m.id}_ready_${entry.skillId}`}
                                          style={{
                                            display: 'flex',
                                            flexDirection: 'column',
                                            gap: 1,
                                            paddingBottom: 2,
                                          }}
                                        >
                                          <div>
                                            <strong style={{ color: '#CBD5E1' }}>
                                              {entry.skillName}
                                            </strong>{' '}
                                            — {formatExecutionStateLabel(entry.executionState)} ·{' '}
                                            {entry.evidenceSupportLevel} ·{' '}
                                            {formatValidationStatusLabel(entry.validationStatus)}
                                            {entry.isSharedEvidence ? ' · Shared Engine' : ''}
                                          </div>
                                          {entry.evidenceBasis && (
                                            <div style={{ opacity: 0.78 }}>{entry.evidenceBasis}</div>
                                          )}
                                        </div>
                                      ))}
                                      {auditChallenges.map((ch) => {
                                        const disp = describeAuditorChallenge(ch);
                                        return (
                                          <div
                                            key={`${m.id}_diag_${ch.code}_${ch.summary.slice(0, 24)}`}
                                            style={{ paddingTop: 2, borderTop: '1px solid rgba(255,255,255,0.05)' }}
                                          >
                                            <strong
                                              style={{
                                                color:
                                                  ch.severity === 'blocker'
                                                    ? '#FCA5A5'
                                                    : ch.severity === 'warning'
                                                      ? '#FCD34D'
                                                      : '#93C5FD',
                                              }}
                                            >
                                              {disp.severityLabel} — {disp.label}
                                            </strong>
                                            <div>{ch.summary}</div>
                                            {ch.statisticalDetails && (
                                              <div style={{ opacity: 0.85, marginTop: 2 }}>
                                                {ch.statisticalDetails.testMethod} · α=
                                                {ch.statisticalDetails.alpha.toFixed(2)}
                                                {ch.statisticalDetails.pValue != null
                                                  ? ` · p=${ch.statisticalDetails.pValue.toFixed(3)}`
                                                  : ''}
                                                {ch.statisticalDetails.sampleSize != null
                                                  ? ` · N=${ch.statisticalDetails.sampleSize}`
                                                  : ''}
                                              </div>
                                            )}
                                          </div>
                                        );
                                      })}
                                      {m.skillPlan?.routingReason && (
                                        <div style={{ opacity: 0.75, paddingTop: 2, borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                                          Routing: {isClarificationRouting ? 'Clarification Needed' : m.skillPlan.routingReason}
                                          {m.skillPlan.routingConfidence
                                            ? ` (${m.skillPlan.routingConfidence} confidence)`
                                            : ''}
                                        </div>
                                      )}
                                    </div>
                                  )}
                              </div>
                            );
                          })()}
                        {m.isContext && (
                          <div style={{ display: 'flex', gap: 4, marginTop: 6 }}>
                            <button
                              type="button"
                              className={`mai-pill ${m.displayMode === 'summary' ? 'on' : ''}`}
                              onClick={() =>
                                setConversations((prev) =>
                                  prev.map((c) =>
                                    c.id === activeConv.id
                                      ? {
                                          ...c,
                                          messages: c.messages.map((msg) =>
                                            msg.id === m.id
                                              ? { ...msg, displayMode: 'summary', text: msg.summaryText || msg.text }
                                              : msg
                                          ),
                                        }
                                      : c
                                  )
                                )
                              }
                            >
                              Summary
                            </button>
                            <button
                              type="button"
                              className={`mai-pill ${m.displayMode === 'full' ? 'on' : ''}`}
                              onClick={() =>
                                setConversations((prev) =>
                                  prev.map((c) =>
                                    c.id === activeConv.id
                                      ? {
                                          ...c,
                                          messages: c.messages.map((msg) =>
                                            msg.id === m.id
                                              ? { ...msg, displayMode: 'full', text: msg.fullText || msg.text }
                                              : msg
                                          ),
                                        }
                                      : c
                                  )
                                )
                              }
                            >
                              Explain in Full
                            </button>
                          </div>
                        )}
                        {act && (
                          <div className="mai-action-card">
                            <div className="mai-action-hdr">
                              <span>{act.title}</span>
                              <span
                                className={`mai-status ${
                                  act.status === 'Completed' ? 'ok' : act.status === 'Rejected' || act.status === 'Cancelled' ? 'bad' : ''
                                }`}
                              >
                                {act.status}
                              </span>
                            </div>
                            <div style={{ color: 'var(--text-secondary)', marginBottom: 4 }}>{act.rationale}</div>
                            {act.unsupportedClauses && act.unsupportedClauses.length > 0 && (
                              <div style={{ fontSize: 11.5, color: '#FDE68A', marginBottom: 4 }}>
                                ⚠ Unsupported: {act.unsupportedClauses.join(' ')}
                              </div>
                            )}
                            {act.validationErrors && act.validationErrors.length > 0 && (
                              <div style={{ fontSize: 11.5, color: '#FCA5A5', marginBottom: 4 }}>
                                ✕ Validation: {act.validationErrors.join(' ')}
                              </div>
                            )}
                            <div style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>
                              Guard: {act.guard} · brokerExecutionSent: false
                            </div>
                            {act.status === 'Pending Approval' ? (
                              <div className="mai-action-btns">
                                <button
                                  type="button"
                                  className="approve"
                                  disabled={Boolean(act.validationErrors && act.validationErrors.length > 0)}
                                  onClick={() => {
                                    const ticket = 'ALT-' + Math.random().toString(36).slice(2, 7).toUpperCase();
                                    setConversations((prev) =>
                                      prev.map((c) =>
                                        c.id === activeConv.id
                                          ? {
                                              ...c,
                                              messages: c.messages.map((msg) =>
                                                msg.id === m.id && msg.proposedAction
                                                  ? {
                                                      ...msg,
                                                      proposedAction: { ...msg.proposedAction, status: 'Completed', ticket },
                                                    }
                                                  : msg
                                              ),
                                            }
                                          : c
                                      )
                                    );
                                    if (act.alertDraft && onApproveStructuredAlert) {
                                      onApproveStructuredAlert(act.alertDraft);
                                    } else {
                                      onApproveAlert(chart.symbol, act.price);
                                    }
                                  }}
                                >
                                  Confirm &amp; Activate
                                </button>
                                {act.alertDraft && onOpenAlertBuilderDraft && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onOpenAlertBuilderDraft(act.alertDraft!);
                                    }}
                                  >
                                    Inspect in Builder
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConversations((prev) =>
                                      prev.map((c) =>
                                        c.id === activeConv.id
                                          ? {
                                              ...c,
                                              messages: c.messages.map((msg) =>
                                                msg.id === m.id && msg.proposedAction
                                                  ? { ...msg, proposedAction: { ...msg.proposedAction, status: 'Rejected' } }
                                                  : msg
                                              ),
                                            }
                                          : c
                                      )
                                    )
                                  }
                                >
                                  Reject
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConversations((prev) =>
                                      prev.map((c) =>
                                        c.id === activeConv.id
                                          ? {
                                              ...c,
                                              messages: c.messages.map((msg) =>
                                                msg.id === m.id && msg.proposedAction
                                                  ? { ...msg, proposedAction: { ...msg.proposedAction, status: 'Cancelled' } }
                                                  : msg
                                              ),
                                            }
                                          : c
                                      )
                                    )
                                  }
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              act.ticket && (
                                <div style={{ marginTop: 6, fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--bull)' }}>
                                  Ticket: {act.ticket}
                                </div>
                              )
                            )}
                          </div>
                        )}
                        {m.status === 'error' && !m.streaming && (
                          <div className="mai-msg-actions always">
                            <button
                              type="button"
                              onClick={() => deleteMessage(m.id)}
                              style={{ color: '#FCA5A5' }}
                              title="Remove error message from chat"
                            >
                              ✕ Remove
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const prevUser = activeConv.messages
                                  .slice(0, idx)
                                  .reverse()
                                  .find((x) => x.role === 'user');
                                if (prevUser) {
                                  deleteMessage(m.id);
                                  sendPrompt(prevUser.text);
                                }
                              }}
                            >
                              ↻ Retry
                            </button>
                          </div>
                        )}
                        {m.role === 'assistant' && m.status !== 'error' && !m.streaming && (
                          <div className="mai-msg-actions">
                            <button
                              type="button"
                              onClick={() => {
                                try {
                                  navigator.clipboard?.writeText(m.text);
                                } catch {
                                  // ignore
                                }
                                setCopiedId(m.id);
                                setTimeout(() => setCopiedId(null), 1200);
                              }}
                            >
                              {copiedId === m.id ? '✓ Copied' : 'Copy'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const prevUser = activeConv.messages
                                  .slice(0, idx)
                                  .reverse()
                                  .find((x) => x.role === 'user');
                                if (prevUser) sendPrompt(prevUser.text);
                              }}
                            >
                              ↻ Regenerate
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteMessage(m.id)}
                              title="Remove message from chat"
                            >
                              ✕ Remove
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
              <div ref={msgEndRef} />
            </div>
            {showScrollDown && (
              <button
                type="button"
                className="mai-scroll-bottom-btn"
                onClick={() => scrollToBottom('smooth')}
                title="Scroll to latest message"
                aria-label="Scroll to latest message"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 5v14M5 12l7 7 7-7" />
                </svg>
              </button>
            )}
          </div>

          {attachment && (
            <div className="mai-attach-bar">
              <span>
                📄 {attachment.name} ({attachment.chars.toLocaleString()} chars extracted)
              </span>
              <button type="button" onClick={() => setAttachment(null)} style={{ color: 'var(--bear)' }}>
                Discard
              </button>
            </div>
          )}

          <div className="mai-composer-shell">
            <div className="mai-qchips">
              {primaryChips.map((ch) => (
                <button type="button"
                  key={ch.label}
                  className={`mai-qchip ${ch.featured ? 'featured' : ''}`}
                  onClick={() => {
                    voiceUsedForInputRef.current = false;
                    void sendPrompt(ch.prompt);
                  }}
                  title={ch.prompt}
                >
                  {ch.featured && <span className="mai-neon-dot" aria-hidden="true" />}
                  <span>{ch.label}</span>
                </button>
              ))}
              {showMoreChips &&
                extraChips.map((ch) => (
                  <button type="button"
                    key={ch.label}
                    className="mai-qchip"
                    onClick={() => {
                      voiceUsedForInputRef.current = false;
                      void sendPrompt(ch.prompt);
                    }}
                    title={ch.prompt}
                  >
                    <span>{ch.label}</span>
                  </button>
                ))}
              <button type="button"
                className="mai-qchip more"
                onClick={() => setShowMoreChips((v) => !v)}
              >
                {showMoreChips ? 'Less ⌃' : `+${extraChips.length} more ⌄`}
              </button>
            </div>

            <div className="mai-card-stack">
              <div className="mai-card-subbar">
                <button type="button"
                  className="mai-subbar-btn"
                  onClick={() => {
                    createNewConversation();
                    setModeOpen(false);
                    textareaRef.current?.focus();
                  }}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    <title>New chat</title>
                    <path d="M12 20h9" />
                    <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
                  </svg>
                  <span>New chat</span>
                </button>
                {activeConv && activeConv.messages.length > 0 && (
                  <button type="button"
                    className="mai-subbar-btn"
                    onClick={clearCurrentChat}
                    title="Clear all messages in this chat"
                  >
                    <span>Clear chat</span>
                  </button>
                )}
                <button
                  type="button"
                  className={`mai-subbar-btn mai-auto-apply-btn ${autoApply ? 'on' : ''}`}
                  onClick={() => setAutoApply((v) => !v)}
                  title="Automatically apply safe chart actions (indicators, drawings, trendlines) emitted by MEVO AI"
                >
                  <span>{autoApply ? '⚡ Auto-Apply: ON' : 'Auto-Apply: OFF'}</span>
                </button>
              </div>

              <div className="mai-quant-card">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.json,.txt,.log,.pdf"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    if (f.size > 5 * 1024 * 1024) {
                      onToast('File exceeds 5 MB limit');
                      return;
                    }
                    const reader = new FileReader();
                    reader.onload = (ev) => {
                      const raw = String(ev.target?.result || '');
                      setAttachment({ name: f.name, size: f.size, chars: raw.length, content: raw.slice(0, 6000) });
                      onToast(`Attached ${f.name}`);
                    };
                    reader.readAsText(f);
                    e.target.value = '';
                  }}
                />
                <textarea
                  ref={textareaRef}
                  className="quant-composer-textarea resize-y min-h-28 max-h-64"
                  rows={4}
                  value={inputVal}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (!val.trim()) {
                      voiceUsedForInputRef.current = false;
                    }
                    setInputVal(val);
                    const el = e.currentTarget;
                    el.style.height = 'auto';
                    const next = Math.min(256, Math.max(112, el.scrollHeight));
                    el.style.height = `${next}px`;
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      sendPrompt(inputVal);
                    }
                  }}
                  placeholder="Reply to Quant"
                />

                <div className="mai-quant-footer">
                  <div className="mai-quant-left" ref={modeAnchorRef}>
                    {modeOpen && (
                      <div className="mai-mode-pop" role="listbox" aria-label="Connected AI Models">
                        <div className="mai-model-hdr">
                          <span>
                            CONNECTED MODELS ({connectedModels.length})
                          </span>
                          <button type="button"
                            onClick={() => void fetchConnectedModels(true)}
                            style={{ padding: '2px 6px', fontSize: 11, fontFamily: 'var(--font-mono)' }}
                            title="Refresh connected AI models"
                          >
                            {modelsLoading ? '…' : '↻ Refresh'}
                          </button>
                        </div>

                        <button type="button"
                          className={`mai-model-row ${selectedModelId === 'auto' ? 'active' : ''}`}
                          onClick={() => {
                            setSelectedModelId('auto');
                            setModeOpen(false);
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, minWidth: 0 }}>
                            <span className="mai-model-dot auto" />
                            <div style={{ minWidth: 0 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <strong style={{ fontSize: 12.5, fontWeight: 600 }}>Auto</strong>
                                <span className="mai-model-badge">TASK ROUTER</span>
                              </div>
                              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.4, marginTop: 2 }}>
                                Chooses the best model for the current task
                              </div>
                            </div>
                          </div>
                          {selectedModelId === 'auto' && <span style={{ color: 'var(--brass-bright)', fontWeight: 700 }}>✓</span>}
                        </button>

                        {connectedModels.length > 0 ? (
                          connectedModels.map((model) => (
                            <button type="button"
                              key={model.id}
                              className={`mai-model-row ${selectedModelId === model.id ? 'active' : ''}`}
                              onClick={() => {
                                setSelectedModelId(model.id);
                                setModeOpen(false);
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, minWidth: 0 }}>
                                <span className="mai-model-dot" />
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                    <strong style={{ fontSize: 12.5, fontWeight: 600 }}>{model.label}</strong>
                                    <span className="mai-model-badge">{model.badge}</span>
                                  </div>
                                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.4, marginTop: 2 }}>
                                    {model.description}
                                  </div>
                                </div>
                              </div>
                              {selectedModelId === model.id && (
                                <span style={{ color: 'var(--brass-bright)', fontWeight: 700 }}>✓</span>
                              )}
                            </button>
                          ))
                        ) : (
                          <div className="mai-model-empty">
                            {modelsLoading
                              ? 'Checking server AI model connections…'
                              : modelsError || 'No connected AI models found on the server.'}
                          </div>
                        )}
                      </div>
                    )}
                    <button type="button"
                      className="mai-icon-sq"
                      onClick={() => {
                        fileInputRef.current?.click();
                      }}
                      title="Attach .csv, .json, .txt, .log, .pdf (max 5 MB)"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <title>Attach file</title>
                        <path d="M12 5v14M5 12h14" />
                      </svg>
                    </button>

                    <button type="button"
                      className="mai-auto-btn"
                      onClick={() => setModeOpen((v) => !v)}
                      title={
                        selectedModelId === 'auto'
                          ? 'Auto — AI chooses the best model for the current task'
                          : `Active model: ${connectedModels.find((m) => m.id === selectedModelId)?.label || selectedModelId}`
                      }
                    >
                      <span
                        className={`mai-model-dot ${
                          connectedModels.length === 0 ? 'off' : selectedModelId === 'auto' ? 'auto' : ''
                        }`}
                        style={{ marginTop: 0 }}
                      />
                      <span>
                        {selectedModelId === 'auto'
                          ? 'Auto'
                          : connectedModels.find((m) => m.id === selectedModelId)?.shortLabel || selectedModelId}
                      </span>
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <title>Select model</title>
                        <path d="m6 9 6 6 6-6" />
                      </svg>
                    </button>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    {streaming ? (
                      <button type="button" className="mai-stop-sq" onClick={stopStream} title="Stop generation">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                          <title>Stop generation</title>
                          <rect x="6" y="6" width="12" height="12" rx="2" />
                        </svg>
                      </button>
                    ) : inputVal.trim().length > 0 ? (
                      <>
                        <button type="button"
                          className={`mai-mic-btn ${listening ? 'listening' : ''}`}
                          onClick={handleMicToggle}
                          title="Voice Dictation"
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                            <title>Voice dictation</title>
                            <rect x="9" y="3" width="6" height="11" rx="3" />
                            <path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8" />
                          </svg>
                        </button>
                        <button type="button"
                          className="mai-send-arrow"
                          onClick={() => sendPrompt(inputVal)}
                          title="Send (Enter)"
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                            <title>Send prompt</title>
                            <path d="M12 19V5M5 12l7-7 7 7" />
                          </svg>
                        </button>
                      </>
                    ) : (
                      <button type="button"
                        className={`mai-mic-btn ${listening ? 'listening' : ''}`}
                        onClick={handleMicToggle}
                        title="Voice Dictation"
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                          <title>Voice dictation</title>
                          <rect x="9" y="3" width="6" height="11" rx="3" />
                          <path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8" />
                        </svg>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {historyOpen && (
            <div className="mai-history">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <strong style={{ fontSize: 13, color: 'var(--text-primary)' }}>Saved Conversations</strong>
                <button type="button" onClick={() => setHistoryOpen(false)}>✕</button>
              </div>
              <input
                value={histSearch}
                onChange={(e) => setHistSearch(e.target.value)}
                placeholder="Search threads by title or symbol…"
              />
              <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
                {filteredHistory.length ? (
                  filteredHistory.map((x) => (
                    /* biome-ignore lint/a11y/useSemanticElements: history row wraps nested rename and delete buttons */
                    <div
                      key={x.id}
                      role="button"
                      tabIndex={0}
                      className={`mai-hist-item ${x.id === activeConv?.id ? 'active' : ''}`}
                      onClick={() => {
                        if (editingHistId === x.id) return;
                        activeConvIdRef.current = x.id;
                        approvalControllerRef.current.invalidateAllExcept(x.id);
                        setActiveConvId(x.id);
                        setHistoryOpen(false);
                      }}
                      onKeyDown={(e) => {
                        if (editingHistId === x.id) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          activeConvIdRef.current = x.id;
                          approvalControllerRef.current.invalidateAllExcept(x.id);
                          setActiveConvId(x.id);
                          setHistoryOpen(false);
                        }
                      }}
                    >
                      {editingHistId === x.id ? (
                        <>
                          <input
                            value={editHistTitle}
                            onChange={(e) => setEditHistTitle(e.target.value)}
                            onClick={(e) => e.stopPropagation()}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                setConversations((prev) =>
                                  prev.map((c) =>
                                    c.id === x.id ? { ...c, title: editHistTitle.trim() || c.title } : c
                                  )
                                );
                                setEditingHistId(null);
                              }
                            }}
                            style={{ flex: 1, padding: '4px 8px', fontSize: 12.5 }}
                            ref={(el) => {
                              if (el && document.activeElement !== el) el.focus();
                            }}
                          />
                          <button type="button"
                            className="mai-pill on"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConversations((prev) =>
                                prev.map((c) =>
                                  c.id === x.id ? { ...c, title: editHistTitle.trim() || c.title } : c
                                )
                              );
                              setEditingHistId(null);
                            }}
                          >
                            Save
                          </button>
                        </>
                      ) : (
                        <>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div
                              style={{
                                fontWeight: 600,
                                fontSize: 12.5,
                                color: 'var(--text-primary)',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                              }}
                            >
                              {x.title}
                            </div>
                            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                              {x.symbol || ''} · {x.messages.length} msgs · {x.updatedAt}
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: 4 }}>
                            <button type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingHistId(x.id);
                                setEditHistTitle(x.title);
                              }}
                              title="Rename"
                            >
                              ✎
                            </button>
                            <button type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                approvalControllerRef.current.invalidateConversation(x.id);
                                const next = conversations.filter((c) => c.id !== x.id);
                                conversationsRef.current = next;
                                setConversations(next);
                                if (activeConvId === x.id) {
                                  const nextId = next[0]?.id || null;
                                  activeConvIdRef.current = nextId;
                                  approvalControllerRef.current.invalidateAllExcept(nextId);
                                  setActiveConvId(nextId);
                                }
                              }}
                              title="Delete"
                              style={{ color: 'var(--bear)' }}
                            >
                              ✕
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  ))
                ) : (
                  <div style={{ fontSize: 12.5, color: 'var(--text-muted)', padding: 12 }}>No matching conversations.</div>
                )}
              </div>
            </div>
          )}
        </aside>
      )}

    </>
  );
};
