# MEVO Charts — Central Design System Specification

Grounded directly in `src/index.css` (Modern default theme & Legacy preserved theme). Every token below reflects actual implemented CSS variables rather than aspirational placeholders.

---

## 1. Visual Direction & Theme Architecture

MEVO Charts uses a dark, high-contrast quantitative terminal aesthetic built for long analytical sessions:

- **Default Theme (`:root`, `data-theme="modern"`)**: Smoked obsidian-indigo surfaces (`#0A0B12` canvas, `#0B0C14` chart ground), subtle ambient purple/indigo lighting, 1px hairline dividers, restrained frosted slate active controls, and high-legibility tabular monospace telemetry.
- **Preserved Legacy Theme (`data-theme="legacy"`)**: Original blue/slate palette (`#04060A` canvas, `#2563EB` accent, amber active controls) retained intact via CSS custom properties so user preference switching never breaks.
- **Analytical Color Preservation**: Semantic bullish/bearish/warning/indicator colors remain decoupled from chrome accents so price action and signal meaning stay unambiguous across themes.

---

## 2. Color Tokens (Actual `src/index.css` Values)

### 2.1 Surfaces & Borders (`modern`)
| Token | Value | Role |
| --- | --- | --- |
| `--bg-canvas` | `#0A0B12` | Application root & resize gutter |
| `--surface-chart` | `#0B0C14` | Primary chart cell background |
| `--surface-chart-hdr` | `rgba(13, 14, 22, 0.94)` | Chart header strip |
| `--bg-panel` | `rgba(14, 15, 24, 0.94)` | Side rails, subbar, bottom/right docks |
| `--surface-dock-tab` | `#0E0F18` | Dock tab strips & sticky table headers |
| `--surface-card` | `rgba(20, 21, 32, 0.72)` | Panel cards (`.p-card`) |
| `--bg-elevated` | `rgba(21, 22, 34, 0.88)` | Elevated controls & inputs |
| `--bg-hover` | `rgba(255, 255, 255, 0.055)` | Hover row/button wash |
| `--border` | `rgba(255, 255, 255, 0.07)` | Hairline module divider |
| `--border-strong` | `rgba(255, 255, 255, 0.14)` | Inputs, popovers, modal frames |

### 2.2 Ambient Lighting
Applied to `html, body, #root` and `.mevo-app`:
- Top ambient glow: `radial-gradient(ellipse 75% 42% at 32% -8%, rgba(99, 102, 241, 0.14), transparent 68%)`
- Lower-right ambient glow: `radial-gradient(ellipse 48% 34% at 88% 92%, rgba(79, 70, 229, 0.06), transparent 65%)`
- Focused chart cell ring: `border-color: rgba(167, 139, 250, 0.36)` + `box-shadow: ... 0 0 0 1px rgba(124, 58, 237, 0.16)`

### 2.3 Text & Analytical Semantics
| Token | Value | Usage |
| --- | --- | --- |
| `--text-primary` | `#E6EAF2` | Headings, symbols, primary prices |
| `--text-secondary` | `#9CA3B4` | Toolbar labels, inactive tabs, OHLC meta |
| `--text-muted` | `#646B7A` | Table headers, timestamps, captions |
| `--bull` / `--bull-soft` | `#2EC4B6` / `rgba(46, 196, 182, 0.14)` | Bullish candles, bids, buy imbalances, positive delta |
| `--bear` / `--bear-soft` | `#E05A5A` / `rgba(224, 90, 90, 0.14)` | Bearish candles, asks, sell imbalances, losses |
| `--brass` / `--brass-bright` | `#F59E0B` / `#FBBF24` | Brand mark, active tab indicator, caution/highlights |
| `--accent-purple` | `#818CF8` | Focused rings, modern indigo accent |
| `--warn` | `#FBBF24` | Warnings, `.na-badge`, stale/provisional notices |

### 2.4 Interactive Controls (`modern`)
- Default button: transparent ground & border, `3px` radius, `padding: 3px 7px`.
- Active button (`.active`): frosted slate `rgba(255, 255, 255, 0.085)` with `rgba(255, 255, 255, 0.15)` border.
- Primary CTA (`--btn-primary-bg`): indigo gradient (`#4F46E5 → #3730A3`) with crisp top inner highlight.
- Focus ring (`:focus-visible`): `outline: 1px solid rgba(251, 191, 36, 0.72); outline-offset: 1px`.

---

## 3. Typography & Numeric Discipline

- **UI Sans (`--font-sans`)**: `"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif` — base `12px`, buttons `11px`, section titles `10px` uppercase (`letter-spacing: 0.06em`).
- **Telemetry Mono (`--font-mono`)**: `"JetBrains Mono", "SF Mono", "Cascadia Code", Consolas, monospace` with `font-variant-numeric: tabular-nums` on `.mono`, OHLC strips, DOM ladders, footprint clusters, and `table.dt td` so live ticks never jitter horizontally.

---

## 4. Spatial Layout Tokens

| Token | Default | Role |
| --- | --- | --- |
| `--topbar-h` | `44px` | Top command bar |
| `--subbar-h` | `34px` | Timeframe, sync, and feed control strip |
| `--rail-w` | `44px` | Left drawing tool rail (`30×30px` icon buttons) |
| `--right-w` | `330px` | Right dock (collapsible, 5-tab grid) |
| `--bottom-h` | `195px` | Bottom dock (`28px` when collapsed) |
| Chart Grid Gap | `5px` | Gutter separating `.chart-cell` panels |
| Chart Header | `24px` | Compact symbol + OHLC + quick actions |
| Replay Bar | `min-height: 36px` | Mounted only when replay is active |

---

## 5. Layering & Z-Index Scale

1. Chart internal canvases: Layer 0 (background/grid/axes/sessions) → Layer 1 (series/indicators/volume/orderflow/drawings) → Layer 2 (crosshair/hover/temp draw/snap).
2. Chart cell chrome: `.chart-hdr`, `.ind-badges` (`z-index: 2`).
3. Replay bar: `z-index: 15`.
4. Popovers / context menus: `z-index: 50`.
5. Modals (`.modal-bg`): `z-index: 100`.
6. AI Drawer alongside Indicator Tray: `z-index: 105` (mobile `<900px`: `z-index: 115`).

---

## 6. Component Conventions & Known Drift

- **Borderless-first cards**: Use `--border` (`7%` white) hairline dividers rather than thick boxed frames.
- **No horizontal overflow in docks**: Tables use sticky headers (`position: sticky; top: 0`) inside scrollable containers.
- **Honest status labeling**: Missing, stale, historical-only, or synthetic data must render explicit badges (`.na-badge` or provenance labels) rather than reusing green live styling.
- **Known drift to monitor**: A few legacy drawers/modals (e.g., `.ind-tray`, `.mevo-ai-drawer`) still hardcode blue-slate rgba borders/gradients instead of referencing `--surface-modal` / `--border`. Consolidate gradually in future UI-only passes without altering functionality.
