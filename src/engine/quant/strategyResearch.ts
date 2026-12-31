import type { BacktestReport, Bar, StrategyMetrics } from '../../types/mevo';
import { calcATR, calcEMA, calcRSI } from '../indicators.ts';

interface TradeRecord {
  entryIdx: number;
  exitIdx: number;
  side: 'LONG' | 'SHORT';
  entryPx: number;
  exitPx: number;
  netReturnPct: number;
  rMultiple: number;
  holdingBars: number;
}

export interface StrategySimulationOptions {
  fastEma?: number;
  slowEma?: number;
  atrPeriod?: number;
  atrStopMult?: number;
  rewardRiskRatio?: number;
  commissionBpsPerSide?: number;
  slippageBpsPerSide?: number;
  spreadBps?: number;
  folds?: number;
  optimizeInSample?: boolean;
}

function summarizeTrades(trades: TradeRecord[]): StrategyMetrics {
  if (!trades.length) {
    return {
      trades: 0,
      winRatePct: 0,
      profitFactor: null,
      expectancyR: 0,
      totalReturnPct: 0,
      maxDrawdownPct: 0,
      sharpeApprox: null,
      avgHoldingBars: 0,
    };
  }

  let equity = 1.0;
  let peak = 1.0;
  let maxDd = 0;
  let wins = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let sumR = 0;
  let sumHold = 0;
  const rets: number[] = [];

  for (const t of trades) {
    const rFrac = t.netReturnPct / 100;
    equity *= Math.max(0.01, 1 + rFrac);
    if (equity > peak) peak = equity;
    const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
    if (dd > maxDd) maxDd = dd;

    if (t.netReturnPct > 0) {
      wins++;
      grossWin += t.netReturnPct;
    } else {
      grossLoss += Math.abs(t.netReturnPct);
    }
    sumR += t.rMultiple;
    sumHold += t.holdingBars;
    rets.push(rFrac);
  }

  const mean = rets.reduce((s, r) => s + r, 0) / rets.length;
  const std =
    rets.length > 1
      ? Math.sqrt(rets.reduce((s, r) => s + Math.pow(r - mean, 2), 0) / (rets.length - 1))
      : 0;

  return {
    trades: trades.length,
    winRatePct: (wins / trades.length) * 100,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 99.9 : null,
    expectancyR: sumR / trades.length,
    totalReturnPct: (equity - 1) * 100,
    maxDrawdownPct: maxDd,
    sharpeApprox: std > 0 ? (mean / std) * Math.sqrt(trades.length) : null,
    avgHoldingBars: sumHold / trades.length,
  };
}

/**
 * Deterministic next-bar-open backtest across [startIdx, endIdx).
 * Strictly causal: signal evaluated on closed bar i, order executes at bar i+1 open.
 */
function simulateWindow(
  bars: Bar[],
  fastEmaSeries: (number | null)[],
  slowEmaSeries: (number | null)[],
  rsiSeries: (number | null)[],
  atrSeries: (number | null)[],
  startIdx: number,
  endIdx: number,
  opts: Required<Omit<StrategySimulationOptions, 'folds' | 'optimizeInSample'>>
): TradeRecord[] {
  const trades: TradeRecord[] = [];
  const totalCostBps = (opts.commissionBpsPerSide + opts.slippageBpsPerSide) * 2 + opts.spreadBps;
  const costFrac = totalCostBps / 10_000;

  let pos: {
    side: 'LONG' | 'SHORT';
    entryIdx: number;
    entryPx: number;
    stopPx: number;
    targetPx: number;
    riskDist: number;
  } | null = null;

  for (let i = Math.max(2, startIdx); i < endIdx - 1; i++) {
    const bar = bars[i];
    const nextOpen = bars[i + 1].o;

    // Evaluate active position on closed bar i
    if (pos) {
      let exitPx: number | null = null;
      if (pos.side === 'LONG') {
        if (bar.l <= pos.stopPx) exitPx = pos.stopPx; // conservative stop check first
        else if (bar.h >= pos.targetPx) exitPx = pos.targetPx;
      } else {
        if (bar.h >= pos.stopPx) exitPx = pos.stopPx;
        else if (bar.l <= pos.targetPx) exitPx = pos.targetPx;
      }

      const fast = fastEmaSeries[i];
      const slow = slowEmaSeries[i];
      const trendFlipped =
        fast != null &&
        slow != null &&
        ((pos.side === 'LONG' && fast < slow) || (pos.side === 'SHORT' && fast > slow));

      if (exitPx != null || trendFlipped) {
        const finalExit = exitPx ?? nextOpen;
        const grossFrac =
          pos.side === 'LONG'
            ? (finalExit - pos.entryPx) / (pos.entryPx || 1)
            : (pos.entryPx - finalExit) / (pos.entryPx || 1);
        const netFrac = grossFrac - costFrac;
        const rMult =
          pos.riskDist > 0
            ? ((pos.side === 'LONG' ? finalExit - pos.entryPx : pos.entryPx - finalExit) / pos.riskDist) -
              (costFrac * pos.entryPx) / pos.riskDist
            : 0;
        trades.push({
          entryIdx: pos.entryIdx,
          exitIdx: exitPx != null ? i : i + 1,
          side: pos.side,
          entryPx: pos.entryPx,
          exitPx: finalExit,
          netReturnPct: netFrac * 100,
          rMultiple: rMult,
          holdingBars: i - pos.entryIdx + 1,
        });
        pos = null;
      }
      continue;
    }

    // Entry condition checked strictly on closed bar `i`, filled at `i + 1` open
    const fast = fastEmaSeries[i];
    const slow = slowEmaSeries[i];
    const prevFast = fastEmaSeries[i - 1];
    const prevSlow = slowEmaSeries[i - 1];
    const rsi = rsiSeries[i];
    const atr = atrSeries[i];
    if (fast == null || slow == null || prevFast == null || prevSlow == null || rsi == null || atr == null || atr <= 0) {
      continue;
    }

    const bullCross = prevFast <= prevSlow && fast > slow && rsi >= 48 && rsi <= 72;
    const bearCross = prevFast >= prevSlow && fast < slow && rsi <= 52 && rsi >= 28;

    if (bullCross && !bearCross) {
      const riskDist = atr * opts.atrStopMult;
      pos = {
        side: 'LONG',
        entryIdx: i + 1,
        entryPx: nextOpen,
        stopPx: nextOpen - riskDist,
        targetPx: nextOpen + riskDist * opts.rewardRiskRatio,
        riskDist,
      };
    } else if (bearCross && !bullCross) {
      const riskDist = atr * opts.atrStopMult;
      pos = {
        side: 'SHORT',
        entryIdx: i + 1,
        entryPx: nextOpen,
        stopPx: nextOpen + riskDist,
        targetPx: nextOpen - riskDist * opts.rewardRiskRatio,
        riskDist,
      };
    }
  }

  return trades;
}

/**
 * Runs Walk-Forward & TimeSeriesSplit research backtest (strictly causal, zero look-ahead,
 * explicit friction assumptions, never claims predictive certainty).
 */
export function runWalkForwardResearchBacktest(
  bars: Bar[],
  options: StrategySimulationOptions = {}
): BacktestReport | null {
  const closedBars =
    bars.length > 0 && bars[bars.length - 1].isClosed === false ? bars.slice(0, -1) : bars;
  if (closedBars.length < 70) return null;

  const opts: Required<StrategySimulationOptions> = {
    fastEma: options.fastEma ?? 12,
    slowEma: options.slowEma ?? 26,
    atrPeriod: options.atrPeriod ?? 14,
    atrStopMult: options.atrStopMult ?? 1.5,
    rewardRiskRatio: options.rewardRiskRatio ?? 2.0,
    commissionBpsPerSide: options.commissionBpsPerSide ?? 4,
    slippageBpsPerSide: options.slippageBpsPerSide ?? 2,
    spreadBps: options.spreadBps ?? 1,
    folds: options.folds ?? 3,
    optimizeInSample: options.optimizeInSample ?? false,
  };

  const closes = closedBars.map((b) => b.c);
  const fastEmaSeries = calcEMA(closes, opts.fastEma);
  const slowEmaSeries = calcEMA(closes, opts.slowEma);
  const rsiSeries = calcRSI(closes, 14);
  const atrSeries = calcATR(closedBars, opts.atrPeriod);

  const sweepGrid: Array<[number, number, number]> = [
    [8, 21, 1.25],
    [12, 26, 1.5],
    [16, 34, 1.75],
    [20, 50, 2.0],
  ];
  const gridSeries = sweepGrid.map(([fP, sP, stopM]) => ({
    fastEma: fP,
    slowEma: sP,
    atrStopMult: stopM,
    fastSeries: calcEMA(closes, fP),
    slowSeries: calcEMA(closes, sP),
  }));

  // Expanding TimeSeriesSplit Walk-Forward folds
  const warmup = Math.max(opts.slowEma, opts.atrPeriod, 20);
  const usable = closedBars.length - warmup;
  const splitSpan = Math.max(15, Math.floor(usable / (opts.folds + 1)));

  const wfWindows: BacktestReport['walkForwardWindows'] = [];
  const allOosTrades: TradeRecord[] = [];
  const nonOverlappingIsTrades: TradeRecord[] = [];
  let prevTrainEnd = warmup;
  let maxTrainEnd = warmup;

  for (let fold = 0; fold < opts.folds; fold++) {
    const trainStart = warmup;
    const trainEnd = Math.min(closedBars.length - 10, warmup + splitSpan * (fold + 1));
    const testStart = trainEnd;
    const testEnd = Math.min(closedBars.length, testStart + splitSpan);
    if (testEnd - testStart < 10) break;
    maxTrainEnd = Math.max(maxTrainEnd, trainEnd);

    let foldFastSeries = fastEmaSeries;
    let foldSlowSeries = slowEmaSeries;
    let foldFastP = opts.fastEma;
    let foldSlowP = opts.slowEma;
    let foldStopM = opts.atrStopMult;
    let isTrades: TradeRecord[];

    if (opts.optimizeInSample) {
      // Genuine walk-forward optimization: select parameters exclusively inside [trainStart, trainEnd)
      // with zero access to [testStart, testEnd).
      let bestScore = -Infinity;
      let bestExp = -Infinity;
      let bestTrades: TradeRecord[] = [];
      for (const cand of gridSeries) {
        const candIsTrades = simulateWindow(
          closedBars,
          cand.fastSeries,
          cand.slowSeries,
          rsiSeries,
          atrSeries,
          trainStart,
          trainEnd,
          { ...opts, fastEma: cand.fastEma, slowEma: cand.slowEma, atrStopMult: cand.atrStopMult }
        );
        const candSummary = summarizeTrades(candIsTrades);
        const score = candIsTrades.length > 0 ? candSummary.totalReturnPct : -1e9;
        if (score > bestScore || (score === bestScore && candSummary.expectancyR > bestExp)) {
          bestScore = score;
          bestExp = candSummary.expectancyR;
          bestTrades = candIsTrades;
          foldFastSeries = cand.fastSeries;
          foldSlowSeries = cand.slowSeries;
          foldFastP = cand.fastEma;
          foldSlowP = cand.slowEma;
          foldStopM = cand.atrStopMult;
        }
      }
      isTrades = bestTrades;

      // Aggregate IS without double-counting: only evaluate the newly added non-overlapping slice
      // [prevTrainEnd, trainEnd) using parameters selected exclusively on <= trainEnd.
      if (trainEnd > prevTrainEnd) {
        nonOverlappingIsTrades.push(
          ...simulateWindow(
            closedBars,
            foldFastSeries,
            foldSlowSeries,
            rsiSeries,
            atrSeries,
            prevTrainEnd,
            trainEnd,
            { ...opts, fastEma: foldFastP, slowEma: foldSlowP, atrStopMult: foldStopM }
          )
        );
        prevTrainEnd = trainEnd;
      }
    } else {
      isTrades = simulateWindow(
        closedBars,
        foldFastSeries,
        foldSlowSeries,
        rsiSeries,
        atrSeries,
        trainStart,
        trainEnd,
        opts
      );
    }

    const oosTrades = simulateWindow(
      closedBars,
      foldFastSeries,
      foldSlowSeries,
      rsiSeries,
      atrSeries,
      testStart,
      testEnd,
      { ...opts, fastEma: foldFastP, slowEma: foldSlowP, atrStopMult: foldStopM }
    );

    allOosTrades.push(...oosTrades);

    const isSummary = summarizeTrades(isTrades);
    const oosSummary = summarizeTrades(oosTrades);
    wfWindows.push({
      fold: fold + 1,
      trainRange: [trainStart, trainEnd - 1],
      testRange: [testStart, testEnd - 1],
      trainReturnPct: isSummary.totalReturnPct,
      trainTrades: isSummary.trades,
      testReturnPct: oosSummary.totalReturnPct,
      testTrades: oosSummary.trades,
      testWinRatePct: oosSummary.winRatePct,
      selectedParams: {
        fastEma: foldFastP,
        slowEma: foldSlowP,
        atrStopMult: foldStopM,
      },
    });
  }

  // In fixed-parameter mode, evaluate the union training span [warmup, maxTrainEnd) once
  // so overlapping expanding training windows never double-count historical observations/trades.
  const aggregateIsTrades =
    wfWindows.length === 0
      ? []
      : opts.optimizeInSample
        ? nonOverlappingIsTrades
        : simulateWindow(
            closedBars,
            fastEmaSeries,
            slowEmaSeries,
            rsiSeries,
            atrSeries,
            warmup,
            maxTrainEnd,
            opts
          );

  const inSample = summarizeTrades(aggregateIsTrades);
  const outOfSample = summarizeTrades(allOosTrades);

  // Diagnostic sensitivity sweep across 4 parameter tuples on identical OOS slices
  // (explicitly NOT used for parameter selection unless optimizeInSample=true selects strictly on IS)
  const parameterSweep = gridSeries.map((cand) => {
    const sweepTrades: TradeRecord[] = [];
    for (const w of wfWindows) {
      sweepTrades.push(
        ...simulateWindow(
          closedBars,
          cand.fastSeries,
          cand.slowSeries,
          rsiSeries,
          atrSeries,
          w.testRange[0],
          w.testRange[1] + 1,
          { ...opts, fastEma: cand.fastEma, slowEma: cand.slowEma, atrStopMult: cand.atrStopMult }
        )
      );
    }
    const sm = summarizeTrades(sweepTrades);
    return {
      label: `EMA(${cand.fastEma}/${cand.slowEma}) · ${cand.atrStopMult}x ATR`,
      fastPeriod: cand.fastEma,
      slowPeriod: cand.slowEma,
      atrStopMult: cand.atrStopMult,
      oosTrades: sm.trades,
      oosReturnPct: sm.totalReturnPct,
      oosExpectancyR: sm.expectancyR,
    };
  });

  // Regime breakdown of OOS trades: Trending Expansion (14-bar Efficiency >= 0.4) vs Ranging/Compression
  const trendingTrades: TradeRecord[] = [];
  const rangingTrades: TradeRecord[] = [];
  for (const t of allOosTrades) {
    const idx = Math.max(14, t.entryIdx - 1);
    const net = Math.abs(closedBars[idx].c - closedBars[idx - 14].c);
    let path = 0;
    for (let j = idx - 13; j <= idx; j++) path += Math.abs(closedBars[j].c - closedBars[j - 1].c);
    const er = path > 0 ? net / path : 0;
    if (er >= 0.4) trendingTrades.push(t);
    else rangingTrades.push(t);
  }

  const auditFlags: string[] = [];
  if (outOfSample.trades < 12) {
    auditFlags.push(`Low OOS sample size (${outOfSample.trades} trades); statistically fragile.`);
  }
  const isOverfitRisk =
    (inSample.totalReturnPct > 2 && outOfSample.totalReturnPct < 0) ||
    (inSample.expectancyR > 0.2 && outOfSample.expectancyR < 0);
  if (isOverfitRisk) {
    auditFlags.push('In-sample outperforms out-of-sample negatively (overfitting / regime drift hazard).');
  }
  const sweepReturns = parameterSweep.map((s) => s.oosReturnPct);
  if (sweepReturns.length && Math.max(...sweepReturns) - Math.min(...sweepReturns) > 15 && outOfSample.totalReturnPct > 0) {
    auditFlags.push('High parameter-sweep dispersion across EMA/ATR variants; monitor parameter cliff risk.');
  }
  if (closedBars.some((b) => b.hasMissingBaseBars)) {
    auditFlags.push('Resampled source contains missing base bars; fills/ATR around gaps require inspection.');
  }

  const evaluationMode: BacktestReport['evaluationMode'] = opts.optimizeInSample
    ? 'walk-forward-optimization'
    : 'walk-forward-evaluation';

  const methodologyNote = opts.optimizeInSample
    ? 'IS-only walk-forward optimization: each fold selects parameters exclusively on [trainStart, trainEnd), locks them, and evaluates strictly on [testStart, testEnd). parameterSweep is sensitivity-only diagnostic output.'
    : `Fixed-parameter walk-forward evaluation: evaluates fixed EMA(${opts.fastEma}/${opts.slowEma}) + ${opts.atrStopMult}x ATR across expanding chronological splits without IS tuning. parameterSweep is sensitivity-only on OOS slices (not used to optimize reported results).`;

  const limitations = [
    'Constant bps friction approximation; excludes exchange tier dynamics, funding rates, borrow fees, and partial fills.',
    'Single-position compounded equity model without portfolio sizing, liquidation checks, or intrabar tick path resolution.',
    'Historical performance does not guarantee future results; expanding splits are correlated on a single asset series.',
  ];

  return {
    strategyName: opts.optimizeInSample
      ? `IS-Optimized EMA/RSI/ATR Walk-Forward · ${opts.rewardRiskRatio}R`
      : `Fixed EMA(${opts.fastEma}/${opts.slowEma}) + RSI Filter · ${opts.atrStopMult}x ATR / ${opts.rewardRiskRatio}R`,
    evaluationMode,
    parameterSweepScope: 'sensitivity-only-oos',
    methodologyNote,
    limitations,
    assumptions: {
      commissionBpsPerSide: opts.commissionBpsPerSide,
      slippageBpsPerSide: opts.slippageBpsPerSide,
      spreadBps: opts.spreadBps,
      executionTiming: 'next-bar-open',
      lookaheadProtected: true,
    },
    inSample,
    outOfSample,
    walkForwardWindows: wfWindows,
    parameterSweep,
    regimeComparison: {
      trendingExpansion: summarizeTrades(trendingTrades),
      rangingCompression: summarizeTrades(rangingTrades),
    },
    auditFlags,
    hasLookaheadBias: false,
    isOverfitRisk,
  };
}

/**
 * Automated Anti-Repainting / Look-Ahead Verification utility:
 * Evaluates `fn(bars)` at truncated prefix `N - trim` vs full `N` bars
 * and verifies that causal historical values up to `N - trim - 1` match bit-for-bit.
 */
export function verifyNoRepainting(
  bars: Bar[],
  computeSeries: (subset: Bar[]) => (number | null)[],
  trimBars = 15,
  tolerance = 1e-10
): { passed: boolean; maxDiff: number; checkedCount: number } {
  if (bars.length <= trimBars + 10) {
    return { passed: true, maxDiff: 0, checkedCount: 0 };
  }
  const prefixLen = bars.length - trimBars;
  const prefixVals = computeSeries(bars.slice(0, prefixLen));
  const fullVals = computeSeries(bars);

  let maxDiff = 0;
  let checked = 0;
  for (let i = 0; i < prefixLen; i++) {
    const a = prefixVals[i];
    const b = fullVals[i];
    if (a == null && b == null) continue;
    if (a == null || b == null) {
      return { passed: false, maxDiff: Infinity, checkedCount: checked };
    }
    const diff = Math.abs(a - b);
    if (diff > maxDiff) maxDiff = diff;
    if (diff > tolerance) {
      return { passed: false, maxDiff, checkedCount: checked };
    }
    checked++;
  }
  return { passed: true, maxDiff, checkedCount: checked };
}
