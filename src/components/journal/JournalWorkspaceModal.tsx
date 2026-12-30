import React, { useMemo, useRef, useState } from 'react';
import {
  buildResearchComparisonReport,
  CLASSIFICATION_LABELS,
  computeJournalAnalytics,
  createFillLeg,
  DEFAULT_JOURNAL_FILTER,
  estimateJournalStorageBytes,
  exportJournalBackupJson,
  exportJournalTradesCsv,
  filterAndSortJournalTrades,
  formatDurationCompact,
  formatResearchReportMarkdown,
  generateJournalId,
  importJournalBackupJson,
  JOURNAL_SCHEMA_VERSION,
  parseTradesCsv,
  recalculateTradeMetrics,
  type AnalyticsBucket,
  type CsvImportPreview,
  type JournalFilterState,
  type JournalGroupBy,
  type JournalNoteTargetType,
  type JournalSortBy,
  type JournalStandaloneNote,
  type JournalTradeRecord,
  type ResearchComparisonReport,
  type TradeClassification,
} from '../../engine/journal';
import type { ReplaySessionRecord } from '../../engine/replay';
import type { MarketType, Timeframe } from '../../types/mevo';
import { TradeDetailDrawer } from './TradeDetailDrawer';

interface JournalWorkspaceModalProps {
  open: boolean;
  trades: JournalTradeRecord[];
  notes: JournalStandaloneNote[];
  replaySessions: ReplaySessionRecord[];
  activeSymbol: string;
  activeMarket: MarketType;
  activeTimeframe: Timeframe;
  activePrice: number | null;
  activeReplaySessionId: string | null;
  activeReplayTimestampMs: number | null;
  onClose: () => void;
  onUpsertTrade: (trade: JournalTradeRecord) => void;
  onDeleteTrade: (id: string) => void;
  onBulkAddTrades: (newTrades: JournalTradeRecord[], message: string) => void;
  onReplaceAllJournal: (trades: JournalTradeRecord[], notes: JournalStandaloneNote[], message: string) => void;
  onUpsertNote: (note: JournalStandaloneNote) => void;
  onDeleteNote: (id: string) => void;
  onJumpToReplay?: (timestampMs: number, symbol: string, timeframe: Timeframe) => void;
  onCaptureSnapshot?: () => string | null;
  onAskAiDraft?: (prompt: string) => void;
  onToast: (msg: string) => void;
  headerDockActions?: React.ReactNode;
}

const PAGE_SIZE = 50;

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const BucketTable: React.FC<{ title: string; buckets: AnalyticsBucket[] }> = ({ title, buckets }) => (
  <div className="border-t border-white/[0.08] pt-3">
    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-300 mb-2">{title}</div>
    {buckets.length === 0 ? (
      <div className="text-[12px] text-slate-500">No closed trades in this breakdown.</div>
    ) : (
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-[12px] tabular-nums">
          <thead>
            <tr className="border-b border-white/[0.08] text-slate-400 mono text-[11px] uppercase">
              <th className="py-1.5 pr-2 font-medium">Segment</th>
              <th className="py-1.5 pr-2 text-right font-medium">Closed</th>
              <th className="py-1.5 pr-2 text-right font-medium">Win%</th>
              <th className="py-1.5 pr-2 text-right font-medium">PF</th>
              <th className="py-1.5 pr-2 text-right font-medium">Avg R</th>
              <th className="py-1.5 text-right font-medium">Net PnL</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.04]">
            {buckets.slice(0, 12).map((b) => (
              <tr key={b.key} className="hover:bg-white/[0.02]">
                <td className="py-1.5 pr-2 text-slate-200 font-medium">{b.key}</td>
                <td className="py-1.5 pr-2 mono tabular-nums text-right text-slate-300">{b.trades}</td>
                <td className="py-1.5 pr-2 mono tabular-nums text-right text-slate-300">
                  {b.winRatePct != null ? `${b.winRatePct.toFixed(1)}%` : '—'}
                </td>
                <td className="py-1.5 pr-2 mono tabular-nums text-right text-slate-300">
                  {b.profitFactor != null ? b.profitFactor.toFixed(2) : '—'}
                </td>
                <td className="py-1.5 pr-2 mono tabular-nums text-right text-slate-300">
                  {b.avgR != null ? `${b.avgR.toFixed(2)}R` : '—'}
                </td>
                <td className={`py-1.5 mono tabular-nums text-right font-semibold ${b.netPnl >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                  {b.netPnl >= 0 ? '+' : ''}${b.netPnl.toFixed(2)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
  </div>
);

export const JournalWorkspaceModal: React.FC<JournalWorkspaceModalProps> = ({
  open,
  trades,
  notes,
  replaySessions,
  activeSymbol,
  activeMarket,
  activeTimeframe,
  activePrice,
  activeReplaySessionId,
  activeReplayTimestampMs,
  onClose,
  onUpsertTrade,
  onDeleteTrade,
  onBulkAddTrades,
  onReplaceAllJournal,
  onUpsertNote,
  onDeleteNote,
  onJumpToReplay,
  onCaptureSnapshot,
  onAskAiDraft,
  onToast,
  headerDockActions,
}) => {
  const [tab, setTab] = useState<'trades' | 'calendar' | 'analytics' | 'notes' | 'compare'>('trades');
  const [filter, setFilter] = useState<JournalFilterState>(DEFAULT_JOURNAL_FILTER);
  const [page, setPage] = useState(0);
  const [editingTrade, setEditingTrade] = useState<JournalTradeRecord | null>(null);
  const [csvPreview, setCsvPreview] = useState<CsvImportPreview | null>(null);
  const [csvDefaultClass, setCsvDefaultClass] = useState<TradeClassification>('actual_imported');
  const [compareDim, setCompareDim] = useState<ResearchComparisonReport['dimension']>('actual_vs_hypothetical');
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  // Notes form state
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [noteTargetType, setNoteTargetType] = useState<JournalNoteTargetType>('general');
  const [noteTargetRef, setNoteTargetRef] = useState('');
  const [noteTags, setNoteTags] = useState('');
  const [noteSearch, setNoteSearch] = useState('');

  const csvFileRef = useRef<HTMLInputElement>(null);
  const jsonBackupRef = useRef<HTMLInputElement>(null);

  const filteredTrades = useMemo(
    () => filterAndSortJournalTrades(trades, filter),
    [trades, filter]
  );

  // Enforce separation: Analytics exclude research_observation automatically inside computeJournalAnalytics
  const analytics = useMemo(() => computeJournalAnalytics(filteredTrades), [filteredTrades]);

  const replaySessionNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of replaySessions) m.set(s.id, `${s.name} (${s.symbol} ${s.timeframe})`);
    return m;
  }, [replaySessions]);

  const comparisonReport = useMemo(
    () => buildResearchComparisonReport(compareDim, filteredTrades, replaySessionNameMap),
    [compareDim, filteredTrades, replaySessionNameMap]
  );

  const storageInfo = useMemo(() => {
    void trades.length;
    void notes.length;
    return open ? estimateJournalStorageBytes() : { totalBytes: 0, tradesBytes: 0, notesBytes: 0 };
  }, [open, trades.length, notes.length]);

  const totalPages = Math.max(1, Math.ceil(filteredTrades.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageTrades = useMemo(
    () => filteredTrades.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE),
    [filteredTrades, safePage]
  );

  const groupedTrades = useMemo(() => {
    if (filter.groupBy === 'none') return [{ key: 'All Matching Records', items: pageTrades }];
    const map = new Map<string, JournalTradeRecord[]>();
    for (const t of pageTrades) {
      const k =
        filter.groupBy === 'strategy'
          ? t.strategyName || 'Untagged Strategy'
          : filter.groupBy === 'symbol'
            ? t.symbol
            : filter.groupBy === 'marketType'
              ? t.marketType.toUpperCase()
              : t.setupCategory || 'Unspecified Setup';
      const arr = map.get(k) || [];
      arr.push(t);
      map.set(k, arr);
    }
    return Array.from(map.entries()).map(([key, items]) => ({ key, items }));
  }, [pageTrades, filter.groupBy]);

  const filteredNotes = useMemo(() => {
    const q = noteSearch.trim().toLowerCase();
    return notes.filter((n) => {
      if (!q) return true;
      return `${n.title} ${n.body} ${n.targetRef} ${n.tags.join(' ')}`.toLowerCase().includes(q);
    });
  }, [notes, noteSearch]);

  const dayTrades = useMemo(() => {
    if (!selectedDay) return [];
    return filteredTrades.filter(
      (t) => new Date(t.exitTimestampMs || t.entryTimestampMs).toISOString().slice(0, 10) === selectedDay
    );
  }, [filteredTrades, selectedDay]);

  const toggleClassification = (cls: TradeClassification) => {
    setFilter((prev) => {
      const exists = prev.classifications.includes(cls);
      const next = exists
        ? prev.classifications.filter((c) => c !== cls)
        : [...prev.classifications, cls];
      return { ...prev, classifications: next.length ? next : prev.classifications };
    });
    setPage(0);
  };

  const handleCreateNewTrade = () => {
    const now = Date.now();
    const isReplay = activeReplayTimestampMs != null;
    const entryPx = activePrice && activePrice > 0 ? activePrice : 0;
    const newRecord = recalculateTradeMetrics({
      id: generateJournalId('trd'),
      schemaVersion: JOURNAL_SCHEMA_VERSION,
      classification: isReplay ? 'hypothetical_replay' : 'manual_historical',
      status: 'open',
      outcome: 'open',
      symbol: activeSymbol,
      exchange: 'MEVO Manual',
      marketType: activeMarket,
      direction: 'long',
      timeframe: activeTimeframe,
      entryTimestampMs: activeReplayTimestampMs ?? now,
      entryPrice: entryPx,
      positionSize: 1,
      remainingSize: 1,
      fees: 0,
      fundingCost: 0,
      grossPnl: 0,
      realizedPnl: 0,
      strategyName: '',
      setupCategory: '',
      marketRegime: '',
      tags: isReplay ? ['replay'] : [],
      replaySessionId: activeReplaySessionId || undefined,
      fills: entryPx > 0 ? [createFillLeg({ side: 'entry', timestampMs: activeReplayTimestampMs ?? now, price: entryPx, quantity: 1, fee: 0 })] : [],
      annotations: {
        preTradeThesis: '',
        entryReasoning: '',
        riskAssessment: '',
        exitReasoning: '',
        postTradeReview: '',
        lessonsLearned: '',
        mistakesAndRuleViolations: '',
      },
      revisionHistory: [],
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
    });
    setEditingTrade(newRecord);
  };

  const handleCsvFile = async (file: File) => {
    const text = await file.text();
    const preview = parseTradesCsv(text, trades, {
      defaultClassification: csvDefaultClass,
      defaultMarketType: activeMarket,
      defaultTimeframe: activeTimeframe,
    });
    setCsvPreview(preview);
  };

  const handleBackupImport = async (file: File) => {
    const text = await file.text();
    const res = importJournalBackupJson(trades, notes, text);
    if (res.importedTrades > 0 || res.importedNotes > 0) {
      onReplaceAllJournal(
        res.trades,
        res.notes,
        `Restored ${res.importedTrades} trade(s) and ${res.importedNotes} note(s) (${res.skippedDuplicates} duplicates skipped).`
      );
    } else {
      onToast(
        res.errors.length
          ? `Backup import issues: ${res.errors[0]}`
          : `No new records imported (${res.skippedDuplicates} duplicates skipped).`
      );
    }
  };

  const handleAddNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim() && !noteBody.trim()) return;
    const nowIso = new Date().toISOString();
    onUpsertNote({
      id: generateJournalId('note'),
      schemaVersion: JOURNAL_SCHEMA_VERSION,
      targetType: noteTargetType,
      targetRef: noteTargetRef.trim() || (noteTargetType === 'symbol' ? activeSymbol : ''),
      timestampMs: activeReplayTimestampMs ?? Date.now(),
      title: noteTitle.trim() || 'Research Note',
      body: noteBody.trim(),
      category: noteTargetType,
      tags: noteTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    setNoteTitle('');
    setNoteBody('');
    setNoteTargetRef('');
    setNoteTags('');
  };

  // Inline SVG Equity Curve & Drawdown Path Builder
  const equitySvg = useMemo(() => {
    const pts = analytics.equityCurve;
    if (pts.length < 2) return null;
    const width = 620;
    const height = 135;
    const pad = 12;
    const vals = pts.map((p) => p.cumulativePnl);
    const minV = Math.min(0, ...vals);
    const maxV = Math.max(0, ...vals);
    const span = maxV - minV || 1;
    const xOf = (i: number) => pad + (i / (pts.length - 1)) * (width - pad * 2);
    const yOf = (v: number) => height - pad - ((v - minV) / span) * (height - pad * 2);
    const lineD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(p.cumulativePnl).toFixed(1)}`).join(' ');
    const zeroY = yOf(0);
    const ddVals = pts.map((p) => p.drawdown);
    const minDd = Math.min(0, ...ddVals) || -1;
    const ddD = pts
      .map((p, i) => {
        const y = 6 + (Math.abs(p.drawdown) / Math.abs(minDd)) * 46;
        return `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    return { width, height, lineD, zeroY, ddD, lastVal: vals[vals.length - 1], minDd };
  }, [analytics.equityCurve]);

  if (!open) return null;

  return (
    /* biome-ignore lint/a11y/noStaticElementInteractions: modal backdrop dismisses dialog when clicking outside panel */
    <div
      role="presentation"
      className="mevo-module-overlay fixed inset-0 z-50 flex items-center justify-center bg-[#04060C]/58 backdrop-blur-md p-3"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[1320px] h-[90vh] flex flex-col rounded-xl bg-[#090B15]/82 backdrop-blur-2xl border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_28px_90px_rgba(0,0,0,0.85),0_0_50px_rgba(124,58,237,0.12)] overflow-hidden text-slate-200">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-white/[0.1] bg-white/[0.035]">
          <div className="flex items-center gap-3">
            <div>
              <div className="flex items-center gap-2.5">
                <h2 className="font-semibold text-[16px] tracking-tight text-emerald-300">
                  Trading Journal &amp; Research Lab
                </h2>
                <span className="mono tabular-nums text-[11px] px-2 py-0.5 rounded bg-white/[0.06] text-slate-300">
                  {trades.length} records · {(storageInfo.totalBytes / 1024).toFixed(1)} KB
                </span>
              </div>
              <p className="text-[12px] text-slate-400 mt-0.5">
                Actual imported, manual historical, hypothetical replay, and research observations remain strictly classified.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCreateNewTrade}
              className="px-3 py-1.5 rounded bg-emerald-500/22 hover:bg-emerald-500/32 border-0 text-emerald-200 text-[12px] font-medium"
            >
              + New Trade
            </button>
            <button
              type="button"
              onClick={() => csvFileRef.current?.click()}
              className="px-3 py-1.5 rounded bg-amber-500/18 hover:bg-amber-500/28 border-0 text-amber-200 text-[12px] font-medium"
            >
              Import CSV
            </button>
            <input
              ref={csvFileRef}
              type="file"
              accept=".csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleCsvFile(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() =>
                downloadFile(
                  `mevo-journal-${new Date().toISOString().slice(0, 10)}.csv`,
                  exportJournalTradesCsv(filteredTrades),
                  'text/csv'
                )
              }
              className="px-2.5 py-1.5 rounded bg-white/[0.05] hover:bg-white/[0.11] border-0 text-[12px] font-medium"
            >
              Export CSV
            </button>
            <button
              type="button"
              onClick={() =>
                downloadFile(
                  `mevo-journal-backup-${new Date().toISOString().slice(0, 10)}.json`,
                  exportJournalBackupJson(trades, notes),
                  'application/json'
                )
              }
              className="px-2.5 py-1.5 rounded bg-white/[0.05] hover:bg-white/[0.11] border-0 text-[12px] font-medium"
            >
              Backup JSON
            </button>
            <button
              type="button"
              onClick={() => jsonBackupRef.current?.click()}
              className="px-2.5 py-1.5 rounded bg-purple-500/18 hover:bg-purple-500/28 border-0 text-purple-200 text-[12px] font-medium"
            >
              Restore JSON
            </button>
            <input
              ref={jsonBackupRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleBackupImport(f);
                e.target.value = '';
              }}
            />
            {headerDockActions}
            <button
              type="button"
              onClick={onClose}
              className="px-2.5 py-1 text-slate-400 hover:text-white text-base"
            >
              ×
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-1 px-4 pt-2 border-b border-white/[0.08] bg-[#0A0B10]">
          {(
            [
              ['trades', `Trades (${filteredTrades.length})`],
              ['calendar', 'Calendar Heatmap'],
              ['analytics', 'Analytics & Curves'],
              ['notes', `Notes (${notes.length})`],
              ['compare', 'Research Compare'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-2 text-[12.5px] font-medium border-b-2 transition-colors ${
                tab === id
                  ? 'border-emerald-400 text-emerald-200'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Classification Warning Banner */}
        {analytics.isMixedActualAndHypothetical && (
          <div className="px-4 py-2 bg-amber-500/10 border-b border-amber-500/30 text-amber-200 text-[12px] flex items-center justify-between gap-2">
            <span>
              Notice: Current filter mixes <strong>Actual Imported</strong> and <strong>Hypothetical Replay</strong> trades. Filter classifications separately for uncontaminated performance evaluation.
            </span>
            <button
              type="button"
              onClick={() => {
                setFilter((f) => ({ ...f, classifications: ['actual_imported', 'manual_historical'] }));
                setPage(0);
              }}
              className="px-2.5 py-1 rounded bg-amber-500/22 hover:bg-amber-500/32 border-0 text-[11px] font-semibold whitespace-nowrap"
            >
              Exclude Hypothetical
            </button>
          </div>
        )}

        {/* Shared Filter Strip (for Trades / Calendar / Analytics / Compare) */}
        {tab !== 'notes' && (
          <div className="px-4 py-2.5 border-b border-white/[0.06] bg-[#0A0B10] flex flex-wrap items-center gap-2 text-[12px]">
            <input
              value={filter.search}
              onChange={(e) => {
                setFilter((f) => ({ ...f, search: e.target.value }));
                setPage(0);
              }}
              placeholder="Search symbol, strategy, thesis, lessons, mistakes…"
              className="flex-1 min-w-[200px] px-3 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px]"
            />
            <div className="flex items-center gap-1">
              {(Object.keys(CLASSIFICATION_LABELS) as TradeClassification[]).map((cls) => {
                const on = filter.classifications.includes(cls);
                const short =
                  cls === 'actual_imported'
                    ? 'Actual'
                    : cls === 'manual_historical'
                      ? 'Manual'
                      : cls === 'hypothetical_replay'
                        ? 'Replay'
                        : 'Obs';
                return (
                  <button
                    key={cls}
                    type="button"
                    onClick={() => toggleClassification(cls)}
                    title={CLASSIFICATION_LABELS[cls]}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium border-0 ${
                      on
                        ? cls === 'hypothetical_replay'
                          ? 'bg-amber-500/24 text-amber-200'
                          : cls === 'actual_imported'
                            ? 'bg-emerald-500/24 text-emerald-200'
                            : 'bg-purple-500/24 text-purple-200'
                        : 'bg-white/[0.03] text-slate-400 hover:bg-white/[0.06]'
                    }`}
                  >
                    {short}
                  </button>
                );
              })}
            </div>
            <select
              value={filter.direction}
              onChange={(e) => setFilter((f) => ({ ...f, direction: e.target.value as JournalFilterState['direction'] }))}
              className="px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px]"
            >
              <option value="ALL">All Sides</option>
              <option value="long">Long</option>
              <option value="short">Short</option>
            </select>
            <select
              value={filter.outcome}
              onChange={(e) => setFilter((f) => ({ ...f, outcome: e.target.value as JournalFilterState['outcome'] }))}
              className="px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px]"
            >
              <option value="ALL">All Outcomes</option>
              <option value="win">Win</option>
              <option value="loss">Loss</option>
              <option value="break_even">Break-Even</option>
              <option value="open">Open</option>
              <option value="cancelled">Cancelled</option>
            </select>
            <select
              value={filter.groupBy}
              onChange={(e) => setFilter((f) => ({ ...f, groupBy: e.target.value as JournalGroupBy }))}
              className="px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px]"
            >
              <option value="none">No Grouping</option>
              <option value="strategy">Group: Strategy</option>
              <option value="symbol">Group: Symbol</option>
              <option value="marketType">Group: Market</option>
              <option value="setupCategory">Group: Setup</option>
            </select>
            <select
              value={filter.sortBy}
              onChange={(e) => setFilter((f) => ({ ...f, sortBy: e.target.value as JournalSortBy }))}
              className="px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px]"
            >
              <option value="entryTimestampMs">Sort: Entry Time</option>
              <option value="realizedPnl">Sort: Net PnL</option>
              <option value="realizedRMultiple">Sort: R-Multiple</option>
              <option value="holdingTimeMs">Sort: Hold Time</option>
              <option value="symbol">Sort: Symbol</option>
            </select>
            <button
              type="button"
              onClick={() => setFilter((f) => ({ ...f, sortDir: f.sortDir === 'desc' ? 'asc' : 'desc' }))}
              className="px-2.5 py-1.5 rounded bg-white/[0.05] hover:bg-white/[0.1] border-0 mono text-[12px]"
              title="Toggle sort direction"
            >
              {filter.sortDir === 'desc' ? '↓' : '↑'}
            </button>
            <button
              type="button"
              onClick={() => {
                setFilter(DEFAULT_JOURNAL_FILTER);
                setPage(0);
              }}
              className="px-2.5 py-1.5 rounded text-slate-400 hover:text-white text-[12px]"
            >
              Reset
            </button>
          </div>
        )}

        {/* CSV Import Preview Panel */}
        {csvPreview && (
          <div className="mx-4 mt-3 p-3 rounded border-0 shadow-[inset_0_1px_0_rgba(251,191,36,0.35)] bg-amber-500/[0.08] space-y-2 text-[12.5px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-semibold text-amber-200">CSV Import Preview</span>
                <span className="ml-2 mono tabular-nums text-[11px] text-slate-400">
                  Format: {csvPreview.detectedFormat} · Valid: {csvPreview.validTrades.length} · Duplicates skipped: {csvPreview.duplicateRows.length} · Errors: {csvPreview.errorRows.length}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={csvDefaultClass}
                  onChange={(e) => setCsvDefaultClass(e.target.value as TradeClassification)}
                  className="px-2.5 py-1 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px]"
                >
                  <option value="actual_imported">Tag as Actual Imported</option>
                  <option value="manual_historical">Tag as Manual Historical</option>
                  <option value="hypothetical_replay">Tag as Hypothetical Replay</option>
                </select>
                <button
                  type="button"
                  disabled={csvPreview.validTrades.length === 0}
                  onClick={() => {
                    onBulkAddTrades(
                      csvPreview.validTrades,
                      `Imported ${csvPreview.validTrades.length} trade(s) (${csvPreview.duplicateRows.length} duplicates skipped).`
                    );
                    setCsvPreview(null);
                  }}
                  className="px-3 py-1 rounded bg-emerald-500/28 hover:bg-emerald-500/38 border-0 text-emerald-100 text-[12px] font-semibold disabled:opacity-40"
                >
                  Commit {csvPreview.validTrades.length} Trades
                </button>
                <button
                  type="button"
                  onClick={() => setCsvPreview(null)}
                  className="px-2.5 py-1 text-slate-400 hover:text-white text-[12px]"
                >
                  Cancel
                </button>
              </div>
            </div>
            {csvPreview.errorRows.length > 0 && (
              <div className="max-h-20 overflow-y-auto text-[11px] text-rose-300 mono">
                {csvPreview.errorRows.slice(0, 6).map((er) => (
                  <div key={`${er.row}_${er.reason}`}>Row {er.row}: {er.reason}</div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab Content */}
        <div className="flex-1 overflow-y-auto p-4">
          {tab === 'trades' && (
            <div className="space-y-3">
              {filteredTrades.length === 0 ? (
                <div className="text-center py-16 text-slate-400 text-[13px]">
                  No trades logged yet. Use <strong>+ New Trade</strong>, <strong>Import CSV</strong>, or log a hypothetical trade directly from the <strong>Replay</strong> bar.
                </div>
              ) : (
                <>
                  {groupedTrades.map((group) => (
                    <div key={group.key} className="space-y-1.5">
                      {filter.groupBy !== 'none' && (
                        <div className="text-[11px] uppercase tracking-wider font-semibold text-purple-300 pt-2 pb-1 border-b border-white/[0.08]">
                          {group.key} ({group.items.length})
                        </div>
                      )}
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-[12px] tabular-nums">
                          <thead>
                            <tr className="border-b border-white/[0.08] text-slate-400 mono text-[11px] uppercase">
                              <th className="py-2 pr-2 font-medium">Entry (UTC)</th>
                              <th className="py-2 pr-2 font-medium">Symbol</th>
                              <th className="py-2 pr-2 font-medium">Side</th>
                              <th className="py-2 pr-2 font-medium">Class</th>
                              <th className="py-2 pr-2 font-medium">Status</th>
                              <th className="py-2 pr-2 text-right font-medium">Entry Px</th>
                              <th className="py-2 pr-2 text-right font-medium">Exit Px</th>
                              <th className="py-2 pr-2 text-right font-medium">Size</th>
                              <th className="py-2 pr-2 text-right font-medium">R</th>
                              <th className="py-2 pr-2 text-right font-medium">Net PnL</th>
                              <th className="py-2 pr-2 font-medium">Strategy</th>
                              <th className="py-2 text-right font-medium">Hold</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/[0.04]">
                            {group.items.map((t) => (
                              <tr
                                key={t.id}
                                onClick={() => setEditingTrade(t)}
                                className="hover:bg-white/[0.03] cursor-pointer"
                              >
                                <td className="py-2 pr-2 mono tabular-nums text-slate-400 whitespace-nowrap">
                                  {new Date(t.entryTimestampMs).toISOString().slice(0, 16).replace('T', ' ')}
                                </td>
                                <td className="py-2 pr-2 mono font-semibold text-slate-100">
                                  {t.symbol} <span className="text-[11px] text-slate-400 font-normal">{t.timeframe}</span>
                                </td>
                                <td className={`py-2 pr-2 mono font-semibold uppercase ${t.direction === 'long' ? 'text-emerald-300' : 'text-rose-300'}`}>
                                  {t.direction}
                                </td>
                                <td className="py-2 pr-2">
                                  <span
                                    className={`mono text-[11px] px-1.5 py-0.5 rounded ${
                                      t.classification === 'hypothetical_replay'
                                        ? 'bg-amber-500/15 text-amber-200'
                                        : t.classification === 'actual_imported'
                                          ? 'bg-emerald-500/15 text-emerald-200'
                                          : 'bg-purple-500/15 text-purple-200'
                                    }`}
                                  >
                                    {t.classification === 'hypothetical_replay'
                                      ? 'REPLAY'
                                      : t.classification === 'actual_imported'
                                        ? 'ACTUAL'
                                        : t.classification === 'manual_historical'
                                          ? 'MANUAL'
                                          : 'OBS'}
                                  </span>
                                </td>
                                <td className="py-2 pr-2 mono text-[11px] uppercase text-slate-300">{t.status}</td>
                                <td className="py-2 pr-2 mono tabular-nums text-right text-slate-200">{t.entryPrice.toPrecision(6)}</td>
                                <td className="py-2 pr-2 mono tabular-nums text-right text-slate-300">{t.exitPrice != null ? t.exitPrice.toPrecision(6) : '—'}</td>
                                <td className="py-2 pr-2 mono tabular-nums text-right text-slate-300">{t.positionSize.toFixed(4)}</td>
                                <td className="py-2 pr-2 mono tabular-nums text-right text-amber-200">
                                  {t.realizedRMultiple != null ? `${t.realizedRMultiple.toFixed(2)}R` : '—'}
                                </td>
                                <td className={`py-2 pr-2 mono tabular-nums text-right font-semibold ${t.realizedPnl >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                                  {t.realizedPnl >= 0 ? '+' : ''}${t.realizedPnl.toFixed(2)}
                                </td>
                                <td className="py-2 pr-2 text-slate-300 truncate max-w-[140px]">
                                  {t.strategyName || '—'}
                                </td>
                                <td className="py-2 mono tabular-nums text-right text-slate-400">
                                  {formatDurationCompact(t.holdingTimeMs)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}
                  {totalPages > 1 && (
                    <div className="flex items-center justify-between pt-3 border-t border-white/[0.06] text-[12px]">
                      <span className="text-slate-400 mono tabular-nums">
                        Page {safePage + 1} of {totalPages} ({filteredTrades.length} total)
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={safePage <= 0}
                          onClick={() => setPage((p) => Math.max(0, p - 1))}
                          className="px-3 py-1 rounded bg-white/[0.04] hover:bg-white/[0.1] disabled:opacity-40"
                        >
                          Prev
                        </button>
                        <button
                          type="button"
                          disabled={safePage >= totalPages - 1}
                          onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                          className="px-3 py-1 rounded bg-white/[0.04] hover:bg-white/[0.1] disabled:opacity-40"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {tab === 'calendar' && (
            <div className="space-y-4">
              {analytics.dailyCalendar.length === 0 ? (
                <div className="text-center py-14 text-slate-400 text-[13px]">
                  No closed trade days available for calendar heatmap.
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2">
                    {analytics.dailyCalendar.map((cell) => {
                      const pos = cell.netPnl > 0;
                      const neg = cell.netPnl < 0;
                      const active = selectedDay === cell.dateKey;
                      return (
                        <button
                          key={cell.dateKey}
                          type="button"
                          onClick={() => setSelectedDay(active ? null : cell.dateKey)}
                          className={`p-2.5 rounded text-left border-0 transition-colors ${
                            active
                              ? 'bg-amber-500/25 shadow-[inset_0_1px_0_rgba(251,191,36,0.5)]'
                              : pos
                                ? 'bg-emerald-500/12 hover:bg-emerald-500/22 shadow-[inset_0_1px_0_rgba(52,211,153,0.22)]'
                                : neg
                                  ? 'bg-rose-500/12 hover:bg-rose-500/22 shadow-[inset_0_1px_0_rgba(251,113,133,0.22)]'
                                  : 'bg-white/[0.035] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                          }`}
                        >
                          <div className="mono tabular-nums text-[11px] text-slate-400">{cell.dateKey}</div>
                          <div className={`mono tabular-nums text-[14px] font-bold mt-0.5 ${pos ? 'text-emerald-300' : neg ? 'text-rose-300' : 'text-slate-300'}`}>
                            {cell.netPnl >= 0 ? '+' : ''}${cell.netPnl.toFixed(2)}
                          </div>
                          <div className="mono tabular-nums text-[11px] text-slate-400 mt-0.5">
                            {cell.trades}T ({cell.wins}W/{cell.losses}L)
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  {selectedDay && (
                    <div className="border-t border-white/[0.08] pt-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[12.5px] font-semibold text-amber-200">Trades on {selectedDay}</span>
                        <button type="button" onClick={() => setSelectedDay(null)} className="text-[11.5px] text-slate-400 hover:text-white">Clear</button>
                      </div>
                      <div className="divide-y divide-white/[0.05]">
                        {dayTrades.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => setEditingTrade(t)}
                            className="w-full py-2 px-0 border-0 flex items-center justify-between hover:bg-white/[0.03] cursor-pointer text-[12px]"
                          >
                            <span className="mono">{t.symbol} · {t.direction.toUpperCase()} · {CLASSIFICATION_LABELS[t.classification]}</span>
                            <span className={`mono tabular-nums font-semibold ${t.realizedPnl >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                              {t.realizedPnl >= 0 ? '+' : ''}${t.realizedPnl.toFixed(2)}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {tab === 'analytics' && (
            <div className="space-y-4">
              {analytics.insufficientDataWarning && (
                <div className="px-3 py-2 rounded bg-purple-500/12 border-0 shadow-[inset_0_1px_0_rgba(167,139,250,0.3)] text-purple-200 text-[12px]">
                  {analytics.insufficientDataWarning}
                </div>
              )}

              {/* KPI Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
                {[
                  ['Net Realized PnL', `$${analytics.netRealizedPnl.toFixed(2)}`, analytics.netRealizedPnl >= 0 ? 'text-emerald-300' : 'text-rose-300'],
                  ['Win Rate', analytics.winRatePct != null ? `${analytics.winRatePct.toFixed(1)}%` : 'Insufficient data', 'text-slate-100'],
                  ['Profit Factor', analytics.profitFactor != null ? analytics.profitFactor.toFixed(2) : 'Insufficient data', 'text-amber-200'],
                  ['Expectancy', analytics.expectancy != null ? `$${analytics.expectancy.toFixed(2)}` : 'Insufficient data', 'text-slate-100'],
                  ['Avg Realized R', analytics.avgRealizedR != null ? `${analytics.avgRealizedR.toFixed(2)}R` : '—', 'text-amber-200'],
                  ['Max Drawdown', analytics.maxDrawdown != null ? `-$${analytics.maxDrawdown.toFixed(2)}` : '—', 'text-rose-300'],
                  ['Closed / Open', `${analytics.closedCount} / ${analytics.openCount}`, 'text-slate-200'],
                  ['Avg Win / Loss', `${analytics.avgWin != null ? `$${analytics.avgWin.toFixed(2)}` : '—'} / ${analytics.avgLoss != null ? `$${analytics.avgLoss.toFixed(2)}` : '—'}`, 'text-slate-200'],
                  ['Avg Hold Time', formatDurationCompact(analytics.avgHoldingTimeMs), 'text-slate-200'],
                  ['Max W/L Streak', `${analytics.maxConsecutiveWins}W / ${analytics.maxConsecutiveLosses}L`, 'text-slate-200'],
                  ['Fees + Funding', `$${(analytics.totalFees + analytics.totalFunding).toFixed(2)}`, 'text-slate-300'],
                  ['Avg Planned R:R', analytics.avgPlannedRR != null ? `${analytics.avgPlannedRR.toFixed(2)}R` : '—', 'text-purple-200'],
                ].map(([label, val, cls]) => (
                  <div key={label} className="px-3 py-2.5 rounded bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] border-0">
                    <div className="text-[11px] text-slate-400 uppercase tracking-wider font-medium">{label}</div>
                    <div className={`mono tabular-nums text-[16px] font-bold mt-1 ${cls}`}>{val}</div>
                  </div>
                ))}
              </div>

              {/* Equity & Drawdown SVG Curves */}
              {equitySvg && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 border-t border-white/[0.08] pt-3">
                  <div className="rounded bg-white/[0.025] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] border-0 p-3">
                    <div className="flex justify-between text-[11.5px] mb-1">
                      <span className="font-semibold text-slate-300 uppercase tracking-wider">Cumulative Realized PnL</span>
                      <span className={`mono tabular-nums ${equitySvg.lastVal >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                        {equitySvg.lastVal >= 0 ? '+' : ''}${equitySvg.lastVal.toFixed(2)}
                      </span>
                    </div>
                    <svg viewBox={`0 0 ${equitySvg.width} ${equitySvg.height}`} className="w-full h-36">
                      <title>Cumulative Realized PnL curve</title>
                      <line x1={12} y1={equitySvg.zeroY} x2={equitySvg.width - 12} y2={equitySvg.zeroY} stroke="rgba(255,255,255,0.12)" strokeDasharray="3 3" />
                      <path
                        d={equitySvg.lineD}
                        fill="none"
                        stroke={equitySvg.lastVal >= 0 ? '#34D399' : '#FB7185'}
                        strokeWidth={2}
                      />
                    </svg>
                  </div>
                  <div className="rounded bg-white/[0.025] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] border-0 p-3">
                    <div className="flex justify-between text-[11.5px] mb-1">
                      <span className="font-semibold text-slate-300 uppercase tracking-wider">Drawdown Curve</span>
                      <span className="mono tabular-nums text-rose-300">Max ${equitySvg.minDd.toFixed(2)}</span>
                    </div>
                    <svg viewBox={`0 0 ${equitySvg.width} 60`} className="w-full h-24">
                      <title>Journal drawdown curve</title>
                      <line x1={12} y1={6} x2={equitySvg.width - 12} y2={6} stroke="rgba(255,255,255,0.12)" />
                      <path d={equitySvg.ddD} fill="none" stroke="#FB7185" strokeWidth={1.8} />
                    </svg>
                    {analytics.pnlDistribution.length > 0 && (
                      <div className="mt-2 pt-2 border-t border-white/[0.06]">
                        <div className="text-[11px] text-slate-400 uppercase tracking-wider mb-1">PnL Distribution</div>
                        <div className="flex items-end gap-1 h-14">
                          {analytics.pnlDistribution.map((bin) => {
                            const maxC = Math.max(1, ...analytics.pnlDistribution.map((b) => b.count));
                            return (
                              <div key={bin.label} className="flex-1 flex flex-col items-center gap-0.5" title={`${bin.label}: ${bin.count} trades`}>
                                <div
                                  className={`w-full rounded-t ${bin.isPositive ? 'bg-emerald-400/70' : 'bg-rose-400/70'}`}
                                  style={{ height: `${Math.max(3, (bin.count / maxC) * 38)}px` }}
                                />
                                <span className="mono text-[11px] text-slate-400 truncate w-full text-center">{bin.label}</span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Breakdown Tables */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <BucketTable title="Monthly Performance" buckets={analytics.monthlyPerformance} />
                <BucketTable title="By Strategy" buckets={analytics.byStrategy} />
                <BucketTable title="By Symbol" buckets={analytics.bySymbol} />
                <BucketTable title="By Timeframe" buckets={analytics.byTimeframe} />
                <BucketTable title="By Market Regime" buckets={analytics.byRegime} />
                <BucketTable title="By Setup Category" buckets={analytics.bySetup} />
                <BucketTable title="By Weekday (UTC)" buckets={analytics.byWeekday} />
                <BucketTable title="By Entry Hour (UTC)" buckets={analytics.byHourUtc} />
              </div>
            </div>
          )}

          {tab === 'notes' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <form onSubmit={handleAddNote} className="space-y-3 rounded bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] border-0 p-3.5 h-fit">
                <div className="text-[12px] font-semibold uppercase tracking-wider text-purple-200">
                  Add Research Note
                </div>
                <select
                  value={noteTargetType}
                  onChange={(e) => setNoteTargetType(e.target.value as JournalNoteTargetType)}
                  className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px]"
                >
                  <option value="general">General Note</option>
                  <option value="replay_session">Replay Session</option>
                  <option value="symbol">Symbol</option>
                  <option value="strategy">Strategy</option>
                  <option value="market_event">Market Event</option>
                  <option value="chart_timestamp">Chart Timestamp</option>
                </select>
                <input
                  value={noteTargetRef}
                  onChange={(e) => setNoteTargetRef(e.target.value)}
                  placeholder="Reference (e.g. BTCUSDT, session ID, CPI)…"
                  className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px]"
                />
                <input
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  placeholder="Note headline…"
                  className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px]"
                />
                <textarea
                  rows={5}
                  value={noteBody}
                  onChange={(e) => setNoteBody(e.target.value)}
                  placeholder="Record objective observations, regime hypotheses, or risk notes…"
                  className="w-full px-2.5 py-2 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12.5px] leading-relaxed"
                />
                <input
                  value={noteTags}
                  onChange={(e) => setNoteTags(e.target.value)}
                  placeholder="Tags (comma-separated)…"
                  className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px]"
                />
                <button
                  type="submit"
                  className="w-full py-2 rounded bg-purple-500/24 hover:bg-purple-500/34 border-0 text-purple-100 text-[12.5px] font-semibold"
                >
                  Save Note
                </button>
              </form>

              <div className="lg:col-span-2 space-y-3">
                <input
                  value={noteSearch}
                  onChange={(e) => setNoteSearch(e.target.value)}
                  placeholder="Search standalone notes & tags…"
                  className="w-full px-3 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12.5px]"
                />
                {filteredNotes.length === 0 ? (
                  <div className="text-center py-12 text-slate-400 text-[13px]">No notes recorded.</div>
                ) : (
                  <div className="divide-y divide-white/[0.06] border-t border-b border-white/[0.06]">
                    {filteredNotes.map((n) => (
                      <div key={n.id} className="py-3 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-semibold text-[13.5px] text-slate-100">{n.title}</span>
                              <span className="mono text-[11px] px-1.5 py-0.5 rounded bg-white/[0.05] text-purple-200 uppercase">
                                {n.targetType.replace('_', ' ')}
                              </span>
                              {n.targetRef && (
                                <span className="mono text-[11px] text-amber-200">{n.targetRef}</span>
                              )}
                              {n.isAiDraft && (
                                <span className="mono text-[11px] px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-200">AI DRAFT</span>
                              )}
                            </div>
                            <div className="mono tabular-nums text-[11px] text-slate-400 mt-0.5">
                              {n.updatedAt.slice(0, 16).replace('T', ' ')} UTC
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => onDeleteNote(n.id)}
                            className="text-[11.5px] text-rose-300 hover:text-rose-200"
                          >
                            Delete
                          </button>
                        </div>
                        <p className="text-[13px] leading-relaxed text-slate-300 whitespace-pre-wrap">{n.body}</p>
                        {n.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {n.tags.map((tg) => (
                              <span key={tg} className="text-[11px] px-2 py-0.5 rounded bg-white/[0.05] text-slate-300">
                                #{tg}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'compare' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ['actual_vs_hypothetical', 'Actual vs Hypothetical'],
                      ['replay_sessions', 'Replay Sessions'],
                      ['strategies', 'Strategies'],
                      ['timeframes', 'Timeframes'],
                      ['regimes', 'Market Regimes'],
                      ['periods', 'Monthly Periods'],
                    ] as const
                  ).map(([dim, label]) => (
                    <button
                      key={dim}
                      type="button"
                      onClick={() => setCompareDim(dim)}
                      className={`px-3 py-1.5 rounded text-[12px] border-0 ${
                        compareDim === dim
                          ? 'bg-amber-500/24 text-amber-200 font-semibold shadow-[inset_0_1px_0_rgba(251,191,36,0.35)]'
                          : 'bg-white/[0.04] text-slate-400 hover:text-slate-200 hover:bg-white/[0.08]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const md = formatResearchReportMarkdown(comparisonReport);
                      navigator.clipboard?.writeText(md);
                      onToast('Research comparison report copied as Markdown.');
                    }}
                    className="px-3 py-1.5 rounded bg-white/[0.06] hover:bg-white/[0.12] border-0 text-[12px]"
                  >
                    Copy Markdown
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadFile(
                        `mevo-research-compare-${compareDim}-${new Date().toISOString().slice(0, 10)}.md`,
                        formatResearchReportMarkdown(comparisonReport),
                        'text/markdown'
                      )
                    }
                    className="px-3 py-1.5 rounded bg-purple-500/18 hover:bg-purple-500/28 border-0 text-purple-200 text-[12px]"
                  >
                    Download MD
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadFile(
                        `mevo-research-compare-${compareDim}-${new Date().toISOString().slice(0, 10)}.json`,
                        JSON.stringify(comparisonReport, null, 2),
                        'application/json'
                      )
                    }
                    className="px-3 py-1.5 rounded bg-white/[0.06] hover:bg-white/[0.12] border-0 text-[12px]"
                  >
                    Download JSON
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[12px] tabular-nums">
                  <thead>
                    <tr className="border-b border-white/10 text-slate-400 mono text-[11px] uppercase">
                      <th className="py-2 pr-3 font-medium">Group</th>
                      <th className="py-2 pr-3 font-medium">Classification Scope</th>
                      <th className="py-2 pr-3 text-right font-medium">Closed</th>
                      <th className="py-2 pr-3 text-right font-medium">Win%</th>
                      <th className="py-2 pr-3 text-right font-medium">PF</th>
                      <th className="py-2 pr-3 text-right font-medium">Avg R</th>
                      <th className="py-2 pr-3 text-right font-medium">Max DD</th>
                      <th className="py-2 text-right font-medium">Net PnL</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {comparisonReport.groups.map((g) => (
                      <tr key={g.label} className="hover:bg-white/[0.02]">
                        <td className="py-2 pr-3 font-medium text-slate-100">{g.label}</td>
                        <td className="py-2 pr-3 mono text-[11px] text-amber-200/90">{g.classificationNote}</td>
                        <td className="py-2 pr-3 mono tabular-nums text-right">{g.analytics.closedCount}</td>
                        <td className="py-2 pr-3 mono tabular-nums text-right">
                          {g.analytics.winRatePct != null ? `${g.analytics.winRatePct.toFixed(1)}%` : 'Insufficient'}
                        </td>
                        <td className="py-2 pr-3 mono tabular-nums text-right">
                          {g.analytics.profitFactor != null ? g.analytics.profitFactor.toFixed(2) : '—'}
                        </td>
                        <td className="py-2 pr-3 mono tabular-nums text-right">
                          {g.analytics.avgRealizedR != null ? `${g.analytics.avgRealizedR.toFixed(2)}R` : '—'}
                        </td>
                        <td className="py-2 pr-3 mono tabular-nums text-right text-rose-300">
                          {g.analytics.maxDrawdown != null ? `-$${g.analytics.maxDrawdown.toFixed(2)}` : '—'}
                        </td>
                        <td className={`py-2 mono tabular-nums text-right font-semibold ${g.analytics.netRealizedPnl >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                          {g.analytics.netRealizedPnl >= 0 ? '+' : ''}${g.analytics.netRealizedPnl.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="border-t border-white/[0.08] pt-3 space-y-1 text-[12px] text-slate-400">
                <div className="font-semibold text-slate-300 uppercase tracking-wider text-[11px]">Limitations &amp; Integrity Notes</div>
                {comparisonReport.limitations.map((lim) => (
                  <div key={lim}>• {lim}</div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Trade Detail / Edit Drawer */}
      {editingTrade && (
        <TradeDetailDrawer
          trade={editingTrade}
          onClose={() => setEditingTrade(null)}
          onSave={(updated) => {
            onUpsertTrade(updated);
            setEditingTrade(null);
          }}
          onDelete={(id) => {
            onDeleteTrade(id);
            setEditingTrade(null);
          }}
          onJumpToReplay={onJumpToReplay}
          onCaptureSnapshot={onCaptureSnapshot}
          onAskAiDraft={
            onAskAiDraft
              ? (t) => {
                  onAskAiDraft(
                    `Draft a structured post-trade review (clearly separating observed facts from hypotheses, no fabricated metrics) for this ${CLASSIFICATION_LABELS[t.classification]} ${t.direction.toUpperCase()} trade on ${t.symbol} (${t.timeframe}): Entry=${t.entryPrice}, Exit=${t.exitPrice ?? 'open'}, Net PnL=$${t.realizedPnl.toFixed(2)}, R=${t.realizedRMultiple?.toFixed(2) ?? 'N/A'}, Thesis="${t.annotations.preTradeThesis || 'none'}", Mistakes="${t.annotations.mistakesAndRuleViolations || 'none'}".`
                  );
                }
              : undefined
          }
        />
      )}
    </div>
  );
};
