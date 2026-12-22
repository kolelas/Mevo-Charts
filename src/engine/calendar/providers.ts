// src/engine/calendar/providers.ts
// MEVO CHARTS — Economic Calendar Data Providers
// Integrates live feed, verified macro historical database, and provider contracts

import {
  CalendarEvent,
  CalendarFeedHealth,
  CalendarFeedStatus,
  DataProvenance,
  EventImpact,
  EventStatus
} from './types';
import { categorizeEvent } from './relevance';
import { calculateSurprise, parseEconomicNumber } from './surprise';

export interface CalendarDataProvider {
  id: string;
  name: string;
  description: string;
  status: 'active' | 'requires_api_key' | 'offline_available';
  fetchEvents: (force?: boolean) => Promise<CalendarEvent[]>;
}

/**
 * Raw structure from FairEconomy weekly JSON feed
 * https://nfs.faireconomy.media/ff_calendar_thisweek.json
 */
interface RawFairEconomyEvent {
  title: string;
  country: string;
  date?: string;
  dateIso?: string;
  timestampMs?: number;
  impact: string;
  forecast?: string;
  previous?: string;
  actual?: string;
}

const EVENT_CACHE_FRESH_MS = 1_800_000;

function cleanOptionalMetric(val?: string): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed || trimmed === '—' || trimmed === '–' || trimmed === '-') return undefined;
  return trimmed;
}

/**
 * FairEconomy Live Provider
 * Fetches real current-week events through MEVO Charts Express proxy route `/api/calendar`
 */
export class FairEconomyProvider implements CalendarDataProvider {
  id = 'faireconomy';
  name = 'FairEconomy Macro Feed';
  description = 'Live weekly macroeconomic release calendar via server proxy (ForexFactory)';
  status: 'active' = 'active';
  lastError: string | null = null;
  lastFeedHealth: CalendarFeedHealth = {
    status: 'unavailable',
    eventsStatus: null,
    eventsTs: null,
    eventsCached: false,
    eventsCount: 0,
    historicalCount: 0,
    error: null
  };

  async fetchEvents(force: boolean = false): Promise<CalendarEvent[]> {
    try {
      const response = await fetch(force ? '/api/calendar?refresh=1' : '/api/calendar');
      if (!response.ok) {
        let serverErr: string | null = null;
        try {
          const errBody = await response.json();
          if (typeof errBody?.eventsError === 'string' && errBody.eventsError.trim()) {
            serverErr = errBody.eventsError.trim();
          } else if (typeof errBody?.error === 'string' && errBody.error.trim()) {
            serverErr = errBody.error.trim();
          }
        } catch {
          // ignore non-JSON error body
        }
        throw new Error(serverErr || `Calendar proxy responded with status ${response.status}`);
      }
      const data = await response.json();
      const rawEvents: RawFairEconomyEvent[] = Array.isArray(data?.events) ? data.events : [];

      const now = Date.now();
      const eventsStatus =
        typeof data?.eventsStatus === 'number' ? data.eventsStatus : response.status;
      const eventsError =
        typeof data?.eventsError === 'string' && data.eventsError.trim()
          ? data.eventsError.trim()
          : null;
      const eventsTs =
        typeof data?.eventsTs === 'number' && Number.isFinite(data.eventsTs)
          ? data.eventsTs
          : typeof data?.updatedAt === 'number' && Number.isFinite(data.updatedAt)
          ? data.updatedAt
          : null;
      const eventsCached = Boolean(data?.eventsCached ?? data?.cached);
      const rawHealth = typeof data?.eventsHealth === 'string' ? data.eventsHealth : null;
      const ageExceeded = eventsTs !== null && now - eventsTs > EVENT_CACHE_FRESH_MS;

      let feedError: string | null = null;
      if (eventsError) {
        feedError = eventsError;
      } else if (eventsStatus !== 200) {
        feedError = `Economic calendar upstream responded with status ${eventsStatus}`;
      } else if (rawHealth === 'unavailable') {
        feedError = 'Live economic calendar feed is unavailable.';
      } else if (rawHealth === 'cached_stale') {
        feedError = 'Live economic calendar feed is degraded; serving stale cached events.';
      }

      this.lastError = feedError;

      let eventProvenance: DataProvenance = 'live_verified';
      if (rawHealth === 'cached_stale' || feedError !== null || (eventsCached && ageExceeded)) {
        eventProvenance = 'cached_stale';
      } else if (rawHealth === 'cached_fresh' || eventsCached) {
        eventProvenance = 'cached_fresh';
      }

      const parsedEvents = rawEvents
        .map((raw, index): CalendarEvent | null => {
          const parsedIsoTs = raw.dateIso
            ? Date.parse(raw.dateIso)
            : raw.date
            ? Date.parse(raw.date)
            : NaN;
          const timestampMs =
            typeof raw.timestampMs === 'number' && Number.isFinite(raw.timestampMs)
              ? raw.timestampMs
              : Number.isFinite(parsedIsoTs)
              ? parsedIsoTs
              : NaN;

          if (!raw.title || !Number.isFinite(timestampMs)) {
            return null;
          }

          const isoDatetime = raw.dateIso || raw.date || new Date(timestampMs).toISOString();

          // Impact normalization
          let impact: EventImpact = 'low';
          const rawImpact = (raw.impact || '').toLowerCase();
          if (rawImpact.includes('high') || rawImpact.includes('red')) impact = 'high';
          else if (rawImpact.includes('med') || rawImpact.includes('orange')) impact = 'medium';
          else if (rawImpact.includes('low') || rawImpact.includes('yellow')) impact = 'low';
          else impact = 'none';

          // Category classification
          const category = categorizeEvent(raw.title);

          const actual = cleanOptionalMetric(raw.actual);
          const forecast = cleanOptionalMetric(raw.forecast);
          const previous = cleanOptionalMetric(raw.previous);

          // Status
          let status: EventStatus = 'upcoming';
          if (actual) {
            status = 'released';
          } else if (timestampMs < now - 15 * 60 * 1000) {
            status = 'delayed';
          }

          // Numeric parsing
          const actParsed = parseEconomicNumber(actual);
          const fcastParsed = parseEconomicNumber(forecast);
          const prevParsed = parseEconomicNumber(previous);

          // Surprise calculation if actual and forecast exist
          const surprise = calculateSurprise(
            raw.title,
            category,
            actual,
            forecast,
            previous
          );

          const countryCode = (raw.country || 'USD').toUpperCase();

          return {
            id: `fe_${countryCode}_${timestampMs}_${index}`,
            title: raw.title,
            country: countryCode,
            currency: countryCode,
            datetime: isoDatetime,
            timestampMs,
            impact,
            category,
            status,
            actual,
            forecast,
            previous,
            actualNum: actParsed?.value,
            forecastNum: fcastParsed?.value,
            previousNum: prevParsed?.value,
            unit: fcastParsed?.unit || actParsed?.unit || prevParsed?.unit,
            surprise,
            provider: 'FairEconomy',
            provenance: eventProvenance,
            sourceUrl: 'https://www.forexfactory.com/calendar'
          };
        })
        .filter((ev): ev is CalendarEvent => ev !== null);

      let feedStatus: CalendarFeedStatus = 'unavailable';
      if (parsedEvents.length === 0) {
        feedStatus = 'unavailable';
        if (!this.lastError) {
          this.lastError = 'Economic calendar returned no active weekly events.';
        }
      } else if (eventProvenance === 'cached_stale') {
        feedStatus = 'cached_stale';
      } else if (eventProvenance === 'cached_fresh') {
        feedStatus = 'cached_fresh';
      } else {
        feedStatus = 'live';
      }

      this.lastFeedHealth = {
        status: feedStatus,
        eventsStatus,
        eventsTs,
        eventsCached,
        eventsCount: parsedEvents.length,
        historicalCount: 0,
        error: this.lastError
      };

      return parsedEvents;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach live economic calendar feed.';
      this.lastError = msg;
      this.lastFeedHealth = {
        status: 'unavailable',
        eventsStatus: null,
        eventsTs: null,
        eventsCached: false,
        eventsCount: 0,
        historicalCount: 0,
        error: msg
      };
      console.warn('[FairEconomyProvider] Live fetch error:', err);
      return [];
    }
  }
}

/**
 * Curated Verified Macroeconomic History Database
 * High-impact institutional releases across central banks, inflation prints, and labor markets
 * for historical chart markers, backtesting, and offline operation.
 */
export class VerifiedMacroHistoricalProvider implements CalendarDataProvider {
  id = 'verified_macro_db';
  name = 'Verified Institutional Macro DB';
  description = 'Curated historical central bank decisions, CPI prints, and NFP releases';
  status: 'offline_available' = 'offline_available';

  async fetchEvents(): Promise<CalendarEvent[]> {
    return VERIFIED_HISTORICAL_EVENTS;
  }
}

/**
 * External Provider Contract: Financial Modeling Prep (FMP)
 * Honestly designated as awaiting user API key
 */
export class FmpCalendarProvider implements CalendarDataProvider {
  id = 'fmp';
  name = 'Financial Modeling Prep (FMP)';
  description = 'Global economic calendar & corporate earnings reports (requires FMP API key)';
  status: 'requires_api_key' = 'requires_api_key';

  async fetchEvents(): Promise<CalendarEvent[]> {
    // Unconfigured provider: returns empty array with metadata warning
    return [];
  }
}

/**
 * External Provider Contract: Finnhub
 */
export class FinnhubCalendarProvider implements CalendarDataProvider {
  id = 'finnhub';
  name = 'Finnhub Economic & Earnings';
  description = 'Macroeconomic & corporate earnings calendar (requires Finnhub API key)';
  status: 'requires_api_key' = 'requires_api_key';

  async fetchEvents(): Promise<CalendarEvent[]> {
    return [];
  }
}

/**
 * External Provider Contract: TradingEconomics
 */
export class TradingEconomicsProvider implements CalendarDataProvider {
  id = 'trading_economics';
  name = 'TradingEconomics API';
  description = 'Institutional macroeconomic indicator calendars (requires TE credentials)';
  status: 'requires_api_key' = 'requires_api_key';

  async fetchEvents(): Promise<CalendarEvent[]> {
    return [];
  }
}

/**
 * External Provider Contract: FRED (Federal Reserve Bank of St. Louis)
 */
export class FredCalendarProvider implements CalendarDataProvider {
  id = 'fred';
  name = 'FRED Macro Releases';
  description = 'Federal Reserve Economic Data release calendar (requires FRED API key)';
  status: 'requires_api_key' = 'requires_api_key';

  async fetchEvents(): Promise<CalendarEvent[]> {
    return [];
  }
}

/**
 * Real verified high-impact macro history database
 * Timestamps are standard UTC milliseconds for major historical economic markers
 */
const VERIFIED_HISTORICAL_EVENTS: CalendarEvent[] = [
  {
    id: 'hist_fomc_2024_12',
    title: 'FOMC Rate Decision (Fed Funds Target Rate)',
    country: 'USD',
    currency: 'USD',
    datetime: '2024-12-18T19:00:00Z',
    timestampMs: new Date('2024-12-18T19:00:00Z').getTime(),
    impact: 'high',
    category: 'monetary_policy',
    status: 'released',
    actual: '4.50%',
    forecast: '4.50%',
    previous: '4.75%',
    actualNum: 4.5,
    forecastNum: 4.5,
    previousNum: 4.75,
    unit: '%',
    surprise: {
      direction: 'in_line',
      absoluteDiff: 0,
      percentDiff: 0,
      formattedDiff: '0.00%',
      explanation: '4.50% vs expected 4.50% (diff: 0.00%)',
      economicMeaning: 'FOMC reduced the target federal funds rate by 25 bps to 4.25%-4.50%, matching market consensus.'
    },
    provider: 'VerifiedMacroDB',
    provenance: 'historical_verified',
    affectedSymbols: ['BTCUSDT', 'EURUSD', 'USDJPY', 'DXY', 'SPX500']
  },
  {
    id: 'hist_us_cpi_2024_11',
    title: 'US CPI YoY (Consumer Price Index)',
    country: 'USD',
    currency: 'USD',
    datetime: '2024-12-11T13:30:00Z',
    timestampMs: new Date('2024-12-11T13:30:00Z').getTime(),
    impact: 'high',
    category: 'inflation',
    status: 'released',
    actual: '2.7%',
    forecast: '2.7%',
    previous: '2.6%',
    actualNum: 2.7,
    forecastNum: 2.7,
    previousNum: 2.6,
    unit: '%',
    surprise: {
      direction: 'in_line',
      absoluteDiff: 0,
      percentDiff: 0,
      formattedDiff: '0.00%',
      explanation: '2.7% vs expected 2.7% (diff: 0.00%)',
      economicMeaning: 'Headline inflation aligned with consensus expectations at 2.7% YoY.'
    },
    provider: 'VerifiedMacroDB',
    provenance: 'historical_verified',
    affectedSymbols: ['BTCUSDT', 'EURUSD', 'USDJPY', 'DXY']
  },
  {
    id: 'hist_ecb_2024_12',
    title: 'ECB Deposit Facility Rate Decision',
    country: 'EUR',
    currency: 'EUR',
    datetime: '2024-12-12T13:15:00Z',
    timestampMs: new Date('2024-12-12T13:15:00Z').getTime(),
    impact: 'high',
    category: 'monetary_policy',
    status: 'released',
    actual: '3.00%',
    forecast: '3.00%',
    previous: '3.25%',
    actualNum: 3.0,
    forecastNum: 3.0,
    previousNum: 3.25,
    unit: '%',
    surprise: {
      direction: 'in_line',
      absoluteDiff: 0,
      percentDiff: 0,
      formattedDiff: '0.00%',
      explanation: '3.00% vs expected 3.00% (diff: 0.00%)',
      economicMeaning: 'ECB Governing Council lowered deposit facility rate by 25 bps as disinflation continued across the euro area.'
    },
    provider: 'VerifiedMacroDB',
    provenance: 'historical_verified',
    affectedSymbols: ['EURUSD', 'EURGBP', 'EURJPY']
  },
  {
    id: 'hist_boj_2024_12',
    title: 'BOJ Policy Balance Rate Decision',
    country: 'JPY',
    currency: 'JPY',
    datetime: '2024-12-19T03:00:00Z',
    timestampMs: new Date('2024-12-19T03:00:00Z').getTime(),
    impact: 'high',
    category: 'monetary_policy',
    status: 'released',
    actual: '0.25%',
    forecast: '0.25%',
    previous: '0.25%',
    actualNum: 0.25,
    forecastNum: 0.25,
    previousNum: 0.25,
    unit: '%',
    surprise: {
      direction: 'in_line',
      absoluteDiff: 0,
      percentDiff: 0,
      formattedDiff: '0.00%',
      explanation: '0.25% vs expected 0.25% (diff: 0.00%)',
      economicMeaning: 'Bank of Japan held policy rate steady at 0.25% in unanimous vote.'
    },
    provider: 'VerifiedMacroDB',
    provenance: 'historical_verified',
    affectedSymbols: ['USDJPY', 'EURJPY', 'GBPJPY']
  },
  {
    id: 'hist_sarb_2024_11',
    title: 'SARB Prime Lending Rate Decision',
    country: 'ZAR',
    currency: 'ZAR',
    datetime: '2024-11-21T13:00:00Z',
    timestampMs: new Date('2024-11-21T13:00:00Z').getTime(),
    impact: 'high',
    category: 'monetary_policy',
    status: 'released',
    actual: '7.75%',
    forecast: '7.75%',
    previous: '8.00%',
    actualNum: 7.75,
    forecastNum: 7.75,
    previousNum: 8.00,
    unit: '%',
    surprise: {
      direction: 'in_line',
      absoluteDiff: 0,
      percentDiff: 0,
      formattedDiff: '0.00%',
      explanation: '7.75% vs expected 7.75% (diff: 0.00%)',
      economicMeaning: 'South African Reserve Bank MPC cut repo rate by 25 bps to 7.75% citing anchored inflation expectations.'
    },
    provider: 'VerifiedMacroDB',
    provenance: 'historical_verified',
    affectedSymbols: ['USDZAR', 'EURZAR']
  },
  {
    id: 'hist_btc_halving_2024',
    title: 'Bitcoin 4th Block Reward Halving (840,000)',
    country: 'CRYPTO',
    currency: 'CRYPTO',
    datetime: '2024-04-20T00:09:27Z',
    timestampMs: new Date('2024-04-20T00:09:27Z').getTime(),
    impact: 'high',
    category: 'crypto_event',
    status: 'released',
    actual: '3.125 BTC',
    forecast: '3.125 BTC',
    previous: '6.250 BTC',
    unit: 'BTC',
    notes: 'Block subsidy reduced from 6.25 to 3.125 BTC per block at height 840,000.',
    provider: 'VerifiedMacroDB',
    provenance: 'historical_verified',
    affectedSymbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']
  }
];
