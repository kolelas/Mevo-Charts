import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  buildChartEvidenceSnapshot,
  CHART_EVIDENCE_SCHEMA_VERSION,
  compareChartEvidenceSnapshots,
  formatChartEvidenceForPrompt,
  sha256Hex,
  type ChartEvidenceSnapshot,
  type HigherTimeframeEvidenceInput,
} from '../src/engine/ai/chartEvidenceSnapshot.ts';
import {
  BinanceCoinmAdapter,
  BinanceSpotAdapter,
  BinanceUsdmAdapter,
  type BinanceMarket,
  type KlineRawTuple,
} from '../src/engine/binanceAdapters.ts';
import {
  applyLiveBarUpdate,
  BinanceWsStreamClient,
  normalizeWsKline,
  type BinanceWsEnvelope,
} from '../src/engine/binanceWs.ts';
import { calcVolumeProfile } from '../src/engine/indicators.ts';
import { MarketDataAdapter } from '../src/engine/marketData.ts';
import {
  recordBinanceDirectSeriesProvenance,
  resolveTrustedSeriesProvenance,
} from '../src/engine/marketDataProvenance.ts';
import { fetchMultiAssetBars } from '../src/engine/multiAssetAdapter.ts';
import { analyzeMarketStructure } from '../src/engine/quant/structure.ts';
import type {
  AdapterMeta,
  Bar,
  ChartConfig,
  ContinuousContractType,
  MarketDataProviderId,
  QuantAnalysisReport,
  SeriesType,
  Timeframe,
} from '../src/types/mevo.ts';

function makeBinanceKlineTuples(
  count: number,
  opts?: {
    startMs?: number;
    stepMs?: number;
    basePrice?: number;
    openLast?: boolean;
    omitTakerBuy?: boolean;
  }
): KlineRawTuple[] {
  const startMs = opts?.startMs ?? BASE_TIME;
  const stepMs = opts?.stepMs ?? HOUR_MS;
  const basePrice = opts?.basePrice ?? 100_000;
  const rows: KlineRawTuple[] = [];
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * 0.45) * 800 + i * 25;
    const o = basePrice + wave - 50;
    const c = basePrice + wave + (i % 2 === 0 ? 120 : -80);
    const h = Math.max(o, c) + 180;
    const l = Math.min(o, c) - 160;
    const v = 100 + (i % 7) * 15;
    const tb = opts?.omitTakerBuy ? '' : String(v * 0.58);
    const openT = startMs + i * stepMs;
    const isOpenLast = Boolean(opts?.openLast && i === count - 1);
    const closeT = isOpenLast ? Date.now() + stepMs : openT + stepMs - 1;
    rows.push([
      openT,
      String(o),
      String(h),
      String(l),
      String(c),
      String(v),
      closeT,
      String(v * c),
      500 + i,
      tb,
      opts?.omitTakerBuy ? '' : String(v * 0.58 * c),
      '0',
    ]);
  }
  return rows;
}

function tuplesToCsv(rows: KlineRawTuple[]): string {
  return rows.map((r) => r.join(',')).join('\n');
}

async function withMockFetch<T>(
  handler: (url: string) => Response | Promise<Response>,
  fn: () => Promise<T>
): Promise<T> {
  const prevFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    return handler(url);
  }) as typeof fetch;
  try {
    return await fn();
  } finally {
    globalThis.fetch = prevFetch;
  }
}

async function loadTrustedBinanceBars(params: {
  market?: BinanceMarket;
  symbol?: string;
  pair?: string;
  seriesType?: SeriesType;
  contractType?: ContinuousContractType;
  interval: Timeframe;
  rows?: KlineRawTuple[];
  archiveRows?: KlineRawTuple[];
  includeArchive?: boolean;
  count?: number;
  stepMs?: number;
  openLast?: boolean;
  omitTakerBuy?: boolean;
  startMs?: number;
}): Promise<{ bars: Bar[]; baseBars: Bar[]; baseInterval: Timeframe }> {
  const market = params.market ?? 'spot';
  const symbol = params.symbol ?? (market === 'coinm' ? 'BTCUSD_PERP' : 'BTCUSDT');
  const adapter =
    market === 'usdm'
      ? new BinanceUsdmAdapter()
      : market === 'coinm'
        ? new BinanceCoinmAdapter()
        : new BinanceSpotAdapter();
  const restRows =
    params.rows ??
    makeBinanceKlineTuples(params.count ?? 40, {
      startMs: params.startMs,
      stepMs: params.stepMs ?? HOUR_MS,
      openLast: params.openLast,
      omitTakerBuy: params.omitTakerBuy,
    });
  const res = await withMockFetch(
    (url) => {
      if (url.includes('/api/binance/archive')) {
        if (params.archiveRows && params.archiveRows.length > 0) {
          return new Response(JSON.stringify({ csvText: tuplesToCsv(params.archiveRows) }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ error: 'no archive' }), { status: 404 });
      }
      return new Response(JSON.stringify({ klines: restRows }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
    () =>
      adapter.loadBars({
        symbol,
        pair: params.pair,
        seriesType: params.seriesType,
        contractType: params.contractType,
        interval: params.interval,
        limit: restRows.length,
        includeArchive: Boolean(params.includeArchive || params.archiveRows?.length),
      })
  );
  return { bars: res.bars, baseBars: res.baseBars, baseInterval: res.baseInterval };
}

async function emitMockBinanceWsBar(params: {
  url: string;
  marketType: BinanceMarket;
  envelope: BinanceWsEnvelope;
  seriesType?: 'kline' | 'continuous';
  contractType?: 'PERPETUAL' | 'CURRENT_QUARTER' | 'NEXT_QUARTER';
}): Promise<Bar> {
  const prevWs = globalThis.WebSocket;
  let capturedBar: Bar | null = null;
  let latestSocket: MockWs | null = null;

  class MockWs {
    onopen: ((ev: Event) => void) | null = null;
    onmessage: ((ev: { data: string }) => void) | null = null;
    onerror: ((ev: Event) => void) | null = null;
    onclose: ((ev: Event) => void) | null = null;
    readonly url: string;
    constructor(url: string) {
      this.url = url;
      // Assign via closure so we can trigger onopen/onmessage deterministically
      latestSocket = this;
    }
    close(): void {
      // no-op for deterministic unit tests
    }
  }

  globalThis.WebSocket = MockWs as unknown as typeof WebSocket;
  const client = new BinanceWsStreamClient(
    params.url,
    params.marketType,
    params.seriesType ?? 'kline',
    params.contractType,
    {
      onBar: (bar) => {
        capturedBar = bar;
      },
      onStatusChange: () => {},
      onReconnectNeedGapFill: () => {},
    }
  );
  try {
    client.start();
    const sock = latestSocket as MockWs | null;
    assert.ok(sock, 'Expected mocked WebSocket instance');
    sock.onopen?.({} as Event);
    sock.onmessage?.({ data: JSON.stringify(params.envelope) });
    assert.ok(capturedBar, 'Expected BinanceWsStreamClient to emit a parsed Bar');
    return capturedBar;
  } finally {
    client.stop();
    globalThis.WebSocket = prevWs;
  }
}

const BASE_TIME = Date.UTC(2026, 5, 1, 0, 0, 0);
const HOUR_MS = 3_600_000;
const FOUR_HOURS_MS = 4 * HOUR_MS;

function makeBars(
  count: number,
  opts?: {
    lastOpen?: boolean;
    lastIncompleteFlagOnly?: boolean;
    synthetic?: boolean;
    verifiedTaker?: boolean;
    marketType?: Bar['marketType'];
    omitVolumeClass?: boolean;
    volumeClass?: Bar['volumeClass'];
    sourceLayer?: Bar['sourceLayer'];
    basePrice?: number;
    stepMs?: number;
    timestampUnit?: Bar['timestampUnit'];
    injectDuplicateAtLast?: boolean;
    injectGapAt?: number;
  }
): Bar[] {
  const basePrice = opts?.basePrice ?? 100_000;
  const stepMs = opts?.stepMs ?? HOUR_MS;
  const bars: Bar[] = [];
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * 0.45) * 800 + i * 25;
    const o = basePrice + wave - 50;
    const c = basePrice + wave + (i % 2 === 0 ? 120 : -80);
    const h = Math.max(o, c) + 180;
    const l = Math.min(o, c) - 160;
    const v = 100 + (i % 7) * 15;
    const buyVol = v * 0.58;
    const sellVol = v - buyVol;
    const isLast = i === count - 1;
    const gapShift = opts?.injectGapAt !== undefined && i >= opts.injectGapAt ? stepMs * 3 : 0;
    const t =
      opts?.injectDuplicateAtLast && isLast && bars.length > 0
        ? bars[bars.length - 1].t
        : BASE_TIME + i * stepMs + gapShift;

    const bar: Bar = {
      t,
      closeTime: t + stepMs - 1,
      o,
      h,
      l,
      c,
      v,
      buyVol,
      sellVol,
      delta: buyVol - sellVol,
      isClosed: !(isLast && opts?.lastOpen),
      isIncomplete: Boolean(isLast && (opts?.lastOpen || opts?.lastIncompleteFlagOnly)),
      marketType: opts?.synthetic ? 'synthetic' : opts?.marketType,
      hasVerifiedTakerDelta: opts?.verifiedTaker ?? false,
      deltaProvenance: opts?.synthetic
        ? 'SYNTHETIC'
        : opts?.verifiedTaker
          ? 'EXCHANGE_TAKER_BASE'
          : 'UNAVAILABLE',
      takerBuyBaseVolume: opts?.verifiedTaker ? buyVol : null,
      baseAssetVolume: v,
      timestampUnit: opts?.timestampUnit ?? 'ms',
      ...(opts?.sourceLayer ? { sourceLayer: opts.sourceLayer } : {}),
    };
    if (!opts?.omitVolumeClass) {
      bar.volumeClass = opts?.volumeClass ?? (opts?.synthetic ? 'SYNTHETIC_DEMO' : 'ACTUAL_EXCHANGE_BASE');
    }
    bars.push(bar);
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
    provider: 'Binance Spot Public Market Data',
    exchange: 'BINANCE-SPOT',
    status: 'LIVE · BINANCE WS',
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

function makeVerifiedHtfData(overrides?: Partial<HigherTimeframeEvidenceInput>): HigherTimeframeEvidenceInput {
  const htfBars = makeBars(40, {
    basePrice: 100_000,
    stepMs: FOUR_HOURS_MS,
    sourceLayer: 'archive',
    marketType: 'spot',
  });
  return {
    symbol: 'BTCUSDT',
    marketType: 'spot',
    exchange: 'BINANCE-SPOT',
    provider: 'Binance Spot Public Market Data',
    timeframe: '4h',
    bars: htfBars,
    source: 'Binance Spot 4h archive',
    meta: makeMeta({ resolution: '4h' }),
    ...overrides,
  };
}

function mustFind<T>(val: T | undefined, label: string): T {
  assert.ok(val !== undefined, `Expected ${label}`);
  return val;
}

describe('Batch 4.5A: Structured Chart Evidence Snapshot', () => {
  it('captures exact chart identity and generates deterministic SHA-256 snapshotId without mutation', () => {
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
    assert.match(s1.snapshotId, /^ev_[0-9a-f]{64}_60$/);
    assert.equal(s1.identity.symbol, 'BTCUSDT');
    assert.equal(s1.identity.timeframe, '1h');
    assert.equal(s1.identity.marketType, 'spot');
    assert.equal(s1.identity.exchange, 'BINANCE-SPOT');
    assert.equal(s1.identity.provider, 'Binance Spot Public Market Data');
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
    assert.ok(snapshot.orderFlow.disclosures.some((d) => d.includes('still forming')));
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
    assert.equal(snapshot.marketData.volumeUnit, 'unavailable');
    assert.equal(snapshot.marketData.volumeUnitVerified, false);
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

    const hiddenAll = buildChartEvidenceSnapshot({
      chart,
      bars: makeBars(40),
      meta: makeMeta(),
      overlays: { showDrawings: false },
    });
    assert.ok(hiddenAll.drawings.every((d) => d.visible === false && d.overlayVisible === false));
  });

  it('never fabricates order flow, CVD, footprint, or L2 depth on synthetic or unverified feeds', () => {
    const synBars = makeBars(50, { synthetic: true });
    const synSnap = buildChartEvidenceSnapshot({
      chart: makeChart({ marketType: 'synthetic' }),
      bars: synBars,
      meta: makeMeta({
        marketType: 'synthetic',
        provider: 'Demo Synthetic',
        exchange: 'SYNTH-SIM',
        status: 'DEMO PREVIEW',
        wsConnected: false,
        hasL2: false,
        hasFootprint: false,
      }),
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

describe('Batch 4.5A.1 — Fix A: Completed-bar isolation for structure & indicators', () => {
  it('A1-A3: forming candle (including isIncomplete=true) cannot create confirmed swing, BOS/CHoCH, FVG, or Order Block', () => {
    const completed = makeBars(45);
    // Append an extreme trailing forming candle flagged ONLY with isIncomplete: true
    // (simulating the gap where structure.ts only checked isClosed === false).
    const last = completed[completed.length - 1];
    const extremeForming: Bar = {
      ...last,
      t: last.t + HOUR_MS,
      closeTime: last.t + 2 * HOUR_MS - 1,
      o: last.h + 5000,
      h: last.h + 9000,
      l: last.h + 4500, // huge upward gap to trigger bullish FVG if included
      c: last.h + 8800, // massive break above all prior swing highs to trigger BOS/CHoCH + OB
      v: 99999,
      isClosed: undefined,
      isIncomplete: true,
    };

    const snapClosedOnly = buildChartEvidenceSnapshot({
      chart: makeChart(),
      bars: completed,
      meta: makeMeta(),
    });
    const snapWithForming = buildChartEvidenceSnapshot({
      chart: makeChart(),
      bars: [...completed, extremeForming],
      meta: makeMeta(),
    });

    // Forming candle must be exposed separately, NOT folded into confirmed structure/VP/CVD.
    assert.equal(snapWithForming.marketData.hasIncompleteBar, true);
    assert.equal(snapWithForming.marketData.closedBarCount, completed.length);
    assert.equal(snapWithForming.marketData.incompleteBar?.c, extremeForming.c);

    assert.deepEqual(snapWithForming.structure.confirmedSwings, snapClosedOnly.structure.confirmedSwings);
    assert.deepEqual(snapWithForming.structure.confirmedEvents, snapClosedOnly.structure.confirmedEvents);
    assert.deepEqual(snapWithForming.structure.fairValueGaps, snapClosedOnly.structure.fairValueGaps);
    assert.deepEqual(snapWithForming.structure.orderBlocks, snapClosedOnly.structure.orderBlocks);
    assert.deepEqual(
      snapWithForming.structure.supportResistanceZones,
      snapClosedOnly.structure.supportResistanceZones
    );
    assert.equal(snapWithForming.structure.regime, snapClosedOnly.structure.regime);
    assert.deepEqual(snapWithForming.orderFlow.volumeProfile, snapClosedOnly.orderFlow.volumeProfile);
    assert.equal(snapWithForming.orderFlow.cvd, snapClosedOnly.orderFlow.cvd);
  });

  it('A4: does not blindly reuse a precomputed quantReport tainted by a forming candle', () => {
    const completed = makeBars(45);
    const last = completed[completed.length - 1];
    const extremeForming: Bar = {
      ...last,
      t: last.t + HOUR_MS,
      closeTime: last.t + 2 * HOUR_MS - 1,
      o: last.h + 5000,
      h: last.h + 9000,
      l: last.h + 4500,
      c: last.h + 8800,
      v: 99999,
      isClosed: true, // pretend a caller fed it into quantReport before flagging incomplete
    };
    const taintedReport: QuantAnalysisReport = {
      symbol: 'BTCUSDT',
      timeframe: '1h',
      marketType: 'spot',
      sampleBars: completed.length + 1,
      dataQuality: {
        missingBarsDetected: 0,
        incompleteTrailingBar: false,
        volumeProvenance: 'Actual Traded Base Asset Volume (Quote asset volume tracked separately)',
        timestampUnit: 'ms UTC',
      },
      structure: analyzeMarketStructure([...completed, extremeForming], 3),
      stats: {} as QuantAnalysisReport['stats'],
      volumeProfile: calcVolumeProfile([...completed, extremeForming].slice(-120), 24, 0.7),
      backtest: null,
      specialists: [],
      validationChallenges: [],
    };

    const formingBar: Bar = { ...extremeForming, isClosed: false, isIncomplete: true };
    const expectedClean = analyzeMarketStructure(completed, 3);
    const expectedVp = calcVolumeProfile(completed.slice(-120), 24, 0.7);

    const snap = buildChartEvidenceSnapshot({
      chart: makeChart(),
      bars: [...completed, formingBar],
      meta: makeMeta(),
      quantReport: taintedReport,
    });

    assert.equal(snap.structure.totalEventCount, expectedClean.events.length);
    assert.deepEqual(snap.structure.fairValueGaps, expectedClean.fvgs.slice(-6));
    assert.deepEqual(snap.structure.orderBlocks, expectedClean.orderBlocks.slice(-4));
    assert.equal(snap.orderFlow.volumeProfile?.totalVolume, expectedVp?.totalVolume);
    assert.notEqual(snap.orderFlow.volumeProfile?.totalVolume, taintedReport.volumeProfile?.totalVolume);
  });

  it('A5-A6: forming-only bars keep completed indicator values null while preserving separate formingBarValue', () => {
    const formingOnly = makeBars(1, { lastOpen: true, verifiedTaker: true });
    const chart = makeChart({
      indicators: [
        { uid: 'ema1', id: 'ema', period: 1, color: '#fff', width: 1, visible: true },
        { uid: 'obv1', id: 'obv', period: 1, color: '#fff', width: 1, visible: true },
        { uid: 'rsi14', id: 'rsi', period: 14, color: '#fff', width: 1, visible: true },
        { uid: 'bd1', id: 'bardelta', period: 1, color: '#fff', width: 1, visible: true },
      ],
    });
    const snap = buildChartEvidenceSnapshot({ chart, bars: formingOnly, meta: makeMeta() });

    assert.equal(snap.marketData.closedBarCount, 0);
    assert.equal(snap.marketData.latestCompletedBar, null);
    assert.ok(snap.marketData.incompleteBar);

    const ema1 = mustFind(snap.indicators.find((i) => i.uid === 'ema1'), 'ema1');
    const obv1 = mustFind(snap.indicators.find((i) => i.uid === 'obv1'), 'obv1');
    const rsi14 = mustFind(snap.indicators.find((i) => i.uid === 'rsi14'), 'rsi14');
    const bd1 = mustFind(snap.indicators.find((i) => i.uid === 'bd1'), 'bd1');

    for (const ind of [ema1, obv1, rsi14, bd1]) {
      assert.equal(ind.value, null);
      assert.equal(ind.priorValue, null);
      assert.equal(ind.isFromCompletedBar, false);
      assert.equal(ind.barIndex, null);
      assert.equal(ind.barTimestamp, null);
      assert.equal(ind.status, 'insufficient_data');
      assert.ok(ind.reason && /completed|forming/i.test(ind.reason));
    }
    assert.equal(ema1.formingBarValue, formingOnly[0].c);
    assert.equal(typeof obv1.formingBarValue, 'number');
    assert.equal(rsi14.formingBarValue, null);
    assert.equal(bd1.formingBarValue, formingOnly[0].delta);
  });

  it('A7: completed-bar indicator & structure values remain unchanged when a forming candle is appended', () => {
    const completed = makeBars(60);
    const forming = {
      ...completed[59],
      t: completed[59].t + HOUR_MS,
      c: completed[59].c + 500,
      h: completed[59].h + 600,
      isClosed: false,
      isIncomplete: true,
    };
    const chart = makeChart({
      indicators: [{ uid: 'rsi14', id: 'rsi', period: 14, color: '#fff', width: 1, visible: true }],
    });
    const sClosed = buildChartEvidenceSnapshot({ chart, bars: completed, meta: makeMeta() });
    const sWithForming = buildChartEvidenceSnapshot({ chart, bars: [...completed, forming], meta: makeMeta() });

    assert.equal(sWithForming.indicators[0].value, sClosed.indicators[0].value);
    assert.equal(sWithForming.indicators[0].priorValue, sClosed.indicators[0].priorValue);
    assert.equal(sWithForming.indicators[0].isFromCompletedBar, true);
    assert.notEqual(sWithForming.indicators[0].formingBarValue, null);
    assert.notEqual(sWithForming.indicators[0].formingBarValue, sClosed.indicators[0].value);
  });
});

describe('Batch 4.5A.1 — Fix B: Strict higher-timeframe verification', () => {
  const baseBars = makeBars(60);
  const baseChart = makeChart({ tf: '1h' });
  const baseMeta = makeMeta();

  it('B1: verifies confluence only when symbol, marketType, provider, exchange, registered provenance, cadence, and completed bars match', async () => {
    const htfLoaded = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      interval: '4h',
      count: 40,
      stepMs: FOUR_HOURS_MS,
    });
    const snap = buildChartEvidenceSnapshot({
      chart: baseChart,
      bars: baseBars,
      meta: baseMeta,
      higherTfData: makeVerifiedHtfData({ bars: htfLoaded.bars, source: 'Binance Spot 4h REST' }),
    });
    assert.equal(snap.structure.higherTimeframeConfluence.verified, true);
    assert.equal(snap.structure.higherTimeframeConfluence.timeframe, '4h');
    assert.equal(snap.structure.higherTimeframeConfluence.providerId, 'binance-spot');
    assert.equal(snap.structure.higherTimeframeConfluence.lineageKind, 'direct');
    assert.equal(snap.structure.higherTimeframeConfluence.completedBarCount, 40);
    assert.equal(snap.structure.higherTimeframeConfluence.excludedIncompleteBars, 0);
    assert.ok(snap.structure.higherTimeframeConfluence.status);
  });

  it('B2-B6: rejects wrong symbol, same timeframe, lower timeframe, wrong marketType, and missing/unverified provenance', () => {
    const cases: Array<[string, HigherTimeframeEvidenceInput]> = [
      ['wrong symbol', makeVerifiedHtfData({ symbol: 'ETHUSDT' })],
      ['same timeframe', makeVerifiedHtfData({ timeframe: '1h', bars: makeBars(30, { stepMs: HOUR_MS, sourceLayer: 'archive', marketType: 'spot' }), meta: makeMeta({ resolution: '1h' }) })],
      ['lower timeframe', makeVerifiedHtfData({ timeframe: '15m', bars: makeBars(30, { stepMs: 900_000, sourceLayer: 'archive', marketType: 'spot' }), meta: makeMeta({ resolution: '15m' }) })],
      ['wrong marketType', makeVerifiedHtfData({ marketType: 'usdm', exchange: 'BINANCE-USDM', provider: 'Binance USDⓈ-M Futures Public Data', meta: makeMeta({ marketType: 'usdm', exchange: 'BINANCE-USDM', provider: 'Binance USDⓈ-M Futures Public Data', resolution: '4h' }) })],
      ['unverified source', makeVerifiedHtfData({ source: 'unverified scraped feed' })],
      ['missing meta and sourceLayer', makeVerifiedHtfData({ meta: undefined, bars: makeBars(30, { stepMs: FOUR_HOURS_MS, marketType: 'spot' }) })],
      ['spoofed cadence (1h bars labelled 4h)', makeVerifiedHtfData({ bars: makeBars(30, { stepMs: HOUR_MS, sourceLayer: 'archive', marketType: 'spot' }) })],
      ['wrong exchange/provider', makeVerifiedHtfData({ exchange: 'OTHER-EXCHANGE', provider: 'Other Provider' })],
    ];

    for (const [label, htf] of cases) {
      const snap = buildChartEvidenceSnapshot({
        chart: baseChart,
        bars: baseBars,
        meta: baseMeta,
        higherTfData: htf,
      });
      assert.equal(snap.structure.higherTimeframeConfluence.verified, false, `Expected reject: ${label}`);
      assert.equal(snap.structure.higherTimeframeConfluence.status, null, `Expected null status: ${label}`);
      assert.ok(snap.structure.higherTimeframeConfluence.reason, `Expected reason: ${label}`);
    }
  });

  it('B7-B8: enforces minimum completed HTF bars and excludes incomplete trailing HTF candle', async () => {
    // 10 completed + 1 forming = 11 total -> MUST be rejected after excluding forming bar!
    const shortLoaded = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      interval: '4h',
      count: 11,
      stepMs: FOUR_HOURS_MS,
      openLast: true,
    });
    const tooFewCompleted = buildChartEvidenceSnapshot({
      chart: baseChart,
      bars: baseBars,
      meta: baseMeta,
      higherTfData: makeVerifiedHtfData({ bars: shortLoaded.bars }),
    });
    assert.equal(tooFewCompleted.structure.higherTimeframeConfluence.verified, false);
    assert.equal(tooFewCompleted.structure.higherTimeframeConfluence.status, null);

    // 25 completed + 1 extreme forming -> verified, with forming bar excluded and identical status to 25 completed!
    const completedRows = makeBinanceKlineTuples(25, { stepMs: FOUR_HOURS_MS });
    const extremeFormingRow: KlineRawTuple = [
      Number(completedRows[24][0]) + FOUR_HOURS_MS,
      String(Number(completedRows[24][4])),
      String(Number(completedRows[24][2]) + 50_000),
      String(Number(completedRows[24][3])),
      String(Number(completedRows[24][4]) + 45_000),
      '200',
      Date.now() + FOUR_HOURS_MS,
      '20000000',
      100,
      '100',
      '10000000',
      '0',
    ];
    const cleanLoaded = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      interval: '4h',
      rows: completedRows,
    });
    const formingLoaded = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      interval: '4h',
      rows: [...completedRows, extremeFormingRow],
    });
    const withClean = buildChartEvidenceSnapshot({
      chart: baseChart,
      bars: baseBars,
      meta: baseMeta,
      higherTfData: makeVerifiedHtfData({ bars: cleanLoaded.bars }),
    });
    const withForming = buildChartEvidenceSnapshot({
      chart: baseChart,
      bars: baseBars,
      meta: baseMeta,
      higherTfData: makeVerifiedHtfData({ bars: formingLoaded.bars }),
    });
    assert.equal(withForming.structure.higherTimeframeConfluence.verified, true);
    assert.equal(withForming.structure.higherTimeframeConfluence.completedBarCount, 25);
    assert.equal(withForming.structure.higherTimeframeConfluence.excludedIncompleteBars, 1);
    assert.equal(
      withForming.structure.higherTimeframeConfluence.status,
      withClean.structure.higherTimeframeConfluence.status
    );
  });

  it('B9-B10: rejects bare legacy higherTfBars missing metadata and handles no HTF data', () => {
    const bareLegacy = buildChartEvidenceSnapshot({
      chart: baseChart,
      bars: baseBars,
      meta: baseMeta,
      higherTfBars: makeBars(40, { stepMs: FOUR_HOURS_MS }),
      higherTfLabel: '4h',
    });
    assert.equal(bareLegacy.structure.higherTimeframeConfluence.verified, false);
    assert.equal(bareLegacy.structure.higherTimeframeConfluence.status, null);

    const noHtf = buildChartEvidenceSnapshot({
      chart: baseChart,
      bars: baseBars,
      meta: baseMeta,
    });
    assert.equal(noHtf.structure.higherTimeframeConfluence.verified, false);
    assert.equal(noHtf.structure.higherTimeframeConfluence.status, null);
  });
});

describe('Batch 4.5A.1 — Fix C: Complete canonical SHA-256 fingerprinting & diff correctness', () => {
  it('matches standard FIPS 180-4 SHA-256 digest and ignores volatile capturedAtMs/nowMs', () => {
    assert.equal(sha256Hex('abc'), createHash('sha256').update('abc').digest('hex'));
    assert.equal(
      sha256Hex('mevo-charts-unicode-✓'),
      createHash('sha256').update('mevo-charts-unicode-✓').digest('hex')
    );

    const bars = makeBars(50);
    const chart = makeChart();
    const s1 = buildChartEvidenceSnapshot({ chart, bars, meta: makeMeta(), nowMs: 1_000 });
    const s2 = buildChartEvidenceSnapshot({ chart, bars, meta: makeMeta(), nowMs: 5_000_000 });
    assert.equal(s1.snapshotId, s2.snapshotId);
    const cmp = compareChartEvidenceSnapshots(s1, s2);
    assert.equal(cmp.sameState, true);
    assert.deepEqual(cmp.changedDimensions, []);
  });

  it('detects changes across earlier bars, drawing points/anchors, indicator outputs, VP, structure events, provenance, data quality, and feed metadata', () => {
    const baseBars = makeBars(50, { verifiedTaker: true });
    const baseChart = makeChart({
      indicators: [
        { uid: 'macd1', id: 'macd', period: 26, color: '#fff', width: 1, visible: true, params: { fast: 12, slow: 26, signal: 9 } },
      ],
      drawings: [
        {
          id: 1,
          tool: 'polyline',
          i1: 5,
          p1: 100000,
          t1: BASE_TIME + 5 * HOUR_MS,
          i2: 20,
          p2: 101000,
          t2: BASE_TIME + 20 * HOUR_MS,
          points: [{ i: 12, p: 100400, t: BASE_TIME + 12 * HOUR_MS }],
        },
      ],
    });
    const baseMeta = makeMeta();
    const baseSnap = buildChartEvidenceSnapshot({ chart: baseChart, bars: baseBars, meta: baseMeta });

    // 1. Earlier historical bar changes while latest candle stays identical
    const earlierBarModified = baseBars.map((b, idx) => (idx === 2 ? { ...b, o: b.o + 1 } : b));
    const sEarlier = buildChartEvidenceSnapshot({ chart: baseChart, bars: earlierBarModified, meta: baseMeta });
    assert.notEqual(sEarlier.snapshotId, baseSnap.snapshotId);
    assert.equal(compareChartEvidenceSnapshots(baseSnap, sEarlier).sameState, false);
    assert.ok(compareChartEvidenceSnapshots(baseSnap, sEarlier).changedDimensions.includes('bars'));

    // 2. Drawing extra-point coordinate changes
    const extraPtChart = makeChart({
      ...baseChart,
      drawings: [{ ...baseChart.drawings[0], points: [{ i: 12, p: 100455, t: BASE_TIME + 12 * HOUR_MS }] }],
    });
    const sExtraPt = buildChartEvidenceSnapshot({ chart: extraPtChart, bars: baseBars, meta: baseMeta });
    assert.notEqual(sExtraPt.snapshotId, baseSnap.snapshotId);
    assert.ok(compareChartEvidenceSnapshots(baseSnap, sExtraPt).changedDimensions.includes('drawings'));

    // 3. Drawing anchor changes
    const anchorChart = makeChart({
      ...baseChart,
      drawings: [{ ...baseChart.drawings[0], i1: 6, t1: BASE_TIME + 6 * HOUR_MS }],
    });
    const sAnchor = buildChartEvidenceSnapshot({ chart: anchorChart, bars: baseBars, meta: baseMeta });
    assert.notEqual(sAnchor.snapshotId, baseSnap.snapshotId);
    assert.ok(compareChartEvidenceSnapshots(baseSnap, sAnchor).changedDimensions.includes('drawings'));

    // 4. Indicator output change (same value, changed outputs.signal)
    const sIndOut = structuredClone(baseSnap);
    sIndOut.indicators[0].outputs.signal = (sIndOut.indicators[0].outputs.signal ?? 0) + 1.25;
    sIndOut.snapshotId = 'ev_forced_indicator_output_change';
    const dIndOut = compareChartEvidenceSnapshots(baseSnap, sIndOut);
    assert.equal(dIndOut.sameState, false);
    assert.ok(dIndOut.changedDimensions.includes('indicators'));

    // 5. Volume-profile level change
    const sVp = structuredClone(baseSnap);
    assert.ok(sVp.orderFlow.volumeProfile);
    sVp.orderFlow.volumeProfile.poc += 10;
    const dVp = compareChartEvidenceSnapshots(baseSnap, sVp);
    assert.equal(dVp.sameState, false);
    assert.ok(dVp.changedDimensions.includes('orderFlow'));

    // 6. Structure event changes without changing total event count
    const sStruct = structuredClone(baseSnap);
    sStruct.structure.confirmedEvents = [
      {
        index: 10,
        t: BASE_TIME + 10 * HOUR_MS,
        type: 'CHoCH',
        direction: 'BEARISH',
        level: 99123,
        brokenSwingIndex: 7,
        evidence: 'altered event',
      },
      ...sStruct.structure.confirmedEvents.slice(1),
    ];
    const dStruct = compareChartEvidenceSnapshots(baseSnap, sStruct);
    assert.equal(dStruct.sameState, false);
    assert.ok(dStruct.changedDimensions.includes('structure'));

    // 7. Volume provenance changes
    const sProv = structuredClone(baseSnap);
    sProv.dataQuality.volumeProvenance = 'Provider-reported units, not independently verified';
    const dProv = compareChartEvidenceSnapshots(baseSnap, sProv);
    assert.equal(dProv.sameState, false);
    assert.ok(dProv.changedDimensions.includes('dataQuality'));

    // 8. Data-quality warning changes
    const sWarn = structuredClone(baseSnap);
    sWarn.dataQuality.repaintWarnings = ['Script X uses lookahead offset [-1]'];
    const dWarn = compareChartEvidenceSnapshots(baseSnap, sWarn);
    assert.equal(dWarn.sameState, false);
    assert.ok(dWarn.changedDimensions.includes('dataQuality'));

    // 9. Meaningful market-data metadata change (feedStatus / historyComplete)
    const sFeedMeta = buildChartEvidenceSnapshot({
      chart: baseChart,
      bars: baseBars,
      meta: makeMeta({ status: 'REST ARCHIVE · POLLING', wsConnected: false, historyComplete: false }),
    });
    assert.notEqual(sFeedMeta.snapshotId, baseSnap.snapshotId);
    assert.equal(compareChartEvidenceSnapshots(baseSnap, sFeedMeta).sameState, false);
    assert.ok(compareChartEvidenceSnapshots(baseSnap, sFeedMeta).changedDimensions.includes('bars'));

    // 10. Explicit fallback 'evidence' dimension when snapshotId differs without matching field change
    const sIdOnly = { ...structuredClone(baseSnap), snapshotId: 'ev_mismatch_sentinel' };
    const dFallback = compareChartEvidenceSnapshots(baseSnap, sIdOnly);
    assert.equal(dFallback.sameState, false);
    assert.deepEqual(dFallback.changedDimensions, ['evidence']);
  });
});

describe('Batch 4.5A.1 — Fix D: Conservative volume units & provenance', () => {
  it('requires trusted registered provenance for verified volume and keeps unknown/unregistered metadata unverified', async () => {
    const cleanBars = makeBars(20, { omitVolumeClass: true, verifiedTaker: false });
    const registeredSpot = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      interval: '1h',
      count: 20,
      omitTakerBuy: true,
    });
    const registeredCoinm = await loadTrustedBinanceBars({
      market: 'coinm',
      symbol: 'BTCUSD_PERP',
      interval: '1h',
      count: 20,
      omitTakerBuy: true,
    });

    // 1. Unknown provider declaring "Base Asset" MUST remain unverified (Batch 4.5A.3)
    const sAdapter = buildChartEvidenceSnapshot({
      chart: makeChart({ marketType: 'equity' }),
      bars: cleanBars,
      meta: makeMeta({
        marketType: 'equity',
        provider: 'Custom Equities Feed',
        exchange: 'CUSTOM-EQ',
        volumeUnit: 'Base Asset (Quote vol separate)',
      }),
    });
    assert.equal(sAdapter.marketData.volumeUnit, 'Base Asset (Quote vol separate)');
    assert.equal(sAdapter.marketData.volumeUnitSource, 'adapter_metadata');
    assert.equal(sAdapter.marketData.volumeUnitVerified, false);

    // 2. Registered Binance Spot series -> verified base-asset volume
    const sBinanceSpot = buildChartEvidenceSnapshot({
      chart: makeChart({ marketType: 'spot' }),
      bars: registeredSpot.bars,
      meta: makeMeta({ volumeUnit: undefined }),
    });
    assert.equal(sBinanceSpot.marketData.volumeUnit, 'base_asset');
    assert.equal(sBinanceSpot.marketData.volumeUnitSource, 'verified_provider_mapping');
    assert.equal(sBinanceSpot.marketData.volumeUnitVerified, true);

    // 3. Unknown provider with known market type MUST NOT infer actual exchange volume
    const sUnknownSpot = buildChartEvidenceSnapshot({
      chart: makeChart({ marketType: 'spot' }),
      bars: cleanBars,
      meta: makeMeta({
        provider: 'Mystery Market Vendor',
        exchange: 'MYSTERY',
        volumeUnit: undefined,
      }),
    });
    assert.equal(sUnknownSpot.marketData.volumeUnit, 'provider_reported_units_unverified');
    assert.equal(sUnknownSpot.marketData.volumeUnitSource, 'unverified_provider_fallback');
    assert.equal(sUnknownSpot.marketData.volumeUnitVerified, false);
    assert.match(sUnknownSpot.dataQuality.volumeProvenance, /not independently verified/i);
    assert.equal(/actual traded/i.test(sUnknownSpot.dataQuality.volumeProvenance), false);

    // 4. Forex reference-rate / tick volume
    const sForex = buildChartEvidenceSnapshot({
      chart: makeChart({ marketType: 'forex', symbol: 'EURUSD' }),
      bars: makeBars(20, { marketType: 'forex', omitVolumeClass: true }),
      meta: makeMeta({
        marketType: 'forex',
        provider: 'FX Reference Feed',
        exchange: 'FX',
        volumeUnit: undefined,
      }),
    });
    assert.equal(sForex.marketData.volumeUnit, 'tick_or_reference_volume');
    assert.equal(sForex.marketData.volumeUnitVerified, false);
    assert.match(sForex.dataQuality.volumeProvenance, /tick\/reference/i);

    // 5. Synthetic/demo data
    const sSyn = buildChartEvidenceSnapshot({
      chart: makeChart({ marketType: 'synthetic' }),
      bars: makeBars(20, { synthetic: true }),
      meta: makeMeta({
        marketType: 'synthetic',
        provider: 'MEVO Synthetic Research Adapter (DEMO ONLY)',
        exchange: 'SYNTH-SIM',
        volumeUnit: 'Base Asset', // must still not masquerade as verified exchange volume
      }),
    });
    assert.equal(sSyn.marketData.volumeUnit, 'synthetic_demo_units');
    assert.equal(sSyn.marketData.volumeUnitVerified, false);

    // 6. Imported CSV data
    const sCsv = buildChartEvidenceSnapshot({
      chart: makeChart({ marketType: 'csv' }),
      bars: makeBars(20, { marketType: 'csv', volumeClass: 'IMPORTED_FILE' }),
      meta: makeMeta({
        marketType: 'csv',
        provider: 'Local CSV/JSON Import',
        exchange: 'USER-FILE',
        volumeUnit: 'Imported File Volume',
      }),
    });
    assert.equal(sCsv.marketData.volumeUnit, 'imported_units_unverified');
    assert.equal(sCsv.marketData.volumeUnitVerified, false);
    assert.match(sCsv.dataQuality.volumeProvenance, /unverified/i);

    // 7. Registered Binance COIN-M -> verified contract volume
    const sCoinm = buildChartEvidenceSnapshot({
      chart: makeChart({ marketType: 'coinm', symbol: 'BTCUSD_PERP' }),
      bars: registeredCoinm.bars,
      meta: makeMeta({
        marketType: 'coinm',
        provider: 'Binance COIN-M Futures Public Data',
        exchange: 'BINANCE-COINM',
        volumeUnit: 'Contracts (Base Asset vol separate)',
      }),
    });
    assert.equal(sCoinm.marketData.volumeUnit, 'contracts');
    assert.equal(sCoinm.marketData.volumeUnitVerified, true);
    assert.match(sCoinm.dataQuality.volumeProvenance, /contract volume/i);

    // 8. Unavailable provenance
    const sUnavail = buildChartEvidenceSnapshot({
      chart: makeChart(),
      bars: makeBars(20, { volumeClass: 'UNAVAILABLE' }),
      meta: makeMeta({ volumeUnit: undefined }),
    });
    assert.equal(sUnavail.marketData.volumeUnit, 'unavailable');
    assert.equal(sUnavail.marketData.volumeUnitVerified, false);

    // 9. CVD remains unavailable when taker volume is unverified, even on verified OHLCV volume
    assert.equal(sBinanceSpot.marketData.volumeUnitVerified, true);
    assert.equal(sBinanceSpot.orderFlow.cvdAvailable, false);
    assert.equal(sBinanceSpot.orderFlow.takerVolumeVerified, false);
    assert.equal(sBinanceSpot.orderFlow.cvd, null);
  });
});

describe('Batch 4.5A.2 — Fix A: Strict HTF source provenance (CSV & resampled hardening)', () => {
  const baseBars = makeBars(60);
  const baseChart = makeChart({ tf: '1h' });
  const baseMeta = makeMeta();

  it('A1-A3: accepts verified archive, rest, and ws direct exchange sources registered by the Binance adapter pipeline', async () => {
    const archiveRows = makeBinanceKlineTuples(30, { stepMs: FOUR_HOURS_MS });
    const restRows = makeBinanceKlineTuples(30, { stepMs: FOUR_HOURS_MS });
    const archiveLoaded = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      interval: '4h',
      rows: [],
      archiveRows,
      includeArchive: true,
    });
    const restLoaded = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      interval: '4h',
      rows: restRows,
    });
    const wsTick = await emitMockBinanceWsBar({
      url: 'wss://stream.binance.com:9443/ws/btcusdt@kline_4h',
      marketType: 'spot',
      envelope: {
        e: 'kline',
        s: 'BTCUSDT',
        k: {
          t: Number(restRows[restRows.length - 1][0]) + FOUR_HOURS_MS,
          T: Number(restRows[restRows.length - 1][6]) + FOUR_HOURS_MS,
          s: 'BTCUSDT',
          i: '4h',
          o: '101000',
          h: '101200',
          l: '100900',
          c: '101100',
          v: '125',
          n: 400,
          x: true,
          q: '12637500',
          V: '70',
          Q: '7077000',
        },
      },
    });
    const wsUpdated = applyLiveBarUpdate(restLoaded.baseBars, wsTick, '4h', 'spot');

    for (const [label, loaded] of [
      ['archive', archiveLoaded.bars],
      ['rest', restLoaded.bars],
      ['ws', wsUpdated.displayBars],
    ] as const) {
      const snap = buildChartEvidenceSnapshot({
        chart: baseChart,
        bars: baseBars,
        meta: baseMeta,
        higherTfData: makeVerifiedHtfData({
          bars: loaded,
          source: `Binance Spot 4h ${label}`,
        }),
      });
      assert.equal(snap.structure.higherTimeframeConfluence.verified, true, `Expected pass for ${label}`);
      assert.equal(snap.structure.higherTimeframeConfluence.timeframe, '4h');
      assert.ok(snap.structure.higherTimeframeConfluence.status);
    }
  });

  it('A4-A8: rejects CSV, imported volumeClass, imported taker provenance, and synthetic data even with trusted adapter metadata', () => {
    const csvBars = makeBars(30, { stepMs: FOUR_HOURS_MS, sourceLayer: 'csv', marketType: 'spot' });
    const importedVolBars = makeBars(30, {
      stepMs: FOUR_HOURS_MS,
      sourceLayer: 'archive',
      volumeClass: 'IMPORTED_FILE',
      marketType: 'spot',
    });
    const importedTakerBars = makeBars(30, {
      stepMs: FOUR_HOURS_MS,
      sourceLayer: 'archive',
      marketType: 'spot',
    }).map((b) => ({ ...b, deltaProvenance: 'IMPORTED_TAKER_BASE' as const }));
    const syntheticBars = makeBars(30, {
      stepMs: FOUR_HOURS_MS,
      sourceLayer: 'synthetic',
      synthetic: true,
    });

    const cases: Array<[string, HigherTimeframeEvidenceInput]> = [
      ['csv without meta', makeVerifiedHtfData({ meta: undefined, bars: csvBars })],
      ['csv WITH trusted Binance meta', makeVerifiedHtfData({ meta: makeMeta({ resolution: '4h' }), bars: csvBars })],
      ['IMPORTED_FILE volumeClass with trusted meta', makeVerifiedHtfData({ meta: makeMeta({ resolution: '4h' }), bars: importedVolBars })],
      ['IMPORTED_TAKER_BASE deltaProvenance with trusted meta', makeVerifiedHtfData({ meta: makeMeta({ resolution: '4h' }), bars: importedTakerBars })],
      ['synthetic bars with trusted meta', makeVerifiedHtfData({ meta: makeMeta({ resolution: '4h' }), bars: syntheticBars })],
      ['imported meta layersLoaded', makeVerifiedHtfData({ meta: makeMeta({ resolution: '4h', layersLoaded: ['csv'] }) })],
      ['imported source text', makeVerifiedHtfData({ source: 'Local CSV import' })],
      ['imported meta volumeUnit', makeVerifiedHtfData({ meta: makeMeta({ resolution: '4h', volumeUnit: 'Imported File Volume' }) })],
    ];

    for (const [label, htf] of cases) {
      const snap = buildChartEvidenceSnapshot({
        chart: baseChart,
        bars: baseBars,
        meta: baseMeta,
        higherTfData: htf,
      });
      assert.equal(snap.structure.higherTimeframeConfluence.verified, false, `Expected reject: ${label}`);
      assert.equal(snap.structure.higherTimeframeConfluence.status, null, `Expected null status: ${label}`);
      assert.ok(snap.structure.higherTimeframeConfluence.reason, `Expected reason: ${label}`);
    }
  });

  it('A9-A10: rejects caller-supplied resamplingOrigin and verifies resampled HTF only through actual registered adapter lineage', async () => {
    const resampledBars = makeBars(30, {
      stepMs: FOUR_HOURS_MS,
      sourceLayer: 'resampled',
      marketType: 'spot',
    }).map((b) => ({ ...b, isResampled: true }));

    // Missing resamplingOrigin -> fail closed
    const missingOrigin = buildChartEvidenceSnapshot({
      chart: baseChart,
      bars: baseBars,
      meta: baseMeta,
      higherTfData: makeVerifiedHtfData({ bars: resampledBars }),
    });
    assert.equal(missingOrigin.structure.higherTimeframeConfluence.verified, false);
    assert.equal(missingOrigin.structure.higherTimeframeConfluence.status, null);

    // Caller-supplied plausible resamplingOrigin on unregistered array -> MUST STILL FAIL CLOSED (Batch 4.5A.3)
    const callerOrigin = buildChartEvidenceSnapshot({
      chart: baseChart,
      bars: baseBars,
      meta: baseMeta,
      higherTfData: makeVerifiedHtfData({
        bars: resampledBars,
        resamplingOrigin: {
          originalSymbol: 'BTCUSDT',
          originalMarketType: 'spot',
          originalExchange: 'BINANCE-SPOT',
          originalProvider: 'Binance Spot Public Market Data',
          originalTimeframe: '1h',
          originalSource: 'Binance Spot 1h REST klines',
          originalSourceLayer: 'rest',
          hasImportedOrSyntheticOrigin: false,
        },
      }),
    });
    assert.equal(callerOrigin.structure.higherTimeframeConfluence.verified, false);
    assert.equal(callerOrigin.structure.higherTimeframeConfluence.status, null);
    assert.ok(callerOrigin.structure.higherTimeframeConfluence.reason);

    // Real adapter-resampled Binance series (1d -> 2d, since 2d is a custom resampled TF in Binance Spot) -> PASSES
    const twoDayStartMs = Math.floor(BASE_TIME / (2 * 86_400_000)) * (2 * 86_400_000);
    const twoDayLoaded = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      interval: '2d',
      count: 40,
      startMs: twoDayStartMs,
      stepMs: 86_400_000,
    });
    const realResampled = buildChartEvidenceSnapshot({
      chart: baseChart,
      bars: baseBars,
      meta: baseMeta,
      higherTfData: makeVerifiedHtfData({
        timeframe: '2d',
        bars: twoDayLoaded.bars,
        meta: makeMeta({ resolution: '2d' }),
      }),
    });
    assert.equal(realResampled.structure.higherTimeframeConfluence.verified, true);
    assert.equal(realResampled.structure.higherTimeframeConfluence.lineageKind, 'derived');
    assert.equal(realResampled.structure.higherTimeframeConfluence.baseTimeframe, '1d');
    assert.ok(realResampled.structure.higherTimeframeConfluence.parentSeriesDigest);
    assert.ok(realResampled.structure.higherTimeframeConfluence.status);
  });
});

describe('Batch 4.5A.2 — Fix B: Deterministic freshness band in snapshot identity & comparison', () => {
  const bars = makeBars(40);
  const lastClose = bars[bars.length - 1].closeTime ?? bars[bars.length - 1].t + HOUR_MS - 1;
  const chart = makeChart({ tf: '1h' });
  const meta = makeMeta();

  it('B1-B4: classifies freshnessBand across all three age bands and empty bars using controlled nowMs', () => {
    const fresh = buildChartEvidenceSnapshot({ chart, bars, meta, nowMs: lastClose + 0.4 * HOUR_MS });
    const mid = buildChartEvidenceSnapshot({ chart, bars, meta, nowMs: lastClose + 2 * HOUR_MS });
    const stale = buildChartEvidenceSnapshot({ chart, bars, meta, nowMs: lastClose + 4 * HOUR_MS });
    const empty = buildChartEvidenceSnapshot({ chart, bars: [], meta, nowMs: lastClose });

    assert.equal(fresh.marketData.freshnessBand, 'within_expected_interval');
    assert.equal(fresh.marketData.freshnessReference, 'latest_completed_bar');
    assert.equal(mid.marketData.freshnessBand, 'one_to_three_intervals_old');
    assert.equal(stale.marketData.freshnessBand, 'older_than_three_intervals');
    assert.equal(empty.marketData.freshnessBand, 'unavailable');
    assert.equal(empty.marketData.freshnessReference, 'unavailable');
  });

  it('B5-B7: ignores exact lag jitter within the same band and detects band crossings as freshness changes', () => {
    const f1 = buildChartEvidenceSnapshot({ chart, bars, meta, nowMs: lastClose + 10_000 });
    const f2 = buildChartEvidenceSnapshot({ chart, bars, meta, nowMs: lastClose + 500_000 });
    assert.notEqual(f1.marketData.freshnessLagMs, f2.marketData.freshnessLagMs);
    assert.equal(f1.marketData.freshnessBand, 'within_expected_interval');
    assert.equal(f2.marketData.freshnessBand, 'within_expected_interval');
    assert.equal(f1.snapshotId, f2.snapshotId);
    assert.deepEqual(compareChartEvidenceSnapshots(f1, f2), { sameState: true, changedDimensions: [] });

    const aged = buildChartEvidenceSnapshot({ chart, bars, meta, nowMs: lastClose + 2.5 * HOUR_MS });
    assert.equal(aged.marketData.freshnessBand, 'one_to_three_intervals_old');
    assert.notEqual(aged.snapshotId, f1.snapshotId);
    const diff = compareChartEvidenceSnapshots(f1, aged);
    assert.equal(diff.sameState, false);
    assert.deepEqual(diff.changedDimensions, ['freshness']);
  });

  it('B8: keeps valid forming candle fresh even when latest completed candle closed over one interval ago', () => {
    const barsWithForming = makeBars(41, { lastOpen: true });
    const forming = barsWithForming[40];
    const completedClose = barsWithForming[39].closeTime ?? barsWithForming[39].t + HOUR_MS - 1;
    // Choose nowMs > 1.2h past the completed bar's close, yet inside the forming bar's open window.
    const nowDuringForming = Math.min((forming.closeTime ?? forming.t + HOUR_MS - 1) - 1_000, completedClose + 0.9 * HOUR_MS);
    const snap = buildChartEvidenceSnapshot({
      chart,
      bars: barsWithForming,
      meta,
      nowMs: nowDuringForming,
    });
    assert.equal(snap.marketData.freshnessReference, 'forming_bar');
    assert.equal(snap.marketData.freshnessBand, 'within_expected_interval');
    assert.equal(snap.marketData.freshnessLagMs, 0);
  });
});

describe('Batch 4.5A.2 — Fix C: Exact Binance exchange+provider pair requirement', () => {
  const cleanBars = makeBars(20, { omitVolumeClass: true, verifiedTaker: false });

  it('C1: verifies all three exact Binance exchange+provider+marketType pairs when registered by trusted adapters', async () => {
    const spotLoaded = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      interval: '1h',
      count: 20,
      omitTakerBuy: true,
    });
    const usdmLoaded = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      interval: '1h',
      count: 20,
      omitTakerBuy: true,
    });
    const coinmLoaded = await loadTrustedBinanceBars({
      market: 'coinm',
      symbol: 'BTCUSD_PERP',
      interval: '1h',
      count: 20,
      omitTakerBuy: true,
    });

    const spot = buildChartEvidenceSnapshot({
      chart: makeChart({ marketType: 'spot' }),
      bars: spotLoaded.bars,
      meta: makeMeta({
        marketType: 'spot',
        exchange: 'BINANCE-SPOT',
        provider: 'Binance Spot Public Market Data',
        volumeUnit: undefined,
      }),
    });
    const usdm = buildChartEvidenceSnapshot({
      chart: makeChart({ marketType: 'usdm' }),
      bars: usdmLoaded.bars,
      meta: makeMeta({
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        volumeUnit: undefined,
      }),
    });
    const coinm = buildChartEvidenceSnapshot({
      chart: makeChart({ marketType: 'coinm', symbol: 'BTCUSD_PERP' }),
      bars: coinmLoaded.bars,
      meta: makeMeta({
        marketType: 'coinm',
        exchange: 'BINANCE-COINM',
        provider: 'Binance COIN-M Futures Public Data',
        volumeUnit: undefined,
      }),
    });

    assert.equal(spot.marketData.volumeUnit, 'base_asset');
    assert.equal(spot.marketData.volumeUnitSource, 'verified_provider_mapping');
    assert.equal(spot.marketData.volumeUnitVerified, true);
    assert.equal(usdm.marketData.volumeUnit, 'base_asset');
    assert.equal(usdm.marketData.volumeUnitSource, 'verified_provider_mapping');
    assert.equal(usdm.marketData.volumeUnitVerified, true);
    assert.equal(coinm.marketData.volumeUnit, 'contracts');
    assert.equal(coinm.marketData.volumeUnitSource, 'verified_provider_mapping');
    assert.equal(coinm.marketData.volumeUnitVerified, true);
  });

  it('C2-C8: rejects partial identity matches, wrong marketType, conflicts, imported bars, and synthetic bars', () => {
    const cases: Array<{ label: string; marketType: ChartConfig['marketType']; meta: AdapterMeta; bars: Bar[] }> = [
      { label: 'spot exchange only', marketType: 'spot', meta: makeMeta({ marketType: 'spot', exchange: 'BINANCE-SPOT', provider: 'Wrong Vendor', volumeUnit: undefined }), bars: cleanBars },
      { label: 'spot provider only', marketType: 'spot', meta: makeMeta({ marketType: 'spot', exchange: 'OTHER-EX', provider: 'Binance Spot Public Market Data', volumeUnit: undefined }), bars: cleanBars },
      { label: 'usdm exchange only', marketType: 'usdm', meta: makeMeta({ marketType: 'usdm', exchange: 'BINANCE-USDM', provider: 'Wrong Vendor', volumeUnit: undefined }), bars: cleanBars },
      { label: 'coinm provider only', marketType: 'coinm', meta: makeMeta({ marketType: 'coinm', exchange: 'OTHER-EX', provider: 'Binance COIN-M Futures Public Data', volumeUnit: undefined }), bars: cleanBars },
      { label: 'spot pair on coinm marketType', marketType: 'coinm', meta: makeMeta({ marketType: 'coinm', exchange: 'BINANCE-SPOT', provider: 'Binance Spot Public Market Data', volumeUnit: undefined }), bars: cleanBars },
      { label: 'conflicting meta marketType', marketType: 'spot', meta: makeMeta({ marketType: 'coinm', exchange: 'BINANCE-SPOT', provider: 'Binance Spot Public Market Data', volumeUnit: undefined }), bars: cleanBars },
      { label: 'conflicting volumeUnit on Binance Spot', marketType: 'spot', meta: makeMeta({ marketType: 'spot', exchange: 'BINANCE-SPOT', provider: 'Binance Spot Public Market Data', volumeUnit: 'contracts' }), bars: cleanBars },
      { label: 'conflicting volumeUnit on Binance COIN-M', marketType: 'coinm', meta: makeMeta({ marketType: 'coinm', exchange: 'BINANCE-COINM', provider: 'Binance COIN-M Futures Public Data', volumeUnit: 'base_asset' }), bars: cleanBars },
      { label: 'mixed imported bar on Binance pair', marketType: 'spot', meta: makeMeta({ marketType: 'spot', exchange: 'BINANCE-SPOT', provider: 'Binance Spot Public Market Data', volumeUnit: undefined }), bars: cleanBars.map((b, i) => (i === 0 ? { ...b, sourceLayer: 'csv' as const } : b)) },
      { label: 'mixed synthetic bar on Binance pair', marketType: 'spot', meta: makeMeta({ marketType: 'spot', exchange: 'BINANCE-SPOT', provider: 'Binance Spot Public Market Data', volumeUnit: undefined }), bars: cleanBars.map((b, i) => (i === 0 ? { ...b, volumeClass: 'SYNTHETIC_DEMO' as const } : b)) },
    ];

    for (const c of cases) {
      const snap = buildChartEvidenceSnapshot({
        chart: makeChart({ marketType: c.marketType }),
        bars: c.bars,
        meta: c.meta,
      });
      assert.equal(snap.marketData.volumeUnitVerified, false, `Expected unverified: ${c.label}`);
      assert.equal(snap.orderFlow.cvdAvailable, false, `Expected CVD unavailable: ${c.label}`);
    }
  });

  it('C9: keeps unregistered external provider volume metadata unverified while preserving reported label and independent CVD gating', () => {
    const otherProvider = buildChartEvidenceSnapshot({
      chart: makeChart({ marketType: 'equity', symbol: 'AAPL' }),
      bars: cleanBars,
      meta: makeMeta({
        marketType: 'equity',
        exchange: 'NASDAQ',
        provider: 'Licensed Equities Feed',
        volumeUnit: 'Base Asset (Quote vol separate)',
      }),
    });
    assert.equal(otherProvider.marketData.volumeUnit, 'Base Asset (Quote vol separate)');
    assert.equal(otherProvider.marketData.volumeUnitSource, 'adapter_metadata');
    assert.equal(otherProvider.marketData.volumeUnitVerified, false);
    assert.match(otherProvider.dataQuality.volumeProvenance, /not independently verified/i);
    assert.equal(otherProvider.orderFlow.cvdAvailable, false);
    assert.equal(otherProvider.orderFlow.cvd, null);
  });
});

describe('Batch 4.5A.3 — A: Trusted direct series provenance registry', () => {
  it('A1-A3: records verified direct archive, rest, and ws Binance provenance with exact sourceTier and frozen records', async () => {
    const archiveRows = makeBinanceKlineTuples(25, { stepMs: FOUR_HOURS_MS });
    const restRows = makeBinanceKlineTuples(25, { stepMs: FOUR_HOURS_MS });
    const archiveLoaded = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      interval: '4h',
      rows: [],
      archiveRows,
      includeArchive: true,
    });
    const restLoaded = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      interval: '4h',
      rows: restRows,
    });
    const wsTick = await emitMockBinanceWsBar({
      url: 'wss://stream.binance.com:9443/ws/btcusdt@kline_4h',
      marketType: 'spot',
      envelope: {
        e: 'kline',
        s: 'BTCUSDT',
        k: {
          t: Number(restRows[restRows.length - 1][0]) + FOUR_HOURS_MS,
          T: Number(restRows[restRows.length - 1][6]) + FOUR_HOURS_MS,
          s: 'BTCUSDT',
          i: '4h',
          o: '100000',
          h: '100200',
          l: '99900',
          c: '100100',
          v: '50',
          n: 120,
          x: true,
          q: '5005000',
          V: '28',
          Q: '2802800',
        },
      },
    });
    // Batch 4.5A.4: WS-only empty series stays unverified; WS bar updates a verified REST base series cleanly.
    const wsOnly = applyLiveBarUpdate([], wsTick, '4h', 'spot', { symbol: 'BTCUSDT' });
    const wsOnRest = applyLiveBarUpdate(restLoaded.baseBars, wsTick, '4h', 'spot', { symbol: 'BTCUSDT' });

    const pArch = resolveTrustedSeriesProvenance(archiveLoaded.bars);
    const pRest = resolveTrustedSeriesProvenance(restLoaded.bars);
    const pWsOnly = resolveTrustedSeriesProvenance(wsOnly.baseBars);
    const pWsOnRest = resolveTrustedSeriesProvenance(wsOnRest.baseBars);

    assert.equal(pArch.valid, true);
    assert.equal(pArch.record?.sourceTier, 'binance_archive');
    assert.equal(pArch.record?.lineageKind, 'direct');
    assert.equal(pArch.record?.verificationStatus, 'verified');
    assert.equal(Object.isFrozen(pArch.record), true);
    assert.equal(Object.isFrozen(pArch.record?.sourceLayers), true);

    assert.equal(pRest.valid, true);
    assert.equal(pRest.record?.sourceTier, 'binance_rest');
    assert.equal(pRest.record?.verificationStatus, 'verified');

    assert.equal(pWsOnly.registered, false);
    assert.equal(pWsOnly.valid, false);

    assert.equal(pWsOnRest.valid, true);
    assert.equal(pWsOnRest.record?.sourceTier, 'binance_hybrid');
    assert.deepEqual(pWsOnRest.record?.sourceLayers, ['rest', 'ws']);
    assert.equal(pWsOnRest.record?.verificationStatus, 'verified');
  });

  it('A4-A6: rejects unknown provider claiming archive, spoofed Binance strings, and unregistered fabricated metadata', () => {
    const forgedArchive = makeBars(30, {
      stepMs: FOUR_HOURS_MS,
      sourceLayer: 'archive',
      marketType: 'spot',
      volumeClass: 'ACTUAL_EXCHANGE_BASE',
    });
    const cases: Array<[string, HigherTimeframeEvidenceInput, AdapterMeta]> = [
      [
        'unknown provider with archive sourceLayer',
        makeVerifiedHtfData({
          bars: forgedArchive,
          exchange: 'UNTRUSTED-EX',
          provider: 'Unknown Archive Vendor',
          meta: makeMeta({ resolution: '4h', exchange: 'UNTRUSTED-EX', provider: 'Unknown Archive Vendor' }),
        }),
        makeMeta({ exchange: 'UNTRUSTED-EX', provider: 'Unknown Archive Vendor' }),
      ],
      [
        'spoofed Binance exchange & provider on unregistered array',
        makeVerifiedHtfData({
          bars: forgedArchive,
          exchange: 'BINANCE-SPOT',
          provider: 'Binance Spot Public Market Data',
          meta: makeMeta({ resolution: '4h' }),
        }),
        makeMeta(),
      ],
      [
        'fabricated metadata with layersLoaded archive/rest',
        makeVerifiedHtfData({
          bars: forgedArchive,
          meta: makeMeta({ resolution: '4h', layersLoaded: ['archive', 'rest'] }),
        }),
        makeMeta({ layersLoaded: ['archive', 'rest'] }),
      ],
    ];

    for (const [label, htf, meta] of cases) {
      const snap = buildChartEvidenceSnapshot({
        chart: makeChart({ tf: '1h' }),
        bars: forgedArchive,
        meta,
        higherTfData: htf,
      });
      assert.equal(snap.marketData.provenance.verified, false, `Active must be unverified: ${label}`);
      assert.equal(snap.marketData.provenance.sourceTier, 'unregistered', `Active must be unregistered: ${label}`);
      assert.equal(snap.marketData.volumeUnitVerified, false, `Volume must be unverified: ${label}`);
      assert.equal(snap.structure.higherTimeframeConfluence.verified, false, `HTF must be unverified: ${label}`);
    }
  });

  it('A7-A8: invalidates provenance when a registered array is shallow-copied or mutated in place', async () => {
    const loaded = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      interval: '4h',
      count: 25,
      stepMs: FOUR_HOURS_MS,
    });
    assert.equal(resolveTrustedSeriesProvenance(loaded.bars).valid, true);

    // Copying creates a new array identity -> unregistered
    const copied = loaded.bars.slice();
    const copiedCheck = resolveTrustedSeriesProvenance(copied);
    assert.equal(copiedCheck.registered, false);
    assert.equal(copiedCheck.valid, false);
    const copiedSnap = buildChartEvidenceSnapshot({
      chart: makeChart({ tf: '4h' }),
      bars: copied,
      meta: makeMeta({ resolution: '4h' }),
    });
    assert.equal(copiedSnap.marketData.provenance.verified, false);
    assert.equal(copiedSnap.marketData.volumeUnitVerified, false);

    // In-place mutation breaks live SHA-256 content digest -> invalid
    loaded.bars[3] = { ...loaded.bars[3], c: loaded.bars[3].c + 12.5 };
    const mutatedCheck = resolveTrustedSeriesProvenance(loaded.bars);
    assert.equal(mutatedCheck.registered, true);
    assert.equal(mutatedCheck.valid, false);
    assert.match(mutatedCheck.reason ?? '', /digest/i);
    const mutatedSnap = buildChartEvidenceSnapshot({
      chart: makeChart({ tf: '4h' }),
      bars: loaded.bars,
      meta: makeMeta({ resolution: '4h' }),
    });
    assert.equal(mutatedSnap.marketData.provenance.verified, false);
    assert.equal(mutatedSnap.marketData.volumeUnitVerified, false);
  });

  it('A9-A10: rejects mixed trusted+imported layers and synthetic series with Binance-looking metadata', async () => {
    const loaded = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      interval: '4h',
      count: 20,
      stepMs: FOUR_HOURS_MS,
    });
    const importedBar = makeBars(1, { stepMs: FOUR_HOURS_MS, sourceLayer: 'csv', marketType: 'spot' })[0];
    const mixed = applyLiveBarUpdate(
      loaded.baseBars,
      { ...importedBar, t: loaded.baseBars[loaded.baseBars.length - 1].t + FOUR_HOURS_MS },
      '4h',
      'spot',
      { symbol: 'BTCUSDT' }
    );
    const mixedProv = resolveTrustedSeriesProvenance(mixed.baseBars);
    assert.equal(mixedProv.registered, false);
    assert.equal(mixedProv.valid, false);
    assert.equal(mixedProv.record, null);
    const mixedSnap = buildChartEvidenceSnapshot({
      chart: makeChart({ tf: '4h', marketType: 'spot' }),
      bars: mixed.baseBars,
      meta: makeMeta({ resolution: '4h', marketType: 'spot' }),
    });
    assert.equal(mixedSnap.marketData.provenance.verified, false);
    assert.equal(mixedSnap.marketData.volumeUnitVerified, false);

    const adapter = new MarketDataAdapter('synthetic');
    const synBars = adapter.getBars('BTCUSDT', '1h', 40);
    const synProv = resolveTrustedSeriesProvenance(synBars);
    assert.equal(synProv.valid, true);
    assert.equal(synProv.record?.sourceTier, 'synthetic_demo');
    assert.equal(synProv.record?.verificationStatus, 'unverified');
    const synSpoofedSnap = buildChartEvidenceSnapshot({
      chart: makeChart({ marketType: 'spot' }),
      bars: synBars,
      meta: makeMeta({
        marketType: 'spot',
        exchange: 'BINANCE-SPOT',
        provider: 'Binance Spot Public Market Data',
      }),
    });
    assert.equal(synSpoofedSnap.marketData.provenance.verified, false);
    assert.equal(synSpoofedSnap.marketData.volumeUnitVerified, false);
  });
});

describe('Batch 4.5A.3 — B: Resampled lineage tied to actual base series', () => {
  it('B1-B2: verifies real adapter-resampled 1d->2d series with matching baseTimeframe, targetTimeframe, and parent digest', async () => {
    const loaded = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      interval: '2d',
      count: 44,
      stepMs: 86_400_000,
    });
    const baseProv = resolveTrustedSeriesProvenance(loaded.baseBars);
    const derivedProv = resolveTrustedSeriesProvenance(loaded.bars);
    assert.equal(baseProv.valid, true);
    assert.equal(derivedProv.valid, true);
    assert.equal(derivedProv.record?.sourceTier, 'resampled_derived');
    assert.equal(derivedProv.record?.lineageKind, 'derived');
    assert.equal(derivedProv.record?.resamplingRelation?.baseTimeframe, '1d');
    assert.equal(derivedProv.record?.resamplingRelation?.targetTimeframe, '2d');
    assert.equal(derivedProv.record?.parentSeriesDigest, baseProv.record?.seriesDigest);

    const snap = buildChartEvidenceSnapshot({
      chart: makeChart({ tf: '2d' }),
      bars: loaded.bars,
      meta: makeMeta({ resolution: '2d' }),
    });
    assert.equal(snap.marketData.provenance.verified, true);
    assert.equal(snap.marketData.provenance.lineageKind, 'derived');
    assert.equal(snap.marketData.provenance.baseTimeframe, '1d');
    assert.equal(snap.marketData.provenance.targetTimeframe, '2d');
    assert.equal(snap.marketData.provenance.parentSeriesDigest, baseProv.record?.seriesDigest);
    assert.equal(snap.marketData.volumeUnitVerified, true);
  });

  it('B3-B4: rejects unregistered resampled arrays and ignores caller-supplied resamplingOrigin even with clean flags', () => {
    const fakeResampled = makeBars(30, { stepMs: FOUR_HOURS_MS, sourceLayer: 'resampled', marketType: 'spot' }).map(
      (b) => ({ ...b, isResampled: true })
    );
    const htfNoOrigin = buildChartEvidenceSnapshot({
      chart: makeChart({ tf: '1h' }),
      bars: makeBars(60),
      meta: makeMeta(),
      higherTfData: makeVerifiedHtfData({ bars: fakeResampled }),
    });
    const htfWithSpoofOrigin = buildChartEvidenceSnapshot({
      chart: makeChart({ tf: '1h' }),
      bars: makeBars(60),
      meta: makeMeta(),
      higherTfData: makeVerifiedHtfData({
        bars: fakeResampled,
        resamplingOrigin: {
          originalSymbol: 'BTCUSDT',
          originalMarketType: 'spot',
          originalExchange: 'BINANCE-SPOT',
          originalProvider: 'Binance Spot Public Market Data',
          originalTimeframe: '1h',
          originalSource: 'Binance Spot 1h REST klines',
          originalSourceLayer: 'rest',
          hasImportedOrSyntheticOrigin: false,
        },
      }),
    });
    assert.equal(htfNoOrigin.structure.higherTimeframeConfluence.verified, false);
    assert.equal(htfWithSpoofOrigin.structure.higherTimeframeConfluence.verified, false);
    assert.equal(htfWithSpoofOrigin.structure.higherTimeframeConfluence.status, null);
  });

  it('B5-B6: invalidates derived resampled provenance when either the parent base array OR the resampled array is mutated', async () => {
    const loadedParentMut = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      interval: '2d',
      count: 44,
      stepMs: 86_400_000,
    });
    loadedParentMut.baseBars[0] = { ...loadedParentMut.baseBars[0], v: loadedParentMut.baseBars[0].v + 99 };
    const parentMutCheck = resolveTrustedSeriesProvenance(loadedParentMut.bars);
    assert.equal(parentMutCheck.valid, false);
    assert.match(parentMutCheck.reason ?? '', /parent base series/i);

    const snapParentMut = buildChartEvidenceSnapshot({
      chart: makeChart({ tf: '2d' }),
      bars: loadedParentMut.bars,
      meta: makeMeta({ resolution: '2d' }),
    });
    assert.equal(snapParentMut.marketData.provenance.verified, false);
    assert.equal(snapParentMut.marketData.volumeUnitVerified, false);

    const loadedDerivedMut = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      interval: '2d',
      count: 44,
      stepMs: 86_400_000,
    });
    loadedDerivedMut.bars[2] = { ...loadedDerivedMut.bars[2], h: loadedDerivedMut.bars[2].h + 50 };
    const derivedMutCheck = resolveTrustedSeriesProvenance(loadedDerivedMut.bars);
    assert.equal(derivedMutCheck.valid, false);
    assert.match(derivedMutCheck.reason ?? '', /digest/i);
  });

  it('B7-B11: rejects wrong symbol, wrong provider/exchange, wrong timeframe, imported CSV, and synthetic ancestry for derived HTF', async () => {
    const realDerived = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      interval: '2d',
      count: 44,
      stepMs: 86_400_000,
    });
    const wrongSymbolSnap = buildChartEvidenceSnapshot({
      chart: makeChart({ symbol: 'ETHUSDT', tf: '1h' }),
      bars: makeBars(40),
      meta: makeMeta(),
      higherTfData: makeVerifiedHtfData({ symbol: 'ETHUSDT', timeframe: '2d', bars: realDerived.bars, meta: makeMeta({ resolution: '2d' }) }),
    });
    assert.equal(wrongSymbolSnap.structure.higherTimeframeConfluence.verified, false);

    const wrongProviderSnap = buildChartEvidenceSnapshot({
      chart: makeChart({ tf: '1h' }),
      bars: makeBars(40),
      meta: makeMeta({ exchange: 'BINANCE-USDM', provider: 'Binance USDⓈ-M Futures Public Data', marketType: 'usdm' }),
      higherTfData: makeVerifiedHtfData({
        timeframe: '2d',
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        bars: realDerived.bars,
        meta: makeMeta({ marketType: 'usdm', exchange: 'BINANCE-USDM', provider: 'Binance USDⓈ-M Futures Public Data', resolution: '2d' }),
      }),
    });
    assert.equal(wrongProviderSnap.structure.higherTimeframeConfluence.verified, false);

    const wrongTfSnap = buildChartEvidenceSnapshot({
      chart: makeChart({ tf: '1h' }),
      bars: makeBars(40),
      meta: makeMeta(),
      higherTfData: makeVerifiedHtfData({ timeframe: '4h', bars: realDerived.bars, meta: makeMeta({ resolution: '4h' }) }),
    });
    assert.equal(wrongTfSnap.structure.higherTimeframeConfluence.verified, false);

    const mdAdapter = new MarketDataAdapter('binance-spot');
    const csvBars = mdAdapter.importCsvOrJson(tuplesToCsv(makeBinanceKlineTuples(30, { stepMs: 86_400_000 })), 'BTCUSDT', 'spot');
    const csvCheck = resolveTrustedSeriesProvenance(csvBars);
    assert.equal(csvCheck.record?.verificationStatus, 'unverified');
    assert.equal(csvCheck.record?.hasImportedOrSynthetic, true);

    const csvDerived = applyLiveBarUpdate(csvBars, csvBars[csvBars.length - 1], '2d', 'spot', { symbol: 'BTCUSDT' });
    assert.equal(resolveTrustedSeriesProvenance(csvDerived.displayBars).valid, false);

    const synAdapter = new MarketDataAdapter('synthetic');
    const synBase = synAdapter.getBars('BTCUSDT', '1h', 30);
    const synDerived = applyLiveBarUpdate(synBase, synBase[synBase.length - 1], '2d', 'spot', { symbol: 'BTCUSDT' });
    assert.equal(resolveTrustedSeriesProvenance(synDerived.displayBars).valid, false);
  });

  it('B12-B15: preserves mixed direct ancestry, fails closed on stale copied parent, and retains lineage through loadMoreHistory & applyLiveBarUpdate', async () => {
    const dayMs = 86_400_000;
    const olderRows = makeBinanceKlineTuples(20, { startMs: BASE_TIME - 20 * dayMs, stepMs: dayMs });
    const recentRows = makeBinanceKlineTuples(24, { startMs: BASE_TIME, stepMs: dayMs });

    const adapter = new BinanceSpotAdapter();
    const initial = await withMockFetch(
      (url) => {
        if (url.includes('/api/binance/archive')) {
          return new Response(JSON.stringify({ csvText: tuplesToCsv(olderRows) }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ klines: recentRows }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
      () => adapter.loadBars({ symbol: 'BTCUSDT', interval: '2d', limit: 24, includeArchive: true })
    );
    const initialProv = resolveTrustedSeriesProvenance(initial.bars);
    assert.equal(initialProv.valid, true);
    assert.equal(initialProv.record?.lineageKind, 'derived');
    assert.equal(initialProv.record?.hasMixedSourceLayers, true);
    assert.deepEqual(initialProv.record?.sourceLayers, ['archive', 'rest']);

    // Stale/copied parent breaks registration for live derived updates
    const copiedBase = initial.baseBars.slice();
    const wsTick = await emitMockBinanceWsBar({
      url: 'wss://stream.binance.com:9443/ws/btcusdt@kline_1d',
      marketType: 'spot',
      envelope: {
        e: 'kline',
        s: 'BTCUSDT',
        k: {
          t: Number(recentRows[recentRows.length - 1][0]) + dayMs,
          T: Number(recentRows[recentRows.length - 1][6]) + dayMs,
          s: 'BTCUSDT',
          i: '1d',
          o: '101000',
          h: '101300',
          l: '100800',
          c: '101200',
          v: '250',
          n: 900,
          x: true,
          q: '25300000',
          V: '140',
          Q: '14168000',
        },
      },
    });
    const fromCopied = applyLiveBarUpdate(copiedBase, wsTick, '2d', 'spot', { symbol: 'BTCUSDT' });
    assert.equal(resolveTrustedSeriesProvenance(fromCopied.displayBars).valid, false);

    // Real loadMoreHistory retains verified derived lineage
    const evenOlder = makeBinanceKlineTuples(16, { startMs: BASE_TIME - 36 * dayMs, stepMs: dayMs });
    const more = await withMockFetch(
      (url) => {
        if (url.includes('/api/binance/archive')) {
          return new Response(JSON.stringify({ error: 'no archive' }), { status: 404 });
        }
        return new Response(JSON.stringify({ klines: evenOlder }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
      () =>
        adapter.loadMoreHistory(initial.baseBars, {
          symbol: 'BTCUSDT',
          interval: '2d',
          beforeTimestamp: initial.baseBars[0].t,
          limit: 16,
        })
    );
    const moreProv = resolveTrustedSeriesProvenance(more.bars);
    assert.equal(moreProv.valid, true);
    assert.equal(moreProv.record?.lineageKind, 'derived');
    assert.equal(moreProv.record?.resamplingRelation?.baseTimeframe, '1d');
    assert.equal(moreProv.record?.resamplingRelation?.targetTimeframe, '2d');
    assert.equal(moreProv.record?.parentSeriesDigest, resolveTrustedSeriesProvenance(more.baseBars).record?.seriesDigest);

    // Real applyLiveBarUpdate retains verified derived lineage & extends sourceLayers with 'ws'
    const liveUpdated = applyLiveBarUpdate(more.baseBars, wsTick, '2d', 'spot', { symbol: 'BTCUSDT' });
    const liveProv = resolveTrustedSeriesProvenance(liveUpdated.displayBars);
    assert.equal(liveProv.valid, true);
    assert.equal(liveProv.record?.lineageKind, 'derived');
    assert.equal(liveProv.record?.hasMixedSourceLayers, true);
    assert.ok(liveProv.record?.sourceLayers.includes('ws'));
    assert.equal(
      liveProv.record?.parentSeriesDigest,
      resolveTrustedSeriesProvenance(liveUpdated.baseBars).record?.seriesDigest
    );
  });
});

describe('Batch 4.5A.3 — C: Trusted volume metadata verification', () => {
  it('C1-C10: trusts registered Binance volume specs only; rejects arbitrary unit strings, volumeClass, and multi-asset evidenceEligible', async () => {
    const spotLoaded = await loadTrustedBinanceBars({ market: 'spot', symbol: 'BTCUSDT', interval: '1h', count: 25, omitTakerBuy: true });
    const usdmLoaded = await loadTrustedBinanceBars({ market: 'usdm', symbol: 'BTCUSDT', interval: '1h', count: 25, omitTakerBuy: true });
    const coinmLoaded = await loadTrustedBinanceBars({ market: 'coinm', symbol: 'BTCUSD_PERP', interval: '1h', count: 25, omitTakerBuy: true });

    const sSpot = buildChartEvidenceSnapshot({
      chart: makeChart({ marketType: 'spot' }),
      bars: spotLoaded.bars,
      meta: makeMeta({ marketType: 'spot', exchange: 'BINANCE-SPOT', provider: 'Binance Spot Public Market Data' }),
    });
    const sUsdm = buildChartEvidenceSnapshot({
      chart: makeChart({ marketType: 'usdm' }),
      bars: usdmLoaded.bars,
      meta: makeMeta({ marketType: 'usdm', exchange: 'BINANCE-USDM', provider: 'Binance USDⓈ-M Futures Public Data' }),
    });
    const sCoinm = buildChartEvidenceSnapshot({
      chart: makeChart({ marketType: 'coinm', symbol: 'BTCUSD_PERP' }),
      bars: coinmLoaded.bars,
      meta: makeMeta({ marketType: 'coinm', exchange: 'BINANCE-COINM', provider: 'Binance COIN-M Futures Public Data' }),
    });

    assert.equal(sSpot.marketData.volumeUnitVerified, true);
    assert.equal(sSpot.marketData.volumeUnit, 'base_asset');
    assert.equal(sSpot.marketData.provenance.volumeVerificationMethod, 'binance_spot_spec');
    // Independent CVD gating: verified OHLCV volume does NOT imply verified CVD
    assert.equal(sSpot.orderFlow.cvdAvailable, false);
    assert.equal(sSpot.orderFlow.takerVolumeVerified, false);

    assert.equal(sUsdm.marketData.volumeUnitVerified, true);
    assert.equal(sUsdm.marketData.volumeUnit, 'base_asset');
    assert.equal(sUsdm.marketData.provenance.volumeVerificationMethod, 'binance_usdm_spec');

    assert.equal(sCoinm.marketData.volumeUnitVerified, true);
    assert.equal(sCoinm.marketData.volumeUnit, 'contracts');
    assert.equal(sCoinm.marketData.provenance.volumeVerificationMethod, 'binance_coinm_spec');

    // Unknown provider declaring Base Asset or Contracts -> unverified
    const unregisteredBase = makeBars(20, { volumeClass: 'ACTUAL_EXCHANGE_BASE', verifiedTaker: true });
    const unregisteredContract = makeBars(20, { volumeClass: 'ACTUAL_EXCHANGE_CONTRACT', marketType: 'coinm' });
    for (const [label, bars, meta, marketType] of [
      ['unknown Base Asset', unregisteredBase, makeMeta({ exchange: 'MYSTERY', provider: 'Mystery Feed', volumeUnit: 'Base Asset' }), 'spot'],
      ['unknown Contracts', unregisteredContract, makeMeta({ marketType: 'coinm', exchange: 'MYSTERY', provider: 'Mystery Feed', volumeUnit: 'Contracts' }), 'coinm'],
      ['unregistered ACTUAL_EXCHANGE_BASE', unregisteredBase, makeMeta({ volumeUnit: undefined }), 'spot'],
      ['unregistered ACTUAL_EXCHANGE_CONTRACT', unregisteredContract, makeMeta({ marketType: 'coinm', exchange: 'BINANCE-COINM', provider: 'Binance COIN-M Futures Public Data', volumeUnit: undefined }), 'coinm'],
      ['mismatched registered exchange/provider', spotLoaded.bars, makeMeta({ marketType: 'spot', exchange: 'BINANCE-USDM', provider: 'Binance Spot Public Market Data' }), 'spot'],
      ['conflicting marketType', spotLoaded.bars, makeMeta({ marketType: 'usdm', exchange: 'BINANCE-SPOT', provider: 'Binance Spot Public Market Data' }), 'spot'],
      ['conflicting volumeUnit', spotLoaded.bars, makeMeta({ marketType: 'spot', exchange: 'BINANCE-SPOT', provider: 'Binance Spot Public Market Data', volumeUnit: 'contracts' }), 'spot'],
    ] as const) {
      const snap = buildChartEvidenceSnapshot({ chart: makeChart({ marketType }), bars, meta });
      assert.equal(snap.marketData.volumeUnitVerified, false, `Expected unverified volume: ${label}`);
    }

    // Multi-asset feed with evidenceEligible: true and volumeUnit: 'shares' MUST stay unverified
    const multiAsset = await withMockFetch(
      () =>
        new Response(
          JSON.stringify({
            canonicalId: 'AAPL',
            symbol: 'AAPL',
            name: 'Apple Inc.',
            assetClass: 'equity',
            exchangeLabel: 'NASDAQ',
            currency: 'USD',
            timeframe: '1h',
            adjusted: true,
            sourceTier: 'broker',
            freshnessLabel: 'delayed',
            priceKind: 'trade',
            volumeUnit: 'shares',
            isReferenceRateOnly: false,
            sourceLabel: 'Broker Feed',
            note: null,
            evidenceEligible: true,
            lastUpdatedAtMs: BASE_TIME + 10 * HOUR_MS,
            earliestTimestampMs: BASE_TIME,
            latestTimestampMs: BASE_TIME + 10 * HOUR_MS,
            totalAvailableBars: 10,
            bars: Array.from({ length: 10 }, (_, i) => ({
              t: BASE_TIME + i * HOUR_MS,
              o: 200,
              h: 202,
              l: 199,
              c: 201,
              v: 100000,
              volumeUnit: 'shares',
              priceKind: 'trade',
              isClosed: true,
            })),
            corporateActions: [],
            sessionInfo: { timezone: 'America/New_York', marketOpenNow: true, sessionLabel: 'Regular' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        ),
      () => fetchMultiAssetBars({ instrumentId: 'AAPL', timeframe: '1h', limit: 10 })
    );
    const maProv = resolveTrustedSeriesProvenance(multiAsset.bars);
    assert.equal(maProv.valid, true);
    assert.equal(maProv.record?.verificationStatus, 'unverified');
    assert.equal(maProv.record?.verifiedVolumeSemantics, null);
    const maSnap = buildChartEvidenceSnapshot({
      chart: makeChart({ marketType: 'equity', symbol: 'AAPL' }),
      bars: multiAsset.bars,
      meta: makeMeta({
        marketType: 'equity',
        exchange: 'NASDAQ',
        provider: 'MEVO Market Data',
        volumeUnit: 'shares',
      }),
    });
    assert.equal(maSnap.marketData.volumeUnitVerified, false);
    assert.equal(maSnap.marketData.volumeUnit, 'shares');
    assert.equal(maSnap.orderFlow.cvdAvailable, false);
  });
});

describe('Batch 4.5A.3 — D: Snapshot identity & prompt hygiene for provenance', () => {
  it('changes snapshotId and reports diff when material provenance fields change without leaking internals in prompt', async () => {
    const loaded = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      interval: '2d',
      count: 44,
      stepMs: 86_400_000,
    });
    const baseSnap = buildChartEvidenceSnapshot({
      chart: makeChart({ tf: '2d' }),
      bars: loaded.bars,
      meta: makeMeta({ resolution: '2d' }),
    });
    const copiedSnap = buildChartEvidenceSnapshot({
      chart: makeChart({ tf: '2d' }),
      bars: loaded.bars.slice(),
      meta: makeMeta({ resolution: '2d' }),
    });
    assert.notEqual(baseSnap.snapshotId, copiedSnap.snapshotId);
    const cmp = compareChartEvidenceSnapshots(baseSnap, copiedSnap);
    assert.equal(cmp.sameState, false);
    assert.ok(cmp.changedDimensions.includes('bars'));

    const prompt = formatChartEvidenceForPrompt(baseSnap, { maxChars: 1800 });
    assert.equal(prompt.includes(baseSnap.snapshotId), false);
    assert.equal(prompt.includes(baseSnap.marketData.provenance.parentSeriesDigest ?? '__none__'), false);
    assert.equal(prompt.includes('WeakMap'), false);
  });
});

describe('Batch 4.5A.4 — WebSocket provenance trust boundary', () => {
  const makeEnvelope = (opts?: {
    symbol?: string;
    interval?: string;
    openTime?: number;
    stepMs?: number;
    omitTakerBuy?: boolean;
    closed?: boolean;
  }): BinanceWsEnvelope => {
    const step = opts?.stepMs ?? HOUR_MS;
    const t = opts?.openTime ?? BASE_TIME + 50 * step;
    const sym = opts?.symbol ?? 'BTCUSDT';
    return {
      e: 'kline',
      s: sym,
      k: {
        t,
        T: t + step - 1,
        s: sym,
        i: opts?.interval ?? '1h',
        o: '100500',
        h: '100900',
        l: '100300',
        c: '100750',
        v: '42',
        n: 210,
        x: opts?.closed ?? true,
        q: '4231500',
        V: opts?.omitTakerBuy ? '' : '24',
        Q: opts?.omitTakerBuy ? '' : '2418000',
      },
    };
  };

  it('1-2: fabricated sourceLayer=ws bars and legacy caller flags cannot establish trusted provenance on an empty series', () => {
    const fabricatedWs = normalizeWsKline(makeEnvelope(), 'spot');
    assert.ok(fabricatedWs);

    // Passing fabricated bar directly
    const r1 = applyLiveBarUpdate([], fabricatedWs, '1h', 'spot', { symbol: 'BTCUSDT' });
    assert.equal(r1.displayBars.length, 1); // chart display still works
    assert.equal(resolveTrustedSeriesProvenance(r1.baseBars).valid, false);
    assert.equal(resolveTrustedSeriesProvenance(r1.baseBars).registered, false);

    // Passing legacy caller-controlled flag via runtime cast must have zero effect
    const r2 = applyLiveBarUpdate(
      [],
      fabricatedWs,
      '1h',
      'spot',
      { symbol: 'BTCUSDT', fromTrustedWsClient: true } as { symbol?: string }
    );
    assert.equal(r2.displayBars.length, 1);
    assert.equal(resolveTrustedSeriesProvenance(r2.baseBars).valid, false);
    assert.equal(resolveTrustedSeriesProvenance(r2.baseBars).registered, false);
  });

  it('3: fabricated, cloned, or mutated WebSocket bars appended to a verified REST series break verified provenance while preserving display', async () => {
    const rest = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      interval: '1h',
      count: 25,
    });
    const nextOpen = rest.baseBars[rest.baseBars.length - 1].t + HOUR_MS;
    const fabricatedWs = normalizeWsKline(makeEnvelope({ openTime: nextOpen }), 'spot');
    assert.ok(fabricatedWs);

    // Fabricated WS bar
    const withFabricated = applyLiveBarUpdate(rest.baseBars, fabricatedWs, '1h', 'spot', { symbol: 'BTCUSDT' });
    assert.equal(withFabricated.displayBars.length, rest.baseBars.length + 1);
    assert.equal(resolveTrustedSeriesProvenance(withFabricated.baseBars).valid, false);
    assert.equal(resolveTrustedSeriesProvenance(withFabricated.baseBars).registered, false);

    // Shallow clone of a genuine WS bar loses identity
    const genuineWs = await emitMockBinanceWsBar({
      url: 'wss://stream.binance.com:9443/ws/btcusdt@kline_1h',
      marketType: 'spot',
      envelope: makeEnvelope({ openTime: nextOpen }),
    });
    const clonedWs = { ...genuineWs };
    const withClone = applyLiveBarUpdate(rest.baseBars, clonedWs, '1h', 'spot', { symbol: 'BTCUSDT' });
    assert.equal(withClone.displayBars.length, rest.baseBars.length + 1);
    assert.equal(resolveTrustedSeriesProvenance(withClone.baseBars).valid, false);

    // In-place mutation of a genuine WS bar breaks live SHA-256 bar digest
    const genuineForMut = await emitMockBinanceWsBar({
      url: 'wss://stream.binance.com:9443/ws/btcusdt@kline_1h',
      marketType: 'spot',
      envelope: makeEnvelope({ openTime: nextOpen }),
    });
    genuineForMut.c += 500;
    const withMutated = applyLiveBarUpdate(rest.baseBars, genuineForMut, '1h', 'spot', { symbol: 'BTCUSDT' });
    assert.equal(withMutated.displayBars.length, rest.baseBars.length + 1);
    assert.equal(resolveTrustedSeriesProvenance(withMutated.baseBars).valid, false);
  });

  it('4: genuine bar delivered through BinanceWsStreamClient preserves lineage on verified REST series but cannot self-verify an empty series', async () => {
    const rest = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      interval: '1h',
      count: 25,
    });
    const nextOpen = rest.baseBars[rest.baseBars.length - 1].t + HOUR_MS;
    const genuineWs = await emitMockBinanceWsBar({
      url: 'wss://stream.binance.com:9443/ws/btcusdt@kline_1h',
      marketType: 'spot',
      envelope: makeEnvelope({ openTime: nextOpen }),
    });

    // Empty base stays unverified even with a genuine WS bar
    const emptyUpdated = applyLiveBarUpdate([], genuineWs, '1h', 'spot', { symbol: 'BTCUSDT' });
    assert.equal(emptyUpdated.baseBars.length, 1);
    assert.equal(resolveTrustedSeriesProvenance(emptyUpdated.baseBars).valid, false);

    // Verified REST base preserves verified hybrid provenance
    const updated = applyLiveBarUpdate(rest.baseBars, genuineWs, '1h', 'spot', { symbol: 'BTCUSDT' });
    const prov = resolveTrustedSeriesProvenance(updated.baseBars);
    assert.equal(prov.valid, true);
    assert.equal(prov.record?.verificationStatus, 'verified');
    assert.equal(prov.record?.sourceTier, 'binance_hybrid');
    assert.deepEqual(prov.record?.sourceLayers, ['rest', 'ws']);
  });

  it('5: genuine WebSocket bar cannot alter symbol, market, or timeframe identity or come from an untrusted host', async () => {
    const btcSpot = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      interval: '1h',
      count: 25,
    });
    const nextOpen = btcSpot.baseBars[btcSpot.baseBars.length - 1].t + HOUR_MS;

    // Wrong host URL
    const evilHostBar = await emitMockBinanceWsBar({
      url: 'wss://evil.example.com/ws/btcusdt@kline_1h',
      marketType: 'spot',
      envelope: makeEnvelope({ openTime: nextOpen }),
    });
    assert.equal(
      resolveTrustedSeriesProvenance(applyLiveBarUpdate(btcSpot.baseBars, evilHostBar, '1h', 'spot').baseBars).valid,
      false
    );

    // Envelope symbol mismatches stream URL
    const mismatchSymEnvelope = await emitMockBinanceWsBar({
      url: 'wss://stream.binance.com:9443/ws/btcusdt@kline_1h',
      marketType: 'spot',
      envelope: makeEnvelope({ symbol: 'ETHUSDT', openTime: nextOpen }),
    });
    assert.equal(
      resolveTrustedSeriesProvenance(applyLiveBarUpdate(btcSpot.baseBars, mismatchSymEnvelope, '1h', 'spot').baseBars).valid,
      false
    );

    // Envelope interval mismatches stream URL
    const mismatchTfEnvelope = await emitMockBinanceWsBar({
      url: 'wss://stream.binance.com:9443/ws/btcusdt@kline_1h',
      marketType: 'spot',
      envelope: makeEnvelope({ interval: '5m', openTime: nextOpen }),
    });
    assert.equal(
      resolveTrustedSeriesProvenance(applyLiveBarUpdate(btcSpot.baseBars, mismatchTfEnvelope, '1h', 'spot').baseBars).valid,
      false
    );

    // Valid BTCUSDT 1h spot bar applied to ETHUSDT, USD-M, or 4h series, or with mismatched caller symbol
    const genuineBtc = await emitMockBinanceWsBar({
      url: 'wss://stream.binance.com:9443/ws/btcusdt@kline_1h',
      marketType: 'spot',
      envelope: makeEnvelope({ openTime: nextOpen }),
    });
    const ethSpot = await loadTrustedBinanceBars({ market: 'spot', symbol: 'ETHUSDT', interval: '1h', count: 25 });
    const btcUsdm = await loadTrustedBinanceBars({ market: 'usdm', symbol: 'BTCUSDT', interval: '1h', count: 25 });
    const btc4h = await loadTrustedBinanceBars({ market: 'spot', symbol: 'BTCUSDT', interval: '4h', count: 25, stepMs: FOUR_HOURS_MS });

    assert.equal(resolveTrustedSeriesProvenance(applyLiveBarUpdate(ethSpot.baseBars, genuineBtc, '1h', 'spot').baseBars).valid, false);
    assert.equal(resolveTrustedSeriesProvenance(applyLiveBarUpdate(btcUsdm.baseBars, genuineBtc, '1h', 'usdm').baseBars).valid, false);
    assert.equal(resolveTrustedSeriesProvenance(applyLiveBarUpdate(btc4h.baseBars, genuineBtc, '4h', 'spot').baseBars).valid, false);
    assert.equal(
      resolveTrustedSeriesProvenance(
        applyLiveBarUpdate(btcSpot.baseBars, genuineBtc, '1h', 'spot', { symbol: 'ETHUSDT' }).baseBars
      ).valid,
      false
    );
  });

  it('6-8: copied, mutated, imported, and synthetic series stay unverified; valid resampled lineage survives trusted WS update and fails on mutation', async () => {
    const dayMs = 86_400_000;
    const alignedStart = Math.floor(BASE_TIME / (2 * dayMs)) * (2 * dayMs);
    const loaded2d = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      interval: '2d',
      count: 44,
      startMs: alignedStart,
      stepMs: dayMs,
    });
    const nextDay = loaded2d.baseBars[loaded2d.baseBars.length - 1].t + dayMs;
    const genuine1dWs = await emitMockBinanceWsBar({
      url: 'wss://stream.binance.com:9443/ws/btcusdt@kline_1d',
      marketType: 'spot',
      envelope: makeEnvelope({ interval: '1d', openTime: nextDay, stepMs: dayMs }),
    });

    // Copied, imported CSV, and synthetic remain unverified even with a genuine WS bar
    assert.equal(resolveTrustedSeriesProvenance(applyLiveBarUpdate(loaded2d.baseBars.slice(), genuine1dWs, '2d', 'spot').displayBars).valid, false);
    const mdAdapter = new MarketDataAdapter('binance-spot');
    const csvBars = mdAdapter.importCsvOrJson(tuplesToCsv(makeBinanceKlineTuples(20, { stepMs: dayMs })), 'BTCUSDT', 'spot');
    assert.equal(resolveTrustedSeriesProvenance(applyLiveBarUpdate(csvBars, genuine1dWs, '2d', 'spot').displayBars).valid, false);
    const synAdapter = new MarketDataAdapter('synthetic');
    const synBars = synAdapter.getBars('BTCUSDT', '1d', 20);
    assert.equal(resolveTrustedSeriesProvenance(applyLiveBarUpdate(synBars, genuine1dWs, '2d', 'spot').displayBars).valid, false);

    // Mutated base stays unverified even with genuine WS bar
    const mutatedParent = loaded2d.baseBars.slice();
    mutatedParent[0] = { ...mutatedParent[0], c: mutatedParent[0].c + 10 };
    assert.equal(resolveTrustedSeriesProvenance(applyLiveBarUpdate(mutatedParent, genuine1dWs, '2d', 'spot').displayBars).valid, false);

    // Valid resampled lineage survives trusted WS update
    const updated = applyLiveBarUpdate(loaded2d.baseBars, genuine1dWs, '2d', 'spot', { symbol: 'BTCUSDT' });
    const dProv = resolveTrustedSeriesProvenance(updated.displayBars);
    assert.equal(dProv.valid, true);
    assert.equal(dProv.record?.lineageKind, 'derived');
    assert.equal(dProv.record?.resamplingRelation?.baseTimeframe, '1d');
    assert.equal(dProv.record?.resamplingRelation?.targetTimeframe, '2d');
    assert.equal(dProv.record?.parentSeriesDigest, resolveTrustedSeriesProvenance(updated.baseBars).record?.seriesDigest);

    // Mutating parent OR derived after update invalidates provenance
    updated.baseBars[1] = { ...updated.baseBars[1], v: updated.baseBars[1].v + 5 };
    assert.equal(resolveTrustedSeriesProvenance(updated.displayBars).valid, false);

    const updated2 = applyLiveBarUpdate(loaded2d.baseBars, genuine1dWs, '2d', 'spot', { symbol: 'BTCUSDT' });
    updated2.displayBars[0] = { ...updated2.displayBars[0], h: updated2.displayBars[0].h + 5 };
    assert.equal(resolveTrustedSeriesProvenance(updated2.displayBars).valid, false);
  });

  it('9: CVD and taker-volume verification remain independent from verified OHLCV volume after a trusted WebSocket update', async () => {
    const restNoTaker = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      interval: '1h',
      count: 25,
      omitTakerBuy: true,
    });
    const nextOpen = restNoTaker.baseBars[restNoTaker.baseBars.length - 1].t + HOUR_MS;
    const wsNoTaker = await emitMockBinanceWsBar({
      url: 'wss://stream.binance.com:9443/ws/btcusdt@kline_1h',
      marketType: 'spot',
      envelope: makeEnvelope({ openTime: nextOpen, omitTakerBuy: true }),
    });
    const updated = applyLiveBarUpdate(restNoTaker.baseBars, wsNoTaker, '1h', 'spot', { symbol: 'BTCUSDT' });
    const snap = buildChartEvidenceSnapshot({
      chart: makeChart({ tf: '1h', marketType: 'spot' }),
      bars: updated.displayBars,
      meta: makeMeta({ resolution: '1h', marketType: 'spot' }),
    });
    assert.equal(snap.marketData.provenance.verified, true);
    assert.equal(snap.marketData.volumeUnitVerified, true);
    assert.equal(snap.marketData.volumeUnit, 'base_asset');
    assert.equal(snap.orderFlow.cvdAvailable, false);
    assert.equal(snap.orderFlow.takerVolumeVerified, false);
    assert.equal(snap.orderFlow.cvd, null);
  });
});

describe('Batch 4.5A.5 — Complete WebSocket series & contract identity', () => {
  const makeKlineEnvelope = (opts?: {
    symbol?: string;
    interval?: string;
    openTime?: number;
    stepMs?: number;
    omitTakerBuy?: boolean;
    closed?: boolean;
  }): BinanceWsEnvelope => {
    const step = opts?.stepMs ?? HOUR_MS;
    const t = opts?.openTime ?? BASE_TIME + 50 * step;
    const sym = opts?.symbol ?? 'BTCUSDT';
    return {
      e: 'kline',
      s: sym,
      k: {
        t,
        T: t + step - 1,
        s: sym,
        i: opts?.interval ?? '1h',
        o: '100500',
        h: '100900',
        l: '100300',
        c: '100750',
        v: '42',
        n: 210,
        x: opts?.closed ?? true,
        q: '4231500',
        V: opts?.omitTakerBuy ? '' : '24',
        Q: opts?.omitTakerBuy ? '' : '2418000',
      },
    };
  };

  const makeContinuousEnvelope = (opts?: {
    pair?: string;
    contractType?: ContinuousContractType;
    omitContractType?: boolean;
    interval?: string;
    openTime?: number;
    stepMs?: number;
    omitTakerBuy?: boolean;
    closed?: boolean;
  }): BinanceWsEnvelope => {
    const step = opts?.stepMs ?? HOUR_MS;
    const t = opts?.openTime ?? BASE_TIME + 50 * step;
    const pair = opts?.pair ?? 'BTCUSDT';
    return {
      e: 'continuous_kline',
      ps: pair,
      ...(opts?.omitContractType ? {} : { ct: opts?.contractType ?? 'PERPETUAL' }),
      k: {
        t,
        T: t + step - 1,
        i: opts?.interval ?? '1h',
        o: '100600',
        h: '101000',
        l: '100400',
        c: '100850',
        v: '55',
        n: 300,
        x: opts?.closed ?? true,
        q: '5546750',
        V: opts?.omitTakerBuy ? '' : '31',
        Q: opts?.omitTakerBuy ? '' : '3126350',
      },
    };
  };

  it('1: genuine regular-kline WebSocket bar cannot preserve provenance on a matching continuous-contract series', async () => {
    const usdmPerp = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '1h',
      count: 25,
    });
    const baseProv = resolveTrustedSeriesProvenance(usdmPerp.baseBars);
    assert.equal(baseProv.valid, true);
    assert.equal(baseProv.record?.seriesType, 'continuous');
    assert.equal(baseProv.record?.contractType, 'PERPETUAL');
    assert.equal(baseProv.record?.pair, 'BTCUSDT');

    const nextOpen = usdmPerp.baseBars[usdmPerp.baseBars.length - 1].t + HOUR_MS;
    const genuineKlineWs = await emitMockBinanceWsBar({
      url: 'wss://fstream.binance.com/ws/btcusdt@kline_1h',
      marketType: 'usdm',
      seriesType: 'kline',
      contractType: 'PERPETUAL', // UI default passed even when stream is regular kline
      envelope: makeKlineEnvelope({ symbol: 'BTCUSDT', openTime: nextOpen }),
    });
    assert.equal(genuineKlineWs.seriesType, 'kline');
    assert.equal(genuineKlineWs.contractType, undefined);

    const updated = applyLiveBarUpdate(usdmPerp.baseBars, genuineKlineWs, '1h', 'usdm', {
      symbol: 'BTCUSDT',
    });
    assert.equal(updated.displayBars.length, usdmPerp.baseBars.length + 1);
    const updatedProv = resolveTrustedSeriesProvenance(updated.baseBars);
    assert.equal(updatedProv.registered, false);
    assert.equal(updatedProv.valid, false);
    assert.equal(updatedProv.record, null);
  });

  it('2: genuine continuous-contract WebSocket bar cannot preserve provenance on a regular-kline series, and snapshot detects seriesType mismatch', async () => {
    const usdmKline = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'kline',
      contractType: 'PERPETUAL', // UI default must not pollute effective kline series identity
      interval: '1h',
      count: 25,
    });
    const klineProv = resolveTrustedSeriesProvenance(usdmKline.baseBars);
    assert.equal(klineProv.valid, true);
    assert.equal(klineProv.record?.seriesType, 'kline');
    assert.equal(klineProv.record?.contractType, null);

    const nextOpen = usdmKline.baseBars[usdmKline.baseBars.length - 1].t + HOUR_MS;
    const genuinePerpWs = await emitMockBinanceWsBar({
      url: 'wss://fstream.binance.com/ws/btcusdt_perpetual@continuousKline_1h',
      marketType: 'usdm',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      envelope: makeContinuousEnvelope({ pair: 'BTCUSDT', contractType: 'PERPETUAL', openTime: nextOpen }),
    });
    assert.equal(genuinePerpWs.seriesType, 'continuous');
    assert.equal(genuinePerpWs.contractType, 'PERPETUAL');

    const updated = applyLiveBarUpdate(usdmKline.baseBars, genuinePerpWs, '1h', 'usdm', {
      symbol: 'BTCUSDT',
    });
    assert.equal(updated.displayBars.length, usdmKline.baseBars.length + 1);
    assert.equal(resolveTrustedSeriesProvenance(updated.baseBars).valid, false);
    assert.equal(resolveTrustedSeriesProvenance(updated.baseBars).registered, false);

    // Chart expecting continuous must reject a kline-registered series in evidence snapshot
    const mismatchSnap = buildChartEvidenceSnapshot({
      chart: makeChart({
        marketType: 'usdm',
        symbol: 'BTCUSDT',
        pair: 'BTCUSDT',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
      }),
      bars: usdmKline.bars,
      meta: makeMeta({
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
      }),
    });
    assert.equal(mismatchSnap.marketData.provenance.verified, false);
    assert.equal(mismatchSnap.marketData.volumeUnitVerified, false);
  });

  it('3-4: CURRENT_QUARTER and NEXT_QUARTER continuous streams cannot cross-preserve provenance across contractTypes on USD-M or COIN-M', async () => {
    const usdmPerp = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '1h',
      count: 25,
    });
    const nextOpenUsdm = usdmPerp.baseBars[usdmPerp.baseBars.length - 1].t + HOUR_MS;
    const usdmCurrentQuarterWs = await emitMockBinanceWsBar({
      url: 'wss://fstream.binance.com/ws/btcusdt_current_quarter@continuousKline_1h',
      marketType: 'usdm',
      seriesType: 'continuous',
      contractType: 'CURRENT_QUARTER',
      envelope: makeContinuousEnvelope({
        pair: 'BTCUSDT',
        contractType: 'CURRENT_QUARTER',
        openTime: nextOpenUsdm,
      }),
    });
    const usdmCrossContract = applyLiveBarUpdate(usdmPerp.baseBars, usdmCurrentQuarterWs, '1h', 'usdm', {
      symbol: 'BTCUSDT',
    });
    assert.equal(usdmCrossContract.displayBars.length, usdmPerp.baseBars.length + 1);
    assert.equal(resolveTrustedSeriesProvenance(usdmCrossContract.baseBars).valid, false);
    assert.equal(resolveTrustedSeriesProvenance(usdmCrossContract.baseBars).registered, false);

    const coinmPerp = await loadTrustedBinanceBars({
      market: 'coinm',
      symbol: 'BTCUSD_PERP',
      pair: 'BTCUSD',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '1h',
      count: 25,
    });
    const coinmQuarter = await loadTrustedBinanceBars({
      market: 'coinm',
      symbol: 'BTCUSD_260925',
      pair: 'BTCUSD',
      seriesType: 'continuous',
      contractType: 'CURRENT_QUARTER',
      interval: '1h',
      count: 25,
    });
    const nextOpenCoinm = coinmPerp.baseBars[coinmPerp.baseBars.length - 1].t + HOUR_MS;
    const coinmNextQuarterWs = await emitMockBinanceWsBar({
      url: 'wss://dstream.binance.com/ws/btcusd_next_quarter@continuousKline_1h',
      marketType: 'coinm',
      seriesType: 'continuous',
      contractType: 'NEXT_QUARTER',
      envelope: makeContinuousEnvelope({
        pair: 'BTCUSD',
        contractType: 'NEXT_QUARTER',
        openTime: nextOpenCoinm,
      }),
    });
    assert.equal(
      resolveTrustedSeriesProvenance(
        applyLiveBarUpdate(coinmPerp.baseBars, coinmNextQuarterWs, '1h', 'coinm', {
          symbol: 'BTCUSD_PERP',
        }).baseBars
      ).valid,
      false
    );
    assert.equal(
      resolveTrustedSeriesProvenance(
        applyLiveBarUpdate(coinmQuarter.baseBars, coinmNextQuarterWs, '1h', 'coinm', {
          symbol: 'BTCUSD_260925',
        }).baseBars
      ).valid,
      false
    );
  });

  it('5: matching seriesType and contractType (USD-M PERPETUAL and COIN-M CURRENT_QUARTER) preserve verified provenance across genuine WS updates', async () => {
    const usdmPerp = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '1h',
      count: 25,
    });
    const nextUsdm = usdmPerp.baseBars[usdmPerp.baseBars.length - 1].t + HOUR_MS;
    const wsUsdmPerp = await emitMockBinanceWsBar({
      url: 'wss://fstream.binance.com/ws/btcusdt_perpetual@continuousKline_1h',
      marketType: 'usdm',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      envelope: makeContinuousEnvelope({ pair: 'BTCUSDT', contractType: 'PERPETUAL', openTime: nextUsdm }),
    });
    const usdmUpdated = applyLiveBarUpdate(usdmPerp.baseBars, wsUsdmPerp, '1h', 'usdm', {
      symbol: 'BTCUSDT',
    });
    const usdmProv = resolveTrustedSeriesProvenance(usdmUpdated.baseBars);
    assert.equal(usdmProv.valid, true);
    assert.equal(usdmProv.record?.sourceTier, 'binance_hybrid');
    assert.deepEqual(usdmProv.record?.sourceLayers, ['rest', 'ws']);
    assert.equal(usdmProv.record?.seriesType, 'continuous');
    assert.equal(usdmProv.record?.contractType, 'PERPETUAL');
    assert.equal(usdmProv.record?.pair, 'BTCUSDT');

    const coinmQuarter = await loadTrustedBinanceBars({
      market: 'coinm',
      symbol: 'BTCUSD_260925',
      pair: 'BTCUSD',
      seriesType: 'continuous',
      contractType: 'CURRENT_QUARTER',
      interval: '1h',
      count: 25,
    });
    const nextCoinm = coinmQuarter.baseBars[coinmQuarter.baseBars.length - 1].t + HOUR_MS;
    const wsCoinmQuarter = await emitMockBinanceWsBar({
      url: 'wss://dstream.binance.com/ws/btcusd_current_quarter@continuousKline_1h',
      marketType: 'coinm',
      seriesType: 'continuous',
      contractType: 'CURRENT_QUARTER',
      envelope: makeContinuousEnvelope({
        pair: 'BTCUSD',
        contractType: 'CURRENT_QUARTER',
        openTime: nextCoinm,
      }),
    });
    const coinmUpdated = applyLiveBarUpdate(coinmQuarter.baseBars, wsCoinmQuarter, '1h', 'coinm', {
      symbol: 'BTCUSD_260925',
    });
    const coinmProv = resolveTrustedSeriesProvenance(coinmUpdated.baseBars);
    assert.equal(coinmProv.valid, true);
    assert.equal(coinmProv.record?.sourceTier, 'binance_hybrid');
    assert.deepEqual(coinmProv.record?.sourceLayers, ['rest', 'ws']);
    assert.equal(coinmProv.record?.seriesType, 'continuous');
    assert.equal(coinmProv.record?.contractType, 'CURRENT_QUARTER');
    assert.equal(coinmProv.record?.pair, 'BTCUSD');
  });

  it('6: matching continuous resampled parent and derived series retain derived provenance across genuine matching WS updates', async () => {
    const dayMs = 86_400_000;
    const alignedStart = Math.floor(BASE_TIME / (2 * dayMs)) * (2 * dayMs);
    const usdmPerp2d = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '2d',
      count: 44,
      startMs: alignedStart,
      stepMs: dayMs,
    });
    const nextDay = usdmPerp2d.baseBars[usdmPerp2d.baseBars.length - 1].t + dayMs;
    const wsPerp1d = await emitMockBinanceWsBar({
      url: 'wss://fstream.binance.com/ws/btcusdt_perpetual@continuousKline_1d',
      marketType: 'usdm',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      envelope: makeContinuousEnvelope({
        pair: 'BTCUSDT',
        contractType: 'PERPETUAL',
        interval: '1d',
        openTime: nextDay,
        stepMs: dayMs,
      }),
    });

    const updated = applyLiveBarUpdate(usdmPerp2d.baseBars, wsPerp1d, '2d', 'usdm', {
      symbol: 'BTCUSDT',
    });
    const derivedProv = resolveTrustedSeriesProvenance(updated.displayBars);
    assert.equal(derivedProv.valid, true);
    assert.equal(derivedProv.record?.lineageKind, 'derived');
    assert.equal(derivedProv.record?.seriesType, 'continuous');
    assert.equal(derivedProv.record?.contractType, 'PERPETUAL');
    assert.equal(derivedProv.record?.pair, 'BTCUSDT');
    assert.equal(derivedProv.record?.resamplingRelation?.baseTimeframe, '1d');
    assert.equal(derivedProv.record?.resamplingRelation?.targetTimeframe, '2d');
    assert.equal(
      derivedProv.record?.parentSeriesDigest,
      resolveTrustedSeriesProvenance(updated.baseBars).record?.seriesDigest
    );
  });

  it('7: inconsistent series/contract identities and mismatched continuous WS envelopes fail closed', async () => {
    // 7a. Direct provenance recording with conflicting seriesType/contractType params or bars must stay unverified
    const mixedBars = makeBars(4, { marketType: 'usdm', sourceLayer: 'rest' }).map((b, idx) => ({
      ...b,
      seriesType: (idx === 0 ? 'kline' : 'continuous') as SeriesType,
      contractType: idx === 0 ? undefined : ('PERPETUAL' as ContinuousContractType),
    }));
    const mixedRec = recordBinanceDirectSeriesProvenance({
      bars: mixedBars,
      marketType: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      timeframe: '1h',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
    });
    assert.equal(mixedRec?.verificationStatus, 'unverified');
    const mixedCheck = resolveTrustedSeriesProvenance(mixedBars);
    assert.equal(mixedCheck.record?.verificationStatus, 'unverified');
    assert.equal(mixedCheck.record?.sourceTier, 'mixed_unverified');
    assert.equal(mixedCheck.record?.verifiedVolumeSemantics, null);
    const mixedSnap = buildChartEvidenceSnapshot({
      chart: makeChart({
        marketType: 'usdm',
        symbol: 'BTCUSDT',
        pair: 'BTCUSDT',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
      }),
      bars: mixedBars,
      meta: makeMeta({
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
      }),
    });
    assert.equal(mixedSnap.marketData.provenance.verified, false);
    assert.equal(mixedSnap.marketData.volumeUnitVerified, false);

    const klineWithContract = recordBinanceDirectSeriesProvenance({
      bars: makeBars(4, { marketType: 'usdm', sourceLayer: 'rest' }),
      marketType: 'usdm',
      symbol: 'BTCUSDT',
      timeframe: '1h',
      seriesType: 'kline',
      contractType: 'PERPETUAL',
    });
    assert.equal(klineWithContract?.verificationStatus, 'unverified');

    const spotContinuous = recordBinanceDirectSeriesProvenance({
      bars: makeBars(4, { marketType: 'spot', sourceLayer: 'rest' }),
      marketType: 'spot',
      symbol: 'BTCUSDT',
      timeframe: '1h',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
    });
    assert.equal(spotContinuous?.verificationStatus, 'unverified');

    // 7b. Continuous WS stream missing `ct` or mismatched `ct` must not acquire trusted origin
    const usdmPerp = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '1h',
      count: 25,
    });
    const nextOpen = usdmPerp.baseBars[usdmPerp.baseBars.length - 1].t + HOUR_MS;
    const missingCtWs = await emitMockBinanceWsBar({
      url: 'wss://fstream.binance.com/ws/btcusdt_perpetual@continuousKline_1h',
      marketType: 'usdm',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      envelope: makeContinuousEnvelope({
        pair: 'BTCUSDT',
        omitContractType: true,
        openTime: nextOpen,
      }),
    });
    assert.equal(
      resolveTrustedSeriesProvenance(
        applyLiveBarUpdate(usdmPerp.baseBars, missingCtWs, '1h', 'usdm', { symbol: 'BTCUSDT' }).baseBars
      ).valid,
      false
    );

    const wrongCtWs = await emitMockBinanceWsBar({
      url: 'wss://fstream.binance.com/ws/btcusdt_perpetual@continuousKline_1h',
      marketType: 'usdm',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      envelope: makeContinuousEnvelope({
        pair: 'BTCUSDT',
        contractType: 'CURRENT_QUARTER',
        openTime: nextOpen,
      }),
    });
    assert.equal(
      resolveTrustedSeriesProvenance(
        applyLiveBarUpdate(usdmPerp.baseBars, wrongCtWs, '1h', 'usdm', { symbol: 'BTCUSDT' }).baseBars
      ).valid,
      false
    );
  });

  it('8: existing cross-pair, copied, mutated, imported, and synthetic checks still fail closed and snapshots include seriesType/contractType', async () => {
    const coinmPerp = await loadTrustedBinanceBars({
      market: 'coinm',
      symbol: 'BTCUSD_PERP',
      pair: 'BTCUSD',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '1h',
      count: 25,
    });
    const nextOpen = coinmPerp.baseBars[coinmPerp.baseBars.length - 1].t + HOUR_MS;
    const ethPerpWs = await emitMockBinanceWsBar({
      url: 'wss://dstream.binance.com/ws/ethusd_perpetual@continuousKline_1h',
      marketType: 'coinm',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      envelope: makeContinuousEnvelope({ pair: 'ETHUSD', contractType: 'PERPETUAL', openTime: nextOpen }),
    });
    assert.equal(
      resolveTrustedSeriesProvenance(
        applyLiveBarUpdate(coinmPerp.baseBars, ethPerpWs, '1h', 'coinm').baseBars
      ).valid,
      false
    );

    const btcPerpWs = await emitMockBinanceWsBar({
      url: 'wss://dstream.binance.com/ws/btcusd_perpetual@continuousKline_1h',
      marketType: 'coinm',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      envelope: makeContinuousEnvelope({ pair: 'BTCUSD', contractType: 'PERPETUAL', openTime: nextOpen }),
    });
    assert.equal(
      resolveTrustedSeriesProvenance(
        applyLiveBarUpdate(coinmPerp.baseBars.slice(), btcPerpWs, '1h', 'coinm').baseBars
      ).valid,
      false
    );
    const mutated = coinmPerp.baseBars.slice();
    mutated[0] = { ...mutated[0], c: mutated[0].c + 10 };
    assert.equal(
      resolveTrustedSeriesProvenance(applyLiveBarUpdate(mutated, btcPerpWs, '1h', 'coinm').baseBars).valid,
      false
    );

    const snap = buildChartEvidenceSnapshot({
      chart: makeChart({
        marketType: 'coinm',
        symbol: 'BTCUSD_PERP',
        pair: 'BTCUSD',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
      }),
      bars: coinmPerp.bars,
      meta: makeMeta({
        marketType: 'coinm',
        exchange: 'BINANCE-COINM',
        provider: 'Binance COIN-M Futures Public Data',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
      }),
    });
    assert.equal(snap.marketData.provenance.verified, true);
    assert.equal(snap.marketData.provenance.seriesType, 'continuous');
    assert.equal(snap.marketData.provenance.contractType, 'PERPETUAL');
    assert.equal(snap.marketData.volumeUnit, 'contracts');
    assert.equal(snap.marketData.volumeUnitVerified, true);
  });

  it('9: CVD and taker-volume verification remain independent from OHLCV volume verification on continuous streams', async () => {
    const usdmPerpNoTaker = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '1h',
      count: 25,
      omitTakerBuy: true,
    });
    const nextOpen = usdmPerpNoTaker.baseBars[usdmPerpNoTaker.baseBars.length - 1].t + HOUR_MS;
    const wsPerpNoTaker = await emitMockBinanceWsBar({
      url: 'wss://fstream.binance.com/ws/btcusdt_perpetual@continuousKline_1h',
      marketType: 'usdm',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      envelope: makeContinuousEnvelope({
        pair: 'BTCUSDT',
        contractType: 'PERPETUAL',
        openTime: nextOpen,
        omitTakerBuy: true,
      }),
    });
    const updated = applyLiveBarUpdate(usdmPerpNoTaker.baseBars, wsPerpNoTaker, '1h', 'usdm', {
      symbol: 'BTCUSDT',
    });
    const snap = buildChartEvidenceSnapshot({
      chart: makeChart({
        marketType: 'usdm',
        symbol: 'BTCUSDT',
        pair: 'BTCUSDT',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
      }),
      bars: updated.displayBars,
      meta: makeMeta({
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
      }),
    });
    assert.equal(snap.marketData.provenance.verified, true);
    assert.equal(snap.marketData.provenance.seriesType, 'continuous');
    assert.equal(snap.marketData.provenance.contractType, 'PERPETUAL');
    assert.equal(snap.marketData.volumeUnitVerified, true);
    assert.equal(snap.marketData.volumeUnit, 'base_asset');
    assert.equal(snap.orderFlow.cvdAvailable, false);
    assert.equal(snap.orderFlow.takerVolumeVerified, false);
    assert.equal(snap.orderFlow.cvd, null);
  });
});

describe('Batch 4.5A.6 — Canonical active & HTF contract identity verification', () => {
  it('1: active continuous series with a different active chart pair is rejected', async () => {
    const usdmPerp = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '1h',
      count: 30,
    });
    const snap = buildChartEvidenceSnapshot({
      chart: makeChart({
        marketType: 'usdm',
        symbol: 'BTCUSDT',
        pair: 'ETHUSDT',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
      }),
      bars: usdmPerp.bars,
      meta: makeMeta({
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
      }),
    });

    assert.equal(snap.identity.pair, 'ETHUSDT');
    assert.equal(snap.identity.seriesType, 'continuous');
    assert.equal(snap.identity.contractType, 'PERPETUAL');
    assert.equal(snap.marketData.provenance.verified, false);
    assert.equal(snap.marketData.volumeUnitVerified, false);
    assert.equal(snap.dataQuality.volumeUnitVerified, false);
    assert.match(snap.marketData.provenance.reason ?? '', /pair/i);
  });

  it('2: continuous chart with no effective pair fails closed', async () => {
    const usdmPerp = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '1h',
      count: 30,
    });

    for (const emptyPair of [undefined, '', '   ', '///']) {
      const snap = buildChartEvidenceSnapshot({
        chart: makeChart({
          marketType: 'usdm',
          symbol: 'BTCUSDT',
          pair: emptyPair,
          seriesType: 'continuous',
          contractType: 'PERPETUAL',
        }),
        bars: usdmPerp.bars,
        meta: makeMeta({
          marketType: 'usdm',
          exchange: 'BINANCE-USDM',
          provider: 'Binance USDⓈ-M Futures Public Data',
          seriesType: 'continuous',
          contractType: 'PERPETUAL',
        }),
      });

      assert.equal(snap.identity.seriesType, 'continuous');
      assert.equal(snap.identity.pair, null);
      assert.equal(snap.marketData.provenance.verified, false);
      assert.equal(snap.marketData.volumeUnitVerified, false);
      assert.match(snap.marketData.provenance.reason ?? '', /pair/i);
      assert.equal(snap.structure.higherTimeframeConfluence.verified, false);
    }
  });

  it('3: continuous chart with no effective or invalid contractType fails closed (never silently skipped)', async () => {
    const usdmPerp = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '1h',
      count: 30,
    });

    for (const badContract of [undefined, 'INVALID_CONTRACT' as ContinuousContractType]) {
      const snap = buildChartEvidenceSnapshot({
        chart: makeChart({
          marketType: 'usdm',
          symbol: 'BTCUSDT',
          pair: 'BTCUSDT',
          seriesType: 'continuous',
          contractType: badContract,
        }),
        bars: usdmPerp.bars,
        meta: makeMeta({
          marketType: 'usdm',
          exchange: 'BINANCE-USDM',
          provider: 'Binance USDⓈ-M Futures Public Data',
          seriesType: 'continuous',
          contractType: undefined,
        }),
      });

      assert.equal(snap.identity.seriesType, 'continuous');
      assert.equal(snap.identity.contractType, null);
      assert.equal(snap.marketData.provenance.verified, false);
      assert.equal(snap.marketData.volumeUnitVerified, false);
      assert.match(snap.marketData.provenance.reason ?? '', /contractType/i);
      assert.equal(snap.structure.higherTimeframeConfluence.verified, false);
    }
  });

  it('4: active continuous series with a different active contractType is rejected', async () => {
    const usdmPerp = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '1h',
      count: 30,
    });
    const snap = buildChartEvidenceSnapshot({
      chart: makeChart({
        marketType: 'usdm',
        symbol: 'BTCUSDT',
        pair: 'BTCUSDT',
        seriesType: 'continuous',
        contractType: 'CURRENT_QUARTER',
      }),
      bars: usdmPerp.bars,
      meta: makeMeta({
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        seriesType: 'continuous',
        contractType: 'CURRENT_QUARTER',
      }),
    });

    assert.equal(snap.identity.contractType, 'CURRENT_QUARTER');
    assert.equal(snap.marketData.provenance.contractType, 'PERPETUAL');
    assert.equal(snap.marketData.provenance.verified, false);
    assert.equal(snap.marketData.volumeUnitVerified, false);
    assert.match(snap.marketData.provenance.reason ?? '', /contractType/i);
  });

  it('5: matching pair (normalized), seriesType, and contractType remain verified', async () => {
    const coinmQuarter = await loadTrustedBinanceBars({
      market: 'coinm',
      symbol: 'BTCUSD_260925',
      pair: 'BTCUSD',
      seriesType: 'continuous',
      contractType: 'CURRENT_QUARTER',
      interval: '1h',
      count: 30,
    });
    const snap = buildChartEvidenceSnapshot({
      chart: makeChart({
        marketType: 'coinm',
        symbol: 'BTCUSD_260925',
        pair: ' btcusd ',
        seriesType: 'continuous',
        contractType: 'CURRENT_QUARTER',
      }),
      bars: coinmQuarter.bars,
      meta: makeMeta({
        marketType: 'coinm',
        exchange: 'BINANCE-COINM',
        provider: 'Binance COIN-M Futures Public Data',
        seriesType: 'continuous',
        contractType: 'CURRENT_QUARTER',
      }),
    });

    assert.equal(snap.identity.seriesType, 'continuous');
    assert.equal(snap.identity.pair, 'BTCUSD');
    assert.equal(snap.identity.contractType, 'CURRENT_QUARTER');
    assert.equal(snap.marketData.provenance.verified, true);
    assert.equal(snap.marketData.provenance.pair, 'BTCUSD');
    assert.equal(snap.marketData.provenance.seriesType, 'continuous');
    assert.equal(snap.marketData.provenance.contractType, 'CURRENT_QUARTER');
    assert.equal(snap.marketData.volumeUnit, 'contracts');
    assert.equal(snap.marketData.volumeUnitVerified, true);
  });

  it('6: ordinary kline stays valid with null pair/contractType despite human-readable display pair or UI default contractType', async () => {
    const usdmKline = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      seriesType: 'kline',
      interval: '1h',
      count: 30,
    });
    const klineProv = resolveTrustedSeriesProvenance(usdmKline.bars);
    assert.equal(klineProv.valid, true);
    assert.equal(klineProv.record?.pair, null);
    assert.equal(klineProv.record?.contractType, null);
    assert.equal(klineProv.record?.seriesType, 'kline');

    const klineSnap = buildChartEvidenceSnapshot({
      chart: makeChart({
        marketType: 'usdm',
        symbol: 'BTCUSDT',
        pair: 'BTC/USDT',
        seriesType: 'kline',
        contractType: 'PERPETUAL', // UI default passed when seriesType is kline
      }),
      bars: usdmKline.bars,
      meta: makeMeta({
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        seriesType: 'kline',
        contractType: 'PERPETUAL',
      }),
    });
    assert.equal(klineSnap.identity.seriesType, 'kline');
    assert.equal(klineSnap.identity.pair, null);
    assert.equal(klineSnap.identity.contractType, null);
    assert.equal(klineSnap.marketData.provenance.verified, true);
    assert.equal(klineSnap.marketData.provenance.pair, null);
    assert.equal(klineSnap.marketData.provenance.contractType, null);
    assert.equal(klineSnap.marketData.volumeUnitVerified, true);

    // Conversely, continuous bars cannot verify an ordinary kline chart
    const usdmPerp = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '1h',
      count: 30,
    });
    const klineExpectingPerpFail = buildChartEvidenceSnapshot({
      chart: makeChart({
        marketType: 'usdm',
        symbol: 'BTCUSDT',
        pair: 'BTC/USDT',
        seriesType: 'kline',
        contractType: 'PERPETUAL',
      }),
      bars: usdmPerp.bars,
      meta: makeMeta({
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        seriesType: 'kline',
      }),
    });
    assert.equal(klineExpectingPerpFail.marketData.provenance.verified, false);
    assert.equal(klineExpectingPerpFail.marketData.volumeUnitVerified, false);
  });

  it('7-8: HTF verification rejects different continuous pair and different contractType even with matching symbol and exchange', async () => {
    const activePerp = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '1h',
      count: 40,
    });
    const htfWrongPair = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'ETHUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '4h',
      count: 30,
      stepMs: FOUR_HOURS_MS,
    });
    const htfWrongContract = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'CURRENT_QUARTER',
      interval: '4h',
      count: 30,
      stepMs: FOUR_HOURS_MS,
    });

    const activeChart = makeChart({
      marketType: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      tf: '1h',
    });
    const activeMeta = makeMeta({
      marketType: 'usdm',
      exchange: 'BINANCE-USDM',
      provider: 'Binance USDⓈ-M Futures Public Data',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
    });

    const wrongPairSnap = buildChartEvidenceSnapshot({
      chart: activeChart,
      bars: activePerp.bars,
      meta: activeMeta,
      higherTfData: {
        symbol: 'BTCUSDT',
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        timeframe: '4h',
        bars: htfWrongPair.bars,
        source: 'Binance USD-M 4h REST',
        meta: makeMeta({
          marketType: 'usdm',
          exchange: 'BINANCE-USDM',
          provider: 'Binance USDⓈ-M Futures Public Data',
          resolution: '4h',
          seriesType: 'continuous',
          contractType: 'PERPETUAL',
        }),
      },
    });
    assert.equal(wrongPairSnap.structure.higherTimeframeConfluence.verified, false);
    assert.equal(wrongPairSnap.structure.higherTimeframeConfluence.status, null);
    assert.match(wrongPairSnap.structure.higherTimeframeConfluence.reason ?? '', /pair/i);

    const wrongContractSnap = buildChartEvidenceSnapshot({
      chart: activeChart,
      bars: activePerp.bars,
      meta: activeMeta,
      higherTfData: {
        symbol: 'BTCUSDT',
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        timeframe: '4h',
        bars: htfWrongContract.bars,
        source: 'Binance USD-M 4h REST',
        meta: makeMeta({
          marketType: 'usdm',
          exchange: 'BINANCE-USDM',
          provider: 'Binance USDⓈ-M Futures Public Data',
          resolution: '4h',
          seriesType: 'continuous',
          contractType: 'PERPETUAL', // caller meta lies while registry holds CURRENT_QUARTER
        }),
      },
    });
    assert.equal(wrongContractSnap.structure.higherTimeframeConfluence.verified, false);
    assert.equal(wrongContractSnap.structure.higherTimeframeConfluence.status, null);
    assert.match(wrongContractSnap.structure.higherTimeframeConfluence.reason ?? '', /contractType/i);
  });

  it('9-10: regular kline chart rejects continuous HTF data and continuous chart rejects regular kline HTF data', async () => {
    const activeKline = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      seriesType: 'kline',
      interval: '1h',
      count: 40,
    });
    const activePerp = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '1h',
      count: 40,
    });
    const htfKline = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      seriesType: 'kline',
      interval: '4h',
      count: 30,
      stepMs: FOUR_HOURS_MS,
    });
    const htfPerp = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '4h',
      count: 30,
      stepMs: FOUR_HOURS_MS,
    });

    const klineRejectsContinuousHtf = buildChartEvidenceSnapshot({
      chart: makeChart({
        marketType: 'usdm',
        symbol: 'BTCUSDT',
        pair: 'BTC/USDT',
        seriesType: 'kline',
        contractType: 'PERPETUAL',
        tf: '1h',
      }),
      bars: activeKline.bars,
      meta: makeMeta({
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        seriesType: 'kline',
      }),
      higherTfData: {
        symbol: 'BTCUSDT',
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        timeframe: '4h',
        bars: htfPerp.bars,
        source: 'Binance USD-M 4h REST',
        meta: makeMeta({
          marketType: 'usdm',
          exchange: 'BINANCE-USDM',
          provider: 'Binance USDⓈ-M Futures Public Data',
          resolution: '4h',
        }),
      },
    });
    assert.equal(klineRejectsContinuousHtf.structure.higherTimeframeConfluence.verified, false);
    assert.equal(klineRejectsContinuousHtf.structure.higherTimeframeConfluence.status, null);
    assert.match(klineRejectsContinuousHtf.structure.higherTimeframeConfluence.reason ?? '', /seriesType/i);

    const continuousRejectsKlineHtf = buildChartEvidenceSnapshot({
      chart: makeChart({
        marketType: 'usdm',
        symbol: 'BTCUSDT',
        pair: 'BTCUSDT',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
        tf: '1h',
      }),
      bars: activePerp.bars,
      meta: makeMeta({
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
      }),
      higherTfData: {
        symbol: 'BTCUSDT',
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        timeframe: '4h',
        bars: htfKline.bars,
        source: 'Binance USD-M 4h REST',
        meta: makeMeta({
          marketType: 'usdm',
          exchange: 'BINANCE-USDM',
          provider: 'Binance USDⓈ-M Futures Public Data',
          resolution: '4h',
          seriesType: 'continuous',
          contractType: 'PERPETUAL',
        }),
      },
    });
    assert.equal(continuousRejectsKlineHtf.structure.higherTimeframeConfluence.verified, false);
    assert.equal(continuousRejectsKlineHtf.structure.higherTimeframeConfluence.status, null);
    assert.match(continuousRejectsKlineHtf.structure.higherTimeframeConfluence.reason ?? '', /seriesType/i);
  });

  it('11-12: matching direct and derived continuous active & HTF contracts retain valid lineage and confluence (and parent mutation invalidates)', async () => {
    const dayMs = 86_400_000;
    const alignedStart = Math.floor(BASE_TIME / (2 * dayMs)) * (2 * dayMs);
    const activePerp = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '1h',
      count: 45,
      omitTakerBuy: true,
    });
    const htfDirect = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '4h',
      count: 30,
      stepMs: FOUR_HOURS_MS,
    });
    const htfDerived2d = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '2d',
      count: 44,
      startMs: alignedStart,
      stepMs: dayMs,
    });

    const activeChart = makeChart({
      marketType: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      tf: '1h',
    });
    const activeMeta = makeMeta({
      marketType: 'usdm',
      exchange: 'BINANCE-USDM',
      provider: 'Binance USDⓈ-M Futures Public Data',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
    });

    // 11 (+ 15): Matching direct HTF confluence & independent CVD/OHLCV gating
    const directSnap = buildChartEvidenceSnapshot({
      chart: activeChart,
      bars: activePerp.bars,
      meta: activeMeta,
      higherTfData: {
        symbol: 'BTCUSDT',
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        timeframe: '4h',
        bars: htfDirect.bars,
        source: 'Binance USD-M 4h REST',
        meta: makeMeta({
          marketType: 'usdm',
          exchange: 'BINANCE-USDM',
          provider: 'Binance USDⓈ-M Futures Public Data',
          resolution: '4h',
          seriesType: 'continuous',
          contractType: 'PERPETUAL',
        }),
      },
    });
    assert.equal(directSnap.structure.higherTimeframeConfluence.verified, true);
    assert.ok(directSnap.structure.higherTimeframeConfluence.status);
    assert.equal(directSnap.structure.higherTimeframeConfluence.pair, 'BTCUSDT');
    assert.equal(directSnap.structure.higherTimeframeConfluence.seriesType, 'continuous');
    assert.equal(directSnap.structure.higherTimeframeConfluence.contractType, 'PERPETUAL');
    assert.equal(directSnap.marketData.volumeUnitVerified, true);
    assert.equal(directSnap.marketData.volumeUnit, 'base_asset');
    assert.equal(directSnap.orderFlow.cvdAvailable, false);
    assert.equal(directSnap.orderFlow.takerVolumeVerified, false);

    // 12: Matching derived 1d->2d continuous HTF retains full lineage & confluence
    const derivedSnap = buildChartEvidenceSnapshot({
      chart: activeChart,
      bars: activePerp.bars,
      meta: activeMeta,
      higherTfData: {
        symbol: 'BTCUSDT',
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        timeframe: '2d',
        bars: htfDerived2d.bars,
        source: 'Binance USD-M 2d resampled from 1d',
        meta: makeMeta({
          marketType: 'usdm',
          exchange: 'BINANCE-USDM',
          provider: 'Binance USDⓈ-M Futures Public Data',
          resolution: '2d',
          layersLoaded: ['rest', 'resampled'],
          seriesType: 'continuous',
          contractType: 'PERPETUAL',
        }),
      },
    });
    assert.equal(derivedSnap.structure.higherTimeframeConfluence.verified, true);
    assert.ok(derivedSnap.structure.higherTimeframeConfluence.status);
    assert.equal(derivedSnap.structure.higherTimeframeConfluence.lineageKind, 'derived');
    assert.equal(derivedSnap.structure.higherTimeframeConfluence.baseTimeframe, '1d');
    assert.equal(derivedSnap.structure.higherTimeframeConfluence.pair, 'BTCUSDT');
    assert.equal(derivedSnap.structure.higherTimeframeConfluence.seriesType, 'continuous');
    assert.equal(derivedSnap.structure.higherTimeframeConfluence.contractType, 'PERPETUAL');
    assert.equal(
      derivedSnap.structure.higherTimeframeConfluence.parentSeriesDigest,
      resolveTrustedSeriesProvenance(htfDerived2d.baseBars).record?.seriesDigest
    );

    // Mutating the 1d parent base array invalidates the derived HTF confluence immediately
    htfDerived2d.baseBars[0] = { ...htfDerived2d.baseBars[0], c: htfDerived2d.baseBars[0].c + 25 };
    const afterParentMut = buildChartEvidenceSnapshot({
      chart: activeChart,
      bars: activePerp.bars,
      meta: activeMeta,
      higherTfData: {
        symbol: 'BTCUSDT',
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        timeframe: '2d',
        bars: htfDerived2d.bars,
        source: 'Binance USD-M 2d resampled from 1d',
        meta: makeMeta({
          marketType: 'usdm',
          exchange: 'BINANCE-USDM',
          provider: 'Binance USDⓈ-M Futures Public Data',
          resolution: '2d',
          layersLoaded: ['rest', 'resampled'],
          seriesType: 'continuous',
          contractType: 'PERPETUAL',
        }),
      },
    });
    assert.equal(afterParentMut.structure.higherTimeframeConfluence.verified, false);
    assert.equal(afterParentMut.structure.higherTimeframeConfluence.status, null);
  });

  it('13: missing HTF identity fields fail closed rather than falling back to caller metadata', async () => {
    const activePerp = await loadTrustedBinanceBars({
      market: 'coinm',
      symbol: 'BTCUSD_PERP',
      pair: 'BTCUSD',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '1h',
      count: 40,
    });

    // Attempt direct registration without pair -> must stay unverified and fail HTF
    const missingPairHtfBars = makeBars(25, {
      stepMs: FOUR_HOURS_MS,
      marketType: 'coinm',
      sourceLayer: 'rest',
      volumeClass: 'ACTUAL_EXCHANGE_CONTRACT',
    }).map((b) => ({
      ...b,
      seriesType: 'continuous' as SeriesType,
      contractType: 'PERPETUAL' as ContinuousContractType,
    }));
    const recNoPair = recordBinanceDirectSeriesProvenance({
      bars: missingPairHtfBars,
      marketType: 'coinm',
      symbol: 'BTCUSD_PERP',
      pair: '',
      timeframe: '4h',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
    });
    assert.equal(recNoPair?.verificationStatus, 'unverified');

    const activeChart = makeChart({
      marketType: 'coinm',
      symbol: 'BTCUSD_PERP',
      pair: 'BTCUSD',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      tf: '1h',
    });
    const activeMeta = makeMeta({
      marketType: 'coinm',
      exchange: 'BINANCE-COINM',
      provider: 'Binance COIN-M Futures Public Data',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
    });

    // Neither missing-pair record nor unregistered bars claiming contract via caller meta can verify HTF
    const snapMissingPairHtf = buildChartEvidenceSnapshot({
      chart: activeChart,
      bars: activePerp.bars,
      meta: activeMeta,
      higherTfData: {
        symbol: 'BTCUSD_PERP',
        marketType: 'coinm',
        exchange: 'BINANCE-COINM',
        provider: 'Binance COIN-M Futures Public Data',
        timeframe: '4h',
        bars: missingPairHtfBars,
        source: 'Binance COIN-M 4h REST',
        meta: makeMeta({
          marketType: 'coinm',
          exchange: 'BINANCE-COINM',
          provider: 'Binance COIN-M Futures Public Data',
          resolution: '4h',
          seriesType: 'continuous',
          contractType: 'PERPETUAL',
        }),
      },
    });
    assert.equal(snapMissingPairHtf.structure.higherTimeframeConfluence.verified, false);
    assert.equal(snapMissingPairHtf.structure.higherTimeframeConfluence.status, null);

    const unregisteredHtfBars = missingPairHtfBars.slice();
    const snapUnregisteredHtf = buildChartEvidenceSnapshot({
      chart: activeChart,
      bars: activePerp.bars,
      meta: activeMeta,
      higherTfData: {
        symbol: 'BTCUSD_PERP',
        marketType: 'coinm',
        exchange: 'BINANCE-COINM',
        provider: 'Binance COIN-M Futures Public Data',
        timeframe: '4h',
        bars: unregisteredHtfBars,
        source: 'Binance COIN-M 4h REST',
        meta: makeMeta({
          marketType: 'coinm',
          exchange: 'BINANCE-COINM',
          provider: 'Binance COIN-M Futures Public Data',
          resolution: '4h',
          seriesType: 'continuous',
          contractType: 'PERPETUAL',
        }),
      },
    });
    assert.equal(snapUnregisteredHtf.structure.higherTimeframeConfluence.verified, false);
    assert.equal(snapUnregisteredHtf.structure.higherTimeframeConfluence.status, null);
  });
});

describe('Batch 4.5A.7 — Bidirectional active identity validation & conflict rejection', () => {
  const assertFailClosed = (snap: ChartEvidenceSnapshot, reasonPattern: RegExp) => {
    assert.equal(snap.marketData.provenance.verified, false);
    assert.equal(snap.marketData.provenance.verificationStatus, 'unverified');
    assert.match(snap.marketData.provenance.reason ?? '', reasonPattern);
    assert.equal(snap.marketData.volumeUnitVerified, false);
    assert.equal(snap.dataQuality.volumeUnitVerified, false);
    assert.equal(snap.structure.higherTimeframeConfluence.verified, false);
    assert.equal(snap.structure.higherTimeframeConfluence.status, null);
  };

  it('rejects explicit seriesType conflicts in BOTH directions (kline vs continuous and continuous vs kline)', async () => {
    const activeSpot = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      seriesType: 'kline',
      interval: '1h',
      count: 40,
    });
    const htfSpot = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      seriesType: 'kline',
      interval: '4h',
      stepMs: FOUR_HOURS_MS,
      count: 30,
    });

    const activePerp = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '1h',
      count: 40,
    });
    const htfPerp = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '4h',
      stepMs: FOUR_HOURS_MS,
      count: 30,
    });

    // Direction A: explicit chart kline + adapter metadata continuous -> rejected
    const klineVsContinuous = buildChartEvidenceSnapshot({
      chart: makeChart({ marketType: 'spot', symbol: 'BTCUSDT', seriesType: 'kline', tf: '1h' }),
      bars: activeSpot.bars,
      meta: makeMeta({
        marketType: 'spot',
        exchange: 'BINANCE-SPOT',
        provider: 'Binance Spot Public Market Data',
        seriesType: 'continuous',
      }),
      higherTfData: {
        symbol: 'BTCUSDT',
        marketType: 'spot',
        exchange: 'BINANCE-SPOT',
        provider: 'Binance Spot Public Market Data',
        timeframe: '4h',
        bars: htfSpot.bars,
        source: 'Binance Spot 4h REST',
        meta: makeMeta({
          marketType: 'spot',
          exchange: 'BINANCE-SPOT',
          provider: 'Binance Spot Public Market Data',
          resolution: '4h',
          seriesType: 'kline',
        }),
      },
    });
    assertFailClosed(klineVsContinuous, /seriesType.*conflicts/i);

    // Direction B: explicit chart continuous + adapter metadata kline -> rejected
    const continuousVsKline = buildChartEvidenceSnapshot({
      chart: makeChart({
        marketType: 'usdm',
        symbol: 'BTCUSDT',
        pair: 'BTCUSDT',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
        tf: '1h',
      }),
      bars: activePerp.bars,
      meta: makeMeta({
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        seriesType: 'kline',
        contractType: 'PERPETUAL',
      }),
      higherTfData: {
        symbol: 'BTCUSDT',
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        timeframe: '4h',
        bars: htfPerp.bars,
        source: 'Binance USD-M 4h REST',
        meta: makeMeta({
          marketType: 'usdm',
          exchange: 'BINANCE-USDM',
          provider: 'Binance USDⓈ-M Futures Public Data',
          resolution: '4h',
          seriesType: 'continuous',
          contractType: 'PERPETUAL',
        }),
      },
    });
    assertFailClosed(continuousVsKline, /seriesType.*conflicts/i);

    // Invalid explicit seriesType must NOT silently convert into kline
    const invalidSeriesSnap = buildChartEvidenceSnapshot({
      chart: makeChart({
        marketType: 'spot',
        symbol: 'BTCUSDT',
        seriesType: 'invalid_series' as unknown as SeriesType,
        tf: '1h',
      }),
      bars: activeSpot.bars,
      meta: makeMeta({
        marketType: 'spot',
        exchange: 'BINANCE-SPOT',
        provider: 'Binance Spot Public Market Data',
        seriesType: undefined,
      }),
      higherTfData: {
        symbol: 'BTCUSDT',
        marketType: 'spot',
        exchange: 'BINANCE-SPOT',
        provider: 'Binance Spot Public Market Data',
        timeframe: '4h',
        bars: htfSpot.bars,
        source: 'Binance Spot 4h REST',
        meta: makeMeta({
          marketType: 'spot',
          exchange: 'BINANCE-SPOT',
          provider: 'Binance Spot Public Market Data',
          resolution: '4h',
          seriesType: 'kline',
        }),
      },
    });
    assert.equal(invalidSeriesSnap.identity.seriesType, null);
    assertFailClosed(invalidSeriesSnap, /invalid/i);
  });

  it('preserves legitimate seriesType fallback when only one side supplies it', async () => {
    const activePerp = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '1h',
      count: 40,
    });
    const htfPerp = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '4h',
      stepMs: FOUR_HOURS_MS,
      count: 30,
    });
    const htfData: HigherTimeframeEvidenceInput = {
      symbol: 'BTCUSDT',
      marketType: 'usdm',
      exchange: 'BINANCE-USDM',
      provider: 'Binance USDⓈ-M Futures Public Data',
      timeframe: '4h',
      bars: htfPerp.bars,
      source: 'Binance USD-M 4h REST',
      meta: makeMeta({
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        resolution: '4h',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
      }),
    };

    // Chart seriesType supplied, meta seriesType absent -> verified continuous
    const chartOnly = buildChartEvidenceSnapshot({
      chart: makeChart({
        marketType: 'usdm',
        symbol: 'BTCUSDT',
        pair: 'BTCUSDT',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
        tf: '1h',
      }),
      bars: activePerp.bars,
      meta: makeMeta({
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        seriesType: undefined,
        contractType: 'PERPETUAL',
      }),
      higherTfData: htfData,
    });
    assert.equal(chartOnly.identity.seriesType, 'continuous');
    assert.equal(chartOnly.marketData.provenance.verified, true);
    assert.equal(chartOnly.marketData.volumeUnitVerified, true);
    assert.equal(chartOnly.dataQuality.volumeUnitVerified, true);
    assert.equal(chartOnly.structure.higherTimeframeConfluence.verified, true);
    assert.ok(chartOnly.structure.higherTimeframeConfluence.status);

    // Meta seriesType supplied, chart seriesType absent -> verified continuous
    const metaOnly = buildChartEvidenceSnapshot({
      chart: makeChart({
        marketType: 'usdm',
        symbol: 'BTCUSDT',
        pair: 'BTCUSDT',
        seriesType: undefined,
        contractType: 'PERPETUAL',
        tf: '1h',
      }),
      bars: activePerp.bars,
      meta: makeMeta({
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
      }),
      higherTfData: htfData,
    });
    assert.equal(metaOnly.identity.seriesType, 'continuous');
    assert.equal(metaOnly.marketData.provenance.verified, true);
    assert.equal(metaOnly.marketData.volumeUnitVerified, true);
    assert.equal(metaOnly.dataQuality.volumeUnitVerified, true);
    assert.equal(metaOnly.structure.higherTimeframeConfluence.verified, true);
    assert.ok(metaOnly.structure.higherTimeframeConfluence.status);
  });

  it('rejects explicit marketType conflicts in BOTH directions and preserves single-source fallback', async () => {
    const activeSpot = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      seriesType: 'kline',
      interval: '1h',
      count: 40,
    });
    const htfSpot = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      seriesType: 'kline',
      interval: '4h',
      stepMs: FOUR_HOURS_MS,
      count: 30,
    });

    const activeUsdm = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      seriesType: 'kline',
      interval: '1h',
      count: 40,
    });
    const htfUsdm = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      seriesType: 'kline',
      interval: '4h',
      stepMs: FOUR_HOURS_MS,
      count: 30,
    });

    // Explicit chart spot + metadata usdm -> rejected
    const spotVsUsdm = buildChartEvidenceSnapshot({
      chart: makeChart({ marketType: 'spot', symbol: 'BTCUSDT', seriesType: 'kline', tf: '1h' }),
      bars: activeSpot.bars,
      meta: makeMeta({
        marketType: 'usdm',
        exchange: 'BINANCE-SPOT',
        provider: 'Binance Spot Public Market Data',
        seriesType: 'kline',
      }),
      higherTfData: {
        symbol: 'BTCUSDT',
        marketType: 'spot',
        exchange: 'BINANCE-SPOT',
        provider: 'Binance Spot Public Market Data',
        timeframe: '4h',
        bars: htfSpot.bars,
        source: 'Binance Spot 4h REST',
        meta: makeMeta({
          marketType: 'spot',
          exchange: 'BINANCE-SPOT',
          provider: 'Binance Spot Public Market Data',
          resolution: '4h',
          seriesType: 'kline',
        }),
      },
    });
    assertFailClosed(spotVsUsdm, /marketType.*conflicts/i);

    // Explicit chart usdm + metadata spot -> rejected
    const usdmVsSpot = buildChartEvidenceSnapshot({
      chart: makeChart({ marketType: 'usdm', symbol: 'BTCUSDT', seriesType: 'kline', tf: '1h' }),
      bars: activeUsdm.bars,
      meta: makeMeta({
        marketType: 'spot',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        seriesType: 'kline',
      }),
      higherTfData: {
        symbol: 'BTCUSDT',
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        timeframe: '4h',
        bars: htfUsdm.bars,
        source: 'Binance USD-M 4h REST',
        meta: makeMeta({
          marketType: 'usdm',
          exchange: 'BINANCE-USDM',
          provider: 'Binance USDⓈ-M Futures Public Data',
          resolution: '4h',
          seriesType: 'kline',
        }),
      },
    });
    assertFailClosed(usdmVsSpot, /marketType.*conflicts/i);

    const usdmHtfData: HigherTimeframeEvidenceInput = {
      symbol: 'BTCUSDT',
      marketType: 'usdm',
      exchange: 'BINANCE-USDM',
      provider: 'Binance USDⓈ-M Futures Public Data',
      timeframe: '4h',
      bars: htfUsdm.bars,
      source: 'Binance USD-M 4h REST',
      meta: makeMeta({
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        resolution: '4h',
        seriesType: 'kline',
      }),
    };

    // Missing chart marketType with valid metadata -> legitimate fallback retained
    const missingChartMarket = buildChartEvidenceSnapshot({
      chart: makeChart({ marketType: undefined, symbol: 'BTCUSDT', seriesType: 'kline', tf: '1h' }),
      bars: activeUsdm.bars,
      meta: makeMeta({
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        seriesType: 'kline',
      }),
      higherTfData: usdmHtfData,
    });
    assert.equal(missingChartMarket.identity.marketType, 'usdm');
    assert.equal(missingChartMarket.marketData.provenance.verified, true);
    assert.equal(missingChartMarket.marketData.volumeUnitVerified, true);
    assert.equal(missingChartMarket.dataQuality.volumeUnitVerified, true);
    assert.equal(missingChartMarket.structure.higherTimeframeConfluence.verified, true);
    assert.ok(missingChartMarket.structure.higherTimeframeConfluence.status);

    // Missing metadata marketType with valid chart setting -> legitimate fallback retained
    const missingMetaMarket = buildChartEvidenceSnapshot({
      chart: makeChart({ marketType: 'usdm', symbol: 'BTCUSDT', seriesType: 'kline', tf: '1h' }),
      bars: activeUsdm.bars,
      meta: makeMeta({
        marketType: undefined,
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        seriesType: 'kline',
      }),
      higherTfData: usdmHtfData,
    });
    assert.equal(missingMetaMarket.identity.marketType, 'usdm');
    assert.equal(missingMetaMarket.marketData.provenance.verified, true);
    assert.equal(missingMetaMarket.marketData.volumeUnitVerified, true);
    assert.equal(missingMetaMarket.dataQuality.volumeUnitVerified, true);
    assert.equal(missingMetaMarket.structure.higherTimeframeConfluence.verified, true);
    assert.ok(missingMetaMarket.structure.higherTimeframeConfluence.status);
  });

  it('rejects explicit chart providerId conflicts and preserves valid Spot, USD-M and COIN-M verification', async () => {
    const spotActive = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      seriesType: 'kline',
      interval: '1h',
      count: 40,
    });
    const spotHtf = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      seriesType: 'kline',
      interval: '4h',
      stepMs: FOUR_HOURS_MS,
      count: 30,
    });
    const usdmActive = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '1h',
      count: 40,
    });
    const usdmHtf = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '4h',
      stepMs: FOUR_HOURS_MS,
      count: 30,
    });
    const coinmActive = await loadTrustedBinanceBars({
      market: 'coinm',
      symbol: 'BTCUSD_PERP',
      pair: 'BTCUSD',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '1h',
      count: 40,
    });
    const coinmHtf = await loadTrustedBinanceBars({
      market: 'coinm',
      symbol: 'BTCUSD_PERP',
      pair: 'BTCUSD',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '4h',
      stepMs: FOUR_HOURS_MS,
      count: 30,
    });

    // Explicit chart.providerId mismatch fails closed
    const badProviderIdSnap = buildChartEvidenceSnapshot({
      chart: makeChart({
        marketType: 'usdm',
        providerId: 'binance-spot',
        symbol: 'BTCUSDT',
        pair: 'BTCUSDT',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
        tf: '1h',
      }),
      bars: usdmActive.bars,
      meta: makeMeta({
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
      }),
      higherTfData: {
        symbol: 'BTCUSDT',
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        timeframe: '4h',
        bars: usdmHtf.bars,
        source: 'Binance USD-M 4h REST',
        meta: makeMeta({
          marketType: 'usdm',
          exchange: 'BINANCE-USDM',
          provider: 'Binance USDⓈ-M Futures Public Data',
          resolution: '4h',
          seriesType: 'continuous',
          contractType: 'PERPETUAL',
        }),
      },
    });
    assertFailClosed(badProviderIdSnap, /providerId/i);

    // Positive: Binance Spot kline
    const spotOk = buildChartEvidenceSnapshot({
      chart: makeChart({
        marketType: 'spot',
        providerId: 'binance-spot',
        symbol: 'BTCUSDT',
        pair: 'BTC/USDT',
        seriesType: 'kline',
        contractType: 'PERPETUAL',
        tf: '1h',
      }),
      bars: spotActive.bars,
      meta: makeMeta({
        marketType: 'spot',
        exchange: 'BINANCE-SPOT',
        provider: 'Binance Spot Public Market Data',
        seriesType: 'kline',
      }),
      higherTfData: {
        symbol: 'BTCUSDT',
        marketType: 'spot',
        exchange: 'BINANCE-SPOT',
        provider: 'Binance Spot Public Market Data',
        timeframe: '4h',
        bars: spotHtf.bars,
        source: 'Binance Spot 4h REST',
        meta: makeMeta({
          marketType: 'spot',
          exchange: 'BINANCE-SPOT',
          provider: 'Binance Spot Public Market Data',
          resolution: '4h',
          seriesType: 'kline',
        }),
      },
    });
    assert.equal(spotOk.marketData.provenance.verified, true);
    assert.equal(spotOk.marketData.volumeUnitVerified, true);
    assert.equal(spotOk.marketData.volumeUnit, 'base_asset');
    assert.equal(spotOk.identity.pair, null);
    assert.equal(spotOk.identity.contractType, null);
    assert.equal(spotOk.structure.higherTimeframeConfluence.verified, true);

    // Positive: Binance USD-M continuous perpetual
    const usdmOk = buildChartEvidenceSnapshot({
      chart: makeChart({
        marketType: 'usdm',
        providerId: 'binance-usdm',
        symbol: 'BTCUSDT',
        pair: 'BTCUSDT',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
        tf: '1h',
      }),
      bars: usdmActive.bars,
      meta: makeMeta({
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
      }),
      higherTfData: {
        symbol: 'BTCUSDT',
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        timeframe: '4h',
        bars: usdmHtf.bars,
        source: 'Binance USD-M 4h REST',
        meta: makeMeta({
          marketType: 'usdm',
          exchange: 'BINANCE-USDM',
          provider: 'Binance USDⓈ-M Futures Public Data',
          resolution: '4h',
          seriesType: 'continuous',
          contractType: 'PERPETUAL',
        }),
      },
    });
    assert.equal(usdmOk.marketData.provenance.verified, true);
    assert.equal(usdmOk.marketData.volumeUnitVerified, true);
    assert.equal(usdmOk.marketData.volumeUnit, 'base_asset');
    assert.equal(usdmOk.structure.higherTimeframeConfluence.verified, true);

    // Positive: Binance COIN-M continuous perpetual
    const coinmOk = buildChartEvidenceSnapshot({
      chart: makeChart({
        marketType: 'coinm',
        providerId: 'binance-coinm',
        symbol: 'BTCUSD_PERP',
        pair: 'BTCUSD',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
        tf: '1h',
      }),
      bars: coinmActive.bars,
      meta: makeMeta({
        marketType: 'coinm',
        exchange: 'BINANCE-COINM',
        provider: 'Binance COIN-M Futures Public Data',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
      }),
      higherTfData: {
        symbol: 'BTCUSD_PERP',
        marketType: 'coinm',
        exchange: 'BINANCE-COINM',
        provider: 'Binance COIN-M Futures Public Data',
        timeframe: '4h',
        bars: coinmHtf.bars,
        source: 'Binance COIN-M 4h REST',
        meta: makeMeta({
          marketType: 'coinm',
          exchange: 'BINANCE-COINM',
          provider: 'Binance COIN-M Futures Public Data',
          resolution: '4h',
          seriesType: 'continuous',
          contractType: 'PERPETUAL',
        }),
      },
    });
    assert.equal(coinmOk.marketData.provenance.verified, true);
    assert.equal(coinmOk.marketData.volumeUnitVerified, true);
    assert.equal(coinmOk.marketData.volumeUnit, 'contracts');
    assert.equal(coinmOk.structure.higherTimeframeConfluence.verified, true);
  });
});

describe('Batch 4.5A.8 — Strict explicit providerId presence validation', () => {
  const assertFailClosed = (snap: ChartEvidenceSnapshot, reasonPattern: RegExp) => {
    assert.equal(snap.marketData.provenance.verified, false);
    assert.equal(snap.marketData.provenance.verificationStatus, 'unverified');
    assert.match(snap.marketData.provenance.reason ?? '', reasonPattern);
    assert.equal(snap.marketData.volumeUnitVerified, false);
    assert.equal(snap.dataQuality.volumeUnitVerified, false);
    assert.equal(snap.structure.higherTimeframeConfluence.verified, false);
    assert.equal(snap.structure.higherTimeframeConfluence.status, null);
  };

  it('rejects explicit empty or whitespace providerId on an otherwise valid active chart', async () => {
    const activeSpot = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      seriesType: 'kline',
      interval: '1h',
      count: 40,
    });
    const meta = makeMeta({
      marketType: 'spot',
      exchange: 'BINANCE-SPOT',
      provider: 'Binance Spot Public Market Data',
      seriesType: 'kline',
    });

    for (const emptyId of ['', '   ']) {
      const snap = buildChartEvidenceSnapshot({
        chart: makeChart({
          marketType: 'spot',
          providerId: emptyId as unknown as MarketDataProviderId,
          symbol: 'BTCUSDT',
          seriesType: 'kline',
          tf: '1h',
        }),
        bars: activeSpot.bars,
        meta,
      });
      assertFailClosed(snap, /providerId/i);
    }
  });

  it('rejects explicit empty providerId when otherwise valid HTF data is supplied', async () => {
    const activeUsdm = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '1h',
      count: 40,
    });
    const htfUsdm = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '4h',
      stepMs: FOUR_HOURS_MS,
      count: 30,
    });

    const snap = buildChartEvidenceSnapshot({
      chart: makeChart({
        marketType: 'usdm',
        providerId: '' as unknown as MarketDataProviderId,
        symbol: 'BTCUSDT',
        pair: 'BTCUSDT',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
        tf: '1h',
      }),
      bars: activeUsdm.bars,
      meta: makeMeta({
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
      }),
      higherTfData: {
        symbol: 'BTCUSDT',
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        timeframe: '4h',
        bars: htfUsdm.bars,
        source: 'Binance USD-M 4h REST',
        meta: makeMeta({
          marketType: 'usdm',
          exchange: 'BINANCE-USDM',
          provider: 'Binance USDⓈ-M Futures Public Data',
          resolution: '4h',
          seriesType: 'continuous',
          contractType: 'PERPETUAL',
        }),
      },
    });
    assertFailClosed(snap, /providerId/i);
  });

  it('rejects explicit null and invalid runtime providerId values', async () => {
    const activeSpot = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      seriesType: 'kline',
      interval: '1h',
      count: 40,
    });
    const htfSpot = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      seriesType: 'kline',
      interval: '4h',
      stepMs: FOUR_HOURS_MS,
      count: 30,
    });
    const meta = makeMeta({
      marketType: 'spot',
      exchange: 'BINANCE-SPOT',
      provider: 'Binance Spot Public Market Data',
      seriesType: 'kline',
    });
    const higherTfData: HigherTimeframeEvidenceInput = {
      symbol: 'BTCUSDT',
      marketType: 'spot',
      exchange: 'BINANCE-SPOT',
      provider: 'Binance Spot Public Market Data',
      timeframe: '4h',
      bars: htfSpot.bars,
      source: 'Binance Spot 4h REST',
      meta: makeMeta({
        marketType: 'spot',
        exchange: 'BINANCE-SPOT',
        provider: 'Binance Spot Public Market Data',
        resolution: '4h',
        seriesType: 'kline',
      }),
    };

    const invalidValues: unknown[] = [
      null,
      0,
      false,
      123,
      {},
      'unknown-provider',
      ' binance-spot ',
      'BINANCE-SPOT',
    ];
    for (const invalidId of invalidValues) {
      const snap = buildChartEvidenceSnapshot({
        chart: makeChart({
          marketType: 'spot',
          providerId: invalidId as MarketDataProviderId,
          symbol: 'BTCUSDT',
          seriesType: 'kline',
          tf: '1h',
        }),
        bars: activeSpot.bars,
        meta,
        higherTfData,
      });
      assertFailClosed(snap, /providerId/i);
    }
  });

  it('preserves full verification for valid matching providerId and still enforces remaining identity checks', async () => {
    const spotActive = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      seriesType: 'kline',
      interval: '1h',
      count: 40,
    });
    const spotHtf = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      seriesType: 'kline',
      interval: '4h',
      stepMs: FOUR_HOURS_MS,
      count: 30,
    });

    const validSnap = buildChartEvidenceSnapshot({
      chart: makeChart({
        marketType: 'spot',
        providerId: 'binance-spot',
        symbol: 'BTCUSDT',
        seriesType: 'kline',
        tf: '1h',
      }),
      bars: spotActive.bars,
      meta: makeMeta({
        marketType: 'spot',
        exchange: 'BINANCE-SPOT',
        provider: 'Binance Spot Public Market Data',
        seriesType: 'kline',
      }),
      higherTfData: {
        symbol: 'BTCUSDT',
        marketType: 'spot',
        exchange: 'BINANCE-SPOT',
        provider: 'Binance Spot Public Market Data',
        timeframe: '4h',
        bars: spotHtf.bars,
        source: 'Binance Spot 4h REST',
        meta: makeMeta({
          marketType: 'spot',
          exchange: 'BINANCE-SPOT',
          provider: 'Binance Spot Public Market Data',
          resolution: '4h',
          seriesType: 'kline',
        }),
      },
    });
    assert.equal(validSnap.schemaVersion, CHART_EVIDENCE_SCHEMA_VERSION);
    assert.equal(validSnap.marketData.provenance.verified, true);
    assert.equal(validSnap.marketData.volumeUnitVerified, true);
    assert.equal(validSnap.dataQuality.volumeUnitVerified, true);
    assert.equal(validSnap.structure.higherTimeframeConfluence.verified, true);
    assert.ok(validSnap.structure.higherTimeframeConfluence.status);

    // Matching explicit providerId must NOT bypass exchange/provider/timeframe checks
    const badExchange = buildChartEvidenceSnapshot({
      chart: makeChart({
        marketType: 'spot',
        providerId: 'binance-spot',
        symbol: 'BTCUSDT',
        seriesType: 'kline',
        tf: '1h',
      }),
      bars: spotActive.bars,
      meta: makeMeta({
        marketType: 'spot',
        exchange: 'OTHER-EXCHANGE',
        provider: 'Binance Spot Public Market Data',
        seriesType: 'kline',
      }),
    });
    assertFailClosed(badExchange, /exchange\/provider/i);

    const badTimeframe = buildChartEvidenceSnapshot({
      chart: makeChart({
        marketType: 'spot',
        providerId: 'binance-spot',
        symbol: 'BTCUSDT',
        seriesType: 'kline',
        tf: '4h',
      }),
      bars: spotActive.bars,
      meta: makeMeta({
        marketType: 'spot',
        exchange: 'BINANCE-SPOT',
        provider: 'Binance Spot Public Market Data',
        seriesType: 'kline',
      }),
    });
    assertFailClosed(badTimeframe, /timeframe/i);
  });

  it('preserves legitimate verification when providerId property is genuinely omitted', async () => {
    const coinmActive = await loadTrustedBinanceBars({
      market: 'coinm',
      symbol: 'BTCUSD_PERP',
      pair: 'BTCUSD',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '1h',
      count: 40,
    });
    const coinmHtf = await loadTrustedBinanceBars({
      market: 'coinm',
      symbol: 'BTCUSD_PERP',
      pair: 'BTCUSD',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '4h',
      stepMs: FOUR_HOURS_MS,
      count: 30,
    });

    const chart = makeChart({
      marketType: 'coinm',
      symbol: 'BTCUSD_PERP',
      pair: 'BTCUSD',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      tf: '1h',
    });
    Reflect.deleteProperty(chart, 'providerId');
    assert.equal(Object.hasOwn(chart, 'providerId'), false);

    const snap = buildChartEvidenceSnapshot({
      chart,
      bars: coinmActive.bars,
      meta: makeMeta({
        marketType: 'coinm',
        exchange: 'BINANCE-COINM',
        provider: 'Binance COIN-M Futures Public Data',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
      }),
      higherTfData: {
        symbol: 'BTCUSD_PERP',
        marketType: 'coinm',
        exchange: 'BINANCE-COINM',
        provider: 'Binance COIN-M Futures Public Data',
        timeframe: '4h',
        bars: coinmHtf.bars,
        source: 'Binance COIN-M 4h REST',
        meta: makeMeta({
          marketType: 'coinm',
          exchange: 'BINANCE-COINM',
          provider: 'Binance COIN-M Futures Public Data',
          resolution: '4h',
          seriesType: 'continuous',
          contractType: 'PERPETUAL',
        }),
      },
    });
    assert.equal(snap.marketData.provenance.verified, true);
    assert.equal(snap.marketData.volumeUnitVerified, true);
    assert.equal(snap.marketData.volumeUnit, 'contracts');
    assert.equal(snap.dataQuality.volumeUnitVerified, true);
    assert.equal(snap.structure.higherTimeframeConfluence.verified, true);
    assert.ok(snap.structure.higherTimeframeConfluence.status);
  });

  it('never promotes volumeUnitVerified via descriptive volume metadata when explicit providerId is invalid', async () => {
    const activeSpot = await loadTrustedBinanceBars({
      market: 'spot',
      symbol: 'BTCUSDT',
      seriesType: 'kline',
      interval: '1h',
      count: 40,
    });
    const annotatedBars: Bar[] = activeSpot.bars.map((b) => ({
      ...b,
      volumeClass: 'ACTUAL_EXCHANGE_BASE',
    }));

    for (const badId of ['', null, 'fake-provider']) {
      const snap = buildChartEvidenceSnapshot({
        chart: makeChart({
          marketType: 'spot',
          providerId: badId as unknown as MarketDataProviderId,
          symbol: 'BTCUSDT',
          seriesType: 'kline',
          tf: '1h',
        }),
        bars: annotatedBars,
        meta: makeMeta({
          marketType: 'spot',
          exchange: 'BINANCE-SPOT',
          provider: 'Binance Spot Public Market Data',
          seriesType: 'kline',
          volumeUnit: 'Base Asset',
        }),
      });
      assert.equal(snap.marketData.provenance.verified, false);
      assert.equal(snap.marketData.volumeUnitVerified, false);
      assert.equal(snap.dataQuality.volumeUnitVerified, false);
      assert.equal(snap.structure.higherTimeframeConfluence.verified, false);
      assert.equal(snap.structure.higherTimeframeConfluence.status, null);
    }
  });

  it('rejects an own providerId property whose value is explicitly undefined while keeping deleted property fallback', async () => {
    const activeUsdm = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '1h',
      count: 40,
    });
    const htfUsdm = await loadTrustedBinanceBars({
      market: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      interval: '4h',
      stepMs: FOUR_HOURS_MS,
      count: 30,
    });
    const meta = makeMeta({
      marketType: 'usdm',
      exchange: 'BINANCE-USDM',
      provider: 'Binance USDⓈ-M Futures Public Data',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
    });
    const higherTfData: HigherTimeframeEvidenceInput = {
      symbol: 'BTCUSDT',
      marketType: 'usdm',
      exchange: 'BINANCE-USDM',
      provider: 'Binance USDⓈ-M Futures Public Data',
      timeframe: '4h',
      bars: htfUsdm.bars,
      source: 'Binance USD-M 4h REST',
      meta: makeMeta({
        marketType: 'usdm',
        exchange: 'BINANCE-USDM',
        provider: 'Binance USDⓈ-M Futures Public Data',
        resolution: '4h',
        seriesType: 'continuous',
        contractType: 'PERPETUAL',
      }),
    };

    const chartWithExplicitUndefined = makeChart({
      marketType: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      tf: '1h',
    });
    Object.defineProperty(chartWithExplicitUndefined, 'providerId', {
      value: undefined,
      enumerable: true,
      writable: true,
      configurable: true,
    });
    assert.equal(Object.hasOwn(chartWithExplicitUndefined, 'providerId'), true);
    assert.equal(chartWithExplicitUndefined.providerId, undefined);

    const rejected = buildChartEvidenceSnapshot({
      chart: chartWithExplicitUndefined,
      bars: activeUsdm.bars,
      meta,
      higherTfData,
    });
    assertFailClosed(rejected, /providerId/i);
    assert.equal(rejected.marketData.provenance.verified, false);
    assert.equal(rejected.marketData.provenance.verificationStatus, 'unverified');
    assert.equal(rejected.marketData.volumeUnitVerified, false);
    assert.equal(rejected.dataQuality.volumeUnitVerified, false);
    assert.equal(rejected.structure.higherTimeframeConfluence.verified, false);
    assert.equal(rejected.structure.higherTimeframeConfluence.status, null);

    // Positive control: deleting the own property restores legitimate fallback verification
    const chartWithDeletedProp = makeChart({
      marketType: 'usdm',
      symbol: 'BTCUSDT',
      pair: 'BTCUSDT',
      seriesType: 'continuous',
      contractType: 'PERPETUAL',
      tf: '1h',
    });
    Reflect.deleteProperty(chartWithDeletedProp, 'providerId');
    assert.equal(Object.hasOwn(chartWithDeletedProp, 'providerId'), false);

    const accepted = buildChartEvidenceSnapshot({
      chart: chartWithDeletedProp,
      bars: activeUsdm.bars,
      meta,
      higherTfData,
    });
    assert.equal(accepted.marketData.provenance.verified, true);
    assert.equal(accepted.marketData.volumeUnitVerified, true);
    assert.equal(accepted.dataQuality.volumeUnitVerified, true);
    assert.equal(accepted.structure.higherTimeframeConfluence.verified, true);
    assert.ok(accepted.structure.higherTimeframeConfluence.status);
  });
});




