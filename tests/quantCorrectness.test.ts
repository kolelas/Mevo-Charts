import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { Bar, ChartConfig } from '../src/types/mevo';
import { normalizeBinanceKline } from '../src/engine/binanceAdapters';
import { normalizeWsKline } from '../src/engine/binanceWs';
import { calcTpoMarketProfile } from '../src/engine/indicators';
import { MarketDataAdapter } from '../src/engine/marketData';
import { runQuantAnalysis } from '../src/engine/quant/agents';
import { auditMarketDataIntegrity } from '../src/engine/quant/marketIntelligence';
import { runWalkForwardResearchBacktest } from '../src/engine/quant/strategyResearch';
import { analyzeMarketStructure } from '../src/engine/quant/structure';
import { resampleBars } from '../src/engine/timeframes';

function makeBar(t: number, o: number, h: number, l: number, c: number, v = 100, overrides: Partial<Bar> = {}): Bar {
  return {
    t,
    openTime: t,
    closeTime: t + 59_999,
    o,
    h,
    l,
    c,
    v,
    buyVol: 0,
    sellVol: 0,
    delta: 0,
    marketType: 'spot',
    volumeClass: 'ACTUAL_EXCHANGE_BASE',
    hasVerifiedTakerDelta: false,
    deltaProvenance: 'UNAVAILABLE',
    isClosed: true,
    sourceLayer: 'rest',
    ...overrides,
  };
}

function makeTestChart(tf: ChartConfig['tf'] = '1h', marketType: ChartConfig['marketType'] = 'spot'): ChartConfig {
  return {
    id: 'c_test',
    symbol: 'BTCUSDT',
    tf,
    marketType,
    type: 'candle',
    logScale: false,
    autoScale: true,
    viewCount: 100,
    offset: 0,
    compareSym: null,
    indicators: [],
    drawings: [],
    tempDraw: null,
    hoverBarIdx: null,
  };
}

describe('Priority 3: Order-flow & volume provenance correctness', () => {
  it('separates Spot/USD-M base vs COIN-M contract volumes and marks missing taker-buy as UNAVAILABLE', () => {
    const spotWithTaker = normalizeBinanceKline(
      [1700000000000, '100', '105', '99', '103', '50', 1700003599999, '5100', 25, '30', '3060', '0'],
      'spot',
      'rest'
    )!;
    assert.equal(spotWithTaker.volumeClass, 'ACTUAL_EXCHANGE_BASE');
    assert.equal(spotWithTaker.hasVerifiedTakerDelta, true);
    assert.equal(spotWithTaker.deltaProvenance, 'EXCHANGE_TAKER_BASE');
    assert.equal(spotWithTaker.buyVol, 30);
    assert.equal(spotWithTaker.sellVol, 20);
    assert.equal(spotWithTaker.delta, 10);

    const spotMissingTaker = normalizeBinanceKline(
      [1700000000000, '100', '105', '99', '103', '50', 1700003599999, '5100', 25, '', '', '0'],
      'spot',
      'rest'
    )!;
    assert.equal(spotMissingTaker.hasVerifiedTakerDelta, false);
    assert.equal(spotMissingTaker.deltaProvenance, 'UNAVAILABLE');
    assert.equal(spotMissingTaker.buyVol, 0);
    assert.equal(spotMissingTaker.sellVol, 0);
    assert.equal(spotMissingTaker.delta, 0);

    const coinmWithTaker = normalizeBinanceKline(
      [1700000000000, '50000', '50100', '49900', '50050', '1000', 1700003599999, '2.0', 100, '600', '1.2', '0'],
      'coinm',
      'rest'
    )!;
    assert.equal(coinmWithTaker.volumeClass, 'ACTUAL_EXCHANGE_CONTRACT');
    assert.equal(coinmWithTaker.deltaProvenance, 'EXCHANGE_TAKER_CONTRACT');
    assert.equal(coinmWithTaker.contractVolume, 1000);
    assert.equal(coinmWithTaker.baseAssetVolume, 2.0);
    assert.equal(coinmWithTaker.delta, 200);

    const wsMissingTaker = normalizeWsKline(
      {
        k: {
          t: 1700000000000,
          T: 1700003599999,
          i: '1h',
          o: '100',
          h: '105',
          l: '99',
          c: '103',
          v: '50',
          n: 12,
          x: true,
          q: '5100',
          V: '',
          Q: '',
        },
      },
      'spot'
    )!;
    assert.equal(wsMissingTaker.hasVerifiedTakerDelta, false);
    assert.equal(wsMissingTaker.deltaProvenance, 'UNAVAILABLE');
    assert.equal(wsMissingTaker.delta, 0);
  });

  it('marks CSV without taker data as UNAVAILABLE, synthetic as SYNTHETIC, and gates cvd20 in runQuantAnalysis', () => {
    const adapter = new MarketDataAdapter('synthetic');
    const csvBars = adapter.importCsvOrJson('t,o,h,l,c,v\n1700000000000,100,105,99,102,40\n1700003600000,102,106,101,104,50', 'CSVTEST');
    assert.equal(csvBars[0].deltaProvenance, 'UNAVAILABLE');
    assert.equal(csvBars[0].hasVerifiedTakerDelta, false);

    const jsonWithTaker = adapter.importCsvOrJson(
      JSON.stringify([{ t: 1700000000000, o: 100, h: 102, l: 99, c: 101, v: 40, takerBuyBaseVolume: 28 }]),
      'JSONTEST'
    );
    assert.equal(jsonWithTaker[0].hasVerifiedTakerDelta, true);
    assert.equal(jsonWithTaker[0].deltaProvenance, 'IMPORTED_TAKER_BASE');
    assert.equal(jsonWithTaker[0].delta, 16);

    const synthBars = adapter.getBars('SYNTH-BTC', '1h', 40);
    assert.equal(synthBars[0].deltaProvenance, 'SYNTHETIC');
    assert.equal(synthBars[0].hasVerifiedTakerDelta, false);

    const synthReport = runQuantAnalysis({
      chart: makeTestChart('1h', 'synthetic'),
      bars: synthBars,
      meta: adapter.getMeta('SYNTH-BTC', '1h', 'synthetic'),
    });
    const ofAgent = synthReport.specialists.find((s) => s.agent === 'Order Flow & Volume')!;
    assert.equal(ofAgent.metrics.cvd20, null);
    assert.equal(ofAgent.metrics.cvdProvenance, 'SYNTHETIC');
    assert.equal(ofAgent.status, 'CAUTION');

    const emptyReport = runQuantAnalysis({
      chart: makeTestChart('1h', 'spot'),
      bars: [],
      meta: adapter.getMeta('BTCUSDT', '1h', 'spot'),
    });
    const emptyOf = emptyReport.specialists.find((s) => s.agent === 'Order Flow & Volume')!;
    assert.equal(emptyOf.status, 'INSUFFICIENT_DATA');
    assert.equal(emptyOf.metrics.cvd20, null);
  });
});

describe('Priority 4: TPO & AMT 30m exactness and session-open Initial Balance', () => {
  it('rejects >30m hourly bars instead of masquerading them as 30m TPO brackets', () => {
    const start = Date.UTC(2025, 0, 2, 0, 0, 0);
    const hourlyBars = Array.from({ length: 12 }, (_, i) =>
      makeBar(start + i * 3_600_000, 100 + i, 102 + i, 99 + i, 101 + i, 100)
    );
    assert.equal(calcTpoMarketProfile(hourlyBars, 24), null);
  });

  it('rejects session when opening IB brackets (0 and 1) are missing and marks PARTIAL_IB when only 1 exists', () => {
    const sessionStart = Date.UTC(2025, 0, 2, 0, 0, 0);
    // Start at 04:00 UTC -> brackets 8,9,10,11 (missing IB brackets 0 & 1)
    const lateBars = Array.from({ length: 6 }, (_, i) =>
      makeBar(sessionStart + (8 + i) * 1_800_000, 100 + i, 102 + i, 99 + i, 101 + i, 100)
    );
    assert.equal(calcTpoMarketProfile(lateBars, 24), null);

    // Only bracket 1 (00:30 UTC) present among opening hour
    const partialBars = Array.from({ length: 5 }, (_, i) =>
      makeBar(sessionStart + (1 + i) * 1_800_000, 100 + i, 103 + i, 99 + i, 102 + i, 100)
    );
    const partial = calcTpoMarketProfile(partialBars, 24);
    assert.ok(partial);
    assert.equal(partial.status, 'PARTIAL_IB');
    assert.equal(partial.isExact30m, true);
    assert.equal(partial.sessionTimezone, 'UTC');
    assert.equal(partial.ibLow, 99);
    assert.equal(partial.ibHigh, 103);
  });
});

describe('Priority 5: Market Structure pre-confirmation breaches & genuine transitions', () => {
  it('distinguishes wick sweep (FALSE_BREAKOUT) from genuine close-crossing BOS and blocks pre-broken anomalies', () => {
    const start = Date.UTC(2025, 0, 1, 0, 0, 0);
    // pivotRadius = 2 -> swing high at idx 4 (H=110) confirmed at idx 6 (bars 5 & 6 both have H <= 110)
    // Bar 7 sweeps H=112 and rejects to C=109 => FALSE_BREAKOUT only
    // Bar 8 genuinely crosses from prev.c=109 <= 110 to C=112 > 110 => single BOS
    // Bars 9..10 remain above 110 => no duplicate BOS
    const seq: Array<[number, number, number, number]> = [
      [100, 101, 99, 100],
      [100, 103, 99, 102],
      [102, 105, 101, 104],
      [104, 107, 103, 106],
      [106, 110, 105, 107], // idx 4: confirmed swing high = 110
      [107, 109, 104, 105], // idx 5: H=109 <= 110
      [105, 108, 104, 107], // idx 6: H=108 <= 110 (confirmation completes)
      [107, 112, 106, 109], // idx 7: wick sweep above 110, closed back below
      [109, 113, 108, 112], // idx 8: genuine close crossing above 110
      [112, 115, 111, 114], // idx 9: continuation above 110 (no dup)
      [114, 116, 113, 115], // idx 10: continuation above 110 (no dup)
    ];
    const bars = seq.map(([o, h, l, c], i) => makeBar(start + i * 3_600_000, o, h, l, c, 100));
    const report = analyzeMarketStructure(bars, 2);
    assert.ok(report.swings.some((s) => s.index === 4 && s.kind === 'HIGH'));
    assert.equal(
      report.events.some((e) => e.brokenSwingIndex === 4 && e.index === 7 && e.type === 'FALSE_BREAKOUT'),
      true
    );
    const bosFor4 = report.events.filter((e) => e.brokenSwingIndex === 4 && (e.type === 'BOS' || e.type === 'CHoCH'));
    assert.equal(bosFor4.length, 1);
    assert.equal(bosFor4[0].index, 8);
    assert.equal(bosFor4[0].direction, 'BULLISH');

    // Defensive check: malformed feed bar closing > swing.price while H <= swing.price during confirmation
    // must still pre-break the swing and suppress delayed BOS on later bars.
    const anomalyBars = seq.map(([o, h, l, c], i) =>
      i === 6 ? makeBar(start + i * 3_600_000, o, 108, l, 111, 100) : makeBar(start + i * 3_600_000, o, h, l, c, 100)
    );
    const anomalyReport = analyzeMarketStructure(anomalyBars, 2);
    assert.ok(anomalyReport.swings.some((s) => s.index === 4 && s.kind === 'HIGH'));
    assert.equal(
      anomalyReport.events.some((e) => e.brokenSwingIndex === 4 && (e.type === 'BOS' || e.type === 'CHoCH')),
      false
    );
  });

  it('excludes trailing unclosed bar from structure events and prevents duplicate breaks', () => {
    const start = Date.UTC(2025, 0, 1, 0, 0, 0);
    const bars: Bar[] = [
      makeBar(start + 0 * 3_600_000, 100, 101, 99, 100),
      makeBar(start + 1 * 3_600_000, 100, 102, 99, 101),
      makeBar(start + 2 * 3_600_000, 101, 106, 100, 102), // swing high 106
      makeBar(start + 3 * 3_600_000, 102, 104, 99, 100),
      makeBar(start + 4 * 3_600_000, 100, 103, 98, 99),
      makeBar(start + 5 * 3_600_000, 99, 104, 98, 102),
      makeBar(start + 6 * 3_600_000, 102, 105, 101, 104),
      makeBar(start + 7 * 3_600_000, 104, 108, 103, 107), // valid BOS cross
      makeBar(start + 8 * 3_600_000, 107, 110, 106, 109), // still above -> no dup
      makeBar(start + 9 * 3_600_000, 109, 111, 90, 92, 100, { isClosed: false }), // unclosed trailing bar
    ];
    const report = analyzeMarketStructure(bars, 2);
    const breaksOf2 = report.events.filter((e) => e.brokenSwingIndex === 2 && e.type === 'BOS');
    assert.equal(breaksOf2.length, 1);
    assert.equal(breaksOf2[0].index, 7);
    assert.equal(report.events.some((e) => e.index === 9), false);
  });
});

describe('Priority 6: Walk-forward evaluation vs IS-only optimization transparency', () => {
  it('labels default fixed run accurately and performs leak-free IS-only selection when enabled', () => {
    const start = Date.UTC(2025, 0, 1, 0, 0, 0);
    const bars: Bar[] = [];
    let px = 100;
    for (let i = 0; i < 190; i++) {
      const step = Math.sin(i * 0.25) * 2.2 + (i > 90 ? 0.25 : -0.1);
      const o = px;
      const c = Math.max(20, o + step);
      bars.push(makeBar(start + i * 3_600_000, o, Math.max(o, c) + 0.9, Math.min(o, c) - 0.9, c, 100));
      px = c;
    }

    const fixed = runWalkForwardResearchBacktest(bars);
    assert.ok(fixed);
    assert.equal(fixed.evaluationMode, 'walk-forward-evaluation');
    assert.equal(fixed.parameterSweepScope, 'sensitivity-only-oos');
    assert.ok(fixed.methodologyNote?.includes('Fixed-parameter'));
    assert.ok(fixed.limitations && fixed.limitations.length >= 2);

    const opt = runWalkForwardResearchBacktest(bars, { optimizeInSample: true });
    assert.ok(opt);
    assert.equal(opt.evaluationMode, 'walk-forward-optimization');
    assert.ok(opt.walkForwardWindows.every((w) => w.selectedParams != null));

    // Zero test-period leakage check: mutating test window of last fold must NOT change selectedParams
    const lastFold = opt.walkForwardWindows[opt.walkForwardWindows.length - 1];
    const mutated = bars.map((b, idx) =>
      idx >= lastFold.testRange[0]
        ? { ...b, o: b.o * 1.5, h: b.h * 1.8, l: b.l * 0.7, c: b.c * 1.6 }
        : b
    );
    const optMutated = runWalkForwardResearchBacktest(mutated, { optimizeInSample: true })!;
    assert.deepEqual(
      optMutated.walkForwardWindows[optMutated.walkForwardWindows.length - 1].selectedParams,
      lastFold.selectedParams
    );
  });
});

describe('Priority 8: Resampling gap accuracy & integrity audit non-double-counting', () => {
  it('detects leading/internal/trailing gaps accurately without double-counting in auditMarketDataIntegrity', () => {
    const start = Date.UTC(2025, 0, 2, 0, 0, 0);
    // Target 1h (4 x 15m bars per bucket)
    const bars15m: Bar[] = [
      // Bucket 0 (00:00..00:45): complete 4/4
      makeBar(start + 0 * 900_000, 100, 101, 99, 100, 10, { takerBuyBaseVolume: 6, buyVol: 6, sellVol: 4, delta: 2, hasVerifiedTakerDelta: true, deltaProvenance: 'EXCHANGE_TAKER_BASE' }),
      makeBar(start + 1 * 900_000, 100, 101, 99, 100, 10, { takerBuyBaseVolume: 6, buyVol: 6, sellVol: 4, delta: 2, hasVerifiedTakerDelta: true, deltaProvenance: 'EXCHANGE_TAKER_BASE' }),
      makeBar(start + 2 * 900_000, 100, 101, 99, 100, 10, { takerBuyBaseVolume: 6, buyVol: 6, sellVol: 4, delta: 2, hasVerifiedTakerDelta: true, deltaProvenance: 'EXCHANGE_TAKER_BASE' }),
      makeBar(start + 3 * 900_000, 100, 101, 99, 100, 10, { takerBuyBaseVolume: 6, buyVol: 6, sellVol: 4, delta: 2, hasVerifiedTakerDelta: true, deltaProvenance: 'EXCHANGE_TAKER_BASE' }),
      // Bucket 1 (01:00..01:45): missing 01:00 (leading) AND 01:45 (trailing) => 2 missing
      makeBar(start + 5 * 900_000, 100, 101, 99, 100, 10, { takerBuyBaseVolume: 6, buyVol: 6, sellVol: 4, delta: 2, hasVerifiedTakerDelta: true, deltaProvenance: 'EXCHANGE_TAKER_BASE' }),
      makeBar(start + 6 * 900_000, 100, 101, 99, 100, 10, { takerBuyBaseVolume: 6, buyVol: 6, sellVol: 4, delta: 2, hasVerifiedTakerDelta: true, deltaProvenance: 'EXCHANGE_TAKER_BASE' }),
      // Bucket 2 (02:00..02:45): complete 4/4
      makeBar(start + 8 * 900_000, 100, 101, 99, 100, 10, { takerBuyBaseVolume: 6, buyVol: 6, sellVol: 4, delta: 2, hasVerifiedTakerDelta: true, deltaProvenance: 'EXCHANGE_TAKER_BASE' }),
      makeBar(start + 9 * 900_000, 100, 101, 99, 100, 10, { takerBuyBaseVolume: 6, buyVol: 6, sellVol: 4, delta: 2, hasVerifiedTakerDelta: true, deltaProvenance: 'EXCHANGE_TAKER_BASE' }),
      makeBar(start + 10 * 900_000, 100, 101, 99, 100, 10, { takerBuyBaseVolume: 6, buyVol: 6, sellVol: 4, delta: 2, hasVerifiedTakerDelta: true, deltaProvenance: 'EXCHANGE_TAKER_BASE' }),
      makeBar(start + 11 * 900_000, 100, 101, 99, 100, 10, { takerBuyBaseVolume: 6, buyVol: 6, sellVol: 4, delta: 2, hasVerifiedTakerDelta: true, deltaProvenance: 'EXCHANGE_TAKER_BASE' }),
    ];

    const resampled = resampleBars(bars15m, '1h', '15m', start + 5 * 3_600_000);
    assert.equal(resampled.length, 3);
    assert.equal(resampled[0].hasMissingBaseBars, false);
    assert.equal(resampled[1].hasMissingBaseBars, true);
    assert.equal(resampled[1].missingBaseBarCount, 2);
    assert.equal(resampled[2].hasMissingBaseBars, false);
    assert.equal(resampled[0].hasVerifiedTakerDelta, true);

    const audit = auditMarketDataIntegrity(resampled, '1h', 'spot', start + 5 * 3_600_000);
    // Exact count: 2 missing 15m sub-bars inside bucket 1, zero whole-hour gaps
    assert.equal(audit.totalMissingBars, 2);
    assert.equal(audit.gapIntervals.length, 0);

    // Calendar-month gap audit (Jan -> Apr skips Feb & Mar = 2 missing months)
    const monthlyGapped = [
      makeBar(Date.UTC(2025, 0, 1), 100, 110, 95, 105),
      makeBar(Date.UTC(2025, 3, 1), 105, 115, 100, 112),
    ];
    const moAudit = auditMarketDataIntegrity(monthlyGapped, '1mo', 'spot', Date.UTC(2025, 4, 1));
    assert.equal(moAudit.totalMissingBars, 2);
  });
});

describe('Priority 9: WebSocket subscription reconciliation lifecycle', () => {
  it('starts new keys, retains active ones without reconnecting, deduplicates, and stops obsolete/synthetic streams', () => {
    const adapter = new MarketDataAdapter('binance-spot');
    const first = adapter.reconcileSubscriptions([
      { symbol: 'BTCUSDT', tf: '1h', marketType: 'spot' },
      { symbol: 'BTCUSDT', tf: '1h', marketType: 'spot' }, // duplicate
      { symbol: 'ETHUSDT', tf: '15m', marketType: 'spot' },
    ]);
    assert.equal(first.activeKeys.length, 2);
    assert.equal(first.startedKeys.length, 2);
    assert.equal(first.stoppedKeys.length, 0);

    // Retain BTCUSDT, close ETHUSDT, add SOLUSDT
    const second = adapter.reconcileSubscriptions([
      { symbol: 'BTCUSDT', tf: '1h', marketType: 'spot' },
      { symbol: 'SOLUSDT', tf: '5m', marketType: 'spot' },
    ]);
    assert.deepEqual(second.stoppedKeys, ['spot:kline:ETHUSDT:15m']);
    assert.deepEqual(second.startedKeys, ['spot:kline:SOLUSDT:5m']);
    assert.equal(second.activeKeys.length, 2);
    assert.ok(second.activeKeys.includes('spot:kline:BTCUSDT:1h'));

    // Switching to synthetic stops all streams cleanly
    adapter.mode = 'synthetic';
    const third = adapter.reconcileSubscriptions([{ symbol: 'BTCUSDT', tf: '1h', marketType: 'spot' }]);
    assert.equal(third.activeKeys.length, 0);
    assert.equal(third.stoppedKeys.length, 2);
  });
});
