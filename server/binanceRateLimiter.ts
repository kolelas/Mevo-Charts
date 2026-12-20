export type BinanceHostKey = 'spot' | 'usdm' | 'coinm' | 'vision';

interface HostBucketState {
  activeCount: number;
  maxConcurrency: number;
  backoffUntilMs: number;
  banUntilMs: number;
  usedWeight1m: number;
  lastWeightUpdatedMs: number;
  lastNote: string | null;
}

export interface RateLimitError extends Error {
  status: number;
  retryAfterMs?: number;
  isIpBan?: boolean;
}

function makeRateError(message: string, status: number, retryAfterMs?: number, isIpBan = false): RateLimitError {
  const err = new Error(message) as RateLimitError;
  err.status = status;
  err.retryAfterMs = retryAfterMs;
  err.isIpBan = isIpBan;
  return err;
}

export class BinanceRateLimiter {
  private states: Record<BinanceHostKey, HostBucketState> = {
    spot: { activeCount: 0, maxConcurrency: 3, backoffUntilMs: 0, banUntilMs: 0, usedWeight1m: 0, lastWeightUpdatedMs: 0, lastNote: null },
    usdm: { activeCount: 0, maxConcurrency: 3, backoffUntilMs: 0, banUntilMs: 0, usedWeight1m: 0, lastWeightUpdatedMs: 0, lastNote: null },
    coinm: { activeCount: 0, maxConcurrency: 3, backoffUntilMs: 0, banUntilMs: 0, usedWeight1m: 0, lastWeightUpdatedMs: 0, lastNote: null },
    vision: { activeCount: 0, maxConcurrency: 2, backoffUntilMs: 0, banUntilMs: 0, usedWeight1m: 0, lastWeightUpdatedMs: 0, lastNote: null },
  };

  private queues: Record<BinanceHostKey, Array<() => void>> = {
    spot: [],
    usdm: [],
    coinm: [],
    vision: [],
  };

  getHostState(host: BinanceHostKey): Readonly<HostBucketState> {
    return this.states[host];
  }

  getQueueLength(host: BinanceHostKey): number {
    return this.queues[host].length;
  }

  private async waitSlot(host: BinanceHostKey, signal?: AbortSignal): Promise<() => void> {
    const state = this.states[host];
    const now = Date.now();

    if (signal?.aborted) {
      throw new Error('Request aborted by caller');
    }

    if (state.banUntilMs > now) {
      const waitSec = Math.ceil((state.banUntilMs - now) / 1000);
      throw makeRateError(
        `Binance ${host} IP ban circuit breaker active (${waitSec}s remaining). Requests halted.`,
        418,
        state.banUntilMs - now,
        true
      );
    }

    if (state.backoffUntilMs > now) {
      const delay = state.backoffUntilMs - now;
      await sleepAbortable(delay, signal);
    }

    // Soft weight throttle if Binance reported >= 85% weight consumption within current minute
    const softCap = host === 'spot' ? 5000 : 2000;
    if (Date.now() - state.lastWeightUpdatedMs < 60_000 && state.usedWeight1m >= softCap) {
      state.lastNote = `Throttled near weight threshold (${state.usedWeight1m})`;
      await sleepAbortable(1200, signal);
    }

    while (state.activeCount >= state.maxConcurrency) {
      await new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
          reject(new Error('Request aborted by caller'));
          return;
        }
        const hostQueue = this.queues[host];
        const grant = () => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        };
        const onAbort = () => {
          const idx = hostQueue.indexOf(grant);
          if (idx !== -1) hostQueue.splice(idx, 1);
          reject(new Error('Request aborted by caller'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        hostQueue.push(grant);
      });
      if (signal?.aborted) {
        throw new Error('Request aborted by caller');
      }
    }

    state.activeCount++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.releaseSlot(host);
    };
  }

  private releaseSlot(host: BinanceHostKey): void {
    const state = this.states[host];
    state.activeCount = Math.max(0, state.activeCount - 1);
    const next = this.queues[host].shift();
    if (next) next();
  }

  /**
   * Executes a fetch with centralized rate-limit governance:
   * - Independent concurrency queues per host
   * - Respects x-mbx-used-weight-* headers
   * - Handles HTTP 429 with Retry-After / exponential backoff + jitter
   * - Handles HTTP 418 by opening an IP-ban circuit breaker immediately
   */
  async fetchWithGovernance(
    host: BinanceHostKey,
    url: string,
    options: {
      timeoutMs?: number;
      maxRetries?: number;
      signal?: AbortSignal;
      fetchImpl?: typeof fetch;
    } = {}
  ): Promise<{ response: Response; note: string | null }> {
    const timeoutMs = options.timeoutMs ?? 12_000;
    const maxRetries = options.maxRetries ?? 3;
    const fetchFn = options.fetchImpl ?? fetch;
    const state = this.states[host];

    let attempt = 0;
    while (true) {
      if (options.signal?.aborted) {
        throw new Error('Request aborted by caller');
      }
      const release = await this.waitSlot(host, options.signal);
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      const onOuterAbort = () => ctrl.abort();
      options.signal?.addEventListener('abort', onOuterAbort, { once: true });

      try {
        const response = await fetchFn(url, { signal: ctrl.signal });
        const weightHeader =
          response.headers.get('x-mbx-used-weight-1m') ||
          response.headers.get('x-mbx-used-weight');
        if (weightHeader && Number.isFinite(Number(weightHeader))) {
          state.usedWeight1m = Number(weightHeader);
          state.lastWeightUpdatedMs = Date.now();
        }

        if (response.status === 418) {
          const retryAfter = parseRetryAfterMs(response.headers.get('retry-after'), 120_000);
          state.banUntilMs = Date.now() + retryAfter;
          state.lastNote = `HTTP 418 IP ban circuit breaker open for ${Math.ceil(retryAfter / 1000)}s`;
          throw makeRateError(state.lastNote, 418, retryAfter, true);
        }

        if (response.status === 429) {
          const retryAfter = parseRetryAfterMs(
            response.headers.get('retry-after'),
            Math.min(30_000, 1000 * Math.pow(2, attempt) + Math.floor(Math.random() * 450))
          );
          state.backoffUntilMs = Math.max(state.backoffUntilMs, Date.now() + retryAfter);
          state.lastNote = `HTTP 429 backoff ${Math.ceil(retryAfter / 1000)}s (attempt ${attempt + 1}/${maxRetries})`;
          if (attempt >= maxRetries) {
            throw makeRateError(
              `Binance ${host} rate limit (429) persisted after ${maxRetries} retries`,
              429,
              retryAfter
            );
          }
          attempt++;
          continue;
        }

        if (response.status >= 500 && attempt < maxRetries) {
          const backoff = 600 * Math.pow(2, attempt) + Math.floor(Math.random() * 250);
          state.backoffUntilMs = Math.max(state.backoffUntilMs, Date.now() + backoff);
          attempt++;
          continue;
        }

        const note = state.lastNote;
        state.lastNote = null;
        return { response, note };
      } catch (err) {
        if ((err as RateLimitError)?.isIpBan || (err as RateLimitError)?.status === 429) {
          throw err;
        }
        if (options.signal?.aborted) {
          throw new Error('Request aborted by caller');
        }
        if (attempt < maxRetries) {
          const backoff = 500 * Math.pow(2, attempt);
          await sleepAbortable(backoff, options.signal);
          attempt++;
          continue;
        }
        throw err;
      } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', onOuterAbort);
        release();
      }
    }
  }
}

export function parseRetryAfterMs(headerVal: string | null, fallbackMs: number): number {
  if (!headerVal) return fallbackMs;
  const num = Number(headerVal);
  if (Number.isFinite(num) && num >= 0) {
    return Math.max(500, Math.min(300_000, num * 1000));
  }
  const dateMs = Date.parse(headerVal);
  if (Number.isFinite(dateMs)) {
    return Math.max(500, Math.min(300_000, dateMs - Date.now()));
  }
  return fallbackMs;
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export const sharedRateLimiter = new BinanceRateLimiter();
