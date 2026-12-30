import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Maximize2, Minimize2, Settings, X } from 'lucide-react';
import {
  collectConditionLeafList,
  formatConditionTree,
  type AlertTriggerEvent,
  type InstitutionalAlert,
} from '../engine/alerts';
import {
  clearChartRenderCache,
  renderLayeredChart,
  type AlertOverlayHitbox,
  type ChartAlertLineOverlay,
  type ChartAlertMarkerOverlay,
  type ChartLayerCanvases,
  type IndicatorBadge,
  type SnapIndicatorState,
  type EconomicEventHitbox,
  type ChartReplayMarkerOverlay,
  type ReplayMarkerHitbox,
} from '../engine/chartRenderer';
import { transientInteractionStore, type ChartHoverState } from '../engine/transientStore';
import {
  mapEventsToCandleClusters,
  type CalendarEvent,
} from '../engine/calendar';
import { loadWatchlists } from '../engine/scanner/storage';
import {
  DEFAULT_FIB_EXTENSION_LEVELS,
  DEFAULT_FIB_RETRACEMENT_LEVELS,
  TOOL_META_MAP,
} from '../engine/drawings/catalog';
import {
  defaultTableData,
  extractBarPatternSnapshot,
  generateGhostFeedBars,
} from '../engine/drawings/compute';
import { resolveToolDefaults } from '../engine/drawings/defaultsStore';
import {
  hitTestHandle,
  moveDrawingByDelta,
  pickTopDrawing,
  pxToBarCoord,
  snapPointToMarket,
} from '../engine/drawings/geometry';
import { fmtPx, MarketDataAdapter, seriesKeyOf } from '../engine/marketData';
import { perfDiagnostics } from '../engine/perfCache';
import { getVisibleTimeRange } from '../engine/sync';
import { CUSTOM_RESAMPLED_TIMEFRAMES } from '../engine/timeframes';
import type {
  Bar,
  ChartAppearancePrefs,
  ChartConfig,
  ChartGeometry,
  DrawingAnchor,
  DrawingObject,
  DrawingTool,
  LayoutCount,
  MagnetMode,
  SharedCrosshairState,
  SnapTarget,
  SyncState,
  VisibleTimeRange,
} from '../types/mevo';

interface ChartCellProps {
  chart: ChartConfig;
  idx: number;
  focused: boolean;
  isMaximized: boolean;
  totalVisible: number;
  bars: Bar[];
  adapter: MarketDataAdapter;
  tool: DrawingTool;
  magnetMode: MagnetMode;
  snapTargets: SnapTarget[];
  stayInDrawMode: boolean;
  showDrawings: boolean;
  showVP: boolean;
  showSessions: boolean;
  selectedDrawingIds: number[];
  appearance?: Partial<ChartAppearancePrefs>;
  showDataFreshness?: boolean;
  showDataQualityFlags?: boolean;
  preferredResamplingLabel?: boolean;
  sync: SyncState;
  sharedCrosshair: SharedCrosshairState | null;
  renderNonce: number;
  registerCanvas: (chartId: string, canvas: ChartLayerCanvases | HTMLCanvasElement | null) => void;
  onFocus: (idx: number) => void;
  onToggleMaximize: (chartId: string) => void;
  onOpenIndicators: (idx: number) => void;
  onOpenSettings?: (idx: number) => void;
  onDuplicate: (idx: number) => void;
  onClose: (idx: number) => void;
  onHoverBarChange: (idx: number, barIdx: number | null, hoverY: number | null) => void;
  onSharedCrosshair: (val: SharedCrosshairState | null) => void;
  onPanZoom: (
    idx: number,
    updates: Partial<ChartConfig>,
    applySyncRange?: boolean,
    visibleRange?: VisibleTimeRange | null
  ) => void;
  onSelectDrawings: (idx: number, ids: number[]) => void;
  onAddDrawing: (idx: number, d: DrawingObject, resetTool: boolean) => void;
  onDeleteDrawingById?: (idx: number, drawingId: number) => void;
  onBeginDrawingEdit: (idx: number) => void;
  onUpdateDrawingLive: (idx: number, drawingId: number, updated: DrawingObject) => void;
  onUpdateDrawingsLive?: (idx: number, updates: Array<{ id: number; drawing: DrawingObject }>) => void;
  onRequestMoreHistory: (idx: number) => void;
  institutionalAlerts?: InstitutionalAlert[];
  alertHistory?: AlertTriggerEvent[];
  onEditAlert?: (alert: InstitutionalAlert) => void;
  onQuickCreateAlertAtPrice?: (
    chart: ChartConfig,
    price: number,
    mode: 'cross_above' | 'cross_below' | 'builder'
  ) => void;
  economicEvents?: CalendarEvent[];
  showEconomicEvents?: boolean;
  onInspectEconomicEvent?: (event: CalendarEvent) => void;
  isReplayActive?: boolean;
  replayMarkers?: ChartReplayMarkerOverlay[];
  onInspectReplayMarker?: (marker: ChartReplayMarkerOverlay) => void;
  showOhlc?: boolean;
  showSpread?: boolean;
}

interface ChartOhlcDisplayProps {
  chartId: string;
  symbol: string;
  bars: Bar[];
  priceDecOverride?: number;
  adapterMode: string;
  isReplayActive: boolean;
  liveOrderBook: any;
  showRealQuote: boolean;
  showDataQualityFlags?: boolean;
}

const ChartOhlcDisplay: React.FC<ChartOhlcDisplayProps> = React.memo(({
  chartId,
  symbol,
  bars,
  priceDecOverride,
  adapterMode,
  isReplayActive,
  liveOrderBook,
  showRealQuote,
  showDataQualityFlags = true,
}) => {
  const [hoverState, setHoverState] = useState<ChartHoverState | null>(() =>
    transientInteractionStore.getHover(chartId)
  );

  useEffect(() => {
    return transientInteractionStore.subscribeHover(chartId, (state) => {
      setHoverState(state);
    });
  }, [chartId]);

  const lastBar = bars.length > 0 ? bars[bars.length - 1] : null;
  const isHistorical =
    hoverState?.barIdx != null && hoverState.barIdx >= 0 && hoverState.barIdx < bars.length - 1;
  const ohlcBar =
    hoverState?.barIdx != null && bars[hoverState.barIdx] ? bars[hoverState.barIdx] : lastBar;

  const hasMissingFlag = showDataQualityFlags && Boolean(ohlcBar?.hasMissingBaseBars);

  if (!ohlcBar) {
    return (
      <span className="chart-ohlc">
        {adapterMode === 'disconnected' ? 'N/A — Feed disconnected' : 'Syncing historical & live data…'}
      </span>
    );
  }

  const up = ohlcBar.c >= ohlcBar.o;
  const chgPct = ohlcBar.o ? ((ohlcBar.c - ohlcBar.o) / ohlcBar.o) * 100 : 0;

  return (
    <>
      {hasMissingFlag && (
        <span className="na-badge" style={{ fontSize: 11, padding: '0 4px', marginRight: 4 }} title="Bar aggregated with missing base candles">
          GAP
        </span>
      )}
      <span className="chart-ohlc">
        <span
          style={{
            fontSize: 11,
            marginRight: 5,
            color: isReplayActive || isHistorical ? '#FBBF24' : '#2EC4B6',
            fontWeight: 600,
          }}
        >
          {isReplayActive ? 'REPLAY · HIST' : isHistorical ? 'HIST' : 'LIVE'}
        </span>
        O <span className={up ? 'bull' : 'bear'}>{fmtPx(ohlcBar.o, symbol, priceDecOverride)}</span> H{' '}
        {fmtPx(ohlcBar.h, symbol, priceDecOverride)} L {fmtPx(ohlcBar.l, symbol, priceDecOverride)} C{' '}
        <span className={up ? 'bull' : 'bear'}>{fmtPx(ohlcBar.c, symbol, priceDecOverride)}</span> (
        {chgPct >= 0 ? '+' : ''}
        {chgPct.toFixed(2)}%) V {ohlcBar.v.toLocaleString(undefined, { maximumFractionDigits: 2 })}
        {ohlcBar.contractVolume != null ? ' CT' : ''}
        {showRealQuote && liveOrderBook && (
          <span className="muted" style={{ marginLeft: 8, fontSize: 11 }}>
            B {fmtPx(liveOrderBook.bestBid, symbol, priceDecOverride)} / A {fmtPx(liveOrderBook.bestAsk, symbol, priceDecOverride)} (spr {liveOrderBook.spreadBps.toFixed(1)}bp)
          </span>
        )}
      </span>
    </>
  );
});

const ChartCell: React.FC<ChartCellProps> = React.memo(({
  chart,
  idx,
  focused,
  isMaximized,
  totalVisible,
  bars,
  adapter,
  tool,
  magnetMode,
  snapTargets,
  stayInDrawMode,
  showDrawings,
  showVP,
  showSessions,
  selectedDrawingIds,
  appearance,
  showDataFreshness = true,
  showDataQualityFlags = true,
  preferredResamplingLabel = true,
  sync,
  sharedCrosshair,
  renderNonce,
  registerCanvas,
  onFocus,
  onToggleMaximize,
  onOpenIndicators,
  onOpenSettings,
  onDuplicate,
  onClose,
  onHoverBarChange,
  onSharedCrosshair,
  onPanZoom,
  onSelectDrawings,
  onAddDrawing,
  onDeleteDrawingById,
  onBeginDrawingEdit,
  onUpdateDrawingLive,
  onUpdateDrawingsLive,
  onRequestMoreHistory,
  institutionalAlerts = [],
  alertHistory = [],
  onEditAlert,
  onQuickCreateAlertAtPrice,
  economicEvents = [],
  showEconomicEvents = true,
  onInspectEconomicEvent,
  isReplayActive = false,
  replayMarkers = [],
  onInspectReplayMarker,
  showOhlc = true,
  showSpread = true,
}) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasLayer0Ref = useRef<HTMLCanvasElement>(null);
  const canvasLayer1Ref = useRef<HTMLCanvasElement>(null);
  const canvasLayer2Ref = useRef<HTMLCanvasElement>(null);
  const geomRef = useRef<ChartGeometry | null>(null);
  const dirtyLayersRef = useRef<{ layer0: boolean; layer1: boolean; layer2: boolean }>({
    layer0: true,
    layer1: true,
    layer2: true,
  });
  const panState = useRef<{
    active: boolean;
    startX: number;
    startOff: number;
    startFutureOff: number;
  }>({
    active: false,
    startX: 0,
    startOff: 0,
    startFutureOff: 0,
  });
  const dragObjRef = useRef<{
    mode: 'move' | 'handle';
    drawingId: number;
    handleIndex: number;
    origDrawing: DrawingObject;
    origDrawings?: Array<{ id: number; drawing: DrawingObject }>;
    collapseToSingleIdOnNoDrag?: number | null;
    moved: boolean;
    startBarIdx: number;
    startPrice: number;
    pushedHistory: boolean;
  } | null>(null);
  const tempDrawRef = useRef<DrawingObject | null>(null);
  const multiStepClicksRef = useRef<DrawingAnchor[]>([]);
  const brushPointsRef = useRef<DrawingAnchor[]>([]);
  const snapIndicatorRef = useRef<SnapIndicatorState | null>(null);
  const lastHistoryTriggerRef = useRef<number>(0);
  const rafIdRef = useRef<number | null>(null);

  const [badges, setBadges] = useState<IndicatorBadge[]>([]);
  const [transformedLabel, setTransformedLabel] = useState<string | null>(null);
  const [tzLabel, setTzLabel] = useState('UTC');
  const lastUiSigRef = useRef<string>('');
  const drawNowRef = useRef<() => void>(() => {});
  const alertHitboxesRef = useRef<AlertOverlayHitbox[]>([]);
  const economicEventHitboxesRef = useRef<EconomicEventHitbox[]>([]);
  const replayMarkerHitboxesRef = useRef<ReplayMarkerHitbox[]>([]);
  const [hoveredAlertTip, setHoveredAlertTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const [hoveredEventTip, setHoveredEventTip] = useState<{ x: number; y: number; text: string; eventId: string } | null>(null);
  const [hoveredReplayTip, setHoveredReplayTip] = useState<{ x: number; y: number; text: string; markerId: string } | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; price: number } | null>(null);

  const scheduleDraw = useCallback(() => {
    if (rafIdRef.current != null) return;
    perfDiagnostics.recordRafScheduled();
    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = null;
      perfDiagnostics.recordRafExecuted();
      drawNowRef.current();
    });
  }, []);

  const invalidateAll = useCallback(() => {
    dirtyLayersRef.current.layer0 = true;
    dirtyLayersRef.current.layer1 = true;
    dirtyLayersRef.current.layer2 = true;
    scheduleDraw();
  }, [scheduleDraw]);

  // Cancel unfinished multi-click tool if tool changes
  useEffect(() => {
    void tool;
    tempDrawRef.current = null;
    multiStepClicksRef.current = [];
    brushPointsRef.current = [];
    snapIndicatorRef.current = null;
    dirtyLayersRef.current.layer2 = true;
    scheduleDraw();
  }, [tool, scheduleDraw]);

  // Finalize multi-vertex tool with Enter
  useEffect(() => {
    if (!focused) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && tempDrawRef.current) {
        const meta = TOOL_META_MAP[tempDrawRef.current.tool];
        if (meta?.multiVertex && (tempDrawRef.current.points?.length || 0) >= 2) {
          const fin = tempDrawRef.current;
          tempDrawRef.current = null;
          multiStepClicksRef.current = [];
          onAddDrawing(idx, fin, !stayInDrawMode);
        }
      }
      if (e.key === 'Escape' && (tempDrawRef.current || multiStepClicksRef.current.length)) {
        tempDrawRef.current = null;
        multiStepClicksRef.current = [];
        brushPointsRef.current = [];
        dirtyLayersRef.current.layer2 = true;
        scheduleDraw();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focused, idx, onAddDrawing, stayInDrawMode, scheduleDraw]);

  useEffect(() => {
    const l0 = canvasLayer0Ref.current;
    const l1 = canvasLayer1Ref.current;
    const l2 = canvasLayer2Ref.current;
    if (l0 && l1 && l2) {
      registerCanvas(chart.id, { layer0: l0, layer1: l1, layer2: l2 });
    } else {
      registerCanvas(chart.id, l2);
    }
    return () => {
      registerCanvas(chart.id, null);
      clearChartRenderCache(chart.id);
    };
  }, [chart.id, registerCanvas]);

  const effectiveAppearance: Partial<ChartAppearancePrefs> | undefined = useMemo(
    () =>
      chart.appearance || appearance
        ? { ...(appearance || {}), ...(chart.appearance || {}) }
        : undefined,
    [appearance, chart.appearance]
  );

  const hiddenGroupIds = new Set(
    (chart.drawingGroups || []).filter((g) => !g.visible).map((g) => g.id)
  );
  const lockedGroupIds = new Set(
    (chart.drawingGroups || []).filter((g) => g.locked).map((g) => g.id)
  );

  const liveOrderBook = adapter.getLiveOrderBookState
    ? adapter.getLiveOrderBookState(chart.symbol, chart.marketType)
    : null;

  const effMktForAlerts = adapter.getEffectiveMarket(chart.marketType);
  const { chartAlertLines, chartAlertMarkers } = useMemo(() => {
    const symUpper = chart.symbol.toUpperCase();
    const watchlists = institutionalAlerts.some((a) => a.target.mode === 'watchlist')
      ? loadWatchlists()
      : [];
    const lines: ChartAlertLineOverlay[] = [];

    for (const al of institutionalAlerts) {
      if (al.status !== 'active' && al.status !== 'paused') continue;
      let appliesToChart = false;
      if (al.target.mode === 'single') {
        appliesToChart = al.target.symbol.toUpperCase() === symUpper && al.target.marketType === effMktForAlerts;
      } else if (al.target.mode === 'multi_symbol') {
        appliesToChart = Boolean(
          al.target.symbols?.some(
            (s) => s.symbol.toUpperCase() === symUpper && s.marketType === effMktForAlerts
          )
        );
      } else if (al.target.mode === 'watchlist') {
        const wl = watchlists.find((w) => w.id === al.target.watchlistId);
        appliesToChart = Boolean(
          wl?.items.some((item) => item.symbol.toUpperCase() === symUpper && item.marketType === effMktForAlerts)
        );
      }
      if (!appliesToChart) continue;

      const leaves = collectConditionLeafList(al.rootGroup);
      const summary = formatConditionTree(al.rootGroup);
      for (const leaf of leaves) {
        if (leaf.symbol && leaf.symbol.trim() && leaf.symbol.trim().toUpperCase() !== symUpper) continue;
        if (
          (leaf.conditionId === 'price_above' ||
            leaf.conditionId === 'price_below' ||
            leaf.conditionId === 'price_cross_above' ||
            leaf.conditionId === 'price_cross_below') &&
          typeof leaf.threshold === 'number' &&
          Number.isFinite(leaf.threshold)
        ) {
          lines.push({
            alertId: al.id,
            name: al.name,
            price: leaf.threshold,
            direction:
              leaf.conditionId === 'price_above' || leaf.conditionId === 'price_cross_above'
                ? 'above'
                : 'below',
            status: al.status,
            summary,
          });
        }
      }
    }

    const markers: ChartAlertMarkerOverlay[] = alertHistory
      .filter((ev) => ev.symbol.toUpperCase() === symUpper && ev.marketType === effMktForAlerts)
      .slice(0, 40)
      .map((ev) => ({
        alertId: ev.alertId,
        eventId: ev.id,
        name: ev.alertName,
        timeMs: ev.barTimestampMs || ev.triggeredAtMs,
        price: ev.triggerPrice,
        priority: ev.priority,
        summary: ev.summary,
      }));

    return { chartAlertLines: lines, chartAlertMarkers: markers };
  }, [institutionalAlerts, alertHistory, chart.symbol, effMktForAlerts]);

  const effectiveShowEconomicEvents =
    effectiveAppearance?.showEconomicEvents ?? showEconomicEvents;

  const chartEconomicEvents = useMemo(() => {
    if (!effectiveShowEconomicEvents || !economicEvents || economicEvents.length === 0 || bars.length === 0) {
      return [];
    }
    const candleTimes = bars.map((b) => b.t);
    const clusters = mapEventsToCandleClusters(economicEvents, chart.symbol, candleTimes, 3600);
    return clusters.map((c) => {
      const lead = c.events[0];
      return {
        id: c.id,
        timestampMs: c.timestampMs,
        title: lead.title,
        country: lead.country,
        currency: lead.currency,
        impact: c.highestImpact,
        actual: lead.actual,
        forecast: lead.forecast,
        previous: lead.previous,
        surpriseDiff: lead.surprise?.formattedDiff,
        clusterCount: c.count,
      };
    });
  }, [economicEvents, effectiveShowEconomicEvents, chart.symbol, bars]);

  useEffect(() => {
    if (!ctxMenu) return;
    const closeMenu = () => setCtxMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMenu();
    };
    window.addEventListener('mousedown', closeMenu);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', closeMenu);
      window.removeEventListener('keydown', onKey);
    };
  }, [ctxMenu]);

  const drawNow = () => {
    const l0 = canvasLayer0Ref.current;
    const l1 = canvasLayer1Ref.current;
    const l2 = canvasLayer2Ref.current;
    const wrap = wrapRef.current;
    if (!l0 || !l1 || !l2 || !wrap) return;

    const dirty = { ...dirtyLayersRef.current };
    dirtyLayersRef.current = { layer0: false, layer1: false, layer2: false };

    const transientHover = transientInteractionStore.getHover(chart.id);
    const sharedCh = sync.crosshair ? transientInteractionStore.getSharedCrosshair() || sharedCrosshair : null;

    const res = renderLayeredChart(
      { layer0: l0, layer1: l1, layer2: l2 },
      wrap,
      chart,
      bars,
      adapter,
      {
        showDrawings,
        showVP,
        showSessions,
        sync,
        sharedCrosshair: sharedCh,
        appearance: effectiveAppearance,
        selectedDrawingIds,
        hiddenGroupIds,
        snapIndicator: snapIndicatorRef.current,
        orderBook: isReplayActive ? null : liveOrderBook,
        alertLines: chartAlertLines,
        alertMarkers: chartAlertMarkers,
        economicEvents: chartEconomicEvents,
        showEconomicEvents: effectiveShowEconomicEvents,
        isReplayActive,
        replayMarkers,
        transientHover,
        tempDraw: tempDrawRef.current,
      },
      dirty
    );

    geomRef.current = res.geom || null;
    if (res.alertHitboxes) alertHitboxesRef.current = res.alertHitboxes;
    if (res.economicEventHitboxes) economicEventHitboxesRef.current = res.economicEventHitboxes;
    if (res.replayMarkerHitboxes) replayMarkerHitboxesRef.current = res.replayMarkerHitboxes;

    if (dirty.layer1 || (res.badges && res.badges.length > 0)) {
      const sig = `${res.transformedLabel || ''}|${res.timezoneLabel || ''}::${(res.badges || [])
        .map((b) => `${b.name}:${b.val}:${b.color}`)
        .join('|')}`;
      if (sig !== lastUiSigRef.current) {
        lastUiSigRef.current = sig;
        setBadges(res.badges);
        setTransformedLabel(res.transformedLabel || null);
        if (res.timezoneLabel) setTzLabel(res.timezoneLabel);
      }
    }
  };
  drawNowRef.current = drawNow;

  // Viewport, layout, symbol, or timeframe changes -> Invalidate All
  useEffect(() => {
    void chart.symbol;
    void chart.tf;
    void chart.marketType;
    void chart.seriesType;
    void chart.contractType;
    void chart.pair;
    void chart.type;
    void chart.viewCount;
    void chart.offset;
    void chart.futureOffsetBars;
    void chart.logScale;
    void chart.autoScale;
    void chart.scaleMult;
    void chart.scaleConfig;
    void chart.timeAxisConfig;
    void chart.sessionConfig;
    void appearance;
    void effectiveAppearance;
    invalidateAll();
  }, [
    chart.symbol,
    chart.tf,
    chart.marketType,
    chart.seriesType,
    chart.contractType,
    chart.pair,
    chart.type,
    chart.viewCount,
    chart.offset,
    chart.futureOffsetBars,
    chart.logScale,
    chart.autoScale,
    chart.scaleMult,
    chart.scaleConfig,
    chart.timeAxisConfig,
    chart.sessionConfig,
    appearance,
    effectiveAppearance,
    invalidateAll,
  ]);

  // Market data changes also affect Layer 0 price/time axes & session shading
  useEffect(() => {
    void bars;
    dirtyLayersRef.current.layer0 = true;
    dirtyLayersRef.current.layer1 = true;
    dirtyLayersRef.current.layer2 = true;
    scheduleDraw();
  }, [bars, scheduleDraw]);

  // Indicators, drawings, groups, or alerts change -> Invalidate Layer 1 + 2
  useEffect(() => {
    void adapter;
    void showDrawings;
    void showVP;
    void selectedDrawingIds;
    void renderNonce;
    void chartAlertLines;
    void chartAlertMarkers;
    void isReplayActive;
    void replayMarkers;
    void chart.drawings;
    void chart.drawingGroups;
    void chart.indicators;
    void chart.showFootprint;
    void chart.footprintSettings;
    void chart.compareSym;
    void economicEvents;
    void effectiveShowEconomicEvents;
    dirtyLayersRef.current.layer1 = true;
    dirtyLayersRef.current.layer2 = true;
    scheduleDraw();
  }, [
    adapter,
    showDrawings,
    showVP,
    selectedDrawingIds,
    renderNonce,
    chartAlertLines,
    chartAlertMarkers,
    isReplayActive,
    replayMarkers,
    chart.drawings,
    chart.drawingGroups,
    chart.indicators,
    chart.showFootprint,
    chart.footprintSettings,
    chart.compareSym,
    economicEvents,
    effectiveShowEconomicEvents,
    scheduleDraw,
  ]);

  // Sessions toggle -> Invalidate Layer 0
  useEffect(() => {
    void showSessions;
    dirtyLayersRef.current.layer0 = true;
    scheduleDraw();
  }, [showSessions, scheduleDraw]);

  // ResizeObserver -> Invalidate All
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const ro = new ResizeObserver(() => invalidateAll());
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [invalidateAll]);

  // Re-render canvas layers immediately when UI theme (modern <-> legacy) toggles
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    const mo = new MutationObserver(() => invalidateAll());
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => mo.disconnect();
  }, [invalidateAll]);

  // Shared Crosshair Subscription from transient interaction store
  useEffect(() => {
    if (!sync.crosshair) return;
    const unsub = transientInteractionStore.subscribeSharedCrosshair((shared) => {
      if (shared && shared.sourceChartId === chart.id) return;
      dirtyLayersRef.current.layer2 = true;
      scheduleDraw();
    });
    return unsub;
  }, [sync.crosshair, chart.id, scheduleDraw]);

  useEffect(() => {
    return () => {
      if (rafIdRef.current != null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const onImgLoaded = () => {
      dirtyLayersRef.current.layer1 = true;
      scheduleDraw();
    };
    window.addEventListener('mevo-drawing-image-loaded', onImgLoaded);
    return () => window.removeEventListener('mevo-drawing-image-loaded', onImgLoaded);
  }, [scheduleDraw]);

  useEffect(() => {
    const onWinMouseUp = () => {
      if (dragObjRef.current) {
        const dr = dragObjRef.current;
        dragObjRef.current = null;
        if (!dr.moved && dr.collapseToSingleIdOnNoDrag != null) {
          onSelectDrawings(idx, [dr.collapseToSingleIdOnNoDrag]);
        }
      }
      if (tempDrawRef.current) {
        const meta = TOOL_META_MAP[tempDrawRef.current.tool];
        if (meta?.freehand && brushPointsRef.current.length >= 2) {
          const fin: DrawingObject = { ...tempDrawRef.current, points: brushPointsRef.current.slice() };
          tempDrawRef.current = null;
          brushPointsRef.current = [];
          onAddDrawing(idx, fin, !stayInDrawMode);
        } else if (meta && meta.anchors === 2 && !meta.multiVertex && multiStepClicksRef.current.length === 0) {
          const fin = tempDrawRef.current;
          const movedEnough =
            Math.abs(fin.i2 - fin.i1) >= 1 || Math.abs(fin.p2 - fin.p1) > 1e-9;
          if (movedEnough) {
            tempDrawRef.current = null;
            onAddDrawing(idx, fin, !stayInDrawMode);
          } else {
            multiStepClicksRef.current = [
              { i: fin.i1, p: fin.p1, t: fin.t1, interpolated: fin.usesInterpolatedTime },
            ];
          }
        }
      }
      panState.current.active = false;
    };
    window.addEventListener('mouseup', onWinMouseUp);
    return () => window.removeEventListener('mouseup', onWinMouseUp);
  }, [idx, onAddDrawing, onSelectDrawings, stayInDrawMode]);

  const maybeTriggerLeftBackfill = (nextStartIdx: number) => {
    if (nextStartIdx <= 20 && bars.length > 0 && Date.now() - lastHistoryTriggerRef.current > 1200) {
      lastHistoryTriggerRef.current = Date.now();
      onRequestMoreHistory(idx);
    }
  };

  const makeDefaultDrawingProps = (t: DrawingTool): Partial<DrawingObject> => {
    const def = resolveToolDefaults(t);
    const base: Partial<DrawingObject> = {
      color: def.color,
      fillColor: def.fillColor,
      fillOpacity: def.fillOpacity,
      lineWidth: def.lineWidth,
      lineStyle: def.lineStyle,
      textSize: def.textSize,
      textAlign: def.textAlign,
      labelPlacement: def.labelPlacement,
      showLabel: def.showLabel,
      showPrice: def.showPrice,
      showPercent: def.showPercent,
      showCoords: def.showCoords,
      extendLeft: def.extendLeft,
      extendRight: def.extendRight,
      visible: true,
      locked: false,
      createdAt: Date.now(),
    };
    if (t === 'fib' || t === 'fib_channel') base.fibLevels = DEFAULT_FIB_RETRACEMENT_LEVELS.map((l) => ({ ...l }));
    if (t === 'fib_ext' || t === 'fib_proj') base.fibLevels = DEFAULT_FIB_EXTENSION_LEVELS.map((l) => ({ ...l }));
    if (t === 'highlighter') {
      base.lineWidth = 14;
      base.fillOpacity = 0.28;
    }
    if (t === 'table') base.tableData = defaultTableData(3, 3);
    if (t === 'fixed_range_vp' || t === 'anchored_vp') {
      base.vpRows = 24;
      base.vpValueAreaPct = 0.7;
    }
    if (t === 'ghost_feed') {
      base.ghostConfig = { count: 16, volatility: 0.012, seed: Math.floor(Date.now() % 100000) || 1337 };
    }
    if (t === 'image') base.imageOpacity = 0.85;
    return base;
  };

  const getSnapped = (x: number, y: number, ignoreId?: number) => {
    const g = geomRef.current;
    if (!g) return null;
    return snapPointToMarket(x, y, bars, g, magnetMode, snapTargets, chart.drawings, ignoreId);
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button === 2) return;
    setCtxMenu(null);
    onFocus(idx);
    const g = geomRef.current;
    const canvas = canvasLayer2Ref.current;
    if (!g || !canvas) return;
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;

    // Double-click price axis handled in onDoubleClick; ignore drag on axis
    if (x > g.plotW) return;

    // Interactive Eraser tool: click any visible unlocked drawing to delete it (undoable)
    if (tool === 'eraser') {
      const visibleDrawings = showDrawings
        ? chart.drawings.filter(
            (d) =>
              d.visible !== false &&
              !d.locked &&
              !(d.groupId && hiddenGroupIds.has(d.groupId)) &&
              !(d.groupId && lockedGroupIds.has(d.groupId))
          )
        : [];
      const hit = pickTopDrawing(x, y, visibleDrawings, bars, g);
      if (hit && onDeleteDrawingById) {
        onDeleteDrawingById(idx, hit.id);
      }
      return;
    }

    if (tool === 'cursor') {
      // 0) Check Batch 7 alert overlay tag / trigger marker hitbox click-to-edit
      const alertHit = alertHitboxesRef.current.find(
        (hb) => x >= hb.x1 && x <= hb.x2 && y >= hb.y1 && y <= hb.y2
      );
      if (alertHit && onEditAlert) {
        const matched = institutionalAlerts.find((a) => a.id === alertHit.alertId);
        if (matched) {
          onEditAlert(matched);
          return;
        }
      }

      // 0.5) Check Batch 8 on-chart economic event pin click
      const eventHit = economicEventHitboxesRef.current.find(
        (hb) => x >= hb.x1 && x <= hb.x2 && y >= hb.y1 && y <= hb.y2
      );
      if (eventHit && onInspectEconomicEvent && economicEvents.length > 0) {
        const matched =
          economicEvents.find((e) => e.id === eventHit.eventId) ||
          economicEvents.find((e) => Math.abs(e.timestampMs - eventHit.event.timestampMs) < 7200000);
        if (matched) {
          onInspectEconomicEvent(matched);
          return;
        }
      }

      // 0.75) Check Batch 9 replay marker click
      const replayHit = replayMarkerHitboxesRef.current.find(
        (hb) => x >= hb.x1 && x <= hb.x2 && y >= hb.y1 && y <= hb.y2
      );
      if (replayHit && onInspectReplayMarker) {
        onInspectReplayMarker(replayHit.marker);
        return;
      }
      // 1) Check handle hit on selected drawings first
      const selectedDrawings = chart.drawings.filter((d) => selectedDrawingIds.includes(d.id));
      const handleHit = hitTestHandle(x, y, selectedDrawings, bars, g, 9);
      if (handleHit) {
        const target = chart.drawings.find((d) => d.id === handleHit.drawingId);
        if (target && !target.locked && !(target.groupId && lockedGroupIds.has(target.groupId))) {
          const coord = pxToBarCoord(x, y, bars, g);
          dragObjRef.current = {
            mode: 'handle',
            drawingId: target.id,
            handleIndex: handleHit.handleIndex,
            origDrawing: JSON.parse(JSON.stringify(target)),
            moved: false,
            startBarIdx: coord.barIdx,
            startPrice: coord.price,
            pushedHistory: false,
          };
          return;
        }
      }

      // 2) Check body hit on any visible drawing
      const visibleDrawings = showDrawings
        ? chart.drawings.filter((d) => d.visible !== false && !(d.groupId && hiddenGroupIds.has(d.groupId)))
        : [];
      const hit = pickTopDrawing(x, y, visibleDrawings, bars, g);
      if (hit) {
        const alreadySelected = selectedDrawingIds.includes(hit.id);
        const nextSel = e.shiftKey
          ? alreadySelected
            ? selectedDrawingIds.filter((id) => id !== hit.id)
            : [...selectedDrawingIds, hit.id]
          : alreadySelected
            ? selectedDrawingIds
            : [hit.id];
        if (!alreadySelected || e.shiftKey) {
          onSelectDrawings(idx, nextSel);
        }

        const hitMovable = !hit.locked && !(hit.groupId && lockedGroupIds.has(hit.groupId));
        if (hitMovable) {
          const nextSelSet = new Set(nextSel);
          const origDrawings = chart.drawings
            .filter(
              (d) =>
                nextSelSet.has(d.id) &&
                d.visible !== false &&
                !(d.groupId && hiddenGroupIds.has(d.groupId)) &&
                !d.locked &&
                !(d.groupId && lockedGroupIds.has(d.groupId))
            )
            .map((d) => ({
              id: d.id,
              drawing: JSON.parse(JSON.stringify(d)) as DrawingObject,
            }));
          const coord = pxToBarCoord(x, y, bars, g);
          dragObjRef.current = {
            mode: 'move',
            drawingId: hit.id,
            handleIndex: 0,
            origDrawing: JSON.parse(JSON.stringify(hit)),
            origDrawings,
            collapseToSingleIdOnNoDrag: !e.shiftKey && alreadySelected && selectedDrawingIds.length > 1 ? hit.id : null,
            moved: false,
            startBarIdx: coord.barIdx,
            startPrice: coord.price,
            pushedHistory: false,
          };
        }
        return;
      }

      // 3) Empty canvas click clears selection & starts pan
      if (selectedDrawingIds.length > 0 && !e.shiftKey) {
        onSelectDrawings(idx, []);
      }
      panState.current = {
        active: true,
        startX: x,
        startOff: chart.offset,
        startFutureOff: chart.futureOffsetBars || 0,
      };
      return;
    }

    const snap = getSnapped(x, y);
    if (!snap) return;
    const meta = TOOL_META_MAP[tool];
    const defaults = makeDefaultDrawingProps(tool);

    // Instant 1-click tools
    if (meta && meta.anchors === 1) {
      const obj: DrawingObject = {
        id: Date.now(),
        tool,
        i1: snap.barIdx,
        p1: snap.price,
        i2: snap.barIdx,
        p2: snap.price,
        t1: snap.ts,
        t2: snap.ts,
        usesInterpolatedTime: snap.interpolated,
        ...defaults,
        ...(meta.hasText
          ? {
              text:
                tool === 'price_label'
                  ? ''
                  : tool === 'signpost'
                    ? 'Milestone'
                    : tool === 'flag_mark'
                      ? 'Flag'
                      : `Note @ ${fmtPx(snap.price, chart.symbol)}`,
            }
          : {}),
      };
      onAddDrawing(idx, obj, !stayInDrawMode);
      return;
    }

    // Freehand brush
    if (meta?.freehand) {
      brushPointsRef.current = [{ i: snap.barIdx, p: snap.price, t: snap.ts, interpolated: snap.interpolated }];
      tempDrawRef.current = {
        id: Date.now(),
        tool,
        i1: snap.barIdx,
        p1: snap.price,
        i2: snap.barIdx,
        p2: snap.price,
        t1: snap.ts,
        t2: snap.ts,
        points: brushPointsRef.current.slice(),
        ...defaults,
      };
      scheduleDraw();
      return;
    }

    // Multi-vertex polyline / polygon
    if (meta?.multiVertex) {
      const pt: DrawingAnchor = { i: snap.barIdx, p: snap.price, t: snap.ts, interpolated: snap.interpolated };
      multiStepClicksRef.current = [...multiStepClicksRef.current, pt];
      tempDrawRef.current = {
        id: tempDrawRef.current?.id || Date.now(),
        tool,
        i1: multiStepClicksRef.current[0].i,
        p1: multiStepClicksRef.current[0].p,
        i2: pt.i,
        p2: pt.p,
        t1: multiStepClicksRef.current[0].t,
        t2: pt.t,
        points: [...multiStepClicksRef.current],
        usesInterpolatedTime: multiStepClicksRef.current.some((a) => a.interpolated),
        ...defaults,
      };
      scheduleDraw();
      return;
    }

    // Multi-point fixed-anchor tools (3–7 pts: channels, pitchforks, pitchfan, fib_wedge, rotated_rect, triangle, fib_proj, fib_channel, fib_time_trend, flat_top_bottom, sector, bar_pattern, harmonic & Elliott patterns)
    if (meta && meta.anchors >= 3 && !meta.multiVertex) {
      const pt: DrawingAnchor = { i: snap.barIdx, p: snap.price, t: snap.ts, interpolated: snap.interpolated };
      const clicks = [...multiStepClicksRef.current, pt];
      const patternBars =
        tool === 'bar_pattern' && clicks.length >= 2
          ? extractBarPatternSnapshot(bars, clicks[0].i, clicks[1].i)
          : undefined;
      if (clicks.length < meta.anchors) {
        multiStepClicksRef.current = clicks;
        tempDrawRef.current = {
          id: tempDrawRef.current?.id || Date.now(),
          tool,
          i1: clicks[0].i,
          p1: clicks[0].p,
          i2: clicks[1]?.i ?? clicks[0].i,
          p2: clicks[1]?.p ?? clicks[0].p,
          t1: clicks[0].t,
          t2: clicks[1]?.t ?? clicks[0].t,
          points: clicks.slice(2),
          ...(patternBars ? { patternBars } : {}),
          usesInterpolatedTime: clicks.some((a) => a.interpolated),
          ...defaults,
        };
        scheduleDraw();
      } else {
        const fin: DrawingObject = {
          id: tempDrawRef.current?.id || Date.now(),
          tool,
          i1: clicks[0].i,
          p1: clicks[0].p,
          i2: clicks[1].i,
          p2: clicks[1].p,
          t1: clicks[0].t,
          t2: clicks[1].t,
          points: clicks.slice(2),
          ...(patternBars ? { patternBars } : {}),
          usesInterpolatedTime: clicks.some((a) => a.interpolated),
          ...defaults,
        };
        multiStepClicksRef.current = [];
        tempDrawRef.current = null;
        onAddDrawing(idx, fin, !stayInDrawMode);
      }
      return;
    }

    // Second click of click-move-click 2-point tools
    if (meta && meta.anchors === 2 && !meta.multiVertex && multiStepClicksRef.current.length === 1 && tempDrawRef.current?.tool === tool) {
      const first = multiStepClicksRef.current[0];
      const td = tempDrawRef.current;
      const fin: DrawingObject = {
        ...td,
        i1: first.i,
        p1: first.p,
        t1: first.t,
        i2: snap.barIdx,
        p2: snap.price,
        t2: snap.ts,
        usesInterpolatedTime: Boolean(first.interpolated || snap.interpolated),
        ...(tool === 'ghost_feed'
          ? (() => {
              const cnt = Math.max(6, Math.min(60, Math.abs(snap.barIdx - first.i) || td.ghostConfig?.count || 16));
              const vol = td.ghostConfig?.volatility ?? 0.012;
              const seed = td.ghostConfig?.seed ?? 1337;
              return {
                ghostConfig: { count: cnt, volatility: vol, seed },
                ghostBars: generateGhostFeedBars(first.p, snap.price, cnt, vol, seed),
              };
            })()
          : {}),
        ...(tool === 'long_pos' || tool === 'short_pos' ? { targetPrice: snap.price } : {}),
      };
      multiStepClicksRef.current = [];
      tempDrawRef.current = null;
      onAddDrawing(idx, fin, !stayInDrawMode);
      return;
    }

    // Standard 2-point drag tools
    const tdId = Date.now();
    tempDrawRef.current = {
      id: tdId,
      tool,
      i1: snap.barIdx,
      p1: snap.price,
      i2: snap.barIdx,
      p2: snap.price,
      t1: snap.ts,
      t2: snap.ts,
      usesInterpolatedTime: snap.interpolated,
      ...defaults,
      ...(tool === 'ghost_feed'
        ? {
            ghostBars: generateGhostFeedBars(
              snap.price,
              snap.price,
              defaults.ghostConfig?.count ?? 16,
              defaults.ghostConfig?.volatility ?? 0.012,
              defaults.ghostConfig?.seed ?? 1337
            ),
          }
        : {}),
      ...(tool === 'long_pos'
        ? { stopPrice: snap.price * 0.99, targetPrice: snap.price * 1.02 }
        : tool === 'short_pos'
          ? { stopPrice: snap.price * 1.01, targetPrice: snap.price * 0.98 }
          : {}),
    };
    scheduleDraw();
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const g = geomRef.current;
    const canvas = canvasLayer2Ref.current;
    if (!g || !canvas) return;
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const local = Math.max(0, Math.min(g.sliceLen - 1, Math.floor(x / g.stepX)));
    const barIdx = g.startIdx + local;
    const barTs = bars[barIdx]?.t;

    // Transient interaction store update - decoupled from React tree
    transientInteractionStore.setHover(chart.id, barIdx, y, x, barTs);
    if (sync.crosshair && typeof barTs === 'number') {
      transientInteractionStore.setSharedCrosshair({
        ts: barTs,
        sourceChartId: chart.id,
        sourceIdx: barIdx,
        ratio: local / Math.max(1, g.sliceLen - 1),
      });
    }

    if (!dragObjRef.current && !panState.current.active && tool === 'cursor') {
      const hitTip = alertHitboxesRef.current.find(
        (hb) => x >= hb.x1 && x <= hb.x2 && y >= hb.y1 && y <= hb.y2
      );
      setHoveredAlertTip((prev) => {
        if (!hitTip) return prev ? null : prev;
        if (prev && prev.text === hitTip.tooltip && Math.abs(prev.x - x) < 6 && Math.abs(prev.y - y) < 6) {
          return prev;
        }
        return { x, y, text: hitTip.tooltip };
      });

      const eventHitTip = economicEventHitboxesRef.current.find(
        (hb) => x >= hb.x1 && x <= hb.x2 && y >= hb.y1 && y <= hb.y2
      );
      setHoveredEventTip((prev) => {
        if (!eventHitTip) return prev ? null : prev;
        if (prev && prev.text === eventHitTip.tooltip && Math.abs(prev.x - x) < 6 && Math.abs(prev.y - y) < 6) {
          return prev;
        }
        return { x, y, text: eventHitTip.tooltip, eventId: eventHitTip.eventId };
      });

      const replayHitTip = replayMarkerHitboxesRef.current.find(
        (hb) => x >= hb.x1 && x <= hb.x2 && y >= hb.y1 && y <= hb.y2
      );
      setHoveredReplayTip((prev) => {
        if (!replayHitTip) return prev ? null : prev;
        if (prev && prev.text === replayHitTip.tooltip && Math.abs(prev.x - x) < 6 && Math.abs(prev.y - y) < 6) {
          return prev;
        }
        return { x, y, text: replayHitTip.tooltip, markerId: replayHitTip.markerId };
      });
    } else {
      if (hoveredAlertTip) setHoveredAlertTip(null);
      if (hoveredEventTip) setHoveredEventTip(null);
      if (hoveredReplayTip) setHoveredReplayTip(null);
    }

    // Active drawing drag (move or handle resize)
    if (dragObjRef.current) {
      const dr = dragObjRef.current;
      if (!dr.pushedHistory) {
        onBeginDrawingEdit(idx);
        dr.pushedHistory = true;
      }
      if (dr.mode === 'move') {
        const cur = pxToBarCoord(x, y, bars, g);
        const deltaBars = cur.barIdx - dr.startBarIdx;
        const deltaPrice = cur.price - dr.startPrice;
        if (deltaBars !== 0 || Math.abs(deltaPrice) > 1e-12) {
          dr.moved = true;
        }
        if (dr.origDrawings && dr.origDrawings.length > 1) {
          const updates = dr.origDrawings.map(({ id, drawing }) => ({
            id,
            drawing: moveDrawingByDelta(drawing, deltaBars, deltaPrice, bars, g),
          }));
          if (onUpdateDrawingsLive) {
            onUpdateDrawingsLive(idx, updates);
          } else {
            for (const u of updates) onUpdateDrawingLive(idx, u.id, u.drawing);
          }
        } else {
          const updated = moveDrawingByDelta(dr.origDrawing, deltaBars, deltaPrice, bars, g);
          onUpdateDrawingLive(idx, dr.drawingId, updated);
        }
      } else {
        dr.moved = true;
        const snap = getSnapped(x, y, dr.drawingId);
        if (snap) {
          const orig = dr.origDrawing;
          const next: DrawingObject = { ...orig };
          if (dr.handleIndex === -1) {
            next.stopPrice = snap.price;
          } else if (dr.handleIndex === -2) {
            next.targetPrice = snap.price;
          } else if (dr.handleIndex === 0) {
            next.i1 = snap.barIdx;
            next.p1 = snap.price;
            next.t1 = snap.ts;
            next.usesInterpolatedTime = snap.interpolated || orig.usesInterpolatedTime;
          } else if (dr.handleIndex === 1) {
            next.i2 = snap.barIdx;
            next.p2 = snap.price;
            next.t2 = snap.ts;
            next.usesInterpolatedTime = snap.interpolated || orig.usesInterpolatedTime;
          } else if (dr.handleIndex >= 2 && orig.points) {
            const ptIdx = orig.tool === 'polyline' || orig.tool === 'polygon' ? dr.handleIndex : dr.handleIndex - 2;
            next.points = orig.points.map((pt, i) =>
              i === ptIdx ? { i: snap.barIdx, p: snap.price, t: snap.ts, interpolated: snap.interpolated } : pt
            );
          }
          if (orig.tool === 'polyline' || orig.tool === 'polygon' || orig.tool === 'path') {
            if (orig.points && dr.handleIndex >= 0 && dr.handleIndex < orig.points.length) {
              next.points = orig.points.map((pt, i) =>
                i === dr.handleIndex ? { i: snap.barIdx, p: snap.price, t: snap.ts, interpolated: snap.interpolated } : pt
              );
            }
          }
          if (orig.tool === 'bar_pattern' && (dr.handleIndex === 0 || dr.handleIndex === 1)) {
            next.patternBars = extractBarPatternSnapshot(bars, next.i1, next.i2);
          }
          if (orig.tool === 'ghost_feed') {
            const count = Math.max(6, Math.min(60, Math.abs(next.i2 - next.i1) || orig.ghostConfig?.count || 16));
            const vol = orig.ghostConfig?.volatility ?? 0.012;
            const seed = orig.ghostConfig?.seed ?? 1337;
            next.ghostConfig = { count, volatility: vol, seed };
            next.ghostBars = generateGhostFeedBars(next.p1, next.p2, count, vol, seed);
          }
          onUpdateDrawingLive(idx, dr.drawingId, next);
          if (snap.snapped) {
            snapIndicatorRef.current = {
              x: g.idxToX ? g.idxToX(snap.barIdx) : x,
              y: g.yToPx(snap.price),
              label: snap.snapKind || 'SNAP',
              interpolated: snap.interpolated,
            };
          } else {
            snapIndicatorRef.current = null;
          }
        }
      }
      dirtyLayersRef.current.layer1 = true;
      dirtyLayersRef.current.layer2 = true;
      scheduleDraw();
      return;
    }

    // Magnet hover preview when drawing tool active
    if (tool !== 'cursor' && magnetMode !== 'off') {
      const snap = getSnapped(x, y);
      if (snap && snap.snapped) {
        snapIndicatorRef.current = {
          x: g.idxToX ? g.idxToX(snap.barIdx) : x,
          y: g.yToPx(snap.price),
          label: snap.snapKind || 'SNAP',
          interpolated: snap.interpolated,
        };
      } else {
        snapIndicatorRef.current = null;
      }
    } else {
      snapIndicatorRef.current = null;
    }

    // Pan chart (including future whitespace beyond latest bar)
    if (panState.current.active) {
      const dx = x - panState.current.startX;
      const barShift = Math.round(dx / g.stepX);
      const rawOff = panState.current.startOff - panState.current.startFutureOff + barShift;
      const maxOff = Math.max(0, bars.length - 15);
      if (rawOff < 0) {
        const nextFuture = Math.min(80, Math.abs(rawOff));
        if (nextFuture !== (chart.futureOffsetBars || 0) || chart.offset !== 0) {
          onPanZoom(idx, { offset: 0, futureOffsetBars: nextFuture }, false, null);
        }
      } else {
        const nextOff = Math.max(0, Math.min(maxOff, rawOff));
        if (nextOff !== chart.offset || (chart.futureOffsetBars || 0) !== 0) {
          const range = sync.range ? getVisibleTimeRange(bars, chart.viewCount, nextOff) : null;
          onPanZoom(idx, { offset: nextOff, futureOffsetBars: 0 }, sync.range, range);
          const projectedStart = Math.max(0, bars.length - nextOff - chart.viewCount);
          maybeTriggerLeftBackfill(projectedStart);
        }
      }
    }

    // Active drawing preview
    if (tempDrawRef.current) {
      const td = tempDrawRef.current;
      const meta = TOOL_META_MAP[td.tool];
      const snap = getSnapped(x, y);
      if (!snap) return;

      if (meta?.freehand) {
        brushPointsRef.current.push({ i: snap.barIdx, p: snap.price, t: snap.ts, interpolated: snap.interpolated });
        tempDrawRef.current = { ...td, points: brushPointsRef.current.slice() };
      } else if (meta?.multiVertex) {
        tempDrawRef.current = {
          ...td,
          points: [
            ...multiStepClicksRef.current,
            { i: snap.barIdx, p: snap.price, t: snap.ts, interpolated: snap.interpolated },
          ],
        };
      } else if (meta && meta.anchors >= 3 && !meta.multiVertex && multiStepClicksRef.current.length >= 2) {
        tempDrawRef.current = {
          ...td,
          points: [
            ...multiStepClicksRef.current.slice(2),
            { i: snap.barIdx, p: snap.price, t: snap.ts, interpolated: snap.interpolated },
          ],
        };
      } else {
        const ghostCount =
          td.tool === 'ghost_feed' ? Math.max(6, Math.min(60, Math.abs(snap.barIdx - td.i1) || td.ghostConfig?.count || 16)) : 0;
        tempDrawRef.current = {
          ...td,
          i2: snap.barIdx,
          p2: snap.price,
          t2: snap.ts,
          usesInterpolatedTime: td.usesInterpolatedTime || snap.interpolated,
          ...(td.tool === 'ghost_feed'
            ? {
                ghostConfig: {
                  count: ghostCount,
                  volatility: td.ghostConfig?.volatility ?? 0.012,
                  seed: td.ghostConfig?.seed ?? 1337,
                },
                ghostBars: generateGhostFeedBars(
                  td.p1,
                  snap.price,
                  ghostCount,
                  td.ghostConfig?.volatility ?? 0.012,
                  td.ghostConfig?.seed ?? 1337
                ),
              }
            : {}),
          ...(td.tool === 'long_pos' || td.tool === 'short_pos' ? { targetPrice: snap.price } : {}),
        };
      }
      dirtyLayersRef.current.layer2 = true;
      scheduleDraw();
    } else {
      dirtyLayersRef.current.layer2 = true;
      scheduleDraw();
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const g = geomRef.current;
    const canvas = canvasLayer2Ref.current;
    if (!g || !canvas) return;
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left;

    // Double-click right price axis resets auto-scale
    if (x > g.plotW) {
      onPanZoom(idx, { autoScale: true, scaleMult: 1, scaleConfig: { ...(chart.scaleConfig || {}), autoScale: true, manualMin: null, manualMax: null } }, false, null);
      return;
    }

    // Finalize multi-vertex tool on double click (dedup browser double-mousedown trailing point)
    if (tempDrawRef.current) {
      const meta = TOOL_META_MAP[tempDrawRef.current.tool];
      if (meta?.multiVertex && multiStepClicksRef.current.length >= 2) {
        const pts = multiStepClicksRef.current.slice();
        if (pts.length >= 3) {
          const last = pts[pts.length - 1];
          const prev = pts[pts.length - 2];
          if (last.i === prev.i && Math.abs(last.p - prev.p) < 1e-9) {
            pts.pop();
          }
        }
        const fin: DrawingObject = { ...tempDrawRef.current, points: pts };
        tempDrawRef.current = null;
        multiStepClicksRef.current = [];
        onAddDrawing(idx, fin, !stayInDrawMode);
      }
    }
  };

  const handleMouseLeave = () => {
    snapIndicatorRef.current = null;
    setHoveredAlertTip(null);
    setHoveredEventTip(null);
    setHoveredReplayTip(null);
    transientInteractionStore.clearHover(chart.id);
    if (sync.crosshair) transientInteractionStore.clearSharedCrosshair();
    dirtyLayersRef.current.layer2 = true;
    scheduleDraw();
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!onQuickCreateAlertAtPrice) return;
    const g = geomRef.current;
    const canvas = canvasLayer2Ref.current;
    if (!g || !canvas) return;
    e.preventDefault();
    onFocus(idx);
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    if (x > g.plotW || y > g.mainH) return;
    const price = g.pxToY(y);
    if (!Number.isFinite(price) || price <= 0) return;
    setCtxMenu({
      x: Math.min(Math.max(8, x), Math.max(8, r.width - 230)),
      y: Math.min(Math.max(8, y), Math.max(8, r.height - 120)),
      price,
    });
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const canvas = canvasLayer2Ref.current;
    const g = geomRef.current;
    if (!canvas) return;
    const r = canvas.getBoundingClientRect();
    const mx = e.clientX - r.left;
    if (g && mx > g.plotW) {
      const nextMult = Math.max(0.25, Math.min(5.0, (chart.scaleMult || 1) * (e.deltaY > 0 ? 1.12 : 0.89)));
      onPanZoom(idx, { autoScale: false, scaleMult: nextMult, scaleConfig: { ...(chart.scaleConfig || {}), autoScale: false, scaleMult: nextMult } }, false, null);
      return;
    }
    const delta = e.deltaY > 0 ? 16 : -16;
    const nextCount = Math.max(20, Math.min(450, chart.viewCount + delta));
    const range = sync.range ? getVisibleTimeRange(bars, nextCount, chart.offset) : null;
    onPanZoom(idx, { viewCount: nextCount }, sync.range, range);
    if (g) maybeTriggerLeftBackfill(bars.length - chart.offset - nextCount);
  };

  const effMkt = adapter.getEffectiveMarket(chart.marketType);
  const sState = adapter.getSeriesState(
    seriesKeyOf(effMkt, chart.symbol, chart.tf, chart.seriesType, chart.contractType, chart.pair)
  );
  const isResampled = CUSTOM_RESAMPLED_TIMEFRAMES.includes(chart.tf);
  const priceDecOverride =
    effectiveAppearance?.priceDecimalsMode === 'fixed2'
      ? 2
      : effectiveAppearance?.priceDecimalsMode === 'fixed4'
        ? 4
        : effectiveAppearance?.priceDecimalsMode === 'fixed6'
          ? 6
          : undefined;
  const freshnessLabel =
    showDataFreshness && sState?.lastSyncMs
      ? (() => {
          const ageSec = Math.max(0, Math.round((Date.now() - sState.lastSyncMs) / 1000));
          return ageSec < 60 ? `${ageSec}s ago` : `${Math.round(ageSec / 60)}m ago`;
        })()
      : null;
  const fpQuality = chart.showFootprint
    ? adapter.getTradeDataQuality(chart.symbol, chart.marketType)
    : null;
  const scrolledAway = chart.offset > 0 || (chart.futureOffsetBars || 0) > 0;
  const showRealQuote =
    !isReplayActive &&
    liveOrderBook &&
    liveOrderBook.bestBid > 0 &&
    liveOrderBook.bestAsk > 0 &&
    liveOrderBook.depthMode !== 'synthetic-demo' &&
    liveOrderBook.depthMode !== 'unavailable';

  const isDemoSeries =
    bars.length > 0 &&
    bars.every((b) => b.sourceLayer === 'synthetic' || b.volumeClass === 'SYNTHETIC_DEMO');

  const titleVisible = effectiveAppearance?.showTitle !== false;
  const statusVisible = effectiveAppearance?.showStatusLine !== false;

  return (
    /* biome-ignore lint/a11y/noStaticElementInteractions: chart pane container tracks mouse focus for multi-chart workspace */
    <div
      className={`chart-cell ${focused ? 'focused' : ''}`}
      data-render={renderNonce}
      role="presentation"
      onMouseDown={() => onFocus(idx)}
    >
      <div className="chart-hdr">
        <div className="chart-hdr-left">
          {titleVisible && <span className="chart-hdr-sym">{chart.symbol}</span>}
          {titleVisible && (
            <span className="muted" style={{ fontSize: 11 }}>
              {effMkt.toUpperCase()} · {chart.tf} · {tzLabel}
            </span>
          )}
          {preferredResamplingLabel && isResampled && (
            <span className="na-badge" style={{ fontSize: 11, padding: '0 4px' }}>RESAMPLED</span>
          )}
          {isDemoSeries && (
            <span
              className="na-badge"
              style={{
                fontSize: 10,
                padding: '0 5px',
                color: '#F59E0B',
                borderColor: 'rgba(245,158,11,0.55)',
                background: 'rgba(245,158,11,0.12)',
                fontWeight: 600,
              }}
              title="Simulated sample preview data — not live, delayed, or historical market prices."
            >
              DEMO · SAMPLE DATA
            </span>
          )}
          {transformedLabel && (
            <span className="na-badge" style={{ fontSize: 11, padding: '0 4px', color: '#E2A856', borderColor: 'rgba(226,168,86,0.4)' }} title={transformedLabel}>
              DERIVED
            </span>
          )}
          {fpQuality && (
            <span
              className="na-badge"
              style={{
                fontSize: 11,
                padding: '0 4px',
                ...(fpQuality.connectionState === 'live-sync'
                  ? { color: '#38BDF8', borderColor: 'rgba(56,189,248,0.4)' }
                  : fpQuality.completeness === 'partial'
                    ? { color: '#F59E0B', borderColor: 'rgba(245,158,11,0.4)' }
                    : undefined),
              }}
              title={fpQuality.notes[0] || `Footprint data quality: ${fpQuality.connectionState}`}
            >
              {fpQuality.isSynthetic
                ? 'FP SYNTH'
                : fpQuality.connectionState === 'live-sync'
                  ? 'FP LIVE'
                  : fpQuality.completeness === 'unavailable'
                    ? 'FP N/A'
                    : 'FP PARTIAL'}
            </span>
          )}
          {freshnessLabel && (
            <span className="muted mono" style={{ fontSize: 11 }} title="Time since last data sync">
              {freshnessLabel}
            </span>
          )}
          {sState?.loadingMore && <span className="muted" style={{ fontSize: 11 }}>Loading history…</span>}
          {statusVisible && showOhlc && (
            <ChartOhlcDisplay
              chartId={chart.id}
              symbol={chart.symbol}
              bars={bars}
              priceDecOverride={priceDecOverride}
              adapterMode={adapter.mode}
              isReplayActive={isReplayActive}
              liveOrderBook={liveOrderBook}
              showRealQuote={Boolean(showSpread && showRealQuote)}
              showDataQualityFlags={showDataQualityFlags}
            />
          )}
        </div>
        <div className="chart-hdr-right">
          {scrolledAway && (
            <button type="button"
              onClick={(e) => {
                e.stopPropagation();
                onPanZoom(idx, { offset: 0, futureOffsetBars: 0 }, false, null);
              }}
              title="Return to Latest Bar (End)"
              style={{ color: 'var(--brass-bright)' }}
            >
              ⇥ Live
            </button>
          )}
          <button type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRequestMoreHistory(idx);
            }}
            title="Load Older Historical Bars (Archive + REST)"
          >
            ⇤ Hist
          </button>
          <button type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenIndicators(idx);
            }}
            title="Indicators"
          >
            ƒx
          </button>
          {onOpenSettings && (
            <button type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenSettings(idx);
              }}
              aria-label="Chart Settings"
              title="Chart Settings Centre"
              style={{ display: 'inline-flex', alignItems: 'center' }}
            >
              <Settings size={11} />
            </button>
          )}
          <button type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleMaximize(chart.id);
            }}
            aria-label={isMaximized ? 'Restore Layout' : 'Maximize Chart'}
            title={isMaximized ? 'Restore Layout (Alt+Enter)' : 'Maximize Chart (Alt+Enter)'}
            style={{ display: 'inline-flex', alignItems: 'center' }}
          >
            {isMaximized ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
          </button>
          <button type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDuplicate(idx);
            }}
            aria-label="Duplicate Chart"
            title="Duplicate"
            style={{ display: 'inline-flex', alignItems: 'center' }}
          >
            <Copy size={10} />
          </button>
          {totalVisible > 1 && (
            <button type="button"
              onClick={(e) => {
                e.stopPropagation();
                onClose(idx);
              }}
              aria-label="Remove Chart"
              title="Remove"
              style={{ display: 'inline-flex', alignItems: 'center' }}
            >
              <X size={11} />
            </button>
          )}
        </div>
      </div>

      <div className="ind-badges">
        {badges.map((b) => (
          <button
            key={`${b.name}_${b.color}`}
            type="button"
            className="ind-badge"
            onClick={(e) => {
              e.stopPropagation();
              onOpenIndicators(idx);
            }}
            title="Click to view or configure indicator"
            style={{ cursor: 'pointer', border: 'none' }}
          >
            <span style={{ color: b.color }}>{b.name}</span>
            <span className="mono muted">{b.val}</span>
          </button>
        ))}
      </div>

      <div className="chart-canvas-wrap relative" ref={wrapRef}>
        <canvas
          ref={canvasLayer0Ref}
          className="pointer-events-none absolute inset-0"
          style={{ width: '100%', height: '100%', display: 'block', zIndex: 0 }}
        />
        <canvas
          ref={canvasLayer1Ref}
          className="pointer-events-none absolute inset-0"
          style={{ width: '100%', height: '100%', display: 'block', zIndex: 1 }}
        />
        <canvas
          ref={canvasLayer2Ref}
          className="absolute inset-0"
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onDoubleClick={handleDoubleClick}
          onMouseLeave={handleMouseLeave}
          onContextMenu={handleContextMenu}
          onWheel={handleWheel}
          style={{
            width: '100%',
            height: '100%',
            display: 'block',
            zIndex: 2,
            cursor: hoveredAlertTip
              ? 'pointer'
              : tool === 'cursor'
                ? 'crosshair'
                : tool === 'eraser'
                  ? 'not-allowed'
                  : 'cell',
          }}
        />
        {isDemoSeries && (
          <div
            role="status"
            className="pointer-events-none absolute inset-x-0 top-2 flex justify-center"
            style={{ zIndex: 3 }}
            aria-label="Demo sample data notice"
          >
            <span
              style={{
                fontSize: 10,
                letterSpacing: '0.06em',
                fontWeight: 600,
                color: 'rgba(245, 158, 11, 0.92)',
                background: 'rgba(11, 17, 30, 0.78)',
                border: '1px solid rgba(245, 158, 11, 0.35)',
                borderRadius: 4,
                padding: '2px 8px',
              }}
            >
              DEMO / SAMPLE DATA — NOT LIVE OR HISTORICAL PRICES
            </span>
          </div>
        )}
        {hoveredAlertTip && !ctxMenu && (
          <div
            className="pointer-events-none absolute z-20 rounded border border-amber-500/40 bg-[#0B1221]/95 px-2.5 py-1 text-[11px] text-slate-200 shadow-lg mono"
            style={{
              left: Math.max(8, Math.min(hoveredAlertTip.x - 140, 420)),
              top: Math.max(8, hoveredAlertTip.y - 30),
            }}
          >
            {hoveredAlertTip.text} · Click to edit
          </div>
        )}
        {hoveredEventTip && !ctxMenu && (
          <div
            className="pointer-events-none absolute z-20 rounded border border-rose-500/40 bg-[#0B1221]/95 px-3 py-2 text-[11.5px] text-slate-200 shadow-xl whitespace-pre-line font-sans leading-snug max-w-xs"
            style={{
              left: Math.max(8, Math.min(hoveredEventTip.x - 120, 380)),
              top: Math.max(8, hoveredEventTip.y - 48),
            }}
          >
            {hoveredEventTip.text}
            <div className="text-[11px] text-rose-300 font-semibold mt-1">Click pin to inspect event & configure alerts</div>
          </div>
        )}
        {hoveredReplayTip && !ctxMenu && (
          <div
            className="pointer-events-none absolute z-20 rounded border border-amber-400/45 bg-[#0C0B14]/95 px-3 py-2 text-[11.5px] text-slate-200 shadow-xl whitespace-pre-line font-sans leading-snug max-w-xs"
            style={{
              left: Math.max(8, Math.min(hoveredReplayTip.x - 100, 420)),
              top: Math.max(8, hoveredReplayTip.y - 54),
            }}
          >
            {hoveredReplayTip.text}
          </div>
        )}
        {ctxMenu && onQuickCreateAlertAtPrice && (
          <div
            role="menu"
            onMouseDown={(e) => e.stopPropagation()}
            className="absolute z-30 w-56 rounded border border-[var(--border-strong)] bg-[var(--bg-panel)] p-1 shadow-xl text-[12px]"
            style={{ left: ctxMenu.x, top: ctxMenu.y }}
          >
            <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 border-b border-[var(--border)] mb-1 flex justify-between">
              <span>{chart.symbol} Alert Level</span>
              <span className="mono text-amber-300">
                {fmtPx(ctxMenu.price, chart.symbol, priceDecOverride)}
              </span>
            </div>
            <button type="button"
              className="w-full text-left px-2 py-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--bull)] flex items-center justify-between"
              onClick={() => {
                const px = ctxMenu.price;
                setCtxMenu(null);
                onQuickCreateAlertAtPrice(chart, px, 'cross_above');
              }}
            >
              <span>🔔 Alert Crossing Above</span>
              <span className="mono text-[11px]">{fmtPx(ctxMenu.price, chart.symbol, priceDecOverride)}</span>
            </button>
            <button type="button"
              className="w-full text-left px-2 py-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--bear)] flex items-center justify-between"
              onClick={() => {
                const px = ctxMenu.price;
                setCtxMenu(null);
                onQuickCreateAlertAtPrice(chart, px, 'cross_below');
              }}
            >
              <span>🔔 Alert Crossing Below</span>
              <span className="mono text-[11px]">{fmtPx(ctxMenu.price, chart.symbol, priceDecOverride)}</span>
            </button>
            <button type="button"
              className="w-full text-left px-2 py-1.5 rounded hover:bg-[var(--bg-hover)] text-sky-300 border-t border-[var(--border)] mt-1 pt-1.5"
              onClick={() => {
                const px = ctxMenu.price;
                setCtxMenu(null);
                onQuickCreateAlertAtPrice(chart, px, 'builder');
              }}
            >
              ⚙ Open Alert Builder at Level…
            </button>
          </div>
        )}
      </div>
    </div>
  );
});

interface ChartGridProps {
  layout: LayoutCount;
  charts: ChartConfig[];
  focusedIdx: number;
  maximizedChartId: string | null;
  adapter: MarketDataAdapter;
  getDisplayBars: (chart: ChartConfig) => Bar[];
  tool: DrawingTool;
  magnetMode: MagnetMode;
  snapTargets: SnapTarget[];
  stayInDrawMode: boolean;
  showDrawings: boolean;
  showVP: boolean;
  showSessions: boolean;
  selectedDrawingIdsByChart: Record<string, number[]>;
  appearance?: Partial<ChartAppearancePrefs>;
  showDataFreshness?: boolean;
  showDataQualityFlags?: boolean;
  preferredResamplingLabel?: boolean;
  sync: SyncState;
  sharedCrosshair: SharedCrosshairState | null;
  renderNonce: number;
  registerCanvas: (chartId: string, canvas: ChartLayerCanvases | HTMLCanvasElement | null) => void;
  onFocus: (idx: number) => void;
  onToggleMaximize: (chartId: string) => void;
  onOpenIndicators: (idx: number) => void;
  onOpenSettings?: (idx: number) => void;
  onDuplicate: (idx: number) => void;
  onClose: (idx: number) => void;
  onHoverBarChange: (idx: number, barIdx: number | null, hoverY: number | null) => void;
  onSharedCrosshair: (val: SharedCrosshairState | null) => void;
  onPanZoom: (
    idx: number,
    updates: Partial<ChartConfig>,
    applySyncRange?: boolean,
    visibleRange?: VisibleTimeRange | null
  ) => void;
  onSelectDrawings: (idx: number, ids: number[]) => void;
  onAddDrawing: (idx: number, d: DrawingObject, resetTool: boolean) => void;
  onDeleteDrawingById?: (idx: number, drawingId: number) => void;
  onBeginDrawingEdit: (idx: number) => void;
  onUpdateDrawingLive: (idx: number, drawingId: number, updated: DrawingObject) => void;
  onUpdateDrawingsLive?: (idx: number, updates: Array<{ id: number; drawing: DrawingObject }>) => void;
  onRequestMoreHistory: (idx: number) => void;
  institutionalAlerts?: InstitutionalAlert[];
  alertHistory?: AlertTriggerEvent[];
  onEditAlert?: (alert: InstitutionalAlert) => void;
  onQuickCreateAlertAtPrice?: (
    chart: ChartConfig,
    price: number,
    mode: 'cross_above' | 'cross_below' | 'builder'
  ) => void;
  economicEvents?: CalendarEvent[];
  showEconomicEvents?: boolean;
  onInspectEconomicEvent?: (event: CalendarEvent) => void;
  isReplayActive?: boolean;
  getReplayMarkers?: (chart: ChartConfig) => ChartReplayMarkerOverlay[];
  onInspectReplayMarker?: (marker: ChartReplayMarkerOverlay) => void;
  showOhlc?: boolean;
  showSpread?: boolean;
}

export const ChartGrid: React.FC<ChartGridProps> = ({
  layout,
  charts,
  focusedIdx,
  maximizedChartId,
  adapter,
  getDisplayBars,
  tool,
  magnetMode,
  snapTargets,
  stayInDrawMode,
  showDrawings,
  showVP,
  showSessions,
  selectedDrawingIdsByChart,
  appearance,
  showDataFreshness,
  showDataQualityFlags,
  preferredResamplingLabel,
  sync,
  sharedCrosshair,
  renderNonce,
  registerCanvas,
  onFocus,
  onToggleMaximize,
  onOpenIndicators,
  onOpenSettings,
  onDuplicate,
  onClose,
  onHoverBarChange,
  onSharedCrosshair,
  onPanZoom,
  onSelectDrawings,
  onAddDrawing,
  onDeleteDrawingById,
  onBeginDrawingEdit,
  onUpdateDrawingLive,
  onUpdateDrawingsLive,
  onRequestMoreHistory,
  institutionalAlerts,
  alertHistory,
  onEditAlert,
  onQuickCreateAlertAtPrice,
  economicEvents,
  showEconomicEvents,
  onInspectEconomicEvent,
  isReplayActive = false,
  getReplayMarkers,
  onInspectReplayMarker,
  showOhlc = true,
  showSpread = true,
}) => {
  const gridRef = useRef<HTMLDivElement>(null);
  const [colWidthsByCols, setColWidthsByCols] = useState<Record<number, number[]>>({
    2: [50, 50],
    3: [33.333, 33.334, 33.333],
    4: [25, 25, 25, 25],
  });
  const [rowSplit, setRowSplit] = useState<number>(50);

  const visible = layout === 1 ? [charts[focusedIdx] || charts[0]].filter(Boolean) : charts.slice(0, layout);
  const maxChart = maximizedChartId ? visible.find((c) => c.id === maximizedChartId) : null;
  const displayCharts = maxChart ? [maxChart] : visible;

  const cols = maxChart ? 1 : layout === 1 ? 1 : layout === 2 ? 2 : layout === 4 ? 2 : layout === 6 ? 3 : 4;
  const rows = maxChart ? 1 : Math.ceil(layout / cols);

  const activeColWidths =
    !maxChart && cols > 1
      ? colWidthsByCols[cols] && colWidthsByCols[cols].length === cols
        ? colWidthsByCols[cols]
        : Array.from({ length: cols }, () => 100 / cols)
      : [100];

  const gridTemplateColumns =
    !maxChart && cols > 1
      ? activeColWidths.map((w) => `${w.toFixed(3)}%`).join(' ')
      : 'repeat(1, 1fr)';
  const gridTemplateRows =
    !maxChart && rows === 2 ? `${rowSplit}% ${100 - rowSplit}%` : `repeat(${rows}, 1fr)`;

  const startColDividerDrag = (divIdx: number) => (e: React.MouseEvent) => {
    e.preventDefault();
    const container = gridRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const startWidths = activeColWidths.slice();
    const leftBase = startWidths.slice(0, divIdx).reduce((sum, w) => sum + w, 0);
    const pairSum = startWidths[divIdx] + startWidths[divIdx + 1];
    const minPct = Math.min(14, pairSum / 2);

    const onMove = (ev: MouseEvent) => {
      const pointerPct = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 100;
      const nextLeft = Math.max(minPct, Math.min(pairSum - minPct, pointerPct - leftBase));
      const nextRight = pairSum - nextLeft;
      const nextWidths = startWidths.slice();
      nextWidths[divIdx] = nextLeft;
      nextWidths[divIdx + 1] = nextRight;
      setColWidthsByCols((prev) => ({ ...prev, [cols]: nextWidths }));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const resetColWidths = () => {
    if (cols <= 1) return;
    setColWidthsByCols((prev) => ({
      ...prev,
      [cols]: Array.from({ length: cols }, () => 100 / cols),
    }));
  };

  const startRowDividerDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = gridRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const onMove = (ev: MouseEvent) => {
      const pct = ((ev.clientY - rect.top) / Math.max(1, rect.height)) * 100;
      setRowSplit(Math.max(20, Math.min(80, pct)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const colDividers: Array<{ id: string; idx: number; leftPct: number }> = [];
  if (!maxChart && cols > 1) {
    let acc = 0;
    for (let i = 0; i < cols - 1; i++) {
      acc += activeColWidths[i];
      colDividers.push({ id: `col-div-${cols}-${i}`, idx: i, leftPct: acc });
    }
  }

  return (
    <div
      ref={gridRef}
      className="mevo-chart-grid relative"
      style={{
        gridTemplateColumns,
        gridTemplateRows,
      }}
    >
      {displayCharts.map((chart) => {
        const realIdx = charts.findIndex((c) => c.id === chart.id);
        const idx = realIdx >= 0 ? realIdx : 0;
        return (
          <ChartCell
            key={chart.id}
            chart={chart}
            idx={idx}
            focused={idx === focusedIdx}
            isMaximized={Boolean(maxChart)}
            totalVisible={visible.length}
            bars={getDisplayBars(chart)}
            adapter={adapter}
            tool={tool}
            magnetMode={magnetMode}
            snapTargets={snapTargets}
            stayInDrawMode={stayInDrawMode}
            showDrawings={showDrawings}
            showVP={showVP}
            showSessions={showSessions}
            selectedDrawingIds={selectedDrawingIdsByChart[chart.id] || []}
            appearance={appearance}
            showDataFreshness={showDataFreshness}
            showDataQualityFlags={showDataQualityFlags}
            preferredResamplingLabel={preferredResamplingLabel}
            sync={sync}
            sharedCrosshair={sharedCrosshair}
            renderNonce={renderNonce}
            registerCanvas={registerCanvas}
            onFocus={onFocus}
            onToggleMaximize={onToggleMaximize}
            onOpenIndicators={onOpenIndicators}
            onOpenSettings={onOpenSettings}
            onDuplicate={onDuplicate}
            onClose={onClose}
            onHoverBarChange={onHoverBarChange}
            onSharedCrosshair={onSharedCrosshair}
            onPanZoom={onPanZoom}
            onSelectDrawings={onSelectDrawings}
            onAddDrawing={onAddDrawing}
            onDeleteDrawingById={onDeleteDrawingById}
            onBeginDrawingEdit={onBeginDrawingEdit}
            onUpdateDrawingLive={onUpdateDrawingLive}
            onUpdateDrawingsLive={onUpdateDrawingsLive}
            onRequestMoreHistory={onRequestMoreHistory}
            institutionalAlerts={institutionalAlerts}
            alertHistory={alertHistory}
            onEditAlert={onEditAlert}
            onQuickCreateAlertAtPrice={onQuickCreateAlertAtPrice}
            economicEvents={economicEvents}
            showEconomicEvents={showEconomicEvents}
            onInspectEconomicEvent={onInspectEconomicEvent}
            isReplayActive={isReplayActive}
            replayMarkers={getReplayMarkers ? getReplayMarkers(chart) : undefined}
            onInspectReplayMarker={onInspectReplayMarker}
            showOhlc={showOhlc}
            showSpread={showSpread}
          />
        );
      })}

      {/* Drag-to-resize dividers for 2-, 3-, and 4-column layouts & 2-row layouts */}
      {!maxChart &&
        colDividers.map((div) => (
          /* biome-ignore lint/a11y/useSemanticElements: interactive drag-to-resize ARIA splitter cannot use static hr */
          <div
            key={div.id}
            role="separator"
            aria-orientation="vertical"
            onMouseDown={startColDividerDrag(div.idx)}
            onDoubleClick={resetColWidths}
            title="Drag to resize columns (double-click to equalize)"
            className="absolute top-0 bottom-0 z-20 w-1.5 -ml-[3px] cursor-col-resize hover:bg-[var(--brass)]/40 transition-colors"
            style={{ left: `${div.leftPct}%` }}
          />
        ))}
      {!maxChart && rows === 2 && (
        /* biome-ignore lint/a11y/useSemanticElements: interactive drag-to-resize ARIA splitter cannot use static hr */
        <div
          role="separator"
          aria-orientation="horizontal"
          onMouseDown={startRowDividerDrag}
          onDoubleClick={() => setRowSplit(50)}
          title="Drag to resize rows (double-click to reset)"
          className="absolute left-0 right-0 z-20 h-1.5 -mt-[3px] cursor-row-resize hover:bg-[var(--brass)]/40 transition-colors"
          style={{ top: `${rowSplit}%` }}
        />
      )}
    </div>
  );
};
