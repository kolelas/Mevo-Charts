import type { KnowledgeEntry } from '../types.ts';

export const TERMINAL_ARCHITECTURE_ENTRIES: KnowledgeEntry[] = [
  {
    id: 'arch-mevo-tech-stack',
    domain: 'terminal_architecture',
    specialistRoles: ['software_engineering_specialist'],
    title: 'MEVO Charts Actual Tech Stack & Anti-Hallucination Rules',
    summary:
      'MEVO Charts runs TypeScript 7, React 19, Node.js 22, Express 4, Vite 8, Biome 2.6, Node native test runner (`node:test` via `tsx --test`), custom HTML5 Canvas 2D rendering, and server-side Gemini Interactions API.',
    conceptExplanation:
      'When explaining, debugging, or generating code for MEVO Charts, always ground guidance in the real workspace stack rather than generic web templates. Chart rendering is a custom HTML5 Canvas 2D engine (`src/engine/chartRenderer.ts`), NOT TradingView Lightweight Charts. Testing uses Node\'s built-in `node:test` and `node:assert/strict` executed with `tsx --test`, NOT Vitest (`vi.mock` does not exist here). Formatting and linting use Biome 2.6 (`biome.json`), NOT ESLint or Prettier as the primary linter.',
    aliases: ['tech stack', 'stack', 'architecture', 'typescript', 'react', 'vite', 'biome', 'node:test', 'vitest', 'lightweight charts'],
    keywords: ['stack', 'typescript 7', 'react 19', 'node 22', 'express 4', 'vite 8', 'biome', 'node:test', 'tsx', 'canvas 2d', 'lightweight charts', 'vitest', 'eslint'],
    mevoImplementationNotes:
      'Verified from `package.json`, `biome.json`, and `src/engine/chartRenderer.ts`. Scripts: `npm run typecheck` (`tsc --noEmit`), `npm run lint` (`biome lint`), `npm run test` (`tsx --test`), `npm run build` (`vite build`). Server entrypoint is `server.ts` mounting Express + Vite middlewares in dev.',
    competingConventions:
      'External documentation (TypeScript, React, Node.js, MDN, Vite, Biome, Binance) is supplementary reference material. Actual MEVO source code, exported interfaces, and repository contracts always take precedence.',
    commonMisinterpretations: [
      'Claiming MEVO Charts uses TradingView Lightweight Charts instead of custom Canvas 2D (`src/engine/chartRenderer.ts`).',
      'Generating Vitest (`describe`/`vi.mock`/`expect`) test examples instead of `node:test` + `node:assert/strict`.',
      'Proposing ESLint or Prettier configuration rules instead of Biome 2.6 (`biome.json`).',
    ],
    limitations: [
      'MEVO AI does not have unrestricted filesystem, shell, package-install, or repository-edit access and must never claim to have executed `tsc`, `biome`, or `npm test` without a verified tool outcome.',
    ],
    relatedEntryIds: ['arch-mevo-subsystems-map', 'arch-mevoscript-v1-spec', 'arch-ai-security-and-tools'],
    sourceIds: [
      'src_mevo_architecture',
      'src_typescript_docs',
      'src_react_docs',
      'src_nodejs_v22_docs',
      'src_vite_docs',
      'src_biome_docs',
    ],
    lastUpdated: '2026-12-30',
  },
  {
    id: 'arch-mevo-subsystems-map',
    domain: 'terminal_architecture',
    specialistRoles: ['software_engineering_specialist'],
    title: 'MEVO Terminal Module & Data Storage Architecture Map',
    summary:
      'End-to-end map of MEVO terminal engines spanning chart rendering, 24 indicators, 82 drawings, 53 alert conditions, scanner, journal, calendar/funding, fundamentals, intelligence hub, Quant Lab, docking, and storage.',
    conceptExplanation:
      'Core terminal subsystems live in modular TypeScript engines under `src/engine/`: `chartRenderer.ts` + `chartTypes.ts` (15 chart types); `indicators.ts` (24 `IND_CATALOG` built-ins); `drawings/catalog.ts` (82 implemented tools, 7 general actions = 89 toolbox entries); `alerts/` (53 deterministic conditions across price/indicator/structure/volume via `AlertEngineManager`); `scanner/` (10 built-in executable templates via `MarketScannerEngine`); `journal/` (localStorage trades/notes + R-multiple/expectancy analytics); `calendar/` (`CalendarEngineManager` + FairEconomy/historical health); `fundamentals/` (`FundamentalDataProvider` live Binance USD-M funding + `2024-12-20` baseline snapshots); `intelligence/` (`researchPackages.ts`); `quant/lab/` (offline strategy simulator); `storage.ts` & `templates.ts` (workspaces/settings/templates); and `docking/dockingManager.ts` (dock/float/popout states).',
    aliases: ['modules', 'subsystems', 'folder structure', 'storage', 'localStorage', 'chartTypes', 'alerts', 'scanner', 'journal', 'fundamentals', 'docking'],
    keywords: ['architecture', 'modules', 'App.tsx', 'chartRenderer', 'IND_CATALOG', 'DRAWING_TOOL_CATALOG', 'ALERT_CONDITION_CATALOG', 'MarketScannerEngine', 'CalendarEngineManager', 'FundamentalDataProvider', 'localStorage', 'dockingManager'],
    mevoImplementationNotes:
      'Market-data routing lives under `server/marketData/` (`catalog.ts`, `router.ts`, `providerRegistry.ts`). Crypto Spot/USD-M/COIN-M uses live Binance APIs (`server/binanceProxy.ts`); FX uses daily ECB/BoC reference rates (`1d`/`1w`/`1mo`); fundamental corporate/macro snapshots dated `2024-12-20` remain `baseline_snapshot` provenance rather than live feeds.',
    competingConventions:
      'MEVO is strictly a market-data research, charting, and offline simulation workstation — no live broker trading execution exists.',
    commonMisinterpretations: [
      'Describing `2024-12-20` fundamental baseline snapshots as live real-time corporate fundamentals.',
      'Assuming MEVO has 58 drawing tools (the verified live catalog contains 82 implemented tools).',
      'Assuming browser-side alert evaluation runs on a cloud server when `AlertEngineManager` evaluates locally.',
    ],
    limitations: [
      'Large monolithic UI files (`src/App.tsx`, `MevoAiDrawer.tsx`, `chartRenderer.ts`, `QuantLabModal.tsx`) remain scheduled for modular decomposition in later batches.',
    ],
    relatedEntryIds: ['arch-mevo-tech-stack', 'arch-ai-security-and-tools', 'arch-canvas-and-performance'],
    sourceIds: ['src_mevo_architecture', 'src_mevo_drawings', 'src_mevo_indicators', 'src_binance_api_docs'],
    lastUpdated: '2026-12-30',
  },
  {
    id: 'arch-ai-security-and-tools',
    domain: 'terminal_architecture',
    specialistRoles: ['software_engineering_specialist'],
    title: 'MEVO AI Tool Registry, Skill Routing, Approval Lifecycle & HMAC Security',
    summary:
      'MEVO AI enforces selective skill routing, canonical permission allowlists, `ApprovalLifecycleController`, and Phase 1/2 single-use HMAC clarification and execution grants.',
    conceptExplanation:
      'Every tool call passes through multiple aligned security layers: `server/aiTools.ts` (JSON Schema declarations), `src/engine/ai/skills/permissions.ts` (`CANONICAL_MEVO_TOOL_SPECS`, `resolveEffectiveSkillTools`, `authorizeChartActionExecution`), `src/engine/ai/skills/router.ts` (selective activation within the 2,100-char analysis / 620-char fast-path prompt budget), `server/aiChatHandler.ts` (server-side authorization + `call_id`/`function_result` pairing + free-tier model failover), `src/engine/ai/approvalLifecycle.ts` (`ApprovalLifecycleController` cancelling/deduping/isolating approved actions), and `server/clarificationGrant.ts` + `src/engine/ai/clarificationCapability.ts` (Phase 1 & Phase 2 HMAC single-use grants). Read-only tools (`readOnlySafe: true`) are strictly separated from mutating tools (`readOnlySafe: false`).',
    aliases: ['ai tools', 'permissions', 'approval lifecycle', 'hmac', 'clarification grant', 'skill router', 'readiness'],
    keywords: ['aiTools', 'permissions', 'ApprovalLifecycleController', 'HMAC', 'clarificationGrant', 'readOnlySafe', 'call_id', 'function_result', 'router', 'readiness', 'failover'],
    mevoImplementationNotes:
      'Gemini models are restricted to the approved free-tier routing (`gemini-4-hydrogen`, `gemini-helium`, `gemini-flash-latest`) via server-side Interactions API with `ModelCircuitBreaker`. Verbal follow-ups ("yes", "proceed") never bypass explicit confirmation buttons on protected mutations.',
    commonMisinterpretations: [
      'Exposing all terminal tools on every turn instead of filtering through `filterToolsByEffectiveResolution`.',
      'Assuming `readOnlySafe` tools may execute state mutations or that client flags can bypass server-side HMAC provenance.',
    ],
    limitations: [
      'Default replay protection uses `InMemoryClarificationReplayStore` (single-instance memory scope); multi-instance Redis replay store is not yet wired.',
    ],
    relatedEntryIds: ['arch-mevo-tech-stack', 'arch-mevo-subsystems-map'],
    sourceIds: ['src_mevo_architecture', 'src_nodejs_v22_docs', 'src_typescript_docs'],
    lastUpdated: '2026-12-30',
  },
  {
    id: 'arch-mevoscript-v1-spec',
    domain: 'terminal_architecture',
    specialistRoles: ['software_engineering_specialist', 'indicator_intelligence_specialist'],
    title: 'MEVO Script v1.0 Compiler Pipeline, AST Limits & Pine Differences',
    summary:
      'MEVO Script v1.0 is a custom indicator-only language (`//@version=1`) with lexer, parser, semantic analyzer, AST sandbox runtime, stdlib, and repaint auditor — NOT full Pine Script v5/v6.',
    conceptExplanation:
      'The compiler pipeline in `src/engine/mevoscript/` consists of `lexer.ts`, `parser.ts`, `analyzer.ts`, `runtime.ts`, `stdlib.ts`, `examples.ts` (15 starter scripts), and `types.ts`. Scripts execute inside a bounded AST sandbox (`MAX_STEPS = 400_000`, `MAX_LOOP_ITERS = 200`, `MAX_LOOKBACK = 500`, `MAX_CALL_DEPTH = 32`). Every script must begin with `//@version=1` and declare `indicator("Title", overlay = true|false)`. Use `inspectMevoScriptSource` / `compileMevoScript` for real diagnostics and repaint auditing (`REPAINT_RISK` flags negative lookbacks like `close[-1]`).',
    aliases: ['mevo script', 'mevoscript', 'compiler', 'ast', 'lexer', 'parser', 'pine script differences', 'repaint audit'],
    keywords: ['mevoscript', '//@version=1', 'compileMevoScript', 'MAX_STEPS', 'MAX_LOOKBACK', 'lexer', 'parser', 'analyzer', 'runtime', 'pine v5', 'strategy.entry', 'request.security'],
    mevoImplementationNotes:
      'Built-in series include `open`, `high`, `low`, `close`, `hl2`, `hlc3`, `ohlc4`, `volume`, `bar_index`, `taker_buy_vol`, `bar_delta`. Supported namespaces are `ta.*`, `math.*`, `input.*`, `color.*`, `plot`, `plotshape`, `hline`.',
    competingConventions:
      'Do NOT emit unsupported Pine Script v5/v6 features (`request.security`, `strategy.entry`, `array.*`, `table.*`, `matrix.*`, `map.*`, or user-defined types) as if MEVO Script v1.0 supports them. Strategy backtesting belongs in Quant Lab (`mevo-strategy`).',
    commonMisinterpretations: [
      'Using `//@version=5` or `study(...)` instead of `//@version=1` and `indicator(...)`.',
      'Assuming MEVO Script supports multi-timeframe `request.security()` calls or live broker orders.',
    ],
    limitations: [
      'Indicator plotting and inputs only; autonomous multi-step compile-fix-retest loop is deferred to Batch 4.4B.',
    ],
    relatedEntryIds: ['arch-mevo-tech-stack', 'arch-mevo-subsystems-map'],
    sourceIds: ['src_mevo_architecture', 'src_mevo_indicators', 'src_tradingview_pine'],
    lastUpdated: '2026-12-30',
  },
  {
    id: 'arch-canvas-and-performance',
    domain: 'terminal_architecture',
    specialistRoles: ['software_engineering_specialist'],
    title: 'Canvas 2D Rendering, Debugging Guide & Performance Boundaries',
    summary:
      'Guidance for diagnosing MEVO React/Canvas/TypeScript/Express errors, respecting DPR coordinate transforms, and keeping browser/server execution bounded.',
    conceptExplanation:
      'MEVO renders charts on HTML5 Canvas 2D (`src/engine/chartRenderer.ts` + `src/engine/drawings/renderer.ts`). All geometry math lives in `src/engine/drawings/geometry.ts` using `(barIndex/timestamp, price)` coordinates, converted cleanly to pixel coordinates inside the renderer with `devicePixelRatio` scaling. When debugging user-reported errors: trace `tsc --noEmit` errors to exact exported types in `src/types/mevo.ts`; trace drawing bugs through `catalog.ts` -> `geometry.ts` -> `renderer.ts`; trace AI tool rejections through `permissions.ts` -> `server/aiChatHandler.ts` -> `iterativeOrchestrator.ts` -> `actionExecutor.ts` / `terminalToolExecutor.ts`.',
    aliases: ['canvas 2d', 'chartRenderer', 'debugging', 'error diagnosis', 'dpr', 'performance', 'gc pauses'],
    keywords: ['canvas', 'chartRenderer', 'geometry.ts', 'renderer.ts', 'devicePixelRatio', 'debug', 'error', 'stack trace', 'gc', 'memory', 'performance'],
    mevoImplementationNotes:
      'Every non-mode/measure drawing tool in `DRAWING_TOOL_CATALOG` (80 of 82; `cursor` and `eraser` are mode tools) is implemented in both `src/engine/drawings/geometry.ts` and `src/engine/drawings/renderer.ts`.',
    commonMisinterpretations: [
      'Mixing raw CSS pixels with `devicePixelRatio`-scaled Canvas coordinates causing blurry lines or misaligned hit-testing.',
      'Re-rendering full React trees on every WebSocket tick instead of batching canvas redraws.',
    ],
    limitations: [
      'Very large series (100k+ bars) can induce V8 Mark-Compact GC pauses (~414–748ms observed in benchmarks); keep tool payloads paginated and bounded.',
    ],
    relatedEntryIds: ['arch-mevo-tech-stack', 'arch-mevo-subsystems-map'],
    sourceIds: ['src_mevo_architecture', 'src_mdn_web_docs', 'src_react_docs', 'src_mevo_drawings'],
    lastUpdated: '2026-12-30',
  },
  {
    id: 'arch-replay-engine-and-no-lookahead',
    domain: 'terminal_architecture',
    specialistRoles: ['software_engineering_specialist', 'multi_timeframe_specialist'],
    title: 'MEVO Historical Replay Engine, Bar-Aligned Seeking & Provenance Separation',
    summary:
      'Deterministic bar slicing (`<= cutoffMs`), binary bar-floor seeking, non-clamping bounds, DST-aware session boundaries, indicator warm-up tracking, and strict historical vs hypothetical marker separation.',
    conceptExplanation:
      'The replay engine in `src/engine/replay/engine.ts` slices loaded OHLCV bars strictly up to `currentTimestampMs` without synthesizing future candles. `computeReplayStartPosition` aligns UI launch and AI `control_replay(start)` identically. `seekReplayBarTimestamp` performs a binary floor search (`bar.t <= requestedTimestampMs`) and rejects timestamps before the first loaded bar or after the final loaded bar without silent clamping. `stepReplayDelta` reports exact bar displacement (`movedBars`, `partial`, `boundaryHit`) and refuses no-op movement at coverage edges. `findSessionJumpTimestamp` uses `Intl.DateTimeFormat` IANA timezone parts so DST transitions in equity/FX sessions map accurately and return `null` when no earlier or later session exists. `buildReplayInspectionSnapshot` separates `actualImportedTradesCount`, `manualHistoricalTradesCount`, `hypotheticalReplayTradesCount`, `replayAnnotationsCount`, `structureObservationsCount`, `historicalAlertsCount`, and `historicalEconomicEventsCount`.',
    aliases: ['replay engine', 'bar seek', 'no look-ahead', 'session jump', 'replay warmup', 'replay gaps', 'replay markers'],
    keywords: ['replay', 'sliceBarsAtReplayTimestamp', 'seekReplayBarTimestamp', 'stepReplayDelta', 'findSessionJumpTimestamp', 'computeReplayStartPosition', 'verifiedExchangeHistoryCount', 'hypotheticalReplayTradesCount'],
    mevoImplementationNotes:
      'When `replaySnapshot` is disconnected or null, `inspect_replay_state` returns `ok: false` with `status: "unavailable"` so `buildCapabilityReadinessSnapshot` and `buildRuntimeCapabilityReadinessSnapshot` mark readiness as `unavailable` rather than completed.',
    competingConventions:
      'Replay does not simulate live brokerage execution or fill orders; manual journal logs and `hypothetical_replay` trades must never be presented as verified exchange fills.',
    commonMisinterpretations: [
      'Clamping out-of-coverage seek timestamps to start/end bars instead of rejecting cleanly.',
      'Counting manual journal trades or hypothetical replay entries as verified exchange history.',
    ],
    limitations: [
      'Coverage is strictly limited to loaded chart bars; interval gaps are reported, never filled.',
    ],
    relatedEntryIds: ['arch-replay-ui-sessions-and-ai-controls', 'arch-mevo-subsystems-map'],
    sourceIds: ['src_mevo_replay_engine', 'src_mevo_quant_strategy'],
    lastUpdated: '2027-01-01',
  },
  {
    id: 'arch-replay-ui-sessions-and-ai-controls',
    domain: 'terminal_architecture',
    specialistRoles: ['software_engineering_specialist'],
    title: 'Replay Control Bar, Saved Sessions Storage & Conversational AI Controls',
    summary:
      'Full inventory of MEVO Replay UI controls (`ReplayControlBar`, `ReplaySessionsModal`), fingerprint-only `localStorage` persistence, and validated AI `control_replay` / `inspect_replay_state` / `open_module` workflows.',
    conceptExplanation:
      'Replay UI spans `ReplayControlBar.tsx` (Play/Pause `Space`, single step `<`|`>`, start/end `|<`|`>|`, session jump `<<`|`>>`, percentage scrubber slider, 6 speed presets `0.2x`..`10x` from `REPLAY_SPEED_OPTIONS`, warm-up dropdown, Multi-Chart Sync toggle, Markers toggle, Pin Note popover, Quick Log Hypothetical Trade popover, Save Session, Open Sessions modal, Exit) and `ReplaySessionsModal.tsx` (Saved Sessions & Compare tabs, search/symbol/marketType/TF/tag filters, inline rename, duplicate, delete, resume, update active session, JSON import/export via `storage.ts`). Conversational AI integrates exclusively via `inspect_replay_state` (read-only), `control_replay` (13 commands), and `open_module("replay" | "replay-sessions")`.',
    aliases: ['replay ui', 'replay control bar', 'replay sessions modal', 'control_replay', 'inspect_replay_state', 'replay storage'],
    keywords: ['ReplayControlBar', 'ReplaySessionsModal', 'REPLAY_SPEED_OPTIONS', 'control_replay', 'inspect_replay_state', 'onScrubToPercent', 'quick log', 'multiChartSync', 'exportReplaySessionsJson'],
    mevoImplementationNotes:
      'Replay sessions store configuration, annotations, and dataset provenance fingerprints only — raw OHLCV bar arrays are never duplicated into browser `localStorage`. All playback control mutations are guarded by skill routing, read-only prompt enforcement, explicit approval when required, and runtime confirmation.',
    competingConventions:
      'Read-only questions about timestamps, coverage, gaps, warm-up, or past candles must never invoke `control_replay`.',
    commonMisinterpretations: [
      'Assuming `inspect_replay_state` modifies replay position or creates saved sessions.',
      'Assuming unsupported playback speeds (like 3x or arbitrary ms) outside `REPLAY_SPEED_OPTIONS` are silently accepted.',
    ],
    limitations: [
      'Saved sessions reside in browser `localStorage` only without cloud sync; JSON export/import handles backup.',
    ],
    relatedEntryIds: ['arch-replay-engine-and-no-lookahead', 'arch-ai-security-and-tools'],
    sourceIds: ['src_mevo_replay_ui_persistence', 'src_mevo_replay_ai_contracts', 'src_mevo_architecture'],
    lastUpdated: '2027-01-01',
  },
];
