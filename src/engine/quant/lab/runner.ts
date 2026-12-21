/**
 * MEVO Charts — Quant Research Lab Worker Runner & Cancellation Controller
 *
 * Prevents duplicate concurrent jobs, supports immediate cancellation, and falls
 * back gracefully to cooperative main-thread execution if Web Workers are unavailable.
 */

import type { Bar } from '../../../types/mevo';
import { runMonteCarloAnalysis } from './monteCarlo';
import { runStrategyOptimizer } from './optimizer';
import type { WorkerJobRequest, WorkerJobResponse } from './researchWorker';
import { runUniversalBacktest } from './simulator';
import type {
  BacktestRunConfig,
  MonteCarloConfig,
  MonteCarloReport,
  OptimizerConfig,
  OptimizerReport,
  PerformanceReport,
  StrategyDefinition,
  WalkForwardConfig,
  WalkForwardReport,
} from './types';
import { runUniversalWalkForward } from './walkForward';

export interface ProgressCallback {
  (message: string, pct: number): void;
}

class QuantJobRunner {
  private worker: Worker | null = null;
  private activeJobId: string | null = null;
  private activeReject: ((err: Error) => void) | null = null;
  private mainCancelFlag = false;

  private ensureWorker(): Worker | null {
    if (this.worker) return this.worker;
    if (typeof Worker === 'undefined') return null;
    try {
      this.worker = new Worker(new URL('./researchWorker.ts', import.meta.url), { type: 'module' });
      return this.worker;
    } catch {
      return null;
    }
  }

  public isRunning(): boolean {
    return this.activeJobId != null;
  }

  public cancelActive(): void {
    this.mainCancelFlag = true;
    if (!this.activeJobId) return;
    if (this.worker) {
      try {
        this.worker.postMessage({ jobId: this.activeJobId, kind: 'cancel' } satisfies WorkerJobRequest);
      } catch {
        // ignore
      }
    }
  }

  public terminateWorker(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    if (this.activeReject) {
      this.activeReject(new Error('Job terminated'));
      this.activeReject = null;
    }
    this.activeJobId = null;
  }

  private dispatch<T>(
    payload: Omit<Exclude<WorkerJobRequest, { kind: 'cancel' }>, 'jobId'>,
    onProgress?: ProgressCallback,
    mainFallback?: (shouldCancel: () => boolean) => T
  ): Promise<T> {
    if (this.activeJobId) {
      return Promise.reject(new Error('A research job is already running. Wait for completion or cancel it first.'));
    }

    const jobId = `ql_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    this.activeJobId = jobId;
    this.mainCancelFlag = false;

    const w = this.ensureWorker();
    if (w) {
      return new Promise<T>((resolve, reject) => {
        this.activeReject = reject;
        const onMsg = (ev: MessageEvent<WorkerJobResponse>) => {
          const d = ev.data;
          if (!d || d.jobId !== jobId) return;
          if (d.type === 'progress') {
            onProgress?.(d.message, d.pct);
          } else if (d.type === 'done') {
            cleanup();
            resolve(d.result as T);
          } else if (d.type === 'error') {
            cleanup();
            reject(new Error(d.error));
          }
        };
        const onErr = (err: ErrorEvent) => {
          cleanup();
          reject(new Error(err.message || 'Worker error'));
        };
        const cleanup = () => {
          w.removeEventListener('message', onMsg);
          w.removeEventListener('error', onErr);
          this.activeJobId = null;
          this.activeReject = null;
        };
        w.addEventListener('message', onMsg);
        w.addEventListener('error', onErr);
        w.postMessage({ ...payload, jobId } as WorkerJobRequest);
      });
    }

    // Main-thread fallback when Worker API is unavailable
    return new Promise<T>((resolve, reject) => {
      this.activeReject = reject;
      setTimeout(() => {
        try {
          if (!mainFallback) throw new Error('No fallback executor available.');
          const res = mainFallback(() => this.mainCancelFlag);
          resolve(res);
        } catch (err) {
          reject(err instanceof Error ? err : new Error('Research execution failed'));
        } finally {
          this.activeJobId = null;
          this.activeReject = null;
        }
      }, 0);
    });
  }

  public runBacktest(
    bars: Bar[],
    strategy: StrategyDefinition,
    config: BacktestRunConfig,
    onProgress?: ProgressCallback
  ): Promise<PerformanceReport> {
    return this.dispatch<PerformanceReport>(
      { kind: 'backtest', bars, strategy, config },
      onProgress,
      () => runUniversalBacktest(bars, strategy, config)
    );
  }

  public runOptimizer(
    bars: Bar[],
    strategy: StrategyDefinition,
    baseConfig: Omit<BacktestRunConfig, 'paramOverrides'>,
    optConfig: OptimizerConfig,
    onProgress?: ProgressCallback
  ): Promise<OptimizerReport> {
    return this.dispatch<OptimizerReport>(
      { kind: 'optimizer', bars, strategy, baseConfig, optConfig },
      onProgress,
      (shouldCancel) =>
        runStrategyOptimizer(bars, strategy, baseConfig, optConfig, {
          shouldCancel,
          onProgress: (p) =>
            onProgress?.(
              `${p.completed}/${p.totalHint} evals`,
              Math.min(99, Math.round((p.completed / Math.max(1, p.totalHint)) * 100))
            ),
        })
    );
  }

  public runWalkForward(
    bars: Bar[],
    strategy: StrategyDefinition,
    baseConfig: Omit<BacktestRunConfig, 'paramOverrides' | 'startIdx' | 'endIdx'>,
    wfConfig: WalkForwardConfig,
    onProgress?: ProgressCallback
  ): Promise<WalkForwardReport> {
    return this.dispatch<WalkForwardReport>(
      { kind: 'walk_forward', bars, strategy, baseConfig, wfConfig },
      onProgress,
      (shouldCancel) =>
        runUniversalWalkForward(bars, strategy, baseConfig, wfConfig, {
          shouldCancel,
          onProgress: (p) =>
            onProgress?.(
              `Fold ${p.fold}/${p.totalFolds}: ${p.stage}`,
              Math.min(99, Math.round(((p.fold - 1) / Math.max(1, p.totalFolds)) * 100))
            ),
        })
    );
  }

  public runMonteCarlo(
    baselineReport: PerformanceReport,
    mcConfig: MonteCarloConfig,
    opts?: {
      bars?: Bar[];
      strategy?: StrategyDefinition;
      baseBacktestConfig?: BacktestRunConfig;
      onProgress?: ProgressCallback;
    }
  ): Promise<MonteCarloReport> {
    return this.dispatch<MonteCarloReport>(
      {
        kind: 'monte_carlo',
        baselineReport,
        bars: opts?.bars,
        strategy: opts?.strategy,
        baseBacktestConfig: opts?.baseBacktestConfig,
        mcConfig,
      },
      opts?.onProgress,
      (shouldCancel) =>
        runMonteCarloAnalysis({
          baselineReport,
          bars: opts?.bars,
          strategy: opts?.strategy,
          baseBacktestConfig: opts?.baseBacktestConfig,
          config: mcConfig,
          hooks: {
            shouldCancel,
            onProgress: (d, t) => opts?.onProgress?.(`Monte Carlo ${d}/${t}`, Math.round((d / Math.max(1, t)) * 100)),
          },
        })
    );
  }
}

export const quantJobRunner = new QuantJobRunner();
