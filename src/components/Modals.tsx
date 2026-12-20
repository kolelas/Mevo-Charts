import React, { useEffect, useState } from 'react';
import { instOf, INSTRUMENTS } from '../engine/marketData';
import type { LayoutCount, SavedWorkspace } from '../types/mevo';

interface InsertPopoverProps {
  open: boolean;
  anchorRect: DOMRect | null;
  savedWorkspaces: SavedWorkspace[];
  onClose: () => void;
  onSelectLayout: (n: LayoutCount) => void;
  onAddChart: () => void;
  onDuplicateChart: () => void;
  onOpenCompare: () => void;
  onSplitWorkspace: () => void;
  onLoadWorkspace: (ws: SavedWorkspace) => void;
}

export const InsertPopover: React.FC<InsertPopoverProps> = ({
  open,
  anchorRect,
  savedWorkspaces,
  onClose,
  onSelectLayout,
  onAddChart,
  onDuplicateChart,
  onOpenCompare,
  onSplitWorkspace,
  onLoadWorkspace,
}) => {
  if (!open || !anchorRect) return null;
  const left = Math.min(window.innerWidth - 260, anchorRect.left);
  const top = anchorRect.bottom + 4;

  return (
    <div
      className="popover"
      style={{ left, top }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="pop-hdr">Multi-Chart Layouts</div>
      <div className="layout-grid-btns">
        {([1, 2, 4, 6, 8] as LayoutCount[]).map((n) => (
          <button
            key={n}
            onClick={() => {
              onSelectLayout(n);
              onClose();
            }}
          >
            {n}
          </button>
        ))}
      </div>
      <div className="pop-sep" />
      <div className="pop-hdr">Chart Actions</div>
      <button
        className="pop-item"
        onClick={() => {
          onAddChart();
          onClose();
        }}
      >
        <span>Add Independent Chart</span>
        <span className="muted">↗</span>
      </button>
      <button
        className="pop-item"
        onClick={() => {
          onDuplicateChart();
          onClose();
        }}
      >
        <span>Duplicate Current Chart</span>
        <span className="muted">⧉</span>
      </button>
      <button
        className="pop-item"
        onClick={() => {
          onOpenCompare();
          onClose();
        }}
      >
        <span>Compare Instrument Overlay…</span>
        <span className="brass">%</span>
      </button>
      <button
        className="pop-item"
        onClick={() => {
          onSplitWorkspace();
          onClose();
        }}
      >
        <span>Split Workspace (2-Pane)</span>
        <span className="muted">◫</span>
      </button>
      <div className="pop-sep" />
      <div className="pop-hdr">Saved Workspaces</div>
      {savedWorkspaces.map((w, i) => (
        <button
          key={i}
          className="pop-item"
          onClick={() => {
            onLoadWorkspace(w);
            onClose();
          }}
        >
          <span>{w.name}</span>
          <span className="mono muted">{w.layout}×</span>
        </button>
      ))}
    </div>
  );
};

interface AlertModalProps {
  open: boolean;
  defaultSymbol: string;
  defaultPrice: number | null;
  catalogSymbols?: string[];
  onClose: () => void;
  onSave: (sym: string, cond: string, val: number, note: string) => void;
}

export const AlertModal: React.FC<AlertModalProps> = ({
  open,
  defaultSymbol,
  defaultPrice,
  catalogSymbols,
  onClose,
  onSave,
}) => {
  const [sym, setSym] = useState(defaultSymbol);
  const [cond, setCond] = useState('Price Above');
  const [val, setVal] = useState('');
  const [note, setNote] = useState('');

  useEffect(() => {
    if (open) {
      setSym(defaultSymbol);
      setVal(defaultPrice != null ? defaultPrice.toFixed(instOf(defaultSymbol).dec) : '');
      setNote('');
    }
  }, [open, defaultSymbol, defaultPrice]);

  if (!open) return null;

  const symbolList = Array.from(
    new Set([defaultSymbol, ...(catalogSymbols || []), ...INSTRUMENTS.map((i) => i.symbol)])
  ).slice(0, 80);

  return (
    <div
      className="modal-bg"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal" style={{ maxWidth: 400 }}>
        <div className="modal-hdr">
          <h3>Create Price / Indicator Alert</h3>
          <button onClick={onClose}>✕</button>
        </div>
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <label>
            Symbol
            <select value={sym} onChange={(e) => setSym(e.target.value)} style={{ width: '100%', marginTop: 3 }}>
              {symbolList.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label>
            Condition
            <select value={cond} onChange={(e) => setCond(e.target.value)} style={{ width: '100%', marginTop: 3 }}>
              <option value="Price Above">Price crosses above</option>
              <option value="Price Below">Price crosses below</option>
              <option value="RSI Above">RSI (14) above</option>
              <option value="RSI Below">RSI (14) below</option>
              <option value="VWAP Cross">VWAP crossover</option>
            </select>
          </label>
          <label>
            Threshold
            <input
              type="number"
              step="any"
              value={val}
              onChange={(e) => setVal(e.target.value)}
              style={{ width: '100%', marginTop: 3 }}
            />
          </label>
          <label>
            Note
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional alert message"
              style={{ width: '100%', marginTop: 3 }}
            />
          </label>
          <button
            className="btn-insert"
            style={{ justifyContent: 'center', marginTop: 4 }}
            onClick={() => {
              onSave(sym, cond, Number(val) || 0, note || 'User alert');
              onClose();
            }}
          >
            Save Alert
          </button>
        </div>
      </div>
    </div>
  );
};

interface CompareModalProps {
  open: boolean;
  catalogSymbols?: string[];
  onClose: () => void;
  onApply: (sym: string | null) => void;
}

export const CompareModal: React.FC<CompareModalProps> = ({ open, catalogSymbols, onClose, onApply }) => {
  const options = Array.from(
    new Set([...(catalogSymbols || []), ...INSTRUMENTS.map((i) => i.symbol)])
  ).slice(0, 80);
  const [sym, setSym] = useState(options[1] || 'ETHUSDT');
  if (!open) return null;

  return (
    <div
      className="modal-bg"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal" style={{ maxWidth: 360 }}>
        <div className="modal-hdr">
          <h3>Compare Instrument (%)</h3>
          <button onClick={onClose}>✕</button>
        </div>
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <p className="muted" style={{ fontSize: 10.5 }}>
            Overlays normalized percentage return onto the focused chart.
          </p>
          <select value={sym} onChange={(e) => setSym(e.target.value)}>
            {options.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className="btn-insert"
              style={{ flex: 1, justifyContent: 'center' }}
              onClick={() => {
                onApply(sym);
                onClose();
              }}
            >
              Add Overlay
            </button>
            <button
              style={{ border: '1px solid var(--border)' }}
              onClick={() => {
                onApply(null);
                onClose();
              }}
            >
              Clear
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const ShortcutsModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  if (!open) return null;
  return (
    <div
      className="modal-bg"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal" style={{ maxWidth: 420 }}>
        <div className="modal-hdr">
          <h3>Keyboard Shortcuts</h3>
          <button onClick={onClose}>✕</button>
        </div>
        <div className="modal-body">
          <div className="kv-grid" style={{ gridTemplateColumns: '1fr' }}>
            <div className="kv">
              <span>Insert Chart Menu</span>
              <span>Alt + I</span>
            </div>
            <div className="kv">
              <span>Cancel Drawing Tool</span>
              <span>Esc</span>
            </div>
            <div className="kv">
              <span>Undo Last Drawing</span>
              <span>Ctrl + Z</span>
            </div>
            <div className="kv">
              <span>Play / Pause Replay</span>
              <span>Space</span>
            </div>
            <div className="kv">
              <span>Zoom Chart</span>
              <span>Mouse Wheel</span>
            </div>
            <div className="kv">
              <span>Pan Chart</span>
              <span>Click + Drag</span>
            </div>
            <div className="kv">
              <span>Toggle Shortcuts</span>
              <span>?</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
