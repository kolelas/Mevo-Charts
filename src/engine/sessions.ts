/**
 * MEVO Charts — DST-Safe Timezone Formatting & Session Overlay Engine
 *
 * Uses standard Intl.DateTimeFormat (no manual UTC offset hacks) so Asia,
 * London, New York, and custom IANA timezones handle DST transitions accurately.
 * Crypto markets are flagged honestly as 24/7 continuous markets where FX/Equity
 * session windows serve only as liquidity-context reference intervals.
 */

import type {
  Bar,
  CustomSessionDef,
  MarketType,
  SessionOverlayConfig,
} from '../types/mevo';

export const COMMON_TIMEZONES: Array<{ value: string; label: string }> = [
  { value: 'UTC', label: 'UTC' },
  { value: 'local', label: 'Local System Time' },
  { value: 'exchange', label: 'Exchange (UTC for Crypto)' },
  { value: 'America/New_York', label: 'New York (ET)' },
  { value: 'America/Chicago', label: 'Chicago (CT)' },
  { value: 'Europe/London', label: 'London (GMT/BST)' },
  { value: 'Europe/Frankfurt', label: 'Frankfurt (CET/CEST)' },
  { value: 'Africa/Johannesburg', label: 'Johannesburg (SAST)' },
  { value: 'Asia/Dubai', label: 'Dubai (GST)' },
  { value: 'Asia/Singapore', label: 'Singapore (SGT)' },
  { value: 'Asia/Tokyo', label: 'Tokyo (JST)' },
  { value: 'Australia/Sydney', label: 'Sydney (AET)' },
];

export const DEFAULT_SESSION_CONFIG: SessionOverlayConfig = {
  showAsia: false,
  showLondon: false,
  showNewYork: false,
  showSeparators: false,
  showOpenCloseMarkers: false,
  showPrevSessionHL: false,
  showPDHL: false,
  showPWHL: false,
  showPMHL: false,
  showOpeningRange: false,
  openingRangeMinutes: 15,
  showInitialBalance: false,
  initialBalanceMinutes: 60,
  shadeOpacity: 0.08,
  customSessions: [],
};

export interface SessionWindowDef {
  id: string;
  name: string;
  startHour: number;
  startMinute: number;
  endHour: number;
  endMinute: number;
  timezone: string;
  color: string;
}

export const BUILTIN_SESSION_WINDOWS: Record<'asia' | 'london' | 'newyork', SessionWindowDef> = {
  asia: {
    id: 'asia',
    name: 'Asia',
    startHour: 0,
    startMinute: 0,
    endHour: 9,
    endMinute: 0,
    timezone: 'UTC',
    color: '#818CF8',
  },
  london: {
    id: 'london',
    name: 'London',
    startHour: 8,
    startMinute: 0,
    endHour: 16,
    endMinute: 30,
    timezone: 'Europe/London',
    color: '#38BDF8',
  },
  newyork: {
    id: 'newyork',
    name: 'New York',
    startHour: 9,
    startMinute: 30,
    endHour: 16,
    endMinute: 0,
    timezone: 'America/New_York',
    color: '#F59E0B',
  },
};

export function resolveEffectiveTimezone(timezone: string | undefined, marketType?: MarketType): string {
  if (!timezone || timezone === 'UTC') return 'UTC';
  if (timezone === 'local') {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  }
  if (timezone === 'exchange') {
    // Binance Spot, USD-M, and COIN-M operate strictly on UTC daily resets
    if (marketType === 'spot' || marketType === 'usdm' || marketType === 'coinm' || !marketType) {
      return 'UTC';
    }
    return 'UTC';
  }
  // Validate IANA timezone safely
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(0);
    return timezone;
  } catch {
    return 'UTC';
  }
}

const dtfCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(key: string, tz: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const fullKey = `${key}|${tz}`;
  const cached = dtfCache.get(fullKey);
  if (cached) return cached;
  let dtf: Intl.DateTimeFormat;
  try {
    dtf = new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...options });
  } catch {
    dtf = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...options });
  }
  dtfCache.set(fullKey, dtf);
  return dtf;
}

export function formatTimestampInTimezone(
  ts: number,
  timezone = 'UTC',
  mode: 'time' | 'date' | 'date-time' | 'full' = 'date-time'
): string {
  if (!Number.isFinite(ts)) return '—';
  const tz = resolveEffectiveTimezone(timezone);
  const d = new Date(ts);
  if (mode === 'time') {
    return getFormatter('time', tz, { hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  }
  if (mode === 'date') {
    return getFormatter('date', tz, { day: '2-digit', month: 'short' }).format(d);
  }
  if (mode === 'full') {
    return getFormatter('full', tz, {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(d);
  }
  return getFormatter('datetime', tz, {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

export function formatShortTzLabel(timezone: string | undefined, marketType?: MarketType): string {
  const tz = resolveEffectiveTimezone(timezone, marketType);
  if (tz === 'UTC') return 'UTC';
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date());
    return parts.find((p) => p.type === 'timeZoneName')?.value || tz;
  } catch {
    return tz;
  }
}

interface LocalDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  dayKey: string;
  weekKey: string;
  monthKey: string;
}

function getLocalParts(ts: number, tz: string): LocalDateParts {
  const dtf = getFormatter('parts', tz, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    weekday: 'short',
  });
  const parts = dtf.formatToParts(new Date(ts));
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  const year = Number(map.year) || 1970;
  const month = Number(map.month) || 1;
  const day = Number(map.day) || 1;
  let hour = Number(map.hour) || 0;
  if (hour === 24) hour = 0;
  const minute = Number(map.minute) || 0;
  const dayKey = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const monthKey = `${year}-${String(month).padStart(2, '0')}`;
  // Approximate ISO week bucket based on local calendar date anchored at UTC noon
  const localNoon = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  const dow = (localNoon.getUTCDay() + 6) % 7; // Mon = 0
  const monday = new Date(localNoon.getTime() - dow * 86_400_000);
  const weekKey = `${monday.getUTCFullYear()}-${String(monday.getUTCMonth() + 1).padStart(2, '0')}-${String(monday.getUTCDate()).padStart(2, '0')}`;
  return { year, month, day, hour, minute, dayKey, weekKey, monthKey };
}

function isMinuteInWindow(mins: number, startMins: number, endMins: number): boolean {
  if (startMins <= endMins) {
    return mins >= startMins && mins < endMins;
  }
  // Overnight wrap (e.g. 22:00 -> 06:00)
  return mins >= startMins || mins < endMins;
}

export interface SessionShadeSpan {
  id: string;
  name: string;
  color: string;
  startIdx: number;
  endIdx: number;
  high: number;
  low: number;
  openPrice: number;
  closePrice: number;
}

export interface SessionLevelLine {
  id: string;
  label: string;
  price: number;
  color: string;
  dashed: boolean;
  startIdx: number;
  endIdx: number;
}

export interface SessionOverlayResult {
  isContinuous24x7: boolean;
  spans: SessionShadeSpan[];
  separators: number[]; // bar indices where a new day/session starts in effective timezone
  openMarkers: Array<{ idx: number; label: string; color: string; price: number }>;
  closeMarkers: Array<{ idx: number; label: string; color: string; price: number }>;
  levels: SessionLevelLine[];
}

export function isContinuousCryptoMarket(marketType?: MarketType): boolean {
  return marketType === 'spot' || marketType === 'usdm' || marketType === 'coinm' || marketType === 'synthetic' || !marketType;
}

export function computeSessionOverlays(
  bars: Bar[],
  startIdx: number,
  endIdx: number,
  config: Partial<SessionOverlayConfig> | undefined,
  effectiveTimezone: string,
  marketType?: MarketType
): SessionOverlayResult {
  const cfg: SessionOverlayConfig = { ...DEFAULT_SESSION_CONFIG, ...(config || {}) };
  const result: SessionOverlayResult = {
    isContinuous24x7: isContinuousCryptoMarket(marketType),
    spans: [],
    separators: [],
    openMarkers: [],
    closeMarkers: [],
    levels: [],
  };

  if (!bars.length || endIdx <= startIdx) return result;
  const s = Math.max(0, startIdx);
  const e = Math.min(bars.length - 1, endIdx);

  // Day separators & reference levels (PDH/PDL, PWH/PWL, PMH/PML, OR, IB)
  const needsDaily = cfg.showSeparators || cfg.showPDHL || cfg.showOpeningRange || cfg.showInitialBalance;
  const needsWeekly = cfg.showPWHL;
  const needsMonthly = cfg.showPMHL;

  if (needsDaily || needsWeekly || needsMonthly) {
    let prevDay = '';
    let prevWeek = '';
    let prevMonth = '';

    let curDayH = -Infinity, curDayL = Infinity;
    let lastDayH: number | null = null, lastDayL: number | null = null;
    let curWeekH = -Infinity, curWeekL = Infinity;
    let lastWeekH: number | null = null, lastWeekL: number | null = null;
    let curMonthH = -Infinity, curMonthL = Infinity;
    let lastMonthH: number | null = null, lastMonthL: number | null = null;

    let currentDayStartIdx = 0;
    let currentDayStartTs = bars[0].t;
    let orHigh = -Infinity, orLow = Infinity, orEndIdx = 0;
    let ibHigh = -Infinity, ibLow = Infinity, ibEndIdx = 0;
    const orMs = Math.max(1, cfg.openingRangeMinutes || 15) * 60_000;
    const ibMs = Math.max(15, cfg.initialBalanceMinutes || 60) * 60_000;

    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      const lp = getLocalParts(b.t, effectiveTimezone);
      if (lp.dayKey !== prevDay) {
        if (prevDay !== '') {
          lastDayH = curDayH;
          lastDayL = curDayL;
          if (cfg.showSeparators && i >= s && i <= e) {
            result.separators.push(i);
          }
        }
        prevDay = lp.dayKey;
        curDayH = b.h;
        curDayL = b.l;
        currentDayStartIdx = i;
        currentDayStartTs = b.t;
        orHigh = b.h;
        orLow = b.l;
        orEndIdx = i;
        ibHigh = b.h;
        ibLow = b.l;
        ibEndIdx = i;
      } else {
        if (b.h > curDayH) curDayH = b.h;
        if (b.l < curDayL) curDayL = b.l;
        if (b.t - currentDayStartTs < orMs) {
          if (b.h > orHigh) orHigh = b.h;
          if (b.l < orLow) orLow = b.l;
          orEndIdx = i;
        }
        if (b.t - currentDayStartTs < ibMs) {
          if (b.h > ibHigh) ibHigh = b.h;
          if (b.l < ibLow) ibLow = b.l;
          ibEndIdx = i;
        }
      }

      if (lp.weekKey !== prevWeek) {
        if (prevWeek !== '') {
          lastWeekH = curWeekH;
          lastWeekL = curWeekL;
        }
        prevWeek = lp.weekKey;
        curWeekH = b.h;
        curWeekL = b.l;
      } else {
        if (b.h > curWeekH) curWeekH = b.h;
        if (b.l < curWeekL) curWeekL = b.l;
      }

      if (lp.monthKey !== prevMonth) {
        if (prevMonth !== '') {
          lastMonthH = curMonthH;
          lastMonthL = curMonthL;
        }
        prevMonth = lp.monthKey;
        curMonthH = b.h;
        curMonthL = b.l;
      } else {
        if (b.h > curMonthH) curMonthH = b.h;
        if (b.l < curMonthL) curMonthL = b.l;
      }
    }

    if (cfg.showPDHL && lastDayH != null && lastDayL != null) {
      result.levels.push(
        { id: 'pdh', label: 'PDH', price: lastDayH, color: '#F59E0B', dashed: true, startIdx: Math.max(s, currentDayStartIdx), endIdx: e },
        { id: 'pdl', label: 'PDL', price: lastDayL, color: '#F59E0B', dashed: true, startIdx: Math.max(s, currentDayStartIdx), endIdx: e }
      );
    }
    if (cfg.showPWHL && lastWeekH != null && lastWeekL != null) {
      result.levels.push(
        { id: 'pwh', label: 'PWH', price: lastWeekH, color: '#38BDF8', dashed: true, startIdx: s, endIdx: e },
        { id: 'pwl', label: 'PWL', price: lastWeekL, color: '#38BDF8', dashed: true, startIdx: s, endIdx: e }
      );
    }
    if (cfg.showPMHL && lastMonthH != null && lastMonthL != null) {
      result.levels.push(
        { id: 'pmh', label: 'PMH', price: lastMonthH, color: '#A78BFA', dashed: true, startIdx: s, endIdx: e },
        { id: 'pml', label: 'PML', price: lastMonthL, color: '#A78BFA', dashed: true, startIdx: s, endIdx: e }
      );
    }
    if (cfg.showOpeningRange && Number.isFinite(orHigh) && Number.isFinite(orLow)) {
      result.levels.push(
        { id: 'orh', label: `ORH ${cfg.openingRangeMinutes}m`, price: orHigh, color: '#2EC4B6', dashed: false, startIdx: Math.max(s, currentDayStartIdx), endIdx: Math.max(e, orEndIdx) },
        { id: 'orl', label: `ORL ${cfg.openingRangeMinutes}m`, price: orLow, color: '#2EC4B6', dashed: false, startIdx: Math.max(s, currentDayStartIdx), endIdx: Math.max(e, orEndIdx) }
      );
    }
    if (cfg.showInitialBalance && Number.isFinite(ibHigh) && Number.isFinite(ibLow)) {
      result.levels.push(
        { id: 'ibh', label: `IBH ${cfg.initialBalanceMinutes}m`, price: ibHigh, color: '#E2A856', dashed: false, startIdx: Math.max(s, currentDayStartIdx), endIdx: Math.max(e, ibEndIdx) },
        { id: 'ibl', label: `IBL ${cfg.initialBalanceMinutes}m`, price: ibLow, color: '#E2A856', dashed: false, startIdx: Math.max(s, currentDayStartIdx), endIdx: Math.max(e, ibEndIdx) }
      );
    }
  }

  // Active session window definitions
  const activeDefs: SessionWindowDef[] = [];
  if (cfg.showAsia) activeDefs.push(BUILTIN_SESSION_WINDOWS.asia);
  if (cfg.showLondon) activeDefs.push(BUILTIN_SESSION_WINDOWS.london);
  if (cfg.showNewYork) activeDefs.push(BUILTIN_SESSION_WINDOWS.newyork);
  (cfg.customSessions || []).forEach((cs: CustomSessionDef) => {
    if (cs.enabled) {
      activeDefs.push({
        id: cs.id,
        name: cs.name,
        startHour: cs.startHour,
        startMinute: cs.startMinute,
        endHour: cs.endHour,
        endMinute: cs.endMinute,
        timezone: cs.timezone || 'UTC',
        color: cs.color || '#60A5FA',
      });
    }
  });

  if (activeDefs.length > 0) {
    const scanStart = Math.max(0, s - 60);
    for (const def of activeDefs) {
      const startMins = def.startHour * 60 + def.startMinute;
      const endMins = def.endHour * 60 + def.endMinute;
      const tz = resolveEffectiveTimezone(def.timezone, marketType);

      let inSpan = false;
      let spanStart = 0;
      let spanH = -Infinity;
      let spanL = Infinity;
      let spanOpen = 0;
      let lastCompleted: { high: number; low: number; endIdx: number } | null = null;

      for (let i = scanStart; i <= e; i++) {
        const b = bars[i];
        const lp = getLocalParts(b.t, tz);
        const mins = lp.hour * 60 + lp.minute;
        const active = isMinuteInWindow(mins, startMins, endMins);

        if (active && !inSpan) {
          inSpan = true;
          spanStart = i;
          spanH = b.h;
          spanL = b.l;
          spanOpen = b.o;
          if (cfg.showOpenCloseMarkers && i >= s) {
            result.openMarkers.push({ idx: i, label: `${def.name.slice(0, 3)} O`, color: def.color, price: b.o });
          }
        } else if (active && inSpan) {
          if (b.h > spanH) spanH = b.h;
          if (b.l < spanL) spanL = b.l;
        } else if (!active && inSpan) {
          inSpan = false;
          const spanEnd = i - 1;
          if (spanEnd >= s) {
            result.spans.push({
              id: `${def.id}-${spanStart}`,
              name: def.name,
              color: def.color,
              startIdx: Math.max(s, spanStart),
              endIdx: spanEnd,
              high: spanH,
              low: spanL,
              openPrice: spanOpen,
              closePrice: bars[spanEnd].c,
            });
            if (cfg.showOpenCloseMarkers) {
              result.closeMarkers.push({
                idx: spanEnd,
                label: `${def.name.slice(0, 3)} C`,
                color: def.color,
                price: bars[spanEnd].c,
              });
            }
          }
          lastCompleted = { high: spanH, low: spanL, endIdx: spanEnd };
        }
      }

      if (inSpan) {
        result.spans.push({
          id: `${def.id}-${spanStart}`,
          name: def.name,
          color: def.color,
          startIdx: Math.max(s, spanStart),
          endIdx: e,
          high: spanH,
          low: spanL,
          openPrice: spanOpen,
          closePrice: bars[e].c,
        });
      }

      if (cfg.showPrevSessionHL && lastCompleted) {
        result.levels.push(
          {
            id: `prev-${def.id}-h`,
            label: `P.${def.name.slice(0, 3)} H`,
            price: lastCompleted.high,
            color: def.color,
            dashed: true,
            startIdx: Math.max(s, lastCompleted.endIdx),
            endIdx: e,
          },
          {
            id: `prev-${def.id}-l`,
            label: `P.${def.name.slice(0, 3)} L`,
            price: lastCompleted.low,
            color: def.color,
            dashed: true,
            startIdx: Math.max(s, lastCompleted.endIdx),
            endIdx: e,
          }
        );
      }
    }
  }

  return result;
}
