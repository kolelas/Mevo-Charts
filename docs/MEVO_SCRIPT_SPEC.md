# MEVO Script v1.0 — Language Specification & Studio Architecture

MEVO Script v1.0 is a deterministic, strictly causal, sandboxed custom indicator scripting language embedded in **MEVO Charts**. It compiles directly to a validated Abstract Syntax Tree (AST) and runs inside a resource-bounded bar-by-bar interpreter with zero reliance on JavaScript `eval()` or `new Function()`.

---

## 1. Language Grammar & Syntax Rules

### 1.1 Directive & Header
Every script should begin with the version directive and an `indicator(...)` declaration:

```mevoscript
//@version=1
indicator("My Indicator", overlay = true, shorttitle = "MyInd")
```

- `overlay = true`: renders plots, horizontal lines, and markers directly over the price candle pane.
- `overlay = false`: allocates a dedicated sub-pane oscillator scale (up to 3 visible sub-panes alongside built-ins).

### 1.2 Declarations, Variables & Control Flow
- `var x = expr` — persistent state variable preserved across bar iterations (initialized once on first execution).
- `const x = expr` — bar-local constant binding.
- `x = expr` — assignment binding (also recorded into per-bar `seriesHistory` for historical indexing `x[n]`).
- `x := expr` — reassignment of a previously declared variable.
- `[a, b, c] = expr` — tuple destructuring (used with multi-output functions like `ta.bb`, `ta.dc`, `ta.macd`, `ta.supertrend`).
- `fn name(p1, p2) { ... return expr }` — user-defined non-recursive functions.
- `if cond { ... } else if cond2 { ... } else { ... }` — conditional branching.
- `for i = from to to by step { ... }` — bounded iteration loops.
- `cond ? a : b` — ternary expression.

### 1.3 Historical Indexing
- `series[k]` accesses the confirmed value `k` bars prior (`k >= 0`), up to `MAX_LOOKBACK = 500`.
- Negative lookbacks (e.g. `close[-1]`) are rejected statically by the semantic analyzer **and** guarded at runtime as a strict lookahead violation.
- User-defined variables (e.g., `dir[1]`, `kama[1]`, `up[1]`, `lo[1]`) automatically maintain causal bar-by-bar history.

### 1.4 Operators & Comments
- Arithmetic: `+`, `-`, `*`, `/`, `%`
- Comparison: `==`, `!=`, `<`, `<=`, `>`, `>=`
- Logical: `and` / `&&`, `or` / `||`, `not` / `!`
- Comments: `// single-line` and `/* block */`

---

## 2. Compilation & Execution Lifecycle

```
Source Code
   │
   ▼
Lexer (src/engine/mevoscript/lexer.ts)
   └─► Tokens with 1-indexed { line, col, offset } spans
   │
   ▼
Recursive-Descent Parser (src/engine/mevoscript/parser.ts)
   └─► AST (enforces MAX_AST_NODES = 1200)
   │
   ▼
Semantic Analyzer & Repaint Auditor (src/engine/mevoscript/analyzer.ts)
   ├─► Scope resolution + Levenshtein "did you mean?" suggestions
   ├─► Cycle / recursion detection in user functions
   ├─► Input extraction (input.int, input.float, input.bool, input.string, input.source, input.select)
   ├─► Plot & hline extraction + limit enforcement
   ├─► Static lookahead rejection ([n] < 0)
   └─► Repaint Audit rating & score (0–100)
   │
   ▼
Sandboxed Runtime (src/engine/mevoscript/runtime.ts)
   ├─► Bar-by-bar causal loop (barIdx = 0 .. n-1)
   ├─► Vector-cached built-in OHLCV/volume/delta TA functions (O(n))
   ├─► Causal prefix evaluation for derived user-variable TA calls (e.g. ta.sma(rsiVal, 20))
   ├─► Per-call-site crossover/crossunder state tracking
   ├─► Persistent `var` state across bars
   └─► Outputs: ScriptPlotOutput[], ScriptHlineDef[], ScriptMarkerDef[], telemetry
```

Chart rendering (`src/engine/chartRenderer.ts`) caches compiled execution outputs via `sharedIndicatorCache` keyed by `uid`, `scriptId`, source hash, parameter JSON, and bar signature.

---

## 3. Sandboxing & Resource Bounds

| Constraint | Value | Enforcement Layer |
| :--- | :--- | :--- |
| `eval` / `new Function` | Strictly prohibited | Architectural (pure AST interpreter) |
| DOM / network / `window` access | None | Closed runtime scope map |
| `MAX_AST_NODES` | `1,200` | Parser (`src/engine/mevoscript/parser.ts`) |
| `MAX_STEPS` | `400,000` | Runtime (`src/engine/mevoscript/runtime.ts`) |
| `MAX_LOOP_ITERS` | `200` | Runtime `for` statement executor |
| `MAX_LOOKBACK` | `500` bars | Analyzer (warning) & runtime (clamp) |
| `MAX_PLOTS` | `12` | Semantic analyzer |
| `MAX_HLINES` | `12` | Semantic analyzer |
| `MAX_MARKERS` | `16` | Semantic analyzer constant |
| User function recursion | Prohibited | Call-graph DFS cycle detector in analyzer |
| Negative indexing (`[-n]`) | Prohibited | Analyzer error & runtime `LookaheadViolationError` |

---

## 4. Standard Library API Reference

### 4.1 Built-in Series & Context Variables
- Price / Volume: `open`, `high`, `low`, `close`, `volume`, `time`, `hl2`, `hlc3`, `ohlc4`, `bar_index`
- Order Flow Provenance: `taker_buy_vol`, `taker_sell_vol`, `bar_delta`, `has_verified_delta`
- `barstate.*`: `is_first`, `is_last`, `is_history`, `is_realtime`, `is_confirmed`
- `syminfo.*`: `symbol`, `ticker`, `mintick`, `pointvalue`

### 4.2 Technical Analysis (`ta.*`)
Reuses verified calculations from `src/engine/indicators.ts` plus causal helpers in `src/engine/mevoscript/stdlib.ts`:
- Moving averages: `ta.sma`, `ta.ema`, `ta.wma`, `ta.hma`, `ta.kama`, `ta.rma`, `ta.vwma`
- Oscillators & momentum: `ta.rsi`, `ta.macd`, `ta.cci`, `ta.stoch`, `ta.mfi`
- Volatility & channels: `ta.atr`, `ta.bb`, `ta.dc`, `ta.supertrend`, `ta.stdev`
- Volume & session: `ta.vwap`, `ta.obv`
- Structure & extrema: `ta.pivothigh`, `ta.pivotlow`, `ta.highest`, `ta.lowest`, `ta.linreg`
- Cross detection: `ta.crossover`, `ta.crossunder`

### 4.3 Math & Utilities (`math.*`, standalone, `color.*`)
- `math`: `abs`, `max`, `min`, `round`, `floor`, `ceil`, `sqrt`, `pow`, `log`, `exp`, `sign`, `sin`, `cos`, `tan`
- Utilities: `na(x)`, `nz(x, replacement = 0)`, `iff(cond, t, f)`
- `color`: `teal`, `green`, `red`, `blue`, `sky`, `yellow`, `orange`, `purple`, `gray`, `white`, `black`, `navy`, `color.new(hex, alpha)`

### 4.4 Inputs (`input.*`)
- `input.int(defval, title, min, max, step, tooltip, group)`
- `input.float(defval, title, min, max, step, tooltip, group)`
- `input.bool(defval, title, tooltip, group)`
- `input.string(defval, title, tooltip, group)`
- `input.source(defval, title, tooltip, group)`
- `input.select(defval, title, options, tooltip, group)`

### 4.5 Plot & Annotation Functions
- `plot(series, title, color, linewidth, style)` — styles: `plot.style_line`, `plot.style_stepline`, `plot.style_histogram`, `plot.style_columns`, `plot.style_circles`
- `hline(price, title, color, linestyle, linewidth)` — styles: `hline.style_solid`, `hline.style_dashed`, `hline.style_dotted`
- `plotshape(condition, title, style, location, color, text)` (alias: `marker`)
  - shapes: `shape.circle`, `shape.square`, `shape.triangle_up`, `shape.triangle_down`, `shape.cross`, `shape.arrow_up`, `shape.arrow_down`, `shape.diamond`
  - locations: `location.abovebar`, `location.belowbar`, `location.top`, `location.bottom`, `location.absolute`

---

## 5. Repainting & Lookahead Audit Taxonomy

Every compiled script receives a deterministic `MevoRepaintAudit` score and rating:

| Rating | Score | Meaning |
| :--- | :--- | :--- |
| `CONFIRMED_CAUSAL` | `100` | Strictly causal and forward-accumulated; zero lookahead or developing-bar dependency. |
| `DEVELOPING_CURRENT_BAR` | `88` | Accesses `barstate.is_last`, `is_developing`, or `is_realtime`; historical bars are locked, rightmost forming bar updates until close. |
| `DELAYED_CONFIRMATION` | `80` | Uses `ta.pivothigh` / `ta.pivotlow` with `rightBars >= 1`; signals lock strictly after the stated confirmation lag with no retroactive repainting. |
| `REPAINT_RISK` | `30` | Negative lookback `[-n]` or zero right-bar pivot (`rightBars <= 0`); flagged in Studio diagnostics. |

---

## 6. Starter Indicator Library (15 Scripts)

Defined in `src/engine/mevoscript/examples.ts`:
1. **EMA Ribbon (4-Speed)** — Trend, overlay
2. **RSI with Dynamic Momentum Bands** — Momentum, sub-pane
3. **Supertrend Multi-ATR Ratchet** — Trend, overlay
4. **Volume Delta Divergence Oscillator** — Volume, sub-pane
5. **Hull MA Trend Squeeze** — Trend, overlay
6. **Kaufman Adaptive Trend Filter** — Trend, overlay
7. **Standard Deviation Volatility Bands** — Volatility, overlay
8. **Breakout Bar Exhaustion Score** — Volatility, sub-pane
9. **MACD Histogram Impulse & Zero-Cross** — Momentum, sub-pane
10. **Donchian Channel Equilibrium Tracker** — Structure, overlay
11. **Relative Volume Spike Detector (RVOL)** — Volume, sub-pane
12. **Price Action Swings & Confirmed Pivots** — Structure, overlay
13. **Session Anchored Fair-Value Tracker** — Volume, overlay
14. **Commodity Channel Index (CCI) Mean Reversion** — Momentum, sub-pane
15. **Directional Movement & Trend Strength** — Trend, sub-pane

---

## 7. Studio UI, AI Integration & Persistence

- **Editor**: `src/components/MevoCodeEditor.tsx` (CodeMirror 6 with custom `StreamLanguage`, dark institutional theme, autocomplete powered by `MEVO_SCRIPT_DOCS`, lint gutter squiggles, bracket matching/closing, undo/redo, search, `Mod-s` save shortcut).
- **Studio Modal**: `src/components/ScriptStudioModal.tsx` (Script Explorer, Diagnostics & Repaint Audit card, Live Chart Preview canvas, Input Parameters inspector, API Docs reference, Version History rollback modal, JSON import/export, and MEVO AI Script Assistant).
- **AI Assistant Bridge**: `server/quantKnowledge.ts` instructs `/api/ai/chat` to generate valid `//@version=1` code inside ```` ```mevoscript ... ``` ```` fences; `src/components/MevoAiDrawer.tsx` renders formatted code blocks with **Copy** and **Open in Studio** actions that pass draft scripts directly into `ScriptStudioModal` via `src/App.tsx`.
- **Storage**: `src/engine/scriptStorage.ts` persists the library in `localStorage` under `mevo_script_library_v1` with capped 20-version history snapshots, favorites, and non-destructive migration of legacy `mevo_custom_scripts` presets (original key left untouched).
- **Workspace Persistence**: `src/types/mevo.ts` and `src/engine/storage.ts` preserve `kind`, `scriptId`, `scriptName`, `scriptSource`, `scriptLangVersion`, and `scriptOverlay` on every `IndicatorConfig`.
