import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Filter, Plus, RefreshCw, Search, X } from 'lucide-react';
import { fmtPx, MarketDataAdapter, registerSymbolPrecision } from '../engine/marketData';
import { formatFreshnessBadge, isMultiAssetMarketType } from '../engine/multiAssetAdapter';
import type { ContinuousContractType, MarketType, SeriesType, SymbolMetadata } from '../types/mevo';

type SymbolCategory =
  | 'All'
  | 'Stocks'
  | 'ETFs'
  | 'Crypto'
  | 'Memecoins'
  | 'Indices'
  | 'Futures'
  | 'Forex'
  | 'Commodities'
  | 'Economy';

type VenueFilter =
  | 'all'
  | 'spot'
  | 'usdm'
  | 'coinm'
  | 'forex'
  | 'equity'
  | 'etf'
  | 'index'
  | 'commodity'
  | 'synthetic';

const CATEGORIES: SymbolCategory[] = [
  'All',
  'Stocks',
  'ETFs',
  'Crypto',
  'Memecoins',
  'Indices',
  'Futures',
  'Forex',
  'Commodities',
  'Economy',
];

const MEMECOIN_BASES = new Set([
  'DOGE',
  'SHIB',
  'PEPE',
  'BONK',
  'FLOKI',
  'WIF',
  'MEME',
  'BOME',
  'POPCAT',
  'NEIRO',
  'TURBO',
  'PNUT',
  'PENGU',
]);

interface SymbolSelectionPayload {
  symbol: string;
  pair: string;
  marketType: MarketType;
  seriesType: SeriesType;
  contractType: ContinuousContractType;
  openInNewTab?: boolean;
}

interface SymbolSelectorModalProps {
  open: boolean;
  newTabMode?: boolean;
  currentSymbol: string;
  currentMarket: MarketType;
  currentSeriesType: SeriesType;
  currentContractType: ContinuousContractType;
  adapter: MarketDataAdapter;
  onClose: () => void;
  onSelect: (selection: SymbolSelectionPayload) => void;
}

function classifySymbol(item: SymbolMetadata): { primaryType: string; cats: SymbolCategory[] } {
  const sym = item.symbol.toUpperCase();
  const base = (item.baseAsset || '').toUpperCase();
  const cats: SymbolCategory[] = ['All'];

  if (item.marketType === 'forex') {
    cats.push('Forex');
    const badge = item.isReferenceRateOnly && (item.storedBarCount ?? 0) > 0
      ? 'DAILY REF'
      : formatFreshnessBadge(item.freshnessLabel).toUpperCase();
    return { primaryType: `FOREX · ${badge}`, cats };
  }
  if (item.marketType === 'equity') {
    cats.push('Stocks');
    const badge = (item.storedBarCount ?? 0) > 0 ? formatFreshnessBadge(item.freshnessLabel).toUpperCase() : 'DEMO PREVIEW';
    return { primaryType: `STOCK · ${item.currency ? `${item.currency} · ` : ''}${badge}`, cats };
  }
  if (item.marketType === 'etf') {
    cats.push('ETFs');
    const badge = (item.storedBarCount ?? 0) > 0 ? formatFreshnessBadge(item.freshnessLabel).toUpperCase() : 'DEMO PREVIEW';
    return { primaryType: `ETF · ${item.currency ? `${item.currency} · ` : ''}${badge}`, cats };
  }
  if (item.marketType === 'index') {
    cats.push('Indices');
    const badge = (item.storedBarCount ?? 0) > 0 ? formatFreshnessBadge(item.freshnessLabel).toUpperCase() : 'DEMO PREVIEW';
    return { primaryType: `INDEX · ${badge}`, cats };
  }
  if (item.marketType === 'commodity') {
    cats.push('Commodities');
    const badge = (item.storedBarCount ?? 0) > 0 ? formatFreshnessBadge(item.freshnessLabel).toUpperCase() : 'DEMO PREVIEW';
    return { primaryType: `COMMODITY · ${badge}`, cats };
  }

  if (item.marketType === 'synthetic') {
    if (sym.includes('SPX')) {
      cats.push('Indices');
      return { primaryType: 'INDEX · DEMO', cats };
    }
    if (sym.includes('XAU')) {
      cats.push('Commodities');
      return { primaryType: 'COMMODITY · DEMO', cats };
    }
    if (sym.includes('EUR') || sym.includes('ZAR')) {
      cats.push('Forex');
      return { primaryType: 'FOREX · DEMO', cats };
    }
    cats.push('Crypto');
    return { primaryType: 'CRYPTO · DEMO', cats };
  }

  if (item.marketType === 'usdm' || item.marketType === 'coinm') {
    cats.push('Futures');
    cats.push('Crypto');
    if (MEMECOIN_BASES.has(base)) cats.push('Memecoins');
    return {
      primaryType: item.contractType === 'PERPETUAL' ? 'PERP' : item.contractType,
      cats,
    };
  }

  cats.push('Crypto');
  if (MEMECOIN_BASES.has(base)) {
    cats.push('Memecoins');
    return { primaryType: 'MEMECOIN · SPOT', cats };
  }
  return { primaryType: 'CRYPTO · SPOT', cats };
}

function getSymbolMonogram(item: SymbolMetadata): { label: string; bg: string; fg: string } {
  const s = item.symbol.toUpperCase();
  const base = (item.baseAsset || '').toUpperCase();
  if (base === 'BTC' || s.startsWith('BTC') || s.includes('BTC')) {
    return { label: '₿', bg: '#F7931A', fg: '#FFFFFF' };
  }
  if (base === 'ETH' || s.startsWith('ETH') || s.includes('ETH')) {
    return { label: 'Ξ', bg: '#627EEA', fg: '#FFFFFF' };
  }
  if (base === 'SOL' || s.startsWith('SOL')) {
    return { label: 'S', bg: '#14F195', fg: '#0B0C10' };
  }
  if (base === 'BNB' || s.startsWith('BNB')) {
    return { label: 'B', bg: '#F3BA2F', fg: '#0B0C10' };
  }
  if (base === 'XRP' || s.startsWith('XRP')) {
    return { label: 'X', bg: '#3B82F6', fg: '#FFFFFF' };
  }
  if (s.includes('XAU')) return { label: 'Au', bg: '#D97706', fg: '#FFFFFF' };
  if (s.includes('EUR')) return { label: '€', bg: '#2563EB', fg: '#FFFFFF' };
  if (s.includes('ZAR')) return { label: 'R', bg: '#10B981', fg: '#0B0C10' };
  if (s.includes('SPX')) return { label: 'SP', bg: '#F3F4F6', fg: '#111827' };
  const clean = (base || s.replace(/^SYNTH-/, '')).slice(0, 3);
  return { label: clean, bg: '#262830', fg: '#F3F4F6' };
}

export const SymbolSelectorModal: React.FC<SymbolSelectorModalProps> = ({
  open,
  newTabMode = false,
  currentSymbol,
  currentMarket,
  currentSeriesType,
  currentContractType,
  adapter,
  onClose,
  onSelect,
}) => {
  const [category, setCategory] = useState<SymbolCategory>('All');
  const [venueFilter, setVenueFilter] = useState<VenueFilter>('all');
  const [query, setQuery] = useState('');
  const [seriesType, setSeriesType] = useState<SeriesType>(currentSeriesType || 'kline');
  const [contractType, setContractType] = useState<ContinuousContractType>(currentContractType || 'PERPETUAL');
  const [refreshing, setRefreshing] = useState(false);
  const [highlightedKey, setHighlightedKey] = useState<string>(`${currentMarket}:${currentSymbol}`);
  const [, setRev] = useState(0);

  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setTimeout(() => searchRef.current?.focus(), 40);
    setHighlightedKey(`${currentMarket}:${currentSymbol}`);
    const loadTargets: Array<'spot' | 'usdm' | 'coinm'> =
      venueFilter === 'spot' || venueFilter === 'usdm' || venueFilter === 'coinm'
        ? [venueFilter]
        : ['spot', 'usdm', 'coinm'];
    void Promise.all([
      ...loadTargets.map((m) => adapter.loadSymbolCatalog(m, false)),
      adapter.loadMultiAssetCatalog(false),
    ]).then(() => setRev((r) => r + 1));
  }, [open, venueFilter, adapter, currentMarket, currentSymbol]);

  const combinedCatalog = useMemo(() => {
    const venues: VenueFilter[] =
      venueFilter === 'all'
        ? ['spot', 'usdm', 'coinm', 'forex', 'equity', 'etf', 'index', 'commodity', 'synthetic']
        : [venueFilter];
    const items: Array<SymbolMetadata & { primaryType: string; cats: SymbolCategory[] }> = [];
    for (const v of venues) {
      if (v === 'all') continue;
      const cat = adapter.getSymbolCatalog(v);
      for (const s of cat) {
        const cls = classifySymbol(s);
        items.push({ ...s, ...cls });
      }
    }
    return items;
  }, [adapter, venueFilter]);

  const filteredList = useMemo(() => {
    const q = query.trim().toUpperCase();
    return combinedCatalog
      .filter((s) => {
        if (category !== 'All' && !s.cats.includes(category)) return false;
        if (!q) return true;
        return (
          s.symbol.toUpperCase().includes(q) ||
          s.name.toUpperCase().includes(q) ||
          s.pair.toUpperCase().includes(q) ||
          s.baseAsset.toUpperCase().includes(q) ||
          s.quoteAsset.toUpperCase().includes(q) ||
          s.exchange.toUpperCase().includes(q) ||
          (s.currency || '').toUpperCase().includes(q) ||
          (s.sector || '').toUpperCase().includes(q)
        );
      })
      .slice(0, 200);
  }, [combinedCatalog, category, query]);

  const highlightedItem = useMemo(() => {
    return (
      filteredList.find((s) => `${s.marketType}:${s.symbol}` === highlightedKey) ||
      filteredList[0] ||
      null
    );
  }, [filteredList, highlightedKey]);

  if (!open) return null;

  const handleRefresh = async () => {
    if (venueFilter === 'synthetic') return;
    setRefreshing(true);
    const targets: Array<'spot' | 'usdm' | 'coinm'> =
      venueFilter === 'all'
        ? ['spot', 'usdm', 'coinm']
        : venueFilter === 'spot' || venueFilter === 'usdm' || venueFilter === 'coinm'
          ? [venueFilter]
          : [];
    await Promise.all([
      ...targets.map((m) => adapter.loadSymbolCatalog(m, true)),
      adapter.loadMultiAssetCatalog(true),
    ]);
    setRefreshing(false);
    setRev((r) => r + 1);
  };

  const pickSymbol = (item: SymbolMetadata, forceNewTab?: boolean) => {
    registerSymbolPrecision(item.symbol, item.pricePrecision);
    const isFutures = item.marketType === 'usdm' || item.marketType === 'coinm';
    const nextSeriesType: SeriesType = isFutures ? seriesType : 'kline';
    const nextContract: ContinuousContractType =
      contractType ||
      (item.contractType === 'CURRENT_QUARTER' || item.contractType === 'NEXT_QUARTER'
        ? item.contractType
        : 'PERPETUAL');

    onSelect({
      symbol: item.symbol,
      pair: item.pair || item.symbol,
      marketType: item.marketType,
      seriesType: nextSeriesType,
      contractType: nextContract,
      openInNewTab: forceNewTab ?? newTabMode,
    });
    onClose();
  };

  const highlightedMono = highlightedItem ? getSymbolMonogram(highlightedItem) : null;
  const highlightedTicker =
    highlightedItem &&
    (highlightedItem.marketType === 'spot' ||
      highlightedItem.marketType === 'usdm' ||
      highlightedItem.marketType === 'coinm')
      ? adapter.getTicker24h(highlightedItem.marketType, highlightedItem.symbol)
      : null;

  return (
    /* biome-ignore lint/a11y/noStaticElementInteractions: modal backdrop dismisses dialog when clicking outside panel */
    <div
      role="presentation"
      className="modal-bg open"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sym-modal">
        {/* Top Search Pill Row */}
        <div className="sym-search-hdr">
          <div className="sym-search-pill">
            <Search size={15} className="sym-search-ico" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                newTabMode
                  ? 'New chart tab — search symbol (e.g. BTCUSDT, ETHUSDT, SYNTH-XAU)...'
                  : 'Search symbol...'
              }
            />
            {query && (
              <button
                type="button"
                className="sym-clear-btn"
                onClick={() => setQuery('')}
                aria-label="Clear search"
              >
                <X size={13} />
              </button>
            )}
          </div>
          <button
            type="button"
            className="sym-close-btn"
            onClick={onClose}
            aria-label="Close symbol search"
            title="Close (Esc)"
          >
            <X size={15} />
          </button>
        </div>

        {/* Category Tabs + Venue Filter */}
        <div className="sym-tabs-bar">
          <div className="sym-cat-list" role="tablist" aria-label="Asset categories">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={category === cat}
                className={`sym-cat-tab ${category === cat ? 'active' : ''}`}
                onClick={() => setCategory(cat)}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="sym-venue-wrap">
            <Filter size={12} className="sym-venue-ico" />
            <select
              value={venueFilter}
              onChange={(e) => setVenueFilter(e.target.value as VenueFilter)}
              className="sym-venue-select"
              aria-label="Filter by exchange venue"
            >
              <option value="all">All markets</option>
              <option value="forex">Forex (MEVO)</option>
              <option value="equity">Stocks (MEVO)</option>
              <option value="etf">ETFs (MEVO)</option>
              <option value="index">Indices (MEVO)</option>
              <option value="commodity">Commodities (MEVO)</option>
              <option value="spot">Crypto Spot</option>
              <option value="usdm">Crypto USD-M</option>
              <option value="coinm">Crypto COIN-M</option>
              <option value="synthetic">Demo / Sample</option>
            </select>
            {venueFilter !== 'synthetic' && (
              <button
                type="button"
                className="sym-sync-btn"
                onClick={() => void handleRefresh()}
                title="Sync Exchange Metadata"
                aria-label="Sync Exchange Metadata"
              >
                <RefreshCw size={12} className={refreshing ? 'animate-spin' : undefined} />
              </button>
            )}
          </div>
        </div>

        {/* Two-Column Instrument List + Detail Inspector */}
        <div className="sym-body">
          <div className="sym-list-col">
            {filteredList.map((s) => {
              const rowKey = `${s.marketType}:${s.symbol}`;
              const isSelected = highlightedItem
                ? `${highlightedItem.marketType}:${highlightedItem.symbol}` === rowKey
                : s.symbol === currentSymbol && s.marketType === currentMarket;
              const mono = getSymbolMonogram(s);
              return (
                /* biome-ignore lint/a11y/useSemanticElements: row container includes nested add-in-tab button */
                <div
                  key={rowKey}
                  role="button"
                  tabIndex={0}
                  className={`sym-row ${isSelected ? 'selected' : ''}`}
                  onMouseEnter={() => setHighlightedKey(rowKey)}
                  onClick={() => pickSymbol(s)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      pickSymbol(s);
                    }
                  }}
                >
                  <div className="sym-row-left">
                    <span
                      className="sym-monogram"
                      style={{ background: mono.bg, color: mono.fg }}
                      aria-hidden="true"
                    >
                      {mono.label}
                    </span>
                    <div className="sym-row-titles">
                      <span className="sym-row-code">{isMultiAssetMarketType(s.marketType) ? s.pair : s.symbol}</span>
                      <span className="sym-row-name">{s.name}</span>
                    </div>
                  </div>
                  <div className="sym-row-right">
                    <div className="sym-row-venue">
                      <span className="sym-venue-name">{s.exchange}</span>
                      <span className="sym-venue-type">{s.primaryType}</span>
                    </div>
                    <button
                      type="button"
                      className="sym-plus-btn"
                      title={`Open ${s.symbol} in new chart tab`}
                      aria-label={`Open ${s.symbol} in new chart tab`}
                      onClick={(e) => {
                        e.stopPropagation();
                        pickSymbol(s, true);
                      }}
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                </div>
              );
            })}

            {!filteredList.length && (
              <div className="sym-empty">
                <div className="sym-empty-title">
                  {category === 'Economy'
                    ? 'No Economy instruments in active catalogue'
                    : 'No matching symbols found'}
                </div>
                <div className="sym-empty-sub">
                  {category === 'Economy'
                    ? 'Economic indicators are available in the Calendar workspace. Switch to All to browse Crypto, Forex, Stocks, ETFs, Indices, and Commodities.'
                    : 'Try adjusting your search query or changing the market filter.'}
                </div>
                {category !== 'All' && (
                  <button
                    type="button"
                    className="sym-empty-reset"
                    onClick={() => setCategory('All')}
                  >
                    Show All Connected Symbols
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Right Preview Column */}
          <aside className="sym-detail-col">
            {highlightedItem && highlightedMono ? (
              <>
                <div className="sym-detail-head">
                  <span
                    className="sym-monogram lg"
                    style={{ background: highlightedMono.bg, color: highlightedMono.fg }}
                  >
                    {highlightedMono.label}
                  </span>
                  <div className="sym-detail-titles">
                    <div className="sym-detail-sym">{highlightedItem.symbol}</div>
                    <div className="sym-detail-name">{highlightedItem.name}</div>
                  </div>
                </div>

                {highlightedTicker && (
                  <div className="sym-detail-quote">
                    <span className="sym-detail-px mono">
                      {fmtPx(highlightedTicker.lastPrice, highlightedItem.symbol, highlightedItem.pricePrecision)}
                    </span>
                    <span
                      className={`sym-detail-chg mono ${
                        highlightedTicker.priceChangePercent >= 0 ? 'bull' : 'bear'
                      }`}
                    >
                      {highlightedTicker.priceChangePercent >= 0 ? '+' : ''}
                      {highlightedTicker.priceChangePercent.toFixed(2)}%
                    </span>
                  </div>
                )}

                <div className="sym-detail-grid">
                  <div className="sym-detail-kv">
                    <span>Venue</span>
                    <span className="mono">{highlightedItem.exchange}</span>
                  </div>
                  <div className="sym-detail-kv">
                    <span>Classification</span>
                    <span className="mono">{highlightedItem.primaryType}</span>
                  </div>
                  <div className="sym-detail-kv">
                    <span>Pair</span>
                    <span className="mono">
                      {highlightedItem.baseAsset} / {highlightedItem.quoteAsset}
                    </span>
                  </div>
                  <div className="sym-detail-kv">
                    <span>Price Precision</span>
                    <span className="mono">{highlightedItem.pricePrecision} dp</span>
                  </div>
                  <div className="sym-detail-kv">
                    <span>Data Status</span>
                    <span
                      className={`mono ${
                        isMultiAssetMarketType(highlightedItem.marketType) &&
                        (highlightedItem.freshnessLabel === 'demo' ||
                          highlightedItem.freshnessLabel === 'unavailable' ||
                          (highlightedItem.storedBarCount ?? 0) === 0)
                          ? ''
                          : 'bull'
                      }`}
                      style={
                        isMultiAssetMarketType(highlightedItem.marketType) &&
                        (highlightedItem.freshnessLabel === 'demo' ||
                          highlightedItem.freshnessLabel === 'unavailable' ||
                          (highlightedItem.storedBarCount ?? 0) === 0)
                          ? { color: '#F59E0B' }
                          : undefined
                      }
                    >
                      {isMultiAssetMarketType(highlightedItem.marketType)
                        ? formatFreshnessBadge(highlightedItem.freshnessLabel)
                        : highlightedItem.status}
                    </span>
                  </div>
                  {highlightedItem.currency && (
                    <div className="sym-detail-kv">
                      <span>Currency</span>
                      <span className="mono">{highlightedItem.currency}</span>
                    </div>
                  )}
                  {highlightedItem.sessionLabel && (
                    <div className="sym-detail-kv">
                      <span>Session</span>
                      <span className="mono">{highlightedItem.sessionLabel}</span>
                    </div>
                  )}
                  {typeof highlightedItem.storedBarCount === 'number' && highlightedItem.storedBarCount > 0 && (
                    <div className="sym-detail-kv">
                      <span>Stored Bars</span>
                      <span className="mono">{highlightedItem.storedBarCount}</span>
                    </div>
                  )}
                </div>

                {(highlightedItem.marketType === 'usdm' || highlightedItem.marketType === 'coinm') && (
                  <div className="sym-detail-opts">
                    <label>
                      <span>Series Endpoint</span>
                      <select
                        value={seriesType}
                        onChange={(e) => setSeriesType(e.target.value as SeriesType)}
                      >
                        <option value="kline">Contract Klines</option>
                        <option value="continuous">Continuous Contract</option>
                      </select>
                    </label>
                    {seriesType === 'continuous' && (
                      <label>
                        <span>Contract Roll</span>
                        <select
                          value={contractType}
                          onChange={(e) => setContractType(e.target.value as ContinuousContractType)}
                        >
                          <option value="PERPETUAL">PERPETUAL</option>
                          <option value="CURRENT_QUARTER">CURRENT_QUARTER</option>
                          <option value="NEXT_QUARTER">NEXT_QUARTER</option>
                        </select>
                      </label>
                    )}
                  </div>
                )}

                <div className="sym-detail-actions">
                  <button
                    type="button"
                    className="sym-act-primary"
                    onClick={() => pickSymbol(highlightedItem)}
                  >
                    {newTabMode ? 'Open in New Tab' : 'Load Symbol'}
                  </button>
                  {!newTabMode && (
                    <button
                      type="button"
                      className="sym-act-secondary"
                      onClick={() => pickSymbol(highlightedItem, true)}
                    >
                      <Plus size={13} /> Open in New Tab
                    </button>
                  )}
                </div>
              </>
            ) : (
              <div className="sym-detail-empty">Select a symbol to inspect details.</div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
};
