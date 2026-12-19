import React, { useState } from 'react';
import { fmtPx, INSTRUMENTS, MarketDataAdapter } from '../engine/marketData';
import type { Bar, ChartConfig, PaperTrade, RightTab } from '../types/mevo';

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
    col: 'symbol',
    dir: 1,
  });
  const [editingDrawIdx, setEditingDrawIdx] = useState<number | null>(null);
  const [editDrawText, setEditDrawText] = useState<string>('');
  const [simQty, setSimQty] = useState<string>('0.5');
  const [simNote, setSimNote] = useState<string>('');

  const last = bars[bars.length - 1];
  const meta = adapter.getMeta(chart.symbol);

  const renderScanner = () => {
    let rows = INSTRUMENTS.map((inst) => {
      const b = adapter.getBars(inst.symbol, '1D', 30);
      const lb = b[b.length - 1];
      const pb = b[b.length - 2];
      const chg = lb && pb ? ((lb.c - pb.c) / pb.c) * 100 : null;
      return { ...inst, px: lb?.c ?? null, chg, vol: lb?.v ?? null };
    });
    if (scannerFilter !== 'ALL') rows = rows.filter((r) => r.assetClass === scannerFilter);
    if (scannerQuery) {
      const q = scannerQuery.toLowerCase();
      rows = rows.filter((r) => r.symbol.toLowerCase().includes(q) || r.name.toLowerCase().includes(q));
    }
    rows.sort((a, b) => {
      const { col, dir } = scannerSort;
      if (col === 'symbol') return a.symbol.localeCompare(b.symbol) * dir;
      return ((a[col] ?? -999999) - (b[col] ?? -999999)) * dir;
    });

    const toggleSort = (col: 'symbol' | 'px' | 'chg' | 'vol') => {
      setScannerSort((prev) => ({ col, dir: prev.col === col ? -prev.dir : 1 }));
    };

    return (
      <>
        <div className="p-title">
          <span>Multi-Asset Scanner</span>
          <span className="na-badge">{meta.status === 'OFFLINE' ? 'N/A' : 'SIM'}</span>
        </div>
        <div style={{ display: 'flex', gap: 5 }}>
          <input
            placeholder="Filter ticker…"
            value={scannerQuery}
            onChange={(e) => setScannerQuery(e.target.value)}
            style={{ flex: 1 }}
          />
          <select value={scannerFilter} onChange={(e) => setScannerFilter(e.target.value)}>
            <option value="ALL">All</option>
            <option value="Crypto">Crypto</option>
            <option value="FX">FX</option>
            <option value="Commodities">Metal</option>
            <option value="Indices">Index</option>
            <option value="Equities">Equity</option>
          </select>
        </div>
        <div style={{ overflow: 'auto', flex: 1 }}>
          <table className="dt">
            <thead>
              <tr>
                <th onClick={() => toggleSort('symbol')}>Symbol</th>
                <th onClick={() => toggleSort('px')} className="r">
                  Last
                </th>
                <th onClick={() => toggleSort('chg')} className="r">
                  Chg %
                </th>
                <th onClick={() => toggleSort('vol')} className="r">
                  Vol
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.symbol}
                  className={r.symbol === chart.symbol ? 'sel' : ''}
                  onClick={() => onSelectSymbol(r.symbol)}
                  style={{ cursor: 'pointer' }}
                >
                  <td>
                    <strong style={{ color: 'var(--text-primary)' }}>{r.symbol}</strong>
                    <div className="muted" style={{ fontSize: 9, fontFamily: 'var(--font-sans)' }}>
                      {r.assetClass}
                    </div>
                  </td>
                  <td className="r">
                    {r.px != null ? fmtPx(r.px, r.symbol) : <span className="muted">N/A</span>}
                  </td>
                  <td className={`r ${r.chg == null ? 'muted' : r.chg >= 0 ? 'bull' : 'bear'}`}>
                    {r.chg != null ? `${r.chg >= 0 ? '+' : ''}${r.chg.toFixed(2)}%` : 'N/A'}
                  </td>
                  <td className="r muted">{r.vol != null ? r.vol.toLocaleString() : 'N/A'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>
    );
  };

  const renderFootprint = () => {
    const fp = adapter.getFootprint(chart.symbol, last);
    if (!fp || !last) {
      return (
        <div className="p-card">
          <div className="p-title">Order Flow Volume Cluster</div>
          <p className="muted" style={{ fontSize: 11, lineHeight: 1.5 }}>
            Footprint / bid×ask cluster data is <span className="na-badge">UNAVAILABLE</span> from the current data source (
            {meta.provider}). No fabricated zeros are displayed.
          </p>
        </div>
      );
    }
    const cvd = bars.slice(-20).reduce((s, b) => s + (b.delta || 0), 0);
    return (
      <div className="p-card">
        <div className="p-title">
          <span>Order Flow Volume Cluster</span>
          <span className="na-badge">SIM L2</span>
        </div>
        <div className="kv-grid" style={{ marginBottom: 6 }}>
          <div className="kv">
            <span>Bar Delta</span>
            <span className={last.delta >= 0 ? 'bull' : 'bear'}>
              {last.delta >= 0 ? '+' : ''}
              {last.delta}
            </span>
          </div>
          <div className="kv">
            <span>20-Bar CVD</span>
            <span className={cvd >= 0 ? 'bull' : 'bear'}>
              {cvd >= 0 ? '+' : ''}
              {cvd}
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
    const book = adapter.getOrderBook(chart.symbol, last);
    const tape = adapter.getTimeAndSales(chart.symbol, last);
    if (!book || !tape) {
      return (
        <div className="p-card">
          <div className="p-title">Order Book &amp; Time and Sales</div>
          <p className="muted" style={{ fontSize: 11 }}>
            Market depth and tick tape are <span className="na-badge">UNAVAILABLE</span> ({meta.provider}).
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
            <span className="mono muted">Sprd {book.spread}</span>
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
                  <div className="dom-val">{a.sz.toFixed(2)}</div>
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
                <div className="dom-val r">{b.sz.toFixed(2)}</div>
              </div>
              <div className="dom-px bull">{fmtPx(b.px, chart.symbol)}</div>
              <div />
            </div>
          ))}
        </div>
        <div className="p-card" style={{ flex: 1, overflow: 'auto' }}>
          <div className="p-title">
            <span>Time &amp; Sales Tape</span>
            <span className="na-badge">SIM</span>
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
            <span>Data Window</span>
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
                <span>Volume</span>
                <span>{hb.v.toLocaleString()}</span>
              </div>
              <div className="kv">
                <span>Delta</span>
                <span className={hb.delta >= 0 ? 'bull' : 'bear'}>
                  {hb.delta >= 0 ? '+' : ''}
                  {hb.delta}
                </span>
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
              <span>Resolution</span>
              <span>{meta.resolution}</span>
            </div>
            <div className="kv">
              <span>L2 / Footprint</span>
              <span>{meta.hasL2 ? 'Available (Sim)' : 'Unavailable'}</span>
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
            const pNow = adapter.getBars(t.sym, '1h', 30).slice(-1)[0]?.c || t.entry;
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
            ['scanner', 'Scan', 'Multi-Asset Scanner & Watchlist'],
            ['footprint', 'Flow', 'Order Flow Volume Cluster (Footprint)'],
            ['book', 'Book', 'Order Book / DOM & Time and Sales'],
            ['data', 'Data', 'Data Window & Object Tree'],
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
