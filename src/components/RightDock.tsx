import React, { useEffect, useState } from 'react';
import { fmtPx, MarketDataAdapter } from '../engine/marketData';
import type { Bar, ChartConfig, PaperTrade, RightTab } from '../types/mevo';

function fmtCompactVol(v: number): string {
  if (!Number.isFinite(v)) return '—';
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return v.toLocaleString(undefined, { maximumFractionDigits: 1 });
}

interface RightDockProps {
  collapsed: boolean;
  width: number;
  activeTab: RightTab;
  chart: ChartConfig;
  bars: Bar[];
  adapter: MarketDataAdapter;
  paperTrades: PaperTrade[];
  journalNotes: string;
  onTabChange: (tab: RightTab) => void;
  onSelectSymbol: (sym: string) => void;
  onDeleteDrawing: (drawIdx: number) => void;
  onEditDrawingText: (drawIdx: number, newText: string) => void;
  onAddPaperTrade: (side: 'LONG' | 'SHORT', qty: number, note: string) => void;
  onClosePaperTrade: (idx: number) => void;
  onUpdateJournal: (text: string) => void;
}

export const RightDock: React.FC<RightDockProps> = ({
  collapsed,
  width,
  activeTab,
  chart,
  bars,
  adapter,
  paperTrades,
  journalNotes,
  onTabChange,
  onSelectSymbol,
  onDeleteDrawing,
  onEditDrawingText,
  onAddPaperTrade,
  onClosePaperTrade,
  onUpdateJournal,
}) => {
  const [scannerFilter, setScannerFilter] = useState<string>('ALL');
  const [scannerQuery, setScannerQuery] = useState<string>('');
  const [scannerSort, setScannerSort] = useState<{ col: 'symbol' | 'px' | 'chg' | 'vol'; dir: number }>({
    col: 'vol',
    dir: -1,
  });
  const [refreshingScan, setRefreshingScan] = useState(false);
  const [editingDrawIdx, setEditingDrawIdx] = useState<number | null>(null);
  const [editDrawText, setEditDrawText] = useState<string>('');
  const [simQty, setSimQty] = useState<string>('0.5');
  const [simNote, setSimNote] = useState<string>('');

  const last = bars[bars.length - 1];
  const meta = adapter.getMeta(
    chart.symbol,
    chart.tf,
    chart.marketType,
    chart.seriesType,
    chart.contractType,
    chart.pair
  );
  const effMarket = adapter.getEffectiveMarket(chart.marketType);
  const isBinanceLive = effMarket === 'spot' || effMarket === 'usdm' || effMarket === 'coinm';

  // Live poll ALL Binance symbol metadata + 24h tickers when Scan or Sim tab is visible
  useEffect(() => {
    if (collapsed || !isBinanceLive) return;
    if (activeTab !== 'scanner' && activeTab !== 'journal') return;
    let cancelled = false;
    const sync = async (force = false) => {
      if (cancelled) return;
      await Promise.all([
        adapter.loadSymbolCatalog(effMarket, false),
        adapter.loadTickers24h(effMarket, force),
      ]);
    };
    void sync(false);
    const id = window.setInterval(() => void sync(false), 8_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [adapter, effMarket, isBinanceLive, activeTab, collapsed]);

  // Live poll L2 Order Book & Recent AggTrades when Book tab is visible
  useEffect(() => {
    if (collapsed || !isBinanceLive || activeTab !== 'book') return;
    let cancelled = false;
    const pollBook = () => {
      if (!cancelled) void adapter.refreshMicrostructure(effMarket, chart.symbol);
    };
    pollBook();
    const id = window.setInterval(pollBook, 3_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [adapter, effMarket, chart.symbol, isBinanceLive, activeTab, collapsed]);

  const renderScanner = () => {
    const fullCatalog = adapter.getSymbolCatalog(effMarket);
    const tickersUpdatedAt = adapter.getTickersUpdatedAt(effMarket);

    let rows = fullCatalog.map((inst) => {
      const tk = isBinanceLive ? adapter.getTicker24h(effMarket, inst.symbol) : null;
      const loadedBars = adapter.getBars(inst.symbol, chart.tf, 60, effMarket);
      const lb = loadedBars[loadedBars.length - 1];
      const pb = loadedBars[loadedBars.length - 2];

      // Prefer live WS chart close for active symbol, otherwise live 24h ticker
      const px = inst.symbol === chart.symbol && lb ? lb.c : tk?.lastPrice ?? lb?.c ?? null;
      const chg =
        tk != null
          ? tk.priceChangePercent
          : lb && pb
            ? ((lb.c - pb.c) / (pb.c || 1)) * 100
            : null;
      // Display quote volume on Spot/USD-M for comparable ranking, base/contract vol fallback
      const sortVol = tk ? tk.quoteVolume ?? tk.baseVolume ?? tk.volume : lb?.v ?? null;
      const dispVol = tk ? (effMarket === 'coinm' ? tk.baseVolume ?? tk.volume : tk.quoteVolume ?? tk.volume) : lb?.v ?? null;
      return { ...inst, px, chg, vol: sortVol, dispVol, hasLiveTicker: Boolean(tk) };
    });

    if (scannerFilter !== 'ALL') {
      if (scannerFilter === 'DELIVERY') {
        rows = rows.filter((r) => r.contractType === 'CURRENT_QUARTER' || r.contractType === 'NEXT_QUARTER');
      } else {
        rows = rows.filter((r) => r.contractType === scannerFilter || r.quoteAsset === scannerFilter);
      }
    }
    if (scannerQuery.trim()) {
      const q = scannerQuery.trim().toLowerCase();
      rows = rows.filter(
        (r) =>
          r.symbol.toLowerCase().includes(q) ||
          r.name.toLowerCase().includes(q) ||
          r.baseAsset.toLowerCase().includes(q)
      );
    }

    rows.sort((a, b) => {
      const { col, dir } = scannerSort;
      if (col === 'symbol') return a.symbol.localeCompare(b.symbol) * dir;
      const av = a[col];
      const bv = b[col];
      if (av == null && bv == null) return a.symbol.localeCompare(b.symbol);
      if (av == null) return 1;
      if (bv == null) return -1;
      return (av - bv) * dir;
    });

    const totalMatched = rows.length;
    const displayRows = rows.slice(0, 200);

    const toggleSort = (col: 'symbol' | 'px' | 'chg' | 'vol') => {
      setScannerSort((prev) => ({
        col,
        dir: prev.col === col ? -prev.dir : col === 'symbol' ? 1 : -1,
      }));
    };

    const handleManualRefresh = async () => {
      if (!isBinanceLive || refreshingScan) return;
      setRefreshingScan(true);
      await Promise.all([
        adapter.loadSymbolCatalog(effMarket, true),
        adapter.loadTickers24h(effMarket, true),
      ]);
      setRefreshingScan(false);
    };

    return (
      <>
        <div className="p-title">
          <span>{effMarket === 'synthetic' ? 'Synthetic Scanner' : `Binance ${effMarket.toUpperCase()} Watchlist`}</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            {isBinanceLive && (
              <button
                onClick={() => void handleManualRefresh()}
                title="Refresh all exchange symbols & live 24h prices"
                style={{ fontSize: 9.5, padding: '0 5px' }}
              >
                {refreshingScan ? '…' : '↻'}
              </button>
            )}
            <span className="na-badge">
              {meta.status === 'OFFLINE' ? 'N/A' : effMarket === 'synthetic' ? 'SIM' : tickersUpdatedAt ? 'LIVE 24H' : 'SYNCING'}
            </span>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 5 }}>
          <input
            placeholder={`Search ${fullCatalog.length.toLocaleString()} symbols…`}
            value={scannerQuery}
            onChange={(e) => setScannerQuery(e.target.value)}
            style={{ flex: 1 }}
          />
          <select value={scannerFilter} onChange={(e) => setScannerFilter(e.target.value)}>
            <option value="ALL">All</option>
            <option value="USDT">USDT</option>
            <option value="USDC">USDC</option>
            <option value="FDUSD">FDUSD</option>
            <option value="BTC">BTC</option>
            <option value="ETH">ETH</option>
            <option value="PERPETUAL">PERP</option>
            <option value="DELIVERY">QTR</option>
            <option value="SPOT">SPOT</option>
          </select>
        </div>
        <div className="muted mono" style={{ fontSize: 9, display: 'flex', justifyContent: 'space-between', padding: '0 2px' }}>
          <span>
            Showing {displayRows.length} of {totalMatched.toLocaleString()} ({fullCatalog.length.toLocaleString()} loaded)
          </span>
          <span>{tickersUpdatedAt ? new Date(tickersUpdatedAt).toISOString().slice(11, 19) : '—'}</span>
        </div>
        <div style={{ overflow: 'auto', flex: 1 }}>
          <table className="dt">
            <thead>
              <tr>
                <th onClick={() => toggleSort('symbol')}>
                  Symbol{scannerSort.col === 'symbol' ? (scannerSort.dir > 0 ? ' ▲' : ' ▼') : ''}
                </th>
                <th onClick={() => toggleSort('px')} className="r">
                  Last{scannerSort.col === 'px' ? (scannerSort.dir > 0 ? ' ▲' : ' ▼') : ''}
                </th>
                <th onClick={() => toggleSort('chg')} className="r">
                  24h %{scannerSort.col === 'chg' ? (scannerSort.dir > 0 ? ' ▲' : ' ▼') : ''}
                </th>
                <th onClick={() => toggleSort('vol')} className="r">
                  {effMarket === 'coinm' ? 'Vol' : 'Q-Vol'}
                  {scannerSort.col === 'vol' ? (scannerSort.dir > 0 ? ' ▲' : ' ▼') : ''}
                </th>
              </tr>
            </thead>
            <tbody>
              {displayRows.map((r) => (
                <tr
                  key={`${r.marketType}:${r.symbol}`}
                  className={r.symbol === chart.symbol ? 'sel' : ''}
                  onClick={() => onSelectSymbol(r.symbol)}
                  style={{ cursor: 'pointer' }}
                >
                  <td>
                    <strong style={{ color: 'var(--text-primary)' }}>{r.symbol}</strong>
                    <div className="muted" style={{ fontSize: 9, fontFamily: 'var(--font-sans)' }}>
                      {r.contractType} · {r.exchange}
                    </div>
                  </td>
                  <td className="r">
                    {r.px != null ? fmtPx(r.px, r.symbol, r.pricePrecision) : <span className="muted">—</span>}
                  </td>
                  <td className={`r ${r.chg == null ? 'muted' : r.chg >= 0 ? 'bull' : 'bear'}`}>
                    {r.chg != null ? `${r.chg >= 0 ? '+' : ''}${r.chg.toFixed(2)}%` : '—'}
                  </td>
                  <td className="r muted">{r.dispVol != null ? fmtCompactVol(r.dispVol) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>
    );
  };

  const renderFootprint = () => {
    const fp = adapter.getFootprint(chart.symbol, last, chart.marketType);
    const recent20 = bars.slice(-20);
    const isVerifiedBar = Boolean(
      last &&
        (last.hasVerifiedTakerDelta === true ||
          (last.hasVerifiedTakerDelta !== false &&
            last.marketType !== 'synthetic' &&
            last.marketType !== 'csv' &&
            (last.takerBuyBaseVolume != null || last.takerBuyContractVolume != null)))
    );
    const isVerifiedCvd =
      recent20.length > 0 &&
      recent20.every(
        (b) =>
          b.hasVerifiedTakerDelta === true ||
          (b.hasVerifiedTakerDelta !== false &&
            b.marketType !== 'synthetic' &&
            b.marketType !== 'csv' &&
            (b.takerBuyBaseVolume != null || b.takerBuyContractVolume != null))
      );
    const cvd = isVerifiedCvd ? recent20.reduce((s, b) => s + (b.delta || 0), 0) : null;
    const provLabel = !last
      ? 'UNAVAILABLE'
      : isVerifiedBar
        ? last.deltaProvenance === 'EXCHANGE_TAKER_CONTRACT'
          ? 'CONTRACT TAKER'
          : last.deltaProvenance === 'IMPORTED_TAKER_BASE'
            ? 'IMPORTED TAKER'
            : meta.wsConnected
              ? 'WS LIVE'
              : 'REST KLINE'
        : last.deltaProvenance === 'SYNTHETIC'
          ? 'SYNTHETIC'
          : last.deltaProvenance === 'ESTIMATED'
            ? 'ESTIMATED'
            : 'UNAVAILABLE';
    if (!fp || !last) {
      const recent = bars.slice(-12);
      const maxAbsDelta = Math.max(...recent.map((b) => Math.abs(b.delta || 0)), 1e-9);
      const totalV = last ? last.v || last.buyVol + last.sellVol || 1 : 1;
      const buyPct = last && isVerifiedBar ? Math.max(0, Math.min(100, (last.buyVol / totalV) * 100)) : 50;
      return (
        <>
          <div className="p-card">
            <div className="p-title">
              <span>Live Taker Order Flow</span>
              <span
                className="na-badge"
                style={
                  isVerifiedBar
                    ? { color: 'var(--bull)', borderColor: 'rgba(46,196,182,.35)' }
                    : undefined
                }
              >
                {provLabel}
              </span>
            </div>
            {last && isVerifiedBar ? (
              <>
                <div className="kv-grid" style={{ marginBottom: 6 }}>
                  <div className="kv">
                    <span>Taker Buy</span>
                    <span className="bull">{last.buyVol.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                  </div>
                  <div className="kv">
                    <span>Derived Sell</span>
                    <span className="bear">{last.sellVol.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                  </div>
                  <div className="kv">
                    <span>Bar Taker Delta</span>
                    <span className={last.delta >= 0 ? 'bull' : 'bear'}>
                      {last.delta >= 0 ? '+' : ''}
                      {last.delta.toFixed(2)}
                    </span>
                  </div>
                  <div className="kv">
                    <span>20-Bar Taker CVD</span>
                    {cvd != null ? (
                      <span className={cvd >= 0 ? 'bull' : 'bear'}>
                        {cvd >= 0 ? '+' : ''}
                        {cvd.toFixed(2)}
                      </span>
                    ) : (
                      <span className="muted">UNAVAILABLE</span>
                    )}
                  </div>
                  <div className="kv">
                    <span>Trades</span>
                    <span>{last.numberOfTrades != null ? last.numberOfTrades.toLocaleString() : 'N/A'}</span>
                  </div>
                  <div className="kv">
                    <span>Buy Ratio</span>
                    <span className={buyPct >= 50 ? 'bull' : 'bear'}>{buyPct.toFixed(1)}%</span>
                  </div>
                </div>
                <div style={{ height: 6, background: '#1A202B', borderRadius: 2, overflow: 'hidden', display: 'flex' }}>
                  <div style={{ width: `${buyPct}%`, background: 'var(--bull)' }} />
                  <div style={{ width: `${100 - buyPct}%`, background: 'var(--bear)' }} />
                </div>
              </>
            ) : (
              <p className="muted" style={{ fontSize: 10.5, lineHeight: 1.45 }}>
                Verified taker-buy delta is <strong>{provLabel}</strong> for the active series ({meta.provider}).
                Missing or unverified taker volume is not synthesized into buy/sell flow.
              </p>
            )}
          </div>
          {isVerifiedCvd && recent.length > 0 && (
            <div className="p-card">
              <div className="p-title">
                <span>Recent {recent.length}-Bar Delta</span>
                <span className="muted mono">{chart.tf}</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                {recent
                  .slice()
                  .reverse()
                  .map((b) => {
                    const pct = Math.min(100, (Math.abs(b.delta || 0) / maxAbsDelta) * 100);
                    return (
                      <div
                        key={b.t}
                        style={{ display: 'grid', gridTemplateColumns: '48px 1fr 56px', alignItems: 'center', gap: 5, fontSize: 9.5 }}
                        className="mono"
                      >
                        <span className="muted">{new Date(b.t).toISOString().slice(11, 16)}</span>
                        <div style={{ height: 5, background: '#131926', borderRadius: 1, overflow: 'hidden' }}>
                          <div
                            style={{
                              width: `${Math.max(4, pct)}%`,
                              height: '100%',
                              background: b.delta >= 0 ? 'var(--bull)' : 'var(--bear)',
                            }}
                          />
                        </div>
                        <span className={`r ${b.delta >= 0 ? 'bull' : 'bear'}`}>
                          {b.delta >= 0 ? '+' : ''}
                          {fmtCompactVol(b.delta)}
                        </span>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}
          <div className="p-card">
            <div className="p-title">
              <span>Bid × Ask Footprint Clusters</span>
              <span className="na-badge">UNAVAILABLE</span>
            </div>
            <p className="muted" style={{ fontSize: 10.5, lineHeight: 1.45 }}>
              Tick-level price-bin bid×ask footprint histograms are not exposed by OHLCV klines ({meta.provider}) and are
              not fabricated. Real taker-buy delta requires Binance kline column 9/10 or explicit imported taker volume.
            </p>
          </div>
        </>
      );
    }

    const simCvd = cvd ?? recent20.reduce((s, b) => s + (b.delta || 0), 0);
    return (
      <div className="p-card">
        <div className="p-title">
          <span>Order Flow Volume Cluster</span>
          <span className="na-badge">SIM L2</span>
        </div>
        <div className="kv-grid" style={{ marginBottom: 6 }}>
          <div className="kv">
            <span>Sim Bar Delta</span>
            <span className={last.delta >= 0 ? 'bull' : 'bear'}>
              {last.delta >= 0 ? '+' : ''}
              {last.delta.toFixed(1)}
            </span>
          </div>
          <div className="kv">
            <span>20-Bar Sim CVD</span>
            <span className={simCvd >= 0 ? 'bull' : 'bear'}>
              {simCvd >= 0 ? '+' : ''}
              {simCvd.toFixed(1)}
            </span>
          </div>
        </div>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '68px 1fr 48px',
            fontSize: 9,
            color: 'var(--text-muted)',
            textTransform: 'uppercase',
            padding: '2px 3px',
            borderBottom: '1px solid var(--border)',
          }}
        >
          <span>Price</span>
          <span style={{ textAlign: 'center' }}>Bid × Ask</span>
          <span className="r">Delta</span>
        </div>
        {fp.map((lv, i) => (
          <div key={i} className="fp-row">
            <span className="muted">{fmtPx(lv.px, chart.symbol)}</span>
            <div className="fp-cluster">
              <span className={`fp-bid ${lv.imbSell ? 'fp-imb-sell' : ''}`}>{lv.bid}</span>
              <span className={`fp-ask ${lv.imbBuy ? 'fp-imb-buy' : ''}`}>{lv.ask}</span>
            </div>
            <span className={`r ${lv.delta >= 0 ? 'bull' : 'bear'}`}>
              {lv.delta >= 0 ? '+' : ''}
              {lv.delta}
            </span>
          </div>
        ))}
        <div className="muted" style={{ fontSize: 9.5, marginTop: 6 }}>
          Highlighted cells mark ≥2.4× bid/ask volume imbalances.
        </div>
      </div>
    );
  };

  const renderBook = () => {
    const book = adapter.getOrderBook(chart.symbol, last, chart.marketType);
    const tape = adapter.getTimeAndSales(chart.symbol, last, chart.marketType);
    if (!book || !tape) {
      return (
        <div className="p-card">
          <div className="p-title">
            <span>Order Book &amp; Time and Sales</span>
            {(effMarket === 'spot' || effMarket === 'usdm' || effMarket === 'coinm') && (
              <button
                onClick={() => void adapter.refreshMicrostructure(effMarket, chart.symbol)}
                style={{ fontSize: 9.5, padding: '1px 6px' }}
              >
                ↻ Fetch L2
              </button>
            )}
          </div>
          <p className="muted" style={{ fontSize: 11 }}>
            Market depth and tick tape are <span className="na-badge">DATA UNAVAILABLE</span> ({meta.provider}).
          </p>
        </div>
      );
    }
    const maxSz = Math.max(...book.bids.map((x) => x.sz), ...book.asks.map((x) => x.sz), 1);
    return (
      <>
        <div className="p-card">
          <div className="p-title">
            <span>DOM / Level 2 Ladder</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <span className="mono muted">Sprd {book.spread}</span>
              <span className="na-badge" style={!book.isSimulated ? { color: 'var(--bull)', borderColor: 'rgba(46,196,182,.35)' } : undefined}>
                {book.isSimulated ? 'SIM' : 'LIVE L2'}
              </span>
              {!book.isSimulated && isBinanceLive && (
                <button
                  onClick={() => void adapter.refreshMicrostructure(effMarket, chart.symbol)}
                  style={{ fontSize: 9, padding: '0 4px' }}
                  title="Refresh Binance Order Book"
                >
                  ↻
                </button>
              )}
            </div>
          </div>
          {book.asks
            .slice(0, 7)
            .reverse()
            .map((a, i) => (
              <div key={i} className="dom-row">
                <div />
                <div className="dom-px bear">{fmtPx(a.px, chart.symbol)}</div>
                <div className="dom-bar-wrap">
                  <div className="dom-bar-ask" style={{ width: `${(a.sz / maxSz) * 100}%` }} />
                  <div className="dom-val">{a.sz.toFixed(3)}</div>
                </div>
              </div>
            ))}
          <div
            style={{
              textAlign: 'center',
              padding: '3px 0',
              fontFamily: 'var(--font-mono)',
              fontWeight: 700,
              color: 'var(--brass-bright)',
              borderTop: '1px solid var(--border)',
              borderBottom: '1px solid var(--border)',
              margin: '2px 0',
            }}
          >
            {fmtPx(book.mid, chart.symbol)}
          </div>
          {book.bids.slice(0, 7).map((b, i) => (
            <div key={i} className="dom-row">
              <div className="dom-bar-wrap">
                <div className="dom-bar-bid" style={{ width: `${(b.sz / maxSz) * 100}%` }} />
                <div className="dom-val r">{b.sz.toFixed(3)}</div>
              </div>
              <div className="dom-px bull">{fmtPx(b.px, chart.symbol)}</div>
              <div />
            </div>
          ))}
        </div>
        <div className="p-card" style={{ flex: 1, overflow: 'auto' }}>
          <div className="p-title">
            <span>Time &amp; Sales Tape</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              {book.timestamp && (
                <span className="muted mono" style={{ fontSize: 9 }}>
                  {new Date(book.timestamp).toISOString().slice(11, 19)}
                </span>
              )}
              <span className="na-badge">{book.isSimulated ? 'SIM' : 'BINANCE AGG'}</span>
            </div>
          </div>
          <table className="dt">
            <thead>
              <tr>
                <th>Time</th>
                <th className="r">Price</th>
                <th className="r">Size</th>
                <th className="r">Side</th>
              </tr>
            </thead>
            <tbody>
              {tape.map((t, i) => (
                <tr key={i}>
                  <td className="muted">{new Date(t.ts).toISOString().slice(11, 19)}</td>
                  <td className="r">{fmtPx(t.px, chart.symbol)}</td>
                  <td className="r">{t.sz}</td>
                  <td className={`r ${t.side === 'BUY' ? 'bull' : 'bear'}`}>{t.side}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>
    );
  };

  const renderData = () => {
    const hb = chart.hoverBarIdx != null && bars[chart.hoverBarIdx] ? bars[chart.hoverBarIdx] : last;
    return (
      <>
        <div className="p-card">
          <div className="p-title">
            <span>Data Window (Normalized Kline)</span>
            <span className="mono">{chart.symbol}</span>
          </div>
          {hb ? (
            <div className="kv-grid">
              <div className="kv">
                <span>Open</span>
                <span>{fmtPx(hb.o, chart.symbol)}</span>
              </div>
              <div className="kv">
                <span>High</span>
                <span>{fmtPx(hb.h, chart.symbol)}</span>
              </div>
              <div className="kv">
                <span>Low</span>
                <span>{fmtPx(hb.l, chart.symbol)}</span>
              </div>
              <div className="kv">
                <span>Close</span>
                <span>{fmtPx(hb.c, chart.symbol)}</span>
              </div>
              <div className="kv">
                <span>{hb.contractVolume != null ? 'Contract Vol' : 'Base Vol'}</span>
                <span>{hb.v.toLocaleString(undefined, { maximumFractionDigits: 3 })}</span>
              </div>
              <div className="kv">
                <span>{hb.marketType === 'coinm' ? 'Base Asset Vol' : 'Quote Vol'}</span>
                <span>
                  {hb.marketType === 'coinm'
                    ? hb.baseAssetVolume != null
                      ? hb.baseAssetVolume.toLocaleString(undefined, { maximumFractionDigits: 3 })
                      : 'N/A'
                    : hb.quoteAssetVolume != null
                      ? hb.quoteAssetVolume.toLocaleString(undefined, { maximumFractionDigits: 2 })
                      : 'N/A'}
                </span>
              </div>
              <div className="kv">
                <span>Taker Buy Vol</span>
                <span>{hb.buyVol.toLocaleString(undefined, { maximumFractionDigits: 3 })}</span>
              </div>
              <div className="kv">
                <span>Taker Delta</span>
                <span className={hb.delta >= 0 ? 'bull' : 'bear'}>
                  {hb.delta >= 0 ? '+' : ''}
                  {hb.delta.toFixed(2)}
                </span>
              </div>
              <div className="kv">
                <span>Trades</span>
                <span>{hb.numberOfTrades != null ? hb.numberOfTrades.toLocaleString() : 'N/A'}</span>
              </div>
              <div className="kv">
                <span>State</span>
                <span>{hb.isClosed === false ? 'Forming' : hb.isResampled ? 'Resampled' : 'Closed'}</span>
              </div>
            </div>
          ) : (
            <span className="na-badge">N/A</span>
          )}
        </div>

        <div className="p-card">
          <div className="p-title">
            <span>Data Source Telemetry</span>
          </div>
          <div className="kv-grid" style={{ gridTemplateColumns: '1fr' }}>
            <div className="kv">
              <span>Provider</span>
              <span>{meta.provider}</span>
            </div>
            <div className="kv">
              <span>Exchange</span>
              <span>{meta.exchange}</span>
            </div>
            <div className="kv">
              <span>Status</span>
              <span className="brass">{meta.status}</span>
            </div>
            <div className="kv">
              <span>Volume Unit</span>
              <span>{meta.volumeUnit || 'N/A'}</span>
            </div>
            <div className="kv">
              <span>Layers</span>
              <span>{meta.layersLoaded?.join(', ') || 'None'}</span>
            </div>
            <div className="kv">
              <span>Precision</span>
              <span>{meta.dataPrecision || 'ms'}</span>
            </div>
          </div>
        </div>

        <div className="p-card">
          <div className="p-title">
            <span>Object Tree ({chart.drawings.length})</span>
          </div>
          {chart.drawings.length ? (
            chart.drawings.map((d, i) => (
              <div
                key={d.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '3px 0',
                  borderBottom: '1px solid rgba(31,38,48,.5)',
                  fontSize: 10.5,
                  gap: 4,
                }}
              >
                {editingDrawIdx === i ? (
                  <>
                    <input
                      value={editDrawText}
                      onChange={(e) => setEditDrawText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          onEditDrawingText(i, editDrawText.trim() || 'Note');
                          setEditingDrawIdx(null);
                        }
                      }}
                      style={{ flex: 1, padding: '2px 5px', fontSize: 10 }}
                      autoFocus
                    />
                    <button
                      className="active"
                      style={{ padding: '1px 6px', fontSize: 9.5 }}
                      onClick={() => {
                        onEditDrawingText(i, editDrawText.trim() || 'Note');
                        setEditingDrawIdx(null);
                      }}
                    >
                      Save
                    </button>
                  </>
                ) : (
                  <>
                    <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {d.tool === 'text' ? `“${d.text}”` : `${d.tool.toUpperCase()} @ ${fmtPx(d.p1, chart.symbol)}`}
                    </span>
                    <span style={{ display: 'flex', gap: 3 }}>
                      {d.tool === 'text' && (
                        <button
                          onClick={() => {
                            setEditingDrawIdx(i);
                            setEditDrawText(d.text || '');
                          }}
                          style={{ padding: '1px 4px' }}
                        >
                          ✎
                        </button>
                      )}
                      <button onClick={() => onDeleteDrawing(i)} style={{ padding: '1px 4px', color: 'var(--bear)' }}>
                        ✕
                      </button>
                    </span>
                  </>
                )}
              </div>
            ))
          ) : (
            <div className="muted" style={{ fontSize: 10.5 }}>
              No drawings on this chart.
            </div>
          )}
        </div>
      </>
    );
  };

  const renderJournal = () => (
    <>
      <div className="p-card">
        <div className="p-title">
          <span>Paper-Trading Simulation</span>
          <span className="na-badge">NO REAL FUNDS</span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5, marginBottom: 6 }}>
          <input type="number" step="any" value={simQty} onChange={(e) => setSimQty(e.target.value)} placeholder="Qty" />
          <input value={simNote} onChange={(e) => setSimNote(e.target.value)} placeholder="Trade thesis" />
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            onClick={() => onAddPaperTrade('LONG', Math.max(0.01, parseFloat(simQty) || 0.5), simNote)}
            style={{
              flex: 1,
              justifyContent: 'center',
              background: 'var(--bull-soft)',
              color: 'var(--bull)',
              border: '1px solid rgba(46,196,182,.4)',
            }}
          >
            Sim Long
          </button>
          <button
            onClick={() => onAddPaperTrade('SHORT', Math.max(0.01, parseFloat(simQty) || 0.5), simNote)}
            style={{
              flex: 1,
              justifyContent: 'center',
              background: 'var(--bear-soft)',
              color: 'var(--bear)',
              border: '1px solid rgba(224,90,90,.4)',
            }}
          >
            Sim Short
          </button>
        </div>
      </div>

      <div className="p-card">
        <div className="p-title">
          <span>Open Simulated Positions</span>
        </div>
        {paperTrades.length ? (
          paperTrades.map((t, i) => {
            const pNow =
              adapter.getBars(t.sym, chart.tf, 60, effMarket).slice(-1)[0]?.c ??
              adapter.getTicker24h(effMarket, t.sym)?.lastPrice ??
              t.entry;
            const pnl = (t.side === 'LONG' ? pNow - t.entry : t.entry - pNow) * t.qty;
            return (
              <div
                key={t.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '4px 0',
                  borderBottom: '1px solid rgba(31,38,48,.5)',
                  fontSize: 10.5,
                }}
              >
                <div>
                  <strong className={t.side === 'LONG' ? 'bull' : 'bear'}>{t.side}</strong> {t.qty} {t.sym}
                  <div className="muted" style={{ fontSize: 9 }}>
                    @{fmtPx(t.entry, t.sym)}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span className={`mono ${pnl >= 0 ? 'bull' : 'bear'}`}>
                    {pnl >= 0 ? '+' : ''}
                    {pnl.toFixed(2)}
                  </span>
                  <button onClick={() => onClosePaperTrade(i)} style={{ padding: '1px 4px', fontSize: 9 }}>
                    Close
                  </button>
                </div>
              </div>
            );
          })
        ) : (
          <div className="muted">No active simulated entries.</div>
        )}
      </div>

      <div className="p-card" style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
        <div className="p-title">
          <span>Research Journal</span>
        </div>
        <textarea
          value={journalNotes}
          onChange={(e) => onUpdateJournal(e.target.value)}
          style={{ flex: 1, minHeight: 90, resize: 'none', lineHeight: 1.45 }}
        />
      </div>
    </>
  );

  return (
    <aside className={`mevo-right-dock ${collapsed ? 'collapsed' : ''}`} style={{ width }}>
      <div className="right-tabs">
        {(
          [
            ['scanner', 'Scan', 'Exchange Symbol Scanner & Watchlist'],
            ['footprint', 'Flow', 'Order Flow & Taker Volume Delta'],
            ['book', 'Book', 'Live Order Book / DOM & Time and Sales'],
            ['data', 'Data', 'Normalized Kline Data Window & Object Tree'],
            ['journal', 'Sim', 'Paper Trading Simulation & Journal'],
          ] as const
        ).map(([id, label, title]) => (
          <button
            key={id}
            className={`r-tab ${activeTab === id ? 'active' : ''}`}
            onClick={() => onTabChange(id)}
            title={title}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="right-body">
        {activeTab === 'scanner' && renderScanner()}
        {activeTab === 'footprint' && renderFootprint()}
        {activeTab === 'book' && renderBook()}
        {activeTab === 'data' && renderData()}
        {activeTab === 'journal' && renderJournal()}
      </div>
    </aside>
  );
};
