/**
 * MEVO Charts — Chart Templates & Presets Store
 *
 * Distinct from full Workspaces: templates capture reusable visual & indicator
 * styling for a single chart without overwriting workspace layouts, symbol lists,
 * drawings, or runtime connection state.
 */

import type { ChartConfig, ChartTemplateRecord } from '../types/mevo';

const STORAGE_KEY = 'mevo_chart_templates_v1';

export const BUILTIN_TEMPLATES: ChartTemplateRecord[] = [
  {
    id: 'tpl_mevo_default',
    name: 'MEVO Default',
    schemaVersion: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    isDefault: true,
    chartType: 'candle',
    appearance: {
      bullColor: '#2EC4B6',
      bearColor: '#E05A5A',
      bgColor: '#0A0F1D',
      showGrid: true,
      showTimeAxis: true,
      showLastPriceLine: true,
      showLastPriceLabel: true,
      showWatermark: false,
      candleOpacity: 1,
    },
    scaleConfig: { mode: 'normal', inverted: false, autoScale: true, visible: true, topMarginPct: 8, bottomMarginPct: 14 },
    timeAxisConfig: { timezone: 'UTC', showTimeAxis: true, rightMarginBars: 6, showSessionSeparators: false },
    sessionConfig: { showAsia: false, showLondon: false, showNewYork: false, showPDHL: false },
    indicators: [],
    showDrawings: true,
    showVP: false,
    showSessions: false,
    showStructure: false,
    showFootprint: false,
  },
  {
    id: 'tpl_orderflow_clean',
    name: 'Order Flow & Structure',
    schemaVersion: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    chartType: 'candle',
    appearance: {
      bullColor: '#2EC4B6',
      bearColor: '#E05A5A',
      bgColor: '#080C18',
      showGrid: true,
      showLastPriceLine: true,
      showBidAskLines: true,
      showWatermark: true,
    },
    scaleConfig: { mode: 'normal', inverted: false, autoScale: true, visible: true, topMarginPct: 8, bottomMarginPct: 16 },
    timeAxisConfig: { timezone: 'UTC', showTimeAxis: true, rightMarginBars: 10, showSessionSeparators: true },
    sessionConfig: { showLondon: true, showNewYork: true, showPDHL: true, showSeparators: true, shadeOpacity: 0.06 },
    indicators: [
      { uid: 'tpl_vwap', id: 'vwap', period: 14, color: '#F59E0B', width: 1.5, visible: true },
      { uid: 'tpl_vol', id: 'vol', period: 20, color: '#60A5FA', width: 1, visible: true },
    ],
    showDrawings: true,
    showVP: true,
    showSessions: true,
    showStructure: true,
    showFootprint: false,
  },
];

export function loadChartTemplates(): ChartTemplateRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return BUILTIN_TEMPLATES.map((t) => ({ ...t }));
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return BUILTIN_TEMPLATES.map((t) => ({ ...t }));
    const valid = parsed.filter((t: unknown): t is ChartTemplateRecord => {
      if (!t || typeof t !== 'object') return false;
      const rec = t as Partial<ChartTemplateRecord>;
      return typeof rec.id === 'string' && typeof rec.name === 'string' && typeof rec.chartType === 'string';
    });
    return valid.length > 0 ? valid : BUILTIN_TEMPLATES.map((t) => ({ ...t }));
  } catch {
    return BUILTIN_TEMPLATES.map((t) => ({ ...t }));
  }
}

export function saveChartTemplates(templates: ChartTemplateRecord[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(templates));
  } catch {
    // ignore storage quota failure safely
  }
}

export function createTemplateFromChart(
  chart: ChartConfig,
  name: string,
  displayFlags: { showDrawings: boolean; showVP: boolean; showSessions: boolean }
): ChartTemplateRecord {
  const now = new Date().toISOString();
  return {
    id: `tpl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim() || 'Untitled Template',
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now,
    chartType: chart.type,
    appearance: chart.appearance ? { ...chart.appearance } : {},
    scaleConfig: chart.scaleConfig ? { ...chart.scaleConfig } : { mode: chart.logScale ? 'log' : 'normal', autoScale: chart.autoScale },
    timeAxisConfig: chart.timeAxisConfig ? { ...chart.timeAxisConfig } : {},
    sessionConfig: chart.sessionConfig ? { ...chart.sessionConfig } : {},
    indicators: chart.indicators.map((ind) => ({
      ...ind,
      uid: `ind_${ind.id}_${Math.random().toString(36).slice(2, 7)}`,
      params: ind.params ? { ...ind.params } : undefined,
    })),
    showDrawings: displayFlags.showDrawings,
    showVP: displayFlags.showVP,
    showSessions: displayFlags.showSessions,
    showStructure: Boolean(chart.showStructure),
    showFootprint: Boolean(chart.showFootprint),
  };
}

export function applyTemplateToChart(chart: ChartConfig, tpl: ChartTemplateRecord): ChartConfig {
  return {
    ...chart,
    type: tpl.chartType,
    appearance: { ...(chart.appearance || {}), ...(tpl.appearance || {}) },
    scaleConfig: { ...(chart.scaleConfig || {}), ...(tpl.scaleConfig || {}) },
    logScale: tpl.scaleConfig?.mode === 'log' ? true : tpl.scaleConfig?.mode === 'normal' ? false : chart.logScale,
    autoScale: tpl.scaleConfig?.autoScale ?? chart.autoScale,
    timeAxisConfig: { ...(chart.timeAxisConfig || {}), ...(tpl.timeAxisConfig || {}) },
    sessionConfig: { ...(chart.sessionConfig || {}), ...(tpl.sessionConfig || {}) },
    showStructure: tpl.showStructure,
    showFootprint: tpl.showFootprint,
    indicators: tpl.indicators.map((ind, idx) => ({
      ...ind,
      uid: `${chart.id}_tpl_${ind.id}_${idx}_${Date.now().toString(36)}`,
      params: ind.params ? { ...ind.params } : undefined,
    })),
  };
}

export function exportTemplatesJson(templates: ChartTemplateRecord[]): string {
  return JSON.stringify({ schemaVersion: 1, exportedAt: new Date().toISOString(), templates }, null, 2);
}

export function parseImportedTemplates(rawJson: string): { ok: true; templates: ChartTemplateRecord[] } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(rawJson);
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.templates) ? parsed.templates : null;
    if (!list) return { ok: false, error: 'JSON must contain a templates array.' };
    const clean: ChartTemplateRecord[] = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim().slice(0, 64) : null;
      if (!name || typeof item.chartType !== 'string') continue;
      clean.push({
        id: `tpl_imp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        name,
        schemaVersion: 1,
        createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        chartType: item.chartType,
        appearance: item.appearance && typeof item.appearance === 'object' ? item.appearance : {},
        scaleConfig: item.scaleConfig && typeof item.scaleConfig === 'object' ? item.scaleConfig : {},
        timeAxisConfig: item.timeAxisConfig && typeof item.timeAxisConfig === 'object' ? item.timeAxisConfig : {},
        sessionConfig: item.sessionConfig && typeof item.sessionConfig === 'object' ? item.sessionConfig : {},
        indicators: Array.isArray(item.indicators) ? item.indicators : [],
        showDrawings: item.showDrawings !== false,
        showVP: Boolean(item.showVP),
        showSessions: Boolean(item.showSessions),
        showStructure: Boolean(item.showStructure),
        showFootprint: Boolean(item.showFootprint),
      });
    }
    if (!clean.length) return { ok: false, error: 'No valid chart templates found in JSON.' };
    return { ok: true, templates: clean };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid JSON syntax.' };
  }
}

export function resetTemplatesToDefaults(): ChartTemplateRecord[] {
  const fresh = BUILTIN_TEMPLATES.map((t) => ({ ...t }));
  saveChartTemplates(fresh);
  return fresh;
}
