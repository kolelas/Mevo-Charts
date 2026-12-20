import type {
  EnrichedTapeEntry,
  MarketType,
  NormalizedTrade,
  TapeEntry,
  TapeFilterConfig,
} from '../../types/mevo';
import { exchangeLabelForMarket } from './trades';

export const DEFAULT_TAPE_FILTERS: TapeFilterConfig = {
  minQty: 0,
  minValueUsd: 0,
  side: 'ALL',
  windowMs: 0,
  minPrice: null,
  maxPrice: null,
  sortBy: 'time-desc',
  largeTradeMult: 4,
};

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Enriches and filters live Time & Sales entries.
 * Large trades are strictly labeled "Large Reported Trade" based on robust median notional multiple,
 * never claiming hidden institutional attribution.
 */
export function filterAndEnrichTape(params: {
  trades: NormalizedTrade[];
  legacyTape?: TapeEntry[] | null;
  marketType: MarketType;
  symbol: string;
  filters?: Partial<TapeFilterConfig>;
  nowMs?: number;
}): {
  entries: EnrichedTapeEntry[];
  medianValue: number;
  largeThresholdValue: number;
  totalBeforeFilter: number;
} {
  const { trades, legacyTape, marketType, symbol, nowMs = Date.now() } = params;
  const cfg: TapeFilterConfig = {
    ...DEFAULT_TAPE_FILTERS,
    ...(params.filters || {}),
  };

  const baseExchange = exchangeLabelForMarket(marketType);

  let rawEntries: EnrichedTapeEntry[] = [];
  if (trades.length > 0) {
    rawEntries = trades.map((t) => {
      const aggCount =
        t.firstTradeId != null && t.lastTradeId != null && t.lastTradeId >= t.firstTradeId
          ? t.lastTradeId - t.firstTradeId + 1
          : 1;
      return {
        ts: t.eventTimeMs,
        px: t.price,
        sz: t.qty,
        side: t.aggressorSide,
        tradeId: t.id,
        isSimulated: t.isSynthetic,
        quoteValue: t.quoteValue,
        firstTradeId: t.firstTradeId,
        lastTradeId: t.lastTradeId,
        aggCount,
        exchange: t.exchange,
        marketType: t.marketType,
        source: t.source,
        isLargeReportedTrade: false,
      };
    });
  } else if (legacyTape && legacyTape.length > 0) {
    rawEntries = legacyTape.map((t) => ({
      ...t,
      quoteValue: t.px * t.sz,
      aggCount: 1,
      exchange: baseExchange,
      marketType,
      source: t.isSimulated ? 'synthetic-demo' : 'binance-aggtrades-rest',
      isLargeReportedTrade: false,
    }));
  }

  const values = rawEntries.map((e) => e.quoteValue).filter((v) => Number.isFinite(v) && v > 0);
  const medVal = median(values);
  const largeThresholdValue = medVal > 0 ? medVal * Math.max(1.5, cfg.largeTradeMult) : Infinity;

  rawEntries = rawEntries.map((e) => ({
    ...e,
    isLargeReportedTrade: Number.isFinite(largeThresholdValue) && e.quoteValue >= largeThresholdValue,
  }));

  const filtered = rawEntries.filter((e) => {
    if (cfg.side !== 'ALL' && e.side !== cfg.side) return false;
    if (cfg.minQty > 0 && e.sz < cfg.minQty) return false;
    if (cfg.minValueUsd > 0 && e.quoteValue < cfg.minValueUsd) return false;
    if (cfg.windowMs > 0 && nowMs - e.ts > cfg.windowMs) return false;
    if (cfg.minPrice != null && Number.isFinite(cfg.minPrice) && e.px < cfg.minPrice) return false;
    if (cfg.maxPrice != null && Number.isFinite(cfg.maxPrice) && e.px > cfg.maxPrice) return false;
    return true;
  });

  filtered.sort((a, b) => {
    if (cfg.sortBy === 'time-asc') return a.ts !== b.ts ? a.ts - b.ts : (a.tradeId ?? 0) - (b.tradeId ?? 0);
    if (cfg.sortBy === 'size-desc') return b.sz - a.sz;
    if (cfg.sortBy === 'value-desc') return b.quoteValue - a.quoteValue;
    return b.ts !== a.ts ? b.ts - a.ts : (b.tradeId ?? 0) - (a.tradeId ?? 0);
  });

  return {
    entries: filtered,
    medianValue: medVal,
    largeThresholdValue: Number.isFinite(largeThresholdValue) ? largeThresholdValue : 0,
    totalBeforeFilter: rawEntries.length,
  };
}
