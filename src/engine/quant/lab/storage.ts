/**
 * MEVO Charts — Quant Research Lab Storage, Reproducible Run History & AI Bridge
 *
 * Persists user strategies and immutable reproducible ResearchRunRecord entries
 * safely in localStorage with versioned keys and export helpers (JSON / CSV).
 * Editing a strategy increments its version without overwriting past run records.
 */

import type { Bar } from '../../../types/mevo';
import { PRESET_STRATEGIES, validateStrategyDefinition } from './presets';
import type {
  BacktestDatasetInfo,
  ComparisonCompatibilityReport,
  PerformanceReport,
  PortfolioReport,
  ResearchRunRecord,
  StrategyComparisonItem,
  StrategyDefinition,
} from './types';

export const QUANT_STRATEGIES_KEY = 'mevo_quant_strategies_v1';
export const QUANT_RUNS_KEY = 'mevo_quant_runs_v1';

/** In-memory store keeping FULL uncompacted archives for the active session. */
const fullArchiveCache = new Map<string, ResearchRunRecord>();

/**
 * Deterministic 64-bit FNV-1a hex fingerprint derived from actual OHLCV data
 * and source provenance metadata (never random).
 */
export function computeDatasetFingerprint(bars: Bar[], info: Partial<BacktestDatasetInfo>): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const feed = (str: string) => {
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= c + i;
      h2 = Math.imul(h2, 0x85ebca6b);
    }
  };
  feed(`${info.providerId || info.provider || 'unknown'}|${info.marketType || 'unknown'}|${info.symbol || 'UNKNOWN'}|${info.timeframe || 'unknown'}|${info.sourceKind || 'unknown'}|${bars.length}`);
  if (bars.length > 0) {
    const stride = Math.max(1, Math.floor(bars.length / 24));
    for (let i = 0; i < bars.length; i += stride) {
      const b = bars[i];
      feed(`|${b.t}:${b.o.toFixed(6)}:${b.h.toFixed(6)}:${b.l.toFixed(6)}:${b.c.toFixed(6)}:${b.v.toFixed(4)}`);
    }
    const last = bars[bars.length - 1];
    feed(`|L:${last.t}:${last.o.toFixed(6)}:${last.c.toFixed(6)}:${last.v.toFixed(4)}`);
  }
  return `ds_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function safeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    return null;
  }
  return null;
}

function deepClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export function loadStrategies(): StrategyDefinition[] {
  const store = safeStorage();
  if (!store) return deepClone(PRESET_STRATEGIES);
  try {
    const raw = store.getItem(QUANT_STRATEGIES_KEY);
    let list: StrategyDefinition[] = [];
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        list = parsed.filter((s) => validateStrategyDefinition(s).valid);
      }
    }
    const existingIds = new Set(list.map((s) => s.id));
    for (const preset of PRESET_STRATEGIES) {
      if (!existingIds.has(preset.id)) list.push(deepClone(preset));
    }
    return list;
  } catch {
    return deepClone(PRESET_STRATEGIES);
  }
}

export function saveStrategies(list: StrategyDefinition[]): { ok: boolean; error?: string } {
  const store = safeStorage();
  if (!store) return { ok: false, error: 'localStorage unavailable' };
  try {
    store.setItem(QUANT_STRATEGIES_KEY, JSON.stringify(list));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Storage quota exceeded' };
  }
}

export function upsertStrategy(list: StrategyDefinition[], strat: StrategyDefinition): StrategyDefinition[] {
  const now = new Date().toISOString();
  const idx = list.findIndex((s) => s.id === strat.id);
  if (idx < 0) {
    const fresh: StrategyDefinition = { ...deepClone(strat), version: strat.version || 1, createdAt: now, updatedAt: now };
    return [fresh, ...list];
  }
  const existing = list[idx];
  const updated: StrategyDefinition = {
    ...deepClone(strat),
    version: (existing.version || 1) + 1,
    isPreset: false,
    updatedAt: now,
  };
  const next = list.slice();
  next[idx] = updated;
  return next;
}

export function duplicateStrategy(strat: StrategyDefinition): StrategyDefinition {
  const now = new Date().toISOString();
  return {
    ...deepClone(strat),
    id: `strat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: `${strat.name} Copy`,
    version: 1,
    isPreset: false,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Compacts large bar-by-bar arrays inside equity curves when persisting runs
 * so localStorage quota is never exhausted by long multi-thousand-bar runs.
 */
function compactCurvePoints<T>(curve: T[], maxPts = 220): T[] {
  if (curve.length <= maxPts) return curve;
  const step = Math.ceil(curve.length / maxPts);
  const sampled = curve.filter((_, i) => i % step === 0);
  const last = curve[curve.length - 1];
  if (sampled[sampled.length - 1] !== last) sampled.push(last);
  return sampled;
}

function compactReportForStorage(rep: PerformanceReport): PerformanceReport {
  const curve = compactCurvePoints(rep.equityCurve, 220);
  const trades = rep.trades.length > 250 ? rep.trades.slice(-250) : rep.trades;
  const riskDecisions = rep.riskDecisions.length > 150 ? rep.riskDecisions.slice(-150) : rep.riskDecisions;
  return { ...rep, equityCurve: curve, trades, riskDecisions };
}

function compactPortfolioForStorage(pf: PortfolioReport): {
  compacted: PortfolioReport;
  wasCompacted: boolean;
} {
  const rawDecisions = pf.portfolioRiskDecisions ?? [];
  const wasCompacted =
    pf.combinedCurve.length > 220 ||
    rawDecisions.length > 150 ||
    pf.members.some(
      (m) =>
        m.report.equityCurve.length > 220 ||
        m.report.trades.length > 250 ||
        m.report.riskDecisions.length > 150
    );
  const compacted: PortfolioReport = {
    ...deepClone(pf),
    combinedCurve: compactCurvePoints(pf.combinedCurve, 220),
    portfolioRiskDecisions: rawDecisions.length > 150 ? rawDecisions.slice(-150) : rawDecisions,
    members: pf.members.map((m) => ({
      ...m,
      report: compactReportForStorage(m.report),
    })),
  };
  return { compacted, wasCompacted };
}

export function loadResearchRuns(): ResearchRunRecord[] {
  const store = safeStorage();
  if (!store) return [];
  try {
    const raw = store.getItem(QUANT_RUNS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function getFullResearchRunArchive(runId: string): ResearchRunRecord | null {
  return fullArchiveCache.get(runId) ?? null;
}

export function saveResearchRun(
  run: ResearchRunRecord,
  opts?: { skipFullCache?: boolean; preserveCompactionState?: boolean }
): { ok: boolean; runs: ResearchRunRecord[]; error?: string } {
  const fullClone = deepClone(run);
  const importedCompacted = Boolean(opts?.preserveCompactionState && fullClone.isCompactedSummary);
  if (!opts?.skipFullCache && !importedCompacted) {
    fullArchiveCache.set(fullClone.id, fullClone);
  } else {
    fullArchiveCache.delete(fullClone.id);
  }

  const current = loadResearchRuns();
  const rep = fullClone.report;
  const wf = fullClone.walkForwardReport;
  const opt = fullClone.optimizerReport;
  const mc = fullClone.monteCarloReport;
  const pfCompact = fullClone.portfolioReport
    ? compactPortfolioForStorage(fullClone.portfolioReport)
    : null;

  const repTruncated =
    Boolean(rep) &&
    (rep!.equityCurve.length > 220 || rep!.trades.length > 250 || rep!.riskDecisions.length > 150);
  const wfTruncated =
    Boolean(wf) &&
    (wf!.combinedOosReport.equityCurve.length > 220 ||
      wf!.combinedOosReport.trades.length > 250 ||
      wf!.combinedOosReport.riskDecisions.length > 150);
  const optMaxCandidates = 100;
  const optTruncated = Boolean(opt) && opt!.candidates.length > optMaxCandidates;
  const mcTruncated =
    Boolean(mc) &&
    (mc!.samplePaths.length > 15 || mc!.samplePaths.some((p) => p.length > 80));
  const pfTruncated = Boolean(pfCompact?.wasCompacted);

  const isTruncated = importedCompacted || repTruncated || wfTruncated || optTruncated || mcTruncated || pfTruncated;

  const mcCompactPaths = mc
    ? mc.samplePaths.slice(0, 15).map((p) => {
        if (p.length <= 80) return p;
        const st = Math.ceil(p.length / 80);
        return p.filter((_, idx) => idx % st === 0);
      })
    : null;

  const computedArchivedCounts = rep
    ? {
        trades: rep.trades.length,
        storedTrades: Math.min(rep.trades.length, 250),
        equityPoints: rep.equityCurve.length,
        storedEquityPoints: Math.min(rep.equityCurve.length, 220),
        riskDecisions: rep.riskDecisions.length,
        storedRiskDecisions: Math.min(rep.riskDecisions.length, 150),
      }
    : wf
      ? {
          trades: wf.combinedOosReport.trades.length,
          storedTrades: Math.min(wf.combinedOosReport.trades.length, 250),
          equityPoints: wf.combinedOosReport.equityCurve.length,
          storedEquityPoints: Math.min(wf.combinedOosReport.equityCurve.length, 220),
          riskDecisions: wf.combinedOosReport.riskDecisions.length,
          storedRiskDecisions: Math.min(wf.combinedOosReport.riskDecisions.length, 150),
          folds: wf.folds.length,
          storedFolds: wf.folds.length,
        }
      : opt
        ? {
            trades: 0,
            storedTrades: 0,
            equityPoints: 0,
            storedEquityPoints: 0,
            riskDecisions: 0,
            storedRiskDecisions: 0,
            candidates: opt.candidates.length,
            storedCandidates: Math.min(opt.candidates.length, optMaxCandidates),
          }
        : mc
          ? {
              trades: 0,
              storedTrades: 0,
              equityPoints: 0,
              storedEquityPoints: 0,
              riskDecisions: 0,
              storedRiskDecisions: 0,
              samplePaths: mc.samplePaths.length,
              storedSamplePaths: mcCompactPaths!.length,
              samplePathPoints: mc.samplePaths.reduce((s, p) => s + p.length, 0),
              storedSamplePathPoints: mcCompactPaths!.reduce((s, p) => s + p.length, 0),
            }
          : pfCompact
            ? {
                trades: fullClone.portfolioReport!.members.reduce((s, m) => s + m.report.trades.length, 0),
                storedTrades: pfCompact.compacted.members.reduce((s, m) => s + m.report.trades.length, 0),
                equityPoints: fullClone.portfolioReport!.combinedCurve.length,
                storedEquityPoints: pfCompact.compacted.combinedCurve.length,
                riskDecisions: (fullClone.portfolioReport!.portfolioRiskDecisions ?? []).length,
                storedRiskDecisions: (pfCompact.compacted.portfolioRiskDecisions ?? []).length,
                memberEquityPoints: fullClone.portfolioReport!.members.reduce((s, m) => s + m.report.equityCurve.length, 0),
                storedMemberEquityPoints: pfCompact.compacted.members.reduce((s, m) => s + m.report.equityCurve.length, 0),
                memberRiskDecisions: fullClone.portfolioReport!.members.reduce((s, m) => s + m.report.riskDecisions.length, 0),
                storedMemberRiskDecisions: pfCompact.compacted.members.reduce((s, m) => s + m.report.riskDecisions.length, 0),
              }
            : undefined;

  const compact: ResearchRunRecord = {
    ...fullClone,
    datasetFingerprint: fullClone.datasetFingerprint || fullClone.datasetInfo?.dataFingerprint,
    ...(fullClone.report ? { report: compactReportForStorage(fullClone.report) } : {}),
    ...(wf
      ? {
          walkForwardReport: {
            ...deepClone(wf),
            combinedOosReport: compactReportForStorage(wf.combinedOosReport),
          },
        }
      : {}),
    ...(opt
      ? {
          optimizerReport: {
            ...deepClone(opt),
            candidates: opt.candidates.slice(0, optMaxCandidates),
          },
        }
      : {}),
    ...(mc
      ? {
          monteCarloReport: {
            ...deepClone(mc),
            samplePaths: mcCompactPaths!,
          },
        }
      : {}),
    ...(pfCompact ? { portfolioReport: pfCompact.compacted } : {}),
    isCompactedSummary: isTruncated,
    archivedCounts:
      importedCompacted && fullClone.archivedCounts ? fullClone.archivedCounts : computedArchivedCounts,
    storageNotice:
      importedCompacted
        ? fullClone.storageNotice ||
          'Imported compacted summary archive (full uncompacted arrays were not included in the imported JSON).'
        : isTruncated
          ? 'Compact summary stored in browser localStorage; export JSON during this session for the complete uncompacted archive.'
          : 'Complete run stored locally in browser localStorage.',
  };

  // Never silently delete older runs behind an arbitrary fixed history limit
  const next = [compact, ...current.filter((r) => r.id !== compact.id)];
  const store = safeStorage();
  if (!store) return { ok: false, runs: next, error: 'localStorage unavailable — full archive kept in session memory for export.' };
  try {
    store.setItem(QUANT_RUNS_KEY, JSON.stringify(next));
    return { ok: true, runs: next };
  } catch (err) {
    return {
      ok: false,
      runs: [compact, ...current],
      error: `Browser storage quota reached (${err instanceof Error ? err.message : 'quota exceeded'}). Older runs were NOT silently deleted — export and remove older runs manually to free space.`,
    };
  }
}

export function deleteResearchRun(runId: string): ResearchRunRecord[] {
  fullArchiveCache.delete(runId);
  const next = loadResearchRuns().filter((r) => r.id !== runId);
  const store = safeStorage();
  if (store) {
    try {
      store.setItem(QUANT_RUNS_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  }
  return next;
}

export function exportResearchRunJson(run: ResearchRunRecord): string {
  const full = fullArchiveCache.get(run.id) ?? run;
  return JSON.stringify(
    {
      archiveFormat: 'mevo-quant-research-archive-v1',
      exportedAt: new Date().toISOString(),
      isCompleteArchive: fullArchiveCache.has(run.id) || !run.isCompactedSummary,
      record: full,
    },
    null,
    2
  );
}

const VALID_RUN_TYPES = new Set(['backtest', 'walk_forward', 'optimizer', 'monte_carlo', 'portfolio']);

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isValidPerformanceReportShape(v: unknown): boolean {
  if (!v || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  return (
    isFiniteNum(r.startingCapital) &&
    isFiniteNum(r.endingEquity) &&
    isFiniteNum(r.netReturnPct) &&
    isFiniteNum(r.totalTrades) &&
    Array.isArray(r.trades) &&
    Array.isArray(r.equityCurve) &&
    Array.isArray(r.riskDecisions) &&
    Boolean(r.datasetInfo && typeof r.datasetInfo === 'object')
  );
}

export function importResearchRunJson(
  rawJson: string
): { ok: true; record: ResearchRunRecord; runs: ResearchRunRecord[]; error?: string } | { ok: false; error: string } {
  if (!rawJson || typeof rawJson !== 'string') {
    return { ok: false, error: 'Empty research archive input.' };
  }
  if (rawJson.length > 8_000_000) {
    return { ok: false, error: 'Research archive exceeds maximum allowed 8 MB import size.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid JSON syntax.' };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'Expected a JSON object.' };
  }
  const envelope = parsed as Record<string, unknown>;
  const candidate =
    envelope.archiveFormat === 'mevo-quant-research-archive-v1' && envelope.record && typeof envelope.record === 'object'
      ? (envelope.record as Record<string, unknown>)
      : envelope;

  if (typeof candidate.id !== 'string' || !candidate.id.trim()) {
    return { ok: false, error: 'Research record missing valid string "id".' };
  }
  if (typeof candidate.runType !== 'string' || !VALID_RUN_TYPES.has(candidate.runType)) {
    return { ok: false, error: 'Research record has invalid or missing "runType".' };
  }
  if (typeof candidate.runTimestamp !== 'string' || !candidate.runTimestamp.trim()) {
    return { ok: false, error: 'Research record missing valid "runTimestamp".' };
  }
  if (typeof candidate.engineVersion !== 'string') {
    return { ok: false, error: 'Research record missing "engineVersion".' };
  }
  if (!isFiniteNum(candidate.startingCapital)) {
    return { ok: false, error: 'Research record missing valid numeric "startingCapital".' };
  }

  if (candidate.report !== undefined && !isValidPerformanceReportShape(candidate.report)) {
    return { ok: false, error: 'Research record has malformed "report" payload.' };
  }
  if (candidate.walkForwardReport !== undefined) {
    const wf = candidate.walkForwardReport as Record<string, unknown>;
    if (!wf || typeof wf !== 'object' || !Array.isArray(wf.folds) || !isValidPerformanceReportShape(wf.combinedOosReport)) {
      return { ok: false, error: 'Research record has malformed "walkForwardReport" payload.' };
    }
  }
  if (candidate.optimizerReport !== undefined) {
    const opt = candidate.optimizerReport as Record<string, unknown>;
    if (!opt || typeof opt !== 'object' || !Array.isArray(opt.candidates) || !isFiniteNum(opt.evaluationsCompleted)) {
      return { ok: false, error: 'Research record has malformed "optimizerReport" payload.' };
    }
  }
  if (candidate.monteCarloReport !== undefined) {
    const mc = candidate.monteCarloReport as Record<string, unknown>;
    if (!mc || typeof mc !== 'object' || !isFiniteNum(mc.iterationsCompleted) || !isFiniteNum(mc.riskOfRuinPct) || !Array.isArray(mc.samplePaths)) {
      return { ok: false, error: 'Research record has malformed "monteCarloReport" payload.' };
    }
  }
  if (candidate.portfolioReport !== undefined) {
    const pf = candidate.portfolioReport as Record<string, unknown>;
    if (!pf || typeof pf !== 'object' || !isFiniteNum(pf.startingCapital) || !isFiniteNum(pf.endingEquity) || !Array.isArray(pf.members) || !Array.isArray(pf.combinedCurve)) {
      return { ok: false, error: 'Research record has malformed "portfolioReport" payload.' };
    }
  }

  const importedIsCompacted = envelope.isCompleteArchive === false || candidate.isCompactedSummary === true;
  const record: ResearchRunRecord = {
    ...(candidate as unknown as ResearchRunRecord),
    isCompactedSummary: importedIsCompacted,
    label: typeof candidate.label === 'string' && candidate.label.trim() ? candidate.label : `Imported ${candidate.runType}`,
    parameters:
      candidate.parameters && typeof candidate.parameters === 'object'
        ? (candidate.parameters as Record<string, number>)
        : {},
    limitations: Array.isArray(candidate.limitations)
      ? candidate.limitations.filter((x): x is string => typeof x === 'string')
      : [],
  };

  const saved = saveResearchRun(record, {
    skipFullCache: importedIsCompacted,
    preserveCompactionState: importedIsCompacted,
  });
  return { ok: true, record, runs: saved.runs, error: saved.error };
}

/**
 * Validates all material & minor comparability assumptions before presenting
 * two or more strategy runs as directly comparable.
 */
export function evaluateComparisonCompatibility(
  items: StrategyComparisonItem[]
): ComparisonCompatibilityReport {
  if (items.length < 2) {
    return {
      verdict: 'directly_comparable',
      materialDifferences: [],
      minorDifferences: [],
      summary: 'Add at least two runs to evaluate comparability.',
    };
  }

  const material: string[] = [];
  const minor: string[] = [];
  const ref = items[0];
  const refDs = ref.report.datasetInfo;
  const refCost = ref.costModel ?? ref.report.costModelSnapshot ?? null;
  const refRisk = ref.riskConfig ?? ref.report.riskConfigSnapshot ?? null;

  const checkMat = (label: string, vals: Array<string | number | null | undefined>) => {
    const uniq = new Set(vals.map((v) => String(v ?? 'unknown')));
    if (uniq.size > 1) material.push(`${label}: ${Array.from(uniq).join(' vs ')}`);
  };
  const checkMin = (label: string, vals: Array<string | number | null | undefined>) => {
    const uniq = new Set(vals.map((v) => String(v ?? 'unknown')));
    if (uniq.size > 1) minor.push(`${label}: ${Array.from(uniq).join(' vs ')}`);
  };

  checkMat('Instrument', items.map((c) => c.report.datasetInfo.symbol));
  checkMat('Market', items.map((c) => c.report.datasetInfo.marketType));
  checkMat('Provider', items.map((c) => c.report.datasetInfo.providerId || c.report.datasetInfo.provider));
  checkMat('Data Source Kind', items.map((c) => c.report.datasetInfo.sourceKind || 'unknown'));
  checkMat('Timeframe', items.map((c) => c.report.datasetInfo.timeframe));
  checkMat('Start Timestamp', items.map((c) => c.report.datasetInfo.startTs));
  checkMat('End Timestamp', items.map((c) => c.report.datasetInfo.endTs));
  checkMat('Starting Capital', items.map((c) => c.report.startingCapital));
  checkMat('Quote Currency', items.map((c) => c.report.datasetInfo.quoteAsset || 'unknown'));
  checkMat('Intrabar Policy', items.map((c) => c.report.intrabarPolicy));
  checkMat('Gap Fill Policy', items.map((c) => c.report.gapFillPolicy || 'realistic_gap_open'));

  checkMin('Missing Bars', items.map((c) => c.report.datasetInfo.missingBarCount));
  checkMin('Closed Bar Count', items.map((c) => c.report.datasetInfo.closedBarCount));
  if (refCost) {
    checkMat('Spread (bps)', items.map((c) => (c.costModel ?? c.report.costModelSnapshot)?.spreadBps ?? 'unknown'));
    checkMat('Taker Comm (bps)', items.map((c) => (c.costModel ?? c.report.costModelSnapshot)?.commissionTakerBps ?? 'unknown'));
    checkMat('Maker Comm (bps)', items.map((c) => (c.costModel ?? c.report.costModelSnapshot)?.commissionMakerBps ?? 'unknown'));
    checkMat('Slippage (bps)', items.map((c) => (c.costModel ?? c.report.costModelSnapshot)?.slippageBps ?? 'unknown'));
    checkMin('Funding (bps/8h)', items.map((c) => (c.costModel ?? c.report.costModelSnapshot)?.fundingRateBpsPer8h ?? 'unknown'));
    checkMin('Borrow (%/yr)', items.map((c) => (c.costModel ?? c.report.costModelSnapshot)?.borrowRateAnnualPct ?? 'unknown'));
  }
  if (refRisk) {
    checkMat('Sizing Mode', items.map((c) => (c.riskConfig ?? c.report.riskConfigSnapshot)?.sizingMode ?? 'unknown'));
    checkMat('Leverage', items.map((c) => (c.riskConfig ?? c.report.riskConfigSnapshot)?.leverage ?? 'unknown'));
    checkMin('Max DD Limit %', items.map((c) => (c.riskConfig ?? c.report.riskConfigSnapshot)?.maxDrawdownPct ?? 'none'));
    checkMin('Max Daily Loss %', items.map((c) => (c.riskConfig ?? c.report.riskConfigSnapshot)?.maxDailyLossPct ?? 'none'));
    checkMin('Max Concurrent Pos', items.map((c) => (c.riskConfig ?? c.report.riskConfigSnapshot)?.maxConcurrentPositions ?? 'unknown'));
  }
  checkMin('Strategy Config/Version', items.map((c) => `${c.strategyId}@v${c.strategyVersion}`));

  // Mark unused variable cleanly
  void refDs;

  if (material.length > 0) {
    return {
      verdict: 'not_directly_comparable',
      materialDifferences: material,
      minorDifferences: minor,
      summary: `Not directly comparable: ${material.length} material difference(s) detected.`,
    };
  }
  if (minor.length > 0) {
    return {
      verdict: 'comparable_with_warnings',
      materialDifferences: [],
      minorDifferences: minor,
      summary: `Comparable with warnings: ${minor.length} minor difference(s) detected.`,
    };
  }
  return {
    verdict: 'directly_comparable',
    materialDifferences: [],
    minorDifferences: [],
    summary: 'Directly comparable: datasets, costs, capital, and execution assumptions match.',
  };
}

function escapeCsvCell(value: unknown): string {
  let s = value == null ? '' : String(value);
  if (/^[\t\r ]*[=+@\t\r]|^[\t\r ]*-(?![0-9]+(?:\.[0-9]+)?$)/.test(s)) {
    s = `'${s}`;
  }
  if (s.includes('"') || s.includes(',') || s.includes('\n') || s.includes('\r') || s.startsWith("'")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function exportTradesCsv(report: PerformanceReport): string {
  const header = [
    'id',
    'symbol',
    'side',
    'entry_time_utc',
    'exit_time_utc',
    'entry_px',
    'exit_px',
    'qty',
    'gross_pnl',
    'net_pnl',
    'net_return_pct',
    'r_multiple',
    'fees',
    'slippage',
    'funding',
    'borrow',
    'holding_hours',
    'exit_reason',
    'regime_at_entry',
    'session_at_entry',
    'mae_pct',
    'mfe_pct',
  ]
    .map(escapeCsvCell)
    .join(',');
  const rows = report.trades.map((t) =>
    [
      t.id,
      t.symbol,
      t.side,
      new Date(t.entryTs).toISOString(),
      new Date(t.exitTs).toISOString(),
      t.entryPx.toFixed(6),
      t.exitPx.toFixed(6),
      t.qty.toFixed(6),
      t.grossPnl.toFixed(4),
      t.netPnl.toFixed(4),
      t.netReturnPct.toFixed(4),
      t.rMultiple.toFixed(3),
      t.fees.toFixed(4),
      t.slippageCost.toFixed(4),
      t.fundingCost.toFixed(4),
      t.borrowCost.toFixed(4),
      t.holdingHours.toFixed(2),
      t.exitReason,
      t.regimeAtEntry,
      t.sessionAtEntry,
      t.maePct.toFixed(3),
      t.mfePct.toFixed(3),
    ]
      .map(escapeCsvCell)
      .join(',')
  );
  return [header, ...rows].join('\n');
}

export function buildAiResearchSummaryPrompt(run: ResearchRunRecord): string {
  const isCancelled = Boolean(
    run.cancelled ||
      run.status === 'cancelled' ||
      run.report?.cancelled ||
      run.optimizerReport?.cancelled ||
      run.walkForwardReport?.cancelled ||
      run.monteCarloReport?.cancelled ||
      run.portfolioReport?.cancelled
  );
  const statusLabel =
    run.status === 'failed'
      ? 'FAILED'
      : isCancelled
        ? 'CANCELLED (PARTIAL)'
        : run.status === 'partially_completed' || run.isPartial
          ? 'PARTIALLY COMPLETED'
          : 'COMPLETED';
  const parts: string[] = [
    `Analyze the following ${statusLabel} MEVO Quant Research Lab v${run.engineVersion} run (do NOT invent extra trades or metrics — interpret only these computed results):`,
    `Run: ${run.label} (${run.runType}) at ${run.runTimestamp} | Status: ${statusLabel}`,
  ];
  if (run.completenessSummary) {
    parts.push(`Completeness: ${run.completenessSummary}`);
  }
  if (run.strategySnapshot) {
    parts.push(`Strategy: ${run.strategySnapshot.name} v${run.strategySnapshot.version} (${run.strategySnapshot.directionMode})`);
  }
  if (run.datasetInfo) {
    parts.push(
      `Dataset: ${run.datasetInfo.symbol} (${run.datasetInfo.marketType}) ${run.datasetInfo.timeframe}, ${run.datasetInfo.closedBarCount} closed bars, provider=${run.datasetInfo.provider}, missingBars=${run.datasetInfo.missingBarCount}`
    );
  }
  parts.push(`Intrabar Policy: ${run.intrabarPolicy} | Starting Capital: ${run.startingCapital}`);
  if (run.costModel) {
    parts.push(
      `Costs: spread=${run.costModel.spreadBps}bps (${run.costModel.provenance.spread}), takerComm=${run.costModel.commissionTakerBps}bps (${run.costModel.provenance.commission}), slip=${run.costModel.slippageBps}bps (${run.costModel.provenance.slippage}), funding=${run.costModel.fundingRateBpsPer8h}bps/8h`
    );
  }
  if (run.report) {
    const r = run.report;
    parts.push(
      `Results: Net=${r.netReturnPct.toFixed(2)}% ($${r.netProfit.toFixed(2)}), Trades=${r.totalTrades}, WinRate=${r.winRatePct.toFixed(1)}%, PF=${r.profitFactor != null ? r.profitFactor.toFixed(2) : 'N/A'}, MaxDD=${r.maxDrawdownPct.toFixed(2)}%, Sharpe=${r.sharpeRatio != null ? r.sharpeRatio.toFixed(2) : 'N/A'}, Sortino=${r.sortinoRatio != null ? r.sortinoRatio.toFixed(2) : 'N/A'}, ExpectancyR=${r.expectancyR.toFixed(2)}, RejectedOrders=${r.rejectedOrdersCount}`
    );
    parts.push(`Long: ${r.longStats.trades} trades, $${r.longStats.netPnl.toFixed(2)} | Short: ${r.shortStats.trades} trades, $${r.shortStats.netPnl.toFixed(2)}`);
    if (r.insufficientSampleFlags.length) parts.push(`Sample Warnings: ${r.insufficientSampleFlags.join('; ')}`);
  }
  if (run.optimizerReport) {
    const opt = run.optimizerReport;
    parts.push(
      `Optimizer (${opt.method}, ${opt.objective}): ${opt.evaluationsCompleted} evaluations${opt.interruptedReason ? ` (${opt.interruptedReason})` : ''}`
    );
  }
  if (run.walkForwardReport) {
    const wf = run.walkForwardReport;
    parts.push(
      `Walk-Forward (${wf.mode}, ${wf.windowMode}): ${wf.folds.length} folds, OOS Consistency=${wf.oosConsistencyPct.toFixed(0)}%, Combined OOS Return=${wf.combinedOosReport.netReturnPct.toFixed(2)}%, OverfitWarning=${wf.overfitWarning}`
    );
  }
  if (run.monteCarloReport) {
    const mc = run.monteCarloReport;
    parts.push(
      `Monte Carlo (${mc.method}, seed=${mc.seed}, n=${mc.iterationsCompleted}): Return p5/p50/p95 = ${mc.returnPctStats.p5.toFixed(2)}% / ${mc.returnPctStats.p50.toFixed(2)}% / ${mc.returnPctStats.p95.toFixed(2)}%, MaxDD p50/p95 = ${mc.maxDrawdownPctStats.p50.toFixed(2)}% / ${mc.maxDrawdownPctStats.p95.toFixed(2)}%, RiskOfRuin=${mc.riskOfRuinPct.toFixed(1)}%`
    );
  }
  if (run.portfolioReport) {
    const pf = run.portfolioReport;
    parts.push(
      `Portfolio (${pf.members.length} sleeves, valid=${pf.combinedTotalsValid !== false}): Return=${pf.combinedTotalsValid === false ? 'BLOCKED' : `${pf.netReturnPct.toFixed(2)}%`}, MaxDD=${pf.combinedTotalsValid === false ? 'BLOCKED' : `${pf.maxDrawdownPct.toFixed(2)}%`}, FX=${pf.fxStatus || 'single_currency'}`
    );
  }
  if (run.limitations.length) {
    parts.push(`Engine Limitations: ${run.limitations.join(' | ')}`);
  }
  parts.push('Please explain weak periods, drawdown drivers, parameter/sample risks, data-quality caveats, and 2–3 next falsifiable experiments to run in Quant Lab.');
  return parts.join('\n');
}

export function parseAiStrategyDraft(rawText: string): {
  ok: true;
  strategy: StrategyDefinition;
  warnings: string[];
} | { ok: false; error: string } {
  let jsonStr = rawText.trim();
  const fence = /```(?:mevo-strategy|json)?\s*([\s\S]*?)```/i.exec(jsonStr);
  if (fence && fence[1]) jsonStr = fence[1].trim();
  try {
    const parsed = JSON.parse(jsonStr);
    const val = validateStrategyDefinition(parsed);
    if (!val.valid) {
      return { ok: false, error: val.errors.join(' ') };
    }
    const now = new Date().toISOString();
    const strategy: StrategyDefinition = {
      ...(parsed as StrategyDefinition),
      id: `strat_ai_${Date.now().toString(36)}`,
      version: 1,
      isPreset: false,
      createdAt: now,
      updatedAt: now,
    };
    return { ok: true, strategy, warnings: val.warnings };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid JSON syntax' };
  }
}
