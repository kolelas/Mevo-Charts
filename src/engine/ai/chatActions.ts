/**
 * MEVO AI Chat — Unified In-Chat Action Engine
 *
 * Parses, validates, resolves, and executes structured workspace actions emitted
 * by MEVO AI directly inside chat:
 *   - Built-in indicators (add / toggle / remove)
 *   - Chart overlays & scales (VP, sessions, footprint, events, drawings, log/auto)
 *   - Chart drawings (trendlines, rays, channels, hlines, vlines, fibs, boxes,
 *     long/short positions, arrows, notes, callouts, text, anchored VWAP/VP)
 *   - Chart settings (symbol, timeframe, chart mode)
 *   - MEVO Script v1.0 inline compilation, saving & chart attachment
 *   - Quant Lab StrategyDefinition normalization, inline backtesting & saving
 *   - Explicit-intent-only module navigation (`open_module`)
 *
 * Pure and side-effect free (except optional localStorage helpers called from UI).
 * Never fabricates prices, swings, or backtest numbers — anchors resolve strictly
 * against real loaded OHLCV `bars`.
 */

import { DEFAULT_FIB_EXTENSION_LEVELS, DEFAULT_FIB_RETRACEMENT_LEVELS, TOOL_META_MAP } from '../drawings/catalog';
import { IND_CATALOG } from '../indicators';
import { compileMevoScript } from '../mevoscript';
import type { CompiledScript } from '../mevoscript/types';
import { DEFAULT_RISK_CONFIG, getDefaultCostModelForMarket } from '../quant/lab/costsAndRisk';
import {
  createEmptyConditionGroup,
  validateStrategyDefinition,
} from '../quant/lab/presets';
import { runUniversalBacktest } from '../quant/lab/simulator';
import type {
  BacktestRunConfig,
  PerformanceReport,
  StrategyDefinition,
} from '../quant/lab/types';
import type {
  AdapterMeta,
  Bar,
  ChartConfig,
  ChartType,
  DrawingLineStyle,
  DrawingObject,
  DrawingTool,
  MarketType,
  Timeframe,
} from '../../types/mevo';

export type ChatOverlayKey =
  | 'vp'
  | 'sessions'
  | 'footprint'
  | 'events'
  | 'drawings'
  | 'logScale'
  | 'autoScale';

export type ChatModuleTarget =
  | 'script_studio'
  | 'quant_lab'
  | 'scanner'
  | 'journal'
  | 'calendar'
  | 'fundamentals'
  | 'intelligence'
  | 'replay'
  | 'indicators';

export type AnchorPriceSelector =
  | number
  | 'open'
  | 'high'
  | 'low'
  | 'close'
  | 'hl2'
  | 'hlc3'
  | 'ohlc4'
  | 'swing_high'
  | 'swing_low';

export interface DrawingAnchorSpec {
  /** Relative offset from latest loaded bar: 0 = last bar, -20 = 20 bars ago, +5 = future */
  barOffset?: number;
  /** Explicit bar index inside loaded bars */
  barIndex?: number;
  /** Explicit Unix timestamp (ms) */
  timestamp?: number;
  /** Exact price or OHLC / swing keyword snapped to real bar data */
  price?: AnchorPriceSelector;
}

export interface AddIndicatorAction {
  type: 'add_indicator';
  indicatorId: string;
  period?: number;
  color?: string;
  width?: number;
  label?: string;
}

export interface ToggleIndicatorAction {
  type: 'toggle_indicator';
  indicatorId: string;
  uid?: string;
  visible?: boolean;
  label?: string;
}

export interface RemoveIndicatorAction {
  type: 'remove_indicator';
  indicatorId: string;
  uid?: string;
  label?: string;
}

export interface SetOverlayAction {
  type: 'set_overlay';
  overlay: ChatOverlayKey;
  enabled?: boolean;
  label?: string;
}

export interface AddDrawingAction {
  type: 'add_drawing';
  tool: DrawingTool;
  anchor1: DrawingAnchorSpec;
  anchor2?: DrawingAnchorSpec;
  anchor3?: DrawingAnchorSpec;
  color?: string;
  fillColor?: string;
  fillOpacity?: number;
  lineWidth?: number;
  lineStyle?: DrawingLineStyle;
  text?: string;
  name?: string;
  stopPrice?: number;
  targetPrice?: number;
  extendLeft?: boolean;
  extendRight?: boolean;
  label?: string;
}

export interface DeleteLastDrawingAction {
  type: 'delete_last_drawing';
  tool?: DrawingTool;
  label?: string;
}

export interface ClearDrawingsAction {
  type: 'clear_drawings';
  tool?: DrawingTool;
  label?: string;
}

export interface SetChartAction {
  type: 'set_chart';
  symbol?: string;
  timeframe?: Timeframe;
  chartType?: ChartType;
  label?: string;
}

export interface OpenModuleAction {
  type: 'open_module';
  module: ChatModuleTarget;
  reason?: string;
  label?: string;
}

export type MevoChatAction =
  | AddIndicatorAction
  | ToggleIndicatorAction
  | RemoveIndicatorAction
  | SetOverlayAction
  | AddDrawingAction
  | DeleteLastDrawingAction
  | ClearDrawingsAction
  | SetChartAction
  | OpenModuleAction;

export interface ExtractedScriptBlock {
  id: string;
  code: string;
  compiled: CompiledScript;
  startIndex: number;
}

export interface ExtractedStrategyBlock {
  id: string;
  rawJson: string;
  strategy: StrategyDefinition | null;
  errors: string[];
  warnings: string[];
  startIndex: number;
}

export interface ExtractedActionBlock {
  id: string;
  rawJson: string;
  actions: MevoChatAction[];
  errors: string[];
  startIndex: number;
}

const VALID_INDICATOR_IDS = new Set(IND_CATALOG.map((i) => i.id.toLowerCase()));
const VALID_OVERLAYS = new Set<ChatOverlayKey>([
  'vp',
  'sessions',
  'footprint',
  'events',
  'drawings',
  'logScale',
  'autoScale',
]);
const VALID_TIMEFRAMES = new Set<Timeframe>([
  '1s', '1m', '2m', '3m', '5m', '10m', '15m', '30m', '45m', '1h', '90m', '2h', '4h', '6h', '8h', '12h', '1d', '3d', '1w',
]);
const VALID_CHART_TYPES = new Set<ChartType>([
  'candle', 'hollow', 'ohlc', 'line', 'area', 'baseline', 'heikin', 'renko', 'range',
]);
const VALID_MODULES = new Set<ChatModuleTarget>([
  'script_studio',
  'quant_lab',
  'scanner',
  'journal',
  'calendar',
  'fundamentals',
  'intelligence',
  'replay',
  'indicators',
]);
const VALID_LINE_STYLES = new Set<DrawingLineStyle>(['solid', 'dashed', 'dotted']);
const HEX_COLOR_RE = /^#[0-9a-f]{3,8}$/i;

const DRAWING_TOOL_ALIASES: Record<string, DrawingTool> = {
  trendline: 'trend',
  trend_line: 'trend',
  line: 'trend',
  horizontal: 'hline',
  horizontal_line: 'hline',
  support: 'hline',
  resistance: 'hline',
  level: 'hline',
  vertical: 'vline',
  vertical_line: 'vline',
  horizontal_ray: 'hray',
  vertical_ray: 'vray',
  extended_line: 'ext_trend',
  extended_trendline: 'ext_trend',
  channel: 'parallel_channel',
  fib_retracement: 'fib',
  fibonacci: 'fib',
  fib_extension: 'fib_ext',
  rectangle: 'rect',
  box: 'rect',
  zone: 'rect',
  long: 'long_pos',
  long_position: 'long_pos',
  short: 'short_pos',
  short_position: 'short_pos',
  label: 'text',
  annotation: 'text',
  avwap: 'anchored_vwap',
  frvp: 'fixed_range_vp',
  avp: 'anchored_vp',
};

const INDICATOR_ALIASES: Record<string, string> = {
  bollinger: 'bb',
  bollinger_bands: 'bb',
  bbands: 'bb',
  keltner: 'kc',
  donchian: 'dc',
  stochastic: 'stoch',
  market_structure: 'structure',
  smc: 'structure',
  bos: 'structure',
  pivot_points: 'pivots',
  anchored_vwap: 'avwap',
  bar_delta: 'bardelta',
};

function sanitizeColor(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return HEX_COLOR_RE.test(trimmed) ? trimmed : undefined;
}

function normalizeIndicatorId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  const mapped = INDICATOR_ALIASES[key] || key;
  return VALID_INDICATOR_IDS.has(mapped) ? mapped : null;
}

function normalizeDrawingTool(raw: unknown): DrawingTool | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  const mapped = (DRAWING_TOOL_ALIASES[key] || key) as DrawingTool;
  if (mapped in TOOL_META_MAP && !TOOL_META_MAP[mapped].isModeTool) {
    return mapped;
  }
  return null;
}

function parseAnchorSpec(raw: unknown): DrawingAnchorSpec | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const out: DrawingAnchorSpec = {};
  if (typeof obj.barOffset === 'number' && Number.isFinite(obj.barOffset)) {
    out.barOffset = Math.max(-5000, Math.min(200, Math.round(obj.barOffset)));
  }
  if (typeof obj.barIndex === 'number' && Number.isFinite(obj.barIndex)) {
    out.barIndex = Math.round(obj.barIndex);
  }
  if (typeof obj.timestamp === 'number' && Number.isFinite(obj.timestamp)) {
    out.timestamp = obj.timestamp;
  }
  if (typeof obj.price === 'number' && Number.isFinite(obj.price)) {
    out.price = obj.price;
  } else if (typeof obj.price === 'string') {
    const pKey = obj.price.trim().toLowerCase();
    if (
      pKey === 'open' ||
      pKey === 'high' ||
      pKey === 'low' ||
      pKey === 'close' ||
      pKey === 'hl2' ||
      pKey === 'hlc3' ||
      pKey === 'ohlc4' ||
      pKey === 'swing_high' ||
      pKey === 'swing_low'
    ) {
      out.price = pKey;
    }
  }
  if (
    out.barOffset === undefined &&
    out.barIndex === undefined &&
    out.timestamp === undefined &&
    out.price === undefined
  ) {
    return null;
  }
  return out;
}

export function validateMevoChatAction(raw: unknown): {
  ok: true;
  action: MevoChatAction;
} | {
  ok: false;
  error: string;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Action entry must be a JSON object.' };
  }
  const obj = raw as Record<string, unknown>;
  const rawType = typeof obj.type === 'string' ? obj.type.trim().toLowerCase() : '';
  const label = typeof obj.label === 'string' ? obj.label.trim().slice(0, 80) : undefined;

  switch (rawType) {
    case 'add_indicator': {
      const id = normalizeIndicatorId(obj.indicatorId ?? obj.id ?? obj.indicator);
      if (!id) {
        return {
          ok: false,
          error: `Unknown indicator "${String(obj.indicatorId ?? obj.id ?? '')}".`,
        };
      }
      const period =
        typeof obj.period === 'number' && Number.isFinite(obj.period) && obj.period >= 1 && obj.period <= 500
          ? Math.round(obj.period)
          : undefined;
      const width =
        typeof obj.width === 'number' && Number.isFinite(obj.width) && obj.width >= 0.5 && obj.width <= 6
          ? Number(obj.width.toFixed(2))
          : undefined;
      return {
        ok: true,
        action: {
          type: 'add_indicator',
          indicatorId: id,
          period,
          color: sanitizeColor(obj.color),
          width,
          label,
        },
      };
    }

    case 'toggle_indicator': {
      const id = normalizeIndicatorId(obj.indicatorId ?? obj.id ?? obj.indicator);
      if (!id && typeof obj.uid !== 'string') {
        return { ok: false, error: 'toggle_indicator requires indicatorId or uid.' };
      }
      return {
        ok: true,
        action: {
          type: 'toggle_indicator',
          indicatorId: id || String(obj.indicatorId ?? ''),
          uid: typeof obj.uid === 'string' ? obj.uid : undefined,
          visible: typeof obj.visible === 'boolean' ? obj.visible : undefined,
          label,
        },
      };
    }

    case 'remove_indicator': {
      const rawId = typeof obj.indicatorId === 'string' ? obj.indicatorId.trim().toLowerCase() : '';
      if (rawId === 'all') {
        return { ok: true, action: { type: 'remove_indicator', indicatorId: 'all', label } };
      }
      const id = normalizeIndicatorId(obj.indicatorId ?? obj.id ?? obj.indicator);
      if (!id && typeof obj.uid !== 'string') {
        return { ok: false, error: 'remove_indicator requires indicatorId, "all", or uid.' };
      }
      return {
        ok: true,
        action: {
          type: 'remove_indicator',
          indicatorId: id || String(obj.indicatorId ?? ''),
          uid: typeof obj.uid === 'string' ? obj.uid : undefined,
          label,
        },
      };
    }

    case 'set_overlay': {
      const rawOv = String(obj.overlay ?? '').trim();
      const normalizedOv = (
        rawOv === 'volume_profile' || rawOv === 'VP' ? 'vp' :
        rawOv === 'log' || rawOv === 'log_scale' ? 'logScale' :
        rawOv === 'auto' || rawOv === 'auto_scale' ? 'autoScale' :
        rawOv
      ) as ChatOverlayKey;
      if (!VALID_OVERLAYS.has(normalizedOv)) {
        return { ok: false, error: `Unknown overlay "${rawOv}".` };
      }
      return {
        ok: true,
        action: {
          type: 'set_overlay',
          overlay: normalizedOv,
          enabled: typeof obj.enabled === 'boolean' ? obj.enabled : undefined,
          label,
        },
      };
    }

    case 'add_drawing': {
      const tool = normalizeDrawingTool(obj.tool);
      if (!tool) {
        return { ok: false, error: `Unsupported drawing tool "${String(obj.tool ?? '')}".` };
      }
      const meta = TOOL_META_MAP[tool];
      const anchor1 =
        parseAnchorSpec(obj.anchor1 ?? obj.start ?? obj.p1) ||
        (typeof obj.price === 'number' && Number.isFinite(obj.price)
          ? { barOffset: -20, price: obj.price }
          : null);
      if (!anchor1) {
        return { ok: false, error: `Drawing "${tool}" is missing a valid anchor1.` };
      }
      const anchor2 = parseAnchorSpec(obj.anchor2 ?? obj.end ?? obj.p2) || undefined;
      const anchor3 = parseAnchorSpec(obj.anchor3 ?? obj.p3) || undefined;
      if (meta.anchors >= 2 && !anchor2 && tool !== 'long_pos' && tool !== 'short_pos') {
        return {
          ok: false,
          error: `Drawing "${tool}" requires anchor1 and anchor2.`,
        };
      }
      const lineStyle =
        typeof obj.lineStyle === 'string' && VALID_LINE_STYLES.has(obj.lineStyle as DrawingLineStyle)
          ? (obj.lineStyle as DrawingLineStyle)
          : undefined;
      const fillOpacity =
        typeof obj.fillOpacity === 'number' && Number.isFinite(obj.fillOpacity)
          ? Math.max(0, Math.min(1, obj.fillOpacity))
          : undefined;
      const lineWidth =
        typeof obj.lineWidth === 'number' && Number.isFinite(obj.lineWidth)
          ? Math.max(0.5, Math.min(6, Number(obj.lineWidth.toFixed(1))))
          : undefined;
      return {
        ok: true,
        action: {
          type: 'add_drawing',
          tool,
          anchor1,
          anchor2,
          anchor3,
          color: sanitizeColor(obj.color),
          fillColor: sanitizeColor(obj.fillColor),
          fillOpacity,
          lineWidth,
          lineStyle,
          text: typeof obj.text === 'string' ? obj.text.slice(0, 140) : undefined,
          name: typeof obj.name === 'string' ? obj.name.slice(0, 60) : undefined,
          stopPrice:
            typeof obj.stopPrice === 'number' && Number.isFinite(obj.stopPrice) ? obj.stopPrice : undefined,
          targetPrice:
            typeof obj.targetPrice === 'number' && Number.isFinite(obj.targetPrice) ? obj.targetPrice : undefined,
          extendLeft: typeof obj.extendLeft === 'boolean' ? obj.extendLeft : undefined,
          extendRight: typeof obj.extendRight === 'boolean' ? obj.extendRight : undefined,
          label,
        },
      };
    }

    case 'delete_last_drawing': {
      const tool = obj.tool ? normalizeDrawingTool(obj.tool) ?? undefined : undefined;
      return { ok: true, action: { type: 'delete_last_drawing', tool, label } };
    }

    case 'clear_drawings': {
      const tool = obj.tool ? normalizeDrawingTool(obj.tool) ?? undefined : undefined;
      return { ok: true, action: { type: 'clear_drawings', tool, label } };
    }

    case 'set_chart': {
      const symbol =
        typeof obj.symbol === 'string' && obj.symbol.trim()
          ? obj.symbol.trim().toUpperCase().slice(0, 20)
          : undefined;
      const timeframe =
        typeof obj.timeframe === 'string' && VALID_TIMEFRAMES.has(obj.timeframe.trim() as Timeframe)
          ? (obj.timeframe.trim() as Timeframe)
          : undefined;
      const chartType =
        typeof obj.chartType === 'string' && VALID_CHART_TYPES.has(obj.chartType.trim() as ChartType)
          ? (obj.chartType.trim() as ChartType)
          : undefined;
      if (!symbol && !timeframe && !chartType) {
        return { ok: false, error: 'set_chart requires symbol, timeframe, or chartType.' };
      }
      return { ok: true, action: { type: 'set_chart', symbol, timeframe, chartType, label } };
    }

    case 'open_module': {
      const mod = String(obj.module ?? '').trim().toLowerCase() as ChatModuleTarget;
      if (!VALID_MODULES.has(mod)) {
        return { ok: false, error: `Unknown module "${String(obj.module ?? '')}".` };
      }
      return {
        ok: true,
        action: {
          type: 'open_module',
          module: mod,
          reason: typeof obj.reason === 'string' ? obj.reason.slice(0, 120) : undefined,
          label,
        },
      };
    }

    default:
      return { ok: false, error: `Unknown action type "${rawType}".` };
  }
}

export function extractMevoActionsFromText(text: string): ExtractedActionBlock[] {
  const blocks: ExtractedActionBlock[] = [];
  const regex = /```mevo-action\s*\n([\s\S]*?)```/gi;
  let seq = 0;
  for (let match = regex.exec(text); match !== null; match = regex.exec(text)) {
    const rawJson = (match[1] || '').trim();
    const id = `actblk_${match.index}_${seq++}`;
    try {
      const parsed: unknown = JSON.parse(rawJson);
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { actions?: unknown[] }).actions)
          ? (parsed as { actions: unknown[] }).actions
          : [parsed];
      const actions: MevoChatAction[] = [];
      const errors: string[] = [];
      for (const entry of list) {
        const res = validateMevoChatAction(entry);
        if (res.ok) actions.push(res.action);
        else errors.push(res.error);
      }
      blocks.push({ id, rawJson, actions, errors, startIndex: match.index });
    } catch (err) {
      blocks.push({
        id,
        rawJson,
        actions: [],
        errors: [err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid mevo-action JSON'],
        startIndex: match.index,
      });
    }
  }
  return blocks;
}

export function extractMevoScriptsFromText(text: string): ExtractedScriptBlock[] {
  const blocks: ExtractedScriptBlock[] = [];
  const regex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let seq = 0;
  for (let match = regex.exec(text); match !== null; match = regex.exec(text)) {
    const lang = (match[1] || '').toLowerCase();
    const code = (match[2] || '').trim();
    if (lang === 'mevo-action' || lang === 'mevo-strategy' || lang === 'mevo-alert' || lang === 'mevo-scan') {
      continue;
    }
    const isScript =
      lang === 'mevoscript' ||
      lang === 'pine' ||
      lang === 'pinescript' ||
      code.includes('//@version=1') ||
      /^\s*indicator\s*\(/m.test(code);
    if (!isScript) continue;
    blocks.push({
      id: `scrblk_${match.index}_${seq++}`,
      code,
      compiled: compileMevoScript(code),
      startIndex: match.index,
    });
  }
  return blocks;
}

export function normalizeStrategyDraft(raw: unknown): {
  ok: true;
  strategy: StrategyDefinition;
  warnings: string[];
} | {
  ok: false;
  errors: string[];
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['Strategy draft must be a JSON object.'] };
  }
  const src = raw as Record<string, unknown>;
  const now = new Date().toISOString();
  const baseExits = (src.exits && typeof src.exits === 'object' ? src.exits : {}) as Record<string, unknown>;
  const baseOrders = (src.orders && typeof src.orders === 'object' ? src.orders : {}) as Record<string, unknown>;
  const baseRisk = (src.risk && typeof src.risk === 'object' ? src.risk : {}) as Record<string, unknown>;

  const normalized: StrategyDefinition = {
    id:
      typeof src.id === 'string' && src.id.trim()
        ? src.id.trim()
        : `strat_ai_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: typeof src.name === 'string' && src.name.trim() ? src.name.trim() : 'AI Strategy Draft',
    version: typeof src.version === 'number' && src.version >= 1 ? Math.round(src.version) : 1,
    description: typeof src.description === 'string' ? src.description : 'Created inside MEVO AI Chat.',
    category: (
      src.category === 'trend' ||
      src.category === 'mean_reversion' ||
      src.category === 'breakout' ||
      src.category === 'momentum' ||
      src.category === 'hybrid' ||
      src.category === 'custom_script'
        ? src.category
        : 'hybrid'
    ),
    tags: Array.isArray(src.tags)
      ? src.tags.filter((t): t is string => typeof t === 'string')
      : ['ai-chat'],
    directionMode:
      src.directionMode === 'long' || src.directionMode === 'short' || src.directionMode === 'both'
        ? src.directionMode
        : 'both',
    entryLong:
      src.entryLong && typeof src.entryLong === 'object'
        ? (src.entryLong as StrategyDefinition['entryLong'])
        : createEmptyConditionGroup('AND'),
    entryShort:
      src.entryShort && typeof src.entryShort === 'object'
        ? (src.entryShort as StrategyDefinition['entryShort'])
        : createEmptyConditionGroup('AND'),
    exitLong:
      src.exitLong && typeof src.exitLong === 'object'
        ? (src.exitLong as StrategyDefinition['exitLong'])
        : createEmptyConditionGroup('OR'),
    exitShort:
      src.exitShort && typeof src.exitShort === 'object'
        ? (src.exitShort as StrategyDefinition['exitShort'])
        : createEmptyConditionGroup('OR'),
    exits: {
      stopLossType:
        baseExits.stopLossType === 'none' ||
        baseExits.stopLossType === 'fixed_pct' ||
        baseExits.stopLossType === 'atr_mult'
          ? baseExits.stopLossType
          : 'atr_mult',
      stopLossValue: typeof baseExits.stopLossValue === 'number' ? baseExits.stopLossValue : 1.5,
      atrPeriod: typeof baseExits.atrPeriod === 'number' ? baseExits.atrPeriod : 14,
      takeProfitType:
        baseExits.takeProfitType === 'none' ||
        baseExits.takeProfitType === 'fixed_pct' ||
        baseExits.takeProfitType === 'rr_mult' ||
        baseExits.takeProfitType === 'atr_mult'
          ? baseExits.takeProfitType
          : 'rr_mult',
      takeProfitValue: typeof baseExits.takeProfitValue === 'number' ? baseExits.takeProfitValue : 2.0,
      trailingStopType:
        baseExits.trailingStopType === 'fixed_pct' || baseExits.trailingStopType === 'atr_mult'
          ? baseExits.trailingStopType
          : 'none',
      trailingStopValue: typeof baseExits.trailingStopValue === 'number' ? baseExits.trailingStopValue : 2.0,
      breakEvenEnabled: Boolean(baseExits.breakEvenEnabled),
      breakEvenTriggerR: typeof baseExits.breakEvenTriggerR === 'number' ? baseExits.breakEvenTriggerR : 1.0,
      breakEvenOffsetBps: typeof baseExits.breakEvenOffsetBps === 'number' ? baseExits.breakEvenOffsetBps : 5,
      partialExits: Array.isArray(baseExits.partialExits) ? baseExits.partialExits : [],
      maxHoldBars: typeof baseExits.maxHoldBars === 'number' ? baseExits.maxHoldBars : null,
      exitOnOppositeSignal:
        typeof baseExits.exitOnOppositeSignal === 'boolean' ? baseExits.exitOnOppositeSignal : true,
      reverseOnOppositeSignal: Boolean(baseExits.reverseOnOppositeSignal),
      ...(typeof baseExits.stopLossParamId === 'string' ? { stopLossParamId: baseExits.stopLossParamId } : {}),
      ...(typeof baseExits.takeProfitParamId === 'string' ? { takeProfitParamId: baseExits.takeProfitParamId } : {}),
    },
    orders: {
      entryOrderType:
        baseOrders.entryOrderType === 'limit' || baseOrders.entryOrderType === 'stop'
          ? baseOrders.entryOrderType
          : 'market',
      entryOffsetBps: typeof baseOrders.entryOffsetBps === 'number' ? baseOrders.entryOffsetBps : 0,
      orderExpiryBars: typeof baseOrders.orderExpiryBars === 'number' ? baseOrders.orderExpiryBars : 3,
    },
    risk: {
      ...DEFAULT_RISK_CONFIG,
      ...(baseRisk as Partial<StrategyDefinition['risk']>),
    },
    sessionFilter:
      src.sessionFilter && typeof src.sessionFilter === 'object'
        ? (src.sessionFilter as StrategyDefinition['sessionFilter'])
        : {
            enabled: false,
            allowedSessions: ['london', 'overlap', 'ny'],
            allowedDaysUtc: [0, 1, 2, 3, 4, 5, 6],
            startHourUtc: 0,
            endHourUtc: 0,
          },
    regimeFilter:
      src.regimeFilter && typeof src.regimeFilter === 'object'
        ? (src.regimeFilter as StrategyDefinition['regimeFilter'])
        : {
            enabled: false,
            allowedRegimes: ['trending_up', 'trending_down'],
          },
    parameters: Array.isArray(src.parameters)
      ? (src.parameters as StrategyDefinition['parameters'])
      : [],
    isPreset: false,
    createdAt: now,
    updatedAt: now,
  };

  const val = validateStrategyDefinition(normalized);
  if (!val.valid) {
    return { ok: false, errors: val.errors };
  }
  return { ok: true, strategy: normalized, warnings: val.warnings };
}

export function extractMevoStrategiesFromText(text: string): ExtractedStrategyBlock[] {
  const blocks: ExtractedStrategyBlock[] = [];
  const regex = /```mevo-strategy\s*\n([\s\S]*?)```/gi;
  let seq = 0;
  for (let match = regex.exec(text); match !== null; match = regex.exec(text)) {
    const rawJson = (match[1] || '').trim();
    const id = `strblk_${match.index}_${seq++}`;
    try {
      const parsed: unknown = JSON.parse(rawJson);
      const res = normalizeStrategyDraft(parsed);
      if (res.ok) {
        blocks.push({
          id,
          rawJson,
          strategy: res.strategy,
          errors: [],
          warnings: res.warnings,
          startIndex: match.index,
        });
      } else {
        blocks.push({
          id,
          rawJson,
          strategy: null,
          errors: res.errors,
          warnings: [],
          startIndex: match.index,
        });
      }
    } catch (err) {
      blocks.push({
        id,
        rawJson,
        strategy: null,
        errors: [err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid mevo-strategy JSON'],
        warnings: [],
        startIndex: match.index,
      });
    }
  }
  return blocks;
}

export interface DetectedSwing {
  index: number;
  offset: number;
  price: number;
  kind: 'HIGH' | 'LOW';
  t: number;
}

/**
 * Causal swing pivot detection over loaded bars (`radius` left/right closed bars).
 * Used both for telemetry context and resolving `swing_high` / `swing_low` drawing anchors.
 */
export function detectRecentSwings(
  bars: Bar[],
  radius = 3,
  maxLookback = 120
): DetectedSwing[] {
  const len = bars.length;
  if (len < radius * 2 + 3) return [];
  const start = Math.max(radius, len - maxLookback);
  const end = len - 1 - radius;
  const swings: DetectedSwing[] = [];

  for (let i = start; i <= end; i++) {
    const b = bars[i];
    let isHigh = true;
    let isLow = true;
    for (let k = 1; k <= radius; k++) {
      if (bars[i - k].h >= b.h || bars[i + k].h >= b.h) isHigh = false;
      if (bars[i - k].l <= b.l || bars[i + k].l <= b.l) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) {
      swings.push({ index: i, offset: i - (len - 1), price: b.h, kind: 'HIGH', t: b.t });
    } else if (isLow) {
      swings.push({ index: i, offset: i - (len - 1), price: b.l, kind: 'LOW', t: b.t });
    }
  }
  return swings;
}

function resolveAnchorCoordinate(
  spec: DrawingAnchorSpec,
  bars: Bar[],
  fallbackIdx: number
): { i: number; p: number; t?: number } {
  const lastIdx = Math.max(0, bars.length - 1);
  let idx = fallbackIdx;
  if (spec.barIndex !== undefined) {
    idx = Math.max(0, Math.min(lastIdx + 200, spec.barIndex));
  } else if (spec.barOffset !== undefined) {
    idx = Math.max(0, Math.min(lastIdx + 200, lastIdx + spec.barOffset));
  } else if (spec.timestamp !== undefined && bars.length > 0) {
    let bestIdx = 0;
    let bestDiff = Number.POSITIVE_INFINITY;
    for (let k = 0; k < bars.length; k++) {
      const diff = Math.abs(bars[k].t - spec.timestamp);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = k;
      }
    }
    idx = bestIdx;
  }

  const clampedIdx = Math.max(0, Math.min(lastIdx, idx));
  const bar = bars[clampedIdx];
  let price = bar ? bar.c : 0;

  if (typeof spec.price === 'number' && Number.isFinite(spec.price)) {
    price = spec.price;
  } else if (bar && typeof spec.price === 'string') {
    switch (spec.price) {
      case 'open':
        price = bar.o;
        break;
      case 'high':
        price = bar.h;
        break;
      case 'low':
        price = bar.l;
        break;
      case 'close':
        price = bar.c;
        break;
      case 'hl2':
        price = (bar.h + bar.l) / 2;
        break;
      case 'hlc3':
        price = (bar.h + bar.l + bar.c) / 3;
        break;
      case 'ohlc4':
        price = (bar.o + bar.h + bar.l + bar.c) / 4;
        break;
      case 'swing_high': {
        const swings = detectRecentSwings(bars, 3, 160).filter((s) => s.kind === 'HIGH');
        if (swings.length > 0) {
          const nearest = swings.reduce((a, b) =>
            Math.abs(a.index - clampedIdx) <= Math.abs(b.index - clampedIdx) ? a : b
          );
          idx = nearest.index;
          price = nearest.price;
        } else {
          price = bar.h;
        }
        break;
      }
      case 'swing_low': {
        const swings = detectRecentSwings(bars, 3, 160).filter((s) => s.kind === 'LOW');
        if (swings.length > 0) {
          const nearest = swings.reduce((a, b) =>
            Math.abs(a.index - clampedIdx) <= Math.abs(b.index - clampedIdx) ? a : b
          );
          idx = nearest.index;
          price = nearest.price;
        } else {
          price = bar.l;
        }
        break;
      }
      default:
        price = bar.c;
    }
  }

  const finalBar = bars[Math.max(0, Math.min(lastIdx, idx))];
  return {
    i: idx,
    p: price,
    t: idx <= lastIdx ? finalBar?.t : undefined,
  };
}

export function resolveDrawingFromAction(
  action: AddDrawingAction,
  bars: Bar[],
  nextId?: number
): DrawingObject {
  const meta = TOOL_META_MAP[action.tool];
  const lastIdx = Math.max(0, bars.length - 1);
  const a1 = resolveAnchorCoordinate(action.anchor1, bars, Math.max(0, lastIdx - 30));
  const a2 = action.anchor2
    ? resolveAnchorCoordinate(action.anchor2, bars, lastIdx)
    : { i: a1.i, p: a1.p, t: a1.t };

  const drawing: DrawingObject = {
    id: nextId ?? Date.now() + Math.floor(Math.random() * 10000),
    tool: action.tool,
    i1: a1.i,
    p1: a1.p,
    i2: a2.i,
    p2: a2.p,
    t1: a1.t,
    t2: a2.t,
    color: action.color || meta?.defaultColor || '#2563EB',
    fillColor: action.fillColor,
    fillOpacity: action.fillOpacity ?? (action.tool === 'rect' || action.tool === 'ellipse' ? 0.14 : undefined),
    lineWidth: action.lineWidth ?? 1.6,
    lineStyle: action.lineStyle ?? 'solid',
    text: action.text,
    name: action.name || action.label || `${meta?.shortName || action.tool} (AI)`,
    showLabel: Boolean(action.text || action.label),
    showPrice: true,
    showPercent: action.tool === 'fib' || action.tool === 'fib_ext' || action.tool === 'measure',
    extendLeft: action.extendLeft ?? (action.tool === 'ext_trend' || action.tool === 'ext_hline'),
    extendRight:
      action.extendRight ??
      (action.tool === 'ray' || action.tool === 'ext_trend' || action.tool === 'hray' || action.tool === 'fib'),
    visible: true,
    locked: false,
  };

  if (action.anchor3) {
    const a3 = resolveAnchorCoordinate(action.anchor3, bars, Math.min(lastIdx + 10, a2.i + 10));
    drawing.points = [
      { i: a1.i, p: a1.p, t: a1.t },
      { i: a2.i, p: a2.p, t: a2.t },
      { i: a3.i, p: a3.p, t: a3.t },
    ];
  }

  if (action.tool === 'fib') {
    drawing.fibLevels = DEFAULT_FIB_RETRACEMENT_LEVELS.map((l) => ({ ...l }));
  } else if (action.tool === 'fib_ext' || action.tool === 'fib_proj') {
    drawing.fibLevels = DEFAULT_FIB_EXTENSION_LEVELS.map((l) => ({ ...l }));
  }

  if (action.tool === 'long_pos' || action.tool === 'short_pos') {
    const entry = a1.p;
    const isLong = action.tool === 'long_pos';
    const lastRange = bars.length > 0 ? Math.abs(bars[lastIdx].h - bars[lastIdx].l) : entry * 0.01;
    const defaultRisk = Math.max(entry * 0.008, lastRange * 1.5);
    drawing.stopPrice = action.stopPrice ?? (isLong ? entry - defaultRisk : entry + defaultRisk);
    drawing.targetPrice =
      action.targetPrice ?? (isLong ? entry + defaultRisk * 2 : entry - defaultRisk * 2);
    if (a2.i <= a1.i) {
      drawing.i2 = a1.i + 20;
    }
  }

  return drawing;
}

export function runInlineStrategyBacktest(
  bars: Bar[],
  strategy: StrategyDefinition,
  opts: {
    symbol: string;
    marketType: MarketType;
    timeframe: Timeframe;
    provider?: string;
    meta?: AdapterMeta;
    startingCapital?: number;
  }
): PerformanceReport {
  const costModel = getDefaultCostModelForMarket(opts.marketType, opts.symbol);
  const config: BacktestRunConfig = {
    startingCapital: opts.startingCapital ?? 10_000,
    intrabarPolicy: 'conservative_sl_first',
    costModel,
    symbol: opts.symbol,
    timeframe: opts.timeframe,
    provider: opts.provider || opts.meta?.provider || 'active-chart',
    gapFillPolicy: 'realistic_gap_open',
    strategyId: strategy.id,
    strategyName: strategy.name,
  };
  return runUniversalBacktest(bars, strategy, config);
}

export function summarizeActionLabel(action: MevoChatAction): string {
  if (action.label) return action.label;
  switch (action.type) {
    case 'add_indicator': {
      const meta = IND_CATALOG.find((i) => i.id === action.indicatorId);
      const name = meta?.name || action.indicatorId.toUpperCase();
      return `Add ${name}${action.period ? ` (${action.period})` : ''}`;
    }
    case 'toggle_indicator':
      return `${action.visible === false ? 'Hide' : action.visible === true ? 'Show' : 'Toggle'} ${action.indicatorId.toUpperCase()}`;
    case 'remove_indicator':
      return action.indicatorId === 'all'
        ? 'Remove all indicators'
        : `Remove ${action.indicatorId.toUpperCase()}`;
    case 'set_overlay':
      return `${action.enabled === false ? 'Disable' : action.enabled === true ? 'Enable' : 'Toggle'} ${action.overlay}`;
    case 'add_drawing': {
      const meta = TOOL_META_MAP[action.tool];
      const suffix = action.text ? ` "${action.text.slice(0, 24)}"` : action.name ? ` · ${action.name}` : '';
      return `Draw ${meta?.shortName || action.tool}${suffix}`;
    }
    case 'delete_last_drawing':
      return action.tool ? `Delete last ${TOOL_META_MAP[action.tool]?.shortName || action.tool}` : 'Delete last drawing';
    case 'clear_drawings':
      return action.tool ? `Clear all ${TOOL_META_MAP[action.tool]?.shortName || action.tool}s` : 'Clear all drawings';
    case 'set_chart': {
      const parts: string[] = [];
      if (action.symbol) parts.push(action.symbol);
      if (action.timeframe) parts.push(action.timeframe);
      if (action.chartType) parts.push(action.chartType);
      return `Switch chart → ${parts.join(' · ')}`;
    }
    case 'open_module':
      return `Open ${action.module.replace(/_/g, ' ')}`;
  }
}

export function buildStructureTelemetryForAi(
  bars: Bar[],
  chart: ChartConfig,
  overlays: { showVP?: boolean; showSessions?: boolean; showDrawings?: boolean }
): string {
  const activeIndList = chart.indicators.map(
    (i) => `${i.kind === 'mevo-script' ? i.scriptName || i.id : i.id}(p=${i.period || 'auto'},vis=${i.visible})`
  );
  const overlayStr = `VP=${Boolean(overlays.showVP)}, Sessions=${Boolean(overlays.showSessions)}, DrawingsVis=${overlays.showDrawings !== false}, Footprint=${Boolean(chart.showFootprint)}, LogScale=${Boolean(chart.logScale)}`;
  if (!bars.length) {
    return `Chart Controls: Indicators=[${activeIndList.join(', ') || 'none'}] | Overlays=[${overlayStr}] | Drawings=${chart.drawings.length} | Swings=none (no bars loaded)`;
  }

  const swings = detectRecentSwings(bars, 3, 120);
  const lastHighs = swings.filter((s) => s.kind === 'HIGH').slice(-4);
  const lastLows = swings.filter((s) => s.kind === 'LOW').slice(-4);
  const highStr = lastHighs.map((s) => `${s.price.toPrecision(6)}@${s.offset}`).join(', ') || 'none';
  const lowStr = lastLows.map((s) => `${s.price.toPrecision(6)}@${s.offset}`).join(', ') || 'none';

  return [
    `Chart State: bars=${bars.length} (barOffset 0=latest, negative=past) | ActiveIndicators=[${activeIndList.join(', ') || 'none'}] | Overlays=[${overlayStr}] | Drawings=${chart.drawings.length}`,
    `Recent Swing Highs (price@barOffset): ${highStr}`,
    `Recent Swing Lows (price@barOffset): ${lowStr}`,
  ].join('\n');
}
