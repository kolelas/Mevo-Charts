// src/engine/calendar/storage.ts
// MEVO CHARTS — Economic Calendar Local Persistence

import { CalendarEventAlertConfig, CalendarFilterOptions, CalendarSavedPreset } from './types';

const STORAGE_KEYS = {
  FILTERS: 'mevo_calendar_filters_v1',
  PRESETS: 'mevo_calendar_presets_v1',
  ALERTS: 'mevo_calendar_alerts_v1',
  NOTES: 'mevo_calendar_notes_v1',
  SETTINGS: 'mevo_calendar_settings_v1'
};

export const DEFAULT_CALENDAR_FILTERS: CalendarFilterOptions = {
  timeRange: 'this_week',
  impacts: ['high', 'medium', 'low'],
  currencies: ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'AUD', 'NZD', 'CHF', 'ZAR', 'CNY', 'CRYPTO'],
  categories: ['monetary_policy', 'inflation', 'employment', 'growth', 'trade', 'housing', 'consumer', 'crypto_event', 'commodities', 'other'],
  search: '',
  onlyWithSurprise: false
};

export function loadCalendarFilters(): CalendarFilterOptions {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.FILTERS);
    if (!raw) return DEFAULT_CALENDAR_FILTERS;
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_CALENDAR_FILTERS, ...parsed };
  } catch (e) {
    console.warn('[CalendarStorage] Failed to load filters:', e);
    return DEFAULT_CALENDAR_FILTERS;
  }
}

export function saveCalendarFilters(filters: CalendarFilterOptions): void {
  try {
    localStorage.setItem(STORAGE_KEYS.FILTERS, JSON.stringify(filters));
  } catch (e) {
    console.warn('[CalendarStorage] Failed to save filters:', e);
  }
}

export function loadCalendarEventAlerts(): CalendarEventAlertConfig[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.ALERTS);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch (e) {
    console.warn('[CalendarStorage] Failed to load alerts:', e);
    return [];
  }
}

export function saveCalendarEventAlerts(alerts: CalendarEventAlertConfig[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.ALERTS, JSON.stringify(alerts));
  } catch (e) {
    console.warn('[CalendarStorage] Failed to save alerts:', e);
  }
}

export function loadEventNotes(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.NOTES);
    if (!raw) return {};
    return JSON.parse(raw);
  } catch (e) {
    console.warn('[CalendarStorage] Failed to load event notes:', e);
    return {};
  }
}

export function saveEventNote(eventId: string, note: string): void {
  try {
    const notes = loadEventNotes();
    if (!note.trim()) {
      delete notes[eventId];
    } else {
      notes[eventId] = note.trim();
    }
    localStorage.setItem(STORAGE_KEYS.NOTES, JSON.stringify(notes));
  } catch (e) {
    console.warn('[CalendarStorage] Failed to save event note:', e);
  }
}

export function loadCalendarPresets(): CalendarSavedPreset[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.PRESETS);
    if (!raw) {
      return [
        {
          id: 'preset_high_impact_usd',
          name: 'High Impact USD & Macro',
          filters: {
            ...DEFAULT_CALENDAR_FILTERS,
            impacts: ['high'],
            currencies: ['USD', 'EUR', 'GBP']
          }
        },
        {
          id: 'preset_central_banks',
          name: 'Central Bank Decisions',
          filters: {
            ...DEFAULT_CALENDAR_FILTERS,
            categories: ['monetary_policy'],
            impacts: ['high', 'medium']
          }
        },
        {
          id: 'preset_zar_focus',
          name: 'South Africa & Emerging Markets',
          filters: {
            ...DEFAULT_CALENDAR_FILTERS,
            currencies: ['ZAR', 'USD']
          }
        }
      ];
    }
    return JSON.parse(raw);
  } catch (e) {
    console.warn('[CalendarStorage] Failed to load presets:', e);
    return [];
  }
}

export function saveCalendarPresets(presets: CalendarSavedPreset[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.PRESETS, JSON.stringify(presets));
  } catch (e) {
    console.warn('[CalendarStorage] Failed to save presets:', e);
  }
}
