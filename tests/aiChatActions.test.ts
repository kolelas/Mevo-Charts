import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildStructureTelemetryForAi,
  detectRecentSwings,
  extractMevoActionsFromText,
  extractMevoScriptsFromText,
  extractMevoStrategiesFromText,
  resolveDrawingFromAction,
  runInlineStrategyBacktest,
  validateMevoChatAction,
} from '../src/engine/ai/chatActions';
import type { Bar, ChartConfig } from '../src/types/mevo';

function makeSyntheticBars(count = 160): Bar[] {
  const bars: Bar[] = [];
  const start = Date.UTC(2026, 0, 1, 0, 0, 0);
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 7) * 600 + Math.cos(i / 17) * 400;
    const base = 90_000 + i * 25 + wave;
    const o = base - 40;
    const c = base + 40;
    const h = Math.max(o, c) + 120;
    const l = Math.min(o, c) - 120;
    const v = 100 + (i % 15) * 10;
    bars.push({
      t: start + i * 3_600_000,
      o,
      h,
      l,
      c,
      v,
      buyVol: v * 0.52,
      sellVol: v * 0.48,
      delta: v * 0.04,
    });
  }
  return bars;
}

describe('MEVO AI Chat Action Engine', () => {
  it('parses and normalizes mevo-action blocks including aliases and rejects invalid entries', () => {
    const reply = [
      'Applying indicators and drawings:',
      '```mevo-action',
      JSON.stringify([
        { type: 'add_indicator', indicatorId: 'bollinger', period: 20 },
        {
          type: 'add_drawing',
          tool: 'trendline',
          anchor1: { barOffset: -40, price: 'swing_low' },
          anchor2: { barOffset: -5, price: 'swing_low' },
          text: 'Support',
        },
        { type: 'set_overlay', overlay: 'volume_profile', enabled: true },
        { type: 'add_indicator', indicatorId: 'not_a_real_indicator' },
        { type: 'open_module', module: 'quant_lab', reason: 'user asked' },
      ]),
      '```',
    ].join('\n');

    const blocks = extractMevoActionsFromText(reply);
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].actions.length, 4);
    assert.equal(blocks[0].errors.length, 1);
    assert.deepEqual(blocks[0].actions[0], {
      type: 'add_indicator',
      indicatorId: 'bb',
      period: 20,
      color: undefined,
      width: undefined,
      label: undefined,
    });
    assert.equal(blocks[0].actions[1].type, 'add_drawing');
    if (blocks[0].actions[1].type === 'add_drawing') {
      assert.equal(blocks[0].actions[1].tool, 'trend');
      assert.equal(blocks[0].actions[1].text, 'Support');
    }
    assert.deepEqual(blocks[0].actions[2], {
      type: 'set_overlay',
      overlay: 'vp',
      enabled: true,
      label: undefined,
    });
    assert.equal(blocks[0].actions[3].type, 'open_module');
  });

  it('rejects 2-point drawing missing anchor2 but allows single-anchor long_pos', () => {
    const bad = validateMevoChatAction({
      type: 'add_drawing',
      tool: 'trend',
      anchor1: { barOffset: -10, price: 'low' },
    });
    assert.equal(bad.ok, false);

    const goodLong = validateMevoChatAction({
      type: 'add_drawing',
      tool: 'long_pos',
      anchor1: { barOffset: 0, price: 'close' },
      stopPrice: 89_500,
      targetPrice: 92_500,
    });
    assert.equal(goodLong.ok, true);
  });

  it('resolves trendline, fib retracement, and long position drawings onto real bars', () => {
    const bars = makeSyntheticBars(160);
    const swings = detectRecentSwings(bars, 3, 120);
    assert.ok(swings.length > 2);

    const trend = resolveDrawingFromAction(
      {
        type: 'add_drawing',
        tool: 'trend',
        anchor1: { barOffset: -40, price: 'swing_low' },
        anchor2: { barOffset: -10, price: 'swing_low' },
        color: '#2EC4B6',
        text: 'Ascending support',
      },
      bars,
      101
    );
    assert.equal(trend.id, 101);
    assert.equal(trend.tool, 'trend');
    assert.equal(typeof trend.t1, 'number');
    assert.equal(typeof trend.t2, 'number');
    assert.ok(trend.p1 > 80_000);

    const fib = resolveDrawingFromAction(
      {
        type: 'add_drawing',
        tool: 'fib',
        anchor1: { barOffset: -50, price: 'swing_low' },
        anchor2: { barOffset: -5, price: 'swing_high' },
      },
      bars,
      102
    );
    assert.ok((fib.fibLevels?.length ?? 0) > 4);
    assert.equal(fib.extendRight, true);

    const longPos = resolveDrawingFromAction(
      {
        type: 'add_drawing',
        tool: 'long_pos',
        anchor1: { barOffset: 0, price: 'close' },
      },
      bars,
      103
    );
    assert.ok((longPos.stopPrice ?? Infinity) < longPos.p1);
    assert.ok((longPos.targetPrice ?? -Infinity) > longPos.p1);
  });

  it('compiles MEVO Script blocks inline and reports errors for invalid scripts', () => {
    const reply = `
\`\`\`mevoscript
//@version=1
indicator("AI Fast EMA", overlay = true)
len = input.int(12, "Length", min = 2, max = 200)
val = ta.ema(close, len)
plot(val, "EMA", color = color.teal, linewidth = 2)
\`\`\`

\`\`\`mevoscript
//@version=1
indicator("Broken Script", overlay = true)
x = unknown_func_xyz(close)
plot(x, "Bad")
\`\`\`
`;
    const scripts = extractMevoScriptsFromText(reply);
    assert.equal(scripts.length, 2);
    assert.equal(scripts[0].compiled.isValid, true);
    assert.equal(scripts[0].compiled.name, 'AI Fast EMA');
    assert.equal(scripts[0].compiled.plots.length, 1);
    assert.equal(scripts[1].compiled.isValid, false);
    assert.ok(scripts[1].compiled.diagnostics.some((d) => d.severity === 'error'));
  });

  it('normalizes AI strategy JSON and runs real deterministic backtest inline', () => {
    const bars = makeSyntheticBars(180);
    const reply = `
\`\`\`mevo-strategy
{
  "name": "Chat EMA Cross",
  "category": "trend",
  "directionMode": "both",
  "entryLong": {
    "kind": "group",
    "id": "el",
    "logic": "AND",
    "items": [
      {
        "kind": "condition",
        "id": "c1",
        "left": { "kind": "indicator", "indicatorId": "ema", "period": 8, "output": "value" },
        "op": "crosses_above",
        "right": { "kind": "indicator", "indicatorId": "ema", "period": 21, "output": "value" }
      }
    ]
  },
  "entryShort": {
    "kind": "group",
    "id": "es",
    "logic": "AND",
    "items": [
      {
        "kind": "condition",
        "id": "c2",
        "left": { "kind": "indicator", "indicatorId": "ema", "period": 8, "output": "value" },
        "op": "crosses_below",
        "right": { "kind": "indicator", "indicatorId": "ema", "period": 21, "output": "value" }
      }
    ]
  },
  "exits": {
    "stopLossType": "atr_mult",
    "stopLossValue": 1.5,
    "atrPeriod": 14,
    "takeProfitType": "rr_mult",
    "takeProfitValue": 2.0
  }
}
\`\`\`
`;
    const strategies = extractMevoStrategiesFromText(reply);
    assert.equal(strategies.length, 1);
    const strategy = strategies[0].strategy;
    assert.ok(strategy !== null);
    if (!strategy) throw new Error('Expected strategy to be normalized');

    const report = runInlineStrategyBacktest(bars, strategy, {
      symbol: 'BTCUSDT',
      marketType: 'spot',
      timeframe: '1h',
      startingCapital: 10_000,
    });
    assert.ok(Number.isFinite(report.netReturnPct));
    assert.ok(report.totalTrades >= 1);
    assert.equal(report.datasetInfo.closedBarCount, bars.length);
  });

  it('builds compact swing-aware structure telemetry within budget', () => {
    const bars = makeSyntheticBars(160);
    const chart = {
      id: 'c1',
      symbol: 'BTCUSDT',
      tf: '1h',
      type: 'candle',
      indicators: [{ uid: 'i1', id: 'ema', period: 20, color: '#2563EB', width: 1.4, visible: true }],
      drawings: [],
      logScale: false,
      autoScale: true,
      showFootprint: false,
    } as unknown as ChartConfig;

    const tel = buildStructureTelemetryForAi(bars, chart, {
      showVP: true,
      showSessions: false,
      showDrawings: true,
    });
    assert.ok(tel.includes('Recent Swing Highs (price@barOffset):'));
    assert.ok(tel.includes('Recent Swing Lows (price@barOffset):'));
    assert.ok(tel.includes('VP=true'));
    assert.ok(tel.length < 800);
  });
});
