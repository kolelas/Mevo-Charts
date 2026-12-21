/**
 * MEVO Charts — Batch 6: Scanner Persistence, Watchlists, History Diffs & AI Bridge
 *
 * Persists custom scans, ranking profiles, multiple named watchlists, favorites,
 * and immutable ScanHistorySnapshot records in localStorage with versioned keys.
 * Editing a scan increments its version without overwriting historical snapshots.
 */

import type { MarketType } from '../../types/mevo';
import { validateScanDefinition } from './filters';
import { BUILTIN_RANKING_PROFILES, BUILTIN_SCAN_TEMPLATES } from './templates';
import type {
  BreadthSummary,
  RankingProfile,
  ScanDefinition,
  ScanHistorySnapshot,
  ScannerResultRow,
  ScanSnapshotDiff,
  WatchlistRecord,
} from './types';

export const SCANNER_SCANS_KEY = 'mevo_scanner_scans_v1';
export const SCANNER_PROFILES_KEY = 'mevo_scanner_profiles_v1';
export const SCANNER_WATCHLISTS_KEY = 'mevo_scanner_watchlists_v1';
export const SCANNER_FAVORITES_KEY = 'mevo_scanner_favorites_v1';
export const SCANNER_HISTORY_KEY = 'mevo_scanner_history_v1';
const MAX_HISTORY_SNAPSHOTS = 25;

function safeStore(): Storage | null {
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

export function loadScans(): ScanDefinition[] {
  const s = safeStore();
  if (!s) return deepClone(BUILTIN_SCAN_TEMPLATES);
  try {
    const raw = s.getItem(SCANNER_SCANS_KEY);
    let custom: ScanDefinition[] = [];
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        custom = parsed.filter((x) => validateScanDefinition(x).valid);
      }
    }
    const existingIds = new Set(custom.map((x) => x.id));
    for (const t of BUILTIN_SCAN_TEMPLATES) {
      if (!existingIds.has(t.id)) custom.push(deepClone(t));
    }
    return custom;
  } catch {
    return deepClone(BUILTIN_SCAN_TEMPLATES);
  }
}

export function saveScans(scans: ScanDefinition[]): void {
  const s = safeStore();
  if (!s) return;
  try {
    s.setItem(SCANNER_SCANS_KEY, JSON.stringify(scans.filter((x) => !x.isTemplate)));
  } catch {
    // ignore quota error
  }
}

export function upsertScan(list: ScanDefinition[], scan: ScanDefinition): ScanDefinition[] {
  const now = new Date().toISOString();
  const idx = list.findIndex((x) => x.id === scan.id);
  if (idx < 0) {
    return [{ ...deepClone(scan), isTemplate: false, version: scan.version || 1, createdAt: now, updatedAt: now }, ...list];
  }
  const prev = list[idx];
  const updated: ScanDefinition = {
    ...deepClone(scan),
    isTemplate: false,
    version: (prev.version || 1) + 1,
    updatedAt: now,
  };
  const next = list.slice();
  next[idx] = updated;
  return next;
}

export function duplicateScan(scan: ScanDefinition): ScanDefinition {
  const now = new Date().toISOString();
  return {
    ...deepClone(scan),
    id: `scan_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: `${scan.name} Copy`,
    version: 1,
    isTemplate: false,
    createdAt: now,
    updatedAt: now,
  };
}

export function resetBuiltinTemplates(current: ScanDefinition[]): ScanDefinition[] {
  const customOnly = current.filter((s) => !s.isTemplate);
  return [...customOnly, ...deepClone(BUILTIN_SCAN_TEMPLATES)];
}

// Ranking Profiles
export function loadRankingProfiles(): RankingProfile[] {
  const s = safeStore();
  if (!s) return deepClone(BUILTIN_RANKING_PROFILES);
  try {
    const raw = s.getItem(SCANNER_PROFILES_KEY);
    const custom: RankingProfile[] = raw ? (JSON.parse(raw) as RankingProfile[]) : [];
    const merged = Array.isArray(custom) ? custom.filter((p) => p && p.id && p.weights) : [];
    const ids = new Set(merged.map((p) => p.id));
    for (const bp of BUILTIN_RANKING_PROFILES) {
      if (!ids.has(bp.id)) merged.push(deepClone(bp));
    }
    return merged;
  } catch {
    return deepClone(BUILTIN_RANKING_PROFILES);
  }
}

export function saveRankingProfiles(profiles: RankingProfile[]): void {
  const s = safeStore();
  if (!s) return;
  try {
    s.setItem(SCANNER_PROFILES_KEY, JSON.stringify(profiles.filter((p) => !p.isBuiltIn)));
  } catch {
    // ignore
  }
}

// Named Watchlists
export function loadWatchlists(): WatchlistRecord[] {
  const now = new Date().toISOString();
  const fallback: WatchlistRecord[] = [
    {
      id: 'wl_core_crypto',
      name: 'Core Crypto (Binance Spot)',
      items: [
        { symbol: 'BTCUSDT', marketType: 'spot', addedAt: now },
        { symbol: 'ETHUSDT', marketType: 'spot', addedAt: now },
        { symbol: 'SOLUSDT', marketType: 'spot', addedAt: now },
        { symbol: 'BNBUSDT', marketType: 'spot', addedAt: now },
      ],
      createdAt: now,
      updatedAt: now,
    },
  ];
  const s = safeStore();
  if (!s) return fallback;
  try {
    const raw = s.getItem(SCANNER_WATCHLISTS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : fallback;
  } catch {
    return fallback;
  }
}

export function saveWatchlists(list: WatchlistRecord[]): void {
  const s = safeStore();
  if (!s) return;
  try {
    s.setItem(SCANNER_WATCHLISTS_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
}

export function loadFavorites(): string[] {
  const s = safeStore();
  if (!s) return [];
  try {
    const raw = s.getItem(SCANNER_FAVORITES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveFavorites(keys: string[]): void {
  const s = safeStore();
  if (!s) return;
  try {
    s.setItem(SCANNER_FAVORITES_KEY, JSON.stringify(Array.from(new Set(keys))));
  } catch {
    // ignore
  }
}

// Immutable Scan History Snapshots
export function loadScanHistory(): ScanHistorySnapshot[] {
  const s = safeStore();
  if (!s) return [];
  try {
    const raw = s.getItem(SCANNER_HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveScanSnapshot(snap: ScanHistorySnapshot): ScanHistorySnapshot[] {
  const current = loadScanHistory();
  const compact: ScanHistorySnapshot = {
    ...deepClone(snap),
    rows: snap.rows.slice(0, 120),
  };
  const next = [compact, ...current].slice(0, MAX_HISTORY_SNAPSHOTS);
  const s = safeStore();
  if (s) {
    try {
      s.setItem(SCANNER_HISTORY_KEY, JSON.stringify(next));
    } catch {
      try {
        s.setItem(SCANNER_HISTORY_KEY, JSON.stringify(next.slice(0, 10)));
      } catch {
        // ignore
      }
    }
  }
  return next;
}

export function deleteScanSnapshot(id: string): ScanHistorySnapshot[] {
  const next = loadScanHistory().filter((h) => h.id !== id);
  const s = safeStore();
  if (s) {
    try {
      s.setItem(SCANNER_HISTORY_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  }
  return next;
}

export function compareScanSnapshots(prev: ScanHistorySnapshot, next: ScanHistorySnapshot): ScanSnapshotDiff {
  const mismatchWarnings: string[] = [];
  if (prev.timeframe !== next.timeframe) {
    mismatchWarnings.push(`Timeframe changed (${prev.timeframe} → ${next.timeframe}).`);
  }
  if (prev.marketTypes.join(',') !== next.marketTypes.join(',')) {
    mismatchWarnings.push(`Market/provider changed (${prev.marketTypes.join('/')} → ${next.marketTypes.join('/')}).`);
  }
  if (Math.abs(prev.totalScanned - next.totalScanned) > 3) {
    mismatchWarnings.push(`Universe size changed (${prev.totalScanned} → ${next.totalScanned} scanned).`);
  }
  if (prev.scanVersion !== next.scanVersion) {
    mismatchWarnings.push(`Scan definition version changed (v${prev.scanVersion} → v${next.scanVersion}).`);
  }

  const prevMap = new Map(prev.rows.map((r) => [r.key, r]));
  const nextMap = new Map(next.rows.map((r) => [r.key, r]));
  const newMatches: string[] = [];
  const droppedMatches: string[] = [];
  const scoreChanges: ScanSnapshotDiff['scoreChanges'] = [];
  const regimeFlips: ScanSnapshotDiff['regimeFlips'] = [];

  for (const r of next.rows) {
    const p = prevMap.get(r.key);
    if (r.matched && (!p || !p.matched)) newMatches.push(r.symbol);
    if (p) {
      const delta = r.score - p.score;
      if (Math.abs(delta) >= 5) {
        scoreChanges.push({ symbol: r.symbol, prev: p.score, next: r.score, delta });
      }
      if (p.regime !== r.regime) {
        regimeFlips.push({ symbol: r.symbol, prev: p.regime, next: r.regime });
      }
    }
  }
  for (const p of prev.rows) {
    const n = nextMap.get(p.key);
    if (p.matched && (!n || !n.matched)) droppedMatches.push(p.symbol);
  }
  scoreChanges.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

  return {
    newMatches: newMatches.slice(0, 20),
    droppedMatches: droppedMatches.slice(0, 20),
    scoreChanges: scoreChanges.slice(0, 15),
    regimeFlips: regimeFlips.slice(0, 15),
    mismatchWarnings,
  };
}

export function exportScanResultsCsv(rows: ScannerResultRow[]): string {
  const header = [
    'symbol',
    'market',
    'provider',
    'timeframe',
    'data_status',
    'price',
    'chg_24h_pct',
    'rel_vol',
    'rsi14',
    'adx14',
    'atr_pct',
    'regime',
    'regime_evidence',
    'score',
    'score_coverage_pct',
    'rs_vs_bench_pct',
    'bench_corr',
    'matched',
    'signals',
  ].join(',');
  const lines = rows.map((r) => {
    const m = r.metrics;
    return [
      m.symbol,
      m.marketType,
      m.providerId,
      m.timeframe,
      m.dataStatus,
      m.price ?? '',
      m.change24hPct != null ? m.change24hPct.toFixed(3) : '',
      m.relativeVolume != null ? m.relativeVolume.toFixed(3) : '',
      m.rsi14 != null ? m.rsi14.toFixed(2) : '',
      m.adx14 != null ? m.adx14.toFixed(2) : '',
      m.atrPct != null ? m.atrPct.toFixed(3) : '',
      m.regime,
      m.regimeEvidenceScore ?? '',
      r.score.overallScore,
      r.score.coveragePct,
      m.relativeStrengthPct != null ? m.relativeStrengthPct.toFixed(3) : '',
      m.benchmarkCorr != null ? m.benchmarkCorr.toFixed(3) : '',
      r.matchedFilters,
      `"${r.signals.map((s) => `${s.label}(${s.status})`).join('; ')}"`,
    ].join(',');
  });
  return [header, ...lines].join('\n');
}

export function buildAiMarketIntelligencePrompt(params: {
  scan: ScanDefinition;
  rows: ScannerResultRow[];
  breadth: BreadthSummary;
  focusRow?: ScannerResultRow | null;
}): string {
  const { scan, rows, breadth, focusRow } = params;
  const matched = rows.filter((r) => r.matchedFilters).slice(0, 12);
  const lines: string[] = [
    `Analyze the following REAL MEVO Market Scanner v6.0 output (NEVER invent prices, volumes, scores, correlations, or results):`,
    `Scan: "${scan.name}" v${scan.version} | TF: ${scan.timeframe}${scan.higherTimeframe ? ` + HTF ${scan.higherTimeframe}` : ''} | Markets: ${scan.marketTypes.join(', ')} | Benchmark: ${scan.benchmarkSymbol}`,
    `Universe Scope: ${breadth.completenessNote}`,
    `Breadth: Adv=${breadth.advancingCount}, Dec=${breadth.decliningCount}, New20H=${breadth.newHighsCount}, New20L=${breadth.newLowsCount}, %AboveEMA20=${breadth.pctAboveEma20 != null ? breadth.pctAboveEma20.toFixed(1) + '%' : 'N/A'}, AvgATR%=${breadth.avgAtrPct != null ? breadth.avgAtrPct.toFixed(2) + '%' : 'N/A'}`,
  ];
  if (breadth.warnings.length) lines.push(`Warnings: ${breadth.warnings.join(' | ')}`);
  if (focusRow) {
    const m = focusRow.metrics;
    lines.push(
      `Focus Instrument: ${m.symbol} (${m.marketType}, status=${m.dataStatus}) | Price=${m.price}, 24h=${m.change24hPct?.toFixed(2) ?? 'N/A'}%, RelVol=${m.relativeVolume?.toFixed(2) ?? 'N/A'}×, RSI=${m.rsi14?.toFixed(1) ?? 'N/A'}, ADX=${m.adx14?.toFixed(1) ?? 'N/A'}, Regime=${focusRow.regimeAssessment.label} (ev=${focusRow.regimeAssessment.evidenceScore}), Score=${focusRow.score.overallScore}/100 (cov=${focusRow.score.coveragePct}%)`
    );
    lines.push(`Positive Drivers: ${focusRow.score.positiveDrivers.join('; ') || 'None'}`);
    lines.push(`Negative Drivers: ${focusRow.score.negativeDrivers.join('; ') || 'None'}`);
    lines.push(`Missing Evidence: ${focusRow.score.missingEvidence.join('; ') || 'None'}`);
    lines.push(`Regime Conflicts: ${focusRow.regimeAssessment.conflictingFactors.join('; ') || 'None'}`);
  } else {
    lines.push(`Top Matched Results (${matched.length} shown):`);
    for (const r of matched) {
      const m = r.metrics;
      lines.push(
        `- ${m.symbol} (${m.marketType}/${m.dataStatus}): score=${r.score.overallScore} (cov ${r.score.coveragePct}%), chg24h=${m.change24hPct?.toFixed(2) ?? 'N/A'}%, relVol=${m.relativeVolume?.toFixed(2) ?? 'N/A'}×, rsi=${m.rsi14?.toFixed(1) ?? 'N/A'}, regime=${r.regimeAssessment.label}, signals=[${r.signals.map((s) => s.label).join(',')}]`
      );
    }
  }
  lines.push(
    'Clearly separate (1) measured facts from this scan, (2) interpretation/comparison, and (3) unverified hypotheses & data-quality caveats. Do not treat ranking scores as probabilities of profit.'
  );
  return lines.join('\n');
}

export function parseAiScanDraft(rawText: string): {
  ok: true;
  scan: ScanDefinition;
  warnings: string[];
} | { ok: false; error: string } {
  let jsonStr = rawText.trim();
  const fence = /```(?:mevo-scan|json)?\s*([\s\S]*?)```/i.exec(jsonStr);
  if (fence && fence[1]) jsonStr = fence[1].trim();
  try {
    const parsed = JSON.parse(jsonStr);
    const val = validateScanDefinition(parsed);
    if (!val.valid) return { ok: false, error: val.errors.join(' ') };
    const now = new Date().toISOString();
    const scan: ScanDefinition = {
      ...(parsed as ScanDefinition),
      id: `scan_ai_${Date.now().toString(36)}`,
      version: 1,
      isTemplate: false,
      marketTypes: Array.isArray((parsed as Partial<ScanDefinition>).marketTypes) && (parsed as Partial<ScanDefinition>).marketTypes!.length
        ? (parsed as ScanDefinition).marketTypes
        : (['spot'] as MarketType[]),
      customSymbols: Array.isArray((parsed as Partial<ScanDefinition>).customSymbols) ? (parsed as ScanDefinition).customSymbols : [],
      maxSymbols: Number((parsed as Partial<ScanDefinition>).maxSymbols) || 35,
      lookbackBars: Number((parsed as Partial<ScanDefinition>).lookbackBars) || 24,
      loadHistoricalBars: Boolean((parsed as Partial<ScanDefinition>).loadHistoricalBars ?? true),
      benchmarkSymbol: (parsed as Partial<ScanDefinition>).benchmarkSymbol || 'BTCUSDT',
      visibleColumns: Array.isArray((parsed as Partial<ScanDefinition>).visibleColumns) ? (parsed as ScanDefinition).visibleColumns : [],
      createdAt: now,
      updatedAt: now,
    };
    return { ok: true, scan, warnings: val.warnings };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid JSON syntax' };
  }
}
