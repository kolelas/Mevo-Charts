import React, { useEffect } from 'react';
import {
  Bell,
  Layers,
  PanelBottom,
  Pin,
  PinOff,
  X,
} from 'lucide-react';

export interface MobileModuleItem {
  id: string;
  label: string;
  shortDesc?: string;
  category: 'analysis' | 'ai' | 'panels' | 'workspace';
  icon: React.ReactNode;
  isOpen: boolean;
  accent?: string;
  badge?: string | number;
  onLaunch: () => void;
  onExit?: () => void;
}

interface MobileModulesSheetProps {
  open: boolean;
  modules: MobileModuleItem[];
  chartOnTop: boolean;
  chartHeightPct: 30 | 38 | 48;
  onToggleChartOnTop: () => void;
  onChangeChartHeightPct: (pct: 30 | 38 | 48) => void;
  onExitAll: () => void;
  onClose: () => void;
}

const CATEGORY_META: { id: MobileModuleItem['category']; label: string }[] = [
  { id: 'analysis', label: 'Analysis & Trading' },
  { id: 'ai', label: 'AI & Intelligence' },
  { id: 'panels', label: 'Panels & Docks' },
  { id: 'workspace', label: 'Workspace & Data' },
];

export const MobileModulesSheet: React.FC<MobileModulesSheetProps> = ({
  open,
  modules,
  chartOnTop,
  chartHeightPct,
  onToggleChartOnTop,
  onChangeChartHeightPct,
  onExitAll,
  onClose,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const activeModules = modules.filter((m) => m.isOpen);

  return (
    <div className="mobile-modules-backdrop">
      <button
        type="button"
        className="mobile-modules-dismiss"
        aria-label="Close Modules menu"
        onClick={onClose}
      />
      <div
        className="mobile-modules-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Mobile Modules Launcher"
      >
        <div className="mm-header">
          <div className="mm-header-title">
            <Layers size={15} />
            <span>Modules</span>
            {activeModules.length > 0 && (
              <span className="mm-count-badge mono">{activeModules.length} open</span>
            )}
          </div>
          <div className="mm-header-actions">
            {activeModules.length > 0 && (
              <button
                type="button"
                className="mm-exit-all-btn"
                onClick={() => {
                  onExitAll();
                  onClose();
                }}
              >
                Exit All
              </button>
            )}
            <button
              type="button"
              className="mm-close-btn"
              onClick={onClose}
              aria-label="Close Modules menu"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Chart on Top Toggle Control */}
        <div className="mm-pin-card">
          <div className="mm-pin-row">
            <div className="mm-pin-info">
              <div className="mm-pin-title">
                {chartOnTop ? <Pin size={14} className="mm-pin-icon-on" /> : <PinOff size={14} className="mm-pin-icon-off" />}
                <span>Chart on Top of Modules</span>
              </div>
              <p className="mm-pin-desc">
                {chartOnTop
                  ? 'Live chart stays pinned above open modules on mobile.'
                  : 'Modules use full screen height below the top bar.'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={chartOnTop}
              className={`mm-switch ${chartOnTop ? 'on' : ''}`}
              onClick={onToggleChartOnTop}
            >
              <span className="mm-switch-thumb" />
            </button>
          </div>

          {chartOnTop && (
            <div className="mm-height-row">
              <span className="mm-height-label">Chart Height</span>
              <div className="mm-height-seg">
                {([30, 38, 48] as const).map((pct) => (
                  <button
                    type="button"
                    key={pct}
                    className={`mm-height-btn mono ${chartHeightPct === pct ? 'active' : ''}`}
                    onClick={() => onChangeChartHeightPct(pct)}
                  >
                    {pct}%
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="mm-scroll">
          {/* Active Open Modules */}
          {activeModules.length > 0 && (
            <div className="mm-section">
              <div className="mm-section-hdr">
                <span>Active Modules ({activeModules.length})</span>
              </div>
              <div className="mm-active-list">
                {activeModules.map((mod) => (
                  <div key={mod.id} className="mm-active-row">
                    <button
                      type="button"
                      className="mm-active-focus"
                      onClick={() => {
                        mod.onLaunch();
                        onClose();
                      }}
                    >
                      <span className="mm-active-dot" />
                      <span className="mm-active-icon">{mod.icon}</span>
                      <span className="mm-active-label">{mod.label}</span>
                    </button>
                    {mod.onExit && (
                      <button
                        type="button"
                        className="mm-active-exit"
                        onClick={() => mod.onExit?.()}
                        aria-label={`Exit ${mod.label}`}
                      >
                        <X size={12} />
                        <span>Exit</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Categorized Module Launcher */}
          {CATEGORY_META.map((cat) => {
            const items = modules.filter((m) => m.category === cat.id);
            if (items.length === 0) return null;
            return (
              <div key={cat.id} className="mm-section">
                <div className="mm-section-hdr">
                  <span>{cat.label}</span>
                </div>
                <div className="mm-grid">
                  {items.map((mod) => (
                    <div key={mod.id} className={`mm-tile ${mod.isOpen ? 'open' : ''}`}>
                      <button
                        type="button"
                        className="mm-tile-launch"
                        onClick={() => {
                          mod.onLaunch();
                          onClose();
                        }}
                      >
                        <span className="mm-tile-icon" style={mod.accent ? { color: mod.accent } : undefined}>
                          {mod.icon}
                        </span>
                        <span className="mm-tile-text">
                          <span className="mm-tile-name">{mod.label}</span>
                          {mod.shortDesc && <span className="mm-tile-sub">{mod.shortDesc}</span>}
                        </span>
                        {mod.badge != null && mod.badge !== 0 && mod.badge !== '' && (
                          <span className="mm-tile-badge mono">{mod.badge}</span>
                        )}
                      </button>
                      {mod.isOpen && mod.onExit && (
                        <button
                          type="button"
                          className="mm-tile-exit"
                          onClick={(e) => {
                            e.stopPropagation();
                            mod.onExit?.();
                          }}
                          title={`Exit ${mod.label}`}
                          aria-label={`Exit ${mod.label}`}
                        >
                          Exit
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        <div className="mm-footer">
          <span className="mm-footer-hint">
            <Bell size={11} /> Top bar stays pinned so AI &amp; Modules are always reachable.
          </span>
          <span className="mm-footer-hint">
            <PanelBottom size={11} /> Use Exit to return cleanly to the chart.
          </span>
        </div>
      </div>
    </div>
  );
};
