/**
 * MEVO Charts — Historical Research & Pattern Intelligence Panel
 *
 * Modular Quant Lab tab wired directly to:
 *  - Durable local-first IndexedDB storage (`sharedHistoricalDataStore`)
 *  - Controlled Binance Vision archive importer (`importBinanceArchivesWithResume`)
 *  - Causal candlestick/chart pattern, market structure, regime & analogue scanners
 *  - Exact Student's t-test signal evaluation (no fabricated Brier probabilities)
 *  - Offline natural-language strategy builder (20 families, MEVO Script v1.0 compile + backtest)
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Database,
  Download,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import type { Bar, ChartConfig, MarketType, Timeframe } from '../../types/mevo';
import {
  ALL_STRATEGY_TEMPLATE_FAMILIES,
  analyzeMarketStructureIntelligence,
  buildAndEvaluateNaturalLanguageStrategy,
  classifyMarketRegimes,
  detectCandlePatterns,
  detectChartPatterns,
  evaluateCausalSignalPerformance,
  getSupportedResearchTimeframes,
  importBinanceArchivesWithResume,
  searchHistoricalAnalogues,
  sharedHistoricalDataStore,
  type CandlePatternScanReport,
  type ChartPatternScanReport,
  type ForwardHorizon,
  type GeneratedStrategyBundle,
  type HistoricalAnalogueSearchReport,
  type HistoricalImportJob,
  type MarketRegimeReport,
  type MarketStructureIntelReport,
  type PersistedDatasetRecord,
  type SignalEvaluationReport,
  type StorageEstimateInfo,
  type StructureConventionPreset,
} from '../../engine/research';

export interface HistoricalResearchPanelProps {
  activeChart: ChartConfig;
  activeBars: Bar[];
  onAskAi: (prompt: string) => void;
  onToast: (msg: string) => void;
}

function fmtBytes(bytes: number | null): string {
  if (bytes == null || !Number.isFinite(bytes)) return 'N/A';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function fmtNum(v: number | null | undefined, d = 2): string {
  if (v == null || !Number.isFinite(v)) return 'N/A';
  return v.toFixed(d);
}

export const HistoricalResearchPanel: React.FC<HistoricalResearchPanelProps> = ({
  activeChart,
  activeBars,
  onAskAi,
  onToast,
}) => {
  const [datasets, setDatasets] = useState<PersistedDatasetRecord[]>([]);
  const [jobs, setJobs] = useState<HistoricalImportJob[]>([]);
  const [storageInfo, setStorageInfo] = useState<StorageEstimateInfo | null>(null);
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>('active_chart');
  const [loadingStore, setLoadingStore] = useState(false);

  // Archive importer state
  const [impMarket, setImpMarket] = useState<'spot' | 'usdm' | 'coinm'>('spot');
  const [impDatasetType, setImpDatasetType] = useState<'klines' | 'aggTrades'>('klines');
  const [impSymbol, setImpSymbol] = useState<string>(activeChart.symbol || 'BTCUSDT');
  const [impInterval, setImpInterval] = useState<Timeframe>('1h');
  const [impCadence, setImpCadence] = useState<'monthly' | 'daily'>('monthly');
  const [impPeriodsText, setImpPeriodsText] = useState<string>('2025-01');
  const [importing, setImporting] = useState(false);
  const [activeJobProgress, setActiveJobProgress] = useState<HistoricalImportJob | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Research controls & outputs
  const [structureConvention, setStructureConvention] = useState<StructureConventionPreset>('smc_close_break');
  const [evalDirection, setEvalDirection] = useState<'BULLISH' | 'BEARISH'>('BULLISH');
  const [evalHorizon, setEvalHorizon] = useState<ForwardHorizon>(5);
  const [analoguePatternKey, setAnaloguePatternKey] = useState<string>('');
  const [strategyPrompt, setStrategyPrompt] = useState<string>(
    'Build a Bollinger + RSI mean reversion strategy with 1.5x ATR stop and 2R target'
  );

  const [candleReport, setCandleReport] = useState<CandlePatternScanReport | null>(null);
  const [chartReport, setChartReport] = useState<ChartPatternScanReport | null>(null);
  const [structureReport, setStructureReport] = useState<MarketStructureIntelReport | null>(null);
  const [regimeReport, setRegimeReport] = useState<MarketRegimeReport | null>(null);
  const [analogueReport, setAnalogueReport] = useState<HistoricalAnalogueSearchReport | null>(null);
  const [signalReport, setSignalReport] = useState<SignalEvaluationReport | null>(null);
  const [strategyBundle, setStrategyBundle] = useState<GeneratedStrategyBundle | null>(null);
  const [runningTool, setRunningTool] = useState<string | null>(null);

  const refreshStore = useCallback(async () => {
    setLoadingStore(true);
    try {
      const [ds, jb, est] = await Promise.all([
        sharedHistoricalDataStore.listDatasets(),
        sharedHistoricalDataStore.listImportJobs(),
        sharedHistoricalDataStore.getStorageEstimate(),
      ]);
      setDatasets(ds);
      setJobs(jb);
      setStorageInfo(est);
    } catch (err) {
      onToast(`Storage load error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoadingStore(false);
    }
  }, [onToast]);

  useEffect(() => {
    void refreshStore();
  }, [refreshStore]);

  const supportedIntervals = getSupportedResearchTimeframes(impMarket).filter((t) => t.supportedOnMarket);

  const resolveSelectedBars = useCallback(async (): Promise<{
    bars: Bar[];
    symbol: string;
    timeframe: Timeframe;
    marketType: MarketType;
    label: string;
  }> => {
    if (selectedDatasetId !== 'active_chart') {
      const ds = datasets.find((d) => d.id === selectedDatasetId);
      if (ds && ds.datasetKind === 'klines') {
        const loaded = await sharedHistoricalDataStore.loadBars(ds.id, { maxBars: 5000 });
        if (loaded.length > 0) {
          return {
            bars: loaded,
            symbol: ds.symbol,
            timeframe: ds.timeframe,
            marketType: ds.marketType,
            label: `${ds.symbol} ${ds.timeframe} (${ds.provenanceClass})`,
          };
        }
      }
    }
    return {
      bars: activeBars,
      symbol: activeChart.symbol,
      timeframe: activeChart.tf,
      marketType: (activeChart.marketType || 'spot') as MarketType,
      label: `Active Chart ${activeChart.symbol} ${activeChart.tf}`,
    };
  }, [activeBars, activeChart.marketType, activeChart.symbol, activeChart.tf, datasets, selectedDatasetId]);

  const handleStartImport = async (resumeJob?: HistoricalImportJob) => {
    const periods = resumeJob
      ? resumeJob.periods
      : impPeriodsText
          .split(/[,\s]+/)
          .map((p) => p.trim())
          .filter(Boolean);

    if (periods.length === 0) {
      onToast('Enter at least one archive period (e.g. 2025-01 or 2025-01-15).');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setImporting(true);
    try {
      const res = await importBinanceArchivesWithResume({
        marketType: resumeJob ? resumeJob.marketType : impMarket,
        datasetType: resumeJob ? resumeJob.datasetType : impDatasetType,
        symbol: resumeJob ? resumeJob.symbol : impSymbol.trim().toUpperCase(),
        interval: resumeJob ? (resumeJob.interval ?? undefined) : impInterval,
        cadence: resumeJob ? resumeJob.cadence : impCadence,
        periods,
        existingJobId: resumeJob?.id,
        signal: controller.signal,
        onJobUpdate: (j) => setActiveJobProgress({ ...j }),
      });
      setActiveJobProgress(res.job);
      onToast(
        res.job.status === 'completed'
          ? `Imported ${res.job.totalRecordsIngested} record(s) into local store.`
          : `Import job status: ${res.job.status}.`
      );
      await refreshStore();
    } catch (err) {
      onToast(`Import error: ${err instanceof Error ? err.message : String(err)}`);
      await refreshStore();
    } finally {
      setImporting(false);
      abortRef.current = null;
    }
  };

  const handleCancelImport = () => {
    abortRef.current?.abort();
    onToast('Cancelling archive import after current chunk...');
  };

  const handleDeleteDataset = async (id: string) => {
    await sharedHistoricalDataStore.deleteDataset(id);
    if (selectedDatasetId === id) setSelectedDatasetId('active_chart');
    onToast('Deleted persisted dataset.');
    await refreshStore();
  };

  const runAnalyzer = async (kind: 'candles' | 'charts' | 'structure' | 'regime' | 'analogues' | 'signal' | 'strategy') => {
    setRunningTool(kind);
    try {
      const src = await resolveSelectedBars();
      if (src.bars.length === 0) {
        onToast('No bars available on selected source.');
        return;
      }
      if (kind === 'candles') {
        setCandleReport(detectCandlePatterns(src.bars, { includeDevelopingTrailingBar: true }));
      } else if (kind === 'charts') {
        setChartReport(detectChartPatterns(src.bars, { includeDeveloping: true }));
      } else if (kind === 'structure') {
        setStructureReport(analyzeMarketStructureIntelligence(src.bars, { convention: structureConvention }));
      } else if (kind === 'regime') {
        setRegimeReport(classifyMarketRegimes(src.bars));
      } else if (kind === 'analogues') {
        setAnalogueReport(
          searchHistoricalAnalogues(
            src.bars,
            {
              ...(analoguePatternKey.trim() ? { candlePatternKey: analoguePatternKey.trim() } : {}),
              maxResults: 10,
            },
            {
              instrument: src.symbol,
              timeframe: src.timeframe,
              marketType: src.marketType,
              dataProvenance: src.label,
            }
          )
        );
      } else if (kind === 'signal') {
        const scan = detectCandlePatterns(src.bars, { includeDevelopingTrailingBar: false });
        const triggers = scan.detections
          .filter((d) =>
            analoguePatternKey.trim()
              ? d.patternKey.toLowerCase().includes(analoguePatternKey.trim().toLowerCase())
              : d.bias === evalDirection
          )
          .map((d) => ({ barIndex: d.endIndex }));
        setSignalReport(
          evaluateCausalSignalPerformance({
            signalName: analoguePatternKey.trim()
              ? `candle:${analoguePatternKey.trim()}`
              : `causal_${evalDirection.toLowerCase()}_candles`,
            bars: src.bars,
            triggers,
            direction: evalDirection,
            horizonBars: evalHorizon,
          })
        );
      } else if (kind === 'strategy') {
        setStrategyBundle(
          buildAndEvaluateNaturalLanguageStrategy({
            promptText: strategyPrompt,
            bars: src.bars,
            symbol: src.symbol,
            timeframe: src.timeframe,
            marketType: src.marketType,
          })
        );
      }
    } catch (err) {
      onToast(`Analysis error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setRunningTool(null);
    }
  };

  return (
    <div className="space-y-4 text-xs text-slate-200">
      {/* Storage & Persisted Datasets */}
      <div className="rounded border border-[#1E293B] bg-[#0B111E] p-3.5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-[#2EC4B6]" />
            <h3 className="font-semibold text-white">Local Historical Data Store</h3>
            <span className="rounded border border-[#1E293B] bg-[#111927] px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-300">
              {storageInfo?.backend ?? 'checking...'}
            </span>
          </div>
          <div className="flex items-center gap-3 font-mono text-[11px] text-slate-400">
            <span>Datasets: {storageInfo?.datasetCount ?? 0}</span>
            <span>Tracked: {fmtBytes(storageInfo?.trackedDatasetBytes ?? null)}</span>
            {storageInfo?.quotaBytes != null && (
              <span>Quota: {fmtBytes(storageInfo.usageBytes)} / {fmtBytes(storageInfo.quotaBytes)}</span>
            )}
            <button
              type="button"
              onClick={() => void refreshStore()}
              className="flex items-center gap-1 rounded border border-[#1E293B] px-2 py-1 text-[11px] text-slate-300 hover:border-[#2EC4B6]"
            >
              <RefreshCw className={`h-3 w-3 ${loadingStore ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
        </div>

        {/* Source Selector */}
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded border border-[#1E293B] bg-[#0F172A]/60 px-2.5 py-2">
          <span className="text-[11px] text-slate-400">Analysis Source:</span>
          <select
            value={selectedDatasetId}
            onChange={(e) => setSelectedDatasetId(e.target.value)}
            className="rounded border border-[#1E293B] bg-[#0B111E] px-2 py-1 font-mono text-[11px] text-white"
          >
            <option value="active_chart">
              Active Chart — {activeChart.symbol} {activeChart.tf} ({activeBars.length} bars)
            </option>
            {datasets
              .filter((d) => d.datasetKind === 'klines')
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.symbol} {d.timeframe} [{d.marketType}] — {d.recordCount} bars ({d.provenanceClass})
                </option>
              ))}
          </select>
        </div>

        {datasets.length === 0 ? (
          <p className="rounded border border-dashed border-[#1E293B] p-3 text-[11px] text-slate-400">
            No persisted datasets stored in IndexedDB yet. Active chart bars are used automatically, or import Binance Vision archives below (non-commercial research license).
          </p>
        ) : (
          <div className="max-h-44 overflow-auto rounded border border-[#1E293B]">
            <table className="w-full text-left font-mono text-[11px]">
              <thead className="bg-[#111927] text-slate-400">
                <tr>
                  <th className="px-2 py-1.5">Symbol</th>
                  <th className="px-2 py-1.5">Kind/TF</th>
                  <th className="px-2 py-1.5">Market</th>
                  <th className="px-2 py-1.5">Records</th>
                  <th className="px-2 py-1.5">Provenance</th>
                  <th className="px-2 py-1.5">Quality</th>
                  <th className="px-2 py-1.5">Gaps</th>
                  <th className="px-2 py-1.5">SHA-256</th>
                  <th className="px-2 py-1.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E293B]">
                {datasets.map((d) => (
                  <tr key={d.id} className="hover:bg-[#111927]/50">
                    <td className="px-2 py-1.5 font-semibold text-white">{d.symbol}</td>
                    <td className="px-2 py-1.5 text-slate-300">
                      {d.datasetKind === 'aggTrades' ? 'aggTrades' : d.timeframe}
                    </td>
                    <td className="px-2 py-1.5 uppercase text-slate-400">{d.marketType}</td>
                    <td className="px-2 py-1.5 text-slate-200">{d.recordCount.toLocaleString()}</td>
                    <td className="px-2 py-1.5 text-amber-300">{d.provenanceClass}</td>
                    <td className="px-2 py-1.5 text-emerald-300">{d.dataQualityStatus}</td>
                    <td className="px-2 py-1.5 text-slate-300">{d.missingCandleCount}</td>
                    <td className="px-2 py-1.5 text-slate-400">
                      {d.checksumSha256 ? `${d.checksumSha256.slice(0, 8)}…` : '—'}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      <button
                        type="button"
                        onClick={() => void handleDeleteDataset(d.id)}
                        className="rounded p-1 text-slate-500 hover:text-rose-400"
                        title="Delete persisted dataset"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Controlled Archive Importer */}
      <div className="rounded border border-[#1E293B] bg-[#0B111E] p-3.5">
        <div className="mb-2.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Download className="h-4 w-4 text-blue-400" />
            <h3 className="font-semibold text-white">Binance Vision Archive Importer (Resumable)</h3>
          </div>
          <span className="text-[10px] text-amber-300/90">Non-commercial research use only</span>
        </div>

        <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
          <select
            value={impMarket}
            onChange={(e) => setImpMarket(e.target.value as 'spot' | 'usdm' | 'coinm')}
            className="rounded border border-[#1E293B] bg-[#111927] px-2 py-1.5 font-mono text-[11px] text-white"
          >
            <option value="spot">Spot</option>
            <option value="usdm">USD-M Futures</option>
            <option value="coinm">COIN-M Futures</option>
          </select>
          <select
            value={impDatasetType}
            onChange={(e) => setImpDatasetType(e.target.value as 'klines' | 'aggTrades')}
            className="rounded border border-[#1E293B] bg-[#111927] px-2 py-1.5 font-mono text-[11px] text-white"
          >
            <option value="klines">Klines (OHLCV)</option>
            <option value="aggTrades">aggTrades (Raw)</option>
          </select>
          <input
            type="text"
            value={impSymbol}
            onChange={(e) => setImpSymbol(e.target.value.toUpperCase())}
            placeholder="BTCUSDT"
            className="rounded border border-[#1E293B] bg-[#111927] px-2 py-1.5 font-mono text-[11px] text-white"
          />
          {impDatasetType === 'klines' ? (
            <select
              value={impInterval}
              onChange={(e) => setImpInterval(e.target.value as Timeframe)}
              className="rounded border border-[#1E293B] bg-[#111927] px-2 py-1.5 font-mono text-[11px] text-white"
            >
              {supportedIntervals.map((t) => (
                <option key={t.timeframe} value={t.timeframe}>
                  {t.timeframe} ({t.nativeOrResampled})
                </option>
              ))}
            </select>
          ) : (
            <div className="flex items-center rounded border border-[#1E293B] bg-[#111927]/50 px-2 py-1.5 font-mono text-[10px] text-slate-400">
              No interval needed
            </div>
          )}
          <select
            value={impCadence}
            onChange={(e) => setImpCadence(e.target.value as 'monthly' | 'daily')}
            className="rounded border border-[#1E293B] bg-[#111927] px-2 py-1.5 font-mono text-[11px] text-white"
          >
            <option value="monthly">Monthly (YYYY-MM)</option>
            <option value="daily">Daily (YYYY-MM-DD)</option>
          </select>
          <input
            type="text"
            value={impPeriodsText}
            onChange={(e) => setImpPeriodsText(e.target.value)}
            placeholder={impCadence === 'monthly' ? '2025-01, 2025-02' : '2025-01-15'}
            className="rounded border border-[#1E293B] bg-[#111927] px-2 py-1.5 font-mono text-[11px] text-white"
          />
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {!importing ? (
            <button
              type="button"
              onClick={() => void handleStartImport()}
              className="flex items-center gap-1.5 rounded bg-[#2563EB] px-3 py-1.5 font-medium text-white hover:bg-blue-500"
            >
              <Download className="h-3.5 w-3.5" /> Import Archives
            </button>
          ) : (
            <button
              type="button"
              onClick={handleCancelImport}
              className="flex items-center gap-1.5 rounded bg-rose-600 px-3 py-1.5 font-medium text-white hover:bg-rose-500"
            >
              <Square className="h-3.5 w-3.5" /> Cancel
            </button>
          )}
          {activeJobProgress && (
            <span className="font-mono text-[11px] text-slate-300">
              {activeJobProgress.status.toUpperCase()} — {activeJobProgress.progressPct}% ({activeJobProgress.completedPeriods.length}/{activeJobProgress.periods.length} periods, {activeJobProgress.totalRecordsIngested} rows, {activeJobProgress.duplicatesSkipped} dup skipped)
            </span>
          )}
        </div>

        {jobs.some((j) => j.status === 'cancelled' || j.status === 'paused' || j.status === 'failed') && (
          <div className="mt-2.5 space-y-1 border-t border-[#1E293B] pt-2">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
              Incomplete / Resumable Jobs
            </div>
            {jobs
              .filter((j) => j.status === 'cancelled' || j.status === 'paused' || j.status === 'failed')
              .slice(0, 5)
              .map((j) => (
                <div
                  key={j.id}
                  className="flex items-center justify-between rounded border border-[#1E293B] bg-[#111927]/60 px-2.5 py-1.5 font-mono text-[11px]"
                >
                  <span>
                    {j.symbol} [{j.marketType}/{j.datasetType}] — {j.completedPeriods.length}/{j.periods.length} ({j.status})
                  </span>
                  <button
                    type="button"
                    disabled={importing}
                    onClick={() => void handleStartImport(j)}
                    className="rounded border border-[#2EC4B6]/50 px-2 py-0.5 text-[10px] text-[#2EC4B6] hover:bg-[#2EC4B6]/10 disabled:opacity-50"
                  >
                    Resume
                  </button>
                </div>
              ))}
          </div>
        )}
      </div>

      {/* Causal Pattern / Structure / Regime / Analogue / Signal Evaluation Runners */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="rounded border border-[#1E293B] bg-[#0B111E] p-3.5">
          <div className="mb-2.5 flex items-center gap-2">
            <Search className="h-4 w-4 text-[#2EC4B6]" />
            <h3 className="font-semibold text-white">Causal Pattern, Structure & Regime Explorer</h3>
          </div>
          <div className="mb-2.5 flex flex-wrap items-center gap-2">
            <select
              value={structureConvention}
              onChange={(e) => setStructureConvention(e.target.value as StructureConventionPreset)}
              className="rounded border border-[#1E293B] bg-[#111927] px-2 py-1 font-mono text-[11px] text-white"
            >
              <option value="smc_close_break">SMC Close-Break</option>
              <option value="ict_wick_or_close">ICT Wick-or-Close</option>
              <option value="dow_swing_break">Dow Swing Break</option>
            </select>
            <button type="button" onClick={() => void runAnalyzer('candles')} className="rounded border border-[#1E293B] bg-[#111927] px-2.5 py-1 text-[11px] hover:border-[#2EC4B6]">
              {runningTool === 'candles' ? 'Running…' : 'Candle Patterns'}
            </button>
            <button type="button" onClick={() => void runAnalyzer('charts')} className="rounded border border-[#1E293B] bg-[#111927] px-2.5 py-1 text-[11px] hover:border-[#2EC4B6]">
              {runningTool === 'charts' ? 'Running…' : 'Chart Patterns'}
            </button>
            <button type="button" onClick={() => void runAnalyzer('structure')} className="rounded border border-[#1E293B] bg-[#111927] px-2.5 py-1 text-[11px] hover:border-[#2EC4B6]">
              {runningTool === 'structure' ? 'Running…' : 'Market Structure'}
            </button>
            <button type="button" onClick={() => void runAnalyzer('regime')} className="rounded border border-[#1E293B] bg-[#111927] px-2.5 py-1 text-[11px] hover:border-[#2EC4B6]">
              {runningTool === 'regime' ? 'Running…' : 'Market Regime'}
            </button>
          </div>

          <div className="space-y-2 font-mono text-[11px]">
            {candleReport && (
              <div className="rounded border border-[#1E293B] bg-[#111927]/70 p-2">
                <div className="font-semibold text-[#2EC4B6]">
                  Candle Patterns: {candleReport.detections.length} causal detections ({candleReport.closedBarCount} closed bars)
                </div>
                <div className="mt-1 text-slate-300">
                  Latest: {candleReport.latestPatterns.slice(-4).map((p) => `${p.name} [${p.bias}/${p.status}]`).join(' · ') || 'None'}
                </div>
              </div>
            )}
            {chartReport && (
              <div className="rounded border border-[#1E293B] bg-[#111927]/70 p-2">
                <div className="font-semibold text-[#2EC4B6]">
                  Chart Formations: {chartReport.detections.length} causal detections
                </div>
                <div className="mt-1 text-slate-300">
                  Active/Recent: {chartReport.activeOrRecent.slice(-3).map((d) => `${d.displayName} (${d.status}, inv=${d.invalidationLevel ?? '—'})`).join(' · ') || 'None'}
                </div>
              </div>
            )}
            {structureReport && (
              <div className="rounded border border-[#1E293B] bg-[#111927]/70 p-2">
                <div className="font-semibold text-[#2EC4B6]">
                  Structure ({structureReport.conventionUsed}): {structureReport.bias} / {structureReport.regime}
                </div>
                <div className="mt-1 text-slate-300">
                  Close breaks: {structureReport.breakVsSweepCounts.closeBreaks} · Wick sweeps: {structureReport.breakVsSweepCounts.wickSweeps} · Unconfirmed pivots: {structureReport.unconfirmedCandidatePivots.length}
                </div>
                {structureReport.premiumDiscount && (
                  <div className="mt-0.5 text-slate-400">
                    Range Zone: {structureReport.premiumDiscount.currentZone} ({structureReport.premiumDiscount.pctInRange.toFixed(1)}%)
                  </div>
                )}
              </div>
            )}
            {regimeReport && (
              <div className="rounded border border-[#1E293B] bg-[#111927]/70 p-2">
                <div className="font-semibold text-[#2EC4B6]">
                  Regime: {regimeReport.currentRegime} ({regimeReport.barCount} bars)
                </div>
                <div className="mt-1 text-slate-300">{regimeReport.currentExplanation}</div>
              </div>
            )}
          </div>
        </div>

        {/* Analogue Matcher & Statistical Signal Evaluator */}
        <div className="rounded border border-[#1E293B] bg-[#0B111E] p-3.5">
          <div className="mb-2.5 flex items-center gap-2">
            <Activity className="h-4 w-4 text-blue-400" />
            <h3 className="font-semibold text-white">Historical Analogues & Student&apos;s t Signal Evaluation</h3>
          </div>
          <div className="mb-2.5 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={analoguePatternKey}
              onChange={(e) => setAnaloguePatternKey(e.target.value)}
              placeholder="Pattern key (optional, e.g. engulfing)"
              className="rounded border border-[#1E293B] bg-[#111927] px-2 py-1 font-mono text-[11px] text-white"
            />
            <select
              value={evalDirection}
              onChange={(e) => setEvalDirection(e.target.value as 'BULLISH' | 'BEARISH')}
              className="rounded border border-[#1E293B] bg-[#111927] px-2 py-1 font-mono text-[11px] text-white"
            >
              <option value="BULLISH">Bullish</option>
              <option value="BEARISH">Bearish</option>
            </select>
            <select
              value={evalHorizon}
              onChange={(e) => setEvalHorizon(Number(e.target.value) as ForwardHorizon)}
              className="rounded border border-[#1E293B] bg-[#111927] px-2 py-1 font-mono text-[11px] text-white"
            >
              {[1, 3, 5, 10, 20].map((h) => (
                <option key={h} value={h}>
                  h={h} bars
                </option>
              ))}
            </select>
            <button type="button" onClick={() => void runAnalyzer('analogues')} className="rounded border border-[#1E293B] bg-[#111927] px-2.5 py-1 text-[11px] hover:border-blue-400">
              {runningTool === 'analogues' ? 'Running…' : 'Find Analogues'}
            </button>
            <button type="button" onClick={() => void runAnalyzer('signal')} className="rounded border border-[#1E293B] bg-[#111927] px-2.5 py-1 text-[11px] hover:border-blue-400">
              {runningTool === 'signal' ? 'Running…' : 'Evaluate Signal'}
            </button>
          </div>

          <div className="space-y-2 font-mono text-[11px]">
            {analogueReport && (
              <div className="rounded border border-[#1E293B] bg-[#111927]/70 p-2">
                <div className="font-semibold text-blue-300">
                  Analogues Found: {analogueReport.totalMatchesFound} / {analogueReport.totalClosedBarsScanned} closed bars
                </div>
                <div className="mt-1 text-slate-300">
                  Dominant regime: {analogueReport.dominantRegime ?? 'N/A'} ({fmtNum(analogueReport.regimeConcentrationPct, 1)}%)
                </div>
                <div className="mt-0.5 text-slate-400">{analogueReport.unbiasedSamplingNote}</div>
              </div>
            )}
            {signalReport && (
              <div className="rounded border border-[#1E293B] bg-[#111927]/70 p-2 space-y-1">
                <div className="font-semibold text-blue-300">
                  {signalReport.signalName} — Evidence: {signalReport.qualitativeEvidence}
                </div>
                <div className="text-slate-300">
                  n={signalReport.positiveSignals} · Precision={signalReport.precision != null ? `${(signalReport.precision * 100).toFixed(1)}%` : 'N/A'} · Baseline={signalReport.baselinePositiveRate != null ? `${(signalReport.baselinePositiveRate * 100).toFixed(1)}%` : 'N/A'} · Purged={signalReport.purgedCount}
                </div>
                <div className="text-slate-300">
                  Student&apos;s t={fmtNum(signalReport.tStatistic, 3)} (df={signalReport.degreesOfFreedom ?? 'N/A'}) · Two-sided p={fmtNum(signalReport.twoSidedPValue, 4)} · Excess mean={fmtNum(signalReport.excessMeanReturnPct, 3)}%
                </div>
                <div className="text-slate-400">{signalReport.brierPopulationNote}</div>
                {signalReport.warnings.length > 0 && (
                  <div className="text-amber-300/90">{signalReport.warnings[0]}</div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Natural Language Strategy Builder */}
      <div className="rounded border border-[#1E293B] bg-[#0B111E] p-3.5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Play className="h-4 w-4 text-[#2EC4B6]" />
            <h3 className="font-semibold text-white">Offline Strategy Research Builder ({ALL_STRATEGY_TEMPLATE_FAMILIES.length} Families)</h3>
          </div>
          <span className="text-[10px] text-slate-400">MEVO Script v1.0 compile + universal simulator (no live orders / no MQL5)</span>
        </div>

        <div className="flex flex-col gap-2 md:flex-row">
          <input
            type="text"
            value={strategyPrompt}
            onChange={(e) => setStrategyPrompt(e.target.value)}
            placeholder="Describe a strategy (e.g. Donchian breakout with ADX > 20, 2x ATR stop, 2.5R target)"
            className="flex-1 rounded border border-[#1E293B] bg-[#111927] px-2.5 py-1.5 text-xs text-white"
          />
          <button
            type="button"
            onClick={() => void runAnalyzer('strategy')}
            className="flex items-center justify-center gap-1.5 rounded bg-[#2EC4B6] px-3 py-1.5 font-semibold text-[#0B111E] hover:bg-teal-300"
          >
            <Play className="h-3.5 w-3.5" /> {runningTool === 'strategy' ? 'Simulating…' : 'Compile & Simulate'}
          </button>
          <button
            type="button"
            onClick={() => onAskAi(`Research and evaluate this strategy offline: ${strategyPrompt}`)}
            className="flex items-center justify-center gap-1.5 rounded border border-[#2563EB]/50 bg-[#2563EB]/10 px-3 py-1.5 text-blue-300 hover:bg-[#2563EB]/20"
          >
            <Sparkles className="h-3.5 w-3.5" /> Ask MEVO AI
          </button>
        </div>

        {strategyBundle && (
          <div className="mt-3 space-y-2 font-mono text-[11px]">
            {strategyBundle.intent.needsClarification ? (
              <div className="rounded border border-amber-500/40 bg-amber-950/30 p-2.5 text-amber-200">
                <div className="font-semibold">Clarification required before simulating:</div>
                {strategyBundle.intent.clarifyingQuestions.map((q) => (
                  <div key={q} className="mt-1">• {q}</div>
                ))}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
                  <div className="rounded border border-[#1E293B] bg-[#111927] p-2">
                    <div className="text-[10px] text-slate-400">Family</div>
                    <div className="text-white">{strategyBundle.intent.family}</div>
                  </div>
                  <div className="rounded border border-[#1E293B] bg-[#111927] p-2">
                    <div className="text-[10px] text-slate-400">MEVO Script</div>
                    {(() => {
                      const errCount =
                        strategyBundle.mevoScriptCompiled?.diagnostics.filter((d) => d.severity === 'error').length ?? 0;
                      return (
                        <div className={errCount === 0 ? 'text-emerald-300' : 'text-rose-300'}>
                          {errCount === 0 ? 'Compiled (0 errors)' : `${errCount} error(s)`}
                        </div>
                      );
                    })()}
                  </div>
                  <div className="rounded border border-[#1E293B] bg-[#111927] p-2">
                    <div className="text-[10px] text-slate-400">Net Return vs B&H</div>
                    <div className="text-white">
                      {strategyBundle.backtestReport ? `${fmtNum(strategyBundle.backtestReport.netReturnPct)}%` : 'N/A'} / {strategyBundle.buyAndHoldBaseline ? `${fmtNum(strategyBundle.buyAndHoldBaseline.returnPct)}%` : 'N/A'}
                    </div>
                  </div>
                  <div className="rounded border border-[#1E293B] bg-[#111927] p-2">
                    <div className="text-[10px] text-slate-400">Trades / Win Rate</div>
                    <div className="text-white">
                      {strategyBundle.backtestReport ? `${strategyBundle.backtestReport.totalTrades} / ${fmtNum(strategyBundle.backtestReport.winRatePct, 1)}%` : 'N/A'}
                    </div>
                  </div>
                  <div className="rounded border border-[#1E293B] bg-[#111927] p-2">
                    <div className="text-[10px] text-slate-400">Max DD / WF Folds</div>
                    <div className="text-white">
                      {strategyBundle.backtestReport ? `${fmtNum(strategyBundle.backtestReport.maxDrawdownPct)}%` : 'N/A'} / {strategyBundle.walkForwardReport?.folds.length ?? 0}
                    </div>
                  </div>
                </div>
                {strategyBundle.limitations.length > 0 && (
                  <div className="rounded border border-[#1E293B] bg-[#111927]/50 p-2 text-slate-400">
                    {strategyBundle.limitations.map((l) => (
                      <div key={l}>• {l}</div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
