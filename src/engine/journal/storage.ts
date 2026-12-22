// src/engine/journal/storage.ts
// MEVO CHARTS — Batch 9: Versioned Trading Journal Persistence, Backup, Export & Quota Guard

import { recalculateTradeMetrics } from './calculations';
import {
  JOURNAL_SCHEMA_VERSION,
  type JournalFilterState,
  type JournalStandaloneNote,
  type JournalTradeRecord,
} from './types';

export const JOURNAL_TRADES_KEY = 'mevo_journal_trades_v1';
export const JOURNAL_NOTES_KEY = 'mevo_journal_notes_v1';
const STORAGE_SOFT_WARN_BYTES = 4_000_000;

export const DEFAULT_JOURNAL_FILTER: JournalFilterState = {
  search: '',
  classifications: ['actual_imported', 'manual_historical', 'hypothetical_replay', 'research_observation'],
  includeMixedPerformance: false,
  statuses: ['planned', 'open', 'partially_closed', 'closed', 'cancelled'],
  direction: 'ALL',
  outcome: 'ALL',
  symbol: '',
  strategy: '',
  setup: '',
  regime: '',
  timeframe: 'ALL',
  tag: '',
  groupBy: 'none',
  sortBy: 'entryTimestampMs',
  sortDir: 'desc',
};

export interface JournalWriteResult {
  ok: boolean;
  error?: string;
  bytesUsed?: number;
  quotaWarning?: string;
}

function safeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    return null;
  }
  return null;
}

export function generateJournalId(prefix = 'trd'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function validateJournalTrade(raw: unknown): raw is JournalTradeRecord {
  if (!raw || typeof raw !== 'object') return false;
  const t = raw as Record<string, unknown>;
  return (
    typeof t.id === 'string' &&
    t.id.length > 0 &&
    typeof t.symbol === 'string' &&
    typeof t.direction === 'string' &&
    typeof t.entryTimestampMs === 'number' &&
    Number.isFinite(t.entryTimestampMs) &&
    typeof t.entryPrice === 'number' &&
    Number.isFinite(t.entryPrice) &&
    typeof t.positionSize === 'number' &&
    Number.isFinite(t.positionSize) &&
    Boolean(t.annotations && typeof t.annotations === 'object')
  );
}

export function loadJournalTrades(): { trades: JournalTradeRecord[]; warning: string | null } {
  const store = safeStorage();
  if (!store) return { trades: [], warning: 'Browser localStorage unavailable.' };
  try {
    const raw = store.getItem(JOURNAL_TRADES_KEY);
    if (!raw) return { trades: [], warning: null };
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return { trades: [], warning: 'Journal storage format invalid; existing data was not overwritten.' };
    }
    const valid = parsed.filter(validateJournalTrade).map((t) => recalculateTradeMetrics(t));
    const warning =
      valid.length !== parsed.length
        ? `Skipped ${parsed.length - valid.length} malformed journal record(s) on load.`
        : null;
    return { trades: valid, warning };
  } catch (err) {
    return {
      trades: [],
      warning: err instanceof Error ? `Failed to read journal trades: ${err.message}` : 'Failed to read journal trades.',
    };
  }
}

export function saveJournalTrades(trades: JournalTradeRecord[]): JournalWriteResult {
  const store = safeStorage();
  if (!store) return { ok: false, error: 'localStorage is unavailable.' };
  try {
    const payload = JSON.stringify(trades);
    store.setItem(JOURNAL_TRADES_KEY, payload);
    const bytesUsed = new Blob([payload]).size;
    return {
      ok: true,
      bytesUsed,
      quotaWarning:
        bytesUsed > STORAGE_SOFT_WARN_BYTES
          ? `Journal storage is ${(bytesUsed / 1_048_576).toFixed(2)} MB — export a JSON backup and trim large chart snapshots.`
          : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Journal write failed (quota exceeded?): ${err.message}` : 'Storage quota exceeded.',
    };
  }
}

export function loadJournalNotes(): JournalStandaloneNote[] {
  const store = safeStorage();
  if (!store) return [];
  try {
    const raw = store.getItem(JOURNAL_NOTES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((n) => n && typeof n.id === 'string' && typeof n.title === 'string') : [];
  } catch {
    return [];
  }
}

export function saveJournalNotes(notes: JournalStandaloneNote[]): JournalWriteResult {
  const store = safeStorage();
  if (!store) return { ok: false, error: 'localStorage is unavailable.' };
  try {
    const payload = JSON.stringify(notes);
    store.setItem(JOURNAL_NOTES_KEY, payload);
    return { ok: true, bytesUsed: new Blob([payload]).size };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to save journal notes.' };
  }
}

export function estimateJournalStorageBytes(): { tradesBytes: number; notesBytes: number; totalBytes: number } {
  const store = safeStorage();
  if (!store) return { tradesBytes: 0, notesBytes: 0, totalBytes: 0 };
  const t = store.getItem(JOURNAL_TRADES_KEY) || '';
  const n = store.getItem(JOURNAL_NOTES_KEY) || '';
  const tradesBytes = new Blob([t]).size;
  const notesBytes = new Blob([n]).size;
  return { tradesBytes, notesBytes, totalBytes: tradesBytes + notesBytes };
}

export function filterAndSortJournalTrades(
  trades: JournalTradeRecord[],
  filter: JournalFilterState
): JournalTradeRecord[] {
  const q = filter.search.trim().toLowerCase();
  const sym = filter.symbol.trim().toUpperCase();
  const strat = filter.strategy.trim().toLowerCase();
  const setup = filter.setup.trim().toLowerCase();
  const regime = filter.regime.trim().toLowerCase();
  const tag = filter.tag.trim().toLowerCase();
  const fromMs = filter.dateFrom ? Date.parse(filter.dateFrom) : null;
  const toMs = filter.dateTo ? Date.parse(filter.dateTo) + 86_400_000 : null;

  const filtered = trades.filter((t) => {
    if (filter.classifications.length > 0 && !filter.classifications.includes(t.classification)) return false;
    if (filter.statuses.length > 0 && !filter.statuses.includes(t.status)) return false;
    if (filter.direction !== 'ALL' && t.direction !== filter.direction) return false;
    if (filter.outcome !== 'ALL' && t.outcome !== filter.outcome) return false;
    if (filter.timeframe !== 'ALL' && t.timeframe !== filter.timeframe) return false;
    if (sym && !t.symbol.toUpperCase().includes(sym)) return false;
    if (strat && !t.strategyName.toLowerCase().includes(strat)) return false;
    if (setup && !t.setupCategory.toLowerCase().includes(setup)) return false;
    if (regime && !t.marketRegime.toLowerCase().includes(regime)) return false;
    if (tag && !t.tags.some((tg) => tg.toLowerCase().includes(tag))) return false;
    if (fromMs != null && Number.isFinite(fromMs) && t.entryTimestampMs < fromMs) return false;
    if (toMs != null && Number.isFinite(toMs) && t.entryTimestampMs > toMs) return false;
    if (q) {
      const hay = [
        t.symbol,
        t.exchange,
        t.strategyName,
        t.setupCategory,
        t.marketRegime,
        t.tags.join(' '),
        t.annotations.preTradeThesis,
        t.annotations.entryReasoning,
        t.annotations.postTradeReview,
        t.annotations.lessonsLearned,
        t.annotations.mistakesAndRuleViolations,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const dir = filter.sortDir === 'asc' ? 1 : -1;
  filtered.sort((a, b) => {
    if (filter.sortBy === 'symbol') return a.symbol.localeCompare(b.symbol) * dir;
    if (filter.sortBy === 'realizedPnl') return (a.realizedPnl - b.realizedPnl) * dir;
    if (filter.sortBy === 'realizedRMultiple') return ((a.realizedRMultiple ?? -999) - (b.realizedRMultiple ?? -999)) * dir;
    if (filter.sortBy === 'holdingTimeMs') return ((a.holdingTimeMs ?? 0) - (b.holdingTimeMs ?? 0)) * dir;
    return (a.entryTimestampMs - b.entryTimestampMs) * dir;
  });

  return filtered;
}

export function exportJournalTradesCsv(trades: JournalTradeRecord[]): string {
  const headers = [
    'id',
    'classification',
    'status',
    'outcome',
    'symbol',
    'exchange',
    'marketType',
    'direction',
    'timeframe',
    'entryTimestamp',
    'entryPrice',
    'exitTimestamp',
    'exitPrice',
    'positionSize',
    'remainingSize',
    'stopLoss',
    'takeProfit',
    'fees',
    'fundingCost',
    'realizedPnl',
    'realizedRMultiple',
    'strategyName',
    'setupCategory',
    'marketRegime',
    'tags',
    'notes',
  ];
  const esc = (v: unknown) => {
    let s = String(v ?? '');
    if (/^[\t\r ]*[=+@\t\r]|^[\t\r ]*-(?![0-9]+(?:\.[0-9]+)?$)/.test(s)) {
      s = `'${s}`;
    }
    return `"${s.replace(/"/g, '""')}"`;
  };
  const rows = trades.map((t) =>
    [
      t.id,
      t.classification,
      t.status,
      t.outcome,
      t.symbol,
      t.exchange,
      t.marketType,
      t.direction,
      t.timeframe,
      new Date(t.entryTimestampMs).toISOString(),
      t.entryPrice,
      t.exitTimestampMs ? new Date(t.exitTimestampMs).toISOString() : '',
      t.exitPrice ?? '',
      t.positionSize,
      t.remainingSize,
      t.stopLoss ?? '',
      t.takeProfit ?? '',
      t.fees,
      t.fundingCost,
      t.realizedPnl.toFixed(4),
      t.realizedRMultiple != null ? t.realizedRMultiple.toFixed(3) : '',
      t.strategyName,
      t.setupCategory,
      t.marketRegime,
      t.tags.join(';'),
      t.annotations.preTradeThesis,
    ]
      .map(esc)
      .join(',')
  );
  return [headers.join(','), ...rows].join('\n');
}

export function exportJournalBackupJson(
  trades: JournalTradeRecord[],
  notes: JournalStandaloneNote[]
): string {
  return JSON.stringify(
    {
      format: 'mevo_trading_journal_backup',
      schemaVersion: JOURNAL_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      tradesCount: trades.length,
      notesCount: notes.length,
      trades,
      notes,
    },
    null,
    2
  );
}

export function importJournalBackupJson(
  existingTrades: JournalTradeRecord[],
  existingNotes: JournalStandaloneNote[],
  rawJson: string
): {
  trades: JournalTradeRecord[];
  notes: JournalStandaloneNote[];
  importedTrades: number;
  importedNotes: number;
  skippedDuplicates: number;
  errors: string[];
} {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    const rawTrades = Array.isArray(parsed.trades) ? parsed.trades : [];
    const rawNotes = Array.isArray(parsed.notes) ? parsed.notes : [];
    const tradeIds = new Set(existingTrades.map((t) => t.id));
    const noteIds = new Set(existingNotes.map((n) => n.id));
    const newTrades: JournalTradeRecord[] = [];
    const newNotes: JournalStandaloneNote[] = [];
    let skipped = 0;
    const errors: string[] = [];

    rawTrades.forEach((rt, i) => {
      if (!validateJournalTrade(rt)) {
        errors.push(`Trade ${i + 1}: invalid schema.`);
        return;
      }
      if (tradeIds.has(rt.id)) {
        skipped++;
        return;
      }
      tradeIds.add(rt.id);
      newTrades.push(recalculateTradeMetrics({ ...rt, schemaVersion: JOURNAL_SCHEMA_VERSION }));
    });

    rawNotes.forEach((rn, i) => {
      if (!rn || typeof rn !== 'object' || typeof (rn as Record<string, unknown>).id !== 'string') {
        errors.push(`Note ${i + 1}: invalid schema.`);
        return;
      }
      const note = rn as JournalStandaloneNote;
      if (noteIds.has(note.id)) {
        skipped++;
        return;
      }
      noteIds.add(note.id);
      newNotes.push(note);
    });

    return {
      trades: [...newTrades, ...existingTrades],
      notes: [...newNotes, ...existingNotes],
      importedTrades: newTrades.length,
      importedNotes: newNotes.length,
      skippedDuplicates: skipped,
      errors,
    };
  } catch (err) {
    return {
      trades: existingTrades,
      notes: existingNotes,
      importedTrades: 0,
      importedNotes: 0,
      skippedDuplicates: 0,
      errors: [err instanceof Error ? err.message : 'Invalid JSON backup.'],
    };
  }
}
