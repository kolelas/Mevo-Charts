/**
 * Transient Interaction Store for MEVO Charts (Stage 1A)
 *
 * Decouples high-frequency mouse movements, cursor coords, transient hover bars,
 * active snap indicators, and crosshair sync from React component state trees.
 * Eliminates cascading full-app re-renders in App.tsx and sibling ChartCells.
 */

import type { SharedCrosshairState } from '../types/mevo';

export interface ChartHoverState {
  barIdx: number | null;
  y: number | null;
  x?: number | null;
  ts?: number | null;
}

export type HoverListener = (state: ChartHoverState | null) => void;
export type SharedCrosshairListener = (state: SharedCrosshairState | null) => void;

class TransientInteractionStore {
  private hoverMap = new Map<string, ChartHoverState>();
  private hoverListeners = new Map<string, Set<HoverListener>>();
  private sharedCrosshair: SharedCrosshairState | null = null;
  private sharedCrosshairListeners = new Set<SharedCrosshairListener>();

  public getHover(chartId: string): ChartHoverState | null {
    return this.hoverMap.get(chartId) || null;
  }

  public setHover(
    chartId: string,
    barIdx: number | null,
    y: number | null,
    x?: number | null,
    ts?: number | null
  ): void {
    if (barIdx == null && y == null) {
      this.hoverMap.delete(chartId);
    } else {
      this.hoverMap.set(chartId, { barIdx, y, x, ts });
    }
    const listeners = this.hoverListeners.get(chartId);
    if (listeners && listeners.size > 0) {
      const state = this.getHover(chartId);
      for (const listener of listeners) {
        listener(state);
      }
    }
  }

  public clearHover(chartId: string): void {
    if (!this.hoverMap.has(chartId)) return;
    this.hoverMap.delete(chartId);
    const listeners = this.hoverListeners.get(chartId);
    if (listeners && listeners.size > 0) {
      for (const listener of listeners) {
        listener(null);
      }
    }
  }

  public subscribeHover(chartId: string, listener: HoverListener): () => void {
    let set = this.hoverListeners.get(chartId);
    if (!set) {
      set = new Set();
      this.hoverListeners.set(chartId, set);
    }
    set.add(listener);
    return () => {
      const cur = this.hoverListeners.get(chartId);
      if (cur) {
        cur.delete(listener);
        if (cur.size === 0) {
          this.hoverListeners.delete(chartId);
        }
      }
    };
  }

  public getSharedCrosshair(): SharedCrosshairState | null {
    return this.sharedCrosshair;
  }

  public setSharedCrosshair(state: SharedCrosshairState | null): void {
    this.sharedCrosshair = state;
    for (const listener of this.sharedCrosshairListeners) {
      listener(state);
    }
  }

  public clearSharedCrosshair(): void {
    if (this.sharedCrosshair === null) return;
    this.setSharedCrosshair(null);
  }

  public subscribeSharedCrosshair(listener: SharedCrosshairListener): () => void {
    this.sharedCrosshairListeners.add(listener);
    return () => {
      this.sharedCrosshairListeners.delete(listener);
    };
  }
}

export const transientInteractionStore = new TransientInteractionStore();
