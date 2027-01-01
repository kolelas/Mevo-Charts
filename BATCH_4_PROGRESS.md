# MEVO CHARTS — BATCH 4 PROGRESS & ARCHITECTURE REPORT

## Current Status (Batch 4.7 — In Local Verification / Pending Review & Remote CI)
- **Batch 4.7 (Market Replay Intelligence, Verified Historical Context & Conversational Control):** Implemented locally against starting HEAD `e27a6fce7cf54a9ee4fc91a7db7473a0f56bc8db` / Run 74 (`53189074289`). Status is **In Progress (awaiting final acceptance, commit, push, and remote CI)** — do **not** treat as Completed until remote CI passes. Do **not** start Batch 4.8.
- **18th Canonical Skill & Knowledge Specialist:** Added `market_replay_intelligence` (`replay_intelligence_engine`) in `src/engine/ai/skills/replaySkill.ts` and `CANONICAL_SKILL_IDS`, paired with `historical_replay_specialist` in `src/engine/knowledge/specialists.ts` and `SKILL_CAPABILITY_READINESS_SPECS.market_replay_intelligence` in `src/engine/ai/skills/readiness.ts`.
- **Verified Read-Only Replay Inspection (`inspect_replay_state`):** Added `buildReplayInspectionSnapshot()` in `src/engine/replay/engine.ts`, tool declaration in `server/aiTools.ts` (`MEVO_CHART_TOOLS.length === 38`, `READONLY_TERMINAL_TOOL_NAMES.size === 11`), executor in `src/engine/ai/terminalToolExecutor.ts`, and live snapshot threading across `src/App.tsx`, `src/components/MevoAiDrawer.tsx`, `src/engine/ai/iterativeOrchestrator.ts`, and `src/engine/ai/researchToolExecutor.ts`. Enforces bounded output, zero future bars/events, null-preserving missing metadata, and actual-vs-hypothetical marker counts.
- **Expanded `control_replay` Commands & Validation:** Expanded from 6 to 13 commands (`start`, `stop`, `play`, `pause`, `step_forward`, `step_back`, `jump_start`, `jump_end`, `jump_previous_session`, `jump_next_session`, `step_multiple`, `seek_timestamp`, `set_speed`) with `timestampMs`, `speedMs`, and `stepBars` validated strictly without silent clamping (`src/engine/ai/chatActions.ts`), bound in HMAC scope (`src/engine/ai/skills/permissions.ts`), and executed via `src/engine/ai/actionExecutor.ts` and `src/App.tsx`.
- **Router, Intent & Follow-Up Alignment:** Updated `src/engine/ai/skills/router.ts`, `server/aiTools.ts`, and `server/aiSemanticInterpreter.ts` so read-only replay inspection/coverage/gap/warm-up/educational questions block `control_replay`, explicit replay control cues route cleanly, saved replay session navigation opens `replay`, and short replay follow-ups (`conv_domain:replay`) and topic switches behave deterministically.
- **Offline Evaluation:** Extended `src/engine/ai/skills/evaluation.ts` with 4 Batch 4.7 replay competency cases (54+ total offline cases) while preserving all 50 Batch 4.6 cases.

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
- `tests/batch47ReplaySkill.test.ts` — Registered in `package.json` (`npm test`), verifying the 18th canonical skill (`market_replay_intelligence`), `historical_replay_specialist`, `inspect_replay_state` past-only snapshot & temporal integrity, actual-vs-hypothetical marker separation, expanded 13-command `control_replay` validation & HMAC scope binding, and routing/follow-up behavior.
- `src/engine/ai/skills/replaySkill.ts` — Canonical 18th skill definition (`MARKET_REPLAY_INTELLIGENCE_SKILL`).

