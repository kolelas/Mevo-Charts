import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  evaluateEquityValuation,
} from '../src/engine/fundamentals/calculator';
import { FundamentalDataProvider } from '../src/engine/fundamentals/providers';
import { CalendarEngineManager } from '../src/engine/calendar/manager';
import {
  FairEconomyProvider,
  FinnhubCalendarProvider,
} from '../src/engine/calendar/providers';
import { parseEconomicNumber } from '../src/engine/calendar/surprise';
import {
  computeIndicatorWarmupReport,
  sliceBarsAtReplayTimestamp,
} from '../src/engine/replay/engine';
import { parseTradesCsv } from '../src/engine/journal/csvImport';
import {
  computeJournalAnalytics,
  recalculateTradeMetrics,
} from '../src/engine/journal/calculations';
import { exportJournalTradesCsv } from '../src/engine/journal/storage';
import { JOURNAL_SCHEMA_VERSION, type JournalTradeRecord } from '../src/engine/journal/types';
import {
  createConditionGroup,
  createConditionLeaf,
  DEFAULT_ALERT_DELIVERY,
  DEFAULT_NOTIFICATION_PREFS,
} from '../src/engine/alerts/catalog';
import { evaluateAllAlerts } from '../src/engine/alerts/evaluator';
import { AlertEngineManager } from '../src/engine/alerts/manager';
import { ALERT_SCHEMA_VERSION, type AlertStorageAdapter, type InstitutionalAlert } from '../src/engine/alerts/types';
import { buildChartToolDraftFromPrompt } from '../src/engine/intelligence/chartBuilder';
import {
  archiveAndPruneEvidenceRecords,
  exportEvidenceCsv,
  MAX_EVIDENCE_RECORDS,
  saveEvidenceRecords,
} from '../src/engine/intelligence/evidence';
import {
  importResearchPackagesJson,
  loadResearchPackages,
  RESEARCH_PACKAGES_KEY,
  validateResearchPackageRecord,
} from '../src/engine/intelligence/researchPackages';
import {
  INTELLIGENCE_SCHEMA_VERSION,
  type EvidenceRecord,
  type ResearchPackageRecord,
} from '../src/engine/intelligence/types';
import { getDefaultCostModelForMarket } from '../src/engine/quant/lab/costsAndRisk';
import { runMonteCarloAnalysis } from '../src/engine/quant/lab/monteCarlo';
import { runStrategyOptimizer, runStrategyOptimizerAsync } from '../src/engine/quant/lab/optimizer';
import { runPortfolioBacktest, runPortfolioBacktestAsync } from '../src/engine/quant/lab/portfolio';
import { PRESET_STRATEGIES } from '../src/engine/quant/lab/presets';
import { runUniversalBacktest } from '../src/engine/quant/lab/simulator';
import { saveResearchRun } from '../src/engine/quant/lab/storage';
import {
  QUANT_ENGINE_VERSION,
  type OptimizerReport,
  type PortfolioAllocation,
  type PortfolioReport,
  type ResearchRunRecord,
} from '../src/engine/quant/lab/types';
import { MarketDataAdapter } from '../src/engine/marketData';
import type { Bar, IndicatorConfig } from '../src/types/mevo';

function makeBar(t: number, close: number): Bar {
  return {
    t,
    openTime: t,
    o: close - 1,
    h: close + 2,
    l: close - 2,
    c: close,
    v: 100,
    buyVol: 55,
    sellVol: 45,
    delta: 10,
    takerBuyBaseVolume: 55,
    volumeClass: 'ACTUAL_EXCHANGE_BASE',
    hasVerifiedTakerDelta: true,
    deltaProvenance: 'EXCHANGE_TAKER_BASE',
    isClosed: true,
  };
}

function makeJournalTrade(overrides: Partial<JournalTradeRecord> = {}): JournalTradeRecord {
  const nowIso = '2025-01-10T00:00:00.000Z';
  return {
    id: `tr_${Math.random().toString(36).slice(2, 8)}`,
    schemaVersion: JOURNAL_SCHEMA_VERSION,
    classification: 'manual_historical',
    status: 'closed',
    outcome: 'win',
    symbol: 'BTCUSDT',
    exchange: 'BINANCE-SPOT',
    marketType: 'spot',
    direction: 'long',
    timeframe: '1h',
    entryTimestampMs: 1_736_467_200_000,
    entryPrice: 100,
    exitTimestampMs: 1_736_470_800_000,
    exitPrice: 110,
    positionSize: 1,
    remainingSize: 0,
    fees: 0,
    fundingCost: 0,
    grossPnl: 10,
    realizedPnl: 10,
    strategyName: 'Trend',
    setupCategory: 'Breakout',
    marketRegime: 'Trending',
    tags: [],
    fills: [],
    annotations: {
      preTradeThesis: '',
      entryReasoning: '',
      riskAssessment: '',
      exitReasoning: '',
      postTradeReview: '',
      lessonsLearned: '',
      mistakesAndRuleViolations: '',
    },
    revisionHistory: [],
    createdAt: nowIso,
    updatedAt: nowIso,
    ...overrides,
  };
}

function makeValidResearchPackage(overrides: Partial<ResearchPackageRecord> = {}): ResearchPackageRecord {
  const nowIso = '2025-01-10T00:00:00.000Z';
  return {
    id: 'pkg_valid_1',
    schemaVersion: INTELLIGENCE_SCHEMA_VERSION,
    title: 'BTC Momentum Study',
    description: 'Reproducible EMA trend study.',
    status: 'active',
    symbol: 'BTCUSDT',
    exchange: 'BINANCE-SPOT',
    marketType: 'spot',
    timeframes: ['1h'],
    historicalPeriodLabel: '2025-01-01 → 2025-01-10',
    providerIdentity: 'Binance Spot',
    datasetFingerprint: 'ds_abcdef1234567890',
    dataQualityState: 'verified',
    dataQualitySummary: 'All closed bars verified.',
    indicators: [
      { uid: 'ind_ema20', id: 'ema', period: 20, color: '#3b82f6', width: 1.5, visible: true },
    ],
    strategyConfig: { presetId: 'preset_ema_rsi_trend' },
    replaySessionIds: [],
    journalTradeIds: [],
    regimeSummary: 'Trending up',
    regimePrimaryLabel: 'trending_up',
    evidenceIds: [],
    evidenceSnapshotCount: 0,
    annotationsSummary: 'Clean breakout structure',
    aiAnalysisSummary: '',
    conclusions: 'Positive trend persistence.',
    limitations: ['OHLCV bar resolution'],
    tags: ['btc', 'trend'],
    reproducibilityStatus: 'exact_fingerprint',
    createdAt: nowIso,
    updatedAt: nowIso,
    ...overrides,
  };
}

function withMockLocalStorage<T>(fn: (store: Map<string, string>) => T): T {
  const data = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key: string) => (data.has(key) ? data.get(key)! : null),
    key: (index: number) => Array.from(data.keys())[index] ?? null,
    removeItem: (key: string) => {
      data.delete(key);
    },
    setItem: (key: string, value: string) => {
      data.set(key, String(value));
    },
  };
  const prevDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: mockStorage },
    configurable: true,
    writable: true,
  });
  try {
    return fn(data);
  } finally {
    if (prevDesc) {
      Object.defineProperty(globalThis, 'window', prevDesc);
    } else {
      delete (globalThis as { window?: unknown }).window;
    }
  }
}

describe('Release Readiness: Fundamentals, Calendar & Replay', () => {
  it('separates baseline_snapshot provenance from live funding sync and evaluates missing equity ratios honestly', async () => {
    const provider = new FundamentalDataProvider();
    const btcBefore = provider.getRecord('BTCUSDT');
    assert.ok(btcBefore);
    assert.equal(btcBefore.provenance, 'baseline_snapshot');
    assert.equal(btcBefore.observationDate, '2024-12-20');
    assert.equal(btcBefore.retrievalDateMs, null);
    assert.equal(btcBefore.liveFundingProvenance, 'baseline_snapshot');

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          fundingList: [{ symbol: 'BTCUSDT', lastFundingRate: '0.00025' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    try {
      await provider.fetchLiveFundingRates();
      const btcAfter = provider.getRecord('BTCUSDT');
      assert.ok(btcAfter?.crypto);
      assert.equal(btcAfter.provenance, 'baseline_snapshot');
      assert.equal(btcAfter.observationDate, '2024-12-20');
      assert.equal(btcAfter.retrievalDateMs, null);
      assert.equal(btcAfter.liveFundingProvenance, 'live_verified');
      assert.ok(btcAfter.liveFundingUpdatedMs != null);
      assert.equal(btcAfter.crypto.fundingRate8h, 0.00025);
    } finally {
      globalThis.fetch = origFetch;
    }

    const fxCtx = provider.getFxPairContext('EURUSD');
    assert.ok(fxCtx);
    assert.equal(fxCtx.baseCurrency, 'EUR');
    assert.equal(fxCtx.quoteCurrency, 'USD');
    assert.equal(typeof fxCtx.rateDifferentialBps, 'number');

    const unavailableVal = evaluateEquityValuation({
      beta: 1.1,
    });
    assert.equal(unavailableVal.valuationBias, 'unavailable');
  });

  it('drops malformed calendar timestamps instead of inventing Date.now(), marks Finnhub requires_api_key, and parses dash placeholders as null', async () => {
    assert.equal(parseEconomicNumber('—'), null);
    assert.equal(parseEconomicNumber('–'), null);
    assert.equal(parseEconomicNumber('TBD'), null);
    assert.equal(parseEconomicNumber('3.2%')?.value, 3.2);

    const finnhub = new FinnhubCalendarProvider();
    assert.equal(finnhub.status, 'requires_api_key');

    const fe = new FairEconomyProvider();
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          events: [
            {
              title: 'US CPI YoY',
              country: 'USD',
              dateIso: '2025-02-12T13:30:00.000Z',
              impact: 'High',
              forecast: '2.9%',
              previous: '2.9%',
              actual: '—',
            },
            {
              title: 'Corrupt Event Missing Timestamp',
              country: 'USD',
              dateIso: 'not-a-real-date',
              impact: 'High',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    try {
      const events = await fe.fetchEvents();
      assert.equal(events.length, 1);
      assert.equal(events[0].title, 'US CPI YoY');
      assert.equal(events[0].actual, undefined);
      assert.equal(events[0].timestampMs, Date.parse('2025-02-12T13:30:00.000Z'));
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('enforces replay anti-look-ahead slicing and reads custom MACD/Stoch/Donchian warmup parameters', () => {
    const baseTs = 1_736_000_000_000;
    const step = 3_600_000;
    const bars = Array.from({ length: 10 }, (_, i) => makeBar(baseTs + i * step, 100 + i));

    const slice = sliceBarsAtReplayTimestamp(bars, baseTs + 4 * step + 1_000);
    assert.equal(slice.visibleBars.length, 5);
    assert.equal(slice.currentIndex, 4);
    assert.ok(slice.visibleBars.every((b) => b.t <= baseTs + 4 * step + 1_000));

    const indicators: IndicatorConfig[] = [
      { uid: 'ind_1', id: 'macd', period: 12, color: '#fff', width: 1, visible: true, params: { slowPeriod: 40, signalPeriod: 12 } },
      { uid: 'ind_2', id: 'stoch', period: 20, color: '#fff', width: 1, visible: true, params: { smoothK: 5, smoothD: 4 } },
      { uid: 'ind_3', id: 'dc', period: 30, color: '#fff', width: 1, visible: true },
    ];
    const warmup = computeIndicatorWarmupReport(25, indicators);
    assert.equal(warmup[0].requiredBars, 52);
    assert.equal(warmup[0].ready, false);
    assert.equal(warmup[1].requiredBars, 29);
    assert.equal(warmup[1].ready, false);
    assert.equal(warmup[2].requiredBars, 30);
    assert.equal(warmup[2].ready, false);
  });
});

describe('Release Readiness: Journal, Alerts & Intelligence Security', () => {
  it('prevents Side/id column collision on CSV import, caps over-exit PnL, and computes exact expectancy with break-even trades', () => {
    const csv = [
      'id,Date(UTC),Symbol,Side,EntryPrice,Qty',
      'row_99,2025-01-10T12:00:00Z,BTCUSDT,SELL,95000,0.5',
    ].join('\n');
    const preview = parseTradesCsv(csv, []);
    assert.equal(preview.errorRows.length, 0);
    assert.equal(preview.validTrades.length, 1);
    assert.equal(preview.validTrades[0].direction, 'short');

    // Over-exit quantity (exit 5 when entry was 2) must cap closed PnL at entry size (2)
    const overExitTrade = recalculateTradeMetrics(
      makeJournalTrade({
        direction: 'long',
        fills: [
          { id: 'e1', side: 'entry', timestampMs: 1000, price: 100, quantity: 2, fee: 0, funding: 0 },
          { id: 'x1', side: 'exit', timestampMs: 2000, price: 110, quantity: 5, fee: 0, funding: 0 },
        ],
      })
    );
    assert.equal(overExitTrade.grossPnl, 20);
    assert.equal(overExitTrade.realizedPnl, 20);

    // Expectancy with 1 win (+100), 1 loss (-50), 2 break-even (0) = (100 - 50) / 4 = +12.5
    const analytics = computeJournalAnalytics([
      makeJournalTrade({ outcome: 'win', realizedPnl: 100, grossPnl: 100 }),
      makeJournalTrade({ outcome: 'loss', realizedPnl: -50, grossPnl: -50 }),
      makeJournalTrade({ outcome: 'break_even', realizedPnl: 0, grossPnl: 0 }),
      makeJournalTrade({ outcome: 'break_even', realizedPnl: 0, grossPnl: 0 }),
    ]);
    assert.equal(analytics.expectancy, 12.5);
  });

  it('requires recurring_rearm alerts to observe a false state after cooldown before re-firing and populates full external notification fields', () => {
    const adapter = new MarketDataAdapter();
    adapter.mode = 'binance-spot';
    const step = 3_600_000;
    const t0 = 1_736_000_000_000;
    adapter.customSeries['BTCUSDT'] = [
      makeBar(t0, 100),
      makeBar(t0 + step, 105),
      makeBar(t0 + 2 * step, 106),
    ];

    const leaf = createConditionLeaf('price_above', '1h', { threshold: 102, evalTiming: 'closed_bar' });
    const alert: InstitutionalAlert = {
      id: 'alt_rearm_test',
      schemaVersion: ALERT_SCHEMA_VERSION,
      name: 'BTC > 102',
      note: '',
      status: 'active',
      priority: 'high',
      target: { mode: 'single', symbol: 'BTCUSDT', marketType: 'spot' },
      rootGroup: createConditionGroup('AND', [leaf]),
      frequency: 'recurring_rearm',
      cooldownSeconds: 5,
      maxTriggers: null,
      expiresAtMs: null,
      delivery: { ...DEFAULT_ALERT_DELIVERY },
      createdAtMs: t0,
      updatedAtMs: t0,
      triggerCount: 0,
      runtimeState: {},
    };

    try {
      // Pass 1: price = 106 > 102 -> triggers once
      const pass1 = evaluateAllAlerts({
        alerts: [alert],
        watchlists: [],
        adapter,
        nowMs: t0 + 3 * step + 1000,
      });
      assert.equal(pass1.newEvents.length, 1);

      // Pass 2: after cooldown expires on next bar, price STILL 108 (>102) without dropping below -> must NOT fire again
      adapter.customSeries['BTCUSDT'].push(makeBar(t0 + 3 * step, 108));
      const pass2 = evaluateAllAlerts({
        alerts: pass1.updatedAlerts,
        watchlists: [],
        adapter,
        nowMs: t0 + 4 * step + 10_000,
      });
      assert.equal(pass2.newEvents.length, 0);

      // Pass 3: price drops to 99 (<102) -> records false state (re-arms)
      adapter.customSeries['BTCUSDT'].push(makeBar(t0 + 4 * step, 99));
      const pass3 = evaluateAllAlerts({
        alerts: pass2.updatedAlerts,
        watchlists: [],
        adapter,
        nowMs: t0 + 5 * step + 10_000,
      });
      assert.equal(pass3.newEvents.length, 0);
      assert.equal(pass3.updatedAlerts[0].runtimeState?.['BTCUSDT:spot']?.lastConditionBooleans?.root, false);

      // Pass 4: price rises back above 102 -> fires cleanly on new edge
      adapter.customSeries['BTCUSDT'].push(makeBar(t0 + 5 * step, 104));
      const pass4 = evaluateAllAlerts({
        alerts: pass3.updatedAlerts,
        watchlists: [],
        adapter,
        nowMs: t0 + 6 * step + 10_000,
      });
      assert.equal(pass4.newEvents.length, 1);
    } finally {
      adapter.stopAllStreams();
    }

    const memStorage: AlertStorageAdapter = {
      kind: 'memory',
      loadAll: () => ({
        alerts: [],
        history: [],
        notifications: [],
        preferences: { ...DEFAULT_NOTIFICATION_PREFS },
        migratedLegacyCount: 0,
      }),
      saveAlerts: () => ({ ok: true }),
      saveHistory: () => ({ ok: true }),
      saveNotifications: () => ({ ok: true }),
      savePreferences: () => ({ ok: true }),
    };
    const mgr = new AlertEngineManager(memStorage);
    mgr.recordExternalNotification({ title: 'US NFP Released', summary: 'Actual 190K vs 175K', priority: 'high', symbol: 'USD' });
    const notif = mgr.getSnapshot().notifications[0];
    assert.equal(notif.title, 'US NFP Released');
    assert.equal(notif.body, 'Actual 190K vs 175K');
    assert.equal(notif.marketType, 'spot');
    assert.equal(notif.timeframe, '1h');
    assert.equal(notif.triggerPrice, null);
    assert.ok(notif.createdAtMs > 0);
    mgr.dispose();
  });

  it('emits valid native indicator id "dc", strips prototype pollution in package imports, and neutralizes CSV formulas while preserving negative numbers', () => {
    const draft = buildChartToolDraftFromPrompt('Show structure swing channel 25');
    assert.equal(draft.spec.supportedNativeIndicator?.id, 'dc');

    const validPkg = makeValidResearchPackage({ id: 'pkg_1', title: 'Safe Research' });
    const pollutedPayload = JSON.stringify({
      packages: [
        {
          ...validPkg,
          __proto__: { polluted: 'yes' },
        },
      ],
    });
    const imported = importResearchPackagesJson([], pollutedPayload);
    assert.equal(imported.imported, 1);
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
    assert.equal(Object.prototype.hasOwnProperty.call(imported.packages[0], '__proto__'), false);

    const malformed = importResearchPackagesJson([], '{"packages":[{"id":"","title":"No ID","symbol":"BTCUSDT"}]}');
    assert.equal(malformed.imported, 0);
    assert.equal(malformed.skipped, 1);
    assert.ok((malformed.validationErrors?.length ?? 0) >= 1);

    const oversized = importResearchPackagesJson([], 'x'.repeat(5 * 1024 * 1024 + 10));
    assert.equal(oversized.imported, 0);
    assert.ok(oversized.error?.includes('5MB'));

    const csvOut = exportJournalTradesCsv([
      makeJournalTrade({
        strategyName: '=cmd|"/C calc"!A0',
        setupCategory: '-cmd|foo',
        realizedPnl: -42.5,
      }),
    ]);
    assert.ok(csvOut.includes(`"'=cmd|`));
    assert.ok(csvOut.includes(`"'-cmd|foo"`));
    assert.ok(csvOut.includes('"-42.5000"'));

    const evdCsv = exportEvidenceCsv([
      {
        id: 'ev_1',
        schemaVersion: 1,
        createdAt: '2025-01-10T00:00:00Z',
        category: 'technical_indicator',
        provenance: 'calculated_indicator',
        title: 'Test',
        symbol: 'BTCUSDT',
        marketType: 'spot',
        timeframe: '1h',
        provider: 'Binance',
        sourceDataset: 'BINANCE-SPOT',
        sourceTimestampMs: 1_736_467_200_000,
        retrievalTimestampMs: 1_736_467_200_000,
        historicalRangeLabel: '2025-01-10',
        dataFreshnessMs: 0,
        qualityState: 'verified',
        calculationOrIndicator: '+SUM(1,2)',
        parameters: {},
        rawObservations: [],
        derivedResult: '-15.25',
        datasetFingerprint: 'abc',
        confidenceLimitations: [],
        tags: [],
      },
    ]);
    assert.ok(evdCsv.includes(`"'+SUM(1,2)"`));
    assert.ok(evdCsv.includes('"-15.25"'));
  });
});

describe('Final Correction Pass: Calendar Health, Evidence Retention & Package Validation', () => {
  it('separates macro event health from funding health, preserves offline historical records on outage, and distinguishes stale/fresh cached provenance', async () => {
    const origFetch = globalThis.fetch;

    try {
      // Case 1: HTTP 200 where Binance funding succeeded, but macro calendar feed failed 502
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            events: [],
            eventsStatus: 502,
            eventsError: 'ForexFactory upstream HTTP 502',
            eventsCached: false,
            eventsTs: null,
            eventsHealth: 'unavailable',
            fundingStatus: 200,
            fundingHealth: 'live',
            fundingList: [{ symbol: 'BTCUSDT', lastFundingRate: '0.0001' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;

      const manager = new CalendarEngineManager();
      await manager.refresh(true);
      const healthUnavailable = manager.getFeedHealth();
      assert.equal(healthUnavailable.status, 'historical_only');
      assert.equal(healthUnavailable.eventsStatus, 502);
      assert.ok(healthUnavailable.historicalCount > 0);
      assert.ok(healthUnavailable.error?.includes('502'));
      assert.ok(manager.getAllEvents().some((e) => e.provenance === 'historical_verified'));

      // Case 2: Stale cached events returned while upstream refresh failed -> never labeled live_verified
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            events: [
              {
                title: 'US NFP',
                country: 'USD',
                dateIso: '2025-02-07T13:30:00.000Z',
                impact: 'High',
                forecast: '170K',
                previous: '216K',
                actual: '190K',
              },
            ],
            eventsStatus: 503,
            eventsError: 'Upstream HTTP 503 (serving stale cache)',
            eventsCached: true,
            eventsTs: 1_738_935_000_000,
            eventsHealth: 'cached_stale',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;

      await manager.refresh(true);
      const healthStale = manager.getFeedHealth();
      assert.equal(healthStale.status, 'cached_stale');
      assert.equal(healthStale.eventsCached, true);
      assert.ok(healthStale.error?.includes('503'));
      const nfp = manager.getAllEvents().find((e) => e.title === 'US NFP');
      assert.ok(nfp);
      assert.equal(nfp.provenance, 'cached_stale');
      assert.notEqual(nfp.provenance, 'live_verified');

      // Case 3: Fresh cached proxy events -> tagged cached_fresh (not live_verified)
      const fe = new FairEconomyProvider();
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            events: [
              {
                title: 'ECB Rate Decision',
                country: 'EUR',
                dateIso: '2025-02-10T13:15:00.000Z',
                impact: 'High',
                forecast: '2.75%',
                previous: '3.00%',
              },
            ],
            eventsStatus: 200,
            eventsError: null,
            eventsCached: true,
            eventsTs: Date.now() - 60_000,
            eventsHealth: 'cached_fresh',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;

      const cachedEvents = await fe.fetchEvents(false);
      assert.equal(cachedEvents.length, 1);
      assert.equal(cachedEvents[0].provenance, 'cached_fresh');
      assert.equal(fe.lastFeedHealth.status, 'cached_fresh');
      assert.equal(fe.lastError, null);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('surfaces Evidence Engine 400-record cap warnings without mutating in-memory records and supports non-destructive archive pruning', () => {
    withMockLocalStorage(() => {
      const records: EvidenceRecord[] = Array.from({ length: MAX_EVIDENCE_RECORDS + 5 }, (_, idx) => ({
        id: `ev_${idx}`,
        schemaVersion: INTELLIGENCE_SCHEMA_VERSION,
        createdAt: '2025-01-10T00:00:00.000Z',
        category: 'technical_indicator',
        provenance: 'calculated_indicator',
        title: `Record ${idx}`,
        symbol: 'BTCUSDT',
        marketType: 'spot',
        timeframe: '1h',
        provider: 'Binance',
        sourceDataset: 'BINANCE-SPOT',
        sourceTimestampMs: 1_736_467_200_000 - idx * 60_000,
        retrievalTimestampMs: 1_736_467_200_000,
        historicalRangeLabel: '2025-01-10',
        dataFreshnessMs: 0,
        qualityState: 'verified',
        calculationOrIndicator: 'EMA(20)',
        parameters: {},
        rawObservations: [],
        derivedResult: `${100 + idx}`,
        confidenceLimitations: [],
        tags: [],
      }));

      const saveRes = saveEvidenceRecords(records);
      assert.equal(saveRes.ok, true);
      assert.equal(saveRes.trimmedCount, 5);
      assert.ok(saveRes.warning?.includes('5 older record(s) omitted'));
      // Caller's in-memory array remains intact
      assert.equal(records.length, MAX_EVIDENCE_RECORDS + 5);

      const pruned = archiveAndPruneEvidenceRecords(records, MAX_EVIDENCE_RECORDS);
      assert.equal(pruned.kept.length, MAX_EVIDENCE_RECORDS);
      assert.equal(pruned.omittedCount, 5);
      const parsedArchive = JSON.parse(pruned.archiveJson) as { records: EvidenceRecord[] };
      assert.equal(parsedArchive.records.length, MAX_EVIDENCE_RECORDS + 5);
    });
  });

  it('rejects malformed or partial ResearchPackageRecord entries while preserving valid items and sanitizing stored loads', () => {
    const valid = makeValidResearchPackage({ id: 'pkg_ok_1' });

    assert.equal(validateResearchPackageRecord({ id: 'partial', title: 'Only 3 fields', symbol: 'BTCUSDT' }).ok, false);
    assert.equal(validateResearchPackageRecord({ ...valid, status: 'pending' }).ok, false);
    assert.equal(validateResearchPackageRecord({ ...valid, marketType: 'equity' }).ok, false);
    assert.equal(validateResearchPackageRecord({ ...valid, timeframes: ['99m'] }).ok, false);
    assert.equal(validateResearchPackageRecord({ ...valid, indicators: [{ id: 'ema' }] }).ok, false);
    assert.equal(validateResearchPackageRecord({ ...valid, strategyConfig: 'bad-string' }).ok, false);
    assert.equal(validateResearchPackageRecord({ ...valid, createdAt: 'not-a-date' }).ok, false);
    assert.equal(validateResearchPackageRecord({ ...valid, dataQualityState: 'bogus' }).ok, false);
    assert.equal(validateResearchPackageRecord({ ...valid, regimePrimaryLabel: 'bogus' }).ok, false);
    assert.equal(validateResearchPackageRecord({ ...valid, reproducibilityStatus: 'bogus' }).ok, false);

    const mixedBundle = JSON.stringify({
      packages: [
        valid,
        { ...valid, id: 'pkg_bad_tf', timeframes: [] },
        { ...valid, id: 'pkg_bad_ind', indicators: [{ uid: 'x', id: 'ema', period: -5, color: '#fff', visible: true }] },
      ],
    });
    const res = importResearchPackagesJson([], mixedBundle);
    assert.equal(res.imported, 1);
    assert.equal(res.skipped, 2);
    assert.equal(res.packages.length, 1);
    assert.equal(res.packages[0].id, 'pkg_ok_1');
    assert.equal(res.validationErrors?.length, 2);

    withMockLocalStorage((store) => {
      store.set(
        RESEARCH_PACKAGES_KEY,
        JSON.stringify([valid, { id: 'corrupt', title: 'Missing required fields', symbol: 'ETHUSDT' }])
      );
      const loaded = loadResearchPackages();
      assert.equal(loaded.packages.length, 1);
      assert.equal(loaded.packages[0].id, 'pkg_ok_1');
      assert.ok(loaded.warning?.includes('Skipped 1 malformed'));
    });
  });
});

describe('Final Correction Pass: Quant Lab Cancellation, Portfolio FX & Compaction Metadata', () => {
  it('sets interruptedReason cleanly when strategy optimizer is cancelled during OOS holdout evaluation', async () => {
    const startTs = Date.UTC(2025, 0, 1, 0, 0, 0);
    const bars = Array.from({ length: 140 }, (_, i) => {
      const wave = Math.sin(i / 6) * 8 + i * 0.15;
      return makeBar(startTs + i * 3_600_000, 100 + wave);
    });
    const strategy = PRESET_STRATEGIES[0];
    const costModel = getDefaultCostModelForMarket('spot', 'BTCUSDT');

    let callsSync = 0;
    const syncRep = runStrategyOptimizer(
      bars,
      strategy,
      {
        startingCapital: 10_000,
        intrabarPolicy: 'conservative_sl_first',
        costModel,
        symbol: 'BTCUSDT',
        timeframe: '1h',
      },
      {
        method: 'grid',
        objective: 'net_return_pct',
        paramSpecs: [{ paramId: 'fastLen', label: 'Fast EMA', enabled: true, min: 8, max: 12, step: 4 }],
        maxEvaluations: 2,
        maxDurationMs: 10_000,
        holdoutRatio: 0.25,
        seed: 7,
      },
      {
        // First 2 evaluations pass IS search (1 call each), cancel triggers right at OOS holdout phase
        shouldCancel: () => {
          callsSync++;
          return callsSync > 2;
        },
      }
    );
    assert.equal(syncRep.cancelled, true);
    assert.equal(syncRep.interruptedReason, 'Cancelled by user');

    let asyncCancel = false;
    const asyncRep = await runStrategyOptimizerAsync(
      bars,
      strategy,
      {
        startingCapital: 10_000,
        intrabarPolicy: 'conservative_sl_first',
        costModel,
        symbol: 'BTCUSDT',
        timeframe: '1h',
      },
      {
        method: 'grid',
        objective: 'net_return_pct',
        paramSpecs: [{ paramId: 'fastLen', label: 'Fast EMA', enabled: true, min: 8, max: 12, step: 4 }],
        maxEvaluations: 2,
        maxDurationMs: 10_000,
        holdoutRatio: 0.25,
        seed: 7,
      },
      {
        onProgress: (p) => {
          if (p.completed >= 2) asyncCancel = true;
        },
        shouldCancel: () => asyncCancel,
      }
    );
    assert.equal(asyncRep.cancelled, true);
    assert.equal(asyncRep.interruptedReason, 'Cancelled by user');
  });

  it('halts portfolio backtest loop immediately on mid-run stale FX and populates accurate member metrics on early cancel', async () => {
    const startTs = Date.UTC(2025, 0, 1, 0, 0, 0);
    // 60 daily bars (~60 days) so FX rate provided only at start becomes stale after >7 days
    const barsUsd = Array.from({ length: 60 }, (_, i) =>
      makeBar(startTs + i * 86_400_000, 100 + Math.sin(i / 4) * 5 + i * 0.3)
    );
    const barsEur = Array.from({ length: 60 }, (_, i) =>
      makeBar(startTs + i * 86_400_000, 1.1 + Math.sin(i / 5) * 0.02)
    );
    const strat = {
      ...PRESET_STRATEGIES[0],
      id: 'pf_test_strat',
    };
    const allocations: PortfolioAllocation[] = [
      { id: 'al_btc', strategyId: strat.id, symbol: 'BTCUSDT', marketType: 'spot', timeframe: '1d', capitalWeightPct: 50, enabled: true },
      { id: 'al_eur', strategyId: strat.id, symbol: 'BTCEUR', marketType: 'spot', timeframe: '1d', capitalWeightPct: 50, enabled: true },
    ];
    const barsByKey = {
      'spot:BTCUSDT:1d': barsUsd,
      'spot:BTCEUR:1d': barsEur,
    };

    const blockedReport = runPortfolioBacktest({
      allocations,
      strategiesById: { [strat.id]: strat },
      barsByKey,
      startingCapital: 10_000,
      intrabarPolicy: 'conservative_sl_first',
      portfolioRiskConfig: { baseCurrency: 'USDT' },
      fxRatesByPair: {
        // Fresh at day 0..3, then completely absent -> becomes stale after 7 days mid-run
        EURUSDT: [{ ts: startTs, rate: 1.08 }],
      },
    });
    assert.equal(blockedReport.combinedTotalsValid, false);
    assert.equal(blockedReport.fxStatus, 'blocked');
    assert.ok((blockedReport.blockedReasons?.length ?? 0) >= 1);
    assert.ok(blockedReport.alignmentSummary.totalTimestamps < 60);

    // Mid-run cancellation after timestamp 120 in async mode
    const longBarsUsd = Array.from({ length: 250 }, (_, i) =>
      makeBar(startTs + i * 3_600_000, 100 + Math.sin(i / 6) * 5 + i * 0.15)
    );
    let cancelPortfolio = false;
    const cancelledReport = await runPortfolioBacktestAsync(
      {
        allocations: [allocations[0]],
        strategiesById: { [strat.id]: strat },
        barsByKey: { 'spot:BTCUSDT:1d': longBarsUsd },
        startingCapital: 10_000,
        intrabarPolicy: 'conservative_sl_first',
      },
      {
        onProgress: (msg) => {
          if (msg.startsWith('Shared-account simulation (0/')) {
            cancelPortfolio = true;
          }
        },
        shouldCancel: () => cancelPortfolio,
      }
    );
    assert.equal(cancelledReport.cancelled, true);
    assert.equal(cancelledReport.members[0].report.barsTotal, 250);
    assert.ok((cancelledReport.members[0].report.barsProcessed ?? 0) > 0);
    assert.ok((cancelledReport.members[0].report.barsProcessed ?? 250) < 250);
    assert.ok(cancelledReport.limitations.some((l) => l.includes('cancelled')));
  });

  it('tracks accurate archivedCounts and compaction state across Monte Carlo, Optimizer, and Portfolio research runs', () => {
    withMockLocalStorage(() => {
      const startTs = Date.UTC(2025, 0, 1, 0, 0, 0);
      const bars = Array.from({ length: 120 }, (_, i) =>
        makeBar(startTs + i * 3_600_000, 100 + Math.sin(i / 4) * 4 + i * 0.2)
      );
      const strategy = PRESET_STRATEGIES[0];
      const costModel = getDefaultCostModelForMarket('spot', 'BTCUSDT');
      const baseline = runUniversalBacktest(bars, strategy, {
        startingCapital: 10_000,
        intrabarPolicy: 'conservative_sl_first',
        costModel,
        symbol: 'BTCUSDT',
        timeframe: '1h',
      });

      const baseRunMeta = {
        engineVersion: QUANT_ENGINE_VERSION,
        runTimestamp: new Date().toISOString(),
        strategySnapshot: strategy,
        parameters: { fastLen: 12 },
        datasetInfo: baseline.datasetInfo,
        startingCapital: 10_000,
        intrabarPolicy: 'conservative_sl_first' as const,
        costModel,
        riskConfig: strategy.risk,
        limitations: [],
      };

      // 1) Monte Carlo with path > 80 points triggers samplePathPoints downsampling
      const mcRaw = runMonteCarloAnalysis({
        baselineReport: baseline,
        config: {
          method: 'resample',
          iterations: 25,
          blockSize: 4,
          seed: 42,
          costPerturbPct: 0,
          slippagePerturbPct: 0,
          paramPerturbPct: 0,
          ruinDrawdownPct: 50,
        },
      });
      const mcLong = {
        ...mcRaw,
        samplePaths: [Array.from({ length: 160 }, (_, i) => 10_000 + i)],
      };
      const mcSave = saveResearchRun({
        ...baseRunMeta,
        id: 'run_mc_compact',
        runType: 'monte_carlo',
        label: 'MC Test',
        monteCarloReport: mcLong,
      } satisfies ResearchRunRecord);
      assert.equal(mcSave.ok, true);
      const mcStored = mcSave.runs.find((r) => r.id === 'run_mc_compact')!;
      assert.equal(mcStored.isCompactedSummary, true);
      assert.equal(mcStored.archivedCounts?.samplePaths, 1);
      assert.equal(mcStored.archivedCounts?.storedSamplePaths, 1);
      assert.equal(mcStored.archivedCounts?.samplePathPoints, 160);
      assert.equal(mcStored.archivedCounts?.storedSamplePathPoints, 80);

      // 2) Optimizer with > 100 candidates records candidates vs storedCandidates
      const baseOpt: OptimizerReport = {
        method: 'grid',
        objective: 'net_return_pct',
        evaluationsCompleted: 120,
        elapsedMs: 100,
        cancelled: false,
        interruptedReason: null,
        totalSpaceHint: 120,
        candidates: Array.from({ length: 120 }, (_, i) => ({
          rank: i + 1,
          params: { fastLen: 10 },
          objectiveScore: 10 - i * 0.05,
          inSampleReturnPct: 5,
          inSampleNetProfit: 500,
          inSampleTrades: 10,
          inSampleProfitFactor: 1.5,
          inSampleSharpe: 1.2,
          inSampleMaxDdPct: 4,
          oosReturnPct: null,
          oosTrades: null,
          oosSharpe: null,
          oosMaxDdPct: null,
          stabilityScore: 80,
        })),
        sensitivity: {},
        surface2D: null,
        holdoutRange: null,
        inSampleRange: { startTs, endTs: startTs + 3_600_000, barCount: 120 },
        limitations: [],
      };
      const optSave = saveResearchRun({
        ...baseRunMeta,
        id: 'run_opt_compact',
        runType: 'optimizer',
        label: 'Opt Test',
        optimizerReport: baseOpt,
      } satisfies ResearchRunRecord);
      assert.equal(optSave.ok, true);
      const optStored = optSave.runs.find((r) => r.id === 'run_opt_compact')!;
      assert.equal(optStored.isCompactedSummary, true);
      assert.equal(optStored.archivedCounts?.candidates, 120);
      assert.equal(optStored.archivedCounts?.storedCandidates, 100);

      // 3) Portfolio with > 220 combined points & > 220 member equity points records all member/portfolio counts
      const pfBig = {
        ...runPortfolioBacktest({
          allocations: [
            { id: 'al_1', strategyId: strategy.id, symbol: 'BTCUSDT', marketType: 'spot', timeframe: '1h', capitalWeightPct: 100, enabled: true },
          ],
          strategiesById: { [strategy.id]: strategy },
          barsByKey: { 'spot:BTCUSDT:1h': bars },
          startingCapital: 10_000,
          intrabarPolicy: 'conservative_sl_first',
        }),
      } as PortfolioReport;
      pfBig.combinedCurve = Array.from({ length: 300 }, (_, i) => ({
        barIdx: i,
        ts: startTs + i * 3_600_000,
        equity: 10_000 + i,
        balance: 10_000 + i,
        drawdownPct: 0,
        exposurePct: 10,
        openPositions: 0,
      }));
      pfBig.members[0].report.equityCurve = pfBig.combinedCurve.slice();
      const pfSave = saveResearchRun({
        ...baseRunMeta,
        id: 'run_pf_compact',
        runType: 'portfolio',
        label: 'Portfolio Test',
        portfolioReport: pfBig,
      } satisfies ResearchRunRecord);
      assert.equal(pfSave.ok, true);
      const pfStored = pfSave.runs.find((r) => r.id === 'run_pf_compact')!;
      assert.equal(pfStored.isCompactedSummary, true);
      assert.equal(pfStored.archivedCounts?.equityPoints, 300);
      assert.ok((pfStored.archivedCounts?.storedEquityPoints ?? 300) <= 221);
      assert.equal(pfStored.archivedCounts?.memberEquityPoints, 300);
      assert.ok((pfStored.archivedCounts?.storedMemberEquityPoints ?? 300) <= 221);
      assert.equal(pfStored.archivedCounts?.memberRiskDecisions, pfBig.members[0].report.riskDecisions.length);
    });
  });
});

