import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ConcurrencyGuard } from '../server/requestProtection';
import { createAiChatHandler } from '../server/aiChatHandler';
import {
  BLOCKED_OR_DEPRECATED,
  classifyGeminiError,
  type ConnectedAiModel,
  ModelCircuitBreaker,
  probeSupportedGeminiModels,
  selectFailoverModel,
  selectOptimumModel,
  SUPPORTED_GEMINI_MODELS,
} from '../server/aiModels';
import {
  interpretUserPromptDeterministic,
  interpretWithGeminiStructured,
  validateSemanticInterpretation,
} from '../server/aiSemanticInterpreter';
import {
  classifyUserIntent,
  isActionIntent,
  MEVO_CHART_TOOLS,
} from '../server/aiTools';
import {
  type ActionExecutionAdapters,
  executeValidatedActionBatch,
  type OverlayStateSnapshot,
} from '../src/engine/ai/actionExecutor';
import {
  buildStructureTelemetryForAi,
  detectRecentSwings,
  isDestructiveAction,
  normalizeIndicatorId,
  resolveClarificationSelection,
  resolveDrawingFromActionStrict,
  validateMevoChatAction,
} from '../src/engine/ai/chatActions';
import {
  buildInspectChartStateResult,
  createActionLedgerEntry,
  createEmptyConversationMemory,
  hydrateConversationsFromStorage,
  recordExecutionInMemory,
  resolveFollowUpWithMemory,
  saveConversationsToStorage,
} from '../src/engine/ai/conversationMemory';
import { IND_CATALOG } from '../src/engine/indicators';
import type { AiConversation, Bar, ChartConfig, DrawingObject, IndicatorConfig } from '../src/types/mevo';

function findLastIdx<T>(arr: T[], pred: (item: T) => boolean): number {
  for (let i = arr.length - 1; i >= 0; i--) {
    if (pred(arr[i])) return i;
  }
  return -1;
}

function makeSyntheticBars(count = 160): Bar[] {
  const bars: Bar[] = [];
  const start = Date.UTC(2026, 0, 1, 0, 0, 0);
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 6) * 700 + Math.cos(i / 15) * 450;
    const base = 90_000 + i * 20 + wave;
    const o = base - 35;
    const c = base + 35;
    const h = Math.max(o, c) + 110;
    const l = Math.min(o, c) - 110;
    bars.push({
      t: start + i * 3_600_000,
      o,
      h,
      l,
      c,
      v: 120 + (i % 12) * 10,
      buyVol: 65,
      sellVol: 55,
      delta: 10,
    });
  }
  return bars;
}

function makeFlatBars(count = 20): Bar[] {
  const bars: Bar[] = [];
  const start = Date.UTC(2026, 0, 1, 0, 0, 0);
  for (let i = 0; i < count; i++) {
    bars.push({
      t: start + i * 3_600_000,
      o: 100,
      h: 100,
      l: 100,
      c: 100,
      v: 10,
      buyVol: 5,
      sellVol: 5,
      delta: 0,
    });
  }
  return bars;
}

function makeChartHarness(initialIndicators: IndicatorConfig[] = [], initialDrawings: DrawingObject[] = []) {
  let chart: ChartConfig = {
    id: 'chart_1',
    symbol: 'BTCUSDT',
    tf: '1h',
    type: 'candle',
    indicators: [...initialIndicators],
    drawings: [...initialDrawings],
    logScale: false,
    autoScale: true,
    showFootprint: false,
  } as unknown as ChartConfig;

  let overlays: OverlayStateSnapshot = {
    showVP: false,
    showSessions: false,
    showDrawings: true,
    showEvents: false,
  };

  let replayState = { active: false, playing: false, steps: 0 };
  let indSeq = 1;

  const adapters: ActionExecutionAdapters = {
    addIndicator: (indicatorId, opts) => {
      const meta = IND_CATALOG.find((x) => x.id === indicatorId);
      if (!meta) return;
      chart = {
        ...chart,
        indicators: [
          ...chart.indicators,
          {
            uid: `uid_${indSeq++}`,
            id: indicatorId,
            period: opts?.period ?? meta.period ?? 14,
            color: opts?.color ?? meta.color ?? '#2EC4B6',
            width: opts?.width ?? 1.5,
            visible: true,
          },
        ],
      };
    },
    updateIndicator: (uid, patch) => {
      chart = {
        ...chart,
        indicators: chart.indicators.map((i) => (i.uid === uid ? { ...i, ...patch } : i)),
      };
    },
    toggleIndicator: (idOrUid, visible) => {
      chart = {
        ...chart,
        indicators: chart.indicators.map((i) =>
          i.uid === idOrUid || i.id === idOrUid
            ? { ...i, visible: visible !== undefined ? visible : !i.visible }
            : i
        ),
      };
    },
    removeIndicator: (idOrUid) => {
      chart = {
        ...chart,
        indicators:
          idOrUid === 'all'
            ? []
            : chart.indicators.filter((i) => i.uid !== idOrUid && i.id !== idOrUid),
      };
    },
    setOverlay: (overlay, enabled) => {
      if (overlay === 'vp') overlays = { ...overlays, showVP: enabled ?? !overlays.showVP };
      if (overlay === 'sessions') overlays = { ...overlays, showSessions: enabled ?? !overlays.showSessions };
      if (overlay === 'drawings') overlays = { ...overlays, showDrawings: enabled ?? overlays.showDrawings === false };
      if (overlay === 'events') overlays = { ...overlays, showEvents: enabled ?? !overlays.showEvents };
      if (overlay === 'footprint') chart = { ...chart, showFootprint: enabled ?? !chart.showFootprint };
      if (overlay === 'logScale') chart = { ...chart, logScale: enabled ?? !chart.logScale };
      if (overlay === 'autoScale') chart = { ...chart, autoScale: enabled ?? chart.autoScale === false };
    },
    addDrawing: (d) => {
      chart = { ...chart, drawings: [...chart.drawings, d] };
    },
    removeDrawing: (target) => {
      const idx =
        target.drawingId !== undefined
          ? chart.drawings.findIndex((d) => d.id === target.drawingId)
          : target.name
            ? findLastIdx(chart.drawings, (d) => (d.name || '').toLowerCase().includes(target.name!.toLowerCase()))
            : target.tool
              ? findLastIdx(chart.drawings, (d) => d.tool === target.tool)
              : chart.drawings.length - 1;
      if (idx < 0) return false;
      chart = { ...chart, drawings: chart.drawings.filter((_, i) => i !== idx) };
      return true;
    },
    deleteLastDrawing: (tool) => {
      const idx = findLastIdx(chart.drawings, (d) => !tool || d.tool === tool);
      if (idx >= 0) {
        chart = { ...chart, drawings: chart.drawings.filter((_, i) => i !== idx) };
      }
    },
    clearDrawings: (tool) => {
      chart = {
        ...chart,
        drawings: tool ? chart.drawings.filter((d) => d.tool !== tool) : [],
      };
    },
    changeSymbol: (symbol) => {
      chart = { ...chart, symbol };
    },
    changeTimeframe: (tf) => {
      chart = { ...chart, tf };
    },
    changeChartType: (type) => {
      chart = { ...chart, type };
    },
    controlReplay: (cmd) => {
      if (cmd === 'start') replayState = { ...replayState, active: true, playing: false };
      if (cmd === 'stop') replayState = { ...replayState, active: false, playing: false };
      if (cmd === 'play') replayState = { ...replayState, active: true, playing: true };
      if (cmd === 'pause') replayState = { ...replayState, playing: false };
      if (cmd === 'step_forward') replayState = { ...replayState, active: true, steps: replayState.steps + 1 };
      if (cmd === 'step_back') replayState = { ...replayState, active: true, steps: replayState.steps - 1 };
      return true;
    },
  };

  return {
    getChart: () => chart,
    getOverlays: () => overlays,
    getReplay: () => replayState,
    adapters,
  };
}

function makeMockRes() {
  const headers: Record<string, string> = {};
  const chunks: string[] = [];
  let statusCode = 200;
  let ended = false;
  let closeCb: (() => void) | null = null;
  return {
    get headers() { return headers; },
    get statusCode() { return statusCode; },
    get body() { return chunks.join(''); },
    get ended() { return ended; },
    headersSent: false,
    writableEnded: false,
    setHeader(k: string, v: string) { headers[k] = v; },
    status(code: number) { statusCode = code; return this; },
    json(payload: unknown) {
      chunks.push(JSON.stringify(payload));
      ended = true;
      this.writableEnded = true;
      return this;
    },
    flushHeaders() { this.headersSent = true; },
    write(chunk: string) { chunks.push(chunk); return true; },
    end() { ended = true; this.writableEnded = true; },
    on(event: string, cb: () => void) { if (event === 'close') closeCb = cb; },
    off(event: string, cb: () => void) { if (event === 'close' && closeCb === cb) closeCb = null; },
    triggerClose() { closeCb?.(); },
  };
}

function parseSseEvents(body: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const frame of body.split('\n\n')) {
    for (const line of frame.split('\n')) {
      if (!line.startsWith('data: ')) continue;
      try {
        out.push(JSON.parse(line.slice(6)) as Record<string, unknown>);
      } catch {
        // ignore
      }
    }
  }
  return out;
}

describe('MEVO AI Intelligence & Real Chart Action Execution Upgrade', () => {
  it('classifies intents and routes chart commands to fast tool-calling model tier', () => {
    assert.equal(classifyUserIntent('Add RSI.'), 'chart_action');
    assert.equal(classifyUserIntent('Remove RSI.'), 'chart_action');
    assert.equal(classifyUserIntent('Add EMA 50.'), 'chart_action');
    assert.equal(classifyUserIntent('Change EMA to 200.'), 'modify_indicator');
    assert.equal(classifyUserIntent('Draw a trendline between the latest two confirmed swing lows.'), 'draw_object');
    assert.equal(classifyUserIntent('Explain what RSI measures.'), 'explain');
    assert.equal(classifyUserIntent('Create an alert at the current price.'), 'create_alert');
    assert.equal(isActionIntent('chart_action'), true);
    assert.equal(isActionIntent('explain'), false);
    assert.equal(isActionIntent('create_alert'), true);

    const models: ConnectedAiModel[] = [
      { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', shortLabel: 'Gemini 4H', provider: 'Google Gemini', tier: 'reasoning', badge: 'REASONING', description: '', thinkingLevel: 'high', connected: true },
      { id: 'gemini-helium', label: 'Gemini 4 Flash (Helium)', shortLabel: 'Gemini Helium', provider: 'Google Gemini', tier: 'balanced', badge: 'FAST', description: '', thinkingLevel: 'low', connected: true },
      { id: 'gemini-flash-latest', label: 'Gemini Flash Latest', shortLabel: 'Flash Latest', provider: 'Google Gemini', tier: 'fast', badge: 'FLASH', description: '', thinkingLevel: 'low', connected: true },
    ];
    const routingAction = selectOptimumModel('Add a 20-period Bollinger Bands indicator', models, false, 0);
    assert.ok(routingAction);
    assert.equal(routingAction.model.id, 'gemini-helium');

    const routingDeep = selectOptimumModel(
      'Build a mean-reversion strategy and run a walk-forward backtest',
      models,
      false,
      0
    );
    assert.ok(routingDeep);
    assert.equal(routingDeep.model.id, 'gemini-4-hydrogen');

    const routingShort = selectOptimumModel('What is VWAP?', models, false, 0);
    assert.ok(routingShort);
    assert.equal(routingShort.model.id, 'gemini-flash-latest');
  });

  it('resolves aliases for all 24 built-in indicators', () => {
    assert.equal(IND_CATALOG.length, 24);
    assert.equal(normalizeIndicatorId('Relative Strength Index'), 'rsi');
    assert.equal(normalizeIndicatorId('bollinger bands'), 'bb');
    assert.equal(normalizeIndicatorId('donchian channel'), 'dc');
    assert.equal(normalizeIndicatorId('keltner channels'), 'kc');
    assert.equal(normalizeIndicatorId('moving average convergence divergence'), 'macd');
    assert.equal(normalizeIndicatorId('average true range'), 'atr');
    assert.equal(normalizeIndicatorId('average directional index'), 'adx');
    assert.equal(normalizeIndicatorId('commodity channel index'), 'cci');
    assert.equal(normalizeIndicatorId('money flow index'), 'mfi');
    assert.equal(normalizeIndicatorId('on balance volume'), 'obv');
    assert.equal(normalizeIndicatorId('cumulative volume delta'), 'cvd');
    assert.equal(normalizeIndicatorId('bar delta'), 'bardelta');
    assert.equal(normalizeIndicatorId('hull moving average'), 'hma');
    assert.equal(normalizeIndicatorId('kaufman adaptive moving average'), 'kama');
    assert.equal(normalizeIndicatorId('weighted moving average'), 'wma');
    assert.equal(normalizeIndicatorId('anchored vwap'), 'avwap');
    assert.equal(normalizeIndicatorId('super trend'), 'supertrend');
    assert.equal(normalizeIndicatorId('ichimoku cloud'), 'ichimoku');
    assert.equal(normalizeIndicatorId('pivot points'), 'pivots');
    assert.equal(normalizeIndicatorId('market structure'), 'structure');
    assert.equal(normalizeIndicatorId('nonexistent_xyz'), null);
  });

  it('executes acceptance scenarios 1-6: add/remove/modify/hide/show indicators with verification', () => {
    const bars = makeSyntheticBars(160);
    const h = makeChartHarness();

    // 1. Add RSI
    const r1 = executeValidatedActionBatch(
      [{ id: 'a1', raw: { type: 'add_indicator', indicatorId: 'rsi' } }],
      { getChart: h.getChart, getBars: () => bars, getOverlays: h.getOverlays, autoApply: true },
      h.adapters
    );
    assert.equal(r1.overallStatus, 'applied');
    assert.equal(h.getChart().indicators.some((i) => i.id === 'rsi'), true);

    // 2. Remove RSI
    const r2 = executeValidatedActionBatch(
      [{ id: 'a2', raw: { type: 'remove_indicator', indicatorId: 'rsi' } }],
      { getChart: h.getChart, getBars: () => bars, getOverlays: h.getOverlays, autoApply: true },
      h.adapters
    );
    assert.equal(r2.overallStatus, 'applied');
    assert.equal(h.getChart().indicators.some((i) => i.id === 'rsi'), false);

    // 3. Add EMA 50
    const r3 = executeValidatedActionBatch(
      [{ id: 'a3', raw: { type: 'add_indicator', indicatorId: 'ema', period: 50 } }],
      { getChart: h.getChart, getBars: () => bars, getOverlays: h.getOverlays, autoApply: true },
      h.adapters
    );
    assert.equal(r3.overallStatus, 'applied');
    assert.equal(h.getChart().indicators.find((i) => i.id === 'ema')?.period, 50);

    // 4. Change EMA to 200
    const r4 = executeValidatedActionBatch(
      [{ id: 'a4', raw: { type: 'modify_indicator', indicatorId: 'ema', period: 200 } }],
      { getChart: h.getChart, getBars: () => bars, getOverlays: h.getOverlays, autoApply: true },
      h.adapters
    );
    assert.equal(r4.overallStatus, 'applied');
    assert.equal(h.getChart().indicators.find((i) => i.id === 'ema')?.period, 200);

    // 5. Add + Hide Bollinger Bands
    executeValidatedActionBatch(
      [{ id: 'a5a', raw: { type: 'add_indicator', indicatorId: 'bollinger bands', period: 20 } }],
      { getChart: h.getChart, getBars: () => bars, getOverlays: h.getOverlays, autoApply: true },
      h.adapters
    );
    const r5 = executeValidatedActionBatch(
      [{ id: 'a5b', raw: { type: 'toggle_indicator', indicatorId: 'bb', visible: false } }],
      { getChart: h.getChart, getBars: () => bars, getOverlays: h.getOverlays, autoApply: true },
      h.adapters
    );
    assert.equal(r5.overallStatus, 'applied');
    assert.equal(h.getChart().indicators.find((i) => i.id === 'bb')?.visible, false);

    // 6. Show Bollinger Bands
    const r6 = executeValidatedActionBatch(
      [{ id: 'a6', raw: { type: 'toggle_indicator', indicatorId: 'bb', visible: true } }],
      { getChart: h.getChart, getBars: () => bars, getOverlays: h.getOverlays, autoApply: true },
      h.adapters
    );
    assert.equal(r6.overallStatus, 'applied');
    assert.equal(h.getChart().indicators.find((i) => i.id === 'bb')?.visible, true);

    // Duplicate prevention: adding EMA 200 again does not duplicate
    const dup = executeValidatedActionBatch(
      [{ id: 'a_dup', raw: { type: 'add_indicator', indicatorId: 'ema', period: 200 } }],
      { getChart: h.getChart, getBars: () => bars, getOverlays: h.getOverlays, autoApply: true },
      h.adapters
    );
    assert.equal(dup.overallStatus, 'applied');
    assert.equal(h.getChart().indicators.filter((i) => i.id === 'ema').length, 1);
  });

  it('executes acceptance scenarios 7-9: swing trendline, resistance line, and remove last trendline', () => {
    const bars = makeSyntheticBars(160);
    const swings = detectRecentSwings(bars, 3, 200);
    const lows = swings.filter((s) => s.kind === 'LOW');
    assert.ok(lows.length >= 2);
    const h = makeChartHarness();

    // 7. Trendline between latest two confirmed swing lows
    const r7 = executeValidatedActionBatch(
      [{ id: 'd1', raw: { type: 'add_drawing', tool: 'trendline', swingPair: 'latest_two_swing_lows' } }],
      { getChart: h.getChart, getBars: () => bars, getOverlays: h.getOverlays, autoApply: true },
      h.adapters
    );
    assert.equal(r7.overallStatus, 'applied');
    const trend = h.getChart().drawings[0];
    assert.equal(trend.tool, 'trend');
    assert.equal(trend.p1, lows[lows.length - 2].price);
    assert.equal(trend.p2, lows[lows.length - 1].price);
    assert.notEqual(trend.i1, trend.i2);

    // 8. Horizontal resistance line above current close
    const lastClose = bars[bars.length - 1].c;
    const r8 = executeValidatedActionBatch(
      [{ id: 'd2', raw: { type: 'add_drawing', tool: 'hline', levelMode: 'nearest_resistance' } }],
      { getChart: h.getChart, getBars: () => bars, getOverlays: h.getOverlays, autoApply: true },
      h.adapters
    );
    assert.equal(r8.overallStatus, 'applied');
    const resLine = h.getChart().drawings[1];
    assert.equal(resLine.tool, 'hline');
    assert.ok(resLine.p1 > lastClose);

    // 9. Remove the last trendline (leaves hline intact!)
    const r9 = executeValidatedActionBatch(
      [{ id: 'd3', raw: { type: 'remove_drawing', tool: 'trendline' } }],
      { getChart: h.getChart, getBars: () => bars, getOverlays: h.getOverlays, autoApply: true },
      h.adapters
    );
    assert.equal(r9.overallStatus, 'applied');
    assert.equal(h.getChart().drawings.length, 1);
    assert.equal(h.getChart().drawings[0].tool, 'hline');
  });

  it('executes acceptance scenarios 10-11: confirmation gating for destructive actions', () => {
    const bars = makeSyntheticBars(100);
    const h = makeChartHarness(
      [
        { uid: 'u1', id: 'ema', period: 20, color: '#2563EB', width: 1.5, visible: true },
        { uid: 'u2', id: 'rsi', period: 14, color: '#9C27B0', width: 1.5, visible: true },
      ],
      [
        { id: 1, tool: 'hline', i1: 10, p1: 90000, i2: 10, p2: 90000, color: '#fff', lineWidth: 1.5, lineStyle: 'solid', visible: true, locked: false },
      ]
    );

    assert.equal(isDestructiveAction({ type: 'remove_indicator', indicatorId: 'all' }), true);
    assert.equal(isDestructiveAction({ type: 'clear_drawings' }), true);
    assert.equal(isDestructiveAction({ type: 'remove_indicator', indicatorId: 'rsi' }), false);

    // 10. Remove all indicators blocked without approval
    const blockedInd = executeValidatedActionBatch(
      [{ id: 'rm_all', raw: { type: 'remove_indicator', indicatorId: 'all' } }],
      { getChart: h.getChart, getBars: () => bars, getOverlays: h.getOverlays, autoApply: true },
      h.adapters
    );
    assert.equal(blockedInd.overallStatus, 'awaiting_approval');
    assert.equal(h.getChart().indicators.length, 2);

    // Approved execution succeeds and verifies empty list
    const approvedInd = executeValidatedActionBatch(
      [{ id: 'rm_all', raw: { type: 'remove_indicator', indicatorId: 'all' } }],
      {
        getChart: h.getChart,
        getBars: () => bars,
        getOverlays: h.getOverlays,
        approvedIds: new Set(['rm_all']),
      },
      h.adapters
    );
    assert.equal(approvedInd.overallStatus, 'applied');
    assert.equal(h.getChart().indicators.length, 0);

    // 11. Remove all drawings blocked without approval, then succeeds when confirmed
    const blockedDrw = executeValidatedActionBatch(
      [{ id: 'clr_all', raw: { type: 'clear_drawings' } }],
      { getChart: h.getChart, getBars: () => bars, getOverlays: h.getOverlays, autoApply: true },
      h.adapters
    );
    assert.equal(blockedDrw.overallStatus, 'awaiting_approval');
    assert.equal(h.getChart().drawings.length, 1);

    const approvedDrw = executeValidatedActionBatch(
      [{ id: 'clr_all', raw: { type: 'clear_drawings' } }],
      {
        getChart: h.getChart,
        getBars: () => bars,
        getOverlays: h.getOverlays,
        approvedIds: new Set(['clr_all']),
      },
      h.adapters
    );
    assert.equal(approvedDrw.overallStatus, 'applied');
    assert.equal(h.getChart().drawings.length, 0);
  });

  it('executes acceptance scenarios 12, 15, 16: multi-action, timeframe change, and conversational reference resolution', () => {
    const bars = makeSyntheticBars(160);
    const h = makeChartHarness([
      { uid: 'macd_1', id: 'macd', period: 12, color: '#2962FF', width: 1.5, visible: true },
    ]);

    // 12. "Remove MACD, add RSI and draw a support line."
    const multi = executeValidatedActionBatch(
      [
        { id: 'm1', raw: { type: 'remove_indicator', indicatorId: 'macd' } },
        { id: 'm2', raw: { type: 'add_indicator', indicatorId: 'rsi' } },
        { id: 'm3', raw: { type: 'add_drawing', tool: 'hline', levelMode: 'nearest_support' } },
      ],
      { getChart: h.getChart, getBars: () => bars, getOverlays: h.getOverlays, autoApply: true },
      h.adapters
    );
    assert.equal(multi.overallStatus, 'applied');
    assert.equal(multi.appliedCount, 3);
    assert.equal(h.getChart().indicators.some((i) => i.id === 'macd'), false);
    assert.equal(h.getChart().indicators.some((i) => i.id === 'rsi'), true);
    assert.equal(h.getChart().drawings.length, 1);

    // 16. "Remove that indicator." using conversational reference from multi.updatedRefs!
    const refTelemetry = buildStructureTelemetryForAi(bars, h.getChart(), h.getOverlays(), multi.updatedRefs);
    assert.ok(refTelemetry.includes('LastRef='));

    const removeRef = executeValidatedActionBatch(
      [{ id: 'rm_ref', raw: { type: 'remove_indicator', uid: multi.updatedRefs.lastIndicatorUid } }],
      {
        getChart: h.getChart,
        getBars: () => bars,
        getOverlays: h.getOverlays,
        recentRefs: multi.updatedRefs,
      },
      h.adapters
    );
    assert.equal(removeRef.overallStatus, 'applied');
    assert.equal(h.getChart().indicators.some((i) => i.id === 'rsi'), false);

    // 15. "Change the chart to 4H."
    const tfRes = executeValidatedActionBatch(
      [{ id: 'tf1', raw: { type: 'set_chart', timeframe: '4H' } }],
      { getChart: h.getChart, getBars: () => bars, getOverlays: h.getOverlays },
      h.adapters
    );
    assert.equal(tfRes.overallStatus, 'applied');
    assert.equal(h.getChart().tf, '4h');

    // Replay control works cleanly
    const rpRes = executeValidatedActionBatch(
      [{ id: 'rp1', raw: { type: 'control_replay', command: 'step_forward' } }],
      { getChart: h.getChart, getBars: () => bars, getOverlays: h.getOverlays },
      h.adapters
    );
    assert.equal(rpRes.overallStatus, 'applied');
    assert.equal(h.getReplay().steps, 1);
  });

  it('handles scenarios 17-19 and partial failures honestly without fabricating state', () => {
    const flatBars = makeFlatBars(20);
    const h = makeChartHarness();

    // 17. Unknown indicator fails clearly
    const badInd = executeValidatedActionBatch(
      [{ id: 'bad1', raw: { type: 'add_indicator', indicatorId: 'quantum_magic_osc' } }],
      { getChart: h.getChart, getBars: () => flatBars, getOverlays: h.getOverlays },
      h.adapters
    );
    assert.equal(badInd.overallStatus, 'failed');
    assert.match(badInd.results[0].message, /Unknown indicator/i);
    assert.equal(h.getChart().indicators.length, 0);

    // 18. Missing confirmed swing anchors -> awaiting_clarification, zero fabricated drawings
    const missingSwings = executeValidatedActionBatch(
      [{ id: 'sw1', raw: { type: 'add_drawing', tool: 'trend', swingPair: 'latest_two_swing_lows' } }],
      { getChart: h.getChart, getBars: () => flatBars, getOverlays: h.getOverlays },
      h.adapters
    );
    assert.equal(missingSwings.overallStatus, 'awaiting_clarification');
    assert.equal(h.getChart().drawings.length, 0);

    // Empty bars drawing without explicit price -> failed honestly
    const noBars = executeValidatedActionBatch(
      [{ id: 'nb1', raw: { type: 'add_drawing', tool: 'hline', levelMode: 'nearest_support' } }],
      { getChart: h.getChart, getBars: () => [], getOverlays: h.getOverlays },
      h.adapters
    );
    assert.equal(noBars.overallStatus, 'failed');
    assert.equal(h.getChart().drawings.length, 0);

    // 19. Missing active chart -> recoverable error
    const noChart = executeValidatedActionBatch(
      [{ id: 'nc1', raw: { type: 'add_indicator', indicatorId: 'rsi' } }],
      { getChart: () => null, getBars: () => flatBars, getOverlays: h.getOverlays },
      h.adapters
    );
    assert.equal(noChart.overallStatus, 'failed');
    assert.match(noChart.results[0].message, /No active chart/i);

    // Partial failure: one valid + one invalid indicator
    const partial = executeValidatedActionBatch(
      [
        { id: 'p1', raw: { type: 'add_indicator', indicatorId: 'rsi' } },
        { id: 'p2', raw: { type: 'remove_indicator', indicatorId: 'macd' } },
      ],
      { getChart: h.getChart, getBars: () => flatBars, getOverlays: h.getOverlays },
      h.adapters
    );
    assert.equal(partial.overallStatus, 'partially_applied');
    assert.equal(partial.appliedCount, 1);
    assert.equal(partial.failedCount, 1);

    // Invalid parameters rejected
    assert.equal(validateMevoChatAction({ type: 'modify_indicator', indicatorId: 'ema' }).ok, false);
    assert.equal(validateMevoChatAction({ type: 'control_replay', command: 'teleport' }).ok, false);
  });

  it('streams native Gemini function_call tool events and handles malformed JSON and tools fallback retry', async () => {
    // Verify MEVO_CHART_TOOLS declares all 38 tools cleanly (23 prior + 11 read-only terminal incl. inspect_replay_state + 4 confirmation-gated mutations)
    assert.equal(MEVO_CHART_TOOLS.length, 38);
    assert.ok(MEVO_CHART_TOOLS.some((t) => t.name === 'inspect_chart_state'));
    assert.ok(MEVO_CHART_TOOLS.some((t) => t.name === 'inspect_replay_state'));
    assert.ok(MEVO_CHART_TOOLS.some((t) => t.name === 'query_knowledge_centre'));
    assert.ok(MEVO_CHART_TOOLS.some((t) => t.name === 'search_historical_analogues'));
    assert.ok(MEVO_CHART_TOOLS.some((t) => t.name === 'build_strategy_research'));

    // 1) Native streaming step.start -> arguments_delta -> step.stop emits structured SSE `action` + `alert_proposal`
    let capturedParams: Record<string, unknown> | null = null;
    const fakeAiNative = {
      models: {
        list: async () => ({
          [Symbol.asyncIterator]: async function* () {
            yield { name: 'models/gemini-helium' };
          },
        }),
      },
      interactions: {
        create: async (params: Record<string, unknown>) => {
          capturedParams = params;
          return {
            async *[Symbol.asyncIterator]() {
              yield {
                event_type: 'step.start',
                index: 0,
                step: { type: 'function_call', id: 'fc_1', name: 'add_indicator', arguments: {} },
              };
              yield {
                event_type: 'step.delta',
                index: 0,
                delta: { type: 'arguments_delta', arguments: '{"indicatorId":"rsi",' },
              };
              yield {
                event_type: 'step.delta',
                index: 0,
                delta: { type: 'arguments_delta', arguments: '"period":14}' },
              };
              yield { event_type: 'step.stop', index: 0 };
              // Malformed JSON tool call emits action_error instead of crashing
              yield {
                event_type: 'step.start',
                index: 1,
                step: { type: 'function_call', id: 'fc_2', name: 'set_chart', arguments: {} },
              };
              yield {
                event_type: 'step.delta',
                index: 1,
                delta: { type: 'arguments_delta', arguments: '{broken json' },
              };
              yield { event_type: 'step.stop', index: 1 };
              // Alert tool emits alert_proposal (scenario 14)
              yield {
                event_type: 'step.start',
                index: 2,
                step: {
                  type: 'function_call',
                  id: 'fc_3',
                  name: 'create_alert',
                  arguments: { symbol: 'BTCUSDT', price: 95000, condition: 'crosses above 95000' },
                },
              };
              yield { event_type: 'step.stop', index: 2 };
              yield {
                event_type: 'step.delta',
                index: 3,
                delta: { type: 'text', text: 'Adding RSI (14).' },
              };
            },
          };
        },
      },
    };

    const connectedModels: ConnectedAiModel[] = [
      {
        id: 'gemini-helium',
        label: 'Gemini 4 Flash (Helium)',
        shortLabel: 'Gemini Helium',
        provider: 'Google Gemini',
        tier: 'balanced',
        badge: 'FAST',
        description: '',
        thinkingLevel: 'low',
        connected: true,
      },
    ];

    const handler = createAiChatHandler({
      concurrencyGuard: new ConcurrencyGuard(2, 1),
      discoverConnectedModels: async () => ({ models: connectedModels, error: null }),
      formatErrorMessage: (err) => ({
        status: (err as { status?: number })?.status || 500,
        message: err instanceof Error ? err.message : 'err',
      }),
      createGeminiClient: () => fakeAiNative as never,
    });

    const req = {
      method: 'POST',
      ip: '127.0.0.1',
      headers: {},
      body: { prompt: 'Add RSI.', requestedModel: 'auto', history: [] },
    };
    const res = makeMockRes();
    await handler(req as never, res as never);

    assert.ok(capturedParams && Array.isArray((capturedParams as { tools?: unknown[] }).tools));
    const events = parseSseEvents(res.body);
    const meta = events.find((e) => e.type === 'meta');
    assert.equal(meta?.intent, 'chart_action');
    assert.equal(meta?.toolMode, 'native_tools');

    const actionEvt = events.find((e) => e.type === 'action');
    assert.ok(actionEvt);
    assert.deepEqual(actionEvt?.payload, { type: 'add_indicator', indicatorId: 'rsi', period: 14 });

    const errEvt = events.find((e) => e.type === 'action_error');
    assert.ok(errEvt);

    const alertEvt = events.find((e) => e.type === 'alert_proposal');
    assert.ok(alertEvt);
    assert.equal((alertEvt?.payload as { price?: number })?.price, 95000);
    assert.ok(events.some((e) => e.type === 'done'));

    // 2) Fallback retry when upstream rejects `tools` with HTTP 400
    let callCount = 0;
    const fakeAiFallback = {
      interactions: {
        create: async (params: Record<string, unknown>) => {
          callCount += 1;
          if (callCount === 1 && 'tools' in params) {
            const err = Object.assign(new Error('tools parameter is unsupported'), { status: 400 });
            throw err;
          }
          return {
            async *[Symbol.asyncIterator]() {
              yield {
                event_type: 'step.delta',
                index: 0,
                delta: {
                  type: 'text',
                  text: '```mevo-action\n{"type":"add_indicator","indicatorId":"rsi"}\n```',
                },
              };
            },
          };
        },
      },
    };

    const fallbackHandler = createAiChatHandler({
      concurrencyGuard: new ConcurrencyGuard(2, 1),
      discoverConnectedModels: async () => ({ models: connectedModels, error: null }),
      formatErrorMessage: (err) => ({
        status: (err as { status?: number })?.status || 500,
        message: err instanceof Error ? err.message : 'err',
      }),
      createGeminiClient: () => fakeAiFallback as never,
    });
    const resFb = makeMockRes();
    await fallbackHandler(req as never, resFb as never);

    assert.equal(callCount, 2);
    const fbEvents = parseSseEvents(resFb.body);
    const fbMeta = fbEvents.find((e) => e.type === 'meta');
    assert.equal(fbMeta?.toolMode, 'structured_fallback');
    assert.ok(fbEvents.some((e) => e.type === 'delta' && String(e.text).includes('mevo-action')));
  });
});

describe('Conversational Disambiguation, Custom Scripts, Trendline Intelligence & Timeout Stages', () => {
  it('Test A: resolves "add a trendline on the chart" without explicit anchors against real swings', () => {
    const upBars = makeSyntheticBars(140);
    const harness = makeChartHarness();
    const res = executeValidatedActionBatch(
      [
        {
          id: 'tr_auto_1',
          raw: {
            type: 'add_drawing',
            tool: 'trend',
          },
        },
      ],
      {
        getChart: harness.getChart,
        getBars: () => upBars,
        getOverlays: harness.getOverlays,
      },
      harness.adapters
    );

    assert.equal(res.results[0].status, 'applied');
    assert.equal(harness.getChart().drawings.length, 1);
    const drw = harness.getChart().drawings[0];
    assert.equal(drw.tool, 'trend');
    assert.ok(drw.p1 > 80_000 && drw.p2 > 80_000);
    assert.ok(drw.i2 > drw.i1);
  });

  it('Test A2: flat or unclear swings ask clarification instead of fabricating coordinates', () => {
    const flat = makeFlatBars(30);
    const res = resolveDrawingFromActionStrict({ type: 'add_drawing', tool: 'trend' }, flat);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.status, 'awaiting_clarification');
    }
  });

  it('Test B & C: resolves ordinal & direct follow-up references ("the later", "the former", "the second one", "the other one", "number one", "number two")', () => {
    const candidates = [
      { uid: 'ind_rsi_1', id: 'rsi', name: 'RSI', period: 14 },
      { uid: 'ind_custom_2', id: 'script_10am', name: '10am Open Key Levels', kind: 'mevo-script' },
    ];

    assert.equal(resolveClarificationSelection('the later', candidates)?.uid, 'ind_custom_2');
    assert.equal(resolveClarificationSelection('the latter', candidates)?.uid, 'ind_custom_2');
    assert.equal(resolveClarificationSelection('the second one', candidates)?.uid, 'ind_custom_2');
    assert.equal(resolveClarificationSelection('the other one', candidates)?.uid, 'ind_custom_2');
    assert.equal(resolveClarificationSelection('number two', candidates)?.uid, 'ind_custom_2');
    assert.equal(resolveClarificationSelection('the last one', candidates)?.uid, 'ind_custom_2');
    assert.equal(resolveClarificationSelection('2', candidates)?.uid, 'ind_custom_2');

    assert.equal(resolveClarificationSelection('the former', candidates)?.uid, 'ind_rsi_1');
    assert.equal(resolveClarificationSelection('the first one', candidates)?.uid, 'ind_rsi_1');
    assert.equal(resolveClarificationSelection('number one', candidates)?.uid, 'ind_rsi_1');
    assert.equal(resolveClarificationSelection('1', candidates)?.uid, 'ind_rsi_1');
    assert.equal(resolveClarificationSelection('RSI', candidates)?.uid, 'ind_rsi_1');
    assert.equal(resolveClarificationSelection('10am Open Key Levels', candidates)?.uid, 'ind_custom_2');

    // Server intent classifier routes clarification answers as actions rather than generic prose explain
    assert.equal(classifyUserIntent('the later'), 'chart_action');
    assert.equal(classifyUserIntent('The latter'), 'chart_action');
    assert.equal(classifyUserIntent('the second one'), 'chart_action');
    assert.equal(classifyUserIntent('the former'), 'chart_action');
    assert.equal(classifyUserIntent('the first one'), 'chart_action');
    assert.equal(classifyUserIntent('swing lows'), 'draw_object');
  });

  it('Test D & I & J: mixed operation (trendline removal + custom script targeting without deleting RSI or all indicators)', () => {
    const initialIndicators: IndicatorConfig[] = [
      { uid: 'u_rsi', id: 'rsi', period: 14, color: '#2EC4B6', width: 1.5, visible: true },
      {
        uid: 'u_10am',
        id: 'mevo_custom_10am',
        period: 14,
        kind: 'mevo-script',
        scriptId: 'scr_10am',
        scriptName: '10am Open Key Levels',
        color: '#F59E0B',
        width: 1.5,
        visible: true,
      },
    ];
    const initialDrawings: DrawingObject[] = [
      {
        id: 77,
        tool: 'trend',
        i1: 10,
        p1: 90000,
        i2: 50,
        p2: 92000,
        t1: 1000,
        t2: 2000,
        color: '#2EC4B6',
        lineWidth: 1.5,
      },
    ];

    const harness = makeChartHarness(initialIndicators, initialDrawings);

    // Step 1: Clear operation removes trendline immediately
    const step1 = executeValidatedActionBatch(
      [
        {
          id: 'step1_draw',
          raw: { type: 'remove_drawing', tool: 'trend' },
        },
      ],
      {
        getChart: harness.getChart,
        getBars: () => makeSyntheticBars(80),
        getOverlays: harness.getOverlays,
      },
      harness.adapters
    );
    assert.equal(step1.appliedCount, 1);
    assert.equal(harness.getChart().drawings.length, 0);
    assert.equal(harness.getChart().indicators.length, 2);

    // Step 2: Follow-up resolves to custom script "10am Open Key Levels" and removes ONLY it
    const step2 = executeValidatedActionBatch(
      [
        {
          id: 'step2_script',
          raw: { type: 'remove_indicator', indicatorId: '10am Open Key Levels' },
        },
      ],
      {
        getChart: harness.getChart,
        getBars: () => makeSyntheticBars(80),
        getOverlays: harness.getOverlays,
      },
      harness.adapters
    );
    assert.equal(step2.appliedCount, 1);
    assert.match(step2.results[0].message, /Removed 10am Open Key Levels/i);
    assert.equal(harness.getChart().indicators.length, 1);
    assert.equal(harness.getChart().indicators[0].id, 'rsi');
  });

  it('Test K: distinguishes built-in multi-instance indicators by period and uid without deleting all', () => {
    const initialIndicators: IndicatorConfig[] = [
      { uid: 'u_ema20', id: 'ema', period: 20, color: '#2EC4B6', width: 1.5, visible: true },
      { uid: 'u_ema200', id: 'ema', period: 200, color: '#F59E0B', width: 1.5, visible: true },
    ];
    const harness = makeChartHarness(initialIndicators);
    const res = executeValidatedActionBatch(
      [
        {
          id: 'rem_ema200',
          raw: { type: 'remove_indicator', indicatorId: 'ema', uid: 'u_ema200' },
        },
      ],
      {
        getChart: harness.getChart,
        getBars: () => makeSyntheticBars(50),
        getOverlays: harness.getOverlays,
      },
      harness.adapters
    );
    assert.equal(res.appliedCount, 1);
    assert.equal(harness.getChart().indicators.length, 1);
    assert.equal(harness.getChart().indicators[0].uid, 'u_ema20');
  });

  it('Test E & G: server streams ask_clarification events cleanly and triggers stage-level TTFT timeouts instead of 120s hangs', async () => {
    const connectedModels: ConnectedAiModel[] = [
      {
        id: 'gemini-flash-latest',
        label: 'Gemini Flash Latest',
        shortLabel: 'Flash Latest',
        provider: 'Google Gemini',
        tier: 'fast',
        badge: 'FLASH',
        description: 'Fast',
        connected: true,
      },
    ];

    // 1) ask_clarification emission
    const clarAi = {
      interactions: {
        create: async () => ({
          async *[Symbol.asyncIterator]() {
            yield {
              event_type: 'step.start',
              index: 0,
              step: {
                id: 'tc_clar_1',
                type: 'function_call',
                name: 'ask_clarification',
                arguments: {
                  question: 'Which indicator should I remove: RSI or 10am Open Key Levels?',
                  operation: 'remove_indicator',
                  candidates: [
                    { id: 'rsi', name: 'RSI' },
                    { id: 'script_10am', name: '10am Open Key Levels' },
                  ],
                },
              },
            };
            yield { event_type: 'step.stop', index: 0 };
          },
        }),
      },
    };

    const clarHandler = createAiChatHandler({
      concurrencyGuard: new ConcurrencyGuard(2, 1),
      discoverConnectedModels: async () => ({ models: connectedModels, error: null }),
      formatErrorMessage: (err) => ({ status: 500, message: err instanceof Error ? err.message : 'err' }),
      createGeminiClient: () => clarAi as never,
    });

    const clarReq = {
      method: 'POST',
      ip: '127.0.0.1',
      headers: {},
      body: { prompt: 'Remove indicator', requestedModel: 'auto', history: [] },
    };
    const clarRes = makeMockRes();
    await clarHandler(clarReq as never, clarRes as never);

    const clarEvents = parseSseEvents(clarRes.body);
    const clarEvt = clarEvents.find((e) => e.type === 'clarification_request');
    assert.ok(clarEvt);
    assert.equal(
      (clarEvt?.payload as { operation?: string })?.operation,
      'remove_indicator'
    );

    // 2) Action arrives immediately BEFORE stream stalls -> TTFT / actionTimeout catches stall quickly and emits action + 504 stage diagnostic
    const stallAfterActionAi = {
      interactions: {
        create: async (_params: Record<string, unknown>, opts?: { signal?: AbortSignal }) => ({
          async *[Symbol.asyncIterator]() {
            yield {
              event_type: 'step.start',
              index: 0,
              step: {
                id: 'tc_early_1',
                type: 'function_call',
                name: 'remove_drawing',
                arguments: { tool: 'trend' },
              },
            };
            yield { event_type: 'step.stop', index: 0 };
            // Simulate hung upstream stream after action emission
            await new Promise((_resolve, reject) => {
              const keepAlive = setTimeout(() => reject(new Error('Fallback test timeout')), 500);
              opts?.signal?.addEventListener('abort', () => {
                clearTimeout(keepAlive);
                reject(new Error('Aborted due to timeout'));
              });
            });
          },
        }),
      },
    };

    const fastTimeoutHandler = createAiChatHandler({
      concurrencyGuard: new ConcurrencyGuard(2, 1),
      discoverConnectedModels: async () => ({ models: connectedModels, error: null }),
      formatErrorMessage: (err) => ({ status: 500, message: err instanceof Error ? err.message : 'err' }),
      createGeminiClient: () => stallAfterActionAi as never,
      actionTimeoutMs: 60,
      firstTokenTimeoutMs: 500,
    });

    const stallReq = {
      method: 'POST',
      ip: '127.0.0.1',
      headers: {},
      body: { prompt: 'Remove trendline', requestedModel: 'auto', history: [] },
    };
    const stallRes = makeMockRes();
    await fastTimeoutHandler(stallReq as never, stallRes as never);

    const stallEvents = parseSseEvents(stallRes.body);
    // The action event was already flushed BEFORE the stream timed out!
    const earlyAction = stallEvents.find((e) => e.type === 'action');
    assert.ok(earlyAction);
    assert.deepEqual(earlyAction?.payload, { type: 'remove_drawing', tool: 'trend' });

    // Diagnostic timeout error was emitted promptly (status 504)
    const errEvt = stallEvents.find((e) => e.type === 'error');
    assert.ok(errEvt);
    assert.equal(errEvt?.status, 504);
    assert.ok(typeof errEvt?.stage === 'string');
  });
});

describe('MEVO AI Batch 2: Iterative Tool Results, Memory Persistence, NLU & Gemini Flash Latest Failover', () => {
  it('Batch 2 Test A & B: iterative multi-turn tool-result feedback loop executes inspect -> mutate -> returns verified results -> continues to dependent explanation', async () => {
    const models: ConnectedAiModel[] = [
      { id: 'gemini-helium', label: 'Gemini 4 Flash (Helium)', shortLabel: 'Gemini Helium', provider: 'Google Gemini', tier: 'balanced', badge: 'FAST', description: '', thinkingLevel: 'low', connected: true },
      { id: 'gemini-flash-latest', label: 'Gemini Flash Latest', shortLabel: 'Flash Latest', provider: 'Google Gemini', tier: 'fast', badge: 'FLASH', description: '', thinkingLevel: 'low', connected: true },
    ];

    const capturedInputs: Array<Array<Record<string, unknown>>> = [];
    const mockAi = {
      interactions: {
        create: async (params: { input: Array<Record<string, unknown>> }) => {
          capturedInputs.push(params.input);
          const hasFunctionResult = params.input.some((step) => step.type === 'function_result');
          if (!hasFunctionResult) {
            // Turn 1: Gemini inspects live chart, removes MACD, adds RSI, draws support line
            return {
              async *[Symbol.asyncIterator]() {
                yield {
                  event_type: 'step.start',
                  index: 0,
                  step: { id: 'tc_inspect', type: 'function_call', name: 'inspect_chart_state', arguments: { scope: 'all' } },
                };
                yield { event_type: 'step.stop', index: 0 };
                yield {
                  event_type: 'step.start',
                  index: 1,
                  step: { id: 'tc_rem_macd', type: 'function_call', name: 'remove_indicator', arguments: { indicatorId: 'macd' } },
                };
                yield { event_type: 'step.stop', index: 1 };
                yield {
                  event_type: 'step.start',
                  index: 2,
                  step: { id: 'tc_add_rsi', type: 'function_call', name: 'add_indicator', arguments: { indicatorId: 'rsi', period: 14 } },
                };
                yield { event_type: 'step.stop', index: 2 };
                yield {
                  event_type: 'step.start',
                  index: 3,
                  step: { id: 'tc_draw_sup', type: 'function_call', name: 'add_drawing', arguments: { tool: 'hline', levelMode: 'nearest_support' } },
                };
                yield { event_type: 'step.stop', index: 3 };
              },
            };
          }
          // Turn 2: After receiving verified function_result steps, Gemini summarizes actual state changes
          const lastResult = params.input.filter((s) => s.type === 'function_result').map((s) => String(s.result)).join(' ');
          return {
            async *[Symbol.asyncIterator]() {
              yield {
                event_type: 'step.delta',
                delta: {
                  type: 'text',
                  text: `Verified changes complete: ${lastResult.includes('RSI') ? 'MACD removed, RSI(14) added, and support line placed.' : 'Done.'}`,
                },
              };
            },
          };
        },
      },
    };

    const handler = createAiChatHandler({
      concurrencyGuard: new ConcurrencyGuard(2, 1),
      discoverConnectedModels: async () => ({ models, error: null }),
      formatErrorMessage: (err) => ({ status: 500, message: err instanceof Error ? err.message : 'err' }),
      createGeminiClient: () => mockAi as never,
    });

    const harness = makeChartHarness([
      { uid: 'u_macd', id: 'macd', period: 12, color: '#8B5CF6', width: 1.5, visible: true },
    ]);
    const bars = makeSyntheticBars(80);

    // Execute Turn 1
    const res1 = makeMockRes();
    await handler(
      {
        ip: '127.0.0.1',
        body: {
          prompt: 'Remove MACD, add RSI, draw a support line and explain what you changed.',
          requestedModel: 'auto',
          history: [],
          conversationId: 'conv_loop_1',
          requestId: 'req_loop_1',
        },
      } as never,
      res1 as never
    );
    const evts1 = parseSseEvents(res1.body);
    const inspectEvt = evts1.find((e) => e.type === 'inspect_request');
    const actionEvts = evts1.filter((e) => e.type === 'action');
    const turnStepsEvt = evts1.find((e) => e.type === 'turn_steps') as { steps?: Array<Record<string, unknown>> } | undefined;
    assert.ok(inspectEvt);
    assert.equal(actionEvts.length, 3);
    assert.ok(Array.isArray(turnStepsEvt?.steps) && turnStepsEvt.steps.length === 4);

    // Client executes inspect + real chart mutations cleanly
    const inspectData = buildInspectChartStateResult(harness.getChart(), bars, harness.getOverlays(), { scope: 'all' });
    const execRes = executeValidatedActionBatch(
      actionEvts.map((e) => ({ id: String(e.id), raw: e.payload })),
      {
        getChart: harness.getChart,
        getBars: () => bars,
        getOverlays: harness.getOverlays,
        autoApply: true,
      },
      harness.adapters
    );
    assert.equal(execRes.appliedCount, 3);
    assert.equal(harness.getChart().indicators.some((i) => i.id === 'macd'), false);
    assert.equal(harness.getChart().indicators.some((i) => i.id === 'rsi'), true);
    assert.equal(harness.getChart().drawings.length, 1);

    // Turn 2: Feed verified function_results & prior steps back to Gemini
    const toolResults = [
      {
        callId: String(inspectEvt?.id),
        name: 'inspect_chart_state',
        status: 'inspected',
        ok: true,
        summary: 'Inspected chart before mutations',
        result: inspectData,
      },
      ...execRes.results.map((r, i) => ({
        callId: String(actionEvts[i].id),
        name: String(actionEvts[i].toolName),
        status: r.status,
        ok: r.status === 'applied',
        summary: r.message,
        result: { indicators: harness.getChart().indicators.map((x) => x.id), drawings: harness.getChart().drawings.length },
      })),
    ];

    const res2 = makeMockRes();
    await handler(
      {
        ip: '127.0.0.1',
        body: {
          prompt: 'Remove MACD, add RSI, draw a support line and explain what you changed.',
          requestedModel: 'auto',
          history: [],
          conversationId: 'conv_loop_1',
          requestId: 'req_loop_1_cont',
          priorInteractionSteps: turnStepsEvt?.steps,
          toolResults,
          completedActionIds: execRes.results.map((r) => r.id),
        },
      } as never,
      res2 as never
    );

    const evts2 = parseSseEvents(res2.body);
    const deltas = evts2.filter((e) => e.type === 'delta').map((e) => String(e.text || '')).join('');
    assert.match(deltas, /Verified changes complete/i);
    assert.equal(capturedInputs.length, 2);
    assert.ok(capturedInputs[1].some((s) => s.type === 'function_result'));
  });

  it('Batch 2 Test C & D: persists memory across reload without re-executing completed actions and isolates conversations', () => {
    const store = new Map<string, string>();
    const storageMock: Storage = {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      key: (idx: number) => Array.from(store.keys())[idx] ?? null,
      removeItem: (k: string) => store.delete(k),
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };

    const conv1: AiConversation = {
      id: 'conv_alpha',
      title: 'Thread 1',
      symbol: 'BTCUSDT',
      updatedAt: '10:00',
      messages: [
        {
          id: 'm1',
          role: 'assistant',
          text: 'Which indicator should I modify to 50?',
          timestamp: '10:00',
          status: 'complete',
          actionLedger: [
            {
              requestId: 'req_1',
              conversationId: 'conv_alpha',
              actionId: 'act_done_already',
              toolName: 'add_indicator',
              status: 'applied',
              timestamp: 1000,
              payload: { type: 'add_indicator', indicatorId: 'ema' },
            },
          ],
        },
      ],
      memory: {
        ...createEmptyConversationMemory('conv_alpha', { symbol: 'BTCUSDT', tf: '1h' }),
        pendingClarification: {
          id: 'clar_mod_1',
          conversationId: 'conv_alpha',
          originalInstruction: 'Change indicator period to 50',
          question: 'Which EMA should I update to 50?',
          operation: 'modify_indicator',
          pendingParameters: { period: 50 },
          candidates: [
            { uid: 'u_ema20', id: 'ema', name: 'EMA (20)', period: 20 },
            { uid: 'u_ema200', id: 'ema', name: 'EMA (200)', period: 200 },
          ],
        },
      },
    };
    const conv2: AiConversation = {
      id: 'conv_beta',
      title: 'Thread 2',
      symbol: 'ETHUSDT',
      updatedAt: '10:05',
      messages: [],
      memory: createEmptyConversationMemory('conv_beta', { symbol: 'ETHUSDT', tf: '4h' }),
    };

    saveConversationsToStorage([conv1, conv2], storageMock);
    const reloaded = hydrateConversationsFromStorage(storageMock.getItem('mevo_ai_convs'), 'BTCUSDT', '1h');
    assert.equal(reloaded.length, 2);

    const restored1 = reloaded[0];
    const restored2 = reloaded[1];
    assert.ok(restored1.memory?.completedActionIds.includes('act_done_already'));
    assert.equal(restored1.memory?.pendingClarification?.pendingParameters?.period, 50);
    assert.equal(restored2.memory?.pendingClarification, null);

    // Conversation 2 must NOT resolve Conversation 1's pending clarification
    const chart = makeChartHarness([
      { uid: 'u_ema20', id: 'ema', period: 20, color: '#2EC4B6', width: 1.5, visible: true },
      { uid: 'u_ema200', id: 'ema', period: 200, color: '#F59E0B', width: 1.5, visible: true },
    ]).getChart();
    assert.ok(restored1.memory);
    assert.ok(restored2.memory);
    if (!restored1.memory || !restored2.memory) {
      throw new Error('Expected conversation memory to hydrate');
    }

    const resConv2 = resolveFollowUpWithMemory('the second one', restored2.memory, chart);
    assert.equal(resConv2.kind, 'none');

    // Batch 2 Test E: Conversation 1 preserves modify_indicator + period: 50 (fixes toggle_indicator defect!)
    const resConv1 = resolveFollowUpWithMemory('the second one', restored1.memory, chart);
    assert.equal(resConv1.kind, 'action');
    if (resConv1.kind === 'action') {
      assert.equal(resConv1.action.type, 'modify_indicator');
      assert.equal(resConv1.action.uid, 'u_ema200');
      assert.equal(resConv1.action.period, 50);
    }
  });

  it('Batch 2 Test F & G: resolves follow-up corrections ("Actually, make it 50", "Change it back") and detects stale references', () => {
    const harness = makeChartHarness([
      { uid: 'u_ema_live', id: 'ema', period: 20, color: '#2EC4B6', width: 1.5, visible: true },
    ]);
    let mem = createEmptyConversationMemory('conv_corr', { symbol: 'BTCUSDT', tf: '1h' });
    mem = recordExecutionInMemory(mem, {
      actionId: 'a1',
      fingerprint: 'add_indicator:ema:20',
      toolName: 'add_indicator',
      status: 'applied',
      summary: 'Added EMA (20)',
      rawAction: { type: 'add_indicator', indicatorId: 'ema', period: 20 },
      updatedRefs: { lastIndicatorUid: 'u_ema_live', lastIndicatorId: 'ema' },
      chartAfter: harness.getChart(),
    });

    const step1 = resolveFollowUpWithMemory('Actually, make it 50', mem, harness.getChart());
    assert.equal(step1.kind, 'action');
    if (step1.kind === 'action') {
      assert.equal(step1.action.type, 'modify_indicator');
      assert.equal(step1.action.uid, 'u_ema_live');
      assert.equal(step1.action.period, 50);
      const exec1 = executeValidatedActionBatch(
        [{ id: 'corr_1', raw: step1.action }],
        { getChart: harness.getChart, getBars: () => makeSyntheticBars(30), getOverlays: harness.getOverlays, autoApply: true },
        harness.adapters
      );
      assert.equal(exec1.appliedCount, 1);
      assert.equal(harness.getChart().indicators[0].period, 50);
      mem = step1.nextMemory;
    }

    const step2 = resolveFollowUpWithMemory('Change it back', mem, harness.getChart());
    assert.equal(step2.kind, 'action');
    if (step2.kind === 'action') {
      assert.equal(step2.action.period, 20);
      executeValidatedActionBatch(
        [{ id: 'corr_2', raw: step2.action }],
        { getChart: harness.getChart, getBars: () => makeSyntheticBars(30), getOverlays: harness.getOverlays, autoApply: true },
        harness.adapters
      );
      assert.equal(harness.getChart().indicators[0].period, 20);
    }

    // Stale reference protection after user manually removes indicator
    harness.adapters.removeIndicator?.('u_ema_live');
    const stale = resolveFollowUpWithMemory('Actually, make it 100', mem, harness.getChart());
    assert.equal(stale.kind, 'stale_reference');
  });

  it('Batch 2 Test H: distinguishes natural-language chart mutations from advisory/educational questions using NLU', async () => {
    const whyQ = interpretUserPromptDeterministic({ prompt: 'Why is RSI useful?' });
    assert.equal(whyQ.requiresChartMutation, false);
    assert.equal(whyQ.requiresToolCall, false);
    assert.equal(whyQ.primaryIntent, 'explain');

    const advisoryQ = interpretUserPromptDeterministic({ prompt: 'Would RSI be useful here on this 4h setup?' });
    assert.equal(advisoryQ.requiresChartMutation, false);
    assert.equal(advisoryQ.requiresToolCall, false);
    assert.equal(advisoryQ.primaryIntent, 'analyze');

    const casualAction = interpretUserPromptDeterministic({ prompt: 'Throw on Bollinger Bands and get rid of MACD' });
    assert.equal(casualAction.requiresChartMutation, true);
    assert.equal(casualAction.requiresToolCall, true);

    const validated = validateSemanticInterpretation({
      primaryIntent: 'chart_action',
      requiresChartMutation: true,
      requiresToolCall: true,
      shouldClarify: false,
      targetObjects: ['bb', 'macd'],
      requestedOperations: ['add', 'remove'],
      confidence: 0.91,
      reasoningSummary: 'User wants to add Bollinger Bands and remove MACD.',
    });
    assert.ok(validated);
    assert.equal(validated?.primaryIntent, 'chart_action');

    // Structured Gemini interpretation mock
    const structured = await interpretWithGeminiStructured({
      client: {
        interactions: {
          create: async () => ({
            text: JSON.stringify({
              primaryIntent: 'analyze',
              requiresChartMutation: false,
              requiresToolCall: false,
              shouldClarify: false,
              ambiguousReferences: [],
              targetObjects: ['rsi'],
              requestedOperations: [],
              confidence: 0.95,
              reasoningSummary: 'User is asking whether RSI helps without requesting chart changes.',
            }),
          }),
        },
      },
      model: 'gemini-flash-latest',
      prompt: 'Would RSI help here?',
      chartContext: 'BTCUSDT 4h',
      history: [],
    });
    assert.equal(structured.requiresChartMutation, false);
    assert.equal(structured.primaryIntent, 'analyze');
  });

  it('Batch 2 Test I & J: uses Gemini Flash Latest, blocks Flash Lite and 3.8 Flash, and fails over cleanly preserving completed actions', async () => {
    assert.deepEqual(
      SUPPORTED_GEMINI_MODELS.map((m) => m.id),
      ['gemini-4-hydrogen', 'gemini-helium', 'gemini-flash-latest']
    );
    assert.equal(BLOCKED_OR_DEPRECATED.has('gemini-3.5-flash-lite'), true);
    assert.equal(BLOCKED_OR_DEPRECATED.has('gemini-3.8-flash'), true);
    assert.equal(SUPPORTED_GEMINI_MODELS.some((m) => m.id === 'gemini-flash-latest'), true);
    assert.equal(SUPPORTED_GEMINI_MODELS.some((m) => m.id === 'gemini-3.5-flash-lite'), false);
    assert.equal(SUPPORTED_GEMINI_MODELS.some((m) => m.id === 'gemini-3.8-flash'), false);

    // Probe filtering: excludes blocked/deprecated/paid models while returning supported free-tier models
    const probe = await probeSupportedGeminiModels({
      models: {
        list: async () => ({
          async *[Symbol.asyncIterator]() {
            yield { name: 'models/gemini-4-hydrogen' };
            yield { name: 'models/gemini-3.5-flash-lite' };
            yield { name: 'models/gemini-3.8-flash' };
            yield { name: 'models/gemini-4-carbon' };
            yield { name: 'models/gemini-flash-latest' };
          },
        }),
      },
    });
    assert.deepEqual(
      probe.models.map((m) => m.id),
      ['gemini-4-hydrogen', 'gemini-flash-latest']
    );

    const breaker = new ModelCircuitBreaker({ failureThreshold: 1, cooldownMs: 30_000 });
    const quotaErr = classifyGeminiError(Object.assign(new Error('429 RESOURCE_EXHAUSTED quota exceeded'), { status: 429 }));
    assert.equal(quotaErr.category, 'quota_exhausted');
    assert.equal(quotaErr.failoverEligible, true);

    const available: ConnectedAiModel[] = [
      { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', shortLabel: 'Gemini 4H', provider: 'Google Gemini', tier: 'reasoning', badge: 'REASONING', description: '', thinkingLevel: 'high', connected: true },
      { id: 'gemini-helium', label: 'Gemini 4 Flash (Helium)', shortLabel: 'Gemini Helium', provider: 'Google Gemini', tier: 'balanced', badge: 'FAST', description: '', thinkingLevel: 'low', connected: true },
      { id: 'gemini-flash-latest', label: 'Gemini Flash Latest', shortLabel: 'Flash Latest', provider: 'Google Gemini', tier: 'fast', badge: 'FLASH', description: '', thinkingLevel: 'low', connected: true },
    ];
    breaker.recordFailure('gemini-helium', 'quota_exhausted');
    const failoverPick = selectFailoverModel('gemini-helium', quotaErr, available, breaker);
    assert.equal(failoverPick?.model.id, 'gemini-flash-latest');

    // Live handler failover: primary model fails with 429 quota -> automatic failover to gemini-flash-latest WITHOUT repeating completed actions
    const calls: string[] = [];
    const failoverHandler = createAiChatHandler({
      concurrencyGuard: new ConcurrencyGuard(2, 1),
      discoverConnectedModels: async () => ({ models: available, error: null }),
      formatErrorMessage: (err) => ({ status: 500, message: err instanceof Error ? err.message : 'err' }),
      circuitBreaker: new ModelCircuitBreaker(),
      createGeminiClient: () =>
        ({
          interactions: {
            create: async (params: { model: string }) => {
              calls.push(params.model);
              if (params.model === 'gemini-helium') {
                throw Object.assign(new Error('Quota exhausted for gemini-helium (RESOURCE_EXHAUSTED)'), { status: 429 });
              }
              return {
                async *[Symbol.asyncIterator]() {
                  yield {
                    event_type: 'step.start',
                    index: 0,
                    step: { id: 'act_already_done', type: 'function_call', name: 'add_indicator', arguments: { indicatorId: 'macd' } },
                  };
                  yield { event_type: 'step.stop', index: 0 };
                  yield {
                    event_type: 'step.start',
                    index: 1,
                    step: { id: 'act_new_rsi', type: 'function_call', name: 'add_indicator', arguments: { indicatorId: 'rsi' } },
                  };
                  yield { event_type: 'step.stop', index: 1 };
                  yield { event_type: 'step.delta', delta: { type: 'text', text: 'Applied RSI via Gemini Flash Latest.' } };
                },
              };
            },
          },
        }) as never,
    });

    const fRes = makeMockRes();
    await failoverHandler(
      {
        ip: '127.0.0.1',
        body: {
          prompt: 'Add RSI.',
          requestedModel: 'auto',
          history: [],
          completedActionIds: ['act_already_done'],
        },
      } as never,
      fRes as never
    );

    const fEvts = parseSseEvents(fRes.body);
    assert.deepEqual(calls, ['gemini-helium', 'gemini-flash-latest']);
    assert.ok(fEvts.some((e) => e.type === 'model_failover' && e.toModel === 'gemini-flash-latest'));
    const emittedActions = fEvts.filter((e) => e.type === 'action');
    // Completed action ID 'act_already_done' MUST NOT be re-emitted/re-executed!
    assert.equal(emittedActions.length, 1);
    assert.equal(emittedActions[0].id, 'act_new_rsi');

    // Full free-tier quota exhaustion stops requests cleanly with 429 and preserves state (never calls paid/unapproved models)
    const exhaustedBreaker = new ModelCircuitBreaker({ failureThreshold: 1, cooldownMs: 60_000 });
    exhaustedBreaker.recordFailure('gemini-4-hydrogen', 'quota_exhausted');
    exhaustedBreaker.recordFailure('gemini-helium', 'quota_exhausted');
    exhaustedBreaker.recordFailure('gemini-flash-latest', 'quota_exhausted');
    assert.equal(selectOptimumModel('Add RSI', available, false, 0, exhaustedBreaker), null);

    let paidCalls = 0;
    const exhaustedHandler = createAiChatHandler({
      concurrencyGuard: new ConcurrencyGuard(2, 1),
      discoverConnectedModels: async () => ({ models: available, error: null }),
      formatErrorMessage: (err) => ({ status: 500, message: err instanceof Error ? err.message : 'err' }),
      circuitBreaker: exhaustedBreaker,
      createGeminiClient: () =>
        ({
          interactions: {
            create: async () => {
              paidCalls++;
              throw new Error('Should never invoke model when free-tier quota is exhausted');
            },
          },
        }) as never,
    });
    const qRes = makeMockRes();
    await exhaustedHandler(
      {
        ip: '127.0.0.2',
        body: {
          prompt: 'Add RSI',
          requestedModel: 'auto',
          conversationId: 'conv_quota_stop',
          completedActionIds: ['act_prev_1'],
          history: [],
        },
      } as never,
      qRes as never
    );
    assert.equal(paidCalls, 0);
    assert.equal(qRes.statusCode, 429);
    const qBody = JSON.parse(qRes.body) as {
      category?: string;
      quotaExhausted?: boolean;
      preservedConversationId?: string;
      preservedCompletedActionIds?: string[];
      error?: string;
    };
    assert.equal(qBody.category, 'quota_exhausted');
    assert.equal(qBody.quotaExhausted, true);
    assert.equal(qBody.preservedConversationId, 'conv_quota_stop');
    assert.deepEqual(qBody.preservedCompletedActionIds, ['act_prev_1']);
    assert.match(qBody.error || '', /free-tier quota has been reached/i);
  });

  it('Batch 2 Test K & L: preserves partial successes on failure and records complete structured ActionLedgerEntry objects', () => {
    const harness = makeChartHarness([]);
    const bars = makeSyntheticBars(60);

    // Step 1 succeeds (add RSI), Step 2 fails (remove non-existent drawing / unknown indicator)
    const batch = executeValidatedActionBatch(
      [
        { id: 'act_ok_1', raw: { type: 'add_indicator', indicatorId: 'rsi', period: 14 } },
        { id: 'act_bad_2', raw: { type: 'remove_indicator', indicatorId: 'nonexistent_script_xyz' } },
        { id: 'act_confirm_3', raw: { type: 'clear_drawings' } },
      ],
      {
        getChart: harness.getChart,
        getBars: () => bars,
        getOverlays: harness.getOverlays,
        autoApply: true,
      },
      harness.adapters
    );

    assert.equal(batch.overallStatus, 'partially_applied');
    assert.equal(batch.appliedCount, 1);
    assert.equal(batch.failedCount, 1);
    assert.equal(batch.awaitingApprovalCount, 1);
    // RSI remains applied on the chart despite subsequent failure
    assert.equal(harness.getChart().indicators.some((i) => i.id === 'rsi'), true);

    const ledgerEntries = batch.results.map((r, idx) =>
      createActionLedgerEntry({
        requestId: 'req_audit_1',
        conversationId: 'conv_audit_1',
        actionId: r.id,
        modelUsed: 'gemini-flash-latest',
        toolName: idx === 0 ? 'add_indicator' : idx === 1 ? 'remove_indicator' : 'clear_drawings',
        chart: harness.getChart(),
        rawPayload: r.rawAction,
        result: r,
        actualResult: { activeIndicators: harness.getChart().indicators.map((i) => i.id) },
      })
    );

    assert.equal(ledgerEntries[0].status, 'applied');
    assert.equal(ledgerEntries[0].validationResult, 'valid');
    assert.equal(ledgerEntries[0].requestId, 'req_audit_1');
    assert.equal(ledgerEntries[0].conversationId, 'conv_audit_1');
    assert.equal(ledgerEntries[0].modelUsed, 'gemini-flash-latest');
    assert.equal(ledgerEntries[0].targetChart?.symbol, 'BTCUSDT');

    assert.equal(ledgerEntries[1].status, 'failed');
    assert.equal(ledgerEntries[1].validationResult, 'invalid');
    assert.ok(typeof ledgerEntries[1].errorDetails === 'string' && ledgerEntries[1].errorDetails.length > 0);

    assert.equal(ledgerEntries[2].status, 'awaiting_approval');
    assert.equal(ledgerEntries[2].validationResult, 'needs_confirmation');
  });
});
