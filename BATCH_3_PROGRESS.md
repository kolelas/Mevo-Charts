# MEVO Charts — Batch 3 Resumption Progress

## Snapshot Context
- **Runtime environment**: AI Studio applet container (`.git` directory is not present in `/app/applet`; commit SHAs and remote CI run numbers cannot be verified or updated from inside this container).
- **Preservation boundaries respected**: Gemini model selection/fallback config, iterative `function_call` → `function_result` pairing, conversation memory, clarification guards, chart indicators, drawing tools, existing Quant Research Lab core tabs, and dark-navy terminal design system remain intact.

## Completed Phases

1. **Build Repair & Core Math Correctness**
   - `src/engine/research/binanceIngestion.ts`: Fixed `getSupportedResearchTimeframes(marketType)` to pass validated `marketType` into `isTimeframeSupportedOnMarket`, `isNativeTimeframe`, and `getBaseSourceTimeframe` (preserving Spot-only `1s` support and futures restrictions).
   - `src/engine/quant/mathAndMl.ts`: Implemented `logGamma`, `betaContinuedFraction`, `regularizedIncompleteBeta`, `studentTCdf`, and `twoSidedStudentTPValue`. Tagged `detectKernelPatterns()` results with `isRetrospectiveNonCausal: true` and explicit `leakageWarning`.
   - `src/engine/research/outcomeResearch.ts`: Added `assignChronologicalSplitWithPurge()` to purge forward outcome windows crossing train/validation/OOS boundaries.
   - `src/engine/research/signalEvaluation.ts`: Upgraded to exact two-sided Student's t-test (`df = n - 1`), removed fabricated `0.65` Brier default probability, added purged split tracking, regime sensitivity baselines, overlapping-horizon autocorrelation warnings, and stricter `Strongly supported` thresholds.

2. **Phase A — Knowledge Centre & RAG Audit**
   - `src/engine/knowledge/sources.ts`: Replaced generic homepages with canonical documentation/reference URLs and explicit bibliographic notes.
   - `src/engine/knowledge/retrieval.ts`: Expanded `CONCEPT_EXPANSION_MAP` with 34 aliases across candlestick/chart patterns, SMC/liquidity/inducement/breaker blocks, and quant metrics (`brier`, `mfe`, `mae`, `sharpe`, `sortino`, `calmar`, `montecarlo`, `supertrend`, `macd`, `analogues`, `zscore`).
   - `src/engine/knowledge/domains/strategyResearch.ts`: Repaired dangling `sourceIds` references so every entry cites a verified source record.

3. **Phase B — Durable Local-First Historical Storage & `aggTrades`**
   - `src/engine/research/historicalStore.ts`: Added `HistoricalDataStore` backed by IndexedDB (`mevo_historical_research_db`, schema v1) with chunked OHLCV (`bar_chunks`), separate `aggTrades` (`agg_trade_chunks`), durable `import_jobs`, duplicate skipping, gap audits, SHA-256 checksums, `provenanceClass` segregation (including synthetic source detection), `AbortSignal` cancellation, and `getStorageEstimate()`. Includes `InMemoryHistoricalBackend` with snapshot export/restore for Node.js tests.
   - `server/binanceProxy.ts`: Extended `/api/binance/archive` to validate `datasetType` (`klines` | `aggTrades`), enforce `interval` only for `klines`, segregate cache keys, and return provenance/licensing/checksum metadata.
   - `src/engine/research/binanceIngestion.ts`: Added `parseBinanceAggTradesCsv` (ms and µs epochs) and resumable/cancellable `importBinanceArchivesWithResume`.

4. **Phase C & D — Research Engine Integration & Caching**
   - `src/engine/research/historicalMatcher.ts`: Added bounded LRU `getCachedCausalFeatureIndex()` / `clearFeatureIndexCache()`, explicit `similarityMethodology`, provenance fields, and `searchDatasetAnalogues()` wired directly to `HistoricalDataStore`.

5. **Phase E — Read-Only Research Tools in MEVO AI**
   - `src/engine/ai/researchToolExecutor.ts`: Implemented deterministic read-only handlers for all 8 tools (`query_historical_datasets`, `detect_candle_patterns`, `detect_chart_patterns`, `inspect_market_structure`, `inspect_market_regime`, `search_historical_analogues`, `evaluate_signal_history`, `build_strategy_research`).
   - `server/aiTools.ts`: Registered all 8 tools in `MEVO_CHART_TOOLS` (23 total) and `MEVO_READONLY_TOOLS` (10 read-only tools), exported `READONLY_RESEARCH_TOOL_NAMES` and `isReadOnlyResearchTool`, and mapped calls to `kind: 'research'`.
   - `server/aiChatHandler.ts`: Permitted read-only research tools on read-only and `script_or_strategy` turns while continuing to block all chart mutations, emitting `research_request` SSE events.
   - `src/engine/ai/iterativeOrchestrator.ts`: Handled async `research_request` SSE events via `pendingResearchTasks`, awaiting completion before `shouldContinueToolLoop` and feeding verified results back into the existing `function_result` pairing loop.

6. **Phase F — 20-Family Offline Strategy Builder**
   - `src/engine/research/strategyBuilder.ts`: Expanded to all 20 strategy families (`ALL_STRATEGY_TEMPLATE_FAMILIES`), added `parseStrategySpecFromStructuredJson()` deterministic validator, verified MEVO Script v1.0 compilation via `diagnostics`, and integrated universal backtest vs Buy & Hold, parameter sensitivity, walk-forward, and Monte Carlo checks with honest scope disclosures (offline only; no live broker orders or MQL5).

7. **Phase H — Modular UI Extension**
   - `src/components/quant/HistoricalResearchPanel.tsx`: Built compact dark-navy panel for local dataset management, resumable Binance Vision archive import/cancel/resume, causal pattern/structure/regime/analogue explorers, Student's t signal evaluation, and 20-family NL strategy simulation.
   - `src/components/quant/QuantLabModal.tsx`: Mounted as the `Historical Research` tab without altering existing Quant Lab tabs or styling.

8. **Phase I — Tests & Verification**
   - Added `tests/batch3Resumption.test.ts` and registered it in `package.json`'s `test` script.
   - Updated hardcoded tool-count/allowlist expectations in `tests/aiExecutionUpgrade.test.ts` and `tests/aiClientServerIntegration.test.ts` to reflect the 8 new read-only research tools while preserving strict mutation blocking.

## Known Limitations
- **Git / CI**: No `.git` metadata exists inside this container; changes must be committed/pushed externally to run remote CI.
- **Browser vs Server Storage**: IndexedDB persistence lives in the user's browser; the server process does not maintain a shared cloud database for historical archives.
- **Live Gemini API Key**: Live AI chat execution requires `GEMINI_API_KEY` configured in environment Secrets (not present in the default container).
- **Research Scope**: Strategy backtests use causal single-timeframe proxies for BOS/CHoCH, liquidity/FVG sweeps, and MTF pullbacks; live order routing and MetaTrader MQL5 compilation are intentionally unsupported.
