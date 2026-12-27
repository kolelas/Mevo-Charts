import type { BackendTimeframe, MultiAssetClass } from './types.ts';

export interface LocalTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number; // 0 = Sun, 1 = Mon, ..., 6 = Sat
  dateKey: string; // YYYY-MM-DD in local timezone
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getTzFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    formatterCache.set(timeZone, fmt);
  }
  return fmt;
}

export function getLocalTimeParts(timestampMs: number, timeZone: string): LocalTimeParts {
  const parts = getTzFormatter(timeZone).formatToParts(new Date(timestampMs));
  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  const year = Number(map.year || 1970);
  const month = Number(map.month || 1);
  const day = Number(map.day || 1);
  let hour = Number(map.hour || 0);
  if (hour === 24) hour = 0;
  const minute = Number(map.minute || 0);
  const second = Number(map.second || 0);
  const weekday = WEEKDAY_MAP[map.weekday || 'Thu'] ?? 0;
  const dateKey = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { year, month, day, hour, minute, second, weekday, dateKey };
}

export interface ExchangeSessionWindow {
  /** Local start time in minutes from midnight (inclusive) */
  startMin: number;
  /** Local end time in minutes from midnight (exclusive) */
  endMin: number;
}

export interface ExchangeSessionSchedule {
  exchange: string;
  timezone: string;
  /** Regular continuous trading windows (supports lunch breaks like HKEX) */
  regularWindows: ExchangeSessionWindow[];
  preMarketWindow?: ExchangeSessionWindow;
  afterHoursWindow?: ExchangeSessionWindow;
  /** Trading weekdays (0 = Sun .. 6 = Sat) */
  tradingWeekdays: number[];
  /** Known fixed-date public holidays (MM-DD) when market is closed */
  fixedHolidaysMmDd: string[];
  /** Explicit holiday overrides (YYYY-MM-DD) for movable holidays */
  explicitHolidays?: string[];
  is24x7?: boolean;
  isFx24x5?: boolean;
}

const US_HOLIDAYS_MOVABLE = [
  '2025-01-20',
  '2025-02-17',
  '2025-04-18',
  '2025-05-26',
  '2025-06-19',
  '2025-09-01',
  '2025-11-27',
  '2026-01-19',
  '2026-02-16',
  '2026-04-03',
  '2026-05-25',
  '2026-06-19',
  '2026-09-07',
  '2026-11-26',
  '2027-01-18',
  '2027-02-15',
  '2027-03-26',
  '2027-05-31',
  '2027-06-18',
  '2027-09-06',
  '2027-11-25',
];

const EXCHANGE_SCHEDULES: Record<string, ExchangeSessionSchedule> = {
  BINANCE: {
    exchange: 'BINANCE',
    timezone: 'UTC',
    regularWindows: [{ startMin: 0, endMin: 1440 }],
    tradingWeekdays: [0, 1, 2, 3, 4, 5, 6],
    fixedHolidaysMmDd: [],
    is24x7: true,
  },
  FX: {
    exchange: 'FX',
    timezone: 'America/New_York', // Retail FX rollover aligns to 17:00 NY (DST-aware!)
    regularWindows: [{ startMin: 0, endMin: 1440 }],
    tradingWeekdays: [0, 1, 2, 3, 4, 5],
    fixedHolidaysMmDd: ['01-01', '12-25'],
    isFx24x5: true,
  },
  XNYS: {
    exchange: 'XNYS',
    timezone: 'America/New_York',
    preMarketWindow: { startMin: 4 * 60, endMin: 9 * 60 + 30 },
    regularWindows: [{ startMin: 9 * 60 + 30, endMin: 16 * 60 }],
    afterHoursWindow: { startMin: 16 * 60, endMin: 20 * 60 },
    tradingWeekdays: [1, 2, 3, 4, 5],
    fixedHolidaysMmDd: ['01-01', '07-04', '12-25'],
    explicitHolidays: US_HOLIDAYS_MOVABLE,
  },
  XNAS: {
    exchange: 'XNAS',
    timezone: 'America/New_York',
    preMarketWindow: { startMin: 4 * 60, endMin: 9 * 60 + 30 },
    regularWindows: [{ startMin: 9 * 60 + 30, endMin: 16 * 60 }],
    afterHoursWindow: { startMin: 16 * 60, endMin: 20 * 60 },
    tradingWeekdays: [1, 2, 3, 4, 5],
    fixedHolidaysMmDd: ['01-01', '07-04', '12-25'],
    explicitHolidays: US_HOLIDAYS_MOVABLE,
  },
  XJSE: {
    exchange: 'XJSE',
    timezone: 'Africa/Johannesburg',
    regularWindows: [{ startMin: 9 * 60, endMin: 17 * 60 }],
    tradingWeekdays: [1, 2, 3, 4, 5],
    fixedHolidaysMmDd: ['01-01', '03-21', '04-27', '05-01', '06-16', '08-09', '09-24', '12-16', '12-25', '12-26'],
  },
  XLON: {
    exchange: 'XLON',
    timezone: 'Europe/London',
    regularWindows: [{ startMin: 8 * 60, endMin: 16 * 60 + 30 }],
    tradingWeekdays: [1, 2, 3, 4, 5],
    fixedHolidaysMmDd: ['01-01', '12-25', '12-26'],
  },
  XPAR: {
    exchange: 'XPAR',
    timezone: 'Europe/Paris',
    regularWindows: [{ startMin: 9 * 60, endMin: 17 * 60 + 30 }],
    tradingWeekdays: [1, 2, 3, 4, 5],
    fixedHolidaysMmDd: ['01-01', '05-01', '12-25', '12-26'],
  },
  XAMS: {
    exchange: 'XAMS',
    timezone: 'Europe/Paris',
    regularWindows: [{ startMin: 9 * 60, endMin: 17 * 60 + 30 }],
    tradingWeekdays: [1, 2, 3, 4, 5],
    fixedHolidaysMmDd: ['01-01', '05-01', '12-25', '12-26'],
  },
  XTSE: {
    exchange: 'XTSE',
    timezone: 'America/Toronto',
    regularWindows: [{ startMin: 9 * 60 + 30, endMin: 16 * 60 }],
    tradingWeekdays: [1, 2, 3, 4, 5],
    fixedHolidaysMmDd: ['01-01', '07-01', '12-25', '12-26'],
  },
  XHKG: {
    exchange: 'XHKG',
    timezone: 'Asia/Hong_Kong',
    regularWindows: [
      { startMin: 9 * 60 + 30, endMin: 12 * 60 },
      { startMin: 13 * 60, endMin: 16 * 60 },
    ],
    tradingWeekdays: [1, 2, 3, 4, 5],
    fixedHolidaysMmDd: ['01-01', '05-01', '07-01', '10-01', '12-25', '12-26'],
  },
  INDEX: {
    exchange: 'INDEX',
    timezone: 'UTC',
    regularWindows: [{ startMin: 0, endMin: 1440 }],
    tradingWeekdays: [1, 2, 3, 4, 5],
    fixedHolidaysMmDd: ['01-01', '12-25'],
  },
  CMDTY: {
    exchange: 'CMDTY',
    timezone: 'America/New_York',
    regularWindows: [{ startMin: 0, endMin: 1440 }],
    tradingWeekdays: [0, 1, 2, 3, 4, 5],
    fixedHolidaysMmDd: ['01-01', '12-25'],
    isFx24x5: true,
  },
};

export function getExchangeSchedule(exchange: string, assetClass?: MultiAssetClass): ExchangeSessionSchedule {
  const key = exchange.toUpperCase();
  if (EXCHANGE_SCHEDULES[key]) return EXCHANGE_SCHEDULES[key];
  if (assetClass === 'crypto') return EXCHANGE_SCHEDULES.BINANCE;
  if (assetClass === 'forex') return EXCHANGE_SCHEDULES.FX;
  if (assetClass === 'commodity') return EXCHANGE_SCHEDULES.CMDTY;
  if (assetClass === 'index') return EXCHANGE_SCHEDULES.INDEX;
  return EXCHANGE_SCHEDULES.XNYS;
}

export function isHoliday(parts: LocalTimeParts, schedule: ExchangeSessionSchedule): boolean {
  const mmDd = parts.dateKey.slice(5);
  if (schedule.fixedHolidaysMmDd.includes(mmDd)) return true;
  if (schedule.explicitHolidays?.includes(parts.dateKey)) return true;
  return false;
}

export interface SessionStatus {
  open: boolean;
  phase: '24/7' | 'regular' | 'pre_market' | 'after_hours' | 'weekend' | 'holiday' | 'closed' | 'lunch_break';
  label: string;
  timezone: string;
}

/**
 * Evaluates DST-aware session status for a given exchange and UTC timestamp.
 * For FX, Sunday opens at 17:00 America/New_York (22:00 UTC winter / 21:00 UTC summer)
 * and Friday closes at 17:00 America/New_York.
 */
export function evaluateSessionStatus(
  exchange: string,
  timestampMs: number,
  assetClass?: MultiAssetClass
): SessionStatus {
  const schedule = getExchangeSchedule(exchange, assetClass);
  if (schedule.is24x7) {
    return { open: true, phase: '24/7', label: 'Open 24/7', timezone: schedule.timezone };
  }

  const parts = getLocalTimeParts(timestampMs, schedule.timezone);
  const mins = parts.hour * 60 + parts.minute;

  if (isHoliday(parts, schedule)) {
    return { open: false, phase: 'holiday', label: 'Holiday Closed', timezone: schedule.timezone };
  }

  if (schedule.isFx24x5) {
    // Market closes Friday 17:00 NY, stays closed Saturday, opens Sunday 17:00 NY
    if (parts.weekday === 6) {
      return { open: false, phase: 'weekend', label: 'Weekend Closed', timezone: schedule.timezone };
    }
    if (parts.weekday === 0 && mins < 17 * 60) {
      return { open: false, phase: 'weekend', label: 'Weekend Closed', timezone: schedule.timezone };
    }
    if (parts.weekday === 5 && mins >= 17 * 60) {
      return { open: false, phase: 'weekend', label: 'Weekend Closed', timezone: schedule.timezone };
    }
    return { open: true, phase: 'regular', label: 'FX Session Open', timezone: schedule.timezone };
  }

  if (!schedule.tradingWeekdays.includes(parts.weekday)) {
    return { open: false, phase: 'weekend', label: 'Weekend Closed', timezone: schedule.timezone };
  }

  for (const w of schedule.regularWindows) {
    if (mins >= w.startMin && mins < w.endMin) {
      return { open: true, phase: 'regular', label: 'Market Open', timezone: schedule.timezone };
    }
  }

  if (schedule.regularWindows.length > 1) {
    const firstEnd = schedule.regularWindows[0].endMin;
    const secondStart = schedule.regularWindows[1].startMin;
    if (mins >= firstEnd && mins < secondStart) {
      return { open: false, phase: 'lunch_break', label: 'Midday Break', timezone: schedule.timezone };
    }
  }

  if (schedule.preMarketWindow && mins >= schedule.preMarketWindow.startMin && mins < schedule.preMarketWindow.endMin) {
    return { open: false, phase: 'pre_market', label: 'Pre-Market', timezone: schedule.timezone };
  }
  if (schedule.afterHoursWindow && mins >= schedule.afterHoursWindow.startMin && mins < schedule.afterHoursWindow.endMin) {
    return { open: false, phase: 'after_hours', label: 'After Hours', timezone: schedule.timezone };
  }

  return { open: false, phase: 'closed', label: 'Market Closed', timezone: schedule.timezone };
}

export function timeframeToMs(tf: BackendTimeframe): number {
  switch (tf) {
    case '1m':
      return 60_000;
    case '5m':
      return 5 * 60_000;
    case '15m':
      return 15 * 60_000;
    case '30m':
      return 30 * 60_000;
    case '1h':
      return 60 * 60_000;
    case '4h':
      return 4 * 60 * 60_000;
    case '1d':
      return 24 * 60 * 60_000;
    case '1w':
      return 7 * 24 * 60 * 60_000;
    case '1mo':
      return 30 * 24 * 60 * 60_000;
  }
}

/**
 * Counts expected gaps while skipping weekends/holidays/closed exchange sessions so
 * Forex and equity histories are not falsely flagged for weekend or after-hours closures.
 */
export function auditSessionAwareGaps(
  timestampsMs: number[],
  timeframe: BackendTimeframe,
  exchange: string,
  assetClass?: MultiAssetClass
): { missingSessionBars: number; closedSessionBarsSkipped: number } {
  if (timestampsMs.length < 2) {
    return { missingSessionBars: 0, closedSessionBarsSkipped: 0 };
  }
  const step = timeframeToMs(timeframe);
  const schedule = getExchangeSchedule(exchange, assetClass);
  let missingSessionBars = 0;
  let closedSessionBarsSkipped = 0;

  // Bound gap walk per series to avoid unbounded CPU on multi-decade gaps
  const MAX_STEPS_CHECKED = 5_000;
  let checked = 0;

  for (let i = 1; i < timestampsMs.length && checked < MAX_STEPS_CHECKED; i++) {
    const prev = timestampsMs[i - 1];
    const curr = timestampsMs[i];
    const diff = curr - prev;
    if (diff <= step * 1.15) continue;

    if (timeframe === '1d') {
      // Daily bars are keyed by UTC midnight ISO calendar date (YYYY-MM-DD),
      // so check weekday/holiday in UTC to avoid shifting Saturday 00:00Z to Friday 19:00 EST.
      let cursor = prev + step;
      while (cursor < curr - step * 0.25 && checked < MAX_STEPS_CHECKED) {
        checked++;
        const parts = getLocalTimeParts(cursor, 'UTC');
        const isTradingDay =
          schedule.is24x7 ||
          (parts.weekday >= 1 && parts.weekday <= 5 && !isHoliday(parts, schedule));
        if (isTradingDay) missingSessionBars++;
        else closedSessionBarsSkipped++;
        cursor += step;
      }
    } else if (timeframe === '1w' || timeframe === '1mo') {
      const approxMissed = Math.max(0, Math.round(diff / step) - 1);
      missingSessionBars += approxMissed;
      checked += approxMissed;
    } else {
      let cursor = prev + step;
      while (cursor < curr - step * 0.25 && checked < MAX_STEPS_CHECKED) {
        checked++;
        const st = evaluateSessionStatus(exchange, cursor, assetClass);
        if (st.open) missingSessionBars++;
        else closedSessionBarsSkipped++;
        cursor += step;
      }
    }
  }

  return { missingSessionBars, closedSessionBarsSkipped };
}

/**
 * Formats an ISO date string YYYY-MM-DD as UTC midnight epoch ms.
 */
export function isoDateToUtcMs(isoDate: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!m) return Number.NaN;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0);
}

export function utcMsToIsoDate(timestampMs: number): string {
  const d = new Date(timestampMs);
  return `${String(d.getUTCFullYear()).padStart(4, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}
