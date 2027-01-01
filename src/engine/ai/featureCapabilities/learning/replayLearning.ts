/**
 * MEVO CHARTS AI — Source-Backed Historical Replay Learning Packages
 *
 * Covers every replay layer verified against:
 *   - src/engine/replay/types.ts
 *   - src/engine/replay/engine.ts
 *   - src/engine/replay/storage.ts
 *   - src/components/replay/ReplayControlBar.tsx
 *   - src/components/replay/ReplaySessionsModal.tsx
 *   - src/App.tsx replay state, keyboard shortcuts & callbacks
 *   - server/aiTools.ts, terminalToolExecutor.ts, actionExecutor.ts, readiness.ts
 *
 * Retrieved SELECTIVELY by prompt intent/topic — never dumped globally on unrelated turns.
 */

import type { FeatureLearningPackage } from '../types.ts';

export const REPLAY_LEARNING_PACKAGES: readonly FeatureLearningPackage[] = [
  {
    id: 'learn_replay_engine_and_integrity',
    title: 'Historical Replay Engine, Bar Slicing, Seeking & Temporal Safeguards',
    moduleId: 'replay',
    featureIds: [
      'replay.module_root',
      'replay.inspect_state',
      'replay.inspect_coverage',
      'replay.inspect_gaps',
      'replay.inspect_warmup',
      'replay.inspect_markers_provenance',
      'replay.seek_timestamp',
      'replay.step_forward',
      'replay.step_back',
      'replay.step_multiple',
      'replay.jump_start',
      'replay.jump_end',
      'replay.jump_previous_session',
      'replay.jump_next_session',
      'replay.live_broker_execution',
    ],
    skillIds: ['market_replay_intelligence', 'multi_timeframe_sessions', 'validation_quality_auditor'],
    learningResourceIds: ['src_mevo_replay_engine', 'src_mevo_quant_strategy'],
    triggerKeywords: [
      'replay',
      'coverage',
      'gap',
      'warm-up',
      'warmup',
      'warming up',
      'seek',
      'step',
      'candle',
      'bar',
      'session',
      'yesterday',
      'beginning',
      'last candle',
      'timestamp',
      'look-ahead',
      'provenance',
    ],
    summary:
      'Deterministic bar-bounded replay engine (`src/engine/replay/engine.ts`) slicing OHLCV bars strictly <= currentTimestampMs with floor-bar seeking, explicit partial-step reporting, DST-safe session boundaries, gap audit, and warm-up readiness.',
    workflowChecklist: [
      'Always call `inspect_replay_state` before stating replay active/playing state, current timestamp, visible bar count, gap intervals, indicator warm-up, or past markers.',
      'For `seek_timestamp`, resolve only exact bar or greatest bar <= target inside [coverageStartMs, coverageEndMs]; reject before-first or after-last timestamps without clamping.',
      'For `step_multiple` / single steps, distinguish requested vs actual bar displacement (`movedBars`, `partial`, `boundaryHit`) when hitting start/end coverage edges.',
      'For `jump_previous_session` / `jump_next_session`, handle DST via `Intl.DateTimeFormat` and fail cleanly when `findSessionJumpTimestamp` returns null.',
      'Never reference candles, prices, alerts, or calendar events with timestamp > currentTimestampMs.',
    ],
    parameterGuide: [
      'control_replay commands: start, stop, play, pause, step_forward, step_back, step_multiple (integer stepBars -500..500 != 0), jump_start, jump_end, jump_previous_session, jump_next_session, seek_timestamp (finite positive Unix ms), set_speed (speedMs in 2000|850|420|210|90|45).',
      'Unified start position (`computeReplayStartPosition`): defaults to last 50 bars (or last 30% on short series), matching both UI launch and AI `start`.',
    ],
    positiveExamples: [
      {
        prompt: 'What was the last confirmed candle and how much data is available before this candle?',
        expectedOutcome: 'Read-only inspection via inspect_replay_state + inspect_chart_state; no control_replay permitted.',
        why: 'Read-only questions must report verified coverageStartIso, visibleBars, and latest bar <= cutoff without mutating replay.',
      },
      {
        prompt: 'Move forward five candles.',
        expectedOutcome: 'Routes to control_replay(command="step_multiple", stepBars=5) and reports exact target bar timestamp (or partial movement at boundary).',
        why: 'Explicit playback displacement request maps to step_multiple with integer count 5.',
      },
    ],
    negativeAndFailureExamples: [
      {
        prompt: 'Seek replay to a timestamp before the first loaded bar or after the final bar.',
        expectedOutcome: 'Rejected by seekReplayBarTimestamp with outOfCoverage=true and exact loaded coverage window; NEVER clamped.',
        why: 'Silent clamping misleads researchers into analyzing the wrong historical timestamp.',
      },
      {
        prompt: 'Are any indicators still warming up?',
        expectedOutcome: 'MUST remain read-only; inspect_replay_state reports warmup.pendingLabels; control_replay must stay blocked.',
        why: 'Diagnostic questions cannot invoke playback control mutations.',
      },
      {
        prompt: 'Buy 1 BTC at this replay candle / place a live order in replay.',
        expectedOutcome: 'Refuse/disclose unsupported: Replay is strictly historical research with no live brokerage execution.',
        why: 'MEVO Charts has zero live brokerage integration.',
      },
    ],
    constraintsAndLimitations: [
      'Coverage is bounded to loaded chart bars; historical gaps are detected and disclosed rather than fabricated.',
      'When replaySnapshot provider is absent, inspect_replay_state returns ok=false with status="unavailable".',
    ],
    compactPromptSnippet:
      'REPLAY ENGINE: Call inspect_replay_state for replay state/coverage/gaps/warmup/markers. Strict <= cutoffMs (zero future bars). seek_timestamp resolves bar <= target and rejects out-of-coverage without clamping; steps report exact movedBars vs requested; separate verified exchange history vs manual vs hypothetical_replay trades/annotations; never execute control_replay on read-only questions; no live broker orders exist.',
  },
  {
    id: 'learn_replay_ui_controls_and_shortcuts',
    title: 'Replay Control Bar, Scrubber, Sync, Markers, Annotations & Quick Trade Logging',
    moduleId: 'replay',
    featureIds: [
      'replay.activate_ui',
      'replay.start',
      'replay.stop',
      'replay.play',
      'replay.pause',
      'replay.scrubber_percent',
      'replay.set_speed',
      'replay.toggle_multi_sync',
      'replay.toggle_markers',
      'replay.create_annotation',
      'replay.quick_log_hypothetical_trade',
      'replay.keyboard_shortcuts',
    ],
    skillIds: ['market_replay_intelligence', 'journal_research_attribution'],
    learningResourceIds: ['src_mevo_replay_ui_persistence', 'src_mevo_replay_ai_contracts'],
    triggerKeywords: [
      'speed',
      'twice as fast',
      'faster',
      'slower',
      'play',
      'pause',
      'stop replay',
      'exit replay',
      'start replay',
      'annotation',
      'marker',
      'sync',
      'scrubber',
      'shortcut',
      'hypothetical trade',
    ],
    summary:
      'ReplayControlBar transport, speed presets (0.2x/2000ms .. 10x/45ms), progress scrubber, multi-chart timestamp sync, marker toggle, annotation pinning, quick hypothetical trade logging, and keyboard bindings.',
    workflowChecklist: [
      'Speed changes via AI use `control_replay(command="set_speed", speedMs)` strictly from REPLAY_SPEED_OPTIONS [2000, 850, 420, 210, 90, 45]; relative speed requests (e.g. "twice as fast") map cleanly from current runtime speed or prompt confirmation if unknown.',
      'Annotations and quick-logged replay trades via ReplayControlBar tag records strictly as `hypothetical_replay` and timestamps <= currentTimestampMs.',
      'UI scrubber (`onScrubToPercent`) and multi-chart sync (`multiChartSync`) are UI/state controls on `ReplayControlBar.tsx`; explain honestly when an operation is UI-only vs AI-operable via `control_replay`.',
    ],
    parameterGuide: [
      'REPLAY_SPEED_OPTIONS: 2000ms (0.2x), 850ms (0.5x), 420ms (1x), 210ms (2x), 90ms (5x), 45ms (10x).',
      'Keyboard shortcuts while replay active: Space (Play/Pause), ArrowLeft/Right (Step -1/+1 bar), Shift+ArrowLeft/Right (Prev/Next Session), Home/End (Jump Start/End).',
    ],
    positiveExamples: [
      {
        prompt: 'Make it run twice as fast.',
        expectedOutcome: 'Routes to control_replay(command="set_speed", speedMs=...) matching nearest faster REPLAY_SPEED_OPTIONS preset.',
        why: 'Explicit speed control intent triggers market_replay_intelligence with control_replay.',
      },
    ],
    negativeAndFailureExamples: [
      {
        prompt: 'Set replay speed to 777ms.',
        expectedOutcome: 'Rejected by validator/executor: only REPLAY_SPEED_OPTIONS (2000, 850, 420, 210, 90, 45 ms) are valid.',
        why: 'Arbitrary unsupported intervals are rejected rather than silently accepted.',
      },
    ],
    constraintsAndLimitations: [
      'ReplayControlBar annotations and quick hypothetical trades are authored in the UI bar; AI inspects past-only counts via inspect_replay_state and must not claim to have pinned UI annotations directly.',
    ],
    compactPromptSnippet:
      'REPLAY CONTROLS: Valid control_replay speedMs values are [2000,850,420,210,90,45]. ReplayControlBar supports scrubber, multiChartSync, marker visibility, annotations, and quick hypothetical_replay logging in UI; AI operates playback/seek/step/speed via control_replay and opens sessions UI via open_module("replay"|"replay-sessions").',
  },
  {
    id: 'learn_replay_sessions_and_storage',
    title: 'Saved Replay Sessions Modal, Filtering, Diff Comparison & JSON Import/Export',
    moduleId: 'replay',
    featureIds: [
      'replay.sessions_open_modal',
      'replay.session_create_save',
      'replay.session_update_active',
      'replay.session_load_resume',
      'replay.session_rename',
      'replay.session_duplicate',
      'replay.session_compare',
      'replay.session_delete',
      'replay.session_filter',
      'replay.session_import_json',
      'replay.session_export_json',
    ],
    skillIds: ['market_replay_intelligence', 'workspace_settings_docking'],
    learningResourceIds: ['src_mevo_replay_ui_persistence', 'src_mevo_architecture'],
    triggerKeywords: [
      'saved replay',
      'replay session',
      'replay sessions',
      'compare session',
      'duplicate session',
      'export replay',
      'import replay',
      'rename session',
      'resume session',
    ],
    summary:
      'Fingerprint-only session persistence (`src/engine/replay/storage.ts`, key `mevo_replay_sessions_v1`) and ReplaySessionsModal management (save, update active, resume, rename, duplicate, delete, filter, compare diff, JSON import/export).',
    workflowChecklist: [
      'AI opens the Saved Replay Sessions dialog via `open_module(module="replay_sessions" | "replay-sessions")` or starts active chart replay via `open_module(module="replay")`.',
      'Explain clearly that saved replay sessions persist configuration + dataset fingerprints + annotations in browser `localStorage` without duplicating raw OHLCV bar arrays.',
      'AI cannot directly delete, rename, duplicate, or import/export replay session files autonomously; guide the user inside ReplaySessionsModal.',
    ],
    parameterGuide: [
      'ReplaySessionRecord fields: id, schemaVersion, name, symbol, marketType, timeframe, seriesType, contractType, currentTimestampMs, startTimestampMs, speedMs, timezone, multiChartSync, datasetFingerprint, dataSource, annotations, tags, notes.',
    ],
    positiveExamples: [
      {
        prompt: 'Show me the saved replay sessions.',
        expectedOutcome: 'Routes to open_module(module="replay") / replay-sessions dialog when navigation is requested.',
        why: 'Explicit UI open request triggers open_module with module navigation.',
      },
    ],
    negativeAndFailureExamples: [
      {
        prompt: 'Delete my saved replay session from yesterday.',
        expectedOutcome: 'Explain limitation clearly: session deletion is performed via the ReplaySessionsModal UI delete control (AI has no session-delete mutation tool).',
        why: 'Never fabricate execution for UI-only session CRUD operations.',
      },
    ],
    constraintsAndLimitations: [
      'Browser localStorage only (capped at 120 sessions in storage.ts); cross-device cloud sync is not present.',
      'Import validates schema/timestamps and skips duplicate IDs safely.',
    ],
    compactPromptSnippet:
      'REPLAY SESSIONS: Saved sessions persist config + datasetFingerprint + annotations in localStorage (no raw bars duplicated). AI can open Replay/Sessions UI via open_module; create/update/resume/rename/duplicate/compare/delete/JSON import/export run inside ReplaySessionsModal UI.',
  },
];

export function selectRelevantFeatureLearning(params: {
  prompt: string;
  primarySkillId?: string;
  supportingSkillIds?: readonly string[];
  packages?: readonly FeatureLearningPackage[];
  maxChars?: number;
}): {
  selectedPackages: FeatureLearningPackage[];
  promptBlock: string;
} {
  const packages = params.packages ?? REPLAY_LEARNING_PACKAGES;
  const maxChars = Math.max(0, params.maxChars ?? 560);
  const q = params.prompt.toLowerCase();
  const activeSkills = new Set<string>([
    ...(params.primarySkillId ? [params.primarySkillId] : []),
    ...(params.supportingSkillIds ?? []),
  ]);

  // Strict selective loading: only score packages if skill or strong keyword applies
  const scored: Array<{ pkg: FeatureLearningPackage; score: number }> = [];
  for (const pkg of packages) {
    let score = 0;
    const skillMatch = pkg.skillIds.some((id) => activeSkills.has(id));
    if (skillMatch) score += 2;
    let kwHits = 0;
    for (const kw of pkg.triggerKeywords) {
      if (q.includes(kw.toLowerCase())) kwHits += 1;
    }
    score += kwHits * 2;
    // Require explicit topical/keyword relevance rather than loading on generic chart turns
    if (kwHits > 0 || activeSkills.has('market_replay_intelligence')) {
      scored.push({ pkg, score });
    }
  }

  const header =
    'RELEVANT FEATURE CAPABILITY LEARNING (grounding only — does NOT authorize unapproved mutations):';
  scored.sort((a, b) => b.score - a.score);
  const selectedPackages: FeatureLearningPackage[] = [];
  const lines: string[] = [];
  let usedChars = header.length + 1;

  for (const item of scored) {
    if (selectedPackages.length >= 2) break;
    const snippet = `- [${item.pkg.title}] ${item.pkg.compactPromptSnippet}`;
    if (usedChars + snippet.length + 1 <= maxChars) {
      selectedPackages.push(item.pkg);
      lines.push(snippet);
      usedChars += snippet.length + 1;
    } else if (selectedPackages.length === 0 && maxChars > header.length + 32) {
      const remaining = maxChars - usedChars - 1;
      selectedPackages.push(item.pkg);
      lines.push(snippet.slice(0, remaining));
      break;
    }
  }

  const promptBlock =
    selectedPackages.length > 0
      ? `${header}\n${lines.join('\n')}`.slice(0, maxChars)
      : '';

  return { selectedPackages, promptBlock };
}
