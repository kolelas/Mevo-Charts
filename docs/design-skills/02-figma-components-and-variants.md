# 02 — Figma Components & Variants

## Variant Taxonomy
Keep component variants minimal and mapped directly to real CSS classes in `src/index.css`:

- **Button**: `variant = default | active | pressed | primary | insert` × `state = rest | hover | focus-visible | disabled`
- **Dock Tab (`.dock-tab`, `.r-tab`)**: `active = true | false`, `orientation = horizontal | compact-grid`
- **Rail Tool (`.rail-btn`)**: `30×30px`, `active = true | false`
- **Data Status Badge**: `state = live_verified | cached_fresh | cached_stale | stale_live | historical_only | synthetic | baseline_snapshot | unavailable`
- **Chart Cell (`.chart-cell`)**: `focused = true | false`, `maximized = true | false`

## Rules
- Use Auto Layout with explicit hug/fill sizing matching CSS flexbox/grid rules (`min-width: 0; min-height: 0` equivalents).
- Preserve `tabular-nums` on every numeric text style inside components.
- Avoid baking chart candle pixels into reusable chrome components; keep a clearly marked canvas slot frame.
