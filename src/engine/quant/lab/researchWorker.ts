/**
 * MEVO Charts — Dedicated Background Web Worker for Quant Research Lab
 *
 * Executes heavy backtests, multi-method optimizations, walk-forward validation,
 * and Monte Carlo simulations off the main UI thread with progress reporting
 * and cooperative cancellation flags.
 */

import type { Bar } from '../../../types/mevo';
import { runMonteCarloAnalysisAsync } from './monteCarlo';
import { runStrategyOptimizerAsync } from './optimizer';
import { runUniversalBacktest } from './simulator';
import type {
  BacktestRunConfig,
  MonteCarloConfig,
  OptimizerConfig,
  PerformanceReport,
  ResearchJobStatus,
  StrategyDefinition,
  WalkForwardConfig,
} from './types';
import { runUniversalWalkForwardAsync } from './walkForward';

export type WorkerJobRequest =
  | {
      jobId: string;
      kind: 'backtest';
      bars: Bar[];
      strategy: StrategyDefinition;
      config: BacktestRunConfig;
    }
  | {
      jobId: string;
      kind: 'optimizer';
      bars: Bar[];
      strategy: StrategyDefinition;
      baseConfig: Omit<BacktestRunConfig, 'paramOverrides'>;
      optConfig: OptimizerConfig;
    }
  | {
      jobId: string;
      kind: 'walk_forward';
      bars: Bar[];
      strategy: StrategyDefinition;
      baseConfig: Omit<BacktestRunConfig, 'paramOverrides' | 'startIdx' | 'endIdx'>;
      wfConfig: WalkForwardConfig;
    }
  | {
      jobId: string;
      kind: 'monte_carlo';
      baselineReport: PerformanceReport;
      bars?: Bar[];
      strategy?: StrategyDefinition;
      baseBacktestConfig?: BacktestRunConfig;
      mcConfig: MonteCarloConfig;
    }
  | {
      jobId: string;
      kind: 'cancel';
    };

export type WorkerJobResponse =
  | { jobId: string; type: 'status'; status: ResearchJobStatus }
  | { jobId: string; type: 'progress'; message: string; pct: number }
  | { jobId: string; type: 'done'; result: unknown; cancelled?: boolean }
  | { jobId: string; type: 'error'; error: string };

const cancelledJobs = new Set<string>();

self.onmessage = async (ev: MessageEvent<WorkerJobRequest>) => {
  const msg = ev.data;
  if (!msg) return;
  if (msg.kind === 'cancel') {
    cancelledJobs.add(msg.jobId);
    self.postMessage({ jobId: msg.jobId, type: 'status', status: 'cancelling' } satisfies WorkerJobResponse);
    return;
  }

  const isCancelled = () => cancelledJobs.has(msg.jobId);
  self.postMessage({ jobId: msg.jobId, type: 'status', status: 'running' } satisfies WorkerJobResponse);
  try {
    if (msg.kind === 'backtest') {
      self.postMessage({ jobId: msg.jobId, type: 'progress', message: 'Running causal backtest…', pct: 20 } satisfies WorkerJobResponse);
      // Yield once so queued cancel messages arriving before execution take effect
      await new Promise<void>((r) => setTimeout(r, 0));
      if (isCancelled()) {
        self.postMessage({ jobId: msg.jobId, type: 'status', status: 'cancelled' } satisfies WorkerJobResponse);
        self.postMessage({ jobId: msg.jobId, type: 'error', error: 'Cancelled by user' } satisfies WorkerJobResponse);
        return;
      }
      const result = runUniversalBacktest(msg.bars, msg.strategy, msg.config);
      if (isCancelled()) {
        self.postMessage({ jobId: msg.jobId, type: 'status', status: 'cancelled' } satisfies WorkerJobResponse);
        self.postMessage({ jobId: msg.jobId, type: 'done', result, cancelled: true } satisfies WorkerJobResponse);
        return;
      }
      self.postMessage({ jobId: msg.jobId, type: 'status', status: 'completed' } satisfies WorkerJobResponse);
      self.postMessage({ jobId: msg.jobId, type: 'done', result, cancelled: false } satisfies WorkerJobResponse);
    } else if (msg.kind === 'optimizer') {
      const result = await runStrategyOptimizerAsync(msg.bars, msg.strategy, msg.baseConfig, msg.optConfig, {
        shouldCancel: isCancelled,
        onProgress: (p) => {
          const pct = Math.min(99, Math.round((p.completed / Math.max(1, p.totalHint)) * 100));
          self.postMessage({
            jobId: msg.jobId,
            type: 'progress',
            message: `${p.completed}/${p.totalHint} evals · best ${Number.isFinite(p.bestScore) ? p.bestScore.toFixed(2) : '—'}`,
            pct,
          } satisfies WorkerJobResponse);
        },
      });
      const wasCancelled = Boolean(result.cancelled || isCancelled());
      self.postMessage({ jobId: msg.jobId, type: 'status', status: wasCancelled ? 'cancelled' : 'completed' } satisfies WorkerJobResponse);
      self.postMessage({ jobId: msg.jobId, type: 'done', result, cancelled: wasCancelled } satisfies WorkerJobResponse);
    } else if (msg.kind === 'walk_forward') {
      const result = await runUniversalWalkForwardAsync(msg.bars, msg.strategy, msg.baseConfig, msg.wfConfig, {
        shouldCancel: isCancelled,
        onProgress: (p) => {
          const pct = Math.min(99, Math.round(((p.fold - 1) / Math.max(1, p.totalFolds)) * 100));
          self.postMessage({
            jobId: msg.jobId,
            type: 'progress',
            message: `Fold ${p.fold}/${p.totalFolds}: ${p.stage}`,
            pct,
          } satisfies WorkerJobResponse);
        },
      });
      const wasCancelled = isCancelled();
      self.postMessage({ jobId: msg.jobId, type: 'status', status: wasCancelled ? 'cancelled' : 'completed' } satisfies WorkerJobResponse);
      self.postMessage({ jobId: msg.jobId, type: 'done', result, cancelled: wasCancelled } satisfies WorkerJobResponse);
    } else if (msg.kind === 'monte_carlo') {
      const result = await runMonteCarloAnalysisAsync({
        baselineReport: msg.baselineReport,
        bars: msg.bars,
        strategy: msg.strategy,
        baseBacktestConfig: msg.baseBacktestConfig,
        config: msg.mcConfig,
        hooks: {
          shouldCancel: isCancelled,
          onProgress: (done, total) => {
            const pct = Math.min(99, Math.round((done / Math.max(1, total)) * 100));
            self.postMessage({
              jobId: msg.jobId,
              type: 'progress',
              message: `Monte Carlo ${done}/${total}`,
              pct,
            } satisfies WorkerJobResponse);
          },
        },
      });
      const wasCancelled = isCancelled();
      self.postMessage({ jobId: msg.jobId, type: 'status', status: wasCancelled ? 'cancelled' : 'completed' } satisfies WorkerJobResponse);
      self.postMessage({ jobId: msg.jobId, type: 'done', result, cancelled: wasCancelled } satisfies WorkerJobResponse);
    }
  } catch (err) {
    self.postMessage({ jobId: msg.jobId, type: 'status', status: 'failed' } satisfies WorkerJobResponse);
    self.postMessage({
      jobId: msg.jobId,
      type: 'error',
      error: err instanceof Error ? err.message : 'Research worker execution failed',
    } satisfies WorkerJobResponse);
  } finally {
    cancelledJobs.delete(msg.jobId);
  }
};
