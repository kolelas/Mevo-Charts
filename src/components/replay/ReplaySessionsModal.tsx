import React, { useMemo, useRef, useState } from 'react';
import {
  exportReplaySessionsJson,
  filterReplaySessions,
  importReplaySessionsJson,
  summarizeReplaySessionDiff,
  type ReplaySessionFilter,
  type ReplaySessionRecord,
} from '../../engine/replay';
import type { MarketType, Timeframe } from '../../types/mevo';

interface ReplaySessionsModalProps {
  open: boolean;
  sessions: ReplaySessionRecord[];
  activeSessionId: string | null;
  replayActive: boolean;
  onClose: () => void;
  onSaveCurrentAsNew: (name: string, tags: string[], notes: string) => void;
  onUpdateActive: () => void;
  onResumeSession: (session: ReplaySessionRecord) => void;
  onRenameSession: (id: string, name: string) => void;
  onDuplicateSession: (id: string) => void;
  onDeleteSession: (id: string) => void;
  onReplaceAllSessions: (sessions: ReplaySessionRecord[], message: string) => void;
  headerDockActions?: React.ReactNode;
}

function downloadTextFile(filename: string, content: string, mime = 'application/json') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const ReplaySessionsModal: React.FC<ReplaySessionsModalProps> = ({
  open,
  sessions,
  activeSessionId,
  replayActive,
  onClose,
  onSaveCurrentAsNew,
  onUpdateActive,
  onResumeSession,
  onRenameSession,
  onDuplicateSession,
  onDeleteSession,
  onReplaceAllSessions,
  headerDockActions,
}) => {
  const [tab, setTab] = useState<'saved' | 'compare'>('saved');
  const [filter, setFilter] = useState<ReplaySessionFilter>({
    search: '',
    symbol: '',
    marketType: 'ALL',
    timeframe: 'ALL',
    tag: '',
  });
  const [newName, setNewName] = useState('');
  const [newTags, setNewTags] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [selectedCompareIds, setSelectedCompareIds] = useState<string[]>([]);
  const [importFeedback, setImportFeedback] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => filterReplaySessions(sessions, filter), [sessions, filter]);

  const compareRows = useMemo(() => {
    const chosen = selectedCompareIds.length
      ? sessions.filter((s) => selectedCompareIds.includes(s.id))
      : filtered.slice(0, 6);
    return summarizeReplaySessionDiff(chosen);
  }, [sessions, filtered, selectedCompareIds]);

  const toggleCompare = (id: string) => {
    setSelectedCompareIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleImportFile = async (file: File) => {
    const text = await file.text();
    const res = importReplaySessionsJson(sessions, text);
    if (res.importedCount > 0) {
      onReplaceAllSessions(
        res.sessions,
        `Imported ${res.importedCount} replay session(s) (${res.skippedDuplicates} duplicate skipped).`
      );
    }
    const errText = res.rejectedRows.length ? ` Rejected: ${res.rejectedRows.slice(0, 2).join('; ')}` : '';
    setImportFeedback(
      `Imported: ${res.importedCount} · Skipped duplicates: ${res.skippedDuplicates}.${errText}`
    );
  };

  if (!open) return null;

  return (
    /* biome-ignore lint/a11y/noStaticElementInteractions: modal backdrop dismisses dialog when clicking outside panel */
    <div
      role="presentation"
      className="mevo-module-overlay fixed inset-0 z-50 flex items-center justify-center bg-[#04060C]/58 backdrop-blur-md p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-5xl max-h-[86vh] flex flex-col rounded-xl bg-[#0A0C16]/82 backdrop-blur-2xl border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_28px_84px_rgba(0,0,0,0.85),0_0_40px_rgba(124,58,237,0.14)] overflow-hidden text-slate-200">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.1] bg-white/[0.035]">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="text-amber-300 font-semibold text-[16px] tracking-tight">
                Replay Sessions
              </h2>
              <span className="mono tabular-nums text-[11px] px-2 py-0.5 rounded bg-purple-500/18 text-purple-200 border-0">
                {sessions.length} Saved
              </span>
            </div>
            <p className="text-[12px] text-slate-400 mt-0.5">
              Reproducible config &amp; dataset fingerprints only (raw market bars are never duplicated into browser storage).
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                downloadTextFile(
                  `mevo-replay-sessions-${new Date().toISOString().slice(0, 10)}.json`,
                  exportReplaySessionsJson(sessions)
                )
              }
              disabled={!sessions.length}
              className="px-3 py-1.5 rounded bg-white/[0.05] hover:bg-white/[0.11] border-0 text-[12px] disabled:opacity-40"
            >
              Export JSON
            </button>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="px-3 py-1.5 rounded bg-purple-500/18 hover:bg-purple-500/28 border-0 text-purple-200 text-[12px]"
            >
              Import JSON
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleImportFile(f);
                e.target.value = '';
              }}
            />
            {headerDockActions}
            <button
              type="button"
              onClick={onClose}
              className="px-2.5 py-1 rounded text-slate-400 hover:text-white text-base"
            >
              ×
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-1 px-4 pt-2 border-b border-white/[0.08] bg-[#0B0C11]">
          <button
            type="button"
            onClick={() => setTab('saved')}
            className={`px-3 py-2 text-[12.5px] font-medium border-b-2 transition-colors ${
              tab === 'saved'
                ? 'border-amber-400 text-amber-200'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Saved Sessions
          </button>
          <button
            type="button"
            onClick={() => setTab('compare')}
            className={`px-3 py-2 text-[12.5px] font-medium border-b-2 transition-colors ${
              tab === 'compare'
                ? 'border-amber-400 text-amber-200'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Compare Sessions ({selectedCompareIds.length || Math.min(filtered.length, 6)})
          </button>
          {importFeedback && (
            <span className="ml-auto text-[11.5px] text-emerald-300 pb-1.5">{importFeedback}</span>
          )}
        </div>

        {tab === 'saved' ? (
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {/* Save Current Replay Form */}
            <div className="rounded-md bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] border-0 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-semibold text-amber-200 uppercase tracking-wider">
                  Snapshot Current Chart as Replay Session
                </span>
                {replayActive && activeSessionId && (
                  <button
                    type="button"
                    onClick={onUpdateActive}
                    className="px-2.5 py-1 rounded bg-amber-500/22 hover:bg-amber-500/32 border-0 text-amber-200 text-[11.5px]"
                  >
                    Update Active Session
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Session name (e.g. BTC FOMC Pullback Study)…"
                  className="px-3 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12.5px] text-slate-100"
                />
                <input
                  type="text"
                  value={newTags}
                  onChange={(e) => setNewTags(e.target.value)}
                  placeholder="Tags (comma-separated)…"
                  className="px-3 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12.5px] text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => {
                    const nm = newName.trim() || `Replay ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;
                    onSaveCurrentAsNew(
                      nm,
                      newTags
                        .split(',')
                        .map((t) => t.trim())
                        .filter(Boolean),
                      newNotes.trim()
                    );
                    setNewName('');
                    setNewTags('');
                    setNewNotes('');
                  }}
                  className="px-3 py-1.5 rounded bg-amber-500/24 hover:bg-amber-500/34 border-0 text-amber-100 text-[12.5px] font-semibold"
                >
                  Save New Session
                </button>
              </div>
              <input
                type="text"
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder="Research objective / hypothesis (optional)…"
                className="w-full px-3 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px] text-slate-200"
              />
            </div>

            {/* Filter Row */}
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={filter.search}
                onChange={(e) => setFilter((f) => ({ ...f, search: e.target.value }))}
                placeholder="Search name, notes, provider, tag…"
                className="flex-1 min-w-[200px] px-3 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12.5px]"
              />
              <input
                type="text"
                value={filter.symbol}
                onChange={(e) => setFilter((f) => ({ ...f, symbol: e.target.value }))}
                placeholder="Symbol…"
                className="w-32 px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12.5px] mono"
              />
              <select
                value={filter.marketType}
                onChange={(e) => setFilter((f) => ({ ...f, marketType: e.target.value as MarketType | 'ALL' }))}
                className="px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12.5px]"
              >
                <option value="ALL">All Markets</option>
                <option value="spot">SPOT</option>
                <option value="usdm">USD-M</option>
                <option value="coinm">COIN-M</option>
                <option value="synthetic">DEMO</option>
                <option value="csv">CSV</option>
              </select>
              <select
                value={filter.timeframe}
                onChange={(e) => setFilter((f) => ({ ...f, timeframe: e.target.value as Timeframe | 'ALL' }))}
                className="px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12.5px] mono"
              >
                <option value="ALL">All TFs</option>
                {(['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'] as Timeframe[]).map((tf) => (
                  <option key={tf} value={tf}>{tf}</option>
                ))}
              </select>
            </div>

            {/* Session Rows */}
            {filtered.length === 0 ? (
              <div className="text-center py-10 text-[13px] text-slate-400">
                No saved replay sessions match the current filters.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06] border-t border-b border-white/[0.06]">
                {filtered.map((s) => {
                  const isActive = s.id === activeSessionId;
                  const isSelected = selectedCompareIds.includes(s.id);
                  return (
                    <div
                      key={s.id}
                      className={`py-3 px-2.5 flex flex-wrap items-center gap-3 hover:bg-white/[0.025] ${
                        isActive ? 'bg-amber-500/[0.05]' : ''
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleCompare(s.id)}
                        title="Select for comparison"
                        className="accent-purple-400"
                      />
                      <div className="flex-1 min-w-[240px]">
                        {editingId === s.id ? (
                          <form
                            className="flex items-center gap-1.5"
                            onSubmit={(e) => {
                              e.preventDefault();
                              if (editingName.trim()) onRenameSession(s.id, editingName.trim());
                              setEditingId(null);
                            }}
                          >
                            <input
                              ref={(el) => {
                                if (el && document.activeElement !== el) el.focus();
                              }}
                              value={editingName}
                              onChange={(e) => setEditingName(e.target.value)}
                              className="px-2.5 py-1 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_-1px_0_rgba(251,191,36,0.6)] focus:outline-none text-[12.5px]"
                            />
                            <button type="submit" className="text-[11.5px] text-emerald-300 px-2">Save</button>
                            <button type="button" onClick={() => setEditingId(null)} className="text-[11.5px] text-slate-400 px-1.5">Cancel</button>
                          </form>
                        ) : (
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-[13.5px] text-slate-100">{s.name}</span>
                            {isActive && (
                              <span className="mono text-[11px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300">ACTIVE</span>
                            )}
                            <span className="mono text-[11.5px] text-amber-200/85">
                              {s.symbol} · {s.marketType.toUpperCase()} · {s.timeframe}
                            </span>
                          </div>
                        )}
                        <div className="mono tabular-nums text-[11px] text-slate-400 mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
                          <span>{new Date(s.startTimestampMs).toISOString().slice(0, 10)} → {new Date(s.currentTimestampMs).toISOString().slice(0, 10)}</span>
                          <span>Src: {s.dataSource.provider}</span>
                          <span>FP: {s.dataSource.datasetFingerprint.slice(0, 12)}</span>
                          <span>{s.annotations.length} note(s)</span>
                          <span>{s.linkedJournalIds.length} trade(s)</span>
                          {s.missingIntervals.length > 0 && (
                            <span className="text-amber-300">{s.missingIntervals.length} gap(s)</span>
                          )}
                        </div>
                        {s.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 mt-1.5">
                            {s.tags.map((tg) => (
                              <span key={tg} className="text-[11px] px-2 py-0.5 rounded bg-white/[0.05] text-purple-200/90">
                                #{tg}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onResumeSession(s)}
                          className="px-3 py-1 rounded bg-amber-500/22 hover:bg-amber-500/32 border-0 text-amber-200 text-[12px] font-semibold"
                        >
                          Resume
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(s.id);
                            setEditingName(s.name);
                          }}
                          className="px-2.5 py-1 rounded bg-white/[0.04] hover:bg-white/[0.1] text-[11.5px] text-slate-300"
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          onClick={() => onDuplicateSession(s.id)}
                          className="px-2.5 py-1 rounded bg-white/[0.04] hover:bg-white/[0.1] text-[11.5px] text-slate-300"
                        >
                          Duplicate
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteSession(s.id)}
                          className="px-2.5 py-1 rounded bg-rose-500/15 hover:bg-rose-500/25 text-[11.5px] text-rose-300"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-4">
            <div className="text-[12.5px] text-slate-400 mb-3">
              Side-by-side reproducibility check comparing instrument coverage, dataset fingerprints, gaps, annotations, and linked journal trades.
            </div>
            {compareRows.length === 0 ? (
              <div className="text-center py-10 text-[13px] text-slate-400">
                Save or select replay sessions to compare.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[12px] tabular-nums">
                  <thead>
                    <tr className="border-b border-white/10 text-slate-400 mono text-[11px] uppercase">
                      <th className="py-2 pr-3 font-medium">Session</th>
                      <th className="py-2 pr-3 font-medium">Instrument</th>
                      <th className="py-2 pr-3 font-medium">TF</th>
                      <th className="py-2 pr-3 font-medium">Window</th>
                      <th className="py-2 pr-3 text-right font-medium">Notes</th>
                      <th className="py-2 pr-3 text-right font-medium">Trades</th>
                      <th className="py-2 pr-3 text-right font-medium">Gaps</th>
                      <th className="py-2 font-medium">Fingerprint</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {compareRows.map((row) => (
                      <tr key={row.id} className="hover:bg-white/[0.02]">
                        <td className="py-2 pr-3 font-medium text-slate-100">{row.name}</td>
                        <td className="py-2 pr-3 mono text-amber-200">{row.symbol} · {row.marketType}</td>
                        <td className="py-2 pr-3 mono">{row.timeframe}</td>
                        <td className="py-2 pr-3 mono tabular-nums text-slate-300">{row.rangeLabel}</td>
                        <td className="py-2 pr-3 mono tabular-nums text-right">{row.annotationsCount}</td>
                        <td className="py-2 pr-3 mono tabular-nums text-right">{row.linkedTradesCount}</td>
                        <td className={`py-2 pr-3 mono tabular-nums text-right ${row.gapsCount > 0 ? 'text-amber-300' : 'text-slate-400'}`}>
                          {row.gapsCount}
                        </td>
                        <td className="py-2 mono text-[11px] text-purple-300/90">{row.fingerprint.slice(0, 16)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
