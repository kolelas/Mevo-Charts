# 04 — FigJam Workflows & Architecture

**Integration Status:** No live FigJam connector is configured in this environment. Use FigJam manually for discovery and paste exported PNG/SVG diagrams into documentation when needed.

## Recommended Board Structure for MEVO Changes
1. **Problem & Provenance Frame**: Identify data source (`live`, `cached_fresh`, `cached_stale`, `historical_only`, `synthetic`, `unavailable`) before sketching UI.
2. **State Flow Diagram**: Map loading → empty → partial/stale → degraded → error → populated states.
3. **Layer Impact Check**: Note whether a charting change hits Layer 0 (background/axes), Layer 1 (data/indicators/drawings), or Layer 2 (transient hover/crosshair).
4. **Decision Log**: Record scope boundaries, rejected alternatives, and accessibility trade-offs.

## Review Checklists
- Does this workflow expose any fabricated or stale metric as live?
- Are keyboard shortcuts and Escape dismissal documented?
- Does it fit within existing topbar/subbar/dock chrome without squeezing the chart viewport?
