/**
 * MEVO AI Chat — Unified In-Chat Action Engine
 *
 * Parses, validates, resolves, and executes structured workspace actions emitted
 * by MEVO AI directly inside chat:
 *   - Built-in indicators (add / modify / toggle / remove)
 *   - Chart overlays & scales (VP, sessions, footprint, events, drawings, log/auto)
 *   - Chart drawings (trendlines, rays, channels, hlines, vlines, fibs, boxes,
 *     long/short positions, arrows, notes, callouts, text, anchored VWAP/VP)
 *   - Chart settings (symbol, timeframe, chart mode) & replay control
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
import { REPLAY_SPEED_OPTIONS } from '../replay/types';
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
  | 'indicators'
  | 'knowledge_centre'
  | 'alerts'
  | 'workspace'
  | 'settings';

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
  allowDuplicate?: boolean;
  label?: string;
}

export interface ModifyIndicatorAction {
  type: 'modify_indicator';
  indicatorId?: string;
  uid?: string;
  period?: number;
  color?: string;
  width?: number;
  visible?: boolean;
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

export type SwingPairMode =
  | 'latest_two_swing_lows'
  | 'latest_two_swing_highs'
  | 'latest_swing_range';

export type HorizontalLevelMode =
  | 'nearest_support'
  | 'nearest_resistance'
  | 'recent_high'
  | 'recent_low';

export type ReplayCommand =
  | 'start'
  | 'stop'
  | 'play'
  | 'pause'
  | 'step_forward'
  | 'step_back'
  | 'jump_start'
  | 'jump_end'
  | 'jump_previous_session'
  | 'jump_next_session'
  | 'step_multiple'
  | 'seek_timestamp'
  | 'set_speed';

export interface AddDrawingAction {
  type: 'add_drawing';
  tool: DrawingTool;
  anchor1?: DrawingAnchorSpec;
  anchor2?: DrawingAnchorSpec;
  anchor3?: DrawingAnchorSpec;
  points?: DrawingAnchorSpec[];
  swingPair?: SwingPairMode;
  levelMode?: HorizontalLevelMode;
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

export interface ModifyDrawingAction {
  type: 'modify_drawing';
  drawingId?: number;
  tool?: DrawingTool;
  name?: string;
  color?: string;
  fillColor?: string;
  fillOpacity?: number;
  lineWidth?: number;
  lineStyle?: DrawingLineStyle;
  text?: string;
  visible?: boolean;
  locked?: boolean;
  extendLeft?: boolean;
  extendRight?: boolean;
  label?: string;
}

export interface ManageAlertAction {
  type: 'manage_alert';
  operation: 'create' | 'modify' | 'pause' | 'resume' | 'delete';
  alertId?: string;
  name?: string;
  symbol?: string;
  marketType?: MarketType;
  timeframe?: Timeframe;
  conditionId?: string;
  conditionLeafId?: string;
  price?: number;
  threshold?: number;
  period?: number;
  fastPeriod?: number;
  slowPeriod?: number;
  lookback?: number;
  multiplier?: number;
  note?: string;
  label?: string;
}

export interface LogJournalEntryAction {
  type: 'log_journal_entry';
  operation: 'create_trade' | 'create_note';
  symbol?: string;
  direction?: 'LONG' | 'SHORT';
  entryPrice?: number;
  positionSize?: number;
  classification?: 'actual_imported' | 'manual_historical' | 'hypothetical_replay' | 'research_observation';
  strategyName?: string;
  title?: string;
  body?: string;
  tags?: string[];
  label?: string;
}

export interface ManageWorkspaceSettingsAction {
  type: 'manage_workspace_settings';
  operation: 'set_dock_location' | 'switch_workspace' | 'apply_template';
  dockModule?: string;
  dockLocation?: 'docked' | 'floating' | 'popout';
  workspaceId?: string;
  templateId?: string;
  label?: string;
}

export interface RemoveDrawingAction {
  type: 'remove_drawing';
  drawingId?: number;
  tool?: DrawingTool;
  name?: string;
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

export interface ControlReplayAction {
  type: 'control_replay';
  command: ReplayCommand;
  timestampMs?: number;
  speedMs?: number;
  stepBars?: number;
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
  | ModifyIndicatorAction
  | ToggleIndicatorAction
  | RemoveIndicatorAction
  | SetOverlayAction
  | AddDrawingAction
  | ModifyDrawingAction
  | RemoveDrawingAction
  | DeleteLastDrawingAction
  | ClearDrawingsAction
  | SetChartAction
  | ControlReplayAction
  | OpenModuleAction
  | ManageAlertAction
  | LogJournalEntryAction
  | ManageWorkspaceSettingsAction;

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
  'candle', 'hollow', 'ohlc', 'hl', 'line', 'line-markers', 'step', 'area',
  'baseline', 'heikin', 'renko', 'range', 'linebreak', 'kagi', 'pnf',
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
  'knowledge_centre',
  'alerts',
  'workspace',
  'settings',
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
  exponential_moving_average: 'ema',
  simple_moving_average: 'sma',
  moving_average: 'sma',
  weighted_moving_average: 'wma',
  hull_moving_average: 'hma',
  hull_ma: 'hma',
  kaufman_adaptive_moving_average: 'kama',
  volume_weighted_average_price: 'vwap',
  anchored_vwap: 'avwap',
  bollinger: 'bb',
  bollinger_band: 'bb',
  bollinger_bands: 'bb',
  bbands: 'bb',
  keltner: 'kc',
  keltner_channel: 'kc',
  keltner_channels: 'kc',
  donchian: 'dc',
  donchian_channel: 'dc',
  donchian_channels: 'dc',
  super_trend: 'supertrend',
  ichimoku_cloud: 'ichimoku',
  pivot_points: 'pivots',
  pivot: 'pivots',
  market_structure: 'structure',
  smc: 'structure',
  bos: 'structure',
  relative_strength_index: 'rsi',
  moving_average_convergence_divergence: 'macd',
  commodity_channel_index: 'cci',
  average_directional_index: 'adx',
  average_true_range: 'atr',
  stochastic: 'stoch',
  stochastic_oscillator: 'stoch',
  on_balance_volume: 'obv',
  money_flow_index: 'mfi',
  cumulative_volume_delta: 'cvd',
  bar_delta: 'bardelta',
};

const VALID_SWING_PAIRS = new Set<SwingPairMode>([
  'latest_two_swing_lows',
  'latest_two_swing_highs',
  'latest_swing_range',
]);

const VALID_LEVEL_MODES = new Set<HorizontalLevelMode>([
  'nearest_support',
  'nearest_resistance',
  'recent_high',
  'recent_low',
]);

const VALID_REPLAY_COMMANDS = new Set<ReplayCommand>([
  'start',
  'stop',
  'play',
  'pause',
  'step_forward',
  'step_back',
  'jump_start',
  'jump_end',
  'jump_previous_session',
  'jump_next_session',
  'step_multiple',
  'seek_timestamp',
  'set_speed',
]);

export const MAX_REPLAY_STEP_BARS = 500;
const VALID_REPLAY_SPEEDS_MS = new Set<number>(REPLAY_SPEED_OPTIONS.map((s) => s.intervalMs));

function sanitizeColor(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return HEX_COLOR_RE.test(trimmed) ? trimmed : undefined;
}

export function normalizeIndicatorId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  const mapped = INDICATOR_ALIASES[key] || key;
  return VALID_INDICATOR_IDS.has(mapped) ? mapped : null;
}

export function isDestructiveAction(action: MevoChatAction): boolean {
  if (action.type === 'clear_drawings') return true;
  if (action.type === 'remove_indicator' && action.indicatorId.toLowerCase() === 'all') {
    return true;
  }
  return false;
}

/**
 * Single source of truth for whether a validated action must pause at `awaiting_approval`
 * BEFORE consuming any single-use Phase 2 execution grant capability.
 */
export function doesActionRequireApproval(
  action: MevoChatAction,
  opts?: {
    autoApply?: boolean;
    approvedIds?: ReadonlySet<string>;
    actionId?: string;
  }
): boolean {
  if (opts?.actionId && opts.approvedIds?.has(opts.actionId)) {
    return false;
  }
  if (isDestructiveAction(action)) return true;
  if (
    action.type === 'manage_alert' ||
    action.type === 'log_journal_entry' ||
    action.type === 'manage_workspace_settings'
  ) {
    return true;
  }
  if (action.type === 'open_module' && Boolean(opts?.autoApply)) return true;
  return false;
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
          error: `Unknown indicator "${String(obj.indicatorId ?? obj.id ?? obj.indicator ?? '')}".`,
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
      const action: AddIndicatorAction = {
        type: 'add_indicator',
        indicatorId: id,
        period,
        color: sanitizeColor(obj.color),
        width,
        label,
      };
      if (typeof obj.allowDuplicate === 'boolean') {
        action.allowDuplicate = obj.allowDuplicate;
      }
      return { ok: true, action };
    }

    case 'modify_indicator': {
      const rawId = obj.indicatorId ?? obj.id ?? obj.indicator;
      const id = rawId !== undefined ? normalizeIndicatorId(rawId) : undefined;
      const uid = typeof obj.uid === 'string' && obj.uid.trim() ? obj.uid.trim() : undefined;
      if (rawId !== undefined && !id && !uid) {
        return {
          ok: false,
          error: `Unknown indicator "${String(rawId)}".`,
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
      const color = sanitizeColor(obj.color);
      const visible = typeof obj.visible === 'boolean' ? obj.visible : undefined;
      if (period === undefined && width === undefined && color === undefined && visible === undefined) {
        return {
          ok: false,
          error: 'modify_indicator requires at least one change (period, color, width, or visible).',
        };
      }
      return {
        ok: true,
        action: {
          type: 'modify_indicator',
          indicatorId: id ?? undefined,
          uid,
          period,
          color,
          width,
          visible,
          label,
        },
      };
    }

    case 'toggle_indicator': {
      const id = normalizeIndicatorId(obj.indicatorId ?? obj.id ?? obj.indicator);
      const uid = typeof obj.uid === 'string' && obj.uid.trim() ? obj.uid.trim() : undefined;
      if (!id && !uid) {
        return { ok: false, error: 'toggle_indicator requires a valid indicatorId or uid.' };
      }
      return {
        ok: true,
        action: {
          type: 'toggle_indicator',
          indicatorId: id || String(obj.indicatorId ?? ''),
          uid,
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
      const uid = typeof obj.uid === 'string' && obj.uid.trim() ? obj.uid.trim() : undefined;
      const customName =
        typeof obj.name === 'string' && obj.name.trim()
          ? obj.name.trim()
          : typeof obj.indicatorId === 'string' && obj.indicatorId.trim()
            ? obj.indicatorId.trim()
            : typeof obj.id === 'string' && obj.id.trim()
              ? obj.id.trim()
              : undefined;

      if (!id && !uid && !customName) {
        return { ok: false, error: 'remove_indicator requires a valid indicatorId, "all", uid, or script name.' };
      }
      return {
        ok: true,
        action: {
          type: 'remove_indicator',
          indicatorId: id || customName || '',
          uid,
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
      const swingPair =
        typeof obj.swingPair === 'string' && VALID_SWING_PAIRS.has(obj.swingPair as SwingPairMode)
          ? (obj.swingPair as SwingPairMode)
          : undefined;
      const levelMode =
        typeof obj.levelMode === 'string' && VALID_LEVEL_MODES.has(obj.levelMode as HorizontalLevelMode)
          ? (obj.levelMode as HorizontalLevelMode)
          : undefined;

      const parsedPoints = Array.isArray(obj.points)
        ? obj.points
            .map(parseAnchorSpec)
            .filter((p): p is DrawingAnchorSpec => p !== null)
            .slice(0, 7)
        : undefined;
      const points = parsedPoints && parsedPoints.length > 0 ? parsedPoints : undefined;

      const anchor1 =
        parseAnchorSpec(obj.anchor1 ?? obj.start ?? obj.p1) ||
        points?.[0] ||
        (typeof obj.price === 'number' && Number.isFinite(obj.price)
          ? { barOffset: -20, price: obj.price }
          : undefined);
      const anchor2 = parseAnchorSpec(obj.anchor2 ?? obj.end ?? obj.p2) || points?.[1] || undefined;
      const anchor3 = parseAnchorSpec(obj.anchor3 ?? obj.p3) || points?.[2] || undefined;

      const noAnchorsProvided = !anchor1 && !anchor2 && !points && !swingPair && !levelMode;
      const autoSwingAllowed = noAnchorsProvided && (tool === 'trend' || tool === 'ray' || tool === 'ext_trend');
      if (!anchor1 && !swingPair && !levelMode && !autoSwingAllowed) {
        return {
          ok: false,
          error: `Drawing "${tool}" is missing a valid anchor1, points, swingPair, or levelMode.`,
        };
      }
      if (
        meta.anchors >= 2 &&
        !anchor2 &&
        !swingPair &&
        !autoSwingAllowed &&
        tool !== 'long_pos' &&
        tool !== 'short_pos'
      ) {
        return {
          ok: false,
          error: `Drawing "${tool}" requires anchor1 and anchor2 (or swingPair / points).`,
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
          points,
          swingPair,
          levelMode,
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

    case 'modify_drawing': {
      const drawingId =
        typeof obj.drawingId === 'number' && Number.isFinite(obj.drawingId)
          ? obj.drawingId
          : undefined;
      const tool = obj.tool ? normalizeDrawingTool(obj.tool) ?? undefined : undefined;
      const color = sanitizeColor(obj.color);
      const fillColor = sanitizeColor(obj.fillColor);
      const fillOpacity =
        typeof obj.fillOpacity === 'number' && Number.isFinite(obj.fillOpacity)
          ? Math.max(0, Math.min(1, obj.fillOpacity))
          : undefined;
      const lineWidth =
        typeof obj.lineWidth === 'number' && Number.isFinite(obj.lineWidth)
          ? Math.max(0.5, Math.min(6, Number(obj.lineWidth.toFixed(1))))
          : undefined;
      const lineStyle =
        typeof obj.lineStyle === 'string' && VALID_LINE_STYLES.has(obj.lineStyle as DrawingLineStyle)
          ? (obj.lineStyle as DrawingLineStyle)
          : undefined;
      const text = typeof obj.text === 'string' ? obj.text.slice(0, 140) : undefined;
      const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim().slice(0, 60) : undefined;
      const visible = typeof obj.visible === 'boolean' ? obj.visible : undefined;
      const locked = typeof obj.locked === 'boolean' ? obj.locked : undefined;
      const extendLeft = typeof obj.extendLeft === 'boolean' ? obj.extendLeft : undefined;
      const extendRight = typeof obj.extendRight === 'boolean' ? obj.extendRight : undefined;

      if (
        color === undefined &&
        fillColor === undefined &&
        fillOpacity === undefined &&
        lineWidth === undefined &&
        lineStyle === undefined &&
        text === undefined &&
        name === undefined &&
        visible === undefined &&
        locked === undefined &&
        extendLeft === undefined &&
        extendRight === undefined
      ) {
        return {
          ok: false,
          error: 'modify_drawing requires at least one visual or metadata change.',
        };
      }
      return {
        ok: true,
        action: {
          type: 'modify_drawing',
          drawingId,
          tool,
          name,
          color,
          fillColor,
          fillOpacity,
          lineWidth,
          lineStyle,
          text,
          visible,
          locked,
          extendLeft,
          extendRight,
          label,
        },
      };
    }

    case 'remove_drawing': {
      const drawingId =
        typeof obj.drawingId === 'number' && Number.isFinite(obj.drawingId)
          ? obj.drawingId
          : undefined;
      const tool = obj.tool ? normalizeDrawingTool(obj.tool) ?? undefined : undefined;
      const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim().slice(0, 60) : undefined;
      return { ok: true, action: { type: 'remove_drawing', drawingId, tool, name, label } };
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
      const rawTf = typeof obj.timeframe === 'string' ? obj.timeframe.trim().toLowerCase() : '';
      const timeframe = rawTf && VALID_TIMEFRAMES.has(rawTf as Timeframe) ? (rawTf as Timeframe) : undefined;
      const rawType = typeof obj.chartType === 'string' ? obj.chartType.trim().toLowerCase() : '';
      const chartType = rawType && VALID_CHART_TYPES.has(rawType as ChartType) ? (rawType as ChartType) : undefined;
      if (!symbol && !timeframe && !chartType) {
        return { ok: false, error: 'set_chart requires a valid symbol, timeframe, or chartType.' };
      }
      return { ok: true, action: { type: 'set_chart', symbol, timeframe, chartType, label } };
    }

    case 'control_replay': {
      const cmd = typeof obj.command === 'string' ? obj.command.trim().toLowerCase() : '';
      if (!VALID_REPLAY_COMMANDS.has(cmd as ReplayCommand)) {
        return { ok: false, error: `Unknown replay command "${cmd}".` };
      }
      const typedCmd = cmd as ReplayCommand;
      let timestampMs: number | undefined;
      let speedMs: number | undefined;
      let stepBars: number | undefined;

      if (typedCmd === 'step_multiple') {
        if (
          typeof obj.stepBars !== 'number' ||
          !Number.isFinite(obj.stepBars) ||
          !Number.isInteger(obj.stepBars) ||
          obj.stepBars === 0 ||
          Math.abs(obj.stepBars) > MAX_REPLAY_STEP_BARS
        ) {
          return {
            ok: false,
            error: `step_multiple requires a non-zero integer stepBars between -${MAX_REPLAY_STEP_BARS} and ${MAX_REPLAY_STEP_BARS}.`,
          };
        }
        stepBars = obj.stepBars;
      } else if (obj.stepBars !== undefined) {
        if (
          typeof obj.stepBars !== 'number' ||
          !Number.isFinite(obj.stepBars) ||
          !Number.isInteger(obj.stepBars) ||
          obj.stepBars === 0 ||
          Math.abs(obj.stepBars) > MAX_REPLAY_STEP_BARS
        ) {
          return {
            ok: false,
            error: `Invalid stepBars value "${String(obj.stepBars)}".`,
          };
        }
        stepBars = obj.stepBars;
      }

      if (typedCmd === 'seek_timestamp') {
        if (
          typeof obj.timestampMs !== 'number' ||
          !Number.isFinite(obj.timestampMs) ||
          obj.timestampMs <= 0
        ) {
          return {
            ok: false,
            error: 'seek_timestamp requires a finite positive Unix timestampMs.',
          };
        }
        timestampMs = obj.timestampMs;
      } else if (obj.timestampMs !== undefined) {
        if (typeof obj.timestampMs !== 'number' || !Number.isFinite(obj.timestampMs) || obj.timestampMs <= 0) {
          return { ok: false, error: `Invalid timestampMs "${String(obj.timestampMs)}".` };
        }
        timestampMs = obj.timestampMs;
      }

      if (typedCmd === 'set_speed') {
        if (
          typeof obj.speedMs !== 'number' ||
          !Number.isFinite(obj.speedMs) ||
          !VALID_REPLAY_SPEEDS_MS.has(obj.speedMs)
        ) {
          return {
            ok: false,
            error: `set_speed requires speedMs to be one of the supported presets: ${[...VALID_REPLAY_SPEEDS_MS].join(', ')}.`,
          };
        }
        speedMs = obj.speedMs;
      } else if (obj.speedMs !== undefined) {
        if (
          typeof obj.speedMs !== 'number' ||
          !Number.isFinite(obj.speedMs) ||
          !VALID_REPLAY_SPEEDS_MS.has(obj.speedMs)
        ) {
          return {
            ok: false,
            error: `Invalid speedMs "${String(obj.speedMs)}". Supported presets: ${[...VALID_REPLAY_SPEEDS_MS].join(', ')}.`,
          };
        }
        speedMs = obj.speedMs;
      }

      return {
        ok: true,
        action: {
          type: 'control_replay',
          command: typedCmd,
          ...(timestampMs !== undefined ? { timestampMs } : {}),
          ...(speedMs !== undefined ? { speedMs } : {}),
          ...(stepBars !== undefined ? { stepBars } : {}),
          label,
        },
      };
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

    case 'manage_alert': {
      const op = typeof obj.operation === 'string' ? obj.operation.trim().toLowerCase() : '';
      if (op !== 'create' && op !== 'modify' && op !== 'pause' && op !== 'resume' && op !== 'delete') {
        return { ok: false, error: `Invalid manage_alert operation "${op}".` };
      }
      const rawTf = typeof obj.timeframe === 'string' ? obj.timeframe.trim().toLowerCase() : '';
      const timeframe = rawTf && VALID_TIMEFRAMES.has(rawTf as Timeframe) ? (rawTf as Timeframe) : undefined;
      const rawMkt = typeof obj.marketType === 'string' ? obj.marketType.trim().toLowerCase() : '';
      const marketType =
        rawMkt === 'spot' ||
        rawMkt === 'usdm' ||
        rawMkt === 'coinm' ||
        rawMkt === 'forex' ||
        rawMkt === 'equity' ||
        rawMkt === 'commodity'
          ? (rawMkt as MarketType)
          : undefined;
      const numOpt = (v: unknown): number | undefined =>
        typeof v === 'number' && Number.isFinite(v) ? v : undefined;
      return {
        ok: true,
        action: {
          type: 'manage_alert',
          operation: op,
          alertId: typeof obj.alertId === 'string' && obj.alertId.trim() ? obj.alertId.trim() : undefined,
          name: typeof obj.name === 'string' ? obj.name.trim().slice(0, 80) : undefined,
          symbol:
            typeof obj.symbol === 'string' && obj.symbol.trim()
              ? obj.symbol.trim().toUpperCase().slice(0, 20)
              : undefined,
          marketType,
          timeframe,
          conditionId:
            typeof obj.conditionId === 'string' && obj.conditionId.trim()
              ? obj.conditionId.trim()
              : undefined,
          conditionLeafId:
            typeof obj.conditionLeafId === 'string' && obj.conditionLeafId.trim()
              ? obj.conditionLeafId.trim()
              : undefined,
          price:
            typeof obj.price === 'number' && Number.isFinite(obj.price) && obj.price > 0
              ? obj.price
              : undefined,
          threshold: numOpt(obj.threshold),
          period: numOpt(obj.period),
          fastPeriod: numOpt(obj.fastPeriod),
          slowPeriod: numOpt(obj.slowPeriod),
          lookback: numOpt(obj.lookback),
          multiplier: numOpt(obj.multiplier),
          note: typeof obj.note === 'string' ? obj.note.slice(0, 240) : undefined,
          label,
        },
      };
    }

    case 'log_journal_entry': {
      const op = typeof obj.operation === 'string' ? obj.operation.trim().toLowerCase() : '';
      if (op !== 'create_trade' && op !== 'create_note') {
        return { ok: false, error: `Invalid log_journal_entry operation "${op}".` };
      }
      const dir = obj.direction === 'SHORT' ? 'SHORT' : obj.direction === 'LONG' ? 'LONG' : undefined;
      const cls =
        obj.classification === 'actual_imported' ||
        obj.classification === 'manual_historical' ||
        obj.classification === 'hypothetical_replay' ||
        obj.classification === 'research_observation'
          ? obj.classification
          : undefined;
      return {
        ok: true,
        action: {
          type: 'log_journal_entry',
          operation: op,
          symbol: typeof obj.symbol === 'string' && obj.symbol.trim() ? obj.symbol.trim().toUpperCase().slice(0, 20) : undefined,
          direction: dir,
          entryPrice:
            typeof obj.entryPrice === 'number' && Number.isFinite(obj.entryPrice) && obj.entryPrice > 0
              ? obj.entryPrice
              : undefined,
          positionSize:
            typeof obj.positionSize === 'number' && Number.isFinite(obj.positionSize) && obj.positionSize > 0
              ? obj.positionSize
              : undefined,
          classification: cls,
          strategyName: typeof obj.strategyName === 'string' ? obj.strategyName.trim().slice(0, 80) : undefined,
          title: typeof obj.title === 'string' ? obj.title.trim().slice(0, 120) : undefined,
          body: typeof obj.body === 'string' ? obj.body.slice(0, 4000) : undefined,
          tags: Array.isArray(obj.tags)
            ? obj.tags.filter((t): t is string => typeof t === 'string').slice(0, 10)
            : undefined,
          label,
        },
      };
    }

    case 'manage_workspace_settings': {
      const op = typeof obj.operation === 'string' ? obj.operation.trim().toLowerCase() : '';
      if (op !== 'set_dock_location' && op !== 'switch_workspace' && op !== 'apply_template') {
        return { ok: false, error: `Invalid manage_workspace_settings operation "${op}".` };
      }
      const dockLocation =
        obj.dockLocation === 'docked' || obj.dockLocation === 'floating' || obj.dockLocation === 'popout'
          ? obj.dockLocation
          : undefined;
      return {
        ok: true,
        action: {
          type: 'manage_workspace_settings',
          operation: op,
          dockModule: typeof obj.dockModule === 'string' && obj.dockModule.trim() ? obj.dockModule.trim() : undefined,
          dockLocation,
          workspaceId: typeof obj.workspaceId === 'string' && obj.workspaceId.trim() ? obj.workspaceId.trim() : undefined,
          templateId: typeof obj.templateId === 'string' && obj.templateId.trim() ? obj.templateId.trim() : undefined,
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

function buildDrawingObject(
  action: AddDrawingAction,
  bars: Bar[],
  a1: { i: number; p: number; t?: number },
  a2: { i: number; p: number; t?: number },
  nextId?: number
): DrawingObject {
  const meta = TOOL_META_MAP[action.tool];
  const lastIdx = Math.max(0, bars.length - 1);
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

  if (action.points && action.points.length >= 3) {
    const resolvedPts = action.points.slice(0, 7).map((spec, idx) => {
      if (idx === 0) return a1;
      if (idx === 1) return a2;
      return resolveAnchorCoordinate(spec, bars, Math.min(lastIdx + 10, a2.i + (idx - 1) * 8));
    });
    drawing.points = resolvedPts.map((pt) => ({ i: pt.i, p: pt.p, t: pt.t }));
  } else if (action.anchor3) {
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

export type StrictDrawingResolution =
  | { ok: true; drawing: DrawingObject }
  | {
      ok: false;
      status: 'awaiting_clarification' | 'failed';
      reason: string;
      candidates?: { name: string; id?: string; uid?: string }[];
    };

/**
 * Strict drawing anchor resolver that refuses to fabricate prices (0),
 * fallback bars, or degenerate same-bar swing pairs when real OHLCV bars
 * or confirmed swings are missing.
 */
export function resolveDrawingFromActionStrict(
  action: AddDrawingAction,
  bars: Bar[],
  nextId?: number
): StrictDrawingResolution {
  const hasExplicitNumericPrice =
    action.anchor1 && typeof action.anchor1.price === 'number' && Number.isFinite(action.anchor1.price);

  if (!bars.length && !hasExplicitNumericPrice) {
    return {
      ok: false,
      status: 'failed',
      reason: 'No OHLCV bars are loaded on the active chart, so drawing anchors cannot be placed accurately.',
    };
  }

  const lastIdx = Math.max(0, bars.length - 1);
  const swings = bars.length ? detectRecentSwings(bars, 3, 200) : [];

  if (action.swingPair) {
    const lows = swings.filter((s) => s.kind === 'LOW');
    const highs = swings.filter((s) => s.kind === 'HIGH');
    if (action.swingPair === 'latest_two_swing_lows') {
      if (lows.length < 2) {
        return {
          ok: false,
          status: 'awaiting_clarification',
          reason: `Found only ${lows.length} confirmed swing low(s) in the loaded bars. Need at least 2 distinct swing lows, or specify explicit anchor bars/prices.`,
        };
      }
      const p1 = lows[lows.length - 2];
      const p2 = lows[lows.length - 1];
      return {
        ok: true,
        drawing: buildDrawingObject(
          action,
          bars,
          { i: p1.index, p: p1.price, t: p1.t },
          { i: p2.index, p: p2.price, t: p2.t },
          nextId
        ),
      };
    }
    if (action.swingPair === 'latest_two_swing_highs') {
      if (highs.length < 2) {
        return {
          ok: false,
          status: 'awaiting_clarification',
          reason: `Found only ${highs.length} confirmed swing high(s) in the loaded bars. Need at least 2 distinct swing highs, or specify explicit anchor bars/prices.`,
        };
      }
      const p1 = highs[highs.length - 2];
      const p2 = highs[highs.length - 1];
      return {
        ok: true,
        drawing: buildDrawingObject(
          action,
          bars,
          { i: p1.index, p: p1.price, t: p1.t },
          { i: p2.index, p: p2.price, t: p2.t },
          nextId
        ),
      };
    }
    if (action.swingPair === 'latest_swing_range') {
      if (lows.length < 1 || highs.length < 1) {
        return {
          ok: false,
          status: 'awaiting_clarification',
          reason: 'Need at least one confirmed swing low and one confirmed swing high in the loaded bars.',
        };
      }
      const lastLow = lows[lows.length - 1];
      const lastHigh = highs[highs.length - 1];
      const first = lastLow.index < lastHigh.index ? lastLow : lastHigh;
      const second = lastLow.index < lastHigh.index ? lastHigh : lastLow;
      return {
        ok: true,
        drawing: buildDrawingObject(
          action,
          bars,
          { i: first.index, p: first.price, t: first.t },
          { i: second.index, p: second.price, t: second.t },
          nextId
        ),
      };
    }
  }

  if (action.levelMode) {
    if (!bars.length) {
      return {
        ok: false,
        status: 'failed',
        reason: 'Cannot resolve a support/resistance level without loaded OHLCV bars.',
      };
    }
    const lastClose = bars[lastIdx].c;
    const lookback = bars.slice(Math.max(0, bars.length - 120));
    const offsetBase = Math.max(0, bars.length - lookback.length);
    if (action.levelMode === 'nearest_support') {
      const below = swings.filter((s) => s.kind === 'LOW' && s.price < lastClose);
      if (below.length > 0) {
        const nearest = below.reduce((a, b) => (a.price > b.price ? a : b));
        const anchor = { i: nearest.index, p: nearest.price, t: nearest.t };
        return { ok: true, drawing: buildDrawingObject(action, bars, anchor, anchor, nextId) };
      }
      let lowBarIdx = offsetBase;
      let minLow = lookback[0].l;
      for (let k = 1; k < lookback.length; k++) {
        if (lookback[k].l < minLow) {
          minLow = lookback[k].l;
          lowBarIdx = offsetBase + k;
        }
      }
      if (!(minLow < lastClose)) {
        return {
          ok: false,
          status: 'awaiting_clarification',
          reason: 'No support level was found below the current close. Specify an exact price level.',
        };
      }
      const anchor = { i: lowBarIdx, p: minLow, t: bars[lowBarIdx].t };
      return { ok: true, drawing: buildDrawingObject(action, bars, anchor, anchor, nextId) };
    }
    if (action.levelMode === 'nearest_resistance') {
      const above = swings.filter((s) => s.kind === 'HIGH' && s.price > lastClose);
      if (above.length > 0) {
        const nearest = above.reduce((a, b) => (a.price < b.price ? a : b));
        const anchor = { i: nearest.index, p: nearest.price, t: nearest.t };
        return { ok: true, drawing: buildDrawingObject(action, bars, anchor, anchor, nextId) };
      }
      let highBarIdx = offsetBase;
      let maxHigh = lookback[0].h;
      for (let k = 1; k < lookback.length; k++) {
        if (lookback[k].h > maxHigh) {
          maxHigh = lookback[k].h;
          highBarIdx = offsetBase + k;
        }
      }
      if (!(maxHigh > lastClose)) {
        return {
          ok: false,
          status: 'awaiting_clarification',
          reason: 'No resistance level was found above the current close. Specify an exact price level.',
        };
      }
      const anchor = { i: highBarIdx, p: maxHigh, t: bars[highBarIdx].t };
      return { ok: true, drawing: buildDrawingObject(action, bars, anchor, anchor, nextId) };
    }
    if (action.levelMode === 'recent_high') {
      let idx = offsetBase;
      let maxHigh = lookback[0].h;
      for (let k = 1; k < lookback.length; k++) {
        if (lookback[k].h > maxHigh) {
          maxHigh = lookback[k].h;
          idx = offsetBase + k;
        }
      }
      const anchor = { i: idx, p: maxHigh, t: bars[idx].t };
      return { ok: true, drawing: buildDrawingObject(action, bars, anchor, anchor, nextId) };
    }
    if (action.levelMode === 'recent_low') {
      let idx = offsetBase;
      let minLow = lookback[0].l;
      for (let k = 1; k < lookback.length; k++) {
        if (lookback[k].l < minLow) {
          minLow = lookback[k].l;
          idx = offsetBase + k;
        }
      }
      const anchor = { i: idx, p: minLow, t: bars[idx].t };
      return { ok: true, drawing: buildDrawingObject(action, bars, anchor, anchor, nextId) };
    }
  }

  if (!action.anchor1) {
    if (action.tool === 'trend' || action.tool === 'ray' || action.tool === 'ext_trend') {
      const lows = swings.filter((s) => s.kind === 'LOW');
      const highs = swings.filter((s) => s.kind === 'HIGH');
      if (lows.length >= 2 && highs.length >= 2) {
        const pL1 = lows[lows.length - 2];
        const pL2 = lows[lows.length - 1];
        const pH1 = highs[highs.length - 2];
        const pH2 = highs[highs.length - 1];
        const ascendingLows = pL2.price > pL1.price;
        const descendingHighs = pH2.price < pH1.price;

        if (ascendingLows && !descendingHighs) {
          return {
            ok: true,
            drawing: buildDrawingObject(
              action,
              bars,
              { i: pL1.index, p: pL1.price, t: pL1.t },
              { i: pL2.index, p: pL2.price, t: pL2.t },
              nextId
            ),
          };
        }
        if (descendingHighs && !ascendingLows) {
          return {
            ok: true,
            drawing: buildDrawingObject(
              action,
              bars,
              { i: pH1.index, p: pH1.price, t: pH1.t },
              { i: pH2.index, p: pH2.price, t: pH2.t },
              nextId
            ),
          };
        }
        const lookbackBars = Math.min(30, bars.length - 1);
        const netUp = bars[lastIdx].c > bars[Math.max(0, lastIdx - lookbackBars)].c;
        if (ascendingLows && netUp) {
          return {
            ok: true,
            drawing: buildDrawingObject(
              action,
              bars,
              { i: pL1.index, p: pL1.price, t: pL1.t },
              { i: pL2.index, p: pL2.price, t: pL2.t },
              nextId
            ),
          };
        }
        if (descendingHighs && !netUp) {
          return {
            ok: true,
            drawing: buildDrawingObject(
              action,
              bars,
              { i: pH1.index, p: pH1.price, t: pH1.t },
              { i: pH2.index, p: pH2.price, t: pH2.t },
              nextId
            ),
          };
        }
        return {
          ok: false,
          status: 'awaiting_clarification',
          reason: 'Should I connect the latest swing lows (rising support) or the latest swing highs (falling resistance)?',
          candidates: [
            { name: 'Connect latest swing lows (support)', id: 'swing_lows' },
            { name: 'Connect latest swing highs (resistance)', id: 'swing_highs' },
          ],
        };
      } else if (lows.length >= 2) {
        const p1 = lows[lows.length - 2];
        const p2 = lows[lows.length - 1];
        return {
          ok: true,
          drawing: buildDrawingObject(
            action,
            bars,
            { i: p1.index, p: p1.price, t: p1.t },
            { i: p2.index, p: p2.price, t: p2.t },
            nextId
          ),
        };
      } else if (highs.length >= 2) {
        const p1 = highs[highs.length - 2];
        const p2 = highs[highs.length - 1];
        return {
          ok: true,
          drawing: buildDrawingObject(
            action,
            bars,
            { i: p1.index, p: p1.price, t: p1.t },
            { i: p2.index, p: p2.price, t: p2.t },
            nextId
          ),
        };
      }
    }

    return {
      ok: false,
      status: 'awaiting_clarification',
      reason: `Drawing "${action.tool}" is missing anchor coordinates. Specify which bars or price level to use.`,
    };
  }

  const meta = TOOL_META_MAP[action.tool];
  const needsTwoPoints = meta.anchors >= 2 && action.tool !== 'long_pos' && action.tool !== 'short_pos';
  if (needsTwoPoints && !action.anchor2) {
    return {
      ok: false,
      status: 'awaiting_clarification',
      reason: `Drawing "${action.tool}" requires two distinct anchor points.`,
    };
  }

  // Require real confirmed swings when swing_high/swing_low keywords are requested
  for (const [label, spec] of [
    ['anchor1', action.anchor1],
    ['anchor2', action.anchor2],
  ] as const) {
    if (!spec) continue;
    if (spec.price === 'swing_high' && swings.filter((s) => s.kind === 'HIGH').length === 0) {
      return {
        ok: false,
        status: 'awaiting_clarification',
        reason: `No confirmed swing high exists for ${label} in the loaded bars. Specify an explicit bar or price.`,
      };
    }
    if (spec.price === 'swing_low' && swings.filter((s) => s.kind === 'LOW').length === 0) {
      return {
        ok: false,
        status: 'awaiting_clarification',
        reason: `No confirmed swing low exists for ${label} in the loaded bars. Specify an explicit bar or price.`,
      };
    }
  }

  const a1 = resolveAnchorCoordinate(action.anchor1, bars, Math.max(0, lastIdx - 30));
  const a2 = action.anchor2
    ? resolveAnchorCoordinate(action.anchor2, bars, lastIdx)
    : { i: a1.i, p: a1.p, t: a1.t };

  if (needsTwoPoints && a1.i === a2.i && a1.p === a2.p) {
    // If both requested the same swing keyword without offset separation, pick the two latest distinct swings
    if (action.anchor1.price === 'swing_low' && action.anchor2?.price === 'swing_low') {
      const lows = swings.filter((s) => s.kind === 'LOW');
      if (lows.length >= 2) {
        const s1 = lows[lows.length - 2];
        const s2 = lows[lows.length - 1];
        return {
          ok: true,
          drawing: buildDrawingObject(
            action,
            bars,
            { i: s1.index, p: s1.price, t: s1.t },
            { i: s2.index, p: s2.price, t: s2.t },
            nextId
          ),
        };
      }
    }
    if (action.anchor1.price === 'swing_high' && action.anchor2?.price === 'swing_high') {
      const highs = swings.filter((s) => s.kind === 'HIGH');
      if (highs.length >= 2) {
        const s1 = highs[highs.length - 2];
        const s2 = highs[highs.length - 1];
        return {
          ok: true,
          drawing: buildDrawingObject(
            action,
            bars,
            { i: s1.index, p: s1.price, t: s1.t },
            { i: s2.index, p: s2.price, t: s2.t },
            nextId
          ),
        };
      }
    }
    return {
      ok: false,
      status: 'awaiting_clarification',
      reason: `Both anchor points for "${action.tool}" resolved to the exact same bar and price. Specify two distinct points.`,
    };
  }

  return { ok: true, drawing: buildDrawingObject(action, bars, a1, a2, nextId) };
}

export function resolveDrawingFromAction(
  action: AddDrawingAction,
  bars: Bar[],
  nextId?: number
): DrawingObject {
  const strict = resolveDrawingFromActionStrict(action, bars, nextId);
  if (strict.ok) return strict.drawing;
  const lastIdx = Math.max(0, bars.length - 1);
  const a1 = action.anchor1
    ? resolveAnchorCoordinate(action.anchor1, bars, Math.max(0, lastIdx - 30))
    : { i: Math.max(0, lastIdx - 30), p: bars[Math.max(0, lastIdx - 30)]?.c ?? 0, t: bars[Math.max(0, lastIdx - 30)]?.t };
  const a2 = action.anchor2
    ? resolveAnchorCoordinate(action.anchor2, bars, lastIdx)
    : { i: a1.i, p: a1.p, t: a1.t };
  return buildDrawingObject(action, bars, a1, a2, nextId);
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

export interface AiConversationRefs {
  lastIndicatorUid?: string;
  lastIndicatorId?: string;
  lastDrawingId?: number;
  lastDrawingTool?: DrawingTool;
  lastDrawingLabel?: string;
}

export function summarizeActionLabel(action: MevoChatAction): string {
  if (action.label) return action.label;
  switch (action.type) {
    case 'add_indicator': {
      const meta = IND_CATALOG.find((i) => i.id === action.indicatorId);
      const name = meta?.name || action.indicatorId.toUpperCase();
      return `Add ${name}${action.period ? ` (${action.period})` : ''}`;
    }
    case 'modify_indicator': {
      const target = action.indicatorId ? action.indicatorId.toUpperCase() : 'indicator';
      const changes: string[] = [];
      if (action.period !== undefined) changes.push(`p=${action.period}`);
      if (action.color) changes.push(action.color);
      if (action.width !== undefined) changes.push(`w=${action.width}`);
      if (action.visible !== undefined) changes.push(action.visible ? 'show' : 'hide');
      return `Update ${target}${changes.length ? ` (${changes.join(', ')})` : ''}`;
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
      const suffix = action.text
        ? ` "${action.text.slice(0, 24)}"`
        : action.name
          ? ` · ${action.name}`
          : action.levelMode
            ? ` · ${action.levelMode.replace(/_/g, ' ')}`
            : action.swingPair
              ? ` · ${action.swingPair.replace(/_/g, ' ')}`
              : '';
      return `Draw ${meta?.shortName || action.tool}${suffix}`;
    }
    case 'modify_drawing': {
      const target = action.drawingId !== undefined ? `drawing #${action.drawingId}` : action.name ? `"${action.name}"` : action.tool || 'drawing';
      const changes: string[] = [];
      if (action.color) changes.push(action.color);
      if (action.fillColor) changes.push(`fill=${action.fillColor}`);
      if (action.fillOpacity !== undefined) changes.push(`op=${action.fillOpacity}`);
      if (action.lineWidth !== undefined) changes.push(`w=${action.lineWidth}`);
      if (action.lineStyle) changes.push(action.lineStyle);
      if (action.text) changes.push(`"${action.text.slice(0, 18)}"`);
      if (action.visible !== undefined) changes.push(action.visible ? 'show' : 'hide');
      if (action.locked !== undefined) changes.push(action.locked ? 'lock' : 'unlock');
      if (action.extendLeft !== undefined) changes.push(action.extendLeft ? 'extL:on' : 'extL:off');
      if (action.extendRight !== undefined) changes.push(action.extendRight ? 'extR:on' : 'extR:off');
      return `Modify ${target}${changes.length ? ` (${changes.join(', ')})` : ''}`;
    }
    case 'remove_drawing':
      return action.drawingId !== undefined
        ? `Remove drawing #${action.drawingId}`
        : action.name
          ? `Remove "${action.name}"`
          : action.tool
            ? `Remove last ${TOOL_META_MAP[action.tool]?.shortName || action.tool}`
            : 'Remove last drawing';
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
    case 'control_replay': {
      const base = `Replay: ${action.command.replace(/_/g, ' ')}`;
      if (action.command === 'step_multiple' && action.stepBars !== undefined) {
        return `${base} (${action.stepBars > 0 ? '+' : ''}${action.stepBars} bars)`;
      }
      if (action.command === 'set_speed' && action.speedMs !== undefined) {
        const opt = REPLAY_SPEED_OPTIONS.find((s) => s.intervalMs === action.speedMs);
        return `${base} (${opt ? opt.label : `${action.speedMs}ms`})`;
      }
      if (action.command === 'seek_timestamp' && action.timestampMs !== undefined) {
        return `${base} (${new Date(action.timestampMs).toISOString()})`;
      }
      return base;
    }
    case 'open_module':
      return `Open ${action.module.replace(/_/g, ' ')}`;
    case 'manage_alert':
      return `Alert (${action.operation})${action.symbol ? ` · ${action.symbol}` : ''}${action.price ? ` @ ${action.price}` : ''}`;
    case 'log_journal_entry':
      return `Journal (${action.operation.replace(/_/g, ' ')})${action.symbol ? ` · ${action.symbol}` : ''}`;
    case 'manage_workspace_settings':
      return `Workspace (${action.operation.replace(/_/g, ' ')})`;
  }
}

export function buildStructureTelemetryForAi(
  bars: Bar[],
  chart: ChartConfig,
  overlays: { showVP?: boolean; showSessions?: boolean; showDrawings?: boolean },
  recentRefs?: AiConversationRefs
): string {
  const activeIndList = chart.indicators.map(
    (i) =>
      `${i.kind === 'mevo-script' ? i.scriptName || i.id : i.id}[uid=${i.uid},p=${i.period || 'auto'},vis=${i.visible}]`
  );
  const overlayStr = `VP=${Boolean(overlays.showVP)}, Sessions=${Boolean(overlays.showSessions)}, DrawingsVis=${overlays.showDrawings !== false}, Footprint=${Boolean(chart.showFootprint)}, LogScale=${Boolean(chart.logScale)}`;
  const drawingSummary =
    chart.drawings.length > 0
      ? ` | DrawingList=[${chart.drawings
          .slice(-8)
          .map((d) => `#${d.id}:${d.tool}${d.name ? `(${d.name.slice(0, 18)})` : ''}`)
          .join(', ')}]`
      : '';
  const refParts: string[] = [];
  if (recentRefs?.lastIndicatorUid) refParts.push(`ind=${recentRefs.lastIndicatorUid}`);
  else if (recentRefs?.lastIndicatorId) refParts.push(`ind=${recentRefs.lastIndicatorId}`);
  if (recentRefs?.lastDrawingId !== undefined) refParts.push(`drw=#${recentRefs.lastDrawingId}`);
  else if (recentRefs?.lastDrawingTool) refParts.push(`drw=${recentRefs.lastDrawingTool}`);
  const refStr = refParts.length ? ` | LastRef=[${refParts.join(', ')}]` : '';

  if (!bars.length) {
    return `Chart Controls: Indicators=[${activeIndList.join(', ') || 'none'}] | Overlays=[${overlayStr}] | Drawings=${chart.drawings.length}${drawingSummary}${refStr} | Swings=none (no bars loaded)`;
  }

  const swings = detectRecentSwings(bars, 3, 120);
  const lastHighs = swings.filter((s) => s.kind === 'HIGH').slice(-4);
  const lastLows = swings.filter((s) => s.kind === 'LOW').slice(-4);
  const highStr = lastHighs.map((s) => `${s.price.toPrecision(6)}@${s.offset}`).join(', ') || 'none';
  const lowStr = lastLows.map((s) => `${s.price.toPrecision(6)}@${s.offset}`).join(', ') || 'none';

  return [
    `Chart State: bars=${bars.length} (barOffset 0=latest, negative=past) | ActiveIndicators=[${activeIndList.join(', ') || 'none'}] | Overlays=[${overlayStr}] | Drawings=${chart.drawings.length}${drawingSummary}${refStr}`,
    `Recent Swing Highs (price@barOffset): ${highStr}`,
    `Recent Swing Lows (price@barOffset): ${lowStr}`,
  ].join('\n');
}

/**
 * Resolves an ambiguous follow-up user reply ("the latter", "the second one",
 * "the other one", "first", "2", "RSI", "10am Open Key Levels", "swing lows")
 * against an array of structured clarification candidates.
 */
const COLOR_NAME_MAP: Record<string, string[]> = {
  orange: ['orange', '#f59e0b', '#f97316', '#ff9800', '#fb923c', '#ea580c'],
  blue: ['blue', '#3b82f6', '#2196f3', '#60a5fa', '#2563eb', '#1d4ed8', '#0284c7'],
  green: ['green', '#10b981', '#4caf50', '#2ec4b6', '#22c55e', '#16a34a'],
  red: ['red', '#ef4444', '#f44336', '#dc2626', '#b91c1c'],
  yellow: ['yellow', '#eab308', '#ffeb3b', '#facc15', '#ca8a04'],
  purple: ['purple', '#8b5cf6', '#a855f7', '#9c27b0', '#7c3aed'],
  cyan: ['cyan', '#06b6d4', '#00bcd4', '#22d3ee'],
  white: ['white', '#ffffff', '#fff'],
};

/**
 * Resolves natural language user replies ("the first one", "use the second EMA",
 * "the one with the 50 period", "No, I meant the orange line", "leave that one alone and change the other one")
 * against an array of structured clarification candidates.
 * Strictly avoids arbitrary/silent guessing when the response remains ambiguous.
 */
export function resolveClarificationSelection<
  T extends { name: string; id?: string; uid?: string; description?: string; color?: string; drawingId?: number }
>(
  userReply: string,
  candidates: T[]
): T | null {
  if (!candidates || candidates.length === 0) return null;
  const reply = userReply.trim().toLowerCase().replace(/[.!?,;:]+$/, '').trim();
  if (!reply) return null;

  // 1. Exact full match on name, id, or uid (only return if unique across all candidates)
  const exactMatches = candidates.filter((c) => {
    const cName = c.name.toLowerCase();
    const cId = c.id?.toLowerCase();
    const cUid = c.uid?.toLowerCase();
    return reply === cName || (Boolean(cId) && reply === cId) || (Boolean(cUid) && reply === cUid);
  });
  if (exactMatches.length === 1) return exactMatches[0];
  if (exactMatches.length > 1) return null;

  // 2. Relative "other one" / "change the other one" / "leave that one alone and change the other one"
  if (
    /\b(leave\s+that\s+one\s+alone\s+and\s+change\s+the\s+other(\s+one)?|change\s+the\s+other(\s+one)?|the\s+other\s+one|the\s+other)\b/i.test(reply)
  ) {
    if (candidates.length === 2) {
      return candidates[1];
    }
  }

  // 2b. Single-candidate explicit confirmation ("Yes, that's the one.", "That's the one.")
  if (
    candidates.length === 1 &&
    /^(?:(?:yes|yeah|yep|yup|sure|ok|okay)\s*[,!]?\s*)?(?:that'?s\s+(?:the\s+one|right|it)|use\s+that|yes|proceed|go\s+ahead)$/i.test(
      reply
    )
  ) {
    return candidates[0];
  }

  // 3. Ordinals and positional references (e.g. "The first one.", "Use the second EMA.", "the third one")
  if (
    /^(the\s+)?(former|first(\s+one)?|number\s+(one|1)|#1|1|option\s+1)$/i.test(reply) ||
    /\b(the\s+former|the\s+first\s+one|first\s+one|use\s+the\s+first(\s+[a-z]+)?|the\s+first\s+[a-z]+)\b/i.test(reply)
  ) {
    return candidates[0] ?? null;
  }

  if (
    /^(the\s+)?(later|latter|second(\s+one)?|number\s+(two|2)|#2|2|option\s+2)$/i.test(reply) ||
    /\b(the\s+later|the\s+latter|the\s+second\s+one|second\s+one|use\s+the\s+second(\s+[a-z]+)?|the\s+second\s+[a-z]+)\b/i.test(reply)
  ) {
    return candidates[1] ?? (candidates.length > 1 ? candidates[candidates.length - 1] : candidates[0]);
  }

  if (
    /^(the\s+)?(third(\s+one)?|number\s+(three|3)|#3|3|option\s+3)$/i.test(reply) ||
    /\b(the\s+third\s+one|third\s+one|use\s+the\s+third(\s+[a-z]+)?|the\s+third\s+[a-z]+)\b/i.test(reply)
  ) {
    return candidates[2] ?? null;
  }

  if (/^(the\s+)?(last(\s+one)?)$/i.test(reply) || /\b(the\s+last\s+one|use\s+the\s+last(\s+[a-z]+)?)\b/i.test(reply)) {
    return candidates[candidates.length - 1] ?? null;
  }

  // 4. Period / parameter matching (e.g. "The one with the 50 period.", "with 50 period", "EMA 50", "period 50")
  const periodMatch = reply.match(
    /\b(?:with\s+(?:the\s+)?(\d+)(?:\s*period)?|period\s*(\d+)|(\d+)\s*period|(\d+)\s*(?:ema|sma|rsi)|(?:ema|sma|rsi)\s*(\d+))\b/i
  );
  const periodNum = periodMatch
    ? periodMatch[1] || periodMatch[2] || periodMatch[3] || periodMatch[4] || periodMatch[5]
    : null;
  if (periodNum) {
    const periodMatching = candidates.filter((c) => {
      const text = `${c.name} ${c.description || ''}`.toLowerCase();
      return text.includes(`(${periodNum})`) || text.includes(` ${periodNum}`) || text.includes(`${periodNum} `);
    });
    if (periodMatching.length === 1) {
      return periodMatching[0];
    }
  }

  // 5. Color-based disambiguation (e.g. "No, I meant the orange line.", "the blue line", "orange")
  for (const [colorName, patterns] of Object.entries(COLOR_NAME_MAP)) {
    if (reply.includes(colorName)) {
      const colorMatching = candidates.filter((c) => {
        const cColor = c.color?.toLowerCase() || '';
        const cText = `${c.name} ${c.description || ''}`.toLowerCase();
        return patterns.some((p) => cColor === p || cText.includes(p));
      });
      if (colorMatching.length === 1) {
        return colorMatching[0];
      }
    }
  }

  // 6. Swing lows / highs keywords for trendline / support / resistance clarification
  if (/\b(swing\s+low|support|lows|bottom)\b/i.test(reply)) {
    const match = candidates.filter((c) => /low|support|bottom/i.test(c.name));
    if (match.length === 1) return match[0];
  }
  if (/\b(swing\s+high|resistance|highs|top)\b/i.test(reply)) {
    const match = candidates.filter((c) => /high|resistance|top/i.test(c.name));
    if (match.length === 1) return match[0];
  }

  // 7. Disambiguated substring match: filter ALL candidates and ONLY return if exactly ONE candidate matches.
  // CRITICAL: If multiple candidates match (e.g. user just said "EMA" when both EMA 20 and EMA 50 exist),
  // return null so we NEVER silently select an arbitrary candidate!
  if (reply.length >= 2) {
    const matched = candidates.filter((c) => {
      const cName = c.name.toLowerCase();
      const cId = c.id?.toLowerCase();
      const cUid = c.uid?.toLowerCase();
      return reply.includes(cName) || (cId && reply.includes(cId)) || (cUid && reply.includes(cUid));
    });
    if (matched.length === 1) {
      return matched[0];
    }
  }

  return null;
}
