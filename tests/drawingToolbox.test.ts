import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  DRAWING_TOOLBOX_ENTRIES,
  DRAWING_TOOL_CATALOG,
  TOOLBOX_CATEGORIES,
  TOOLBOX_ENTRY_MAP,
  TOOLBOX_GENERAL_ACTIONS,
  TOOLBOX_UNSUPPORTED_ENTRIES,
  TOOL_META_MAP,
  getEntriesForToolboxCategory,
  searchToolboxEntries,
} from '../src/engine/drawings/catalog';
import {
  computeDrawingVolumeProfile,
  computeFibSpiralPoints,
  defaultTableData,
  evaluateComboRatios,
  evaluateThreeDrivesRatios,
  extractBarPatternSnapshot,
  generateGhostFeedBars,
  normalizeTableData,
  projectPatternBars,
  sanitizeImageDataUrl,
} from '../src/engine/drawings/compute';
import {
  DRAWING_FAVORITES_KEY,
  isValidFavoriteId,
  loadDrawingFavorites,
  reorderDrawingFavorites,
  sanitizeFavoriteIds,
  saveDrawingFavorites,
  toggleDrawingFavorite,
} from '../src/engine/drawings/favoritesStore';
import { computeAnchoredVwap, getEditableHandles, hitTestDrawing } from '../src/engine/drawings/geometry';
import { ChartHistoryManager } from '../src/engine/drawings/history';
import { renderAllDrawings } from '../src/engine/drawings/renderer';
import { deserializeChartConfig, serializeChartConfig } from '../src/engine/storage';
import type { Bar, ChartConfig, ChartGeometry, DrawingObject } from '../src/types/mevo';

function makeMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    raw: map,
  };
}

function makeBars(count = 24): Bar[] {
  const out: Bar[] = [];
  const baseT = 1_700_000_000_000;
  for (let i = 0; i < count; i++) {
    const c = 100 + i * 2;
    const v = 10 + i * 5;
    out.push({
      t: baseT + i * 3_600_000,
      o: c - 1,
      h: c + 2,
      l: c - 2,
      c,
      v,
      buyVol: v * 0.55,
      sellVol: v * 0.45,
      delta: v * 0.1,
    });
  }
  return out;
}

const TEST_GEOM: ChartGeometry = {
  plotW: 600,
  mainH: 400,
  subH: 0,
  axisR: 64,
  axisB: 26,
  stepX: 20,
  startIdx: 0,
  endIdx: 24,
  sliceLen: 24,
  pMin: 90,
  pMax: 160,
  yToPx: (p: number) => 400 - ((p - 90) / (160 - 90)) * 400,
  pxToY: (y: number) => 90 + ((400 - y) / 400) * (160 - 90),
  idxToX: (idx: number) => idx * 20 + 10,
  xToIdx: (x: number) => (x - 10) / 20,
  barStepMs: 3_600_000,
};

function pxAt(idx: number, price: number): { x: number; y: number } {
  const x = TEST_GEOM.idxToX ? TEST_GEOM.idxToX(idx) : idx * 20 + 10;
  return { x, y: TEST_GEOM.yToPx(price) };
}

function makeMockCanvasCtx() {
  const calls: string[] = [];
  const noop = () => {};
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    save: noop,
    restore: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    rect: noop,
    clip: noop,
    arc: noop,
    ellipse: noop,
    setLineDash: noop,
    stroke: () => calls.push('stroke'),
    fill: () => calls.push('fill'),
    fillRect: () => calls.push('fillRect'),
    strokeRect: () => calls.push('strokeRect'),
    roundRect: noop,
    drawImage: () => calls.push('drawImage'),
    fillText: (text: string) => calls.push(`text:${text}`),
    measureText: (text: string) => ({ width: text.length * 6.5 }),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

describe('Centralized Drawing Toolbox Registry', () => {
  it('maintains unique canonical IDs and 100% implemented reference coverage (82 tools + 7 actions, 0 unsupported)', () => {
    assert.equal(TOOLBOX_CATEGORIES.length, 9);
    assert.equal(DRAWING_TOOL_CATALOG.length, 82);
    assert.equal(DRAWING_TOOL_CATALOG.filter((t) => !t.isNew).length, 40);
    assert.equal(DRAWING_TOOL_CATALOG.filter((t) => t.isNew).length, 42);
    assert.equal(TOOLBOX_GENERAL_ACTIONS.length, 7);
    assert.equal(TOOLBOX_UNSUPPORTED_ENTRIES.length, 0);
    assert.equal(DRAWING_TOOLBOX_ENTRIES.length, 82 + 7);

    const seen = new Set<string>();
    for (const entry of DRAWING_TOOLBOX_ENTRIES) {
      assert.ok(!seen.has(entry.id), `Duplicate toolbox entry id: ${entry.id}`);
      seen.add(entry.id);
      assert.ok(entry.name.trim().length > 0, `Empty name for ${entry.id}`);
      assert.ok(entry.shortName.trim().length > 0, `Empty shortName for ${entry.id}`);
      assert.ok(entry.description.trim().length > 0, `Empty description for ${entry.id}`);
      assert.ok(
        TOOLBOX_CATEGORIES.some((c) => c.id === entry.toolboxCategory),
        `Invalid toolboxCategory "${entry.toolboxCategory}" on ${entry.id}`
      );
      if (entry.kind === 'draw') {
        assert.equal(entry.toolId, entry.id);
        const meta = entry.toolId ? TOOL_META_MAP[entry.toolId] : undefined;
        assert.ok(meta, `Missing TOOL_META_MAP entry for ${entry.id}`);
      }
      assert.equal(TOOLBOX_ENTRY_MAP[entry.id], entry);
    }

    assert.equal(getEntriesForToolboxCategory('visuals').length, 0);
  });

  it('searches across all original and newly completed tools by name, alias, and category', () => {
    const cases: Array<[string, string]> = [
      ['avwap', 'anchored_vwap'],
      ['ab=cd', 'abcd_pattern'],
      ['harmonic', 'xabcd_pattern'],
      ['ruler', 'measure'],
      ['erase', 'eraser'],
      ['golden spiral', 'fib_spiral'],
      ['fib wedge', 'fib_wedge'],
      ['pitchfan', 'pitchfan'],
      ['three drives', 'three_drives_pattern'],
      ['wxy', 'elliott_double_combo'],
      ['wxyxz', 'elliott_triple_combo'],
      ['cyclic', 'cyclic_lines'],
      ['bar pattern', 'bar_pattern'],
      ['ghost', 'ghost_feed'],
      ['sector', 'sector'],
      ['frvp', 'fixed_range_vp'],
      ['avp', 'anchored_vp'],
      ['spreadsheet', 'table'],
      ['milestone', 'signpost'],
      ['pennant', 'flag_mark'],
      ['upload image', 'image'],
    ];

    for (const [query, expectedId] of cases) {
      const hits = searchToolboxEntries(query);
      assert.ok(
        hits.some((e) => e.id === expectedId && e.kind === 'draw'),
        `Expected query "${query}" to match implemented tool "${expectedId}"`
      );
    }

    const scoped = searchToolboxEntries('line', 'trend');
    assert.ok(scoped.length > 0);
    assert.ok(scoped.every((e) => e.toolboxCategory === 'trend'));
  });

  it('uses centralized DrawingToolbox from LeftRail without legacy duplicate flyouts or pickers', () => {
    const leftRailSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/LeftRail.tsx'), 'utf8');
    assert.ok(leftRailSrc.includes('<DrawingToolbox'), 'LeftRail must mount DrawingToolbox');
    assert.ok(!leftRailSrc.includes("id: 'lines'"), 'Legacy lines flyout should be removed');
    assert.ok(!leftRailSrc.includes("id: 'fib'"), 'Legacy fib flyout should be removed');
    assert.ok(!leftRailSrc.includes("id: 'analysis'"), 'Legacy analysis flyout should be removed');
  });
});

describe('Drawing Favorites Persistence Store', () => {
  it('sanitizes, deduplicates, rejects bogus IDs, toggles, reorders, and persists newly implemented tools', () => {
    const store = makeMemoryStorage();

    assert.equal(isValidFavoriteId('trend'), true);
    assert.equal(isValidFavoriteId('fib_spiral'), true);
    assert.equal(isValidFavoriteId('fixed_range_vp'), true);
    assert.equal(isValidFavoriteId('table'), true);
    assert.equal(isValidFavoriteId('action_keep_drawing'), true);
    assert.equal(isValidFavoriteId('unsupported_fib_spiral'), false);
    assert.equal(isValidFavoriteId('does_not_exist'), false);

    const sanitized = sanitizeFavoriteIds([
      'trend',
      'fib_spiral',
      'trend', // duplicate
      'unsupported_table', // stale unsupported id
      'ghost_id', // unknown
      42, // invalid type
      'fixed_range_vp',
    ]);
    assert.deepEqual(sanitized, ['trend', 'fib_spiral', 'fixed_range_vp']);

    const t1 = toggleDrawingFavorite([], 'fib_spiral');
    const t2 = toggleDrawingFavorite(t1, 'table');
    const t3 = toggleDrawingFavorite(t2, 'anchored_vp');
    assert.deepEqual(t3, ['fib_spiral', 'table', 'anchored_vp']);

    const reordered = reorderDrawingFavorites(t3, 2, 0);
    assert.deepEqual(reordered, ['anchored_vp', 'fib_spiral', 'table']);

    saveDrawingFavorites(reordered, store);
    assert.ok(store.raw.has(DRAWING_FAVORITES_KEY));
    assert.deepEqual(loadDrawingFavorites(store), ['anchored_vp', 'fib_spiral', 'table']);

    store.setItem(DRAWING_FAVORITES_KEY, '{bad-json');
    assert.deepEqual(loadDrawingFavorites(store), []);
  });
});

describe('Pure Computations for Newly Implemented Reference Tools', () => {
  it('computes Fib Spiral polar points with aspect-locked growth and optional winding reversal', () => {
    const cw = computeFibSpiralPoints(200, 200, 240, 200, { reverse: false, turns: 2, stepsPerTurn: 24 });
    const ccw = computeFibSpiralPoints(200, 200, 240, 200, { reverse: true, turns: 2, stepsPerTurn: 24 });
    assert.ok(cw.length > 20);
    assert.equal(cw.length, ccw.length);
    const rStart = Math.hypot(cw[0].x - 200, cw[0].y - 200);
    const rEnd = Math.hypot(cw[cw.length - 1].x - 200, cw[cw.length - 1].y - 200);
    assert.ok(rEnd > rStart * 5, 'Golden spiral radius should expand exponentially');
    assert.ok(Math.abs(cw[6].y - 200 - -(ccw[6].y - 200)) < 1e-6, 'Reverse spiral mirrors winding angle');
  });

  it('computes drawing-scoped Fixed Range & Anchored Volume Profile from actual bars', () => {
    const bars = makeBars(24);
    const fixed = computeDrawingVolumeProfile(bars, 4, 10, 16, 0.7);
    assert.ok(fixed);
    assert.equal(fixed.startBar, 4);
    assert.equal(fixed.endBar, 10);
    const expectedVol = bars.slice(4, 11).reduce((s, b) => s + b.v, 0);
    assert.ok(Math.abs(fixed.profile.totalVolume - expectedVol) < 1e-6);
    assert.ok(fixed.profile.val <= fixed.profile.poc && fixed.profile.poc <= fixed.profile.vah);

    const anchored = computeDrawingVolumeProfile(bars, 15, bars.length - 1, 20, 0.7);
    assert.ok(anchored);
    assert.equal(anchored.startBar, 15);
    assert.equal(anchored.endBar, 23);
    assert.ok(anchored.profile.poc > fixed.profile.poc);

    const zeroBars = bars.map((b) => ({ ...b, v: 0 }));
    assert.equal(computeDrawingVolumeProfile(zeroBars, 2, 10), null);
  });

  it('extracts & projects Bar Pattern read-only without mutating source market bars', () => {
    const bars = makeBars(20);
    const snapshotBefore = JSON.stringify(bars);
    const pat = extractBarPatternSnapshot(bars, 3, 7);
    assert.equal(pat.length, 5);
    assert.equal(pat[0].dO, 0);

    const projected = projectPatternBars(pat, 18, 150);
    assert.equal(projected.length, 5);
    assert.equal(projected[0].idx, 18);
    assert.equal(projected[4].idx, 22);
    assert.equal(projected[0].o, 150);
    assert.equal(JSON.stringify(bars), snapshotBefore, 'Source market bars must never be mutated');
  });

  it('generates deterministic Ghost Feed candles isolated from market OHLCV and converging cleanly', () => {
    const a = generateGhostFeedBars(100, 120, 12, 0.015, 777);
    const b = generateGhostFeedBars(100, 120, 12, 0.015, 777);
    const c = generateGhostFeedBars(100, 120, 12, 0.015, 888);
    assert.deepEqual(a, b);
    assert.notDeepEqual(a, c);
    assert.equal(a.length, 12);
    assert.ok(Math.abs(a[a.length - 1].dC - 20) < 1e-6, 'Ghost feed final bar bridges to target price delta');
  });

  it('evaluates Three Drives and Elliott Double/Triple Combo structural ratios', () => {
    const threeDrives = evaluateThreeDrivesRatios([100, 110, 103.82, 113.8, 107.6, 117.4, 111]);
    assert.equal(threeDrives.length, 4);
    assert.equal(threeDrives[0].label, 'A/D1');
    assert.equal(threeDrives[0].valid, true);
    assert.equal(threeDrives[1].label, 'D2/A');
    assert.equal(threeDrives[1].valid, true);

    const triple = evaluateComboRatios([100, 110, 105, 115, 109, 120]);
    assert.deepEqual(
      triple.map((r) => r.label),
      ['X/W', 'Y/W', 'X2/Y', 'Z/Y']
    );
  });

  it('validates Table normalization and Image data URL MIME/size sanitization', () => {
    const tbl = defaultTableData(3, 3);
    assert.equal(tbl.rows.length, 3);
    assert.equal(tbl.rows[0].length, 3);

    const norm = normalizeTableData({ rows: [['A', 'B'], ['1']], widthPx: 50, rowHeightPx: 99 });
    assert.ok(norm);
    assert.equal(norm.rows[1].length, 2);
    assert.equal(norm.widthPx, 120);
    assert.equal(norm.rowHeightPx, 44);

    assert.equal(sanitizeImageDataUrl('data:image/svg+xml;base64,PHN2Zz4='), undefined);
    assert.equal(sanitizeImageDataUrl('javascript:alert(1)'), undefined);
    assert.equal(sanitizeImageDataUrl('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
  });
});

describe('Rendering, Hit-Testing, Handles, Persistence, Undo/Redo & Multi-Chart Isolation', () => {
  it('computes Anchored VWAP strictly from bar data and returns empty when volume is zero', () => {
    const bars = makeBars(5);
    const out = computeAnchoredVwap(bars, 2);
    assert.equal(out.length, 3);
    const zeroVolBars = bars.map((b) => ({ ...b, v: 0 }));
    assert.deepEqual(computeAnchoredVwap(zeroVolBars, 0), []);
  });

  it('renders, hit-tests, and provides editable handles for all 16 newly promoted tools', () => {
    const bars = makeBars(24);
    const patternBars = extractBarPatternSnapshot(bars, 2, 5);
    const ghostBars = generateGhostFeedBars(120, 140, 8, 0.012, 42);
    const tableData = defaultTableData(3, 3);

    const drawings: Array<{ drawing: DrawingObject; testPt: { x: number; y: number }; expectedHandles: number }> = [
      { drawing: { id: 1, tool: 'fib_spiral', i1: 10, p1: 120, i2: 12, p2: 120 }, testPt: pxAt(10, 120), expectedHandles: 2 },
      {
        drawing: { id: 2, tool: 'fib_wedge', i1: 5, p1: 110, i2: 10, p2: 130, points: [{ i: 10, p: 105 }] },
        testPt: pxAt(10, 130),
        expectedHandles: 3,
      },
      {
        drawing: { id: 3, tool: 'pitchfan', i1: 4, p1: 110, i2: 8, p2: 135, points: [{ i: 10, p: 115 }] },
        testPt: pxAt(9, 125),
        expectedHandles: 3,
      },
      {
        drawing: {
          id: 4,
          tool: 'three_drives_pattern',
          i1: 2,
          p1: 105,
          i2: 4,
          p2: 120,
          points: [
            { i: 6, p: 111 },
            { i: 8, p: 126 },
            { i: 10, p: 117 },
            { i: 12, p: 132 },
            { i: 14, p: 122 },
          ],
        },
        testPt: pxAt(2, 105),
        expectedHandles: 7,
      },
      {
        drawing: {
          id: 5,
          tool: 'elliott_double_combo',
          i1: 3,
          p1: 105,
          i2: 6,
          p2: 125,
          points: [
            { i: 9, p: 115 },
            { i: 12, p: 135 },
          ],
        },
        testPt: pxAt(6, 125),
        expectedHandles: 4,
      },
      {
        drawing: {
          id: 6,
          tool: 'elliott_triple_combo',
          i1: 2,
          p1: 105,
          i2: 4,
          p2: 120,
          points: [
            { i: 6, p: 112 },
            { i: 8, p: 128 },
            { i: 10, p: 118 },
            { i: 12, p: 138 },
          ],
        },
        testPt: pxAt(8, 128),
        expectedHandles: 6,
      },
      { drawing: { id: 7, tool: 'cyclic_lines', i1: 4, p1: 120, i2: 8, p2: 120 }, testPt: pxAt(12, 120), expectedHandles: 2 },
      {
        drawing: {
          id: 8,
          tool: 'bar_pattern',
          i1: 2,
          p1: 104,
          i2: 5,
          p2: 110,
          points: [{ i: 15, p: 125 }],
          patternBars,
        },
        testPt: pxAt(15, 125),
        expectedHandles: 3,
      },
      {
        drawing: {
          id: 9,
          tool: 'ghost_feed',
          i1: 12,
          p1: 120,
          i2: 20,
          p2: 140,
          ghostBars,
          ghostConfig: { count: 8, volatility: 0.012, seed: 42 },
        },
        testPt: pxAt(16, 130),
        expectedHandles: 2,
      },
      {
        drawing: { id: 10, tool: 'sector', i1: 10, p1: 120, i2: 14, p2: 120, points: [{ i: 12, p: 138 }] },
        testPt: pxAt(12, 120),
        expectedHandles: 3,
      },
      { drawing: { id: 11, tool: 'fixed_range_vp', i1: 4, p1: 110, i2: 12, p2: 130, vpRows: 16 }, testPt: pxAt(6, 118), expectedHandles: 2 },
      { drawing: { id: 12, tool: 'anchored_vp', i1: 10, p1: 120, i2: 10, p2: 120, vpRows: 16 }, testPt: pxAt(12, 135), expectedHandles: 1 },
      { drawing: { id: 13, tool: 'table', i1: 6, p1: 130, i2: 6, p2: 130, tableData }, testPt: { x: pxAt(6, 130).x + 25, y: pxAt(6, 130).y + 15 }, expectedHandles: 1 },
      { drawing: { id: 14, tool: 'signpost', i1: 8, p1: 125, i2: 8, p2: 125, text: 'FOMC' }, testPt: { x: pxAt(8, 125).x + 12, y: pxAt(8, 125).y - 20 }, expectedHandles: 1 },
      { drawing: { id: 15, tool: 'flag_mark', i1: 9, p1: 125, i2: 9, p2: 125, text: 'Entry' }, testPt: { x: pxAt(9, 125).x + 12, y: pxAt(9, 125).y - 22 }, expectedHandles: 1 },
      {
        drawing: {
          id: 16,
          tool: 'image',
          i1: 4,
          p1: 135,
          i2: 10,
          p2: 115,
          imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
          imageOpacity: 0.8,
        },
        testPt: pxAt(7, 125),
        expectedHandles: 2,
      },
    ];

    const { ctx, calls } = makeMockCanvasCtx();
    renderAllDrawings({
      ctx,
      drawings: drawings.map((x) => x.drawing),
      tempDraw: null,
      bars,
      geom: TEST_GEOM,
      symbol: 'BTCUSDT',
      timeframe: '1h',
      selectedIds: [13, 16],
    });
    assert.ok(calls.length > 25, 'Canvas 2D renderer should emit stroke/fill/text calls for all new tools');

    for (const item of drawings) {
      const handles = getEditableHandles(item.drawing, bars, TEST_GEOM);
      assert.equal(handles.length, item.expectedHandles, `Handle count mismatch for ${item.drawing.tool}`);
      const hit = hitTestDrawing(item.testPt.x, item.testPt.y, item.drawing, bars, TEST_GEOM);
      assert.equal(hit, true, `Expected hitTestDrawing=true for ${item.drawing.tool}`);
    }

    const sectorEntry = drawings.find((d) => d.drawing.tool === 'sector');
    assert.ok(sectorEntry, 'Sector drawing fixture should exist');
    const sectorDrawing = sectorEntry.drawing;
    const sectorCenter = pxAt(10, 120);
    // Point strictly inside wedge interior (mid-radius, mid-angle away from radial edges)
    assert.equal(
      hitTestDrawing(sectorCenter.x + 36, sectorCenter.y - 18, sectorDrawing, bars, TEST_GEOM),
      true,
      'Interior of circular sector wedge should be selectable'
    );
    // Point on opposite side outside sector sweep angle
    assert.equal(
      hitTestDrawing(sectorCenter.x - 45, sectorCenter.y + 30, sectorDrawing, bars, TEST_GEOM),
      false,
      'Coordinates outside sector wedge sweep angle must not hit'
    );
  });

  it('round-trips all new fields through serialize/deserialize, supports undo/redo, and isolates multi-chart state', () => {
    const bars = makeBars(15);
    const patternBars = extractBarPatternSnapshot(bars, 2, 5);
    const ghostBars = generateGhostFeedBars(100, 120, 10, 0.012, 99);
    const tableData = defaultTableData(2, 2);
    tableData.rows[1][1] = 'Edited';

    const makeBaseChart = (id: string, symbol: string, drawings: DrawingObject[]): ChartConfig => ({
      id,
      symbol,
      marketType: 'spot',
      tf: '1h',
      type: 'candle',
      logScale: false,
      autoScale: true,
      viewCount: 120,
      offset: 0,
      compareSym: null,
      tempDraw: null,
      hoverBarIdx: null,
      indicators: [],
      drawings,
      drawingGroups: [],
    });

    const c1 = makeBaseChart('c1', 'BTCUSDT', [
      { id: 201, tool: 'fib_spiral', i1: 1, p1: 100, i2: 4, p2: 115, spiralReverse: true },
      { id: 202, tool: 'bar_pattern', i1: 2, p1: 104, i2: 5, p2: 110, points: [{ i: 12, p: 130 }], patternBars },
      { id: 203, tool: 'ghost_feed', i1: 8, p1: 100, i2: 18, p2: 120, ghostBars, ghostConfig: { count: 10, volatility: 0.012, seed: 99 } },
      { id: 204, tool: 'fixed_range_vp', i1: 3, p1: 100, i2: 10, p2: 125, vpRows: 32, vpValueAreaPct: 0.8 },
      { id: 205, tool: 'table', i1: 5, p1: 120, i2: 5, p2: 120, tableData },
      { id: 206, tool: 'image', i1: 1, p1: 130, i2: 6, p2: 110, imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=', imageOpacity: 0.6 },
      { id: 207, tool: 'image', i1: 1, p1: 130, i2: 6, p2: 110, imageDataUrl: 'data:image/svg+xml;base64,bad' },
    ]);
    const c2 = makeBaseChart('c2', 'ETHUSDT', [
      { id: 901, tool: 'trend', i1: 1, p1: 2000, i2: 5, p2: 2100 },
    ]);

    const restored1 = deserializeChartConfig(serializeChartConfig(c1));
    const restored2 = deserializeChartConfig(serializeChartConfig(c2));

    assert.equal(restored1.drawings.length, 7);
    assert.equal(restored1.drawings[0].spiralReverse, true);
    assert.equal(restored1.drawings[1].patternBars?.length, 4);
    assert.equal(restored1.drawings[2].ghostBars?.length, 10);
    assert.equal(restored1.drawings[2].ghostConfig?.seed, 99);
    assert.equal(restored1.drawings[3].vpRows, 32);
    assert.equal(restored1.drawings[4].tableData?.rows[1][1], 'Edited');
    assert.equal(restored1.drawings[5].imageDataUrl, 'data:image/png;base64,iVBORw0KGgo=');
    assert.equal(restored1.drawings[6].imageDataUrl, undefined, 'Invalid SVG data URL must be stripped on sanitize');

    // Undo / redo & multi-chart isolation
    const hist = new ChartHistoryManager();
    hist.pushBeforeChange('c1', restored1.drawings, [], 'Edit Table');
    const modified1 = restored1.drawings.filter((d) => d.id !== 205);
    assert.equal(modified1.length, 6);
    assert.equal(restored2.drawings.length, 1, 'Secondary chart remains strictly isolated');

    const undone1 = hist.undo('c1', modified1, []);
    assert.ok(undone1);
    assert.equal(undone1.drawings.length, 7);
    assert.equal(hist.undo('c2', restored2.drawings, []), null, 'c2 undo stack remains independent');

    const redone1 = hist.redo('c1', undone1.drawings, undone1.groups);
    assert.ok(redone1);
    assert.equal(redone1.drawings.length, 6);
  });
});
