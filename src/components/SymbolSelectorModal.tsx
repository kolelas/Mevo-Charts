import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MarketDataAdapter, registerSymbolPrecision } from '../engine/marketData';
import type { ContinuousContractType, MarketType, SeriesType, SymbolMetadata } from '../types/mevo';

interface SymbolSelectorModalProps {
  open: boolean;
  currentSymbol: string;
  currentMarket: MarketType;
  currentSeriesType: SeriesType;
  currentContractType: ContinuousContractType;
  adapter: MarketDataAdapter;
  onClose: () => void;
  onSelect: (selection: {
    symbol: string;
    pair: string;
    marketType: MarketType;
    seriesType: SeriesType;
    contractType: ContinuousContractType;
  }) => void;
}

export const SymbolSelectorModal: React.FC<SymbolSelectorModalProps> = ({
  open,
  currentSymbol,
  currentMarket,
  currentSeriesType,
  currentContractType,
  adapter,
  onClose,
  onSelect,
}) => {
  const [marketTab, setMarketTab] = useState<'spot' | 'usdm' | 'coinm' | 'synthetic'>(
    currentMarket === 'usdm' || currentMarket === 'coinm' || currentMarket === 'synthetic'
      ? currentMarket
      : 'spot'
  );
  const [query, setQuery] = useState('');
  const [contractFilter, setContractFilter] = useState<string>('ALL');
  const [seriesType, setSeriesType] = useState<SeriesType>(currentSeriesType || 'kline');
  const [contractType, setContractType] = useState<ContinuousContractType>(currentContractType || 'PERPETUAL');
  const [refreshing, setRefreshing] = useState(false);
  const [, setRev] = useState(0);

  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setTimeout(() => searchRef.current?.focus(), 40);
    if (marketTab === 'spot' || marketTab === 'usdm' || marketTab === 'coinm') {
      void adapter.loadSymbolCatalog(marketTab, false).then(() => setRev((r) => r + 1));
    }
  }, [open, marketTab, adapter]);

  const list = useMemo(() => {
    const raw = adapter.getSymbolCatalog(marketTab);
    const q = query.trim().toUpperCase();
    return raw
      .filter((s) => {
        if (contractFilter !== 'ALL' && s.contractType !== contractFilter) return false;
        if (!q) return true;
        return (
          s.symbol.includes(q) ||
          s.pair.includes(q) ||
          s.baseAsset.includes(q) ||
          s.quoteAsset.includes(q)
        );
      })
      .slice(0, 140);
  }, [adapter, marketTab, query, contractFilter]);

  if (!open) return null;

  const handleRefresh = async () => {
    if (marketTab === 'synthetic') return;
    setRefreshing(true);
    await adapter.loadSymbolCatalog(marketTab, true);
    setRefreshing(false);
    setRev((r) => r + 1);
  };

  const pickSymbol = (item: SymbolMetadata) => {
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
    });
    onClose();
  };

  return (
    /* biome-ignore lint/a11y/noStaticElementInteractions: modal backdrop dismisses dialog when clicking outside panel */
    <div
      role="presentation"
      className="modal-bg open"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal" style={{ maxWidth: 740, maxHeight: '82vh' }}>
        <div className="modal-hdr">
          <h3>Instrument &amp; Exchange Metadata Search</h3>
          <button type="button" onClick={onClose}>✕</button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {(
              [
                ['spot', 'Binance Spot'],
                ['usdm', 'USDⓈ-M Futures'],
                ['coinm', 'COIN-M Futures'],
                ['synthetic', 'Synthetic Demo'],
              ] as const
            ).map(([m, lbl]) => (
              <button type="button"
                key={m}
                className={marketTab === m ? 'active' : ''}
                onClick={() => {
                  setMarketTab(m);
                  setContractFilter('ALL');
                }}
              >
                {lbl}
              </button>
            ))}

            {marketTab !== 'synthetic' && (
              <button type="button" onClick={() => void handleRefresh()} style={{ marginLeft: 'auto' }}>
                {refreshing ? 'Refreshing…' : '↻ Sync ExchangeInfo'}
              </button>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search symbol, pair, base or quote asset (e.g. BTCUSDT, SOL, BTCUSD_PERP)…"
              style={{ flex: 1, minWidth: 220 }}
            />
            {(marketTab === 'usdm' || marketTab === 'coinm') && (
              <>
                <select
                  value={contractFilter}
                  onChange={(e) => setContractFilter(e.target.value)}
                  title="Contract Status Filter"
                >
                  <option value="ALL">All Contracts</option>
                  <option value="PERPETUAL">PERPETUAL</option>
                  <option value="CURRENT_QUARTER">CURRENT_QUARTER</option>
                  <option value="NEXT_QUARTER">NEXT_QUARTER</option>
                </select>
                <select
                  value={seriesType}
                  onChange={(e) => setSeriesType(e.target.value as SeriesType)}
                  title="Kline vs Continuous Futures Endpoint"
                >
                  <option value="kline">Contract Klines</option>
                  <option value="continuous">Continuous Contract</option>
                </select>
                {seriesType === 'continuous' && (
                  <select
                    value={contractType}
                    onChange={(e) => setContractType(e.target.value as ContinuousContractType)}
                    title="Continuous Contract Type"
                  >
                    <option value="PERPETUAL">PERPETUAL</option>
                    <option value="CURRENT_QUARTER">CURRENT_QUARTER</option>
                    <option value="NEXT_QUARTER">NEXT_QUARTER</option>
                  </select>
                )}
              </>
            )}
          </div>

          <div style={{ overflow: 'auto', maxHeight: '48vh', border: '1px solid var(--border)', borderRadius: 4 }}>
            <table className="dt">
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th>Pair / Assets</th>
                  <th>Market</th>
                  <th>Contract</th>
                  <th>Precision</th>
                  <th className="r">Status</th>
                </tr>
              </thead>
              <tbody>
                {list.map((s) => (
                  <tr
                    key={`${s.marketType}:${s.symbol}`}
                    className={s.symbol === currentSymbol && s.marketType === currentMarket ? 'sel' : ''}
                    onClick={() => pickSymbol(s)}
                    style={{ cursor: 'pointer' }}
                  >
                    <td>
                      <strong style={{ color: 'var(--text-primary)' }}>{s.symbol}</strong>
                    </td>
                    <td className="muted">
                      {s.baseAsset} / {s.quoteAsset}
                      {s.marginAsset ? ` (${s.marginAsset})` : ''}
                    </td>
                    <td>{s.exchange}</td>
                    <td>{s.contractType}</td>
                    <td>{s.pricePrecision} dp</td>
                    <td className="r bull">{s.status}</td>
                  </tr>
                ))}
                {!list.length && (
                  <tr>
                    <td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 14 }}>
                      No matching active symbols found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
