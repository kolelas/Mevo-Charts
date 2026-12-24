/**
 * MEVO Charts — Persistent Drawing Favorites Store
 *
 * Stores ordered canonical tool IDs from `DRAWING_TOOL_CATALOG` /
 * `TOOLBOX_ENTRY_MAP` only. Unsupported entries and unknown/stale IDs are
 * automatically stripped on load and sanitize.
 */

import { TOOLBOX_ENTRY_MAP } from './catalog';

export const DRAWING_FAVORITES_KEY = 'mevo_drawing_favorites_v1';

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function getStorage(custom?: StorageLike | null): StorageLike | null {
  if (custom !== undefined) return custom;
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    return null;
  }
  return null;
}

export function isValidFavoriteId(id: string): boolean {
  const entry = TOOLBOX_ENTRY_MAP[id];
  return Boolean(entry && entry.kind !== 'unsupported');
}

export function sanitizeFavoriteIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    if (seen.has(item)) continue;
    if (!isValidFavoriteId(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

export function loadDrawingFavorites(storage?: StorageLike | null): string[] {
  const st = getStorage(storage);
  if (!st) return [];
  try {
    const raw = st.getItem(DRAWING_FAVORITES_KEY);
    if (!raw) return [];
    return sanitizeFavoriteIds(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveDrawingFavorites(ids: string[], storage?: StorageLike | null): string[] {
  const clean = sanitizeFavoriteIds(ids);
  const st = getStorage(storage);
  if (st) {
    try {
      st.setItem(DRAWING_FAVORITES_KEY, JSON.stringify(clean));
    } catch {
      // ignore storage quota errors
    }
  }
  return clean;
}

export function toggleDrawingFavorite(current: string[], id: string): string[] {
  if (!isValidFavoriteId(id)) return sanitizeFavoriteIds(current);
  const clean = sanitizeFavoriteIds(current);
  if (clean.includes(id)) {
    return clean.filter((x) => x !== id);
  }
  return [...clean, id];
}

export function reorderDrawingFavorites(current: string[], fromIndex: number, toIndex: number): string[] {
  const clean = sanitizeFavoriteIds(current);
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= clean.length ||
    toIndex >= clean.length ||
    fromIndex === toIndex
  ) {
    return clean;
  }
  const next = clean.slice();
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}
