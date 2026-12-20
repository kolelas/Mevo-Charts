import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { Bar, ChartConfig, DrawingObject } from '../src/types/mevo';
import {
  calcBB,
  calcEMA,
  calcMACD,
  calcRSI,
  calcSessionVWAP,
  calcSMA,
} from '../src/engine/indicators';
import { MarketDataAdapter } from '../src/engine/marketData';
import {
  computeBarsSignature,
  evictChartPerformanceState,
  IndicatorCache,
  perfDiagnostics,
  PerfDiagnosticsCollector,
  sharedIndicatorCache,
} from '../src/engine/perfCache';
import {
  marketTypeToProviderId,
  providerIdToFeedMode,
  providerIdToMarketType,
  resolveProvenanceKind,
} from '../src/engine/providers';
import { analyzeMarketStructure } from '../src/engine/quant/structure';
import {
  createDefaultSettings,
  createWorkspaceRecord,
  deserializeChartConfig,
  duplicateWorkspaceRecord,
  LEGACY_WORKSPACES_STORAGE_KEY,
  LocalStorageSettingsRepository,
  LocalStorageWorkspaceRepository,
  renameWorkspaceRecord,
  resetAllSettings,
  resetSettingsCategory,
  resolveChartPreferences,
  serializeChartConfig,
  SETTINGS_STORAGE_KEY,
  type StorageLike,
  updateWorkspaceRecord,
  validateAndMigrateSettings,
  WORKSPACES_STORAGE_KEY,
} from '../src/engine/storage';
import {
  anchorDrawingWithTimestamps,
  computeSyncedRangeForChart,
  findNearestBarIndexByTimestamp,
  getVisibleTimeRange,
  resolveDrawingIndicesForBars,
  sanitizeSharedCrosshair,
} from '../src/engine/sync';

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
    buyVol: v * 0.52,
    sellVol: v * 0.48,
    delta: v * 0.04,
    marketType: 'spot',
    volumeClass: 'ACTUAL_EXCHANGE_BASE',
    hasVerifiedTakerDelta: true,
    deltaProvenance: 'EXCHANGE_TAKER_BASE',
    isClosed: true,
    sourceLayer: 'rest',
    ...overrides,
  };
}

function makeSeries(startTs: number, stepMs: number, count: number, basePrice = 60000): Bar[] {
  const out: Bar[] = [];
  let price = basePrice;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * 0.17) * (basePrice * 0.004) + Math.cos(i * 0.05) * (basePrice * 0.003);
    const o = price;
    const c = Math.max(1, basePrice + wave + i * 2);
    const h = Math.max(o, c) + basePrice * 0.0015;
    const l = Math.min(o, c) - basePrice * 0.0015;
    out.push(
      makeBar(startTs + i * stepMs, o, h, l, c, 50 + (i % 17) * 8, {
        closeTime: startTs + (i + 1) * stepMs - 1,
      })
    );
    price = c;
  }
  return out;
}

class MemoryStorage implements StorageLike {
  private store = new Map<string, string>();
  constructor(private readonly failOnSet?: Error, private readonly failOnGet?: Error) {}

  getItem(key: string): string | null {
    if (this.failOnGet) throw this.failOnGet;
    return this.store.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.failOnSet) throw this.failOnSet;
    this.store.set(key, value);
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }
}

function makeChart(id: string, overrides: Partial<ChartConfig> = {}): ChartConfig {
  return {
    id,
    symbol: 'BTCUSDT',
    tf: '1h',
    providerId: 'binance-spot',
    marketType: 'spot',
    seriesType: 'kline',
    contractType: 'PERPETUAL',
    pair: 'BTCUSDT',
    type: 'candle',
    logScale: false,
    autoScale: true,
    scaleMult: 1,
    viewCount: 140,
    offset: 0,
    compareSym: null,
    showStructure: false,
    indicators: [
      { uid: 'i1', id: 'ema', period: 20, color: '#2563EB', width: 1.4, visible: true },
      { uid: 'i2', id: 'rsi', period: 14, color: '#2EC4B6', width: 1.3, visible: true },
    ],
    drawings: [],
    tempDraw: null,
    hoverBarIdx: null,
    hoverY: null,
    ...overrides,
  };
}

describe('Batch 1 — Provider-Neutral Market Data Architecture', () => {
  it('registers all 5 honest providers and lists only the 3 Binance feeds as live', () => {
    const adapter = new MarketDataAdapter();
    const all = adapter.getProviderDescriptors();
    const ids = all.map((p) => p.id).sort();
    assert.deepEqual(ids, [
      'binance-coinm',
      'binance-spot',
      'binance-usdm',
      'local-csv',
      'synthetic-demo',
    ]);

    const liveIds = adapter.providerRegistry.listLive().map((p) => p.id).sort();
    assert.deepEqual(liveIds, ['binance-coinm', 'binance-spot', 'binance-usdm']);

    const spotCaps = adapter.getProviderCapabilities('binance-spot');
    const usdmCaps = adapter.getProviderCapabilities('binance-usdm');
    const coinmCaps = adapter.getProviderCapabilities('binance-coinm');
    const csvCaps = adapter.getProviderCapabilities('local-csv');
    const synthCaps = adapter.getProviderCapabilities('synthetic-demo');

    assert.ok(spotCaps && usdmCaps && coinmCaps && csvCaps && synthCaps);
    assert.equal(spotCaps.supportsSubMinute1s, true);
    assert.equal(usdmCaps.supportsSubMinute1s, false);
    assert.equal(coinmCaps.supportsSubMinute1s, false);
    assert.match(coinmCaps.volumeUnit, /contract/i);

    assert.equal(csvCaps.isLive, false);
    assert.equal(csvCaps.supportsLiveStream, false);
    assert.equal(csvCaps.supportsIncrementalBackfill, false);
    assert.equal(csvCaps.provenanceDefault, 'imported-historical');

    assert.equal(synthCaps.isLive, false);
    assert.equal(synthCaps.supportsLiveStream, false);
    assert.equal(synthCaps.provenanceDefault, 'synthetic-research');

    adapter.stopAllStreams();
  });

  it('maps provider IDs, market types, feed modes, and provenance kinds faithfully', () => {
    assert.equal(marketTypeToProviderId('spot'), 'binance-spot');
    assert.equal(marketTypeToProviderId('usdm'), 'binance-usdm');
    assert.equal(marketTypeToProviderId('coinm'), 'binance-coinm');
    assert.equal(marketTypeToProviderId('csv'), 'local-csv');
    assert.equal(marketTypeToProviderId('synthetic'), 'synthetic-demo');

    assert.equal(providerIdToFeedMode('binance-spot'), 'binance-spot');
    assert.equal(providerIdToFeedMode('binance-usdm'), 'binance-usdm');
    assert.equal(providerIdToFeedMode('binance-coinm'), 'binance-coinm');
    assert.equal(providerIdToFeedMode('synthetic-demo'), 'synthetic');

    assert.equal(providerIdToMarketType('local-csv'), 'csv');
    assert.equal(providerIdToMarketType('synthetic-demo'), 'synthetic');

    assert.equal(resolveProvenanceKind([]), 'unavailable');
    assert.equal(
      resolveProvenanceKind([makeBar(1000, 10, 12, 9, 11, 5, { sourceLayer: 'ws' })]),
      'exchange-observed'
    );
    assert.equal(
      resolveProvenanceKind([makeBar(1000, 10, 12, 9, 11, 5, { isResampled: true, sourceLayer: 'resampled' })]),
      'derived-resampled'
    );
    assert.equal(
      resolveProvenanceKind([makeBar(1000, 10, 12, 9, 11, 5, { sourceLayer: 'csv', marketType: 'csv', volumeClass: 'IMPORTED_FILE' })]),
      'imported-historical'
    );
    assert.equal(
      resolveProvenanceKind([makeBar(1000, 10, 12, 9, 11, 5, { sourceLayer: 'synthetic', marketType: 'synthetic', volumeClass: 'SYNTHETIC_DEMO' })]),
      'synthetic-research'
    );
    assert.equal(
      resolveProvenanceKind([makeBar(1000, 10, 12, 9, 11, 5, { deltaProvenance: 'ESTIMATED' })]),
      'estimated'
    );
  });
});

describe('Batch 1 — Versioned Workspace Persistence & Management', () => {
  it('strips transient runtime fields during serialization and round-trips full chart state', () => {
    const drawing: DrawingObject = {
      id: 42,
      tool: 'trend',
      i1: 10,
      p1: 60100,
      t1: 1700000000000,
      i2: 20,
      p2: 60900,
      t2: 1700036000000,
      color: '#2EC4B6',
      visible: true,
    };
    const chart = makeChart('c_rt', {
      symbol: 'ETHUSDT',
      marketType: 'usdm',
      providerId: 'binance-usdm',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      pair: 'ETHUSDT',
      tf: '15m',
      type: 'heikin',
      logScale: true,
      autoScale: false,
      scaleMult: 1.45,
      viewCount: 95,
      offset: 12,
      compareSym: 'BTCUSDT',
      showStructure: true,
      appearance: { bullColor: '#10B981', showGrid: false },
      indicators: [
        { uid: 'u1', id: 'ema', period: 50, color: '#60A5FA', width: 2, visible: true, params: { source: 'close' } },
      ],
      drawings: [drawing],
      geom: {
        plotW: 400,
        mainH: 300,
        subH: 60,
        axisR: 60,
        axisB: 22,
        startIdx: 0,
        endIdx: 95,
        sliceLen: 95,
        pMin: 1,
        pMax: 2,
        stepX: 8,
        yToPx: (p) => p,
        pxToY: (y) => y,
      },
      tempDraw: drawing,
      hoverBarIdx: 15,
      hoverY: 120,
    });

    const serialized = serializeChartConfig(chart);
    assert.equal('geom' in serialized, false);
    assert.equal('tempDraw' in serialized, false);
    assert.equal('hoverBarIdx' in serialized, false);
    assert.equal('hoverY' in serialized, false);

    const restored = deserializeChartConfig(serialized);
    assert.equal(restored.symbol, 'ETHUSDT');
    assert.equal(restored.marketType, 'usdm');
    assert.equal(restored.providerId, 'binance-usdm');
    assert.equal(restored.seriesType, 'continuous');
    assert.equal(restored.tf, '15m');
    assert.equal(restored.type, 'heikin');
    assert.equal(restored.logScale, true);
    assert.equal(restored.autoScale, false);
    assert.equal(restored.scaleMult, 1.45);
    assert.equal(restored.viewCount, 95);
    assert.equal(restored.offset, 12);
    assert.equal(restored.compareSym, 'BTCUSDT');
    assert.equal(restored.showStructure, true);
    assert.deepEqual(restored.appearance, { bullColor: '#10B981', showGrid: false });
    assert.deepEqual(restored.indicators, chart.indicators);
    assert.deepEqual(restored.drawings, [drawing]);
    assert.equal(restored.tempDraw, null);
    assert.equal(restored.hoverBarIdx, null);
    assert.equal(restored.hoverY, null);
  });

  it('auto-migrates legacy mevo_ws workspaces into versioned mevo_workspaces_v2', () => {
    const storage = new MemoryStorage();
    storage.setItem(
      LEGACY_WORKSPACES_STORAGE_KEY,
      JSON.stringify([{ name: 'Legacy Desk', layout: 2, syms: ['BTCUSDT', 'SOLUSDT'] }])
    );

    const repo = new LocalStorageWorkspaceRepository(storage);
    const loaded = repo.loadState();
    assert.equal(loaded.ok, true);
    assert.equal(loaded.migrated, true);
    assert.ok(loaded.data);
    assert.equal(loaded.data.schemaVersion, 2);
    assert.equal(loaded.data.workspaces.length, 1);
    assert.equal(loaded.data.workspaces[0].name, 'Legacy Desk');
    assert.equal(loaded.data.workspaces[0].layout, 2);
    assert.deepEqual(
      loaded.data.workspaces[0].charts.map((c) => c.symbol),
      ['BTCUSDT', 'SOLUSDT']
    );
    // Write-through persisted under v2 key
    assert.ok(storage.getItem(WORKSPACES_STORAGE_KEY));
  });

  it('supports create, update, rename, duplicate CRUD and handles corruption and quota errors', () => {
    const baseInput = {
      name: 'Swing Desk',
      layout: 2 as const,
      focusedIdx: 1,
      feedMode: 'binance-spot' as const,
      charts: [makeChart('c1'), makeChart('c2', { symbol: 'ETHUSDT' })],
      sync: { crosshair: true, symbol: false, timeframe: true, range: true, drawings: false },
      display: { showDrawings: true, showVP: false, showSessions: true },
      dock: {
        rightCollapsed: true,
        bottomCollapsed: false,
        rightTab: 'book' as const,
        bottomTab: 'alerts' as const,
        rightWidth: 360,
        bottomHeight: 220,
      },
    };

    const created = createWorkspaceRecord(baseInput);
    const updated = updateWorkspaceRecord(created, { ...baseInput, layout: 4, focusedIdx: 2 });
    assert.equal(updated.id, created.id);
    assert.equal(updated.layout, 4);
    assert.equal(updated.focusedIdx, 2);

    const renamed = renameWorkspaceRecord(updated, 'Renamed Desk');
    assert.equal(renamed.name, 'Renamed Desk');

    const dup = duplicateWorkspaceRecord(renamed);
    assert.notEqual(dup.id, renamed.id);
    assert.equal(dup.name, 'Renamed Desk (Copy)');
    assert.notEqual(dup.charts[0].id, renamed.charts[0].id);

    // Corrupt JSON recovery
    const corruptStorage = new MemoryStorage();
    corruptStorage.setItem(WORKSPACES_STORAGE_KEY, '{not-valid-json');
    const corruptRepo = new LocalStorageWorkspaceRepository(corruptStorage);
    const recovered = corruptRepo.loadState();
    assert.equal(recovered.ok, false);
    assert.equal(recovered.recoveredFromCorruption, true);
    assert.ok(recovered.data && recovered.data.workspaces.length >= 1);

    // QuotaExceededError resilience
    const quotaStorage = new MemoryStorage(new Error('QuotaExceededError'));
    const quotaRepo = new LocalStorageWorkspaceRepository(quotaStorage);
    const saveRes = quotaRepo.saveState({
      schemaVersion: 2,
      activeWorkspaceId: created.id,
      workspaces: [created],
    });
    assert.equal(saveRes.ok, false);
    assert.match(saveRes.error || '', /QuotaExceededError/);
  });
});

describe('Batch 1 — Settings Repository & Precedence', () => {
  it('preserves exact MEVO visual defaults, clamps invalid values, and resets per category', () => {
    const defaults = createDefaultSettings();
    assert.equal(defaults.appearance.bullColor, '#2EC4B6');
    assert.equal(defaults.appearance.bearColor, '#E05A5A');
    assert.equal(defaults.appearance.bgColor, '#090E1B');

    const { settings, recovered } = validateAndMigrateSettings({
      schemaVersion: 99,
      appearance: { bullColor: 'not-a-hex', bearColor: '#FF0000' },
      behaviour: { defaultViewCount: 99999 },
      interface: { defaultRightWidth: 50, defaultBottomHeight: 9999 },
    });
    assert.equal(recovered, true);
    assert.equal(settings.appearance.bullColor, '#2EC4B6');
    assert.equal(settings.appearance.bearColor, '#FF0000');
    assert.equal(settings.behaviour.defaultViewCount, 450);
    assert.equal(settings.interface.defaultRightWidth, 240);
    assert.equal(settings.interface.defaultBottomHeight, 380);

    const resetOne = resetSettingsCategory(settings, 'appearance');
    assert.equal(resetOne.appearance.bearColor, '#E05A5A');
    assert.equal(resetOne.behaviour.defaultViewCount, 450);

    const resetAll = resetAllSettings();
    assert.deepEqual(resetAll, defaults);
  });

  it('enforces Global -> Workspace -> Chart preference precedence', () => {
    const global = createDefaultSettings();
    global.appearance.bullColor = '#111111';
    global.appearance.bearColor = '#222222';
    global.behaviour.defaultShowVP = true;

    const resolved = resolveChartPreferences(
      global,
      { showVP: false },
      { bullColor: '#333333', bearColor: '#444444' },
      {
        autoScale: false,
        logScale: true,
        viewCount: 80,
        showStructure: true,
        appearance: { bullColor: '#555555' },
      }
    );

    assert.equal(resolved.appearance.bullColor, '#555555');
    assert.equal(resolved.appearance.bearColor, '#444444');
    assert.equal(resolved.appearance.bgColor, '#090E1B');
    assert.equal(resolved.showVP, false);
    assert.equal(resolved.autoScale, false);
    assert.equal(resolved.logScale, true);
    assert.equal(resolved.viewCount, 80);
    assert.equal(resolved.showStructure, true);
  });

  it('handles corrupt JSON and storage quota errors safely in SettingsRepository', () => {
    const badStorage = new MemoryStorage();
    badStorage.setItem(SETTINGS_STORAGE_KEY, '<<<broken');
    const badRepo = new LocalStorageSettingsRepository(badStorage);
    const loadRes = badRepo.load();
    assert.equal(loadRes.ok, false);
    assert.equal(loadRes.recoveredFromCorruption, true);
    assert.equal(loadRes.data?.appearance.bullColor, '#2EC4B6');

    const failRepo = new LocalStorageSettingsRepository(new MemoryStorage(new Error('SecurityError')));
    const saveRes = failRepo.save(createDefaultSettings());
    assert.equal(saveRes.ok, false);
    assert.match(saveRes.error || '', /SecurityError/);
  });
});

describe('Batch 1 — Multi-Chart Sync & Timestamp-Anchored Drawings', () => {
  const start = 1700000000000;
  const h1 = makeSeries(start, 3_600_000, 120);
  const m15 = makeSeries(start, 900_000, 480);

  it('resolves crosshair timestamps accurately across timeframes and flags out-of-coverage', () => {
    const exact = findNearestBarIndexByTimestamp(h1, h1[50].t);
    assert.ok(exact);
    assert.equal(exact.exact, true);
    assert.equal(exact.index, 50);
    assert.equal(exact.withinTolerance, true);

    const midBarTs = h1[50].t + 1_200_000;
    const near = findNearestBarIndexByTimestamp(h1, midBarTs);
    assert.ok(near);
    assert.equal(near.exact, false);
    assert.equal(near.withinTolerance, true);
    assert.equal(near.index, 50);

    const outOfRange = findNearestBarIndexByTimestamp(h1, start - 3_600_000 * 50);
    assert.ok(outOfRange);
    assert.equal(outOfRange.withinTolerance, false);
  });

  it('syncs visible time ranges across 1h -> 15m and returns null when ranges do not overlap', () => {
    const range1h = getVisibleTimeRange(h1, 30, 10);
    assert.ok(range1h);
    const mapped15m = computeSyncedRangeForChart(m15, range1h);
    assert.ok(mapped15m);
    assert.ok(mapped15m.viewCount >= 110 && mapped15m.viewCount <= 125);

    const disjoint = computeSyncedRangeForChart(h1, {
      startTs: start - 3_600_000 * 200,
      endTs: start - 3_600_000 * 100,
    });
    assert.equal(disjoint, null);

    assert.equal(
      sanitizeSharedCrosshair({ ts: h1[10].t, sourceChartId: 'deleted_chart', sourceIdx: 10 }, ['c1', 'c2']),
      null
    );
    assert.ok(
      sanitizeSharedCrosshair({ ts: h1[10].t, sourceChartId: 'c1', sourceIdx: 10 }, ['c1', 'c2'])
    );
  });

  it('keeps timestamp-anchored drawings locked after historical prepend and timeframe changes', () => {
    const baseDrawing: DrawingObject = {
      id: 1,
      tool: 'trend',
      i1: 20,
      p1: h1[20].c,
      i2: 40,
      p2: h1[40].c,
    };
    const anchored = anchorDrawingWithTimestamps(baseDrawing, h1);
    assert.equal(anchored.t1, h1[20].t);
    assert.equal(anchored.t2, h1[40].t);

    // Prepend 200 older hourly bars
    const older = makeSeries(start - 200 * 3_600_000, 3_600_000, 200);
    const extended = [...older, ...h1];
    const resolvedExtended = resolveDrawingIndicesForBars(anchored, extended);
    assert.equal(resolvedExtended.anchoredByTime, true);
    assert.equal(resolvedExtended.inCoverage, true);
    assert.equal(resolvedExtended.i1, 220);
    assert.equal(resolvedExtended.i2, 240);

    // Map onto 15m series
    const resolved15m = resolveDrawingIndicesForBars(anchored, m15);
    assert.equal(resolved15m.anchoredByTime, true);
    assert.equal(m15[resolved15m.i1].t, h1[20].t);
    assert.equal(m15[resolved15m.i2].t, h1[40].t);

    // Legacy index-only drawing fallback
    const legacyResolved = resolveDrawingIndicesForBars(baseDrawing, h1);
    assert.equal(legacyResolved.anchoredByTime, false);
    assert.equal(legacyResolved.i1, 20);
    assert.equal(legacyResolved.i2, 40);
  });
});

describe('Batch 1 — Performance Cache, Diagnostics & Subscription Reconciliation', () => {
  it('invalidates indicator cache on close mutation, length change, and param change, and evicts per chart', () => {
    const cache = new IndicatorCache(50);
    const bars = makeSeries(1700000000000, 3_600_000, 100);
    const sig1 = computeBarsSignature(bars);

    const first = cache.getOrCompute('c1', 'ema:20', sig1, () => calcEMA(bars.map((b) => b.c), 20));
    const second = cache.getOrCompute('c1', 'ema:20', sig1, () => calcEMA(bars.map((b) => b.c), 20));
    assert.equal(first.hit, false);
    assert.equal(second.hit, true);

    // Parameter change -> miss
    const diffParam = cache.getOrCompute('c1', 'ema:50', sig1, () => calcEMA(bars.map((b) => b.c), 50));
    assert.equal(diffParam.hit, false);

    // Bar close mutation -> miss
    const mutated = bars.slice();
    mutated[mutated.length - 1] = { ...mutated[mutated.length - 1], c: mutated[mutated.length - 1].c + 100 };
    const sigMutated = computeBarsSignature(mutated);
    assert.notEqual(sigMutated, sig1);
    const afterMutate = cache.getOrCompute('c1', 'ema:20', sigMutated, () => calcEMA(mutated.map((b) => b.c), 20));
    assert.equal(afterMutate.hit, false);

    // Prepend / length change -> miss
    const prepended = [makeBar(bars[0].t - 3_600_000, 100, 101, 99, 100), ...bars];
    assert.notEqual(computeBarsSignature(prepended), sig1);

    // Per-chart eviction only removes that chart
    cache.getOrCompute('c2', 'ema:20', sig1, () => []);
    cache.clearChartCache('c1');
    const c2Again = cache.getOrCompute('c2', 'ema:20', sig1, () => []);
    assert.equal(c2Again.hit, true);

    // Global eviction helper clears both shared cache and diagnostics
    sharedIndicatorCache.getOrCompute('evict_me', 'k', sig1, () => 1);
    perfDiagnostics.recordChartRender('evict_me', 1.2, 0.5, 1, 0, 100);
    evictChartPerformanceState('evict_me');
    const snap = perfDiagnostics.getSnapshot();
    assert.equal('evict_me' in snap.charts, false);
  });

  it('deduplicates WebSocket subscription keys across 1, 2, 4, and 8 charts and removes stale streams', () => {
    const adapter = new MarketDataAdapter();
    adapter.mode = 'binance-spot';
    // Stub socket creation by inspecting required keys directly without hitting network
    const origStart = (adapter as unknown as { ensureWsSubscribed: (...args: unknown[]) => void }).ensureWsSubscribed;
    (adapter as unknown as { ensureWsSubscribed: (...args: unknown[]) => void }).ensureWsSubscribed = () => {};

    try {
      const specs1 = [{ symbol: 'BTCUSDT', tf: '1h' as const, marketType: 'spot' as const }];
      adapter.reconcileSubscriptions(specs1);
      assert.equal(adapter.getRequiredSubscriptionKeys().length, 1);

      const specs2 = [
        { symbol: 'BTCUSDT', tf: '1h' as const, marketType: 'spot' as const },
        { symbol: 'BTCUSDT', tf: '1h' as const, marketType: 'spot' as const },
      ];
      adapter.reconcileSubscriptions(specs2);
      assert.equal(adapter.getRequiredSubscriptionKeys().length, 1);

      const specs4 = [
        { symbol: 'BTCUSDT', tf: '1h' as const, marketType: 'spot' as const },
        { symbol: 'ETHUSDT', tf: '1h' as const, marketType: 'spot' as const },
        { symbol: 'SOLUSDT', tf: '15m' as const, marketType: 'spot' as const },
        { symbol: 'BTCUSDT', tf: '1h' as const, marketType: 'spot' as const },
      ];
      adapter.reconcileSubscriptions(specs4);
      assert.equal(adapter.getRequiredSubscriptionKeys().length, 3);

      const specs8 = [
        { symbol: 'BTCUSDT', tf: '1m' as const, marketType: 'spot' as const },
        { symbol: 'BTCUSDT', tf: '5m' as const, marketType: 'spot' as const },
        { symbol: 'BTCUSDT', tf: '15m' as const, marketType: 'spot' as const },
        { symbol: 'BTCUSDT', tf: '1h' as const, marketType: 'spot' as const },
        { symbol: 'ETHUSDT', tf: '1h' as const, marketType: 'spot' as const },
        { symbol: 'SOLUSDT', tf: '1h' as const, marketType: 'spot' as const },
        { symbol: 'BNBUSDT', tf: '1h' as const, marketType: 'spot' as const },
        { symbol: 'XRPUSDT', tf: '1h' as const, marketType: 'spot' as const },
      ];
      adapter.reconcileSubscriptions(specs8);
      assert.equal(adapter.getRequiredSubscriptionKeys().length, 8);

      // Workspace switch clears obsolete streams
      adapter.reconcileSubscriptions([{ symbol: 'ETHUSDT', tf: '4h', marketType: 'spot' }]);
      assert.deepEqual(adapter.getRequiredSubscriptionKeys(), ['spot:kline:ETHUSDT:4h']);
    } finally {
      (adapter as unknown as { ensureWsSubscribed: (...args: unknown[]) => void }).ensureWsSubscribed = origStart;
      adapter.stopAllStreams();
    }
  });

  it('measures real cold vs warm indicator compute cost across 1, 2, 4, and 8 charts (500 bars each)', () => {
    const cache = new IndicatorCache(512);
    const diag = new PerfDiagnosticsCollector();
    const counts = [1, 2, 4, 8];

    const runPass = (nCharts: number, chartBarsList: Bar[][], sigs: string[]) => {
      let hits = 0;
      let misses = 0;
      const t0 = performance.now();
      for (let i = 0; i < nCharts; i++) {
        const cid = `bench_${nCharts}_${i}`;
        const bars = chartBarsList[i];
        const sig = sigs[i];
        const c0 = performance.now();
        const closesRes = cache.getOrCompute(cid, 'closes', sig, () => bars.map((b) => b.c));
        const closes = closesRes.value;
        const r1 = cache.getOrCompute(cid, 'ema:20', sig, () => calcEMA(closes, 20));
        const r2 = cache.getOrCompute(cid, 'sma:50', sig, () => calcSMA(closes, 50));
        const r3 = cache.getOrCompute(cid, 'rsi:14', sig, () => calcRSI(closes, 14));
        const r4 = cache.getOrCompute(cid, 'macd', sig, () => calcMACD(closes));
        const r5 = cache.getOrCompute(cid, 'vwap', sig, () => calcSessionVWAP(bars));
        const r6 = cache.getOrCompute(cid, 'bb:20:2', sig, () => calcBB(closes, 20, 2));
        const r7 = cache.getOrCompute(cid, 'smc', sig, () => analyzeMarketStructure(bars, 3));
        const results = [closesRes, r1, r2, r3, r4, r5, r6, r7];
        const h = results.filter((r) => r.hit).length;
        const m = results.length - h;
        hits += h;
        misses += m;
        diag.recordChartRender(cid, performance.now() - c0, performance.now() - c0, h, m, bars.length);
      }
      return { elapsedMs: performance.now() - t0, hits, misses };
    };

    for (const n of counts) {
      cache.clearAll();
      diag.reset();
      const chartBarsList = Array.from({ length: n }, (_, i) =>
        makeSeries(1700000000000, 3_600_000, 500, 50000 + i * 1000)
      );
      const sigs = chartBarsList.map((b) => computeBarsSignature(b));
      const cold = runPass(n, chartBarsList, sigs);
      const warm = runPass(n, chartBarsList, sigs);

      assert.equal(cold.hits, 0);
      assert.equal(cold.misses, n * 8);
      assert.equal(warm.hits, n * 8);
      assert.equal(warm.misses, 0);
      assert.ok(Number.isFinite(cold.elapsedMs) && cold.elapsedMs >= 0);
      assert.ok(Number.isFinite(warm.elapsedMs) && warm.elapsedMs >= 0);

      console.log(
        `[BENCHMARK] ${n} chart(s) x 500 bars: cold=${cold.elapsedMs.toFixed(3)}ms (${cold.misses} misses), warm=${warm.elapsedMs.toFixed(3)}ms (${warm.hits} hits)`
      );
    }
  });
});
