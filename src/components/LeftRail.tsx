import React, { useState } from 'react';
import {
  Camera,
  Crosshair,
  Eraser,
  Eye,
  EyeOff,
  Layers,
  LayoutGrid,
  Lock,
  Magnet,
  Pin,
  Redo2,
  Ruler,
  Settings,
  Trash2,
  Undo2,
} from 'lucide-react';
import { TOOL_META_MAP } from '../engine/drawings/catalog';
import { DrawingToolbox } from './DrawingToolbox';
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
  onClearDrawDirect?: () => void;
  drawingCount?: number;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onOpenObjectTree: () => void;
  onSnapshot: () => void;
  onOpenDrawingSettings?: () => void;
}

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
  onClearDrawDirect,
  drawingCount = 0,
  onZoomIn,
  onZoomOut,
  onOpenObjectTree,
  onSnapshot,
  onOpenDrawingSettings,
}) => {
  const [toolboxOpen, setToolboxOpen] = useState(false);
  const activeMeta = TOOL_META_MAP[tool];

  return (
    <>
      <aside className="mevo-left-rail relative" title="Drawing Tools">
        {/* Select / Crosshair */}
        <button
          type="button"
          className={`rail-btn ${tool === 'cursor' ? 'active' : ''}`}
          onClick={() => onSelectTool('cursor')}
          title="Crosshair / Select (Esc)"
          aria-label="Crosshair / Select"
        >
          <Crosshair size={15} />
        </button>

        {/* Single Centralized Drawing Toolbox Launcher */}
        <button
          type="button"
          className={`rail-btn ${toolboxOpen || (tool !== 'cursor' && tool !== 'measure' && tool !== 'eraser') ? 'active' : ''}`}
          onClick={() => setToolboxOpen((v) => !v)}
          title={`Drawing Toolbox${activeMeta && tool !== 'cursor' ? ` · Active: ${activeMeta.name}` : ''}`}
          aria-label="Open Drawing Toolbox"
          aria-expanded={toolboxOpen}
          style={
            toolboxOpen
              ? {
                  backgroundColor: 'rgba(167, 139, 250, 0.2)',
                  borderColor: 'rgba(167, 139, 250, 0.55)',
                  color: '#F3E8FF',
                }
              : undefined
          }
        >
          <LayoutGrid size={15} />
        </button>

        {/* Quick Measure & Eraser access (same single tool state) */}
        <button
          type="button"
          className={`rail-btn ${tool === 'measure' ? 'active' : ''}`}
          onClick={() => onSelectTool('measure')}
          title="Measure Range"
          aria-label="Measure Range"
        >
          <Ruler size={14} />
        </button>
        <button
          type="button"
          className={`rail-btn ${tool === 'eraser' ? 'active' : ''}`}
          onClick={() => onSelectTool('eraser')}
          title="Eraser (Click drawing to delete)"
          aria-label="Eraser"
        >
          <Eraser size={14} />
        </button>

        <div className="rail-sep" />

        <button
          type="button"
          className={`rail-btn ${magnetMode !== 'off' ? 'active' : ''}`}
          onClick={() => {
            const order: MagnetMode[] = ['off', 'weak', 'strong'];
            onChangeMagnetMode(order[(order.indexOf(magnetMode) + 1) % order.length]);
          }}
          title={`Magnet Mode: ${magnetMode.toUpperCase()} (Alt+M)`}
          aria-label={`Magnet Mode: ${magnetMode}`}
        >
          <Magnet size={14} />
        </button>

        <button
          type="button"
          className={`rail-btn ${stayInDrawMode ? 'active' : ''}`}
          onClick={onToggleStayInDraw}
          title={`Keep Drawing: ${stayInDrawMode ? 'ON' : 'OFF'}`}
          aria-label="Keep Drawing"
        >
          <Pin size={14} />
        </button>

        <button
          type="button"
          className={`rail-btn ${allLocked ? 'active' : ''}`}
          onClick={onToggleLockAll}
          title={allLocked ? 'Unlock All Drawings' : 'Lock All Drawings'}
          aria-label={allLocked ? 'Unlock All Drawings' : 'Lock All Drawings'}
        >
          <Lock size={14} />
        </button>

        <button
          type="button"
          className={`rail-btn ${showDrawings ? 'active' : ''}`}
          onClick={onToggleDrawVis}
          title="Toggle Drawing Visibility (Alt+D)"
          aria-label="Toggle Drawing Visibility"
        >
          {showDrawings ? <Eye size={14} /> : <EyeOff size={14} />}
        </button>

        <div className="rail-sep" />

        <button
          type="button"
          className="rail-btn"
          disabled={!canUndo}
          style={{ opacity: canUndo ? 1 : 0.35 }}
          onClick={onUndoDraw}
          title="Undo (Ctrl+Z)"
          aria-label="Undo"
        >
          <Undo2 size={14} />
        </button>
        <button
          type="button"
          className="rail-btn"
          disabled={!canRedo}
          style={{ opacity: canRedo ? 1 : 0.35 }}
          onClick={onRedoDraw}
          title="Redo (Ctrl+Y)"
          aria-label="Redo"
        >
          <Redo2 size={14} />
        </button>
        <button type="button" className="rail-btn" onClick={onOpenObjectTree} title="Object Tree & Layers" aria-label="Object Tree">
          <Layers size={14} />
        </button>
        <button type="button" className="rail-btn" onClick={onClearDraw} title="Remove All Drawings" aria-label="Remove All Drawings">
          <Trash2 size={14} />
        </button>

        <div className="rail-sep" />

        <button type="button" className="rail-btn" onClick={onSnapshot} title="Export Chart Snapshot (PNG)" aria-label="Export Chart Snapshot">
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

      <DrawingToolbox
        open={toolboxOpen}
        onClose={() => setToolboxOpen(false)}
        tool={tool}
        showDrawings={showDrawings}
        allLocked={allLocked}
        stayInDrawMode={stayInDrawMode}
        magnetMode={magnetMode}
        snapTargets={snapTargets}
        canUndo={canUndo}
        drawingCount={drawingCount}
        onSelectTool={onSelectTool}
        onToggleDrawVis={onToggleDrawVis}
        onToggleLockAll={onToggleLockAll}
        onToggleStayInDraw={onToggleStayInDraw}
        onChangeMagnetMode={onChangeMagnetMode}
        onToggleSnapTarget={onToggleSnapTarget}
        onUndoDraw={onUndoDraw}
        onClearDraw={onClearDrawDirect || onClearDraw}
        onZoomIn={onZoomIn || (() => {})}
        onZoomOut={onZoomOut || (() => {})}
        onOpenObjectTree={onOpenObjectTree}
        onOpenDrawingSettings={onOpenDrawingSettings}
      />
    </>
  );
};
