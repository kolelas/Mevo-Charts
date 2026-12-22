// src/engine/calendar/types.ts
// MEVO CHARTS — Institutional Economic Calendar & Macro Intelligence Types

export type EventImpact = 'high' | 'medium' | 'low' | 'none';

export type EventCategory =
  | 'monetary_policy' // Interest rate decisions, central bank minutes, speeches
  | 'inflation'       // CPI, PPI, PCE, core inflation
  | 'employment'      // NFP, unemployment rate, ADP, jobless claims
  | 'growth'          // GDP, retail sales, industrial production, PMI
  | 'trade'           // Trade balance, current account, exports/imports
  | 'housing'         // Building permits, existing home sales, housing starts
  | 'consumer'        // Consumer confidence, Michigan sentiment
  | 'crypto_event'    // Halvings, network upgrades, token unlocks, regulatory hearings
  | 'earnings'        // Corporate earnings releases (for equities)
  | 'commodities'     // EIA crude inventories, OPEC meetings, USDA reports
  | 'other';

export type EventStatus =
  | 'upcoming'
  | 'released'
  | 'delayed'
  | 'rescheduled'
  | 'cancelled'
  | 'tentative'
  | 'unverified';

export type DataProvenance =
  | 'live_verified'      // Fresh live feed from active data source (e.g. FairEconomy proxy)
  | 'cached_fresh'       // Cached from active proxy within fresh TTL window
  | 'cached_stale'       // Stale cached events retained while upstream live feed is degraded/failing
  | 'historical_verified'// Curated historical macroeconomic release database
  | 'unconfigured_api'   // External provider awaiting API key (FMP, Finnhub, FRED, TradingEconomics)
  | 'sample_seed';       // Explicit sample fallback

export type CalendarFeedStatus =
  | 'live'
  | 'cached_fresh'
  | 'cached_stale'
  | 'historical_only'
  | 'unavailable';

export interface CalendarFeedHealth {
  status: CalendarFeedStatus;
  eventsStatus: number | null;
  eventsTs: number | null;
  eventsCached: boolean;
  eventsCount: number;
  historicalCount: number;
  error: string | null;
}

export type SurpriseDirection = 'positive' | 'negative' | 'neutral' | 'in_line';

export interface EventSurprise {
  direction: SurpriseDirection;
  absoluteDiff?: number;
  percentDiff?: number;
  formattedDiff?: string;
  explanation: string;
  economicMeaning: string;
  isRevised?: boolean;
  revisedFrom?: string;
}

export interface CalendarEvent {
  id: string;
  title: string;
  country: string;         // e.g. "USD", "EUR", "GBP", "JPY", "CAD", "AUD", "NZD", "CHF", "ZAR", "CNY", "CRYPTO"
  currency: string;        // standard 3-letter currency code or CRYPTO
  datetime: string;        // ISO timestamp
  timestampMs: number;     // Milliseconds for chart and ordering
  impact: EventImpact;
  category: EventCategory;
  status: EventStatus;
  
  // Reported metrics
  actual?: string;
  forecast?: string;
  previous?: string;
  revised?: string;
  
  // Normalized numeric values for calculation
  actualNum?: number;
  forecastNum?: number;
  previousNum?: number;
  unit?: string;           // '%', 'K', 'M', 'B', 'Index', 'USD', 'ZAR', etc.
  
  surprise?: EventSurprise;
  notes?: string;
  affectedSymbols?: string[];
  provider: string;        // 'FairEconomy', 'VerifiedMacroDB', 'FMP', 'Finnhub', 'FRED', 'TradingEconomics'
  provenance: DataProvenance;
  sourceUrl?: string;
  isAllDay?: boolean;
}

export type TimeRangeOption =
  | 'today'
  | 'tomorrow'
  | 'this_week'
  | 'next_week'
  | 'yesterday'
  | 'custom';

export interface CalendarFilterOptions {
  timeRange: TimeRangeOption;
  startDate?: string;     // YYYY-MM-DD
  endDate?: string;       // YYYY-MM-DD
  impacts: EventImpact[];
  currencies: string[];   // e.g. ['USD', 'EUR', 'GBP', 'ZAR']
  categories: EventCategory[];
  search: string;
  symbolFilter?: string;  // If set, filter to events affecting this symbol
  onlyWithSurprise?: boolean;
  provenanceFilter?: DataProvenance[];
}

export interface CalendarCluster {
  id: string;
  timestampMs: number;
  candleTimeSec?: number;
  x?: number;             // Pixel position on chart canvas
  events: CalendarEvent[];
  highestImpact: EventImpact;
  count: number;
}

export interface CalendarEventAlertConfig {
  id: string;
  eventId: string;
  eventTitle: string;
  eventTimestampMs: number;
  country: string;
  currency: string;
  impact: EventImpact;
  leadTimeMinutes: number; // e.g. 5, 15, 30, 60 minutes before
  alertOnRelease: boolean;
  isTriggered: boolean;
  triggerTimestampMs?: number;
  soundEnabled: boolean;
  desktopEnabled: boolean;
  createdAt: number;
  affectedSymbols?: string[];
  lastKnownProvenance?: DataProvenance;
  lastTriggerProvenance?: DataProvenance;
  lastTriggerFeedStatus?: CalendarFeedStatus;
  suppressedReason?: string | null;
}

export interface CalendarSavedPreset {
  id: string;
  name: string;
  filters: CalendarFilterOptions;
  isDefault?: boolean;
}
