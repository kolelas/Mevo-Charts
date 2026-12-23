# 11 — Visual Regression & Consistency

## Current Capability Status
- **Headless browser runner (Playwright / Chromium)**: **unavailable** in this container environment (`which chromium google-chrome playwright` returns empty).
- **Canvas Snapshot Export**: **verified in code** — `compositeChartLayers` composites Layers 0, 1, and 2 into a PNG for consistent manual inspection and AI snapshot capture.

## Recommended CI Setup (When Browser Runners Are Available)
1. Capture baseline PNGs across key views at `1440×900` and `1024×768`:
   - Default Modern theme single-chart & 4-chart layout
   - Legacy theme single-chart layout
   - Quant Lab, Market Scanner, Economic Calendar (live vs stale vs unavailable states)
   - Replay control bar active + Indicator Tray open
2. Freeze deterministic inputs (local CSV fixture dataset, fixed viewport & DPR = 1, disabled animations) so diffs reflect UI regressions rather than live market ticks.
3. Gate pull requests on intentional diff review, never blind auto-updating baselines.

## Manual Pre-Release Checklist
- Check Modern & Legacy themes for unreadable text or missing borders.
- Verify no horizontal scrollbar leaks at `1280px` width.
- Verify stale/cached/historical/synthetic badges never visually mimic live green verified badges.
