import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { computeBarsSignature, IndicatorCache } from '../src/engine/perfCache';
import { MarketScannerEngine } from '../src/engine/scanner/scannerEngine';
import { DEFAULT_RANKING_WEIGHTS } from '../src/engine/scanner/templates';
import type { ScanDefinition } from '../src/engine/scanner/types';
import type { MarketDataAdapter } from '../src/engine/marketData';
import {
  FairEconomyProvider,
  VerifiedMacroHistoricalProvider,
  FmpCalendarProvider,
  FinnhubCalendarProvider,
  TradingEconomicsProvider,
  FredCalendarProvider,
} from '../src/engine/calendar/providers';
import {
  FundamentalDataProvider,
  isSnapshotDatePast,
} from '../src/engine/fundamentals/providers';
import {
  compileMevoScript,
  executeMevoScript,
  MAX_CALL_DEPTH,
  MAX_LOOP_ITERS,
  MAX_STEPS,
} from '../src/engine/mevoscript/runtime';
import type { Bar, SymbolMetadata } from '../src/types/mevo';

function makeBars(count: number, baseTs: number, stepMs = 3_600_000): Bar[] {
  const bars: Bar[] = [];
  let px = 100;
  for (let i = 0; i < count; i++) {
    const o = px;
    const c = px + (i % 2 === 0 ? 1.5 : -0.8);
    const h = Math.max(o, c) + 0.5;
    const l = Math.min(o, c) - 0.5;
    bars.push({
      t: baseTs + i * stepMs,
      o,
      h,
      l,
      c,
      v: 1000 + i * 10,
      buyVol: 550 + i * 5,
      sellVol: 450 + i * 5,
      delta: 100,
      isClosed: true,
    });
    px = c;
  }
  return bars;
}

function makeMockScannerAdapter(state: {
  bars: Bar[];
  wsConnected?: boolean;
  tickersUpdatedAtMs: number | null;
  mode?: 'live' | 'disconnected';
}): MarketDataAdapter {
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
  return {
    get mode() {
      return state.mode ?? 'live';
    },
    customSeries: {},
    loadSymbolCatalog: async () => [meta],
    loadTickers24h: async () => {},
    getSymbolCatalog: () => [meta],
    resolveSymbolMeta: (sym: string) => (sym === 'BTCUSDT' ? meta : null),
    getProviderCapabilities: () => ({ isLive: true, providerId: 'binance-spot' }),
    getBars: (sym: string) => (sym === 'BTCUSDT' ? state.bars : []),
    ensureSeriesLoaded: async () => null,
    getTicker24h: () => ({
      symbol: 'BTCUSDT',
      lastPrice: state.bars[state.bars.length - 1]?.c ?? 100,
      priceChangePercent: 1.5,
      volume: 10_000,
      quoteVolume: 1_000_000,
      baseVolume: 10_000,
      count: 500,
    }),
    getTickersUpdatedAt: () => state.tickersUpdatedAtMs,
    getMeta: () => ({
      provider: 'Binance Spot',
      exchange: 'Binance',
      wsConnected: state.wsConnected,
    }),
    getTrades: () => [],
    getLiveOrderBookState: () => null,
    resolveProvenance: () => 'exchange-observed',
  } as unknown as MarketDataAdapter;
}

function makeScanDef(): ScanDefinition {
  return {
    id: 'audit_scan',
    name: 'Audit Test Scan',
    version: 1,
    description: 'Deterministic audit verification scan',
    category: 'custom',
    universeMode: 'custom_symbols',
    marketTypes: ['spot'],
    customSymbols: ['BTCUSDT'],
    maxSymbols: 10,
    timeframe: '1h',
    higherTimeframe: null,
    benchmarkSymbol: 'BTCUSDT',
    lookbackBars: 40,
    loadHistoricalBars: false,
    filterGroup: { kind: 'group', id: 'root', logic: 'AND', items: [] },
    rankingProfileId: 'rank_balanced',
    rankingWeights: { ...DEFAULT_RANKING_WEIGHTS },
    visibleColumns: ['symbol', 'dataStatus'],
    createdAt: '2026-12-23T00:00:00Z',
    updatedAt: '2026-12-23T00:00:00Z',
  };
}

describe('Final engineering audit regression tests', () => {
  it('MarketScannerEngine invalidates cache on sellVol, delta, provenance, completeness, and reorder mutations', async () => {
    const engine = new MarketScannerEngine();
    const now = Date.now();
    const baseBars = makeBars(30, now - 29 * 3_600_000, 3_600_000);
    const state = {
      bars: baseBars,
      wsConnected: true as boolean | undefined,
      tickersUpdatedAtMs: now - 10_000,
      mode: 'live' as 'live' | 'disconnected',
    };
    const adapter = makeMockScannerAdapter(state);
    const scan = makeScanDef();

    // Cold run -> miss
    const r1 = await engine.runScan({ adapter, scan, activeMarket: 'spot', watchlists: [], favorites: [] });
    assert.equal(r1.status.cachedHitCount, 0);
    assert.equal(r1.rows[0].metrics.dataStatus, 'live');

    // Identical rerun -> cache hit
    const r2 = await engine.runScan({ adapter, scan, activeMarket: 'spot', watchlists: [], favorites: [] });
    assert.equal(r2.status.cachedHitCount, 1);

    // Mutate ONLY sellVol on an earlier bar -> MUST invalidate cache
    state.bars = baseBars.map((b, i) => (i === 12 ? { ...b, sellVol: b.sellVol + 250 } : b));
    const rSellVol = await engine.runScan({ adapter, scan, activeMarket: 'spot', watchlists: [], favorites: [] });
    assert.equal(rSellVol.status.cachedHitCount, 0);

    // Mutate delta, volumeClass, isIncomplete, missingBaseBarCount, hasVerifiedTakerDelta, deltaProvenance, volumeValidationError
    const mutations: Array<(b: Bar) => Bar> = [
      (b) => ({ ...b, delta: b.delta + 99 }),
      (b) => ({ ...b, volumeClass: 'ACTUAL_EXCHANGE_BASE' }),
      (b) => ({ ...b, isIncomplete: true }),
      (b) => ({ ...b, hasMissingBaseBars: true, missingBaseBarCount: 2 }),
      (b) => ({ ...b, hasVerifiedTakerDelta: true }),
      (b) => ({ ...b, deltaProvenance: 'EXCHANGE_TAKER_BASE' }),
      (b) => ({ ...b, volumeValidationError: 'taker_exceeds_total' }),
    ];
    let prevBars = state.bars;
    for (const mutate of mutations) {
      state.bars = prevBars.map((b, i) => (i === 5 ? mutate(b) : b));
      const res = await engine.runScan({ adapter, scan, activeMarket: 'spot', watchlists: [], favorites: [] });
      assert.equal(res.status.cachedHitCount, 0);
      prevBars = state.bars;
    }

    // Reorder two distinct chronological bars -> MUST invalidate cache
    const reordered = [...prevBars];
    [reordered[8], reordered[9]] = [reordered[9], reordered[8]];
    state.bars = reordered;
    const rReorder = await engine.runScan({ adapter, scan, activeMarket: 'spot', watchlists: [], favorites: [] });
    assert.equal(rReorder.status.cachedHitCount, 0);
  });

  it('MarketScannerEngine transitions cached rows from live -> delayed -> stale and handles disconnect/reconnect', async () => {
    const engine = new MarketScannerEngine();
    const realNow = Date.now;
    let fakeNow = 1_700_000_000_000;
    Date.now = () => fakeNow;

    try {
      const bars = makeBars(25, fakeNow - 24 * 3_600_000, 3_600_000);
      const state = {
        bars,
        wsConnected: true as boolean | undefined,
        tickersUpdatedAtMs: fakeNow - 5_000,
        mode: 'live' as 'live' | 'disconnected',
      };
      const adapter = makeMockScannerAdapter(state);
      const scan = makeScanDef();

      const rLive = await engine.runScan({ adapter, scan, activeMarket: 'spot', watchlists: [], favorites: [] });
      assert.equal(rLive.rows[0].metrics.dataStatus, 'live');

      // Advance clock 3 minutes with NO new bar/ticker updates -> cache hit, status downgraded to delayed
      fakeNow += 180_000;
      const rDelayed = await engine.runScan({ adapter, scan, activeMarket: 'spot', watchlists: [], favorites: [] });
      assert.equal(rDelayed.status.cachedHitCount, 1);
      assert.equal(rDelayed.rows[0].metrics.dataStatus, 'delayed');

      // Advance clock another 8 minutes (11m total > 600s) -> cache hit, status downgraded to stale
      fakeNow += 480_000;
      const rStale = await engine.runScan({ adapter, scan, activeMarket: 'spot', watchlists: [], favorites: [] });
      assert.equal(rStale.status.cachedHitCount, 1);
      assert.equal(rStale.rows[0].metrics.dataStatus, 'stale');

      // Missing wsConnected metadata -> never coerced to disconnected or live
      state.wsConnected = undefined;
      state.tickersUpdatedAtMs = fakeNow - 5_000;
      const rUnknownConn = await engine.runScan({ adapter, scan, activeMarket: 'spot', watchlists: [], favorites: [] });
      assert.equal(rUnknownConn.rows[0].metrics.dataStatus, 'delayed');

      // Confirmed disconnect -> disconnected
      state.mode = 'disconnected';
      const rDisc = await engine.runScan({ adapter, scan, activeMarket: 'spot', watchlists: [], favorites: [] });
      assert.equal(rDisc.rows[0].metrics.dataStatus, 'disconnected');

      // Reconnect with fresh ticker -> live again
      state.mode = 'live';
      state.wsConnected = true;
      state.tickersUpdatedAtMs = fakeNow - 2_000;
      const rReconn = await engine.runScan({ adapter, scan, activeMarket: 'spot', watchlists: [], favorites: [] });
      assert.equal(rReconn.rows[0].metrics.dataStatus, 'live');
    } finally {
      Date.now = realNow;
    }
  });

  it('Calendar & Fundamentals handle missing credentials, failed fetches, stale cache, and historical dates honestly', async () => {
    // 1. Unconfigured providers honestly report requires_api_key and return []
    const unconfigured = [
      new FmpCalendarProvider(),
      new FinnhubCalendarProvider(),
      new TradingEconomicsProvider(),
      new FredCalendarProvider(),
    ];
    for (const provider of unconfigured) {
      assert.equal(provider.status, 'requires_api_key');
      const events = await provider.fetchEvents();
      assert.deepEqual(events, []);
    }

    // 2. Historical DB retains actual 2024 dates and historical_verified provenance
    const histProvider = new VerifiedMacroHistoricalProvider();
    const histEvents = await histProvider.fetchEvents();
    assert.ok(histEvents.length > 0);
    for (const ev of histEvents) {
      assert.equal(ev.provenance, 'historical_verified');
      assert.ok(ev.datetime.startsWith('2024-'), `Expected authentic 2024 date, got ${ev.datetime}`);
    }

    // 3. FairEconomyProvider surfaces HTTP 503 failure & stale cache honestly without fabricating events
    const origFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ eventsError: 'Upstream offline' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;

      const fe = new FairEconomyProvider();
      const failed = await fe.fetchEvents(true);
      assert.deepEqual(failed, []);
      assert.equal(fe.lastFeedHealth.status, 'unavailable');
      assert.match(fe.lastError ?? '', /Upstream offline/);

      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            events: [{ title: 'CPI Test', country: 'USD', dateIso: '2026-12-23T13:30:00Z', impact: 'High' }],
            eventsStatus: 200,
            eventsHealth: 'cached_stale',
            eventsCached: true,
            eventsTs: Date.now() - 3_600_000,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;

      const stale = await fe.fetchEvents(false);
      assert.equal(stale.length, 1);
      assert.equal(stale[0].provenance, 'cached_stale');
      assert.equal(fe.lastFeedHealth.status, 'cached_stale');

      // 4. FundamentalDataProvider never fabricates live_verified on failure
      globalThis.fetch = (async () => {
        throw new Error('Network unreachable');
      }) as typeof fetch;

      const fp = new FundamentalDataProvider();
      await fp.fetchLiveFundingRates();
      const btc = fp.getRecord('BTCUSDT');
      assert.equal(btc?.provenance, 'baseline_snapshot');
      assert.equal(btc?.liveFundingProvenance, 'baseline_snapshot');
      assert.equal(btc?.liveFundingUpdatedMs, null);
      assert.equal(fp.getLiveFundingStatus().status, 'error');
      assert.equal(fp.getRecord('DOESNOTEXIST'), undefined);
    } finally {
      globalThis.fetch = origFetch;
    }

    // 5. Past baseline schedule dates flagged honestly (e.g. Jan 2025 vs Dec 2026)
    const refNow = Date.UTC(2026, 11, 23, 12, 0, 0);
    assert.equal(isSnapshotDatePast('2025-01-29', refNow), true);
    assert.equal(isSnapshotDatePast('2026-12-22', refNow), true);
    assert.equal(isSnapshotDatePast('2026-12-23', refNow), false);
    assert.equal(isSnapshotDatePast('2027-01-29', refNow), false);
    assert.equal(isSnapshotDatePast('invalid-date', refNow), false);
  });

  it('MEVO Script enforces security, recursion depth, loop bounds, step budget, and prototype protections', () => {
    const bars = makeBars(15, 1_700_000_000_000, 3_600_000);

    // 1. Malformed script fails compilation cleanly without throwing
    const bad = compileMevoScript('//@version=1\nindicator("Bad"\nplot(((close');
    assert.equal(bad.isValid, false);
    assert.ok(bad.diagnostics.some((d) => d.severity === 'error'));

    // 2. Prototype / constructor access blocked at compile time or neutralized to null at runtime
    for (const expr of ['math.__proto__', 'math.constructor']) {
      const c = compileMevoScript(`//@version=1\nindicator("Sec")\nx = ${expr}\nplot(x)`);
      assert.equal(c.isValid, false, `Expected ${expr} to be rejected at compile time`);
    }
    const protoScript = compileMevoScript('//@version=1\nindicator("ProtoNull")\nplot(nz(math.prototype, -1))');
    assert.equal(protoScript.isValid, true);
    const protoRes = executeMevoScript(protoScript, bars);
    assert.equal(protoRes.success, true);
    assert.equal(protoRes.plots[0].values[0], -1);

    // 3. Named-arg prototype pollution attempt does not pollute Object.prototype
    const namedPollute = compileMevoScript(
      '//@version=1\nindicator("NamedSec")\nplot(close, __proto__ = 123, constructor = 456)'
    );
    if (namedPollute.isValid) {
      executeMevoScript(namedPollute, bars);
    }
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
    assert.equal(Object.getPrototypeOf({}), Object.prototype);

    // 4. Negative history offset (lookahead) rejected at runtime
    const negOffset = compileMevoScript('//@version=1\nindicator("Lookahead")\nx = close[-1]\nplot(x)');
    const negRes = executeMevoScript(negOffset, bars);
    assert.equal(negRes.success, false);
    assert.match(negRes.diagnostics.map((d) => d.message).join(' '), /Negative history offset|lookahead/i);

    // 5. Division-by-zero offset (0 / 0 -> null -> 0) and non-finite offset (1e309 -> Infinity -> null) handled safely
    const divZeroOffset = compileMevoScript('//@version=1\nindicator("DivZeroOffset")\nx = close[0 / 0]\nplot(x)');
    const divZeroRes = executeMevoScript(divZeroOffset, bars);
    assert.equal(divZeroRes.success, true);
    assert.equal(divZeroRes.plots[0].values[0], bars[0].c);

    const infOffset = compileMevoScript(
      '//@version=1\nindicator("InfOffset")\na = 10000000000000000000000000000000000000000\nb = a * a * a * a * a * a * a * a\nx = close[b]\nplot(nz(x, -1))'
    );
    assert.equal(infOffset.isValid, true);
    const infRes = executeMevoScript(infOffset, bars);
    assert.equal(infRes.success, true);
    assert.equal(infRes.plots[0].values[0], -1);

    // 6. Direct recursion rejected at compile time; mutual recursion blocked at compile time OR capped by MAX_CALL_DEPTH at runtime
    const recScript = compileMevoScript(
      '//@version=1\nindicator("Recursion")\nfn boom(x) {\n  return boom(x + 1)\n}\nplot(boom(1))'
    );
    assert.equal(recScript.isValid, false);
    assert.match(recScript.diagnostics.map((d) => d.message).join(' '), /recursion/i);

    const mutualRec = compileMevoScript(
      '//@version=1\nindicator("MutualRec")\nfn a(x) {\n  return b(x + 1)\n}\nfn b(x) {\n  return a(x + 1)\n}\nplot(a(1))'
    );
    if (mutualRec.isValid) {
      const mRes = executeMevoScript(mutualRec, bars);
      assert.equal(mRes.success, false);
      assert.ok(
        mRes.diagnostics.some((d) => d.message.includes(`call depth (${MAX_CALL_DEPTH})`)),
        `Expected MAX_CALL_DEPTH error, got: ${mRes.diagnostics.map((d) => d.message).join(' | ')}`
      );
    } else {
      assert.match(mutualRec.diagnostics.map((d) => d.message).join(' '), /recursion|unknown/i);
    }

    // 7. Excessive loop iteration bounded by MAX_LOOP_ITERS without hanging
    const loopScript = compileMevoScript(
      '//@version=1\nindicator("LoopCap")\ns = 0\nfor i = 1 to 1000000 {\n  s = s + 1\n}\nplot(s)'
    );
    assert.equal(loopScript.isValid, true);
    const loopRes = executeMevoScript(loopScript, bars);
    assert.equal(loopRes.success, true);
    assert.equal(loopRes.plots[0].values[0], MAX_LOOP_ITERS);

    // 8. Nested loops exceeding MAX_STEPS terminate cleanly with step-budget error
    const stepBars = makeBars(300, 1_700_000_000_000, 3_600_000);
    const stepScript = compileMevoScript(
      '//@version=1\nindicator("StepCap")\ns = 0\nfor i = 1 to 200 {\n  for j = 1 to 200 {\n    s = s + 1\n  }\n}\nplot(s)'
    );
    assert.equal(stepScript.isValid, true);
    const stepRes = executeMevoScript(stepScript, stepBars);
    assert.equal(stepRes.success, false);
    assert.ok(
      stepRes.diagnostics.some((d) => d.message.includes(String(MAX_STEPS))),
      `Expected MAX_STEPS error, got: ${stepRes.diagnostics.map((d) => d.message).join(' | ')}`
    );
  });

  it('IndicatorCache & computeBarsSignature invalidate on every historical candle/order-flow field and isolate multi-chart LRU state', () => {
    const baseBars = makeBars(40, 1_700_000_000_000, 60_000);
    const sig1 = computeBarsSignature(baseBars);
    const sig2 = computeBarsSignature(baseBars.map((b) => ({ ...b, rawOpenTime: '2026-01-01T00:00:00Z' })));
    assert.equal(sig1, sig2, 'Presentation-only rawOpenTime must not alter bars signature');

    const cache = new IndicatorCache(4);
    const hit1 = cache.getOrCompute('chart_a', 'ema:20', sig1, () => [1, 2, 3]);
    assert.equal(hit1.hit, false);
    const hit2 = cache.getOrCompute('chart_a', 'ema:20', sig1, () => [9, 9, 9]);
    assert.equal(hit2.hit, true);
    assert.deepEqual(hit2.value, [1, 2, 3]);

    // Mutate single arbitrary historical candle across every OHLCV + order-flow + provenance field
    const fieldMutations: Array<{ label: string; mutate: (b: Bar) => Bar }> = [
      { label: 't', mutate: (b) => ({ ...b, t: b.t + 1 }) },
      { label: 'o', mutate: (b) => ({ ...b, o: b.o + 0.01 }) },
      { label: 'h', mutate: (b) => ({ ...b, h: b.h + 0.01 }) },
      { label: 'l', mutate: (b) => ({ ...b, l: b.l - 0.01 }) },
      { label: 'c', mutate: (b) => ({ ...b, c: b.c + 0.01 }) },
      { label: 'v', mutate: (b) => ({ ...b, v: b.v + 1 }) },
      { label: 'buyVol', mutate: (b) => ({ ...b, buyVol: b.buyVol + 1 }) },
      { label: 'sellVol', mutate: (b) => ({ ...b, sellVol: b.sellVol + 1 }) },
      { label: 'delta', mutate: (b) => ({ ...b, delta: b.delta + 1 }) },
      { label: 'isClosed', mutate: (b) => ({ ...b, isClosed: false }) },
      { label: 'isResampled', mutate: (b) => ({ ...b, isResampled: true }) },
      { label: 'isIncomplete', mutate: (b) => ({ ...b, isIncomplete: true }) },
      { label: 'hasMissingBaseBars', mutate: (b) => ({ ...b, hasMissingBaseBars: true }) },
      { label: 'missingBaseBarCount', mutate: (b) => ({ ...b, missingBaseBarCount: 3 }) },
      { label: 'hasVerifiedTakerDelta', mutate: (b) => ({ ...b, hasVerifiedTakerDelta: true }) },
      { label: 'volumeClass', mutate: (b) => ({ ...b, volumeClass: 'ACTUAL_EXCHANGE_CONTRACT' }) },
      { label: 'deltaProvenance', mutate: (b) => ({ ...b, deltaProvenance: 'EXCHANGE_TAKER_BASE' }) },
      { label: 'sourceLayer', mutate: (b) => ({ ...b, sourceLayer: 'rest' }) },
      { label: 'volumeValidationError', mutate: (b) => ({ ...b, volumeValidationError: 'taker_mismatch' }) },
    ];

    for (const { label, mutate } of fieldMutations) {
      const mutated = baseBars.map((b, idx) => (idx === 17 ? mutate(b) : b));
      const nextSig = computeBarsSignature(mutated);
      assert.notEqual(nextSig, sig1, `Mutating historical bar field "${label}" must invalidate signature`);
      const recomputed = cache.getOrCompute('chart_a', 'ema:20', nextSig, () => [42]);
      assert.equal(recomputed.hit, false, `Cache must miss when "${label}" changes`);
    }

    // Transposition tests:
    // 1. Swapping two genuinely different chronological bars changes sequence and MUST invalidate signature
    const swappedDifferent = [...baseBars];
    [swappedDifferent[5], swappedDifferent[6]] = [swappedDifferent[6], swappedDifferent[5]];
    const sigSwappedDiff = computeBarsSignature(swappedDifferent);
    assert.notEqual(sigSwappedDiff, sig1, 'Transposing two genuinely different bars must change signature');

    // 2. Swapping two genuinely identical bars produces an identical sequence and MUST NOT change signature
    const identicalBar = { ...baseBars[0] };
    const identicalPairBase = [{ ...identicalBar }, { ...identicalBar }];
    const identicalPairSwapped = [identicalPairBase[1], identicalPairBase[0]];
    const sigPairBase = computeBarsSignature(identicalPairBase);
    const sigPairSwapped = computeBarsSignature(identicalPairSwapped);
    assert.equal(sigPairSwapped, sigPairBase, 'Transposing two genuinely identical bars preserves sequence and must produce identical signature');

    // Multi-chart isolation: clearing chart_a must preserve chart_b
    const multiCache = new IndicatorCache(6);
    multiCache.getOrCompute('chart_a', 's1', sig1, () => 'A1');
    multiCache.getOrCompute('chart_b', 's1', sig1, () => 'B1');
    multiCache.clearChartCache('chart_a');
    assert.equal(multiCache.getOrCompute('chart_a', 's1', sig1, () => 'A2').hit, false);
    const chartB = multiCache.getOrCompute('chart_b', 's1', sig1, () => 'B2');
    assert.equal(chartB.hit, true);
    assert.equal(chartB.value, 'B1');

    // LRU cap bounded at maxEntries
    for (let i = 0; i < 12; i++) {
      multiCache.getOrCompute(`c_${i % 3}`, `ind_${i}`, sig1, () => i);
    }
    assert.ok(multiCache.getStats().entries <= 6);
  });

  it('Bundle splitting preserves eager core chart workspace and lazy-loads secondary modals & workspaces', () => {
    const root = process.cwd();
    const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
    const bottomDockSrc = fs.readFileSync(path.join(root, 'src/components/BottomDock.tsx'), 'utf8');
    const viteSrc = fs.readFileSync(path.join(root, 'vite.config.ts'), 'utf8');

    // Core workspace remains eagerly imported
    for (const eagerImport of [
      "import { ChartGrid } from './components/ChartGrid';",
      "import { TopBar } from './components/TopBar';",
      "import { SubBar } from './components/SubBar';",
      "import { LeftRail } from './components/LeftRail';",
      "import { RightDock } from './components/RightDock';",
      "import { BottomDock } from './components/BottomDock';",
    ]) {
      assert.ok(appSrc.includes(eagerImport), `Core workspace import must remain eager: ${eagerImport}`);
    }

    // Heavy secondary modals & drawers must use React.lazy + LazyModuleBoundary
    for (const lazyComp of [
      'QuantLabModal',
      'MarketScannerModal',
      'ScriptStudioModal',
      'IndicatorModal',
      'JournalWorkspaceModal',
      'IntelligenceHubModal',
      'ReplaySessionsModal',
      'FundamentalModal',
      'EventDetailModal',
      'MevoAiDrawer',
      'SettingsModal',
      'SymbolSelectorModal',
      'ReplayControlBar',
    ]) {
      assert.match(
        appSrc,
        new RegExp(`const\\s+${lazyComp}\\s*=\\s*lazy\\(`),
        `Expected ${lazyComp} to be lazy-loaded in src/App.tsx`
      );
    }
    assert.ok(appSrc.includes('<LazyModuleBoundary'));
    assert.ok(appSrc.includes('<FundamentalModal'));
    assert.ok(appSrc.includes('<EventDetailModal'));

    assert.match(bottomDockSrc, /const\s+AlertWorkspace\s*=\s*lazy\(/);
    assert.match(bottomDockSrc, /const\s+CalendarWorkspace\s*=\s*lazy\(/);
    assert.ok(bottomDockSrc.includes('<LazyModuleBoundary'));

    assert.ok(viteSrc.includes("name: 'react-vendor'"));
    assert.ok(viteSrc.includes('copy-unbundled-src-assets'));
  });

  it('CI workflow separates typecheck, lint, test, and build cleanly without hardcoded server secrets', () => {
    const root = process.cwd();
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    const ci = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
    const serverSrc = fs.readFileSync(path.join(root, 'server.ts'), 'utf8');

    assert.equal(pkg.scripts.typecheck, 'tsc --noEmit');
    assert.ok(pkg.scripts.lint.includes('biome lint'));
    assert.notEqual(pkg.scripts.lint, pkg.scripts.typecheck);
    assert.ok(pkg.scripts.build.includes('NODE_ENV=production vite build'));
    assert.ok(pkg.scripts['bench:cache']?.includes('benchmarks/indicatorCache.bench.ts'));

    assert.ok(ci.includes('bun run typecheck'));
    assert.ok(ci.includes('bun run lint'));
    assert.ok(ci.includes('bun run test'));
    assert.ok(ci.includes('bun run build'));

    assert.ok(serverSrc.includes('process.env.GEMINI_API_KEY'));
    assert.doesNotMatch(serverSrc, /AIza[0-9A-Za-z\-_]{20,}/);
    assert.ok(serverSrc.includes("limit: '512kb'"));
  });
});
