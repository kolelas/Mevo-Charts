import type { Bar, FairValueGap, OrderBlock, StructureEvent, SwingPoint } from '../../types/mevo.ts';
import { calcATR } from '../indicators.ts';
import { analyzeMarketStructure } from '../quant/structure.ts';

export type StructureConventionPreset = 'smc_close_break' | 'ict_wick_or_close' | 'dow_swing_break';

export interface MarketStructureIntelConfig {
  convention: StructureConventionPreset;
  internalPivotRadius: number;
  externalPivotRadius: number;
  equalLevelToleranceAtrMult: number;
}

export const DEFAULT_STRUCTURE_INTEL_CONFIG: MarketStructureIntelConfig = {
  convention: 'smc_close_break',
  internalPivotRadius: 2,
  externalPivotRadius: 5,
  equalLevelToleranceAtrMult: 0.25,
};

export interface UnconfirmedCandidatePivot {
  index: number;
  t: number;
  price: number;
  kind: 'HIGH' | 'LOW';
  confirmed: false;
  barsRemainingToConfirm: number;
}

export interface LiquidityPoolLevel {
  id: string;
  kind: 'EQH' | 'EQL' | 'BSL' | 'SSL';
  price: number;
  anchorIndices: number[];
  swept: boolean;
  sweepIndex: number | null;
  sweepType: 'WICK_SWEEP_RECLAIM' | 'LIQUIDITY_GRAB_REVERSAL' | 'CLOSE_RUN' | null;
}

export interface VolumeImbalanceZone {
  index: number;
  t: number;
  direction: 'BULLISH' | 'BEARISH';
  low: number;
  high: number;
  mitigated: boolean;
}

export interface FlippedBlockZone {
  index: number;
  t: number;
  kind: 'BREAKER_BLOCK' | 'MITIGATION_BLOCK';
  direction: 'BULLISH' | 'BEARISH';
  low: number;
  high: number;
  brokenAtIndex: number;
}

export interface SupplyDemandZone {
  id: string;
  kind: 'SUPPLY' | 'DEMAND';
  low: number;
  high: number;
  originIndex: number;
  mitigated: boolean;
}

export interface InducementCandidate {
  index: number;
  t: number;
  price: number;
  kind: 'IDM_HIGH' | 'IDM_LOW';
  sweptAtIndex: number | null;
  description: string;
}

export interface PremiumDiscountMap {
  rangeHigh: number;
  rangeLow: number;
  equilibrium50: number;
  oteLow: number;
  oteHigh: number;
  currentZone: 'PREMIUM' | 'DISCOUNT' | 'EQUILIBRIUM';
  pctInRange: number;
}

export interface StructureTimelineEntry {
  barIndex: number;
  t: number;
  event: string;
  classification: 'CLOSE_BREAK' | 'WICK_SWEEP' | 'LIQUIDITY_SWEEP' | 'BIAS_SHIFT';
  direction: 'BULLISH' | 'BEARISH';
  level: number;
}

export interface MarketStructureIntelReport {
  conventionUsed: StructureConventionPreset;
  conventionDescription: string;
  bias: 'BULLISH' | 'BEARISH' | 'RANGING';
  regime: 'BULLISH_TREND' | 'BEARISH_TREND' | 'CONSOLIDATION' | 'EXPANSION' | 'INSUFFICIENT_DATA';
  internalSwings: SwingPoint[];
  externalSwings: SwingPoint[];
  unconfirmedCandidatePivots: UnconfirmedCandidatePivot[];
  protectedHigh: SwingPoint | null;
  protectedLow: SwingPoint | null;
  events: StructureEvent[];
  breakVsSweepCounts: { closeBreaks: number; wickSweeps: number };
  equalHighs: LiquidityPoolLevel[];
  equalLows: LiquidityPoolLevel[];
  buySideLiquidity: LiquidityPoolLevel[];
  sellSideLiquidity: LiquidityPoolLevel[];
  fvgs: FairValueGap[];
  volumeImbalances: VolumeImbalanceZone[];
  orderBlocks: OrderBlock[];
  breakerBlocks: FlippedBlockZone[];
  mitigationBlocks: FlippedBlockZone[];
  supplyZones: SupplyDemandZone[];
  demandZones: SupplyDemandZone[];
  inducementLevels: InducementCandidate[];
  premiumDiscount: PremiumDiscountMap | null;
  structureTimeline: StructureTimelineEntry[];
  noLookaheadGuaranteed: true;
}

const CONVENTION_DESCRIPTIONS: Record<StructureConventionPreset, string> = {
  smc_close_break:
    'SMC Close-Break: BOS/CHoCH/MSS require a full candle body close strictly beyond confirmed external swings; wick breaches alone are classified as liquidity sweeps.',
  ict_wick_or_close:
    'ICT Wick-or-Close: Structural breaks trigger when price penetrates a confirmed swing extreme (wick or close), while distinguishing sweep-and-reclaims in the event timeline.',
  dow_swing_break:
    'Classical Dow Swing Break: Evaluates trend integrity strictly via higher-radius confirmed external swing progressions (HH+HL vs LH+LL).',
};

/**
 * Advanced causal Market Structure & Liquidity Intelligence engine building atop `analyzeMarketStructure`.
 */
export function analyzeMarketStructureIntelligence(
  bars: Bar[],
  customConfig: Partial<MarketStructureIntelConfig> = {},
  mtfHigherBars?: Bar[]
): MarketStructureIntelReport {
  const cfg: MarketStructureIntelConfig = { ...DEFAULT_STRUCTURE_INTEL_CONFIG, ...customConfig };
  const closedEnd = bars.length > 0 && bars[bars.length - 1].isClosed === false ? bars.length - 1 : bars.length;

  const internalBase = analyzeMarketStructure(bars, cfg.internalPivotRadius, mtfHigherBars);
  const externalBase = analyzeMarketStructure(bars, cfg.externalPivotRadius, mtfHigherBars);

  if (closedEnd < cfg.externalPivotRadius * 2 + 5) {
    return {
      conventionUsed: cfg.convention,
      conventionDescription: CONVENTION_DESCRIPTIONS[cfg.convention],
      bias: 'RANGING',
      regime: externalBase.regime,
      internalSwings: internalBase.swings,
      externalSwings: externalBase.swings,
      unconfirmedCandidatePivots: [],
      protectedHigh: null,
      protectedLow: null,
      events: internalBase.events,
      breakVsSweepCounts: { closeBreaks: 0, wickSweeps: 0 },
      equalHighs: [],
      equalLows: [],
      buySideLiquidity: [],
      sellSideLiquidity: [],
      fvgs: [],
      volumeImbalances: [],
      orderBlocks: [],
      breakerBlocks: [],
      mitigationBlocks: [],
      supplyZones: [],
      demandZones: [],
      inducementLevels: [],
      premiumDiscount: null,
      structureTimeline: [],
      noLookaheadGuaranteed: true,
    };
  }

  const atrSeries = calcATR(bars.slice(0, closedEnd), 14);
  const latestAtr = atrSeries[closedEnd - 1] ?? Math.max(1e-6, bars[closedEnd - 1].h - bars[closedEnd - 1].l);
  const eqTol = latestAtr * cfg.equalLevelToleranceAtrMult;

  // 1. Unconfirmed trailing candidate pivots (explicitly flagged confirmed: false)
  const unconfirmedCandidatePivots: UnconfirmedCandidatePivot[] = [];
  const candStart = Math.max(cfg.externalPivotRadius, closedEnd - cfg.externalPivotRadius);
  for (let i = candStart; i < closedEnd; i++) {
    let localH = true;
    let localL = true;
    for (let k = 1; k <= cfg.internalPivotRadius; k++) {
      if (i - k >= 0 && bars[i - k].h >= bars[i].h) localH = false;
      if (i + k < closedEnd && bars[i + k].h > bars[i].h) localH = false;
      if (i - k >= 0 && bars[i - k].l <= bars[i].l) localL = false;
      if (i + k < closedEnd && bars[i + k].l < bars[i].l) localL = false;
    }
    const rem = Math.max(1, i + cfg.externalPivotRadius - (closedEnd - 1));
    if (localH) {
      unconfirmedCandidatePivots.push({
        index: i,
        t: bars[i].t,
        price: bars[i].h,
        kind: 'HIGH',
        confirmed: false,
        barsRemainingToConfirm: rem,
      });
    }
    if (localL) {
      unconfirmedCandidatePivots.push({
        index: i,
        t: bars[i].t,
        price: bars[i].l,
        kind: 'LOW',
        confirmed: false,
        barsRemainingToConfirm: rem,
      });
    }
  }

  // 2. Convention-specific structural events + wick-sweep vs close-break separation
  const events: StructureEvent[] = [...externalBase.events];
  const structureTimeline: StructureTimelineEntry[] = [];
  let closeBreaks = 0;
  let wickSweeps = 0;

  if (cfg.convention === 'ict_wick_or_close') {
    const extHighs = externalBase.swings.filter((s) => s.kind === 'HIGH');
    const extLows = externalBase.swings.filter((s) => s.kind === 'LOW');
    for (const sh of extHighs) {
      for (let i = sh.confirmIndexSafe ?? sh.index + cfg.externalPivotRadius; i < closedEnd; i++) {
        if (bars[i].h > sh.price && bars[i].c <= sh.price && !events.some((e) => e.index === i && e.level === sh.price)) {
          events.push({
            index: i,
            t: bars[i].t,
            type: 'BOS',
            direction: 'BULLISH',
            level: sh.price,
            brokenSwingIndex: sh.index,
            evidence: `[ICT Wick-or-Close] High ${bars[i].h.toFixed(4)} breached external swing high ${sh.price.toFixed(4)} (closed ${bars[i].c.toFixed(4)})`,
          });
          break;
        }
      }
    }
    for (const sl of extLows) {
      for (let i = sl.confirmIndexSafe ?? sl.index + cfg.externalPivotRadius; i < closedEnd; i++) {
        if (bars[i].l < sl.price && bars[i].c >= sl.price && !events.some((e) => e.index === i && e.level === sl.price)) {
          events.push({
            index: i,
            t: bars[i].t,
            type: 'BOS',
            direction: 'BEARISH',
            level: sl.price,
            brokenSwingIndex: sl.index,
            evidence: `[ICT Wick-or-Close] Low ${bars[i].l.toFixed(4)} breached external swing low ${sl.price.toFixed(4)} (closed ${bars[i].c.toFixed(4)})`,
          });
          break;
        }
      }
    }
    events.sort((a, b) => a.index - b.index);
  }

  for (const ev of events) {
    if (ev.type === 'FALSE_BREAKOUT') {
      wickSweeps++;
      structureTimeline.push({
        barIndex: ev.index,
        t: ev.t,
        event: `Wick Sweep (${ev.direction}) at ${ev.level.toFixed(4)}`,
        classification: 'WICK_SWEEP',
        direction: ev.direction,
        level: ev.level,
      });
    } else {
      closeBreaks++;
      structureTimeline.push({
        barIndex: ev.index,
        t: ev.t,
        event: `${ev.type} (${ev.direction}) at ${ev.level.toFixed(4)}`,
        classification: ev.type === 'CHoCH' || ev.type === 'MSS' ? 'BIAS_SHIFT' : 'CLOSE_BREAK',
        direction: ev.direction,
        level: ev.level,
      });
    }
  }

  // 3. Protected High / Protected Low based on active trend direction
  const extHighs = externalBase.swings.filter((s) => s.kind === 'HIGH');
  const extLows = externalBase.swings.filter((s) => s.kind === 'LOW');
  const bias: MarketStructureIntelReport['bias'] =
    externalBase.regime === 'BULLISH_TREND'
      ? 'BULLISH'
      : externalBase.regime === 'BEARISH_TREND'
        ? 'BEARISH'
        : 'RANGING';
  const protectedLow = extLows.length ? extLows[extLows.length - 1] : null;
  const protectedHigh = extHighs.length ? extHighs[extHighs.length - 1] : null;

  // 4. Liquidity Pools: Equal Highs (EQH), Equal Lows (EQL), BSL, SSL + sweeps/grabs
  const equalHighs: LiquidityPoolLevel[] = [];
  const equalLows: LiquidityPoolLevel[] = [];
  const allSwingsHigh = internalBase.swings.filter((s) => s.kind === 'HIGH');
  const allSwingsLow = internalBase.swings.filter((s) => s.kind === 'LOW');

  const evaluateLiquidityStatus = (
    price: number,
    afterIdx: number,
    side: 'HIGH' | 'LOW'
  ): Pick<LiquidityPoolLevel, 'swept' | 'sweepIndex' | 'sweepType'> => {
    for (let i = afterIdx + 1; i < closedEnd; i++) {
      const b = bars[i];
      if (side === 'HIGH' && b.h > price) {
        if (b.c < price) {
          const nextBear = i + 1 < closedEnd && bars[i + 1].c < b.c;
          return {
            swept: true,
            sweepIndex: i,
            sweepType: nextBear ? 'LIQUIDITY_GRAB_REVERSAL' : 'WICK_SWEEP_RECLAIM',
          };
        }
        return { swept: true, sweepIndex: i, sweepType: 'CLOSE_RUN' };
      }
      if (side === 'LOW' && b.l < price) {
        if (b.c > price) {
          const nextBull = i + 1 < closedEnd && bars[i + 1].c > b.c;
          return {
            swept: true,
            sweepIndex: i,
            sweepType: nextBull ? 'LIQUIDITY_GRAB_REVERSAL' : 'WICK_SWEEP_RECLAIM',
          };
        }
        return { swept: true, sweepIndex: i, sweepType: 'CLOSE_RUN' };
      }
    }
    return { swept: false, sweepIndex: null, sweepType: null };
  };

  for (let i = 0; i < allSwingsHigh.length - 1; i++) {
    const a = allSwingsHigh[i];
    const b = allSwingsHigh[i + 1];
    if (b.index - a.index >= 3 && Math.abs(a.price - b.price) <= eqTol) {
      const mid = (a.price + b.price) / 2;
      const st = evaluateLiquidityStatus(Math.max(a.price, b.price), b.index + cfg.internalPivotRadius, 'HIGH');
      equalHighs.push({
        id: `eqh_${a.index}_${b.index}`,
        kind: 'EQH',
        price: Number(mid.toFixed(6)),
        anchorIndices: [a.index, b.index],
        ...st,
      });
    }
  }

  for (let i = 0; i < allSwingsLow.length - 1; i++) {
    const a = allSwingsLow[i];
    const b = allSwingsLow[i + 1];
    if (b.index - a.index >= 3 && Math.abs(a.price - b.price) <= eqTol) {
      const mid = (a.price + b.price) / 2;
      const st = evaluateLiquidityStatus(Math.min(a.price, b.price), b.index + cfg.internalPivotRadius, 'LOW');
      equalLows.push({
        id: `eql_${a.index}_${b.index}`,
        kind: 'EQL',
        price: Number(mid.toFixed(6)),
        anchorIndices: [a.index, b.index],
        ...st,
      });
    }
  }

  const buySideLiquidity: LiquidityPoolLevel[] = extHighs.slice(-6).map((h) => ({
    id: `bsl_${h.index}`,
    kind: 'BSL',
    price: Number(h.price.toFixed(6)),
    anchorIndices: [h.index],
    ...evaluateLiquidityStatus(h.price, h.index + cfg.externalPivotRadius, 'HIGH'),
  }));

  const sellSideLiquidity: LiquidityPoolLevel[] = extLows.slice(-6).map((l) => ({
    id: `ssl_${l.index}`,
    kind: 'SSL',
    price: Number(l.price.toFixed(6)),
    anchorIndices: [l.index],
    ...evaluateLiquidityStatus(l.price, l.index + cfg.externalPivotRadius, 'LOW'),
  }));

  // 5. Volume Imbalances (open-vs-prior-close gaps with thin body/wick overlap)
  const volumeImbalances: VolumeImbalanceZone[] = [];
  for (let i = 1; i < closedEnd; i++) {
    const prev = bars[i - 1];
    const cur = bars[i];
    const prevTop = Math.max(prev.o, prev.c);
    const prevBot = Math.min(prev.o, prev.c);
    const curTop = Math.max(cur.o, cur.c);
    const curBot = Math.min(cur.o, cur.c);
    if (curBot > prevTop && (curBot - prevTop) >= latestAtr * 0.08) {
      let mitigated = false;
      for (let m = i + 1; m < closedEnd; m++) {
        if (bars[m].l <= prevTop) {
          mitigated = true;
          break;
        }
      }
      volumeImbalances.push({
        index: i,
        t: cur.t,
        direction: 'BULLISH',
        low: prevTop,
        high: curBot,
        mitigated,
      });
    } else if (curTop < prevBot && (prevBot - curTop) >= latestAtr * 0.08) {
      let mitigated = false;
      for (let m = i + 1; m < closedEnd; m++) {
        if (bars[m].h >= prevBot) {
          mitigated = true;
          break;
        }
      }
      volumeImbalances.push({
        index: i,
        t: cur.t,
        direction: 'BEARISH',
        low: curTop,
        high: prevBot,
        mitigated,
      });
    }
  }

  // 6. Breaker Blocks & Mitigation Blocks (failed OBs flipped to opposing polarity)
  const breakerBlocks: FlippedBlockZone[] = [];
  const mitigationBlocks: FlippedBlockZone[] = [];
  for (const ev of externalBase.events) {
    if (ev.type !== 'BOS' && ev.type !== 'CHoCH') continue;
    const lookbackStart = Math.max(0, ev.index - 8);
    for (let k = ev.index - 1; k >= lookbackStart; k--) {
      const ob = bars[k];
      if (ev.direction === 'BULLISH' && ob.c < ob.o) {
        // Check if later closed decisively below OB low -> flipped Bearish Breaker Block
        for (let m = ev.index + 1; m < closedEnd; m++) {
          if (bars[m].c < ob.l) {
            breakerBlocks.push({
              index: k,
              t: ob.t,
              kind: 'BREAKER_BLOCK',
              direction: 'BEARISH',
              low: ob.l,
              high: ob.h,
              brokenAtIndex: m,
            });
            break;
          }
        }
        break;
      }
      if (ev.direction === 'BEARISH' && ob.c > ob.o) {
        for (let m = ev.index + 1; m < closedEnd; m++) {
          if (bars[m].c > ob.h) {
            breakerBlocks.push({
              index: k,
              t: ob.t,
              kind: 'BREAKER_BLOCK',
              direction: 'BULLISH',
              low: ob.l,
              high: ob.h,
              brokenAtIndex: m,
            });
            break;
          }
        }
        break;
      }
    }
  }

  // Mitigation blocks: failed internal swing prior to CHoCH that was breached without sweeping prior major extreme
  for (const ev of externalBase.events.filter((e) => e.type === 'CHoCH').slice(-4)) {
    const priorSw = internalBase.swings.find((s) => s.index < ev.index && s.index > ev.index - 15);
    if (priorSw) {
      mitigationBlocks.push({
        index: priorSw.index,
        t: priorSw.t,
        kind: 'MITIGATION_BLOCK',
        direction: ev.direction,
        low: bars[priorSw.index].l,
        high: bars[priorSw.index].h,
        brokenAtIndex: ev.index,
      });
    }
  }

  // 7. Supply & Demand Zones derived from impulsive departure candles
  const supplyZones: SupplyDemandZone[] = [];
  const demandZones: SupplyDemandZone[] = [];
  for (let i = 1; i < closedEnd - 1; i++) {
    const base = bars[i];
    const dep = bars[i + 1];
    const depRange = dep.h - dep.l;
    if (depRange < latestAtr * 1.45) continue;
    if (dep.c > dep.o && dep.c > base.h) {
      let mitigated = false;
      for (let m = i + 2; m < closedEnd; m++) {
        if (bars[m].l < base.l) {
          mitigated = true;
          break;
        }
      }
      demandZones.push({
        id: `demand_${i}`,
        kind: 'DEMAND',
        low: base.l,
        high: Math.max(base.o, base.c),
        originIndex: i,
        mitigated,
      });
    } else if (dep.c < dep.o && dep.c < base.l) {
      let mitigated = false;
      for (let m = i + 2; m < closedEnd; m++) {
        if (bars[m].h > base.h) {
          mitigated = true;
          break;
        }
      }
      supplyZones.push({
        id: `supply_${i}`,
        kind: 'SUPPLY',
        low: Math.min(base.o, base.c),
        high: base.h,
        originIndex: i,
        mitigated,
      });
    }
  }

  // 8. Inducement Candidates (internal swings sitting just in front of unmitigated external structure/OB)
  const inducementLevels: InducementCandidate[] = [];
  if (protectedLow && protectedHigh) {
    const recentInternal = internalBase.swings.slice(-8);
    for (const sw of recentInternal) {
      if (bias === 'BULLISH' && sw.kind === 'LOW' && sw.price > protectedLow.price) {
        const sweptBar = bars.findIndex((b, idx) => idx > sw.index + cfg.internalPivotRadius && idx < closedEnd && b.l < sw.price);
        inducementLevels.push({
          index: sw.index,
          t: sw.t,
          price: sw.price,
          kind: 'IDM_LOW',
          sweptAtIndex: sweptBar >= 0 ? sweptBar : null,
          description: `Internal higher low @ ${sw.price.toFixed(4)} sitting above protected low ${protectedLow.price.toFixed(4)}.`,
        });
      } else if (bias === 'BEARISH' && sw.kind === 'HIGH' && sw.price < protectedHigh.price) {
        const sweptBar = bars.findIndex((b, idx) => idx > sw.index + cfg.internalPivotRadius && idx < closedEnd && b.h > sw.price);
        inducementLevels.push({
          index: sw.index,
          t: sw.t,
          price: sw.price,
          kind: 'IDM_HIGH',
          sweptAtIndex: sweptBar >= 0 ? sweptBar : null,
          description: `Internal lower high @ ${sw.price.toFixed(4)} sitting below protected high ${protectedHigh.price.toFixed(4)}.`,
        });
      }
    }
  }

  // 9. Premium / Discount Equilibrium & OTE Band across latest dealing range
  let premiumDiscount: PremiumDiscountMap | null = null;
  if (extHighs.length && extLows.length) {
    const rHigh = extHighs[extHighs.length - 1].price;
    const rLow = extLows[extLows.length - 1].price;
    if (rHigh > rLow) {
      const eq = (rHigh + rLow) / 2;
      const span = rHigh - rLow;
      const curClose = bars[closedEnd - 1].c;
      const pct = ((curClose - rLow) / span) * 100;
      const currentZone: PremiumDiscountMap['currentZone'] =
        Math.abs(pct - 50) <= 5 ? 'EQUILIBRIUM' : pct > 50 ? 'PREMIUM' : 'DISCOUNT';
      const isUpswing = extHighs[extHighs.length - 1].index > extLows[extLows.length - 1].index;
      premiumDiscount = {
        rangeHigh: Number(rHigh.toFixed(6)),
        rangeLow: Number(rLow.toFixed(6)),
        equilibrium50: Number(eq.toFixed(6)),
        oteLow: Number((isUpswing ? rHigh - span * 0.786 : rLow + span * 0.618).toFixed(6)),
        oteHigh: Number((isUpswing ? rHigh - span * 0.618 : rLow + span * 0.786).toFixed(6)),
        currentZone,
        pctInRange: Number(pct.toFixed(2)),
      };
    }
  }

  return {
    conventionUsed: cfg.convention,
    conventionDescription: CONVENTION_DESCRIPTIONS[cfg.convention],
    bias,
    regime: externalBase.regime,
    internalSwings: internalBase.swings,
    externalSwings: externalBase.swings,
    unconfirmedCandidatePivots,
    protectedHigh,
    protectedLow,
    events: events.slice(-24),
    breakVsSweepCounts: { closeBreaks, wickSweeps },
    equalHighs: equalHighs.slice(-6),
    equalLows: equalLows.slice(-6),
    buySideLiquidity,
    sellSideLiquidity,
    fvgs: internalBase.fvgs,
    volumeImbalances: volumeImbalances.filter((v) => !v.mitigated).slice(-8),
    orderBlocks: externalBase.orderBlocks,
    breakerBlocks: breakerBlocks.slice(-6),
    mitigationBlocks: mitigationBlocks.slice(-6),
    supplyZones: supplyZones.filter((z) => !z.mitigated).slice(-6),
    demandZones: demandZones.filter((z) => !z.mitigated).slice(-6),
    inducementLevels: inducementLevels.slice(-6),
    premiumDiscount,
    structureTimeline: structureTimeline.slice(-24),
    noLookaheadGuaranteed: true,
  };
}

// Type guard extension helper unused outside this module
declare module '../../types/mevo.ts' {
  interface SwingPoint {
    confirmIndexSafe?: number;
  }
}
