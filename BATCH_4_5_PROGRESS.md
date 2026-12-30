# MEVO Charts — Batch 4.5 Progress

## Current Status

| Sub-Batch | Scope | Status |
|---|---|---|
| **Batch 4.5A** | Deterministic Structured Chart Evidence Snapshot (**4.5A.1** integrity hardening + **4.5A.2** HTF provenance, freshness identity & provider verification + **4.5A.3** trusted market-data provenance & volume verification + **4.5A.4** WebSocket provenance trust gap closure) | **Pending acceptance (awaiting next source-level review)** |
| Batch 4.5B | Claim-to-Evidence Verification | Not started (pending next instruction) |
| Batch 4.5C | Specialist Evidence Coordination | Not started (pending next instruction) |
| Batch 4.5D | Stale Evidence & Chart-Change Protection | Not started (pending next instruction) |
| Batch 4.5E | Conversational Grounding (without internal metadata) | Not started (pending next instruction) |

---

## Repository Baseline & Git Status

- **Starting remote GitHub HEAD (`main`) for Batch 4.5A.4:** `5014e309a6689fed82f87c806989ffbc6609d8c1` (Batch 4.5A.3)
- **Prior Batch 4.5A.2 baseline HEAD:** `729a811cb85a2d70cc4812eeaa4e1e1dd4109bbb`
- **New commit SHA / CI run URL:** Not created inside this container because `/app/applet` contains no `.git` directory. Changes for Batch 4.5A.4 must be committed (`fix(ai): close websocket provenance trust gap`) and pushed to `main` from an environment with the GitHub repository checkout; CI run URL will be available only after that push.

---

## Sub-Batch History

#### Batch 4.5A — Initial Snapshot Engine
- Added deterministic structured chart evidence snapshot module (`src/engine/ai/chartEvidenceSnapshot.ts`) and 10 initial regression tests (`tests/batch45AChartEvidence.test.ts`).

#### Batch 4.5A.1 — Integrity Hardening
1. Completed-bar isolation for confirmed structure, swings, BOS/CHoCH, FVGs, order blocks, zones, volume profile, CVD, and indicators (`formingBarValue` exposed separately).
2. Structured `HigherTimeframeEvidenceInput` validation.
3. Canonical recursive JSON serialization + synchronous FIPS 180-4 SHA-256 (`sha256Hex`) snapshot fingerprinting and diffing.
4. Conservative volume unit and provenance fallback hierarchy.

#### Batch 4.5A.2 — HTF Provenance, Freshness Identity & Provider Verification (`729a811cb85a2d70cc4812eeaa4e1e1dd4109bbb`)
1. Strict HTF direct source-layer filtering (`archive`, `rest`, `ws`), CSV/imported and synthetic rejection.
2. Deterministic `freshnessBand` and `freshnessReference` hashed into `snapshotId` and tracked via `'freshness'` diff dimension.
3. Exact Binance exchange + provider + `marketType` pair verification (including Unicode normalization for `Binance USDⓈ-M Futures Public Data`).

#### Batch 4.5A.3 — Trusted Market-Data Provenance & Volume Evidence Verification (`5014e309a6689fed82f87c806989ffbc6609d8c1`)
1. Added module-private `WeakMap` trusted series provenance registry (`src/engine/marketDataProvenance.ts`) with deeply frozen SHA-256 content-digested records and live revalidation on read.
2. Wired direct and resampled provenance through `src/engine/binanceAdapters.ts`, `src/engine/marketData.ts`, and `src/engine/multiAssetAdapter.ts`.
3. Linked resampled series to exact registered parent base arrays (`DERIVED_PARENT_ARRAY_REFS`), deprecated caller-supplied `resamplingOrigin`, and bound volume verification strictly to registered Binance specs (keeping multi-asset `evidenceEligible: true`, arbitrary `AdapterMeta.volumeUnit`, and bar `volumeClass` unverified).

#### Batch 4.5A.4 — Close the WebSocket Provenance Trust Gap (this pass, on baseline `5014e309a6689fed82f87c806989ffbc6609d8c1`)
1. **Removed caller-controlled WebSocket trust:**
   - Removed `fromTrustedWsClient` from the public `applyLiveBarUpdate()` options in `src/engine/binanceWs.ts` and removed its callsite in `src/engine/marketData.ts`.
   - No replacement boolean, string, object, or metadata flag was introduced.
2. **Identity-based WebSocket origin tracking (`src/engine/binanceWs.ts`):**
   - Added module-private, non-exported `TRUSTED_WS_BAR_ORIGINS` (`WeakMap<Bar, VerifiedWsBarOrigin>`) storing exact validated stream identity (`marketType`, `symbol`, `pair`, `timeframe`, `seriesType`, `contractType`, `streamHost`) plus the bar's SHA-256 digest (`computeBarsSeriesDigest([bar])`) at parse time.
   - Marked bars strictly inside `BinanceWsStreamClient`'s `ws.onmessage` path only after validating: canonical Binance `wss://` host/port (`stream.binance.com`, `fstream.binance.com`, `dstream.binance.com`), stream path (`/ws/<stream>` or `/stream?streams=<stream>`), optional envelope `stream` match, event type (`kline` / `continuous_kline`), finite timestamps (`T >= t`), boolean `x`, interval normalization (`1m` vs `1M`/`1mo`), and matching symbol/pair/contractType.
3. **Fail-closed `applyLiveBarUpdate()` behavior:**
   - WebSocket updates never establish verified provenance for an empty/unregistered base series (display continues normally; provenance remains unverified until REST/archive establishes the base series).
   - Verified lineage is preserved only when the existing base array is registered/valid/verified and the incoming bar is the exact unmutated object in `TRUSTED_WS_BAR_ORIGINS` matching `marketType`, `timeframe`, and `symbol` (and matching caller `opts.symbol` if supplied).
   - Any fabricated, cloned, mutated, mismatched, imported, synthetic, or untrusted-host bar updates chart display normally but is **not** registered as verified provenance.
   - Verified resampled lineage (`1d -> 2d`) continues to survive genuine trusted WebSocket updates and invalidates immediately if either parent or derived array is mutated.
   - CVD and taker-volume verification remain independently gated from OHLCV volume verification.

### Provider Verification Status Matrix

| Provider / Source | Provenance Status | Volume Unit Verification |
|---|---|---|
| Registered Binance Spot (`BINANCE-SPOT` / `Binance Spot Public Market Data`) | **Verified** (direct `archive`/`rest`, `hybrid` with validated internal WS bars, & valid `derived`) | **Verified** (`base_asset`, `binance_spot_spec`) |
| Registered Binance USD-M (`BINANCE-USDM` / `Binance USDⓈ-M Futures Public Data`) | **Verified** (direct `archive`/`rest`, `hybrid` with validated internal WS bars, & valid `derived`) | **Verified** (`base_asset`, `binance_usdm_spec`) |
| Registered Binance COIN-M (`BINANCE-COINM` / `Binance COIN-M Futures Public Data`) | **Verified** (direct `archive`/`rest`, `hybrid` with validated internal WS bars, & valid `derived`) | **Verified** (`contracts`, `binance_coinm_spec`) |
| WebSocket-only empty series (no REST/archive base) | **Unverified** | **Unverified** |
| Multi-asset backend feed (`fetchMultiAssetBars` — broker/mevo/demo) | **Unverified** | **Unverified** (ignores `evidenceEligible: true` & plain `volumeUnit`) |
| Imported CSV / JSON (`importCsvOrJson`) | **Unverified** (`imported_csv`) | **Unverified** |
| Synthetic demo (`generateSyntheticBars`) | **Unverified** (`synthetic_demo`) | **Unverified** |
| Unregistered / copied / mutated / forged-WS / unknown providers | **Unverified** | **Unverified** |

---

## Gemini Authentication Compatibility Status (Preserved)

The AI Studio-managed Gemini authentication compatibility layer (`server/geminiAuth.ts`, `server/aiModels.ts`, `server/aiChatHandler.ts`, `server.ts`, `.env.example`, and `tests/geminiAuthAndRouting.test.ts`) was not modified. Passing local/mocked tests confirms credential resolution, redaction, routing priorities (`gemini-4-hydrogen`, `gemini-helium`, `gemini-flash-latest`), failover, and error diagnostics, **not** live Google AI Studio Gemini connectivity. Live `GEMINI_API_KEY` / `GOOGLE_API_KEY` provisioning remains unresolved / unverified in this preview container.

---

## Verification Results (Batch 4.5A.4)

- **Targeted evidence & WebSocket provenance tests (`npx tsx --test tests/batch45AChartEvidence.test.ts`):** **45 / 45 passed** (13 suites, 0 failures, 0 cancelled, 0 skipped)
- **Binance pipeline tests (`npx tsx --test tests/binancePipeline.test.ts`):** **5 / 5 passed** (0 failures, 0 cancelled, 0 skipped)
- **Full test suite (`npm test`):** **522 / 522 passed** (142 suites, 0 failures, 0 cancelled, 0 skipped)
- **TypeScript (`npm run typecheck`):** 0 errors (exit code 0)
- **Biome lint (`lint_applet`):** 0 errors, **673 warnings** (exact match to 673 baseline), **65 infos** across 284 files
- **Production build (`npm run build`):** Succeeded (`vite build` in 5.01s)
- **Live Gemini runtime verification:** **Not performed / blocked** (no `GEMINI_API_KEY` or `GOOGLE_API_KEY` injected into the running preview container).

---

## Files Changed in Batch 4.5A.4

- `src/engine/binanceWs.ts` — Removed `fromTrustedWsClient`; added module-private `TRUSTED_WS_BAR_ORIGINS` (`WeakMap` + live bar SHA-256 digest), strict Binance WebSocket stream URL/envelope/symbol/market/timeframe validation (`1m` vs `1M`/`1mo` safe), and fail-closed lineage handling in `applyLiveBarUpdate()`.
- `src/engine/marketData.ts` — Removed `fromTrustedWsClient: true` from `ensureWsSubscribed()`'s `applyLiveBarUpdate()` call.
- `src/engine/marketDataProvenance.ts` — Updated doc comment on `recordResampledSeriesProvenance()` to reflect internal WebSocket bar origin validation.
- `tests/batch45AChartEvidence.test.ts` — Added deterministic mocked-WebSocket helper (`emitMockBinanceWsBar`), updated legacy direct-`normalizeWsKline` provenance tests to deliver through `BinanceWsStreamClient` (and updated `A9-A10` for fail-closed unregistered mixed-bar behavior), and added the 6-test `Batch 4.5A.4 — WebSocket provenance trust boundary` suite covering all 9 required regression cases.
- `BATCH_4_5_PROGRESS.md` — Updated starting HEAD to `5014e309a6689fed82f87c806989ffbc6609d8c1`, removed stale `729a811` HEAD claims, documented the WebSocket provenance fix, exact verification results, and kept Batch 4.5A pending acceptance and Batch 4.5B–4.5E not started.

### Strictly Preserved

- Zero UI, theme, CSS, layout, typography, border, spacing, `src/index.css`, `src/App.tsx`, `src/components/MevoAiDrawer.tsx`, or `src/engine/chartRenderer.ts` changes.
- Zero changes to Gemini model routing/credential resolution, Hydrogen/Helium/Flash Latest fallback configuration, approval lifecycle, HMAC grants, replay prevention, cancellation, or conversation isolation.
- Batch 4.5B, 4.5C, 4.5D, and 4.5E have **not** been started.
