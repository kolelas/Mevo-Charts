import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Database,
  Keyboard,
  LayoutPanelLeft,
  Palette,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Volume2,
  X,
} from 'lucide-react';
import {
  DEFAULT_NOTIFICATION_PREFS,
  getBrowserNotificationPermission,
  playTestAlertChime,
  requestBrowserNotificationPermission,
  type AlertPriority,
  type NotificationPreferences,
} from '../engine/alerts';
import { detectShortcutConflicts } from '../engine/shortcuts';
import { resetAllSettings, resetSettingsCategory } from '../engine/storage';
import { ALL_TIMEFRAMES } from '../engine/timeframes';
import type {
  BottomTab,
  ChartType,
  DrawingLineStyle,
  LayoutCount,
  MevoSettings,
  RightTab,
  SettingsCategory,
  ShortcutBinding,
  WorkspaceRecord,
} from '../types/mevo';
import {
  matchesSettingsQuery,
  ScopeBadge,
  SettingsColorRow,
  SettingsRow,
  SettingsSearchBar,
  SettingsSection,
  SettingsToggle,
} from './settings/SettingsPrimitives';

type GlobalSettingsTab = SettingsCategory | 'notifications' | 'shortcuts';

interface SettingsModalProps {
  open: boolean;
  settings: MevoSettings;
  workspaces: WorkspaceRecord[];
  storageWarning: string | null;
  initialTab?: GlobalSettingsTab;
  notificationPreferences?: NotificationPreferences;
  onUpdateNotificationPreferences?: (prefs: NotificationPreferences) => void;
  onOpenNotificationCentre?: () => void;
  shortcuts?: ShortcutBinding[];
  onOpenShortcuts?: () => void;
  onResetShortcuts?: () => void;
  onOpenWorkspaces?: () => void;
  onClose: () => void;
  onUpdateSettings: (next: MevoSettings) => void;
  onApplyAppearanceToFocusedChart?: () => void;
}

const TABS: Array<{
  id: GlobalSettingsTab;
  label: string;
  desc: string;
  icon: React.FC<{ size?: number }>;
  keywords: string;
}> = [
  {
    id: 'general',
    label: 'General & Startup',
    desc: 'Default market provider, symbol, timeframe, and workspace restoration.',
    icon: Settings,
    keywords: 'provider symbol timeframe chart type startup workspace restore',
  },
  {
    id: 'appearance',
    label: 'Appearance & Defaults',
    desc: 'Default chart colors, grid, crosshair, axes, and watermark inherited by unoverridden charts.',
    icon: Palette,
    keywords: 'theme modern legacy bull bear candle background grid solid dashed dotted crosshair decimal price watermark axis',
  },
  {
    id: 'behaviour',
    label: 'Chart Defaults & Sync',
    desc: 'Default scaling, visible bar count, analytical overlays, and workspace synchronization.',
    icon: SlidersHorizontal,
    keywords: 'auto scale log view count vp volume profile sessions structure smc drawings sync crosshair symbol timeframe range',
  },
  {
    id: 'data',
    label: 'Data & History',
    desc: 'Historical archive loading depth, freshness timestamps, and quality flags.',
    icon: Database,
    keywords: 'history depth archive rest freshness quality gap resampled',
  },
  {
    id: 'notifications',
    label: 'Notifications & Alerts',
    desc: 'Authoritative delivery preferences shared with the Notification Centre.',
    icon: Bell,
    keywords: 'notification alert sound chime volume desktop permission quiet hours utc priority',
  },
  {
    id: 'interface',
    label: 'Interface & Docks',
    desc: 'Startup UI theme, grid layout, dock dimensions, and panel collapse states.',
    icon: LayoutPanelLeft,
    keywords: 'theme modern legacy layout dock right bottom width height collapse scanner book depth alerts',
  },
  {
    id: 'shortcuts',
    label: 'Keyboard Shortcuts',
    desc: 'Global keybindings, conflict diagnostics, and quick access to the rebinding editor.',
    icon: Keyboard,
    keywords: 'shortcut keybinding hotkey keyboard conflict rebind',
  },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  workspaces,
  storageWarning,
  initialTab = 'general',
  notificationPreferences,
  onUpdateNotificationPreferences,
  onOpenNotificationCentre,
  shortcuts = [],
  onOpenShortcuts,
  onResetShortcuts,
  onOpenWorkspaces,
  onClose,
  onUpdateSettings,
  onApplyAppearanceToFocusedChart,
}) => {
  const [tab, setTab] = useState<GlobalSettingsTab>(initialTab);
  const [query, setQuery] = useState('');
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [permState, setPermState] = useState(() => getBrowserNotificationPermission());

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setPermState(getBrowserNotificationPermission());
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const visibleTabs = useMemo(() => {
    const q = query.trim();
    if (!q) return TABS;
    return TABS.filter((t) => matchesSettingsQuery(q, t.label, t.desc, t.keywords));
  }, [query]);

  const shortcutConflicts = useMemo(() => detectShortcutConflicts(shortcuts), [shortcuts]);
  const conflictCount = Object.keys(shortcutConflicts).length;

  if (!open) return null;

  const effectiveTab: GlobalSettingsTab = visibleTabs.some((t) => t.id === tab)
    ? tab
    : (visibleTabs[0]?.id ?? tab);
  const activeMeta = TABS.find((t) => t.id === effectiveTab) || TABS[0];

  const update = <K extends SettingsCategory>(
    section: K,
    patch: Partial<MevoSettings[K]>
  ) => {
    onUpdateSettings({
      ...settings,
      [section]: {
        ...settings[section],
        ...patch,
      },
    });
  };

  const isCoreCategory = (t: GlobalSettingsTab): t is SettingsCategory =>
    t === 'general' || t === 'appearance' || t === 'behaviour' || t === 'data' || t === 'interface';

  return (
    /* biome-ignore lint/a11y/noStaticElementInteractions: modal backdrop dismisses dialog when clicking outside panel */
    <div
      role="presentation"
      className="modal-bg"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-label="Global Settings"
        className="modal"
        style={{
          maxWidth: 820,
          width: '94vw',
          height: 'min(82vh, 660px)',
          maxHeight: '88vh',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {/* Header */}
        <div
          className="modal-hdr"
          style={{ gap: 12, flexWrap: 'wrap', padding: '12px 16px' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Settings size={16} style={{ color: 'var(--brass-bright)' }} />
            <h3 style={{ fontSize: 16 }}>Global Settings</h3>
            <ScopeBadge scope="global" label="Application Scope" />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, maxWidth: 280 }}>
            <div style={{ flex: 1 }}>
              <SettingsSearchBar
                value={query}
                onChange={setQuery}
                placeholder="Search global settings…"
              />
            </div>
            <button type="button" onClick={onClose} aria-label="Close Settings">
              <X size={16} />
            </button>
          </div>
        </div>

        {storageWarning && (
          <div
            style={{
              padding: '8px 16px',
              background: 'rgba(226,168,86,0.14)',
              borderBottom: '1px solid rgba(226,168,86,0.35)',
              color: 'var(--warn)',
              fontSize: 11.5,
            }}
          >
            Storage notice: {storageWarning}
          </div>
        )}

        {/* Body */}
        <div style={{ flex: 1, display: 'flex', minHeight: 0, overflow: 'hidden' }}>
          {/* Category rail */}
          <nav
            aria-label="Global settings categories"
            style={{
              width: 212,
              flexShrink: 0,
              borderRight: '1px solid var(--border)',
              background: 'rgba(6, 8, 14, 0.45)',
              padding: '8px',
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
              overflowY: 'auto',
            }}
          >
            {visibleTabs.length === 0 ? (
              <div className="muted" style={{ fontSize: 11.5, padding: 8 }}>
                No matching categories
              </div>
            ) : (
              visibleTabs.map((t) => {
                const Icon = t.icon;
                const isActive = t.id === effectiveTab;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id)}
                    className={isActive ? 'active' : ''}
                    aria-current={isActive ? 'page' : undefined}
                    style={{
                      width: '100%',
                      justifyContent: 'flex-start',
                      padding: '8px 12px',
                      borderRadius: 5,
                      fontSize: 12.5,
                      fontWeight: isActive ? 600 : 500,
                      gap: 8,
                    }}
                  >
                    <Icon size={14} />
                    <span className="truncate">{t.label}</span>
                  </button>
                );
              })
            )}
          </nav>

          {/* Content pane */}
          <div
            style={{
              flex: 1,
              minWidth: 0,
              overflowY: 'auto',
              padding: '16px 20px',
              display: 'flex',
              flexDirection: 'column',
              gap: 16,
            }}
          >
            <div style={{ paddingBottom: 10, borderBottom: '1px solid var(--border)' }}>
              <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--text-primary)' }}>
                {activeMeta.label}
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 4 }}>
                {activeMeta.desc}
              </div>
            </div>

            {effectiveTab === 'general' && (
              <>
                <SettingsSection title="Default Market & Chart" scope="global">
                  <SettingsRow label="Default Provider" desc="Market feed used when creating a new blank workspace">
                    <select
                      value={settings.general.defaultProviderId}
                      onChange={(e) =>
                        update('general', {
                          defaultProviderId: e.target.value as MevoSettings['general']['defaultProviderId'],
                        })
                      }
                    >
                      <option value="binance-spot">Binance Spot</option>
                      <option value="binance-usdm">Binance USDⓈ-M Futures</option>
                      <option value="binance-coinm">Binance COIN-M Futures</option>
                      <option value="synthetic-demo">Synthetic Research Demo</option>
                    </select>
                  </SettingsRow>
                  <SettingsRow label="Default Symbol">
                    <input
                      type="text"
                      value={settings.general.defaultSymbol}
                      onChange={(e) =>
                        update('general', { defaultSymbol: e.target.value.toUpperCase() })
                      }
                      style={{ width: 130, fontFamily: 'var(--font-mono)' }}
                    />
                  </SettingsRow>
                  <SettingsRow label="Default Timeframe">
                    <select
                      value={settings.general.defaultTimeframe}
                      onChange={(e) =>
                        update('general', {
                          defaultTimeframe: e.target.value as MevoSettings['general']['defaultTimeframe'],
                        })
                      }
                    >
                      {ALL_TIMEFRAMES.map((tf) => (
                        <option key={tf} value={tf}>
                          {tf}
                        </option>
                      ))}
                    </select>
                  </SettingsRow>
                  <SettingsRow label="Default Chart Type">
                    <select
                      value={settings.general.defaultChartType}
                      onChange={(e) =>
                        update('general', { defaultChartType: e.target.value as ChartType })
                      }
                    >
                      <option value="candle">Candlesticks</option>
                      <option value="heikin">Heikin-Ashi</option>
                      <option value="bar">OHLC Bars</option>
                      <option value="line">Line</option>
                      <option value="area">Area</option>
                    </select>
                  </SettingsRow>
                </SettingsSection>

                <SettingsSection title="Startup & Workspace Recovery" scope="global">
                  <SettingsRow
                    label="Restore Last Workspace on Refresh"
                    desc="Automatically reopens the most recently active workspace"
                  >
                    <SettingsToggle
                      label="Restore Last Workspace"
                      checked={settings.general.restoreLastWorkspace}
                      onChange={(next) => update('general', { restoreLastWorkspace: next })}
                    />
                  </SettingsRow>
                  <SettingsRow
                    label="Fallback Startup Workspace"
                    desc="Used when auto-restore is disabled"
                  >
                    <select
                      value={settings.general.defaultWorkspaceId || ''}
                      onChange={(e) =>
                        update('general', { defaultWorkspaceId: e.target.value || null })
                      }
                      style={{ maxWidth: 180 }}
                    >
                      <option value="">None (Fresh Chart)</option>
                      {workspaces.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                    </select>
                  </SettingsRow>
                  {onOpenWorkspaces && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenWorkspaces();
                      }}
                      style={{
                        marginTop: 6,
                        justifyContent: 'center',
                        border: 'none',
                        background: 'rgba(255, 255, 255, 0.07)',
                        padding: '5px 10px',
                      }}
                    >
                      Open Workspace Manager…
                    </button>
                  )}
                </SettingsSection>
              </>
            )}

            {effectiveTab === 'appearance' && (
              <>
                <SettingsSection
                  title="Default Chart Styling"
                  subtitle="Precedence: Global Default → Workspace → Per-Chart Override"
                  scope="global"
                >
                  <SettingsColorRow
                    label="Bullish Candle Color"
                    value={settings.appearance.bullColor}
                    onChange={(v) => update('appearance', { bullColor: v })}
                  />
                  <SettingsColorRow
                    label="Bearish Candle Color"
                    value={settings.appearance.bearColor}
                    onChange={(v) => update('appearance', { bearColor: v })}
                  />
                  <SettingsRow
                    label="Custom Canvas Background"
                    desc={
                      settings.appearance.bgColorIsCustom
                        ? 'Custom default color active'
                        : 'Inherits active UI theme background'
                    }
                  >
                    <input
                      type="color"
                      value={settings.appearance.bgColor}
                      aria-label="Default Background Color"
                      onChange={(e) =>
                        update('appearance', { bgColor: e.target.value, bgColorIsCustom: true })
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
                    {settings.appearance.bgColorIsCustom && (
                      <button
                        type="button"
                        onClick={() => update('appearance', { bgColorIsCustom: false })}
                        style={{ fontSize: 11, border: 'none', background: 'rgba(255,255,255,0.06)', padding: '3px 8px' }}
                      >
                        Use Theme
                      </button>
                    )}
                  </SettingsRow>
                  <SettingsRow label={`Default Candle Opacity (${Math.round((settings.appearance.candleOpacity ?? 1) * 100)}%)`}>
                    <input
                      type="range"
                      min={0.2}
                      max={1}
                      step={0.05}
                      value={settings.appearance.candleOpacity ?? 1}
                      onChange={(e) =>
                        update('appearance', { candleOpacity: Number(e.target.value) })
                      }
                      style={{ width: 100 }}
                    />
                  </SettingsRow>
                  <SettingsRow label="Default Grid Lines">
                    <SettingsToggle
                      label="Default Grid Lines"
                      checked={settings.appearance.showGrid}
                      onChange={(next) => update('appearance', { showGrid: next })}
                    />
                  </SettingsRow>
                  <SettingsRow label="Default Grid Line Style">
                    <select
                      value={settings.appearance.gridStyle ?? 'solid'}
                      aria-label="Default Grid Line Style"
                      onChange={(e) =>
                        update('appearance', { gridStyle: e.target.value as DrawingLineStyle })
                      }
                    >
                      <option value="solid">Solid</option>
                      <option value="dashed">Dashed</option>
                      <option value="dotted">Dotted</option>
                    </select>
                  </SettingsRow>
                  <SettingsRow label="Default Crosshair Style">
                    <select
                      value={settings.appearance.crosshairStyle ?? 'dashed'}
                      aria-label="Default Crosshair Style"
                      onChange={(e) =>
                        update('appearance', { crosshairStyle: e.target.value as DrawingLineStyle })
                      }
                    >
                      <option value="dashed">Dashed</option>
                      <option value="solid">Solid</option>
                      <option value="dotted">Dotted</option>
                    </select>
                  </SettingsRow>
                </SettingsSection>

                <SettingsSection title="Default Display & Axes" scope="global">
                  <SettingsRow label="Price Decimal Precision">
                    <select
                      value={settings.appearance.priceDecimalsMode}
                      onChange={(e) =>
                        update('appearance', {
                          priceDecimalsMode: e.target.value as MevoSettings['appearance']['priceDecimalsMode'],
                        })
                      }
                    >
                      <option value="auto">Auto (Instrument Tick)</option>
                      <option value="fixed2">Fixed 2</option>
                      <option value="fixed4">Fixed 4</option>
                      <option value="fixed6">Fixed 6</option>
                    </select>
                  </SettingsRow>
                  <SettingsRow label="Show Time Axis">
                    <SettingsToggle
                      label="Show Time Axis"
                      checked={settings.appearance.showTimeAxis}
                      onChange={(next) => update('appearance', { showTimeAxis: next })}
                    />
                  </SettingsRow>
                  <SettingsRow label="Show Last Price Line">
                    <SettingsToggle
                      label="Show Last Price Line"
                      checked={settings.appearance.showLastPriceLine !== false}
                      onChange={(next) => update('appearance', { showLastPriceLine: next })}
                    />
                  </SettingsRow>
                  <SettingsRow label="Show Last Price Label">
                    <SettingsToggle
                      label="Show Last Price Label"
                      checked={settings.appearance.showLastPriceLabel !== false}
                      onChange={(next) => update('appearance', { showLastPriceLabel: next })}
                    />
                  </SettingsRow>
                  <SettingsRow label="Show Previous Close Line">
                    <SettingsToggle
                      label="Show Previous Close Line"
                      checked={Boolean(settings.appearance.showPrevCloseLine)}
                      onChange={(next) => update('appearance', { showPrevCloseLine: next })}
                    />
                  </SettingsRow>
                  <SettingsRow label="Show Live Bid / Ask Lines">
                    <SettingsToggle
                      label="Show Live Bid / Ask Lines"
                      checked={Boolean(settings.appearance.showBidAskLines)}
                      onChange={(next) => update('appearance', { showBidAskLines: next })}
                    />
                  </SettingsRow>
                  <SettingsRow label="Show Chart Markers">
                    <SettingsToggle
                      label="Show Chart Markers"
                      checked={settings.appearance.showMarkers}
                      onChange={(next) => update('appearance', { showMarkers: next })}
                    />
                  </SettingsRow>
                  <SettingsRow label="Show Watermark">
                    <SettingsToggle
                      label="Show Watermark"
                      checked={Boolean(settings.appearance.showWatermark)}
                      onChange={(next) => update('appearance', { showWatermark: next })}
                    />
                  </SettingsRow>
                </SettingsSection>

                {onApplyAppearanceToFocusedChart && (
                  <button
                    type="button"
                    onClick={onApplyAppearanceToFocusedChart}
                    style={{
                      justifyContent: 'center',
                      border: 'none',
                      background: 'rgba(255, 255, 255, 0.07)',
                      padding: '6px 10px',
                      color: 'var(--brass-bright)',
                    }}
                  >
                    Apply These Defaults to Focused Chart (Clear Per-Chart Style Overrides)
                  </button>
                )}
              </>
            )}

            {effectiveTab === 'behaviour' && (
              <>
                <SettingsSection title="Default Scale & Overlays" scope="global">
                  <SettingsRow label="Auto-Scale Enabled by Default">
                    <SettingsToggle
                      label="Default Auto-Scale"
                      checked={settings.behaviour.defaultAutoScale}
                      onChange={(next) => update('behaviour', { defaultAutoScale: next })}
                    />
                  </SettingsRow>
                  <SettingsRow label="Logarithmic Scale by Default">
                    <SettingsToggle
                      label="Default Log Scale"
                      checked={settings.behaviour.defaultLogScale}
                      onChange={(next) => update('behaviour', { defaultLogScale: next })}
                    />
                  </SettingsRow>
                  <SettingsRow label="Default Visible Bars">
                    <input
                      type="number"
                      min={20}
                      max={450}
                      value={settings.behaviour.defaultViewCount}
                      onChange={(e) =>
                        update('behaviour', {
                          defaultViewCount: Math.max(20, Math.min(450, Number(e.target.value) || 140)),
                        })
                      }
                      style={{ width: 72 }}
                    />
                  </SettingsRow>
                  <SettingsRow label="Show Volume Profile by Default">
                    <SettingsToggle
                      label="Default Volume Profile"
                      checked={settings.behaviour.defaultShowVP}
                      onChange={(next) => update('behaviour', { defaultShowVP: next })}
                    />
                  </SettingsRow>
                  <SettingsRow label="Show Session Bands by Default">
                    <SettingsToggle
                      label="Default Session Bands"
                      checked={settings.behaviour.defaultShowSessions}
                      onChange={(next) => update('behaviour', { defaultShowSessions: next })}
                    />
                  </SettingsRow>
                  <SettingsRow label="Show Market Structure (SMC) by Default">
                    <SettingsToggle
                      label="Default Market Structure"
                      checked={settings.behaviour.defaultShowStructure}
                      onChange={(next) => update('behaviour', { defaultShowStructure: next })}
                    />
                  </SettingsRow>
                  <SettingsRow label="Show Drawings by Default">
                    <SettingsToggle
                      label="Default Show Drawings"
                      checked={settings.behaviour.defaultShowDrawings}
                      onChange={(next) => update('behaviour', { defaultShowDrawings: next })}
                    />
                  </SettingsRow>
                </SettingsSection>

                <SettingsSection
                  title="Default Multi-Chart Sync"
                  subtitle="Live toggles are in the Chart SubBar & Chart Settings Centre"
                  scope="global"
                >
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
                        checked={settings.behaviour.defaultSync[k]}
                        onChange={(next) =>
                          update('behaviour', {
                            defaultSync: { ...settings.behaviour.defaultSync, [k]: next },
                          })
                        }
                      />
                    </SettingsRow>
                  ))}
                </SettingsSection>
              </>
            )}

            {effectiveTab === 'data' && (
              <SettingsSection title="Historical Loading & Integrity" scope="global">
                <SettingsRow
                  label="History Load Depth"
                  desc="Deep Archive combines official historical zip archives with REST gap-fill"
                >
                  <select
                    value={settings.data.historyLoadDepth}
                    onChange={(e) =>
                      update('data', {
                        historyLoadDepth: e.target.value as MevoSettings['data']['historyLoadDepth'],
                      })
                    }
                  >
                    <option value="deep-archive">Deep Archive + REST</option>
                    <option value="standard">Standard</option>
                    <option value="rest-only">REST Only (Fastest)</option>
                  </select>
                </SettingsRow>
                <SettingsRow
                  label="Show Data Freshness"
                  desc="Displays elapsed time since latest quote or candle update"
                >
                  <SettingsToggle
                    label="Show Data Freshness"
                    checked={settings.data.showDataFreshness}
                    onChange={(next) => update('data', { showDataFreshness: next })}
                  />
                </SettingsRow>
                <SettingsRow
                  label="Show Data Quality Flags"
                  desc="Marks missing intervals, synthetic mode, or partial footprint coverage"
                >
                  <SettingsToggle
                    label="Show Data Quality Flags"
                    checked={settings.data.showDataQualityFlags}
                    onChange={(next) => update('data', { showDataQualityFlags: next })}
                  />
                </SettingsRow>
                <SettingsRow
                  label="Show RESAMPLED Labels"
                  desc="Indicates derived timeframes built from finer source bars"
                >
                  <SettingsToggle
                    label="Show RESAMPLED Labels"
                    checked={settings.data.preferredResamplingLabel}
                    onChange={(next) => update('data', { preferredResamplingLabel: next })}
                  />
                </SettingsRow>
              </SettingsSection>
            )}

            {effectiveTab === 'notifications' && (
              <>
                {notificationPreferences && onUpdateNotificationPreferences ? (
                  <>
                    <SettingsSection
                      title="Delivery Channels"
                      subtitle="Synced live with Notification Centre"
                      scope="global"
                    >
                      <SettingsRow label="In-App Alert Banner & Inbox">
                        <SettingsToggle
                          label="In-App Alert Banner"
                          checked={notificationPreferences.inAppEnabled}
                          onChange={(next) =>
                            onUpdateNotificationPreferences({
                              ...notificationPreferences,
                              inAppEnabled: next,
                            })
                          }
                        />
                      </SettingsRow>
                      <SettingsRow label="WebAudio Trigger Chime">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <input
                            type="range"
                            min={0.05}
                            max={1}
                            step={0.05}
                            value={notificationPreferences.soundVolume}
                            aria-label="Alert Chime Volume"
                            onChange={(e) =>
                              onUpdateNotificationPreferences({
                                ...notificationPreferences,
                                soundVolume: Number(e.target.value),
                              })
                            }
                            style={{ width: 80 }}
                          />
                          <button
                            type="button"
                            onClick={() => playTestAlertChime(notificationPreferences.soundVolume)}
                            style={{ fontSize: 11.5, border: 'none', background: 'rgba(255,255,255,0.06)', padding: '3px 8px' }}
                          >
                            <Volume2 size={12} /> Test
                          </button>
                          <SettingsToggle
                            label="WebAudio Trigger Chime"
                            checked={notificationPreferences.soundEnabled}
                            onChange={(next) =>
                              onUpdateNotificationPreferences({
                                ...notificationPreferences,
                                soundEnabled: next,
                              })
                            }
                          />
                        </div>
                      </SettingsRow>
                      <SettingsRow
                        label="Browser Desktop Notifications"
                        desc={`Permission: ${permState}`}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          {permState !== 'granted' && permState !== 'unsupported' && (
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await requestBrowserNotificationPermission();
                                setPermState(res);
                                if (res === 'granted') {
                                  onUpdateNotificationPreferences({
                                    ...notificationPreferences,
                                    desktopEnabled: true,
                                  });
                                }
                              }}
                              style={{ fontSize: 11.5, color: 'var(--bull)', border: 'none', background: 'rgba(46,196,182,0.12)', padding: '3px 8px' }}
                            >
                              Allow
                            </button>
                          )}
                          <SettingsToggle
                            label="Browser Desktop Notifications"
                            checked={notificationPreferences.desktopEnabled}
                            onChange={(next) =>
                              onUpdateNotificationPreferences({
                                ...notificationPreferences,
                                desktopEnabled: next,
                              })
                            }
                          />
                        </div>
                      </SettingsRow>
                    </SettingsSection>

                    <SettingsSection title="Priority & Quiet Hours (UTC)" scope="global">
                      <SettingsRow label="Minimum Priority for Sound & Desktop">
                        <select
                          value={notificationPreferences.minPriority}
                          onChange={(e) =>
                            onUpdateNotificationPreferences({
                              ...notificationPreferences,
                              minPriority: e.target.value as AlertPriority,
                            })
                          }
                        >
                          <option value="low">Low (All)</option>
                          <option value="medium">Medium &amp; Higher</option>
                          <option value="high">High &amp; Critical</option>
                          <option value="critical">Critical Only</option>
                        </select>
                      </SettingsRow>
                      <SettingsRow label="Mute During Quiet Hours (UTC)">
                        <SettingsToggle
                          label="Quiet Hours"
                          checked={notificationPreferences.quietHoursEnabled}
                          onChange={(next) =>
                            onUpdateNotificationPreferences({
                              ...notificationPreferences,
                              quietHoursEnabled: next,
                            })
                          }
                        />
                      </SettingsRow>
                      {notificationPreferences.quietHoursEnabled && (
                        <>
                          <SettingsRow label="Quiet Hours Window (UTC)">
                            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                              <input
                                type="number"
                                min={0}
                                max={23}
                                value={notificationPreferences.quietStartHourUtc}
                                onChange={(e) =>
                                  onUpdateNotificationPreferences({
                                    ...notificationPreferences,
                                    quietStartHourUtc: Math.max(0, Math.min(23, Number(e.target.value) || 0)),
                                  })
                                }
                                style={{ width: 52 }}
                              />
                              <span className="muted">to</span>
                              <input
                                type="number"
                                min={0}
                                max={23}
                                value={notificationPreferences.quietEndHourUtc}
                                onChange={(e) =>
                                  onUpdateNotificationPreferences({
                                    ...notificationPreferences,
                                    quietEndHourUtc: Math.max(0, Math.min(23, Number(e.target.value) || 0)),
                                  })
                                }
                                style={{ width: 52 }}
                              />
                            </div>
                          </SettingsRow>
                          <SettingsRow label="Allow Critical Alerts in Quiet Hours">
                            <SettingsToggle
                              label="Allow Critical Alerts in Quiet Hours"
                              checked={notificationPreferences.allowCriticalInQuietHours}
                              onChange={(next) =>
                                onUpdateNotificationPreferences({
                                  ...notificationPreferences,
                                  allowCriticalInQuietHours: next,
                                })
                              }
                            />
                          </SettingsRow>
                        </>
                      )}
                    </SettingsSection>
                  </>
                ) : (
                  <div className="muted" style={{ fontSize: 12 }}>
                    Alert notification preferences are managed in the Notification Centre.
                  </div>
                )}

                {onOpenNotificationCentre && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenNotificationCentre();
                    }}
                    style={{
                      justifyContent: 'center',
                      border: 'none',
                      background: 'rgba(255, 255, 255, 0.07)',
                      padding: '5px 10px',
                    }}
                  >
                    Open Notification Centre &amp; Delivery Providers…
                  </button>
                )}
              </>
            )}

            {effectiveTab === 'interface' && (
              <SettingsSection title="Theme & Startup Layout" scope="global">
                <SettingsRow label="Application UI Theme" desc="Modern (obsidian/violet) or Legacy (terminal blue)">
                  <select
                    value={settings.interface.uiTheme || 'modern'}
                    onChange={(e) =>
                      update('interface', {
                        uiTheme: e.target.value === 'legacy' ? 'legacy' : 'modern',
                      })
                    }
                  >
                    <option value="modern">Modern</option>
                    <option value="legacy">Legacy</option>
                  </select>
                </SettingsRow>
                <SettingsRow label="Preferred Startup Grid Layout">
                  <select
                    value={settings.interface.preferredStartupLayout}
                    onChange={(e) =>
                      update('interface', {
                        preferredStartupLayout: Number(e.target.value) as LayoutCount,
                      })
                    }
                  >
                    {([1, 2, 4, 6, 8] as LayoutCount[]).map((n) => (
                      <option key={n} value={n}>
                        {n} Chart{n > 1 ? 's' : ''}
                      </option>
                    ))}
                  </select>
                </SettingsRow>
                <SettingsRow label="Default Right Sidebar Tab">
                  <select
                    value={settings.interface.defaultRightTab}
                    onChange={(e) =>
                      update('interface', { defaultRightTab: e.target.value as RightTab })
                    }
                  >
                    <option value="scanner">Scanner</option>
                    <option value="book">Order Book</option>
                    <option value="footprint">Footprint</option>
                    <option value="data">Object Tree / Data</option>
                    <option value="journal">Journal</option>
                  </select>
                </SettingsRow>
                <SettingsRow label="Default Bottom Dock Tab">
                  <select
                    value={settings.interface.defaultBottomTab}
                    onChange={(e) =>
                      update('interface', { defaultBottomTab: e.target.value as BottomTab })
                    }
                  >
                    <option value="depth">Depth / Heatmap</option>
                    <option value="alerts">Alerts</option>
                    <option value="analytics">Analytics</option>
                    <option value="calendar">Calendar</option>
                  </select>
                </SettingsRow>
                <SettingsRow label="Right Sidebar Default Width (px)">
                  <input
                    type="number"
                    min={240}
                    max={540}
                    value={settings.interface.defaultRightWidth}
                    onChange={(e) =>
                      update('interface', {
                        defaultRightWidth: Math.max(240, Math.min(540, Number(e.target.value) || 330)),
                      })
                    }
                    style={{ width: 72 }}
                  />
                </SettingsRow>
                <SettingsRow label="Bottom Dock Default Height (px)">
                  <input
                    type="number"
                    min={90}
                    max={380}
                    value={settings.interface.defaultBottomHeight}
                    onChange={(e) =>
                      update('interface', {
                        defaultBottomHeight: Math.max(90, Math.min(380, Number(e.target.value) || 195)),
                      })
                    }
                    style={{ width: 72 }}
                  />
                </SettingsRow>
                <SettingsRow label="Collapse Right Sidebar on Fresh Launch">
                  <SettingsToggle
                    label="Collapse Right Sidebar"
                    checked={settings.interface.defaultRightCollapsed}
                    onChange={(next) => update('interface', { defaultRightCollapsed: next })}
                  />
                </SettingsRow>
                <SettingsRow label="Collapse Bottom Dock on Fresh Launch">
                  <SettingsToggle
                    label="Collapse Bottom Dock"
                    checked={settings.interface.defaultBottomCollapsed}
                    onChange={(next) => update('interface', { defaultBottomCollapsed: next })}
                  />
                </SettingsRow>
              </SettingsSection>
            )}

            {effectiveTab === 'shortcuts' && (
              <SettingsSection
                title={`Active Bindings (${shortcuts.length})`}
                subtitle={
                  conflictCount > 0
                    ? `${conflictCount} conflicting keybinding${conflictCount > 1 ? 's' : ''} detected`
                    : 'No keybinding conflicts detected'
                }
                scope="global"
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3, maxHeight: 280, overflowY: 'auto' }}>
                  {shortcuts.map((s) => (
                    <div
                      key={s.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '6px 0',
                        borderBottom: '1px solid rgba(255,255,255,0.03)',
                        fontSize: 12,
                      }}
                    >
                      <span>{s.label}</span>
                      <span
                        className="mono"
                        style={{
                          fontSize: 11,
                          padding: '2px 8px',
                          borderRadius: 4,
                          border: 'none',
                          background: 'rgba(255, 255, 255, 0.06)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        {s.key || 'Unbound'}
                      </span>
                    </div>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                  {onOpenShortcuts && (
                    <button
                      type="button"
                      className="btn-insert"
                      style={{ flex: 1, justifyContent: 'center' }}
                      onClick={() => {
                        onClose();
                        onOpenShortcuts();
                      }}
                    >
                      Open Shortcut Rebinding Editor…
                    </button>
                  )}
                  {onResetShortcuts && (
                    <button
                      type="button"
                      onClick={onResetShortcuts}
                      style={{ border: 'none', background: 'rgba(255,255,255,0.06)' }}
                    >
                      <RotateCcw size={11} /> Reset Shortcuts
                    </button>
                  )}
                </div>
              </SettingsSection>
            )}
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '12px 16px',
            borderTop: '1px solid var(--border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            background: 'var(--bg-elevated)',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {isCoreCategory(effectiveTab) && (
              <button
                type="button"
                onClick={() => onUpdateSettings(resetSettingsCategory(settings, effectiveTab))}
                style={{ fontSize: 11.5, border: 'none', background: 'rgba(255,255,255,0.06)', padding: '4px 10px' }}
              >
                <RotateCcw size={12} /> Reset {activeMeta.label.split(' ')[0]}
              </button>
            )}
            {effectiveTab === 'notifications' && onUpdateNotificationPreferences && (
              <button
                type="button"
                title="Resets notification delivery preferences without deleting alert rules or trigger history"
                onClick={() => onUpdateNotificationPreferences({ ...DEFAULT_NOTIFICATION_PREFS })}
                style={{ fontSize: 11.5, border: 'none', background: 'rgba(255,255,255,0.06)', padding: '4px 10px' }}
              >
                <RotateCcw size={12} /> Reset Notifications
              </button>
            )}
            {!confirmResetAll ? (
              <button
                type="button"
                onClick={() => setConfirmResetAll(true)}
                style={{ fontSize: 11.5, color: 'var(--bear)', border: 'none', background: 'rgba(224,90,90,0.1)', padding: '4px 10px' }}
              >
                Reset All
              </button>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 11.5, color: 'var(--bear)' }}>Reset all global prefs?</span>
                <button
                  type="button"
                  onClick={() => {
                    onUpdateSettings(resetAllSettings());
                    setConfirmResetAll(false);
                  }}
                  style={{ fontSize: 11.5, border: 'none', background: 'rgba(224,90,90,0.18)', color: 'var(--bear)', padding: '3px 8px' }}
                >
                  Confirm
                </button>
                <button type="button" onClick={() => setConfirmResetAll(false)} style={{ fontSize: 11.5, padding: '3px 8px' }}>
                  Cancel
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            className="btn-insert"
            onClick={onClose}
            style={{ fontSize: 12.5, padding: '6px 16px' }}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
