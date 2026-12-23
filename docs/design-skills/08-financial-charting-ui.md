# 08 — Financial Charting UI

## Three-Layer Canvas Separation
Every chart cell renders across three stacked canvases:
- **Layer 0 (Static/Background)**: Chart ground, gridlines, static axes, time-axis ticks, session backgrounds/separators. Invalidated on viewport/scale/appearance/session/bar changes.
- **Layer 1 (Market/Data)**: Series (candles, bars, line, Heikin-Ashi, Renko, Range, Line Break, Kagi, P&F), volume & Volume Profile, indicators, MEVO Script plots, footprint/orderflow, order blocks/FVGs, saved drawings, alert lines, economic event pins, replay markers.
- **Layer 2 (Interactive Overlay)**: Crosshair, hover price/time callouts, active drag/temp drawing, snap indicators, shared multi-chart crosshair. Reuses cached `PreparedChartData` to avoid redundant geometry/scale work.

## Visual & Semantic Standards
- Keep gridlines subtle and low-contrast behind price action.
- Preserve `--bull` (`#2EC4B6`) / `--bear` (`#E05A5A`) semantics across candles, volume, DOM, footprint imbalances, and PnL.
- Clearly distinguish forming (provisional) candles, replay mode (`isReplayActive`), and stale/missing intervals — never interpolate fake OHLC bars.
- Always composite all 3 layers (`compositeChartLayers`) for PNG exports and visual snapshots.
