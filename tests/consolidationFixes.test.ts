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

  it('computeBarsSignature invalidates on mid-bar repair, prev volume, delta, and isClosed transitions', async () => {
    const { computeBarsSignature } = await import('../src/engine/perfCache');
    const base = makeBars(10);
    const sigBase = computeBarsSignature(base);

    const midMut = base.map((b, i) => (i === 5 ? { ...b, c: b.c + 1 } : b));
    assert.notEqual(computeBarsSignature(midMut), sigBase);

    const prevVolMut = base.map((b, i) => (i === 8 ? { ...b, v: b.v + 50 } : b));
    assert.notEqual(computeBarsSignature(prevVolMut), sigBase);

    const deltaMut = base.map((b, i) => (i === 9 ? { ...b, delta: 42 } : b));
    assert.notEqual(computeBarsSignature(deltaMut), sigBase);

    const openMut = base.map((b, i) => (i === 9 ? { ...b, isClosed: false } : b));
    assert.notEqual(computeBarsSignature(openMut), sigBase);
  });

  it('scanner resolveDataStatus downgrades disconnected feeds with stale tickers from live', async () => {
    const { resolveDataStatus } = await import('../src/engine/scanner/metrics');
    const nowMs = 1_700_000_000_000;
    const bars = makeBars(5, nowMs - 4 * 86_400_000, 86_400_000);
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

    // Disconnected + ticker older than 10m -> cached
    assert.equal(
      resolveDataStatus({ ...baseInput, wsConnected: false, tickersUpdatedAtMs: nowMs - 900_000 }),
      'cached'
    );
    // Disconnected + ticker older than 2m but <= 10m -> delayed
    assert.equal(
      resolveDataStatus({ ...baseInput, wsConnected: false, tickersUpdatedAtMs: nowMs - 240_000 }),
      'delayed'
    );
    // Connected -> stays live
    assert.equal(
      resolveDataStatus({ ...baseInput, wsConnected: true, tickersUpdatedAtMs: nowMs - 900_000 }),
      'live'
    );
    // No ticker timestamp provided -> stays live for recent bar open
    assert.equal(resolveDataStatus(baseInput), 'live');
  });
});
