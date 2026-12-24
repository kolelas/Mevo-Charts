# MEVO CHARTS — FINAL RELEASE VERIFICATION & RECONCILIATION REPORT

### 1. Git & Remote Reconciliation
- **Repository:** `https://github.com/kolelas/Mevo-Charts` (Branch: `main`)
- **Verified Latest Remote `main` SHA:** `b5cd89afc24556115e66a68d7bf076c27fc9b8fd`
  - Confirmed directly via `git ls-remote https://github.com/kolelas/Mevo-Charts.git HEAD refs/heads/main`.
  - Both `HEAD` and `refs/heads/main` resolve to `b5cd89afc24556115e66a68d7bf076c27fc9b8fd`.
- **Previous Report SHA (Superseded):** `4af7997d4dd9bed576417e66aca1c212d26abdee` (transposition test correction was subsequently committed to `main` at `b5cd89afc24556115e66a68d7bf076c27fc9b8fd`).
- **Sandbox Workspace Status:** The container workspace (`/app/applet`) is a non-git snapshot (`.git` directory is absent; `git status` returns `fatal: not a git repository`). No commits or pushes were performed from this workspace.

---

### 2. Performance Benchmark Execution (`bun run bench:cache`) — Manual Only

> **Execution Scope Notice:** `bun run bench:cache` is **NOT** executed by GitHub Actions CI (`.github/workflows/ci.yml`). All benchmark and GC-trace results below were executed **manually** in the Linux x64 sandbox on Node `v22.24.0` with `--expose-gc`.

Command:
```bash
bun run bench:cache
# invokes: node --expose-gc --import tsx benchmarks/indicatorCache.bench.ts
```

Baseline manual run output (retained verbatim, including the 402.275 ms maximum at 100,000 bars):

```text
MEVO Charts — Indicator Cache Benchmark Suite
Runtime: Node v22.24.0 | Arch: x64 | Platform: linux
GC Available: YES (--expose-gc)

=== INDICATOR CACHE BENCHMARK: 1,000 BARS ===
1. computeBarsSignature():          p50=0.034ms p95=2.300ms mean=0.537ms min=0.033ms max=2.423ms (n=25) [sig=1000:1700059940000:1qa3zf_i2al17]
2. Indicator calculation (3x):      p50=0.303ms p95=0.458ms mean=0.310ms min=0.146ms max=0.458ms (n=25)
3. Cache miss & initial compute:    p50=0.190ms p95=0.510ms mean=0.270ms min=0.164ms max=0.669ms (n=25)
4a. Cache-hit w/ signature check:   p50=0.038ms p95=0.047ms mean=0.040ms min=0.037ms max=0.053ms (n=25)
4b. Cache-hit lookup only (known):  p50=0.004ms p95=0.011ms mean=0.008ms min=0.004ms max=0.093ms (n=25)
5. Invalidated on candle mutation:  p50=0.082ms p95=2.445ms mean=0.519ms min=0.075ms max=4.203ms (n=25)
6. Invalidated on order-flow edit:  p50=0.077ms p95=0.098ms mean=0.080ms min=0.074ms max=0.101ms (n=25)
7a. Multi-chart (4x3) cold pass:    p50=0.744ms p95=3.712ms mean=0.997ms min=0.706ms max=3.712ms (n=12)
7b. Multi-chart (4x3) warm pass:    p50=0.178ms p95=0.204ms mean=0.181ms min=0.172ms max=0.209ms (n=25)
8. Separated Memory Breakdown:      1-chart source=0.28MB, 4-chart source=1.10MB, 1-chart ind=0.12MB, 4-chart ind=0.48MB, cacheMeta=0.01MB, rss=108.2MB, lruEntries=240/240

=== INDICATOR CACHE BENCHMARK: 10,000 BARS ===
1. computeBarsSignature():          p50=0.343ms p95=0.355ms mean=0.342ms min=0.328ms max=0.372ms (n=20) [sig=10000:1700599940000:potduh_nfdtk4]
2. Indicator calculation (3x):      p50=1.785ms p95=6.862ms mean=2.493ms min=1.319ms max=7.272ms (n=20)
3. Cache miss & initial compute:    p50=1.725ms p95=3.237ms mean=1.936ms min=1.655ms max=3.829ms (n=20)
4a. Cache-hit w/ signature check:   p50=0.347ms p95=0.382ms mean=0.351ms min=0.335ms max=0.386ms (n=20)
4b. Cache-hit lookup only (known):  p50=0.004ms p95=0.005ms mean=0.004ms min=0.004ms max=0.005ms (n=20)
5. Invalidated on candle mutation:  p50=0.756ms p95=1.094ms mean=1.010ms min=0.725ms max=5.131ms (n=20)
6. Invalidated on order-flow edit:  p50=0.744ms p95=1.287ms mean=1.563ms min=0.724ms max=16.417ms (n=20)
7a. Multi-chart (4x3) cold pass:    p50=10.791ms p95=25.993ms mean=12.231ms min=8.652ms max=25.993ms (n=10)
7b. Multi-chart (4x3) warm pass:    p50=1.448ms p95=1.574ms mean=1.470ms min=1.421ms max=1.671ms (n=20)
8. Separated Memory Breakdown:      1-chart source=2.75MB, 4-chart source=10.99MB, 1-chart ind=1.22MB, 4-chart ind=4.88MB, cacheMeta=0.01MB, rss=170.4MB, lruEntries=240/240

=== INDICATOR CACHE BENCHMARK: 50,000 BARS ===
1. computeBarsSignature():          p50=2.011ms p95=2.319ms mean=2.022ms min=1.879ms max=2.319ms (n=12) [sig=50000:1702999940000:ztn6sr_ntnzz4]
2. Indicator calculation (3x):      p50=13.165ms p95=22.190ms mean=15.266ms min=12.519ms max=22.190ms (n=12)
3. Cache miss & initial compute:    p50=18.123ms p95=25.255ms mean=20.113ms min=17.174ms max=25.255ms (n=12)
4a. Cache-hit w/ signature check:   p50=1.942ms p95=2.184ms mean=1.955ms min=1.810ms max=2.184ms (n=12)
4b. Cache-hit lookup only (known):  p50=0.004ms p95=0.004ms mean=0.004ms min=0.004ms max=0.004ms (n=12)
5. Invalidated on candle mutation:  p50=10.530ms p95=24.659ms mean=12.049ms min=8.733ms max=24.659ms (n=12)
6. Invalidated on order-flow edit:  p50=10.749ms p95=29.615ms mean=12.664ms min=7.700ms max=29.615ms (n=12)
7a. Multi-chart (4x3) cold pass:    p50=93.933ms p95=273.321ms mean=124.038ms min=82.685ms max=273.321ms (n=6)
7b. Multi-chart (4x3) warm pass:    p50=13.453ms p95=16.042ms mean=13.811ms min=12.952ms max=16.042ms (n=12)
8. Separated Memory Breakdown:      1-chart source=13.73MB, 4-chart source=54.93MB, 1-chart ind=6.10MB, 4-chart ind=24.41MB, cacheMeta=0.01MB, rss=349.2MB, lruEntries=240/240

=== INDICATOR CACHE BENCHMARK: 100,000 BARS ===
1. computeBarsSignature():          p50=6.020ms p95=6.351ms mean=6.027ms min=5.560ms max=6.351ms (n=10) [sig=100000:1705999940000:8wnpn9_102jgvs]
2. Indicator calculation (3x):      p50=41.075ms p95=45.311ms mean=40.880ms min=38.306ms max=45.311ms (n=10)
3. Cache miss & initial compute:    p50=44.054ms p95=402.275ms mean=79.262ms min=32.233ms max=402.275ms (n=10)
4a. Cache-hit w/ signature check:   p50=5.886ms p95=6.412ms mean=5.931ms min=5.544ms max=6.412ms (n=10)
4b. Cache-hit lookup only (known):  p50=0.004ms p95=0.006ms mean=0.004ms min=0.004ms max=0.006ms (n=10)
5. Invalidated on candle mutation:  p50=20.046ms p95=30.670ms mean=22.829ms min=18.905ms max=30.670ms (n=10)
6. Invalidated on order-flow edit:  p50=19.839ms p95=34.020ms mean=23.306ms min=18.663ms max=34.020ms (n=10)
7a. Multi-chart (4x3) cold pass:    p50=219.609ms p95=696.346ms mean=312.647ms min=207.384ms max=696.346ms (n=5)
7b. Multi-chart (4x3) warm pass:    p50=26.507ms p95=30.658ms mean=26.780ms min=24.234ms max=30.658ms (n=10)
8. Separated Memory Breakdown:      1-chart source=27.47MB, 4-chart source=109.86MB, 1-chart ind=12.21MB, 4-chart ind=48.82MB, cacheMeta=0.01MB, rss=575.5MB, lruEntries=240/240
```

*Note on microsecond resolution:* Sub-10μs differences (e.g., `0.004 ms` vs `0.010 ms` on known-signature lookup) reflect timer jitter and CPU frequency scaling rather than algorithmic changes; both represent O(1) `Map.get` lookups.

---

### 3. 100k Cold-Cache Outlier — GC Trace Evidence & Hypothesis Separation

#### Retained Original Measurement (Untraced Run)
- `3. Cache miss & initial compute:` at 100,000 bars recorded **`p50=44.054ms`**, **`min=32.233ms`**, **`p95=402.275ms`**, **`max=402.275ms`** (`mean=79.262ms`, `n=10`).
- Because that run did **not** capture `--trace-gc`, an exclusive GC root cause cannot be proven for that specific `402.275 ms` sample.

#### Follow-Up Measured Evidence (`--trace-gc` Reproductions)
Full benchmark executed manually with `node --expose-gc --trace-gc --import tsx benchmarks/indicatorCache.bench.ts`:

1. **During 100,000-bar `3. Cache miss & initial compute:` (`n=10`):**
   - Result: `p50=47.368ms`, `min=35.703ms`, `p95=233.089ms`, `max=233.089ms`, `mean=66.243ms`.
   - Observed V8 GC events in the same window (`6,245–6,960 ms`): 11 `Scavenge` pauses (`5.58–15.45 ms` each) and **1 `Mark-Compact` pause**:
     ```text
     [640:0x6c15000] 6561 ms: Mark-Compact 281.3 (309.8) -> 127.4 (162.8) MB, pooled: 88 MB, 196.16 / 0.00 ms (+ 0.6 ms in 0 steps since start of marking, biggest step 0.0 ms, walltime since start of marking 218 ms) (average mu = 0.690, current mu = 0.789) finalize incremental marking via stack guard; GC in old space requested
     ```
   - `min (35.703 ms) + Mark-Compact (196.16 ms) ≈ 231.86 ms`, matching the observed `233.089 ms` outlier.

2. **During 100,000-bar `7a. Multi-chart (4x3) cold pass:` (`n=5`, separate `--trace-gc` run):**
   - Result: `p50=226.711ms`, `min=194.091ms`, `p95=782.286ms`, `max=782.286ms`, `mean=330.992ms`.
   - Observed `Mark-Compact` pause directly preceding the summary line:
     ```text
     [619:0x6c15000] 9995 ms: Mark-Compact 544.2 (577.7) -> 229.9 (273.1) MB, pooled: 183 MB, 574.40 / 0.00 ms (+ 3.0 ms in 0 steps since start of marking, biggest step 0.0 ms, walltime since start of marking 589 ms) (average mu = 0.779, current mu = 0.805) finalize incremental marking via stack guard; GC in old space requested
     ```

3. **Controlled Isolation Run (100,000 bars, `n=10`, after 2 warmups):**
   | Condition | min | p50 | p95 | max |
   | :--- | :--- | :--- | :--- | :--- |
   | No GC between iterations (matches `bench:cache` loop) | 42.739 ms | 45.480 ms | 81.677 ms | 81.677 ms |
   | Explicit `global.gc()` between iterations | 32.419 ms | 34.136 ms | 39.975 ms | 39.975 ms |

#### Measured Results vs. Hypothesis
- **Measured:** V8 `Mark-Compact` pauses of `196.16 ms` and `574.40 ms` directly coincided with the `233.089 ms` and `782.286 ms` cold-pass outliers under `--trace-gc`. Calling `global.gc()` between iterations in the isolated loop kept all 10 iterations within `32.419–39.975 ms`.
- **Hypothesis (Unproven for Original Untraced Sample):** Major GC (`Mark-Compact`) is the most plausible explanation for the original untraced `402.275 ms` sample, given the matching allocation pattern and traced reproduction. However, because no GC trace was attached to that specific run, OS scheduling jitter, container CPU throttling, and minor GC bursts cannot be strictly excluded as partial contributors.

---

### 4. Memory Profiling — Measured Heap Deltas vs. Theoretical Estimates vs. Process RSS

#### Methodology (Actual `benchmarks/indicatorCache.bench.ts` Behavior)
1. **Measured `heapUsed` Deltas (Table Below):** Captured via `process.memoryUsage().heapUsed` deltas after explicit `tryGc()` calls in `benchmarks/indicatorCache.bench.ts` lines 241–287:
   - `1-chart source` = `max(0, m1.heapUsed - mBase.heapUsed)`
   - `4-chart source` = `max(0, m4.heapUsed - mBase.heapUsed)`
   - `1-chart ind` = `max(0, mInd1.heapUsed - m4.heapUsed)`
   - `4-chart ind` = `max(0, mInd4.heapUsed - m4.heapUsed)`
   - `cacheMeta` = `max(0, mCache.heapUsed - mInd4.heapUsed)` (measures only the `IndicatorCache` Maps/Sets holding references to already-allocated `ind4Mem` arrays)
   - *Caveat:* Earlier benchmark fixture variables (`bars`, `barsAlt`, `multiBars`, `warmCache`) remain in function scope during step 8, and `Math.max(0, ...)` clamps negative GC deltas.
2. **Theoretical Array/Object Size Estimates (*Estimates Only — Not Measured*):**
   - For 100,000 bars, raw float64 backing payloads assuming 8 bytes/element (excluding V8 array headers, boxed objects, hidden classes, and intermediate allocations) are **estimated** at:
     - `closes` (100k numbers): **~0.76 MiB** (estimate)
     - `ema20` (100k numbers): **~0.76 MiB** (estimate)
     - `rsi14` (100k numbers): **~0.76 MiB** (estimate)
     - `bb20` (upper/middle/lower, 300k numbers): **~2.29 MiB** (estimate)
     - Combined raw payload lower-bound estimate (1 chart, 4 series): **~4.58 MiB** (vs. `12.21 MB` measured V8 `heapUsed` delta, which includes JS array overhead, boxed values/nulls, and object structure).
3. **Whole-Process RSS (Separate Metric):** `process.memoryUsage().rss` reports total OS resident memory for the Node.js process (V8 code space, heap headroom, C++ bindings, allocator arenas, retained benchmark fixtures). RSS is **not** cache-retained memory.

#### Measured Results Table (`bun run bench:cache`, Manual Execution)

| Scale | 1-Chart Source (`heapUsed` delta) | 4-Chart Source (`heapUsed` delta) | 1-Chart Ind Series (`heapUsed` delta) | 4-Chart Ind Series (`heapUsed` delta) | Cache Metadata (`heapUsed` delta) | Whole-Process RSS (Separate) | LRU Bound |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **1,000 bars** | 0.28 MB | 1.10 MB | 0.12 MB | 0.48 MB | 0.01 MB | 108.2 MB | 240/240 |
| **10,000 bars** | 2.75 MB | 10.99 MB | 1.22 MB | 4.88 MB | 0.01 MB | 170.4 MB | 240/240 |
| **50,000 bars** | 13.73 MB | 54.93 MB | 6.10 MB | 24.41 MB | 0.01 MB | 349.2 MB | 240/240 |
| **100,000 bars** | 27.47 MB | 109.86 MB | 12.21 MB | 48.82 MB | 0.01 MB | 575.5 MB | 240/240 |

---

### 5. Hashing Correctness & Transposition Invariants
1. **Transposition Tests (`tests/finalAudit.test.ts`):**
   - Swapping two genuinely distinct chronological bars changes sequence and invalidates the signature (`assert.notEqual(sigSwappedDiff, sig1)`).
   - Swapping two genuinely identical bars preserves sequence and produces an identical signature (`assert.equal(sigPairSwapped, sigPairBase)`).
   - *Note:* `src/engine/perfCache.ts` lines 86–87 use index salting `s = (i + 1) * 31`; its inline comment contains imprecise phrasing ("identical candles always produce a distinct signature"), though the runtime code itself handles both cases correctly. No code change was made to `src/engine/perfCache.ts` to preserve working behavior.
2. **Independent Field Mutation (19/19 Verified):** OHLCV (`o`, `h`, `l`, `c`, `v`), order flow (`buyVol`, `sellVol`, `delta`), flags (`isClosed`, `isResampled`, `isIncomplete`, `hasMissingBaseBars`, `hasVerifiedTakerDelta`), provenance (`volumeClass`, `deltaProvenance`, `sourceLayer`), `missingBaseBarCount`, and `volumeValidationError`.
3. **Multi-Chart Isolation & LRU:** `clearChartCache('chart_a')` preserves `chart_b`; LRU enforces `maxEntries = 240`.

---

### 6. Live Provider Evidence (Manual Sandbox Probes)
Previously executed live against production endpoints in this sandbox:
- **Binance WebSocket Stream Lifecycle (`BinanceWsStreamClient`):** Connected (`Live`), received 3 live `BTCUSDT` 1m kline updates, forced disconnect (`3001`), transitioned to `Reconnecting…`, auto-reconnected (`Reconnected`), fired `onReconnectNeedGapFill`, stopped cleanly (`2026-12-23T19:29:35Z–19:29:43Z`).
- **Binance Spot REST:** HTTP 200 (`240.2 ms`).
- **Binance USD-M Futures REST:** HTTP 200 (`230.7 ms`).
- **Express Calendar Proxy (`/api/calendar`):** HTTP 200 (`256.0 ms`, 51 events).
- **Gemini API (`/v1beta/models`):** HTTP 200 (`84.8 ms`, 50 models).

---

### 7. CI Workflow & Verification Totals

GitHub Actions workflow (`.github/workflows/ci.yml`) is preserved unchanged and runs the following 5 steps (it does **not** run `bun run bench:cache`):

| Check | Command | Executed In | Exit Code | Outcome |
| :--- | :--- | :--- | :--- | :--- |
| **Dependency Install** | `bun install --frozen-lockfile` | CI + Manual | `0` | Locked dependencies verified |
| **TypeScript Typecheck** | `bun run typecheck` (`tsc --noEmit`) | CI + Manual | `0` | **0 errors** |
| **Biome Linter** | `bun run lint` (`biome lint .`) | CI + Manual | `0` | **0 errors, 450 warnings, 59 infos** (162 files) |
| **Automated Tests** | `bun run test` (`tsx --test ...`) | CI + Manual | `0` | **124/124 passed across 37 suites** (0 failed, 0 skipped, 0 todo) |
| **Production Build** | `bun run build` (`NODE_ENV=production vite build`) | CI + Manual | `0` | **Succeeded** (1.31s in manual run) |
| **Cache Benchmark** | `bun run bench:cache` | **Manual Only** | `0` | Completed for 1k / 10k / 50k / 100k bars |

#### Accurate Biome Lint Warning Breakdown (`bun run lint --reporter=summary`, 162 files, 0 errors)
- **Warnings (450 total):**
  - `lint/style/noNonNullAssertion`: 309
  - `lint/style/useImportType`: 54
  - `lint/complexity/useOptionalChain`: 36
  - `lint/style/noDescendingSpecificity`: 14
  - `lint/complexity/noImportantStyles`: 11
  - `lint/correctness/noUnusedFunctionParameters`: 7
  - `lint/suspicious/noExplicitAny`: 6
  - `lint/complexity/useMathMinMax`: 6
  - `lint/style/useConst`: 4
  - `lint/suspicious/noPrototypeBuiltins`: 2
  - `lint/suspicious/noGlobalIsNan`: 1
- **Infos (59 total):**
  - `lint/style/useExponentiationOperator`: 24
  - `lint/style/useTemplate`: 16
  - `lint/style/useNodejsImportProtocol`: 7
  - `lint/complexity/useLiteralKeys`: 6
  - `lint/style/useShorthandFunctionType`: 2
  - `lint/complexity/noExtraBooleanCast`: 1
  - `lint/correctness/useParseIntRadix`: 1
  - `lint/complexity/noUselessTernary`: 1
  - `lint/complexity/useIndexOf`: 1

---

### 8. Browser Interactive QA
- **Status:** **`UNVERIFIED`**
- **Evidence:** `which chromium chromium-browser google-chrome firefox playwright` returned `NO_BROWSER_BINARY_FOUND`.
- **Note:** A successful production build (`vite build`) does **not** verify DOM rendering, chart canvas visuals, pan/zoom gestures, modal focus management, or interactive runtime behavior.

---

### 9. Remaining Unverified Areas & Final Release Verdict
- **Remaining Unverified Release Areas:**
  1. Real-browser visual and interactive QA (no browser binary available in sandbox).
  2. Exact root-cause attribution of the original untraced `402.275 ms` 100k cold-cache sample (strongly consistent with traced `Mark-Compact` pauses, but that specific run lacked `--trace-gc`).
  3. End-to-end persistence/sync and multi-device workflows inside a live browser session.
- **Final Release Verdict:** **`PARTIALLY VERIFIED`**
