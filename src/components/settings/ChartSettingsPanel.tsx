/**
 * MEVO Charts — Chart Settings Centre Side Panel
 * Non-blocking, searchable side panel keeping the chart canvas visible.
 * Organizes all per-chart and related workspace controls into 10 logical categories.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart2,
  Clock,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  Gauge,
  LayoutGrid,
  Layers,
  Lock,
  Magnet,
  Maximize2,
  Minimize2,
  Palette,
  PenTool,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Star,
  Trash2,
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
} from './chartSettingsIndex';
import {
  matchesSettingsQuery,
  ScopeBadge,
  SettingsColorRow,
  SettingsRow,
  SettingsSearchBar,
  SettingsSection,
  SettingsToggle,
} from './SettingsPrimitives';

export type ChartSettingsCategory =
  | 'appearance'
  | 'symbol'
  | 'sessions'
  | 'scales'
  | 'indicators'
  | 'drawings'
  | 'interactions'
  | 'display'
  | 'layouts'
  | 'performance';

export interface ChartSettingsPanelProps {
  chart: ChartConfig;
  globalSettings: MevoSettings;
  templates: ChartTemplateRecord[];
  initialCategory?: ChartSettingsCategory;
  initialIndicatorUid?: string | null;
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
  // Chart & config handlers
  onPatchChart: (patch: Partial<ChartConfig>) => void;
  onPatchAppearance: (patch: Partial<ChartAppearancePrefs>) => void;
  onResetChartAppearance: () => void;
  onPatchScale: (patch: Partial<ScaleConfig>) => void;
  onPatchTimeAxis: (patch: Partial<TimeAxisConfig>) => void;
  onPatchSessions: (patch: Partial<SessionOverlayConfig>) => void;
  onResetScale: () => void;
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
  onToggleEconomicEvents: () => void;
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
  // Navigation
  onOpenGlobalSettings: () => void;
  onOpenShortcuts: () => void;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

const CHART_CATEGORIES: Array<{
  id: ChartSettingsCategory;
  label: string;
  shortLabel: string;
  icon: React.FC<{ size?: number }>;
  keywords: string;
}> = [
  {
    id: 'appearance',
    label: 'Appearance & Style',
    shortLabel: 'Style',
    icon: Palette,
    keywords: 'candle bar line area heikin bull bear color opacity background grid watermark theme',
  },
  {
    id: 'symbol',
    label: 'Symbol & Market',
    shortLabel: 'Symbol',
    icon: BarChart2,
    keywords: 'symbol ticker market spot futures provider contract series compare overlay',
  },
  {
    id: 'sessions',
    label: 'Timeframes & Sessions',
    shortLabel: 'Sessions',
    icon: Clock,
    keywords: 'timeframe timezone utc dst asia london new york separators pdhl pwhl pmhl opening range ib custom session',
  },
  {
    id: 'scales',
    label: 'Scales & Axes',
    shortLabel: 'Scales',
    icon: SlidersHorizontal,
    keywords: 'scale linear log percent indexed100 auto invert manual min max margin axis right bars spacing date go to latest reset',
  },
  {
    id: 'indicators',
    label: 'Indicators & Overlays',
    shortLabel: 'Indicators',
    icon: Activity,
    keywords: 'indicator overlay vp volume profile smc footprint events template save import export',
  },
  {
    id: 'drawings',
    label: 'Drawing Tools',
    shortLabel: 'Drawings',
    icon: PenTool,
    keywords: 'drawing lock visibility stay magnet snap target object tree clear',
  },
  {
    id: 'interactions',
    label: 'Crosshair & Interactions',
    shortLabel: 'Crosshair',
    icon: Crosshair,
    keywords: 'crosshair style color dashed dotted magnet pan zoom view count shortcuts',
  },
  {
    id: 'display',
    label: 'Price & Data Display',
    shortLabel: 'Display',
    icon: Eye,
    keywords: 'decimal price last line label prev close bid ask title status freshness quality resampled',
  },
  {
    id: 'layouts',
    label: 'Layouts & Sync',
    shortLabel: 'Layout',
    icon: LayoutGrid,
    keywords: 'layout grid 1 2 4 6 8 maximize duplicate sync crosshair symbol timeframe range drawings workspace',
  },
  {
    id: 'performance',
    label: 'Performance & Rendering',
    shortLabel: 'Perf',
    icon: Gauge,
    keywords: 'performance cache render ms hits misses bars subscriptions clear diagnostics',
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
  initialCategory = 'appearance',
  initialIndicatorUid = null,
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
  onPatchChart,
  onPatchAppearance,
  onResetChartAppearance,
  onPatchScale,
  onPatchTimeAxis,
  onPatchSessions,
  onResetScale,
  onGoToDate,
  onReturnToLatest,
  onStepRange,
  onUpdateDataPrefs,
  onToggleVP,
  onToggleSessions,
  onToggleStructure,
  onToggleFootprint,
  onToggleEconomicEvents,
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
  onClose,
  onNotify,
}) => {
  const [cat, setCat] = useState<ChartSettingsCategory>(initialCategory);
  const [query, setQuery] = useState('');
  const [highlightedSettingId, setHighlightedSettingId] = useState<string | null>(null);
  const [editingIndicatorUid, setEditingIndicatorUid] = useState<string | null>(initialIndicatorUid);
  const [indDefaults, setIndDefaults] = useState<IndicatorDefaultsMap>(() => loadIndicatorDefaults());
  const contentRef = useRef<HTMLDivElement | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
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

  useEffect(() => {
    setCat(initialCategory);
  }, [initialCategory]);

  useEffect(() => {
    if (initialIndicatorUid) {
      setCat('indicators');
      setEditingIndicatorUid(initialIndicatorUid);
    }
  }, [initialIndicatorUid]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const gApp = globalSettings.appearance;
  const app = chart.appearance || {};
  const effApp = { ...gApp, ...app };
  const scale = chart.scaleConfig || {};
  const time = chart.timeAxisConfig || {};
  const sess: SessionOverlayConfig = { ...DEFAULT_SESSION_CONFIG, ...(chart.sessionConfig || {}) };
  const isCrypto = isContinuousCryptoMarket(chart.marketType);
  const allLocked = chart.drawings.length > 0 && chart.drawings.every((d) => d.locked);

  const trimmedQuery = query.trim();

  const settingMatches = useMemo(
    () => (trimmedQuery ? searchChartSettings(trimmedQuery) : []),
    [trimmedQuery]
  );

  const visibleCats = useMemo(() => {
    if (!trimmedQuery) return CHART_CATEGORIES;
    const matchedCatIds = new Set(settingMatches.map((m) => m.category));
    return CHART_CATEGORIES.filter(
      (c) => matchedCatIds.has(c.id) || matchesSettingsQuery(trimmedQuery, c.label, c.shortLabel, c.keywords)
    );
  }, [trimmedQuery, settingMatches]);

  const effectiveCat = cat;

  const jumpToSetting = (entry: ChartSettingIndexEntry) => {
    setCat(entry.category);
    setQuery('');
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
  };

  const sectionHighlightStyle = (id: string): React.CSSProperties | undefined =>
    highlightedSettingId === id
      ? {
          borderRadius: 4,
          background: 'rgba(99, 102, 241, 0.1)',
          boxShadow: 'inset 2px 0 0 rgba(129, 140, 248, 0.85)',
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

  const handleResetActiveCategory = () => {
    if (effectiveCat === 'appearance') {
      onResetChartAppearance();
      onNotify?.('Reset chart style overrides to Global Defaults');
    } else if (effectiveCat === 'scales') {
      onResetScale();
      onPatchTimeAxis({ rightMarginBars: 10, barSpacingPx: null });
      onNotify?.('Reset scale & time axis');
    } else if (effectiveCat === 'sessions') {
      onPatchSessions({ ...DEFAULT_SESSION_CONFIG, customSessions: [] });
      onPatchTimeAxis({ timezone: 'UTC' });
      onNotify?.('Reset sessions & timezone to UTC');
    } else if (effectiveCat === 'interactions') {
      onPatchAppearance({ crosshairStyle: undefined, crosshairColor: undefined });
      onPatchChart({ viewCount: globalSettings.behaviour.defaultViewCount });
      onNotify?.('Reset crosshair & view count to Global Defaults');
    } else if (effectiveCat === 'display') {
      onPatchAppearance({
        priceDecimalsMode: undefined,
        showLastPriceLine: undefined,
        showLastPriceLabel: undefined,
        showPrevCloseLine: undefined,
        showBidAskLines: undefined,
        showTitle: undefined,
        showStatusLine: undefined,
      });
      onNotify?.('Reset chart display overrides to Global Defaults');
    } else if (effectiveCat === 'performance') {
      sharedIndicatorCache.clearChartCache(chart.id);
      setPerfNonce((n) => n + 1);
      onNotify?.(`Cleared indicator cache for ${chart.symbol}`);
    } else {
      onNotify?.('Use the inline controls in this section to adjust settings');
    }
  };

  const activeMeta = CHART_CATEGORIES.find((c) => c.id === effectiveCat) || CHART_CATEGORIES[0];

  return (
    <aside
      role="dialog"
      aria-label="Chart Settings Centre"
      style={{
        position: 'fixed',
        top: 'calc(var(--topbar-h) + var(--subbar-h))',
        right: 0,
        bottom: 0,
        width: 'min(416px, 96vw)',
        zIndex: 60,
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--bg-panel)',
        backdropFilter: 'blur(18px)',
        WebkitBackdropFilter: 'blur(18px)',
        borderLeft: '1px solid var(--border-strong)',
        boxShadow: '-14px 0 40px rgba(0, 0, 0, 0.55)',
        color: 'var(--text-primary)',
      }}
    >
      {/* Header */}
      <div
        style={{
          padding: '9px 12px',
          borderBottom: '1px solid var(--border)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          background: 'var(--bg-elevated)',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
          <Settings size={14} style={{ color: 'var(--brass-bright)', flexShrink: 0 }} />
          <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
            <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.02em' }}>
              Chart Settings Centre
            </span>
            <span className="mono muted truncate" style={{ fontSize: 9.5 }}>
              {chart.symbol} · {chart.tf.toUpperCase()} · {(chart.marketType || 'spot').toUpperCase()}
            </span>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
          <button
            type="button"
            onClick={onOpenGlobalSettings}
            title="Open Global Application Settings"
            style={{ fontSize: 10, padding: '2px 7px', border: '1px solid var(--border)' }}
          >
            Global
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Chart Settings"
            title="Close (Esc)"
            style={{ padding: 4 }}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Search */}
      <div
        style={{
          padding: '8px 10px',
          borderBottom: '1px solid var(--border)',
          flexShrink: 0,
        }}
      >
        <SettingsSearchBar
          value={query}
          onChange={setQuery}
          placeholder="Search chart settings (grid, scale, sessions…)"
        />
      </div>

      {/* Body: Left Category Rail + Right Content */}
      <div style={{ flex: 1, display: 'flex', minHeight: 0, overflow: 'hidden' }}>
        <nav
          aria-label="Chart settings categories"
          style={{
            width: 118,
            flexShrink: 0,
            borderRight: '1px solid var(--border)',
            overflowY: 'auto',
            padding: '6px 4px',
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
            background: 'rgba(6, 8, 14, 0.35)',
          }}
        >
          {visibleCats.length === 0 ? (
            <div className="muted" style={{ fontSize: 10, padding: 8 }}>
              No matching categories
            </div>
          ) : (
            visibleCats.map((c) => {
              const Icon = c.icon;
              const isActive = c.id === effectiveCat;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCat(c.id)}
                  className={isActive ? 'active' : ''}
                  aria-current={isActive ? 'page' : undefined}
                  style={{
                    width: '100%',
                    justifyContent: 'flex-start',
                    padding: '6px 7px',
                    fontSize: 10.5,
                    fontWeight: isActive ? 600 : 500,
                    gap: 6,
                    borderRadius: 4,
                    textAlign: 'left',
                  }}
                >
                  <Icon size={12} />
                  <span className="truncate">{c.shortLabel}</span>
                </button>
              );
            })
          )}
        </nav>

        <div
          ref={contentRef}
          style={{
            flex: 1,
            minWidth: 0,
            overflowY: 'auto',
            padding: '10px 12px',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          {trimmedQuery ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)' }}>
                  Search Results ({settingMatches.length})
                </span>
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  style={{ fontSize: 9.5, padding: '1px 6px', border: '1px solid var(--border)' }}
                >
                  Clear
                </button>
              </div>
              {settingMatches.length === 0 ? (
                <div
                  style={{
                    padding: '18px 10px',
                    borderRadius: 4,
                    border: '1px solid var(--border)',
                    background: 'rgba(6, 9, 15, 0.4)',
                    textAlign: 'center',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    alignItems: 'center',
                  }}
                >
                  <span style={{ fontSize: 11, color: 'var(--text-primary)' }}>
                    No settings match &ldquo;{trimmedQuery}&rdquo;.
                  </span>
                  <span className="muted" style={{ fontSize: 9.5, lineHeight: 1.4 }}>
                    Try terms like grid, watermark, pdhl, decimals, magnet, indicator, or timezone.
                  </span>
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    style={{ fontSize: 10, padding: '3px 9px', border: '1px solid var(--border-strong)' }}
                  >
                    Clear Search
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {settingMatches.map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => jumpToSetting(entry)}
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        padding: '7px 8px',
                        borderRadius: 4,
                        border: '1px solid var(--border)',
                        background: 'rgba(8, 12, 22, 0.55)',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'flex-start',
                        gap: 3,
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: 6 }}>
                        <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-primary)' }}>
                          {entry.label}
                        </span>
                        <ScopeBadge scope={entry.scope} label={entry.scopeLabel} />
                      </div>
                      <span className="muted" style={{ fontSize: 9.5, lineHeight: 1.35 }}>
                        {entry.desc}
                      </span>
                      <span className="mono" style={{ fontSize: 9, color: 'var(--text-secondary)' }}>
                        {entry.categoryLabel} →
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-primary)' }}>
              {activeMeta.label}
            </span>
            <ScopeBadge
              scope={
                effectiveCat === 'layouts'
                  ? 'workspace'
                  : effectiveCat === 'performance'
                    ? 'global'
                    : effectiveCat === 'drawings'
                      ? 'module'
                      : 'object'
              }
              label={
                effectiveCat === 'performance'
                  ? 'Diagnostics'
                  : effectiveCat === 'drawings'
                    ? 'Drawing Tools'
                    : effectiveCat === 'layouts'
                      ? 'Workspace'
                      : 'This Chart'
              }
            />
          </div>

          {/* 1. APPEARANCE & CHART STYLE */}
          {effectiveCat === 'appearance' && (
            <>
              <SettingsSection title="Series Style" scope="object" scopeLabel="This Chart">
                <SettingsRow
                  label="Chart Type"
                  desc="Overrides how OHLC bars render on this pane"
                  settingId="appearance.chartType"
                  highlighted={highlightedSettingId === 'appearance.chartType'}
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
                  settingId="appearance.candleOpacity"
                  highlighted={highlightedSettingId === 'appearance.candleOpacity'}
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
              </SettingsSection>

              <SettingsSection
                title="Colors"
                subtitle="Per-chart overrides supersede Global Defaults"
                scope="object"
                scopeLabel="This Chart"
              >
                <SettingsColorRow
                  label="Bullish Color"
                  settingId="appearance.bullColor"
                  highlighted={highlightedSettingId === 'appearance.bullColor'}
                  value={effApp.bullColor}
                  onChange={(v) => onPatchAppearance({ bullColor: v })}
                  onReset={app.bullColor ? () => onPatchAppearance({ bullColor: undefined }) : undefined}
                />
                <SettingsColorRow
                  label="Bearish Color"
                  settingId="appearance.bearColor"
                  highlighted={highlightedSettingId === 'appearance.bearColor'}
                  value={effApp.bearColor}
                  onChange={(v) => onPatchAppearance({ bearColor: v })}
                  onReset={app.bearColor ? () => onPatchAppearance({ bearColor: undefined }) : undefined}
                />
                <SettingsRow
                  label="Custom Canvas Background"
                  desc={app.bgColorIsCustom ? 'Overriding theme surface' : 'Inheriting active UI theme'}
                  settingId="appearance.bgColor"
                  highlighted={highlightedSettingId === 'appearance.bgColor'}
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
                      border: '1px solid var(--border-strong)',
                      borderRadius: 3,
                      cursor: 'pointer',
                    }}
                  />
                  {app.bgColorIsCustom && (
                    <button
                      type="button"
                      onClick={() => onPatchAppearance({ bgColorIsCustom: false, bgColor: undefined })}
                      style={{ fontSize: 9.5, padding: '2px 5px', border: '1px solid var(--border)' }}
                    >
                      Theme
                    </button>
                  )}
                </SettingsRow>
              </SettingsSection>

              <SettingsSection title="Grid & Watermark" scope="object" scopeLabel="This Chart">
                <SettingsRow
                  label="Show Grid Lines"
                  settingId="appearance.showGrid"
                  highlighted={highlightedSettingId === 'appearance.showGrid'}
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
                    settingId="appearance.gridStyle"
                    highlighted={highlightedSettingId === 'appearance.gridStyle'}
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
                  settingId="appearance.showWatermark"
                  highlighted={highlightedSettingId === 'appearance.showWatermark'}
                >
                  <SettingsToggle
                    label="Show Watermark"
                    checked={Boolean(effApp.showWatermark)}
                    onChange={(next) => onPatchAppearance({ showWatermark: next })}
                  />
                </SettingsRow>
                {effApp.showWatermark && (
                  <SettingsRow label="Watermark Text" desc="Leave blank to use symbol & timeframe">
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

              <button
                type="button"
                onClick={() => {
                  onResetChartAppearance();
                  onNotify?.('Cleared per-chart style overrides');
                }}
                style={{
                  justifyContent: 'center',
                  border: '1px solid var(--border-strong)',
                  padding: '5px 8px',
                  fontSize: 10.5,
                }}
              >
                <RotateCcw size={11} /> Inherit Global Appearance Defaults
              </button>
            </>
          )}

          {/* 2. SYMBOL & MARKET CONFIGURATION */}
          {effectiveCat === 'symbol' && (
            <>
              <div data-setting-id="symbol.instrument" style={sectionHighlightStyle('symbol.instrument')}>
              <SettingsSection title="Active Instrument" scope="object" scopeLabel="This Chart">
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
                  <div className="kv" data-setting-id="symbol.compare" style={sectionHighlightStyle('symbol.compare')}>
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
                    style={{ flex: 1, justifyContent: 'center', border: '1px solid var(--border-strong)' }}
                    onClick={onOpenCompare}
                  >
                    Compare Overlay
                  </button>
                </div>
              </SettingsSection>
              </div>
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

          {/* 3. TIMEFRAMES & SESSIONS */}
          {effectiveCat === 'sessions' && (
            <>
              <div data-setting-id="sessions.timezone" style={sectionHighlightStyle('sessions.timezone')}>
              <SettingsSection title="Timezone & Session Overlays" scope="object" scopeLabel="This Chart">
                <SettingsRow label="Display Timezone" desc="DST-safe IANA timezone formatting">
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
                <SettingsRow
                  label="Show Session Overlay Layer"
                  desc="Master workspace toggle (matches SubBar Sessions button)"
                  settingId="sessions.overlays"
                  highlighted={highlightedSettingId === 'sessions.overlays'}
                >
                  <SettingsToggle
                    label="Show Session Overlay Layer"
                    checked={showSessions}
                    onChange={() => onToggleSessions()}
                  />
                </SettingsRow>
                <div className="muted" style={{ fontSize: 9.5, marginTop: 2 }}>
                  {isCrypto
                    ? '24/7 continuous crypto market — session bands mark UTC institutional liquidity windows.'
                    : 'Market session boundaries align to exchange local time with DST transitions.'}
                </div>
              </SettingsSection>
              </div>

              <div data-setting-id="sessions.keyLevels" style={sectionHighlightStyle('sessions.keyLevels')}>
              <SettingsSection title="Session Windows & Key Levels" scope="object" scopeLabel="This Chart">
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

              <div data-setting-id="sessions.custom" style={sectionHighlightStyle('sessions.custom')}>
              <SettingsSection title="Custom Sessions" scope="object" scopeLabel="This Chart">
                {(sess.customSessions || []).map((cs) => (
                  <div
                    key={cs.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 6,
                      padding: '3px 0',
                      fontSize: 10,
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
                      <span className="mono muted" style={{ fontSize: 9 }}>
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
                      style={{ border: '1px solid var(--border-strong)', padding: '3px 7px' }}
                    >
                      <Plus size={11} />
                    </button>
                  </div>
                </div>
              </SettingsSection>
              </div>
            </>
          )}

          {/* 4. SCALES & AXES */}
          {effectiveCat === 'scales' && (
            <>
              <div data-setting-id="scales.mode" style={sectionHighlightStyle('scales.mode')}>
              <SettingsSection title="Price Scale" scope="object" scopeLabel="This Chart" onReset={onResetScale}>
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
                <SettingsRow
                  label="Auto-Scale"
                  settingId="scales.autoScale"
                  highlighted={highlightedSettingId === 'scales.autoScale'}
                >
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
              <SettingsSection title="Time Axis & Navigation" scope="object" scopeLabel="This Chart">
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
                    style={{ border: '1px solid var(--border-strong)' }}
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
                    style={{ flex: 1, justifyContent: 'center', border: '1px solid var(--border)' }}
                    onClick={() => onStepRange(-1)}
                  >
                    ← Older
                  </button>
                  <button
                    type="button"
                    style={{ flex: 1, justifyContent: 'center', border: '1px solid var(--border)' }}
                    onClick={() => onStepRange(1)}
                  >
                    Newer →
                  </button>
                  <button
                    type="button"
                    style={{ flex: 1, justifyContent: 'center', border: '1px solid var(--border-strong)', color: 'var(--brass-bright)' }}
                    onClick={onReturnToLatest}
                  >
                    Latest
                  </button>
                </div>
              </SettingsSection>
              </div>
            </>
          )}

          {/* 5. INDICATORS & OVERLAYS */}
          {effectiveCat === 'indicators' && (
            <>
              <SettingsSection title="Workspace Overlays" scope="workspace">
                <SettingsRow
                  label="Volume Profile (VP)"
                  settingId="indicators.vp"
                  highlighted={highlightedSettingId === 'indicators.vp'}
                >
                  <SettingsToggle label="Volume Profile" checked={showVP} onChange={() => onToggleVP()} />
                </SettingsRow>
                <SettingsRow
                  label="Session Bands & Levels"
                  settingId="indicators.sessionsToggle"
                  highlighted={highlightedSettingId === 'indicators.sessionsToggle'}
                >
                  <SettingsToggle
                    label="Session Bands"
                    checked={showSessions}
                    onChange={() => onToggleSessions()}
                  />
                </SettingsRow>
                <SettingsRow
                  label="Economic Release Pins"
                  settingId="indicators.events"
                  highlighted={highlightedSettingId === 'indicators.events'}
                >
                  <SettingsToggle
                    label="Economic Release Pins"
                    checked={showEconomicEvents}
                    onChange={() => onToggleEconomicEvents()}
                  />
                </SettingsRow>
              </SettingsSection>

              <SettingsSection title="This Chart Overlays" scope="object" scopeLabel="This Chart">
                <SettingsRow
                  label="Market Structure (BOS / CHoCH / FVG)"
                  desc="Independent per chart"
                  settingId="indicators.structure"
                  highlighted={highlightedSettingId === 'indicators.structure'}
                >
                  <SettingsToggle
                    label="Market Structure"
                    checked={Boolean(chart.showStructure)}
                    onChange={() => onToggleStructure()}
                  />
                </SettingsRow>
                <SettingsRow
                  label="Footprint Overlay (aggTrades)"
                  desc="Independent per chart · cluster params in Right Dock → Footprint"
                  settingId="indicators.footprint"
                  highlighted={highlightedSettingId === 'indicators.footprint'}
                >
                  <SettingsToggle
                    label="Footprint Overlay"
                    checked={Boolean(chart.showFootprint)}
                    onChange={() => onToggleFootprint()}
                  />
                </SettingsRow>
              </SettingsSection>

              <div data-setting-id="indicators.activeList" style={sectionHighlightStyle('indicators.activeList')}>
              <SettingsSection
                title={`Active Indicators (${chart.indicators.length})`}
                scope="object"
                scopeLabel="This Chart"
              >
                {chart.indicators.length === 0 ? (
                  <div className="muted" style={{ fontSize: 10, padding: '4px 0' }}>
                    No indicators attached to this chart.
                  </div>
                ) : (
                  chart.indicators.map((ind) => {
                    const isEditing = editingIndicatorUid === ind.uid;
                    return (
                      <div
                        key={ind.uid}
                        style={{
                          borderBottom: '1px solid rgba(255,255,255,0.04)',
                          padding: '4px 0',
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
                            <span className="mono truncate" style={{ fontSize: 10.5 }}>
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
                              marginTop: 5,
                              padding: '6px 7px',
                              borderRadius: 4,
                              background: 'rgba(6, 9, 15, 0.72)',
                              border: '1px solid var(--border)',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 6,
                              fontSize: 9.5,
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
                                    style={{ fontSize: 10, padding: '2px 4px' }}
                                  />
                                </label>
                              )}
                              <label className="muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                Width
                                <select
                                  value={ind.width}
                                  onChange={(e) => onUpdateIndicator(ind.uid, { width: Number(e.target.value) })}
                                  style={{ fontSize: 10, padding: '2px 4px' }}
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
                                  style={{ width: '100%', height: 22, padding: 0, border: '1px solid var(--border-strong)', borderRadius: 3 }}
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
                                  paddingTop: 4,
                                  borderTop: '1px solid var(--border)',
                                }}
                              >
                                <button
                                  type="button"
                                  title="Saves period, width, and color as the Module default for future instances (does not overwrite existing indicators)"
                                  onClick={() => {
                                    const nextMap = saveIndicatorDefault(ind.id, {
                                      ...(ind.period > 0 ? { period: ind.period } : {}),
                                      color: ind.color,
                                      width: ind.width,
                                    });
                                    setIndDefaults(nextMap);
                                    onNotify?.(`Saved ${ind.id.toUpperCase()} module default for newly added indicators`);
                                  }}
                                  style={{ fontSize: 9, padding: '2px 6px', border: '1px solid var(--border)' }}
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
                                    style={{ fontSize: 9, padding: '2px 6px', color: 'var(--text-muted)' }}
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

              <div data-setting-id="indicators.templates" style={sectionHighlightStyle('indicators.templates')}>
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
                    style={{ border: '1px solid var(--border-strong)' }}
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
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {templates.map((tpl) => (
                    <div
                      key={tpl.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 4,
                        padding: '4px 6px',
                        borderRadius: 4,
                        border: '1px solid var(--border)',
                        background: 'rgba(255,255,255,0.02)',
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
                              style={{ padding: 2, fontSize: 9 }}
                            >
                              Ren
                            </button>
                            <button
                              type="button"
                              title="Duplicate"
                              onClick={() => onDuplicateTemplate(tpl.id)}
                              style={{ padding: 2, fontSize: 9 }}
                            >
                              Dup
                            </button>
                            <button
                              type="button"
                              title="Delete"
                              onClick={() => onDeleteTemplate(tpl.id)}
                              style={{ padding: 2, color: 'var(--bear)' }}
                            >
                              <Trash2 size={10} />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 4, marginTop: 6 }}>
                  <button type="button" onClick={handleExportTemplates} style={{ border: '1px solid var(--border)', fontSize: 9.5 }}>
                    <Download size={10} /> Export
                  </button>
                  <button type="button" onClick={() => setShowImport((v) => !v)} style={{ border: '1px solid var(--border)', fontSize: 9.5 }}>
                    <Upload size={10} /> Import
                  </button>
                  <button type="button" onClick={onResetTemplates} style={{ border: '1px solid var(--border)', fontSize: 9.5 }}>
                    <RotateCcw size={10} /> Reset
                  </button>
                </div>
                {showImport && (
                  <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <textarea
                      rows={3}
                      value={importText}
                      onChange={(e) => setImportText(e.target.value)}
                      placeholder="Paste exported chart templates JSON…"
                    />
                    {importError && <div style={{ fontSize: 9.5, color: 'var(--bear)' }}>{importError}</div>}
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
            </>
          )}

          {/* 6. DRAWING TOOLS */}
          {effectiveCat === 'drawings' && (
            <>
              <SettingsSection title="Drawing Visibility & Lock" scope="workspace">
                <SettingsRow
                  label="Show All Drawings"
                  desc="Mirrors Left Rail visibility toggle"
                  settingId="drawings.visibility"
                  highlighted={highlightedSettingId === 'drawings.visibility'}
                >
                  <SettingsToggle
                    label="Show All Drawings"
                    checked={showDrawings}
                    onChange={() => onToggleShowDrawings()}
                  />
                </SettingsRow>
                <SettingsRow
                  label="Stay in Draw Mode"
                  desc="Keep selected drawing tool active after placement"
                  settingId="drawings.stayInDraw"
                  highlighted={highlightedSettingId === 'drawings.stayInDraw'}
                >
                  <SettingsToggle
                    label="Stay in Draw Mode"
                    checked={stayInDrawMode}
                    onChange={() => onToggleStayInDraw()}
                  />
                </SettingsRow>
                <SettingsRow label={`Lock All on This Chart (${chart.drawings.length})`}>
                  <button
                    type="button"
                    className={allLocked ? 'active' : ''}
                    onClick={onToggleLockAllDrawings}
                    style={{ border: '1px solid var(--border-strong)', fontSize: 10 }}
                  >
                    <Lock size={11} /> {allLocked ? 'Unlock All' : 'Lock All'}
                  </button>
                </SettingsRow>
              </SettingsSection>

              <div data-setting-id="drawings.magnet" style={sectionHighlightStyle('drawings.magnet')}>
              <SettingsSection title="Magnet & Snapping" scope="module" scopeLabel="Drawing Tools">
                <SettingsRow label="Magnet Mode">
                  <select
                    value={magnetMode}
                    aria-label="Magnet Mode"
                    onChange={(e) => onSetMagnetMode(e.target.value as MagnetMode)}
                  >
                    <option value="off">Off</option>
                    <option value="weak">Weak Snap</option>
                    <option value="strong">Strong Snap</option>
                  </select>
                </SettingsRow>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginTop: 4 }}>
                  <span className="muted" style={{ fontSize: 9.5, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    Snap Targets
                  </span>
                  {SNAP_TARGET_LIST.map((st) => (
                    <label
                      key={st.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 10.5,
                        cursor: 'pointer',
                        padding: '2px 0',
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
              </SettingsSection>
              </div>

              <div data-setting-id="drawings.layers" style={sectionHighlightStyle('drawings.layers')}>
              <SettingsSection title="Layer Management" scope="object" scopeLabel="This Chart">
                <div className="muted" style={{ fontSize: 10, lineHeight: 1.4, marginBottom: 6 }}>
                  To style an individual drawing (color, Fib levels, coordinates, timeframe visibility), click it directly on the chart to open contextual Drawing Properties.
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    style={{ flex: 1, justifyContent: 'center', border: '1px solid var(--border-strong)' }}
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
                        border: '1px solid var(--border)',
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
                        style={{ flex: 1, justifyContent: 'center', border: '1px solid var(--bear)', color: 'var(--bear)' }}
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
            </>
          )}

          {/* 7. CROSSHAIR & INTERACTIONS */}
          {effectiveCat === 'interactions' && (
            <>
              <div data-setting-id="interactions.crosshair" style={sectionHighlightStyle('interactions.crosshair')}>
              <SettingsSection title="Crosshair Style" scope="object" scopeLabel="This Chart">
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
                <SettingsRow label="Magnet Snapping" desc="Shared across drawing tools">
                  <button
                    type="button"
                    className={magnetMode !== 'off' ? 'active' : ''}
                    onClick={() =>
                      onSetMagnetMode(magnetMode === 'off' ? 'weak' : magnetMode === 'weak' ? 'strong' : 'off')
                    }
                    style={{ border: '1px solid var(--border-strong)', fontSize: 10 }}
                  >
                    <Magnet size={11} /> {magnetMode.toUpperCase()}
                  </button>
                </SettingsRow>
              </SettingsSection>
              </div>

              <div data-setting-id="interactions.viewCount" style={sectionHighlightStyle('interactions.viewCount')}>
              <SettingsSection title="Navigation & Controls" scope="object" scopeLabel="This Chart">
                <SettingsRow label="Visible Bars Count">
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
                <SettingsRow label="Crosshair Sync" desc="Synchronize cursor across multi-chart grid">
                  <SettingsToggle
                    label="Crosshair Sync"
                    checked={sync.crosshair}
                    onChange={() => onToggleSync('crosshair')}
                  />
                </SettingsRow>
                <button
                  type="button"
                  style={{ width: '100%', justifyContent: 'center', border: '1px solid var(--border-strong)', marginTop: 6 }}
                  onClick={onOpenShortcuts}
                >
                  Configure Keyboard Shortcuts…
                </button>
              </SettingsSection>
              </div>
            </>
          )}

          {/* 8. PRICE & DATA DISPLAY */}
          {effectiveCat === 'display' && (
            <>
              <div data-setting-id="display.decimals" style={sectionHighlightStyle('display.decimals')}>
              <SettingsSection title="Price Lines & Formatting" scope="object" scopeLabel="This Chart">
                <SettingsRow label="Price Decimal Precision">
                  <select
                    value={effApp.priceDecimalsMode}
                    aria-label="Price Decimal Precision"
                    onChange={(e) =>
                      onPatchAppearance({
                        priceDecimalsMode: e.target.value as ChartAppearancePrefs['priceDecimalsMode'],
                      })
                    }
                  >
                    <option value="auto">Auto (Instrument Tick)</option>
                    <option value="fixed2">Fixed 2</option>
                    <option value="fixed4">Fixed 4</option>
                    <option value="fixed6">Fixed 6</option>
                  </select>
                </SettingsRow>
                <div data-setting-id="display.priceLines" style={sectionHighlightStyle('display.priceLines')}>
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
                <SettingsRow label="Live Bid / Ask Lines">
                  <SettingsToggle
                    label="Live Bid / Ask Lines"
                    checked={Boolean(effApp.showBidAskLines)}
                    onChange={(next) => onPatchAppearance({ showBidAskLines: next })}
                  />
                </SettingsRow>
                </div>
                <div data-setting-id="display.headerStatus" style={sectionHighlightStyle('display.headerStatus')}>
                <SettingsRow label="Show Chart Title">
                  <SettingsToggle
                    label="Show Chart Title"
                    checked={effApp.showTitle !== false}
                    onChange={(next) => onPatchAppearance({ showTitle: next })}
                  />
                </SettingsRow>
                <SettingsRow label="Show OHLC Status Line">
                  <SettingsToggle
                    label="Show OHLC Status Line"
                    checked={effApp.showStatusLine !== false}
                    onChange={(next) => onPatchAppearance({ showStatusLine: next })}
                  />
                </SettingsRow>
                </div>
              </SettingsSection>
              </div>

              <div data-setting-id="display.dataQuality" style={sectionHighlightStyle('display.dataQuality')}>
              <SettingsSection title="Data Quality Badges" scope="global">
                <SettingsRow label="Show Data Freshness" desc="Displays time since last feed sync">
                  <SettingsToggle
                    label="Show Data Freshness"
                    checked={globalSettings.data.showDataFreshness}
                    onChange={(next) => onUpdateDataPrefs({ showDataFreshness: next })}
                  />
                </SettingsRow>
                <SettingsRow label="Show Data Quality Flags" desc="Displays GAP / SYNTH / partial indicators">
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

          {/* 9. CHART LAYOUTS & SYNCHRONIZATION */}
          {effectiveCat === 'layouts' && (
            <>
              <div data-setting-id="layouts.grid" style={sectionHighlightStyle('layouts.grid')}>
              <SettingsSection title="Grid Layout" scope="workspace">
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 4, marginBottom: 8 }}>
                  {([1, 2, 4, 6, 8] as LayoutCount[]).map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={layout === n ? 'active' : ''}
                      onClick={() => onLayoutChange(n)}
                      style={{
                        justifyContent: 'center',
                        border: '1px solid var(--border-strong)',
                        fontFamily: 'var(--font-mono)',
                      }}
                    >
                      {n}×
                    </button>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    style={{ flex: 1, justifyContent: 'center', border: '1px solid var(--border-strong)' }}
                    onClick={onToggleMaximize}
                  >
                    {isMaximized ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
                    {isMaximized ? 'Restore' : 'Maximize'}
                  </button>
                  <button
                    type="button"
                    style={{ flex: 1, justifyContent: 'center', border: '1px solid var(--border-strong)' }}
                    onClick={onDuplicateChart}
                  >
                    Duplicate
                  </button>
                </div>
              </SettingsSection>
              </div>

              <div data-setting-id="layouts.sync" style={sectionHighlightStyle('layouts.sync')}>
              <SettingsSection
                title="Multi-Chart Synchronization"
                subtitle="Applies live to the current workspace"
                scope="workspace"
              >
                {(
                  [
                    ['crosshair', 'Crosshair Cursor'],
                    ['symbol', 'Symbol'],
                    ['timeframe', 'Timeframe'],
                    ['range', 'Visible Time Range'],
                    ['drawings', 'Drawings'],
                  ] as const
                ).map(([k, lbl]) => (
                  <SettingsRow key={k} label={lbl}>
                    <SettingsToggle
                      label={`Sync ${lbl}`}
                      checked={sync[k]}
                      onChange={() => onToggleSync(k)}
                    />
                  </SettingsRow>
                ))}
              </SettingsSection>
              </div>

              <button
                type="button"
                style={{ width: '100%', justifyContent: 'center', border: '1px solid var(--border-strong)', padding: '5px 8px' }}
                onClick={onOpenWorkspaces}
              >
                Open Workspace Manager…
              </button>
            </>
          )}

          {/* 10. PERFORMANCE & RENDERING */}
          {effectiveCat === 'performance' && (
            <>
              <div data-setting-id="performance.cache" style={sectionHighlightStyle('performance.cache')}>
              <SettingsSection
                title="Live Cache & Render Snapshot"
                subtitle="Measured directly from IndicatorCache & PerfDiagnosticsCollector"
              >
                <div className="kv-grid" style={{ gridTemplateColumns: '1fr' }}>
                  <div className="kv">
                    <span>Visible Charts</span>
                    <span className="mono">{perfSnap.visibleChartCount}</span>
                  </div>
                  <div className="kv">
                    <span>Active Subscriptions</span>
                    <span className="mono">{perfSnap.subscriptionCount}</span>
                  </div>
                  <div className="kv">
                    <span>Cache Entries</span>
                    <span className="mono">{perfSnap.cacheEntries}</span>
                  </div>
                  <div className="kv">
                    <span>Cache Hits / Misses</span>
                    <span className="mono">
                      {perfSnap.cacheHitsTotal} / {perfSnap.cacheMissesTotal}
                    </span>
                  </div>
                  <div className="kv">
                    <span>This Chart Bars</span>
                    <span className="mono">{activeChartPerf?.barCount ?? '—'}</span>
                  </div>
                  <div className="kv">
                    <span>This Chart Last Render</span>
                    <span className="mono">
                      {activeChartPerf ? `${activeChartPerf.lastRenderMs.toFixed(2)} ms` : '—'}
                    </span>
                  </div>
                  <div className="kv">
                    <span>This Chart Avg Render</span>
                    <span className="mono">
                      {activeChartPerf ? `${activeChartPerf.avgRenderMs.toFixed(2)} ms` : '—'}
                    </span>
                  </div>
                  <div className="kv">
                    <span>Last Indicator Pass</span>
                    <span className="mono">
                      {activeChartPerf ? `${activeChartPerf.lastIndicatorMs.toFixed(2)} ms` : '—'}
                    </span>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                  <button
                    type="button"
                    style={{ flex: 1, justifyContent: 'center', border: '1px solid var(--border-strong)' }}
                    onClick={() => setPerfNonce((n) => n + 1)}
                  >
                    <RefreshCw size={11} /> Refresh
                  </button>
                  <button
                    type="button"
                    style={{ flex: 1, justifyContent: 'center', border: '1px solid var(--border)' }}
                    onClick={() => {
                      sharedIndicatorCache.clearAll();
                      setPerfNonce((n) => n + 1);
                      onNotify?.('Cleared shared indicator cache');
                    }}
                  >
                    <Trash2 size={11} /> Clear Cache
                  </button>
                </div>
              </SettingsSection>
              </div>
              <div className="muted" style={{ fontSize: 10, lineHeight: 1.45 }}>
                Historical loading depth is controlled globally under Global Settings → Data &amp; Historical Loading.
              </div>
            </>
          )}
            </>
          )}
        </div>
      </div>

      {/* Footer */}
      <div
        style={{
          padding: '8px 12px',
          borderTop: '1px solid var(--border)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          background: 'var(--bg-elevated)',
          flexShrink: 0,
        }}
      >
        <button
          type="button"
          onClick={handleResetActiveCategory}
          style={{ fontSize: 10.5, border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
        >
          <RotateCcw size={11} /> Reset Section
        </button>
        <button
          type="button"
          className="btn-insert"
          onClick={onClose}
          style={{ fontSize: 10.5, padding: '4px 12px' }}
        >
          Done
        </button>
      </div>
    </aside>
  );
};
