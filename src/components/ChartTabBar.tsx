import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BookOpen,
  CalendarDays,
  ChevronRight,
  Code2,
  Copy,
  Crosshair,
  Landmark,
  Layers,
  LayoutGrid,
  List,
  PanelBottom,
  PanelRight,
  PieChart,
  Plus,
  Repeat,
  RotateCcw,
  Sigma,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-react';
import type { MarketDataAdapter } from '../engine/marketData';
import type { Bar, ChartConfig } from '../types/mevo';

export interface ClosedChartTabEntry {
  chart: ChartConfig;
  closedAt: number;
}

export interface HeaderWidgetPrefs {
  ohlc: boolean;
  spread: boolean;
  feedStatus: boolean;
  utcClock: boolean;
}

export type TabMenuViewId =
  | 'portfolio'
  | 'journal'
  | 'watchlist'
  | 'calendar'
  | 'trade_copier'
  | 'brokers_deals'
  | 'scanner'
  | 'quant_lab'
  | 'script_studio'
  | 'intelligence'
  | 'fundamentals'
  | 'toggle_right_dock'
  | 'toggle_bottom_dock'
  | 'backtest_walkforward'
  | 'backtest_montecarlo'
  | 'backtest_sweep';

export interface ChartTabBarProps {
  charts: ChartConfig[];
  focusedIdx: number;
  adapter: MarketDataAdapter;
  closedTabsCount: number;
  widgetPrefs: HeaderWidgetPrefs;
  getTabThumbnail: (chartId: string) => { dataUrl: string; seenAt: number } | null;
  getTabBars: (chart: ChartConfig) => Bar[];
  onSelectTab: (idx: number) => void;
  onCloseTab: (idx: number) => void;
  onNewChart: () => void;
  onDuplicateChart: () => void;
  onReopenClosedTab: () => void;
  onSelectView: (viewId: TabMenuViewId) => void;
  onToggleWidgetPref: (key: keyof HeaderWidgetPrefs) => void;
}

function getSymbolMonogram(symbol: string): { label: string; bg: string; fg: string } {
  const s = symbol.toUpperCase();
  if (s.startsWith('BTC')) return { label: '₿', bg: '#F7931A', fg: '#FFFFFF' };
  if (s.startsWith('ETH')) return { label: 'Ξ', bg: '#627EEA', fg: '#FFFFFF' };
  if (s.startsWith('SOL')) return { label: 'S', bg: '#14F195', fg: '#0B0C10' };
  if (s.startsWith('BNB')) return { label: 'B', bg: '#F3BA2F', fg: '#0B0C10' };
  if (s.startsWith('XRP')) return { label: 'X', bg: '#3B82F6', fg: '#FFFFFF' };
  if (s.includes('XAU')) return { label: 'Au', bg: '#D97706', fg: '#FFFFFF' };
  if (s.includes('EUR')) return { label: '€', bg: '#2563EB', fg: '#FFFFFF' };
  if (s.includes('ZAR')) return { label: 'R', bg: '#10B981', fg: '#0B0C10' };
  if (s.includes('SPX') || s === 'SPY') return { label: 'SP', bg: '#E5E7EB', fg: '#111827' };
  const clean = s.replace(/^SYNTH-/, '');
  return { label: clean.slice(0, 2), bg: '#2A2D34', fg: '#E5E7EB' };
}

function formatRelativeSeen(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 10) return 'Last seen just now';
  if (diffSec < 60) return `Last seen ${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `Last seen ${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `Last seen ${hrs}h ago`;
}

function renderFallbackMiniChartDataUrl(bars: Bar[]): string | null {
  if (typeof document === 'undefined' || !bars.length) return null;
  const slice = bars.slice(-48);
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 140;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#141518';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle grid
  ctx.strokeStyle = 'rgba(255,255,255,0.04)';
  ctx.lineWidth = 1;
  for (let y = 28; y < 140; y += 28) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }

  let lo = Infinity;
  let hi = -Infinity;
  for (const b of slice) {
    if (b.l < lo) lo = b.l;
    if (b.h > hi) hi = b.h;
  }
  const span = Math.max(1e-9, hi - lo);
  const padY = 14;
  const plotH = canvas.height - padY * 2;
  const stepX = (canvas.width - 16) / Math.max(1, slice.length);
  const toY = (p: number) => padY + (1 - (p - lo) / span) * plotH;

  slice.forEach((b, i) => {
    const x = 8 + i * stepX + stepX / 2;
    const up = b.c >= b.o;
    const color = up ? '#2EC4B6' : '#E05A5A';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, toY(b.h));
    ctx.lineTo(x, toY(b.l));
    ctx.stroke();

    const y1 = toY(Math.max(b.o, b.c));
    const y2 = toY(Math.min(b.o, b.c));
    ctx.fillStyle = color;
    ctx.fillRect(x - Math.max(1.5, stepX * 0.34), y1, Math.max(3, stepX * 0.68), Math.max(1.5, y2 - y1));
  });

  try {
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

export const ChartTabBar: React.FC<ChartTabBarProps> = ({
  charts,
  focusedIdx,
  closedTabsCount,
  widgetPrefs,
  getTabThumbnail,
  getTabBars,
  onSelectTab,
  onCloseTab,
  onNewChart,
  onDuplicateChart,
  onReopenClosedTab,
  onSelectView,
  onToggleWidgetPref,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [subMenu, setSubMenu] = useState<'backtest' | 'widgets' | 'modules' | null>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number }>({ top: 38, left: 12 });
  const plusBtnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const [hoveredTab, setHoveredTab] = useState<{
    chart: ChartConfig;
    left: number;
    top: number;
    thumbUrl: string | null;
    seenAt: number;
  } | null>(null);
  const hoverTimerRef = useRef<number | null>(null);

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current != null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => clearHoverTimer();
  }, [clearHoverTimer]);

  const openPlusMenu = () => {
    if (plusBtnRef.current) {
      const r = plusBtnRef.current.getBoundingClientRect();
      setMenuPos({
        top: Math.round(r.bottom + 6),
        left: Math.max(8, Math.min(window.innerWidth - 290, Math.round(r.left))),
      });
    }
    setSubMenu(null);
    setMenuOpen((v) => !v);
  };

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (plusBtnRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setMenuOpen(false);
      setSubMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        setSubMenu(null);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const handleTabMouseEnter = (chart: ChartConfig, el: HTMLElement) => {
    clearHoverTimer();
    const rect = el.getBoundingClientRect();
    hoverTimerRef.current = window.setTimeout(() => {
      const cached = getTabThumbnail(chart.id);
      const fallbackUrl = !cached ? renderFallbackMiniChartDataUrl(getTabBars(chart)) : null;
      setHoveredTab({
        chart,
        left: Math.max(8, Math.min(window.innerWidth - 278, Math.round(rect.left))),
        top: Math.round(rect.bottom + 6),
        thumbUrl: cached?.dataUrl || fallbackUrl,
        seenAt: cached?.seenAt || Date.now(),
      });
    }, 160);
  };

  const handleTabMouseLeave = () => {
    clearHoverTimer();
    setHoveredTab(null);
  };

  return (
    <div className="mevo-tabbar" role="tablist" aria-label="Open charts">
      <div className="mevo-tablist">
        {charts.map((ch, idx) => {
          const isActive = idx === focusedIdx;
          const mono = getSymbolMonogram(ch.symbol);
          return (
            /* biome-ignore lint/a11y/useSemanticElements: tab item contains nested close action button */
            <div
              key={ch.id}
              role="tab"
              aria-selected={isActive}
              tabIndex={0}
              className={`mevo-tab ${isActive ? 'active' : ''}`}
              onClick={() => onSelectTab(idx)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectTab(idx);
                }
              }}
              onMouseEnter={(e) => handleTabMouseEnter(ch, e.currentTarget)}
              onMouseLeave={handleTabMouseLeave}
            >
              <span
                className="mevo-tab-badge"
                style={{ background: mono.bg, color: mono.fg }}
                aria-hidden="true"
              >
                {mono.label}
              </span>
              <span className="mevo-tab-sym">{ch.symbol}</span>
              <span className="mevo-tab-tf">{ch.tf}</span>
              {charts.length > 1 && (
                <button
                  type="button"
                  className="mevo-tab-close"
                  aria-label={`Close ${ch.symbol} tab`}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleTabMouseLeave();
                    onCloseTab(idx);
                  }}
                >
                  <X size={11} />
                </button>
              )}
            </div>
          );
        })}

        <button
          ref={plusBtnRef}
          type="button"
          className={`mevo-tab-add ${menuOpen ? 'active' : ''}`}
          onClick={openPlusMenu}
          title="New chart or view"
          aria-label="New chart or view"
          aria-expanded={menuOpen}
        >
          <Plus size={14} />
        </button>
      </div>

      {/* Hover Thumbnail Preview Card (matches image_5e3c20b3.png) */}
      {hoveredTab && !menuOpen &&
        createPortal(
          <div
            className="mevo-tab-preview"
            style={{
              position: 'fixed',
              left: `${hoveredTab.left}px`,
              top: `${hoveredTab.top}px`,
              zIndex: 1620,
            }}
          >
            <div className="mevo-tab-preview-frame">
              {hoveredTab.thumbUrl ? (
                <img
                  src={hoveredTab.thumbUrl}
                  alt={`${hoveredTab.chart.symbol} preview`}
                  className="mevo-tab-preview-img"
                />
              ) : (
                <div className="mevo-tab-preview-empty">
                  {hoveredTab.chart.symbol} · {hoveredTab.chart.tf}
                </div>
              )}
              <span className="mevo-tab-preview-seen">{formatRelativeSeen(hoveredTab.seenAt)}</span>
            </div>
          </div>,
          document.body
        )}

      {/* "+" New Chart / Views Popover (matches image_0f7927b1.png) */}
      {menuOpen &&
        createPortal(
          <div
            ref={menuRef}
            className="mevo-plus-menu"
            style={{
              position: 'fixed',
              top: `${menuPos.top}px`,
              left: `${menuPos.left}px`,
              zIndex: 1650,
            }}
          >
            <div className="mpm-sec-hdr">Chart</div>
            <button
              type="button"
              className="mpm-item"
              onClick={() => {
                setMenuOpen(false);
                onNewChart();
              }}
            >
              <span className="mpm-left">
                <LayoutGrid size={14} className="mpm-ico" />
                <span>New chart...</span>
              </span>
              <span className="mpm-kbd">Alt+T</span>
            </button>
            <button
              type="button"
              className="mpm-item"
              onClick={() => {
                setMenuOpen(false);
                onDuplicateChart();
              }}
            >
              <span className="mpm-left">
                <Copy size={14} className="mpm-ico" />
                <span>Duplicate this chart</span>
              </span>
            </button>
            <button
              type="button"
              className="mpm-item"
              disabled={closedTabsCount === 0}
              onClick={() => {
                setMenuOpen(false);
                onReopenClosedTab();
              }}
            >
              <span className="mpm-left">
                <RotateCcw size={14} className="mpm-ico" />
                <span>Reopen closed tab</span>
              </span>
              <span className="mpm-kbd">Alt+Shift+T</span>
            </button>

            <div className="mpm-sep" />
            <div className="mpm-sec-hdr">Views</div>

            <button
              type="button"
              className="mpm-item"
              onClick={() => {
                setMenuOpen(false);
                onSelectView('portfolio');
              }}
            >
              <span className="mpm-left">
                <PieChart size={14} className="mpm-ico" />
                <span>Portfolio</span>
              </span>
            </button>
            <button
              type="button"
              className="mpm-item"
              onClick={() => {
                setMenuOpen(false);
                onSelectView('journal');
              }}
            >
              <span className="mpm-left">
                <BookOpen size={14} className="mpm-ico" />
                <span>Journal</span>
              </span>
            </button>
            <button
              type="button"
              className="mpm-item"
              onClick={() => {
                setMenuOpen(false);
                onSelectView('watchlist');
              }}
            >
              <span className="mpm-left">
                <List size={14} className="mpm-ico" />
                <span>Watchlist</span>
              </span>
            </button>
            <button
              type="button"
              className="mpm-item"
              onClick={() => {
                setMenuOpen(false);
                onSelectView('calendar');
              }}
            >
              <span className="mpm-left">
                <CalendarDays size={14} className="mpm-ico" />
                <span>Calendar</span>
              </span>
            </button>
            <button
              type="button"
              className="mpm-item"
              onClick={() => {
                setMenuOpen(false);
                onSelectView('trade_copier');
              }}
            >
              <span className="mpm-left">
                <Users size={14} className="mpm-ico" />
                <span>Trade Copier</span>
              </span>
            </button>
            <button
              type="button"
              className="mpm-item"
              onClick={() => {
                setMenuOpen(false);
                onSelectView('brokers_deals');
              }}
            >
              <span className="mpm-left">
                <Landmark size={14} className="mpm-ico" />
                <span>Brokers &amp; Deals</span>
              </span>
            </button>

            {/* Backtest loops > */}
            <div className="mpm-sub-wrap">
              <button
                type="button"
                className={`mpm-item mpm-item-sub ${subMenu === 'backtest' ? 'open' : ''}`}
                onMouseEnter={() => setSubMenu('backtest')}
                onClick={() => setSubMenu((cur) => (cur === 'backtest' ? null : 'backtest'))}
              >
                <span className="mpm-left">
                  <Repeat size={14} className="mpm-ico" />
                  <span className="mpm-stack">
                    <span>Backtest loops</span>
                    <span className="mpm-subtext">See a loop&apos;s progress in a tab</span>
                  </span>
                </span>
                <ChevronRight size={13} className="mpm-chev" />
              </button>
              {subMenu === 'backtest' && (
                <div className="mpm-submenu">
                  <div className="mpm-sec-hdr">Quant Lab Engine</div>
                  <button
                    type="button"
                    className="mpm-item"
                    onClick={() => {
                      setMenuOpen(false);
                      setSubMenu(null);
                      onSelectView('backtest_walkforward');
                    }}
                  >
                    <span>Walk-Forward Validation</span>
                  </button>
                  <button
                    type="button"
                    className="mpm-item"
                    onClick={() => {
                      setMenuOpen(false);
                      setSubMenu(null);
                      onSelectView('backtest_sweep');
                    }}
                  >
                    <span>Parameter Sweep Loop</span>
                  </button>
                  <button
                    type="button"
                    className="mpm-item"
                    onClick={() => {
                      setMenuOpen(false);
                      setSubMenu(null);
                      onSelectView('backtest_montecarlo');
                    }}
                  >
                    <span>Monte Carlo Robustness</span>
                  </button>
                </div>
              )}
            </div>

            {/* Modules & Panels > */}
            <div className="mpm-sub-wrap">
              <button
                type="button"
                className={`mpm-item mpm-item-sub ${subMenu === 'modules' ? 'open' : ''}`}
                onMouseEnter={() => setSubMenu('modules')}
                onClick={() => setSubMenu((cur) => (cur === 'modules' ? null : 'modules'))}
              >
                <span className="mpm-left">
                  <LayoutGrid size={14} className="mpm-ico" />
                  <span className="mpm-stack">
                    <span>Modules &amp; Panels</span>
                    <span className="mpm-subtext">Scanner, IDE, Lab &amp; Docks</span>
                  </span>
                </span>
                <ChevronRight size={13} className="mpm-chev" />
              </button>
              {subMenu === 'modules' && (
                <div className="mpm-submenu">
                  <div className="mpm-sec-hdr">Panels</div>
                  <button
                    type="button"
                    className="mpm-item"
                    onClick={() => {
                      setMenuOpen(false);
                      setSubMenu(null);
                      onSelectView('toggle_right_dock');
                    }}
                  >
                    <span className="mpm-left">
                      <PanelRight size={13} className="mpm-ico" />
                      <span>Toggle Right Sidebar</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="mpm-item"
                    onClick={() => {
                      setMenuOpen(false);
                      setSubMenu(null);
                      onSelectView('toggle_bottom_dock');
                    }}
                  >
                    <span className="mpm-left">
                      <PanelBottom size={13} className="mpm-ico" />
                      <span>Toggle Bottom Dock</span>
                    </span>
                  </button>
                  <div className="mpm-sep" />
                  <div className="mpm-sec-hdr">Terminal Modules</div>
                  <button
                    type="button"
                    className="mpm-item"
                    onClick={() => {
                      setMenuOpen(false);
                      setSubMenu(null);
                      onSelectView('scanner');
                    }}
                  >
                    <span className="mpm-left">
                      <Crosshair size={13} className="mpm-ico" />
                      <span>Market Scanner</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="mpm-item"
                    onClick={() => {
                      setMenuOpen(false);
                      setSubMenu(null);
                      onSelectView('quant_lab');
                    }}
                  >
                    <span className="mpm-left">
                      <Sigma size={13} className="mpm-ico" />
                      <span>Quant Research Lab</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="mpm-item"
                    onClick={() => {
                      setMenuOpen(false);
                      setSubMenu(null);
                      onSelectView('script_studio');
                    }}
                  >
                    <span className="mpm-left">
                      <Code2 size={13} className="mpm-ico" />
                      <span>Script Studio</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="mpm-item"
                    onClick={() => {
                      setMenuOpen(false);
                      setSubMenu(null);
                      onSelectView('intelligence');
                    }}
                  >
                    <span className="mpm-left">
                      <Layers size={13} className="mpm-ico" />
                      <span>Intelligence Hub</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="mpm-item"
                    onClick={() => {
                      setMenuOpen(false);
                      setSubMenu(null);
                      onSelectView('fundamentals');
                    }}
                  >
                    <span className="mpm-left">
                      <Landmark size={13} className="mpm-ico" />
                      <span>Fundamental Valuation</span>
                    </span>
                  </button>
                </div>
              )}
            </div>

            <div className="mpm-sep" />

            {/* Widgets > */}
            <div className="mpm-sub-wrap">
              <button
                type="button"
                className={`mpm-item mpm-item-sub ${subMenu === 'widgets' ? 'open' : ''}`}
                onMouseEnter={() => setSubMenu('widgets')}
                onClick={() => setSubMenu((cur) => (cur === 'widgets' ? null : 'widgets'))}
              >
                <span className="mpm-left">
                  <SlidersHorizontal size={14} className="mpm-ico" />
                  <span className="mpm-stack">
                    <span>Widgets</span>
                    <span className="mpm-subtext">Live readouts in the header</span>
                  </span>
                </span>
                <ChevronRight size={13} className="mpm-chev" />
              </button>
              {subMenu === 'widgets' && (
                <div className="mpm-submenu">
                  <div className="mpm-sec-hdr">Header Readouts</div>
                  {(
                    [
                      ['feedStatus', 'Live Feed Selector'],
                      ['utcClock', 'UTC Market Clock'],
                      ['ohlc', 'Chart OHLC Strip'],
                      ['spread', 'Orderbook Spread'],
                    ] as const
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      className="mpm-item"
                      onClick={() => onToggleWidgetPref(k)}
                    >
                      <span>{lbl}</span>
                      <span className={`mpm-check ${widgetPrefs[k] ? 'on' : ''}`}>
                        {widgetPrefs[k] ? '✓' : ''}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
