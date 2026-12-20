import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  calcATR,
  calcEMA,
  calcSessionVWAP,
  calcSMA,
  calcTpoMarketProfile,
  calcVolumeProfile,
} from '../src/engine/indicators';
import {
  auditMarketDataIntegrity,
  identifyMarketSession,
} from '../src/engine/quant/marketIntelligence';
import {
  calcGaussianKernelSmooth,
  classifyMarketClusters,
  computeQuantStats,
  detectKernelPatterns,
} from '../src/engine/quant/mathAndMl';
import { runWalkForwardResearchBacktest } from '../src/engine/quant/strategyResearch';
import { analyzeMarketStructure } from '../src/engine/quant/structure';
import type { Bar } from '../src/types/mevo';

function makeBar(t: number, o: number, h: number, l: number, c: number, v: number): Bar {
  return {
    t,
    closeTime: t + 3_599_999,
    o,
    h,
    l,
    c,
    v,
    quoteAssetVolume: v * c,
    numberOfTrades: Math.max(1, Math.round(v)),
    takerBuyBaseVolume: v * 0.5,
    takerBuyQuoteVolume: v * 0.5 * c,
    buyVol: v * 0.5,
    sellVol: v * 0.5,
    delta: 0,
    isClosed: true,
    timestampUnit: 'ms',
    marketType: 'spot',
  };
}

// Canonical 12-bar Reference Benchmark Dataset documented in docs/QUANT_BENCHMARKS_AND_METHODOLOGY.md
const BENCHMARK_12: Bar[] = [
  makeBar(Date.UTC(2025, 0, 2, 0, 0, 0), 99, 101, 98, 100, 10),
  makeBar(Date.UTC(2025, 0, 2, 1, 0, 0), 100, 103, 99, 102, 20),
  makeBar(Date.UTC(2025, 0, 2, 2, 0, 0), 102, 105, 101, 104, 30),
  makeBar(Date.UTC(2025, 0, 2, 3, 0, 0), 104, 105, 102, 103, 15),
  makeBar(Date.UTC(2025, 0, 2, 4, 0, 0), 103, 106, 102, 105, 25),
  makeBar(Date.UTC(2025, 0, 2, 5, 0, 0), 105, 108, 104, 107, 35),
  makeBar(Date.UTC(2025, 0, 2, 6, 0, 0), 107, 108, 105, 106, 20),
  makeBar(Date.UTC(2025, 0, 2, 7, 0, 0), 106, 109, 105, 108, 30),
  makeBar(Date.UTC(2025, 0, 2, 8, 0, 0), 108, 111, 107, 110, 40),
  makeBar(Date.UTC(2025, 0, 2, 9, 0, 0), 110, 111, 108, 109, 25),
  makeBar(Date.UTC(2025, 0, 3, 0, 0, 0), 109, 112, 108, 111, 50),
  makeBar(Date.UTC(2025, 0, 3, 1, 0, 0), 111, 114, 110, 113, 60),
];

describe('Module 1: DST-Aware Market Sessions & Data Integrity Audit', () => {
  it('distinguishes NY EST/London GMT (winter) vs NY EDT/London BST (summer) and overlap windows', () => {
    // Jan 15 2025 14:30 UTC -> NY 09:30 EST (UTC-5), London 14:30 GMT (UTC+0) => LDN_NY_OVERLAP
    const winter = identifyMarketSession(Date.UTC(2025, 0, 15, 14, 30, 0));
    assert.equal(winter.isNewYorkDst, false);
    assert.equal(winter.isLondonDst, false);
    assert.equal(winter.newYorkLocalHour, 9);
    assert.equal(winter.londonLocalHour, 14);
    assert.equal(winter.primarySession, 'LDN_NY_OVERLAP');

    // Jul 15 2025 14:30 UTC -> NY 10:30 EDT (UTC-4), London 15:30 BST (UTC+1) => LDN_NY_OVERLAP
    const summer = identifyMarketSession(Date.UTC(2025, 6, 15, 14, 30, 0));
    assert.equal(summer.isNewYorkDst, true);
    assert.equal(summer.isLondonDst, true);
    assert.equal(summer.newYorkLocalHour, 10);
    assert.equal(summer.londonLocalHour, 15);
    assert.equal(summer.primarySession, 'LDN_NY_OVERLAP');

    // Tokyo open: 02:00 UTC => Tokyo 11:00 JST
    const tokyo = identifyMarketSession(Date.UTC(2025, 0, 15, 2, 0, 0));
    assert.equal(tokyo.primarySession, 'ASIA_TOKYO');
    assert.equal(tokyo.tokyoLocalHour, 11);
  });

  it('detects missing bar gaps, duplicate timestamps, and classifies volume provenance', () => {
    const base = Date.UTC(2025, 0, 2, 0, 0, 0);
    const series: Bar[] = [
      makeBar(base, 100, 101, 99, 100, 10),
      makeBar(base + 3_600_000, 100, 102, 99, 101, 12),
      makeBar(base + 3_600_000, 101, 102, 100, 101.5, 8), // duplicate timestamp
      makeBar(base + 4 * 3_600_000, 101.5, 103, 101, 102.5, 15), // skips hours 2 and 3 (2 missing bars)
    ];

    const spotAudit = auditMarketDataIntegrity(series, '1h', 'spot');
    assert.equal(spotAudit.duplicateTimestamps, 1);
    assert.equal(spotAudit.totalMissingBars, 2);
    assert.equal(spotAudit.gapIntervals.length, 1);
    assert.equal(spotAudit.volumeClass, 'ACTUAL_EXCHANGE_BASE');

    assert.equal(auditMarketDataIntegrity(series, '1h', 'coinm').volumeClass, 'ACTUAL_EXCHANGE_CONTRACT');
    assert.equal(auditMarketDataIntegrity(series, '1h', 'synthetic').volumeClass, 'SYNTHETIC_DEMO');
  });
});

describe('Module 3: CME TPO Market Profile & Auction Market Theory', () => {
  it('computes Initial Balance, upward Range Extension, Single Prints, and IMBALANCED_TREND_UP', () => {
    const start = Date.UTC(2025, 0, 2, 0, 0, 0);
    // 10 x 30-min bars (5 hours): first two form IB [100..104], then trend steadily up to 118
    const bars: Bar[] = [
      makeBar(start + 0 * 1_800_000, 100, 103, 100, 102, 100),
      makeBar(start + 1 * 1_800_000, 102, 104, 101, 103, 100),
      makeBar(start + 2 * 1_800_000, 103, 106, 103, 105, 100),
      makeBar(start + 3 * 1_800_000, 105, 109, 105, 108, 100),
      makeBar(start + 4 * 1_800_000, 108, 112, 108, 111, 100),
      makeBar(start + 5 * 1_800_000, 111, 114, 111, 113, 100),
      makeBar(start + 6 * 1_800_000, 113, 116, 113, 115, 100),
      makeBar(start + 7 * 1_800_000, 115, 118, 115, 117, 100),
    ];

    const tpo = calcTpoMarketProfile(bars, 24);
    assert.ok(tpo);
    assert.equal(tpo.ibLow, 100);
    assert.equal(tpo.ibHigh, 104);
    assert.equal(tpo.rangeExtension, 'UP');
    assert.equal(tpo.amtState, 'IMBALANCED_TREND_UP');
    assert.ok(tpo.singlePrintCount > 0);
    assert.ok(tpo.tpoVah >= tpo.tpoPoc && tpo.tpoPoc >= tpo.tpoVal);
  });
});

describe('Module 6 & 5: NBER Kernel Pattern Recognition, Clustering, and Strategy Sweeps', () => {
  it('detects Nadaraya-Watson kernel Double Bottom and classifies clusters with valid Brier score', () => {
    const start = Date.UTC(2025, 0, 2, 0, 0, 0);
    // Construct clear symmetric W (Double Bottom) pattern over 45 bars
    const path = [
      115, 113, 111, 109, 107, 105, 103, 101, 100, 101, 103, 105, 107, 109, 110, 109, 107, 105, 103, 101,
      100.2, 101, 103, 105, 107, 109, 111, 113, 115, 116,
    ];
    const bars: Bar[] = path.map((p, i) => makeBar(start + i * 3_600_000, p - 0.3, p + 0.6, p - 0.6, p, 50));

    const smooth = calcGaussianKernelSmooth(bars.map((b) => b.c), 2.0);
    assert.equal(smooth.length, bars.length);
    assert.ok(smooth.every((v) => Number.isFinite(v)));

    const patterns = detectKernelPatterns(bars, 2.0);
    assert.ok(patterns.some((p) => p.pattern === 'DOUBLE_BOTTOM'));

    const cluster = classifyMarketClusters(bars, 10);
    assert.ok(['QUIET_MEAN_REVERTING', 'TRENDING_EXPANSION', 'HIGH_VOL_CHOP'].includes(cluster.currentCluster));
    assert.ok(cluster.directionalBrierScore != null && cluster.directionalBrierScore >= 0 && cluster.directionalBrierScore <= 1);
  });

  it('produces 4-point OOS parameterSweep and disjoint regimeComparison in Walk-Forward backtest', () => {
    const start = Date.UTC(2025, 0, 1, 0, 0, 0);
    const bars: Bar[] = [];
    let px = 100;
    for (let i = 0; i < 180; i++) {
      // Mix trending segments and oscillating segments
      const delta = i % 40 < 24 ? 0.55 : Math.sin(i * 0.9) * 1.1;
      const o = px;
      const c = Math.max(10, o + delta);
      bars.push(makeBar(start + i * 3_600_000, o, Math.max(o, c) + 0.8, Math.min(o, c) - 0.8, c, 100));
      px = c;
    }

    const wf = runWalkForwardResearchBacktest(bars);
    assert.ok(wf);
    assert.equal(wf.parameterSweep?.length, 4);
    assert.ok(wf.regimeComparison);
    assert.equal(
      wf.regimeComparison.trendingExpansion.trades + wf.regimeComparison.rangingCompression.trades,
      wf.outOfSample.trades
    );
  });
});

describe('Module 8: Canonical 12-Bar Benchmark Verification & 10,000-Bar Scale Test', () => {
  it('matches documented 12-bar SMA, EMA, Wilder ATR, and UTC-reset Session VWAP within 1e-9', () => {
    const closes = BENCHMARK_12.map((b) => b.c);

    const sma3 = calcSMA(closes, 3);
    assert.equal(sma3[0], null);
    assert.equal(sma3[1], null);
    assert.ok(Math.abs((sma3[2] ?? 0) - 102) < 1e-9);
    assert.ok(Math.abs((sma3[3] ?? 0) - 103) < 1e-9);
    assert.ok(Math.abs((sma3[4] ?? 0) - 104) < 1e-9);
    assert.ok(Math.abs((sma3[11] ?? 0) - 111) < 1e-9);

    const ema3 = calcEMA(closes, 3);
    assert.ok(Math.abs((ema3[2] ?? 0) - 102) < 1e-9);
    assert.ok(Math.abs((ema3[3] ?? 0) - 102.5) < 1e-9);
    assert.ok(Math.abs((ema3[4] ?? 0) - 103.75) < 1e-9);
    assert.ok(Math.abs((ema3[5] ?? 0) - 105.375) < 1e-9);
    assert.ok(Math.abs((ema3[11] ?? 0) - 111.427734375) < 1e-9);

    const atr3 = calcATR(BENCHMARK_12, 3);
    assert.ok(Math.abs((atr3[2] ?? 0) - 11 / 3) < 1e-9);
    assert.ok(Math.abs((atr3[3] ?? 0) - 31 / 9) < 1e-9);
    assert.ok(Math.abs((atr3[4] ?? 0) - 98 / 27) < 1e-9);

    const vwapRes = calcSessionVWAP(BENCHMARK_12);
    // Bar 10 is 2025-01-03T00:00Z -> must reset to TP[10] = 331/3
    assert.ok(Math.abs(vwapRes.vwap[10] - 331 / 3) < 1e-9);
    // Bar 11 = 3677 / 33
    assert.ok(Math.abs(vwapRes.vwap[11] - 3677 / 33) < 1e-9);
  });

  it('processes 10,000 OHLCV bars cleanly within performance budget (< 1000 ms)', () => {
    const start = Date.UTC(2024, 0, 1, 0, 0, 0);
    const largeBars: Bar[] = new Array(10_000);
    let p = 42_000;
    for (let i = 0; i < 10_000; i++) {
      const o = p;
      const step = Math.sin(i * 0.05) * 45 + (i % 7 === 0 ? 25 : -10);
      const c = Math.max(100, o + step);
      largeBars[i] = makeBar(start + i * 300_000, o, Math.max(o, c) + 30, Math.min(o, c) - 30, c, 25 + (i % 50));
      p = c;
    }

    const t0 = performance.now();
    const closes = largeBars.map((b) => b.c);
    const ema = calcEMA(closes, 20);
    const atr = calcATR(largeBars, 14);
    const vwap = calcSessionVWAP(largeBars);
    const vp = calcVolumeProfile(largeBars, 24, 0.7);
    const tpo = calcTpoMarketProfile(largeBars, 24);
    const ms = analyzeMarketStructure(largeBars, 3);
    const stats = computeQuantStats(largeBars);
    const elapsedMs = performance.now() - t0;

    assert.equal(ema.length, 10_000);
    assert.equal(atr.length, 10_000);
    assert.equal(vwap.vwap.length, 10_000);
    assert.ok(vp && Number.isFinite(vp.poc));
    assert.ok(tpo && Number.isFinite(tpo.tpoPoc));
    assert.ok(ms.swings.length > 0);
    assert.equal(stats.sampleSize, 10_000);
    assert.ok(stats.mlClustering && Number.isFinite(stats.mlClustering.directionalBrierScore));
    assert.ok(elapsedMs < 1000, `Expected 10k-bar analytics < 1000ms, took ${elapsedMs.toFixed(1)}ms`);
  });
});
