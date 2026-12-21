/**
 * MEVO Charts — Drawing Tool Defaults & Reusable Fibonacci Templates Store
 */

import type { DrawingTool, DrawingToolDefault, FibTemplate } from '../../types/mevo';
import { BUILTIN_FIB_TEMPLATES, DEFAULT_DRAWING_STYLE, TOOL_META_MAP } from './catalog';

const DEFAULTS_KEY = 'mevo_drawing_defaults_v1';
const FIB_TPL_KEY = 'mevo_fib_templates_v1';

export type DrawingDefaultsMap = Partial<Record<DrawingTool, Partial<DrawingToolDefault>>>;

export function loadDrawingDefaults(): DrawingDefaultsMap {
  try {
    const raw = localStorage.getItem(DEFAULTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as DrawingDefaultsMap) : {};
  } catch {
    return {};
  }
}

export function saveDrawingDefaults(map: DrawingDefaultsMap): void {
  try {
    localStorage.setItem(DEFAULTS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function resolveToolDefaults(tool: DrawingTool, customMap?: DrawingDefaultsMap): DrawingToolDefault {
  const map = customMap ?? loadDrawingDefaults();
  const metaColor = TOOL_META_MAP[tool]?.defaultColor || DEFAULT_DRAWING_STYLE.color;
  return {
    ...DEFAULT_DRAWING_STYLE,
    color: metaColor,
    ...(map[tool] || {}),
  };
}

export function loadFibTemplates(): FibTemplate[] {
  try {
    const raw = localStorage.getItem(FIB_TPL_KEY);
    if (!raw) return BUILTIN_FIB_TEMPLATES.map((t) => ({ ...t, levels: t.levels.map((l) => ({ ...l })) }));
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed as FibTemplate[];
    }
  } catch {
    // ignore
  }
  return BUILTIN_FIB_TEMPLATES.map((t) => ({ ...t, levels: t.levels.map((l) => ({ ...l })) }));
}

export function saveFibTemplates(templates: FibTemplate[]): void {
  try {
    localStorage.setItem(FIB_TPL_KEY, JSON.stringify(templates));
  } catch {
    // ignore
  }
}
