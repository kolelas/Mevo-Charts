/**
 * MEVO Charts — Centralized Design System Typography & Spacing Tokens
 *
 * Single source of truth for Canvas 2D renderers, SVG visualizations,
 * CodeMirror themes, and React UI components.
 */

export const FONT_SANS =
  '"Geist", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';

export const FONT_MONO =
  '"Geist Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

export const CANVAS_FONT_SANS = '"Geist", -apple-system, BlinkMacSystemFont, sans-serif';
export const CANVAS_FONT_MONO = '"Geist Mono", ui-monospace, SFMono-Regular, Consolas, monospace';

export type ApprovedFontWeight = 400 | 500 | 600 | 700;

export const FONT_WEIGHTS = {
  regular: 400 as ApprovedFontWeight,
  medium: 500 as ApprovedFontWeight,
  semibold: 600 as ApprovedFontWeight,
  bold: 700 as ApprovedFontWeight,
} as const;

export const TYPE_SCALE = {
  meta: 11.5,
  uiCompact: 12,
  ui: 13,
  body: 14.5,
  subhead: 18,
  module: 22,
  display: 28,
} as const;

export const SPACING_SCALE = {
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
  12: 48,
} as const;

/**
 * Formats a Canvas 2D `ctx.font` string using approved Geist / Geist Mono tokens
 * and the four approved weights (400, 500, 600, 700).
 */
export function canvasFont(
  weight: ApprovedFontWeight,
  sizePx: number,
  family: 'sans' | 'mono' = 'mono'
): string {
  const stack = family === 'sans' ? CANVAS_FONT_SANS : CANVAS_FONT_MONO;
  return `${weight} ${sizePx}px ${stack}`;
}
