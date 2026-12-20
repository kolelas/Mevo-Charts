import test from 'node:test';
import assert from 'node:assert/strict';

import type { Bar } from '../src/types/mevo';
import {
  getBaseSourceTimeframe,
  isNativeTimeframe,
  normalizeTimeframe,
  resampleBars,
} from '../src/engine/timeframes';
import {
  calcATR,
  calcDonchian,
  calcEMA,
  calcKAMA,
  calcRSI,
  calcSessionVWAP,
  calcSMA,
  calcVolumeProfile,
} from '../src/engine/indicators';

function mkBar(t: number, o: number, h: number, l: number, c: number, v: number, buyVol = v * 0.6): Bar {
  const sellVol = Math.max(0, v - buyVol);
  return {
    t,
    openTime: t,
    closeTime: t + 59_999,
    o,
    h,
    l,
    c,
    v,
    buyVol,
    sellVol,
    delta: buyVol - sellVol,
    quoteAssetVolume: c * v,
    numberOfTrades: 10,
    takerBuyBaseVolume: buyVol,
    takerBuyQuoteVolume: c * buyVol,
    baseAssetVolume: v,
    marketType: 'spot',
    isClosed: true,
    sourceLayer: 'rest',
  };
}

test('Timeframe capability separation: 1s native Spot-only & deterministic base-source selection', () => {
  assert.equal(isNativeTimeframe('1s', 'spot'), true);
  assert.equal(isNativeTimeframe('1s', 'usdm'), false);
  assert.equal(isNativeTimeframe('1s', 'coinm'), false);
  assert.equal(getBaseSourceTimeframe('45m', 'spot'), '15m');
  assert.equal(getBaseSourceTimeframe('90m', 'usdm'), '30m');
  assert.equal(getBaseSourceTimeframe('2m', 'coinm'), '1m');
  assert.equal(getBaseSourceTimeframe('10d', 'spot'), '1d');
  assert.equal(normalizeTimeframe('1D'), '1d');
  assert.equal(normalizeTimeframe('1W'), '1w');
});

test('resampleBars aggregates OHLCV/trades/taker-buy accurately and flags gaps without synthetic bars', () => {
  // 15m -> 45m bucket starting at 2025-01-02T00:00:00Z
  const baseStart = Date.UTC(2025, 0, 2, 0, 0, 0);
  const b0 = mkBar(baseStart, 100, 104, 98, 102, 10, 6);
  const b1 = mkBar(baseStart + 15 * 60_000, 102, 109, 101, 108, 20, 14);
  const b2 = mkBar(baseStart + 30 * 60_000, 108, 108.5, 97, 105, 15, 5);

  // Second 45m bucket intentionally missing middle 15m bar
  const b3 = mkBar(baseStart + 45 * 60_000, 105, 107, 104, 106, 8, 4);
  const b5 = mkBar(baseStart + 75 * 60_000, 106, 110, 103, 109, 12, 8);

  // Trailing bucket
  const b6 = mkBar(baseStart + 90 * 60_000, 109, 111, 108, 110, 5, 3);

  const resampled = resampleBars([b0, b1, b2, b3, b5, b6], '45m', '15m', baseStart + 200 * 60_000);
  assert.equal(resampled.length, 3);

  assert.equal(resampled[0].o, 100);
  assert.equal(resampled[0].h, 109);
  assert.equal(resampled[0].l, 97);
  assert.equal(resampled[0].c, 105);
  assert.equal(resampled[0].v, 45);
  assert.equal(resampled[0].takerBuyBaseVolume, 25);
  assert.equal(resampled[0].numberOfTrades, 30);
  assert.equal(resampled[0].hasMissingBaseBars, false);
  assert.equal(resampled[0].isResampled, true);

  // Gap bucket explicitly flagged rather than interpolated
  assert.equal(resampled[1].hasMissingBaseBars, true);
  assert.equal(resampled[1].v, 20);
  assert.equal(resampled[1].missingBaseBarCount, 1);
});

test('resampleBars aligns 1w to Monday 00:00 UTC and 1mo to calendar month boundaries', () => {
  // 2025-01-06 is Monday; 2025-01-05 is Sunday
  const sun = mkBar(Date.UTC(2025, 0, 5), 100, 102, 99, 101, 10);
  const mon = mkBar(Date.UTC(2025, 0, 6), 101, 105, 100, 104, 15);
  const tue = mkBar(Date.UTC(2025, 0, 7), 104, 106, 103, 105, 12);

  const weekly = resampleBars([sun, mon, tue], '1w', '1d', Date.UTC(2025, 0, 20));
  assert.equal(weekly.length, 2);
  assert.equal(new Date(weekly[1].t).getUTCDay(), 1); // Monday
  assert.equal(weekly[1].v, 27);

  const jan31 = mkBar(Date.UTC(2025, 0, 31), 100, 102, 98, 101, 5);
  const feb01 = mkBar(Date.UTC(2025, 1, 1), 101, 104, 100, 103, 7);
  const monthly = resampleBars([jan31, feb01], '1mo', '1d', Date.UTC(2025, 2, 5));
  assert.equal(monthly.length, 2);
  assert.equal(monthly[0].t, Date.UTC(2025, 0, 1));
  assert.equal(monthly[1].t, Date.UTC(2025, 1, 1));
});

test('calcSessionVWAP resets cleanly at 00:00 UTC day boundaries', () => {
  const day1_22 = mkBar(Date.UTC(2025, 0, 1, 22, 0), 100, 100, 100, 100, 100);
  const day1_23 = mkBar(Date.UTC(2025, 0, 1, 23, 0), 120, 120, 120, 120, 100);
  const day2_00 = mkBar(Date.UTC(2025, 0, 2, 0, 0), 200, 200, 200, 200, 50);

  const res = calcSessionVWAP([day1_22, day1_23, day2_00]);
  assert.equal(res.vwap[0], 100);
  assert.equal(res.vwap[1], 110); // (100*100 + 120*100) / 200 = 110
  // At 00:00 UTC next day, VWAP must reset exactly to 200 instead of carrying Day 1 numerator
  assert.equal(res.vwap[2], 200);
  assert.equal(res.upper1[1], 120); // stdev of {100, 120} with equal vol = 10 -> 110 + 10
  assert.equal(res.lower1[1], 100);
});

test('calcVolumeProfile distributes volume across candle [low, high] range rather than close-only', () => {
  // Single candle spanning exact [100, 110] across 10 equal bins (width 1) with total volume 100
  const b1 = mkBar(Date.UTC(2025, 0, 1), 101, 110, 100, 109, 100, 60);
  const vp = calcVolumeProfile([b1], 10, 0.7, 100, 110);
  assert.ok(vp !== null);

  // If buggy close-only logic existed, bin 9 would have all 100 volume and bins 0..8 would have 0.
  // Proper range-overlap distributes 10.0 volume evenly into every [100..110] bin!
  for (let i = 0; i < 10; i++) {
    assert.ok(Math.abs(vp.bins[i].totalVolume - 10) < 1e-6, `bin ${i} expected ~10, got ${vp.bins[i].totalVolume}`);
  }
  const sum = vp.bins.reduce((s, x) => s + x.totalVolume, 0);
  assert.ok(Math.abs(sum - 100) < 1e-6);
  assert.ok(vp.val <= vp.poc && vp.poc <= vp.vah);
  assert.ok(vp.valueAreaVolume >= 70 - 1e-6);
});

test('Reference indicators match closed-form mathematical benchmarks', () => {
  const closes = [10, 11, 12, 13, 14, 15];
  const sma3 = calcSMA(closes, 3);
  assert.deepEqual(sma3, [null, null, 11, 12, 13, 14]);

  const ema3 = calcEMA(closes, 3);
  assert.equal(ema3[2], 11); // seeded SMA(3)
  assert.ok(Math.abs(ema3[3]! - 12) < 1e-9); // 0.5*13 + 0.5*11 = 12
  assert.ok(Math.abs(ema3[4]! - 13) < 1e-9);

  const bars = closes.map((c, idx) => mkBar(1_700_000_000_000 + idx * 60_000, c - 0.5, c + 1, c - 1, c, 10));
  const dc = calcDonchian(bars, 3);
  assert.equal(dc.upper[2], 13);
  assert.equal(dc.lower[2], 9);
  assert.equal(dc.mid[2], 11);

  const atr = calcATR(bars, 3);
  assert.ok(atr[2] != null && atr[2]! > 0);

  const rsi = calcRSI(closes, 3);
  assert.equal(rsi[3], 100); // monotonic up -> RS = inf -> RSI = 100

  const kama = calcKAMA(closes, 2);
  assert.ok(kama[5] != null && Number.isFinite(kama[5]!));
});
