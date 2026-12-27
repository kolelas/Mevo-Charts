import type { Bar } from '../../types/mevo.ts';
import { calcATR } from '../indicators.ts';

export type ChartPatternType =
  | 'head_and_shoulders'
  | 'inverse_head_and_shoulders'
  | 'double_top'
  | 'double_bottom'
  | 'triple_top'
  | 'triple_bottom'
  | 'ascending_triangle'
  | 'descending_triangle'
  | 'symmetrical_triangle'
  | 'rising_wedge'
  | 'falling_wedge'
  | 'bull_flag'
  | 'bear_flag'
  | 'bull_pennant'
  | 'bear_pennant'
  | 'rectangle_range'
  | 'trading_range'
  | 'ascending_channel'
  | 'descending_channel'
  | 'cup_and_handle'
  | 'rounded_bottom'
  | 'rounded_top'
  | 'broadening_formation';

export type ChartPatternCategory = 'reversal' | 'continuation' | 'bilateral' | 'range';
export type ChartPatternStatus = 'developing' | 'completed' | 'confirmed_breakout' | 'invalidated';

export interface ChartPatternConfig {
  pivotRadius: number;
  equalLevelTolerancePct: number;
  minPatternBars: number;
  maxPatternBars: number;
  includeDeveloping: boolean;
}

export const DEFAULT_CHART_PATTERN_CONFIG: ChartPatternConfig = {
  pivotRadius: 3,
  equalLevelTolerancePct: 1.8,
  minPatternBars: 8,
  maxPatternBars: 140,
  includeDeveloping: true,
};

export interface PatternSwingAnchor {
  index: number;
  t: number;
  price: number;
  kind: 'HIGH' | 'LOW';
  role: string;
}

export interface PatternBoundarySegment {
  label: string;
  kind: 'upper' | 'lower' | 'neckline' | 'rim' | 'pole';
  startIndex: number;
  startPrice: number;
  endIndex: number;
  endPrice: number;
}

export interface ChartPatternDetection {
  id: string;
  patternType: ChartPatternType;
  displayName: string;
  category: ChartPatternCategory;
  direction: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  status: ChartPatternStatus;
  startIndex: number;
  endIndex: number;
  confirmedAtIndex: number;
  tStart: number;
  tEnd: number;
  swingsUsed: PatternSwingAnchor[];
  boundaries: PatternBoundarySegment[];
  keyLevels: {
    resistance?: number;
    support?: number;
    neckline?: number;
    breakoutTrigger?: number;
    measuredTargetRef?: number;
  };
  invalidationLevel: number | null;
  invalidationRule: string;
  evidence: string;
  caveats: string[];
}

export interface ChartPatternScanReport {
  barCount: number;
  closedBarCount: number;
  configUsed: ChartPatternConfig;
  detections: ChartPatternDetection[];
  countsByType: Partial<Record<ChartPatternType, number>>;
  activeOrRecent: ChartPatternDetection[];
  noLookaheadGuaranteed: true;
}

interface PivotPt {
  index: number;
  t: number;
  price: number;
  kind: 'HIGH' | 'LOW';
  confirmIndex: number;
}

function extractCausalPivots(bars: Bar[], closedEnd: number, radius: number): PivotPt[] {
  const out: PivotPt[] = [];
  for (let i = radius; i < closedEnd - radius; i++) {
    let isH = true;
    let isL = true;
    const hi = bars[i].h;
    const lo = bars[i].l;
    for (let k = 1; k <= radius; k++) {
      if (bars[i - k].h >= hi || bars[i + k].h > hi) isH = false;
      if (bars[i - k].l <= lo || bars[i + k].l < lo) isL = false;
      if (!isH && !isL) break;
    }
    if (isH) {
      out.push({ index: i, t: bars[i].t, price: hi, kind: 'HIGH', confirmIndex: i + radius });
    }
    if (isL) {
      out.push({ index: i, t: bars[i].t, price: lo, kind: 'LOW', confirmIndex: i + radius });
    }
  }
  return out.sort((a, b) => a.index - b.index);
}

function fitLinearRegression(points: Array<{ x: number; y: number }>): {
  slope: number;
  intercept: number;
  rSquared: number;
  evalAt: (x: number) => number;
} {
  if (points.length < 2) {
    const y0 = points[0]?.y ?? 0;
    return { slope: 0, intercept: y0, rSquared: 0, evalAt: () => y0 };
  }
  let sx = 0;
  let sy = 0;
  for (const p of points) {
    sx += p.x;
    sy += p.y;
  }
  const mx = sx / points.length;
  const my = sy / points.length;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (const p of points) {
    const dx = p.x - mx;
    const dy = p.y - my;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const slope = denX > 1e-12 ? num / denX : 0;
  const intercept = my - slope * mx;
  const rSquared = denX > 1e-12 && denY > 1e-12 ? (num * num) / (denX * denY) : 1;
  return {
    slope,
    intercept,
    rSquared,
    evalAt: (x: number) => slope * x + intercept,
  };
}

function relDiffPct(a: number, b: number): number {
  const denom = Math.max(1e-12, (Math.abs(a) + Math.abs(b)) / 2);
  return (Math.abs(a - b) / denom) * 100;
}

function inspectOutcomeAfter(
  bars: Bar[],
  scanEnd: number,
  fromIdx: number,
  triggerPrice: number,
  direction: 'BULLISH' | 'BEARISH',
  invalidationPrice: number | null
): { status: ChartPatternStatus; breakoutIdx: number | null } {
  let breakoutIdx: number | null = null;
  for (let i = fromIdx; i < scanEnd; i++) {
    const c = bars[i].c;
    if (invalidationPrice != null) {
      if (direction === 'BULLISH' && c < invalidationPrice) {
        return { status: breakoutIdx != null ? 'confirmed_breakout' : 'invalidated', breakoutIdx };
      }
      if (direction === 'BEARISH' && c > invalidationPrice) {
        return { status: breakoutIdx != null ? 'confirmed_breakout' : 'invalidated', breakoutIdx };
      }
    }
    if (breakoutIdx == null) {
      if (direction === 'BULLISH' && c > triggerPrice) breakoutIdx = i;
      if (direction === 'BEARISH' && c < triggerPrice) breakoutIdx = i;
    }
  }
  if (breakoutIdx != null) return { status: 'confirmed_breakout', breakoutIdx };
  return { status: 'completed', breakoutIdx: null };
}

/**
 * Comprehensive geometric Chart Pattern detector covering reversals, continuations,
 * bilateral triangles/broadening structures, channels, rounded curves, and flags/pennants.
 * Enforces strict causal pivot confirmation (no pivot exists before index + pivotRadius).
 */
export function detectChartPatterns(
  bars: Bar[],
  customConfig: Partial<ChartPatternConfig> = {}
): ChartPatternScanReport {
  const cfg: ChartPatternConfig = { ...DEFAULT_CHART_PATTERN_CONFIG, ...customConfig };
  const n = bars.length;
  const closedEnd = n > 0 && bars[n - 1].isClosed === false ? n - 1 : n;

  if (closedEnd < cfg.pivotRadius * 2 + 8) {
    return {
      barCount: n,
      closedBarCount: closedEnd,
      configUsed: cfg,
      detections: [],
      countsByType: {},
      activeOrRecent: [],
      noLookaheadGuaranteed: true,
    };
  }

  const pivots = extractCausalPivots(bars, closedEnd, cfg.pivotRadius);
  const highs = pivots.filter((p) => p.kind === 'HIGH');
  const lows = pivots.filter((p) => p.kind === 'LOW');
  const atrSeries = calcATR(bars.slice(0, closedEnd), 14);
  const avgAtr = atrSeries.filter((x): x is number => x != null).reduce((s, x, _, arr) => s + x / arr.length, 0) || 1;
  const detections: ChartPatternDetection[] = [];
  const seenKeys = new Set<string>();

  const addPattern = (p: Omit<ChartPatternDetection, 'id'>) => {
    const key = `${p.patternType}_${Math.round(p.startIndex / 3)}_${Math.round(p.endIndex / 3)}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    detections.push({
      id: `${p.patternType}_${p.startIndex}_${p.endIndex}`,
      ...p,
    });
  };

  // =========================================================
  // 1. DOUBLE TOP & DOUBLE BOTTOM
  // =========================================================
  for (let i = 0; i < highs.length - 1; i++) {
    const h1 = highs[i];
    const h2 = highs[i + 1];
    const span = h2.index - h1.index;
    if (span < cfg.minPatternBars || span > cfg.maxPatternBars) continue;
    if (relDiffPct(h1.price, h2.price) > cfg.equalLevelTolerancePct) continue;
    const midLows = lows.filter((l) => l.index > h1.index && l.index < h2.index);
    if (!midLows.length) continue;
    const trough = midLows.reduce((a, b) => (b.price < a.price ? b : a));
    const peakAvg = (h1.price + h2.price) / 2;
    const height = peakAvg - trough.price;
    if (height < avgAtr * 1.2) continue;

    const confirmIdx = h2.confirmIndex;
    const outcome = inspectOutcomeAfter(bars, closedEnd, confirmIdx, trough.price, 'BEARISH', peakAvg * 1.005);
    addPattern({
      patternType: 'double_top',
      displayName: 'Double Top',
      category: 'reversal',
      direction: 'BEARISH',
      status: outcome.status,
      startIndex: h1.index,
      endIndex: outcome.breakoutIdx ?? h2.index,
      confirmedAtIndex: outcome.breakoutIdx ?? confirmIdx,
      tStart: h1.t,
      tEnd: bars[outcome.breakoutIdx ?? h2.index].t,
      swingsUsed: [
        { ...h1, role: 'Top 1' },
        { ...trough, role: 'Neckline Trough' },
        { ...h2, role: 'Top 2' },
      ],
      boundaries: [
        { label: 'Resistance', kind: 'upper', startIndex: h1.index, startPrice: peakAvg, endIndex: h2.index, endPrice: peakAvg },
        { label: 'Neckline', kind: 'neckline', startIndex: trough.index, startPrice: trough.price, endIndex: h2.confirmIndex, endPrice: trough.price },
      ],
      keyLevels: {
        resistance: Number(peakAvg.toFixed(6)),
        neckline: Number(trough.price.toFixed(6)),
        breakoutTrigger: Number(trough.price.toFixed(6)),
        measuredTargetRef: Number((trough.price - height).toFixed(6)),
      },
      invalidationLevel: Number((Math.max(h1.price, h2.price) * 1.005).toFixed(6)),
      invalidationRule: `Close decisively above twin peak high ${(Math.max(h1.price, h2.price)).toFixed(4)}`,
      evidence: `Twin swing highs at ${h1.price.toFixed(4)} & ${h2.price.toFixed(4)} (${relDiffPct(h1.price, h2.price).toFixed(2)}% delta) separated by trough ${trough.price.toFixed(4)}.`,
      caveats: ['Pattern completes only on confirmed close below neckline; unconfirmed double tops often resolve as flat ranges.'],
    });
  }

  for (let i = 0; i < lows.length - 1; i++) {
    const l1 = lows[i];
    const l2 = lows[i + 1];
    const span = l2.index - l1.index;
    if (span < cfg.minPatternBars || span > cfg.maxPatternBars) continue;
    if (relDiffPct(l1.price, l2.price) > cfg.equalLevelTolerancePct) continue;
    const midHighs = highs.filter((h) => h.index > l1.index && h.index < l2.index);
    if (!midHighs.length) continue;
    const crest = midHighs.reduce((a, b) => (b.price > a.price ? b : a));
    const troughAvg = (l1.price + l2.price) / 2;
    const height = crest.price - troughAvg;
    if (height < avgAtr * 1.2) continue;

    const confirmIdx = l2.confirmIndex;
    const outcome = inspectOutcomeAfter(bars, closedEnd, confirmIdx, crest.price, 'BULLISH', troughAvg * 0.995);
    addPattern({
      patternType: 'double_bottom',
      displayName: 'Double Bottom',
      category: 'reversal',
      direction: 'BULLISH',
      status: outcome.status,
      startIndex: l1.index,
      endIndex: outcome.breakoutIdx ?? l2.index,
      confirmedAtIndex: outcome.breakoutIdx ?? confirmIdx,
      tStart: l1.t,
      tEnd: bars[outcome.breakoutIdx ?? l2.index].t,
      swingsUsed: [
        { ...l1, role: 'Bottom 1' },
        { ...crest, role: 'Neckline Crest' },
        { ...l2, role: 'Bottom 2' },
      ],
      boundaries: [
        { label: 'Support', kind: 'lower', startIndex: l1.index, startPrice: troughAvg, endIndex: l2.index, endPrice: troughAvg },
        { label: 'Neckline', kind: 'neckline', startIndex: crest.index, startPrice: crest.price, endIndex: l2.confirmIndex, endPrice: crest.price },
      ],
      keyLevels: {
        support: Number(troughAvg.toFixed(6)),
        neckline: Number(crest.price.toFixed(6)),
        breakoutTrigger: Number(crest.price.toFixed(6)),
        measuredTargetRef: Number((crest.price + height).toFixed(6)),
      },
      invalidationLevel: Number((Math.min(l1.price, l2.price) * 0.995).toFixed(6)),
      invalidationRule: `Close decisively below twin bottom low ${Math.min(l1.price, l2.price).toFixed(4)}`,
      evidence: `Twin swing lows at ${l1.price.toFixed(4)} & ${l2.price.toFixed(4)} (${relDiffPct(l1.price, l2.price).toFixed(2)}% delta) separated by crest ${crest.price.toFixed(4)}.`,
      caveats: ['Wait for close above neckline before treating reversal as confirmed.'],
    });
  }

  // =========================================================
  // 2. TRIPLE TOP & TRIPLE BOTTOM
  // =========================================================
  for (let i = 0; i < highs.length - 2; i++) {
    const h1 = highs[i];
    const h2 = highs[i + 1];
    const h3 = highs[i + 2];
    const span = h3.index - h1.index;
    if (span < cfg.minPatternBars || span > cfg.maxPatternBars) continue;
    if (
      relDiffPct(h1.price, h2.price) > cfg.equalLevelTolerancePct * 1.2 ||
      relDiffPct(h2.price, h3.price) > cfg.equalLevelTolerancePct * 1.2
    ) {
      continue;
    }
    const midLows = lows.filter((l) => l.index > h1.index && l.index < h3.index);
    if (midLows.length < 2) continue;
    const neckline = Math.min(...midLows.map((l) => l.price));
    const peakAvg = (h1.price + h2.price + h3.price) / 3;
    const height = peakAvg - neckline;
    if (height < avgAtr * 1.2) continue;
    const outcome = inspectOutcomeAfter(bars, closedEnd, h3.confirmIndex, neckline, 'BEARISH', peakAvg * 1.005);
    addPattern({
      patternType: 'triple_top',
      displayName: 'Triple Top',
      category: 'reversal',
      direction: 'BEARISH',
      status: outcome.status,
      startIndex: h1.index,
      endIndex: outcome.breakoutIdx ?? h3.index,
      confirmedAtIndex: outcome.breakoutIdx ?? h3.confirmIndex,
      tStart: h1.t,
      tEnd: bars[outcome.breakoutIdx ?? h3.index].t,
      swingsUsed: [
        { ...h1, role: 'Top 1' },
        { ...h2, role: 'Top 2' },
        { ...h3, role: 'Top 3' },
      ],
      boundaries: [
        { label: 'Triple Top Ceiling', kind: 'upper', startIndex: h1.index, startPrice: peakAvg, endIndex: h3.index, endPrice: peakAvg },
        { label: 'Neckline', kind: 'neckline', startIndex: h1.index, startPrice: neckline, endIndex: h3.index, endPrice: neckline },
      ],
      keyLevels: {
        resistance: Number(peakAvg.toFixed(6)),
        neckline: Number(neckline.toFixed(6)),
        breakoutTrigger: Number(neckline.toFixed(6)),
        measuredTargetRef: Number((neckline - height).toFixed(6)),
      },
      invalidationLevel: Number((Math.max(h1.price, h2.price, h3.price) * 1.005).toFixed(6)),
      invalidationRule: `Close above resistance ceiling ${peakAvg.toFixed(4)} breaks triple-top thesis into range breakout.`,
      evidence: `Three comparable peaks (${h1.price.toFixed(4)}, ${h2.price.toFixed(4)}, ${h3.price.toFixed(4)}) with support neckline at ${neckline.toFixed(4)}.`,
      caveats: ['Three tests weaken resistance if volume expands into Top 3—breakdown confirmation is essential.'],
    });
  }

  for (let i = 0; i < lows.length - 2; i++) {
    const l1 = lows[i];
    const l2 = lows[i + 1];
    const l3 = lows[i + 2];
    const span = l3.index - l1.index;
    if (span < cfg.minPatternBars || span > cfg.maxPatternBars) continue;
    if (
      relDiffPct(l1.price, l2.price) > cfg.equalLevelTolerancePct * 1.2 ||
      relDiffPct(l2.price, l3.price) > cfg.equalLevelTolerancePct * 1.2
    ) {
      continue;
    }
    const midHighs = highs.filter((h) => h.index > l1.index && h.index < l3.index);
    if (midHighs.length < 2) continue;
    const neckline = Math.max(...midHighs.map((h) => h.price));
    const troughAvg = (l1.price + l2.price + l3.price) / 3;
    const height = neckline - troughAvg;
    if (height < avgAtr * 1.2) continue;
    const outcome = inspectOutcomeAfter(bars, closedEnd, l3.confirmIndex, neckline, 'BULLISH', troughAvg * 0.995);
    addPattern({
      patternType: 'triple_bottom',
      displayName: 'Triple Bottom',
      category: 'reversal',
      direction: 'BULLISH',
      status: outcome.status,
      startIndex: l1.index,
      endIndex: outcome.breakoutIdx ?? l3.index,
      confirmedAtIndex: outcome.breakoutIdx ?? l3.confirmIndex,
      tStart: l1.t,
      tEnd: bars[outcome.breakoutIdx ?? l3.index].t,
      swingsUsed: [
        { ...l1, role: 'Bottom 1' },
        { ...l2, role: 'Bottom 2' },
        { ...l3, role: 'Bottom 3' },
      ],
      boundaries: [
        { label: 'Triple Bottom Floor', kind: 'lower', startIndex: l1.index, startPrice: troughAvg, endIndex: l3.index, endPrice: troughAvg },
        { label: 'Neckline', kind: 'neckline', startIndex: l1.index, startPrice: neckline, endIndex: l3.index, endPrice: neckline },
      ],
      keyLevels: {
        support: Number(troughAvg.toFixed(6)),
        neckline: Number(neckline.toFixed(6)),
        breakoutTrigger: Number(neckline.toFixed(6)),
        measuredTargetRef: Number((neckline + height).toFixed(6)),
      },
      invalidationLevel: Number((Math.min(l1.price, l2.price, l3.price) * 0.995).toFixed(6)),
      invalidationRule: `Close below support floor ${troughAvg.toFixed(4)} invalidates triple bottom.`,
      evidence: `Three comparable lows (${l1.price.toFixed(4)}, ${l2.price.toFixed(4)}, ${l3.price.toFixed(4)}) beneath resistance neckline ${neckline.toFixed(4)}.`,
      caveats: ['Triple bottoms inside strong downtrends can become continuation bases; confirm above neckline.'],
    });
  }

  // =========================================================
  // 3. HEAD & SHOULDERS / INVERSE HEAD & SHOULDERS
  // =========================================================
  for (let i = 0; i < highs.length - 2; i++) {
    const ls = highs[i];
    const head = highs[i + 1];
    const rs = highs[i + 2];
    const span = rs.index - ls.index;
    if (span < 10 || span > cfg.maxPatternBars) continue;
    if (head.price <= ls.price * 1.004 || head.price <= rs.price * 1.004) continue;
    if (relDiffPct(ls.price, rs.price) > cfg.equalLevelTolerancePct * 2.2) continue;
    const t1List = lows.filter((l) => l.index > ls.index && l.index < head.index);
    const t2List = lows.filter((l) => l.index > head.index && l.index < rs.index);
    if (!t1List.length || !t2List.length) continue;
    const t1 = t1List.reduce((a, b) => (b.price < a.price ? b : a));
    const t2 = t2List.reduce((a, b) => (b.price < a.price ? b : a));
    const neckSlope = (t2.price - t1.price) / Math.max(1, t2.index - t1.index);
    const neckAtRs = t1.price + neckSlope * (rs.index - t1.index);
    const height = head.price - (t1.price + t2.price) / 2;
    if (height < avgAtr * 1.5) continue;

    const outcome = inspectOutcomeAfter(bars, closedEnd, rs.confirmIndex, neckAtRs, 'BEARISH', head.price);
    addPattern({
      patternType: 'head_and_shoulders',
      displayName: 'Head & Shoulders',
      category: 'reversal',
      direction: 'BEARISH',
      status: outcome.status,
      startIndex: ls.index,
      endIndex: outcome.breakoutIdx ?? rs.index,
      confirmedAtIndex: outcome.breakoutIdx ?? rs.confirmIndex,
      tStart: ls.t,
      tEnd: bars[outcome.breakoutIdx ?? rs.index].t,
      swingsUsed: [
        { ...ls, role: 'Left Shoulder' },
        { ...t1, role: 'Neckline Left' },
        { ...head, role: 'Head' },
        { ...t2, role: 'Neckline Right' },
        { ...rs, role: 'Right Shoulder' },
      ],
      boundaries: [
        { label: 'Neckline', kind: 'neckline', startIndex: t1.index, startPrice: t1.price, endIndex: rs.index, endPrice: neckAtRs },
      ],
      keyLevels: {
        resistance: Number(head.price.toFixed(6)),
        neckline: Number(neckAtRs.toFixed(6)),
        breakoutTrigger: Number(neckAtRs.toFixed(6)),
        measuredTargetRef: Number((neckAtRs - height).toFixed(6)),
      },
      invalidationLevel: Number(rs.price.toFixed(6)),
      invalidationRule: `Close above Right Shoulder (${rs.price.toFixed(4)}) or Head (${head.price.toFixed(4)}) invalidates bearish H&S.`,
      evidence: `LS=${ls.price.toFixed(4)}, Head=${head.price.toFixed(4)}, RS=${rs.price.toFixed(4)} with neckline ${t1.price.toFixed(4)}->${t2.price.toFixed(4)}.`,
      caveats: ['Right-shoulder failure often breaks trend only on decisive close below neckline.'],
    });
  }

  for (let i = 0; i < lows.length - 2; i++) {
    const ls = lows[i];
    const head = lows[i + 1];
    const rs = lows[i + 2];
    const span = rs.index - ls.index;
    if (span < 10 || span > cfg.maxPatternBars) continue;
    if (head.price >= ls.price * 0.996 || head.price >= rs.price * 0.996) continue;
    if (relDiffPct(ls.price, rs.price) > cfg.equalLevelTolerancePct * 2.2) continue;
    const p1List = highs.filter((h) => h.index > ls.index && h.index < head.index);
    const p2List = highs.filter((h) => h.index > head.index && h.index < rs.index);
    if (!p1List.length || !p2List.length) continue;
    const p1 = p1List.reduce((a, b) => (b.price > a.price ? b : a));
    const p2 = p2List.reduce((a, b) => (b.price > a.price ? b : a));
    const neckSlope = (p2.price - p1.price) / Math.max(1, p2.index - p1.index);
    const neckAtRs = p1.price + neckSlope * (rs.index - p1.index);
    const height = (p1.price + p2.price) / 2 - head.price;
    if (height < avgAtr * 1.5) continue;

    const outcome = inspectOutcomeAfter(bars, closedEnd, rs.confirmIndex, neckAtRs, 'BULLISH', head.price);
    addPattern({
      patternType: 'inverse_head_and_shoulders',
      displayName: 'Inverse Head & Shoulders',
      category: 'reversal',
      direction: 'BULLISH',
      status: outcome.status,
      startIndex: ls.index,
      endIndex: outcome.breakoutIdx ?? rs.index,
      confirmedAtIndex: outcome.breakoutIdx ?? rs.confirmIndex,
      tStart: ls.t,
      tEnd: bars[outcome.breakoutIdx ?? rs.index].t,
      swingsUsed: [
        { ...ls, role: 'Left Shoulder' },
        { ...p1, role: 'Neckline Left' },
        { ...head, role: 'Head' },
        { ...p2, role: 'Neckline Right' },
        { ...rs, role: 'Right Shoulder' },
      ],
      boundaries: [
        { label: 'Neckline', kind: 'neckline', startIndex: p1.index, startPrice: p1.price, endIndex: rs.index, endPrice: neckAtRs },
      ],
      keyLevels: {
        support: Number(head.price.toFixed(6)),
        neckline: Number(neckAtRs.toFixed(6)),
        breakoutTrigger: Number(neckAtRs.toFixed(6)),
        measuredTargetRef: Number((neckAtRs + height).toFixed(6)),
      },
      invalidationLevel: Number(rs.price.toFixed(6)),
      invalidationRule: `Close below Right Shoulder (${rs.price.toFixed(4)}) invalidates Inverse H&S.`,
      evidence: `LS=${ls.price.toFixed(4)}, Head=${head.price.toFixed(4)}, RS=${rs.price.toFixed(4)} with neckline ${p1.price.toFixed(4)}->${p2.price.toFixed(4)}.`,
      caveats: ['Confirmation requires close above the neckline with expanding participation.'],
    });
  }

  // =========================================================
  // 4. TRIANGLES, WEDGES, CHANNELS, RECTANGLE, BROADENING
  // =========================================================
  const stride = Math.max(4, Math.floor((closedEnd - 18) / 14));
  for (let winStart = 0; winStart <= closedEnd - 16; winStart += stride) {
    const winEnd = Math.min(closedEnd - 1, winStart + 36);
    const wHighs = highs.filter((p) => p.index >= winStart && p.confirmIndex <= winEnd);
    const wLows = lows.filter((p) => p.index >= winStart && p.confirmIndex <= winEnd);
    if (wHighs.length < 2 || wLows.length < 2) continue;

    const uReg = fitLinearRegression(wHighs.map((p) => ({ x: p.index, y: p.price })));
    const lReg = fitLinearRegression(wLows.map((p) => ({ x: p.index, y: p.price })));
    const xStart = Math.min(wHighs[0].index, wLows[0].index);
    const xEnd = Math.max(wHighs[wHighs.length - 1].index, wLows[wLows.length - 1].index);
    const spanBars = Math.max(1, xEnd - xStart);
    if (spanBars < cfg.minPatternBars) continue;

    const u0 = uReg.evalAt(xStart);
    const u1 = uReg.evalAt(xEnd);
    const l0 = lReg.evalAt(xStart);
    const l1 = lReg.evalAt(xEnd);
    if (u1 <= l1 || u0 <= l0) continue;

    const midPrice = Math.max(1e-12, (u0 + l0) / 2);
    const uPctSlope = ((u1 - u0) / midPrice) * 100;
    const lPctSlope = ((l1 - l0) / midPrice) * 100;
    const width0 = u0 - l0;
    const width1 = u1 - l1;
    const converging = width1 < width0 * 0.78;
    const widening = width1 > width0 * 1.25;
    const flatTol = 0.65; // % change across boundary

    const lastConfirm = Math.max(
      wHighs[wHighs.length - 1].confirmIndex,
      wLows[wLows.length - 1].confirmIndex
    );

    const commonBoundaries: PatternBoundarySegment[] = [
      { label: 'Upper Boundary', kind: 'upper', startIndex: xStart, startPrice: u0, endIndex: xEnd, endPrice: u1 },
      { label: 'Lower Boundary', kind: 'lower', startIndex: xStart, startPrice: l0, endIndex: xEnd, endPrice: l1 },
    ];
    const anchors: PatternSwingAnchor[] = [
      ...wHighs.slice(0, 3).map((h, idx) => ({ ...h, role: `Upper ${idx + 1}` })),
      ...wLows.slice(0, 3).map((l, idx) => ({ ...l, role: `Lower ${idx + 1}` })),
    ].sort((a, b) => a.index - b.index);

    // 4a. Triangles
    if (Math.abs(uPctSlope) <= flatTol && lPctSlope > flatTol && converging) {
      const outcome = inspectOutcomeAfter(bars, closedEnd, lastConfirm, u1, 'BULLISH', l1);
      addPattern({
        patternType: 'ascending_triangle',
        displayName: 'Ascending Triangle',
        category: 'continuation',
        direction: 'BULLISH',
        status: outcome.status,
        startIndex: xStart,
        endIndex: outcome.breakoutIdx ?? xEnd,
        confirmedAtIndex: outcome.breakoutIdx ?? lastConfirm,
        tStart: bars[xStart].t,
        tEnd: bars[outcome.breakoutIdx ?? xEnd].t,
        swingsUsed: anchors,
        boundaries: commonBoundaries,
        keyLevels: {
          resistance: Number(u1.toFixed(6)),
          support: Number(l1.toFixed(6)),
          breakoutTrigger: Number(u1.toFixed(6)),
          measuredTargetRef: Number((u1 + width0).toFixed(6)),
        },
        invalidationLevel: Number(l1.toFixed(6)),
        invalidationRule: `Close below rising lower trendline ${l1.toFixed(4)} breaks ascending triangle.`,
        evidence: `Flat upper ceiling (${uPctSlope.toFixed(2)}% slope) met by rising lows (+${lPctSlope.toFixed(2)}% slope).`,
        caveats: ['Can resolve downward if broader HTF regime is strongly bearish.'],
      });
    } else if (uPctSlope < -flatTol && Math.abs(lPctSlope) <= flatTol && converging) {
      const outcome = inspectOutcomeAfter(bars, closedEnd, lastConfirm, l1, 'BEARISH', u1);
      addPattern({
        patternType: 'descending_triangle',
        displayName: 'Descending Triangle',
        category: 'continuation',
        direction: 'BEARISH',
        status: outcome.status,
        startIndex: xStart,
        endIndex: outcome.breakoutIdx ?? xEnd,
        confirmedAtIndex: outcome.breakoutIdx ?? lastConfirm,
        tStart: bars[xStart].t,
        tEnd: bars[outcome.breakoutIdx ?? xEnd].t,
        swingsUsed: anchors,
        boundaries: commonBoundaries,
        keyLevels: {
          resistance: Number(u1.toFixed(6)),
          support: Number(l1.toFixed(6)),
          breakoutTrigger: Number(l1.toFixed(6)),
          measuredTargetRef: Number((l1 - width0).toFixed(6)),
        },
        invalidationLevel: Number(u1.toFixed(6)),
        invalidationRule: `Close above falling upper supply line ${u1.toFixed(4)} invalidates descending triangle.`,
        evidence: `Falling highs (${uPctSlope.toFixed(2)}%) compressing into flat support (${lPctSlope.toFixed(2)}%).`,
        caveats: ['Horizontal support can absorb supply and squeeze upward if reclaimed.'],
      });
    } else if (uPctSlope < -flatTol && lPctSlope > flatTol && converging) {
      addPattern({
        patternType: 'symmetrical_triangle',
        displayName: 'Symmetrical Triangle',
        category: 'bilateral',
        direction: 'NEUTRAL',
        status: 'completed',
        startIndex: xStart,
        endIndex: xEnd,
        confirmedAtIndex: lastConfirm,
        tStart: bars[xStart].t,
        tEnd: bars[xEnd].t,
        swingsUsed: anchors,
        boundaries: commonBoundaries,
        keyLevels: {
          resistance: Number(u1.toFixed(6)),
          support: Number(l1.toFixed(6)),
        },
        invalidationLevel: null,
        invalidationRule: 'Bilateral pattern; wait for closed breakout beyond upper or lower boundary.',
        evidence: `Lower highs (${uPctSlope.toFixed(2)}%) converging with higher lows (+${lPctSlope.toFixed(2)}%).`,
        caveats: ['Directionally neutral until close occurs outside converging trendlines.'],
      });
    } else if (uPctSlope > flatTol && lPctSlope > flatTol && converging && lPctSlope > uPctSlope * 1.15) {
      // 4b. Rising Wedge (both rising, lower steeper, converging)
      const outcome = inspectOutcomeAfter(bars, closedEnd, lastConfirm, l1, 'BEARISH', u1);
      addPattern({
        patternType: 'rising_wedge',
        displayName: 'Rising Wedge',
        category: 'reversal',
        direction: 'BEARISH',
        status: outcome.status,
        startIndex: xStart,
        endIndex: outcome.breakoutIdx ?? xEnd,
        confirmedAtIndex: outcome.breakoutIdx ?? lastConfirm,
        tStart: bars[xStart].t,
        tEnd: bars[outcome.breakoutIdx ?? xEnd].t,
        swingsUsed: anchors,
        boundaries: commonBoundaries,
        keyLevels: {
          resistance: Number(u1.toFixed(6)),
          support: Number(l1.toFixed(6)),
          breakoutTrigger: Number(l1.toFixed(6)),
          measuredTargetRef: Number(l0.toFixed(6)),
        },
        invalidationLevel: Number(u1.toFixed(6)),
        invalidationRule: `Close above upper wedge resistance ${u1.toFixed(4)} negates bearish breakdown expectation.`,
        evidence: `Ascending converging lines (lower +${lPctSlope.toFixed(2)}% steeper than upper +${uPctSlope.toFixed(2)}%).`,
        caveats: ['Strong momentum markets can break out through the upper boundary of rising wedges.'],
      });
    } else if (uPctSlope < -flatTol && lPctSlope < -flatTol && converging && Math.abs(uPctSlope) > Math.abs(lPctSlope) * 1.15) {
      // 4c. Falling Wedge (both falling, upper steeper, converging)
      const outcome = inspectOutcomeAfter(bars, closedEnd, lastConfirm, u1, 'BULLISH', l1);
      addPattern({
        patternType: 'falling_wedge',
        displayName: 'Falling Wedge',
        category: 'reversal',
        direction: 'BULLISH',
        status: outcome.status,
        startIndex: xStart,
        endIndex: outcome.breakoutIdx ?? xEnd,
        confirmedAtIndex: outcome.breakoutIdx ?? lastConfirm,
        tStart: bars[xStart].t,
        tEnd: bars[outcome.breakoutIdx ?? xEnd].t,
        swingsUsed: anchors,
        boundaries: commonBoundaries,
        keyLevels: {
          resistance: Number(u1.toFixed(6)),
          support: Number(l1.toFixed(6)),
          breakoutTrigger: Number(u1.toFixed(6)),
          measuredTargetRef: Number(u0.toFixed(6)),
        },
        invalidationLevel: Number(l1.toFixed(6)),
        invalidationRule: `Close below lower wedge support ${l1.toFixed(4)} invalidates falling wedge reversal.`,
        evidence: `Descending converging lines (upper ${uPctSlope.toFixed(2)}% steeper than lower ${lPctSlope.toFixed(2)}%).`,
        caveats: ['Confirm upside breakout past upper descending trendline.'],
      });
    } else if (widening && uPctSlope > flatTol * 0.5 && lPctSlope < -flatTol * 0.5) {
      // 4d. Broadening Formation (Megaphone)
      addPattern({
        patternType: 'broadening_formation',
        displayName: 'Broadening Formation',
        category: 'bilateral',
        direction: 'NEUTRAL',
        status: 'completed',
        startIndex: xStart,
        endIndex: xEnd,
        confirmedAtIndex: lastConfirm,
        tStart: bars[xStart].t,
        tEnd: bars[xEnd].t,
        swingsUsed: anchors,
        boundaries: commonBoundaries,
        keyLevels: {
          resistance: Number(u1.toFixed(6)),
          support: Number(l1.toFixed(6)),
        },
        invalidationLevel: null,
        invalidationRule: 'Bilateral expanding volatility structure; fakeouts are common past boundaries.',
        evidence: `Diverging boundaries widening by ${((width1 / width0 - 1) * 100).toFixed(1)}% across ${spanBars} bars.`,
        caveats: ['Expanding highs and lows increase stop-sweep risk at both boundaries.'],
      });
    } else if (
      Math.abs(uPctSlope) <= flatTol &&
      Math.abs(lPctSlope) <= flatTol &&
      Math.abs(width1 / width0 - 1) <= 0.35
    ) {
      // 4e. Rectangle / Trading Range
      const pType: ChartPatternType = spanBars >= 20 ? 'trading_range' : 'rectangle_range';
      addPattern({
        patternType: pType,
        displayName: pType === 'trading_range' ? 'Trading Range' : 'Rectangle Consolidation',
        category: 'range',
        direction: 'NEUTRAL',
        status: 'completed',
        startIndex: xStart,
        endIndex: xEnd,
        confirmedAtIndex: lastConfirm,
        tStart: bars[xStart].t,
        tEnd: bars[xEnd].t,
        swingsUsed: anchors,
        boundaries: commonBoundaries,
        keyLevels: {
          resistance: Number(((u0 + u1) / 2).toFixed(6)),
          support: Number(((l0 + l1) / 2).toFixed(6)),
        },
        invalidationLevel: null,
        invalidationRule: 'Await sustained close outside horizontal ceiling/floor.',
        evidence: `Horizontal balance box between ${((l0 + l1) / 2).toFixed(4)} and ${((u0 + u1) / 2).toFixed(4)} (${spanBars} bars).`,
        caveats: ['Range boundaries frequently experience shallow sweep traps before true expansion.'],
      });
    } else if (Math.abs(uPctSlope - lPctSlope) <= Math.max(0.8, Math.abs(uPctSlope) * 0.45)) {
      // 4f. Parallel Ascending / Descending Channels
      if (uPctSlope > flatTol && lPctSlope > flatTol) {
        addPattern({
          patternType: 'ascending_channel',
          displayName: 'Ascending Channel',
          category: 'continuation',
          direction: 'BULLISH',
          status: 'completed',
          startIndex: xStart,
          endIndex: xEnd,
          confirmedAtIndex: lastConfirm,
          tStart: bars[xStart].t,
          tEnd: bars[xEnd].t,
          swingsUsed: anchors,
          boundaries: commonBoundaries,
          keyLevels: { resistance: Number(u1.toFixed(6)), support: Number(l1.toFixed(6)) },
          invalidationLevel: Number(l1.toFixed(6)),
          invalidationRule: `Close below ascending lower channel boundary ${l1.toFixed(4)} signals trend break.`,
          evidence: `Parallel rising boundaries (+${uPctSlope.toFixed(2)}% / +${lPctSlope.toFixed(2)}%).`,
          caveats: ['Ascending channels can break downward if momentum fades at upper rail.'],
        });
      } else if (uPctSlope < -flatTol && lPctSlope < -flatTol) {
        addPattern({
          patternType: 'descending_channel',
          displayName: 'Descending Channel',
          category: 'continuation',
          direction: 'BEARISH',
          status: 'completed',
          startIndex: xStart,
          endIndex: xEnd,
          confirmedAtIndex: lastConfirm,
          tStart: bars[xStart].t,
          tEnd: bars[xEnd].t,
          swingsUsed: anchors,
          boundaries: commonBoundaries,
          keyLevels: { resistance: Number(u1.toFixed(6)), support: Number(l1.toFixed(6)) },
          invalidationLevel: Number(u1.toFixed(6)),
          invalidationRule: `Close above descending upper channel rail ${u1.toFixed(4)} shifts structure bullish.`,
          evidence: `Parallel falling boundaries (${uPctSlope.toFixed(2)}% / ${lPctSlope.toFixed(2)}%).`,
          caveats: ['Bullish breakout above upper rail is common once lower-rail momentum diverges.'],
        });
      }
    }
  }

  // =========================================================
  // 5. BULL FLAG, BEAR FLAG, BULL PENNANT, BEAR PENNANT
  // =========================================================
  for (let i = 14; i < closedEnd - 3; i += 4) {
    const poleLookback = 6;
    const poleStart = i - poleLookback;
    const consStart = i;
    const consEnd = Math.min(closedEnd - 1, i + 8);
    if (consEnd - consStart < 5) continue;

    const poleMove = bars[consStart].c - bars[poleStart].o;
    const poleMovePct = bars[poleStart].o > 0 ? (poleMove / bars[poleStart].o) * 100 : 0;
    const poleHeight = Math.abs(poleMove);
    if (poleHeight < avgAtr * 2.2 || Math.abs(poleMovePct) < 2.0) continue;

    const consSlice = bars.slice(consStart + 1, consEnd + 1);
    const consHighs = consSlice.map((b, k) => ({ x: consStart + 1 + k, y: b.h }));
    const consLows = consSlice.map((b, k) => ({ x: consStart + 1 + k, y: b.l }));
    const uReg = fitLinearRegression(consHighs);
    const lReg = fitLinearRegression(consLows);
    const maxCons = Math.max(...consSlice.map((b) => b.h));
    const minCons = Math.min(...consSlice.map((b) => b.l));
    const consRange = maxCons - minCons;
    const startW = Math.max(1e-12, uReg.evalAt(consStart + 1) - lReg.evalAt(consStart + 1));
    const endW = Math.max(1e-12, uReg.evalAt(consEnd) - lReg.evalAt(consEnd));

    if (poleMove > 0 && minCons > bars[poleStart].o + poleHeight * 0.45 && consRange <= poleHeight * 0.58) {
      const converging = endW < startW * 0.65 && uReg.slope < 0 && lReg.slope > 0;
      const isFlagChannel = uReg.slope <= 0 && lReg.slope <= 0.1 * Math.abs(uReg.slope || 1);
      if (converging || isFlagChannel) {
        const pType: ChartPatternType = converging ? 'bull_pennant' : 'bull_flag';
        const trigger = uReg.evalAt(consEnd);
        const outcome = inspectOutcomeAfter(bars, closedEnd, consEnd, trigger, 'BULLISH', minCons * 0.995);
        addPattern({
          patternType: pType,
          displayName: pType === 'bull_pennant' ? 'Bull Pennant' : 'Bull Flag',
          category: 'continuation',
          direction: 'BULLISH',
          status: outcome.status,
          startIndex: poleStart,
          endIndex: outcome.breakoutIdx ?? consEnd,
          confirmedAtIndex: outcome.breakoutIdx ?? consEnd,
          tStart: bars[poleStart].t,
          tEnd: bars[outcome.breakoutIdx ?? consEnd].t,
          swingsUsed: [
            { index: poleStart, t: bars[poleStart].t, price: bars[poleStart].l, kind: 'LOW', role: 'Flagpole Base' },
            { index: consStart, t: bars[consStart].t, price: bars[consStart].h, kind: 'HIGH', role: 'Flagpole Top' },
          ],
          boundaries: [
            { label: 'Flagpole', kind: 'pole', startIndex: poleStart, startPrice: bars[poleStart].o, endIndex: consStart, endPrice: bars[consStart].c },
            { label: 'Upper Rail', kind: 'upper', startIndex: consStart + 1, startPrice: uReg.evalAt(consStart + 1), endIndex: consEnd, endPrice: trigger },
            { label: 'Lower Rail', kind: 'lower', startIndex: consStart + 1, startPrice: lReg.evalAt(consStart + 1), endIndex: consEnd, endPrice: lReg.evalAt(consEnd) },
          ],
          keyLevels: {
            resistance: Number(trigger.toFixed(6)),
            support: Number(minCons.toFixed(6)),
            breakoutTrigger: Number(trigger.toFixed(6)),
            measuredTargetRef: Number((trigger + poleHeight).toFixed(6)),
          },
          invalidationLevel: Number((minCons * 0.995).toFixed(6)),
          invalidationRule: `Close below flag/pennant low ${minCons.toFixed(4)} negates bullish continuation.`,
          evidence: `+${poleMovePct.toFixed(2)}% impulse pole followed by shallow ${(consRange / poleHeight * 100).toFixed(0)}% consolidation.`,
          caveats: ['Continuation fails rapidly if consolidation retraces >50-60% of the impulse pole.'],
        });
      }
    } else if (poleMove < 0 && maxCons < bars[poleStart].o - poleHeight * 0.45 && consRange <= poleHeight * 0.58) {
      const converging = endW < startW * 0.65 && uReg.slope < 0 && lReg.slope > 0;
      const isFlagChannel = lReg.slope >= 0 && uReg.slope >= -0.1 * Math.abs(lReg.slope || 1);
      if (converging || isFlagChannel) {
        const pType: ChartPatternType = converging ? 'bear_pennant' : 'bear_flag';
        const trigger = lReg.evalAt(consEnd);
        const outcome = inspectOutcomeAfter(bars, closedEnd, consEnd, trigger, 'BEARISH', maxCons * 1.005);
        addPattern({
          patternType: pType,
          displayName: pType === 'bear_pennant' ? 'Bear Pennant' : 'Bear Flag',
          category: 'continuation',
          direction: 'BEARISH',
          status: outcome.status,
          startIndex: poleStart,
          endIndex: outcome.breakoutIdx ?? consEnd,
          confirmedAtIndex: outcome.breakoutIdx ?? consEnd,
          tStart: bars[poleStart].t,
          tEnd: bars[outcome.breakoutIdx ?? consEnd].t,
          swingsUsed: [
            { index: poleStart, t: bars[poleStart].t, price: bars[poleStart].h, kind: 'HIGH', role: 'Flagpole Top' },
            { index: consStart, t: bars[consStart].t, price: bars[consStart].l, kind: 'LOW', role: 'Flagpole Base' },
          ],
          boundaries: [
            { label: 'Flagpole', kind: 'pole', startIndex: poleStart, startPrice: bars[poleStart].o, endIndex: consStart, endPrice: bars[consStart].c },
            { label: 'Upper Rail', kind: 'upper', startIndex: consStart + 1, startPrice: uReg.evalAt(consStart + 1), endIndex: consEnd, endPrice: uReg.evalAt(consEnd) },
            { label: 'Lower Rail', kind: 'lower', startIndex: consStart + 1, startPrice: lReg.evalAt(consStart + 1), endIndex: consEnd, endPrice: trigger },
          ],
          keyLevels: {
            resistance: Number(maxCons.toFixed(6)),
            support: Number(trigger.toFixed(6)),
            breakoutTrigger: Number(trigger.toFixed(6)),
            measuredTargetRef: Number((trigger - poleHeight).toFixed(6)),
          },
          invalidationLevel: Number((maxCons * 1.005).toFixed(6)),
          invalidationRule: `Close above flag/pennant high ${maxCons.toFixed(4)} negates bearish continuation.`,
          evidence: `${poleMovePct.toFixed(2)}% selloff pole followed by ${(consRange / poleHeight * 100).toFixed(0)}% counter-drift pause.`,
          caveats: ['Dead-cat bounces reclaiming >55% of pole height invalidate the bear flag.'],
        });
      }
    }
  }

  // =========================================================
  // 6. CUP & HANDLE, ROUNDED BOTTOM, ROUNDED TOP
  // =========================================================
  for (let i = 0; i < highs.length - 1; i++) {
    const leftRim = highs[i];
    const rightRim = highs[i + 1];
    const span = rightRim.index - leftRim.index;
    if (span < 16 || span > cfg.maxPatternBars) continue;
    if (relDiffPct(leftRim.price, rightRim.price) > cfg.equalLevelTolerancePct * 2.0) continue;

    const bowlBars = bars.slice(leftRim.index, rightRim.index + 1);
    const bowlLow = Math.min(...bowlBars.map((b) => b.l));
    const rimAvg = (leftRim.price + rightRim.price) / 2;
    const cupDepth = rimAvg - bowlLow;
    if (cupDepth < avgAtr * 2.2) continue;

    const midQuarterBars = bowlBars.slice(Math.floor(bowlBars.length * 0.25), Math.ceil(bowlBars.length * 0.75));
    const midLow = Math.min(...midQuarterBars.map((b) => b.l));
    // U-shape check: lowest trough occurs in central half, not sharp single-bar V spike
    if (Math.abs(midLow - bowlLow) > cupDepth * 0.12) continue;

    // Look strictly causally for a shallow handle pullback after rightRim
    const handleEnd = Math.min(closedEnd - 1, rightRim.index + Math.max(5, Math.floor(span * 0.35)));
    if (handleEnd > rightRim.index + 3) {
      const hSlice = bars.slice(rightRim.index + 1, handleEnd + 1);
      const hLow = Math.min(...hSlice.map((b) => b.l));
      const handleRetrace = rimAvg - hLow;
      if (handleRetrace > 0 && handleRetrace <= cupDepth * 0.48) {
        const outcome = inspectOutcomeAfter(bars, closedEnd, handleEnd, rimAvg, 'BULLISH', hLow * 0.995);
        addPattern({
          patternType: 'cup_and_handle',
          displayName: 'Cup & Handle',
          category: 'continuation',
          direction: 'BULLISH',
          status: outcome.status,
          startIndex: leftRim.index,
          endIndex: outcome.breakoutIdx ?? handleEnd,
          confirmedAtIndex: outcome.breakoutIdx ?? handleEnd,
          tStart: leftRim.t,
          tEnd: bars[outcome.breakoutIdx ?? handleEnd].t,
          swingsUsed: [
            { ...leftRim, role: 'Left Cup Rim' },
            { ...rightRim, role: 'Right Cup Rim' },
          ],
          boundaries: [
            { label: 'Cup Rim Breakout', kind: 'rim', startIndex: leftRim.index, startPrice: leftRim.price, endIndex: handleEnd, endPrice: rimAvg },
          ],
          keyLevels: {
            resistance: Number(rimAvg.toFixed(6)),
            support: Number(hLow.toFixed(6)),
            breakoutTrigger: Number(rimAvg.toFixed(6)),
            measuredTargetRef: Number((rimAvg + cupDepth).toFixed(6)),
          },
          invalidationLevel: Number(hLow.toFixed(6)),
          invalidationRule: `Handle breakdown below ${hLow.toFixed(4)} (>50% cup depth) invalidates setup.`,
          evidence: `Rounded U-cup (${leftRim.price.toFixed(4)} -> ${bowlLow.toFixed(4)} -> ${rightRim.price.toFixed(4)}) + ${(handleRetrace / cupDepth * 100).toFixed(0)}% handle pullback.`,
          caveats: ['Shallow handles (<38% depth) with volume contraction before breakout exhibit cleaner geometry.'],
        });
        continue;
      }
    }

    addPattern({
      patternType: 'rounded_bottom',
      displayName: 'Rounded Bottom',
      category: 'reversal',
      direction: 'BULLISH',
      status: 'completed',
      startIndex: leftRim.index,
      endIndex: rightRim.index,
      confirmedAtIndex: rightRim.confirmIndex,
      tStart: leftRim.t,
      tEnd: rightRim.t,
      swingsUsed: [
        { ...leftRim, role: 'Left Rim' },
        { ...rightRim, role: 'Right Rim' },
      ],
      boundaries: [
        { label: 'Rim Resistance', kind: 'rim', startIndex: leftRim.index, startPrice: leftRim.price, endIndex: rightRim.index, endPrice: rightRim.price },
      ],
      keyLevels: {
        resistance: Number(rimAvg.toFixed(6)),
        support: Number(bowlLow.toFixed(6)),
        breakoutTrigger: Number(rimAvg.toFixed(6)),
        measuredTargetRef: Number((rimAvg + cupDepth).toFixed(6)),
      },
      invalidationLevel: Number(bowlLow.toFixed(6)),
      invalidationRule: `Loss of saucer base ${bowlLow.toFixed(4)} negates accumulation saucer.`,
      evidence: `Smooth U-shaped trough to ${bowlLow.toFixed(4)} between rims near ${rimAvg.toFixed(4)}.`,
      caveats: ['Requires close above rim resistance to confirm bullish breakout.'],
    });
  }

  for (let i = 0; i < lows.length - 1; i++) {
    const leftBase = lows[i];
    const rightBase = lows[i + 1];
    const span = rightBase.index - leftBase.index;
    if (span < 16 || span > cfg.maxPatternBars) continue;
    if (relDiffPct(leftBase.price, rightBase.price) > cfg.equalLevelTolerancePct * 2.0) continue;

    const domeBars = bars.slice(leftBase.index, rightBase.index + 1);
    const domeHigh = Math.max(...domeBars.map((b) => b.h));
    const baseAvg = (leftBase.price + rightBase.price) / 2;
    const domeHeight = domeHigh - baseAvg;
    if (domeHeight < avgAtr * 2.2) continue;

    const midQuarterBars = domeBars.slice(Math.floor(domeBars.length * 0.25), Math.ceil(domeBars.length * 0.75));
    const midHigh = Math.max(...midQuarterBars.map((b) => b.h));
    if (Math.abs(domeHigh - midHigh) > domeHeight * 0.12) continue;

    const outcome = inspectOutcomeAfter(bars, closedEnd, rightBase.confirmIndex, baseAvg, 'BEARISH', domeHigh);
    addPattern({
      patternType: 'rounded_top',
      displayName: 'Rounded Top',
      category: 'reversal',
      direction: 'BEARISH',
      status: outcome.status,
      startIndex: leftBase.index,
      endIndex: outcome.breakoutIdx ?? rightBase.index,
      confirmedAtIndex: outcome.breakoutIdx ?? rightBase.confirmIndex,
      tStart: leftBase.t,
      tEnd: bars[outcome.breakoutIdx ?? rightBase.index].t,
      swingsUsed: [
        { ...leftBase, role: 'Left Base' },
        { ...rightBase, role: 'Right Base' },
      ],
      boundaries: [
        { label: 'Base Neckline', kind: 'neckline', startIndex: leftBase.index, startPrice: leftBase.price, endIndex: rightBase.index, endPrice: rightBase.price },
      ],
      keyLevels: {
        support: Number(baseAvg.toFixed(6)),
        resistance: Number(domeHigh.toFixed(6)),
        breakoutTrigger: Number(baseAvg.toFixed(6)),
        measuredTargetRef: Number((baseAvg - domeHeight).toFixed(6)),
      },
      invalidationLevel: Number(domeHigh.toFixed(6)),
      invalidationRule: `Close above rounded crest ${domeHigh.toFixed(4)} negates bearish dome breakdown.`,
      evidence: `Gradual inverted-U dome peaking at ${domeHigh.toFixed(4)} over neckline ${baseAvg.toFixed(4)}.`,
      caveats: ['Gradual distribution domes require neckline breakdown confirmation.'],
    });
  }

  detections.sort((a, b) => a.endIndex - b.endIndex);

  const countsByType: Partial<Record<ChartPatternType, number>> = {};
  for (const d of detections) {
    countsByType[d.patternType] = (countsByType[d.patternType] ?? 0) + 1;
  }

  const recentThreshold = Math.max(0, closedEnd - 30);
  const activeOrRecent = detections.filter((d) => d.endIndex >= recentThreshold || d.status === 'developing').slice(-10);

  return {
    barCount: n,
    closedBarCount: closedEnd,
    configUsed: cfg,
    detections,
    countsByType,
    activeOrRecent,
    noLookaheadGuaranteed: true,
  };
}
