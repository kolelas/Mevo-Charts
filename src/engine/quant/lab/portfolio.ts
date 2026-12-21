/**
 * MEVO Charts — Multi-Instrument & Multi-Strategy Portfolio Backtest Engine
 *
 * Aligns multiple strategy/instrument equity curves strictly on observed timestamps
 * without fabricating missing bars. Computes pairwise return correlations,
 * combined drawdown, exposure aggregation, and flags mixed quote currencies.
 */

import type { Bar } from '../../../types/mevo';
import { getDefaultCostModelForMarket } from './costsAndRisk';
import { runUniversalBacktest } from './simulator';
import type {
  CorrelationEntry,
  EquityPoint,
  ExecutionCostModel,
  IntrabarPolicy,
  PortfolioAllocation,
  PortfolioMemberResult,
  PortfolioReport,
  StrategyDefinition,
} from './types';

function inferQuoteAsset(symbol: string): string {
  const s = symbol.toUpperCase();
  if (s.endsWith('USDT')) return 'USDT';
  if (s.endsWith('USDC')) return 'USDC';
  if (s.endsWith('BUSD')) return 'BUSD';
  if (s.endsWith('FDUSD')) return 'FDUSD';
  if (s.endsWith('USD_PERP') || s.endsWith('USD')) return 'USD';
  if (s.endsWith('BTC')) return 'BTC';
  if (s.endsWith('ETH')) return 'ETH';
  return 'QUOTE';
}

function pearsonCorr(xs: number[], ys: number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 10) return null;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const mx = sumX / n;
  const my = sumY / n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    const a = xs[i] - mx;
    const b = ys[i] - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  const denom = Math.sqrt(dx * dy);
  return denom > 1e-12 ? num / denom : null;
}

export function runPortfolioBacktest(params: {
  allocations: PortfolioAllocation[];
  strategiesById: Record<string, StrategyDefinition>;
  barsByKey: Record<string, Bar[]>; // key: `${marketType}:${symbol}:${timeframe}`
  startingCapital: number;
  intrabarPolicy: IntrabarPolicy;
  costModelOverrides?: Record<string, ExecutionCostModel>;
}): PortfolioReport {
  const { allocations, strategiesById, barsByKey, startingCapital, intrabarPolicy, costModelOverrides } = params;
  const active = allocations.filter((a) => a.enabled && a.capitalWeightPct > 0);
  const weightSum = active.reduce((s, a) => s + a.capitalWeightPct, 0);

  const members: PortfolioMemberResult[] = [];
  const limitations: string[] = [
    'Portfolio aggregation combines independent sleeve equity curves on the union of observed timestamps. Missing bars are NOT fabricated.',
  ];
  const currencyWarnings: string[] = [];

  if (active.length === 0 || weightSum <= 0) {
    return {
      startingCapital,
      endingEquity: startingCapital,
      netProfit: 0,
      netReturnPct: 0,
      maxDrawdownPct: 0,
      sharpeRatio: null,
      sortinoRatio: null,
      members: [],
      combinedCurve: [],
      correlations: [],
      alignmentSummary: {
        totalTimestamps: 0,
        fullyCoveredTimestamps: 0,
        partialTimestamps: 0,
        missingObservationsNote: 'No enabled allocations with positive weight.',
      },
      currencyWarnings: [],
      limitations: ['Enable at least one portfolio allocation to execute portfolio research.'],
    };
  }

  const quoteAssets = new Set<string>();
  const curveByMember: Array<Map<number, EquityPoint>> = [];

  for (const alloc of active) {
    const strat = strategiesById[alloc.strategyId];
    const dataKey = `${alloc.marketType}:${alloc.symbol}:${alloc.timeframe}`;
    const bars = barsByKey[dataKey];
    if (!strat || !bars || bars.length < 10) {
      limitations.push(`Allocation ${alloc.symbol} (${alloc.timeframe}) skipped: missing strategy or < 10 bars loaded.`);
      continue;
    }
    const allocatedCap = startingCapital * (alloc.capitalWeightPct / weightSum);
    const quote = inferQuoteAsset(alloc.symbol);
    quoteAssets.add(quote);

    const costModel =
      costModelOverrides?.[alloc.id] ||
      getDefaultCostModelForMarket(alloc.marketType, alloc.symbol);

    const rep = runUniversalBacktest(bars, strat, {
      startingCapital: allocatedCap,
      intrabarPolicy,
      costModel,
      symbol: alloc.symbol,
      timeframe: alloc.timeframe,
      strategyId: strat.id,
      strategyName: strat.name,
    });

    const map = new Map<number, EquityPoint>();
    for (const pt of rep.equityCurve) map.set(pt.ts, pt);
    curveByMember.push(map);

    members.push({
      allocationId: alloc.id,
      strategyId: strat.id,
      strategyName: strat.name,
      symbol: alloc.symbol,
      marketType: alloc.marketType,
      timeframe: alloc.timeframe,
      quoteAsset: quote,
      allocatedCapital: allocatedCap,
      report: rep,
      contributionPnl: rep.netProfit,
      contributionPct: startingCapital > 0 ? (rep.netProfit / startingCapital) * 100 : 0,
    });
  }

  if (quoteAssets.size > 1) {
    currencyWarnings.push(
      `Mixed quote currencies detected (${Array.from(quoteAssets).join(', ')}). No live FX conversion feed is attached; values are summed directly in nominal quote units.`
    );
  }

  // Build union of actual timestamps (never synthesize artificial OHLC bars)
  const tsSet = new Set<number>();
  for (const map of curveByMember) {
    for (const t of map.keys()) tsSet.add(t);
  }
  const sortedTs = Array.from(tsSet).sort((a, b) => a - b);

  // Carry-forward ONLY previously observed equity state for portfolio valuation reporting
  const lastKnownEq = members.map((m) => m.allocatedCapital);
  const lastKnownBal = members.map((m) => m.allocatedCapital);
  const lastKnownExp = members.map(() => 0);
  const lastKnownPos = members.map(() => 0);

  let fullyCoveredTimestamps = 0;
  let partialTimestamps = 0;
  let peakEq = startingCapital;
  let maxDdPct = 0;
  const combinedCurve: EquityPoint[] = [];

  for (let i = 0; i < sortedTs.length; i++) {
    const ts = sortedTs[i];
    let presentCount = 0;
    let totalEq = 0;
    let totalBal = 0;
    let totalExpNotional = 0;
    let totalPos = 0;

    for (let m = 0; m < members.length; m++) {
      const pt = curveByMember[m].get(ts);
      if (pt) {
        presentCount++;
        lastKnownEq[m] = pt.equity;
        lastKnownBal[m] = pt.balance;
        lastKnownExp[m] = pt.exposurePct;
        lastKnownPos[m] = pt.openPositions;
      }
      totalEq += lastKnownEq[m];
      totalBal += lastKnownBal[m];
      totalExpNotional += (lastKnownExp[m] / 100) * lastKnownEq[m];
      totalPos += lastKnownPos[m];
    }

    if (presentCount === members.length) fullyCoveredTimestamps++;
    else partialTimestamps++;

    if (totalEq > peakEq) peakEq = totalEq;
    const ddPct = peakEq > 0 ? ((peakEq - totalEq) / peakEq) * 100 : 0;
    if (ddPct > maxDdPct) maxDdPct = ddPct;

    combinedCurve.push({
      barIdx: i,
      ts,
      equity: totalEq,
      balance: totalBal,
      drawdownPct: ddPct,
      exposurePct: totalEq > 0 ? (totalExpNotional / totalEq) * 100 : 0,
      openPositions: totalPos,
    });
  }

  // Pairwise return correlations ONLY on mutually observed overlapping timestamps
  const correlations: CorrelationEntry[] = [];
  for (let a = 0; a < members.length; a++) {
    for (let b = a + 1; b < members.length; b++) {
      const mapA = curveByMember[a];
      const mapB = curveByMember[b];
      const commonTs: number[] = [];
      for (const ts of mapA.keys()) {
        if (mapB.has(ts)) commonTs.push(ts);
      }
      commonTs.sort((x, y) => x - y);
      const rA: number[] = [];
      const rB: number[] = [];
      for (let k = 1; k < commonTs.length; k++) {
        const pA0 = mapA.get(commonTs[k - 1])!.equity;
        const pA1 = mapA.get(commonTs[k])!.equity;
        const pB0 = mapB.get(commonTs[k - 1])!.equity;
        const pB1 = mapB.get(commonTs[k])!.equity;
        if (pA0 > 0 && pB0 > 0) {
          rA.push((pA1 - pA0) / pA0);
          rB.push((pB1 - pB0) / pB0);
        }
      }
      correlations.push({
        a: `${members[a].symbol} · ${members[a].strategyName}`,
        b: `${members[b].symbol} · ${members[b].strategyName}`,
        correlation: pearsonCorr(rA, rB),
        overlappingBars: rA.length,
      });
    }
  }

  const endingEquity = combinedCurve.length > 0 ? combinedCurve[combinedCurve.length - 1].equity : startingCapital;
  const netProfit = endingEquity - startingCapital;
  const netReturnPct = startingCapital > 0 ? (netProfit / startingCapital) * 100 : 0;

  let sharpeRatio: number | null = null;
  let sortinoRatio: number | null = null;
  if (combinedCurve.length >= 15) {
    const spanYears =
      (combinedCurve[combinedCurve.length - 1].ts - combinedCurve[0].ts) / (365.25 * 86_400_000);
    if (spanYears > 0) {
      const rets: number[] = [];
      for (let i = 1; i < combinedCurve.length; i++) {
        const prev = combinedCurve[i - 1].equity;
        if (prev > 0) rets.push((combinedCurve[i].equity - prev) / prev);
      }
      const bpy = rets.length / spanYears;
      const mean = rets.reduce((s, r) => s + r, 0) / rets.length;
      const std = Math.sqrt(rets.reduce((s, r) => s + (r - mean) ** 2, 0) / Math.max(1, rets.length - 1));
      if (std > 1e-12) sharpeRatio = (mean / std) * Math.sqrt(bpy);
      const downStd = Math.sqrt(rets.reduce((s, r) => (r < 0 ? s + r * r : s), 0) / rets.length);
      if (downStd > 1e-12) sortinoRatio = (mean / downStd) * Math.sqrt(bpy);
    }
  }

  return {
    startingCapital,
    endingEquity,
    netProfit,
    netReturnPct,
    maxDrawdownPct: maxDdPct,
    sharpeRatio,
    sortinoRatio,
    members,
    combinedCurve,
    correlations,
    alignmentSummary: {
      totalTimestamps: sortedTs.length,
      fullyCoveredTimestamps,
      partialTimestamps,
      missingObservationsNote:
        partialTimestamps > 0
          ? `${partialTimestamps} timestamp(s) had partial coverage across sleeves; last observed equity carried forward solely for portfolio sum (no OHLC fabrication).`
          : 'All observed timestamps fully covered across active allocations.',
    },
    currencyWarnings,
    limitations,
  };
}
