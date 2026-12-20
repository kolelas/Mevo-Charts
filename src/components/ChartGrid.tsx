import React, { useEffect, useRef, useState } from 'react';
import { renderChartCanvas, type IndicatorBadge } from '../engine/chartRenderer';
import { fmtPx, MarketDataAdapter, seriesKeyOf } from '../engine/marketData';
import { CUSTOM_RESAMPLED_TIMEFRAMES } from '../engine/timeframes';
import type { Bar, ChartConfig, DrawingObject, DrawingTool, LayoutCount, SyncState } from '../types/mevo';

interface ChartCellProps {
  chart: ChartConfig;
  idx: number;
  focused: boolean;
  totalVisible: number;
  bars: Bar[];
  adapter: MarketDataAdapter;
  tool: DrawingTool;
  showDrawings: boolean;
  showVP: boolean;
  showSessions: boolean;
  sync: SyncState;
  sharedCrosshair: { ratio: number } | null;
  renderNonce: number;
  registerCanvas: (chartId: string, canvas: HTMLCanvasElement | null) => void;
  onFocus: (idx: number) => void;
  onOpenIndicators: (idx: number) => void;
  onDuplicate: (idx: number) => void;
  onClose: (idx: number) => void;
  onHoverBarChange: (idx: number, barIdx: number | null, hoverY: number | null) => void;
  onSharedCrosshair: (val: { ratio: number } | null) => void;
  onPanZoom: (idx: number, updates: Partial<ChartConfig>, applySyncRange?: boolean) => void;
  onAddDrawing: (idx: number, d: DrawingObject, resetTool: boolean) => void;
  onRequestMoreHistory: (idx: number) => void;
}

const ChartCell: React.FC<ChartCellProps> = ({
  chart,
  idx,
  focused,
  totalVisible,
  bars,
  adapter,
  tool,
  showDrawings,
  showVP,
  showSessions,
  sync,
  sharedCrosshair,
  renderNonce,
  registerCanvas,
  onFocus,
  onOpenIndicators,
  onDuplicate,
  onClose,
  onHoverBarChange,
  onSharedCrosshair,
  onPanZoom,
  onAddDrawing,
  onRequestMoreHistory,
}) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const panState = useRef<{ active: boolean; startX: number; startOff: number }>({
    active: false,
    startX: 0,
    startOff: 0,
  });
  const lastHistoryTriggerRef = useRef<number>(0);
  const tempDrawRef = useRef<DrawingObject | null>(null);
  const [ohlcBar, setOhlcBar] = useState<Bar | null>(null);
  const [badges, setBadges] = useState<IndicatorBadge[]>([]);
  const lastUiSigRef = useRef<string>('');
  const drawNowRef = useRef<() => void>(() => {});

  useEffect(() => {
    registerCanvas(chart.id, canvasRef.current);
    return () => registerCanvas(chart.id, null);
  }, [chart.id, registerCanvas]);

  const drawNow = () => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const chartWithTemp: ChartConfig = { ...chart, tempDraw: tempDrawRef.current };
    const res = renderChartCanvas(canvas, wrap, chartWithTemp, bars, adapter, {
      showDrawings,
      showVP,
      showSessions,
      sync,
      sharedCrosshair,
    });
    chart.geom = chartWithTemp.geom;

    const ob = res.ohlcBar;
    const sig = `${ob ? `${ob.t}|${ob.o}|${ob.h}|${ob.l}|${ob.c}|${ob.v}|${ob.isClosed}` : 'null'}::${res.badges
      .map((b) => `${b.name}:${b.val}:${b.color}`)
      .join('|')}`;
    if (sig !== lastUiSigRef.current) {
      lastUiSigRef.current = sig;
      setOhlcBar(ob);
      setBadges(res.badges);
    }
  };
  drawNowRef.current = drawNow;

  useEffect(() => {
    drawNowRef.current();
  }, [chart, bars, adapter, showDrawings, showVP, showSessions, sync, sharedCrosshair, renderNonce]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const ro = new ResizeObserver(() => drawNowRef.current());
    ro.observe(wrap);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const onWinMouseUp = () => {
      if (tempDrawRef.current) {
        const finalized = tempDrawRef.current;
        tempDrawRef.current = null;
        onAddDrawing(idx, finalized, false);
      }
      panState.current.active = false;
    };
    window.addEventListener('mouseup', onWinMouseUp);
    return () => window.removeEventListener('mouseup', onWinMouseUp);
  }, [idx, onAddDrawing]);

  const maybeTriggerLeftBackfill = (nextStartIdx: number) => {
    if (nextStartIdx <= 20 && bars.length > 0 && Date.now() - lastHistoryTriggerRef.current > 1200) {
      lastHistoryTriggerRef.current = Date.now();
      onRequestMoreHistory(idx);
    }
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    onFocus(idx);
    const g = chart.geom;
    const canvas = canvasRef.current;
    if (!g || !canvas) return;
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const barIdx = g.startIdx + Math.max(0, Math.min(g.sliceLen - 1, Math.floor(x / g.stepX)));
    const price = g.pxToY(y);

    if (tool === 'cursor') {
      panState.current = { active: true, startX: x, startOff: chart.offset };
    } else if (tool === 'hline' || tool === 'vline') {
      onAddDrawing(idx, { id: Date.now(), tool, i1: barIdx, p1: price, i2: barIdx, p2: price, color: '#2563EB' }, true);
    } else if (tool === 'text') {
      onAddDrawing(
        idx,
        { id: Date.now(), tool: 'text', i1: barIdx, p1: price, i2: barIdx, p2: price, text: `Note @ ${fmtPx(price, chart.symbol)}` },
        true
      );
    } else {
      tempDrawRef.current = { id: Date.now(), tool, i1: barIdx, p1: price, i2: barIdx, p2: price, color: '#2563EB' };
      drawNow();
    }
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const g = chart.geom;
    const canvas = canvasRef.current;
    if (!g || !canvas) return;
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const local = Math.max(0, Math.min(g.sliceLen - 1, Math.floor(x / g.stepX)));
    const barIdx = g.startIdx + local;

    onHoverBarChange(idx, barIdx, y);
    if (sync.crosshair) {
      onSharedCrosshair({ ratio: local / Math.max(1, g.sliceLen - 1) });
    }

    if (panState.current.active) {
      const dx = x - panState.current.startX;
      const barShift = Math.round(dx / g.stepX);
      const maxOff = Math.max(0, bars.length - 15);
      const nextOff = Math.max(0, Math.min(maxOff, panState.current.startOff + barShift));
      if (nextOff !== chart.offset) {
        onPanZoom(idx, { offset: nextOff }, sync.range);
        const projectedStart = Math.max(0, bars.length - nextOff - chart.viewCount);
        maybeTriggerLeftBackfill(projectedStart);
      }
    }

    if (tempDrawRef.current) {
      tempDrawRef.current = {
        ...tempDrawRef.current,
        i2: barIdx,
        p2: g.pxToY(y),
      };
      drawNow();
    }
  };

  const handleMouseLeave = () => {
    onHoverBarChange(idx, null, null);
    if (sync.crosshair) onSharedCrosshair(null);
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const g = chart.geom;
    if (!canvas) return;
    const r = canvas.getBoundingClientRect();
    const mx = e.clientX - r.left;
    if (g && mx > g.plotW) {
      const nextMult = Math.max(0.3, Math.min(4.0, (chart.scaleMult || 1) * (e.deltaY > 0 ? 1.12 : 0.89)));
      onPanZoom(idx, { autoScale: false, scaleMult: nextMult }, false);
      return;
    }
    const delta = e.deltaY > 0 ? 16 : -16;
    const nextCount = Math.max(20, Math.min(450, chart.viewCount + delta));
    onPanZoom(idx, { viewCount: nextCount }, sync.range);
    if (g) maybeTriggerLeftBackfill(bars.length - chart.offset - nextCount);
  };

  const chgPct = ohlcBar ? ((ohlcBar.c - ohlcBar.o) / (ohlcBar.o || 1)) * 100 : 0;
  const up = ohlcBar ? ohlcBar.c >= ohlcBar.o : true;
  const effMkt = adapter.getEffectiveMarket(chart.marketType);
  const sState = adapter.getSeriesState(
    seriesKeyOf(effMkt, chart.symbol, chart.tf, chart.seriesType, chart.contractType, chart.pair)
  );
  const isResampled = CUSTOM_RESAMPLED_TIMEFRAMES.includes(chart.tf);

  return (
    <div
      className={`chart-cell ${focused ? 'focused' : ''}`}
      data-render={renderNonce}
      onMouseDown={() => onFocus(idx)}
    >
      <div className="chart-hdr">
        <div className="chart-hdr-left">
          <span className="chart-hdr-sym">{chart.symbol}</span>
          <span className="muted">{chart.tf}</span>
          {isResampled && <span className="na-badge" style={{ fontSize: 8.5, padding: '0 4px' }}>RESAMPLED</span>}
          {sState?.loadingMore && <span className="muted" style={{ fontSize: 9 }}>Loading history…</span>}
          <span className="chart-ohlc">
            {ohlcBar ? (
              <>
                O <span className={up ? 'bull' : 'bear'}>{fmtPx(ohlcBar.o, chart.symbol)}</span> H{' '}
                {fmtPx(ohlcBar.h, chart.symbol)} L {fmtPx(ohlcBar.l, chart.symbol)} C{' '}
                <span className={up ? 'bull' : 'bear'}>{fmtPx(ohlcBar.c, chart.symbol)}</span> (
                {chgPct >= 0 ? '+' : ''}
                {chgPct.toFixed(2)}%) V {ohlcBar.v.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                {ohlcBar.contractVolume != null ? ' CT' : ''}
              </>
            ) : adapter.mode === 'disconnected' ? (
              'N/A — Feed disconnected'
            ) : (
              'Syncing historical & live data…'
            )}
          </span>
        </div>
        <div className="chart-hdr-right">
          <button
            onClick={(e) => {
              e.stopPropagation();
              onRequestMoreHistory(idx);
            }}
            title="Load Older Historical Bars (Archive + REST)"
          >
            ⇤ Hist
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              onOpenIndicators(idx);
            }}
            title="Indicators"
          >
            ƒx
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              onDuplicate(idx);
            }}
            title="Duplicate"
          >
            ⧉
          </button>
          {totalVisible > 1 && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onClose(idx);
              }}
              title="Remove"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      <div className="ind-badges">
        {badges.map((b, i) => (
          <div key={i} className="ind-badge">
            <span style={{ color: b.color }}>{b.name}</span>
            <span className="mono muted">{b.val}</span>
          </div>
        ))}
      </div>

      <div className="chart-canvas-wrap" ref={wrapRef}>
        <canvas
          ref={canvasRef}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseLeave={handleMouseLeave}
          onWheel={handleWheel}
        />
      </div>
    </div>
  );
};

interface ChartGridProps {
  layout: LayoutCount;
  charts: ChartConfig[];
  focusedIdx: number;
  adapter: MarketDataAdapter;
  getDisplayBars: (chart: ChartConfig) => Bar[];
  tool: DrawingTool;
  showDrawings: boolean;
  showVP: boolean;
  showSessions: boolean;
  sync: SyncState;
  sharedCrosshair: { ratio: number } | null;
  renderNonce: number;
  registerCanvas: (chartId: string, canvas: HTMLCanvasElement | null) => void;
  onFocus: (idx: number) => void;
  onOpenIndicators: (idx: number) => void;
  onDuplicate: (idx: number) => void;
  onClose: (idx: number) => void;
  onHoverBarChange: (idx: number, barIdx: number | null, hoverY: number | null) => void;
  onSharedCrosshair: (val: { ratio: number } | null) => void;
  onPanZoom: (idx: number, updates: Partial<ChartConfig>, applySyncRange?: boolean) => void;
  onAddDrawing: (idx: number, d: DrawingObject, resetTool: boolean) => void;
  onRequestMoreHistory: (idx: number) => void;
}

export const ChartGrid: React.FC<ChartGridProps> = ({
  layout,
  charts,
  focusedIdx,
  adapter,
  getDisplayBars,
  tool,
  showDrawings,
  showVP,
  showSessions,
  sync,
  sharedCrosshair,
  renderNonce,
  registerCanvas,
  onFocus,
  onOpenIndicators,
  onDuplicate,
  onClose,
  onHoverBarChange,
  onSharedCrosshair,
  onPanZoom,
  onAddDrawing,
  onRequestMoreHistory,
}) => {
  const cols = layout === 1 ? 1 : layout === 2 ? 2 : layout === 4 ? 2 : layout === 6 ? 3 : 4;
  const rows = Math.ceil(layout / cols);
  const visible = charts.slice(0, layout);

  return (
    <div
      className="mevo-chart-grid"
      style={{
        gridTemplateColumns: `repeat(${cols}, 1fr)`,
        gridTemplateRows: `repeat(${rows}, 1fr)`,
      }}
    >
      {visible.map((chart, idx) => (
        <ChartCell
          key={chart.id}
          chart={chart}
          idx={idx}
          focused={idx === focusedIdx}
          totalVisible={visible.length}
          bars={getDisplayBars(chart)}
          adapter={adapter}
          tool={tool}
          showDrawings={showDrawings}
          showVP={showVP}
          showSessions={showSessions}
          sync={sync}
          sharedCrosshair={sharedCrosshair}
          renderNonce={renderNonce}
          registerCanvas={registerCanvas}
          onFocus={onFocus}
          onOpenIndicators={onOpenIndicators}
          onDuplicate={onDuplicate}
          onClose={onClose}
          onHoverBarChange={onHoverBarChange}
          onSharedCrosshair={onSharedCrosshair}
          onPanZoom={onPanZoom}
          onAddDrawing={onAddDrawing}
          onRequestMoreHistory={onRequestMoreHistory}
        />
      ))}
    </div>
  );
};
