// src/components/calendar/CalendarWorkspace.tsx
// MEVO CHARTS — Institutional Macroeconomic Calendar Workspace

import React, { useState, useEffect, useMemo } from 'react';
import {
  CalendarEvent,
  CalendarFeedHealth,
  CalendarFilterOptions,
  DEFAULT_CALENDAR_FILTERS,
  TimeRangeOption,
  EventImpact,
  calendarEngineManager,
  calendarAlertEngine
} from '../../engine/calendar';
import { EventDetailModal } from './EventDetailModal';
import {
  Calendar,
  Search,
  Bell,
  RefreshCw,
  Download,
  AlertCircle,
  ExternalLink,
  Layers,
  TrendingUp
} from 'lucide-react';

interface CalendarWorkspaceProps {
  activeSymbol?: string;
  onSelectSymbol?: (symbol: string) => void;
  onFocusEventOnChart?: (event: CalendarEvent) => void;
  compact?: boolean;
}

export const CalendarWorkspace: React.FC<CalendarWorkspaceProps> = ({
  activeSymbol = 'BTCUSDT',
  onSelectSymbol,
  onFocusEventOnChart,
  compact = false
}) => {
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [filters, setFilters] = useState<CalendarFilterOptions>(DEFAULT_CALENDAR_FILTERS);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [filterSymbolOnly, setFilterSymbolOnly] = useState<boolean>(false);
  const [onlySurprise, setOnlySurprise] = useState<boolean>(false);
  const [activeAlerts, setActiveAlerts] = useState<string[]>([]);
  const [providerError, setProviderError] = useState<string | null>(null);
  const [feedHealth, setFeedHealth] = useState<CalendarFeedHealth>(() =>
    calendarEngineManager.getFeedHealth()
  );

  // Load and subscribe to manager
  useEffect(() => {
    setEvents(calendarEngineManager.getAllEvents());
    setIsLoading(calendarEngineManager.getIsLoading());
    setProviderError(calendarEngineManager.getLastError());
    setFeedHealth(calendarEngineManager.getFeedHealth());

    const unsubscribe = calendarEngineManager.subscribe((updated) => {
      setEvents(updated);
      setProviderError(calendarEngineManager.getLastError());
      setFeedHealth(calendarEngineManager.getFeedHealth());
      setIsLoading(false);
    });

    const refreshAlerts = () => {
      const alerts = calendarAlertEngine.getAlerts();
      setActiveAlerts(alerts.map(a => a.eventId));
    };

    refreshAlerts();
    const unsubAlerts = calendarAlertEngine.subscribe(() => {
      refreshAlerts();
    });

    return () => {
      unsubscribe();
      unsubAlerts();
    };
  }, []);

  const handleRefresh = async () => {
    setIsLoading(true);
    await calendarEngineManager.refresh(true);
    setProviderError(calendarEngineManager.getLastError());
    setFeedHealth(calendarEngineManager.getFeedHealth());
  };

  const handleTimeRangeChange = (range: TimeRangeOption) => {
    setFilters(prev => ({ ...prev, timeRange: range }));
  };

  const toggleImpact = (impact: EventImpact) => {
    setFilters(prev => {
      const exists = prev.impacts.includes(impact);
      const impacts = exists
        ? prev.impacts.filter(i => i !== impact)
        : [...prev.impacts, impact];
      return { ...prev, impacts };
    });
  };

  const toggleCurrency = (currency: string) => {
    setFilters(prev => {
      const exists = prev.currencies.includes(currency);
      const currencies = exists
        ? prev.currencies.filter(c => c !== currency)
        : [...prev.currencies, currency];
      return { ...prev, currencies };
    });
  };

  // Filtered dataset
  const filteredEvents = useMemo(() => {
    void events.length;
    const effectiveFilters: CalendarFilterOptions = {
      ...filters,
      symbolFilter: filterSymbolOnly ? activeSymbol : undefined,
      onlyWithSurprise: onlySurprise
    };
    return calendarEngineManager.filterEvents(effectiveFilters);
  }, [events, filters, filterSymbolOnly, activeSymbol, onlySurprise]);

  // Statistics
  const stats = useMemo(() => {
    const high = filteredEvents.filter(e => e.impact === 'high').length;
    const released = filteredEvents.filter(e => e.status === 'released').length;
    const surprises = filteredEvents.filter(e => !!e.surprise).length;
    return { total: filteredEvents.length, high, released, surprises };
  }, [filteredEvents]);

  // Export CSV (neutralizing spreadsheet formula prefixes)
  const handleExportCsv = () => {
    if (filteredEvents.length === 0) return;
    const esc = (v: unknown) => {
      let s = String(v ?? '');
      if (/^[\t\r ]*[=+@\t\r]|^[\t\r ]*-(?![0-9]+(?:\.[0-9]+)?$)/.test(s)) {
        s = `'${s}`;
      }
      return `"${s.replace(/"/g, '""')}"`;
    };
    const headers = ['Datetime', 'Country', 'Currency', 'Impact', 'Title', 'Actual', 'Forecast', 'Previous', 'Surprise'];
    const rows = filteredEvents.map(e => [
      esc(e.datetime),
      esc(e.country),
      esc(e.currency),
      esc(e.impact),
      esc(e.title),
      esc(e.actual || ''),
      esc(e.forecast || ''),
      esc(e.previous || ''),
      esc(e.surprise?.formattedDiff || '')
    ]);
    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `mevo_macro_calendar_${filters.timeRange}_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'AUD', 'NZD', 'CHF', 'ZAR', 'CNY', 'CRYPTO'];

  return (
    <div className="flex flex-col h-full w-full bg-[#0A0B12] text-white select-none overflow-hidden">
      {/* Top Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-3 py-2 border-b border-white/[0.07] bg-[#0D0E17]">
        {/* Left: Time range & search */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Time range selector */}
          <div className="flex items-center bg-[#10111B] p-0.5 rounded border border-white/[0.07] text-xs">
            {(['today', 'tomorrow', 'this_week', 'next_week'] as TimeRangeOption[]).map(tr => (
              <button type="button"
                key={tr}
                onClick={() => handleTimeRangeChange(tr)}
                className={`px-2.5 py-1 rounded-sm font-medium transition-all ${
                  filters.timeRange === tr
                    ? 'bg-indigo-500/20 text-indigo-200 border border-indigo-400/30'
                    : 'text-white/60 hover:text-white border border-transparent'
                }`}
              >
                {tr === 'today' ? 'Today' : tr === 'tomorrow' ? 'Tomorrow' : tr === 'this_week' ? 'This Week' : 'Next Week'}
              </button>
            ))}
          </div>

          {/* Impact filters */}
          <div className="flex items-center gap-1">
            <button type="button"
              onClick={() => toggleImpact('high')}
              className={`px-2 py-0.5 rounded text-xs font-semibold uppercase tracking-wider border transition-all ${
                filters.impacts.includes('high')
                  ? 'bg-rose-500/20 text-rose-400 border-rose-500/40 shadow-sm'
                  : 'bg-white/5 text-white/30 border-white/5'
              }`}
            >
              High
            </button>
            <button type="button"
              onClick={() => toggleImpact('medium')}
              className={`px-2 py-0.5 rounded text-xs font-semibold uppercase tracking-wider border transition-all ${
                filters.impacts.includes('medium')
                  ? 'bg-amber-500/20 text-amber-400 border-amber-500/40 shadow-sm'
                  : 'bg-white/5 text-white/30 border-white/5'
              }`}
            >
              Med
            </button>
            <button type="button"
              onClick={() => toggleImpact('low')}
              className={`px-2 py-0.5 rounded text-xs font-semibold uppercase tracking-wider border transition-all ${
                filters.impacts.includes('low')
                  ? 'bg-slate-500/20 text-slate-300 border-slate-500/40 shadow-sm'
                  : 'bg-white/5 text-white/30 border-white/5'
              }`}
            >
              Low
            </button>
          </div>

          {/* Search box */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-white/40" />
            <input
              type="text"
              placeholder="Filter releases (CPI, Rate, NFP)..."
              value={filters.search}
              onChange={e => setFilters(prev => ({ ...prev, search: e.target.value }))}
              className="pl-8 pr-3 py-1 bg-[#10111B] border border-white/[0.08] rounded text-xs text-white placeholder-white/30 focus:outline-none focus:border-indigo-400/60 w-44"
            />
          </div>
        </div>

        {/* Right: Quick toggles & actions */}
        <div className="flex items-center gap-2">
          {/* Active symbol toggle */}
          <button type="button"
            onClick={() => setFilterSymbolOnly(p => !p)}
            className={`px-2.5 py-1 text-xs rounded border flex items-center gap-1.5 transition-all ${
              filterSymbolOnly
                ? 'bg-indigo-500/20 text-indigo-300 border-indigo-400/40'
                : 'bg-white/[0.04] text-white/60 border-white/[0.08] hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Symbol: {activeSymbol}</span>
          </button>

          {/* Surprise toggle */}
          <button type="button"
            onClick={() => setOnlySurprise(p => !p)}
            className={`px-2.5 py-1 text-xs rounded border flex items-center gap-1.5 transition-all ${
              onlySurprise
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
                : 'bg-white/[0.04] text-white/60 border-white/[0.08] hover:text-white'
            }`}
          >
            <TrendingUp className="w-3.5 h-3.5" />
            <span>Surprises Only</span>
          </button>

          {/* Refresh button */}
          <button type="button"
            onClick={handleRefresh}
            disabled={isLoading}
            className="p-1.5 rounded bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-white/70 hover:text-white transition-all disabled:opacity-50"
            title="Refresh macro releases"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-indigo-400' : ''}`} />
          </button>

          {/* Export CSV */}
          <button type="button"
            onClick={handleExportCsv}
            className="p-1.5 rounded bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-white/70 hover:text-white transition-all"
            title="Export view to CSV"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Currency Strip */}
      <div className="flex items-center gap-1.5 px-3 py-2 border-b border-white/[0.06] bg-[#0B0C14] overflow-x-auto custom-scrollbar">
        <span className="text-[11px] uppercase font-semibold tracking-wider text-white/45 mr-1 shrink-0">Jurisdictions:</span>
        {CURRENCIES.map(curr => {
          const isSelected = filters.currencies.includes(curr);
          return (
            <button type="button"
              key={curr}
              onClick={() => toggleCurrency(curr)}
              className={`px-2 py-0.5 text-[11.5px] font-mono rounded shrink-0 transition-all ${
                isSelected
                  ? 'bg-white/15 text-white font-medium border border-white/20'
                  : 'bg-white/[0.03] text-white/45 hover:text-white/75 border border-white/5'
              }`}
            >
              {curr}
            </button>
          );
        })}

        {/* Stats summary & feed health badge */}
        <div className="ml-auto text-[11.5px] text-white/55 shrink-0 flex items-center gap-2.5 tabular-nums">
          <span
            className={`px-2 py-0.5 rounded border text-[11px] font-mono uppercase tracking-wider ${
              feedHealth.status === 'live'
                ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                : feedHealth.status === 'cached_fresh'
                ? 'bg-cyan-500/10 text-cyan-300 border-cyan-500/30'
                : feedHealth.status === 'cached_stale'
                ? 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                : feedHealth.status === 'historical_only'
                ? 'bg-amber-500/10 text-amber-200 border-amber-500/30'
                : 'bg-rose-500/10 text-rose-300 border-rose-500/30'
            }`}
            title={
              `Macro Events Feed: ${feedHealth.status}` +
              (feedHealth.eventsStatus != null ? ` (HTTP ${feedHealth.eventsStatus})` : '') +
              (feedHealth.eventsTs ? ` · Last healthy: ${new Date(feedHealth.eventsTs).toLocaleTimeString()}` : '') +
              (feedHealth.error ? ` · ${feedHealth.error}` : '')
            }
          >
            {feedHealth.status === 'live'
              ? 'LIVE EVENTS'
              : feedHealth.status === 'cached_fresh'
              ? 'CACHED EVENTS'
              : feedHealth.status === 'cached_stale'
              ? 'STALE CACHE'
              : feedHealth.status === 'historical_only'
              ? 'HISTORICAL DB ONLY'
              : 'EVENTS UNAVAILABLE'}
            {feedHealth.eventsStatus != null && feedHealth.eventsStatus !== 200
              ? ` · HTTP ${feedHealth.eventsStatus}`
              : ''}
          </span>
          <span>Total: <strong className="text-white">{stats.total}</strong></span>
          <span>High: <strong className="text-rose-400">{stats.high}</strong></span>
          <span>Released: <strong className="text-white">{stats.released}</strong></span>
          {stats.surprises > 0 && <span>Surprises: <strong className="text-emerald-400">{stats.surprises}</strong></span>}
        </div>
      </div>

      {/* Explicit Macro Feed Health / Degradation Warning Banner */}
      {(feedHealth.status === 'cached_stale' ||
        feedHealth.status === 'historical_only' ||
        feedHealth.status === 'unavailable' ||
        providerError) && (
        <div
          className={`px-3 py-1.5 border-b text-[11px] flex items-center gap-2 ${
            feedHealth.status === 'unavailable'
              ? 'border-rose-400/20 bg-rose-500/10 text-rose-200'
              : 'border-amber-400/20 bg-amber-500/10 text-amber-200'
          }`}
        >
          <AlertCircle
            className={`w-3.5 h-3.5 shrink-0 ${
              feedHealth.status === 'unavailable' ? 'text-rose-400' : 'text-amber-400'
            }`}
          />
          <span className="truncate">
            {feedHealth.status === 'cached_stale'
              ? `Live economic calendar feed degraded (${feedHealth.error || providerError || `HTTP ${feedHealth.eventsStatus ?? 'error'}`}). Showing stale cached events${
                  feedHealth.eventsTs ? ` from ${new Date(feedHealth.eventsTs).toLocaleTimeString()}` : ''
                }${feedHealth.historicalCount > 0 ? ` plus ${feedHealth.historicalCount} offline historical records` : ''} — not newly verified live data.`
              : feedHealth.status === 'historical_only'
              ? `Live economic calendar feed unavailable (${feedHealth.error || providerError || `HTTP ${feedHealth.eventsStatus ?? 'error'}`}). Showing ${feedHealth.historicalCount} verified historical macro records only.`
              : feedHealth.status === 'unavailable'
              ? `Live economic calendar feed unavailable (${feedHealth.error || providerError || `HTTP ${feedHealth.eventsStatus ?? 'error'}`}).`
              : `Economic calendar notice: ${feedHealth.error || providerError}`}
          </span>
        </div>
      )}

      {/* Main Table Content */}
      <div className="flex-1 overflow-y-auto custom-scrollbar">
        {filteredEvents.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-48 text-white/40 space-y-2">
            <Calendar className="w-8 h-8 opacity-30" />
            <div className="text-sm">No economic releases match the selected filters.</div>
            <div className="text-xs text-white/30">Try expanding the date range or toggling all currency jurisdictions.</div>
          </div>
        ) : (
          <table className="w-full text-left text-xs border-collapse">
            <thead className="sticky top-0 bg-[#10111B] text-white/50 text-[11px] uppercase tracking-wider border-b border-white/[0.07] z-10">
              <tr>
                <th className="py-2 px-3 w-28">Time</th>
                <th className="py-2 px-2 w-16">Cur</th>
                <th className="py-2 px-2 w-16">Impact</th>
                <th className="py-2 px-3">Event Release</th>
                <th className="py-2 px-3 text-right w-24">Actual</th>
                <th className="py-2 px-3 text-right w-24">Forecast</th>
                <th className="py-2 px-3 text-right w-24">Previous</th>
                <th className="py-2 px-3 text-center w-28">Surprise</th>
                <th className="py-2 px-3 text-right w-20">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 font-sans">
              {filteredEvents.map(event => {
                const isHigh = event.impact === 'high';
                const isMed = event.impact === 'medium';
                const hasSetAlert = activeAlerts.includes(event.id);

                const timeStr = new Date(event.timestampMs).toLocaleTimeString(undefined, {
                  hour: '2-digit',
                  minute: '2-digit'
                });

                const dateStr = new Date(event.timestampMs).toLocaleDateString(undefined, {
                  month: 'short',
                  day: 'numeric'
                });

                return (
                  <tr
                    key={event.id}
                    onClick={() => setSelectedEvent(event)}
                    className="hover:bg-white/[0.04] transition-colors cursor-pointer group"
                  >
                    {/* Time */}
                    <td className="py-2.5 px-3 text-white/75 font-mono tabular-nums">
                      <div>{timeStr}</div>
                      <div className="text-[11px] text-white/45">{dateStr}</div>
                    </td>

                    {/* Currency */}
                    <td className="py-2.5 px-2">
                      <span className="font-mono font-medium px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-white/85 text-[11.5px]">
                        {event.currency}
                      </span>
                    </td>

                    {/* Impact */}
                    <td className="py-2.5 px-2">
                      <span
                        className={`text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded border ${
                          isHigh
                            ? 'text-rose-400 bg-rose-500/10 border-rose-500/20'
                            : isMed
                            ? 'text-amber-400 bg-amber-500/10 border-amber-500/20'
                            : 'text-slate-400 bg-slate-500/10 border-slate-500/20'
                        }`}
                      >
                        {event.impact}
                      </span>
                    </td>

                    {/* Event Title */}
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-white group-hover:text-blue-400 transition-colors text-[12.5px]">
                        {event.title}
                      </div>
                      <div className="text-[11px] text-white/45 flex items-center gap-1.5 mt-0.5">
                        <span>{event.category.replace('_', ' ')}</span>
                        <span>•</span>
                        <span>{event.provider}</span>
                        {event.provenance === 'cached_stale' && (
                          <span className="px-1.5 py-0 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                            Stale Cache
                          </span>
                        )}
                        {event.provenance === 'cached_fresh' && (
                          <span className="px-1.5 py-0 rounded bg-cyan-500/10 text-cyan-300 border border-cyan-500/20">
                            Cached
                          </span>
                        )}
                        {event.provenance === 'historical_verified' && (
                          <span className="px-1.5 py-0 rounded bg-white/5 text-white/55 border border-white/10">
                            Historical
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Actual */}
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold">
                      {event.actual ? (
                        <span
                          className={
                            event.surprise?.direction === 'positive'
                              ? 'text-emerald-400'
                              : event.surprise?.direction === 'negative'
                              ? 'text-rose-400'
                              : 'text-white'
                          }
                        >
                          {event.actual}
                        </span>
                      ) : (
                        <span className="text-white/20">—</span>
                      )}
                    </td>

                    {/* Forecast */}
                    <td className="py-2 px-3 text-right font-mono text-cyan-400/90">
                      {event.forecast || <span className="text-white/20">—</span>}
                    </td>

                    {/* Previous */}
                    <td className="py-2 px-3 text-right font-mono text-white/60">
                      {event.previous || <span className="text-white/20">—</span>}
                    </td>

                    {/* Surprise */}
                    <td className="py-2 px-3 text-center">
                      {event.surprise ? (
                        <span
                          className={`inline-block px-1.5 py-0.5 rounded text-[11px] font-mono font-bold ${
                            event.surprise.direction === 'positive'
                              ? 'text-emerald-400 bg-emerald-500/10 border border-emerald-500/20'
                              : event.surprise.direction === 'negative'
                              ? 'text-rose-400 bg-rose-500/10 border border-rose-500/20'
                              : 'text-slate-300 bg-slate-500/10 border border-slate-500/20'
                          }`}
                        >
                          {event.surprise.formattedDiff}
                        </span>
                      ) : (
                        <span className="text-white/20 text-[11px]">—</span>
                      )}
                    </td>

                    {/* Actions */}
                    <td className="py-2 px-3 text-right">
                      {/* biome-ignore lint/a11y/noStaticElementInteractions: isolates action button clicks from table row navigation */}
                      <div role="presentation" className="flex items-center justify-end gap-1" onClick={e => e.stopPropagation()}>
                        <button type="button"
                          onClick={() => {
                            if (hasSetAlert) {
                              calendarAlertEngine.removeAlertByEventId(event.id);
                              setActiveAlerts(prev => prev.filter(id => id !== event.id));
                            } else {
                              calendarAlertEngine.addAlert({
                                eventId: event.id,
                                eventTitle: event.title,
                                eventTimestampMs: event.timestampMs,
                                country: event.country,
                                currency: event.currency,
                                impact: event.impact,
                                leadTimeMinutes: 15,
                                alertOnRelease: true,
                                soundEnabled: true,
                                desktopEnabled: true,
                                lastKnownProvenance: event.provenance
                              });
                              setActiveAlerts(prev => [...prev, event.id]);
                            }
                          }}
                          className={`p-1 rounded transition-colors ${
                            hasSetAlert
                              ? 'text-blue-400 hover:text-rose-400 bg-blue-500/10'
                              : 'text-white/30 hover:text-white hover:bg-white/10'
                          }`}
                          title={hasSetAlert ? 'Alert enabled (click to remove)' : 'Set 15m pre-event alert'}
                        >
                          <Bell className="w-3.5 h-3.5" />
                        </button>

                        <button type="button"
                          onClick={() => setSelectedEvent(event)}
                          className="p-1 rounded text-white/30 hover:text-white hover:bg-white/10 transition-colors"
                          title="Inspect release detail"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Event Detail Inspector Modal */}
      <EventDetailModal
        isOpen={!!selectedEvent}
        event={selectedEvent}
        onClose={() => setSelectedEvent(null)}
        onSelectSymbol={onSelectSymbol}
        activeSymbol={activeSymbol}
      />
    </div>
  );
};
