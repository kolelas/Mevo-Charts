import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  evaluateEquityValuation,
} from '../src/engine/fundamentals/calculator';
import { FundamentalDataProvider } from '../src/engine/fundamentals/providers';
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
import { exportEvidenceCsv } from '../src/engine/intelligence/evidence';
import { importResearchPackagesJson } from '../src/engine/intelligence/researchPackages';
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

    const pollutedPayload = '{"packages":[{"id":"pkg_1","title":"Safe Research","symbol":"BTCUSDT","__proto__":{"polluted":"yes"}}]}';
    const imported = importResearchPackagesJson([], pollutedPayload);
    assert.equal(imported.imported, 1);
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
    assert.equal(Object.prototype.hasOwnProperty.call(imported.packages[0], '__proto__'), false);

    const malformed = importResearchPackagesJson([], '{"packages":[{"id":"","title":"No ID","symbol":"BTCUSDT"}]}');
    assert.equal(malformed.imported, 0);
    assert.equal(malformed.skipped, 1);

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
