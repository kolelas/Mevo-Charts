/**
 * MEVO Charts — Quant Research Lab Storage, Reproducible Run History & AI Bridge
 *
 * Persists user strategies and immutable reproducible ResearchRunRecord entries
 * safely in localStorage with versioned keys and export helpers (JSON / CSV).
 * Editing a strategy increments its version without overwriting past run records.
 */

import { PRESET_STRATEGIES, validateStrategyDefinition } from './presets';
import type {
  PerformanceReport,
  ResearchRunRecord,
  StrategyDefinition,
} from './types';

export const QUANT_STRATEGIES_KEY = 'mevo_quant_strategies_v1';
export const QUANT_RUNS_KEY = 'mevo_quant_runs_v1';
const MAX_STORED_RUNS = 40;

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
function compactReportForStorage(rep: PerformanceReport): PerformanceReport {
  const maxCurvePts = 220;
  let curve = rep.equityCurve;
  if (curve.length > maxCurvePts) {
    const step = Math.ceil(curve.length / maxCurvePts);
    const sampled = curve.filter((_, i) => i % step === 0);
    const last = curve[curve.length - 1];
    if (sampled[sampled.length - 1] !== last) sampled.push(last);
    curve = sampled;
  }
  const trades = rep.trades.length > 250 ? rep.trades.slice(-250) : rep.trades;
  const riskDecisions = rep.riskDecisions.length > 150 ? rep.riskDecisions.slice(-150) : rep.riskDecisions;
  return { ...rep, equityCurve: curve, trades, riskDecisions };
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

export function saveResearchRun(run: ResearchRunRecord): { ok: boolean; runs: ResearchRunRecord[]; error?: string } {
  const current = loadResearchRuns();
  const compact: ResearchRunRecord = {
    ...deepClone(run),
    ...(run.report ? { report: compactReportForStorage(run.report) } : {}),
    ...(run.walkForwardReport
      ? {
          walkForwardReport: {
            ...deepClone(run.walkForwardReport),
            combinedOosReport: compactReportForStorage(run.walkForwardReport.combinedOosReport),
          },
        }
      : {}),
    ...(run.monteCarloReport
      ? {
          monteCarloReport: {
            ...deepClone(run.monteCarloReport),
            samplePaths: run.monteCarloReport.samplePaths.slice(0, 15).map((p) => {
              if (p.length <= 80) return p;
              const st = Math.ceil(p.length / 80);
              return p.filter((_, idx) => idx % st === 0);
            }),
          },
        }
      : {}),
  };
  const next = [compact, ...current].slice(0, MAX_STORED_RUNS);
  const store = safeStorage();
  if (!store) return { ok: false, runs: next, error: 'localStorage unavailable' };
  try {
    store.setItem(QUANT_RUNS_KEY, JSON.stringify(next));
    return { ok: true, runs: next };
  } catch (err) {
    // Retry with fewer runs on quota pressure
    const trimmed = next.slice(0, 12);
    try {
      store.setItem(QUANT_RUNS_KEY, JSON.stringify(trimmed));
      return { ok: true, runs: trimmed, error: 'Older runs trimmed to fit storage quota' };
    } catch {
      return { ok: false, runs: current, error: err instanceof Error ? err.message : 'Storage quota exceeded' };
    }
  }
}

export function deleteResearchRun(runId: string): ResearchRunRecord[] {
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
  return JSON.stringify(run, null, 2);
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
  ].join(',');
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
    ].join(',')
  );
  return [header, ...rows].join('\n');
}

export function buildAiResearchSummaryPrompt(run: ResearchRunRecord): string {
  const parts: string[] = [
    `Analyze the following COMPLETED MEVO Quant Research Lab v${run.engineVersion} run (do NOT invent extra trades or metrics — interpret only these computed results):`,
    `Run: ${run.label} (${run.runType}) at ${run.runTimestamp}`,
  ];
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
