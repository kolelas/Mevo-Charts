# 07 — Responsive Terminal UI

## Viewport Priorities
MEVO Charts is a desktop-first multi-pane trading terminal (`100vw × 100vh`, `overflow: hidden` shell with independent scrollable docks).

## Breakpoint Rules
- **Wide Desktop (`≥ 1440px`)**: Multi-chart grid + right dock (`330px`) + bottom dock (`195px`) + left rail (`44px`) comfortable simultaneously.
- **Standard Laptop (`1024px–1439px`)**: Keep subbar horizontally scrollable (`overflow-x: auto`), prefer collapsible right/bottom docks, preserve minimum chart cell height (`160px`).
- **Compact / Narrow (`≤ 900px`)**: Existing CSS in `src/index.css` widens modal overlays (`.modal-bg.ind-modal-with-ai { right: 0; }`) and elevates `.mevo-ai-drawer` (`z-index: 115`) so drawers overlay cleanly instead of crushing the chart grid.

## Layout Safety
- Always apply `min-width: 0; min-height: 0` on flex/grid containers holding charts or tables.
- ResizeObserver on each `.chart-canvas-wrap` triggers a clean `invalidateAll()` redraw across all 3 DPR-scaled canvas layers.
- Never hide critical provenance or stale-data warnings solely behind hover tooltips on narrow viewports.
