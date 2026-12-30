/**
 * MEVO CHARTS — Batch 4.4A Verification Suite
 * Full-Terminal Specialist Intelligence, Domain J Engineering Knowledge,
 * Confirmation-Gated Terminal Mutations, Multi-Anchor Drawings & 15 Chart Types.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MEVO_CHART_TOOLS,
  MEVO_READONLY_TOOLS,
  READONLY_TERMINAL_TOOL_NAMES,
  mapToolCallToActionPayload,
} from '../server/aiTools.ts';
import { executeValidatedActionBatch } from '../src/engine/ai/actionExecutor.ts';
import {
  doesActionRequireApproval,
  resolveDrawingFromActionStrict,
  validateMevoChatAction,
} from '../src/engine/ai/chatActions.ts';
import { executeResearchToolCall } from '../src/engine/ai/researchToolExecutor.ts';
import {
  MEVO_AI_SKILLS,
  REQUIRED_SKILL_IDS,
  planSkillsForRequest,
  resolveEffectiveSkillTools,
  validateSkillRegistryIntegrity,
} from '../src/engine/ai/skills/index.ts';
import {
  executeLogJournalEntryAction,
  executeManageAlertAction,
  executeManageWorkspaceSettingsAction,
} from '../src/engine/ai/terminalToolExecutor.ts';
import { CHART_TYPE_DOCS } from '../src/engine/chartTypes.ts';
import { DRAWING_TOOL_CATALOG } from '../src/engine/drawings/catalog.ts';
import {
  KNOWLEDGE_DOMAINS,
  buildKnowledgeRagPacket,
  getKnowledgeStats,
} from '../src/engine/knowledge/index.ts';
import type { Bar, ChartConfig, DrawingObject } from '../src/types/mevo.ts';

function makeSyntheticBars(count = 60, synthetic = false): Bar[] {
  const bars: Bar[] = [];
  const start = Date.UTC(2025, 0, 1);
  let price = 100;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * 0.45) * 4;
    const o = price;
    const c = price + wave * 0.3 + (i % 2 === 0 ? 0.8 : -0.6);
    const h = Math.max(o, c) + 1.4;
    const l = Math.min(o, c) - 1.4;
    price = c;
    bars.push({
      t: start + i * 3_600_000,
      o,
      h,
      l,
      c,
      v: 1000 + i * 10,
      buyVol: synthetic ? 500 : 600,
      sellVol: synthetic ? 500 : 400,
      delta: synthetic ? 0 : 200,
      ...(synthetic ? { sourceLayer: 'synthetic' as const, volumeClass: 'SYNTHETIC_DEMO' as const } : {}),
    });
  }
  return bars;
}

function makeChart(overrides: Partial<ChartConfig> = {}): ChartConfig {
  return {
    id: 'c_test',
    symbol: 'BTCUSDT',
    tf: '1h',
    type: 'candle',
    marketType: 'spot',
    indicators: [],
    drawings: [],
    autoScale: true,
    logScale: false,
    showFootprint: false,
    ...overrides,
  } as ChartConfig;
}

describe('Batch 4.4A — Skill Registry, Routing & Domain J Integrity', () => {
  it('preserves all 11 required skills alongside 6 additive terminal/engineering skills', () => {
    const audit = validateSkillRegistryIntegrity();
    assert.equal(audit.ok, true, audit.errors.join('; '));
    assert.equal(REQUIRED_SKILL_IDS.length, 11);
    assert.equal(MEVO_AI_SKILLS.length, 17);
    for (const id of REQUIRED_SKILL_IDS) {
      assert.ok(MEVO_AI_SKILLS.some((s) => s.skillId === id), `Missing required skill ${id}`);
    }
    const additiveIds = [
      'alerts_monitoring',
      'market_scanner_discovery',
      'journal_research_attribution',
      'macro_calendar_fundamentals',
      'workspace_settings_docking',
      'mevo_software_engineering',
    ];
    for (const id of additiveIds) {
      assert.ok(MEVO_AI_SKILLS.some((s) => s.skillId === id), `Missing additive skill ${id}`);
    }
  });

  it('routes terminal and engineering prompts to the matching specialist skill within prompt budget', () => {
    const cases: Array<{ prompt: string; expected: string }> = [
      { prompt: 'Show my active alerts and supported alert conditions', expected: 'alerts_monitoring' },
      { prompt: 'Run the market scanner and discover available instruments', expected: 'market_scanner_discovery' },
      { prompt: 'Check my trading journal win rate and saved intelligence hub packages', expected: 'journal_research_attribution' },
      { prompt: 'Check economic calendar events, funding rate health, and fundamentals snapshot', expected: 'macro_calendar_fundamentals' },
      { prompt: 'Show my saved workspaces, templates, and dock module locations', expected: 'workspace_settings_docking' },
      { prompt: 'Explain MEVO Charts architecture, Biome linting, node:test suite, and MEVO Script v1.0', expected: 'mevo_software_engineering' },
    ];
    for (const tc of cases) {
      const plan = planSkillsForRequest({
        prompt: tc.prompt,
        isActionFastPath: false,
        hasChartState: true,
      });
      assert.equal(
        plan.primarySkill.skillId,
        tc.expected,
        `Prompt "${tc.prompt}" routed to ${plan.primarySkill.skillId} instead of ${tc.expected}`
      );
      assert.ok(
        plan.promptGuidanceBlock.length <= 2100,
        `Guidance block exceeded 2100 chars (${plan.promptGuidanceBlock.length}) for ${tc.expected}`
      );
    }
  });

  it('includes Domain J (terminal_architecture) with anti-hallucination stack rules and 82 drawing catalog count', () => {
    const stats = getKnowledgeStats();
    assert.equal(stats.totalDomains, 10);
    assert.ok(KNOWLEDGE_DOMAINS.some((d) => d.id === 'terminal_architecture'));

    const rag = buildKnowledgeRagPacket('MEVO Charts canvas renderer testing linter MEVO Script', {
      preferredDomains: ['terminal_architecture'],
      maxResults: 4,
    });
    const combined = rag.hits.map((h) => `${h.entry.title} ${h.entry.summary} ${h.entry.mevoImplementationNotes || ''}`).join(' ');
    assert.match(combined, /Canvas 2D/i);
    assert.match(combined, /node:test/i);
    assert.match(combined, /Biome/i);
    assert.match(combined, /MEVO Script v1\.0/i);

    assert.equal(DRAWING_TOOL_CATALOG.length, 82);
    const drawRag = buildKnowledgeRagPacket('drawing catalog families overview', {
      preferredDomains: ['drawings'],
      maxResults: 3,
    });
    const drawCombined = drawRag.hits.map((h) => `${h.entry.summary} ${h.entry.mevoImplementationNotes || ''}`).join(' ');
    assert.match(drawCombined, /82/);
    assert.doesNotMatch(drawCombined, /\b58 implemented/i);
  });
});

describe('Batch 4.4A — Read-Only vs Confirmation-Gated Permission Separation', () => {
  it('registers all 37 tools, routes 10 read-only terminal tools through research dispatch, and excludes mutations from read-only set', () => {
    assert.equal(MEVO_CHART_TOOLS.length, 37);
    assert.equal(READONLY_TERMINAL_TOOL_NAMES.size, 10);
    for (const name of READONLY_TERMINAL_TOOL_NAMES) {
      assert.ok(MEVO_READONLY_TOOLS.some((t) => t.name === name), `Read-only set missing ${name}`);
      const mapped = mapToolCallToActionPayload(name, {});
      assert.equal(mapped.kind, 'research', `${name} should route via research dispatch`);
    }
    const gatedMutations = ['modify_drawing', 'manage_alert', 'log_journal_entry', 'manage_workspace_settings'];
    for (const mut of gatedMutations) {
      assert.equal(MEVO_READONLY_TOOLS.some((t) => t.name === mut), false, `Mutation ${mut} must never appear in MEVO_READONLY_TOOLS`);
      assert.equal(mapToolCallToActionPayload(mut, {}).kind, 'action');
    }
  });

  it('blocks all mutation tools on read-only turns and always requires approval for alert/journal/workspace mutations', () => {
    const plan = planSkillsForRequest({
      prompt: 'Inspect my alerts and explain why my RSI alert did not trigger',
      isActionFastPath: false,
      hasChartState: true,
    });
    const res = resolveEffectiveSkillTools({
      plan,
      isReadOnlyQuestion: true,
      isClarificationTurn: false,
      isStrategyResearchTurn: false,
      baseIntent: 'explain',
    });
    assert.equal(res.exposedToolNames.includes('manage_alert'), false);
    assert.equal(res.exposedToolNames.includes('log_journal_entry'), false);
    assert.equal(res.exposedToolNames.includes('manage_workspace_settings'), false);
    assert.equal(res.exposedToolNames.includes('modify_drawing'), false);

    assert.equal(doesActionRequireApproval({ type: 'manage_alert', operation: 'create', price: 95000 }, { autoApply: true }), true);
    assert.equal(doesActionRequireApproval({ type: 'log_journal_entry', operation: 'create_note', title: 'T', body: 'B' }, { autoApply: true }), true);
    assert.equal(doesActionRequireApproval({ type: 'manage_workspace_settings', operation: 'set_dock_location', dockModule: 'scanner', dockLocation: 'floating' }, { autoApply: true }), true);
  });

  it('requires explicit confirmation before executing manage_alert / log_journal_entry / manage_workspace_settings', () => {
    const chart = makeChart();
    const batch = executeValidatedActionBatch(
      [
        { id: 'a1', action: { type: 'manage_alert', operation: 'create', symbol: 'BTCUSDT', price: 95000 } },
        { id: 'a2', action: { type: 'log_journal_entry', operation: 'create_trade', symbol: 'BTCUSDT', entryPrice: 90000, positionSize: 0.5 } },
        { id: 'a3', action: { type: 'manage_workspace_settings', operation: 'set_dock_location', dockModule: 'scanner', dockLocation: 'floating' } },
      ],
      {
        getChart: () => chart,
        getBars: () => makeSyntheticBars(30),
        getOverlays: () => ({}),
        autoApply: true,
      },
      {}
    );
    assert.equal(batch.overallStatus, 'awaiting_approval');
    assert.equal(batch.awaitingApprovalCount, 3);
    assert.equal(batch.appliedCount, 0);

    // Direct helper rejects missing explicit trade prices/sizes (no fabrication)
    const badTrade = executeLogJournalEntryAction({ operation: 'create_trade', symbol: 'BTCUSDT' }, { symbol: 'BTCUSDT', tf: '1h' });
    assert.equal(badTrade.ok, false);
    const badAlert = executeManageAlertAction({ operation: 'create', symbol: 'BTCUSDT' }, { symbol: 'BTCUSDT', tf: '1h' });
    assert.equal(badAlert.ok, false);
    const badDock = executeManageWorkspaceSettingsAction({ operation: 'set_dock_location', dockModule: 'scanner', dockLocation: 'docked' });
    assert.equal(badDock.ok, true);
  });
});

describe('Batch 4.4A — Real Module Executors & Provenance Honesty', () => {
  it('inspects all 53 alert conditions, 10 scanner templates, baseline fundamentals disclosure, and unavailable FX/synthetic order-flow', async () => {
    const spotBars = makeSyntheticBars(60, false);
    const chart = makeChart({ marketType: 'spot' });

    const alertsRes = await executeResearchToolCall({ toolName: 'inspect_alerts', args: {}, chart, bars: spotBars });
    assert.equal(alertsRes.ok, true);
    assert.equal(alertsRes.data.conditionCatalogTotal, 53);

    const scannerRes = await executeResearchToolCall({ toolName: 'inspect_scanner_state', args: {}, chart, bars: spotBars });
    assert.equal(scannerRes.ok, true);
    assert.equal(scannerRes.data.builtinTemplateCount, 10);
    assert.ok(Number(scannerRes.data.metricCatalogTotal) > 20);

    const fundRes = await executeResearchToolCall({ toolName: 'query_fundamentals', args: { symbol: 'BTCUSDT' }, chart, bars: spotBars });
    assert.equal(fundRes.ok, true);
    assert.equal(fundRes.data.isBaselineSnapshot, true);
    assert.match(String(fundRes.data.freshnessDisclosure), /2024-12-20|baseline snapshot/i);

    const fxOfRes = await executeResearchToolCall({
      toolName: 'inspect_orderflow_state',
      args: {},
      chart: makeChart({ symbol: 'EURUSD', marketType: 'forex' }),
      bars: spotBars,
    });
    assert.equal(fxOfRes.ok, true);
    assert.equal(fxOfRes.data.orderFlowStatus, 'UNAVAILABLE');
    assert.equal(fxOfRes.data.cvdStatus, 'UNAVAILABLE');
    assert.equal(fxOfRes.data.liveDomStatus, 'UNAVAILABLE');

    const synthOfRes = await executeResearchToolCall({
      toolName: 'inspect_orderflow_state',
      args: {},
      chart: makeChart({ symbol: 'SIM', marketType: 'synthetic' }),
      bars: makeSyntheticBars(60, true),
    });
    assert.equal(synthOfRes.ok, true);
    assert.equal(synthOfRes.data.orderFlowStatus, 'UNAVAILABLE');

    const calRes = await executeResearchToolCall({ toolName: 'query_calendar_funding', args: {}, chart, bars: spotBars });
    assert.equal(calRes.ok, true);
    assert.ok(calRes.data.calendarFeedHealth);
    assert.ok(calRes.data.fundingHealth);

    const discRes = await executeResearchToolCall({ toolName: 'discover_instruments', args: { query: 'BTC' }, chart, bars: spotBars });
    assert.equal(discRes.ok, true);
    assert.equal(typeof discRes.data.offline, 'boolean');

    const hubRes = await executeResearchToolCall({ toolName: 'inspect_intelligence_hub', args: {}, chart, bars: spotBars });
    assert.equal(hubRes.ok, true);
    assert.equal(typeof hubRes.data.totalPackages, 'number');

    const wsRes = await executeResearchToolCall({ toolName: 'inspect_workspace_settings', args: {}, chart, bars: spotBars });
    assert.equal(wsRes.ok, true);
    assert.ok(Number(wsRes.data.templateCount) >= 2);
  });
});

describe('Batch 4.4A — All 15 Chart Types, Multi-Anchor Drawings & modify_drawing', () => {
  it('validates all 15 chart types from CHART_TYPE_DOCS', () => {
    assert.equal(CHART_TYPE_DOCS.length, 15);
    for (const doc of CHART_TYPE_DOCS) {
      const check = validateMevoChatAction({ type: 'set_chart', chartType: doc.id });
      assert.equal(check.ok, true, `chartType "${doc.id}" should be valid`);
    }
  });

  it('supports multi-anchor points (pitchfork / fib_proj) and verified modify_drawing execution', () => {
    const bars = makeSyntheticBars(60, false);
    const pitchValid = validateMevoChatAction({
      type: 'add_drawing',
      tool: 'pitchfork',
      points: [
        { barOffset: -40, price: 'low' },
        { barOffset: -25, price: 'high' },
        { barOffset: -10, price: 'low' },
      ],
    });
    assert.equal(pitchValid.ok, true);
    if (pitchValid.ok && pitchValid.action.type === 'add_drawing') {
      const resolved = resolveDrawingFromActionStrict(pitchValid.action, bars, 42);
      assert.equal(resolved.ok, true);
      if (resolved.ok) {
        assert.equal(resolved.drawing.points?.length, 3);
      }
    }

    const fibProjValid = validateMevoChatAction({
      type: 'add_drawing',
      tool: 'fib_proj',
      points: [
        { barOffset: -35, price: 'low' },
        { barOffset: -20, price: 'high' },
        { barOffset: -8, price: 'low' },
      ],
    });
    assert.equal(fibProjValid.ok, true);

    const existingDrawing: DrawingObject = {
      id: 77,
      tool: 'trend',
      i1: 10,
      p1: 100,
      i2: 30,
      p2: 110,
      color: '#2563EB',
      lineWidth: 1.5,
      lineStyle: 'solid',
      visible: true,
      locked: false,
    };
    const chart = makeChart({ drawings: [existingDrawing] });
    const modBatch = executeValidatedActionBatch(
      [
        {
          id: 'mod_1',
          action: {
            type: 'modify_drawing',
            drawingId: 77,
            color: '#F59E0B',
            lineWidth: 2.5,
            lineStyle: 'dashed',
            text: 'Key Trendline',
          },
        },
      ],
      {
        getChart: () => chart,
        getBars: () => bars,
        getOverlays: () => ({}),
        autoApply: true,
      },
      {
        modifyDrawing: (drawingId, patch) => {
          const d = chart.drawings.find((item) => item.id === drawingId);
          if (d) Object.assign(d, patch);
        },
      }
    );
    assert.equal(modBatch.overallStatus, 'applied');
    assert.equal(chart.drawings[0].color, '#F59E0B');
    assert.equal(chart.drawings[0].lineWidth, 2.5);
    assert.equal(chart.drawings[0].lineStyle, 'dashed');
    assert.equal(chart.drawings[0].text, 'Key Trendline');
  });
});
