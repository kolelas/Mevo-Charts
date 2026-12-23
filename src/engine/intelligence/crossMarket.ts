// src/engine/intelligence/crossMarket.ts
// MEVO CHARTS — Batch 10: Timestamp-Aligned Cross-Market Intelligence Engine

import type { Bar, MarketType, Timeframe } from '../../types/mevo';
import type {
  CrossMarketPairMetric,
  CrossMarketReport,
  DataQualityState,
  LeadLagResult,
  RelativeStrengthEntry,
} from './types';

function pearson(xs: number[], ys: number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 8) return null;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const mx = sumX / n;
  const my = sumY / n;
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
  const denom = Math.sqrt(dx * dy);
  if (denom <= 1e-12) return null;
  return Math.max(-1, Math.min(1, num / denom));
}

function buildReturnMap(bars: Bar[]): Map<number, number> {
  const m = new Map<number, number>();
  for (let i = 1; i < bars.length; i++) {
    const prev = bars[i - 1].c;
    if (prev > 0 && Number.isFinite(bars[i].c)) {
      m.set(bars[i].t, (bars[i].c - prev) / prev);
    }
  }
  return m;
}

function alignReturns(mapA: Map<number, number>, mapB: Map<number, number>, maxCount: number) {
  const timestamps: number[] = [];
  mapA.forEach((_, ts) => {
    if (mapB.has(ts)) timestamps.push(ts);
  });
  timestamps.sort((a, b) => a - b);
  const sliced = timestamps.slice(-maxCount);
  const xs = sliced.map((ts) => mapA.get(ts)!);
  const ys = sliced.map((ts) => mapB.get(ts)!);
  return { timestamps: sliced, xs, ys };
}

/**
 * Computes genuine timestamp-aligned cross-market correlations, shifts, relative strength,
 * breadth, and lead/lag exploration. Never mixes incompatible timestamps.
 */
export function computeCrossMarketReport(params: {
  baseSymbol: string;
  timeframe: Timeframe;
  seriesList: Array<{
    symbol: string;
    marketType: MarketType;
    bars: Bar[];
    qualityState: DataQualityState;
  }>;
  lookbackBars?: number;
  rollingWindow?: number;
}): CrossMarketReport {
  const { baseSymbol, timeframe, seriesList } = params;
  const lookbackBars = Math.max(20, params.lookbackBars ?? 160);
  const rollingWindow = Math.max(10, Math.min(60, params.rollingWindow ?? 30));
  const generatedAtIso = new Date().toISOString();

  const validSeries = seriesList.filter((s) => s.bars.length >= 15);
  const missingSymbols = seriesList.filter((s) => s.bars.length < 15).map((s) => s.symbol);
  const symbolsAnalyzed = validSeries.map((s) => s.symbol);

  const retMaps = new Map<string, Map<number, number>>();
  validSeries.forEach((s) => { retMaps.set(s.symbol, buildReturnMap(s.bars)); });

  const matrix: Record<string, Record<string, number | null>> = {};
  const pairMetrics: CrossMarketPairMetric[] = [];

  for (let i = 0; i < validSeries.length; i++) {
    const a = validSeries[i];
    matrix[a.symbol] = {};
    const mapA = retMaps.get(a.symbol)!;
    for (let j = 0; j < validSeries.length; j++) {
      const b = validSeries[j];
      if (i === j) {
        matrix[a.symbol][b.symbol] = 1;
        continue;
      }
      const mapB = retMaps.get(b.symbol)!;
      const aligned = alignReturns(mapA, mapB, lookbackBars);
      const corr = pearson(aligned.xs, aligned.ys);
      matrix[a.symbol][b.symbol] = corr;

      if (i < j) {
        const half = Math.floor(aligned.xs.length / 2);
        const recentCorr = half >= 8 ? pearson(aligned.xs.slice(half), aligned.ys.slice(half)) : null;
        const priorCorr = half >= 8 ? pearson(aligned.xs.slice(0, half), aligned.ys.slice(0, half)) : null;
        const coveragePct = Math.min(100, (aligned.xs.length / Math.max(1, Math.min(a.bars.length - 1, lookbackBars))) * 100);
        pairMetrics.push({
          symbolA: a.symbol,
          symbolB: b.symbol,
          correlation: corr,
          priorWindowCorrelation: priorCorr,
          correlationShift: recentCorr != null && priorCorr != null ? recentCorr - priorCorr : null,
          alignedObservations: aligned.xs.length,
          coveragePct,
          insufficientData: aligned.xs.length < 20,
          warning:
            aligned.xs.length < 20
              ? `Only ${aligned.xs.length} overlapping timestamps (statistical noise high).`
              : null,
        });
      }
    }
  }

  // Rolling correlation series for Base Symbol vs strongest non-base counterpart
  let rollingSeries: Array<{ timestampMs: number; correlation: number }> = [];
  let rollingPairLabel = 'N/A';
  const baseEntry = validSeries.find((s) => s.symbol === baseSymbol) || validSeries[0];
  const partner = validSeries.find((s) => baseEntry && s.symbol !== baseEntry.symbol);
  if (baseEntry && partner) {
    rollingPairLabel = `${baseEntry.symbol} vs ${partner.symbol} (${rollingWindow}-bar rolling)`;
    const aligned = alignReturns(retMaps.get(baseEntry.symbol)!, retMaps.get(partner.symbol)!, lookbackBars);
    for (let i = rollingWindow; i <= aligned.xs.length; i++) {
      const c = pearson(aligned.xs.slice(i - rollingWindow, i), aligned.ys.slice(i - rollingWindow, i));
      if (c != null) {
        rollingSeries.push({ timestampMs: aligned.timestamps[i - 1], correlation: c });
      }
    }
  }

  // Relative strength & volatility rankings
  const baseBars = baseEntry ? baseEntry.bars.slice(-lookbackBars) : [];
  const baseRetPct =
    baseBars.length >= 2 && baseBars[0].c > 0
      ? ((baseBars[baseBars.length - 1].c - baseBars[0].c) / baseBars[0].c) * 100
      : null;

  let breadthAdvancing = 0;
  let breadthDeclining = 0;

  const relativeStrength: RelativeStrengthEntry[] = validSeries.map((s) => {
    const win = s.bars.slice(-lookbackBars);
    const retPct = win.length >= 2 && win[0].c > 0 ? ((win[win.length - 1].c - win[0].c) / win[0].c) * 100 : null;
    if (retPct != null) {
      if (retPct > 0) breadthAdvancing++;
      else if (retPct < 0) breadthDeclining++;
    }
    const rList: number[] = [];
    for (let i = 1; i < win.length; i++) {
      if (win[i - 1].c > 0) rList.push(((win[i].c - win[i - 1].c) / win[i - 1].c) * 100);
    }
    const m = rList.length ? rList.reduce((acc, x) => acc + x, 0) / rList.length : 0;
    const volPct = rList.length >= 5 ? Math.sqrt(rList.reduce((acc, x) => acc + (x - m) ** 2, 0) / (rList.length - 1)) : null;
    const avgVol = win.slice(0, -1).reduce((acc, b) => acc + (b.v || 0), 0) / Math.max(1, win.length - 1);
    const lastVol = win[win.length - 1]?.v || 0;

    return {
      symbol: s.symbol,
      marketType: s.marketType,
      observations: win.length,
      returnPct: retPct,
      realizedVolPct: volPct,
      momentumScore: retPct != null && volPct != null && volPct > 1e-6 ? retPct / (volPct * Math.sqrt(Math.max(1, win.length))) : null,
      volumeRatioVsAvg: avgVol > 0 ? lastVol / avgVol : null,
      dataQuality: s.qualityState,
      relativeToBasePct: retPct != null && baseRetPct != null ? retPct - baseRetPct : null,
    };
  });
  relativeStrength.sort((a, b) => (b.returnPct ?? -999) - (a.returnPct ?? -999));

  // Lead/Lag cross-correlation (lags -3..+3 bars)
  const leadLag: LeadLagResult[] = [];
  if (baseEntry) {
    const mapBase = retMaps.get(baseEntry.symbol)!;
    for (const other of validSeries) {
      if (other.symbol === baseEntry.symbol) continue;
      const aligned = alignReturns(mapBase, retMaps.get(other.symbol)!, lookbackBars);
      if (aligned.xs.length < 25) continue;
      let bestLag = 0;
      let bestCorr: number | null = null;
      for (let lag = -3; lag <= 3; lag++) {
        const xs = lag >= 0 ? aligned.xs.slice(0, aligned.xs.length - lag) : aligned.xs.slice(-lag);
        const ys = lag >= 0 ? aligned.ys.slice(lag) : aligned.ys.slice(0, aligned.ys.length + lag);
        const c = pearson(xs, ys);
        if (c != null && (bestCorr == null || Math.abs(c) > Math.abs(bestCorr))) {
          bestCorr = c;
          bestLag = lag;
        }
      }
      leadLag.push({
        leaderSymbol: bestLag > 0 ? baseEntry.symbol : bestLag < 0 ? other.symbol : 'Contemporaneous',
        followerSymbol: bestLag > 0 ? other.symbol : bestLag < 0 ? baseEntry.symbol : `${baseEntry.symbol} / ${other.symbol}`,
        bestLagBars: bestLag,
        correlationAtLag: bestCorr,
        alignedObservations: aligned.xs.length,
        note:
          bestLag === 0
            ? 'Simultaneous co-movement strongest (no lead/lag edge).'
            : `${Math.abs(bestLag)}-bar lagged correlation (descriptive only — correlation does NOT imply causation).`,
      });
    }
  }

  const totalBreadth = breadthAdvancing + breadthDeclining;
  const disclosures = [
    `Exact timestamp inner-join alignment used on ${timeframe} bars (lookback ${lookbackBars}, rolling ${rollingWindow}).`,
    'Correlation measures linear co-movement only and does NOT imply causation or future stability.',
    ...(missingSymbols.length ? [`Excluded insufficient-history symbol(s): ${missingSymbols.join(', ')}.`] : []),
  ];

  return {
    generatedAtIso,
    baseSymbol: baseEntry?.symbol || baseSymbol,
    timeframe,
    lookbackBars,
    rollingWindow,
    symbolsAnalyzed,
    missingSymbols,
    matrix,
    pairMetrics: pairMetrics.sort((a, b) => Math.abs(b.correlation ?? 0) - Math.abs(a.correlation ?? 0)),
    rollingSeries,
    rollingPairLabel,
    relativeStrength,
    leadLag,
    breadthAdvancePct: totalBreadth > 0 ? (breadthAdvancing / totalBreadth) * 100 : null,
    breadthAdvancing,
    breadthDeclining,
    disclosures,
  };
}
