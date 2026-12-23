# 10 — Accessibility & Keyboard Navigation

## Baseline Requirements
- **Visible Focus**: Preserve `:focus-visible` outlines (`rgba(251, 191, 36, 0.72)` in `src/index.css`). Never apply `outline: none` without a clear replacement.
- **Keyboard Dismissal**: Every modal, popover, and context menu should close cleanly with `Escape` and avoid trapping focus irreversibly.
- **Shortcut Safety**: Guard global chart/replay hotkeys with `isEditableTarget` so typing inside inputs, textareas, selects, or the MEVO Script editor never triggers canvas actions.
- **Non-Color Redundancy**: Pair bullish/bearish/stale colors with directional glyphs, signs (`+` / `-`), or text labels (`LIVE`, `STALE`, `CACHED`, `SYNTHETIC`, `N/A`) for color-vision accessibility.
- **Contrast Discipline**: Maintain strong readability for primary numeric telemetry (`#E6EAF2` on `#0B0C14` / `#0A0B12` > 15:1) and secondary labels (`#9CA3B4` > 7:1). Review muted metadata (`#646B7A`) when used for essential information rather than decorative labels.
- **Motion Sensitivity**: Keep transitions brief (`80–140ms`) and avoid gratuitous pulsing animations on dense telemetry views.
