/**
 * MEVO Charts — Per-Chart Structured Undo / Redo History Manager
 *
 * Stores structured drawing/group state snapshots (never full canvas bitmaps)
 * independently per chart ID with bounded memory usage.
 */

import type { DrawingGroup, DrawingObject } from '../../types/mevo';

export interface ChartDrawingSnapshot {
  drawings: DrawingObject[];
  groups: DrawingGroup[];
  label: string;
}

interface ChartHistoryStack {
  past: ChartDrawingSnapshot[];
  future: ChartDrawingSnapshot[];
}

function cloneSnapshot(drawings: DrawingObject[], groups: DrawingGroup[], label: string): ChartDrawingSnapshot {
  return {
    drawings: drawings.map((d) => ({
      ...d,
      ...(d.points ? { points: d.points.map((p) => ({ ...p })) } : {}),
      ...(d.fibLevels ? { fibLevels: d.fibLevels.map((l) => ({ ...l })) } : {}),
      ...(d.visibility ? { visibility: { ...d.visibility } } : {}),
    })),
    groups: groups.map((g) => ({ ...g })),
    label,
  };
}

export class ChartHistoryManager {
  private stacks = new Map<string, ChartHistoryStack>();
  private readonly maxDepth: number;

  constructor(maxDepth = 60) {
    this.maxDepth = maxDepth;
  }

  private ensure(chartId: string): ChartHistoryStack {
    let st = this.stacks.get(chartId);
    if (!st) {
      st = { past: [], future: [] };
      this.stacks.set(chartId, st);
    }
    return st;
  }

  pushBeforeChange(chartId: string, drawings: DrawingObject[], groups: DrawingGroup[] = [], label = 'Edit'): void {
    const st = this.ensure(chartId);
    st.past.push(cloneSnapshot(drawings, groups, label));
    if (st.past.length > this.maxDepth) {
      st.past.shift();
    }
    st.future = [];
  }

  undo(
    chartId: string,
    currentDrawings: DrawingObject[],
    currentGroups: DrawingGroup[] = []
  ): ChartDrawingSnapshot | null {
    const st = this.stacks.get(chartId);
    if (!st || st.past.length === 0) return null;
    const prev = st.past.pop()!;
    st.future.push(cloneSnapshot(currentDrawings, currentGroups, prev.label));
    if (st.future.length > this.maxDepth) st.future.shift();
    return prev;
  }

  redo(
    chartId: string,
    currentDrawings: DrawingObject[],
    currentGroups: DrawingGroup[] = []
  ): ChartDrawingSnapshot | null {
    const st = this.stacks.get(chartId);
    if (!st || st.future.length === 0) return null;
    const next = st.future.pop()!;
    st.past.push(cloneSnapshot(currentDrawings, currentGroups, next.label));
    if (st.past.length > this.maxDepth) st.past.shift();
    return next;
  }

  canUndo(chartId: string): boolean {
    return (this.stacks.get(chartId)?.past.length ?? 0) > 0;
  }

  canRedo(chartId: string): boolean {
    return (this.stacks.get(chartId)?.future.length ?? 0) > 0;
  }

  clearChart(chartId: string): void {
    this.stacks.delete(chartId);
  }
}
