// src/engine/calendar/manager.ts
// MEVO CHARTS — Institutional Economic Calendar Engine Manager

import { CalendarEvent, CalendarFeedHealth, CalendarFilterOptions, TimeRangeOption } from './types';
import {
  CalendarDataProvider,
  FairEconomyProvider,
  VerifiedMacroHistoricalProvider,
  FmpCalendarProvider,
  FinnhubCalendarProvider,
  FredCalendarProvider,
  TradingEconomicsProvider
} from './providers';
import { DEFAULT_CALENDAR_FILTERS } from './storage';
import { isEventRelevantToSymbol } from './relevance';
import { CalendarAlertEngine, calendarAlertEngine } from './eventAlerts';

export type CalendarChangeListener = (events: CalendarEvent[]) => void;

export class CalendarEngineManager {
  private events: CalendarEvent[] = [];
  private providers: CalendarDataProvider[] = [];
  private listeners: Set<CalendarChangeListener> = new Set();
  private isLoading: boolean = false;
  private lastUpdated: number = 0;
  private lastError: string | null = null;
  private autoRefreshTimer: ReturnType<typeof setInterval> | null = null;
  private readonly alertEngine: CalendarAlertEngine;

  constructor(options?: { alertEngine?: CalendarAlertEngine; autoStart?: boolean }) {
    this.alertEngine = options?.alertEngine ?? calendarAlertEngine;
    this.providers = [
      new FairEconomyProvider(),
      new VerifiedMacroHistoricalProvider(),
      new FmpCalendarProvider(),
      new FinnhubCalendarProvider(),
      new TradingEconomicsProvider(),
      new FredCalendarProvider()
    ];

    this.alertEngine.setContextProvider(() => ({
      events: this.events,
      feedHealth: this.getFeedHealth()
    }));

    if ((options?.autoStart ?? (typeof window !== 'undefined')) && typeof window !== 'undefined') {
      // Initial load in browser uses cached proxy state if fresh
      this.refresh(false);

      // Auto-refresh every 5 minutes
      this.autoRefreshTimer = setInterval(() => {
        this.refresh(false);
      }, 5 * 60 * 1000);
    }
  }

  public getProviders(): CalendarDataProvider[] {
    return this.providers;
  }

  public getIsLoading(): boolean {
    return this.isLoading;
  }

  public getLastUpdated(): number {
    return this.lastUpdated;
  }

  public getLastError(): string | null {
    return this.lastError;
  }

  public getFeedHealth(): CalendarFeedHealth {
    const liveProvider = this.providers.find(
      (p): p is FairEconomyProvider => p instanceof FairEconomyProvider
    );
    const historicalCount = this.events.filter(
      (e) => e.provenance === 'historical_verified'
    ).length;

    if (!liveProvider) {
      return {
        status: historicalCount > 0 ? 'historical_only' : 'unavailable',
        eventsStatus: null,
        eventsTs: null,
        eventsCached: false,
        eventsCount: 0,
        historicalCount,
        error: this.lastError
      };
    }

    const base = liveProvider.lastFeedHealth;
    const status =
      base.status === 'unavailable' && historicalCount > 0
        ? 'historical_only'
        : base.status;

    return {
      ...base,
      status,
      historicalCount,
      error: base.error ?? this.lastError
    };
  }

  public getAllEvents(): CalendarEvent[] {
    return [...this.events];
  }

  public subscribe(listener: CalendarChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public async refresh(force: boolean = true): Promise<void> {
    if (this.isLoading) return;
    this.isLoading = true;

    try {
      const activeProviders = this.providers.filter(p => p.status === 'active' || p.status === 'offline_available');
      const results = await Promise.allSettled(
        activeProviders.map(p => p.fetchEvents(force))
      );

      const aggregated: CalendarEvent[] = [];
      const seenIds = new Set<string>();

      const providerErrors: string[] = [];
      for (let i = 0; i < results.length; i++) {
        const res = results[i];
        const provider = activeProviders[i] as CalendarDataProvider & { lastError?: string | null };
        if (res.status === 'fulfilled') {
          if (provider.lastError) {
            providerErrors.push(`${provider.name}: ${provider.lastError}`);
          }
          for (const ev of res.value) {
            if (!seenIds.has(ev.id)) {
              seenIds.add(ev.id);
              aggregated.push(ev);
            }
          }
        } else {
          providerErrors.push(`${provider.name}: fetch rejected`);
        }
      }

      // Sort chronologically ascending
      aggregated.sort((a, b) => a.timestampMs - b.timestampMs);

      this.events = aggregated;
      this.lastUpdated = Date.now();
      this.lastError = providerErrors.length > 0 ? providerErrors.join(' | ') : null;

      // Check alerts with newly updated data and actual feed health
      this.alertEngine.evaluateAlerts(this.events, this.getFeedHealth());

      // Notify listeners
      this.notifyListeners();
    } catch (e) {
      this.lastError = e instanceof Error ? e.message : 'Calendar refresh failed.';
      console.warn('[CalendarEngineManager] Error refreshing calendar events:', e);
    } finally {
      this.isLoading = false;
    }
  }

  public filterEvents(filters: CalendarFilterOptions = DEFAULT_CALENDAR_FILTERS): CalendarEvent[] {
    const {
      timeRange,
      startDate,
      endDate,
      impacts,
      currencies,
      categories,
      search,
      symbolFilter,
      onlyWithSurprise,
      provenanceFilter
    } = filters;

    const now = new Date();

    // Compute range boundaries
    let rangeStartMs = 0;
    let rangeEndMs = Infinity;

    if (timeRange === 'today') {
      const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      rangeStartMs = startOfDay;
      rangeEndMs = startOfDay + 86400000;
    } else if (timeRange === 'tomorrow') {
      const startOfTomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
      rangeStartMs = startOfTomorrow;
      rangeEndMs = startOfTomorrow + 86400000;
    } else if (timeRange === 'this_week') {
      // Monday to Sunday of current week
      const day = now.getDay();
      const diffToMonday = (day === 0 ? -6 : 1) - day;
      const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMonday);
      rangeStartMs = monday.getTime();
      rangeEndMs = monday.getTime() + 7 * 86400000;
    } else if (timeRange === 'next_week') {
      const day = now.getDay();
      const diffToNextMonday = (day === 0 ? 1 : 8) - day;
      const nextMonday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToNextMonday);
      rangeStartMs = nextMonday.getTime();
      rangeEndMs = nextMonday.getTime() + 7 * 86400000;
    } else if (timeRange === 'yesterday') {
      const startOfYesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime();
      rangeStartMs = startOfYesterday;
      rangeEndMs = startOfYesterday + 86400000;
    } else if (timeRange === 'custom') {
      const parseBoundary = (val: string): number | null => {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(val.trim());
        if (m) {
          return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
        }
        const parsed = Date.parse(val);
        return Number.isFinite(parsed) ? parsed : null;
      };
      if (startDate) {
        const startMs = parseBoundary(startDate);
        if (startMs != null) rangeStartMs = startMs;
      }
      if (endDate) {
        const endMs = parseBoundary(endDate);
        if (endMs != null) rangeEndMs = endMs + 86400000;
      }
    }

    return this.events.filter(event => {
      // 1. Time range check (allow historical events if range includes them)
      if (event.timestampMs < rangeStartMs || event.timestampMs > rangeEndMs) {
        return false;
      }

      // 2. Impact filter
      if (impacts.length > 0 && !impacts.includes(event.impact)) {
        return false;
      }

      // 3. Currency / Country filter
      if (currencies.length > 0) {
        const c = event.currency || event.country;
        if (!currencies.includes(c)) {
          return false;
        }
      }

      // 4. Category filter
      if (categories.length > 0 && !categories.includes(event.category)) {
        return false;
      }

      // 5. Symbol relevance
      if (symbolFilter && !isEventRelevantToSymbol(event, symbolFilter)) {
        return false;
      }

      // 6. Only with surprise
      if (onlyWithSurprise && !event.surprise) {
        return false;
      }

      // 7. Provenance filter
      if (provenanceFilter && provenanceFilter.length > 0 && !provenanceFilter.includes(event.provenance)) {
        return false;
      }

      // 8. Search text
      if (search && search.trim() !== '') {
        const q = search.toLowerCase().trim();
        const matchesTitle = event.title.toLowerCase().includes(q);
        const matchesCountry = event.country.toLowerCase().includes(q);
        const matchesCategory = event.category.toLowerCase().includes(q);
        if (!matchesTitle && !matchesCountry && !matchesCategory) {
          return false;
        }
      }

      return true;
    });
  }

  public getEventsForSymbol(symbol: string, timeRange?: [number, number]): CalendarEvent[] {
    return this.events.filter(e => {
      if (!isEventRelevantToSymbol(e, symbol)) return false;
      if (timeRange) {
        const [start, end] = timeRange;
        if (e.timestampMs < start || e.timestampMs > end) return false;
      }
      return true;
    });
  }

  private notifyListeners(): void {
    const list = [...this.events];
    this.listeners.forEach(cb => {
      try {
        cb(list);
      } catch (e) {
        console.error('[CalendarEngineManager] Error in listener callback:', e);
      }
    });
  }

  public destroy(): void {
    if (this.autoRefreshTimer) {
      clearInterval(this.autoRefreshTimer);
      this.autoRefreshTimer = null;
    }
    this.listeners.clear();
  }
}

// Global singleton instance
export const calendarEngineManager = new CalendarEngineManager();
