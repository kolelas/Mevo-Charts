import React from 'react';
import { fmtPx, MarketDataAdapter } from '../engine/marketData';
import type { AlertItem, Bar, BottomTab, ChartConfig } from '../types/mevo';

interface BottomDockProps {
  collapsed: boolean;
  height: number;
  activeTab: BottomTab;
  chart: ChartConfig;
  bars: Bar[];
  adapter: MarketDataAdapter;
  alerts: AlertItem[];
  onTabChange: (tab: BottomTab) => void;
  onCreateAlert: () => void;
  onDeleteAlert: (idx: number) => void;
}

export const BottomDock: React.FC<BottomDockProps> = ({
  collapsed,
  height,
  activeTab,
  chart,
  bars,
  adapter,
  alerts,
  onTabChange,
  onCreateAlert,
  onDeleteAlert,
}) => {
  const last = bars[bars.length - 1];
  const meta = adapter.getMeta(chart.symbol);

  const renderDepth = () => {
    const book = adapter.getOrderBook(chart.symbol, last);
    if (!book) {
      return (
        <div className="muted" style={{ padding: 10 }}>
          Order Book Delta &amp; Liquidity Heatmap: <span className="na-badge">DATA UNAVAILABLE</span> ({meta.provider}).
        </div>
      );
    }
    const totBid = book.bids.reduce((s, x) => s + x.sz, 0);
    const totAsk = book.asks.reduce((s, x) => s + x.sz, 0);
    const delta = totBid - totAsk;
    const ratio = (totBid / (totBid + totAsk || 1)) * 100;
    return (
      <div style={{ display: 'grid', gridTemplateColumns: '220px 1fr', gap: 14, height: '100%', alignItems: 'center' }}>
        <div className="p-card" style={{ height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
          <div className="p-title">
            <span>Order Book Delta ({chart.symbol})</span>
            <span className="na-badge">SIM</span>
          </div>
          <div style={{ fontSize: 20, fontFamily: 'var(--font-mono)', fontWeight: 700 }} className={delta >= 0 ? 'bull' : 'bear'}>
            {delta >= 0 ? '+' : ''}
            {delta.toFixed(2)}
          </div>
          <div className="muted" style={{ fontSize: 10, margin: '3px 0 6px' }}>
            Bid Depth: {totBid.toFixed(1)} · Ask Depth: {totAsk.toFixed(1)}
          </div>
          <div style={{ height: 8, background: '#1A202B', borderRadius: 2, overflow: 'hidden', display: 'flex' }}>
            <div style={{ width: `${ratio}%`, background: 'var(--bull)' }} />
            <div style={{ width: `${100 - ratio}%`, background: 'var(--bear)' }} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 9.5, fontFamily: 'var(--font-mono)', marginTop: 3 }}>
            <span className="bull">{ratio.toFixed(1)}% Bid</span>
            <span className="bear">{(100 - ratio).toFixed(1)}% Ask</span>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, height: '100%', justifyContent: 'center' }}>
          <div className="p-title" style={{ marginBottom: 2 }}>
            <span>Market Depth Heatmap · Resting Liquidity Bands</span>
            <span className="muted">L2 Levels 1–12</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12,1fr)', gap: 2, height: 44, alignItems: 'end' }}>
            {book.bids
              .slice()
              .reverse()
              .map((b, i) => {
                const pct = Math.min(100, (b.sz / 15) * 100);
                return (
                  <div
                    key={i}
                    title={`Bid ${fmtPx(b.px, chart.symbol)}: ${b.sz}`}
                    style={{
                      height: `${Math.max(12, pct)}%`,
                      background: `rgba(46,196,182,${0.2 + (pct / 100) * 0.65})`,
                      borderRadius: 1,
                    }}
                  />
                );
              })}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12,1fr)', gap: 2, height: 44, alignItems: 'start' }}>
            {book.asks.map((a, i) => {
              const pct = Math.min(100, (a.sz / 15) * 100);
              return (
                <div
                  key={i}
                  title={`Ask ${fmtPx(a.px, chart.symbol)}: ${a.sz}`}
                  style={{
                    height: `${Math.max(12, pct)}%`,
                    background: `rgba(224,90,90,${0.2 + (pct / 100) * 0.65})`,
                    borderRadius: 1,
                  }}
                />
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  const renderAlerts = () => (
    <table className="dt">
      <thead>
        <tr>
          <th>Time</th>
          <th>Symbol</th>
          <th>Condition</th>
          <th className="r">Threshold</th>
          <th>Status</th>
          <th>Note</th>
          <th className="r">Action</th>
        </tr>
      </thead>
      <tbody>
        {alerts.map((a, i) => (
          <tr key={a.id}>
            <td className="muted">{a.ts}</td>
            <td>
              <strong>{a.sym}</strong>
            </td>
            <td>{a.cond}</td>
            <td className="r">{a.val}</td>
            <td>
              <span
                className="na-badge"
                style={
                  a.status === 'TRIGGERED'
                    ? { color: 'var(--bull)', borderColor: 'rgba(46,196,182,.4)', background: 'var(--bull-soft)' }
                    : undefined
                }
              >
                {a.status}
              </span>
            </td>
            <td className="muted" style={{ fontFamily: 'var(--font-sans)' }}>
              {a.note}
            </td>
            <td className="r">
              <button onClick={() => onDeleteAlert(i)} style={{ padding: '1px 5px', color: 'var(--bear)' }}>
                ✕
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  const renderAnalytics = () => {
    if (!bars.length) {
      return <div className="muted">Analytics require active OHLC series ({meta.provider}).</div>;
    }
    const vis = bars.slice(-Math.min(bars.length, chart.viewCount));
    const ret = ((vis[vis.length - 1].c - vis[0].c) / (vis[0].c || 1)) * 100;
    const rets = vis.slice(1).map((b, i) => (b.c - vis[i].c) / (vis[i].c || 1));
    const mean = rets.reduce((s, r) => s + r, 0) / (rets.length || 1);
    const vol = Math.sqrt(rets.reduce((s, r) => s + Math.pow(r - mean, 2), 0) / (rets.length || 1)) * 100;
    const hi = Math.max(...vis.map((b) => b.h));
    const lo = Math.min(...vis.map((b) => b.l));
    const upBars = vis.filter((b) => b.c >= b.o).length;
    const totVol = vis.reduce((s, b) => s + b.v, 0);

    return (
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: 8 }}>
        <div className="p-card">
          <div className="muted" style={{ fontSize: 9.5, textTransform: 'uppercase' }}>
            Visible Return
          </div>
          <div className={`mono ${ret >= 0 ? 'bull' : 'bear'}`} style={{ fontSize: 16, fontWeight: 700 }}>
            {ret >= 0 ? '+' : ''}
            {ret.toFixed(2)}%
          </div>
        </div>
        <div className="p-card">
          <div className="muted" style={{ fontSize: 9.5, textTransform: 'uppercase' }}>
            Bar Volatility (σ)
          </div>
          <div className="mono brass" style={{ fontSize: 16, fontWeight: 700 }}>
            {vol.toFixed(2)}%
          </div>
        </div>
        <div className="p-card">
          <div className="muted" style={{ fontSize: 9.5, textTransform: 'uppercase' }}>
            Range High / Low
          </div>
          <div className="mono" style={{ fontSize: 12 }}>
            {fmtPx(hi, chart.symbol)} / {fmtPx(lo, chart.symbol)}
          </div>
        </div>
        <div className="p-card">
          <div className="muted" style={{ fontSize: 9.5, textTransform: 'uppercase' }}>
            Bullish Bars
          </div>
          <div className="mono" style={{ fontSize: 16, fontWeight: 700 }}>
            {((upBars / vis.length) * 100).toFixed(1)}%
          </div>
        </div>
        <div className="p-card">
          <div className="muted" style={{ fontSize: 9.5, textTransform: 'uppercase' }}>
            Cumulative Vol
          </div>
          <div className="mono" style={{ fontSize: 14 }}>
            {totVol.toLocaleString()}
          </div>
        </div>
      </div>
    );
  };

  const renderCalendar = () => (
    <>
      <div className="muted" style={{ fontSize: 10, marginBottom: 6 }}>
        Illustrative sample macro schedule placeholders (no live economic calendar API connected).
      </div>
      <table className="dt">
        <thead>
          <tr>
            <th>Time (UTC)</th>
            <th>Region</th>
            <th>Event</th>
            <th>Impact</th>
            <th className="r">Status</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>13:30</td>
            <td>US</td>
            <td style={{ fontFamily: 'var(--font-sans)' }}>CPI Inflation Release</td>
            <td className="bear">HIGH</td>
            <td className="r muted">SAMPLE</td>
          </tr>
          <tr>
            <td>19:00</td>
            <td>US</td>
            <td style={{ fontFamily: 'var(--font-sans)' }}>FOMC Policy Statement</td>
            <td className="bear">HIGH</td>
            <td className="r muted">SAMPLE</td>
          </tr>
          <tr>
            <td>08:00</td>
            <td>ZA</td>
            <td style={{ fontFamily: 'var(--font-sans)' }}>SARB Interest Rate Decision</td>
            <td className="brass">MED</td>
            <td className="r muted">SAMPLE</td>
          </tr>
        </tbody>
      </table>
    </>
  );

  return (
    <section
      className={`mevo-bottom-dock ${collapsed ? 'collapsed' : ''}`}
      style={{ height: collapsed ? 28 : height }}
    >
      <div className="dock-tabs">
        <div className="dock-tab-list">
          {(
            [
              ['depth', 'Order Book Delta & Heatmap'],
              ['alerts', 'Indicator Alerts'],
              ['analytics', 'Analytics'],
              ['calendar', 'Economic Calendar'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              className={`dock-tab ${activeTab === id ? 'active' : ''}`}
              onClick={() => onTabChange(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="tb-group">
          <span className="mono muted" style={{ fontSize: 9.5 }}>
            Adapter: {meta.status}
          </span>
          <button onClick={onCreateAlert} style={{ fontSize: 10, color: 'var(--brass-bright)' }}>
            + Alert
          </button>
        </div>
      </div>
      {!collapsed && (
        <div className="dock-body">
          {activeTab === 'depth' && renderDepth()}
          {activeTab === 'alerts' && renderAlerts()}
          {activeTab === 'analytics' && renderAnalytics()}
          {activeTab === 'calendar' && renderCalendar()}
        </div>
      )}
    </section>
  );
};
