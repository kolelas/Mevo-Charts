import React, { useState } from 'react';
import { CHART_TYPE_DOCS } from '../engine/chartTypes';
import { resetAllSettings, resetSettingsCategory } from '../engine/storage';
import { ALL_TIMEFRAMES } from '../engine/timeframes';
import type {
  BottomTab,
  ChartType,
  DrawingLineStyle,
  LayoutCount,
  MarketDataProviderId,
  MevoSettings,
  RightTab,
  SettingsCategory,
  SyncState,
  Timeframe,
  UiThemeId,
  WorkspaceRecord,
} from '../types/mevo';

interface SettingsModalProps {
  open: boolean;
  settings: MevoSettings;
  workspaces: WorkspaceRecord[];
  storageWarning: string | null;
  onClose: () => void;
  onUpdateSettings: (next: MevoSettings) => void;
  onApplyAppearanceToFocusedChart?: () => void;
}

const CATEGORIES: Array<{ id: SettingsCategory; label: string; desc: string }> = [
  { id: 'general', label: 'General', desc: 'Startup defaults & workspace restore' },
  { id: 'appearance', label: 'Chart Appearance', desc: 'Colors, grid, axes & formatting' },
  { id: 'behaviour', label: 'Chart Behaviour', desc: 'Scales, overlays & sync defaults' },
  { id: 'data', label: 'Data Preferences', desc: 'History loading & quality flags' },
  { id: 'interface', label: 'Interface', desc: 'Docks, tabs & startup layout' },
];

const PROVIDERS: Array<{ id: MarketDataProviderId; label: string }> = [
  { id: 'binance-spot', label: 'Binance Spot (Live)' },
  { id: 'binance-usdm', label: 'Binance USDⓈ-M Futures (Live)' },
  { id: 'binance-coinm', label: 'Binance COIN-M Futures (Live)' },
  { id: 'synthetic-demo', label: 'Synthetic Research Demo (Non-Live)' },
];

const CHART_TYPES: Array<{ id: ChartType; label: string }> = CHART_TYPE_DOCS.map((d) => ({
  id: d.id,
  label: d.isTransformed ? `${d.label} (Derived)` : d.label,
}));

const LAYOUTS: LayoutCount[] = [1, 2, 4, 6, 8];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  workspaces,
  storageWarning,
  onClose,
  onUpdateSettings,
}) => {
  const [cat, setCat] = useState<SettingsCategory>('general');
  const [confirmResetAll, setConfirmResetAll] = useState(false);

  if (!open) return null;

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

  const toggleDefaultSync = (key: keyof SyncState) => {
    update('behaviour', {
      defaultSync: {
        ...settings.behaviour.defaultSync,
        [key]: !settings.behaviour.defaultSync[key],
      },
    });
  };

  const rowStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    padding: '7px 0',
    borderBottom: '1px solid rgba(148,180,230,0.08)',
  };

  const labelStyle: React.CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    fontSize: 11,
    color: 'var(--text-primary)',
  };

  const subStyle: React.CSSProperties = {
    fontSize: 9.5,
    color: 'var(--text-muted)',
  };

  return (
    /* biome-ignore lint/a11y/noStaticElementInteractions: modal backdrop dismisses dialog when clicking outside panel */
    <div
      role="presentation"
      className="modal-bg"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setConfirmResetAll(false);
          onClose();
        }
      }}
    >
      <div className="modal" style={{ maxWidth: 740, maxHeight: '82vh' }}>
        <div className="modal-hdr">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h3>MEVO Settings & Preferences</h3>
            <span className="muted mono" style={{ fontSize: 9.5 }}>
              Precedence: Global → Workspace → Chart
            </span>
          </div>
          <button type="button"
            onClick={() => {
              setConfirmResetAll(false);
              onClose();
            }}
          >
            ✕
          </button>
        </div>

        {storageWarning && (
          <div
            style={{
              padding: '6px 14px',
              background: 'rgba(226,168,86,0.14)',
              borderBottom: '1px solid rgba(226,168,86,0.35)',
              color: 'var(--warn)',
              fontSize: 10.5,
            }}
          >
            Storage notice: {storageWarning}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: '190px 1fr', flex: 1, minHeight: 340, overflow: 'hidden' }}>
          <div
            style={{
              borderRight: '1px solid var(--border)',
              padding: 8,
              display: 'flex',
              flexDirection: 'column',
              gap: 3,
              background: 'rgba(7,11,20,0.45)',
            }}
          >
            {CATEGORIES.map((c) => (
              <button type="button"
                key={c.id}
                className={`ind-nav-btn ${cat === c.id ? 'active' : ''}`}
                style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2, padding: '7px 9px' }}
                onClick={() => {
                  setCat(c.id);
                  setConfirmResetAll(false);
                }}
              >
                <span style={{ fontWeight: 600, fontSize: 11 }}>{c.label}</span>
                <span className="muted" style={{ fontSize: 9, whiteSpace: 'normal', textAlign: 'left' }}>
                  {c.desc}
                </span>
              </button>
            ))}
          </div>

          <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {cat === 'general' && (
              <>
                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Default Market Data Provider</span>
                    <span style={subStyle}>Used when initializing a new workspace</span>
                  </div>
                  <select
                    value={settings.general.defaultProviderId}
                    onChange={(e) =>
                      update('general', { defaultProviderId: e.target.value as MarketDataProviderId })
                    }
                  >
                    {PROVIDERS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Default Symbol</span>
                    <span style={subStyle}>Primary symbol for new default charts</span>
                  </div>
                  <input
                    value={settings.general.defaultSymbol}
                    onChange={(e) =>
                      update('general', { defaultSymbol: e.target.value.toUpperCase() })
                    }
                    style={{ width: 140, fontFamily: 'var(--font-mono)' }}
                  />
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Default Timeframe</span>
                    <span style={subStyle}>Initial candle interval</span>
                  </div>
                  <select
                    value={settings.general.defaultTimeframe}
                    onChange={(e) =>
                      update('general', { defaultTimeframe: e.target.value as Timeframe })
                    }
                  >
                    {ALL_TIMEFRAMES.map((tf) => (
                      <option key={tf} value={tf}>
                        {tf}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Default Chart Style</span>
                    <span style={subStyle}>Applied to newly added charts</span>
                  </div>
                  <select
                    value={settings.general.defaultChartType}
                    onChange={(e) =>
                      update('general', { defaultChartType: e.target.value as ChartType })
                    }
                  >
                    {CHART_TYPES.map((ct) => (
                      <option key={ct.id} value={ct.id}>
                        {ct.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Default Startup Workspace</span>
                    <span style={subStyle}>Fallback workspace if auto-restore is disabled</span>
                  </div>
                  <select
                    value={settings.general.defaultWorkspaceId || ''}
                    onChange={(e) =>
                      update('general', { defaultWorkspaceId: e.target.value || null })
                    }
                  >
                    <option value="">None (use defaults)</option>
                    {workspaces.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.layout}×)
                      </option>
                    ))}
                  </select>
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Restore Last Active Workspace on Refresh</span>
                    <span style={subStyle}>Restores full charts, indicators, drawings & dock state</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.general.restoreLastWorkspace}
                    onChange={(e) =>
                      update('general', { restoreLastWorkspace: e.target.checked })
                    }
                  />
                </div>
              </>
            )}

            {cat === 'appearance' && (
              <>
                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Bullish Candle Color</span>
                    <span style={subStyle}>Default: #2EC4B6</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <input
                      type="color"
                      value={settings.appearance.bullColor}
                      onChange={(e) => update('appearance', { bullColor: e.target.value })}
                      style={{ width: 32, height: 24, padding: 1 }}
                    />
                    <span className="mono muted" style={{ fontSize: 10 }}>
                      {settings.appearance.bullColor.toUpperCase()}
                    </span>
                  </div>
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Bearish Candle Color</span>
                    <span style={subStyle}>Default: #E05A5A</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <input
                      type="color"
                      value={settings.appearance.bearColor}
                      onChange={(e) => update('appearance', { bearColor: e.target.value })}
                      style={{ width: 32, height: 24, padding: 1 }}
                    />
                    <span className="mono muted" style={{ fontSize: 10 }}>
                      {settings.appearance.bearColor.toUpperCase()}
                    </span>
                  </div>
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Chart Background</span>
                    <span style={subStyle}>
                      {settings.appearance.bgColorIsCustom
                        ? 'Custom solid background (preserved across theme switches)'
                        : 'Auto theme gradient (#0B0C14 Modern / #090E1B Legacy)'}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <input
                      type="color"
                      value={settings.appearance.bgColor}
                      onChange={(e) =>
                        update('appearance', { bgColor: e.target.value, bgColorIsCustom: true })
                      }
                      style={{ width: 32, height: 24, padding: 1 }}
                    />
                    <span className="mono muted" style={{ fontSize: 10 }}>
                      {settings.appearance.bgColor.toUpperCase()}
                    </span>
                    {settings.appearance.bgColorIsCustom && (
                      <button
                        type="button"
                        onClick={() => update('appearance', { bgColor: '#090E1B', bgColorIsCustom: false })}
                        style={{ fontSize: 9.5, padding: '2px 6px' }}
                      >
                        Use Theme
                      </button>
                    )}
                  </div>
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Price Scale Decimal Formatting</span>
                    <span style={subStyle}>Auto uses exchange symbol precision</span>
                  </div>
                  <select
                    value={settings.appearance.priceDecimalsMode}
                    onChange={(e) =>
                      update('appearance', {
                        priceDecimalsMode: e.target.value as MevoSettings['appearance']['priceDecimalsMode'],
                      })
                    }
                  >
                    <option value="auto">Auto (Symbol Precision)</option>
                    <option value="fixed2">Fixed 2 decimals</option>
                    <option value="fixed4">Fixed 4 decimals</option>
                    <option value="fixed6">Fixed 6 decimals</option>
                  </select>
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Show Background Grid</span>
                    <span style={subStyle}>Toggle horizontal & vertical chart gridlines</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.appearance.showGrid}
                    onChange={(e) => update('appearance', { showGrid: e.target.checked })}
                  />
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Show Time Axis</span>
                    <span style={subStyle}>Display UTC timestamps along the bottom axis</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.appearance.showTimeAxis}
                    onChange={(e) => update('appearance', { showTimeAxis: e.target.checked })}
                  />
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Show Chart Quality Markers</span>
                    <span style={subStyle}>Amber dots on resampled bars with missing base candles</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.appearance.showMarkers}
                    onChange={(e) => update('appearance', { showMarkers: e.target.checked })}
                  />
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Candle Body Opacity</span>
                    <span style={subStyle}>0.2 – 1.0</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <input
                      type="range"
                      min={0.2}
                      max={1}
                      step={0.05}
                      value={settings.appearance.candleOpacity ?? 1}
                      onChange={(e) =>
                        update('appearance', { candleOpacity: Number(e.target.value) })
                      }
                      style={{ width: 96 }}
                    />
                    <span className="mono muted" style={{ fontSize: 10, width: 32, textAlign: 'right' }}>
                      {Math.round((settings.appearance.candleOpacity ?? 1) * 100)}%
                    </span>
                  </div>
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Grid Line Style</span>
                  </div>
                  <select
                    value={settings.appearance.gridStyle ?? 'solid'}
                    onChange={(e) =>
                      update('appearance', { gridStyle: e.target.value as DrawingLineStyle })
                    }
                  >
                    <option value="solid">Solid</option>
                    <option value="dashed">Dashed</option>
                    <option value="dotted">Dotted</option>
                  </select>
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Crosshair Line Style</span>
                  </div>
                  <select
                    value={settings.appearance.crosshairStyle ?? 'dashed'}
                    onChange={(e) =>
                      update('appearance', { crosshairStyle: e.target.value as DrawingLineStyle })
                    }
                  >
                    <option value="solid">Solid</option>
                    <option value="dashed">Dashed</option>
                    <option value="dotted">Dotted</option>
                  </select>
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Last Price Line</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.appearance.showLastPriceLine !== false}
                    onChange={(e) => update('appearance', { showLastPriceLine: e.target.checked })}
                  />
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Last Price Axis Label</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.appearance.showLastPriceLabel !== false}
                    onChange={(e) => update('appearance', { showLastPriceLabel: e.target.checked })}
                  />
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Previous Close Reference Line</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.appearance.showPrevCloseLine)}
                    onChange={(e) => update('appearance', { showPrevCloseLine: e.target.checked })}
                  />
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Live Bid / Ask Lines</span>
                    <span style={subStyle}>Shown only when a real order book snapshot exists</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.appearance.showBidAskLines)}
                    onChange={(e) => update('appearance', { showBidAskLines: e.target.checked })}
                  />
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Symbol Watermark</span>
                    <span style={subStyle}>Displays faint symbol & interval behind candles</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.appearance.showWatermark)}
                    onChange={(e) => update('appearance', { showWatermark: e.target.checked })}
                  />
                </div>
              </>
            )}

            {cat === 'behaviour' && (
              <>
                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Default Visible Bars (View Count)</span>
                    <span style={subStyle}>Number of candles shown on new charts (20–450)</span>
                  </div>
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
                    style={{ width: 90, fontFamily: 'var(--font-mono)' }}
                  />
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Default Auto-Scale</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.behaviour.defaultAutoScale}
                    onChange={(e) => update('behaviour', { defaultAutoScale: e.target.checked })}
                  />
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Default Log Scale</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.behaviour.defaultLogScale}
                    onChange={(e) => update('behaviour', { defaultLogScale: e.target.checked })}
                  />
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Default Volume Profile (VP) Visible</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.behaviour.defaultShowVP}
                    onChange={(e) => update('behaviour', { defaultShowVP: e.target.checked })}
                  />
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Default Session Boundaries Visible</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.behaviour.defaultShowSessions}
                    onChange={(e) => update('behaviour', { defaultShowSessions: e.target.checked })}
                  />
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Default Market Structure (SMC) Visible</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.behaviour.defaultShowStructure}
                    onChange={(e) => update('behaviour', { defaultShowStructure: e.target.checked })}
                  />
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Default Drawings Visible</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.behaviour.defaultShowDrawings}
                    onChange={(e) => update('behaviour', { defaultShowDrawings: e.target.checked })}
                  />
                </div>

                <div style={{ paddingTop: 8 }}>
                  <div style={{ fontSize: 10, textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: 6 }}>
                    Default Multi-Chart Sync Toggles
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {(
                      [
                        ['crosshair', 'Crosshair (Timestamp)'],
                        ['symbol', 'Symbol'],
                        ['timeframe', 'Timeframe'],
                        ['range', 'Time Range'],
                        ['drawings', 'Drawings'],
                      ] as const
                    ).map(([k, lbl]) => (
                      <button type="button"
                        key={k}
                        className={`sync-pill ${settings.behaviour.defaultSync[k] ? 'on' : ''}`}
                        onClick={() => toggleDefaultSync(k)}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {cat === 'data' && (
              <>
                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Historical Loading Mode</span>
                    <span style={subStyle}>Controls whether Vision daily archives are fetched alongside REST</span>
                  </div>
                  <select
                    value={settings.data.historyLoadDepth}
                    onChange={(e) =>
                      update('data', {
                        historyLoadDepth: e.target.value as MevoSettings['data']['historyLoadDepth'],
                      })
                    }
                  >
                    <option value="deep-archive">Deep (Archive + REST)</option>
                    <option value="standard">Standard (Latest + Archive)</option>
                    <option value="rest-only">REST Only (Fastest)</option>
                  </select>
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Show Data Freshness Timestamp</span>
                    <span style={subStyle}>Displays elapsed seconds since last sync on chart headers</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.data.showDataFreshness}
                    onChange={(e) => update('data', { showDataFreshness: e.target.checked })}
                  />
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Show Data Quality Flags</span>
                    <span style={subStyle}>Shows GAP badge when a bar aggregates missing base candles</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.data.showDataQualityFlags}
                    onChange={(e) => update('data', { showDataQualityFlags: e.target.checked })}
                  />
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Show Resampled Timeframe Badge</span>
                    <span style={subStyle}>Marks derived intervals (2m, 10m, 45m, 90m, 2d, 10d)</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.data.preferredResamplingLabel}
                    onChange={(e) =>
                      update('data', { preferredResamplingLabel: e.target.checked })
                    }
                  />
                </div>
              </>
            )}

            {cat === 'interface' && (
              <>
                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Terminal UI Theme</span>
                    <span style={subStyle}>Modern Theme is the default obsidian/purple workspace; Legacy Theme restores the original blue slate design</span>
                  </div>
                  <select
                    value={settings.interface.uiTheme ?? 'modern'}
                    onChange={(e) =>
                      update('interface', {
                        uiTheme: e.target.value as UiThemeId,
                      })
                    }
                  >
                    <option value="modern">Modern Theme (Default)</option>
                    <option value="legacy">Legacy Theme (Original)</option>
                  </select>
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Preferred Startup Layout</span>
                    <span style={subStyle}>Used when creating a fresh default workspace</span>
                  </div>
                  <select
                    value={settings.interface.preferredStartupLayout}
                    onChange={(e) =>
                      update('interface', {
                        preferredStartupLayout: Number(e.target.value) as LayoutCount,
                      })
                    }
                  >
                    {LAYOUTS.map((l) => (
                      <option key={l} value={l}>
                        {l} Chart{l > 1 ? 's' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Default Right Sidebar Tab</span>
                  </div>
                  <select
                    value={settings.interface.defaultRightTab}
                    onChange={(e) =>
                      update('interface', { defaultRightTab: e.target.value as RightTab })
                    }
                  >
                    <option value="scanner">Scanner</option>
                    <option value="footprint">Footprint</option>
                    <option value="book">Order Book</option>
                    <option value="data">Data</option>
                    <option value="journal">Journal</option>
                  </select>
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Default Bottom Dock Tab</span>
                  </div>
                  <select
                    value={settings.interface.defaultBottomTab}
                    onChange={(e) =>
                      update('interface', { defaultBottomTab: e.target.value as BottomTab })
                    }
                  >
                    <option value="depth">Depth</option>
                    <option value="alerts">Alerts</option>
                    <option value="analytics">Analytics</option>
                    <option value="calendar">Calendar</option>
                  </select>
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Default Right Sidebar Width (px)</span>
                  </div>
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
                    style={{ width: 90, fontFamily: 'var(--font-mono)' }}
                  />
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Default Bottom Dock Height (px)</span>
                  </div>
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
                    style={{ width: 90, fontFamily: 'var(--font-mono)' }}
                  />
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Collapse Right Sidebar by Default</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.interface.defaultRightCollapsed}
                    onChange={(e) =>
                      update('interface', { defaultRightCollapsed: e.target.checked })
                    }
                  />
                </div>

                <div style={rowStyle}>
                  <div style={labelStyle}>
                    <span>Collapse Bottom Dock by Default</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.interface.defaultBottomCollapsed}
                    onChange={(e) =>
                      update('interface', { defaultBottomCollapsed: e.target.checked })
                    }
                  />
                </div>
              </>
            )}
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '9px 14px',
            borderTop: '1px solid var(--border)',
            background: 'rgba(7,11,20,0.55)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button type="button"
              style={{ border: '1px solid var(--border)' }}
              onClick={() => onUpdateSettings(resetSettingsCategory(settings, cat))}
            >
              Reset {CATEGORIES.find((c) => c.id === cat)?.label}
            </button>
            {!confirmResetAll ? (
              <button type="button"
                style={{ border: '1px solid rgba(224,90,90,0.35)', color: 'var(--bear)' }}
                onClick={() => setConfirmResetAll(true)}
              >
                Reset All
              </button>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{ fontSize: 10, color: 'var(--bear)' }}>Reset all settings?</span>
                <button type="button"
                  style={{ border: '1px solid var(--bear)', color: 'var(--bear)' }}
                  onClick={() => {
                    onUpdateSettings(resetAllSettings());
                    setConfirmResetAll(false);
                  }}
                >
                  Confirm
                </button>
                <button type="button" onClick={() => setConfirmResetAll(false)}>Cancel</button>
              </div>
            )}
          </div>
          <button type="button"
            className="btn-insert"
            onClick={() => {
              setConfirmResetAll(false);
              onClose();
            }}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
