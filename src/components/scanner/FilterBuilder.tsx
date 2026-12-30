/**
 * MEVO Charts — Batch 6: Nested AND/OR/NOT Scanner Filter Builder
 *
 * Strictly exposes fields from METRIC_CATALOG and warns when order-flow /
 * depth / MTF filters require live or historical data. Missing fields never
 * silently evaluate as zero or pass.
 */

import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  createEmptyFilterGroup,
  createFilterRule,
  describeFilterGroup,
  METRIC_CATALOG,
} from '../../engine/scanner';
import type {
  FilterOperator,
  MetricCategory,
  ScanFilterGroup,
  ScanFilterRule,
  ScannerMetrics,
} from '../../engine/scanner';

const CATEGORY_ORDER: Array<{ id: MetricCategory; label: string }> = [
  { id: 'price', label: 'Price & Move' },
  { id: 'volume', label: 'Volume & Liq' },
  { id: 'trend', label: 'Trend & Mom' },
  { id: 'volatility', label: 'Volatility' },
  { id: 'structure', label: 'Structure' },
  { id: 'orderflow', label: 'Order Flow' },
  { id: 'context', label: 'Context' },
];

const NUM_OPS: Array<{ v: FilterOperator; l: string }> = [
  { v: '>', l: '>' },
  { v: '>=', l: '>=' },
  { v: '<', l: '<' },
  { v: '<=', l: '<=' },
  { v: '==', l: '==' },
  { v: '!=', l: '!=' },
  { v: 'between', l: 'between' },
];

const STR_OPS: Array<{ v: FilterOperator; l: string }> = [
  { v: '==', l: 'equals' },
  { v: '!=', l: 'not equal' },
  { v: 'contains', l: 'contains' },
  { v: 'starts_with', l: 'starts with' },
];

const BOOL_OPS: Array<{ v: FilterOperator; l: string }> = [
  { v: 'is_true', l: 'is TRUE' },
  { v: 'is_false', l: 'is FALSE' },
];

interface GroupEditorProps {
  group: ScanFilterGroup;
  depth?: number;
  onChange: (next: ScanFilterGroup) => void;
  onRemove?: () => void;
}

const GroupEditor: React.FC<GroupEditorProps> = ({ group, depth = 0, onChange, onRemove }) => {
  const updateItem = (idx: number, nextItem: ScanFilterRule | ScanFilterGroup) => {
    const items = group.items.slice();
    items[idx] = nextItem;
    onChange({ ...group, items });
  };
  const removeItem = (idx: number) => {
    onChange({ ...group, items: group.items.filter((_, i) => i !== idx) });
  };

  const selCls =
    'rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] bg-[#080B14]/75 px-1.5 py-1 text-[11px] font-mono text-slate-200 focus:shadow-[inset_0_-1px_0_rgba(46,196,182,0.6)] focus:outline-none';

  return (
    <div
      className={`rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-2 space-y-2 ${
        depth === 0 ? 'bg-white/[0.025]' : 'bg-white/[0.035]'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onChange({ ...group, logic: group.logic === 'AND' ? 'OR' : 'AND' })}
            className={`rounded px-2 py-0.5 text-[11px] font-mono font-semibold border-0 ${
              group.logic === 'AND'
                ? 'bg-[#2563EB]/24 text-blue-300'
                : 'bg-amber-500/20 text-amber-300'
            }`}
          >
            {group.logic}
          </button>
          <label className="flex items-center gap-1 text-[11px] font-mono text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(group.negate)}
              onChange={(e) => onChange({ ...group, negate: e.target.checked })}
            />
            NOT
          </label>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onChange({ ...group, items: [...group.items, createFilterRule()] })}
            className="flex items-center gap-1 rounded border-0 bg-white/[0.05] hover:bg-[#2EC4B6]/18 hover:text-[#2EC4B6] px-2 py-0.5 text-[11px] text-slate-200"
          >
            <Plus className="h-3 w-3" /> Filter
          </button>
          {depth < 2 && (
            <button
              type="button"
              onClick={() =>
                onChange({
                  ...group,
                  items: [...group.items, createEmptyFilterGroup(group.logic === 'AND' ? 'OR' : 'AND')],
                })
              }
              className="flex items-center gap-1 rounded border-0 bg-white/[0.05] hover:bg-[#2EC4B6]/18 hover:text-[#2EC4B6] px-2 py-0.5 text-[11px] text-slate-300"
            >
              <Plus className="h-3 w-3" /> Group
            </button>
          )}
          {onRemove && (
            <button type="button" onClick={onRemove} className="rounded p-1 text-slate-500 hover:text-rose-400">
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {group.items.length === 0 ? (
        <div className="text-[11px] italic text-slate-500 px-1">
          No filters configured — full selected universe will match.
        </div>
      ) : (
        <div className="space-y-1.5">
          {group.items.map((item, idx) => {
            if (item.kind === 'group') {
              return (
                <GroupEditor
                  key={item.id}
                  group={item}
                  depth={depth + 1}
                  onChange={(next) => updateItem(idx, next)}
                  onRemove={() => removeItem(idx)}
                />
              );
            }
            const meta = METRIC_CATALOG.find((m) => m.id === item.field) || METRIC_CATALOG[0];
            const ops = meta.type === 'boolean' ? BOOL_OPS : meta.type === 'string' ? STR_OPS : NUM_OPS;

            return (
              <div
                key={item.id}
                className="flex flex-wrap items-center gap-1.5 rounded border-0 bg-white/[0.025] p-1.5"
              >
                <select
                  className={selCls}
                  value={item.field}
                  onChange={(e) => {
                    const nextField = e.target.value as keyof ScannerMetrics;
                    const nm = METRIC_CATALOG.find((m) => m.id === nextField);
                    const nextOp: FilterOperator =
                      nm?.type === 'boolean' ? 'is_true' : nm?.type === 'string' ? '==' : '>=';
                    const nextVal = nm?.type === 'boolean' ? true : nm?.type === 'string' ? '' : 0;
                    updateItem(idx, {
                      ...item,
                      field: nextField,
                      op: nextOp,
                      value: nextVal,
                      value2: undefined,
                      compareField: undefined,
                    });
                  }}
                >
                  {CATEGORY_ORDER.map((cat) => (
                    <optgroup key={cat.id} label={cat.label}>
                      {METRIC_CATALOG.filter((m) => m.category === cat.id).map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                          {m.requiresOrderFlow ? ' [OF]' : m.requiresDepth ? ' [L2]' : m.requiresMtf ? ' [MTF]' : ''}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>

                <select
                  className="rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] bg-[#080B14]/75 px-1.5 py-1 text-[11px] font-mono text-[#2EC4B6] focus:outline-none"
                  value={item.op}
                  onChange={(e) => updateItem(idx, { ...item, op: e.target.value as FilterOperator })}
                >
                  {ops.map((o) => (
                    <option key={o.v} value={o.v}>
                      {o.l}
                    </option>
                  ))}
                </select>

                {meta.type === 'number' && (
                  <>
                    <input
                      type="number"
                      step="any"
                      className="w-20 rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] bg-[#080B14]/75 px-1.5 py-1 text-[11px] font-mono text-slate-100 focus:outline-none"
                      value={typeof item.value === 'number' ? item.value : 0}
                      onChange={(e) => updateItem(idx, { ...item, value: Number(e.target.value) })}
                    />
                    {item.op === 'between' && (
                      <>
                        <span className="text-[11px] text-slate-400">and</span>
                        <input
                          type="number"
                          step="any"
                          className="w-20 rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] bg-[#080B14]/75 px-1.5 py-1 text-[11px] font-mono text-slate-100 focus:outline-none"
                          value={typeof item.value2 === 'number' ? item.value2 : 0}
                          onChange={(e) => updateItem(idx, { ...item, value2: Number(e.target.value) })}
                        />
                      </>
                    )}
                  </>
                )}

                {meta.type === 'string' && (
                  <input
                    type="text"
                    className="w-32 rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] bg-[#080B14]/75 px-1.5 py-1 text-[11px] font-mono text-slate-100 focus:outline-none"
                    placeholder="value…"
                    value={typeof item.value === 'string' ? item.value : ''}
                    onChange={(e) => updateItem(idx, { ...item, value: e.target.value })}
                  />
                )}

                <span className="text-[11px] font-mono text-slate-400 hidden md:inline">{meta.description}</span>

                <button
                  type="button"
                  onClick={() => removeItem(idx)}
                  className="ml-auto rounded p-1 text-slate-500 hover:text-rose-400"
                  title="Remove filter"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const FilterBuilder: React.FC<{
  group: ScanFilterGroup;
  onChange: (next: ScanFilterGroup) => void;
}> = ({ group, onChange }) => {
  return (
    <div className="space-y-2">
      <GroupEditor group={group} onChange={onChange} />
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400 px-1">
        <span className="truncate max-w-[75%]">Logic: {describeFilterGroup(group)}</span>
        <span className="text-amber-300/90">Missing/unavailable data never silently matches.</span>
      </div>
    </div>
  );
};
