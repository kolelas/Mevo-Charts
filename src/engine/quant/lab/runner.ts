/**
 * MEVO Charts — Quant Research Lab Worker Runner & Cancellation Controller
 *
 * Prevents duplicate concurrent jobs, supports immediate cancellation, and falls
 * back gracefully to cooperative main-thread execution if Web Workers are unavailable.
 */

import type { Bar } from '../../../types/mevo';
import { runMonteCarloAnalysisAsync } from './monteCarlo';
import { runStrategyOptimizerAsync } from './optimizer';
import { type FxRatePoint, runPortfolioBacktestAsync } from './portfolio';
import type { WorkerJobRequest, WorkerJobResponse } from './researchWorker';
import { runUniversalBacktestAsync } from './simulator';
import type {
  BacktestRunConfig,
  ExecutionCostModel,
  IntrabarPolicy,
  MonteCarloConfig,
  MonteCarloReport,
  OptimizerConfig,
  OptimizerReport,
  PerformanceReport,
  PortfolioAllocation,
  PortfolioReport,
  PortfolioRiskConfig,
  ResearchJobStatus,
  StrategyDefinition,
  WalkForwardConfig,
  WalkForwardReport,
} from './types';
import { runUniversalWalkForwardAsync } from './walkForward';

export interface ProgressCallback {
  (message: string, pct: number): void;
}

export interface JobStatusCallback {
  (status: ResearchJobStatus): void;
}

const CANCEL_GRACE_MS = 8000;

class QuantJobRunner {
  private worker: Worker | null = null;
  private activeJobId: string | null = null;
  private activeStatus: ResearchJobStatus = 'idle';
  private activeStatusCb: JobStatusCallback | null = null;
  private activeReject: ((err: Error) => void) | null = null;
  private activeCleanup: (() => void) | null = null;
  private cancelTimer: ReturnType<typeof setTimeout> | null = null;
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

  private setStatus(status: ResearchJobStatus, cb?: JobStatusCallback | null): void {
    this.activeStatus = status;
    const listener = cb ?? this.activeStatusCb;
    listener?.(status);
  }

  private clearCancelTimer(): void {
    if (this.cancelTimer != null) {
      clearTimeout(this.cancelTimer);
      this.cancelTimer = null;
    }
  }

  public getStatus(): ResearchJobStatus {
    return this.activeStatus;
  }

  public isRunning(): boolean {
    return this.activeJobId != null;
  }

  public cancelActive(): void {
    if (!this.activeJobId) return;
    this.mainCancelFlag = true;
    this.setStatus('cancelling');
    if (this.worker) {
      try {
        this.worker.postMessage({ jobId: this.activeJobId, kind: 'cancel' } satisfies WorkerJobRequest);
      } catch {
        // ignore postMessage errors during shutdown
      }
      // Grace timer: allow cooperative async loops time to unwind and return partial results
      this.clearCancelTimer();
      const targetJobId = this.activeJobId;
      this.cancelTimer = setTimeout(() => {
        if (this.activeJobId !== targetJobId) return;
        const rejectFn = this.activeReject;
        const statusCb = this.activeStatusCb;
        const cleanupFn = this.activeCleanup;
        cleanupFn?.();
        if (this.worker) {
          this.worker.terminate();
          this.worker = null;
        }
        this.activeJobId = null;
        this.activeReject = null;
        this.activeCleanup = null;
        this.activeStatusCb = null;
        this.setStatus('cancelled', statusCb);
        rejectFn?.(new Error('Research job cancelled (worker terminated after grace timeout).'));
      }, CANCEL_GRACE_MS);
    }
  }

  public terminateWorker(): void {
    this.clearCancelTimer();
    const cleanupFn = this.activeCleanup;
    const rejectFn = this.activeReject;
    const statusCb = this.activeStatusCb;
    cleanupFn?.();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.activeJobId = null;
    this.activeReject = null;
    this.activeCleanup = null;
    this.activeStatusCb = null;
    this.setStatus('cancelled', statusCb);
    rejectFn?.(new Error('Job terminated'));
  }

  private dispatch<T>(
    payload: Exclude<WorkerJobRequest, { kind: 'cancel' }> extends infer U
      ? U extends { jobId: string }
        ? Omit<U, 'jobId'>
        : never
      : never,
    onProgress?: ProgressCallback,
    onStatus?: JobStatusCallback,
    mainFallback?: (shouldCancel: () => boolean) => Promise<T>
  ): Promise<T> {
    if (this.activeJobId) {
      return Promise.reject(new Error('A research job is already running. Wait for completion or cancel it first.'));
    }

    const jobId = `ql_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    this.activeJobId = jobId;
    this.activeStatusCb = onStatus ?? null;
    this.mainCancelFlag = false;
    this.setStatus('queued', onStatus);

    const w = this.ensureWorker();
    if (w) {
      return new Promise<T>((resolve, reject) => {
        let settled = false;
        const cleanup = () => {
          this.clearCancelTimer();
          w.removeEventListener('message', onMsg);
          w.removeEventListener('error', onErr);
          if (this.activeJobId === jobId) {
            this.activeJobId = null;
            this.activeReject = null;
            this.activeCleanup = null;
          }
        };
        const onMsg = (ev: MessageEvent<WorkerJobResponse>) => {
          const d = ev.data;
          if (!d || d.jobId !== jobId || this.activeJobId !== jobId || settled) return;
          if (d.type === 'status') {
            this.setStatus(d.status, onStatus);
          } else if (d.type === 'progress') {
            onProgress?.(d.message, d.pct);
          } else if (d.type === 'done') {
            settled = true;
            const statusCb = this.activeStatusCb;
            cleanup();
            this.activeStatusCb = null;
            this.setStatus(d.cancelled || this.mainCancelFlag ? 'cancelled' : 'completed', statusCb);
            resolve(d.result as T);
          } else if (d.type === 'error') {
            settled = true;
            const statusCb = this.activeStatusCb;
            cleanup();
            this.activeStatusCb = null;
            this.setStatus(this.mainCancelFlag ? 'cancelled' : 'failed', statusCb);
            reject(new Error(d.error));
          }
        };
        const onErr = (err: ErrorEvent) => {
          if (settled) return;
          settled = true;
          const statusCb = this.activeStatusCb;
          cleanup();
          this.activeStatusCb = null;
          this.setStatus('failed', statusCb);
          reject(new Error(err.message || 'Worker error'));
        };
        this.activeReject = reject;
        this.activeCleanup = cleanup;
        w.addEventListener('message', onMsg);
        w.addEventListener('error', onErr);
        try {
          w.postMessage({ ...payload, jobId } as WorkerJobRequest);
        } catch (err) {
          settled = true;
          const statusCb = this.activeStatusCb;
          cleanup();
          this.activeStatusCb = null;
          this.setStatus('failed', statusCb);
          reject(err instanceof Error ? err : new Error('Failed to post job to research worker.'));
        }
      });
    }

    // Cooperative async main-thread fallback when Worker API is unavailable
    return new Promise<T>((resolve, reject) => {
      this.activeReject = reject;
      this.activeCleanup = () => {
        this.clearCancelTimer();
      };
      setTimeout(async () => {
        if (this.mainCancelFlag) {
          const statusCb = this.activeStatusCb;
          this.activeJobId = null;
          this.activeReject = null;
          this.activeCleanup = null;
          this.activeStatusCb = null;
          this.setStatus('cancelled', statusCb);
          reject(new Error('Cancelled by user'));
          return;
        }
        this.setStatus('running', onStatus);
        try {
          if (!mainFallback) throw new Error('No fallback executor available.');
          const res = await mainFallback(() => this.mainCancelFlag);
          const statusCb = this.activeStatusCb;
          this.activeJobId = null;
          this.activeReject = null;
          this.activeCleanup = null;
          this.activeStatusCb = null;
          const wasCancelled = this.mainCancelFlag || Boolean((res as { cancelled?: boolean } | null)?.cancelled);
          this.setStatus(wasCancelled ? 'cancelled' : 'completed', statusCb);
          resolve(res);
        } catch (err) {
          const statusCb = this.activeStatusCb;
          this.activeJobId = null;
          this.activeReject = null;
          this.activeCleanup = null;
          this.activeStatusCb = null;
          this.setStatus(this.mainCancelFlag ? 'cancelled' : 'failed', statusCb);
          reject(err instanceof Error ? err : new Error('Research execution failed'));
        }
      }, 0);
    });
  }

  public runBacktest(
    bars: Bar[],
    strategy: StrategyDefinition,
    config: BacktestRunConfig,
    onProgress?: ProgressCallback,
    onStatus?: JobStatusCallback
  ): Promise<PerformanceReport> {
    return this.dispatch<PerformanceReport>(
      { kind: 'backtest', bars, strategy, config },
      onProgress,
      onStatus,
      (shouldCancel) =>
        runUniversalBacktestAsync(bars, strategy, config, undefined, {
          shouldCancel,
          onProgress: (pct, done, total) => onProgress?.(`Simulating bars ${done}/${total}…`, pct),
        })
    );
  }

  public runOptimizer(
    bars: Bar[],
    strategy: StrategyDefinition,
    baseConfig: Omit<BacktestRunConfig, 'paramOverrides'>,
    optConfig: OptimizerConfig,
    onProgress?: ProgressCallback,
    onStatus?: JobStatusCallback
  ): Promise<OptimizerReport> {
    return this.dispatch<OptimizerReport>(
      { kind: 'optimizer', bars, strategy, baseConfig, optConfig },
      onProgress,
      onStatus,
      (shouldCancel) =>
        runStrategyOptimizerAsync(bars, strategy, baseConfig, optConfig, {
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
    onProgress?: ProgressCallback,
    onStatus?: JobStatusCallback
  ): Promise<WalkForwardReport> {
    return this.dispatch<WalkForwardReport>(
      { kind: 'walk_forward', bars, strategy, baseConfig, wfConfig },
      onProgress,
      onStatus,
      (shouldCancel) =>
        runUniversalWalkForwardAsync(bars, strategy, baseConfig, wfConfig, {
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
      onStatus?: JobStatusCallback;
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
      opts?.onStatus,
      (shouldCancel) =>
        runMonteCarloAnalysisAsync({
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

  public runPortfolio(
    params: {
      allocations: PortfolioAllocation[];
      strategiesById: Record<string, StrategyDefinition>;
      barsByKey: Record<string, Bar[]>;
      startingCapital: number;
      intrabarPolicy: IntrabarPolicy;
      costModelOverrides?: Record<string, ExecutionCostModel>;
      portfolioRiskConfig?: Partial<PortfolioRiskConfig>;
      fxRatesByPair?: Record<string, FxRatePoint[]>;
    },
    onProgress?: ProgressCallback,
    onStatus?: JobStatusCallback
  ): Promise<PortfolioReport> {
    return this.dispatch<PortfolioReport>(
      { kind: 'portfolio', ...params },
      onProgress,
      onStatus,
      (shouldCancel) =>
        runPortfolioBacktestAsync(params, {
          shouldCancel,
          onProgress: (msg, pct) => onProgress?.(msg, pct),
        })
    );
  }
}

export const quantJobRunner = new QuantJobRunner();
