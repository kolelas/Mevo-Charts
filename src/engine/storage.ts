import type {
  BottomTab,
  ChartAppearancePrefs,
  ChartConfig,
  ChartType,
  ContinuousContractType,
  DrawingGroup,
  DrawingObject,
  FeedMode,
  FootprintSettings,
  IndicatorConfig,
  LayoutCount,
  MarketDataProviderId,
  MarketType,
  MevoSettings,
  ResolvedChartPreferences,
  RightTab,
  SavedWorkspace,
  ScaleConfig,
  SerializedChartConfig,
  SeriesType,
  SessionOverlayConfig,
  SettingsCategory,
  SyncState,
  TimeAxisConfig,
  Timeframe,
  WorkspaceDisplayPrefs,
  WorkspaceDockPrefs,
  WorkspaceRecord,
  WorkspaceStorePayload,
} from '../types/mevo';
import { normalizeTableData, sanitizeImageDataUrl, sanitizePatternBars } from './drawings/compute';
import { normalizeIndicatorId } from './indicators';
import { marketTypeToProviderId } from './providers';
import { isTimeframeSupportedOnMarket, normalizeTimeframe } from './timeframes';

export const WORKSPACES_STORAGE_KEY = 'mevo_workspaces_v2';
export const LEGACY_WORKSPACES_STORAGE_KEY = 'mevo_ws';
export const SETTINGS_STORAGE_KEY = 'mevo_settings_v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface PersistenceResult<T = void> {
  ok: boolean;
  data?: T;
  error?: string;
  migrated?: boolean;
  recoveredFromCorruption?: boolean;
}

function getBrowserStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

const VALID_LAYOUTS: LayoutCount[] = [1, 2, 4, 6, 8];
const VALID_CHART_TYPES: ChartType[] = [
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
];
const VALID_FEED_MODES: FeedMode[] = [
  'binance-spot',
  'binance-usdm',
  'binance-coinm',
  'synthetic',
  'disconnected',
];
const VALID_MARKET_TYPES: MarketType[] = ['spot', 'usdm', 'coinm', 'synthetic', 'csv'];
const VALID_RIGHT_TABS: RightTab[] = ['scanner', 'footprint', 'book', 'data', 'journal'];
const VALID_BOTTOM_TABS: BottomTab[] = ['depth', 'alerts', 'analytics', 'calendar'];
const VALID_PROVIDER_IDS: MarketDataProviderId[] = [
  'binance-spot',
  'binance-usdm',
  'binance-coinm',
  'local-csv',
  'synthetic-demo',
];
const VALID_SERIES_TYPES: SeriesType[] = ['kline', 'continuous'];
const VALID_CONTRACT_TYPES: ContinuousContractType[] = [
  'PERPETUAL',
  'CURRENT_QUARTER',
  'NEXT_QUARTER',
];

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isColorStr(v: unknown): v is string {
  return typeof v === 'string' && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(v.trim());
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function safeLayout(v: unknown, fallback: LayoutCount = 1): LayoutCount {
  return VALID_LAYOUTS.includes(v as LayoutCount) ? (v as LayoutCount) : fallback;
}

function safeChartType(v: unknown, fallback: ChartType = 'candle'): ChartType {
  return VALID_CHART_TYPES.includes(v as ChartType) ? (v as ChartType) : fallback;
}

function safeFeedMode(v: unknown, fallback: FeedMode = 'binance-spot'): FeedMode {
  return VALID_FEED_MODES.includes(v as FeedMode) ? (v as FeedMode) : fallback;
}

function safeMarketType(v: unknown, fallback: MarketType = 'spot'): MarketType {
  return VALID_MARKET_TYPES.includes(v as MarketType) ? (v as MarketType) : fallback;
}

function safeRightTab(v: unknown, fallback: RightTab = 'scanner'): RightTab {
  return VALID_RIGHT_TABS.includes(v as RightTab) ? (v as RightTab) : fallback;
}

function safeBottomTab(v: unknown, fallback: BottomTab = 'depth'): BottomTab {
  return VALID_BOTTOM_TABS.includes(v as BottomTab) ? (v as BottomTab) : fallback;
}

function safeProviderId(v: unknown, fallback: MarketDataProviderId = 'binance-spot'): MarketDataProviderId {
  return VALID_PROVIDER_IDS.includes(v as MarketDataProviderId) ? (v as MarketDataProviderId) : fallback;
}

function safeSyncState(raw: unknown, fallback: SyncState): SyncState {
  if (!raw || typeof raw !== 'object') return { ...fallback };
  const obj = raw as Partial<SyncState>;
  return {
    crosshair: typeof obj.crosshair === 'boolean' ? obj.crosshair : fallback.crosshair,
    symbol: typeof obj.symbol === 'boolean' ? obj.symbol : fallback.symbol,
    timeframe: typeof obj.timeframe === 'boolean' ? obj.timeframe : fallback.timeframe,
    range: typeof obj.range === 'boolean' ? obj.range : fallback.range,
    drawings: typeof obj.drawings === 'boolean' ? obj.drawings : fallback.drawings,
  };
}

function sanitizePartialAppearance(raw: unknown): Partial<ChartAppearancePrefs> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const out: Partial<ChartAppearancePrefs> = {};
  if (isColorStr(obj.bullColor)) out.bullColor = obj.bullColor;
  if (isColorStr(obj.bearColor)) out.bearColor = obj.bearColor;
  if (isColorStr(obj.bgColor)) out.bgColor = obj.bgColor;
  if (typeof obj.bgColorIsCustom === 'boolean') out.bgColorIsCustom = obj.bgColorIsCustom;
  if (typeof obj.showGrid === 'boolean') out.showGrid = obj.showGrid;
  if (obj.gridStyle === 'solid' || obj.gridStyle === 'dashed' || obj.gridStyle === 'dotted') {
    out.gridStyle = obj.gridStyle;
  }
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
  // Batch 4 extended styling
  if (isFiniteNum(obj.candleOpacity)) out.candleOpacity = clamp(obj.candleOpacity, 0.15, 1);
  if (isColorStr(obj.wickUpColor)) out.wickUpColor = obj.wickUpColor;
  if (isColorStr(obj.wickDownColor)) out.wickDownColor = obj.wickDownColor;
  if (isColorStr(obj.borderUpColor)) out.borderUpColor = obj.borderUpColor;
  if (isColorStr(obj.borderDownColor)) out.borderDownColor = obj.borderDownColor;
  if (typeof obj.gridColor === 'string' && obj.gridColor.trim()) out.gridColor = obj.gridColor.trim().slice(0, 48);
  if (typeof obj.crosshairColor === 'string' && obj.crosshairColor.trim()) out.crosshairColor = obj.crosshairColor.trim().slice(0, 48);
  if (obj.crosshairStyle === 'solid' || obj.crosshairStyle === 'dashed' || obj.crosshairStyle === 'dotted') {
    out.crosshairStyle = obj.crosshairStyle;
  }
  if (isColorStr(obj.axisTextColor)) out.axisTextColor = obj.axisTextColor;
  if (typeof obj.showLastPriceLine === 'boolean') out.showLastPriceLine = obj.showLastPriceLine;
  if (typeof obj.showLastPriceLabel === 'boolean') out.showLastPriceLabel = obj.showLastPriceLabel;
  if (typeof obj.showPrevCloseLine === 'boolean') out.showPrevCloseLine = obj.showPrevCloseLine;
  if (typeof obj.showBidAskLines === 'boolean') out.showBidAskLines = obj.showBidAskLines;
  if (typeof obj.showWatermark === 'boolean') out.showWatermark = obj.showWatermark;
  if (typeof obj.watermarkText === 'string') out.watermarkText = obj.watermarkText.slice(0, 64);
  if (typeof obj.showTitle === 'boolean') out.showTitle = obj.showTitle;
  if (typeof obj.showStatusLine === 'boolean') out.showStatusLine = obj.showStatusLine;
  if (typeof obj.showAlertLines === 'boolean') out.showAlertLines = obj.showAlertLines;
  if (typeof obj.showAlertMarkers === 'boolean') out.showAlertMarkers = obj.showAlertMarkers;
  if (typeof obj.showEconomicEvents === 'boolean') out.showEconomicEvents = obj.showEconomicEvents;
  if (isFiniteNum(obj.sessionShadeOpacity)) out.sessionShadeOpacity = clamp(obj.sessionShadeOpacity, 0, 0.4);
  if (isFiniteNum(obj.marginTopPct)) out.marginTopPct = clamp(obj.marginTopPct, 0, 35);
  if (isFiniteNum(obj.marginBottomPct)) out.marginBottomPct = clamp(obj.marginBottomPct, 0, 35);
  return Object.keys(out).length ? out : undefined;
}

function sanitizePartialScaleConfig(raw: unknown): Partial<ScaleConfig> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const out: Partial<ScaleConfig> = {};
  if (obj.mode === 'normal' || obj.mode === 'log' || obj.mode === 'percent' || obj.mode === 'indexed100') {
    out.mode = obj.mode;
  }
  if (typeof obj.inverted === 'boolean') out.inverted = obj.inverted;
  if (typeof obj.autoScale === 'boolean') out.autoScale = obj.autoScale;
  if (isFiniteNum(obj.scaleMult)) out.scaleMult = clamp(obj.scaleMult, 0.2, 6);
  if (obj.manualMin === null || isFiniteNum(obj.manualMin)) out.manualMin = obj.manualMin;
  if (obj.manualMax === null || isFiniteNum(obj.manualMax)) out.manualMax = obj.manualMax;
  if (typeof obj.visible === 'boolean') out.visible = obj.visible;
  if (isFiniteNum(obj.topMarginPct)) out.topMarginPct = clamp(obj.topMarginPct, 0, 35);
  if (isFiniteNum(obj.bottomMarginPct)) out.bottomMarginPct = clamp(obj.bottomMarginPct, 0, 35);
  if (typeof obj.independentOverlays === 'boolean') out.independentOverlays = obj.independentOverlays;
  return Object.keys(out).length ? out : undefined;
}

function sanitizePartialTimeAxisConfig(raw: unknown): Partial<TimeAxisConfig> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const out: Partial<TimeAxisConfig> = {};
  if (typeof obj.timezone === 'string' && obj.timezone.trim()) out.timezone = obj.timezone.trim().slice(0, 64);
  if (typeof obj.showTimeAxis === 'boolean') out.showTimeAxis = obj.showTimeAxis;
  if (isFiniteNum(obj.rightMarginBars)) out.rightMarginBars = Math.round(clamp(obj.rightMarginBars, 0, 80));
  if (obj.barSpacingPx === null || isFiniteNum(obj.barSpacingPx)) {
    out.barSpacingPx = obj.barSpacingPx === null ? null : clamp(obj.barSpacingPx, 2, 48);
  }
  if (typeof obj.showSessionSeparators === 'boolean') out.showSessionSeparators = obj.showSessionSeparators;
  return Object.keys(out).length ? out : undefined;
}

function sanitizePartialSessionConfig(raw: unknown): Partial<SessionOverlayConfig> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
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
  if (isFiniteNum(obj.shadeOpacity)) out.shadeOpacity = clamp(obj.shadeOpacity, 0, 0.4);
  if (Array.isArray(obj.customSessions)) {
    out.customSessions = obj.customSessions
      .filter((s) => s && typeof s === 'object' && typeof s.id === 'string' && typeof s.name === 'string')
      .slice(0, 12)
      .map((s) => ({
        id: String(s.id),
        name: String(s.name).slice(0, 32),
        startHour: Math.round(clamp(Number(s.startHour) || 0, 0, 23)),
        startMinute: Math.round(clamp(Number(s.startMinute) || 0, 0, 59)),
        endHour: Math.round(clamp(Number(s.endHour) || 0, 0, 23)),
        endMinute: Math.round(clamp(Number(s.endMinute) || 0, 0, 59)),
        timezone: typeof s.timezone === 'string' ? s.timezone : 'UTC',
        color: isColorStr(s.color) ? s.color : '#60A5FA',
        enabled: s.enabled !== false,
      }));
  }
  return Object.keys(out).length ? out : undefined;
}

function sanitizeDrawingGroups(raw: unknown): DrawingGroup[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const groups = raw
    .filter((g) => g && typeof g === 'object' && typeof g.id === 'string' && typeof g.name === 'string')
    .map((g) => ({
      id: String(g.id),
      name: String(g.name).slice(0, 48),
      visible: g.visible !== false,
      locked: Boolean(g.locked),
      collapsed: Boolean(g.collapsed),
    }));
  return groups.length ? groups : undefined;
}

function sanitizePartialFootprintSettings(raw: unknown): Partial<FootprintSettings> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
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

/**
 * Exact defaults matching the established MEVO institutional dark theme.
 */
export function createDefaultSettings(): MevoSettings {
  return {
    schemaVersion: 1,
    general: {
      defaultProviderId: 'binance-spot',
      defaultSymbol: 'BTCUSDT',
      defaultTimeframe: '1h',
      defaultChartType: 'candle',
      defaultWorkspaceId: null,
      restoreLastWorkspace: true,
    },
    appearance: {
      bullColor: '#2EC4B6',
      bearColor: '#E05A5A',
      bgColor: '#090E1B',
      bgColorIsCustom: false,
      showGrid: true,
      priceDecimalsMode: 'auto',
      showTimeAxis: true,
      showMarkers: true,
    },
    behaviour: {
      defaultAutoScale: true,
      defaultLogScale: false,
      defaultViewCount: 140,
      defaultShowVP: true,
      defaultShowSessions: true,
      defaultShowStructure: false,
      defaultShowDrawings: true,
      defaultSync: {
        crosshair: true,
        symbol: false,
        timeframe: false,
        range: false,
        drawings: false,
      },
    },
    data: {
      historyLoadDepth: 'deep-archive',
      showDataFreshness: true,
      showDataQualityFlags: true,
      preferredResamplingLabel: true,
    },
    interface: {
      uiTheme: 'modern',
      defaultRightCollapsed: false,
      defaultBottomCollapsed: true,
      defaultRightTab: 'scanner',
      defaultBottomTab: 'depth',
      defaultRightWidth: 330,
      defaultBottomHeight: 195,
      preferredStartupLayout: 1,
    },
  };
}

export const DEFAULT_MEVO_SETTINGS: MevoSettings = createDefaultSettings();

export function validateAndMigrateSettings(raw: unknown): {
  settings: MevoSettings;
  recovered: boolean;
} {
  const defaults = createDefaultSettings();
  if (!raw || typeof raw !== 'object') {
    return { settings: defaults, recovered: true };
  }
  const obj = raw as Record<string, unknown>;
  const g = (obj.general && typeof obj.general === 'object' ? obj.general : {}) as Record<string, unknown>;
  const a = sanitizePartialAppearance(obj.appearance);
  const b = (obj.behaviour && typeof obj.behaviour === 'object' ? obj.behaviour : {}) as Record<string, unknown>;
  const d = (obj.data && typeof obj.data === 'object' ? obj.data : {}) as Record<string, unknown>;
  const ui = (obj.interface && typeof obj.interface === 'object' ? obj.interface : {}) as Record<string, unknown>;

  const defaultTf = normalizeTimeframe(typeof g.defaultTimeframe === 'string' ? g.defaultTimeframe : undefined);
  const defaultSymbol =
    typeof g.defaultSymbol === 'string' && g.defaultSymbol.trim()
      ? g.defaultSymbol.trim().toUpperCase()
      : defaults.general.defaultSymbol;

  const historyLoadDepth =
    d.historyLoadDepth === 'standard' || d.historyLoadDepth === 'deep-archive' || d.historyLoadDepth === 'rest-only'
      ? d.historyLoadDepth
      : defaults.data.historyLoadDepth;

  return {
    recovered: obj.schemaVersion !== 1,
    settings: {
      schemaVersion: 1,
      general: {
        defaultProviderId: safeProviderId(g.defaultProviderId, defaults.general.defaultProviderId),
        defaultSymbol,
        defaultTimeframe: defaultTf,
        defaultChartType: safeChartType(g.defaultChartType, defaults.general.defaultChartType),
        defaultWorkspaceId:
          typeof g.defaultWorkspaceId === 'string' && g.defaultWorkspaceId.trim()
            ? g.defaultWorkspaceId
            : null,
        restoreLastWorkspace:
          typeof g.restoreLastWorkspace === 'boolean'
            ? g.restoreLastWorkspace
            : defaults.general.restoreLastWorkspace,
      },
      appearance: {
        ...defaults.appearance,
        ...(a || {}),
      },
      behaviour: {
        defaultAutoScale:
          typeof b.defaultAutoScale === 'boolean' ? b.defaultAutoScale : defaults.behaviour.defaultAutoScale,
        defaultLogScale:
          typeof b.defaultLogScale === 'boolean' ? b.defaultLogScale : defaults.behaviour.defaultLogScale,
        defaultViewCount: isFiniteNum(b.defaultViewCount)
          ? Math.round(clamp(b.defaultViewCount, 20, 450))
          : defaults.behaviour.defaultViewCount,
        defaultShowVP:
          typeof b.defaultShowVP === 'boolean' ? b.defaultShowVP : defaults.behaviour.defaultShowVP,
        defaultShowSessions:
          typeof b.defaultShowSessions === 'boolean'
            ? b.defaultShowSessions
            : defaults.behaviour.defaultShowSessions,
        defaultShowStructure:
          typeof b.defaultShowStructure === 'boolean'
            ? b.defaultShowStructure
            : defaults.behaviour.defaultShowStructure,
        defaultShowDrawings:
          typeof b.defaultShowDrawings === 'boolean'
            ? b.defaultShowDrawings
            : defaults.behaviour.defaultShowDrawings,
        defaultSync: safeSyncState(b.defaultSync, defaults.behaviour.defaultSync),
      },
      data: {
        historyLoadDepth,
        showDataFreshness:
          typeof d.showDataFreshness === 'boolean' ? d.showDataFreshness : defaults.data.showDataFreshness,
        showDataQualityFlags:
          typeof d.showDataQualityFlags === 'boolean'
            ? d.showDataQualityFlags
            : defaults.data.showDataQualityFlags,
        preferredResamplingLabel:
          typeof d.preferredResamplingLabel === 'boolean'
            ? d.preferredResamplingLabel
            : defaults.data.preferredResamplingLabel,
      },
      interface: {
        uiTheme: ui.uiTheme === 'legacy' || ui.uiTheme === 'modern' ? ui.uiTheme : defaults.interface.uiTheme,
        defaultRightCollapsed:
          typeof ui.defaultRightCollapsed === 'boolean'
            ? ui.defaultRightCollapsed
            : defaults.interface.defaultRightCollapsed,
        defaultBottomCollapsed:
          typeof ui.defaultBottomCollapsed === 'boolean'
            ? ui.defaultBottomCollapsed
            : defaults.interface.defaultBottomCollapsed,
        defaultRightTab: safeRightTab(ui.defaultRightTab, defaults.interface.defaultRightTab),
        defaultBottomTab: safeBottomTab(ui.defaultBottomTab, defaults.interface.defaultBottomTab),
        defaultRightWidth: isFiniteNum(ui.defaultRightWidth)
          ? Math.round(clamp(ui.defaultRightWidth, 240, 540))
          : defaults.interface.defaultRightWidth,
        defaultBottomHeight: isFiniteNum(ui.defaultBottomHeight)
          ? Math.round(clamp(ui.defaultBottomHeight, 90, 380))
          : defaults.interface.defaultBottomHeight,
        preferredStartupLayout: safeLayout(
          ui.preferredStartupLayout,
          defaults.interface.preferredStartupLayout
        ),
      },
    },
  };
}

export function resetSettingsCategory(current: MevoSettings, category: SettingsCategory): MevoSettings {
  const defaults = createDefaultSettings();
  return {
    ...current,
    [category]: defaults[category],
  };
}

export function resetAllSettings(): MevoSettings {
  return createDefaultSettings();
}

/**
 * Explicit preference precedence resolver:
 *   Global Settings -> Workspace Overrides -> Per-Chart Overrides
 */
export function resolveChartPreferences(
  globalSettings: MevoSettings,
  workspaceDisplay?: Partial<WorkspaceDisplayPrefs>,
  workspaceAppearance?: Partial<ChartAppearancePrefs>,
  chart?: Pick<ChartConfig, 'autoScale' | 'logScale' | 'viewCount' | 'showStructure' | 'appearance'>
): ResolvedChartPreferences {
  const appearance: ChartAppearancePrefs = {
    ...globalSettings.appearance,
    ...(workspaceAppearance || {}),
    ...(chart?.appearance || {}),
  };
  return {
    appearance,
    autoScale: chart?.autoScale ?? globalSettings.behaviour.defaultAutoScale,
    logScale: chart?.logScale ?? globalSettings.behaviour.defaultLogScale,
    viewCount: chart?.viewCount ?? globalSettings.behaviour.defaultViewCount,
    showVP: workspaceDisplay?.showVP ?? globalSettings.behaviour.defaultShowVP,
    showSessions: workspaceDisplay?.showSessions ?? globalSettings.behaviour.defaultShowSessions,
    showStructure: chart?.showStructure ?? globalSettings.behaviour.defaultShowStructure,
    showDrawings: workspaceDisplay?.showDrawings ?? globalSettings.behaviour.defaultShowDrawings,
    showDataFreshness: globalSettings.data.showDataFreshness,
    showDataQualityFlags: globalSettings.data.showDataQualityFlags,
    preferredResamplingLabel: globalSettings.data.preferredResamplingLabel,
  };
}

export interface SettingsRepository {
  load(): PersistenceResult<MevoSettings>;
  save(settings: MevoSettings): PersistenceResult<MevoSettings>;
  clear(): PersistenceResult;
}

export class LocalStorageSettingsRepository implements SettingsRepository {
  constructor(
    private readonly storage: StorageLike | null = getBrowserStorage(),
    private readonly key: string = SETTINGS_STORAGE_KEY
  ) {}

  load(): PersistenceResult<MevoSettings> {
    if (!this.storage) {
      return { ok: true, data: createDefaultSettings() };
    }
    try {
      const raw = this.storage.getItem(this.key);
      if (!raw) return { ok: true, data: createDefaultSettings() };
      const parsed = JSON.parse(raw);
      const { settings, recovered } = validateAndMigrateSettings(parsed);
      return { ok: true, data: settings, recoveredFromCorruption: recovered };
    } catch (err) {
      return {
        ok: false,
        data: createDefaultSettings(),
        recoveredFromCorruption: true,
        error: err instanceof Error ? err.message : 'Corrupt or inaccessible settings storage',
      };
    }
  }

  save(settings: MevoSettings): PersistenceResult<MevoSettings> {
    const validated = validateAndMigrateSettings(settings).settings;
    if (!this.storage) {
      return { ok: false, data: validated, error: 'Storage unavailable' };
    }
    try {
      this.storage.setItem(this.key, JSON.stringify(validated));
      return { ok: true, data: validated };
    } catch (err) {
      return {
        ok: false,
        data: validated,
        error: err instanceof Error ? err.message : 'Failed to persist settings (quota or access denied)',
      };
    }
  }

  clear(): PersistenceResult {
    if (!this.storage) return { ok: false, error: 'Storage unavailable' };
    try {
      this.storage.removeItem(this.key);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to clear settings' };
    }
  }
}

// ============================================================
// Versioned Workspace Serialization & Repository
// ============================================================

function defaultIndicators(): IndicatorConfig[] {
  return [
    { uid: 'i1', id: 'ema', period: 20, color: '#2563EB', width: 1.4, visible: true },
    { uid: 'i2', id: 'vwap', period: 0, color: '#60A5FA', width: 1.2, visible: true },
    { uid: 'i3', id: 'rsi', period: 14, color: '#2563EB', width: 1.3, visible: true },
  ];
}

export function cloneIndicator(ind: IndicatorConfig): IndicatorConfig {
  return {
    uid: String(ind.uid || `i_${Math.random().toString(36).slice(2, 7)}`),
    id: normalizeIndicatorId(String(ind.id || 'ema')),
    period: isFiniteNum(ind.period) ? ind.period : 14,
    color: typeof ind.color === 'string' && ind.color.trim() ? ind.color : '#2563EB',
    width: isFiniteNum(ind.width) ? clamp(ind.width, 0.5, 5) : 1.3,
    visible: ind.visible !== false,
    ...(ind.params && typeof ind.params === 'object' ? { params: { ...ind.params } } : {}),
    ...(ind.kind ? { kind: ind.kind } : {}),
    ...(ind.scriptId ? { scriptId: ind.scriptId } : {}),
    ...(ind.scriptName ? { scriptName: ind.scriptName } : {}),
    ...(ind.scriptSource ? { scriptSource: ind.scriptSource } : {}),
    ...(ind.scriptLangVersion ? { scriptLangVersion: ind.scriptLangVersion } : {}),
    ...(typeof ind.scriptOverlay === 'boolean' ? { scriptOverlay: ind.scriptOverlay } : {}),
  };
}

function cloneDrawing(d: DrawingObject): DrawingObject {
  const out: DrawingObject = {
    id: isFiniteNum(d.id) ? d.id : Date.now(),
    tool: d.tool || 'trend',
    i1: isFiniteNum(d.i1) ? Math.round(d.i1) : 0,
    p1: isFiniteNum(d.p1) ? d.p1 : 0,
    i2: isFiniteNum(d.i2) ? Math.round(d.i2) : 0,
    p2: isFiniteNum(d.p2) ? d.p2 : 0,
  };
  if (isFiniteNum(d.t1)) out.t1 = d.t1;
  if (isFiniteNum(d.t2)) out.t2 = d.t2;
  if (Array.isArray(d.points) && d.points.length > 0) {
    out.points = d.points
      .filter((pt) => pt && isFiniteNum(pt.p))
      .map((pt) => ({
        i: isFiniteNum(pt.i) ? Math.round(pt.i) : 0,
        p: pt.p,
        ...(isFiniteNum(pt.t) ? { t: pt.t } : {}),
        ...(typeof pt.interpolated === 'boolean' ? { interpolated: pt.interpolated } : {}),
      }));
  }
  if (typeof d.name === 'string' && d.name.trim()) out.name = d.name.trim().slice(0, 64);
  if (d.groupId === null || typeof d.groupId === 'string') out.groupId = d.groupId;
  if (typeof d.visible === 'boolean') out.visible = d.visible;
  if (typeof d.locked === 'boolean') out.locked = d.locked;
  if (isFiniteNum(d.zIndex)) out.zIndex = d.zIndex;
  if (typeof d.color === 'string' && d.color.trim()) out.color = d.color;
  if (typeof d.fillColor === 'string' && d.fillColor.trim()) out.fillColor = d.fillColor;
  if (isFiniteNum(d.fillOpacity)) out.fillOpacity = clamp(d.fillOpacity, 0, 1);
  if (isFiniteNum(d.lineWidth)) out.lineWidth = clamp(d.lineWidth, 0.5, 24);
  if (d.lineStyle === 'solid' || d.lineStyle === 'dashed' || d.lineStyle === 'dotted') out.lineStyle = d.lineStyle;
  if (typeof d.text === 'string') out.text = d.text;
  if (isFiniteNum(d.textSize)) out.textSize = clamp(d.textSize, 8, 28);
  if (d.textAlign === 'left' || d.textAlign === 'center' || d.textAlign === 'right') out.textAlign = d.textAlign;
  if (
    d.labelPlacement === 'left' ||
    d.labelPlacement === 'center' ||
    d.labelPlacement === 'right' ||
    d.labelPlacement === 'top' ||
    d.labelPlacement === 'bottom'
  ) {
    out.labelPlacement = d.labelPlacement;
  }
  if (typeof d.showLabel === 'boolean') out.showLabel = d.showLabel;
  if (typeof d.showPrice === 'boolean') out.showPrice = d.showPrice;
  if (typeof d.showPercent === 'boolean') out.showPercent = d.showPercent;
  if (typeof d.showCoords === 'boolean') out.showCoords = d.showCoords;
  if (typeof d.extendLeft === 'boolean') out.extendLeft = d.extendLeft;
  if (typeof d.extendRight === 'boolean') out.extendRight = d.extendRight;
  if (Array.isArray(d.fibLevels) && d.fibLevels.length > 0) {
    out.fibLevels = d.fibLevels.map((lv) => ({ ...lv }));
  }
  if (typeof d.fibTemplateId === 'string') out.fibTemplateId = d.fibTemplateId;
  if (isFiniteNum(d.stopPrice)) out.stopPrice = d.stopPrice;
  if (isFiniteNum(d.targetPrice)) out.targetPrice = d.targetPrice;
  if (isFiniteNum(d.angle)) out.angle = d.angle;
  if (d.visibility && typeof d.visibility === 'object') out.visibility = { ...d.visibility };
  if (typeof d.usesInterpolatedTime === 'boolean') out.usesInterpolatedTime = d.usesInterpolatedTime;
  const pat = sanitizePatternBars(d.patternBars);
  if (pat) out.patternBars = pat;
  const gb = sanitizePatternBars(d.ghostBars);
  if (gb) out.ghostBars = gb;
  if (d.ghostConfig && typeof d.ghostConfig === 'object') {
    out.ghostConfig = {
      count: clamp(isFiniteNum(d.ghostConfig.count) ? Math.round(d.ghostConfig.count) : 16, 4, 60),
      volatility: clamp(isFiniteNum(d.ghostConfig.volatility) ? d.ghostConfig.volatility : 0.012, 0.001, 0.15),
      seed: isFiniteNum(d.ghostConfig.seed) ? Math.round(d.ghostConfig.seed) : 1337,
    };
  }
  if (isFiniteNum(d.vpRows)) out.vpRows = clamp(Math.round(d.vpRows), 8, 64);
  if (isFiniteNum(d.vpValueAreaPct)) out.vpValueAreaPct = clamp(d.vpValueAreaPct, 0.4, 0.95);
  const tbl = normalizeTableData(d.tableData);
  if (tbl) out.tableData = tbl;
  const img = sanitizeImageDataUrl(d.imageDataUrl);
  if (img) out.imageDataUrl = img;
  if (isFiniteNum(d.imageOpacity)) out.imageOpacity = clamp(d.imageOpacity, 0.05, 1);
  if (typeof d.spiralReverse === 'boolean') out.spiralReverse = d.spiralReverse;
  if (isFiniteNum(d.createdAt)) out.createdAt = d.createdAt;
  return out;
}

/**
 * Explicitly strips transient runtime state (`geom`, `tempDraw`, `hoverBarIdx`, `hoverY`, `selectedDrawingIds`).
 */
export function serializeChartConfig(chart: ChartConfig): SerializedChartConfig {
  const marketType = safeMarketType(chart.marketType, 'spot');
  const safeTf = normalizeTimeframe(chart.tf);
  const appearance = sanitizePartialAppearance(chart.appearance);
  const footprintSettings = sanitizePartialFootprintSettings(chart.footprintSettings);
  const scaleConfig = sanitizePartialScaleConfig(chart.scaleConfig);
  const timeAxisConfig = sanitizePartialTimeAxisConfig(chart.timeAxisConfig);
  const sessionConfig = sanitizePartialSessionConfig(chart.sessionConfig);
  const drawingGroups = sanitizeDrawingGroups(chart.drawingGroups);
  return {
    id: chart.id || `c_${Math.random().toString(36).slice(2, 8)}`,
    symbol: String(chart.symbol || 'BTCUSDT').toUpperCase(),
    tf: isTimeframeSupportedOnMarket(safeTf, marketType) ? safeTf : '1m',
    providerId: chart.providerId || marketTypeToProviderId(marketType),
    marketType,
    seriesType: VALID_SERIES_TYPES.includes(chart.seriesType as SeriesType)
      ? (chart.seriesType as SeriesType)
      : 'kline',
    contractType: VALID_CONTRACT_TYPES.includes(chart.contractType as ContinuousContractType)
      ? (chart.contractType as ContinuousContractType)
      : 'PERPETUAL',
    pair: String(chart.pair || chart.symbol || 'BTCUSDT').toUpperCase(),
    type: safeChartType(chart.type, 'candle'),
    logScale: Boolean(chart.logScale),
    autoScale: chart.autoScale !== false,
    scaleMult: isFiniteNum(chart.scaleMult) ? clamp(chart.scaleMult, 0.3, 4.0) : 1,
    viewCount: isFiniteNum(chart.viewCount) ? Math.round(clamp(chart.viewCount, 20, 450)) : 140,
    offset: isFiniteNum(chart.offset) ? Math.max(0, Math.round(chart.offset)) : 0,
    ...(isFiniteNum(chart.futureOffsetBars) && chart.futureOffsetBars > 0
      ? { futureOffsetBars: Math.round(clamp(chart.futureOffsetBars, 0, 120)) }
      : {}),
    compareSym: typeof chart.compareSym === 'string' && chart.compareSym.trim() ? chart.compareSym.toUpperCase() : null,
    showStructure: Boolean(chart.showStructure),
    ...(chart.showFootprint ? { showFootprint: true } : {}),
    ...(footprintSettings ? { footprintSettings } : {}),
    ...(appearance ? { appearance } : {}),
    ...(scaleConfig ? { scaleConfig } : {}),
    ...(timeAxisConfig ? { timeAxisConfig } : {}),
    ...(sessionConfig ? { sessionConfig } : {}),
    ...(drawingGroups ? { drawingGroups } : {}),
    indicators: Array.isArray(chart.indicators) ? chart.indicators.map(cloneIndicator) : defaultIndicators(),
    drawings: Array.isArray(chart.drawings) ? chart.drawings.map(cloneDrawing) : [],
  };
}

export function deserializeChartConfig(raw: Partial<SerializedChartConfig>): ChartConfig {
  const marketType = safeMarketType(raw.marketType, 'spot');
  const symbol = typeof raw.symbol === 'string' && raw.symbol.trim() ? raw.symbol.trim().toUpperCase() : 'BTCUSDT';
  const normTf = normalizeTimeframe(typeof raw.tf === 'string' ? raw.tf : '1h');
  const safeTf = isTimeframeSupportedOnMarket(normTf, marketType) ? normTf : '1m';
  const appearance = sanitizePartialAppearance(raw.appearance);
  const footprintSettings = sanitizePartialFootprintSettings(raw.footprintSettings);
  const scaleConfig = sanitizePartialScaleConfig(raw.scaleConfig);
  const timeAxisConfig = sanitizePartialTimeAxisConfig(raw.timeAxisConfig);
  const sessionConfig = sanitizePartialSessionConfig(raw.sessionConfig);
  const drawingGroups = sanitizeDrawingGroups(raw.drawingGroups);

  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id : `c_${Math.random().toString(36).slice(2, 8)}`,
    symbol,
    tf: safeTf,
    providerId: safeProviderId(raw.providerId, marketTypeToProviderId(marketType)),
    marketType,
    seriesType: VALID_SERIES_TYPES.includes(raw.seriesType as SeriesType)
      ? (raw.seriesType as SeriesType)
      : 'kline',
    contractType: VALID_CONTRACT_TYPES.includes(raw.contractType as ContinuousContractType)
      ? (raw.contractType as ContinuousContractType)
      : 'PERPETUAL',
    pair:
      typeof raw.pair === 'string' && raw.pair.trim()
        ? raw.pair.trim().toUpperCase()
        : symbol.replace(/_PERP$|_\d+$/, ''),
    type: safeChartType(raw.type, 'candle'),
    logScale: Boolean(raw.logScale),
    autoScale: raw.autoScale !== false,
    scaleMult: isFiniteNum(raw.scaleMult) ? clamp(raw.scaleMult, 0.3, 4.0) : 1,
    viewCount: isFiniteNum(raw.viewCount) ? Math.round(clamp(raw.viewCount, 20, 450)) : 140,
    offset: isFiniteNum(raw.offset) ? Math.max(0, Math.round(raw.offset)) : 0,
    futureOffsetBars: isFiniteNum(raw.futureOffsetBars) ? Math.round(clamp(raw.futureOffsetBars, 0, 120)) : 0,
    compareSym:
      typeof raw.compareSym === 'string' && raw.compareSym.trim() ? raw.compareSym.trim().toUpperCase() : null,
    showStructure: Boolean(raw.showStructure),
    showFootprint: Boolean(raw.showFootprint),
    ...(footprintSettings ? { footprintSettings } : {}),
    ...(appearance ? { appearance } : {}),
    ...(scaleConfig ? { scaleConfig } : {}),
    ...(timeAxisConfig ? { timeAxisConfig } : {}),
    ...(sessionConfig ? { sessionConfig } : {}),
    ...(drawingGroups ? { drawingGroups } : {}),
    selectedDrawingIds: [],
    indicators: Array.isArray(raw.indicators) ? raw.indicators.map(cloneIndicator) : defaultIndicators(),
    drawings: Array.isArray(raw.drawings) ? raw.drawings.map(cloneDrawing) : [],
    tempDraw: null,
    hoverBarIdx: null,
    hoverY: null,
  };
}

export function generateWorkspaceId(): string {
  return `ws_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createDefaultWorkspaces(): WorkspaceRecord[] {
  const now = new Date().toISOString();
  const makeDefaultChart = (symbol: string, tf: Timeframe = '1h'): SerializedChartConfig => ({
    id: `c_${symbol.toLowerCase()}_${Math.random().toString(36).slice(2, 6)}`,
    symbol,
    tf,
    providerId: 'binance-spot',
    marketType: 'spot',
    seriesType: 'kline',
    contractType: 'PERPETUAL',
    pair: symbol,
    type: 'candle',
    logScale: false,
    autoScale: true,
    scaleMult: 1,
    viewCount: 140,
    offset: 0,
    compareSym: null,
    showStructure: false,
    indicators: defaultIndicators(),
    drawings: [],
  });

  return [
    {
      id: 'ws_default_majors_2x',
      name: 'Binance Spot Majors (2-Split)',
      schemaVersion: 2,
      createdAt: now,
      updatedAt: now,
      layout: 2,
      focusedIdx: 0,
      feedMode: 'binance-spot',
      charts: [makeDefaultChart('BTCUSDT'), makeDefaultChart('ETHUSDT')],
      sync: { crosshair: true, symbol: false, timeframe: false, range: false, drawings: false },
      display: { showDrawings: true, showVP: true, showSessions: true },
      dock: {
        rightCollapsed: false,
        bottomCollapsed: false,
        rightTab: 'scanner',
        bottomTab: 'depth',
        rightWidth: 330,
        bottomHeight: 195,
      },
      syms: ['BTCUSDT', 'ETHUSDT'],
    },
    {
      id: 'ws_default_desk_4x',
      name: 'Binance 4-Grid Desk',
      schemaVersion: 2,
      createdAt: now,
      updatedAt: now,
      layout: 4,
      focusedIdx: 0,
      feedMode: 'binance-spot',
      charts: [
        makeDefaultChart('BTCUSDT'),
        makeDefaultChart('ETHUSDT'),
        makeDefaultChart('SOLUSDT'),
        makeDefaultChart('BNBUSDT'),
      ],
      sync: { crosshair: true, symbol: false, timeframe: false, range: false, drawings: false },
      display: { showDrawings: true, showVP: true, showSessions: true },
      dock: {
        rightCollapsed: false,
        bottomCollapsed: false,
        rightTab: 'scanner',
        bottomTab: 'depth',
        rightWidth: 330,
        bottomHeight: 195,
      },
      syms: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'],
    },
  ];
}

export function migrateLegacyWorkspace(raw: unknown, idx = 0): WorkspaceRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : `Migrated Workspace ${idx + 1}`;
  const layout = safeLayout(obj.layout, 1);
  const rawSyms = Array.isArray(obj.syms)
    ? obj.syms.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).map((s) => s.trim().toUpperCase())
    : ['BTCUSDT'];
  const syms = rawSyms.length ? rawSyms : ['BTCUSDT'];
  const now = new Date().toISOString();

  // If already a v2-like record with `charts`, validate/sanitize it cleanly
  if (Array.isArray(obj.charts) && obj.charts.length > 0) {
    const charts = obj.charts
      .map((c) => (c && typeof c === 'object' ? serializeChartConfig(deserializeChartConfig(c as Partial<SerializedChartConfig>)) : null))
      .filter((c): c is SerializedChartConfig => Boolean(c));
    if (charts.length) {
      const defaults = createDefaultSettings();
      const rawDisplay = (obj.display && typeof obj.display === 'object' ? obj.display : {}) as Record<string, unknown>;
      const rawDock = (obj.dock && typeof obj.dock === 'object' ? obj.dock : {}) as Record<string, unknown>;
      return {
        id: typeof obj.id === 'string' && obj.id.trim() ? obj.id : generateWorkspaceId(),
        name,
        schemaVersion: 2,
        createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : now,
        updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : now,
        layout,
        focusedIdx: isFiniteNum(obj.focusedIdx) ? clamp(Math.round(obj.focusedIdx), 0, Math.max(0, layout - 1)) : 0,
        feedMode: safeFeedMode(obj.feedMode, 'binance-spot'),
        charts,
        sync: safeSyncState(obj.sync, defaults.behaviour.defaultSync),
        display: {
          showDrawings: typeof rawDisplay.showDrawings === 'boolean' ? rawDisplay.showDrawings : true,
          showVP: typeof rawDisplay.showVP === 'boolean' ? rawDisplay.showVP : true,
          showSessions: typeof rawDisplay.showSessions === 'boolean' ? rawDisplay.showSessions : true,
        },
        dock: {
          rightCollapsed: typeof rawDock.rightCollapsed === 'boolean' ? rawDock.rightCollapsed : false,
          bottomCollapsed: typeof rawDock.bottomCollapsed === 'boolean' ? rawDock.bottomCollapsed : false,
          rightTab: safeRightTab(rawDock.rightTab, 'scanner'),
          bottomTab: safeBottomTab(rawDock.bottomTab, 'depth'),
          rightWidth: isFiniteNum(rawDock.rightWidth) ? Math.round(clamp(rawDock.rightWidth, 240, 540)) : 330,
          bottomHeight: isFiniteNum(rawDock.bottomHeight) ? Math.round(clamp(rawDock.bottomHeight, 90, 380)) : 195,
        },
        appearanceOverrides: sanitizePartialAppearance(obj.appearanceOverrides),
        syms: charts.slice(0, layout).map((c) => c.symbol),
      };
    }
  }

  // Legacy v1 `{ name, layout, syms }` migration
  const charts: SerializedChartConfig[] = syms.map((s, i) => ({
    id: `c_mig_${idx}_${i}_${Math.random().toString(36).slice(2, 6)}`,
    symbol: s,
    tf: '1h',
    providerId: 'binance-spot',
    marketType: 'spot',
    seriesType: 'kline',
    contractType: 'PERPETUAL',
    pair: s.replace(/_PERP$|_\d+$/, ''),
    type: 'candle',
    logScale: false,
    autoScale: true,
    scaleMult: 1,
    viewCount: 140,
    offset: 0,
    compareSym: null,
    showStructure: false,
    indicators: defaultIndicators(),
    drawings: [],
  }));

  return {
    id: generateWorkspaceId(),
    name,
    schemaVersion: 2,
    createdAt: now,
    updatedAt: now,
    layout,
    focusedIdx: 0,
    feedMode: 'binance-spot',
    charts,
    sync: { crosshair: true, symbol: false, timeframe: false, range: false, drawings: false },
    display: { showDrawings: true, showVP: true, showSessions: true },
    dock: {
      rightCollapsed: false,
      bottomCollapsed: false,
      rightTab: 'scanner',
      bottomTab: 'depth',
      rightWidth: 330,
      bottomHeight: 195,
    },
    syms: charts.slice(0, layout).map((c) => c.symbol),
  };
}

export interface WorkspaceSnapshotInput {
  name: string;
  layout: LayoutCount;
  focusedIdx: number;
  feedMode: FeedMode;
  charts: ChartConfig[];
  sync: SyncState;
  display: WorkspaceDisplayPrefs;
  dock: WorkspaceDockPrefs;
  appearanceOverrides?: Partial<ChartAppearancePrefs>;
}

export function createWorkspaceRecord(input: WorkspaceSnapshotInput, existingId?: string): WorkspaceRecord {
  const now = new Date().toISOString();
  const serialized = input.charts.map(serializeChartConfig);
  return {
    id: existingId || generateWorkspaceId(),
    name: input.name.trim() || `Workspace (${input.layout}× ${serialized[0]?.symbol || 'BTCUSDT'})`,
    schemaVersion: 2,
    createdAt: now,
    updatedAt: now,
    layout: input.layout,
    focusedIdx: clamp(input.focusedIdx, 0, Math.max(0, input.layout - 1)),
    feedMode: input.feedMode,
    charts: serialized,
    sync: { ...input.sync },
    display: { ...input.display },
    dock: { ...input.dock },
    ...(input.appearanceOverrides ? { appearanceOverrides: { ...input.appearanceOverrides } } : {}),
    syms: serialized.slice(0, input.layout).map((c) => c.symbol),
  };
}

export function updateWorkspaceRecord(
  existing: WorkspaceRecord,
  input: Omit<WorkspaceSnapshotInput, 'name'> & { name?: string }
): WorkspaceRecord {
  const serialized = input.charts.map(serializeChartConfig);
  return {
    ...existing,
    name: input.name?.trim() || existing.name,
    schemaVersion: 2,
    updatedAt: new Date().toISOString(),
    layout: input.layout,
    focusedIdx: clamp(input.focusedIdx, 0, Math.max(0, input.layout - 1)),
    feedMode: input.feedMode,
    charts: serialized,
    sync: { ...input.sync },
    display: { ...input.display },
    dock: { ...input.dock },
    ...(input.appearanceOverrides ? { appearanceOverrides: { ...input.appearanceOverrides } } : {}),
    syms: serialized.slice(0, input.layout).map((c) => c.symbol),
  };
}

export function renameWorkspaceRecord(record: WorkspaceRecord, newName: string): WorkspaceRecord {
  const cleaned = newName.trim();
  if (!cleaned) return record;
  return {
    ...record,
    name: cleaned,
    updatedAt: new Date().toISOString(),
  };
}

export function duplicateWorkspaceRecord(record: WorkspaceRecord, newName?: string): WorkspaceRecord {
  const now = new Date().toISOString();
  const clonedCharts = record.charts.map((c) => ({
    ...c,
    id: `c_${Math.random().toString(36).slice(2, 8)}`,
    indicators: c.indicators.map(cloneIndicator),
    drawings: c.drawings.map(cloneDrawing),
  }));
  return {
    ...record,
    id: generateWorkspaceId(),
    name: newName?.trim() || `${record.name} (Copy)`,
    createdAt: now,
    updatedAt: now,
    charts: clonedCharts,
    sync: { ...record.sync },
    display: { ...record.display },
    dock: { ...record.dock },
    syms: clonedCharts.slice(0, record.layout).map((c) => c.symbol),
  };
}

export function toLegacySavedWorkspace(record: WorkspaceRecord): SavedWorkspace {
  return {
    id: record.id,
    name: record.name,
    layout: record.layout,
    syms: record.charts.slice(0, record.layout).map((c) => c.symbol),
  };
}

export interface WorkspaceRepository {
  loadState(): PersistenceResult<WorkspaceStorePayload>;
  saveState(payload: WorkspaceStorePayload): PersistenceResult<WorkspaceStorePayload>;
  clear(): PersistenceResult;
}

export class LocalStorageWorkspaceRepository implements WorkspaceRepository {
  constructor(
    private readonly storage: StorageLike | null = getBrowserStorage(),
    private readonly key: string = WORKSPACES_STORAGE_KEY,
    private readonly legacyKey: string = LEGACY_WORKSPACES_STORAGE_KEY
  ) {}

  loadState(): PersistenceResult<WorkspaceStorePayload> {
    const defaults = createDefaultWorkspaces();
    const defaultPayload: WorkspaceStorePayload = {
      schemaVersion: 2,
      activeWorkspaceId: defaults[0]?.id ?? null,
      workspaces: defaults,
    };

    if (!this.storage) {
      return { ok: true, data: defaultPayload };
    }

    try {
      const rawV2 = this.storage.getItem(this.key);
      if (rawV2) {
        const parsed = JSON.parse(rawV2) as Partial<WorkspaceStorePayload>;
        if (parsed && Array.isArray(parsed.workspaces)) {
          const valid = parsed.workspaces
            .map((w, i) => migrateLegacyWorkspace(w, i))
            .filter((w): w is WorkspaceRecord => Boolean(w));
          if (valid.length > 0) {
            const activeExists = valid.some((w) => w.id === parsed.activeWorkspaceId);
            return {
              ok: true,
              data: {
                schemaVersion: 2,
                activeWorkspaceId: activeExists ? parsed.activeWorkspaceId! : valid[0].id,
                workspaces: valid,
              },
              migrated: parsed.schemaVersion !== 2,
            };
          }
        }
        // Corrupt v2 shape — try legacy fallback before using defaults
      }

      const rawLegacy = this.storage.getItem(this.legacyKey);
      if (rawLegacy) {
        const legacyParsed = JSON.parse(rawLegacy);
        if (Array.isArray(legacyParsed) && legacyParsed.length > 0) {
          const migrated = legacyParsed
            .map((w, i) => migrateLegacyWorkspace(w, i))
            .filter((w): w is WorkspaceRecord => Boolean(w));
          if (migrated.length > 0) {
            const payload: WorkspaceStorePayload = {
              schemaVersion: 2,
              activeWorkspaceId: migrated[0].id,
              workspaces: migrated,
            };
            // Best-effort write-through to versioned key
            this.saveState(payload);
            return { ok: true, data: payload, migrated: true };
          }
        }
      }

      return {
        ok: true,
        data: defaultPayload,
        recoveredFromCorruption: Boolean(rawV2),
      };
    } catch (err) {
      return {
        ok: false,
        data: defaultPayload,
        recoveredFromCorruption: true,
        error: err instanceof Error ? err.message : 'Corrupt or inaccessible workspace storage',
      };
    }
  }

  saveState(payload: WorkspaceStorePayload): PersistenceResult<WorkspaceStorePayload> {
    if (!this.storage) {
      return { ok: false, data: payload, error: 'Storage unavailable' };
    }
    try {
      const normalized: WorkspaceStorePayload = {
        schemaVersion: 2,
        activeWorkspaceId: payload.activeWorkspaceId,
        workspaces: payload.workspaces,
      };
      this.storage.setItem(this.key, JSON.stringify(normalized));
      return { ok: true, data: normalized };
    } catch (err) {
      return {
        ok: false,
        data: payload,
        error: err instanceof Error ? err.message : 'Failed to save workspaces (quota or access denied)',
      };
    }
  }

  clear(): PersistenceResult {
    if (!this.storage) return { ok: false, error: 'Storage unavailable' };
    try {
      this.storage.removeItem(this.key);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to clear workspaces' };
    }
  }
}
