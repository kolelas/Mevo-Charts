/**
 * MEVO Charts — Centralized Drawing Tool Registry (Single Source of Truth)
 *
 * Every drawing tool, category tab, search result, favorite, action tile,
 * and unsupported-tool disclosure originates from this single registry.
 *
 * - `DRAWING_TOOL_CATALOG`: All implemented `DrawingTool` entries with real
 *   creation workflows, geometry models, renderers, hit-tests, persistence,
 *   and undo/redo behavior.
 * - `DRAWING_TOOLBOX_ENTRIES`: Unified toolbox view combining General Tool
 *   actions/toggles, all implemented drawing tools, and explicitly flagged
 *   unsupported entries (never activatable as fake tools).
 */

import type { DrawingTool, DrawingToolDefault, FibLevelConfig, FibTemplate } from '../../types/mevo';

export type DrawingCategory = 'cursor' | 'lines' | 'shapes' | 'fib' | 'analysis';

export type ToolboxCategoryId =
  | 'favorites'
  | 'tools'
  | 'trend'
  | 'gann_fib'
  | 'patterns'
  | 'forecast'
  | 'shapes'
  | 'annotation'
  | 'visuals';

export type ToolboxActionId =
  | 'keep_drawing'
  | 'hide_drawings'
  | 'lock_all'
  | 'magnet_mode'
  | 'remove_all'
  | 'zoom_in'
  | 'zoom_out';

export type ToolboxEntryKind = 'draw' | 'action' | 'toggle' | 'unsupported';

export interface ToolboxCategoryDef {
  id: ToolboxCategoryId;
  label: string;
  shortLabel: string;
  description: string;
}

export const TOOLBOX_CATEGORIES: ToolboxCategoryDef[] = [
  { id: 'favorites', label: 'Favorites', shortLabel: 'Favorites', description: 'Pinned drawing tools in custom order' },
  { id: 'tools', label: 'Tools', shortLabel: 'Tools', description: 'General utilities, toggles, eraser, measure & zoom' },
  { id: 'trend', label: 'Trend tools', shortLabel: 'Trend', description: 'Trendlines, rays, info lines, angles & channels' },
  { id: 'gann_fib', label: 'Gann and Fibonacci', shortLabel: 'Gann / Fib', description: 'Fibonacci retracements, extensions, circles, Gann & pitchforks' },
  { id: 'patterns', label: 'Patterns', shortLabel: 'Patterns', description: 'Harmonic, classical & Elliott wave patterns' },
  { id: 'forecast', label: 'Forecasting and measurement', shortLabel: 'Forecast', description: 'Risk/reward positions, forecast & anchored VWAP' },
  { id: 'shapes', label: 'Geometric shapes', shortLabel: 'Shapes', description: 'Rectangles, circles, ellipses, paths & polygons' },
  { id: 'annotation', label: 'Annotation', shortLabel: 'Annotation', description: 'Brushes, arrows, text, notes, pins & callouts' },
  { id: 'visuals', label: 'Visuals', shortLabel: 'Visuals', description: 'Standalone visual drawing overlays' },
];

export interface DrawingToolMeta {
  id: DrawingTool;
  name: string;
  shortName: string;
  /** Legacy internal category kept for backward compatibility */
  category: DrawingCategory;
  /** Authoritative centralized toolbox category */
  toolboxCategory: Exclude<ToolboxCategoryId, 'favorites' | 'visuals'>;
  /** Search aliases / keywords */
  aliases?: string[];
  /** Number of clicks/anchors required to finalize (0 = instant/freehand drag or mode tool) */
  anchors: number;
  /** True for click-and-drag single-stroke freehand */
  freehand?: boolean;
  /** True for open/closed multi-click polyline/polygon/path finished via dblclick/Enter */
  multiVertex?: boolean;
  /** True for interactive non-drawing mode tools like cursor or eraser */
  isModeTool?: boolean;
  /** True for tools that accept FibLevelConfig */
  isFib?: boolean;
  /** True for text/label annotation tools */
  hasText?: boolean;
  /** Optional vertex labels for multi-point patterns/waves */
  vertexLabels?: string[];
  /** True if newly implemented in the centralized toolbox expansion */
  isNew?: boolean;
  shortcut?: string;
  defaultColor: string;
  description: string;
}

export interface ToolboxEntry {
  /** Canonical unique ID (matches DrawingTool for implemented tools) */
  id: string;
  kind: ToolboxEntryKind;
  name: string;
  shortName: string;
  toolboxCategory: Exclude<ToolboxCategoryId, 'favorites' | 'visuals'>;
  description: string;
  aliases: string[];
  shortcut?: string;
  defaultColor?: string;
  anchors?: number;
  multiVertex?: boolean;
  freehand?: boolean;
  /** For `kind === 'draw'` */
  toolId?: DrawingTool;
  /** For `kind === 'action' | 'toggle'` */
  actionId?: ToolboxActionId;
  /** True when the entry has an overflow menu (`...`) in the toolbox tile */
  hasOverflow?: boolean;
  /** Honest explanation when `kind === 'unsupported'` */
  unsupportedReason?: string;
}

export const DRAWING_TOOL_CATALOG: DrawingToolMeta[] = [
  // ---- General Tools ----
  {
    id: 'cursor',
    name: 'Crosshair / Select',
    shortName: 'Select',
    category: 'cursor',
    toolboxCategory: 'tools',
    aliases: ['pointer', 'arrow select', 'move', 'pan', 'crosshair'],
    anchors: 0,
    isModeTool: true,
    shortcut: 'Esc',
    defaultColor: '#818CF8',
    description: 'Select, move, resize drawings or pan chart',
  },
  {
    id: 'measure',
    name: 'Measure',
    shortName: 'Measure',
    category: 'lines',
    toolboxCategory: 'tools',
    aliases: ['ruler', 'price range', 'date range', 'distance', 'measure range'],
    anchors: 2,
    defaultColor: '#2EC4B6',
    description: 'Price delta, percentage, bar count & time elapsed',
  },
  {
    id: 'eraser',
    name: 'Eraser',
    shortName: 'Eraser',
    category: 'cursor',
    toolboxCategory: 'tools',
    aliases: ['delete', 'remove', 'erase drawing', 'rub out'],
    anchors: 0,
    isModeTool: true,
    isNew: true,
    defaultColor: '#E05A5A',
    description: 'Click any unlocked drawing on the chart to delete it (supports Undo)',
  },

  // ---- Trend Tools ----
  {
    id: 'trend',
    name: 'Trendline',
    shortName: 'Trendline',
    category: 'lines',
    toolboxCategory: 'trend',
    aliases: ['trend line', 'segment', 'line'],
    anchors: 2,
    shortcut: 'Alt+T',
    defaultColor: '#2563EB',
    description: 'Two-point trend segment anchored to price & time',
  },
  {
    id: 'ray',
    name: 'Ray',
    shortName: 'Ray',
    category: 'lines',
    toolboxCategory: 'trend',
    aliases: ['forward ray', 'half line'],
    anchors: 2,
    defaultColor: '#2563EB',
    description: 'Trendline extending forward indefinitely',
  },
  {
    id: 'info_line',
    name: 'Info Line',
    shortName: 'Info line',
    category: 'lines',
    toolboxCategory: 'trend',
    aliases: ['delta line', 'stats line', 'angle info'],
    anchors: 2,
    isNew: true,
    defaultColor: '#38BDF8',
    description: 'Trendline with inline price delta, percentage, bars & angle readout',
  },
  {
    id: 'ext_trend',
    name: 'Extended Line',
    shortName: 'Extended line',
    category: 'lines',
    toolboxCategory: 'trend',
    aliases: ['extended trendline', 'infinite line'],
    anchors: 2,
    defaultColor: '#3B82F6',
    description: 'Trendline extended infinitely in both directions',
  },
  {
    id: 'trend_angle',
    name: 'Trend Angle',
    shortName: 'Trend angle',
    category: 'lines',
    toolboxCategory: 'trend',
    aliases: ['degree', 'slope angle', 'angle'],
    anchors: 2,
    isNew: true,
    defaultColor: '#818CF8',
    description: 'Trendline displaying horizontal baseline arc and exact screen angle in degrees',
  },
  {
    id: 'hline',
    name: 'Horizontal Line',
    shortName: 'Horizontal line',
    category: 'lines',
    toolboxCategory: 'trend',
    aliases: ['h-line', 'support', 'resistance', 'level'],
    anchors: 1,
    shortcut: 'Alt+H',
    defaultColor: '#2563EB',
    description: 'Full-width horizontal price line',
  },
  {
    id: 'ext_hline',
    name: 'Extended Horizontal',
    shortName: 'Ext horizontal',
    category: 'lines',
    toolboxCategory: 'trend',
    aliases: ['axis price line', 'tagged horizontal'],
    anchors: 1,
    defaultColor: '#38BDF8',
    description: 'Horizontal price line with full-axis price tag',
  },
  {
    id: 'hray',
    name: 'Horizontal Ray',
    shortName: 'Horizontal ray',
    category: 'lines',
    toolboxCategory: 'trend',
    aliases: ['h-ray', 'forward level'],
    anchors: 1,
    defaultColor: '#60A5FA',
    description: 'Horizontal level extending forward from anchor',
  },
  {
    id: 'vline',
    name: 'Vertical Line',
    shortName: 'Vertical line',
    category: 'lines',
    toolboxCategory: 'trend',
    aliases: ['v-line', 'time line', 'timestamp'],
    anchors: 1,
    shortcut: 'Alt+V',
    defaultColor: '#2563EB',
    description: 'Full-height vertical timestamp line',
  },
  {
    id: 'ext_vline',
    name: 'Extended Vertical',
    shortName: 'Ext vertical',
    category: 'lines',
    toolboxCategory: 'trend',
    aliases: ['pane vertical', 'date tag line'],
    anchors: 1,
    defaultColor: '#38BDF8',
    description: 'Vertical timestamp line across sub-panes with date tag',
  },
  {
    id: 'vray',
    name: 'Vertical Ray',
    shortName: 'Vertical ray',
    category: 'lines',
    toolboxCategory: 'trend',
    aliases: ['v-ray'],
    anchors: 1,
    defaultColor: '#60A5FA',
    description: 'Vertical time marker extending upward from anchor',
  },
  {
    id: 'crossline',
    name: 'Crossline',
    shortName: 'Crossline',
    category: 'lines',
    toolboxCategory: 'trend',
    aliases: ['cross line', 'intersection', 'pinned crosshair'],
    anchors: 1,
    isNew: true,
    defaultColor: '#A78BFA',
    description: 'Pinned horizontal & vertical lines intersecting at exact price and bar',
  },
  {
    id: 'parallel_channel',
    name: 'Parallel Channel',
    shortName: 'Parallel channel',
    category: 'lines',
    toolboxCategory: 'trend',
    aliases: ['channel', 'trend channel'],
    anchors: 3,
    defaultColor: '#2EC4B6',
    description: 'Two-point baseline + third point setting parallel width',
  },
  {
    id: 'disjoint_channel',
    name: 'Disjoint Channel',
    shortName: 'Disjoint channel',
    category: 'lines',
    toolboxCategory: 'trend',
    aliases: ['wedge channel', 'split channel'],
    anchors: 3,
    defaultColor: '#818CF8',
    description: 'Independent slope upper/lower boundary channel',
  },
  {
    id: 'regression_channel',
    name: 'Regression Trend',
    shortName: 'Regression trend',
    category: 'lines',
    toolboxCategory: 'trend',
    aliases: ['regression channel', 'ols', 'linear regression', 'std dev channel'],
    anchors: 2,
    defaultColor: '#F59E0B',
    description: 'OLS linear regression line with ±2σ deviation bands',
  },
  {
    id: 'flat_top_bottom',
    name: 'Flat Top/Bottom',
    shortName: 'Flat top/bottom',
    category: 'lines',
    toolboxCategory: 'trend',
    aliases: ['flat top', 'flat bottom', 'ascending triangle channel'],
    anchors: 3,
    isNew: true,
    defaultColor: '#2EC4B6',
    description: 'Trended boundary (P1–P2) paired with a flat horizontal boundary at P3',
  },

  // ---- Gann and Fibonacci ----
  {
    id: 'fib',
    name: 'Fib Retracement',
    shortName: 'Fib retracement',
    category: 'fib',
    toolboxCategory: 'gann_fib',
    aliases: ['fibonacci', 'retracement', 'ote', 'golden pocket'],
    anchors: 2,
    isFib: true,
    shortcut: 'Alt+F',
    defaultColor: '#2563EB',
    description: 'Customizable Fibonacci retracement levels',
  },
  {
    id: 'fib_proj',
    name: 'Trend-Based Fib Extension',
    shortName: 'Trend-based fib ext',
    category: 'fib',
    toolboxCategory: 'gann_fib',
    aliases: ['fib projection', '3pt fib', 'fibonacci extension abc'],
    anchors: 3,
    isFib: true,
    defaultColor: '#A78BFA',
    description: '3-point trend-based Fibonacci projection (A→B→C)',
  },
  {
    id: 'fib_ext',
    name: 'Fib Extension (2-pt)',
    shortName: 'Fib ext (2-pt)',
    category: 'fib',
    toolboxCategory: 'gann_fib',
    aliases: ['extension', 'targets', 'fib targets'],
    anchors: 2,
    isFib: true,
    defaultColor: '#38BDF8',
    description: '2-point trend extension targets beyond 100%',
  },
  {
    id: 'fib_channel',
    name: 'Fib Channel',
    shortName: 'Fib channel',
    category: 'fib',
    toolboxCategory: 'gann_fib',
    aliases: ['fibonacci channel', 'parallel fib'],
    anchors: 3,
    isFib: true,
    isNew: true,
    defaultColor: '#60A5FA',
    description: 'Parallel angled channel subdivided by Fibonacci ratios',
  },
  {
    id: 'fib_time',
    name: 'Fib Time Zone',
    shortName: 'Fib time zone',
    category: 'fib',
    toolboxCategory: 'gann_fib',
    aliases: ['fibonacci time', 'time zones', 'cycle steps'],
    anchors: 2,
    defaultColor: '#F59E0B',
    description: 'Vertical future time markers at Fibonacci sequence steps',
  },
  {
    id: 'fib_fan',
    name: 'Fib Speed Resistance Fan',
    shortName: 'Fib speed fan',
    category: 'fib',
    toolboxCategory: 'gann_fib',
    aliases: ['fib fan', 'speed fan'],
    anchors: 2,
    isFib: true,
    defaultColor: '#60A5FA',
    description: 'Angled trend fan rays through Fibonacci vertical ratios',
  },
  {
    id: 'fib_time_trend',
    name: 'Trend-Based Fib Time',
    shortName: 'Trend-based fib time',
    category: 'fib',
    toolboxCategory: 'gann_fib',
    aliases: ['3pt time', 'fib time projection'],
    anchors: 3,
    isNew: true,
    defaultColor: '#FBBF24',
    description: '3-point vertical time markers at Fibonacci ratios of A→B projected from C',
  },
  {
    id: 'fib_circles',
    name: 'Fib Circles',
    shortName: 'Fib circles',
    category: 'fib',
    toolboxCategory: 'gann_fib',
    aliases: ['fibonacci circles', 'concentric'],
    anchors: 2,
    isNew: true,
    defaultColor: '#A78BFA',
    description: 'Full concentric circles centered on P1 scaled to Fibonacci ratios',
  },
  {
    id: 'fib_spiral',
    name: 'Fib Spiral',
    shortName: 'Fib spiral',
    category: 'fib',
    toolboxCategory: 'gann_fib',
    aliases: ['fibonacci spiral', 'golden spiral', 'logarithmic spiral'],
    anchors: 2,
    isFib: false,
    isNew: true,
    defaultColor: '#A78BFA',
    description: 'Aspect-locked logarithmic golden spiral anchored at center P1 through radius/phase P2',
  },
  {
    id: 'fib_arcs',
    name: 'Fib Speed Resistance Arcs',
    shortName: 'Fib speed arcs',
    category: 'fib',
    toolboxCategory: 'gann_fib',
    aliases: ['fib arcs', 'fibonacci arcs'],
    anchors: 2,
    isFib: true,
    defaultColor: '#818CF8',
    description: 'Concentric semicircles scaled to Fibonacci ratios',
  },
  {
    id: 'fib_wedge',
    name: 'Fib Wedge',
    shortName: 'Fib wedge',
    category: 'fib',
    toolboxCategory: 'gann_fib',
    aliases: ['fibonacci wedge', 'angular wedge'],
    anchors: 3,
    isFib: false,
    isNew: true,
    defaultColor: '#38BDF8',
    description: '3-point angular wedge with concentric Fibonacci ratio arcs and ray subdivisions',
  },
  {
    id: 'gann_fan',
    name: 'Gann Fan',
    shortName: 'Gann fan',
    category: 'analysis',
    toolboxCategory: 'gann_fib',
    aliases: ['gann angles', '1x1'],
    anchors: 2,
    defaultColor: '#F59E0B',
    description: 'Geometric angle rays (1×8 through 8×1) from anchor swing',
  },
  {
    id: 'gann_box',
    name: 'Gann Box',
    shortName: 'Gann box',
    category: 'analysis',
    toolboxCategory: 'gann_fib',
    aliases: ['gann grid', 'price time box'],
    anchors: 2,
    defaultColor: '#E2A856',
    description: 'Price/time grid with 0.25/0.5/0.75/1.0 subdivisions & diagonals',
  },
  {
    id: 'pitchfork',
    name: 'Andrews Pitchfork',
    shortName: 'Pitchfork',
    category: 'analysis',
    toolboxCategory: 'gann_fib',
    aliases: ['median line', 'andrews'],
    anchors: 3,
    defaultColor: '#2EC4B6',
    description: 'Median line through A & midpoint(B,C) with parallel tines',
  },
  {
    id: 'schiff_pitchfork',
    name: 'Schiff Pitchfork',
    shortName: 'Schiff',
    category: 'analysis',
    toolboxCategory: 'gann_fib',
    aliases: ['schiff median'],
    anchors: 3,
    defaultColor: '#38BDF8',
    description: 'Pitchfork with origin shifted halfway vertically (A→B)',
  },
  {
    id: 'mod_schiff_pitchfork',
    name: 'Modified Schiff',
    shortName: 'Mod schiff',
    category: 'analysis',
    toolboxCategory: 'gann_fib',
    aliases: ['modified schiff pitchfork'],
    anchors: 3,
    defaultColor: '#818CF8',
    description: 'Pitchfork with origin at midpoint of segment A→B',
  },
  {
    id: 'pitchfan',
    name: 'Pitchfan',
    shortName: 'Pitchfan',
    category: 'analysis',
    toolboxCategory: 'gann_fib',
    aliases: ['pitch fan', 'median fan'],
    anchors: 3,
    isNew: true,
    defaultColor: '#2EC4B6',
    description: '3-point fan rays projected from pivot A through Fibonacci subdivisions of segment B→C',
  },

  // ---- Patterns ----
  {
    id: 'xabcd_pattern',
    name: 'XABCD Pattern',
    shortName: 'XABCD pattern',
    category: 'analysis',
    toolboxCategory: 'patterns',
    aliases: ['harmonic', 'gartley', 'bat', 'butterfly', 'crab'],
    anchors: 5,
    vertexLabels: ['X', 'A', 'B', 'C', 'D'],
    isNew: true,
    defaultColor: '#818CF8',
    description: '5-point harmonic pattern with shaded XAB/BCD wings and live retracement ratios',
  },
  {
    id: 'cypher_pattern',
    name: 'Cypher Pattern',
    shortName: 'Cypher pattern',
    category: 'analysis',
    toolboxCategory: 'patterns',
    aliases: ['harmonic cypher', 'xabcd cypher'],
    anchors: 5,
    vertexLabels: ['X', 'A', 'B', 'C', 'D'],
    isNew: true,
    defaultColor: '#A78BFA',
    description: '5-point Cypher harmonic structure with AB/XA, BC/XA & CD/XC ratio readouts',
  },
  {
    id: 'head_shoulders',
    name: 'Head and Shoulders',
    shortName: 'Head & shoulders',
    category: 'analysis',
    toolboxCategory: 'patterns',
    aliases: ['h&s', 'inverse head and shoulders', 'neckline'],
    anchors: 7,
    vertexLabels: ['L', 'LS', 'N1', 'H', 'N2', 'RS', 'R'],
    isNew: true,
    defaultColor: '#38BDF8',
    description: '7-point Head & Shoulders pattern with automatic dashed neckline',
  },
  {
    id: 'abcd_pattern',
    name: 'ABCD Pattern',
    shortName: 'ABCD pattern',
    category: 'analysis',
    toolboxCategory: 'patterns',
    aliases: ['ab=cd', 'harmonic abcd'],
    anchors: 4,
    vertexLabels: ['A', 'B', 'C', 'D'],
    isNew: true,
    defaultColor: '#60A5FA',
    description: '4-point AB=CD swing pattern displaying BC/AB and CD/AB ratios',
  },
  {
    id: 'triangle',
    name: 'Triangle Pattern',
    shortName: 'Triangle pattern',
    category: 'shapes',
    toolboxCategory: 'patterns',
    aliases: ['triangle', 'geometric triangle', 'wedge'],
    anchors: 3,
    defaultColor: '#38BDF8',
    description: 'Three-vertex triangle pattern outline & fill',
  },
  {
    id: 'elliott_impulse',
    name: 'Elliott Impulse Wave (12345)',
    shortName: 'Elliott impulse',
    category: 'analysis',
    toolboxCategory: 'patterns',
    aliases: ['elliott wave', '12345', 'motive wave'],
    anchors: 6,
    vertexLabels: ['0', '1', '2', '3', '4', '5'],
    isNew: true,
    defaultColor: '#F59E0B',
    description: '6-point Elliott 5-wave impulse count (0-1-2-3-4-5)',
  },
  {
    id: 'elliott_correction',
    name: 'Elliott Correction Wave (ABC)',
    shortName: 'Elliott ABC',
    category: 'analysis',
    toolboxCategory: 'patterns',
    aliases: ['abc wave', 'corrective wave', 'zigzag'],
    anchors: 4,
    vertexLabels: ['0', 'A', 'B', 'C'],
    isNew: true,
    defaultColor: '#2EC4B6',
    description: '4-point Elliott corrective wave count (0-A-B-C)',
  },
  {
    id: 'three_drives_pattern',
    name: 'Three Drives Pattern',
    shortName: 'Three drives',
    category: 'analysis',
    toolboxCategory: 'patterns',
    aliases: ['3 drives', 'three drives', 'harmonic drives'],
    anchors: 7,
    vertexLabels: ['0', '1', 'A', '2', 'B', '3', 'C'],
    isNew: true,
    defaultColor: '#A78BFA',
    description: '7-point symmetrical Three Drives harmonic pattern with live retracement/extension ratio validation',
  },
  {
    id: 'elliott_triangle',
    name: 'Elliott Triangle Wave (ABCDE)',
    shortName: 'Elliott triangle',
    category: 'analysis',
    toolboxCategory: 'patterns',
    aliases: ['abcde wave', 'contracting triangle'],
    anchors: 6,
    vertexLabels: ['0', 'A', 'B', 'C', 'D', 'E'],
    isNew: true,
    defaultColor: '#E2A856',
    description: '6-point Elliott triangle wave count (0-A-B-C-D-E)',
  },
  {
    id: 'elliott_double_combo',
    name: 'Elliott Double Combo (WXY)',
    shortName: 'Elliott WXY',
    category: 'analysis',
    toolboxCategory: 'patterns',
    aliases: ['wxy', 'double combination', 'elliott double'],
    anchors: 4,
    vertexLabels: ['0', 'W', 'X', 'Y'],
    isNew: true,
    defaultColor: '#38BDF8',
    description: '4-point Elliott double-combination corrective wave count (0-W-X-Y) with X/W and Y/W ratios',
  },
  {
    id: 'elliott_triple_combo',
    name: 'Elliott Triple Combo (WXYXZ)',
    shortName: 'Elliott WXYXZ',
    category: 'analysis',
    toolboxCategory: 'patterns',
    aliases: ['wxyxz', 'triple combination', 'elliott triple'],
    anchors: 6,
    vertexLabels: ['0', 'W', 'X', 'Y', 'X2', 'Z'],
    isNew: true,
    defaultColor: '#818CF8',
    description: '6-point Elliott triple-combination corrective wave count (0-W-X-Y-X-Z) with live wave ratios',
  },
  {
    id: 'cyclic_lines',
    name: 'Cyclic Lines',
    shortName: 'Cyclic lines',
    category: 'analysis',
    toolboxCategory: 'patterns',
    aliases: ['cycles', 'time cycles', 'repeating lines'],
    anchors: 2,
    isNew: true,
    defaultColor: '#60A5FA',
    description: 'Evenly spaced repeating vertical time-cycle markers derived from interval between anchors',
  },

  // ---- Forecasting and Measurement ----
  {
    id: 'long_pos',
    name: 'Long Position',
    shortName: 'Long position',
    category: 'analysis',
    toolboxCategory: 'forecast',
    aliases: ['buy', 'risk reward', 'rr', 'long planner'],
    anchors: 2,
    defaultColor: '#2EC4B6',
    description: 'Risk/reward planner with entry, stop-loss, target & R:R ratio',
  },
  {
    id: 'short_pos',
    name: 'Short Position',
    shortName: 'Short position',
    category: 'analysis',
    toolboxCategory: 'forecast',
    aliases: ['sell', 'risk reward', 'rr', 'short planner'],
    anchors: 2,
    defaultColor: '#E05A5A',
    description: 'Short risk/reward planner with entry, stop-loss, target & R:R ratio',
  },
  {
    id: 'position_forecast',
    name: 'Position Forecast',
    shortName: 'Position forecast',
    category: 'analysis',
    toolboxCategory: 'forecast',
    aliases: ['projection', 'target forecast', 'price projection'],
    anchors: 2,
    isNew: true,
    defaultColor: '#818CF8',
    description: 'Directional price/time projection box showing target, % move & bar span',
  },
  {
    id: 'bar_pattern',
    name: 'Bar Pattern',
    shortName: 'Bar pattern',
    category: 'analysis',
    toolboxCategory: 'forecast',
    aliases: ['bars pattern', 'fractal', 'clone candles', 'copy bars'],
    anchors: 3,
    isNew: true,
    defaultColor: '#38BDF8',
    description: 'Select historical range (A→B), then click target C to project a read-only OHLC clone',
  },
  {
    id: 'ghost_feed',
    name: 'Ghost Feed',
    shortName: 'Ghost feed',
    category: 'analysis',
    toolboxCategory: 'forecast',
    aliases: ['projected candles', 'synthetic sketch', 'future candles'],
    anchors: 2,
    isNew: true,
    defaultColor: '#A78BFA',
    description: 'User-created projected candle sequence isolated from real market OHLCV data',
  },
  {
    id: 'sector',
    name: 'Sector',
    shortName: 'Sector',
    category: 'analysis',
    toolboxCategory: 'forecast',
    aliases: ['arc sector', 'pie wedge', 'angle sweep'],
    anchors: 3,
    isNew: true,
    defaultColor: '#2EC4B6',
    description: 'Aspect-locked radial circular sector wedge showing radius and sweep angle in degrees',
  },
  {
    id: 'anchored_vwap',
    name: 'Anchored VWAP',
    shortName: 'Anchored VWAP',
    category: 'analysis',
    toolboxCategory: 'forecast',
    aliases: ['avwap', 'vwap', 'volume weighted'],
    anchors: 1,
    isNew: true,
    defaultColor: '#F59E0B',
    description: 'Volume-weighted average price computed forward from clicked bar using actual loaded OHLCV',
  },
  {
    id: 'fixed_range_vp',
    name: 'Fixed Range Volume Profile',
    shortName: 'Fixed range VP',
    category: 'analysis',
    toolboxCategory: 'forecast',
    aliases: ['frvp', 'volume profile range', 'vp range'],
    anchors: 2,
    isNew: true,
    defaultColor: '#38BDF8',
    description: 'Drawing-anchored volume profile computed from actual bars between A and B with POC & VAH/VAL',
  },
  {
    id: 'anchored_vp',
    name: 'Anchored Volume Profile',
    shortName: 'Anchored VP',
    category: 'analysis',
    toolboxCategory: 'forecast',
    aliases: ['avp', 'anchored volume profile'],
    anchors: 1,
    isNew: true,
    defaultColor: '#2EC4B6',
    description: 'Drawing-anchored volume profile computed from clicked bar to latest bar with POC & VAH/VAL',
  },

  // ---- Geometric Shapes ----
  {
    id: 'rect',
    name: 'Rectangle',
    shortName: 'Rectangle',
    category: 'shapes',
    toolboxCategory: 'shapes',
    aliases: ['box', 'zone', 'supply', 'demand', 'order block'],
    anchors: 2,
    shortcut: 'Alt+R',
    defaultColor: '#2563EB',
    description: 'Shaded rectangular supply/demand zone',
  },
  {
    id: 'rotated_rect',
    name: 'Rotated Rectangle',
    shortName: 'Rotated rect',
    category: 'shapes',
    toolboxCategory: 'shapes',
    aliases: ['angled box', 'oriented rectangle'],
    anchors: 3,
    defaultColor: '#60A5FA',
    description: 'Oriented rectangle along an angled trend axis',
  },
  {
    id: 'path',
    name: 'Path',
    shortName: 'Path',
    category: 'lines',
    toolboxCategory: 'shapes',
    aliases: ['arrow path', 'multi arrow', 'route', 'wave path'],
    anchors: 2,
    multiVertex: true,
    isNew: true,
    defaultColor: '#2EC4B6',
    description: 'Multi-segment connected path ending with arrowhead (double-click or Enter to finish)',
  },
  {
    id: 'circle',
    name: 'Circle',
    shortName: 'Circle',
    category: 'shapes',
    toolboxCategory: 'shapes',
    aliases: ['round', 'ring', 'highlight circle'],
    anchors: 2,
    isNew: true,
    defaultColor: '#A78BFA',
    description: 'True screen-radius circle centered at P1 through P2',
  },
  {
    id: 'ellipse',
    name: 'Ellipse',
    shortName: 'Ellipse',
    category: 'shapes',
    toolboxCategory: 'shapes',
    aliases: ['oval', 'ellipse zone'],
    anchors: 2,
    defaultColor: '#A78BFA',
    description: 'Elliptical highlight region',
  },
  {
    id: 'polyline',
    name: 'Polyline',
    shortName: 'Polyline',
    category: 'lines',
    toolboxCategory: 'shapes',
    aliases: ['multi segment', 'open polygon'],
    anchors: 2,
    multiVertex: true,
    defaultColor: '#60A5FA',
    description: 'Connected multi-segment path (double-click or Enter to finish)',
  },
  {
    id: 'polygon',
    name: 'Polygon',
    shortName: 'Polygon',
    category: 'shapes',
    toolboxCategory: 'shapes',
    aliases: ['closed shape', 'multi point'],
    anchors: 3,
    multiVertex: true,
    defaultColor: '#818CF8',
    description: 'Closed multi-vertex shape (double-click or Enter to finish)',
  },

  // ---- Annotation ----
  {
    id: 'brush',
    name: 'Brush',
    shortName: 'Brush',
    category: 'lines',
    toolboxCategory: 'annotation',
    aliases: ['freehand', 'pen', 'draw', 'sketch'],
    anchors: 0,
    freehand: true,
    defaultColor: '#F59E0B',
    description: 'Freehand stroke anchored to bar indices and prices',
  },
  {
    id: 'highlighter',
    name: 'Highlighter',
    shortName: 'Highlighter',
    category: 'lines',
    toolboxCategory: 'annotation',
    aliases: ['marker stroke', 'highlight pen', 'wide brush'],
    anchors: 0,
    freehand: true,
    isNew: true,
    defaultColor: '#FBBF24',
    description: 'Wide translucent freehand highlighter stroke',
  },
  {
    id: 'arrow_marker',
    name: 'Arrow Marker',
    shortName: 'Arrow marker',
    category: 'shapes',
    toolboxCategory: 'annotation',
    aliases: ['marker', 'signal arrow', 'entry marker'],
    anchors: 1,
    hasText: true,
    defaultColor: '#2EC4B6',
    description: 'Compact directional marker arrow (up/down by color/text)',
  },
  {
    id: 'arrow',
    name: 'Arrow',
    shortName: 'Arrow',
    category: 'lines',
    toolboxCategory: 'annotation',
    aliases: ['arrow line', 'vector', 'pointer line'],
    anchors: 2,
    defaultColor: '#2EC4B6',
    description: 'Directional trendline with arrowhead',
  },
  {
    id: 'arrow_mark_up',
    name: 'Arrow Mark Up',
    shortName: 'Arrow up',
    category: 'shapes',
    toolboxCategory: 'annotation',
    aliases: ['up arrow', 'buy marker', 'bull mark'],
    anchors: 1,
    hasText: true,
    isNew: true,
    defaultColor: '#2EC4B6',
    description: 'Upward arrow marker pinned to price and bar',
  },
  {
    id: 'arrow_mark_down',
    name: 'Arrow Mark Down',
    shortName: 'Arrow down',
    category: 'shapes',
    toolboxCategory: 'annotation',
    aliases: ['down arrow', 'sell marker', 'bear mark'],
    anchors: 1,
    hasText: true,
    isNew: true,
    defaultColor: '#E05A5A',
    description: 'Downward arrow marker pinned to price and bar',
  },
  {
    id: 'text',
    name: 'Text',
    shortName: 'Text',
    category: 'shapes',
    toolboxCategory: 'annotation',
    aliases: ['label', 'text annotation', 'caption'],
    anchors: 1,
    hasText: true,
    shortcut: 'Alt+X',
    defaultColor: '#60A5FA',
    description: 'Anchored text label directly on the chart',
  },
  {
    id: 'anchored_text',
    name: 'Anchored Text',
    shortName: 'Anchored text',
    category: 'shapes',
    toolboxCategory: 'annotation',
    aliases: ['boxed text', 'pinned label'],
    anchors: 1,
    hasText: true,
    isNew: true,
    defaultColor: '#E6EAF2',
    description: 'High-contrast boxed text label pinned to exact chart coordinate',
  },
  {
    id: 'note',
    name: 'Note',
    shortName: 'Note',
    category: 'shapes',
    toolboxCategory: 'annotation',
    aliases: ['note marker', 'sticky note'],
    anchors: 1,
    hasText: true,
    defaultColor: '#2EC4B6',
    description: 'Compact note badge pinned to candle & price',
  },
  {
    id: 'price_note',
    name: 'Price Note',
    shortName: 'Price note',
    category: 'shapes',
    toolboxCategory: 'annotation',
    aliases: ['price callout', 'price memo'],
    anchors: 1,
    hasText: true,
    isNew: true,
    defaultColor: '#38BDF8',
    description: 'Price-pinned tag displaying exact market price alongside editable memo text',
  },
  {
    id: 'pin',
    name: 'Pin',
    shortName: 'Pin',
    category: 'shapes',
    toolboxCategory: 'annotation',
    aliases: ['map pin', 'pushpin', 'anchor pin'],
    anchors: 1,
    hasText: true,
    isNew: true,
    defaultColor: '#F59E0B',
    description: 'Teardrop pin marker anchored to candle & price',
  },
  {
    id: 'callout',
    name: 'Callout',
    shortName: 'Callout',
    category: 'shapes',
    toolboxCategory: 'annotation',
    aliases: ['pointer box', 'speech pointer'],
    anchors: 2,
    hasText: true,
    defaultColor: '#60A5FA',
    description: 'Pointer arrow connected to a bordered annotation box',
  },
  {
    id: 'comment',
    name: 'Comment',
    shortName: 'Comment',
    category: 'shapes',
    toolboxCategory: 'annotation',
    aliases: ['speech bubble', 'thought', 'annotation bubble'],
    anchors: 1,
    hasText: true,
    isNew: true,
    defaultColor: '#818CF8',
    description: 'Rounded speech-bubble comment marker pinned to price & time',
  },
  {
    id: 'price_label',
    name: 'Price Label',
    shortName: 'Price label',
    category: 'shapes',
    toolboxCategory: 'annotation',
    aliases: ['price tag', 'flag price'],
    anchors: 1,
    hasText: true,
    defaultColor: '#F59E0B',
    description: 'Flag callout pinned to exact market price',
  },
  {
    id: 'table',
    name: 'Table',
    shortName: 'Table',
    category: 'shapes',
    toolboxCategory: 'annotation',
    aliases: ['grid', 'spreadsheet note', 'cells'],
    anchors: 1,
    isNew: true,
    defaultColor: '#818CF8',
    description: 'Editable chart-anchored table with customizable rows, columns, header & resizing',
  },
  {
    id: 'signpost',
    name: 'Signpost',
    shortName: 'Signpost',
    category: 'shapes',
    toolboxCategory: 'annotation',
    aliases: ['milestone', 'sign', 'marker post'],
    anchors: 1,
    hasText: true,
    isNew: true,
    defaultColor: '#F59E0B',
    description: 'Vertical milestone signpost marker with editable text banner',
  },
  {
    id: 'flag_mark',
    name: 'Flag Mark',
    shortName: 'Flag mark',
    category: 'shapes',
    toolboxCategory: 'annotation',
    aliases: ['flag', 'pennant marker'],
    anchors: 1,
    hasText: true,
    isNew: true,
    defaultColor: '#E05A5A',
    description: 'Swallowtail flag marker pinned to a bar and price',
  },
  {
    id: 'image',
    name: 'Image',
    shortName: 'Image',
    category: 'shapes',
    toolboxCategory: 'annotation',
    aliases: ['photo', 'picture', 'sticker', 'upload image'],
    anchors: 2,
    isNew: true,
    defaultColor: '#60A5FA',
    description: 'Chart-anchored local image overlay with upload, opacity & resize handles',
  },
];

/**
 * General utility actions & toggles exposed inside the centralized Tools tab.
 * They dispatch directly to existing App state/handlers (no duplicated state).
 */
export const TOOLBOX_GENERAL_ACTIONS: ToolboxEntry[] = [
  {
    id: 'action_keep_drawing',
    kind: 'toggle',
    actionId: 'keep_drawing',
    name: 'Keep Drawing',
    shortName: 'Keep drawing',
    toolboxCategory: 'tools',
    description: 'Keep the selected drawing tool active after placing an object',
    aliases: ['stay in draw', 'sticky tool', 'repeat draw'],
  },
  {
    id: 'action_hide_drawings',
    kind: 'toggle',
    actionId: 'hide_drawings',
    name: 'Hide Drawings',
    shortName: 'Hide drawings',
    toolboxCategory: 'tools',
    description: 'Toggle visibility of all drawings across the workspace',
    aliases: ['show drawings', 'visibility', 'eye'],
    shortcut: 'Alt+D',
    hasOverflow: true,
  },
  {
    id: 'action_lock_all',
    kind: 'toggle',
    actionId: 'lock_all',
    name: 'Lock All Drawings',
    shortName: 'Lock all drawings',
    toolboxCategory: 'tools',
    description: 'Prevent accidental move or resize of all drawings on active chart',
    aliases: ['unlock', 'freeze drawings'],
  },
  {
    id: 'action_magnet_mode',
    kind: 'toggle',
    actionId: 'magnet_mode',
    name: 'Magnet Mode',
    shortName: 'Magnet',
    toolboxCategory: 'tools',
    description: 'Snap drawing anchors to OHLC candle prices or existing anchors',
    aliases: ['weak magnet', 'strong magnet', 'snap'],
    shortcut: 'Alt+M',
    hasOverflow: true,
  },
  {
    id: 'action_remove_all',
    kind: 'action',
    actionId: 'remove_all',
    name: 'Remove All Drawings',
    shortName: 'Remove all',
    toolboxCategory: 'tools',
    description: 'Clear drawings on the active chart (reversible with Undo)',
    aliases: ['clear', 'delete all', 'trash'],
    hasOverflow: true,
  },
  {
    id: 'action_zoom_in',
    kind: 'action',
    actionId: 'zoom_in',
    name: 'Zoom In',
    shortName: 'Zoom in',
    toolboxCategory: 'tools',
    description: 'Show fewer bars on the active chart for closer inspection',
    aliases: ['magnify', 'closer', '+'],
    shortcut: '=',
  },
  {
    id: 'action_zoom_out',
    kind: 'action',
    actionId: 'zoom_out',
    name: 'Zoom Out',
    shortName: 'Zoom out',
    toolboxCategory: 'tools',
    description: 'Show more bars on the active chart for broader context',
    aliases: ['wider', 'shrink', '-'],
    shortcut: '-',
  },
];

/**
 * Honestly disclosed unsupported tools from the reference toolbox.
 * Rendered clearly as unavailable with rationale — NEVER activatable as fake tools.
 */
export const TOOLBOX_UNSUPPORTED_ENTRIES: ToolboxEntry[] = [];

function metaToEntry(m: DrawingToolMeta): ToolboxEntry {
  return {
    id: m.id,
    kind: 'draw',
    toolId: m.id,
    name: m.name,
    shortName: m.shortName,
    toolboxCategory: m.toolboxCategory,
    description: m.description,
    aliases: m.aliases || [],
    shortcut: m.shortcut,
    defaultColor: m.defaultColor,
    anchors: m.anchors,
    multiVertex: m.multiVertex,
    freehand: m.freehand,
  };
}

/**
 * Complete unified toolbox entries derived strictly from the single source of truth.
 */
export const DRAWING_TOOLBOX_ENTRIES: ToolboxEntry[] = [
  ...DRAWING_TOOL_CATALOG.map(metaToEntry),
  ...TOOLBOX_GENERAL_ACTIONS,
  ...TOOLBOX_UNSUPPORTED_ENTRIES,
];

export const TOOLBOX_ENTRY_MAP: Record<string, ToolboxEntry> = Object.fromEntries(
  DRAWING_TOOLBOX_ENTRIES.map((e) => [e.id, e])
);

export const TOOL_META_MAP: Record<DrawingTool, DrawingToolMeta> = Object.fromEntries(
  DRAWING_TOOL_CATALOG.map((m) => [m.id, m])
) as Record<DrawingTool, DrawingToolMeta>;

/**
 * Search across tool names, short names, aliases, descriptions, and category labels.
 */
export function searchToolboxEntries(query: string, categoryFilter?: ToolboxCategoryId): ToolboxEntry[] {
  const q = query.trim().toLowerCase();
  const catMap = new Map(TOOLBOX_CATEGORIES.map((c) => [c.id, c.label.toLowerCase()]));
  const pool =
    categoryFilter && categoryFilter !== 'favorites' && categoryFilter !== 'visuals'
      ? DRAWING_TOOLBOX_ENTRIES.filter((e) => e.toolboxCategory === categoryFilter)
      : categoryFilter === 'visuals'
        ? []
        : DRAWING_TOOLBOX_ENTRIES;

  if (!q) return pool;
  return pool.filter((entry) => {
    const catLabel = catMap.get(entry.toolboxCategory) || '';
    if (entry.name.toLowerCase().includes(q)) return true;
    if (entry.shortName.toLowerCase().includes(q)) return true;
    if (entry.description.toLowerCase().includes(q)) return true;
    if (catLabel.includes(q)) return true;
    return entry.aliases.some((a) => a.toLowerCase().includes(q));
  });
}

export function getEntriesForToolboxCategory(cat: ToolboxCategoryId): ToolboxEntry[] {
  if (cat === 'favorites' || cat === 'visuals') return [];
  return DRAWING_TOOLBOX_ENTRIES.filter((e) => e.toolboxCategory === cat);
}

export const DEFAULT_FIB_RETRACEMENT_LEVELS: FibLevelConfig[] = [
  { id: 'f0', ratio: 0, label: '0%', color: '#94A3B8', lineStyle: 'solid', visible: true, labelPos: 'left' },
  { id: 'f236', ratio: 0.236, label: '23.6%', color: '#64748B', lineStyle: 'dashed', visible: true, labelPos: 'left' },
  { id: 'f382', ratio: 0.382, label: '38.2%', color: '#38BDF8', lineStyle: 'solid', visible: true, labelPos: 'left' },
  { id: 'f500', ratio: 0.5, label: '50.0%', color: '#2EC4B6', lineStyle: 'solid', visible: true, labelPos: 'left' },
  { id: 'f618', ratio: 0.618, label: '61.8%', color: '#F59E0B', lineStyle: 'solid', visible: true, labelPos: 'left' },
  { id: 'f786', ratio: 0.786, label: '78.6%', color: '#E05A5A', lineStyle: 'dashed', visible: true, labelPos: 'left' },
  { id: 'f100', ratio: 1, label: '100%', color: '#94A3B8', lineStyle: 'solid', visible: true, labelPos: 'left' },
];

export const DEFAULT_FIB_EXTENSION_LEVELS: FibLevelConfig[] = [
  { id: 'e0', ratio: 0, label: '0%', color: '#94A3B8', lineStyle: 'solid', visible: true, labelPos: 'left' },
  { id: 'e618', ratio: 0.618, label: '61.8%', color: '#38BDF8', lineStyle: 'dashed', visible: true, labelPos: 'left' },
  { id: 'e100', ratio: 1, label: '100%', color: '#2EC4B6', lineStyle: 'solid', visible: true, labelPos: 'left' },
  { id: 'e1272', ratio: 1.272, label: '127.2%', color: '#60A5FA', lineStyle: 'dashed', visible: true, labelPos: 'left' },
  { id: 'e1618', ratio: 1.618, label: '161.8%', color: '#F59E0B', lineStyle: 'solid', visible: true, labelPos: 'left' },
  { id: 'e200', ratio: 2, label: '200%', color: '#A78BFA', lineStyle: 'dashed', visible: true, labelPos: 'left' },
  { id: 'e2618', ratio: 2.618, label: '261.8%', color: '#E05A5A', lineStyle: 'dotted', visible: true, labelPos: 'left' },
];

export const BUILTIN_FIB_TEMPLATES: FibTemplate[] = [
  {
    id: 'fib_std',
    name: 'Standard Retracement',
    levels: DEFAULT_FIB_RETRACEMENT_LEVELS,
    extendRight: true,
    showPrices: true,
    isDefault: true,
  },
  {
    id: 'fib_ote',
    name: 'ICT OTE (0.62–0.79)',
    levels: [
      { id: 'o0', ratio: 0, label: '0%', color: '#64748B', lineStyle: 'solid', visible: true, labelPos: 'left' },
      { id: 'o50', ratio: 0.5, label: 'EQ 50%', color: '#38BDF8', lineStyle: 'dashed', visible: true, labelPos: 'left' },
      { id: 'o62', ratio: 0.62, label: '62.0%', color: '#F59E0B', lineStyle: 'solid', visible: true, labelPos: 'left' },
      { id: 'o705', ratio: 0.705, label: 'OTE 70.5%', color: '#2EC4B6', lineStyle: 'solid', visible: true, labelPos: 'left' },
      { id: 'o79', ratio: 0.79, label: '79.0%', color: '#E05A5A', lineStyle: 'solid', visible: true, labelPos: 'left' },
      { id: 'o100', ratio: 1, label: '100%', color: '#64748B', lineStyle: 'solid', visible: true, labelPos: 'left' },
    ],
    extendRight: true,
    showPrices: true,
  },
  {
    id: 'fib_ext_std',
    name: 'Standard Extensions',
    levels: DEFAULT_FIB_EXTENSION_LEVELS,
    extendRight: true,
    showPrices: true,
  },
];

export const DEFAULT_DRAWING_STYLE: DrawingToolDefault = {
  color: '#2563EB',
  lineWidth: 1.5,
  lineStyle: 'solid',
  fillOpacity: 0.14,
  textSize: 11,
  textAlign: 'left',
  labelPlacement: 'right',
  showLabel: true,
  showPrice: true,
  showPercent: true,
  showCoords: false,
  extendLeft: false,
  extendRight: false,
};

export function isToolVisibleForTimeframe(
  visibility: { timeframes?: string[] | 'all' } | undefined,
  tf: string
): boolean {
  if (!visibility || !visibility.timeframes || visibility.timeframes === 'all') return true;
  if (!visibility.timeframes.length) return true;
  return visibility.timeframes.includes(tf);
}
