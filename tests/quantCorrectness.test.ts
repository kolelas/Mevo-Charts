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

describe('Follow-Up Priority 1: WebSocket subscription race prevention & authoritative reconciliation', () => {
  class FakeWebSocket {
    static OPEN = 1;
    static instances: FakeWebSocket[] = [];
    readyState = FakeWebSocket.OPEN;
    onopen: (() => void) | null = null;
    onmessage: ((ev: { data: string }) => void) | null = null;
    onerror: (() => void) | null = null;
    onclose: (() => void) | null = null;
    closed = false;

    constructor(public url: string) {
      FakeWebSocket.instances.push(this);
      queueMicrotask(() => {
        if (!this.closed) this.onopen?.();
      });
    }

    close() {
      this.closed = true;
      this.readyState = 3;
    }
  }

  function installFakeWs(): () => void {
    FakeWebSocket.instances = [];
    const prevWs = (globalThis as { WebSocket?: unknown }).WebSocket;
    (globalThis as { WebSocket: unknown }).WebSocket = FakeWebSocket;
    return () => {
      if (prevWs === undefined) delete (globalThis as { WebSocket?: unknown }).WebSocket;
      else (globalThis as { WebSocket: unknown }).WebSocket = prevWs;
    };
  }

  function makeLoadResult(tf: ChartConfig['tf'], px = 100) {
    const baseBars = [makeBar(1700000000000, px, px + 2, px - 2, px + 1, 50)];
    return {
      bars: baseBars,
      baseBars,
      baseInterval: tf,
      layersUsed: ['rest'],
      hasMoreHistory: false,
      rateLimitNote: null,
    };
  }

  it('prevents stale ensureSeriesLoaded completion from restarting removed, symbol-changed, or tf-changed WS subscriptions', async () => {
    const restoreWs = installFakeWs();
    const adapter = new MarketDataAdapter('binance-spot');
    try {
      const deferred = new Map<string, (val: ReturnType<typeof makeLoadResult>) => void>();
      let loadCalls = 0;

      adapter.spotAdapter.loadBars = (async (opts) => {
        loadCalls++;
        const id = `${opts.symbol}:${opts.interval}:${loadCalls}`;
        return new Promise((resolve) => {
          deferred.set(id, resolve);
        });
      }) as typeof adapter.spotAdapter.loadBars;

      // 1. Remove chart while ensureSeriesLoaded is pending
      adapter.reconcileSubscriptions([{ symbol: 'BTCUSDT', tf: '1h', marketType: 'spot' }]);
      const p1 = adapter.ensureSeriesLoaded({ symbol: 'BTCUSDT', tf: '1h', marketType: 'spot' });
      // Reconcile closes BTCUSDT before load finishes
      adapter.reconcileSubscriptions([]);
      assert.equal(adapter.getActiveSubscriptionKeys().length, 0);
      assert.equal(FakeWebSocket.instances[0].closed, true);

      deferred.get('BTCUSDT:1h:1')!(makeLoadResult('1h'));
      await p1;
      assert.deepEqual(adapter.getActiveSubscriptionKeys(), []);
      assert.equal(FakeWebSocket.instances.length, 1);

      // 2. Symbol change while old request is pending (ADAUSDT -> ETHUSDT)
      adapter.reconcileSubscriptions([{ symbol: 'ADAUSDT', tf: '1h', marketType: 'spot' }]);
      const pOldSym = adapter.ensureSeriesLoaded({ symbol: 'ADAUSDT', tf: '1h', marketType: 'spot' });
      adapter.reconcileSubscriptions([{ symbol: 'ETHUSDT', tf: '1h', marketType: 'spot' }]);
      const pNewSym = adapter.ensureSeriesLoaded({ symbol: 'ETHUSDT', tf: '1h', marketType: 'spot' });

      // Resolve new request first, then old request after ETHUSDT is already established
      deferred.get('ETHUSDT:1h:3')!(makeLoadResult('1h', 2500));
      await pNewSym;
      deferred.get('ADAUSDT:1h:2')!(makeLoadResult('1h', 1.2));
      await pOldSym;

      assert.deepEqual(adapter.getActiveSubscriptionKeys(), ['spot:kline:ETHUSDT:1h']);

      // 3. Timeframe change while old request is pending (XRPUSDT 1h -> XRPUSDT 4h)
      adapter.reconcileSubscriptions([{ symbol: 'XRPUSDT', tf: '1h', marketType: 'spot' }]);
      const pOldTf = adapter.ensureSeriesLoaded({ symbol: 'XRPUSDT', tf: '1h', marketType: 'spot' });
      adapter.reconcileSubscriptions([{ symbol: 'XRPUSDT', tf: '4h', marketType: 'spot' }]);
      const pNewTf = adapter.ensureSeriesLoaded({ symbol: 'XRPUSDT', tf: '4h', marketType: 'spot' });

      deferred.get('XRPUSDT:4h:5')!(makeLoadResult('4h', 2.45));
      await pNewTf;
      deferred.get('XRPUSDT:1h:4')!(makeLoadResult('1h', 2.42));
      await pOldTf;

      assert.deepEqual(adapter.getActiveSubscriptionKeys(), ['spot:kline:XRPUSDT:4h']);

      // 4. Layout / unmount cleanup stops active streams and ignores any future completions
      const pBeforeUnmount = adapter.ensureSeriesLoaded({ symbol: 'SOLUSDT', tf: '15m', marketType: 'spot' });
      adapter.stopAllStreams();
      assert.deepEqual(adapter.getActiveSubscriptionKeys(), []);
      deferred.get('SOLUSDT:15m:6')!(makeLoadResult('15m', 150));
      await pBeforeUnmount;
      assert.deepEqual(adapter.getActiveSubscriptionKeys(), []);
    } finally {
      adapter.stopAllStreams();
      restoreWs();
    }
  });

  it('deduplicates concurrent historical requests for the same symbol and timeframe without duplicate WS connections', async () => {
    const restoreWs = installFakeWs();
    const adapter = new MarketDataAdapter('binance-spot');
    try {
      let calls = 0;
      let finishLoad!: () => void;
      const gate = new Promise<void>((r) => {
        finishLoad = r;
      });
      adapter.spotAdapter.loadBars = (async () => {
        calls++;
        await gate;
        return makeLoadResult('1h');
      }) as typeof adapter.spotAdapter.loadBars;

      adapter.reconcileSubscriptions([{ symbol: 'BTCUSDT', tf: '1h', marketType: 'spot' }]);
      const reqA = adapter.ensureSeriesLoaded({ symbol: 'BTCUSDT', tf: '1h', marketType: 'spot' });
      const reqB = adapter.ensureSeriesLoaded({ symbol: 'BTCUSDT', tf: '1h', marketType: 'spot' });
      finishLoad();
      const [resA, resB] = await Promise.all([reqA, reqB]);

      assert.equal(calls, 1);
      assert.strictEqual(resA, resB);
      assert.deepEqual(adapter.getActiveSubscriptionKeys(), ['spot:kline:BTCUSDT:1h']);
      assert.equal(FakeWebSocket.instances.length, 1);
    } finally {
      adapter.stopAllStreams();
      restoreWs();
    }
  });
});

describe('Follow-Up Priority 2: TPO session timezones, DST boundaries & IB bracket completeness', () => {
  it('marks COMPLETE for full 30m and 5m opening brackets, and PARTIAL_IB when any 5m slot in bracket 0 or 1 is missing', () => {
    const sessionStart = Date.UTC(2025, 0, 2, 0, 0, 0);
    // Complete 30m brackets (0 and 1 present, each 1/1 slot)
    const complete30m = [
      makeBar(sessionStart + 0 * 1_800_000, 100, 104, 98, 103, 100),
      makeBar(sessionStart + 1 * 1_800_000, 103, 106, 101, 105, 100),
      makeBar(sessionStart + 2 * 1_800_000, 105, 108, 104, 107, 100),
    ];
    const tpo30m = calcTpoMarketProfile(complete30m, 24)!;
    assert.equal(tpo30m.status, 'COMPLETE');
    assert.equal(tpo30m.ibBracket0Coverage?.complete, true);
    assert.equal(tpo30m.ibBracket1Coverage?.complete, true);
    assert.equal(tpo30m.missingIbBarCount, 0);

    // Complete 5m opening hour: 6 slots in bracket 0 + 6 slots in bracket 1
    const fiveMinComplete = Array.from({ length: 14 }, (_, i) =>
      makeBar(sessionStart + i * 300_000, 100 + i * 0.1, 102 + i * 0.1, 99 + i * 0.1, 101 + i * 0.1, 20)
    );
    const tpo5mComplete = calcTpoMarketProfile(fiveMinComplete, 24)!;
    assert.equal(tpo5mComplete.status, 'COMPLETE');
    assert.equal(tpo5mComplete.expectedBarsPerBracket, 6);
    assert.equal(tpo5mComplete.ibBracket0Coverage?.present, 6);
    assert.equal(tpo5mComplete.ibBracket1Coverage?.present, 6);

    // Missing 1 candle inside first opening bracket (index 2 omitted -> 5/6)
    const missingInB0 = fiveMinComplete.filter((_, idx) => idx !== 2);
    const tpoMissingB0 = calcTpoMarketProfile(missingInB0, 24)!;
    assert.equal(tpoMissingB0.status, 'PARTIAL_IB');
    assert.equal(tpoMissingB0.ibBracket0Coverage?.complete, false);
    assert.equal(tpoMissingB0.ibBracket0Coverage?.present, 5);
    assert.equal(tpoMissingB0.missingIbBarCount, 1);

    // Missing 1 candle inside second opening bracket (index 8 omitted -> 5/6)
    const missingInB1 = fiveMinComplete.filter((_, idx) => idx !== 8);
    const tpoMissingB1 = calcTpoMarketProfile(missingInB1, 24)!;
    assert.equal(tpoMissingB1.status, 'PARTIAL_IB');
    assert.equal(tpoMissingB1.ibBracket1Coverage?.complete, false);
    assert.equal(tpoMissingB1.ibBracket1Coverage?.present, 5);
    assert.equal(tpoMissingB1.missingIbBarCount, 1);

    // Incomplete base/resampled flag in IB never marks COMPLETE
    const incompleteFlag = fiveMinComplete.map((b, i) => (i === 1 ? { ...b, hasMissingBaseBars: true } : b));
    const tpoFlagged = calcTpoMarketProfile(incompleteFlag, 24)!;
    assert.equal(tpoFlagged.status, 'PARTIAL_IB');

    // Unaligned 20m resolution cannot evenly divide 30m brackets -> null
    const twentyMinBars = Array.from({ length: 6 }, (_, i) =>
      makeBar(sessionStart + i * 1_200_000, 100, 102, 99, 101, 50)
    );
    assert.equal(calcTpoMarketProfile(twentyMinBars, 24), null);
  });

  it('handles genuine IANA session timezones and DST spring-forward transitions accurately', () => {
    // Winter EST: 2025-01-15 09:30 America/New_York === 14:30 UTC (UTC-5)
    const estOpen = Date.UTC(2025, 0, 15, 14, 30, 0);
    const estBars = [
      makeBar(estOpen + 0 * 1_800_000, 5900, 5910, 5895, 5908, 100),
      makeBar(estOpen + 1 * 1_800_000, 5908, 5915, 5902, 5912, 100),
      makeBar(estOpen + 2 * 1_800_000, 5912, 5920, 5909, 5918, 100),
    ];
    const estTpo = calcTpoMarketProfile(estBars, 24, {
      sessionTimezone: 'America/New_York',
      sessionStartHour: 9,
      sessionStartMinute: 30,
    })!;
    assert.equal(estTpo.sessionStartMs, estOpen);
    assert.equal(estTpo.sessionTimezone, 'America/New_York');
    assert.equal(estTpo.status, 'COMPLETE');
    assert.equal(estTpo.ibLow, 5895);
    assert.equal(estTpo.ibHigh, 5915);

    // DST Spring Forward in America/New_York: 2025-03-09 02:00 jumps to 03:00
    // Session open at 2025-03-08 09:30 EST (14:30 UTC) ends at 2025-03-09 09:30 EDT (13:30 UTC) => 23 hours
    const dstStart = Date.UTC(2025, 2, 8, 14, 30, 0);
    const dstEnd = Date.UTC(2025, 2, 9, 13, 30, 0);
    const springBars = [
      makeBar(dstStart + 0 * 1_800_000, 100, 105, 99, 104, 100),
      makeBar(dstStart + 1 * 1_800_000, 104, 107, 102, 106, 100),
      makeBar(dstStart + 2 * 1_800_000, 106, 109, 105, 108, 100),
    ];
    const springTpo = calcTpoMarketProfile(springBars, 24, {
      sessionTimezone: 'America/New_York',
      sessionStartHour: 9,
      sessionStartMinute: 30,
    })!;
    assert.equal(springTpo.sessionStartMs, dstStart);
    assert.equal(springTpo.sessionEndMs, dstEnd);
    assert.equal((springTpo.sessionEndMs ?? 0) - springTpo.sessionStartMs, 23 * 3_600_000);

    // Asia/Tokyo (UTC+9): 09:00 JST === 00:00 UTC
    const jstOpen = Date.UTC(2025, 0, 15, 0, 0, 0);
    const tokyoTpo = calcTpoMarketProfile(
      [
        makeBar(jstOpen + 0 * 1_800_000, 150, 152, 149, 151, 80),
        makeBar(jstOpen + 1 * 1_800_000, 151, 154, 150, 153, 80),
      ],
      24,
      { sessionTimezone: 'Asia/Tokyo', sessionStartHour: 9, sessionStartMinute: 0 }
    )!;
    assert.equal(tokyoTpo.sessionStartMs, jstOpen);
    assert.equal(tokyoTpo.status, 'COMPLETE');
  });
});

describe('Follow-Up Priority 3: Walk-forward aggregate in-sample non-double-counting', () => {
  it('never double-counts overlapping expanding training windows in fixed or IS-optimized modes', () => {
    const start = Date.UTC(2025, 0, 1, 0, 0, 0);
    const bars: Bar[] = [];
    let px = 100;
    for (let i = 0; i < 240; i++) {
      // Multi-cycle regime swings so early folds generate multiple trades
      const wave = Math.sin(i * 0.28) * 3.1 + (i % 45 > 22 ? 0.55 : -0.45);
      const o = px;
      const c = Math.max(20, o + wave);
      bars.push(makeBar(start + i * 3_600_000, o, Math.max(o, c) + 0.8, Math.min(o, c) - 0.8, c, 100));
      px = c;
    }

    const fixed = runWalkForwardResearchBacktest(bars, { folds: 3 })!;
    assert.equal(fixed.evaluationMode, 'walk-forward-evaluation');
    assert.ok(fixed.walkForwardWindows.length === 3);
    assert.ok(fixed.walkForwardWindows.every((w) => typeof w.trainTrades === 'number' && w.selectedParams != null));

    const sumOverlappingFoldTrainTrades = fixed.walkForwardWindows.reduce(
      (s, w) => s + (w.trainTrades ?? 0),
      0
    );
    const lastFoldTrainTrades = fixed.walkForwardWindows[fixed.walkForwardWindows.length - 1].trainTrades ?? 0;

    // Crucial non-double-counting invariant:
    // Fixed mode aggregate IS equals single continuous [warmup, maxTrainEnd) simulation === last expanding fold,
    // and strictly less than summing overlapping folds when earlier folds have trades.
    assert.equal(fixed.inSample.trades, lastFoldTrainTrades);
    if ((fixed.walkForwardWindows[0].trainTrades ?? 0) > 0) {
      assert.ok(fixed.inSample.trades < sumOverlappingFoldTrainTrades);
    }

    // Mutating the final OOS segment must leave both inSample metrics and selectedParams completely unchanged
    const lastFold = fixed.walkForwardWindows[fixed.walkForwardWindows.length - 1];
    const mutatedOos = bars.map((b, i) =>
      i >= lastFold.testRange[0] ? { ...b, o: b.o * 2, h: b.h * 2.5, l: b.l * 0.5, c: b.c * 2.2 } : b
    );
    const fixedMutated = runWalkForwardResearchBacktest(mutatedOos, { folds: 3 })!;
    assert.equal(fixedMutated.inSample.trades, fixed.inSample.trades);
    assert.equal(fixedMutated.inSample.totalReturnPct, fixed.inSample.totalReturnPct);
    assert.deepEqual(fixedMutated.walkForwardWindows.map((w) => w.selectedParams), fixed.walkForwardWindows.map((w) => w.selectedParams));

    // IS-optimized mode aggregates disjoint slices [prevTrainEnd, trainEnd) and stays bounded vs naive sum
    const opt = runWalkForwardResearchBacktest(bars, { folds: 3, optimizeInSample: true })!;
    assert.equal(opt.evaluationMode, 'walk-forward-optimization');
    assert.ok(opt.walkForwardWindows.every((w) => w.selectedParams != null));
    const sumOptFoldTrainTrades = opt.walkForwardWindows.reduce((s, w) => s + (w.trainTrades ?? 0), 0);
    if ((opt.walkForwardWindows[0].trainTrades ?? 0) > 0) {
      assert.ok(opt.inSample.trades < sumOptFoldTrainTrades);
    }
  });
});

describe('Follow-Up Priority 5: CVD provenance consistency, unit compatibility & taker-volume validation', () => {
  it('verifies homogeneous Spot/USD-M/COIN-M windows and rejects mixed provenance, mixed units, invalid bounds, and synthetic spoofed bars', async () => {
    const { evaluateCvdWindow } = await import('../src/engine/quant/agents');
    const t0 = 1700000000000;

    // 1. Homogeneous verified Spot
    const spotBars = [
      normalizeBinanceKline([t0, '100', '105', '99', '103', '50', t0 + 59999, '5000', 10, '32', '3200', '0'], 'spot', 'rest')!,
      normalizeBinanceKline([t0 + 60000, '103', '106', '101', '104', '40', t0 + 119999, '4100', 8, '15', '1550', '0'], 'spot', 'rest')!,
    ];
    const spotEval = evaluateCvdWindow(spotBars, 'spot');
    assert.equal(spotEval.verified, true);
    assert.equal(spotEval.provenance, 'EXCHANGE_TAKER_SPOT');
    assert.equal(spotEval.volumeUnit, 'BASE_ASSET');
    assert.equal(spotEval.cvd, (32 - 18) + (15 - 25));

    // 2. Homogeneous verified USD-M
    const usdmBars = [
      normalizeBinanceKline([t0, '100', '105', '99', '103', '80', t0 + 59999, '8000', 20, '50', '5000', '0'], 'usdm', 'rest')!,
    ];
    const usdmEval = evaluateCvdWindow(usdmBars, 'usdm');
    assert.equal(usdmEval.verified, true);
    assert.equal(usdmEval.provenance, 'EXCHANGE_TAKER_USDM');
    assert.equal(usdmEval.cvd, 20);

    // 3. Homogeneous verified COIN-M contracts
    const coinmBars = [
      normalizeBinanceKline([t0, '50000', '50100', '49900', '50050', '1000', t0 + 59999, '2.0', 100, '600', '1.2', '0'], 'coinm', 'rest')!,
    ];
    const coinmEval = evaluateCvdWindow(coinmBars, 'coinm');
    assert.equal(coinmEval.verified, true);
    assert.equal(coinmEval.provenance, 'EXCHANGE_TAKER_COINM');
    assert.equal(coinmEval.volumeUnit, 'CONTRACTS');
    assert.equal(coinmEval.cvd, 200);

    // 4. Mixed units (Spot base + COIN-M contracts) -> rejected
    const mixedUnits = evaluateCvdWindow([...spotBars, ...coinmBars], 'spot');
    assert.equal(mixedUnits.verified, false);
    assert.equal(mixedUnits.cvd, null);
    assert.equal(mixedUnits.provenance, 'MIXED_VOLUME_UNITS');

    // 5. Mixed market provenance same unit (Spot + USD-M) -> rejected
    const mixedMarkets = evaluateCvdWindow([...spotBars, ...usdmBars], 'spot');
    assert.equal(mixedMarkets.verified, false);
    assert.equal(mixedMarkets.cvd, null);
    assert.equal(mixedMarkets.provenance, 'MIXED_PROVENANCE');

    // 6. Earlier bar missing/unavailable while latest bar verified -> rejected (full window check)
    const missingTakerBar = normalizeBinanceKline([t0, '100', '105', '99', '103', '50', t0 + 59999, '5000', 10, '', '', '0'], 'spot', 'rest')!;
    const mixedMissing = evaluateCvdWindow([missingTakerBar, ...spotBars], 'spot');
    assert.equal(mixedMissing.verified, false);
    assert.equal(mixedMissing.cvd, null);
    assert.equal(mixedMissing.provenance, 'MIXED_PROVENANCE');

    // All missing -> UNAVAILABLE (never verified 0)
    const allMissing = evaluateCvdWindow([missingTakerBar], 'spot');
    assert.equal(allMissing.verified, false);
    assert.equal(allMissing.cvd, null);
    assert.equal(allMissing.provenance, 'UNAVAILABLE');

    // 7. Invalid takerBuy > totalVolume on REST, WS, and raw Bar
    const invalidRest = normalizeBinanceKline(
      [t0, '100', '105', '99', '103', '50', t0 + 59999, '5000', 10, '75', '7500', '0'],
      'spot',
      'rest'
    )!;
    assert.equal(invalidRest.hasVerifiedTakerDelta, false);
    assert.equal(invalidRest.deltaProvenance, 'INVALID_VOLUME_RELATION');
    assert.ok(invalidRest.volumeValidationError);
    assert.equal(evaluateCvdWindow([invalidRest], 'spot').cvd, null);
    assert.equal(evaluateCvdWindow([invalidRest], 'spot').provenance, 'INVALID_VOLUME_RELATION');

    const invalidWs = normalizeWsKline(
      {
        k: {
          t: t0,
          T: t0 + 59999,
          i: '1m',
          o: '100',
          h: '105',
          l: '99',
          c: '103',
          v: '20',
          n: 5,
          x: true,
          q: '2000',
          V: '-5',
          Q: '0',
        },
      },
      'spot'
    )!;
    assert.equal(invalidWs.hasVerifiedTakerDelta, false);
    assert.equal(invalidWs.deltaProvenance, 'INVALID_VOLUME_RELATION');
    assert.ok(invalidWs.volumeValidationError);

    // 8. Spoofed synthetic bar with hasVerifiedTakerDelta: true is still rejected
    const spoofedSynthetic = makeBar(t0, 100, 101, 99, 100, 50, {
      marketType: 'synthetic',
      volumeClass: 'SYNTHETIC_DEMO',
      deltaProvenance: 'SYNTHETIC',
      hasVerifiedTakerDelta: true,
      buyVol: 30,
      sellVol: 20,
      delta: 10,
    });
    const synthEval = evaluateCvdWindow([spoofedSynthetic], 'synthetic');
    assert.equal(synthEval.verified, false);
    assert.equal(synthEval.cvd, null);
    assert.equal(synthEval.provenance, 'SYNTHETIC');
  });
});

describe('Outstanding Defect Priority 1: TPO Initial Balance timestamp alignment & per-bracket incompleteness', () => {
  it('accepts correctly aligned 5m, 15m, and 30m candles as COMPLETE', () => {
    const s = Date.UTC(2025, 0, 10, 0, 0, 0);

    // Aligned 5m (6 + 6 = 12 IB slots + 1 post-IB bar)
    const bars5m = Array.from({ length: 13 }, (_, i) =>
      makeBar(s + i * 300_000, 100 + i, 101 + i, 99 + i, 100.5 + i, 10)
    );
    const tpo5m = calcTpoMarketProfile(bars5m, 24, { expectedStepMs: 300_000 })!;
    assert.equal(tpo5m.status, 'COMPLETE');
    assert.equal(tpo5m.expectedBarsPerBracket, 6);
    assert.deepEqual(tpo5m.ibBracket0Coverage, { present: 6, expected: 6, complete: true });
    assert.deepEqual(tpo5m.ibBracket1Coverage, { present: 6, expected: 6, complete: true });
    assert.equal(tpo5m.missingIbBarCount, 0);

    // Aligned 15m (2 + 2 = 4 IB slots + 1 post-IB bar)
    const bars15m = Array.from({ length: 5 }, (_, i) =>
      makeBar(s + i * 900_000, 200 + i, 202 + i, 198 + i, 201 + i, 20)
    );
    const tpo15m = calcTpoMarketProfile(bars15m, 24, { expectedStepMs: 900_000 })!;
    assert.equal(tpo15m.status, 'COMPLETE');
    assert.equal(tpo15m.expectedBarsPerBracket, 2);
    assert.deepEqual(tpo15m.ibBracket0Coverage, { present: 2, expected: 2, complete: true });
    assert.deepEqual(tpo15m.ibBracket1Coverage, { present: 2, expected: 2, complete: true });
    assert.equal(tpo15m.missingIbBarCount, 0);

    // Aligned 30m (1 + 1 = 2 IB slots + 1 post-IB bar)
    const bars30m = Array.from({ length: 3 }, (_, i) =>
      makeBar(s + i * 1_800_000, 300 + i, 304 + i, 298 + i, 302 + i, 30)
    );
    const tpo30m = calcTpoMarketProfile(bars30m, 24, { expectedStepMs: 1_800_000 })!;
    assert.equal(tpo30m.status, 'COMPLETE');
    assert.equal(tpo30m.expectedBarsPerBracket, 1);
    assert.deepEqual(tpo30m.ibBracket0Coverage, { present: 1, expected: 1, complete: true });
    assert.deepEqual(tpo30m.ibBracket1Coverage, { present: 1, expected: 1, complete: true });
    assert.equal(tpo30m.missingIbBarCount, 0);
  });

  it('rejects misaligned timestamps inside bracket 0 and bracket 1 so they cannot inflate coverage or corrupt IB range', () => {
    const s = Date.UTC(2025, 0, 10, 0, 0, 0);
    const aligned5m = Array.from({ length: 13 }, (_, i) =>
      makeBar(s + i * 300_000, 100, 105, 95, 102, 10)
    );

    // Replace slot 2 (00:10:00) in bracket 0 with misaligned 00:12:00 with extreme high/low
    const misalignedB0 = aligned5m.map((b, i) =>
      i === 2 ? makeBar(s + 12 * 60_000, 100, 999, 1, 100, 10) : b
    );
    const r0 = calcTpoMarketProfile(misalignedB0, 24, { expectedStepMs: 300_000 })!;
    assert.equal(r0.status, 'PARTIAL_IB');
    assert.deepEqual(r0.ibBracket0Coverage, { present: 5, expected: 6, complete: false });
    assert.deepEqual(r0.ibBracket1Coverage, { present: 6, expected: 6, complete: true });
    assert.equal(r0.missingIbBarCount, 1);
    assert.equal(r0.ibHigh, 105);
    assert.equal(r0.ibLow, 95);
    assert.ok(r0.note?.includes('misaligned'));

    // Replace slot 1 (00:35:00) in bracket 1 with misaligned 00:37:30 with extreme high/low
    const misalignedB1 = aligned5m.map((b, i) =>
      i === 7 ? makeBar(s + 37 * 60_000 + 30_000, 100, 888, 2, 100, 10) : b
    );
    const r1 = calcTpoMarketProfile(misalignedB1, 24, { expectedStepMs: 300_000 })!;
    assert.equal(r1.status, 'PARTIAL_IB');
    assert.deepEqual(r1.ibBracket0Coverage, { present: 6, expected: 6, complete: true });
    assert.deepEqual(r1.ibBracket1Coverage, { present: 5, expected: 6, complete: false });
    assert.equal(r1.missingIbBarCount, 1);
    assert.equal(r1.ibHigh, 105);
    assert.equal(r1.ibLow, 95);

    // Sub-millisecond/non-integer misaligned timestamps also rejected
    const floatMisaligned = aligned5m.map((b, i) =>
      i === 0 ? makeBar(s + 1.5, 100, 105, 95, 102, 10) : b
    );
    const rFloat = calcTpoMarketProfile(floatMisaligned, 24, { expectedStepMs: 300_000 })!;
    assert.equal(rFloat.status, 'PARTIAL_IB');
    assert.equal(rFloat.ibBracket0Coverage?.present, 5);
    assert.equal(rFloat.ibBracket0Coverage?.complete, false);

    // Only misaligned bars in bracket 0 + bracket 1 => no valid IB => null
    const allMisaligned = [
      makeBar(s + 2 * 60_000, 100, 105, 95, 102, 10),
      makeBar(s + 32 * 60_000, 100, 105, 95, 102, 10),
    ];
    assert.equal(calcTpoMarketProfile(allMisaligned, 24, { expectedStepMs: 300_000 }), null);
  });

  it('ensures duplicate timestamps and missing candles cannot inflate IB coverage to COMPLETE', () => {
    const s = Date.UTC(2025, 0, 10, 0, 0, 0);

    // 6 bars in bracket 0, but slot 0 duplicated (identical OHLCV) and slot 5 (00:25) missing
    const dupB0 = [
      makeBar(s + 0 * 300_000, 100, 102, 99, 101, 10),
      makeBar(s + 0 * 300_000, 100, 102, 99, 101, 10),
      makeBar(s + 1 * 300_000, 101, 103, 100, 102, 10),
      makeBar(s + 2 * 300_000, 102, 104, 101, 103, 10),
      makeBar(s + 3 * 300_000, 103, 105, 102, 104, 10),
      makeBar(s + 4 * 300_000, 104, 106, 103, 105, 10),
      // Full bracket 1
      ...Array.from({ length: 6 }, (_, i) =>
        makeBar(s + (6 + i) * 300_000, 105, 107, 104, 106, 10)
      ),
    ];
    const rDup = calcTpoMarketProfile(dupB0, 24, { expectedStepMs: 300_000 })!;
    assert.equal(rDup.status, 'PARTIAL_IB');
    assert.deepEqual(rDup.ibBracket0Coverage, { present: 5, expected: 6, complete: false });
    assert.deepEqual(rDup.ibBracket1Coverage, { present: 6, expected: 6, complete: true });
    assert.equal(rDup.missingIbBarCount, 1);

    // Missing candle inside bracket 1 (15m slot 1 missing)
    const missingB1 = [
      makeBar(s + 0 * 900_000, 100, 104, 98, 102, 10),
      makeBar(s + 1 * 900_000, 102, 105, 99, 103, 10),
      makeBar(s + 2 * 900_000, 103, 106, 100, 104, 10),
      // missing s + 3 * 900_000
      makeBar(s + 4 * 900_000, 104, 108, 102, 107, 10),
    ];
    const rMissB1 = calcTpoMarketProfile(missingB1, 24, { expectedStepMs: 900_000 })!;
    assert.equal(rMissB1.status, 'PARTIAL_IB');
    assert.deepEqual(rMissB1.ibBracket0Coverage, { present: 2, expected: 2, complete: true });
    assert.deepEqual(rMissB1.ibBracket1Coverage, { present: 1, expected: 2, complete: false });
    assert.equal(rMissB1.missingIbBarCount, 1);
  });

  it('tracks incomplete candles independently between bracket 0 and bracket 1', () => {
    const s = Date.UTC(2025, 0, 10, 0, 0, 0);
    const base15m = [
      makeBar(s + 0 * 900_000, 100, 103, 99, 102, 10),
      makeBar(s + 1 * 900_000, 102, 105, 100, 103, 10),
      makeBar(s + 2 * 900_000, 103, 106, 101, 104, 10),
      makeBar(s + 3 * 900_000, 104, 107, 102, 105, 10),
    ];

    // Incomplete candle in bracket 0 ONLY
    const incB0 = base15m.map((b, i) => (i === 1 ? { ...b, isIncomplete: true } : b));
    const rIncB0 = calcTpoMarketProfile(incB0, 24, { expectedStepMs: 900_000 })!;
    assert.equal(rIncB0.status, 'PARTIAL_IB');
    assert.equal(rIncB0.ibBracket0Coverage?.complete, false);
    assert.equal(rIncB0.ibBracket1Coverage?.complete, true);
    assert.ok(rIncB0.note?.includes('bracket 0'));
    assert.ok(!rIncB0.note?.includes('bracket 1'));

    // Incomplete candle in bracket 1 ONLY
    const incB1 = base15m.map((b, i) => (i === 2 ? { ...b, isClosed: false } : b));
    const rIncB1 = calcTpoMarketProfile(incB1, 24, { expectedStepMs: 900_000 })!;
    assert.equal(rIncB1.status, 'PARTIAL_IB');
    assert.equal(rIncB1.ibBracket0Coverage?.complete, true);
    assert.equal(rIncB1.ibBracket1Coverage?.complete, false);
    assert.ok(rIncB1.note?.includes('bracket 1'));
    assert.ok(!rIncB1.note?.includes('bracket 0'));

    // Both brackets contain incomplete candles
    const incBoth = base15m.map((b, i) =>
      i === 0 ? { ...b, hasMissingBaseBars: true } : i === 3 ? { ...b, isClosed: false } : b
    );
    const rIncBoth = calcTpoMarketProfile(incBoth, 24, { expectedStepMs: 900_000 })!;
    assert.equal(rIncBoth.status, 'PARTIAL_IB');
    assert.equal(rIncBoth.ibBracket0Coverage?.complete, false);
    assert.equal(rIncBoth.ibBracket1Coverage?.complete, false);
    assert.ok(rIncBoth.note?.includes('bracket 0'));
    assert.ok(rIncBoth.note?.includes('bracket 1'));
  });

  it('enforces exact session boundary timestamps and handles DST spring-forward and fall-back transitions', () => {
    // UTC session boundary check
    const s = Date.UTC(2025, 0, 10, 0, 0, 0);
    const nextSession = s + 86_400_000;
    const boundaryBars = [
      makeBar(s - 1, 100, 999, 1, 100, 10), // prior session -> must be excluded
      makeBar(s, 100, 104, 98, 103, 10), // bracket 0 slot 0 -> included
      makeBar(s + 1_800_000, 103, 106, 101, 105, 10), // bracket 1 slot 0 -> included
      makeBar(s + 3_600_000, 105, 110, 104, 109, 10), // bracket 2 -> range extension UP
      makeBar(nextSession - 1_800_000, 108, 111, 107, 110, 10), // last bar inside session
    ];
    const rBound = calcTpoMarketProfile(boundaryBars, 24, { expectedStepMs: 1_800_000 })!;
    assert.equal(rBound.status, 'COMPLETE');
    assert.equal(rBound.ibHigh, 106);
    assert.equal(rBound.ibLow, 98);
    assert.equal(rBound.rangeExtension, 'UP');

    // DST Spring Forward: 2025-03-08 09:30 EST (14:30 UTC) -> 2025-03-09 09:30 EDT (13:30 UTC) = 23h
    const springStart = Date.UTC(2025, 2, 8, 14, 30, 0);
    const springEnd = Date.UTC(2025, 2, 9, 13, 30, 0);
    const springRes = calcTpoMarketProfile(
      [
        makeBar(springStart, 100, 104, 99, 103, 10),
        makeBar(springStart + 900_000, 103, 105, 101, 104, 10),
        makeBar(springStart + 1_800_000, 104, 106, 102, 105, 10),
        makeBar(springStart + 2_700_000, 105, 107, 103, 106, 10),
      ],
      24,
      { sessionTimezone: 'America/New_York', sessionStartHour: 9, sessionStartMinute: 30, expectedStepMs: 900_000 }
    )!;
    assert.equal(springRes.sessionStartMs, springStart);
    assert.equal(springRes.sessionEndMs, springEnd);
    assert.equal((springRes.sessionEndMs ?? 0) - springRes.sessionStartMs, 23 * 3_600_000);
    assert.equal(springRes.status, 'COMPLETE');

    // DST Fall Back: 2025-11-01 09:30 EDT (13:30 UTC) -> 2025-11-02 09:30 EST (14:30 UTC) = 25h
    const fallStart = Date.UTC(2025, 10, 1, 13, 30, 0);
    const fallEnd = Date.UTC(2025, 10, 2, 14, 30, 0);
    const fallRes = calcTpoMarketProfile(
      [
        makeBar(fallStart, 100, 104, 99, 103, 10),
        makeBar(fallStart + 1_800_000, 103, 106, 101, 105, 10),
        makeBar(fallStart + 3_600_000, 105, 108, 104, 107, 10),
      ],
      24,
      { sessionTimezone: 'America/New_York', sessionStartHour: 9, sessionStartMinute: 30, expectedStepMs: 1_800_000 }
    )!;
    assert.equal(fallRes.sessionStartMs, fallStart);
    assert.equal(fallRes.sessionEndMs, fallEnd);
    assert.equal((fallRes.sessionEndMs ?? 0) - fallRes.sessionStartMs, 25 * 3_600_000);
    assert.equal(fallRes.status, 'COMPLETE');

    // Misaligned bar relative to New York 09:30 open (09:33) is rejected
    const nyMisaligned = calcTpoMarketProfile(
      [
        makeBar(springStart + 3 * 60_000, 100, 999, 1, 100, 10),
        makeBar(springStart + 900_000, 103, 105, 101, 104, 10),
        makeBar(springStart + 1_800_000, 104, 106, 102, 105, 10),
        makeBar(springStart + 2_700_000, 105, 107, 103, 106, 10),
      ],
      24,
      { sessionTimezone: 'America/New_York', sessionStartHour: 9, sessionStartMinute: 30, expectedStepMs: 900_000 }
    )!;
    assert.equal(nyMisaligned.status, 'PARTIAL_IB');
    assert.deepEqual(nyMisaligned.ibBracket0Coverage, { present: 1, expected: 2, complete: false });
    assert.deepEqual(nyMisaligned.ibBracket1Coverage, { present: 2, expected: 2, complete: true });
    assert.equal(nyMisaligned.ibHigh, 107);
    assert.equal(nyMisaligned.ibLow, 101);
  });
});

describe('Final Mandate Priority 1: Misaligned candles must not distort TPO profile', () => {
  it('excludes extreme misaligned candles in bracket 0, bracket 1, and post-IB from POC/VAH/VAL/IB/rangeExtension/amtState', () => {
    const s = Date.UTC(2025, 0, 12, 0, 0, 0);
    // Clean aligned 15m baseline: bracket 0 (slots 0,1), bracket 1 (slots 2,3), bracket 2 (slots 4,5)
    const baselineBars = [
      makeBar(s + 0 * 900_000, 100, 102, 99, 101, 10),
      makeBar(s + 1 * 900_000, 101, 104, 100, 103, 10),
      makeBar(s + 2 * 900_000, 103, 105, 101, 104, 10),
      makeBar(s + 3 * 900_000, 104, 106, 102, 105, 10),
      makeBar(s + 4 * 900_000, 105, 108, 104, 107, 10),
      makeBar(s + 5 * 900_000, 107, 109, 106, 108.5, 10),
    ];
    const baseline = calcTpoMarketProfile(baselineBars, 24, { expectedStepMs: 900_000 })!;
    assert.equal(baseline.status, 'COMPLETE');

    // Extreme misaligned bar in bracket 0 (00:07:00)
    const withMisB0 = [
      ...baselineBars,
      makeBar(s + 7 * 60_000, 100, 10_000, 0.01, 5000, 999),
    ];
    const resB0 = calcTpoMarketProfile(withMisB0, 24, { expectedStepMs: 900_000 })!;
    assert.equal(resB0.tpoPoc, baseline.tpoPoc);
    assert.equal(resB0.tpoVah, baseline.tpoVah);
    assert.equal(resB0.tpoVal, baseline.tpoVal);
    assert.equal(resB0.ibHigh, baseline.ibHigh);
    assert.equal(resB0.ibLow, baseline.ibLow);
    assert.equal(resB0.rangeExtension, baseline.rangeExtension);
    assert.equal(resB0.amtState, baseline.amtState);
    assert.ok(resB0.note?.includes('1 misaligned bar'));

    // Extreme misaligned bar in bracket 1 (00:37:00)
    const withMisB1 = [
      ...baselineBars,
      makeBar(s + 37 * 60_000, 100, 20_000, 0.005, 0.01, 999),
    ];
    const resB1 = calcTpoMarketProfile(withMisB1, 24, { expectedStepMs: 900_000 })!;
    assert.equal(resB1.tpoPoc, baseline.tpoPoc);
    assert.equal(resB1.tpoVah, baseline.tpoVah);
    assert.equal(resB1.tpoVal, baseline.tpoVal);
    assert.equal(resB1.ibHigh, baseline.ibHigh);
    assert.equal(resB1.ibLow, baseline.ibLow);
    assert.equal(resB1.rangeExtension, baseline.rangeExtension);
    assert.equal(resB1.amtState, baseline.amtState);

    // Extreme misaligned bar AFTER Initial Balance (01:22:00, bracket 2)
    // Placed at end of array to also ensure it cannot hijack lastC/amtState!
    const withMisPost = [
      ...baselineBars,
      makeBar(s + 82 * 60_000, 100, 50_000, 0.001, 0.002, 5000),
    ];
    const resPost = calcTpoMarketProfile(withMisPost, 24, { expectedStepMs: 900_000 })!;
    assert.equal(resPost.status, 'COMPLETE');
    assert.equal(resPost.tpoPoc, baseline.tpoPoc);
    assert.equal(resPost.tpoVah, baseline.tpoVah);
    assert.equal(resPost.tpoVal, baseline.tpoVal);
    assert.equal(resPost.ibHigh, baseline.ibHigh);
    assert.equal(resPost.ibLow, baseline.ibLow);
    assert.equal(resPost.rangeExtension, baseline.rangeExtension);
    assert.equal(resPost.amtState, baseline.amtState);
    assert.ok(resPost.note?.includes('1 misaligned bar'));

    // Too few valid candles after excluding misaligned bars => returns null
    const tooFew = [
      makeBar(s + 0 * 900_000, 100, 102, 99, 101, 10),
      makeBar(s + 7 * 60_000, 100, 10_000, 1, 500, 10),
      makeBar(s + 38 * 60_000, 100, 10_000, 1, 500, 10),
    ];
    assert.equal(calcTpoMarketProfile(tooFew, 24, { expectedStepMs: 900_000 }), null);
  });
});

describe('Final Mandate Priority 2: Deterministic duplicate & conflict handling in TPO profile', () => {
  it('consolidates identical duplicate OHLCV records conservatively without inflating coverage', () => {
    const s = Date.UTC(2025, 0, 12, 0, 0, 0);
    const baselineBars = [
      makeBar(s + 0 * 900_000, 100, 102, 99, 101, 10),
      makeBar(s + 1 * 900_000, 101, 104, 100, 103, 10),
      makeBar(s + 2 * 900_000, 103, 105, 101, 104, 10),
      makeBar(s + 3 * 900_000, 104, 106, 102, 105, 10),
      makeBar(s + 4 * 900_000, 105, 108, 104, 107, 10),
    ];
    const baseline = calcTpoMarketProfile(baselineBars, 24, { expectedStepMs: 900_000 })!;

    // Identical duplicate of slot 0 => exact same profile & counts
    const withIdenticalDup = [
      makeBar(s + 0 * 900_000, 100, 102, 99, 101, 10),
      ...baselineBars,
    ];
    const rIdent = calcTpoMarketProfile(withIdenticalDup, 24, { expectedStepMs: 900_000 })!;
    assert.equal(rIdent.status, 'COMPLETE');
    assert.deepEqual(rIdent.ibBracket0Coverage, { present: 2, expected: 2, complete: true });
    assert.deepEqual(rIdent.ibBracket1Coverage, { present: 2, expected: 2, complete: true });
    assert.equal(rIdent.ibHigh, baseline.ibHigh);
    assert.equal(rIdent.ibLow, baseline.ibLow);
    assert.equal(rIdent.tpoPoc, baseline.tpoPoc);
    assert.equal(rIdent.tpoVah, baseline.tpoVah);
    assert.equal(rIdent.tpoVal, baseline.tpoVal);

    // Duplicate timestamp with one complete and one incomplete copy => conservatively preserves incomplete flag
    const withIncompleteDup = [
      makeBar(s + 0 * 900_000, 100, 102, 99, 101, 10, { isClosed: true }),
      makeBar(s + 0 * 900_000, 100, 102, 99, 101, 10, { isClosed: false, hasMissingBaseBars: true }),
      ...baselineBars.slice(1),
    ];
    const rIncDup = calcTpoMarketProfile(withIncompleteDup, 24, { expectedStepMs: 900_000 })!;
    assert.equal(rIncDup.status, 'PARTIAL_IB');
    assert.equal(rIncDup.ibBracket0Coverage?.complete, false);
    assert.equal(rIncDup.ibBracket1Coverage?.complete, true);
    assert.ok(rIncDup.note?.includes('incomplete bar in bracket 0'));

    // Duplicate slot 0 cannot compensate for missing slot 1
    const dupCannotFillMissing = [
      makeBar(s + 0 * 900_000, 100, 102, 99, 101, 10),
      makeBar(s + 0 * 900_000, 100, 102, 99, 101, 10),
      makeBar(s + 2 * 900_000, 103, 105, 101, 104, 10),
      makeBar(s + 3 * 900_000, 104, 106, 102, 105, 10),
    ];
    const rNoInflate = calcTpoMarketProfile(dupCannotFillMissing, 24, { expectedStepMs: 900_000 })!;
    assert.equal(rNoInflate.status, 'PARTIAL_IB');
    assert.deepEqual(rNoInflate.ibBracket0Coverage, { present: 1, expected: 2, complete: false });
    assert.equal(rNoInflate.missingIbBarCount, 1);
  });

  it('excludes entire conflicting duplicate timestamp group (different H/L/O/C/V) from ALL profile calculations', () => {
    const s = Date.UTC(2025, 0, 12, 0, 0, 0);
    // Clean baseline WITHOUT slot 0 (s + 0)
    const withoutSlot0 = [
      makeBar(s + 1 * 900_000, 101, 104, 100, 103, 10),
      makeBar(s + 2 * 900_000, 103, 105, 101, 104, 10),
      makeBar(s + 3 * 900_000, 104, 106, 102, 105, 10),
      makeBar(s + 4 * 900_000, 105, 108, 104, 107, 10),
    ];
    const expectedExcluded = calcTpoMarketProfile(withoutSlot0, 24, { expectedStepMs: 900_000 })!;

    // Inject conflicting OHLCV variants at slot 0 — first OR last would corrupt IB & POC/VA
    const conflicts: Array<[string, Bar, Bar]> = [
      [
        'different high',
        makeBar(s + 0, 100, 500, 99, 101, 10),
        makeBar(s + 0, 100, 999, 99, 101, 10),
      ],
      [
        'different low',
        makeBar(s + 0, 100, 102, 50, 101, 10),
        makeBar(s + 0, 100, 102, 10, 101, 10),
      ],
      [
        'different open',
        makeBar(s + 0, 99.5, 102, 99, 101, 10),
        makeBar(s + 0, 100.5, 102, 99, 101, 10),
      ],
      [
        'different close',
        makeBar(s + 0, 100, 102, 99, 100.5, 10),
        makeBar(s + 0, 100, 102, 99, 101.5, 10),
      ],
      [
        'different volume',
        makeBar(s + 0, 100, 102, 99, 101, 10),
        makeBar(s + 0, 100, 102, 99, 101, 99),
      ],
    ];

    for (const [label, a, b] of conflicts) {
      const res = calcTpoMarketProfile([a, b, ...withoutSlot0], 24, { expectedStepMs: 900_000 })!;
      assert.equal(res.status, 'PARTIAL_IB', `${label}: must be PARTIAL_IB`);
      assert.deepEqual(res.ibBracket0Coverage, { present: 1, expected: 2, complete: false }, `${label}: slot 0 must be excluded`);
      assert.deepEqual(res.ibBracket1Coverage, { present: 2, expected: 2, complete: true }, `${label}: bracket 1 unaffected`);
      assert.equal(res.missingIbBarCount, 1, `${label}: missing count must be 1`);
      assert.equal(res.ibHigh, expectedExcluded.ibHigh, `${label}: ibHigh must match baseline without conflicting ts`);
      assert.equal(res.ibLow, expectedExcluded.ibLow, `${label}: ibLow must match baseline without conflicting ts`);
      assert.equal(res.tpoPoc, expectedExcluded.tpoPoc, `${label}: tpoPoc must match baseline without conflicting ts`);
      assert.equal(res.tpoVah, expectedExcluded.tpoVah, `${label}: tpoVah must match baseline without conflicting ts`);
      assert.equal(res.tpoVal, expectedExcluded.tpoVal, `${label}: tpoVal must match baseline without conflicting ts`);
      assert.ok(res.note?.includes('conflicting duplicate'), `${label}: note must disclose conflicting duplicate`);
    }

    // Reversed input order produces identical deterministic result
    const resOrder1 = calcTpoMarketProfile([conflicts[0][1], conflicts[0][2], ...withoutSlot0], 24, { expectedStepMs: 900_000 })!;
    const resOrder2 = calcTpoMarketProfile([conflicts[0][2], conflicts[0][1], ...withoutSlot0], 24, { expectedStepMs: 900_000 })!;
    assert.deepEqual(resOrder1, resOrder2);
  });
});

describe('Consolidated Final Mandate: TPO inference, OHLCV integrity & order-independent session selection', () => {
  function assertProfileMatchesBaseline(
    actual: ReturnType<typeof calcTpoMarketProfile>,
    baseline: NonNullable<ReturnType<typeof calcTpoMarketProfile>>,
    label: string
  ) {
    assert.ok(actual, `${label}: expected non-null profile`);
    assert.equal(actual.sessionStartMs, baseline.sessionStartMs, `${label}: sessionStartMs`);
    assert.equal(actual.sessionEndMs, baseline.sessionEndMs, `${label}: sessionEndMs`);
    assert.equal(actual.sourceBarStepMs, baseline.sourceBarStepMs, `${label}: sourceBarStepMs`);
    assert.equal(actual.status, baseline.status, `${label}: status`);
    assert.equal(actual.ibHigh, baseline.ibHigh, `${label}: ibHigh`);
    assert.equal(actual.ibLow, baseline.ibLow, `${label}: ibLow`);
    assert.equal(actual.tpoPoc, baseline.tpoPoc, `${label}: tpoPoc`);
    assert.equal(actual.tpoVah, baseline.tpoVah, `${label}: tpoVah`);
    assert.equal(actual.tpoVal, baseline.tpoVal, `${label}: tpoVal`);
    assert.equal(actual.rangeExtension, baseline.rangeExtension, `${label}: rangeExtension`);
    assert.equal(actual.amtState, baseline.amtState, `${label}: amtState`);
    assert.deepEqual(actual.ibBracket0Coverage, baseline.ibBracket0Coverage, `${label}: ibBracket0Coverage`);
    assert.deepEqual(actual.ibBracket1Coverage, baseline.ibBracket1Coverage, `${label}: ibBracket1Coverage`);
  }

  it('produces identical numerical results for out-of-order inputs, invalid trailing candles, and isolated future timestamps', () => {
    const day1 = Date.UTC(2025, 0, 14, 0, 0, 0);
    const day2 = day1 + 86_400_000;
    const day5 = day1 + 4 * 86_400_000;

    // Two clean sessions: Day 1 (older) and Day 2 (latest supported)
    const day1Bars = [
      makeBar(day1 + 0 * 900_000, 90, 92, 89, 91, 10),
      makeBar(day1 + 1 * 900_000, 91, 93, 90, 92, 10),
      makeBar(day1 + 2 * 900_000, 92, 94, 91, 93, 10),
      makeBar(day1 + 3 * 900_000, 93, 95, 92, 94, 10),
    ];
    const day2Bars = [
      makeBar(day2 + 0 * 900_000, 100, 103, 99, 102, 10),
      makeBar(day2 + 1 * 900_000, 102, 105, 101, 104, 10),
      makeBar(day2 + 2 * 900_000, 104, 106, 102, 105, 10),
      makeBar(day2 + 3 * 900_000, 105, 107, 103, 106, 10),
      makeBar(day2 + 4 * 900_000, 106, 110, 105, 109, 10),
      makeBar(day2 + 5 * 900_000, 109, 112, 108, 111, 10),
    ];
    const ordered = [...day1Bars, ...day2Bars];
    const baseline = calcTpoMarketProfile(ordered, 24)!;
    assert.equal(baseline.sessionStartMs, day2);
    assert.equal(baseline.sourceBarStepMs, 900_000);
    assert.equal(baseline.status, 'COMPLETE');

    // Reversed / scrambled input (final element is from Day 1!)
    const scrambled = [...ordered].reverse();
    const resScrambled = calcTpoMarketProfile(scrambled, 24);
    assertProfileMatchesBaseline(resScrambled, baseline, 'out-of-order reversed input');

    const interleaved = [
      day2Bars[5],
      day1Bars[0],
      day2Bars[2],
      day1Bars[3],
      day2Bars[0],
      day2Bars[4],
      day1Bars[1],
      day2Bars[1],
      day2Bars[3],
      day1Bars[2],
    ];
    assertProfileMatchesBaseline(calcTpoMarketProfile(interleaved, 24), baseline, 'out-of-order interleaved input');

    // Invalid final candle on Day 5 (cannot hijack session or timeframe)
    const invalidFinalOnFutureDay = [
      ...ordered,
      makeBar(day5 + 0 * 900_000, 500, 490, 480, 485, 10), // invalid: h < o
    ];
    assertProfileMatchesBaseline(calcTpoMarketProfile(invalidFinalOnFutureDay, 24), baseline, 'invalid trailing future bar');

    // Invalid final candle on Day 1 (cannot move selection back)
    const invalidFinalOlderDay = [
      ...ordered,
      makeBar(day1 + 5 * 900_000, 90, 95, 89, 92, -10), // invalid: negative volume
    ];
    assertProfileMatchesBaseline(calcTpoMarketProfile(invalidFinalOlderDay, 24), baseline, 'invalid trailing older bar');

    // Isolated valid anomalous future timestamp on Day 5 (only 1 bar -> insufficient session)
    const isolatedFuture = [
      ...ordered,
      makeBar(day5, 999, 1010, 990, 1005, 50),
    ];
    assertProfileMatchesBaseline(calcTpoMarketProfile(isolatedFuture, 24), baseline, 'isolated anomalous future bar');

    // Isolated valid bar on Day 5 + 1 misaligned bar on Day 5 (still only 1 aligned bar -> stays on Day 2)
    const isolatedPlusMisalignedFuture = [
      ...ordered,
      makeBar(day5, 999, 1010, 990, 1005, 50),
      makeBar(day5 + 7 * 60_000, 999, 1020, 980, 1000, 50),
    ];
    assertProfileMatchesBaseline(
      calcTpoMarketProfile(isolatedPlusMisalignedFuture, 24),
      baseline,
      'isolated + misaligned future bar'
    );
  });

  it('infers timeframe robustly with duplicates and missing bars, and returns null when evidence is insufficient', () => {
    const s = Date.UTC(2025, 0, 14, 0, 0, 0);

    // 1. Clean 15m baseline without explicit expectedStepMs
    const clean15m = [
      makeBar(s + 0 * 900_000, 100, 102, 99, 101, 10),
      makeBar(s + 1 * 900_000, 101, 104, 100, 103, 10),
      makeBar(s + 2 * 900_000, 103, 105, 101, 104, 10),
      makeBar(s + 3 * 900_000, 104, 106, 102, 105, 10),
      makeBar(s + 4 * 900_000, 105, 108, 104, 107, 10),
    ];
    const base15m = calcTpoMarketProfile(clean15m, 24)!;
    assert.equal(base15m.sourceBarStepMs, 900_000);
    assert.equal(base15m.status, 'COMPLETE');

    // Duplicate timestamps must NOT distort inferred timeframe (previously median of 0-diffs or polluted window)
    const heavilyDuplicated15m = [
      ...clean15m,
      makeBar(s + 0 * 900_000, 100, 102, 99, 101, 10),
      makeBar(s + 0 * 900_000, 100, 102, 99, 101, 10),
      makeBar(s + 1 * 900_000, 101, 104, 100, 103, 10),
      makeBar(s + 2 * 900_000, 103, 105, 101, 104, 10),
      makeBar(s + 3 * 900_000, 104, 106, 102, 105, 10),
    ];
    assertProfileMatchesBaseline(
      calcTpoMarketProfile(heavilyDuplicated15m, 24),
      base15m,
      'duplicate timestamps during timeframe inference'
    );

    // 2. Heavy missing bars on a 5m chart: diffs = [5m, 5m, 15m, 15m, 10m, 10m, 15m]
    // 15m occurs 3x (only 3/7 = 43% multiples < 60%), 5m occurs 2x (7/7 = 100% multiples) => infers 5m!
    const gapped5m = [
      makeBar(s + 0 * 300_000, 100, 101, 99, 100.5, 10), // 00:00
      makeBar(s + 1 * 300_000, 100.5, 102, 100, 101, 10), // +5m
      makeBar(s + 2 * 300_000, 101, 102.5, 100.5, 102, 10), // +5m
      makeBar(s + 5 * 300_000, 102, 103, 101, 102.5, 10), // +15m
      makeBar(s + 8 * 300_000, 102.5, 104, 102, 103, 10), // +15m
      makeBar(s + 10 * 300_000, 103, 105, 102.5, 104, 10), // +10m
      makeBar(s + 12 * 300_000, 104, 106, 103, 105, 10), // +10m
      makeBar(s + 15 * 300_000, 105, 107, 104, 106, 10), // +15m
    ];
    const gapped5mRes = calcTpoMarketProfile(gapped5m, 24)!;
    const gapped5mExplicit = calcTpoMarketProfile(gapped5m, 24, { expectedStepMs: 300_000 })!;
    assert.equal(gapped5mRes.sourceBarStepMs, 300_000);
    assert.equal(gapped5mRes.status, 'PARTIAL_IB');
    assertProfileMatchesBaseline(gapped5mRes, gapped5mExplicit, 'gapped 5m inference matches explicit 5m');

    // 3. Single anomalous interval inserted inside 15m series cannot hijack inference
    const withAnomalousStamp = [
      ...clean15m,
      makeBar(s + 22 * 60_000, 101, 999, 1, 500, 10),
    ];
    const resAnom = calcTpoMarketProfile(withAnomalousStamp, 24)!;
    assertProfileMatchesBaseline(resAnom, base15m, 'anomalous misaligned timestamp ignored in inference');

    // 4. Insufficient evidence => returns null
    const irregular = [
      makeBar(s + 0 * 60_000, 100, 101, 99, 100, 10),
      makeBar(s + 5 * 60_000, 100, 102, 99, 101, 10),
      makeBar(s + 15 * 60_000, 101, 103, 100, 102, 10),
      makeBar(s + 30 * 60_000, 102, 104, 101, 103, 10),
    ];
    assert.equal(calcTpoMarketProfile(irregular, 24), null, 'irregular diffs must return null');

    const singleSub30mInterval = [
      makeBar(s + 0, 100, 102, 99, 101, 10),
      makeBar(s + 900_000, 101, 103, 100, 102, 10),
    ];
    assert.equal(calcTpoMarketProfile(singleSub30mInterval, 24), null, 'single 15m interval lacks repeat evidence');

    // Only 1 valid diff after conflicting duplicate removes middle bar
    const conflictingLeavesTwoSub30m = [
      makeBar(s + 0 * 900_000, 100, 102, 99, 101, 10),
      makeBar(s + 1 * 900_000, 101, 103, 100, 102, 10),
      makeBar(s + 1 * 900_000, 101, 109, 100, 102, 10), // conflicting -> removed
      makeBar(s + 2 * 900_000, 102, 104, 101, 103, 10),
    ];
    assert.equal(calcTpoMarketProfile(conflictingLeavesTwoSub30m, 24), null, 'conflict removing evidence leaves only 1 diff');

    // Explicit expectedStepMs remains authoritative when supplied
    const explicitOnSparse = calcTpoMarketProfile(singleSub30mInterval, 24, { expectedStepMs: 900_000 })!;
    assert.equal(explicitOnSparse.sourceBarStepMs, 900_000);
    assert.equal(explicitOnSparse.status, 'PARTIAL_IB');
    assert.deepEqual(explicitOnSparse.ibBracket0Coverage, { present: 2, expected: 2, complete: true });
    assert.deepEqual(explicitOnSparse.ibBracket1Coverage, { present: 0, expected: 2, complete: false });
  });

  it('rejects every invalid OHLC relationship, negative volume, and non-finite OHLCV value before profile calculations', () => {
    const s = Date.UTC(2025, 0, 14, 0, 0, 0);
    const validWithoutSlot0 = [
      makeBar(s + 1 * 900_000, 101, 104, 100, 103, 10),
      makeBar(s + 2 * 900_000, 103, 105, 101, 104, 10),
      makeBar(s + 3 * 900_000, 104, 106, 102, 105, 10),
      makeBar(s + 4 * 900_000, 105, 108, 104, 107, 10),
      makeBar(s + 5 * 900_000, 107, 109, 106, 108, 10),
    ];
    const baseline = calcTpoMarketProfile(validWithoutSlot0, 24, { expectedStepMs: 900_000 })!;
    assert.deepEqual(baseline.ibBracket0Coverage, { present: 1, expected: 2, complete: false });

    const invalidCases: Array<[string, Bar]> = [
      ['h < o', makeBar(s + 0, 110, 105, 95, 100, 10)],
      ['h < c', makeBar(s + 0, 100, 105, 95, 112, 10)],
      ['l > o', makeBar(s + 0, 90, 105, 95, 100, 10)],
      ['l > c', makeBar(s + 0, 100, 105, 95, 88, 10)],
      ['h < l', makeBar(s + 0, 100, 90, 110, 100, 10)],
      ['negative volume', makeBar(s + 0, 100, 500, 1, 102, -0.01)],
      ['NaN open', makeBar(s + 0, Number.NaN, 500, 1, 102, 10)],
      ['NaN high', makeBar(s + 0, 100, Number.NaN, 1, 102, 10)],
      ['NaN low', makeBar(s + 0, 100, 500, Number.NaN, 102, 10)],
      ['NaN close', makeBar(s + 0, 100, 500, 1, Number.NaN, 10)],
      ['NaN volume', makeBar(s + 0, 100, 500, 1, 102, Number.NaN)],
      ['Infinity high', makeBar(s + 0, 100, Number.POSITIVE_INFINITY, 1, 102, 10)],
      ['-Infinity low', makeBar(s + 0, 100, 500, Number.NEGATIVE_INFINITY, 102, 10)],
      ['Infinity volume', makeBar(s + 0, 100, 500, 1, 102, Number.POSITIVE_INFINITY)],
      ['NaN timestamp', makeBar(Number.NaN, 100, 500, 1, 102, 10)],
      ['Infinity timestamp', makeBar(Number.POSITIVE_INFINITY, 100, 500, 1, 102, 10)],
    ];

    for (const [label, badBar] of invalidCases) {
      const res = calcTpoMarketProfile([badBar, ...validWithoutSlot0], 24, { expectedStepMs: 900_000 });
      assertProfileMatchesBaseline(res, baseline, `invalid bar excluded (${label})`);
    }

    // Invalid bar placed at the end also cannot hijack session or amtState
    for (const [label, badBar] of invalidCases) {
      const res = calcTpoMarketProfile([...validWithoutSlot0, badBar], 24, { expectedStepMs: 900_000 });
      assertProfileMatchesBaseline(res, baseline, `trailing invalid bar excluded (${label})`);
    }
  });

  it('preserves DST spring-forward and fall-back session boundaries under out-of-order inputs and anomalous timestamps', () => {
    // Spring Forward: 2025-03-08 09:30 EST (14:30 UTC) -> 2025-03-09 09:30 EDT (13:30 UTC) = 23h
    const springStart = Date.UTC(2025, 2, 8, 14, 30, 0);
    const springEnd = Date.UTC(2025, 2, 9, 13, 30, 0);
    const springBars = [
      makeBar(springStart + 0 * 900_000, 100, 104, 99, 103, 10),
      makeBar(springStart + 1 * 900_000, 103, 105, 101, 104, 10),
      makeBar(springStart + 2 * 900_000, 104, 106, 102, 105, 10),
      makeBar(springStart + 3 * 900_000, 105, 107, 103, 106, 10),
      makeBar(springStart + 4 * 900_000, 106, 109, 105, 108, 10),
    ];
    const springBase = calcTpoMarketProfile(springBars, 24, {
      sessionTimezone: 'America/New_York',
      sessionStartHour: 9,
      sessionStartMinute: 30,
    })!;
    assert.equal(springBase.sessionStartMs, springStart);
    assert.equal(springBase.sessionEndMs, springEnd);
    assert.equal((springBase.sessionEndMs ?? 0) - springBase.sessionStartMs, 23 * 3_600_000);

    const springNoisy = [
      springBars[4],
      springBars[1],
      makeBar(springEnd + 86_400_000, 999, 1000, 990, 995, 50), // isolated future bar
      springBars[0],
      springBars[3],
      springBars[2],
      makeBar(springEnd + 1800_000, 50, 40, 30, 35, 10), // invalid OHLC trailing bar
    ];
    assertProfileMatchesBaseline(
      calcTpoMarketProfile(springNoisy, 24, {
        sessionTimezone: 'America/New_York',
        sessionStartHour: 9,
        sessionStartMinute: 30,
      }),
      springBase,
      'DST spring-forward noisy & out-of-order'
    );

    // Fall Back: 2025-11-01 09:30 EDT (13:30 UTC) -> 2025-11-02 09:30 EST (14:30 UTC) = 25h
    const fallStart = Date.UTC(2025, 10, 1, 13, 30, 0);
    const fallEnd = Date.UTC(2025, 10, 2, 14, 30, 0);
    const fallBars = [
      makeBar(fallStart + 0 * 1_800_000, 100, 104, 99, 103, 10),
      makeBar(fallStart + 1 * 1_800_000, 103, 106, 101, 105, 10),
      makeBar(fallStart + 2 * 1_800_000, 105, 108, 104, 107, 10),
    ];
    const fallBase = calcTpoMarketProfile(fallBars, 24, {
      sessionTimezone: 'America/New_York',
      sessionStartHour: 9,
      sessionStartMinute: 30,
    })!;
    assert.equal(fallBase.sessionStartMs, fallStart);
    assert.equal(fallBase.sessionEndMs, fallEnd);
    assert.equal((fallBase.sessionEndMs ?? 0) - fallBase.sessionStartMs, 25 * 3_600_000);

    const fallNoisy = [
      fallBars[2],
      makeBar(fallEnd + 2 * 86_400_000, 300, 310, 290, 305, 20), // isolated future bar
      fallBars[0],
      fallBars[1],
    ];
    assertProfileMatchesBaseline(
      calcTpoMarketProfile(fallNoisy, 24, {
        sessionTimezone: 'America/New_York',
        sessionStartHour: 9,
        sessionStartMinute: 30,
      }),
      fallBase,
      'DST fall-back noisy & out-of-order'
    );
  });
});

describe('Final Timeframe Inference Correction: coverage-first candidate selection', () => {
  it('Test A: infers 15m (900000ms) for observed sequence 15, 30, 30, 30, 15, 30, 30 minutes instead of 30m', () => {
    const s = Date.UTC(2025, 0, 16, 0, 0, 0);
    // Cumulative offsets (minutes): 0, 15, 45, 75, 105, 120, 150, 180
    // Observed diffs (minutes): 15, 30, 30, 30, 15, 30, 30 (30m repeats 5x, 15m repeats 2x and explains 7/7)
    // Bracket 0 (00:00..00:29): present at 00:00 and 00:15 => 2/2 complete
    // Bracket 1 (00:30..00:59): present only at 00:45 (missing 00:30) => 1/2 incomplete
    const offsetsMin = [0, 15, 45, 75, 105, 120, 150, 180];
    const bars = offsetsMin.map((m, i) =>
      makeBar(s + m * 60_000, 100 + i, 102 + i, 99 + i, 101 + i, 10)
    );

    const inferred = calcTpoMarketProfile(bars, 24)!;
    const explicit = calcTpoMarketProfile(bars, 24, { expectedStepMs: 900_000 })!;

    assert.equal(inferred.sourceBarStepMs, 900_000);
    assert.equal(inferred.isExact30m, false);
    assert.equal(inferred.expectedBarsPerBracket, 2);
    assert.deepEqual(inferred.ibBracket0Coverage, { present: 2, expected: 2, complete: true });
    assert.deepEqual(inferred.ibBracket1Coverage, { present: 1, expected: 2, complete: false });
    assert.equal(inferred.missingIbBarCount, 1);
    assert.equal(inferred.status, 'PARTIAL_IB');
    assert.equal(inferred.ibHigh, 104); // slots 00:00 (h=102), 00:15 (h=103), 00:45 (h=104)
    assert.equal(inferred.ibLow, 99);
    assert.equal(inferred.tpoPoc, explicit.tpoPoc);
    assert.equal(inferred.tpoVah, explicit.tpoVah);
    assert.equal(inferred.tpoVal, explicit.tpoVal);
    assert.equal(inferred.rangeExtension, explicit.rangeExtension);
    assert.equal(inferred.amtState, explicit.amtState);
  });

  it('Test B: continues inferring 5m (300000ms) for the heavily gapped 5-minute series', () => {
    const s = Date.UTC(2025, 0, 16, 0, 0, 0);
    // Diffs (minutes): 5, 5, 15, 15, 10, 10, 15
    const offsetsMin = [0, 5, 10, 25, 40, 50, 60, 75];
    const bars = offsetsMin.map((m, i) =>
      makeBar(s + m * 60_000, 200 + i, 201.5 + i, 199.5 + i, 201 + i, 15)
    );

    const inferred = calcTpoMarketProfile(bars, 24)!;
    const explicit = calcTpoMarketProfile(bars, 24, { expectedStepMs: 300_000 })!;

    assert.equal(inferred.sourceBarStepMs, 300_000);
    assert.equal(inferred.expectedBarsPerBracket, 6);
    assert.deepEqual(inferred.ibBracket0Coverage, { present: 4, expected: 6, complete: false });
    assert.deepEqual(inferred.ibBracket1Coverage, { present: 2, expected: 6, complete: false });
    assert.equal(inferred.missingIbBarCount, 6);
    assert.equal(inferred.status, 'PARTIAL_IB');
    assert.equal(inferred.ibHigh, explicit.ibHigh);
    assert.equal(inferred.ibLow, explicit.ibLow);
    assert.equal(inferred.tpoPoc, explicit.tpoPoc);
    assert.equal(inferred.tpoVah, explicit.tpoVah);
    assert.equal(inferred.tpoVal, explicit.tpoVal);
  });

  it('Test C: conflicting duplicate timestamps cannot cause inference to jump to a larger interval', () => {
    const s = Date.UTC(2025, 0, 16, 0, 0, 0);
    // Clean 15m timestamps: 0, 15, 30, 45*, 60, 90, 120, 150, 180
    // After excluding conflicting 45*, surviving diffs are: 15, 15, 30, 30, 30, 30, 30 (30m repeats 5x, 15m explains 7/7)
    const bars = [
      makeBar(s + 0 * 60_000, 100, 102, 99, 101, 10),
      makeBar(s + 15 * 60_000, 101, 103, 100, 102, 10),
      makeBar(s + 30 * 60_000, 102, 104, 101, 103, 10),
      makeBar(s + 45 * 60_000, 103, 105, 102, 104, 10), // conflicting
      makeBar(s + 45 * 60_000, 103, 999, 102, 104, 10), // conflicting -> excluded group
      makeBar(s + 60 * 60_000, 104, 106, 103, 105, 10),
      makeBar(s + 90 * 60_000, 105, 107, 104, 106, 10),
      makeBar(s + 120 * 60_000, 106, 108, 105, 107, 10),
      makeBar(s + 150 * 60_000, 107, 109, 106, 108, 10),
      makeBar(s + 180 * 60_000, 108, 110, 107, 109, 10),
    ];

    const inferred = calcTpoMarketProfile(bars, 24)!;
    const explicit = calcTpoMarketProfile(bars, 24, { expectedStepMs: 900_000 })!;

    assert.equal(inferred.sourceBarStepMs, 900_000);
    assert.equal(inferred.expectedBarsPerBracket, 2);
    assert.deepEqual(inferred.ibBracket0Coverage, { present: 2, expected: 2, complete: true });
    assert.deepEqual(inferred.ibBracket1Coverage, { present: 1, expected: 2, complete: false });
    assert.equal(inferred.missingIbBarCount, 1);
    assert.equal(inferred.status, 'PARTIAL_IB');
    assert.equal(inferred.ibHigh, 104); // extreme 999 conflict excluded
    assert.equal(inferred.ibLow, 99);
    assert.equal(inferred.tpoPoc, explicit.tpoPoc);
    assert.equal(inferred.tpoVah, explicit.tpoVah);
    assert.equal(inferred.tpoVal, explicit.tpoVal);
    assert.ok(inferred.note?.includes('conflicting duplicate'));
  });

  it('Test D: returns null for ambiguous or insufficiently supported timeframe observations', () => {
    const s = Date.UTC(2025, 0, 16, 0, 0, 0);

    // Equal non-divisible repeated gaps: diffs = [10, 10, 15, 15] -> neither meets 60% coverage
    const ambiguous = [0, 10, 20, 35, 50].map((m, i) =>
      makeBar(s + m * 60_000, 100 + i, 102 + i, 99 + i, 101 + i, 10)
    );
    assert.equal(calcTpoMarketProfile(ambiguous, 24), null);

    // No repeated interval: diffs = [5, 10, 15, 30]
    const noRepeat = [0, 5, 15, 30, 60].map((m, i) =>
      makeBar(s + m * 60_000, 100 + i, 102 + i, 99 + i, 101 + i, 10)
    );
    assert.equal(calcTpoMarketProfile(noRepeat, 24), null);

    // Dominant non-30m-divisor interval: diffs = [20, 20, 20, 20]
    const nonDivisor = [0, 20, 40, 60, 80].map((m, i) =>
      makeBar(s + m * 60_000, 100 + i, 102 + i, 99 + i, 101 + i, 10)
    );
    assert.equal(calcTpoMarketProfile(nonDivisor, 24), null);

    // Dominant >30m interval: diffs = [60, 60, 60, 60]
    const hourly = [0, 60, 120, 180, 240].map((m, i) =>
      makeBar(s + m * 60_000, 100 + i, 102 + i, 99 + i, 101 + i, 10)
    );
    assert.equal(calcTpoMarketProfile(hourly, 24), null);
  });

  it('Test E: preserves explicit expectedStepMs override over inferred timeframe', () => {
    const s = Date.UTC(2025, 0, 16, 0, 0, 0);
    // Series whose inferred step is 15m (900_000 ms), with all timestamps also aligned to 5m (300_000 ms)
    const offsetsMin = [0, 15, 45, 75, 105, 120, 150, 180];
    const bars = offsetsMin.map((m, i) =>
      makeBar(s + m * 60_000, 100 + i, 102 + i, 99 + i, 101 + i, 10)
    );

    const inferred15m = calcTpoMarketProfile(bars, 24)!;
    assert.equal(inferred15m.sourceBarStepMs, 900_000);
    assert.equal(inferred15m.expectedBarsPerBracket, 2);

    const overridden5m = calcTpoMarketProfile(bars, 24, { expectedStepMs: 300_000 })!;
    assert.equal(overridden5m.sourceBarStepMs, 300_000);
    assert.equal(overridden5m.expectedBarsPerBracket, 6);
    assert.deepEqual(overridden5m.ibBracket0Coverage, { present: 2, expected: 6, complete: false });
    assert.deepEqual(overridden5m.ibBracket1Coverage, { present: 1, expected: 6, complete: false });
    assert.equal(overridden5m.missingIbBarCount, 9);
    assert.equal(overridden5m.status, 'PARTIAL_IB');
    assert.equal(overridden5m.ibHigh, inferred15m.ibHigh);
    assert.equal(overridden5m.ibLow, inferred15m.ibLow);
    assert.equal(overridden5m.tpoPoc, inferred15m.tpoPoc);
    assert.equal(overridden5m.tpoVah, inferred15m.tpoVah);
    assert.equal(overridden5m.tpoVal, inferred15m.tpoVal);

    // Invalid explicit expectedStepMs still returns null even when inference would succeed
    assert.equal(calcTpoMarketProfile(bars, 24, { expectedStepMs: 1_200_000 }), null);
  });

  it('Test F: rejects ambiguous repeated non-multiple interval patterns (including 10, 10, 10, 10, 15, 15 minutes)', () => {
    const s = Date.UTC(2025, 0, 16, 0, 0, 0);
    const buildFromDiffs = (diffsMin: number[]) => {
      const bars: Bar[] = [makeBar(s, 100, 102, 99, 101, 10)];
      let cur = 0;
      for (let i = 0; i < diffsMin.length; i++) {
        cur += diffsMin[i];
        bars.push(makeBar(s + cur * 60_000, 101 + i, 103 + i, 100 + i, 102 + i, 10));
      }
      return bars;
    };

    // Primary mandate pattern: 10, 10, 10, 10, 15, 15 minutes (could be 5m with missing bars)
    const pattern10and15 = buildFromDiffs([10, 10, 10, 10, 15, 15]);
    assert.equal(calcTpoMarketProfile(pattern10and15, 24), null, '10,10,10,10,15,15 must not infer 10m');

    // Explicit expectedStepMs: 5m (300_000 ms) remains authoritative on the exact same bars
    const explicit5m = calcTpoMarketProfile(pattern10and15, 24, { expectedStepMs: 300_000 })!;
    assert.equal(explicit5m.sourceBarStepMs, 300_000);
    assert.equal(explicit5m.expectedBarsPerBracket, 6);
    assert.equal(explicit5m.status, 'PARTIAL_IB');

    // Additional ambiguous competing repeated non-multiple combinations
    assert.equal(
      calcTpoMarketProfile(buildFromDiffs([10, 10, 10, 10, 15, 15, 20, 20]), 24),
      null,
      '10,10,10,10,15,15,20,20 must return null'
    );
    assert.equal(
      calcTpoMarketProfile(buildFromDiffs([15, 15, 15, 15, 10, 10]), 24),
      null,
      '15,15,15,15,10,10 must return null'
    );
    assert.equal(
      calcTpoMarketProfile(buildFromDiffs([10, 10, 10, 15, 15, 15]), 24),
      null,
      '10,10,10,15,15,15 must return null'
    );
    assert.equal(
      calcTpoMarketProfile(buildFromDiffs([15, 15, 15, 15, 15, 15, 12, 12]), 24),
      null,
      '15x6 + 12x2 must return null'
    );
  });
});


