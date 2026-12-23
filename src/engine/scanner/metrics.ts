/**
 * MEVO Charts — Batch 6: Reusable Causal Scanner Metrics Engine
 *
 * Computes price movement, volume/liquidity, trend/momentum, volatility,
 * price-action structure (distinguishing confirmed closed bars vs developing
 * forming bars), verified order flow (strictly null when unavailable), causal
 * multi-timeframe trend alignment, and benchmark relative strength/correlation.
 * Reuses existing indicators, orderflow CVD, timeframe resampling, and caches.
 */

import type {
  Bar,
  DataProvenanceKind,
  LiveOrderBookState,
  NormalizedTrade,
  SymbolMetadata,
  Ticker24h,
  Timeframe,
} from '../../types/mevo';
import {
  calcADX,
  calcATR,
  calcBB,
  calcEMA,
  calcMACD,
  calcRSI,
  calcSessionVWAP,
  calcSMA,
  calcSupertrend,
} from '../indicators';
import { resolveProvenanceKind } from '../providers';
import { evaluateCvdWindow } from '../quant/agents';
import { TF_MS } from '../timeframes';
import type { DataStatusKind, ScannerMetrics, ScannerProviderId } from './types';

function classifySessionUtcSimple(tsMs: number): string {
  const h = new Date(tsMs).getUTCHours();
  if (h >= 13 && h < 17) return 'overlap';
  if (h >= 7 && h < 13) return 'london';
  if (h >= 17 && h < 21) return 'ny';
  if (h >= 0 && h < 7) return 'asia';
  return 'off_hours';
}

function inferAssetClass(meta: SymbolMetadata): string {
  if (meta.marketType === 'synthetic') {
    const s = meta.symbol.toUpperCase();
    if (s.includes('XAU')) return 'Commodities (Demo)';
    if (s.includes('EUR') || s.includes('ZAR')) return 'FX (Demo)';
    if (s.includes('SPX')) return 'Indices (Demo)';
    return 'Crypto (Demo)';
  }
  if (meta.marketType === 'csv') return 'Imported File';
  return 'Crypto';
}

function lastFinite(arr: Array<number | null | undefined>, offset = 0): number | null {
  const idx = arr.length - 1 - offset;
  if (idx < 0 || idx >= arr.length) return null;
  const v = arr[idx];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function countMissingBars(bars: Bar[], tf: Timeframe): number {
  const step = TF_MS[tf];
  if (!step || bars.length < 2) return 0;
  let gaps = 0;
  for (let i = 1; i < bars.length; i++) {
    const dt = bars[i].t - bars[i - 1].t;
    if (dt > step * 1.65) {
      gaps += Math.max(1, Math.round(dt / step) - 1);
    }
  }
  return gaps;
}

function detectSwings(bars: Bar[], radius = 3): {
  highs: Array<{ idx: number; px: number }>;
  lows: Array<{ idx: number; px: number }>;
} {
  const highs: Array<{ idx: number; px: number }> = [];
  const lows: Array<{ idx: number; px: number }> = [];
  // Strictly exclude rightmost unconfirmed radius bars
  for (let i = radius; i < bars.length - radius; i++) {
    const h = bars[i].h;
    const l = bars[i].l;
    let isH = true;
    let isL = true;
    for (let k = i - radius; k <= i + radius; k++) {
      if (k === i) continue;
      if (bars[k].h >= h) isH = false;
      if (bars[k].l <= l) isL = false;
      if (!isH && !isL) break;
    }
    if (isH) highs.push({ idx: i, px: h });
    if (isL) lows.push({ idx: i, px: l });
  }
  return { highs, lows };
}

function classifyStructure(highs: Array<{ px: number }>, lows: Array<{ px: number }>): string {
  if (highs.length < 2 || lows.length < 2) return 'Insufficient';
  const h1 = highs[highs.length - 2].px;
  const h2 = highs[highs.length - 1].px;
  const l1 = lows[lows.length - 2].px;
  const l2 = lows[lows.length - 1].px;
  if (h2 > h1 && l2 > l1) return 'HH/HL';
  if (h2 < h1 && l2 < l1) return 'LH/LL';
  return 'Mixed';
}

function computeReturnPctOver(bars: Bar[], lookback: number): number | null {
  if (bars.length <= lookback || lookback < 1) return null;
  const start = bars[bars.length - 1 - lookback].c;
  const end = bars[bars.length - 1].c;
  if (!Number.isFinite(start) || start <= 0 || !Number.isFinite(end)) return null;
  return ((end - start) / start) * 100;
}

export function alignAndCorrelate(
  barsA: Bar[],
  barsB: Bar[],
  lookbackBars: number
): { correlation: number | null; rolling20: number | null; overlap: number } {
  if (!barsA.length || !barsB.length) return { correlation: null, rolling20: null, overlap: 0 };
  const mapB = new Map<number, number>();
  for (const b of barsB) mapB.set(b.t, b.c);

  const aligned: Array<{ a: number; b: number }> = [];
  for (const ba of barsA) {
    const cb = mapB.get(ba.t);
    if (cb != null && Number.isFinite(cb) && cb > 0 && Number.isFinite(ba.c) && ba.c > 0) {
      aligned.push({ a: ba.c, b: cb });
    }
  }
  const sliced = aligned.slice(-Math.max(lookbackBars + 1, 22));
  if (sliced.length < 11) return { correlation: null, rolling20: null, overlap: Math.max(0, sliced.length - 1) };

  const rA: number[] = [];
  const rB: number[] = [];
  for (let i = 1; i < sliced.length; i++) {
    rA.push(Math.log(sliced[i].a / sliced[i - 1].a));
    rB.push(Math.log(sliced[i].b / sliced[i - 1].b));
  }

  const pearson = (xs: number[], ys: number[]): number | null => {
    const n = Math.min(xs.length, ys.length);
    if (n < 10) return null;
    let mx = 0;
    let my = 0;
    for (let i = 0; i < n; i++) {
      mx += xs[i];
      my += ys[i];
    }
    mx /= n;
    my /= n;
    let num = 0;
    let dx = 0;
    let dy = 0;
    for (let i = 0; i < n; i++) {
      const a = xs[i] - mx;
      const b = ys[i] - my;
      num += a * b;
      dx += a * a;
      dy += b * b;
    }
    const den = Math.sqrt(dx * dy);
    return den > 1e-12 ? num / den : null;
  };

  return {
    correlation: pearson(rA, rB),
    rolling20: rA.length >= 20 ? pearson(rA.slice(-20), rB.slice(-20)) : null,
    overlap: rA.length,
  };
}

export interface ComputeMetricsInput {
  meta: SymbolMetadata;
  timeframe: Timeframe;
  higherTimeframe: Timeframe | null;
  bars: Bar[];
  htfBars: Bar[];
  ticker: Ticker24h | null;
  trades: NormalizedTrade[];
  orderBook: LiveOrderBookState | null;
  benchmarkBars: Bar[];
  lookbackBars: number;
  nowMs?: number;
  isLiveFeed: boolean;
  providerId?: ScannerProviderId;
  provenance?: DataProvenanceKind;
  isUnresolved?: boolean;
  tickersUpdatedAtMs?: number | null;
  wsConnected?: boolean;
  feedDisconnected?: boolean;
}

export function computeDataQualityScore(params: {
  dataStatus: DataStatusKind;
  barCount: number;
  missingBarCount: number;
  cvdVerified: boolean;
  isResampled: boolean;
}): number {
  const { dataStatus, barCount, missingBarCount, cvdVerified, isResampled } = params;
  if (dataStatus === 'unavailable') return 0;
  if (dataStatus === 'synthetic') return 40;
  let qScore = 100;
  if (barCount < 20) qScore -= 35;
  else if (barCount < 60) qScore -= 15;
  if (missingBarCount > 0) qScore -= Math.min(20, missingBarCount * 3);
  if (dataStatus === 'delayed') qScore -= 10;
  if (dataStatus === 'unknown') qScore -= 20;
  if (dataStatus === 'cached') qScore -= 25;
  if (dataStatus === 'disconnected') qScore -= 30;
  if (dataStatus === 'stale') qScore -= 35;
  if (!cvdVerified) qScore -= 8;
  if (isResampled) qScore -= 5;
  return Math.max(0, Math.min(100, qScore));
}

export const SCANNER_FRESHNESS_THRESHOLDS = {
  /** Max provider-update age to qualify as 'live' when WebSocket connection is confirmed. */
  liveMaxAgeMs: 120_000,
  /** Max provider-update age before data transitions from 'delayed'/'cached' to 'stale'. */
  delayedMaxAgeMs: 600_000,
  /** Max candle-open age multiplier (× timeframe step) before candles are treated as lagging/stale. */
  barStaleStepMult: 8,
} as const;

export function resolveDataStatus(input: ComputeMetricsInput): DataStatusKind {
  const {
    meta,
    bars,
    ticker,
    timeframe,
    nowMs = Date.now(),
    isLiveFeed,
    provenance,
    isUnresolved,
    tickersUpdatedAtMs,
    wsConnected,
    feedDisconnected,
  } = input;
  if (isUnresolved) return 'unavailable';
  if (meta.marketType === 'synthetic' || provenance === 'synthetic-research') return 'synthetic';
  if (bars.some((b) => b.isResampled || b.sourceLayer === 'resampled') || provenance === 'derived-resampled') {
    return 'resampled';
  }
  if (meta.marketType === 'csv' || provenance === 'imported-historical' || bars.some((b) => b.sourceLayer === 'csv')) {
    return bars.length > 0 ? 'historical' : 'unavailable';
  }
  if (!bars.length && !ticker) return 'unavailable';
  if (!isLiveFeed) return 'historical';
  if (feedDisconnected === true) return 'disconnected';

  const { liveMaxAgeMs, delayedMaxAgeMs, barStaleStepMult } = SCANNER_FRESHNESS_THRESHOLDS;
  const step = TF_MS[timeframe] || 60_000;
  const last = bars.length > 0 ? bars[bars.length - 1] : null;
  const barAgeMs = last ? Math.max(0, nowMs - last.t) : null;
  const tickerAgeMs =
    tickersUpdatedAtMs != null && Number.isFinite(tickersUpdatedAtMs)
      ? Math.max(0, nowMs - tickersUpdatedAtMs)
      : null;

  // Case 1: Active WebSocket stream explicitly confirmed
  if (wsConnected === true) {
    if (tickerAgeMs !== null) {
      if (tickerAgeMs > delayedMaxAgeMs) return 'stale';
      if (tickerAgeMs > liveMaxAgeMs) return 'delayed';
      if (barAgeMs !== null && barAgeMs > step * barStaleStepMult) return 'delayed';
      return 'live';
    }
    // Never label live purely from recent historical candles when provider update timestamp is missing
    if (barAgeMs !== null && barAgeMs > step * barStaleStepMult) return 'stale';
    return 'unknown';
  }

  // Case 2: WebSocket explicitly disconnected — never classify as 'live'
  if (wsConnected === false) {
    if (tickerAgeMs !== null) {
      if (tickerAgeMs <= liveMaxAgeMs) return 'delayed';
      if (tickerAgeMs <= delayedMaxAgeMs) return 'cached';
      return 'stale';
    }
    if (barAgeMs !== null) {
      return barAgeMs <= step * barStaleStepMult ? 'cached' : 'stale';
    }
    return 'disconnected';
  }

  // Case 3: Connection metadata missing (undefined) — never convert into confirmed disconnection or live
  if (tickerAgeMs !== null) {
    if (tickerAgeMs <= liveMaxAgeMs) return 'delayed';
    if (tickerAgeMs <= delayedMaxAgeMs) return 'cached';
    return 'stale';
  }

  return 'unknown';
}

export function computeScannerMetrics(input: ComputeMetricsInput): ScannerMetrics {
  const {
    meta,
    timeframe,
    higherTimeframe,
    bars,
    htfBars,
    ticker,
    trades,
    orderBook,
    benchmarkBars,
    lookbackBars,
    nowMs = Date.now(),
    providerId,
    provenance,
    isUnresolved,
    tickersUpdatedAtMs,
  } = input;

  const dataStatus = resolveDataStatus(input);
  const resolvedProviderId: ScannerProviderId = isUnresolved
    ? 'unknown'
    : providerId ??
      (meta.marketType === 'csv' || bars.some((b) => b.sourceLayer === 'csv')
        ? 'local-csv'
        : 'unknown');
  const resolvedProvenance: DataProvenanceKind = isUnresolved
    ? 'unavailable'
    : provenance ??
      resolveProvenanceKind(
        bars,
        meta.marketType === 'synthetic'
          ? 'synthetic-research'
          : meta.marketType === 'csv'
            ? 'imported-historical'
            : ticker
              ? 'exchange-observed'
              : 'unavailable'
      );
  const missingFields: string[] = isUnresolved ? ['unresolved_symbol_metadata'] : [];
  const stepMs = TF_MS[timeframe] || 3_600_000;

  const lastBar = bars.length ? bars[bars.length - 1] : null;
  const isDevelopingBar = Boolean(
    lastBar && (lastBar.isClosed === false || nowMs - lastBar.t < stepMs)
  );
  // Closed slice strictly excludes forming bar for confirmed indicator/breakout checks
  const closedBars = isDevelopingBar && bars.length > 1 ? bars.slice(0, -1) : bars;
  const lastClosed = closedBars.length ? closedBars[closedBars.length - 1] : null;
  const prevClosed = closedBars.length >= 2 ? closedBars[closedBars.length - 2] : null;

  const closes = bars.map((b) => b.c);
  const closedCloses = closedBars.map((b) => b.c);

  const price = lastBar?.c ?? ticker?.lastPrice ?? null;
  const prevClose = prevClosed?.c ?? null;
  const priceChangeAbs = lastClosed && prevClosed ? lastClosed.c - prevClosed.c : null;
  const priceChangePct =
    lastClosed && prevClosed && prevClosed.c > 0
      ? ((lastClosed.c - prevClosed.c) / prevClosed.c) * 100
      : null;
  const change24hPct = ticker?.priceChangePercent ?? null;

  const missingBarCount = countMissingBars(bars, timeframe);
  const isResampled = bars.some((b) => b.isResampled || b.sourceLayer === 'resampled');
  const isSynthetic = meta.marketType === 'synthetic';
  const freshnessMs =
    tickersUpdatedAtMs != null && Number.isFinite(tickersUpdatedAtMs)
      ? Math.max(0, nowMs - tickersUpdatedAtMs)
      : lastBar
        ? Math.max(0, nowMs - lastBar.t)
        : null;

  // Base defaults (null = unavailable, never fabricated!)
  let dailyHigh: number | null = null;
  let dailyLow: number | null = null;
  let distFromHighPct: number | null = null;
  let distFromLowPct: number | null = null;
  let priceRangePct: number | null = null;
  let gapPct: number | null = null;
  let avgVolume20: number | null = null;
  let relativeVolume: number | null = null;
  let volumeAcceleration: number | null = null;
  let volumeExpansion: boolean | null = null;

  let ema20: number | null = null;
  let ema50: number | null = null;
  let ema200: number | null = null;
  let sma50: number | null = null;
  let ema20SlopePct: number | null = null;
  let ema50SlopePct: number | null = null;
  let distFromEma20Pct: number | null = null;
  let distFromEma50Pct: number | null = null;
  let distFromEma200Pct: number | null = null;
  let distFromVwapPct: number | null = null;
  let vwapReclaim: boolean | null = null;
  let aboveEma20: boolean | null = null;
  let aboveEma50: boolean | null = null;
  let aboveEma200: boolean | null = null;
  let ema20AboveEma50: boolean | null = null;
  let emaCrossBull: boolean | null = null;
  let emaCrossBear: boolean | null = null;

  let rsi14: number | null = null;
  let macdLine: number | null = null;
  let macdSignal: number | null = null;
  let macdHist: number | null = null;
  let roc10Pct: number | null = null;
  let momentum10: number | null = null;
  let adx14: number | null = null;
  let supertrendDir: number | null = null;

  let atr14: number | null = null;
  let atrPct: number | null = null;
  let histVolAnnualPct: number | null = null;
  let volPercentile: number | null = null;
  let rangeExpansionRatio: number | null = null;
  let bbWidthPct: number | null = null;
  let volExpansionFlag: boolean | null = null;
  let volCompressionFlag: boolean | null = null;

  let swingHigh: number | null = null;
  let swingLow: number | null = null;
  let rangePositionPct: number | null = null;
  let isBreakoutConfirmed: boolean | null = null;
  let isBreakdownConfirmed: boolean | null = null;
  let isBreakoutDeveloping: boolean | null = null;
  let isBreakdownDeveloping: boolean | null = null;
  let isNewHigh20: boolean | null = null;
  let isNewLow20: boolean | null = null;
  let structurePattern: string | null = null;
  let distToResistancePct: number | null = null;
  let distToSupportPct: number | null = null;
  let displacementPct: number | null = null;

  if (bars.length >= 2) {
    // 20-bar high/low/range
    const win20 = bars.slice(-20);
    dailyHigh = Math.max(...win20.map((b) => b.h));
    dailyLow = Math.min(...win20.map((b) => b.l));
    if (price != null && dailyHigh > 0) distFromHighPct = ((dailyHigh - price) / dailyHigh) * 100;
    if (price != null && dailyLow > 0) distFromLowPct = ((price - dailyLow) / dailyLow) * 100;
    if (lastBar && lastBar.c > 0) priceRangePct = ((lastBar.h - lastBar.l) / lastBar.c) * 100;
    if (dailyHigh > dailyLow && price != null) {
      rangePositionPct = ((price - dailyLow) / (dailyHigh - dailyLow)) * 100;
    }

    // Meaningful gap check only when an actual timestamp gap occurs (or non-crypto)
    if (lastBar && prevClosed && prevClosed.c > 0) {
      const hasSessionBreak =
        missingBarCount > 0 || (meta.marketType === 'synthetic' && meta.symbol.includes('SPX'));
      if (hasSessionBreak) gapPct = ((lastBar.o - prevClosed.c) / prevClosed.c) * 100;
    }

    // Volume metrics
    if (bars.length >= 21) {
      const prior20 = closedBars.slice(-21, -1);
      const vSum = prior20.reduce((s, b) => s + b.v, 0);
      avgVolume20 = prior20.length > 0 ? vSum / prior20.length : null;
      if (avgVolume20 && avgVolume20 > 0 && lastBar) {
        relativeVolume = lastBar.v / avgVolume20;
        volumeExpansion = relativeVolume >= 1.5;
      }
      const recent5 = closedBars.slice(-5);
      if (recent5.length >= 5 && avgVolume20 && avgVolume20 > 0) {
        const avg5 = recent5.reduce((s, b) => s + b.v, 0) / 5;
        volumeAcceleration = avg5 / avgVolume20;
      }
    }

    // Moving averages (on closed bars for reliable signals)
    const e20 = calcEMA(closedCloses, 20);
    const e50 = calcEMA(closedCloses, 50);
    const e200 = calcEMA(closedCloses, 200);
    const s50 = calcSMA(closedCloses, 50);
    ema20 = lastFinite(e20);
    ema50 = lastFinite(e50);
    ema200 = lastFinite(e200);
    sma50 = lastFinite(s50);

    const e20Prev5 = lastFinite(e20, 5);
    const e50Prev5 = lastFinite(e50, 5);
    if (ema20 != null && e20Prev5 && e20Prev5 > 0) ema20SlopePct = ((ema20 - e20Prev5) / e20Prev5) * 100;
    if (ema50 != null && e50Prev5 && e50Prev5 > 0) ema50SlopePct = ((ema50 - e50Prev5) / e50Prev5) * 100;

    if (price != null) {
      if (ema20 && ema20 > 0) {
        distFromEma20Pct = ((price - ema20) / ema20) * 100;
        aboveEma20 = price > ema20;
      }
      if (ema50 && ema50 > 0) {
        distFromEma50Pct = ((price - ema50) / ema50) * 100;
        aboveEma50 = price > ema50;
      }
      if (ema200 && ema200 > 0) {
        distFromEma200Pct = ((price - ema200) / ema200) * 100;
        aboveEma200 = price > ema200;
      }
    }

    if (ema20 != null && ema50 != null) {
      ema20AboveEma50 = ema20 > ema50;
      const e20p = lastFinite(e20, 1);
      const e50p = lastFinite(e50, 1);
      if (e20p != null && e50p != null) {
        emaCrossBull = e20p <= e50p && ema20 > ema50;
        emaCrossBear = e20p >= e50p && ema20 < ema50;
      }
    }

    // Momentum indicators
    rsi14 = lastFinite(calcRSI(closedCloses, 14));
    const macd = calcMACD(closedCloses);
    macdLine = lastFinite(macd.macd);
    macdSignal = lastFinite(macd.sig);
    macdHist = lastFinite(macd.hist);

    if (closedCloses.length >= 11) {
      const cPrev10 = closedCloses[closedCloses.length - 11];
      const cNow = closedCloses[closedCloses.length - 1];
      momentum10 = cNow - cPrev10;
      if (cPrev10 > 0) roc10Pct = ((cNow - cPrev10) / cPrev10) * 100;
    }

    if (closedBars.length >= 28) {
      const adxRes = calcADX(closedBars, 14);
      adx14 = lastFinite(adxRes.adx);
    }
    if (closedBars.length >= 15) {
      const st = calcSupertrend(closedBars, 10, 3);
      supertrendDir = st.dir[st.dir.length - 1] ?? null;
    }

    // Session VWAP
    const vwapRes = calcSessionVWAP(bars);
    const vLast = vwapRes.vwap[vwapRes.vwap.length - 1];
    const vPrev = vwapRes.vwap.length >= 2 ? vwapRes.vwap[vwapRes.vwap.length - 2] : null;
    if (price != null && vLast && vLast > 0) {
      distFromVwapPct = ((price - vLast) / vLast) * 100;
    }
    if (lastClosed && prevClosed && vPrev && vLast) {
      const cPrevV = closedBars.length >= 2 ? vwapRes.vwap[closedBars.length - 2] : null;
      const cLastV = vwapRes.vwap[closedBars.length - 1];
      if (cPrevV && cLastV) vwapReclaim = prevClosed.c <= cPrevV && lastClosed.c > cLastV;
    }

    // Volatility
    const atrSeries = calcATR(closedBars, 14);
    atr14 = lastFinite(atrSeries);
    if (atr14 != null && lastClosed && lastClosed.c > 0) {
      atrPct = (atr14 / lastClosed.c) * 100;
    }

    if (closedCloses.length >= 21) {
      const logRets: number[] = [];
      for (let i = closedCloses.length - 20; i < closedCloses.length; i++) {
        if (closedCloses[i] > 0 && closedCloses[i - 1] > 0) {
          logRets.push(Math.log(closedCloses[i] / closedCloses[i - 1]));
        }
      }
      if (logRets.length >= 15) {
        const mean = logRets.reduce((s, r) => s + r, 0) / logRets.length;
        const variance = logRets.reduce((s, r) => s + (r - mean) ** 2, 0) / Math.max(1, logRets.length - 1);
        const barsPerYear = (365.25 * 86_400_000) / Math.max(1000, stepMs);
        histVolAnnualPct = Math.sqrt(variance * barsPerYear) * 100;
      }
    }

    // Trailing ATR% percentile (causal over up to 80 bars)
    if (atrPct != null && atrSeries.length >= 25) {
      const pcts: number[] = [];
      const start = Math.max(0, closedBars.length - 80);
      for (let i = start; i < closedBars.length; i++) {
        if (atrSeries[i] != null && closedBars[i].c > 0) {
          pcts.push((atrSeries[i]! / closedBars[i].c) * 100);
        }
      }
      if (pcts.length >= 12) {
        const below = pcts.filter((x) => x <= atrPct!).length;
        volPercentile = (below / pcts.length) * 100;
      }
    }

    if (closedBars.length >= 21) {
      const priorRanges = closedBars.slice(-21, -1).map((b) => b.h - b.l);
      const meanRange = priorRanges.reduce((s, r) => s + r, 0) / priorRanges.length;
      const lastRange = lastBar ? lastBar.h - lastBar.l : 0;
      if (meanRange > 0) rangeExpansionRatio = lastRange / meanRange;

      const priorBodies = closedBars.slice(-21, -1).map((b) => Math.abs(b.c - b.o));
      const meanBody = priorBodies.reduce((s, r) => s + r, 0) / priorBodies.length;
      const curBody = lastClosed ? Math.abs(lastClosed.c - lastClosed.o) : 0;
      if (meanBody > 0) displacementPct = curBody / meanBody;
    }

    if (closedCloses.length >= 20) {
      const bb = calcBB(closedCloses, 20, 2);
      const up = lastFinite(bb.up);
      const dn = lastFinite(bb.dn);
      const mid = lastFinite(bb.mid);
      if (up != null && dn != null && mid && mid > 0) {
        bbWidthPct = ((up - dn) / mid) * 100;
      }
    }

    if (volPercentile != null || rangeExpansionRatio != null) {
      volExpansionFlag =
        (volPercentile != null && volPercentile >= 75) ||
        (rangeExpansionRatio != null && rangeExpansionRatio >= 1.6);
      volCompressionFlag =
        volPercentile != null &&
        volPercentile <= 25 &&
        (bbWidthPct == null || bbWidthPct < 4.5);
    }

    // Confirmed vs Developing breakouts (NEVER confuse developing bar with confirmed close!)
    if (closedBars.length >= 22) {
      const prior20Closed = closedBars.slice(-21, -1);
      const priorHigh = Math.max(...prior20Closed.map((b) => b.h));
      const priorLow = Math.min(...prior20Closed.map((b) => b.l));
      if (lastClosed) {
        isBreakoutConfirmed = lastClosed.c > priorHigh;
        isBreakdownConfirmed = lastClosed.c < priorLow;
        isNewHigh20 = lastClosed.h >= priorHigh;
        isNewLow20 = lastClosed.l <= priorLow;
      }
      if (isDevelopingBar && lastBar) {
        const prior20Live = closedBars.slice(-20);
        const lh = Math.max(...prior20Live.map((b) => b.h));
        const ll = Math.min(...prior20Live.map((b) => b.l));
        isBreakoutDeveloping = lastBar.c > lh || lastBar.h > lh;
        isBreakdownDeveloping = lastBar.c < ll || lastBar.l < ll;
      } else {
        isBreakoutDeveloping = false;
        isBreakdownDeveloping = false;
      }
    }

    // Causal Swing Structure
    const swings = detectSwings(closedBars, 3);
    structurePattern = classifyStructure(swings.highs, swings.lows);
    if (swings.highs.length > 0) {
      swingHigh = swings.highs[swings.highs.length - 1].px;
      if (price != null && price > 0) {
        const above = swings.highs.filter((s) => s.px >= price).map((s) => s.px);
        const res = above.length ? Math.min(...above) : swingHigh;
        distToResistancePct = ((res - price) / price) * 100;
      }
    }
    if (swings.lows.length > 0) {
      swingLow = swings.lows[swings.lows.length - 1].px;
      if (price != null && price > 0) {
        const below = swings.lows.filter((s) => s.px <= price).map((s) => s.px);
        const sup = below.length ? Math.max(...below) : swingLow;
        distToSupportPct = ((price - sup) / price) * 100;
      }
    }
  } else {
    missingFields.push('historical_bars');
  }

  // Multi-Timeframe Alignment (strictly closed HTF bars)
  let htfTrendDir: number | null = null;
  let mtfAligned: boolean | null = null;
  let mtfConflict: boolean | null = null;
  if (higherTimeframe && htfBars.length >= 22) {
    const htfClosed = htfBars.length > 1 && htfBars[htfBars.length - 1].isClosed === false
      ? htfBars.slice(0, -1)
      : htfBars;
    const htfCloses = htfClosed.map((b) => b.c);
    const he20 = lastFinite(calcEMA(htfCloses, 20));
    const hLast = htfCloses[htfCloses.length - 1];
    if (he20 != null && hLast != null) {
      htfTrendDir = hLast > he20 ? 1 : hLast < he20 ? -1 : 0;
      if (aboveEma20 != null && htfTrendDir !== 0) {
        const baseDir = aboveEma20 ? 1 : -1;
        mtfAligned = baseDir === htfTrendDir;
        mtfConflict = baseDir !== htfTrendDir;
      }
    }
  } else if (higherTimeframe) {
    missingFields.push(`mtf_${higherTimeframe}`);
  }

  // Order Flow (ONLY when verified exchange data / live trades / synced DOM exist)
  let cvd20: number | null = null;
  let cvdVerified = false;
  let buySellImbalancePct: number | null = null;
  if (closedBars.length >= 5) {
    const cvdEval = evaluateCvdWindow(closedBars, meta.marketType, 20);
    if (cvdEval.verified && cvdEval.cvd != null) {
      cvdVerified = true;
      cvd20 = cvdEval.cvd;
      const win = closedBars.slice(-20);
      const buySum = win.reduce((s, b) => s + b.buyVol, 0);
      const sellSum = win.reduce((s, b) => s + b.sellVol, 0);
      const tot = buySum + sellSum;
      if (tot > 0) buySellImbalancePct = ((buySum - sellSum) / tot) * 100;
    } else {
      missingFields.push('verified_taker_flow');
    }
  }

  let aggressiveTradeRatio: number | null = null;
  let largeTradeCount: number | null = null;
  if (trades.length >= 10 && meta.marketType !== 'synthetic') {
    const buys = trades.filter((t) => t.aggressorSide === 'BUY').length;
    aggressiveTradeRatio = buys / trades.length;
    const sizes = trades.map((t) => t.qty).sort((a, b) => a - b);
    const median = sizes[Math.floor(sizes.length / 2)] || 0;
    if (median > 0) largeTradeCount = trades.filter((t) => t.qty >= median * 3).length;
  } else {
    missingFields.push('agg_trades_buffer');
  }

  let spreadBps: number | null = null;
  let topDepthTotal: number | null = null;
  let domImbalancePct: number | null = null;
  if (orderBook && !orderBook.quality.isSynthetic) {
    spreadBps = orderBook.spreadBps;
    topDepthTotal = orderBook.bidDepthTotal + orderBook.askDepthTotal;
    domImbalancePct = orderBook.depthImbalancePct;
  } else {
    missingFields.push('l2_depth');
  }

  // Volume / Liquidity
  const baseVolume = ticker ? ticker.baseVolume ?? ticker.volume : lastBar?.v ?? null;
  const quoteVolume = ticker?.quoteVolume ?? null;
  let liquidityBandScore: number | null = null;
  if (quoteVolume != null && quoteVolume > 0) {
    // Log-scaled heuristic: $1M => ~40, $10M => ~60, $100M => ~80, $1B => ~100
    const logScore = Math.max(0, Math.min(100, (Math.log10(Math.max(10_000, quoteVolume)) - 4) * 20));
    const spreadPenalty = spreadBps != null ? Math.min(35, spreadBps * 1.5) : 0;
    liquidityBandScore = Math.max(0, Math.min(100, logScore - spreadPenalty));
  }

  // Cross-Market Relative Strength & Correlation vs Benchmark
  const perfLookbackPct = computeReturnPctOver(closedBars, lookbackBars);
  let relativeStrengthPct: number | null = null;
  let benchmarkCorr: number | null = null;
  let benchmarkOverlapBars = 0;
  if (benchmarkBars.length >= 12 && closedBars.length >= 12) {
    const benchClosed =
      benchmarkBars.length > 1 && benchmarkBars[benchmarkBars.length - 1].isClosed === false
        ? benchmarkBars.slice(0, -1)
        : benchmarkBars;
    const benchRet = computeReturnPctOver(benchClosed, lookbackBars);
    if (perfLookbackPct != null && benchRet != null) {
      relativeStrengthPct = perfLookbackPct - benchRet;
    }
    const corr = alignAndCorrelate(closedBars, benchClosed, lookbackBars);
    benchmarkCorr = corr.correlation;
    benchmarkOverlapBars = corr.overlap;
  } else {
    missingFields.push('benchmark_alignment');
  }

  // Data Quality Score (0..100 honest completeness indicator)
  const qScore = computeDataQualityScore({
    dataStatus,
    barCount: bars.length,
    missingBarCount,
    cvdVerified,
    isResampled,
  });

  void closes; // reserved for future metric additions

  return {
    symbol: meta.symbol,
    name: meta.name,
    marketType: meta.marketType,
    providerId: resolvedProviderId,
    exchange: meta.exchange,
    contractType: meta.contractType,
    baseAsset: meta.baseAsset,
    quoteAsset: meta.quoteAsset,
    assetClass: inferAssetClass(meta),
    timeframe,
    higherTimeframe,
    sessionUtc: lastBar ? classifySessionUtcSimple(lastBar.t) : 'unknown',
    regime: 'transition',
    regimeEvidenceScore: null,
    freshnessMs,
    dataStatus,
    provenance: resolvedProvenance,
    isResampled,
    isSynthetic,
    isDevelopingBar,
    price,
    prevClose,
    priceChangeAbs,
    priceChangePct,
    change24hPct,
    dailyHigh,
    dailyLow,
    distFromHighPct,
    distFromLowPct,
    priceRangePct,
    distFromEma20Pct,
    distFromEma50Pct,
    distFromEma200Pct,
    distFromVwapPct,
    gapPct,
    baseVolume,
    quoteVolume,
    avgVolume20,
    relativeVolume,
    volumeAcceleration,
    volumeExpansion,
    spreadBps,
    topDepthTotal,
    liquidityBandScore,
    ema20,
    ema50,
    ema200,
    sma50,
    ema20SlopePct,
    ema50SlopePct,
    aboveEma20,
    aboveEma50,
    aboveEma200,
    ema20AboveEma50,
    emaCrossBull,
    emaCrossBear,
    rsi14,
    macdHist,
    macdLine,
    macdSignal,
    roc10Pct,
    momentum10,
    adx14,
    supertrendDir,
    htfTrendDir,
    mtfAligned,
    mtfConflict,
    atr14,
    atrPct,
    histVolAnnualPct,
    volPercentile,
    rangeExpansionRatio,
    bbWidthPct,
    volExpansionFlag,
    volCompressionFlag,
    swingHigh,
    swingLow,
    rangePositionPct,
    isBreakoutConfirmed,
    isBreakdownConfirmed,
    isBreakoutDeveloping,
    isBreakdownDeveloping,
    isNewHigh20,
    isNewLow20,
    structurePattern,
    distToResistancePct,
    distToSupportPct,
    displacementPct,
    vwapReclaim,
    cvd20,
    cvdVerified,
    buySellImbalancePct,
    aggressiveTradeRatio,
    largeTradeCount,
    domImbalancePct,
    volumeProfilePoc: null,
    relativeStrengthPct,
    perfLookbackPct,
    benchmarkCorr,
    benchmarkOverlapBars,
    barCount: bars.length,
    missingBarCount,
    missingFields,
    dataQualityScore: qScore,
  };
}
