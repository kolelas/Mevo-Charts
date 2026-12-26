/**
 * MEVO Charts — Module-Level Indicator Defaults Store
 * Stores reusable per-indicator defaults (period, color, width) applied ONLY to
 * newly added indicators without mutating existing indicator instances on any chart.
 */

import type { IndicatorConfig, IndicatorMeta } from '../types/mevo';
import { normalizeIndicatorId } from './indicators';

export const INDICATOR_DEFAULTS_KEY = 'mevo_indicator_defaults_v1';

export interface IndicatorStyleDefault {
  period?: number;
  color?: string;
  width?: number;
}

export type IndicatorDefaultsMap = Record<string, IndicatorStyleDefault>;

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

function safeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    return null;
  }
  return null;
}

export function sanitizeIndicatorDefaults(raw: unknown): IndicatorDefaultsMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: IndicatorDefaultsMap = {};
  for (const [rawId, val] of Object.entries(raw as Record<string, unknown>)) {
    const id = normalizeIndicatorId(rawId);
    if (!id || typeof val !== 'object' || !val || Array.isArray(val)) continue;
    const obj = val as Record<string, unknown>;
    const entry: IndicatorStyleDefault = {};
    if (typeof obj.period === 'number' && Number.isFinite(obj.period) && obj.period >= 1 && obj.period <= 500) {
      entry.period = Math.round(obj.period);
    }
    if (typeof obj.color === 'string' && HEX_COLOR_RE.test(obj.color.trim())) {
      entry.color = obj.color.trim();
    }
    if (typeof obj.width === 'number' && Number.isFinite(obj.width) && obj.width >= 0.5 && obj.width <= 6) {
      entry.width = Number(obj.width.toFixed(2));
    }
    if (Object.keys(entry).length > 0) out[id] = entry;
  }
  return out;
}

export function loadIndicatorDefaults(): IndicatorDefaultsMap {
  const s = safeStorage();
  if (!s) return {};
  try {
    const raw = s.getItem(INDICATOR_DEFAULTS_KEY);
    if (!raw) return {};
    return sanitizeIndicatorDefaults(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function saveIndicatorDefault(id: string, def: IndicatorStyleDefault): IndicatorDefaultsMap {
  const current = loadIndicatorDefaults();
  const sanitized = sanitizeIndicatorDefaults({ [id]: def });
  if (!sanitized[id]) return current;
  const next: IndicatorDefaultsMap = { ...current, [id]: sanitized[id] };
  const s = safeStorage();
  if (s) {
    try {
      s.setItem(INDICATOR_DEFAULTS_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota / restricted storage errors
    }
  }
  return next;
}

export function resetIndicatorDefault(id: string): IndicatorDefaultsMap {
  const current = loadIndicatorDefaults();
  if (!(id in current)) return current;
  const next: IndicatorDefaultsMap = { ...current };
  delete next[id];
  const s = safeStorage();
  if (s) {
    try {
      s.setItem(INDICATOR_DEFAULTS_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota errors
    }
  }
  return next;
}

export function resetAllIndicatorDefaults(): void {
  const s = safeStorage();
  if (!s) return;
  try {
    s.removeItem(INDICATOR_DEFAULTS_KEY);
  } catch {
    // Ignore quota errors
  }
}

/**
 * Resolves the initial config for a newly added indicator using optional module defaults.
 * Never mutates existing indicators on the chart.
 */
export function resolveNewIndicatorConfig(
  meta: Pick<IndicatorMeta, 'id' | 'period' | 'color'>,
  defaults: IndicatorDefaultsMap,
  uid: string
): IndicatorConfig {
  const canonId = normalizeIndicatorId(meta.id);
  const d = defaults[canonId];
  return {
    uid,
    id: canonId,
    period: meta.period > 0 ? (d?.period ?? meta.period) : 0,
    color: d?.color ?? meta.color,
    width: d?.width ?? 1.3,
    visible: true,
  };
}
