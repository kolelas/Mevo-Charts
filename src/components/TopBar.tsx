import React, { useRef } from 'react';
import { INSTRUMENTS } from '../engine/marketData';

interface TopBarProps {
  activeSymbol: string;
  feedMode: 'synthetic' | 'disconnected';
  replayActive: boolean;
  bottomCollapsed: boolean;
  rightCollapsed: boolean;
  aiOpen: boolean;
  insertOpen?: boolean;
  insertBtnRef: React.RefObject<HTMLButtonElement | null>;
  onSymbolChange: (sym: string) => void;
  onToggleInsert: () => void;
  onOpenIndicators: () => void;
  onToggleReplay: () => void;
  onImportFile: (file: File) => void;
  onToggleFeed: () => void;
  onSaveWorkspace: () => void;
  onOpenShortcuts: () => void;
  onToggleBottom: () => void;
  onToggleAi: () => void;
  onToggleRight: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeSymbol,
  feedMode,
  replayActive,
  bottomCollapsed,
  rightCollapsed,
  aiOpen,
  insertOpen = false,
  insertBtnRef,
  onSymbolChange,
  onToggleInsert,
  onOpenIndicators,
  onToggleReplay,
  onImportFile,
  onToggleFeed,
  onSaveWorkspace,
  onOpenShortcuts,
  onToggleBottom,
  onToggleAi,
  onToggleRight,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);

  return (
    <header className="mevo-topbar">
      <div className="tb-group">
        <div className="brand">
          <svg viewBox="0 0 24 24" fill="none" stroke="#2563EB" strokeWidth="2">
            <path d="M3 17l5-9 4 6 4-8 5 11" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M3 20h18" strokeOpacity="0.45" />
          </svg>
          <span className="brand-word">MEVO</span>
        </div>
        <select
          value={activeSymbol}
          onChange={(e) => onSymbolChange(e.target.value)}
          title="Active Chart Symbol"
          style={{ fontFamily: 'var(--font-mono)', fontWeight: 600, minWidth: 115 }}
        >
          {INSTRUMENTS.map((i) => (
            <option key={i.symbol} value={i.symbol}>
              {i.symbol} · {i.assetClass}
            </option>
          ))}
        </select>
        <div className="divider-v" />
        <button
          ref={insertBtnRef}
          className={`btn-insert ${insertOpen ? 'active' : ''}`}
          onClick={onToggleInsert}
          title="Insert / Split / Load Chart (Alt+I)"
        >
          + INSERT CHART
        </button>
        <button onClick={onOpenIndicators} title="Indicator Library">
          Indicators
        </button>
        <button className={replayActive ? 'active' : ''} onClick={onToggleReplay} title="Historical Bar Replay">
          Replay
        </button>
        <button onClick={() => fileRef.current?.click()} title="Import real OHLC CSV/JSON data">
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

      <div className="tb-group">
        <button className="feed-pill" onClick={onToggleFeed} title="Toggle Data Adapter">
          <span className={`feed-dot ${feedMode === 'synthetic' ? 'sim' : 'off'}`} />
          <span>{feedMode === 'synthetic' ? 'SYNTHETIC RESEARCH FEED · DELAYED' : 'FEED DISCONNECTED · N/A'}</span>
        </button>
        <button onClick={onSaveWorkspace} title="Save Workspace Layout">
          Save WS
        </button>
        <button onClick={onOpenShortcuts} title="Keyboard Shortcuts">
          ?
        </button>
        <button className={!bottomCollapsed ? 'active' : ''} onClick={onToggleBottom} title="Toggle Bottom Dock">
          Dock
        </button>
        <button className={`btn-insert ${aiOpen ? 'active' : ''}`} onClick={onToggleAi} title="Open MEVO AI Copilot Drawer">
          ✦ MEVO AI
        </button>
        <button className={!rightCollapsed ? 'active' : ''} onClick={onToggleRight} title="Toggle Right Sidebar">
          Sidebar
        </button>
      </div>
    </header>
  );
};
