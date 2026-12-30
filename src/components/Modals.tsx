import React, { useEffect, useState } from 'react';
import { instOf, INSTRUMENTS } from '../engine/marketData';
import { DEFAULT_SHORTCUTS, detectShortcutConflicts, formatShortcutEvent } from '../engine/shortcuts';
import type { LayoutCount, SavedWorkspace, ShortcutBinding, WorkspaceRecord } from '../types/mevo';

interface InsertPopoverProps {
  open: boolean;
  anchorRect: DOMRect | null;
  savedWorkspaces: Array<SavedWorkspace | WorkspaceRecord>;
  activeWorkspaceId?: string | null;
  onClose: () => void;
  onSelectLayout: (n: LayoutCount) => void;
  onAddChart: () => void;
  onDuplicateChart: () => void;
  onOpenCompare: () => void;
  onSplitWorkspace: () => void;
  onLoadWorkspace: (ws: SavedWorkspace | WorkspaceRecord) => void;
  onManageWorkspaces?: () => void;
}

export const InsertPopover: React.FC<InsertPopoverProps> = ({
  open,
  anchorRect,
  savedWorkspaces,
  activeWorkspaceId,
  onClose,
  onSelectLayout,
  onAddChart,
  onDuplicateChart,
  onOpenCompare,
  onSplitWorkspace,
  onLoadWorkspace,
  onManageWorkspaces,
}) => {
  if (!open || !anchorRect) return null;
  const left = Math.min(window.innerWidth - 260, anchorRect.left);
  const top = anchorRect.bottom + 4;

  return (
    /* biome-ignore lint/a11y/noStaticElementInteractions: popover container isolates inside clicks from document close listener */
    <div
      role="presentation"
      className="popover"
      style={{ left, top }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="pop-hdr">Multi-Chart Layouts</div>
      <div className="layout-grid-btns">
        {([1, 2, 4, 6, 8] as LayoutCount[]).map((n) => (
          <button type="button"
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
      <button type="button"
        className="pop-item"
        onClick={() => {
          onAddChart();
          onClose();
        }}
      >
        <span>Add Independent Chart</span>
        <span className="muted">↗</span>
      </button>
      <button type="button"
        className="pop-item"
        onClick={() => {
          onDuplicateChart();
          onClose();
        }}
      >
        <span>Duplicate Current Chart</span>
        <span className="muted">⧉</span>
      </button>
      <button type="button"
        className="pop-item"
        onClick={() => {
          onOpenCompare();
          onClose();
        }}
      >
        <span>Compare Instrument Overlay…</span>
        <span className="brass">%</span>
      </button>
      <button type="button"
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
      <div className="pop-hdr" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span>Saved Workspaces</span>
        {onManageWorkspaces && (
          <button type="button"
            style={{ fontSize: 11.5, fontWeight: 500, padding: '2px 6px', color: 'var(--brass-bright)' }}
            onClick={() => {
              onManageWorkspaces();
              onClose();
            }}
          >
            Manage…
          </button>
        )}
      </div>
      {savedWorkspaces.map((w, i) => {
        const isActive = Boolean(activeWorkspaceId && w.id && w.id === activeWorkspaceId);
        return (
          <button type="button"
            key={w.id || i}
            className="pop-item"
            onClick={() => {
              onLoadWorkspace(w);
              onClose();
            }}
          >
            <span style={{ color: isActive ? 'var(--brass-bright)' : undefined }}>
              {isActive ? '● ' : ''}
              {w.name}
            </span>
            <span className="mono muted">{w.layout}×</span>
          </button>
        );
      })}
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
    /* biome-ignore lint/a11y/noStaticElementInteractions: modal backdrop dismisses dialog when clicking outside panel */
    <div
      role="presentation"
      className="modal-bg"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal" style={{ maxWidth: 400 }}>
        <div className="modal-hdr">
          <h3>Create Price / Indicator Alert</h3>
          <button type="button" onClick={onClose}>✕</button>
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
          <button type="button"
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
    /* biome-ignore lint/a11y/noStaticElementInteractions: modal backdrop dismisses dialog when clicking outside panel */
    <div
      role="presentation"
      className="modal-bg"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal" style={{ maxWidth: 360 }}>
        <div className="modal-hdr">
          <h3>Compare Instrument (%)</h3>
          <button type="button" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <p className="muted" style={{ fontSize: 12.5, lineHeight: 1.5 }}>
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
            <button type="button"
              className="btn-insert"
              style={{ flex: 1, justifyContent: 'center' }}
              onClick={() => {
                onApply(sym);
                onClose();
              }}
            >
              Add Overlay
            </button>
            <button type="button"
              style={{ border: 'none', background: 'rgba(255, 255, 255, 0.06)' }}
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

interface ShortcutsModalProps {
  open: boolean;
  shortcuts?: ShortcutBinding[];
  onUpdateShortcut?: (id: string, key: string) => void;
  onResetShortcuts?: () => void;
  onClose: () => void;
}

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({
  open,
  shortcuts = DEFAULT_SHORTCUTS,
  onUpdateShortcut,
  onResetShortcuts,
  onClose,
}) => {
  const [capturingId, setCapturingId] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !capturingId || !onUpdateShortcut) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setCapturingId(null);
        return;
      }
      const combo = formatShortcutEvent(e);
      if (!combo) return;
      onUpdateShortcut(capturingId, combo);
      setCapturingId(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, capturingId, onUpdateShortcut]);

  useEffect(() => {
    if (!open) setCapturingId(null);
  }, [open]);

  if (!open) return null;

  const conflicts = detectShortcutConflicts(shortcuts);
  const conflictIds = new Set(Object.values(conflicts).flat());
  const categories = Array.from(new Set(shortcuts.map((s) => s.category)));

  return (
    /* biome-ignore lint/a11y/noStaticElementInteractions: modal backdrop dismisses dialog when clicking outside panel */
    <div
      role="presentation"
      className="modal-bg"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setCapturingId(null);
          onClose();
        }
      }}
    >
      <div className="modal" style={{ maxWidth: 520, maxHeight: '82vh' }}>
        <div className="modal-hdr">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h3>Keyboard Shortcuts</h3>
            {conflictIds.size > 0 && (
              <span style={{ fontSize: 11.5, color: 'var(--bear)', fontWeight: 600 }}>
                {Object.keys(conflicts).length} conflict{Object.keys(conflicts).length > 1 ? 's' : ''}
              </span>
            )}
          </div>
          <button type="button"
            onClick={() => {
              setCapturingId(null);
              onClose();
            }}
          >
            ✕
          </button>
        </div>
        <div className="modal-body" style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="muted" style={{ fontSize: 12 }}>
            Click a shortcut badge to rebind. Shortcuts are automatically suppressed while typing in inputs or CodeMirror editors.
          </div>
          {categories.map((cat) => (
            <div key={cat}>
              <div
                style={{
                  fontSize: 11,
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                  color: 'var(--text-muted)',
                  marginBottom: 6,
                  fontWeight: 600,
                }}
              >
                {cat}
              </div>
              <div className="kv-grid" style={{ gridTemplateColumns: '1fr', gap: 4 }}>
                {shortcuts
                  .filter((s) => s.category === cat)
                  .map((s) => {
                    const isCapturing = capturingId === s.id;
                    const isConflict = conflictIds.has(s.id);
                    return (
                      <div
                        key={s.id}
                        className="kv"
                        style={{
                          padding: '6px 8px',
                          borderRadius: 4,
                          border: 'none',
                          background: isConflict ? 'rgba(224,90,90,0.08)' : 'rgba(255,255,255,0.025)',
                        }}
                      >
                        <span style={{ fontSize: 12.5 }}>{s.label}</span>
                        {onUpdateShortcut ? (
                          <button type="button"
                            onClick={() => setCapturingId(isCapturing ? null : s.id)}
                            title={isCapturing ? 'Press new key combo (Esc to cancel)' : 'Click to rebind'}
                            className="mono"
                            style={{
                              fontSize: 11.5,
                              padding: '2px 8px',
                              border: 'none',
                              background: isCapturing
                                ? 'rgba(245, 158, 11, 0.16)'
                                : isConflict
                                  ? 'rgba(224, 90, 90, 0.16)'
                                  : 'rgba(255, 255, 255, 0.06)',
                              color: isCapturing
                                ? 'var(--brass)'
                                : isConflict
                                  ? 'var(--bear)'
                                  : 'var(--text-primary)',
                            }}
                          >
                            {isCapturing ? 'Press key...' : s.key || 'Unbound'}
                          </button>
                        ) : (
                          <span className="mono" style={{ fontSize: 11.5 }}>{s.key}</span>
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>
          ))}
          <div className="kv-grid" style={{ gridTemplateColumns: '1fr', gap: 4, opacity: 0.85 }}>
            <div className="kv">
              <span>Zoom Chart</span>
              <span className="mono">Mouse Wheel</span>
            </div>
            <div className="kv">
              <span>Pan Chart</span>
              <span className="mono">Click + Drag</span>
            </div>
            <div className="kv">
              <span>Play / Pause Replay</span>
              <span className="mono">Space (Replay Mode)</span>
            </div>
          </div>
          {onResetShortcuts && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 8, borderTop: '1px solid var(--border)' }}>
              <button type="button"
                style={{ border: 'none', background: 'rgba(255,255,255,0.06)', fontSize: 12 }}
                onClick={() => {
                  setCapturingId(null);
                  onResetShortcuts();
                }}
              >
                Reset Defaults
              </button>
              <button type="button" className="btn-insert" onClick={onClose}>
                Done
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

interface WorkspaceManagerModalProps {
  open: boolean;
  workspaces: WorkspaceRecord[];
  activeWorkspaceId: string | null;
  restoreLastWorkspace: boolean;
  storageWarning: string | null;
  onClose: () => void;
  onLoad: (ws: WorkspaceRecord) => void;
  onSaveCurrentToActive: () => void;
  onSaveAsNew: (name: string) => void;
  onCreateNew: (name: string) => void;
  onRename: (id: string, name: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onToggleRestoreLast: (enabled: boolean) => void;
}

export const WorkspaceManagerModal: React.FC<WorkspaceManagerModalProps> = ({
  open,
  workspaces,
  activeWorkspaceId,
  restoreLastWorkspace,
  storageWarning,
  onClose,
  onLoad,
  onSaveCurrentToActive,
  onSaveAsNew,
  onCreateNew,
  onRename,
  onDuplicate,
  onDelete,
  onToggleRestoreLast,
}) => {
  const [newName, setNewName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameVal, setRenameVal] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  if (!open) return null;

  const activeWs = workspaces.find((w) => w.id === activeWorkspaceId) || null;

  return (
    /* biome-ignore lint/a11y/noStaticElementInteractions: modal backdrop dismisses dialog when clicking outside panel */
    <div
      role="presentation"
      className="modal-bg"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal" style={{ maxWidth: 640, maxHeight: '80vh' }}>
        <div className="modal-hdr">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h3>Workspace Manager</h3>
            <span className="muted mono" style={{ fontSize: 11.5 }}>
              {workspaces.length} saved · v2 schema
            </span>
          </div>
          <button type="button" onClick={onClose}>✕</button>
        </div>

        {storageWarning && (
          <div
            style={{
              padding: '8px 16px',
              background: 'rgba(226,168,86,0.14)',
              borderBottom: '1px solid rgba(226,168,86,0.35)',
              color: 'var(--warn)',
              fontSize: 12,
            }}
          >
            Storage notice: {storageWarning}
          </div>
        )}

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="p-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                Active:{' '}
                <strong style={{ color: 'var(--text-primary)' }}>
                  {activeWs ? activeWs.name : 'Unsaved session'}
                </strong>
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                {activeWs && (
                  <button type="button"
                    className="btn-insert"
                    style={{ fontSize: 12, padding: '4px 10px' }}
                    onClick={onSaveCurrentToActive}
                  >
                    Update Active
                  </button>
                )}
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-secondary)' }}>
                  <input
                    type="checkbox"
                    checked={restoreLastWorkspace}
                    onChange={(e) => onToggleRestoreLast(e.target.checked)}
                  />
                  Auto-restore on refresh
                </label>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="New workspace name (e.g. BTC Scalping Desk)"
                style={{ flex: 1 }}
              />
              <button type="button"
                style={{ border: 'none', background: 'rgba(255,255,255,0.08)' }}
                onClick={() => {
                  const label = newName.trim() || `Workspace ${workspaces.length + 1}`;
                  onSaveAsNew(label);
                  setNewName('');
                }}
              >
                Save As New
              </button>
              <button type="button"
                style={{ border: 'none', background: 'rgba(255,255,255,0.05)' }}
                onClick={() => {
                  const label = newName.trim() || `Fresh Desk ${workspaces.length + 1}`;
                  onCreateNew(label);
                  setNewName('');
                }}
              >
                Create Blank
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {workspaces.map((ws) => {
              const isActive = ws.id === activeWorkspaceId;
              const isRenaming = renamingId === ws.id;
              const isConfirmDel = confirmDeleteId === ws.id;
              return (
                <div
                  key={ws.id}
                  className="p-card"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    background: isActive ? 'rgba(96,165,250,0.08)' : undefined,
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, flex: 1 }}>
                    {isRenaming ? (
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input
                          value={renameVal}
                          onChange={(e) => setRenameVal(e.target.value)}
                          style={{ flex: 1 }}
                          ref={(el) => {
                            if (el && document.activeElement !== el) el.focus();
                          }}
                        />
                        <button type="button"
                          style={{ border: 'none', background: 'rgba(255,255,255,0.08)' }}
                          onClick={() => {
                            if (renameVal.trim()) onRename(ws.id, renameVal.trim());
                            setRenamingId(null);
                          }}
                        >
                          Save
                        </button>
                        <button type="button" onClick={() => setRenamingId(null)}>Cancel</button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 600, fontSize: 13, color: isActive ? 'var(--brass-bright)' : 'var(--text-primary)' }}>
                          {isActive ? '● ' : ''}
                          {ws.name}
                        </span>
                        <span className="mono muted" style={{ fontSize: 11.5 }}>
                          {ws.layout}× · {ws.charts.slice(0, ws.layout).map((c) => `${c.symbol}:${c.tf}`).join(', ')}
                        </span>
                      </div>
                    )}
                    <span className="mono muted" style={{ fontSize: 11 }}>
                      Updated {ws.updatedAt ? new Date(ws.updatedAt).toLocaleString() : '—'} ·{' '}
                      {ws.charts.reduce((n, c) => n + c.indicators.length, 0)} ind ·{' '}
                      {ws.charts.reduce((n, c) => n + c.drawings.length, 0)} draw
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                    {!isConfirmDel ? (
                      <>
                        <button type="button"
                          style={{ border: 'none', background: 'rgba(255,255,255,0.08)' }}
                          onClick={() => {
                            onLoad(ws);
                            onClose();
                          }}
                        >
                          Load
                        </button>
                        <button type="button"
                          onClick={() => {
                            setRenamingId(ws.id);
                            setRenameVal(ws.name);
                          }}
                        >
                          Rename
                        </button>
                        <button type="button" onClick={() => onDuplicate(ws.id)}>Dup</button>
                        {workspaces.length > 1 && (
                          <button type="button"
                            style={{ color: 'var(--bear)' }}
                            onClick={() => setConfirmDeleteId(ws.id)}
                          >
                            Del
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        <span style={{ fontSize: 11.5, color: 'var(--bear)' }}>Delete?</span>
                        <button type="button"
                          style={{ border: 'none', background: 'rgba(224,90,90,0.16)', color: 'var(--bear)' }}
                          onClick={() => {
                            onDelete(ws.id);
                            setConfirmDeleteId(null);
                          }}
                        >
                          Confirm
                        </button>
                        <button type="button" onClick={() => setConfirmDeleteId(null)}>Cancel</button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
