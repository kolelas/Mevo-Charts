# MEVO CHARTS — BATCH 4 PROGRESS & ARCHITECTURE REPORT

## Current Status (Batch 4.7 + 4.7A — Locally Verified / Pending Final Acceptance, Commit, Push & Remote CI)
- **Batch 4.7 & Batch 4.7A (Market Replay Intelligence + Correction Pass & Universal Feature Capability Architecture):** Implemented locally against starting HEAD `7e9358daa305c6807b82c69f6ee50bd6964d63b8` / Run `53191169021`. Status remains **Pending Final Acceptance (commit, push, and remote CI)** — `.git` is not present in the local AI Studio workspace, so remote commit, push, and GitHub Actions CI are **not** claimed. Do **not** start Batch 4.8.
- **18th Canonical Skill & Knowledge Specialist (`4.7.1`):** `market_replay_intelligence` (`replay_intelligence_engine`) in `src/engine/ai/skills/replaySkill.ts` and `CANONICAL_SKILL_IDS`, paired with `historical_replay_specialist` in `src/engine/knowledge/specialists.ts`, `SKILL_CAPABILITY_READINESS_SPECS.market_replay_intelligence`, 3 Replay knowledge sources (`src_mevo_replay_engine`, `src_mevo_replay_ui_persistence`, `src_mevo_replay_ai_contracts`), and 2 Domain J architecture docs (`arch-replay-engine-and-no-lookahead`, `arch-replay-ui-sessions-and-ai-controls`). `MEVO_SKILL_REGISTRY_VERSION` updated to `'4.7.1'`.
- **Universal Feature Capability, Discovery, Validation, Coverage & Selective Learning Architecture (`src/engine/ai/featureCapabilities/`):**
  - Granular schema (`types.ts`), validation (`validation.ts`), honest audit & permanent AI-readiness gate (`coverage.ts`), real catalog/UI/tool discovery (`discovery.ts`), Replay learning packages & selective turn retriever (`learning/replayLearning.ts`), unified registry (`registry.ts`), and 48 registered definitions (`38` granular Replay capabilities including explicit unsupported `replay.live_broker_execution`, plus `10` core terminal baseline definitions).
  - **Honest Runtime Coverage Audit (verified locally):** **353** real codebase surfaces discovered (`IND_CATALOG`, `CHART_TYPE_DOCS`, `DRAWING_TOOL_CATALOG`, `ALERT_CONDITION_CATALOG`, `BUILTIN_SCAN_TEMPLATES`, `CHART_SETTINGS_INDEX`, `DOCKABLE_MODULE_META`, `VALID_MODULE_ENUM`, `MEVO_CHART_TOOLS`, `MEVO_CLARIFICATION_TOOLS`, `KNOWLEDGE_DOMAINS`, `REPLAY_SPEED_OPTIONS`, Settings tabs, Replay subsystems); **75** mapped; **37** registered features `fully_covered` (all 37 supported Replay features); **10** baseline terminal features flagged honestly as `missing_learning` (lacking deep per-control `FeatureLearningPackage`s); **1** explicitly `unavailable_or_unsupported` (`replay.live_broker_execution`); **305** unmapped codebase sub-items explicitly enumerated in `uncoveredInventory` rather than inflated to fake 100% coverage.
- **Permanent Feature AI-Readiness Gate (Part E #20):** `assertFeatureAiReady()` in `src/engine/ai/featureCapabilities/coverage.ts` establishes the permanent rule that any newly built supported MEVO feature is not considered AI-ready until it has verified source mappings, canonical skill attribution, knowledge sources + feature learning package, operational tool/UI contract boundaries, failure/limitation specs, and automated validation/competency tests.
- **Replay Engine, UI & Readiness Hardening (Batch 4.7A):**
  - Added exact bar-floor seek `seekReplayBarTimestamp()` (no clamping outside coverage bounds, zero future-candle resolution), `stepReplayDelta()` (exact displacement, partial boundary detection, zero-movement refusal), and unified `computeReplayStartPosition()` across UI launch and AI `control_replay('start')`.
  - Fixed `findSessionJumpTimestamp()` returning `null` cleanly when no previous/next session exists, with toast feedback in `src/App.tsx`.
  - Expanded `ReplayInspectionSnapshot.markers` to cleanly separate `actualImportedTradesCount`, `manualHistoricalTradesCount`, `hypotheticalReplayTradesCount`, `replayAnnotationsCount`, `structureObservationsCount`, `historicalAlertsCount`, `historicalEconomicEventsCount`, and `verifiedExchangeHistoryCount` (excluding manual & hypothetical records from verified exchange counts).
  - Fixed `inspect_replay_state(null)` to return `ok: false` + `status: 'unavailable'` + `unavailable: true`, propagating `'unavailable'` and `'Unsupported or unavailable'` cleanly through `iterativeOrchestrator.ts` and `readiness.ts` without false `'completed'` / `'verified'` badges.
- **Natural-Language Routing & Selective Learning Injection:** Extended `router.ts`, `server/aiTools.ts`, and `server/aiSemanticInterpreter.ts` for natural prompts (`"Pause it."`, `"Go back one."`, `"Make it run twice as fast."`, `"Take me to yesterday's session."`, `"Jump to the beginning."`, `"Go to the last candle."`, `"Seek to 14 December at 10:30."`, `"What was the last confirmed candle?"`, `"How much data is available before this candle?"`), and wired `selectRelevantFeatureLearning()` selectively into `server/aiChatHandler.ts` with zero bloat on non-replay turns. `server/aiModels.ts` remains completely untouched.
- **Local Verification Results (Batch 4.7A):** `npm test`: **656 passed**, **166 suites**, **0 failed** (`tests/featureCapabilityRegistry.test.ts` registered in `package.json`); `npm run typecheck`: passed; Node 22 native ESM import of `server/aiChatHandler.ts`: `ESM_OK`.

## Historical Record — Batch 4.6 (Full-Terminal 17-Skill Coverage)
- **Registry Version:** `4.4.0` (`MEVO_SKILL_REGISTRY_VERSION`)
- **Registered & Required Skills (Batch 4.6):** All **17** canonical skills mandatory in `CANONICAL_SKILL_IDS` / `REQUIRED_SKILL_IDS` (`src/engine/ai/skills/types.ts` & `registry.ts`), covering the original 11 chart/quant/auditor skills plus 6 full-terminal & engineering skills (`alerts_monitoring`, `market_scanner_discovery`, `journal_research_attribution`, `macro_calendar_fundamentals`, `workspace_settings_docking`, `mevo_software_engineering`).
- **Registry & Readiness Integrity:** `validateSkillRegistryIntegrity()` enforces all canonical IDs, uniqueness, valid `specialistId`, non-empty `analyticalProcedures`, `failureConditions`, `competencyTestIds`, valid `learningResourceIds` in `KNOWLEDGE_SOURCE_MAP`, valid `relatedSkills`, canonical `permittedToolOperations`, DAG acyclicity, and optional readiness-spec coverage (`SKILL_CAPABILITY_READINESS_SPECS`).
- **Deterministic Offline Benchmark (Batch 4.6):** `src/engine/ai/skills/evaluation.ts` ran **50** deterministic offline cases covering all 17 primary skills, all declared `competencyTestIds`, voice/paraphrase prompts, negative/near-miss exclusions, read-only vs mutation tool gating, and low-confidence clarification gating. Passing this offline harness does **not** prove live Gemini reasoning quality.
- **Router Hardening (Batch 4.6):** Fixed explicit `validation_quality_auditor` primary confidence calculation, added voice alert paraphrase cues, added `alerts`/`workspace`/`settings` to `OPEN_MODULE_CUE_RE`, strengthened explicit instrument-discovery routing, and added terminal `conv_domain:*` context inheritance boosts.
- **Knowledge Centre & Tool Contracts (Batch 4.6):** `KNOWLEDGE_DOMAINS.length === 10` (Domains A–J), `MEVO_CHART_TOOLS.length === 37`, `MEVO_CLARIFICATION_TOOLS.length === 2`. No paid APIs, extra Gemini calls, or duplicate registries were introduced.

## Historical Record — Original Batch 4.0 Implementation
- **Historical Registry Version (Batch 4.0):** `4.0.0` (`MEVO_SKILL_REGISTRY_VERSION`)
- **Historical Registered Skills (Batch 4.0):** 11 modular, versioned skills across chart intelligence, indicator engineering, market structure, order flow, multi-timeframe/sessions, quantitative math, MEVO Script creation, strategy research, multi-asset intelligence, visualization/rendering, and validation/quality auditing.
- **Historical Preservation Verification (Batch 4.0):**
  - `server/aiModels.ts` free-tier Gemini model routing & fallback untouched.
  - `MEVO_CHART_TOOLS.length === 23`, `MEVO_CLARIFICATION_TOOLS.length === 2`, and `KNOWLEDGE_DOMAINS.length === 9` strictly preserved at Batch 4.0.
  - No paid AI APIs, paid embeddings, paid speech APIs, or live order execution introduced.

## Files Created & Modified

### Modular AI Skill System (`src/engine/ai/skills/`)
- `src/engine/ai/skills/types.ts` — Core TypeScript schemas for skills, voice/NLP normalization, execution plans, compact summaries, specialist collaboration packets, auditor challenge flags, epistemic 6-bucket synthesis, and self-evaluation reports.
- `src/engine/ai/skills/coreChartSkills.ts` — Skills 1–4 & 10:
  1. `chart_intelligence`
  2. `technical_indicator_engineering`
  3. `market_structure_price_action` (explicit SMC vs ICT vs Wyckoff vs Classical Dow separation)
  4. `volume_order_flow` (strict Spot / USD-M / COIN-M / FX tick / unavailable provenance separation)
  5. `chart_visualization_rendering`
- `src/engine/ai/skills/quantResearchSkills.ts` — Skills 5–9 & 11:
  1. `multi_timeframe_sessions` (DST-aware session windows + closed-bar anti-lookahead alignment)
  2. `quantitative_mathematics`
  3. `indicator_mevo_script_creation` (causal MEVO Script v1.0 authoring, compile checking, repair & Save/Attach)
  4. `strategy_research` (offline research + purged TimeSeriesSplit walk-forward OOS discipline)
  5. `multi_asset_market_intelligence` (Crypto, Forex, Equities, ETFs, Indices, Commodities provenance & delayed/EOD honesty)
  6. `validation_quality_auditor`
- `src/engine/ai/skills/registry.ts` — Central registry, integrity validation (`validateSkillRegistryIntegrity`), category/domain lookup helpers.
- `src/engine/ai/skills/naturalLanguage.ts` — Voice transcript filler cleanup, spoken number conversion, trading jargon canonicalization (`b bands`, `vwop`, `r s i`, `chock`, `fibs`), self-correction extraction (`no wait`, `actually`, `instead`), compound explain+action detection, and asset-class hint detection.
- `src/engine/ai/skills/router.ts` — Selective per-turn router (`planSkillsForRequest`, `summarizeSkillPlan`) picking 1 primary + 0–3 supporting + conditional auditor under prompt budgets (`<= 620` chars fast path, `<= 2100` chars analytical path).
- `src/engine/ai/skills/collaboration.ts` — `synthesizeSpecialistEvidence` & `runAuditorCrossChecks` generating 6-bucket epistemic separation (`facts`, `directObservations`, `calculatedMetrics`, `interpretations`, `hypotheses`, `unavailableInformation`), automated auditor blocker/warning flags, and honest deterministic/single-model attribution (`methodologyNote`).
- `src/engine/ai/skills/mevoScriptWorkflow.ts` — `checkMevoScriptClarificationNeed`, `inspectMevoScriptSource`, `applySafeMevoScriptHeaderFix`, `buildIndicatorConfigFromCompiledScript`.
- `src/engine/ai/skills/terminalSkills.ts` — Terminal & engineering skills 12–17 (added in Batch 4.4A, made mandatory in Batch 4.6): `alerts_monitoring`, `market_scanner_discovery`, `journal_research_attribution`, `macro_calendar_fundamentals`, `workspace_settings_docking`, `mevo_software_engineering`.
- `src/engine/ai/skills/evaluation.ts` — Historically 10-case benchmark suite (Batch 4.0); expanded to 50 deterministic offline cases covering all 17 skills and declared `competencyTestIds` in Batch 4.6 (`runSkillSystemSelfEvaluation`).
- `src/engine/ai/skills/index.ts` — Barrel exports.

### Knowledge Centre Enrichments (`src/engine/knowledge/`)
- `src/engine/knowledge/sources.ts` — Added official documentation citations (`src_databento_official_docs`, `src_quantconnect_lean`, `src_sklearn_timeseriessplit`, `src_mql5_docs`, `src_alpha_vantage_docs`, `src_bis_fx_conventions`, `src_nyse_hours_calendars`).
- `src/engine/knowledge/domains/multiTimeframe.ts` — Added multi-asset provenance/hours and Forex tick-volume convention entries.
- `src/engine/knowledge/retrieval.ts` — Expanded `CONCEPT_EXPANSION_MAP` for multi-asset & framework terms (`forex`, `fx`, `equities`, `stocks`, `alpha`, `databento`, `quantconnect`, `mql5`).

### Live Server, Client & UI Integration
- `src/types/mevo.ts` — Added `AiSkillPlanSummary`, `AiAuditorChallengeSummary`, and optional fields on `AiEvaluationRecord`, `ConversationMemoryRecord`, and `AiMessage`.
- `src/engine/ai/conversationMemory.ts` — Preserved `activeSkillPlan` across reloads and failovers.
- `server/aiSemanticInterpreter.ts` — Wired `normalizeConversationalPrompt`, self-correction retained clause handling, and underspecified MEVO Script clarification checks into `interpretUserPromptDeterministic`.
- `server/aiChatHandler.ts` — Wired `planSkillsForRequest`, `synthesizeSpecialistEvidence`, compact prompt guidance & auditor blockers into system instruction, and emitted `skillPlan`, `auditorChallenges`, and `methodologyNote` in SSE `meta` events.
- `src/engine/ai/iterativeOrchestrator.ts` — Propagated `skillPlan`, `auditorChallenges`, `methodologyNote`, and evaluation metrics across SSE turns and failovers.
- `src/components/MevoAiDrawer.tsx` — Persisted and rendered active primary skill & auditor challenge notices subtly alongside Knowledge citations.
- `src/components/ai/MevoAiStudioCards.tsx` — Integrated `inspectMevoScriptSource` and `buildIndicatorConfigFromCompiledScript` into `MevoScriptInlineCard` with live causal anti-repaint status.

### Automated Verification
- `tests/batch4SkillSystem.test.ts` — Registered in `package.json` (`npm test`), verifying required skills, voice/NL normalization, self-corrections, clarification gating, auditor blockers, MEVO Script workflow, Stage G knowledge sources + injection sanitization, end-to-end SSE routing + failover resilience, and 100% pass rate on `runSkillSystemSelfEvaluation()`.
- `tests/batch46SkillCoverage.test.ts` — Registered in `package.json` (`npm test`), verifying canonical skill mandatory integrity checks, missing/duplicate/invalid skill detection, readiness spec coverage, Knowledge Source traceability, self-evaluation version & full coverage enforcement, and Batch 4.6 router regressions.
- `tests/batch47ReplaySkill.test.ts` — Registered in `package.json` (`npm test`), verifying the 18th canonical skill (`market_replay_intelligence`), `historical_replay_specialist`, `inspect_replay_state` past-only snapshot & temporal integrity, unavailable-state propagation, bar-floor seek, session/DST jump handling, step deltas, unified start, marker classification separation, expanded 13-command `control_replay` validation & HMAC scope binding, and end-to-end NL routing.
- `tests/featureCapabilityRegistry.test.ts` — Registered in `package.json` (`npm test`), verifying the universal Feature Capability Registry (38 Replay features + 10 baseline terminal inventory modules), real catalog/UI/tool discovery adapters, validation rejection of broken fixtures (missing skills/resources/tools, cycles, unsupported-executable/read-only-mutation boundary violations), honest coverage gap reporting, permanent `assertFeatureAiReady()` gate, and selective learning retrieval budget.
- `src/engine/ai/skills/replaySkill.ts` — Canonical 18th skill definition (`MARKET_REPLAY_INTELLIGENCE_SKILL`, version `4.7.1`).
- `src/engine/ai/featureCapabilities/` — Universal Feature Capability Registry (`types.ts`, `features/replayFeatures.ts`, `features/terminalInventoryFeatures.ts`, `learning/replayLearning.ts`, `discovery.ts`, `validation.ts`, `coverage.ts`, `registry.ts`, `index.ts`).

