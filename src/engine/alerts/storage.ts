import type { AlertItem, MarketType, Timeframe } from '../../types/mevo';
import {
  createConditionGroup,
  createConditionLeaf,
  DEFAULT_ALERT_DELIVERY,
  DEFAULT_NOTIFICATION_PREFS,
} from './catalog';
import {
  ALERT_SCHEMA_VERSION,
  type AlertArchiveExportV1,
  type AlertConditionId,
  type AlertNotification,
  type AlertStorageAdapter,
  type AlertStorageLoadResult,
  type AlertTriggerEvent,
  type AlertWriteResult,
  type InstitutionalAlert,
  type NotificationPreferences,
} from './types';
import { validateAlertDefinition } from './validator';

export const LEGACY_ALERTS_KEY = 'mevo_alerts_v2';
export const INSTITUTIONAL_ALERTS_KEY = 'mevo_alerts_v3';
export const ALERT_HISTORY_KEY = 'mevo_alert_history_v1';
export const ALERT_NOTIFICATIONS_KEY = 'mevo_alert_notifications_v1';
export const ALERT_PREFS_KEY = 'mevo_alert_prefs_v1';

const MAX_TRIGGER_HISTORY = 300;
const MAX_NOTIFICATIONS = 200;

function safeLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    return null;
  }
  return null;
}

function writeJson(key: string, value: unknown, label: string): AlertWriteResult {
  const s = safeLocalStorage();
  if (!s) {
    return { ok: false, error: `Browser localStorage unavailable — ${label} stored in session memory only.` };
  }
  try {
    s.setItem(key, JSON.stringify(value));
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Quota exceeded';
    return { ok: false, error: `Failed to persist ${label} (${msg}).` };
  }
}

export function migrateLegacyAlertItem(
  item: AlertItem,
  defaultMarket: MarketType = 'spot',
  defaultTf: Timeframe = '1h'
): InstitutionalAlert {
  const now = Date.now();
  const condStr = (item.cond || '').trim();
  let condId: AlertConditionId = 'price_cross_above';
  if (condStr === 'Price Below') condId = 'price_below';
  else if (condStr === 'Price Above') condId = 'price_above';
  else if (condStr === 'RSI Above') condId = 'rsi_above';
  else if (condStr === 'RSI Below') condId = 'rsi_below';
  else if (condStr === 'VWAP Cross') condId = 'vwap_cross_above';

  const leaf = createConditionLeaf(condId, defaultTf, {
    threshold: Number.isFinite(Number(item.val)) ? Number(item.val) : 0,
    evalTiming: condId.startsWith('price_') ? 'intrabar' : 'closed_bar',
  });

  return {
    id: `alt_v2_${String(item.id)}`,
    schemaVersion: ALERT_SCHEMA_VERSION,
    name: `${item.sym} · ${condStr || 'Alert'} ${condStr === 'VWAP Cross' ? '' : item.val}`.trim(),
    note: item.note || `Migrated from legacy alert (${item.ts || ''})`,
    status: item.status === 'TRIGGERED' ? 'triggered' : 'active',
    priority: 'medium',
    target: {
      mode: 'single',
      symbol: (item.sym || 'BTCUSDT').toUpperCase(),
      marketType: defaultMarket,
    },
    rootGroup: createConditionGroup('AND', [leaf]),
    frequency: 'once',
    cooldownSeconds: 60,
    maxTriggers: 1,
    expiresAtMs: null,
    delivery: { ...DEFAULT_ALERT_DELIVERY },
    createdAtMs: typeof item.id === 'number' && item.id > 1_000_000_000_000 ? item.id : now,
    updatedAtMs: now,
    lastTriggeredAtMs: item.status === 'TRIGGERED' ? now : null,
    lastTriggeredSymbol: item.status === 'TRIGGERED' ? item.sym : null,
    lastTriggeredPrice: item.status === 'TRIGGERED' ? Number(item.val) || null : null,
    triggerCount: item.status === 'TRIGGERED' ? 1 : 0,
    sourceOrigin: 'migrated_v2',
    runtimeState: {},
  };
}

export class LocalAlertStorageAdapter implements AlertStorageAdapter {
  readonly kind = 'localStorage';

  loadAll(): AlertStorageLoadResult {
    const s = safeLocalStorage();
    if (!s) {
      return {
        alerts: [],
        history: [],
        notifications: [],
        preferences: { ...DEFAULT_NOTIFICATION_PREFS },
        migratedLegacyCount: 0,
        warning: 'Browser localStorage is unavailable; alerts persist for this session only.',
      };
    }

    let alerts: InstitutionalAlert[] = [];
    let migratedLegacyCount = 0;
    const warnings: string[] = [];

    try {
      const rawV3 = s.getItem(INSTITUTIONAL_ALERTS_KEY);
      if (rawV3) {
        const parsed = JSON.parse(rawV3);
        if (Array.isArray(parsed)) {
          alerts = parsed.filter((a) => a && typeof a.id === 'string' && a.rootGroup && a.target);
        }
      }
    } catch {
      warnings.push('Corrupt institutional alerts payload encountered in localStorage.');
    }

    // Safely migrate any legacy mevo_alerts_v2 records not yet present in mevo_alerts_v3
    try {
      const rawV2 = s.getItem(LEGACY_ALERTS_KEY);
      if (rawV2) {
        const parsedV2 = JSON.parse(rawV2);
        if (Array.isArray(parsedV2)) {
          const existingIds = new Set(alerts.map((a) => a.id));
          for (const leg of parsedV2 as AlertItem[]) {
            if (!leg || !leg.sym) continue;
            const migratedId = `alt_v2_${String(leg.id)}`;
            if (existingIds.has(migratedId)) continue;
            const converted = migrateLegacyAlertItem(leg);
            alerts.push(converted);
            existingIds.add(migratedId);
            migratedLegacyCount++;
          }
          if (migratedLegacyCount > 0) {
            const write = writeJson(INSTITUTIONAL_ALERTS_KEY, alerts, 'migrated alerts');
            if (!write.ok && write.error) warnings.push(write.error);
          }
        }
      }
    } catch {
      warnings.push('Could not inspect legacy mevo_alerts_v2 records.');
    }

    let history: AlertTriggerEvent[] = [];
    try {
      const rawH = s.getItem(ALERT_HISTORY_KEY);
      const parsedH = rawH ? JSON.parse(rawH) : [];
      if (Array.isArray(parsedH)) history = parsedH;
    } catch {
      // keep empty
    }

    let notifications: AlertNotification[] = [];
    try {
      const rawN = s.getItem(ALERT_NOTIFICATIONS_KEY);
      const parsedN = rawN ? JSON.parse(rawN) : [];
      if (Array.isArray(parsedN)) notifications = parsedN;
    } catch {
      // keep empty
    }

    let preferences: NotificationPreferences = { ...DEFAULT_NOTIFICATION_PREFS };
    try {
      const rawP = s.getItem(ALERT_PREFS_KEY);
      if (rawP) {
        const parsedP = JSON.parse(rawP) as Partial<NotificationPreferences>;
        preferences = { ...DEFAULT_NOTIFICATION_PREFS, ...parsedP };
      }
    } catch {
      // keep defaults
    }

    return {
      alerts,
      history,
      notifications,
      preferences,
      migratedLegacyCount,
      ...(warnings.length ? { warning: warnings.join(' ') } : {}),
    };
  }

  saveAlerts(alerts: InstitutionalAlert[]): AlertWriteResult {
    return writeJson(INSTITUTIONAL_ALERTS_KEY, alerts, 'alerts');
  }

  saveHistory(history: AlertTriggerEvent[]): AlertWriteResult {
    return writeJson(ALERT_HISTORY_KEY, history.slice(0, MAX_TRIGGER_HISTORY), 'alert trigger history');
  }

  saveNotifications(notifications: AlertNotification[]): AlertWriteResult {
    return writeJson(ALERT_NOTIFICATIONS_KEY, notifications.slice(0, MAX_NOTIFICATIONS), 'notifications');
  }

  savePreferences(prefs: NotificationPreferences): AlertWriteResult {
    return writeJson(ALERT_PREFS_KEY, prefs, 'notification preferences');
  }
}

export function exportAlertsArchiveJson(alerts: InstitutionalAlert[], historyCount = 0): string {
  const payload: AlertArchiveExportV1 = {
    archiveFormat: 'mevo-alerts-archive-v1',
    schemaVersion: ALERT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    alerts: alerts.map((a) => ({
      ...a,
      runtimeState: {},
    })),
    historyCount,
  };
  return JSON.stringify(payload, null, 2);
}

export interface ParsedAlertImportResult {
  ok: true;
  alerts: InstitutionalAlert[];
  rejectedCount: number;
  warnings: string[];
}

export function parseAlertsArchiveJson(rawJson: string): ParsedAlertImportResult | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson.trim());
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid JSON file' };
  }

  let candidateList: unknown[] = [];
  if (Array.isArray(parsed)) {
    candidateList = parsed;
  } else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { alerts?: unknown }).alerts)) {
    candidateList = (parsed as { alerts: unknown[] }).alerts;
  } else {
    return { ok: false, error: 'Expected mevo-alerts-archive-v1 object or array of alerts.' };
  }

  const validAlerts: InstitutionalAlert[] = [];
  const warnings: string[] = [];
  let rejectedCount = 0;

  for (const item of candidateList) {
    if (!item || typeof item !== 'object') {
      rejectedCount++;
      continue;
    }
    const obj = item as Partial<InstitutionalAlert> & Partial<AlertItem>;
    // Support importing legacy AlertItem array too
    let normalized: InstitutionalAlert;
    if ('sym' in obj && !('rootGroup' in obj)) {
      normalized = migrateLegacyAlertItem(obj as AlertItem);
    } else {
      const now = Date.now();
      normalized = {
        id: typeof obj.id === 'string' && obj.id ? obj.id : `alt_imp_${now.toString(36)}_${validAlerts.length}`,
        schemaVersion: ALERT_SCHEMA_VERSION,
        name: String(obj.name || 'Imported Alert'),
        note: String(obj.note || ''),
        status:
          obj.status === 'active' ||
          obj.status === 'triggered' ||
          obj.status === 'paused' ||
          obj.status === 'expired' ||
          obj.status === 'cancelled'
            ? obj.status
            : 'paused',
        priority: obj.priority || 'medium',
        target: obj.target || { mode: 'single', symbol: 'BTCUSDT', marketType: 'spot' },
        rootGroup: obj.rootGroup || createConditionGroup('AND', []),
        frequency: obj.frequency || 'once',
        cooldownSeconds: Number(obj.cooldownSeconds) || 60,
        maxTriggers: obj.maxTriggers ?? null,
        expiresAtMs: obj.expiresAtMs ?? null,
        delivery: { ...DEFAULT_ALERT_DELIVERY, ...(obj.delivery || {}) },
        createdAtMs: Number(obj.createdAtMs) || now,
        updatedAtMs: now,
        triggerCount: Number(obj.triggerCount) || 0,
        sourceOrigin: 'imported',
        runtimeState: {},
      };
    }

    const val = validateAlertDefinition(normalized);
    if (!val.valid) {
      rejectedCount++;
      warnings.push(`Skipped "${normalized.name}": ${val.errors[0]}`);
      continue;
    }
    validAlerts.push(normalized);
  }

  if (!validAlerts.length) {
    return {
      ok: false,
      error: warnings[0] || 'No valid alerts found in imported JSON.',
    };
  }

  return {
    ok: true,
    alerts: validAlerts,
    rejectedCount,
    warnings,
  };
}
