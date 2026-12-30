import React, { useEffect, useState } from 'react';
import {
  ArrowDownToLine,
  Crosshair,
  ExternalLink,
  Monitor,
  RefreshCw,
  RotateCcw,
  Settings,
  Star,
  X,
} from 'lucide-react';
import { fmtPx, MarketDataAdapter } from '../engine/marketData';
import { analyzeOrderFlowSignals, computeOrderFlowAnalytics } from '../engine/orderflow/cvdAndSignals';
import {
  aggregateFootprintBars,
  DEFAULT_FOOTPRINT_SETTINGS,
  inferBaseTickSize,
} from '../engine/orderflow/footprint';
import {
  DEFAULT_TAPE_FILTERS,
  filterAndEnrichTape,
  loadTapeFilters,
  saveTapeFilters,
} from '../engine/orderflow/tape';
import { computeTradeVolumeProfile } from '../engine/orderflow/volumeProfile';
import { evaluateCvdWindow } from '../engine/quant/agents';
import {
  DEFAULT_WATCHLIST_PREFS,
  loadFavorites,
  loadWatchlistPrefs,
  saveFavorites,
  saveWatchlistPrefs,
  type WatchlistSortCol,
} from '../engine/scanner/storage';
import { TF_MS } from '../engine/timeframes';
import { ObjectTreePanel } from './ObjectTreePanel';
import { ScopeBadge } from './settings/SettingsPrimitives';
import type {
  Bar,
  ChartConfig,
  DrawingGroup,
  DrawingObject,
  FootprintSettings,
  PaperTrade,
  RightTab,
  TapeFilterConfig,
  VolumeProfileScope,
} from '../types/mevo';
import { transientInteractionStore, type ChartHoverState } from '../engine/transientStore';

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
  onToggleFootprint?: () => void;
  onUpdateFootprintSettings?: (partial: Partial<FootprintSettings>) => void;
  onDeleteDrawing: (drawIdx: number) => void;
  onEditDrawingText: (drawIdx: number, newText: string) => void;
  selectedDrawingIds?: number[];
  onSelectDrawing?: (id: number, additive?: boolean) => void;
  onUpdateDrawingById?: (id: number, patch: Partial<DrawingObject>) => void;
  onDeleteDrawingById?: (id: number) => void;
  onAddGroup?: (name: string) => void;
  onUpdateGroup?: (id: string, patch: Partial<DrawingGroup>) => void;
  onDeleteGroup?: (id: string) => void;
  onToggleIndicator?: (uid: string) => void;
  onConfigureIndicator?: (uid: string) => void;
  onRemoveIndicator?: (uid: string) => void;
  onAddPaperTrade: (side: 'LONG' | 'SHORT', qty: number, note: string) => void;
  onClosePaperTrade: (idx: number) => void;
  onUpdateJournal: (text: string) => void;
  onOpenFullScanner?: () => void;
  onOpenJournal?: () => void;
  onLogPaperTradeToJournal?: (side: 'LONG' | 'SHORT', qty: number, note: string) => void;
  onClose?: () => void;
  isUndocked?: boolean;
  onToggleUndock?: () => void;
  onPopoutToScreen?: () => void;
  onOpenSettings?: () => void;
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
  onToggleFootprint,
  onUpdateFootprintSettings,
  onDeleteDrawing,
  onEditDrawingText,
  selectedDrawingIds = [],
  onSelectDrawing,
  onUpdateDrawingById,
  onDeleteDrawingById,
  onAddGroup,
  onUpdateGroup,
  onDeleteGroup,
  onToggleIndicator,
  onConfigureIndicator,
  onRemoveIndicator,
  onAddPaperTrade,
  onClosePaperTrade,
  onUpdateJournal,
  onOpenFullScanner,
  onOpenJournal,
  onLogPaperTradeToJournal,
  onClose,
  isUndocked = false,
  onToggleUndock,
  onPopoutToScreen,
  onOpenSettings,
}) => {
  const [watchlistSettingsOpen, setWatchlistSettingsOpen] = useState(false);
  const [initialWlPrefs] = useState(() => loadWatchlistPrefs());
  const [scannerFilter, setScannerFilter] = useState<string>(initialWlPrefs.filter);
  const [scannerQuery, setScannerQuery] = useState<string>('');
  const [scannerFavOnly, setScannerFavOnly] = useState<boolean>(initialWlPrefs.favOnly);
  const [scannerFavs, setScannerFavs] = useState<string[]>(() => loadFavorites());
  const [scannerSort, setScannerSort] = useState<{ col: WatchlistSortCol; dir: 1 | -1 }>({
    col: initialWlPrefs.sortCol,
    dir: initialWlPrefs.sortDir,
  });

  useEffect(() => {
    saveWatchlistPrefs({
      filter: scannerFilter,
      favOnly: scannerFavOnly,
      sortCol: scannerSort.col,
      sortDir: scannerSort.dir,
    });
  }, [scannerFilter, scannerFavOnly, scannerSort]);
  const [refreshingScan, setRefreshingScan] = useState(false);
  const [editingDrawIdx, setEditingDrawIdx] = useState<number | null>(null);
  const [editDrawText, setEditDrawText] = useState<string>('');
  const [simQty, setSimQty] = useState<string>('0.5');
  const [simNote, setSimNote] = useState<string>('');

  const [fpSettingsOpen, setFpSettingsOpen] = useState(false);
  const [fpBackfilling, setFpBackfilling] = useState(false);
  const [vpScope, setVpScope] = useState<VolumeProfileScope>('visible');
  const [vpVaPct, setVpVaPct] = useState<number>(0.7);
  const [vpTickMult, setVpTickMult] = useState<number>(1);
  const [domTickMult, setDomTickMult] = useState<number>(1);
  const [resyncingDom, setResyncingDom] = useState(false);
  const [tapeFilterOpen, setTapeFilterOpen] = useState(false);
  const [tapeFilters, setTapeFilters] = useState<TapeFilterConfig>(() => loadTapeFilters());
  const [transientHover, setTransientHover] = useState<ChartHoverState | null>(() =>
    chart ? transientInteractionStore.getHover(chart.id) : null
  );

  useEffect(() => {
    saveTapeFilters(tapeFilters);
  }, [tapeFilters]);

  useEffect(() => {
    if (!chart?.id) return;
    return transientInteractionStore.subscribeHover(chart.id, (state) => {
      if (activeTab === 'footprint' || activeTab === 'data') {
        setTransientHover(state);
      }
    });
  }, [chart?.id, activeTab]);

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

  // Fallback snapshot refresh when Book tab is visible & WS diff-depth engine is not synchronized
  useEffect(() => {
    if (collapsed || !isBinanceLive || activeTab !== 'book') return;
    let cancelled = false;
    const pollBook = () => {
      if (cancelled) return;
      const live = adapter.getLiveOrderBookState(chart.symbol, chart.marketType);
      if (!live || live.syncStatus === 'snapshot' || live.syncStatus === 'stale') {
        void adapter.refreshMicrostructure(effMarket, chart.symbol);
      }
    };
    pollBook();
    const id = window.setInterval(pollBook, 4_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [adapter, effMarket, chart.symbol, chart.marketType, isBinanceLive, activeTab, collapsed]);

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
    if (scannerFavOnly) {
      const favSet = new Set(scannerFavs);
      rows = rows.filter((r) => favSet.has(r.symbol) || favSet.has(`${r.marketType}:${r.symbol}`));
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

    const toggleSort = (col: WatchlistSortCol) => {
      setScannerSort((prev) => ({
        col,
        dir: prev.col === col ? (prev.dir === 1 ? -1 : 1) : col === 'symbol' ? 1 : -1,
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
            {onOpenFullScanner && (
              <button type="button"
                onClick={onOpenFullScanner}
                title="Open full Multi-Market Screener & Intelligence Engine"
                style={{ fontSize: 11, padding: '1px 6px', color: 'var(--brass-bright)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 3 }}
              >
                <Crosshair size={10} /> Screener
              </button>
            )}
            <button type="button"
              className={scannerFavOnly ? 'active' : ''}
              onClick={() => setScannerFavOnly((v) => !v)}
              title="Toggle Favorites Only (Module preference)"
              aria-label="Toggle Favorites Only"
              style={{ fontSize: 11, padding: '2px 5px', color: scannerFavOnly ? 'var(--brass-bright)' : undefined, display: 'inline-flex', alignItems: 'center' }}
            >
              <Star size={11} fill={scannerFavOnly ? 'currentColor' : 'none'} />
            </button>
            {isBinanceLive && (
              <button type="button"
                onClick={() => void handleManualRefresh()}
                title="Refresh all exchange symbols & live 24h prices"
                aria-label="Refresh Watchlist"
                style={{ fontSize: 11, padding: '2px 5px', display: 'inline-flex', alignItems: 'center' }}
              >
                <RefreshCw size={10} className={refreshingScan ? 'animate-spin' : undefined} />
              </button>
            )}
            <button
              type="button"
              className={watchlistSettingsOpen ? 'active' : ''}
              onClick={() => setWatchlistSettingsOpen((v) => !v)}
              title="Watchlist Display Preferences (Module)"
              aria-label="Watchlist Display Preferences"
              style={{ fontSize: 11, padding: '2px 5px', display: 'inline-flex', alignItems: 'center' }}
            >
              <Settings size={10} />
            </button>
            <span className="na-badge">
              {meta.status === 'OFFLINE' ? 'N/A' : effMarket === 'synthetic' ? 'SIM' : tickersUpdatedAt ? 'LIVE 24H' : 'SYNCING'}
            </span>
          </div>
        </div>
        {watchlistSettingsOpen && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 5,
              padding: 6,
              marginBottom: 4,
              borderRadius: 4,
              background: 'rgba(7,11,20,0.6)',
              border: '1px solid var(--border)',
              fontSize: 11,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, paddingBottom: 4, borderBottom: '1px solid var(--border)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-secondary)' }}>
                  Watchlist Preferences
                </span>
                <ScopeBadge scope="module" label="Watchlist" />
              </div>
              <button
                type="button"
                onClick={() => {
                  setScannerFilter(DEFAULT_WATCHLIST_PREFS.filter);
                  setScannerFavOnly(DEFAULT_WATCHLIST_PREFS.favOnly);
                  setScannerSort({
                    col: DEFAULT_WATCHLIST_PREFS.sortCol,
                    dir: DEFAULT_WATCHLIST_PREFS.sortDir,
                  });
                }}
                title="Resets filter, favorites-only toggle, and sort order without deleting saved watchlists or favorites"
                style={{ fontSize: 11, padding: '1px 5px', display: 'inline-flex', alignItems: 'center', gap: 3, border: '1px solid var(--border)' }}
              >
                <RotateCcw size={9} /> Reset
              </button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
              <label className="muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                Sort By
                <select
                  value={scannerSort.col}
                  onChange={(e) =>
                    setScannerSort((prev) => ({ ...prev, col: e.target.value as WatchlistSortCol }))
                  }
                >
                  <option value="vol">Volume</option>
                  <option value="chg">24h Change %</option>
                  <option value="px">Last Price</option>
                  <option value="symbol">Symbol</option>
                </select>
              </label>
              <label className="muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                Direction
                <select
                  value={String(scannerSort.dir)}
                  onChange={(e) =>
                    setScannerSort((prev) => ({ ...prev, dir: e.target.value === '1' ? 1 : -1 }))
                  }
                >
                  <option value="-1">Descending</option>
                  <option value="1">Ascending</option>
                </select>
              </label>
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11 }}>
              <input
                type="checkbox"
                checked={scannerFavOnly}
                onChange={(e) => setScannerFavOnly(e.target.checked)}
              />
              Show favorites only (persisted)
            </label>
          </div>
        )}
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
        <div className="muted mono" style={{ fontSize: 11, display: 'flex', justifyContent: 'space-between', padding: '0 2px' }}>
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
              {displayRows.map((r) => {
                const favKey = `${r.marketType}:${r.symbol}`;
                const isFav = scannerFavs.includes(favKey) || scannerFavs.includes(r.symbol);
                const toggleFav = (e: React.MouseEvent) => {
                  e.stopPropagation();
                  setScannerFavs((prev) => {
                    const next = isFav
                      ? prev.filter((x) => x !== favKey && x !== r.symbol)
                      : [...prev, favKey];
                    saveFavorites(next);
                    return next;
                  });
                };
                return (
                <tr
                  key={favKey}
                  className={r.symbol === chart.symbol ? 'sel' : ''}
                  onClick={() => onSelectSymbol(r.symbol)}
                  style={{ cursor: 'pointer' }}
                >
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <button type="button"
                        onClick={toggleFav}
                        title={isFav ? 'Remove from favorites' : 'Add to favorites'}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          padding: 0,
                          fontSize: 11.5,
                          lineHeight: 1,
                          cursor: 'pointer',
                          color: isFav ? '#F59E0B' : 'var(--text-muted)',
                        }}
                      >
                        {isFav ? '★' : '☆'}
                      </button>
                      <strong style={{ color: 'var(--text-primary)' }}>{r.symbol}</strong>
                    </div>
                    <div className="muted" style={{ fontSize: 11, fontFamily: 'var(--font-sans)', paddingLeft: 14 }}>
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
                );
              })}
            </tbody>
          </table>
        </div>
      </>
    );
  };

  const renderFootprint = () => {
    const fpCfg: FootprintSettings = {
      ...DEFAULT_FOOTPRINT_SETTINGS,
      ...(chart.footprintSettings || {}),
    };
    const trades = adapter.getTrades(chart.symbol, chart.marketType);
    const tradeQuality = adapter.getTradeDataQuality(chart.symbol, chart.marketType);
    const symMeta = adapter.resolveSymbolMeta(chart.symbol, effMarket);
    const stepMs = TF_MS[chart.tf] || 3_600_000;

    const visBars = bars.slice(-Math.min(bars.length, chart.viewCount));
    const fpBars = aggregateFootprintBars({
      bars: visBars.length ? visBars : bars,
      trades,
      settings: fpCfg,
      stepMs,
      marketType: effMarket,
      symbol: chart.symbol,
      pricePrecision: symMeta?.pricePrecision,
      baseQuality: tradeQuality,
    });

    const analytics = computeOrderFlowAnalytics({
      bars,
      trades,
      stepMs,
      marketType: effMarket,
      symbol: chart.symbol,
      baseQuality: tradeQuality,
    });

    const signalsReport = analyzeOrderFlowSignals({
      bars: visBars.length ? visBars : bars,
      footprintBars: fpBars,
      cvdSummary: analytics,
    });

    const vpRes = computeTradeVolumeProfile({
      bars: visBars.length ? visBars : bars,
      trades,
      scope: vpScope,
      tickGroupMult: vpTickMult,
      valueAreaPct: vpVaPct,
      marketType: effMarket,
      symbol: chart.symbol,
      pricePrecision: symMeta?.pricePrecision,
      baseQuality: tradeQuality,
    });

    const effHoverIdx = transientHover?.barIdx ?? chart.hoverBarIdx;
    const hoveredBar = effHoverIdx != null ? bars[effHoverIdx] : last;
    const targetOpenTime = hoveredBar?.openTime ?? hoveredBar?.t;
    const activeFp =
      (targetOpenTime != null ? fpBars.find((f) => f.openTime === targetOpenTime) : null) ||
      fpBars[fpBars.length - 1] ||
      null;

    const simFp = effMarket === 'synthetic' ? adapter.getFootprint(chart.symbol, last, chart.marketType) : null;

    const cvdEval = evaluateCvdWindow(bars, chart.marketType || meta.marketType || 'spot', 20);
    const lastEval = last ? evaluateCvdWindow([last], chart.marketType || meta.marketType || 'spot', 1) : null;
    const isVerifiedBar = Boolean(last && lastEval?.verified);
    const isVerifiedCvd = cvdEval.verified;
    const cvd = cvdEval.cvd;

    const handleBackfillTrades = async () => {
      if (!isBinanceLive || fpBackfilling) return;
      setFpBackfilling(true);
      try {
        await adapter.ensureTradesLoaded(chart.symbol, chart.marketType, { limit: 1000 });
      } finally {
        setFpBackfilling(false);
      }
    };

    const covColor =
      activeFp?.coverageStatus === 'complete'
        ? { color: 'var(--bull)', borderColor: 'rgba(46,196,182,.35)' }
        : activeFp?.coverageStatus === 'partial'
          ? { color: '#F59E0B', borderColor: 'rgba(245,158,11,.4)' }
          : undefined;

    return (
      <>
        <div className="p-card">
          <div className="p-title" style={{ flexWrap: 'wrap', gap: 4 }}>
            <span>Footprint &amp; Order Flow</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              {onToggleFootprint && (
                <button type="button"
                  className={chart.showFootprint ? 'active' : ''}
                  onClick={onToggleFootprint}
                  style={{ fontSize: 11, padding: '1px 6px' }}
                  title="Toggle Trade-Derived Footprint directly on chart"
                >
                  {chart.showFootprint ? 'Chart FP: ON' : 'Chart FP: OFF'}
                </button>
              )}
              {isBinanceLive && (
                <button type="button"
                  onClick={() => void handleBackfillTrades()}
                  style={{ fontSize: 11, padding: '1px 6px' }}
                  title="Load latest 1,000 aggTrades via REST for historical Footprint & Volume Profile"
                >
                  {fpBackfilling ? '…' : '↻ 1k Trades'}
                </button>
              )}
              <button type="button"
                className={fpSettingsOpen ? 'active' : ''}
                onClick={() => setFpSettingsOpen((v) => !v)}
                style={{ fontSize: 11, padding: '2px 5px', display: 'inline-flex', alignItems: 'center' }}
                aria-label="Footprint Cluster Settings"
                title="Footprint Cluster Settings"
              >
                <Settings size={11} />
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 5, alignItems: 'center', marginBottom: 6 }}>
            <select
              value={fpCfg.mode}
              onChange={(e) => onUpdateFootprintSettings?.({ mode: e.target.value as FootprintSettings['mode'] })}
              style={{ flex: 1, fontSize: 11.5 }}
              title="Footprint Mode"
            >
              <option value="bid-ask">Bid × Ask</option>
              <option value="bid-ask-vol">Bid × Ask + Vol</option>
              <option value="volume">Total Volume</option>
              <option value="delta">Net Delta</option>
              <option value="delta-pct">Delta %</option>
            </select>
            <span className="na-badge" style={covColor}>
              {effMarket === 'synthetic'
                ? 'SYNTHETIC DEMO'
                : activeFp
                  ? activeFp.coverageStatus.toUpperCase()
                  : 'UNAVAILABLE'}
            </span>
          </div>

          {fpSettingsOpen && (
            <div
              style={{
                border: '1px solid var(--border)',
                borderRadius: 4,
                padding: 6,
                marginBottom: 8,
                background: 'rgba(7,11,20,0.6)',
                display: 'flex',
                flexDirection: 'column',
                gap: 5,
                fontSize: 11,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, paddingBottom: 4, borderBottom: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-secondary)' }}>
                    Footprint Settings
                  </span>
                  <ScopeBadge scope="object" label="This Chart" />
                </div>
                <button
                  type="button"
                  onClick={() => onUpdateFootprintSettings?.({ ...DEFAULT_FOOTPRINT_SETTINGS })}
                  title="Reset this chart's Footprint cluster settings to defaults"
                  style={{ fontSize: 11, padding: '1px 5px', display: 'inline-flex', alignItems: 'center', gap: 3, border: '1px solid var(--border)' }}
                >
                  <RotateCcw size={9} /> Reset
                </button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                <label className="muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  Tick Mult
                  <select
                    value={fpCfg.tickMultiplier}
                    onChange={(e) => onUpdateFootprintSettings?.({ tickMultiplier: Number(e.target.value) })}
                  >
                    {[1, 2, 5, 10, 25, 50, 100].map((m) => (
                      <option key={m} value={m}>
                        {m}×
                      </option>
                    ))}
                  </select>
                </label>
                <label className="muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  Imb Ratio
                  <select
                    value={fpCfg.imbalanceRatio}
                    onChange={(e) => onUpdateFootprintSettings?.({ imbalanceRatio: Number(e.target.value) })}
                  >
                    {[1.5, 2, 2.4, 3, 4, 5].map((r) => (
                      <option key={r} value={r}>
                        {r}×
                      </option>
                    ))}
                  </select>
                </label>
                <label className="muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  Stacked Run
                  <select
                    value={fpCfg.stackedRunLength}
                    onChange={(e) => onUpdateFootprintSettings?.({ stackedRunLength: Number(e.target.value) })}
                  >
                    {[2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        {n} levels
                      </option>
                    ))}
                  </select>
                </label>
                <label className="muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  Session
                  <select
                    value={fpCfg.sessionFilter}
                    onChange={(e) =>
                      onUpdateFootprintSettings?.({ sessionFilter: e.target.value as 'all' | 'utc-today' })
                    }
                  >
                    <option value="all">All Visible</option>
                    <option value="utc-today">UTC Today</option>
                  </select>
                </label>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                <label className="muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  Min Trade Qty
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={fpCfg.minVolumeFilter}
                    onChange={(e) =>
                      onUpdateFootprintSettings?.({ minVolumeFilter: Math.max(0, Number(e.target.value) || 0) })
                    }
                  />
                </label>
                <label className="muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  Intensity ({fpCfg.colorIntensity}%)
                  <input
                    type="range"
                    min={25}
                    max={100}
                    value={fpCfg.colorIntensity}
                    onChange={(e) => onUpdateFootprintSettings?.({ colorIntensity: Number(e.target.value) })}
                  />
                </label>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {(
                  [
                    ['showText', 'Text'],
                    ['showPoc', 'POC'],
                    ['showValueArea', 'VA'],
                    ['showImbalances', 'Imb'],
                  ] as const
                ).map(([k, lbl]) => (
                  <label key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11 }}>
                    <input
                      type="checkbox"
                      checked={fpCfg[k]}
                      onChange={(e) => onUpdateFootprintSettings?.({ [k]: e.target.checked })}
                    />
                    {lbl}
                  </label>
                ))}
              </div>
            </div>
          )}

          {effMarket === 'synthetic' && simFp ? (
            <>
              <div className="muted" style={{ fontSize: 11, marginBottom: 5 }}>
                Simulated L2 cluster demo (non-live synthetic feed).
              </div>
              {simFp.map((lv) => (
                <div key={`simfp_${lv.px}`} className="fp-row">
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
            </>
          ) : activeFp && activeFp.levels.length > 0 ? (
            <>
              <div className="kv-grid" style={{ marginBottom: 6 }}>
                <div className="kv">
                  <span>Candle</span>
                  <span>{new Date(activeFp.openTime).toISOString().slice(11, 16)} UTC</span>
                </div>
                <div className="kv">
                  <span>Trades</span>
                  <span>{activeFp.tradeCount.toLocaleString()}</span>
                </div>
                <div className="kv">
                  <span>Ask / Bid</span>
                  <span>
                    <strong className="bull">{fmtCompactVol(activeFp.totalAskVol)}</strong> /{' '}
                    <strong className="bear">{fmtCompactVol(activeFp.totalBidVol)}</strong>
                  </span>
                </div>
                <div className="kv">
                  <span>Bar Delta</span>
                  <span className={activeFp.totalDelta >= 0 ? 'bull' : 'bear'}>
                    {activeFp.totalDelta >= 0 ? '+' : ''}
                    {activeFp.totalDelta.toFixed(2)} ({activeFp.deltaPct.toFixed(1)}%)
                  </span>
                </div>
                <div className="kv">
                  <span>POC / VA</span>
                  <span>
                    {activeFp.pocPrice != null ? fmtPx(activeFp.pocPrice, chart.symbol) : '—'}
                  </span>
                </div>
                <div className="kv">
                  <span>StackedZones</span>
                  <span>
                    <span className="bull">B:{activeFp.stackedBuyZones}</span> ·{' '}
                    <span className="bear">S:{activeFp.stackedSellZones}</span>
                  </span>
                </div>
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '68px 1fr 52px',
                  fontSize: 11,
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
              <div style={{ maxHeight: 220, overflowY: 'auto' }}>
                {activeFp.levels.slice(0, 32).map((lv) => (
                  <div
                    key={lv.price}
                    className="fp-row"
                    style={{
                      borderLeft: lv.isPoc
                        ? '2px solid #F59E0B'
                        : lv.inValueArea
                          ? '2px solid rgba(96,165,250,0.45)'
                          : '2px solid transparent',
                    }}
                  >
                    <span className={lv.isPoc ? 'brass' : 'muted'}>{fmtPx(lv.price, chart.symbol)}</span>
                    <div className="fp-cluster">
                      <span
                        className={`fp-bid ${lv.imbSell ? 'fp-imb-sell' : ''}`}
                        style={lv.stackedSell ? { outline: '1px solid #E05A5A' } : undefined}
                      >
                        {lv.bidVol.toFixed(2)}
                      </span>
                      <span
                        className={`fp-ask ${lv.imbBuy ? 'fp-imb-buy' : ''}`}
                        style={lv.stackedBuy ? { outline: '1px solid #2EC4B6' } : undefined}
                      >
                        {lv.askVol.toFixed(2)}
                      </span>
                    </div>
                    <span className={`r ${lv.delta >= 0 ? 'bull' : 'bear'}`}>
                      {lv.delta >= 0 ? '+' : ''}
                      {lv.delta.toFixed(2)}
                    </span>
                  </div>
                ))}
              </div>
              {activeFp.quality.notes.length > 0 && (
                <div className="muted" style={{ fontSize: 11, marginTop: 5, lineHeight: 1.35 }}>
                  {activeFp.quality.notes[0]}
                </div>
              )}
            </>
          ) : (
            <div className="muted" style={{ fontSize: 11.5, lineHeight: 1.45 }}>
              <strong>Footprint UNAVAILABLE</strong> for hovered/latest candle ({trades.length.toLocaleString()}{' '}
              normalized aggTrades buffered). Click <strong>↻ 1k Trades</strong> or wait for live `@aggTrade` prints.
              Historical ticks prior to the fetched/streamed buffer are never fabricated.
            </div>
          )}
        </div>

        {/* Verified Exchange Kline Taker Delta summary */}
        <div className="p-card">
          <div className="p-title">
            <span>Kline Taker Flow ({chart.tf})</span>
            <span
              className="na-badge"
              style={isVerifiedBar ? { color: 'var(--bull)', borderColor: 'rgba(46,196,182,.35)' } : undefined}
            >
              {isVerifiedBar ? (meta.wsConnected ? 'VERIFIED LIVE' : 'VERIFIED REST') : 'UNAVAILABLE'}
            </span>
          </div>
          {last && isVerifiedBar ? (
            <div className="kv-grid">
              <div className="kv">
                <span>Taker Buy / Sell</span>
                <span>
                  <strong className="bull">{fmtCompactVol(last.buyVol)}</strong> /{' '}
                  <strong className="bear">{fmtCompactVol(last.sellVol)}</strong>
                </span>
              </div>
              <div className="kv">
                <span>20-Bar Taker CVD</span>
                {isVerifiedCvd && cvd != null ? (
                  <span className={cvd >= 0 ? 'bull' : 'bear'}>
                    {cvd >= 0 ? '+' : ''}
                    {fmtCompactVol(cvd)}
                  </span>
                ) : (
                  <span className="muted">UNAVAILABLE</span>
                )}
              </div>
            </div>
          ) : (
            <div className="muted" style={{ fontSize: 11 }}>
              Verified kline taker-buy delta unavailable ({cvdEval.provenance}).
            </div>
          )}
        </div>

        {/* Order-Flow Signals & Anomalies */}
        <div className="p-card">
          <div className="p-title">
            <span>Order-Flow Signals ({signalsReport.signals.length})</span>
            <span className="na-badge">HEURISTIC / OBS</span>
          </div>
          {signalsReport.unavailableReason ? (
            <div className="muted" style={{ fontSize: 11, lineHeight: 1.4 }}>
              {signalsReport.unavailableReason}
            </div>
          ) : signalsReport.signals.length === 0 ? (
            <div className="muted" style={{ fontSize: 11 }}>
              No stacked imbalances, exhaustion, absorption, or delta divergence detected in recent bars.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 190, overflowY: 'auto' }}>
              {signalsReport.signals.slice(0, 8).map((sig) => (
                <div
                  key={sig.id}
                  style={{
                    border: '1px solid rgba(148,180,230,0.12)',
                    borderRadius: 4,
                    padding: '5px 6px',
                    background: 'rgba(8,12,22,0.55)',
                    fontSize: 11,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                    <strong className={sig.direction === 'BULLISH' ? 'bull' : 'bear'}>{sig.label}</strong>
                    <span className="na-badge" style={{ fontSize: 11 }}>
                      {sig.classification === 'OBSERVATION' ? 'OBSERVATION' : 'HEURISTIC'}
                    </span>
                  </div>
                  <div className="muted mono" style={{ fontSize: 11, margin: '2px 0' }}>
                    {new Date(sig.timestampMs).toISOString().slice(11, 19)} UTC · @ {fmtPx(sig.price, chart.symbol)}
                  </div>
                  <div className="muted" style={{ fontSize: 11, lineHeight: 1.35 }}>
                    {sig.ruleSummary}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Trade-Derived vs Approx Volume Profile */}
        <div className="p-card">
          <div className="p-title" style={{ flexWrap: 'wrap', gap: 4 }}>
            <span>Volume Profile</span>
            <span
              className="na-badge"
              style={
                vpRes?.method === 'trade-derived'
                  ? { color: 'var(--bull)', borderColor: 'rgba(46,196,182,.35)' }
                  : undefined
              }
            >
              {vpRes?.method === 'trade-derived' ? 'TRADE-DERIVED' : 'CANDLE-APPROX'}
            </span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 64px 56px', gap: 4, marginBottom: 6 }}>
            <select value={vpScope} onChange={(e) => setVpScope(e.target.value as VolumeProfileScope)} style={{ fontSize: 11 }}>
              <option value="visible">Visible</option>
              <option value="session">UTC Session</option>
              <option value="developing">Developing POC</option>
              <option value="fixed">Fixed Range</option>
            </select>
            <select value={vpVaPct} onChange={(e) => setVpVaPct(Number(e.target.value))} style={{ fontSize: 11 }}>
              <option value={0.68}>VA 68%</option>
              <option value={0.7}>VA 70%</option>
              <option value={0.75}>VA 75%</option>
            </select>
            <select value={vpTickMult} onChange={(e) => setVpTickMult(Number(e.target.value))} style={{ fontSize: 11 }}>
              <option value={1}>1×</option>
              <option value={2}>2×</option>
              <option value={5}>5×</option>
            </select>
          </div>
          {vpRes ? (
            <>
              <div className="kv-grid" style={{ marginBottom: 5 }}>
                <div className="kv">
                  <span>POC</span>
                  <span className="brass">{fmtPx(vpRes.poc, chart.symbol)}</span>
                </div>
                <div className="kv">
                  <span>Trades</span>
                  <span>{vpRes.tradeCount > 0 ? vpRes.tradeCount.toLocaleString() : 'OHLC Approx'}</span>
                </div>
                <div className="kv">
                  <span>VAH</span>
                  <span>{fmtPx(vpRes.vah, chart.symbol)}</span>
                </div>
                <div className="kv">
                  <span>VAL</span>
                  <span>{fmtPx(vpRes.val, chart.symbol)}</span>
                </div>
              </div>
              {vpScope === 'developing' && vpRes.developingPocSeries.length > 0 && (
                <div className="muted mono" style={{ fontSize: 11, marginBottom: 4 }}>
                  Dev POC steps: {vpRes.developingPocSeries.slice(-4).map((p) => fmtPx(p.poc, chart.symbol)).join(' → ')}
                </div>
              )}
              <div className="muted" style={{ fontSize: 11, lineHeight: 1.35 }}>
                {vpRes.quality.notes[0]}
              </div>
            </>
          ) : (
            <div className="muted" style={{ fontSize: 11 }}>Insufficient bars to compute Volume Profile.</div>
          )}
        </div>

        {/* Trade Data Provenance */}
        <div className="p-card">
          <div className="p-title">
            <span>Order-Flow Provenance</span>
            <span className="mono muted">{tradeQuality.exchange}</span>
          </div>
          <div className="kv-grid">
            <div className="kv">
              <span>Source</span>
              <span>{tradeQuality.dataSource}</span>
            </div>
            <div className="kv">
              <span>Stream State</span>
              <span>{tradeQuality.connectionState}</span>
            </div>
            <div className="kv">
              <span>Buffered Trades</span>
              <span>{trades.length.toLocaleString()}</span>
            </div>
            <div className="kv">
              <span>Last Print</span>
              <span>{tradeQuality.eventTimeMs ? new Date(tradeQuality.eventTimeMs).toISOString().slice(11, 19) : '—'}</span>
            </div>
          </div>
        </div>
      </>
    );
  };

  const renderBook = () => {
    const baseTick = inferBaseTickSize(
      chart.symbol,
      adapter.resolveSymbolMeta(chart.symbol, effMarket)?.pricePrecision,
      last?.c
    );
    const aggStep = Number((baseTick * domTickMult).toFixed(8));
    const liveBook = adapter.getLiveOrderBookState(chart.symbol, chart.marketType, aggStep, last);
    const trades = adapter.getTrades(chart.symbol, chart.marketType);
    const legacyTape = adapter.getTimeAndSales(chart.symbol, last, chart.marketType);
    const enrichedTape = filterAndEnrichTape({
      trades,
      legacyTape,
      marketType: effMarket,
      symbol: chart.symbol,
      filters: tapeFilters,
    });

    const handleManualResync = async () => {
      if (!isBinanceLive || resyncingDom) return;
      setResyncingDom(true);
      try {
        await adapter.triggerOrderBookResync(chart.symbol, chart.marketType);
      } finally {
        setResyncingDom(false);
      }
    };

    if (!liveBook) {
      return (
        <div className="p-card">
          <div className="p-title">
            <span>Order Book &amp; Time and Sales</span>
            {isBinanceLive && (
              <button type="button"
                onClick={() => void handleManualResync()}
                style={{ fontSize: 11, padding: '1px 6px' }}
              >
                {resyncingDom ? '…' : '↻ Sync L2'}
              </button>
            )}
          </div>
          <p className="muted" style={{ fontSize: 11 }}>
            Market depth is <span className="na-badge">{isBinanceLive ? 'INITIALIZING SNAPSHOT…' : 'DATA UNAVAILABLE'}</span> ({meta.provider}).
          </p>
        </div>
      );
    }

    const asksVis = liveBook.asks.slice(0, 9);
    const bidsVis = liveBook.bids.slice(0, 9);
    const maxSz = Math.max(...asksVis.map((x) => x.sz), ...bidsVis.map((x) => x.sz), 1e-9);
    const syncColor =
      liveBook.syncStatus === 'synchronized'
        ? { color: 'var(--bull)', borderColor: 'rgba(46,196,182,.35)' }
        : liveBook.syncStatus === 'resyncing' || liveBook.syncStatus === 'stale'
          ? { color: '#F59E0B', borderColor: 'rgba(245,158,11,.4)' }
          : undefined;

    return (
      <>
        <div className="p-card">
          <div className="p-title" style={{ flexWrap: 'wrap', gap: 4 }}>
            <span>DOM / L2 Ladder</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <select
                value={domTickMult}
                onChange={(e) => setDomTickMult(Number(e.target.value))}
                style={{ fontSize: 11, padding: '0 4px' }}
                title="Price Aggregation Tick Multiplier"
              >
                {[1, 2, 5, 10, 25, 50].map((m) => (
                  <option key={m} value={m}>
                    {m}×Tick
                  </option>
                ))}
              </select>
              <span className="na-badge" style={syncColor} title={liveBook.lastError ?? liveBook.quality.notes.join(' ')}>
                {liveBook.syncStatus.toUpperCase()}
              </span>
              {isBinanceLive && (
                <button type="button"
                  onClick={() => void handleManualResync()}
                  style={{ fontSize: 11, padding: '0 5px' }}
                  title="Force Snapshot Resync"
                >
                  {resyncingDom ? '…' : '↻'}
                </button>
              )}
            </div>
          </div>

          <div className="kv-grid" style={{ marginBottom: 6 }}>
            <div className="kv">
              <span>Spread / Bps</span>
              <span>
                {fmtPx(liveBook.spread, chart.symbol)} ({liveBook.spreadBps.toFixed(1)}bp)
              </span>
            </div>
            <div className="kv">
              <span>Depth Imb</span>
              <span className={liveBook.depthImbalancePct >= 0 ? 'bull' : 'bear'}>
                {liveBook.depthImbalancePct >= 0 ? '+' : ''}
                {liveBook.depthImbalancePct.toFixed(1)}%
              </span>
            </div>
            <div className="kv">
              <span>Update ID / Gaps</span>
              <span>
                {liveBook.lastUpdateId != null ? `#${liveBook.lastUpdateId}` : '—'} ({liveBook.gapCount}g)
              </span>
            </div>
            <div className="kv">
              <span>Top-5 Conc (B/A)</span>
              <span>
                {liveBook.concentrationTop5BidPct.toFixed(0)}% / {liveBook.concentrationTop5AskPct.toFixed(0)}%
              </span>
            </div>
          </div>

          {asksVis
            .slice()
            .reverse()
            .map((a) => (
              <div key={`a_${a.px}`} className="dom-row">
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
              fontSize: 11,
            }}
          >
            {fmtPx(liveBook.mid, chart.symbol)} · {liveBook.depthMode}
          </div>
          {bidsVis.map((b) => (
            <div key={`b_${b.px}`} className="dom-row">
              <div className="dom-bar-wrap">
                <div className="dom-bar-bid" style={{ width: `${(b.sz / maxSz) * 100}%` }} />
                <div className="dom-val r">{b.sz.toFixed(3)}</div>
              </div>
              <div className="dom-px bull">{fmtPx(b.px, chart.symbol)}</div>
              <div />
            </div>
          ))}

          {liveBook.distanceBands.length > 0 && (
            <div style={{ marginTop: 6, borderTop: '1px solid var(--border)', paddingTop: 4 }}>
              <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase', marginBottom: 3 }}>
                Distance Depth Bands (Bid / Ask Qty)
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4, fontSize: 11 }} className="mono">
                {liveBook.distanceBands.map((band) => (
                  <div key={band.bps} style={{ background: 'rgba(8,12,22,0.55)', padding: '2px 4px', borderRadius: 3 }}>
                    <div className="muted">±{band.bps}bp</div>
                    <div className="bull">{fmtCompactVol(band.bidDepth)}</div>
                    <div className="bear">{fmtCompactVol(band.askDepth)}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="p-card" style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 200, overflow: 'hidden' }}>
          <div className="p-title" style={{ marginBottom: 4 }}>
            <span>Time &amp; Sales ({enrichedTape.entries.length})</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button type="button"
                className={tapeFilterOpen ? 'active' : ''}
                onClick={() => setTapeFilterOpen((v) => !v)}
                style={{ fontSize: 11, padding: '1px 5px', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                aria-label="Time and Sales Settings"
                title="Time & Sales Settings (Module)"
              >
                <Settings size={10} /> Settings
              </button>
              <span className="na-badge">{liveBook.quality.isSynthetic ? 'SIM' : trades.length ? 'AGG WS+REST' : 'REST'}</span>
            </div>
          </div>

          {tapeFilterOpen && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 5,
                marginBottom: 6,
                padding: 6,
                borderRadius: 4,
                background: 'rgba(7,11,20,0.6)',
                border: '1px solid var(--border)',
                fontSize: 11,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, paddingBottom: 4, borderBottom: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-secondary)' }}>
                    Time &amp; Sales Settings
                  </span>
                  <ScopeBadge scope="module" label="Time & Sales" />
                </div>
                <button
                  type="button"
                  onClick={() => setTapeFilters({ ...DEFAULT_TAPE_FILTERS })}
                  title="Reset Time & Sales filter defaults"
                  style={{ fontSize: 11, padding: '1px 5px', display: 'inline-flex', alignItems: 'center', gap: 3, border: '1px solid var(--border)' }}
                >
                  <RotateCcw size={9} /> Reset
                </button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4 }}>
                <label className="muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  Side
                  <select
                    value={tapeFilters.side}
                    onChange={(e) => setTapeFilters((f) => ({ ...f, side: e.target.value as TapeFilterConfig['side'] }))}
                  >
                    <option value="ALL">All Sides</option>
                    <option value="BUY">Buy Only</option>
                    <option value="SELL">Sell Only</option>
                  </select>
                </label>
                <label className="muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  Window
                  <select
                    value={tapeFilters.windowMs}
                    onChange={(e) => setTapeFilters((f) => ({ ...f, windowMs: Number(e.target.value) }))}
                  >
                    <option value={0}>All Window</option>
                    <option value={60_000}>Last 1m</option>
                    <option value={300_000}>Last 5m</option>
                    <option value={900_000}>Last 15m</option>
                  </select>
                </label>
                <label className="muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  Sort
                  <select
                    value={tapeFilters.sortBy}
                    onChange={(e) => setTapeFilters((f) => ({ ...f, sortBy: e.target.value as TapeFilterConfig['sortBy'] }))}
                  >
                    <option value="time-desc">Newest</option>
                    <option value="size-desc">Largest Qty</option>
                    <option value="value-desc">Largest Value</option>
                    <option value="time-asc">Oldest</option>
                  </select>
                </label>
                <label className="muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  Min Qty
                  <input
                    type="number"
                    min={0}
                    step="any"
                    placeholder="0"
                    value={tapeFilters.minQty || ''}
                    onChange={(e) => setTapeFilters((f) => ({ ...f, minQty: Math.max(0, Number(e.target.value) || 0) }))}
                  />
                </label>
                <label className="muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  Min $ Val
                  <input
                    type="number"
                    min={0}
                    step="any"
                    placeholder="0"
                    value={tapeFilters.minValueUsd || ''}
                    onChange={(e) =>
                      setTapeFilters((f) => ({ ...f, minValueUsd: Math.max(0, Number(e.target.value) || 0) }))
                    }
                  />
                </label>
                <label className="muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  Large Mult ×
                  <input
                    type="number"
                    min={1.5}
                    max={50}
                    step="0.5"
                    value={tapeFilters.largeTradeMult}
                    onChange={(e) =>
                      setTapeFilters((f) => ({
                        ...f,
                        largeTradeMult: Math.max(1.5, Math.min(50, Number(e.target.value) || DEFAULT_TAPE_FILTERS.largeTradeMult)),
                      }))
                    }
                  />
                </label>
              </div>
            </div>
          )}

          <div style={{ flex: 1, overflow: 'auto' }}>
            <table className="dt">
              <thead>
                <tr>
                  <th>Time</th>
                  <th className="r">Price</th>
                  <th className="r">Qty</th>
                  <th className="r">Val</th>
                  <th className="r">Side</th>
                </tr>
              </thead>
              <tbody>
                {enrichedTape.entries.slice(0, 80).map((t) => (
                  <tr
                    key={`${t.tradeId ?? `${t.ts}_${t.px}_${t.sz}_${t.side}`}_${t.aggCount}`}
                    style={
                      t.isLargeReportedTrade
                        ? { background: 'rgba(245, 158, 11, 0.09)' }
                        : undefined
                    }
                    title={
                      t.isLargeReportedTrade
                        ? `Large Reported Trade (≥ ${tapeFilters.largeTradeMult}× median notional · agg=${t.aggCount} · ${t.source})`
                        : `Source: ${t.source} · Agg trades: ${t.aggCount}`
                    }
                  >
                    <td className="muted">
                      {new Date(t.ts).toISOString().slice(11, 19)}
                      {t.isLargeReportedTrade && (
                        <span style={{ color: '#F59E0B', marginLeft: 3, fontWeight: 700 }}>★</span>
                      )}
                    </td>
                    <td className="r">{fmtPx(t.px, chart.symbol)}</td>
                    <td className="r">{t.sz}</td>
                    <td className="r muted">{fmtCompactVol(t.quoteValue)}</td>
                    <td className={`r ${t.side === 'BUY' ? 'bull' : 'bear'}`}>{t.side}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </>
    );
  };

  const renderData = () => {
    const effHoverIdx = transientHover?.barIdx ?? chart.hoverBarIdx;
    const hb = effHoverIdx != null && bars[effHoverIdx] ? bars[effHoverIdx] : last;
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

        {onSelectDrawing &&
        onUpdateDrawingById &&
        onDeleteDrawingById &&
        onAddGroup &&
        onUpdateGroup &&
        onDeleteGroup &&
        onToggleIndicator &&
        onRemoveIndicator ? (
          <ObjectTreePanel
            chart={chart}
            selectedDrawingIds={selectedDrawingIds}
            onSelectDrawing={onSelectDrawing}
            onUpdateDrawing={onUpdateDrawingById}
            onDeleteDrawing={onDeleteDrawingById}
            onAddGroup={onAddGroup}
            onUpdateGroup={onUpdateGroup}
            onDeleteGroup={onDeleteGroup}
            onToggleIndicator={onToggleIndicator}
            onConfigureIndicator={onConfigureIndicator}
            onRemoveIndicator={onRemoveIndicator}
          />
        ) : (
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
                    fontSize: 11,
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
                        style={{ flex: 1, padding: '2px 5px', fontSize: 11 }}
                        ref={(el) => {
                          if (el && document.activeElement !== el) el.focus();
                        }}
                      />
                      <button type="button"
                        className="active"
                        style={{ padding: '1px 6px', fontSize: 11 }}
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
                          <button type="button"
                            onClick={() => {
                              setEditingDrawIdx(i);
                              setEditDrawText(d.text || '');
                            }}
                            style={{ padding: '1px 4px' }}
                          >
                            ✎
                          </button>
                        )}
                        <button type="button" onClick={() => onDeleteDrawing(i)} style={{ padding: '1px 4px', color: 'var(--bear)' }}>
                          ✕
                        </button>
                      </span>
                    </>
                  )}
                </div>
              ))
            ) : (
              <div className="muted" style={{ fontSize: 11 }}>
                No drawings on this chart.
              </div>
            )}
          </div>
        )}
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
          <button type="button"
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
          <button type="button"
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
        {(onOpenJournal || onLogPaperTradeToJournal) && (
          <div style={{ display: 'flex', gap: 5, marginTop: 6 }}>
            {onOpenJournal && (
              <button type="button"
                onClick={onOpenJournal}
                style={{
                  flex: 1,
                  justifyContent: 'center',
                  fontSize: 11,
                  color: '#FBBF24',
                  background: 'rgba(251, 191, 36, 0.08)',
                  border: '1px solid rgba(251, 191, 36, 0.35)',
                }}
              >
                Open Full Journal
              </button>
            )}
            {onLogPaperTradeToJournal && (
              <button type="button"
                onClick={() => onLogPaperTradeToJournal('LONG', Math.max(0.01, parseFloat(simQty) || 0.5), simNote)}
                title="Log current setup into Trading Journal as Hypothetical Replay / Manual"
                style={{
                  fontSize: 11,
                  color: '#C4B5FD',
                  background: 'rgba(139, 92, 246, 0.1)',
                  border: '1px solid rgba(139, 92, 246, 0.35)',
                }}
              >
                + Log Long
              </button>
            )}
          </div>
        )}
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
                  fontSize: 11,
                }}
              >
                <div>
                  <strong className={t.side === 'LONG' ? 'bull' : 'bear'}>{t.side}</strong> {t.qty} {t.sym}
                  <div className="muted" style={{ fontSize: 11 }}>
                    @{fmtPx(t.entry, t.sym)}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span className={`mono ${pnl >= 0 ? 'bull' : 'bear'}`}>
                    {pnl >= 0 ? '+' : ''}
                    {pnl.toFixed(2)}
                  </span>
                  <button type="button" onClick={() => onClosePaperTrade(i)} style={{ padding: '1px 4px', fontSize: 11 }}>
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
    <aside
      className={`mevo-right-dock ${collapsed && !isUndocked ? 'collapsed' : ''} ${isUndocked ? 'is-undocked' : ''}`}
      style={isUndocked ? { width: '100%', height: '100%', border: 'none' } : { width }}
    >
      <div className="right-tabs">
        <div className="right-tab-list">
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
              type="button"
              key={id}
              className={`r-tab ${activeTab === id ? 'active' : ''}`}
              onClick={() => onTabChange(id)}
              title={title}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="right-tab-actions">
          {onOpenSettings && (
            <button
              type="button"
              className="r-tab-action"
              onClick={onOpenSettings}
              title="Sidebar & Dock Settings"
              aria-label="Sidebar & Dock Settings"
            >
              <Settings size={12} />
            </button>
          )}
          {!isUndocked && onToggleUndock && (
            <button
              type="button"
              className="r-tab-action"
              onClick={onToggleUndock}
              title="Undock Sidebar to floating window"
              aria-label="Undock Sidebar to floating window"
            >
              <ExternalLink size={12} />
            </button>
          )}
          {!isUndocked && onPopoutToScreen && (
            <button
              type="button"
              className="r-tab-action"
              onClick={onPopoutToScreen}
              title="Pop out Sidebar to separate screen"
              aria-label="Pop out Sidebar to separate screen"
            >
              <Monitor size={12} />
            </button>
          )}
          {isUndocked && onToggleUndock && (
            <button
              type="button"
              className="r-tab-action"
              onClick={onToggleUndock}
              title="Dock Sidebar back into terminal"
              aria-label="Dock Sidebar back"
            >
              <ArrowDownToLine size={12} />
            </button>
          )}
          {onClose && !isUndocked && (
            <button
              type="button"
              className="r-tab-action dock-mobile-exit"
              onClick={onClose}
              title="Close Sidebar"
              aria-label="Close Sidebar"
            >
              <X size={13} />
            </button>
          )}
        </div>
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
