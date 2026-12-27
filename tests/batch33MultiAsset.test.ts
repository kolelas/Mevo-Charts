import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildInitialInstrumentCatalog } from '../server/marketData/catalog.ts';
import {
  assertAllowedOutboundUrl,
  canDisplayToCustomers,
  canRedistributeCommercially,
  EXCHANGE_METADATA_REGISTRY,
  INTERNAL_PROVIDER_REGISTRY,
} from '../server/marketData/providerRegistry.ts';
import {
  applyCorporateActionsAdjustment,
  fetchAlphaVantageEquityBars,
  generateDemoSampleBars,
} from '../server/marketData/providers/equitiesProviders.ts';
import {
  buildBocPairBars,
  buildEcbPairBars,
  fetchAlphaVantageFxBars,
  fetchDukascopyUnavailableResult,
  parseBocValetResponse,
  parseEcbCsvResponse,
} from '../server/marketData/providers/forexProviders.ts';
import { MarketDataIngestionService } from '../server/marketData/scheduler.ts';
import {
  auditSessionAwareGaps,
  evaluateSessionStatus,
  isoDateToUtcMs,
} from '../server/marketData/sessions.ts';
import { selectDataSource } from '../server/marketData/sourceSelector.ts';
import {
  FileSystemMarketDataBackend,
  InMemoryMarketDataBackend,
  SharedMarketDataStore,
} from '../server/marketData/store.ts';
import type { CorporateActionRecord, NormalizedBar } from '../server/marketData/types.ts';
import { brokerRegistry } from '../src/engine/broker/registry.ts';
import {
  marketTypeToProviderId,
  providerIdToMarketType,
} from '../src/engine/providers.ts';

const SAMPLE_ECB_CSV = [
  'KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE',
  'EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2025-01-02,1.0321',
  'EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2025-01-03,1.0350',
  'EXR.D.GBP.EUR.SP00.A,D,GBP,EUR,SP00,A,2025-01-02,0.8290',
  'EXR.D.GBP.EUR.SP00.A,D,GBP,EUR,SP00,A,2025-01-03,0.8300',
  'EXR.D.JPY.EUR.SP00.A,D,JPY,EUR,SP00,A,2025-01-02,162.50',
  'EXR.D.JPY.EUR.SP00.A,D,JPY,EUR,SP00,A,2025-01-03,163.00',
  'EXR.D.ZAR.EUR.SP00.A,D,ZAR,EUR,SP00,A,2025-01-02,19.450',
  'EXR.D.ZAR.EUR.SP00.A,D,ZAR,EUR,SP00,A,2025-01-03,19.500',
].join('\n');

const SAMPLE_BOC_JSON = {
  observations: [
    {
      d: '2025-01-02',
      FXUSDCAD: { v: '1.4400' },
      FXEURCAD: { v: '1.4860' },
      FXGBPCAD: { v: '1.7920' },
    },
    {
      d: '2025-01-03',
      FXUSDCAD: { v: '1.4450' },
      FXEURCAD: { v: '1.4950' },
      FXGBPCAD: { v: '1.8010' },
    },
  ],
};

describe('Batch 3.3 — Multi-Asset Catalogue & Exchange Collisions', () => {
  it('uniquely namespaces identical ticker symbols across exchanges (XNYS:BHP vs XLON:BHP)', () => {
    const catalog = buildInitialInstrumentCatalog();
    const nyseBhp = catalog.find((i) => i.canonicalId === 'XNYS:BHP');
    const lseBhp = catalog.find((i) => i.canonicalId === 'XLON:BHP');
    assert.ok(nyseBhp, 'XNYS:BHP should exist');
    assert.ok(lseBhp, 'XLON:BHP should exist');
    assert.equal(nyseBhp.currency, 'USD');
    assert.equal(lseBhp.currency, 'GBX');
    assert.equal(lseBhp.currencySubunitFactor, 0.01);
  });

  it('includes all required Forex pairs and global equity exchanges', () => {
    const catalog = buildInitialInstrumentCatalog();
    const requiredFx = [
      'EUR/USD',
      'GBP/USD',
      'USD/JPY',
      'AUD/USD',
      'USD/CAD',
      'USD/CHF',
      'NZD/USD',
      'USD/ZAR',
      'EUR/ZAR',
      'GBP/ZAR',
    ];
    for (const pair of requiredFx) {
      const hit = catalog.find((i) => i.assetClass === 'forex' && i.symbol === pair);
      assert.ok(hit, `Missing FX pair ${pair}`);
      assert.equal(hit.isReferenceRateOnly, true);
    }

    const exchanges = new Set(catalog.filter((i) => i.assetClass === 'equity').map((i) => i.exchange));
    for (const mic of ['XNYS', 'XNAS', 'XJSE', 'XLON', 'XPAR', 'XAMS', 'XTSE', 'XHKG']) {
      assert.ok(exchanges.has(mic), `Missing exchange MIC ${mic}`);
    }
    assert.ok(catalog.some((i) => i.assetClass === 'etf'));
    assert.ok(catalog.some((i) => i.assetClass === 'index'));
    assert.ok(catalog.some((i) => i.assetClass === 'commodity'));
    assert.ok(catalog.some((i) => i.assetClass === 'crypto'));
  });
});

describe('Batch 3.3 — Forex Providers (Reference Rates vs Intraday)', () => {
  it('parses ECB EXR CSV and derives accurate direct and cross reference rates', () => {
    const parsed = parseEcbCsvResponse(SAMPLE_ECB_CSV);
    assert.equal(parsed.observationCount, 8);

    const eurusd = buildEcbPairBars(parsed, 'EUR', 'USD');
    assert.equal(eurusd.length, 2);
    assert.equal(eurusd[0].isDerived, false);
    assert.equal(eurusd[0].priceKind, 'central_bank_reference');
    assert.equal(eurusd[0].volumeUnit, 'none');
    assert.equal(eurusd[0].c, 1.0321);

    const usdzar = buildEcbPairBars(parsed, 'USD', 'ZAR');
    assert.equal(usdzar.length, 2);
    assert.equal(usdzar[0].isDerived, true);
    assert.ok(Math.abs(usdzar[0].c - 19.45 / 1.0321) < 1e-4);

    const gbpzar = buildEcbPairBars(parsed, 'GBP', 'ZAR');
    assert.equal(gbpzar.length, 2);
    assert.equal(gbpzar[0].isDerived, true);
    assert.ok(Math.abs(gbpzar[0].c - 19.45 / 0.829) < 1e-4);

    const usdjpy = buildEcbPairBars(parsed, 'USD', 'JPY');
    assert.equal(usdjpy.length, 2);
    assert.ok(Math.abs(usdjpy[0].c - 162.5 / 1.0321) < 1e-2);
  });

  it('parses Bank of Canada Valet JSON and computes direct & cross CAD rates', () => {
    const parsed = parseBocValetResponse(SAMPLE_BOC_JSON);
    const usdcad = buildBocPairBars(parsed, 'USD', 'CAD');
    assert.equal(usdcad.length, 2);
    assert.equal(usdcad[0].isDerived, false);
    assert.equal(usdcad[0].priceKind, 'central_bank_reference');
    assert.equal(usdcad[0].c, 1.44);

    const eurgbp = buildBocPairBars(parsed, 'EUR', 'GBP');
    assert.equal(eurgbp.length, 2);
    assert.equal(eurgbp[0].isDerived, true);
    assert.ok(Math.abs(eurgbp[0].c - 1.486 / 1.792) < 1e-4);
  });

  it('reports honest unavailable states for unkeyed Alpha Vantage and disabled Dukascopy', async () => {
    const prevKey = process.env.ALPHA_VANTAGE_API_KEY;
    delete process.env.ALPHA_VANTAGE_API_KEY;
    try {
      const fxRes = await fetchAlphaVantageFxBars({
        baseAsset: 'EUR',
        quoteAsset: 'USD',
        timeframe: '1h',
      });
      assert.equal(fxRes.freshnessLabel, 'unavailable');
      assert.equal(fxRes.bars.length, 0);

      const duka = await fetchDukascopyUnavailableResult('EURUSD');
      assert.equal(duka.freshnessLabel, 'unavailable');
      assert.equal(duka.bars.length, 0);

      const aapl = buildInitialInstrumentCatalog().find((i) => i.canonicalId === 'XNAS:AAPL');
      assert.ok(aapl);
      const eqRes = await fetchAlphaVantageEquityBars({ instrument: aapl, timeframe: '1d' });
      assert.equal(eqRes.freshnessLabel, 'unavailable');
      assert.equal(eqRes.bars.length, 0);
    } finally {
      if (prevKey !== undefined) process.env.ALPHA_VANTAGE_API_KEY = prevKey;
    }
  });
});

describe('Batch 3.3 — Corporate Actions & Trading Sessions (DST-aware)', () => {
  it('adjusts pre-split and pre-dividend equity history accurately without mutating source bars', () => {
    const raw: NormalizedBar[] = [
      { t: isoDateToUtcMs('2025-01-02'), o: 400, h: 410, l: 390, c: 400, v: 1000, volumeUnit: 'shares', priceKind: 'trade', isClosed: true, providerId: 'alpha-vantage-equities' },
      { t: isoDateToUtcMs('2025-01-03'), o: 100, h: 105, l: 98, c: 102, v: 4000, volumeUnit: 'shares', priceKind: 'trade', isClosed: true, providerId: 'alpha-vantage-equities' },
    ];
    const actions: CorporateActionRecord[] = [
      { id: 's1', canonicalId: 'XNAS:AAPL', type: 'split', exDate: '2025-01-03', exDateMs: isoDateToUtcMs('2025-01-03'), splitRatio: 4, providerId: 'alpha-vantage-equities', recordedAtMs: Date.now() },
    ];
    const adj = applyCorporateActionsAdjustment(raw, actions);
    assert.equal(raw[0].c, 400); // source untouched
    assert.equal(adj[0].c, 100);
    assert.equal(adj[0].v, 4000);
    assert.equal(adj[0].rawClose, 400);
    assert.equal(adj[1].c, 102);
  });

  it('handles DST-aware FX rollover, HKEX lunch break, JSE hours, and session-aware weekend gaps', () => {
    // Winter (EST = UTC-5): Sunday 21:30 UTC is 16:30 NY -> closed; 22:30 UTC is 17:30 NY -> open
    assert.equal(evaluateSessionStatus('FX', Date.parse('2025-01-05T21:30:00Z'), 'forex').open, false);
    assert.equal(evaluateSessionStatus('FX', Date.parse('2025-01-05T22:30:00Z'), 'forex').open, true);

    // Summer (EDT = UTC-4): Sunday 21:30 UTC is 17:30 NY -> open!
    assert.equal(evaluateSessionStatus('FX', Date.parse('2025-07-06T21:30:00Z'), 'forex').open, true);

    // HKEX lunch break 12:30 HKT = 04:30 UTC
    const hkLunch = evaluateSessionStatus('XHKG', Date.parse('2025-01-06T04:30:00Z'), 'equity');
    assert.equal(hkLunch.open, false);
    assert.equal(hkLunch.phase, 'lunch_break');

    // JSE 10:00 SAST = 08:00 UTC -> open
    assert.equal(evaluateSessionStatus('XJSE', Date.parse('2025-01-06T08:00:00Z'), 'equity').open, true);

    // Crypto 24/7 Sunday open
    assert.equal(evaluateSessionStatus('BINANCE', Date.parse('2025-01-05T03:00:00Z'), 'crypto').open, true);

    // Friday -> Monday daily gap skips Saturday & Sunday cleanly
    const gap = auditSessionAwareGaps(
      [isoDateToUtcMs('2025-01-03'), isoDateToUtcMs('2025-01-06')],
      '1d',
      'FX',
      'forex'
    );
    assert.equal(gap.missingSessionBars, 0);
    assert.equal(gap.closedSessionBarsSkipped, 2);
  });
});

describe('Batch 3.3 — Shared Persistent Store, Source Priority & Ingestion Scheduler', () => {
  it('persists chunked bars across store restarts and enforces deduplication & single-provider isolation', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mevo-b33-test-'));
    try {
      const catalog = buildInitialInstrumentCatalog();
      const store1 = new SharedMarketDataStore(new FileSystemMarketDataBackend(tmpDir));
      await store1.init(catalog);

      const bars: NormalizedBar[] = [
        { t: isoDateToUtcMs('2025-01-02'), o: 1.03, h: 1.04, l: 1.02, c: 1.035, v: 0, volumeUnit: 'none', priceKind: 'central_bank_reference', isClosed: true, providerId: 'ecb-exr' },
        { t: isoDateToUtcMs('2025-01-02'), o: 1.03, h: 1.04, l: 1.02, c: 1.035, v: 0, volumeUnit: 'none', priceKind: 'central_bank_reference', isClosed: true, providerId: 'ecb-exr' },
        { t: isoDateToUtcMs('2025-01-03'), o: -5, h: -1, l: -6, c: -2, v: 0, volumeUnit: 'none', priceKind: 'central_bank_reference', isClosed: true, providerId: 'ecb-exr' },
      ];
      const report = await store1.upsertBars({
        canonicalId: 'FX:EURUSD',
        timeframe: '1d',
        providerId: 'ecb-exr',
        bars,
        freshnessLabel: 'reference_rate',
      });
      assert.equal(report.totalBars, 1);
      assert.equal(report.duplicateCount, 1);
      assert.equal(report.invalidOhlcCount, 1);
      assert.ok(report.checksumSha256.length === 64);

      // Simulate restart with fresh store instance reading same directory
      const store2 = new SharedMarketDataStore(new FileSystemMarketDataBackend(tmpDir));
      await store2.init(catalog);
      const reloaded = await store2.queryBars({
        canonicalId: 'FX:EURUSD',
        timeframe: '1d',
        providerId: 'ecb-exr',
      });
      assert.equal(reloaded.length, 1);
      assert.equal(reloaded[0].c, 1.035);

      // Strict single-provider isolation: querying boc-valet returns empty
      const crossProvider = await store2.queryBars({
        canonicalId: 'FX:EURUSD',
        timeframe: '1d',
        providerId: 'boc-valet',
      });
      assert.equal(crossProvider.length, 0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('enforces broker -> MEVO Market Data -> Demo -> Unavailable priority order', async () => {
    const store = new SharedMarketDataStore(new InMemoryMarketDataBackend());
    const catalog = buildInitialInstrumentCatalog();
    await store.init(catalog);
    const eurusd = store.getInstrument('FX:EURUSD');
    const aapl = store.getInstrument('XNAS:AAPL');
    assert.ok(eurusd && aapl);

    // 1. Authorized broker wins
    const brokerDecision = await selectDataSource({
      instrument: eurusd,
      timeframe: '1d',
      store,
      brokerContext: { userId: 'u1', brokerId: 'test-broker', authorized: true, label: 'Demo Broker' },
    });
    assert.equal(brokerDecision.sourceTier, 'broker');

    // 2. Real unavailable without allowDemo -> honest unavailable
    const unavailDecision = await selectDataSource({
      instrument: aapl,
      timeframe: '1d',
      store,
      allowDemo: false,
    });
    assert.equal(unavailDecision.sourceTier, 'unavailable');

    // 3. Explicit allowDemo -> clearly labelled demo_sample
    const demoDecision = await selectDataSource({
      instrument: aapl,
      timeframe: '1d',
      store,
      allowDemo: true,
    });
    assert.equal(demoDecision.sourceTier, 'demo_sample');
    const sampleBars = generateDemoSampleBars(aapl, '1d', 30);
    assert.equal(sampleBars.length, 30);
    assert.equal(sampleBars[0].priceKind, 'synthetic_demo');
  });

  it('runs mocked ingestion cycle across ECB and BoC with checkpoints & SSRF protection', async () => {
    const store = new SharedMarketDataStore(new InMemoryMarketDataBackend());
    await store.init(buildInitialInstrumentCatalog());

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('data-api.ecb.europa.eu')) {
        return new Response(SAMPLE_ECB_CSV, { status: 200, headers: { 'content-type': 'text/csv' } });
      }
      if (url.includes('www.bankofcanada.ca')) {
        return new Response(JSON.stringify(SAMPLE_BOC_JSON), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('Not found', { status: 404 });
    };

    const svc = new MarketDataIngestionService(store, mockFetch);
    const summary = await svc.runCycle({ lastNObservations: 10, maxEquitySymbolsPerCycle: 0 });
    assert.ok(summary.ecbPairsUpdated >= 5);
    assert.ok(summary.bocPairsUpdated >= 1);
    assert.equal(summary.errors.length, 0);

    const eurusd = store.getInstrument('FX:EURUSD');
    assert.ok(eurusd && eurusd.storedBarCount === 2);

    // SSRF allowlist rejects arbitrary hosts
    assert.throws(() => assertAllowedOutboundUrl('ecb-exr', 'https://evil.example.com/steal'));
    assert.equal(canDisplayToCustomers('dukascopy-fx'), false);
    assert.equal(canRedistributeCommercially('ecb-exr'), true);
    assert.ok(EXCHANGE_METADATA_REGISTRY.XJSE.label === 'JSE');
    assert.ok(INTERNAL_PROVIDER_REGISTRY['alpha-vantage-equities'].envApiKeyName === 'ALPHA_VANTAGE_API_KEY');
  });

  it('keeps provider mappings, future broker registry, and crypto backwards compatibility intact', () => {
    assert.equal(marketTypeToProviderId('forex'), 'mevo-forex');
    assert.equal(providerIdToMarketType('mevo-equities'), 'equity');
    assert.equal(marketTypeToProviderId('spot'), 'binance-spot');
    assert.equal(providerIdToMarketType('binance-usdm'), 'usdm');
    assert.equal(brokerRegistry.listReadiness().length, 0);
    const pref = brokerRegistry.getDefaultSourcePreference('user-1');
    assert.equal(pref.fallbackToMevoMarketData, true);
    assert.equal(pref.allowSampleDataWhenUnavailable, false);
  });
});
