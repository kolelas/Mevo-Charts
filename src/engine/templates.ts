/**
 * MEVO Charts — Chart Templates & Presets Store
 *
 * Distinct from full Workspaces: templates capture reusable visual & indicator
 * styling for a single chart without overwriting workspace layouts, symbol lists,
 * drawings, or runtime connection state.
 */

import type {
  ChartAppearancePrefs,
  ChartConfig,
  ChartTemplateRecord,
  ChartType,
  CustomSessionDef,
  DrawingLineStyle,
  FootprintSettings,
  IndicatorConfig,
  ScaleConfig,
  SessionOverlayConfig,
  TimeAxisConfig,
} from '../types/mevo';

const STORAGE_KEY = 'mevo_chart_templates_v1';
const MAX_IMPORT_CHARS = 512_000;
const MAX_IMPORT_TEMPLATES = 50;
const MAX_INDICATORS_PER_TEMPLATE = 20;
const MAX_CUSTOM_SESSIONS = 16;

const VALID_CHART_TYPES = new Set<ChartType>([
  'candle',
  'hollow',
  'ohlc',
  'line',
  'area',
  'baseline',
  'step',
  'hl',
  'line-markers',
  'heikin',
  'renko',
  'range',
  'linebreak',
  'kagi',
  'pnf',
]);

const VALID_LINE_STYLES = new Set<DrawingLineStyle>(['solid', 'dashed', 'dotted']);

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function isSafeColor(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0 && v.trim().length <= 48;
}

function sanitizeAppearance(raw: unknown): Partial<ChartAppearancePrefs> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const out: Partial<ChartAppearancePrefs> = {};
  if (isSafeColor(obj.bullColor)) out.bullColor = obj.bullColor.trim();
  if (isSafeColor(obj.bearColor)) out.bearColor = obj.bearColor.trim();
  if (isSafeColor(obj.bgColor)) out.bgColor = obj.bgColor.trim();
  if (typeof obj.bgColorIsCustom === 'boolean') out.bgColorIsCustom = obj.bgColorIsCustom;
  if (typeof obj.showGrid === 'boolean') out.showGrid = obj.showGrid;
  if (
    obj.priceDecimalsMode === 'auto' ||
    obj.priceDecimalsMode === 'fixed2' ||
    obj.priceDecimalsMode === 'fixed4' ||
    obj.priceDecimalsMode === 'fixed6'
  ) {
    out.priceDecimalsMode = obj.priceDecimalsMode;
  }
  if (typeof obj.showTimeAxis === 'boolean') out.showTimeAxis = obj.showTimeAxis;
  if (typeof obj.showMarkers === 'boolean') out.showMarkers = obj.showMarkers;
  if (isFiniteNum(obj.candleOpacity)) out.candleOpacity = clamp(obj.candleOpacity, 0.1, 1);
  if (isSafeColor(obj.wickUpColor)) out.wickUpColor = obj.wickUpColor.trim();
  if (isSafeColor(obj.wickDownColor)) out.wickDownColor = obj.wickDownColor.trim();
  if (isSafeColor(obj.borderUpColor)) out.borderUpColor = obj.borderUpColor.trim();
  if (isSafeColor(obj.borderDownColor)) out.borderDownColor = obj.borderDownColor.trim();
  if (isSafeColor(obj.gridColor)) out.gridColor = obj.gridColor.trim();
  if (VALID_LINE_STYLES.has(obj.gridStyle as DrawingLineStyle)) out.gridStyle = obj.gridStyle as DrawingLineStyle;
  if (isSafeColor(obj.crosshairColor)) out.crosshairColor = obj.crosshairColor.trim();
  if (VALID_LINE_STYLES.has(obj.crosshairStyle as DrawingLineStyle)) {
    out.crosshairStyle = obj.crosshairStyle as DrawingLineStyle;
  }
  if (isSafeColor(obj.axisTextColor)) out.axisTextColor = obj.axisTextColor.trim();
  if (typeof obj.showLastPriceLine === 'boolean') out.showLastPriceLine = obj.showLastPriceLine;
  if (typeof obj.showLastPriceLabel === 'boolean') out.showLastPriceLabel = obj.showLastPriceLabel;
  if (typeof obj.showPrevCloseLine === 'boolean') out.showPrevCloseLine = obj.showPrevCloseLine;
  if (typeof obj.showBidAskLines === 'boolean') out.showBidAskLines = obj.showBidAskLines;
  if (typeof obj.showWatermark === 'boolean') out.showWatermark = obj.showWatermark;
  if (typeof obj.watermarkText === 'string') out.watermarkText = obj.watermarkText.slice(0, 64);
  if (typeof obj.showTitle === 'boolean') out.showTitle = obj.showTitle;
  if (typeof obj.showStatusLine === 'boolean') out.showStatusLine = obj.showStatusLine;
  if (isFiniteNum(obj.sessionShadeOpacity)) out.sessionShadeOpacity = clamp(obj.sessionShadeOpacity, 0, 0.45);
  if (isFiniteNum(obj.marginTopPct)) out.marginTopPct = clamp(obj.marginTopPct, 0, 40);
  if (isFiniteNum(obj.marginBottomPct)) out.marginBottomPct = clamp(obj.marginBottomPct, 0, 40);
  return out;
}

function sanitizeScaleConfig(raw: unknown): Partial<ScaleConfig> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const out: Partial<ScaleConfig> = {};
  if (obj.mode === 'normal' || obj.mode === 'log' || obj.mode === 'percent' || obj.mode === 'indexed100') {
    out.mode = obj.mode;
  }
  if (typeof obj.inverted === 'boolean') out.inverted = obj.inverted;
  if (typeof obj.autoScale === 'boolean') out.autoScale = obj.autoScale;
  if (isFiniteNum(obj.scaleMult)) out.scaleMult = clamp(obj.scaleMult, 0.1, 10);
  if (obj.manualMin === null || isFiniteNum(obj.manualMin)) out.manualMin = obj.manualMin;
  if (obj.manualMax === null || isFiniteNum(obj.manualMax)) out.manualMax = obj.manualMax;
  if (typeof obj.visible === 'boolean') out.visible = obj.visible;
  if (isFiniteNum(obj.topMarginPct)) out.topMarginPct = clamp(obj.topMarginPct, 0, 40);
  if (isFiniteNum(obj.bottomMarginPct)) out.bottomMarginPct = clamp(obj.bottomMarginPct, 0, 40);
  if (typeof obj.independentOverlays === 'boolean') out.independentOverlays = obj.independentOverlays;
  return out;
}

function sanitizeTimeAxisConfig(raw: unknown): Partial<TimeAxisConfig> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const out: Partial<TimeAxisConfig> = {};
  if (typeof obj.timezone === 'string' && obj.timezone.trim()) out.timezone = obj.timezone.trim().slice(0, 64);
  if (typeof obj.showTimeAxis === 'boolean') out.showTimeAxis = obj.showTimeAxis;
  if (isFiniteNum(obj.rightMarginBars)) out.rightMarginBars = Math.round(clamp(obj.rightMarginBars, 0, 100));
  if (obj.barSpacingPx === null || isFiniteNum(obj.barSpacingPx)) {
    out.barSpacingPx = obj.barSpacingPx === null ? null : clamp(obj.barSpacingPx, 2, 48);
  }
  if (typeof obj.showSessionSeparators === 'boolean') out.showSessionSeparators = obj.showSessionSeparators;
  return out;
}

function sanitizeSessionConfig(raw: unknown): Partial<SessionOverlayConfig> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const out: Partial<SessionOverlayConfig> = {};
  const boolKeys = [
    'showAsia',
    'showLondon',
    'showNewYork',
    'showSeparators',
    'showOpenCloseMarkers',
    'showPrevSessionHL',
    'showPDHL',
    'showPWHL',
    'showPMHL',
    'showOpeningRange',
    'showInitialBalance',
  ] as const;
  for (const k of boolKeys) {
    if (typeof obj[k] === 'boolean') out[k] = obj[k];
  }
  if (isFiniteNum(obj.openingRangeMinutes)) out.openingRangeMinutes = Math.round(clamp(obj.openingRangeMinutes, 1, 180));
  if (isFiniteNum(obj.initialBalanceMinutes)) out.initialBalanceMinutes = Math.round(clamp(obj.initialBalanceMinutes, 15, 240));
  if (isFiniteNum(obj.shadeOpacity)) out.shadeOpacity = clamp(obj.shadeOpacity, 0, 0.45);
  if (Array.isArray(obj.customSessions)) {
    const sessions: CustomSessionDef[] = [];
    for (const s of obj.customSessions.slice(0, MAX_CUSTOM_SESSIONS)) {
      if (!s || typeof s !== 'object' || Array.isArray(s)) continue;
      const cs = s as Record<string, unknown>;
      if (typeof cs.name !== 'string' || !cs.name.trim()) continue;
      sessions.push({
        id: typeof cs.id === 'string' && cs.id.trim() ? cs.id.trim().slice(0, 48) : `cs_${sessions.length + 1}`,
        name: cs.name.trim().slice(0, 32),
        startHour: Math.round(clamp(isFiniteNum(cs.startHour) ? cs.startHour : 0, 0, 23)),
        startMinute: Math.round(clamp(isFiniteNum(cs.startMinute) ? cs.startMinute : 0, 0, 59)),
        endHour: Math.round(clamp(isFiniteNum(cs.endHour) ? cs.endHour : 0, 0, 23)),
        endMinute: Math.round(clamp(isFiniteNum(cs.endMinute) ? cs.endMinute : 0, 0, 59)),
        timezone: typeof cs.timezone === 'string' && cs.timezone.trim() ? cs.timezone.trim().slice(0, 64) : 'UTC',
        color: isSafeColor(cs.color) ? cs.color.trim() : '#60A5FA',
        enabled: cs.enabled !== false,
      });
    }
    out.customSessions = sessions;
  }
  return out;
}

function sanitizeFootprintSettings(raw: unknown): Partial<FootprintSettings> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const out: Partial<FootprintSettings> = {};
  if (
    obj.mode === 'bid-ask' ||
    obj.mode === 'bid-ask-vol' ||
    obj.mode === 'volume' ||
    obj.mode === 'delta' ||
    obj.mode === 'delta-pct'
  ) {
    out.mode = obj.mode;
  }
  if (isFiniteNum(obj.tickMultiplier)) out.tickMultiplier = clamp(obj.tickMultiplier, 1, 1000);
  if (isFiniteNum(obj.imbalanceRatio)) out.imbalanceRatio = clamp(obj.imbalanceRatio, 1.2, 15);
  if (isFiniteNum(obj.minVolumeFilter)) out.minVolumeFilter = Math.max(0, obj.minVolumeFilter);
  if (isFiniteNum(obj.minLevelImbalanceVol)) out.minLevelImbalanceVol = Math.max(0, obj.minLevelImbalanceVol);
  if (isFiniteNum(obj.stackedRunLength)) out.stackedRunLength = Math.round(clamp(obj.stackedRunLength, 2, 10));
  if (isFiniteNum(obj.colorIntensity)) out.colorIntensity = Math.round(clamp(obj.colorIntensity, 10, 100));
  if (typeof obj.showText === 'boolean') out.showText = obj.showText;
  if (typeof obj.showPoc === 'boolean') out.showPoc = obj.showPoc;
  if (typeof obj.showValueArea === 'boolean') out.showValueArea = obj.showValueArea;
  if (typeof obj.showImbalances === 'boolean') out.showImbalances = obj.showImbalances;
  if (isFiniteNum(obj.candleWidthPx)) out.candleWidthPx = Math.round(clamp(obj.candleWidthPx, 24, 180));
  if (isFiniteNum(obj.candleSpacingPx)) out.candleSpacingPx = Math.round(clamp(obj.candleSpacingPx, 0, 40));
  if (isFiniteNum(obj.valueAreaPct)) out.valueAreaPct = clamp(obj.valueAreaPct, 0.5, 0.95);
  if (obj.sessionFilter === 'all' || obj.sessionFilter === 'utc-today') {
    out.sessionFilter = obj.sessionFilter;
  }
  return Object.keys(out).length ? out : undefined;
}

function sanitizeIndicator(raw: unknown, idx: number): { ok: true; indicator: IndicatorConfig } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: `indicator #${idx + 1} is not an object` };
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || !obj.id.trim()) {
    return { ok: false, error: `indicator #${idx + 1} missing id` };
  }
  const id = obj.id.trim().slice(0, 48);
  const period = isFiniteNum(obj.period) ? Math.round(clamp(obj.period, 0, 2000)) : 14;
  const color = isSafeColor(obj.color) ? obj.color.trim() : '#2EC4B6';
  const width = isFiniteNum(obj.width) ? clamp(obj.width, 0.5, 6) : 1.5;
  const visible = typeof obj.visible === 'boolean' ? obj.visible : true;
  let params: Record<string, number | string | boolean> | undefined;
  if (obj.params !== undefined) {
    if (!obj.params || typeof obj.params !== 'object' || Array.isArray(obj.params)) {
      return { ok: false, error: `indicator "${id}" has invalid params` };
    }
    params = {};
    for (const [k, v] of Object.entries(obj.params as Record<string, unknown>).slice(0, 24)) {
      if (typeof v === 'number' && Number.isFinite(v)) params[k] = v;
      else if (typeof v === 'boolean') params[k] = v;
      else if (typeof v === 'string') params[k] = v.slice(0, 64);
    }
  }
  const out: IndicatorConfig = {
    uid: typeof obj.uid === 'string' && obj.uid.trim() ? obj.uid.trim().slice(0, 64) : `tpl_${id}_${idx}`,
    id,
    period,
    color,
    width,
    visible,
    params,
  };
  if (obj.kind === 'builtin' || obj.kind === 'mevo-script') out.kind = obj.kind;
  if (typeof obj.scriptId === 'string') out.scriptId = obj.scriptId.slice(0, 64);
  if (typeof obj.scriptName === 'string') out.scriptName = obj.scriptName.slice(0, 64);
  if (typeof obj.scriptSource === 'string') out.scriptSource = obj.scriptSource.slice(0, 24_000);
  if (typeof obj.scriptLangVersion === 'string') out.scriptLangVersion = obj.scriptLangVersion.slice(0, 16);
  if (typeof obj.scriptOverlay === 'boolean') out.scriptOverlay = obj.scriptOverlay;
  return { ok: true, indicator: out };
}

function validateAndSanitizeTemplateItem(
  item: unknown,
  idx: number,
  generateFreshId: boolean
): { ok: true; template: ChartTemplateRecord } | { ok: false; error: string } {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return { ok: false, error: `Template #${idx + 1} must be an object.` };
  }
  const rec = item as Record<string, unknown>;
  const name = typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim().slice(0, 64) : null;
  if (!name) {
    return { ok: false, error: `Template #${idx + 1} is missing a non-empty name.` };
  }
  if (typeof rec.chartType !== 'string' || !VALID_CHART_TYPES.has(rec.chartType as ChartType)) {
    return {
      ok: false,
      error: `Template #${idx + 1} ("${name}") has unsupported chartType "${String(rec.chartType)}".`,
    };
  }
  if (rec.appearance !== undefined && (typeof rec.appearance !== 'object' || rec.appearance === null || Array.isArray(rec.appearance))) {
    return { ok: false, error: `Template "${name}" has invalid appearance object.` };
  }
  if (rec.scaleConfig !== undefined && (typeof rec.scaleConfig !== 'object' || rec.scaleConfig === null || Array.isArray(rec.scaleConfig))) {
    return { ok: false, error: `Template "${name}" has invalid scaleConfig object.` };
  }
  if (rec.timeAxisConfig !== undefined && (typeof rec.timeAxisConfig !== 'object' || rec.timeAxisConfig === null || Array.isArray(rec.timeAxisConfig))) {
    return { ok: false, error: `Template "${name}" has invalid timeAxisConfig object.` };
  }
  if (rec.sessionConfig !== undefined && (typeof rec.sessionConfig !== 'object' || rec.sessionConfig === null || Array.isArray(rec.sessionConfig))) {
    return { ok: false, error: `Template "${name}" has invalid sessionConfig object.` };
  }
  if (rec.indicators !== undefined && !Array.isArray(rec.indicators)) {
    return { ok: false, error: `Template "${name}" indicators must be an array.` };
  }

  const rawInds = Array.isArray(rec.indicators) ? rec.indicators : [];
  if (rawInds.length > MAX_INDICATORS_PER_TEMPLATE) {
    return {
      ok: false,
      error: `Template "${name}" exceeds maximum ${MAX_INDICATORS_PER_TEMPLATE} indicators.`,
    };
  }
  const cleanInds: IndicatorConfig[] = [];
  for (let k = 0; k < rawInds.length; k++) {
    const indRes = sanitizeIndicator(rawInds[k], k);
    if (!indRes.ok) {
      return { ok: false, error: `Template "${name}": ${indRes.error}.` };
    }
    cleanInds.push(indRes.indicator);
  }

  const now = new Date().toISOString();
  const id =
    !generateFreshId && typeof rec.id === 'string' && rec.id.trim()
      ? rec.id.trim().slice(0, 64)
      : `tpl_imp_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 6)}`;

  return {
    ok: true,
    template: {
      id,
      name,
      schemaVersion: 1,
      createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : now,
      updatedAt: generateFreshId ? now : typeof rec.updatedAt === 'string' ? rec.updatedAt : now,
      isDefault: generateFreshId ? false : Boolean(rec.isDefault),
      chartType: rec.chartType as ChartType,
      appearance: sanitizeAppearance(rec.appearance),
      scaleConfig: sanitizeScaleConfig(rec.scaleConfig),
      timeAxisConfig: sanitizeTimeAxisConfig(rec.timeAxisConfig),
      sessionConfig: sanitizeSessionConfig(rec.sessionConfig),
      footprintSettings: sanitizeFootprintSettings(rec.footprintSettings),
      indicators: cleanInds,
      showDrawings: rec.showDrawings !== false,
      showVP: Boolean(rec.showVP),
      showSessions: Boolean(rec.showSessions),
      showStructure: Boolean(rec.showStructure),
      showFootprint: Boolean(rec.showFootprint),
    },
  };
}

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
    const valid: ChartTemplateRecord[] = [];
    for (let i = 0; i < Math.min(parsed.length, MAX_IMPORT_TEMPLATES); i++) {
      const res = validateAndSanitizeTemplateItem(parsed[i], i, false);
      if (res.ok) valid.push(res.template);
    }
    return valid.length > 0 ? valid : BUILTIN_TEMPLATES.map((t) => ({ ...t }));
  } catch {
    return BUILTIN_TEMPLATES.map((t) => ({ ...t }));
  }
}

export function saveChartTemplates(templates: ChartTemplateRecord[]): { ok: boolean; error?: string } {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(templates));
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to save chart templates (localStorage quota exceeded)',
    };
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
    scaleConfig: chart.scaleConfig
      ? { ...chart.scaleConfig }
      : { mode: chart.logScale ? 'log' : 'normal', autoScale: chart.autoScale },
    timeAxisConfig: chart.timeAxisConfig ? { ...chart.timeAxisConfig } : {},
    sessionConfig: chart.sessionConfig
      ? {
          ...chart.sessionConfig,
          customSessions: chart.sessionConfig.customSessions
            ? chart.sessionConfig.customSessions.map((s) => ({ ...s }))
            : undefined,
        }
      : {},
    footprintSettings: chart.footprintSettings ? { ...chart.footprintSettings } : undefined,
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
  const nextScale: Partial<ScaleConfig> = tpl.scaleConfig ? { ...tpl.scaleConfig } : {};
  const nextMode = nextScale.mode ?? 'normal';
  return {
    ...chart,
    type: tpl.chartType,
    appearance: tpl.appearance ? { ...tpl.appearance } : {},
    scaleConfig: nextScale,
    logScale: nextMode === 'log',
    autoScale: nextScale.autoScale ?? true,
    scaleMult: nextScale.scaleMult ?? 1,
    timeAxisConfig: tpl.timeAxisConfig ? { ...tpl.timeAxisConfig } : {},
    sessionConfig: tpl.sessionConfig
      ? {
          ...tpl.sessionConfig,
          customSessions: tpl.sessionConfig.customSessions
            ? tpl.sessionConfig.customSessions.map((s) => ({ ...s }))
            : undefined,
        }
      : {},
    footprintSettings: tpl.footprintSettings ? { ...tpl.footprintSettings } : undefined,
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

export function parseImportedTemplates(
  rawJson: string
): { ok: true; templates: ChartTemplateRecord[] } | { ok: false; error: string } {
  if (!rawJson || typeof rawJson !== 'string' || !rawJson.trim()) {
    return { ok: false, error: 'Template JSON payload is empty.' };
  }
  if (rawJson.length > MAX_IMPORT_CHARS) {
    return { ok: false, error: `Template JSON exceeds ${MAX_IMPORT_CHARS.toLocaleString()} character limit.` };
  }
  try {
    const parsed = JSON.parse(rawJson);
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).templates)
        ? ((parsed as Record<string, unknown>).templates as unknown[])
        : null;
    if (!list) return { ok: false, error: 'JSON must be an array or contain a "templates" array.' };
    if (list.length === 0) return { ok: false, error: 'Templates array is empty.' };
    if (list.length > MAX_IMPORT_TEMPLATES) {
      return { ok: false, error: `Too many templates (${list.length}); maximum allowed is ${MAX_IMPORT_TEMPLATES}.` };
    }

    const clean: ChartTemplateRecord[] = [];
    for (let i = 0; i < list.length; i++) {
      const res = validateAndSanitizeTemplateItem(list[i], i, true);
      if (!res.ok) {
        return { ok: false, error: res.error };
      }
      clean.push(res.template);
    }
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
