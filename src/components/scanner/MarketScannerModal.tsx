/**
 * MEVO Charts — Batch 6: Market Scanner, Multi-Market Screener & Intelligence Modal
 *
 * 8 modular tabs wired to the real MarketScannerEngine, ProviderRegistry, and
 * MarketDataAdapter:
 *   1. Market Screener (search, multi-sort, grouping, column toggles, pagination, export)
 *   2. Custom Scans (nested AND/OR/NOT FilterBuilder, ranking weights, JSON I/O, AI drafts)
 *   3. Templates (10 built-in executable ScanDefinition templates)
 *   4. Watchlists (multiple named watchlists, add/remove, reorder, favorites, open in chart)
 *   5. Market Intelligence (breadth, regime distribution, heatmap, scatter, provider coverage)
 *   6. Relative Strength (benchmark comparison & timestamp-aligned correlation matrix)
 *   7. Market Regimes (multi-factor evidence score, supporting/conflicting factors)
 *   8. Scan History (immutable snapshots & diff comparator w/ mismatch warnings)
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Compass,
  Download,
  GitCompare,
  History,
  ListChecks,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Square,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { ChartConfig, MarketType, Timeframe } from '../../types/mevo';
import type { MarketDataAdapter } from '../../engine/marketData';
import {
  buildAiMarketIntelligencePrompt,
  BUILTIN_SCAN_TEMPLATES,
  compareScanSnapshots,
  computeBreadthSummary,
  computeCrossMarketCorrelationReport,
  createBlankScan,
  DEFAULT_VISIBLE_COLUMNS,
  deleteScanSnapshot,
  duplicateScan,
  exportAllScanHistoryJson,
  exportScanResultsCsv,
  exportScanSnapshotJson,
  loadFavorites,
  loadRankingProfiles,
  loadScanHistory,
  loadScans,
  loadWatchlists,
  marketScannerEngine,
  parseAiScanDraft,
  resetBuiltinTemplates,
  saveFavorites,
  saveRankingProfiles,
  saveScanSnapshot,
  saveScans,
  saveWatchlists,
  SCANNER_ENGINE_VERSION,
  upsertScan,
  validateScanDefinition,
} from '../../engine/scanner';
import type {
  DataStatusKind,
  RankingProfile,
  RankingWeights,
  ScanDefinition,
  ScanHistorySnapshot,
  ScannerResultRow,
  ScannerRunResult,
  ScannerRunStatus,
  UniverseMode,
  WatchlistRecord,
} from '../../engine/scanner';
import { FilterBuilder } from './FilterBuilder';
import {
  MarketHeatmap,
  MomentumVolatilityScatter,
  RegimeDistributionBars,
  RelativeStrengthChart,
} from './ScannerVisuals';

type ScannerTab =
  | 'screener'
  | 'custom'
  | 'templates'
  | 'watchlists'
  | 'intelligence'
  | 'relative'
  | 'regimes'
  | 'history';

export interface MarketScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeChart: ChartConfig;
  adapter: MarketDataAdapter;
  onSelectInstrument: (symbol: string, marketType: MarketType, tf?: Timeframe) => void;
  onAskAi: (prompt: string) => void;
  onToast: (msg: string) => void;
  headerDockActions?: React.ReactNode;
}

const TABS: Array<{ id: ScannerTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'screener', label: 'Screener', icon: Search },
  { id: 'custom', label: 'Custom Scans', icon: ListChecks },
  { id: 'templates', label: 'Templates', icon: BookOpen },
  { id: 'watchlists', label: 'Watchlists', icon: Star },
  { id: 'intelligence', label: 'Intelligence', icon: Compass },
  { id: 'relative', label: 'Relative Strength', icon: GitCompare },
  { id: 'regimes', label: 'Regimes', icon: Activity },
  { id: 'history', label: 'History', icon: History },
];

const ALL_COLS: Array<{ id: string; label: string }> = [
  { id: 'symbol', label: 'Symbol' },
  { id: 'marketType', label: 'Market' },
  { id: 'price', label: 'Price' },
  { id: 'change24hPct', label: '24h %' },
  { id: 'relativeVolume', label: 'RelVol' },
  { id: 'rsi14', label: 'RSI' },
  { id: 'adx14', label: 'ADX' },
  { id: 'atrPct', label: 'ATR%' },
  { id: 'relativeStrengthPct', label: 'RS%' },
  { id: 'regime', label: 'Regime' },
  { id: 'signals', label: 'Signals' },
  { id: 'score', label: 'Score' },
  { id: 'dataStatus', label: 'Status' },
];

function downloadText(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function statusBadgeCls(st: DataStatusKind): string {
  if (st === 'live') return 'bg-emerald-950/45 text-emerald-300';
  if (st === 'delayed' || st === 'resampled') return 'bg-amber-950/40 text-amber-300';
  if (st === 'stale' || st === 'disconnected') return 'bg-orange-950/40 text-orange-300';
  if (st === 'unknown') return 'bg-slate-900/60 text-slate-300';
  if (st === 'synthetic') return 'bg-purple-950/40 text-purple-300';
  if (st === 'historical' || st === 'cached') return 'bg-blue-950/40 text-blue-300';
  return 'bg-rose-950/40 text-rose-300';
}

function fmtOpt(v: number | null | undefined, d = 2): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return v.toFixed(d);
}

export const MarketScannerModal: React.FC<MarketScannerModalProps> = ({
  isOpen,
  onClose,
  activeChart,
  adapter,
  onSelectInstrument,
  onAskAi,
  onToast,
  headerDockActions,
}) => {
  const activeMarket: MarketType = adapter.getEffectiveMarket(activeChart.marketType);
  const [tab, setTab] = useState<ScannerTab>('screener');

  // Persisted scanner state
  const [scans, setScans] = useState<ScanDefinition[]>(() => loadScans());
  const [profiles, setProfiles] = useState<RankingProfile[]>(() => loadRankingProfiles());
  const [watchlists, setWatchlists] = useState<WatchlistRecord[]>(() => loadWatchlists());
  const [favorites, setFavorites] = useState<string[]>(() => loadFavorites());
  const [history, setHistory] = useState<ScanHistorySnapshot[]>(() => loadScanHistory());

  // Active scan draft
  const [activeScan, setActiveScan] = useState<ScanDefinition>(() => {
    const first = loadScans()[0] || createBlankScan();
    return { ...JSON.parse(JSON.stringify(first)), marketTypes: [activeMarket] } as ScanDefinition;
  });

  // Live results & status
  const [rows, setRows] = useState<ScannerResultRow[]>([]);
  const [totalCatalogCount, setTotalCatalogCount] = useState<number>(0);
  const [universeLabel, setUniverseLabel] = useState<string>('');
  const [runCoverage, setRunCoverage] = useState<Pick<
    ScannerRunResult,
    'eligibleCount' | 'scannedCount' | 'excludedCount' | 'excludedReasons' | 'unresolvedSymbols' | 'coveragePct'
  > | null>(null);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const [runStatus, setRunStatus] = useState<ScannerRunStatus>(() => marketScannerEngine.getStatus());
  const [autoRefreshSec, setAutoRefreshSec] = useState<number>(0);

  // Screener view controls
  const [query, setQuery] = useState('');
  const [onlyMatched, setOnlyMatched] = useState(true);
  const [groupBy, setGroupBy] = useState<'none' | 'marketType' | 'regime' | 'quoteAsset'>('none');
  const [sortCol, setSortCol] = useState<'score' | 'change24hPct' | 'relativeVolume' | 'rsi14' | 'adx14' | 'atrPct' | 'relativeStrengthPct' | 'symbol'>('score');
  const [sortDir, setSortDir] = useState<number>(-1);
  const [visibleCols, setVisibleCols] = useState<string[]>(DEFAULT_VISIBLE_COLUMNS);
  const [colPickerOpen, setColPickerOpen] = useState(false);
  const [page, setPage] = useState(0);
  const pageSize = 40;
  const [selectedRow, setSelectedRow] = useState<ScannerResultRow | null>(null);

  // Watchlist controls
  const [activeWlId, setActiveWlId] = useState<string>(() => loadWatchlists()[0]?.id || '');
  const [newWlName, setNewWlName] = useState('');
  const [addSymText, setAddSymText] = useState('');

  // Custom / AI draft import
  const [aiDraftText, setAiDraftText] = useState('');
  const [aiDraftError, setAiDraftError] = useState<string | null>(null);

  // History diff selector
  const [diffA, setDiffA] = useState<string>('');
  const [diffB, setDiffB] = useState<string>('');

  // Provider capabilities (honest disclosure!)
  const providers = useMemo(() => adapter.getProviderDescriptors(), [adapter]);

  useEffect(() => {
    if (!isOpen) return;
    setScans(loadScans());
    setProfiles(loadRankingProfiles());
    setWatchlists(loadWatchlists());
    setFavorites(loadFavorites());
    setHistory(loadScanHistory());
  }, [isOpen]);

  const executeScanRef = useRef<(scanToRun: ScanDefinition) => Promise<void>>(async () => {});

  // Periodic auto-refresh if enabled
  useEffect(() => {
    if (!isOpen || autoRefreshSec <= 0) return;
    const id = window.setInterval(() => {
      if (!marketScannerEngine.isRunning()) {
        void executeScanRef.current(activeScan);
      }
    }, autoRefreshSec * 1000);
    return () => window.clearInterval(id);
  }, [isOpen, autoRefreshSec, activeScan]);

  const applyStorageFeedback = (res: { ok: boolean; warning?: string; error?: string }) => {
    if (res.error) {
      setStorageWarning(res.error);
      onToast(res.error);
    } else if (res.warning) {
      setStorageWarning(res.warning);
      onToast(res.warning);
    } else if (res.ok) {
      setStorageWarning(null);
    }
  };

  const executeScan = async (scanToRun: ScanDefinition) => {
    if (marketScannerEngine.isRunning()) {
      onToast('Scan already running — cancel or wait.');
      return;
    }
    const profile = profiles.find((p) => p.id === scanToRun.rankingProfileId);
    try {
      const res = await marketScannerEngine.runScan({
        adapter,
        scan: scanToRun,
        activeMarket,
        rankingProfile: profile,
        watchlists,
        favorites,
        previousRowKeys: rows.filter((r) => !r.isUnresolved).map((r) => r.key),
        onProgress: (st) => setRunStatus(st),
      });
      setRows(res.rows);
      setTotalCatalogCount(res.totalCatalogCount);
      setUniverseLabel(res.universeLabel);
      setRunCoverage({
        eligibleCount: res.eligibleCount,
        scannedCount: res.scannedCount,
        excludedCount: res.excludedCount,
        excludedReasons: res.excludedReasons,
        unresolvedSymbols: res.unresolvedSymbols,
        coveragePct: res.coveragePct,
      });
      setRunStatus(res.status);
      setPage(0);

      // Persist immutable snapshot
      const breadthSnap = computeBreadthSummary({
        rows: res.rows,
        totalCatalogSymbols: res.totalCatalogCount,
        universeLabel: res.universeLabel,
      });
      const snap: ScanHistorySnapshot = {
        id: `snap_${Date.now().toString(36)}`,
        scanId: scanToRun.id,
        scanName: scanToRun.name,
        scanVersion: scanToRun.version,
        engineVersion: SCANNER_ENGINE_VERSION,
        executedAt: new Date().toISOString(),
        timeframe: scanToRun.timeframe,
        higherTimeframe: scanToRun.higherTimeframe,
        benchmarkSymbol: scanToRun.benchmarkSymbol,
        marketTypes: [...scanToRun.marketTypes],
        universeMode: scanToRun.universeMode,
        rankingProfileId: scanToRun.rankingProfileId,
        totalScanned: res.scannedCount,
        matchedCount: res.rows.filter((r) => r.matchedFilters && !r.isUnresolved).length,
        withBarsCount: breadthSnap.withBarHistoryCount,
        universeCoverage: {
          totalCatalogCount: res.totalCatalogCount,
          eligibleCount: res.eligibleCount,
          unresolvedCount: res.unresolvedSymbols.length,
          coveragePct: res.coveragePct,
        },
        originalRowCount: res.rows.length,
        storedRowCount: res.rows.length,
        isCompactedSummary: false,
        warnings: breadthSnap.warnings,
        filterSnapshot: JSON.parse(JSON.stringify(scanToRun.filterGroup)),
        rankingWeights: { ...scanToRun.rankingWeights },
        rows: res.rows.map((r) => ({
          key: r.key,
          symbol: r.metrics.symbol,
          marketType: r.metrics.marketType,
          providerId: r.metrics.providerId,
          provenance: r.metrics.provenance,
          freshnessMs: r.metrics.freshnessMs,
          dataQualityScore: r.metrics.dataQualityScore,
          price: r.metrics.price,
          change24hPct: r.metrics.change24hPct,
          relativeVolume: r.metrics.relativeVolume,
          rsi14: r.metrics.rsi14,
          adx14: r.metrics.adx14,
          atrPct: r.metrics.atrPct,
          relativeStrengthPct: r.metrics.relativeStrengthPct,
          regime: r.metrics.regime,
          regimeEvidenceScore: r.regimeAssessment.evidenceScore,
          score: r.score.overallScore,
          dataStatus: r.metrics.dataStatus,
          matched: r.matchedFilters,
          isUnresolved: r.isUnresolved,
        })),
        fullRows: res.rows,
      };
      const snapSave = saveScanSnapshot(snap);
      setHistory(snapSave.snapshots);
      if (snapSave.snapshots.length >= 2) {
        setDiffB(snapSave.snapshots[0].id);
        setDiffA(snapSave.snapshots[1].id);
      }
      applyStorageFeedback(snapSave);
      if (!snapSave.warning && !snapSave.error) {
        const unresNote = res.unresolvedSymbols.length ? ` (${res.unresolvedSymbols.length} unresolved)` : '';
        onToast(
          res.status.cancelled
            ? `Scan cancelled (${snap.matchedCount}/${snap.totalScanned} resolved matched)`
            : `Scan complete: ${snap.matchedCount}/${snap.totalScanned} matched${unresNote}`
        );
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Scan failed');
    }
  };
  executeScanRef.current = executeScan;

  const breadth = useMemo(
    () =>
      computeBreadthSummary({
        rows,
        totalCatalogSymbols: totalCatalogCount || rows.length,
        universeLabel: universeLabel || activeMarket.toUpperCase(),
      }),
    [rows, totalCatalogCount, universeLabel, activeMarket]
  );

  const correlationReport = useMemo(() => {
    const entries = rows.map((r) => ({
      key: r.key,
      symbol: r.metrics.symbol,
      marketType: r.metrics.marketType,
      bars: marketScannerEngine.getLoadedBarsForKey(r.key),
      isUnresolved: Boolean(r.isUnresolved) || r.metrics.dataStatus === 'unavailable',
    }));
    return computeCrossMarketCorrelationReport({
      entries,
      timeframe: activeScan.timeframe,
      lookbackBars: activeScan.lookbackBars,
      maxInstruments: 8,
    });
  }, [rows, activeScan.timeframe, activeScan.lookbackBars]);

  // Filtered + sorted rows for Screener table
  const displayRows = useMemo(() => {
    let list = rows;
    if (onlyMatched && activeScan.filterGroup.items.length > 0) {
      list = list.filter((r) => r.matchedFilters);
    }
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      list = list.filter(
        (r) =>
          r.metrics.symbol.toLowerCase().includes(q) ||
          r.metrics.name.toLowerCase().includes(q) ||
          r.metrics.regime.toLowerCase().includes(q)
      );
    }
    const sorted = list.slice().sort((a, b) => {
      // Pin favorites slightly? Keep clean numeric sort with favorites star visual
      if (sortCol === 'symbol') return a.metrics.symbol.localeCompare(b.metrics.symbol) * sortDir;
      const av = sortCol === 'score' ? a.score.overallScore : a.metrics[sortCol];
      const bv = sortCol === 'score' ? b.score.overallScore : b.metrics[sortCol];
      if (av == null && bv == null) return a.metrics.symbol.localeCompare(b.metrics.symbol);
      if (av == null) return 1;
      if (bv == null) return -1;
      return (av - bv) * sortDir;
    });
    return sorted;
  }, [rows, onlyMatched, activeScan.filterGroup.items.length, query, sortCol, sortDir]);

  const pageRows = useMemo(
    () => displayRows.slice(page * pageSize, (page + 1) * pageSize),
    [displayRows, page]
  );

  const groupedRows = useMemo(() => {
    if (groupBy === 'none') return [{ label: '', items: pageRows }];
    const map = new Map<string, ScannerResultRow[]>();
    for (const r of pageRows) {
      const k = String(r.metrics[groupBy] || 'Other');
      const arr = map.get(k) || [];
      arr.push(r);
      map.set(k, arr);
    }
    return Array.from(map.entries()).map(([label, items]) => ({ label, items }));
  }, [pageRows, groupBy]);

  const toggleFavorite = (key: string) => {
    const next = favorites.includes(key) ? favorites.filter((k) => k !== key) : [...favorites, key];
    setFavorites(next);
    applyStorageFeedback(saveFavorites(next));
  };

  const addToWatchlist = (wlId: string, symbol: string, mkt: MarketType) => {
    const clean = symbol.trim().toUpperCase();
    if (!clean) return;
    const next = watchlists.map((w) => {
      if (w.id !== wlId) return w;
      if (w.items.some((i) => i.symbol === clean && i.marketType === mkt)) return w;
      return {
        ...w,
        updatedAt: new Date().toISOString(),
        items: [...w.items, { symbol: clean, marketType: mkt, addedAt: new Date().toISOString() }],
      };
    });
    setWatchlists(next);
    applyStorageFeedback(saveWatchlists(next));
    onToast(`Added ${clean} to watchlist`);
  };

  const moveWatchlistItem = (wlId: string, idx: number, dir: -1 | 1) => {
    const next = watchlists.map((w) => {
      if (w.id !== wlId) return w;
      const to = idx + dir;
      if (to < 0 || to >= w.items.length) return w;
      const items = w.items.slice();
      const [item] = items.splice(idx, 1);
      items.splice(to, 0, item);
      return { ...w, items, updatedAt: new Date().toISOString() };
    });
    setWatchlists(next);
    applyStorageFeedback(saveWatchlists(next));
  };

  const handleSaveScan = () => {
    const val = validateScanDefinition(activeScan);
    if (!val.valid) {
      onToast(`Invalid scan: ${val.errors[0]}`);
      return;
    }
    const next = upsertScan(scans, activeScan);
    setScans(next);
    applyStorageFeedback(saveScans(next));
    const updated = next.find((s) => s.id === activeScan.id);
    if (updated) setActiveScan(updated);
    onToast(`Saved scan "${activeScan.name}"`);
  };

  const handleImportAiDraft = () => {
    setAiDraftError(null);
    const res = parseAiScanDraft(aiDraftText);
    if (!res.ok) {
      setAiDraftError(res.error);
      return;
    }
    const next = [res.scan, ...scans];
    setScans(next);
    applyStorageFeedback(saveScans(next));
    setActiveScan(res.scan);
    setAiDraftText('');
    onToast(`Imported AI scan "${res.scan.name}"`);
  };

  const toggleSort = (col: typeof sortCol) => {
    if (sortCol === col) setSortDir((d) => -d);
    else {
      setSortCol(col);
      setSortDir(col === 'symbol' ? 1 : -1);
    }
  };

  const snapDiff = useMemo(() => {
    const a = history.find((h) => h.id === diffA);
    const b = history.find((h) => h.id === diffB);
    if (!a || !b || a.id === b.id) return null;
    return compareScanSnapshots(a, b);
  }, [history, diffA, diffB]);

  if (!isOpen) return null;

  const inputCls =
    'rounded-md border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] px-2 py-1 text-xs font-mono text-slate-100 focus:shadow-[inset_0_-1px_0_rgba(46,196,182,0.6)] focus:outline-none';
  const activeWl = watchlists.find((w) => w.id === activeWlId) || watchlists[0];
  const showCol = (id: string) => visibleCols.includes(id);

  return (
    <div className="mevo-module-overlay fixed inset-0 z-[1200] flex items-center justify-center bg-[#04060C]/58 backdrop-blur-md p-2 md:p-4">
      <div className="flex h-[94vh] w-full max-w-[1480px] flex-col overflow-hidden rounded-xl border-0 bg-[#0A0D18]/82 backdrop-blur-2xl text-slate-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_28px_84px_rgba(0,0,0,0.82)]">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-white/[0.035] px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded border-0 bg-[#2EC4B6]/15 text-[#2EC4B6] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
              <Compass className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2 text-base font-semibold tracking-tight">
                MEVO Market Scanner &amp; Intelligence
                <span className="rounded border-0 bg-white/[0.06] px-2 py-0.5 text-[11px] font-mono tabular-nums text-[#2EC4B6]">
                  v{SCANNER_ENGINE_VERSION}
                </span>
              </div>
              <div className="text-[11px] font-mono text-slate-400">
                Live Providers: <span className="text-emerald-300">Binance Spot / USD-M / COIN-M (Crypto)</span> ·
                Non-live: <span className="text-slate-300">CSV / Synthetic Demo</span> ·
                <span className="text-amber-300"> Live FX / Equities / Indices / Commodities NOT connected</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              className="rounded-md border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] px-2.5 py-1 text-[11px] font-mono text-slate-300 focus:outline-none"
              value={autoRefreshSec}
              onChange={(e) => setAutoRefreshSec(Number(e.target.value))}
              title="Periodic refresh interval"
            >
              <option value={0}>Auto: Off</option>
              <option value={30}>Auto: 30s</option>
              <option value={60}>Auto: 60s</option>
              <option value={180}>Auto: 3m</option>
            </select>
            {rows.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  onAskAi(
                    buildAiMarketIntelligencePrompt({
                      scan: activeScan,
                      rows,
                      breadth,
                      focusRow: selectedRow,
                    })
                  )
                }
                className="flex items-center gap-1 rounded border-0 bg-[#2563EB]/25 px-2.5 py-1 text-xs font-medium text-blue-200 hover:bg-[#2563EB]/35"
              >
                <Sparkles className="h-3.5 w-3.5" /> {selectedRow ? `Explain ${selectedRow.metrics.symbol}` : 'AI Summary'}
              </button>
            )}
            {runStatus.running ? (
              <button
                type="button"
                onClick={() => marketScannerEngine.cancel()}
                className="flex items-center gap-1 rounded border-0 bg-rose-500/20 px-3 py-1 text-xs font-mono text-rose-300 hover:bg-rose-500/30"
              >
                <Square className="h-3 w-3" /> Cancel ({runStatus.completed}/{runStatus.total})
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void executeScan(activeScan)}
                className="flex items-center gap-1 rounded border-0 bg-[#2EC4B6] px-3 py-1 text-xs font-semibold text-[#041016] hover:bg-[#3ad4c5]"
              >
                <Play className="h-3.5 w-3.5" /> Run Scan
              </button>
            )}
            {headerDockActions}
            <button
              type="button"
              onClick={() => {
                if (runStatus.running) marketScannerEngine.cancel();
                onClose();
              }}
              className="rounded p-1.5 text-slate-400 hover:bg-white/[0.06] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Tab Bar */}
        <div className="flex items-center gap-1 overflow-x-auto border-b border-white/[0.08] bg-white/[0.02] px-3 py-1.5">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`flex shrink-0 items-center gap-1.5 rounded border-0 px-2.5 py-1.5 text-xs font-medium ${
                tab === id
                  ? 'bg-[#2EC4B6]/20 text-[#2EC4B6] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                  : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
          <div className="ml-auto hidden lg:flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-400">
            <span>{runStatus.message}</span>
            {runStatus.lastRunAtMs && <span>· {new Date(runStatus.lastRunAtMs).toISOString().slice(11, 19)} UTC</span>}
          </div>
        </div>

        {/* Progress Bar */}
        {runStatus.running && (
          <div className="h-1 w-full bg-[#1E293B]">
            <div
              className="h-full bg-[#2EC4B6] transition-all duration-150"
              style={{ width: `${Math.max(3, runStatus.progressPct)}%` }}
            />
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-3 md:p-4 space-y-3">
          {/* 1. MARKET SCREENER */}
          {tab === 'screener' && (
            <div className="space-y-3">
              {/* Quick Scan Bar */}
              <div className="flex flex-wrap items-center gap-2 rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-2.5">
                <select
                  className={inputCls}
                  value={activeScan.universeMode}
                  onChange={(e) => setActiveScan({ ...activeScan, universeMode: e.target.value as UniverseMode })}
                >
                  <option value="active_market">Active Market ({activeMarket.toUpperCase()})</option>
                  <option value="all_crypto_live">All Live Crypto (Spot+USD-M+COIN-M)</option>
                  <option value="watchlist">Saved Watchlist</option>
                  <option value="favorites">Favorites ({favorites.length})</option>
                  <option value="custom_symbols">Custom Symbols</option>
                  <option value="previous_scan">Previous Scan</option>
                </select>
                {activeScan.universeMode === 'watchlist' && (
                  <select
                    className={inputCls}
                    value={activeScan.watchlistId || activeWl?.id || ''}
                    onChange={(e) => setActiveScan({ ...activeScan, watchlistId: e.target.value })}
                  >
                    {watchlists.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.items.length})
                      </option>
                    ))}
                  </select>
                )}
                <select
                  className={inputCls}
                  value={activeScan.timeframe}
                  onChange={(e) => setActiveScan({ ...activeScan, timeframe: e.target.value as Timeframe })}
                >
                  {(['5m', '15m', '30m', '1h', '2h', '4h', '1d'] as Timeframe[]).map((tf) => (
                    <option key={tf} value={tf}>
                      TF: {tf}
                    </option>
                  ))}
                </select>
                <select
                  className={inputCls}
                  value={activeScan.higherTimeframe || ''}
                  onChange={(e) =>
                    setActiveScan({ ...activeScan, higherTimeframe: (e.target.value || null) as Timeframe | null })
                  }
                >
                  <option value="">HTF: Off</option>
                  {(['1h', '4h', '1d', '1w'] as Timeframe[]).map((tf) => (
                    <option key={tf} value={tf}>
                      HTF: {tf}
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-1" title="Max instruments per scan run (All scans full eligible universe)">
                  <input
                    type="number"
                    min={0}
                    max={5000}
                    disabled={activeScan.maxSymbols === 0}
                    className="w-16 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] px-2 py-1 text-xs font-mono text-slate-100 disabled:opacity-50 focus:outline-none"
                    value={activeScan.maxSymbols === 0 ? '' : activeScan.maxSymbols}
                    placeholder="All"
                    onChange={(e) => {
                      const v = Math.max(1, Math.min(5000, Number(e.target.value) || 50));
                      setActiveScan({ ...activeScan, maxSymbols: v });
                    }}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setActiveScan({
                        ...activeScan,
                        maxSymbols: activeScan.maxSymbols === 0 ? 50 : 0,
                      })
                    }
                    className={`rounded border-0 px-2 py-1 text-[11px] font-mono ${
                      activeScan.maxSymbols === 0
                        ? 'bg-[#2EC4B6]/20 text-[#2EC4B6] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                        : 'bg-white/[0.04] text-slate-400 hover:bg-white/[0.08] hover:text-slate-200'
                    }`}
                    title="Toggle scanning full eligible universe without truncation"
                  >
                    All
                  </button>
                </div>
                <label className="flex items-center gap-1 text-[11.5px] text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={activeScan.loadHistoricalBars}
                    onChange={(e) => setActiveScan({ ...activeScan, loadHistoricalBars: e.target.checked })}
                  />
                  Fetch bars
                </label>
                <input
                  type="text"
                  placeholder="Filter table..."
                  className="ml-auto w-36 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] px-2 py-1 text-xs font-mono text-slate-200 focus:outline-none"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                <label className="flex items-center gap-1 text-[11px] font-mono text-slate-400 cursor-pointer">
                  <input type="checkbox" checked={onlyMatched} onChange={(e) => setOnlyMatched(e.target.checked)} />
                  Matched Only
                </label>
                <select
                  className="rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] px-2 py-1 text-[11px] font-mono text-slate-300 focus:outline-none"
                  value={groupBy}
                  onChange={(e) => setGroupBy(e.target.value as typeof groupBy)}
                >
                  <option value="none">No Group</option>
                  <option value="marketType">Group: Market</option>
                  <option value="regime">Group: Regime</option>
                  <option value="quoteAsset">Group: Quote</option>
                </select>
                <button
                  type="button"
                  onClick={() => setColPickerOpen((v) => !v)}
                  className="rounded border-0 bg-white/[0.05] px-2 py-1 text-[11px] font-mono text-slate-300 hover:bg-white/[0.09] hover:text-[#2EC4B6]"
                >
                  Cols
                </button>
                {rows.length > 0 && (
                  <button
                    type="button"
                    onClick={() => downloadText(`mevo_scan_${activeScan.id}.csv`, exportScanResultsCsv(displayRows), 'text/csv')}
                    className="flex items-center gap-1 rounded border-0 bg-white/[0.05] px-2 py-1 text-[11px] font-mono text-slate-300 hover:bg-white/[0.09] hover:text-[#2EC4B6]"
                  >
                    <Download className="h-3 w-3" /> CSV
                  </button>
                )}
              </div>

              {colPickerOpen && (
                <div className="flex flex-wrap gap-2 rounded-lg border-0 bg-white/[0.025] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-2.5 text-[11px] font-mono">
                  {ALL_COLS.map((c) => {
                    const active = visibleCols.includes(c.id);
                    return (
                      <label key={c.id} className="flex items-center gap-1 text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={active}
                          onChange={(e) =>
                            setVisibleCols((prev) =>
                              e.target.checked ? [...prev, c.id] : prev.filter((x) => x !== c.id)
                            )
                          }
                        />
                        {c.label}
                      </label>
                    );
                  })}
                </div>
              )}

              {storageWarning && (
                <div className="flex items-center justify-between gap-2 rounded-lg border-0 bg-amber-950/30 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-3 py-1.5 text-[11px] font-mono text-amber-200">
                  <span className="flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    {storageWarning}
                  </span>
                  <button
                    type="button"
                    onClick={() => setStorageWarning(null)}
                    className="text-amber-300 hover:text-white"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              {runCoverage && rows.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-3 py-2 text-[11px] font-mono tabular-nums text-slate-300">
                    <span>
                      Universe: <strong>{universeLabel}</strong> · Resolved{' '}
                      <strong className="text-[#2EC4B6]">{runCoverage.scannedCount}</strong>/{totalCatalogCount} catalog (
                      {runCoverage.coveragePct.toFixed(1)}% coverage) · Eligible {runCoverage.eligibleCount}
                    </span>
                    <span className="text-slate-400">
                      Excluded: {runCoverage.excludedCount} (capped {runCoverage.excludedReasons.cappedByLimit}, non-trading{' '}
                      {runCoverage.excludedReasons.nonTrading}, unresolved {runCoverage.excludedReasons.unresolved}, dup{' '}
                      {runCoverage.excludedReasons.duplicate})
                    </span>
                  </div>
                  {runCoverage.unresolvedSymbols.length > 0 && (
                    <div className="rounded-lg border-0 bg-rose-950/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-3 py-2 text-[11px] font-mono text-rose-200">
                      Unresolved ({runCoverage.unresolvedSymbols.length}):{' '}
                      {runCoverage.unresolvedSymbols.map((u) => `${u.symbol} (${u.marketType})`).join(', ')} — metadata unavailable in provider catalog; excluded from breadth, correlation &amp; filter matches.
                      {onlyMatched && activeScan.filterGroup.items.length > 0 && ' (Uncheck "Matched Only" to inspect unresolved rows.)'}
                    </div>
                  )}
                </div>
              )}

              {rows.length === 0 ? (
                <div className="rounded-lg border-0 bg-white/[0.02] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-10 text-center space-y-2">
                  <div className="text-sm text-slate-300">Ready to scan actual market data</div>
                  <p className="text-xs text-slate-500">
                    Active scan: <strong>{activeScan.name}</strong> · Click <strong className="text-[#2EC4B6]">Run Scan</strong> above to retrieve live tickers &amp; historical bars via MEVO providers. No placeholder rankings are displayed.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-3">
                  <div className="rounded-lg border-0 bg-white/[0.025] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] overflow-x-auto">
                    <table className="w-full text-[11.5px] font-mono tabular-nums text-left">
                      <thead className="sticky top-0 bg-[#0A0F1B]/95 text-slate-400 border-b border-white/[0.08]">
                        <tr>
                          <th className="p-2 w-7" />
                          {showCol('symbol') && (
                            <th className="p-2 cursor-pointer" onClick={() => toggleSort('symbol')}>
                              Symbol {sortCol === 'symbol' ? (sortDir > 0 ? '▲' : '▼') : ''}
                            </th>
                          )}
                          {showCol('marketType') && <th className="p-2">Mkt</th>}
                          {showCol('price') && <th className="p-2 text-right">Price</th>}
                          {showCol('change24hPct') && (
                            <th className="p-2 text-right cursor-pointer" onClick={() => toggleSort('change24hPct')}>
                              24h% {sortCol === 'change24hPct' ? (sortDir > 0 ? '▲' : '▼') : ''}
                            </th>
                          )}
                          {showCol('relativeVolume') && (
                            <th className="p-2 text-right cursor-pointer" onClick={() => toggleSort('relativeVolume')}>
                              RVol {sortCol === 'relativeVolume' ? (sortDir > 0 ? '▲' : '▼') : ''}
                            </th>
                          )}
                          {showCol('rsi14') && (
                            <th className="p-2 text-right cursor-pointer" onClick={() => toggleSort('rsi14')}>
                              RSI {sortCol === 'rsi14' ? (sortDir > 0 ? '▲' : '▼') : ''}
                            </th>
                          )}
                          {showCol('adx14') && (
                            <th className="p-2 text-right cursor-pointer" onClick={() => toggleSort('adx14')}>
                              ADX {sortCol === 'adx14' ? (sortDir > 0 ? '▲' : '▼') : ''}
                            </th>
                          )}
                          {showCol('atrPct') && (
                            <th className="p-2 text-right cursor-pointer" onClick={() => toggleSort('atrPct')}>
                              ATR% {sortCol === 'atrPct' ? (sortDir > 0 ? '▲' : '▼') : ''}
                            </th>
                          )}
                          {showCol('relativeStrengthPct') && (
                            <th className="p-2 text-right cursor-pointer" onClick={() => toggleSort('relativeStrengthPct')}>
                              RS% {sortCol === 'relativeStrengthPct' ? (sortDir > 0 ? '▲' : '▼') : ''}
                            </th>
                          )}
                          {showCol('regime') && <th className="p-2">Regime</th>}
                          {showCol('signals') && <th className="p-2">Signals</th>}
                          {showCol('score') && (
                            <th className="p-2 text-right cursor-pointer" onClick={() => toggleSort('score')}>
                              Score {sortCol === 'score' ? (sortDir > 0 ? '▲' : '▼') : ''}
                            </th>
                          )}
                          {showCol('dataStatus') && <th className="p-2">Status</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {groupedRows.map((grp) => (
                          <React.Fragment key={grp.label || 'all'}>
                            {grp.label && (
                              <tr className="bg-[#0C1425]">
                                <td colSpan={14} className="px-2 py-1 text-[11px] font-semibold uppercase text-[#2EC4B6]">
                                  {grp.label} ({grp.items.length})
                                </td>
                              </tr>
                            )}
                            {grp.items.map((r) => {
                              const m = r.metrics;
                              const isFav = favorites.includes(r.key);
                              const chg = m.change24hPct ?? m.priceChangePct;
                              return (
                                <tr
                                  key={r.key}
                                  onClick={() => setSelectedRow(r)}
                                  className={`cursor-pointer hover:bg-[#0D1729] ${
                                    selectedRow?.key === r.key ? 'bg-[#101C33]' : ''
                                  }`}
                                >
                                  <td className="p-1.5 text-center">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        toggleFavorite(r.key);
                                      }}
                                      className={isFav ? 'text-amber-400' : 'text-slate-600 hover:text-slate-300'}
                                    >
                                      <Star className="h-3 w-3 fill-current" />
                                    </button>
                                  </td>
                                  {showCol('symbol') && (
                                    <td className="p-2">
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          onSelectInstrument(m.symbol, m.marketType, m.timeframe);
                                          onClose();
                                        }}
                                        className="font-semibold text-slate-100 hover:text-[#2EC4B6] hover:underline"
                                        title="Open instrument in active chart"
                                      >
                                        {m.symbol}
                                      </button>
                                    </td>
                                  )}
                                  {showCol('marketType') && <td className="p-2 text-[11px] text-slate-400 uppercase">{m.marketType}</td>}
                                  {showCol('price') && <td className="p-2 text-right text-slate-200">{m.price != null ? m.price.toLocaleString(undefined, { maximumFractionDigits: 4 }) : '—'}</td>}
                                  {showCol('change24hPct') && (
                                    <td className={`p-2 text-right ${chg == null ? 'text-slate-500' : chg >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                                      {chg != null ? `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%` : '—'}
                                    </td>
                                  )}
                                  {showCol('relativeVolume') && <td className="p-2 text-right text-slate-300">{m.relativeVolume != null ? `${m.relativeVolume.toFixed(2)}×` : '—'}</td>}
                                  {showCol('rsi14') && <td className="p-2 text-right text-slate-300">{fmtOpt(m.rsi14, 1)}</td>}
                                  {showCol('adx14') && <td className="p-2 text-right text-slate-300">{fmtOpt(m.adx14, 1)}</td>}
                                  {showCol('atrPct') && <td className="p-2 text-right text-slate-300">{m.atrPct != null ? `${m.atrPct.toFixed(2)}%` : '—'}</td>}
                                  {showCol('relativeStrengthPct') && (
                                    <td className={`p-2 text-right ${m.relativeStrengthPct == null ? 'text-slate-500' : m.relativeStrengthPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                                      {m.relativeStrengthPct != null ? `${m.relativeStrengthPct >= 0 ? '+' : ''}${m.relativeStrengthPct.toFixed(2)}%` : '—'}
                                    </td>
                                  )}
                                  {showCol('regime') && (
                                    <td className="p-2 text-[11px] text-slate-300 whitespace-nowrap">
                                      {r.regimeAssessment.label}
                                      {r.regimeAssessment.isUncertain && <span className="ml-1 text-amber-400">?</span>}
                                    </td>
                                  )}
                                  {showCol('signals') && (
                                    <td className="p-2">
                                      <div className="flex flex-wrap gap-1 max-w-[200px]">
                                        {r.signals.slice(0, 3).map((sg) => (
                                          <span
                                            key={sg.id}
                                            title={sg.rule}
                                            className={`rounded border-0 px-1.5 py-0.5 text-[11px] ${
                                              sg.status === 'developing'
                                                ? 'text-amber-300 bg-amber-950/35'
                                                : sg.direction === 'bull'
                                                  ? 'text-emerald-300 bg-emerald-950/35'
                                                  : sg.direction === 'bear'
                                                    ? 'text-rose-300 bg-rose-950/35'
                                                    : 'bg-white/[0.05] text-slate-300'
                                            }`}
                                          >
                                            {sg.label}
                                          </span>
                                        ))}
                                      </div>
                                    </td>
                                  )}
                                  {showCol('score') && (
                                    <td className="p-2 text-right font-semibold text-[#2EC4B6]" title={`Coverage: ${r.score.coveragePct}%`}>
                                      {r.score.overallScore}
                                      <span className="ml-1 text-[11px] font-normal text-slate-400">{r.score.coveragePct}%</span>
                                    </td>
                                  )}
                                  {showCol('dataStatus') && (
                                    <td className="p-2">
                                      <span
                                        title={r.unresolvedReason || r.error || m.provenance}
                                        className={`rounded border-0 px-1.5 py-0.5 text-[11px] uppercase ${statusBadgeCls(m.dataStatus)}`}
                                      >
                                        {r.isUnresolved ? 'UNRESOLVED' : m.dataStatus}
                                      </span>
                                    </td>
                                  )}
                                </tr>
                              );
                            })}
                          </React.Fragment>
                        ))}
                      </tbody>
                    </table>
                    {displayRows.length > pageSize && (
                      <div className="flex items-center justify-between border-t border-white/[0.08] bg-white/[0.02] px-3 py-2 text-[11px] font-mono tabular-nums text-slate-400">
                        <span>
                          Page {page + 1} of {Math.ceil(displayRows.length / pageSize)} ({displayRows.length} rows)
                        </span>
                        <div className="flex gap-1">
                          <button type="button" disabled={page === 0} onClick={() => setPage((p) => p - 1)} className="rounded border-0 bg-white/[0.05] px-2 py-0.5 hover:bg-white/[0.09] disabled:opacity-40">
                            Prev
                          </button>
                          <button type="button" disabled={(page + 1) * pageSize >= displayRows.length} onClick={() => setPage((p) => p + 1)} className="rounded border-0 bg-white/[0.05] px-2 py-0.5 hover:bg-white/[0.09] disabled:opacity-40">
                            Next
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Transparent Score & Factor Explanation Inspector */}
                  <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-3 space-y-2.5 h-fit">
                    {!selectedRow ? (
                      <div className="text-xs text-slate-400">Click any row to inspect factor score breakdown, regime evidence, order-flow status, and send to watchlist or chart.</div>
                    ) : (
                      <>
                        <div className="flex items-center justify-between">
                          <div>
                            <div className="text-sm font-mono font-semibold text-slate-100">{selectedRow.metrics.symbol}</div>
                            <div className="text-[11px] font-mono text-slate-400">
                              {selectedRow.metrics.providerId} · {selectedRow.metrics.provenance} · {selectedRow.metrics.timeframe} · Quality {selectedRow.metrics.dataQualityScore}/100
                            </div>
                          </div>
                          <span className="text-lg font-mono tabular-nums font-bold text-[#2EC4B6]">{selectedRow.score.overallScore}</span>
                        </div>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              onSelectInstrument(selectedRow.metrics.symbol, selectedRow.metrics.marketType, selectedRow.metrics.timeframe);
                              onClose();
                            }}
                            className="flex-1 rounded border-0 bg-[#2EC4B6] py-1.5 text-xs font-semibold text-[#041016]"
                          >
                            Open Chart
                          </button>
                          {activeWl && (
                            <button
                              type="button"
                              onClick={() => addToWatchlist(activeWl.id, selectedRow.metrics.symbol, selectedRow.metrics.marketType)}
                              className="rounded border-0 bg-white/[0.05] px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-white/[0.09] hover:text-[#2EC4B6]"
                            >
                              + Watchlist
                            </button>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-slate-400 border-t border-white/[0.08] pt-2">
                          <div className="font-semibold text-slate-200 mb-1">Regime: {selectedRow.regimeAssessment.label} (ev {selectedRow.regimeAssessment.evidenceScore}/100)</div>
                          <p className="text-[11.5px] leading-relaxed">{selectedRow.regimeAssessment.explanation}</p>
                        </div>
                        <div className="space-y-1 border-t border-white/[0.08] pt-2">
                          <div className="text-[11px] font-mono uppercase text-slate-400">Factor Breakdown (Coverage {selectedRow.score.coveragePct}%)</div>
                          {selectedRow.score.factors.map((f) => (
                            <div key={f.factor} className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                              <span className="text-slate-300">{f.label}</span>
                              <span className={f.rawScore == null ? 'text-slate-500' : f.rawScore >= 65 ? 'text-emerald-400' : f.rawScore <= 35 ? 'text-rose-400' : 'text-slate-300'}>
                                {f.rawScore != null ? `${f.rawScore}/100` : 'N/A'} <span className="text-slate-400">({f.weight}w)</span>
                              </span>
                            </div>
                          ))}
                        </div>
                        {selectedRow.score.missingEvidence.length > 0 && (
                          <div className="text-[11px] text-amber-300/90 border-t border-white/[0.08] pt-2">
                            Missing: {selectedRow.score.missingEvidence.slice(0, 4).join(' · ')}
                          </div>
                        )}
                        <div className="text-[11px] text-slate-400 italic">{selectedRow.score.disclaimer}</div>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 2. CUSTOM SCANS & RANKING WEIGHTS */}
          {tab === 'custom' && (
            <div className="space-y-3">
              <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      className={inputCls}
                      value={activeScan.name}
                      onChange={(e) => setActiveScan({ ...activeScan, name: e.target.value })}
                    />
                    <span className="text-[11px] font-mono text-slate-400">v{activeScan.version}</span>
                    <input
                      className="w-64 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] px-2 py-1 text-xs text-slate-300 focus:outline-none"
                      placeholder="Benchmark (e.g. BTCUSDT)"
                      value={activeScan.benchmarkSymbol}
                      onChange={(e) => setActiveScan({ ...activeScan, benchmarkSymbol: e.target.value.toUpperCase() })}
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setActiveScan(createBlankScan())}
                      className="flex items-center gap-1 rounded border-0 bg-white/[0.05] px-2 py-1 text-xs text-slate-200 hover:bg-white/[0.09]"
                    >
                      <Plus className="h-3.5 w-3.5" /> New
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveScan(duplicateScan(activeScan))}
                      className="rounded border-0 bg-white/[0.05] px-2 py-1 text-xs text-slate-200 hover:bg-white/[0.09]"
                    >
                      Duplicate
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveScan}
                      className="flex items-center gap-1 rounded border-0 bg-[#2563EB]/25 px-2.5 py-1 text-xs text-blue-200 hover:bg-[#2563EB]/35"
                    >
                      <Save className="h-3.5 w-3.5" /> Save
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadText(`mevo_scan_def_${activeScan.id}.json`, JSON.stringify(activeScan, null, 2), 'application/json')}
                      className="rounded border-0 bg-white/[0.05] px-2 py-1 text-xs text-slate-300 hover:bg-white/[0.09]"
                    >
                      Export JSON
                    </button>
                  </div>
                </div>

                {activeScan.universeMode === 'custom_symbols' && (
                  <div>
                    <label htmlFor="scanner-custom-symbols" className="block text-[11px] font-mono uppercase text-slate-400 mb-1">Custom Symbols (comma-separated)</label>
                    <input
                      id="scanner-custom-symbols"
                      className="w-full rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] px-2 py-1 text-xs font-mono text-slate-200 uppercase focus:outline-none"
                      value={activeScan.customSymbols.join(', ')}
                      onChange={(e) =>
                        setActiveScan({
                          ...activeScan,
                          customSymbols: e.target.value.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean),
                        })
                      }
                    />
                  </div>
                )}

                <FilterBuilder
                  group={activeScan.filterGroup}
                  onChange={(filterGroup) => setActiveScan({ ...activeScan, filterGroup })}
                />

                {/* Configurable Ranking Weights */}
                <div className="border-t border-white/[0.08] pt-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-200">Opportunity Ranking Weights</span>
                    <div className="flex items-center gap-2">
                      <select
                        className={inputCls}
                        value={activeScan.rankingProfileId}
                        onChange={(e) => {
                          const p = profiles.find((x) => x.id === e.target.value);
                          if (p) setActiveScan({ ...activeScan, rankingProfileId: p.id, rankingWeights: { ...p.weights } });
                        }}
                      >
                        {profiles.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => {
                          const np: RankingProfile = {
                            id: `rank_${Date.now().toString(36)}`,
                            name: `${activeScan.name} Weights`,
                            description: 'Custom saved ranking weights.',
                            weights: { ...activeScan.rankingWeights },
                            preferHighVolatility: false,
                          };
                          const next = [np, ...profiles];
                          setProfiles(next);
                          applyStorageFeedback(saveRankingProfiles(next));
                          onToast('Saved ranking profile');
                        }}
                        className="rounded border-0 bg-white/[0.05] px-2.5 py-1 text-[11px] font-mono text-slate-300 hover:bg-white/[0.09] hover:text-[#2EC4B6]"
                      >
                        Save Profile
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 text-[11px] font-mono tabular-nums">
                    {(Object.keys(activeScan.rankingWeights) as Array<keyof RankingWeights>).map((wk) => (
                      <div key={wk} className="rounded border-0 bg-[#080B14]/65 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-2">
                        <div className="flex justify-between text-slate-400">
                          <span className="truncate">{wk}</span>
                          <span className="text-[#2EC4B6]">{activeScan.rankingWeights[wk]}</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={40}
                          className="w-full mt-1"
                          value={activeScan.rankingWeights[wk]}
                          onChange={(e) =>
                            setActiveScan({
                              ...activeScan,
                              rankingWeights: { ...activeScan.rankingWeights, [wk]: Number(e.target.value) },
                            })
                          }
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Saved Custom Scans List */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                {scans.filter((s) => !s.isTemplate).map((s) => (
                  <div key={s.id} className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-3 flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[12.5px] font-semibold text-slate-100">{s.name}</div>
                      <div className="text-[11px] font-mono text-slate-400">v{s.version} · {s.timeframe} · {s.filterGroup.items.length} rules</div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button type="button" onClick={() => setActiveScan(JSON.parse(JSON.stringify(s)))} className="rounded border-0 bg-white/[0.05] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/[0.09]">
                        Load
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const next = scans.filter((x) => x.id !== s.id);
                          setScans(next);
                          applyStorageFeedback(saveScans(next));
                        }}
                        className="p-1 text-slate-500 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* AI Draft Scanner Definition Validator */}
              <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-200">Import AI Scan Definition (Validated JSON)</span>
                  <button
                    type="button"
                    onClick={() =>
                      onAskAi(
                        'Generate a custom MEVO Market Scanner v6.0 JSON scan definition inside a ```mevo-scan ... ``` block with name, category, description, timeframe, higherTimeframe, universeMode, marketTypes, filterGroup (nested AND/OR rules using valid METRIC_CATALOG fields), and rankingWeights.'
                      )
                    }
                    className="flex items-center gap-1 text-[11px] text-[#2EC4B6] hover:underline"
                  >
                    <Sparkles className="h-3 w-3" /> Ask AI for Scan
                  </button>
                </div>
                <textarea
                  rows={3}
                  placeholder="Paste ```mevo-scan ... ``` JSON..."
                  className="w-full rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-2 text-[11px] font-mono text-slate-200 focus:outline-none"
                  value={aiDraftText}
                  onChange={(e) => setAiDraftText(e.target.value)}
                />
                {aiDraftError && <div className="text-[11px] text-rose-400">{aiDraftError}</div>}
                <button
                  type="button"
                  disabled={!aiDraftText.trim()}
                  onClick={handleImportAiDraft}
                  className="rounded border-0 bg-[#2EC4B6]/20 px-3 py-1 text-xs text-[#2EC4B6] hover:bg-[#2EC4B6]/30 disabled:opacity-40"
                >
                  Validate &amp; Load Scan
                </button>
              </div>
            </div>
          )}

          {/* 3. BUILT-IN TEMPLATES */}
          {tab === 'templates' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs text-slate-400">
                  10 executable scan templates connected to the live filter &amp; ranking engine (zero static result tables).
                </p>
                <button
                  type="button"
                  onClick={() => {
                    const next = resetBuiltinTemplates(scans);
                    setScans(next);
                    applyStorageFeedback(saveScans(next));
                    onToast('Reset built-in templates');
                  }}
                  className="flex items-center gap-1 rounded border-0 bg-white/[0.05] px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/[0.09]"
                >
                  <RefreshCw className="h-3 w-3" /> Reset Templates
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {BUILTIN_SCAN_TEMPLATES.map((tpl) => (
                  <div key={tpl.id} className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-3 flex flex-col justify-between gap-2">
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="text-[13px] font-semibold text-slate-100">{tpl.name}</span>
                        <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[11px] font-mono uppercase text-[#2EC4B6]">
                          {tpl.category}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs text-slate-400">{tpl.description}</p>
                    </div>
                    <div className="flex items-center gap-1.5 pt-2 border-t border-white/[0.08]">
                      <button
                        type="button"
                        onClick={() => {
                          const loaded = { ...JSON.parse(JSON.stringify(tpl)), marketTypes: [activeMarket] } as ScanDefinition;
                          setActiveScan(loaded);
                          setTab('screener');
                          void executeScan(loaded);
                        }}
                        className="flex-1 rounded border-0 bg-[#2EC4B6] py-1.5 text-xs font-semibold text-[#041016]"
                      >
                        Run Now
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveScan({ ...JSON.parse(JSON.stringify(tpl)), marketTypes: [activeMarket] } as ScanDefinition);
                          setTab('custom');
                        }}
                        className="rounded border-0 bg-white/[0.05] px-2.5 py-1.5 text-xs text-slate-300 hover:bg-white/[0.09]"
                      >
                        Customize
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 4. WATCHLISTS */}
          {tab === 'watchlists' && (
            <div className="grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-3">
              <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-3 space-y-2 h-fit">
                <div className="text-[11px] font-mono uppercase text-slate-400">Named Watchlists</div>
                {watchlists.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => setActiveWlId(w.id)}
                    className={`w-full rounded px-2.5 py-1.5 text-left text-xs flex justify-between items-center ${
                      activeWl?.id === w.id ? 'bg-[#2EC4B6]/15 text-[#2EC4B6]' : 'text-slate-300 hover:bg-white/[0.05]'
                    }`}
                  >
                    <span className="truncate">{w.name}</span>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400">{w.items.length}</span>
                  </button>
                ))}
                <div className="flex gap-1 pt-2 border-t border-white/[0.08]">
                  <input
                    className="flex-1 min-w-0 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] px-2 py-1 text-[11px] text-slate-100 focus:outline-none"
                    placeholder="New list..."
                    value={newWlName}
                    onChange={(e) => setNewWlName(e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newWlName.trim()) return;
                      const nw: WatchlistRecord = {
                        id: `wl_${Date.now().toString(36)}`,
                        name: newWlName.trim(),
                        items: [],
                        createdAt: new Date().toISOString(),
                        updatedAt: new Date().toISOString(),
                      };
                      const next = [...watchlists, nw];
                      setWatchlists(next);
                      applyStorageFeedback(saveWatchlists(next));
                      setActiveWlId(nw.id);
                      setNewWlName('');
                    }}
                    className="rounded border-0 bg-[#2EC4B6] px-2 py-1 text-[11px] font-semibold text-[#041016]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="rounded-lg border-0 bg-white/[0.025] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-3 space-y-3">
                {activeWl && (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-sm font-semibold text-slate-100">{activeWl.name}</div>
                      <div className="flex items-center gap-1.5">
                        <input
                          className="w-32 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] px-2 py-1 text-xs font-mono text-slate-100 uppercase focus:outline-none"
                          placeholder="Add symbol..."
                          value={addSymText}
                          onChange={(e) => setAddSymText(e.target.value)}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            addToWatchlist(activeWl.id, addSymText, activeMarket);
                            setAddSymText('');
                          }}
                          className="rounded border-0 bg-[#2EC4B6] px-2.5 py-1 text-xs font-semibold text-[#041016]"
                        >
                          Add
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const s: ScanDefinition = { ...activeScan, universeMode: 'watchlist', watchlistId: activeWl.id };
                            setActiveScan(s);
                            setTab('screener');
                            void executeScan(s);
                          }}
                          className="rounded border-0 bg-[#2EC4B6]/15 px-2.5 py-1 text-xs text-[#2EC4B6] hover:bg-[#2EC4B6]/25"
                        >
                          Scan List
                        </button>
                      </div>
                    </div>
                    <table className="w-full text-[11px] font-mono text-left">
                      <thead className="text-slate-500 border-b border-white/[0.08]">
                        <tr>
                          <th className="py-1 pr-2">Symbol</th>
                          <th className="py-1 pr-2">Market</th>
                          <th className="py-1 pr-2 text-right">Last</th>
                          <th className="py-1 pr-2 text-right">24h%</th>
                          <th className="py-1 pr-2">Regime</th>
                          <th className="py-1 pr-2 text-right">Score</th>
                          <th className="py-1 text-right">Order</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {activeWl.items.map((it, idx) => {
                          const scanned = rows.find((r) => r.metrics.symbol === it.symbol && r.metrics.marketType === it.marketType);
                          const tk = it.marketType !== 'synthetic' && it.marketType !== 'csv' ? adapter.getTicker24h(it.marketType, it.symbol) : null;
                          const csvBars = it.marketType === 'csv' ? adapter.getBars(it.symbol, activeScan.timeframe, 2, 'csv') : [];
                          const px = scanned?.metrics.price ?? tk?.lastPrice ?? (csvBars.length ? csvBars[csvBars.length - 1].c : null);
                          const chg = scanned?.metrics.change24hPct ?? tk?.priceChangePercent ?? null;
                          return (
                            <tr key={`${it.marketType}:${it.symbol}`}>
                              <td className="py-1.5 pr-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onSelectInstrument(it.symbol, it.marketType);
                                    onClose();
                                  }}
                                  className="font-semibold text-slate-100 hover:text-[#2EC4B6]"
                                >
                                  {it.symbol}
                                </button>
                              </td>
                              <td className="py-1.5 pr-2 text-slate-400 uppercase text-[11px]">{it.marketType}</td>
                              <td className="py-1.5 pr-2 text-right text-slate-200">{px != null ? px.toLocaleString(undefined, { maximumFractionDigits: 4 }) : '—'}</td>
                              <td className={`py-1.5 pr-2 text-right ${chg == null ? 'text-slate-500' : chg >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                                {chg != null ? `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%` : '—'}
                              </td>
                              <td className="py-1.5 pr-2 text-[11px] text-slate-300">{scanned ? scanned.regimeAssessment.label : '—'}</td>
                              <td className="py-1.5 pr-2 text-right text-[#2EC4B6]">{scanned ? scanned.score.overallScore : '—'}</td>
                              <td className="py-1.5 text-right flex justify-end gap-1">
                                <button type="button" onClick={() => moveWatchlistItem(activeWl.id, idx, -1)} className="p-0.5 text-slate-500 hover:text-slate-200">
                                  <ArrowUp className="h-3 w-3" />
                                </button>
                                <button type="button" onClick={() => moveWatchlistItem(activeWl.id, idx, 1)} className="p-0.5 text-slate-500 hover:text-slate-200">
                                  <ArrowDown className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next = watchlists.map((w) =>
                                      w.id === activeWl.id ? { ...w, items: w.items.filter((_, i) => i !== idx) } : w
                                    );
                                    setWatchlists(next);
                                    applyStorageFeedback(saveWatchlists(next));
                                  }}
                                  className="p-0.5 text-slate-500 hover:text-rose-400"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </>
                )}
              </div>
            </div>
          )}

          {/* 5. MARKET INTELLIGENCE */}
          {tab === 'intelligence' && (
            <div className="space-y-3">
              {/* Honest Provider Coverage Card */}
              <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-3 text-[11px] font-mono space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-200">Provider Coverage &amp; Scope</span>
                  <span className="text-slate-400">{breadth.completenessNote}</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {providers.map((p) => (
                    <span
                      key={p.id}
                      className={`rounded border-0 px-2 py-0.5 ${
                        p.capabilities.isLive
                          ? 'bg-emerald-950/35 text-emerald-300'
                          : 'bg-white/[0.05] text-slate-400'
                      }`}
                    >
                      {p.name} ({p.capabilities.assetClasses.join('/')}) {p.capabilities.isLive ? '· LIVE' : '· NON-LIVE'}
                    </span>
                  ))}
                </div>
              </div>

              {breadth.warnings.length > 0 && (
                <div className="rounded-lg border-0 bg-amber-950/30 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-3 py-2 text-xs text-amber-200 space-y-0.5">
                  {breadth.warnings.map((w) => (
                    <div key={w} className="flex items-center gap-1.5">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {w}
                    </div>
                  ))}
                </div>
              )}

              {/* Breadth KPIs with explicit numerators/denominators */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 font-mono tabular-nums">
                <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-3">
                  <div className="text-[11px] uppercase text-slate-400">Adv / Dec / Flat (n={breadth.advDecSampleCount})</div>
                  <div className="text-[17px] font-semibold mt-1">
                    <span className="text-emerald-400">{breadth.advancingCount}</span> /{' '}
                    <span className="text-rose-400">{breadth.decliningCount}</span> /{' '}
                    <span className="text-slate-400">{breadth.unchangedCount}</span>
                  </div>
                </div>
                <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-3">
                  <div className="text-[11px] uppercase text-slate-400">New 20B H / L (n={breadth.availableCount})</div>
                  <div className="text-[17px] font-semibold mt-1">
                    <span className="text-emerald-400">{breadth.newHighsCount}</span> /{' '}
                    <span className="text-rose-400">{breadth.newLowsCount}</span>
                  </div>
                </div>
                <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-3">
                  <div className="text-[11px] uppercase text-slate-400">% Above EMA20</div>
                  <div className="text-[17px] font-semibold text-slate-100 mt-1">
                    {breadth.pctAboveEma20 != null ? `${breadth.pctAboveEma20.toFixed(0)}%` : 'N/A'}
                    <span className="ml-1 text-[11px] font-normal text-slate-400">
                      ({breadth.ema20AboveCount}/{breadth.ema20EligibleCount})
                    </span>
                  </div>
                </div>
                <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-3">
                  <div className="text-[11px] uppercase text-slate-400">% Above EMA50</div>
                  <div className="text-[17px] font-semibold text-slate-100 mt-1">
                    {breadth.pctAboveEma50 != null ? `${breadth.pctAboveEma50.toFixed(0)}%` : 'N/A'}
                    <span className="ml-1 text-[11px] font-normal text-slate-400">
                      ({breadth.ema50AboveCount}/{breadth.ema50EligibleCount})
                    </span>
                  </div>
                </div>
                <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-3">
                  <div className="text-[11px] uppercase text-slate-400">Avg ATR% (n={breadth.atrSampleCount})</div>
                  <div className="text-[17px] font-semibold text-amber-300 mt-1">{breadth.avgAtrPct != null ? `${breadth.avgAtrPct.toFixed(2)}%` : 'N/A'}</div>
                </div>
                <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-3">
                  <div className="text-[11px] uppercase text-slate-400">Top-5 Vol Share (n={breadth.quoteVolSampleCount})</div>
                  <div className="text-[17px] font-semibold text-[#2EC4B6] mt-1">{breadth.topVolumeSharePct != null ? `${breadth.topVolumeSharePct.toFixed(1)}%` : 'N/A'}</div>
                </div>
              </div>

              <MarketHeatmap rows={rows} onSelect={(r) => { setSelectedRow(r); setTab('screener'); }} />

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                <MomentumVolatilityScatter rows={rows} onSelect={(r) => { setSelectedRow(r); setTab('screener'); }} />
                <RegimeDistributionBars breadth={breadth} />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11.5px] font-mono tabular-nums">
                <div className="rounded-lg border-0 bg-white/[0.025] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-3">
                  <div className="mb-1.5 text-[11px] uppercase text-emerald-400">Leaders (Observed Universe)</div>
                  {breadth.leaders.map((l) => (
                    <div key={`${l.marketType}:${l.symbol}`} className="flex justify-between py-0.5">
                      <span className="text-slate-200">{l.symbol}</span>
                      <span className="text-emerald-400">{l.chgPct != null ? `+${l.chgPct.toFixed(2)}%` : '—'} (S:{l.score})</span>
                    </div>
                  ))}
                </div>
                <div className="rounded-lg border-0 bg-white/[0.025] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-3">
                  <div className="mb-1.5 text-[11px] uppercase text-rose-400">Laggards (Observed Universe)</div>
                  {breadth.laggards.map((l) => (
                    <div key={`${l.marketType}:${l.symbol}`} className="flex justify-between py-0.5">
                      <span className="text-slate-200">{l.symbol}</span>
                      <span className="text-rose-400">{l.chgPct != null ? `${l.chgPct.toFixed(2)}%` : '—'} (S:{l.score})</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 6. RELATIVE STRENGTH & CORRELATIONS */}
          {tab === 'relative' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3 rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-2.5 text-xs font-mono">
                <span className="text-slate-400">Benchmark:</span>
                <input
                  className={inputCls}
                  value={activeScan.benchmarkSymbol}
                  onChange={(e) => setActiveScan({ ...activeScan, benchmarkSymbol: e.target.value.toUpperCase() })}
                />
                <span className="text-slate-400">Lookback Bars:</span>
                <input
                  type="number"
                  min={10}
                  max={120}
                  className="w-16 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] px-2 py-1 text-slate-100 focus:outline-none"
                  value={activeScan.lookbackBars}
                  onChange={(e) => setActiveScan({ ...activeScan, lookbackBars: Math.max(10, Number(e.target.value) || 24) })}
                />
                <span className="text-[11px] text-slate-400">Correlations strictly use timestamp-aligned overlapping observed bars (min 10).</span>
              </div>

              <RelativeStrengthChart rows={rows} benchmark={activeScan.benchmarkSymbol} />

              <div className="rounded-lg border-0 bg-white/[0.025] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-3 overflow-x-auto space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                  <span className="uppercase text-slate-400">Cross-Market Pairwise &amp; Rolling (20) Correlations</span>
                  <span className="text-slate-400">
                    TF {correlationReport.universe.timeframe} · Lookback {correlationReport.universe.lookbackBars}b · Min overlap {correlationReport.universe.minOverlapRequired}b · Included{' '}
                    <strong className="text-[#2EC4B6]">{correlationReport.universe.includedCount}</strong>/{correlationReport.universe.eligibleBarCount} eligible (of {correlationReport.universe.candidateCount} scanned)
                  </span>
                </div>
                {correlationReport.universe.included.length > 0 && (
                  <div className="text-[11px] font-mono text-slate-400">
                    Universe: {correlationReport.universe.included.map((u) => `${u.symbol}(${u.barCount}b)`).join(', ')}
                    {correlationReport.universe.excluded.length > 0 && (
                      <span className="text-amber-300/90">
                        {' '}· Excluded ({correlationReport.universe.excluded.length}):{' '}
                        {correlationReport.universe.excluded
                          .slice(0, 6)
                          .map((e) => `${e.symbol} [${e.reason}]`)
                          .join(', ')}
                        {correlationReport.universe.excluded.length > 6 ? '…' : ''}
                      </span>
                    )}
                  </div>
                )}
                {correlationReport.pairs.length === 0 ? (
                  <div className="text-xs text-slate-400">Load historical bars via Run Scan to compute timestamp-aligned correlations.</div>
                ) : (
                  <table className="w-full text-[11.5px] font-mono tabular-nums text-left">
                    <thead className="text-slate-400 border-b border-white/[0.08]">
                      <tr>
                        <th className="py-1.5 pr-2">Pair</th>
                        <th className="py-1.5 pr-2 text-right">Corr</th>
                        <th className="py-1.5 pr-2 text-right">Roll-20</th>
                        <th className="py-1.5 pr-2 text-right">Overlap</th>
                        <th className="py-1.5">Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {correlationReport.pairs.slice(0, 28).map((c) => (
                        <tr key={`${c.a}_${c.b}`}>
                          <td className="py-1.5 pr-2 text-slate-200">{c.a} × {c.b}</td>
                          <td className={`py-1.5 pr-2 text-right font-semibold ${c.correlation == null ? 'text-slate-500' : Math.abs(c.correlation) >= 0.7 ? 'text-amber-300' : 'text-[#2EC4B6]'}`}>
                            {c.correlation != null ? c.correlation.toFixed(3) : 'N/A'}
                          </td>
                          <td className="py-1.5 pr-2 text-right text-slate-300">{c.rollingCorrelation20 != null ? c.rollingCorrelation20.toFixed(3) : 'N/A'}</td>
                          <td className="py-1.5 pr-2 text-right text-slate-400">{c.overlappingBars}</td>
                          <td className="py-1.5 text-[11px] text-amber-300/90">{c.sessionWarning || 'Aligned'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}

          {/* 7. MARKET REGIMES */}
          {tab === 'regimes' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-400">
                Multi-factor classification using ADX, EMA slope, swing structure, ATR percentile, realized volatility, range expansion, ROC, and relative volume. Evidence score (0–100) is heuristic, not a certainty or calibrated probability.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {rows.map((r) => {
                  const reg = r.regimeAssessment;
                  return (
                    <div key={r.key} className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-3 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[12.5px] font-mono font-semibold text-slate-100">{r.metrics.symbol}</span>
                        <span className={`rounded border-0 px-2 py-0.5 text-[11px] font-mono tabular-nums ${reg.isUncertain ? 'bg-amber-500/15 text-amber-300' : 'bg-[#2EC4B6]/15 text-[#2EC4B6]'}`}>
                          {reg.label} · {reg.evidenceScore}
                        </span>
                      </div>
                      <div className="text-[11.5px] text-slate-300 leading-relaxed">{reg.explanation}</div>
                      {reg.supportingFactors.length > 0 && (
                        <div className="text-[11px] text-emerald-300/90">+ {reg.supportingFactors[0]}</div>
                      )}
                      {reg.conflictingFactors.length > 0 && (
                        <div className="text-[11px] text-amber-300/90">! {reg.conflictingFactors[0]}</div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 8. SCAN HISTORY & SNAPSHOT DIFF */}
          {tab === 'history' && (
            <div className="space-y-3">
              {history.length >= 2 && (
                <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-3 space-y-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                    <span className="text-slate-300">Compare Snapshots:</span>
                    <select className={inputCls} value={diffA} onChange={(e) => setDiffA(e.target.value)}>
                      {history.map((h) => (
                        <option key={h.id} value={h.id}>
                          {h.scanName} ({h.executedAt.slice(11, 19)})
                        </option>
                      ))}
                    </select>
                    <span className="text-slate-500">→</span>
                    <select className={inputCls} value={diffB} onChange={(e) => setDiffB(e.target.value)}>
                      {history.map((h) => (
                        <option key={h.id} value={h.id}>
                          {h.scanName} ({h.executedAt.slice(11, 19)})
                        </option>
                      ))}
                    </select>
                  </div>
                  {snapDiff && (
                    <div className="space-y-1.5 text-[11px] font-mono">
                      {snapDiff.mismatchWarnings.length > 0 && (
                        <div className="text-amber-300">⚠ {snapDiff.mismatchWarnings.join(' · ')}</div>
                      )}
                      <div className="text-emerald-300">New Matches: {snapDiff.newMatches.join(', ') || 'None'}</div>
                      <div className="text-rose-300">Dropped: {snapDiff.droppedMatches.join(', ') || 'None'}</div>
                      {snapDiff.regimeFlips.length > 0 && (
                        <div className="text-blue-300">
                          Regime Flips: {snapDiff.regimeFlips.map((f) => `${f.symbol} (${f.prev}→${f.next})`).join(', ')}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {history.length === 0 ? (
                <div className="rounded-lg border-0 bg-white/[0.02] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-8 text-center text-xs text-slate-500">
                  No immutable scan snapshots recorded yet.
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                    <span>{history.length} saved snapshot(s)</span>
                    <button
                      type="button"
                      onClick={() =>
                        downloadText(
                          `mevo_scan_history_${new Date().toISOString().slice(0, 10)}.json`,
                          exportAllScanHistoryJson(history),
                          'application/json'
                        )
                      }
                      className="flex items-center gap-1 rounded border-0 bg-white/[0.05] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/[0.09] hover:text-[#2EC4B6]"
                    >
                      <Download className="h-3 w-3" /> Export All JSON
                    </button>
                  </div>
                  {history.map((h) => {
                    const hasSessionFull = Boolean(h.fullRows && h.fullRows.length > 0);
                    const isCompactedOnly = Boolean(!hasSessionFull && h.isCompactedSummary);
                    return (
                      <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-3 text-xs">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-100">
                            <span>{h.scanName}</span>
                            <span className="font-mono text-[11px] text-slate-400">v{h.scanVersion}</span>
                            {hasSessionFull ? (
                              <span className="rounded border-0 bg-emerald-950/40 px-1.5 py-0.5 text-[11px] font-mono text-emerald-300">
                                FULL ARCHIVE ({h.fullRows!.length} rows)
                              </span>
                            ) : isCompactedOnly ? (
                              <span
                                title={h.storageNotice || 'Compacted localStorage summary'}
                                className="rounded border-0 bg-amber-950/40 px-1.5 py-0.5 text-[11px] font-mono text-amber-300"
                              >
                                COMPACTED ({h.storedRowCount ?? h.rows.length}/{h.originalRowCount ?? h.rows.length} rows)
                              </span>
                            ) : null}
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
                            {h.executedAt.replace('T', ' ').slice(0, 19)} UTC · {h.marketTypes.join('/')} · {h.timeframe} · Matched {h.matchedCount}/{h.totalScanned} ({h.withBarsCount} w/ bars)
                            {h.universeCoverage ? ` · Cov ${h.universeCoverage.coveragePct.toFixed(1)}%` : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => downloadText(`mevo_scan_snap_${h.id}.json`, exportScanSnapshotJson(h), 'application/json')}
                            className="rounded border-0 bg-white/[0.05] px-2.5 py-1 text-[11px] font-mono text-slate-300 hover:bg-white/[0.09] hover:text-[#2EC4B6]"
                          >
                            JSON
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const delRes = deleteScanSnapshot(h.id);
                              setHistory(delRes.snapshots);
                              applyStorageFeedback({ ok: delRes.ok, error: delRes.error });
                            }}
                            className="p-1 text-slate-500 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
