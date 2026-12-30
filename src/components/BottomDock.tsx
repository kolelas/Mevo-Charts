import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, ChevronDown, ExternalLink, Monitor, Settings } from 'lucide-react';
import { calcVolumeProfile } from '../engine/indicators';
import { fmtPx, MarketDataAdapter } from '../engine/marketData';
import { computeOrderFlowAnalytics, DEFAULT_CVD_CONFIG } from '../engine/orderflow/cvdAndSignals';
import { groupPriceToTick, inferBaseTickSize } from '../engine/orderflow/footprint';
import { buildLiquidityHeatmapMatrix } from '../engine/orderflow/liquidityCapture';
import { runQuantAnalysis } from '../engine/quant/agents';
import type { AlertStatus, AlertTriggerEvent, InstitutionalAlert } from '../engine/alerts';
import { TF_MS } from '../engine/timeframes';
import { canvasFont } from '../engine/typography';
import type { AlertItem, Bar, BottomTab, ChartConfig, CvdConfig, MarketType, Timeframe } from '../types/mevo';
import { LazyModuleBoundary, lazyWithRetry as lazy } from './LazyModuleBoundary';

const AlertWorkspace = lazy(() =>
  import('./alerts/AlertWorkspace').then((m) => ({ default: m.AlertWorkspace }))
);
const CalendarWorkspace = lazy(() =>
  import('./calendar/CalendarWorkspace').then((m) => ({ default: m.CalendarWorkspace }))
);

interface BottomDockProps {
  collapsed: boolean;
  height: number;
  activeTab: BottomTab;
  chart: ChartConfig;
  bars: Bar[];
  adapter: MarketDataAdapter;
  alerts: AlertItem[];
  institutionalAlerts?: InstitutionalAlert[];
  alertHistory?: AlertTriggerEvent[];
  alertStorageError?: string | null;
  onTabChange: (tab: BottomTab) => void;
  onCreateAlert: () => void;
  onDeleteAlert: (idx: number) => void;
  onEditInstitutionalAlert?: (alert: InstitutionalAlert) => void;
  onDeleteInstitutionalAlerts?: (ids: string[]) => void;
  onBulkSetAlertStatus?: (ids: string[], status: AlertStatus) => void;
  onImportAlerts?: (incoming: InstitutionalAlert[], mode: 'merge' | 'overwrite') => void;
  onClearAlertHistory?: () => void;
  onJumpToAlertTarget?: (symbol: string, marketType: MarketType, timeframe: Timeframe) => void;
  onOpenNotificationPrefs?: () => void;
  onToast?: (msg: string) => void;
  onClose?: () => void;
  isUndocked?: boolean;
  onToggleUndock?: () => void;
  onPopoutToScreen?: () => void;
  onOpenSettings?: () => void;
}

export const BottomDock: React.FC<BottomDockProps> = ({
  collapsed,
  height,
  activeTab,
  chart,
  bars,
  adapter,
  alerts,
  institutionalAlerts,
  alertHistory = [],
  alertStorageError,
  onTabChange,
  onCreateAlert,
  onDeleteAlert,
  onEditInstitutionalAlert,
  onDeleteInstitutionalAlerts,
  onBulkSetAlertStatus,
  onImportAlerts,
  onClearAlertHistory,
  onJumpToAlertTarget,
  onOpenNotificationPrefs,
  onToast,
  onClose,
  isUndocked = false,
  onToggleUndock,
  onPopoutToScreen,
  onOpenSettings,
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

  const heatmapCanvasRef = useRef<HTMLCanvasElement>(null);
  const [hmTickMult, setHmTickMult] = useState<number>(5);
  const [hmIntensity, setHmIntensity] = useState<number>(80);
  const [cvdCfg, setCvdCfg] = useState<CvdConfig>(DEFAULT_CVD_CONFIG);

  // Fallback L2 snapshot polling only if WS diff-depth engine is not synchronized
  useEffect(() => {
    if (collapsed || !isBinanceLive || activeTab !== 'depth') return;
    let cancelled = false;
    const poll = () => {
      if (cancelled) return;
      const live = adapter.getLiveOrderBookState(chart.symbol, chart.marketType);
      if (!live || live.syncStatus === 'snapshot' || live.syncStatus === 'stale') {
        void adapter.refreshMicrostructure(effMarket, chart.symbol);
      }
    };
    poll();
    const id = window.setInterval(poll, 4_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [adapter, effMarket, chart.symbol, chart.marketType, isBinanceLive, activeTab, collapsed]);

  const quantInputsRef = useRef({ chart, bars, meta });
  quantInputsRef.current = { chart, bars, meta };

  // Memoize Quant Analytics so hover/crosshair moves never stall UI while every live tick updates
  const analyticsBundle = useMemo(() => {
    void chart.symbol;
    void chart.tf;
    void chart.viewCount;
    void chart.marketType;
    void chart.seriesType;
    void chart.contractType;
    void bars.length;
    void last?.t;
    void last?.c;
    void last?.v;
    void meta.provider;
    void meta.marketType;
    const { chart: curChart, bars: curBars, meta: curMeta } = quantInputsRef.current;
    if (!curBars.length) return null;
    const vis = curBars.slice(-Math.min(curBars.length, curChart.viewCount));
    const ret = ((vis[vis.length - 1].c - vis[0].c) / (vis[0].c || 1)) * 100;
    const report = runQuantAnalysis({ chart: curChart, bars: curBars, meta: curMeta });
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

  const symMeta = adapter.resolveSymbolMeta(chart.symbol, effMarket);
  const hmBaseTick = inferBaseTickSize(chart.symbol, symMeta?.pricePrecision, last?.c);
  const hmTickStep = Number((hmBaseTick * hmTickMult).toFixed(8));
  const liveBook = adapter.getLiveOrderBookState(chart.symbol, chart.marketType, hmTickStep, last);
  const capturedSlices = adapter.getCapturedLiquidityHistory(chart.symbol, chart.marketType);
  const captureCfg = adapter.getLiquidityStore().getConfig();
  const captureStatus = adapter.getHeatmapCaptureStatus(chart.symbol, chart.marketType);
  const liquidityDeltas = adapter.getLiquidityDeltas(chart.symbol, chart.marketType);

  const heatmapMatrix = buildLiquidityHeatmapMatrix({
    slices: capturedSlices,
    liveBook,
    tickStep: hmTickStep,
    maxCols: 96,
  });

  useEffect(() => {
    void height;
    void liveBook?.lastUpdateId;
    void capturedSlices.length;
    if (collapsed || activeTab !== 'depth') return;
    const canvas = heatmapCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(220, Math.floor(rect.width || 420));
    const h = Math.max(70, Math.floor(rect.height || 108));
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = document.documentElement.dataset.theme === 'legacy' ? '#070B14' : '#0B0C14';
    ctx.fillRect(0, 0, w, h);

    if (!heatmapMatrix || !heatmapMatrix.slices.length) {
      ctx.fillStyle = '#7C8598';
      ctx.font = canvasFont(400, 11, 'mono');
      ctx.textAlign = 'center';
      ctx.fillText(
        isBinanceLive
          ? 'Waiting for live L2 depth snapshots… Enable Record to capture IndexedDB history.'
          : 'Liquidity Heatmap unavailable on current feed.',
        w / 2,
        h / 2 + 3
      );
      return;
    }

    const { slices, minPrice, maxPrice, tickStep, maxIntensitySize, hasPreCaptureGap } = heatmapMatrix;
    const padRight = 64;
    const plotW = Math.max(80, w - padRight);
    const cols = slices.length;
    const colW = plotW / Math.max(1, cols);
    const spanPx = maxPrice - minPrice || tickStep || 1;
    const rowH = Math.max(2, Math.min(8, (h * tickStep) / spanPx));
    const intensityScale = Math.max(0.3, Math.min(1, hmIntensity / 100));
    const yOf = (p: number) => h - ((p - minPrice) / spanPx) * (h - 6) - 3;

    for (let cIdx = 0; cIdx < cols; cIdx++) {
      const s = slices[cIdx];
      const x = cIdx * colW;
      const cw = Math.max(2, Math.ceil(colW));

      for (const [rawP, q] of s.bids) {
        const gp = groupPriceToTick(rawP, tickStep);
        const y = yOf(gp);
        const alpha = Math.min(0.92, (0.12 + Math.pow(q / maxIntensitySize, 0.72) * 0.8) * intensityScale);
        ctx.fillStyle = `rgba(46, 196, 182, ${alpha})`;
        ctx.fillRect(x, y - rowH / 2, cw, rowH);
      }
      for (const [rawP, q] of s.asks) {
        const gp = groupPriceToTick(rawP, tickStep);
        const y = yOf(gp);
        const alpha = Math.min(0.92, (0.12 + Math.pow(q / maxIntensitySize, 0.72) * 0.8) * intensityScale);
        ctx.fillStyle = `rgba(224, 90, 90, ${alpha})`;
        ctx.fillRect(x, y - rowH / 2, cw, rowH);
      }
    }

    // Overlay mid-price trajectory across slices
    ctx.save();
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    slices.forEach((s, i) => {
      const x = i * colW + colW / 2;
      const y = yOf(s.mid);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Explicit pre-capture boundary line
    if (hasPreCaptureGap) {
      ctx.strokeStyle = 'rgba(226, 168, 86, 0.55)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(2, 0);
      ctx.lineTo(2, h);
      ctx.stroke();
      ctx.fillStyle = 'rgba(226, 168, 86, 0.85)';
      ctx.font = canvasFont(600, 9.5, 'mono');
      ctx.textAlign = 'left';
      ctx.fillText('← NO HISTORY BEFORE CAPTURE', 6, 11);
    }

    // Right price labels
    ctx.fillStyle = '#A9B2C3';
    ctx.font = canvasFont(500, 10, 'mono');
    ctx.textAlign = 'left';
    ctx.fillText(fmtPx(maxPrice, chart.symbol), plotW + 4, 10);
    ctx.fillText(fmtPx((maxPrice + minPrice) / 2, chart.symbol), plotW + 4, h / 2 + 3);
    ctx.fillText(fmtPx(minPrice, chart.symbol), plotW + 4, h - 4);
    ctx.restore();
  }, [collapsed, height, activeTab, heatmapMatrix, hmIntensity, chart.symbol, isBinanceLive, liveBook?.lastUpdateId, capturedSlices.length]);

  const renderDepth = () => {
    const trades = adapter.getTrades(chart.symbol, chart.marketType);
    const tradeQuality = adapter.getTradeDataQuality(chart.symbol, chart.marketType);
    const stepMs = TF_MS[chart.tf] || 3_600_000;
    const cvdAnalytics = computeOrderFlowAnalytics({
      bars,
      trades,
      config: cvdCfg,
      stepMs,
      marketType: effMarket,
      symbol: chart.symbol,
      baseQuality: tradeQuality,
    });

    const isRecoveredOnReload =
      captureStatus.sliceCount > 0 &&
      captureStatus.oldestTs != null &&
      captureStatus.startedAtMs != null &&
      captureStatus.oldestTs < captureStatus.startedAtMs - 5_000;

    if (!liveBook) {
      return (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: 10 }}>
          <span className="muted">
            Order Book Delta &amp; Liquidity Heatmap:{' '}
            <span className="na-badge">{isBinanceLive ? 'SYNCING L2 DIFF-DEPTH…' : 'DATA UNAVAILABLE'}</span> ({meta.provider}).
          </span>
          {isBinanceLive && (
            <button type="button"
              onClick={() => void adapter.triggerOrderBookResync(chart.symbol, chart.marketType)}
              style={{ fontSize: 11.5, padding: '2px 8px' }}
            >
              ↻ Sync L2
            </button>
          )}
        </div>
      );
    }

    const totalB = liveBook.bidDepthTotal;
    const totalA = liveBook.askDepthTotal;
    const delta = totalB - totalA;
    const ratio = (totalB / (totalB + totalA || 1)) * 100;

    return (
      <div style={{ display: 'grid', gridTemplateColumns: '250px 1fr 220px', gap: 10, height: '100%', minHeight: 0 }}>
        {/* Left: DOM Imbalance + Delta / CVD Strip */}
        <div className="p-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 5, overflowY: 'auto' }}>
          <div>
            <div className="p-title" style={{ marginBottom: 4 }}>
              <span>DOM &amp; CVD ({chart.symbol})</span>
              <span
                className="na-badge"
                style={
                  liveBook.syncStatus === 'synchronized'
                    ? { color: 'var(--bull)', borderColor: 'rgba(46,196,182,.35)' }
                    : undefined
                }
              >
                {liveBook.syncStatus.toUpperCase()}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 16, fontFamily: 'var(--font-mono)', fontWeight: 700 }} className={delta >= 0 ? 'bull' : 'bear'}>
                {delta >= 0 ? '+' : ''}
                {delta.toFixed(2)}
              </span>
              <span className="muted mono" style={{ fontSize: 11 }}>
                {liveBook.depthImbalancePct >= 0 ? '+' : ''}
                {liveBook.depthImbalancePct.toFixed(1)}% Imb
              </span>
            </div>
            <div style={{ height: 6, background: '#1A202B', borderRadius: 2, overflow: 'hidden', display: 'flex', margin: '4px 0 3px' }}>
              <div style={{ width: `${ratio}%`, background: 'var(--bull)' }} />
              <div style={{ width: `${100 - ratio}%`, background: 'var(--bear)' }} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }} className="mono muted">
              <span className="bull">{ratio.toFixed(1)}% Bid</span>
              <span className="bear">{(100 - ratio).toFixed(1)}% Ask</span>
            </div>
          </div>

          <div style={{ borderTop: '1px solid var(--border)', paddingTop: 5 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <span className="muted" style={{ fontSize: 11, textTransform: 'uppercase' }}>CVD Reset</span>
              <select
                value={cvdCfg.resetMode}
                onChange={(e) => setCvdCfg((c) => ({ ...c, resetMode: e.target.value as CvdConfig['resetMode'] }))}
                style={{ fontSize: 11, padding: '0 4px' }}
              >
                <option value="daily-utc">Daily UTC</option>
                <option value="exchange-session">Asia/LON/NY</option>
                <option value="custom-session">Custom UTC Hr</option>
                <option value="none">No Reset</option>
              </select>
            </div>
            <div className="kv-grid" style={{ fontSize: 11 }}>
              <div className="kv">
                <span>Bar Δ</span>
                <span className={cvdAnalytics.latestBarDelta != null && cvdAnalytics.latestBarDelta >= 0 ? 'bull' : 'bear'}>
                  {cvdAnalytics.latestBarDelta != null ? cvdAnalytics.latestBarDelta.toFixed(1) : 'N/A'}
                </span>
              </div>
              <div className="kv">
                <span>Ses CVD</span>
                <span className={cvdAnalytics.sessionCvd != null && cvdAnalytics.sessionCvd >= 0 ? 'bull' : 'bear'}>
                  {cvdAnalytics.sessionCvd != null ? cvdAnalytics.sessionCvd.toFixed(1) : 'N/A'}
                </span>
              </div>
              <div className="kv">
                <span>Daily CVD</span>
                <span className={cvdAnalytics.dailyCvd != null && cvdAnalytics.dailyCvd >= 0 ? 'bull' : 'bear'}>
                  {cvdAnalytics.dailyCvd != null ? cvdAnalytics.dailyCvd.toFixed(1) : 'N/A'}
                </span>
              </div>
              <div className="kv">
                <span>Anom / Div</span>
                <span>
                  {cvdAnalytics.anomalyIndices.length} / {cvdAnalytics.divergences.length}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Center: Live + Local IndexedDB Liquidity Heatmap */}
        <div className="p-card" style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <span style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Liquidity Heatmap
              </span>
              <button type="button"
                className={captureCfg.enabled ? 'active' : ''}
                onClick={() => (captureCfg.enabled ? adapter.stopLiquidityCapture() : adapter.startLiquidityCapture())}
                style={{ fontSize: 11, padding: '1px 6px' }}
                title="Record L2 depth slices locally in IndexedDB across browser reloads"
              >
                {captureCfg.enabled ? '● Recording' : '○ Record'}
              </button>
              <button type="button"
                onClick={() => void adapter.clearCapturedLiquidity(chart.symbol, chart.marketType)}
                style={{ fontSize: 11, padding: '1px 5px' }}
                title="Clear captured liquidity slices for active symbol"
              >
                Clear
              </button>
              <span className="na-badge" style={{ fontSize: 11.5 }}>
                {captureStatus.storageBackend === 'indexeddb' ? 'IDB' : 'MEM'} · {captureStatus.sliceCount}s ({(captureStatus.approxBytes / 1024).toFixed(1)}KB)
              </span>
              {isRecoveredOnReload && (
                <span className="na-badge" style={{ fontSize: 11, color: '#38BDF8', borderColor: 'rgba(56,189,248,.4)' }}>
                  RECOVERED ON RELOAD
                </span>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11 }}>
              <select
                value={captureCfg.retentionMinutes}
                onChange={(e) => adapter.setLiquidityCaptureConfig({ retentionMinutes: Number(e.target.value) })}
                title="Heatmap Local Retention Window"
              >
                <option value={15}>15m Keep</option>
                <option value={60}>60m Keep</option>
                <option value={240}>4h Keep</option>
              </select>
              <select value={hmTickMult} onChange={(e) => setHmTickMult(Number(e.target.value))} title="Tick Step">
                {[1, 5, 10, 25, 50].map((m) => (
                  <option key={m} value={m}>
                    {m}×Tick
                  </option>
                ))}
              </select>
              <input
                type="range"
                min={35}
                max={100}
                value={hmIntensity}
                onChange={(e) => setHmIntensity(Number(e.target.value))}
                style={{ width: 52 }}
                title={`Heatmap Intensity (${hmIntensity}%)`}
              />
            </div>
          </div>
          <div style={{ flex: 1, minHeight: 74, position: 'relative', borderRadius: 4, overflow: 'hidden', border: '1px solid var(--border)' }}>
            <canvas ref={heatmapCanvasRef} style={{ width: '100%', height: '100%', display: 'block' }} />
          </div>
        </div>

        {/* Right: Near-Mid Liquidity Additions / Cancellations Feed */}
        <div className="p-card" style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <div className="p-title" style={{ marginBottom: 4 }}>
            <span>Near-Mid Book Shifts</span>
            <span className="muted mono">{liquidityDeltas.length}</span>
          </div>
          {liquidityDeltas.length > 0 ? (
            <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 3 }}>
              {liquidityDeltas.slice(0, 10).map((ev) => (
                <div
                  key={`${ev.timestampMs}_${ev.side}_${ev.price}_${ev.deltaSize}`}
                  className="mono"
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '32px 1fr 48px',
                    gap: 4,
                    fontSize: 11,
                    borderBottom: '1px solid rgba(31,38,48,0.45)',
                    paddingBottom: 2,
                  }}
                >
                  <span className={ev.side === 'BID' ? 'bull' : 'bear'}>{ev.side}</span>
                  <span>
                    {fmtPx(ev.price, chart.symbol)} <span className="muted">{ev.action.slice(0, 4)}</span>
                  </span>
                  <span className={`r ${ev.deltaSize >= 0 ? 'bull' : 'bear'}`}>
                    {ev.deltaSize >= 0 ? '+' : ''}
                    {ev.deltaSize.toFixed(2)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="muted" style={{ fontSize: 11, lineHeight: 1.4 }}>
              {captureCfg.enabled
                ? 'Monitoring consecutive L2 snapshots for near-mid additions and cancellations…'
                : 'Enable Record to track local L2 additions, reductions, and cancellations near mid-price.'}
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderAlerts = () => {
    if (institutionalAlerts && onEditInstitutionalAlert && onDeleteInstitutionalAlerts && onBulkSetAlertStatus) {
      return (
        <LazyModuleBoundary label="Alert Workspace" fallbackMode="inline">
          <AlertWorkspace
            alerts={institutionalAlerts}
            history={alertHistory}
            storageError={alertStorageError}
            onCreateAlert={onCreateAlert}
            onEditAlert={onEditInstitutionalAlert}
            onDeleteAlerts={onDeleteInstitutionalAlerts}
            onBulkSetStatus={onBulkSetAlertStatus}
            onImportAlerts={onImportAlerts || (() => {})}
            onClearHistory={onClearAlertHistory || (() => {})}
            onJumpToTarget={onJumpToAlertTarget || (() => {})}
            onOpenNotificationPrefs={onOpenNotificationPrefs}
            onToast={onToast || (() => {})}
          />
        </LazyModuleBoundary>
      );
    }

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
            fontSize: 11,
          }}
        >
          <span className="muted mono">
            Live Evaluation Active · {watchingCount} watching · {triggeredCount} triggered
          </span>
          <button type="button" onClick={onCreateAlert} style={{ fontSize: 11, padding: '1px 8px', color: 'var(--brass-bright)' }}>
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
                    <button type="button" onClick={() => onDeleteAlert(i)} style={{ padding: '1px 5px', color: 'var(--bear)' }}>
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
          <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase' }}>
            Return ({visLen} bars)
          </div>
          <div className={`mono ${ret >= 0 ? 'bull' : 'bear'}`} style={{ fontSize: 16, fontWeight: 700 }}>
            {ret >= 0 ? '+' : ''}
            {ret.toFixed(2)}%
          </div>
          <div className="muted mono" style={{ fontSize: 11 }}>
            p={stats.twoSidedPValue != null ? stats.twoSidedPValue.toFixed(3) : 'N/A'} · {bars.length.toLocaleString()} bars
          </div>
        </div>

        <div className="p-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase' }}>
            Session &amp; Integrity
          </div>
          <div className="mono" style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-primary)' }}>
            {audit?.latestSession?.primarySession.replace(/_/g, ' ') || 'N/A'}
          </div>
          <div className="muted mono" style={{ fontSize: 11 }}>
            Gaps: {audit?.totalMissingBars ?? 0} · {audit?.latestSession?.isNewYorkDst ? 'EDT' : 'EST'} · {volShort}
          </div>
        </div>

        <div className="p-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase' }}>
            Structure &amp; OLS R²
          </div>
          <div className="mono" style={{ fontSize: 11.5, fontWeight: 600 }}>
            {ms.regime.replace(/_/g, ' ')}
          </div>
          <div className="muted mono" style={{ fontSize: 11 }}>
            R²={stats.linearRSquared != null ? stats.linearRSquared.toFixed(3) : 'N/A'} · FVG:{ms.fvgs.length} OB:{ms.orderBlocks.length}
          </div>
        </div>

        <div className="p-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase' }}>
            Volume Profile (POC)
          </div>
          <div className="mono" style={{ fontSize: 13.5, fontWeight: 700, color: '#F59E0B' }}>
            {vp ? fmtPx(vp.poc, chart.symbol) : 'N/A'}
          </div>
          <div className="muted mono" style={{ fontSize: 11 }}>
            {vp ? `VA ${fmtPx(vp.val, chart.symbol)}–${fmtPx(vp.vah, chart.symbol)}` : 'N/A'}
          </div>
        </div>

        <div className="p-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase' }}>
            TPO &amp; AMT (UTC 30m)
          </div>
          <div className="mono" style={{ fontSize: 11, fontWeight: 700, color: '#38BDF8' }}>
            {tpoProfile ? tpoProfile.amtState.replace(/_/g, ' ') : 'N/A'}
          </div>
          <div className="muted mono" style={{ fontSize: 11 }}>
            {tpoProfile
              ? `IB ${fmtPx(tpoProfile.ibLow, chart.symbol)}–${fmtPx(tpoProfile.ibHigh, chart.symbol)} · ${tpoProfile.rangeExtension}`
              : 'Need ≤30m bars'}
          </div>
        </div>

        <div className="p-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase' }}>
            NBER Kernel &amp; Cluster
          </div>
          <div className="mono brass" style={{ fontSize: 11, fontWeight: 700 }}>
            {ml?.currentCluster.replace(/_/g, ' ') || stats.volatilityRegime}
          </div>
          <div className="muted mono" style={{ fontSize: 11 }}>
            Pat: {ml?.patterns.length ?? 0} · Brier:{' '}
            {ml?.directionalBrierScore != null ? ml.directionalBrierScore.toFixed(3) : 'N/A'}
          </div>
        </div>

        <div className="p-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase' }}>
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
          <div className="muted mono" style={{ fontSize: 11 }}>
            {backtest && sweepReturns.length
              ? `Sweep ${Math.min(...sweepReturns).toFixed(1)}..${Math.max(...sweepReturns).toFixed(1)}% · Tr:${backtest.regimeComparison?.trendingExpansion.trades ?? 0}t`
              : `EWMA σ: ${stats.ewmaVolPct != null ? `${stats.ewmaVolPct.toFixed(2)}%` : 'N/A'}`}
          </div>
        </div>
      </div>
    );
  };

  const effectiveCollapsed = isUndocked ? false : collapsed;
  if (effectiveCollapsed) return null;

  return (
    <section
      className={`mevo-bottom-dock ${isUndocked ? 'is-undocked' : ''}`}
      style={
        isUndocked
          ? { height: '100%', width: '100%', border: 'none' }
          : { height }
      }
    >
      <div className="dock-tabs">
        <div className="dock-tab-list">
          {(
            [
              ['depth', 'Order Book Delta & Heatmap'],
              ['alerts', `Alerts (${institutionalAlerts ? institutionalAlerts.length : alerts.length})`],
              ['analytics', 'Quant Analytics'],
              ['calendar', 'Economic Calendar'],
            ] as const
          ).map(([id, label]) => (
            <button
              type="button"
              key={id}
              className={`dock-tab ${activeTab === id ? 'active' : ''}`}
              onClick={() => onTabChange(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="tb-group">
          <span className="mono muted" style={{ fontSize: 11 }}>
            Adapter: {meta.status}
          </span>
          <button type="button" onClick={onCreateAlert} style={{ fontSize: 11, color: 'var(--brass-bright)' }}>
            + Alert
          </button>
          {(onOpenSettings || onOpenNotificationPrefs) && (
            <button
              type="button"
              className="dock-action-btn"
              onClick={() => {
                if (activeTab === 'alerts' && onOpenNotificationPrefs) {
                  onOpenNotificationPrefs();
                } else if (onOpenSettings) {
                  onOpenSettings();
                } else {
                  onOpenNotificationPrefs?.();
                }
              }}
              title={activeTab === 'alerts' ? 'Alert & Notification Settings' : 'Panel & Dock Settings'}
              aria-label={activeTab === 'alerts' ? 'Alert & Notification Settings' : 'Panel & Dock Settings'}
            >
              <Settings size={12} />
            </button>
          )}
          {!isUndocked && onToggleUndock && (
            <button
              type="button"
              className="dock-action-btn"
              onClick={onToggleUndock}
              title="Undock Bottom Dock to floating window"
              aria-label="Undock Bottom Dock"
            >
              <ExternalLink size={12} />
            </button>
          )}
          {!isUndocked && onPopoutToScreen && (
            <button
              type="button"
              className="dock-action-btn"
              onClick={onPopoutToScreen}
              title="Pop out Bottom Dock to separate screen"
              aria-label="Pop out Bottom Dock"
            >
              <Monitor size={12} />
            </button>
          )}
          {isUndocked && onToggleUndock && (
            <button
              type="button"
              className="dock-action-btn"
              onClick={onToggleUndock}
              title="Dock back into terminal"
              aria-label="Dock Bottom Dock back"
            >
              <ArrowDownToLine size={12} />
            </button>
          )}
          {onClose && !effectiveCollapsed && !isUndocked && (
            <button
              type="button"
              className="dock-action-btn"
              onClick={onClose}
              title="Collapse Bottom Dock"
              aria-label="Collapse Bottom Dock"
            >
              <ChevronDown size={13} />
            </button>
          )}
        </div>
      </div>
      {!effectiveCollapsed && (
        <div className="dock-body">
          {activeTab === 'depth' && renderDepth()}
          {activeTab === 'alerts' && renderAlerts()}
          {activeTab === 'analytics' && renderAnalytics()}
          {activeTab === 'calendar' && (
            <div style={{ height: '100%', width: '100%', overflow: 'hidden' }}>
              <LazyModuleBoundary label="Economic Calendar" fallbackMode="inline">
                <CalendarWorkspace activeSymbol={chart.symbol} />
              </LazyModuleBoundary>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
