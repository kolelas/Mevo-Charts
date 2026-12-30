# MEVO Charts — Batch 4.5 Progress

## Current Status

| Sub-Batch | Scope | Status |
|---|---|---|
| **Batch 4.5A** | Deterministic Structured Chart Evidence Snapshot (**4.5A.1** integrity hardening + **4.5A.2** HTF provenance, freshness identity & provider verification + **4.5A.3** trusted market-data provenance & volume evidence verification) | **Correction complete — pending review & acceptance** |
| Batch 4.5B | Claim-to-Evidence Verification | Not started (pending next instruction) |
| Batch 4.5C | Specialist Evidence Coordination | Not started (pending next instruction) |
| Batch 4.5D | Stale Evidence & Chart-Change Protection | Not started (pending next instruction) |
| Batch 4.5E | Conversational Grounding (without internal metadata) | Not started (pending next instruction) |

---

## Repository Baseline & Git Status

- **Latest verified remote GitHub HEAD (`main`):** `729a811cb85a2d70cc4812eeaa4e1e1dd4109bbb` (Batch 4.5A.2)
- **Local workspace `.git` metadata:** Absent in this container (`/app/applet` has no `.git` directory). Local `git commit` (`fix(ai): bind chart evidence to trusted market data provenance`) and `git push` to `main` cannot be performed from inside this container. Remote GitHub history (`729a811cb85a2d70cc4812eeaa4e1e1dd4109bbb`) exists externally on GitHub; no new local commit SHA was created here.

---

## Sub-Batch History

#### Batch 4.5A — Initial Snapshot Engine
- Added deterministic structured chart evidence snapshot module (`src/engine/ai/chartEvidenceSnapshot.ts`) and 10 initial regression tests (`tests/batch45AChartEvidence.test.ts`).

#### Batch 4.5A.1 — Integrity Hardening
1. **Forming candle isolation:** Separated `completedBars` from forming/incomplete candles for confirmed structure, swings, BOS/CHoCH, FVGs, order blocks, zones, volume profile, CVD, and completed-bar indicator values; exposed `formingBarValue` separately.
2. **Strict higher-timeframe verification:** Replaced permissive bare-array checks with structured `HigherTimeframeEvidenceInput` validation.
3. **Complete canonical SHA-256 fingerprinting & comparison:** Replaced 32-bit FNV-1a with recursive canonical JSON serialization hashed via synchronous FIPS 180-4 SHA-256 (`sha256Hex`) across all material fields.
4. **Conservative volume units & provenance:** Enforced strict hierarchy from unavailable / synthetic / imported / forex disclosures through provider verification and conservative unverified fallback.

#### Batch 4.5A.2 — HTF Provenance, Freshness Identity & Provider Verification (on remote HEAD `729a811cb85a2d70cc4812eeaa4e1e1dd4109bbb`)
1. Strict HTF source-layer filtering (`archive`, `rest`, `ws`), CSV/imported and synthetic rejection, and initial resampling checks.
2. Deterministic `freshnessBand` and `freshnessReference` included in canonical `snapshotId` and `'freshness'` diff dimension.
3. Exact Binance exchange + provider + `marketType` pair verification (with Unicode normalization for `Binance USDⓈ-M Futures Public Data`).

#### Batch 4.5A.3 — Trusted Market-Data Provenance & Volume Evidence Verification (this pass)
1. **Internal trusted series provenance registry (`src/engine/marketDataProvenance.ts`):**
   - Module-private `WeakMap` (`SERIES_PROVENANCE_REGISTRY`) linking exact bar-array identities produced by internal market-data adapters to deeply frozen, SHA-256 content-digested provenance records (`PROVENANCE_RECORD_VERSION = '4.5a.3'`).
   - Acyclic module importing only `src/types/mevo.ts` and `src/engine/timeframes.ts`.
   - `resolveTrustedSeriesProvenance()` recomputes the live SHA-256 digest of the series array on every read and fails closed if unregistered, shallow-copied, or mutated in place.
   - No public user-facing attestation API exists for arbitrary caller objects.
2. **Pipeline wiring across adapters, live updates, multi-asset, CSV, and synthetic generators:**
   - `src/engine/binanceAdapters.ts`: registers direct and resampled series in `loadBars()` and `loadMoreHistory()` (propagating `previousParents` to catch mixed or unverified ancestry).
   - `src/engine/binanceWs.ts`: `applyLiveBarUpdate()` propagates/invalidates provenance from registered parents (or registers first live tick when `fromTrustedWsClient && opts.symbol && liveBar.sourceLayer === 'ws'`) and registers derived display bars when `targetTf !== baseTf`.
   - `src/engine/multiAssetAdapter.ts`: registers fetched multi-asset arrays via `recordMultiAssetSeriesProvenance()` as `unverified` (`verifiedVolumeSemantics: null`), never trusting `evidenceEligible: true` or plain `volumeUnit` strings.
   - `src/engine/marketData.ts`: wires provenance registration across `getBars()` (CSV copy), `ensureSeriesLoaded()`, `loadMoreHistory()`, `ensureWsSubscribed()` (`onBar` & `onReconnectNeedGapFill`), all 4 `importCsvOrJson()` return paths, and `generateSyntheticBars()`.
3. **Resampling lineage tied to actual parent base series:**
   - `recordResampledSeriesProvenance()` requires a valid, verified, non-imported, non-synthetic parent array already in the registry, matching `baseTimeframe`, strict `TF_MS[targetTf] > TF_MS[baseTf]`, and stores `parentSeriesDigest`, `resamplingRelation`, and a private `DERIVED_PARENT_ARRAY_REFS` link so in-place mutation of either the parent array or derived array invalidates lineage.
   - Caller-supplied `HigherTimeframeEvidenceInput.resamplingOrigin` is marked deprecated and can never independently establish trust.
4. **Volume metadata verification & snapshot identity:**
   - `chartEvidenceSnapshot.ts` (`CHART_EVIDENCE_SCHEMA_VERSION = '4.5a.3'`) reuses `sha256Hex`, `canonicalizeJson`, `computeBarsSeriesDigest`, `BINANCE_PROVIDER_SPECS`, and `resolveTrustedSeriesProvenance` from `marketDataProvenance.ts`.
   - Added `SeriesProvenanceEvidence` on `marketData.provenance` and lineage fields (`providerId`, `sourceTier`, `lineageKind`, `parentSeriesDigest`, `baseTimeframe`) on `higherTimeframeConfluence` — all hashed into canonical `snapshotId` and excluded from raw prompt leakage in `formatChartEvidenceForPrompt()`.
   - CVD verification remains independently gated; verified OHLCV volume never implies verified taker delta or CVD.

### Provider Verification Status Matrix

| Provider / Source | Provenance Status | Volume Unit Verification |
|---|---|---|
| Registered Binance Spot (`BINANCE-SPOT` / `Binance Spot Public Market Data`) | **Verified** (direct `archive`/`rest`/`ws`/`hybrid` & valid `derived`) | **Verified** (`base_asset`, `binance_spot_spec`) |
| Registered Binance USD-M (`BINANCE-USDM` / `Binance USDⓈ-M Futures Public Data`) | **Verified** (direct `archive`/`rest`/`ws`/`hybrid` & valid `derived`) | **Verified** (`base_asset`, `binance_usdm_spec`) |
| Registered Binance COIN-M (`BINANCE-COINM` / `Binance COIN-M Futures Public Data`) | **Verified** (direct `archive`/`rest`/`ws`/`hybrid` & valid `derived`) | **Verified** (`contracts`, `binance_coinm_spec`) |
| Multi-asset backend feed (`fetchMultiAssetBars` — broker/mevo/demo) | **Unverified** | **Unverified** (ignores `evidenceEligible: true` & plain `volumeUnit`) |
| Imported CSV / JSON (`importCsvOrJson`) | **Unverified** (`imported_csv`) | **Unverified** |
| Synthetic demo (`generateSyntheticBars`) | **Unverified** (`synthetic_demo`) | **Unverified** |
| Unregistered / copied / mutated / unknown providers | **Unverified** (`unregistered` or invalid digest) | **Unverified** (ignores arbitrary `AdapterMeta.volumeUnit` & bar `volumeClass`) |

---

## Gemini Authentication Compatibility Status (Preserved)

The repository retains the AI Studio-managed Gemini authentication compatibility layer untouched:

- `server/geminiAuth.ts`, `server/aiModels.ts`, `server/aiChatHandler.ts`, `server.ts`, `.env.example`, and `tests/geminiAuthAndRouting.test.ts` (11/11 passing locally).
- **Important distinction — local/mocked tests vs. live runtime:** Passing local/mocked tests confirms credential resolution, redaction, routing priorities (`gemini-4-hydrogen`, `gemini-helium`, `gemini-flash-latest`), failover, and error diagnostics, **not** live Google AI Studio Gemini connectivity. Live `GEMINI_API_KEY` / `GOOGLE_API_KEY` provisioning remains unresolved / unverified in this preview container.

---

## Verification Results (Batch 4.5A.3)

- **Targeted evidence tests (`npx tsx --test tests/batch45AChartEvidence.test.ts`):** **39 / 39 passed** (12 suites, 0 failures, 0 cancelled, 0 skipped)
- **Gemini auth & routing tests (`npx tsx --test tests/geminiAuthAndRouting.test.ts`):** **11 / 11 passed** (1 suite, 0 failures, 0 cancelled, 0 skipped)
- **Full test suite (`npm test`):** **516 / 516 passed** (141 suites, 0 failures, 0 cancelled, 0 skipped)
- **TypeScript (`npm run typecheck`):** 0 errors (exit code 0)
- **Biome lint (`lint_applet`):** 0 errors, **673 warnings** (exact match to 673 baseline), **65 infos** across 284 files
- **Production build (`npm run build` / `compile_applet`):** Succeeded (`vite build` in 1.50s)
- **Live Gemini runtime verification:** **Not performed / blocked** (no `GEMINI_API_KEY` or `GOOGLE_API_KEY` injected into the running preview container).

---

## Files Changed in Batch 4.5A.3

- `src/engine/marketDataProvenance.ts` *(new)* — Module-private `WeakMap` trusted series provenance registry with SHA-256 live digest verification, parent-series linkage for resampled data, and immutable frozen records.
- `src/engine/binanceAdapters.ts` — Registered direct and resampled Binance series in `loadBars()` and `loadMoreHistory()`.
- `src/engine/binanceWs.ts` — Propagated/invalidated provenance and derived lineage inside `applyLiveBarUpdate()`.
- `src/engine/multiAssetAdapter.ts` — Registered multi-asset series as unverified volume provenance.
- `src/engine/marketData.ts` — Wired provenance registration through `getBars()`, `ensureSeriesLoaded()`, `loadMoreHistory()`, `ensureWsSubscribed()`, `importCsvOrJson()`, and `generateSyntheticBars()`.
- `src/engine/ai/chartEvidenceSnapshot.ts` — Bound active/HTF provenance and volume verification to the trusted registry, reused shared SHA-256 helpers, deprecated caller `resamplingOrigin`, bumped schema version to `'4.5a.3'`, and removed duplicate `type` modifier inside `import type` (TS2206).
- `tests/batch45AChartEvidence.test.ts` — Updated legacy pre-4.5A.3 assertions (aligned `1d->2d` test fixture to exact 2-day epoch boundary) and added dedicated Batch 4.5A.3 suites A, B, C, and D (39 total tests).
- `BATCH_4_5_PROGRESS.md` — Corrected remote baseline HEAD to `729a811cb85a2d70cc4812eeaa4e1e1dd4109bbb`, recorded Batch 4.5A.3 details, provider verification matrix, exact verification counts, missing `.git` disclosure, and Batch 4.5B status.

### Strictly Preserved

- Zero UI, theme, CSS, layout, typography, border, spacing, `src/index.css`, `src/App.tsx`, `src/components/MevoAiDrawer.tsx`, or `src/engine/chartRenderer.ts` changes.
- Zero changes to `server/geminiAuth.ts`, `server.ts`, `server/aiModels.ts`, `server/aiChatHandler.ts`, `tests/geminiAuthAndRouting.test.ts`, Gemini model configuration, Batch 4.4A/4.4B architecture, approval lifecycle, HMAC verification, or replay protection.

---

## Known Limitations

- **No local `.git` directory:** Local `git commit` (`fix(ai): bind chart evidence to trusted market data provenance`) and `git push` to `main` cannot be run inside this container; latest verified remote GitHub HEAD remains `729a811cb85a2d70cc4812eeaa4e1e1dd4109bbb` until committed/pushed externally.
- **Unresolved live credential provisioning:** Local/mocked Gemini auth tests pass (11/11), but live Google AI Studio credential injection is not yet verified in the preview runtime.
- **Scope boundary:** `chartEvidenceSnapshot.ts` remains intentionally standalone until Batch 4.5B–4.5E are authorized. Batch 4.5B has not been started.
