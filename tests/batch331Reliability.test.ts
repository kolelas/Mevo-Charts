import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildInitialInstrumentCatalog } from '../server/marketData/catalog.ts';
import {
  canDisplayToCustomers,
  canRedistributeCommercially,
  canRetainHistory,
  evaluateProviderPermissions,
  INTERNAL_PROVIDER_REGISTRY,
  isIngestionPermitted,
} from '../server/marketData/providerRegistry.ts';
import {
  generateDemoSampleBars,
  resampleDailyBarsToHigherTimeframe,
} from '../server/marketData/providers/equitiesProviders.ts';
import {
  buildEcbPairBars,
  parseEcbCsvResponse,
} from '../server/marketData/providers/forexProviders.ts';
import { MarketDataIngestionService } from '../server/marketData/scheduler.ts';
import { isoDateToUtcMs } from '../server/marketData/sessions.ts';
import { selectDataSource } from '../server/marketData/sourceSelector.ts';
import {
  FileSystemMarketDataBackend,
  InMemoryMarketDataBackend,
  SharedMarketDataStore,
} from '../server/marketData/store.ts';
import type { NormalizedBar } from '../server/marketData/types.ts';
import { executeResearchToolCall } from '../src/engine/ai/researchToolExecutor.ts';
import type { Bar, ChartConfig } from '../src/types/mevo.ts';

describe('Batch 3.3.1 — Strict Independent Provider Permission Enforcement', () => {
  it('never allows an API key to override ingestionPermitted=false or unverified terms', () => {
    const prevKey = process.env.ALPHA_VANTAGE_API_KEY;
    process.env.ALPHA_VANTAGE_API_KEY = 'fake-test-key-for-permission-gate';
    try {
      // alpha-vantage-equities & alpha-vantage-fx explicitly have ingestionPermitted=false & termsVerified=false
      assert.equal(isIngestionPermitted('alpha-vantage-equities', 'development'), false);
      assert.equal(isIngestionPermitted('alpha-vantage-fx', 'development'), false);

      const ev = evaluateProviderPermissions('alpha-vantage-equities', 'development');
      assert.equal(ev.apiKeyConfigured, true);
      assert.equal(ev.allowedForIngestion, false);
      assert.equal(ev.allowedForDisplay, false);
      assert.ok(ev.blockedReasons.includes('ingestion_disabled_by_registry'));
      assert.ok(ev.blockedReasons.includes('terms_unverified'));

      // Dukascopy remains completely blocked even in development mode
      assert.equal(isIngestionPermitted('dukascopy-fx', 'development'), false);
      assert.equal(canDisplayToCustomers('dukascopy-fx', 'development'), false);
    } finally {
      if (prevKey === undefined) delete process.env.ALPHA_VANTAGE_API_KEY;
      else process.env.ALPHA_VANTAGE_API_KEY = prevKey;
    }
  });

  it('blocks unverified commercial redistribution in commercial mode while allowing ECB/BoC public data', () => {
    // Public attribution feeds remain permitted in commercial mode
    assert.equal(canDisplayToCustomers('ecb-exr', 'commercial'), true);
    assert.equal(canRedistributeCommercially('ecb-exr'), true);
    assert.equal(canRetainHistory('ecb-exr'), true);
    assert.equal(isIngestionPermitted('boc-valet', 'commercial'), true);

    // Non-commercial-verified providers are blocked in commercial mode
    assert.equal(canDisplayToCustomers('binance-spot', 'commercial'), false);
    assert.equal(isIngestionPermitted('binance-spot', 'commercial'), false);
    assert.equal(canRetainHistory('binance-spot'), false);

    // Development mode preserves local crypto development & testing
    assert.equal(canDisplayToCustomers('binance-spot', 'development'), true);
    assert.equal(isIngestionPermitted('binance-spot', 'development'), true);

    // Override test: key missing blocks ingestion even when registry permits
    const customRec = {
      ...INTERNAL_PROVIDER_REGISTRY['alpha-vantage-equities'],
      ingestionPermitted: true,
      termsVerified: true,
      commercialRedistributionPermitted: true,
      envApiKeyName: 'NON_EXISTENT_TEST_PROVIDER_KEY_XYZ',
    };
    const evMissingKey = evaluateProviderPermissions('alpha-vantage-equities', 'commercial', customRec);
    assert.equal(evMissingKey.apiKeyConfigured, false);
    assert.equal(evMissingKey.allowedForIngestion, false);
    assert.ok(evMissingKey.blockedReasons.includes('missing_api_key'));
  });
});

describe('Batch 3.3.1 — Derived 1w/1mo Timeframes, Provenance & Honest Availability', () => {
  it('derives weekly and monthly candles strictly from single-provider daily bars with isDerived=true', () => {
    const csv = [
      'KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE',
      'EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2025-01-06,1.0300',
      'EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2025-01-07,1.0420',
      'EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2025-01-08,1.0280',
      'EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2025-01-13,1.0500',
      'EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2025-02-03,1.0610',
    ].join('\n');
    const daily = buildEcbPairBars(parseEcbCsvResponse(csv), 'EUR', 'USD');
    assert.equal(daily.length, 5);

    const weekly = resampleDailyBarsToHigherTimeframe(daily, '1w');
    assert.equal(weekly.length, 3);
    assert.equal(weekly[0].o, 1.03);
    assert.equal(weekly[0].h, 1.042);
    assert.equal(weekly[0].l, 1.028);
    assert.equal(weekly[0].c, 1.028);
    assert.equal(weekly[0].isDerived, true);
    assert.equal(weekly[0].priceKind, 'central_bank_reference');
    assert.equal(weekly[0].providerId, 'ecb-exr');
    assert.equal(weekly[0].volumeUnit, 'none');

    const monthly = resampleDailyBarsToHigherTimeframe(daily, '1mo');
    assert.equal(monthly.length, 2);
    assert.equal(monthly[0].o, 1.03);
    assert.equal(monthly[0].c, 1.05);
    assert.equal(monthly[1].o, 1.061);
    assert.equal(monthly[1].isDerived, true);
  });

  it('selectDataSource falls back to derived 1w/1mo from stored 1d bars and never mixes providers', async () => {
    const store = new SharedMarketDataStore(new InMemoryMarketDataBackend());
    await store.init(buildInitialInstrumentCatalog());
    const eurusd = store.getInstrument('FX:EURUSD');
    assert.ok(eurusd);
    const dailyBars: NormalizedBar[] = [
      {
        t: isoDateToUtcMs('2025-01-06'),
        o: 1.03,
        h: 1.03,
        l: 1.03,
        c: 1.03,
        v: 0,
        volumeUnit: 'none',
        priceKind: 'central_bank_reference',
        isClosed: true,
        providerId: 'ecb-exr',
      },
    ];
    await store.upsertBars({
      canonicalId: 'FX:EURUSD',
      timeframe: '1d',
      providerId: 'ecb-exr',
      bars: dailyBars,
      freshnessLabel: 'reference_rate',
    });

    const weeklyDecision = await selectDataSource({
      instrument: eurusd,
      timeframe: '1w',
      store,
      allowDemo: true,
      deploymentMode: 'commercial',
    });
    assert.equal(weeklyDecision.sourceTier, 'mevo_market_data');
    assert.equal(weeklyDecision.derivedFrom, '1d');
    assert.equal(weeklyDecision.freshnessLabel, 'reference_rate');

    // Intraday 1h FX has no stored bars -> clearly labelled Demo / Sample Data when allowDemo=true
    const intradayDecision = await selectDataSource({
      instrument: eurusd,
      timeframe: '1h',
      store,
      allowDemo: true,
      deploymentMode: 'commercial',
    });
    assert.equal(intradayDecision.sourceTier, 'demo_sample');
    assert.equal(intradayDecision.freshnessLabel, 'demo');
    assert.equal(intradayDecision.priceKind, 'synthetic_demo');
  });

  it('commodities honestly advertise daily/weekly/monthly rather than unsupported intraday', () => {
    const catalog = buildInitialInstrumentCatalog();
    const gold = catalog.find((i) => i.canonicalId === 'CMDTY:XAUUSD');
    assert.ok(gold);
    assert.deepEqual(gold.supportedTimeframes, ['1d', '1w', '1mo']);
  });
});

describe('Batch 3.3.1 — Rotating Ingestion Queue, Backoff & Safe Concurrent Store', () => {
  it('rotates fairly across equity symbols without starving beyond the first two entries', async () => {
    const store = new SharedMarketDataStore(new InMemoryMarketDataBackend());
    await store.init(buildInitialInstrumentCatalog());
    const prevKey = process.env.ALPHA_VANTAGE_API_KEY;
    process.env.ALPHA_VANTAGE_API_KEY = 'mock-rotation-test-key';
    let fakeClock = Date.parse('2025-05-01T12:00:00Z');
    const seenSymbols: string[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const u = new URL(String(input));
      if (u.hostname.includes('alphavantage.co')) {
        const sym = u.searchParams.get('symbol') || 'UNKNOWN';
        seenSymbols.push(sym);
        return new Response(
          JSON.stringify({
            'Time Series (Daily)': {
              '2025-04-30': {
                '1. open': '100',
                '2. high': '102',
                '3. low': '99',
                '4. close': '101',
                '5. volume': '100000',
              },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('ignored', { status: 404 });
    };

    try {
      const svc = new MarketDataIngestionService(store, mockFetch, {
        allowedProvidersOverride: {
          'ecb-exr': false,
          'boc-valet': false,
          'alpha-vantage-equities': true,
        },
        nowFn: () => fakeClock,
      });

      // Cycle 1 picks first 2 unattempted equities
      const c1 = await svc.runCycle({ maxEquitySymbolsPerCycle: 2 });
      assert.equal(c1.rotatedEquityIds.length, 2);

      // Cycle 2 advances clock slightly and MUST pick 2 DIFFERENT equities (no starvation!)
      fakeClock += 60_000;
      const c2 = await svc.runCycle({ maxEquitySymbolsPerCycle: 2 });
      assert.equal(c2.rotatedEquityIds.length, 2);
      for (const id of c2.rotatedEquityIds) {
        assert.ok(
          !c1.rotatedEquityIds.includes(id),
          `Expected rotation away from ${id}, got cycle1=${c1.rotatedEquityIds} cycle2=${c2.rotatedEquityIds}`
        );
      }
      assert.equal(new Set(seenSymbols).size, 4);

      // Verify clean stopScheduler cancels bootTimer/interval safely
      svc.startScheduler(60_000);
      assert.equal(svc.getSchedulerStatus().active, true);
      svc.stopScheduler();
      assert.equal(svc.getSchedulerStatus().active, false);
    } finally {
      if (prevKey === undefined) delete process.env.ALPHA_VANTAGE_API_KEY;
      else process.env.ALPHA_VANTAGE_API_KEY = prevKey;
    }
  });

  it('serializes concurrent chunk writes safely, quarantines corrupt JSON, and supports chunk pruning', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mevo-b331-store-'));
    try {
      const store = new SharedMarketDataStore(new FileSystemMarketDataBackend(tmpDir));
      await store.init(buildInitialInstrumentCatalog());

      // Fire 8 concurrent writes to the same series chunk (different timestamps in 2025)
      await Promise.all(
        Array.from({ length: 8 }, (_, idx) =>
          store.upsertBars({
            canonicalId: 'FX:EURUSD',
            timeframe: '1d',
            providerId: 'ecb-exr',
            bars: [
              {
                t: isoDateToUtcMs(`2025-01-0${idx + 1}`),
                o: 1.03 + idx * 0.001,
                h: 1.03 + idx * 0.001,
                l: 1.03 + idx * 0.001,
                c: 1.03 + idx * 0.001,
                v: 0,
                volumeUnit: 'none',
                priceKind: 'central_bank_reference',
                isClosed: true,
                providerId: 'ecb-exr',
              },
            ],
            freshnessLabel: 'reference_rate',
          })
        )
      );

      const saved = await store.queryBars({
        canonicalId: 'FX:EURUSD',
        timeframe: '1d',
        providerId: 'ecb-exr',
      });
      assert.equal(saved.length, 8);

      // Add a 2024 bar and verify safe pruning keeps latest 1 chunk (2025)
      await store.upsertBars({
        canonicalId: 'FX:EURUSD',
        timeframe: '1d',
        providerId: 'ecb-exr',
        bars: [
          {
            t: isoDateToUtcMs('2024-12-30'),
            o: 1.02,
            h: 1.02,
            l: 1.02,
            c: 1.02,
            v: 0,
            volumeUnit: 'none',
            priceKind: 'central_bank_reference',
            isClosed: true,
            providerId: 'ecb-exr',
          },
        ],
        freshnessLabel: 'reference_rate',
      });
      const pruned = await store.pruneOldChunks('FX:EURUSD', '1d', 'ecb-exr', 1);
      assert.equal(pruned, 1);
      const afterPrune = await store.queryBars({
        canonicalId: 'FX:EURUSD',
        timeframe: '1d',
        providerId: 'ecb-exr',
      });
      assert.equal(afterPrune.length, 8);
      assert.equal(new Date(afterPrune[0].t).getUTCFullYear(), 2025);

      // Corrupt catalog file gets quarantined cleanly instead of crashing startup
      const catalogPath = path.join(tmpDir, 'catalog.json');
      fs.writeFileSync(catalogPath, '{not valid json', 'utf8');
      const store2 = new SharedMarketDataStore(new FileSystemMarketDataBackend(tmpDir));
      await store2.init(buildInitialInstrumentCatalog());
      assert.ok(store2.getInstrument('FX:EURUSD'));
      const files = fs.readdirSync(tmpDir);
      assert.ok(files.some((f) => f.startsWith('catalog.json.corrupt.')));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Batch 3.3.1 — Synthetic Data Isolation & Upload UI Removal', () => {
  it('marks synthetic/demo bars as evidenceEligible=false inside AI research tool execution', async () => {
    const aapl = buildInitialInstrumentCatalog().find((i) => i.canonicalId === 'XNAS:AAPL');
    assert.ok(aapl);
    const rawDemo = generateDemoSampleBars(aapl, '1d', 80);
    const demoBars: Bar[] = rawDemo.map((b) => ({
      t: b.t,
      o: b.o,
      h: b.h,
      l: b.l,
      c: b.c,
      v: b.v,
      buyVol: 0,
      sellVol: 0,
      delta: 0,
      openTime: b.t,
      marketType: 'equity',
      isClosed: true,
      volumeClass: 'SYNTHETIC_DEMO',
      hasVerifiedTakerDelta: false,
      deltaProvenance: 'SYNTHETIC',
      sourceLayer: 'synthetic',
    }));

    const chart = {
      id: 'c1',
      symbol: 'XNAS:AAPL',
      tf: '1d',
      marketType: 'equity',
    } as ChartConfig;

    const res = await executeResearchToolCall({
      toolName: 'evaluate_signal_history',
      args: { direction: 'BULLISH', horizonBars: 5 },
      chart,
      bars: demoBars,
    });
    assert.equal(res.ok, true);
    assert.equal((res.data as Record<string, unknown>).isSyntheticData, true);
    assert.equal((res.data as Record<string, unknown>).evidenceEligible, false);
    assert.ok(res.summary.toLowerCase().includes('demo / sample data'));
  });

  it('removes customer-facing historical OHLCV CSV/JSON import UI from TopBar and App while preserving internal engine', () => {
    const topBarSrc = fs.readFileSync(path.resolve('src/components/TopBar.tsx'), 'utf8');
    const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
    const histPanelSrc = fs.readFileSync(
      path.resolve('src/components/quant/HistoricalResearchPanel.tsx'),
      'utf8'
    );
    assert.ok(!topBarSrc.includes('Import CSV / JSON Archive'));
    assert.ok(!topBarSrc.includes('onImportFile'));
    assert.ok(!appSrc.includes('mobileCsvInputRef'));
    assert.ok(!appSrc.includes('handleImportFile'));
    assert.ok(!histPanelSrc.includes('importBinanceArchivesWithResume'));

    // .gitignore excludes runtime .mevo-data storage
    const gitignore = fs.readFileSync(path.resolve('.gitignore'), 'utf8');
    assert.ok(gitignore.includes('.mevo-data/'));
  });

  it('rejects unsupported 4h FX on Alpha Vantage and redacts API keys from error messages', async () => {
    const { fetchAlphaVantageFxBars } = await import('../server/marketData/providers/forexProviders.ts');
    const prevKey = process.env.ALPHA_VANTAGE_API_KEY;
    const secret = 'SUPER_SECRET_TEST_AV_KEY_987654';
    process.env.ALPHA_VANTAGE_API_KEY = secret;
    try {
      const h4 = await fetchAlphaVantageFxBars({
        baseAsset: 'EUR',
        quoteAsset: 'USD',
        timeframe: '4h',
      });
      assert.equal(h4.freshnessLabel, 'unavailable');
      assert.equal(h4.bars.length, 0);

      const leaked = await fetchAlphaVantageFxBars({
        baseAsset: 'EUR',
        quoteAsset: 'USD',
        timeframe: '1d',
        fetchImpl: async () => {
          throw new Error(`Network failed for https://www.alphavantage.co/query?apikey=${secret}`);
        },
      });
      assert.equal(leaked.freshnessLabel, 'unavailable');
      assert.ok(leaked.unavailableReason);
      assert.ok(!leaked.unavailableReason.includes(secret));
      assert.ok(leaked.unavailableReason.includes('[REDACTED]'));
    } finally {
      if (prevKey === undefined) delete process.env.ALPHA_VANTAGE_API_KEY;
      else process.env.ALPHA_VANTAGE_API_KEY = prevKey;
    }
  });
});
