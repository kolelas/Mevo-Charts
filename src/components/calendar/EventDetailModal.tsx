// src/components/calendar/EventDetailModal.tsx
// MEVO CHARTS — Institutional Event Detail Modal & Alert Configurator

import React, { useState, useEffect } from 'react';
import {
  CalendarEvent,
  calendarAlertEngine,
  saveEventNote,
  loadEventNotes,
  CalendarEventAlertConfig
} from '../../engine/calendar';
import {
  X,
  Bell,
  BellOff,
  Calendar,
  Clock,
  Globe,
  TrendingUp,
  ShieldCheck,
  CheckCircle2
} from 'lucide-react';

interface EventDetailModalProps {
  event: CalendarEvent | null;
  isOpen: boolean;
  onClose: () => void;
  onSelectSymbol?: (symbol: string) => void;
  activeSymbol?: string;
}

export const EventDetailModal: React.FC<EventDetailModalProps> = ({
  event,
  isOpen,
  onClose,
  onSelectSymbol,
  activeSymbol
}) => {
  const [hasAlert, setHasAlert] = useState<boolean>(false);
  const [existingAlert, setExistingAlert] = useState<CalendarEventAlertConfig | null>(null);
  const [leadTimeMinutes, setLeadTimeMinutes] = useState<number>(15);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [desktopEnabled, setDesktopEnabled] = useState<boolean>(true);
  const [userNote, setUserNote] = useState<string>('');
  const [noteSaved, setNoteSaved] = useState<boolean>(false);

  useEffect(() => {
    if (!event) return;
    const alertList = calendarAlertEngine.getAlerts();
    const found = alertList.find(a => a.eventId === event.id);
    if (found) {
      setHasAlert(true);
      setExistingAlert(found);
      setLeadTimeMinutes(found.leadTimeMinutes);
    } else {
      setHasAlert(false);
      setExistingAlert(null);
      setLeadTimeMinutes(15);
    }

    const notes = loadEventNotes();
    setUserNote(notes[event.id] || '');
    setNoteSaved(false);
  }, [event]);

  if (!isOpen || !event) return null;

  const handleToggleAlert = () => {
    if (hasAlert) {
      calendarAlertEngine.removeAlertByEventId(event.id);
      setHasAlert(false);
      setExistingAlert(null);
    } else {
      const created = calendarAlertEngine.addAlert({
        eventId: event.id,
        eventTitle: event.title,
        eventTimestampMs: event.timestampMs,
        country: event.country,
        currency: event.currency,
        impact: event.impact,
        leadTimeMinutes,
        alertOnRelease: true,
        soundEnabled,
        desktopEnabled,
        affectedSymbols: event.affectedSymbols,
        lastKnownProvenance: event.provenance
      });
      setHasAlert(true);
      setExistingAlert(created);
    }
  };

  const handleSaveNote = () => {
    saveEventNote(event.id, userNote);
    setNoteSaved(true);
    setTimeout(() => setNoteSaved(false), 2000);
  };

  const formattedDate = new Date(event.timestampMs).toLocaleDateString(undefined, {
    weekday: 'long',
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });

  const formattedTime = new Date(event.timestampMs).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short'
  });

  const isHigh = event.impact === 'high';
  const isMed = event.impact === 'medium';
  const impactColor = isHigh
    ? 'text-rose-400 bg-rose-500/10 border-rose-500/30'
    : isMed
    ? 'text-amber-400 bg-amber-500/10 border-amber-500/30'
    : 'text-slate-400 bg-slate-500/10 border-slate-500/30';

  return (
    <div className="mevo-module-overlay fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-150">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: isolates dialog content clicks from backdrop dismissal */}
      <div
        role="presentation"
        className="bg-[#0B0C14] border border-white/[0.08] rounded-lg max-w-2xl w-full shadow-2xl flex flex-col max-h-[90vh] overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 border-b border-white/[0.07] flex items-start justify-between bg-[#0F101A]">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className={`px-2 py-0.5 text-xs font-semibold uppercase tracking-wider rounded border ${impactColor}`}>
                {event.impact} IMPACT
              </span>
              <span className="px-2 py-0.5 text-xs font-mono font-medium text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded">
                {event.currency}
              </span>
              <span className="text-xs text-white/50 uppercase tracking-wider">
                {event.category.replace('_', ' ')}
              </span>
              <span
                className={`text-xs px-1.5 py-0.5 rounded border ${
                  event.provenance === 'cached_stale'
                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                    : event.provenance === 'cached_fresh'
                    ? 'bg-cyan-500/10 text-cyan-300 border-cyan-500/20'
                    : event.provenance === 'live_verified'
                    ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20'
                    : 'bg-white/5 text-white/50 border-white/10'
                }`}
              >
                {event.provenance === 'live_verified'
                  ? 'Live Verified Feed'
                  : event.provenance === 'cached_fresh'
                  ? 'Cached Feed'
                  : event.provenance === 'cached_stale'
                  ? 'Stale Cached Feed'
                  : event.provenance === 'historical_verified'
                  ? 'Historical DB'
                  : 'Reference'}
              </span>
            </div>
            <h2 className="text-lg font-bold text-white tracking-tight">{event.title}</h2>
            <div className="flex items-center gap-3 text-xs text-white/60">
              <span className="flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-white/40" />
                {formattedDate}
              </span>
              <span className="flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-white/40" />
                {formattedTime}
              </span>
              <span className="flex items-center gap-1">
                <Globe className="w-3.5 h-3.5 text-white/40" />
                {event.country}
              </span>
            </div>
          </div>
          <button type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-white/40 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 overflow-y-auto space-y-5 text-sm custom-scrollbar">
          {/* Numbers Grid */}
          <div className="grid grid-cols-3 gap-3">
            <div className="p-3 rounded-lg bg-white/[0.03] border border-white/5">
              <div className="text-[11px] font-semibold text-white/50 uppercase tracking-wider mb-1">
                Actual
              </div>
              <div className={`text-[20px] font-bold font-mono tabular-nums ${event.actual ? 'text-white' : 'text-white/30'}`}>
                {event.actual || '—'}
              </div>
              <div className="text-[11px] text-white/45 mt-1">
                {event.actual ? (event.status === 'released' ? 'Reported print' : 'Preliminary') : 'Awaiting release'}
              </div>
            </div>

            <div className="p-3 rounded-lg bg-white/[0.03] border border-white/5">
              <div className="text-[11px] font-semibold text-white/50 uppercase tracking-wider mb-1">
                Forecast Consensus
              </div>
              <div className="text-[20px] font-bold font-mono tabular-nums text-cyan-400">
                {event.forecast || '—'}
              </div>
              <div className="text-[11px] text-white/45 mt-1">
                Market median expectation
              </div>
            </div>

            <div className="p-3 rounded-lg bg-white/[0.03] border border-white/5">
              <div className="text-[11px] font-semibold text-white/50 uppercase tracking-wider mb-1">
                Previous
              </div>
              <div className="text-[20px] font-bold font-mono tabular-nums text-white/75">
                {event.previous || '—'}
              </div>
              <div className="text-[11px] text-white/45 mt-1">
                Prior release baseline
              </div>
            </div>
          </div>

          {/* Surprise Analysis */}
          {event.surprise && (
            <div className="p-3.5 rounded-lg bg-white/[0.02] border border-white/10 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white/70 uppercase tracking-wider flex items-center gap-1.5">
                  <TrendingUp className="w-4 h-4 text-emerald-400" />
                  Consensus Deviation & Surprise Metric
                </span>
                <span
                  className={`px-2 py-0.5 rounded text-xs font-bold font-mono ${
                    event.surprise.direction === 'positive'
                      ? 'text-emerald-400 bg-emerald-500/10 border border-emerald-500/20'
                      : event.surprise.direction === 'negative'
                      ? 'text-rose-400 bg-rose-500/10 border border-rose-500/20'
                      : 'text-slate-300 bg-slate-500/10 border border-slate-500/20'
                  }`}
                >
                  {event.surprise.formattedDiff} ({event.surprise.direction.toUpperCase()})
                </span>
              </div>
              <p className="text-xs text-white/80 leading-relaxed font-sans">
                {event.surprise.economicMeaning}
              </p>
              <div className="text-[11px] text-white/40 italic">
                {event.surprise.explanation}
              </div>
            </div>
          )}

          {/* Affected Instruments */}
          {event.affectedSymbols && event.affectedSymbols.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-white/50 uppercase tracking-wider">
                Relevant Instruments in MEVO Charts
              </div>
              <div className="flex flex-wrap gap-1.5">
                {event.affectedSymbols.map(sym => (
                  <button type="button"
                    key={sym}
                    onClick={() => onSelectSymbol && onSelectSymbol(sym)}
                    className={`px-2.5 py-1 rounded text-xs font-mono font-medium transition-all ${
                      activeSymbol === sym
                        ? 'bg-indigo-500/25 text-indigo-200 border border-indigo-400/40'
                        : 'bg-white/[0.04] hover:bg-white/[0.08] text-white/80 hover:text-white border border-white/[0.08]'
                    }`}
                  >
                    {sym}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Alert Configuration Bridge */}
          <div className="p-4 rounded bg-indigo-950/20 border border-indigo-500/20 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-indigo-400" />
                <span className="font-semibold text-white text-xs uppercase tracking-wider">
                  Event Notification Alert
                </span>
              </div>
              <button type="button"
                onClick={handleToggleAlert}
                className={`px-3 py-1 text-xs font-semibold rounded flex items-center gap-1.5 transition-all ${
                  hasAlert
                    ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30 hover:bg-rose-500/30'
                    : 'bg-indigo-500/30 text-indigo-100 border border-indigo-400/40 hover:bg-indigo-500/40'
                }`}
              >
                {hasAlert ? (
                  <>
                    <BellOff className="w-3.5 h-3.5" /> Remove Alert
                  </>
                ) : (
                  <>
                    <Bell className="w-3.5 h-3.5" /> Enable Alert
                  </>
                )}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label htmlFor="event-lead-time-select" className="text-white/60 block mb-1">Lead Time Notification:</label>
                <select
                  id="event-lead-time-select"
                  disabled={hasAlert}
                  value={leadTimeMinutes}
                  onChange={e => setLeadTimeMinutes(Number(e.target.value))}
                  className="w-full bg-[#16181f] border border-white/10 rounded px-2.5 py-1.5 text-white/90 disabled:opacity-50"
                >
                  <option value={5}>5 minutes before</option>
                  <option value={15}>15 minutes before</option>
                  <option value={30}>30 minutes before</option>
                  <option value={60}>1 hour before</option>
                  <option value={0}>At moment of release</option>
                </select>
              </div>

              <div className="space-y-1.5 pt-4">
                <label className="flex items-center gap-2 text-white/70 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={soundEnabled}
                    onChange={e => setSoundEnabled(e.target.checked)}
                    className="rounded bg-black/40 border-white/20 text-blue-500 focus:ring-0"
                  />
                  <span>Audio Chime on Trigger</span>
                </label>
                <label className="flex items-center gap-2 text-white/70 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={desktopEnabled}
                    onChange={e => setDesktopEnabled(e.target.checked)}
                    className="rounded bg-black/40 border-white/20 text-blue-500 focus:ring-0"
                  />
                  <span>Desktop OS Notification</span>
                </label>
              </div>
            </div>

            {existingAlert?.suppressedReason && (
              <div className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded px-2.5 py-1.5">
                {existingAlert.suppressedReason}
              </div>
            )}
            {existingAlert?.isTriggered && existingAlert.lastTriggerProvenance && (
              <div className="text-[11px] text-white/60 bg-white/[0.03] border border-white/10 rounded px-2.5 py-1.5">
                Last triggered using provenance: <strong className="font-mono text-white/80">{existingAlert.lastTriggerProvenance}</strong>
                {existingAlert.lastTriggerFeedStatus ? ` (feed: ${existingAlert.lastTriggerFeedStatus})` : ''}
              </div>
            )}

            <div className="flex items-center gap-1.5 text-[11px] text-white/40 pt-1 border-t border-white/5">
              <ShieldCheck className="w-3.5 h-3.5 text-blue-400/80" />
              <span>
                Informational alert only. MEVO Charts strictly does not execute automated broker orders.
              </span>
            </div>
          </div>

          {/* User Notes */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="event-analyst-notes" className="text-xs font-semibold text-white/50 uppercase tracking-wider">
                Analyst / Desk Notes
              </label>
              {noteSaved && (
                <span className="text-[11px] text-emerald-400 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" /> Saved
                </span>
              )}
            </div>
            <textarea
              id="event-analyst-notes"
              rows={2}
              value={userNote}
              onChange={e => setUserNote(e.target.value)}
              placeholder="Record your desk thesis, positioning notes, or key surprise triggers..."
              className="w-full bg-[#16181f] border border-white/10 rounded-lg p-2.5 text-xs text-white placeholder-white/30 focus:outline-none focus:border-blue-500 resize-none"
            />
            <div className="flex justify-end">
              <button type="button"
                onClick={handleSaveNote}
                className="px-3 py-1 bg-white/10 hover:bg-white/15 text-white/90 text-xs font-medium rounded transition-colors"
              >
                Save Note
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-3.5 border-t border-white/10 bg-white/[0.02] flex items-center justify-between text-xs text-white/40">
          <div>Provider: {event.provider}</div>
          <button type="button"
            onClick={onClose}
            className="px-4 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded-lg transition-colors font-medium"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
