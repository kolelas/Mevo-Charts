import React, { useMemo, useState } from 'react';
import {
  formatReplayTimestamp,
  REPLAY_SPEED_OPTIONS,
  type IndicatorWarmupStatus,
  type ReplayAnnotation,
  type ReplayRuntimeState,
  type ReplaySliceResult,
} from '../../engine/replay';
import type { ChartConfig, MarketType } from '../../types/mevo';

interface ReplayControlBarProps {
  replay: ReplayRuntimeState;
  activeChart: ChartConfig;
  slice: ReplaySliceResult;
  warmupReport: IndicatorWarmupStatus[];
  sessionName: string | null;
  gapsCount: number;
  lastClosePrice: number | null;
  onPlayPause: () => void;
  onStep: (deltaBars: number) => void;
  onJumpBoundary: (target: 'start' | 'end') => void;
  onJumpSession: (direction: 'prev' | 'next') => void;
  onScrubToPercent: (pct: number) => void;
  onSpeedChange: (speedMs: number) => void;
  onToggleMultiSync: () => void;
  onToggleMarkers: () => void;
  onAddAnnotation: (ann: Omit<ReplayAnnotation, 'id' | 'createdAt'>) => void;
  onQuickLogTrade: (direction: 'long' | 'short', note: string) => void;
  onOpenSessions: () => void;
  onSaveSession: () => void;
  onExit: () => void;
}

export const ReplayControlBar: React.FC<ReplayControlBarProps> = ({
  replay,
  activeChart,
  slice,
  warmupReport,
  sessionName,
  gapsCount,
  lastClosePrice,
  onPlayPause,
  onStep,
  onJumpBoundary,
  onJumpSession,
  onScrubToPercent,
  onSpeedChange,
  onToggleMultiSync,
  onToggleMarkers,
  onAddAnnotation,
  onQuickLogTrade,
  onOpenSessions,
  onSaveSession,
  onExit,
}) => {
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [noteCat, setNoteCat] = useState<ReplayAnnotation['category']>('observation');
  const [noteTags, setNoteTags] = useState('');

  const [tradeOpen, setTradeOpen] = useState(false);
  const [tradeDir, setTradeDir] = useState<'long' | 'short'>('long');
  const [tradeNote, setTradeNote] = useState('');

  const [showWarmupDetail, setShowWarmupDetail] = useState(false);

  const marketType: MarketType = activeChart.marketType || 'spot';
  const progressPct = useMemo(() => {
    if (slice.totalBars <= 1 || slice.currentIndex < 0) return 0;
    return Math.max(0, Math.min(100, (slice.currentIndex / (slice.totalBars - 1)) * 100));
  }, [slice.currentIndex, slice.totalBars]);

  const unreadyIndicators = useMemo(
    () => warmupReport.filter((w) => !w.ready),
    [warmupReport]
  );

  const tsLabel = useMemo(
    () => formatReplayTimestamp(slice.currentTimestampMs ?? replay.currentTimestampMs, replay.timezone, marketType),
    [slice.currentTimestampMs, replay.currentTimestampMs, replay.timezone, marketType]
  );

  const submitAnnotation = (e: React.FormEvent) => {
    e.preventDefault();
    const ts = slice.currentTimestampMs ?? replay.currentTimestampMs;
    if (ts == null) return;
    if (!noteTitle.trim() && !noteBody.trim()) return;
    onAddAnnotation({
      timestampMs: ts,
      price: lastClosePrice,
      symbol: activeChart.symbol,
      timeframe: activeChart.tf,
      category: noteCat,
      title: noteTitle.trim() || `${noteCat.toUpperCase()} note`,
      body: noteBody.trim(),
      tags: noteTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    });
    setNoteTitle('');
    setNoteBody('');
    setNoteTags('');
    setNoteOpen(false);
  };

  const submitQuickTrade = (e: React.FormEvent) => {
    e.preventDefault();
    onQuickLogTrade(tradeDir, tradeNote.trim());
    setTradeNote('');
    setTradeOpen(false);
  };

  if (!replay.active) return null;

  return (
    <div className="mevo-replay-bar relative flex flex-wrap items-center gap-2 px-3 py-1.5 text-[12px] bg-[#101220]/76 backdrop-blur-xl border-t border-b border-amber-500/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_-4px_24px_rgba(99,102,241,0.1)]">
      {/* Replay Identity Badge */}
      <div className="flex items-center gap-2 pr-2 border-r border-white/10">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-amber-300 uppercase">
          <span className={`inline-block w-1.5 h-1.5 rounded-full ${replay.playing ? 'bg-amber-400 animate-pulse' : 'bg-amber-500/70'}`} />
          REPLAY
        </span>
        <span className="mono text-[11.5px] text-slate-200 font-semibold">
          {activeChart.symbol} · {activeChart.tf}
        </span>
        {sessionName && (
          <span className="max-w-[140px] truncate text-[11px] text-purple-300/90" title={sessionName}>
            {sessionName}
          </span>
        )}
      </div>

      {/* Deterministic Transport Controls */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => onJumpBoundary('start')}
          title="Jump to start of coverage (Home)"
          className="px-2 py-1 rounded bg-white/[0.04] hover:bg-white/[0.1] text-slate-200 mono text-[11.5px]"
        >
          |&lt;
        </button>
        <button
          type="button"
          onClick={() => onJumpSession('prev')}
          title="Previous trading session (Shift+Left)"
          className="px-2 py-1 rounded bg-white/[0.04] hover:bg-white/[0.1] text-slate-200 mono text-[11.5px]"
        >
          ⏮
        </button>
        <button
          type="button"
          onClick={() => onStep(-1)}
          title="Step back 1 candle (ArrowLeft)"
          className="px-2 py-1 rounded bg-white/[0.04] hover:bg-white/[0.1] text-slate-200 mono text-[12px]"
        >
          ‹
        </button>
        <button
          type="button"
          onClick={onPlayPause}
          title={replay.playing ? 'Pause replay (Space)' : 'Play / Resume replay (Space)'}
          className="px-2.5 py-1 rounded bg-amber-500/24 hover:bg-amber-500/34 border-0 text-amber-200 font-semibold text-[11.5px] min-w-[66px]"
        >
          {replay.playing ? '❚❚ Pause' : '▶ Play'}
        </button>
        <button
          type="button"
          onClick={() => onStep(1)}
          title="Step forward 1 candle (ArrowRight)"
          className="px-2 py-1 rounded bg-white/[0.04] hover:bg-white/[0.1] text-slate-200 mono text-[12px]"
        >
          ›
        </button>
        <button
          type="button"
          onClick={() => onJumpSession('next')}
          title="Next trading session (Shift+Right)"
          className="px-2 py-1 rounded bg-white/[0.04] hover:bg-white/[0.1] text-slate-200 mono text-[11.5px]"
        >
          ⏭
        </button>
        <button
          type="button"
          onClick={() => onJumpBoundary('end')}
          title="Jump to latest loaded historical candle (End)"
          className="px-2 py-1 rounded bg-white/[0.04] hover:bg-white/[0.1] text-slate-200 mono text-[11.5px]"
        >
          &gt;|
        </button>
      </div>

      {/* Speed selector */}
      <select
        value={replay.speedMs}
        onChange={(e) => onSpeedChange(Number(e.target.value))}
        title="Replay playback speed"
        className="px-2 py-1 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-amber-200 mono tabular-nums text-[11.5px] cursor-pointer"
      >
        {REPLAY_SPEED_OPTIONS.map((opt) => (
          <option key={opt.intervalMs} value={opt.intervalMs}>
            {opt.label}
          </option>
        ))}
      </select>

      {/* Progress Scrubber */}
      <div className="flex items-center gap-2 flex-1 min-w-[160px] max-w-[340px]">
        <input
          type="range"
          min={0}
          max={100}
          step={0.1}
          value={progressPct}
          onChange={(e) => onScrubToPercent(Number(e.target.value))}
          title="Scrub historical timeline (no look-ahead)"
          className="w-full accent-amber-400 cursor-pointer h-1"
        />
        <span className="mono tabular-nums text-[11px] text-slate-400 whitespace-nowrap">
          {slice.currentIndex >= 0 ? slice.currentIndex + 1 : 0}/{slice.totalBars}
        </span>
      </div>

      {/* Timestamp readout */}
      <span className="mono tabular-nums text-[11.5px] text-amber-200/90 whitespace-nowrap px-2 py-0.5 rounded bg-white/[0.03]">
        {tsLabel}
      </span>

      {/* Data Integrity Indicators */}
      {gapsCount > 0 && (
        <span
          className="mono tabular-nums text-[11px] px-2 py-0.5 rounded bg-amber-500/18 text-amber-300 border-0"
          title="Genuine missing intervals detected in loaded history (missing bars are not fabricated)"
        >
          {gapsCount} GAP{gapsCount > 1 ? 'S' : ''}
        </span>
      )}
      {slice.hasGapBeforeCurrent && (
        <span className="mono tabular-nums text-[11px] px-2 py-0.5 rounded bg-rose-500/18 text-rose-300 border-0">
          JUMP {Math.round(slice.currentGapMs / 60000)}m
        </span>
      )}
      {unreadyIndicators.length > 0 && (
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowWarmupDetail((v) => !v)}
            className="mono tabular-nums text-[11px] px-2 py-0.5 rounded bg-purple-500/18 text-purple-200 border-0 hover:bg-purple-500/28"
            title="Click to inspect indicators still warming up at current replay bar"
          >
            WARMUP ({unreadyIndicators.length})
          </button>
          {showWarmupDetail && (
            <div className="absolute bottom-8 left-0 z-40 w-68 rounded bg-[#0A0C16]/90 backdrop-blur-2xl border-0 p-3 shadow-[inset_0_1px_0_rgba(167,139,250,0.3),0_16px_44px_rgba(0,0,0,0.85)] text-[11.5px]">
              <div className="font-semibold text-purple-200 mb-1.5 flex justify-between">
                <span>Indicator Warm-Up Status</span>
                <button type="button" onClick={() => setShowWarmupDetail(false)} className="text-slate-400 hover:text-white">×</button>
              </div>
              <div className="space-y-1 max-h-40 overflow-y-auto">
                {warmupReport.map((w) => (
                  <div key={`${w.id}_${w.label}`} className="flex justify-between mono tabular-nums text-[11px]">
                    <span className={w.ready ? 'text-emerald-300' : 'text-amber-300'}>{w.label}</span>
                    <span className="text-slate-400">
                      {w.availableBars}/{w.requiredBars} bars {w.ready ? '✓' : '…'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Sync / Markers / Research Actions */}
      <div className="flex items-center gap-1 ml-auto">
        <button
          type="button"
          onClick={onToggleMultiSync}
          title="Synchronize all visible charts to the active replay timestamp"
          className={`px-2 py-1 rounded text-[11.5px] font-medium border-0 ${
            replay.multiChartSync
              ? 'bg-purple-500/24 text-purple-200'
              : 'bg-white/[0.04] text-slate-400 hover:bg-white/[0.08]'
          }`}
        >
          Sync
        </button>
        <button
          type="button"
          onClick={onToggleMarkers}
          title="Show/hide historical journal, annotation, alert & event markers on chart"
          className={`px-2 py-1 rounded text-[11.5px] font-medium border-0 ${
            replay.showMarkers
              ? 'bg-amber-500/20 text-amber-200'
              : 'bg-white/[0.04] text-slate-400 hover:bg-white/[0.08]'
          }`}
        >
          Markers
        </button>

        {/* Quick Hypothetical Trade Logger */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setTradeOpen((v) => !v);
              setNoteOpen(false);
            }}
            className="px-2 py-1 rounded bg-emerald-500/18 hover:bg-emerald-500/28 border-0 text-emerald-200 text-[11.5px] font-semibold"
            title="Log a HYPOTHETICAL REPLAY trade into the Trading Journal at the current replay bar"
          >
            + Trade
          </button>
          {tradeOpen && (
            <form
              onSubmit={submitQuickTrade}
              className="absolute bottom-9 right-0 z-40 w-68 rounded bg-[#0A0C16]/90 backdrop-blur-2xl border-0 p-3 shadow-[inset_0_1px_0_rgba(52,211,153,0.3),0_16px_44px_rgba(0,0,0,0.85)] space-y-2"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-emerald-300 uppercase tracking-wider">
                  Hypothetical Replay Trade
                </span>
                <button type="button" onClick={() => setTradeOpen(false)} className="text-slate-400 hover:text-white">×</button>
              </div>
              <div className="text-[11px] text-slate-400 mono tabular-nums">
                {activeChart.symbol} @ {lastClosePrice != null ? lastClosePrice.toPrecision(6) : '—'} (no real order)
              </div>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setTradeDir('long')}
                  className={`flex-1 py-1.5 rounded text-[11.5px] font-semibold border-0 ${
                    tradeDir === 'long'
                      ? 'bg-emerald-500/28 text-emerald-200'
                      : 'bg-white/[0.04] text-slate-400 hover:bg-white/[0.08]'
                  }`}
                >
                  LONG
                </button>
                <button
                  type="button"
                  onClick={() => setTradeDir('short')}
                  className={`flex-1 py-1.5 rounded text-[11.5px] font-semibold border-0 ${
                    tradeDir === 'short'
                      ? 'bg-rose-500/28 text-rose-200'
                      : 'bg-white/[0.04] text-slate-400 hover:bg-white/[0.08]'
                  }`}
                >
                  SHORT
                </button>
              </div>
              <input
                type="text"
                value={tradeNote}
                onChange={(e) => setTradeNote(e.target.value)}
                placeholder="Pre-trade thesis / rationale…"
                className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px] text-slate-100"
              />
              <button
                type="submit"
                className="w-full py-1.5 rounded bg-emerald-500/28 hover:bg-emerald-500/38 border-0 text-emerald-100 text-[12px] font-semibold"
              >
                Log to Journal (Hypothetical)
              </button>
            </form>
          )}
        </div>

        {/* Quick Annotation Popover */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setNoteOpen((v) => !v);
              setTradeOpen(false);
            }}
            className="px-2 py-1 rounded bg-purple-500/18 hover:bg-purple-500/28 border-0 text-purple-200 text-[11.5px] font-semibold"
            title="Attach a timestamped replay annotation at the current bar"
          >
            + Note
          </button>
          {noteOpen && (
            <form
              onSubmit={submitAnnotation}
              className="absolute bottom-9 right-0 z-40 w-76 rounded bg-[#0A0C16]/90 backdrop-blur-2xl border-0 p-3 shadow-[inset_0_1px_0_rgba(167,139,250,0.3),0_16px_44px_rgba(0,0,0,0.85)] space-y-2"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-purple-300 uppercase tracking-wider">
                  Replay Annotation
                </span>
                <button type="button" onClick={() => setNoteOpen(false)} className="text-slate-400 hover:text-white">×</button>
              </div>
              <select
                value={noteCat}
                onChange={(e) => setNoteCat(e.target.value as ReplayAnnotation['category'])}
                className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px] text-slate-100"
              >
                <option value="observation">Market Observation</option>
                <option value="structure">Market Structure</option>
                <option value="execution">Execution Study</option>
                <option value="risk">Risk Event</option>
                <option value="hypothesis">Hypothesis</option>
              </select>
              <input
                type="text"
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="Headline…"
                className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px] text-slate-100"
              />
              <textarea
                rows={3}
                value={noteBody}
                onChange={(e) => setNoteBody(e.target.value)}
                placeholder="Describe observed price action (avoid hindsight bias)…"
                className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px] text-slate-100 resize-none"
              />
              <input
                type="text"
                value={noteTags}
                onChange={(e) => setNoteTags(e.target.value)}
                placeholder="Tags (comma-separated)…"
                className="w-full px-2.5 py-1.5 rounded bg-[#080B14]/75 border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus:outline-none text-[12px] text-slate-100"
              />
              <button
                type="submit"
                className="w-full py-1.5 rounded bg-purple-500/28 hover:bg-purple-500/38 border-0 text-purple-100 text-[12px] font-semibold"
              >
                Pin Annotation to Bar
              </button>
            </form>
          )}
        </div>

        <button
          type="button"
          onClick={onSaveSession}
          className="px-2 py-1 rounded bg-white/[0.05] hover:bg-white/[0.11] border-0 text-slate-200 text-[11.5px]"
          title="Save current replay session state"
        >
          Save
        </button>
        <button
          type="button"
          onClick={onOpenSessions}
          className="px-2 py-1 rounded bg-white/[0.05] hover:bg-white/[0.11] border-0 text-slate-200 text-[11.5px]"
          title="Browse, resume, compare, import or export saved replay sessions"
        >
          Sessions
        </button>
        <button
          type="button"
          onClick={onExit}
          className="px-2.5 py-1 rounded bg-rose-500/18 hover:bg-rose-500/28 border-0 text-rose-200 text-[11.5px] font-semibold"
          title="Exit replay and return to live chart view"
        >
          Exit
        </button>
      </div>
    </div>
  );
};
