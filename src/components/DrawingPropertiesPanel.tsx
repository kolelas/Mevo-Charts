/**
 * MEVO Charts — Floating Drawing Properties & Fibonacci Template Inspector
 */

import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Eye,
  EyeOff,
  Lock,
  Plus,
  Save,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import {
  DEFAULT_FIB_EXTENSION_LEVELS,
  DEFAULT_FIB_RETRACEMENT_LEVELS,
  TOOL_META_MAP,
} from '../engine/drawings/catalog';
import {
  MAX_IMAGE_DATA_URL_LENGTH,
  defaultTableData,
  generateGhostFeedBars,
  normalizeTableData,
  sanitizeImageDataUrl,
} from '../engine/drawings/compute';
import {
  loadDrawingDefaults,
  loadFibTemplates,
  saveDrawingDefaults,
  saveFibTemplates,
} from '../engine/drawings/defaultsStore';
import { ScopeBadge } from './settings/SettingsPrimitives';
import type {
  DrawingGroup,
  DrawingLineStyle,
  DrawingObject,
  DrawingTextAlign,
  FibLevelConfig,
  FibTemplate,
  Timeframe,
} from '../types/mevo';

interface DrawingPropertiesPanelProps {
  drawing: DrawingObject;
  multiCount: number;
  groups: DrawingGroup[];
  currentTimeframe: Timeframe;
  onUpdate: (patch: Partial<DrawingObject>) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onZOrder: (dir: 'up' | 'down') => void;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

const COLOR_SWATCHES = ['#2563EB', '#38BDF8', '#2EC4B6', '#F59E0B', '#E2A856', '#E05A5A', '#A78BFA', '#E6EAF0'];

function toDateTimeLocal(ts: number | undefined): string {
  if (ts == null || !Number.isFinite(ts)) return '';
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

function fromDateTimeLocal(val: string): number | undefined {
  if (!val) return undefined;
  const parsed = Date.parse(val.endsWith('Z') ? val : `${val}:00Z`);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export const DrawingPropertiesPanel: React.FC<DrawingPropertiesPanelProps> = ({
  drawing,
  multiCount,
  groups,
  currentTimeframe,
  onUpdate,
  onDuplicate,
  onDelete,
  onZOrder,
  onClose,
  onNotify,
}) => {
  const meta = TOOL_META_MAP[drawing.tool];
  const [tab, setTab] = useState<'style' | 'coords' | 'fib'>('style');
  const [fibTemplates, setFibTemplates] = useState<FibTemplate[]>(() => loadFibTemplates());
  const [newTplName, setNewTplName] = useState('');

  const isFib =
    drawing.tool === 'fib' ||
    drawing.tool === 'fib_ext' ||
    drawing.tool === 'fib_proj' ||
    drawing.tool === 'fib_channel';
  const fibLevels: FibLevelConfig[] =
    drawing.fibLevels && drawing.fibLevels.length > 0
      ? drawing.fibLevels
      : drawing.tool === 'fib_ext' || drawing.tool === 'fib_proj'
        ? DEFAULT_FIB_EXTENSION_LEVELS
        : DEFAULT_FIB_RETRACEMENT_LEVELS;

  const updateFibLevel = (idx: number, patch: Partial<FibLevelConfig>) => {
    const next = fibLevels.map((lv, i) => (i === idx ? { ...lv, ...patch } : lv));
    onUpdate({ fibLevels: next });
  };

  const addFibLevel = () => {
    const next = [
      ...fibLevels,
      {
        id: `fl_${Date.now().toString(36)}`,
        ratio: 1.5,
        label: '150.0%',
        color: '#60A5FA',
        lineStyle: 'dashed' as DrawingLineStyle,
        visible: true,
        labelPos: 'left' as const,
      },
    ];
    onUpdate({ fibLevels: next });
  };

  const removeFibLevel = (idx: number) => {
    onUpdate({ fibLevels: fibLevels.filter((_, i) => i !== idx) });
  };

  const applyFibTemplate = (tpl: FibTemplate) => {
    onUpdate({
      fibLevels: tpl.levels.map((l) => ({ ...l })),
      fibTemplateId: tpl.id,
      extendRight: tpl.extendRight ?? drawing.extendRight,
      showPrice: tpl.showPrices ?? drawing.showPrice,
    });
    onNotify?.(`Applied Fib template: ${tpl.name}`);
  };

  const saveCurrentFibTemplate = () => {
    const name = newTplName.trim();
    if (!name) return;
    const tpl: FibTemplate = {
      id: `ftpl_${Date.now().toString(36)}`,
      name,
      levels: fibLevels.map((l) => ({ ...l })),
      extendRight: drawing.extendRight !== false,
      showPrices: drawing.showPrice !== false,
    };
    const next = [...fibTemplates, tpl];
    setFibTemplates(next);
    saveFibTemplates(next);
    setNewTplName('');
    onNotify?.(`Saved Fib template: ${name}`);
  };

  const deleteFibTemplate = (id: string) => {
    const next = fibTemplates.filter((t) => t.id !== id);
    setFibTemplates(next);
    saveFibTemplates(next);
  };

  const saveAsToolDefault = () => {
    const map = loadDrawingDefaults();
    map[drawing.tool] = {
      color: drawing.color || meta?.defaultColor || '#2563EB',
      lineWidth: drawing.lineWidth ?? 1.5,
      lineStyle: drawing.lineStyle || 'solid',
      fillColor: drawing.fillColor,
      fillOpacity: drawing.fillOpacity ?? 0.14,
      textSize: drawing.textSize ?? 11,
      textAlign: drawing.textAlign || 'left',
      showLabel: drawing.showLabel !== false,
      showPrice: drawing.showPrice !== false,
      showPercent: drawing.showPercent !== false,
      showCoords: Boolean(drawing.showCoords),
      extendLeft: Boolean(drawing.extendLeft),
      extendRight: Boolean(drawing.extendRight),
    };
    saveDrawingDefaults(map);
    onNotify?.(`Saved style as default for ${meta?.name || drawing.tool}`);
  };

  const tfOnlyCurrent =
    Array.isArray(drawing.visibility?.timeframes) && drawing.visibility.timeframes.length > 0;

  return (
    <div
      className="mevo-drawing-props-panel fixed bottom-4 left-12 z-40 w-[304px] max-h-[70vh] flex flex-col rounded-md border shadow-2xl overflow-hidden text-[12px]"
      style={{
        backgroundColor: 'var(--bg-panel)',
        borderColor: 'var(--border-strong)',
        color: 'var(--text-primary)',
      }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between px-3 py-2 border-b"
        style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-elevated)' }}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-semibold truncate text-[12.5px]">
              {multiCount > 1 ? `${multiCount} Drawings Selected` : drawing.name || meta?.name || drawing.tool}
            </span>
            <ScopeBadge scope="object" label="Object" />
          </div>
          {drawing.usesInterpolatedTime && (
            <div className="text-[12px] font-mono text-[var(--warn)]">EXTRAPOLATED FUTURE TIME</div>
          )}
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <button type="button"
            className="p-1 rounded hover:bg-white/10"
            title={drawing.visible === false ? 'Show' : 'Hide'}
            onClick={() => onUpdate({ visible: drawing.visible === false })}
          >
            {drawing.visible === false ? <EyeOff size={12} /> : <Eye size={12} />}
          </button>
          <button type="button"
            className="p-1 rounded hover:bg-white/10"
            title={drawing.locked ? 'Unlock' : 'Lock'}
            onClick={() => onUpdate({ locked: !drawing.locked })}
          >
            {drawing.locked ? <Lock size={12} className="text-[var(--warn)]" /> : <Unlock size={12} />}
          </button>
          <button type="button" className="p-1 rounded hover:bg-white/10" title="Bring Forward" onClick={() => onZOrder('up')}>
            <ArrowUp size={12} />
          </button>
          <button type="button" className="p-1 rounded hover:bg-white/10" title="Send Backward" onClick={() => onZOrder('down')}>
            <ArrowDown size={12} />
          </button>
          <button type="button" className="p-1 rounded hover:bg-white/10" title="Duplicate" onClick={onDuplicate}>
            <Copy size={12} />
          </button>
          <button type="button"
            className="p-1 rounded hover:bg-[var(--bear)]/20 text-[var(--bear)]"
            title="Delete"
            onClick={onDelete}
          >
            <Trash2 size={12} />
          </button>
          <button type="button" className="p-1 rounded hover:bg-white/10" title="Close" onClick={onClose}>
            <X size={12} />
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex border-b text-[11.5px] font-semibold" style={{ borderColor: 'var(--border)' }}>
        <button type="button"
          className={`flex-1 py-1.5 ${tab === 'style' ? 'text-[var(--brass-bright)] border-b-2 border-[var(--brass)]' : 'text-[var(--text-muted)]'}`}
          onClick={() => setTab('style')}
        >
          Style
        </button>
        <button type="button"
          className={`flex-1 py-1.5 ${tab === 'coords' ? 'text-[var(--brass-bright)] border-b-2 border-[var(--brass)]' : 'text-[var(--text-muted)]'}`}
          onClick={() => setTab('coords')}
        >
          Coords
        </button>
        {isFib && (
          <button type="button"
            className={`flex-1 py-1.5 ${tab === 'fib' ? 'text-[var(--brass-bright)] border-b-2 border-[var(--brass)]' : 'text-[var(--text-muted)]'}`}
            onClick={() => setTab('fib')}
          >
            Fib Levels
          </button>
        )}
      </div>

      {/* Body */}
      <div className="p-2.5 overflow-y-auto space-y-2.5 flex-1">
        {tab === 'style' && (
          <>
            <label className="block">
              <span className="text-[11px] text-[var(--text-muted)]">Name / Label</span>
              <input
                type="text"
                value={drawing.name || ''}
                placeholder={meta?.name || drawing.tool}
                onChange={(e) => onUpdate({ name: e.target.value })}
                className="mt-0.5 w-full px-2 py-1 rounded border bg-black/25 text-[11px]"
                style={{ borderColor: 'var(--border)' }}
              />
            </label>

            {(meta?.hasText || drawing.tool === 'rect' || drawing.tool === 'callout') && (
              <label className="block">
                <span className="text-[11px] text-[var(--text-muted)]">Annotation Text</span>
                <input
                  type="text"
                  value={drawing.text || ''}
                  onChange={(e) => onUpdate({ text: e.target.value })}
                  className="mt-0.5 w-full px-2 py-1 rounded border bg-black/25 text-[11px]"
                  style={{ borderColor: 'var(--border)' }}
                />
              </label>
            )}

            {drawing.tool === 'fib_spiral' && (
              <label className="flex items-center gap-1.5 text-[11px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(drawing.spiralReverse)}
                  onChange={(e) => onUpdate({ spiralReverse: e.target.checked })}
                />
                Reverse Golden Spiral Winding
              </label>
            )}

            {(drawing.tool === 'fixed_range_vp' || drawing.tool === 'anchored_vp') && (
              <div className="grid grid-cols-2 gap-2 p-2 rounded border bg-black/20" style={{ borderColor: 'var(--border)' }}>
                <label className="block">
                  <span className="text-[11px] text-[var(--text-muted)]">Rows ({drawing.vpRows ?? 24})</span>
                  <input
                    type="range"
                    min={8}
                    max={64}
                    step={2}
                    value={drawing.vpRows ?? 24}
                    onChange={(e) => onUpdate({ vpRows: Number(e.target.value) })}
                    className="w-full"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-[var(--text-muted)]">VA % ({Math.round((drawing.vpValueAreaPct ?? 0.7) * 100)}%)</span>
                  <input
                    type="range"
                    min={40}
                    max={95}
                    step={5}
                    value={Math.round((drawing.vpValueAreaPct ?? 0.7) * 100)}
                    onChange={(e) => onUpdate({ vpValueAreaPct: Number(e.target.value) / 100 })}
                    className="w-full"
                  />
                </label>
              </div>
            )}

            {drawing.tool === 'ghost_feed' && (
              <div className="space-y-1.5 p-2 rounded border bg-black/20" style={{ borderColor: 'var(--border)' }}>
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span>Ghost Projection (Isolated)</span>
                  <button
                    type="button"
                    className="px-1.5 py-0.5 rounded border text-[11px] text-[#A78BFA] hover:bg-white/10"
                    style={{ borderColor: 'var(--border-strong)' }}
                    onClick={() => {
                      const cnt = drawing.ghostConfig?.count ?? 16;
                      const vol = drawing.ghostConfig?.volatility ?? 0.012;
                      const seed = ((drawing.ghostConfig?.seed ?? 1337) + 97) % 99991;
                      onUpdate({
                        ghostConfig: { count: cnt, volatility: vol, seed },
                        ghostBars: generateGhostFeedBars(drawing.p1, drawing.p2, cnt, vol, seed),
                      });
                    }}
                  >
                    Regenerate
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="text-[11px] text-[var(--text-muted)]">Bars ({drawing.ghostConfig?.count ?? 16})</span>
                    <input
                      type="range"
                      min={6}
                      max={48}
                      step={2}
                      value={drawing.ghostConfig?.count ?? 16}
                      onChange={(e) => {
                        const count = Number(e.target.value);
                        const vol = drawing.ghostConfig?.volatility ?? 0.012;
                        const seed = drawing.ghostConfig?.seed ?? 1337;
                        onUpdate({
                          ghostConfig: { count, volatility: vol, seed },
                          ghostBars: generateGhostFeedBars(drawing.p1, drawing.p2, count, vol, seed),
                        });
                      }}
                      className="w-full"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] text-[var(--text-muted)]">Volatility ({((drawing.ghostConfig?.volatility ?? 0.012) * 100).toFixed(1)}%)</span>
                    <input
                      type="range"
                      min={2}
                      max={60}
                      step={2}
                      value={Math.round((drawing.ghostConfig?.volatility ?? 0.012) * 1000)}
                      onChange={(e) => {
                        const volatility = Number(e.target.value) / 1000;
                        const count = drawing.ghostConfig?.count ?? 16;
                        const seed = drawing.ghostConfig?.seed ?? 1337;
                        onUpdate({
                          ghostConfig: { count, volatility, seed },
                          ghostBars: generateGhostFeedBars(drawing.p1, drawing.p2, count, volatility, seed),
                        });
                      }}
                      className="w-full"
                    />
                  </label>
                </div>
              </div>
            )}

            {drawing.tool === 'table' && (() => {
              const td = normalizeTableData(drawing.tableData) || defaultTableData(3, 3);
              const rows = td.rows;
              const cols = rows[0]?.length || 3;
              const updateCell = (ri: number, ci: number, val: string) => {
                const nextRows = rows.map((r, rIdx) => (rIdx === ri ? r.map((c, cIdx) => (cIdx === ci ? val : c)) : r));
                onUpdate({ tableData: { ...td, rows: nextRows } });
              };
              const addRow = () => {
                if (rows.length >= 12) return;
                onUpdate({
                  tableData: {
                    ...td,
                    rows: [...rows, Array.from({ length: cols }, (_, ci) => `R${rows.length}C${ci + 1}`)],
                  },
                });
              };
              const removeRow = () => {
                if (rows.length <= 1) return;
                onUpdate({ tableData: { ...td, rows: rows.slice(0, -1) } });
              };
              const addCol = () => {
                if (cols >= 8) return;
                const nextRows = rows.map((r, ri) => [...r, ri === 0 ? `Col ${cols + 1}` : `R${ri}C${cols + 1}`]);
                onUpdate({ tableData: { ...td, rows: nextRows, widthPx: Math.min(600, (td.widthPx ?? 228) + 70) } });
              };
              const removeCol = () => {
                if (cols <= 1) return;
                const nextRows = rows.map((r) => r.slice(0, -1));
                onUpdate({ tableData: { ...td, rows: nextRows, widthPx: Math.max(140, (td.widthPx ?? 228) - 70) } });
              };
              return (
                <div className="space-y-1.5 p-2 rounded border bg-black/20" style={{ borderColor: 'var(--border)' }}>
                  <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                    <span>Table ({rows.length}×{cols})</span>
                    <label className="flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={td.hasHeader !== false}
                        onChange={(e) => onUpdate({ tableData: { ...td, hasHeader: e.target.checked } })}
                      />
                      Header
                    </label>
                  </div>
                  <div className="flex gap-1 text-[11px]">
                    <button type="button" className="px-1.5 py-0.5 rounded border hover:bg-white/10" style={{ borderColor: 'var(--border)' }} onClick={addRow}>+Row</button>
                    <button type="button" className="px-1.5 py-0.5 rounded border hover:bg-white/10" style={{ borderColor: 'var(--border)' }} onClick={removeRow}>-Row</button>
                    <button type="button" className="px-1.5 py-0.5 rounded border hover:bg-white/10" style={{ borderColor: 'var(--border)' }} onClick={addCol}>+Col</button>
                    <button type="button" className="px-1.5 py-0.5 rounded border hover:bg-white/10" style={{ borderColor: 'var(--border)' }} onClick={removeCol}>-Col</button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="text-[11px] text-[var(--text-muted)]">Width ({td.widthPx ?? 228}px)</span>
                      <input
                        type="range"
                        min={140}
                        max={560}
                        step={12}
                        value={td.widthPx ?? 228}
                        onChange={(e) => onUpdate({ tableData: { ...td, widthPx: Number(e.target.value) } })}
                        className="w-full"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] text-[var(--text-muted)]">Row H ({td.rowHeightPx ?? 22}px)</span>
                      <input
                        type="range"
                        min={18}
                        max={38}
                        step={2}
                        value={td.rowHeightPx ?? 22}
                        onChange={(e) => onUpdate({ tableData: { ...td, rowHeightPx: Number(e.target.value) } })}
                        className="w-full"
                      />
                    </label>
                  </div>
                  <div className="max-h-36 overflow-auto space-y-1">
                    {(() => {
                      const rowNodes: React.ReactNode[] = [];
                      for (let r = 0; r < rows.length; r += 1) {
                        const row = rows[r];
                        const cellNodes: React.ReactNode[] = [];
                        for (let c = 0; c < row.length; c += 1) {
                          const rowIdx = r;
                          const colIdx = c;
                          cellNodes.push(
                            <input
                              key={`tbl-cell-${drawing.id}-${rowIdx}-${colIdx}`}
                              type="text"
                              value={row[colIdx]}
                              onChange={(e) => updateCell(rowIdx, colIdx, e.target.value)}
                              className={`px-1 py-0.5 rounded border bg-black/30 text-[11px] font-mono min-w-0 ${rowIdx === 0 && td.hasHeader !== false ? 'font-semibold text-white' : ''}`}
                              style={{ borderColor: 'var(--border)' }}
                            />,
                          );
                        }
                        rowNodes.push(
                          <div
                            key={`tbl-row-${drawing.id}-${r}`}
                            className="grid gap-1"
                            style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
                          >
                            {cellNodes}
                          </div>,
                        );
                      }
                      return rowNodes;
                    })()}
                  </div>
                </div>
              );
            })()}

            {drawing.tool === 'image' && (
              <div className="space-y-1.5 p-2 rounded border bg-black/20" style={{ borderColor: 'var(--border)' }}>
                <div className="text-[11px] text-[var(--text-muted)]">Local Image Overlay (PNG/JPG/WebP/GIF)</div>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    if (file.size > 500_000) {
                      onNotify?.('Image exceeds 500 KB local persistence limit');
                      return;
                    }
                    const reader = new FileReader();
                    reader.onload = () => {
                      const clean = sanitizeImageDataUrl(reader.result);
                      if (!clean || clean.length > MAX_IMAGE_DATA_URL_LENGTH) {
                        onNotify?.('Unsupported or oversized image format');
                        return;
                      }
                      onUpdate({ imageDataUrl: clean });
                    };
                    reader.readAsDataURL(file);
                  }}
                  className="w-full text-[11px] text-[var(--text-muted)]"
                />
                <label className="block">
                  <span className="text-[11px] text-[var(--text-muted)]">Image Opacity ({Math.round((drawing.imageOpacity ?? 0.85) * 100)}%)</span>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    step={5}
                    value={Math.round((drawing.imageOpacity ?? 0.85) * 100)}
                    onChange={(e) => onUpdate({ imageOpacity: Number(e.target.value) / 100 })}
                    className="w-full"
                  />
                </label>
                {drawing.imageDataUrl && (
                  <button
                    type="button"
                    className="w-full py-1 rounded border text-[11px] text-[var(--bear)] hover:bg-[var(--bear)]/10"
                    style={{ borderColor: 'var(--border)' }}
                    onClick={() => onUpdate({ imageDataUrl: undefined })}
                  >
                    Clear Embedded Image
                  </button>
                )}
              </div>
            )}

            <div>
              <div className="text-[11px] text-[var(--text-muted)] mb-1">Line Color</div>
              <div className="flex items-center gap-1 flex-wrap">
                {COLOR_SWATCHES.map((c) => (
                  <button type="button"
                    key={c}
                    className={`w-4 h-4 rounded-sm border ${(drawing.color || meta?.defaultColor) === c ? 'border-white scale-110' : 'border-transparent'}`}
                    style={{ backgroundColor: c }}
                    onClick={() => onUpdate({ color: c })}
                  />
                ))}
                <input
                  type="color"
                  value={drawing.color || meta?.defaultColor || '#2563EB'}
                  onChange={(e) => onUpdate({ color: e.target.value })}
                  className="w-5 h-5 p-0 border-0 bg-transparent cursor-pointer"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[11px] text-[var(--text-muted)]">Width ({(drawing.lineWidth ?? 1.5).toFixed(1)}px)</span>
                <input
                  type="range"
                  min={0.5}
                  max={drawing.tool === 'highlighter' ? 24 : 5}
                  step={0.5}
                  value={drawing.lineWidth ?? 1.5}
                  onChange={(e) => onUpdate({ lineWidth: Number(e.target.value) })}
                  className="w-full"
                />
              </label>
              <label className="block">
                <span className="text-[11px] text-[var(--text-muted)]">Line Style</span>
                <select
                  value={drawing.lineStyle || 'solid'}
                  onChange={(e) => onUpdate({ lineStyle: e.target.value as DrawingLineStyle })}
                  className="mt-0.5 w-full px-1.5 py-1 rounded border bg-black/30 text-[11px]"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <option value="solid">Solid</option>
                  <option value="dashed">Dashed</option>
                  <option value="dotted">Dotted</option>
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[11px] text-[var(--text-muted)]">Fill Opacity ({Math.round((drawing.fillOpacity ?? 0.14) * 100)}%)</span>
                <input
                  type="range"
                  min={0}
                  max={0.75}
                  step={0.02}
                  value={drawing.fillOpacity ?? 0.14}
                  onChange={(e) => onUpdate({ fillOpacity: Number(e.target.value) })}
                  className="w-full"
                />
              </label>
              <label className="block">
                <span className="text-[11px] text-[var(--text-muted)]">Text Size / Align</span>
                <div className="flex gap-1 mt-0.5">
                  <input
                    type="number"
                    min={8}
                    max={24}
                    value={drawing.textSize ?? 11}
                    onChange={(e) => onUpdate({ textSize: Number(e.target.value) || 11 })}
                    className="w-[54px] shrink-0 px-1.5 py-0.5 rounded border bg-black/30 text-[11px]"
                    style={{ borderColor: 'var(--border)' }}
                  />
                  <select
                    value={drawing.textAlign || 'left'}
                    onChange={(e) => onUpdate({ textAlign: e.target.value as DrawingTextAlign })}
                    className="flex-1 px-1 py-0.5 rounded border bg-black/30 text-[11px]"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <option value="left">Left</option>
                    <option value="center">Center</option>
                    <option value="right">Right</option>
                  </select>
                </div>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px]">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={drawing.showLabel !== false}
                  onChange={(e) => onUpdate({ showLabel: e.target.checked })}
                />
                Show Label
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={drawing.showPrice !== false}
                  onChange={(e) => onUpdate({ showPrice: e.target.checked })}
                />
                Show Price
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={drawing.extendLeft === true}
                  onChange={(e) => onUpdate({ extendLeft: e.target.checked })}
                />
                Extend Left
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={drawing.extendRight === true}
                  onChange={(e) => onUpdate({ extendRight: e.target.checked })}
                />
                Extend Right
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={drawing.showPercent !== false}
                  onChange={(e) => onUpdate({ showPercent: e.target.checked })}
                />
                Show % Delta
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(drawing.showCoords)}
                  onChange={(e) => onUpdate({ showCoords: e.target.checked })}
                />
                Coords Badge
              </label>
            </div>

            <label className="block">
              <span className="text-[11px] text-[var(--text-muted)]">Group</span>
              <select
                value={drawing.groupId || ''}
                onChange={(e) => onUpdate({ groupId: e.target.value || null })}
                className="mt-0.5 w-full px-1.5 py-1 rounded border bg-black/30 text-[11px]"
                style={{ borderColor: 'var(--border)' }}
              >
                <option value="">Ungrouped</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="text-[11px] text-[var(--text-muted)]">Timeframe Visibility</span>
              <select
                value={tfOnlyCurrent ? 'current' : 'all'}
                onChange={(e) =>
                  onUpdate({
                    visibility: {
                      ...(drawing.visibility || {}),
                      timeframes: e.target.value === 'current' ? [currentTimeframe] : 'all',
                    },
                  })
                }
                className="mt-0.5 w-full px-1.5 py-1 rounded border bg-black/30 text-[11px]"
                style={{ borderColor: 'var(--border)' }}
              >
                <option value="all">All Timeframes</option>
                <option value="current">Only {currentTimeframe.toUpperCase()}</option>
              </select>
            </label>

            <button type="button"
              className="w-full py-1.5 rounded border text-[11px] font-semibold flex items-center justify-center gap-1.5 hover:bg-white/5"
              style={{ borderColor: 'var(--border-strong)' }}
              title="Saves this style as the Module default for future drawings of this tool"
              onClick={saveAsToolDefault}
            >
              <Save size={11} /> Save as Tool Default (Module)
            </button>
          </>
        )}

        {tab === 'coords' && (
          <div className="space-y-2 text-[11px]">
            <label className="block">
              <span className="text-[var(--text-muted)]">Anchor 1 Price</span>
              <input
                type="number"
                step="any"
                value={Number.isFinite(drawing.p1) ? drawing.p1 : 0}
                onChange={(e) => onUpdate({ p1: Number(e.target.value) })}
                className="mt-0.5 w-full px-2 py-1 rounded border bg-black/25 font-mono"
                style={{ borderColor: 'var(--border)' }}
              />
            </label>
            <label className="block">
              <span className="text-[var(--text-muted)]">Anchor 1 Time (UTC)</span>
              <input
                type="datetime-local"
                value={toDateTimeLocal(drawing.t1)}
                onChange={(e) => {
                  const ts = fromDateTimeLocal(e.target.value);
                  if (ts != null) onUpdate({ t1: ts });
                }}
                className="mt-0.5 w-full px-2 py-1 rounded border bg-black/25 font-mono"
                style={{ borderColor: 'var(--border)' }}
              />
            </label>
            {meta && meta.anchors >= 2 && (
              <>
                <label className="block">
                  <span className="text-[var(--text-muted)]">Anchor 2 Price</span>
                  <input
                    type="number"
                    step="any"
                    value={Number.isFinite(drawing.p2) ? drawing.p2 : 0}
                    onChange={(e) => onUpdate({ p2: Number(e.target.value) })}
                    className="mt-0.5 w-full px-2 py-1 rounded border bg-black/25 font-mono"
                    style={{ borderColor: 'var(--border)' }}
                  />
                </label>
                <label className="block">
                  <span className="text-[var(--text-muted)]">Anchor 2 Time (UTC)</span>
                  <input
                    type="datetime-local"
                    value={toDateTimeLocal(drawing.t2)}
                    onChange={(e) => {
                      const ts = fromDateTimeLocal(e.target.value);
                      if (ts != null) onUpdate({ t2: ts });
                    }}
                    className="mt-0.5 w-full px-2 py-1 rounded border bg-black/25 font-mono"
                    style={{ borderColor: 'var(--border)' }}
                  />
                </label>
              </>
            )}
            {(drawing.tool === 'long_pos' || drawing.tool === 'short_pos') && (
              <div className="grid grid-cols-2 gap-2 pt-1 border-t" style={{ borderColor: 'var(--border)' }}>
                <label className="block">
                  <span className="text-[var(--bear)]">Stop-Loss Price</span>
                  <input
                    type="number"
                    step="any"
                    value={drawing.stopPrice ?? drawing.p1}
                    onChange={(e) => onUpdate({ stopPrice: Number(e.target.value) })}
                    className="mt-0.5 w-full px-1.5 py-1 rounded border bg-black/25 font-mono"
                    style={{ borderColor: 'var(--border)' }}
                  />
                </label>
                <label className="block">
                  <span className="text-[var(--bull)]">Target Price</span>
                  <input
                    type="number"
                    step="any"
                    value={drawing.targetPrice ?? drawing.p2}
                    onChange={(e) => onUpdate({ targetPrice: Number(e.target.value) })}
                    className="mt-0.5 w-full px-1.5 py-1 rounded border bg-black/25 font-mono"
                    style={{ borderColor: 'var(--border)' }}
                  />
                </label>
              </div>
            )}
          </div>
        )}

        {tab === 'fib' && isFib && (
          <div className="space-y-2">
            <div>
              <div className="text-[11px] text-[var(--text-muted)] mb-1">Templates</div>
              <div className="space-y-1">
                {fibTemplates.map((tpl) => (
                  <div key={tpl.id} className="flex items-center gap-1">
                    <button type="button"
                      className="flex-1 text-left px-2 py-1 rounded border text-[11px] hover:bg-white/5 truncate"
                      style={{ borderColor: drawing.fibTemplateId === tpl.id ? 'var(--brass)' : 'var(--border)' }}
                      onClick={() => applyFibTemplate(tpl)}
                    >
                      {tpl.name}
                    </button>
                    {!tpl.isDefault && (
                      <button type="button"
                        className="p-1 rounded hover:bg-[var(--bear)]/20 text-[var(--bear)]"
                        title="Delete template"
                        onClick={() => deleteFibTemplate(tpl.id)}
                      >
                        <Trash2 size={10} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <div className="flex gap-1 mt-1.5">
                <input
                  type="text"
                  value={newTplName}
                  onChange={(e) => setNewTplName(e.target.value)}
                  placeholder="Save levels as..."
                  className="flex-1 px-1.5 py-1 rounded border bg-black/25 text-[11px]"
                  style={{ borderColor: 'var(--border)' }}
                />
                <button type="button"
                  className="px-2 py-1 rounded border text-[11px] font-semibold hover:bg-white/10"
                  style={{ borderColor: 'var(--border-strong)' }}
                  onClick={saveCurrentFibTemplate}
                >
                  Save
                </button>
              </div>
            </div>

            <div className="pt-1 border-t space-y-1" style={{ borderColor: 'var(--border)' }}>
              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span>Levels</span>
                <button type="button"
                  className="flex items-center gap-0.5 text-[var(--brass-bright)] hover:underline"
                  onClick={addFibLevel}
                >
                  <Plus size={10} /> Add
                </button>
              </div>
              {fibLevels.map((lv, idx) => (
                <div key={lv.id} className="flex items-center gap-1 text-[11px]">
                  <input
                    type="checkbox"
                    checked={lv.visible}
                    onChange={(e) => updateFibLevel(idx, { visible: e.target.checked })}
                  />
                  <input
                    type="number"
                    step="0.001"
                    value={lv.ratio}
                    onChange={(e) => updateFibLevel(idx, { ratio: Number(e.target.value) })}
                    className="w-12 px-1 py-0.5 rounded border bg-black/25 font-mono"
                    style={{ borderColor: 'var(--border)' }}
                  />
                  <input
                    type="text"
                    value={lv.label || ''}
                    placeholder={`${(lv.ratio * 100).toFixed(1)}%`}
                    onChange={(e) => updateFibLevel(idx, { label: e.target.value })}
                    className="flex-1 min-w-0 px-1 py-0.5 rounded border bg-black/25"
                    style={{ borderColor: 'var(--border)' }}
                  />
                  <input
                    type="color"
                    value={lv.color}
                    onChange={(e) => updateFibLevel(idx, { color: e.target.value })}
                    className="w-4 h-4 p-0 border-0 bg-transparent cursor-pointer"
                  />
                  <button type="button"
                    className="p-0.5 text-[var(--text-muted)] hover:text-[var(--bear)]"
                    onClick={() => removeFibLevel(idx)}
                  >
                    <X size={10} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
