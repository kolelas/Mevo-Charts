// src/engine/fundamentals/storage.ts
// MEVO CHARTS — Fundamentals Local Storage

const STORAGE_KEYS = {
  NOTES: 'mevo_fundamentals_notes_v1',
  WATCHLIST_PREFERENCES: 'mevo_fundamentals_prefs_v1'
};

export function loadFundamentalNotes(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.NOTES);
    if (!raw) return {};
    return JSON.parse(raw);
  } catch (e) {
    return {};
  }
}

export function saveFundamentalNote(symbol: string, note: string): void {
  try {
    const notes = loadFundamentalNotes();
    if (!note.trim()) {
      delete notes[symbol.toUpperCase()];
    } else {
      notes[symbol.toUpperCase()] = note.trim();
    }
    localStorage.setItem(STORAGE_KEYS.NOTES, JSON.stringify(notes));
  } catch (e) {
    console.warn('[FundamentalsStorage] Failed to save note:', e);
  }
}
