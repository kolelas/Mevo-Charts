/**
 * MEVO Charts — Batch 6: Scanner Persistence, Watchlists, History Diffs & AI Bridge
 *
 * Persists custom scans, ranking profiles, multiple named watchlists, favorites,
 * and immutable ScanHistorySnapshot records in localStorage with versioned keys,
 * in-session uncompacted snapshot caching, structured write diagnostics (never
 * silently dropping quota errors or truncations), and RFC-4180 CSV export.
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
  ScannerStorageWriteResult,
  ScanSnapshotDiff,
  ScanSnapshotSaveResult,
  WatchlistRecord,
} from './types';

export const SCANNER_SCANS_KEY = 'mevo_scanner_scans_v1';
export const SCANNER_PROFILES_KEY = 'mevo_scanner_profiles_v1';
export const SCANNER_WATCHLISTS_KEY = 'mevo_scanner_watchlists_v1';
export const SCANNER_FAVORITES_KEY = 'mevo_scanner_favorites_v1';
export const SCANNER_HISTORY_KEY = 'mevo_scanner_history_v1';
const MAX_HISTORY_SNAPSHOTS = 25;
const MAX_STORED_ROWS_PER_SNAPSHOT = 150;

const fullSnapshotCache = new Map<string, ScanHistorySnapshot>();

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

function writeStorageItem(key: string, payload: string, label: string): ScannerStorageWriteResult {
  const s = safeStore();
  if (!s) {
    return {
      ok: false,
      error: `Browser localStorage unavailable — ${label} kept in memory for this session only.`,
    };
  }
  try {
    s.setItem(key, payload);
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Storage write failed';
    return {
      ok: false,
      error: `Failed to persist ${label} (${msg}).`,
    };
  }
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

export function saveScans(scans: ScanDefinition[]): ScannerStorageWriteResult {
  return writeStorageItem(
    SCANNER_SCANS_KEY,
    JSON.stringify(scans.filter((x) => !x.isTemplate)),
    'custom scans'
  );
}

export function upsertScan(list: ScanDefinition[], scan: ScanDefinition): ScanDefinition[] {
  const now = new Date().toISOString();
  const idx = list.findIndex((x) => x.id === scan.id);
  if (idx < 0) {
    return [
      { ...deepClone(scan), isTemplate: false, version: scan.version || 1, createdAt: now, updatedAt: now },
      ...list,
    ];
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

export function saveRankingProfiles(profiles: RankingProfile[]): ScannerStorageWriteResult {
  return writeStorageItem(
    SCANNER_PROFILES_KEY,
    JSON.stringify(profiles.filter((p) => !p.isBuiltIn)),
    'ranking profiles'
  );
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

export function saveWatchlists(list: WatchlistRecord[]): ScannerStorageWriteResult {
  return writeStorageItem(SCANNER_WATCHLISTS_KEY, JSON.stringify(list), 'watchlists');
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

export function saveFavorites(keys: string[]): ScannerStorageWriteResult {
  return writeStorageItem(
    SCANNER_FAVORITES_KEY,
    JSON.stringify(Array.from(new Set(keys))),
    'favorites'
  );
}

// Watchlist module display preferences (strictly separate from saved watchlists & favorites)
export const WATCHLIST_PREFS_KEY = 'mevo_watchlist_prefs_v1';

export type WatchlistSortCol = 'symbol' | 'px' | 'chg' | 'vol';

export interface WatchlistPreferences {
  filter: string;
  favOnly: boolean;
  sortCol: WatchlistSortCol;
  sortDir: 1 | -1;
}

const VALID_WATCHLIST_FILTERS = new Set([
  'ALL',
  'USDT',
  'USDC',
  'FDUSD',
  'BTC',
  'ETH',
  'PERPETUAL',
  'DELIVERY',
  'SPOT',
]);

export const DEFAULT_WATCHLIST_PREFS: WatchlistPreferences = {
  filter: 'ALL',
  favOnly: false,
  sortCol: 'vol',
  sortDir: -1,
};

export function sanitizeWatchlistPrefs(raw: unknown): WatchlistPreferences {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...DEFAULT_WATCHLIST_PREFS };
  const obj = raw as Record<string, unknown>;
  const filter =
    typeof obj.filter === 'string' && VALID_WATCHLIST_FILTERS.has(obj.filter)
      ? obj.filter
      : DEFAULT_WATCHLIST_PREFS.filter;
  const sortCol: WatchlistSortCol =
    obj.sortCol === 'symbol' || obj.sortCol === 'px' || obj.sortCol === 'chg' || obj.sortCol === 'vol'
      ? obj.sortCol
      : DEFAULT_WATCHLIST_PREFS.sortCol;
  const sortDir: 1 | -1 = obj.sortDir === 1 ? 1 : obj.sortDir === -1 ? -1 : DEFAULT_WATCHLIST_PREFS.sortDir;
  return {
    filter,
    favOnly: Boolean(obj.favOnly),
    sortCol,
    sortDir,
  };
}

export function loadWatchlistPrefs(): WatchlistPreferences {
  const s = safeStore();
  if (!s) return { ...DEFAULT_WATCHLIST_PREFS };
  try {
    const raw = s.getItem(WATCHLIST_PREFS_KEY);
    if (!raw) return { ...DEFAULT_WATCHLIST_PREFS };
    return sanitizeWatchlistPrefs(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_WATCHLIST_PREFS };
  }
}

export function saveWatchlistPrefs(prefs: WatchlistPreferences): ScannerStorageWriteResult {
  return writeStorageItem(
    WATCHLIST_PREFS_KEY,
    JSON.stringify(sanitizeWatchlistPrefs(prefs)),
    'watchlist display preferences'
  );
}

export function resetWatchlistPrefs(): WatchlistPreferences {
  const defaults = { ...DEFAULT_WATCHLIST_PREFS };
  saveWatchlistPrefs(defaults);
  return defaults;
}

// Immutable Scan History Snapshots
export function getFullScanSnapshot(id: string): ScanHistorySnapshot | undefined {
  const cached = fullSnapshotCache.get(id);
  if (cached) return deepClone(cached);
  const stored = loadScanHistory().find((h) => h.id === id);
  return stored ? deepClone(stored) : undefined;
}

export function loadScanHistory(): ScanHistorySnapshot[] {
  const s = safeStore();
  if (!s) return Array.from(fullSnapshotCache.values());
  try {
    const raw = s.getItem(SCANNER_HISTORY_KEY);
    const parsed = raw ? (JSON.parse(raw) as ScanHistorySnapshot[]) : [];
    if (!Array.isArray(parsed)) return Array.from(fullSnapshotCache.values());
    return parsed.map((snap) => fullSnapshotCache.get(snap.id) ?? snap);
  } catch {
    return Array.from(fullSnapshotCache.values());
  }
}

export function saveScanSnapshot(snap: ScanHistorySnapshot): ScanSnapshotSaveResult {
  const fullSnap = deepClone(snap);
  const originalRowCount = fullSnap.originalRowCount ?? fullSnap.fullRows?.length ?? fullSnap.rows.length;
  fullSnap.originalRowCount = originalRowCount;
  fullSnap.storedRowCount = fullSnap.rows.length;
  fullSnapshotCache.set(fullSnap.id, fullSnap);

  const current = loadScanHistory().filter((h) => h.id !== fullSnap.id);
  const truncatedRows = Math.max(0, fullSnap.rows.length - MAX_STORED_ROWS_PER_SNAPSHOT);
  const strippedFullRows = Boolean(fullSnap.fullRows && fullSnap.fullRows.length > 0);
  const storedRows = truncatedRows > 0 ? fullSnap.rows.slice(0, MAX_STORED_ROWS_PER_SNAPSHOT) : fullSnap.rows;
  const isCompacted = truncatedRows > 0 || strippedFullRows;
  const compactNoticeParts: string[] = [];
  if (truncatedRows > 0) {
    compactNoticeParts.push(
      `Compact localStorage summary retains top ${storedRows.length}/${originalRowCount} rows (${truncatedRows} truncated).`
    );
  } else if (strippedFullRows) {
    compactNoticeParts.push(
      `Full indicator rows stored in active session archive; localStorage persists compact ${storedRows.length}-row summary.`
    );
  }

  const compactForStorage: ScanHistorySnapshot = {
    ...fullSnap,
    fullRows: undefined,
    originalRowCount,
    storedRowCount: storedRows.length,
    isCompactedSummary: isCompacted,
    ...(compactNoticeParts.length ? { storageNotice: compactNoticeParts.join(' ') } : {}),
    rows: storedRows,
  };

  const combined = [compactForStorage, ...current];
  let trimmedSnapshots = Math.max(0, combined.length - MAX_HISTORY_SNAPSHOTS);
  const nextStorageList = combined.slice(0, MAX_HISTORY_SNAPSHOTS);

  const warnings: string[] = [];
  if (truncatedRows > 0) {
    warnings.push(
      `Snapshot "${snap.scanName}" stored top ${MAX_STORED_ROWS_PER_SNAPSHOT} of ${originalRowCount} rows in browser localStorage (${truncatedRows} rows kept in full session archive).`
    );
  }
  if (trimmedSnapshots > 0) {
    warnings.push(
      `Trimmed ${trimmedSnapshots} oldest scan snapshot(s) to respect ${MAX_HISTORY_SNAPSHOTS}-snapshot storage limit.`
    );
  }

  let ok = true;
  let error: string | undefined;
  const s = safeStore();
  if (!s) {
    ok = false;
    error = 'localStorage unavailable — snapshot retained in active session memory only.';
  } else {
    try {
      s.setItem(SCANNER_HISTORY_KEY, JSON.stringify(nextStorageList));
    } catch {
      try {
        const reduced = nextStorageList.slice(0, 10);
        const quotaTrimmed = nextStorageList.length - reduced.length;
        trimmedSnapshots += Math.max(0, quotaTrimmed);
        s.setItem(SCANNER_HISTORY_KEY, JSON.stringify(reduced));
        warnings.push(
          `Browser storage quota approached: persisted latest ${reduced.length} snapshots (trimmed ${quotaTrimmed} older snapshot(s)).`
        );
      } catch (err2) {
        ok = false;
        error = `Storage quota exceeded — could not persist snapshot to localStorage (${
          err2 instanceof Error ? err2.message : 'write failed'
        }); full snapshot kept in session memory.`;
      }
    }
  }

  const returnList = nextStorageList.map((item) => fullSnapshotCache.get(item.id) ?? item);
  return {
    ok,
    snapshots: returnList,
    truncatedRows,
    trimmedSnapshots,
    ...(warnings.length ? { warning: warnings.join(' ') } : {}),
    ...(error ? { error } : {}),
  };
}

export function deleteScanSnapshot(id: string): {
  ok: boolean;
  snapshots: ScanHistorySnapshot[];
  error?: string;
} {
  fullSnapshotCache.delete(id);
  const next = loadScanHistory().filter((h) => h.id !== id);
  const compactList = next.map((snap) => ({
    ...snap,
    fullRows: undefined,
    rows: snap.rows.slice(0, MAX_STORED_ROWS_PER_SNAPSHOT),
  }));
  const write = writeStorageItem(SCANNER_HISTORY_KEY, JSON.stringify(compactList), 'scan history');
  return {
    ok: write.ok,
    snapshots: next,
    ...(write.error ? { error: write.error } : {}),
  };
}

function isSnapshotCompleteArchive(snap: ScanHistorySnapshot): boolean {
  if (snap.fullRows && snap.fullRows.length > 0) return true;
  if (snap.isCompactedSummary) return false;
  if (
    snap.originalRowCount != null &&
    snap.storedRowCount != null &&
    snap.storedRowCount < snap.originalRowCount
  ) {
    return false;
  }
  return true;
}

export function exportScanSnapshotJson(snap: ScanHistorySnapshot): string {
  const full = getFullScanSnapshot(snap.id) ?? deepClone(snap);
  const complete = isSnapshotCompleteArchive(full);
  return JSON.stringify(
    {
      archiveFormat: 'mevo-scanner-snapshot-v1',
      exportedAt: new Date().toISOString(),
      isCompleteArchive: complete,
      ...(complete
        ? {}
        : {
            compactionNote:
              full.storageNotice ||
              'Compacted localStorage summary (full uncompacted session rows unavailable after reload).',
          }),
      snapshot: full,
    },
    null,
    2
  );
}

export function exportAllScanHistoryJson(snapshots: ScanHistorySnapshot[]): string {
  const hydrated = snapshots.map((s) => getFullScanSnapshot(s.id) ?? deepClone(s));
  const compactedCount = hydrated.filter((s) => !isSnapshotCompleteArchive(s)).length;
  return JSON.stringify(
    {
      archiveFormat: 'mevo-scanner-history-v1',
      exportedAt: new Date().toISOString(),
      snapshotCount: hydrated.length,
      allCompleteArchives: compactedCount === 0,
      compactedSummaryCount: compactedCount,
      snapshots: hydrated,
    },
    null,
    2
  );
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

export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^[\t\r ]*[=+@\t\r]|^[\t\r ]*-(?![0-9]+(?:\.[0-9]+)?$)/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str) || str.startsWith("'")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportScanResultsCsv(rows: ScannerResultRow[]): string {
  const headers = [
    'symbol',
    'market',
    'provider',
    'provenance',
    'timeframe',
    'data_status',
    'is_unresolved',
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
    'matched_reasons',
    'signals',
    'error',
  ];
  const headerLine = headers.map(escapeCsvCell).join(',');
  const lines = rows.map((r) => {
    const m = r.metrics;
    const cells: unknown[] = [
      m.symbol,
      m.marketType,
      m.providerId,
      m.provenance,
      m.timeframe,
      m.dataStatus,
      Boolean(r.isUnresolved),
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
      r.matchedFilterReasons.join('; '),
      r.signals.map((s) => `${s.label}(${s.status})`).join('; '),
      r.error || '',
    ];
    return cells.map(escapeCsvCell).join(',');
  });
  return [headerLine, ...lines].join('\r\n');
}

export function buildAiMarketIntelligencePrompt(params: {
  scan: ScanDefinition;
  rows: ScannerResultRow[];
  breadth: BreadthSummary;
  focusRow?: ScannerResultRow | null;
}): string {
  const { scan, rows, breadth, focusRow } = params;
  const matched = rows.filter((r) => r.matchedFilters && !r.isUnresolved).slice(0, 12);
  const lines: string[] = [
    `Analyze the following REAL MEVO Market Scanner v6.0 output (NEVER invent prices, volumes, scores, correlations, or results):`,
    `Scan: "${scan.name}" v${scan.version} | TF: ${scan.timeframe}${scan.higherTimeframe ? ` + HTF ${scan.higherTimeframe}` : ''} | Markets: ${scan.marketTypes.join(', ')} | Benchmark: ${scan.benchmarkSymbol}`,
    `Universe Scope: ${breadth.completenessNote}`,
    `Breadth (n=${breadth.advDecSampleCount}): Adv=${breadth.advancingCount}, Dec=${breadth.decliningCount}, New20H=${breadth.newHighsCount}, New20L=${breadth.newLowsCount}, %AboveEMA20=${breadth.pctAboveEma20 != null ? `${breadth.pctAboveEma20.toFixed(1)}% (${breadth.ema20AboveCount}/${breadth.ema20EligibleCount})` : 'N/A'}, AvgATR%=${breadth.avgAtrPct != null ? `${breadth.avgAtrPct.toFixed(2)}% (n=${breadth.atrSampleCount})` : 'N/A'}`,
  ];
  if (breadth.warnings.length) lines.push(`Warnings: ${breadth.warnings.join(' | ')}`);
  if (focusRow) {
    const m = focusRow.metrics;
    const freshStr = m.freshnessMs != null ? `${Math.round(m.freshnessMs / 1000)}s` : 'N/A';
    const updatedStr = new Date(focusRow.lastUpdatedMs).toISOString();
    lines.push(
      `Focus Instrument: ${m.symbol} (${m.marketType}, provider=${m.providerId}, provenance=${m.provenance}, status=${m.dataStatus}, freshness=${freshStr}, updated=${updatedStr}) | Price=${m.price}, 24h=${m.change24hPct?.toFixed(2) ?? 'N/A'}%, RelVol=${m.relativeVolume?.toFixed(2) ?? 'N/A'}×, RSI=${m.rsi14?.toFixed(1) ?? 'N/A'}, ADX=${m.adx14?.toFixed(1) ?? 'N/A'}, Regime=${focusRow.regimeAssessment.label} (ev=${focusRow.regimeAssessment.evidenceScore}), Score=${focusRow.score.overallScore}/100 (cov=${focusRow.score.coveragePct}%)`
    );
    lines.push(`Positive Drivers: ${focusRow.score.positiveDrivers.join('; ') || 'None'}`);
    lines.push(`Negative Drivers: ${focusRow.score.negativeDrivers.join('; ') || 'None'}`);
    lines.push(`Missing Evidence: ${focusRow.score.missingEvidence.join('; ') || 'None'}`);
    lines.push(`Regime Conflicts: ${focusRow.regimeAssessment.conflictingFactors.join('; ') || 'None'}`);
  } else {
    lines.push(`Top Matched Results (${matched.length} shown):`);
    for (const r of matched) {
      const m = r.metrics;
      const freshStr = m.freshnessMs != null ? `${Math.round(m.freshnessMs / 1000)}s` : 'N/A';
      lines.push(
        `- ${m.symbol} (${m.marketType}/${m.providerId}/${m.dataStatus}, fresh=${freshStr}, updated=${new Date(r.lastUpdatedMs).toISOString()}): score=${r.score.overallScore} (cov ${r.score.coveragePct}%), chg24h=${m.change24hPct?.toFixed(2) ?? 'N/A'}%, relVol=${m.relativeVolume?.toFixed(2) ?? 'N/A'}×, rsi=${m.rsi14?.toFixed(1) ?? 'N/A'}, regime=${r.regimeAssessment.label}, signals=[${r.signals.map((s) => s.label).join(',')}]`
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
    const rawMax = Number((parsed as Partial<ScanDefinition>).maxSymbols);
    const scan: ScanDefinition = {
      ...(parsed as ScanDefinition),
      id: `scan_ai_${Date.now().toString(36)}`,
      version: 1,
      isTemplate: false,
      marketTypes:
        Array.isArray((parsed as Partial<ScanDefinition>).marketTypes) &&
        (parsed as Partial<ScanDefinition>).marketTypes!.length
          ? (parsed as ScanDefinition).marketTypes
          : (['spot'] as MarketType[]),
      customSymbols: Array.isArray((parsed as Partial<ScanDefinition>).customSymbols)
        ? (parsed as ScanDefinition).customSymbols
        : [],
      maxSymbols: Number.isFinite(rawMax) && rawMax >= 0 ? rawMax : 50,
      lookbackBars: Number((parsed as Partial<ScanDefinition>).lookbackBars) || 24,
      loadHistoricalBars: Boolean((parsed as Partial<ScanDefinition>).loadHistoricalBars ?? true),
      benchmarkSymbol: (parsed as Partial<ScanDefinition>).benchmarkSymbol || 'BTCUSDT',
      visibleColumns: Array.isArray((parsed as Partial<ScanDefinition>).visibleColumns)
        ? (parsed as ScanDefinition).visibleColumns
        : [],
      createdAt: now,
      updatedAt: now,
    };
    return { ok: true, scan, warnings: val.warnings };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid JSON syntax' };
  }
}
