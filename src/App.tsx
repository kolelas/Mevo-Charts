import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BottomDock } from './components/BottomDock';
import { ChartGrid } from './components/ChartGrid';
import { LazyModuleBoundary, lazyWithRetry as lazy, OpenedOnceGate } from './components/LazyModuleBoundary';
import { LeftRail } from './components/LeftRail';
import { RightDock } from './components/RightDock';
import { computeMarketRegimeReport, REGIME_LABELS } from './engine/intelligence/regime';
import { evaluateSymbolDataQuality, QUALITY_STATE_LABELS } from './engine/intelligence/dataQuality';
import { loadEvidenceRecords, MAX_EVIDENCE_RECORDS, saveEvidenceRecords } from './engine/intelligence/evidence';
import { loadResearchPackages, saveResearchPackages } from './engine/intelligence/researchPackages';
import type { EvidenceRecord, ResearchPackageRecord } from './engine/intelligence/types';
import {
  calendarAlertEngine,
  calendarEngineManager,
  type CalendarEvent,
} from './engine/calendar';
import {
  computeJournalAnalytics,
  createFillLeg,
  recalculateTradeMetrics,
} from './engine/journal/calculations';
import {
  generateJournalId,
  loadJournalNotes,
  loadJournalTrades,
  saveJournalNotes,
  saveJournalTrades,
} from './engine/journal/storage';
import {
  JOURNAL_SCHEMA_VERSION,
  type JournalStandaloneNote,
  type JournalTradeRecord,
} from './engine/journal/types';

import type {
  ChartSettingsCategory,
  ChartSettingsSnapshot,
} from './components/settings/ChartSettingsPanel';

const ChartSettingsPanel = lazy(() =>
  import('./components/settings/ChartSettingsPanel').then((m) => ({ default: m.ChartSettingsPanel }))
);
const DrawingPropertiesPanel = lazy(() =>
  import('./components/DrawingPropertiesPanel').then((m) => ({ default: m.DrawingPropertiesPanel }))
);
const IndicatorModal = lazy(() =>
  import('./components/IndicatorModal').then((m) => ({ default: m.IndicatorModal }))
);
const MevoAiDrawer = lazy(() =>
  import('./components/MevoAiDrawer').then((m) => ({ default: m.MevoAiDrawer }))
);
const AlertBuilderModal = lazy(() =>
  import('./components/alerts/AlertBuilderModal').then((m) => ({ default: m.AlertBuilderModal }))
);
const NotificationCentre = lazy(() =>
  import('./components/alerts/NotificationCentre').then((m) => ({ default: m.NotificationCentre }))
);
const CompareModal = lazy(() =>
  import('./components/Modals').then((m) => ({ default: m.CompareModal }))
);
const InsertPopover = lazy(() =>
  import('./components/Modals').then((m) => ({ default: m.InsertPopover }))
);
const ShortcutsModal = lazy(() =>
  import('./components/Modals').then((m) => ({ default: m.ShortcutsModal }))
);
const GoogleDriveAuditModal = lazy(() =>
  import('./components/GoogleDriveAuditModal').then((m) => ({ default: m.GoogleDriveAuditModal }))
);
const WorkspaceManagerModal = lazy(() =>
  import('./components/Modals').then((m) => ({ default: m.WorkspaceManagerModal }))
);
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
const SymbolSelectorModal = lazy(() =>
  import('./components/SymbolSelectorModal').then((m) => ({ default: m.SymbolSelectorModal }))
);
const ScriptStudioModal = lazy(() =>
  import('./components/ScriptStudioModal').then((m) => ({ default: m.ScriptStudioModal }))
);
const QuantLabModal = lazy(() =>
  import('./components/quant/QuantLabModal').then((m) => ({ default: m.QuantLabModal }))
);
const MarketScannerModal = lazy(() =>
  import('./components/scanner/MarketScannerModal').then((m) => ({ default: m.MarketScannerModal }))
);
const EventDetailModal = lazy(() =>
  import('./components/calendar/EventDetailModal').then((m) => ({ default: m.EventDetailModal }))
);
const FundamentalModal = lazy(() =>
  import('./components/fundamentals/FundamentalModal').then((m) => ({ default: m.FundamentalModal }))
);
const JournalWorkspaceModal = lazy(() =>
  import('./components/journal/JournalWorkspaceModal').then((m) => ({ default: m.JournalWorkspaceModal }))
);
const ReplaySessionsModal = lazy(() =>
  import('./components/replay/ReplaySessionsModal').then((m) => ({ default: m.ReplaySessionsModal }))
);
const IntelligenceHubModal = lazy(() =>
  import('./components/intelligence/IntelligenceHubModal').then((m) => ({ default: m.IntelligenceHubModal }))
);
const KnowledgeCentreModal = lazy(() =>
  import('./components/knowledge/KnowledgeCentreModal').then((m) => ({ default: m.KnowledgeCentreModal }))
);
const ReplayControlBar = lazy(() =>
  import('./components/replay/ReplayControlBar').then((m) => ({ default: m.ReplayControlBar }))
);
const CalendarWorkspace = lazy(() =>
  import('./components/calendar/CalendarWorkspace').then((m) => ({ default: m.CalendarWorkspace }))
);
import {
  buildReplayDataSourceIdentity,
  buildReplayEventMarkers,
  buildReplayInspectionSnapshot,
  computeIndicatorWarmupReport,
  computeReplayStartPosition,
  detectHistoricalGaps,
  duplicateReplaySession,
  findSessionJumpTimestamp,
  generateReplayId,
  loadReplaySessions,
  REPLAY_SCHEMA_VERSION,
  REPLAY_SPEED_OPTIONS,
  saveReplaySessions,
  seekReplayBarTimestamp,
  sliceBarsAtReplayTimestamp,
  stepReplayDelta,
  stepReplayTimestamp,
  upsertReplaySession,
  type ReplayAnnotation,
  type ReplayRuntimeState,
  type ReplaySessionRecord,
} from './engine/replay';
import {
  Activity,
  BarChart3,
  Bell,
  BookOpen,
  CalendarDays,
  Code2,
  Crosshair,
  FolderKanban,
  GitCompare,
  GraduationCap,
  HelpCircle,
  History,
  Layers,
  LayoutGrid,
  Palette,
  PanelBottom,
  PanelRight,
  PinOff,
  Save,
  Search,
  Settings,
  Sigma,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { MobileModulesSheet, type MobileModuleItem } from './components/MobileModulesSheet';
import { MevoAiFloatingButton } from './components/MevoAiFloatingButton';
import { RightToolRail } from './components/RightToolRail';
import { UndockedContainer } from './components/docking/UndockedContainer';
import {
  DockableModuleOverlay,
  ModuleDockIcons,
} from './components/docking/DockableModuleOverlay';
import {
  DOCKABLE_MODULE_META,
  loadDockingStates,
  saveDockingStates,
  type DockLocation,
  type DockingStateMap,
} from './engine/docking/dockingManager';
import { TopBar } from './components/TopBar';
import {
  ChartTabBar,
  type ClosedChartTabEntry,
  type HeaderWidgetPrefs,
  type TabMenuViewId,
} from './components/ChartTabBar';
import {
  AlertEngineManager,
  createQuickPriceAlert,
  type AlertEngineSnapshot,
  type InstitutionalAlert,
} from './engine/alerts';
import { compositeChartLayers, type ChartLayerCanvases } from './engine/chartRenderer';
import { ChartHistoryManager } from './engine/drawings/history';
import { IND_CATALOG } from './engine/indicators';
import { loadIndicatorDefaults, resolveNewIndicatorConfig } from './engine/indicatorDefaults';
import {
  DEFAULT_BINANCE_SYMBOLS,
  feedModeToMarketType,
  MarketDataAdapter,
  seriesKeyOf,
  SYNTHETIC_INSTRUMENTS,
} from './engine/marketData';
import { loadFavorites, loadWatchlists } from './engine/scanner/storage';
import { evictChartPerformanceState, perfDiagnostics } from './engine/perfCache';
import { DEFAULT_FOOTPRINT_SETTINGS } from './engine/orderflow/footprint';
import { marketTypeToProviderId, providerIdToMarketType } from './engine/providers';
import {
  DEFAULT_SHORTCUTS,
  isEditableTarget,
  loadShortcuts,
  matchesShortcutEvent,
  saveShortcuts,
} from './engine/shortcuts';
import {
  createWorkspaceRecord,
  deserializeChartConfig,
  duplicateWorkspaceRecord,
  LocalStorageSettingsRepository,
  LocalStorageWorkspaceRepository,
  renameWorkspaceRecord,
  resolveChartPreferences,
  updateWorkspaceRecord,
} from './engine/storage';
import {
  anchorDrawingWithTimestamps,
  computeSyncedRangeForChart,
  findNearestBarIndexByTimestamp,
  sanitizeSharedCrosshair,
} from './engine/sync';
import {
  applyTemplateToChart,
  createTemplateFromChart,
  loadChartTemplates,
  resetTemplatesToDefaults,
  saveChartTemplates,
} from './engine/templates';
import { isTimeframeSupportedOnMarket, normalizeTimeframe } from './engine/timeframes';
import type {
  Bar,
  BottomTab,
  ChartAppearancePrefs,
  ChartConfig,
  ChartTemplateRecord,
  ChartType,
  ContinuousContractType,
  DrawingGroup,
  DrawingObject,
  DrawingTool,
  FeedMode,
  IndicatorConfig,
  LayoutCount,
  MagnetMode,
  MarketType,
  MevoSettings,
  PaperTrade,
  PriceScaleMode,
  RightTab,
  SavedWorkspace,
  ScaleConfig,
  SeriesType,
  SessionOverlayConfig,
  SettingsCategory,
  SharedCrosshairState,
  ShortcutBinding,
  SnapTarget,
  SyncState,
  TimeAxisConfig,
  Timeframe,
  UiThemeId,
  VisibleTimeRange,
  WorkspaceRecord,
} from './types/mevo';

function makeChart(
  symbol = 'BTCUSDT',
  tf: Timeframe = '1h',
  extra: Partial<ChartConfig> = {}
): ChartConfig {
  const marketType: MarketType = extra.marketType || 'spot';
  const safeTf = normalizeTimeframe(tf);
  return {
    id: 'c_' + Math.random().toString(36).slice(2, 8),
    symbol,
    tf: isTimeframeSupportedOnMarket(safeTf, marketType) ? safeTf : '1m',
    providerId: extra.providerId || marketTypeToProviderId(marketType),
    marketType,
    seriesType: extra.seriesType || 'kline',
    contractType: extra.contractType || 'PERPETUAL',
    pair: extra.pair || symbol,
    type: extra.type || 'candle',
    logScale: extra.logScale ?? false,
    autoScale: extra.autoScale ?? true,
    scaleMult: extra.scaleMult ?? 1,
    viewCount: extra.viewCount ?? 140,
    offset: extra.offset ?? 0,
    compareSym: extra.compareSym ?? null,
    showStructure: extra.showStructure ?? false,
    showFootprint: extra.showFootprint ?? false,
    ...(extra.footprintSettings ? { footprintSettings: extra.footprintSettings } : {}),
    ...(extra.appearance ? { appearance: extra.appearance } : {}),
    ...(extra.scaleConfig ? { scaleConfig: extra.scaleConfig } : {}),
    ...(extra.timeAxisConfig ? { timeAxisConfig: extra.timeAxisConfig } : {}),
    ...(extra.sessionConfig ? { sessionConfig: extra.sessionConfig } : {}),
    ...(extra.drawingGroups ? { drawingGroups: extra.drawingGroups } : {}),
    ...(extra.futureOffsetBars != null ? { futureOffsetBars: extra.futureOffsetBars } : {}),
    indicators: extra.indicators || [
      { uid: 'i1', id: 'ema', period: 20, color: '#2563EB', width: 1.4, visible: true },
      { uid: 'i2', id: 'vwap', period: 0, color: '#60A5FA', width: 1.2, visible: true },
      { uid: 'i3', id: 'rsi', period: 14, color: '#2563EB', width: 1.3, visible: true },
    ],
    drawings: extra.drawings || [],
    tempDraw: null,
    hoverBarIdx: null,
    hoverY: null,
  };
}

function defaultSymbolForMarket(market: MarketType): {
  symbol: string;
  pair: string;
  contractType: ContinuousContractType;
} {
  if (market === 'coinm') {
    return { symbol: 'BTCUSD_PERP', pair: 'BTCUSD', contractType: 'PERPETUAL' };
  }
  if (market === 'synthetic') {
    return { symbol: 'SYNTH-BTC', pair: 'SYNTH-BTC', contractType: 'PERPETUAL' };
  }
  return { symbol: 'BTCUSDT', pair: 'BTCUSDT', contractType: 'PERPETUAL' };
}

function mapSymbolForMarket(sym: string, targetMarket: MarketType): {
  symbol: string;
  pair: string;
} {
  const upper = sym.toUpperCase();
  if (targetMarket === 'coinm') {
    if (upper.includes('ETH')) return { symbol: 'ETHUSD_PERP', pair: 'ETHUSD' };
    if (upper.includes('SOL')) return { symbol: 'SOLUSD_PERP', pair: 'SOLUSD' };
    if (upper.includes('BNB')) return { symbol: 'BNBUSD_PERP', pair: 'BNBUSD' };
    return { symbol: 'BTCUSD_PERP', pair: 'BTCUSD' };
  }
  if (targetMarket === 'synthetic') {
    if (upper.includes('ETH')) return { symbol: 'SYNTH-ETH', pair: 'SYNTH-ETH' };
    if (upper.includes('XAU')) return { symbol: 'SYNTH-XAU', pair: 'SYNTH-XAU' };
    if (upper.includes('ZAR')) return { symbol: 'SYNTH-ZAR', pair: 'SYNTH-ZAR' };
    return { symbol: 'SYNTH-BTC', pair: 'SYNTH-BTC' };
  }
  if (upper.startsWith('SYNTH-') || upper.endsWith('_PERP') || upper.includes('USD_')) {
    if (upper.includes('ETH')) return { symbol: 'ETHUSDT', pair: 'ETHUSDT' };
    if (upper.includes('SOL')) return { symbol: 'SOLUSDT', pair: 'SOLUSDT' };
    if (upper.includes('BNB')) return { symbol: 'BNBUSDT', pair: 'BNBUSDT' };
    return { symbol: 'BTCUSDT', pair: 'BTCUSDT' };
  }
  return { symbol: upper, pair: upper };
}

export default function App() {
  const settingsRepoRef = useRef(new LocalStorageSettingsRepository());
  const workspaceRepoRef = useRef(new LocalStorageWorkspaceRepository());

  const initialBootRef = useRef<{
    settings: MevoSettings;
    workspaces: WorkspaceRecord[];
    activeWorkspaceId: string | null;
    restoredWs: WorkspaceRecord | null;
    storageWarning: string | null;
  } | null>(null);

  if (!initialBootRef.current) {
    const sRes = settingsRepoRef.current.load();
    const wRes = workspaceRepoRef.current.loadState();
    const settings = sRes.data!;
    const workspaces = wRes.data!.workspaces;
    const activeWorkspaceId = wRes.data!.activeWorkspaceId;
    const targetRestoreId = settings.general.restoreLastWorkspace
      ? activeWorkspaceId
      : settings.general.defaultWorkspaceId;
    const restoredWs = targetRestoreId
      ? workspaces.find((w) => w.id === targetRestoreId) || null
      : null;
    const warning = sRes.error || wRes.error || null;
    initialBootRef.current = {
      settings,
      workspaces,
      activeWorkspaceId: restoredWs?.id ?? activeWorkspaceId,
      restoredWs,
      storageWarning: warning,
    };
  }

  const boot = initialBootRef.current;
  const initialFeedMode: FeedMode = boot.restoredWs?.feedMode || (
    boot.settings.general.defaultProviderId === 'binance-usdm'
      ? 'binance-usdm'
      : boot.settings.general.defaultProviderId === 'binance-coinm'
        ? 'binance-coinm'
        : boot.settings.general.defaultProviderId === 'synthetic-demo'
          ? 'synthetic'
          : 'binance-spot'
  );

  const adapterRef = useRef<MarketDataAdapter>(new MarketDataAdapter(initialFeedMode));
  const adapter = adapterRef.current;

  const [settings, setSettings] = useState<MevoSettings>(boot.settings);
  const [storageWarning, setStorageWarning] = useState<string | null>(boot.storageWarning);
  const [feedMode, setFeedMode] = useState<FeedMode>(initialFeedMode);
  const [dataRevision, setDataRevision] = useState(0);

  const [layout, setLayout] = useState<LayoutCount>(
    boot.restoredWs?.layout ?? boot.settings.interface.preferredStartupLayout
  );
  const [charts, setCharts] = useState<ChartConfig[]>(() => {
    if (boot.restoredWs && boot.restoredWs.charts.length > 0) {
      return boot.restoredWs.charts.map(deserializeChartConfig);
    }
    const mkt = providerIdToMarketType(boot.settings.general.defaultProviderId);
    const defSym = boot.settings.general.defaultSymbol || defaultSymbolForMarket(mkt).symbol;
    return [
      makeChart(defSym, boot.settings.general.defaultTimeframe, {
        providerId: boot.settings.general.defaultProviderId,
        marketType: mkt,
        pair: defSym,
        seriesType: 'kline',
        contractType: 'PERPETUAL',
        type: boot.settings.general.defaultChartType,
        logScale: boot.settings.behaviour.defaultLogScale,
        autoScale: boot.settings.behaviour.defaultAutoScale,
        viewCount: boot.settings.behaviour.defaultViewCount,
        showStructure: boot.settings.behaviour.defaultShowStructure,
      }),
    ];
  });
  const [focusedIdx, setFocusedIdx] = useState<number>(boot.restoredWs?.focusedIdx ?? 0);

  const [tool, setTool] = useState<DrawingTool>('cursor');
  const [showDrawings, setShowDrawings] = useState<boolean>(
    boot.restoredWs?.display.showDrawings ?? boot.settings.behaviour.defaultShowDrawings
  );
  const [showVP, setShowVP] = useState<boolean>(
    boot.restoredWs?.display.showVP ?? boot.settings.behaviour.defaultShowVP
  );
  const [showSessions, setShowSessions] = useState<boolean>(
    boot.restoredWs?.display.showSessions ?? boot.settings.behaviour.defaultShowSessions
  );
  const [sync, setSync] = useState<SyncState>(
    boot.restoredWs?.sync ?? { ...boot.settings.behaviour.defaultSync }
  );
  const [sharedCrosshair, setSharedCrosshair] = useState<SharedCrosshairState | null>(null);

  const [rightTab, setRightTab] = useState<RightTab>(
    boot.restoredWs?.dock.rightTab ?? boot.settings.interface.defaultRightTab
  );
  const [bottomTab, setBottomTab] = useState<BottomTab>(
    boot.restoredWs?.dock.bottomTab ?? boot.settings.interface.defaultBottomTab
  );
  const [rightCollapsed, setRightCollapsed] = useState(
    boot.restoredWs?.dock.rightCollapsed ?? boot.settings.interface.defaultRightCollapsed
  );
  const [bottomCollapsed, setBottomCollapsed] = useState(
    boot.restoredWs?.dock.bottomCollapsed ?? boot.settings.interface.defaultBottomCollapsed
  );
  const [rightWidth, setRightWidth] = useState(
    boot.restoredWs?.dock.rightWidth ?? boot.settings.interface.defaultRightWidth
  );
  const [bottomHeight, setBottomHeight] = useState(
    boot.restoredWs?.dock.bottomHeight ?? boot.settings.interface.defaultBottomHeight
  );

  const [replay, setReplay] = useState<ReplayRuntimeState>({
    active: false,
    playing: false,
    sessionId: null,
    currentTimestampMs: null,
    startTimestampMs: null,
    speedMs: 420,
    multiChartSync: true,
    showMarkers: true,
    timezone: 'UTC',
  });
  const [replaySessionsOpen, setReplaySessionsOpen] = useState(false);
  const [replaySessions, setReplaySessions] = useState<ReplaySessionRecord[]>(() => loadReplaySessions().sessions);
  const [journalOpen, setJournalOpen] = useState(false);
  const [journalTrades, setJournalTrades] = useState<JournalTradeRecord[]>(() => loadJournalTrades().trades);
  const [journalNotesList, setJournalNotesList] = useState<JournalStandaloneNote[]>(() => loadJournalNotes());
  const [sessionAnnotations, setSessionAnnotations] = useState<ReplayAnnotation[]>([]);
  const [intelligenceOpen, setIntelligenceOpen] = useState(false);
  const [knowledgeOpen, setKnowledgeOpen] = useState(false);
  const [knowledgeFocusEntryId, setKnowledgeFocusEntryId] = useState<string | null>(null);
  const [evidenceBoot] = useState(() => loadEvidenceRecords());
  const [evidenceRecords, setEvidenceRecords] = useState<EvidenceRecord[]>(() => evidenceBoot.records);
  const [evidenceNotice, setEvidenceNotice] = useState<{
    kind: 'warning' | 'error';
    message: string;
    omittedCount: number;
  } | null>(() =>
    evidenceBoot.warning
      ? {
          kind: 'warning',
          message: evidenceBoot.warning,
          omittedCount: Math.max(0, evidenceBoot.records.length - MAX_EVIDENCE_RECORDS),
        }
      : null
  );
  const [packagesBoot] = useState(() => loadResearchPackages());
  const [researchPackages, setResearchPackages] = useState<ResearchPackageRecord[]>(() => packagesBoot.packages);
  const [packageNotice, setPackageNotice] = useState<{
    kind: 'warning' | 'error';
    message: string;
    details: string[];
    rawStorageJson: string | null;
    droppedCount: number;
  } | null>(() =>
    packagesBoot.warning
      ? {
          kind: packagesBoot.packages.length === 0 && packagesBoot.rawStorageJson ? 'error' : 'warning',
          message: packagesBoot.warning,
          details: packagesBoot.validationErrors,
          rawStorageJson: packagesBoot.rawStorageJson,
          droppedCount: packagesBoot.droppedCount,
        }
      : null
  );
  const packageBootToastRef = useRef(false);
  const [uiTheme, setUiTheme] = useState<UiThemeId>(() => {
    try {
      const stored = window.localStorage.getItem('mevo_ui_theme_v1');
      if (stored === 'legacy' || stored === 'modern') return stored;
    } catch {
      // ignore
    }
    return boot.settings.interface.uiTheme === 'legacy' ? 'legacy' : 'modern';
  });

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', uiTheme);
    }
    try {
      window.localStorage.setItem('mevo_ui_theme_v1', uiTheme);
    } catch {
      // ignore
    }
  }, [uiTheme]);

  const alertEngineRef = useRef<AlertEngineManager | null>(null);
  if (!alertEngineRef.current) {
    alertEngineRef.current = new AlertEngineManager();
  }
  const [alertSnap, setAlertSnap] = useState<AlertEngineSnapshot>(() =>
    alertEngineRef.current!.getSnapshot()
  );
  const [notifCentreOpen, setNotifCentreOpen] = useState(false);
  const [editingAlert, setEditingAlert] = useState<InstitutionalAlert | null>(null);
  const [builderPresetPrice, setBuilderPresetPrice] = useState<number | null>(null);

  const showEconomicEvents = true;
  const [clearDrawingsConfirmOpen, setClearDrawingsConfirmOpen] = useState<boolean>(false);
  const [selectedCalendarEvent, setSelectedCalendarEvent] = useState<CalendarEvent | null>(null);
  const [isFundamentalModalOpen, setIsFundamentalModalOpen] = useState<boolean>(false);
  const [calendarFloatOpen, setCalendarFloatOpen] = useState<boolean>(false);
  const [dockingStates, setDockingStates] = useState<DockingStateMap>(() => loadDockingStates());

  const setModuleDockLocation = useCallback((id: string, loc: DockLocation) => {
    setDockingStates((prev) => {
      const next = { ...prev, [id]: loc };
      saveDockingStates(next);
      return next;
    });
  }, []);

  const [calendarEventsList, setCalendarEventsList] = useState<CalendarEvent[]>(() =>
    calendarEngineManager.getAllEvents()
  );

  useEffect(() => {
    const unsub = calendarEngineManager.subscribe((events) => {
      setCalendarEventsList(events);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const mgr = alertEngineRef.current!;
    const unsub = mgr.subscribe((snap) => setAlertSnap(snap));
    return () => {
      unsub();
      mgr.dispose();
    };
  }, []);

  const [paperTrades, setPaperTrades] = useState<PaperTrade[]>([
    { id: 1, sym: 'BTCUSDT', side: 'LONG', qty: 0.25, entry: 94200, note: 'Sim breakout retest (Paper)', ts: '18:22' },
  ]);
  const [journalNotes, setJournalNotes] = useState<string>(
    'Session plan: Monitor BTCUSDT UTC Session VWAP, POC value area, and confirmed BOS structure across Spot & USD-M perpetuals.'
  );

  const [savedWorkspaces, setSavedWorkspaces] = useState<WorkspaceRecord[]>(boot.workspaces);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(boot.activeWorkspaceId);

  const [insertOpen, setInsertOpen] = useState(false);
  const [symbolModalOpen, setSymbolModalOpen] = useState(false);
  const [symbolModalNewTabMode, setSymbolModalNewTabMode] = useState(false);
  const [closedTabs, setClosedTabs] = useState<ClosedChartTabEntry[]>([]);
  const [headerWidgetPrefs, setHeaderWidgetPrefs] = useState<HeaderWidgetPrefs>(() => {
    try {
      const raw = window.localStorage.getItem('mevo.header.widgets');
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<HeaderWidgetPrefs>;
        return {
          ohlc: parsed.ohlc ?? true,
          spread: parsed.spread ?? true,
          feedStatus: parsed.feedStatus ?? false,
          utcClock: parsed.utcClock ?? true,
        };
      }
    } catch {
      // ignore storage errors
    }
    return { ohlc: true, spread: true, feedStatus: false, utcClock: true };
  });
  const tabThumbnailsRef = useRef<Record<string, { dataUrl: string; seenAt: number }>>({});
  const [indOpen, setIndOpen] = useState(false);
  const [scriptStudioOpen, setScriptStudioOpen] = useState(false);
  const [quantLabOpen, setQuantLabOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scriptStudioInitialId, setScriptStudioInitialId] = useState<string | undefined>(undefined);
  const [scriptStudioInitialSource, setScriptStudioInitialSource] = useState<string | undefined>(undefined);

  const handleOpenScriptStudio = useCallback((idOrSource?: string) => {
    setIndOpen(false);
    if (
      idOrSource &&
      (idOrSource.includes('//@version') || idOrSource.includes('\n') || idOrSource.includes('indicator('))
    ) {
      setScriptStudioInitialSource(idOrSource);
      setScriptStudioInitialId(undefined);
    } else {
      setScriptStudioInitialId(idOrSource);
      setScriptStudioInitialSource(undefined);
    }
    setScriptStudioOpen(true);
  }, []);
  const [alertOpen, setAlertOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [driveExportOpen, setDriveExportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<
    SettingsCategory | 'notifications' | 'shortcuts'
  >('general');
  const [wsManagerOpen, setWsManagerOpen] = useState(false);
  const [chartConfigOpen, setChartConfigOpen] = useState(false);
  const [chartConfigTab, setChartConfigTab] = useState<ChartSettingsCategory | null>(null);
  const [chartConfigIndicatorUid, setChartConfigIndicatorUid] = useState<string | null>(null);
  const [chartConfigSettingId, setChartConfigSettingId] = useState<string | null>(null);

  const historyRef = useRef<ChartHistoryManager>(new ChartHistoryManager(60));
  const [, setHistoryNonce] = useState(0);
  const [magnetMode, setMagnetMode] = useState<MagnetMode>('off');
  const [snapTargets, setSnapTargets] = useState<SnapTarget[]>(['ohlc', 'anchors']);
  const [stayInDrawMode, setStayInDrawMode] = useState(false);
  const [selectedDrawingIdsByChart, setSelectedDrawingIdsByChart] = useState<Record<string, number[]>>({});
  const [drawingClipboard, setDrawingClipboard] = useState<DrawingObject | null>(null);
  const [maximizedChartId, setMaximizedChartId] = useState<string | null>(null);
  const [templates, setTemplates] = useState<ChartTemplateRecord[]>(() => loadChartTemplates());
  const [shortcuts, setShortcuts] = useState<ShortcutBinding[]>(() => loadShortcuts());

  const [aiOpen, setAiOpen] = useState(false);
  const [aiMinimized, setAiMinimized] = useState(false);
  const [externalAiPrompt, setExternalAiPrompt] = useState<string | null>(null);

  const [mobileModulesOpen, setMobileModulesOpen] = useState(false);
  const [mobileChartOnTop, setMobileChartOnTop] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('mevo.mobile.chartOnTop');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [mobileChartHeightPct, setMobileChartHeightPct] = useState<30 | 38 | 48>(() => {
    try {
      const saved = Number(window.localStorage.getItem('mevo.mobile.chartHeightPct'));
      return saved === 30 || saved === 48 ? saved : 38;
    } catch {
      return 38;
    }
  });
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 900px)').matches : false
  );

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 900px)');
    const onChange = (e: MediaQueryListEvent) => setIsMobileViewport(e.matches);
    setIsMobileViewport(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem('mevo.mobile.chartOnTop', String(mobileChartOnTop));
    } catch {
      // ignore storage errors
    }
  }, [mobileChartOnTop]);

  useEffect(() => {
    try {
      window.localStorage.setItem('mevo.mobile.chartHeightPct', String(mobileChartHeightPct));
    } catch {
      // ignore storage errors
    }
  }, [mobileChartHeightPct]);

  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const insertBtnRef = useRef<HTMLButtonElement>(null);
  const canvasRegistryRef = useRef<Map<string, ChartLayerCanvases | HTMLCanvasElement>>(new Map());

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 2600);
  }, []);

  const handleUndockModule = useCallback(
    (id: string, mode: 'floating' | 'popout') => {
      setModuleDockLocation(id, mode);
      switch (id) {
        case 'rightDock':
          setRightCollapsed(false);
          break;
        case 'bottomDock':
          setBottomCollapsed(false);
          break;
        case 'scanner':
          setScannerOpen(true);
          break;
        case 'quant':
          setQuantLabOpen(true);
          break;
        case 'script':
          handleOpenScriptStudio(undefined);
          break;
        case 'calendar':
          setCalendarFloatOpen(true);
          break;
        case 'fundamentals':
          setIsFundamentalModalOpen(true);
          break;
        case 'journal':
          setJournalOpen(true);
          break;
        case 'intelligence':
          setIntelligenceOpen(true);
          break;
        case 'replay':
          setReplaySessionsOpen(true);
          break;
      }
      const label =
        DOCKABLE_MODULE_META[id as keyof typeof DOCKABLE_MODULE_META]?.label || id;
      showToast(
        mode === 'popout'
          ? `Popped out "${label}" to separate screen`
          : `Undocked "${label}" as floating window`
      );
    },
    [setModuleDockLocation, handleOpenScriptStudio, showToast]
  );

  const handleDockModule = useCallback(
    (id: string) => {
      setModuleDockLocation(id, 'docked');
      if (id === 'calendar') {
        setCalendarFloatOpen(false);
        setBottomTab('calendar');
        setBottomCollapsed(false);
      }
      const label =
        DOCKABLE_MODULE_META[id as keyof typeof DOCKABLE_MODULE_META]?.label || id;
      showToast(`Docked "${label}" back into terminal`);
    },
    [setModuleDockLocation, showToast]
  );

  useEffect(() => {
    if (!packageBootToastRef.current && packagesBoot.warning) {
      packageBootToastRef.current = true;
      showToast(packagesBoot.warning);
    }
  }, [packagesBoot.warning, showToast]);

  useEffect(() => {
    const unsub = calendarAlertEngine.subscribe((alert, event, message) => {
      const provTag =
        event.provenance === 'cached_stale'
          ? ' (Stale Cache)'
          : event.provenance === 'cached_fresh'
            ? ' (Cached)'
            : '';
      alertEngineRef.current?.recordExternalNotification({
        title: `Macro${provTag}: [${alert.country}] ${event.title || alert.eventTitle}`,
        summary: message,
        priority: alert.impact === 'high' ? 'critical' : 'medium',
        symbol: alert.currency || alert.country,
      });
      showToast(message);
    });
    return () => unsub();
  }, [showToast]);

  const registerCanvas = useCallback((chartId: string, canvas: ChartLayerCanvases | HTMLCanvasElement | null) => {
    if (canvas) canvasRegistryRef.current.set(chartId, canvas);
    else canvasRegistryRef.current.delete(chartId);
  }, []);

  const captureChartThumbnail = useCallback((chartId: string) => {
    const entry = canvasRegistryRef.current.get(chartId) ?? null;
    if (!entry) return;
    const composite = compositeChartLayers(entry);
    if (!composite || composite.width === 0 || composite.height === 0) return;
    try {
      const thumb = document.createElement('canvas');
      thumb.width = 256;
      thumb.height = 140;
      const tctx = thumb.getContext('2d');
      if (!tctx) return;
      tctx.drawImage(composite, 0, 0, thumb.width, thumb.height);
      tabThumbnailsRef.current[chartId] = {
        dataUrl: thumb.toDataURL('image/png'),
        seenAt: Date.now(),
      };
    } catch {
      // ignore thumbnail encoding error
    }
  }, []);

  const handleToggleHeaderWidget = useCallback((key: keyof HeaderWidgetPrefs) => {
    setHeaderWidgetPrefs((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        window.localStorage.setItem('mevo.header.widgets', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const safeFocusedIdx = focusedIdx >= 0 && focusedIdx < charts.length ? focusedIdx : 0;
  const activeChart = charts[safeFocusedIdx] || charts[0];
  const activeMarket: MarketType = activeChart.marketType || feedModeToMarketType(feedMode);

  // Persist settings changes safely
  const handleUpdateSettings = useCallback((next: MevoSettings) => {
    setSettings(next);
    if (next.interface.uiTheme === 'legacy' || next.interface.uiTheme === 'modern') {
      setUiTheme(next.interface.uiTheme);
    }
    const res = settingsRepoRef.current.save(next);
    if (!res.ok && res.error) {
      setStorageWarning(res.error);
      showToast(`Settings saved in session only: ${res.error}`);
    } else {
      setStorageWarning(null);
    }
  }, [showToast]);

  const handleToggleTheme = useCallback(() => {
    const nextTheme: UiThemeId = uiTheme === 'modern' ? 'legacy' : 'modern';
    setUiTheme(nextTheme);
    handleUpdateSettings({
      ...settings,
      interface: {
        ...settings.interface,
        uiTheme: nextTheme,
      },
    });
    showToast(`Switched to ${nextTheme === 'modern' ? 'Modern Theme' : 'Legacy Theme'}`);
  }, [uiTheme, settings, handleUpdateSettings, showToast]);

  const persistEvidenceRecords = useCallback(
    (next: EvidenceRecord[]) => {
      setEvidenceRecords(next);
      const res = saveEvidenceRecords(next);
      if (!res.ok) {
        const msg = res.error || 'Failed to save evidence records to browser storage.';
        setEvidenceNotice({
          kind: 'error',
          message: msg,
          omittedCount: Math.max(0, next.length - MAX_EVIDENCE_RECORDS),
        });
        showToast(msg);
      } else if (res.warning) {
        const omittedCount = res.trimmedCount ?? Math.max(0, next.length - MAX_EVIDENCE_RECORDS);
        setEvidenceNotice({
          kind: 'warning',
          message: res.warning,
          omittedCount,
        });
        showToast(res.warning);
      } else {
        setEvidenceNotice(null);
      }
    },
    [showToast]
  );

  const persistResearchPackages = useCallback(
    (
      next: ResearchPackageRecord[],
      message?: string,
      options?: { cleanMalformedStorage?: boolean }
    ) => {
      setResearchPackages(next);
      if (packageNotice?.rawStorageJson && !options?.cleanMalformedStorage) {
        const msg =
          'Malformed stored research packages are preserved in browser storage. Export a raw backup & clean storage in Intelligence Hub -> Packages before overwriting.';
        showToast(message ? `${message} (raw storage preserved — export backup to persist)` : msg);
        return;
      }
      const res = saveResearchPackages(next);
      if (!res.ok && res.error) {
        showToast(res.error);
      } else {
        if (options?.cleanMalformedStorage) {
          setPackageNotice(null);
        }
        if (message) {
          showToast(message);
        }
      }
    },
    [packageNotice, showToast]
  );

  // Helper to persist workspace store safely
  const persistWorkspaceStore = useCallback(
    (nextWorkspaces: WorkspaceRecord[], nextActiveId: string | null) => {
      const res = workspaceRepoRef.current.saveState({
        schemaVersion: 2,
        activeWorkspaceId: nextActiveId,
        workspaces: nextWorkspaces,
      });
      if (!res.ok && res.error) {
        setStorageWarning(res.error);
        showToast(`Workspace storage error: ${res.error}`);
      } else {
        setStorageWarning(null);
      }
    },
    [showToast]
  );

  // Expose lightweight dev-mode performance diagnostics snapshot
  useEffect(() => {
    if (typeof window !== 'undefined') {
      (window as unknown as Record<string, unknown>).__MEVO_PERF__ = () =>
        perfDiagnostics.getSnapshot();
    }
  }, []);

  // Subscribe to Binance REST + Archive + WebSocket state updates
  useEffect(() => {
    const unsub = adapter.subscribeUpdates(() => setDataRevision((r) => r + 1));
    return () => {
      unsub();
      adapter.stopAllStreams();
    };
  }, [adapter]);

  // Trigger Binance historical archive + REST gap-fill + WS live stream whenever visible charts or open tabs change
  const feedCharts = layout === 1 ? charts.slice(0, 8) : charts.slice(0, layout);
  const visibleSeriesSignature = feedCharts
    .map(
      (c) =>
        `${c.marketType || 'spot'}:${c.seriesType || 'kline'}:${c.contractType || 'PERPETUAL'}:${c.pair || c.symbol}:${c.symbol}:${c.tf}:${c.compareSym || ''}`
    )
    .join('|');

  useEffect(() => {
    if (feedMode === 'synthetic' || feedMode === 'disconnected') {
      adapter.reconcileSubscriptions([]);
      return;
    }
    const entries = visibleSeriesSignature ? visibleSeriesSignature.split('|').filter(Boolean) : [];
    const required: Array<{
      symbol: string;
      tf: Timeframe;
      marketType?: MarketType;
      seriesType?: 'kline' | 'continuous';
      contractType?: 'PERPETUAL' | 'CURRENT_QUARTER' | 'NEXT_QUARTER';
      pair?: string;
      includeArchive?: boolean;
    }> = [];

    const loadSpecs: Array<{
      symbol: string;
      tf: Timeframe;
      marketType?: MarketType;
      seriesType?: 'kline' | 'continuous';
      contractType?: 'PERPETUAL' | 'CURRENT_QUARTER' | 'NEXT_QUARTER';
      pair?: string;
      includeArchive?: boolean;
    }> = [];

    let visibleCount = 0;
    for (const rawEntry of entries) {
      visibleCount += 1;
      const [mktRaw, seriesTypeRaw, contractTypeRaw, pair, symbol, tfRaw, compareSym] = rawEntry.split(':');
      const marketType = (mktRaw || 'spot') as MarketType;
      if (marketType === 'synthetic' || marketType === 'csv') continue;
      const tf = tfRaw as Timeframe;
      const seriesType = (seriesTypeRaw || 'kline') as 'kline' | 'continuous';
      const contractType = (contractTypeRaw || 'PERPETUAL') as 'PERPETUAL' | 'CURRENT_QUARTER' | 'NEXT_QUARTER';
      const includeArchive = settings.data.historyLoadDepth !== 'rest-only';
      const mainSpec = {
        symbol,
        tf,
        marketType,
        seriesType,
        contractType,
        pair: pair || symbol,
        includeArchive,
      };
      required.push(mainSpec);
      loadSpecs.push(mainSpec);
      if (compareSym) {
        const cmpSpec = {
          symbol: compareSym,
          tf,
          marketType,
          seriesType: 'kline' as const,
          includeArchive: false,
        };
        required.push(cmpSpec);
        loadSpecs.push(cmpSpec);
      }
    }

    const subRes = adapter.reconcileSubscriptions(required);
    perfDiagnostics.setCounts(visibleCount, subRes.activeKeys.length);
    loadSpecs.forEach((spec) => {
      void adapter.ensureSeriesLoaded(spec);
    });
  }, [adapter, feedMode, visibleSeriesSignature, settings.data.historyLoadDepth]);

  // Shared Order-Flow WebSocket reconciliation (aggTrades & @depth@100ms diff-depth)
  const heatmapCaptureEnabled = adapter.getLiquidityStore().getConfig().enabled;
  const orderFlowCharts = layout === 1 ? [activeChart] : charts.slice(0, layout);
  const orderFlowDemandSignature = orderFlowCharts
    .map((c) => {
      const isFocused = c.id === activeChart.id;
      const hasCvdOrDelta = c.indicators.some(
        (ind) => ind.visible && (ind.id === 'cvd' || ind.id === 'bardelta')
      );
      const needTrades = Boolean(
        c.showFootprint ||
          hasCvdOrDelta ||
          (isFocused && !rightCollapsed && (rightTab === 'footprint' || rightTab === 'book')) ||
          (isFocused && !bottomCollapsed && bottomTab === 'depth')
      );
      const needDepth = Boolean(
        isFocused &&
          ((!rightCollapsed && rightTab === 'book') ||
            (!bottomCollapsed && bottomTab === 'depth') ||
            heatmapCaptureEnabled)
      );
      return `${c.marketType || 'spot'}:${c.symbol}:${needTrades ? 1 : 0}:${needDepth ? 1 : 0}`;
    })
    .join('|');

  useEffect(() => {
    if (feedMode === 'synthetic' || feedMode === 'disconnected') {
      adapter.reconcileOrderFlowSubscriptions([]);
      return;
    }
    const specs: Array<{ symbol: string; marketType?: MarketType; needTrades: boolean; needDepth: boolean }> = [];
    const entries = orderFlowDemandSignature ? orderFlowDemandSignature.split('|').filter(Boolean) : [];
    for (const rawEntry of entries) {
      const [mktRaw, symbol, tradesFlag, depthFlag] = rawEntry.split(':');
      const marketType = (mktRaw || 'spot') as MarketType;
      if (marketType === 'synthetic' || marketType === 'csv') continue;
      const needTrades = tradesFlag === '1';
      const needDepth = depthFlag === '1';
      if (needTrades || needDepth) {
        specs.push({
          symbol,
          marketType,
          needTrades,
          needDepth,
        });
      }
    }
    adapter.reconcileOrderFlowSubscriptions(specs);
  }, [adapter, feedMode, orderFlowDemandSignature]);

  const getDisplayBars = useCallback(
    (chart: ChartConfig): Bar[] => {
      void feedMode;
      void dataRevision;
      const full = adapter.getBars(
        chart.symbol,
        chart.tf,
        1500,
        chart.marketType,
        chart.seriesType,
        chart.contractType,
        chart.pair
      );
      if (replay.active && full.length && (replay.multiChartSync || chart.id === activeChart.id)) {
        return sliceBarsAtReplayTimestamp(full, replay.currentTimestampMs).visibleBars;
      }
      return full;
    },
    [adapter, replay.active, replay.currentTimestampMs, replay.multiChartSync, activeChart.id, feedMode, dataRevision]
  );

  const activeFullBars = useMemo(
    () => {
      void feedMode;
      void dataRevision;
      return adapter.getBars(
        activeChart.symbol,
        activeChart.tf,
        1500,
        activeChart.marketType,
        activeChart.seriesType,
        activeChart.contractType,
        activeChart.pair
      );
    },
    [
      adapter,
      activeChart.symbol,
      activeChart.tf,
      activeChart.marketType,
      activeChart.seriesType,
      activeChart.contractType,
      activeChart.pair,
      feedMode,
      dataRevision,
    ]
  );

  const activeReplaySlice = useMemo(
    () => sliceBarsAtReplayTimestamp(activeFullBars, replay.active ? replay.currentTimestampMs : null),
    [activeFullBars, replay.active, replay.currentTimestampMs]
  );

  const activeBars = useMemo(() => getDisplayBars(activeChart), [getDisplayBars, activeChart]);

  const activeReplayGaps = useMemo(
    () => (replay.active ? detectHistoricalGaps(activeFullBars, activeChart.tf) : []),
    [replay.active, activeFullBars, activeChart.tf]
  );

  const activeWarmupReport = useMemo(
    () => (replay.active ? computeIndicatorWarmupReport(activeReplaySlice.visibleBars.length, activeChart.indicators) : []),
    [replay.active, activeReplaySlice.visibleBars.length, activeChart.indicators]
  );

  const activeReplaySession = useMemo(
    () => (replay.sessionId ? replaySessions.find((s) => s.id === replay.sessionId) || null : null),
    [replay.sessionId, replaySessions]
  );

  const persistReplaySessions = useCallback(
    (next: ReplaySessionRecord[], message?: string) => {
      setReplaySessions(next);
      const res = saveReplaySessions(next);
      if (!res.ok) {
        showToast(res.error || 'Replay storage write failed');
      } else if (res.quotaWarning) {
        showToast(res.quotaWarning);
      } else if (message) {
        showToast(message);
      }
    },
    [showToast]
  );

  const persistJournalTrades = useCallback(
    (next: JournalTradeRecord[], message?: string) => {
      setJournalTrades(next);
      const res = saveJournalTrades(next);
      if (!res.ok) {
        showToast(res.error || 'Journal storage write failed');
      } else if (res.quotaWarning) {
        showToast(res.quotaWarning);
      } else if (message) {
        showToast(message);
      }
    },
    [showToast]
  );

  const persistJournalNotes = useCallback(
    (next: JournalStandaloneNote[], message?: string) => {
      setJournalNotesList(next);
      const res = saveJournalNotes(next);
      if (!res.ok) {
        showToast(res.error || 'Journal notes storage write failed');
      } else if (message) {
        showToast(message);
      }
    },
    [showToast]
  );

  // Deterministic timestamp-based Replay timer
  useEffect(() => {
    if (!replay.active || !replay.playing || !activeFullBars.length) return;
    const timer = window.setInterval(() => {
      setReplay((prev) => {
        const nextStep = stepReplayTimestamp(activeFullBars, prev.currentTimestampMs, 1);
        if (!nextStep || nextStep.timestampMs === prev.currentTimestampMs) {
          showToast('Replay reached latest loaded historical bar');
          return { ...prev, playing: false };
        }
        return { ...prev, currentTimestampMs: nextStep.timestampMs };
      });
    }, replay.speedMs);
    return () => window.clearInterval(timer);
  }, [replay.active, replay.playing, replay.speedMs, activeFullBars, showToast]);

  const handleSaveReplaySession = useCallback(
    (name?: string, tags?: string[], notes?: string, forceNew = false) => {
      const meta = adapter.getMeta(
        activeChart.symbol,
        activeChart.tf,
        activeChart.marketType,
        activeChart.seriesType,
        activeChart.contractType,
        activeChart.pair
      );
      const effMarket: MarketType = activeChart.marketType || meta.marketType || 'spot';
      const gaps = detectHistoricalGaps(activeFullBars, activeChart.tf);
      const dataSource = buildReplayDataSourceIdentity(activeChart, meta, activeFullBars, gaps);
      const curTs =
        (replay.active ? replay.currentTimestampMs : null) ??
        (activeFullBars.length ? activeFullBars[activeFullBars.length - 1].t : Date.now());
      const startTs =
        (replay.active ? replay.startTimestampMs : null) ??
        (activeFullBars.length ? activeFullBars[0].t : curTs);

      const existing = !forceNew && replay.sessionId ? replaySessions.find((s) => s.id === replay.sessionId) : null;
      const nowIso = new Date().toISOString();
      const linkedIds = Array.from(
        new Set([
          ...(existing?.linkedJournalIds || []),
          ...journalTrades
            .filter((t) => existing && t.replaySessionId === existing.id)
            .map((t) => t.id),
        ])
      );

      const record: ReplaySessionRecord = {
        id: existing ? existing.id : generateReplayId('rpl'),
        schemaVersion: REPLAY_SCHEMA_VERSION,
        name: name?.trim() || existing?.name || `${activeChart.symbol} ${activeChart.tf} Replay`,
        symbol: activeChart.symbol,
        exchange: meta.exchange || 'Unknown',
        marketType: effMarket,
        seriesType: activeChart.seriesType,
        contractType: activeChart.contractType,
        pair: activeChart.pair,
        timeframe: activeChart.tf,
        startTimestampMs: startTs,
        currentTimestampMs: curTs,
        playbackSpeedMs: replay.speedMs,
        layout,
        chartType: activeChart.type,
        chartAppearance: activeChart.appearance,
        logScale: Boolean(activeChart.logScale),
        indicators: JSON.parse(JSON.stringify(activeChart.indicators)),
        drawings: JSON.parse(JSON.stringify(activeChart.drawings)),
        linkedJournalIds: linkedIds,
        annotations: sessionAnnotations.length ? sessionAnnotations : existing?.annotations || [],
        researchNotes: notes !== undefined ? notes : existing?.researchNotes || '',
        dataSource,
        missingIntervals: gaps,
        tags: tags !== undefined ? tags : existing?.tags || [],
        multiChartSync: replay.multiChartSync,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      };
      const next = upsertReplaySession(replaySessions, record);
      persistReplaySessions(next, existing ? `Updated replay session "${record.name}"` : `Saved replay session "${record.name}"`);
      setReplay((prev) => ({ ...prev, sessionId: record.id }));
    },
    [
      adapter,
      activeChart,
      activeFullBars,
      replay,
      replaySessions,
      journalTrades,
      layout,
      sessionAnnotations,
      persistReplaySessions,
    ]
  );

  const handleResumeReplaySession = useCallback(
    (session: ReplaySessionRecord) => {
      setCharts((prev) =>
        prev.map((c, i) =>
          i === safeFocusedIdx
            ? {
                ...c,
                symbol: session.symbol,
                marketType: session.marketType,
                seriesType: session.seriesType,
                contractType: session.contractType,
                pair: session.pair,
                tf: session.timeframe,
                type: session.chartType,
                logScale: session.logScale,
                indicators: JSON.parse(JSON.stringify(session.indicators)),
                drawings: JSON.parse(JSON.stringify(session.drawings)),
                appearance: session.chartAppearance || c.appearance,
                offset: 0,
              }
            : c
        )
      );
      setSessionAnnotations(session.annotations || []);
      setReplay({
        active: true,
        playing: false,
        sessionId: session.id,
        currentTimestampMs: session.currentTimestampMs,
        startTimestampMs: session.startTimestampMs,
        speedMs: session.playbackSpeedMs || 420,
        multiChartSync: session.multiChartSync !== false,
        showMarkers: true,
        timezone: activeChart.timeAxisConfig?.timezone || 'UTC',
      });
      setReplaySessionsOpen(false);
      showToast(`Resumed replay session "${session.name}"`);
    },
    [safeFocusedIdx, activeChart.timeAxisConfig?.timezone, showToast]
  );

  const handleQuickLogReplayTrade = useCallback(
    (direction: 'long' | 'short', note: string, customQty?: number) => {
      const curBar = activeBars[activeBars.length - 1];
      if (!curBar) {
        showToast('No historical bar available at current replay timestamp');
        return;
      }
      const ts = replay.active ? (replay.currentTimestampMs ?? curBar.t) : curBar.t;
      const qty = customQty && customQty > 0 ? customQty : 1;
      const nowIso = new Date().toISOString();
      const rec = recalculateTradeMetrics({
        id: generateJournalId('trd'),
        schemaVersion: JOURNAL_SCHEMA_VERSION,
        classification: replay.active ? 'hypothetical_replay' : 'manual_historical',
        status: 'open',
        outcome: 'open',
        symbol: activeChart.symbol,
        exchange: activeChart.marketType ? activeChart.marketType.toUpperCase() : 'SPOT',
        marketType: activeChart.marketType || 'spot',
        direction,
        timeframe: activeChart.tf,
        entryTimestampMs: ts,
        entryPrice: curBar.c,
        positionSize: qty,
        remainingSize: qty,
        fees: 0,
        fundingCost: 0,
        grossPnl: 0,
        realizedPnl: 0,
        strategyName: activeReplaySession?.name || 'Replay Study',
        setupCategory: '',
        marketRegime: '',
        tags: replay.active ? ['hypothetical-replay'] : ['manual'],
        replaySessionId: replay.sessionId || undefined,
        fills: [
          createFillLeg({
            side: 'entry',
            timestampMs: ts,
            price: curBar.c,
            quantity: qty,
            fee: 0,
            note: note || undefined,
          }),
        ],
        annotations: {
          preTradeThesis: note,
          entryReasoning: '',
          riskAssessment: '',
          exitReasoning: '',
          postTradeReview: '',
          lessonsLearned: '',
          mistakesAndRuleViolations: '',
        },
        revisionHistory: [],
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      persistJournalTrades(
        [rec, ...journalTrades],
        `Logged ${replay.active ? 'HYPOTHETICAL REPLAY' : 'MANUAL'} ${direction.toUpperCase()} on ${rec.symbol} @ ${rec.entryPrice.toPrecision(6)}`
      );
      if (replay.sessionId && activeReplaySession) {
        const updatedSession: ReplaySessionRecord = {
          ...activeReplaySession,
          linkedJournalIds: Array.from(new Set([...activeReplaySession.linkedJournalIds, rec.id])),
          updatedAt: nowIso,
        };
        persistReplaySessions(upsertReplaySession(replaySessions, updatedSession));
      }
    },
    [
      activeBars,
      activeChart,
      replay.active,
      replay.currentTimestampMs,
      replay.sessionId,
      activeReplaySession,
      journalTrades,
      replaySessions,
      persistJournalTrades,
      persistReplaySessions,
      showToast,
    ]
  );

  const getReplayMarkersForChart = useCallback(
    (chartObj: ChartConfig) => {
      if (!replay.active || !replay.showMarkers) return [];
      return buildReplayEventMarkers({
        symbol: chartObj.symbol,
        currentTimestampMs: replay.currentTimestampMs,
        journalTrades,
        annotations: sessionAnnotations,
        alertHistory: alertSnap.history,
        calendarEvents: calendarEventsList,
        marketType: chartObj.marketType,
      });
    },
    [
      replay.active,
      replay.showMarkers,
      replay.currentTimestampMs,
      journalTrades,
      sessionAnnotations,
      alertSnap.history,
      calendarEventsList,
    ]
  );

  const getReplaySnapshot = useCallback(() => {
    const meta = adapter.getMeta(
      activeChart.symbol,
      activeChart.tf,
      activeMarket,
      activeChart.seriesType,
      activeChart.contractType,
      activeChart.pair
    );
    return buildReplayInspectionSnapshot({
      replay,
      chart: activeChart,
      meta,
      fullBars: activeFullBars,
      activeSession: activeReplaySession,
      journalTrades,
      annotations: sessionAnnotations,
      alertHistory: alertSnap.history,
      calendarEvents: calendarEventsList,
    });
  }, [
    adapter,
    activeChart,
    activeMarket,
    replay,
    activeFullBars,
    activeReplaySession,
    journalTrades,
    sessionAnnotations,
    alertSnap.history,
    calendarEventsList,
  ]);

  const replayContextSummary = useMemo(() => {
    if (!replay.active) return undefined;
    const snap = getReplaySnapshot();
    const unready = snap.warmup.pendingLabels;
    const gapDurNote =
      snap.coverage.currentGapMs != null ? `, CurrentGapMs=${snap.coverage.currentGapMs}` : '';
    const srcNote = snap.dataSource.provider
      ? ` | Source=${snap.dataSource.provider}${snap.dataSource.datasetFingerprint ? ` (fp=${snap.dataSource.datasetFingerprint.slice(0, 12)})` : ''}`
      : '';
    return `ACTIVE REPLAY (${activeChart.symbol} ${activeChart.tf}, ${snap.playing ? 'PLAYING' : 'PAUSED'}, Speed=${snap.speedLabel}) | Session="${activeReplaySession?.name || 'Unsaved'}" | Timestamp=${
      snap.currentTimestampIso ?? '—'
    } | VisibleBars=${snap.coverage.visibleBars}/${snap.coverage.totalBars}${
      snap.coverage.outOfCoverage ? ' [OUT_OF_COVERAGE]' : ''
    } | GapsDetected=${snap.gaps.count}${gapDurNote} | WarmupPending=${
      unready.length ? unready.join(', ') : 'None'
    } | PastMarkers=${snap.markers.totalPastOnly} (actual=${snap.markers.actualHistoricalCount}, hypothetical=${snap.markers.hypotheticalReplayCount}) | AnnotationsPast=${snap.annotationsPastCount}${srcNote}`;
  }, [replay.active, getReplaySnapshot, activeChart.symbol, activeChart.tf, activeReplaySession]);

  const journalContextSummary = useMemo(() => {
    if (!journalTrades.length && !journalNotesList.length) return 'No trading journal records stored yet.';
    const actual = journalTrades.filter((t) => t.classification === 'actual_imported');
    const hypo = journalTrades.filter((t) => t.classification === 'hypothetical_replay');
    const manual = journalTrades.filter((t) => t.classification === 'manual_historical');
    const aStats = computeJournalAnalytics(actual);
    const hStats = computeJournalAnalytics(hypo);
    return `Total=${journalTrades.length} trades, ${journalNotesList.length} notes | ACTUAL_IMPORTED: ${actual.length} (${aStats.closedCount} closed, Net=$${aStats.netRealizedPnl.toFixed(2)}, WR=${aStats.winRatePct != null ? `${aStats.winRatePct.toFixed(1)}%` : 'N/A'}) | HYPOTHETICAL_REPLAY: ${hypo.length} (${hStats.closedCount} closed, Net=$${hStats.netRealizedPnl.toFixed(2)}, WR=${hStats.winRatePct != null ? `${hStats.winRatePct.toFixed(1)}%` : 'N/A'}) | MANUAL_HISTORICAL: ${manual.length}.`;
  }, [journalTrades, journalNotesList.length]);

  const activeDataQuality = useMemo(() => {
    void dataRevision;
    const meta = adapter.getMeta(
      activeChart.symbol,
      activeChart.tf,
      activeMarket,
      activeChart.seriesType,
      activeChart.contractType,
      activeChart.pair
    );
    return evaluateSymbolDataQuality({
      symbol: activeChart.symbol,
      marketType: activeMarket,
      timeframe: activeChart.tf,
      bars: activeBars,
      meta,
    });
  }, [adapter, activeChart.symbol, activeChart.tf, activeChart.seriesType, activeChart.contractType, activeChart.pair, activeMarket, activeBars, dataRevision]);

  const activeRegimeReport = useMemo(() => {
    void dataRevision;
    return computeMarketRegimeReport({
      symbol: activeChart.symbol,
      marketType: activeMarket,
      timeframe: activeChart.tf,
      bars: activeBars,
      mtfBars: {
        'Short-Term': { timeframe: '15m', bars: adapter.getBars(activeChart.symbol, '15m', 500, activeMarket, activeChart.seriesType, activeChart.contractType, activeChart.pair) },
        'Intraday': { timeframe: '1h', bars: adapter.getBars(activeChart.symbol, '1h', 500, activeMarket, activeChart.seriesType, activeChart.contractType, activeChart.pair) },
        'Medium-Term': { timeframe: '4h', bars: adapter.getBars(activeChart.symbol, '4h', 500, activeMarket, activeChart.seriesType, activeChart.contractType, activeChart.pair) },
        'Higher-TF': { timeframe: '1d', bars: adapter.getBars(activeChart.symbol, '1d', 500, activeMarket, activeChart.seriesType, activeChart.contractType, activeChart.pair) },
      },
    });
  }, [adapter, activeChart.symbol, activeChart.tf, activeChart.seriesType, activeChart.contractType, activeChart.pair, activeMarket, activeBars, dataRevision]);

  const intelligenceContextSummary = useMemo(() => {
    const m = activeRegimeReport.current.metrics;
    return [
      `Regime=${REGIME_LABELS[activeRegimeReport.current.primaryRegime]} (${activeRegimeReport.current.isConfirmed ? 'confirmed' : 'provisional'})`,
      `SecondaryFlags=${activeRegimeReport.current.secondaryFlags.map((f) => REGIME_LABELS[f]).join(', ') || 'None'}`,
      `ADX=${m.adx != null ? m.adx.toFixed(1) : 'N/A'}, RSI=${m.rsi != null ? m.rsi.toFixed(1) : 'N/A'}, ATR%=${m.atrPct != null ? m.atrPct.toFixed(2) : 'N/A'}, VolPctile=${m.volPercentile != null ? m.volPercentile.toFixed(0) : 'N/A'}`,
      `DataQuality=${QUALITY_STATE_LABELS[activeDataQuality.qualityState]} (${activeDataQuality.barCount} bars, ${activeDataQuality.missingIntervals} gaps, ${activeDataQuality.duplicateTimestamps} dups)`,
      `EvidenceStored=${evidenceRecords.length} | ResearchPackages=${researchPackages.length}`,
      `MTF=${activeRegimeReport.alignmentSummary}`,
    ].join(' | ');
  }, [activeRegimeReport, activeDataQuality, evidenceRecords.length, researchPackages.length]);

  const handleCaptureActiveChartSnapshot = useCallback((): string | null => {
    const entry = canvasRegistryRef.current.get(activeChart.id) ?? null;
    const canvas = compositeChartLayers(entry);
    if (!canvas) return null;
    try {
      return canvas.toDataURL('image/png', 0.85);
    } catch {
      return null;
    }
  }, [activeChart.id]);

  // Institutional Batch 7 alert evaluator (multi-symbol, multi-timeframe, causal closed-bar/intrabar, watchlist targets)
  useEffect(() => {
    void dataRevision;
    void activeBars;
    void feedMode;
    if (!alertSnap.alerts.some((a) => a.status === 'active')) return;
    const watchlists = loadWatchlists();
    alertEngineRef.current?.scheduleEvaluation({
      adapter,
      watchlists,
      onTriggerToast: (evt) => {
        showToast(
          `Alert [${evt.priority.toUpperCase()}]: ${evt.alertName} (${evt.symbol} ${evt.timeframe})`
        );
      },
    });
  }, [dataRevision, activeBars, feedMode, alertSnap.alerts, adapter, showToast]);

  // Panel resizers
  const dragModeRef = useRef<'right' | 'bottom' | null>(null);
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (dragModeRef.current === 'right') {
        setRightWidth(Math.max(240, Math.min(540, window.innerWidth - e.clientX)));
      } else if (dragModeRef.current === 'bottom') {
        setBottomHeight(Math.max(90, Math.min(380, window.innerHeight - e.clientY)));
      }
    };
    const onUp = () => {
      dragModeRef.current = null;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  // Close insert popover on outside click
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (insertBtnRef.current && insertBtnRef.current.contains(e.target as Node)) return;
      setInsertOpen(false);
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);

  // Batch 4 drawing, group, indicator, chart config, template & shortcut handlers
  const activeSelectedIds = selectedDrawingIdsByChart[activeChart.id] || [];
  const activeSelectedDrawing =
    activeSelectedIds.length > 0
      ? activeChart.drawings.find((d) => d.id === activeSelectedIds[activeSelectedIds.length - 1]) || null
      : null;
  const allDrawingsLocked =
    activeChart.drawings.length > 0 && activeChart.drawings.every((d) => Boolean(d.locked));
  const canUndoDraw = historyRef.current.canUndo(activeChart.id);
  const canRedoDraw = historyRef.current.canRedo(activeChart.id);

  const bumpHistory = useCallback(() => setHistoryNonce((n) => n + 1), []);

  const handleSelectDrawings = useCallback(
    (idx: number, ids: number[]) => {
      const target = charts[idx];
      if (!target) return;
      setSelectedDrawingIdsByChart((prev) => ({ ...prev, [target.id]: ids }));
    },
    [charts]
  );

  const handleSelectDrawingSingle = useCallback(
    (id: number, additive = false) => {
      setSelectedDrawingIdsByChart((prev) => {
        const cur = prev[activeChart.id] || [];
        if (!additive) return { ...prev, [activeChart.id]: [id] };
        const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
        return { ...prev, [activeChart.id]: next };
      });
    },
    [activeChart.id]
  );

  const handleBeginDrawingEdit = useCallback(
    (idx: number) => {
      const target = charts[idx];
      if (!target) return;
      historyRef.current.pushBeforeChange(target.id, target.drawings, target.drawingGroups || [], 'Edit');
      bumpHistory();
    },
    [charts, bumpHistory]
  );

  const handleUpdateDrawingLive = useCallback(
    (idx: number, drawingId: number, updated: DrawingObject) => {
      setCharts((prev) => {
        const source = prev[idx];
        const sourceSym = source?.symbol;
        return prev.map((c, i) => {
          const shouldApply = sync.drawings && sourceSym ? c.symbol === sourceSym : i === idx;
          if (!shouldApply) return c;
          return {
            ...c,
            drawings: c.drawings.map((d) => (d.id === drawingId ? { ...updated } : d)),
          };
        });
      });
    },
    [sync.drawings]
  );

  const handleUpdateDrawingsLive = useCallback(
    (idx: number, updates: Array<{ id: number; drawing: DrawingObject }>) => {
      if (!updates.length) return;
      const byId = new Map(updates.map((u) => [u.id, u.drawing]));
      setCharts((prev) => {
        const source = prev[idx];
        const sourceSym = source?.symbol;
        return prev.map((c, i) => {
          const shouldApply = sync.drawings && sourceSym ? c.symbol === sourceSym : i === idx;
          if (!shouldApply) return c;
          return {
            ...c,
            drawings: c.drawings.map((d) => {
              const nxt = byId.get(d.id);
              return nxt ? { ...nxt } : d;
            }),
          };
        });
      });
    },
    [sync.drawings]
  );

  const handleUpdateDrawingById = useCallback(
    (id: number, patch: Partial<DrawingObject>) => {
      const target = charts[safeFocusedIdx];
      if (!target) return;
      historyRef.current.pushBeforeChange(target.id, target.drawings, target.drawingGroups || [], 'Update');
      bumpHistory();
      setCharts((prev) => {
        const srcSym = prev[safeFocusedIdx]?.symbol;
        return prev.map((c, i) => {
          const shouldApply = sync.drawings && srcSym ? c.symbol === srcSym : i === safeFocusedIdx;
          if (!shouldApply) return c;
          return {
            ...c,
            drawings: c.drawings.map((d) => (d.id === id ? { ...d, ...patch } : d)),
          };
        });
      });
    },
    [charts, safeFocusedIdx, sync.drawings, bumpHistory]
  );

  const handleUpdateSelectedDrawings = useCallback(
    (patch: Partial<DrawingObject>) => {
      const target = charts[safeFocusedIdx];
      const ids = selectedDrawingIdsByChart[target?.id || ''] || [];
      if (!target || ids.length === 0) return;
      const idSet = new Set(ids);
      historyRef.current.pushBeforeChange(target.id, target.drawings, target.drawingGroups || [], 'Style');
      bumpHistory();
      setCharts((prev) => {
        const srcSym = prev[safeFocusedIdx]?.symbol;
        return prev.map((c, i) => {
          const shouldApply = sync.drawings && srcSym ? c.symbol === srcSym : i === safeFocusedIdx;
          if (!shouldApply) return c;
          return {
            ...c,
            drawings: c.drawings.map((d) => (idSet.has(d.id) ? { ...d, ...patch } : d)),
          };
        });
      });
    },
    [charts, safeFocusedIdx, selectedDrawingIdsByChart, sync.drawings, bumpHistory]
  );

  const handleDeleteDrawingById = useCallback(
    (id: number) => {
      const target = charts[safeFocusedIdx];
      if (!target) return;
      historyRef.current.pushBeforeChange(target.id, target.drawings, target.drawingGroups || [], 'Delete');
      bumpHistory();
      setCharts((prev) => {
        const srcSym = prev[safeFocusedIdx]?.symbol;
        return prev.map((c, i) => {
          const shouldApply = sync.drawings && srcSym ? c.symbol === srcSym : i === safeFocusedIdx;
          if (!shouldApply) return c;
          return { ...c, drawings: c.drawings.filter((d) => d.id !== id) };
        });
      });
      setSelectedDrawingIdsByChart((prev) => ({
        ...prev,
        [target.id]: (prev[target.id] || []).filter((x) => x !== id),
      }));
    },
    [charts, safeFocusedIdx, sync.drawings, bumpHistory]
  );

  const handleDeleteSelectedDrawings = useCallback(() => {
    const target = charts[safeFocusedIdx];
    const ids = selectedDrawingIdsByChart[target?.id || ''] || [];
    if (!target || ids.length === 0) return;
    const idSet = new Set(ids);
    historyRef.current.pushBeforeChange(target.id, target.drawings, target.drawingGroups || [], 'Delete');
    bumpHistory();
    setCharts((prev) => {
      const srcSym = prev[safeFocusedIdx]?.symbol;
      return prev.map((c, i) => {
        const shouldApply = sync.drawings && srcSym ? c.symbol === srcSym : i === safeFocusedIdx;
        if (!shouldApply) return c;
        return { ...c, drawings: c.drawings.filter((d) => !idSet.has(d.id)) };
      });
    });
    setSelectedDrawingIdsByChart((prev) => ({ ...prev, [target.id]: [] }));
    showToast(`Deleted ${ids.length} drawing${ids.length > 1 ? 's' : ''}`);
  }, [charts, safeFocusedIdx, selectedDrawingIdsByChart, sync.drawings, bumpHistory, showToast]);

  const handleDuplicateSelectedDrawing = useCallback(() => {
    if (!activeSelectedDrawing) return;
    const target = charts[safeFocusedIdx];
    if (!target) return;
    historyRef.current.pushBeforeChange(target.id, target.drawings, target.drawingGroups || [], 'Duplicate');
    bumpHistory();
    const bumpPx = activeSelectedDrawing.p1 * 0.0025;
    const copy: DrawingObject = {
      ...activeSelectedDrawing,
      id: Date.now() + Math.floor(Math.random() * 1000),
      p1: activeSelectedDrawing.p1 + bumpPx,
      p2: activeSelectedDrawing.p2 + bumpPx,
      points: activeSelectedDrawing.points?.map((p) => ({ ...p, p: p.p + bumpPx })),
      fibLevels: activeSelectedDrawing.fibLevels?.map((l) => ({ ...l })),
      visibility: activeSelectedDrawing.visibility ? { ...activeSelectedDrawing.visibility } : undefined,
      name: activeSelectedDrawing.name ? `${activeSelectedDrawing.name} Copy` : undefined,
    };
    setCharts((prev) =>
      prev.map((c, i) => {
        const shouldApply = sync.drawings ? c.symbol === target.symbol : i === safeFocusedIdx;
        return shouldApply ? { ...c, drawings: [...c.drawings, copy] } : c;
      })
    );
    setSelectedDrawingIdsByChart((prev) => ({ ...prev, [target.id]: [copy.id] }));
    showToast('Duplicated drawing');
  }, [activeSelectedDrawing, charts, safeFocusedIdx, sync.drawings, bumpHistory, showToast]);

  const handleZOrderDrawing = useCallback(
    (dir: 'up' | 'down') => {
      if (!activeSelectedDrawing) return;
      const target = charts[safeFocusedIdx];
      if (!target) return;
      historyRef.current.pushBeforeChange(target.id, target.drawings, target.drawingGroups || [], 'Reorder');
      bumpHistory();
      setCharts((prev) =>
        prev.map((c, i) => {
          if (i !== safeFocusedIdx) return c;
          const arr = c.drawings.slice();
          const idx = arr.findIndex((d) => d.id === activeSelectedDrawing.id);
          if (idx < 0) return c;
          const nextIdx = dir === 'up' ? Math.min(arr.length - 1, idx + 1) : Math.max(0, idx - 1);
          if (nextIdx === idx) return c;
          const [item] = arr.splice(idx, 1);
          arr.splice(nextIdx, 0, item);
          return { ...c, drawings: arr };
        })
      );
    },
    [activeSelectedDrawing, charts, safeFocusedIdx, bumpHistory]
  );

  const handleUndoDraw = useCallback(() => {
    const target = charts[safeFocusedIdx];
    if (!target) return;
    const snap = historyRef.current.undo(target.id, target.drawings, target.drawingGroups || []);
    if (!snap) return;
    bumpHistory();
    setCharts((prev) =>
      prev.map((c, i) =>
        i === safeFocusedIdx ? { ...c, drawings: snap.drawings, drawingGroups: snap.groups } : c
      )
    );
    showToast(`Undid ${snap.label}`);
  }, [charts, safeFocusedIdx, bumpHistory, showToast]);

  const handleRedoDraw = useCallback(() => {
    const target = charts[safeFocusedIdx];
    if (!target) return;
    const snap = historyRef.current.redo(target.id, target.drawings, target.drawingGroups || []);
    if (!snap) return;
    bumpHistory();
    setCharts((prev) =>
      prev.map((c, i) =>
        i === safeFocusedIdx ? { ...c, drawings: snap.drawings, drawingGroups: snap.groups } : c
      )
    );
    showToast(`Redid ${snap.label}`);
  }, [charts, safeFocusedIdx, bumpHistory, showToast]);

  const handleToggleLockAll = useCallback(() => {
    const target = charts[safeFocusedIdx];
    if (!target || target.drawings.length === 0) return;
    const nextLocked = !target.drawings.every((d) => Boolean(d.locked));
    historyRef.current.pushBeforeChange(target.id, target.drawings, target.drawingGroups || [], 'Lock');
    bumpHistory();
    setCharts((prev) =>
      prev.map((c, i) =>
        i === safeFocusedIdx
          ? { ...c, drawings: c.drawings.map((d) => ({ ...d, locked: nextLocked })) }
          : c
      )
    );
    showToast(nextLocked ? 'All drawings locked' : 'All drawings unlocked');
  }, [charts, safeFocusedIdx, bumpHistory, showToast]);

  const handleAddGroup = useCallback(
    (name: string) => {
      const target = charts[safeFocusedIdx];
      if (!target) return;
      const g: DrawingGroup = {
        id: `grp_${Date.now().toString(36)}`,
        name: name.trim() || 'Group',
        visible: true,
        locked: false,
        collapsed: false,
      };
      historyRef.current.pushBeforeChange(target.id, target.drawings, target.drawingGroups || [], 'Group');
      bumpHistory();
      setCharts((prev) =>
        prev.map((c, i) =>
          i === safeFocusedIdx ? { ...c, drawingGroups: [...(c.drawingGroups || []), g] } : c
        )
      );
    },
    [charts, safeFocusedIdx, bumpHistory]
  );

  const handleUpdateGroup = useCallback(
    (id: string, patch: Partial<DrawingGroup>) => {
      const target = charts[safeFocusedIdx];
      if (target && (patch.name !== undefined || patch.locked !== undefined || patch.visible !== undefined)) {
        historyRef.current.pushBeforeChange(
          target.id,
          target.drawings,
          target.drawingGroups || [],
          patch.name !== undefined ? 'Rename Group' : 'Update Group'
        );
        bumpHistory();
      }
      setCharts((prev) =>
        prev.map((c, i) =>
          i === safeFocusedIdx
            ? {
                ...c,
                drawingGroups: (c.drawingGroups || []).map((g) =>
                  g.id === id ? { ...g, ...patch } : g
                ),
              }
            : c
        )
      );
    },
    [charts, safeFocusedIdx, bumpHistory]
  );

  const handleDeleteGroup = useCallback(
    (id: string) => {
      const target = charts[safeFocusedIdx];
      if (!target) return;
      historyRef.current.pushBeforeChange(target.id, target.drawings, target.drawingGroups || [], 'Ungroup');
      bumpHistory();
      setCharts((prev) =>
        prev.map((c, i) =>
          i === safeFocusedIdx
            ? {
                ...c,
                drawingGroups: (c.drawingGroups || []).filter((g) => g.id !== id),
                drawings: c.drawings.map((d) => (d.groupId === id ? { ...d, groupId: undefined } : d)),
              }
            : c
        )
      );
    },
    [charts, safeFocusedIdx, bumpHistory]
  );

  const handleToggleIndicator = useCallback(
    (uid: string) => {
      setCharts((prev) =>
        prev.map((c, i) =>
          i === safeFocusedIdx
            ? {
                ...c,
                indicators: c.indicators.map((ind) =>
                  ind.uid === uid ? { ...ind, visible: !ind.visible } : ind
                ),
              }
            : c
        )
      );
    },
    [safeFocusedIdx]
  );

  const handleUpdateIndicator = useCallback(
    (uid: string, patch: Partial<IndicatorConfig>) => {
      setCharts((prev) =>
        prev.map((c, i) =>
          i === safeFocusedIdx
            ? {
                ...c,
                indicators: c.indicators.map((ind) =>
                  ind.uid === uid ? { ...ind, ...patch } : ind
                ),
              }
            : c
        )
      );
    },
    [safeFocusedIdx]
  );

  const handleRemoveIndicator = useCallback(
    (uid: string) => {
      setCharts((prev) =>
        prev.map((c, i) =>
          i === safeFocusedIdx
            ? { ...c, indicators: c.indicators.filter((ind) => ind.uid !== uid) }
            : c
        )
      );
    },
    [safeFocusedIdx]
  );

  // Per-chart config handlers
  const handlePatchChart = useCallback(
    (patch: Partial<ChartConfig>) => {
      setCharts((prev) => prev.map((c, i) => (i === safeFocusedIdx ? { ...c, ...patch } : c)));
    },
    [safeFocusedIdx]
  );

  const handlePatchAppearance = useCallback(
    (patch: Partial<ChartAppearancePrefs>) => {
      setCharts((prev) =>
        prev.map((c, i) =>
          i === safeFocusedIdx ? { ...c, appearance: { ...(c.appearance || {}), ...patch } } : c
        )
      );
    },
    [safeFocusedIdx]
  );

  const handlePatchScale = useCallback(
    (patch: Partial<ScaleConfig>) => {
      setCharts((prev) =>
        prev.map((c, i) => {
          if (i !== safeFocusedIdx) return c;
          const baseScale: ScaleConfig = {
            mode: c.logScale ? 'log' : 'normal',
            inverted: false,
            autoScale: c.autoScale ?? true,
            scaleMult: 1,
            visible: true,
            topMarginPct: 8,
            bottomMarginPct: 8,
            ...(c.scaleConfig || {}),
          };
          const nextScale: ScaleConfig = {
            ...baseScale,
            ...patch,
          };
          return {
            ...c,
            scaleConfig: nextScale,
            logScale: patch.mode != null ? patch.mode === 'log' : c.logScale,
            autoScale: patch.autoScale != null ? patch.autoScale : c.autoScale,
          };
        })
      );
    },
    [safeFocusedIdx]
  );

  const handlePatchTimeAxis = useCallback(
    (patch: Partial<TimeAxisConfig>) => {
      setCharts((prev) =>
        prev.map((c, i) =>
          i === safeFocusedIdx
            ? { ...c, timeAxisConfig: { ...(c.timeAxisConfig || {}), ...patch } }
            : c
        )
      );
    },
    [safeFocusedIdx]
  );

  const handlePatchSessions = useCallback(
    (patch: Partial<SessionOverlayConfig>) => {
      setCharts((prev) =>
        prev.map((c, i) =>
          i === safeFocusedIdx
            ? { ...c, sessionConfig: { ...(c.sessionConfig || {}), ...patch } }
            : c
        )
      );
    },
    [safeFocusedIdx]
  );

  const handleResetScale = useCallback(() => {
    setCharts((prev) =>
      prev.map((c, i) =>
        i === safeFocusedIdx
          ? {
              ...c,
              autoScale: true,
              scaleMult: 1,
              offset: 0,
              futureOffsetBars: 0,
              scaleConfig: {
                ...(c.scaleConfig || {}),
                autoScale: true,
                manualMin: undefined,
                manualMax: undefined,
              },
            }
          : c
      )
    );
  }, [safeFocusedIdx]);

  const handleReturnToLatest = useCallback(() => {
    setCharts((prev) =>
      prev.map((c, i) => (i === safeFocusedIdx ? { ...c, offset: 0, futureOffsetBars: 0 } : c))
    );
  }, [safeFocusedIdx]);

  const handleStepRange = useCallback(
    (dir: -1 | 1) => {
      setCharts((prev) =>
        prev.map((c, i) => {
          if (i !== safeFocusedIdx) return c;
          const step = Math.max(5, Math.round(c.viewCount * 0.25));
          const maxOff = Math.max(0, activeBars.length - 15);
          const nextOff = Math.max(0, Math.min(maxOff, c.offset + (dir === -1 ? step : -step)));
          return { ...c, offset: nextOff };
        })
      );
    },
    [safeFocusedIdx, activeBars.length]
  );

  const handleGoToDate = useCallback(
    (ts: number) => {
      if (!activeBars.length) {
        showToast('No loaded bars to jump within');
        return;
      }
      const match = findNearestBarIndexByTimestamp(activeBars, ts, Infinity);
      if (!match) return;
      const half = Math.floor(activeChart.viewCount / 2);
      const maxOff = Math.max(0, activeBars.length - 15);
      const nextOff = Math.max(0, Math.min(maxOff, activeBars.length - 1 - match.index - half));
      setCharts((prev) =>
        prev.map((c, i) => (i === safeFocusedIdx ? { ...c, offset: nextOff, futureOffsetBars: 0 } : c))
      );
      showToast(`Jumped to ${new Date(match.bar.t).toISOString().slice(0, 16).replace('T', ' ')} UTC`);
    },
    [activeBars, activeChart.viewCount, safeFocusedIdx, showToast]
  );

  // Template handlers
  const handleSaveTemplate = useCallback(
    (name: string) => {
      const tpl = createTemplateFromChart(activeChart, name, { showDrawings, showVP, showSessions });
      const next = [tpl, ...templates];
      setTemplates(next);
      const saved = saveChartTemplates(next);
      showToast(saved.ok ? `Saved template "${tpl.name}"` : `Saved in session only: ${saved.error}`);
    },
    [activeChart, showDrawings, showVP, showSessions, templates, showToast]
  );

  const handleApplyTemplate = useCallback(
    (tpl: ChartTemplateRecord) => {
      setCharts((prev) =>
        prev.map((c, i) => (i === safeFocusedIdx ? applyTemplateToChart(c, tpl) : c))
      );
      setShowVP(tpl.showVP);
      setShowSessions(tpl.showSessions);
      setShowDrawings(tpl.showDrawings);
      showToast(`Applied template "${tpl.name}"`);
    },
    [safeFocusedIdx, showToast]
  );

  const handleRenameTemplate = useCallback(
    (id: string, name: string) => {
      const next = templates.map((t) =>
        t.id === id ? { ...t, name: name.trim() || t.name, updatedAt: new Date().toISOString() } : t
      );
      setTemplates(next);
      const saved = saveChartTemplates(next);
      if (!saved.ok && saved.error) showToast(saved.error);
    },
    [templates, showToast]
  );

  const handleDuplicateTemplate = useCallback(
    (id: string) => {
      const src = templates.find((t) => t.id === id);
      if (!src) return;
      const now = new Date().toISOString();
      const dup: ChartTemplateRecord = {
        ...src,
        id: `tpl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        name: `${src.name} Copy`,
        isDefault: false,
        createdAt: now,
        updatedAt: now,
        appearance: { ...src.appearance },
        scaleConfig: { ...src.scaleConfig },
        timeAxisConfig: { ...src.timeAxisConfig },
        sessionConfig: { ...src.sessionConfig },
        footprintSettings: src.footprintSettings ? { ...src.footprintSettings } : undefined,
        indicators: src.indicators.map((ind) => ({ ...ind })),
      };
      const next = [dup, ...templates];
      setTemplates(next);
      const saved = saveChartTemplates(next);
      showToast(saved.ok ? `Duplicated "${src.name}"` : `Duplicated in session only: ${saved.error}`);
    },
    [templates, showToast]
  );

  const handleDeleteTemplate = useCallback(
    (id: string) => {
      if (templates.length <= 1) {
        showToast('At least one chart template must remain');
        return;
      }
      const next = templates.filter((t) => t.id !== id);
      setTemplates(next);
      const saved = saveChartTemplates(next);
      showToast(saved.ok ? 'Template deleted' : `Deleted in session only: ${saved.error}`);
    },
    [templates, showToast]
  );

  const handleSetDefaultTemplate = useCallback(
    (id: string) => {
      const next = templates.map((t) => ({ ...t, isDefault: t.id === id }));
      setTemplates(next);
      const saved = saveChartTemplates(next);
      showToast(saved.ok ? 'Updated default chart template' : saved.error || 'Failed to save default');
    },
    [templates, showToast]
  );

  const handleImportTemplates = useCallback(
    (incoming: ChartTemplateRecord[]) => {
      const next = [...incoming, ...templates];
      setTemplates(next);
      const saved = saveChartTemplates(next);
      if (!saved.ok && saved.error) showToast(saved.error);
    },
    [templates, showToast]
  );

  const handleResetTemplates = useCallback(() => {
    const fresh = resetTemplatesToDefaults();
    setTemplates(fresh);
    showToast('Reset chart templates to defaults');
  }, [showToast]);

  const handleUpdateShortcut = useCallback(
    (id: string, key: string) => {
      const next = shortcuts.map((s) => (s.id === id ? { ...s, key } : s));
      setShortcuts(next);
      saveShortcuts(next);
    },
    [shortcuts]
  );

  const handleResetShortcuts = useCallback(() => {
    const fresh = DEFAULT_SHORTCUTS.map((s) => ({ ...s }));
    setShortcuts(fresh);
    saveShortcuts(fresh);
    showToast('Reset shortcuts to defaults');
  }, [showToast]);

  // Keyboard shortcuts (registry-driven, editable & CodeMirror guarded)
  useEffect(() => {
    const byId = new Map(shortcuts.map((s) => [s.id, s.key]));
    const hit = (e: KeyboardEvent, id: string) => matchesShortcutEvent(e, byId.get(id) || '');

    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target) || isEditableTarget(document.activeElement)) return;
      if (e.altKey && e.shiftKey && e.key.toLowerCase() === 't') {
        e.preventDefault();
        setClosedTabs((prev) => {
          if (!prev.length) return prev;
          const [latest, ...rest] = prev;
          setCharts((cur) => {
            const exists = cur.some((c) => c.id === latest.chart.id);
            const restored = exists
              ? { ...latest.chart, id: `ch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}` }
              : latest.chart;
            const next = [...cur, restored];
            setFocusedIdx(next.length - 1);
            return next;
          });
          showToast(`Reopened ${latest.chart.symbol} tab`);
          return rest;
        });
        return;
      }
      if (e.altKey && !e.shiftKey && e.key.toLowerCase() === 't') {
        e.preventDefault();
        setSymbolModalNewTabMode(true);
        setSymbolModalOpen(true);
        return;
      }
      if (e.key === 'Escape') {
        setTool('cursor');
        setInsertOpen(false);
        setSymbolModalOpen(false);
        setSymbolModalNewTabMode(false);
        setIndOpen(false);
        setAlertOpen(false);
        setNotifCentreOpen(false);
        setEditingAlert(null);
        setBuilderPresetPrice(null);
        setCompareOpen(false);
        setShortcutsOpen(false);
        setSettingsOpen(false);
        setWsManagerOpen(false);
        setChartConfigOpen(false);
        setReplaySessionsOpen(false);
        setJournalOpen(false);
        setIntelligenceOpen(false);
        setClearDrawingsConfirmOpen(false);
        setSelectedDrawingIdsByChart((prev) => ({ ...prev, [activeChart.id]: [] }));
        return;
      }
      if (replay.active) {
        if (e.key === ' ') {
          e.preventDefault();
          setReplay((prev) => ({ ...prev, playing: !prev.playing }));
          return;
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          if (e.shiftKey) {
            const jmp = findSessionJumpTimestamp(activeFullBars, replay.currentTimestampMs, 'prev', replay.timezone, activeChart.marketType);
            if (jmp) {
              setReplay((prev) => ({ ...prev, playing: false, currentTimestampMs: jmp.timestampMs }));
            } else {
              showToast('Already at earliest loaded session.');
            }
          } else {
            const st = stepReplayTimestamp(activeFullBars, replay.currentTimestampMs, -1);
            if (st) setReplay((prev) => ({ ...prev, playing: false, currentTimestampMs: st.timestampMs }));
          }
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          if (e.shiftKey) {
            const jmp = findSessionJumpTimestamp(activeFullBars, replay.currentTimestampMs, 'next', replay.timezone, activeChart.marketType);
            if (jmp) {
              setReplay((prev) => ({ ...prev, playing: false, currentTimestampMs: jmp.timestampMs }));
            } else {
              showToast('Already at latest loaded session.');
            }
          } else {
            const st = stepReplayTimestamp(activeFullBars, replay.currentTimestampMs, 1);
            if (st) setReplay((prev) => ({ ...prev, playing: false, currentTimestampMs: st.timestampMs }));
          }
          return;
        }
        if (e.key === 'Home' && activeFullBars.length) {
          e.preventDefault();
          setReplay((prev) => ({ ...prev, playing: false, currentTimestampMs: activeFullBars[0].t }));
          return;
        }
        if (e.key === 'End' && activeFullBars.length) {
          e.preventDefault();
          setReplay((prev) => ({ ...prev, playing: false, currentTimestampMs: activeFullBars[activeFullBars.length - 1].t }));
          return;
        }
      }
      if (hit(e, 'undo')) {
        e.preventDefault();
        handleUndoDraw();
      } else if (hit(e, 'redo')) {
        e.preventDefault();
        handleRedoDraw();
      } else if (hit(e, 'copy_drawing') && activeSelectedDrawing) {
        setDrawingClipboard({ ...activeSelectedDrawing });
        showToast('Copied selected drawing');
      } else if (hit(e, 'paste_drawing') && drawingClipboard) {
        e.preventDefault();
        const target = charts[safeFocusedIdx];
        if (!target) return;
        historyRef.current.pushBeforeChange(target.id, target.drawings, target.drawingGroups || [], 'Paste');
        bumpHistory();
        const bumpPx = drawingClipboard.p1 * 0.002;
        const pasted: DrawingObject = {
          ...drawingClipboard,
          id: Date.now() + Math.floor(Math.random() * 1000),
          p1: drawingClipboard.p1 + bumpPx,
          p2: drawingClipboard.p2 + bumpPx,
          points: drawingClipboard.points?.map((p) => ({ ...p, p: p.p + bumpPx })),
          fibLevels: drawingClipboard.fibLevels?.map((l) => ({ ...l })),
        };
        setCharts((prev) =>
          prev.map((c, i) => (i === safeFocusedIdx ? { ...c, drawings: [...c.drawings, pasted] } : c))
        );
        setSelectedDrawingIdsByChart((prev) => ({ ...prev, [target.id]: [pasted.id] }));
        showToast('Pasted drawing');
      } else if (hit(e, 'delete_drawing') && activeSelectedIds.length > 0) {
        e.preventDefault();
        handleDeleteSelectedDrawings();
      } else if (hit(e, 'tool_trend')) {
        e.preventDefault();
        setTool('trend');
      } else if (hit(e, 'tool_hline')) {
        e.preventDefault();
        setTool('hline');
      } else if (hit(e, 'tool_vline')) {
        e.preventDefault();
        setTool('vline');
      } else if (hit(e, 'tool_rect')) {
        e.preventDefault();
        setTool('rect');
      } else if (hit(e, 'tool_fib')) {
        e.preventDefault();
        setTool('fib');
      } else if (hit(e, 'tool_text')) {
        e.preventDefault();
        setTool('text');
      } else if (hit(e, 'toggle_magnet')) {
        e.preventDefault();
        setMagnetMode((m) => {
          const next: MagnetMode = m === 'off' ? 'weak' : m === 'weak' ? 'strong' : 'off';
          showToast(`Magnet mode: ${next.toUpperCase()}`);
          return next;
        });
      } else if (hit(e, 'zoom_in')) {
        e.preventDefault();
        setCharts((prev) =>
          prev.map((c, i) =>
            i === safeFocusedIdx ? { ...c, viewCount: Math.max(20, Math.round(c.viewCount * 0.85)) } : c
          )
        );
      } else if (hit(e, 'zoom_out')) {
        e.preventDefault();
        setCharts((prev) =>
          prev.map((c, i) =>
            i === safeFocusedIdx ? { ...c, viewCount: Math.min(450, Math.round(c.viewCount * 1.18)) } : c
          )
        );
      } else if (hit(e, 'reset_view')) {
        e.preventDefault();
        handleResetScale();
      } else if (hit(e, 'latest_bar')) {
        e.preventDefault();
        handleReturnToLatest();
      } else if (hit(e, 'pan_left')) {
        e.preventDefault();
        handleStepRange(-1);
      } else if (hit(e, 'pan_right')) {
        e.preventDefault();
        handleStepRange(1);
      } else if (hit(e, 'toggle_maximize')) {
        e.preventDefault();
        setMaximizedChartId((cur) => (cur === activeChart.id ? null : activeChart.id));
      } else if (hit(e, 'toggle_drawings')) {
        e.preventDefault();
        setShowDrawings((v) => !v);
      } else if (hit(e, 'open_indicators')) {
        e.preventDefault();
        setIndOpen((v) => !v);
      } else if (hit(e, 'open_shortcuts')) {
        setShortcutsOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    shortcuts,
    replay.active,
    replay.currentTimestampMs,
    replay.timezone,
    activeFullBars,
    activeChart.marketType,
    activeChart.id,
    activeSelectedDrawing,
    activeSelectedIds.length,
    drawingClipboard,
    charts,
    safeFocusedIdx,
    handleUndoDraw,
    handleRedoDraw,
    handleDeleteSelectedDrawings,
    handleResetScale,
    handleReturnToLatest,
    handleStepRange,
    bumpHistory,
    showToast,
  ]);

  const ensureChartsForLayout = (nextLayout: LayoutCount, current: ChartConfig[]) => {
    const copy = current.slice();
    const baseChart = copy[safeFocusedIdx];
    const baseTf = baseChart?.tf || '1h';
    const mkt: MarketType = baseChart?.marketType || feedModeToMarketType(feedMode);
    const catalog =
      mkt === 'synthetic'
        ? SYNTHETIC_INSTRUMENTS.map((s) => s.symbol)
        : (mkt === 'usdm'
            ? DEFAULT_BINANCE_SYMBOLS.usdm
            : mkt === 'coinm'
              ? DEFAULT_BINANCE_SYMBOLS.coinm
              : DEFAULT_BINANCE_SYMBOLS.spot
          ).map((s) => s.symbol);

    while (copy.length < nextLayout) {
      const nextSym = catalog[copy.length % catalog.length] || defaultSymbolForMarket(mkt).symbol;
      copy.push(
        makeChart(nextSym, baseTf, {
          marketType: mkt,
          pair: nextSym.replace(/_PERP$|_\d+$/, ''),
          seriesType: 'kline',
          contractType: 'PERPETUAL',
        })
      );
    }
    return copy;
  };

  const handleLayoutChange = (nextLayout: LayoutCount) => {
    setCharts((prev) => ensureChartsForLayout(nextLayout, prev));
    setLayout(nextLayout);
    if (nextLayout > 1 && focusedIdx >= nextLayout) setFocusedIdx(0);
    showToast(`Switched to ${nextLayout}-chart layout`);
  };

  const handleAddChart = () => {
    const nextLayout: LayoutCount =
      layout === 1 ? 2 : layout === 2 ? 4 : layout === 4 ? 6 : 8;
    const mkt = activeChart.marketType || feedModeToMarketType(feedMode);
    const catalog = adapter.getSymbolCatalog(mkt);
    setCharts((prev) => {
      const nextSym = catalog[prev.length % (catalog.length || 1)]?.symbol || defaultSymbolForMarket(mkt).symbol;
      const added = [
        ...prev,
        makeChart(nextSym, activeChart.tf, {
          marketType: mkt,
          pair: nextSym.replace(/_PERP$|_\d+$/, ''),
        }),
      ];
      return ensureChartsForLayout(nextLayout, added);
    });
    setLayout(nextLayout);
  };

  const handleDuplicateChart = (idx: number, asNewTabOnly = false) => {
    const src = charts[idx];
    if (!src) return;
    captureChartThumbnail(src.id);
    const nextLayout: LayoutCount =
      asNewTabOnly && layout === 1
        ? 1
        : layout < 8
          ? layout === 1
            ? 2
            : layout === 2
              ? 4
              : layout === 4
                ? 6
                : 8
          : 8;
    const dup = makeChart(src.symbol, src.tf, {
      marketType: src.marketType,
      seriesType: src.seriesType,
      contractType: src.contractType,
      pair: src.pair,
      type: src.type,
      logScale: src.logScale,
      autoScale: src.autoScale,
      scaleMult: src.scaleMult,
      futureOffsetBars: src.futureOffsetBars,
      showStructure: src.showStructure,
      showFootprint: src.showFootprint,
      footprintSettings: src.footprintSettings ? { ...src.footprintSettings } : undefined,
      appearance: src.appearance ? { ...src.appearance } : undefined,
      scaleConfig: src.scaleConfig ? { ...src.scaleConfig } : undefined,
      timeAxisConfig: src.timeAxisConfig ? { ...src.timeAxisConfig } : undefined,
      sessionConfig: src.sessionConfig ? { ...src.sessionConfig } : undefined,
      indicators: JSON.parse(JSON.stringify(src.indicators)),
    });
    setCharts((prev) => {
      const next = prev.slice();
      next.splice(idx + 1, 0, dup);
      return nextLayout > 1 ? ensureChartsForLayout(nextLayout, next) : next;
    });
    setLayout(nextLayout);
    setFocusedIdx(idx + 1);
    showToast(`Duplicated ${src.symbol}`);
  };

  const handleCloseChart = (idx: number) => {
    if (charts.length <= 1) return;
    const removed = charts[idx];
    if (removed) {
      captureChartThumbnail(removed.id);
      setClosedTabs((prev) => [{ chart: removed, closedAt: Date.now() }, ...prev].slice(0, 15));
      evictChartPerformanceState(removed.id);
      historyRef.current.clearChart(removed.id);
      if (maximizedChartId === removed.id) setMaximizedChartId(null);
      setSelectedDrawingIdsByChart((prev) => {
        if (!(removed.id in prev)) return prev;
        const copy = { ...prev };
        delete copy[removed.id];
        return copy;
      });
    }
    setCharts((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      let nl: LayoutCount = layout;
      if (layout > 1) {
        const sizes: LayoutCount[] = [8, 6, 4, 2, 1];
        nl = sizes.find((s) => s <= next.length) || 1;
        setLayout(nl);
      }
      const nextIds = (nl === 1 ? next : next.slice(0, nl)).map((c) => c.id);
      setSharedCrosshair((cur) => sanitizeSharedCrosshair(cur, nextIds));
      return next;
    });
    setFocusedIdx((cur) => {
      const nextLen = Math.max(1, charts.length - 1);
      if (cur > idx) return cur - 1;
      if (cur >= nextLen) return nextLen - 1;
      return cur;
    });
  };

  const handleSelectChartTab = (idx: number) => {
    if (idx === safeFocusedIdx) return;
    captureChartThumbnail(activeChart.id);
    setFocusedIdx(idx);
  };

  const handleReopenClosedTab = () => {
    if (!closedTabs.length) {
      showToast('No recently closed chart tabs');
      return;
    }
    captureChartThumbnail(activeChart.id);
    const [latest, ...rest] = closedTabs;
    setClosedTabs(rest);
    setCharts((prev) => {
      const exists = prev.some((c) => c.id === latest.chart.id);
      const restored = exists
        ? { ...latest.chart, id: `ch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}` }
        : latest.chart;
      const next = [...prev, restored];
      setFocusedIdx(next.length - 1);
      return next;
    });
    showToast(`Reopened ${latest.chart.symbol} tab`);
  };

  const handleSelectTabMenuView = (viewId: TabMenuViewId) => {
    switch (viewId) {
      case 'portfolio':
      case 'journal':
        setJournalOpen(true);
        if (viewId === 'portfolio') showToast('Opened Portfolio & Journal Analytics');
        break;
      case 'watchlist':
        setAiOpen(false);
        setRightTab('scanner');
        setRightCollapsed(false);
        break;
      case 'calendar':
        setBottomTab('calendar');
        setBottomCollapsed(false);
        break;
      case 'trade_copier':
        setAiOpen(false);
        setRightTab('journal');
        setRightCollapsed(false);
        break;
      case 'brokers_deals':
        setBottomTab('depth');
        setBottomCollapsed(false);
        break;
      case 'scanner':
        setScannerOpen(true);
        break;
      case 'quant_lab':
        setQuantLabOpen(true);
        break;
      case 'script_studio':
        handleOpenScriptStudio(undefined);
        break;
      case 'intelligence':
        setIntelligenceOpen(true);
        break;
      case 'fundamentals':
        setIsFundamentalModalOpen(true);
        break;
      case 'toggle_right_dock':
        if (dockingStates.rightDock === 'docked' && aiOpen) {
          setAiOpen(false);
          setAiMinimized(true);
          setRightCollapsed(false);
        } else {
          setRightCollapsed((v) => !v);
        }
        break;
      case 'toggle_bottom_dock':
        setBottomCollapsed((v) => !v);
        break;
      case 'backtest_walkforward':
      case 'backtest_montecarlo':
      case 'backtest_sweep':
        setQuantLabOpen(true);
        break;
    }
  };

  const handleSymbolChange = (sym: string, marketOverride?: MarketType) => {
    const targetMkt = marketOverride || activeChart.marketType || feedModeToMarketType(feedMode);
    const metaMatch = adapter.resolveSymbolMeta(sym, targetMkt);
    setCharts((prev) =>
      prev.map((c, i) => {
        if (!sync.symbol && i !== safeFocusedIdx) return c;
        const safeTf = isTimeframeSupportedOnMarket(c.tf, targetMkt) ? c.tf : '1m';
        return {
          ...c,
          symbol: sym,
          pair: metaMatch?.pair || sym.replace(/_PERP$|_\d+$/, ''),
          marketType: targetMkt,
          tf: safeTf,
          offset: 0,
        };
      })
    );
  };

  const handleSymbolSelect = (sel: {
    symbol: string;
    pair: string;
    marketType: MarketType;
    seriesType: SeriesType;
    contractType: ContinuousContractType;
    openInNewTab?: boolean;
  }) => {
    if (sel.marketType === 'spot' && feedMode !== 'binance-spot') {
      adapter.mode = 'binance-spot';
      setFeedMode('binance-spot');
    } else if (sel.marketType === 'usdm' && feedMode !== 'binance-usdm') {
      adapter.mode = 'binance-usdm';
      setFeedMode('binance-usdm');
    } else if (sel.marketType === 'coinm' && feedMode !== 'binance-coinm') {
      adapter.mode = 'binance-coinm';
      setFeedMode('binance-coinm');
    } else if (sel.marketType === 'synthetic' && feedMode !== 'synthetic') {
      adapter.stopAllStreams();
      adapter.mode = 'synthetic';
      setFeedMode('synthetic');
    }

    if (sel.openInNewTab) {
      captureChartThumbnail(activeChart.id);
      const safeTf = isTimeframeSupportedOnMarket(activeChart.tf, sel.marketType) ? activeChart.tf : '1m';
      const created = makeChart(sel.symbol, safeTf, {
        pair: sel.pair,
        marketType: sel.marketType,
        seriesType: sel.seriesType,
        contractType: sel.contractType,
      });
      setCharts((prev) => {
        const next = [...prev, created];
        setFocusedIdx(next.length - 1);
        return next;
      });
      setSymbolModalNewTabMode(false);
      showToast(`Opened ${sel.symbol} in new tab`);
      return;
    }

    setSymbolModalNewTabMode(false);
    setCharts((prev) =>
      prev.map((c, i) => {
        if (!sync.symbol && i !== safeFocusedIdx) return c;
        const safeTf = isTimeframeSupportedOnMarket(c.tf, sel.marketType) ? c.tf : '1m';
        return {
          ...c,
          symbol: sel.symbol,
          pair: sel.pair,
          marketType: sel.marketType,
          seriesType: sel.seriesType,
          contractType: sel.contractType,
          tf: safeTf,
          offset: 0,
        };
      })
    );
    showToast(
      `Loaded ${sel.symbol} (${sel.marketType.toUpperCase()}${sel.seriesType === 'continuous' ? ` · ${sel.contractType}` : ''})`
    );
  };

  const handleTfChange = (tfRaw: Timeframe) => {
    const tf = normalizeTimeframe(tfRaw);
    setCharts((prev) =>
      prev.map((c, i) => {
        if (!sync.timeframe && i !== safeFocusedIdx) return c;
        const mkt = c.marketType || feedModeToMarketType(feedMode);
        if (!isTimeframeSupportedOnMarket(tf, mkt)) {
          showToast(`1s interval is only supported on Binance Spot`);
          return c;
        }
        return { ...c, tf, offset: 0 };
      })
    );
  };

  const handleTypeChange = (type: ChartType) => {
    setCharts((prev) => prev.map((c, i) => (i === safeFocusedIdx ? { ...c, type } : c)));
  };

  const handlePanZoom = useCallback(
    (
      idx: number,
      updates: Partial<ChartConfig>,
      applySyncRange = false,
      visibleRange?: VisibleTimeRange | null
    ) => {
      setCharts((prev) =>
        prev.map((c, i) => {
          if (!applySyncRange && i !== idx) return c;
          if (i === idx) {
            return { ...c, ...updates };
          }
          if (visibleRange) {
            const targetBars = getDisplayBars(c);
            const mapped = computeSyncedRangeForChart(targetBars, visibleRange);
            if (!mapped) return c;
            if (mapped.viewCount === c.viewCount && mapped.offset === c.offset) return c;
            return { ...c, viewCount: mapped.viewCount, offset: mapped.offset };
          }
          if (updates.offset != null) {
            const maxOff = Math.max(0, getDisplayBars(c).length - 15);
            return { ...c, ...updates, offset: Math.max(0, Math.min(maxOff, updates.offset)) };
          }
          return { ...c, ...updates };
        })
      );
    },
    [getDisplayBars]
  );

  const handleHoverBarChange = useCallback((_idx: number, _barIdx: number | null, _hoverY: number | null) => {
    // Stage 1A: Transient interaction state is isolated in transientInteractionStore.
    // Moving cursor over charts never triggers full-tree React re-renders in App.tsx.
  }, []);

  const handleAddDrawing = useCallback(
    (idx: number, d: DrawingObject, resetTool: boolean) => {
      const sourceChart = charts[idx];
      if (sourceChart) {
        historyRef.current.pushBeforeChange(
          sourceChart.id,
          sourceChart.drawings,
          sourceChart.drawingGroups || [],
          `Add ${d.tool.toUpperCase()}`
        );
        bumpHistory();
      }
      const sourceBars = sourceChart ? getDisplayBars(sourceChart) : [];
      const anchored = anchorDrawingWithTimestamps(d, sourceBars);
      const targetSym = sourceChart?.symbol;
      setCharts((prev) =>
        prev.map((c, i) => {
          if (sync.drawings ? c.symbol === targetSym : i === idx) {
            return { ...c, drawings: [...c.drawings, { ...anchored }] };
          }
          return c;
        })
      );
      if (sourceChart) {
        setSelectedDrawingIdsByChart((prev) => ({ ...prev, [sourceChart.id]: [anchored.id] }));
      }
      if (resetTool && !stayInDrawMode) setTool('cursor');
      showToast(`Added ${d.tool.toUpperCase()} drawing`);
    },
    [charts, getDisplayBars, sync.drawings, stayInDrawMode, bumpHistory, showToast]
  );

  const handleRequestMoreHistory = useCallback(
    async (idx: number) => {
      const target = charts[idx];
      if (!target || feedMode === 'synthetic' || feedMode === 'disconnected') return;
      const effMkt = adapter.getEffectiveMarket(target.marketType);
      if (effMkt === 'synthetic' || effMkt === 'csv') return;

      const key = seriesKeyOf(
        effMkt,
        target.symbol,
        target.tf,
        target.seriesType,
        target.contractType,
        target.pair
      );
      const st = adapter.getSeriesState(key);
      const oldestTs = st?.baseBars[0]?.t ?? st?.displayBars[0]?.t;
      if (!oldestTs || st?.loadingMore || st?.hasMoreHistory === false) return;

      const res = await adapter.loadMoreHistory({
        symbol: target.symbol,
        tf: target.tf,
        beforeTimestamp: oldestTs,
        marketType: target.marketType,
        seriesType: target.seriesType,
        contractType: target.contractType,
        pair: target.pair,
      });

      if (res.addedDisplayBars > 0) {
        // Timestamp-based replay automatically preserves exact bar position across left-backfills
        showToast(`Loaded +${res.addedDisplayBars} earlier ${target.tf} bars for ${target.symbol}`);
      } else if (!res.hasMoreHistory) {
        showToast(`Reached earliest available exchange history for ${target.symbol}`);
      }
    },
    [adapter, charts, feedMode, showToast]
  );

  const handleFeedModeChange = (nextMode: FeedMode) => {
    if (nextMode === 'disconnected' || nextMode === 'synthetic') {
      adapter.stopAllStreams();
    }
    adapter.mode = nextMode;
    setFeedMode(nextMode);

    if (nextMode === 'disconnected') {
      setDataRevision((r) => r + 1);
      showToast('Feed disconnected — displaying N/A rather than fabricated data');
      return;
    }

    const nextMarket = feedModeToMarketType(nextMode);
    setCharts((prev) =>
      prev.map((c) => {
        const mapped = mapSymbolForMarket(c.symbol, nextMarket);
        const safeTf = isTimeframeSupportedOnMarket(c.tf, nextMarket) ? c.tf : '1m';
        return {
          ...c,
          symbol: mapped.symbol,
          pair: mapped.pair,
          marketType: nextMarket,
          seriesType: 'kline',
          contractType: 'PERPETUAL',
          tf: safeTf,
          offset: 0,
        };
      })
    );
    setDataRevision((r) => r + 1);

    const labelMap: Record<FeedMode, string> = {
      'binance-spot': 'Binance Spot (Archive + REST + WS)',
      'binance-usdm': 'Binance USDⓈ-M Futures (Archive + REST + WS)',
      'binance-coinm': 'Binance COIN-M Futures (Archive + REST + WS)',
      synthetic: 'Synthetic Research Demo (Explicit Non-Live Simulation)',
      disconnected: 'Disconnected',
    };
    showToast(`Switched feed to ${labelMap[nextMode]}`);
  };

  const buildCurrentSnapshot = (name: string) => ({
    name,
    layout,
    focusedIdx: safeFocusedIdx,
    feedMode,
    charts,
    sync,
    display: { showDrawings, showVP, showSessions },
    dock: {
      rightCollapsed,
      bottomCollapsed,
      rightTab,
      bottomTab,
      rightWidth,
      bottomHeight,
    },
  });

  const handleLoadWorkspace = (ws: SavedWorkspace | WorkspaceRecord) => {
    setSharedCrosshair(null);
    if ('charts' in ws && Array.isArray(ws.charts) && ws.charts.length > 0) {
      if (ws.feedMode !== feedMode) {
        if (ws.feedMode === 'disconnected' || ws.feedMode === 'synthetic') {
          adapter.stopAllStreams();
        }
        adapter.mode = ws.feedMode;
        setFeedMode(ws.feedMode);
      }
      setCharts(ws.charts.map(deserializeChartConfig));
      setLayout(ws.layout);
      setFocusedIdx(Math.min(ws.focusedIdx || 0, Math.max(0, ws.layout - 1)));
      setSync({ ...ws.sync });
      setShowDrawings(ws.display.showDrawings);
      setShowVP(ws.display.showVP);
      setShowSessions(ws.display.showSessions);
      setRightCollapsed(ws.dock.rightCollapsed);
      setBottomCollapsed(ws.dock.bottomCollapsed);
      setRightTab(ws.dock.rightTab);
      setBottomTab(ws.dock.bottomTab);
      setRightWidth(ws.dock.rightWidth);
      setBottomHeight(ws.dock.bottomHeight);
      setActiveWorkspaceId(ws.id);
      persistWorkspaceStore(savedWorkspaces, ws.id);
      showToast(`Loaded "${ws.name}"`);
      return;
    }

    const mkt = feedModeToMarketType(feedMode);
    setCharts(
      ws.syms.map((s) =>
        makeChart(s, settings.general.defaultTimeframe, {
          marketType: mkt,
          pair: s.replace(/_PERP$|_\d+$/, ''),
        })
      )
    );
    setLayout(ws.layout);
    setFocusedIdx(0);
    if (ws.id) {
      setActiveWorkspaceId(ws.id);
      persistWorkspaceStore(savedWorkspaces, ws.id);
    }
    showToast(`Loaded "${ws.name}"`);
  };

  const handleSaveWorkspace = () => {
    const activeExisting = savedWorkspaces.find((w) => w.id === activeWorkspaceId);
    if (activeExisting) {
      const updated = updateWorkspaceRecord(activeExisting, buildCurrentSnapshot(activeExisting.name));
      const next = savedWorkspaces.map((w) => (w.id === updated.id ? updated : w));
      setSavedWorkspaces(next);
      persistWorkspaceStore(next, updated.id);
      showToast(`Updated "${updated.name}"`);
      return;
    }
    const name = `Workspace (${layout}× ${activeChart.symbol})`;
    const ws = createWorkspaceRecord(buildCurrentSnapshot(name));
    const next = [ws, ...savedWorkspaces];
    setSavedWorkspaces(next);
    setActiveWorkspaceId(ws.id);
    persistWorkspaceStore(next, ws.id);
    showToast(`Saved "${name}"`);
  };

  const didMountAutoPersistRef = useRef(false);
  const latestWorkspaceMetaRef = useRef({
    savedWorkspaces,
    activeWorkspaceId,
    activeSymbol: activeChart.symbol,
    persistWorkspaceStore,
  });
  latestWorkspaceMetaRef.current = {
    savedWorkspaces,
    activeWorkspaceId,
    activeSymbol: activeChart.symbol,
    persistWorkspaceStore,
  };

  type WorkspaceSnapshotBase = Omit<ReturnType<typeof buildCurrentSnapshot>, 'name'>;

  const latestSnapshotBaseRef = useRef<WorkspaceSnapshotBase>({
    layout,
    focusedIdx: safeFocusedIdx,
    feedMode,
    charts,
    sync,
    display: { showDrawings, showVP, showSessions },
    dock: {
      rightCollapsed,
      bottomCollapsed,
      rightTab,
      bottomTab,
      rightWidth,
      bottomHeight,
    },
  });

  const commitWorkspaceSnapshot = useCallback((snapshotBase: WorkspaceSnapshotBase) => {
    const {
      savedWorkspaces: wsList,
      activeWorkspaceId: activeId,
      activeSymbol,
      persistWorkspaceStore: persistFn,
    } = latestWorkspaceMetaRef.current;
    const activeExisting = wsList.find((w) => w.id === activeId) || wsList[0] || null;
    if (!activeExisting) {
      const name = `Workspace (${snapshotBase.layout}× ${activeSymbol})`;
      const ws = createWorkspaceRecord({ ...snapshotBase, name });
      const next = [ws];
      setSavedWorkspaces(next);
      setActiveWorkspaceId(ws.id);
      persistFn(next, ws.id);
      return;
    }
    const updated = updateWorkspaceRecord(activeExisting, {
      ...snapshotBase,
      name: activeExisting.name,
    });
    const next = wsList.map((w) => (w.id === updated.id ? updated : w));
    setSavedWorkspaces(next);
    if (activeId !== updated.id) {
      setActiveWorkspaceId(updated.id);
    }
    persistFn(next, updated.id);
  }, []);

  useEffect(() => {
    const snapshotBase: WorkspaceSnapshotBase = {
      layout,
      focusedIdx: safeFocusedIdx,
      feedMode,
      charts,
      sync,
      display: { showDrawings, showVP, showSessions },
      dock: {
        rightCollapsed,
        bottomCollapsed,
        rightTab,
        bottomTab,
        rightWidth,
        bottomHeight,
      },
    };
    latestSnapshotBaseRef.current = snapshotBase;
    if (!didMountAutoPersistRef.current) {
      didMountAutoPersistRef.current = true;
      return;
    }
    const timer = window.setTimeout(() => {
      commitWorkspaceSnapshot(snapshotBase);
    }, 16);
    return () => window.clearTimeout(timer);
  }, [
    charts,
    layout,
    safeFocusedIdx,
    feedMode,
    sync,
    showDrawings,
    showVP,
    showSessions,
    rightCollapsed,
    bottomCollapsed,
    rightTab,
    bottomTab,
    rightWidth,
    bottomHeight,
    commitWorkspaceSnapshot,
  ]);

  useEffect(() => {
    const flush = () => {
      commitWorkspaceSnapshot(latestSnapshotBaseRef.current);
    };
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', flush);
    };
  }, [commitWorkspaceSnapshot]);

  const handleSaveAsWorkspace = (name: string) => {
    const ws = createWorkspaceRecord(buildCurrentSnapshot(name));
    const next = [ws, ...savedWorkspaces];
    setSavedWorkspaces(next);
    setActiveWorkspaceId(ws.id);
    persistWorkspaceStore(next, ws.id);
    showToast(`Saved workspace "${ws.name}"`);
  };

  const handleCreateBlankWorkspace = (name: string) => {
    const mkt = providerIdToMarketType(settings.general.defaultProviderId);
    const sym = settings.general.defaultSymbol || defaultSymbolForMarket(mkt).symbol;
    const blankChart = makeChart(sym, settings.general.defaultTimeframe, {
      providerId: settings.general.defaultProviderId,
      marketType: mkt,
      pair: sym,
      type: settings.general.defaultChartType,
      autoScale: settings.behaviour.defaultAutoScale,
      logScale: settings.behaviour.defaultLogScale,
      viewCount: settings.behaviour.defaultViewCount,
      showStructure: settings.behaviour.defaultShowStructure,
    });
    const ws = createWorkspaceRecord({
      name,
      layout: settings.interface.preferredStartupLayout,
      focusedIdx: 0,
      feedMode: mkt === 'usdm' ? 'binance-usdm' : mkt === 'coinm' ? 'binance-coinm' : mkt === 'synthetic' ? 'synthetic' : 'binance-spot',
      charts: [blankChart],
      sync: { ...settings.behaviour.defaultSync },
      display: {
        showDrawings: settings.behaviour.defaultShowDrawings,
        showVP: settings.behaviour.defaultShowVP,
        showSessions: settings.behaviour.defaultShowSessions,
      },
      dock: {
        rightCollapsed: settings.interface.defaultRightCollapsed,
        bottomCollapsed: settings.interface.defaultBottomCollapsed,
        rightTab: settings.interface.defaultRightTab,
        bottomTab: settings.interface.defaultBottomTab,
        rightWidth: settings.interface.defaultRightWidth,
        bottomHeight: settings.interface.defaultBottomHeight,
      },
    });
    const next = [ws, ...savedWorkspaces];
    setSavedWorkspaces(next);
    handleLoadWorkspace(ws);
    persistWorkspaceStore(next, ws.id);
  };

  const handleRenameWorkspace = (id: string, name: string) => {
    const next = savedWorkspaces.map((w) => (w.id === id ? renameWorkspaceRecord(w, name) : w));
    setSavedWorkspaces(next);
    persistWorkspaceStore(next, activeWorkspaceId);
    showToast(`Renamed workspace to "${name}"`);
  };

  const handleDuplicateWorkspace = (id: string) => {
    const src = savedWorkspaces.find((w) => w.id === id);
    if (!src) return;
    const dup = duplicateWorkspaceRecord(src);
    const next = [dup, ...savedWorkspaces];
    setSavedWorkspaces(next);
    persistWorkspaceStore(next, activeWorkspaceId);
    showToast(`Duplicated "${src.name}"`);
  };

  const handleDeleteWorkspace = (id: string) => {
    if (savedWorkspaces.length <= 1) return;
    const next = savedWorkspaces.filter((w) => w.id !== id);
    const nextActive = activeWorkspaceId === id ? next[0]?.id ?? null : activeWorkspaceId;
    setSavedWorkspaces(next);
    setActiveWorkspaceId(nextActive);
    persistWorkspaceStore(next, nextActive);
    showToast('Workspace deleted');
  };

  const handleSnapshot = () => {
    const entry = canvasRegistryRef.current.get(activeChart.id) ?? null;
    const canvas = compositeChartLayers(entry);
    if (!canvas) return;
    const link = document.createElement('a');
    link.download = `MEVO_${activeChart.symbol}_${activeChart.tf}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
    showToast('Snapshot exported as PNG');
  };

  const activeMeta = adapter.getMeta(
    activeChart.symbol,
    activeChart.tf,
    activeChart.marketType,
    activeChart.seriesType,
    activeChart.contractType,
    activeChart.pair
  );
  const catalogSymbols = adapter.getSymbolCatalog(activeMarket).map((s) => s.symbol);
  const availableWatchlists = useMemo(() => {
    void alertOpen;
    void scannerOpen;
    return loadWatchlists();
  }, [alertOpen, scannerOpen]);

  const hasOverlayModuleOpen =
    indOpen ||
    scriptStudioOpen ||
    quantLabOpen ||
    scannerOpen ||
    isFundamentalModalOpen ||
    journalOpen ||
    intelligenceOpen ||
    knowledgeOpen ||
    chartConfigOpen ||
    alertOpen ||
    notifCentreOpen ||
    wsManagerOpen ||
    settingsOpen ||
    replaySessionsOpen ||
    symbolModalOpen ||
    compareOpen ||
    shortcutsOpen ||
    driveExportOpen ||
    Boolean(selectedCalendarEvent) ||
    aiOpen ||
    (isMobileViewport && (!rightCollapsed || !bottomCollapsed));

  const mobileModules: MobileModuleItem[] = [
    {
      id: 'indicators',
      label: 'Indicators',
      shortDesc: `${activeChart.indicators.length} active`,
      category: 'analysis',
      icon: <Activity size={15} />,
      isOpen: indOpen,
      accent: '#818CF8',
      onLaunch: () => setIndOpen(true),
      onExit: () => setIndOpen(false),
    },
    {
      id: 'script-studio',
      label: 'Script Studio',
      shortDesc: 'Custom scripts',
      category: 'analysis',
      icon: <Code2 size={15} />,
      isOpen: scriptStudioOpen,
      accent: '#2EC4B6',
      onLaunch: () => handleOpenScriptStudio(undefined),
      onExit: () => setScriptStudioOpen(false),
    },
    {
      id: 'quant-lab',
      label: 'Quant Lab',
      shortDesc: 'Backtest & MC',
      category: 'analysis',
      icon: <Sigma size={15} />,
      isOpen: quantLabOpen,
      accent: '#60A5FA',
      onLaunch: () => setQuantLabOpen(true),
      onExit: () => setQuantLabOpen(false),
    },
    {
      id: 'scanner',
      label: 'Scanner',
      shortDesc: 'Multi-market',
      category: 'analysis',
      icon: <Crosshair size={15} />,
      isOpen: scannerOpen,
      accent: '#F59E0B',
      onLaunch: () => setScannerOpen(true),
      onExit: () => setScannerOpen(false),
    },
    {
      id: 'fundamentals',
      label: 'Fundamentals',
      shortDesc: 'Valuation',
      category: 'analysis',
      icon: <BarChart3 size={15} />,
      isOpen: isFundamentalModalOpen,
      accent: '#A78BFA',
      onLaunch: () => setIsFundamentalModalOpen(true),
      onExit: () => setIsFundamentalModalOpen(false),
    },
    {
      id: 'journal',
      label: 'Journal',
      shortDesc: 'Trades & notes',
      category: 'analysis',
      icon: <BookOpen size={15} />,
      isOpen: journalOpen,
      accent: '#FBBF24',
      onLaunch: () => setJournalOpen(true),
      onExit: () => setJournalOpen(false),
    },
    {
      id: 'replay',
      label: 'Market Replay',
      shortDesc: replay.active ? 'Running' : 'Historical',
      category: 'analysis',
      icon: <History size={15} />,
      isOpen: replay.active,
      accent: '#34D399',
      onLaunch: () => {
        if (!replay.active) {
          const pos = computeReplayStartPosition(activeFullBars);
          if (!pos) {
            showToast('No historical bars loaded for Market Replay');
            return;
          }
          setReplay((prev) => ({
            ...prev,
            active: true,
            playing: false,
            currentTimestampMs: pos.timestampMs,
            startTimestampMs: pos.startTimestampMs,
            timezone: activeChart.timeAxisConfig?.timezone || 'UTC',
          }));
          showToast('Historical Replay active');
        }
      },
      onExit: () => {
        setReplay((prev) => ({ ...prev, active: false, playing: false }));
        showToast('Exited Historical Replay');
      },
    },
    {
      id: 'replay-sessions',
      label: 'Replay Sessions',
      shortDesc: `${replaySessions.length} saved`,
      category: 'analysis',
      icon: <FolderKanban size={15} />,
      isOpen: replaySessionsOpen,
      onLaunch: () => setReplaySessionsOpen(true),
      onExit: () => setReplaySessionsOpen(false),
    },
    {
      id: 'mevo-ai',
      label: 'MEVO AI Chat',
      shortDesc: 'Copilot drawer',
      category: 'ai',
      icon: <Sparkles size={15} />,
      isOpen: aiOpen,
      accent: '#A78BFA',
      onLaunch: () => {
        setAiOpen(true);
        setAiMinimized(false);
      },
      onExit: () => {
        setAiOpen(false);
        setAiMinimized(false);
      },
    },
    {
      id: 'intelligence',
      label: 'Intelligence Hub',
      shortDesc: 'AI agents',
      category: 'ai',
      icon: <Layers size={15} />,
      isOpen: intelligenceOpen,
      accent: '#8B5CF6',
      onLaunch: () => setIntelligenceOpen(true),
      onExit: () => setIntelligenceOpen(false),
    },
    {
      id: 'knowledge-centre',
      label: 'Knowledge Centre',
      shortDesc: 'TA, Quant & RAG',
      category: 'ai',
      icon: <GraduationCap size={15} />,
      isOpen: knowledgeOpen,
      accent: '#3B82F6',
      onLaunch: () => {
        setKnowledgeFocusEntryId(null);
        setKnowledgeOpen(true);
      },
      onExit: () => setKnowledgeOpen(false),
    },
    {
      id: 'notifications',
      label: 'Notifications',
      shortDesc: 'Alert inbox',
      category: 'ai',
      icon: <Bell size={15} />,
      isOpen: notifCentreOpen,
      badge: alertSnap.unreadCount,
      onLaunch: () => setNotifCentreOpen(true),
      onExit: () => setNotifCentreOpen(false),
    },
    {
      id: 'alert-builder',
      label: 'Alert Builder',
      shortDesc: 'Create alert',
      category: 'ai',
      icon: <Bell size={15} />,
      isOpen: alertOpen,
      accent: '#2EC4B6',
      onLaunch: () => {
        setEditingAlert(null);
        setBuilderPresetPrice(activeBars[activeBars.length - 1]?.c ?? null);
        setAlertOpen(true);
      },
      onExit: () => {
        setAlertOpen(false);
        setEditingAlert(null);
        setBuilderPresetPrice(null);
      },
    },
    {
      id: 'bottom-dock',
      label: 'Bottom Dock',
      shortDesc: 'Book / Alerts / Quant',
      category: 'panels',
      icon: <PanelBottom size={15} />,
      isOpen: !bottomCollapsed,
      onLaunch: () => setBottomCollapsed(false),
      onExit: () => setBottomCollapsed(true),
    },
    {
      id: 'calendar',
      label: 'Macro Calendar',
      shortDesc: 'Events dock',
      category: 'panels',
      icon: <CalendarDays size={15} />,
      isOpen: (!bottomCollapsed && bottomTab === 'calendar') || Boolean(selectedCalendarEvent),
      accent: '#34D399',
      onLaunch: () => {
        setBottomTab('calendar');
        setBottomCollapsed(false);
      },
      onExit: () => {
        setSelectedCalendarEvent(null);
        if (bottomTab === 'calendar') setBottomCollapsed(true);
      },
    },
    {
      id: 'right-dock',
      label: 'Right Sidebar',
      shortDesc: 'Watchlist / Flow / DOM',
      category: 'panels',
      icon: <PanelRight size={15} />,
      isOpen: !rightCollapsed && !aiOpen,
      onLaunch: () => {
        if (aiOpen) {
          setAiOpen(false);
          setAiMinimized(true);
        }
        setRightCollapsed(false);
      },
      onExit: () => setRightCollapsed(true),
    },
    {
      id: 'chart-settings',
      label: 'Chart Settings',
      shortDesc: 'Scales & canvas',
      category: 'panels',
      icon: <SlidersHorizontal size={15} />,
      isOpen: chartConfigOpen,
      onLaunch: () => {
        setChartConfigTab(null);
        setChartConfigIndicatorUid(null);
        setChartConfigSettingId(null);
        setChartConfigOpen(true);
      },
      onExit: () => setChartConfigOpen(false),
    },
    {
      id: 'symbol-search',
      label: 'Symbol Search',
      shortDesc: activeChart.symbol,
      category: 'workspace',
      icon: <Search size={15} />,
      isOpen: symbolModalOpen,
      onLaunch: () => setSymbolModalOpen(true),
      onExit: () => setSymbolModalOpen(false),
    },
    {
      id: 'insert-layout',
      label: 'Insert / Layout',
      shortDesc: `${layout} chart${layout === 1 ? '' : 's'}`,
      category: 'workspace',
      icon: <LayoutGrid size={15} />,
      isOpen: insertOpen,
      onLaunch: () => setInsertOpen(true),
      onExit: () => setInsertOpen(false),
    },
    {
      id: 'compare',
      label: 'Compare Symbol',
      shortDesc: activeChart.compareSym || 'Overlay',
      category: 'workspace',
      icon: <GitCompare size={15} />,
      isOpen: compareOpen,
      onLaunch: () => setCompareOpen(true),
      onExit: () => setCompareOpen(false),
    },
    {
      id: 'workspaces',
      label: 'Workspaces',
      shortDesc: `${savedWorkspaces.length} saved`,
      category: 'workspace',
      icon: <FolderKanban size={15} />,
      isOpen: wsManagerOpen,
      onLaunch: () => setWsManagerOpen(true),
      onExit: () => setWsManagerOpen(false),
    },
    {
      id: 'save-ws',
      label: 'Save Workspace',
      shortDesc: 'Persist state',
      category: 'workspace',
      icon: <Save size={15} />,
      isOpen: false,
      onLaunch: handleSaveWorkspace,
    },
    {
      id: 'theme',
      label: uiTheme === 'legacy' ? 'Switch to Modern' : 'Switch to Legacy',
      shortDesc: `Current: ${uiTheme}`,
      category: 'workspace',
      icon: <Palette size={15} />,
      isOpen: false,
      onLaunch: handleToggleTheme,
    },
    {
      id: 'settings',
      label: 'Global Settings',
      shortDesc: 'App preferences',
      category: 'workspace',
      icon: <Settings size={15} />,
      isOpen: settingsOpen,
      onLaunch: () => {
        setSettingsInitialTab('general');
        setSettingsOpen(true);
      },
      onExit: () => setSettingsOpen(false),
    },
    {
      id: 'shortcuts',
      label: 'Shortcuts',
      shortDesc: 'Hotkeys',
      category: 'workspace',
      icon: <HelpCircle size={15} />,
      isOpen: shortcutsOpen,
      onLaunch: () => setShortcutsOpen(true),
      onExit: () => setShortcutsOpen(false),
    },
  ];

  const activeMobileModuleCount = mobileModules.filter((m) => m.isOpen && m.id !== 'calendar').length;

  const exitAllModules = () => {
    setIndOpen(false);
    setScriptStudioOpen(false);
    setQuantLabOpen(false);
    setScannerOpen(false);
    setIsFundamentalModalOpen(false);
    setJournalOpen(false);
    setIntelligenceOpen(false);
    setChartConfigOpen(false);
    setAlertOpen(false);
    setEditingAlert(null);
    setBuilderPresetPrice(null);
    setNotifCentreOpen(false);
    setWsManagerOpen(false);
    setSettingsOpen(false);
    setReplaySessionsOpen(false);
    setSymbolModalOpen(false);
    setCompareOpen(false);
    setShortcutsOpen(false);
    setInsertOpen(false);
    setSelectedCalendarEvent(null);
    setAiOpen(false);
    setAiMinimized(false);
    setRightCollapsed(true);
    setBottomCollapsed(true);
    setReplay((prev) => ({ ...prev, active: false, playing: false }));
    showToast('Exited all open modules');
  };

  const exitTopActiveModule = () => {
    if (driveExportOpen) return setDriveExportOpen(false);
    if (shortcutsOpen) return setShortcutsOpen(false);
    if (settingsOpen) return setSettingsOpen(false);
    if (wsManagerOpen) return setWsManagerOpen(false);
    if (selectedCalendarEvent) return setSelectedCalendarEvent(null);
    if (notifCentreOpen) return setNotifCentreOpen(false);
    if (alertOpen) {
      setAlertOpen(false);
      setEditingAlert(null);
      setBuilderPresetPrice(null);
      return;
    }
    if (symbolModalOpen) return setSymbolModalOpen(false);
    if (compareOpen) return setCompareOpen(false);
    if (replaySessionsOpen) return setReplaySessionsOpen(false);
    if (knowledgeOpen) return setKnowledgeOpen(false);
    if (intelligenceOpen) return setIntelligenceOpen(false);
    if (journalOpen) return setJournalOpen(false);
    if (isFundamentalModalOpen) return setIsFundamentalModalOpen(false);
    if (scannerOpen) return setScannerOpen(false);
    if (quantLabOpen) return setQuantLabOpen(false);
    if (scriptStudioOpen) return setScriptStudioOpen(false);
    if (indOpen) return setIndOpen(false);
    if (chartConfigOpen) return setChartConfigOpen(false);
    if (aiOpen) {
      setAiOpen(false);
      setAiMinimized(false);
      return;
    }
    if (!rightCollapsed) return setRightCollapsed(true);
    if (!bottomCollapsed) return setBottomCollapsed(true);
    if (insertOpen) return setInsertOpen(false);
    if (replay.active) return setReplay((prev) => ({ ...prev, active: false, playing: false }));
  };

  const toggleMobileChartOnTop = () => {
    setMobileChartOnTop((prev) => {
      const next = !prev;
      showToast(next ? 'Chart on top enabled on mobile' : 'Chart on top disabled on mobile');
      return next;
    });
  };

  return (
    <div
      className={`mevo-app ${indOpen && aiOpen ? 'ind-with-ai' : ''} ${
        mobileChartOnTop ? 'mobile-chart-on-top' : ''
      } ${hasOverlayModuleOpen ? 'has-active-module' : ''} chart-h-${mobileChartHeightPct}`}
    >
      <ChartTabBar
        charts={charts}
        focusedIdx={safeFocusedIdx}
        adapter={adapter}
        closedTabsCount={closedTabs.length}
        widgetPrefs={headerWidgetPrefs}
        getTabThumbnail={(chartId) => tabThumbnailsRef.current[chartId] || null}
        getTabBars={getDisplayBars}
        onSelectTab={handleSelectChartTab}
        onCloseTab={handleCloseChart}
        onNewChart={() => {
          setSymbolModalNewTabMode(true);
          setSymbolModalOpen(true);
        }}
        onDuplicateChart={() => handleDuplicateChart(safeFocusedIdx, true)}
        onReopenClosedTab={handleReopenClosedTab}
        onSelectView={handleSelectTabMenuView}
        onToggleWidgetPref={handleToggleHeaderWidget}
      />

      <TopBar
        activeSymbol={activeChart.symbol}
        activeMarket={activeMarket}
        activeTf={activeChart.tf}
        chartType={activeChart.type}
        feedMode={feedMode}
        wsConnected={Boolean(activeMeta.wsConnected)}
        replayActive={replay.active}
        aiOpen={aiOpen}
        insertOpen={insertOpen}
        insertBtnRef={insertBtnRef}
        canUndo={canUndoDraw}
        canRedo={canRedoDraw}
        showFeedWidget={headerWidgetPrefs.feedStatus}
        onOpenSymbolSearch={() => {
          setSymbolModalNewTabMode(false);
          setSymbolModalOpen(true);
        }}
        onOpenCompare={() => setCompareOpen(true)}
        onTfChange={handleTfChange}
        onTypeChange={handleTypeChange}
        onFeedModeChange={handleFeedModeChange}
        onToggleInsert={() => setInsertOpen((v) => !v)}
        onOpenIndicators={() => setIndOpen(true)}
        onUndoDraw={handleUndoDraw}
        onRedoDraw={handleRedoDraw}
        uiTheme={uiTheme}
        onToggleTheme={handleToggleTheme}
        onOpenNotificationCentre={() => setNotifCentreOpen((v) => !v)}
        unreadNotificationsCount={alertSnap.unreadCount}
        notificationCentreOpen={notifCentreOpen}
        onToggleReplay={() => {
          setReplay((prev) => {
            const nextActive = !prev.active;
            if (nextActive) {
              const initIdx = Math.max(0, Math.min(activeFullBars.length - 1, Math.floor(activeFullBars.length * 0.7)));
              const initTs = activeFullBars.length ? activeFullBars[initIdx].t : Date.now();
              const startTs = activeFullBars.length ? activeFullBars[0].t : initTs;
              showToast('Historical Replay active — timestamp-synced, zero look-ahead');
              return {
                ...prev,
                active: true,
                playing: false,
                currentTimestampMs: initTs,
                startTimestampMs: startTs,
                timezone: activeChart.timeAxisConfig?.timezone || 'UTC',
              };
            }
            showToast('Exited Historical Replay');
            return { ...prev, active: false, playing: false };
          });
        }}
        onSaveWorkspace={handleSaveWorkspace}
        onOpenWorkspaces={() => setWsManagerOpen(true)}
        onOpenSettings={() => {
          setSettingsInitialTab('general');
          setSettingsOpen(true);
        }}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onOpenDriveExport={() => setDriveExportOpen(true)}
        onToggleAi={() => {
          setMobileModulesOpen(false);
          setAiOpen((v) => !v);
          setAiMinimized(false);
        }}
        mobileModulesOpen={mobileModulesOpen}
        activeModuleCount={activeMobileModuleCount}
        mobileChartOnTop={mobileChartOnTop}
        onToggleMobileModules={() => setMobileModulesOpen((v) => !v)}
        onToggleMobileChartOnTop={toggleMobileChartOnTop}
        onExitActiveModule={exitTopActiveModule}
        logScale={activeChart.logScale}
        scaleMode={activeChart.scaleConfig?.mode || (activeChart.logScale ? 'log' : 'normal')}
        autoScale={activeChart.autoScale}
        showVP={showVP}
        showSessions={showSessions}
        showFootprint={Boolean(activeChart.showFootprint)}
        magnetMode={magnetMode}
        isMaximized={maximizedChartId === activeChart.id}
        chartConfigOpen={chartConfigOpen}
        showUtcClock={headerWidgetPrefs.utcClock}
        onToggleLog={() =>
          handlePatchScale({
            mode: (activeChart.scaleConfig?.mode || (activeChart.logScale ? 'log' : 'normal')) === 'log' ? 'normal' : 'log',
          })
        }
        onScaleModeChange={(mode: PriceScaleMode) => handlePatchScale({ mode })}
        onResetAutoScale={handleResetScale}
        onToggleVP={() => setShowVP((v) => !v)}
        onToggleSessions={() => setShowSessions((v) => !v)}
        onToggleFootprint={() => {
          const nextOn = !activeChart.showFootprint;
          setCharts((prev) =>
            prev.map((c, i) => (i === safeFocusedIdx ? { ...c, showFootprint: nextOn } : c))
          );
          showToast(
            nextOn
              ? 'Footprint overlay enabled (streaming normalized aggTrades)'
              : 'Footprint overlay hidden'
          );
        }}
        onOpenChartConfig={() => {
          setChartConfigTab(null);
          setChartConfigIndicatorUid(null);
          setChartConfigSettingId(null);
          setChartConfigOpen((v) => !v);
        }}
        onToggleMaximize={() =>
          setMaximizedChartId((cur) => (cur === activeChart.id ? null : activeChart.id))
        }
      />

      <div className="mevo-workspace">
        <LeftRail
          tool={tool}
          showDrawings={showDrawings}
          allLocked={allDrawingsLocked}
          stayInDrawMode={stayInDrawMode}
          magnetMode={magnetMode}
          snapTargets={snapTargets}
          canUndo={canUndoDraw}
          canRedo={canRedoDraw}
          onSelectTool={setTool}
          onToggleDrawVis={() => {
            setShowDrawings((v) => {
              showToast(`Drawings ${!v ? 'shown' : 'hidden'}`);
              return !v;
            });
          }}
          onToggleLockAll={handleToggleLockAll}
          onToggleStayInDraw={() => setStayInDrawMode((v) => !v)}
          onChangeMagnetMode={(m) => {
            setMagnetMode(m);
            showToast(`Magnet mode: ${m.toUpperCase()}`);
          }}
          onToggleSnapTarget={(t) =>
            setSnapTargets((prev) =>
              prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]
            )
          }
          onUndoDraw={handleUndoDraw}
          onRedoDraw={handleRedoDraw}
          drawingCount={activeChart.drawings.length}
          onClearDraw={() => {
            if (activeChart.drawings.length === 0) {
              showToast('No drawings on active chart');
              return;
            }
            setClearDrawingsConfirmOpen(true);
          }}
          onClearDrawDirect={() => {
            const target = charts[safeFocusedIdx];
            if (!target || target.drawings.length === 0) {
              showToast('No drawings on active chart');
              return;
            }
            historyRef.current.pushBeforeChange(target.id, target.drawings, target.drawingGroups || [], 'Clear');
            bumpHistory();
            setCharts((prev) => {
              const targetSym = prev[safeFocusedIdx]?.symbol;
              return prev.map((c, i) =>
                sync.drawings ? (c.symbol === targetSym ? { ...c, drawings: [] } : c) : i === safeFocusedIdx ? { ...c, drawings: [] } : c
              );
            });
            setSelectedDrawingIdsByChart((prev) => ({ ...prev, [activeChart.id]: [] }));
            showToast(sync.drawings ? 'Cleared drawings on synced charts' : 'Cleared drawings on active chart');
          }}
          onOpenObjectTree={() => {
            setAiOpen(false);
            setRightCollapsed(false);
            setRightTab('data');
          }}
          onSnapshot={handleSnapshot}
          onOpenDrawingSettings={() => {
            setChartConfigTab('canvas');
            setChartConfigIndicatorUid(null);
            setChartConfigSettingId('canvas.drawings');
            setChartConfigOpen(true);
          }}
          onZoomIn={() =>
            setCharts((prev) =>
              prev.map((c, i) =>
                i === safeFocusedIdx ? { ...c, viewCount: Math.max(20, Math.round(c.viewCount * 0.85)) } : c
              )
            )
          }
          onZoomOut={() =>
            setCharts((prev) =>
              prev.map((c, i) =>
                i === safeFocusedIdx ? { ...c, viewCount: Math.min(450, Math.round(c.viewCount * 1.18)) } : c
              )
            )
          }
        />

        <div className="mevo-center-col">
          <div className="mevo-chart-stage">
            <ChartGrid
              layout={layout}
              charts={charts}
              focusedIdx={safeFocusedIdx}
              maximizedChartId={maximizedChartId}
            adapter={adapter}
            getDisplayBars={getDisplayBars}
            tool={tool}
            magnetMode={magnetMode}
            snapTargets={snapTargets}
            stayInDrawMode={stayInDrawMode}
            showDrawings={showDrawings}
            showVP={showVP}
            showSessions={showSessions}
            selectedDrawingIdsByChart={selectedDrawingIdsByChart}
            appearance={resolveChartPreferences(settings, { showDrawings, showVP, showSessions }).appearance}
            showDataFreshness={settings.data.showDataFreshness}
            showDataQualityFlags={settings.data.showDataQualityFlags}
            preferredResamplingLabel={settings.data.preferredResamplingLabel}
            sync={sync}
            sharedCrosshair={sharedCrosshair}
            renderNonce={dataRevision}
            registerCanvas={registerCanvas}
            onFocus={setFocusedIdx}
            onToggleMaximize={(chartId) =>
              setMaximizedChartId((cur) => (cur === chartId ? null : chartId))
            }
            onOpenIndicators={(idx) => {
              setFocusedIdx(idx);
              setIndOpen(true);
            }}
            onOpenSettings={(idx) => {
              setFocusedIdx(idx);
              setChartConfigTab(null);
              setChartConfigIndicatorUid(null);
              setChartConfigSettingId(null);
              setChartConfigOpen(true);
            }}
            onDuplicate={handleDuplicateChart}
            onClose={handleCloseChart}
            onHoverBarChange={handleHoverBarChange}
            onSharedCrosshair={setSharedCrosshair}
            onPanZoom={handlePanZoom}
            onSelectDrawings={handleSelectDrawings}
            onAddDrawing={handleAddDrawing}
            onDeleteDrawingById={(chartIdx, drawingId) => {
              const target = charts[chartIdx];
              if (!target) return;
              const existing = target.drawings.find((d) => d.id === drawingId);
              if (!existing || existing.locked || existing.visible === false) return;
              historyRef.current.pushBeforeChange(
                target.id,
                target.drawings,
                target.drawingGroups || [],
                'Erase'
              );
              bumpHistory();
              setCharts((prev) => {
                const srcSym = prev[chartIdx]?.symbol;
                return prev.map((c, i) => {
                  const shouldApply = sync.drawings && srcSym ? c.symbol === srcSym : i === chartIdx;
                  if (!shouldApply) return c;
                  return { ...c, drawings: c.drawings.filter((d) => d.id !== drawingId) };
                });
              });
              setSelectedDrawingIdsByChart((prev) => ({
                ...prev,
                [target.id]: (prev[target.id] || []).filter((x) => x !== drawingId),
              }));
              showToast('Erased drawing (Ctrl+Z to undo)');
            }}
            onBeginDrawingEdit={handleBeginDrawingEdit}
            onUpdateDrawingLive={handleUpdateDrawingLive}
            onUpdateDrawingsLive={handleUpdateDrawingsLive}
            onRequestMoreHistory={(idx) => {
              void handleRequestMoreHistory(idx);
            }}
            institutionalAlerts={alertSnap.alerts}
            alertHistory={alertSnap.history}
            onEditAlert={(alert) => {
              setEditingAlert(alert);
              setBuilderPresetPrice(null);
              setAlertOpen(true);
            }}
            onQuickCreateAlertAtPrice={(chartObj, price, mode) => {
              const effMkt = adapter.getEffectiveMarket(chartObj.marketType);
              if (mode === 'builder') {
                setEditingAlert(null);
                setBuilderPresetPrice(price);
                setAlertOpen(true);
                return;
              }
              const quick = createQuickPriceAlert({
                symbol: chartObj.symbol,
                marketType: effMkt,
                timeframe: chartObj.tf,
                price: Number(price.toFixed(6)),
                direction: mode,
                sourceOrigin: 'chart_price',
              });
              alertEngineRef.current?.upsertAlert(quick);
              setBottomTab('alerts');
              setBottomCollapsed(false);
              showToast(`Alert created: ${quick.name}`);
            }}
            economicEvents={calendarEventsList}
            showEconomicEvents={showEconomicEvents}
            onInspectEconomicEvent={(event) => setSelectedCalendarEvent(event)}
            isReplayActive={replay.active}
            getReplayMarkers={getReplayMarkersForChart}
            showOhlc={headerWidgetPrefs.ohlc}
            showSpread={headerWidgetPrefs.spread}
            onInspectReplayMarker={(marker) => {
              if (marker.kind === 'trade_entry_long' || marker.kind === 'trade_entry_short' || marker.kind === 'trade_exit') {
                setJournalOpen(true);
              } else {
                showToast(`${marker.title}: ${marker.detail}`);
              }
            }}
          />
            <div className="mobile-pinned-chart-bar">
              <span className="mpcb-left mono">
                <span className="mpcb-dot" />
                {activeChart.symbol} · {activeChart.tf}
              </span>
              <div className="mpcb-right">
                {([30, 38, 48] as const).map((pct) => (
                  <button
                    type="button"
                    key={pct}
                    className={`mpcb-btn mono ${mobileChartHeightPct === pct ? 'active' : ''}`}
                    onClick={() => setMobileChartHeightPct(pct)}
                  >
                    {pct}%
                  </button>
                ))}
                <button
                  type="button"
                  className="mpcb-btn mpcb-unpin"
                  onClick={toggleMobileChartOnTop}
                  title="Disable chart on top"
                  aria-label="Disable chart on top"
                >
                  <PinOff size={11} />
                  <span>Unpin</span>
                </button>
              </div>
            </div>
          </div>

          {replay.active && (
            <LazyModuleBoundary label="Replay Controls" fallbackMode="none">
              <ReplayControlBar
                replay={replay}
                activeChart={activeChart}
                slice={activeReplaySlice}
                warmupReport={activeWarmupReport}
                sessionName={activeReplaySession?.name || null}
                gapsCount={activeReplayGaps.length}
                lastClosePrice={activeBars[activeBars.length - 1]?.c ?? null}
                onPlayPause={() => setReplay((prev) => ({ ...prev, playing: !prev.playing }))}
                onStep={(delta) => {
                  const st = stepReplayTimestamp(activeFullBars, replay.currentTimestampMs, delta);
                  if (st) setReplay((prev) => ({ ...prev, playing: false, currentTimestampMs: st.timestampMs }));
                }}
                onJumpBoundary={(target) => {
                  if (!activeFullBars.length) return;
                  const ts = target === 'start' ? activeFullBars[0].t : activeFullBars[activeFullBars.length - 1].t;
                  setReplay((prev) => ({ ...prev, playing: false, currentTimestampMs: ts }));
                }}
                onJumpSession={(direction) => {
                  const jmp = findSessionJumpTimestamp(
                    activeFullBars,
                    replay.currentTimestampMs,
                    direction,
                    replay.timezone,
                    activeChart.marketType
                  );
                  if (jmp) {
                    setReplay((prev) => ({ ...prev, playing: false, currentTimestampMs: jmp.timestampMs }));
                    showToast(`Jumped to ${jmp.dateKey} session`);
                  } else {
                    showToast(
                      direction === 'prev'
                        ? 'No earlier session boundary in loaded history.'
                        : 'No later session boundary in loaded history.'
                    );
                  }
                }}
                onScrubToPercent={(pct) => {
                  if (!activeFullBars.length) return;
                  const idx = Math.max(0, Math.min(activeFullBars.length - 1, Math.round((pct / 100) * (activeFullBars.length - 1))));
                  setReplay((prev) => ({ ...prev, playing: false, currentTimestampMs: activeFullBars[idx].t }));
                }}
                onSpeedChange={(speedMs) => setReplay((prev) => ({ ...prev, speedMs }))}
                onToggleMultiSync={() =>
                  setReplay((prev) => {
                    const next = !prev.multiChartSync;
                    showToast(
                      next
                        ? 'Multi-chart replay timestamp sync enabled'
                        : 'Multi-chart replay sync disabled (secondary charts show latest data)'
                    );
                    return { ...prev, multiChartSync: next };
                  })
                }
                onToggleMarkers={() => setReplay((prev) => ({ ...prev, showMarkers: !prev.showMarkers }))}
                onAddAnnotation={(ann) => {
                  const fullAnn: ReplayAnnotation = {
                    ...ann,
                    id: generateReplayId('ann'),
                    createdAt: new Date().toISOString(),
                  };
                  const nextAnns = [fullAnn, ...sessionAnnotations];
                  setSessionAnnotations(nextAnns);
                  if (activeReplaySession) {
                    persistReplaySessions(
                      upsertReplaySession(replaySessions, { ...activeReplaySession, annotations: nextAnns }),
                      'Pinned annotation to replay session'
                    );
                  } else {
                    showToast('Pinned annotation (save replay session to persist)');
                  }
                }}
                onQuickLogTrade={(dir, note) => handleQuickLogReplayTrade(dir, note)}
                onOpenSessions={() => setReplaySessionsOpen(true)}
                onSaveSession={() => handleSaveReplaySession()}
                onExit={() => setReplay((prev) => ({ ...prev, active: false, playing: false }))}
              />
            </LazyModuleBoundary>
          )}

          {(() => {
            const bottomLoc = dockingStates.bottomDock || 'docked';
            const bottomDockNode = (
              <BottomDock
                collapsed={bottomCollapsed}
                height={bottomHeight}
                activeTab={bottomTab}
                chart={activeChart}
                bars={activeBars}
                adapter={adapter}
                alerts={[]}
                institutionalAlerts={alertSnap.alerts}
                alertHistory={alertSnap.history}
                alertStorageError={alertSnap.lastStorageError}
                onTabChange={setBottomTab}
                onCreateAlert={() => {
                  setEditingAlert(null);
                  setBuilderPresetPrice(activeBars[activeBars.length - 1]?.c ?? null);
                  setAlertOpen(true);
                }}
                onDeleteAlert={() => {}}
                onEditInstitutionalAlert={(alert) => {
                  setEditingAlert(alert);
                  setBuilderPresetPrice(null);
                  setAlertOpen(true);
                }}
                onDeleteInstitutionalAlerts={(ids) => {
                  alertEngineRef.current?.deleteAlerts(ids);
                  showToast(`Deleted ${ids.length} alert${ids.length === 1 ? '' : 's'}`);
                }}
                onBulkSetAlertStatus={(ids, status) => {
                  alertEngineRef.current?.bulkSetStatus(ids, status);
                  showToast(`Updated ${ids.length} alert${ids.length === 1 ? '' : 's'} → ${status.toUpperCase()}`);
                }}
                onImportAlerts={(incoming, mode) => {
                  alertEngineRef.current?.importAlerts(incoming, mode);
                }}
                onClearAlertHistory={() => {
                  alertEngineRef.current?.clearHistory();
                  showToast('Cleared alert trigger history');
                }}
                onJumpToAlertTarget={(sym, mkt, tf) => {
                  handleSymbolChange(sym, mkt);
                  if (tf && isTimeframeSupportedOnMarket(tf, mkt)) {
                    handleTfChange(tf);
                  }
                  showToast(`Focused ${sym} (${tf})`);
                }}
                onOpenNotificationPrefs={() => {
                  setSettingsInitialTab('notifications');
                  setSettingsOpen(true);
                }}
                onToast={showToast}
                onClose={() => setBottomCollapsed(true)}
                isUndocked={bottomLoc !== 'docked'}
                onToggleUndock={() =>
                  bottomLoc === 'docked'
                    ? handleUndockModule('bottomDock', 'floating')
                    : handleDockModule('bottomDock')
                }
                onPopoutToScreen={() => handleUndockModule('bottomDock', 'popout')}
                onOpenSettings={() => {
                  setSettingsInitialTab('interface');
                  setSettingsOpen(true);
                }}
              />
            );

            if (bottomLoc === 'docked') {
              if (bottomCollapsed) return null;
              return (
                <>
                  {/* biome-ignore lint/a11y/useSemanticElements: interactive drag-to-resize ARIA splitter cannot use static hr */}
                  <div
                    className="resizer-h"
                    role="separator"
                    aria-orientation="horizontal"
                    onMouseDown={() => (dragModeRef.current = 'bottom')}
                  />
                  {bottomDockNode}
                </>
              );
            }

            if (bottomCollapsed) return null;

            return (
              <UndockedContainer
                id="bottomDock"
                title="Bottom Dock"
                location={bottomLoc}
                defaultWidth={DOCKABLE_MODULE_META.bottomDock.defaultWidth}
                defaultHeight={DOCKABLE_MODULE_META.bottomDock.defaultHeight}
                onLocationChange={(loc) => setModuleDockLocation('bottomDock', loc)}
                onDockBack={() => handleDockModule('bottomDock')}
                onClose={() => setBottomCollapsed(true)}
                onToast={showToast}
              >
                {bottomDockNode}
              </UndockedContainer>
            );
          })()}
        </div>

        {(dockingStates.rightDock || 'docked') === 'docked' && !rightCollapsed && !aiOpen && (
          /* biome-ignore lint/a11y/useSemanticElements: interactive drag-to-resize ARIA splitter cannot use static hr */
          <div
            className="resizer-v"
            role="separator"
            aria-orientation="vertical"
            onMouseDown={() => (dragModeRef.current = 'right')}
          />
        )}

        {(() => {
          const rightLoc = dockingStates.rightDock || 'docked';
          const rightDockNode = (
            <RightDock
              collapsed={rightLoc === 'docked' ? rightCollapsed || aiOpen : rightCollapsed}
              width={rightWidth}
              activeTab={rightTab}
              chart={activeChart}
              bars={activeBars}
              adapter={adapter}
              paperTrades={paperTrades}
              journalNotes={journalNotes}
              onTabChange={setRightTab}
              onSelectSymbol={(sym) => handleSymbolChange(sym)}
              onOpenFullScanner={() => setScannerOpen(true)}
              onToggleFootprint={() => {
                const nextOn = !activeChart.showFootprint;
                setCharts((prev) =>
                  prev.map((c, i) => (i === safeFocusedIdx ? { ...c, showFootprint: nextOn } : c))
                );
                showToast(nextOn ? 'Chart Footprint overlay enabled' : 'Chart Footprint overlay disabled');
              }}
              onUpdateFootprintSettings={(partial) =>
                setCharts((prev) =>
                  prev.map((c, i) =>
                    i === safeFocusedIdx
                      ? {
                          ...c,
                          footprintSettings: {
                            ...DEFAULT_FOOTPRINT_SETTINGS,
                            ...(c.footprintSettings || {}),
                            ...partial,
                          },
                        }
                      : c
                  )
                )
              }
              onDeleteDrawing={(drawIdx) =>
                setCharts((prev) => {
                  const target = prev[safeFocusedIdx];
                  const drawId = target?.drawings[drawIdx]?.id;
                  return prev.map((c, i) => {
                    if (sync.drawings && target && c.symbol === target.symbol && drawId != null) {
                      return { ...c, drawings: c.drawings.filter((d) => d.id !== drawId) };
                    }
                    return i === safeFocusedIdx
                      ? { ...c, drawings: c.drawings.filter((_, di) => di !== drawIdx) }
                      : c;
                  });
                })
              }
              onEditDrawingText={(drawIdx, newText) =>
                setCharts((prev) => {
                  const target = prev[safeFocusedIdx];
                  const drawId = target?.drawings[drawIdx]?.id;
                  return prev.map((c, i) => {
                    if (sync.drawings && target && c.symbol === target.symbol && drawId != null) {
                      return {
                        ...c,
                        drawings: c.drawings.map((d) => (d.id === drawId ? { ...d, text: newText } : d)),
                      };
                    }
                    return i === safeFocusedIdx
                      ? {
                          ...c,
                          drawings: c.drawings.map((d, di) =>
                            di === drawIdx ? { ...d, text: newText } : d
                          ),
                        }
                      : c;
                  });
                })
              }
              selectedDrawingIds={activeSelectedIds}
              onSelectDrawing={handleSelectDrawingSingle}
              onUpdateDrawingById={handleUpdateDrawingById}
              onDeleteDrawingById={handleDeleteDrawingById}
              onAddGroup={handleAddGroup}
              onUpdateGroup={handleUpdateGroup}
              onDeleteGroup={handleDeleteGroup}
              onToggleIndicator={handleToggleIndicator}
              onConfigureIndicator={(uid) => {
                setChartConfigTab('statusLine');
                setChartConfigIndicatorUid(uid);
                setChartConfigSettingId(null);
                setChartConfigOpen(true);
              }}
              onRemoveIndicator={handleRemoveIndicator}
              onAddPaperTrade={(side, qty, note) => {
                const curPx = activeBars[activeBars.length - 1]?.c;
                if (!curPx) {
                  showToast('Feed unavailable — cannot price simulation');
                  return;
                }
                setPaperTrades((prev) => [
                  {
                    id: Date.now(),
                    sym: activeChart.symbol,
                    side,
                    qty,
                    entry: curPx,
                    note,
                    ts: new Date().toISOString().slice(11, 16),
                  },
                  ...prev,
                ]);
                showToast(`Logged ${side} ${qty} ${activeChart.symbol} (Paper Sim)`);
              }}
              onClosePaperTrade={(idx) => setPaperTrades((prev) => prev.filter((_, i) => i !== idx))}
              onUpdateJournal={setJournalNotes}
              onOpenJournal={() => setJournalOpen(true)}
              onLogPaperTradeToJournal={(side, qty, note) =>
                handleQuickLogReplayTrade(side === 'SHORT' ? 'short' : 'long', note, qty)
              }
              onClose={() => setRightCollapsed(true)}
              isUndocked={rightLoc !== 'docked'}
              onToggleUndock={() =>
                rightLoc === 'docked'
                  ? handleUndockModule('rightDock', 'floating')
                  : handleDockModule('rightDock')
              }
              onPopoutToScreen={() => handleUndockModule('rightDock', 'popout')}
              onOpenSettings={() => {
                setSettingsInitialTab('interface');
                setSettingsOpen(true);
              }}
            />
          );

          if (rightLoc === 'docked') {
            return rightDockNode;
          }

          if (rightCollapsed) return null;

          return (
            <UndockedContainer
              id="rightDock"
              title="Right Sidebar"
              location={rightLoc}
              defaultWidth={DOCKABLE_MODULE_META.rightDock.defaultWidth}
              defaultHeight={DOCKABLE_MODULE_META.rightDock.defaultHeight}
              onLocationChange={(loc) => setModuleDockLocation('rightDock', loc)}
              onDockBack={() => handleDockModule('rightDock')}
              onClose={() => setRightCollapsed(true)}
              onToast={showToast}
            >
              {rightDockNode}
            </UndockedContainer>
          );
        })()}

        <OpenedOnceGate open={aiOpen || aiMinimized}>
          <LazyModuleBoundary
            label="MEVO AI"
            onDismiss={() => {
              setAiOpen(false);
              setAiMinimized(false);
            }}
          >
            <MevoAiDrawer
              open={aiOpen}
              minimized={aiMinimized}
              chart={activeChart}
              bars={activeBars}
              adapter={adapter}
              rightTab={rightTab}
              showVP={showVP}
              showSessions={showSessions}
              showDrawings={showDrawings}
              externalPrompt={externalAiPrompt}
              getReplaySnapshot={getReplaySnapshot}
              replayContextSummary={replayContextSummary}
              journalContextSummary={journalContextSummary}
              intelligenceContextSummary={intelligenceContextSummary}
              onOpenIntelligence={() => setIntelligenceOpen(true)}
              onConsumeExternalPrompt={() => setExternalAiPrompt(null)}
              onClose={() => {
                setAiOpen(false);
                setAiMinimized(false);
              }}
              onMinimize={() => {
                setAiOpen(false);
                setAiMinimized(true);
              }}
              onRestore={() => {
                setAiOpen(true);
                setAiMinimized(false);
              }}
              onJumpSymbol={(sym) => {
                handleSymbolChange(sym);
                showToast(`Focused ${sym}`);
              }}
              onApproveAlert={(sym, price) => {
                const quick = createQuickPriceAlert({
                  symbol: sym,
                  marketType: activeMarket,
                  timeframe: activeChart.tf,
                  price,
                  direction: 'above',
                  note: 'Approved via MEVO AI',
                  sourceOrigin: 'ai_draft',
                });
                alertEngineRef.current?.upsertAlert(quick);
                setBottomTab('alerts');
                setBottomCollapsed(false);
                showToast(`Activated alert "${quick.name}" (no live broker order)`);
              }}
              onApproveStructuredAlert={(draft) => {
                alertEngineRef.current?.upsertAlert({
                  ...draft,
                  status: 'active',
                  updatedAtMs: Date.now(),
                });
                setBottomTab('alerts');
                setBottomCollapsed(false);
                showToast(`Activated AI alert "${draft.name}" (no live broker order)`);
              }}
              onOpenAlertBuilderDraft={(draft) => {
                setEditingAlert(draft);
                setBuilderPresetPrice(null);
                setAlertOpen(true);
              }}
              onToast={showToast}
              onOpenScriptStudio={handleOpenScriptStudio}
              onApplyScriptToChart={(newInd) => {
                setCharts((prev) =>
                  prev.map((c, i) =>
                    i === safeFocusedIdx
                      ? { ...c, indicators: [...c.indicators, newInd] }
                      : c
                  )
                );
                showToast(`Attached "${newInd.scriptName || 'MEVO Script'}" to ${activeChart.symbol}`);
              }}
              onAddIndicator={(indId, opts) => {
                const m = IND_CATALOG.find((x) => x.id === indId);
                if (!m) return;
                const uid = opts?.uid || 'i_' + Date.now() + Math.random().toString(36).slice(2, 5);
                const baseInd = resolveNewIndicatorConfig(m, loadIndicatorDefaults(), uid);
                const newInd = {
                  ...baseInd,
                  ...(opts?.period !== undefined ? { period: opts.period } : {}),
                  ...(opts?.color ? { color: opts.color } : {}),
                  ...(opts?.width !== undefined ? { width: opts.width } : {}),
                };
                setCharts((prev) =>
                  prev.map((c, i) =>
                    i === safeFocusedIdx ? { ...c, indicators: [...c.indicators, newInd] } : c
                  )
                );
              }}
              onUpdateIndicator={handleUpdateIndicator}
              onToggleIndicator={(idOrUid, visible) => {
                setCharts((prev) =>
                  prev.map((c, i) => {
                    if (i !== safeFocusedIdx) return c;
                    return {
                      ...c,
                      indicators: c.indicators.map((ind) => {
                        if (ind.uid === idOrUid || ind.id === idOrUid) {
                          return { ...ind, visible: visible !== undefined ? visible : !ind.visible };
                        }
                        return ind;
                      }),
                    };
                  })
                );
              }}
              onRemoveIndicator={(idOrUid) => {
                setCharts((prev) =>
                  prev.map((c, i) => {
                    if (i !== safeFocusedIdx) return c;
                    if (idOrUid === 'all') return { ...c, indicators: [] };
                    return {
                      ...c,
                      indicators: c.indicators.filter((ind) => ind.uid !== idOrUid && ind.id !== idOrUid),
                    };
                  })
                );
              }}
              onSetOverlay={(overlay, enabled) => {
                if (overlay === 'vp') {
                  setShowVP((v) => (enabled !== undefined ? enabled : !v));
                } else if (overlay === 'sessions') {
                  setShowSessions((v) => (enabled !== undefined ? enabled : !v));
                } else if (overlay === 'drawings') {
                  setShowDrawings((v) => (enabled !== undefined ? enabled : !v));
                } else if (overlay === 'footprint') {
                  setCharts((prev) =>
                    prev.map((c, i) =>
                      i === safeFocusedIdx
                        ? { ...c, showFootprint: enabled !== undefined ? enabled : !c.showFootprint }
                        : c
                    )
                  );
                } else if (overlay === 'logScale') {
                  setCharts((prev) =>
                    prev.map((c, i) =>
                      i === safeFocusedIdx
                        ? { ...c, logScale: enabled !== undefined ? enabled : !c.logScale }
                        : c
                    )
                  );
                } else if (overlay === 'autoScale') {
                  setCharts((prev) =>
                    prev.map((c, i) =>
                      i === safeFocusedIdx
                        ? { ...c, autoScale: enabled !== undefined ? enabled : !c.autoScale }
                        : c
                    )
                  );
                } else if (overlay === 'events') {
                  setCalendarFloatOpen((v) => (enabled !== undefined ? enabled : !v));
                }
              }}
              onAddDrawing={(drawing) => {
                handleAddDrawing(safeFocusedIdx, drawing, false);
              }}
              onUpdateDrawingById={handleUpdateDrawingById}
              getAlertManager={() => alertEngineRef.current}
              getWatchlists={() => loadWatchlists()}
              getFavorites={() => loadFavorites()}
              onApplyTemplateById={(templateId) => {
                const tpl = templates.find((t) => t.id === templateId);
                if (!tpl) {
                  return { ok: false, message: `Chart template "${templateId}" was not found.` };
                }
                handleApplyTemplate(tpl);
                return {
                  ok: true,
                  message: `Applied chart template "${tpl.name}" (${tpl.id}) to ${activeChart.symbol}.`,
                  template: tpl,
                };
              }}
              onSwitchWorkspaceById={(workspaceId) => {
                const ws = savedWorkspaces.find((w) => w.id === workspaceId);
                if (!ws) {
                  return { ok: false, message: `Workspace "${workspaceId}" was not found.` };
                }
                handleLoadWorkspace(ws);
                return {
                  ok: true,
                  message: `Loaded workspace "${ws.name}" (${ws.id}).`,
                };
              }}
              onSetDockLocation={(moduleId, loc) => {
                if (!(moduleId in DOCKABLE_MODULE_META)) {
                  return { ok: false, message: `Unknown dockable module "${moduleId}".` };
                }
                if (loc === 'docked') {
                  handleDockModule(moduleId);
                } else {
                  handleUndockModule(moduleId, loc);
                }
                return {
                  ok: true,
                  message: `Set ${DOCKABLE_MODULE_META[moduleId].label} dock mode to "${loc}".`,
                };
              }}
              onRemoveDrawing={(target) => {
                const current = charts[safeFocusedIdx];
                if (!current || !current.drawings.length) return false;
                let match =
                  target.drawingId !== undefined
                    ? current.drawings.find((d) => d.id === target.drawingId)
                    : undefined;
                if (!match && target.name) {
                  const q = target.name.toLowerCase();
                  match = [...current.drawings]
                    .reverse()
                    .find((d) => (d.name || d.text || '').toLowerCase().includes(q));
                }
                if (!match && target.tool) {
                  match = [...current.drawings].reverse().find((d) => d.tool === target.tool);
                }
                if (!match && target.drawingId === undefined && !target.name && !target.tool) {
                  match = current.drawings[current.drawings.length - 1];
                }
                if (!match) return false;
                historyRef.current.pushBeforeChange(
                  current.id,
                  current.drawings,
                  current.drawingGroups || [],
                  'Remove Drawing'
                );
                bumpHistory();
                const removeId = match.id;
                setCharts((prev) =>
                  prev.map((c, i) =>
                    i === safeFocusedIdx
                      ? { ...c, drawings: c.drawings.filter((d) => d.id !== removeId) }
                      : c
                  )
                );
                return true;
              }}
              onDeleteLastDrawing={(toolFilter) => {
                const target = charts[safeFocusedIdx];
                if (!target || !target.drawings.length) return;
                const match = [...target.drawings]
                  .reverse()
                  .find((d) => (!toolFilter || d.tool === toolFilter));
                if (!match) return;
                historyRef.current.pushBeforeChange(
                  target.id,
                  target.drawings,
                  target.drawingGroups || [],
                  'Delete Last Drawing'
                );
                bumpHistory();
                setCharts((prev) =>
                  prev.map((c, i) =>
                    i === safeFocusedIdx
                      ? { ...c, drawings: c.drawings.filter((d) => d.id !== match.id) }
                      : c
                  )
                );
              }}
              onClearDrawings={(toolFilter) => {
                const target = charts[safeFocusedIdx];
                if (!target || !target.drawings.length) return;
                historyRef.current.pushBeforeChange(
                  target.id,
                  target.drawings,
                  target.drawingGroups || [],
                  'Clear Drawings'
                );
                bumpHistory();
                setCharts((prev) =>
                  prev.map((c, i) => {
                    if (i !== safeFocusedIdx) return c;
                    if (!toolFilter) return { ...c, drawings: [] };
                    return { ...c, drawings: c.drawings.filter((d) => d.tool !== toolFilter) };
                  })
                );
              }}
              onChangeTf={handleTfChange}
              onChangeChartType={handleTypeChange}
              onControlReplay={(command, opts) => {
                if (command === 'start') {
                  const pos = computeReplayStartPosition(activeFullBars);
                  if (!pos) {
                    return { ok: false, message: 'No historical bars are loaded on this chart to start replay.' };
                  }
                  setReplay((prev) => ({
                    ...prev,
                    active: true,
                    playing: false,
                    currentTimestampMs: pos.timestampMs,
                    startTimestampMs: pos.startTimestampMs,
                  }));
                  return { ok: true, message: `Replay started at ${new Date(pos.timestampMs).toISOString()}.` };
                }
                if (command === 'stop') {
                  setReplay((prev) => ({ ...prev, active: false, playing: false }));
                  return { ok: true, message: 'Replay stopped and returned to live chart view.' };
                }
                if (command === 'play') {
                  const pos = computeReplayStartPosition(activeFullBars);
                  if (!pos) {
                    return { ok: false, message: 'No historical bars are loaded for replay playback.' };
                  }
                  setReplay((prev) => ({
                    ...prev,
                    active: true,
                    playing: true,
                    currentTimestampMs: prev.currentTimestampMs ?? pos.timestampMs,
                    startTimestampMs: prev.startTimestampMs ?? pos.startTimestampMs,
                  }));
                  return { ok: true, message: 'Replay playback started.' };
                }
                if (command === 'pause') {
                  setReplay((prev) => ({ ...prev, playing: false }));
                  return { ok: true, message: 'Replay paused.' };
                }
                if (command === 'step_forward' || command === 'step_back') {
                  if (!activeFullBars.length) {
                    return { ok: false, message: 'No historical bars are loaded to step replay.' };
                  }
                  const delta = command === 'step_forward' ? 1 : -1;
                  const baseTs = replay.active
                    ? replay.currentTimestampMs
                    : computeReplayStartPosition(activeFullBars)?.timestampMs ?? null;
                  const st = stepReplayDelta(activeFullBars, baseTs, delta);
                  if (!st.ok) {
                    return { ok: false, message: st.reason };
                  }
                  setReplay((prev) => ({
                    ...prev,
                    active: true,
                    playing: false,
                    currentTimestampMs: st.timestampMs,
                    startTimestampMs: prev.startTimestampMs ?? activeFullBars[0].t,
                  }));
                  return { ok: true, message: `Replay stepped ${delta > 0 ? 'forward' : 'back'} to ${new Date(st.timestampMs).toISOString()}.` };
                }
                if (command === 'step_multiple') {
                  if (!activeFullBars.length) {
                    return { ok: false, message: 'No historical bars are loaded to step replay.' };
                  }
                  const delta = opts?.stepBars;
                  if (typeof delta !== 'number' || !Number.isInteger(delta) || delta === 0) {
                    return { ok: false, message: 'step_multiple requires a non-zero integer stepBars.' };
                  }
                  const baseTs = replay.active
                    ? replay.currentTimestampMs
                    : computeReplayStartPosition(activeFullBars)?.timestampMs ?? null;
                  const st = stepReplayDelta(activeFullBars, baseTs, delta);
                  if (!st.ok) {
                    return { ok: false, message: st.reason };
                  }
                  setReplay((prev) => ({
                    ...prev,
                    active: true,
                    playing: false,
                    currentTimestampMs: st.timestampMs,
                    startTimestampMs: prev.startTimestampMs ?? activeFullBars[0].t,
                  }));
                  if (st.partial) {
                    return {
                      ok: true,
                      message: `Requested ${delta > 0 ? `+${delta}` : delta} bar(s), moved actual ${st.movedBars > 0 ? `+${st.movedBars}` : st.movedBars} bar(s) to the ${st.boundaryHit} coverage boundary (${new Date(st.timestampMs).toISOString()}).`,
                    };
                  }
                  return {
                    ok: true,
                    message: `Replay stepped ${st.movedBars > 0 ? `+${st.movedBars}` : st.movedBars} bar(s) to ${new Date(st.timestampMs).toISOString()}.`,
                  };
                }
                if (command === 'jump_start') {
                  if (!activeFullBars.length) {
                    return { ok: false, message: 'No historical bars are loaded to jump to start.' };
                  }
                  const firstTs = activeFullBars[0].t;
                  setReplay((prev) => ({
                    ...prev,
                    active: true,
                    playing: false,
                    currentTimestampMs: firstTs,
                    startTimestampMs: prev.startTimestampMs ?? firstTs,
                  }));
                  return { ok: true, message: `Replay jumped to start of loaded history (${new Date(firstTs).toISOString()}).` };
                }
                if (command === 'jump_end') {
                  if (!activeFullBars.length) {
                    return { ok: false, message: 'No historical bars are loaded to jump to end.' };
                  }
                  const lastTs = activeFullBars[activeFullBars.length - 1].t;
                  setReplay((prev) => ({
                    ...prev,
                    active: true,
                    playing: false,
                    currentTimestampMs: lastTs,
                    startTimestampMs: prev.startTimestampMs ?? activeFullBars[0].t,
                  }));
                  return { ok: true, message: `Replay jumped to end of loaded history (${new Date(lastTs).toISOString()}).` };
                }
                if (command === 'jump_previous_session' || command === 'jump_next_session') {
                  if (!activeFullBars.length) {
                    return { ok: false, message: 'No historical bars are loaded for session jump.' };
                  }
                  const dir = command === 'jump_previous_session' ? 'prev' : 'next';
                  const baseTs = replay.active
                    ? replay.currentTimestampMs
                    : computeReplayStartPosition(activeFullBars)?.timestampMs ?? null;
                  const jmp = findSessionJumpTimestamp(
                    activeFullBars,
                    baseTs,
                    dir,
                    replay.timezone,
                    activeChart.marketType
                  );
                  if (jmp == null || jmp.timestampMs === replay.currentTimestampMs) {
                    return {
                      ok: false,
                      message: `No ${dir === 'prev' ? 'previous' : 'next'} session boundary found within loaded history.`,
                    };
                  }
                  setReplay((prev) => ({
                    ...prev,
                    active: true,
                    playing: false,
                    currentTimestampMs: jmp.timestampMs,
                    startTimestampMs: prev.startTimestampMs ?? activeFullBars[0].t,
                  }));
                  return {
                    ok: true,
                    message: `Replay jumped to ${dir === 'prev' ? 'previous' : 'next'} session (${jmp.dateKey} · ${new Date(jmp.timestampMs).toISOString()}).`,
                  };
                }
                if (command === 'seek_timestamp') {
                  const seekRes = seekReplayBarTimestamp(activeFullBars, opts?.timestampMs as number);
                  if (!seekRes.ok) {
                    return { ok: false, message: seekRes.reason };
                  }
                  setReplay((prev) => ({
                    ...prev,
                    active: true,
                    playing: false,
                    currentTimestampMs: seekRes.resolvedTimestampMs,
                    startTimestampMs: prev.startTimestampMs ?? activeFullBars[0].t,
                  }));
                  if (seekRes.adjusted) {
                    return {
                      ok: true,
                      message: `Requested ${new Date(seekRes.requestedTimestampMs).toISOString()} resolved to latest confirmed bar at or before target: ${new Date(seekRes.resolvedTimestampMs).toISOString()} (index ${seekRes.index}).`,
                    };
                  }
                  return {
                    ok: true,
                    message: `Replay sought to exact bar ${new Date(seekRes.resolvedTimestampMs).toISOString()} (index ${seekRes.index}).`,
                  };
                }
                if (command === 'set_speed') {
                  const speedMs = opts?.speedMs;
                  const matched = REPLAY_SPEED_OPTIONS.find((s) => s.intervalMs === speedMs);
                  if (!matched) {
                    return {
                      ok: false,
                      message: `Unsupported replay speedMs "${String(speedMs)}". Valid presets: ${REPLAY_SPEED_OPTIONS.map((s) => `${s.label}=${s.intervalMs}ms`).join(', ')}.`,
                    };
                  }
                  setReplay((prev) => ({ ...prev, speedMs: matched.intervalMs }));
                  return {
                    ok: true,
                    message: `Replay speed set to ${matched.label} (${matched.intervalMs}ms/bar).`,
                  };
                }
                return { ok: false, message: `Unsupported replay command "${String(command)}".` };
              }}
              onOpenModule={(mod) => {
                if (mod === 'script_studio') handleOpenScriptStudio();
                else if (mod === 'quant_lab') setQuantLabOpen(true);
                else if (mod === 'scanner') setScannerOpen(true);
                else if (mod === 'journal') setJournalOpen(true);
                else if (mod === 'calendar') setCalendarFloatOpen(true);
                else if (mod === 'fundamentals') setIsFundamentalModalOpen(true);
                else if (mod === 'intelligence') setIntelligenceOpen(true);
                else if (mod === 'knowledge_centre') {
                  setKnowledgeFocusEntryId(null);
                  setKnowledgeOpen(true);
                }
                else if (mod === 'replay') setReplaySessionsOpen(true);
                else if (mod === 'indicators') setIndOpen(true);
                else if (mod === 'alerts') {
                  setBottomTab('alerts');
                  setBottomCollapsed(false);
                }
                else if (mod === 'workspace') setWsManagerOpen(true);
                else if (mod === 'settings') {
                  setSettingsInitialTab('general');
                  setSettingsOpen(true);
                }
              }}
              onOpenKnowledgeCentre={(entryId) => {
                setKnowledgeFocusEntryId(entryId ?? null);
                setKnowledgeOpen(true);
              }}
            />
          </LazyModuleBoundary>
        </OpenedOnceGate>

        <RightToolRail
          rightOpen={!rightCollapsed && !(dockingStates.rightDock === 'docked' && aiOpen)}
          bottomOpen={!bottomCollapsed}
          scannerOpen={scannerOpen}
          quantLabOpen={quantLabOpen}
          scriptStudioOpen={scriptStudioOpen}
          journalOpen={journalOpen}
          intelligenceOpen={intelligenceOpen}
          knowledgeOpen={knowledgeOpen}
          fundamentalsOpen={isFundamentalModalOpen}
          unreadNotificationsCount={alertSnap.unreadCount}
          dockingStates={dockingStates}
          onToggleRight={() => {
            if (dockingStates.rightDock === 'docked' && aiOpen) {
              setAiOpen(false);
              setAiMinimized(true);
              setRightCollapsed(false);
            } else {
              setRightCollapsed((v) => !v);
            }
          }}
          onToggleBottom={() => setBottomCollapsed((v) => !v)}
          onOpenScanner={() => setScannerOpen(true)}
          onOpenQuantLab={() => setQuantLabOpen(true)}
          onOpenScriptStudio={() => handleOpenScriptStudio(undefined)}
          onOpenCalendar={() => {
            if (dockingStates.calendar === 'floating' || dockingStates.calendar === 'popout') {
              setCalendarFloatOpen(true);
            } else {
              setBottomTab('calendar');
              setBottomCollapsed(false);
            }
          }}
          onOpenJournal={() => setJournalOpen(true)}
          onOpenIntelligence={() => setIntelligenceOpen(true)}
          onOpenKnowledge={() => {
            setKnowledgeFocusEntryId(null);
            setKnowledgeOpen(true);
          }}
          onOpenFundamentals={() => setIsFundamentalModalOpen(true)}
          onOpenNotifications={() => setNotifCentreOpen((v) => !v)}
          onOpenSettings={() => {
            setSettingsInitialTab('interface');
            setSettingsOpen(true);
          }}
        />
      </div>

      {insertOpen && (
        <LazyModuleBoundary label="Workspace Menu" fallbackMode="none" onDismiss={() => setInsertOpen(false)}>
          <InsertPopover
            open={insertOpen}
            anchorRect={insertBtnRef.current?.getBoundingClientRect() || null}
            savedWorkspaces={savedWorkspaces}
            activeWorkspaceId={activeWorkspaceId}
            onClose={() => setInsertOpen(false)}
            onSelectLayout={handleLayoutChange}
            onAddChart={handleAddChart}
            onDuplicateChart={() => handleDuplicateChart(safeFocusedIdx)}
            onOpenCompare={() => setCompareOpen(true)}
            onSplitWorkspace={() => handleLayoutChange(2)}
            onLoadWorkspace={handleLoadWorkspace}
            onManageWorkspaces={() => setWsManagerOpen(true)}
          />
        </LazyModuleBoundary>
      )}

      {symbolModalOpen && (
        <LazyModuleBoundary
          label="Symbol Selector"
          onDismiss={() => {
            setSymbolModalOpen(false);
            setSymbolModalNewTabMode(false);
          }}
        >
          <SymbolSelectorModal
            open={symbolModalOpen}
            currentSymbol={activeChart.symbol}
            currentMarket={activeMarket}
            currentSeriesType={activeChart.seriesType || 'kline'}
            currentContractType={activeChart.contractType || 'PERPETUAL'}
            newTabMode={symbolModalNewTabMode}
            adapter={adapter}
            onClose={() => {
              setSymbolModalOpen(false);
              setSymbolModalNewTabMode(false);
            }}
            onSelect={handleSymbolSelect}
          />
        </LazyModuleBoundary>
      )}

      {indOpen && (
        <LazyModuleBoundary label="Indicators" onDismiss={() => setIndOpen(false)}>
          <IndicatorModal
            open={indOpen}
            aiOpen={aiOpen}
            chart={activeChart}
            onClose={() => setIndOpen(false)}
            onAddIndicator={(indId, keepOpen) => {
              const m = IND_CATALOG.find((x) => x.id === indId);
              if (!m) return;
              const uid = 'i_' + Date.now() + Math.random().toString(36).slice(2, 5);
              const newInd = resolveNewIndicatorConfig(m, loadIndicatorDefaults(), uid);
              setCharts((prev) =>
                prev.map((c, i) =>
                  i === safeFocusedIdx
                    ? {
                        ...c,
                        indicators: [...c.indicators, newInd],
                      }
                    : c
                )
              );
              showToast(`Added ${m.name} to ${activeChart.symbol}`);
              if (!keepOpen) setIndOpen(false);
            }}
            onUpdateIndicators={(nextInds) =>
              setCharts((prev) =>
                prev.map((c, i) => (i === safeFocusedIdx ? { ...c, indicators: nextInds } : c))
              )
            }
            onApplyTemplate={(tpl) => {
              const next =
                tpl === 'trend'
                  ? [
                      { uid: 't1', id: 'ema', period: 20, color: '#2563EB', width: 1.4, visible: true },
                      { uid: 't2', id: 'kama', period: 10, color: '#2EC4B6', width: 1.3, visible: true },
                      { uid: 't3', id: 'macd', period: 12, color: '#60A5FA', width: 1.3, visible: true },
                    ]
                  : tpl === 'vol'
                    ? [
                        { uid: 'v1', id: 'bb', period: 20, color: '#6380A6', width: 1.2, visible: true },
                        { uid: 'v2', id: 'vwap', period: 0, color: '#60A5FA', width: 1.2, visible: true },
                        { uid: 'v3', id: 'atr', period: 14, color: '#B48EAD', width: 1.3, visible: true },
                      ]
                    : [
                        { uid: 'f1', id: 'vwap', period: 0, color: '#60A5FA', width: 1.3, visible: true },
                        { uid: 'f2', id: 'obv', period: 0, color: '#2EC4B6', width: 1.3, visible: true },
                        { uid: 'f3', id: 'mfi', period: 14, color: '#E05A5A', width: 1.3, visible: true },
                      ];
              setCharts((prev) =>
                prev.map((c, i) => (i === safeFocusedIdx ? { ...c, indicators: next } : c))
              );
              showToast(`Applied ${tpl.toUpperCase()} template`);
            }}
            onAddCustomScript={(base, period, name) => {
              setCharts((prev) =>
                prev.map((c, i) =>
                  i === safeFocusedIdx
                    ? {
                        ...c,
                        indicators: [
                          ...c.indicators,
                          { uid: 'cs_' + Date.now(), id: base, period, color: '#60A5FA', width: 1.5, visible: true },
                        ],
                      }
                    : c
                )
              );
              showToast(`Added "${name}"`);
            }}
            onAskAi={(indFullName) => {
              setAiOpen(true);
              setAiMinimized(false);
              setExternalAiPrompt(`Explain the mathematical formulation, edge cases, and non-repainting validation of ${indFullName}.`);
            }}
            onOpenScriptStudio={(scriptId) => handleOpenScriptStudio(scriptId)}
            onAddCustomIndicatorConfig={(cfg) => {
              setCharts((prev) =>
                prev.map((c, i) =>
                  i === safeFocusedIdx
                    ? {
                        ...c,
                        indicators: [...c.indicators, cfg],
                      }
                    : c
                )
              );
              showToast(`Attached ${cfg.scriptName || 'MEVO Script'} to ${activeChart.symbol}`);
            }}
          />
        </LazyModuleBoundary>
      )}

      <OpenedOnceGate open={scriptStudioOpen}>
        <LazyModuleBoundary label="MEVO Script Studio" onDismiss={() => setScriptStudioOpen(false)}>
          <DockableModuleOverlay
            id="script"
            title="Script Studio"
            open={scriptStudioOpen}
            location={dockingStates.script || 'docked'}
            defaultWidth={DOCKABLE_MODULE_META.script.defaultWidth}
            defaultHeight={DOCKABLE_MODULE_META.script.defaultHeight}
            onLocationChange={(loc) => setModuleDockLocation('script', loc)}
            onClose={() => setScriptStudioOpen(false)}
            onToast={showToast}
          >
            <ScriptStudioModal
              isOpen={scriptStudioOpen}
              onClose={() => setScriptStudioOpen(false)}
              activeChart={activeChart}
              activeBars={activeBars}
              initialScriptId={scriptStudioInitialId}
              initialScriptSource={scriptStudioInitialSource}
              headerDockActions={
                <ModuleDockIcons
                  title="Script Studio"
                  location={dockingStates.script || 'docked'}
                  onLocationChange={(loc) => setModuleDockLocation('script', loc)}
                  onToast={showToast}
                />
              }
              onApplyScriptToChart={(newInd) => {
                setCharts((prev) =>
                  prev.map((c, i) =>
                    i === safeFocusedIdx
                      ? {
                          ...c,
                          indicators: [...c.indicators, newInd],
                        }
                      : c
                  )
                );
                showToast(`Attached "${newInd.scriptName}" to ${activeChart.symbol}`);
              }}
            />
          </DockableModuleOverlay>
        </LazyModuleBoundary>
      </OpenedOnceGate>

      <OpenedOnceGate open={quantLabOpen}>
        <LazyModuleBoundary label="Quant Research Lab" onDismiss={() => setQuantLabOpen(false)}>
          <DockableModuleOverlay
            id="quant"
            title="Quant Research Lab"
            open={quantLabOpen}
            location={dockingStates.quant || 'docked'}
            defaultWidth={DOCKABLE_MODULE_META.quant.defaultWidth}
            defaultHeight={DOCKABLE_MODULE_META.quant.defaultHeight}
            onLocationChange={(loc) => setModuleDockLocation('quant', loc)}
            onClose={() => setQuantLabOpen(false)}
            onToast={showToast}
          >
            <QuantLabModal
              isOpen={quantLabOpen}
              onClose={() => setQuantLabOpen(false)}
              activeChart={activeChart}
              activeBars={activeBars}
              adapter={adapter}
              headerDockActions={
                <ModuleDockIcons
                  title="Quant Research Lab"
                  location={dockingStates.quant || 'docked'}
                  onLocationChange={(loc) => setModuleDockLocation('quant', loc)}
                  onToast={showToast}
                />
              }
              onAskAi={(prompt) => {
                setAiOpen(true);
                setAiMinimized(false);
                setExternalAiPrompt(prompt);
              }}
              onToast={showToast}
            />
          </DockableModuleOverlay>
        </LazyModuleBoundary>
      </OpenedOnceGate>

      <OpenedOnceGate open={scannerOpen}>
        <LazyModuleBoundary label="Market Scanner" onDismiss={() => setScannerOpen(false)}>
          <DockableModuleOverlay
            id="scanner"
            title="Market Scanner"
            open={scannerOpen}
            location={dockingStates.scanner || 'docked'}
            defaultWidth={DOCKABLE_MODULE_META.scanner.defaultWidth}
            defaultHeight={DOCKABLE_MODULE_META.scanner.defaultHeight}
            onLocationChange={(loc) => setModuleDockLocation('scanner', loc)}
            onClose={() => setScannerOpen(false)}
            onToast={showToast}
          >
            <MarketScannerModal
              isOpen={scannerOpen}
              onClose={() => setScannerOpen(false)}
              activeChart={activeChart}
              adapter={adapter}
              headerDockActions={
                <ModuleDockIcons
                  title="Market Scanner"
                  location={dockingStates.scanner || 'docked'}
                  onLocationChange={(loc) => setModuleDockLocation('scanner', loc)}
                  onToast={showToast}
                />
              }
              onSelectInstrument={(sym, mkt, tf) => {
                handleSymbolChange(sym, mkt);
                if (tf && tf !== activeChart.tf) {
                  handleTfChange(tf);
                }
                setScannerOpen(false);
              }}
              onAskAi={(prompt) => {
                setAiOpen(true);
                setAiMinimized(false);
                setExternalAiPrompt(prompt);
              }}
              onToast={showToast}
            />
          </DockableModuleOverlay>
        </LazyModuleBoundary>
      </OpenedOnceGate>

      {alertOpen && (
        <LazyModuleBoundary
          label="Alert Builder"
          onDismiss={() => {
            setAlertOpen(false);
            setEditingAlert(null);
            setBuilderPresetPrice(null);
          }}
        >
          <AlertBuilderModal
            open={alertOpen}
            initialAlert={editingAlert}
            defaultSymbol={activeChart.symbol}
            defaultMarket={activeMarket}
            defaultTimeframe={activeChart.tf}
            defaultPrice={builderPresetPrice ?? activeBars[activeBars.length - 1]?.c ?? null}
            catalogSymbols={catalogSymbols}
            watchlists={availableWatchlists}
            onClose={() => {
              setAlertOpen(false);
              setEditingAlert(null);
              setBuilderPresetPrice(null);
            }}
            onSave={(savedAlert) => {
              alertEngineRef.current?.upsertAlert(savedAlert);
              setAlertOpen(false);
              setEditingAlert(null);
              setBuilderPresetPrice(null);
              setBottomTab('alerts');
              setBottomCollapsed(false);
              showToast(editingAlert ? `Updated alert "${savedAlert.name}"` : `Created alert "${savedAlert.name}"`);
            }}
          />
        </LazyModuleBoundary>
      )}

      {notifCentreOpen && (
        <LazyModuleBoundary label="Notification Centre" onDismiss={() => setNotifCentreOpen(false)}>
          <NotificationCentre
            open={notifCentreOpen}
            notifications={alertSnap.notifications}
            preferences={alertSnap.preferences}
            onClose={() => setNotifCentreOpen(false)}
            onMarkRead={(id, read) => alertEngineRef.current?.markNotificationRead(id, read)}
            onMarkAllRead={() => {
              alertEngineRef.current?.markAllNotificationsRead();
              showToast('Marked all notifications as read');
            }}
            onDismiss={(id) => alertEngineRef.current?.dismissNotification(id)}
            onClearAll={() => {
              alertEngineRef.current?.clearNotifications();
              showToast('Cleared notification inbox');
            }}
            onUpdatePreferences={(prefs) => {
              alertEngineRef.current?.updatePreferences(prefs);
              showToast('Updated notification preferences');
            }}
            onJumpToAlertTarget={(sym, mkt, tf, alertId) => {
              handleSymbolChange(sym, mkt);
              if (tf && isTimeframeSupportedOnMarket(tf, mkt)) {
                handleTfChange(tf);
              }
              setNotifCentreOpen(false);
              setBottomTab('alerts');
              setBottomCollapsed(false);
              const found = alertSnap.alerts.find((a) => a.id === alertId);
              if (found) {
                showToast(`Focused ${sym} (${tf}) · Alert: ${found.name}`);
              } else {
                showToast(`Focused ${sym} (${tf})`);
              }
            }}
          />
        </LazyModuleBoundary>
      )}

      {compareOpen && (
        <LazyModuleBoundary label="Compare Symbols" onDismiss={() => setCompareOpen(false)}>
          <CompareModal
            open={compareOpen}
            catalogSymbols={catalogSymbols}
            onClose={() => setCompareOpen(false)}
            onApply={(sym) => {
              setCharts((prev) =>
                prev.map((c, i) => (i === safeFocusedIdx ? { ...c, compareSym: sym } : c))
              );
              showToast(sym ? `Comparing ${sym}` : 'Cleared comparison overlay');
            }}
          />
        </LazyModuleBoundary>
      )}

      {shortcutsOpen && (
        <LazyModuleBoundary label="Keyboard Shortcuts" onDismiss={() => setShortcutsOpen(false)}>
          <ShortcutsModal
            open={shortcutsOpen}
            shortcuts={shortcuts}
            onUpdateShortcut={handleUpdateShortcut}
            onResetShortcuts={handleResetShortcuts}
            onClose={() => setShortcutsOpen(false)}
          />
        </LazyModuleBoundary>
      )}

      {wsManagerOpen && (
        <LazyModuleBoundary label="Workspace Manager" onDismiss={() => setWsManagerOpen(false)}>
          <WorkspaceManagerModal
            open={wsManagerOpen}
            workspaces={savedWorkspaces}
            activeWorkspaceId={activeWorkspaceId}
            restoreLastWorkspace={settings.general.restoreLastWorkspace}
            storageWarning={storageWarning}
            onClose={() => setWsManagerOpen(false)}
            onLoad={handleLoadWorkspace}
            onSaveCurrentToActive={handleSaveWorkspace}
            onSaveAsNew={handleSaveAsWorkspace}
            onCreateNew={handleCreateBlankWorkspace}
            onRename={handleRenameWorkspace}
            onDuplicate={handleDuplicateWorkspace}
            onDelete={handleDeleteWorkspace}
            onToggleRestoreLast={(enabled) =>
              handleUpdateSettings({
                ...settings,
                general: { ...settings.general, restoreLastWorkspace: enabled },
              })
            }
          />
        </LazyModuleBoundary>
      )}

      {settingsOpen && (
        <LazyModuleBoundary label="Settings" onDismiss={() => setSettingsOpen(false)}>
          <SettingsModal
            open={settingsOpen}
            settings={settings}
            workspaces={savedWorkspaces}
            storageWarning={storageWarning}
            initialTab={settingsInitialTab}
            notificationPreferences={alertSnap.preferences}
            onUpdateNotificationPreferences={(prefs) => {
              alertEngineRef.current?.updatePreferences(prefs);
              showToast('Updated notification preferences');
            }}
            onOpenNotificationCentre={() => setNotifCentreOpen(true)}
            shortcuts={shortcuts}
            onOpenShortcuts={() => setShortcutsOpen(true)}
            onResetShortcuts={handleResetShortcuts}
            onOpenWorkspaces={() => setWsManagerOpen(true)}
            onApplyAppearanceToFocusedChart={() => {
              setCharts((prev) =>
                prev.map((c, i) => (i === safeFocusedIdx ? { ...c, appearance: undefined } : c))
              );
              showToast(`Applied global appearance defaults to ${activeChart.symbol}`);
            }}
            onClose={() => setSettingsOpen(false)}
            onUpdateSettings={handleUpdateSettings}
          />
        </LazyModuleBoundary>
      )}

      {activeSelectedDrawing && (
        <LazyModuleBoundary
          label="Drawing Properties"
          fallbackMode="none"
          onDismiss={() =>
            setSelectedDrawingIdsByChart((prev) => ({ ...prev, [activeChart.id]: [] }))
          }
        >
          <DrawingPropertiesPanel
            drawing={activeSelectedDrawing}
            multiCount={activeSelectedIds.length}
            groups={activeChart.drawingGroups || []}
            currentTimeframe={activeChart.tf}
            onUpdate={handleUpdateSelectedDrawings}
            onDuplicate={handleDuplicateSelectedDrawing}
            onDelete={handleDeleteSelectedDrawings}
            onZOrder={handleZOrderDrawing}
            onClose={() =>
              setSelectedDrawingIdsByChart((prev) => ({ ...prev, [activeChart.id]: [] }))
            }
            onNotify={showToast}
          />
        </LazyModuleBoundary>
      )}

      {chartConfigOpen && (
        <LazyModuleBoundary label="Chart Settings Centre" fallbackMode="none" onDismiss={() => setChartConfigOpen(false)}>
          <ChartSettingsPanel
            chart={activeChart}
            globalSettings={settings}
            templates={templates}
            initialCategory={chartConfigTab}
            initialIndicatorUid={chartConfigIndicatorUid}
            initialSettingId={chartConfigSettingId}
            layout={layout}
            isMaximized={maximizedChartId === activeChart.id}
            sync={sync}
            showVP={showVP}
            showSessions={showSessions}
            showDrawings={showDrawings}
            showEconomicEvents={showEconomicEvents}
            magnetMode={magnetMode}
            snapTargets={snapTargets}
            stayInDrawMode={stayInDrawMode}
            paperTradesCount={paperTrades.length}
            chartAlertsCount={
              alertSnap.alerts.filter((al) => {
                const sym = activeChart.symbol.toUpperCase();
                if (al.target.mode === 'single') return al.target.symbol.toUpperCase() === sym;
                if (al.target.mode === 'multi_symbol') {
                  return Boolean(al.target.symbols?.some((s) => s.symbol.toUpperCase() === sym));
                }
                return false;
              }).length
            }
            chartAlertHistoryCount={
              alertSnap.history.filter(
                (ev) => ev.symbol.toUpperCase() === activeChart.symbol.toUpperCase()
              ).length
            }
            onPatchChart={handlePatchChart}
            onPatchAppearance={handlePatchAppearance}
            onResetChartAppearance={() =>
              setCharts((prev) =>
                prev.map((c, i) => (i === safeFocusedIdx ? { ...c, appearance: undefined } : c))
              )
            }
            onPatchScale={handlePatchScale}
            onPatchTimeAxis={handlePatchTimeAxis}
            onPatchSessions={handlePatchSessions}
            onResetScale={handleResetScale}
            onRestoreChartSnapshot={(snap: ChartSettingsSnapshot) =>
              setCharts((prev) =>
                prev.map((c) =>
                  c.id === snap.chartId
                    ? {
                        ...c,
                        type: snap.type,
                        viewCount: snap.viewCount,
                        logScale: snap.logScale,
                        autoScale: snap.autoScale,
                        scaleMult: snap.scaleMult,
                        showStructure: snap.showStructure,
                        showFootprint: snap.showFootprint,
                        appearance: snap.appearance ? { ...snap.appearance } : undefined,
                        scaleConfig: snap.scaleConfig ? { ...snap.scaleConfig } : undefined,
                        timeAxisConfig: snap.timeAxisConfig ? { ...snap.timeAxisConfig } : undefined,
                        sessionConfig: snap.sessionConfig
                          ? {
                              ...snap.sessionConfig,
                              customSessions: snap.sessionConfig.customSessions
                                ? snap.sessionConfig.customSessions.map((cs) => ({ ...cs }))
                                : [],
                            }
                          : undefined,
                      }
                    : c
                )
              )
            }
            onGoToDate={handleGoToDate}
            onReturnToLatest={handleReturnToLatest}
            onStepRange={handleStepRange}
            onUpdateDataPrefs={(patch) =>
              handleUpdateSettings({
                ...settings,
                data: { ...settings.data, ...patch },
              })
            }
            onToggleVP={() => setShowVP((v) => !v)}
            onToggleSessions={() => setShowSessions((v) => !v)}
            onToggleStructure={() =>
              setCharts((prev) =>
                prev.map((c, i) =>
                  i === safeFocusedIdx ? { ...c, showStructure: !c.showStructure } : c
                )
              )
            }
            onToggleFootprint={() =>
              setCharts((prev) =>
                prev.map((c, i) =>
                  i === safeFocusedIdx ? { ...c, showFootprint: !c.showFootprint } : c
                )
              )
            }
            onToggleIndicator={handleToggleIndicator}
            onUpdateIndicator={handleUpdateIndicator}
            onRemoveIndicator={handleRemoveIndicator}
            onOpenIndicators={() => {
              setChartConfigOpen(false);
              setIndOpen(true);
            }}
            onToggleShowDrawings={() => setShowDrawings((v) => !v)}
            onToggleLockAllDrawings={handleToggleLockAll}
            onToggleStayInDraw={() => setStayInDrawMode((v) => !v)}
            onSetMagnetMode={(m) => {
              setMagnetMode(m);
              showToast(`Magnet mode: ${m.toUpperCase()}`);
            }}
            onToggleSnapTarget={(t) =>
              setSnapTargets((prev) =>
                prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]
              )
            }
            onOpenObjectTree={() => {
              setAiOpen(false);
              setRightCollapsed(false);
              setRightTab('data');
              setChartConfigOpen(false);
            }}
            onClearDrawings={() => {
              const target = charts[safeFocusedIdx];
              if (target) {
                historyRef.current.pushBeforeChange(target.id, target.drawings, target.drawingGroups || [], 'Clear');
                bumpHistory();
              }
              setCharts((prev) => {
                const targetSym = prev[safeFocusedIdx]?.symbol;
                return prev.map((c, i) =>
                  sync.drawings
                    ? c.symbol === targetSym
                      ? { ...c, drawings: [] }
                      : c
                    : i === safeFocusedIdx
                      ? { ...c, drawings: [] }
                      : c
                );
              });
              setSelectedDrawingIdsByChart((prev) => ({ ...prev, [activeChart.id]: [] }));
              showToast(sync.drawings ? 'Cleared drawings on synced charts' : 'Cleared drawings on active chart');
            }}
            onOpenSymbolSearch={() => {
              setChartConfigOpen(false);
              setSymbolModalOpen(true);
            }}
            onOpenCompare={() => {
              setChartConfigOpen(false);
              setCompareOpen(true);
            }}
            onLayoutChange={handleLayoutChange}
            onToggleMaximize={() =>
              setMaximizedChartId((cur) => (cur === activeChart.id ? null : activeChart.id))
            }
            onDuplicateChart={() => handleDuplicateChart(safeFocusedIdx)}
            onToggleSync={(k) => setSync((prev) => ({ ...prev, [k]: !prev[k] }))}
            onOpenWorkspaces={() => {
              setChartConfigOpen(false);
              setWsManagerOpen(true);
            }}
            onSaveTemplate={handleSaveTemplate}
            onApplyTemplate={handleApplyTemplate}
            onRenameTemplate={handleRenameTemplate}
            onDuplicateTemplate={handleDuplicateTemplate}
            onDeleteTemplate={handleDeleteTemplate}
            onSetDefaultTemplate={handleSetDefaultTemplate}
            onImportTemplates={handleImportTemplates}
            onResetTemplates={handleResetTemplates}
            onOpenGlobalSettings={() => {
              setChartConfigOpen(false);
              setChartConfigIndicatorUid(null);
              setChartConfigSettingId(null);
              setSettingsInitialTab('general');
              setSettingsOpen(true);
            }}
            onOpenShortcuts={() => {
              setChartConfigOpen(false);
              setChartConfigIndicatorUid(null);
              setChartConfigSettingId(null);
              setShortcutsOpen(true);
            }}
            onOpenAlertsWorkspace={() => {
              setBottomTab('alerts');
              setBottomCollapsed(false);
            }}
            onCreateAlert={() => {
              setEditingAlert(null);
              setBuilderPresetPrice(null);
              setAlertOpen(true);
            }}
            onOpenNotificationPrefs={() => {
              setSettingsInitialTab('notifications');
              setSettingsOpen(true);
            }}
            onOpenCalendar={() => {
              setBottomTab('calendar');
              setBottomCollapsed(false);
            }}
            onOpenJournal={() => {
              setRightCollapsed(false);
              setRightTab('journal');
            }}
            onClose={() => {
              setChartConfigOpen(false);
              setChartConfigIndicatorUid(null);
              setChartConfigSettingId(null);
            }}
            onNotify={showToast}
          />
        </LazyModuleBoundary>
      )}

      {replaySessionsOpen && (
        <LazyModuleBoundary label="Replay Sessions" onDismiss={() => setReplaySessionsOpen(false)}>
          <DockableModuleOverlay
            id="replay"
            title="Replay Sessions"
            open={replaySessionsOpen}
            location={dockingStates.replay || 'docked'}
            defaultWidth={DOCKABLE_MODULE_META.replay.defaultWidth}
            defaultHeight={DOCKABLE_MODULE_META.replay.defaultHeight}
            onLocationChange={(loc) => setModuleDockLocation('replay', loc)}
            onClose={() => setReplaySessionsOpen(false)}
            onToast={showToast}
          >
            <ReplaySessionsModal
              open={replaySessionsOpen}
              sessions={replaySessions}
              activeSessionId={replay.sessionId}
              replayActive={replay.active}
              headerDockActions={
                <ModuleDockIcons
                  title="Replay Sessions"
                  location={dockingStates.replay || 'docked'}
                  onLocationChange={(loc) => setModuleDockLocation('replay', loc)}
                  onToast={showToast}
                />
              }
              onClose={() => setReplaySessionsOpen(false)}
              onSaveCurrentAsNew={(name, tags, notes) => handleSaveReplaySession(name, tags, notes, true)}
              onUpdateActive={() => handleSaveReplaySession()}
              onResumeSession={handleResumeReplaySession}
              onRenameSession={(id, name) => {
                const next = replaySessions.map((s) =>
                  s.id === id ? { ...s, name, updatedAt: new Date().toISOString() } : s
                );
                persistReplaySessions(next, `Renamed session to "${name}"`);
              }}
              onDuplicateSession={(id) => {
                const src = replaySessions.find((s) => s.id === id);
                if (!src) return;
                const dup = duplicateReplaySession(src);
                persistReplaySessions([dup, ...replaySessions], `Duplicated "${src.name}"`);
              }}
              onDeleteSession={(id) => {
                const next = replaySessions.filter((s) => s.id !== id);
                persistReplaySessions(next, 'Deleted replay session');
                if (replay.sessionId === id) setReplay((prev) => ({ ...prev, sessionId: null }));
              }}
              onReplaceAllSessions={(sessions, message) => persistReplaySessions(sessions, message)}
            />
          </DockableModuleOverlay>
        </LazyModuleBoundary>
      )}

      <OpenedOnceGate open={journalOpen}>
        <LazyModuleBoundary label="Trading Journal" onDismiss={() => setJournalOpen(false)}>
          <DockableModuleOverlay
            id="journal"
            title="Trading Journal"
            open={journalOpen}
            location={dockingStates.journal || 'docked'}
            defaultWidth={DOCKABLE_MODULE_META.journal.defaultWidth}
            defaultHeight={DOCKABLE_MODULE_META.journal.defaultHeight}
            onLocationChange={(loc) => setModuleDockLocation('journal', loc)}
            onClose={() => setJournalOpen(false)}
            onToast={showToast}
          >
            <JournalWorkspaceModal
              open={journalOpen}
              trades={journalTrades}
              notes={journalNotesList}
              replaySessions={replaySessions}
              activeSymbol={activeChart.symbol}
              activeMarket={activeMarket}
              activeTimeframe={activeChart.tf}
              activePrice={activeBars[activeBars.length - 1]?.c ?? null}
              activeReplaySessionId={replay.sessionId}
              activeReplayTimestampMs={replay.active ? replay.currentTimestampMs : null}
              headerDockActions={
                <ModuleDockIcons
                  title="Trading Journal"
                  location={dockingStates.journal || 'docked'}
                  onLocationChange={(loc) => setModuleDockLocation('journal', loc)}
                  onToast={showToast}
                />
              }
              onClose={() => setJournalOpen(false)}
              onUpsertTrade={(trade) => {
                const exists = journalTrades.some((t) => t.id === trade.id);
                const next = exists
                  ? journalTrades.map((t) => (t.id === trade.id ? trade : t))
                  : [trade, ...journalTrades];
                persistJournalTrades(next, exists ? `Updated ${trade.symbol} trade record` : `Saved ${trade.symbol} trade record`);
              }}
              onDeleteTrade={(id) => {
                persistJournalTrades(
                  journalTrades.filter((t) => t.id !== id),
                  'Deleted journal trade record'
                );
              }}
              onBulkAddTrades={(newTrades, message) => {
                persistJournalTrades([...newTrades, ...journalTrades], message);
              }}
              onReplaceAllJournal={(newTrades, newNotes, message) => {
                persistJournalTrades(newTrades);
                persistJournalNotes(newNotes, message);
              }}
              onUpsertNote={(note) => {
                const exists = journalNotesList.some((n) => n.id === note.id);
                const next = exists
                  ? journalNotesList.map((n) => (n.id === note.id ? note : n))
                  : [note, ...journalNotesList];
                persistJournalNotes(next, 'Saved journal research note');
              }}
              onDeleteNote={(id) => {
                persistJournalNotes(
                  journalNotesList.filter((n) => n.id !== id),
                  'Deleted research note'
                );
              }}
              onJumpToReplay={(timestampMs, symbol, tf) => {
                setCharts((prev) =>
                  prev.map((c, i) => (i === safeFocusedIdx ? { ...c, symbol, tf, offset: 0 } : c))
                );
                setReplay((prev) => ({
                  ...prev,
                  active: true,
                  playing: false,
                  currentTimestampMs: timestampMs,
                  startTimestampMs: prev.startTimestampMs ?? timestampMs,
                }));
                setJournalOpen(false);
                showToast(`Jumped replay to ${symbol} (${tf}) entry bar`);
              }}
              onCaptureSnapshot={handleCaptureActiveChartSnapshot}
              onAskAiDraft={(prompt) => {
                setExternalAiPrompt(prompt);
                setAiOpen(true);
                setAiMinimized(false);
                showToast('Draft review prompt sent to MEVO AI');
              }}
              onToast={showToast}
            />
          </DockableModuleOverlay>
        </LazyModuleBoundary>
      </OpenedOnceGate>

      <OpenedOnceGate open={intelligenceOpen}>
        <LazyModuleBoundary label="Intelligence Hub" onDismiss={() => setIntelligenceOpen(false)}>
          <DockableModuleOverlay
            id="intelligence"
            title="Intelligence Hub"
            open={intelligenceOpen}
            location={dockingStates.intelligence || 'docked'}
            defaultWidth={DOCKABLE_MODULE_META.intelligence.defaultWidth}
            defaultHeight={DOCKABLE_MODULE_META.intelligence.defaultHeight}
            onLocationChange={(loc) => setModuleDockLocation('intelligence', loc)}
            onClose={() => setIntelligenceOpen(false)}
            onToast={showToast}
          >
            <IntelligenceHubModal
              open={intelligenceOpen}
              activeChart={activeChart}
              activeMarket={activeMarket}
              activeBars={activeBars}
              adapter={adapter}
              evidenceRecords={evidenceRecords}
              evidenceNotice={evidenceNotice}
              researchPackages={researchPackages}
              packageNotice={packageNotice}
              activeRegimeReport={activeRegimeReport}
              activeDataQuality={activeDataQuality}
              replaySessionIds={replaySessions.map((s) => s.id)}
              journalTradeIds={journalTrades.map((t) => t.id)}
              headerDockActions={
                <ModuleDockIcons
                  title="Intelligence Hub"
                  location={dockingStates.intelligence || 'docked'}
                  onLocationChange={(loc) => setModuleDockLocation('intelligence', loc)}
                  onToast={showToast}
                />
              }
              onClose={() => setIntelligenceOpen(false)}
              onAddEvidence={(rec) => persistEvidenceRecords([rec, ...evidenceRecords])}
              onDeleteEvidence={(id) => persistEvidenceRecords(evidenceRecords.filter((e) => e.id !== id))}
              onReplaceEvidenceRecords={persistEvidenceRecords}
              onReplacePackages={persistResearchPackages}
              onAddApprovedIndicator={(ind, title) => {
                setCharts((prev) =>
                  prev.map((c, i) =>
                    i === safeFocusedIdx
                      ? {
                          ...c,
                          indicators: [
                            ...c.indicators,
                            { ...ind, width: ind.width ?? 1.4, visible: true },
                          ],
                        }
                      : c
                  )
                );
                showToast(`Approved & added ${title} to ${activeChart.symbol}`);
              }}
              onOpenScriptStudio={(source) => handleOpenScriptStudio(source)}
              onJumpToChart={(symbol, tf) => {
                setCharts((prev) =>
                  prev.map((c, i) => (i === safeFocusedIdx ? { ...c, symbol, tf, offset: 0 } : c))
                );
                setIntelligenceOpen(false);
                showToast(`Focused ${symbol} (${tf})`);
              }}
              onAskAi={(prompt) => {
                setExternalAiPrompt(prompt);
                setAiOpen(true);
                setAiMinimized(false);
              }}
              onToast={showToast}
            />
          </DockableModuleOverlay>
        </LazyModuleBoundary>
      </OpenedOnceGate>

      <OpenedOnceGate open={knowledgeOpen}>
        <LazyModuleBoundary label="Knowledge Centre" onDismiss={() => setKnowledgeOpen(false)}>
          <DockableModuleOverlay
            id="knowledge"
            title="Knowledge Centre"
            open={knowledgeOpen}
            location={dockingStates.knowledge || 'docked'}
            defaultWidth={DOCKABLE_MODULE_META.knowledge.defaultWidth}
            defaultHeight={DOCKABLE_MODULE_META.knowledge.defaultHeight}
            onLocationChange={(loc) => setModuleDockLocation('knowledge', loc)}
            onClose={() => setKnowledgeOpen(false)}
            onToast={showToast}
          >
            <KnowledgeCentreModal
              open={knowledgeOpen}
              initialEntryId={knowledgeFocusEntryId}
              activeIndicators={activeChart.indicators.filter((i) => i.visible).map((i) => i.id)}
              headerDockActions={
                <ModuleDockIcons
                  title="Knowledge Centre"
                  location={dockingStates.knowledge || 'docked'}
                  onLocationChange={(loc) => setModuleDockLocation('knowledge', loc)}
                  onToast={showToast}
                />
              }
              onClose={() => setKnowledgeOpen(false)}
              onApplyIndicator={(indId, period) => {
                const m = IND_CATALOG.find((x) => x.id === indId);
                if (!m) return;
                const uid = 'i_' + Date.now() + Math.random().toString(36).slice(2, 5);
                const baseInd = resolveNewIndicatorConfig(m, loadIndicatorDefaults(), uid);
                const newInd = {
                  ...baseInd,
                  ...(period !== undefined ? { period } : {}),
                };
                setCharts((prev) =>
                  prev.map((c, i) =>
                    i === safeFocusedIdx ? { ...c, indicators: [...c.indicators, newInd] } : c
                  )
                );
                showToast(`Added ${m.name} to ${activeChart.symbol}`);
              }}
              onAskAi={(prompt) => {
                setExternalAiPrompt(prompt);
                setAiOpen(true);
                setAiMinimized(false);
                setKnowledgeOpen(false);
              }}
            />
          </DockableModuleOverlay>
        </LazyModuleBoundary>
      </OpenedOnceGate>

      {isFundamentalModalOpen && (
        <LazyModuleBoundary label="Fundamentals" onDismiss={() => setIsFundamentalModalOpen(false)}>
          <DockableModuleOverlay
            id="fundamentals"
            title="Fundamental Terminal"
            open={isFundamentalModalOpen}
            location={dockingStates.fundamentals || 'docked'}
            defaultWidth={DOCKABLE_MODULE_META.fundamentals.defaultWidth}
            defaultHeight={DOCKABLE_MODULE_META.fundamentals.defaultHeight}
            onLocationChange={(loc) => setModuleDockLocation('fundamentals', loc)}
            onClose={() => setIsFundamentalModalOpen(false)}
            onToast={showToast}
          >
            <FundamentalModal
              isOpen={isFundamentalModalOpen}
              onClose={() => setIsFundamentalModalOpen(false)}
              activeSymbol={activeChart.symbol}
              headerDockActions={
                <ModuleDockIcons
                  title="Fundamental Terminal"
                  location={dockingStates.fundamentals || 'docked'}
                  onLocationChange={(loc) => setModuleDockLocation('fundamentals', loc)}
                  onToast={showToast}
                />
              }
              onSelectSymbol={(sym) => {
                handleSymbolChange(sym);
                setIsFundamentalModalOpen(false);
              }}
            />
          </DockableModuleOverlay>
        </LazyModuleBoundary>
      )}

      {calendarFloatOpen &&
        (dockingStates.calendar === 'floating' || dockingStates.calendar === 'popout') && (
          <LazyModuleBoundary
            label="Economic Calendar"
            onDismiss={() => setCalendarFloatOpen(false)}
          >
            <UndockedContainer
              id="calendar"
              title="Economic Calendar"
              location={dockingStates.calendar}
              defaultWidth={DOCKABLE_MODULE_META.calendar.defaultWidth}
              defaultHeight={DOCKABLE_MODULE_META.calendar.defaultHeight}
              onLocationChange={(loc) => setModuleDockLocation('calendar', loc)}
              onDockBack={() => handleDockModule('calendar')}
              onClose={() => setCalendarFloatOpen(false)}
              onToast={showToast}
            >
              <CalendarWorkspace activeSymbol={activeChart.symbol} />
            </UndockedContainer>
          </LazyModuleBoundary>
        )}

      {selectedCalendarEvent && (
        <LazyModuleBoundary label="Event Detail" onDismiss={() => setSelectedCalendarEvent(null)}>
          <EventDetailModal
            event={selectedCalendarEvent}
            isOpen={Boolean(selectedCalendarEvent)}
            onClose={() => setSelectedCalendarEvent(null)}
            onSelectSymbol={(sym) => {
              handleSymbolChange(sym);
              setSelectedCalendarEvent(null);
            }}
            activeSymbol={activeChart.symbol}
          />
        </LazyModuleBoundary>
      )}

      {clearDrawingsConfirmOpen && (
        <div className="modal-bg" role="dialog" aria-modal="true" aria-label="Confirm Remove All Drawings">
          <div className="modal" style={{ maxWidth: 380 }}>
            <div className="modal-hdr">
              <h3>Remove All Drawings</h3>
              <button
                type="button"
                onClick={() => setClearDrawingsConfirmOpen(false)}
                aria-label="Cancel remove all drawings"
              >
                ✕
              </button>
            </div>
            <div className="modal-body space-y-3">
              <p className="text-[11.5px] text-slate-300 leading-relaxed">
                Remove all {activeChart.drawings.length} drawing{activeChart.drawings.length === 1 ? '' : 's'}{' '}
                {sync.drawings ? `across synced ${activeChart.symbol} charts` : `on ${activeChart.symbol}`}? You can still undo with Ctrl+Z.
              </p>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setClearDrawingsConfirmOpen(false)}
                  className="px-3 py-1.5 rounded border border-white/15 text-slate-200 hover:bg-white/10"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = charts[safeFocusedIdx];
                    if (target && target.drawings.length > 0) {
                      historyRef.current.pushBeforeChange(target.id, target.drawings, target.drawingGroups || [], 'Clear');
                      bumpHistory();
                    }
                    setCharts((prev) => {
                      const targetSym = prev[safeFocusedIdx]?.symbol;
                      return prev.map((c, i) =>
                        sync.drawings ? (c.symbol === targetSym ? { ...c, drawings: [] } : c) : i === safeFocusedIdx ? { ...c, drawings: [] } : c
                      );
                    });
                    setSelectedDrawingIdsByChart((prev) => ({ ...prev, [activeChart.id]: [] }));
                    setClearDrawingsConfirmOpen(false);
                    showToast(sync.drawings ? 'Cleared drawings on synced charts' : 'Cleared drawings on active chart');
                  }}
                  className="px-3 py-1.5 rounded bg-rose-600 text-white hover:bg-rose-500 font-semibold"
                >
                  Remove All
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <MobileModulesSheet
        open={mobileModulesOpen}
        modules={mobileModules}
        chartOnTop={mobileChartOnTop}
        chartHeightPct={mobileChartHeightPct}
        onToggleChartOnTop={toggleMobileChartOnTop}
        onChangeChartHeightPct={setMobileChartHeightPct}
        onExitAll={exitAllModules}
        onClose={() => setMobileModulesOpen(false)}
      />

      <MevoAiFloatingButton
        open={aiOpen}
        onClick={() => {
          setAiOpen(true);
          setAiMinimized(false);
        }}
      />

      {driveExportOpen && (
        <LazyModuleBoundary label="Google Drive Export" onDismiss={() => setDriveExportOpen(false)}>
          <GoogleDriveAuditModal
            open={driveExportOpen}
            onClose={() => setDriveExportOpen(false)}
            onToast={showToast}
          />
        </LazyModuleBoundary>
      )}

      {toastMsg && <div className="mevo-toast">{toastMsg}</div>}
    </div>
  );
}
