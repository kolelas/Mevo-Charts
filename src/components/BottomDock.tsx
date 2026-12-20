import React, { useEffect, useMemo, useState } from 'react';
import { calcVolumeProfile } from '../engine/indicators';
import { fmtPx, MarketDataAdapter } from '../engine/marketData';
import { runQuantAnalysis } from '../engine/quant/agents';
import type { AlertItem, Bar, BottomTab, ChartConfig } from '../types/mevo';

interface CalendarEvent {
  title: string;
  country: string;
  dateIso: string;
  timestampMs: number;
  impact: string;
  forecast: string;
  previous: string;
}

interface FundingInfo {
  symbol: string;
  markPrice: number;
  indexPrice?: number;
  lastFundingRate: number;
  nextFundingTime: number;
}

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

  const [calEvents, setCalEvents] = useState<CalendarEvent[]>([]);
  const [calEventsStatus, setCalEventsStatus] = useState<number | null>(null);
  const [calFunding, setCalFunding] = useState<FundingInfo | null>(null);
  const [calFundingList, setCalFundingList] = useState<FundingInfo[]>([]);
  const [calUpdatedAt, setCalUpdatedAt] = useState<number | null>(null);
  const [calLoading, setCalLoading] = useState(false);
  const [calError, setCalError] = useState<string | null>(null);
  const [calImpact, setCalImpact] = useState<'ALL' | 'High' | 'Medium' | 'Low'>('ALL');

  // Live poll Binance L2 Order Book every 3s while Depth tab is open
  useEffect(() => {
    if (collapsed || !isBinanceLive || activeTab !== 'depth') return;
    let cancelled = false;
    const poll = () => {
      if (!cancelled) void adapter.refreshMicrostructure(effMarket, chart.symbol);
    };
    poll();
    const id = window.setInterval(poll, 3_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [adapter, effMarket, chart.symbol, isBinanceLive, activeTab, collapsed]);

  // Fetch live ForexFactory weekly calendar + Binance USD-M funding schedule when Calendar tab is open
  const fetchCalendar = async (force = false) => {
    setCalLoading(true);
    setCalError(null);
    try {
      const res = await fetch(`/api/calendar${force ? '?refresh=1' : ''}`);
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || `Calendar HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        updatedAt?: number;
        events?: CalendarEvent[];
        eventsStatus?: number | null;
        funding?: FundingInfo | null;
        fundingList?: FundingInfo[];
      };
      setCalEvents(Array.isArray(data.events) ? data.events : []);
      setCalEventsStatus(data.eventsStatus ?? null);
      setCalFunding(data.funding || null);
      setCalFundingList(Array.isArray(data.fundingList) ? data.fundingList : []);
      setCalUpdatedAt(data.updatedAt || Date.now());
    } catch (err) {
      setCalError(err instanceof Error ? err.message : 'Unable to reach live calendar feed.');
    } finally {
      setCalLoading(false);
    }
  };

  useEffect(() => {
    if (collapsed || activeTab !== 'calendar') return;
    if (calEvents.length > 0 && calUpdatedAt && Date.now() - calUpdatedAt < 300_000) return;
    void fetchCalendar(false);
  }, [collapsed, activeTab]);

  // Memoize Quant Analytics so hover/crosshair moves never stall UI while every live tick updates
  const analyticsBundle = useMemo(() => {
    if (!bars.length) return null;
    const vis = bars.slice(-Math.min(bars.length, chart.viewCount));
    const ret = ((vis[vis.length - 1].c - vis[0].c) / (vis[0].c || 1)) * 100;
    const report = runQuantAnalysis({ chart, bars, meta });
    const vp = calcVolumeProfile(vis, 24, 0.7);
    return { visLen: vis.length, ret, report, vp };
  }, [
    chart.symbol,
    chart.tf,
    chart.viewCount,
    chart.marketType,
    chart.seriesType,
    chart.contractType,
    bars.length,
    last?.t,
    last?.c,
    last?.v,
    meta.provider,
    meta.marketType,
  ]);

  const renderDepth = () => {
    const book = adapter.getOrderBook(chart.symbol, last, chart.marketType);
    if (!book) {
      return (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: 10 }}>
          <span className="muted">
            Order Book Delta &amp; Liquidity Heatmap:{' '}
            <span className="na-badge">{isBinanceLive ? 'SYNCING L2…' : 'DATA UNAVAILABLE'}</span> ({meta.provider}).
          </span>
          {isBinanceLive && (
            <button
              onClick={() => void adapter.refreshMicrostructure(effMarket, chart.symbol)}
              style={{ fontSize: 10, padding: '2px 8px' }}
            >
              ↻ Fetch L2
            </button>
          )}
        </div>
      );
    }
    const totBid = book.bids.reduce((s, x) => s + x.sz, 0);
    const totAsk = book.asks.reduce((s, x) => s + x.sz, 0);
    const delta = totBid - totAsk;
    const ratio = (totBid / (totBid + totAsk || 1)) * 100;
    const maxLevelSz = Math.max(...book.bids.map((x) => x.sz), ...book.asks.map((x) => x.sz), 1);

    return (
      <div style={{ display: 'grid', gridTemplateColumns: '235px 1fr', gap: 14, height: '100%', alignItems: 'center' }}>
        <div className="p-card" style={{ height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
          <div className="p-title">
            <span>Order Book Delta ({chart.symbol})</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <span
                className="na-badge"
                style={!book.isSimulated ? { color: 'var(--bull)', borderColor: 'rgba(46,196,182,.35)' } : undefined}
              >
                {book.isSimulated ? 'SIM' : 'LIVE L2'}
              </span>
              {!book.isSimulated && isBinanceLive && (
                <button
                  onClick={() => void adapter.refreshMicrostructure(effMarket, chart.symbol)}
                  title="Refresh live Binance order book"
                  style={{ fontSize: 9, padding: '0 4px' }}
                >
                  ↻
                </button>
              )}
            </div>
          </div>
          <div
            style={{ fontSize: 19, fontFamily: 'var(--font-mono)', fontWeight: 700 }}
            className={delta >= 0 ? 'bull' : 'bear'}
          >
            {delta >= 0 ? '+' : ''}
            {delta.toFixed(2)}
          </div>
          <div className="muted" style={{ fontSize: 10, margin: '3px 0 6px' }}>
            Bid: {totBid.toFixed(2)} · Ask: {totAsk.toFixed(2)}
            {book.timestamp ? ` · ${new Date(book.timestamp).toISOString().slice(11, 19)}` : ''}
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
            <span className="muted">L2 Levels 1–{Math.min(12, book.bids.length)} · Spread {book.spread}</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12,1fr)', gap: 2, height: 42, alignItems: 'end' }}>
            {book.bids
              .slice(0, 12)
              .reverse()
              .map((b, i) => {
                const pct = Math.min(100, (b.sz / maxLevelSz) * 100);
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
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12,1fr)', gap: 2, height: 42, alignItems: 'start' }}>
            {book.asks.slice(0, 12).map((a, i) => {
              const pct = Math.min(100, (a.sz / maxLevelSz) * 100);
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

  const renderAlerts = () => {
    const watchingCount = alerts.filter((a) => a.status === 'WATCHING').length;
    const triggeredCount = alerts.filter((a) => a.status === 'TRIGGERED').length;

    return (
      <>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 6,
            fontSize: 10,
          }}
        >
          <span className="muted mono">
            Live Evaluation Active · {watchingCount} watching · {triggeredCount} triggered
          </span>
          <button onClick={onCreateAlert} style={{ fontSize: 10, padding: '1px 8px', color: 'var(--brass-bright)' }}>
            + Create Alert
          </button>
        </div>
        {alerts.length ? (
          <table className="dt">
            <thead>
              <tr>
                <th>Time (UTC)</th>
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
        ) : (
          <div className="muted" style={{ padding: '14px 4px', fontSize: 11 }}>
            No active alerts. Click <strong>+ Alert</strong> to monitor live Price, RSI(14), or Session VWAP crossovers.
          </div>
        )}
      </>
    );
  };

  const renderAnalytics = () => {
    if (!analyticsBundle) {
      return <div className="muted">Quantitative analytics require active OHLC series ({meta.provider}).</div>;
    }
    const { visLen, ret, report, vp } = analyticsBundle;
    const { stats, structure: ms, tpoProfile, backtest, dataQuality } = report;
    const audit = dataQuality.integrityAudit;
    const ml = stats.mlClustering;
    const sweepReturns = backtest?.parameterSweep?.map((s) => s.oosReturnPct) || [];
    const volShort =
      audit?.volumeClass === 'ACTUAL_EXCHANGE_BASE'
        ? 'Base Vol'
        : audit?.volumeClass === 'ACTUAL_EXCHANGE_CONTRACT'
          ? 'Contract Vol'
          : audit?.volumeClass === 'SYNTHETIC_DEMO'
            ? 'Synthetic'
            : audit?.volumeClass || 'N/A';

    return (
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(7, minmax(150px, 1fr))',
          gap: 7,
          overflowX: 'auto',
          alignItems: 'stretch',
          height: '100%',
        }}
      >
        <div className="p-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div className="muted" style={{ fontSize: 9, textTransform: 'uppercase' }}>
            Return ({visLen} bars)
          </div>
          <div className={`mono ${ret >= 0 ? 'bull' : 'bear'}`} style={{ fontSize: 16, fontWeight: 700 }}>
            {ret >= 0 ? '+' : ''}
            {ret.toFixed(2)}%
          </div>
          <div className="muted mono" style={{ fontSize: 9 }}>
            p={stats.twoSidedPValue != null ? stats.twoSidedPValue.toFixed(3) : 'N/A'} · {bars.length.toLocaleString()} bars
          </div>
        </div>

        <div className="p-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div className="muted" style={{ fontSize: 9, textTransform: 'uppercase' }}>
            Session &amp; Integrity
          </div>
          <div className="mono" style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-primary)' }}>
            {audit?.latestSession?.primarySession.replace(/_/g, ' ') || 'N/A'}
          </div>
          <div className="muted mono" style={{ fontSize: 9 }}>
            Gaps: {audit?.totalMissingBars ?? 0} · {audit?.latestSession?.isNewYorkDst ? 'EDT' : 'EST'} · {volShort}
          </div>
        </div>

        <div className="p-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div className="muted" style={{ fontSize: 9, textTransform: 'uppercase' }}>
            Structure &amp; OLS R²
          </div>
          <div className="mono" style={{ fontSize: 11.5, fontWeight: 600 }}>
            {ms.regime.replace(/_/g, ' ')}
          </div>
          <div className="muted mono" style={{ fontSize: 9 }}>
            R²={stats.linearRSquared != null ? stats.linearRSquared.toFixed(3) : 'N/A'} · FVG:{ms.fvgs.length} OB:{ms.orderBlocks.length}
          </div>
        </div>

        <div className="p-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div className="muted" style={{ fontSize: 9, textTransform: 'uppercase' }}>
            Volume Profile (POC)
          </div>
          <div className="mono" style={{ fontSize: 13.5, fontWeight: 700, color: '#F59E0B' }}>
            {vp ? fmtPx(vp.poc, chart.symbol) : 'N/A'}
          </div>
          <div className="muted mono" style={{ fontSize: 9 }}>
            {vp ? `VA ${fmtPx(vp.val, chart.symbol)}–${fmtPx(vp.vah, chart.symbol)}` : 'N/A'}
          </div>
        </div>

        <div className="p-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div className="muted" style={{ fontSize: 9, textTransform: 'uppercase' }}>
            TPO &amp; AMT (UTC 30m)
          </div>
          <div className="mono" style={{ fontSize: 11, fontWeight: 700, color: '#38BDF8' }}>
            {tpoProfile ? tpoProfile.amtState.replace(/_/g, ' ') : 'N/A'}
          </div>
          <div className="muted mono" style={{ fontSize: 9 }}>
            {tpoProfile
              ? `IB ${fmtPx(tpoProfile.ibLow, chart.symbol)}–${fmtPx(tpoProfile.ibHigh, chart.symbol)} · ${tpoProfile.rangeExtension}`
              : 'Need ≤30m bars'}
          </div>
        </div>

        <div className="p-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div className="muted" style={{ fontSize: 9, textTransform: 'uppercase' }}>
            NBER Kernel &amp; Cluster
          </div>
          <div className="mono brass" style={{ fontSize: 11, fontWeight: 700 }}>
            {ml?.currentCluster.replace(/_/g, ' ') || stats.volatilityRegime}
          </div>
          <div className="muted mono" style={{ fontSize: 9 }}>
            Pat: {ml?.patterns.length ?? 0} · Brier:{' '}
            {ml?.directionalBrierScore != null ? ml.directionalBrierScore.toFixed(3) : 'N/A'}
          </div>
        </div>

        <div className="p-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div className="muted" style={{ fontSize: 9, textTransform: 'uppercase' }}>
            {backtest?.evaluationMode === 'walk-forward-optimization' ? 'WF Opt (IS→OOS)' : 'WF Eval (Fixed)'}
          </div>
          <div
            className={`mono ${backtest && backtest.outOfSample.totalReturnPct >= 0 ? 'bull' : 'bear'}`}
            style={{ fontSize: 13.5, fontWeight: 700 }}
          >
            {backtest
              ? `${backtest.outOfSample.totalReturnPct >= 0 ? '+' : ''}${backtest.outOfSample.totalReturnPct.toFixed(2)}% (${backtest.outOfSample.trades}t)`
              : 'Need ≥70 closed'}
          </div>
          <div className="muted mono" style={{ fontSize: 9 }}>
            {backtest && sweepReturns.length
              ? `Sweep ${Math.min(...sweepReturns).toFixed(1)}..${Math.max(...sweepReturns).toFixed(1)}% · Tr:${backtest.regimeComparison?.trendingExpansion.trades ?? 0}t`
              : `EWMA σ: ${stats.ewmaVolPct != null ? `${stats.ewmaVolPct.toFixed(2)}%` : 'N/A'}`}
          </div>
        </div>
      </div>
    );
  };

  const renderCalendar = () => {
    const nowMs = Date.now();
    const filtered = calEvents.filter((e) => calImpact === 'ALL' || e.impact === calImpact);
    const nextFundIn = calFunding ? Math.max(0, Math.floor((calFunding.nextFundingTime - nowMs) / 60_000)) : null;

    return (
      <>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            marginBottom: 6,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 10 }}>
            <span className="na-badge" style={{ color: 'var(--bull)', borderColor: 'rgba(46,196,182,.35)' }}>
              LIVE FEED
            </span>
            {calFunding && (
              <span className="mono muted">
                BTCUSDT Perp Funding:{' '}
                <strong className={calFunding.lastFundingRate >= 0 ? 'bull' : 'bear'}>
                  {(calFunding.lastFundingRate * 100).toFixed(4)}%
                </strong>{' '}
                (next in {Math.floor((nextFundIn || 0) / 60)}h {(nextFundIn || 0) % 60}m)
              </span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <select
              value={calImpact}
              onChange={(e) => setCalImpact(e.target.value as 'ALL' | 'High' | 'Medium' | 'Low')}
              style={{ fontSize: 9.5, padding: '1px 5px' }}
            >
              <option value="ALL">All Impact</option>
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>
            <button onClick={() => void fetchCalendar(true)} style={{ fontSize: 9.5, padding: '1px 6px' }}>
              {calLoading ? '…' : '↻'}
            </button>
          </div>
        </div>
        {calError ? (
          <div className="muted" style={{ fontSize: 11, padding: 8 }}>
            <span className="na-badge">DATA UNAVAILABLE</span> {calError}
          </div>
        ) : calLoading && !calEvents.length && !calFundingList.length ? (
          <div className="muted" style={{ fontSize: 11, padding: 8 }}>
            Loading live economic calendar &amp; Binance funding schedule…
          </div>
        ) : filtered.length > 0 ? (
          <table className="dt">
            <thead>
              <tr>
                <th>UTC Date/Time</th>
                <th>CCY</th>
                <th>Event</th>
                <th>Impact</th>
                <th className="r">Forecast</th>
                <th className="r">Previous</th>
                <th className="r">Status</th>
              </tr>
            </thead>
            <tbody>
              {filtered.slice(0, 40).map((e, i) => {
                const isPast = e.timestampMs < nowMs;
                const impactCls = e.impact === 'High' ? 'bear' : e.impact === 'Medium' ? 'brass' : 'muted';
                return (
                  <tr key={`${e.dateIso}:${e.country}:${i}`}>
                    <td className="muted">{e.dateIso.slice(5, 16).replace('T', ' ')}</td>
                    <td>
                      <strong>{e.country}</strong>
                    </td>
                    <td style={{ fontFamily: 'var(--font-sans)' }}>{e.title}</td>
                    <td className={impactCls}>{e.impact.toUpperCase()}</td>
                    <td className="r muted">{e.forecast}</td>
                    <td className="r muted">{e.previous}</td>
                    <td className={`r ${isPast ? 'muted' : 'bull'}`}>{isPast ? 'RELEASED' : 'UPCOMING'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : calFundingList.length > 0 ? (
          <>
            <div className="muted" style={{ fontSize: 9.5, marginBottom: 4 }}>
              {calEvents.length === 0
                ? `Macro feed ${calEventsStatus === 429 ? 'rate-limited (HTTP 429)' : 'temporarily unavailable'} — showing live Binance USD-M perpetual funding schedule:`
                : 'No matching macro events for selected filter — showing live Binance USD-M perpetual funding schedule:'}
            </div>
            <table className="dt">
              <thead>
                <tr>
                  <th>Contract</th>
                  <th className="r">Mark Price</th>
                  <th className="r">Index Price</th>
                  <th className="r">Funding Rate</th>
                  <th className="r">Next Settlement (UTC)</th>
                </tr>
              </thead>
              <tbody>
                {calFundingList.map((f) => (
                  <tr key={f.symbol}>
                    <td>
                      <strong>{f.symbol}</strong>
                    </td>
                    <td className="r">{fmtPx(f.markPrice, f.symbol)}</td>
                    <td className="r muted">{f.indexPrice != null ? fmtPx(f.indexPrice, f.symbol) : '—'}</td>
                    <td className={`r ${f.lastFundingRate >= 0 ? 'bull' : 'bear'}`}>
                      {(f.lastFundingRate * 100).toFixed(4)}%
                    </td>
                    <td className="r muted">{f.nextFundingTime ? new Date(f.nextFundingTime).toISOString().slice(11, 16) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        ) : (
          <div className="muted" style={{ textAlign: 'center', padding: 10 }}>
            No live calendar events or funding entries available.
          </div>
        )}
      </>
    );
  };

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
              ['alerts', `Indicator Alerts${alerts.length ? ` (${alerts.length})` : ''}`],
              ['analytics', 'Quant Analytics'],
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
