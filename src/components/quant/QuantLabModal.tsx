/**
 * MEVO Charts — Batch 5: Universal Quant Research Lab Modal
 *
 * Modular 9-tab research environment reusing the existing MEVO dark-navy visual
 * language, MarketDataAdapter, sandboxed MEVO Script library, and MevoAiDrawer:
 *   1. Strategy Library (+ AI Strategy JSON Draft Validator / Importer)
 *   2. Visual Strategy Builder (StrategyBuilderPanel)
 *   3. Universal Backtest Runner, Execution Cost Provenance & Analytics
 *   4. General-Purpose Optimizer (Grid / Random / Coarse-to-Fine / Genetic / Bayesian)
 *   5. Walk-Forward Analysis (Rolling / Anchored, IS-only opt vs fixed-param mode)
 *   6. Monte Carlo & Robustness (Resample / Block Bootstrap / Shuffle / Cost / Param)
 *   7. Portfolio & Multi-Instrument Backtest (Union-TS, Correlation Matrix, FX warnings)
 *   8. Strategy Comparison Workspace (Honest Dataset/Assumption mismatch flags)
 *   9. Reproducible Immutable Run History (JSON / CSV Export, AI Analysis Handoff)
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookOpen,
  Database,
  Download,
  GitCompare,
  History,
  Layers,
  Play,
  Plus,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { Bar, ChartConfig, DataProvenanceKind, MarketType, Timeframe } from '../../types/mevo';
import type { MarketDataAdapter } from '../../engine/marketData';
import { scriptLibrary } from '../../engine/scriptStorage';
import {
  buildAiResearchSummaryPrompt,
  collectReferencedSecondarySymbols,
  computeDatasetFingerprint,
  createBlankStrategy,
  DEFAULT_PORTFOLIO_RISK_CONFIG,
  deleteResearchRun,
  duplicateStrategy,
  evaluateComparisonCompatibility,
  exportResearchRunJson,
  exportTradesCsv,
  getDefaultCostModelForMarket,
  importResearchRunJson,
  inferQuoteAsset,
  loadResearchRuns,
  loadStrategies,
  parseAiStrategyDraft,
  QUANT_ENGINE_VERSION,
  quantJobRunner,
  saveResearchRun,
  saveStrategies,
  upsertStrategy,
  validateStrategyDefinition,
} from '../../engine/quant/lab';
import type {
  BacktestRunConfig,
  BreakdownRow,
  CostProvenance,
  DataSourceKind,
  ExecutionCostModel,
  FxRatePoint,
  GapFillPolicy,
  IntrabarPolicy,
  MonteCarloConfig,
  MonteCarloMethod,
  MonteCarloReport,
  OptimizationMethod,
  OptimizationObjective,
  OptimizerReport,
  ParamSearchSpec,
  PerformanceReport,
  PortfolioAllocation,
  PortfolioReport,
  PortfolioRiskConfig,
  ResearchJobStatus,
  ResearchRunRecord,
  RiskConfig,
  StrategyComparisonItem,
  StrategyDefinition,
  WalkForwardConfig,
  WalkForwardReport,
} from '../../engine/quant/lab';
import {
  BarHistogramChart,
  ComparisonOverlayChart,
  EquityDrawdownChart,
  Heatmap2DChart,
  MonteCarloFanChart,
  MonthlyMatrix,
} from './MiniCharts';
import { HistoricalResearchPanel } from './HistoricalResearchPanel';
import { StrategyBuilderPanel } from './StrategyBuilderPanel';

type LabTab =
  | 'library'
  | 'builder'
  | 'backtest'
  | 'optimizer'
  | 'walkforward'
  | 'montecarlo'
  | 'portfolio'
  | 'compare'
  | 'research'
  | 'history';

export interface QuantLabModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeChart: ChartConfig;
  activeBars: Bar[];
  adapter: MarketDataAdapter;
  onAskAi: (prompt: string) => void;
  onToast: (msg: string) => void;
  headerDockActions?: React.ReactNode;
}

const TABS: Array<{ id: LabTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'library', label: 'Library', icon: BookOpen },
  { id: 'builder', label: 'Builder', icon: SlidersHorizontal },
  { id: 'backtest', label: 'Backtest', icon: Play },
  { id: 'optimizer', label: 'Optimizer', icon: BarChart3 },
  { id: 'walkforward', label: 'Walk-Forward', icon: Activity },
  { id: 'montecarlo', label: 'Monte Carlo', icon: Shuffle },
  { id: 'portfolio', label: 'Portfolio', icon: Layers },
  { id: 'compare', label: 'Compare', icon: GitCompare },
  { id: 'research', label: 'Historical Research', icon: Database },
  { id: 'history', label: 'Run History', icon: History },
];

function triggerDownload(filename: string, content: string, mime: string) {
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

function provenanceBadge(p: CostProvenance) {
  const cls =
    p === 'provider'
      ? 'bg-emerald-950/45 text-emerald-300'
      : p === 'user'
        ? 'bg-blue-950/45 text-blue-300'
        : 'bg-amber-950/45 text-amber-300';
  return (
    <span className={`rounded border-0 px-1.5 py-0.5 text-[11px] font-mono uppercase ${cls}`}>
      {p}
    </span>
  );
}

function fmtPct(v: number | null | undefined, d = 2): string {
  if (v == null || !Number.isFinite(v)) return 'N/A';
  return `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`;
}

function fmtNum(v: number | null | undefined, d = 2): string {
  if (v == null || !Number.isFinite(v)) return 'N/A';
  return v.toFixed(d);
}

function fmtMoney(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return 'N/A';
  return `${v >= 0 ? '+' : '-'}$${Math.abs(v).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

function fmtDate(ts: number | null): string {
  if (ts == null) return '—';
  return new Date(ts).toISOString().replace('T', ' ').slice(0, 16);
}

function mapProvenanceToSourceKind(
  prov: DataProvenanceKind,
  isLive: boolean,
  marketType: MarketType
): DataSourceKind {
  if (marketType === 'synthetic' || prov === 'synthetic-research') return 'synthetic';
  if (marketType === 'csv' || prov === 'imported-historical') return 'imported';
  if (prov === 'exchange-observed') return isLive ? 'live' : 'historical';
  if (prov === 'derived-resampled') return 'cached';
  return 'unknown';
}

const KpiCard: React.FC<{ label: string; value: string; tone?: 'pos' | 'neg' | 'neutral' | 'warn'; sub?: string }> = ({
  label,
  value,
  tone = 'neutral',
  sub,
}) => {
  const cls =
    tone === 'pos'
      ? 'text-emerald-400'
      : tone === 'neg'
        ? 'text-rose-400'
        : tone === 'warn'
          ? 'text-amber-300'
          : 'text-slate-100';
  return (
    <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] px-3 py-2.5">
      <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">{label}</div>
      <div className={`text-[17px] font-mono tabular-nums font-semibold mt-1 leading-tight ${cls}`}>{value}</div>
      {sub && <div className="text-[11px] font-mono tabular-nums text-slate-400 mt-1">{sub}</div>}
    </div>
  );
};

const BreakdownTable: React.FC<{ title: string; rows: BreakdownRow[] }> = ({ title, rows }) => (
  <div className="rounded-lg border-0 bg-white/[0.025] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-3 overflow-x-auto">
    <div className="mb-1.5 text-[11px] font-mono uppercase tracking-wider text-slate-300">{title}</div>
    {rows.length === 0 ? (
      <div className="text-xs text-slate-400">No entries.</div>
    ) : (
      <table className="w-full text-[11.5px] font-mono tabular-nums text-left">
        <thead className="text-slate-400 border-b border-white/[0.08]">
          <tr>
            <th className="py-1.5 pr-2">Bucket</th>
            <th className="py-1.5 pr-2 text-right">Trades</th>
            <th className="py-1.5 pr-2 text-right">Win%</th>
            <th className="py-1.5 pr-2 text-right">Net PnL</th>
            <th className="py-1.5 pr-2 text-right">PF</th>
            <th className="py-1.5 text-right">Exp(R)</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.06]">
          {rows.map((r) => (
            <tr key={r.key} className={r.insufficientSample ? 'opacity-70' : ''}>
              <td className="py-1.5 pr-2 text-slate-200">
                {r.label}
                {r.insufficientSample && (
                  <span className="ml-1 text-[11px] text-amber-400" title="Low sample size (< 10 trades)">
                    (low n)
                  </span>
                )}
              </td>
              <td className="py-1.5 pr-2 text-right text-slate-300">{r.trades}</td>
              <td className="py-1.5 pr-2 text-right text-slate-300">{r.winRatePct.toFixed(1)}%</td>
              <td className={`py-1.5 pr-2 text-right ${r.netPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {fmtMoney(r.netPnl)}
              </td>
              <td className="py-1.5 pr-2 text-right text-slate-300">{r.profitFactor != null ? r.profitFactor.toFixed(2) : '—'}</td>
              <td className={`py-1.5 text-right ${r.expectancyR >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {r.expectancyR.toFixed(2)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    )}
  </div>
);

export const QuantLabModal: React.FC<QuantLabModalProps> = ({
  isOpen,
  onClose,
  activeChart,
  activeBars,
  adapter,
  onAskAi,
  onToast,
  headerDockActions,
}) => {
  const [tab, setTab] = useState<LabTab>('library');
  const [strategies, setStrategies] = useState<StrategyDefinition[]>(() => loadStrategies());
  const [activeStratId, setActiveStratId] = useState<string>(() => loadStrategies()[0]?.id || '');
  const [draftStrategy, setDraftStrategy] = useState<StrategyDefinition>(() => loadStrategies()[0] || createBlankStrategy());
  const [runs, setRuns] = useState<ResearchRunRecord[]>(() => loadResearchRuns());

  // Shared Run Settings
  const marketType: MarketType = activeChart.marketType || 'synthetic';
  const [startingCapital, setStartingCapital] = useState<number>(10_000);
  const [intrabarPolicy, setIntrabarPolicy] = useState<IntrabarPolicy>('conservative_sl_first');
  const [gapFillPolicy, setGapFillPolicy] = useState<GapFillPolicy>('realistic_gap_open');
  const [costModel, setCostModel] = useState<ExecutionCostModel>(() =>
    getDefaultCostModelForMarket(marketType, activeChart.symbol, adapter.resolveSymbolMeta(activeChart.symbol, marketType))
  );

  // Sync default cost model when active chart market/symbol changes
  useEffect(() => {
    setCostModel(
      getDefaultCostModelForMarket(
        activeChart.marketType || 'synthetic',
        activeChart.symbol,
        adapter.resolveSymbolMeta(activeChart.symbol, activeChart.marketType)
      )
    );
  }, [activeChart.symbol, activeChart.marketType, adapter]);

  // Worker job state
  const [jobBusy, setJobBusy] = useState(false);
  const [jobStatus, setJobStatus] = useState<ResearchJobStatus>('idle');
  const [jobMessage, setJobMessage] = useState('');
  const [jobPct, setJobPct] = useState(0);
  const [jobError, setJobError] = useState<string | null>(null);

  // Active Reports
  const [lastRun, setLastRun] = useState<ResearchRunRecord | null>(null);
  const [btReport, setBtReport] = useState<PerformanceReport | null>(null);
  const [btSubView, setBtSubView] = useState<'overview' | 'breakdowns' | 'trades' | 'risk'>('overview');
  const [optReport, setOptReport] = useState<OptimizerReport | null>(null);
  const [wfReport, setWfReport] = useState<WalkForwardReport | null>(null);
  const [mcReport, setMcReport] = useState<MonteCarloReport | null>(null);
  const [portfolioReport, setPortfolioReport] = useState<PortfolioReport | null>(null);

  // Optimizer config
  const [optMethod, setOptMethod] = useState<OptimizationMethod>('grid');
  const [optObjective, setOptObjective] = useState<OptimizationObjective>('drawdown_adjusted_return');
  const [optMaxEvals, setOptMaxEvals] = useState<number>(60);
  const [optMaxDurationMs, setOptMaxDurationMs] = useState<number>(15_000);
  const [optHoldoutRatio, setOptHoldoutRatio] = useState<number>(0.25);
  const [optSeed, setOptSeed] = useState<number>(42);
  const [paramSpecs, setParamSpecs] = useState<ParamSearchSpec[]>([]);

  // Walk-Forward config
  const [wfWindowMode, setWfWindowMode] = useState<'rolling' | 'anchored'>('rolling');
  const [wfFolds, setWfFolds] = useState<number>(4);
  const [wfTrainRatio, setWfTrainRatio] = useState<number>(0.65);
  const [wfValRatio, setWfValRatio] = useState<number>(0.1);
  const [wfOptimizeIs, setWfOptimizeIs] = useState<boolean>(true);
  const [wfMaxEvalsFold, setWfMaxEvalsFold] = useState<number>(24);

  // Monte Carlo config
  const [mcMethod, setMcMethod] = useState<MonteCarloMethod>('block_bootstrap');
  const [mcIterations, setMcIterations] = useState<number>(250);
  const [mcSeed, setMcSeed] = useState<number>(1337);
  const [mcBlockSize, setMcBlockSize] = useState<number>(4);
  const [mcCostPerturb, setMcCostPerturb] = useState<number>(35);
  const [mcSlipPerturb, setMcSlipPerturb] = useState<number>(50);
  const [mcParamPerturb, setMcParamPerturb] = useState<number>(15);
  const [mcRuinDd, setMcRuinDd] = useState<number>(35);

  // Portfolio allocations & shared-account risk limits
  const [allocations, setAllocations] = useState<PortfolioAllocation[]>(() => [
    {
      id: 'alloc_1',
      strategyId: loadStrategies()[0]?.id || '',
      symbol: activeChart.symbol,
      marketType,
      timeframe: activeChart.tf,
      capitalWeightPct: 50,
      enabled: true,
    },
    {
      id: 'alloc_2',
      strategyId: loadStrategies()[1]?.id || loadStrategies()[0]?.id || '',
      symbol: activeChart.symbol,
      marketType,
      timeframe: activeChart.tf,
      capitalWeightPct: 50,
      enabled: true,
    },
  ]);
  const [portfolioRiskConfig, setPortfolioRiskConfig] = useState<PortfolioRiskConfig>(
    DEFAULT_PORTFOLIO_RISK_CONFIG
  );

  // Comparison list
  const [compareItems, setCompareItems] = useState<StrategyComparisonItem[]>([]);

  // AI Draft JSON Importer & Run Archive File Input
  const [aiDraftText, setAiDraftText] = useState('');
  const [aiDraftError, setAiDraftError] = useState<string | null>(null);
  const [runImportError, setRunImportError] = useState<string | null>(null);
  const runImportFileRef = useRef<HTMLInputElement | null>(null);

  // Sync paramSpecs whenever active strategy parameters change
  useEffect(() => {
    void draftStrategy.id;
    setParamSpecs(
      draftStrategy.parameters.map((p) => ({
        paramId: p.id,
        label: p.label,
        min: p.min,
        max: p.max,
        step: p.step,
        enabled: true,
      }))
    );
  }, [draftStrategy.id, draftStrategy.parameters]);

  useEffect(() => {
    if (!isOpen) return;
    setStrategies(loadStrategies());
    setRuns(loadResearchRuns());
  }, [isOpen]);

  const strategiesById = useMemo(() => {
    const m: Record<string, StrategyDefinition> = {};
    for (const s of strategies) m[s.id] = s;
    m[draftStrategy.id] = draftStrategy;
    return m;
  }, [strategies, draftStrategy]);

  const catalogSymbols = useMemo(() => {
    const cat = adapter.getSymbolCatalog(marketType).map((s) => s.symbol);
    return cat.length ? cat : [activeChart.symbol];
  }, [adapter, marketType, activeChart.symbol]);

  const selectStrategy = (strat: StrategyDefinition) => {
    setActiveStratId(strat.id);
    setDraftStrategy(JSON.parse(JSON.stringify(strat)) as StrategyDefinition);
  };

  const handleSaveStrategy = () => {
    const val = validateStrategyDefinition(draftStrategy);
    if (!val.valid) {
      onToast(`Cannot save: ${val.errors[0]}`);
      return;
    }
    const next = upsertStrategy(strategies, draftStrategy);
    const saved = saveStrategies(next);
    setStrategies(next);
    const updated = next.find((s) => s.id === draftStrategy.id);
    if (updated) setDraftStrategy(updated);
    onToast(saved.ok ? `Saved "${draftStrategy.name}"` : `Save issue: ${saved.error}`);
  };

  const handleDuplicate = (src?: StrategyDefinition) => {
    const dup = duplicateStrategy(src || draftStrategy);
    const next = [dup, ...strategies];
    saveStrategies(next);
    setStrategies(next);
    selectStrategy(dup);
    setTab('builder');
    onToast(`Duplicated "${dup.name}"`);
  };

  const handleNewStrategy = () => {
    const fresh = createBlankStrategy();
    setActiveStratId(fresh.id);
    setDraftStrategy(fresh);
    setTab('builder');
  };

  const handleDeleteStrategy = (id: string) => {
    const next = strategies.filter((s) => s.id !== id);
    saveStrategies(next);
    setStrategies(next);
    if (next.length && id === draftStrategy.id) selectStrategy(next[0]);
    onToast('Strategy deleted');
  };

  const handleImportAiDraft = () => {
    setAiDraftError(null);
    const res = parseAiStrategyDraft(aiDraftText);
    if (!res.ok) {
      setAiDraftError(res.error);
      return;
    }
    const next = [res.strategy, ...strategies];
    saveStrategies(next);
    setStrategies(next);
    selectStrategy(res.strategy);
    setAiDraftText('');
    setTab('builder');
    onToast(`Imported AI draft "${res.strategy.name}"${res.warnings.length ? ` (${res.warnings.length} warning)` : ''}`);
  };

  async function buildRunConfig(): Promise<BacktestRunConfig> {
    const secondarySymbols = collectReferencedSecondarySymbols(draftStrategy);
    const secondaryBarsBySymbol: Record<string, Bar[]> = {};
    for (const sym of secondarySymbols) {
      let bars = adapter.getBars(sym, activeChart.tf, 1000, marketType);
      if (bars.length < 10 && marketType !== 'synthetic' && marketType !== 'csv') {
        setJobMessage(`Loading secondary symbol ${sym}...`);
        const loaded = await adapter.ensureSeriesLoaded({ symbol: sym, tf: activeChart.tf, marketType });
        if (loaded) bars = loaded.displayBars;
      }
      if (bars.length > 0) secondaryBarsBySymbol[sym] = bars;
    }

    const scriptSourcesById: BacktestRunConfig['scriptSourcesById'] = {};
    for (const sc of scriptLibrary.loadScripts()) {
      scriptSourcesById[sc.id] = { name: sc.name, source: sc.source, inputs: sc.inputs };
    }

    const paramOverrides: Record<string, number> = {};
    for (const p of draftStrategy.parameters) paramOverrides[p.id] = p.value;

    // Derive real provenance from MarketDataAdapter / symbol metadata / observed bars
    const caps = adapter.getProviderCapabilities(marketType);
    const symMeta = adapter.resolveSymbolMeta(activeChart.symbol, marketType);
    const barProv = adapter.resolveProvenance(activeBars, 'unavailable');
    const sourceKind = mapProvenanceToSourceKind(barProv, Boolean(caps?.isLive), marketType);
    const closedBars = activeBars.filter((b) => b.isClosed !== false);
    const lastClosedTs = closedBars.length > 0 ? closedBars[closedBars.length - 1].t : null;
    const freshnessAgeMs = lastClosedTs != null ? Math.max(0, Date.now() - lastClosedTs) : null;
    const providerLabel = caps?.label || symMeta?.exchange || 'unknown';
    const providerId = caps?.providerId || 'unknown';
    const quoteAsset = symMeta?.quoteAsset || undefined;
    const dataFingerprint = computeDatasetFingerprint(closedBars, {
      symbol: activeChart.symbol,
      marketType,
      timeframe: activeChart.tf,
      provider: providerLabel,
      providerId,
      sourceKind,
    });

    return {
      startingCapital,
      intrabarPolicy,
      gapFillPolicy,
      costModel,
      paramOverrides,
      secondaryBarsBySymbol,
      scriptSourcesById,
      symbol: activeChart.symbol,
      timeframe: activeChart.tf,
      provider: providerLabel,
      providerId,
      sourceKind,
      quoteAsset,
      freshnessAgeMs,
      freshnessLabel:
        caps?.isLive && sourceKind === 'live'
          ? 'Live/recent closed bars'
          : barProv === 'unavailable'
            ? 'Provenance unavailable'
            : `${barProv} (${sourceKind})`,
      dataFingerprint,
      strategyId: draftStrategy.id,
      strategyName: draftStrategy.name,
    };
  }

  function persistRun(rec: ResearchRunRecord) {
    setLastRun(rec);
    const saved = saveResearchRun(rec);
    setRuns(saved.runs);
    if (saved.error) onToast(saved.error);
  }

  const handleRunBacktest = async () => {
    if (jobBusy) {
      onToast('A research job is already active.');
      return;
    }
    if (activeBars.length < 20) {
      setJobError('Need at least 20 loaded chart bars to execute a backtest.');
      return;
    }
    setJobError(null);
    setJobBusy(true);
    setJobStatus('queued');
    setJobPct(5);
    setJobMessage('Preparing causal datasets & cost model...');
    setTab('backtest');
    try {
      const cfg = await buildRunConfig();
      const rep = await quantJobRunner.runBacktest(
        activeBars,
        draftStrategy,
        cfg,
        (msg, pct) => {
          setJobMessage(msg);
          setJobPct(pct);
        },
        (st) => setJobStatus(st)
      );
      setBtReport(rep);
      const rec: ResearchRunRecord = {
        id: `run_${Date.now().toString(36)}`,
        label: `${draftStrategy.name} · ${activeChart.symbol} ${activeChart.tf}`,
        runType: 'backtest',
        status: rep.cancelled ? 'cancelled' : 'completed',
        cancelled: Boolean(rep.cancelled),
        isPartial: Boolean(rep.cancelled),
        completenessSummary: rep.cancelled
          ? `Cancelled after ${rep.barsProcessed ?? 0}/${rep.barsTotal ?? 0} bars (${rep.totalTrades} trades)`
          : `${rep.barsProcessed ?? rep.datasetInfo.closedBarCount} closed bars · ${rep.totalTrades} trades`,
        engineVersion: QUANT_ENGINE_VERSION,
        runTimestamp: new Date().toISOString(),
        strategySnapshot: JSON.parse(JSON.stringify(draftStrategy)) as StrategyDefinition,
        parameters: { ...(cfg.paramOverrides || {}) },
        datasetInfo: rep.datasetInfo,
        datasetFingerprint: rep.datasetInfo.dataFingerprint || cfg.dataFingerprint,
        startingCapital,
        intrabarPolicy,
        gapFillPolicy,
        costModel: JSON.parse(JSON.stringify(costModel)) as ExecutionCostModel,
        riskConfig: JSON.parse(JSON.stringify(draftStrategy.risk)),
        report: rep,
        limitations: rep.limitations,
      };
      persistRun(rec);
      onToast(
        rep.cancelled
          ? `Backtest cancelled: ${rep.barsProcessed ?? 0}/${rep.barsTotal ?? 0} bars processed (${rep.totalTrades} trades)`
          : `Backtest complete: ${fmtPct(rep.netReturnPct)} (${rep.totalTrades} trades)`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Backtest failed';
      if (msg.toLowerCase().includes('cancel')) {
        setJobStatus('cancelled');
      } else {
        setJobStatus('failed');
      }
      setJobError(msg);
    } finally {
      setJobBusy(false);
    }
  };

  const handleRunOptimizer = async () => {
    if (jobBusy) {
      onToast('A research job is already active.');
      return;
    }
    if (activeBars.length < 30) {
      setJobError('Need at least 30 loaded bars for optimization.');
      return;
    }
    setJobError(null);
    setJobBusy(true);
    setJobStatus('queued');
    setJobPct(2);
    setJobMessage(`Starting ${optMethod} optimizer...`);
    try {
      const cfg = await buildRunConfig();
      const { paramOverrides: _omit, ...baseConfig } = cfg;
      void _omit;
      const rep = await quantJobRunner.runOptimizer(
        activeBars,
        draftStrategy,
        baseConfig,
        {
          method: optMethod,
          objective: optObjective,
          paramSpecs,
          maxEvaluations: optMaxEvals,
          maxDurationMs: optMaxDurationMs,
          seed: optSeed,
          holdoutRatio: optHoldoutRatio,
        },
        (msg, pct) => {
          setJobMessage(msg);
          setJobPct(pct);
        },
        (st) => setJobStatus(st)
      );
      setOptReport(rep);
      const best = rep.candidates[0];
      const optPartial = Boolean(!rep.cancelled && rep.interruptedReason);
      const rec: ResearchRunRecord = {
        id: `run_opt_${Date.now().toString(36)}`,
        label: `OPT(${optMethod}) ${draftStrategy.name} · ${activeChart.symbol}`,
        runType: 'optimizer',
        status: rep.cancelled ? 'cancelled' : optPartial ? 'partially_completed' : 'completed',
        cancelled: Boolean(rep.cancelled),
        isPartial: Boolean(rep.cancelled || optPartial),
        completenessSummary: rep.cancelled
          ? `Cancelled after ${rep.evaluationsCompleted} evals`
          : optPartial
            ? `${rep.interruptedReason} (${rep.evaluationsCompleted} evals)`
            : `${rep.evaluationsCompleted} evals completed`,
        engineVersion: QUANT_ENGINE_VERSION,
        runTimestamp: new Date().toISOString(),
        strategySnapshot: JSON.parse(JSON.stringify(draftStrategy)) as StrategyDefinition,
        parameters: best?.params || {},
        datasetInfo: null,
        datasetFingerprint: cfg.dataFingerprint,
        startingCapital,
        intrabarPolicy,
        gapFillPolicy,
        costModel: JSON.parse(JSON.stringify(costModel)) as ExecutionCostModel,
        riskConfig: JSON.parse(JSON.stringify(draftStrategy.risk)),
        optimizerReport: rep,
        limitations: rep.limitations,
      };
      persistRun(rec);
      onToast(
        rep.cancelled
          ? `Optimizer cancelled (${rep.evaluationsCompleted} completed evals preserved)`
          : optPartial
            ? `Optimizer stopped early (${rep.evaluationsCompleted} evals): ${rep.interruptedReason}`
            : `Optimizer finished (${rep.evaluationsCompleted} evals)`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Optimization failed';
      setJobStatus(msg.toLowerCase().includes('cancel') ? 'cancelled' : 'failed');
      setJobError(msg);
    } finally {
      setJobBusy(false);
    }
  };

  const handleApplyCandidateParams = (params: Record<string, number>) => {
    const nextParams = draftStrategy.parameters.map((p) =>
      Object.hasOwn(params, p.id) ? { ...p, value: params[p.id] } : p
    );
    setDraftStrategy({ ...draftStrategy, parameters: nextParams });
    onToast('Applied optimized parameters to builder draft (save to persist version).');
  };

  const handleRunWalkForward = async () => {
    if (jobBusy) {
      onToast('A research job is already active.');
      return;
    }
    if (activeBars.length < 60) {
      setJobError('Need at least 60 loaded bars for walk-forward folds.');
      return;
    }
    setJobError(null);
    setJobBusy(true);
    setJobStatus('queued');
    setJobPct(2);
    setJobMessage('Running chronological walk-forward folds...');
    try {
      const cfg = await buildRunConfig();
      const { paramOverrides: _p, startIdx: _s, endIdx: _e, ...baseConfig } = cfg;
      void _p;
      void _s;
      void _e;
      const wfConfig: WalkForwardConfig = {
        windowMode: wfWindowMode,
        folds: wfFolds,
        trainRatio: wfTrainRatio,
        validationRatio: wfValRatio,
        optimizeInSample: wfOptimizeIs,
        optimizerMethod: 'random',
        objective: optObjective,
        paramSpecs,
        maxEvalsPerFold: wfMaxEvalsFold,
        seed: optSeed,
      };
      const rep = await quantJobRunner.runWalkForward(
        activeBars,
        draftStrategy,
        baseConfig,
        wfConfig,
        (msg, pct) => {
          setJobMessage(msg);
          setJobPct(pct);
        },
        (st) => setJobStatus(st)
      );
      setWfReport(rep);
      const wfPartial = Boolean(
        !rep.cancelled &&
          rep.requestedFolds != null &&
          rep.completedFolds != null &&
          rep.completedFolds < rep.requestedFolds
      );
      const rec: ResearchRunRecord = {
        id: `run_wf_${Date.now().toString(36)}`,
        label: `WFA(${wfWindowMode}) ${draftStrategy.name} · ${activeChart.symbol}`,
        runType: 'walk_forward',
        status: rep.cancelled ? 'cancelled' : wfPartial ? 'partially_completed' : 'completed',
        cancelled: Boolean(rep.cancelled),
        isPartial: Boolean(rep.cancelled || wfPartial),
        completenessSummary: rep.cancelled
          ? `Cancelled after ${rep.completedFolds ?? rep.folds.length}/${rep.requestedFolds ?? rep.folds.length} folds`
          : `${rep.folds.length}/${rep.requestedFolds ?? rep.folds.length} folds evaluated`,
        engineVersion: QUANT_ENGINE_VERSION,
        runTimestamp: new Date().toISOString(),
        strategySnapshot: JSON.parse(JSON.stringify(draftStrategy)) as StrategyDefinition,
        parameters: {},
        datasetInfo: rep.combinedOosReport.datasetInfo,
        datasetFingerprint: cfg.dataFingerprint,
        startingCapital,
        intrabarPolicy,
        gapFillPolicy,
        costModel: JSON.parse(JSON.stringify(costModel)) as ExecutionCostModel,
        riskConfig: JSON.parse(JSON.stringify(draftStrategy.risk)),
        walkForwardConfig: wfConfig,
        walkForwardReport: rep,
        limitations: rep.limitations,
      };
      persistRun(rec);
      onToast(
        rep.cancelled
          ? `Walk-Forward cancelled (${rep.folds.length}/${rep.requestedFolds ?? rep.folds.length} folds preserved)`
          : `Walk-Forward complete: OOS ${fmtPct(rep.combinedOosReport.netReturnPct)}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Walk-forward failed';
      setJobStatus(msg.toLowerCase().includes('cancel') ? 'cancelled' : 'failed');
      setJobError(msg);
    } finally {
      setJobBusy(false);
    }
  };

  const handleRunMonteCarlo = async () => {
    if (jobBusy) {
      onToast('A research job is already active.');
      return;
    }
    if (!btReport) {
      setJobError('Run a Backtest first so Monte Carlo has a baseline run.');
      return;
    }
    setJobError(null);
    setJobBusy(true);
    setJobStatus('queued');
    setJobPct(2);
    setJobMessage(`Running ${mcMethod} (${mcIterations} iterations)...`);
    try {
      const cfg = await buildRunConfig();
      const mcConfig: MonteCarloConfig = {
        method: mcMethod,
        iterations: mcIterations,
        seed: mcSeed,
        blockSize: mcBlockSize,
        costPerturbPct: mcCostPerturb,
        slippagePerturbPct: mcSlipPerturb,
        paramPerturbPct: mcParamPerturb,
        ruinDrawdownPct: mcRuinDd,
      };
      const rep = await quantJobRunner.runMonteCarlo(btReport, mcConfig, {
        bars: activeBars,
        strategy: draftStrategy,
        baseBacktestConfig: cfg,
        onProgress: (msg, pct) => {
          setJobMessage(msg);
          setJobPct(pct);
        },
        onStatus: (st) => setJobStatus(st),
      });
      setMcReport(rep);
      const mcPartial = Boolean(
        !rep.cancelled && rep.requestedIterations != null && rep.iterationsCompleted < rep.requestedIterations
      );
      const rec: ResearchRunRecord = {
        id: `run_mc_${Date.now().toString(36)}`,
        label: `MC(${mcMethod}) ${draftStrategy.name}`,
        runType: 'monte_carlo',
        status: rep.cancelled ? 'cancelled' : mcPartial ? 'partially_completed' : 'completed',
        cancelled: Boolean(rep.cancelled),
        isPartial: Boolean(rep.cancelled || mcPartial),
        completenessSummary: rep.cancelled
          ? `Cancelled after ${rep.iterationsCompleted}/${rep.requestedIterations ?? rep.iterationsCompleted} iterations`
          : `${rep.iterationsCompleted}/${rep.requestedIterations ?? rep.iterationsCompleted} iterations completed`,
        engineVersion: QUANT_ENGINE_VERSION,
        runTimestamp: new Date().toISOString(),
        strategySnapshot: JSON.parse(JSON.stringify(draftStrategy)) as StrategyDefinition,
        parameters: cfg.paramOverrides || {},
        datasetInfo: btReport.datasetInfo,
        datasetFingerprint: btReport.datasetInfo.dataFingerprint || cfg.dataFingerprint,
        startingCapital,
        intrabarPolicy,
        gapFillPolicy,
        costModel: JSON.parse(JSON.stringify(costModel)) as ExecutionCostModel,
        riskConfig: JSON.parse(JSON.stringify(draftStrategy.risk)),
        mcSeed,
        monteCarloReport: rep,
        limitations: rep.limitations,
      };
      persistRun(rec);
      onToast(
        rep.cancelled
          ? `Monte Carlo cancelled (${rep.iterationsCompleted}/${rep.requestedIterations ?? rep.iterationsCompleted} iterations)`
          : `Monte Carlo done: Risk of Ruin ${rep.riskOfRuinPct.toFixed(1)}%`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Monte Carlo failed';
      setJobStatus(msg.toLowerCase().includes('cancel') ? 'cancelled' : 'failed');
      setJobError(msg);
    } finally {
      setJobBusy(false);
    }
  };

  const handleRunPortfolio = async () => {
    if (jobBusy) {
      onToast('A research job is already active.');
      return;
    }
    setJobError(null);
    setJobBusy(true);
    setJobStatus('queued');
    setJobMessage('Loading portfolio sleeve datasets...');
    setJobPct(10);
    try {
      const barsByKey: Record<string, Bar[]> = {};
      const fxRatesByPair: Record<string, FxRatePoint[]> = {};
      const baseCur = (portfolioRiskConfig.baseCurrency || 'USDT').toUpperCase();

      for (const a of allocations) {
        if (!a.enabled) continue;
        const k = `${a.marketType}:${a.symbol}:${a.timeframe}`;
        if (!barsByKey[k]) {
          let bars = adapter.getBars(a.symbol, a.timeframe, 1000, a.marketType);
          if (bars.length < 15 && a.marketType !== 'synthetic' && a.marketType !== 'csv') {
            const loaded = await adapter.ensureSeriesLoaded({ symbol: a.symbol, tf: a.timeframe, marketType: a.marketType });
            if (loaded) bars = loaded.displayBars;
          }
          if (bars.length > 0) barsByKey[k] = bars;
        }

        const q = inferQuoteAsset(a.symbol);
        if (q !== baseCur && q !== 'UNKNOWN') {
          const candidates = [`${q}${baseCur}`, `${baseCur}${q}`];
          for (const pair of candidates) {
            if (fxRatesByPair[pair]) break;
            let fxBars = adapter.getBars(pair, a.timeframe, 1000, 'spot');
            if (fxBars.length < 5 && a.marketType !== 'synthetic' && a.marketType !== 'csv') {
              const loadedFx = await adapter.ensureSeriesLoaded({ symbol: pair, tf: a.timeframe, marketType: 'spot' });
              if (loadedFx) fxBars = loadedFx.displayBars;
            }
            if (fxBars.length >= 2) {
              fxRatesByPair[pair] = fxBars
                .filter((b) => b.isClosed !== false && Number.isFinite(b.c) && b.c > 0)
                .map((b) => ({ ts: b.t, rate: b.c }));
              break;
            }
          }
        }
      }

      const rep = await quantJobRunner.runPortfolio(
        {
          allocations,
          strategiesById,
          barsByKey,
          startingCapital,
          intrabarPolicy,
          portfolioRiskConfig,
          fxRatesByPair,
        },
        (msg, pct) => {
          setJobMessage(msg);
          setJobPct(pct);
        },
        (st) => setJobStatus(st)
      );

      setPortfolioReport(rep);
      const pfBlocked = rep.combinedTotalsValid === false;
      const rec: ResearchRunRecord = {
        id: `run_pf_${Date.now().toString(36)}`,
        label: `Portfolio (${rep.members.length} sleeves)${pfBlocked ? ' [FX Blocked]' : ''}`,
        runType: 'portfolio',
        status: rep.cancelled ? 'cancelled' : pfBlocked ? 'partially_completed' : 'completed',
        cancelled: Boolean(rep.cancelled),
        isPartial: Boolean(rep.cancelled || pfBlocked),
        completenessSummary: rep.cancelled
          ? `Cancelled (${rep.alignmentSummary.totalTimestamps} timestamps)`
          : pfBlocked
            ? `FX blocked: ${rep.fxAffectedSymbols?.join(', ') || 'missing FX'}`
            : `${rep.members.length} sleeves · ${rep.alignmentSummary.fullyCoveredTimestamps}/${rep.alignmentSummary.totalTimestamps} full timestamps`,
        engineVersion: QUANT_ENGINE_VERSION,
        runTimestamp: new Date().toISOString(),
        strategySnapshot: null,
        parameters: {},
        datasetInfo: null,
        startingCapital,
        intrabarPolicy,
        gapFillPolicy,
        costModel: null,
        riskConfig: null,
        portfolioReport: rep,
        limitations: rep.limitations,
      };
      persistRun(rec);
      if (rep.cancelled) {
        onToast(
          rep.alignmentSummary.totalTimestamps > 0 && rep.combinedTotalsValid !== false
            ? 'Portfolio run cancelled — partial simulation closed at last processed timestamp.'
            : 'Portfolio run cancelled before completing shared-account simulation.'
        );
      } else if (rep.combinedTotalsValid === false) {
        onToast(`Portfolio combined totals blocked (${rep.fxAffectedSymbols?.join(', ') || 'FX missing'})`);
      } else {
        onToast(`Portfolio complete: ${fmtPct(rep.netReturnPct)} (${rep.portfolioRejectedCount ?? 0} risk-blocked)`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Portfolio backtest failed';
      setJobStatus(msg.toLowerCase().includes('cancel') ? 'cancelled' : 'failed');
      setJobError(msg);
    } finally {
      setJobBusy(false);
    }
  };

  const handleImportRunArchiveFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setRunImportError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const res = importResearchRunJson(text);
      if (!res.ok) {
        setRunImportError(res.error);
        return;
      }
      setRuns(res.runs);
      setLastRun(res.record);
      if (res.record.report) setBtReport(res.record.report);
      if (res.record.optimizerReport) setOptReport(res.record.optimizerReport);
      if (res.record.walkForwardReport) setWfReport(res.record.walkForwardReport);
      if (res.record.monteCarloReport) setMcReport(res.record.monteCarloReport);
      if (res.record.portfolioReport) setPortfolioReport(res.record.portfolioReport);
      onToast(res.error ? `Imported "${res.record.label}" (${res.error})` : `Imported run archive "${res.record.label}"`);
    };
    reader.readAsText(file);
  };

  const handleRestoreSavedRun = (r: ResearchRunRecord) => {
    setLastRun(r);
    if (r.runType === 'backtest' && r.report) {
      setBtReport(r.report);
      setTab('backtest');
    } else if (r.runType === 'optimizer' && r.optimizerReport) {
      setOptReport(r.optimizerReport);
      setTab('optimizer');
    } else if (r.runType === 'walk_forward' && r.walkForwardReport) {
      setWfReport(r.walkForwardReport);
      setTab('walkforward');
    } else if (r.runType === 'monte_carlo' && r.monteCarloReport) {
      setMcReport(r.monteCarloReport);
      setTab('montecarlo');
    } else if (r.runType === 'portfolio' && r.portfolioReport) {
      setPortfolioReport(r.portfolioReport);
      setTab('portfolio');
    }
    onToast(`Loaded "${r.label}" into view`);
  };

  const addToCompare = (
    rep: PerformanceReport,
    stratName: string,
    stratId: string,
    stratVersion: number,
    meta?: { costModel?: ExecutionCostModel | null; riskConfig?: RiskConfig | null; parameters?: Record<string, number> }
  ) => {
    const datasetKey = `${rep.datasetInfo.symbol}|${rep.datasetInfo.marketType}|${rep.datasetInfo.timeframe}|${rep.datasetInfo.closedBarCount}|${rep.datasetInfo.startTs}|${rep.datasetInfo.dataFingerprint || ''}`;
    const assumptionsKey = `${rep.startingCapital}|${rep.intrabarPolicy}|${rep.gapFillPolicy || ''}`;
    setCompareItems((prev) => [
      ...prev,
      {
        id: `cmp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        strategyId: stratId,
        strategyName: stratName,
        strategyVersion: stratVersion,
        report: rep,
        datasetKey,
        assumptionsKey,
        costModel: meta?.costModel ?? rep.costModelSnapshot ?? null,
        riskConfig: meta?.riskConfig ?? rep.riskConfigSnapshot ?? null,
        parameters: meta?.parameters,
      },
    ]);
    onToast(`Added "${stratName}" to Compare workspace`);
  };

  if (!isOpen) return null;

  const compareCompatibility = evaluateComparisonCompatibility(compareItems);

  const numInputCls =
    'w-full rounded-md border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-100 focus:shadow-[inset_0_-1px_0_rgba(46,196,182,0.6)] focus:outline-none';
  const lblCls = 'block text-[11px] font-mono uppercase tracking-wider text-slate-400 mb-1';

  return (
    <div className="mevo-module-overlay fixed inset-0 z-[1200] flex items-center justify-center bg-[#04060C]/58 backdrop-blur-md p-2 md:p-4">
      <div className="flex h-[94vh] w-full max-w-[1440px] flex-col overflow-hidden rounded-xl border-0 bg-[#0A0D18]/82 backdrop-blur-2xl text-slate-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_28px_84px_rgba(0,0,0,0.82)]">
        {/* Top Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-white/[0.035] px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded border-0 bg-[#2EC4B6]/15 text-[#2EC4B6] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
              <BarChart3 className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2 text-base font-semibold tracking-tight text-slate-100">
                MEVO Quant Research Lab
                <span className="rounded border-0 bg-white/[0.06] px-2 py-0.5 text-[11px] font-mono tabular-nums text-[#2EC4B6]">
                  v{QUANT_ENGINE_VERSION}
                </span>
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-400">
                Active dataset: <span className="text-slate-200">{activeChart.symbol}</span> ·{' '}
                {marketType.toUpperCase()} · {activeChart.tf} · {activeBars.length} bars loaded
                {marketType === 'synthetic' && (
                  <span className="ml-2 text-amber-400">[SYNTHETIC DEMO — NOT LIVE EXCHANGE DATA]</span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {lastRun && (
              <button
                type="button"
                onClick={() => onAskAi(buildAiResearchSummaryPrompt(lastRun))}
                className="flex items-center gap-1 rounded border-0 bg-[#2563EB]/25 px-2.5 py-1 text-xs font-medium text-blue-200 hover:bg-[#2563EB]/35"
              >
                <Sparkles className="h-3.5 w-3.5" /> Ask MEVO AI
              </button>
            )}
            {headerDockActions}
            <button
              type="button"
              onClick={() => {
                if (jobBusy) quantJobRunner.cancelActive();
                onClose();
              }}
              className="rounded p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
              title="Close Quant Lab"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-1 overflow-x-auto border-b border-white/[0.08] bg-white/[0.02] px-3 py-1.5">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`flex shrink-0 items-center gap-1.5 rounded-md border-0 px-2.5 py-1.5 text-xs font-medium transition-colors ${
                tab === id
                  ? 'bg-[#2EC4B6]/20 text-[#2EC4B6] shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]'
                  : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
              {id === 'compare' && compareItems.length > 0 && (
                <span className="ml-0.5 rounded bg-[#2EC4B6]/20 px-1.5 text-[11px] font-mono tabular-nums text-[#2EC4B6]">
                  {compareItems.length}
                </span>
              )}
              {id === 'history' && runs.length > 0 && (
                <span className="ml-0.5 text-[11px] font-mono tabular-nums text-slate-400">({runs.length})</span>
              )}
            </button>
          ))}
        </div>

        {/* Job Progress / Lifecycle Status / Error Banner */}
        {(jobBusy || jobStatus === 'cancelled' || jobError) && (
          <div className="border-b border-white/[0.08] bg-white/[0.025] px-4 py-2 space-y-1">
            {jobBusy && (
              <div className="flex items-center gap-3">
                <div className="flex-1">
                  <div className="mb-1 flex justify-between text-[11px] font-mono tabular-nums text-[#2EC4B6]">
                    <span className="flex items-center gap-2">
                      <span className="rounded border-0 bg-[#2EC4B6]/15 px-1.5 py-0.5 text-[11px] uppercase">
                        {jobStatus}
                      </span>
                      {jobMessage || 'Running research job...'}
                    </span>
                    <span>{jobPct}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded bg-white/[0.08]">
                    <div
                      className="h-full bg-[#2EC4B6] transition-all duration-150"
                      style={{ width: `${Math.max(4, Math.min(100, jobPct))}%` }}
                    />
                  </div>
                </div>
                <button
                  type="button"
                  disabled={jobStatus === 'cancelling'}
                  onClick={() => quantJobRunner.cancelActive()}
                  className="flex items-center gap-1 rounded border-0 bg-rose-500/20 px-2.5 py-1 text-xs font-mono text-rose-300 hover:bg-rose-500/30 disabled:opacity-50"
                >
                  <Square className="h-3 w-3" /> {jobStatus === 'cancelling' ? 'Cancelling...' : 'Cancel'}
                </button>
              </div>
            )}
            {!jobBusy && jobStatus === 'cancelled' && !jobError && (
              <div className="flex items-center justify-between text-[11px] font-mono text-amber-300">
                <span>Job status: CANCELLED (any completed evaluations were preserved).</span>
                <button type="button" onClick={() => setJobStatus('idle')} className="text-slate-400 hover:text-white">
                  Dismiss
                </button>
              </div>
            )}
            {jobError && (
              <div className="flex items-center justify-between text-xs text-rose-300">
                <span className="flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> [{jobStatus.toUpperCase()}] {jobError}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setJobError(null);
                    if (jobStatus === 'failed' || jobStatus === 'cancelled') setJobStatus('idle');
                  }}
                  className="text-slate-400 hover:text-white"
                >
                  Dismiss
                </button>
              </div>
            )}
          </div>
        )}

        {/* Main Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-3 md:p-4 space-y-4">
          {/* 1. STRATEGY LIBRARY */}
          {tab === 'library' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">Strategy Library</h3>
                  <p className="text-xs text-slate-400">
                    Generic rule-based strategies executed causally on closed OHLCV bars. No live broker order routing.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleNewStrategy}
                  className="flex items-center gap-1.5 rounded bg-[#2EC4B6] px-3 py-1.5 text-xs font-semibold text-[#041016] hover:bg-[#3ad4c5]"
                >
                  <Plus className="h-3.5 w-3.5" /> New Strategy
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {strategies.map((s) => {
                  const selected = s.id === activeStratId;
                  return (
                    /* biome-ignore lint/a11y/useSemanticElements: strategy card contains nested Edit, Backtest, and action buttons */
                    <div
                      key={s.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => selectStrategy(s)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          selectStrategy(s);
                        }
                      }}
                      className={`cursor-pointer rounded-lg border-0 p-3 transition-colors ${
                        selected
                          ? 'bg-[#2EC4B6]/12 shadow-[inset_0_1px_0_rgba(46,196,182,0.35)]'
                          : 'bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] hover:bg-white/[0.05]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-[13px] font-semibold text-slate-100">{s.name}</div>
                          <div className="mt-1 flex flex-wrap gap-1 text-[11px] font-mono uppercase">
                            <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-slate-300">{s.category}</span>
                            <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-slate-300">{s.directionMode}</span>
                            <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-slate-300">v{s.version}</span>
                            {s.isPreset && (
                              <span className="rounded bg-[#2563EB]/25 px-1.5 py-0.5 text-blue-300">preset</span>
                            )}
                          </div>
                        </div>
                      </div>
                      <p className="mt-2 text-xs text-slate-400 line-clamp-2">{s.description}</p>
                      <div className="mt-3 flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            selectStrategy(s);
                            setTab('builder');
                          }}
                          className="rounded border-0 bg-white/[0.05] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/[0.09] hover:text-[#2EC4B6]"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            selectStrategy(s);
                            setTab('backtest');
                          }}
                          className="rounded border-0 bg-[#2EC4B6]/15 px-2.5 py-1 text-[11px] font-medium text-[#2EC4B6] hover:bg-[#2EC4B6]/25"
                        >
                          Backtest
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDuplicate(s);
                          }}
                          className="rounded border-0 bg-white/[0.05] px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/[0.09] hover:text-slate-100"
                        >
                          Copy
                        </button>
                        {!s.isPreset && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteStrategy(s.id);
                            }}
                            className="ml-auto rounded p-1 text-slate-500 hover:text-rose-400"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* AI Strategy JSON Draft Importer */}
              <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-200">Import AI Strategy Draft (Validated JSON)</span>
                  <button
                    type="button"
                    onClick={() =>
                      onAskAi(
                        'Design a falsifiable rule-based trading strategy JSON for MEVO Quant Research Lab v5.0 inside a ```mevo-strategy ... ``` block using the StrategyDefinition schema (name, category, directionMode, entryLong, entryShort, exitLong, exitShort, exits, orders, risk, sessionFilter, regimeFilter, parameters). Do not claim expected profits.'
                      )
                    }
                    className="flex items-center gap-1 text-[11px] text-[#2EC4B6] hover:underline"
                  >
                    <Sparkles className="h-3 w-3" /> Draft with MEVO AI
                  </button>
                </div>
                <textarea
                  rows={4}
                  placeholder="Paste a ```mevo-strategy ... ``` JSON draft generated by MEVO AI..."
                  className="w-full rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-2 text-[11px] font-mono text-slate-200 focus:shadow-[inset_0_-1px_0_rgba(46,196,182,0.6)] focus:outline-none"
                  value={aiDraftText}
                  onChange={(e) => setAiDraftText(e.target.value)}
                />
                {aiDraftError && <div className="text-[11px] text-rose-400">{aiDraftError}</div>}
                <button
                  type="button"
                  disabled={!aiDraftText.trim()}
                  onClick={handleImportAiDraft}
                  className="rounded border-0 bg-[#2EC4B6]/20 px-3 py-1 text-xs font-medium text-[#2EC4B6] hover:bg-[#2EC4B6]/30 disabled:opacity-40"
                >
                  Validate & Load into Builder
                </button>
              </div>
            </div>
          )}

          {/* 2. VISUAL STRATEGY BUILDER */}
          {tab === 'builder' && (
            <StrategyBuilderPanel
              strategy={draftStrategy}
              onChange={setDraftStrategy}
              onSave={handleSaveStrategy}
              onDuplicate={() => handleDuplicate()}
              onNew={handleNewStrategy}
              onDelete={() => handleDeleteStrategy(draftStrategy.id)}
              onRunBacktest={() => void handleRunBacktest()}
              busy={jobBusy}
            />
          )}

          {/* 3. BACKTEST ENGINE & ANALYTICS */}
          {tab === 'backtest' && (
            <div className="space-y-3">
              {/* Execution & Cost Provenance Panel */}
              <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[13px] font-semibold text-slate-100">
                      {draftStrategy.name} <span className="font-mono text-slate-400">v{draftStrategy.version}</span>
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-400">
                      Dataset: {activeChart.symbol} ({marketType}) · {activeChart.tf} · {activeBars.length} bars
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {btReport && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            addToCompare(
                              btReport,
                              draftStrategy.name,
                              draftStrategy.id,
                              draftStrategy.version,
                              {
                                costModel: btReport.costModelSnapshot ?? costModel,
                                riskConfig: btReport.riskConfigSnapshot ?? draftStrategy.risk,
                                parameters: lastRun?.runType === 'backtest' && lastRun.report === btReport
                                  ? lastRun.parameters
                                  : Object.fromEntries(draftStrategy.parameters.map((p) => [p.id, p.value])),
                              }
                            )
                          }
                          className="rounded border-0 bg-white/[0.05] px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/[0.09] hover:text-[#2EC4B6]"
                        >
                          + Compare
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            triggerDownload(
                              `mevo_trades_${draftStrategy.id}_${activeChart.symbol}.csv`,
                              exportTradesCsv(btReport),
                              'text/csv'
                            )
                          }
                          className="flex items-center gap-1 rounded border-0 bg-white/[0.05] px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/[0.09] hover:text-[#2EC4B6]"
                        >
                          <Download className="h-3 w-3" /> Trades CSV
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={jobBusy}
                      onClick={() => void handleRunBacktest()}
                      className="flex items-center gap-1.5 rounded border-0 bg-[#2EC4B6] px-3 py-1.5 text-xs font-semibold text-[#041016] hover:bg-[#3ad4c5] disabled:opacity-40"
                    >
                      <Play className="h-3.5 w-3.5" /> Run Backtest
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 pt-2 border-t border-white/[0.08]">
                  <label className="block">
                    <span className={lblCls}>Starting Capital ($)</span>
                    <input
                      type="number"
                      className={numInputCls}
                      value={startingCapital}
                      onChange={(e) => setStartingCapital(Math.max(100, Number(e.target.value) || 10_000))}
                    />
                  </label>
                  <label className="col-span-2 block">
                    <span className={lblCls}>Intrabar OHLC Ambiguity Policy</span>
                    <select
                      className={numInputCls}
                      value={intrabarPolicy}
                      onChange={(e) => setIntrabarPolicy(e.target.value as IntrabarPolicy)}
                    >
                      <option value="conservative_sl_first">Conservative (SL hit before TP)</option>
                      <option value="ohlc_path_heuristic">OHLC Path Heuristic</option>
                      <option value="optimistic_tp_first">Optimistic (TP hit before SL)</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className={lblCls}>Gap Fill Policy</span>
                    <select
                      className={numInputCls}
                      value={gapFillPolicy}
                      onChange={(e) => setGapFillPolicy(e.target.value as GapFillPolicy)}
                    >
                      <option value="realistic_gap_open">Gap Open Fill</option>
                      <option value="trigger_price_assumed">Trigger Assumed</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className={`${lblCls} flex items-center justify-between`}>
                      Spread bps {provenanceBadge(costModel.provenance.spread)}
                    </span>
                    <input
                      type="number"
                      step="0.1"
                      className={numInputCls}
                      value={costModel.spreadBps}
                      onChange={(e) =>
                        setCostModel({
                          ...costModel,
                          spreadBps: Math.max(0, Number(e.target.value) || 0),
                          provenance: { ...costModel.provenance, spread: 'user' },
                        })
                      }
                    />
                  </label>
                  <label className="block">
                    <span className={`${lblCls} flex items-center justify-between`}>
                      Taker Fee bps {provenanceBadge(costModel.provenance.commission)}
                    </span>
                    <input
                      type="number"
                      step="0.1"
                      className={numInputCls}
                      value={costModel.commissionTakerBps}
                      onChange={(e) =>
                        setCostModel({
                          ...costModel,
                          commissionTakerBps: Math.max(0, Number(e.target.value) || 0),
                          provenance: { ...costModel.provenance, commission: 'user' },
                        })
                      }
                    />
                  </label>
                  <label className="block">
                    <span className={`${lblCls} flex items-center justify-between`}>
                      Slippage bps {provenanceBadge(costModel.provenance.slippage)}
                    </span>
                    <input
                      type="number"
                      step="0.1"
                      className={numInputCls}
                      value={costModel.slippageBps}
                      onChange={(e) =>
                        setCostModel({
                          ...costModel,
                          slippageBps: Math.max(0, Number(e.target.value) || 0),
                          provenance: { ...costModel.provenance, slippage: 'user' },
                        })
                      }
                    />
                  </label>
                  <label className="block">
                    <span className={`${lblCls} flex items-center justify-between`}>
                      Funding bps/8h {provenanceBadge(costModel.provenance.funding)}
                    </span>
                    <input
                      type="number"
                      step="0.1"
                      className={numInputCls}
                      value={costModel.fundingRateBpsPer8h}
                      onChange={(e) =>
                        setCostModel({
                          ...costModel,
                          fundingRateBpsPer8h: Number(e.target.value) || 0,
                          provenance: { ...costModel.provenance, funding: 'user' },
                        })
                      }
                    />
                  </label>
                </div>
              </div>

              {!btReport ? (
                <div className="rounded-lg border-0 bg-white/[0.02] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-8 text-center text-xs text-slate-500">
                  Configure assumptions above and click <strong className="text-slate-300">Run Backtest</strong> to compute real causal simulation metrics on {activeChart.symbol}.
                </div>
              ) : (
                <>
                  {/* Provenance & Execution Realism Disclosures */}
                  <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-3 py-2 text-[11px] font-mono tabular-nums text-slate-400 flex flex-wrap gap-x-4 gap-y-1">
                    <span>Provider: <strong className="text-slate-200">{btReport.datasetInfo.provider}</strong></span>
                    <span>Source: <strong className="text-slate-200">{btReport.datasetInfo.sourceKind || 'unknown'}</strong></span>
                    {btReport.datasetInfo.quoteAsset && (
                      <span>Quote: <strong className="text-slate-200">{btReport.datasetInfo.quoteAsset}</strong></span>
                    )}
                    <span>Completeness: <strong className="text-slate-200">{btReport.datasetInfo.completenessPct != null ? `${btReport.datasetInfo.completenessPct.toFixed(1)}%` : 'N/A'}</strong></span>
                    <span>Gap Policy: <strong className="text-slate-200">{btReport.gapFillPolicy || 'realistic_gap_open'}</strong></span>
                    <span>Gap Fills: <strong className="text-slate-200">{btReport.gapAdjustedFillCount ?? 0}</strong></span>
                    <span>Partial Fills: <strong className="text-slate-200">{btReport.partialFillCount ?? 0}</strong></span>
                    <span>Unfilled: <strong className="text-slate-200">{btReport.unfilledOrderCount ?? 0}</strong></span>
                    {btReport.datasetInfo.dataFingerprint && (
                      <span>FP: <strong className="text-[#2EC4B6]">{btReport.datasetInfo.dataFingerprint}</strong></span>
                    )}
                    <span className="text-slate-400">Note: OHLC bar volume participation cap is NOT real order-book liquidity.</span>
                  </div>

                  {/* Warnings / Limitations / Cancellation */}
                  {btReport.cancelled && (
                    <div className="rounded-lg border-0 bg-amber-950/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-3 py-2 text-[11px] font-mono text-amber-200 flex items-center gap-2">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        PARTIAL BACKTEST (CANCELLED): Processed {btReport.barsProcessed ?? btReport.datasetInfo.closedBarCount}
                        {btReport.barsTotal != null ? ` / ${btReport.barsTotal}` : ''} closed bars; open positions settled on last processed bar.
                      </span>
                    </div>
                  )}
                  {(btReport.insufficientSampleFlags.length > 0 || btReport.datasetInfo.missingBarCount > 0) && (
                    <div className="rounded-lg border-0 bg-amber-950/30 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-3 py-2 text-[11px] text-amber-200 space-y-1">
                      {btReport.insufficientSampleFlags.map((f) => (
                        <div key={f} className="flex items-center gap-1.5">
                          <AlertTriangle className="h-3 w-3 shrink-0" /> {f}
                        </div>
                      ))}
                      {btReport.datasetInfo.missingBarCount > 0 && (
                        <div>Missing bar gaps detected: {btReport.datasetInfo.missingBarCount} interval(s).</div>
                      )}
                    </div>
                  )}

                  {/* KPI Grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2">
                    <KpiCard
                      label="Net Return"
                      value={fmtPct(btReport.netReturnPct)}
                      sub={fmtMoney(btReport.netProfit)}
                      tone={btReport.netProfit >= 0 ? 'pos' : 'neg'}
                    />
                    <KpiCard
                      label="Profit Factor"
                      value={fmtNum(btReport.profitFactor)}
                      sub={`Gross +${btReport.grossProfit.toFixed(0)} / -${btReport.grossLoss.toFixed(0)}`}
                      tone={btReport.profitFactor != null && btReport.profitFactor >= 1.2 ? 'pos' : 'neutral'}
                    />
                    <KpiCard
                      label="Trades / Win Rate"
                      value={`${btReport.totalTrades} (${btReport.winRatePct.toFixed(1)}%)`}
                      sub={`W:${btReport.winningTrades} L:${btReport.losingTrades} BE:${btReport.breakevenTrades}`}
                    />
                    <KpiCard
                      label="Max Drawdown"
                      value={`-${btReport.maxDrawdownPct.toFixed(2)}%`}
                      sub={`$${btReport.maxDrawdownCash.toFixed(0)} cash`}
                      tone="neg"
                    />
                    <KpiCard
                      label="Sharpe / Sortino"
                      value={`${fmtNum(btReport.sharpeRatio)} / ${fmtNum(btReport.sortinoRatio)}`}
                      sub={`Calmar: ${fmtNum(btReport.calmarRatio)}`}
                    />
                    <KpiCard
                      label="Expectancy"
                      value={`${btReport.expectancyR.toFixed(2)}R`}
                      sub={fmtMoney(btReport.expectancy)}
                      tone={btReport.expectancyR >= 0 ? 'pos' : 'neg'}
                    />
                    <KpiCard label="CAGR" value={fmtPct(btReport.cagrPct)} sub={btReport.cagrNote} />
                    <KpiCard label="Payoff Ratio" value={fmtNum(btReport.payoffRatio)} sub={`AvgW ${btReport.avgWin.toFixed(0)} / AvgL ${btReport.avgLoss.toFixed(0)}`} />
                    <KpiCard label="Avg Hold" value={`${btReport.avgHoldingHours.toFixed(1)}h`} sub={`${btReport.avgHoldingBars.toFixed(1)} bars`} />
                    <KpiCard
                      label="Total Costs"
                      value={`$${(btReport.totalFees + btReport.totalSlippage + Math.abs(btReport.totalFunding) + btReport.totalBorrow).toFixed(2)}`}
                      sub={`Fee ${btReport.totalFees.toFixed(0)} · Slip ${btReport.totalSlippage.toFixed(0)}`}
                    />
                    <KpiCard
                      label="Long vs Short"
                      value={`${btReport.longStats.trades}L / ${btReport.shortStats.trades}S`}
                      sub={`${fmtMoney(btReport.longStats.netPnl)} | ${fmtMoney(btReport.shortStats.netPnl)}`}
                    />
                    <KpiCard
                      label="Risk Rejections"
                      value={String(btReport.rejectedOrdersCount)}
                      sub={`Max Exp ${btReport.maxExposurePct.toFixed(0)}%`}
                      tone={btReport.rejectedOrdersCount > 0 ? 'warn' : 'neutral'}
                    />
                  </div>

                  {/* Backtest Sub-views */}
                  <div className="flex gap-1 border-b border-white/[0.08] pb-1">
                    {(
                      [
                        ['overview', 'Curves & Matrix'],
                        ['breakdowns', '7 Breakdowns'],
                        ['trades', `Trade Log (${btReport.trades.length})`],
                        ['risk', `Risk Log (${btReport.riskDecisions.length})`],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setBtSubView(id)}
                        className={`rounded px-2.5 py-1 text-[11px] font-mono ${
                          btSubView === id ? 'bg-[#2EC4B6]/20 text-[#2EC4B6]' : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {btSubView === 'overview' && (
                    <div className="space-y-3">
                      <EquityDrawdownChart curve={btReport.equityCurve} startingCapital={btReport.startingCapital} />
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                        <BarHistogramChart bins={btReport.returnHistogram} title="Trade Return Distribution (%)" />
                        <MonthlyMatrix monthly={btReport.monthlyReturns} yearly={btReport.yearlyReturns} />
                      </div>
                      <div className="rounded-lg border-0 bg-white/[0.025] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-3 text-[11.5px] font-mono text-slate-400 space-y-1">
                        <div className="font-semibold text-slate-200">Disclosed Simulation Limitations</div>
                        {btReport.limitations.map((l) => (
                          <div key={l}>• {l}</div>
                        ))}
                      </div>
                    </div>
                  )}

                  {btSubView === 'breakdowns' && (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                      <BreakdownTable title="By UTC Session" rows={btReport.breakdowns.bySession} />
                      <BreakdownTable title="By Causal Market Regime" rows={btReport.breakdowns.byRegime} />
                      <BreakdownTable title="By Direction" rows={btReport.breakdowns.byDirection} />
                      <BreakdownTable title="By Day of Week (UTC)" rows={btReport.breakdowns.byDayOfWeek} />
                      <BreakdownTable title="By Instrument" rows={btReport.breakdowns.byInstrument} />
                      <BreakdownTable title="By Month" rows={btReport.breakdowns.byMonth} />
                      <div className="lg:col-span-2">
                        <BreakdownTable title="By Hour of Day (UTC)" rows={btReport.breakdowns.byHour} />
                      </div>
                    </div>
                  )}

                  {btSubView === 'trades' && (
                    <div className="rounded-lg border-0 bg-white/[0.025] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] overflow-x-auto max-h-[360px]">
                      <table className="w-full text-[11.5px] font-mono tabular-nums text-left">
                        <thead className="sticky top-0 bg-[#0A0F1B]/95 text-slate-400 border-b border-white/[0.08]">
                          <tr>
                            <th className="p-2">#</th>
                            <th className="p-2">Side</th>
                            <th className="p-2">Entry UTC</th>
                            <th className="p-2">Exit UTC</th>
                            <th className="p-2 text-right">Entry</th>
                            <th className="p-2 text-right">Exit</th>
                            <th className="p-2 text-right">Qty</th>
                            <th className="p-2 text-right">Net PnL</th>
                            <th className="p-2 text-right">R</th>
                            <th className="p-2 text-right">MAE/MFE%</th>
                            <th className="p-2">Reason</th>
                            <th className="p-2">Regime</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06]">
                          {btReport.trades.map((t) => (
                            <tr key={t.id} className="hover:bg-white/[0.03]">
                              <td className="p-2 text-slate-400">{t.id}</td>
                              <td className={`p-2 font-semibold ${t.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'}`}>
                                {t.side}
                              </td>
                              <td className="p-2 text-slate-300">{fmtDate(t.entryTs)}</td>
                              <td className="p-2 text-slate-300">{fmtDate(t.exitTs)}</td>
                              <td className="p-2 text-right text-slate-200">{t.entryPx.toFixed(2)}</td>
                              <td className="p-2 text-right text-slate-200">{t.exitPx.toFixed(2)}</td>
                              <td className="p-2 text-right text-slate-400">{t.qty.toFixed(4)}</td>
                              <td className={`p-2 text-right font-semibold ${t.netPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                                {fmtMoney(t.netPnl)}
                              </td>
                              <td className="p-2 text-right text-slate-300">{t.rMultiple.toFixed(2)}</td>
                              <td className="p-2 text-right text-slate-400">
                                {t.maePct.toFixed(1)} / {t.mfePct.toFixed(1)}
                              </td>
                              <td className="p-2 text-slate-300">{t.exitReason}</td>
                              <td className="p-2 text-slate-400">{t.regimeAtEntry}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {btSubView === 'risk' && (
                    <div className="rounded-lg border-0 bg-white/[0.025] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] overflow-x-auto max-h-[320px]">
                      <table className="w-full text-[11.5px] font-mono tabular-nums text-left">
                        <thead className="sticky top-0 bg-[#0A0F1B]/95 text-slate-400 border-b border-white/[0.08]">
                          <tr>
                            <th className="p-2">Time UTC</th>
                            <th className="p-2">Side</th>
                            <th className="p-2">Status</th>
                            <th className="p-2 text-right">Req Qty</th>
                            <th className="p-2 text-right">Approved Qty</th>
                            <th className="p-2">Reason</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06]">
                          {btReport.riskDecisions.map((d) => (
                            <tr key={`${d.ts}_${d.side}_${d.requestedQty}_${d.reason}`}>
                              <td className="p-2 text-slate-400">{fmtDate(d.ts)}</td>
                              <td className="p-2 text-slate-200">{d.side}</td>
                              <td className={`p-2 font-semibold ${d.approved ? 'text-emerald-400' : 'text-rose-400'}`}>
                                {d.approved ? 'APPROVED' : 'REJECTED'}
                              </td>
                              <td className="p-2 text-right text-slate-400">{d.requestedQty.toFixed(4)}</td>
                              <td className="p-2 text-right text-slate-200">{d.approvedQty.toFixed(4)}</td>
                              <td className="p-2 text-slate-300">{d.reason}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* 4. GENERAL-PURPOSE OPTIMIZER */}
          {tab === 'optimizer' && (
            <div className="space-y-3">
              <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-[13px] font-semibold text-slate-100">Strategy Optimizer — {draftStrategy.name}</h3>
                    <p className="text-xs text-slate-400">
                      Optimizes solely on In-Sample segment; OOS holdout slice remains untouched for honesty check.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={jobBusy || paramSpecs.filter((p) => p.enabled).length === 0}
                    onClick={() => void handleRunOptimizer()}
                    className="flex items-center gap-1.5 rounded border-0 bg-[#2EC4B6] px-3 py-1.5 text-xs font-semibold text-[#041016] hover:bg-[#3ad4c5] disabled:opacity-40"
                  >
                    <Play className="h-3.5 w-3.5" /> Run Optimizer
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                  <label className="block">
                    <span className={lblCls}>Method</span>
                    <select
                      className={numInputCls}
                      value={optMethod}
                      onChange={(e) => setOptMethod(e.target.value as OptimizationMethod)}
                    >
                      <option value="grid">Grid Search</option>
                      <option value="random">Random Search</option>
                      <option value="coarse_to_fine">Coarse-to-Fine</option>
                      <option value="genetic">Genetic (Evolutionary)</option>
                      <option value="bayesian">RBF Surrogate Heuristic (UCB-style, non-GP)</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className={lblCls}>Objective</span>
                    <select
                      className={numInputCls}
                      value={optObjective}
                      onChange={(e) => setOptObjective(e.target.value as OptimizationObjective)}
                    >
                      <option value="drawdown_adjusted_return">DD-Adjusted Return</option>
                      <option value="sharpe_ratio">Sharpe Ratio</option>
                      <option value="sortino_ratio">Sortino Ratio</option>
                      <option value="calmar_ratio">Calmar Ratio</option>
                      <option value="profit_factor">Profit Factor</option>
                      <option value="net_return_pct">Net Return %</option>
                      <option value="net_profit">Net Profit $</option>
                      <option value="expectancy">Expectancy</option>
                      <option value="custom_weighted">Custom Weighted</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className={lblCls}>Max Evaluations</span>
                    <input
                      type="number"
                      min={10}
                      max={1000}
                      className={numInputCls}
                      value={optMaxEvals}
                      onChange={(e) => setOptMaxEvals(Math.max(10, Number(e.target.value) || 60))}
                    />
                  </label>
                  <label className="block">
                    <span className={lblCls}>Budget (sec)</span>
                    <input
                      type="number"
                      min={3}
                      max={120}
                      className={numInputCls}
                      value={Math.round(optMaxDurationMs / 1000)}
                      onChange={(e) => setOptMaxDurationMs(Math.max(3, Number(e.target.value) || 15) * 1000)}
                    />
                  </label>
                  <label className="block">
                    <span className={lblCls}>OOS Holdout %</span>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      className={numInputCls}
                      value={Math.round(optHoldoutRatio * 100)}
                      onChange={(e) => setOptHoldoutRatio(Math.max(0, Math.min(0.5, Number(e.target.value) / 100)))}
                    />
                  </label>
                  <label className="block">
                    <span className={lblCls}>Seed</span>
                    <input
                      type="number"
                      className={numInputCls}
                      value={optSeed}
                      onChange={(e) => setOptSeed(Number(e.target.value) || 42)}
                    />
                  </label>
                </div>

                {/* Param Search Space Table */}
                <div className="overflow-x-auto border-t border-white/[0.08] pt-2">
                  <table className="w-full text-[11px] font-mono text-left">
                    <thead className="text-slate-500">
                      <tr>
                        <th className="py-1 pr-2">Use</th>
                        <th className="py-1 pr-2">Parameter</th>
                        <th className="py-1 pr-2">Min</th>
                        <th className="py-1 pr-2">Max</th>
                        <th className="py-1 pr-2">Step</th>
                      </tr>
                    </thead>
                    <tbody>
                      {paramSpecs.map((ps, idx) => (
                        <tr key={ps.paramId}>
                          <td className="py-1 pr-2">
                            <input
                              type="checkbox"
                              checked={ps.enabled}
                              onChange={(e) => {
                                const next = paramSpecs.slice();
                                next[idx] = { ...ps, enabled: e.target.checked };
                                setParamSpecs(next);
                              }}
                            />
                          </td>
                          <td className="py-1 pr-2 text-slate-200">{ps.label}</td>
                          <td className="py-1 pr-2">
                            <input
                              type="number"
                              step="any"
                              className="w-20 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-1.5 py-0.5 text-slate-200 focus:outline-none"
                              value={ps.min}
                              onChange={(e) => {
                                const next = paramSpecs.slice();
                                next[idx] = { ...ps, min: Number(e.target.value) };
                                setParamSpecs(next);
                              }}
                            />
                          </td>
                          <td className="py-1 pr-2">
                            <input
                              type="number"
                              step="any"
                              className="w-20 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-1.5 py-0.5 text-slate-200 focus:outline-none"
                              value={ps.max}
                              onChange={(e) => {
                                const next = paramSpecs.slice();
                                next[idx] = { ...ps, max: Number(e.target.value) };
                                setParamSpecs(next);
                              }}
                            />
                          </td>
                          <td className="py-1 pr-2">
                            <input
                              type="number"
                              step="any"
                              className="w-20 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-1.5 py-0.5 text-slate-200 focus:outline-none"
                              value={ps.step}
                              onChange={(e) => {
                                const next = paramSpecs.slice();
                                next[idx] = { ...ps, step: Number(e.target.value) };
                                setParamSpecs(next);
                              }}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {optReport && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <KpiCard label="Evals Completed" value={String(optReport.evaluationsCompleted)} sub={optReport.totalSpaceHint ? `of ~${optReport.totalSpaceHint}` : undefined} />
                    <KpiCard label="Elapsed" value={`${(optReport.elapsedMs / 1000).toFixed(2)}s`} sub={optReport.cancelled ? 'Cancelled' : optReport.interruptedReason || 'Completed'} tone={optReport.cancelled ? 'warn' : 'neutral'} />
                    <KpiCard label="Best IS Return" value={fmtPct(optReport.candidates[0]?.inSampleReturnPct)} tone={(optReport.candidates[0]?.inSampleReturnPct ?? 0) >= 0 ? 'pos' : 'neg'} />
                    <KpiCard label="Best OOS Holdout" value={fmtPct(optReport.candidates[0]?.oosReturnPct)} sub={optReport.holdoutRange ? `${optReport.holdoutRange.barCount} untouched bars` : 'No holdout'} tone={(optReport.candidates[0]?.oosReturnPct ?? 0) >= 0 ? 'pos' : 'neg'} />
                  </div>

                  {optReport.surface2D && <Heatmap2DChart surface={optReport.surface2D} />}

                  <div className="rounded-lg border-0 bg-white/[0.025] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] overflow-x-auto max-h-[300px]">
                    <table className="w-full text-[11.5px] font-mono tabular-nums text-left">
                      <thead className="sticky top-0 bg-[#0A0F1B]/95 text-slate-400 border-b border-white/[0.08]">
                        <tr>
                          <th className="p-2">Rank</th>
                          <th className="p-2">Parameters</th>
                          <th className="p-2 text-right">Score</th>
                          <th className="p-2 text-right">IS Ret%</th>
                          <th className="p-2 text-right">IS Trades</th>
                          <th className="p-2 text-right">IS DD%</th>
                          <th className="p-2 text-right">OOS Ret%</th>
                          <th className="p-2 text-right">Stability</th>
                          <th className="p-2" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {optReport.candidates.slice(0, 30).map((c) => (
                          <tr key={c.rank} className="hover:bg-white/[0.03]">
                            <td className="p-2 text-slate-400">#{c.rank}</td>
                            <td className="p-2 text-slate-200">
                              {Object.entries(c.params)
                                .map(([k, v]) => `${k}=${v}`)
                                .join(', ')}
                            </td>
                            <td className="p-2 text-right text-[#2EC4B6]">{c.objectiveScore.toFixed(3)}</td>
                            <td className={`p-2 text-right ${c.inSampleReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {fmtPct(c.inSampleReturnPct)}
                            </td>
                            <td className="p-2 text-right text-slate-300">{c.inSampleTrades}</td>
                            <td className="p-2 text-right text-rose-400">-{c.inSampleMaxDdPct.toFixed(1)}%</td>
                            <td className={`p-2 text-right ${(c.oosReturnPct ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {fmtPct(c.oosReturnPct)}
                            </td>
                            <td className="p-2 text-right text-slate-300">
                              {c.stabilityScore != null ? c.stabilityScore.toFixed(2) : '—'}
                            </td>
                            <td className="p-2 text-right">
                              <button
                                type="button"
                                onClick={() => handleApplyCandidateParams(c.params)}
                                className="rounded border-0 bg-[#2EC4B6]/15 px-2 py-0.5 text-[11px] text-[#2EC4B6] hover:bg-[#2EC4B6]/25"
                              >
                                Apply
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 5. WALK-FORWARD ANALYSIS */}
          {tab === 'walkforward' && (
            <div className="space-y-3">
              <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-[13px] font-semibold text-slate-100">Chronological Walk-Forward Analysis</h3>
                    <p className="text-xs text-slate-400">
                      {wfOptimizeIs
                        ? 'True IS-only parameter optimization per fold evaluated strictly on unseen OOS windows.'
                        : 'Fixed-parameter rolling/anchored stress check (honestly labeled as non-reoptimized).'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={jobBusy}
                    onClick={() => void handleRunWalkForward()}
                    className="flex items-center gap-1.5 rounded border-0 bg-[#2EC4B6] px-3 py-1.5 text-xs font-semibold text-[#041016] hover:bg-[#3ad4c5] disabled:opacity-40"
                  >
                    <Play className="h-3.5 w-3.5" /> Run Walk-Forward
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                  <label className="block">
                    <span className={lblCls}>Window Mode</span>
                    <select className={numInputCls} value={wfWindowMode} onChange={(e) => setWfWindowMode(e.target.value as 'rolling' | 'anchored')}>
                      <option value="rolling">Rolling</option>
                      <option value="anchored">Anchored</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className={lblCls}>Folds</span>
                    <input type="number" min={2} max={10} className={numInputCls} value={wfFolds} onChange={(e) => setWfFolds(Math.max(2, Math.min(10, Number(e.target.value) || 4)))} />
                  </label>
                  <label className="block">
                    <span className={lblCls}>Train Ratio %</span>
                    <input type="number" min={30} max={85} className={numInputCls} value={Math.round(wfTrainRatio * 100)} onChange={(e) => setWfTrainRatio(Math.max(0.3, Math.min(0.85, Number(e.target.value) / 100)))} />
                  </label>
                  <label className="block">
                    <span className={lblCls}>Val Ratio %</span>
                    <input type="number" min={0} max={25} className={numInputCls} value={Math.round(wfValRatio * 100)} onChange={(e) => setWfValRatio(Math.max(0, Math.min(0.25, Number(e.target.value) / 100)))} />
                  </label>
                  <label className="block">
                    <span className={lblCls}>IS Evals / Fold</span>
                    <input type="number" min={6} max={120} className={numInputCls} value={wfMaxEvalsFold} onChange={(e) => setWfMaxEvalsFold(Math.max(6, Number(e.target.value) || 24))} />
                  </label>
                  <label className="flex items-end pb-1.5 gap-1.5 text-xs text-slate-200 cursor-pointer">
                    <input type="checkbox" checked={wfOptimizeIs} onChange={(e) => setWfOptimizeIs(e.target.checked)} />
                    Optimize IS
                  </label>
                </div>
              </div>

              {wfReport && (
                <div className="space-y-3">
                  {wfReport.cancelled && (
                    <div className="rounded-lg border-0 bg-amber-950/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-3 py-2 text-[11px] font-mono text-amber-200 flex items-center gap-2">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        WALK-FORWARD CANCELLED: {wfReport.completedFolds ?? wfReport.folds.length} of{' '}
                        {wfReport.requestedFolds ?? wfFolds} folds completed (partial folds excluded).
                      </span>
                    </div>
                  )}
                  <div
                    className={`rounded-lg border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-3 py-2 text-[11px] flex items-center gap-2 ${
                      wfReport.overfitWarning
                        ? 'bg-rose-950/35 text-rose-200'
                        : 'bg-emerald-950/25 text-emerald-200'
                    }`}
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      Mode: <strong>{wfReport.mode}</strong> · {wfReport.methodologyNote}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <KpiCard label="Combined OOS Ret" value={fmtPct(wfReport.combinedOosReport.netReturnPct)} tone={wfReport.combinedOosReport.netReturnPct >= 0 ? 'pos' : 'neg'} />
                    <KpiCard label="OOS Consistency" value={`${wfReport.oosConsistencyPct.toFixed(0)}%`} sub={`Folds positive`} />
                    <KpiCard label="IS → OOS Decay" value={wfReport.avgIsVsOosDegradationPct != null ? `${wfReport.avgIsVsOosDegradationPct.toFixed(1)}%` : 'N/A'} tone={wfReport.overfitWarning ? 'neg' : 'neutral'} />
                    <KpiCard label="OOS Max DD" value={`-${wfReport.combinedOosReport.maxDrawdownPct.toFixed(2)}%`} tone="neg" />
                  </div>

                  <EquityDrawdownChart curve={wfReport.combinedOosReport.equityCurve} startingCapital={startingCapital} height={210} />

                  <div className="rounded-lg border-0 bg-white/[0.025] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] overflow-x-auto">
                    <table className="w-full text-[11.5px] font-mono tabular-nums text-left">
                      <thead className="bg-[#0A0F1B]/95 text-slate-400 border-b border-white/[0.08]">
                        <tr>
                          <th className="p-2">Fold</th>
                          <th className="p-2">Test Window (UTC)</th>
                          <th className="p-2 text-right">IS Ret%</th>
                          <th className="p-2 text-right">Val Ret%</th>
                          <th className="p-2 text-right">OOS Ret%</th>
                          <th className="p-2 text-right">OOS Trades</th>
                          <th className="p-2 text-right">OOS DD%</th>
                          <th className="p-2">Selected Params</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {wfReport.folds.map((f) => (
                          <tr key={f.fold}>
                            <td className="p-2 text-slate-300">#{f.fold}</td>
                            <td className="p-2 text-slate-400">{fmtDate(f.testStartTs)} → {fmtDate(f.testEndTs)}</td>
                            <td className="p-2 text-right text-slate-300">{fmtPct(f.trainReturnPct)}</td>
                            <td className="p-2 text-right text-slate-400">{f.valReturnPct != null ? fmtPct(f.valReturnPct) : '—'}</td>
                            <td className={`p-2 text-right font-semibold ${f.testReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {fmtPct(f.testReturnPct)}
                            </td>
                            <td className="p-2 text-right text-slate-300">{f.testTrades}</td>
                            <td className="p-2 text-right text-rose-400">-{f.testMaxDdPct.toFixed(1)}%</td>
                            <td className="p-2 text-slate-400">
                              {Object.entries(f.selectedParams).map(([k, v]) => `${k}=${v}`).join(', ') || 'fixed'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {wfReport.parameterStability.length > 0 && (
                    <div className="rounded-lg border-0 bg-white/[0.025] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-3 text-[11px] font-mono tabular-nums">
                      <div className="mb-1 text-slate-400 uppercase">Parameter Stability Across Folds (CV)</div>
                      <div className="flex flex-wrap gap-3">
                        {wfReport.parameterStability.map((ps) => (
                          <span key={ps.paramId} className="text-slate-300">
                            {ps.label}: μ={ps.mean.toFixed(2)}, σ={ps.std.toFixed(2)}, CV={ps.cv != null ? `${(ps.cv * 100).toFixed(0)}%` : 'N/A'} [{ps.min}–{ps.max}]
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 6. MONTE CARLO & ROBUSTNESS */}
          {tab === 'montecarlo' && (
            <div className="space-y-3">
              <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-[13px] font-semibold text-slate-100">Monte Carlo & Robustness Stress Testing</h3>
                    <p className="text-xs text-slate-400">
                      Seeded PRNG simulation for reproducible risk-of-ruin, drawdown percentiles, and friction/parameter perturbation.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={jobBusy || !btReport}
                    onClick={() => void handleRunMonteCarlo()}
                    className="flex items-center gap-1.5 rounded bg-[#2EC4B6] px-3 py-1.5 text-xs font-semibold text-[#041016] hover:bg-[#3ad4c5] disabled:opacity-40"
                  >
                    <Shuffle className="h-3.5 w-3.5" /> Run Monte Carlo
                  </button>
                </div>
                {!btReport && (
                  <div className="text-[11px] text-amber-300">Run a Backtest first to populate the baseline trade sequence.</div>
                )}
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
                  <label className="col-span-2 block">
                    <span className={lblCls}>Method</span>
                    <select className={numInputCls} value={mcMethod} onChange={(e) => setMcMethod(e.target.value as MonteCarloMethod)}>
                      <option value="block_bootstrap">Block Bootstrap (Autocorr-aware)</option>
                      <option value="resample">Trade Resample (i.i.d.)</option>
                      <option value="shuffle">Trade Order Shuffle</option>
                      <option value="cost_slippage_perturbation">Cost / Slippage Perturbation</option>
                      <option value="parameter_perturbation">Parameter Perturbation</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className={lblCls}>Iterations</span>
                    <input type="number" min={20} max={2000} className={numInputCls} value={mcIterations} onChange={(e) => setMcIterations(Math.max(20, Number(e.target.value) || 250))} />
                  </label>
                  <label className="block">
                    <span className={lblCls}>Seed</span>
                    <input type="number" className={numInputCls} value={mcSeed} onChange={(e) => setMcSeed(Number(e.target.value) || 1337)} />
                  </label>
                  <label className="block">
                    <span className={lblCls}>Block Size</span>
                    <input type="number" min={2} max={30} className={numInputCls} value={mcBlockSize} onChange={(e) => setMcBlockSize(Math.max(2, Number(e.target.value) || 4))} />
                  </label>
                  <label className="block">
                    <span className={lblCls}>Cost ±%</span>
                    <input type="number" className={numInputCls} value={mcCostPerturb} onChange={(e) => setMcCostPerturb(Number(e.target.value) || 35)} />
                  </label>
                  <label className="block">
                    <span className={lblCls}>Slip ±%</span>
                    <input type="number" className={numInputCls} value={mcSlipPerturb} onChange={(e) => setMcSlipPerturb(Number(e.target.value) || 50)} />
                  </label>
                  <label className="block">
                    <span className={lblCls}>Ruin DD %</span>
                    <input type="number" min={5} max={99} className={numInputCls} value={mcRuinDd} onChange={(e) => setMcRuinDd(Number(e.target.value) || 35)} />
                  </label>
                </div>
                {mcMethod === 'parameter_perturbation' && (
                  <label className="block max-w-[160px]">
                    <span className={lblCls}>Param Perturb ±%</span>
                    <input type="number" className={numInputCls} value={mcParamPerturb} onChange={(e) => setMcParamPerturb(Number(e.target.value) || 15)} />
                  </label>
                )}
              </div>

              {mcReport && (
                <div className="space-y-3">
                  {mcReport.cancelled && (
                    <div className="rounded-lg border-0 bg-amber-950/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-3 py-2 text-[11px] font-mono text-amber-200 flex items-center gap-2">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        MONTE CARLO CANCELLED: {mcReport.iterationsCompleted}
                        {mcReport.requestedIterations != null ? ` / ${mcReport.requestedIterations}` : ''} iterations completed.
                      </span>
                    </div>
                  )}
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    <KpiCard label="Return p5 / p50 / p95" value={`${mcReport.returnPctStats.p5.toFixed(1)} / ${mcReport.returnPctStats.p50.toFixed(1)} / ${mcReport.returnPctStats.p95.toFixed(1)}%`} />
                    <KpiCard label="MaxDD p50 / p95" value={`-${mcReport.maxDrawdownPctStats.p50.toFixed(1)}% / -${mcReport.maxDrawdownPctStats.p95.toFixed(1)}%`} tone="neg" />
                    <KpiCard label={`Risk of Ruin (${mcRuinDd}% DD)`} value={`${mcReport.riskOfRuinPct.toFixed(1)}%`} tone={mcReport.riskOfRuinPct > 15 ? 'neg' : 'neutral'} />
                    <KpiCard label="Prob Positive" value={`${mcReport.probabilityPositivePct.toFixed(1)}%`} tone={mcReport.probabilityPositivePct >= 60 ? 'pos' : 'warn'} />
                    <KpiCard label="Seed / Runs" value={`${mcReport.seed} (${mcReport.iterationsCompleted})`} sub={mcReport.method} />
                  </div>
                  <MonteCarloFanChart samplePaths={mcReport.samplePaths} startingCapital={startingCapital} />
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                    <BarHistogramChart bins={mcReport.returnHistogram} title="Simulated Final Return (%)" />
                    <BarHistogramChart bins={mcReport.drawdownHistogram} title="Simulated Max Drawdown (%)" colorPositive="#F59E0B" colorNegative="#EF4444" />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 7. PORTFOLIO & MULTI-INSTRUMENT */}
          {tab === 'portfolio' && (
            <div className="space-y-3">
              <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] p-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-[13px] font-semibold text-slate-100">Portfolio & Multi-Instrument Research</h3>
                    <p className="text-xs text-slate-400">
                      Shared-account chronological simulation across observed closed-bar timestamps with live-equity sizing, risk limits, and strict causal FX (no fabricated OHLC or stale FX fallbacks).
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setAllocations((prev) => [
                          ...prev,
                          {
                            id: `alloc_${Date.now().toString(36)}`,
                            strategyId: strategies[0]?.id || draftStrategy.id,
                            symbol: catalogSymbols[prev.length % catalogSymbols.length] || activeChart.symbol,
                            marketType,
                            timeframe: activeChart.tf,
                            capitalWeightPct: 25,
                            enabled: true,
                          },
                        ])
                      }
                      className="flex items-center gap-1 rounded border-0 bg-white/[0.05] px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/[0.09] hover:text-[#2EC4B6]"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add Sleeve
                    </button>
                    <button
                      type="button"
                      disabled={jobBusy}
                      onClick={() => void handleRunPortfolio()}
                      className="flex items-center gap-1.5 rounded border-0 bg-[#2EC4B6] px-3 py-1.5 text-xs font-semibold text-[#041016] hover:bg-[#3ad4c5] disabled:opacity-40"
                    >
                      <Play className="h-3.5 w-3.5" /> Run Portfolio
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-[11px] font-mono text-left">
                    <thead className="text-slate-500 border-b border-white/[0.08]">
                      <tr>
                        <th className="py-1 pr-2">On</th>
                        <th className="py-1 pr-2">Strategy</th>
                        <th className="py-1 pr-2">Symbol</th>
                        <th className="py-1 pr-2">Market</th>
                        <th className="py-1 pr-2">TF</th>
                        <th className="py-1 pr-2">Weight</th>
                        <th className="py-1" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {allocations.map((a, idx) => (
                        <tr key={a.id}>
                          <td className="py-1 pr-2">
                            <input
                              type="checkbox"
                              checked={a.enabled}
                              onChange={(e) => {
                                const next = allocations.slice();
                                next[idx] = { ...a, enabled: e.target.checked };
                                setAllocations(next);
                              }}
                            />
                          </td>
                          <td className="py-1 pr-2">
                            <select
                              className="rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-1.5 py-0.5 text-slate-200 focus:outline-none"
                              value={a.strategyId}
                              onChange={(e) => {
                                const next = allocations.slice();
                                next[idx] = { ...a, strategyId: e.target.value };
                                setAllocations(next);
                              }}
                            >
                              {strategies.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-1 pr-2">
                            <input
                              type="text"
                              className="w-24 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-1.5 py-0.5 text-slate-200 uppercase focus:outline-none"
                              value={a.symbol}
                              onChange={(e) => {
                                const next = allocations.slice();
                                next[idx] = { ...a, symbol: e.target.value.toUpperCase() };
                                setAllocations(next);
                              }}
                            />
                          </td>
                          <td className="py-1 pr-2">
                            <select
                              className="rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-1.5 py-0.5 text-slate-200 focus:outline-none"
                              value={a.marketType}
                              onChange={(e) => {
                                const next = allocations.slice();
                                next[idx] = { ...a, marketType: e.target.value as MarketType };
                                setAllocations(next);
                              }}
                            >
                              <option value="spot">spot</option>
                              <option value="usdm">usdm</option>
                              <option value="coinm">coinm</option>
                              <option value="synthetic">synthetic</option>
                            </select>
                          </td>
                          <td className="py-1 pr-2">
                            <select
                              className="rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-1.5 py-0.5 text-slate-200 focus:outline-none"
                              value={a.timeframe}
                              onChange={(e) => {
                                const next = allocations.slice();
                                next[idx] = { ...a, timeframe: e.target.value as Timeframe };
                                setAllocations(next);
                              }}
                            >
                              {(['15m', '30m', '1h', '2h', '4h', '1d'] as Timeframe[]).map((tf) => (
                                <option key={tf} value={tf}>
                                  {tf}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-1 pr-2">
                            <input
                              type="number"
                              min={0}
                              className="w-16 rounded border-0 bg-[#080B14]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-1.5 py-0.5 text-slate-200 focus:outline-none"
                              value={a.capitalWeightPct}
                              onChange={(e) => {
                                const next = allocations.slice();
                                next[idx] = { ...a, capitalWeightPct: Math.max(0, Number(e.target.value) || 0) };
                                setAllocations(next);
                              }}
                            />
                          </td>
                          <td className="py-1">
                            <button
                              type="button"
                              onClick={() => setAllocations((prev) => prev.filter((_, i) => i !== idx))}
                              className="text-slate-500 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {/* Shared-Account Portfolio Risk Limits */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 border-t border-white/[0.08] pt-2">
                  <label className="block">
                    <span className={lblCls}>Base Currency</span>
                    <input
                      type="text"
                      className={`${numInputCls} uppercase`}
                      value={portfolioRiskConfig.baseCurrency}
                      onChange={(e) =>
                        setPortfolioRiskConfig({
                          ...portfolioRiskConfig,
                          baseCurrency: e.target.value.toUpperCase() || 'USDT',
                        })
                      }
                    />
                  </label>
                  <label className="block">
                    <span className={lblCls}>Max Exp %</span>
                    <input
                      type="number"
                      min={1}
                      className={numInputCls}
                      value={portfolioRiskConfig.maxCombinedExposurePct}
                      onChange={(e) =>
                        setPortfolioRiskConfig({
                          ...portfolioRiskConfig,
                          maxCombinedExposurePct: Math.max(1, Number(e.target.value) || 100),
                        })
                      }
                    />
                  </label>
                  <label className="block">
                    <span className={lblCls}>Max Positions</span>
                    <input
                      type="number"
                      min={1}
                      className={numInputCls}
                      value={portfolioRiskConfig.maxConcurrentPositions}
                      onChange={(e) =>
                        setPortfolioRiskConfig({
                          ...portfolioRiskConfig,
                          maxConcurrentPositions: Math.max(1, Math.round(Number(e.target.value) || 5)),
                        })
                      }
                    />
                  </label>
                  <label className="block">
                    <span className={lblCls}>Max Leverage (x)</span>
                    <input
                      type="number"
                      min={0.1}
                      step="0.5"
                      className={numInputCls}
                      value={portfolioRiskConfig.maxLeverage}
                      onChange={(e) =>
                        setPortfolioRiskConfig({
                          ...portfolioRiskConfig,
                          maxLeverage: Math.max(0.1, Number(e.target.value) || 1),
                        })
                      }
                    />
                  </label>
                  <label className="block">
                    <span className={lblCls}>Max Daily Loss %</span>
                    <input
                      type="number"
                      min={0}
                      placeholder="Off"
                      className={numInputCls}
                      value={portfolioRiskConfig.maxDailyLossPct ?? ''}
                      onChange={(e) =>
                        setPortfolioRiskConfig({
                          ...portfolioRiskConfig,
                          maxDailyLossPct: e.target.value === '' ? null : Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                    />
                  </label>
                  <label className="block">
                    <span className={lblCls}>Max DD Breaker %</span>
                    <input
                      type="number"
                      min={0}
                      placeholder="Off"
                      className={numInputCls}
                      value={portfolioRiskConfig.maxDrawdownPct ?? ''}
                      onChange={(e) =>
                        setPortfolioRiskConfig({
                          ...portfolioRiskConfig,
                          maxDrawdownPct: e.target.value === '' ? null : Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                    />
                  </label>
                </div>
              </div>

              {portfolioReport && (
                <div className="space-y-3">
                  {portfolioReport.cancelled && (
                    <div className="rounded-lg border-0 bg-amber-950/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-3 py-2 text-[11px] font-mono text-amber-200 flex items-center gap-2">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        {portfolioReport.alignmentSummary.totalTimestamps > 0 && portfolioReport.combinedTotalsValid !== false
                          ? 'Portfolio simulation cancelled — partial results closed at last processed timestamp.'
                          : 'Portfolio simulation cancelled before completing shared-account simulation.'}
                      </span>
                    </div>
                  )}
                  {portfolioReport.combinedTotalsValid === false && (
                    <div className="rounded-lg border-0 bg-rose-950/40 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-3 py-2.5 text-[11px] text-rose-200 space-y-1">
                      <div className="flex items-center gap-1.5 font-mono font-semibold uppercase">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        Combined Portfolio Totals Blocked ({portfolioReport.fxAffectedSymbols?.join(', ') || 'Cross-currency FX missing'})
                      </div>
                      {(portfolioReport.blockedReasons ?? []).map((r) => (
                        <div key={r} className="text-[11px] font-mono opacity-90">• {r}</div>
                      ))}
                    </div>
                  )}
                  {portfolioReport.currencyWarnings.length > 0 && portfolioReport.combinedTotalsValid !== false && (
                    <div className="rounded-lg border-0 bg-amber-950/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-3 py-2 text-xs text-amber-200">
                      {portfolioReport.currencyWarnings.join(' · ')}
                    </div>
                  )}
                  {(() => {
                    const blocked = portfolioReport.combinedTotalsValid === false;
                    return (
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                        <KpiCard
                          label="Portfolio Return"
                          value={blocked ? 'N/A (Blocked)' : fmtPct(portfolioReport.netReturnPct)}
                          sub={blocked ? 'FX missing/stale' : fmtMoney(portfolioReport.netProfit)}
                          tone={blocked ? 'warn' : portfolioReport.netProfit >= 0 ? 'pos' : 'neg'}
                        />
                        <KpiCard
                          label="Max Drawdown"
                          value={blocked ? 'N/A' : `-${portfolioReport.maxDrawdownPct.toFixed(2)}%`}
                          tone={blocked ? 'warn' : 'neg'}
                        />
                        <KpiCard
                          label="Sharpe / Sortino"
                          value={blocked ? 'N/A' : `${fmtNum(portfolioReport.sharpeRatio)} / ${fmtNum(portfolioReport.sortinoRatio)}`}
                        />
                        <KpiCard
                          label="Peak Lev / Margin"
                          value={blocked ? 'N/A' : `${fmtNum(portfolioReport.peakLeverageUsed ?? 0)}x`}
                          sub={blocked ? 'Withheld' : `${(portfolioReport.maxMarginUtilizationPct ?? 0).toFixed(0)}% utilization`}
                        />
                        <KpiCard
                          label="Risk-Blocked"
                          value={blocked ? 'N/A' : String(portfolioReport.portfolioRejectedCount ?? 0)}
                          sub={portfolioReport.liveDynamicSizingEnabled ? 'Live-eq sizing' : 'Shared-account'}
                          tone={!blocked && (portfolioReport.portfolioRejectedCount ?? 0) > 0 ? 'warn' : 'neutral'}
                        />
                        <KpiCard
                          label="FX / Coverage"
                          value={portfolioReport.fxStatus || 'single_currency'}
                          sub={`${portfolioReport.alignmentSummary.fullyCoveredTimestamps}/${portfolioReport.alignmentSummary.totalTimestamps} full`}
                          tone={blocked ? 'neg' : 'neutral'}
                        />
                      </div>
                    );
                  })()}
                  {portfolioReport.fxNotes && portfolioReport.fxNotes.length > 0 && (
                    <div className="rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-3 py-1.5 text-[11px] font-mono text-slate-400">
                      {portfolioReport.fxNotes.join(' · ')}
                    </div>
                  )}
                  {portfolioReport.combinedTotalsValid === false ? (
                    <div className="rounded-lg border-0 bg-rose-950/20 shadow-[inset_0_1px_0_rgba(244,63,94,0.2)] p-5 text-center text-xs font-mono text-rose-200/80">
                      Combined portfolio curve withheld because cross-currency conversion to {portfolioRiskConfig.baseCurrency} is unavailable or stale. Same-currency sleeve returns and dimensionless return correlations remain inspectable below.
                    </div>
                  ) : (
                    <EquityDrawdownChart curve={portfolioReport.combinedCurve} startingCapital={portfolioReport.startingCapital} />
                  )}
                  {portfolioReport.members.length > 0 && (
                    <div className="rounded-lg border-0 bg-white/[0.025] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] overflow-x-auto">
                      <table className="w-full text-[11.5px] font-mono tabular-nums text-left">
                        <thead className="bg-[#0A0F1B]/95 text-slate-400 border-b border-white/[0.08]">
                          <tr>
                            <th className="p-2">Sleeve</th>
                            <th className="p-2">Quote / FX</th>
                            <th className="p-2 text-right">Standalone Ret%</th>
                            <th className="p-2 text-right">Portfolio Contrib%</th>
                            <th className="p-2 text-right">Contrib $</th>
                            <th className="p-2 text-right">Live-Sized / Blocked</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06]">
                          {portfolioReport.members.map((m) => {
                            const blocked = portfolioReport.combinedTotalsValid === false;
                            return (
                              <tr key={m.allocationId}>
                                <td className="p-2 text-slate-200">{m.symbol} ({m.timeframe}) · {m.strategyName}</td>
                                <td className="p-2 text-slate-400" title={m.fxDetail}>
                                  {m.quoteAsset}{' '}
                                  <span
                                    className={`ml-1 rounded px-1.5 py-0.5 text-[11px] uppercase ${
                                      m.fxStatus === 'missing' || m.fxStatus === 'stale'
                                        ? 'bg-rose-950/60 text-rose-300'
                                        : m.fxStatus === 'aligned'
                                          ? 'bg-emerald-950/60 text-emerald-300'
                                          : 'bg-white/[0.06] text-slate-300'
                                    }`}
                                  >
                                    {m.fxStatus || 'base'}
                                  </span>
                                </td>
                                <td className={`p-2 text-right ${(m.standaloneReturnPct ?? m.report.netReturnPct) >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                                  {fmtPct(m.standaloneReturnPct ?? m.report.netReturnPct)}
                                </td>
                                <td className={`p-2 text-right ${blocked ? 'text-slate-500' : m.contributionPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                                  {blocked ? 'N/A' : fmtPct(m.contributionPct)}
                                </td>
                                <td className="p-2 text-right text-slate-300">{blocked ? 'N/A' : fmtMoney(m.contributionPnl)}</td>
                                <td className="p-2 text-right text-amber-300">
                                  {m.liveSizedTradesCount ?? 0} / {m.rejectedByPortfolioRisk ?? 0}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {portfolioReport.correlations.length > 0 && (
                    <div className="rounded-lg border-0 bg-white/[0.025] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-3 text-[11.5px] font-mono tabular-nums">
                      <div className="mb-1 uppercase text-slate-400">Pairwise Return Correlations (Overlapping Bars Only)</div>
                      <div className="space-y-1">
                        {portfolioReport.correlations.map((c) => (
                          <div key={`${c.a}_${c.b}`} className="flex justify-between text-slate-300">
                            <span>{c.a} × {c.b}</span>
                            <span>
                              r = <strong className={c.correlation != null && Math.abs(c.correlation) > 0.7 ? 'text-amber-300' : 'text-[#2EC4B6]'}>
                                {c.correlation != null ? c.correlation.toFixed(3) : 'N/A'}
                              </strong> ({c.overlappingBars} overlap bars)
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 8. COMPARE STRATEGIES */}
          {tab === 'compare' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-[13px] font-semibold text-slate-100">Strategy Comparison Workspace</h3>
                  <p className="text-xs text-slate-400">
                    Overlay completed backtest runs and surface dataset or cost/capital assumption mismatches honestly.
                  </p>
                </div>
                {compareItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCompareItems([])}
                    className="rounded border-0 bg-white/[0.05] px-2.5 py-1 text-xs text-slate-400 hover:bg-white/[0.09] hover:text-rose-300"
                  >
                    Clear All
                  </button>
                )}
              </div>

              {compareItems.length >= 2 && (
                <div
                  className={`rounded-lg border-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-3 py-2 text-xs space-y-1 ${
                    compareCompatibility.verdict === 'not_directly_comparable'
                      ? 'bg-rose-950/35 text-rose-200'
                      : compareCompatibility.verdict === 'comparable_with_warnings'
                        ? 'bg-amber-950/35 text-amber-200'
                        : 'bg-emerald-950/25 text-emerald-200'
                  }`}
                >
                  <div className="flex items-center gap-2 font-mono text-[11px] uppercase">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span className="font-semibold">{compareCompatibility.verdict.replace(/_/g, ' ')}</span>
                    <span className="normal-case font-sans opacity-90">— {compareCompatibility.summary}</span>
                  </div>
                  {compareCompatibility.materialDifferences.length > 0 && (
                    <div className="text-[11px] pl-5">
                      Material: {compareCompatibility.materialDifferences.join(' · ')}
                    </div>
                  )}
                  {compareCompatibility.minorDifferences.length > 0 && (
                    <div className="text-[11px] pl-5 opacity-85">
                      Minor: {compareCompatibility.minorDifferences.join(' · ')}
                    </div>
                  )}
                </div>
              )}

              {compareItems.length === 0 ? (
                <div className="rounded-lg border-0 bg-white/[0.02] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-8 text-center text-xs text-slate-500">
                  Run backtests and click <strong className="text-slate-300">+ Compare</strong> (or load from Run History) to compare strategies side-by-side.
                </div>
              ) : (
                <>
                  <ComparisonOverlayChart
                    series={compareItems.map((c) => ({
                      label: `${c.strategyName} (${c.report.datasetInfo.symbol} ${c.report.datasetInfo.timeframe})`,
                      startingCapital: c.report.startingCapital,
                      curve: c.report.equityCurve,
                    }))}
                  />
                  <div className="rounded-lg border-0 bg-white/[0.025] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] overflow-x-auto">
                    <table className="w-full text-[11px] font-mono text-left">
                      <thead className="bg-[#0A0F1B]/95 text-slate-400 border-b border-white/[0.08]">
                        <tr>
                          <th className="p-2">Strategy</th>
                          <th className="p-2">Dataset</th>
                          <th className="p-2 text-right">Return%</th>
                          <th className="p-2 text-right">PF</th>
                          <th className="p-2 text-right">MaxDD%</th>
                          <th className="p-2 text-right">Sharpe</th>
                          <th className="p-2 text-right">Trades</th>
                          <th className="p-2 text-right">Win%</th>
                          <th className="p-2" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {compareItems.map((c) => (
                          <tr key={c.id}>
                            <td className="p-2 text-slate-100">{c.strategyName} v{c.strategyVersion}</td>
                            <td className="p-2 text-slate-400">{c.report.datasetInfo.symbol} {c.report.datasetInfo.timeframe}</td>
                            <td className={`p-2 text-right font-semibold ${c.report.netReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {fmtPct(c.report.netReturnPct)}
                            </td>
                            <td className="p-2 text-right text-slate-300">{fmtNum(c.report.profitFactor)}</td>
                            <td className="p-2 text-right text-rose-400">-{c.report.maxDrawdownPct.toFixed(2)}%</td>
                            <td className="p-2 text-right text-slate-300">{fmtNum(c.report.sharpeRatio)}</td>
                            <td className="p-2 text-right text-slate-300">{c.report.totalTrades}</td>
                            <td className="p-2 text-right text-slate-300">{c.report.winRatePct.toFixed(1)}%</td>
                            <td className="p-2 text-right">
                              <button
                                type="button"
                                onClick={() => setCompareItems((prev) => prev.filter((x) => x.id !== c.id))}
                                className="text-slate-500 hover:text-rose-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {/* 9. IMMUTABLE RUN HISTORY */}
          {tab === 'history' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-[13px] font-semibold text-slate-100">Reproducible Research Run History</h3>
                  <p className="text-xs text-slate-400">
                    Immutable snapshots stored separately from edited strategy drafts (v{QUANT_ENGINE_VERSION} engine metadata, seeds, costs, and dataset provenance preserved).
                  </p>
                </div>
                <div>
                  <input
                    ref={runImportFileRef}
                    type="file"
                    accept="application/json,.json"
                    className="hidden"
                    onChange={handleImportRunArchiveFile}
                  />
                  <button
                    type="button"
                    onClick={() => runImportFileRef.current?.click()}
                    className="flex items-center gap-1 rounded border-0 bg-[#2EC4B6]/15 px-2.5 py-1 text-[11px] font-mono text-[#2EC4B6] hover:bg-[#2EC4B6]/25"
                  >
                    <Upload className="h-3 w-3" /> Import Run JSON
                  </button>
                </div>
              </div>
              {runImportError && (
                <div className="rounded-lg border-0 bg-rose-950/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-3 py-1.5 text-[11px] font-mono text-rose-200">
                  Import failed: {runImportError}
                </div>
              )}
              {runs.length === 0 ? (
                <div className="rounded-lg border-0 bg-white/[0.02] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-8 text-center text-xs text-slate-500">
                  No saved research runs yet.
                </div>
              ) : (
                <div className="space-y-2">
                  {runs.map((r) => (
                    <div
                      key={r.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border-0 bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] p-3"
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-2 text-[12.5px] font-medium text-slate-100">
                          <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[11px] font-mono uppercase text-[#2EC4B6]">
                            {r.runType.replace('_', ' ')}
                          </span>
                          {(r.cancelled || r.status === 'cancelled') && (
                            <span className="rounded border-0 bg-rose-950/55 px-1.5 py-0.5 text-[11px] font-mono uppercase text-rose-300">
                              CANCELLED
                            </span>
                          )}
                          {!(r.cancelled || r.status === 'cancelled') && (r.status === 'partially_completed' || r.isPartial) && (
                            <span className="rounded border-0 bg-amber-950/55 px-1.5 py-0.5 text-[11px] font-mono uppercase text-amber-300">
                              PARTIAL
                            </span>
                          )}
                          {r.status === 'failed' && (
                            <span className="rounded border-0 bg-rose-950/75 px-1.5 py-0.5 text-[11px] font-mono uppercase text-rose-200">
                              FAILED
                            </span>
                          )}
                          {r.label}
                        </div>
                        <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-400">
                          {r.runTimestamp.replace('T', ' ').slice(0, 19)} UTC · Engine v{r.engineVersion} · Policy: {r.intrabarPolicy}
                          {r.gapFillPolicy && ` · Gap: ${r.gapFillPolicy}`}
                          {(r.datasetFingerprint || r.datasetInfo?.dataFingerprint) && ` · FP: ${r.datasetFingerprint || r.datasetInfo?.dataFingerprint}`}
                          {r.report && ` · Ret ${fmtPct(r.report.netReturnPct)} (${r.report.totalTrades} trades)`}
                          {r.mcSeed != null && ` · Seed ${r.mcSeed}`}
                          {r.completenessSummary && ` · ${r.completenessSummary}`}
                        </div>
                        {r.isCompactedSummary && (
                          <div className="mt-1 text-[11px] font-mono text-amber-300">
                            Compacted localStorage summary
                            {r.archivedCounts
                              ? ` (trades ${r.archivedCounts.storedTrades}/${r.archivedCounts.trades}, equity ${r.archivedCounts.storedEquityPoints}/${r.archivedCounts.equityPoints}, risk ${r.archivedCounts.storedRiskDecisions}/${r.archivedCounts.riskDecisions}${r.archivedCounts.folds != null ? `, folds ${r.archivedCounts.storedFolds ?? r.archivedCounts.folds}/${r.archivedCounts.folds}` : ''}${r.archivedCounts.candidates != null ? `, candidates ${r.archivedCounts.storedCandidates ?? r.archivedCounts.candidates}/${r.archivedCounts.candidates}` : ''}${r.archivedCounts.samplePaths != null ? `, paths ${r.archivedCounts.storedSamplePaths ?? r.archivedCounts.samplePaths}/${r.archivedCounts.samplePaths}` : ''}${r.archivedCounts.samplePathPoints != null ? `, path pts ${r.archivedCounts.storedSamplePathPoints ?? r.archivedCounts.samplePathPoints}/${r.archivedCounts.samplePathPoints}` : ''}${r.archivedCounts.memberEquityPoints != null ? `, member eq ${r.archivedCounts.storedMemberEquityPoints ?? r.archivedCounts.memberEquityPoints}/${r.archivedCounts.memberEquityPoints}` : ''})`
                              : ''}
                            {r.storageNotice ? ` — ${r.storageNotice}` : ' · Full archive exported via JSON during this session.'}
                          </div>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleRestoreSavedRun(r)}
                          className="rounded border-0 bg-[#2EC4B6]/15 px-2.5 py-1 text-[11px] text-[#2EC4B6] hover:bg-[#2EC4B6]/25"
                        >
                          View
                        </button>
                        {r.report && (
                          <button
                            type="button"
                            onClick={() => {
                              addToCompare(
                                r.report!,
                                r.strategySnapshot?.name || r.label,
                                r.strategySnapshot?.id || r.id,
                                r.strategySnapshot?.version || 1,
                                { costModel: r.costModel, riskConfig: r.riskConfig, parameters: r.parameters }
                              );
                              setTab('compare');
                            }}
                            className="rounded border-0 bg-white/[0.05] px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/[0.09] hover:text-[#2EC4B6]"
                          >
                            + Compare
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onAskAi(buildAiResearchSummaryPrompt(r))}
                          className="flex items-center gap-1 rounded border-0 bg-[#2563EB]/20 px-2.5 py-1 text-[11px] text-blue-300 hover:bg-[#2563EB]/30"
                        >
                          <Sparkles className="h-3 w-3" /> Analyze
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            triggerDownload(`mevo_run_${r.id}.json`, exportResearchRunJson(r), 'application/json')
                          }
                          className="flex items-center gap-1 rounded border-0 bg-white/[0.05] px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/[0.09] hover:text-slate-100"
                        >
                          <Download className="h-3 w-3" /> JSON
                        </button>
                        {r.report && (
                          <button
                            type="button"
                            onClick={() =>
                              triggerDownload(`mevo_trades_${r.id}.csv`, exportTradesCsv(r.report!), 'text/csv')
                            }
                            className="flex items-center gap-1 rounded border-0 bg-white/[0.05] px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/[0.09] hover:text-slate-100"
                          >
                            <Download className="h-3 w-3" /> CSV
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setRuns(deleteResearchRun(r.id))}
                          className="rounded p-1 text-slate-500 hover:text-rose-400"
                          title="Delete run record"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {tab === 'research' && (
            <HistoricalResearchPanel
              activeChart={activeChart}
              activeBars={activeBars}
              onAskAi={onAskAi}
              onToast={onToast}
            />
          )}
        </div>
      </div>
    </div>
  );
};
