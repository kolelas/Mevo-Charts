# MEVO Charts — Batch 4.5 Progress

## Current Status

| Sub-Batch | Scope | Status |
|---|---|---|
| **Batch 4.5A** | Deterministic Structured Chart Evidence Snapshot (**4.5A.1** integrity hardening + **4.5A.2** HTF provenance, freshness identity & provider verification + **4.5A.3** trusted market-data provenance & volume verification + **4.5A.4** WebSocket provenance trust gap closure + **4.5A.5** complete WebSocket series & contract identity enforcement + **4.5A.6** active & HTF contract identity verification) | **Pending acceptance (awaiting next source-level review)** |
| Batch 4.5B | Claim-to-Evidence Verification | Not started (pending next instruction) |
| Batch 4.5C | Specialist Evidence Coordination | Not started (pending next instruction) |
| Batch 4.5D | Stale Evidence & Chart-Change Protection | Not started (pending next instruction) |
| Batch 4.5E | Conversational Grounding (without internal metadata) | Not started (pending next instruction) |

---

## Repository Baseline & Git Status

- **Starting remote GitHub HEAD (`main`) for Batch 4.5A.6:** `df25b15e41ed1d699332bf6f6d3c0738e1aff925` (Batch 4.5A.5; GitHub Actions CI run `https://github.com/kolelas/Mevo-Charts/actions/runs/52835842231`, success, 530 passed / 0 failed)
- **Prior audited baselines:** `fac2316cb53da9906e93bdb921f2423dd4b790e2` (Batch 4.5A.4; CI run `52834654691`), `5014e309a6689fed82f87c806989ffbc6609d8c1` (Batch 4.5A.3), `729a811cb85a2d70cc4812eeaa4e1e1dd4109bbb` (Batch 4.5A.2)
- **Batch 4.5A.6 commit SHA / CI run URL:** Not created inside this container because `/app/applet` contains no `.git` directory. Changes for Batch 4.5A.6 must be committed (`fix(ai): enforce active and htf contract identity`) and pushed to `main` from an environment with the GitHub repository checkout; CI run URL will be available only after that push.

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

#### Batch 4.5A.4 — Close the WebSocket Provenance Trust Gap (`fac2316cb53da9906e93bdb921f2423dd4b790e2`)
1. Removed caller-controlled `fromTrustedWsClient` option from `applyLiveBarUpdate()` (`src/engine/binanceWs.ts`) and `src/engine/marketData.ts`.
2. Added module-private `TRUSTED_WS_BAR_ORIGINS` (`WeakMap`) keyed to exact validated Binance `wss://` streams and live bar SHA-256 digest in `BinanceWsStreamClient`.
3. Enforced fail-closed WebSocket lineage preservation in `applyLiveBarUpdate()` while preserving chart display on unverified/empty updates.

#### Batch 4.5A.5 — Enforce Complete WebSocket Series Identity (`df25b15e41ed1d699332bf6f6d3c0738e1aff925`)
1. **Immutable series & contract identity in provenance (`src/engine/marketDataProvenance.ts`):**
   - Bumped `PROVENANCE_RECORD_VERSION` to `'4.5a.5'` and added `pair`, `seriesType` (`'kline' | 'continuous'`), and `contractType` (`'PERPETUAL' | 'CURRENT_QUARTER' | 'NEXT_QUARTER' | null`) to `TrustedSeriesProvenanceRecord`.
   - Enforced bar-level, parameter-level, and `previousParents` equality for `seriesType`, `contractType`, and `pair` in `inspectDirectBinanceBars()`, `recordBinanceDirectSeriesProvenance()`, `recordResampledSeriesProvenance()`, and `resolveTrustedSeriesProvenance()`. Mixed, invalid `spot` continuous, or `kline` with non-null `contractType` fail closed as unverified (`mixed_unverified`).
2. **Exact effective series identity across REST, archive, and WebSocket (`src/engine/binanceAdapters.ts`, `src/engine/binanceWs.ts`, `src/engine/marketData.ts`):**
   - Added `BaseBinanceAdapter.resolveEffectiveSeriesIdentity()` and aligned `MarketDataAdapter` (`ensureSeriesLoaded()`, `loadMoreHistory()`, `ensureWsSubscribed()`) so `continuous` applies only on `usdm`/`coinm` with valid `pair` and `contractType`; regular `kline` streams normalize bars with `seriesType: 'kline'` and `contractType: undefined` even when UI state passes default `contractType: 'PERPETUAL'`.
   - Updated `BinanceWsStreamClient` and `parseExpectedBinanceStream()` / `isTrustedWsMessageForStream()` / `resolveVerifiedWsBarOrigin()` to require matching `ct` (`PERPETUAL` / `CURRENT_QUARTER` / `NEXT_QUARTER`) on `continuous_kline` streams and matching bar-level `seriesType` and `contractType`.
   - Updated `applyLiveBarUpdate()` to require exact match across `marketType`, `timeframe`, `seriesType`, `contractType`, and `symbol` (plus `wsOrigin.pair === recPair` for `continuous` and `wsOrigin.pair === null && wsOrigin.symbol === recSymbol` for `kline`) before preserving direct or derived (`1d -> 2d`) provenance. Chart display updates continue normally when mismatched.
3. **Chart evidence snapshot binding (`src/engine/ai/chartEvidenceSnapshot.ts`):**
   - Bumped `CHART_EVIDENCE_SCHEMA_VERSION` to `'4.5a.5'`, added `seriesType` and `contractType` to `SeriesProvenanceEvidence` (hashed into `snapshotId`), and required `resolveActiveSeriesProvenance()` to verify effective chart `seriesType` and `contractType` match the registered provenance record.

#### Batch 4.5A.6 — Complete Active & HTF Contract Identity Verification (this pass, on baseline `df25b15e41ed1d699332bf6f6d3c0738e1aff925`)
1. **Canonical effective active-chart identity (`src/engine/ai/chartEvidenceSnapshot.ts`):**
   - Bumped `CHART_EVIDENCE_SCHEMA_VERSION` to `'4.5a.6'` and introduced `resolveEffectiveChartIdentity(chart, meta)` as the single source of truth used identically by `ChartIdentityEvidence`, `resolveActiveSeriesProvenance()`, `resolveVolumeSemantics()`, and `verifyHigherTimeframeInput()`.
   - Ordinary `kline` series always resolve to `{ seriesType: 'kline', pair: null, contractType: null }` (ignoring UI display `pair` such as `'BTC/USDT'` and UI default `contractType: 'PERPETUAL'`), while rejecting conflicting `chart.seriesType === 'kline' && meta.seriesType === 'continuous'`.
   - Continuous series normalize `chart.pair` via `normalizeProvenanceSymbol` without silently falling back to `chart.symbol`, validate `contractType` against `PERPETUAL | CURRENT_QUARTER | NEXT_QUARTER`, and fail closed on `spot` or conflicting `meta.contractType`.
   - Added `pair` to `SeriesProvenanceEvidence` and `pair`, `seriesType`, and `contractType` to `HigherTimeframeConfluenceEvidence` (folded into canonical SHA-256 `snapshotId`).
2. **Active & HTF provenance contract enforcement (`src/engine/ai/chartEvidenceSnapshot.ts`, `src/engine/marketDataProvenance.ts`):**
   - Hardened `resolveActiveSeriesProvenance()` to verify `seriesType`, normalized `pair` (required non-null match on `continuous`, required `null` on `kline`), and `contractType` (never skipping null `contractType` on `continuous`, required `null` on `kline`).
   - Hardened `verifyHigherTimeframeInput()` to verify HTF `htfRec.seriesType`, `htfRec.pair`, `htfRec.contractType`, and completed HTF bar-level metadata against active effective chart identity (preserving derived `resamplingRelation` parent verification).
   - Bumped `PROVENANCE_RECORD_VERSION` to `'4.5a.6'` in `src/engine/marketDataProvenance.ts`, removed silent `symbol` fallback when `pair` is missing on `continuous` in `recordBinanceDirectSeriesProvenance()`, and required all 8 parent identity fields (`providerId`, `symbol`, `pair`, `marketType`, `timeframe`, `seriesType`, `contractType`, `seriesDigest`) to match in `DERIVED_PARENT_ARRAY_REFS` verification.

### Provider Verification Status Matrix

| Provider / Source | Provenance Status | Volume Unit Verification |
|---|---|---|
| Registered Binance Spot (`BINANCE-SPOT` / `Binance Spot Public Market Data`) | **Verified** (`kline`, direct `archive`/`rest`, `hybrid` with validated internal WS bars, & valid `derived`) | **Verified** (`base_asset`, `binance_spot_spec`) |
| Registered Binance USD-M (`BINANCE-USDM` / `Binance USDⓈ-M Futures Public Data`) | **Verified** (`kline` or `continuous` with exact matching `contractType`/`pair`, direct/hybrid/derived) | **Verified** (`base_asset`, `binance_usdm_spec`) |
| Registered Binance COIN-M (`BINANCE-COINM` / `Binance COIN-M Futures Public Data`) | **Verified** (`kline` or `continuous` with exact matching `contractType`/`pair`, direct/hybrid/derived) | **Verified** (`contracts`, `binance_coinm_spec`) |
| WebSocket-only empty series or cross-series/cross-contract mismatch | **Unverified** | **Unverified** |
| Multi-asset backend feed (`fetchMultiAssetBars` — broker/mevo/demo) | **Unverified** | **Unverified** (ignores `evidenceEligible: true` & plain `volumeUnit`) |
| Imported CSV / JSON (`importCsvOrJson`) | **Unverified** (`imported_csv`) | **Unverified** |
| Synthetic demo (`generateSyntheticBars`) | **Unverified** (`synthetic_demo`) | **Unverified** |
| Unregistered / copied / mutated / forged-WS / unknown providers | **Unverified** | **Unverified** |

---

## Gemini Authentication Compatibility Status (Preserved)

The AI Studio-managed Gemini authentication compatibility layer (`server/geminiAuth.ts`, `server/aiModels.ts`, `server/aiChatHandler.ts`, `server.ts`, `.env.example`, and `tests/geminiAuthAndRouting.test.ts`) was not modified. Passing local/mocked tests confirms credential resolution, redaction, routing priorities (`gemini-4-hydrogen`, `gemini-helium`, `gemini-flash-latest`), failover, and error diagnostics, **not** live Google AI Studio Gemini connectivity. Live `GEMINI_API_KEY` / `GOOGLE_API_KEY` provisioning remains unresolved / unverified in this preview container.

---

## Verification Results (Batch 4.5A.6)

- **Targeted evidence & WebSocket provenance tests (`npx tsx --test tests/batch45AChartEvidence.test.ts`):** **63 / 63 passed** (15 suites, 0 failures, 0 cancelled, 0 skipped)
- **Binance pipeline tests (`npx tsx --test tests/binancePipeline.test.ts`):** **5 / 5 passed** (0 failures, 0 cancelled, 0 skipped)
- **Gemini auth & routing tests (`npx tsx --test tests/geminiAuthAndRouting.test.ts`):** **11 / 11 passed** (1 suite, 0 failures, 0 cancelled, 0 skipped)
- **Full test suite (`npm test`):** **540 / 540 passed** (144 suites, 0 failures, 0 cancelled, 0 skipped)
- **TypeScript (`npm run typecheck`):** 0 errors (exit code 0)
- **Biome lint (`lint_applet`):** 0 errors, **673 warnings** (exact match to 673 baseline), **65 infos** across 284 files
- **Production build (`npm run build` & `compile_applet`):** Succeeded (`vite build` in 1.74s; `compile_applet` succeeded)
- **Live Gemini runtime verification:** **Not performed / blocked** (no `GEMINI_API_KEY` or `GOOGLE_API_KEY` injected into the running preview container).

---

## Files Changed in Batch 4.5A.6

- `src/engine/ai/chartEvidenceSnapshot.ts` — Bumped `CHART_EVIDENCE_SCHEMA_VERSION` to `'4.5a.6'`; introduced canonical `resolveEffectiveChartIdentity()`; exposed `pair` on `SeriesProvenanceEvidence` and `pair`/`seriesType`/`contractType` on `HigherTimeframeConfluenceEvidence`; enforced full active and HTF contract/pair/series verification and null-contractType fail-closed handling.
- `src/engine/marketDataProvenance.ts` — Bumped `PROVENANCE_RECORD_VERSION` to `'4.5a.6'`; removed silent `symbol` fallback for missing `pair` on continuous provenance recording; required all 8 parent identity fields (including `pair`, `seriesType`, `contractType`) to match in `DERIVED_PARENT_ARRAY_REFS` verification.
- `tests/batch45AChartEvidence.test.ts` — Added the 9-test (10 sub-case) `Batch 4.5A.6 — Canonical active & HTF contract identity verification` suite covering active & HTF contract mismatches, `kline` vs `continuous`, `pair` normalization/missing-pair rejection, null `contractType`, derived `1d -> 2d` continuous HTF validation & parent mutation rejection, and independent CVD/OHLCV gating.
- `BATCH_4_5_PROGRESS.md` — Recorded Batch 4.5A.5 baseline (`df25b15e41ed1d699332bf6f6d3c0738e1aff925` / CI run `52835842231`), Batch 4.5A.6 contract identity implementation and verification totals, honest `.git` absence disclosure, and preserved Pending acceptance status.

### Strictly Preserved

- Zero UI, theme, CSS, layout, typography, border, spacing, `src/index.css`, `src/App.tsx`, `src/components/MevoAiDrawer.tsx`, or `src/engine/chartRenderer.ts` changes.
- Zero changes to Gemini model routing/credential resolution, Hydrogen/Helium/Flash Latest fallback configuration, approval lifecycle, HMAC grants, replay prevention, cancellation, or conversation isolation.
- Batch 4.5B, 4.5C, 4.5D, and 4.5E have **not** been started.
