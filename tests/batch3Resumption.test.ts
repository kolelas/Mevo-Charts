import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isReadOnlyResearchTool,
  mapToolCallToActionPayload,
  MEVO_READONLY_TOOLS,
} from '../server/aiTools.ts';
import { executeResearchToolCall } from '../src/engine/ai/researchToolExecutor.ts';
import { buildKnowledgeRagPacket } from '../src/engine/knowledge/index.ts';
import {
  detectKernelPatterns,
  logGamma,
  regularizedIncompleteBeta,
  studentTCdf,
  twoSidedStudentTPValue,
} from '../src/engine/quant/mathAndMl.ts';
import {
  ALL_STRATEGY_TEMPLATE_FAMILIES,
  assignChronologicalSplitWithPurge,
  buildAndEvaluateNaturalLanguageStrategy,
  clearFeatureIndexCache,
  evaluateCausalSignalPerformance,
  getCachedCausalFeatureIndex,
  getSupportedResearchTimeframes,
  HistoricalDataStore,
  importBinanceArchivesWithResume,
  InMemoryHistoricalBackend,
  parseBinanceAggTradesCsv,
  parseNaturalLanguageStrategy,
  parseStrategySpecFromStructuredJson,
  searchDatasetAnalogues,
} from '../src/engine/research/index.ts';
import type { Bar, ChartConfig } from '../src/types/mevo.ts';

function makeSyntheticBars(count: number, startTs = Date.UTC(2025, 0, 1, 0, 0, 0), stepMs = 3_600_000): Bar[] {
  const bars: Bar[] = [];
  let price = 100;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 6) * 1.4 + Math.cos(i / 13) * 0.8;
    const drift = i % 40 < 20 ? 0.18 : -0.12;
    const open = price;
    const close = Math.max(10, open + drift + wave * 0.6);
    const high = Math.max(open, close) + 0.65 + (i % 5) * 0.12;
    const low = Math.min(open, close) - 0.55 - (i % 4) * 0.1;
    const vol = 1000 + (i % 10) * 120 + (i % 7 === 0 ? 900 : 0);
    bars.push({
      t: startTs + i * stepMs,
      o: Number(open.toFixed(4)),
      h: Number(high.toFixed(4)),
      l: Number(low.toFixed(4)),
      c: Number(close.toFixed(4)),
      v: vol,
      buyVol: vol * (close >= open ? 0.56 : 0.44),
      sellVol: vol * (close >= open ? 0.44 : 0.56),
      delta: vol * (close >= open ? 0.12 : -0.12),
      isClosed: true,
    });
    price = close;
  }
  return bars;
}

function makeChartConfig(): ChartConfig {
  return {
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
    showVP: false,
    showSessions: false,
    showEvents: false,
    showDrawings: true,
    indicators: [],
    drawings: [],
  } as unknown as ChartConfig;
}

describe('Batch 3 Resumption — Core Math & Retrospective Leakage', () => {
  it('computes Student t CDF and two-sided p-values matching textbook critical values', () => {
    assert.ok(Math.abs(Math.exp(logGamma(5)) - 24) < 1e-6);
    assert.ok(Math.abs(regularizedIncompleteBeta(0.5, 2, 2) - 0.5) < 1e-6);
    assert.ok(Math.abs(studentTCdf(0, 10) - 0.5) < 1e-6);

    // Textbook two-sided 5% critical values:
    // df=1: t=12.706 -> p ~ 0.05
    assert.ok(Math.abs(twoSidedStudentTPValue(12.706, 1) - 0.05) < 0.002);
    // df=5: t=2.571 -> p ~ 0.05
    assert.ok(Math.abs(twoSidedStudentTPValue(2.571, 5) - 0.05) < 0.002);
    // df=10: t=2.228 -> p ~ 0.05
    assert.ok(Math.abs(twoSidedStudentTPValue(2.228, 10) - 0.05) < 0.002);
    // df=30: t=2.042 -> p ~ 0.05
    assert.ok(Math.abs(twoSidedStudentTPValue(2.042, 30) - 0.05) < 0.002);

    // Symmetry & bounds
    assert.ok(Math.abs(twoSidedStudentTPValue(-2.228, 10) - twoSidedStudentTPValue(2.228, 10)) < 1e-8);
    assert.equal(twoSidedStudentTPValue(0, 15), 1);
  });

  it('flags detectKernelPatterns output as retrospective / non-causal', () => {
    const bars = makeSyntheticBars(160);
    const patterns = detectKernelPatterns(bars);
    for (const p of patterns) {
      assert.equal(p.isRetrospectiveNonCausal, true);
      assert.ok(typeof p.leakageWarning === 'string' && p.leakageWarning.length > 20);
    }
  });
});

describe('Batch 3 Resumption — Purged Splits & Signal Evaluation', () => {
  it('enforces purge gaps across train/validation/OOS boundaries', () => {
    const total = 100;
    const horizon = 5;
    const splitBoundary1 = Math.floor(total * 0.6); // 60
    const splitBoundary2 = Math.floor(total * 0.8); // 80

    assert.equal(assignChronologicalSplitWithPurge(54, total, horizon), 'IN_SAMPLE');
    assert.equal(assignChronologicalSplitWithPurge(55, total, horizon), 'PURGED');
    assert.equal(assignChronologicalSplitWithPurge(59, total, horizon), 'PURGED');
    assert.equal(assignChronologicalSplitWithPurge(60, total, horizon), 'VALIDATION');
    assert.equal(assignChronologicalSplitWithPurge(75, total, horizon), 'PURGED');
    assert.equal(assignChronologicalSplitWithPurge(80, total, horizon), 'OUT_OF_SAMPLE');
    assert.ok(splitBoundary1 === 60 && splitBoundary2 === 80);
  });

  it('never fabricates 0.65 Brier probabilities and computes exact Student t stats', () => {
    const bars = makeSyntheticBars(200);
    const triggersNoProb = [20, 35, 50, 65, 80, 95, 110, 125, 140, 155, 170].map((barIndex) => ({ barIndex }));
    const report = evaluateCausalSignalPerformance({
      signalName: 'test_signal_no_prob',
      bars,
      triggers: triggersNoProb,
      direction: 'BULLISH',
      horizonBars: 5,
    });

    assert.equal(report.brierScore, null);
    assert.equal(report.brierSampleCount, 0);
    assert.equal(report.pValueMethod, 'students_t_two_sided');
    assert.ok(report.degreesOfFreedom === report.positiveSignals - 1);
    assert.ok(report.purgedCount >= 0);
    assert.ok(Array.isArray(report.regimeSensitivity) && report.regimeSensitivity.length > 0);
    assert.ok(report.warnings.some((w) => w.toLowerCase().includes('overlap') || w.toLowerCase().includes('autocorrelation')));

    const triggersWithProb = triggersNoProb.map((t, i) => ({
      barIndex: t.barIndex,
      probability: i % 2 === 0 ? 0.6 : 0.4,
    }));
    const reportProb = evaluateCausalSignalPerformance({
      signalName: 'test_signal_with_prob',
      bars,
      triggers: triggersWithProb,
      direction: 'BULLISH',
      horizonBars: 5,
    });
    assert.ok(reportProb.brierScore != null && reportProb.brierScore >= 0 && reportProb.brierScore <= 1);
    assert.equal(reportProb.brierSampleCount, reportProb.positiveSignals);
  });
});

describe('Batch 3 Resumption — Market Timeframes, aggTrades & Durable Store', () => {
  it('validates 1s native Spot-only support and futures restrictions accurately', () => {
    const spotTfs = getSupportedResearchTimeframes('spot');
    const usdmTfs = getSupportedResearchTimeframes('usdm');
    const coinmTfs = getSupportedResearchTimeframes('coinm');

    const spot1s = spotTfs.find((t) => t.timeframe === '1s');
    const usdm1s = usdmTfs.find((t) => t.timeframe === '1s');
    const coinm1s = coinmTfs.find((t) => t.timeframe === '1s');
    assert.equal(spot1s?.supportedOnMarket, true);
    assert.equal(spot1s?.nativeOrResampled, 'native');
    assert.equal(usdm1s?.supportedOnMarket, false);
    assert.equal(coinm1s?.supportedOnMarket, false);
  });

  it('parses Binance aggTrades CSV with both ms and µs timestamps separately from OHLCV', () => {
    const csv = [
      'agg_trade_id,price,quantity,first_trade_id,last_trade_id,transact_time,is_buyer_maker',
      '101,95000.5,0.25,1,2,1735689600000,true',
      '102,95001.0,0.50,3,3,1735689601123456,false',
      'bad,row,here',
    ].join('\n');
    const parsed = parseBinanceAggTradesCsv(csv, 'spot', 'BTCUSDT', 'binance-vision-spot-aggtrades');
    assert.equal(parsed.trades.length, 2);
    assert.equal(parsed.skippedRows, 1);
    assert.equal(parsed.trades[0].timestampMs, 1735689600000);
    assert.equal(parsed.trades[0].timestampUnit, 'ms');
    assert.equal(parsed.trades[1].timestampMs, 1735689601123);
    assert.equal(parsed.trades[1].timestampUnit, 'us');
  });

  it('persists chunked OHLCV & aggTrades, deduplicates, survives snapshot reload, and supports analogue queries + LRU cache', async () => {
    const backend = new InMemoryHistoricalBackend();
    const store = new HistoricalDataStore(backend);
    const bars = makeSyntheticBars(180);

    const first = await store.saveBarsDataset({
      marketType: 'spot',
      symbol: 'BTCUSDT',
      timeframe: '1h',
      bars,
      source: 'test-synthetic',
    });
    assert.equal(first.record.recordCount, 180);
    assert.equal(first.record.provenanceClass, 'synthetic_fixture');

    // Duplicate save must skip existing timestamps when merging
    const dup = await store.saveBarsDataset({
      marketType: 'spot',
      symbol: 'BTCUSDT',
      timeframe: '1h',
      bars: bars.slice(0, 50),
      source: 'test-synthetic',
      mergeWithExisting: true,
    });
    assert.equal(dup.duplicatesSkipped, 50);

    // Separate aggTrades dataset
    const trades = parseBinanceAggTradesCsv(
      '1,100.5,2.0,1,1,1735689600000,false\n2,100.6,1.5,2,2,1735689605000,true',
      'spot',
      'BTCUSDT',
      'binance-vision-spot-aggtrades'
    ).trades;
    const savedTrades = await store.saveAggTradesDataset({
      marketType: 'spot',
      symbol: 'BTCUSDT',
      trades,
      source: 'binance-vision-spot-aggtrades',
    });
    assert.equal(savedTrades.record.datasetKind, 'aggTrades');
    assert.equal(savedTrades.record.recordCount, 2);

    // Reload recovery from exported snapshot
    const snapshot = backend.exportSnapshot();
    const restoredBackend = InMemoryHistoricalBackend.fromSnapshot(snapshot);
    const restoredStore = new HistoricalDataStore(restoredBackend);
    const restoredDatasets = await restoredStore.listDatasets();
    assert.equal(restoredDatasets.length, 2);

    // Synthetic segregation filter
    const nonSynthetic = await restoredStore.listDatasets({ excludeSynthetic: true });
    assert.equal(nonSynthetic.length, 1);
    assert.equal(nonSynthetic[0].datasetKind, 'aggTrades');

    // searchDatasetAnalogues wired directly to store
    const analogueReport = await searchDatasetAnalogues(
      { expectedDirection: 'BULLISH', maxResults: 5 },
      { datasetId: first.record.id, store: restoredStore }
    );
    assert.ok(analogueReport);
    assert.equal(analogueReport.datasetId, first.record.id);
    assert.ok(analogueReport.similarityMethodology.length > 20);

    // LRU cache verification
    clearFeatureIndexCache();
    const idx1 = getCachedCausalFeatureIndex(bars, 'cache_key_1');
    const idx2 = getCachedCausalFeatureIndex(bars, 'cache_key_1');
    assert.equal(idx1, idx2);
  });

  it('supports resumable cancellable archive import via mocked /api/binance/archive', async () => {
    const backend = new InMemoryHistoricalBackend();
    const store = new HistoricalDataStore(backend);
    const bars = makeSyntheticBars(24);
    const controller = new AbortController();
    let calls = 0;

    const mockFetch: typeof fetch = async () => {
      calls++;
      const csv = bars
        .map((b) => `${b.t},${b.o},${b.h},${b.l},${b.c},${b.v},${b.t + 3599999},0,0,0,0,0`)
        .join('\n');
      return new Response(
        JSON.stringify({
          symbol: 'ETHUSDT',
          market: 'spot',
          interval: '1h',
          period: calls === 1 ? '2025-01' : '2025-02',
          datasetType: 'klines',
          checksumVerified: true,
          checksumSha256: 'abc123',
          csvText: csv,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const firstRun = await importBinanceArchivesWithResume({
      marketType: 'spot',
      datasetType: 'klines',
      symbol: 'ETHUSDT',
      interval: '1h',
      cadence: 'monthly',
      periods: ['2025-01', '2025-02'],
      store,
      fetchImpl: mockFetch,
      signal: controller.signal,
      onJobUpdate: (job) => {
        if (job.completedPeriods.length === 1 && !controller.signal.aborted) {
          controller.abort();
        }
      },
    });
    assert.equal(firstRun.job.status, 'cancelled');
    assert.equal(firstRun.job.completedPeriods.length, 1);

    const resumed = await importBinanceArchivesWithResume({
      marketType: 'spot',
      datasetType: 'klines',
      symbol: 'ETHUSDT',
      interval: '1h',
      cadence: 'monthly',
      periods: ['2025-01', '2025-02'],
      existingJobId: firstRun.job.id,
      store,
      fetchImpl: mockFetch,
    });
    assert.equal(resumed.job.status, 'completed');
    assert.equal(resumed.job.completedPeriods.length, 2);
  });
});

describe('Batch 3 Resumption — 20-Family Strategy Builder & Structured JSON Spec', () => {
  it('compiles MEVO Script v1.0 and simulates every single one of the 20 strategy families', () => {
    assert.equal(ALL_STRATEGY_TEMPLATE_FAMILIES.length, 20);
    const bars = makeSyntheticBars(180);

    for (const family of ALL_STRATEGY_TEMPLATE_FAMILIES) {
      const bundle = buildAndEvaluateNaturalLanguageStrategy({
        promptText: `Evaluate ${family}`,
        structuredSpec: { family, directionMode: 'both', stopLossType: 'atr_mult', stopLossValue: 1.5, takeProfitType: 'rr_mult', takeProfitValue: 2.0 },
        bars,
        symbol: 'BTCUSDT',
        timeframe: '1h',
        marketType: 'spot',
      });
      assert.equal(bundle.intent.family, family, `family mismatch for ${family}`);
      assert.ok(bundle.strategyDefinition, `missing strategyDefinition for ${family}`);
      const scriptErrors = bundle.mevoScriptCompiled?.diagnostics.filter((d) => d.severity === 'error') ?? [];
      assert.equal(
        scriptErrors.length,
        0,
        `MEVO Script compile errors for ${family}: ${JSON.stringify(scriptErrors)}`
      );
      assert.ok(bundle.backtestReport, `missing backtestReport for ${family}`);
      assert.ok(bundle.buyAndHoldBaseline, `missing buyAndHoldBaseline for ${family}`);
    }
  });

  it('asks clarification on ambiguous prompts and rejects malformed structured JSON specs', () => {
    const ambig = parseNaturalLanguageStrategy('Make me a profitable strategy that beats the market');
    assert.equal(ambig.needsClarification, true);
    assert.ok(ambig.clarifyingQuestions.length > 0);

    const bad = parseStrategySpecFromStructuredJson({ family: 'magic_crystal_ball', directionMode: 'long' });
    assert.equal(bad.ok, false);
  });
});

describe('Batch 3 Resumption — AI Research Tools & Knowledge Uncertainty', () => {
  it('exposes all 8 read-only research tools safely without enabling chart mutations', async () => {
    const expected = [
      'query_historical_datasets',
      'detect_candle_patterns',
      'detect_chart_patterns',
      'inspect_market_structure',
      'inspect_market_regime',
      'search_historical_analogues',
      'evaluate_signal_history',
      'build_strategy_research',
    ];
    const readonlyNames = new Set(MEVO_READONLY_TOOLS.map((t) => t.name));
    for (const name of expected) {
      assert.equal(isReadOnlyResearchTool(name), true);
      assert.equal(readonlyNames.has(name), true);
      assert.equal(mapToolCallToActionPayload(name, {}).kind, 'research');
    }
    assert.equal(readonlyNames.has('add_indicator'), false);
    assert.equal(readonlyNames.has('clear_drawings'), false);

    const store = new HistoricalDataStore(new InMemoryHistoricalBackend());
    const bars = makeSyntheticBars(160);
    const chart = makeChartConfig();

    const r1 = await executeResearchToolCall({ toolName: 'query_historical_datasets', args: {}, chart, bars, store });
    const r2 = await executeResearchToolCall({ toolName: 'detect_candle_patterns', args: {}, chart, bars, store });
    const r3 = await executeResearchToolCall({ toolName: 'detect_chart_patterns', args: {}, chart, bars, store });
    const r4 = await executeResearchToolCall({ toolName: 'inspect_market_structure', args: { convention: 'ict_wick_or_close' }, chart, bars, store });
    const r5 = await executeResearchToolCall({ toolName: 'inspect_market_regime', args: {}, chart, bars, store });
    const r6 = await executeResearchToolCall({ toolName: 'search_historical_analogues', args: { expectedDirection: 'BULLISH' }, chart, bars, store });
    const r7 = await executeResearchToolCall({ toolName: 'evaluate_signal_history', args: { direction: 'BULLISH', horizonBars: 5 }, chart, bars, store });
    const r8 = await executeResearchToolCall({ toolName: 'build_strategy_research', args: { prompt: 'Donchian breakout with 2x ATR stop' }, chart, bars, store });

    for (const res of [r1, r2, r3, r4, r5, r6, r7, r8]) {
      assert.equal(res.ok, true, `${res.toolName} failed: ${res.summary}`);
    }
    assert.equal(chart.indicators.length, 0);
    assert.equal(chart.drawings.length, 0);
  });

  it('retrieves expanded liquidity/quant aliases and flags unsupported queries honestly', () => {
    const hit = buildKnowledgeRagPacket('How does Brier calibration and inducement sweep relate to breaker blocks?');
    assert.ok(hit.hits.length > 0);
    assert.ok(hit.citations.length > 0);

    const unsupported = buildKnowledgeRagPacket('zxqkvjplm quantum teleportation banana recipe 99812');
    assert.equal(unsupported.hits.length, 0);
    assert.ok(
      unsupported.evidenceAssessment.level === 'Unsupported or unavailable' ||
        unsupported.evidenceAssessment.level === 'Interpretative'
    );
  });
});
