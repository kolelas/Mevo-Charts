# 03 — Figma Variables & Tokens

## Collection Mapping
Define two Variable Modes matching `src/index.css`:
- Mode 1: **Modern (Default)** — `--bg-canvas: #0A0B12`, `--surface-chart: #0B0C14`, `--accent-purple: #818CF8`, `--brass: #F59E0B`.
- Mode 2: **Legacy** — `--bg-canvas: #04060A`, `--surface-chart: rgba(8, 12, 22, 0.72)`, `--brass: #2563EB`.

## Primitive vs Semantic Layers
1. **Primitives**: Raw hex/alpha values (obsidian-indigo ramp, teal `#2EC4B6`, coral `#E05A5A`, amber `#F59E0B`, slate neutrals).
2. **Semantic Aliases**: `surface/canvas`, `surface/panel`, `surface/card`, `border/hairline`, `text/primary`, `text/muted`, `market/bull`, `market/bear`, `state/warn`.
3. **Never hardcode theme colors** inside modal CSS when a semantic token exists (see known drift list in `docs/MEVO_DESIGN_SYSTEM.md`).

## Sync Workflow
Until a live Figma API/MCP token sync is connected, treat `src/index.css` as the single source of truth and update Figma variables during design reviews using the exact values in `docs/MEVO_DESIGN_SYSTEM.md`.
