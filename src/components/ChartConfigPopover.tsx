/**
 * MEVO Charts — Per-Chart Configuration Popover
 * Scale, Time Axis & Navigation, Styling, DST-Safe Sessions, and Chart Templates.
 */

import React, { useState } from 'react';
import {
  Download,
  Plus,
  RotateCcw,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { COMMON_TIMEZONES, DEFAULT_SESSION_CONFIG, isContinuousCryptoMarket } from '../engine/sessions';
import { exportTemplatesJson, parseImportedTemplates } from '../engine/templates';
import type {
  ChartAppearancePrefs,
  ChartConfig,
  ChartTemplateRecord,
  CustomSessionDef,
  DrawingLineStyle,
  PriceScaleMode,
  ScaleConfig,
  SessionOverlayConfig,
  TimeAxisConfig,
} from '../types/mevo';

interface ChartConfigPopoverProps {
  chart: ChartConfig;
  templates: ChartTemplateRecord[];
  onPatchChart: (patch: Partial<ChartConfig>) => void;
  onPatchAppearance: (patch: Partial<ChartAppearancePrefs>) => void;
  onPatchScale: (patch: Partial<ScaleConfig>) => void;
  onPatchTimeAxis: (patch: Partial<TimeAxisConfig>) => void;
  onPatchSessions: (patch: Partial<SessionOverlayConfig>) => void;
  onResetScale: () => void;
  onGoToDate: (ts: number) => void;
  onReturnToLatest: () => void;
  onStepRange: (dir: -1 | 1) => void;
  onSaveTemplate: (name: string) => void;
  onApplyTemplate: (tpl: ChartTemplateRecord) => void;
  onRenameTemplate: (id: string, name: string) => void;
  onDuplicateTemplate: (id: string) => void;
  onDeleteTemplate: (id: string) => void;
  onSetDefaultTemplate: (id: string) => void;
  onImportTemplates: (tpls: ChartTemplateRecord[]) => void;
  onResetTemplates: () => void;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

type PopTab = 'scale' | 'time' | 'style' | 'sessions' | 'templates';

export const ChartConfigPopover: React.FC<ChartConfigPopoverProps> = ({
  chart,
  templates,
  onPatchChart,
  onPatchAppearance,
  onPatchScale,
  onPatchTimeAxis,
  onPatchSessions,
  onResetScale,
  onGoToDate,
  onReturnToLatest,
  onStepRange,
  onSaveTemplate,
  onApplyTemplate,
  onRenameTemplate,
  onDuplicateTemplate,
  onDeleteTemplate,
  onSetDefaultTemplate,
  onImportTemplates,
  onResetTemplates,
  onClose,
  onNotify,
}) => {
  const [tab, setTab] = useState<PopTab>('scale');
  const [dateInput, setDateInput] = useState('');
  const [tplName, setTplName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renamingText, setRenamingText] = useState('');
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [csName, setCsName] = useState('');
  const [csStart, setCsStart] = useState('08:00');
  const [csEnd, setCsEnd] = useState('12:00');
  const [csColor, setCsColor] = useState('#A78BFA');

  const scale = chart.scaleConfig || {};
  const time = chart.timeAxisConfig || {};
  const sess: SessionOverlayConfig = { ...DEFAULT_SESSION_CONFIG, ...(chart.sessionConfig || {}) };
  const app = chart.appearance || {};
  const isCrypto = isContinuousCryptoMarket(chart.marketType);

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
    const res = parseImportedTemplates(importText);
    if (!res.ok) {
      setImportError(res.error);
      onNotify?.(`Import failed: ${res.error}`);
      return;
    }
    setImportError(null);
    onImportTemplates(res.templates);
    setImportText('');
    setShowImport(false);
    onNotify?.(`Imported ${res.templates.length} template(s)`);
  };

  return (
    <div
      className="fixed top-20 right-4 z-50 w-[320px] max-h-[78vh] flex flex-col rounded border shadow-2xl overflow-hidden text-[11px]"
      style={{
        backgroundColor: 'var(--bg-panel)',
        borderColor: 'var(--border-strong)',
        color: 'var(--text-primary)',
      }}
    >
      <div
        className="flex items-center justify-between px-3 py-2 border-b"
        style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-elevated)' }}
      >
        <span className="font-semibold text-[11px]">Chart Settings · {chart.symbol}</span>
        <button type="button" className="p-1 rounded hover:bg-white/10" onClick={onClose}>
          <X size={13} />
        </button>
      </div>

      <div className="flex border-b text-[9.5px] font-semibold" style={{ borderColor: 'var(--border)' }}>
        {(['scale', 'time', 'style', 'sessions', 'templates'] as PopTab[]).map((t) => (
          <button type="button"
            key={t}
            className={`flex-1 py-1.5 capitalize ${
              tab === t ? 'text-[var(--brass-bright)] border-b-2 border-[var(--brass)]' : 'text-[var(--text-muted)]'
            }`}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
      </div>

      <div className="p-3 overflow-y-auto space-y-2.5 flex-1">
        {tab === 'scale' && (
          <div className="space-y-2.5">
            <label className="block">
              <span className="text-[9.5px] text-[var(--text-muted)]">Price Scale Mode</span>
              <select
                value={scale.mode || (chart.logScale ? 'log' : 'normal')}
                onChange={(e) => {
                  const m = e.target.value as PriceScaleMode;
                  onPatchScale({ mode: m });
                  onPatchChart({ logScale: m === 'log' });
                }}
                className="mt-0.5 w-full px-2 py-1 rounded border bg-black/30 text-[11px]"
                style={{ borderColor: 'var(--border)' }}
              >
                <option value="normal">Normal (Linear)</option>
                <option value="log">Logarithmic</option>
                <option value="percent">Percent (%)</option>
                <option value="indexed100">Indexed to 100</option>
              </select>
            </label>

            <div className="grid grid-cols-2 gap-1.5 text-[10px]">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(scale.inverted)}
                  onChange={(e) => onPatchScale({ inverted: e.target.checked })}
                />
                Invert Scale
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={scale.visible !== false}
                  onChange={(e) => onPatchScale({ visible: e.target.checked })}
                />
                Show Price Axis
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={scale.autoScale ?? chart.autoScale}
                  onChange={(e) => {
                    onPatchScale({ autoScale: e.target.checked });
                    onPatchChart({ autoScale: e.target.checked });
                  }}
                />
                Auto Scale
              </label>
            </div>

            {!(scale.autoScale ?? chart.autoScale) && (
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="text-[9.5px] text-[var(--text-muted)]">Manual Min</span>
                  <input
                    type="number"
                    step="any"
                    value={scale.manualMin ?? ''}
                    placeholder="auto"
                    onChange={(e) =>
                      onPatchScale({ manualMin: e.target.value === '' ? null : Number(e.target.value) })
                    }
                    className="mt-0.5 w-full px-1.5 py-1 rounded border bg-black/30 font-mono text-[10.5px]"
                    style={{ borderColor: 'var(--border)' }}
                  />
                </label>
                <label className="block">
                  <span className="text-[9.5px] text-[var(--text-muted)]">Manual Max</span>
                  <input
                    type="number"
                    step="any"
                    value={scale.manualMax ?? ''}
                    placeholder="auto"
                    onChange={(e) =>
                      onPatchScale({ manualMax: e.target.value === '' ? null : Number(e.target.value) })
                    }
                    className="mt-0.5 w-full px-1.5 py-1 rounded border bg-black/30 font-mono text-[10.5px]"
                    style={{ borderColor: 'var(--border)' }}
                  />
                </label>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[9.5px] text-[var(--text-muted)]">Top Margin ({scale.topMarginPct ?? 8}%)</span>
                <input
                  type="range"
                  min={0}
                  max={30}
                  value={scale.topMarginPct ?? 8}
                  onChange={(e) => onPatchScale({ topMarginPct: Number(e.target.value) })}
                  className="w-full"
                />
              </label>
              <label className="block">
                <span className="text-[9.5px] text-[var(--text-muted)]">Bottom Margin ({scale.bottomMarginPct ?? 12}%)</span>
                <input
                  type="range"
                  min={0}
                  max={30}
                  value={scale.bottomMarginPct ?? 12}
                  onChange={(e) => onPatchScale({ bottomMarginPct: Number(e.target.value) })}
                  className="w-full"
                />
              </label>
            </div>

            <button type="button"
              className="w-full py-1.5 rounded border text-[10.5px] font-semibold flex items-center justify-center gap-1.5 hover:bg-white/5"
              style={{ borderColor: 'var(--border-strong)' }}
              onClick={onResetScale}
            >
              <RotateCcw size={11} /> Reset Price & Time Scale
            </button>
          </div>
        )}

        {tab === 'time' && (
          <div className="space-y-2.5">
            <label className="block">
              <span className="text-[9.5px] text-[var(--text-muted)]">Timezone (DST-safe Intl)</span>
              <select
                value={time.timezone || 'UTC'}
                onChange={(e) => onPatchTimeAxis({ timezone: e.target.value })}
                className="mt-0.5 w-full px-2 py-1 rounded border bg-black/30 text-[10.5px]"
                style={{ borderColor: 'var(--border)' }}
              >
                {COMMON_TIMEZONES.map((tz) => (
                  <option key={tz.value} value={tz.value}>
                    {tz.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="grid grid-cols-2 gap-1.5 text-[10px]">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={time.showTimeAxis !== false}
                  onChange={(e) => onPatchTimeAxis({ showTimeAxis: e.target.checked })}
                />
                Show Time Axis
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(time.showSessionSeparators)}
                  onChange={(e) => onPatchTimeAxis({ showSessionSeparators: e.target.checked })}
                />
                Day Separators
              </label>
            </div>

            <label className="block">
              <span className="text-[9.5px] text-[var(--text-muted)]">Right Future Margin ({time.rightMarginBars ?? 4} bars)</span>
              <input
                type="range"
                min={0}
                max={40}
                value={time.rightMarginBars ?? 4}
                onChange={(e) => onPatchTimeAxis({ rightMarginBars: Number(e.target.value) })}
                className="w-full"
              />
            </label>

            <label className="block">
              <span className="text-[9.5px] text-[var(--text-muted)]">Candle Count / Spacing ({chart.viewCount} bars)</span>
              <input
                type="range"
                min={20}
                max={320}
                step={5}
                value={chart.viewCount}
                onChange={(e) => onPatchChart({ viewCount: Number(e.target.value) })}
                className="w-full"
              />
            </label>

            <div className="pt-1 border-t space-y-1.5" style={{ borderColor: 'var(--border)' }}>
              <div className="text-[9.5px] text-[var(--text-muted)]">Go to Date (UTC)</div>
              <div className="flex gap-1">
                <input
                  type="datetime-local"
                  value={dateInput}
                  onChange={(e) => setDateInput(e.target.value)}
                  className="flex-1 px-1.5 py-1 rounded border bg-black/30 font-mono text-[10px]"
                  style={{ borderColor: 'var(--border)' }}
                />
                <button type="button"
                  className="px-2 py-1 rounded border text-[10px] font-semibold hover:bg-white/10"
                  style={{ borderColor: 'var(--border-strong)' }}
                  onClick={() => {
                    if (!dateInput) return;
                    const ts = Date.parse(dateInput.endsWith('Z') ? dateInput : `${dateInput}:00Z`);
                    if (Number.isFinite(ts)) onGoToDate(ts);
                  }}
                >
                  Go
                </button>
              </div>
              <div className="flex gap-1 pt-1">
                <button type="button"
                  className="flex-1 py-1 rounded border text-[10px] hover:bg-white/5"
                  style={{ borderColor: 'var(--border)' }}
                  onClick={() => onStepRange(-1)}
                >
                  ← Prev Range
                </button>
                <button type="button"
                  className="flex-1 py-1 rounded border text-[10px] hover:bg-white/5"
                  style={{ borderColor: 'var(--border)' }}
                  onClick={onReturnToLatest}
                >
                  Latest
                </button>
                <button type="button"
                  className="flex-1 py-1 rounded border text-[10px] hover:bg-white/5"
                  style={{ borderColor: 'var(--border)' }}
                  onClick={() => onStepRange(1)}
                >
                  Next →
                </button>
              </div>
            </div>
          </div>
        )}

        {tab === 'style' && (
          <div className="space-y-2 text-[10px]">
            <div className="grid grid-cols-3 gap-2">
              <label className="block">
                <span className="text-[var(--text-muted)]">Bull Body</span>
                <input
                  type="color"
                  value={app.bullColor || '#2EC4B6'}
                  onChange={(e) => onPatchAppearance({ bullColor: e.target.value })}
                  className="w-full h-6 mt-0.5 rounded bg-transparent cursor-pointer"
                />
              </label>
              <label className="block">
                <span className="text-[var(--text-muted)]">Bear Body</span>
                <input
                  type="color"
                  value={app.bearColor || '#E05A5A'}
                  onChange={(e) => onPatchAppearance({ bearColor: e.target.value })}
                  className="w-full h-6 mt-0.5 rounded bg-transparent cursor-pointer"
                />
              </label>
              <label className="block">
                <span className="text-[var(--text-muted)] flex items-center justify-between">
                  <span>Canvas BG</span>
                  {app.bgColorIsCustom && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        onPatchAppearance({ bgColor: undefined, bgColorIsCustom: false });
                      }}
                      className="text-[9px] text-[var(--accent-purple)] hover:underline px-0 py-0"
                    >
                      Auto
                    </button>
                  )}
                </span>
                <input
                  type="color"
                  value={app.bgColor || '#0B0C14'}
                  onChange={(e) => onPatchAppearance({ bgColor: e.target.value, bgColorIsCustom: true })}
                  className="w-full h-6 mt-0.5 rounded bg-transparent cursor-pointer"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[var(--text-muted)]">Body Opacity ({Math.round((app.candleOpacity ?? 1) * 100)}%)</span>
                <input
                  type="range"
                  min={0.2}
                  max={1}
                  step={0.05}
                  value={app.candleOpacity ?? 1}
                  onChange={(e) => onPatchAppearance({ candleOpacity: Number(e.target.value) })}
                  className="w-full"
                />
              </label>
              <label className="block">
                <span className="text-[var(--text-muted)]">Crosshair Style</span>
                <select
                  value={app.crosshairStyle || 'dashed'}
                  onChange={(e) => onPatchAppearance({ crosshairStyle: e.target.value as DrawingLineStyle })}
                  className="mt-0.5 w-full px-1.5 py-1 rounded border bg-black/30"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <option value="solid">Solid</option>
                  <option value="dashed">Dashed</option>
                  <option value="dotted">Dotted</option>
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={app.showGrid !== false}
                  onChange={(e) => onPatchAppearance({ showGrid: e.target.checked })}
                />
                Show Grid
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={app.showLastPriceLine !== false}
                  onChange={(e) => onPatchAppearance({ showLastPriceLine: e.target.checked })}
                />
                Last Price Line
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={app.showLastPriceLabel !== false}
                  onChange={(e) => onPatchAppearance({ showLastPriceLabel: e.target.checked })}
                />
                Last Price Tag
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(app.showPrevCloseLine)}
                  onChange={(e) => onPatchAppearance({ showPrevCloseLine: e.target.checked })}
                />
                Prev Close Line
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(app.showBidAskLines)}
                  onChange={(e) => onPatchAppearance({ showBidAskLines: e.target.checked })}
                />
                Live Bid / Ask
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(app.showWatermark)}
                  onChange={(e) => onPatchAppearance({ showWatermark: e.target.checked })}
                />
                Watermark
              </label>
            </div>

            {app.showWatermark && (
              <input
                type="text"
                value={app.watermarkText || ''}
                placeholder={`${chart.symbol} · ${chart.tf.toUpperCase()}`}
                onChange={(e) => onPatchAppearance({ watermarkText: e.target.value })}
                className="w-full px-2 py-1 rounded border bg-black/25"
                style={{ borderColor: 'var(--border)' }}
              />
            )}
          </div>
        )}

        {tab === 'sessions' && (
          <div className="space-y-2 text-[10px]">
            {isCrypto && (
              <div
                className="p-1.5 rounded border text-[9.5px] leading-snug"
                style={{ borderColor: 'rgba(226,168,86,0.35)', backgroundColor: 'rgba(226,168,86,0.08)', color: 'var(--warn)' }}
              >
                24/7 continuous crypto market — session overlays are reference liquidity windows only, not exchange open/close halts.
              </div>
            )}

            <div className="grid grid-cols-2 gap-1.5">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={sess.showAsia} onChange={(e) => onPatchSessions({ showAsia: e.target.checked })} />
                Asia (00–09 UTC)
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={sess.showLondon} onChange={(e) => onPatchSessions({ showLondon: e.target.checked })} />
                London (LDN DST)
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={sess.showNewYork} onChange={(e) => onPatchSessions({ showNewYork: e.target.checked })} />
                New York (ET DST)
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={sess.showSeparators} onChange={(e) => onPatchSessions({ showSeparators: e.target.checked })} />
                Day Separators
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={sess.showOpenCloseMarkers} onChange={(e) => onPatchSessions({ showOpenCloseMarkers: e.target.checked })} />
                Open/Close Dots
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={sess.showPrevSessionHL} onChange={(e) => onPatchSessions({ showPrevSessionHL: e.target.checked })} />
                Prev Session H/L
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={sess.showPDHL} onChange={(e) => onPatchSessions({ showPDHL: e.target.checked })} />
                PDH / PDL
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={sess.showPWHL} onChange={(e) => onPatchSessions({ showPWHL: e.target.checked })} />
                PWH / PWL
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={sess.showPMHL} onChange={(e) => onPatchSessions({ showPMHL: e.target.checked })} />
                PMH / PML
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={sess.showOpeningRange} onChange={(e) => onPatchSessions({ showOpeningRange: e.target.checked })} />
                Opening Range
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={sess.showInitialBalance} onChange={(e) => onPatchSessions({ showInitialBalance: e.target.checked })} />
                Initial Balance
              </label>
            </div>

            <label className="block">
              <span className="text-[var(--text-muted)]">Shade Opacity ({Math.round(sess.shadeOpacity * 100)}%)</span>
              <input
                type="range"
                min={0.02}
                max={0.25}
                step={0.01}
                value={sess.shadeOpacity}
                onChange={(e) => onPatchSessions({ shadeOpacity: Number(e.target.value) })}
                className="w-full"
              />
            </label>

            {/* Custom Sessions */}
            <div className="pt-1.5 border-t space-y-1.5" style={{ borderColor: 'var(--border)' }}>
              <div className="text-[9.5px] font-semibold text-[var(--text-muted)]">Custom Session Windows</div>
              {(sess.customSessions || []).map((cs) => (
                <div key={cs.id} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={cs.enabled}
                    onChange={(e) =>
                      onPatchSessions({
                        customSessions: sess.customSessions.map((x) =>
                          x.id === cs.id ? { ...x, enabled: e.target.checked } : x
                        ),
                      })
                    }
                  />
                  <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: cs.color }} />
                  <span className="flex-1 truncate">
                    {cs.name} ({String(cs.startHour).padStart(2, '0')}:{String(cs.startMinute).padStart(2, '0')}–
                    {String(cs.endHour).padStart(2, '0')}:{String(cs.endMinute).padStart(2, '0')})
                  </span>
                  <button type="button"
                    className="p-0.5 text-[var(--text-muted)] hover:text-[var(--bear)]"
                    onClick={() =>
                      onPatchSessions({ customSessions: sess.customSessions.filter((x) => x.id !== cs.id) })
                    }
                  >
                    <Trash2 size={10} />
                  </button>
                </div>
              ))}
              <div className="flex items-center gap-1">
                <input
                  type="text"
                  value={csName}
                  onChange={(e) => setCsName(e.target.value)}
                  placeholder="Name"
                  className="w-20 px-1.5 py-0.5 rounded border bg-black/25"
                  style={{ borderColor: 'var(--border)' }}
                />
                <input type="time" value={csStart} onChange={(e) => setCsStart(e.target.value)} className="w-16 px-1 py-0.5 rounded border bg-black/25" style={{ borderColor: 'var(--border)' }} />
                <input type="time" value={csEnd} onChange={(e) => setCsEnd(e.target.value)} className="w-16 px-1 py-0.5 rounded border bg-black/25" style={{ borderColor: 'var(--border)' }} />
                <input type="color" value={csColor} onChange={(e) => setCsColor(e.target.value)} className="w-5 h-5 p-0 border-0 bg-transparent cursor-pointer" />
                <button type="button"
                  className="p-1 rounded border hover:bg-white/10"
                  style={{ borderColor: 'var(--border-strong)' }}
                  onClick={addCustomSession}
                >
                  <Plus size={10} />
                </button>
              </div>
            </div>
          </div>
        )}

        {tab === 'templates' && (
          <div className="space-y-2 text-[10px]">
            <div className="text-[9.5px] text-[var(--text-muted)]">
              Saves chart type, styling, scale, time axis, sessions & indicators. Never overwrites workspaces or drawings.
            </div>
            <div className="flex gap-1">
              <input
                type="text"
                value={tplName}
                onChange={(e) => setTplName(e.target.value)}
                placeholder="Template name..."
                className="flex-1 px-2 py-1 rounded border bg-black/25"
                style={{ borderColor: 'var(--border)' }}
              />
              <button type="button"
                className="px-2.5 py-1 rounded border font-semibold hover:bg-white/10"
                style={{ borderColor: 'var(--brass)', color: 'var(--brass-bright)' }}
                onClick={() => {
                  if (tplName.trim()) {
                    onSaveTemplate(tplName.trim());
                    setTplName('');
                  }
                }}
              >
                Save
              </button>
            </div>

            <div className="space-y-1">
              {templates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="flex items-center gap-1 p-1.5 rounded border bg-black/20"
                  style={{ borderColor: tpl.isDefault ? 'var(--brass)' : 'var(--border)' }}
                >
                  {renamingId === tpl.id ? (
                    <input
                      ref={(el) => {
                        if (el && document.activeElement !== el) el.focus();
                      }}
                      type="text"
                      value={renamingText}
                      onChange={(e) => setRenamingText(e.target.value)}
                      onBlur={() => {
                        if (renamingText.trim()) onRenameTemplate(tpl.id, renamingText.trim());
                        setRenamingId(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && renamingText.trim()) {
                          onRenameTemplate(tpl.id, renamingText.trim());
                          setRenamingId(null);
                        } else if (e.key === 'Escape') {
                          setRenamingId(null);
                        }
                      }}
                      className="flex-1 min-w-0 px-1 py-0 bg-black/40 border rounded text-[10px]"
                      style={{ borderColor: 'var(--brass)' }}
                    />
                  ) : (
                    <button type="button"
                      className="flex-1 text-left font-semibold truncate hover:text-[var(--brass-bright)]"
                      onClick={() => onApplyTemplate(tpl)}
                      title="Apply template to active chart"
                    >
                      {tpl.name}
                    </button>
                  )}
                  <button type="button"
                    className={`p-0.5 rounded hover:bg-white/10 ${tpl.isDefault ? 'text-[var(--brass-bright)]' : 'text-[var(--text-muted)]'}`}
                    title="Set as default"
                    onClick={() => onSetDefaultTemplate(tpl.id)}
                  >
                    <Star size={11} />
                  </button>
                  <button type="button"
                    className="p-0.5 rounded hover:bg-white/10 text-[var(--text-muted)]"
                    title="Duplicate"
                    onClick={() => onDuplicateTemplate(tpl.id)}
                  >
                    <Plus size={11} />
                  </button>
                  <button type="button"
                    className="p-0.5 rounded hover:bg-white/10 text-[var(--text-muted)]"
                    title="Rename"
                    onClick={() => {
                      setRenamingId(tpl.id);
                      setRenamingText(tpl.name);
                    }}
                  >
                    R
                  </button>
                  <button type="button"
                    className="p-0.5 rounded hover:bg-[var(--bear)]/20 text-[var(--text-muted)] hover:text-[var(--bear)]"
                    title="Delete"
                    onClick={() => onDeleteTemplate(tpl.id)}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              ))}
            </div>

            <div className="flex gap-1 pt-1 border-t" style={{ borderColor: 'var(--border)' }}>
              <button type="button"
                className="flex-1 py-1 rounded border flex items-center justify-center gap-1 hover:bg-white/5"
                style={{ borderColor: 'var(--border)' }}
                onClick={handleExportTemplates}
              >
                <Download size={10} /> Export
              </button>
              <button type="button"
                className="flex-1 py-1 rounded border flex items-center justify-center gap-1 hover:bg-white/5"
                style={{ borderColor: 'var(--border)' }}
                onClick={() => setShowImport(!showImport)}
              >
                <Upload size={10} /> Import
              </button>
              <button type="button"
                className="px-2 py-1 rounded border flex items-center justify-center gap-1 hover:bg-white/5"
                style={{ borderColor: 'var(--border)' }}
                onClick={onResetTemplates}
                title="Reset templates to defaults"
              >
                <RotateCcw size={10} />
              </button>
            </div>

            {showImport && (
              <div className="space-y-1">
                <textarea
                  rows={3}
                  value={importText}
                  onChange={(e) => {
                    setImportText(e.target.value);
                    if (importError) setImportError(null);
                  }}
                  placeholder="Paste template JSON..."
                  className="w-full p-1.5 rounded border bg-black/30 font-mono text-[9.5px]"
                  style={{ borderColor: importError ? 'var(--bear)' : 'var(--border)' }}
                />
                {importError && (
                  <div className="text-[9.5px] text-rose-400 leading-snug">{importError}</div>
                )}
                <button type="button"
                  className="w-full py-1 rounded border font-semibold hover:bg-white/10"
                  style={{ borderColor: 'var(--brass)', color: 'var(--brass-bright)' }}
                  onClick={handleImportSubmit}
                >
                  Import JSON
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
