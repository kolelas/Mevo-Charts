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
  it('registers all 18 canonical skills as required in registry integrity validation', () => {
    const audit = validateSkillRegistryIntegrity();
    assert.equal(audit.ok, true, audit.errors.join('; '));
    assert.equal(REQUIRED_SKILL_IDS.length, 18);
    assert.equal(MEVO_AI_SKILLS.length, 18);
    for (const id of REQUIRED_SKILL_IDS) {
      assert.ok(MEVO_AI_SKILLS.some((s) => s.skillId === id), `Missing required skill ${id}`);
    }
    const terminalIds = [
      'alerts_monitoring',
      'market_scanner_discovery',
      'journal_research_attribution',
      'macro_calendar_fundamentals',
      'workspace_settings_docking',
      'mevo_software_engineering',
    ];
    for (const id of terminalIds) {
      assert.ok(
        REQUIRED_SKILL_IDS.includes(id as (typeof REQUIRED_SKILL_IDS)[number]),
        `Terminal skill ${id} must be mandatory in REQUIRED_SKILL_IDS`
      );
      assert.ok(MEVO_AI_SKILLS.some((s) => s.skillId === id), `Missing terminal skill ${id}`);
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
  it('registers all 38 tools, routes 11 read-only terminal tools through research dispatch, and excludes mutations from read-only set', () => {
    assert.equal(MEVO_CHART_TOOLS.length, 38);
    assert.equal(READONLY_TERMINAL_TOOL_NAMES.size, 11);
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
    const disconnectedDock = executeManageWorkspaceSettingsAction({ operation: 'set_dock_location', dockModule: 'scanner', dockLocation: 'docked' });
    assert.equal(disconnectedDock.ok, false);
    assert.match(disconnectedDock.message, /application handler is not connected/i);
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
    assert.match(String(fxOfRes.data.liveDomStatus), /^UNAVAILABLE/);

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

// ============================================================================
// BATCH 4.4A CORRECTION PASS — Live Integration & Verification Regression Suite
// ============================================================================

import {
  DEFAULT_NOTIFICATION_PREFS,
  createConditionGroup,
  createConditionLeaf,
} from '../src/engine/alerts/catalog.ts';
import { AlertEngineManager } from '../src/engine/alerts/manager.ts';
import type { AlertStorageAdapter, InstitutionalAlert } from '../src/engine/alerts/types.ts';
import {
  JOURNAL_NOTES_KEY,
  JOURNAL_TRADES_KEY,
} from '../src/engine/journal/storage.ts';
import { JOURNAL_SCHEMA_VERSION, type JournalTradeRecord } from '../src/engine/journal/types.ts';
import type { MarketDataAdapter } from '../src/engine/marketData.ts';
import { MarketScannerEngine } from '../src/engine/scanner/scannerEngine.ts';
import { computeDomAnalytics } from '../src/engine/orderflow/domEngine.ts';
import type { NormalizedTrade, SymbolMetadata, Ticker24h } from '../src/types/mevo.ts';

function createMemoryAlertStorage(): AlertStorageAdapter {
  let alerts: InstitutionalAlert[] = [];
  let history: never[] = [];
  let notifications: never[] = [];
  let preferences = { ...DEFAULT_NOTIFICATION_PREFS };
  return {
    kind: 'memory',
    loadAll: () => ({
      alerts: [...alerts],
      history: [...history],
      notifications: [...notifications],
      preferences,
      migratedLegacyCount: 0,
    }),
    saveAlerts: (next) => {
      alerts = [...next];
      return { ok: true };
    },
    saveHistory: (next) => {
      history = [...next] as never[];
      return { ok: true };
    },
    saveNotifications: (next) => {
      notifications = [...next] as never[];
      return { ok: true };
    },
    savePreferences: (next) => {
      preferences = { ...next };
      return { ok: true };
    },
  };
}

function createMemoryLocalStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

describe('Batch 4.4A Correction Pass — A. Drawing Verification & Ambiguity Guards', () => {
  it('verifies all 11 drawing patch fields and fails when handler drops a field', () => {
    const base: DrawingObject = {
      id: 101,
      tool: 'rect',
      i1: 5,
      p1: 100,
      i2: 20,
      p2: 112,
      color: '#2563EB',
      lineWidth: 1,
      lineStyle: 'solid',
      visible: true,
      locked: false,
    };
    const chart = makeChart({ drawings: [base] });
    const fullBatch = executeValidatedActionBatch(
      [
        {
          id: 'd_all',
          action: {
            type: 'modify_drawing',
            drawingId: 101,
            color: '#EF4444',
            fillColor: '#10B981',
            fillOpacity: 0.35,
            lineWidth: 3,
            lineStyle: 'dotted',
            text: 'Supply',
            name: 'H1 Supply',
            visible: false,
            locked: true,
            extendLeft: true,
            extendRight: true,
          },
        },
      ],
      { getChart: () => chart, getBars: () => makeSyntheticBars(30), getOverlays: () => ({}), autoApply: true },
      {
        modifyDrawing: (id, patch) => {
          const d = chart.drawings.find((x) => x.id === id);
          if (d) Object.assign(d, patch);
          return true;
        },
      }
    );
    assert.equal(fullBatch.overallStatus, 'applied');
    const d = chart.drawings[0];
    assert.equal(d.fillColor, '#10B981');
    assert.equal(d.fillOpacity, 0.35);
    assert.equal(d.extendLeft, true);
    assert.equal(d.extendRight, true);
    assert.equal(d.locked, true);
    assert.equal(d.visible, false);

    // Dropping a single field must report failed rather than falsely applied
    const partialBatch = executeValidatedActionBatch(
      [{ id: 'd_drop', action: { type: 'modify_drawing', drawingId: 101, fillOpacity: 0.9, extendRight: false } }],
      { getChart: () => chart, getBars: () => makeSyntheticBars(30), getOverlays: () => ({}), autoApply: true },
      {
        modifyDrawing: (id, patch) => {
          const found = chart.drawings.find((x) => x.id === id);
          if (found) found.fillOpacity = patch.fillOpacity; // intentionally drop extendRight
        },
      }
    );
    assert.equal(partialBatch.overallStatus, 'failed');
    assert.match(partialBatch.results[0].message, /extendRight/);
  });

  it('rejects ambiguous tool target instead of silently mutating an unrelated drawing', () => {
    const chart = makeChart({
      drawings: [
        { id: 1, tool: 'trend', i1: 1, p1: 10, i2: 5, p2: 12, color: '#111111' },
        { id: 2, tool: 'trend', i1: 6, p1: 12, i2: 10, p2: 15, color: '#222222' },
      ],
    });
    let called = false;
    const res = executeValidatedActionBatch(
      [{ id: 'ambig', action: { type: 'modify_drawing', tool: 'trend', color: '#F59E0B' } }],
      { getChart: () => chart, getBars: () => makeSyntheticBars(20), getOverlays: () => ({}), autoApply: true },
      {
        modifyDrawing: () => {
          called = true;
        },
      }
    );
    assert.equal(res.overallStatus, 'failed');
    assert.equal(called, false);
    assert.match(res.results[0].message, /multiple trend drawings/i);
  });
});

describe('Batch 4.4A Correction Pass — B. AlertEngineManager CRUD & Nested Condition Modification', () => {
  it('creates, modifies nested AND/OR tree safely, pauses, resumes, and deletes via live AlertEngineManager', async () => {
    const mgr = new AlertEngineManager(createMemoryAlertStorage());
    let emissions = 0;
    const unsub = mgr.subscribe(() => {
      emissions++;
    });

    // Create via manager
    const created = executeManageAlertAction(
      { operation: 'create', name: 'BTC Above 95k', symbol: 'BTCUSDT', timeframe: '1h', conditionId: 'price_above', threshold: 95000 },
      { symbol: 'BTCUSDT', tf: '1h', marketType: 'spot' },
      mgr
    );
    assert.equal(created.ok, true);
    assert.ok(created.alert);
    assert.equal(mgr.getSnapshot().alerts.length, 1);
    assert.ok(emissions >= 1);

    // Seed a nested 2-leaf AND alert to verify non-destructive leaf modification
    const leafPrice = createConditionLeaf('price_above', '1h', { threshold: 90000 });
    const leafRsi = createConditionLeaf('rsi_above', '1h', { period: 14, threshold: 70 });
    const nestedAlert: InstitutionalAlert = {
      ...created.alert,
      id: 'alt_nested_1',
      name: 'BTC Confluence',
      rootGroup: createConditionGroup('AND', [leafPrice, leafRsi]),
    };
    mgr.upsertAlert(nestedAlert);

    // Ambiguous modify without conditionLeafId must fail and preserve both leaves
    const ambig = executeManageAlertAction(
      { operation: 'modify', alertId: 'alt_nested_1', threshold: 75 },
      { symbol: 'BTCUSDT', tf: '1h', marketType: 'spot' },
      mgr
    );
    assert.equal(ambig.ok, false);
    assert.match(ambig.message, /conditionLeafId/i);

    // Exact conditionLeafId updates ONLY the RSI leaf and preserves the price leaf
    const modOk = executeManageAlertAction(
      {
        operation: 'modify',
        alertId: 'alt_nested_1',
        conditionLeafId: leafRsi.id,
        name: 'BTC Confluence v2',
        period: 21,
        threshold: 65,
      },
      { symbol: 'BTCUSDT', tf: '1h', marketType: 'spot' },
      mgr
    );
    assert.equal(modOk.ok, true);
    const liveNested = mgr.getSnapshot().alerts.find((a) => a.id === 'alt_nested_1');
    assert.ok(liveNested);
    assert.equal(liveNested.name, 'BTC Confluence v2');
    assert.equal(liveNested.rootGroup.children.length, 2);
    const firstLeaf = liveNested.rootGroup.children[0];
    const secondLeaf = liveNested.rootGroup.children[1];
    assert.equal(firstLeaf.kind === 'condition' ? firstLeaf.threshold : null, 90000);
    assert.equal(secondLeaf.kind === 'condition' ? secondLeaf.period : null, 21);
    assert.equal(secondLeaf.kind === 'condition' ? secondLeaf.threshold : null, 65);

    // Invalid condition parameter rejected by validateAlertDefinition()
    const badMod = executeManageAlertAction(
      { operation: 'modify', alertId: 'alt_nested_1', conditionLeafId: leafRsi.id, period: 999 },
      { symbol: 'BTCUSDT', tf: '1h', marketType: 'spot' },
      mgr
    );
    assert.equal(badMod.ok, false);
    assert.match(badMod.message, /validation failed/i);

    // inspect_alerts reads live manager immediately
    const inspect = await executeResearchToolCall({
      toolName: 'inspect_alerts',
      args: {},
      chart: makeChart(),
      bars: makeSyntheticBars(30),
      alertManager: mgr,
    });
    assert.equal(inspect.ok, true);
    assert.equal(inspect.data.source, 'live_alert_engine_manager');
    assert.equal(inspect.data.totalAlerts, 2);

    // Pause, resume, delete
    assert.equal(executeManageAlertAction({ operation: 'pause', alertId: 'alt_nested_1' }, { symbol: 'BTCUSDT', tf: '1h' }, mgr).ok, true);
    assert.equal(mgr.getSnapshot().alerts.find((a) => a.id === 'alt_nested_1')?.status, 'paused');
    assert.equal(executeManageAlertAction({ operation: 'resume', alertId: 'alt_nested_1' }, { symbol: 'BTCUSDT', tf: '1h' }, mgr).ok, true);
    assert.equal(mgr.getSnapshot().alerts.find((a) => a.id === 'alt_nested_1')?.status, 'active');
    assert.equal(executeManageAlertAction({ operation: 'delete', alertId: 'alt_nested_1' }, { symbol: 'BTCUSDT', tf: '1h' }, mgr).ok, true);
    assert.equal(mgr.getSnapshot().alerts.some((a) => a.id === 'alt_nested_1'), false);

    unsub();
  });
});

describe('Batch 4.4A Correction Pass — C. Workspace, Template & Docking Connected Handlers', () => {
  it('fails honestly without handlers and delegates to real handlers when connected', () => {
    // Without connected handlers, all 3 operations fail honestly
    assert.equal(executeManageWorkspaceSettingsAction({ operation: 'apply_template', templateId: 'tpl_default' }).ok, false);
    assert.equal(executeManageWorkspaceSettingsAction({ operation: 'switch_workspace', workspaceId: 'ws_1' }).ok, false);
    assert.equal(executeManageWorkspaceSettingsAction({ operation: 'set_dock_location', dockModule: 'scanner', dockLocation: 'floating' }).ok, false);

    const calls: string[] = [];
    const handlers = {
      applyTemplate: (id: string) => {
        calls.push(`tpl:${id}`);
        return { ok: true, message: `Applied ${id}` };
      },
      switchWorkspace: (id: string) => {
        calls.push(`ws:${id}`);
        return { ok: true, message: `Loaded ${id}` };
      },
      setDockLocation: (mod: string, loc: string) => {
        calls.push(`dock:${mod}:${loc}`);
        return { ok: true, message: `Set ${mod} to ${loc}` };
      },
    };
    assert.equal(executeManageWorkspaceSettingsAction({ operation: 'apply_template', templateId: 'tpl_default' }, handlers).ok, true);
    assert.equal(executeManageWorkspaceSettingsAction({ operation: 'switch_workspace', workspaceId: 'ws_alpha' }, handlers).ok, true);
    assert.equal(executeManageWorkspaceSettingsAction({ operation: 'set_dock_location', dockModule: 'scanner', dockLocation: 'popout' }, handlers).ok, true);
    assert.deepEqual(calls, ['tpl:tpl_default', 'ws:ws_alpha', 'dock:scanner:popout']);
  });
});

describe('Batch 4.4A Correction Pass — D. Real Multi-Symbol MarketScannerEngine Execution', () => {
  function makeMockScannerAdapter(opts: { delayMs?: number; sparseSymbol?: string } = {}): MarketDataAdapter {
    const mkMeta = (symbol: string): SymbolMetadata => ({
      symbol,
      pair: symbol,
      name: symbol,
      marketType: 'spot',
      baseAsset: symbol.replace('USDT', ''),
      quoteAsset: 'USDT',
      contractType: 'SPOT',
      status: 'TRADING',
      pricePrecision: 2,
      quantityPrecision: 4,
      tickSize: 0.01,
      exchange: 'Binance',
    });
    const catalog = [mkMeta('BTCUSDT'), mkMeta('ETHUSDT'), mkMeta('SOLUSDT')];
    const tickers: Ticker24h[] = catalog.map((m, idx) => ({
      symbol: m.symbol,
      lastPrice: 100 + idx * 50,
      priceChangePercent: 2.5 + idx,
      volume: 50000,
      quoteVolume: 5_000_000,
      baseVolume: 50000,
      count: 1000,
    }));
    return {
      mode: 'live',
      customSeries: {},
      getSymbolCatalog: () => catalog,
      resolveSymbolMeta: (sym: string) =>
        catalog.find((c) => c.symbol === sym.toUpperCase()) ?? null,
      getTicker24h: (_mkt: string, sym: string) =>
        tickers.find((t) => t.symbol === sym.toUpperCase()) ?? null,
      getTickersUpdatedAt: () => Date.now(),
      loadSymbolCatalog: async () => catalog,
      loadTickers24h: async () => tickers,
      getProviderCapabilities: () => ({
        isLive: true,
        providerId: 'binance-spot',
        supportsOrderBook: true,
        supportsTrades: true,
      }),
      getBars: (symbol: string) => {
        if (opts.delayMs) return [];
        if (opts.sparseSymbol && symbol === opts.sparseSymbol) {
          return makeSyntheticBars(3, false);
        }
        return makeSyntheticBars(80, false);
      },
      ensureSeriesLoaded: async (p: { symbol: string }) => {
        if (opts.delayMs) {
          await new Promise((r) => setTimeout(r, opts.delayMs));
        }
        const bars =
          opts.sparseSymbol && p.symbol === opts.sparseSymbol
            ? makeSyntheticBars(3, false)
            : makeSyntheticBars(80, false);
        return { displayBars: bars };
      },
      getMeta: () => ({ wsConnected: true }),
      resolveProvenance: (_bars: unknown[], fallback?: string) => fallback ?? 'exchange-observed',
      getHistory: async (symbol: string) => {
        if (opts.delayMs) {
          await new Promise((r) => setTimeout(r, opts.delayMs));
        }
        if (opts.sparseSymbol && symbol === opts.sparseSymbol) {
          return makeSyntheticBars(3, false); // insufficient historical bars
        }
        return makeSyntheticBars(80, false);
      },
      getTrades: () => [],
      getOrderBook: () => null,
      getTradeDataQuality: () => ({
        exchange: 'Binance',
        marketType: 'spot',
        symbol: 'BTCUSDT',
        dataSource: 'rest-kline',
        eventTimeMs: null,
        receiptTimeMs: null,
        classification: 'unavailable',
        aggregationMethod: 'none',
        completeness: 'unavailable',
        lastUpdateMs: null,
        connectionState: 'incomplete',
        isSynthetic: false,
        notes: [],
      }),
      getLiveOrderBookState: () => null,
      getTimeAndSales: () => null,
    } as unknown as MarketDataAdapter;
  }

  it('executes real multi-symbol scan with 3 resolved, 1 unresolved, sparse bars, concurrency guard, cap, and cancellation', async () => {
    const engine = new MarketScannerEngine();
    const adapter = makeMockScannerAdapter({ sparseSymbol: 'SOLUSDT' });

    const res = await executeResearchToolCall({
      toolName: 'run_market_scanner',
      args: {
        symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'NOPEUSDT'],
        maxSymbols: 40,
      },
      chart: makeChart(),
      bars: makeSyntheticBars(30),
      adapter,
      scannerEngine: engine,
    });
    assert.equal(res.ok, true);
    assert.equal(res.data.engine, 'MarketScannerEngine.runScan');
    assert.equal(res.data.scannedCount, 3);
    assert.equal(res.data.matchedCount, 2);
    const unresolved = res.data.unresolvedSymbols as Array<{ symbol: string; marketType: string; reason: string }>;
    assert.equal(unresolved.length, 1);
    assert.equal(unresolved[0].symbol, 'NOPEUSDT');
    assert.equal(unresolved[0].marketType, 'spot');
    assert.match(unresolved[0].reason, /not found in provider catalog/i);
    assert.equal((res.data.rows as unknown[]).length, 2);
    assert.equal(res.data.incomplete, true);

    // 40-symbol AI cap enforced
    const manySymbols = Array.from({ length: 55 }, (_, i) => `SYM${i}USDT`);
    const cappedRes = await executeResearchToolCall({
      toolName: 'run_market_scanner',
      args: { symbols: manySymbols, maxSymbols: 100 },
      chart: makeChart(),
      bars: makeSyntheticBars(30),
      adapter,
      scannerEngine: engine,
    });
    assert.equal(cappedRes.data.maxSymbolsCap, 40);
    assert.equal(cappedRes.data.cappedOutRequestedSymbols, 15);

    // Concurrent conflict rejected honestly
    const slowAdapter = makeMockScannerAdapter({ delayMs: 60 });
    const ac = new AbortController();
    const p1 = executeResearchToolCall({
      toolName: 'run_market_scanner',
      args: { symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'] },
      chart: makeChart(),
      bars: makeSyntheticBars(30),
      adapter: slowAdapter,
      scannerEngine: engine,
      signal: ac.signal,
    });
    await new Promise((r) => setTimeout(r, 15));
    const concurrent = await executeResearchToolCall({
      toolName: 'run_market_scanner',
      args: { symbols: ['BTCUSDT'] },
      chart: makeChart(),
      bars: makeSyntheticBars(30),
      adapter: slowAdapter,
      scannerEngine: engine,
    });
    assert.equal(concurrent.ok, false);
    assert.equal(concurrent.data.concurrentConflict, true);
    ac.abort();
    const cancelledRes = await p1;
    assert.equal(cancelledRes.data.cancelled, true);

    // Pre-aborted signal never starts a scan
    const preAborted = new AbortController();
    preAborted.abort();
    const abortedStart = await executeResearchToolCall({
      toolName: 'run_market_scanner',
      args: { symbols: ['BTCUSDT'] },
      chart: makeChart(),
      bars: makeSyntheticBars(30),
      adapter,
      scannerEngine: engine,
      signal: preAborted.signal,
    });
    assert.equal(abortedStart.ok, false);
    assert.equal(abortedStart.data.cancelled, true);
  });
});

describe('Batch 4.4A Correction Pass — E. Complete Journal Filtering, Notes & Attribution Separation', () => {
  it('applies full JournalFilterState, separates replay vs actual analytics, filters notes, rejects invalid enums, and reports malformed records', async () => {
    const prevWindow = (globalThis as Record<string, unknown>).window;
    const store = createMemoryLocalStorage();
    (globalThis as Record<string, unknown>).window = { localStorage: store };

    try {
      const mkTrade = (over: Partial<JournalTradeRecord>): JournalTradeRecord => ({
        id: over.id || 't1',
        schemaVersion: JOURNAL_SCHEMA_VERSION,
        classification: 'manual_historical',
        status: 'closed',
        outcome: 'win',
        symbol: 'BTCUSDT',
        exchange: 'manual',
        marketType: 'spot',
        direction: 'long',
        timeframe: '1h',
        entryTimestampMs: Date.UTC(2025, 0, 10),
        exitTimestampMs: Date.UTC(2025, 0, 11),
        entryPrice: 100,
        exitPrice: 110,
        positionSize: 1,
        remainingSize: 0,
        fees: 0,
        fundingCost: 0,
        grossPnl: 10,
        realizedPnl: 10,
        strategyName: 'Breakout',
        setupCategory: 'ORB',
        marketRegime: 'TREND',
        tags: ['a-plus'],
        fills: [],
        annotations: {
          preTradeThesis: 'Clean breakout',
          entryReasoning: '',
          riskAssessment: '',
          exitReasoning: '',
          postTradeReview: '',
          lessonsLearned: '',
          mistakesAndRuleViolations: '',
        },
        revisionHistory: [],
        createdAt: '2025-01-10T00:00:00.000Z',
        updatedAt: '2025-01-11T00:00:00.000Z',
        ...over,
      });

      const trades = [
        mkTrade({ id: 'act_win', entryPrice: 100, exitPrice: 200, grossPnl: 100, realizedPnl: 100, outcome: 'win', strategyName: 'Breakout', setupCategory: 'ORB', marketRegime: 'TREND', tags: ['btc-play'] }),
        mkTrade({ id: 'act_loss', symbol: 'ETHUSDT', direction: 'short', timeframe: '4h', entryPrice: 200, exitPrice: 250, grossPnl: -50, realizedPnl: -50, outcome: 'loss', strategyName: 'MeanRev', setupCategory: 'Fade', marketRegime: 'RANGE', tags: ['eth-play'] }),
        mkTrade({ id: 'rep_win', classification: 'hypothetical_replay', entryPrice: 100, exitPrice: 1099, grossPnl: 999, realizedPnl: 999, outcome: 'win', strategyName: 'Breakout', setupCategory: 'ORB', marketRegime: 'TREND', tags: ['replay'] }),
        { bad: true }, // malformed record
      ];
      store.setItem(JOURNAL_TRADES_KEY, JSON.stringify(trades));
      store.setItem(
        JOURNAL_NOTES_KEY,
        JSON.stringify([
          { id: 'n1', schemaVersion: 1, targetType: 'symbol', targetRef: 'BTCUSDT', title: 'BTC Thesis', body: 'Watch breakout levels', category: 'research', tags: ['btc-play'], createdAt: '2025-01-10T00:00:00.000Z', updatedAt: '2025-01-10T00:00:00.000Z' },
          { id: 'n2', schemaVersion: 1, targetType: 'symbol', targetRef: 'ETHUSDT', title: 'ETH Postmortem', body: 'Range chop loss', category: 'review', tags: ['eth-play'], createdAt: '2025-01-11T00:00:00.000Z', updatedAt: '2025-01-11T00:00:00.000Z' },
        ])
      );

      // Separated actual vs hypothetical replay analytics + malformed warning
      const allRes = await executeResearchToolCall({
        toolName: 'query_journal',
        args: { strategy: 'Breakout', setup: 'ORB', regime: 'TREND' },
        chart: makeChart(),
        bars: makeSyntheticBars(20),
      });
      assert.equal(allRes.ok, true);
      assert.equal(allRes.data.matchedTrades, 2);
      assert.equal(allRes.data.analyticsScope, 'separated_actual_vs_hypothetical_replay');
      assert.equal((allRes.data.analytics as { netRealizedPnl: number }).netRealizedPnl, 100);
      assert.equal((allRes.data.hypotheticalReplayAnalytics as { netRealizedPnl: number }).netRealizedPnl, 999);
      assert.match(String(allRes.data.storageWarning), /malformed/i);

      // Combined multi-filter + note category filter
      const filteredRes = await executeResearchToolCall({
        toolName: 'query_journal',
        args: {
          symbol: 'ETHUSDT',
          direction: 'short',
          outcome: 'loss',
          timeframe: '4h',
          tag: 'eth-play',
          noteCategory: 'review',
          dateFrom: '2025-01-01',
          dateTo: '2025-12-31',
          maxResults: 5,
        },
        chart: makeChart(),
        bars: makeSyntheticBars(20),
      });
      assert.equal(filteredRes.ok, true);
      assert.equal(filteredRes.data.matchedTrades, 1);
      assert.equal(filteredRes.data.matchedNotes, 1);
      assert.equal((filteredRes.data.analytics as { netRealizedPnl: number }).netRealizedPnl, -50);

      // Invalid enum fails closed
      const badEnum = await executeResearchToolCall({
        toolName: 'query_journal',
        args: { direction: 'sideways' },
        chart: makeChart(),
        bars: makeSyntheticBars(20),
      });
      assert.equal(badEnum.ok, false);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = prevWindow;
      }
    }
  });
});

describe('Batch 4.4A Correction Pass — F. Order-Flow Runtime Snapshots & Honesty', () => {
  it('reads live runtime trades/DOM/tape when available and flags stale snapshots honestly', async () => {
    const bars = makeSyntheticBars(40, false);
    const baseTime = bars[bars.length - 1].t;
    const trades: NormalizedTrade[] = [
      { id: 1, symbol: 'BTCUSDT', marketType: 'spot', exchange: 'Binance', eventTimeMs: baseTime + 1000, receiptTimeMs: Date.now(), price: 105, qty: 2, quoteValue: 210, buyerIsMaker: false, aggressorSide: 'BUY', source: 'binance-aggtrades-ws', isSynthetic: false },
      { id: 2, symbol: 'BTCUSDT', marketType: 'spot', exchange: 'Binance', eventTimeMs: baseTime + 2000, receiptTimeMs: Date.now(), price: 104, qty: 1, quoteValue: 104, buyerIsMaker: true, aggressorSide: 'SELL', source: 'binance-aggtrades-ws', isSynthetic: false },
    ];
    const nowMs = Date.now();
    const liveDom = computeDomAnalytics({
      symbol: 'BTCUSDT',
      marketType: 'spot',
      tickSize: 0.5,
      aggregationStep: 0.5,
      rawBids: [{ px: 104.5, sz: 10 }, { px: 104.0, sz: 15 }],
      rawAsks: [{ px: 105.0, sz: 8 }, { px: 105.5, sz: 12 }],
      depthMode: 'incremental-sync',
      syncStatus: 'synchronized',
      firstUpdateId: 1,
      lastUpdateId: 2,
      prevFinalUpdateId: 1,
      eventTimeMs: nowMs - 500,
      receiptTimeMs: nowMs,
      resyncCount: 0,
      gapCount: 0,
      lastError: null,
    });
    const staleDom = computeDomAnalytics({
      symbol: 'BTCUSDT',
      marketType: 'spot',
      tickSize: 0.5,
      aggregationStep: 0.5,
      rawBids: [{ px: 104.5, sz: 10 }],
      rawAsks: [{ px: 105.0, sz: 8 }],
      depthMode: 'snapshot-only',
      syncStatus: 'snapshot',
      firstUpdateId: null,
      lastUpdateId: 1,
      prevFinalUpdateId: null,
      eventTimeMs: nowMs - 120_000,
      receiptTimeMs: nowMs - 120_000,
      resyncCount: 0,
      gapCount: 0,
      lastError: null,
    });

    const liveAdapter = {
      mode: 'live',
      getTrades: () => trades,
      getTradeDataQuality: () => ({
        exchange: 'Binance',
        marketType: 'spot',
        symbol: 'BTCUSDT',
        dataSource: 'ws-aggTrade',
        eventTimeMs: nowMs - 500,
        receiptTimeMs: nowMs,
        classification: 'actual-trade',
        aggregationMethod: 'exact-buyerIsMaker-aggTrade',
        completeness: 'partial',
        lastUpdateMs: nowMs,
        connectionState: 'live',
        isSynthetic: false,
        notes: [],
      }),
      getLiveOrderBookState: () => liveDom,
      getTimeAndSales: () => null,
    } as unknown as MarketDataAdapter;

    const liveRes = await executeResearchToolCall({
      toolName: 'inspect_orderflow_state',
      args: {},
      chart: makeChart({ marketType: 'spot' }),
      bars,
      adapter: liveAdapter,
    });
    assert.equal(liveRes.ok, true);
    assert.equal(liveRes.data.cvdStatus, 'AVAILABLE_FROM_TRADES');
    assert.equal(liveRes.data.footprintStatus, 'AVAILABLE_FROM_TRADES');
    assert.equal(liveRes.data.tapeStatus, 'AVAILABLE');
    assert.equal(liveRes.data.liveDomStatus, 'LIVE');

    // Stale/snapshot-only DOM must be flagged stale honestly
    const staleAdapter = { ...liveAdapter, getLiveOrderBookState: () => staleDom } as unknown as MarketDataAdapter;
    const staleRes = await executeResearchToolCall({
      toolName: 'inspect_orderflow_state',
      args: {},
      chart: makeChart({ marketType: 'spot' }),
      bars,
      adapter: staleAdapter,
    });
    assert.match(String(staleRes.data.liveDomStatus), /^STALE_/);
    assert.equal((staleRes.data.domSummary as { isStale: boolean }).isStale, true);

    // Disconnected adapter returns UNAVAILABLE_DISCONNECTED
    const discAdapter = { ...liveAdapter, mode: 'disconnected' } as unknown as MarketDataAdapter;
    const discRes = await executeResearchToolCall({
      toolName: 'inspect_orderflow_state',
      args: {},
      chart: makeChart({ marketType: 'spot' }),
      bars,
      adapter: discAdapter,
    });
    assert.equal(discRes.data.liveDomStatus, 'UNAVAILABLE_DISCONNECTED');
    assert.equal(discRes.data.tapeStatus, 'UNAVAILABLE_DISCONNECTED');
  });
});
