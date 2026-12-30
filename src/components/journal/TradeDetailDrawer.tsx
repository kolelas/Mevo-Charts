import React, { useMemo, useRef, useState } from 'react';
import {
  appendTradeRevision,
  CLASSIFICATION_LABELS,
  createFillLeg,
  formatDurationCompact,
  recalculateTradeMetrics,
  type JournalAnnotationFields,
  type JournalTradeRecord,
  type TradeClassification,
  type TradeDirection,
  type TradeFillLeg,
  type TradeLifecycleStatus,
} from '../../engine/journal';
import type { MarketType, Timeframe } from '../../types/mevo';

interface TradeDetailDrawerProps {
  trade: JournalTradeRecord | null;
  onClose: () => void;
  onSave: (updated: JournalTradeRecord) => void;
  onDelete: (id: string) => void;
  onJumpToReplay?: (timestampMs: number, symbol: string, timeframe: Timeframe) => void;
  onCaptureSnapshot?: () => string | null;
  onAskAiDraft?: (trade: JournalTradeRecord) => void;
}

function toDatetimeLocal(tsMs?: number): string {
  if (!tsMs || !Number.isFinite(tsMs)) return '';
  const d = new Date(tsMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

function fromDatetimeLocalUtc(val: string): number | undefined {
  if (!val) return undefined;
  const parsed = Date.parse(`${val}:00Z`);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export const TradeDetailDrawer: React.FC<TradeDetailDrawerProps> = ({
  trade,
  onClose,
  onSave,
  onDelete,
  onJumpToReplay,
  onCaptureSnapshot,
  onAskAiDraft,
}) => {
  const [draft, setDraft] = useState<JournalTradeRecord | null>(() =>
    trade ? JSON.parse(JSON.stringify(trade)) : null
  );
  const [tagsText, setTagsText] = useState(() => (trade ? trade.tags.join(', ') : ''));
  const [newLegSide, setNewLegSide] = useState<'entry' | 'exit'>('exit');
  const [newLegPx, setNewLegPx] = useState('');
  const [newLegQty, setNewLegQty] = useState('');
  const [newLegFee, setNewLegFee] = useState('0');
  const [newLegNote, setNewLegNote] = useState('');
  const [revisionNote, setRevisionNote] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [snapshotMsg, setSnapshotMsg] = useState<string | null>(null);
  const imgInputRef = useRef<HTMLInputElement>(null);

  const computed = useMemo(() => (draft ? recalculateTradeMetrics(draft) : null), [draft]);

  if (!trade || !draft || !computed) return null;

  const updateField = <K extends keyof JournalTradeRecord>(key: K, value: JournalTradeRecord[K]) => {
    setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
  };

  const updateAnnotation = <K extends keyof JournalAnnotationFields>(
    key: K,
    value: JournalAnnotationFields[K]
  ) => {
    setDraft((prev) =>
      prev ? { ...prev, annotations: { ...prev.annotations, [key]: value } } : prev
    );
  };

  const addFillLeg = () => {
    const px = Number(newLegPx);
    const qty = Number(newLegQty);
    const fee = Number(newLegFee) || 0;
    if (!Number.isFinite(px) || px <= 0 || !Number.isFinite(qty) || qty <= 0) return;
    const leg: TradeFillLeg = createFillLeg({
      side: newLegSide,
      timestampMs: Date.now(),
      price: px,
      quantity: qty,
      fee,
      note: newLegNote.trim() || undefined,
    });
    const nextFills = [...(draft.fills || []), leg];
    setDraft((prev) =>
      prev ? recalculateTradeMetrics({ ...prev, fills: nextFills }) : prev
    );
    setNewLegPx('');
    setNewLegQty('');
    setNewLegFee('0');
    setNewLegNote('');
  };

  const removeFillLeg = (legId: string) => {
    const nextFills = (draft.fills || []).filter((f) => f.id !== legId);
    setDraft((prev) =>
      prev ? recalculateTradeMetrics({ ...prev, fills: nextFills }) : prev
    );
  };

  const handleCaptureChart = () => {
    if (!onCaptureSnapshot) return;
    const url = onCaptureSnapshot();
    if (!url) {
      setSnapshotMsg('Active chart canvas unavailable.');
      return;
    }
    updateAnnotation('chartSnapshotDataUrl', url);
    setSnapshotMsg('Chart snapshot attached.');
  };

  const handleUploadImage = (file: File) => {
    if (file.size > 1_200_000) {
      setSnapshotMsg('Image too large (max ~1.2 MB to protect browser storage quota).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        updateAnnotation('chartSnapshotDataUrl', reader.result);
        setSnapshotMsg(`Attached ${file.name}`);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSave = () => {
    const parsedTags = tagsText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const history = appendTradeRevision(
      trade,
      revisionNote.trim() || `Updated ${draft.symbol} (${draft.status})`
    );
    const finalRecord = recalculateTradeMetrics({
      ...draft,
      tags: parsedTags,
      revisionHistory: history,
      updatedAt: new Date().toISOString(),
    });
    onSave(finalRecord);
  };

  return (
    /* biome-ignore lint/a11y/noStaticElementInteractions: drawer backdrop dismisses panel when clicking outside content */
    <div
      role="presentation"
      className="fixed inset-0 z-[60] flex justify-end bg-[#04060C]/55 backdrop-blur-md"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl h-full flex flex-col bg-[#090B15]/84 backdrop-blur-2xl border-l border-white/[0.04] shadow-[inset_1px_0_0_rgba(255,255,255,0.06),-20px_0_64px_rgba(0,0,0,0.82)] text-slate-200 overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 border-b border-white/[0.04] bg-white/[0.035] flex items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="mono font-bold text-[15px] text-white">{computed.symbol}</span>
              <span
                className={`mono text-[11px] font-semibold px-2 py-0.5 rounded uppercase ${
                  computed.direction === 'long'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-rose-500/20 text-rose-300'
                }`}
              >
                {computed.direction}
              </span>
              <span className="mono text-[11px] px-2 py-0.5 rounded bg-purple-500/15 text-purple-200">
                {CLASSIFICATION_LABELS[computed.classification]}
              </span>
              <span className="mono text-[11px] px-2 py-0.5 rounded bg-white/[0.06] text-slate-300 uppercase">
                {computed.status}
              </span>
            </div>
            <div className="mono tabular-nums text-[11px] text-slate-400 mt-1">
              ID: {computed.id} · Hold: {formatDurationCompact(computed.holdingTimeMs)} · Revisions: {draft.revisionHistory.length}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {onJumpToReplay && (
              <button
                type="button"
                onClick={() => onJumpToReplay(computed.entryTimestampMs, computed.symbol, computed.timeframe)}
                className="px-2.5 py-1 rounded bg-amber-500/18 hover:bg-amber-500/28 border-0 text-amber-200 text-[12px] font-medium"
              >
                Replay Bar
              </button>
            )}
            {onAskAiDraft && (
              <button
                type="button"
                onClick={() => onAskAiDraft(computed)}
                className="px-2.5 py-1 rounded bg-purple-500/18 hover:bg-purple-500/28 border-0 text-purple-200 text-[12px] font-medium"
              >
                ✦ Draft Review
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-2 py-1 text-slate-400 hover:text-white text-base"
            >
              ×
            </button>
          </div>
        </div>

        {/* Live Calculated Metrics Strip */}
        <div className="grid grid-cols-5 divide-x divide-white/[0.07] border-b border-white/[0.08] bg-[#0A0B10] px-2 py-2.5 text-center">
          <div>
            <div className="text-[11px] text-slate-400 uppercase tracking-wider">Net Realized</div>
            <div className={`mono tabular-nums text-[15px] font-bold mt-0.5 ${computed.realizedPnl >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
              {computed.realizedPnl >= 0 ? '+' : ''}${computed.realizedPnl.toFixed(2)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400 uppercase tracking-wider">Avg Entry</div>
            <div className="mono tabular-nums text-[15px] font-semibold text-slate-200 mt-0.5">{computed.entryPrice.toPrecision(6)}</div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400 uppercase tracking-wider">Remaining</div>
            <div className="mono tabular-nums text-[15px] font-semibold text-slate-200 mt-0.5">{computed.remainingSize.toFixed(4)}</div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400 uppercase tracking-wider">Planned R:R</div>
            <div className="mono tabular-nums text-[15px] font-semibold text-amber-200 mt-0.5">
              {computed.plannedRR != null ? `${computed.plannedRR.toFixed(2)}R` : '—'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400 uppercase tracking-wider">Realized R</div>
            <div className={`mono tabular-nums text-[15px] font-bold mt-0.5 ${(computed.realizedRMultiple ?? 0) >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
              {computed.realizedRMultiple != null ? `${computed.realizedRMultiple.toFixed(2)}R` : '—'}
            </div>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-[12.5px]">
          {computed.classification === 'hypothetical_replay' && (
            <div className="px-3 py-2 rounded bg-amber-500/12 border-0 shadow-[inset_0_1px_0_rgba(251,191,36,0.28)] text-amber-200 text-[12px]">
              Hypothetical Replay record — strictly excluded from live/actual performance claims.
            </div>
          )}

          {/* Core Identification */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400 uppercase tracking-wider block">Classification</span>
              <select
                value={draft.classification}
                onChange={(e) => updateField('classification', e.target.value as TradeClassification)}
                className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px]"
              >
                <option value="hypothetical_replay">Hypothetical Replay</option>
                <option value="manual_historical">Manual Historical</option>
                <option value="actual_imported">Actual Imported</option>
                <option value="research_observation">Research Observation</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400 uppercase tracking-wider block">Lifecycle</span>
              <select
                value={draft.status}
                onChange={(e) => updateField('status', e.target.value as TradeLifecycleStatus)}
                className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px]"
              >
                <option value="planned">Planned</option>
                <option value="open">Open</option>
                <option value="partially_closed">Partially Closed</option>
                <option value="closed">Closed</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400 uppercase tracking-wider block">Direction</span>
              <select
                value={draft.direction}
                onChange={(e) => updateField('direction', e.target.value as TradeDirection)}
                className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px]"
              >
                <option value="long">Long</option>
                <option value="short">Short</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400 uppercase tracking-wider block">Market</span>
              <select
                value={draft.marketType}
                onChange={(e) => updateField('marketType', e.target.value as MarketType)}
                className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px]"
              >
                <option value="spot">SPOT</option>
                <option value="usdm">USD-M</option>
                <option value="coinm">COIN-M</option>
                <option value="synthetic">DEMO</option>
                <option value="csv">CSV</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400 uppercase tracking-wider block">Symbol</span>
              <input
                value={draft.symbol}
                onChange={(e) => updateField('symbol', e.target.value.toUpperCase())}
                className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none mono text-[12px]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400 uppercase tracking-wider block">Timeframe</span>
              <select
                value={draft.timeframe}
                onChange={(e) => updateField('timeframe', e.target.value as Timeframe)}
                className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none mono text-[12px]"
              >
                {(['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'] as Timeframe[]).map((tf) => (
                  <option key={tf} value={tf}>{tf}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400 uppercase tracking-wider block">Entry Time (UTC)</span>
              <input
                type="datetime-local"
                value={toDatetimeLocal(draft.entryTimestampMs)}
                onChange={(e) => {
                  const ts = fromDatetimeLocalUtc(e.target.value);
                  if (ts) updateField('entryTimestampMs', ts);
                }}
                className="w-full px-2 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none mono tabular-nums text-[11.5px]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400 uppercase tracking-wider block">Exit Time (UTC)</span>
              <input
                type="datetime-local"
                value={toDatetimeLocal(draft.exitTimestampMs)}
                onChange={(e) => updateField('exitTimestampMs', fromDatetimeLocalUtc(e.target.value))}
                className="w-full px-2 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none mono tabular-nums text-[11.5px]"
              />
            </label>
          </div>

          {/* Pricing, Risk & Strategy */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400 uppercase tracking-wider block">Entry Price</span>
              <input
                type="number"
                step="any"
                value={draft.entryPrice}
                onChange={(e) => updateField('entryPrice', Number(e.target.value) || 0)}
                className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none mono tabular-nums text-[12px]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400 uppercase tracking-wider block">Exit Price</span>
              <input
                type="number"
                step="any"
                value={draft.exitPrice ?? ''}
                onChange={(e) =>
                  updateField('exitPrice', e.target.value === '' ? undefined : Number(e.target.value))
                }
                className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none mono tabular-nums text-[12px]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400 uppercase tracking-wider block">Stop Loss</span>
              <input
                type="number"
                step="any"
                value={draft.stopLoss ?? ''}
                onChange={(e) =>
                  updateField('stopLoss', e.target.value === '' ? undefined : Number(e.target.value))
                }
                className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none mono tabular-nums text-[12px]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400 uppercase tracking-wider block">Take Profit</span>
              <input
                type="number"
                step="any"
                value={draft.takeProfit ?? ''}
                onChange={(e) =>
                  updateField('takeProfit', e.target.value === '' ? undefined : Number(e.target.value))
                }
                className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none mono tabular-nums text-[12px]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400 uppercase tracking-wider block">Position Size</span>
              <input
                type="number"
                step="any"
                value={draft.positionSize}
                onChange={(e) => updateField('positionSize', Number(e.target.value) || 0)}
                className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none mono tabular-nums text-[12px]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400 uppercase tracking-wider block">Fees ($)</span>
              <input
                type="number"
                step="any"
                value={draft.fees}
                onChange={(e) => updateField('fees', Number(e.target.value) || 0)}
                className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none mono tabular-nums text-[12px]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400 uppercase tracking-wider block">Funding ($)</span>
              <input
                type="number"
                step="any"
                value={draft.fundingCost}
                onChange={(e) => updateField('fundingCost', Number(e.target.value) || 0)}
                className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none mono tabular-nums text-[12px]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400 uppercase tracking-wider block">Exchange</span>
              <input
                value={draft.exchange}
                onChange={(e) => updateField('exchange', e.target.value)}
                className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px]"
              />
            </label>
          </div>

          {/* Classification / Metadata */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400 uppercase tracking-wider block">Strategy</span>
              <input
                value={draft.strategyName}
                onChange={(e) => updateField('strategyName', e.target.value)}
                placeholder="e.g. VWAP Reclaim"
                className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400 uppercase tracking-wider block">Setup Category</span>
              <input
                value={draft.setupCategory}
                onChange={(e) => updateField('setupCategory', e.target.value)}
                placeholder="e.g. Pullback / Breakout"
                className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400 uppercase tracking-wider block">Market Regime</span>
              <input
                value={draft.marketRegime}
                onChange={(e) => updateField('marketRegime', e.target.value)}
                placeholder="e.g. Trending High Vol"
                className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px]"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] text-slate-400 uppercase tracking-wider block">Tags (comma-separated)</span>
            <input
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="fomc, liquidity-sweep, a-plus, rule-break"
              className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px]"
            />
          </label>

          {/* Partial Entry / Exit Fill Legs */}
          <div className="border-t border-white/[0.08] pt-3 space-y-2.5">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="text-[11.5px] font-semibold uppercase tracking-wider text-amber-200">
                Execution Legs / Partial Exits ({draft.fills.length})
              </span>
              <span className="text-[11px] text-slate-400">
                When legs exist, entry/exit prices, remaining qty &amp; realized PnL recalculate automatically.
              </span>
            </div>
            {draft.fills.length > 0 && (
              <div className="divide-y divide-white/[0.05] rounded bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                {draft.fills.map((leg) => (
                  <div key={leg.id} className="px-3 py-2 flex items-center justify-between mono tabular-nums text-[12px] gap-2">
                    <span className={leg.side === 'entry' ? 'text-emerald-300 font-semibold uppercase' : 'text-amber-300 font-semibold uppercase'}>
                      {leg.side}
                    </span>
                    <span>{leg.quantity} @ {leg.price}</span>
                    <span className="text-slate-400">fee ${leg.fee.toFixed(2)}</span>
                    <span className="text-slate-400 truncate flex-1">{leg.note || new Date(leg.timestampMs).toISOString().slice(0, 16).replace('T', ' ')}</span>
                    <button
                      type="button"
                      onClick={() => removeFillLeg(leg.id)}
                      className="text-rose-300 hover:text-rose-200 px-1.5"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="grid grid-cols-6 gap-2">
              <select
                value={newLegSide}
                onChange={(e) => setNewLegSide(e.target.value as 'entry' | 'exit')}
                className="px-2 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px]"
              >
                <option value="entry">Entry</option>
                <option value="exit">Exit</option>
              </select>
              <input
                type="number"
                step="any"
                value={newLegPx}
                onChange={(e) => setNewLegPx(e.target.value)}
                placeholder="Price"
                className="px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none mono tabular-nums text-[12px]"
              />
              <input
                type="number"
                step="any"
                value={newLegQty}
                onChange={(e) => setNewLegQty(e.target.value)}
                placeholder="Qty"
                className="px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none mono tabular-nums text-[12px]"
              />
              <input
                type="number"
                step="any"
                value={newLegFee}
                onChange={(e) => setNewLegFee(e.target.value)}
                placeholder="Fee"
                className="px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none mono tabular-nums text-[12px]"
              />
              <input
                value={newLegNote}
                onChange={(e) => setNewLegNote(e.target.value)}
                placeholder="Note"
                className="px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px]"
              />
              <button
                type="button"
                onClick={addFillLeg}
                className="px-2.5 py-1.5 rounded bg-emerald-500/22 hover:bg-emerald-500/32 border-0 text-emerald-200 text-[12px] font-semibold"
              >
                + Leg
              </button>
            </div>
          </div>

          {/* Structured Annotations */}
          <div className="border-t border-white/[0.08] pt-3 space-y-2.5">
            <span className="text-[11.5px] font-semibold uppercase tracking-wider text-purple-200 block">
              Structured Research Annotations
            </span>
            {(
              [
                ['preTradeThesis', 'Pre-Trade Thesis'],
                ['entryReasoning', 'Entry Reasoning'],
                ['riskAssessment', 'Risk Assessment'],
                ['exitReasoning', 'Exit Reasoning'],
                ['postTradeReview', 'Post-Trade Review'],
                ['lessonsLearned', 'Lessons Learned'],
                ['mistakesAndRuleViolations', 'Mistakes & Rule Violations'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="block space-y-1">
                <span className="text-[11px] text-slate-400 uppercase tracking-wider block">{label}</span>
                <textarea
                  rows={2}
                  value={draft.annotations[key]}
                  onChange={(e) => updateAnnotation(key, e.target.value)}
                  className="w-full px-3 py-2 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12.5px] leading-relaxed resize-y"
                />
              </label>
            ))}
          </div>

          {/* Chart Snapshot Attachment */}
          <div className="border-t border-white/[0.08] pt-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px] font-semibold uppercase tracking-wider text-slate-300">
                Chart Snapshot Attachment
              </span>
              <div className="flex items-center gap-2">
                {onCaptureSnapshot && (
                  <button
                    type="button"
                    onClick={handleCaptureChart}
                    className="px-2.5 py-1 rounded bg-purple-500/18 hover:bg-purple-500/28 border-0 text-purple-200 text-[11.5px]"
                  >
                    Capture Active Chart
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => imgInputRef.current?.click()}
                  className="px-2.5 py-1 rounded bg-white/[0.06] hover:bg-white/[0.12] border-0 text-[11.5px]"
                >
                  Upload Image
                </button>
                <input
                  ref={imgInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleUploadImage(f);
                    e.target.value = '';
                  }}
                />
              </div>
            </div>
            {snapshotMsg && <div className="text-[11.5px] text-amber-300">{snapshotMsg}</div>}
            {draft.annotations.chartSnapshotDataUrl && (
              <div className="relative rounded overflow-hidden bg-black">
                <img
                  src={draft.annotations.chartSnapshotDataUrl}
                  alt="Attached trade chart snapshot"
                  className="w-full max-h-56 object-contain"
                />
                <button
                  type="button"
                  onClick={() => updateAnnotation('chartSnapshotDataUrl', undefined)}
                  className="absolute top-1.5 right-1.5 px-2.5 py-1 rounded bg-black/80 text-rose-300 text-[11.5px] border-0"
                >
                  Remove
                </button>
              </div>
            )}
          </div>

          {/* Immutable Revision Audit History */}
          <div className="border-t border-white/[0.08] pt-3">
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              className="text-[11.5px] font-semibold text-slate-400 hover:text-slate-200 uppercase tracking-wider"
            >
              {showHistory ? '▾' : '▸'} Revision Audit Trail ({draft.revisionHistory.length})
            </button>
            {showHistory && (
              <div className="mt-2 space-y-1.5 max-h-40 overflow-y-auto">
                {draft.revisionHistory.length === 0 ? (
                  <div className="text-[11.5px] text-slate-500">No prior revisions recorded.</div>
                ) : (
                  draft.revisionHistory.map((rev) => (
                    <div key={`${rev.timestamp}_${rev.summary}`} className="px-3 py-2 rounded bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] text-[11px] mono tabular-nums">
                      <div className="text-purple-200">{rev.timestamp.slice(0, 19).replace('T', ' ')} UTC — {rev.summary}</div>
                      <div className="text-slate-400 mt-0.5">
                        prev: {rev.previous.status} | entry {rev.previous.entryPrice} | exit {rev.previous.exitPrice ?? '—'} | qty {rev.previous.positionSize} | pnl ${rev.previous.realizedPnl.toFixed(2)}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer Save Bar */}
        <div className="px-4 py-3 border-t border-white/[0.08] bg-[#0C0D13] flex items-center gap-2">
          <input
            value={revisionNote}
            onChange={(e) => setRevisionNote(e.target.value)}
            placeholder="Revision reason (optional audit note)…"
            className="flex-1 px-3 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px]"
          />
          <button
            type="button"
            onClick={() => onDelete(trade.id)}
            className="px-3 py-1.5 rounded bg-rose-500/18 hover:bg-rose-500/28 border-0 text-rose-200 text-[12px] font-medium"
          >
            Delete
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="px-4 py-1.5 rounded bg-emerald-500/28 hover:bg-emerald-500/38 border-0 text-emerald-100 text-[12.5px] font-semibold"
          >
            Save Record
          </button>
        </div>
      </div>
    </div>
  );
};
