import React, { useRef } from 'react';
import {
  BarChart3,
  Bell,
  BookOpen,
  CalendarDays,
  Code2,
  Crosshair,
  HelpCircle,
  Layers,
  LayoutGrid,
  Pin,
  PinOff,
  Settings,
  Sigma,
  Sparkles,
  X,
} from 'lucide-react';
import type { FeedMode, MarketType, SeriesType, UiThemeId } from '../types/mevo';

interface TopBarProps {
  activeSymbol: string;
  activeMarket: MarketType;
  seriesType?: SeriesType;
  feedMode: FeedMode;
  wsConnected?: boolean;
  replayActive: boolean;
  bottomCollapsed: boolean;
  rightCollapsed: boolean;
  aiOpen: boolean;
  insertOpen?: boolean;
  insertBtnRef: React.RefObject<HTMLButtonElement | null>;
  onOpenSymbolSearch: () => void;
  onFeedModeChange: (mode: FeedMode) => void;
  onToggleInsert: () => void;
  onOpenIndicators: () => void;
  onToggleReplay: () => void;
  onImportFile: (file: File) => void;
  onSaveWorkspace: () => void;
  onOpenWorkspaces?: () => void;
  onOpenSettings?: () => void;
  onOpenShortcuts: () => void;
  onOpenScriptStudio?: () => void;
  onOpenQuantLab?: () => void;
  onOpenScanner?: () => void;
  onOpenCalendar?: () => void;
  onOpenFundamentals?: () => void;
  onOpenJournal?: () => void;
  onOpenIntelligence?: () => void;
  uiTheme?: UiThemeId;
  onToggleTheme?: () => void;
  onOpenNotificationCentre?: () => void;
  unreadNotificationsCount?: number;
  notificationCentreOpen?: boolean;
  onToggleBottom: () => void;
  onToggleAi: () => void;
  onToggleRight: () => void;
  mobileModulesOpen?: boolean;
  activeModuleCount?: number;
  mobileChartOnTop?: boolean;
  onToggleMobileModules?: () => void;
  onToggleMobileChartOnTop?: () => void;
  onExitActiveModule?: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeSymbol,
  activeMarket,
  seriesType,
  feedMode,
  wsConnected = false,
  replayActive,
  bottomCollapsed,
  rightCollapsed,
  aiOpen,
  insertOpen = false,
  insertBtnRef,
  onOpenSymbolSearch,
  onFeedModeChange,
  onToggleInsert,
  onOpenIndicators,
  onToggleReplay,
  onImportFile,
  onSaveWorkspace,
  onOpenWorkspaces,
  onOpenSettings,
  onOpenShortcuts,
  onOpenScriptStudio,
  onOpenQuantLab,
  onOpenScanner,
  onOpenCalendar,
  onOpenFundamentals,
  onOpenJournal,
  onOpenIntelligence,
  uiTheme = 'modern',
  onToggleTheme,
  onOpenNotificationCentre,
  unreadNotificationsCount = 0,
  notificationCentreOpen = false,
  onToggleBottom,
  onToggleAi,
  onToggleRight,
  mobileModulesOpen = false,
  activeModuleCount = 0,
  mobileChartOnTop = true,
  onToggleMobileModules,
  onToggleMobileChartOnTop,
  onExitActiveModule,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);

  const mktTag =
    activeMarket === 'usdm'
      ? 'USD-M'
      : activeMarket === 'coinm'
        ? 'COIN-M'
        : activeMarket === 'synthetic'
          ? 'DEMO'
          : activeMarket === 'csv'
            ? 'CSV'
            : 'SPOT';

  const dotClass =
    feedMode === 'disconnected'
      ? 'off'
      : feedMode === 'synthetic'
        ? 'sim'
        : wsConnected
          ? ''
          : 'sim';

  return (
    <header className="mevo-topbar">
      <div className="tb-group tb-group-left">
        <div className="brand">
          <svg viewBox="0 0 24 24" fill="none" stroke="#2563EB" strokeWidth="2">
            <title>MEVO logo</title>
            <path d="M3 17l5-9 4 6 4-8 5 11" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M3 20h18" strokeOpacity="0.45" />
          </svg>
          <span className="brand-word">MEVO</span>
        </div>
        <button type="button"
          className="tb-symbol-btn"
          onClick={onOpenSymbolSearch}
          title="Search Binance Spot, USD-M, COIN-M or Synthetic Symbols"
          style={{
            fontFamily: 'var(--font-mono)',
            fontWeight: 600,
            minWidth: 138,
            justifyContent: 'space-between',
            border: '1px solid var(--border-strong)',
            background: '#090D16',
            color: 'var(--text-primary)',
          }}
        >
          <span className="tb-symbol-label">
            {activeSymbol} · <span style={{ color: 'var(--brass-bright)', fontSize: 11 }}>{mktTag}</span>
            {seriesType === 'continuous' && <span className="muted" style={{ fontSize: 11 }}> CONT</span>}
          </span>
          <span className="muted">⌄</span>
        </button>
        <div className="divider-v tb-desktop-only" />
        <button type="button"
          ref={insertBtnRef}
          className={`btn-insert tb-desktop-only ${insertOpen ? 'active' : ''}`}
          onClick={onToggleInsert}
          title="Insert / Split / Load Chart (Alt+I)"
        >
          + INSERT CHART
        </button>
        <button type="button" className="tb-desktop-only" onClick={onOpenIndicators} title="Indicator Engineering Library">
          Indicators
        </button>
        {onOpenScriptStudio && (
          <button type="button"
            className="tb-desktop-only"
            onClick={onOpenScriptStudio}
            title="MEVO Script Studio — Custom Indicator Development Environment"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              color: '#2EC4B6',
              fontWeight: 600,
            }}
          >
            <Code2 size={12} style={{ color: '#2EC4B6' }} /> Script Studio
          </button>
        )}
        {onOpenQuantLab && (
          <button type="button"
            className="tb-desktop-only"
            onClick={onOpenQuantLab}
            title="MEVO Quant Research Lab — Backtesting, Optimization, Walk-Forward & Monte Carlo"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              color: '#60A5FA',
              fontWeight: 600,
            }}
          >
            <Sigma size={12} style={{ color: '#60A5FA' }} /> Quant Lab
          </button>
        )}
        {onOpenScanner && (
          <button type="button"
            className="tb-desktop-only"
            onClick={onOpenScanner}
            title="MEVO Market Scanner, Multi-Market Screener & Intelligence Engine"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              color: '#F59E0B',
              fontWeight: 600,
            }}
          >
            <Crosshair size={12} style={{ color: '#F59E0B' }} /> Scanner
          </button>
        )}
        {onOpenCalendar && (
          <button type="button"
            className="tb-desktop-only"
            onClick={onOpenCalendar}
            title="Institutional Macroeconomic Calendar & Surprise Engine"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              color: '#34D399',
              fontWeight: 600,
            }}
          >
            <CalendarDays size={12} /> Calendar
          </button>
        )}
        {onOpenFundamentals && (
          <button type="button"
            className="tb-desktop-only"
            onClick={onOpenFundamentals}
            title="Multi-Asset Fundamental Intelligence & Valuation Terminal"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              color: '#A78BFA',
              fontWeight: 600,
            }}
          >
            <BarChart3 size={12} /> Fundamentals
          </button>
        )}
        {onOpenJournal && (
          <button type="button"
            className="tb-desktop-only"
            onClick={onOpenJournal}
            title="Trading Journal, Trade Import, Calendar Heatmap & Performance Analytics"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              color: '#FBBF24',
              fontWeight: 600,
            }}
          >
            <BookOpen size={12} /> Journal
          </button>
        )}
        {onOpenIntelligence && (
          <button type="button"
            className="tb-desktop-only"
            onClick={onOpenIntelligence}
            title="Institutional Intelligence Hub — Evidence Engine, Regime, AI Chart Builder, Cross-Market & Research Packages"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              color: 'var(--accent-purple)',
              fontWeight: 600,
            }}
          >
            <Layers size={12} style={{ color: 'var(--brass)' }} /> Intelligence
          </button>
        )}
        <button type="button"
          className={`tb-desktop-only ${replayActive ? 'active' : ''}`}
          onClick={onToggleReplay}
          title="Historical Market Replay Engine (Timestamp-Synced, No Look-Ahead)"
        >
          Replay
        </button>
        <button type="button"
          className="tb-desktop-only"
          onClick={() => fileRef.current?.click()}
          title="Import Binance 12-col CSV archive (ms or µs) or OHLCV JSON/CSV"
        >
          Import CSV
        </button>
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
            <option value="binance-spot">BINANCE SPOT {wsConnected && feedMode === 'binance-spot' ? '· WS LIVE' : '· ARCHIVE+REST'}</option>
            <option value="binance-usdm">BINANCE USDⓈ-M FUTURES</option>
            <option value="binance-coinm">BINANCE COIN-M FUTURES</option>
            <option value="synthetic">SYNTHETIC RESEARCH DEMO (SIM)</option>
            <option value="disconnected">FEED DISCONNECTED · N/A</option>
          </select>
        </div>
        <button type="button" className="tb-desktop-only" onClick={onSaveWorkspace} title="Save Current Workspace State">
          Save WS
        </button>
        {onOpenWorkspaces && (
          <button type="button" className="tb-desktop-only" onClick={onOpenWorkspaces} title="Manage Saved Workspaces">
            Workspaces
          </button>
        )}
        {onToggleTheme && (
          <button type="button"
            onClick={onToggleTheme}
            title={`Switch UI Theme (Current: ${uiTheme === 'legacy' ? 'Legacy Theme' : 'Modern Theme'})`}
            className="mono tb-desktop-only"
            style={{
              fontSize: 11,
              fontWeight: 500,
              borderColor: 'var(--border-strong)',
              color: uiTheme === 'legacy' ? '#93C5FD' : 'var(--brass-bright)',
              padding: '4px 8px',
            }}
          >
            {uiTheme === 'legacy' ? 'Legacy' : 'Modern'}
          </button>
        )}
        {onOpenSettings && (
          <button type="button" className="tb-desktop-only" onClick={onOpenSettings} title="Global Application Settings" aria-label="Global Settings">
            <Settings size={13} />
          </button>
        )}
        <button type="button" className="tb-desktop-only" onClick={onOpenShortcuts} title="Keyboard Shortcuts" aria-label="Keyboard Shortcuts">
          <HelpCircle size={13} />
        </button>
        {onOpenNotificationCentre && (
          <button type="button"
            className={`tb-desktop-only ${notificationCentreOpen ? 'active' : ''}`}
            onClick={onOpenNotificationCentre}
            title="Notification Centre & Alert Delivery Preferences"
            aria-label="Notification Centre"
            style={{ position: 'relative' }}
          >
            <Bell size={13} />
            {unreadNotificationsCount > 0 && (
              <span
                className="mono"
                style={{
                  background: '#EF4444',
                  color: '#FFFFFF',
                  fontSize: 11,
                  fontWeight: 600,
                  borderRadius: 8,
                  padding: '0 5px',
                  lineHeight: '15px',
                }}
              >
                {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
              </span>
            )}
          </button>
        )}
        <button type="button" className={`tb-desktop-only ${!bottomCollapsed ? 'active' : ''}`} onClick={onToggleBottom} title="Toggle Bottom Dock">
          Dock
        </button>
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
        <button type="button" className={`tb-desktop-only ${!rightCollapsed ? 'active' : ''}`} onClick={onToggleRight} title="Toggle Right Sidebar">
          Sidebar
        </button>
      </div>
    </header>
  );
};
