# MEVO CHARTS — FINAL RELEASE VERIFICATION & RECONCILIATION REPORT

### 1. Commit Lineage & Remote Reconciliation
- **Repository:** `https://github.com/kolelas/Mevo-Charts` (Branch: `main`)
- **Verification Snapshot SHA (Code & Test Evidence Baseline):** `b5cd89afc24556115e66a68d7bf076c27fc9b8fd`
  - Commit message: `test(audit): expand test coverage for bar signature transpositions` (`2026-12-24T10:18:51Z`)
  - Scope: Application code, test suite (including corrected transposition assertions), and benchmark evidence apply to this code snapshot.
- **Earlier Report Commit SHA (Superseded):** `1cda3068a8e08d3fa9e2accc0f927657492cae75`
  - Commit message: `docs: update final release verification and reconciliation report` (`2026-12-24T10:24:12Z`)
  - Scope: Docs-only commit (`docs/FINAL_RELEASE_VERIFICATION_REPORT.md`, `+132/-140`); no application source files changed.
- **Previous Report Commit / Inspected Remote `main` SHA:** `b54e74af8d369046c28292056dec230887cede4a`
  - Commit message: `docs: update final release verification report` (`2026-12-24T10:30:20Z`)
  - Scope: Docs-only commit (`docs/FINAL_RELEASE_VERIFICATION_REPORT.md`, `+116/-183`); no application source files changed.
  - Confirmed directly via `git ls-remote https://github.com/kolelas/Mevo-Charts.git HEAD refs/heads/main` and GitHub REST API (`/repos/kolelas/Mevo-Charts/commits`).
- **Self-Reference Rule:** This document intentionally omits the SHA of any new commit created to store this edit; the resulting commit SHA is recorded in git history and the final handover.
- **Previous Superseded Benchmark Baseline SHA:** `4af7997d4dd9bed576417e66aca1c212d26abdee` (`test(bench): enable garbage collection in cache benchmark script`, `2026-12-23T19:14:55Z`).
- **GitHub Actions CI Status:**
  - Latest run on `b54e74af8d369046c28292056dec230887cede4a`: Run `#51566012783` — **`completed` / `success`** (`https://github.com/kolelas/Mevo-Charts/actions/runs/51566012783`).
  - Prior runs: `#51565024020` (`1cda3068a...`, `completed` / `success`), `#51564141431` (`b5cd89afc...`, `completed` / `success`).
  - Note: `.github/workflows/ci.yml` executes `bun install --frozen-lockfile`, `bun run typecheck`, `bun run lint`, `bun run test`, and `bun run build`. It does **not** run `bun run bench:cache`.
- **Sandbox Git Governance Limitation:** `/app/applet` is a non-git snapshot (no `.git` directory and no GitHub credentials/tokens configured). Therefore, this pass **did not** create a git commit or push changes to `origin/main`; only `docs/FINAL_RELEASE_VERIFICATION_REPORT.md` was updated locally in the sandbox.

---

### 2. Automated Verification Results (Preserved From Verification Run)

Environment: Linux x64, Node `v22.24.0`, Bun runtime scripts. (Not re-executed during this documentation-only reconciliation pass; automated CI passed on `b54e74af8d369046c28292056dec230887cede4a`.)

| Check | Exact Command | Executed In | Exit Code | Outcome |
| :--- | :--- | :--- | :--- | :--- |
| **TypeScript Typecheck** | `bun run typecheck` (`tsc --noEmit`) | CI + Manual | `0` | **0 errors** |
| **Biome Linter** | `bun run lint` (`biome lint .`) | CI + Manual | `0` | **0 blocking errors**, **450 warnings**, **59 infos** (162 files) |
| **Deterministic Tests** | `bun run test` (`tsx --test ...`) | CI + Manual | `0` | **124/124 passed across 37 suites** (0 fail, 0 cancelled, 0 skipped, 0 todo, `17081.7 ms`) |
| **Production Build** | `bun run build` (`NODE_ENV=production vite build`) | CI + Manual | `0` | **Succeeded** (`1811` modules transformed, `2.86s`, 49 JS chunks + 1 CSS bundle + `index.html`) |
| **Cache Benchmark** | `bun run bench:cache` | **Manual Only** | `0` | Completed across 1k / 10k / 50k / 100k bars |

#### Lint Diagnostics Classification (Non-Blocking Technical Debt)
Biome exits `0` with **0 errors**. The **450 warnings** and **59 infos** represent pre-existing style/complexity/type-import hygiene debt and were **not** suppressed or hidden (`bun run lint --reporter=summary`, 162 files):
- **Warnings (450):** `noNonNullAssertion` (309), `useImportType` (54), `useOptionalChain` (36), `noDescendingSpecificity` (14), `noImportantStyles` (11), `noUnusedFunctionParameters` (7), `noExplicitAny` (6), `useMathMinMax` (6), `useConst` (4), `noPrototypeBuiltins` (2), `noGlobalIsNan` (1).
- **Infos (59):** `useExponentiationOperator` (24), `useTemplate` (16), `useNodejsImportProtocol` (7), `useLiteralKeys` (6), `useShorthandFunctionType` (2), `noExtraBooleanCast` (1), `useParseIntRadix` (1), `noUselessTernary` (1), `useIndexOf` (1).

---

### 3. Benchmark Environment & Results (`bun run bench:cache` — Manual Only)

- **Environment:** Node `v22.24.0` | Arch: `x64` | Platform: `linux` | GC Available: `YES (--expose-gc)`
- **Command:** `node --expose-gc --import tsx benchmarks/indicatorCache.bench.ts`
- **CI Scope:** Executed **manually** only; not part of `.github/workflows/ci.yml`.

#### Isolated Manual Execution (This Pass)

```text
=== INDICATOR CACHE BENCHMARK: 1,000 BARS ===
1. computeBarsSignature():          p50=0.038ms p95=2.100ms mean=0.515ms min=0.037ms max=2.243ms (n=25) [sig=1000:1700059940000:1qa3zf_i2al17]
2. Indicator calculation (3x):      p50=0.211ms p95=0.559ms mean=0.290ms min=0.140ms max=1.716ms (n=25)
3. Cache miss & initial compute:    p50=0.359ms p95=0.502ms mean=0.366ms min=0.188ms max=0.709ms (n=25)
4a. Cache-hit w/ signature check:   p50=0.043ms p95=0.054ms mean=0.045ms min=0.040ms max=0.068ms (n=25)
4b. Cache-hit lookup only (known):  p50=0.004ms p95=0.011ms mean=0.008ms min=0.004ms max=0.079ms (n=25)
5. Invalidated on candle mutation:  p50=0.089ms p95=3.051ms mean=0.501ms min=0.077ms max=3.297ms (n=25)
6. Invalidated on order-flow edit:  p50=0.085ms p95=1.956ms mean=0.454ms min=0.079ms max=5.484ms (n=25)
7a. Multi-chart (4x3) cold pass:    p50=0.784ms p95=3.947ms mean=1.057ms min=0.758ms max=3.947ms (n=12)
7b. Multi-chart (4x3) warm pass:    p50=0.169ms p95=0.175ms mean=0.169ms min=0.163ms max=0.177ms (n=25)
8. Separated Memory Breakdown:      1-chart source=0.28MB, 4-chart source=1.10MB, 1-chart ind=0.12MB, 4-chart ind=0.49MB, cacheMeta=0.01MB, rss=111.6MB, lruEntries=240/240

=== INDICATOR CACHE BENCHMARK: 10,000 BARS ===
1. computeBarsSignature():          p50=0.357ms p95=0.569ms mean=0.441ms min=0.347ms max=1.586ms (n=20) [sig=10000:1700599940000:potduh_nfdtk4]
2. Indicator calculation (3x):      p50=1.692ms p95=6.009ms mean=2.416ms min=1.400ms max=6.409ms (n=20)
3. Cache miss & initial compute:    p50=1.834ms p95=3.662ms mean=2.128ms min=1.737ms max=4.573ms (n=20)
4a. Cache-hit w/ signature check:   p50=0.356ms p95=0.371ms mean=0.357ms min=0.343ms max=0.385ms (n=20)
4b. Cache-hit lookup only (known):  p50=0.004ms p95=0.004ms mean=0.004ms min=0.004ms max=0.004ms (n=20)
5. Invalidated on candle mutation:  p50=0.760ms p95=0.834ms mean=1.033ms min=0.735ms max=6.114ms (n=20)
6. Invalidated on order-flow edit:  p50=0.767ms p95=9.966ms mean=2.065ms min=0.749ms max=17.198ms (n=20)
7a. Multi-chart (4x3) cold pass:    p50=11.773ms p95=15.055ms mean=11.462ms min=8.250ms max=15.055ms (n=10)
7b. Multi-chart (4x3) warm pass:    p50=1.472ms p95=1.579ms mean=1.491ms min=1.399ms max=1.730ms (n=20)
8. Separated Memory Breakdown:      1-chart source=2.75MB, 4-chart source=10.99MB, 1-chart ind=1.22MB, 4-chart ind=4.88MB, cacheMeta=0.01MB, rss=172.1MB, lruEntries=240/240

=== INDICATOR CACHE BENCHMARK: 50,000 BARS ===
1. computeBarsSignature():          p50=2.205ms p95=3.843ms mean=2.373ms min=1.806ms max=3.843ms (n=12) [sig=50000:1702999940000:ztn6sr_ntnzz4]
2. Indicator calculation (3x):      p50=13.887ms p95=23.191ms mean=15.853ms min=12.698ms max=23.191ms (n=12)
3. Cache miss & initial compute:    p50=17.863ms p95=25.704ms mean=19.834ms min=15.449ms max=25.704ms (n=12)
4a. Cache-hit w/ signature check:   p50=2.398ms p95=3.004ms mean=2.452ms min=1.999ms max=3.004ms (n=12)
4b. Cache-hit lookup only (known):  p50=0.004ms p95=0.010ms mean=0.005ms min=0.004ms max=0.010ms (n=12)
5. Invalidated on candle mutation:  p50=10.240ms p95=23.085ms mean=12.186ms min=9.041ms max=23.085ms (n=12)
6. Invalidated on order-flow edit:  p50=10.238ms p95=28.349ms mean=12.245ms min=8.447ms max=28.349ms (n=12)
7a. Multi-chart (4x3) cold pass:    p50=108.276ms p95=406.758ms mean=154.249ms min=90.167ms max=406.758ms (n=6)
7b. Multi-chart (4x3) warm pass:    p50=13.576ms p95=15.482ms mean=13.915ms min=13.361ms max=15.482ms (n=12)
8. Separated Memory Breakdown:      1-chart source=13.73MB, 4-chart source=54.93MB, 1-chart ind=6.10MB, 4-chart ind=24.41MB, cacheMeta=0.01MB, rss=350.1MB, lruEntries=240/240

=== INDICATOR CACHE BENCHMARK: 100,000 BARS ===
1. computeBarsSignature():          p50=7.139ms p95=7.720ms mean=7.108ms min=6.510ms max=7.720ms (n=10) [sig=100000:1705999940000:8wnpn9_102jgvs]
2. Indicator calculation (3x):      p50=40.286ms p95=43.132ms mean=40.495ms min=38.160ms max=43.132ms (n=10)
3. Cache miss & initial compute:    p50=58.758ms p95=413.983ms mean=94.518ms min=45.984ms max=413.983ms (n=10)
4a. Cache-hit w/ signature check:   p50=6.877ms p95=9.166ms mean=7.108ms min=6.502ms max=9.166ms (n=10)
4b. Cache-hit lookup only (known):  p50=0.004ms p95=0.005ms mean=0.004ms min=0.004ms max=0.005ms (n=10)
5. Invalidated on candle mutation:  p50=22.687ms p95=34.679ms mean=25.744ms min=21.475ms max=34.679ms (n=10)
6. Invalidated on order-flow edit:  p50=23.817ms p95=38.565ms mean=26.269ms min=20.482ms max=38.565ms (n=10)
7a. Multi-chart (4x3) cold pass:    p50=239.054ms p95=747.951ms mean=329.311ms min=195.531ms max=747.951ms (n=5)
7b. Multi-chart (4x3) warm pass:    p50=27.596ms p95=29.269ms mean=27.725ms min=26.750ms max=29.269ms (n=10)
8. Separated Memory Breakdown:      1-chart source=27.47MB, 4-chart source=109.86MB, 1-chart ind=12.21MB, 4-chart ind=48.82MB, cacheMeta=0.01MB, rss=576.3MB, lruEntries=240/240
```

*Note:* A prior concurrent run executed in parallel with `bun run test` produced noisier tails (`50k 4a max=60.481ms`, `100k 3 max=396.122ms`, `100k 7a max=866.694ms`); the isolated run above is the primary reference.

#### 100k Cold-Cache Outlier: Measured Evidence vs. Hypothesis
- **Measured:** Untraced runs consistently exhibit a single cold-cache max spike (`402.275 ms` earlier; `413.983 ms` isolated in this pass). In `--trace-gc` reproductions, V8 `Mark-Compact` pauses directly coincided with the outliers:
  - `196.16 ms` `Mark-Compact` during 100k `3. Cache miss & initial compute:` (`max=233.089ms`, `min=35.703ms`).
  - `574.40 ms` `Mark-Compact` during 100k `7a. Multi-chart (4x3) cold pass:` (`max=782.286ms`, `min=194.091ms`).
  - Controlled loop with explicit `global.gc()` between iterations stayed within `32.419–39.975 ms` (vs. `42.739–81.677 ms` without).
- **Hypothesis (for untraced runs):** Major GC (`Mark-Compact`) is strongly consistent with the untraced `402.275 ms` and `413.983 ms` spikes, but because `--trace-gc` was not active on those exact runs, OS scheduling jitter and container CPU throttling cannot be strictly excluded as partial contributors.

---

### 4. Memory Measurement Limitations
- **Measured `heapUsed` deltas (`benchmarks/indicatorCache.bench.ts` lines 241–287):** Captured after `tryGc()` calls in the same process heap where earlier fixtures (`bars`, `barsAlt`, `multiBars`, `warmCache`) remain in scope. Negative GC deltas are clamped via `Math.max(0, ...)`.
- **Theoretical Estimates (*Estimates Only — Not Measured*):** For 100,000 bars at 8 bytes/IEEE-754 element (excluding V8 array headers, boxed objects, hidden classes, and temporaries), the raw payload lower-bound estimate is `~0.76 MiB` per series (`closes`, `ema20`, `rsi14`, and 3× `bb20` ≈ `~4.58 MiB` combined for 1 chart vs. `12.21 MB` measured `heapUsed` delta).
- **Whole-Process RSS:** Reported separately (`111.6–576.3 MB`); RSS includes V8 code space, heap headroom, allocator arenas, C++ bindings, and retained fixtures and must **never** be conflated with cache-retained memory.

---

### 5. Hashing Correctness & Transposition Verification
- `tests/finalAudit.test.ts` (included in the passing 124/124 suite) verifies:
  - Swapping two genuinely distinct chronological bars changes sequence and invalidates the signature (`assert.notEqual`).
  - Swapping two genuinely identical bars preserves sequence and produces an identical signature (`assert.equal`).
  - 19/19 independent field mutations (`o`, `h`, `l`, `c`, `v`, `buyVol`, `sellVol`, `delta`, flags, provenance, `missingBaseBarCount`, `volumeValidationError`) invalidate the signature.
  - Multi-chart cache isolation and LRU cap at `maxEntries = 240`.
- *Known minor code comment debt (non-functional):* `src/engine/perfCache.ts:86` comment states "reordered identical candles always produce a distinct signature"; runtime behavior correctly salts by index `s = (i + 1) * 31`. Left untouched to avoid modifying working code unnecessarily.

---

### 6. Live External API & Stream Probes (Previously Reported — Not Re-Executed in This Review)
Recorded previously at `2026-12-24T10:26:55Z–10:27:42Z`; **not independently re-confirmed during this documentation-only reconciliation pass**:
- **Binance Spot REST:** `https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=2` → HTTP `200`, `274.1 ms`, `2` bars, close `48317.95000000`.
- **Binance USD-M Futures REST:** `https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT&interval=1m&limit=2` → HTTP `200`, `261.1 ms`, `2` bars, close `48301.90`.
- **Local Server Calendar Proxy:** `http://127.0.0.1:3000/api/calendar?start=2026-12-20&end=2026-12-24` → HTTP `200`, `259.4 ms`, `51` events.
- **Gemini API:** `https://generativelanguage.googleapis.com/v1beta/models?key=...` → HTTP `200`, `86.0 ms`, `50` models available.
- **Binance WebSocket Stream Lifecycle (`BinanceWsStreamClient`):** `wss://stream.binance.com:9443/ws/btcusdt@kline_1m` → connected (`Live`), received 3 live kline bars, forced disconnect (`ws.close(3001)`), transitioned to `Reconnecting…`, auto-reconnected (`Reconnected`), fired `onReconnectNeedGapFill`, stopped cleanly (`bars=3`, `reconnected=true`, `gapFill=true`, exit `0`).

---

### 7. Real Browser QA
- **Status:** **`UNVERIFIED`**
- **Exact Limitation:** No browser binaries or browser automation frameworks are installed in this container:
  - `which chromium chromium-browser google-chrome firefox playwright puppeteer` returned none.
  - System scan found no `chrome`, `chromium`, `headless_shell`, or `firefox` binaries.
  - `~/.cache/ms-playwright` contains only an empty daemon directory (`default.err`, 0 bytes).
  - `package.json` and `tests/` contain no `playwright`, `puppeteer`, `cypress`, or `selenium` dependencies.
- **Governance:** Unit tests, live API probes, and the passing production build (`vite build`) are **not** substituted for real browser QA. Initial rendering, canvas candle visibility, pan/zoom/timeframe interaction, indicator UI updates, multi-chart resizing, module navigation, modal/drawer behavior, client persistence, browser console/network errors, and responsive layouts remain unverified in a real browser.

---

### 8. Remaining Known Issues & Final Release Verdict
1. **Unverified:** Real-browser interactive & visual QA across desktop and narrow viewports.
2. **Unverified (Sandbox Limitation):** Local report updates in `/app/applet/docs/FINAL_RELEASE_VERIFICATION_REPORT.md` could not be committed/pushed from this non-git container; remote `main` at inspection time is `b54e74af8d369046c28292056dec230887cede4a` (CI run `#51566012783`: `success`).
3. **Non-Blocking Debt:** 450 Biome warnings / 59 infos (0 errors); imprecise comment at `src/engine/perfCache.ts:86`; `bench:cache` is manual-only and un-scoped heap fixtures inflate step-8 measurements / trigger `Mark-Compact` pauses during tight 100k cold loops.

**Final Release Verdict: `PARTIALLY VERIFIED`**
