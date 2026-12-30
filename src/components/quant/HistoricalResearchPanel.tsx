/**
 * MEVO Charts — Multi-Asset Historical Research & Pattern Intelligence Panel
 *
 * Customer-facing Quant Lab tab powered by MEVO Market Data by default (no manual uploads,
 * no archive download forms, no provider keys, no internal provider logs).
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Globe,
  Link2,
  Play,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import {
  fetchMultiAssetBars,
  fetchMultiAssetCatalog,
  formatFreshnessBadge,
  type MultiAssetBarsResponse,
  type MultiAssetInstrumentResponse,
} from '../../engine/multiAssetAdapter';
import type { Bar, ChartConfig, MarketType, Timeframe } from '../../types/mevo';
import {
  ALL_STRATEGY_TEMPLATE_FAMILIES,
  analyzeMarketStructureIntelligence,
  buildAndEvaluateNaturalLanguageStrategy,
  classifyMarketRegimes,
  detectCandlePatterns,
  detectChartPatterns,
  evaluateCausalSignalPerformance,
  searchHistoricalAnalogues,
  type CandlePatternScanReport,
  type ChartPatternScanReport,
  type ForwardHorizon,
  type GeneratedStrategyBundle,
  type HistoricalAnalogueSearchReport,
  type MarketRegimeReport,
  type MarketStructureIntelReport,
  type SignalEvaluationReport,
  type StructureConventionPreset,
} from '../../engine/research';

export interface HistoricalResearchPanelProps {
  activeChart: ChartConfig;
  activeBars: Bar[];
  onAskAi: (prompt: string) => void;
  onToast: (msg: string) => void;
}

type AssetFilter = 'all' | 'crypto' | 'forex' | 'equity' | 'etf' | 'index' | 'commodity';

function fmtNum(v: number | null | undefined, d = 2): string {
  if (v == null || !Number.isFinite(v)) return 'N/A';
  return v.toFixed(d);
}

function fmtDate(ts: number | null | undefined): string {
  if (!ts || !Number.isFinite(ts)) return '—';
  return new Date(ts).toISOString().slice(0, 10);
}

function badgeClass(label: string): string {
  switch (label) {
    case 'live':
      return 'border-0 bg-emerald-500/20 text-emerald-300';
    case 'delayed':
    case 'end_of_day':
    case 'reference_rate':
      return 'border-0 bg-blue-500/20 text-blue-300';
    case 'demo':
      return 'border-0 bg-amber-500/20 text-amber-300';
    default:
      return 'border-0 bg-white/[0.06] text-slate-400';
  }
}

export const HistoricalResearchPanel: React.FC<HistoricalResearchPanelProps> = ({
  activeChart,
  activeBars,
  onAskAi,
  onToast,
}) => {
  const [catalog, setCatalog] = useState<MultiAssetInstrumentResponse['items']>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [assetFilter, setAssetFilter] = useState<AssetFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSource, setSelectedSource] = useState<string>('active_chart');
  const [selectedMeta, setSelectedMeta] = useState<MultiAssetBarsResponse | null>(null);
  const [allowDemoPreview, setAllowDemoPreview] = useState(false);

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

  const refreshCatalog = useCallback(async () => {
    setLoadingCatalog(true);
    try {
      const items = await fetchMultiAssetCatalog({ limit: 200 });
      setCatalog(items);
    } catch (err) {
      onToast(`Unable to refresh market data list: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoadingCatalog(false);
    }
  }, [onToast]);

  useEffect(() => {
    void refreshCatalog();
  }, [refreshCatalog]);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toUpperCase();
    return catalog.filter((item) => {
      if (assetFilter !== 'all' && item.assetClass !== assetFilter) return false;
      if (!q) return true;
      return (
        item.symbol.toUpperCase().includes(q) ||
        item.name.toUpperCase().includes(q) ||
        item.exchangeLabel.toUpperCase().includes(q) ||
        item.currency.toUpperCase().includes(q)
      );
    });
  }, [catalog, assetFilter, searchQuery]);

  const resolveSelectedBars = useCallback(async (): Promise<{
    bars: Bar[];
    symbol: string;
    timeframe: Timeframe;
    marketType: MarketType;
    label: string;
  }> => {
    if (selectedSource !== 'active_chart') {
      const { meta, bars } = await fetchMultiAssetBars({
        instrumentId: selectedSource,
        timeframe: '1d',
        limit: 1000,
        adjusted: true,
        allowDemo: allowDemoPreview,
      });
      setSelectedMeta(meta);
      const mType: MarketType = meta.assetClass === 'crypto' ? 'spot' : meta.assetClass;
      return {
        bars,
        symbol: meta.symbol,
        timeframe: '1d',
        marketType: mType,
        label: `${meta.symbol} (${meta.exchangeLabel} · ${formatFreshnessBadge(meta.freshnessLabel)})`,
      };
    }
    setSelectedMeta(null);
    return {
      bars: activeBars,
      symbol: activeChart.symbol,
      timeframe: activeChart.tf,
      marketType: (activeChart.marketType || 'spot') as MarketType,
      label: `Active Chart ${activeChart.symbol} ${activeChart.tf}`,
    };
  }, [activeBars, activeChart.marketType, activeChart.symbol, activeChart.tf, allowDemoPreview, selectedSource]);

  const runAnalyzer = async (
    kind: 'candles' | 'charts' | 'structure' | 'regime' | 'analogues' | 'signal' | 'strategy'
  ) => {
    setRunningTool(kind);
    try {
      const src = await resolveSelectedBars();
      if (src.bars.length === 0) {
        onToast('No historical bars are available yet for this instrument. Choose another market or enable Sample Preview.');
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
      {/* MEVO Market Data Availability & Browser */}
      <div className="rounded bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] border-0 p-3.5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-[#2EC4B6]" />
            <h3 className="font-semibold text-white">MEVO Market Data</h3>
            <span className="rounded border-0 bg-[#2EC4B6]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#2EC4B6]">
              Platform-Managed · No Setup Needed
            </span>
          </div>
          <div className="flex items-center gap-2">
            <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-400">
              <input
                type="checkbox"
                checked={allowDemoPreview}
                onChange={(e) => setAllowDemoPreview(e.target.checked)}
                className="accent-[#2EC4B6]"
              />
              Allow Sample Preview
            </label>
            <button
              type="button"
              onClick={() => void refreshCatalog()}
              className="flex items-center gap-1 rounded border-0 bg-white/[0.05] hover:bg-[#2EC4B6]/15 hover:text-[#2EC4B6] px-2 py-1 text-[11px] text-slate-300"
            >
              <RefreshCw className={`h-3 w-3 ${loadingCatalog ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
        </div>

        {/* Synthetic/Demo Evidence Guard Banner */}
        {((selectedSource === 'active_chart' &&
          (activeChart.marketType === 'synthetic' ||
            (activeBars.length > 0 &&
              activeBars.every(
                (b) => b.sourceLayer === 'synthetic' || b.volumeClass === 'SYNTHETIC_DEMO'
              )))) ||
          selectedMeta?.sourceTier === 'demo_sample') && (
          <div className="mb-3 rounded border-0 shadow-[inset_0_1px_0_rgba(251,191,36,0.3)] bg-amber-500/12 px-3 py-2 text-[11px] text-amber-200">
            <strong>Demo / Sample Data Active:</strong> Simulated preview candles are shown for
            interface exploration only and must not be treated as verified historical or live
            market evidence.
          </div>
        )}

        {/* Active Research Source Picker */}
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] bg-white/[0.025] px-2.5 py-2">
          <span className="text-[11px] text-slate-400">Research Instrument:</span>
          <select
            value={selectedSource}
            onChange={(e) => setSelectedSource(e.target.value)}
            className="rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] bg-[#080B14]/80 px-2 py-1 font-mono text-[11px] text-white focus:outline-none"
          >
            <option value="active_chart">
              Active Chart — {activeChart.symbol} {activeChart.tf} ({activeBars.length} bars)
            </option>
            {catalog.map((item) => (
              <option key={item.canonicalId} value={item.canonicalId}>
                {item.symbol} ({item.exchangeLabel}) · {formatFreshnessBadge(item.freshnessLabel)}
                {item.storedBarCount > 0 ? ` — ${item.storedBarCount} bars` : ''}
              </option>
            ))}
          </select>
          {selectedMeta?.note && (
            <span className="text-[10px] text-amber-300/90">{selectedMeta.note}</span>
          )}
        </div>

        {/* Filter & Search Bar */}
        <div className="mb-2.5 flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1">
            {(['all', 'forex', 'equity', 'etf', 'index', 'commodity', 'crypto'] as AssetFilter[]).map((af) => (
              <button
                key={af}
                type="button"
                onClick={() => setAssetFilter(af)}
                className={`rounded border-0 px-2 py-1 text-[10px] uppercase tracking-wide ${
                  assetFilter === af
                    ? 'bg-[#2EC4B6]/20 text-[#2EC4B6] shadow-[inset_0_1px_0_rgba(46,196,182,0.35)]'
                    : 'bg-white/[0.04] text-slate-400 hover:text-white hover:bg-white/[0.08]'
                }`}
              >
                {af === 'all' ? 'All' : af === 'equity' ? 'Stocks' : af === 'etf' ? 'ETFs' : af === 'index' ? 'Indices' : af === 'commodity' ? 'Commodities' : af}
              </button>
            ))}
          </div>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search symbol, market, exchange, currency..."
            className="min-w-[200px] flex-1 rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] bg-[#080B14]/75 px-2.5 py-1 text-[11px] text-white focus:outline-none"
          />
        </div>

        <div className="max-h-48 overflow-auto rounded border-0 bg-[#080B14]/50">
          <table className="w-full text-left font-mono text-[11px]">
            <thead className="sticky top-0 bg-[#111927] text-slate-400">
              <tr>
                <th className="px-2 py-1.5">Instrument</th>
                <th className="px-2 py-1.5">Market</th>
                <th className="px-2 py-1.5">Currency</th>
                <th className="px-2 py-1.5">Status</th>
                <th className="px-2 py-1.5">Bars</th>
                <th className="px-2 py-1.5">Coverage</th>
                <th className="px-2 py-1.5">Session</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E293B]">
              {filteredCatalog.slice(0, 60).map((item) => (
                <tr
                  key={item.canonicalId}
                  onClick={() => setSelectedSource(item.canonicalId)}
                  className={`cursor-pointer hover:bg-[#111927]/70 ${
                    selectedSource === item.canonicalId ? 'bg-[#2EC4B6]/10' : ''
                  }`}
                >
                  <td className="px-2 py-1.5">
                    <span className="font-semibold text-white">{item.symbol}</span>
                    <span className="ml-1.5 text-[10px] text-slate-400">{item.name}</span>
                  </td>
                  <td className="px-2 py-1.5 text-slate-300">{item.exchangeLabel}</td>
                  <td className="px-2 py-1.5 text-slate-300">{item.currency}</td>
                  <td className="px-2 py-1.5">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] ${badgeClass(item.freshnessLabel)}`}>
                      {formatFreshnessBadge(item.freshnessLabel)}
                    </span>
                  </td>
                  <td className="px-2 py-1.5 text-slate-200">
                    {item.storedBarCount > 0 ? item.storedBarCount.toLocaleString() : '—'}
                  </td>
                  <td className="px-2 py-1.5 text-slate-400">
                    {item.earliestBarTimestampMs
                      ? `${fmtDate(item.earliestBarTimestampMs)} → ${fmtDate(item.latestBarTimestampMs)}`
                      : 'Pending'}
                  </td>
                  <td className="px-2 py-1.5 text-slate-400">{item.sessionLabel}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Corporate Actions Preview when available */}
        {selectedMeta && selectedMeta.corporateActions.length > 0 && (
          <div className="mt-2.5 rounded border-0 bg-white/[0.03] p-2 font-mono text-[10px] text-slate-300">
            Corporate Actions ({selectedMeta.corporateActions.length}):{' '}
            {selectedMeta.corporateActions
              .slice(-4)
              .map((a) =>
                a.type === 'dividend'
                  ? `Div ${a.exDate} (${a.amount ?? '—'} ${a.currency ?? ''})`
                  : `Split ${a.exDate} (${a.splitRatio ?? '—'}x)`
              )
              .join(' · ')}
          </div>
        )}
      </div>

      {/* Future Connected Broker Readiness (Read-Only Notice — No Passwords / No Fake Connections) */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] bg-white/[0.03] px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <Link2 className="h-4 w-4 text-slate-400" />
          <div>
            <div className="font-semibold text-white">Connected Brokers</div>
            <div className="text-[11px] text-slate-400">
              MEVO Market Data works automatically without a broker. Optional authorized broker connections for live trading-account data are coming soon.
            </div>
          </div>
        </div>
        <span className="rounded border-0 bg-white/[0.06] px-2 py-1 font-mono text-[10px] uppercase text-slate-300">
          Coming Soon
        </span>
      </div>

      {/* Causal Pattern / Structure / Regime / Analogue / Signal Evaluation Runners */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] bg-white/[0.03] p-3.5">
          <div className="mb-2.5 flex items-center gap-2">
            <Search className="h-4 w-4 text-[#2EC4B6]" />
            <h3 className="font-semibold text-white">Causal Pattern, Structure &amp; Regime Explorer</h3>
          </div>
          <div className="mb-2.5 flex flex-wrap items-center gap-2">
            <select
              value={structureConvention}
              onChange={(e) => setStructureConvention(e.target.value as StructureConventionPreset)}
              className="rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] bg-[#080B14]/75 px-2 py-1 font-mono text-[11px] text-white focus:outline-none"
            >
              <option value="smc_close_break">SMC Close-Break</option>
              <option value="ict_wick_or_close">ICT Wick-or-Close</option>
              <option value="dow_swing_break">Dow Swing Break</option>
            </select>
            <button type="button" onClick={() => void runAnalyzer('candles')} className="rounded border-0 bg-white/[0.05] hover:bg-[#2EC4B6]/18 hover:text-[#2EC4B6] px-2.5 py-1 text-[11px]">
              {runningTool === 'candles' ? 'Running…' : 'Candle Patterns'}
            </button>
            <button type="button" onClick={() => void runAnalyzer('charts')} className="rounded border-0 bg-white/[0.05] hover:bg-[#2EC4B6]/18 hover:text-[#2EC4B6] px-2.5 py-1 text-[11px]">
              {runningTool === 'charts' ? 'Running…' : 'Chart Patterns'}
            </button>
            <button type="button" onClick={() => void runAnalyzer('structure')} className="rounded border-0 bg-white/[0.05] hover:bg-[#2EC4B6]/18 hover:text-[#2EC4B6] px-2.5 py-1 text-[11px]">
              {runningTool === 'structure' ? 'Running…' : 'Market Structure'}
            </button>
            <button type="button" onClick={() => void runAnalyzer('regime')} className="rounded border-0 bg-white/[0.05] hover:bg-[#2EC4B6]/18 hover:text-[#2EC4B6] px-2.5 py-1 text-[11px]">
              {runningTool === 'regime' ? 'Running…' : 'Market Regime'}
            </button>
          </div>

          <div className="space-y-2 font-mono text-[11px]">
            {candleReport && (
              <div className="rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] bg-white/[0.025] p-2">
                <div className="font-semibold text-[#2EC4B6]">
                  Candle Patterns: {candleReport.detections.length} causal detections ({candleReport.closedBarCount} closed bars)
                </div>
                <div className="mt-1 text-slate-300">
                  Latest: {candleReport.latestPatterns.slice(-4).map((p) => `${p.name} [${p.bias}/${p.status}]`).join(' · ') || 'None'}
                </div>
              </div>
            )}
            {chartReport && (
              <div className="rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] bg-white/[0.025] p-2">
                <div className="font-semibold text-[#2EC4B6]">
                  Chart Formations: {chartReport.detections.length} causal detections
                </div>
                <div className="mt-1 text-slate-300">
                  Active/Recent: {chartReport.activeOrRecent.slice(-3).map((d) => `${d.displayName} (${d.status}, inv=${d.invalidationLevel ?? '—'})`).join(' · ') || 'None'}
                </div>
              </div>
            )}
            {structureReport && (
              <div className="rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] bg-white/[0.025] p-2">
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
              <div className="rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] bg-white/[0.025] p-2">
                <div className="font-semibold text-[#2EC4B6]">
                  Regime: {regimeReport.currentRegime} ({regimeReport.barCount} bars)
                </div>
                <div className="mt-1 text-slate-300">{regimeReport.currentExplanation}</div>
              </div>
            )}
          </div>
        </div>

        {/* Analogue Matcher & Statistical Signal Evaluator */}
        <div className="rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] bg-white/[0.03] p-3.5">
          <div className="mb-2.5 flex items-center gap-2">
            <Activity className="h-4 w-4 text-blue-400" />
            <h3 className="font-semibold text-white">Historical Analogues &amp; Student&apos;s t Signal Evaluation</h3>
          </div>
          <div className="mb-2.5 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={analoguePatternKey}
              onChange={(e) => setAnaloguePatternKey(e.target.value)}
              placeholder="Pattern key (optional, e.g. engulfing)"
              className="rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] bg-[#080B14]/75 px-2 py-1 font-mono text-[11px] text-white focus:outline-none"
            />
            <select
              value={evalDirection}
              onChange={(e) => setEvalDirection(e.target.value as 'BULLISH' | 'BEARISH')}
              className="rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] bg-[#080B14]/75 px-2 py-1 font-mono text-[11px] text-white focus:outline-none"
            >
              <option value="BULLISH">Bullish</option>
              <option value="BEARISH">Bearish</option>
            </select>
            <select
              value={evalHorizon}
              onChange={(e) => setEvalHorizon(Number(e.target.value) as ForwardHorizon)}
              className="rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] bg-[#080B14]/75 px-2 py-1 font-mono text-[11px] text-white focus:outline-none"
            >
              {[1, 3, 5, 10, 20].map((h) => (
                <option key={h} value={h}>
                  h={h} bars
                </option>
              ))}
            </select>
            <button type="button" onClick={() => void runAnalyzer('analogues')} className="rounded border-0 bg-white/[0.05] hover:bg-blue-500/20 hover:text-blue-200 px-2.5 py-1 text-[11px]">
              {runningTool === 'analogues' ? 'Running…' : 'Find Analogues'}
            </button>
            <button type="button" onClick={() => void runAnalyzer('signal')} className="rounded border-0 bg-white/[0.05] hover:bg-blue-500/20 hover:text-blue-200 px-2.5 py-1 text-[11px]">
              {runningTool === 'signal' ? 'Running…' : 'Evaluate Signal'}
            </button>
          </div>

          <div className="space-y-2 font-mono text-[11px]">
            {analogueReport && (
              <div className="rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] bg-white/[0.025] p-2">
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
              <div className="rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] bg-white/[0.025] p-2 space-y-1">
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
      <div className="rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] bg-white/[0.03] p-3.5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Play className="h-4 w-4 text-[#2EC4B6]" />
            <h3 className="font-semibold text-white">Offline Strategy Research Builder ({ALL_STRATEGY_TEMPLATE_FAMILIES.length} Families)</h3>
          </div>
          <span className="text-[10px] text-slate-400">MEVO Script v1.0 compile + universal simulator (no live orders)</span>
        </div>

        <div className="flex flex-col gap-2 md:flex-row">
          <input
            type="text"
            value={strategyPrompt}
            onChange={(e) => setStrategyPrompt(e.target.value)}
            placeholder="Describe a strategy (e.g. Donchian breakout with ADX > 20, 2x ATR stop, 2.5R target)"
            className="flex-1 rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] bg-[#080B14]/75 px-2.5 py-1.5 text-xs text-white focus:outline-none"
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
            className="flex items-center justify-center gap-1.5 rounded border-0 bg-[#2563EB]/18 px-3 py-1.5 text-blue-300 hover:bg-[#2563EB]/28"
          >
            <Sparkles className="h-3.5 w-3.5" /> Ask MEVO AI
          </button>
        </div>

        {strategyBundle && (
          <div className="mt-3 space-y-2 font-mono text-[11px]">
            {strategyBundle.intent.needsClarification ? (
              <div className="rounded border-0 shadow-[inset_0_1px_0_rgba(251,191,36,0.3)] bg-amber-500/12 p-2.5 text-amber-200">
                <div className="font-semibold">Clarification required before simulating:</div>
                {strategyBundle.intent.clarifyingQuestions.map((q) => (
                  <div key={q} className="mt-1">• {q}</div>
                ))}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
                  <div className="rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] bg-white/[0.03] p-2">
                    <div className="text-[10px] text-slate-400">Family</div>
                    <div className="text-white">{strategyBundle.intent.family}</div>
                  </div>
                  <div className="rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] bg-white/[0.03] p-2">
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
                  <div className="rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] bg-white/[0.03] p-2">
                    <div className="text-[10px] text-slate-400">Net Return vs B&amp;H</div>
                    <div className="text-white">
                      {strategyBundle.backtestReport ? `${fmtNum(strategyBundle.backtestReport.netReturnPct)}%` : 'N/A'} / {strategyBundle.buyAndHoldBaseline ? `${fmtNum(strategyBundle.buyAndHoldBaseline.returnPct)}%` : 'N/A'}
                    </div>
                  </div>
                  <div className="rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] bg-white/[0.03] p-2">
                    <div className="text-[10px] text-slate-400">Trades / Win Rate</div>
                    <div className="text-white">
                      {strategyBundle.backtestReport ? `${strategyBundle.backtestReport.totalTrades} / ${fmtNum(strategyBundle.backtestReport.winRatePct, 1)}%` : 'N/A'}
                    </div>
                  </div>
                  <div className="rounded border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] bg-white/[0.03] p-2">
                    <div className="text-[10px] text-slate-400">Max DD / WF Folds</div>
                    <div className="text-white">
                      {strategyBundle.backtestReport ? `${fmtNum(strategyBundle.backtestReport.maxDrawdownPct)}%` : 'N/A'} / {strategyBundle.walkForwardReport?.folds.length ?? 0}
                    </div>
                  </div>
                </div>
                {strategyBundle.limitations.length > 0 && (
                  <div className="rounded border-0 bg-white/[0.025] p-2 text-slate-400">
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
