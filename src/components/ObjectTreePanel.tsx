/**
 * MEVO Charts — Hierarchical Object Tree & Layer Manager
 * Clearly separates Drawing Groups & Drawings vs Built-in Indicators vs MEVO Script Outputs.
 */

import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Code2,
  Eye,
  EyeOff,
  FolderPlus,
  Layers,
  Lock,
  Settings,
  Trash2,
  Unlock,
} from 'lucide-react';
import { TOOL_META_MAP } from '../engine/drawings/catalog';
import type { ChartConfig, DrawingGroup, DrawingObject, IndicatorConfig } from '../types/mevo';

interface ObjectTreePanelProps {
  chart: ChartConfig;
  selectedDrawingIds: number[];
  onSelectDrawing: (id: number, additive?: boolean) => void;
  onUpdateDrawing: (id: number, patch: Partial<DrawingObject>) => void;
  onDeleteDrawing: (id: number) => void;
  onAddGroup: (name: string) => void;
  onUpdateGroup: (id: string, patch: Partial<DrawingGroup>) => void;
  onDeleteGroup: (id: string) => void;
  onToggleIndicator: (uid: string) => void;
  onConfigureIndicator?: (uid: string) => void;
  onRemoveIndicator: (uid: string) => void;
}

export const ObjectTreePanel: React.FC<ObjectTreePanelProps> = ({
  chart,
  selectedDrawingIds,
  onSelectDrawing,
  onUpdateDrawing,
  onDeleteDrawing,
  onAddGroup,
  onUpdateGroup,
  onDeleteGroup,
  onToggleIndicator,
  onConfigureIndicator,
  onRemoveIndicator,
}) => {
  const [newGroupName, setNewGroupName] = useState('');
  const [editingDrawingId, setEditingDrawingId] = useState<number | null>(null);
  const [editingName, setEditingName] = useState('');
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editingGroupName, setEditingGroupName] = useState('');

  const groups = chart.drawingGroups || [];
  const drawings = chart.drawings || [];
  const builtinInds: IndicatorConfig[] = chart.indicators.filter((i) => i.kind !== 'mevo-script');
  const scriptInds: IndicatorConfig[] = chart.indicators.filter((i) => i.kind === 'mevo-script');

  const ungrouped = drawings.filter((d) => !d.groupId || !groups.some((g) => g.id === d.groupId));
  const selectedSet = new Set(selectedDrawingIds);

  const commitRename = (id: number) => {
    const trimmed = editingName.trim();
    if (trimmed) onUpdateDrawing(id, { name: trimmed });
    setEditingDrawingId(null);
  };

  const commitGroupRename = (id: string) => {
    const trimmed = editingGroupName.trim();
    if (trimmed) onUpdateGroup(id, { name: trimmed });
    setEditingGroupId(null);
  };

  const renderDrawingRow = (d: DrawingObject, indented = false) => {
    const isSel = selectedSet.has(d.id);
    const meta = TOOL_META_MAP[d.tool];
    const displayName = d.name || meta?.name || d.tool;
    return (
      // biome-ignore lint/a11y/useSemanticElements: row contains nested visibility, lock, and delete action buttons
      <div
        key={d.id}
        role="button"
        tabIndex={0}
        className={`flex items-center gap-2 px-2 py-1.5 rounded cursor-pointer text-[12px] group ${
          indented ? 'pl-5' : ''
        } ${isSel ? 'bg-[var(--brass)]/20 border border-[var(--brass)]/60' : 'hover:bg-white/5 border border-transparent'}`}
        onClick={(e) => onSelectDrawing(d.id, e.shiftKey)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelectDrawing(d.id, e.shiftKey);
          }
        }}
        onDoubleClick={() => {
          setEditingDrawingId(d.id);
          setEditingName(displayName);
        }}
      >
        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: d.color || '#2563EB' }} />
        {editingDrawingId === d.id ? (
          <input
            ref={(el) => {
              if (el && document.activeElement !== el) el.focus();
            }}
            value={editingName}
            onChange={(e) => setEditingName(e.target.value)}
            onBlur={() => commitRename(d.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRename(d.id);
              if (e.key === 'Escape') setEditingDrawingId(null);
            }}
            onClick={(e) => e.stopPropagation()}
            className="flex-1 min-w-0 px-1.5 py-0.5 bg-black/40 border rounded text-[11.5px]"
            style={{ borderColor: 'var(--brass)' }}
          />
        ) : (
          <span className="flex-1 min-w-0 truncate">{displayName}</span>
        )}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: isolates nested button clicks from parent row selection */}
        <div role="presentation" className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
          <button type="button"
            className="p-0.5 rounded hover:bg-white/10 text-[var(--text-muted)]"
            title={d.visible === false ? 'Show' : 'Hide'}
            onClick={() => onUpdateDrawing(d.id, { visible: d.visible === false })}
          >
            {d.visible === false ? <EyeOff size={11} /> : <Eye size={11} />}
          </button>
          <button type="button"
            className={`p-0.5 rounded hover:bg-white/10 ${d.locked ? 'text-[var(--warn)]' : 'text-[var(--text-muted)]'}`}
            title={d.locked ? 'Unlock' : 'Lock'}
            onClick={() => onUpdateDrawing(d.id, { locked: !d.locked })}
          >
            {d.locked ? <Lock size={11} /> : <Unlock size={11} />}
          </button>
          <button type="button"
            className="p-0.5 rounded hover:bg-[var(--bear)]/20 text-[var(--text-muted)] hover:text-[var(--bear)]"
            title="Delete"
            onClick={() => onDeleteDrawing(d.id)}
          >
            <Trash2 size={11} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4 text-[12px]">
      {/* Drawings & Groups Section */}
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            <Layers size={12} /> Drawings ({drawings.length})
          </div>
        </div>
        <div className="flex gap-1.5 mb-2">
          <input
            type="text"
            value={newGroupName}
            onChange={(e) => setNewGroupName(e.target.value)}
            placeholder="New group..."
            className="flex-1 min-w-0 px-2 py-1 rounded border bg-black/25 text-[11.5px]"
            style={{ borderColor: 'var(--border)' }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && newGroupName.trim()) {
                onAddGroup(newGroupName.trim());
                setNewGroupName('');
              }
            }}
          />
          <button type="button"
            className="px-2 py-1 rounded border text-[11.5px] hover:bg-white/10 flex items-center gap-1"
            style={{ borderColor: 'var(--border-strong)' }}
            onClick={() => {
              if (newGroupName.trim()) {
                onAddGroup(newGroupName.trim());
                setNewGroupName('');
              }
            }}
            title="Create drawing group"
          >
            <FolderPlus size={11} />
          </button>
        </div>

        <div className="space-y-0.5">
          {groups.map((g) => {
            const members = drawings.filter((d) => d.groupId === g.id);
            return (
              <div key={g.id} className="rounded border bg-black/15" style={{ borderColor: 'var(--border)' }}>
                <div className="flex items-center gap-1 px-2 py-1.5 text-[12px] font-semibold">
                  <button type="button"
                    className="p-0.5 text-[var(--text-muted)]"
                    onClick={() => onUpdateGroup(g.id, { collapsed: !g.collapsed })}
                  >
                    {g.collapsed ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
                  </button>
                  {editingGroupId === g.id ? (
                    <input
                      ref={(el) => {
                        if (el && document.activeElement !== el) el.focus();
                      }}
                      value={editingGroupName}
                      onChange={(e) => setEditingGroupName(e.target.value)}
                      onBlur={() => commitGroupRename(g.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitGroupRename(g.id);
                        if (e.key === 'Escape') setEditingGroupId(null);
                      }}
                      className="flex-1 min-w-0 px-1 py-0 bg-black/40 border rounded text-[11.5px]"
                      style={{ borderColor: 'var(--brass)' }}
                    />
                  ) : (
                    /* biome-ignore lint/a11y/useSemanticElements: inline text label supports double-click and Enter-key rename */
                    <span
                      role="button"
                      tabIndex={0}
                      className="flex-1 truncate cursor-text"
                      title="Double-click to rename group"
                      onDoubleClick={() => {
                        setEditingGroupId(g.id);
                        setEditingGroupName(g.name);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          setEditingGroupId(g.id);
                          setEditingGroupName(g.name);
                        }
                      }}
                    >
                      {g.name} ({members.length})
                    </span>
                  )}
                  <button type="button"
                    className="px-1 py-0.5 hover:bg-white/10 rounded text-[11px] text-[var(--text-muted)]"
                    title="Rename group"
                    onClick={() => {
                      setEditingGroupId(g.id);
                      setEditingGroupName(g.name);
                    }}
                  >
                    R
                  </button>
                  <button type="button"
                    className="p-0.5 hover:bg-white/10 rounded text-[var(--text-muted)]"
                    title={g.visible ? 'Hide group' : 'Show group'}
                    onClick={() => onUpdateGroup(g.id, { visible: !g.visible })}
                  >
                    {g.visible ? <Eye size={11} /> : <EyeOff size={11} />}
                  </button>
                  <button type="button"
                    className={`p-0.5 hover:bg-white/10 rounded ${g.locked ? 'text-[var(--warn)]' : 'text-[var(--text-muted)]'}`}
                    title={g.locked ? 'Unlock group' : 'Lock group'}
                    onClick={() => onUpdateGroup(g.id, { locked: !g.locked })}
                  >
                    {g.locked ? <Lock size={11} /> : <Unlock size={11} />}
                  </button>
                  <button type="button"
                    className="p-0.5 hover:bg-[var(--bear)]/20 rounded text-[var(--text-muted)] hover:text-[var(--bear)]"
                    title="Delete group"
                    onClick={() => onDeleteGroup(g.id)}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
                {!g.collapsed && (
                  <div className="pb-1 space-y-0.5">
                    {members.length === 0 ? (
                      <div className="pl-6 py-1 text-[11px] text-[var(--text-muted)]">Empty group</div>
                    ) : (
                      members.map((d) => renderDrawingRow(d, true))
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {ungrouped.length > 0 ? (
            ungrouped.map((d) => renderDrawingRow(d))
          ) : (
            groups.length === 0 && (
              <div className="text-[11.5px] text-[var(--text-muted)] px-1 py-2 leading-relaxed">
                No drawings on {chart.symbol}. Select a tool from the left rail to draw.
              </div>
            )
          )}
        </div>
      </div>

      {/* Built-in Indicators Section */}
      <div className="pt-3 border-t" style={{ borderColor: 'var(--border)' }}>
        <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1.5">
          Built-in Indicators ({builtinInds.length})
        </div>
        <div className="space-y-0.5">
          {builtinInds.map((ind) => (
            <div
              key={ind.uid}
              className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-white/5 text-[12px]"
            >
              <span className="w-2 h-2 rounded-sm shrink-0" style={{ backgroundColor: ind.color }} />
              <span className="flex-1 truncate font-mono uppercase">
                {ind.id} {ind.period > 0 ? `(${ind.period})` : ''}
              </span>
              {onConfigureIndicator && (
                <button
                  type="button"
                  className="p-0.5 rounded hover:bg-white/10 text-[var(--text-muted)]"
                  title="Configure indicator"
                  aria-label={`Configure ${ind.id}`}
                  onClick={() => onConfigureIndicator(ind.uid)}
                >
                  <Settings size={11} />
                </button>
              )}
              <button type="button"
                className="p-0.5 rounded hover:bg-white/10 text-[var(--text-muted)]"
                onClick={() => onToggleIndicator(ind.uid)}
              >
                {ind.visible ? <Eye size={11} /> : <EyeOff size={11} />}
              </button>
              <button type="button"
                className="p-0.5 rounded hover:bg-[var(--bear)]/20 text-[var(--text-muted)] hover:text-[var(--bear)]"
                onClick={() => onRemoveIndicator(ind.uid)}
              >
                <Trash2 size={11} />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* MEVO Script Outputs Section */}
      <div className="pt-3 border-t" style={{ borderColor: 'var(--border)' }}>
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1.5">
          <Code2 size={12} /> MEVO Script Outputs ({scriptInds.length})
        </div>
        {scriptInds.length === 0 ? (
          <div className="text-[11.5px] text-[var(--text-muted)] px-1">No custom scripts attached.</div>
        ) : (
          <div className="space-y-0.5">
            {scriptInds.map((ind) => (
              <div
                key={ind.uid}
                className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-white/5 text-[12px]"
              >
                <span className="w-2 h-2 rounded-sm shrink-0" style={{ backgroundColor: ind.color }} />
                <span className="flex-1 truncate">{ind.scriptName || 'MEVO Script'}</span>
                <span className="text-[11px] font-mono text-[var(--text-muted)]">
                  {ind.scriptOverlay !== false ? 'OVL' : 'SUB'}
                </span>
                {onConfigureIndicator && (
                  <button
                    type="button"
                    className="p-0.5 rounded hover:bg-white/10 text-[var(--text-muted)]"
                    title="Configure script indicator"
                    aria-label={`Configure ${ind.scriptName || 'MEVO Script'}`}
                    onClick={() => onConfigureIndicator(ind.uid)}
                  >
                    <Settings size={11} />
                  </button>
                )}
                <button type="button"
                  className="p-0.5 rounded hover:bg-white/10 text-[var(--text-muted)]"
                  onClick={() => onToggleIndicator(ind.uid)}
                >
                  {ind.visible ? <Eye size={11} /> : <EyeOff size={11} />}
                </button>
                <button type="button"
                  className="p-0.5 rounded hover:bg-[var(--bear)]/20 text-[var(--text-muted)] hover:text-[var(--bear)]"
                  onClick={() => onRemoveIndicator(ind.uid)}
                >
                  <Trash2 size={11} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
