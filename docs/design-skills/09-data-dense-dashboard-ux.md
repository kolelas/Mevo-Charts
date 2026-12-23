# 09 — Data-Dense Dashboard UX

## Core Rules for Quantitative Panels
1. **Tabular Numbers Everywhere**: Apply `.mono` (`JetBrains Mono`, `font-variant-numeric: tabular-nums`) to prices, deltas, percentages, Sharpe/Sortino, counts, and timestamps.
2. **Right-Align Numeric Columns**: Use `.r` (`text-align: right`) on `table.dt` numeric cells and headers.
3. **Sticky Headers**: Keep `thead th` sticky over scrollable bodies so column context survives long scanner/journal/evidence tables.
4. **Honest Empty & Partial States**:
   - Never display placeholder rankings or synthetic live numbers.
   - Surface small-sample warnings (e.g., `< 5` closed journal trades, `< 10` regime forward samples, partial walk-forward/Monte Carlo cancellations).
   - Mark missing FX or unresolved scanner symbols explicitly rather than hiding or zeroing them.
5. **Hierarchy Through Whitespace & Hairlines**: Use subtle row dividers (`rgba(255,255,255,0.04)`) and concise uppercase micro-headers (`10px`, `0.06em` tracking) instead of nested solid borders.
