import { calcBB, calcEMA, calcRSI } from '../src/engine/indicators';
import { computeBarsSignature, IndicatorCache } from '../src/engine/perfCache';
import type { Bar } from '../src/types/mevo';

interface Stats {
  iterations: number;
  minMs: number;
  medianMs: number;
  meanMs: number;
  p95Ms: number;
  maxMs: number;
}

function summarize(samples: number[]): Stats {
  const sorted = [...samples].sort((a, b) => a - b);
  const n = sorted.length;
  const mid = Math.floor(n / 2);
  const medianMs = n % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  const p95Idx = Math.min(n - 1, Math.max(0, Math.ceil(n * 0.95) - 1));
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    iterations: n,
    minMs: sorted[0],
    medianMs,
    meanMs: sum / n,
    p95Ms: sorted[p95Idx],
    maxMs: sorted[n - 1],
  };
}

function fmtStats(s: Stats): string {
  return `p50=${s.medianMs.toFixed(3)}ms p95=${s.p95Ms.toFixed(3)}ms mean=${s.meanMs.toFixed(3)}ms min=${s.minMs.toFixed(3)}ms max=${s.maxMs.toFixed(3)}ms (n=${s.iterations})`;
}

function makeBenchmarkBars(count: number, seedBase = 100): Bar[] {
  const out: Bar[] = new Array(count);
  let price = 42000 + seedBase * 10;
  let state = (0x9e3779b9 ^ seedBase) >>> 0;
  const rand = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const startTs = 1700000000000;
  for (let i = 0; i < count; i++) {
    const drift = (rand() - 0.495) * 40;
    const o = price;
    const c = Math.max(100, o + drift);
    const h = Math.max(o, c) + rand() * 25;
    const l = Math.max(50, Math.min(o, c) - rand() * 25);
    const v = 50 + rand() * 500;
    const buyRatio = 0.25 + rand() * 0.5;
    const buyVol = v * buyRatio;
    const sellVol = v - buyVol;
    out[i] = {
      t: startTs + i * 60_000,
      o,
      h,
      l,
      c,
      v,
      buyVol,
      sellVol,
      delta: buyVol - sellVol,
      isClosed: true,
      volumeClass: 'ACTUAL_EXCHANGE_BASE',
      deltaProvenance: 'EXCHANGE_TAKER_BASE',
      sourceLayer: 'archive',
      hasVerifiedTakerDelta: true,
    };
    price = c;
  }
  return out;
}

function computeIndicators(bars: Bar[]) {
  const closes = bars.map((b) => b.c);
  const ema20 = calcEMA(closes, 20);
  const rsi14 = calcRSI(closes, 14);
  const bb20 = calcBB(closes, 20, 2);
  return { closes, ema20, rsi14, bb20 };
}

function measure(iterations: number, warmup: number, fn: (iter: number) => void): Stats {
  for (let w = 0; w < warmup; w++) fn(-w - 1);
  const samples: number[] = new Array(iterations);
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    fn(i);
    samples[i] = performance.now() - t0;
  }
  return summarize(samples);
}

function tryGc(): void {
  const g = globalThis as { gc?: () => void };
  if (typeof g.gc === 'function') g.gc();
}

const SCALES = [
  { bars: 1_000, iterations: 25, warmup: 5 },
  { bars: 10_000, iterations: 20, warmup: 4 },
  { bars: 50_000, iterations: 12, warmup: 3 },
  { bars: 100_000, iterations: 10, warmup: 2 },
] as const;

function runScaleBenchmark(scale: (typeof SCALES)[number]): void {
  const { bars: count, iterations, warmup } = scale;
  console.log(`\n=== INDICATOR CACHE BENCHMARK: ${count.toLocaleString()} BARS ===`);

  tryGc();
  const bars = makeBenchmarkBars(count, 1);
  const barsAlt = makeBenchmarkBars(count, 2);
  const multiBars = [
    bars,
    barsAlt,
    makeBenchmarkBars(count, 3),
    makeBenchmarkBars(count, 4),
  ];

  // 1. computeBarsSignature() execution time
  let lastSig = '';
  const sigStats = measure(iterations, warmup, () => {
    lastSig = computeBarsSignature(bars);
  });
  console.log(`1. computeBarsSignature():          ${fmtStats(sigStats)} [sig=${lastSig}]`);

  // 2. Standalone indicator calculation time (EMA20 + RSI14 + BB20)
  const indStats = measure(iterations, warmup, () => {
    computeIndicators(bars);
  });
  console.log(`2. Indicator calculation (3x):      ${fmtStats(indStats)}`);

  // 3. Cache miss and initial computation (computeBarsSignature + 3 cached series)
  const cacheMissStats = measure(iterations, warmup, (iter) => {
    const cache = new IndicatorCache(240);
    const sig = computeBarsSignature(bars);
    const chartId = `chart_miss_${iter}`;
    const closes = cache.getOrCompute(chartId, 'closes', sig, () => bars.map((b) => b.c)).value;
    const ema = cache.getOrCompute(chartId, 'ema:20', sig, () => calcEMA(closes, 20));
    const rsi = cache.getOrCompute(chartId, 'rsi:14', sig, () => calcRSI(closes, 14));
    const bb = cache.getOrCompute(chartId, 'bb:20:2', sig, () => calcBB(closes, 20, 2));
    if (ema.hit || rsi.hit || bb.hit) {
      throw new Error('Expected cold cache miss');
    }
  });
  console.log(`3. Cache miss & initial compute:    ${fmtStats(cacheMissStats)}`);

  // 4. Cache-hit retrieval (computeBarsSignature + warm lookup of 3 cached series)
  const warmCache = new IndicatorCache(240);
  const warmSig = computeBarsSignature(bars);
  const warmCloses = warmCache.getOrCompute('chart_warm', 'closes', warmSig, () => bars.map((b) => b.c)).value;
  warmCache.getOrCompute('chart_warm', 'ema:20', warmSig, () => calcEMA(warmCloses, 20));
  warmCache.getOrCompute('chart_warm', 'rsi:14', warmSig, () => calcRSI(warmCloses, 14));
  warmCache.getOrCompute('chart_warm', 'bb:20:2', warmSig, () => calcBB(warmCloses, 20, 2));

  const hitWithSigStats = measure(iterations, warmup, () => {
    const sig = computeBarsSignature(bars);
    const c = warmCache.getOrCompute('chart_warm', 'closes', sig, () => bars.map((b) => b.c));
    const e = warmCache.getOrCompute('chart_warm', 'ema:20', sig, () => calcEMA(c.value, 20));
    const r = warmCache.getOrCompute('chart_warm', 'rsi:14', sig, () => calcRSI(c.value, 14));
    const b = warmCache.getOrCompute('chart_warm', 'bb:20:2', sig, () => calcBB(c.value, 20, 2));
    if (!c.hit || !e.hit || !r.hit || !b.hit) {
      throw new Error('Expected warm cache hit');
    }
  });
  const hitLookupOnlyStats = measure(iterations, warmup, () => {
    const c = warmCache.getOrCompute('chart_warm', 'closes', warmSig, () => []);
    const e = warmCache.getOrCompute('chart_warm', 'ema:20', warmSig, () => []);
    const r = warmCache.getOrCompute('chart_warm', 'rsi:14', warmSig, () => []);
    const b = warmCache.getOrCompute('chart_warm', 'bb:20:2', warmSig, () => null);
    if (!c.hit || !e.hit || !r.hit || !b.hit) {
      throw new Error('Expected warm lookup hit');
    }
  });
  console.log(`4a. Cache-hit w/ signature check:   ${fmtStats(hitWithSigStats)}`);
  console.log(`4b. Cache-hit lookup only (known):  ${fmtStats(hitLookupOnlyStats)}`);

  // 5. Cache invalidation following historical candle mutation (mid-array close edit)
  const midIdx = Math.floor(count / 2);
  const candleMutStats = measure(iterations, warmup, (iter) => {
    const copy = bars.slice();
    copy[midIdx] = { ...copy[midIdx], c: copy[midIdx].c + 1.25 + iter * 0.01 };
    const sigAfter = computeBarsSignature(copy);
    if (sigAfter === warmSig) throw new Error('Candle mutation failed to invalidate signature');
    const c = warmCache.getOrCompute('chart_warm', `closes_mut_${iter}`, sigAfter, () => copy.map((b) => b.c));
    const e = warmCache.getOrCompute('chart_warm', `ema_mut_${iter}`, sigAfter, () => calcEMA(c.value, 20));
    if (c.hit || e.hit) throw new Error('Expected miss after candle mutation');
  });
  console.log(`5. Invalidated on candle mutation:  ${fmtStats(candleMutStats)}`);

  // 6. Cache invalidation following historical order-flow mutation (mid-array buyVol/sellVol/delta edit)
  const ofIdx = Math.floor(count / 3);
  const ofMutStats = measure(iterations, warmup, (iter) => {
    const copy = bars.slice();
    const orig = copy[ofIdx];
    const deltaShift = 10 + iter * 0.5;
    copy[ofIdx] = {
      ...orig,
      buyVol: (orig.buyVol ?? 0) + deltaShift,
      sellVol: Math.max(0, (orig.sellVol ?? 0) - deltaShift),
      delta: (orig.delta ?? 0) + deltaShift * 2,
    };
    const sigAfter = computeBarsSignature(copy);
    if (sigAfter === warmSig) throw new Error('Order-flow mutation failed to invalidate signature');
    const e = warmCache.getOrCompute('chart_warm', `of_mut_${iter}`, sigAfter, () => calcEMA(copy.map((b) => b.c), 20));
    if (e.hit) throw new Error('Expected miss after order-flow mutation');
  });
  console.log(`6. Invalidated on order-flow edit:  ${fmtStats(ofMutStats)}`);

  // 7. Multiple-chart overhead (4 charts x 3 indicators: cold pass vs warm pass vs 1-chart tick)
  const multiCache = new IndicatorCache(240);
  const multiColdStats = measure(Math.max(5, Math.floor(iterations / 2)), 2, () => {
    multiCache.clearAll();
    for (let ci = 0; ci < 4; ci++) {
      const cid = `mc_${ci}`;
      const cb = multiBars[ci];
      const sig = computeBarsSignature(cb);
      const closes = multiCache.getOrCompute(cid, 'closes', sig, () => cb.map((b) => b.c)).value;
      multiCache.getOrCompute(cid, 'ema:20', sig, () => calcEMA(closes, 20));
      multiCache.getOrCompute(cid, 'rsi:14', sig, () => calcRSI(closes, 14));
      multiCache.getOrCompute(cid, 'bb:20:2', sig, () => calcBB(closes, 20, 2));
    }
  });
  // Warm state preserved from last multiCold iteration
  const multiWarmStats = measure(iterations, warmup, () => {
    for (let ci = 0; ci < 4; ci++) {
      const cid = `mc_${ci}`;
      const cb = multiBars[ci];
      const sig = computeBarsSignature(cb);
      const closes = multiCache.getOrCompute(cid, 'closes', sig, () => cb.map((b) => b.c)).value;
      const e = multiCache.getOrCompute(cid, 'ema:20', sig, () => calcEMA(closes, 20));
      const r = multiCache.getOrCompute(cid, 'rsi:14', sig, () => calcRSI(closes, 14));
      const b = multiCache.getOrCompute(cid, 'bb:20:2', sig, () => calcBB(closes, 20, 2));
      if (!e.hit || !r.hit || !b.hit) throw new Error('Expected warm hit in 4-chart steady state');
    }
  });
  console.log(`7a. Multi-chart (4x3) cold pass:    ${fmtStats(multiColdStats)}`);
  console.log(`7b. Multi-chart (4x3) warm pass:    ${fmtStats(multiWarmStats)}`);

  // 8. Memory profiling with explicit separation
  tryGc();
  const mBase = process.memoryUsage();

  // 1-chart source candles
  const b1Mem = makeBenchmarkBars(count, 11);
  tryGc();
  const m1 = process.memoryUsage();
  const source1Mb = Math.max(0, (m1.heapUsed - mBase.heapUsed) / (1024 * 1024));

  // 4-chart source candles
  const b4Mem = [b1Mem, makeBenchmarkBars(count, 12), makeBenchmarkBars(count, 13), makeBenchmarkBars(count, 14)];
  tryGc();
  const m4 = process.memoryUsage();
  const source4Mb = Math.max(0, (m4.heapUsed - mBase.heapUsed) / (1024 * 1024));

  // 1-chart indicator series
  const ind1Mem = computeIndicators(b1Mem);
  tryGc();
  const mInd1 = process.memoryUsage();
  const ind1Mb = Math.max(0, (mInd1.heapUsed - m4.heapUsed) / (1024 * 1024));

  // 4-chart indicator series
  const ind4Mem = [
    ind1Mem,
    computeIndicators(b4Mem[1]),
    computeIndicators(b4Mem[2]),
    computeIndicators(b4Mem[3]),
  ];
  tryGc();
  const mInd4 = process.memoryUsage();
  const ind4Mb = Math.max(0, (mInd4.heapUsed - m4.heapUsed) / (1024 * 1024));

  // Cache metadata overhead
  const memCache = new IndicatorCache(240);
  for (let ci = 0; ci < 4; ci++) {
    const cid = `mem_${ci}`;
    const cb = b4Mem[ci];
    const sig = computeBarsSignature(cb);
    memCache.getOrCompute(cid, 'closes', sig, () => ind4Mem[ci].closes);
    memCache.getOrCompute(cid, 'ema:20', sig, () => ind4Mem[ci].ema20);
    memCache.getOrCompute(cid, 'rsi:14', sig, () => ind4Mem[ci].rsi14);
    memCache.getOrCompute(cid, 'bb:20:2', sig, () => ind4Mem[ci].bb20);
  }
  tryGc();
  const mCache = process.memoryUsage();
  const cacheMetaMb = Math.max(0, (mCache.heapUsed - mInd4.heapUsed) / (1024 * 1024));

  // Churn 300 distinct entries against maxEntries=240 to confirm strict bound
  const lruCache = new IndicatorCache(240);
  for (let i = 0; i < 300; i++) {
    lruCache.getOrCompute(`c_${i % 4}`, `ind_${i}`, warmSig, () => i);
  }
  const lruStats = lruCache.getStats();
  if (lruStats.entries > 240) {
    throw new Error(`LRU cache exceeded maxEntries: ${lruStats.entries} > 240`);
  }
  console.log(
    `8. Separated Memory Breakdown:      1-chart source=${source1Mb.toFixed(2)}MB, 4-chart source=${source4Mb.toFixed(2)}MB, 1-chart ind=${ind1Mb.toFixed(2)}MB, 4-chart ind=${ind4Mb.toFixed(2)}MB, cacheMeta=${cacheMetaMb.toFixed(2)}MB, rss=${(mCache.rss / (1024 * 1024)).toFixed(1)}MB, lruEntries=${lruStats.entries}/240`
  );
}

console.log('MEVO Charts — Indicator Cache Benchmark Suite');
console.log(`Runtime: Node ${process.version} | Arch: ${process.arch} | Platform: ${process.platform}`);
console.log(`GC Available: ${typeof (globalThis as { gc?: () => void }).gc === 'function' ? 'YES (--expose-gc)' : 'NO'}`);
for (const scale of SCALES) {
  runScaleBenchmark(scale);
}
