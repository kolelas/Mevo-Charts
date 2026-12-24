import React, { useState } from 'react';
import {
  Crosshair,
  Eye,
  EyeOff,
  Layers,
  Lock,
  Magnet,
  Pin,
  Redo2,
  Shapes,
  TrendingUp,
  Undo2,
  Compass,
  Percent,
  Trash2,
  Camera,
  Settings,
} from 'lucide-react';
import { DRAWING_TOOL_CATALOG, type DrawingCategory } from '../engine/drawings/catalog';
import type { DrawingTool, MagnetMode, SnapTarget } from '../types/mevo';

interface LeftRailProps {
  tool: DrawingTool;
  showDrawings: boolean;
  allLocked?: boolean;
  stayInDrawMode: boolean;
  magnetMode: MagnetMode;
  snapTargets: SnapTarget[];
  canUndo: boolean;
  canRedo: boolean;
  onSelectTool: (t: DrawingTool) => void;
  onToggleDrawVis: () => void;
  onToggleLockAll: () => void;
  onToggleStayInDraw: () => void;
  onChangeMagnetMode: (m: MagnetMode) => void;
  onToggleSnapTarget: (t: SnapTarget) => void;
  onUndoDraw: () => void;
  onRedoDraw: () => void;
  onClearDraw: () => void;
  onOpenObjectTree: () => void;
  onSnapshot: () => void;
  onOpenDrawingSettings?: () => void;
}

const CATEGORIES: Array<{ id: Exclude<DrawingCategory, 'cursor'>; label: string; icon: React.ReactNode }> = [
  { id: 'lines', label: 'Trend & Lines', icon: <TrendingUp size={15} /> },
  { id: 'shapes', label: 'Shapes & Text', icon: <Shapes size={15} /> },
  { id: 'fib', label: 'Fibonacci', icon: <Percent size={15} /> },
  { id: 'analysis', label: 'Pitchfork, Gann & Pos', icon: <Compass size={15} /> },
];

const SNAP_TARGET_LABELS: Array<{ id: SnapTarget; label: string }> = [
  { id: 'ohlc', label: 'OHLC' },
  { id: 'hl', label: 'High / Low' },
  { id: 'oc', label: 'Open / Close' },
  { id: 'nearest', label: 'Nearest' },
  { id: 'anchors', label: 'Anchors' },
];

export const LeftRail: React.FC<LeftRailProps> = ({
  tool,
  showDrawings,
  allLocked = false,
  stayInDrawMode,
  magnetMode,
  snapTargets,
  canUndo,
  canRedo,
  onSelectTool,
  onToggleDrawVis,
  onToggleLockAll,
  onToggleStayInDraw,
  onChangeMagnetMode,
  onToggleSnapTarget,
  onUndoDraw,
  onRedoDraw,
  onClearDraw,
  onOpenObjectTree,
  onSnapshot,
  onOpenDrawingSettings,
}) => {
  const [openCat, setOpenCat] = useState<Exclude<DrawingCategory, 'cursor'> | null>(null);
  const [showMagnetPop, setShowMagnetPop] = useState(false);

  const activeCategory = DRAWING_TOOL_CATALOG.find((t) => t.id === tool)?.category;

  const pickTool = (id: DrawingTool) => {
    onSelectTool(id);
    setOpenCat(null);
  };

  return (
    <aside className="mevo-left-rail relative" title="Drawing Tools">
      {/* Cursor / Select */}
      <button type="button"
        className={`rail-btn ${tool === 'cursor' ? 'active' : ''}`}
        onClick={() => pickTool('cursor')}
        title="Crosshair / Select (Esc)"
      >
        <Crosshair size={15} />
      </button>

      {/* Categorized Flyouts covering every tool in DRAWING_TOOL_CATALOG */}
      {CATEGORIES.map((cat) => {
        const items = DRAWING_TOOL_CATALOG.filter((t) => t.category === cat.id);
        const isOpen = openCat === cat.id;
        const isActive = activeCategory === cat.id;
        return (
          <div key={cat.id} className="relative">
            <button type="button"
              className={`rail-btn ${isActive || isOpen ? 'active' : ''}`}
              onClick={() => {
                setShowMagnetPop(false);
                setOpenCat(isOpen ? null : cat.id);
              }}
              title={`${cat.label} (${items.length} tools)`}
            >
              {cat.icon}
            </button>
            {isOpen && (
              <div
                className="fixed left-11 z-50 w-[210px] max-h-[68vh] overflow-y-auto rounded border shadow-2xl py-1"
                style={{
                  backgroundColor: 'var(--bg-panel)',
                  borderColor: 'var(--border-strong)',
                  marginTop: '-28px',
                }}
              >
                <div
                  className="px-2.5 py-1 text-[9px] font-bold uppercase tracking-wider border-b mb-0.5"
                  style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
                >
                  {cat.label}
                </div>
                {items.map((item) => (
                  <button type="button"
                    key={item.id}
                    className={`w-full text-left px-2.5 py-1.5 text-[11px] flex items-center justify-between gap-2 hover:bg-white/10 ${
                      tool === item.id ? 'bg-[var(--brass)]/20 text-[var(--brass-bright)] font-semibold' : ''
                    }`}
                    onClick={() => pickTool(item.id)}
                    title={item.description}
                  >
                    <span className="truncate">{item.name}</span>
                    <span className="text-[9px] font-mono text-[var(--text-muted)] shrink-0">
                      {item.shortcut || (item.multiVertex ? 'poly' : item.anchors === 3 ? '3pt' : '')}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}

      <div className="rail-sep" />

      {/* Magnet Mode & Snap Targets */}
      <div className="relative">
        <button type="button"
          className={`rail-btn ${magnetMode !== 'off' ? 'active' : ''}`}
          onClick={() => {
            setOpenCat(null);
            setShowMagnetPop(!showMagnetPop);
          }}
          title={`Magnet Snapping: ${magnetMode.toUpperCase()} (Alt+M)`}
        >
          <Magnet size={14} />
        </button>
        {showMagnetPop && (
          <div
            className="fixed left-11 z-50 w-[180px] rounded border shadow-2xl p-2 space-y-2 text-[10.5px]"
            style={{
              backgroundColor: 'var(--bg-panel)',
              borderColor: 'var(--border-strong)',
              marginTop: '-30px',
            }}
          >
            <div className="text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Magnet Mode
            </div>
            <div className="grid grid-cols-3 gap-1">
              {(['off', 'weak', 'strong'] as MagnetMode[]).map((m) => (
                <button type="button"
                  key={m}
                  className={`py-1 rounded border text-[9.5px] uppercase font-semibold ${
                    magnetMode === m ? 'border-[var(--brass)] text-[var(--brass-bright)] bg-[var(--brass)]/15' : 'border-white/10 text-[var(--text-muted)]'
                  }`}
                  onClick={() => onChangeMagnetMode(m)}
                >
                  {m}
                </button>
              ))}
            </div>
            <div className="text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)] pt-1 border-t" style={{ borderColor: 'var(--border)' }}>
              Snap Targets
            </div>
            <div className="space-y-1">
              {SNAP_TARGET_LABELS.map((st) => (
                <label key={st.id} className="flex items-center gap-1.5 cursor-pointer text-[10px]">
                  <input
                    type="checkbox"
                    checked={snapTargets.includes(st.id)}
                    onChange={() => onToggleSnapTarget(st.id)}
                  />
                  {st.label}
                </label>
              ))}
            </div>
          </div>
        )}
      </div>

      <button type="button"
        className={`rail-btn ${stayInDrawMode ? 'active' : ''}`}
        onClick={onToggleStayInDraw}
        title={`Stay in Draw Mode: ${stayInDrawMode ? 'ON' : 'OFF'}`}
      >
        <Pin size={14} />
      </button>

      <button type="button"
        className={`rail-btn ${allLocked ? 'active' : ''}`}
        onClick={onToggleLockAll}
        title={allLocked ? 'Unlock All Drawings' : 'Lock All Drawings'}
      >
        <Lock size={14} />
      </button>

      <button type="button"
        className={`rail-btn ${showDrawings ? 'active' : ''}`}
        onClick={onToggleDrawVis}
        title="Toggle Drawing Visibility (Alt+D)"
      >
        {showDrawings ? <Eye size={14} /> : <EyeOff size={14} />}
      </button>

      <div className="rail-sep" />

      <button type="button"
        className="rail-btn"
        disabled={!canUndo}
        style={{ opacity: canUndo ? 1 : 0.35 }}
        onClick={onUndoDraw}
        title="Undo (Ctrl+Z)"
      >
        <Undo2 size={14} />
      </button>
      <button type="button"
        className="rail-btn"
        disabled={!canRedo}
        style={{ opacity: canRedo ? 1 : 0.35 }}
        onClick={onRedoDraw}
        title="Redo (Ctrl+Y)"
      >
        <Redo2 size={14} />
      </button>
      <button type="button" className="rail-btn" onClick={onOpenObjectTree} title="Object Tree & Layers">
        <Layers size={14} />
      </button>
      <button type="button" className="rail-btn" onClick={onClearDraw} title="Clear Chart Drawings">
        <Trash2 size={14} />
      </button>

      <div className="rail-sep" />

      <button type="button" className="rail-btn" onClick={onSnapshot} title="Export Chart Snapshot (PNG)">
        <Camera size={14} />
      </button>
      {onOpenDrawingSettings && (
        <button
          type="button"
          className="rail-btn"
          onClick={onOpenDrawingSettings}
          title="Drawing Tool Settings (Magnet, Snap Targets, Visibility & Lock)"
          aria-label="Drawing Tool Settings"
        >
          <Settings size={14} />
        </button>
      )}
    </aside>
  );
};
