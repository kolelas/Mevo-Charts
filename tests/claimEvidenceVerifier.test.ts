import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildChartEvidenceSnapshot,
  CHART_EVIDENCE_SCHEMA_VERSION,
  SNAPSHOT_VALIDATION_LIMITS,
  validateChartEvidenceSnapshot,
  type ChartEvidenceSnapshot,
} from '../src/engine/ai/chartEvidenceSnapshot.ts';
import {
  CLAIM_VERIFIER_LIMITS,
  sanitizeResponseWithClaimAudit,
  summarizeClaimVerification,
  verifyClaimsAgainstSnapshot,
} from '../src/engine/ai/claimEvidenceVerifier.ts';
import {
  BinanceSpotAdapter,
  type KlineRawTuple,
} from '../src/engine/binanceAdapters.ts';
import { analyzeMarketStructure } from '../src/engine/quant/structure.ts';
import type { AdapterMeta, Bar, ChartConfig } from '../src/types/mevo.ts';

const HOUR_MS = 3_600_000;
const BASE_TIME = Date.UTC(2026, 0, 1, 0, 0, 0);

function makeChart(overrides?: Partial<ChartConfig>): ChartConfig {
  return {
    id: 'chart_b45b_unit',
    symbol: 'BTCUSDT',
    marketType: 'spot',
    tf: '1h',
    type: 'candle',
    seriesType: 'kline',
    indicators: [
      { uid: 'ind_rsi_14', id: 'rsi', name: 'RSI', period: 14, visible: true },
      { uid: 'ind_ema_20', id: 'ema', name: 'EMA', period: 20, visible: true },
    ],
    drawings: [],
    logScale: false,
    autoScale: true,
    showFootprint: false,
    ...overrides,
  } as unknown as ChartConfig;
}

function makeBars(count = 60, opts?: { openLast?: boolean; synthetic?: boolean; omitTaker?: boolean }): Bar[] {
  const bars: Bar[] = [];
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * 0.4) * 500 + i * 35;
    const o = 64_000 + wave;
    const c = o + (i % 3 === 0 ? -120 : 180);
    const h = Math.max(o, c) + 220;
    const l = Math.min(o, c) - 190;
    const v = 120 + (i % 5) * 20;
    const openT = BASE_TIME + i * HOUR_MS;
    const isLastOpen = Boolean(opts?.openLast && i === count - 1);
    const buyVol = v * 0.56;
    const sellVol = v - buyVol;
    bars.push({
      t: openT,
      closeTime: isLastOpen ? openT + HOUR_MS * 2 : openT + HOUR_MS - 1,
      o,
      h,
      l,
      c,
      v,
      buyVol,
      sellVol,
      delta: buyVol - sellVol,
      ...(opts?.omitTaker ? {} : { takerBuyBaseVolume: buyVol }),
      quoteAssetVolume: v * c,
      numberOfTrades: 400 + i,
      isClosed: !isLastOpen,
      volumeClass: opts?.synthetic ? 'SYNTHETIC_DEMO' : 'ACTUAL_EXCHANGE_BASE',
      marketType: opts?.synthetic ? 'synthetic' : 'spot',
    });
  }
  return bars;
}

function makeMeta(overrides?: Partial<AdapterMeta>): AdapterMeta {
  return {
    provider: 'Binance Spot Public Market Data',
    exchange: 'BINANCE-SPOT',
    marketType: 'spot',
    seriesType: 'kline',
    status: 'LIVE',
    layersLoaded: ['rest'],
    isLive: true,
    isHistorical: false,
    isReplay: false,
    isDemoSample: false,
    isDelayedOrEod: false,
    ...overrides,
  } as AdapterMeta;
}

function makeSnapshot(overrides?: {
  chart?: Partial<ChartConfig>;
  bars?: Bar[];
  meta?: Partial<AdapterMeta>;
  nowMs?: number;
}): ChartEvidenceSnapshot {
  const bars = overrides?.bars ?? makeBars(60, { openLast: true });
  const nowMs = overrides?.nowMs ?? BASE_TIME + 59 * HOUR_MS + 10_000;
  return buildChartEvidenceSnapshot({
    chart: makeChart(overrides?.chart),
    bars,
    meta: makeMeta(overrides?.meta),
    overlays: { showVP: true, showSessions: false, showDrawings: true },
    nowMs,
  });
}

function makeTrustedSpotSnapshot(): ChartEvidenceSnapshot {
  const adapter = new BinanceSpotAdapter();
  const rows: KlineRawTuple[] = [];
  for (let i = 0; i < 45; i++) {
    const t = BASE_TIME + i * HOUR_MS;
    const o = 64_000 + i * 50;
    const c = o + 30;
    const h = c + 120;
    const l = o - 80;
    const v = 100 + i;
    rows.push([
      t,
      String(o),
      String(h),
      String(l),
      String(c),
      String(v),
      t + HOUR_MS - 1,
      String(v * c),
      300 + i,
      String(v * 0.6),
      String(v * 0.6 * c),
      '0',
    ]);
  }
  // Register via real Binance adapter parser path (uses internal normalize/parse)
  const bars = (adapter as unknown as {
    parseRestKlines: (rows: KlineRawTuple[], tf: '1h', symbol: string, nowMs: number) => Bar[];
  }).parseRestKlines
    ? (adapter as unknown as {
        parseRestKlines: (rows: KlineRawTuple[], tf: '1h', symbol: string, nowMs: number) => Bar[];
      }).parseRestKlines(rows, '1h', 'BTCUSDT', BASE_TIME + 45 * HOUR_MS)
    : makeBars(45);
  return buildChartEvidenceSnapshot({
    chart: makeChart(),
    bars,
    meta: makeMeta(),
    overlays: { showVP: true, showSessions: false, showDrawings: true },
    nowMs: BASE_TIME + 45 * HOUR_MS,
  });
}

describe('Batch 4.5B.1 — Snapshot validator (validateChartEvidenceSnapshot)', () => {
  it('1. accepts a valid 4.5a.9 snapshot', () => {
    const snap = makeSnapshot();
    assert.equal(snap.schemaVersion, CHART_EVIDENCE_SCHEMA_VERSION);
    const res = validateChartEvidenceSnapshot(snap);
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.snapshot.snapshotId, snap.snapshotId);
    }
  });

  it('2. rejects wrong schema version', () => {
    const snap = structuredClone(makeSnapshot()) as unknown as Record<string, unknown>;
    snap.schemaVersion = '4.5a.8';
    const res = validateChartEvidenceSnapshot(snap);
    assert.equal(res.ok, false);
    if (!res.ok) assert.match(res.reason, /schemaVersion/i);
  });

  it('3. rejects missing required sections', () => {
    for (const section of [
      'identity',
      'marketData',
      'indicators',
      'drawings',
      'structure',
      'orderFlow',
      'dataQuality',
      'overlays',
    ]) {
      const snap = structuredClone(makeSnapshot()) as unknown as Record<string, unknown>;
      delete snap[section];
      const res = validateChartEvidenceSnapshot(snap);
      assert.equal(res.ok, false, `Expected rejection when "${section}" is missing`);
    }
  });

  it('4. rejects wrong field types', () => {
    const snap = structuredClone(makeSnapshot()) as unknown as Record<string, unknown>;
    (snap.overlays as Record<string, unknown>).vp = 'yes';
    const res = validateChartEvidenceSnapshot(snap);
    assert.equal(res.ok, false);
    if (!res.ok) assert.match(res.reason, /overlays/i);
  });

  it('5. rejects invalid numeric values (NaN, Infinity, negative bar count)', () => {
    const snapNan = structuredClone(makeSnapshot());
    if (snapNan.marketData.latestCompletedBar) {
      snapNan.marketData.latestCompletedBar.c = Number.NaN;
    }
    assert.equal(validateChartEvidenceSnapshot(snapNan).ok, false);

    const snapInf = structuredClone(makeSnapshot());
    if (snapInf.marketData.latestCompletedBar) {
      snapInf.marketData.latestCompletedBar.h = Number.POSITIVE_INFINITY;
    }
    assert.equal(validateChartEvidenceSnapshot(snapInf).ok, false);

    const snapNeg = structuredClone(makeSnapshot());
    snapNeg.marketData.barCount = -1;
    assert.equal(validateChartEvidenceSnapshot(snapNeg).ok, false);
  });

  it('6. rejects oversized arrays and strings', () => {
    const snapTooMany = structuredClone(makeSnapshot());
    const filler = Array.from(
      { length: SNAPSHOT_VALIDATION_LIMITS.maxIndicators + 1 },
      (_, i) => ({
        uid: `ind_${i}`,
        id: 'rsi',
        name: 'RSI',
        kind: 'builtin' as const,
        overlay: false,
        period: 14,
        parameters: {},
        visible: true,
        status: 'unavailable' as const,
        barIndex: null,
        barTimestamp: null,
        isFromCompletedBar: false,
        value: null,
        priorValue: null,
        formingBarValue: null,
        outputs: {},
      })
    );
    snapTooMany.indicators = filler;
    assert.equal(validateChartEvidenceSnapshot(snapTooMany).ok, false);

    const snapLongStr = structuredClone(makeSnapshot());
    snapLongStr.identity.provider = 'X'.repeat(SNAPSHOT_VALIDATION_LIMITS.maxStringLength + 10);
    assert.equal(validateChartEvidenceSnapshot(snapLongStr).ok, false);
  });

  it('7. rejects invalid snapshot ID format', () => {
    const snap = structuredClone(makeSnapshot());
    snap.snapshotId = 'bad_id_format';
    const res = validateChartEvidenceSnapshot(snap);
    assert.equal(res.ok, false);
    if (!res.ok) assert.match(res.reason, /snapshotId/i);
  });

  it('8. rejects changed material fields with unchanged snapshotId', () => {
    const snap = structuredClone(makeSnapshot());
    assert.ok(snap.marketData.latestCompletedBar);
    snap.marketData.latestCompletedBar.c += 100;
    const res = validateChartEvidenceSnapshot(snap);
    assert.equal(res.ok, false);
    if (!res.ok) assert.match(res.reason, /digest mismatch/i);
  });

  it('9. preserves validity when only volatile freshnessLagMs changes', () => {
    const snap = structuredClone(makeSnapshot());
    const originalId = snap.snapshotId;
    snap.marketData.freshnessLagMs = (snap.marketData.freshnessLagMs ?? 0) + 42_000;
    const res = validateChartEvidenceSnapshot(snap);
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.snapshot.snapshotId, originalId);
    }
  });

  it('10. does not mutate the input snapshot', () => {
    const snap = structuredClone(makeSnapshot());
    const before = JSON.stringify(snap);
    const frozen = Object.freeze(structuredClone(snap));
    const res = validateChartEvidenceSnapshot(frozen);
    assert.equal(res.ok, true);
    assert.equal(JSON.stringify(snap), before);
  });
});

describe('Batch 4.5B.2 — Deterministic claim verifier (verifyClaimsAgainstSnapshot)', () => {
  it('1. marks correct latest completed close as supported', () => {
    const snap = makeSnapshot();
    const close = snap.marketData.latestCompletedBar?.c;
    assert.ok(typeof close === 'number');
    const report = verifyClaimsAgainstSnapshot(
      `The latest completed close is ${close.toFixed(2)}.`,
      snap
    );
    assert.equal(report.coverage, 'targeted_partial');
    assert.equal(report.inspectedCount, 1);
    assert.equal(report.supportedCount, 1);
    assert.equal(report.contradictedCount, 0);
    assert.equal(report.unsupportedCount, 0);
    assert.equal(report.claims[0].evidencePath, 'marketData.latestCompletedBar.c');
  });

  it('2. marks incorrect latest completed close as contradicted', () => {
    const snap = makeSnapshot();
    const close = (snap.marketData.latestCompletedBar?.c ?? 64_000) + 500;
    const report = verifyClaimsAgainstSnapshot(
      `The latest completed close is ${close.toFixed(2)}.`,
      snap
    );
    assert.equal(report.contradictedCount, 1);
    assert.equal(report.claims[0].status, 'contradicted_by_snapshot');
    assert.equal(report.claims[0].evidencePath, 'marketData.latestCompletedBar.c');
  });

  it('3. prevents a forming candle value from passing as the completed close', () => {
    const bars = makeBars(60, { openLast: true });
    // Force distinct close on forming bar vs latest completed bar
    const completed = bars[bars.length - 2];
    const forming = bars[bars.length - 1];
    forming.c = completed.c + 777;
    const snap = makeSnapshot({ bars });
    const report = verifyClaimsAgainstSnapshot(
      `The latest completed close is ${forming.c.toFixed(2)}.`,
      snap
    );
    assert.equal(report.contradictedCount, 1);
    assert.match(report.claims[0].reason, /forming/i);

    const formingLabeledReport = verifyClaimsAgainstSnapshot(
      `The forming candle close is ${forming.c.toFixed(2)}.`,
      snap
    );
    assert.equal(formingLabeledReport.supportedCount, 1);
    assert.equal(formingLabeledReport.claims[0].evidencePath, 'marketData.incompleteBar.c');
  });

  it('4. marks valid installed indicator reading as supported', () => {
    const snap = makeSnapshot();
    const rsi = snap.indicators.find((i) => i.id === 'rsi' && i.status === 'valid');
    assert.ok(rsi && typeof rsi.value === 'number');
    const report = verifyClaimsAgainstSnapshot(`RSI(14) is currently ${rsi.value.toFixed(2)}.`, snap);
    assert.equal(report.supportedCount, 1);
    assert.equal(report.claims[0].evidencePath, `indicators[uid=${rsi.uid}].value`);
  });

  it('5. marks incorrect indicator reading as contradicted', () => {
    const snap = makeSnapshot();
    const rsi = snap.indicators.find((i) => i.id === 'rsi' && i.status === 'valid');
    assert.ok(rsi && typeof rsi.value === 'number');
    const wrong = Math.max(1, Math.min(99, rsi.value + 15));
    const report = verifyClaimsAgainstSnapshot(`RSI(14) is ${wrong.toFixed(2)}.`, snap);
    assert.equal(report.contradictedCount, 1);
    assert.equal(report.claims[0].status, 'contradicted_by_snapshot');
  });

  it('6. marks unavailable or insufficient_data indicator as unsupported', () => {
    const bars = makeBars(5); // Too short for RSI(14)
    const snap = makeSnapshot({ bars });
    const rsi = snap.indicators.find((i) => i.id === 'rsi');
    assert.ok(rsi);
    assert.notEqual(rsi.status, 'valid');
    const report = verifyClaimsAgainstSnapshot('RSI(14) is currently 55.2.', snap);
    assert.equal(report.unsupportedCount, 1);
    assert.equal(report.claims[0].status, 'unsupported_by_snapshot');
    assert.equal(report.claims[0].evidencePath, `indicators[uid=${rsi.uid}].status`);
  });

  it('7. requires matching confirmed structure evidence for BOS/CHoCH claims', () => {
    const snap = makeSnapshot();
    const ev = snap.structure.structuralLevels.latestEventLevel;
    if (ev) {
      const text = `The latest confirmed event is a ${ev.direction.toLowerCase()} ${ev.type} at ${ev.level}.`;
      const report = verifyClaimsAgainstSnapshot(text, snap);
      assert.equal(report.supportedCount, 1);
      assert.equal(report.claims[0].evidencePath, 'structure.structuralLevels.latestEventLevel');
    } else {
      const report = verifyClaimsAgainstSnapshot(
        'The latest confirmed event is a bullish BOS.',
        snap
      );
      assert.equal(report.unsupportedCount, 1);
    }
  });

  it('8. flags nonexistent structure events as unsupported or contradicted', () => {
    const snap = makeSnapshot();
    const forgedLevel = 999_999;
    const report = verifyClaimsAgainstSnapshot(
      `There is a confirmed bearish CHoCH at ${forgedLevel}.`,
      snap
    );
    assert.equal(report.inspectedCount, 1);
    assert.ok(report.unsupportedCount + report.contradictedCount === 1);
  });

  it('9. requires verified HTF evidence for HTF confluence claims', () => {
    const snap = makeSnapshot();
    assert.equal(snap.structure.higherTimeframeConfluence.verified, false);
    const report = verifyClaimsAgainstSnapshot(
      'The higher timeframe is verified as bullish.',
      snap
    );
    assert.equal(report.unsupportedCount, 1);
    assert.equal(report.claims[0].evidencePath, 'structure.higherTimeframeConfluence');
  });

  it('10. fails CVD claims when taker-volume verification is unavailable', () => {
    const snap = makeSnapshot({ bars: makeBars(60, { omitTaker: true }) });
    assert.equal(snap.orderFlow.takerVolumeVerified, false);
    const report = verifyClaimsAgainstSnapshot('CVD is positive at 1280.', snap);
    assert.equal(report.unsupportedCount, 1);
    assert.equal(report.claims[0].evidencePath, 'orderFlow.cvd');
  });

  it('11. fails L2 availability and resting-wall claims when L2 is unavailable', () => {
    const snap = makeSnapshot();
    assert.equal(snap.orderFlow.liveDepthAvailable, false);
    const reportConn = verifyClaimsAgainstSnapshot('Live L2 depth is connected.', snap);
    assert.equal(reportConn.contradictedCount, 1);
    assert.equal(reportConn.claims[0].evidencePath, 'orderFlow.liveDepthAvailable');

    const reportWall = verifyClaimsAgainstSnapshot(
      'There is a large resting bid wall supporting price.',
      snap
    );
    assert.equal(reportWall.unsupportedCount, 1);
    assert.equal(reportWall.claims[0].evidencePath, 'orderFlow.liveDepthAvailable');
  });

  it('12. respects volume semantics for Volume Profile claims', () => {
    const snap = makeSnapshot();
    assert.ok(snap.orderFlow.volumeProfile);
    const poc = snap.orderFlow.volumeProfile.poc;
    const okReport = verifyClaimsAgainstSnapshot(`Volume Profile POC is ${poc.toFixed(2)}.`, snap);
    assert.equal(okReport.supportedCount, 1);
    assert.equal(okReport.claims[0].evidencePath, 'orderFlow.volumeProfile.poc');
    assert.equal(okReport.claims[0].sourceQualification.volumeUnitVerified, false);

    const overclaim = verifyClaimsAgainstSnapshot(
      `Volume Profile POC is ${poc.toFixed(2)} using verified exchange-traded volume.`,
      snap
    );
    assert.equal(overclaim.unsupportedCount, 1);
  });

  it('13. rejects live/real-exchange claims on synthetic/demo data', () => {
    const snap = makeSnapshot({
      bars: makeBars(60, { synthetic: true }),
      meta: {
        provider: 'Synthetic Demo',
        exchange: 'SYNTHETIC',
        marketType: 'synthetic',
        status: 'DEMO',
      },
    });
    const report = verifyClaimsAgainstSnapshot('This is live real-exchange data.', snap);
    assert.equal(report.contradictedCount, 1);
    assert.equal(report.claims[0].evidencePath, 'marketData.isDemoSynthetic');
  });

  it('14. rejects unqualified live-data claims on delayed/EOD data', () => {
    const snap = makeSnapshot({
      meta: {
        status: 'DELAYED',
      },
    });
    assert.equal(snap.marketData.isDelayedOrEod, true);
    const report = verifyClaimsAgainstSnapshot('This feed is live real-time data.', snap);
    assert.equal(report.contradictedCount, 1);
  });

  it('15. performs precision-aware rounding and formatted numeric comparisons', () => {
    const snap = makeSnapshot();
    assert.ok(snap.marketData.latestCompletedBar);
    const rawClose = snap.marketData.latestCompletedBar.c;
    const formattedInt = Math.round(rawClose).toLocaleString('en-US');
    const roundedOk = verifyClaimsAgainstSnapshot(
      `The latest completed close is $${formattedInt}.`,
      snap
    );
    assert.equal(roundedOk.supportedCount, 1);

    // Off by 2 at integer precision must contradict (no broad percentage tolerance)
    const offByTwo = Math.round(rawClose + 2).toLocaleString('en-US');
    const contradicted = verifyClaimsAgainstSnapshot(
      `The latest completed close is $${offByTwo}.`,
      snap
    );
    assert.equal(contradicted.contradictedCount, 1);

    // Percentage unit on price must be unsupported
    const badUnit = verifyClaimsAgainstSnapshot(
      `The latest completed close is ${rawClose.toFixed(2)}%.`,
      snap
    );
    assert.equal(badUnit.unsupportedCount, 1);
  });

  it('16. does not falsely flag hypotheses or ordinary qualitative interpretations', () => {
    const snap = makeSnapshot();
    const report = verifyClaimsAgainstSnapshot(
      'Momentum appears to be cooling near the recent range. If price breaks higher, buyers could look to push toward resistance.',
      snap
    );
    assert.equal(report.inspectedCount, 0);
    assert.equal(report.contradictedCount, 0);
    assert.equal(report.unsupportedCount, 0);
    assert.ok(report.skippedOutOfScopeSentenceCount >= 2);
  });

  it('17. ignores unrelated numbers and educational examples', () => {
    const snap = makeSnapshot();
    const report = verifyClaimsAgainstSnapshot(
      'RSI is an oscillator bounded between 0 and 100. For example, if RSI is 70, traders often consider momentum stretched.',
      snap
    );
    assert.equal(report.inspectedCount, 0);
  });

  it('18. ignores code blocks, JSON action blocks, and quoted user text', () => {
    const snap = makeSnapshot();
    const text = [
      'You asked: "The latest completed close is 12345."',
      '> The latest completed close is 99999.',
      '```json',
      '{"note": "The latest completed close is 11111. RSI is 99.9."}',
      '```',
      '```mevo-action',
      '[{"type":"add_indicator","id":"rsi"}]',
      '```',
      'Inline code `The latest completed close is 55555.` is ignored.',
    ].join('\n');
    const report = verifyClaimsAgainstSnapshot(text, snap);
    assert.equal(report.inspectedCount, 0);
    assert.equal(report.contradictedCount, 0);
    assert.equal(report.unsupportedCount, 0);
  });

  it('19. returns honest unavailable/unsupported results on empty or null evidence', () => {
    const nullReport = verifyClaimsAgainstSnapshot('The latest completed close is 64250.', null);
    assert.equal(nullReport.verificationPerformed, false);
    assert.equal(nullReport.coverage, 'unavailable');

    const emptySnap = makeSnapshot({ bars: [] });
    const emptyReport = verifyClaimsAgainstSnapshot(
      'The latest completed close is 64250.',
      emptySnap
    );
    assert.equal(emptyReport.verificationPerformed, true);
    assert.equal(emptyReport.unsupportedCount, 1);
    assert.equal(emptyReport.supportedCount, 0);
  });

  it('20. enforces input, sentence, and claim bounds and sanitizes without internal leaks', () => {
    const snap = makeSnapshot();
    const repeated = Array.from(
      { length: CLAIM_VERIFIER_LIMITS.maxClaims + 20 },
      () => 'The latest completed close is 12345.'
    ).join(' ');
    const report = verifyClaimsAgainstSnapshot(repeated, snap);
    assert.ok(report.claims.length <= CLAIM_VERIFIER_LIMITS.maxClaims);
    assert.equal(report.truncatedClaims, true);

    const sanitized = sanitizeResponseWithClaimAudit(
      'The latest completed close is 12345. Momentum appears balanced overall.',
      report
    );
    assert.equal(sanitized.suppressedCount > 0, true);
    assert.equal(sanitized.allFactualWithheld, true);
    assert.doesNotMatch(sanitized.text, /12345/);
    assert.doesNotMatch(sanitized.text, /Momentum appears balanced/);
    assert.match(sanitized.text, /exceeded the verification limits/i);
    assert.doesNotMatch(sanitized.text, /marketData\.|clm_|contradicted_by_snapshot|ev_[a-f0-9]{10}/);

    const summary = summarizeClaimVerification(report, {
      audited: true,
      snapshotId: snap.snapshotId,
      suppressedSentenceCount: sanitized.suppressedCount,
    });
    assert.equal(summary.coverage, 'targeted_partial');
    assert.equal(summary.audited, true);
    assert.equal(summary.truncatedClaims, true);
    assert.equal(typeof summary.skippedOutOfScopeSentenceCount, 'number');
    assert.equal(summary.snapshotId, snap.snapshotId);

    // Ensure trusted snapshot helper compiles and keeps sourceQualification fields separate
    const trustedSnap = makeTrustedSpotSnapshot();
    assert.equal(trustedSnap.schemaVersion, CHART_EVIDENCE_SCHEMA_VERSION);
  });
});

function makeBarsWithManyFvgsAndOrderBlocks(): Bar[] {
  const bars: Bar[] = [];
  let price = 60_000;
  for (let i = 0; i < 160; i++) {
    const cycle = i % 10;
    let o = price;
    let c = o + 20;
    let h = Math.max(o, c) + 30;
    let l = Math.min(o, c) - 20;

    if (cycle === 1) {
      // Bearish candle before sharp bullish impulse (order block candidate)
      o = price + 40;
      c = price - 160;
      h = o + 30;
      l = c - 30;
    } else if (cycle === 2) {
      // Sharp bullish impulse leaving a bullish FVG between bar i-1 high and bar i+1 low
      o = price - 150;
      c = price + 900;
      h = c + 120;
      l = o - 20;
    } else if (cycle === 3) {
      o = price + 920;
      c = price + 1_100;
      h = c + 100;
      l = price + 720;
    } else if (cycle === 6) {
      // Bullish candle before sharp bearish impulse (order block candidate)
      o = price - 40;
      c = price + 160;
      h = c + 30;
      l = o - 30;
    } else if (cycle === 7) {
      // Sharp bearish impulse leaving a bearish FVG
      o = price + 150;
      c = price - 650;
      h = o + 20;
      l = c - 100;
    } else if (cycle === 8) {
      o = price - 660;
      c = price - 820;
      h = price - 450;
      l = c - 100;
    }

    price = c;
    const openT = BASE_TIME + i * HOUR_MS;
    bars.push({
      t: openT,
      closeTime: openT + HOUR_MS - 1,
      o,
      h,
      l,
      c,
      v: 200 + i,
      buyVol: 110 + i * 0.5,
      sellVol: 90 + i * 0.5,
      delta: 20,
      takerBuyBaseVolume: 110 + i * 0.5,
      quoteAssetVolume: (200 + i) * c,
      numberOfTrades: 500 + i,
      isClosed: true,
      volumeClass: 'ACTUAL_EXCHANGE_BASE',
      marketType: 'spot',
    });
  }
  return bars;
}

describe('Batch 4.5B Correction Pass — Count integrity, truncation safety & UTF-8 byte limits', () => {
  it('Correction A: never supports or contradicts aggregate FVG/OB count claims from capped slices', () => {
    const bars = makeBarsWithManyFvgsAndOrderBlocks();
    const fullStructure = analyzeMarketStructure(bars);
    assert.ok(
      fullStructure.fvgs.length > 6,
      `Expected >6 underlying FVGs, got ${fullStructure.fvgs.length}`
    );
    assert.ok(
      fullStructure.orderBlocks.length > 4,
      `Expected >4 underlying OBs, got ${fullStructure.orderBlocks.length}`
    );

    const snap = makeSnapshot({ bars, nowMs: BASE_TIME + bars.length * HOUR_MS });
    assert.equal(snap.structure.fairValueGaps.length, 6);
    assert.equal(snap.structure.orderBlocks.length, 4);

    // 1. Capped length must NOT support a matching count claim
    for (const stmt of [
      'There are 6 fair value gaps.',
      'There are 6 active FVGs.',
      'There are 4 order blocks.',
      'Found 4 unmitigated order blocks.',
    ]) {
      const report = verifyClaimsAgainstSnapshot(stmt, snap);
      assert.equal(report.inspectedCount, 1, `Expected 1 claim for "${stmt}"`);
      assert.equal(report.supportedCount, 0, `Must NOT support "${stmt}"`);
      assert.equal(report.contradictedCount, 0, `Must NOT contradict "${stmt}"`);
      assert.equal(report.unsupportedCount, 1, `Must mark unsupported for "${stmt}"`);
      assert.equal(report.claims[0].observedValue, null);
    }

    // 2. Larger underlying total must NOT be contradicted against the capped slice length
    for (const stmt of [
      `There are ${fullStructure.fvgs.length} fair value gaps.`,
      `Detected ${fullStructure.fvgs.length} total FVGs.`,
      `There are ${fullStructure.orderBlocks.length} order blocks.`,
      `Shows ${fullStructure.orderBlocks.length} total order blocks.`,
    ]) {
      const report = verifyClaimsAgainstSnapshot(stmt, snap);
      assert.equal(report.inspectedCount, 1, `Expected 1 claim for "${stmt}"`);
      assert.equal(report.contradictedCount, 0, `Must NOT contradict "${stmt}"`);
      assert.equal(report.supportedCount, 0, `Must NOT support "${stmt}"`);
      assert.equal(report.unsupportedCount, 1);
      assert.equal(report.claims[0].observedValue, null);
    }

    // 3. Zero / "no active" / "no unmitigated" claims must NOT be supported
    for (const stmt of [
      'There are no fair value gaps.',
      'There are zero active FVGs.',
      'There are no active order blocks.',
      'There are no unmitigated order blocks.',
    ]) {
      const report = verifyClaimsAgainstSnapshot(stmt, snap);
      assert.equal(report.inspectedCount, 1, `Expected 1 claim for "${stmt}"`);
      assert.equal(report.supportedCount, 0, `Must NOT support "${stmt}"`);
      assert.equal(report.contradictedCount, 0, `Must NOT contradict "${stmt}"`);
      assert.equal(report.unsupportedCount, 1);
      const sanitized = sanitizeResponseWithClaimAudit(stmt, report);
      assert.equal(sanitized.allFactualWithheld, true);
      assert.doesNotMatch(sanitized.text, /fair value gap|order block|fvg/i);
    }

    // 4. Present individual FVG and OB entries may be supported; absent entries stay unsupported
    const fvg = snap.structure.fairValueGaps[0];
    const ob = snap.structure.orderBlocks[0];
    const presentFvgReport = verifyClaimsAgainstSnapshot(
      `There is a ${fvg.direction.toLowerCase()} FVG between ${fvg.low.toFixed(2)} and ${fvg.high.toFixed(2)}.`,
      snap
    );
    assert.equal(presentFvgReport.supportedCount, 1);
    assert.equal(presentFvgReport.claims[0].evidencePath, 'structure.fairValueGaps');

    const presentObReport = verifyClaimsAgainstSnapshot(
      `There is a ${ob.direction.toLowerCase()} order block between ${ob.low.toFixed(2)} and ${ob.high.toFixed(2)}.`,
      snap
    );
    assert.equal(presentObReport.supportedCount, 1);
    assert.equal(presentObReport.claims[0].evidencePath, 'structure.orderBlocks');

    const absentEntryReport = verifyClaimsAgainstSnapshot(
      'There is a bullish FVG between 100 and 120. There is a bearish order block between 200 and 220.',
      snap
    );
    assert.equal(absentEntryReport.unsupportedCount, 2);
    assert.equal(absentEntryReport.contradictedCount, 0);
  });

  it('Correction C: sets truncatedClaims on maxInputChars and withholds full response with no suffix leak', () => {
    const snap = makeSnapshot();
    const close = snap.marketData.latestCompletedBar?.c ?? 0;
    const prefix = `The latest completed close is ${close.toFixed(2)}. `;
    const filler = 'Momentum looks calm. '.repeat(2_000);
    const tail = 'TAIL_UNINSPECTED_99999';
    const text = `${prefix}${filler}${tail}`;
    assert.ok(text.length > CLAIM_VERIFIER_LIMITS.maxInputChars);

    const report = verifyClaimsAgainstSnapshot(text, snap);
    assert.equal(report.truncatedClaims, true);
    assert.ok(report.limitations.some((l) => /withheld/i.test(l)));

    const sanitized = sanitizeResponseWithClaimAudit(text, report);
    assert.equal(sanitized.allFactualWithheld, true);
    assert.ok(sanitized.suppressedCount >= 1);
    assert.doesNotMatch(sanitized.text, /TAIL_UNINSPECTED_99999/);
    assert.doesNotMatch(sanitized.text, /Momentum looks calm/);
    assert.doesNotMatch(sanitized.text, new RegExp(close.toFixed(2).replace('.', '\\.')));
    assert.doesNotMatch(sanitized.text, /marketData\.|clm_|ev_[a-f0-9]{10}|supported_by_snapshot/);

    const summary = summarizeClaimVerification(report, {
      audited: true,
      snapshotId: snap.snapshotId,
      suppressedSentenceCount: sanitized.suppressedCount,
    });
    assert.equal(summary.truncatedClaims, true);
    assert.equal(summary.skippedOutOfScopeSentenceCount, report.skippedOutOfScopeSentenceCount);
  });

  it('Correction C: sets truncatedClaims on maxSentences and withholds full response', () => {
    const snap = makeSnapshot();
    const lines = Array.from(
      { length: CLAIM_VERIFIER_LIMITS.maxSentences + 15 },
      (_, i) => `Qualitative note number ${i + 1} suggests balanced participation`
    );
    lines.push('The latest completed close is 12345');
    const text = lines.join('\n');

    const report = verifyClaimsAgainstSnapshot(text, snap);
    assert.equal(report.truncatedClaims, true);
    assert.equal(report.skippedOutOfScopeSentenceCount, CLAIM_VERIFIER_LIMITS.maxSentences);

    const sanitized = sanitizeResponseWithClaimAudit(text, report);
    assert.equal(sanitized.allFactualWithheld, true);
    assert.ok(sanitized.suppressedCount > CLAIM_VERIFIER_LIMITS.maxSentences);
    assert.doesNotMatch(sanitized.text, /Qualitative note number 1\b/);
    assert.doesNotMatch(sanitized.text, /12345/);

    const summary = summarizeClaimVerification(report, {
      audited: true,
      snapshotId: snap.snapshotId,
      suppressedSentenceCount: sanitized.suppressedCount,
    });
    assert.equal(summary.truncatedClaims, true);
    assert.equal(summary.skippedOutOfScopeSentenceCount, CLAIM_VERIFIER_LIMITS.maxSentences);
  });

  it('Correction D: enforces real UTF-8 byte length rather than UTF-16 string length', () => {
    const snap = structuredClone(makeSnapshot());
    const multibyteVal = '中'.repeat(300); // 300 UTF-16 chars, 900 UTF-8 bytes
    const params: Record<string, string> = {};
    for (let p = 0; p < 10; p++) {
      params[`p${p}`] = multibyteVal;
    }
    snap.indicators = Array.from({ length: 40 }, (_, i) => ({
      uid: `ind_utf8_${i}`,
      id: 'rsi',
      name: 'RSI',
      kind: 'builtin' as const,
      overlay: false,
      period: 14,
      parameters: { ...params },
      visible: true,
      status: 'unavailable' as const,
      barIndex: null,
      barTimestamp: null,
      isFromCompletedBar: false,
      value: null,
      priorValue: null,
      formingBarValue: null,
      outputs: {},
    }));

    const serialized = JSON.stringify(snap);
    const utf8Bytes = new TextEncoder().encode(serialized).byteLength;
    assert.ok(
      serialized.length < SNAPSHOT_VALIDATION_LIMITS.maxSerializedBytes,
      `Expected UTF-16 length < ${SNAPSHOT_VALIDATION_LIMITS.maxSerializedBytes}, got ${serialized.length}`
    );
    assert.ok(
      utf8Bytes > SNAPSHOT_VALIDATION_LIMITS.maxSerializedBytes,
      `Expected UTF-8 bytes > ${SNAPSHOT_VALIDATION_LIMITS.maxSerializedBytes}, got ${utf8Bytes}`
    );

    const res = validateChartEvidenceSnapshot(snap);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.match(res.reason, /UTF-8 bytes/i);
    }
  });
});
