import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { transientInteractionStore } from '../src/engine/transientStore';
import { computeScannerMetrics } from '../src/engine/scanner/metrics';
import { compileMevoScript, executeMevoScript } from '../src/engine/mevoscript/runtime';
import type { Bar, SymbolMetadata } from '../src/types/mevo';

function makeBars(count: number, baseTs = 1_700_000_000_000, stepMs = 3_600_000): Bar[] {
  const bars: Bar[] = [];
  let px = 100;
  for (let i = 0; i < count; i++) {
    const o = px;
    const c = px + (i % 2 === 0 ? 1.2 : -0.7);
    const h = Math.max(o, c) + 0.5;
    const l = Math.min(o, c) - 0.5;
    bars.push({
      t: baseTs + i * stepMs,
      o,
      h,
      l,
      c,
      v: 1000 + i * 10,
      buyVol: 500 + i * 5,
      sellVol: 500 + i * 5,
      delta: 0,
      isClosed: true,
    });
    px = c;
  }
  return bars;
}

describe('Consolidation fixes verification', () => {
  it('transientInteractionStore suppresses duplicate hover notifications', () => {
    const chartId = 'test-hover-dedup';
    let calls = 0;
    const unsub = transientInteractionStore.subscribeHover(chartId, () => {
      calls++;
    });

    try {
      transientInteractionStore.clearHover(chartId);
      assert.equal(calls, 0);

      transientInteractionStore.setHover(chartId, 10, 120, 45, 1_700_000_000_000);
      assert.equal(calls, 1);

      // Identical values should not notify again
      transientInteractionStore.setHover(chartId, 10, 120, 45, 1_700_000_000_000);
      assert.equal(calls, 1);

      // Changing any field notifies
      transientInteractionStore.setHover(chartId, 11, 120, 45, 1_700_000_000_000);
      assert.equal(calls, 2);

      // Clearing notifies once
      transientInteractionStore.setHover(chartId, null, null);
      assert.equal(calls, 3);
      transientInteractionStore.setHover(chartId, null, null);
      assert.equal(calls, 3);
    } finally {
      unsub();
      transientInteractionStore.clearHover(chartId);
    }
  });

  it('transientInteractionStore suppresses duplicate shared crosshair notifications', () => {
    let calls = 0;
    const unsub = transientInteractionStore.subscribeSharedCrosshair(() => {
      calls++;
    });

    try {
      transientInteractionStore.setSharedCrosshair(null);
      const startCalls = calls;

      transientInteractionStore.setSharedCrosshair({
        ts: 1_700_000_000_000,
        sourceChartId: 'c1',
        sourceIdx: 5,
        ratio: 0.5,
      });
      assert.equal(calls, startCalls + 1);

      transientInteractionStore.setSharedCrosshair({
        ts: 1_700_000_000_000,
        sourceChartId: 'c1',
        sourceIdx: 5,
        ratio: 0.5,
      });
      assert.equal(calls, startCalls + 1);

      transientInteractionStore.setSharedCrosshair({
        ts: 1_700_000_003_600,
        sourceChartId: 'c1',
        sourceIdx: 6,
        ratio: 0.55,
      });
      assert.equal(calls, startCalls + 2);

      transientInteractionStore.clearSharedCrosshair();
      assert.equal(calls, startCalls + 3);
      transientInteractionStore.clearSharedCrosshair();
      assert.equal(calls, startCalls + 3);
    } finally {
      unsub();
    }
  });

  it('scanner metrics leaves providerId as unknown when not explicitly supplied', () => {
    const bars = makeBars(40);
    const meta: SymbolMetadata = {
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      name: 'Bitcoin / Tether',
      marketType: 'spot',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      contractType: 'SPOT',
      status: 'TRADING',
      pricePrecision: 2,
      quantityPrecision: 4,
      exchange: 'UNKNOWN',
    };

    const inferredResult = computeScannerMetrics({
      meta,
      timeframe: '1h',
      higherTimeframe: null,
      bars,
      htfBars: [],
      ticker: null,
      trades: [],
      orderBook: null,
      benchmarkBars: [],
      lookbackBars: 40,
      nowMs: bars[bars.length - 1].t + 60_000,
      isLiveFeed: true,
    });
    assert.equal(inferredResult.providerId, 'unknown');

    const explicitResult = computeScannerMetrics({
      meta,
      timeframe: '1h',
      higherTimeframe: null,
      bars,
      htfBars: [],
      ticker: null,
      trades: [],
      orderBook: null,
      benchmarkBars: [],
      lookbackBars: 40,
      nowMs: bars[bars.length - 1].t + 60_000,
      isLiveFeed: true,
      providerId: 'binance-spot',
    });
    assert.equal(explicitResult.providerId, 'binance-spot');

    const csvResult = computeScannerMetrics({
      meta: { ...meta, marketType: 'csv', contractType: 'IMPORTED' },
      timeframe: '1h',
      higherTimeframe: null,
      bars,
      htfBars: [],
      ticker: null,
      trades: [],
      orderBook: null,
      benchmarkBars: [],
      lookbackBars: 40,
      nowMs: bars[bars.length - 1].t + 60_000,
      isLiveFeed: false,
    });
    assert.equal(csvResult.providerId, 'local-csv');
  });

  it('MEVO Script runtime blocks prototype traversal while preserving built-in namespaces', () => {
    const bars = makeBars(25);
    const source = `//@version=1
indicator("Proto Guard Test", overlay = true)
p = math.prototype
mt = syminfo.mintick
plot(iff(p == na, mt, -1), title = "Safe")
`;
    const compiled = compileMevoScript(source);
    assert.equal(compiled.isValid, true);
    const res = executeMevoScript(compiled, bars, {}, { symbol: 'BTCUSDT', mintick: 0.25, pointvalue: 1 });
    assert.equal(res.success, true);
    assert.equal(res.plots.length, 1);
    const lastVal = res.plots[0].values[res.plots[0].values.length - 1];
    assert.equal(lastVal, 0.25);

    // Also verify parser rejects __proto__ and constructor property access
    const protoCompile = compileMevoScript('//@version=1\nindicator("T", overlay = true)\np = math.__proto__\nplot(p)');
    assert.equal(protoCompile.isValid, false);
  });

  it('Correction 1: computeBarsSignature detects first, last, middle, arbitrary, volume, insert, remove, reorder, and flag mutations', async () => {
    const { computeBarsSignature } = await import('../src/engine/perfCache');
    const base = makeBars(40);
    const sigBase = computeBarsSignature(base);

    // 1. Unchanged dataset produces identical signature
    assert.equal(computeBarsSignature(base.map((b) => ({ ...b }))), sigBase);
    // 2. First candle change
    assert.notEqual(computeBarsSignature(base.map((b, i) => (i === 0 ? { ...b, c: b.c + 0.0001 } : b))), sigBase);
    // 3. Last candle change
    assert.notEqual(computeBarsSignature(base.map((b, i) => (i === 39 ? { ...b, h: b.h + 0.01 } : b))), sigBase);
    // 4. Middle candle change
    assert.notEqual(computeBarsSignature(base.map((b, i) => (i === 20 ? { ...b, l: b.l - 0.01 } : b))), sigBase);
    // 5. Arbitrary historical candle changes (e.g., index 3 and 17)
    assert.notEqual(computeBarsSignature(base.map((b, i) => (i === 3 ? { ...b, o: b.o + 0.005 } : b))), sigBase);
    assert.notEqual(computeBarsSignature(base.map((b, i) => (i === 17 ? { ...b, c: b.c - 0.005 } : b))), sigBase);
    // 6. Volume and order-flow mutations at arbitrary historical index
    assert.notEqual(computeBarsSignature(base.map((b, i) => (i === 7 ? { ...b, v: b.v + 1 } : b))), sigBase);
    assert.notEqual(computeBarsSignature(base.map((b, i) => (i === 7 ? { ...b, buyVol: b.buyVol + 1 } : b))), sigBase);
    assert.notEqual(computeBarsSignature(base.map((b, i) => (i === 7 ? { ...b, sellVol: b.sellVol + 1 } : b))), sigBase);
    assert.notEqual(computeBarsSignature(base.map((b, i) => (i === 39 ? { ...b, delta: 42 } : b))), sigBase);
    // Provenance / bar-close / completeness flags
    assert.notEqual(computeBarsSignature(base.map((b, i) => (i === 39 ? { ...b, isClosed: false } : b))), sigBase);
    assert.notEqual(computeBarsSignature(base.map((b, i) => (i === 10 ? { ...b, isResampled: true } : b))), sigBase);
    assert.notEqual(computeBarsSignature(base.map((b, i) => (i === 10 ? { ...b, isIncomplete: true } : b))), sigBase);
    assert.notEqual(computeBarsSignature(base.map((b, i) => (i === 10 ? { ...b, hasMissingBaseBars: true } : b))), sigBase);
    assert.notEqual(computeBarsSignature(base.map((b, i) => (i === 10 ? { ...b, missingBaseBarCount: 3 } : b))), sigBase);
    assert.notEqual(computeBarsSignature(base.map((b, i) => (i === 15 ? { ...b, hasVerifiedTakerDelta: true } : b))), sigBase);
    assert.notEqual(computeBarsSignature(base.map((b, i) => (i === 15 ? { ...b, deltaProvenance: 'EXCHANGE_TAKER_BASE' } : b))), sigBase);
    assert.notEqual(computeBarsSignature(base.map((b, i) => (i === 15 ? { ...b, volumeClass: 'ACTUAL_EXCHANGE_BASE' } : b))), sigBase);
    assert.notEqual(computeBarsSignature(base.map((b, i) => (i === 15 ? { ...b, sourceLayer: 'ws' } : b))), sigBase);
    assert.notEqual(computeBarsSignature(base.map((b, i) => (i === 15 ? { ...b, volumeValidationError: 'taker_exceeds_total' } : b))), sigBase);
    // Changing between distinct provenance enum values produces distinct signatures
    const sigProvA = computeBarsSignature(base.map((b, i) => (i === 5 ? { ...b, deltaProvenance: 'ESTIMATED' } : b)));
    const sigProvB = computeBarsSignature(base.map((b, i) => (i === 5 ? { ...b, deltaProvenance: 'EXCHANGE_TAKER_BASE' } : b)));
    assert.notEqual(sigProvA, sigProvB);
    // Presentation-only rawOpenTime duplicate string is intentionally excluded
    assert.equal(computeBarsSignature(base.map((b, i) => (i === 5 ? { ...b, rawOpenTime: '1700000000000' } : b))), sigBase);
    // 7. Insert & remove
    assert.notEqual(computeBarsSignature([...base, { ...base[39], t: base[39].t + 3_600_000 }]), sigBase);
    assert.notEqual(computeBarsSignature(base.slice(0, 39)), sigBase);
    // 8. Reordering identical candles changes signature
    const reordered = [...base];
    const tmp = reordered[11];
    reordered[11] = reordered[12];
    reordered[12] = tmp;
    assert.notEqual(computeBarsSignature(reordered), sigBase);
  });

  it('Correction 1: IndicatorCache isolates charts (including :: IDs), parameters, and enforces LRU eviction', async () => {
    const { IndicatorCache, computeBarsSignature } = await import('../src/engine/perfCache');
    const cache = new IndicatorCache(3);
    const bars = makeBars(20);
    const sig = computeBarsSignature(bars);

    let computes = 0;
    const fn = (val: number) => () => {
      computes++;
      return val;
    };

    // Unchanged repeat hits cache
    assert.deepEqual(cache.getOrCompute('chart::a', 'ema:20', sig, fn(1)), { value: 1, hit: false });
    assert.deepEqual(cache.getOrCompute('chart::a', 'ema:20', sig, fn(999)), { value: 1, hit: true });
    assert.equal(computes, 1);

    // Different chart ID cannot collide
    assert.deepEqual(cache.getOrCompute('chart::b', 'ema:20', sig, fn(2)), { value: 2, hit: false });
    // Different indicator parameters cannot collide
    assert.deepEqual(cache.getOrCompute('chart::a', 'ema:50', sig, fn(3)), { value: 3, hit: false });

    // Refresh 'chart::a' ema:20 so 'chart::b' ema:20 becomes LRU
    assert.equal(cache.getOrCompute('chart::a', 'ema:20', sig, fn(1)).hit, true);

    // Insert 4th entry -> evicts 'chart::b' ema:20
    assert.deepEqual(cache.getOrCompute('chart::c', 'rsi:14', sig, fn(4)), { value: 4, hit: false });
    assert.equal(cache.getStats().entries, 3);
    assert.equal(cache.getOrCompute('chart::b', 'ema:20', sig, fn(22)).hit, false);
    assert.equal(cache.getOrCompute('chart::a', 'ema:20', sig, fn(1)).hit, true);

    // Clearing chart with '::' in ID removes only that chart's entries
    cache.clearChartCache('chart::a');
    assert.equal(cache.getOrCompute('chart::a', 'ema:20', sig, fn(11)).hit, false);
  });

  it('Correction 2: resolveEffectiveChartBg & storage preserve explicit custom backgrounds across themes', async () => {
    const { resolveEffectiveChartBg } = await import('../src/engine/chartRenderer');
    const { createDefaultSettings, resolveChartPreferences, validateAndMigrateSettings } = await import('../src/engine/storage');

    // 1. Modern default background
    assert.deepEqual(resolveEffectiveChartBg('#090E1B', false, false), { isCustom: false, fill: '#0B0C14' });
    // 2. Legacy default background
    assert.deepEqual(resolveEffectiveChartBg('#090E1B', false, true), { isCustom: false, fill: '#090E1B' });
    // 3. Explicit custom background
    assert.deepEqual(resolveEffectiveChartBg('#1A1625', true, false), { isCustom: true, fill: '#1A1625' });
    assert.deepEqual(resolveEffectiveChartBg('#1A1625', true, true), { isCustom: true, fill: '#1A1625' });
    // 4. Explicit custom equal to '#090E1B' honored even in Modern mode
    assert.deepEqual(resolveEffectiveChartBg('#090E1B', true, false), { isCustom: true, fill: '#090E1B' });
    // 5. Explicit custom (and legacy undefined-flag) equal to '#0B0C14' honored even in Legacy mode
    assert.deepEqual(resolveEffectiveChartBg('#0B0C14', true, true), { isCustom: true, fill: '#0B0C14' });
    assert.deepEqual(resolveEffectiveChartBg('#0B0C14', undefined, true), { isCustom: true, fill: '#0B0C14' });
    // 6. Legacy undefined-flag sentinel '#090E1B' falls back to active theme default
    assert.deepEqual(resolveEffectiveChartBg('#090E1B', undefined, false), { isCustom: false, fill: '#0B0C14' });
    assert.deepEqual(resolveEffectiveChartBg('#090E1B', undefined, true), { isCustom: false, fill: '#090E1B' });

    // 7. Workspace/settings round-trip preserves bgColorIsCustom & bgColor across theme switches
    const base = createDefaultSettings();
    assert.equal(base.appearance.bgColorIsCustom, false);
    const saved = {
      ...base,
      appearance: { ...base.appearance, bgColor: '#090E1B', bgColorIsCustom: true },
      interface: { ...base.interface, uiTheme: 'modern' as const },
    };
    const { settings: restored } = validateAndMigrateSettings(JSON.parse(JSON.stringify(saved)));
    assert.equal(restored.appearance.bgColor, '#090E1B');
    assert.equal(restored.appearance.bgColorIsCustom, true);
    const resolved = resolveChartPreferences(restored);
    assert.equal(resolved.appearance.bgColorIsCustom, true);
    assert.deepEqual(
      resolveEffectiveChartBg(resolved.appearance.bgColor, resolved.appearance.bgColorIsCustom, false),
      { isCustom: true, fill: '#090E1B' }
    );
  });

  it('Correction 3: scanner resolveDataStatus uses unified 120s/600s thresholds & tri-state connection state honestly', async () => {
    const { resolveDataStatus, computeDataQualityScore, SCANNER_FRESHNESS_THRESHOLDS } = await import('../src/engine/scanner/metrics');
    const { liveMaxAgeMs, delayedMaxAgeMs, barStaleStepMult } = SCANNER_FRESHNESS_THRESHOLDS;
    assert.equal(liveMaxAgeMs, 120_000);
    assert.equal(delayedMaxAgeMs, 600_000);
    assert.equal(barStaleStepMult, 8);

    const nowMs = 1_700_000_000_000;
    const stepMs = 86_400_000;
    const bars = makeBars(5, nowMs - 4 * stepMs, stepMs);
    const staleBars = makeBars(5, nowMs - 14 * stepMs, stepMs);
    const meta: SymbolMetadata = {
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      name: 'Bitcoin / Tether',
      marketType: 'spot',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      contractType: 'SPOT',
      status: 'TRADING',
      pricePrecision: 2,
      quantityPrecision: 4,
      exchange: 'Binance',
    };
    const dummyTicker = {
      symbol: 'BTCUSDT',
      lastPrice: 100,
      priceChangePercent: 0,
      volume: 1000,
      quoteVolume: 100_000,
      baseVolume: 1000,
      count: 10,
    };
    const baseInput = {
      meta,
      timeframe: '1d' as const,
      higherTimeframe: null,
      bars,
      htfBars: [],
      ticker: null,
      trades: [],
      orderBook: null,
      benchmarkBars: [],
      lookbackBars: 5,
      nowMs,
      isLiveFeed: true,
    };

    // 1. Connected provider exact threshold boundaries (120s live, 600s delayed/stale)
    assert.equal(resolveDataStatus({ ...baseInput, wsConnected: true, tickersUpdatedAtMs: nowMs - liveMaxAgeMs }), 'live');
    assert.equal(resolveDataStatus({ ...baseInput, wsConnected: true, tickersUpdatedAtMs: nowMs - (liveMaxAgeMs + 1) }), 'delayed');
    assert.equal(resolveDataStatus({ ...baseInput, wsConnected: true, tickersUpdatedAtMs: nowMs - delayedMaxAgeMs }), 'delayed');
    assert.equal(resolveDataStatus({ ...baseInput, wsConnected: true, tickersUpdatedAtMs: nowMs - (delayedMaxAgeMs + 1) }), 'stale');
    assert.equal(resolveDataStatus({ ...baseInput, wsConnected: true, tickersUpdatedAtMs: nowMs - 900_000 }), 'stale');

    // 2. Connected provider with fresh ticker but lagging bars (> step * 8) -> delayed
    assert.equal(resolveDataStatus({ ...baseInput, bars: staleBars, wsConnected: true, tickersUpdatedAtMs: nowMs - 5_000 }), 'delayed');

    // 3. Connected provider with missing ticker timestamp never labels live from candles alone
    assert.equal(resolveDataStatus({ ...baseInput, wsConnected: true, tickersUpdatedAtMs: null }), 'unknown');
    assert.equal(resolveDataStatus({ ...baseInput, bars: staleBars, wsConnected: true, tickersUpdatedAtMs: null }), 'stale');

    // 4. Explicitly disconnected adapter -> disconnected (even with recent bars & ticker)
    assert.equal(
      resolveDataStatus({ ...baseInput, feedDisconnected: true, wsConnected: false, tickersUpdatedAtMs: nowMs - 5_000 }),
      'disconnected'
    );

    // 5. Explicitly disconnected socket -> never live
    assert.equal(resolveDataStatus({ ...baseInput, wsConnected: false, tickersUpdatedAtMs: nowMs - liveMaxAgeMs }), 'delayed');
    assert.equal(resolveDataStatus({ ...baseInput, wsConnected: false, tickersUpdatedAtMs: nowMs - (liveMaxAgeMs + 1) }), 'cached');
    assert.equal(resolveDataStatus({ ...baseInput, wsConnected: false, tickersUpdatedAtMs: nowMs - delayedMaxAgeMs }), 'cached');
    assert.equal(resolveDataStatus({ ...baseInput, wsConnected: false, tickersUpdatedAtMs: nowMs - (delayedMaxAgeMs + 1) }), 'stale');
    assert.equal(resolveDataStatus({ ...baseInput, wsConnected: false }), 'cached');
    assert.equal(resolveDataStatus({ ...baseInput, bars: staleBars, wsConnected: false }), 'stale');
    assert.equal(resolveDataStatus({ ...baseInput, bars: [], ticker: dummyTicker, wsConnected: false }), 'disconnected');

    // 6. Missing WS metadata (undefined) -> never converted into confirmed disconnection or live
    assert.equal(resolveDataStatus({ ...baseInput, wsConnected: undefined, tickersUpdatedAtMs: nowMs - liveMaxAgeMs }), 'delayed');
    assert.equal(resolveDataStatus({ ...baseInput, wsConnected: undefined, tickersUpdatedAtMs: nowMs - (liveMaxAgeMs + 1) }), 'cached');
    assert.equal(resolveDataStatus({ ...baseInput, wsConnected: undefined, tickersUpdatedAtMs: nowMs - delayedMaxAgeMs }), 'cached');
    assert.equal(resolveDataStatus({ ...baseInput, wsConnected: undefined, tickersUpdatedAtMs: nowMs - (delayedMaxAgeMs + 1) }), 'stale');
    assert.equal(resolveDataStatus(baseInput), 'unknown');

    // 7. Reconnect transition: stale/disconnected -> connected with fresh ticker -> live
    assert.equal(resolveDataStatus({ ...baseInput, wsConnected: false, tickersUpdatedAtMs: nowMs - 900_000 }), 'stale');
    assert.equal(resolveDataStatus({ ...baseInput, wsConnected: true, tickersUpdatedAtMs: nowMs - 5_000 }), 'live');

    // 8. CSV (historical/unavailable) and synthetic classifications preserved
    assert.equal(resolveDataStatus({ ...baseInput, meta: { ...meta, marketType: 'csv' }, wsConnected: true, tickersUpdatedAtMs: nowMs - 1_000 }), 'historical');
    assert.equal(resolveDataStatus({ ...baseInput, meta: { ...meta, marketType: 'csv' }, bars: [], ticker: dummyTicker }), 'unavailable');
    assert.equal(resolveDataStatus({ ...baseInput, meta: { ...meta, marketType: 'synthetic' }, wsConnected: true, tickersUpdatedAtMs: nowMs - 1_000 }), 'synthetic');

    // 9. freshnessMs prefers provider update timestamp over latest candle timestamp
    const metricsWithTickerTs = computeScannerMetrics({
      ...baseInput,
      wsConnected: true,
      tickersUpdatedAtMs: nowMs - 15_000,
    });
    assert.equal(metricsWithTickerTs.freshnessMs, 15_000);
    assert.equal(metricsWithTickerTs.providerId, 'unknown');
    const metricsWithoutTickerTs = computeScannerMetrics({
      ...baseInput,
      wsConnected: true,
      tickersUpdatedAtMs: null,
    });
    assert.equal(metricsWithoutTickerTs.freshnessMs, nowMs - bars[bars.length - 1].t);

    // 10. Distinct quality scoring for degraded states
    const qLive = computeDataQualityScore({ dataStatus: 'live', barCount: 100, missingBarCount: 0, cvdVerified: true, isResampled: false });
    const qDelayed = computeDataQualityScore({ dataStatus: 'delayed', barCount: 100, missingBarCount: 0, cvdVerified: true, isResampled: false });
    const qUnknown = computeDataQualityScore({ dataStatus: 'unknown', barCount: 100, missingBarCount: 0, cvdVerified: true, isResampled: false });
    const qCached = computeDataQualityScore({ dataStatus: 'cached', barCount: 100, missingBarCount: 0, cvdVerified: true, isResampled: false });
    const qDisc = computeDataQualityScore({ dataStatus: 'disconnected', barCount: 100, missingBarCount: 0, cvdVerified: true, isResampled: false });
    const qStale = computeDataQualityScore({ dataStatus: 'stale', barCount: 100, missingBarCount: 0, cvdVerified: true, isResampled: false });
    assert.ok(qLive > qDelayed && qDelayed > qUnknown && qUnknown > qCached && qCached > qDisc && qDisc > qStale);
  });
});
