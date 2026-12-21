/**
 * MEVO Charts — Monte Carlo & Robustness Analysis Engine
 *
 * Implements reproducible seeded simulations across:
 *  - resample: IID bootstrap resampling with replacement
 *  - block_bootstrap: Circular block bootstrap preserving serial correlation
 *  - shuffle: Trade-sequence permutation (order/drawdown path variance)
 *  - cost_slippage_perturbation: Full backtest re-runs with perturbed friction
 *  - parameter_perturbation: Full backtest re-runs with perturbed strategy params
 */

import type { Bar } from '../../../types/mevo';
import { buildHistogram } from './analytics';
import { createSeededRng } from './optimizer';
import { runUniversalBacktest, runUniversalBacktestAsync, type UniversalBacktestRuntimeCache } from './simulator';
import type {
  MonteCarloConfig,
  MonteCarloReport,
  PercentileStats,
  PerformanceReport,
  StrategyDefinition,
} from './types';

function computePercentiles(values: number[]): PercentileStats {
  if (!values.length) {
    return { p5: 0, p25: 0, p50: 0, p75: 0, p95: 0, mean: 0, min: 0, max: 0 };
  }
  const sorted = values.slice().sort((a, b) => a - b);
  const pick = (p: number) => {
    const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p)));
    return sorted[idx];
  };
  const mean = sorted.reduce((s, v) => s + v, 0) / sorted.length;
  return {
    p5: pick(0.05),
    p25: pick(0.25),
    p50: pick(0.5),
    p75: pick(0.75),
    p95: pick(0.95),
    mean,
    min: sorted[0],
    max: sorted[sorted.length - 1],
  };
}

function evalTradePath(
  startingCapital: number,
  pnls: number[]
): { endingEquity: number; returnPct: number; maxDdPct: number; path: number[]; sharpe: number | null } {
  let eq = startingCapital;
  let peak = startingCapital;
  let maxDd = 0;
  const path: number[] = [startingCapital];
  const rets: number[] = [];

  for (let i = 0; i < pnls.length; i++) {
    const prev = eq;
    eq = Math.max(0, eq + pnls[i]);
    if (prev > 0) rets.push((eq - prev) / prev);
    if (eq > peak) peak = eq;
    const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
    path.push(eq);
  }

  let sharpe: number | null = null;
  if (rets.length >= 5) {
    const mean = rets.reduce((s, r) => s + r, 0) / rets.length;
    const std = Math.sqrt(rets.reduce((s, r) => s + (r - mean) ** 2, 0) / (rets.length - 1));
    if (std > 1e-10) sharpe = (mean / std) * Math.sqrt(rets.length);
  }

  const returnPct = startingCapital > 0 ? ((eq - startingCapital) / startingCapital) * 100 : 0;
  return { endingEquity: eq, returnPct, maxDdPct: maxDd, path, sharpe };
}

export interface MonteCarloHooks {
  onProgress?: (done: number, total: number) => void;
  shouldCancel?: () => boolean;
}

export function runMonteCarloAnalysis(params: {
  baselineReport: PerformanceReport;
  bars?: Bar[];
  strategy?: StrategyDefinition;
  baseBacktestConfig?: Parameters<typeof runUniversalBacktest>[2];
  config: MonteCarloConfig;
  hooks?: MonteCarloHooks;
}): MonteCarloReport {
  const { baselineReport, bars, strategy, baseBacktestConfig, config, hooks } = params;
  const rng = createSeededRng(config.seed || 1337);
  const startCap = baselineReport.startingCapital;
  const tradePnls = baselineReport.trades.map((t) => t.netPnl);
  const nTrades = tradePnls.length;
  const iterations = Math.max(10, Math.min(2000, Math.round(config.iterations || 250)));
  const blockSize = Math.max(2, Math.min(Math.max(2, nTrades), Math.round(config.blockSize || 4)));

  const returns: number[] = [];
  const endEquities: number[] = [];
  const maxDds: number[] = [];
  const sharpes: number[] = [];
  const samplePaths: number[][] = [];
  let ruinCount = 0;
  let posCount = 0;
  let completed = 0;

  const isPerturbMethod =
    config.method === 'cost_slippage_perturbation' || config.method === 'parameter_perturbation';

  const sharedCache: UniversalBacktestRuntimeCache = {
    seriesCache: new Map(),
    compiledScriptCache: new Map(),
  };

  if (isPerturbMethod && bars && strategy && baseBacktestConfig) {
    const effIters = Math.min(iterations, 120); // protect browser memory/time for full re-sims
    for (let it = 0; it < effIters; it++) {
      if (hooks?.shouldCancel?.()) break;
      let rep: PerformanceReport;
      if (config.method === 'cost_slippage_perturbation') {
        const cRange = Math.max(0, config.costPerturbPct) / 100;
        const sRange = Math.max(0, config.slippagePerturbPct) / 100;
        const costMult = Math.max(0.1, 1 + (rng() * 2 - 1) * cRange);
        const slipMult = Math.max(0.1, 1 + (rng() * 2 - 1) * sRange);
        rep = runUniversalBacktest(
          bars,
          strategy,
          { ...baseBacktestConfig, costMultiplier: costMult, slippageMultiplier: slipMult, suppressDiagnostics: true },
          sharedCache
        );
      } else {
        const pRange = Math.max(0, config.paramPerturbPct) / 100;
        const overrides: Record<string, number> = {};
        for (const p of strategy.parameters) {
          const base = baseBacktestConfig.paramOverrides?.[p.id] ?? p.value;
          const jittered = base * (1 + (rng() * 2 - 1) * pRange);
          const clamped = Math.max(p.min, Math.min(p.max, jittered));
          overrides[p.id] = p.type === 'int' ? Math.round(clamped) : Number(clamped.toFixed(4));
        }
        rep = runUniversalBacktest(
          bars,
          strategy,
          { ...baseBacktestConfig, paramOverrides: overrides, suppressDiagnostics: true },
          sharedCache
        );
      }
      returns.push(rep.netReturnPct);
      endEquities.push(rep.endingEquity);
      maxDds.push(rep.maxDrawdownPct);
      if (rep.sharpeRatio != null) sharpes.push(rep.sharpeRatio);
      if (rep.maxDrawdownPct >= config.ruinDrawdownPct) ruinCount++;
      if (rep.netReturnPct > 0) posCount++;
      if (samplePaths.length < 36 && rep.equityCurve.length > 0) {
        samplePaths.push(rep.equityCurve.map((e) => e.equity));
      }
      completed++;
      if (it % 5 === 0) hooks?.onProgress?.(completed, effIters);
    }
  } else if (nTrades > 0) {
    for (let it = 0; it < iterations; it++) {
      if (hooks?.shouldCancel?.()) break;
      let seq: number[];
      if (config.method === 'shuffle') {
        seq = tradePnls.slice();
        for (let i = seq.length - 1; i > 0; i--) {
          const j = Math.floor(rng() * (i + 1));
          const tmp = seq[i];
          seq[i] = seq[j];
          seq[j] = tmp;
        }
      } else if (config.method === 'block_bootstrap') {
        seq = [];
        while (seq.length < nTrades) {
          const start = Math.floor(rng() * nTrades);
          for (let k = 0; k < blockSize && seq.length < nTrades; k++) {
            seq.push(tradePnls[(start + k) % nTrades]);
          }
        }
      } else {
        // resample (IID bootstrap)
        seq = [];
        for (let i = 0; i < nTrades; i++) {
          seq.push(tradePnls[Math.floor(rng() * nTrades)]);
        }
      }
      const res = evalTradePath(startCap, seq);
      returns.push(res.returnPct);
      endEquities.push(res.endingEquity);
      maxDds.push(res.maxDdPct);
      if (res.sharpe != null) sharpes.push(res.sharpe);
      if (res.maxDdPct >= config.ruinDrawdownPct) ruinCount++;
      if (res.returnPct > 0) posCount++;
      if (samplePaths.length < 40) samplePaths.push(res.path);
      completed++;
      if (it % 25 === 0) hooks?.onProgress?.(completed, iterations);
    }
  }

  const assumptions: string[] = [];
  if (config.method === 'resample') {
    assumptions.push('Assumes trade P&L outcomes are independent and identically distributed (IID) draws from observed trades.');
  } else if (config.method === 'block_bootstrap') {
    assumptions.push(`Circular block bootstrap (block size ${blockSize}) partially preserves serial dependence and win/loss streaks.`);
  } else if (config.method === 'shuffle') {
    assumptions.push('Randomly reorders observed trades without replacement; final equity stays identical while drawdown paths vary.');
  } else if (config.method === 'cost_slippage_perturbation') {
    assumptions.push(`Uniformly perturbs cost multiplier by ±${config.costPerturbPct}% and slippage multiplier by ±${config.slippagePerturbPct}% across full backtest re-runs.`);
  } else {
    assumptions.push(`Uniformly perturbs strategy parameters within ±${config.paramPerturbPct}% (clamped to declared bounds) across full backtest re-runs.`);
  }

  const limitations: string[] = [
    'Monte Carlo simulations reflect ONLY the observed historical sample and modeling assumptions — they do NOT guarantee future outcomes or prove profitability.',
    `Risk-of-ruin measures the fraction of simulated runs whose max drawdown reached or exceeded ${config.ruinDrawdownPct}%.`,
  ];
  if (nTrades < 15) {
    limitations.push(`Low baseline trade count (${nTrades}): resampled distributions severely understate tail risk.`);
  }
  if (isPerturbMethod && (!bars || !strategy || !baseBacktestConfig)) {
    limitations.push('Full re-simulation requires bar data, strategy definition, and backtest config; no iterations could be executed.');
  }

  return {
    method: config.method,
    seed: config.seed,
    iterationsCompleted: completed,
    baselineTrades: nTrades,
    baselineReturnPct: baselineReport.netReturnPct,
    baselineMaxDdPct: baselineReport.maxDrawdownPct,
    returnPctStats: computePercentiles(returns),
    endingEquityStats: computePercentiles(endEquities),
    maxDrawdownPctStats: computePercentiles(maxDds),
    sharpeStats: sharpes.length >= 5 ? computePercentiles(sharpes) : null,
    riskOfRuinPct: completed > 0 ? (ruinCount / completed) * 100 : 0,
    probabilityPositivePct: completed > 0 ? (posCount / completed) * 100 : 0,
    returnHistogram: buildHistogram(returns, 14, '%'),
    drawdownHistogram: buildHistogram(maxDds, 14, '%'),
    samplePaths,
    assumptions,
    limitations,
    cancelled: Boolean(hooks?.shouldCancel?.()),
    requestedIterations: isPerturbMethod ? Math.min(iterations, 120) : iterations,
  };
}

/**
 * Cooperative async Monte Carlo engine that yields to the event loop between
 * full re-simulation iterations (or every 25 trade-sequence iterations) so
 * worker and main-thread cancellation messages are processed promptly.
 */
export async function runMonteCarloAnalysisAsync(params: {
  baselineReport: PerformanceReport;
  bars?: Bar[];
  strategy?: StrategyDefinition;
  baseBacktestConfig?: Parameters<typeof runUniversalBacktest>[2];
  config: MonteCarloConfig;
  hooks?: MonteCarloHooks;
}): Promise<MonteCarloReport> {
  const { baselineReport, bars, strategy, baseBacktestConfig, config, hooks } = params;
  const yieldNow = () => new Promise<void>((r) => setTimeout(r, 0));
  const rng = createSeededRng(config.seed || 1337);
  const startCap = baselineReport.startingCapital;
  const tradePnls = baselineReport.trades.map((t) => t.netPnl);
  const nTrades = tradePnls.length;
  const iterations = Math.max(10, Math.min(2000, Math.round(config.iterations || 250)));
  const blockSize = Math.max(2, Math.min(Math.max(2, nTrades), Math.round(config.blockSize || 4)));

  const returns: number[] = [];
  const endEquities: number[] = [];
  const maxDds: number[] = [];
  const sharpes: number[] = [];
  const samplePaths: number[][] = [];
  let ruinCount = 0;
  let posCount = 0;
  let completed = 0;
  let cancelled = false;

  const isPerturbMethod =
    config.method === 'cost_slippage_perturbation' || config.method === 'parameter_perturbation';

  const sharedCache: UniversalBacktestRuntimeCache = {
    seriesCache: new Map(),
    compiledScriptCache: new Map(),
  };

  if (isPerturbMethod && bars && strategy && baseBacktestConfig) {
    const effIters = Math.min(iterations, 120);
    for (let it = 0; it < effIters; it++) {
      await yieldNow();
      if (hooks?.shouldCancel?.()) {
        cancelled = true;
        break;
      }
      let rep: PerformanceReport;
      if (config.method === 'cost_slippage_perturbation') {
        const cRange = Math.max(0, config.costPerturbPct) / 100;
        const sRange = Math.max(0, config.slippagePerturbPct) / 100;
        const costMult = Math.max(0.1, 1 + (rng() * 2 - 1) * cRange);
        const slipMult = Math.max(0.1, 1 + (rng() * 2 - 1) * sRange);
        rep = await runUniversalBacktestAsync(
          bars,
          strategy,
          { ...baseBacktestConfig, costMultiplier: costMult, slippageMultiplier: slipMult, suppressDiagnostics: true },
          sharedCache,
          { shouldCancel: hooks?.shouldCancel }
        );
      } else {
        const pRange = Math.max(0, config.paramPerturbPct) / 100;
        const overrides: Record<string, number> = {};
        for (const p of strategy.parameters) {
          const base = baseBacktestConfig.paramOverrides?.[p.id] ?? p.value;
          const jittered = base * (1 + (rng() * 2 - 1) * pRange);
          const clamped = Math.max(p.min, Math.min(p.max, jittered));
          overrides[p.id] = p.type === 'int' ? Math.round(clamped) : Number(clamped.toFixed(4));
        }
        rep = await runUniversalBacktestAsync(
          bars,
          strategy,
          { ...baseBacktestConfig, paramOverrides: overrides, suppressDiagnostics: true },
          sharedCache,
          { shouldCancel: hooks?.shouldCancel }
        );
      }
      if (rep.cancelled || hooks?.shouldCancel?.()) {
        cancelled = true;
        break;
      }
      returns.push(rep.netReturnPct);
      endEquities.push(rep.endingEquity);
      maxDds.push(rep.maxDrawdownPct);
      if (rep.sharpeRatio != null) sharpes.push(rep.sharpeRatio);
      if (rep.maxDrawdownPct >= config.ruinDrawdownPct) ruinCount++;
      if (rep.netReturnPct > 0) posCount++;
      if (samplePaths.length < 36 && rep.equityCurve.length > 0) {
        samplePaths.push(rep.equityCurve.map((e) => e.equity));
      }
      completed++;
      if (it % 2 === 0) hooks?.onProgress?.(completed, effIters);
    }
  } else if (nTrades > 0) {
    for (let it = 0; it < iterations; it++) {
      if (it % 25 === 0) {
        await yieldNow();
        if (hooks?.shouldCancel?.()) {
          cancelled = true;
          break;
        }
      }
      let seq: number[];
      if (config.method === 'shuffle') {
        seq = tradePnls.slice();
        for (let i = seq.length - 1; i > 0; i--) {
          const j = Math.floor(rng() * (i + 1));
          const tmp = seq[i];
          seq[i] = seq[j];
          seq[j] = tmp;
        }
      } else if (config.method === 'block_bootstrap') {
        seq = [];
        while (seq.length < nTrades) {
          const start = Math.floor(rng() * nTrades);
          for (let k = 0; k < blockSize && seq.length < nTrades; k++) {
            seq.push(tradePnls[(start + k) % nTrades]);
          }
        }
      } else {
        seq = [];
        for (let i = 0; i < nTrades; i++) {
          seq.push(tradePnls[Math.floor(rng() * nTrades)]);
        }
      }
      const res = evalTradePath(startCap, seq);
      returns.push(res.returnPct);
      endEquities.push(res.endingEquity);
      maxDds.push(res.maxDdPct);
      if (res.sharpe != null) sharpes.push(res.sharpe);
      if (res.maxDdPct >= config.ruinDrawdownPct) ruinCount++;
      if (res.returnPct > 0) posCount++;
      if (samplePaths.length < 40) samplePaths.push(res.path);
      completed++;
      if (it % 25 === 0) hooks?.onProgress?.(completed, iterations);
    }
  }

  const assumptions: string[] = [];
  if (config.method === 'resample') {
    assumptions.push('Assumes trade P&L outcomes are independent and identically distributed (IID) draws from observed trades.');
  } else if (config.method === 'block_bootstrap') {
    assumptions.push(`Circular block bootstrap (block size ${blockSize}) partially preserves serial dependence and win/loss streaks.`);
  } else if (config.method === 'shuffle') {
    assumptions.push('Randomly reorders observed trades without replacement; final equity stays identical while drawdown paths vary.');
  } else if (config.method === 'cost_slippage_perturbation') {
    assumptions.push(`Uniformly perturbs cost multiplier by ±${config.costPerturbPct}% and slippage multiplier by ±${config.slippagePerturbPct}% across full backtest re-runs.`);
  } else {
    assumptions.push(`Uniformly perturbs strategy parameters within ±${config.paramPerturbPct}% (clamped to declared bounds) across full backtest re-runs.`);
  }

  const limitations: string[] = [
    'Monte Carlo simulations reflect ONLY the observed historical sample and modeling assumptions — they do NOT guarantee future outcomes or prove profitability.',
    `Risk-of-ruin measures the fraction of simulated runs whose max drawdown reached or exceeded ${config.ruinDrawdownPct}%.`,
  ];
  if (cancelled) {
    limitations.push(`Cancelled early after ${completed} completed iteration(s). Partial distribution returned.`);
  }
  if (nTrades < 15) {
    limitations.push(`Low baseline trade count (${nTrades}): resampled distributions severely understate tail risk.`);
  }
  if (isPerturbMethod && (!bars || !strategy || !baseBacktestConfig)) {
    limitations.push('Full re-simulation requires bar data, strategy definition, and backtest config; no iterations could be executed.');
  }

  return {
    method: config.method,
    seed: config.seed,
    iterationsCompleted: completed,
    baselineTrades: nTrades,
    baselineReturnPct: baselineReport.netReturnPct,
    baselineMaxDdPct: baselineReport.maxDrawdownPct,
    returnPctStats: computePercentiles(returns),
    endingEquityStats: computePercentiles(endEquities),
    maxDrawdownPctStats: computePercentiles(maxDds),
    sharpeStats: sharpes.length >= 5 ? computePercentiles(sharpes) : null,
    riskOfRuinPct: completed > 0 ? (ruinCount / completed) * 100 : 0,
    probabilityPositivePct: completed > 0 ? (posCount / completed) * 100 : 0,
    returnHistogram: buildHistogram(returns, 14, '%'),
    drawdownHistogram: buildHistogram(maxDds, 14, '%'),
    samplePaths,
    assumptions,
    limitations,
    cancelled,
    requestedIterations: isPerturbMethod ? Math.min(iterations, 120) : iterations,
  };
}

