import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  DEFAULT_FIB_RETRACEMENT_LEVELS,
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
import { deserializeChartConfig, serializeChartConfig } from '../src/engine/storage';
import type { Bar, ChartConfig, ChartGeometry, DrawingObject } from '../src/types/mevo';

function makeMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    raw: map,
  };
}

function makeBars(count = 20): Bar[] {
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
  endIdx: 20,
  sliceLen: 20,
  pMin: 90,
  pMax: 160,
  yToPx: (p: number) => 400 - ((p - 90) / (160 - 90)) * 400,
  pxToY: (y: number) => 90 + ((400 - y) / 400) * (160 - 90),
  idxToX: (idx: number) => idx * 20 + 10,
  xToIdx: (x: number) => (x - 10) / 20,
  barStepMs: 3_600_000,
};

function pxAt(idx: number, price: number): { x: number; y: number } {
  return { x: TEST_GEOM.idxToX!(idx), y: TEST_GEOM.yToPx(price) };
}

describe('Centralized Drawing Toolbox Registry', () => {
  it('maintains unique canonical IDs and exact catalog counts across all sections', () => {
    assert.equal(TOOLBOX_CATEGORIES.length, 9);
    assert.equal(DRAWING_TOOL_CATALOG.length, 66);
    assert.equal(DRAWING_TOOL_CATALOG.filter((t) => !t.isNew).length, 40);
    assert.equal(DRAWING_TOOL_CATALOG.filter((t) => t.isNew).length, 26);
    assert.equal(TOOLBOX_GENERAL_ACTIONS.length, 7);
    assert.equal(TOOLBOX_UNSUPPORTED_ENTRIES.length, 16);
    assert.equal(DRAWING_TOOLBOX_ENTRIES.length, 66 + 7 + 16);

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
      if (entry.kind === 'unsupported') {
        assert.ok(
          entry.unsupportedReason && entry.unsupportedReason.trim().length > 0,
          `Unsupported entry ${entry.id} must disclose unsupportedReason`
        );
        assert.equal(entry.toolId, undefined, `Unsupported entry ${entry.id} must not expose toolId`);
      }
      if (entry.kind === 'draw') {
        assert.equal(entry.toolId, entry.id);
        assert.ok(TOOL_META_MAP[entry.toolId!], `Missing TOOL_META_MAP entry for ${entry.id}`);
      }
      assert.equal(TOOLBOX_ENTRY_MAP[entry.id], entry);
    }

    // Visuals category is honestly empty until real standalone visual overlays exist
    assert.equal(getEntriesForToolboxCategory('visuals').length, 0);
  });

  it('searches across tool names, aliases, descriptions, and categories', () => {
    const byAlias = searchToolboxEntries('avwap').map((e) => e.id);
    assert.ok(byAlias.includes('anchored_vwap'), 'Expected alias "avwap" to match anchored_vwap');

    const byAbcd = searchToolboxEntries('ab=cd').map((e) => e.id);
    assert.ok(byAbcd.includes('abcd_pattern'), 'Expected alias "ab=cd" to match abcd_pattern');

    const byHarmonic = searchToolboxEntries('harmonic').map((e) => e.id);
    assert.ok(byHarmonic.includes('xabcd_pattern'), 'Expected "harmonic" to match xabcd_pattern');
    assert.ok(byHarmonic.includes('cypher_pattern'), 'Expected "harmonic" to match cypher_pattern');

    const byRuler = searchToolboxEntries('ruler').map((e) => e.id);
    assert.ok(byRuler.includes('measure'), 'Expected alias "ruler" to match measure');

    const byErase = searchToolboxEntries('erase').map((e) => e.id);
    assert.ok(byErase.includes('eraser'), 'Expected "erase" to match eraser');

    const byCategory = searchToolboxEntries('patterns');
    assert.ok(byCategory.some((e) => e.id === 'head_shoulders'));
    assert.ok(byCategory.some((e) => e.id === 'elliott_impulse'));

    const scoped = searchToolboxEntries('line', 'trend');
    assert.ok(scoped.length > 0);
    assert.ok(scoped.every((e) => e.toolboxCategory === 'trend'));

    const unsupportedSearch = searchToolboxEntries('spiral');
    assert.ok(unsupportedSearch.some((e) => e.id === 'unsupported_fib_spiral' && e.kind === 'unsupported'));
  });

  it('uses centralized DrawingToolbox from LeftRail without legacy duplicate flyouts', () => {
    const leftRailSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/LeftRail.tsx'), 'utf8');
    assert.ok(leftRailSrc.includes('<DrawingToolbox'), 'LeftRail must mount DrawingToolbox');
    assert.ok(!leftRailSrc.includes("id: 'lines'"), 'Legacy lines flyout should be removed');
    assert.ok(!leftRailSrc.includes("id: 'fib'"), 'Legacy fib flyout should be removed');
    assert.ok(!leftRailSrc.includes("id: 'analysis'"), 'Legacy analysis flyout should be removed');
  });
});

describe('Drawing Favorites Persistence Store', () => {
  it('sanitizes, deduplicates, rejects unsupported/unknown IDs, toggles, reorders, and persists', () => {
    const store = makeMemoryStorage();

    assert.equal(isValidFavoriteId('trend'), true);
    assert.equal(isValidFavoriteId('anchored_vwap'), true);
    assert.equal(isValidFavoriteId('action_keep_drawing'), true);
    assert.equal(isValidFavoriteId('unsupported_fib_spiral'), false);
    assert.equal(isValidFavoriteId('does_not_exist'), false);

    const sanitized = sanitizeFavoriteIds([
      'trend',
      'xabcd_pattern',
      'trend', // duplicate
      'unsupported_table', // unsupported
      'ghost_id', // unknown
      42, // invalid type
      'highlighter',
    ]);
    assert.deepEqual(sanitized, ['trend', 'xabcd_pattern', 'highlighter']);

    const toggledOn = toggleDrawingFavorite([], 'anchored_vwap');
    assert.deepEqual(toggledOn, ['anchored_vwap']);
    const toggledIgnored = toggleDrawingFavorite(toggledOn, 'unsupported_fib_wedge');
    assert.deepEqual(toggledIgnored, ['anchored_vwap']);
    const toggledTwo = toggleDrawingFavorite(toggledOn, 'fib_channel');
    const toggledThree = toggleDrawingFavorite(toggledTwo, 'eraser');
    assert.deepEqual(toggledThree, ['anchored_vwap', 'fib_channel', 'eraser']);

    const reordered = reorderDrawingFavorites(toggledThree, 2, 0);
    assert.deepEqual(reordered, ['eraser', 'anchored_vwap', 'fib_channel']);

    const removed = toggleDrawingFavorite(reordered, 'anchored_vwap');
    assert.deepEqual(removed, ['eraser', 'fib_channel']);

    saveDrawingFavorites(removed, store);
    assert.ok(store.raw.has(DRAWING_FAVORITES_KEY));
    assert.deepEqual(loadDrawingFavorites(store), ['eraser', 'fib_channel']);

    // Corrupt JSON handled safely
    store.setItem(DRAWING_FAVORITES_KEY, '{bad-json');
    assert.deepEqual(loadDrawingFavorites(store), []);
  });
});

describe('New Drawing Tools Geometry, Anchored VWAP, Persistence & Undo', () => {
  it('computes Anchored VWAP strictly from bar data and returns empty when volume is zero', () => {
    const bars = makeBars(5);
    const out = computeAnchoredVwap(bars, 2);
    assert.equal(out.length, 3);

    const tp2 = (bars[2].h + bars[2].l + bars[2].c) / 3;
    const tp3 = (bars[3].h + bars[3].l + bars[3].c) / 3;
    const expected3 = (tp2 * bars[2].v + tp3 * bars[3].v) / (bars[2].v + bars[3].v);
    assert.equal(out[0].idx, 2);
    assert.ok(Math.abs(out[0].vwap - tp2) < 1e-9);
    assert.equal(out[1].idx, 3);
    assert.ok(Math.abs(out[1].vwap - expected3) < 1e-9);

    const zeroVolBars = bars.map((b) => ({ ...b, v: 0 }));
    assert.deepEqual(computeAnchoredVwap(zeroVolBars, 0), []);
  });

  it('hit-tests and exposes editable handles for newly implemented drawing tools', () => {
    const bars = makeBars(20);

    const crossline: DrawingObject = { id: 1, tool: 'crossline', i1: 5, p1: 120, i2: 5, p2: 120 };
    const cp = pxAt(5, 120);
    assert.equal(hitTestDrawing(cp.x, cp.y, crossline, bars, TEST_GEOM), true);
    assert.equal(hitTestDrawing(cp.x + 120, cp.y, crossline, bars, TEST_GEOM), true);
    assert.equal(hitTestDrawing(cp.x, cp.y - 80, crossline, bars, TEST_GEOM), true);
    assert.equal(hitTestDrawing(cp.x + 120, cp.y - 80, crossline, bars, TEST_GEOM), false);

    const circle: DrawingObject = { id: 2, tool: 'circle', i1: 8, p1: 125, i2: 11, p2: 125 };
    const cEdge = pxAt(11, 125);
    assert.equal(hitTestDrawing(cEdge.x, cEdge.y, circle, bars, TEST_GEOM), true);

    const fibCircles: DrawingObject = { id: 3, tool: 'fib_circles', i1: 8, p1: 125, i2: 10, p2: 125 };
    const fcEdge = pxAt(10, 125);
    assert.equal(hitTestDrawing(fcEdge.x, fcEdge.y, fibCircles, bars, TEST_GEOM), true);

    const xabcd: DrawingObject = {
      id: 4,
      tool: 'xabcd_pattern',
      i1: 2,
      p1: 105,
      i2: 4,
      p2: 130,
      points: [
        { i: 6, p: 112 },
        { i: 8, p: 126 },
        { i: 10, p: 108 },
      ],
    };
    assert.equal(getEditableHandles(xabcd, bars, TEST_GEOM).length, 5);
    const xbMid = { x: (pxAt(2, 105).x + pxAt(4, 130).x) / 2, y: (pxAt(2, 105).y + pxAt(4, 130).y) / 2 };
    assert.equal(hitTestDrawing(xbMid.x, xbMid.y, xabcd, bars, TEST_GEOM), true);

    const avwap: DrawingObject = { id: 5, tool: 'anchored_vwap', i1: 2, p1: 104, i2: 2, p2: 104 };
    const avwapPts = computeAnchoredVwap(bars, 2);
    const midVwap = avwapPts[Math.floor(avwapPts.length / 2)];
    const avPx = pxAt(midVwap.idx, midVwap.vwap);
    assert.equal(hitTestDrawing(avPx.x, avPx.y, avwap, bars, TEST_GEOM), true);

    const highlighter: DrawingObject = {
      id: 6,
      tool: 'highlighter',
      i1: 3,
      p1: 115,
      i2: 7,
      p2: 115,
      lineWidth: 14,
      points: [
        { i: 3, p: 115 },
        { i: 5, p: 115 },
        { i: 7, p: 115 },
      ],
    };
    const hlPt = pxAt(5, 115);
    assert.equal(hitTestDrawing(hlPt.x, hlPt.y + 4, highlighter, bars, TEST_GEOM), true);

    const pin: DrawingObject = { id: 7, tool: 'pin', i1: 6, p1: 130, i2: 6, p2: 130, text: 'Level' };
    const pinPt = pxAt(6, 130);
    assert.equal(hitTestDrawing(pinPt.x, pinPt.y, pin, bars, TEST_GEOM), true);

    const comment: DrawingObject = { id: 8, tool: 'comment', i1: 9, p1: 120, i2: 9, p2: 120, text: 'Note' };
    const comPt = pxAt(9, 120);
    assert.equal(hitTestDrawing(comPt.x, comPt.y, comment, bars, TEST_GEOM), true);

    const forecast: DrawingObject = { id: 9, tool: 'position_forecast', i1: 4, p1: 110, i2: 12, p2: 140 };
    const fMid = { x: (pxAt(4, 110).x + pxAt(12, 140).x) / 2, y: (pxAt(4, 110).y + pxAt(12, 140).y) / 2 };
    assert.equal(hitTestDrawing(fMid.x, fMid.y, forecast, bars, TEST_GEOM), true);
  });

  it('round-trips new drawing tools through serialize/deserialize and preserves undo/redo on erase', () => {
    const chart: ChartConfig = {
      id: 'c1',
      symbol: 'BTCUSDT',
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
      drawings: [
        {
          id: 101,
          tool: 'highlighter',
          i1: 1,
          p1: 100,
          i2: 4,
          p2: 110,
          lineWidth: 14,
          fillOpacity: 0.28,
          points: [
            { i: 1, p: 100 },
            { i: 4, p: 110 },
          ],
        },
        {
          id: 102,
          tool: 'xabcd_pattern',
          i1: 1,
          p1: 100,
          i2: 3,
          p2: 130,
          points: [
            { i: 5, p: 112 },
            { i: 7, p: 125 },
            { i: 9, p: 108 },
          ],
        },
        {
          id: 103,
          tool: 'head_shoulders',
          i1: 1,
          p1: 100,
          i2: 2,
          p2: 120,
          points: [
            { i: 3, p: 105 },
            { i: 4, p: 135 },
            { i: 5, p: 105 },
            { i: 6, p: 120 },
            { i: 7, p: 100 },
          ],
        },
        {
          id: 104,
          tool: 'fib_channel',
          i1: 2,
          p1: 100,
          i2: 8,
          p2: 120,
          points: [{ i: 2, p: 110 }],
          fibLevels: DEFAULT_FIB_RETRACEMENT_LEVELS.map((l) => ({ ...l })),
        },
        {
          id: 105,
          tool: 'anchored_vwap',
          i1: 2,
          p1: 104,
          i2: 2,
          p2: 104,
        },
      ],
      drawingGroups: [],
    };

    const serialized = serializeChartConfig(chart);
    const restored = deserializeChartConfig(serialized);
    const ds = restored.drawings;
    assert.equal(ds.length, 5);
    assert.equal(ds[0].tool, 'highlighter');
    assert.equal(ds[0].lineWidth, 14);
    assert.equal(ds[1].tool, 'xabcd_pattern');
    assert.equal(ds[1].points?.length, 3);
    assert.equal(ds[2].tool, 'head_shoulders');
    assert.equal(ds[2].points?.length, 5);
    assert.equal(ds[3].tool, 'fib_channel');
    assert.equal(ds[3].fibLevels?.length, DEFAULT_FIB_RETRACEMENT_LEVELS.length);
    assert.equal(ds[4].tool, 'anchored_vwap');

    // Undo / redo for eraser deletion
    const hist = new ChartHistoryManager();
    hist.pushBeforeChange('c1', ds, [], 'Erase');
    const afterErase = ds.filter((d) => d.id !== 102);
    assert.equal(afterErase.length, 4);

    const undone = hist.undo('c1', afterErase, []);
    assert.ok(undone);
    assert.equal(undone.drawings.length, 5);
    assert.ok(undone.drawings.some((d) => d.id === 102));

    const redone = hist.redo('c1', undone.drawings, undone.groups);
    assert.ok(redone);
    assert.equal(redone.drawings.length, 4);
    assert.ok(!redone.drawings.some((d) => d.id === 102));
  });
});
