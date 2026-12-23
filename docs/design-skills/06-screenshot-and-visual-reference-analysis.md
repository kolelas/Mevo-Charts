# 06 — Screenshot & Visual Reference Analysis

## Auditing UI References Against MEVO
When inspecting a screenshot or visual reference:
1. **Surface Depth Hierarchy**: Separate canvas ground (`#0A0B12`), chart surface (`#0B0C14`), panels (`rgba(14,15,24,0.94)`), and cards (`rgba(20,21,32,0.72)`).
2. **Hairlines vs Boxes**: Prefer single 1px `rgba(255,255,255,0.07)` dividers over nested heavy borders.
3. **Typography Contrast**: Ensure primary prices (`#E6EAF2`) clearly lead secondary labels (`#9CA3B4`) and muted captions (`#646B7A`).
4. **Chart Dominance**: Confirm chrome bars remain compact (`44px` topbar, `34px` subbar, `44px` rail, `24px` chart header) so live charts occupy the majority of the viewport.
5. **Color Meaning Check**: Verify no reference color conflicts with `--bull` (`#2EC4B6`), `--bear` (`#E05A5A`), or `--warn` (`#FBBF24`).

## Honest Screenshot Capture Note
Inside MEVO Charts, `compositeChartLayers` merges Layer 0, Layer 1, and Layer 2 into a single PNG so exported snapshots accurately show background axes, candles/indicators, and active overlays. Automated headless-browser screenshot diffs require Playwright/Chromium (currently not installed in this container).
