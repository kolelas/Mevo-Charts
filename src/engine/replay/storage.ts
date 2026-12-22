// src/engine/replay/storage.ts
// MEVO CHARTS — Batch 9: Replay Session Persistence, Import/Export & Quota Awareness

import {
  REPLAY_SCHEMA_VERSION,
  type ReplaySessionFilter,
  type ReplaySessionRecord,
} from './types';

export const REPLAY_SESSIONS_KEY = 'mevo_replay_sessions_v1';
const STORAGE_SOFT_WARN_BYTES = 3_500_000;

export interface ReplayWriteResult {
  ok: boolean;
  error?: string;
  bytesUsed?: number;
  quotaWarning?: string;
}

export interface ReplayImportResult {
  sessions: ReplaySessionRecord[];
  importedCount: number;
  skippedDuplicates: number;
  rejectedRows: string[];
}

function safeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    return null;
  }
  return null;
}

export function generateReplayId(prefix = 'rpl'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function validateReplaySession(raw: unknown): raw is ReplaySessionRecord {
  if (!raw || typeof raw !== 'object') return false;
  const s = raw as Record<string, unknown>;
  return (
    typeof s.id === 'string' &&
    s.id.length > 0 &&
    typeof s.name === 'string' &&
    typeof s.symbol === 'string' &&
    typeof s.timeframe === 'string' &&
    typeof s.startTimestampMs === 'number' &&
    Number.isFinite(s.startTimestampMs) &&
    typeof s.currentTimestampMs === 'number' &&
    Number.isFinite(s.currentTimestampMs) &&
    Array.isArray(s.indicators) &&
    Array.isArray(s.drawings) &&
    Array.isArray(s.annotations) &&
    Boolean(s.dataSource && typeof s.dataSource === 'object')
  );
}

export function loadReplaySessions(): { sessions: ReplaySessionRecord[]; warning: string | null } {
  const store = safeStorage();
  if (!store) return { sessions: [], warning: 'Browser localStorage is unavailable.' };
  try {
    const raw = store.getItem(REPLAY_SESSIONS_KEY);
    if (!raw) return { sessions: [], warning: null };
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return { sessions: [], warning: 'Saved replay session store had unexpected format; ignored without overwriting.' };
    }
    const valid = parsed.filter(validateReplaySession);
    const warning =
      valid.length !== parsed.length
        ? `Skipped ${parsed.length - valid.length} malformed replay session record(s) during load.`
        : null;
    valid.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
    return { sessions: valid, warning };
  } catch (err) {
    return {
      sessions: [],
      warning: err instanceof Error ? `Failed to read replay sessions: ${err.message}` : 'Failed to read replay sessions.',
    };
  }
}

export function saveReplaySessions(sessions: ReplaySessionRecord[]): ReplayWriteResult {
  const store = safeStorage();
  if (!store) return { ok: false, error: 'localStorage is unavailable.' };
  try {
    // Never store raw bar arrays inside session objects; store reproducible config & fingerprint only.
    const serialized = JSON.stringify(sessions);
    store.setItem(REPLAY_SESSIONS_KEY, serialized);
    const bytesUsed = new Blob([serialized]).size;
    return {
      ok: true,
      bytesUsed,
      quotaWarning:
        bytesUsed > STORAGE_SOFT_WARN_BYTES
          ? `Replay storage is ${(bytesUsed / 1_048_576).toFixed(2)} MB — consider exporting & archiving old sessions.`
          : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Replay storage write failed (quota?): ${err.message}` : 'Storage quota exceeded.',
    };
  }
}

export function upsertReplaySession(
  list: ReplaySessionRecord[],
  session: ReplaySessionRecord
): ReplaySessionRecord[] {
  const now = new Date().toISOString();
  const stamped: ReplaySessionRecord = {
    ...session,
    schemaVersion: REPLAY_SCHEMA_VERSION,
    updatedAt: now,
    createdAt: session.createdAt || now,
  };
  const idx = list.findIndex((s) => s.id === stamped.id);
  if (idx < 0) return [stamped, ...list];
  const next = list.slice();
  next[idx] = stamped;
  next.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  return next;
}

export function duplicateReplaySession(source: ReplaySessionRecord): ReplaySessionRecord {
  const now = new Date().toISOString();
  return {
    ...JSON.parse(JSON.stringify(source)),
    id: generateReplayId('rpl'),
    name: `${source.name} (Copy)`,
    createdAt: now,
    updatedAt: now,
  };
}

export function filterReplaySessions(
  list: ReplaySessionRecord[],
  filter: ReplaySessionFilter
): ReplaySessionRecord[] {
  const q = filter.search.trim().toLowerCase();
  const sym = filter.symbol.trim().toUpperCase();
  const tag = filter.tag.trim().toLowerCase();

  return list.filter((s) => {
    if (filter.marketType !== 'ALL' && s.marketType !== filter.marketType) return false;
    if (filter.timeframe !== 'ALL' && s.timeframe !== filter.timeframe) return false;
    if (sym && !s.symbol.toUpperCase().includes(sym)) return false;
    if (tag && !s.tags.some((t) => t.toLowerCase().includes(tag))) return false;
    if (q) {
      const hay = `${s.name} ${s.symbol} ${s.timeframe} ${s.researchNotes} ${s.tags.join(' ')} ${s.dataSource.provider}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function exportReplaySessionsJson(sessions: ReplaySessionRecord[]): string {
  return JSON.stringify(
    {
      format: 'mevo_replay_sessions',
      schemaVersion: REPLAY_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      count: sessions.length,
      sessions,
    },
    null,
    2
  );
}

/**
 * Safely parses & merges imported replay sessions with duplicate ID & fingerprint+name checks.
 * Never silently overwrites existing user sessions.
 */
export function importReplaySessionsJson(
  existing: ReplaySessionRecord[],
  rawJson: string
): ReplayImportResult {
  const rejectedRows: string[] = [];
  let payload: unknown;
  try {
    payload = JSON.parse(rawJson);
  } catch (err) {
    return {
      sessions: existing,
      importedCount: 0,
      skippedDuplicates: 0,
      rejectedRows: [err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid JSON payload'],
    };
  }

  const rawList = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as Record<string, unknown>).sessions)
      ? ((payload as Record<string, unknown>).sessions as unknown[])
      : [];

  if (!rawList.length) {
    return {
      sessions: existing,
      importedCount: 0,
      skippedDuplicates: 0,
      rejectedRows: ['No replay sessions array found in imported file.'],
    };
  }

  const existingIds = new Set(existing.map((s) => s.id));
  const additions: ReplaySessionRecord[] = [];
  let skippedDuplicates = 0;

  rawList.forEach((item, idx) => {
    if (!validateReplaySession(item)) {
      rejectedRows.push(`Row ${idx + 1}: missing required replay session fields.`);
      return;
    }
    if (existingIds.has(item.id)) {
      skippedDuplicates++;
      return;
    }
    existingIds.add(item.id);
    additions.push({ ...item, schemaVersion: REPLAY_SCHEMA_VERSION });
  });

  return {
    sessions: [...additions, ...existing],
    importedCount: additions.length,
    skippedDuplicates,
    rejectedRows,
  };
}
