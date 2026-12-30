import React, { useMemo, useRef, useState } from 'react';
import {
  archiveAndPruneEvidenceRecords,
  buildApprovedIndicatorConfig,
  buildChartToolDraftFromPrompt,
  buildDatasetEvidenceRecord,
  CATEGORY_LABELS,
  computeCrossMarketReport,
  duplicateResearchPackage,
  evaluateSymbolDataQuality,
  exportEvidenceCsv,
  exportEvidenceJson,
  exportResearchPackageJson,
  filterEvidenceRecords,
  formatResearchPackageMarkdown,
  generatePackageId,
  importResearchPackagesJson,
  INTELLIGENCE_SCHEMA_VERSION,
  MAX_EVIDENCE_RECORDS,
  PROVENANCE_LABELS,
  QUALITY_STATE_LABELS,
  REGIME_LABELS,
  validateChartBuilderDraft,
  type ChartBuilderDraft,
  type DataQualityState,
  type EvidenceCategory,
  type EvidenceFilter,
  type EvidenceProvenance,
  type EvidenceRecord,
  type MarketRegimeReport,
  type RegimeLabel,
  type ResearchPackageRecord,
  type SymbolDataQualityReport,
} from '../../engine/intelligence';
import type { MarketDataAdapter } from '../../engine/marketData';
import type { Bar, ChartConfig, IndicatorConfig, MarketType, Timeframe } from '../../types/mevo';

export type IntelligenceTab =
  | 'evidence'
  | 'regime'
  | 'builder'
  | 'cross_market'
  | 'packages'
  | 'data_quality';

interface IntelligenceHubModalProps {
  open: boolean;
  initialTab?: IntelligenceTab;
  activeChart: ChartConfig;
  activeMarket: MarketType;
  activeBars: Bar[];
  adapter: MarketDataAdapter;
  evidenceRecords: EvidenceRecord[];
  evidenceNotice?: { kind: 'warning' | 'error'; message: string; omittedCount: number } | null;
  researchPackages: ResearchPackageRecord[];
  packageNotice?: {
    kind: 'warning' | 'error';
    message: string;
    details: string[];
    rawStorageJson: string | null;
    droppedCount: number;
  } | null;
  activeRegimeReport: MarketRegimeReport;
  activeDataQuality: SymbolDataQualityReport;
  replaySessionIds: string[];
  journalTradeIds: string[];
  onClose: () => void;
  onAddEvidence: (record: EvidenceRecord) => void;
  onDeleteEvidence: (id: string) => void;
  onReplaceEvidenceRecords?: (records: EvidenceRecord[]) => void;
  onReplacePackages: (
    packages: ResearchPackageRecord[],
    message?: string,
    options?: { cleanMalformedStorage?: boolean }
  ) => void;
  onAddApprovedIndicator: (indicator: IndicatorConfig, title: string) => void;
  onOpenScriptStudio: (scriptSource: string) => void;
  onJumpToChart: (symbol: string, timeframe: Timeframe) => void;
  onAskAi: (prompt: string) => void;
  onToast: (msg: string) => void;
  headerDockActions?: React.ReactNode;
}

const QUALITY_COLORS: Record<DataQualityState, { bg: string; fg: string; bd: string }> = {
  verified: { bg: 'rgba(52,211,153,0.14)', fg: '#6EE7B7', bd: 'rgba(52,211,153,0.4)' },
  available: { bg: 'rgba(96,165,250,0.14)', fg: '#93C5FD', bd: 'rgba(96,165,250,0.4)' },
  delayed: { bg: 'rgba(251,191,36,0.14)', fg: '#FDE68A', bd: 'rgba(251,191,36,0.4)' },
  stale: { bg: 'rgba(249,115,22,0.14)', fg: '#FDBA74', bd: 'rgba(249,115,22,0.4)' },
  incomplete: { bg: 'rgba(251,191,36,0.14)', fg: '#FCD34D', bd: 'rgba(251,191,36,0.38)' },
  unavailable: { bg: 'rgba(251,113,133,0.14)', fg: '#FDA4AF', bd: 'rgba(251,113,133,0.4)' },
  conflicting: { bg: 'rgba(239,68,68,0.16)', fg: '#FCA5A5', bd: 'rgba(239,68,68,0.45)' },
  unknown: { bg: 'rgba(161,161,170,0.14)', fg: '#D4D4D8', bd: 'rgba(161,161,170,0.32)' },
};

const REGIME_COLORS: Record<RegimeLabel, string> = {
  trending_up: '#34D399',
  trending_down: '#FB7185',
  range_bound: '#94A3B8',
  high_volatility: '#F97316',
  low_volatility: '#60A5FA',
  breakout: '#FBBF24',
  compression: '#A78BFA',
  expansion: '#38BDF8',
  transition_uncertain: '#C084FC',
  insufficient_data: '#6B7280',
};

const BUILDER_EXAMPLES = [
  '20/50 EMA crossover indicator',
  'RSI divergence study 14',
  'Volatility breakout channel 20',
  'VWAP deviation bands 2 sigma',
  'Market structure channel 14',
];

function downloadTextFile(filename: string, content: string, mime: string) {
  try {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } catch {
    // ignore download failures in restricted frames
  }
}

function fmtLag(ms: number | null): string {
  if (ms == null) return 'N/A';
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m`;
  if (ms < 86_400_000) return `${(ms / 3_600_000).toFixed(1)}h`;
  return `${(ms / 86_400_000).toFixed(1)}d`;
}

function fmtPct(v: number | null, digits = 2): string {
  if (v == null || !Number.isFinite(v)) return 'N/A';
  return `${v >= 0 ? '+' : ''}${v.toFixed(digits)}%`;
}

export const IntelligenceHubModal: React.FC<IntelligenceHubModalProps> = ({
  open,
  initialTab = 'regime',
  activeChart,
  activeMarket,
  activeBars,
  adapter,
  evidenceRecords,
  evidenceNotice = null,
  researchPackages,
  packageNotice = null,
  activeRegimeReport,
  activeDataQuality,
  replaySessionIds,
  journalTradeIds,
  onClose,
  onAddEvidence,
  onDeleteEvidence,
  onReplaceEvidenceRecords,
  onReplacePackages,
  onAddApprovedIndicator,
  onOpenScriptStudio,
  onJumpToChart,
  onAskAi,
  onToast,
  headerDockActions,
}) => {
  const [tab, setTab] = useState<IntelligenceTab>(initialTab);
  const [pkgImportFeedback, setPkgImportFeedback] = useState<{
    kind: 'info' | 'warning' | 'error';
    summary: string;
    details: string[];
  } | null>(null);

  // Evidence Explorer state
  const [evFilter, setEvFilter] = useState<EvidenceFilter>({
    search: '',
    symbol: '',
    provider: '',
    category: 'ALL',
    provenance: 'ALL',
  });
  const [selectedEvId, setSelectedEvId] = useState<string | null>(null);
  const [compareEvIds, setCompareEvIds] = useState<string[]>([]);

  // AI Chart Builder state
  const [builderPrompt, setBuilderPrompt] = useState(BUILDER_EXAMPLES[0]);
  const [builderDrafts, setBuilderDrafts] = useState<ChartBuilderDraft[]>(() => [
    buildChartToolDraftFromPrompt(BUILDER_EXAMPLES[0], 0),
  ]);
  const [activeDraftIdx, setActiveDraftIdx] = useState(0);
  const [editableScript, setEditableScript] = useState<string>(
    () => builderDrafts[0]?.scriptSource || ''
  );

  // Cross-Market state
  const [cmLookback, setCmLookback] = useState<number>(160);
  const [cmWindow, setCmWindow] = useState<number>(30);

  // Research Packages state
  const [pkgTitle, setPkgTitle] = useState('');
  const [pkgDesc, setPkgDesc] = useState('');
  const [pkgConclusions, setPkgConclusions] = useState('');
  const [pkgSearch, setPkgSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [selectedPkgId, setSelectedPkgId] = useState<string | null>(null);
  const [comparePkgIds, setComparePkgIds] = useState<string[]>([]);
  const [editingPkgId, setEditingPkgId] = useState<string | null>(null);
  const [editPkgTitle, setEditPkgTitle] = useState('');
  const [confirmDeletePkgId, setConfirmDeletePkgId] = useState<string | null>(null);
  const [markdownPreviewId, setMarkdownPreviewId] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  const filteredEvidence = useMemo(
    () => filterEvidenceRecords(evidenceRecords, evFilter),
    [evidenceRecords, evFilter]
  );
  const selectedEvidence = useMemo(
    () => evidenceRecords.find((r) => r.id === selectedEvId) || filteredEvidence[0] || null,
    [evidenceRecords, filteredEvidence, selectedEvId]
  );

  const activeDraft = builderDrafts[activeDraftIdx] || builderDrafts[0] || null;

  // Cross-market loaded series from real adapter catalog (no fabricated symbols/bars)
  const crossMarketReport = useMemo(() => {
    if (!open || tab !== 'cross_market') return null;
    const catalog = adapter.getSymbolCatalog(activeMarket);
    const candidates: string[] = [activeChart.symbol];
    for (const entry of catalog) {
      if (candidates.length >= 6) break;
      if (entry.symbol === activeChart.symbol) continue;
      const b = adapter.getBars(entry.symbol, activeChart.tf, 500, activeMarket);
      if (b.length >= 15) {
        candidates.push(entry.symbol);
      }
    }
    const seriesList = candidates.map((sym) => {
      const bars = sym === activeChart.symbol ? activeBars : adapter.getBars(sym, activeChart.tf, 500, activeMarket);
      const meta = adapter.getMeta(sym, activeChart.tf, activeMarket);
      const dq = evaluateSymbolDataQuality({
        symbol: sym,
        marketType: activeMarket,
        timeframe: activeChart.tf,
        bars,
        meta,
      });
      return { symbol: sym, marketType: activeMarket, bars, qualityState: dq.qualityState };
    });
    return computeCrossMarketReport({
      baseSymbol: activeChart.symbol,
      timeframe: activeChart.tf,
      seriesList,
      lookbackBars: cmLookback,
      rollingWindow: cmWindow,
    });
  }, [open, tab, adapter, activeMarket, activeChart.symbol, activeChart.tf, activeBars, cmLookback, cmWindow]);

  // Data Quality audit across active symbol + loaded catalog peers
  const dataQualityReports = useMemo(() => {
    if (!open || tab !== 'data_quality') return [activeDataQuality];
    const list: SymbolDataQualityReport[] = [activeDataQuality];
    const catalog = adapter.getSymbolCatalog(activeMarket);
    const seen = new Set([activeChart.symbol]);
    for (const item of catalog.slice(0, 24)) {
      if (seen.has(item.symbol)) continue;
      const bars = adapter.getBars(item.symbol, activeChart.tf, 500, activeMarket);
      if (bars.length > 0 || list.length < 8) {
        seen.add(item.symbol);
        const meta = adapter.getMeta(item.symbol, activeChart.tf, activeMarket);
        list.push(
          evaluateSymbolDataQuality({
            symbol: item.symbol,
            marketType: activeMarket,
            timeframe: activeChart.tf,
            bars,
            meta,
          })
        );
      }
      if (list.length >= 12) break;
    }
    return list;
  }, [open, tab, activeDataQuality, adapter, activeMarket, activeChart.symbol, activeChart.tf]);

  const filteredPackages = useMemo(() => {
    const q = pkgSearch.trim().toLowerCase();
    return researchPackages.filter((p) => {
      if (!showArchived && p.status === 'archived') return false;
      if (!q) return true;
      return [p.title, p.symbol, p.description, p.regimeSummary, p.tags.join(' ')].join(' ').toLowerCase().includes(q);
    });
  }, [researchPackages, pkgSearch, showArchived]);

  const selectedPackage = useMemo(
    () => researchPackages.find((p) => p.id === selectedPkgId) || filteredPackages[0] || null,
    [researchPackages, filteredPackages, selectedPkgId]
  );

  if (!open) return null;

  const handleSaveRegimeEvidence = () => {
    const meta = adapter.getMeta(
      activeChart.symbol,
      activeChart.tf,
      activeMarket,
      activeChart.seriesType,
      activeChart.contractType,
      activeChart.pair
    );
    const rec = buildDatasetEvidenceRecord({
      category: 'market_structure',
      provenance: 'derived_metric',
      title: `Regime Snapshot: ${REGIME_LABELS[activeRegimeReport.current.primaryRegime]}`,
      symbol: activeChart.symbol,
      marketType: activeMarket,
      timeframe: activeChart.tf,
      meta,
      bars: activeBars,
      qualityState: activeDataQuality.qualityState,
      calculationOrIndicator: 'Causal Regime Classifier (EMA20/50, ADX14, ATR14, RSI14, Structure)',
      parameters: {
        adx: activeRegimeReport.current.metrics.adx != null ? Number(activeRegimeReport.current.metrics.adx.toFixed(2)) : null,
        rsi: activeRegimeReport.current.metrics.rsi != null ? Number(activeRegimeReport.current.metrics.rsi.toFixed(2)) : null,
        emaSpreadPct: activeRegimeReport.current.metrics.emaSpreadPct != null ? Number(activeRegimeReport.current.metrics.emaSpreadPct.toFixed(3)) : null,
        volPercentile: activeRegimeReport.current.metrics.volPercentile != null ? Number(activeRegimeReport.current.metrics.volPercentile.toFixed(1)) : null,
      },
      rawObservations: activeRegimeReport.current.evidenceSummary,
      derivedResult: `Primary=${REGIME_LABELS[activeRegimeReport.current.primaryRegime]} | Flags=${
        activeRegimeReport.current.secondaryFlags.map((f) => REGIME_LABELS[f]).join(', ') || 'None'
      } | Confirmed=${activeRegimeReport.current.isConfirmed}`,
      confidenceLimitations: activeRegimeReport.evidenceLimitations,
      tags: ['regime', activeChart.tf, activeRegimeReport.current.primaryRegime],
    });
    onAddEvidence(rec);
    onToast(`Saved regime evidence (${rec.symbol} ${rec.timeframe})`);
  };

  const handleSaveCrossMarketEvidence = () => {
    if (!crossMarketReport) return;
    const meta = adapter.getMeta(activeChart.symbol, activeChart.tf, activeMarket);
    const topPairs = crossMarketReport.pairMetrics
      .filter((p) => p.correlation != null)
      .slice(0, 4)
      .map((p) => `${p.symbolA}/${p.symbolB}: r=${p.correlation!.toFixed(2)} (N=${p.alignedObservations})`);
    const rec = buildDatasetEvidenceRecord({
      category: 'cross_market',
      provenance: 'derived_metric',
      title: `Cross-Market Matrix (${crossMarketReport.symbolsAnalyzed.length} syms, ${activeChart.tf})`,
      symbol: activeChart.symbol,
      marketType: activeMarket,
      timeframe: activeChart.tf,
      meta,
      bars: activeBars,
      qualityState: activeDataQuality.qualityState,
      calculationOrIndicator: `Inner-Join Return Pearson Matrix (Lookback=${cmLookback}, Roll=${cmWindow})`,
      parameters: {
        lookbackBars: cmLookback,
        rollingWindow: cmWindow,
        symbolsCount: crossMarketReport.symbolsAnalyzed.length,
        breadthAdvPct: crossMarketReport.breadthAdvancePct != null ? Number(crossMarketReport.breadthAdvancePct.toFixed(1)) : null,
      },
      rawObservations: topPairs.length ? topPairs : ['Insufficient overlapping return pairs.'],
      derivedResult: `Breadth Advancing=${crossMarketReport.breadthAdvancing}/${crossMarketReport.breadthAdvancing + crossMarketReport.breadthDeclining} (${
        crossMarketReport.breadthAdvancePct != null ? `${crossMarketReport.breadthAdvancePct.toFixed(1)}%` : 'N/A'
      })`,
      confidenceLimitations: crossMarketReport.disclosures,
      tags: ['cross_market', activeChart.tf],
    });
    onAddEvidence(rec);
    onToast('Saved cross-market snapshot to Evidence Engine');
  };

  const handleGenerateDraft = (promptText?: string) => {
    const q = (promptText ?? builderPrompt).trim();
    if (!q) return;
    const next = buildChartToolDraftFromPrompt(q, builderDrafts.length);
    setBuilderDrafts((prev) => [next, ...prev.slice(0, 11)]);
    setActiveDraftIdx(0);
    setEditableScript(next.scriptSource);
    onToast(`Generated MEVO Script draft: ${next.spec.title}`);
  };

  const handleRecompileDraft = () => {
    if (!activeDraft) return;
    const next = validateChartBuilderDraft(
      activeDraft.spec,
      editableScript,
      activeDraft.revision + 1,
      'User-edited script re-compiled & audited via real MEVO Script compiler'
    );
    setBuilderDrafts((prev) => [next, ...prev.slice(0, 11)]);
    setActiveDraftIdx(0);
    onToast(next.isValid ? 'Compiled cleanly (0 errors)' : 'Compiler returned errors — review diagnostics');
  };

  const handleCreatePackage = () => {
    const meta = adapter.getMeta(activeChart.symbol, activeChart.tf, activeMarket);
    const now = new Date().toISOString();
    const symEvidence = evidenceRecords.filter((e) => e.symbol === activeChart.symbol);
    const firstTs = activeBars.length ? activeBars[0].t : Date.now();
    const lastTs = activeBars.length ? activeBars[activeBars.length - 1].t : Date.now();
    const pkg: ResearchPackageRecord = {
      id: generatePackageId(),
      schemaVersion: INTELLIGENCE_SCHEMA_VERSION,
      title: pkgTitle.trim() || `${activeChart.symbol} ${activeChart.tf} Research Snapshot`,
      description: pkgDesc.trim() || `Captured ${REGIME_LABELS[activeRegimeReport.current.primaryRegime]} state on ${activeChart.symbol} (${activeChart.tf}).`,
      status: 'active',
      symbol: activeChart.symbol,
      exchange: meta.exchange || 'Binance',
      marketType: activeMarket,
      timeframes: [activeChart.tf],
      historicalPeriodLabel: activeBars.length
        ? `${new Date(firstTs).toISOString().slice(0, 16).replace('T', ' ')} → ${new Date(lastTs).toISOString().slice(0, 16).replace('T', ' ')} UTC (${activeBars.length} bars)`
        : 'No bars loaded',
      providerIdentity: meta.provider || 'Unknown Provider',
      datasetFingerprint: symEvidence[0]?.datasetFingerprint || `bars_${activeBars.length}_${firstTs}_${lastTs}`,
      dataQualityState: activeDataQuality.qualityState,
      dataQualitySummary: `${QUALITY_STATE_LABELS[activeDataQuality.qualityState]} · ${activeDataQuality.barCount} bars · ${activeDataQuality.missingIntervals} missing intervals`,
      indicators: JSON.parse(JSON.stringify(activeChart.indicators)),
      replaySessionIds: replaySessionIds.slice(0, 20),
      journalTradeIds: journalTradeIds.slice(0, 50),
      regimeSummary: `${REGIME_LABELS[activeRegimeReport.current.primaryRegime]} · ADX=${
        activeRegimeReport.current.metrics.adx != null ? activeRegimeReport.current.metrics.adx.toFixed(1) : 'N/A'
      } · VolPct=${activeRegimeReport.current.metrics.volPercentile != null ? `${activeRegimeReport.current.metrics.volPercentile.toFixed(0)}%` : 'N/A'}`,
      regimePrimaryLabel: activeRegimeReport.current.primaryRegime,
      evidenceIds: symEvidence.slice(0, 25).map((e) => e.id),
      evidenceSnapshotCount: symEvidence.length,
      annotationsSummary: `${activeChart.drawings.length} chart drawing(s) on active pane.`,
      aiAnalysisSummary: 'Draft-only research package; no live executions.',
      conclusions: pkgConclusions.trim() || 'Pending human analyst conclusions.',
      limitations: [...activeRegimeReport.evidenceLimitations, ...activeDataQuality.issues],
      tags: ['batch10', activeChart.tf, activeRegimeReport.current.primaryRegime],
      reproducibilityStatus: activeBars.length > 0 ? 'exact_fingerprint' : 'metadata_only',
      createdAt: now,
      updatedAt: now,
    };
    onReplacePackages([pkg, ...researchPackages], `Created research package "${pkg.title}"`);
    setPkgTitle('');
    setPkgDesc('');
    setPkgConclusions('');
    setSelectedPkgId(pkg.id);
  };

  const renderQualityBadge = (state: DataQualityState) => {
    const c = QUALITY_COLORS[state];
    return (
      <span className="intel-badge" style={{ background: c.bg, color: c.fg, border: 'none' }}>
        {QUALITY_STATE_LABELS[state]}
      </span>
    );
  };

  return (
    /* biome-ignore lint/a11y/noStaticElementInteractions: modal backdrop dismisses dialog when clicking outside panel */
    <div
      role="presentation"
      className="modal-bg"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="intel-modal">
        {/* Header */}
        <div
          style={{
            padding: '16px 20px',
            borderBottom: '1px solid var(--border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 19, fontWeight: 600, color: 'var(--brass-bright)', letterSpacing: '-0.02em' }}>
              ◆ Institutional Intelligence Hub
            </span>
            <span className="mono muted" style={{ fontSize: 12 }}>
              {activeChart.symbol} · {activeMarket.toUpperCase()} · {activeChart.tf}
            </span>
            {renderQualityBadge(activeDataQuality.qualityState)}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button type="button"
              onClick={() => {
                onAskAi(
                  `Audit current ${activeChart.symbol} (${activeChart.tf}) regime (${REGIME_LABELS[activeRegimeReport.current.primaryRegime]}), data quality (${QUALITY_STATE_LABELS[activeDataQuality.qualityState]}), and evidence coverage. Strictly distinguish facts, derived metrics, interpretation, and missing data.`
                );
                onClose();
              }}
              style={{ border: 'none', background: 'rgba(255,255,255,0.05)', color: 'var(--accent-purple)', fontSize: 12.5, fontWeight: 500, padding: '6px 12px' }}
            >
              ✦ Brief AI Agent
            </button>
            {headerDockActions}
            <button type="button" onClick={onClose} style={{ fontSize: 15, padding: '4px 10px' }}>
              ✕
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="intel-tabs">
          {([
            ['regime', 'Regime Intelligence'],
            ['evidence', `Evidence Engine (${evidenceRecords.length})`],
            ['builder', 'AI Chart Builder'],
            ['cross_market', 'Cross-Market'],
            ['packages', `Research Packages (${researchPackages.length})`],
            ['data_quality', 'Data Quality Monitor'],
          ] as Array<[IntelligenceTab, string]>).map(([id, label]) => (
            <button type="button"
              key={id}
              className={`intel-tab ${tab === id ? 'active' : ''}`}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Content Body */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px', minHeight: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* TAB 1: MARKET REGIME INTELLIGENCE */}
          {tab === 'regime' && (
            <>
              <div className="intel-card" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ fontSize: 11, fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-muted)' }}>
                    Causal Active Market Regime (Zero Look-Ahead)
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <span
                      style={{
                        fontSize: 24,
                        fontWeight: 600,
                        letterSpacing: '-0.02em',
                        color: REGIME_COLORS[activeRegimeReport.current.primaryRegime],
                      }}
                    >
                      {REGIME_LABELS[activeRegimeReport.current.primaryRegime]}
                    </span>
                    <span
                      className="intel-badge"
                      style={{
                        background: activeRegimeReport.current.isConfirmed ? 'rgba(52,211,153,0.16)' : 'rgba(251,191,36,0.16)',
                        color: activeRegimeReport.current.isConfirmed ? '#6EE7B7' : '#FDE68A',
                        border: 'none',
                      }}
                    >
                      {activeRegimeReport.current.isConfirmed ? 'Confirmed' : 'Provisional'}
                    </span>
                    {activeRegimeReport.current.secondaryFlags.map((flag) => (
                      <span
                        key={flag}
                        className="intel-badge"
                        style={{
                          background: 'rgba(124,58,237,0.14)',
                          color: 'var(--accent-purple)',
                          border: 'none',
                        }}
                      >
                        {REGIME_LABELS[flag]}
                      </span>
                    ))}
                  </div>
                  <div style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--text-secondary)' }}>
                    {activeRegimeReport.alignmentSummary}
                  </div>
                </div>
                <button type="button"
                  onClick={handleSaveRegimeEvidence}
                  style={{
                    background: 'var(--btn-primary-bg)',
                    border: 'none',
                    color: '#FFFFFF',
                    fontSize: 12.5,
                    fontWeight: 500,
                    padding: '8px 14px',
                  }}
                >
                  Save Snapshot as Evidence
                </button>
              </div>

              {/* Supporting Metrics Grid */}
              <div className="intel-grid-4">
                {[
                  ['EMA20 / EMA50 Spread', fmtPct(activeRegimeReport.current.metrics.emaSpreadPct, 3)],
                  ['ADX (14)', activeRegimeReport.current.metrics.adx != null ? activeRegimeReport.current.metrics.adx.toFixed(1) : 'N/A'],
                  ['RSI (14)', activeRegimeReport.current.metrics.rsi != null ? activeRegimeReport.current.metrics.rsi.toFixed(1) : 'N/A'],
                  ['ATR %', activeRegimeReport.current.metrics.atrPct != null ? `${activeRegimeReport.current.metrics.atrPct.toFixed(2)}%` : 'N/A'],
                  ['Realized Vol %', activeRegimeReport.current.metrics.realizedVolPct != null ? `${activeRegimeReport.current.metrics.realizedVolPct.toFixed(2)}%` : 'N/A'],
                  ['Vol Percentile', activeRegimeReport.current.metrics.volPercentile != null ? `${activeRegimeReport.current.metrics.volPercentile.toFixed(0)}th` : 'N/A'],
                  ['Volume Ratio', activeRegimeReport.current.metrics.volumeRatio != null ? `${activeRegimeReport.current.metrics.volumeRatio.toFixed(2)}×` : 'N/A'],
                  ['Structure Regime', activeRegimeReport.current.metrics.structureRegime],
                ].map(([label, val]) => (
                  <div key={label} className="intel-card" style={{ padding: '12px 16px' }}>
                    <div style={{ fontSize: 11, fontWeight: 500, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      {label}
                    </div>
                    <div className="mono" style={{ fontSize: 17, fontWeight: 600, color: 'var(--text-primary)', marginTop: 4 }}>
                      {val}
                    </div>
                  </div>
                ))}
              </div>

              {/* Visual Regime Timeline Strip */}
              <div className="intel-card">
                <div className="p-title">
                  <span>Historical Regime Timeline ({activeRegimeReport.timeline.length} bars)</span>
                  <span className="muted" style={{ fontSize: 11.5, fontWeight: 400, textTransform: 'none' }}>Strictly causal per-bar classification</span>
                </div>
                <div style={{ display: 'flex', height: 20, borderRadius: 4, overflow: 'hidden', gap: 1, background: 'rgba(255,255,255,0.03)' }}>
                  {activeRegimeReport.timeline.slice(-120).map((pt) => (
                    <div
                      key={pt.timestampMs}
                      title={`${new Date(pt.timestampMs).toISOString().slice(0, 16).replace('T', ' ')} · ${REGIME_LABELS[pt.regime]} · Close ${pt.close}`}
                      style={{ flex: 1, background: REGIME_COLORS[pt.regime], opacity: 0.82 }}
                    />
                  ))}
                </div>
              </div>

              <div className="intel-grid-2">
                {/* Multi-Timeframe Comparison */}
                <div className="intel-card">
                  <div className="p-title"><span>Multi-Timeframe Alignment</span></div>
                  <table className="dt">
                    <thead>
                      <tr>
                        <th>Horizon</th>
                        <th>TF</th>
                        <th>Bars</th>
                        <th>Regime</th>
                        <th className="r">ADX</th>
                        <th>Bias</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeRegimeReport.multiTimeframe.map((m) => (
                        <tr key={m.horizonLabel}>
                          <td>{m.horizonLabel}</td>
                          <td>{m.timeframe}</td>
                          <td>{m.availableBars}</td>
                          <td style={{ color: REGIME_COLORS[m.regime] }}>{REGIME_LABELS[m.regime]}</td>
                          <td className="r">{m.adx != null ? m.adx.toFixed(1) : 'N/A'}</td>
                          <td style={{ textTransform: 'uppercase' }}>{m.trendBias}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* 5-Bar Historical Forward Returns by Regime */}
                <div className="intel-card">
                  <div className="p-title"><span>5-Bar Forward Return Profile (Historical Only)</span></div>
                  <table className="dt">
                    <thead>
                      <tr>
                        <th>Regime</th>
                        <th className="r">Bars</th>
                        <th className="r">Avg 5-Bar</th>
                        <th className="r">Median</th>
                        <th className="r">Win %</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeRegimeReport.historicalPerformance.map((hp) => (
                        <tr key={hp.regime}>
                          <td style={{ color: REGIME_COLORS[hp.regime] }}>{REGIME_LABELS[hp.regime]}</td>
                          <td className="r">{hp.barsObserved}</td>
                          <td className="r">
                            {hp.insufficientData ? (
                              <span className="na-badge">Insufficient data</span>
                            ) : (
                              fmtPct(hp.avgForwardReturnPct)
                            )}
                          </td>
                          <td className="r">{hp.insufficientData ? '—' : fmtPct(hp.medianForwardReturnPct)}</td>
                          <td className="r">
                            {hp.insufficientData || hp.winRatePositivePct == null ? '—' : `${hp.winRatePositivePct.toFixed(0)}%`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Regime Transition Log */}
              <div className="intel-card">
                <div className="p-title"><span>Regime Transition Log ({activeRegimeReport.transitions.length})</span></div>
                <table className="dt">
                  <thead>
                    <tr>
                      <th>Time (UTC)</th>
                      <th>Previous</th>
                      <th>New</th>
                      <th>Status</th>
                      <th>Metrics</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeRegimeReport.transitions.slice(0, 12).map((tr) => (
                      <tr key={tr.id}>
                        <td>{new Date(tr.timestampMs).toISOString().slice(0, 16).replace('T', ' ')}</td>
                        <td style={{ color: REGIME_COLORS[tr.previousRegime] }}>{REGIME_LABELS[tr.previousRegime]}</td>
                        <td style={{ color: REGIME_COLORS[tr.newRegime] }}>{REGIME_LABELS[tr.newRegime]}</td>
                        <td>{tr.isConfirmed ? 'Confirmed' : 'Provisional'}</td>
                        <td className="muted">{tr.metricsSummary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="intel-card" style={{ background: 'rgba(251,191,36,0.05)', boxShadow: 'inset 0 1px 0 rgba(251,191,36,0.22)' }}>
                <div className="p-title"><span>Evidence & Methodology Limitations</span></div>
                <ul style={{ margin: 0, paddingLeft: 18, color: 'var(--text-secondary)', fontSize: 13, lineHeight: 1.55 }}>
                  {activeRegimeReport.evidenceLimitations.map((lim) => (
                    <li key={lim}>{lim}</li>
                  ))}
                </ul>
              </div>
            </>
          )}

          {/* TAB 2: EVIDENCE ENGINE */}
          {tab === 'evidence' && (
            <>
              {(() => {
                const memoryOmittedCount = Math.max(0, evidenceRecords.length - MAX_EVIDENCE_RECORDS);
                const omittedCount = Math.max(evidenceNotice?.omittedCount ?? 0, memoryOmittedCount);
                const nearCap = evidenceRecords.length >= MAX_EVIDENCE_RECORDS - 20;
                if (!evidenceNotice && omittedCount === 0 && !nearCap) return null;
                const isErr = evidenceNotice?.kind === 'error';
                return (
                  <div
                    className="intel-card"
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      boxShadow: isErr ? 'inset 0 1px 0 rgba(251,113,133,0.34)' : 'inset 0 1px 0 rgba(251,191,36,0.32)',
                      background: isErr ? 'rgba(251,113,133,0.09)' : 'rgba(251,191,36,0.09)',
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 240, fontSize: 13, color: isErr ? '#FDA4AF' : '#FDE68A' }}>
                      <div style={{ fontWeight: 600, marginBottom: 4 }}>
                        {isErr
                          ? 'Evidence Browser Storage Error'
                          : omittedCount > 0
                          ? `Browser Storage Limit Reached (${MAX_EVIDENCE_RECORDS} stored · ${omittedCount} older record(s) omitted)`
                          : `Evidence Store Approaching Limit (${evidenceRecords.length}/${MAX_EVIDENCE_RECORDS})`}
                      </div>
                      <div style={{ color: 'var(--text-secondary)', fontSize: 12.5, lineHeight: 1.5 }}>
                        {evidenceNotice?.message
                          ? evidenceNotice.message
                          : `Keeping ${evidenceRecords.length} record(s) active in session memory.`}
                        {omittedCount > 0
                          ? ` All ${evidenceRecords.length} record(s) remain intact in this session's memory — export a full archive before refreshing or trimming.`
                          : ' Export an archive regularly so older research evidence is preserved.'}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button type="button"
                        onClick={() => {
                          downloadTextFile(
                            `mevo_evidence_archive_full_${Date.now()}.json`,
                            exportEvidenceJson(evidenceRecords),
                            'application/json'
                          );
                          onToast(`Exported full archive (${evidenceRecords.length} evidence records)`);
                        }}
                      >
                        Export Full Archive JSON ({evidenceRecords.length})
                      </button>
                      {omittedCount > 0 && onReplaceEvidenceRecords && (
                        <button type="button"
                          onClick={() => {
                            const res = archiveAndPruneEvidenceRecords(evidenceRecords, MAX_EVIDENCE_RECORDS);
                            downloadTextFile(
                              `mevo_evidence_archive_full_${Date.now()}.json`,
                              res.archiveJson,
                              'application/json'
                            );
                            onReplaceEvidenceRecords(res.kept);
                            onToast(
                              `Downloaded full archive of ${evidenceRecords.length} record(s) and trimmed active store to latest ${res.kept.length}.`
                            );
                          }}
                          style={{
                            border: 'none',
                            background: 'rgba(251,191,36,0.16)',
                            color: '#FDE68A',
                            fontWeight: 600,
                          }}
                        >
                          Export Archive &amp; Trim to {MAX_EVIDENCE_RECORDS}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}

              <div className="intel-card" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <input
                  placeholder="Search evidence title, metric, tags..."
                  value={evFilter.search}
                  onChange={(e) => setEvFilter((f) => ({ ...f, search: e.target.value }))}
                  style={{ flex: 1, minWidth: 180 }}
                />
                <input
                  placeholder="Symbol"
                  value={evFilter.symbol}
                  onChange={(e) => setEvFilter((f) => ({ ...f, symbol: e.target.value }))}
                  style={{ width: 95 }}
                />
                <select
                  value={evFilter.category}
                  onChange={(e) => setEvFilter((f) => ({ ...f, category: e.target.value as EvidenceCategory | 'ALL' }))}
                >
                  <option value="ALL">All Categories</option>
                  {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
                <select
                  value={evFilter.provenance}
                  onChange={(e) => setEvFilter((f) => ({ ...f, provenance: e.target.value as EvidenceProvenance | 'ALL' }))}
                >
                  <option value="ALL">All Provenance</option>
                  {Object.entries(PROVENANCE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
                <button type="button"
                  onClick={() => {
                    downloadTextFile(`mevo_evidence_${Date.now()}.json`, exportEvidenceJson(filteredEvidence), 'application/json');
                    onToast(`Exported ${filteredEvidence.length} evidence record(s) as JSON`);
                  }}
                >
                  Export JSON
                </button>
                <button type="button"
                  onClick={() => {
                    downloadTextFile(`mevo_evidence_${Date.now()}.csv`, exportEvidenceCsv(filteredEvidence), 'text/csv');
                    onToast(`Exported ${filteredEvidence.length} evidence record(s) as CSV`);
                  }}
                >
                  Export CSV
                </button>
              </div>

              <div className="intel-grid-2" style={{ alignItems: 'start' }}>
                <div className="intel-card" style={{ maxHeight: 460, overflowY: 'auto' }}>
                  <div className="p-title">
                    <span>Records ({filteredEvidence.length})</span>
                    {compareEvIds.length >= 2 && (
                      <button type="button" onClick={() => setCompareEvIds([])} style={{ fontSize: 11.5 }}>
                        Clear Compare ({compareEvIds.length})
                      </button>
                    )}
                  </div>
                  {filteredEvidence.length === 0 ? (
                    <div className="muted" style={{ padding: '20px 4px', fontSize: 13 }}>
                      No evidence records match current filters. Save snapshots from Regime Intelligence or Cross-Market tabs.
                    </div>
                  ) : (
                    <table className="dt">
                      <thead>
                        <tr>
                          <th style={{ width: 24 }}></th>
                          <th>Title</th>
                          <th>Sym/TF</th>
                          <th>Provenance</th>
                          <th>Quality</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredEvidence.map((rec) => {
                          const checked = compareEvIds.includes(rec.id);
                          return (
                            <tr
                              key={rec.id}
                              className={selectedEvidence?.id === rec.id ? 'sel' : ''}
                              onClick={() => setSelectedEvId(rec.id)}
                              style={{ cursor: 'pointer' }}
                            >
                              <td onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setCompareEvIds((prev) =>
                                      checked ? prev.filter((x) => x !== rec.id) : [...prev, rec.id].slice(-3)
                                    )
                                  }
                                />
                              </td>
                              <td style={{ whiteSpace: 'normal', maxWidth: 180 }}>{rec.title}</td>
                              <td>{rec.symbol} · {rec.timeframe}</td>
                              <td style={{ fontSize: 11 }}>{PROVENANCE_LABELS[rec.provenance]}</td>
                              <td>{renderQualityBadge(rec.qualityState)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>

                <div className="intel-card">
                  {selectedEvidence ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                        <div>
                          <div style={{ fontSize: 16, fontWeight: 600, letterSpacing: '-0.01em' }}>{selectedEvidence.title}</div>
                          <div className="mono muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                            {selectedEvidence.id} · {CATEGORY_LABELS[selectedEvidence.category]} · {PROVENANCE_LABELS[selectedEvidence.provenance]}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button type="button" onClick={() => onJumpToChart(selectedEvidence.symbol, selectedEvidence.timeframe)}>
                            Jump to Chart ↗
                          </button>
                          <button type="button"
                            style={{ color: 'var(--bear)' }}
                            onClick={() => {
                              onDeleteEvidence(selectedEvidence.id);
                              onToast('Deleted evidence record');
                            }}
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                      <div className="kv-grid">
                        <div className="kv"><span>Provider</span><span>{selectedEvidence.provider}</span></div>
                        <div className="kv"><span>Dataset</span><span>{selectedEvidence.sourceDataset}</span></div>
                        <div className="kv"><span>Freshness Lag</span><span>{fmtLag(selectedEvidence.dataFreshnessMs)}</span></div>
                        <div className="kv"><span>Fingerprint</span><span>{selectedEvidence.datasetFingerprint?.slice(0, 14) || 'N/A'}</span></div>
                      </div>
                      <div>
                        <div className="muted" style={{ fontSize: 11, fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Historical Range</div>
                        <div className="mono" style={{ fontSize: 12, marginTop: 2 }}>{selectedEvidence.historicalRangeLabel}</div>
                      </div>
                      <div>
                        <div className="muted" style={{ fontSize: 11, fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Raw Observations</div>
                        <ul style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 13, lineHeight: 1.55, color: 'var(--text-secondary)' }}>
                          {selectedEvidence.rawObservations.map((o) => <li key={o}>{o}</li>)}
                        </ul>
                      </div>
                      <div>
                        <div className="muted" style={{ fontSize: 11, fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Derived Result</div>
                        <div className="mono" style={{ fontSize: 12.5, marginTop: 2, color: 'var(--brass-bright)' }}>{selectedEvidence.derivedResult}</div>
                      </div>
                      <div>
                        <div className="muted" style={{ fontSize: 11, fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Confidence & Limitations</div>
                        <ul style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 12.5, lineHeight: 1.55, color: 'var(--text-muted)' }}>
                          {selectedEvidence.confidenceLimitations.map((l) => <li key={l}>{l}</li>)}
                        </ul>
                      </div>
                    </div>
                  ) : (
                    <div className="muted" style={{ fontSize: 13 }}>Select an evidence record to inspect full provenance details.</div>
                  )}
                </div>
              </div>

              {compareEvIds.length >= 2 && (
                <div className="intel-card">
                  <div className="p-title"><span>Side-by-Side Evidence Comparison ({compareEvIds.length})</span></div>
                  <div className="intel-grid-3">
                    {compareEvIds
                      .map((id) => evidenceRecords.find((r) => r.id === id))
                      .filter(Boolean)
                      .map((rec) => (
                        <div key={rec!.id} style={{ padding: 12, borderRadius: 6, background: 'rgba(255,255,255,0.03)', border: 'none', boxShadow: 'var(--glass-specular-soft)' }}>
                          <div style={{ fontWeight: 600, fontSize: 13.5 }}>{rec!.title}</div>
                          <div className="mono muted" style={{ fontSize: 11, margin: '4px 0 8px' }}>
                            {rec!.symbol} · {rec!.timeframe} · {rec!.provider}
                          </div>
                          <div style={{ fontSize: 12.5, color: 'var(--brass-bright)' }}>{rec!.derivedResult}</div>
                          <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>{rec!.historicalRangeLabel}</div>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </>
          )}

          {/* TAB 3: AI CHART BUILDER */}
          {tab === 'builder' && (
            <>
              <div className="intel-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    value={builderPrompt}
                    onChange={(e) => setBuilderPrompt(e.target.value)}
                    placeholder="Describe an indicator or strategy draft (e.g., 20/50 EMA crossover, RSI divergence study)..."
                    style={{ flex: 1, fontSize: 13, padding: '8px 12px' }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleGenerateDraft();
                    }}
                  />
                  <button type="button"
                    onClick={() => handleGenerateDraft()}
                    style={{
                      background: 'var(--btn-primary-bg)',
                      border: 'none',
                      color: '#FFFFFF',
                      fontSize: 12.5,
                      fontWeight: 500,
                      padding: '0 16px',
                    }}
                  >
                    Generate Draft
                  </button>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {BUILDER_EXAMPLES.map((ex) => (
                    <button type="button"
                      key={ex}
                      onClick={() => {
                        setBuilderPrompt(ex);
                        handleGenerateDraft(ex);
                      }}
                      style={{ border: 'none', fontSize: 12 }}
                    >
                      {ex}
                    </button>
                  ))}
                </div>
              </div>

              {activeDraft && (
                <div className="intel-grid-2" style={{ alignItems: 'start' }}>
                  {/* Structured Spec & Safety Audit */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div className="intel-card">
                      <div className="p-title">
                        <span>{activeDraft.spec.title} (Rev {activeDraft.revision})</span>
                        <span
                          className="intel-badge"
                          style={{
                            background: activeDraft.isValid ? 'rgba(52,211,153,0.16)' : 'rgba(251,113,133,0.16)',
                            color: activeDraft.isValid ? '#6EE7B7' : '#FDA4AF',
                            border: 'none',
                          }}
                        >
                          {activeDraft.isValid ? 'Compiler Pass' : 'Compiler Errors'}
                        </span>
                      </div>
                      <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 10 }}>
                        Prompt: “{activeDraft.spec.prompt}”
                      </div>
                      <div className="kv-grid" style={{ marginBottom: 10 }}>
                        {activeDraft.spec.requiredInputs.map((inp) => (
                          <div key={inp.name} className="kv">
                            <span>{inp.name} ({inp.type})</span>
                            <span>{String(inp.defaultValue)}</span>
                          </div>
                        ))}
                      </div>
                      {activeDraft.spec.entryExitConditions && (
                        <div style={{ fontSize: 12.5, lineHeight: 1.5, padding: 12, borderRadius: 6, background: 'rgba(124,58,237,0.1)', border: 'none', boxShadow: 'inset 0 1px 0 rgba(167,139,250,0.22)' }}>
                          <div><strong>Entry:</strong> {activeDraft.spec.entryExitConditions.entry}</div>
                          <div><strong>Exit:</strong> {activeDraft.spec.entryExitConditions.exit}</div>
                          <div className="muted" style={{ marginTop: 4 }}>{activeDraft.spec.entryExitConditions.riskNote}</div>
                        </div>
                      )}
                    </div>

                    <div className="intel-card">
                      <div className="p-title">
                        <span>Real Compiler & Repaint Safety Audit</span>
                        <span className="mono" style={{ fontSize: 11.5, color: 'var(--accent-purple)' }}>
                          {activeDraft.repaintAudit.rating}
                        </span>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {activeDraft.safetyChecks.map((sc) => (
                          <div
                            key={sc.check}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'flex-start',
                              gap: 12,
                              padding: '8px 12px',
                              borderRadius: 6,
                              background: 'rgba(255,255,255,0.03)',
                              border: 'none',
                              boxShadow: 'var(--glass-specular-soft)',
                            }}
                          >
                            <div>
                              <div style={{ fontSize: 13, fontWeight: 500 }}>{sc.check}</div>
                              <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>{sc.detail}</div>
                            </div>
                            <span
                              className="intel-badge"
                              style={{
                                background:
                                  sc.status === 'pass'
                                    ? 'rgba(52,211,153,0.14)'
                                    : sc.status === 'fail'
                                      ? 'rgba(251,113,133,0.14)'
                                      : 'rgba(251,191,36,0.14)',
                                color: sc.status === 'pass' ? '#6EE7B7' : sc.status === 'fail' ? '#FDA4AF' : '#FDE68A',
                              }}
                            >
                              {sc.status}
                            </span>
                          </div>
                        ))}
                      </div>
                      {activeDraft.diagnostics.length > 0 && (
                        <div style={{ marginTop: 10 }}>
                          <div className="muted" style={{ fontSize: 11, fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Diagnostics</div>
                          {activeDraft.diagnostics.map((d) => (
                            <div key={`${d.severity}_${d.line}_${d.message}`} className="mono" style={{ fontSize: 12, marginTop: 4, color: d.severity === 'error' ? 'var(--bear)' : 'var(--warn)' }}>
                              L{d.line}: [{d.severity}] {d.message}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Editable MEVO Script + Human Approval Gate */}
                  <div className="intel-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div className="p-title">
                      <span>Generated MEVO Script (Human Approval Required)</span>
                      <button type="button" onClick={handleRecompileDraft} style={{ border: 'none', background: 'rgba(255,255,255,0.05)', color: 'var(--brass-bright)' }}>
                        Re-Compile & Audit
                      </button>
                    </div>
                    <textarea
                      value={editableScript}
                      onChange={(e) => setEditableScript(e.target.value)}
                      rows={15}
                      className="mono"
                      style={{ width: '100%', fontSize: 12.5, lineHeight: 1.55, padding: 12 }}
                    />
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      Scripts never activate silently and never execute live trades. Explicit human approval is required below.
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      <button type="button"
                        disabled={!activeDraft.isValid || !activeDraft.spec.supportedNativeIndicator}
                        onClick={() => {
                          const cfg = buildApprovedIndicatorConfig(activeDraft);
                          if (!cfg) return;
                          onAddApprovedIndicator(cfg, activeDraft.spec.title);
                        }}
                        style={{
                          opacity: activeDraft.isValid && activeDraft.spec.supportedNativeIndicator ? 1 : 0.45,
                          background: 'var(--btn-primary-bg)',
                          border: 'none',
                          color: '#FFFFFF',
                          fontWeight: 500,
                        }}
                      >
                        Approve & Add Indicator to Chart
                      </button>
                      <button type="button"
                        onClick={() => {
                          onOpenScriptStudio(editableScript);
                          onClose();
                        }}
                        style={{ border: 'none', background: 'rgba(52,211,153,0.14)', color: '#6EE7B7' }}
                      >
                        Open in Script Studio ↗
                      </button>
                      <button type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(editableScript);
                          onToast('Copied MEVO Script to clipboard');
                        }}
                      >
                        Copy Code
                      </button>
                    </div>

                    {builderDrafts.length > 1 && (
                      <div style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                        <div className="muted" style={{ fontSize: 11, fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6 }}>
                          Revision History ({builderDrafts.length})
                        </div>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {builderDrafts.map((d, idx) => (
                            <button type="button"
                              key={`${d.id}_rev_${d.revision}`}
                              className={idx === activeDraftIdx ? 'active' : ''}
                              onClick={() => {
                                setActiveDraftIdx(idx);
                                setEditableScript(d.scriptSource);
                              }}
                              style={{ fontSize: 11.5 }}
                            >
                              Rev {d.revision} · {d.isValid ? 'OK' : 'ERR'}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}

          {/* TAB 4: CROSS-MARKET INTELLIGENCE */}
          {tab === 'cross_market' && crossMarketReport && (
            <>
              <div className="intel-card" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: 600, fontSize: 14 }}>Aligned Symbols: {crossMarketReport.symbolsAnalyzed.length}</span>
                  <span className="muted mono" style={{ fontSize: 12 }}>
                    TF={crossMarketReport.timeframe} · Missing={crossMarketReport.missingSymbols.length}
                  </span>
                  <label style={{ fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    Lookback
                    <select value={cmLookback} onChange={(e) => setCmLookback(Number(e.target.value))}>
                      <option value={80}>80 bars</option>
                      <option value={160}>160 bars</option>
                      <option value={300}>300 bars</option>
                    </select>
                  </label>
                  <label style={{ fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    Rolling
                    <select value={cmWindow} onChange={(e) => setCmWindow(Number(e.target.value))}>
                      <option value={15}>15 bars</option>
                      <option value={30}>30 bars</option>
                      <option value={50}>50 bars</option>
                    </select>
                  </label>
                </div>
                <button type="button"
                  onClick={handleSaveCrossMarketEvidence}
                  style={{
                    background: 'var(--btn-primary-bg)',
                    border: 'none',
                    color: '#FFFFFF',
                    fontWeight: 500,
                  }}
                >
                  Save Cross-Market Evidence
                </button>
              </div>

              {/* Breadth Bar */}
              <div className="intel-card">
                <div className="p-title">
                  <span>Session Breadth (Advancing vs Declining)</span>
                  <span className="mono">
                    {crossMarketReport.breadthAdvancePct != null ? `${crossMarketReport.breadthAdvancePct.toFixed(1)}% Advancing` : 'N/A'}
                  </span>
                </div>
                <div style={{ display: 'flex', height: 10, borderRadius: 99, overflow: 'hidden', background: 'rgba(251,113,133,0.28)' }}>
                  <div
                    style={{
                      width: `${crossMarketReport.breadthAdvancePct ?? 0}%`,
                      background: 'linear-gradient(90deg, #10B981, #34D399)',
                    }}
                  />
                </div>
                <div className="muted mono" style={{ fontSize: 12, marginTop: 6 }}>
                  Advancing: {crossMarketReport.breadthAdvancing} · Declining: {crossMarketReport.breadthDeclining}
                </div>
              </div>

              <div className="intel-grid-2">
                {/* Correlation Matrix Heatmap */}
                <div className="intel-card" style={{ overflowX: 'auto' }}>
                  <div className="p-title"><span>Return Correlation Matrix (Exact Timestamp Inner-Join)</span></div>
                  <table className="dt">
                    <thead>
                      <tr>
                        <th>Sym</th>
                        {crossMarketReport.symbolsAnalyzed.map((s) => (
                          <th key={s} className="r">{s.replace('USDT', '')}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {crossMarketReport.symbolsAnalyzed.map((rowSym) => (
                        <tr key={rowSym}>
                          <td style={{ fontWeight: 700 }}>{rowSym.replace('USDT', '')}</td>
                          {crossMarketReport.symbolsAnalyzed.map((colSym) => {
                            const r = crossMarketReport.matrix[rowSym]?.[colSym] ?? null;
                            const bg =
                              r == null
                                ? 'transparent'
                                : r >= 0
                                  ? `rgba(52,211,153,${Math.min(0.45, Math.abs(r) * 0.45)})`
                                  : `rgba(251,113,133,${Math.min(0.45, Math.abs(r) * 0.45)})`;
                            return (
                              <td key={colSym} className="r" style={{ background: bg }}>
                                {r == null ? 'N/A' : r.toFixed(2)}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Rolling Correlation Inline SVG */}
                <div className="intel-card">
                  <div className="p-title">
                    <span>Rolling Correlation Curve</span>
                    <span className="mono muted">{crossMarketReport.rollingPairLabel || 'Insufficient pairs'}</span>
                  </div>
                  {crossMarketReport.rollingSeries.length >= 2 ? (
                    <svg viewBox="0 0 400 130" style={{ width: '100%', height: 130, display: 'block' }}>
                      <title>Rolling correlation curve</title>
                      <line x1="0" y1="65" x2="400" y2="65" stroke="rgba(255,255,255,0.12)" strokeDasharray="3 3" />
                      <polyline
                        fill="none"
                        stroke="#A78BFA"
                        strokeWidth="2"
                        points={crossMarketReport.rollingSeries
                          .map((pt, i, arr) => {
                            const x = (i / Math.max(1, arr.length - 1)) * 390 + 5;
                            const y = 65 - pt.correlation * 54;
                            return `${x.toFixed(1)},${y.toFixed(1)}`;
                          })
                          .join(' ')}
                      />
                    </svg>
                  ) : (
                    <div className="muted" style={{ padding: '24px 0', fontSize: 13 }}>
                      Load additional symbols in the same market/timeframe to plot rolling correlation.
                    </div>
                  )}
                </div>
              </div>

              <div className="intel-grid-2">
                <div className="intel-card">
                  <div className="p-title"><span>Relative Strength & Volatility Ranking</span></div>
                  <table className="dt">
                    <thead>
                      <tr>
                        <th>Symbol</th>
                        <th className="r">Return</th>
                        <th className="r">Vol</th>
                        <th className="r">Rel/Base</th>
                        <th className="r">Bars</th>
                      </tr>
                    </thead>
                    <tbody>
                      {crossMarketReport.relativeStrength.map((rs) => (
                        <tr key={rs.symbol}>
                          <td>{rs.symbol}</td>
                          <td className="r">{fmtPct(rs.returnPct)}</td>
                          <td className="r">{rs.realizedVolPct != null ? `${rs.realizedVolPct.toFixed(2)}%` : 'N/A'}</td>
                          <td className="r">{fmtPct(rs.relativeToBasePct)}</td>
                          <td className="r">{rs.observations}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="intel-card">
                  <div className="p-title"><span>Lead / Lag Explorer (-3..+3 bars)</span></div>
                  <table className="dt">
                    <thead>
                      <tr>
                        <th>Leader</th>
                        <th>Follower</th>
                        <th className="r">Lag</th>
                        <th className="r">r</th>
                        <th className="r">N</th>
                      </tr>
                    </thead>
                    <tbody>
                      {crossMarketReport.leadLag.length === 0 ? (
                        <tr><td colSpan={5} className="muted">Not enough aligned peer series.</td></tr>
                      ) : (
                        crossMarketReport.leadLag.map((ll) => (
                          <tr key={`${ll.leaderSymbol}_${ll.followerSymbol}`}>
                            <td>{ll.leaderSymbol}</td>
                            <td>{ll.followerSymbol}</td>
                            <td className="r">{ll.bestLagBars >= 0 ? `+${ll.bestLagBars}` : ll.bestLagBars}</td>
                            <td className="r">{ll.correlationAtLag != null ? ll.correlationAtLag.toFixed(2) : 'N/A'}</td>
                            <td className="r">{ll.alignedObservations}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="intel-card">
                <div className="p-title"><span>Alignment & Sample-Size Disclosures</span></div>
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                  {crossMarketReport.disclosures.map((d) => <li key={d}>{d}</li>)}
                </ul>
              </div>
            </>
          )}

          {/* TAB 5: REPRODUCIBLE RESEARCH PACKAGES */}
          {tab === 'packages' && (
            <>
              <div className="intel-card" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr auto', gap: 8, alignItems: 'center' }}>
                <input
                  placeholder="Package title..."
                  value={pkgTitle}
                  onChange={(e) => setPkgTitle(e.target.value)}
                />
                <input
                  placeholder="Brief description..."
                  value={pkgDesc}
                  onChange={(e) => setPkgDesc(e.target.value)}
                />
                <input
                  placeholder="Analyst conclusions (draft)..."
                  value={pkgConclusions}
                  onChange={(e) => setPkgConclusions(e.target.value)}
                />
                <button type="button"
                  onClick={handleCreatePackage}
                  style={{
                    background: 'var(--btn-primary-bg)',
                    border: 'none',
                    color: '#FFFFFF',
                    fontWeight: 500,
                    padding: '8px 14px',
                  }}
                >
                  + Snapshot Package
                </button>
              </div>

              <div className="intel-card" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                  <input
                    placeholder="Search packages..."
                    value={pkgSearch}
                    onChange={(e) => setPkgSearch(e.target.value)}
                    style={{ width: 220 }}
                  />
                  <label style={{ fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
                    Show Archived
                  </label>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button"
                    onClick={() => {
                      downloadTextFile(`mevo_research_packages_${Date.now()}.json`, exportResearchPackageJson(researchPackages), 'application/json');
                      onToast(`Exported ${researchPackages.length} package(s)`);
                    }}
                  >
                    Export JSON
                  </button>
                  <button type="button" onClick={() => importInputRef.current?.click()}>Import JSON</button>
                  <input
                    ref={importInputRef}
                    type="file"
                    accept=".json"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      const reader = new FileReader();
                      reader.onload = () => {
                        const res = importResearchPackagesJson(researchPackages, String(reader.result || ''));
                        if (res.error) {
                          setPkgImportFeedback({
                            kind: 'error',
                            summary: res.error,
                            details: res.validationErrors?.slice(0, 5) || [],
                          });
                          onToast(`Import error: ${res.error}`);
                        } else {
                          const msg = `Imported ${res.imported} package(s), skipped ${res.skipped}`;
                          setPkgImportFeedback(
                            res.skipped > 0
                              ? {
                                  kind: 'warning',
                                  summary: msg,
                                  details: res.validationErrors?.slice(0, 5) || [],
                                }
                              : { kind: 'info', summary: msg, details: [] }
                          );
                          onReplacePackages(res.packages, msg);
                        }
                      };
                      reader.readAsText(f);
                      e.target.value = '';
                    }}
                  />
                </div>
              </div>

              {packageNotice && (
                <div
                  className="intel-card"
                    style={{
                      boxShadow:
                        packageNotice.kind === 'error'
                          ? 'inset 0 1px 0 rgba(251,113,133,0.38)'
                          : 'inset 0 1px 0 rgba(251,191,36,0.35)',
                      background:
                        packageNotice.kind === 'error'
                          ? 'rgba(251,113,133,0.09)'
                          : 'rgba(251,191,36,0.08)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                      fontSize: 12.5,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <strong style={{ color: packageNotice.kind === 'error' ? '#FDA4AF' : '#FDE68A' }}>
                        {packageNotice.message}
                      </strong>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        {packageNotice.rawStorageJson && (
                          <button
                            type="button"
                            onClick={() => {
                              downloadTextFile(
                                'mevo_research_packages_raw_backup.json',
                                packageNotice.rawStorageJson!,
                                'application/json'
                              );
                              onToast('Downloaded raw stored research packages backup');
                            }}
                            style={{ fontSize: 11.5 }}
                          >
                            Export Raw Stored JSON
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (packageNotice.rawStorageJson) {
                              downloadTextFile(
                                'mevo_research_packages_raw_backup.json',
                                packageNotice.rawStorageJson,
                                'application/json'
                              );
                            }
                            onReplacePackages(
                              researchPackages,
                              'Cleaned malformed research package entries from browser storage',
                              { cleanMalformedStorage: true }
                            );
                          }}
                          style={{
                            fontSize: 11.5,
                            border: 'none',
                            background: 'rgba(251,191,36,0.16)',
                            color: '#FDE68A',
                          }}
                        >
                          Export Backup &amp; Clean Storage
                        </button>
                      </div>
                    </div>
                    {packageNotice.details.length > 0 && (
                      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, lineHeight: 1.5, color: 'var(--text-secondary)' }}>
                        {packageNotice.details.slice(0, 6).map((d) => (
                          <li key={d}>{d}</li>
                        ))}
                        {packageNotice.details.length > 6 && (
                          <li>…and {packageNotice.details.length - 6} more validation issue(s)</li>
                        )}
                      </ul>
                    )}
                  </div>
                )}

                {pkgImportFeedback && (
                  <div
                    className="intel-card"
                    style={{
                      boxShadow:
                        pkgImportFeedback.kind === 'error'
                          ? 'inset 0 1px 0 rgba(251,113,133,0.34)'
                          : pkgImportFeedback.kind === 'warning'
                          ? 'inset 0 1px 0 rgba(251,191,36,0.32)'
                          : 'inset 0 1px 0 rgba(52,211,153,0.28)',
                      background:
                        pkgImportFeedback.kind === 'error'
                          ? 'rgba(251,113,133,0.08)'
                          : pkgImportFeedback.kind === 'warning'
                          ? 'rgba(251,191,36,0.08)'
                          : 'rgba(52,211,153,0.06)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      fontSize: 12.5,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <strong
                        style={{
                          color:
                            pkgImportFeedback.kind === 'error'
                              ? '#FDA4AF'
                              : pkgImportFeedback.kind === 'warning'
                              ? '#FDE68A'
                              : '#6EE7B7',
                        }}
                      >
                        {pkgImportFeedback.summary}
                      </strong>
                      <button type="button" onClick={() => setPkgImportFeedback(null)} style={{ fontSize: 11.5 }}>
                        Dismiss
                      </button>
                    </div>
                    {pkgImportFeedback.details.length > 0 && (
                      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, lineHeight: 1.5, color: 'var(--text-secondary)' }}>
                        {pkgImportFeedback.details.map((d) => (
                          <li key={d}>{d}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                <div className="intel-grid-2" style={{ alignItems: 'start' }}>
                  <div className="intel-card" style={{ maxHeight: 420, overflowY: 'auto' }}>
                    <div className="p-title"><span>Saved Packages ({filteredPackages.length})</span></div>
                    {filteredPackages.length === 0 ? (
                      <div className="muted" style={{ fontSize: 13, padding: '16px 2px' }}>
                        No research packages yet. Capture your active chart, regime, evidence, and quality snapshot above.
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {filteredPackages.map((pkg) => {
                          const isSel = selectedPackage?.id === pkg.id;
                          const isCmp = comparePkgIds.includes(pkg.id);
                          return (
                            /* biome-ignore lint/a11y/useSemanticElements: package card contains nested compare checkbox and inline rename input */
                            <div
                              key={pkg.id}
                              role="button"
                              tabIndex={0}
                              onClick={() => setSelectedPkgId(pkg.id)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setSelectedPkgId(pkg.id);
                                }
                              }}
                              style={{
                                padding: '10px 12px',
                                borderRadius: 6,
                                cursor: 'pointer',
                                background: isSel ? 'var(--accent-purple-soft)' : 'rgba(255,255,255,0.03)',
                                border: 'none',
                                boxShadow: isSel ? 'inset 0 1px 0 rgba(167,139,250,0.42)' : 'var(--glass-specular-soft)',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 4,
                              }}
                            >
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                  <input
                                    type="checkbox"
                                    checked={isCmp}
                                    onClick={(e) => e.stopPropagation()}
                                    onChange={() =>
                                      setComparePkgIds((prev) =>
                                        isCmp ? prev.filter((x) => x !== pkg.id) : [...prev, pkg.id].slice(-2)
                                      )
                                    }
                                  />
                                  {editingPkgId === pkg.id ? (
                                    <input
                                      value={editPkgTitle}
                                      ref={(el) => {
                                        if (el && document.activeElement !== el) el.focus();
                                      }}
                                      onClick={(e) => e.stopPropagation()}
                                      onChange={(e) => setEditPkgTitle(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          onReplacePackages(
                                            researchPackages.map((x) =>
                                              x.id === pkg.id ? { ...x, title: editPkgTitle.trim() || x.title, updatedAt: new Date().toISOString() } : x
                                            ),
                                            'Renamed package'
                                          );
                                          setEditingPkgId(null);
                                        }
                                      }}
                                    />
                                  ) : (
                                    <strong style={{ fontSize: 13.5, fontWeight: 600 }}>{pkg.title}</strong>
                                  )}
                                </div>
                                <span className="intel-badge" style={{ background: 'rgba(124,58,237,0.14)', color: 'var(--accent-purple)' }}>
                                  {pkg.status}
                                </span>
                              </div>
                              <div className="mono muted" style={{ fontSize: 11.5 }}>
                                {pkg.symbol} · {pkg.timeframes.join(',')} · {pkg.regimeSummary}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="intel-card">
                    {selectedPackage ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                          <div>
                            <div style={{ fontSize: 16, fontWeight: 600, letterSpacing: '-0.01em' }}>{selectedPackage.title}</div>
                            <div className="mono muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                              {selectedPackage.id} · Fingerprint: {selectedPackage.datasetFingerprint.slice(0, 18)}
                            </div>
                          </div>
                          {renderQualityBadge(selectedPackage.dataQualityState)}
                        </div>
                        <div style={{ fontSize: 13, lineHeight: 1.55, color: 'var(--text-secondary)' }}>{selectedPackage.description}</div>
                        <div className="kv-grid">
                          <div className="kv"><span>Market</span><span>{selectedPackage.exchange} ({selectedPackage.marketType})</span></div>
                          <div className="kv"><span>Evidence Links</span><span>{selectedPackage.evidenceSnapshotCount}</span></div>
                          <div className="kv"><span>Replay Links</span><span>{selectedPackage.replaySessionIds.length}</span></div>
                          <div className="kv"><span>Journal Links</span><span>{selectedPackage.journalTradeIds.length}</span></div>
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                          <button type="button"
                            onClick={() => {
                              setEditingPkgId(selectedPackage.id);
                              setEditPkgTitle(selectedPackage.title);
                            }}
                          >
                            Rename
                          </button>
                          <button type="button"
                            onClick={() => {
                              const dup = duplicateResearchPackage(selectedPackage);
                              onReplacePackages([dup, ...researchPackages], 'Duplicated research package');
                            }}
                          >
                            Duplicate
                          </button>
                          <button type="button"
                            onClick={() => {
                              const nextStatus = selectedPackage.status === 'active' ? 'archived' : 'active';
                              onReplacePackages(
                                researchPackages.map((p) => (p.id === selectedPackage.id ? { ...p, status: nextStatus } : p)),
                                nextStatus === 'archived' ? 'Archived package' : 'Restored package'
                              );
                            }}
                          >
                            {selectedPackage.status === 'active' ? 'Archive' : 'Unarchive'}
                          </button>
                          <button type="button"
                            onClick={() =>
                              setMarkdownPreviewId((prev) => (prev === selectedPackage.id ? null : selectedPackage.id))
                            }
                          >
                            {markdownPreviewId === selectedPackage.id ? 'Hide Markdown' : 'Markdown Report'}
                          </button>
                          <button type="button"
                            onClick={() => {
                              const md = formatResearchPackageMarkdown(selectedPackage);
                              downloadTextFile(`${selectedPackage.id}.md`, md, 'text/markdown');
                              onToast('Downloaded Markdown report');
                            }}
                          >
                            Download .md
                          </button>
                          {confirmDeletePkgId === selectedPackage.id ? (
                            <button type="button"
                              style={{ background: 'rgba(251,113,133,0.22)', color: '#FDA4AF', border: 'none' }}
                              onClick={() => {
                                onReplacePackages(
                                  researchPackages.filter((p) => p.id !== selectedPackage.id),
                                  'Deleted research package'
                                );
                                setConfirmDeletePkgId(null);
                              }}
                            >
                              Confirm Delete
                            </button>
                          ) : (
                            <button type="button" style={{ color: 'var(--bear)' }} onClick={() => setConfirmDeletePkgId(selectedPackage.id)}>
                              Delete
                            </button>
                          )}
                        </div>
                        {markdownPreviewId === selectedPackage.id && (
                          <pre
                            className="mono"
                            style={{
                              margin: 0,
                              padding: 12,
                              maxHeight: 240,
                              overflow: 'auto',
                              background: 'rgba(0,0,0,0.4)',
                              border: 'none',
                              boxShadow: 'var(--glass-specular-soft)',
                              borderRadius: 6,
                              fontSize: 12,
                              lineHeight: 1.55,
                              whiteSpace: 'pre-wrap',
                            }}
                          >
                            {formatResearchPackageMarkdown(selectedPackage)}
                          </pre>
                        )}
                      </div>
                    ) : (
                      <div className="muted" style={{ fontSize: 13 }}>Select a package to inspect, compare, or export.</div>
                    )}
                  </div>
                </div>

                {comparePkgIds.length === 2 && (
                  <div className="intel-card">
                    <div className="p-title"><span>Package Comparison</span></div>
                    <div className="intel-grid-2">
                      {comparePkgIds
                        .map((id) => researchPackages.find((p) => p.id === id))
                        .filter(Boolean)
                        .map((p) => (
                          <div key={p!.id} style={{ padding: 12, borderRadius: 6, background: 'rgba(255,255,255,0.03)', border: 'none', boxShadow: 'var(--glass-specular-soft)' }}>
                            <div style={{ fontWeight: 600, fontSize: 13.5 }}>{p!.title}</div>
                            <div className="mono muted" style={{ fontSize: 11.5 }}>{p!.symbol} · {p!.timeframes.join(',')}</div>
                            <div style={{ fontSize: 12.5, marginTop: 6 }}>{p!.regimeSummary}</div>
                            <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>{p!.dataQualitySummary}</div>
                          </div>
                        ))}
                    </div>
                  </div>
                )}
              </>
            )}

            {/* TAB 6: DATA QUALITY & COVERAGE MONITOR */}
            {tab === 'data_quality' && (
              <>
                <div className="intel-card" style={{ overflowX: 'auto' }}>
                  <div className="p-title">
                    <span>Feed Integrity & Coverage Audit ({dataQualityReports.length} series)</span>
                    <span className="muted" style={{ fontSize: 11.5, fontWeight: 400, textTransform: 'none' }}>
                      8-state strict grading — never marks rows verified without passing integrity checks
                    </span>
                  </div>
                  <table className="dt">
                    <thead>
                      <tr>
                        <th>Symbol</th>
                        <th>TF</th>
                        <th>Provider</th>
                        <th>Quality</th>
                        <th className="r">Bars</th>
                        <th className="r">Freshness</th>
                        <th className="r">Gaps</th>
                        <th className="r">Dup</th>
                        <th className="r">Bad OHLC</th>
                        <th className="r">Vol Anom</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dataQualityReports.map((dq) => (
                        <tr key={`${dq.symbol}_${dq.timeframe}`}>
                          <td style={{ fontWeight: 600 }}>{dq.symbol}</td>
                          <td>{dq.timeframe}</td>
                          <td style={{ fontSize: 11.5 }}>{dq.provider}</td>
                          <td>{renderQualityBadge(dq.qualityState)}</td>
                          <td className="r">{dq.barCount}</td>
                          <td className="r">{fmtLag(dq.freshnessLagMs)}</td>
                          <td className="r" style={{ color: dq.missingIntervals > 0 ? 'var(--warn)' : undefined }}>{dq.missingIntervals}</td>
                          <td className="r" style={{ color: dq.duplicateTimestamps > 0 ? 'var(--bear)' : undefined }}>{dq.duplicateTimestamps}</td>
                          <td className="r" style={{ color: dq.invalidOhlcBars > 0 ? 'var(--bear)' : undefined }}>{dq.invalidOhlcBars}</td>
                          <td className="r">{dq.volumeAnomalyBars}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="intel-grid-2">
                  <div className="intel-card">
                    <div className="p-title"><span>Active Symbol Issues ({activeDataQuality.issues.length})</span></div>
                    {activeDataQuality.issues.length === 0 ? (
                      <div style={{ color: 'var(--bull)', fontSize: 13 }}>No data integrity issues flagged on {activeChart.symbol}.</div>
                    ) : (
                      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: 'var(--warn)', lineHeight: 1.55 }}>
                        {activeDataQuality.issues.map((iss) => <li key={iss}>{iss}</li>)}
                      </ul>
                    )}
                  </div>
                  <div className="intel-card">
                    <div className="p-title"><span>Passed Integrity Checks ({activeDataQuality.verifiedChecksPassed.length})</span></div>
                    <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: 'var(--bull)', lineHeight: 1.55 }}>
                      {activeDataQuality.verifiedChecksPassed.map((chk) => <li key={chk}>{chk}</li>)}
                    </ul>
                  </div>
                </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
