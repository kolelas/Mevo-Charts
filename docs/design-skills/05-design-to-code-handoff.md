# 05 — Design-to-Code Handoff

## Engineering Handoff Contract
Every design change handed off for implementation in MEVO Charts should specify:
1. **Exact CSS Tokens**: Reuse variables from `src/index.css` (both `modern` and `legacy` modes).
2. **Target Components**: Exact React component and module paths (`src/components/...`).
3. **Data States**: Empty, loading, stale, partial coverage, error, and insufficient-sample states.
4. **Numeric Formatting**: Decimal precision, sign coloring, units, and `mono` (`tabular-nums`) usage.
5. **Performance Boundary**: Confirm high-frequency updates (hover, crosshair, ticks) stay in `transientInteractionStore` or refs rather than triggering `App.tsx` React state cascades.

## Using Attached Figma References
When a Figma export (PNG + React/Tailwind snippet) is attached in a turn, follow `/skills/system_skills/figma_import/SKILL.md`:
- Port visual hierarchy into existing MEVO components and Tailwind / `src/index.css` tokens.
- Never replace working market-data adapters, calculations, or persistence logic with static mock JSX.
