/**
 * MEVO Charts — Visual Strategy Builder Panel
 *
 * Generates genuine, strategy-agnostic StrategyDefinition objects executed by
 * the universal causal backtesting engine. Supports nested AND/OR/NOT rule
 * groups, 23 built-in indicators, 12 price fields, literals, strategy params,
 * sandboxed MEVO Script plot outputs, causal MTF timeframes, secondary symbol
 * alignment, order/exit/trailing/BE/partial-TP config, risk sizing, session &
 * regime filters, parameter CRUD, live readable preview, and validation.
 */

import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Play,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import type { Timeframe } from '../../types/mevo';
import { scriptLibrary } from '../../engine/scriptStorage';
import {
  createDefaultRule,
  createEmptyConditionGroup,
  describeConditionGroup,
  INDICATOR_OPTIONS,
  PRICE_FIELD_OPTIONS,
  validateStrategyDefinition,
} from '../../engine/quant/lab';
import type {
  ComparisonOp,
  ConditionGroup,
  DirectionMode,
  IndicatorId,
  MarketRegimeLabel,
  OperandRef,
  OrderType,
  PartialExitLevel,
  PositionSizingMode,
  PriceField,
  RuleCondition,
  SessionBucket,
  StrategyDefinition,
  StrategyParamDef,
} from '../../engine/quant/lab';

const OP_OPTIONS: Array<{ value: ComparisonOp; label: string }> = [
  { value: '>', label: '>' },
  { value: '>=', label: '>=' },
  { value: '<', label: '<' },
  { value: '<=', label: '<=' },
  { value: '==', label: '==' },
  { value: '!=', label: '!=' },
  { value: 'crosses_above', label: 'crosses above' },
  { value: 'crosses_below', label: 'crosses below' },
  { value: 'rising', label: 'is rising' },
  { value: 'falling', label: 'is falling' },
];

const MTF_OPTIONS: Timeframe[] = ['5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '1w'];
const SESSIONS: SessionBucket[] = ['asia', 'london', 'overlap', 'ny', 'off_hours'];
const REGIMES: MarketRegimeLabel[] = ['trending_up', 'trending_down', 'ranging', 'high_vol', 'low_vol'];
const DAYS = [
  { d: 0, label: 'Sun' },
  { d: 1, label: 'Mon' },
  { d: 2, label: 'Tue' },
  { d: 3, label: 'Wed' },
  { d: 4, label: 'Thu' },
  { d: 5, label: 'Fri' },
  { d: 6, label: 'Sat' },
];

interface OperandEditorProps {
  operand: OperandRef;
  params: StrategyParamDef[];
  scripts: Array<{ id: string; name: string }>;
  onChange: (next: OperandRef) => void;
}

const OperandEditor: React.FC<OperandEditorProps> = ({ operand, params, scripts, onChange }) => {
  const indMeta = INDICATOR_OPTIONS.find((x) => x.id === operand.indicatorId) || INDICATOR_OPTIONS[0];
  const selCls =
    'rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] px-1.5 py-1 text-[11px] font-mono text-slate-200 focus:shadow-[inset_0_-1px_0_rgba(46,196,182,0.6)] focus:outline-none';
  const numCls =
    'w-16 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] px-1.5 py-1 text-[11px] font-mono text-slate-200 focus:shadow-[inset_0_-1px_0_rgba(46,196,182,0.6)] focus:outline-none';

  return (
    <div className="flex flex-wrap items-center gap-1">
      <select
        className={selCls}
        value={operand.kind}
        onChange={(e) => {
          const kind = e.target.value as OperandRef['kind'];
          if (kind === 'price') onChange({ kind: 'price', priceField: 'close', offset: operand.offset ?? 0 });
          else if (kind === 'indicator')
            onChange({ kind: 'indicator', indicatorId: 'ema', period: 20, output: 'value', offset: operand.offset ?? 0 });
          else if (kind === 'literal') onChange({ kind: 'literal', literalValue: 0 });
          else if (kind === 'param') onChange({ kind: 'param', paramId: params[0]?.id || '' });
          else onChange({ kind: 'mevo_script', scriptId: scripts[0]?.id || '', scriptPlotIdx: 0, offset: 0 });
        }}
      >
        <option value="price">Price</option>
        <option value="indicator">Indicator</option>
        <option value="literal">Number</option>
        <option value="param">Param</option>
        <option value="mevo_script">MEVO Script</option>
      </select>

      {operand.kind === 'price' && (
        <select
          className={selCls}
          value={operand.priceField || 'close'}
          onChange={(e) => onChange({ ...operand, priceField: e.target.value as PriceField })}
        >
          {PRICE_FIELD_OPTIONS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      )}

      {operand.kind === 'indicator' && (
        <>
          <select
            className={selCls}
            value={operand.indicatorId || 'ema'}
            onChange={(e) => {
              const id = e.target.value as IndicatorId;
              const m = INDICATOR_OPTIONS.find((x) => x.id === id) || INDICATOR_OPTIONS[0];
              onChange({
                ...operand,
                indicatorId: id,
                period: m.defaultPeriod,
                periodParamId: undefined,
                mult: m.hasMult ? m.defaultMult : undefined,
                multParamId: undefined,
                output: m.outputs[0]?.key || 'value',
              });
            }}
          >
            {INDICATOR_OPTIONS.map((i) => (
              <option key={i.id} value={i.id}>
                {i.label}
              </option>
            ))}
          </select>
          {indMeta.outputs.length > 1 && (
            <select
              className={selCls}
              value={operand.output || indMeta.outputs[0].key}
              onChange={(e) => onChange({ ...operand, output: e.target.value })}
            >
              {indMeta.outputs.map((o) => (
                <option key={o.key} value={o.key}>
                  .{o.label}
                </option>
              ))}
            </select>
          )}
          {indMeta.defaultPeriod > 0 && (
            <>
              <input
                type="number"
                className={numCls}
                title="Period"
                min={1}
                max={400}
                value={operand.period ?? indMeta.defaultPeriod}
                disabled={Boolean(operand.periodParamId)}
                onChange={(e) => onChange({ ...operand, period: Math.max(1, Number(e.target.value) || 1) })}
              />
              {params.length > 0 && (
                <select
                  className={selCls}
                  title="Link period to parameter"
                  value={operand.periodParamId || ''}
                  onChange={(e) =>
                    onChange({ ...operand, periodParamId: e.target.value || undefined })
                  }
                >
                  <option value="">fixed</option>
                  {params.map((p) => (
                    <option key={p.id} value={p.id}>
                      {'{' + p.id + '}'}
                    </option>
                  ))}
                </select>
              )}
            </>
          )}
          {indMeta.hasMult && (
            <input
              type="number"
              step="0.1"
              className="w-14 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] px-1 py-1 text-[11px] font-mono text-slate-200 focus:shadow-[inset_0_-1px_0_rgba(46,196,182,0.6)] focus:outline-none"
              title="Multiplier"
              value={operand.mult ?? indMeta.defaultMult ?? 2}
              onChange={(e) => onChange({ ...operand, mult: Number(e.target.value) || 1 })}
            />
          )}
        </>
      )}

      {operand.kind === 'literal' && (
        <input
          type="number"
          step="any"
          className="w-20 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] px-1.5 py-1 text-[11px] font-mono text-slate-200 focus:shadow-[inset_0_-1px_0_rgba(46,196,182,0.6)] focus:outline-none"
          value={operand.literalValue ?? 0}
          onChange={(e) => onChange({ ...operand, literalValue: Number(e.target.value) })}
        />
      )}

      {operand.kind === 'param' && (
        <select
          className={selCls}
          value={operand.paramId || ''}
          onChange={(e) => onChange({ ...operand, paramId: e.target.value })}
        >
          <option value="">Select param…</option>
          {params.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label} ({p.value})
            </option>
          ))}
        </select>
      )}

      {operand.kind === 'mevo_script' && (
        <>
          <select
            className={selCls}
            value={operand.scriptId || ''}
            onChange={(e) => onChange({ ...operand, scriptId: e.target.value })}
          >
            <option value="">Select script…</option>
            {scripts.map((sc) => (
              <option key={sc.id} value={sc.id}>
                {sc.name}
              </option>
            ))}
          </select>
          <input
            type="number"
            min={0}
            max={15}
            className="w-12 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] px-1 py-1 text-[11px] font-mono text-slate-200 focus:outline-none"
            title="Plot index (0-based)"
            value={operand.scriptPlotIdx ?? 0}
            onChange={(e) => onChange({ ...operand, scriptPlotIdx: Math.max(0, Number(e.target.value) || 0) })}
          />
        </>
      )}

      {operand.kind !== 'literal' && operand.kind !== 'param' && (
        <>
          <input
            type="number"
            min={0}
            max={50}
            className="w-12 rounded border-0 bg-[#060911]/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-1.5 py-1 text-[11px] font-mono tabular-nums text-slate-300 focus:outline-none"
            title="Bar lag offset (0 = closed bar, 1 = prior bar)"
            value={operand.offset ?? 0}
            onChange={(e) => onChange({ ...operand, offset: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
          />
          <select
            className="rounded border-0 bg-[#060911]/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-1.5 py-1 text-[11px] font-mono text-slate-300 focus:outline-none"
            title="Higher timeframe (causal closed-bar aligned)"
            value={operand.timeframe || ''}
            onChange={(e) => onChange({ ...operand, timeframe: (e.target.value || undefined) as Timeframe | undefined })}
          >
            <option value="">Base TF</option>
            {MTF_OPTIONS.map((tf) => (
              <option key={tf} value={tf}>
                @{tf}
              </option>
            ))}
          </select>
          <input
            type="text"
            placeholder="Sym"
            title="Optional secondary instrument symbol (causal as-of aligned)"
            className="w-16 rounded border-0 bg-[#060911]/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-1.5 py-1 text-[11px] font-mono text-slate-300 uppercase focus:outline-none"
            value={operand.symbol || ''}
            onChange={(e) => onChange({ ...operand, symbol: e.target.value.trim().toUpperCase() || undefined })}
          />
        </>
      )}
    </div>
  );
};

interface ConditionGroupEditorProps {
  group: ConditionGroup;
  params: StrategyParamDef[];
  scripts: Array<{ id: string; name: string }>;
  depth?: number;
  onChange: (next: ConditionGroup) => void;
  onRemove?: () => void;
}

const ConditionGroupEditor: React.FC<ConditionGroupEditorProps> = ({
  group,
  params,
  scripts,
  depth = 0,
  onChange,
  onRemove,
}) => {
  const updateItem = (idx: number, nextItem: RuleCondition | ConditionGroup) => {
    const items = group.items.slice();
    items[idx] = nextItem;
    onChange({ ...group, items });
  };
  const removeItem = (idx: number) => {
    onChange({ ...group, items: group.items.filter((_, i) => i !== idx) });
  };

  return (
    <div
      className={`rounded-lg border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-2 space-y-2 ${
        depth === 0 ? 'bg-white/[0.02]' : 'bg-white/[0.04]'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onChange({ ...group, logic: group.logic === 'AND' ? 'OR' : 'AND' })}
            className={`rounded border-0 px-2 py-0.5 text-[11px] font-mono font-semibold ${
              group.logic === 'AND'
                ? 'bg-[#2563EB]/25 text-blue-300'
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
          <span className="text-[11px] text-slate-400">({group.items.length} item{group.items.length === 1 ? '' : 's'})</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onChange({ ...group, items: [...group.items, createDefaultRule()] })}
            className="flex items-center gap-1 rounded border-0 bg-white/[0.05] px-2 py-0.5 text-[11px] text-slate-200 hover:bg-white/[0.09] hover:text-[#2EC4B6]"
          >
            <Plus className="h-3 w-3" /> Rule
          </button>
          {depth < 2 && (
            <button
              type="button"
              onClick={() =>
                onChange({
                  ...group,
                  items: [...group.items, createEmptyConditionGroup(group.logic === 'AND' ? 'OR' : 'AND')],
                })
              }
              className="flex items-center gap-1 rounded border-0 bg-white/[0.05] px-2 py-0.5 text-[11px] text-slate-300 hover:bg-white/[0.09] hover:text-[#2EC4B6]"
            >
              <Plus className="h-3 w-3" /> Group
            </button>
          )}
          {onRemove && (
            <button
              type="button"
              onClick={onRemove}
              className="rounded p-1 text-slate-500 hover:text-rose-400"
              title="Remove group"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {group.items.length === 0 ? (
        <div className="text-[11px] italic text-slate-500 px-1">
          No conditions configured (evaluates to false).
        </div>
      ) : (
        <div className="space-y-1.5">
          {group.items.map((item, idx) =>
            item.kind === 'group' ? (
              <ConditionGroupEditor
                key={item.id}
                group={item}
                params={params}
                scripts={scripts}
                depth={depth + 1}
                onChange={(next) => updateItem(idx, next)}
                onRemove={() => removeItem(idx)}
              />
            ) : (
              <div
                key={item.id}
                className="flex flex-wrap items-center gap-1.5 rounded border-0 bg-[#080B14]/65 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] p-1.5"
              >
                <OperandEditor
                  operand={item.left}
                  params={params}
                  scripts={scripts}
                  onChange={(left) => updateItem(idx, { ...item, left })}
                />
                <select
                  className="rounded border-0 bg-white/[0.06] px-1.5 py-1 text-[11px] font-mono font-semibold text-[#2EC4B6] focus:outline-none"
                  value={item.op}
                  onChange={(e) => updateItem(idx, { ...item, op: e.target.value as ComparisonOp })}
                >
                  {OP_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
                {item.op !== 'rising' && item.op !== 'falling' && (
                  <OperandEditor
                    operand={item.right}
                    params={params}
                    scripts={scripts}
                    onChange={(right) => updateItem(idx, { ...item, right })}
                  />
                )}
                <button
                  type="button"
                  onClick={() => removeItem(idx)}
                  className="ml-auto rounded p-1 text-slate-500 hover:text-rose-400"
                  title="Remove condition"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
};

export interface StrategyBuilderPanelProps {
  strategy: StrategyDefinition;
  onChange: (next: StrategyDefinition) => void;
  onSave: () => void;
  onDuplicate: () => void;
  onNew: () => void;
  onDelete: () => void;
  onRunBacktest: () => void;
  busy: boolean;
}

export const StrategyBuilderPanel: React.FC<StrategyBuilderPanelProps> = ({
  strategy,
  onChange,
  onSave,
  onDuplicate,
  onNew,
  onDelete,
  onRunBacktest,
  busy,
}) => {
  const [section, setSection] = useState<'rules' | 'exits' | 'risk' | 'filters' | 'params'>('rules');
  const paramRowKeysRef = useRef<string[]>([]);
  const paramKeySeqRef = useRef<number>(0);
  const scripts = useMemo(
    () => scriptLibrary.loadScripts().map((s) => ({ id: s.id, name: s.name })),
    []
  );
  const validation = useMemo(() => validateStrategyDefinition(strategy), [strategy]);

  const inputCls =
    'w-full rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-100 focus:shadow-[inset_0_-1px_0_rgba(46,196,182,0.6)] focus:outline-none';
  const labelCls = 'block text-[11px] font-mono uppercase tracking-wider text-slate-400 mb-1';

  const updatePartial = (idx: number, patch: Partial<PartialExitLevel>) => {
    const next = strategy.exits.partialExits.slice();
    next[idx] = { ...next[idx], ...patch };
    onChange({ ...strategy, exits: { ...strategy.exits, partialExits: next } });
  };

  const updateParam = (idx: number, patch: Partial<StrategyParamDef>) => {
    const next = strategy.parameters.slice();
    next[idx] = { ...next[idx], ...patch };
    onChange({ ...strategy, parameters: next });
  };

  return (
    <div className="flex flex-col gap-3">
      {/* Header & Action Bar */}
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-3">
        <div className="grid flex-1 min-w-[260px] grid-cols-1 md:grid-cols-3 gap-2">
          <label className="block">
            <span className={labelCls}>Strategy Name</span>
            <input
              type="text"
              className={inputCls}
              value={strategy.name}
              onChange={(e) => onChange({ ...strategy, name: e.target.value })}
            />
          </label>
          <label className="block">
            <span className={labelCls}>Category</span>
            <select
              className={inputCls}
              value={strategy.category}
              onChange={(e) =>
                onChange({ ...strategy, category: e.target.value as StrategyDefinition['category'] })
              }
            >
              <option value="trend">Trend</option>
              <option value="mean_reversion">Mean Reversion</option>
              <option value="breakout">Breakout</option>
              <option value="momentum">Momentum</option>
              <option value="hybrid">Hybrid</option>
              <option value="custom_script">Custom Script</option>
            </select>
          </label>
          <label className="block">
            <span className={labelCls}>Direction Mode</span>
            <select
              className={inputCls}
              value={strategy.directionMode}
              onChange={(e) =>
                onChange({ ...strategy, directionMode: e.target.value as DirectionMode })
              }
            >
              <option value="both">Long & Short</option>
              <option value="long">Long Only</option>
              <option value="short">Short Only</option>
            </select>
          </label>
          <div className="md:col-span-3">
            <input
              type="text"
              placeholder="Short research hypothesis or strategy description..."
              className={inputCls}
              value={strategy.description}
              onChange={(e) => onChange({ ...strategy, description: e.target.value })}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onNew}
            className="flex items-center gap-1 rounded border-0 bg-white/[0.05] px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/[0.09]"
          >
            <Plus className="h-3.5 w-3.5" /> New
          </button>
          <button
            type="button"
            onClick={onDuplicate}
            className="flex items-center gap-1 rounded border-0 bg-white/[0.05] px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/[0.09]"
          >
            <Copy className="h-3.5 w-3.5" /> Duplicate
          </button>
          <button
            type="button"
            onClick={onSave}
            className="flex items-center gap-1 rounded border-0 bg-[#2563EB]/25 px-2.5 py-1.5 text-xs font-medium text-blue-200 hover:bg-[#2563EB]/35"
          >
            <Save className="h-3.5 w-3.5" /> Save v{strategy.version}
          </button>
          {!strategy.isPreset && (
            <button
              type="button"
              onClick={onDelete}
              className="flex items-center gap-1 rounded border-0 bg-rose-500/15 px-2 py-1.5 text-xs text-rose-300 hover:bg-rose-500/25"
              title="Delete strategy"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            disabled={busy || !validation.valid}
            onClick={onRunBacktest}
            className="flex items-center gap-1 rounded border-0 bg-[#2EC4B6] px-3 py-1.5 text-xs font-semibold text-[#041016] hover:bg-[#3ad4c5] disabled:opacity-40"
          >
            <Play className="h-3.5 w-3.5" /> Run Backtest
          </button>
        </div>
      </div>

      {/* Validation Status */}
      <div
        className={`rounded-lg border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-3 py-1.5 text-[11px] flex flex-wrap items-center gap-2 ${
          !validation.valid
            ? 'bg-rose-950/35 text-rose-200'
            : validation.warnings.length > 0
              ? 'bg-amber-950/25 text-amber-200'
              : 'bg-emerald-950/25 text-emerald-300'
        }`}
      >
        {!validation.valid ? (
          <>
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>{validation.errors.join(' · ')}</span>
          </>
        ) : validation.warnings.length > 0 ? (
          <>
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>{validation.warnings.join(' · ')}</span>
          </>
        ) : (
          <>
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            <span>Strategy definition valid (v{strategy.version}, causal closed-bar execution).</span>
          </>
        )}
      </div>

      {/* Section Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-white/[0.08] pb-1.5">
        {(
          [
            ['rules', 'Entry & Exit Rules'],
            ['exits', 'Stops, TP & Orders'],
            ['risk', 'Position Sizing & Risk'],
            ['filters', 'Sessions & Regimes'],
            ['params', `Parameters (${strategy.parameters.length})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSection(id)}
            className={`rounded border-0 px-2.5 py-1 text-xs font-medium ${
              section === id
                ? 'bg-[#2EC4B6]/20 text-[#2EC4B6] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Section Body */}
      {section === 'rules' && (
        <div className="space-y-3">
          {(strategy.directionMode === 'both' || strategy.directionMode === 'long') && (
            <div>
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[11px] font-mono font-semibold text-emerald-400">ENTRY LONG</span>
                <span className="text-[11px] font-mono text-slate-400 truncate max-w-[65%]">
                  {describeConditionGroup(strategy.entryLong)}
                </span>
              </div>
              <ConditionGroupEditor
                group={strategy.entryLong}
                params={strategy.parameters}
                scripts={scripts}
                onChange={(entryLong) => onChange({ ...strategy, entryLong })}
              />
            </div>
          )}

          {(strategy.directionMode === 'both' || strategy.directionMode === 'short') && (
            <div>
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[11px] font-mono font-semibold text-rose-400">ENTRY SHORT</span>
                <span className="text-[11px] font-mono text-slate-400 truncate max-w-[65%]">
                  {describeConditionGroup(strategy.entryShort)}
                </span>
              </div>
              <ConditionGroupEditor
                group={strategy.entryShort}
                params={strategy.parameters}
                scripts={scripts}
                onChange={(entryShort) => onChange({ ...strategy, entryShort })}
              />
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div>
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[11px] font-mono font-semibold text-blue-300">EXIT LONG (Optional)</span>
              </div>
              <ConditionGroupEditor
                group={strategy.exitLong}
                params={strategy.parameters}
                scripts={scripts}
                onChange={(exitLong) => onChange({ ...strategy, exitLong })}
              />
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[11px] font-mono font-semibold text-blue-300">EXIT SHORT (Optional)</span>
              </div>
              <ConditionGroupEditor
                group={strategy.exitShort}
                params={strategy.parameters}
                scripts={scripts}
                onChange={(exitShort) => onChange({ ...strategy, exitShort })}
              />
            </div>
          </div>

          <div className="text-[11px] text-slate-400 font-mono">
            Tip: Set bar lag offset ≥ 1 to reference prior closed bars. Higher timeframes (@4h) expose only previously completed HTF bars to prevent repainting/look-ahead. Secondary symbols (e.g. ETHUSDT) align causally as-of bar timestamp.
          </div>
        </div>
      )}

      {section === 'exits' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-3 space-y-2">
            <div className="text-[11px] font-mono font-semibold text-rose-300">Stop Loss</div>
            <select
              className={inputCls}
              value={strategy.exits.stopLossType}
              onChange={(e) =>
                onChange({
                  ...strategy,
                  exits: { ...strategy.exits, stopLossType: e.target.value as StrategyDefinition['exits']['stopLossType'] },
                })
              }
            >
              <option value="none">None</option>
              <option value="fixed_pct">Fixed %</option>
              <option value="atr_mult">ATR Multiple</option>
            </select>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className={labelCls}>Value</span>
                <input
                  type="number"
                  step="0.1"
                  className={inputCls}
                  value={strategy.exits.stopLossValue}
                  onChange={(e) =>
                    onChange({ ...strategy, exits: { ...strategy.exits, stopLossValue: Number(e.target.value) } })
                  }
                />
              </label>
              <label className="block">
                <span className={labelCls}>ATR Period</span>
                <input
                  type="number"
                  min={2}
                  className={inputCls}
                  value={strategy.exits.atrPeriod}
                  onChange={(e) =>
                    onChange({ ...strategy, exits: { ...strategy.exits, atrPeriod: Math.max(2, Number(e.target.value) || 14) } })
                  }
                />
              </label>
            </div>
            <label className="block">
              <span className={labelCls}>Link Stop Param</span>
              <select
                className={inputCls}
                value={strategy.exits.stopLossParamId || ''}
                onChange={(e) =>
                  onChange({ ...strategy, exits: { ...strategy.exits, stopLossParamId: e.target.value || undefined } })
                }
              >
                <option value="">Not linked</option>
                {strategy.parameters.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label} ({p.id})
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-3 space-y-2">
            <div className="text-[11px] font-mono font-semibold text-emerald-300">Take Profit & Trailing</div>
            <select
              className={inputCls}
              value={strategy.exits.takeProfitType}
              onChange={(e) =>
                onChange({
                  ...strategy,
                  exits: { ...strategy.exits, takeProfitType: e.target.value as StrategyDefinition['exits']['takeProfitType'] },
                })
              }
            >
              <option value="none">None</option>
              <option value="fixed_pct">Fixed %</option>
              <option value="rr_mult">Reward : Risk Multiple</option>
              <option value="atr_mult">ATR Multiple</option>
            </select>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className={labelCls}>TP Value</span>
                <input
                  type="number"
                  step="0.1"
                  className={inputCls}
                  value={strategy.exits.takeProfitValue}
                  onChange={(e) =>
                    onChange({ ...strategy, exits: { ...strategy.exits, takeProfitValue: Number(e.target.value) } })
                  }
                />
              </label>
              <label className="block">
                <span className={labelCls}>Link TP Param</span>
                <select
                  className={inputCls}
                  value={strategy.exits.takeProfitParamId || ''}
                  onChange={(e) =>
                    onChange({ ...strategy, exits: { ...strategy.exits, takeProfitParamId: e.target.value || undefined } })
                  }
                >
                  <option value="">None</option>
                  {strategy.parameters.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.id}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className={labelCls}>Trailing Stop</span>
                <select
                  className={inputCls}
                  value={strategy.exits.trailingStopType}
                  onChange={(e) =>
                    onChange({
                      ...strategy,
                      exits: { ...strategy.exits, trailingStopType: e.target.value as StrategyDefinition['exits']['trailingStopType'] },
                    })
                  }
                >
                  <option value="none">None</option>
                  <option value="fixed_pct">Fixed %</option>
                  <option value="atr_mult">ATR Mult</option>
                </select>
              </label>
              <label className="block">
                <span className={labelCls}>Trail Value</span>
                <input
                  type="number"
                  step="0.1"
                  className={inputCls}
                  value={strategy.exits.trailingStopValue}
                  onChange={(e) =>
                    onChange({ ...strategy, exits: { ...strategy.exits, trailingStopValue: Number(e.target.value) } })
                  }
                />
              </label>
            </div>
          </div>

          <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-3 space-y-2">
            <div className="text-[11px] font-mono font-semibold text-blue-300">Order & Behavior</div>
            <div className="grid grid-cols-3 gap-2">
              <label className="block">
                <span className={labelCls}>Entry Order</span>
                <select
                  className={inputCls}
                  value={strategy.orders.entryOrderType}
                  onChange={(e) =>
                    onChange({ ...strategy, orders: { ...strategy.orders, entryOrderType: e.target.value as OrderType } })
                  }
                >
                  <option value="market">Market</option>
                  <option value="limit">Limit</option>
                  <option value="stop">Stop</option>
                </select>
              </label>
              <label className="block">
                <span className={labelCls}>Offset bps</span>
                <input
                  type="number"
                  step="1"
                  className={inputCls}
                  value={strategy.orders.entryOffsetBps}
                  onChange={(e) =>
                    onChange({ ...strategy, orders: { ...strategy.orders, entryOffsetBps: Number(e.target.value) } })
                  }
                />
              </label>
              <label className="block">
                <span className={labelCls}>Expiry Bars</span>
                <input
                  type="number"
                  min={1}
                  className={inputCls}
                  value={strategy.orders.orderExpiryBars}
                  onChange={(e) =>
                    onChange({
                      ...strategy,
                      orders: { ...strategy.orders, orderExpiryBars: Math.max(1, Number(e.target.value) || 3) },
                    })
                  }
                />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className={labelCls}>Max Hold Bars</span>
                <input
                  type="number"
                  min={0}
                  placeholder="Off"
                  className={inputCls}
                  value={strategy.exits.maxHoldBars ?? ''}
                  onChange={(e) =>
                    onChange({
                      ...strategy,
                      exits: {
                        ...strategy.exits,
                        maxHoldBars: e.target.value ? Math.max(1, Number(e.target.value)) : null,
                      },
                    })
                  }
                />
              </label>
              <div className="flex flex-col justify-end gap-1 text-[11px] text-slate-300">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={strategy.exits.exitOnOppositeSignal}
                    onChange={(e) =>
                      onChange({ ...strategy, exits: { ...strategy.exits, exitOnOppositeSignal: e.target.checked } })
                    }
                  />
                  Exit on opposite
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={strategy.exits.reverseOnOppositeSignal}
                    onChange={(e) =>
                      onChange({ ...strategy, exits: { ...strategy.exits, reverseOnOppositeSignal: e.target.checked } })
                    }
                  />
                  Reverse on opposite
                </label>
              </div>
            </div>
            <div className="flex items-center gap-2 pt-1 border-t border-white/[0.08]">
              <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={strategy.exits.breakEvenEnabled}
                  onChange={(e) =>
                    onChange({ ...strategy, exits: { ...strategy.exits, breakEvenEnabled: e.target.checked } })
                  }
                />
                Break-Even
              </label>
              <input
                type="number"
                step="0.1"
                className="w-16 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] px-1.5 py-0.5 text-[11px] font-mono text-slate-200 focus:outline-none"
                title="Trigger R-multiple"
                value={strategy.exits.breakEvenTriggerR}
                onChange={(e) =>
                  onChange({ ...strategy, exits: { ...strategy.exits, breakEvenTriggerR: Number(e.target.value) } })
                }
              />
              <span className="text-[11px] text-slate-400">R /</span>
              <input
                type="number"
                step="1"
                className="w-14 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] px-1.5 py-0.5 text-[11px] font-mono text-slate-200 focus:outline-none"
                title="Offset bps"
                value={strategy.exits.breakEvenOffsetBps}
                onChange={(e) =>
                  onChange({ ...strategy, exits: { ...strategy.exits, breakEvenOffsetBps: Number(e.target.value) } })
                }
              />
              <span className="text-[11px] text-slate-400">bps</span>
            </div>
          </div>

          <div className="md:col-span-2 lg:col-span-3 rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono font-semibold text-amber-300">Partial Exits</span>
              <button
                type="button"
                onClick={() =>
                  onChange({
                    ...strategy,
                    exits: {
                      ...strategy.exits,
                      partialExits: [
                        ...strategy.exits.partialExits,
                        { id: `pe_${Date.now().toString(36)}`, triggerType: 'rr', triggerValue: 1.5, closePct: 50 },
                      ],
                    },
                  })
                }
                className="flex items-center gap-1 rounded border-0 bg-white/[0.05] px-2 py-0.5 text-[11px] text-slate-200 hover:bg-white/[0.09] hover:text-[#2EC4B6]"
              >
                <Plus className="h-3 w-3" /> Add Level
              </button>
            </div>
            {strategy.exits.partialExits.length === 0 ? (
              <div className="text-[11px] text-slate-500">No partial take-profit legs configured.</div>
            ) : (
              <div className="space-y-1.5">
                {strategy.exits.partialExits.map((pe, idx) => (
                  <div key={pe.id} className="flex flex-wrap items-center gap-2 text-xs font-mono">
                    <select
                      className="rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] px-2 py-1 text-xs text-slate-200 focus:outline-none"
                      value={pe.triggerType}
                      onChange={(e) => updatePartial(idx, { triggerType: e.target.value as 'rr' | 'pct' })}
                    >
                      <option value="rr">At R-Mult</option>
                      <option value="pct">At Move %</option>
                    </select>
                    <input
                      type="number"
                      step="0.1"
                      className="w-20 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] px-2 py-1 text-xs text-slate-200 focus:outline-none"
                      value={pe.triggerValue}
                      onChange={(e) => updatePartial(idx, { triggerValue: Number(e.target.value) })}
                    />
                    <span className="text-slate-400">close</span>
                    <input
                      type="number"
                      min={1}
                      max={99}
                      className="w-20 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] px-2 py-1 text-xs text-slate-200 focus:outline-none"
                      value={pe.closePct}
                      onChange={(e) => updatePartial(idx, { closePct: Number(e.target.value) })}
                    />
                    <span className="text-slate-400">% of initial qty</span>
                    <button
                      type="button"
                      onClick={() =>
                        onChange({
                          ...strategy,
                          exits: {
                            ...strategy.exits,
                            partialExits: strategy.exits.partialExits.filter((_, i) => i !== idx),
                          },
                        })
                      }
                      className="text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {section === 'risk' && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-3">
          <label className="col-span-2 block">
            <span className={labelCls}>Position Sizing Mode</span>
            <select
              className={inputCls}
              value={strategy.risk.sizingMode}
              onChange={(e) =>
                onChange({ ...strategy, risk: { ...strategy.risk, sizingMode: e.target.value as PositionSizingMode } })
              }
            >
              <option value="pct_equity_risk">% Equity Risk (Stop-Based)</option>
              <option value="fixed_cash_risk">Fixed Cash Risk ($)</option>
              <option value="fixed_qty">Fixed Quantity (Base Units)</option>
              <option value="stop_distance">Stop-Distance Equalized Risk</option>
              <option value="volatility_atr">Volatility Target (ATR)</option>
            </select>
          </label>
          <label className="block">
            <span className={labelCls}>% Equity Risk</span>
            <input
              type="number"
              step="0.1"
              className={inputCls}
              value={strategy.risk.pctEquityRisk}
              onChange={(e) => onChange({ ...strategy, risk: { ...strategy.risk, pctEquityRisk: Number(e.target.value) } })}
            />
          </label>
          <label className="block">
            <span className={labelCls}>Fixed Cash Risk ($)</span>
            <input
              type="number"
              className={inputCls}
              value={strategy.risk.fixedCashRisk}
              onChange={(e) => onChange({ ...strategy, risk: { ...strategy.risk, fixedCashRisk: Number(e.target.value) } })}
            />
          </label>
          <label className="block">
            <span className={labelCls}>Fixed Qty</span>
            <input
              type="number"
              step="0.01"
              className={inputCls}
              value={strategy.risk.fixedQty}
              onChange={(e) => onChange({ ...strategy, risk: { ...strategy.risk, fixedQty: Number(e.target.value) } })}
            />
          </label>
          <label className="block">
            <span className={labelCls}>Vol Target %</span>
            <input
              type="number"
              step="0.1"
              className={inputCls}
              value={strategy.risk.volatilityTargetPct}
              onChange={(e) => onChange({ ...strategy, risk: { ...strategy.risk, volatilityTargetPct: Number(e.target.value) } })}
            />
          </label>
          <label className="block">
            <span className={labelCls}>Max Pos Exposure %</span>
            <input
              type="number"
              className={inputCls}
              value={strategy.risk.maxPositionExposurePct}
              onChange={(e) => onChange({ ...strategy, risk: { ...strategy.risk, maxPositionExposurePct: Number(e.target.value) } })}
            />
          </label>
          <label className="block">
            <span className={labelCls}>Max Portfolio Exp %</span>
            <input
              type="number"
              className={inputCls}
              value={strategy.risk.maxPortfolioExposurePct}
              onChange={(e) => onChange({ ...strategy, risk: { ...strategy.risk, maxPortfolioExposurePct: Number(e.target.value) } })}
            />
          </label>
          <label className="block">
            <span className={labelCls}>Max Concurrent Pos</span>
            <input
              type="number"
              min={1}
              max={20}
              className={inputCls}
              value={strategy.risk.maxConcurrentPositions}
              onChange={(e) =>
                onChange({ ...strategy, risk: { ...strategy.risk, maxConcurrentPositions: Math.max(1, Number(e.target.value) || 1) } })
              }
            />
          </label>
          <label className="block">
            <span className={labelCls}>Leverage</span>
            <input
              type="number"
              min={1}
              max={125}
              step="0.5"
              className={inputCls}
              value={strategy.risk.leverage}
              onChange={(e) =>
                onChange({ ...strategy, risk: { ...strategy.risk, leverage: Math.max(1, Number(e.target.value) || 1) } })
              }
            />
          </label>
          <label className="block">
            <span className={labelCls}>Max Daily Loss %</span>
            <input
              type="number"
              placeholder="Off"
              className={inputCls}
              value={strategy.risk.maxDailyLossPct ?? ''}
              onChange={(e) =>
                onChange({
                  ...strategy,
                  risk: { ...strategy.risk, maxDailyLossPct: e.target.value ? Number(e.target.value) : null },
                })
              }
            />
          </label>
          <label className="block">
            <span className={labelCls}>Circuit Breaker DD %</span>
            <input
              type="number"
              placeholder="Off"
              className={inputCls}
              value={strategy.risk.maxDrawdownPct ?? ''}
              onChange={(e) =>
                onChange({
                  ...strategy,
                  risk: { ...strategy.risk, maxDrawdownPct: e.target.value ? Number(e.target.value) : null },
                })
              }
            />
          </label>
          <label className="col-span-2 flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={strategy.risk.allowPyramiding}
              onChange={(e) => onChange({ ...strategy, risk: { ...strategy.risk, allowPyramiding: e.target.checked } })}
            />
            Allow pyramiding into same-direction open position
          </label>
        </div>
      )}

      {section === 'filters' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-3 space-y-2">
            <label className="flex items-center gap-2 text-xs font-mono font-semibold text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={strategy.sessionFilter.enabled}
                onChange={(e) =>
                  onChange({ ...strategy, sessionFilter: { ...strategy.sessionFilter, enabled: e.target.checked } })
                }
              />
              UTC Time & Session Filter
            </label>
            <div className="flex flex-wrap gap-1.5">
              {SESSIONS.map((ses) => {
                const active = strategy.sessionFilter.allowedSessions.includes(ses);
                return (
                  <button
                    key={ses}
                    type="button"
                    onClick={() => {
                      const next = active
                        ? strategy.sessionFilter.allowedSessions.filter((x) => x !== ses)
                        : [...strategy.sessionFilter.allowedSessions, ses];
                      onChange({ ...strategy, sessionFilter: { ...strategy.sessionFilter, allowedSessions: next } });
                    }}
                    className={`rounded border-0 px-2 py-0.5 text-[11px] font-mono uppercase ${
                      active
                        ? 'bg-[#2EC4B6]/20 text-[#2EC4B6] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                        : 'bg-white/[0.04] text-slate-400 hover:bg-white/[0.08]'
                    }`}
                  >
                    {ses.replace('_', ' ')}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap gap-1">
              {DAYS.map(({ d, label }) => {
                const active = strategy.sessionFilter.allowedDaysUtc.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      const next = active
                        ? strategy.sessionFilter.allowedDaysUtc.filter((x) => x !== d)
                        : [...strategy.sessionFilter.allowedDaysUtc, d];
                      onChange({ ...strategy, sessionFilter: { ...strategy.sessionFilter, allowedDaysUtc: next } });
                    }}
                    className={`rounded border-0 px-2 py-0.5 text-[11px] font-mono ${
                      active
                        ? 'bg-[#2563EB]/25 text-blue-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                        : 'bg-white/[0.04] text-slate-400 hover:bg-white/[0.08]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className={labelCls}>Start Hour UTC</span>
                <input
                  type="number"
                  min={0}
                  max={23}
                  className={inputCls}
                  value={strategy.sessionFilter.startHourUtc}
                  onChange={(e) =>
                    onChange({
                      ...strategy,
                      sessionFilter: { ...strategy.sessionFilter, startHourUtc: Number(e.target.value) || 0 },
                    })
                  }
                />
              </label>
              <label className="block">
                <span className={labelCls}>End Hour UTC (0=all)</span>
                <input
                  type="number"
                  min={0}
                  max={23}
                  className={inputCls}
                  value={strategy.sessionFilter.endHourUtc}
                  onChange={(e) =>
                    onChange({
                      ...strategy,
                      sessionFilter: { ...strategy.sessionFilter, endHourUtc: Number(e.target.value) || 0 },
                    })
                  }
                />
              </label>
            </div>
          </div>

          <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-3 space-y-2">
            <label className="flex items-center gap-2 text-xs font-mono font-semibold text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={strategy.regimeFilter.enabled}
                onChange={(e) =>
                  onChange({ ...strategy, regimeFilter: { ...strategy.regimeFilter, enabled: e.target.checked } })
                }
              />
              Causal Market Regime Filter
            </label>
            <div className="flex flex-wrap gap-1.5">
              {REGIMES.map((rg) => {
                const active = strategy.regimeFilter.allowedRegimes.includes(rg);
                return (
                  <button
                    key={rg}
                    type="button"
                    onClick={() => {
                      const next = active
                        ? strategy.regimeFilter.allowedRegimes.filter((x) => x !== rg)
                        : [...strategy.regimeFilter.allowedRegimes, rg];
                      onChange({ ...strategy, regimeFilter: { ...strategy.regimeFilter, allowedRegimes: next } });
                    }}
                    className={`rounded border-0 px-2 py-0.5 text-[11px] font-mono uppercase ${
                      active
                        ? 'bg-amber-500/20 text-amber-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                        : 'bg-white/[0.04] text-slate-400 hover:bg-white/[0.08]'
                    }`}
                  >
                    {rg.replace('_', ' ')}
                  </button>
                );
              })}
            </div>
            <p className="text-[11.5px] text-slate-400">
              Regimes are classified causally on each closed bar from Kaufman efficiency ratio and trailing ATR ratio relative to prior bars.
            </p>
          </div>
        </div>
      )}

      {section === 'params' && (
        <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-mono font-semibold text-slate-200">
              Optimizable Strategy Parameters
            </span>
            <button
              type="button"
              onClick={() => {
                const idx = strategy.parameters.length + 1;
                onChange({
                  ...strategy,
                  parameters: [
                    ...strategy.parameters,
                    { id: `p${idx}`, label: `Param ${idx}`, type: 'int', value: 14, min: 5, max: 50, step: 5 },
                  ],
                });
              }}
              className="flex items-center gap-1 rounded border-0 bg-white/[0.05] px-2 py-0.5 text-[11px] text-slate-200 hover:bg-white/[0.09] hover:text-[#2EC4B6]"
            >
              <Plus className="h-3 w-3" /> Add Parameter
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[11px] font-mono">
              <thead className="text-slate-500 border-b border-white/[0.08]">
                <tr>
                  <th className="py-1 pr-2">ID</th>
                  <th className="py-1 pr-2">Label</th>
                  <th className="py-1 pr-2">Type</th>
                  <th className="py-1 pr-2">Default</th>
                  <th className="py-1 pr-2">Min</th>
                  <th className="py-1 pr-2">Max</th>
                  <th className="py-1 pr-2">Step</th>
                  <th className="py-1" />
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {(() => {
                  const rowIds = paramRowKeysRef.current;
                  while (rowIds.length < strategy.parameters.length) {
                    paramKeySeqRef.current += 1;
                    rowIds.push(`param_row_${paramKeySeqRef.current}`);
                  }
                  if (rowIds.length > strategy.parameters.length) {
                    rowIds.length = strategy.parameters.length;
                  }
                  return strategy.parameters.map((p, idx) => (
                    <tr key={rowIds[idx]}>
                    <td className="py-1 pr-2">
                      <input
                        className="w-24 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-1.5 py-0.5 text-slate-200 focus:outline-none"
                        value={p.id}
                        onChange={(e) => updateParam(idx, { id: e.target.value.replace(/\s+/g, '') })}
                      />
                    </td>
                    <td className="py-1 pr-2">
                      <input
                        className="w-32 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-1.5 py-0.5 text-slate-200 focus:outline-none"
                        value={p.label}
                        onChange={(e) => updateParam(idx, { label: e.target.value })}
                      />
                    </td>
                    <td className="py-1 pr-2">
                      <select
                        className="rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-1 py-0.5 text-slate-200 focus:outline-none"
                        value={p.type}
                        onChange={(e) => updateParam(idx, { type: e.target.value as 'int' | 'float' })}
                      >
                        <option value="int">int</option>
                        <option value="float">float</option>
                      </select>
                    </td>
                    <td className="py-1 pr-2">
                      <input
                        type="number"
                        step="any"
                        className="w-16 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-1 py-0.5 text-slate-200 focus:outline-none"
                        value={p.value}
                        onChange={(e) => updateParam(idx, { value: Number(e.target.value) })}
                      />
                    </td>
                    <td className="py-1 pr-2">
                      <input
                        type="number"
                        step="any"
                        className="w-16 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-1 py-0.5 text-slate-200 focus:outline-none"
                        value={p.min}
                        onChange={(e) => updateParam(idx, { min: Number(e.target.value) })}
                      />
                    </td>
                    <td className="py-1 pr-2">
                      <input
                        type="number"
                        step="any"
                        className="w-16 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-1 py-0.5 text-slate-200 focus:outline-none"
                        value={p.max}
                        onChange={(e) => updateParam(idx, { max: Number(e.target.value) })}
                      />
                    </td>
                    <td className="py-1 pr-2">
                      <input
                        type="number"
                        step="any"
                        className="w-16 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-1 py-0.5 text-slate-200 focus:outline-none"
                        value={p.step}
                        onChange={(e) => updateParam(idx, { step: Number(e.target.value) })}
                      />
                    </td>
                    <td className="py-1">
                      <button
                        type="button"
                        onClick={() =>
                          onChange({ ...strategy, parameters: strategy.parameters.filter((_, i) => i !== idx) })
                        }
                        className="text-slate-500 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                  ));
                })()}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
