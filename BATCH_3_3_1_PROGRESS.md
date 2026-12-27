# Batch 3.3.1 — Progress & Reliability Report

## Summary of Fixes
1. **Strict Independent Provider Permissions (`server/marketData/providerRegistry.ts`, `sourceSelector.ts`, `router.ts`)**:
   - Added `historicalRetentionPermitted` and `termsVerified` to every provider record.
   - Fixed `isIngestionPermitted()` and added `evaluateProviderPermissions()` so an API key NEVER overrides `ingestionPermitted: false`, `termsVerified: false`, or `availability: 'prepared_restricted'`.
   - Enforced `MEVO_DEPLOYMENT_MODE` (`development` | `commercial`): `commercial` mode blocks customer display and ingestion unless `commercialRedistributionPermitted && termsVerified`.
   - Public ECB EXR and Bank of Canada Valet daily reference rates remain permitted with attribution in both modes.

2. **Derived Weekly/Monthly Timeframes & Honest Availability (`server/marketData/providers/equitiesProviders.ts`, `forexProviders.ts`, `catalog.ts`, `router.ts`)**:
   - Added `resampleDailyBarsToHigherTimeframe()` so daily-only FX/equity/ETF instruments deliver `1w` and `1mo` strictly from single-provider `1d` bars with `isDerived: true` and `derivedFrom: '1d'`.
   - Added `IntradayFxProviderAdapter` interface for future licensed intraday FX providers while keeping ECB/BoC strictly labelled `Daily Reference Rate`.
   - Updated commodity instruments to honestly advertise `['1d', '1w', '1mo']`.
   - Response payloads now explicitly expose `isDemoData`, `evidenceEligible`, `isDerivedTimeframe`, and `derivedFrom`.

3. **Rotating Ingestion Queue & Hardened Store (`server/marketData/scheduler.ts`, `store.ts`, `server.ts`, `.gitignore`)**:
   - Replaced `.slice(0, maxEq)` starvation with least-recently-attempted, backoff-aware rotating equity/ETF selection (`selectRotatingEquityCandidates`) persisted via checkpoints.
   - Added `stopScheduler()` cancellation of both `bootTimer` and `timer`, wired to `SIGTERM`/`SIGINT` in `server.ts`.
   - Added per-key async write serialization (`withWriteLock`), atomic temp-file cleanup, corrupt-JSON quarantine backups, and `pruneOldChunks()` in `SharedMarketDataStore`.
   - Added `.mevo-data/` to `.gitignore`.
   - Honest infrastructure note: in-process scheduling and local filesystem `.mevo-data/` storage are NOT guaranteed durable or shared across ephemeral/multi-instance cloud restarts.

4. **Automatic Demo / Sample Preview & Evidence Isolation (`src/engine/marketData.ts`, `ChartGrid.tsx`, `SymbolSelectorModal.tsx`, `researchToolExecutor.ts`, `HistoricalResearchPanel.tsx`)**:
   - Switched chart loading to `allowDemo: true` so non-cached instruments display clearly labelled deterministic Demo / Sample candles instead of blank errors.
   - Added unmistakable `DEMO · SAMPLE DATA` header badge and subtle canvas notice strip inside `ChartGrid.tsx`.
   - Updated `SymbolSelectorModal.tsx` to display honest `Demo Preview` / `Daily Ref` / `End-of-Day` badges without coloring demo/unavailable data green.
   - Marked synthetic bars `isSyntheticData: true` / `evidenceEligible: false` across AI research tools and added an amber warning banner in `HistoricalResearchPanel.tsx`.

5. **Removed Customer Historical Price-Data Upload UI (`src/components/TopBar.tsx`, `src/App.tsx`)**:
   - Removed `'Import CSV / JSON Archive…'`, hidden OHLCV file inputs (`fileRef`, `mobileCsvInputRef`), `'import-csv'` command, and `handleImportFile`.
   - Preserved unrelated imports (alerts/templates/journal) and internal `adapter.importCsvOrJson` for existing engine tests.

## Verification
- `npm run typecheck`: 0 errors.
- `npm test`: 253/253 tests passing across 66 suites (including new `tests/batch331Reliability.test.ts`).
- Git metadata note: This workspace snapshot contains no `.git` directory, so commit SHAs cannot be verified locally.
- AI / Gemini configuration preserved untouched.
