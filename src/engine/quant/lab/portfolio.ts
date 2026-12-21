/**
 * MEVO Charts — Multi-Instrument & Multi-Strategy Shared-Account Portfolio Engine
 *
 * Performs chronological shared-account portfolio simulation across multiple
 * strategy/instrument sleeves on the union of observed closed-bar timestamps
 * without fabricating missing bars or FX rates. Enforces combined exposure,
 * max concurrent positions, max leverage, daily-loss and drawdown circuit
 * breakers, logs portfolio-level risk decisions, and reports standalone vs
 * portfolio-constrained sleeve performance.
 */

import type { Bar } from '../../../types/mevo';
import { buildPerformanceReport } from './analytics';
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
  PortfolioRiskConfig,
  RiskDecisionRecord,
  SimulatedTrade,
  StrategyDefinition,
} from './types';

export const DEFAULT_PORTFOLIO_RISK_CONFIG: PortfolioRiskConfig = {
  maxCombinedExposurePct: 100,
  maxConcurrentPositions: 5,
  maxLeverage: 1,
  maxDailyLossPct: null,
  maxDrawdownPct: null,
  baseCurrency: 'USDT',
};

export interface FxRatePoint {
  ts: number;
  rate: number;
}

function inferQuoteAsset(symbol: string): string {
  const s = symbol.toUpperCase();
  if (s.endsWith('USDT')) return 'USDT';
  if (s.endsWith('USDC')) return 'USDC';
  if (s.endsWith('BUSD')) return 'BUSD';
  if (s.endsWith('FDUSD')) return 'FDUSD';
  if (s.endsWith('USD_PERP') || s.endsWith('USD')) return 'USD';
  if (s.endsWith('EUR')) return 'EUR';
  if (s.endsWith('GBP')) return 'GBP';
  if (s.endsWith('JPY')) return 'JPY';
  if (s.endsWith('ZAR')) return 'ZAR';
  if (s.endsWith('BTC')) return 'BTC';
  if (s.endsWith('ETH')) return 'ETH';
  return 'UNKNOWN';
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

/** Strict causal lookup: returns latest FX rate with point.ts <= ts, or null. */
function lookupCausalFxRate(
  series: FxRatePoint[] | undefined,
  ts: number
): number | null {
  if (!series || series.length === 0) return null;
  let lo = 0;
  let hi = series.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid].ts <= ts) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (best < 0) return null;
  const r = series[best].rate;
  return Number.isFinite(r) && r > 0 ? r : null;
}

function resolveFxPairSeries(
  quote: string,
  base: string,
  fxRatesByPair?: Record<string, FxRatePoint[]>
): { series: FxRatePoint[]; inverted: boolean } | null {
  if (!fxRatesByPair) return null;
  const q = quote.toUpperCase();
  const b = base.toUpperCase();
  const directKey = `${q}/${b}`;
  const directCompact = `${q}${b}`;
  if (fxRatesByPair[directKey]?.length) {
    return {
      series: fxRatesByPair[directKey].slice().sort((x, y) => x.ts - y.ts),
      inverted: false,
    };
  }
  if (fxRatesByPair[directCompact]?.length) {
    return {
      series: fxRatesByPair[directCompact].slice().sort((x, y) => x.ts - y.ts),
      inverted: false,
    };
  }
  const invKey = `${b}/${q}`;
  const invCompact = `${b}${q}`;
  if (fxRatesByPair[invKey]?.length) {
    return {
      series: fxRatesByPair[invKey].slice().sort((x, y) => x.ts - y.ts),
      inverted: true,
    };
  }
  if (fxRatesByPair[invCompact]?.length) {
    return {
      series: fxRatesByPair[invCompact].slice().sort((x, y) => x.ts - y.ts),
      inverted: true,
    };
  }
  return null;
}

interface SleevePrep {
  alloc: PortfolioAllocation;
  strategy: StrategyDefinition;
  bars: Bar[];
  barCloseByTs: Map<number, number>;
  quoteAsset: string;
  allocatedCapital: number;
  costModel: ExecutionCostModel;
  standaloneReport: ReturnType<typeof runUniversalBacktest>;
  standaloneCurveByTs: Map<number, EquityPoint>;
  fxLookup: { series: FxRatePoint[]; inverted: boolean } | null;
  hasMissingFx: boolean;
}

interface OpenPortfolioPosition {
  memberIdx: number;
  trade: SimulatedTrade;
  notionalInBase: number;
  entryFxRate: number;
  entryClosePx: number;
}

export function runPortfolioBacktest(params: {
  allocations: PortfolioAllocation[];
  strategiesById: Record<string, StrategyDefinition>;
  barsByKey: Record<string, Bar[]>; // key: `${marketType}:${symbol}:${timeframe}`
  startingCapital: number;
  intrabarPolicy: IntrabarPolicy;
  costModelOverrides?: Record<string, ExecutionCostModel>;
  portfolioRiskConfig?: Partial<PortfolioRiskConfig>;
  /** Optional historical FX rate series keyed by 'QUOTE/BASE' or 'QUOTEBASE' (e.g. 'EUR/USD'). Never fabricated. */
  fxRatesByPair?: Record<string, FxRatePoint[]>;
}): PortfolioReport {
  const {
    allocations,
    strategiesById,
    barsByKey,
    startingCapital,
    intrabarPolicy,
    costModelOverrides,
    portfolioRiskConfig,
    fxRatesByPair,
  } = params;

  const riskCfg: PortfolioRiskConfig = {
    maxCombinedExposurePct: Math.max(
      1,
      portfolioRiskConfig?.maxCombinedExposurePct ?? DEFAULT_PORTFOLIO_RISK_CONFIG.maxCombinedExposurePct
    ),
    maxConcurrentPositions: Math.max(
      1,
      Math.round(portfolioRiskConfig?.maxConcurrentPositions ?? DEFAULT_PORTFOLIO_RISK_CONFIG.maxConcurrentPositions)
    ),
    maxLeverage: Math.max(
      0.1,
      portfolioRiskConfig?.maxLeverage ?? DEFAULT_PORTFOLIO_RISK_CONFIG.maxLeverage
    ),
    maxDailyLossPct:
      portfolioRiskConfig?.maxDailyLossPct != null && portfolioRiskConfig.maxDailyLossPct > 0
        ? portfolioRiskConfig.maxDailyLossPct
        : null,
    maxDrawdownPct:
      portfolioRiskConfig?.maxDrawdownPct != null && portfolioRiskConfig.maxDrawdownPct > 0
        ? portfolioRiskConfig.maxDrawdownPct
        : null,
    baseCurrency: (portfolioRiskConfig?.baseCurrency || DEFAULT_PORTFOLIO_RISK_CONFIG.baseCurrency).toUpperCase(),
  };

  const active = allocations.filter((a) => a.enabled && a.capitalWeightPct > 0);
  const weightSum = active.reduce((s, a) => s + a.capitalWeightPct, 0);

  const limitations: string[] = [
    'Shared-account chronological portfolio simulation evaluates sleeve candidate signals on observed closed-bar timestamps and enforces combined exposure, leverage, position-count, daily-loss, and drawdown limits on the shared equity pool.',
    'Candidate trades are generated per-sleeve first using each sleeve’s allocated weight, then gated chronologically by shared-account risk checks; mid-bar dynamic resizing from live portfolio equity is not simulated.',
    'Missing timestamps are NOT fabricated; mark-to-market uses only the latest previously observed closed bar price for open positions.',
  ];
  const currencyWarnings: string[] = [];
  const fxNotes: string[] = [];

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
      sharedAccountMode: true,
      portfolioRiskConfig: riskCfg,
      peakLeverageUsed: 0,
      maxMarginUtilizationPct: 0,
      portfolioRejectedCount: 0,
      portfolioRiskDecisions: [],
      fxStatus: 'single_currency',
      fxNotes: [],
      currencyWarnings: [],
      limitations: ['Enable at least one portfolio allocation to execute portfolio research.'],
    };
  }

  const sleeves: SleevePrep[] = [];
  const quoteAssets = new Set<string>();
  let anyConverted = false;
  let anyMissingFx = false;

  for (const alloc of active) {
    const strat = strategiesById[alloc.strategyId];
    const dataKey = `${alloc.marketType}:${alloc.symbol}:${alloc.timeframe}`;
    const rawBars = barsByKey[dataKey];
    if (!strat || !rawBars || rawBars.length < 10) {
      limitations.push(
        `Allocation ${alloc.symbol} (${alloc.timeframe}) skipped: missing strategy or < 10 bars loaded.`
      );
      continue;
    }
    const closedBars =
      rawBars.length > 0 && rawBars[rawBars.length - 1].isClosed === false
        ? rawBars.slice(0, -1)
        : rawBars;
    if (closedBars.length < 10) {
      limitations.push(`Allocation ${alloc.symbol} (${alloc.timeframe}) skipped: < 10 closed bars.`);
      continue;
    }

    const allocatedCap = startingCapital * (alloc.capitalWeightPct / weightSum);
    const quote = inferQuoteAsset(alloc.symbol);
    quoteAssets.add(quote);

    const costModel =
      costModelOverrides?.[alloc.id] ||
      getDefaultCostModelForMarket(alloc.marketType, alloc.symbol);

    const standaloneReport = runUniversalBacktest(closedBars, strat, {
      startingCapital: allocatedCap,
      intrabarPolicy,
      costModel,
      symbol: alloc.symbol,
      timeframe: alloc.timeframe,
      strategyId: strat.id,
      strategyName: strat.name,
    });

    const barCloseByTs = new Map<number, number>();
    for (const b of closedBars) barCloseByTs.set(b.t, b.c);

    const standaloneCurveByTs = new Map<number, EquityPoint>();
    for (const pt of standaloneReport.equityCurve) standaloneCurveByTs.set(pt.ts, pt);

    let fxLookup: SleevePrep['fxLookup'] = null;
    let hasMissingFx = false;
    if (quote !== riskCfg.baseCurrency) {
      fxLookup = resolveFxPairSeries(quote, riskCfg.baseCurrency, fxRatesByPair);
      if (fxLookup) {
        anyConverted = true;
        fxNotes.push(
          `Causal timestamp-aligned FX conversion configured for ${quote} → ${riskCfg.baseCurrency}${fxLookup.inverted ? ' (inverted pair)' : ''}.`
        );
      } else {
        hasMissingFx = true;
        anyMissingFx = true;
        fxNotes.push(
          `No timestamp-aligned FX rate series provided for ${quote} → ${riskCfg.baseCurrency}; values are treated nominally without inventing an FX rate.`
        );
      }
    }

    sleeves.push({
      alloc,
      strategy: strat,
      bars: closedBars,
      barCloseByTs,
      quoteAsset: quote,
      allocatedCapital: allocatedCap,
      costModel,
      standaloneReport,
      standaloneCurveByTs,
      fxLookup,
      hasMissingFx,
    });
  }

  let fxStatus: PortfolioReport['fxStatus'] = 'single_currency';
  if (quoteAssets.size > 1 || anyMissingFx || anyConverted) {
    if (anyMissingFx) {
      fxStatus = 'mixed_nominal';
      currencyWarnings.push(
        `Mixed or non-base quote currencies detected (${Array.from(quoteAssets).join(', ')}; base ${riskCfg.baseCurrency}). Missing FX series are NOT fabricated; unmapped sleeves are summed nominally.`
      );
    } else if (anyConverted) {
      fxStatus = 'aligned';
    }
  }

  // Union of all observed closed-bar timestamps (never synthesizing artificial bars)
  const tsSet = new Set<number>();
  for (const s of sleeves) {
    for (const t of s.barCloseByTs.keys()) tsSet.add(t);
  }
  const sortedTs = Array.from(tsSet).sort((a, b) => a - b);

  // Index candidate trades by entryTs across all sleeves
  const entriesByTs = new Map<number, Array<{ memberIdx: number; trade: SimulatedTrade }>>();
  for (let m = 0; m < sleeves.length; m++) {
    for (const tr of sleeves[m].standaloneReport.trades) {
      const list = entriesByTs.get(tr.entryTs) || [];
      list.push({ memberIdx: m, trade: tr });
      entriesByTs.set(tr.entryTs, list);
    }
  }

  // Shared-account chronological simulation state
  let cashBalance = startingCapital;
  let peakEquity = startingCapital;
  let maxDdPct = 0;
  let peakLeverageUsed = 0;
  let maxMarginUtilizationPct = 0;
  let portfolioRejectedCount = 0;
  let currentDayKey = -1;
  let dailyStartEquity = startingCapital;

  const openPositions: OpenPortfolioPosition[] = [];
  const lastCloseByMember = sleeves.map((s) => s.bars[0]?.c ?? 0);
  const lastKnownStandaloneEq = sleeves.map((s) => s.allocatedCapital);
  const acceptedTradesByMember: SimulatedTrade[][] = sleeves.map(() => []);
  const rejectedCountByMember: number[] = sleeves.map(() => 0);
  const realizedPnlByMember: number[] = sleeves.map(() => 0);
  const sleeveCurvePoints: EquityPoint[][] = sleeves.map(() => []);
  const sleevePeakEq = sleeves.map((s) => s.allocatedCapital);
  const portfolioRiskDecisions: RiskDecisionRecord[] = [];
  const combinedCurve: EquityPoint[] = [];

  let fullyCoveredTimestamps = 0;
  let partialTimestamps = 0;

  const getFxAt = (memberIdx: number, ts: number): number => {
    const s = sleeves[memberIdx];
    if (!s.fxLookup) return 1;
    const raw = lookupCausalFxRate(s.fxLookup.series, ts);
    if (raw == null) return 1;
    return s.fxLookup.inverted ? 1 / raw : raw;
  };

  for (let i = 0; i < sortedTs.length; i++) {
    const ts = sortedTs[i];
    const dayKey = Math.floor(ts / 86_400_000);
    let presentCount = 0;

    for (let m = 0; m < sleeves.length; m++) {
      const c = sleeves[m].barCloseByTs.get(ts);
      if (c != null) {
        presentCount++;
        lastCloseByMember[m] = c;
      }
      const sp = sleeves[m].standaloneCurveByTs.get(ts);
      if (sp) lastKnownStandaloneEq[m] = sp.equity;
    }

    if (presentCount === sleeves.length) fullyCoveredTimestamps++;
    else partialTimestamps++;

    // 1. Settle any open portfolio positions exiting at or before `ts`
    for (let k = openPositions.length - 1; k >= 0; k--) {
      const pos = openPositions[k];
      if (pos.trade.exitTs <= ts) {
        const fxExit = getFxAt(pos.memberIdx, pos.trade.exitTs);
        const realizedBasePnl = pos.trade.netPnl * fxExit;
        cashBalance += realizedBasePnl;
        realizedPnlByMember[pos.memberIdx] += realizedBasePnl;
        acceptedTradesByMember[pos.memberIdx].push(
          fxExit === 1 ? pos.trade : { ...pos.trade, netPnl: realizedBasePnl }
        );
        openPositions.splice(k, 1);
      }
    }

    // 2. Compute mark-to-market unrealized P&L & combined exposure
    let unrealizedTotal = 0;
    let combinedNotional = 0;
    const memberUnrealized = new Array<number>(sleeves.length).fill(0);
    const memberExposureNotional = new Array<number>(sleeves.length).fill(0);
    const memberOpenPos = new Array<number>(sleeves.length).fill(0);

    for (const pos of openPositions) {
      const px = lastCloseByMember[pos.memberIdx] || pos.trade.entryPx;
      const mult = sleeves[pos.memberIdx].costModel.contractMultiplier || 1;
      const dir = pos.trade.side === 'LONG' ? 1 : -1;
      const fxNow = getFxAt(pos.memberIdx, ts);
      const mtmPnl = (px - pos.trade.entryPx) * pos.trade.qty * mult * dir * fxNow;
      unrealizedTotal += mtmPnl;
      memberUnrealized[pos.memberIdx] += mtmPnl;
      const liveNotional = Math.abs(px * pos.trade.qty * mult * fxNow);
      combinedNotional += liveNotional;
      memberExposureNotional[pos.memberIdx] += liveNotional;
      memberOpenPos[pos.memberIdx]++;
    }

    let accountEquity = cashBalance + unrealizedTotal;
    if (dayKey !== currentDayKey) {
      currentDayKey = dayKey;
      dailyStartEquity = Math.max(1e-6, accountEquity);
    }

    const dailyLossPct =
      dailyStartEquity > 0 ? Math.max(0, ((dailyStartEquity - accountEquity) / dailyStartEquity) * 100) : 0;
    const currentDdPct = peakEquity > 0 ? Math.max(0, ((peakEquity - accountEquity) / peakEquity) * 100) : 0;

    // 3. Evaluate candidate entries occurring at `ts` under shared portfolio risk rules
    const candidates = entriesByTs.get(ts);
    if (candidates && candidates.length > 0) {
      for (const cand of candidates) {
        const s = sleeves[cand.memberIdx];
        const fxEntry = getFxAt(cand.memberIdx, ts);
        const tradeNotional = Math.abs(cand.trade.initialNotional * fxEntry);
        const projectedNotional = combinedNotional + tradeNotional;
        const safeEquity = Math.max(1e-6, accountEquity);
        const projectedExposurePct = (projectedNotional / safeEquity) * 100;
        const projectedLeverage = projectedNotional / safeEquity;

        let rejectReason: string | null = null;
        if (riskCfg.maxDrawdownPct != null && currentDdPct >= riskCfg.maxDrawdownPct) {
          rejectReason = `Portfolio drawdown circuit breaker active (${currentDdPct.toFixed(2)}% >= ${riskCfg.maxDrawdownPct.toFixed(2)}%)`;
        } else if (riskCfg.maxDailyLossPct != null && dailyLossPct >= riskCfg.maxDailyLossPct) {
          rejectReason = `Portfolio daily-loss breaker active (${dailyLossPct.toFixed(2)}% >= ${riskCfg.maxDailyLossPct.toFixed(2)}%)`;
        } else if (accountEquity <= 0) {
          rejectReason = 'Portfolio equity depleted (<= 0)';
        } else if (openPositions.length >= riskCfg.maxConcurrentPositions) {
          rejectReason = `Max portfolio concurrent positions reached (${openPositions.length}/${riskCfg.maxConcurrentPositions})`;
        } else if (projectedLeverage > riskCfg.maxLeverage + 1e-9) {
          rejectReason = `Max portfolio leverage exceeded (${projectedLeverage.toFixed(2)}x > ${riskCfg.maxLeverage.toFixed(2)}x)`;
        } else if (projectedExposurePct > riskCfg.maxCombinedExposurePct + 1e-6) {
          rejectReason = `Max combined exposure exceeded (${projectedExposurePct.toFixed(1)}% > ${riskCfg.maxCombinedExposurePct.toFixed(1)}%)`;
        }

        if (rejectReason) {
          portfolioRejectedCount++;
          rejectedCountByMember[cand.memberIdx]++;
          if (portfolioRiskDecisions.length < 500) {
            portfolioRiskDecisions.push({
              barIdx: i,
              ts,
              symbol: s.alloc.symbol,
              side: cand.trade.side,
              approved: false,
              reason: rejectReason,
              requestedQty: cand.trade.qty,
              approvedQty: 0,
              equityAtCheck: accountEquity,
            });
          }
          continue;
        }

        openPositions.push({
          memberIdx: cand.memberIdx,
          trade: cand.trade,
          notionalInBase: tradeNotional,
          entryFxRate: fxEntry,
          entryClosePx: lastCloseByMember[cand.memberIdx] || cand.trade.entryPx,
        });
        combinedNotional += tradeNotional;
        memberExposureNotional[cand.memberIdx] += tradeNotional;
        memberOpenPos[cand.memberIdx]++;
        if (portfolioRiskDecisions.length < 500) {
          portfolioRiskDecisions.push({
            barIdx: i,
            ts,
            symbol: s.alloc.symbol,
            side: cand.trade.side,
            approved: true,
            reason: `Approved (portfolio exp ${projectedExposurePct.toFixed(1)}%, lev ${projectedLeverage.toFixed(2)}x)`,
            requestedQty: cand.trade.qty,
            approvedQty: cand.trade.qty,
            equityAtCheck: accountEquity,
          });
        }
      }
    }

    accountEquity = cashBalance + unrealizedTotal;
    if (accountEquity > peakEquity) peakEquity = accountEquity;
    const ddPct = peakEquity > 0 ? ((peakEquity - accountEquity) / peakEquity) * 100 : 0;
    if (ddPct > maxDdPct) maxDdPct = ddPct;

    const effLev = accountEquity > 0 ? combinedNotional / accountEquity : 0;
    const expPct = effLev * 100;
    if (effLev > peakLeverageUsed) peakLeverageUsed = effLev;
    const marginUtil = riskCfg.maxLeverage > 0 ? (effLev / riskCfg.maxLeverage) * 100 : 0;
    if (marginUtil > maxMarginUtilizationPct) maxMarginUtilizationPct = marginUtil;

    combinedCurve.push({
      barIdx: i,
      ts,
      equity: accountEquity,
      balance: cashBalance,
      drawdownPct: ddPct,
      exposurePct: expPct,
      openPositions: openPositions.length,
    });

    for (let m = 0; m < sleeves.length; m++) {
      const mBal = sleeves[m].allocatedCapital + realizedPnlByMember[m];
      const mEq = mBal + memberUnrealized[m];
      if (mEq > sleevePeakEq[m]) sleevePeakEq[m] = mEq;
      const mDd = sleevePeakEq[m] > 0 ? ((sleevePeakEq[m] - mEq) / sleevePeakEq[m]) * 100 : 0;
      const mExp = mEq > 0 ? (memberExposureNotional[m] / mEq) * 100 : 0;
      sleeveCurvePoints[m].push({
        barIdx: sleeveCurvePoints[m].length,
        ts,
        equity: mEq,
        balance: mBal,
        drawdownPct: mDd,
        exposurePct: mExp,
        openPositions: memberOpenPos[m],
      });
    }
  }

  // Close any remaining open positions at final observed timestamp
  if (openPositions.length > 0 && sortedTs.length > 0) {
    const finalTs = sortedTs[sortedTs.length - 1];
    for (const pos of openPositions) {
      const fxExit = getFxAt(pos.memberIdx, finalTs);
      const realizedBasePnl = pos.trade.netPnl * fxExit;
      cashBalance += realizedBasePnl;
      realizedPnlByMember[pos.memberIdx] += realizedBasePnl;
      acceptedTradesByMember[pos.memberIdx].push(
        fxExit === 1 ? pos.trade : { ...pos.trade, netPnl: realizedBasePnl }
      );
    }
    openPositions.length = 0;
  }

  // Build portfolio-constrained member reports
  const members: PortfolioMemberResult[] = sleeves.map((s, m) => {
    const constrainedTrades = acceptedTradesByMember[m];
    const constrainedReport = buildPerformanceReport({
      startingCapital: s.allocatedCapital,
      trades: constrainedTrades,
      equityCurve: sleeveCurvePoints[m],
      riskDecisions: portfolioRiskDecisions.filter((d) => d.symbol === s.alloc.symbol),
      intrabarPolicy,
      datasetInfo: s.standaloneReport.datasetInfo,
      limitations: [
        ...s.standaloneReport.limitations,
        `Portfolio-constrained sleeve: ${rejectedCountByMember[m]} candidate trade(s) blocked by shared-account risk limits.`,
      ],
    });
    const contribPnl = realizedPnlByMember[m];
    return {
      allocationId: s.alloc.id,
      strategyId: s.strategy.id,
      strategyName: s.strategy.name,
      symbol: s.alloc.symbol,
      marketType: s.alloc.marketType,
      timeframe: s.alloc.timeframe,
      quoteAsset: s.quoteAsset,
      allocatedCapital: s.allocatedCapital,
      report: constrainedReport,
      contributionPnl: contribPnl,
      contributionPct: startingCapital > 0 ? (contribPnl / startingCapital) * 100 : 0,
      standaloneReturnPct: s.standaloneReport.netReturnPct,
      rejectedByPortfolioRisk: rejectedCountByMember[m],
    };
  });

  // Pairwise return correlations strictly on mutually observed overlapping timestamps
  const correlations: CorrelationEntry[] = [];
  for (let a = 0; a < sleeves.length; a++) {
    for (let b = a + 1; b < sleeves.length; b++) {
      const mapA = sleeves[a].standaloneCurveByTs;
      const mapB = sleeves[b].standaloneCurveByTs;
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
        a: `${sleeves[a].alloc.symbol} · ${sleeves[a].strategy.name}`,
        b: `${sleeves[b].alloc.symbol} · ${sleeves[b].strategy.name}`,
        correlation: pearsonCorr(rA, rB),
        overlappingBars: rA.length,
      });
    }
  }

  const endingEquity =
    combinedCurve.length > 0 ? combinedCurve[combinedCurve.length - 1].equity : cashBalance;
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
      const std = Math.sqrt(
        rets.reduce((s, r) => s + (r - mean) ** 2, 0) / Math.max(1, rets.length - 1)
      );
      if (std > 1e-12) sharpeRatio = (mean / std) * Math.sqrt(bpy);
      const downStd = Math.sqrt(rets.reduce((s, r) => (r < 0 ? s + r * r : s), 0) / rets.length);
      if (downStd > 1e-12) sortinoRatio = (mean / downStd) * Math.sqrt(bpy);
    }
  }

  // Silence unused tracking var if needed
  void lastKnownStandaloneEq;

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
          ? `${partialTimestamps} timestamp(s) had partial coverage across sleeves; latest previously observed close price used solely for open-position mark-to-market (no OHLC fabrication).`
          : 'All observed timestamps fully covered across active allocations.',
    },
    sharedAccountMode: true,
    portfolioRiskConfig: riskCfg,
    peakLeverageUsed,
    maxMarginUtilizationPct,
    portfolioRejectedCount,
    portfolioRiskDecisions,
    fxStatus,
    fxNotes,
    currencyWarnings,
    limitations,
  };
}
