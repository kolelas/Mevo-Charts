import React from 'react';
import type { DrawingTool } from '../types/mevo';

interface LeftRailProps {
  tool: DrawingTool;
  showDrawings: boolean;
  onSelectTool: (t: DrawingTool) => void;
  onToggleDrawVis: () => void;
  onUndoDraw: () => void;
  onClearDraw: () => void;
  onSnapshot: () => void;
}

export const LeftRail: React.FC<LeftRailProps> = ({
  tool,
  showDrawings,
  onSelectTool,
  onToggleDrawVis,
  onUndoDraw,
  onClearDraw,
  onSnapshot,
}) => {
  return (
    <aside className="mevo-left-rail" title="Drawing Tools">
      <button
        className={`rail-btn ${tool === 'cursor' ? 'active' : ''}`}
        onClick={() => onSelectTool('cursor')}
        title="Crosshair / Select (Esc)"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <path d="M12 2v20M2 12h20" />
        </svg>
      </button>
      <button
        className={`rail-btn ${tool === 'trend' ? 'active' : ''}`}
        onClick={() => onSelectTool('trend')}
        title="Trendline"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <line x1="4" y1="20" x2="20" y2="4" />
          <circle cx="4" cy="20" r="2" />
          <circle cx="20" cy="4" r="2" />
        </svg>
      </button>
      <button
        className={`rail-btn ${tool === 'ray' ? 'active' : ''}`}
        onClick={() => onSelectTool('ray')}
        title="Ray"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <line x1="4" y1="18" x2="21" y2="5" />
          <circle cx="4" cy="18" r="2" />
        </svg>
      </button>
      <button
        className={`rail-btn ${tool === 'hline' ? 'active' : ''}`}
        onClick={() => onSelectTool('hline')}
        title="Horizontal Line"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <line x1="2" y1="12" x2="22" y2="12" />
          <circle cx="12" cy="12" r="2" />
        </svg>
      </button>
      <button
        className={`rail-btn ${tool === 'vline' ? 'active' : ''}`}
        onClick={() => onSelectTool('vline')}
        title="Vertical Line"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <line x1="12" y1="2" x2="12" y2="22" />
          <circle cx="12" cy="12" r="2" />
        </svg>
      </button>
      <button
        className={`rail-btn ${tool === 'rect' ? 'active' : ''}`}
        onClick={() => onSelectTool('rect')}
        title="Rectangle Zone"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <rect x="4" y="6" width="16" height="12" />
        </svg>
      </button>
      <button
        className={`rail-btn ${tool === 'fib' ? 'active' : ''}`}
        onClick={() => onSelectTool('fib')}
        title="Fibonacci Retracement"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <line x1="3" y1="5" x2="21" y2="5" />
          <line x1="3" y1="10" x2="21" y2="10" />
          <line x1="3" y1="15" x2="21" y2="15" />
          <line x1="3" y1="19" x2="21" y2="19" />
        </svg>
      </button>
      <button
        className={`rail-btn ${tool === 'measure' ? 'active' : ''}`}
        onClick={() => onSelectTool('measure')}
        title="Price / Range Measure"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <path d="M2 12h20M7 7v10M17 7v10" />
        </svg>
      </button>
      <button
        className={`rail-btn ${tool === 'text' ? 'active' : ''}`}
        onClick={() => onSelectTool('text')}
        title="Text Annotation"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <path d="M4 7V4h16v3M9 20h6M12 4v16" />
        </svg>
      </button>
      <div className="rail-sep" />
      <button
        className={`rail-btn ${showDrawings ? 'active' : ''}`}
        onClick={onToggleDrawVis}
        title="Toggle Drawing Visibility"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      </button>
      <button className="rail-btn" onClick={onUndoDraw} title="Undo Last Drawing (Ctrl+Z)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <path d="M9 14L4 9l5-5" />
          <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
        </svg>
      </button>
      <button className="rail-btn" onClick={onClearDraw} title="Clear Chart Drawings">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <polyline points="3 6 5 6 21 6" />
          <path d="M19 6l-1 14H6L5 6" />
        </svg>
      </button>
      <div className="rail-sep" />
      <button className="rail-btn" onClick={onSnapshot} title="Export Chart Snapshot (PNG)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
          <circle cx="12" cy="13" r="4" />
        </svg>
      </button>
    </aside>
  );
};
