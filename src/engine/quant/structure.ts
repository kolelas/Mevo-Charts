import type {
  Bar,
  FairValueGap,
  MarketStructureReport,
  OrderBlock,
  PriceZone,
  StructureEvent,
  SwingPoint,
} from '../../types/mevo';
import { calcATR } from '../indicators.ts';

/**
 * Causal, non-repainting Market Structure analyzer.
 * A pivot at index `i` is only confirmed at bar `i + pivotRadius` using closed highs/lows,
 * ensuring zero look-ahead bias on historical evaluations.
 */
export function analyzeMarketStructure(
  bars: Bar[],
  pivotRadius = 3,
  mtfHigherBars?: Bar[]
): MarketStructureReport {
  const closedEnd =
    bars.length > 0 && bars[bars.length - 1].isClosed === false ? bars.length - 1 : bars.length;

  if (closedEnd < pivotRadius * 2 + 5) {
    return {
      regime: 'INSUFFICIENT_DATA',
      swings: [],
      events: [],
      zones: [],
      fvgs: [],
      orderBlocks: [],
      fibAnchor: null,
      compressionRatio: null,
    };
  }

  // 1. Causal Swing Highs & Swing Lows with HH / HL / LH / LL labeling
  const swings: SwingPoint[] = [];
  let prevHigh: number | null = null;
  let prevLow: number | null = null;

  for (let i = pivotRadius; i < closedEnd - pivotRadius; i++) {
    let isSH = true;
    let isSL = true;
    const h = bars[i].h;
    const l = bars[i].l;

    for (let k = 1; k <= pivotRadius; k++) {
      if (bars[i - k].h >= h || bars[i + k].h > h) isSH = false;
      if (bars[i - k].l <= l || bars[i + k].l < l) isSL = false;
      if (!isSH && !isSL) break;
    }

    if (isSH) {
      const label: SwingPoint['label'] = prevHigh == null ? 'H' : h > prevHigh ? 'HH' : 'LH';
      prevHigh = h;
      swings.push({ index: i, t: bars[i].t, price: h, kind: 'HIGH', label });
    }
    if (isSL) {
      const label: SwingPoint['label'] = prevLow == null ? 'L' : l > prevLow ? 'HL' : 'LL';
      prevLow = l;
      swings.push({ index: i, t: bars[i].t, price: l, kind: 'LOW', label });
    }
  }

  // 2. BOS / CHoCH / MSS & False Breakout detection via closed price breaks of confirmed swings
  const events: StructureEvent[] = [];
  let bias: 'BULLISH' | 'BEARISH' | null = null;
  const brokenSwingIndices = new Set<number>();

  // Pre-confirmation breach detection: if any closed bar in (sw.index, sw.index + pivotRadius]
  // already closed strictly beyond the swing level before confirmation completed, mark it
  // pre-broken so a later candle never emits a delayed/stale fresh BOS or CHoCH.
  for (const sw of swings) {
    const confirmIdx = sw.index + pivotRadius;
    for (let k = sw.index + 1; k <= Math.min(confirmIdx, closedEnd - 1); k++) {
      if (sw.kind === 'HIGH' && bars[k].c > sw.price) {
        brokenSwingIndices.add(sw.index);
        break;
      }
      if (sw.kind === 'LOW' && bars[k].c < sw.price) {
        brokenSwingIndices.add(sw.index);
        break;
      }
    }
  }

  for (let i = pivotRadius * 2; i < closedEnd; i++) {
    const bar = bars[i];
    const prevBar = bars[i - 1];
    // Find latest confirmed swing prior to i - pivotRadius (strictly causal)
    let latestSH: SwingPoint | null = null;
    let latestSL: SwingPoint | null = null;
    for (let s = swings.length - 1; s >= 0; s--) {
      if (swings[s].index > i - pivotRadius) continue;
      if (!latestSH && swings[s].kind === 'HIGH') latestSH = swings[s];
      if (!latestSL && swings[s].kind === 'LOW') latestSL = swings[s];
      if (latestSH && latestSL) break;
    }

    if (
      latestSH &&
      !brokenSwingIndices.has(latestSH.index) &&
      prevBar.c <= latestSH.price &&
      bar.c > latestSH.price
    ) {
      brokenSwingIndices.add(latestSH.index);
      const isShift = bias === 'BEARISH';
      const evType: StructureEvent['type'] = isShift ? 'CHoCH' : 'BOS';
      events.push({
        index: i,
        t: bar.t,
        type: evType,
        direction: 'BULLISH',
        level: latestSH.price,
        brokenSwingIndex: latestSH.index,
        evidence: `Close ${bar.c.toFixed(4)} crossed above confirmed swing high ${latestSH.price.toFixed(4)} (prev close ${prevBar.c.toFixed(4)}, swing bar #${latestSH.index})`,
      });
      if (isShift) {
        events.push({
          index: i,
          t: bar.t,
          type: 'MSS',
          direction: 'BULLISH',
          level: latestSH.price,
          brokenSwingIndex: latestSH.index,
          evidence: `Market Structure Shift to BULLISH above ${latestSH.price.toFixed(4)}`,
        });
      }
      bias = 'BULLISH';
    } else if (
      latestSH &&
      !brokenSwingIndices.has(latestSH.index) &&
      bar.h > latestSH.price &&
      bar.c < latestSH.price
    ) {
      // Wick sweep / False breakout above unbroken swing high
      if (!events.some((e) => e.brokenSwingIndex === latestSH!.index && e.type === 'FALSE_BREAKOUT' && Math.abs(e.index - i) < 4)) {
        events.push({
          index: i,
          t: bar.t,
          type: 'FALSE_BREAKOUT',
          direction: 'BEARISH',
          level: latestSH.price,
          brokenSwingIndex: latestSH.index,
          evidence: `Wick swept high ${latestSH.price.toFixed(4)} (H=${bar.h.toFixed(4)}) and rejected back inside (C=${bar.c.toFixed(4)})`,
        });
      }
    }

    if (
      latestSL &&
      !brokenSwingIndices.has(latestSL.index) &&
      prevBar.c >= latestSL.price &&
      bar.c < latestSL.price
    ) {
      brokenSwingIndices.add(latestSL.index);
      const isShift = bias === 'BULLISH';
      const evType: StructureEvent['type'] = isShift ? 'CHoCH' : 'BOS';
      events.push({
        index: i,
        t: bar.t,
        type: evType,
        direction: 'BEARISH',
        level: latestSL.price,
        brokenSwingIndex: latestSL.index,
        evidence: `Close ${bar.c.toFixed(4)} crossed below confirmed swing low ${latestSL.price.toFixed(4)} (prev close ${prevBar.c.toFixed(4)}, swing bar #${latestSL.index})`,
      });
      if (isShift) {
        events.push({
          index: i,
          t: bar.t,
          type: 'MSS',
          direction: 'BEARISH',
          level: latestSL.price,
          brokenSwingIndex: latestSL.index,
          evidence: `Market Structure Shift to BEARISH below ${latestSL.price.toFixed(4)}`,
        });
      }
      bias = 'BEARISH';
    } else if (
      latestSL &&
      !brokenSwingIndices.has(latestSL.index) &&
      bar.l < latestSL.price &&
      bar.c > latestSL.price
    ) {
      if (!events.some((e) => e.brokenSwingIndex === latestSL!.index && e.type === 'FALSE_BREAKOUT' && Math.abs(e.index - i) < 4)) {
        events.push({
          index: i,
          t: bar.t,
          type: 'FALSE_BREAKOUT',
          direction: 'BULLISH',
          level: latestSL.price,
          brokenSwingIndex: latestSL.index,
          evidence: `Wick swept low ${latestSL.price.toFixed(4)} (L=${bar.l.toFixed(4)}) and reclaimed (C=${bar.c.toFixed(4)})`,
        });
      }
    }
  }

  // 3. Fair Value Gaps (3-candle non-overlapping voids) + mitigation tracking
  const fvgs: FairValueGap[] = [];
  for (let i = 2; i < closedEnd; i++) {
    const b0 = bars[i - 2];
    const b2 = bars[i];
    if (b2.l > b0.h) {
      let mitigated = false;
      let mitigationIndex: number | null = null;
      for (let m = i + 1; m < closedEnd; m++) {
        if (bars[m].l <= b0.h) {
          mitigated = true;
          mitigationIndex = m;
          break;
        }
      }
      fvgs.push({
        index: i - 1,
        t: bars[i - 1].t,
        direction: 'BULLISH',
        low: b0.h,
        high: b2.l,
        mitigated,
        mitigationIndex,
      });
    } else if (b2.h < b0.l) {
      let mitigated = false;
      let mitigationIndex: number | null = null;
      for (let m = i + 1; m < closedEnd; m++) {
        if (bars[m].h >= b0.l) {
          mitigated = true;
          mitigationIndex = m;
          break;
        }
      }
      fvgs.push({
        index: i - 1,
        t: bars[i - 1].t,
        direction: 'BEARISH',
        low: b2.h,
        high: b0.l,
        mitigated,
        mitigationIndex,
      });
    }
  }

  // 4. Order Blocks (last opposing candle before a confirmed BOS/CHoCH)
  const orderBlocks: OrderBlock[] = [];
  for (const ev of events) {
    if (ev.type !== 'BOS' && ev.type !== 'CHoCH') continue;
    const lookbackStart = Math.max(0, ev.index - 8);
    let obIdx = -1;
    for (let k = ev.index - 1; k >= lookbackStart; k--) {
      if (ev.direction === 'BULLISH' && bars[k].c < bars[k].o) {
        obIdx = k;
        break;
      }
      if (ev.direction === 'BEARISH' && bars[k].c > bars[k].o) {
        obIdx = k;
        break;
      }
    }
    if (obIdx >= 0) {
      const obBar = bars[obIdx];
      let mitigated = false;
      for (let m = ev.index + 1; m < closedEnd; m++) {
        if (ev.direction === 'BULLISH' && bars[m].l < obBar.l) {
          mitigated = true;
          break;
        }
        if (ev.direction === 'BEARISH' && bars[m].h > obBar.h) {
          mitigated = true;
          break;
        }
      }
      orderBlocks.push({
        index: obIdx,
        t: obBar.t,
        direction: ev.direction,
        low: obBar.l,
        high: obBar.h,
        mitigated,
      });
    }
  }

  // 5. Support / Resistance / Liquidity Zones clustered from recent swings
  const atrSeries = calcATR(bars.slice(0, closedEnd), 14);
  const latestAtr = atrSeries[closedEnd - 1] ?? Math.max(1e-6, (bars[closedEnd - 1].h - bars[closedEnd - 1].l) * 1.5);
  const bandHalf = latestAtr * 0.35;
  const zones: PriceZone[] = [];

  for (const sw of swings.slice(-16)) {
    const existing = zones.find((z) => Math.abs(z.mid - sw.price) <= latestAtr * 0.85);
    if (existing) {
      existing.low = Math.min(existing.low, sw.price - bandHalf);
      existing.high = Math.max(existing.high, sw.price + bandHalf);
      existing.mid = (existing.low + existing.high) / 2;
      existing.touches++;
      existing.endIndex = sw.index;
      if (existing.touches >= 2) existing.kind = 'LIQUIDITY';
    } else {
      zones.push({
        id: `z_${sw.index}_${sw.kind}`,
        kind: sw.kind === 'HIGH' ? 'RESISTANCE' : 'SUPPORT',
        low: sw.price - bandHalf,
        high: sw.price + bandHalf,
        mid: sw.price,
        startIndex: sw.index,
        endIndex: sw.index,
        touches: 1,
        swept: false,
      });
    }
  }

  // 6. Consolidation vs Expansion ratio (20-bar ATR vs 60-bar ATR)
  const validAtr = atrSeries.filter((x): x is number => x != null);
  let compressionRatio: number | null = null;
  if (validAtr.length >= 25) {
    const recent = validAtr.slice(-10).reduce((s, x) => s + x, 0) / 10;
    const base = validAtr.slice(-Math.min(60, validAtr.length)).reduce((s, x) => s + x, 0) / Math.min(60, validAtr.length);
    compressionRatio = base > 0 ? recent / base : 1;
  }

  // Regime classification
  const lastSwHighs = swings.filter((s) => s.kind === 'HIGH').slice(-2);
  const lastSwLows = swings.filter((s) => s.kind === 'LOW').slice(-2);
  let regime: MarketStructureReport['regime'] = 'CONSOLIDATION';
  if (compressionRatio != null && compressionRatio > 1.35) {
    regime = 'EXPANSION';
  } else if (
    lastSwHighs.length === 2 &&
    lastSwLows.length === 2 &&
    lastSwHighs[1].price > lastSwHighs[0].price &&
    lastSwLows[1].price > lastSwLows[0].price
  ) {
    regime = 'BULLISH_TREND';
  } else if (
    lastSwHighs.length === 2 &&
    lastSwLows.length === 2 &&
    lastSwHighs[1].price < lastSwHighs[0].price &&
    lastSwLows[1].price < lastSwLows[0].price
  ) {
    regime = 'BEARISH_TREND';
  } else if (bias === 'BULLISH') {
    regime = 'BULLISH_TREND';
  } else if (bias === 'BEARISH') {
    regime = 'BEARISH_TREND';
  }

  // 7. Fibonacci anchor across most recent major swing high & low
  let fibAnchor: MarketStructureReport['fibAnchor'] = null;
  if (swings.length >= 2) {
    const recentSwings = swings.slice(-12);
    const maxSw = recentSwings.reduce((a, b) => (b.price > a.price ? b : a));
    const minSw = recentSwings.reduce((a, b) => (b.price < a.price ? b : a));
    if (maxSw.price > minSw.price) {
      const upswing = maxSw.index > minSw.index;
      const ratios = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
      fibAnchor = {
        high: maxSw.price,
        low: minSw.price,
        direction: upswing ? 'UPSWING' : 'DOWNSWING',
        levels: ratios.map((ratio) => ({
          ratio,
          price: upswing
            ? maxSw.price - (maxSw.price - minSw.price) * ratio
            : minSw.price + (maxSw.price - minSw.price) * ratio,
        })),
      };
    }
  }

  // Optional Multi-Timeframe Confluence check
  let mtfConfluence: string | undefined;
  if (mtfHigherBars && mtfHigherBars.length >= pivotRadius * 2 + 5) {
    const htf = analyzeMarketStructure(mtfHigherBars, pivotRadius);
    const aligned =
      (regime === 'BULLISH_TREND' && htf.regime === 'BULLISH_TREND') ||
      (regime === 'BEARISH_TREND' && htf.regime === 'BEARISH_TREND');
    mtfConfluence = aligned
      ? `ALIGNED (${regime} matches higher-TF ${htf.regime})`
      : `DIVERGENT (Chart=${regime} vs Higher-TF=${htf.regime})`;
  }

  return {
    regime,
    swings,
    events: events.slice(-24),
    zones: zones.slice(-10),
    fvgs: fvgs.filter((f) => !f.mitigated).slice(-8),
    orderBlocks: orderBlocks.filter((o) => !o.mitigated).slice(-6),
    fibAnchor,
    compressionRatio,
    mtfConfluence,
  };
}
