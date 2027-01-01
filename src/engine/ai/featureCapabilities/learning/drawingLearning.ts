/**
 * MEVO CHARTS AI — 82 Drawing Tools, 7 Toolbox Actions, Geometry & Object Tree Learning
 */

import type { FeatureLearningPackage } from '../types.ts';

export const DRAWING_LEARNING_PACKAGE: FeatureLearningPackage = {
  id: 'learn_drawings_and_geometry',
  title: '82 Drawing Tools, Geometry Catalog, AI Swing Placement & Object Tree Layers',
  moduleId: 'drawings',
  featureIds: [
    'drawings.toolbox_modes_and_cursor',
    'drawings.lines_rays_channels',
    'drawings.fib_and_gann_tools',
    'drawings.shapes_and_regions',
    'drawings.patterns_and_forecast',
    'drawings.ai_swing_placement',
    'drawings.edit_style_and_properties',
    'drawings.object_tree_and_layers',
    'drawings.toolbox_toggles_and_actions',
    'drawings.undo_redo_and_clipboard',
  ],
  skillIds: ['chart_visualization_rendering', 'market_structure_price_action', 'chart_intelligence'],
  learningResourceIds: ['src_mevo_drawings', 'src_cmt_bok'],
  triggerKeywords: [
    'draw',
    'drawing',
    'trendline',
    'trend line',
    'fib',
    'fibonacci',
    'pitchfork',
    'channel',
    'rectangle',
    'callout',
    'measure',
    'eraser',
    'magnet',
    'object tree',
    'drawing properties',
    'clear drawings',
    'undo drawing',
    'redo drawing',
    'swing lows',
    'swing highs',
  ],
  summary:
    'Covers all 82 DRAWING_TOOL_CATALOG tools (cursor, lines, fib/gann, shapes, analysis/patterns) + 7 toolbox controls (89 entries), AI swingPair/levelMode coordinate placement, numeric drawingId patching (`modify_drawing`), and ObjectTreePanel.',
  workflowChecklist: [
    'NEVER invent coordinates like `(0, 0)` — use `swingPair` (`latest_two_swing_lows`, `latest_two_swing_highs`), `levelMode`, or exact verified telemetry prices.',
    'When trendline direction (rising swing lows vs falling swing highs) is unspecified and unclear, call `ask_clarification` cleanly.',
    'Prefer exact numeric `drawingId` from `inspect_chart_state` when invoking `modify_drawing` or `remove_drawing`.',
    'Distinguish Undo/Redo/Clone shortcuts and drag-handle resizing (UI-only) from AI `add_drawing`/`modify_drawing`/`remove_drawing`/`clear_drawings`.',
  ],
  parameterGuide: [
    'add_drawing(tool, color, lineWidth, lineStyle, fillColor, fillOpacity, text, swingPair, levelMode, points).',
    'modify_drawing(drawingId, color, fillColor, fillOpacity, lineWidth, lineStyle, text, name, visible, locked, extendLeft, extendRight).',
    'clear_drawings removes all chart drawings and requires user confirmation.',
  ],
  positiveExamples: [
    {
      prompt: 'Draw a dashed cyan support trendline connecting the recent swing lows.',
      expectedOutcome: 'Calls add_drawing(tool="trendline", swingPair="latest_two_swing_lows", lineStyle="dashed", color="#22d3ee") using real observed swing pivots.',
      why: 'Grounds anchor timestamps and prices directly in swing detector output.',
    },
  ],
  negativeAndFailureExamples: [
    {
      prompt: 'Draw a trendline from price 0 to 100.',
      expectedOutcome: 'Rejected or clarified: refuses fabricated coordinates unrelated to observed chart swings.',
      why: 'Strict anti-hallucination rule forbids placeholder prices.',
    },
  ],
  constraintsAndLimitations: [
    'Desktop toolbox clipboard/undo/redo (`Ctrl+Z`/`Ctrl+Y`) operates via UI keyboard shortcuts rather than a dedicated AI undo tool.',
    'Complex multi-anchor tools (Elliott 5-wave, harmonic ABCD/XABCD) support scripted telemetry placement or direct interactive canvas clicking.',
  ],
  compactPromptSnippet:
    'DRAWINGS (82 catalog tools + 7 toolbox controls): NEVER fabricate (0,0) coordinates — use swingPair (latest_two_swing_lows/highs), levelMode (nearest_support/resistance), or observed swing prices. Ask clarification on ambiguous trendlines or multiple matching drawingIds; modify/remove by exact numeric drawingId.',
};
