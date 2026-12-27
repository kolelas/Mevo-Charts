import express, { type Request, type Response } from 'express';
import { buildInitialInstrumentCatalog } from './catalog.ts';
import { EXCHANGE_METADATA_REGISTRY } from './providerRegistry.ts';
import { applyCorporateActionsAdjustment, generateDemoSampleBars } from './providers/equitiesProviders.ts';
import { MarketDataIngestionService } from './scheduler.ts';
import { evaluateSessionStatus } from './sessions.ts';
import { selectDataSource } from './sourceSelector.ts';
import { SharedMarketDataStore } from './store.ts';
import {
  assetClassToCategory,
  categoryToAssetClass,
  type BackendTimeframe,
  type CustomerBarDTO,
  type CustomerBarsResponseDTO,
  type CustomerInstrumentDTO,
  type MultiAssetClass,
} from './types.ts';

const VALID_TIMEFRAMES = new Set<BackendTimeframe>(['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '1mo']);

function parseTimeframe(raw: unknown): BackendTimeframe {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '1d';
  if (VALID_TIMEFRAMES.has(s as BackendTimeframe)) return s as BackendTimeframe;
  return '1d';
}

function toCustomerInstrumentDTO(
  inst: ReturnType<SharedMarketDataStore['listInstruments']>[number],
  nowMs: number
): CustomerInstrumentDTO {
  const session = evaluateSessionStatus(inst.exchange, nowMs, inst.assetClass);
  return {
    canonicalId: inst.canonicalId,
    symbol: inst.symbol,
    pairCode: inst.pairCode,
    name: inst.name,
    assetClass: inst.assetClass,
    category: assetClassToCategory(inst.assetClass),
    exchange: inst.exchange,
    exchangeLabel: inst.exchangeLabel,
    currency: inst.currency,
    baseAsset: inst.baseAsset,
    quoteAsset: inst.quoteAsset,
    timezone: inst.timezone,
    pricePrecision: inst.pricePrecision,
    tickSize: inst.tickSize,
    volumeUnit: inst.volumeUnit,
    priceKind: inst.priceKind,
    supportsAdjustments: inst.supportsAdjustments,
    supportedTimeframes: inst.supportedTimeframes,
    freshnessLabel: inst.freshnessLabel,
    lastUpdatedAtMs: inst.lastUpdatedAtMs,
    storedBarCount: inst.storedBarCount,
    earliestBarTimestampMs: inst.earliestBarTimestampMs,
    latestBarTimestampMs: inst.latestBarTimestampMs,
    isReferenceRateOnly: Boolean(inst.isReferenceRateOnly),
    sector: inst.sector,
    country: inst.country,
    marketOpenNow: session.open,
    sessionLabel: session.label,
  };
}

export interface MarketDataSubsystem {
  router: express.Router;
  store: SharedMarketDataStore;
  ingestion: MarketDataIngestionService;
  initPromise: Promise<void>;
}

export function createMarketDataSubsystem(options?: {
  store?: SharedMarketDataStore;
  startScheduler?: boolean;
}): MarketDataSubsystem {
  const store = options?.store || new SharedMarketDataStore();
  const ingestion = new MarketDataIngestionService(store);
  const initPromise = store.init(buildInitialInstrumentCatalog()).then(() => {
    if (options?.startScheduler) {
      ingestion.startScheduler();
    }
  });

  const router = express.Router();

  // Ensure store initialized before serving requests
  router.use(async (_req, _res, next) => {
    try {
      await initPromise;
      next();
    } catch (err) {
      next(err);
    }
  });

  /**
   * GET /api/market-data/instruments
   * Customer-safe searchable catalogue across Crypto, Forex, Stocks, ETFs, Indices, Commodities.
   * Never exposes internal provider names, keys, rate limits, or licensing tables.
   */
  router.get('/instruments', (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 80) : '';
    const rawCat = typeof req.query.assetClass === 'string' ? req.query.assetClass : '';
    const assetClass: MultiAssetClass | undefined = rawCat ? categoryToAssetClass(rawCat) ?? undefined : undefined;
    const exchange = typeof req.query.exchange === 'string' ? req.query.exchange.slice(0, 20) : undefined;
    const currency = typeof req.query.currency === 'string' ? req.query.currency.slice(0, 10) : undefined;
    const limit = Math.min(Math.max(Number(req.query.limit) || 120, 1), 300);

    const all = store.listInstruments({ query: q, assetClass, exchange, currency, activeOnly: true });
    const now = Date.now();
    const items = all.slice(0, limit).map((i) => toCustomerInstrumentDTO(i, now));

    res.json({
      total: all.length,
      items,
      categories: ['Crypto', 'Forex', 'Stocks', 'ETFs', 'Indices', 'Commodities'],
    });
  });

  /**
   * GET /api/market-data/bars
   * Serves normalized bars with strict single-provider provenance and explicit freshness labels.
   */
  router.get('/bars', async (req: Request, res: Response) => {
    const instrumentId = typeof req.query.instrumentId === 'string' ? req.query.instrumentId.trim().slice(0, 64) : '';
    const symbolParam = typeof req.query.symbol === 'string' ? req.query.symbol.trim().slice(0, 32) : '';
    const timeframe = parseTimeframe(req.query.timeframe);
    const adjusted = req.query.adjusted !== 'false';
    const allowDemo = req.query.allowDemo === 'true';
    const limit = Math.min(Math.max(Number(req.query.limit) || 500, 1), 5000);
    const fromTs = req.query.from ? Number(req.query.from) : undefined;
    const toTs = req.query.to ? Number(req.query.to) : undefined;

    if (!instrumentId && !symbolParam) {
      res.status(400).json({ error: 'instrumentId or symbol is required.' });
      return;
    }

    const instrument =
      (instrumentId ? store.getInstrument(instrumentId) : undefined) ||
      store.findInstrumentBySymbol(symbolParam || instrumentId);

    if (!instrument) {
      res.status(404).json({ error: 'Instrument not found in MEVO catalogue.' });
      return;
    }

    // Attempt bounded on-demand acquisition if backend store does not yet have bars for this instrument
    if (instrument.assetClass !== 'crypto' && instrument.storedBarCount === 0) {
      try {
        await ingestion.ensureInstrumentAcquired(instrument, timeframe);
      } catch {
        // Proceed to honest source selection
      }
    }

    const refreshed = store.getInstrument(instrument.canonicalId) || instrument;
    const decision = await selectDataSource({
      instrument: refreshed,
      timeframe,
      store,
      allowDemo,
    });

    const session = evaluateSessionStatus(refreshed.exchange, Date.now(), refreshed.assetClass);
    const corpActions = await store.getCorporateActions(refreshed.canonicalId);

    let rawBars =
      decision.sourceTier === 'mevo_market_data' &&
      decision.selectedProviderId &&
      !decision.selectedProviderId.startsWith('binance-')
        ? await store.queryBars({
            canonicalId: refreshed.canonicalId,
            timeframe,
            providerId: decision.selectedProviderId,
            fromTs: Number.isFinite(fromTs) ? fromTs : undefined,
            toTs: Number.isFinite(toTs) ? toTs : undefined,
            limit,
          })
        : [];

    if (decision.sourceTier === 'demo_sample') {
      rawBars = generateDemoSampleBars(refreshed, timeframe, Math.min(limit, 240));
    }

    const finalBars =
      adjusted && refreshed.supportsAdjustments && corpActions.length > 0 && rawBars.length > 0
        ? applyCorporateActionsAdjustment(rawBars, corpActions)
        : rawBars;

    const customerBars: CustomerBarDTO[] = finalBars.map((b) => ({
      t: b.t,
      o: b.o,
      h: b.h,
      l: b.l,
      c: b.c,
      v: b.v,
      ...(b.bid !== undefined ? { bid: b.bid } : {}),
      ...(b.ask !== undefined ? { ask: b.ask } : {}),
      ...(b.rawClose !== undefined ? { rawClose: b.rawClose } : {}),
      ...(b.adjustedClose !== undefined ? { adjustedClose: b.adjustedClose } : {}),
      volumeUnit: b.volumeUnit,
      priceKind: b.priceKind,
      isClosed: b.isClosed,
      ...(b.isDerived ? { isDerived: true } : {}),
    }));

    const payload: CustomerBarsResponseDTO = {
      canonicalId: refreshed.canonicalId,
      symbol: refreshed.symbol,
      name: refreshed.name,
      assetClass: refreshed.assetClass,
      exchangeLabel: refreshed.exchangeLabel,
      currency: refreshed.currency,
      timeframe,
      adjusted: adjusted && refreshed.supportsAdjustments,
      sourceTier: decision.sourceTier,
      freshnessLabel: decision.freshnessLabel,
      priceKind: decision.priceKind,
      volumeUnit: refreshed.volumeUnit,
      isReferenceRateOnly: Boolean(refreshed.isReferenceRateOnly),
      sourceLabel: decision.customerLabel,
      note: decision.customerNote,
      lastUpdatedAtMs:
        decision.sourceTier === 'demo_sample'
          ? Date.now()
          : refreshed.lastUpdatedAtMs,
      earliestTimestampMs: customerBars.length ? customerBars[0].t : null,
      latestTimestampMs: customerBars.length ? customerBars[customerBars.length - 1].t : null,
      totalAvailableBars: refreshed.storedBarCount,
      bars: customerBars,
      corporateActions: corpActions.map((a) => ({
        type: a.type,
        exDate: a.exDate,
        exDateMs: a.exDateMs,
        ...(a.amount !== undefined ? { amount: a.amount } : {}),
        ...(a.currency ? { currency: a.currency } : {}),
        ...(a.splitRatio !== undefined ? { splitRatio: a.splitRatio } : {}),
      })),
      sessionInfo: {
        timezone: session.timezone,
        marketOpenNow: session.open,
        sessionLabel: session.label,
      },
    };

    res.json(payload);
  });

  /**
   * GET /api/market-data/corporate-actions
   */
  router.get('/corporate-actions', async (req: Request, res: Response) => {
    const instrumentId = typeof req.query.instrumentId === 'string' ? req.query.instrumentId.trim().slice(0, 64) : '';
    if (!instrumentId) {
      res.status(400).json({ error: 'instrumentId is required.' });
      return;
    }
    const actions = await store.getCorporateActions(instrumentId);
    res.json({
      canonicalId: instrumentId,
      actions: actions.map((a) => ({
        type: a.type,
        exDate: a.exDate,
        exDateMs: a.exDateMs,
        amount: a.amount,
        currency: a.currency,
        splitRatio: a.splitRatio,
      })),
    });
  });

  /**
   * GET /api/market-data/broker-status
   * Future connected-broker readiness contract (honestly reports zero active broker connections).
   */
  router.get('/broker-status', (_req: Request, res: Response) => {
    res.json({
      connectedCount: 0,
      tradingEnabled: false,
      brokersReadyForFutureOAuth: true,
      supportedAssetClasses: ['crypto', 'forex', 'equity', 'etf', 'index', 'commodity'],
      notice:
        'MEVO Market Data is active by default without a broker account. Per-user authorized broker connections will be supported in a future release.',
    });
  });

  /**
   * GET /api/market-data/internal/health
   * Internal diagnostics endpoint (gated in production unless x-mevo-internal-key matches MEVO_INTERNAL_ADMIN_KEY).
   */
  router.get('/internal/health', async (req: Request, res: Response) => {
    const adminKey = process.env.MEVO_INTERNAL_ADMIN_KEY;
    if (process.env.NODE_ENV === 'production') {
      if (!adminKey || req.header('x-mevo-internal-key') !== adminKey) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
    }
    const storage = await store.getStorageStats();
    res.json({
      storage,
      instrumentCount: store.listInstruments({ activeOnly: false }).length,
      providers: ingestion.getProviderHealth(),
      exchanges: EXCHANGE_METADATA_REGISTRY,
      checkpointCount: store.listCheckpoints().length,
      lastCycle: ingestion.getLastCycleSummary(),
    });
  });

  return { router, store, ingestion, initPromise };
}
