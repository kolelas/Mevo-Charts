import type { Bar, MarketType, SymbolMetadata, Timeframe } from '../types/mevo.ts';
import { recordMultiAssetSeriesProvenance } from './marketDataProvenance.ts';
import { normalizeTimeframe } from './timeframes.ts';

export type MultiAssetMarketType = 'forex' | 'equity' | 'etf' | 'index' | 'commodity';

export function isMultiAssetMarketType(market: MarketType | undefined): market is MultiAssetMarketType {
  return (
    market === 'forex' ||
    market === 'equity' ||
    market === 'etf' ||
    market === 'index' ||
    market === 'commodity'
  );
}

export interface MultiAssetInstrumentResponse {
  total: number;
  categories: string[];
  items: Array<{
    canonicalId: string;
    symbol: string;
    pairCode: string;
    name: string;
    assetClass: 'crypto' | 'forex' | 'equity' | 'etf' | 'index' | 'commodity';
    category: 'Crypto' | 'Forex' | 'Stocks' | 'ETFs' | 'Indices' | 'Commodities';
    exchange: string;
    exchangeLabel: string;
    currency: string;
    baseAsset: string;
    quoteAsset: string;
    timezone: string;
    pricePrecision: number;
    tickSize: number;
    volumeUnit: string;
    priceKind: 'trade' | 'mid' | 'bid_ask' | 'central_bank_reference' | 'index_level' | 'synthetic_demo';
    supportsAdjustments: boolean;
    supportedTimeframes: string[];
    freshnessLabel: 'live' | 'delayed' | 'end_of_day' | 'reference_rate' | 'demo' | 'unavailable';
    lastUpdatedAtMs: number | null;
    storedBarCount: number;
    earliestBarTimestampMs: number | null;
    latestBarTimestampMs: number | null;
    isReferenceRateOnly: boolean;
    sector?: string;
    country?: string;
    marketOpenNow: boolean;
    sessionLabel: string;
  }>;
}

export interface MultiAssetBarsResponse {
  canonicalId: string;
  symbol: string;
  name: string;
  assetClass: 'crypto' | 'forex' | 'equity' | 'etf' | 'index' | 'commodity';
  exchangeLabel: string;
  currency: string;
  timeframe: string;
  adjusted: boolean;
  sourceTier: 'broker' | 'mevo_market_data' | 'demo_sample' | 'unavailable';
  freshnessLabel: 'live' | 'delayed' | 'end_of_day' | 'reference_rate' | 'demo' | 'unavailable';
  priceKind: 'trade' | 'mid' | 'bid_ask' | 'central_bank_reference' | 'index_level' | 'synthetic_demo' | null;
  volumeUnit: string;
  isReferenceRateOnly: boolean;
  sourceLabel: string;
  note: string | null;
  isDemoData?: boolean;
  evidenceEligible?: boolean;
  isDerivedTimeframe?: boolean;
  derivedFrom?: string | null;
  lastUpdatedAtMs: number | null;
  earliestTimestampMs: number | null;
  latestTimestampMs: number | null;
  totalAvailableBars: number;
  bars: Array<{
    t: number;
    o: number;
    h: number;
    l: number;
    c: number;
    v: number;
    bid?: number;
    ask?: number;
    rawClose?: number;
    adjustedClose?: number;
    volumeUnit: string;
    priceKind: 'trade' | 'mid' | 'bid_ask' | 'central_bank_reference' | 'index_level' | 'synthetic_demo';
    isClosed: boolean;
    isDerived?: boolean;
  }>;
  corporateActions: Array<{
    type: 'dividend' | 'split' | 'reverse_split';
    exDate: string;
    exDateMs: number;
    amount?: number;
    currency?: string;
    splitRatio?: number;
  }>;
  sessionInfo: {
    timezone: string;
    marketOpenNow: boolean;
    sessionLabel: string;
  };
}

function assetClassToMarketType(assetClass: MultiAssetInstrumentResponse['items'][number]['assetClass']): MarketType {
  if (assetClass === 'crypto') return 'spot';
  return assetClass;
}

export function mapMultiAssetItemToSymbolMeta(
  item: MultiAssetInstrumentResponse['items'][number]
): SymbolMetadata {
  const mkt = assetClassToMarketType(item.assetClass);
  const contractType: SymbolMetadata['contractType'] =
    item.assetClass === 'forex'
      ? 'FOREX'
      : item.assetClass === 'equity'
        ? 'EQUITY'
        : item.assetClass === 'etf'
          ? 'ETF'
          : item.assetClass === 'index'
            ? 'INDEX'
            : item.assetClass === 'commodity'
              ? 'COMMODITY'
              : 'SPOT';
  return {
    symbol: item.canonicalId,
    pair: item.symbol,
    name: item.name,
    marketType: mkt,
    baseAsset: item.baseAsset,
    quoteAsset: item.quoteAsset,
    contractType,
    status: item.freshnessLabel.toUpperCase(),
    pricePrecision: item.pricePrecision,
    quantityPrecision: item.volumeUnit === 'shares' ? 0 : 2,
    tickSize: item.tickSize,
    exchange: item.exchangeLabel,
    canonicalId: item.canonicalId,
    currency: item.currency,
    volumeUnit: item.volumeUnit,
    freshnessLabel: item.freshnessLabel,
    priceKind: item.priceKind,
    isReferenceRateOnly: item.isReferenceRateOnly,
    storedBarCount: item.storedBarCount,
    lastUpdatedAtMs: item.lastUpdatedAtMs,
    sector: item.sector,
    country: item.country,
    marketOpenNow: item.marketOpenNow,
    sessionLabel: item.sessionLabel,
  };
}

export function formatFreshnessBadge(label?: string): string {
  switch (label) {
    case 'live':
      return 'Live';
    case 'delayed':
      return 'Delayed';
    case 'end_of_day':
      return 'End-of-Day';
    case 'reference_rate':
      return 'Daily Ref';
    case 'demo':
      return 'Demo / Sample';
    default:
      return 'Demo Preview';
  }
}

export async function fetchMultiAssetCatalog(params?: {
  assetClass?: string;
  query?: string;
  limit?: number;
}): Promise<MultiAssetInstrumentResponse['items']> {
  const qs = new URLSearchParams();
  if (params?.assetClass) qs.set('assetClass', params.assetClass);
  if (params?.query) qs.set('q', params.query);
  if (params?.limit) qs.set('limit', String(params.limit));
  const res = await fetch(`/api/market-data/instruments?${qs.toString()}`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Unable to load instrument catalogue (${res.status})`);
  }
  const data = (await res.json()) as MultiAssetInstrumentResponse;
  return Array.isArray(data.items) ? data.items : [];
}

export async function fetchMultiAssetBars(params: {
  instrumentId: string;
  timeframe: Timeframe | string;
  limit?: number;
  adjusted?: boolean;
  allowDemo?: boolean;
}): Promise<{ meta: MultiAssetBarsResponse; bars: Bar[] }> {
  const qs = new URLSearchParams({
    instrumentId: params.instrumentId,
    timeframe: params.timeframe,
    limit: String(params.limit ?? 500),
    adjusted: params.adjusted === false ? 'false' : 'true',
    allowDemo: params.allowDemo ? 'true' : 'false',
  });
  const res = await fetch(`/api/market-data/bars?${qs.toString()}`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Unable to load market data (${res.status})`);
  }
  const data = (await res.json()) as MultiAssetBarsResponse;
  const isDemo = data.sourceTier === 'demo_sample';
  const marketType = assetClassToMarketType(data.assetClass);
  const bars: Bar[] = (data.bars || []).map((b) => ({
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
    marketType,
    isClosed: b.isClosed,
    volumeClass: isDemo
      ? 'SYNTHETIC_DEMO'
      : data.volumeUnit === 'none'
        ? 'UNAVAILABLE'
        : 'ACTUAL_EXCHANGE_BASE',
    hasVerifiedTakerDelta: false,
    deltaProvenance: isDemo ? 'SYNTHETIC' : 'UNAVAILABLE',
    sourceLayer: isDemo ? 'synthetic' : 'rest',
  }));
  if (bars.length > 0) {
    recordMultiAssetSeriesProvenance({
      bars,
      symbol: data.canonicalId || params.instrumentId,
      marketType,
      exchangeLabel: data.exchangeLabel,
      timeframe: normalizeTimeframe(data.timeframe || params.timeframe),
      sourceTier: data.sourceTier,
      isDerivedTimeframe: data.isDerivedTimeframe,
      derivedFrom: data.derivedFrom ? normalizeTimeframe(data.derivedFrom) : null,
    });
  }
  return { meta: data, bars };
}
