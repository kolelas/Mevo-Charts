import test from 'node:test';
import assert from 'node:assert/strict';

import type { Bar, ChartConfig } from '../src/types/mevo';
import {
  calcATR,
  calcDonchian,
  calcEMA,
  calcKAMA,
  calcRSI,
  calcSessionVWAP,
  calcSMA,
} from '../src/engine/indicators';
import { analyzeMarketStructure } from '../src/engine/quant/structure';
import { computeQuantStats } from '../src/engine/quant/mathAndMl';
import { runWalkForwardResearchBacktest, verifyNoRepainting } from '../src/engine/quant/strategyResearch';
import { runQuantAnalysis } from '../src/engine/quant/agents';

function buildDeterministicTrendBars(count = 160): Bar[] {
  const start = Date.UTC(2025, 0, 1, 0, 0);
  const bars: Bar[] = [];
  let px = 100;
  for (let i = 0; i < count; i++) {
    // Oscillating wave with clear swing highs/lows and directional drift
    const wave = Math.sin(i * 0.42) * 3.5 + (i > 60 ? (i - 60) * 0.25 : -i * 0.08);
    const o = px;
    const c = Math.max(20, 100 + wave);
    const h = Math.max(o, c) + 0.9;
    const l = Math.min(o, c) - 0.9;
    const v = 1000 + (i % 7) * 180;
    const buyVol = c >= o ? v * 0.65 : v * 0.35;
    bars.push({
      t: start + i * 3_600_000,
      openTime: start + i * 3_600_000,
      closeTime: start + (i + 1) * 3_600_000 - 1,
      o,
      h,
      l,
      c,
      v,
      buyVol,
      sellVol: v - buyVol,
      delta: buyVol - (v - buyVol),
      baseAssetVolume: v,
      quoteAssetVolume: c * v,
      numberOfTrades: 120,
      takerBuyBaseVolume: buyVol,
      marketType: 'spot',
      isClosed: true,
      sourceLayer: 'rest',
    });
    px = c;
  }
  return bars;
}

test('Anti-repainting verification: causal indicators produce bit-for-bit identical history when future bars arrive', () => {
  const bars = buildDeterministicTrendBars(140);

  const checks: Array<[string, (subset: Bar[]) => (number | null)[]]> = [
    ['EMA(20)', (s) => calcEMA(s.map((b) => b.c), 20)],
    ['SMA(20)', (s) => calcSMA(s.map((b) => b.c), 20)],
    ['ATR(14)', (s) => calcATR(s, 14)],
    ['RSI(14)', (s) => calcRSI(s.map((b) => b.c), 14)],
    ['Donchian(20)', (s) => calcDonchian(s, 20).upper],
    ['KAMA(10)', (s) => calcKAMA(s.map((b) => b.c), 10)],
    ['SessionVWAP', (s) => calcSessionVWAP(s).vwap],
  ];

  for (const [name, fn] of checks) {
    const res = verifyNoRepainting(bars, fn, 20, 1e-12);
    assert.equal(res.passed, true, `${name} failed anti-repainting check (maxDiff=${res.maxDiff})`);
    assert.ok(res.checkedCount > 80);
  }
});

test('Causal Market Structure detects confirmed swings, BOS/CHoCH, and FVGs without future leak', () => {
  const bars = buildDeterministicTrendBars(140);
  const full = analyzeMarketStructure(bars, 3);
  assert.ok(full.swings.length >= 6);
  assert.ok(full.events.some((e) => e.type === 'BOS' || e.type === 'CHoCH'));
  assert.notEqual(full.regime, 'INSUFFICIENT_DATA');

  // Verify no swing pivot falls within the unconfirmed right-hand `pivotRadius` trailing window
  const closedEnd = bars.length;
  for (const sw of full.swings) {
    assert.ok(sw.index < closedEnd - 3, `Swing ${sw.index} leaked unconfirmed right-side bars`);
  }

  // Causal stability: events confirmed at or before prefix - pivotRadius*2 remain valid
  const prefix = analyzeMarketStructure(bars.slice(0, 110), 3);
  const earlyEventsPrefix = prefix.events.filter((e) => e.index < 100);
  const earlyEventsFull = full.events.filter((e) => e.index < 100);
  assert.deepEqual(
    earlyEventsPrefix.map((e) => `${e.index}:${e.type}:${e.direction}`),
    earlyEventsFull.map((e) => `${e.index}:${e.type}:${e.direction}`)
  );
});

test('Quantitative Statistics computes reproducible moments, OLS fit, volatility estimators & Beta posterior', () => {
  const bars = buildDeterministicTrendBars(120);
  const stats = computeQuantStats(bars);

  assert.equal(stats.sampleSize, 120);
  assert.ok(stats.twoSidedPValue != null && stats.twoSidedPValue >= 0 && stats.twoSidedPValue <= 1);
  assert.ok(stats.linearRSquared != null && stats.linearRSquared >= 0 && stats.linearRSquared <= 1);
  assert.ok(stats.ewmaVolPct != null && stats.ewmaVolPct > 0);
  assert.ok(stats.parkinsonVolPct != null && stats.parkinsonVolPct > 0);
  assert.ok(stats.bayesianBullPosterior != null && stats.bayesianBullPosterior > 0 && stats.bayesianBullPosterior < 1);
});

test('Walk-forward TimeSeriesSplit backtest enforces chronological OOS folds and transaction costs', () => {
  const bars = buildDeterministicTrendBars(180);

  const zeroCost = runWalkForwardResearchBacktest(bars, {
    commissionBpsPerSide: 0,
    slippageBpsPerSide: 0,
    spreadBps: 0,
  });
  const withFriction = runWalkForwardResearchBacktest(bars, {
    commissionBpsPerSide: 10,
    slippageBpsPerSide: 5,
    spreadBps: 4,
  });

  assert.ok(zeroCost !== null && withFriction !== null);
  assert.equal(withFriction.hasLookaheadBias, false);
  assert.equal(withFriction.assumptions.executionTiming, 'next-bar-open');
  assert.ok(withFriction.walkForwardWindows.length >= 2);

  for (const w of withFriction.walkForwardWindows) {
    assert.ok(w.trainRange[1] < w.testRange[0], `Fold ${w.fold} overlapped train and test windows!`);
  }

  // Transaction costs must never inflate total return compared to zero-cost execution on identical signals
  if (withFriction.outOfSample.trades > 0) {
    assert.ok(withFriction.outOfSample.totalReturnPct <= zeroCost.outOfSample.totalReturnPct + 1e-9);
  }
});

test('Coordinated 8-Specialist Quant Engine runs cleanly and surfaces challenger validations', () => {
  const bars = buildDeterministicTrendBars(150);
  const chart: ChartConfig = {
    id: 'test_chart',
    symbol: 'BTCUSDT',
    tf: '1h',
    marketType: 'spot',
    type: 'candle',
    logScale: false,
    autoScale: true,
    viewCount: 120,
    offset: 0,
    compareSym: null,
    showStructure: true,
    indicators: [
      { uid: 'i1', id: 'ema', period: 20, color: '#2563EB', width: 1.4, visible: true },
      { uid: 'i2', id: 'vwap', period: 0, color: '#60A5FA', width: 1.2, visible: true },
      { uid: 'i3', id: 'rsi', period: 14, color: '#2563EB', width: 1.3, visible: true },
    ],
    drawings: [],
    tempDraw: null,
    hoverBarIdx: null,
  };

  const report = runQuantAnalysis({
    chart,
    bars,
    meta: {
      provider: 'Binance Spot Public Market Data',
      exchange: 'BINANCE-SPOT',
      status: 'LIVE · BINANCE WS',
      hasL2: false,
      hasFootprint: false,
      resolution: 'Kline',
      timestamp: new Date().toISOString(),
      marketType: 'spot',
      layersLoaded: ['archive', 'rest', 'ws-live'],
    },
  });

  assert.equal(report.specialists.length, 8);
  assert.ok(report.validationChallenges.some((c) => c.includes('L2 Depth')));
  assert.equal(report.dataQuality.missingBarsDetected, 0);
});
