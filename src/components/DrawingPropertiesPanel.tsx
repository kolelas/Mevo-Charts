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
      className="fixed bottom-4 left-12 z-40 w-[290px] max-h-[70vh] flex flex-col rounded border shadow-2xl overflow-hidden text-[11px]"
      style={{
        backgroundColor: 'var(--bg-panel)',
        borderColor: 'var(--border-strong)',
        color: 'var(--text-primary)',
      }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between px-2.5 py-2 border-b"
        style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-elevated)' }}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-semibold truncate text-[11px]">
              {multiCount > 1 ? `${multiCount} Drawings Selected` : drawing.name || meta?.name || drawing.tool}
            </span>
            <ScopeBadge scope="object" label="Object" />
          </div>
          {drawing.usesInterpolatedTime && (
            <div className="text-[9px] font-mono text-[var(--warn)]">EXTRAPOLATED FUTURE TIME</div>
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
      <div className="flex border-b text-[10px] font-semibold" style={{ borderColor: 'var(--border)' }}>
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
              <span className="text-[9.5px] text-[var(--text-muted)]">Name / Label</span>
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
                <span className="text-[9.5px] text-[var(--text-muted)]">Annotation Text</span>
                <input
                  type="text"
                  value={drawing.text || ''}
                  onChange={(e) => onUpdate({ text: e.target.value })}
                  className="mt-0.5 w-full px-2 py-1 rounded border bg-black/25 text-[11px]"
                  style={{ borderColor: 'var(--border)' }}
                />
              </label>
            )}

            <div>
              <div className="text-[9.5px] text-[var(--text-muted)] mb-1">Line Color</div>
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
                <span className="text-[9.5px] text-[var(--text-muted)]">Width ({(drawing.lineWidth ?? 1.5).toFixed(1)}px)</span>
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
                <span className="text-[9.5px] text-[var(--text-muted)]">Line Style</span>
                <select
                  value={drawing.lineStyle || 'solid'}
                  onChange={(e) => onUpdate({ lineStyle: e.target.value as DrawingLineStyle })}
                  className="mt-0.5 w-full px-1.5 py-1 rounded border bg-black/30 text-[10.5px]"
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
                <span className="text-[9.5px] text-[var(--text-muted)]">Fill Opacity ({Math.round((drawing.fillOpacity ?? 0.14) * 100)}%)</span>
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
                <span className="text-[9.5px] text-[var(--text-muted)]">Text Size / Align</span>
                <div className="flex gap-1 mt-0.5">
                  <input
                    type="number"
                    min={8}
                    max={24}
                    value={drawing.textSize ?? 11}
                    onChange={(e) => onUpdate({ textSize: Number(e.target.value) || 11 })}
                    className="w-12 px-1 py-0.5 rounded border bg-black/30 text-[10.5px]"
                    style={{ borderColor: 'var(--border)' }}
                  />
                  <select
                    value={drawing.textAlign || 'left'}
                    onChange={(e) => onUpdate({ textAlign: e.target.value as DrawingTextAlign })}
                    className="flex-1 px-1 py-0.5 rounded border bg-black/30 text-[10px]"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <option value="left">Left</option>
                    <option value="center">Center</option>
                    <option value="right">Right</option>
                  </select>
                </div>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[10px]">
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
              <span className="text-[9.5px] text-[var(--text-muted)]">Group</span>
              <select
                value={drawing.groupId || ''}
                onChange={(e) => onUpdate({ groupId: e.target.value || null })}
                className="mt-0.5 w-full px-1.5 py-1 rounded border bg-black/30 text-[10.5px]"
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
              <span className="text-[9.5px] text-[var(--text-muted)]">Timeframe Visibility</span>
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
                className="mt-0.5 w-full px-1.5 py-1 rounded border bg-black/30 text-[10.5px]"
                style={{ borderColor: 'var(--border)' }}
              >
                <option value="all">All Timeframes</option>
                <option value="current">Only {currentTimeframe.toUpperCase()}</option>
              </select>
            </label>

            <button type="button"
              className="w-full py-1.5 rounded border text-[10px] font-semibold flex items-center justify-center gap-1.5 hover:bg-white/5"
              style={{ borderColor: 'var(--border-strong)' }}
              title="Saves this style as the Module default for future drawings of this tool"
              onClick={saveAsToolDefault}
            >
              <Save size={11} /> Save as Tool Default (Module)
            </button>
          </>
        )}

        {tab === 'coords' && (
          <div className="space-y-2 text-[10px]">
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
              <div className="text-[9.5px] text-[var(--text-muted)] mb-1">Templates</div>
              <div className="space-y-1">
                {fibTemplates.map((tpl) => (
                  <div key={tpl.id} className="flex items-center gap-1">
                    <button type="button"
                      className="flex-1 text-left px-2 py-1 rounded border text-[10px] hover:bg-white/5 truncate"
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
                  className="flex-1 px-1.5 py-1 rounded border bg-black/25 text-[10px]"
                  style={{ borderColor: 'var(--border)' }}
                />
                <button type="button"
                  className="px-2 py-1 rounded border text-[10px] font-semibold hover:bg-white/10"
                  style={{ borderColor: 'var(--border-strong)' }}
                  onClick={saveCurrentFibTemplate}
                >
                  Save
                </button>
              </div>
            </div>

            <div className="pt-1 border-t space-y-1" style={{ borderColor: 'var(--border)' }}>
              <div className="flex items-center justify-between text-[9.5px] text-[var(--text-muted)]">
                <span>Levels</span>
                <button type="button"
                  className="flex items-center gap-0.5 text-[var(--brass-bright)] hover:underline"
                  onClick={addFibLevel}
                >
                  <Plus size={10} /> Add
                </button>
              </div>
              {fibLevels.map((lv, idx) => (
                <div key={lv.id} className="flex items-center gap-1 text-[10px]">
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
