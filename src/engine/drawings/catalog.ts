/**
 * MEVO Charts — Drawing Tool Catalog (Single Source of Truth)
 * Every tool listed here has a real creation workflow, geometry model,
 * renderer, hit-test, and editing behavior.
 */

import type { DrawingTool, DrawingToolDefault, FibLevelConfig, FibTemplate } from '../../types/mevo';

export type DrawingCategory = 'cursor' | 'lines' | 'shapes' | 'fib' | 'analysis';

export interface DrawingToolMeta {
  id: DrawingTool;
  name: string;
  shortName: string;
  category: DrawingCategory;
  /** Number of clicks/anchors required to finalize (0 = instant/freehand drag) */
  anchors: number;
  /** True for click-and-drag single-stroke freehand */
  freehand?: boolean;
  /** True for open/closed multi-click polyline/polygon finished via dblclick/Enter */
  multiVertex?: boolean;
  /** True for tools that accept FibLevelConfig */
  isFib?: boolean;
  /** True for text/label annotation tools */
  hasText?: boolean;
  shortcut?: string;
  defaultColor: string;
  description: string;
}

export const DRAWING_TOOL_CATALOG: DrawingToolMeta[] = [
  { id: 'cursor', name: 'Crosshair / Select', shortName: 'Select', category: 'cursor', anchors: 0, shortcut: 'Esc', defaultColor: '#2563EB', description: 'Select, move, resize drawings or pan chart' },

  // Trend & Line Tools
  { id: 'trend', name: 'Trendline', shortName: 'Trend', category: 'lines', anchors: 2, shortcut: 'Alt+T', defaultColor: '#2563EB', description: 'Two-point trend segment anchored to price & time' },
  { id: 'ext_trend', name: 'Extended Trendline', shortName: 'Ext Trend', category: 'lines', anchors: 2, defaultColor: '#3B82F6', description: 'Trendline extended infinitely in both directions' },
  { id: 'ray', name: 'Ray', shortName: 'Ray', category: 'lines', anchors: 2, defaultColor: '#2563EB', description: 'Trendline extending forward indefinitely' },
  { id: 'hray', name: 'Horizontal Ray', shortName: 'H-Ray', category: 'lines', anchors: 1, defaultColor: '#60A5FA', description: 'Horizontal level extending forward from anchor' },
  { id: 'vray', name: 'Vertical Ray', shortName: 'V-Ray', category: 'lines', anchors: 1, defaultColor: '#60A5FA', description: 'Vertical time marker extending upward from anchor' },
  { id: 'hline', name: 'Horizontal Line', shortName: 'H-Line', category: 'lines', anchors: 1, shortcut: 'Alt+H', defaultColor: '#2563EB', description: 'Full-width horizontal price line' },
  { id: 'ext_hline', name: 'Extended Horizontal', shortName: 'Ext H', category: 'lines', anchors: 1, defaultColor: '#38BDF8', description: 'Horizontal price line with full-axis price tag' },
  { id: 'vline', name: 'Vertical Line', shortName: 'V-Line', category: 'lines', anchors: 1, shortcut: 'Alt+V', defaultColor: '#2563EB', description: 'Full-height vertical timestamp line' },
  { id: 'ext_vline', name: 'Extended Vertical', shortName: 'Ext V', category: 'lines', anchors: 1, defaultColor: '#38BDF8', description: 'Vertical timestamp line across sub-panes with date tag' },
  { id: 'parallel_channel', name: 'Parallel Channel', shortName: 'Channel', category: 'lines', anchors: 3, defaultColor: '#2EC4B6', description: 'Two-point baseline + third point setting parallel width' },
  { id: 'disjoint_channel', name: 'Disjoint Channel', shortName: 'Disjoint', category: 'lines', anchors: 3, defaultColor: '#818CF8', description: 'Independent slope upper/lower boundary channel' },
  { id: 'regression_channel', name: 'Regression Channel', shortName: 'Reg Ch', category: 'lines', anchors: 2, defaultColor: '#F59E0B', description: 'OLS linear regression line with ±2σ deviation bands' },
  { id: 'arrow', name: 'Arrow Line', shortName: 'Arrow', category: 'lines', anchors: 2, defaultColor: '#2EC4B6', description: 'Directional trendline with arrowhead' },
  { id: 'measure', name: 'Measure Range', shortName: 'Measure', category: 'lines', anchors: 2, defaultColor: '#2EC4B6', description: 'Price delta, percentage, bar count & time elapsed' },
  { id: 'polyline', name: 'Polyline', shortName: 'Polyline', category: 'lines', anchors: 2, multiVertex: true, defaultColor: '#60A5FA', description: 'Connected multi-segment path (double-click or Enter to finish)' },
  { id: 'brush', name: 'Freehand Brush', shortName: 'Brush', category: 'lines', anchors: 0, freehand: true, defaultColor: '#F59E0B', description: 'Freehand stroke anchored to bar indices and prices' },

  // Geometric & Annotation Tools
  { id: 'rect', name: 'Rectangle', shortName: 'Rect', category: 'shapes', anchors: 2, shortcut: 'Alt+R', defaultColor: '#2563EB', description: 'Shaded rectangular supply/demand zone' },
  { id: 'rotated_rect', name: 'Rotated Rectangle', shortName: 'Rot Rect', category: 'shapes', anchors: 3, defaultColor: '#60A5FA', description: 'Oriented rectangle along an angled trend axis' },
  { id: 'ellipse', name: 'Ellipse', shortName: 'Ellipse', category: 'shapes', anchors: 2, defaultColor: '#A78BFA', description: 'Elliptical highlight region' },
  { id: 'triangle', name: 'Triangle', shortName: 'Triangle', category: 'shapes', anchors: 3, defaultColor: '#38BDF8', description: 'Three-vertex triangle pattern outline & fill' },
  { id: 'polygon', name: 'Polygon', shortName: 'Polygon', category: 'shapes', anchors: 3, multiVertex: true, defaultColor: '#818CF8', description: 'Closed multi-vertex shape (double-click or Enter to finish)' },
  { id: 'callout', name: 'Callout', shortName: 'Callout', category: 'shapes', anchors: 2, hasText: true, defaultColor: '#60A5FA', description: 'Pointer arrow connected to a bordered annotation box' },
  { id: 'text', name: 'Text Annotation', shortName: 'Text', category: 'shapes', anchors: 1, hasText: true, shortcut: 'Alt+X', defaultColor: '#60A5FA', description: 'Anchored text label directly on the chart' },
  { id: 'price_label', name: 'Price Label', shortName: 'Price Tag', category: 'shapes', anchors: 1, hasText: true, defaultColor: '#F59E0B', description: 'Flag callout pinned to exact market price' },
  { id: 'note', name: 'Note Marker', shortName: 'Note', category: 'shapes', anchors: 1, hasText: true, defaultColor: '#2EC4B6', description: 'Compact note badge pinned to candle & price' },
  { id: 'arrow_marker', name: 'Arrow Marker', shortName: 'Marker', category: 'shapes', anchors: 1, hasText: true, defaultColor: '#2EC4B6', description: 'Compact directional marker arrow (up/down by slope/color)' },

  // Fibonacci Tools
  { id: 'fib', name: 'Fib Retracement', shortName: 'Fib Ret', category: 'fib', anchors: 2, isFib: true, shortcut: 'Alt+F', defaultColor: '#2563EB', description: 'Customizable Fibonacci retracement levels' },
  { id: 'fib_ext', name: 'Fib Extension', shortName: 'Fib Ext', category: 'fib', anchors: 2, isFib: true, defaultColor: '#38BDF8', description: '2-point trend extension targets beyond 100%' },
  { id: 'fib_proj', name: 'Fib Projection (3-pt)', shortName: 'Fib Proj', category: 'fib', anchors: 3, isFib: true, defaultColor: '#A78BFA', description: '3-point trend-based Fibonacci projection (A→B→C)' },
  { id: 'fib_fan', name: 'Fib Fan', shortName: 'Fib Fan', category: 'fib', anchors: 2, isFib: true, defaultColor: '#60A5FA', description: 'Angled trend fan rays through Fibonacci vertical ratios' },
  { id: 'fib_arcs', name: 'Fib Arcs', shortName: 'Fib Arcs', category: 'fib', anchors: 2, isFib: true, defaultColor: '#818CF8', description: 'Concentric semicircles scaled to Fibonacci ratios' },
  { id: 'fib_time', name: 'Fib Time Zones', shortName: 'Fib Time', category: 'fib', anchors: 2, defaultColor: '#F59E0B', description: 'Vertical future time markers at Fibonacci sequence steps' },

  // Pitchfork, Gann & Position Tools
  { id: 'pitchfork', name: 'Andrews Pitchfork', shortName: 'Pitchfork', category: 'analysis', anchors: 3, defaultColor: '#2EC4B6', description: 'Median line through A & midpoint(B,C) with parallel tines' },
  { id: 'schiff_pitchfork', name: 'Schiff Pitchfork', shortName: 'Schiff', category: 'analysis', anchors: 3, defaultColor: '#38BDF8', description: 'Pitchfork with origin shifted halfway vertically (A→B)' },
  { id: 'mod_schiff_pitchfork', name: 'Modified Schiff', shortName: 'Mod Schiff', category: 'analysis', anchors: 3, defaultColor: '#818CF8', description: 'Pitchfork with origin at midpoint of segment A→B' },
  { id: 'gann_fan', name: 'Gann Fan', shortName: 'Gann Fan', category: 'analysis', anchors: 2, defaultColor: '#F59E0B', description: 'Geometric angle rays (1×8 through 8×1) from anchor swing' },
  { id: 'gann_box', name: 'Gann Box', shortName: 'Gann Box', category: 'analysis', anchors: 2, defaultColor: '#E2A856', description: 'Price/time grid with 0.25/0.5/0.75/1.0 subdivisions & diagonals' },
  { id: 'long_pos', name: 'Long Position', shortName: 'Long Pos', category: 'analysis', anchors: 2, defaultColor: '#2EC4B6', description: 'Risk/reward planner with entry, stop-loss, target & R:R ratio' },
  { id: 'short_pos', name: 'Short Position', shortName: 'Short Pos', category: 'analysis', anchors: 2, defaultColor: '#E05A5A', description: 'Short risk/reward planner with entry, stop-loss, target & R:R ratio' },
];

export const TOOL_META_MAP: Record<DrawingTool, DrawingToolMeta> = Object.fromEntries(
  DRAWING_TOOL_CATALOG.map((m) => [m.id, m])
) as Record<DrawingTool, DrawingToolMeta>;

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
