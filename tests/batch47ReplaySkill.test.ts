/**
 * MEVO CHARTS — Batch 4.7 Verification Suite
 * Market Replay Intelligence Skill (18th Canonical Skill), Verified Read-Only
 * `inspect_replay_state`, Expanded `control_replay` Commands & Validation,
 * Routing/Intent Alignment, Follow-Ups, Temporal Integrity (No Look-Ahead),
 * Provenance & Actual-vs-Hypothetical Separation.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { interpretUserPromptDeterministic } from '../server/aiSemanticInterpreter.ts';
import {
  MEVO_CHART_TOOLS,
  READONLY_TERMINAL_TOOL_NAMES as SERVER_READONLY_TERMINAL_TOOL_NAMES,
  classifyUserIntent,
  isActionIntent,
  isExplicitModuleNavigationRequest,
} from '../server/aiTools.ts';
import { executeValidatedActionBatch } from '../src/engine/ai/actionExecutor.ts';
import {
  summarizeActionLabel,
  validateMevoChatAction,
} from '../src/engine/ai/chatActions.ts';
import {
  CANONICAL_SKILL_IDS,
  MEVO_AI_SKILLS,
  REQUIRED_SKILL_IDS,
  SKILL_CAPABILITY_READINESS_SPECS,
  buildCapabilityReadinessSnapshot,
  buildRuntimeCapabilityReadinessSnapshot,
  canonicalizeActionScope,
  planSkillsForRequest,
  resolveEffectiveSkillTools,
  runSkillSystemSelfEvaluation,
  validateSkillRegistryIntegrity,
} from '../src/engine/ai/skills/index.ts';
import {
  READONLY_TERMINAL_TOOL_NAMES as CLIENT_READONLY_TERMINAL_TOOL_NAMES,
  executeTerminalReadOnlyToolCall,
} from '../src/engine/ai/terminalToolExecutor.ts';
import { SKILL_TO_SPECIALIST_ROLE_MAP, SPECIALIST_ROLE_MAP } from '../src/engine/knowledge/specialists.ts';
import {
  buildReplayInspectionSnapshot,
  computeReplayStartPosition,
  findSessionJumpTimestamp,
  seekReplayBarTimestamp,
  stepReplayDelta,
  stepReplayTimestamp,
} from '../src/engine/replay/engine.ts';
import { REPLAY_SPEED_OPTIONS, type ReplayAnnotation } from '../src/engine/replay/types.ts';
import type { AlertTriggerEvent } from '../src/engine/alerts/types.ts';
import type { CalendarEvent } from '../src/engine/calendar/types.ts';
import type { JournalTradeRecord } from '../src/engine/journal/types.ts';
import type { AdapterMeta, Bar, ChartConfig } from '../src/types/mevo.ts';

const HOUR_MS = 3_600_000;
const BASE_TS = Date.UTC(2025, 0, 10, 0, 0, 0);

function makeTestBars(count: number, gapAtIndex?: number, gapHours = 8): Bar[] {
  const bars: Bar[] = [];
  let ts = BASE_TS;
  for (let i = 0; i < count; i++) {
    if (gapAtIndex !== undefined && i === gapAtIndex) {
      ts += gapHours * HOUR_MS;
    }
    const base = 90000 + i * 25;
    bars.push({
      t: ts,
      o: base,
      h: base + 40,
      l: base - 30,
      c: base + 15,
      v: 100 + i,
      buyVol: 50,
      sellVol: 50,
      delta: 0,
      isClosed: true,
    });
    ts += HOUR_MS;
  }
  return bars;
}

function makeTestChart(indicators: ChartConfig['indicators'] = []): ChartConfig {
  return {
    id: 'c1',
    symbol: 'BTCUSDT',
    tf: '1h',
    type: 'candle',
    marketType: 'spot',
    indicators,
    drawings: [],
    logScale: false,
    autoScale: true,
  } as unknown as ChartConfig;
}

function runProdPipeline(prompt: string, opts?: { activeTask?: string; conversationContextTerms?: string[] }) {
  const rawIntent = classifyUserIntent(prompt, false);
  const semantic = interpretUserPromptDeterministic({
    prompt,
    hasAttachment: false,
  });
  const baseIntent =
    semantic.primaryIntent === 'follow_up_clarification' ||
    semantic.primaryIntent === 'follow_up_correction'
      ? rawIntent
      : semantic.primaryIntent;
  const isReadOnlyQuestion =
    !semantic.requiresChartMutation &&
    (semantic.primaryIntent === 'explain' || semantic.primaryIntent === 'analyze');
  const isClarificationTurn = Boolean(semantic.shouldClarify && !isReadOnlyQuestion);
  const isActionRequest = !isReadOnlyQuestion && !isClarificationTurn && isActionIntent(baseIntent);
  const plan = planSkillsForRequest({
    prompt,
    semantic,
    intent: baseIntent,
    isActionFastPath: isActionRequest,
    hasChartState: true,
    activeTask: opts?.activeTask,
    conversationContextTerms: opts?.conversationContextTerms,
  });
  const enforceLowConfidenceClarification = Boolean(plan.needsRoutingClarification);
  const finalIsReadOnly =
    !enforceLowConfidenceClarification &&
    !semantic.requiresChartMutation &&
    (semantic.primaryIntent === 'explain' || semantic.primaryIntent === 'analyze');
  const finalIsClarification = Boolean(
    enforceLowConfidenceClarification || (semantic.shouldClarify && !finalIsReadOnly)
  );
  const effectiveTools = resolveEffectiveSkillTools({
    plan,
    isReadOnlyQuestion: finalIsReadOnly,
    isClarificationTurn: finalIsClarification,
    isStrategyResearchTurn: baseIntent === 'script_or_strategy',
    baseIntent,
  });
  return { rawIntent, semantic, baseIntent, isReadOnlyQuestion: finalIsReadOnly, isActionRequest, plan, effectiveTools };
}

describe('Batch 4.7 — 18th Canonical Skill, Specialist & Registry Integrity', () => {
  it('registers market_replay_intelligence as the 18th canonical skill with specialist, readiness & full evaluation', () => {
    assert.equal(CANONICAL_SKILL_IDS.length, 18);
    assert.equal(REQUIRED_SKILL_IDS, CANONICAL_SKILL_IDS);
    assert.equal(MEVO_AI_SKILLS.length, 18);

    const skill = MEVO_AI_SKILLS.find((s) => s.skillId === 'market_replay_intelligence');
    assert.ok(skill, 'market_replay_intelligence skill must exist');
    assert.equal(skill.specialistId, 'replay_intelligence_engine');
    assert.equal(skill.category, 'research_operations');
    assert.ok(skill.dependencies.includes('chart_intelligence'));
    assert.ok(skill.evidenceRequirements.length >= 2);
    assert.ok(skill.qualityValidationRules.length >= 2);
    assert.ok(skill.permittedToolOperations.includes('inspect_replay_state'));
    assert.ok(skill.permittedToolOperations.includes('control_replay'));

    const roleId = SKILL_TO_SPECIALIST_ROLE_MAP.market_replay_intelligence;
    assert.equal(roleId, 'historical_replay_specialist');
    assert.ok(SPECIALIST_ROLE_MAP[roleId], 'historical_replay_specialist must exist in SPECIALIST_ROLE_MAP');
    assert.ok(SKILL_CAPABILITY_READINESS_SPECS.market_replay_intelligence);

    const audit = validateSkillRegistryIntegrity(MEVO_AI_SKILLS, {
      readinessSpecIds: Object.keys(SKILL_CAPABILITY_READINESS_SPECS),
    });
    assert.equal(audit.ok, true, audit.errors.join('; '));
    assert.equal(audit.totalSkills, 18);

    const missingReplay = validateSkillRegistryIntegrity(
      MEVO_AI_SKILLS.filter((s) => s.skillId !== 'market_replay_intelligence')
    );
    assert.equal(missingReplay.ok, false);
    assert.deepEqual(missingReplay.missingRequiredSkills, ['market_replay_intelligence']);

    const evalReport = runSkillSystemSelfEvaluation();
    assert.equal(evalReport.registeredSkillCount, 18);
    assert.equal(evalReport.coveredPrimarySkillIds.length, 18);
    assert.equal(evalReport.coverageOk, true);
    assert.ok(evalReport.totalCases >= 54, `Expected >= 54 cases, got ${evalReport.totalCases}`);
    assert.equal(
      evalReport.passedCases,
      evalReport.totalCases,
      evalReport.results
        .filter((r) => !r.passed)
        .map((r) => `${r.caseId}: ${r.checks.filter((c) => !c.passed).map((c) => `${c.label}(${c.detail})`).join(', ')}`)
        .join(' | ')
    );
  });

  it('keeps server & client read-only terminal tool sets in parity for inspect_replay_state', () => {
    assert.equal(SERVER_READONLY_TERMINAL_TOOL_NAMES.has('inspect_replay_state'), true);
    assert.equal(CLIENT_READONLY_TERMINAL_TOOL_NAMES.has('inspect_replay_state'), true);
    const decl = MEVO_CHART_TOOLS.find((t) => t.name === 'inspect_replay_state');
    assert.ok(decl, 'inspect_replay_state tool declaration must exist');
  });
});

describe('Batch 4.7 — Production Routing, Intent Classification & Follow-Ups', () => {
  it('routes read-only replay questions to market_replay_intelligence and blocks control_replay', () => {
    const prompts = [
      'What timestamp are we currently replaying?',
      'How much historical coverage do we have?',
      'Are any indicators still warming up?',
      'Are there historical data gaps?',
      'Explain what happened up to this replay candle.',
      'Explain how historical market replay prevents look-ahead bias.',
      "Don't start replay, just inspect the current replay state.",
    ];
    for (const p of prompts) {
      const res = runProdPipeline(p);
      assert.equal(res.isReadOnlyQuestion, true, `"${p}" must remain read-only`);
      assert.equal(res.isActionRequest, false, `"${p}" must not trigger action mode`);
      assert.equal(res.plan.primarySkill.skillId, 'market_replay_intelligence', `"${p}" primary skill mismatch`);
      assert.equal(
        res.effectiveTools.permittedExecutionToolNames.includes('inspect_replay_state'),
        true,
        `"${p}" must permit inspect_replay_state`
      );
      assert.equal(
        res.effectiveTools.permittedExecutionToolNames.includes('control_replay'),
        false,
        `"${p}" must NOT permit control_replay`
      );
      assert.equal(
        res.effectiveTools.permittedExecutionToolNames.includes('open_module'),
        false,
        `"${p}" must NOT permit open_module`
      );
    }
  });

  it('routes explicit replay control prompts to chart_action + market_replay_intelligence with control_replay', () => {
    const prompts = [
      'Start replay on this chart.',
      'Pause the historical replay.',
      'Stop replay.',
      'Move forward five candles.',
      'Go back to the previous trading session.',
      'Take me to the beginning of the loaded history.',
      'Jump to the next session.',
      'Make replay run at twice the speed.',
      'Seek replay to 2025-01-15T12:00:00Z.',
    ];
    for (const p of prompts) {
      const res = runProdPipeline(p);
      assert.equal(res.rawIntent, 'chart_action', `rawIntent failed for "${p}"`);
      assert.equal(res.isReadOnlyQuestion, false, `"${p}" must not be downgraded to read-only`);
      assert.equal(res.isActionRequest, true, `"${p}" must be an action request`);
      assert.equal(res.plan.primarySkill.skillId, 'market_replay_intelligence', `primary skill mismatch for "${p}"`);
      assert.equal(
        res.effectiveTools.permittedExecutionToolNames.includes('control_replay'),
        true,
        `"${p}" must permit control_replay`
      );
    }
  });

  it('routes saved replay sessions navigation to open_module and handles follow-ups & topic switches cleanly', () => {
    for (const navPrompt of ['Open replay sessions.', 'Show me the saved replay sessions.']) {
      assert.equal(isExplicitModuleNavigationRequest(navPrompt), true);
      const res = runProdPipeline(navPrompt);
      assert.equal(res.rawIntent, 'open_module', `expected open_module for "${navPrompt}"`);
      assert.equal(res.effectiveTools.permittedExecutionToolNames.includes('open_module'), true);
    }

    const followUp = planSkillsForRequest({
      prompt: 'Go back one more.',
      activeTask: 'BTCUSDT historical replay review',
      conversationContextTerms: ['replay', 'session'],
      hasChartState: true,
    });
    assert.equal(followUp.primarySkill.skillId, 'market_replay_intelligence');

    const pauseFollowUp = planSkillsForRequest({
      prompt: 'Pause it there.',
      activeTask: 'historical replay playback',
      conversationContextTerms: ['replay'],
      hasChartState: true,
    });
    assert.equal(pauseFollowUp.primarySkill.skillId, 'market_replay_intelligence');

    const topicSwitch = planSkillsForRequest({
      prompt: 'Run the market scanner and check watchlist rankings.',
      activeTask: 'BTCUSDT historical replay review',
      conversationContextTerms: ['replay', 'session'],
      hasChartState: true,
    });
    assert.equal(topicSwitch.primarySkill.skillId, 'market_scanner_discovery');

    const stratPlan = planSkillsForRequest({
      prompt: 'Run a walk-forward backtest strategy with TimeSeriesSplit OOS metrics.',
      hasChartState: true,
    });
    assert.equal(stratPlan.primarySkill.skillId, 'strategy_research');

    const journalPlan = planSkillsForRequest({
      prompt: 'Query my trading journal R-multiples and trade attribution.',
      hasChartState: true,
    });
    assert.equal(journalPlan.primarySkill.skillId, 'journal_research_attribution');

    const structPlan = planSkillsForRequest({
      prompt: 'Analyze BOS, CHoCH, and fair value gaps on this chart.',
      hasChartState: true,
    });
    assert.equal(structPlan.primarySkill.skillId, 'market_structure_price_action');
  });
});

describe('Batch 4.7 — inspect_replay_state, Temporal Integrity & Provenance', () => {
  it('returns bounded past-only snapshot, separates actual vs hypothetical, flags warm-up & gaps, and blocks future leakage', async () => {
    const bars = makeTestBars(40, 15, 10);
    const cutoffTs = bars[20].t;
    const futureTs = bars[30].t;
    const chart = makeTestChart([
      { uid: 'i1', id: 'ema', period: 14, color: '#fff', width: 1, visible: true },
      { uid: 'i2', id: 'ema', period: 200, color: '#0ff', width: 1, visible: true },
    ]);
    const meta = { exchange: 'BINANCE', provider: 'Binance Spot', providerId: 'binance', sourceKind: 'live' } as unknown as AdapterMeta;

    const trades: JournalTradeRecord[] = [
      {
        id: 'tr_actual_past',
        symbol: 'BTCUSDT',
        direction: 'long',
        entryTimestampMs: bars[5].t,
        entryPrice: bars[5].c,
        exitTimestampMs: bars[8].t,
        exitPrice: bars[8].c,
        outcome: 'win',
        realizedPnl: 120,
        positionSize: 1,
        classification: 'actual_imported',
      } as unknown as JournalTradeRecord,
      {
        id: 'tr_hypo_past',
        symbol: 'BTCUSDT',
        direction: 'short',
        entryTimestampMs: bars[10].t,
        entryPrice: bars[10].c,
        outcome: 'open',
        realizedPnl: 0,
        positionSize: 1,
        classification: 'hypothetical_replay',
      } as unknown as JournalTradeRecord,
      {
        id: 'tr_future',
        symbol: 'BTCUSDT',
        direction: 'long',
        entryTimestampMs: futureTs,
        entryPrice: bars[30].c,
        outcome: 'open',
        realizedPnl: 0,
        positionSize: 1,
        classification: 'actual_imported',
      } as unknown as JournalTradeRecord,
    ];

    const annotations: ReplayAnnotation[] = [
      {
        id: 'ann_past',
        timestampMs: bars[12].t,
        symbol: 'BTCUSDT',
        timeframe: '1h',
        category: 'observation',
        title: 'Past obs',
        body: 'Visible note',
        tags: [],
        createdAt: new Date(bars[12].t).toISOString(),
      },
      {
        id: 'ann_future',
        timestampMs: futureTs,
        symbol: 'BTCUSDT',
        timeframe: '1h',
        category: 'observation',
        title: 'Future secret',
        body: 'Must not leak',
        tags: [],
        createdAt: new Date(futureTs).toISOString(),
      },
    ];

    const alertHistory: AlertTriggerEvent[] = [
      {
        id: 'al_past',
        alertId: 'a1',
        alertName: 'Past alert',
        symbol: 'BTCUSDT',
        barTimestampMs: bars[9].t,
        triggeredAtMs: bars[9].t,
        triggerPrice: bars[9].c,
        summary: 'Crossed',
      } as unknown as AlertTriggerEvent,
      {
        id: 'al_future',
        alertId: 'a2',
        alertName: 'Future alert',
        symbol: 'BTCUSDT',
        barTimestampMs: futureTs,
        triggeredAtMs: futureTs,
        triggerPrice: bars[30].c,
        summary: 'Must not leak',
      } as unknown as AlertTriggerEvent,
    ];

    const calendarEvents: CalendarEvent[] = [
      {
        id: 'cal_past',
        timestampMs: bars[11].t,
        impact: 'high',
        currency: 'USD',
        country: 'US',
        title: 'Past CPI',
        actual: '2.7%',
        forecast: '2.6%',
        previous: '2.5%',
      } as unknown as CalendarEvent,
      {
        id: 'cal_future',
        timestampMs: futureTs,
        impact: 'high',
        currency: 'USD',
        country: 'US',
        title: 'Future FOMC',
        actual: '—',
        forecast: '4.5%',
        previous: '4.5%',
      } as unknown as CalendarEvent,
    ];

    const snap = buildReplayInspectionSnapshot({
      replay: {
        active: true,
        playing: false,
        sessionId: 'sess_1',
        currentTimestampMs: cutoffTs,
        speedMs: 210,
        timezone: 'UTC',
      },
      chart,
      meta,
      fullBars: bars,
      activeSession: { id: 'sess_1', name: 'BTC Jan Replay' },
      journalTrades: trades,
      annotations,
      alertHistory,
      calendarEvents,
    });

    assert.equal(snap.status, 'active');
    assert.equal(snap.active, true);
    assert.equal(snap.playing, false);
    assert.equal(snap.speedLabel, '2×');
    assert.equal(snap.activeSessionName, 'BTC Jan Replay');
    assert.equal(snap.coverage.totalBars, 40);
    assert.equal(snap.coverage.visibleBars, 21);
    assert.equal(typeof snap.coverage.visibleBars, 'number');
    assert.equal('bars' in (snap as unknown as Record<string, unknown>), false);
    assert.equal('fullBars' in (snap as unknown as Record<string, unknown>), false);
    assert.equal(snap.gaps.count, 1);
    assert.ok(snap.warmup.pendingCount >= 1, 'EMA 200 must be warming up at bar 21');
    assert.equal(snap.noLookAheadEnforced, true);
    assert.ok(snap.dataSource.datasetFingerprint && snap.dataSource.datasetFingerprint.length > 0);

    // Strictly past-only markers: no future timestamps or titles leaked
    assert.ok(snap.markers.items.every((m) => m.timestampMs <= cutoffTs));
    const joinedTitles = snap.markers.items.map((m) => m.title).join(' | ');
    assert.equal(/Future secret|Future alert|Future FOMC/i.test(joinedTitles), false);
    assert.equal(snap.annotationsPastCount, 1);
    assert.ok(snap.markers.actualHistoricalCount >= 3); // tr_actual_past entry+exit, al_past, cal_past
    assert.ok(snap.markers.hypotheticalReplayCount >= 2); // tr_hypo_past entry, ann_past

    const toolRes = await executeTerminalReadOnlyToolCall({
      toolName: 'inspect_replay_state',
      args: {},
      chart,
      bars,
      replaySnapshot: snap,
    });
    assert.equal(toolRes.ok, true);
    assert.match(toolRes.summary, /Replay ACTIVE/i);
    assert.match(toolRes.summary, /verified_exchange_history=/i);
    assert.match(toolRes.summary, /hypothetical_trades=/i);
  });

  it('reports inactive, no-history, and unavailable snapshot states truthfully without fabricating zeroes', async () => {
    const chart = makeTestChart();
    const bars = makeTestBars(10);

    const inactive = buildReplayInspectionSnapshot({
      replay: { active: false, playing: false, sessionId: null, currentTimestampMs: null, speedMs: 420, timezone: 'UTC' },
      chart,
      meta: null,
      fullBars: bars,
    });
    assert.equal(inactive.status, 'inactive');
    assert.equal(inactive.active, false);
    assert.equal(inactive.currentTimestampMs, null);
    assert.equal(inactive.coverage.currentGapMs, null);

    const empty = buildReplayInspectionSnapshot({
      replay: { active: false, playing: false, sessionId: null, currentTimestampMs: null, speedMs: 420, timezone: 'UTC' },
      chart,
      meta: null,
      fullBars: [],
    });
    assert.equal(empty.status, 'no_history');
    assert.equal(empty.coverage.isInsufficientData, true);
    assert.equal(empty.coverage.coverageStartMs, null);
    assert.equal(empty.dataSource.provider, null);
    assert.equal(empty.dataSource.missingIntervalsCount, null);

    const unavailRes = await executeTerminalReadOnlyToolCall({
      toolName: 'inspect_replay_state',
      args: {},
      chart,
      bars,
      replaySnapshot: null,
    });
    assert.equal(unavailRes.ok, false);
    assert.equal((unavailRes.data as { status: string }).status, 'unavailable');
    assert.equal((unavailRes.data as { unavailable: boolean }).unavailable, true);
    assert.equal((unavailRes.data as { currentTimestampMs: number | null }).currentTimestampMs, null);
  });
});

describe('Batch 4.7 — Expanded control_replay Validation, HMAC Scope & Adapter Execution', () => {
  it('exposes all 13 replay commands in exact parity between server schema and client validator', () => {
    const expected = [
      'start',
      'stop',
      'play',
      'pause',
      'step_forward',
      'step_back',
      'jump_start',
      'jump_end',
      'jump_previous_session',
      'jump_next_session',
      'step_multiple',
      'seek_timestamp',
      'set_speed',
    ];
    const decl = MEVO_CHART_TOOLS.find((t) => t.name === 'control_replay');
    assert.ok(decl);
    const props = decl.parameters.properties as { command?: { enum?: string[] }; speedMs?: { enum?: number[] } };
    assert.deepEqual(props.command?.enum, expected);
    assert.deepEqual(props.speedMs?.enum, REPLAY_SPEED_OPTIONS.map((s) => s.intervalMs));

    for (const cmd of expected) {
      const payload: Record<string, unknown> = { type: 'control_replay', command: cmd };
      if (cmd === 'step_multiple') payload.stepBars = 5;
      if (cmd === 'seek_timestamp') payload.timestampMs = BASE_TS;
      if (cmd === 'set_speed') payload.speedMs = 210;
      const res = validateMevoChatAction(payload);
      assert.equal(res.ok, true, `Expected ${cmd} to validate`);
    }
  });

  it('rejects invalid stepBars, invalid speedMs, and missing/invalid seek_timestamp without clamping', () => {
    assert.equal(validateMevoChatAction({ type: 'control_replay', command: 'step_multiple' }).ok, false);
    assert.equal(validateMevoChatAction({ type: 'control_replay', command: 'step_multiple', stepBars: 0 }).ok, false);
    assert.equal(validateMevoChatAction({ type: 'control_replay', command: 'step_multiple', stepBars: 2.5 }).ok, false);
    assert.equal(validateMevoChatAction({ type: 'control_replay', command: 'step_multiple', stepBars: 501 }).ok, false);
    assert.equal(validateMevoChatAction({ type: 'control_replay', command: 'step_multiple', stepBars: -5 }).ok, true);

    assert.equal(validateMevoChatAction({ type: 'control_replay', command: 'set_speed' }).ok, false);
    assert.equal(validateMevoChatAction({ type: 'control_replay', command: 'set_speed', speedMs: 123 }).ok, false);
    assert.equal(validateMevoChatAction({ type: 'control_replay', command: 'set_speed', speedMs: 210 }).ok, true);

    assert.equal(validateMevoChatAction({ type: 'control_replay', command: 'seek_timestamp' }).ok, false);
    assert.equal(validateMevoChatAction({ type: 'control_replay', command: 'seek_timestamp', timestampMs: -10 }).ok, false);
    assert.equal(validateMevoChatAction({ type: 'control_replay', command: 'seek_timestamp', timestampMs: Number.NaN }).ok, false);
    assert.equal(validateMevoChatAction({ type: 'control_replay', command: 'seek_timestamp', timestampMs: BASE_TS }).ok, true);

    assert.match(summarizeActionLabel({ type: 'control_replay', command: 'step_multiple', stepBars: 5 }), /\+5 bars/);
    assert.match(summarizeActionLabel({ type: 'control_replay', command: 'set_speed', speedMs: 210 }), /2×/);
  });

  it('binds timestampMs, speedMs, and stepBars in canonicalizeActionScope', () => {
    const scopeA = canonicalizeActionScope({ type: 'control_replay', command: 'step_multiple', stepBars: 5 });
    const scopeB = canonicalizeActionScope({ type: 'control_replay', command: 'step_multiple', stepBars: 10 });
    assert.notDeepEqual(scopeA.parameters, scopeB.parameters);
    assert.equal(scopeA.parameters.stepBars, 5);
    assert.equal(
      canonicalizeActionScope({ type: 'control_replay', command: 'set_speed', speedMs: 90 }).parameters.speedMs,
      90
    );
    assert.equal(
      canonicalizeActionScope({ type: 'control_replay', command: 'seek_timestamp', timestampMs: BASE_TS }).parameters.timestampMs,
      BASE_TS
    );
  });

  it('executes extended replay commands via actionExecutor and fails honestly when rejected or disconnected', () => {
    const bars = makeTestBars(60);
    const chart = makeTestChart();
    const calls: Array<{ cmd: string; opts?: { timestampMs?: number; speedMs?: number; stepBars?: number } }> = [];

    const applied = executeValidatedActionBatch(
      [
        { id: 'r1', raw: { type: 'control_replay', command: 'step_multiple', stepBars: 5 } },
        { id: 'r2', raw: { type: 'control_replay', command: 'set_speed', speedMs: 210 } },
        { id: 'r3', raw: { type: 'control_replay', command: 'seek_timestamp', timestampMs: bars[5].t - HOUR_MS * 100 } },
      ],
      {
        getChart: () => chart,
        getBars: () => bars,
        getOverlays: () => ({ showVP: false, showSessions: false, showDrawings: true }),
        autoApply: true,
        enforceAuthorization: false,
      },
      {
        controlReplay: (cmd, opts) => {
          calls.push({ cmd, opts });
          if (cmd === 'seek_timestamp' && opts?.timestampMs !== undefined && opts.timestampMs < bars[0].t) {
            return { ok: false, message: 'Out of coverage; rejected without clamping.' };
          }
          return { ok: true, message: `Executed ${cmd}.` };
        },
      }
    );

    assert.equal(calls.length, 3);
    assert.equal(applied.results[0].status, 'applied');
    assert.equal(applied.results[1].status, 'applied');
    assert.equal(applied.results[2].status, 'failed');
    assert.match(applied.results[2].message, /Out of coverage/i);

    const disconnected = executeValidatedActionBatch(
      [{ id: 'r4', raw: { type: 'control_replay', command: 'jump_start' } }],
      {
        getChart: () => chart,
        getBars: () => bars,
        getOverlays: () => ({ showVP: false, showSessions: false, showDrawings: true }),
        autoApply: true,
        enforceAuthorization: false,
      },
      {}
    );
    assert.equal(disconnected.results[0].status, 'failed');

    // Verify existing replay helpers step and jump sessions accurately
    const stepped = stepReplayTimestamp(bars, bars[10].t, 5);
    assert.equal(stepped?.timestampMs, bars[15].t);
    const prevSess = findSessionJumpTimestamp(bars, bars[40].t, 'prev', 'UTC', 'spot');
    const nextSess = findSessionJumpTimestamp(bars, bars[10].t, 'next', 'UTC', 'spot');
    assert.ok(prevSess != null && prevSess.timestampMs < bars[40].t);
    assert.ok(nextSess != null && nextSess.timestampMs > bars[10].t);
  });
});

describe('Batch 4.7A — Bar-Floor Seek, Session/DST Boundaries, Step Deltas, Unified Start & Readiness', () => {
  it('enforces exact bar-floor seek semantics and rejects out-of-coverage or invalid timestamps without clamping', () => {
    const bars = makeTestBars(30);

    // Exact bar match
    const exact = seekReplayBarTimestamp(bars, bars[10].t);
    assert.equal(exact.ok, true);
    if (exact.ok) {
      assert.equal(exact.resolvedTimestampMs, bars[10].t);
      assert.equal(exact.index, 10);
      assert.equal(exact.adjusted, false);
    }

    // Between bars[10] and bars[11] -> strictly resolves to floor bar[10], NEVER future bars[11]
    const midTs = bars[10].t + 30 * 60_000;
    const between = seekReplayBarTimestamp(bars, midTs);
    assert.equal(between.ok, true);
    if (between.ok) {
      assert.equal(between.resolvedTimestampMs, bars[10].t);
      assert.equal(between.index, 10);
      assert.equal(between.adjusted, true);
      assert.ok(between.resolvedTimestampMs <= midTs);
    }

    // Before first bar -> rejected without clamping
    const before = seekReplayBarTimestamp(bars, bars[0].t - 1);
    assert.equal(before.ok, false);
    if (!before.ok) {
      assert.equal(before.outOfCoverage, true);
    }

    // After final bar -> rejected without clamping
    const after = seekReplayBarTimestamp(bars, bars[bars.length - 1].t + 1);
    assert.equal(after.ok, false);
    if (!after.ok) {
      assert.equal(after.outOfCoverage, true);
    }

    // Empty history & non-finite / negative timestamps rejected
    const emptyRes = seekReplayBarTimestamp([], BASE_TS);
    assert.equal(emptyRes.ok, false);
    assert.equal(seekReplayBarTimestamp(bars, Number.NaN).ok, false);
    assert.equal(seekReplayBarTimestamp(bars, -500).ok, false);
  });

  it('handles session jumps across boundaries, missing sessions, DST transitions, and equity vs crypto sessions', () => {
    const bars = makeTestBars(48); // 2 full days
    // At earliest bar -> no previous session (null)
    assert.equal(findSessionJumpTimestamp(bars, bars[0].t, 'prev', 'UTC', 'spot'), null);
    // At latest session -> no next session (null)
    assert.equal(findSessionJumpTimestamp(bars, bars[bars.length - 1].t, 'next', 'UTC', 'spot'), null);

    // Middle -> both prev and next resolve cleanly
    const prevMid = findSessionJumpTimestamp(bars, bars[30].t, 'prev', 'UTC', 'spot');
    const nextMid = findSessionJumpTimestamp(bars, bars[10].t, 'next', 'UTC', 'spot');
    assert.ok(prevMid && prevMid.timestampMs < bars[30].t);
    assert.ok(nextMid && nextMid.timestampMs > bars[10].t);

    // DST spring-forward boundary in America/New_York (2025-03-09 02:00 jumps to 03:00 EDT)
    const dstStart = Date.UTC(2025, 2, 8, 12, 0, 0);
    const dstBars: Bar[] = [];
    for (let i = 0; i < 60; i++) {
      const t = dstStart + i * HOUR_MS;
      dstBars.push({
        t,
        o: 500 + i,
        h: 505 + i,
        l: 495 + i,
        c: 502 + i,
        v: 1000,
        buyVol: 500,
        sellVol: 500,
        delta: 0,
        isClosed: true,
      });
    }
    const nySpringPrev = findSessionJumpTimestamp(dstBars, dstBars[45].t, 'prev', 'America/New_York', 'equity');
    const nySpringNext = findSessionJumpTimestamp(dstBars, dstBars[5].t, 'next', 'America/New_York', 'equity');
    assert.ok(nySpringPrev && nySpringPrev.timestampMs < dstBars[45].t);
    assert.ok(nySpringNext && nySpringNext.timestampMs > dstBars[5].t);

    // DST fall-back boundary in America/New_York (2025-11-02)
    const fallStart = Date.UTC(2025, 10, 1, 12, 0, 0);
    const fallBars: Bar[] = [];
    for (let i = 0; i < 60; i++) {
      const t = fallStart + i * HOUR_MS;
      fallBars.push({
        t,
        o: 500 + i,
        h: 505 + i,
        l: 495 + i,
        c: 502 + i,
        v: 1000,
        buyVol: 500,
        sellVol: 500,
        delta: 0,
        isClosed: true,
      });
    }
    const nyFallPrev = findSessionJumpTimestamp(fallBars, fallBars[45].t, 'prev', 'America/New_York', 'equity');
    const nyFallNext = findSessionJumpTimestamp(fallBars, fallBars[5].t, 'next', 'America/New_York', 'equity');
    assert.ok(nyFallPrev && nyFallPrev.timestampMs < fallBars[45].t);
    assert.ok(nyFallNext && nyFallNext.timestampMs > fallBars[5].t);
  });

  it('tracks exact stepping displacement, partial boundary clamping, and zero-movement refusal', () => {
    const bars = makeTestBars(20);

    const f1 = stepReplayDelta(bars, bars[10].t, 1);
    assert.equal(f1.ok, true);
    if (f1.ok) {
      assert.equal(f1.movedBars, 1);
      assert.equal(f1.timestampMs, bars[11].t);
      assert.equal(f1.partial, false);
    }

    const b1 = stepReplayDelta(bars, bars[10].t, -1);
    assert.equal(b1.ok, true);
    if (b1.ok) {
      assert.equal(b1.movedBars, -1);
      assert.equal(b1.timestampMs, bars[9].t);
      assert.equal(b1.partial, false);
    }

    const m5 = stepReplayDelta(bars, bars[5].t, 5);
    assert.equal(m5.ok, true);
    if (m5.ok) {
      assert.equal(m5.movedBars, 5);
      assert.equal(m5.timestampMs, bars[10].t);
    }

    const bm5 = stepReplayDelta(bars, bars[10].t, -5);
    assert.equal(bm5.ok, true);
    if (bm5.ok) {
      assert.equal(bm5.movedBars, -5);
      assert.equal(bm5.timestampMs, bars[5].t);
    }

    // Partial forward step at boundary
    const partialEnd = stepReplayDelta(bars, bars[17].t, 5);
    assert.equal(partialEnd.ok, true);
    if (partialEnd.ok) {
      assert.equal(partialEnd.movedBars, 2);
      assert.equal(partialEnd.partial, true);
      assert.equal(partialEnd.boundaryHit, 'end');
    }

    // Partial backward step at boundary
    const partialStart = stepReplayDelta(bars, bars[2].t, -5);
    assert.equal(partialStart.ok, true);
    if (partialStart.ok) {
      assert.equal(partialStart.movedBars, -2);
      assert.equal(partialStart.partial, true);
      assert.equal(partialStart.boundaryHit, 'start');
    }

    // Zero movement at first/last bar -> must refuse (ok === false, movedBars === 0)
    const stuckStart = stepReplayDelta(bars, bars[0].t, -1);
    assert.equal(stuckStart.ok, false);
    assert.equal(stuckStart.movedBars, 0);
    assert.equal(stuckStart.boundaryHit, 'start');

    const stuckEnd = stepReplayDelta(bars, bars[bars.length - 1].t, 1);
    assert.equal(stuckEnd.ok, false);
    assert.equal(stuckEnd.movedBars, 0);
    assert.equal(stuckEnd.boundaryHit, 'end');
  });

  it('computes identical unified replay start position for UI launch and AI start', () => {
    const bars80 = makeTestBars(80);
    const start80 = computeReplayStartPosition(bars80);
    assert.deepEqual(start80, {
      index: 30,
      timestampMs: bars80[30].t,
      startTimestampMs: bars80[0].t,
    });

    const bars20 = makeTestBars(20);
    const start20 = computeReplayStartPosition(bars20);
    assert.deepEqual(start20, {
      index: 14,
      timestampMs: bars20[14].t,
      startTimestampMs: bars20[0].t,
    });

    assert.equal(computeReplayStartPosition([]), null);
  });

  it('propagates unavailable vs verified vs failed runtime readiness states honestly without false completion', () => {
    const plan = planSkillsForRequest({
      prompt: 'Inspect current replay state.',
      hasChartState: true,
    });
    assert.equal(plan.primarySkill.skillId, 'market_replay_intelligence');

    // 1. Unavailable snapshot provider -> NEVER completed / verified
    const unavailSnapshot = buildCapabilityReadinessSnapshot(plan, null, {
      toolObservations: [
        {
          toolName: 'inspect_replay_state',
          kind: 'research',
          status: 'unavailable',
          ok: false,
        },
      ],
    });
    const unavailEntry = unavailSnapshot.entries.find((e) => e.skillId === 'market_replay_intelligence')!;
    assert.equal(unavailEntry.executionState, 'unavailable');
    assert.equal(unavailEntry.validationStatus, 'unavailable');
    assert.equal(unavailEntry.evidenceSupportLevel, 'Unsupported or unavailable');

    const runtimeUnavail = buildRuntimeCapabilityReadinessSnapshot({
      previousSnapshot: unavailSnapshot,
      toolObservations: [
        {
          toolName: 'inspect_replay_state',
          kind: 'research',
          status: 'unavailable',
          ok: false,
        },
      ],
    });
    assert.ok(runtimeUnavail);
    const rtUnavailEntry = runtimeUnavail.entries.find((e) => e.skillId === 'market_replay_intelligence')!;
    assert.equal(rtUnavailEntry.executionState, 'unavailable');
    assert.equal(rtUnavailEntry.validationStatus, 'unavailable');
    assert.equal(rtUnavailEntry.evidenceSupportLevel, 'Unsupported or unavailable');

    // 2. Failed inspect_replay_state -> failed, never completed
    const failedSnap = buildCapabilityReadinessSnapshot(plan, null, {
      toolObservations: [
        {
          toolName: 'inspect_replay_state',
          kind: 'research',
          status: 'failed',
          ok: false,
        },
      ],
    });
    const failedEntry = failedSnap.entries.find((e) => e.skillId === 'market_replay_intelligence')!;
    assert.equal(failedEntry.executionState, 'failed');
    assert.equal(failedEntry.evidenceSupportLevel, 'Not assessed');

    // 3. Verified active/inactive/no_history inspection -> completed & Strongly supported
    const okSnap = buildCapabilityReadinessSnapshot(plan, null, {
      toolObservations: [
        {
          toolName: 'inspect_replay_state',
          kind: 'research',
          status: 'inspected',
          ok: true,
        },
      ],
    });
    const okEntry = okSnap.entries.find((e) => e.skillId === 'market_replay_intelligence')!;
    assert.equal(okEntry.executionState, 'completed');
    assert.equal(okEntry.validationStatus, 'verified');
    assert.equal(okEntry.evidenceSupportLevel, 'Strongly supported');
  });

  it('strictly separates manual_historical, actual_imported, hypothetical_replay, and annotations with no-lookahead', () => {
    const bars = makeTestBars(30);
    const cutoffTs = bars[15].t;
    const futureTs = bars[25].t;
    const chart = makeTestChart();

    const trades: JournalTradeRecord[] = [
      {
        id: 't_imported',
        symbol: 'BTCUSDT',
        direction: 'long',
        entryTimestampMs: bars[4].t,
        entryPrice: bars[4].c,
        outcome: 'open',
        realizedPnl: 0,
        positionSize: 1,
        classification: 'actual_imported',
      } as unknown as JournalTradeRecord,
      {
        id: 't_manual',
        symbol: 'BTCUSDT',
        direction: 'short',
        entryTimestampMs: bars[6].t,
        entryPrice: bars[6].c,
        outcome: 'open',
        realizedPnl: 0,
        positionSize: 1,
        classification: 'manual_historical',
      } as unknown as JournalTradeRecord,
      {
        id: 't_hypo',
        symbol: 'BTCUSDT',
        direction: 'long',
        entryTimestampMs: bars[8].t,
        entryPrice: bars[8].c,
        outcome: 'open',
        realizedPnl: 0,
        positionSize: 1,
        classification: 'hypothetical_replay',
      } as unknown as JournalTradeRecord,
      {
        id: 't_future_manual',
        symbol: 'BTCUSDT',
        direction: 'long',
        entryTimestampMs: futureTs,
        entryPrice: bars[25].c,
        outcome: 'open',
        realizedPnl: 0,
        positionSize: 1,
        classification: 'manual_historical',
      } as unknown as JournalTradeRecord,
    ];

    const annotations: ReplayAnnotation[] = [
      {
        id: 'a_obs',
        timestampMs: bars[10].t,
        symbol: 'BTCUSDT',
        timeframe: '1h',
        category: 'observation',
        title: 'Support bounce',
        body: 'Note',
        tags: [],
        createdAt: new Date(bars[10].t).toISOString(),
      },
      {
        id: 'a_struct',
        timestampMs: bars[11].t,
        symbol: 'BTCUSDT',
        timeframe: '1h',
        category: 'structure',
        title: 'BOS level',
        body: 'Structure note',
        tags: [],
        createdAt: new Date(bars[11].t).toISOString(),
      },
    ];

    const snap = buildReplayInspectionSnapshot({
      replay: {
        active: true,
        playing: false,
        sessionId: null,
        currentTimestampMs: cutoffTs,
        speedMs: 420,
        timezone: 'UTC',
      },
      chart,
      meta: null,
      fullBars: bars,
      journalTrades: trades,
      annotations,
      alertHistory: [
        {
          id: 'al_1',
          alertId: 'a1',
          alertName: 'Breakout alert',
          symbol: 'BTCUSDT',
          barTimestampMs: bars[7].t,
          triggeredAtMs: bars[7].t,
          triggerPrice: bars[7].c,
          summary: 'Hit',
        } as unknown as AlertTriggerEvent,
      ],
      calendarEvents: [
        {
          id: 'cal_1',
          timestampMs: bars[9].t,
          impact: 'high',
          currency: 'USD',
          country: 'US',
          title: 'PMI',
          actual: '51.0',
          forecast: '50.5',
          previous: '50.2',
        } as unknown as CalendarEvent,
      ],
    });

    assert.equal(snap.markers.actualImportedTradesCount, 1);
    assert.equal(snap.markers.manualHistoricalTradesCount, 1);
    assert.equal(snap.markers.hypotheticalReplayTradesCount, 1);
    assert.equal(snap.markers.replayAnnotationsCount, 1);
    assert.equal(snap.markers.structureObservationsCount, 1);
    assert.equal(snap.markers.historicalAlertsCount, 1);
    assert.equal(snap.markers.historicalEconomicEventsCount, 1);
    // manual_historical & hypothetical_replay MUST be excluded from verifiedExchangeHistoryCount
    assert.equal(snap.markers.verifiedExchangeHistoryCount, 3);
    assert.ok(snap.markers.items.every((m) => m.timestampMs <= cutoffTs));
  });

  it('routes natural-language replay prompts and read-only questions end-to-end without false tool leakage', () => {
    const actionPrompts = [
      'Start replay on this chart.',
      'Pause it.',
      'Go back one.',
      'Move forward five candles.',
      "Take me to yesterday's session.",
      'Jump to the beginning.',
      'Go to the last candle.',
      'Make it run twice as fast.',
      'Seek to 14 December at 10:30.',
    ];
    for (const p of actionPrompts) {
      const res = runProdPipeline(p, {
        activeTask: 'BTCUSDT historical replay review',
        conversationContextTerms: ['replay', 'session'],
      });
      assert.equal(res.rawIntent, 'chart_action', `Expected chart_action for "${p}", got ${res.rawIntent}`);
      assert.equal(res.isReadOnlyQuestion, false, `"${p}" must not become read-only`);
      assert.equal(res.plan.primarySkill.skillId, 'market_replay_intelligence', `Skill mismatch for "${p}"`);
      assert.equal(
        res.effectiveTools.permittedExecutionToolNames.includes('control_replay'),
        true,
        `"${p}" must permit control_replay`
      );
    }

    // Even when a user recently discussed an indicator, "Make it run twice as fast." must stay replay control
    const speedWithRecentIndicator = interpretUserPromptDeterministic({
      prompt: 'Make it run twice as fast.',
      hasAttachment: false,
      conversationMemory: {
        chartReferences: {
          lastIndicatorId: 'ema',
        },
      },
    });
    assert.notEqual(speedWithRecentIndicator.primaryIntent, 'modify_indicator');

    const readOnlyPrompts = [
      'What was the last confirmed candle?',
      'How much data is available before this candle?',
      'Are any indicators still warming up?',
    ];
    for (const p of readOnlyPrompts) {
      const res = runProdPipeline(p);
      assert.equal(res.isReadOnlyQuestion, true, `"${p}" must remain read-only`);
      assert.equal(res.isActionRequest, false, `"${p}" must not trigger action mode`);
      assert.equal(res.plan.primarySkill.skillId, 'market_replay_intelligence', `Skill mismatch for "${p}"`);
      assert.equal(
        res.effectiveTools.permittedExecutionToolNames.includes('inspect_replay_state'),
        true,
        `"${p}" must permit inspect_replay_state`
      );
      assert.equal(
        res.effectiveTools.permittedExecutionToolNames.includes('control_replay'),
        false,
        `"${p}" must NOT permit control_replay`
      );
    }
  });
});

