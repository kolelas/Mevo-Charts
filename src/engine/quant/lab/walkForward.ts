/**
 * MEVO Charts — Reusable Chronological Walk-Forward Analysis & OOS Validation
 *
 * Supports rolling & anchored windows, optional validation slice, IS-only parameter
 * selection (never touching OOS during optimization), fixed-parameter walk-forward
 * mode honestly labeled, parameter stability CV metrics, and combined OOS report.
 */

import type { Bar } from '../../../types/mevo';
import { buildPerformanceReport } from './analytics';
import { runStrategyOptimizer, runStrategyOptimizerAsync } from './optimizer';
import { resolveParamMap } from './seriesEngine';
import { runUniversalBacktest, runUniversalBacktestAsync, type UniversalBacktestRuntimeCache } from './simulator';
import type {
  EquityPoint,
  ParameterStabilityEntry,
  SimulatedTrade,
  StrategyDefinition,
  WalkForwardConfig,
  WalkForwardFoldResult,
  WalkForwardReport,
} from './types';

export interface WalkForwardHooks {
  onProgress?: (progress: { fold: number; totalFolds: number; stage: string }) => void;
  shouldCancel?: () => boolean;
}

export function runUniversalWalkForward(
  bars: Bar[],
  strategy: StrategyDefinition,
  baseConfig: Omit<Parameters<typeof runUniversalBacktest>[2], 'paramOverrides' | 'startIdx' | 'endIdx'>,
  wfConfig: WalkForwardConfig,
  hooks?: WalkForwardHooks
): WalkForwardReport {
  const closedBars =
    bars.length > 0 && bars[bars.length - 1].isClosed === false ? bars.slice(0, -1) : bars;
  const totalLen = closedBars.length;
  const foldsCount = Math.max(2, Math.min(12, Math.round(wfConfig.folds || 3)));
  const sharedCache: UniversalBacktestRuntimeCache = {
    seriesCache: new Map(),
    compiledScriptCache: new Map(),
  };

  const trainFrac = Math.max(0.3, Math.min(0.85, wfConfig.trainRatio || 0.65));
  const valFrac = Math.max(0, Math.min(0.25, wfConfig.validationRatio || 0));
  const testFrac = Math.max(0.1, 1 - trainFrac - valFrac);

  // Reserve a block per fold along chronological timeline
  const minWindow = Math.max(40, Math.floor(totalLen * 0.45));
  const stepSize = Math.max(15, Math.floor((totalLen - minWindow) / foldsCount));
  const foldSpan = wfConfig.windowMode === 'rolling' ? minWindow : totalLen;

  const folds: WalkForwardFoldResult[] = [];
  const allOosTrades: SimulatedTrade[] = [];
  const combinedOosEquity: EquityPoint[] = [];
  let runningEquity = baseConfig.startingCapital;
  let runningPeak = baseConfig.startingCapital;

  for (let f = 0; f < foldsCount; f++) {
    if (hooks?.shouldCancel?.()) break;
    const windowEnd = f === foldsCount - 1 ? totalLen : Math.min(totalLen, minWindow + stepSize * (f + 1));
    const windowStart =
      wfConfig.windowMode === 'rolling' ? Math.max(0, windowEnd - foldSpan) : 0;
    const span = windowEnd - windowStart;
    if (span < 45) break;

    const trainLen = Math.max(25, Math.floor(span * trainFrac));
    const valLen = valFrac > 0 ? Math.max(10, Math.floor(span * valFrac)) : 0;
    const testLen = Math.max(12, Math.floor(span * testFrac));

    const trainStartIdx = windowStart;
    const trainEndIdx = Math.min(windowEnd - 15, trainStartIdx + trainLen);
    const valStartIdx = valLen > 0 ? trainEndIdx : null;
    const valEndIdx = valLen > 0 ? Math.min(windowEnd - 10, trainEndIdx + valLen) : null;
    const testStartIdx = valEndIdx != null ? valEndIdx : trainEndIdx;
    const testEndIdx = f === foldsCount - 1 ? windowEnd : Math.min(windowEnd, testStartIdx + testLen);

    if (testEndIdx - testStartIdx < 10) continue;

    hooks?.onProgress?.({
      fold: f + 1,
      totalFolds: foldsCount,
      stage: wfConfig.optimizeInSample ? 'Optimizing in-sample' : 'Evaluating fixed params',
    });

    let selectedParams: Record<string, number> = resolveParamMap(strategy);
    let trainReturnPct = 0;
    let trainTrades = 0;
    let valReturnPct: number | null = null;
    let valTrades: number | null = null;

    if (wfConfig.optimizeInSample) {
      // Strictly isolated training window [trainStartIdx, trainEndIdx)
      const optRes = runStrategyOptimizer(
        closedBars,
        strategy,
        {
          ...baseConfig,
          startIdx: trainStartIdx,
          endIdx: trainEndIdx,
        },
        {
          method: wfConfig.optimizerMethod,
          objective: wfConfig.objective,
          paramSpecs: wfConfig.paramSpecs,
          maxEvaluations: Math.max(8, wfConfig.maxEvalsPerFold || 24),
          maxDurationMs: 25_000,
          seed: (wfConfig.seed || 42) + f * 97,
          holdoutRatio: 0,
        },
        { shouldCancel: hooks?.shouldCancel },
        sharedCache
      );

      if (optRes.candidates.length > 0) {
        // Optional validation-slice re-ranking among top 5 IS candidates (still never sees test!)
        if (valStartIdx != null && valEndIdx != null && valEndIdx - valStartIdx >= 8) {
          let bestValScore = -Infinity;
          let picked = optRes.candidates[0];
          for (const cand of optRes.candidates.slice(0, 5)) {
            const vRep = runUniversalBacktest(
              closedBars,
              strategy,
              {
                ...baseConfig,
                startIdx: valStartIdx,
                endIdx: valEndIdx,
                paramOverrides: cand.params,
                suppressDiagnostics: true,
              },
              sharedCache
            );
            const vScore = vRep.totalTrades > 0 ? vRep.netReturnPct - vRep.maxDrawdownPct * 0.35 : -1e6;
            if (vScore > bestValScore) {
              bestValScore = vScore;
              picked = cand;
              valReturnPct = vRep.netReturnPct;
              valTrades = vRep.totalTrades;
            }
          }
          selectedParams = { ...picked.params };
          trainReturnPct = picked.inSampleReturnPct;
          trainTrades = picked.inSampleTrades;
        } else {
          const top = optRes.candidates[0];
          selectedParams = { ...top.params };
          trainReturnPct = top.inSampleReturnPct;
          trainTrades = top.inSampleTrades;
        }
      }
    } else {
      const trRep = runUniversalBacktest(
        closedBars,
        strategy,
        {
          ...baseConfig,
          startIdx: trainStartIdx,
          endIdx: trainEndIdx,
          paramOverrides: selectedParams,
          suppressDiagnostics: true,
        },
        sharedCache
      );
      trainReturnPct = trRep.netReturnPct;
      trainTrades = trRep.totalTrades;
      if (valStartIdx != null && valEndIdx != null && valEndIdx - valStartIdx >= 8) {
        const vRep = runUniversalBacktest(
          closedBars,
          strategy,
          {
            ...baseConfig,
            startIdx: valStartIdx,
            endIdx: valEndIdx,
            paramOverrides: selectedParams,
            suppressDiagnostics: true,
          },
          sharedCache
        );
        valReturnPct = vRep.netReturnPct;
        valTrades = vRep.totalTrades;
      }
    }

    // Untouched out-of-sample evaluation strictly on [testStartIdx, testEndIdx)
    const oosRep = runUniversalBacktest(
      closedBars,
      strategy,
      {
        ...baseConfig,
        startingCapital: runningEquity,
        startIdx: testStartIdx,
        endIdx: testEndIdx,
        paramOverrides: selectedParams,
        suppressDiagnostics: true,
      },
      sharedCache
    );

    allOosTrades.push(...oosRep.trades);
    for (const pt of oosRep.equityCurve) {
      if (pt.equity > runningPeak) runningPeak = pt.equity;
      const ddPct = runningPeak > 0 ? ((runningPeak - pt.equity) / runningPeak) * 100 : 0;
      combinedOosEquity.push({ ...pt, drawdownPct: ddPct });
    }
    runningEquity = oosRep.endingEquity;

    folds.push({
      fold: f + 1,
      trainStartIdx,
      trainEndIdx: trainEndIdx - 1,
      valStartIdx,
      valEndIdx: valEndIdx != null ? valEndIdx - 1 : null,
      testStartIdx,
      testEndIdx: testEndIdx - 1,
      trainStartTs: closedBars[trainStartIdx]?.t ?? 0,
      trainEndTs: closedBars[Math.max(trainStartIdx, trainEndIdx - 1)]?.t ?? 0,
      valStartTs: valStartIdx != null ? closedBars[valStartIdx]?.t ?? 0 : null,
      valEndTs: valEndIdx != null ? closedBars[Math.max(valStartIdx ?? 0, valEndIdx - 1)]?.t ?? 0 : null,
      testStartTs: closedBars[testStartIdx]?.t ?? 0,
      testEndTs: closedBars[Math.max(testStartIdx, testEndIdx - 1)]?.t ?? 0,
      selectedParams,
      trainReturnPct,
      trainTrades,
      valReturnPct,
      valTrades,
      testReturnPct: oosRep.netReturnPct,
      testTrades: oosRep.totalTrades,
      testWinRatePct: oosRep.winRatePct,
      testMaxDdPct: oosRep.maxDrawdownPct,
      testProfitFactor: oosRep.profitFactor,
      testSharpe: oosRep.sharpeRatio,
    });
  }

  // Parameter stability across folds
  const enabledParamIds = wfConfig.paramSpecs.filter((s) => s.enabled).map((s) => s.paramId);
  const stabilityIds = enabledParamIds.length > 0 ? enabledParamIds : strategy.parameters.map((p) => p.id);
  const parameterStability: ParameterStabilityEntry[] = stabilityIds.map((pid) => {
    const label = strategy.parameters.find((p) => p.id === pid)?.label || pid;
    const values = folds.map((fld) => fld.selectedParams[pid]).filter((v) => Number.isFinite(v));
    if (!values.length) {
      return { paramId: pid, label, values: [], mean: 0, std: 0, cv: null, min: 0, max: 0 };
    }
    const mean = values.reduce((s, v) => s + v, 0) / values.length;
    const variance =
      values.length > 1
        ? values.reduce((s, v) => s + (v - mean) ** 2, 0) / (values.length - 1)
        : 0;
    const std = Math.sqrt(variance);
    return {
      paramId: pid,
      label,
      values,
      mean,
      std,
      cv: Math.abs(mean) > 1e-8 ? (std / Math.abs(mean)) * 100 : null,
      min: Math.min(...values),
      max: Math.max(...values),
    };
  });

  const positiveFolds = folds.filter((fld) => fld.testReturnPct > 0).length;
  const oosConsistencyPct = folds.length > 0 ? (positiveFolds / folds.length) * 100 : 0;

  let avgIsVsOosDegradationPct: number | null = null;
  if (folds.length > 0) {
    const avgIs = folds.reduce((s, fld) => s + fld.trainReturnPct, 0) / folds.length;
    const avgOos = folds.reduce((s, fld) => s + fld.testReturnPct, 0) / folds.length;
    avgIsVsOosDegradationPct = avgIs - avgOos;
  }

  const overfitWarning = Boolean(
    wfConfig.optimizeInSample &&
      ((avgIsVsOosDegradationPct != null && avgIsVsOosDegradationPct > 5) ||
        (folds.length >= 2 && oosConsistencyPct < 50))
  );

  const syncCancelled = Boolean(hooks?.shouldCancel?.());
  const combinedOosReport = buildPerformanceReport({
    startingCapital: baseConfig.startingCapital,
    trades: allOosTrades,
    equityCurve: combinedOosEquity,
    riskDecisions: [],
    intrabarPolicy: baseConfig.intrabarPolicy,
    cancelled: syncCancelled,
    datasetInfo: {
      symbol: baseConfig.symbol || 'UNKNOWN',
      marketType: baseConfig.costModel.marketType,
      timeframe: baseConfig.timeframe || '1h',
      provider: baseConfig.provider || 'unknown',
      barCount: bars.length,
      closedBarCount: closedBars.length,
      startTs: folds[0]?.testStartTs ?? null,
      endTs: folds[folds.length - 1]?.testEndTs ?? null,
      missingBarCount: closedBars.filter((b) => b.hasMissingBaseBars).length,
      freshnessLabel: 'Combined out-of-sample walk-forward slices',
    },
    limitations: [
      wfConfig.optimizeInSample
        ? 'Optimization-based walk-forward: parameters selected strictly inside each training fold and locked prior to OOS evaluation.'
        : 'Fixed-parameter walk-forward: evaluates unchanged baseline parameters across chronological splits (NOT optimization-based walk-forward).',
      'Sequential folds share the same single underlying asset series and are not fully independent trials.',
      ...(syncCancelled ? [`Walk-forward cancelled after ${folds.length}/${foldsCount} fold(s). Partial OOS summary returned.`] : []),
    ],
  });

  const methodologyNote = wfConfig.optimizeInSample
    ? `Chronological ${wfConfig.windowMode} walk-forward optimization (${folds.length} folds): each fold runs ${wfConfig.optimizerMethod} optimizing ${wfConfig.objective} solely on [trainStart, trainEnd)${valFrac > 0 ? ', re-ranks top 5 on validation slice,' : ''} and evaluates untouched [testStart, testEnd).`
    : `Fixed-parameter ${wfConfig.windowMode} chronological evaluation (${folds.length} folds): no in-sample parameter optimization was performed.`;

  return {
    mode: wfConfig.optimizeInSample ? 'walk-forward-optimization' : 'fixed-parameter-walk-forward',
    windowMode: wfConfig.windowMode,
    folds,
    combinedOosReport,
    parameterStability,
    oosConsistencyPct,
    avgIsVsOosDegradationPct,
    overfitWarning,
    methodologyNote,
    limitations: [
      ...combinedOosReport.limitations,
      overfitWarning
        ? 'Overfitting warning: notable IS-to-OOS performance degradation or low fold consistency detected.'
        : 'Passing walk-forward validation does not guarantee future live profitability.',
    ],
    cancelled: Boolean(hooks?.shouldCancel?.()),
    requestedFolds: foldsCount,
    completedFolds: folds.length,
  };
}

/**
 * Cooperative async walk-forward runner that yields between folds, validation
 * evaluations, and inside in-sample optimization so cancellation is processed
 * mid-run without blocking the worker or UI thread.
 */
export async function runUniversalWalkForwardAsync(
  bars: Bar[],
  strategy: StrategyDefinition,
  baseConfig: Omit<Parameters<typeof runUniversalBacktest>[2], 'paramOverrides' | 'startIdx' | 'endIdx'>,
  wfConfig: WalkForwardConfig,
  hooks?: WalkForwardHooks
): Promise<WalkForwardReport> {
  const yieldNow = () => new Promise<void>((r) => setTimeout(r, 0));
  const closedBars =
    bars.length > 0 && bars[bars.length - 1].isClosed === false ? bars.slice(0, -1) : bars;
  const totalLen = closedBars.length;
  const foldsCount = Math.max(2, Math.min(12, Math.round(wfConfig.folds || 3)));
  const sharedCache: UniversalBacktestRuntimeCache = {
    seriesCache: new Map(),
    compiledScriptCache: new Map(),
  };

  const trainFrac = Math.max(0.3, Math.min(0.85, wfConfig.trainRatio || 0.65));
  const valFrac = Math.max(0, Math.min(0.25, wfConfig.validationRatio || 0));
  const testFrac = Math.max(0.1, 1 - trainFrac - valFrac);

  const minWindow = Math.max(40, Math.floor(totalLen * 0.45));
  const stepSize = Math.max(15, Math.floor((totalLen - minWindow) / foldsCount));
  const foldSpan = wfConfig.windowMode === 'rolling' ? minWindow : totalLen;

  const folds: WalkForwardFoldResult[] = [];
  const allOosTrades: SimulatedTrade[] = [];
  const combinedOosEquity: EquityPoint[] = [];
  let runningEquity = baseConfig.startingCapital;
  let runningPeak = baseConfig.startingCapital;
  let cancelled = false;

  for (let f = 0; f < foldsCount; f++) {
    await yieldNow();
    if (hooks?.shouldCancel?.()) {
      cancelled = true;
      break;
    }
    const windowEnd = f === foldsCount - 1 ? totalLen : Math.min(totalLen, minWindow + stepSize * (f + 1));
    const windowStart =
      wfConfig.windowMode === 'rolling' ? Math.max(0, windowEnd - foldSpan) : 0;
    const span = windowEnd - windowStart;
    if (span < 45) break;

    const trainLen = Math.max(25, Math.floor(span * trainFrac));
    const valLen = valFrac > 0 ? Math.max(10, Math.floor(span * valFrac)) : 0;
    const testLen = Math.max(12, Math.floor(span * testFrac));

    const trainStartIdx = windowStart;
    const trainEndIdx = Math.min(windowEnd - 15, trainStartIdx + trainLen);
    const valStartIdx = valLen > 0 ? trainEndIdx : null;
    const valEndIdx = valLen > 0 ? Math.min(windowEnd - 10, trainEndIdx + valLen) : null;
    const testStartIdx = valEndIdx != null ? valEndIdx : trainEndIdx;
    const testEndIdx = f === foldsCount - 1 ? windowEnd : Math.min(windowEnd, testStartIdx + testLen);

    if (testEndIdx - testStartIdx < 10) continue;

    hooks?.onProgress?.({
      fold: f + 1,
      totalFolds: foldsCount,
      stage: wfConfig.optimizeInSample ? 'Optimizing in-sample' : 'Evaluating fixed params',
    });

    let selectedParams: Record<string, number> = resolveParamMap(strategy);
    let trainReturnPct = 0;
    let trainTrades = 0;
    let valReturnPct: number | null = null;
    let valTrades: number | null = null;

    if (wfConfig.optimizeInSample) {
      const optRes = await runStrategyOptimizerAsync(
        closedBars,
        strategy,
        {
          ...baseConfig,
          startIdx: trainStartIdx,
          endIdx: trainEndIdx,
        },
        {
          method: wfConfig.optimizerMethod,
          objective: wfConfig.objective,
          paramSpecs: wfConfig.paramSpecs,
          maxEvaluations: Math.max(8, wfConfig.maxEvalsPerFold || 24),
          maxDurationMs: 25_000,
          seed: (wfConfig.seed || 42) + f * 97,
          holdoutRatio: 0,
        },
        { shouldCancel: hooks?.shouldCancel },
        sharedCache
      );

      if (hooks?.shouldCancel?.() || optRes.cancelled) {
        cancelled = true;
        break;
      }

      if (optRes.candidates.length > 0) {
        if (valStartIdx != null && valEndIdx != null && valEndIdx - valStartIdx >= 8) {
          let bestValScore = -Infinity;
          let picked = optRes.candidates[0];
          for (const cand of optRes.candidates.slice(0, 5)) {
            await yieldNow();
            if (hooks?.shouldCancel?.()) {
              cancelled = true;
              break;
            }
            const vRep = await runUniversalBacktestAsync(
              closedBars,
              strategy,
              {
                ...baseConfig,
                startIdx: valStartIdx,
                endIdx: valEndIdx,
                paramOverrides: cand.params,
                suppressDiagnostics: true,
              },
              sharedCache,
              { shouldCancel: hooks?.shouldCancel }
            );
            if (vRep.cancelled || hooks?.shouldCancel?.()) {
              cancelled = true;
              break;
            }
            const vScore = vRep.totalTrades > 0 ? vRep.netReturnPct - vRep.maxDrawdownPct * 0.35 : -1e6;
            if (vScore > bestValScore) {
              bestValScore = vScore;
              picked = cand;
              valReturnPct = vRep.netReturnPct;
              valTrades = vRep.totalTrades;
            }
          }
          if (cancelled) break;
          selectedParams = { ...picked.params };
          trainReturnPct = picked.inSampleReturnPct;
          trainTrades = picked.inSampleTrades;
        } else {
          const top = optRes.candidates[0];
          selectedParams = { ...top.params };
          trainReturnPct = top.inSampleReturnPct;
          trainTrades = top.inSampleTrades;
        }
      }
    } else {
      const trRep = await runUniversalBacktestAsync(
        closedBars,
        strategy,
        {
          ...baseConfig,
          startIdx: trainStartIdx,
          endIdx: trainEndIdx,
          paramOverrides: selectedParams,
          suppressDiagnostics: true,
        },
        sharedCache,
        { shouldCancel: hooks?.shouldCancel }
      );
      if (trRep.cancelled || hooks?.shouldCancel?.()) {
        cancelled = true;
        break;
      }
      trainReturnPct = trRep.netReturnPct;
      trainTrades = trRep.totalTrades;
      if (valStartIdx != null && valEndIdx != null && valEndIdx - valStartIdx >= 8) {
        await yieldNow();
        if (hooks?.shouldCancel?.()) {
          cancelled = true;
          break;
        }
        const vRep = await runUniversalBacktestAsync(
          closedBars,
          strategy,
          {
            ...baseConfig,
            startIdx: valStartIdx,
            endIdx: valEndIdx,
            paramOverrides: selectedParams,
            suppressDiagnostics: true,
          },
          sharedCache,
          { shouldCancel: hooks?.shouldCancel }
        );
        if (vRep.cancelled || hooks?.shouldCancel?.()) {
          cancelled = true;
          break;
        }
        valReturnPct = vRep.netReturnPct;
        valTrades = vRep.totalTrades;
      }
    }

    await yieldNow();
    if (hooks?.shouldCancel?.()) {
      cancelled = true;
      break;
    }

    const oosRep = await runUniversalBacktestAsync(
      closedBars,
      strategy,
      {
        ...baseConfig,
        startingCapital: runningEquity,
        startIdx: testStartIdx,
        endIdx: testEndIdx,
        paramOverrides: selectedParams,
        suppressDiagnostics: true,
      },
      sharedCache,
      { shouldCancel: hooks?.shouldCancel }
    );
    if (oosRep.cancelled || hooks?.shouldCancel?.()) {
      cancelled = true;
      break;
    }

    allOosTrades.push(...oosRep.trades);
    for (const pt of oosRep.equityCurve) {
      if (pt.equity > runningPeak) runningPeak = pt.equity;
      const ddPct = runningPeak > 0 ? ((runningPeak - pt.equity) / runningPeak) * 100 : 0;
      combinedOosEquity.push({ ...pt, drawdownPct: ddPct });
    }
    runningEquity = oosRep.endingEquity;

    folds.push({
      fold: f + 1,
      trainStartIdx,
      trainEndIdx: trainEndIdx - 1,
      valStartIdx,
      valEndIdx: valEndIdx != null ? valEndIdx - 1 : null,
      testStartIdx,
      testEndIdx: testEndIdx - 1,
      trainStartTs: closedBars[trainStartIdx]?.t ?? 0,
      trainEndTs: closedBars[Math.max(trainStartIdx, trainEndIdx - 1)]?.t ?? 0,
      valStartTs: valStartIdx != null ? closedBars[valStartIdx]?.t ?? 0 : null,
      valEndTs: valEndIdx != null ? closedBars[Math.max(valStartIdx ?? 0, valEndIdx - 1)]?.t ?? 0 : null,
      testStartTs: closedBars[testStartIdx]?.t ?? 0,
      testEndTs: closedBars[Math.max(testStartIdx, testEndIdx - 1)]?.t ?? 0,
      selectedParams,
      trainReturnPct,
      trainTrades,
      valReturnPct,
      valTrades,
      testReturnPct: oosRep.netReturnPct,
      testTrades: oosRep.totalTrades,
      testWinRatePct: oosRep.winRatePct,
      testMaxDdPct: oosRep.maxDrawdownPct,
      testProfitFactor: oosRep.profitFactor,
      testSharpe: oosRep.sharpeRatio,
    });
  }

  const enabledParamIds = wfConfig.paramSpecs.filter((s) => s.enabled).map((s) => s.paramId);
  const stabilityIds = enabledParamIds.length > 0 ? enabledParamIds : strategy.parameters.map((p) => p.id);
  const parameterStability: ParameterStabilityEntry[] = stabilityIds.map((pid) => {
    const label = strategy.parameters.find((p) => p.id === pid)?.label || pid;
    const values = folds.map((fld) => fld.selectedParams[pid]).filter((v) => Number.isFinite(v));
    if (!values.length) {
      return { paramId: pid, label, values: [], mean: 0, std: 0, cv: null, min: 0, max: 0 };
    }
    const mean = values.reduce((s, v) => s + v, 0) / values.length;
    const variance =
      values.length > 1
        ? values.reduce((s, v) => s + (v - mean) ** 2, 0) / (values.length - 1)
        : 0;
    const std = Math.sqrt(variance);
    return {
      paramId: pid,
      label,
      values,
      mean,
      std,
      cv: Math.abs(mean) > 1e-8 ? (std / Math.abs(mean)) * 100 : null,
      min: Math.min(...values),
      max: Math.max(...values),
    };
  });

  const positiveFolds = folds.filter((fld) => fld.testReturnPct > 0).length;
  const oosConsistencyPct = folds.length > 0 ? (positiveFolds / folds.length) * 100 : 0;

  let avgIsVsOosDegradationPct: number | null = null;
  if (folds.length > 0) {
    const avgIs = folds.reduce((s, fld) => s + fld.trainReturnPct, 0) / folds.length;
    const avgOos = folds.reduce((s, fld) => s + fld.testReturnPct, 0) / folds.length;
    avgIsVsOosDegradationPct = avgIs - avgOos;
  }

  const overfitWarning = Boolean(
    wfConfig.optimizeInSample &&
      ((avgIsVsOosDegradationPct != null && avgIsVsOosDegradationPct > 5) ||
        (folds.length >= 2 && oosConsistencyPct < 50))
  );

  const combinedOosReport = buildPerformanceReport({
    startingCapital: baseConfig.startingCapital,
    trades: allOosTrades,
    equityCurve: combinedOosEquity,
    riskDecisions: [],
    intrabarPolicy: baseConfig.intrabarPolicy,
    cancelled,
    datasetInfo: {
      symbol: baseConfig.symbol || 'UNKNOWN',
      marketType: baseConfig.costModel.marketType,
      timeframe: baseConfig.timeframe || '1h',
      provider: baseConfig.provider || 'unknown',
      barCount: bars.length,
      closedBarCount: closedBars.length,
      startTs: folds[0]?.testStartTs ?? null,
      endTs: folds[folds.length - 1]?.testEndTs ?? null,
      missingBarCount: closedBars.filter((b) => b.hasMissingBaseBars).length,
      freshnessLabel: 'Combined out-of-sample walk-forward slices',
    },
    limitations: [
      wfConfig.optimizeInSample
        ? 'Optimization-based walk-forward: parameters selected strictly inside each training fold and locked prior to OOS evaluation.'
        : 'Fixed-parameter walk-forward: evaluates unchanged baseline parameters across chronological splits (NOT optimization-based walk-forward).',
      'Sequential folds share the same single underlying asset series and are not fully independent trials.',
      ...(cancelled ? [`Walk-forward cancelled after ${folds.length} completed fold(s). Partial OOS summary returned.`] : []),
    ],
  });

  const methodologyNote = wfConfig.optimizeInSample
    ? `Chronological ${wfConfig.windowMode} walk-forward optimization (${folds.length} folds): each fold runs ${wfConfig.optimizerMethod} optimizing ${wfConfig.objective} solely on [trainStart, trainEnd)${valFrac > 0 ? ', re-ranks top 5 on validation slice,' : ''} and evaluates untouched [testStart, testEnd).`
    : `Fixed-parameter ${wfConfig.windowMode} chronological evaluation (${folds.length} folds): no in-sample parameter optimization was performed.`;

  return {
    mode: wfConfig.optimizeInSample ? 'walk-forward-optimization' : 'fixed-parameter-walk-forward',
    windowMode: wfConfig.windowMode,
    folds,
    combinedOosReport,
    parameterStability,
    oosConsistencyPct,
    avgIsVsOosDegradationPct,
    overfitWarning,
    methodologyNote,
    limitations: [
      ...combinedOosReport.limitations,
      overfitWarning
        ? 'Overfitting warning: notable IS-to-OOS performance degradation or low fold consistency detected.'
        : 'Passing walk-forward validation does not guarantee future live profitability.',
    ],
    cancelled,
    requestedFolds: foldsCount,
    completedFolds: folds.length,
  };
}
