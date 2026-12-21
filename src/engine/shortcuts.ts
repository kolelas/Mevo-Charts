/**
 * MEVO Charts — Keyboard Shortcut Registry, Conflict Detection & Event Guards
 *
 * Guards editable inputs and CodeMirror editors strictly so typing in Script
 * Studio, search bars, or modals never triggers chart hotkeys.
 */

import type { ShortcutBinding } from '../types/mevo';

const STORAGE_KEY = 'mevo_shortcuts_v1';

export const DEFAULT_SHORTCUTS: ShortcutBinding[] = [
  // Tools
  { id: 'tool_cursor', label: 'Select / Crosshair', category: 'Tools', key: 'Escape', defaultKey: 'Escape' },
  { id: 'tool_trend', label: 'Trendline', category: 'Tools', key: 'Alt+T', defaultKey: 'Alt+T' },
  { id: 'tool_hline', label: 'Horizontal Line', category: 'Tools', key: 'Alt+H', defaultKey: 'Alt+H' },
  { id: 'tool_vline', label: 'Vertical Line', category: 'Tools', key: 'Alt+V', defaultKey: 'Alt+V' },
  { id: 'tool_rect', label: 'Rectangle', category: 'Tools', key: 'Alt+R', defaultKey: 'Alt+R' },
  { id: 'tool_fib', label: 'Fib Retracement', category: 'Tools', key: 'Alt+F', defaultKey: 'Alt+F' },
  { id: 'tool_text', label: 'Text Annotation', category: 'Tools', key: 'Alt+X', defaultKey: 'Alt+X' },
  { id: 'toggle_magnet', label: 'Cycle Magnet Mode', category: 'Tools', key: 'Alt+M', defaultKey: 'Alt+M' },

  // Edit
  { id: 'undo', label: 'Undo Drawing Action', category: 'Edit', key: 'Ctrl+Z', defaultKey: 'Ctrl+Z' },
  { id: 'redo', label: 'Redo Drawing Action', category: 'Edit', key: 'Ctrl+Y', defaultKey: 'Ctrl+Y' },
  { id: 'copy_drawing', label: 'Copy Selected Drawing', category: 'Edit', key: 'Ctrl+C', defaultKey: 'Ctrl+C' },
  { id: 'paste_drawing', label: 'Paste Drawing', category: 'Edit', key: 'Ctrl+V', defaultKey: 'Ctrl+V' },
  { id: 'delete_drawing', label: 'Delete Selected Drawing', category: 'Edit', key: 'Delete', defaultKey: 'Delete' },

  // Chart Navigation & Scaling
  { id: 'zoom_in', label: 'Zoom In', category: 'Chart', key: '=', defaultKey: '=' },
  { id: 'zoom_out', label: 'Zoom Out', category: 'Chart', key: '-', defaultKey: '-' },
  { id: 'reset_view', label: 'Reset Price & Time Scale', category: 'Chart', key: 'Alt+0', defaultKey: 'Alt+0' },
  { id: 'latest_bar', label: 'Return to Latest Bar', category: 'Chart', key: 'End', defaultKey: 'End' },
  { id: 'pan_left', label: 'Step Range Left', category: 'Chart', key: 'ArrowLeft', defaultKey: 'ArrowLeft' },
  { id: 'pan_right', label: 'Step Range Right', category: 'Chart', key: 'ArrowRight', defaultKey: 'ArrowRight' },

  // View & Modals
  { id: 'toggle_maximize', label: 'Maximize / Restore Chart', category: 'View', key: 'Alt+Enter', defaultKey: 'Alt+Enter' },
  { id: 'toggle_drawings', label: 'Toggle Drawings Visibility', category: 'View', key: 'Alt+D', defaultKey: 'Alt+D' },
  { id: 'open_indicators', label: 'Open Indicators Modal', category: 'View', key: 'Alt+I', defaultKey: 'Alt+I' },
  { id: 'open_shortcuts', label: 'Open Shortcuts Reference', category: 'View', key: '?', defaultKey: '?' },
];

export function loadShortcuts(): ShortcutBinding[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SHORTCUTS.map((s) => ({ ...s }));
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_SHORTCUTS.map((s) => ({ ...s }));
    const overrides = new Map<string, string>();
    for (const item of parsed) {
      if (item && typeof item.id === 'string' && typeof item.key === 'string') {
        overrides.set(item.id, item.key);
      }
    }
    return DEFAULT_SHORTCUTS.map((def) => ({
      ...def,
      key: overrides.get(def.id) ?? def.defaultKey,
    }));
  } catch {
    return DEFAULT_SHORTCUTS.map((s) => ({ ...s }));
  }
}

export function saveShortcuts(bindings: ShortcutBinding[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(bindings.map(({ id, key }) => ({ id, key }))));
  } catch {
    // ignore storage errors
  }
}

export function normalizeKeyCombo(combo: string): string {
  const parts = combo
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  const mods: string[] = [];
  let main = '';
  for (const p of parts) {
    const low = p.toLowerCase();
    if (low === 'ctrl' || low === 'cmd' || low === 'meta' || low === 'control') {
      if (!mods.includes('Ctrl')) mods.push('Ctrl');
    } else if (low === 'alt' || low === 'option') {
      if (!mods.includes('Alt')) mods.push('Alt');
    } else if (low === 'shift') {
      if (!mods.includes('Shift')) mods.push('Shift');
    } else {
      main = p.length === 1 ? p.toUpperCase() : p;
    }
  }
  return [...mods, main].filter(Boolean).join('+');
}

export function formatShortcutEvent(e: KeyboardEvent): string | null {
  const k = e.key;
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(k)) return null;
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey && k.length > 1) parts.push('Shift');
  else if (e.shiftKey && k !== '?' && k !== '+') {
    // Preserve Shift on letter combos like Ctrl+Shift+Z
    if (e.ctrlKey || e.metaKey || e.altKey) parts.push('Shift');
  }
  const main = k === ' ' ? 'Space' : k.length === 1 ? k.toUpperCase() : k;
  parts.push(main);
  return parts.join('+');
}

export function matchesShortcutEvent(e: KeyboardEvent, combo: string): boolean {
  if (!combo) return false;
  const norm = normalizeKeyCombo(combo);
  const wantParts = norm.split('+');
  const wantCtrl = wantParts.includes('Ctrl');
  const wantAlt = wantParts.includes('Alt');
  const wantShift = wantParts.includes('Shift');
  const wantKey = wantParts[wantParts.length - 1];

  const hasCtrl = e.ctrlKey || e.metaKey;
  if (hasCtrl !== wantCtrl) return false;
  if (e.altKey !== wantAlt) return false;

  // Special handling for characters like '?' where Shift is implicit
  if (wantKey === '?') return e.key === '?';
  if (wantKey === '=') return (e.key === '=' || e.key === '+') && !wantCtrl && !wantAlt;
  if (wantKey === '-') return e.key === '-' && !wantCtrl && !wantAlt;

  if (wantShift !== e.shiftKey) return false;
  const pressed = e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  return pressed === wantKey;
}

export function detectShortcutConflicts(bindings: ShortcutBinding[]): Record<string, string[]> {
  const byCombo = new Map<string, string[]>();
  for (const b of bindings) {
    if (!b.key) continue;
    const norm = normalizeKeyCombo(b.key);
    const list = byCombo.get(norm) || [];
    list.push(b.id);
    byCombo.set(norm, list);
  }
  const conflicts: Record<string, string[]> = {};
  for (const [combo, ids] of byCombo.entries()) {
    if (ids.length > 1) conflicts[combo] = ids;
  }
  return conflicts;
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  if (target.closest('.cm-editor, [contenteditable="true"], [role="textbox"]')) return true;
  return false;
}
