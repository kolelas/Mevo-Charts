// src/engine/replay/engine.ts
// MEVO CHARTS — Batch 9: Deterministic Replay Slicing, Anti-Look-Ahead, Gaps & Event Markers

import type { AlertTriggerEvent } from '../alerts';
import type { CalendarEvent } from '../calendar/types';
import type { JournalTradeRecord } from '../journal/types';
import { computeDatasetFingerprint } from '../quant/lab/storage';
import { formatTimestampInTimezone, resolveEffectiveTimezone } from '../sessions';
import { estimateBarStepMs, findNearestBarIndexByTimestamp } from '../sync';
import { TF_MS } from '../timeframes';
import type { AdapterMeta, Bar, ChartConfig, IndicatorConfig, MarketType } from '../../types/mevo';
import {
  REPLAY_SPEED_OPTIONS,
  type HistoricalGapInterval,
  type IndicatorWarmupStatus,
  type ReplayAnnotation,
  type ReplayDataSourceIdentity,
  type ReplayEventMarker,
  type ReplayInspectionSnapshot,
  type ReplayRuntimeState,
  type ReplaySessionRecord,
  type ReplaySliceResult,
} from './types';

export const MIN_REPLAY_WARMUP_BARS = 1;

/**
 * Strictly slices `fullBars` so NO candle with timestamp > targetTsMs is ever exposed.
 * Prevents look-ahead bias across candles, indicators, volume profile, and strategies.
 * Never fabricates missing bars and reports coverage gaps transparently.
 */
export function sliceBarsAtReplayTimestamp(
  fullBars: Bar[],
  targetTsMs: number | null
): ReplaySliceResult {
  if (!fullBars.length) {
    return {
      visibleBars: [],
      currentIndex: -1,
      totalBars: 0,
      currentTimestampMs: null,
      coverageStartMs: null,
      coverageEndMs: null,
      hasGapBeforeCurrent: false,
      currentGapMs: 0,
      isInsufficientData: true,
      outOfCoverage: true,
      coverageNote: 'No historical OHLCV bars loaded for this instrument and timeframe.',
    };
  }

  const coverageStartMs = fullBars[0].t;
  const coverageEndMs = fullBars[fullBars.length - 1].t;

  if (targetTsMs == null || !Number.isFinite(targetTsMs)) {
    const idx = fullBars.length - 1;
    return {
      visibleBars: fullBars,
      currentIndex: idx,
      totalBars: fullBars.length,
      currentTimestampMs: fullBars[idx].t,
      coverageStartMs,
      coverageEndMs,
      hasGapBeforeCurrent: false,
      currentGapMs: 0,
      isInsufficientData: fullBars.length < 20,
      outOfCoverage: false,
      coverageNote: fullBars.length < 20 ? `Limited historical coverage (${fullBars.length} bars).` : null,
    };
  }

  if (targetTsMs < coverageStartMs) {
    return {
      visibleBars: [],
      currentIndex: -1,
      totalBars: fullBars.length,
      currentTimestampMs: targetTsMs,
      coverageStartMs,
      coverageEndMs,
      hasGapBeforeCurrent: false,
      currentGapMs: 0,
      isInsufficientData: true,
      outOfCoverage: true,
      coverageNote: `Target replay time precedes available coverage (starts ${new Date(coverageStartMs).toISOString().slice(0, 16).replace('T', ' ')} UTC).`,
    };
  }

  // Binary search for greatest index where fullBars[i].t <= targetTsMs
  let lo = 0;
  let hi = fullBars.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (fullBars[mid].t <= targetTsMs) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  const endExclusive = Math.min(fullBars.length, ans + 1);
  const visibleBars = fullBars.slice(0, endExclusive);
  const stepMs = estimateBarStepMs(fullBars);
  let hasGapBeforeCurrent = false;
  let currentGapMs = 0;

  if (ans > 0 && stepMs > 0) {
    const diff = fullBars[ans].t - fullBars[ans - 1].t;
    if (diff > stepMs * 1.65) {
      hasGapBeforeCurrent = true;
      currentGapMs = diff;
    }
  }

  const outOfCoverage = targetTsMs > coverageEndMs + (stepMs > 0 ? stepMs * 1.5 : 0);
  const coverageNote = outOfCoverage
    ? `Replay timestamp exceeds loaded history (ends ${new Date(coverageEndMs).toISOString().slice(0, 16).replace('T', ' ')} UTC). Holding at last verified bar.`
    : hasGapBeforeCurrent
      ? `Historical interval gap detected (${Math.round(currentGapMs / 60000)}m jump; missing bars not fabricated).`
      : visibleBars.length < 20
        ? `Early warm-up window (${visibleBars.length} bars available at replay timestamp).`
        : null;

  return {
    visibleBars,
    currentIndex: ans,
    totalBars: fullBars.length,
    currentTimestampMs: fullBars[ans].t,
    coverageStartMs,
    coverageEndMs,
    hasGapBeforeCurrent,
    currentGapMs,
    isInsufficientData: visibleBars.length < 15,
    outOfCoverage,
    coverageNote,
  };
}

/**
 * Shared replay start position helper used consistently by UI launch & AI `control_replay`.
 */
export function computeReplayStartPosition(
  fullBars: Bar[],
  defaultLookbackBars = 50
): { timestampMs: number; startTimestampMs: number; index: number } | null {
  if (!fullBars.length) return null;
  const lookback =
    fullBars.length > defaultLookbackBars + 10
      ? defaultLookbackBars
      : Math.max(1, Math.floor(fullBars.length * 0.3));
  const index = Math.max(0, Math.min(fullBars.length - 1, fullBars.length - lookback));
  return {
    timestampMs: fullBars[index].t,
    startTimestampMs: fullBars[0].t,
    index,
  };
}

export type SeekReplayBarResult =
  | {
      ok: true;
      requestedTimestampMs: number;
      resolvedTimestampMs: number;
      index: number;
      adjusted: boolean;
    }
  | {
      ok: false;
      requestedTimestampMs: number;
      outOfCoverage: boolean;
      coverageStartMs: number | null;
      coverageEndMs: number | null;
      reason: string;
    };

/**
 * Verified bar-based floor seek: locates the greatest actual bar timestamp `<= requestedTimestampMs`.
 * Strictly rejects timestamps before first bar or after final bar without clamping,
 * rejects empty/non-finite timestamps, and NEVER resolves to a future candle.
 */
export function seekReplayBarTimestamp(
  fullBars: Bar[],
  requestedTimestampMs: number
): SeekReplayBarResult {
  if (!fullBars.length) {
    return {
      ok: false,
      requestedTimestampMs,
      outOfCoverage: true,
      coverageStartMs: null,
      coverageEndMs: null,
      reason: 'No historical bars are loaded to seek.',
    };
  }
  if (typeof requestedTimestampMs !== 'number' || !Number.isFinite(requestedTimestampMs) || requestedTimestampMs <= 0) {
    return {
      ok: false,
      requestedTimestampMs,
      outOfCoverage: false,
      coverageStartMs: fullBars[0].t,
      coverageEndMs: fullBars[fullBars.length - 1].t,
      reason: 'seek_timestamp requires a finite positive Unix timestampMs.',
    };
  }

  const coverageStartMs = fullBars[0].t;
  const coverageEndMs = fullBars[fullBars.length - 1].t;
  if (requestedTimestampMs < coverageStartMs || requestedTimestampMs > coverageEndMs) {
    return {
      ok: false,
      requestedTimestampMs,
      outOfCoverage: true,
      coverageStartMs,
      coverageEndMs,
      reason: `Requested timestamp ${new Date(requestedTimestampMs).toISOString()} is outside loaded history coverage (${new Date(coverageStartMs).toISOString()} → ${new Date(coverageEndMs).toISOString()}). Request rejected without clamping.`,
    };
  }

  let lo = 0;
  let hi = fullBars.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (fullBars[mid].t <= requestedTimestampMs) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  const resolvedTimestampMs = fullBars[ans].t;
  return {
    ok: true,
    requestedTimestampMs,
    resolvedTimestampMs,
    index: ans,
    adjusted: resolvedTimestampMs !== requestedTimestampMs,
  };
}

export type StepReplayDeltaResult =
  | {
      ok: true;
      startIndex: number;
      resolvedIndex: number;
      requestedDelta: number;
      movedBars: number;
      timestampMs: number;
      partial: boolean;
      boundaryHit: 'none' | 'start' | 'end';
    }
  | {
      ok: false;
      requestedDelta: number;
      movedBars: 0;
      boundaryHit: 'none' | 'start' | 'end';
      reason: string;
    };

/**
 * Reports exact bar displacement and detects boundary stagnation or partial movement.
 */
export function stepReplayDelta(
  fullBars: Bar[],
  currentTsMs: number | null,
  requestedDelta: number
): StepReplayDeltaResult {
  if (!fullBars.length) {
    return {
      ok: false,
      requestedDelta,
      movedBars: 0,
      boundaryHit: 'none',
      reason: 'No historical bars are loaded to step replay.',
    };
  }
  if (!Number.isInteger(requestedDelta) || requestedDelta === 0) {
    return {
      ok: false,
      requestedDelta,
      movedBars: 0,
      boundaryHit: 'none',
      reason: 'Step delta must be a non-zero integer.',
    };
  }
  const startIndex =
    currentTsMs == null
      ? fullBars.length - 1
      : (() => {
          const slice = sliceBarsAtReplayTimestamp(fullBars, currentTsMs);
          return slice.currentIndex < 0 ? 0 : slice.currentIndex;
        })();
  const rawTarget = startIndex + requestedDelta;
  const resolvedIndex = Math.max(0, Math.min(fullBars.length - 1, rawTarget));
  const movedBars = resolvedIndex - startIndex;
  const boundaryHit: 'none' | 'start' | 'end' =
    rawTarget < 0 ? 'start' : rawTarget > fullBars.length - 1 ? 'end' : 'none';

  if (movedBars === 0) {
    return {
      ok: false,
      requestedDelta,
      movedBars: 0,
      boundaryHit,
      reason:
        requestedDelta < 0
          ? `Replay is already at the first loaded historical bar (${new Date(fullBars[startIndex].t).toISOString()}); no backward movement occurred.`
          : `Replay is already at the last loaded historical bar (${new Date(fullBars[startIndex].t).toISOString()}); no forward movement occurred.`,
    };
  }

  return {
    ok: true,
    startIndex,
    resolvedIndex,
    requestedDelta,
    movedBars,
    timestampMs: fullBars[resolvedIndex].t,
    partial: movedBars !== requestedDelta,
    boundaryHit,
  };
}

/**
 * Steps replay backward or forward by `deltaBars` deterministically.
 */
export function stepReplayTimestamp(
  fullBars: Bar[],
  currentTsMs: number | null,
  deltaBars: number
): { timestampMs: number; index: number } | null {
  if (!fullBars.length) return null;
  const curIdx =
    currentTsMs == null
      ? fullBars.length - 1
      : (() => {
          const slice = sliceBarsAtReplayTimestamp(fullBars, currentTsMs);
          return slice.currentIndex < 0 ? 0 : slice.currentIndex;
        })();
  const nextIdx = Math.max(0, Math.min(fullBars.length - 1, curIdx + deltaBars));
  return { timestampMs: fullBars[nextIdx].t, index: nextIdx };
}

/**
 * Detects genuine missing intervals in sorted OHLCV data without fabricating bars.
 */
export function detectHistoricalGaps(
  bars: Bar[],
  timeframe?: string,
  maxGaps = 60
): HistoricalGapInterval[] {
  if (bars.length < 2) return [];
  const tfStep = timeframe && TF_MS[timeframe as keyof typeof TF_MS] ? TF_MS[timeframe as keyof typeof TF_MS] : 0;
  const expectedStepMs = tfStep > 0 ? tfStep : estimateBarStepMs(bars);
  if (!expectedStepMs || expectedStepMs <= 0) return [];

  const gaps: HistoricalGapInterval[] = [];
  for (let i = 1; i < bars.length; i++) {
    const prevT = bars[i - 1].t;
    const curT = bars[i].t;
    const delta = curT - prevT;
    if (delta > expectedStepMs * 1.65) {
      gaps.push({
        fromMs: prevT,
        toMs: curT,
        expectedStepMs,
        missingBarsEstimate: Math.max(1, Math.round(delta / expectedStepMs) - 1),
      });
      if (gaps.length >= maxGaps) break;
    }
  }
  return gaps;
}

/**
 * Computes day-key in a given IANA/exchange timezone (DST-safe via Intl.DateTimeFormat).
 */
function getSessionDateKey(tsMs: number, timezone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(tsMs));
    const y = parts.find((p) => p.type === 'year')?.value || '0000';
    const m = parts.find((p) => p.type === 'month')?.value || '01';
    const d = parts.find((p) => p.type === 'day')?.value || '01';
    return `${y}-${m}-${d}`;
  } catch {
    return new Date(tsMs).toISOString().slice(0, 10);
  }
}

/**
 * Jumps to the previous or next trading day/session boundary respecting exchange/IANA timezone.
 */
export function findSessionJumpTimestamp(
  fullBars: Bar[],
  currentTsMs: number | null,
  direction: 'prev' | 'next',
  timezone?: string,
  marketType?: MarketType
): { timestampMs: number; index: number; dateKey: string } | null {
  if (!fullBars.length) return null;
  const tz = resolveEffectiveTimezone(timezone || 'exchange', marketType);
  const slice = sliceBarsAtReplayTimestamp(fullBars, currentTsMs);
  const curIdx = slice.currentIndex < 0 ? 0 : slice.currentIndex;
  const curKey = getSessionDateKey(fullBars[curIdx].t, tz);

  if (direction === 'next') {
    for (let i = curIdx + 1; i < fullBars.length; i++) {
      const k = getSessionDateKey(fullBars[i].t, tz);
      if (k !== curKey) {
        return { timestampMs: fullBars[i].t, index: i, dateKey: k };
      }
    }
    return null;
  }

  // Previous session: step back to first bar of prior date key
  let prevKey: string | null = null;
  let targetIdx = curIdx;
  for (let i = curIdx - 1; i >= 0; i--) {
    const k = getSessionDateKey(fullBars[i].t, tz);
    if (prevKey === null) {
      if (k !== curKey) {
        prevKey = k;
        targetIdx = i;
      }
    } else if (k === prevKey) {
      targetIdx = i;
    } else {
      break;
    }
  }
  if (prevKey === null) {
    return null;
  }
  return { timestampMs: fullBars[targetIdx].t, index: targetIdx, dateKey: prevKey };
}

/**
 * Evaluates warm-up readiness of active indicators given visible historical bar count.
 * Transparently flags indicators without enough history at the current replay timestamp.
 */
export function computeIndicatorWarmupReport(
  availableBars: number,
  indicators: IndicatorConfig[]
): IndicatorWarmupStatus[] {
  const active = indicators.filter((ind) => ind.visible);
  return active.map((ind) => {
    const p = Math.max(1, ind.period || 14);
    const slowPeriod = Number(ind.params?.slowPeriod ?? 26) || 26;
    const signalPeriod = Number(ind.params?.signalPeriod ?? 9) || 9;
    const smoothK = Number(ind.params?.smoothK ?? 3) || 3;
    const smoothD = Number(ind.params?.smoothD ?? 3) || 3;
    let requiredBars = p;
    if (ind.id === 'macd') requiredBars = Math.max(35, slowPeriod + signalPeriod);
    else if (ind.id === 'adx' || ind.id === 'atr' || ind.id === 'rsi' || ind.id === 'mfi') requiredBars = p + 1;
    else if (ind.id === 'stoch') requiredBars = p + smoothK + smoothD;
    else if (ind.id === 'bb' || ind.id === 'dc' || ind.id === 'donchian' || ind.id === 'cci') requiredBars = p;
    else if (ind.id === 'supertrend') requiredBars = (ind.period || 10) + 2;
    else if (ind.id === 'vwap' || ind.id === 'obv' || ind.id === 'vp') requiredBars = 2;

    return {
      id: ind.id,
      label: `${ind.id.toUpperCase()}${ind.period ? `(${ind.period})` : ''}`,
      requiredBars,
      availableBars,
      ready: availableBars >= requiredBars,
    };
  });
}

/**
 * Builds deterministic data-source provenance identity for reproducible replay sessions.
 */
export function buildReplayDataSourceIdentity(
  chart: ChartConfig,
  meta: AdapterMeta & { providerId?: string; source?: string },
  fullBars: Bar[],
  missingIntervals: HistoricalGapInterval[]
): ReplayDataSourceIdentity {
  const effMarket: MarketType = chart.marketType || meta.marketType || 'spot';
  const sourceKindForFingerprint =
    effMarket === 'synthetic'
      ? 'synthetic'
      : effMarket === 'csv'
        ? 'imported'
        : meta.wsConnected
          ? 'live'
          : 'historical';
  const fingerprint = computeDatasetFingerprint(fullBars, {
    providerId: meta.providerId || meta.provider,
    provider: meta.provider,
    marketType: effMarket,
    symbol: chart.symbol,
    timeframe: chart.tf,
    sourceKind: sourceKindForFingerprint,
  });

  return {
    providerId: meta.providerId || meta.provider || 'unknown',
    provider: meta.provider || 'Unknown Provider',
    exchange: meta.exchange || 'Unknown Exchange',
    marketType: effMarket,
    symbol: chart.symbol,
    timeframe: chart.tf,
    seriesType: chart.seriesType,
    contractType: chart.contractType,
    sourceKind: meta.status || 'UNKNOWN',
    datasetFingerprint: fingerprint,
    coverageStartMs: fullBars.length ? fullBars[0].t : null,
    coverageEndMs: fullBars.length ? fullBars[fullBars.length - 1].t : null,
    barCount: fullBars.length,
    missingIntervalsCount: missingIntervals.length,
    capturedAtIso: new Date().toISOString(),
  };
}

/**
 * Aggregates ONLY genuine historical event markers at or before `currentTimestampMs`.
 * Strictly enforces no look-ahead bias (never renders future entries, exits, or events).
 */
export function buildReplayEventMarkers(params: {
  symbol: string;
  currentTimestampMs: number | null;
  journalTrades: JournalTradeRecord[];
  annotations: ReplayAnnotation[];
  alertHistory: AlertTriggerEvent[];
  calendarEvents: CalendarEvent[];
  marketType?: MarketType;
}): ReplayEventMarker[] {
  const { symbol, currentTimestampMs, journalTrades, annotations, alertHistory, calendarEvents } = params;
  const symUpper = symbol.toUpperCase();
  const maxTs = currentTimestampMs ?? Infinity;
  const markers: ReplayEventMarker[] = [];

  // 1. Journal trade entries & exits
  for (const t of journalTrades) {
    if (t.symbol.toUpperCase() !== symUpper) continue;
    if (t.entryTimestampMs <= maxTs) {
      const clsTag = t.classification === 'hypothetical_replay' ? 'REPLAY' : t.classification === 'actual_imported' ? 'ACTUAL' : 'MANUAL';
      markers.push({
        id: `j_ent_${t.id}`,
        kind: t.direction === 'long' ? 'trade_entry_long' : 'trade_entry_short',
        timestampMs: t.entryTimestampMs,
        price: t.entryPrice,
        symbol: t.symbol,
        title: `${clsTag} ${t.direction.toUpperCase()} Entry`,
        detail: `${t.positionSize} ${t.symbol} @ ${t.entryPrice}${t.strategyName ? ` · ${t.strategyName}` : ''}`,
        sourceId: t.id,
        tone: t.direction === 'long' ? 'emerald' : 'rose',
      });
    }
    if (t.exitTimestampMs && t.exitPrice != null && t.exitTimestampMs <= maxTs) {
      markers.push({
        id: `j_ext_${t.id}`,
        kind: 'trade_exit',
        timestampMs: t.exitTimestampMs,
        price: t.exitPrice,
        symbol: t.symbol,
        title: `Exit (${t.outcome.toUpperCase()})`,
        detail: `${t.symbol} @ ${t.exitPrice} · Net ${t.realizedPnl >= 0 ? '+' : ''}${t.realizedPnl.toFixed(2)}`,
        sourceId: t.id,
        tone: 'gold',
      });
    }
  }

  // 2. Replay annotations & structure observations
  for (const ann of annotations) {
    if (ann.symbol.toUpperCase() !== symUpper) continue;
    if (ann.timestampMs <= maxTs) {
      markers.push({
        id: `ann_${ann.id}`,
        kind: ann.category === 'structure' ? 'structure_obs' : 'annotation',
        timestampMs: ann.timestampMs,
        price: ann.price ?? null,
        symbol: ann.symbol,
        title: ann.title || ann.category.toUpperCase(),
        detail: ann.body,
        sourceId: ann.id,
        tone: ann.category === 'structure' ? 'amber' : 'purple',
      });
    }
  }

  // 3. Genuine historical alert trigger events
  for (const ev of alertHistory) {
    const evTs = ev.barTimestampMs || ev.triggeredAtMs;
    if (ev.symbol.toUpperCase() !== symUpper || evTs > maxTs) continue;
    markers.push({
      id: `al_${ev.id}`,
      kind: 'alert_event',
      timestampMs: evTs,
      price: ev.triggerPrice,
      symbol: ev.symbol,
      title: `Alert: ${ev.alertName}`,
      detail: ev.summary,
      sourceId: ev.alertId,
      tone: 'amber',
    });
  }

  // 4. Genuine historical macroeconomic releases (already filtered by relevance outside or currency match)
  for (const ce of calendarEvents) {
    if (ce.timestampMs > maxTs) continue;
    if (ce.impact !== 'high') continue;
    const curr = (ce.currency || ce.country || '').toUpperCase();
    if (!curr || (!symUpper.includes(curr) && curr !== 'USD' && curr !== 'CRYPTO')) continue;
    markers.push({
      id: `cal_${ce.id}`,
      kind: 'economic_event',
      timestampMs: ce.timestampMs,
      price: null,
      symbol: symUpper,
      title: `[${ce.country}] ${ce.title}`,
      detail: `Actual ${ce.actual || '—'} · Exp ${ce.forecast || '—'} · Prev ${ce.previous || '—'}`,
      sourceId: ce.id,
      tone: 'slate',
    });
  }

  markers.sort((a, b) => a.timestampMs - b.timestampMs);
  return markers;
}

export function formatReplayTimestamp(tsMs: number | null, timezone?: string, marketType?: MarketType): string {
  if (tsMs == null || !Number.isFinite(tsMs)) return '—';
  const tz = resolveEffectiveTimezone(timezone || 'exchange', marketType);
  return `${formatTimestampInTimezone(tsMs, tz, 'full')} (${tz === 'UTC' ? 'UTC' : tz.split('/').pop()?.replace(/_/g, ' ') || tz})`;
}

export function summarizeReplaySessionDiff(sessions: ReplaySessionRecord[]): Array<{
  id: string;
  name: string;
  symbol: string;
  timeframe: string;
  marketType: string;
  rangeLabel: string;
  annotationsCount: number;
  linkedTradesCount: number;
  fingerprint: string;
  gapsCount: number;
}> {
  return sessions.map((s) => ({
    id: s.id,
    name: s.name,
    symbol: s.symbol,
    timeframe: s.timeframe,
    marketType: s.marketType.toUpperCase(),
    rangeLabel: `${new Date(s.startTimestampMs).toISOString().slice(0, 10)} → ${new Date(s.currentTimestampMs).toISOString().slice(0, 10)}`,
    annotationsCount: s.annotations.length,
    linkedTradesCount: s.linkedJournalIds.length,
    fingerprint: s.dataSource.datasetFingerprint,
    gapsCount: s.missingIntervals.length,
  }));
}

export function findBarIndexForReplayTimestamp(bars: Bar[], tsMs: number): number {
  const match = findNearestBarIndexByTimestamp(bars, tsMs, Infinity);
  return match ? match.index : 0;
}

const MAX_INSPECT_GAPS = 12;
const MAX_INSPECT_MARKERS = 25;

/**
 * Pure, bounded read-only runtime snapshot builder for MEVO AI `inspect_replay_state`.
 * Reuses existing replay slicing, gap detection, indicator warm-up, dataset fingerprinting,
 * and past-only event markers. Never leaks future bars/events, never includes raw OHLCV arrays,
 * never mutates saved sessions, and preserves missing values as `null`.
 */
export function buildReplayInspectionSnapshot(params: {
  replay: Pick<
    ReplayRuntimeState,
    'active' | 'playing' | 'sessionId' | 'currentTimestampMs' | 'speedMs' | 'timezone'
  >;
  chart: ChartConfig;
  meta: AdapterMeta | null | undefined;
  fullBars: Bar[];
  activeSession?: Pick<ReplaySessionRecord, 'id' | 'name'> | null;
  journalTrades?: JournalTradeRecord[];
  annotations?: ReplayAnnotation[];
  alertHistory?: AlertTriggerEvent[];
  calendarEvents?: CalendarEvent[];
}): ReplayInspectionSnapshot {
  const { replay, chart, meta, fullBars, activeSession } = params;
  const speedOpt = REPLAY_SPEED_OPTIONS.find((s) => s.intervalMs === replay.speedMs);
  const marketType: MarketType = chart.marketType || 'spot';
  const hasHistory = fullBars.length > 0;
  const effectiveTs = replay.active ? replay.currentTimestampMs : null;
  const slice = sliceBarsAtReplayTimestamp(fullBars, effectiveTs);
  const gapsAll = hasHistory ? detectHistoricalGaps(fullBars, chart.tf) : [];
  const warmupItems = hasHistory
    ? computeIndicatorWarmupReport(
        replay.active ? slice.visibleBars.length : fullBars.length,
        chart.indicators
      )
    : [];
  const pendingItems = warmupItems.filter((w) => !w.ready);

  const dataSourceObj =
    hasHistory && meta
      ? buildReplayDataSourceIdentity(chart, meta, fullBars, gapsAll)
      : null;

  const limitations: string[] = [];
  if (!hasHistory) limitations.push('No historical bars are currently loaded for this chart.');
  if (gapsAll.length > 0) limitations.push(`${gapsAll.length} historical gap interval(s) detected in loaded bars.`);
  if (slice.outOfCoverage && slice.coverageNote) limitations.push(slice.coverageNote);
  if (pendingItems.length > 0) {
    limitations.push(`${pendingItems.length} indicator(s) still warming up at current replay bar.`);
  }
  if (!dataSourceObj?.provider) limitations.push('Data source provider metadata is unavailable.');

  const cutoffMs = replay.active ? replay.currentTimestampMs : null;
  const journalTrades = params.journalTrades ?? [];
  const annotations = params.annotations ?? [];
  const alertHistory = params.alertHistory ?? [];
  const calendarEvents = params.calendarEvents ?? [];

  const pastMarkersAll =
    replay.active && cutoffMs != null && Number.isFinite(cutoffMs)
      ? buildReplayEventMarkers({
          symbol: chart.symbol,
          currentTimestampMs: cutoffMs,
          journalTrades,
          annotations,
          alertHistory,
          calendarEvents,
          marketType,
        }).filter((m) => m.timestampMs <= cutoffMs)
      : [];

  const tradeClassById = new Map<string, JournalTradeRecord['classification']>();
  for (const t of journalTrades) tradeClassById.set(t.id, t.classification);

  let actualImportedTradesCount = 0;
  let manualHistoricalTradesCount = 0;
  let hypotheticalReplayTradesCount = 0;
  let replayAnnotationsCount = 0;
  let structureObservationsCount = 0;
  let historicalAlertsCount = 0;
  let historicalEconomicEventsCount = 0;

  for (const m of pastMarkersAll) {
    if (m.kind === 'annotation') {
      replayAnnotationsCount += 1;
    } else if (m.kind === 'structure_obs') {
      structureObservationsCount += 1;
    } else if (m.kind === 'alert_event') {
      historicalAlertsCount += 1;
    } else if (m.kind === 'economic_event') {
      historicalEconomicEventsCount += 1;
    } else if (m.kind === 'trade_entry_long' || m.kind === 'trade_entry_short' || m.kind === 'trade_exit') {
      const cls = m.sourceId ? tradeClassById.get(m.sourceId) : undefined;
      if (cls === 'hypothetical_replay') {
        hypotheticalReplayTradesCount += 1;
      } else if (cls === 'actual_imported') {
        actualImportedTradesCount += 1;
      } else {
        manualHistoricalTradesCount += 1;
      }
    }
  }

  const verifiedExchangeHistoryCount =
    actualImportedTradesCount + historicalAlertsCount + historicalEconomicEventsCount;
  const actualHistoricalCount = verifiedExchangeHistoryCount;
  const hypotheticalReplayCount =
    hypotheticalReplayTradesCount + replayAnnotationsCount + structureObservationsCount;

  const symUpper = chart.symbol.toUpperCase();
  const annotationsPastCount =
    replay.active && cutoffMs != null && Number.isFinite(cutoffMs)
      ? annotations.filter(
          (a) => a.symbol.toUpperCase() === symUpper && a.timestampMs <= cutoffMs
        ).length
      : 0;

  const status: ReplayInspectionSnapshot['status'] = !hasHistory
    ? 'no_history'
    : replay.active
      ? 'active'
      : 'inactive';

  const currentTsIso =
    replay.active && replay.currentTimestampMs != null && Number.isFinite(replay.currentTimestampMs)
      ? new Date(replay.currentTimestampMs).toISOString()
      : null;

  return {
    status,
    active: replay.active,
    playing: replay.active ? replay.playing : false,
    currentTimestampMs:
      replay.active && replay.currentTimestampMs != null && Number.isFinite(replay.currentTimestampMs)
        ? replay.currentTimestampMs
        : null,
    currentTimestampIso: currentTsIso,
    formattedTimestamp:
      replay.active && replay.currentTimestampMs != null && Number.isFinite(replay.currentTimestampMs)
        ? formatReplayTimestamp(replay.currentTimestampMs, replay.timezone, marketType)
        : null,
    timezone: replay.timezone || 'exchange',
    speedMs: replay.speedMs,
    speedLabel: speedOpt ? speedOpt.label : `${replay.speedMs}ms`,
    activeSessionId: activeSession?.id ?? replay.sessionId ?? null,
    activeSessionName: activeSession?.name ?? null,
    chart: {
      symbol: chart.symbol,
      timeframe: chart.tf,
      marketType,
      exchange: meta?.exchange ?? dataSourceObj?.exchange ?? null,
      seriesType: chart.seriesType ?? null,
      contractType: chart.contractType ?? null,
    },
    coverage: {
      totalBars: slice.totalBars,
      visibleBars: replay.active ? slice.visibleBars.length : fullBars.length,
      currentIndex: hasHistory && replay.active ? slice.currentIndex : null,
      coverageStartMs: slice.coverageStartMs,
      coverageEndMs: slice.coverageEndMs,
      coverageStartIso: slice.coverageStartMs != null ? new Date(slice.coverageStartMs).toISOString() : null,
      coverageEndIso: slice.coverageEndMs != null ? new Date(slice.coverageEndMs).toISOString() : null,
      outOfCoverage: replay.active ? slice.outOfCoverage : false,
      isInsufficientData: !hasHistory || slice.isInsufficientData,
      coverageNote: slice.coverageNote,
      hasGapBeforeCurrent: replay.active ? slice.hasGapBeforeCurrent : false,
      currentGapMs: replay.active && slice.currentGapMs > 0 ? slice.currentGapMs : null,
    },
    gaps: {
      count: gapsAll.length,
      truncated: gapsAll.length > MAX_INSPECT_GAPS,
      intervals: gapsAll.slice(0, MAX_INSPECT_GAPS),
    },
    warmup: {
      totalIndicators: warmupItems.length,
      pendingCount: pendingItems.length,
      pendingLabels: pendingItems.map((w) => w.label),
      items: warmupItems,
    },
    dataSource: {
      providerId: dataSourceObj?.providerId ?? null,
      provider: dataSourceObj?.provider ?? null,
      exchange: dataSourceObj?.exchange ?? null,
      sourceKind: dataSourceObj?.sourceKind ?? null,
      datasetFingerprint: dataSourceObj?.datasetFingerprint ?? null,
      missingIntervalsCount: dataSourceObj ? dataSourceObj.missingIntervalsCount : null,
      limitations,
    },
    markers: {
      totalPastOnly: pastMarkersAll.length,
      truncated: pastMarkersAll.length > MAX_INSPECT_MARKERS,
      actualHistoricalCount,
      hypotheticalReplayCount,
      actualImportedTradesCount,
      manualHistoricalTradesCount,
      hypotheticalReplayTradesCount,
      replayAnnotationsCount,
      structureObservationsCount,
      historicalAlertsCount,
      historicalEconomicEventsCount,
      verifiedExchangeHistoryCount,
      items: pastMarkersAll.slice(-MAX_INSPECT_MARKERS),
    },
    annotationsPastCount,
    supportedSpeedsMs: REPLAY_SPEED_OPTIONS.map((s) => s.intervalMs),
    noLookAheadEnforced: true,
    researchOnlyNote:
      'Historical replay is simulation/research only — no look-ahead bias, no live brokerage orders.',
  };
}

