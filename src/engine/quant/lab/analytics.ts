/**
 * MEVO Charts — Quant Research Lab Performance Analytics & Breakdown Engine
 *
 * Computes full institutional performance reports, return/drawdown curves,
 * monthly/yearly matrices, histograms, and multi-dimensional breakdowns.
 * Flags insufficient sample sizes transparently rather than emitting misleading stats.
 */

import type {
  BacktestDatasetInfo,
  BreakdownRow,
  DirectionStats,
  EquityPoint,
  ExecutionCostModel,
  GapFillPolicy,
  HistogramBin,
  IntrabarPolicy,
  MonthlyReturnCell,
  PerformanceReport,
  RiskConfig,
  RiskDecisionRecord,
  SimulatedTrade,
} from './types';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function buildHistogram(values: number[], binsCount = 12, unitSuffix = '%'): HistogramBin[] {
  if (!values.length) return [];
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (min === max) {
    return [{ label: `${min.toFixed(1)}${unitSuffix}`, min, max, count: values.length }];
  }
  const step = (max - min) / binsCount;
  const bins: HistogramBin[] = [];
  for (let i = 0; i < binsCount; i++) {
    const lo = min + i * step;
    const hi = i === binsCount - 1 ? max : lo + step;
    bins.push({
      label: `${lo.toFixed(1)}${unitSuffix}`,
      min: lo,
      max: hi,
      count: 0,
    });
  }
  for (const v of values) {
    const rawIdx = Math.floor((v - min) / step);
    const idx = Math.max(0, Math.min(binsCount - 1, rawIdx));
    bins[idx].count++;
  }
  return bins;
}

function summarizeDirection(trades: SimulatedTrade[]): DirectionStats {
  if (!trades.length) {
    return {
      trades: 0,
      winRatePct: 0,
      netPnl: 0,
      grossProfit: 0,
      grossLoss: 0,
      profitFactor: null,
      avgWin: 0,
      avgLoss: 0,
      expectancy: 0,
      expectancyR: 0,
    };
  }
  let wins = 0;
  let losses = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let netPnl = 0;
  let sumR = 0;
  for (const t of trades) {
    netPnl += t.netPnl;
    sumR += t.rMultiple;
    if (t.netPnl > 0) {
      wins++;
      grossProfit += t.netPnl;
    } else if (t.netPnl < 0) {
      losses++;
      grossLoss += Math.abs(t.netPnl);
    }
  }
  return {
    trades: trades.length,
    winRatePct: (wins / trades.length) * 100,
    netPnl,
    grossProfit,
    grossLoss,
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? null : null,
    avgWin: wins > 0 ? grossProfit / wins : 0,
    avgLoss: losses > 0 ? grossLoss / losses : 0,
    expectancy: netPnl / trades.length,
    expectancyR: sumR / trades.length,
  };
}

function buildBreakdown(
  trades: SimulatedTrade[],
  keyFn: (t: SimulatedTrade) => string,
  labelFn: (key: string) => string
): BreakdownRow[] {
  const map = new Map<string, SimulatedTrade[]>();
  for (const t of trades) {
    const k = keyFn(t);
    const list = map.get(k) || [];
    list.push(t);
    map.set(k, list);
  }
  const rows: BreakdownRow[] = [];
  for (const [key, list] of map.entries()) {
    let wins = 0;
    let gp = 0;
    let gl = 0;
    let net = 0;
    let sumRet = 0;
    let sumR = 0;
    for (const t of list) {
      net += t.netPnl;
      sumRet += t.netReturnPct;
      sumR += t.rMultiple;
      if (t.netPnl > 0) {
        wins++;
        gp += t.netPnl;
      } else if (t.netPnl < 0) {
        gl += Math.abs(t.netPnl);
      }
    }
    rows.push({
      key,
      label: labelFn(key),
      trades: list.length,
      winRatePct: (wins / list.length) * 100,
      netPnl: net,
      avgReturnPct: sumRet / list.length,
      profitFactor: gl > 0 ? gp / gl : null,
      expectancyR: sumR / list.length,
      insufficientSample: list.length < 5,
    });
  }
  rows.sort((a, b) => a.key.localeCompare(b.key));
  return rows;
}

export function buildPerformanceReport(params: {
  startingCapital: number;
  trades: SimulatedTrade[];
  equityCurve: EquityPoint[];
  riskDecisions: RiskDecisionRecord[];
  intrabarPolicy: IntrabarPolicy;
  gapFillPolicy?: GapFillPolicy;
  costModelSnapshot?: ExecutionCostModel | null;
  riskConfigSnapshot?: RiskConfig | null;
  cashFlows?: Array<{ ts: number; amount: number }>;
  datasetInfo: BacktestDatasetInfo;
  limitations: string[];
  cancelled?: boolean;
  barsProcessed?: number;
  barsTotal?: number;
}): PerformanceReport {
  const {
    startingCapital,
    trades,
    equityCurve,
    riskDecisions,
    intrabarPolicy,
    gapFillPolicy,
    costModelSnapshot,
    riskConfigSnapshot,
    cashFlows,
    datasetInfo,
    limitations,
    cancelled,
    barsProcessed,
    barsTotal,
  } = params;

  const endingEquity = equityCurve.length > 0 ? equityCurve[equityCurve.length - 1].equity : startingCapital;
  const netProfit = endingEquity - startingCapital;
  const netReturnPct = startingCapital > 0 && Number.isFinite(netProfit) ? (netProfit / startingCapital) * 100 : 0;

  let grossProfit = 0;
  let grossLoss = 0;
  let winningTrades = 0;
  let losingTrades = 0;
  let breakevenTrades = 0;
  let sumHoldBars = 0;
  let sumHoldHours = 0;
  let sumR = 0;
  let totalFees = 0;
  let totalSlippage = 0;
  let totalFunding = 0;
  let totalBorrow = 0;
  let maxConsecWins = 0;
  let maxConsecLosses = 0;
  let curW = 0;
  let curL = 0;

  for (const t of trades) {
    sumHoldBars += t.holdingBars;
    sumHoldHours += t.holdingHours;
    sumR += t.rMultiple;
    totalFees += t.fees;
    totalSlippage += t.slippageCost;
    totalFunding += t.fundingCost;
    totalBorrow += t.borrowCost;
    if (t.netPnl > 1e-8) {
      winningTrades++;
      grossProfit += t.netPnl;
      curW++;
      curL = 0;
      if (curW > maxConsecWins) maxConsecWins = curW;
    } else if (t.netPnl < -1e-8) {
      losingTrades++;
      grossLoss += Math.abs(t.netPnl);
      curL++;
      curW = 0;
      if (curL > maxConsecLosses) maxConsecLosses = curL;
    } else {
      breakevenTrades++;
      curW = 0;
      curL = 0;
    }
  }

  let peakEq = startingCapital;
  let maxDdCash = 0;
  let maxDdPct = 0;
  let sumExposure = 0;
  let maxExposure = 0;
  for (const pt of equityCurve) {
    if (pt.equity > peakEq) peakEq = pt.equity;
    const ddCash = Math.max(0, peakEq - pt.equity);
    const ddPct = peakEq > 0 ? Math.min(100, Math.max(0, (ddCash / peakEq) * 100)) : 0;
    if (ddCash > maxDdCash) maxDdCash = ddCash;
    if (ddPct > maxDdPct) maxDdPct = ddPct;
    sumExposure += Number.isFinite(pt.exposurePct) ? pt.exposurePct : 0;
    if (Number.isFinite(pt.exposurePct) && pt.exposurePct > maxExposure) maxExposure = pt.exposurePct;
  }

  // Span & annualized ratios
  const startTs = datasetInfo.startTs ?? equityCurve[0]?.ts ?? null;
  const endTs = datasetInfo.endTs ?? equityCurve[equityCurve.length - 1]?.ts ?? null;
  const spanDays = startTs != null && endTs != null && endTs > startTs ? (endTs - startTs) / 86_400_000 : 0;
  const spanYears = spanDays / 365.25;

  let cagrPct: number | null = null;
  let cagrNote = 'Requires at least 14 days of data';
  if (spanDays >= 14 && startingCapital > 0 && endingEquity > 0) {
    cagrPct = (Math.pow(endingEquity / startingCapital, 1 / spanYears) - 1) * 100;
    cagrNote = spanDays < 180 ? `Extrapolated from ${spanDays.toFixed(0)} days (interpret cautiously)` : `${spanYears.toFixed(2)} year span`;
  }

  // Equity-curve bar returns for Sharpe/Sortino
  const eqRets: number[] = [];
  for (let i = 1; i < equityCurve.length; i++) {
    const prev = equityCurve[i - 1].equity;
    if (prev > 0) eqRets.push((equityCurve[i].equity - prev) / prev);
  }
  const insufficientSampleFlags: string[] = [];
  if (trades.length < 15) {
    insufficientSampleFlags.push(`Low trade count (${trades.length}); performance ratios carry high sampling variance.`);
  }
  if (spanDays < 30) {
    insufficientSampleFlags.push(`Short data span (${spanDays.toFixed(1)} days); regime coverage is limited.`);
  }

  let sharpeRatio: number | null = null;
  let sortinoRatio: number | null = null;
  if (trades.length >= 5 && eqRets.length >= 10 && spanYears > 0) {
    const barsPerYear = eqRets.length / spanYears;
    const mean = eqRets.reduce((s, r) => s + r, 0) / eqRets.length;
    const variance = eqRets.reduce((s, r) => s + (r - mean) ** 2, 0) / (eqRets.length - 1);
    const std = Math.sqrt(variance);
    if (std > 1e-12) {
      sharpeRatio = (mean / std) * Math.sqrt(barsPerYear);
    }
    const downSq = eqRets.reduce((s, r) => (r < 0 ? s + r * r : s), 0) / eqRets.length;
    const downStd = Math.sqrt(downSq);
    if (downStd > 1e-12) {
      sortinoRatio = (mean / downStd) * Math.sqrt(barsPerYear);
    }
  } else {
    insufficientSampleFlags.push('Sharpe / Sortino suppressed: requires ≥ 5 closed trades and ≥ 10 equity bars.');
  }

  const calmarRatio = cagrPct != null && maxDdPct > 0.01 ? cagrPct / maxDdPct : null;
  const recoveryFactor = maxDdCash > 0.01 ? netProfit / maxDdCash : null;
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? null : null;
  const avgWin = winningTrades > 0 ? grossProfit / winningTrades : 0;
  const avgLoss = losingTrades > 0 ? grossLoss / losingTrades : 0;
  const payoffRatio = avgLoss > 0 ? avgWin / avgLoss : null;

  // Monthly & Yearly period returns using TRUE beginning-of-period mark-to-market equity
  const tradeCountByMonth = new Map<string, number>();
  const tradeCountByYear = new Map<number, number>();
  for (const t of trades) {
    const d = new Date(t.exitTs);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    const mk = `${y}-${String(m).padStart(2, '0')}`;
    tradeCountByMonth.set(mk, (tradeCountByMonth.get(mk) || 0) + 1);
    tradeCountByYear.set(y, (tradeCountByYear.get(y) || 0) + 1);
  }

  const flowByMonth = new Map<string, number>();
  const flowByYear = new Map<number, number>();
  if (cashFlows && cashFlows.length > 0) {
    for (const cf of cashFlows) {
      const d = new Date(cf.ts);
      const y = d.getUTCFullYear();
      const m = d.getUTCMonth() + 1;
      const mk = `${y}-${String(m).padStart(2, '0')}`;
      flowByMonth.set(mk, (flowByMonth.get(mk) || 0) + cf.amount);
      flowByYear.set(y, (flowByYear.get(y) || 0) + cf.amount);
    }
  }

  const monthEqBuckets = new Map<
    string,
    { year: number; month: number; startTs: number; endTs: number; endEq: number; firstDay: number; lastDay: number }
  >();
  const yearEqBuckets = new Map<
    number,
    { year: number; startTs: number; endTs: number; endEq: number; firstMonth: number; lastMonth: number }
  >();

  for (const pt of equityCurve) {
    const d = new Date(pt.ts);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    const mk = `${y}-${String(m).padStart(2, '0')}`;
    const mb = monthEqBuckets.get(mk);
    if (!mb) {
      monthEqBuckets.set(mk, { year: y, month: m, startTs: pt.ts, endTs: pt.ts, endEq: pt.equity, firstDay: day, lastDay: day });
    } else {
      mb.endTs = pt.ts;
      mb.endEq = pt.equity;
      mb.lastDay = Math.max(mb.lastDay, day);
    }
    const yb = yearEqBuckets.get(y);
    if (!yb) {
      yearEqBuckets.set(y, { year: y, startTs: pt.ts, endTs: pt.ts, endEq: pt.equity, firstMonth: m, lastMonth: m });
    } else {
      yb.endTs = pt.ts;
      yb.endEq = pt.equity;
      yb.lastMonth = Math.max(yb.lastMonth, m);
    }
  }

  const sortedMonths = Array.from(monthEqBuckets.values()).sort((a, b) => a.year - b.year || a.month - b.month);
  let prevMonthEq = startingCapital;
  const monthlyReturns: MonthlyReturnCell[] = sortedMonths.map((b, idx) => {
    const mk = `${b.year}-${String(b.month).padStart(2, '0')}`;
    const cashFlow = flowByMonth.get(mk) || 0;
    const startEq = prevMonthEq;
    const periodNetPnl = b.endEq - startEq - cashFlow;
    const denom = startEq + Math.max(0, cashFlow);
    const rawReturnPct = denom > 1e-6 ? (periodNetPnl / denom) * 100 : 0;
    const returnPct = Number.isFinite(rawReturnPct) ? Math.max(-100, rawReturnPct) : 0;
    const daysInMonth = new Date(Date.UTC(b.year, b.month, 0)).getUTCDate();
    const isIncompletePeriod =
      (idx === 0 && b.firstDay > 1) || (idx === sortedMonths.length - 1 && b.lastDay < daysInMonth);
    prevMonthEq = b.endEq;
    return {
      year: b.year,
      month: b.month,
      netPnl: periodNetPnl,
      returnPct,
      trades: tradeCountByMonth.get(mk) || 0,
      startEquity: startEq,
      endEquity: b.endEq,
      cashFlow,
      isIncompletePeriod,
      startTs: b.startTs,
      endTs: b.endTs,
    };
  });

  const sortedYears = Array.from(yearEqBuckets.values()).sort((a, b) => a.year - b.year);
  let prevYearEq = startingCapital;
  const yearlyReturns = sortedYears.map((b, idx) => {
    const cashFlow = flowByYear.get(b.year) || 0;
    const startEq = prevYearEq;
    const periodNetPnl = b.endEq - startEq - cashFlow;
    const denom = startEq + Math.max(0, cashFlow);
    const rawReturnPct = denom > 1e-6 ? (periodNetPnl / denom) * 100 : 0;
    const returnPct = Number.isFinite(rawReturnPct) ? Math.max(-100, rawReturnPct) : 0;
    const isIncompletePeriod =
      (idx === 0 && b.firstMonth > 1) || (idx === sortedYears.length - 1 && b.lastMonth < 12);
    prevYearEq = b.endEq;
    return {
      year: b.year,
      netPnl: periodNetPnl,
      returnPct,
      trades: tradeCountByYear.get(b.year) || 0,
      startEquity: startEq,
      endEquity: b.endEq,
      cashFlow,
      isIncompletePeriod,
    };
  });

  const rejectedOrdersCount = riskDecisions.filter((r) => !r.approved).length;
  const partialFillCount = riskDecisions.filter((r) => r.isPartialFill).length;
  const unfilledOrderCount = riskDecisions.filter((r) => (r.unfilledQty ?? 0) > 1e-10).length;
  let gapAdjustedFillCount = 0;
  for (const t of trades) {
    for (const f of t.partialFills) {
      if (f.gapAdjusted) gapAdjustedFillCount++;
    }
  }
  const longTrades = trades.filter((t) => t.side === 'LONG');
  const shortTrades = trades.filter((t) => t.side === 'SHORT');

  return {
    startingCapital,
    endingEquity,
    netProfit,
    grossProfit,
    grossLoss,
    netReturnPct,
    cumulativeReturnPct: netReturnPct,
    cagrPct,
    cagrNote,
    profitFactor,
    winRatePct: trades.length > 0 ? (winningTrades / trades.length) * 100 : 0,
    avgWin,
    avgLoss,
    payoffRatio,
    expectancy: trades.length > 0 ? netProfit / trades.length : 0,
    expectancyR: trades.length > 0 ? sumR / trades.length : 0,
    totalTrades: trades.length,
    winningTrades,
    losingTrades,
    breakevenTrades,
    avgHoldingBars: trades.length > 0 ? sumHoldBars / trades.length : 0,
    avgHoldingHours: trades.length > 0 ? sumHoldHours / trades.length : 0,
    maxDrawdownPct: maxDdPct,
    maxDrawdownCash: maxDdCash,
    recoveryFactor,
    sharpeRatio,
    sortinoRatio,
    calmarRatio,
    maxConsecutiveWins: maxConsecWins,
    maxConsecutiveLosses: maxConsecLosses,
    avgExposurePct: equityCurve.length > 0 ? sumExposure / equityCurve.length : 0,
    maxExposurePct: maxExposure,
    totalFees,
    totalSlippage,
    totalFunding,
    totalBorrow,
    rejectedOrdersCount,
    gapAdjustedFillCount,
    partialFillCount,
    unfilledOrderCount,
    longStats: summarizeDirection(longTrades),
    shortStats: summarizeDirection(shortTrades),
    equityCurve,
    monthlyReturns,
    yearlyReturns,
    returnHistogram: buildHistogram(trades.map((t) => t.netReturnPct), 12, '%'),
    breakdowns: {
      bySession: buildBreakdown(
        trades,
        (t) => t.sessionAtEntry,
        (k) => k.replace('_', ' ').toUpperCase()
      ),
      byDayOfWeek: buildBreakdown(
        trades,
        (t) => String(new Date(t.entryTs).getUTCDay()),
        (k) => DAY_NAMES[Number(k)] || k
      ),
      byHour: buildBreakdown(
        trades,
        (t) => String(new Date(t.entryTs).getUTCHours()).padStart(2, '0'),
        (k) => `${k}:00 UTC`
      ),
      byMonth: buildBreakdown(
        trades,
        (t) => String(new Date(t.entryTs).getUTCMonth()).padStart(2, '0'),
        (k) => MONTH_NAMES[Number(k)] || k
      ),
      byRegime: buildBreakdown(
        trades,
        (t) => t.regimeAtEntry,
        (k) => k.replace('_', ' ').toUpperCase()
      ),
      byInstrument: buildBreakdown(
        trades,
        (t) => t.symbol,
        (k) => k
      ),
      byDirection: buildBreakdown(
        trades,
        (t) => t.side,
        (k) => k
      ),
    },
    insufficientSampleFlags,
    trades,
    riskDecisions,
    intrabarPolicy,
    gapFillPolicy,
    costModelSnapshot,
    riskConfigSnapshot,
    limitations,
    datasetInfo,
    cancelled,
    barsProcessed,
    barsTotal,
  };
}
