/**
 * MEVO Charts — General-Purpose Strategy Optimizer
 *
 * Implements five genuine optimization algorithms over arbitrary StrategyDefinition
 * parameters with shared series caching, strict IS/OOS holdout separation,
 * configurable resource budgets, cancellation, progress reporting, and partial recovery.
 *
 * Algorithms:
 *  - grid: Cartesian sweep across enabled parameter domains
 *  - random: Deterministic uniform/discrete random sampling
 *  - coarse_to_fine: Two-stage refinement around top coarse seeds
 *  - genetic: Tournament selection + crossover + mutation + elitism
 *  - bayesian: RBF-weighted surrogate approximation with UCB-style selection
 *    heuristic (NOT a full Gaussian-process posterior / Cholesky covariance model)
 */

import type { Bar } from '../../../types/mevo';
import { runUniversalBacktest, runUniversalBacktestAsync, type UniversalBacktestRuntimeCache } from './simulator';
import type {
  CustomObjectiveWeights,
  OptimizationObjective,
  OptimizationSurface2D,
  OptimizerCandidateResult,
  OptimizerConfig,
  OptimizerReport,
  ParameterSensitivityPoint,
  ParamSearchSpec,
  PerformanceReport,
  StrategyDefinition,
} from './types';

export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function enumerateParamValues(spec: ParamSearchSpec): number[] {
  if (spec.allowedValues && spec.allowedValues.length > 0) {
    return Array.from(new Set(spec.allowedValues.filter((v) => Number.isFinite(v)))).sort((a, b) => a - b);
  }
  const min = Math.min(spec.min, spec.max);
  const max = Math.max(spec.min, spec.max);
  const step = spec.step > 0 ? spec.step : Math.max(1, (max - min) / 4 || 1);
  const out: number[] = [];
  for (let v = min; v <= max + step * 1e-6; v += step) {
    out.push(Number(v.toFixed(6)));
    if (out.length >= 200) break; // per-axis domain guard against accidental 1e-9 step
  }
  if (!out.length) out.push(min);
  return out;
}

export function computeObjectiveScore(
  report: PerformanceReport,
  objective: OptimizationObjective,
  custom?: CustomObjectiveWeights
): number {
  const minTrades = custom?.minTradesRequired ?? 3;
  if (report.totalTrades < minTrades) {
    return -1e6 + report.totalTrades * 10 + report.netReturnPct * 0.01;
  }
  switch (objective) {
    case 'net_profit':
      return report.netProfit;
    case 'net_return_pct':
      return report.netReturnPct;
    case 'profit_factor':
      return report.profitFactor ?? (report.grossProfit > 0 ? 10 : 0);
    case 'sharpe_ratio':
      return report.sharpeRatio ?? -100;
    case 'sortino_ratio':
      return report.sortinoRatio ?? -100;
    case 'calmar_ratio':
      return report.calmarRatio ?? -100;
    case 'expectancy':
      return report.expectancyR;
    case 'drawdown_adjusted_return':
      return report.netReturnPct / Math.max(1, report.maxDrawdownPct);
    case 'custom_weighted': {
      const w = custom || {
        returnWeight: 1,
        profitFactorWeight: 10,
        sharpeWeight: 15,
        drawdownPenaltyWeight: 0.8,
        minTradesRequired: 3,
      };
      const pf = report.profitFactor ?? 0;
      const sh = report.sharpeRatio ?? 0;
      return (
        report.netReturnPct * w.returnWeight +
        Math.min(10, pf) * w.profitFactorWeight +
        Math.max(-5, Math.min(8, sh)) * w.sharpeWeight -
        report.maxDrawdownPct * w.drawdownPenaltyWeight
      );
    }
    default:
      return report.netReturnPct;
  }
}

function paramsKey(params: Record<string, number>, ids: string[]): string {
  return ids.map((id) => `${id}=${Number((params[id] ?? 0).toFixed(6))}`).join('|');
}

function randomFromSpecs(specs: ParamSearchSpec[], domains: number[][], rng: () => number): Record<string, number> {
  const out: Record<string, number> = {};
  for (let i = 0; i < specs.length; i++) {
    const dom = domains[i];
    out[specs[i].paramId] = dom[Math.floor(rng() * dom.length)];
  }
  return out;
}

function snapToDomain(val: number, domain: number[]): number {
  let best = domain[0];
  let bestD = Math.abs(val - best);
  for (let i = 1; i < domain.length; i++) {
    const d = Math.abs(val - domain[i]);
    if (d < bestD) {
      bestD = d;
      best = domain[i];
    }
  }
  return best;
}

function normalizedDist(a: Record<string, number>, b: Record<string, number>, specs: ParamSearchSpec[]): number {
  let sumSq = 0;
  for (const s of specs) {
    const span = Math.max(1e-9, s.max - s.min);
    const diff = ((a[s.paramId] ?? s.min) - (b[s.paramId] ?? s.min)) / span;
    sumSq += diff * diff;
  }
  return Math.sqrt(sumSq);
}

export interface OptimizerHooks {
  onProgress?: (progress: { completed: number; totalHint: number; bestScore: number; elapsedMs: number }) => void;
  shouldCancel?: () => boolean;
}

export function runStrategyOptimizer(
  bars: Bar[],
  strategy: StrategyDefinition,
  baseConfig: Omit<Parameters<typeof runUniversalBacktest>[2], 'paramOverrides'>,
  optConfig: OptimizerConfig,
  hooks?: OptimizerHooks,
  runtimeCache?: UniversalBacktestRuntimeCache
): OptimizerReport {
  const startedAt = Date.now();
  const sharedCache: UniversalBacktestRuntimeCache = runtimeCache || {
    seriesCache: new Map(),
    compiledScriptCache: new Map(),
  };

  const closedBars =
    bars.length > 0 && bars[bars.length - 1].isClosed === false ? bars.slice(0, -1) : bars;
  const startBound = Math.max(0, baseConfig.startIdx ?? 0);
  const endBound = Math.min(closedBars.length, baseConfig.endIdx ?? closedBars.length);
  const windowLen = Math.max(0, endBound - startBound);

  const holdoutFrac = Math.max(0, Math.min(0.45, optConfig.holdoutRatio ?? 0));
  const holdoutBars = holdoutFrac > 0 ? Math.floor(windowLen * holdoutFrac) : 0;
  const isEnd = endBound - holdoutBars;
  const hasHoldout = holdoutBars >= 15 && isEnd - startBound >= 30;

  const isStartTs = closedBars[startBound]?.t ?? 0;
  const isEndTs = closedBars[Math.max(startBound, isEnd - 1)]?.t ?? 0;
  const holdoutRange = hasHoldout
    ? {
        startTs: closedBars[isEnd]?.t ?? 0,
        endTs: closedBars[Math.max(isEnd, endBound - 1)]?.t ?? 0,
        barCount: endBound - isEnd,
      }
    : null;

  const enabledSpecs = optConfig.paramSpecs.filter((s) => s.enabled);
  const paramIds = enabledSpecs.map((s) => s.paramId);
  const domains = enabledSpecs.map(enumerateParamValues);
  const totalSpaceHint =
    enabledSpecs.length > 0 ? domains.reduce((acc, d) => acc * d.length, 1) : 1;

  const rng = createSeededRng(optConfig.seed || 42);
  const maxEvals = Math.max(1, optConfig.maxEvaluations || 64);
  const maxDurationMs = Math.max(1000, optConfig.maxDurationMs || 60_000);

  const seen = new Map<string, { params: Record<string, number>; score: number; report: PerformanceReport }>();
  let evalCount = 0;
  let cancelled = false;
  let interruptedReason: string | null = null;
  let bestScore = -Infinity;

  const evaluate = (params: Record<string, number>): { params: Record<string, number>; score: number; report: PerformanceReport } | null => {
    const key = paramsKey(params, paramIds);
    const existing = seen.get(key);
    if (existing) return existing;
    if (hooks?.shouldCancel?.()) {
      cancelled = true;
      interruptedReason = 'Cancelled by user';
      return null;
    }
    if (evalCount >= maxEvals) {
      interruptedReason = `Evaluation budget reached (${maxEvals})`;
      return null;
    }
    if (Date.now() - startedAt >= maxDurationMs) {
      interruptedReason = `Time budget reached (${(maxDurationMs / 1000).toFixed(1)}s)`;
      return null;
    }
    const report = runUniversalBacktest(
      closedBars,
      strategy,
      {
        ...baseConfig,
        startIdx: startBound,
        endIdx: isEnd,
        paramOverrides: params,
        suppressDiagnostics: true,
      },
      sharedCache
    );
    const score = computeObjectiveScore(report, optConfig.objective, optConfig.customWeights);
    const rec = { params: { ...params }, score, report };
    seen.set(key, rec);
    evalCount++;
    if (score > bestScore) bestScore = score;
    hooks?.onProgress?.({
      completed: evalCount,
      totalHint: Math.min(maxEvals, totalSpaceHint),
      bestScore,
      elapsedMs: Date.now() - startedAt,
    });
    return rec;
  };

  const stopCheck = () => cancelled || interruptedReason != null;

  if (enabledSpecs.length === 0) {
    evaluate({});
  } else if (optConfig.method === 'grid') {
    const recurse = (axis: number, cur: Record<string, number>) => {
      if (stopCheck()) return;
      if (axis === enabledSpecs.length) {
        evaluate(cur);
        return;
      }
      const spec = enabledSpecs[axis];
      for (const val of domains[axis]) {
        if (stopCheck()) break;
        cur[spec.paramId] = val;
        recurse(axis + 1, cur);
      }
    };
    recurse(0, {});
  } else if (optConfig.method === 'random') {
    let dupStreak = 0;
    while (!stopCheck() && dupStreak < 40) {
      const cand = randomFromSpecs(enabledSpecs, domains, rng);
      const before = seen.size;
      evaluate(cand);
      dupStreak = seen.size === before ? dupStreak + 1 : 0;
    }
  } else if (optConfig.method === 'coarse_to_fine') {
    // Stage 1: coarse grid (stride domains down to ~3 points per axis)
    const coarseDomains = domains.map((d) => {
      if (d.length <= 3) return d;
      return [d[0], d[Math.floor(d.length / 2)], d[d.length - 1]];
    });
    const coarseRecurse = (axis: number, cur: Record<string, number>) => {
      if (stopCheck()) return;
      if (axis === enabledSpecs.length) {
        evaluate(cur);
        return;
      }
      const spec = enabledSpecs[axis];
      for (const val of coarseDomains[axis]) {
        if (stopCheck()) break;
        cur[spec.paramId] = val;
        coarseRecurse(axis + 1, cur);
      }
    };
    coarseRecurse(0, {});

    // Stage 2: refine around top 4 coarse seeds by stepping ±1..2 domain indices
    const topSeeds = Array.from(seen.values())
      .sort((a, b) => b.score - a.score)
      .slice(0, 4);
    for (const seed of topSeeds) {
      if (stopCheck()) break;
      for (let ax = 0; ax < enabledSpecs.length && !stopCheck(); ax++) {
        const spec = enabledSpecs[ax];
        const dom = domains[ax];
        const idx = dom.findIndex((v) => Math.abs(v - (seed.params[spec.paramId] ?? dom[0])) < 1e-6);
        for (const delta of [-2, -1, 1, 2]) {
          const ni = idx + delta;
          if (idx >= 0 && ni >= 0 && ni < dom.length) {
            const p = { ...seed.params, [spec.paramId]: dom[ni] };
            evaluate(p);
          }
        }
      }
      // Joint neighborhood jitter
      for (let k = 0; k < 6 && !stopCheck(); k++) {
        const p: Record<string, number> = { ...seed.params };
        for (let ax = 0; ax < enabledSpecs.length; ax++) {
          const spec = enabledSpecs[ax];
          const dom = domains[ax];
          const idx = Math.max(0, dom.findIndex((v) => Math.abs(v - (seed.params[spec.paramId] ?? dom[0])) < 1e-6));
          const delta = Math.floor(rng() * 3) - 1;
          const ni = Math.max(0, Math.min(dom.length - 1, idx + delta));
          p[spec.paramId] = dom[ni];
        }
        evaluate(p);
      }
    }
  } else if (optConfig.method === 'genetic') {
    const popSize = Math.max(6, Math.min(maxEvals, optConfig.populationSize ?? 16));
    const gens = Math.max(2, optConfig.generations ?? Math.max(2, Math.floor(maxEvals / popSize)));
    let pop: Array<{ params: Record<string, number>; score: number }> = [];
    for (let i = 0; i < popSize && !stopCheck(); i++) {
      const res = evaluate(randomFromSpecs(enabledSpecs, domains, rng));
      if (res) pop.push({ params: res.params, score: res.score });
    }
    const tournament = () => {
      const a = pop[Math.floor(rng() * pop.length)];
      const b = pop[Math.floor(rng() * pop.length)];
      return a.score >= b.score ? a : b;
    };
    for (let g = 1; g < gens && !stopCheck() && pop.length >= 2; g++) {
      pop.sort((a, b) => b.score - a.score);
      const nextPop: Array<{ params: Record<string, number>; score: number }> = pop.slice(0, Math.max(2, Math.floor(popSize * 0.25)));
      while (nextPop.length < popSize && !stopCheck()) {
        const p1 = tournament();
        const p2 = tournament();
        const child: Record<string, number> = {};
        for (let ax = 0; ax < enabledSpecs.length; ax++) {
          const spec = enabledSpecs[ax];
          const dom = domains[ax];
          let v = rng() < 0.5 ? p1.params[spec.paramId] : p2.params[spec.paramId];
          if (rng() < 0.35) {
            // Mutate within local domain
            const curIdx = Math.max(0, dom.indexOf(v));
            const shift = Math.floor(rng() * 5) - 2;
            v = dom[Math.max(0, Math.min(dom.length - 1, curIdx + shift))];
          }
          child[spec.paramId] = snapToDomain(v, dom);
        }
        const res = evaluate(child);
        if (res) nextPop.push({ params: res.params, score: res.score });
        else break;
      }
      pop = nextPop;
    }
  } else {
    // Bayesian optimization via RBF kernel surrogate + UCB acquisition
    const initCount = Math.max(4, Math.min(12, Math.floor(maxEvals * 0.3)));
    const observed: Array<{ params: Record<string, number>; score: number }> = [];
    for (let i = 0; i < initCount && !stopCheck(); i++) {
      const res = evaluate(randomFromSpecs(enabledSpecs, domains, rng));
      if (res) observed.push({ params: res.params, score: res.score });
    }
    const poolSize = 48;
    const kappa = 1.15;
    while (!stopCheck() && observed.length > 0) {
      const scores = observed.map((o) => o.score);
      const meanY = scores.reduce((s, v) => s + v, 0) / scores.length;
      const stdY = Math.max(
        1e-6,
        Math.sqrt(scores.reduce((s, v) => s + (v - meanY) ** 2, 0) / scores.length)
      );

      let bestCand: Record<string, number> | null = null;
      let bestUcb = -Infinity;
      for (let p = 0; p < poolSize; p++) {
        const cand = randomFromSpecs(enabledSpecs, domains, rng);
        if (seen.has(paramsKey(cand, paramIds))) continue;
        let wSum = 0;
        let wySum = 0;
        let minDist = Infinity;
        for (const obs of observed) {
          const d = normalizedDist(cand, obs.params, enabledSpecs);
          if (d < minDist) minDist = d;
          const w = Math.exp(-(d * d) / 0.25);
          wSum += w;
          wySum += w * obs.score;
        }
        const predMean = wSum > 1e-8 ? wySum / wSum : meanY;
        const uncertainty = stdY * Math.min(1, minDist / 0.8);
        const ucb = predMean + kappa * uncertainty;
        if (ucb > bestUcb) {
          bestUcb = ucb;
          bestCand = cand;
        }
      }
      if (!bestCand) break;
      const res = evaluate(bestCand);
      if (res) observed.push({ params: res.params, score: res.score });
      else break;
    }
  }

  const allEvals = Array.from(seen.values()).sort((a, b) => b.score - a.score);

  // Build neighbor stability score for top candidates (how close neighbors' mean score is)
  const topSubset = allEvals.slice(0, 40);
  const candidates: OptimizerCandidateResult[] = topSubset.map((entry, idx) => {
    let oosReturnPct: number | null = null;
    let oosTrades: number | null = null;
    let oosSharpe: number | null = null;
    let oosMaxDdPct: number | null = null;

    // Evaluate top 15 candidates strictly on untouched OOS holdout AFTER IS optimization
    if (hasHoldout && idx < 15 && !cancelled) {
      if (hooks?.shouldCancel?.()) {
        cancelled = true;
        if (!interruptedReason) interruptedReason = 'Cancelled by user';
      } else {
        const oosRep = runUniversalBacktest(
          closedBars,
          strategy,
          {
            ...baseConfig,
            startIdx: isEnd,
            endIdx: endBound,
            paramOverrides: entry.params,
            suppressDiagnostics: true,
          },
          sharedCache
        );
        if (hooks?.shouldCancel?.()) {
          cancelled = true;
          if (!interruptedReason) interruptedReason = 'Cancelled by user';
        } else {
          oosReturnPct = oosRep.netReturnPct;
          oosTrades = oosRep.totalTrades;
          oosSharpe = oosRep.sharpeRatio;
          oosMaxDdPct = oosRep.maxDrawdownPct;
        }
      }
    }

    // Parameter stability: compare against closest evaluated neighbors
    let stabilityScore: number | null = null;
    if (enabledSpecs.length > 0 && allEvals.length >= 4) {
      const neighbors = allEvals
        .filter((o) => o !== entry)
        .map((o) => ({ dist: normalizedDist(entry.params, o.params, enabledSpecs), score: o.score }))
        .sort((a, b) => a.dist - b.dist)
        .slice(0, 5);
      const avgN = neighbors.reduce((s, n) => s + n.score, 0) / neighbors.length;
      if (Math.abs(entry.score) > 1e-6 && entry.score > -1e5) {
        stabilityScore = Math.max(0, Math.min(100, (1 - Math.abs(entry.score - avgN) / Math.max(1, Math.abs(entry.score))) * 100));
      }
    }

    return {
      rank: idx + 1,
      params: entry.params,
      objectiveScore: entry.score,
      inSampleReturnPct: entry.report.netReturnPct,
      inSampleNetProfit: entry.report.netProfit,
      inSampleTrades: entry.report.totalTrades,
      inSampleProfitFactor: entry.report.profitFactor,
      inSampleSharpe: entry.report.sharpeRatio,
      inSampleMaxDdPct: entry.report.maxDrawdownPct,
      oosReturnPct,
      oosTrades,
      oosSharpe,
      oosMaxDdPct,
      stabilityScore,
    };
  });

  // Sensitivity curves per parameter
  const sensitivity: Record<string, ParameterSensitivityPoint[]> = {};
  for (const spec of enabledSpecs) {
    const byVal = new Map<number, number[]>();
    for (const e of allEvals) {
      if (e.score <= -1e5) continue;
      const v = e.params[spec.paramId];
      const list = byVal.get(v) || [];
      list.push(e.score);
      byVal.set(v, list);
    }
    sensitivity[spec.paramId] = Array.from(byVal.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([value, list]) => ({
        paramId: spec.paramId,
        value,
        avgScore: list.reduce((s, x) => s + x, 0) / list.length,
        bestScore: Math.max(...list),
        count: list.length,
      }));
  }

  // 2D Optimization Surface across first 2 enabled parameters
  let surface2D: OptimizationSurface2D | null = null;
  if (enabledSpecs.length >= 2) {
    const xSpec = enabledSpecs[0];
    const ySpec = enabledSpecs[1];
    const xVals = Array.from(new Set(allEvals.map((e) => e.params[xSpec.paramId]))).sort((a, b) => a - b);
    const yVals = Array.from(new Set(allEvals.map((e) => e.params[ySpec.paramId]))).sort((a, b) => a - b);
    if (xVals.length > 0 && yVals.length > 0) {
      const scores: Array<Array<number | null>> = yVals.map((yv) =>
        xVals.map((xv) => {
          const hits = allEvals.filter(
            (e) =>
              e.score > -1e5 &&
              Math.abs(e.params[xSpec.paramId] - xv) < 1e-6 &&
              Math.abs(e.params[ySpec.paramId] - yv) < 1e-6
          );
          return hits.length > 0 ? Math.max(...hits.map((h) => h.score)) : null;
        })
      );
      surface2D = {
        xParamId: xSpec.paramId,
        yParamId: ySpec.paramId,
        xValues: xVals,
        yValues: yVals,
        scores,
      };
    }
  }

  const limitations: string[] = [
    'Optimization on historical data risks overfitting. Always inspect untouched OOS holdout and Walk-Forward results.',
  ];
  if (optConfig.method === 'bayesian') {
    limitations.push(
      'RBF-weighted surrogate heuristic + UCB-style selection (bandwidth d²/0.25, exploration kappa=1.15). This is NOT a full Gaussian Process posterior (no covariance matrix inversion).'
    );
  }
  if (!hasHoldout) {
    limitations.push('No untouched OOS holdout slice was reserved for this run (holdoutRatio=0 or insufficient bars).');
  }
  if (interruptedReason) {
    limitations.push(`Optimization stopped early: ${interruptedReason}. Returning ${evalCount} completed evaluations.`);
  }

  return {
    method: optConfig.method,
    objective: optConfig.objective,
    evaluationsCompleted: evalCount,
    elapsedMs: Date.now() - startedAt,
    cancelled,
    interruptedReason,
    totalSpaceHint,
    candidates,
    sensitivity,
    surface2D,
    holdoutRange,
    inSampleRange: { startTs: isStartTs, endTs: isEndTs, barCount: isEnd - startBound },
    limitations,
  };
}

/**
 * Cooperative async optimizer wrapper that yields to the event loop between
 * evaluations so cancellation messages are delivered mid-run and completed
 * candidate evaluations are preserved intact.
 */
export async function runStrategyOptimizerAsync(
  bars: Bar[],
  strategy: StrategyDefinition,
  baseConfig: Omit<Parameters<typeof runUniversalBacktest>[2], 'paramOverrides'>,
  optConfig: OptimizerConfig,
  hooks?: OptimizerHooks,
  runtimeCache?: UniversalBacktestRuntimeCache
): Promise<OptimizerReport> {
  const startedAt = Date.now();
  const yieldNow = () => new Promise<void>((r) => setTimeout(r, 0));
  const sharedCache: UniversalBacktestRuntimeCache = runtimeCache || {
    seriesCache: new Map(),
    compiledScriptCache: new Map(),
  };

  const closedBars =
    bars.length > 0 && bars[bars.length - 1].isClosed === false ? bars.slice(0, -1) : bars;
  const startBound = Math.max(0, baseConfig.startIdx ?? 0);
  const endBound = Math.min(closedBars.length, baseConfig.endIdx ?? closedBars.length);
  const windowLen = Math.max(0, endBound - startBound);
  const holdoutFrac = Math.max(0, Math.min(0.45, optConfig.holdoutRatio ?? 0));
  const holdoutBars = holdoutFrac > 0 ? Math.floor(windowLen * holdoutFrac) : 0;
  const isEnd = endBound - holdoutBars;
  const hasHoldout = holdoutBars >= 15 && isEnd - startBound >= 30;

  const enabledSpecs = optConfig.paramSpecs.filter((s) => s.enabled);
  const paramIds = enabledSpecs.map((s) => s.paramId);
  const domains = enabledSpecs.map(enumerateParamValues);
  const totalSpaceHint = enabledSpecs.length > 0 ? domains.reduce((acc, d) => acc * d.length, 1) : 1;
  const rng = createSeededRng(optConfig.seed || 42);
  const maxEvals = Math.max(1, optConfig.maxEvaluations || 64);
  const maxDurationMs = Math.max(1000, optConfig.maxDurationMs || 60_000);

  const seen = new Map<string, { params: Record<string, number>; score: number; report: PerformanceReport }>();
  let evalCount = 0;
  let cancelled = false;
  let interruptedReason: string | null = null;
  let bestScore = -Infinity;

  const evaluateOne = async (params: Record<string, number>) => {
    const key = paramsKey(params, paramIds);
    const existing = seen.get(key);
    if (existing) return existing;
    // Yield to macrotask queue so cancel messages in Web Worker / main thread actually execute
    await yieldNow();
    if (hooks?.shouldCancel?.()) {
      cancelled = true;
      interruptedReason = 'Cancelled by user';
      return null;
    }
    if (evalCount >= maxEvals) {
      interruptedReason = `Evaluation budget reached (${maxEvals})`;
      return null;
    }
    if (Date.now() - startedAt >= maxDurationMs) {
      interruptedReason = `Time budget reached (${(maxDurationMs / 1000).toFixed(1)}s)`;
      return null;
    }
    const report = await runUniversalBacktestAsync(
      closedBars,
      strategy,
      {
        ...baseConfig,
        startIdx: startBound,
        endIdx: isEnd,
        paramOverrides: params,
        suppressDiagnostics: true,
      },
      sharedCache,
      { shouldCancel: hooks?.shouldCancel }
    );
    if (report.cancelled || hooks?.shouldCancel?.()) {
      cancelled = true;
      interruptedReason = 'Cancelled by user';
      return null;
    }
    const score = computeObjectiveScore(report, optConfig.objective, optConfig.customWeights);
    const rec = { params: { ...params }, score, report };
    seen.set(key, rec);
    evalCount++;
    if (score > bestScore) bestScore = score;
    hooks?.onProgress?.({
      completed: evalCount,
      totalHint: Math.min(maxEvals, totalSpaceHint),
      bestScore,
      elapsedMs: Date.now() - startedAt,
    });
    return rec;
  };

  const stopCheck = () => cancelled || interruptedReason != null;

  if (enabledSpecs.length === 0) {
    await evaluateOne({});
  } else if (optConfig.method === 'grid') {
    const queue: Array<Record<string, number>> = [];
    const build = (axis: number, cur: Record<string, number>) => {
      if (queue.length >= maxEvals * 2) return;
      if (axis === enabledSpecs.length) {
        queue.push({ ...cur });
        return;
      }
      for (const val of domains[axis]) {
        cur[enabledSpecs[axis].paramId] = val;
        build(axis + 1, cur);
      }
    };
    build(0, {});
    for (const cand of queue) {
      if (stopCheck()) break;
      await evaluateOne(cand);
    }
  } else if (optConfig.method === 'random') {
    let dupStreak = 0;
    while (!stopCheck() && dupStreak < 40) {
      const before = seen.size;
      await evaluateOne(randomFromSpecs(enabledSpecs, domains, rng));
      dupStreak = seen.size === before ? dupStreak + 1 : 0;
    }
  } else if (optConfig.method === 'coarse_to_fine') {
    const coarseDomains = domains.map((d) =>
      d.length <= 3 ? d : [d[0], d[Math.floor(d.length / 2)], d[d.length - 1]]
    );
    const queue: Array<Record<string, number>> = [];
    const build = (axis: number, cur: Record<string, number>) => {
      if (queue.length >= maxEvals) return;
      if (axis === enabledSpecs.length) {
        queue.push({ ...cur });
        return;
      }
      for (const val of coarseDomains[axis]) {
        cur[enabledSpecs[axis].paramId] = val;
        build(axis + 1, cur);
      }
    };
    build(0, {});
    for (const cand of queue) {
      if (stopCheck()) break;
      await evaluateOne(cand);
    }
    const topSeeds = Array.from(seen.values()).sort((a, b) => b.score - a.score).slice(0, 4);
    for (const seed of topSeeds) {
      if (stopCheck()) break;
      for (let ax = 0; ax < enabledSpecs.length && !stopCheck(); ax++) {
        const spec = enabledSpecs[ax];
        const dom = domains[ax];
        const idx = dom.findIndex((v) => Math.abs(v - (seed.params[spec.paramId] ?? dom[0])) < 1e-6);
        for (const delta of [-2, -1, 1, 2]) {
          const ni = idx + delta;
          if (!stopCheck() && idx >= 0 && ni >= 0 && ni < dom.length) {
            await evaluateOne({ ...seed.params, [spec.paramId]: dom[ni] });
          }
        }
      }
      // Joint neighborhood jitter matching synchronous coarse_to_fine
      for (let k = 0; k < 6 && !stopCheck(); k++) {
        const p: Record<string, number> = { ...seed.params };
        for (let ax = 0; ax < enabledSpecs.length; ax++) {
          const spec = enabledSpecs[ax];
          const dom = domains[ax];
          const idx = Math.max(0, dom.findIndex((v) => Math.abs(v - (seed.params[spec.paramId] ?? dom[0])) < 1e-6));
          const delta = Math.floor(rng() * 3) - 1;
          const ni = Math.max(0, Math.min(dom.length - 1, idx + delta));
          p[spec.paramId] = dom[ni];
        }
        await evaluateOne(p);
      }
    }
  } else if (optConfig.method === 'genetic') {
    const popSize = Math.max(6, Math.min(maxEvals, optConfig.populationSize ?? 16));
    const gens = Math.max(2, optConfig.generations ?? Math.max(2, Math.floor(maxEvals / popSize)));
    let pop: Array<{ params: Record<string, number>; score: number }> = [];
    for (let i = 0; i < popSize && !stopCheck(); i++) {
      const res = await evaluateOne(randomFromSpecs(enabledSpecs, domains, rng));
      if (res) pop.push({ params: res.params, score: res.score });
    }
    const tournament = () => {
      const a = pop[Math.floor(rng() * pop.length)];
      const b = pop[Math.floor(rng() * pop.length)];
      return a.score >= b.score ? a : b;
    };
    for (let g = 1; g < gens && !stopCheck() && pop.length >= 2; g++) {
      pop.sort((a, b) => b.score - a.score);
      const nextPop = pop.slice(0, Math.max(2, Math.floor(popSize * 0.25)));
      while (nextPop.length < popSize && !stopCheck()) {
        const p1 = tournament();
        const p2 = tournament();
        const child: Record<string, number> = {};
        for (let ax = 0; ax < enabledSpecs.length; ax++) {
          const spec = enabledSpecs[ax];
          const dom = domains[ax];
          let v = rng() < 0.5 ? p1.params[spec.paramId] : p2.params[spec.paramId];
          if (rng() < 0.35) {
            const curIdx = Math.max(0, dom.indexOf(v));
            const shift = Math.floor(rng() * 5) - 2;
            v = dom[Math.max(0, Math.min(dom.length - 1, curIdx + shift))];
          }
          child[spec.paramId] = snapToDomain(v, dom);
        }
        const res = await evaluateOne(child);
        if (res) nextPop.push({ params: res.params, score: res.score });
        else break;
      }
      pop = nextPop;
    }
  } else {
    // RBF-weighted surrogate heuristic with UCB-style selection (not a full Gaussian Process)
    const initCount = Math.max(4, Math.min(12, Math.floor(maxEvals * 0.3)));
    const observed: Array<{ params: Record<string, number>; score: number }> = [];
    for (let i = 0; i < initCount && !stopCheck(); i++) {
      const res = await evaluateOne(randomFromSpecs(enabledSpecs, domains, rng));
      if (res) observed.push({ params: res.params, score: res.score });
    }
    const poolSize = 48;
    const kappa = 1.15;
    while (!stopCheck() && observed.length > 0) {
      const scores = observed.map((o) => o.score);
      const meanY = scores.reduce((s, v) => s + v, 0) / scores.length;
      const stdY = Math.max(1e-6, Math.sqrt(scores.reduce((s, v) => s + (v - meanY) ** 2, 0) / scores.length));
      let bestCand: Record<string, number> | null = null;
      let bestUcb = -Infinity;
      for (let p = 0; p < poolSize; p++) {
        const cand = randomFromSpecs(enabledSpecs, domains, rng);
        if (seen.has(paramsKey(cand, paramIds))) continue;
        let wSum = 0;
        let wySum = 0;
        let minDist = Infinity;
        for (const obs of observed) {
          const d = normalizedDist(cand, obs.params, enabledSpecs);
          if (d < minDist) minDist = d;
          const w = Math.exp(-(d * d) / 0.25);
          wSum += w;
          wySum += w * obs.score;
        }
        const predMean = wSum > 1e-8 ? wySum / wSum : meanY;
        const uncertainty = stdY * Math.min(1, minDist / 0.8);
        const ucb = predMean + kappa * uncertainty;
        if (ucb > bestUcb) {
          bestUcb = ucb;
          bestCand = cand;
        }
      }
      if (!bestCand) break;
      const res = await evaluateOne(bestCand);
      if (res) observed.push({ params: res.params, score: res.score });
      else break;
    }
  }

  // Finalize top candidates, untouched OOS holdout, sensitivity & surface
  const allEvals = Array.from(seen.values()).sort((a, b) => b.score - a.score);
  const topSubset = allEvals.slice(0, 40);
  const candidates: OptimizerCandidateResult[] = [];
  for (let idx = 0; idx < topSubset.length; idx++) {
    const entry = topSubset[idx];
    let oosReturnPct: number | null = null;
    let oosTrades: number | null = null;
    let oosSharpe: number | null = null;
    let oosMaxDdPct: number | null = null;
    if (hasHoldout && idx < 15 && !cancelled) {
      await yieldNow();
      if (!hooks?.shouldCancel?.()) {
        const oosRep = await runUniversalBacktestAsync(
          closedBars,
          strategy,
          { ...baseConfig, startIdx: isEnd, endIdx: endBound, paramOverrides: entry.params, suppressDiagnostics: true },
          sharedCache,
          { shouldCancel: hooks?.shouldCancel }
        );
        if (oosRep.cancelled || hooks?.shouldCancel?.()) {
          cancelled = true;
          if (!interruptedReason) interruptedReason = 'Cancelled by user';
        } else {
          oosReturnPct = oosRep.netReturnPct;
          oosTrades = oosRep.totalTrades;
          oosSharpe = oosRep.sharpeRatio;
          oosMaxDdPct = oosRep.maxDrawdownPct;
        }
      } else {
        cancelled = true;
        if (!interruptedReason) interruptedReason = 'Cancelled by user';
      }
    }
    let stabilityScore: number | null = null;
    if (enabledSpecs.length > 0 && allEvals.length >= 4) {
      const neighbors = allEvals
        .filter((o) => o !== entry)
        .map((o) => ({ dist: normalizedDist(entry.params, o.params, enabledSpecs), score: o.score }))
        .sort((a, b) => a.dist - b.dist)
        .slice(0, 5);
      const avgN = neighbors.reduce((s, n) => s + n.score, 0) / neighbors.length;
      if (Math.abs(entry.score) > 1e-6 && entry.score > -1e5) {
        stabilityScore = Math.max(0, Math.min(100, (1 - Math.abs(entry.score - avgN) / Math.max(1, Math.abs(entry.score))) * 100));
      }
    }
    candidates.push({
      rank: idx + 1,
      params: entry.params,
      objectiveScore: entry.score,
      inSampleReturnPct: entry.report.netReturnPct,
      inSampleNetProfit: entry.report.netProfit,
      inSampleTrades: entry.report.totalTrades,
      inSampleProfitFactor: entry.report.profitFactor,
      inSampleSharpe: entry.report.sharpeRatio,
      inSampleMaxDdPct: entry.report.maxDrawdownPct,
      oosReturnPct,
      oosTrades,
      oosSharpe,
      oosMaxDdPct,
      stabilityScore,
    });
  }

  const sensitivity: Record<string, ParameterSensitivityPoint[]> = {};
  for (const spec of enabledSpecs) {
    const byVal = new Map<number, number[]>();
    for (const e of allEvals) {
      if (e.score <= -1e5) continue;
      const v = e.params[spec.paramId];
      const list = byVal.get(v) || [];
      list.push(e.score);
      byVal.set(v, list);
    }
    sensitivity[spec.paramId] = Array.from(byVal.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([value, list]) => ({
        paramId: spec.paramId,
        value,
        avgScore: list.reduce((s, x) => s + x, 0) / list.length,
        bestScore: Math.max(...list),
        count: list.length,
      }));
  }

  let surface2D: OptimizationSurface2D | null = null;
  if (enabledSpecs.length >= 2) {
    const xSpec = enabledSpecs[0];
    const ySpec = enabledSpecs[1];
    const xVals = Array.from(new Set(allEvals.map((e) => e.params[xSpec.paramId]))).sort((a, b) => a - b);
    const yVals = Array.from(new Set(allEvals.map((e) => e.params[ySpec.paramId]))).sort((a, b) => a - b);
    if (xVals.length > 0 && yVals.length > 0) {
      const scores = yVals.map((yv) =>
        xVals.map((xv) => {
          const hits = allEvals.filter(
            (e) =>
              e.score > -1e5 &&
              Math.abs(e.params[xSpec.paramId] - xv) < 1e-6 &&
              Math.abs(e.params[ySpec.paramId] - yv) < 1e-6
          );
          return hits.length > 0 ? Math.max(...hits.map((h) => h.score)) : null;
        })
      );
      surface2D = { xParamId: xSpec.paramId, yParamId: ySpec.paramId, xValues: xVals, yValues: yVals, scores };
    }
  }

  const limitations: string[] = [
    'Optimization on historical data risks overfitting. Always inspect untouched OOS holdout and Walk-Forward results.',
  ];
  if (optConfig.method === 'bayesian') {
    limitations.push(
      'RBF-weighted surrogate heuristic + UCB-style selection (bandwidth d²/0.25, exploration kappa=1.15). This is NOT a full Gaussian Process posterior (no covariance matrix inversion).'
    );
  }
  if (!hasHoldout) {
    limitations.push('No untouched OOS holdout slice was reserved for this run (holdoutRatio=0 or insufficient bars).');
  }
  if (interruptedReason) {
    limitations.push(`Optimization stopped early: ${interruptedReason}. Preserved ${evalCount} completed evaluations.`);
  }

  return {
    method: optConfig.method,
    objective: optConfig.objective,
    evaluationsCompleted: evalCount,
    elapsedMs: Date.now() - startedAt,
    cancelled,
    interruptedReason,
    totalSpaceHint,
    candidates,
    sensitivity,
    surface2D,
    holdoutRange: hasHoldout
      ? { startTs: closedBars[isEnd]?.t ?? 0, endTs: closedBars[Math.max(isEnd, endBound - 1)]?.t ?? 0, barCount: endBound - isEnd }
      : null,
    inSampleRange: { startTs: closedBars[startBound]?.t ?? 0, endTs: closedBars[Math.max(startBound, isEnd - 1)]?.t ?? 0, barCount: isEnd - startBound },
    limitations,
  };
}
