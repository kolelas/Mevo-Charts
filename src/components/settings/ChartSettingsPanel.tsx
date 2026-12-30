/**
 * MEVO Charts — Chart Settings Side Panel
 * Non-blocking, searchable Chart-scoped settings menu organized around seven focused categories:
 *   1. Symbol
 *   2. Status Line
 *   3. Scales and Lines
 *   4. Canvas
 *   5. Trading
 *   6. Alerts
 *   7. Events
 *
 * Preserves live preview on the active chart while providing consistent
 * Back navigation, Reset, Cancel (revert snapshot), and OK behaviour.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignLeft,
  ArrowLeft,
  BarChart2,
  Bell,
  Calendar,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  Layers,
  Lock,
  Magnet,
  Maximize2,
  Minimize2,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Star,
  Trash2,
  TrendingUp,
  Upload,
  X,
} from 'lucide-react';
import {
  loadIndicatorDefaults,
  resetIndicatorDefault,
  saveIndicatorDefault,
  type IndicatorDefaultsMap,
} from '../../engine/indicatorDefaults';
import { perfDiagnostics, sharedIndicatorCache } from '../../engine/perfCache';
import {
  COMMON_TIMEZONES,
  DEFAULT_SESSION_CONFIG,
  isContinuousCryptoMarket,
} from '../../engine/sessions';
import { exportTemplatesJson, parseImportedTemplates } from '../../engine/templates';
import type {
  ChartAppearancePrefs,
  ChartConfig,
  ChartTemplateRecord,
  ChartType,
  CustomSessionDef,
  DrawingLineStyle,
  IndicatorConfig,
  LayoutCount,
  MagnetMode,
  MevoSettings,
  PriceScaleMode,
  ScaleConfig,
  SessionOverlayConfig,
  SnapTarget,
  SyncState,
  TimeAxisConfig,
} from '../../types/mevo';
import {
  searchChartSettings,
  type ChartSettingIndexEntry,
  type ChartSettingsCategoryId,
} from './chartSettingsIndex';
import {
  ScopeBadge,
  SettingsColorRow,
  SettingsRow,
  SettingsSearchBar,
  SettingsSection,
  SettingsToggle,
} from './SettingsPrimitives';

export type ChartSettingsCategory = ChartSettingsCategoryId;

export interface ChartSettingsSnapshot {
  chartId: string;
  type: ChartType;
  viewCount: number;
  logScale: boolean;
  autoScale: boolean;
  scaleMult?: number;
  showStructure?: boolean;
  showFootprint?: boolean;
  appearance?: Partial<ChartAppearancePrefs>;
  scaleConfig?: Partial<ScaleConfig>;
  timeAxisConfig?: Partial<TimeAxisConfig>;
  sessionConfig?: Partial<SessionOverlayConfig>;
}

function captureChartSnapshot(chart: ChartConfig): ChartSettingsSnapshot {
  return {
    chartId: chart.id,
    type: chart.type,
    viewCount: chart.viewCount,
    logScale: chart.logScale,
    autoScale: chart.autoScale,
    scaleMult: chart.scaleMult,
    showStructure: chart.showStructure,
    showFootprint: chart.showFootprint,
    appearance: chart.appearance ? { ...chart.appearance } : undefined,
    scaleConfig: chart.scaleConfig ? { ...chart.scaleConfig } : undefined,
    timeAxisConfig: chart.timeAxisConfig ? { ...chart.timeAxisConfig } : undefined,
    sessionConfig: chart.sessionConfig
      ? {
          ...chart.sessionConfig,
          customSessions: chart.sessionConfig.customSessions
            ? chart.sessionConfig.customSessions.map((cs) => ({ ...cs }))
            : undefined,
        }
      : undefined,
  };
}

export interface ChartSettingsPanelProps {
  chart: ChartConfig;
  globalSettings: MevoSettings;
  templates: ChartTemplateRecord[];
  /** When null/undefined, opens on the 7-category menu list. */
  initialCategory?: ChartSettingsCategory | null;
  initialIndicatorUid?: string | null;
  /** Optional anchor ID to highlight immediately when deep-linking into a category. */
  initialSettingId?: string | null;
  // Workspace / overlay live state
  layout: LayoutCount;
  isMaximized: boolean;
  sync: SyncState;
  showVP: boolean;
  showSessions: boolean;
  showDrawings: boolean;
  showEconomicEvents: boolean;
  magnetMode: MagnetMode;
  snapTargets: SnapTarget[];
  stayInDrawMode: boolean;
  // Live module counts for contextual summaries
  paperTradesCount?: number;
  chartAlertsCount?: number;
  chartAlertHistoryCount?: number;
  // Chart & config handlers
  onPatchChart: (patch: Partial<ChartConfig>) => void;
  onPatchAppearance: (patch: Partial<ChartAppearancePrefs>) => void;
  onResetChartAppearance: () => void;
  onPatchScale: (patch: Partial<ScaleConfig>) => void;
  onPatchTimeAxis: (patch: Partial<TimeAxisConfig>) => void;
  onPatchSessions: (patch: Partial<SessionOverlayConfig>) => void;
  onResetScale: () => void;
  onRestoreChartSnapshot?: (snapshot: ChartSettingsSnapshot) => void;
  onGoToDate: (ts: number) => void;
  onReturnToLatest: () => void;
  onStepRange: (dir: -1 | 1) => void;
  // Global/data shortcuts
  onUpdateDataPrefs: (patch: Partial<MevoSettings['data']>) => void;
  // Overlays & indicators
  onToggleVP: () => void;
  onToggleSessions: () => void;
  onToggleStructure: () => void;
  onToggleFootprint: () => void;
  onToggleIndicator: (uid: string) => void;
  onUpdateIndicator?: (uid: string, patch: Partial<IndicatorConfig>) => void;
  onRemoveIndicator: (uid: string) => void;
  onOpenIndicators: () => void;
  // Drawings
  onToggleShowDrawings: () => void;
  onToggleLockAllDrawings: () => void;
  onToggleStayInDraw: () => void;
  onSetMagnetMode: (mode: MagnetMode) => void;
  onToggleSnapTarget: (target: SnapTarget) => void;
  onOpenObjectTree: () => void;
  onClearDrawings: () => void;
  // Symbol & compare
  onOpenSymbolSearch: () => void;
  onOpenCompare: () => void;
  // Layout & sync
  onLayoutChange: (layout: LayoutCount) => void;
  onToggleMaximize: () => void;
  onDuplicateChart: () => void;
  onToggleSync: (key: keyof SyncState) => void;
  onOpenWorkspaces: () => void;
  // Templates
  onSaveTemplate: (name: string) => void;
  onApplyTemplate: (tpl: ChartTemplateRecord) => void;
  onRenameTemplate: (id: string, name: string) => void;
  onDuplicateTemplate: (id: string) => void;
  onDeleteTemplate: (id: string) => void;
  onSetDefaultTemplate: (id: string) => void;
  onImportTemplates: (tpls: ChartTemplateRecord[]) => void;
  onResetTemplates: () => void;
  // Cross-module links
  onOpenGlobalSettings: () => void;
  onOpenShortcuts: () => void;
  onOpenAlertsWorkspace?: () => void;
  onCreateAlert?: () => void;
  onOpenNotificationPrefs?: () => void;
  onOpenCalendar?: () => void;
  onOpenJournal?: () => void;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

const CHART_CATEGORIES: Array<{
  id: ChartSettingsCategory;
  label: string;
  desc: string;
  icon: React.FC<{ size?: number }>;
}> = [
  {
    id: 'symbol',
    label: 'Symbol',
    desc: 'Instrument, compare, candle style, wicks, precision & timezone',
    icon: BarChart2,
  },
  {
    id: 'statusLine',
    label: 'Status Line',
    desc: 'Chart title, OHLC readout, active indicators & templates',
    icon: AlignLeft,
  },
  {
    id: 'scales',
    label: 'Scales and Lines',
    desc: 'Price & time axes, auto-scale, margins, price lines & crosshair',
    icon: SlidersHorizontal,
  },
  {
    id: 'canvas',
    label: 'Canvas',
    desc: 'Background, grid, watermark, overlays, drawings, layout & cache',
    icon: Palette,
  },
  {
    id: 'trading',
    label: 'Trading',
    desc: 'Bid/ask lines, execution markers, paper trades & shortcuts',
    icon: TrendingUp,
  },
  {
    id: 'alerts',
    label: 'Alerts',
    desc: 'Alert price lines, trigger markers & notification preferences',
    icon: Bell,
  },
  {
    id: 'events',
    label: 'Events',
    desc: 'Economic release pins, session windows, key levels & calendar',
    icon: Calendar,
  },
];

const SNAP_TARGET_LIST: Array<{ id: SnapTarget; label: string }> = [
  { id: 'ohlc', label: 'OHLC Values' },
  { id: 'hl', label: 'High / Low' },
  { id: 'oc', label: 'Open / Close' },
  { id: 'nearest', label: 'Nearest Price' },
  { id: 'anchors', label: 'Drawing Anchors' },
];

export const ChartSettingsPanel: React.FC<ChartSettingsPanelProps> = ({
  chart,
  globalSettings,
  templates,
  initialCategory = null,
  initialIndicatorUid = null,
  initialSettingId = null,
  layout,
  isMaximized,
  sync,
  showVP,
  showSessions,
  showDrawings,
  showEconomicEvents,
  magnetMode,
  snapTargets,
  stayInDrawMode,
  paperTradesCount = 0,
  chartAlertsCount = 0,
  chartAlertHistoryCount = 0,
  onPatchChart,
  onPatchAppearance,
  onResetChartAppearance,
  onPatchScale,
  onPatchTimeAxis,
  onPatchSessions,
  onResetScale,
  onRestoreChartSnapshot,
  onGoToDate,
  onReturnToLatest,
  onStepRange,
  onUpdateDataPrefs,
  onToggleVP,
  onToggleSessions,
  onToggleStructure,
  onToggleFootprint,
  onToggleIndicator,
  onUpdateIndicator,
  onRemoveIndicator,
  onOpenIndicators,
  onToggleShowDrawings,
  onToggleLockAllDrawings,
  onToggleStayInDraw,
  onSetMagnetMode,
  onToggleSnapTarget,
  onOpenObjectTree,
  onClearDrawings,
  onOpenSymbolSearch,
  onOpenCompare,
  onLayoutChange,
  onToggleMaximize,
  onDuplicateChart,
  onToggleSync,
  onOpenWorkspaces,
  onSaveTemplate,
  onApplyTemplate,
  onRenameTemplate,
  onDuplicateTemplate,
  onDeleteTemplate,
  onSetDefaultTemplate,
  onImportTemplates,
  onResetTemplates,
  onOpenGlobalSettings,
  onOpenShortcuts,
  onOpenAlertsWorkspace,
  onCreateAlert,
  onOpenNotificationPrefs,
  onOpenCalendar,
  onOpenJournal,
  onClose,
  onNotify,
}) => {
  const [activeCat, setActiveCat] = useState<ChartSettingsCategory | null>(
    initialIndicatorUid ? 'statusLine' : (initialCategory ?? null)
  );
  const [query, setQuery] = useState('');
  const [activeSearchIdx, setActiveSearchIdx] = useState(0);
  const [highlightedSettingId, setHighlightedSettingId] = useState<string | null>(initialSettingId);
  const [editingIndicatorUid, setEditingIndicatorUid] = useState<string | null>(initialIndicatorUid);
  const [indDefaults, setIndDefaults] = useState<IndicatorDefaultsMap>(() => loadIndicatorDefaults());
  const contentRef = useRef<HTMLDivElement | null>(null);
  const menuListRef = useRef<HTMLDivElement | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const snapshotRef = useRef<ChartSettingsSnapshot>(captureChartSnapshot(chart));

  const [dateInput, setDateInput] = useState('');
  const [tplName, setTplName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renamingText, setRenamingText] = useState('');
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [confirmClearDrawings, setConfirmClearDrawings] = useState(false);
  const [csName, setCsName] = useState('');
  const [csStart, setCsStart] = useState('08:00');
  const [csEnd, setCsEnd] = useState('12:00');
  const [csColor, setCsColor] = useState('#A78BFA');
  const [perfNonce, setPerfNonce] = useState(0);

  // Capture a clean rollback snapshot whenever the user switches to a different chart pane
  useEffect(() => {
    if (snapshotRef.current.chartId !== chart.id) {
      snapshotRef.current = captureChartSnapshot(chart);
    }
  }, [chart]);

  useEffect(() => {
    setActiveCat(initialIndicatorUid ? 'statusLine' : (initialCategory ?? null));
  }, [initialCategory, initialIndicatorUid]);

  useEffect(() => {
    if (initialIndicatorUid) {
      setActiveCat('statusLine');
      setEditingIndicatorUid(initialIndicatorUid);
    }
  }, [initialIndicatorUid]);

  useEffect(() => {
    if (!initialSettingId) return;
    setHighlightedSettingId(initialSettingId);
    if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const el = contentRef.current?.querySelector(`[data-setting-id="${initialSettingId}"]`);
        if (el && 'scrollIntoView' in el) {
          (el as HTMLElement).scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      });
    });
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedSettingId(null);
      highlightTimerRef.current = null;
    }, 2600);
  }, [initialSettingId]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
    };
  }, []);

  const gApp = globalSettings.appearance;
  const app = chart.appearance || {};
  const effApp = { ...gApp, ...app };
  const scale = chart.scaleConfig || {};
  const time = chart.timeAxisConfig || {};
  const sess: SessionOverlayConfig = { ...DEFAULT_SESSION_CONFIG, ...(chart.sessionConfig || {}) };
  const isCrypto = isContinuousCryptoMarket(chart.marketType);
  const allLocked = chart.drawings.length > 0 && chart.drawings.every((d) => d.locked);

  // Effective per-chart event pin visibility (Chart override ?? Workspace default)
  const hasEventsOverride = typeof app.showEconomicEvents === 'boolean';
  const effectiveShowEvents = hasEventsOverride ? Boolean(app.showEconomicEvents) : showEconomicEvents;

  const trimmedQuery = query.trim();
  const settingMatches = useMemo(
    () => (trimmedQuery ? searchChartSettings(trimmedQuery) : []),
    [trimmedQuery]
  );

  const jumpToSetting = useCallback(
    (entry: ChartSettingIndexEntry) => {
      setActiveCat(entry.category);
      setQuery('');
      setActiveSearchIdx(0);
      const primaryId = entry.id;
      const fallbackId = entry.fallbackSettingId;
      setHighlightedSettingId(primaryId);
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          const container = contentRef.current;
          if (!container) return;
          let target = container.querySelector(`[data-setting-id="${primaryId}"]`);
          if (!target && fallbackId) {
            target = container.querySelector(`[data-setting-id="${fallbackId}"]`);
            if (target) {
              setHighlightedSettingId(fallbackId);
              onNotify?.(`Enable the parent option first to reveal "${entry.label}"`);
            }
          }
          if (target && 'scrollIntoView' in target) {
            (target as HTMLElement).scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        });
      });
      highlightTimerRef.current = window.setTimeout(() => {
        setHighlightedSettingId(null);
        highlightTimerRef.current = null;
      }, 2600);
    },
    [onNotify]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (trimmedQuery) {
          setQuery('');
          setActiveSearchIdx(0);
          return;
        }
        if (activeCat !== null) {
          setActiveCat(null);
          return;
        }
        onClose();
        return;
      }
      if (trimmedQuery && settingMatches.length > 0) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setActiveSearchIdx((i) => (i + 1) % settingMatches.length);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          setActiveSearchIdx((i) => (i - 1 + settingMatches.length) % settingMatches.length);
        } else if (e.key === 'Enter' && (e.target as HTMLElement)?.tagName === 'INPUT') {
          e.preventDefault();
          const chosen = settingMatches[activeSearchIdx] || settingMatches[0];
          if (chosen) jumpToSetting(chosen);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeCat, trimmedQuery, settingMatches, activeSearchIdx, onClose, jumpToSetting]);

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const buttons = menuListRef.current?.querySelectorAll<HTMLButtonElement>('[data-menu-cat]');
    if (!buttons || buttons.length === 0) return;
    const list = Array.from(buttons);
    const idx = list.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      list[(idx + 1 + list.length) % list.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      list[(idx - 1 + list.length) % list.length]?.focus();
    }
  };

  const sectionHighlightStyle = (id: string): React.CSSProperties | undefined =>
    highlightedSettingId === id
      ? {
          borderRadius: 4,
          background: 'rgba(139, 92, 246, 0.12)',
          boxShadow: 'inset 2px 0 0 rgba(167, 139, 250, 0.9)',
          padding: '2px 6px',
          margin: '0 -6px',
          transition: 'background 0.25s ease, box-shadow 0.25s ease',
        }
      : undefined;

  const perfSnap = useMemo(() => {
    void perfNonce;
    return perfDiagnostics.getSnapshot();
  }, [perfNonce]);

  const activeChartPerf = perfSnap.charts[chart.id];

  const addCustomSession = () => {
    const name = csName.trim();
    if (!name) return;
    const [sh, sm] = csStart.split(':').map((n) => Number(n) || 0);
    const [eh, em] = csEnd.split(':').map((n) => Number(n) || 0);
    const def: CustomSessionDef = {
      id: `cs_${Date.now().toString(36)}`,
      name,
      startHour: sh,
      startMinute: sm,
      endHour: eh,
      endMinute: em,
      timezone: time.timezone || 'UTC',
      color: csColor,
      enabled: true,
    };
    onPatchSessions({ customSessions: [...(sess.customSessions || []), def] });
    setCsName('');
  };

  const handleExportTemplates = () => {
    const json = exportTemplatesJson(templates);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mevo-chart-templates.json';
    a.click();
    URL.revokeObjectURL(url);
    onNotify?.('Exported chart templates JSON');
  };

  const handleImportSubmit = () => {
    const parsed = parseImportedTemplates(importText);
    if (!parsed.ok) {
      setImportError(parsed.error || 'Invalid JSON template file.');
      return;
    }
    setImportError(null);
    onImportTemplates(parsed.templates);
    setImportText('');
    setShowImport(false);
    onNotify?.(`Imported ${parsed.templates.length} template(s)`);
  };

  const handleCancel = () => {
    if (onRestoreChartSnapshot) {
      onRestoreChartSnapshot(snapshotRef.current);
      onNotify?.(`Reverted chart settings changes for ${chart.symbol}`);
    }
    onClose();
  };

  const handleApplyOk = () => {
    snapshotRef.current = captureChartSnapshot(chart);
    onClose();
  };

  const handleReset = () => {
    if (activeCat === 'symbol') {
      onPatchAppearance({
        candleOpacity: undefined,
        bullColor: undefined,
        bearColor: undefined,
        wickUpColor: undefined,
        wickDownColor: undefined,
        borderUpColor: undefined,
        borderDownColor: undefined,
        priceDecimalsMode: undefined,
      });
      onPatchTimeAxis({ timezone: 'UTC' });
      onNotify?.('Reset Symbol overrides to inherited defaults');
    } else if (activeCat === 'statusLine') {
      onPatchAppearance({ showTitle: undefined, showStatusLine: undefined });
      onNotify?.('Reset Status Line visibility overrides to defaults');
    } else if (activeCat === 'scales') {
      onResetScale();
      onPatchTimeAxis({ showTimeAxis: true, rightMarginBars: 10, barSpacingPx: null });
      onPatchAppearance({
        showLastPriceLine: undefined,
        showLastPriceLabel: undefined,
        showPrevCloseLine: undefined,
        crosshairStyle: undefined,
        crosshairColor: undefined,
      });
      onNotify?.('Reset Scales & Lines overrides to inherited defaults');
    } else if (activeCat === 'canvas') {
      onPatchAppearance({
        bgColor: undefined,
        bgColorIsCustom: false,
        showGrid: undefined,
        gridStyle: undefined,
        showWatermark: undefined,
        watermarkText: undefined,
      });
      onNotify?.('Reset Canvas overrides to Global Defaults');
    } else if (activeCat === 'trading') {
      onPatchAppearance({ showBidAskLines: undefined, showMarkers: undefined });
      onNotify?.('Reset Trading display overrides to Global Defaults');
    } else if (activeCat === 'alerts') {
      onPatchAppearance({ showAlertLines: undefined, showAlertMarkers: undefined });
      onNotify?.('Reset chart alert overlay overrides (alert definitions unchanged)');
    } else if (activeCat === 'events') {
      onPatchAppearance({ showEconomicEvents: undefined });
      onPatchSessions({ ...DEFAULT_SESSION_CONFIG, customSessions: [] });
      onNotify?.('Reset Events & Sessions overrides to inherited defaults');
    } else {
      // Category menu root: reset chart appearance & scale overrides cleanly
      onResetChartAppearance();
      onResetScale();
      onPatchTimeAxis({ timezone: 'UTC', showTimeAxis: true, rightMarginBars: 10, barSpacingPx: null });
      onPatchSessions({ ...DEFAULT_SESSION_CONFIG, customSessions: [] });
      onNotify?.(`Reset chart overrides for ${chart.symbol} to inherited defaults`);
    }
  };

  const activeMeta = activeCat ? CHART_CATEGORIES.find((c) => c.id === activeCat) || null : null;
  const ActiveIcon = activeMeta?.icon;

  return (
    <aside
      className="mevo-chart-settings-panel"
      role="dialog"
      aria-label="Chart Settings"
      style={{
        position: 'fixed',
        top: 'calc(var(--topbar-h) + var(--subbar-h))',
        right: 0,
        bottom: 0,
        width: 'min(392px, 95vw)',
        zIndex: 60,
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--surface-modal)',
        backdropFilter: 'var(--glass-blur-heavy)',
        WebkitBackdropFilter: 'var(--glass-blur-heavy)',
        borderLeft: '1px solid var(--border-strong)',
        boxShadow: 'inset 1px 0 0 rgba(255, 255, 255, 0.1), -18px 0 48px rgba(0, 0, 0, 0.68)',
        color: 'var(--text-primary)',
      }}
    >
      {/* Top Header */}
      <div
        style={{
          padding: '12px 16px',
          borderBottom: '1px solid var(--border)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          background: 'linear-gradient(180deg, rgba(255, 255, 255, 0.05) 0%, transparent 100%)',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          {activeCat !== null && !trimmedQuery ? (
            <button
              type="button"
              onClick={() => setActiveCat(null)}
              aria-label="Back to chart settings categories"
              title="Back to categories (Esc)"
              style={{
                padding: '4px 8px',
                borderRadius: 4,
                border: 'none',
                background: 'rgba(139, 92, 246, 0.14)',
                color: '#C4B5FD',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 11.5,
                flexShrink: 0,
              }}
            >
              <ArrowLeft size={13} />
            </button>
          ) : (
            <Settings size={15} style={{ color: '#A78BFA', flexShrink: 0 }} />
          )}
          <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {ActiveIcon && !trimmedQuery && <ActiveIcon size={13} />}
              <span style={{ fontSize: 14, fontWeight: 600, letterSpacing: '-0.01em' }}>
                {activeMeta && !trimmedQuery ? activeMeta.label : 'Chart Settings'}
              </span>
              <ScopeBadge scope="chart" label="Chart" />
            </div>
            <span className="mono muted truncate" style={{ fontSize: 11 }}>
              {chart.symbol} · {chart.tf.toUpperCase()} · {(chart.marketType || 'spot').toUpperCase()}
            </span>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <button
            type="button"
            onClick={onOpenGlobalSettings}
            title="Open Global Application Settings"
            style={{ fontSize: 11.5, padding: '3px 8px', border: 'none', background: 'rgba(255,255,255,0.06)', color: 'var(--text-secondary)' }}
          >
            Global
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Chart Settings"
            title="Close"
            style={{ padding: 4, color: 'var(--text-muted)' }}
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* Search Bar */}
      <div
        style={{
          padding: '8px 16px',
          borderBottom: '1px solid var(--border)',
          flexShrink: 0,
        }}
      >
        <SettingsSearchBar
          value={query}
          onChange={(val) => {
            setQuery(val);
            setActiveSearchIdx(0);
          }}
          placeholder="Search settings (symbol, scale, grid, alerts, events…)"
        />
      </div>

      {/* Body */}
      <div
        ref={contentRef}
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {trimmedQuery ? (
          /* SEARCH RESULTS */
          <div style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
              <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                Results ({settingMatches.length})
              </span>
              <button
                type="button"
                onClick={() => setQuery('')}
                style={{ fontSize: 11, padding: '2px 8px', border: 'none', background: 'rgba(255,255,255,0.06)' }}
              >
                Clear
              </button>
            </div>
            {settingMatches.length === 0 ? (
              <div
                style={{
                  padding: '24px 12px',
                  textAlign: 'center',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  alignItems: 'center',
                  borderTop: '1px solid var(--border)',
                  borderBottom: '1px solid var(--border)',
                }}
              >
                <span style={{ fontSize: 12.5, color: 'var(--text-primary)' }}>
                  No settings match &ldquo;{trimmedQuery}&rdquo;.
                </span>
                <span className="muted" style={{ fontSize: 11.5, lineHeight: 1.45 }}>
                  Try symbol, wick, status, scale, grid, bid, alert, or events.
                </span>
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  style={{ fontSize: 11.5, padding: '4px 12px', border: 'none', background: 'rgba(255,255,255,0.08)' }}
                >
                  Clear Search
                </button>
              </div>
            ) : (
              settingMatches.map((entry, i) => {
                const isActive = i === activeSearchIdx;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onMouseEnter={() => setActiveSearchIdx(i)}
                    onClick={() => jumpToSetting(entry)}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      padding: '8px',
                      border: 'none',
                      borderBottom: '1px solid var(--border)',
                      borderRadius: 0,
                      background: isActive ? 'rgba(139, 92, 246, 0.1)' : 'transparent',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'flex-start',
                      gap: 4,
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: 8 }}>
                      <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-primary)' }}>
                        {entry.label}
                      </span>
                      <ScopeBadge scope={entry.scope} label={entry.scopeLabel} />
                    </div>
                    <span className="muted" style={{ fontSize: 11.5, lineHeight: 1.4 }}>
                      {entry.desc}
                    </span>
                    <span style={{ fontSize: 11, color: '#C4B5FD' }}>
                      {entry.categoryLabel} →
                    </span>
                  </button>
                );
              })
            )}
          </div>
        ) : activeCat === null ? (
          /* 7-CATEGORY MENU VIEW */
          <div
            ref={menuListRef}
            role="menu"
            aria-label="Chart settings categories"
            onKeyDown={handleMenuKeyDown}
            style={{ display: 'flex', flexDirection: 'column' }}
          >
            {CHART_CATEGORIES.map((c) => {
              const Icon = c.icon;
              return (
                <button
                  key={c.id}
                  type="button"
                  role="menuitem"
                  data-menu-cat={c.id}
                  onClick={() => setActiveCat(c.id)}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '13px 14px',
                    border: 'none',
                    borderBottom: '1px solid var(--border)',
                    borderRadius: 0,
                    background: 'transparent',
                    textAlign: 'left',
                    cursor: 'pointer',
                    transition: 'background 0.14s ease',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = 'rgba(139, 92, 246, 0.08)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = 'transparent';
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 11, minWidth: 0 }}>
                    <span
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: 6,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: '#C4B5FD',
                        background: 'rgba(139, 92, 246, 0.1)',
                        flexShrink: 0,
                      }}
                    >
                      <Icon size={15} />
                    </span>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                      <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
                        {c.label}
                      </span>
                      <span className="muted truncate" style={{ fontSize: 11.5 }}>
                        {c.desc}
                      </span>
                    </div>
                  </div>
                  <ChevronRight size={15} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                </button>
              );
            })}
            <div style={{ padding: '12px 16px', fontSize: 11.5, lineHeight: 1.5, color: 'var(--text-muted)' }}>
              Changes preview live on <span className="mono" style={{ color: 'var(--text-secondary)' }}>{chart.symbol}</span> and override Global/Workspace defaults explicitly. Use <strong style={{ color: 'var(--text-secondary)' }}>Cancel</strong> to revert or <strong style={{ color: 'var(--text-secondary)' }}>OK</strong> to keep.
            </div>
          </div>
        ) : (
          /* FOCUSED SUBMENU CONTENT */
          <div style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 16 }}>
            {/* 1. SYMBOL */}
            {activeCat === 'symbol' && (
              <>
                <div data-setting-id="symbol.instrument" style={sectionHighlightStyle('symbol.instrument')}>
                  <SettingsSection title="Instrument" scope="chart" scopeLabel="This Chart">
                    <div className="kv-grid" style={{ gridTemplateColumns: '1fr' }}>
                      <div className="kv">
                        <span>Symbol</span>
                        <span className="mono">{chart.symbol}</span>
                      </div>
                      <div className="kv">
                        <span>Market</span>
                        <span className="mono">{(chart.marketType || 'spot').toUpperCase()}</span>
                      </div>
                      <div className="kv">
                        <span>Provider</span>
                        <span className="mono">{chart.providerId || 'default'}</span>
                      </div>
                      <div className="kv">
                        <span>Series / Contract</span>
                        <span className="mono">
                          {(chart.seriesType || 'kline').toUpperCase()} · {chart.contractType || 'PERPETUAL'}
                        </span>
                      </div>
                      <div
                        className="kv"
                        data-setting-id="symbol.compare"
                        style={sectionHighlightStyle('symbol.compare')}
                      >
                        <span>Compare Overlay</span>
                        <span className="mono">{chart.compareSym || 'None'}</span>
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                      <button
                        type="button"
                        className="btn-insert"
                        style={{ flex: 1, justifyContent: 'center' }}
                        onClick={onOpenSymbolSearch}
                      >
                        Change Symbol…
                      </button>
                      <button
                        type="button"
                        style={{ flex: 1, justifyContent: 'center', border: 'none', background: 'rgba(255,255,255,0.07)' }}
                        onClick={onOpenCompare}
                      >
                        Compare Overlay
                      </button>
                    </div>
                  </SettingsSection>
                </div>

                <SettingsSection
                  title="Series Style & Colors"
                  subtitle="Per-chart overrides supersede Global Appearance Defaults"
                  scope="chart"
                  scopeLabel="This Chart"
                >
                  <SettingsRow
                    label="Chart Type"
                    settingId="symbol.chartType"
                    highlighted={highlightedSettingId === 'symbol.chartType'}
                  >
                    <select
                      value={chart.type}
                      onChange={(e) => onPatchChart({ type: e.target.value as ChartType })}
                      aria-label="Chart Type"
                    >
                      <option value="candle">Candlesticks</option>
                      <option value="heikin">Heikin-Ashi</option>
                      <option value="bar">OHLC Bars</option>
                      <option value="line">Line</option>
                      <option value="area">Area</option>
                    </select>
                  </SettingsRow>
                  <SettingsRow
                    label={`Candle Opacity (${Math.round((effApp.candleOpacity ?? 1) * 100)}%)`}
                    settingId="symbol.candleOpacity"
                    highlighted={highlightedSettingId === 'symbol.candleOpacity'}
                  >
                    <input
                      type="range"
                      min={0.2}
                      max={1}
                      step={0.05}
                      value={effApp.candleOpacity ?? 1}
                      aria-label="Candle Opacity"
                      onChange={(e) => onPatchAppearance({ candleOpacity: Number(e.target.value) })}
                      style={{ width: 92 }}
                    />
                  </SettingsRow>
                  <SettingsColorRow
                    label="Bullish / Up Color"
                    settingId="symbol.bullColor"
                    highlighted={highlightedSettingId === 'symbol.bullColor'}
                    value={effApp.bullColor}
                    onChange={(v) => onPatchAppearance({ bullColor: v })}
                    onReset={app.bullColor ? () => onPatchAppearance({ bullColor: undefined }) : undefined}
                  />
                  <SettingsColorRow
                    label="Bearish / Down Color"
                    settingId="symbol.bearColor"
                    highlighted={highlightedSettingId === 'symbol.bearColor'}
                    value={effApp.bearColor}
                    onChange={(v) => onPatchAppearance({ bearColor: v })}
                    onReset={app.bearColor ? () => onPatchAppearance({ bearColor: undefined }) : undefined}
                  />
                </SettingsSection>

                <div data-setting-id="symbol.wickColors" style={sectionHighlightStyle('symbol.wickColors')}>
                  <SettingsSection title="Wick & Border Colors" scope="chart" scopeLabel="This Chart">
                    <SettingsColorRow
                      label="Up Wick Color"
                      value={app.wickUpColor || effApp.bullColor}
                      onChange={(v) => onPatchAppearance({ wickUpColor: v })}
                      onReset={app.wickUpColor ? () => onPatchAppearance({ wickUpColor: undefined }) : undefined}
                    />
                    <SettingsColorRow
                      label="Down Wick Color"
                      value={app.wickDownColor || effApp.bearColor}
                      onChange={(v) => onPatchAppearance({ wickDownColor: v })}
                      onReset={app.wickDownColor ? () => onPatchAppearance({ wickDownColor: undefined }) : undefined}
                    />
                    <SettingsColorRow
                      label="Up Border Color"
                      value={app.borderUpColor || effApp.bullColor}
                      onChange={(v) => onPatchAppearance({ borderUpColor: v })}
                      onReset={app.borderUpColor ? () => onPatchAppearance({ borderUpColor: undefined }) : undefined}
                    />
                    <SettingsColorRow
                      label="Down Border Color"
                      value={app.borderDownColor || effApp.bearColor}
                      onChange={(v) => onPatchAppearance({ borderDownColor: v })}
                      onReset={app.borderDownColor ? () => onPatchAppearance({ borderDownColor: undefined }) : undefined}
                    />
                  </SettingsSection>
                </div>

                <SettingsSection title="Precision & Timezone" scope="chart" scopeLabel="This Chart">
                  <SettingsRow
                    label="Price Decimal Precision"
                    settingId="symbol.decimals"
                    highlighted={highlightedSettingId === 'symbol.decimals'}
                  >
                    <select
                      value={effApp.priceDecimalsMode}
                      aria-label="Price Decimal Precision"
                      onChange={(e) =>
                        onPatchAppearance({
                          priceDecimalsMode: e.target.value as ChartAppearancePrefs['priceDecimalsMode'],
                        })
                      }
                    >
                      <option value="auto">Auto (Tick)</option>
                      <option value="fixed2">Fixed 2</option>
                      <option value="fixed4">Fixed 4</option>
                      <option value="fixed6">Fixed 6</option>
                    </select>
                  </SettingsRow>
                  <SettingsRow
                    label="Display Timezone"
                    desc="DST-safe IANA timezone formatting"
                    settingId="symbol.timezone"
                    highlighted={highlightedSettingId === 'symbol.timezone'}
                  >
                    <select
                      value={time.timezone || 'UTC'}
                      aria-label="Chart Display Timezone"
                      onChange={(e) => onPatchTimeAxis({ timezone: e.target.value })}
                      style={{ maxWidth: 148 }}
                    >
                      {COMMON_TIMEZONES.map((tz) => (
                        <option key={tz.value} value={tz.value}>
                          {tz.label}
                        </option>
                      ))}
                    </select>
                  </SettingsRow>
                </SettingsSection>

                <div data-setting-id="symbol.resamplingLabel" style={sectionHighlightStyle('symbol.resamplingLabel')}>
                  <SettingsSection title="Resampling Context" scope="global">
                    <SettingsRow
                      label="Show RESAMPLED Badge"
                      desc="Labels non-native derived timeframes in the chart header"
                    >
                      <SettingsToggle
                        label="Show RESAMPLED Badge"
                        checked={globalSettings.data.preferredResamplingLabel}
                        onChange={(next) => onUpdateDataPrefs({ preferredResamplingLabel: next })}
                      />
                    </SettingsRow>
                  </SettingsSection>
                </div>
              </>
            )}

            {/* 2. STATUS LINE */}
            {activeCat === 'statusLine' && (
              <>
                <SettingsSection title="Header Visibility" scope="chart" scopeLabel="This Chart">
                  <SettingsRow
                    label="Show Chart Title"
                    desc="Symbol, market venue, timeframe, and timezone"
                    settingId="statusLine.title"
                    highlighted={highlightedSettingId === 'statusLine.title'}
                  >
                    <SettingsToggle
                      label="Show Chart Title"
                      checked={effApp.showTitle !== false}
                      onChange={(next) => onPatchAppearance({ showTitle: next })}
                    />
                  </SettingsRow>
                  <SettingsRow
                    label="Show OHLC Status Line"
                    desc="Live OHLC bar values and quote readout"
                    settingId="statusLine.ohlc"
                    highlighted={highlightedSettingId === 'statusLine.ohlc'}
                  >
                    <SettingsToggle
                      label="Show OHLC Status Line"
                      checked={effApp.showStatusLine !== false}
                      onChange={(next) => onPatchAppearance({ showStatusLine: next })}
                    />
                  </SettingsRow>
                </SettingsSection>

                <div data-setting-id="statusLine.indicators" style={sectionHighlightStyle('statusLine.indicators')}>
                  <SettingsSection
                    title={`Active Indicators (${chart.indicators.length})`}
                    subtitle="Instance settings are Object-scoped; Save as Default updates new instances only"
                    scope="object"
                    scopeLabel="Indicators"
                  >
                    {chart.indicators.length === 0 ? (
                      <div className="muted" style={{ fontSize: 11.5, padding: '4px 0' }}>
                        No indicators attached to this chart.
                      </div>
                    ) : (
                      chart.indicators.map((ind) => {
                        const isEditing = editingIndicatorUid === ind.uid;
                        return (
                          <div
                            key={ind.uid}
                            style={{
                              borderBottom: '1px solid rgba(255,255,255,0.05)',
                              padding: '6px 0',
                            }}
                          >
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 6,
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                                <span
                                  style={{
                                    width: 8,
                                    height: 8,
                                    borderRadius: 2,
                                    background: ind.color,
                                    flexShrink: 0,
                                  }}
                                />
                                <span className="mono truncate" style={{ fontSize: 11.5 }}>
                                  {ind.scriptName || ind.id.toUpperCase()}
                                  {ind.period > 0 ? ` (${ind.period})` : ''}
                                </span>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                                {onUpdateIndicator && (
                                  <button
                                    type="button"
                                    className={isEditing ? 'active' : ''}
                                    aria-label={`Configure ${ind.scriptName || ind.id}`}
                                    title="Configure indicator"
                                    onClick={() => setEditingIndicatorUid(isEditing ? null : ind.uid)}
                                    style={{ padding: 3 }}
                                  >
                                    <Settings size={11} />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  aria-label={ind.visible ? 'Hide indicator' : 'Show indicator'}
                                  onClick={() => onToggleIndicator(ind.uid)}
                                  style={{ padding: 3 }}
                                >
                                  {ind.visible ? <Eye size={11} /> : <EyeOff size={11} />}
                                </button>
                                <button
                                  type="button"
                                  aria-label="Remove indicator"
                                  onClick={() => onRemoveIndicator(ind.uid)}
                                  style={{ padding: 3, color: 'var(--bear)' }}
                                >
                                  <Trash2 size={11} />
                                </button>
                              </div>
                            </div>
                            {isEditing && onUpdateIndicator && (
                              <div
                                style={{
                                  marginTop: 6,
                                  padding: '8px',
                                  borderRadius: 4,
                                  background: 'rgba(6, 9, 15, 0.72)',
                                  border: 'none',
                                  boxShadow: 'var(--glass-specular-soft)',
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: 8,
                                  fontSize: 11,
                                }}
                              >
                                <div
                                  style={{
                                    display: 'grid',
                                    gridTemplateColumns: ind.period > 0 ? '1fr 1fr 1fr' : '1fr 1fr',
                                    gap: 6,
                                  }}
                                >
                                  {ind.period > 0 && (
                                    <label className="muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                      Period
                                      <input
                                        type="number"
                                        min={1}
                                        max={500}
                                        value={ind.period}
                                        onChange={(e) => {
                                          const nextP = Math.max(1, Math.min(500, Math.round(Number(e.target.value) || 1)));
                                          onUpdateIndicator(ind.uid, { period: nextP });
                                        }}
                                        style={{ fontSize: 11.5, padding: '3px 6px' }}
                                      />
                                    </label>
                                  )}
                                  <label className="muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                    Width
                                    <select
                                      value={ind.width}
                                      onChange={(e) => onUpdateIndicator(ind.uid, { width: Number(e.target.value) })}
                                      style={{ fontSize: 11.5, padding: '3px 6px' }}
                                    >
                                      {[1, 1.5, 2, 2.5, 3, 4].map((w) => (
                                        <option key={w} value={w}>{w}px</option>
                                      ))}
                                    </select>
                                  </label>
                                  <label className="muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                    Color
                                    <input
                                      type="color"
                                      value={ind.color}
                                      onChange={(e) => onUpdateIndicator(ind.uid, { color: e.target.value })}
                                      style={{ width: '100%', height: 24, padding: 0, border: 'none', borderRadius: 3 }}
                                    />
                                  </label>
                                </div>
                                {ind.kind !== 'mevo-script' && (
                                  <div
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'space-between',
                                      gap: 6,
                                      paddingTop: 6,
                                      borderTop: '1px solid var(--border)',
                                    }}
                                  >
                                    <button
                                      type="button"
                                      title="Saves period, width, and color as the Module default for future instances"
                                      onClick={() => {
                                        const nextMap = saveIndicatorDefault(ind.id, {
                                          ...(ind.period > 0 ? { period: ind.period } : {}),
                                          color: ind.color,
                                          width: ind.width,
                                        });
                                        setIndDefaults(nextMap);
                                        onNotify?.(`Saved ${ind.id.toUpperCase()} module default for newly added indicators`);
                                      }}
                                      style={{ fontSize: 11, padding: '3px 8px', border: 'none', background: 'rgba(255,255,255,0.06)' }}
                                    >
                                      Save as Default (Module)
                                    </button>
                                    {indDefaults[ind.id] && (
                                      <button
                                        type="button"
                                        title="Clears saved module default for future instances of this indicator"
                                        onClick={() => {
                                          setIndDefaults(resetIndicatorDefault(ind.id));
                                          onNotify?.(`Reset ${ind.id.toUpperCase()} module default`);
                                        }}
                                        style={{ fontSize: 11, padding: '3px 8px', color: 'var(--text-muted)' }}
                                      >
                                        Clear Default
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                    <button
                      type="button"
                      className="btn-insert"
                      style={{ width: '100%', justifyContent: 'center', marginTop: 6 }}
                      onClick={onOpenIndicators}
                    >
                      Open Indicator Library…
                    </button>
                  </SettingsSection>
                </div>

                <div data-setting-id="statusLine.templates" style={sectionHighlightStyle('statusLine.templates')}>
                  <SettingsSection title="Chart Templates" scope="module" scopeLabel="Templates">
                    <div style={{ display: 'flex', gap: 4, marginBottom: 6 }}>
                      <input
                        type="text"
                        value={tplName}
                        onChange={(e) => setTplName(e.target.value)}
                        placeholder="Save current chart as template…"
                        style={{ flex: 1, minWidth: 0 }}
                      />
                      <button
                        type="button"
                        style={{ border: 'none', background: 'rgba(255,255,255,0.08)' }}
                        onClick={() => {
                          const n = tplName.trim();
                          if (!n) return;
                          onSaveTemplate(n);
                          setTplName('');
                        }}
                      >
                        Save
                      </button>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      {templates.map((tpl) => (
                        <div
                          key={tpl.id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 4,
                            padding: '4px 0',
                            borderBottom: '1px solid rgba(255,255,255,0.04)',
                          }}
                        >
                          {renamingId === tpl.id ? (
                            <div style={{ display: 'flex', gap: 4, flex: 1 }}>
                              <input
                                type="text"
                                value={renamingText}
                                onChange={(e) => setRenamingText(e.target.value)}
                                style={{ flex: 1, minWidth: 0 }}
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  if (renamingText.trim()) onRenameTemplate(tpl.id, renamingText.trim());
                                  setRenamingId(null);
                                }}
                              >
                                OK
                              </button>
                            </div>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => onApplyTemplate(tpl)}
                                style={{ flex: 1, justifyContent: 'flex-start', padding: '1px 2px', minWidth: 0 }}
                              >
                                <span className="truncate">{tpl.name}</span>
                              </button>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0 }}>
                                <button
                                  type="button"
                                  title="Set default template"
                                  onClick={() => onSetDefaultTemplate(tpl.id)}
                                  style={{ padding: 2, color: tpl.isDefault ? 'var(--brass-bright)' : 'var(--text-muted)' }}
                                >
                                  <Star size={10} />
                                </button>
                                <button
                                  type="button"
                                  title="Rename"
                                  onClick={() => {
                                    setRenamingId(tpl.id);
                                    setRenamingText(tpl.name);
                                  }}
                                  style={{ padding: '2px 5px', fontSize: 11 }}
                                >
                                  Ren
                                </button>
                                <button
                                  type="button"
                                  title="Duplicate"
                                  onClick={() => onDuplicateTemplate(tpl.id)}
                                  style={{ padding: '2px 5px', fontSize: 11 }}
                                >
                                  Dup
                                </button>
                                <button
                                  type="button"
                                  title="Delete"
                                  onClick={() => onDeleteTemplate(tpl.id)}
                                  style={{ padding: 2, color: 'var(--bear)' }}
                                >
                                  <Trash2 size={11} />
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      ))}
                    </div>
                    <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                      <button type="button" onClick={handleExportTemplates} style={{ border: 'none', background: 'rgba(255,255,255,0.06)', fontSize: 11, padding: '3px 8px' }}>
                        <Download size={11} /> Export
                      </button>
                      <button type="button" onClick={() => setShowImport((v) => !v)} style={{ border: 'none', background: 'rgba(255,255,255,0.06)', fontSize: 11, padding: '3px 8px' }}>
                        <Upload size={11} /> Import
                      </button>
                      <button type="button" onClick={onResetTemplates} style={{ border: 'none', background: 'rgba(255,255,255,0.06)', fontSize: 11, padding: '3px 8px' }}>
                        <RotateCcw size={11} /> Reset
                      </button>
                    </div>
                    {showImport && (
                      <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <textarea
                          rows={3}
                          value={importText}
                          onChange={(e) => setImportText(e.target.value)}
                          placeholder="Paste exported chart templates JSON…"
                        />
                        {importError && <div style={{ fontSize: 11, color: 'var(--bear)' }}>{importError}</div>}
                        <button
                          type="button"
                          className="btn-insert"
                          style={{ justifyContent: 'center' }}
                          onClick={handleImportSubmit}
                        >
                          Apply Import
                        </button>
                      </div>
                    )}
                  </SettingsSection>
                </div>

                <div data-setting-id="statusLine.dataQuality" style={sectionHighlightStyle('statusLine.dataQuality')}>
                  <SettingsSection title="Data Quality Badges" scope="global">
                    <SettingsRow label="Show Data Freshness" desc="Time since last feed sync">
                      <SettingsToggle
                        label="Show Data Freshness"
                        checked={globalSettings.data.showDataFreshness}
                        onChange={(next) => onUpdateDataPrefs({ showDataFreshness: next })}
                      />
                    </SettingsRow>
                    <SettingsRow label="Show Data Quality Flags" desc="GAP / SYNTH / partial indicators">
                      <SettingsToggle
                        label="Show Data Quality Flags"
                        checked={globalSettings.data.showDataQualityFlags}
                        onChange={(next) => onUpdateDataPrefs({ showDataQualityFlags: next })}
                      />
                    </SettingsRow>
                    <SettingsRow label="Show Resampling Badge" desc="Labels non-native derived intervals">
                      <SettingsToggle
                        label="Show Resampling Badge"
                        checked={globalSettings.data.preferredResamplingLabel}
                        onChange={(next) => onUpdateDataPrefs({ preferredResamplingLabel: next })}
                      />
                    </SettingsRow>
                  </SettingsSection>
                </div>
              </>
            )}

            {/* 3. SCALES AND LINES */}
            {activeCat === 'scales' && (
              <>
                <div data-setting-id="scales.mode" style={sectionHighlightStyle('scales.mode')}>
                  <SettingsSection title="Price Scale" scope="chart" scopeLabel="This Chart" onReset={onResetScale}>
                    <SettingsRow label="Scale Mode">
                      <select
                        value={scale.mode || (chart.logScale ? 'log' : 'normal')}
                        aria-label="Price Scale Mode"
                        onChange={(e) => onPatchScale({ mode: e.target.value as PriceScaleMode })}
                      >
                        <option value="normal">Linear</option>
                        <option value="log">Logarithmic</option>
                        <option value="percent">Percent (%)</option>
                        <option value="indexed100">Indexed 100</option>
                      </select>
                    </SettingsRow>
                    <div data-setting-id="scales.autoScale" style={sectionHighlightStyle('scales.autoScale')}>
                      <SettingsRow label="Auto-Scale">
                        <SettingsToggle
                          label="Auto-Scale"
                          checked={scale.autoScale ?? chart.autoScale ?? true}
                          onChange={(next) => onPatchScale({ autoScale: next })}
                        />
                      </SettingsRow>
                      <SettingsRow label="Invert Price Axis">
                        <SettingsToggle
                          label="Invert Price Axis"
                          checked={Boolean(scale.inverted)}
                          onChange={(next) => onPatchScale({ inverted: next })}
                        />
                      </SettingsRow>
                      <SettingsRow label="Show Price Axis">
                        <SettingsToggle
                          label="Show Price Axis"
                          checked={scale.visible !== false}
                          onChange={(next) => onPatchScale({ visible: next })}
                        />
                      </SettingsRow>
                    </div>
                    <SettingsRow
                      label="Manual Min / Max"
                      desc="Leave blank for automatic bounds"
                      settingId="scales.manualRange"
                      highlighted={highlightedSettingId === 'scales.manualRange'}
                    >
                      <div style={{ display: 'flex', gap: 4 }}>
                        <input
                          type="number"
                          placeholder="Min"
                          value={scale.manualMin ?? ''}
                          onChange={(e) =>
                            onPatchScale({
                              manualMin: e.target.value === '' ? null : Number(e.target.value),
                              autoScale: false,
                            })
                          }
                          style={{ width: 66 }}
                        />
                        <input
                          type="number"
                          placeholder="Max"
                          value={scale.manualMax ?? ''}
                          onChange={(e) =>
                            onPatchScale({
                              manualMax: e.target.value === '' ? null : Number(e.target.value),
                              autoScale: false,
                            })
                          }
                          style={{ width: 66 }}
                        />
                      </div>
                    </SettingsRow>
                    <div data-setting-id="scales.margins" style={sectionHighlightStyle('scales.margins')}>
                      <SettingsRow label={`Top Margin (${scale.topMarginPct ?? 8}%)`}>
                        <input
                          type="range"
                          min={0}
                          max={30}
                          value={scale.topMarginPct ?? 8}
                          onChange={(e) => onPatchScale({ topMarginPct: Number(e.target.value) })}
                          style={{ width: 92 }}
                        />
                      </SettingsRow>
                      <SettingsRow label={`Bottom Margin (${scale.bottomMarginPct ?? 8}%)`}>
                        <input
                          type="range"
                          min={0}
                          max={30}
                          value={scale.bottomMarginPct ?? 8}
                          onChange={(e) => onPatchScale({ bottomMarginPct: Number(e.target.value) })}
                          style={{ width: 92 }}
                        />
                      </SettingsRow>
                    </div>
                  </SettingsSection>
                </div>

                <div data-setting-id="scales.timeAxis" style={sectionHighlightStyle('scales.timeAxis')}>
                  <SettingsSection title="Time Axis & Navigation" scope="chart" scopeLabel="This Chart">
                    <SettingsRow label="Show Time Axis">
                      <SettingsToggle
                        label="Show Time Axis"
                        checked={time.showTimeAxis !== false}
                        onChange={(next) => onPatchTimeAxis({ showTimeAxis: next })}
                      />
                    </SettingsRow>
                    <SettingsRow label={`Right Future Margin (${time.rightMarginBars ?? 10} bars)`}>
                      <input
                        type="range"
                        min={0}
                        max={60}
                        value={time.rightMarginBars ?? 10}
                        onChange={(e) => onPatchTimeAxis({ rightMarginBars: Number(e.target.value) })}
                        style={{ width: 92 }}
                      />
                    </SettingsRow>
                    <SettingsRow label="Visible Bars (Zoom)">
                      <input
                        type="number"
                        min={20}
                        max={450}
                        value={chart.viewCount}
                        onChange={(e) =>
                          onPatchChart({
                            viewCount: Math.max(20, Math.min(450, Number(e.target.value) || 140)),
                          })
                        }
                        style={{ width: 68 }}
                      />
                    </SettingsRow>
                    <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
                      <input
                        type="date"
                        value={dateInput}
                        onChange={(e) => setDateInput(e.target.value)}
                        aria-label="Go to date"
                        style={{ flex: 1, minWidth: 0 }}
                      />
                      <button
                        type="button"
                        style={{ border: 'none', background: 'rgba(255,255,255,0.08)' }}
                        onClick={() => {
                          if (!dateInput) return;
                          const ts = Date.parse(`${dateInput}T00:00:00Z`);
                          if (Number.isFinite(ts)) onGoToDate(ts);
                        }}
                      >
                        Go
                      </button>
                    </div>
                    <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
                      <button
                        type="button"
                        style={{ flex: 1, justifyContent: 'center', border: 'none', background: 'rgba(255,255,255,0.06)' }}
                        onClick={() => onStepRange(-1)}
                      >
                        ← Older
                      </button>
                      <button
                        type="button"
                        style={{ flex: 1, justifyContent: 'center', border: 'none', background: 'rgba(255,255,255,0.06)' }}
                        onClick={() => onStepRange(1)}
                      >
                        Newer →
                      </button>
                      <button
                        type="button"
                        style={{ flex: 1, justifyContent: 'center', border: 'none', background: 'rgba(139,92,246,0.16)', color: '#C4B5FD' }}
                        onClick={onReturnToLatest}
                      >
                        Latest
                      </button>
                    </div>
                  </SettingsSection>
                </div>

                <div data-setting-id="scales.priceLines" style={sectionHighlightStyle('scales.priceLines')}>
                  <SettingsSection title="Price Lines" scope="chart" scopeLabel="This Chart">
                    <SettingsRow label="Last Price Line">
                      <SettingsToggle
                        label="Last Price Line"
                        checked={effApp.showLastPriceLine !== false}
                        onChange={(next) => onPatchAppearance({ showLastPriceLine: next })}
                      />
                    </SettingsRow>
                    <SettingsRow label="Last Price Axis Label">
                      <SettingsToggle
                        label="Last Price Axis Label"
                        checked={effApp.showLastPriceLabel !== false}
                        onChange={(next) => onPatchAppearance({ showLastPriceLabel: next })}
                      />
                    </SettingsRow>
                    <SettingsRow label="Previous Close Line">
                      <SettingsToggle
                        label="Previous Close Line"
                        checked={Boolean(effApp.showPrevCloseLine)}
                        onChange={(next) => onPatchAppearance({ showPrevCloseLine: next })}
                      />
                    </SettingsRow>
                  </SettingsSection>
                </div>

                <div data-setting-id="scales.crosshair" style={sectionHighlightStyle('scales.crosshair')}>
                  <SettingsSection title="Crosshair Line" scope="chart" scopeLabel="This Chart">
                    <SettingsRow label="Line Style">
                      <select
                        value={effApp.crosshairStyle ?? 'dashed'}
                        aria-label="Crosshair Line Style"
                        onChange={(e) =>
                          onPatchAppearance({ crosshairStyle: e.target.value as DrawingLineStyle })
                        }
                      >
                        <option value="dashed">Dashed</option>
                        <option value="solid">Solid</option>
                        <option value="dotted">Dotted</option>
                      </select>
                    </SettingsRow>
                    <SettingsRow label="Crosshair Sync" desc="Workspace toggle linking cursor across panes">
                      <SettingsToggle
                        label="Crosshair Sync"
                        checked={sync.crosshair}
                        onChange={() => onToggleSync('crosshair')}
                      />
                    </SettingsRow>
                  </SettingsSection>
                </div>
              </>
            )}

            {/* 4. CANVAS */}
            {activeCat === 'canvas' && (
              <>
                <SettingsSection
                  title="Background, Grid & Watermark"
                  subtitle="Per-chart visual overrides supersede Global Defaults"
                  scope="chart"
                  scopeLabel="This Chart"
                >
                  <SettingsRow
                    label="Canvas Background"
                    desc={app.bgColorIsCustom ? 'Overriding active theme' : 'Inheriting UI theme'}
                    settingId="canvas.bgColor"
                    highlighted={highlightedSettingId === 'canvas.bgColor'}
                  >
                    <input
                      type="color"
                      value={effApp.bgColor}
                      aria-label="Canvas Background Color"
                      onChange={(e) =>
                        onPatchAppearance({ bgColor: e.target.value, bgColorIsCustom: true })
                      }
                      style={{
                        width: 26,
                        height: 20,
                        padding: 0,
                        border: 'none',
                        borderRadius: 3,
                        cursor: 'pointer',
                      }}
                    />
                    {app.bgColorIsCustom && (
                      <button
                        type="button"
                        onClick={() => onPatchAppearance({ bgColorIsCustom: false, bgColor: undefined })}
                        style={{ fontSize: 11, padding: '3px 7px', border: 'none', background: 'rgba(255,255,255,0.06)' }}
                      >
                        Theme
                      </button>
                    )}
                  </SettingsRow>
                  <SettingsRow
                    label="Show Grid Lines"
                    settingId="canvas.showGrid"
                    highlighted={highlightedSettingId === 'canvas.showGrid'}
                  >
                    <SettingsToggle
                      label="Show Grid Lines"
                      checked={effApp.showGrid}
                      onChange={(next) => onPatchAppearance({ showGrid: next })}
                    />
                  </SettingsRow>
                  {effApp.showGrid && (
                    <SettingsRow
                      label="Grid Line Style"
                      settingId="canvas.gridStyle"
                      highlighted={highlightedSettingId === 'canvas.gridStyle'}
                    >
                      <select
                        value={effApp.gridStyle ?? 'solid'}
                        aria-label="Grid Line Style"
                        onChange={(e) =>
                          onPatchAppearance({ gridStyle: e.target.value as DrawingLineStyle })
                        }
                      >
                        <option value="solid">Solid</option>
                        <option value="dashed">Dashed</option>
                        <option value="dotted">Dotted</option>
                      </select>
                    </SettingsRow>
                  )}
                  <SettingsRow
                    label="Show Watermark"
                    settingId="canvas.watermark"
                    highlighted={highlightedSettingId === 'canvas.watermark'}
                  >
                    <SettingsToggle
                      label="Show Watermark"
                      checked={Boolean(effApp.showWatermark)}
                      onChange={(next) => onPatchAppearance({ showWatermark: next })}
                    />
                  </SettingsRow>
                  {effApp.showWatermark && (
                    <SettingsRow label="Watermark Text" desc="Leave blank for symbol & timeframe">
                      <input
                        type="text"
                        value={app.watermarkText ?? ''}
                        placeholder={`${chart.symbol} ${chart.tf}`}
                        onChange={(e) => onPatchAppearance({ watermarkText: e.target.value })}
                        style={{ width: 120 }}
                      />
                    </SettingsRow>
                  )}
                </SettingsSection>

                <SettingsSection title="Chart & Workspace Overlays" scope="chart" scopeLabel="Mixed">
                  <SettingsRow
                    label="Market Structure (BOS / CHoCH / FVG)"
                    desc="Chart scope"
                    settingId="canvas.structure"
                    highlighted={highlightedSettingId === 'canvas.structure'}
                  >
                    <SettingsToggle
                      label="Market Structure"
                      checked={Boolean(chart.showStructure)}
                      onChange={() => onToggleStructure()}
                    />
                  </SettingsRow>
                  <SettingsRow
                    label="Footprint Overlay (aggTrades)"
                    desc="Chart scope · cluster params in Right Dock → Footprint"
                    settingId="canvas.footprint"
                    highlighted={highlightedSettingId === 'canvas.footprint'}
                  >
                    <SettingsToggle
                      label="Footprint Overlay"
                      checked={Boolean(chart.showFootprint)}
                      onChange={() => onToggleFootprint()}
                    />
                  </SettingsRow>
                  <SettingsRow
                    label="Volume Profile (VP)"
                    desc="Workspace scope"
                    settingId="canvas.vp"
                    highlighted={highlightedSettingId === 'canvas.vp'}
                  >
                    <SettingsToggle label="Volume Profile" checked={showVP} onChange={() => onToggleVP()} />
                  </SettingsRow>
                </SettingsSection>

                <div data-setting-id="canvas.drawings" style={sectionHighlightStyle('canvas.drawings')}>
                  <SettingsSection title="Drawings & Tools" scope="module" scopeLabel="Drawing Tools">
                    <SettingsRow label="Show All Drawings" desc="Workspace toggle">
                      <SettingsToggle
                        label="Show All Drawings"
                        checked={showDrawings}
                        onChange={() => onToggleShowDrawings()}
                      />
                    </SettingsRow>
                    <SettingsRow label="Stay in Draw Mode" desc="Keep selected tool active after placing">
                      <SettingsToggle
                        label="Stay in Draw Mode"
                        checked={stayInDrawMode}
                        onChange={() => onToggleStayInDraw()}
                      />
                    </SettingsRow>
                    <SettingsRow label="Magnet Mode">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                        <Magnet size={11} style={{ color: magnetMode !== 'off' ? '#C4B5FD' : 'var(--text-muted)' }} />
                        <select
                          value={magnetMode}
                          aria-label="Magnet Mode"
                          onChange={(e) => onSetMagnetMode(e.target.value as MagnetMode)}
                        >
                          <option value="off">Off</option>
                          <option value="weak">Weak Snap</option>
                          <option value="strong">Strong Snap</option>
                        </select>
                      </div>
                    </SettingsRow>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
                      {SNAP_TARGET_LIST.map((st) => (
                        <label
                          key={st.id}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            fontSize: 11.5,
                            cursor: 'pointer',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={snapTargets.includes(st.id)}
                            onChange={() => onToggleSnapTarget(st.id)}
                          />
                          {st.label}
                        </label>
                      ))}
                    </div>
                    <SettingsRow label={`Lock All on This Chart (${chart.drawings.length})`}>
                      <button
                        type="button"
                        className={allLocked ? 'active' : ''}
                        onClick={onToggleLockAllDrawings}
                        style={{ border: 'none', background: 'rgba(255,255,255,0.07)', fontSize: 11.5, padding: '3px 8px' }}
                      >
                        <Lock size={12} /> {allLocked ? 'Unlock All' : 'Lock All'}
                      </button>
                    </SettingsRow>
                    <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                      <button
                        type="button"
                        style={{ flex: 1, justifyContent: 'center', border: 'none', background: 'rgba(255,255,255,0.07)' }}
                        onClick={onOpenObjectTree}
                      >
                        <Layers size={11} /> Object Tree
                      </button>
                      {!confirmClearDrawings ? (
                        <button
                          type="button"
                          disabled={chart.drawings.length === 0}
                          style={{
                            flex: 1,
                            justifyContent: 'center',
                            border: 'none',
                            background: 'rgba(224,90,90,0.12)',
                            color: 'var(--bear)',
                            opacity: chart.drawings.length === 0 ? 0.4 : 1,
                          }}
                          onClick={() => setConfirmClearDrawings(true)}
                        >
                          <Trash2 size={11} /> Clear Chart
                        </button>
                      ) : (
                        <div style={{ flex: 1, display: 'flex', gap: 4 }}>
                          <button
                            type="button"
                            style={{ flex: 1, justifyContent: 'center', border: 'none', background: 'rgba(224,90,90,0.2)', color: 'var(--bear)' }}
                            onClick={() => {
                              onClearDrawings();
                              setConfirmClearDrawings(false);
                            }}
                          >
                            Confirm
                          </button>
                          <button type="button" onClick={() => setConfirmClearDrawings(false)}>
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  </SettingsSection>
                </div>

                <div data-setting-id="canvas.layout" style={sectionHighlightStyle('canvas.layout')}>
                  <SettingsSection title="Layout & Sync" scope="workspace">
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 4, marginBottom: 8 }}>
                      {([1, 2, 4, 6, 8] as LayoutCount[]).map((n) => (
                        <button
                          key={n}
                          type="button"
                          className={layout === n ? 'active' : ''}
                          onClick={() => onLayoutChange(n)}
                          style={{
                            justifyContent: 'center',
                            border: 'none',
                            fontFamily: 'var(--font-mono)',
                          }}
                        >
                          {n}×
                        </button>
                      ))}
                    </div>
                    <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                      <button
                        type="button"
                        style={{ flex: 1, justifyContent: 'center', border: 'none', background: 'rgba(255,255,255,0.07)' }}
                        onClick={onToggleMaximize}
                      >
                        {isMaximized ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
                        {isMaximized ? 'Restore' : 'Maximize'}
                      </button>
                      <button
                        type="button"
                        style={{ flex: 1, justifyContent: 'center', border: 'none', background: 'rgba(255,255,255,0.07)' }}
                        onClick={onDuplicateChart}
                      >
                        Duplicate
                      </button>
                    </div>
                    {(
                      [
                        ['crosshair', 'Sync Crosshair'],
                        ['symbol', 'Sync Symbol'],
                        ['timeframe', 'Sync Timeframe'],
                        ['range', 'Sync Time Range'],
                        ['drawings', 'Sync Drawings'],
                      ] as const
                    ).map(([k, lbl]) => (
                      <SettingsRow key={k} label={lbl}>
                        <SettingsToggle
                          label={lbl}
                          checked={sync[k]}
                          onChange={() => onToggleSync(k)}
                        />
                      </SettingsRow>
                    ))}
                    <button
                      type="button"
                      style={{ width: '100%', justifyContent: 'center', border: 'none', background: 'rgba(255,255,255,0.07)', marginTop: 4 }}
                      onClick={onOpenWorkspaces}
                    >
                      Open Workspace Manager…
                    </button>
                  </SettingsSection>
                </div>

                <div data-setting-id="canvas.performance" style={sectionHighlightStyle('canvas.performance')}>
                  <SettingsSection title="Performance & Cache" scope="global" scopeLabel="Diagnostics">
                    <div className="kv-grid" style={{ gridTemplateColumns: '1fr' }}>
                      <div className="kv">
                        <span>Visible Charts / Subs</span>
                        <span className="mono">{perfSnap.visibleChartCount} / {perfSnap.subscriptionCount}</span>
                      </div>
                      <div className="kv">
                        <span>Cache Hits / Misses</span>
                        <span className="mono">{perfSnap.cacheHitsTotal} / {perfSnap.cacheMissesTotal}</span>
                      </div>
                      <div className="kv">
                        <span>This Chart Bars</span>
                        <span className="mono">{activeChartPerf?.barCount ?? '—'}</span>
                      </div>
                      <div className="kv">
                        <span>Last / Avg Render</span>
                        <span className="mono">
                          {activeChartPerf
                            ? `${activeChartPerf.lastRenderMs.toFixed(2)} / ${activeChartPerf.avgRenderMs.toFixed(2)} ms`
                            : '—'}
                        </span>
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                      <button
                        type="button"
                        style={{ flex: 1, justifyContent: 'center', border: 'none', background: 'rgba(255,255,255,0.07)' }}
                        onClick={() => setPerfNonce((n) => n + 1)}
                      >
                        <RefreshCw size={11} /> Refresh
                      </button>
                      <button
                        type="button"
                        style={{ flex: 1, justifyContent: 'center', border: 'none', background: 'rgba(255,255,255,0.05)' }}
                        onClick={() => {
                          sharedIndicatorCache.clearChartCache(chart.id);
                          setPerfNonce((n) => n + 1);
                          onNotify?.(`Cleared indicator cache for ${chart.symbol}`);
                        }}
                      >
                        <Trash2 size={11} /> Clear Chart
                      </button>
                    </div>
                  </SettingsSection>
                </div>
              </>
            )}

            {/* 5. TRADING */}
            {activeCat === 'trading' && (
              <>
                <SettingsSection title="On-Chart Trading Display" scope="chart" scopeLabel="This Chart">
                  <SettingsRow
                    label="Live Bid / Ask Lines"
                    desc="Overlays best bid and ask from the active order book"
                    settingId="trading.bidAskLines"
                    highlighted={highlightedSettingId === 'trading.bidAskLines'}
                  >
                    <SettingsToggle
                      label="Live Bid / Ask Lines"
                      checked={Boolean(effApp.showBidAskLines)}
                      onChange={(next) => onPatchAppearance({ showBidAskLines: next })}
                    />
                  </SettingsRow>
                  <SettingsRow
                    label="Execution & Replay Trade Markers"
                    desc="Displays entry, exit, and journal markers when active"
                    settingId="trading.markers"
                    highlighted={highlightedSettingId === 'trading.markers'}
                  >
                    <SettingsToggle
                      label="Execution & Replay Trade Markers"
                      checked={effApp.showMarkers !== false}
                      onChange={(next) => onPatchAppearance({ showMarkers: next })}
                    />
                  </SettingsRow>
                </SettingsSection>

                <div data-setting-id="trading.paperSummary" style={sectionHighlightStyle('trading.paperSummary')}>
                  <SettingsSection title="Paper Trading & Journal" scope="workspace">
                    <div className="kv-grid" style={{ gridTemplateColumns: '1fr' }}>
                      <div className="kv">
                        <span>Open / Logged Paper Trades</span>
                        <span className="mono">{paperTradesCount}</span>
                      </div>
                    </div>
                    <div className="muted" style={{ fontSize: 11.5, lineHeight: 1.45, marginTop: 4 }}>
                      Simulated paper trading and trade notes live in the Journal dock. MEVO does not execute live broker orders.
                    </div>
                    {onOpenJournal && (
                      <button
                        type="button"
                        style={{ width: '100%', justifyContent: 'center', border: 'none', background: 'rgba(255,255,255,0.07)', marginTop: 6 }}
                        onClick={() => {
                          onClose();
                          onOpenJournal();
                        }}
                      >
                        Open Paper Trading &amp; Journal…
                      </button>
                    )}
                  </SettingsSection>
                </div>

                <div data-setting-id="trading.shortcuts" style={sectionHighlightStyle('trading.shortcuts')}>
                  <SettingsSection title="Shortcuts" scope="global">
                    <button
                      type="button"
                      style={{ width: '100%', justifyContent: 'center', border: 'none', background: 'rgba(255,255,255,0.07)' }}
                      onClick={onOpenShortcuts}
                    >
                      Configure Keyboard Shortcuts…
                    </button>
                  </SettingsSection>
                </div>
              </>
            )}

            {/* 6. ALERTS */}
            {activeCat === 'alerts' && (
              <>
                <SettingsSection
                  title="Chart Alert Overlays"
                  subtitle="Controls visibility on this chart only — never deletes or disables alert rules"
                  scope="chart"
                  scopeLabel="This Chart"
                >
                  <SettingsRow
                    label="Show Alert Price Lines"
                    desc="Horizontal lines for active and paused alerts on this symbol"
                    settingId="alerts.showLines"
                    highlighted={highlightedSettingId === 'alerts.showLines'}
                  >
                    <SettingsToggle
                      label="Show Alert Price Lines"
                      checked={effApp.showAlertLines !== false}
                      onChange={(next) => onPatchAppearance({ showAlertLines: next })}
                    />
                  </SettingsRow>
                  <SettingsRow
                    label="Show Triggered Alert Markers"
                    desc="Historical trigger pins along candles on this chart"
                    settingId="alerts.showMarkers"
                    highlighted={highlightedSettingId === 'alerts.showMarkers'}
                  >
                    <SettingsToggle
                      label="Show Triggered Alert Markers"
                      checked={effApp.showAlertMarkers !== false}
                      onChange={(next) => onPatchAppearance({ showAlertMarkers: next })}
                    />
                  </SettingsRow>
                </SettingsSection>

                <div data-setting-id="alerts.manage" style={sectionHighlightStyle('alerts.manage')}>
                  <SettingsSection title="Alert Definitions & Delivery" scope="module" scopeLabel="Alerts">
                    <div className="kv-grid" style={{ gridTemplateColumns: '1fr' }}>
                      <div className="kv">
                        <span>Alerts Matching {chart.symbol}</span>
                        <span className="mono">{chartAlertsCount}</span>
                      </div>
                      <div className="kv">
                        <span>Trigger History Events</span>
                        <span className="mono">{chartAlertHistoryCount}</span>
                      </div>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
                      {onCreateAlert && (
                        <button
                          type="button"
                          className="btn-insert"
                          style={{ width: '100%', justifyContent: 'center' }}
                          onClick={() => {
                            onClose();
                            onCreateAlert();
                          }}
                        >
                          <Plus size={11} /> Create Alert on {chart.symbol}…
                        </button>
                      )}
                      {onOpenAlertsWorkspace && (
                        <button
                          type="button"
                          style={{ width: '100%', justifyContent: 'center', border: 'none', background: 'rgba(255,255,255,0.07)' }}
                          onClick={() => {
                            onClose();
                            onOpenAlertsWorkspace();
                          }}
                        >
                          Open Alerts Workspace…
                        </button>
                      )}
                      {onOpenNotificationPrefs && (
                        <button
                          type="button"
                          style={{ width: '100%', justifyContent: 'center', border: 'none', background: 'rgba(255,255,255,0.05)' }}
                          onClick={() => {
                            onClose();
                            onOpenNotificationPrefs();
                          }}
                        >
                          Global Notification Preferences…
                        </button>
                      )}
                    </div>
                  </SettingsSection>
                </div>
              </>
            )}

            {/* 7. EVENTS */}
            {activeCat === 'events' && (
              <>
                <SettingsSection
                  title="Macroeconomic Events"
                  subtitle={
                    hasEventsOverride
                      ? 'Overriding workspace default for this chart only'
                      : 'Inheriting workspace Events toggle'
                  }
                  scope="chart"
                  scopeLabel={hasEventsOverride ? 'Override' : 'Inherited'}
                >
                  <SettingsRow
                    label="Economic Release Pins"
                    desc="Display macro calendar event markers along this chart timeline"
                    settingId="events.economicPins"
                    highlighted={highlightedSettingId === 'events.economicPins'}
                  >
                    <SettingsToggle
                      label="Economic Release Pins"
                      checked={effectiveShowEvents}
                      onChange={(next) => onPatchAppearance({ showEconomicEvents: next })}
                    />
                    {hasEventsOverride && (
                      <button
                        type="button"
                        title="Reset to inherited Workspace default"
                        onClick={() => onPatchAppearance({ showEconomicEvents: undefined })}
                        style={{ padding: '3px 7px', fontSize: 11, border: 'none', background: 'rgba(255,255,255,0.06)' }}
                      >
                        Auto
                      </button>
                    )}
                  </SettingsRow>
                </SettingsSection>

                <div data-setting-id="events.sessionLayer" style={sectionHighlightStyle('events.sessionLayer')}>
                  <SettingsSection title="Session Overlay Layer" scope="workspace">
                    <SettingsRow
                      label="Show Session Overlay Layer"
                      desc="Master workspace toggle matching the SubBar Sessions button"
                    >
                      <SettingsToggle
                        label="Show Session Overlay Layer"
                        checked={showSessions}
                        onChange={() => onToggleSessions()}
                      />
                    </SettingsRow>
                    <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>
                      {isCrypto
                        ? '24/7 continuous crypto market — session bands mark UTC institutional liquidity windows.'
                        : 'Market session boundaries align to exchange local time with DST transitions.'}
                    </div>
                  </SettingsSection>
                </div>

                <div data-setting-id="events.keyLevels" style={sectionHighlightStyle('events.keyLevels')}>
                  <SettingsSection title="Session Windows & Key Levels" scope="chart" scopeLabel="This Chart">
                    {(
                      [
                        ['showAsia', 'Asia Session'],
                        ['showLondon', 'London Session'],
                        ['showNewYork', 'New York Session'],
                        ['showSeparators', 'Day / Session Separators'],
                        ['showOpenCloseMarkers', 'Open / Close Markers'],
                        ['showPrevSessionHL', 'Previous Session High / Low'],
                        ['showPDHL', 'Previous Day High / Low (PDH/L)'],
                        ['showPWHL', 'Previous Week High / Low (PWH/L)'],
                        ['showPMHL', 'Previous Month High / Low (PMH/L)'],
                        ['showOpeningRange', 'Opening Range (OR)'],
                        ['showInitialBalance', 'Initial Balance (IB)'],
                      ] as const
                    ).map(([k, lbl]) => (
                      <SettingsRow key={k} label={lbl}>
                        <SettingsToggle
                          label={lbl}
                          checked={Boolean(sess[k])}
                          onChange={(next) => onPatchSessions({ [k]: next })}
                        />
                      </SettingsRow>
                    ))}
                    <SettingsRow label={`Shade Opacity (${Math.round((sess.shadeOpacity ?? 0.08) * 100)}%)`}>
                      <input
                        type="range"
                        min={0}
                        max={0.3}
                        step={0.01}
                        value={sess.shadeOpacity ?? 0.08}
                        onChange={(e) => onPatchSessions({ shadeOpacity: Number(e.target.value) })}
                        style={{ width: 92 }}
                      />
                    </SettingsRow>
                  </SettingsSection>
                </div>

                <div data-setting-id="events.customSessions" style={sectionHighlightStyle('events.customSessions')}>
                  <SettingsSection title="Custom Sessions" scope="chart" scopeLabel="This Chart">
                    {(sess.customSessions || []).map((cs) => (
                      <div
                        key={cs.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                          padding: '4px 0',
                          fontSize: 11.5,
                        }}
                      >
                        <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer', minWidth: 0 }}>
                          <input
                            type="checkbox"
                            checked={cs.enabled}
                            onChange={(e) =>
                              onPatchSessions({
                                customSessions: (sess.customSessions || []).map((x) =>
                                  x.id === cs.id ? { ...x, enabled: e.target.checked } : x
                                ),
                              })
                            }
                          />
                          <span
                            style={{
                              width: 8,
                              height: 8,
                              borderRadius: 2,
                              background: cs.color,
                              flexShrink: 0,
                            }}
                          />
                          <span className="truncate">{cs.name}</span>
                        </label>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                          <span className="mono muted" style={{ fontSize: 11 }}>
                            {String(cs.startHour).padStart(2, '0')}:{String(cs.startMinute).padStart(2, '0')}–
                            {String(cs.endHour).padStart(2, '0')}:{String(cs.endMinute).padStart(2, '0')}
                          </span>
                          <button
                            type="button"
                            aria-label={`Remove ${cs.name}`}
                            onClick={() =>
                              onPatchSessions({
                                customSessions: (sess.customSessions || []).filter((x) => x.id !== cs.id),
                              })
                            }
                            style={{ padding: 2, color: 'var(--bear)' }}
                          >
                            <Trash2 size={10} />
                          </button>
                        </div>
                      </div>
                    ))}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 6 }}>
                      <input
                        type="text"
                        value={csName}
                        onChange={(e) => setCsName(e.target.value)}
                        placeholder="Custom session name…"
                      />
                      <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                        <input
                          type="time"
                          value={csStart}
                          onChange={(e) => setCsStart(e.target.value)}
                          style={{ flex: 1, minWidth: 0 }}
                        />
                        <span className="muted">–</span>
                        <input
                          type="time"
                          value={csEnd}
                          onChange={(e) => setCsEnd(e.target.value)}
                          style={{ flex: 1, minWidth: 0 }}
                        />
                        <input
                          type="color"
                          value={csColor}
                          onChange={(e) => setCsColor(e.target.value)}
                          style={{ width: 24, height: 22, padding: 0, cursor: 'pointer' }}
                        />
                        <button
                          type="button"
                          onClick={addCustomSession}
                          style={{ border: 'none', background: 'rgba(255,255,255,0.08)', padding: '3px 7px' }}
                        >
                          <Plus size={11} />
                        </button>
                      </div>
                    </div>
                  </SettingsSection>
                </div>

                <div data-setting-id="events.calendarLink" style={sectionHighlightStyle('events.calendarLink')}>
                  <SettingsSection title="Calendar Workspace" scope="module" scopeLabel="Calendar">
                    {onOpenCalendar && (
                      <button
                        type="button"
                        style={{ width: '100%', justifyContent: 'center', border: 'none', background: 'rgba(255,255,255,0.07)' }}
                        onClick={() => {
                          onClose();
                          onOpenCalendar();
                        }}
                      >
                        Open Economic Calendar…
                      </button>
                    )}
                  </SettingsSection>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Footer: Reset / Cancel / OK */}
      <div
        style={{
          padding: '10px 16px',
          borderTop: '1px solid var(--border)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          background: 'rgba(16, 18, 26, 0.92)',
          flexShrink: 0,
        }}
      >
        <button
          type="button"
          onClick={handleReset}
          style={{ fontSize: 12, border: 'none', background: 'rgba(255,255,255,0.05)', color: 'var(--text-secondary)', padding: '5px 10px' }}
        >
          <RotateCcw size={12} /> {activeCat ? 'Reset' : 'Reset All'}
        </button>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            onClick={handleCancel}
            style={{ fontSize: 12, border: 'none', background: 'rgba(255,255,255,0.07)', color: 'var(--text-secondary)', padding: '5px 12px' }}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn-insert"
            onClick={handleApplyOk}
            style={{ fontSize: 12, padding: '5px 16px' }}
          >
            OK
          </button>
        </div>
      </div>
    </aside>
  );
};
