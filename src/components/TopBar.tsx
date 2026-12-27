import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Bookmark,
  CandlestickChart,
  ChevronDown,
  CloudUpload,
  LayoutGrid,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Pin,
  PinOff,
  PlusCircle,
  Redo2,
  Rewind,
  Search,
  Settings,
  Sparkles,
  Square,
  TrendingUp,
  Undo2,
  X,
} from 'lucide-react';
import { CHART_TYPE_DOCS, isTransformedChartType } from '../engine/chartTypes';
import {
  ALL_TIMEFRAMES,
  CUSTOM_RESAMPLED_TIMEFRAMES,
  PRIMARY_UI_TIMEFRAMES,
} from '../engine/timeframes';
import type {
  ChartType,
  FeedMode,
  MagnetMode,
  MarketType,
  PriceScaleMode,
  Timeframe,
  UiThemeId,
} from '../types/mevo';

interface TopBarProps {
  activeSymbol: string;
  activeMarket: MarketType;
  activeTf: Timeframe;
  chartType: ChartType;
  feedMode: FeedMode;
  wsConnected?: boolean;
  replayActive: boolean;
  aiOpen: boolean;
  insertOpen?: boolean;
  insertBtnRef: React.RefObject<HTMLButtonElement | null>;
  canUndo?: boolean;
  canRedo?: boolean;
  showFeedWidget?: boolean;
  logScale?: boolean;
  scaleMode?: PriceScaleMode;
  autoScale?: boolean;
  showVP?: boolean;
  showSessions?: boolean;
  showFootprint?: boolean;
  magnetMode?: MagnetMode;
  isMaximized?: boolean;
  chartConfigOpen?: boolean;
  showUtcClock?: boolean;
  onOpenSymbolSearch: () => void;
  onOpenCompare?: () => void;
  onTfChange: (tf: Timeframe) => void;
  onTypeChange: (type: ChartType) => void;
  onFeedModeChange: (mode: FeedMode) => void;
  onToggleInsert: () => void;
  onOpenIndicators: () => void;
  onToggleReplay: () => void;
  onUndoDraw?: () => void;
  onRedoDraw?: () => void;
  onToggleLog?: () => void;
  onScaleModeChange?: (mode: PriceScaleMode) => void;
  onResetAutoScale?: () => void;
  onToggleVP?: () => void;
  onToggleSessions?: () => void;
  onToggleFootprint?: () => void;
  onOpenChartConfig?: () => void;
  onToggleMaximize?: () => void;
  onImportFile: (file: File) => void;
  onSaveWorkspace: () => void;
  onOpenWorkspaces?: () => void;
  onOpenSettings?: () => void;
  onOpenShortcuts: () => void;
  onOpenDriveExport?: () => void;
  uiTheme?: UiThemeId;
  onToggleTheme?: () => void;
  onOpenNotificationCentre?: () => void;
  unreadNotificationsCount?: number;
  notificationCentreOpen?: boolean;
  onToggleAi: () => void;
  mobileModulesOpen?: boolean;
  activeModuleCount?: number;
  mobileChartOnTop?: boolean;
  onToggleMobileModules?: () => void;
  onToggleMobileChartOnTop?: () => void;
  onExitActiveModule?: () => void;
}

const UtcClock: React.FC = () => {
  const [clock, setClock] = useState(() => 'UTC ' + new Date().toISOString().slice(11, 19));
  useEffect(() => {
    const id = window.setInterval(() => {
      setClock('UTC ' + new Date().toISOString().slice(11, 19));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);
  return (
    <span className="mono muted whitespace-nowrap shrink-0" style={{ fontSize: 11 }}>
      {clock}
    </span>
  );
};

interface FixedPopoverPos {
  top: number;
  left?: number;
  right?: number;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeSymbol,
  activeMarket,
  activeTf,
  chartType,
  feedMode,
  wsConnected = false,
  replayActive,
  aiOpen,
  insertOpen = false,
  insertBtnRef,
  canUndo = false,
  canRedo = false,
  showFeedWidget = false,
  logScale = false,
  scaleMode,
  autoScale = true,
  showVP = true,
  showSessions = true,
  showFootprint = false,
  magnetMode = 'off',
  isMaximized = false,
  chartConfigOpen = false,
  showUtcClock = true,
  onOpenSymbolSearch,
  onOpenCompare,
  onTfChange,
  onTypeChange,
  onFeedModeChange,
  onToggleInsert,
  onOpenIndicators,
  onToggleReplay,
  onUndoDraw,
  onRedoDraw,
  onToggleLog,
  onScaleModeChange,
  onResetAutoScale,
  onToggleVP,
  onToggleSessions,
  onToggleFootprint,
  onOpenChartConfig,
  onToggleMaximize,
  onImportFile,
  onSaveWorkspace,
  onOpenWorkspaces,
  onOpenSettings,
  onOpenShortcuts,
  onOpenDriveExport,
  uiTheme = 'modern',
  onToggleTheme,
  onOpenNotificationCentre,
  unreadNotificationsCount = 0,
  notificationCentreOpen = false,
  onToggleAi,
  mobileModulesOpen = false,
  activeModuleCount = 0,
  mobileChartOnTop = true,
  onToggleMobileModules,
  onToggleMobileChartOnTop,
  onExitActiveModule,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const tfMenuRef = useRef<HTMLDivElement>(null);
  const tfBtnRef = useRef<HTMLButtonElement>(null);
  const styleMenuRef = useRef<HTMLDivElement>(null);
  const styleBtnRef = useRef<HTMLButtonElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);

  const [tfOpen, setTfOpen] = useState(false);
  const [styleOpen, setStyleOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [tfPos, setTfPos] = useState<FixedPopoverPos>({ top: 78, left: 120 });
  const [stylePos, setStylePos] = useState<FixedPopoverPos>({ top: 78, left: 180 });
  const [morePos, setMorePos] = useState<FixedPopoverPos>({ top: 78, right: 16 });

  useEffect(() => {
    if (!tfOpen && !styleOpen && !moreOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (tfOpen && !tfMenuRef.current?.contains(target)) setTfOpen(false);
      if (styleOpen && !styleMenuRef.current?.contains(target)) setStyleOpen(false);
      if (moreOpen && !moreMenuRef.current?.contains(target)) setMoreOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setTfOpen(false);
        setStyleOpen(false);
        setMoreOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [tfOpen, styleOpen, moreOpen]);

  const dotClass =
    feedMode === 'disconnected'
      ? 'off'
      : feedMode === 'synthetic'
        ? 'sim'
        : wsConnected
          ? ''
          : 'sim';

  const effectiveMode: PriceScaleMode = scaleMode || (logScale ? 'log' : 'normal');
  const isResampledActive = CUSTOM_RESAMPLED_TIMEFRAMES.includes(activeTf);
  const transformed = isTransformedChartType(chartType);

  const computeLeftPos = (btn: HTMLButtonElement | null, minW: number): FixedPopoverPos => {
    if (!btn) return { top: 78, left: 120 };
    const rect = btn.getBoundingClientRect();
    const maxLeft = Math.max(8, window.innerWidth - minW - 12);
    return {
      top: rect.bottom + 6,
      left: Math.min(Math.max(8, rect.left), maxLeft),
    };
  };

  const computeRightPos = (btn: HTMLButtonElement | null): FixedPopoverPos => {
    if (!btn) return { top: 78, right: 16 };
    const rect = btn.getBoundingClientRect();
    return {
      top: rect.bottom + 6,
      right: Math.max(8, window.innerWidth - rect.right),
    };
  };

  return (
    <header className="mevo-topbar mevo-topbar-clean">
      <div className="tb-group tb-group-left">
        {/* Symbol Search + Compare Overlay */}
        <button
          type="button"
          className="tb-cmd-btn tb-sym-search-btn"
          onClick={onOpenSymbolSearch}
          title="Search Symbols (Alt+K)"
        >
          <Search size={13} className="tb-cmd-ico-muted" />
          <span className="tb-sym-txt">{activeSymbol}</span>
        </button>

        {onOpenCompare && (
          <button
            type="button"
            className="tb-cmd-icon-btn tb-desktop-only"
            onClick={onOpenCompare}
            title="Compare or Add Overlay Symbol"
            aria-label="Compare Symbol"
          >
            <PlusCircle size={14} />
          </button>
        )}

        <div className="divider-v tb-desktop-only" />

        {/* Collapsible Timeframe Box */}
        <div className="tb-pop-anchor tb-desktop-only" ref={tfMenuRef}>
          <button
            ref={tfBtnRef}
            type="button"
            className={`tb-cmd-btn tb-tf-box-btn ${tfOpen ? 'active' : ''}`}
            onClick={() => {
              setStyleOpen(false);
              setMoreOpen(false);
              setTfPos(computeLeftPos(tfBtnRef.current, 260));
              setTfOpen((v) => !v);
            }}
            title="Collapsible Timeframe Selector"
            aria-expanded={tfOpen}
          >
            <span className="mono">{activeTf}</span>
            <ChevronDown size={12} className="tb-cmd-ico-muted" />
          </button>

          {tfOpen && (
            <div
              className="tb-dropdown-menu tb-tf-menu"
              style={{ position: 'fixed', top: tfPos.top, left: tfPos.left }}
            >
              <div className="tb-dd-hdr">Quick Timeframes</div>
              <div className="tb-tf-grid">
                {PRIMARY_UI_TIMEFRAMES.map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    className={`tb-tf-opt featured ${activeTf === tf ? 'active' : ''}`}
                    onClick={() => {
                      onTfChange(tf);
                      setTfOpen(false);
                    }}
                    title={`Switch timeframe to ${tf}`}
                  >
                    {tf}
                  </button>
                ))}
              </div>
              <div className="mpm-sep" />
              <div className="tb-dd-hdr">All Timeframes</div>
              <div className="tb-tf-grid">
                {ALL_TIMEFRAMES.map((tf) => {
                  const disabled = tf === '1s' && activeMarket !== 'spot';
                  const resampled = CUSTOM_RESAMPLED_TIMEFRAMES.includes(tf);
                  return (
                    <button
                      key={`all-${tf}`}
                      type="button"
                      disabled={disabled}
                      className={`tb-tf-opt ${activeTf === tf ? 'active' : ''}`}
                      onClick={() => {
                        onTfChange(tf);
                        setTfOpen(false);
                      }}
                      title={resampled ? `${tf} (Resampled)` : tf}
                    >
                      {tf}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="divider-v tb-desktop-only" />

        {/* Chart Style Icon Button */}
        <div className="tb-pop-anchor tb-desktop-only" ref={styleMenuRef}>
          <button
            ref={styleBtnRef}
            type="button"
            className={`tb-cmd-icon-btn ${styleOpen ? 'active' : ''}`}
            onClick={() => {
              setTfOpen(false);
              setMoreOpen(false);
              setStylePos(computeLeftPos(styleBtnRef.current, 210));
              setStyleOpen((v) => !v);
            }}
            title="Chart Style"
            aria-label="Chart Style"
          >
            <CandlestickChart size={15} />
          </button>

          {styleOpen && (
            <div
              className="tb-dropdown-menu tb-style-menu"
              style={{ position: 'fixed', top: stylePos.top, left: stylePos.left }}
            >
              <div className="tb-dd-hdr">Chart Style</div>
              {CHART_TYPE_DOCS.map((doc) => (
                <button
                  key={doc.id}
                  type="button"
                  className={`tb-dd-item ${chartType === doc.id ? 'active' : ''}`}
                  onClick={() => {
                    onTypeChange(doc.id);
                    setStyleOpen(false);
                  }}
                >
                  <span>{doc.label}</span>
                  {doc.isTransformed && <span className="tb-dd-tag">DERIVED</span>}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="divider-v tb-desktop-only" />

        {/* Layout Selector Square */}
        <button
          type="button"
          ref={insertBtnRef}
          className={`tb-cmd-icon-btn tb-desktop-only ${insertOpen ? 'active' : ''}`}
          onClick={onToggleInsert}
          title="Multi-Chart Layout & Workspaces (Alt+I)"
          aria-label="Multi-Chart Layout"
        >
          <Square size={13} />
        </button>

        <div className="divider-v tb-desktop-only" />

        {/* Indicators Dropdown + Bookmark Save */}
        <button
          type="button"
          className="tb-cmd-btn tb-desktop-only"
          onClick={onOpenIndicators}
          title="Indicators & Strategies"
        >
          <TrendingUp size={14} />
          <span>Indicators</span>
          <ChevronDown size={12} className="tb-cmd-ico-muted" />
        </button>

        <button
          type="button"
          className="tb-cmd-icon-btn tb-desktop-only"
          onClick={onSaveWorkspace}
          title="Save Current Workspace"
          aria-label="Save Workspace"
        >
          <Bookmark size={14} />
        </button>

        <div className="divider-v tb-desktop-only" />

        {/* Replay */}
        <button
          type="button"
          className={`tb-cmd-btn tb-desktop-only ${replayActive ? 'active' : ''}`}
          onClick={onToggleReplay}
          title="Historical Market Replay Engine (Timestamp-Synced)"
        >
          <Rewind size={13} />
          <span>Replay</span>
        </button>

        <div className="divider-v tb-desktop-only" />

        {/* Undo / Redo */}
        {onUndoDraw && (
          <button
            type="button"
            className="tb-cmd-icon-btn tb-desktop-only"
            onClick={onUndoDraw}
            disabled={!canUndo}
            title="Undo Drawing (Ctrl+Z)"
            aria-label="Undo"
          >
            <Undo2 size={14} />
          </button>
        )}
        {onRedoDraw && (
          <button
            type="button"
            className="tb-cmd-icon-btn tb-desktop-only"
            onClick={onRedoDraw}
            disabled={!canRedo}
            title="Redo Drawing (Ctrl+Y)"
            aria-label="Redo"
          >
            <Redo2 size={14} />
          </button>
        )}

        <div className="divider-v tb-desktop-only" />

        {/* Consolidated Chart Axis & Overlays (moved from SubBar) */}
        {onScaleModeChange ? (
          <select
            className="tb-desktop-only tb-scale-select"
            value={effectiveMode}
            onChange={(e) => onScaleModeChange(e.target.value as PriceScaleMode)}
            title="Price Scale Mode"
            aria-label="Price Scale Mode"
          >
            <option value="normal">Lin</option>
            <option value="log">Log</option>
            <option value="percent">%</option>
            <option value="indexed100">Idx100</option>
          </select>
        ) : (
          onToggleLog && (
            <button
              type="button"
              className={`tb-cmd-btn tb-compact-btn tb-desktop-only ${logScale ? 'active' : ''}`}
              onClick={onToggleLog}
              title="Toggle Logarithmic Scale"
            >
              Log
            </button>
          )
        )}

        {onResetAutoScale && (
          <button
            type="button"
            className={`tb-cmd-btn tb-compact-btn tb-desktop-only ${autoScale ? 'active' : ''}`}
            onClick={onResetAutoScale}
            title="Fit & Auto Scale Price Axis"
          >
            Auto
          </button>
        )}

        <div className="divider-v tb-desktop-only" />

        {onToggleVP && (
          <button
            type="button"
            className={`tb-cmd-btn tb-compact-btn tb-desktop-only ${showVP ? 'active' : ''}`}
            onClick={onToggleVP}
            title="Volume Profile (POC / VAH / VAL)"
          >
            VP
          </button>
        )}

        {onToggleSessions && (
          <button
            type="button"
            className={`tb-cmd-btn tb-compact-btn tb-desktop-only ${showSessions ? 'active' : ''}`}
            onClick={onToggleSessions}
            title="Session Overlays"
          >
            Sessions
          </button>
        )}

        {onToggleFootprint && (
          <button
            type="button"
            className={`tb-cmd-btn tb-compact-btn tb-desktop-only ${showFootprint ? 'active' : ''}`}
            onClick={onToggleFootprint}
            title="Trade-Derived Footprint Overlay"
          >
            FP
          </button>
        )}

        {(isResampledActive || transformed) && (
          <span
            className="mono muted tb-desktop-only whitespace-nowrap shrink-0"
            style={{ fontSize: 10.5, marginLeft: 4 }}
            title={
              isResampledActive && transformed
                ? 'Deterministically resampled bars · Derived price transform'
                : isResampledActive
                  ? 'Deterministically aggregated from Binance base candles'
                  : 'Derived/transformed price series — non-native fills'
            }
          >
            {[isResampledActive ? 'Resampled' : '', transformed ? 'Derived' : '']
              .filter(Boolean)
              .join(' · ')}
          </span>
        )}

        <input
          ref={fileRef}
          type="file"
          accept=".csv,.json"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onImportFile(f);
            e.target.value = '';
          }}
        />
      </div>

      <div className="tb-group tb-group-right">
        {magnetMode !== 'off' && (
          <span
            className="mono tb-desktop-only whitespace-nowrap shrink-0"
            style={{ fontSize: 11, color: '#2EC4B6', marginRight: 2 }}
            title="Active Drawing Magnet Snap"
          >
            MAG · {magnetMode.toUpperCase()}
          </span>
        )}

        {onOpenChartConfig && (
          <button
            type="button"
            className={`tb-cmd-btn tb-compact-btn tb-desktop-only ${chartConfigOpen ? 'active' : ''}`}
            onClick={onOpenChartConfig}
            aria-label="Chart Settings Centre"
            title="Chart Settings Centre (Style, Scales, Sessions, Events & Appearances)"
          >
            <Settings size={12} />
            <span className="tb-hide-sm">Chart</span>
          </button>
        )}

        {onToggleMaximize && (
          <button
            type="button"
            className={`tb-cmd-icon-btn tb-desktop-only ${isMaximized ? 'active' : ''}`}
            onClick={onToggleMaximize}
            aria-label={isMaximized ? 'Restore Layout' : 'Maximize Active Chart'}
            title={isMaximized ? 'Restore Grid Layout (Alt+Enter)' : 'Maximize Active Chart (Alt+Enter)'}
          >
            {isMaximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
        )}

        {showUtcClock && (
          <div className="tb-desktop-only" style={{ display: 'inline-flex', alignItems: 'center' }}>
            <div className="divider-v" />
            <UtcClock />
          </div>
        )}

        {/* Optional Feed Widget toggled from "+" -> Widgets */}
        {showFeedWidget && (
          <div className="feed-pill tb-desktop-only" title="Select Active Market Data Source">
            <span className={`feed-dot ${dotClass}`} />
            <select
              value={feedMode}
              onChange={(e) => onFeedModeChange(e.target.value as FeedMode)}
              style={{
                background: 'transparent',
                border: 'none',
                padding: 0,
                fontFamily: 'var(--font-mono)',
                fontSize: 11,
                fontWeight: 500,
                color: 'var(--text-primary)',
                cursor: 'pointer',
              }}
            >
              <option value="binance-spot">SPOT {wsConnected && feedMode === 'binance-spot' ? '· LIVE' : '· REST'}</option>
              <option value="binance-usdm">USD-M</option>
              <option value="binance-coinm">COIN-M</option>
              <option value="synthetic">DEMO (SIM)</option>
              <option value="disconnected">OFFLINE</option>
            </select>
          </div>
        )}

        {onOpenNotificationCentre && unreadNotificationsCount > 0 && (
          <button
            type="button"
            className={`tb-cmd-icon-btn tb-desktop-only ${notificationCentreOpen ? 'active' : ''}`}
            onClick={onOpenNotificationCentre}
            title="Unread Notifications"
            aria-label="Notifications"
            style={{ position: 'relative' }}
          >
            <Bell size={13} />
            <span
              className="mono"
              style={{
                background: '#EF4444',
                color: '#FFFFFF',
                fontSize: 10,
                fontWeight: 600,
                borderRadius: 8,
                padding: '0 4px',
                lineHeight: '14px',
                marginLeft: 2,
              }}
            >
              {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
            </span>
          </button>
        )}

        {onOpenDriveExport && (
          <button
            type="button"
            className="tb-cmd-icon-btn tb-desktop-only"
            onClick={onOpenDriveExport}
            title="Send Screenshot Audit to Google Drive"
            aria-label="Send to Google Drive"
          >
            <CloudUpload size={14} />
          </button>
        )}

        {/* Overflow Utilities Menu (CSV, Workspaces, Theme, Shortcuts, Settings) */}
        <div className="tb-pop-anchor tb-desktop-only" ref={moreMenuRef}>
          <button
            ref={moreBtnRef}
            type="button"
            className={`tb-cmd-icon-btn ${moreOpen ? 'active' : ''}`}
            onClick={() => {
              setTfOpen(false);
              setStyleOpen(false);
              setMorePos(computeRightPos(moreBtnRef.current));
              setMoreOpen((v) => !v);
            }}
            title="Feed, Workspaces, CSV Import & Settings"
            aria-label="More options"
          >
            <MoreHorizontal size={15} />
          </button>

          {moreOpen && (
            <div
              className="tb-dropdown-menu tb-more-menu"
              style={{ position: 'fixed', top: morePos.top, right: morePos.right, left: 'auto' }}
            >
              <div className="tb-dd-hdr">Market Feed</div>
              <div className="tb-dd-feed-wrap">
                <span className={`feed-dot ${dotClass}`} />
                <select
                  value={feedMode}
                  onChange={(e) => {
                    onFeedModeChange(e.target.value as FeedMode);
                    setMoreOpen(false);
                  }}
                >
                  <option value="binance-spot">BINANCE SPOT</option>
                  <option value="binance-usdm">BINANCE USDⓈ-M</option>
                  <option value="binance-coinm">BINANCE COIN-M</option>
                  <option value="synthetic">SYNTHETIC DEMO</option>
                  <option value="disconnected">DISCONNECTED</option>
                </select>
              </div>
              <div className="mpm-sep" />
              {onOpenWorkspaces && (
                <button
                  type="button"
                  className="tb-dd-item"
                  onClick={() => {
                    setMoreOpen(false);
                    onOpenWorkspaces();
                  }}
                >
                  <span>Workspaces Manager…</span>
                </button>
              )}
              <button
                type="button"
                className="tb-dd-item"
                onClick={() => {
                  setMoreOpen(false);
                  fileRef.current?.click();
                }}
              >
                <span>Import CSV / JSON Archive…</span>
              </button>
              {onOpenDriveExport && (
                <button
                  type="button"
                  className="tb-dd-item"
                  onClick={() => {
                    setMoreOpen(false);
                    onOpenDriveExport();
                  }}
                >
                  <span>Send Audit Files to Google Drive…</span>
                  <CloudUpload size={12} className="tb-cmd-ico-muted" />
                </button>
              )}
              {onOpenNotificationCentre && (
                <button
                  type="button"
                  className="tb-dd-item"
                  onClick={() => {
                    setMoreOpen(false);
                    onOpenNotificationCentre();
                  }}
                >
                  <span>Notification Centre</span>
                  {unreadNotificationsCount > 0 && (
                    <span className="tb-dd-tag">{unreadNotificationsCount}</span>
                  )}
                </button>
              )}
              {onToggleTheme && (
                <button
                  type="button"
                  className="tb-dd-item"
                  onClick={() => {
                    setMoreOpen(false);
                    onToggleTheme();
                  }}
                >
                  <span>Theme: {uiTheme === 'legacy' ? 'Legacy' : 'Modern'}</span>
                </button>
              )}
              <button
                type="button"
                className="tb-dd-item"
                onClick={() => {
                  setMoreOpen(false);
                  onOpenShortcuts();
                }}
              >
                <span>Keyboard Shortcuts</span>
              </button>
              {onOpenSettings && (
                <button
                  type="button"
                  className="tb-dd-item"
                  onClick={() => {
                    setMoreOpen(false);
                    onOpenSettings();
                  }}
                >
                  <span>Settings</span>
                  <Settings size={12} className="tb-cmd-ico-muted" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Mobile quick controls */}
        {onToggleMobileChartOnTop && (
          <button
            type="button"
            className={`tb-mobile-only tb-pin-btn ${mobileChartOnTop ? 'active' : ''}`}
            onClick={onToggleMobileChartOnTop}
            title={mobileChartOnTop ? 'Disable Chart on Top of Modules' : 'Enable Chart on Top of Modules'}
            aria-label={mobileChartOnTop ? 'Disable chart on top' : 'Enable chart on top'}
            aria-pressed={mobileChartOnTop}
          >
            {mobileChartOnTop ? <Pin size={13} /> : <PinOff size={13} />}
            <span className="tb-hide-xs">Top</span>
          </button>
        )}
        {onToggleMobileModules && (
          <button
            type="button"
            className={`tb-mobile-only tb-modules-btn ${mobileModulesOpen ? 'active' : ''}`}
            onClick={onToggleMobileModules}
            title="Launch or exit modules"
            aria-label="Modules menu"
            aria-expanded={mobileModulesOpen}
          >
            <LayoutGrid size={13} />
            <span className="tb-hide-xs">Modules</span>
            {activeModuleCount > 0 && (
              <span className="tb-mod-badge mono">{activeModuleCount}</span>
            )}
          </button>
        )}
        {onExitActiveModule && activeModuleCount > 0 && !mobileModulesOpen && (
          <button
            type="button"
            className="tb-mobile-only tb-exit-btn"
            onClick={onExitActiveModule}
            title="Exit active module"
            aria-label="Exit active module"
          >
            <X size={13} />
          </button>
        )}

        <button
          type="button"
          className={`btn-insert tb-ai-btn ${aiOpen ? 'active' : ''}`}
          onClick={onToggleAi}
          title="Open MEVO AI Copilot Drawer"
          aria-label="MEVO AI"
        >
          <Sparkles size={12} />
          <span className="tb-ai-label-full">MEVO AI</span>
          <span className="tb-ai-label-short">AI</span>
        </button>
      </div>
    </header>
  );
};
