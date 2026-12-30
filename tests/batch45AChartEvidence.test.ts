import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildChartEvidenceSnapshot,
  CHART_EVIDENCE_SCHEMA_VERSION,
  compareChartEvidenceSnapshots,
  formatChartEvidenceForPrompt,
} from '../src/engine/ai/chartEvidenceSnapshot.ts';
import type { AdapterMeta, Bar, ChartConfig } from '../src/types/mevo.ts';

const BASE_TIME = Date.UTC(2026, 5, 1, 0, 0, 0);
const HOUR_MS = 3_600_000;

function makeBars(count: number, opts?: {
  lastOpen?: boolean;
  synthetic?: boolean;
  verifiedTaker?: boolean;
  marketType?: Bar['marketType'];
  basePrice?: number;
  timestampUnit?: Bar['timestampUnit'];
  injectDuplicateAtLast?: boolean;
  injectGapAt?: number;
}): Bar[] {
  const basePrice = opts?.basePrice ?? 100_000;
  const bars: Bar[] = [];
  for (let i = 0; i < count; i++) {
    // Deterministic oscillating trend with real swing highs/lows
    const wave = Math.sin(i * 0.45) * 800 + i * 25;
    const o = basePrice + wave - 50;
    const c = basePrice + wave + (i % 2 === 0 ? 120 : -80);
    const h = Math.max(o, c) + 180;
    const l = Math.min(o, c) - 160;
    const v = 100 + (i % 7) * 15;
    const buyVol = v * 0.58;
    const sellVol = v - buyVol;
    const isLast = i === count - 1;
    const gapShift = opts?.injectGapAt !== undefined && i >= opts.injectGapAt ? HOUR_MS * 3 : 0;
    const t =
      opts?.injectDuplicateAtLast && isLast && bars.length > 0
        ? bars[bars.length - 1].t
        : BASE_TIME + i * HOUR_MS + gapShift;

    bars.push({
      t,
      closeTime: t + HOUR_MS - 1,
      o,
      h,
      l,
      c,
      v,
      buyVol,
      sellVol,
      delta: buyVol - sellVol,
      isClosed: isLast && opts?.lastOpen ? false : true,
      isIncomplete: isLast && opts?.lastOpen ? true : false,
      marketType: opts?.synthetic ? 'synthetic' : (opts?.marketType ?? 'spot'),
      volumeClass: opts?.synthetic ? 'SYNTHETIC_DEMO' : 'ACTUAL_EXCHANGE_BASE',
      hasVerifiedTakerDelta: opts?.verifiedTaker ?? false,
      deltaProvenance: opts?.synthetic
        ? 'SYNTHETIC'
        : opts?.verifiedTaker
          ? 'EXCHANGE_TAKER_BASE'
          : 'UNAVAILABLE',
      takerBuyBaseVolume: opts?.verifiedTaker ? buyVol : null,
      baseAssetVolume: v,
      timestampUnit: opts?.timestampUnit ?? 'ms',
    });
  }
  return bars;
}

function makeChart(overrides?: Partial<ChartConfig>): ChartConfig {
  return {
    id: 'chart_main',
    symbol: 'BTCUSDT',
    pair: 'BTC/USDT',
    tf: '1h',
    marketType: 'spot',
    seriesType: 'kline',
    type: 'candle',
    logScale: false,
    autoScale: true,
    viewCount: 100,
    offset: 0,
    compareSym: null,
    showStructure: true,
    showFootprint: false,
    indicators: [],
    drawings: [],
    tempDraw: null,
    hoverBarIdx: null,
    ...overrides,
  };
}

function makeMeta(overrides?: Partial<AdapterMeta>): AdapterMeta {
  return {
    provider: 'Binance Spot',
    exchange: 'Binance',
    status: 'LIVE',
    hasL2: false,
    hasFootprint: false,
    resolution: '1h',
    timestamp: new Date(BASE_TIME + 50 * HOUR_MS).toISOString(),
    marketType: 'spot',
    seriesType: 'kline',
    wsConnected: true,
    historyComplete: true,
    ...overrides,
  };
}

describe('Batch 4.5A: Structured Chart Evidence Snapshot', () => {
  it('captures exact chart identity and generates deterministic snapshotId without mutation', () => {
    const bars = makeBars(60);
    const chart = makeChart({
      indicators: [
        { uid: 'ind_ema_20', id: 'ema', period: 20, color: '#818CF8', width: 2, visible: true },
      ],
    });
    const meta = makeMeta();

    const barsBefore = JSON.stringify(bars);
    const chartBefore = JSON.stringify(chart);

    const s1 = buildChartEvidenceSnapshot({ chart, bars, meta, nowMs: 1000 });
    const s2 = buildChartEvidenceSnapshot({ chart, bars, meta, nowMs: 999999 });

    assert.equal(s1.schemaVersion, CHART_EVIDENCE_SCHEMA_VERSION);
    assert.equal(s1.snapshotId, s2.snapshotId);
    assert.equal(s1.identity.symbol, 'BTCUSDT');
    assert.equal(s1.identity.timeframe, '1h');
    assert.equal(s1.identity.marketType, 'spot');
    assert.equal(s1.identity.exchange, 'Binance');
    assert.equal(s1.identity.provider, 'Binance Spot');
    assert.equal(s1.identity.chartType, 'candle');
    assert.equal(s1.identity.seriesType, 'kline');
    assert.equal(s1.marketData.mode, 'live');
    assert.equal(s1.marketData.isLive, true);
    assert.equal(s1.marketData.isHistorical, false);
    assert.equal(JSON.stringify(bars), barsBefore);
    assert.equal(JSON.stringify(chart), chartBefore);
  });

  it('strictly separates the latest completed candle from the live incomplete trailing candle', () => {
    const bars = makeBars(45, { lastOpen: true });
    const snapshot = buildChartEvidenceSnapshot({
      chart: makeChart(),
      bars,
      meta: makeMeta(),
    });

    assert.equal(snapshot.marketData.barCount, 45);
    assert.equal(snapshot.marketData.closedBarCount, 44);
    assert.equal(snapshot.marketData.hasIncompleteBar, true);
    assert.ok(snapshot.marketData.latestCompletedBar);
    assert.ok(snapshot.marketData.incompleteBar);
    assert.equal(snapshot.marketData.latestCompletedBar.index, 43);
    assert.equal(snapshot.marketData.latestCompletedBar.isClosed, true);
    assert.equal(snapshot.marketData.latestCompletedBar.c, bars[43].c);
    assert.equal(snapshot.marketData.incompleteBar.index, 44);
    assert.equal(snapshot.marketData.incompleteBar.isClosed, false);
    assert.equal(snapshot.marketData.incompleteBar.c, bars[44].c);
    assert.equal(snapshot.dataQuality.incompleteTrailingBar, true);
    assert.ok(
      snapshot.orderFlow.disclosures.some((d) => d.includes('still forming'))
    );
  });

  it('handles empty OHLCV bars cleanly with explicit null and unavailable states', () => {
    const snapshot = buildChartEvidenceSnapshot({
      chart: makeChart({
        indicators: [
          { uid: 'ind_rsi_14', id: 'rsi', period: 14, color: '#818CF8', width: 1.5, visible: true },
        ],
      }),
      bars: [],
      meta: makeMeta({ status: 'DISCONNECTED', wsConnected: false }),
    });

    assert.equal(snapshot.marketData.barCount, 0);
    assert.equal(snapshot.marketData.mode, 'unavailable');
    assert.equal(snapshot.marketData.latestCompletedBar, null);
    assert.equal(snapshot.marketData.incompleteBar, null);
    assert.equal(snapshot.marketData.timestampUnit, 'unavailable');
    assert.equal(snapshot.structure.regime, 'INSUFFICIENT_DATA');
    assert.equal(snapshot.orderFlow.volumeProfile, null);
    assert.equal(snapshot.orderFlow.cvdAvailable, false);
    assert.equal(snapshot.orderFlow.cvd, null);
    assert.equal(snapshot.indicators[0].status, 'unavailable');
    assert.equal(snapshot.indicators[0].value, null);
  });

  it('grounds indicator values to exact installed instance UIDs, periods, completed bar, and forming bar', () => {
    const bars = makeBars(80, { lastOpen: true, verifiedTaker: true });
    const chart = makeChart({
      indicators: [
        { uid: 'uid_rsi_7', id: 'rsi', period: 7, color: '#f59e0b', width: 1.5, visible: true },
        { uid: 'uid_ema_200', id: 'ema', period: 200, color: '#3b82f6', width: 2, visible: false },
        { uid: 'uid_macd_std', id: 'macd', period: 26, color: '#10b981', width: 1.5, visible: true, params: { fast: 12, slow: 26, signal: 9 } },
        { uid: 'uid_bb', id: 'bb', period: 20, color: '#8b5cf6', width: 1.2, visible: true, params: { mult: 2 } },
        { uid: 'uid_cvd', id: 'cvd', period: 20, color: '#06b6d4', width: 1.5, visible: true },
        { uid: 'uid_script', id: 'custom_1', kind: 'mevo-script', scriptName: 'My Custom Signal', period: 14, color: '#fff', width: 1, visible: true },
      ],
    });

    const snapshot = buildChartEvidenceSnapshot({ chart, bars, meta: makeMeta() });
    const mustFind = <T,>(val: T | undefined, label: string): T => {
      assert.ok(val !== undefined, `Expected ${label}`);
      return val;
    };
    const rsi = mustFind(snapshot.indicators.find((i) => i.uid === 'uid_rsi_7'), 'uid_rsi_7');
    const ema200 = mustFind(snapshot.indicators.find((i) => i.uid === 'uid_ema_200'), 'uid_ema_200');
    const macd = mustFind(snapshot.indicators.find((i) => i.uid === 'uid_macd_std'), 'uid_macd_std');
    const bb = mustFind(snapshot.indicators.find((i) => i.uid === 'uid_bb'), 'uid_bb');
    const cvd = mustFind(snapshot.indicators.find((i) => i.uid === 'uid_cvd'), 'uid_cvd');
    const script = mustFind(snapshot.indicators.find((i) => i.uid === 'uid_script'), 'uid_script');

    assert.equal(rsi.status, 'valid');
    assert.equal(rsi.period, 7);
    assert.equal(rsi.visible, true);
    assert.equal(rsi.isFromCompletedBar, true);
    assert.equal(rsi.barIndex, 78);
    assert.equal(rsi.barTimestamp, bars[78].t);
    assert.ok(typeof rsi.value === 'number' && rsi.value >= 0 && rsi.value <= 100);
    assert.ok(typeof rsi.priorValue === 'number');
    assert.ok(typeof rsi.formingBarValue === 'number');

    assert.equal(ema200.visible, false);
    assert.equal(ema200.status, 'insufficient_data');
    assert.equal(ema200.value, null);
    assert.ok(ema200.reason?.includes('200'));

    assert.equal(macd.status, 'valid');
    assert.ok(typeof macd.outputs.macd === 'number');
    assert.ok(typeof macd.outputs.signal === 'number');
    assert.ok(typeof macd.outputs.histogram === 'number');

    assert.equal(bb.status, 'valid');
    assert.ok((bb.outputs.upper as number) > (bb.outputs.mid as number));
    assert.ok((bb.outputs.mid as number) > (bb.outputs.lower as number));

    assert.equal(cvd.status, 'valid');
    assert.ok(typeof cvd.value === 'number' && cvd.value > 0);

    assert.equal(script.status, 'unavailable');
    assert.equal(script.value, null);
    assert.ok(script.reason?.includes('Custom MEVO Script'));
  });

  it('captures exact drawing IDs, coordinates, price levels, and effective visibility rules', () => {
    const chart = makeChart({
      drawingGroups: [
        { id: 'grp_hidden', name: 'Hidden Group', visible: false, locked: false },
      ],
      drawings: [
        {
          id: 101,
          tool: 'hline',
          i1: 10,
          p1: 101500,
          i2: 20,
          p2: 101500,
          t1: BASE_TIME + 10 * HOUR_MS,
          name: 'Weekly Resistance',
          visible: true,
        },
        {
          id: 102,
          tool: 'trend',
          i1: 5,
          p1: 99000,
          i2: 30,
          p2: 100200,
          groupId: 'grp_hidden',
          visible: true,
          locked: true,
        },
        {
          id: 103,
          tool: 'long_pos',
          i1: 20,
          p1: 100000,
          i2: 35,
          p2: 102000,
          stopPrice: 99200,
          targetPrice: 102400,
          visible: false,
        },
      ],
    });

    const snapshot = buildChartEvidenceSnapshot({
      chart,
      bars: makeBars(40),
      meta: makeMeta(),
      overlays: { showDrawings: true },
    });

    assert.equal(snapshot.drawings.length, 3);
    const d1 = snapshot.drawings.find((d) => d.id === 101);
    const d2 = snapshot.drawings.find((d) => d.id === 102);
    const d3 = snapshot.drawings.find((d) => d.id === 103);
    assert.ok(d1 && d2 && d3);

    assert.equal(d1.existsInActiveChart, true);
    assert.equal(d1.visible, true);
    assert.equal(d1.name, 'Weekly Resistance');
    assert.deepEqual(d1.priceLevels, [101500]);

    assert.equal(d2.groupVisible, false);
    assert.equal(d2.visible, false);
    assert.equal(d2.locked, true);

    assert.equal(d3.drawingSelfVisible, false);
    assert.equal(d3.visible, false);
    assert.equal(d3.stopPrice, 99200);
    assert.equal(d3.targetPrice, 102400);
    assert.ok(d3.priceLevels.includes(99200) && d3.priceLevels.includes(102400));

    // When master drawing overlay is hidden, effective visibility is false for all drawings.
    const hiddenAll = buildChartEvidenceSnapshot({
      chart,
      bars: makeBars(40),
      meta: makeMeta(),
      overlays: { showDrawings: false },
    });
    assert.ok(hiddenAll.drawings.every((d) => d.visible === false && d.overlayVisible === false));
  });

  it('keeps HTF confluence unverified when no HTF bars are supplied and verifies it when supplied', () => {
    const bars = makeBars(70);
    const withoutHtf = buildChartEvidenceSnapshot({
      chart: makeChart(),
      bars,
      meta: makeMeta(),
    });
    assert.equal(withoutHtf.structure.higherTimeframeConfluence.verified, false);
    assert.equal(withoutHtf.structure.higherTimeframeConfluence.status, null);
    assert.ok(withoutHtf.structure.totalSwingCount > 0);

    const htfBars = makeBars(40, { basePrice: 100_000 });
    const withHtf = buildChartEvidenceSnapshot({
      chart: makeChart(),
      bars,
      meta: makeMeta(),
      higherTfBars: htfBars,
      higherTfLabel: '4h',
    });
    assert.equal(withHtf.structure.higherTimeframeConfluence.verified, true);
    assert.equal(withHtf.structure.higherTimeframeConfluence.timeframe, '4h');
    assert.ok(withHtf.structure.higherTimeframeConfluence.status);
  });

  it('never fabricates order flow, CVD, footprint, or L2 depth on synthetic or unverified feeds', () => {
    const synBars = makeBars(50, { synthetic: true });
    const synSnap = buildChartEvidenceSnapshot({
      chart: makeChart({ marketType: 'synthetic' }),
      bars: synBars,
      meta: makeMeta({ marketType: 'synthetic', provider: 'Demo Synthetic', status: 'DEMO PREVIEW', wsConnected: false, hasL2: false, hasFootprint: false }),
    });

    assert.equal(synSnap.marketData.mode, 'synthetic');
    assert.equal(synSnap.marketData.isDemoSynthetic, true);
    assert.equal(synSnap.orderFlow.cvdAvailable, false);
    assert.equal(synSnap.orderFlow.cvd, null);
    assert.equal(synSnap.orderFlow.takerVolumeVerified, false);
    assert.equal(synSnap.orderFlow.footprintAvailable, false);
    assert.equal(synSnap.orderFlow.liveDepthAvailable, false);
    assert.ok(synSnap.orderFlow.disclosures.some((d) => /synthetic/i.test(d)));
    assert.ok(synSnap.orderFlow.disclosures.some((d) => /L2 order-book/i.test(d)));
    assert.ok(synSnap.orderFlow.disclosures.some((d) => /footprint/i.test(d)));
  });

  it('reports timestamp units, missing bar gaps, duplicate timestamps, and replay/EOD modes', () => {
    const gapBars = makeBars(30, { injectGapAt: 10, timestampUnit: 'us' });
    const gapSnap = buildChartEvidenceSnapshot({
      chart: makeChart(),
      bars: gapBars,
      meta: makeMeta({ status: 'END OF DAY', wsConnected: false }),
    });
    assert.equal(gapSnap.marketData.timestampUnit, 'us');
    assert.ok(gapSnap.marketData.missingBars > 0);
    assert.equal(gapSnap.marketData.mode, 'eod');
    assert.equal(gapSnap.marketData.isDelayedOrEod, true);

    const dupBars = makeBars(25, { injectDuplicateAtLast: true });
    const dupSnap = buildChartEvidenceSnapshot({
      chart: makeChart(),
      bars: dupBars,
      meta: makeMeta(),
      isReplayActive: true,
    });
    assert.ok(dupSnap.marketData.duplicateTimestamps > 0);
    assert.equal(dupSnap.marketData.mode, 'replay');
    assert.equal(dupSnap.marketData.isReplay, true);
    assert.equal(dupSnap.marketData.isHistorical, true);
  });

  it('detects symbol, timeframe, indicator, drawing, and bar changes via compareChartEvidenceSnapshots', () => {
    const barsA = makeBars(50);
    const snapA = buildChartEvidenceSnapshot({
      chart: makeChart({
        indicators: [{ uid: 'i1', id: 'ema', period: 20, color: '#fff', width: 1, visible: true }],
        drawings: [{ id: 1, tool: 'hline', i1: 5, p1: 100500, i2: 10, p2: 100500 }],
      }),
      bars: barsA,
      meta: makeMeta(),
    });

    const same = compareChartEvidenceSnapshots(snapA, buildChartEvidenceSnapshot({
      chart: makeChart({
        indicators: [{ uid: 'i1', id: 'ema', period: 20, color: '#fff', width: 1, visible: true }],
        drawings: [{ id: 1, tool: 'hline', i1: 5, p1: 100500, i2: 10, p2: 100500 }],
      }),
      bars: barsA,
      meta: makeMeta(),
    }));
    assert.equal(same.sameState, true);
    assert.deepEqual(same.changedDimensions, []);

    const snapB = buildChartEvidenceSnapshot({
      chart: makeChart({
        symbol: 'ETHUSDT',
        tf: '4h',
        indicators: [],
        drawings: [],
      }),
      bars: makeBars(55, { basePrice: 3_500 }),
      meta: makeMeta(),
    });
    const diff = compareChartEvidenceSnapshots(snapA, snapB);
    assert.equal(diff.sameState, false);
    assert.ok(diff.changedDimensions.includes('symbol'));
    assert.ok(diff.changedDimensions.includes('timeframe'));
    assert.ok(diff.changedDimensions.includes('bars'));
    assert.ok(diff.changedDimensions.includes('completedBar'));
    assert.ok(diff.changedDimensions.includes('indicators'));
    assert.ok(diff.changedDimensions.includes('drawings'));
  });

  it('formats a compact bounded prompt packet without exposing raw JSON or internal snapshot IDs', () => {
    const snap = buildChartEvidenceSnapshot({
      chart: makeChart({
        indicators: [{ uid: 'ind_rsi_14', id: 'rsi', period: 14, color: '#818CF8', width: 1.5, visible: true }],
        drawings: [{ id: 42, tool: 'hline', i1: 10, p1: 100250, i2: 20, p2: 100250, name: 'Pivot' }],
      }),
      bars: makeBars(60, { lastOpen: true, verifiedTaker: true }),
      meta: makeMeta(),
    });

    const formatted = formatChartEvidenceForPrompt(snap, { maxChars: 1600 });
    assert.ok(formatted.includes('BTCUSDT'));
    assert.ok(formatted.includes('Latest Completed Candle'));
    assert.ok(formatted.includes('Live Forming Candle (NOT finalized)'));
    assert.ok(formatted.includes('#42 "Pivot"'));
    assert.ok(formatted.includes('Higher-TF Confluence: unavailable'));
    assert.equal(formatted.includes(snap.snapshotId), false);
    assert.ok(formatted.length <= 1600);
  });
});
