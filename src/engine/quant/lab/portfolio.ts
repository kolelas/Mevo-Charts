/**
 * MEVO Charts — Multi-Instrument & Multi-Strategy Shared-Account Portfolio Engine
 *
 * Performs chronological shared-account portfolio simulation across multiple
 * strategy/instrument sleeves on the union of observed closed-bar timestamps
 * without fabricating missing bars or FX rates. Enforces strict cross-currency
 * FX validation (blocking mixed-currency combined totals when FX is missing or
 * stale), dynamic live-equity position sizing, combined exposure, max concurrent
 * positions, max leverage, daily-loss and drawdown circuit breakers, and full
 * portfolio-level risk decision logging.
 */

import type { Bar } from '../../../types/mevo';
import { buildPerformanceReport } from './analytics';
import { getDefaultCostModelForMarket, quantizeLotSize } from './costsAndRisk';
import { runUniversalBacktest, runUniversalBacktestAsync } from './simulator';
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

const MAX_FX_STALENESS_MS = 7 * 86_400_000;

export interface FxRatePoint {
  ts: number;
  rate: number;
}

export interface PortfolioRunHooks {
  shouldCancel?: () => boolean;
  onProgress?: (message: string, pct: number) => void;
}

export function inferQuoteAsset(symbol: string): string {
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

/** Strict causal lookup: returns latest FX rate with point.ts <= ts and staleness check. */
function lookupCausalFxRate(
  series: FxRatePoint[] | undefined,
  ts: number
): { rate: number | null; ageMs: number | null; reason?: 'no_prior_point' | 'stale' } {
  if (!series || series.length === 0) return { rate: null, ageMs: null, reason: 'no_prior_point' };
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
  if (best < 0) return { rate: null, ageMs: null, reason: 'no_prior_point' };
  const ageMs = Math.max(0, ts - series[best].ts);
  if (ageMs > MAX_FX_STALENESS_MS) {
    return { rate: null, ageMs, reason: 'stale' };
  }
  const r = series[best].rate;
  return Number.isFinite(r) && r > 0 ? { rate: r, ageMs } : { rate: null, ageMs, reason: 'no_prior_point' };
}

function resolveFxPairSeries(
  quote: string,
  base: string,
  fxRatesByPair?: Record<string, FxRatePoint[]>
): { series: FxRatePoint[]; inverted: boolean; pairLabel: string } | null {
  if (!fxRatesByPair) return null;
  const q = quote.toUpperCase();
  const b = base.toUpperCase();
  const directKey = `${q}/${b}`;
  const directCompact = `${q}${b}`;
  if (fxRatesByPair[directKey]?.length) {
    return {
      series: fxRatesByPair[directKey].slice().sort((x, y) => x.ts - y.ts),
      inverted: false,
      pairLabel: directKey,
    };
  }
  if (fxRatesByPair[directCompact]?.length) {
    return {
      series: fxRatesByPair[directCompact].slice().sort((x, y) => x.ts - y.ts),
      inverted: false,
      pairLabel: directCompact,
    };
  }
  const invKey = `${b}/${q}`;
  const invCompact = `${b}${q}`;
  if (fxRatesByPair[invKey]?.length) {
    return {
      series: fxRatesByPair[invKey].slice().sort((x, y) => x.ts - y.ts),
      inverted: true,
      pairLabel: invKey,
    };
  }
  if (fxRatesByPair[invCompact]?.length) {
    return {
      series: fxRatesByPair[invCompact].slice().sort((x, y) => x.ts - y.ts),
      inverted: true,
      pairLabel: invCompact,
    };
  }
  return null;
}

interface SleevePrep {
  alloc: PortfolioAllocation;
  strategy: StrategyDefinition;
  bars: Bar[];
  barCloseByTs: Map<number, number>;
  barVolByTs: Map<number, number>;
  quoteAsset: string;
  allocatedCapital: number;
  costModel: ExecutionCostModel;
  standaloneReport: ReturnType<typeof runUniversalBacktest>;
  standaloneCurveByTs: Map<number, EquityPoint>;
  fxLookup: { series: FxRatePoint[]; inverted: boolean; pairLabel: string } | null;
  fxStatus: 'base' | 'aligned' | 'missing' | 'stale';
  fxDetail: string;
}

interface OpenPortfolioPosition {
  memberIdx: number;
  trade: SimulatedTrade;
  notionalInBase: number;
  entryFxRate: number;
  entryClosePx: number;
}

function buildPairwiseCorrelations(sleeves: SleevePrep[]): CorrelationEntry[] {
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
  return correlations;
}

function buildNormalizedRiskCfg(portfolioRiskConfig?: Partial<PortfolioRiskConfig>): PortfolioRiskConfig {
  return {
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
}

function emptyPortfolioReport(params: {
  startingCapital: number;
  riskCfg: PortfolioRiskConfig;
  limitations: string[];
  cancelled?: boolean;
}): PortfolioReport {
  return {
    startingCapital: params.startingCapital,
    endingEquity: params.startingCapital,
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
      missingObservationsNote: params.cancelled
        ? 'Portfolio run cancelled before simulation.'
        : 'No enabled allocations with positive weight.',
    },
    sharedAccountMode: true,
    portfolioRiskConfig: params.riskCfg,
    peakLeverageUsed: 0,
    maxMarginUtilizationPct: 0,
    portfolioRejectedCount: 0,
    portfolioRiskDecisions: [],
    fxStatus: 'single_currency',
    fxNotes: [],
    currencyWarnings: [],
    limitations: params.limitations,
    cancelled: Boolean(params.cancelled),
    combinedTotalsValid: !params.cancelled,
    blockedReasons: [],
    fxAffectedSymbols: [],
    liveDynamicSizingEnabled: true,
  };
}

function scaleTradeForLiveEquity(
  trade: SimulatedTrade,
  liveQty: number,
  costModel: ExecutionCostModel
): SimulatedTrade {
  if (Math.abs(liveQty - trade.qty) <= 1e-12) return trade;
  const ratio = trade.qty > 0 ? liveQty / trade.qty : 1;
  const mult = costModel.contractMultiplier || 1;
  const initialNotional = trade.entryPx * liveQty * mult;
  const grossPnl = trade.grossPnl * ratio;
  const fees = trade.fees * ratio;
  const slippageCost = trade.slippageCost * ratio;
  const fundingCost = trade.fundingCost * ratio;
  const borrowCost = trade.borrowCost * ratio;
  const netPnl = grossPnl - fees - fundingCost - borrowCost;
  return {
    ...trade,
    qty: liveQty,
    initialNotional,
    grossPnl,
    netPnl,
    netReturnPct: initialNotional > 0 ? (netPnl / initialNotional) * 100 : trade.netReturnPct,
    fees,
    slippageCost,
    fundingCost,
    borrowCost,
    partialFills: trade.partialFills.map((pf) => ({
      ...pf,
      qty: pf.qty * ratio,
      fee: pf.fee * ratio,
      slippageCost: pf.slippageCost * ratio,
      requestedQty: pf.requestedQty != null ? pf.requestedQty * ratio : undefined,
      availableQty: pf.availableQty,
      remainingQty: pf.remainingQty != null ? pf.remainingQty * ratio : undefined,
    })),
  };
}

function finalizeSharedAccountSimulation(params: {
  sleeves: SleevePrep[];
  weightSum: number;
  startingCapital: number;
  intrabarPolicy: IntrabarPolicy;
  riskCfg: PortfolioRiskConfig;
  fxNotes: string[];
  currencyWarnings: string[];
  limitations: string[];
  cancelled?: boolean;
}): {
  checkAsyncStep?: () => void;
  buildBlockedReport: (blockedReasons: string[], fxAffectedSymbols: string[], sortedTs: number[], fullyCovered: number, partial: number) => PortfolioReport;
} {
  return {
    buildBlockedReport: (blockedReasons, fxAffectedSymbols, sortedTs, fullyCovered, partial) => {
      const members: PortfolioMemberResult[] = params.sleeves.map((s) => ({
        allocationId: s.alloc.id,
        strategyId: s.strategy.id,
        strategyName: s.strategy.name,
        symbol: s.alloc.symbol,
        marketType: s.alloc.marketType,
        timeframe: s.alloc.timeframe,
        quoteAsset: s.quoteAsset,
        allocatedCapital: s.allocatedCapital,
        report: s.standaloneReport,
        contributionPnl: 0,
        contributionPct: 0,
        standaloneReturnPct: s.standaloneReport.netReturnPct,
        rejectedByPortfolioRisk: 0,
        fxStatus: s.fxStatus,
        fxDetail: s.fxDetail,
        liveSizedTradesCount: 0,
      }));
      return {
        startingCapital: params.startingCapital,
        endingEquity: params.startingCapital,
        netProfit: 0,
        netReturnPct: 0,
        maxDrawdownPct: 0,
        sharpeRatio: null,
        sortinoRatio: null,
        members,
        combinedCurve: [],
        correlations: buildPairwiseCorrelations(params.sleeves),
        alignmentSummary: {
          totalTimestamps: sortedTs.length,
          fullyCoveredTimestamps: fullyCovered,
          partialTimestamps: partial,
          missingObservationsNote: 'Combined totals withheld because cross-currency FX rates are missing or stale.',
        },
        sharedAccountMode: true,
        portfolioRiskConfig: params.riskCfg,
        peakLeverageUsed: 0,
        maxMarginUtilizationPct: 0,
        portfolioRejectedCount: 0,
        portfolioRiskDecisions: [],
        fxStatus: 'blocked',
        fxNotes: params.fxNotes,
        currencyWarnings: params.currencyWarnings,
        limitations: [...params.limitations, ...blockedReasons],
        cancelled: Boolean(params.cancelled),
        combinedTotalsValid: false,
        blockedReasons,
        fxAffectedSymbols,
        liveDynamicSizingEnabled: true,
      };
    },
  };
}

function createPortfolioEngine(params: {
  sleeves: SleevePrep[];
  weightSum: number;
  startingCapital: number;
  intrabarPolicy: IntrabarPolicy;
  riskCfg: PortfolioRiskConfig;
  fxNotes: string[];
  currencyWarnings: string[];
  limitations: string[];
}) {
  const {
    sleeves,
    weightSum,
    startingCapital,
    intrabarPolicy,
    riskCfg,
    fxNotes,
    currencyWarnings,
    limitations,
  } = params;

  const tsSet = new Set<number>();
  for (const s of sleeves) {
    for (const t of s.barCloseByTs.keys()) tsSet.add(t);
  }
  const sortedTs = Array.from(tsSet).sort((a, b) => a - b);

  // Pre-verify strict FX convertibility if any sleeve differs from baseCurrency
  const fxAffectedSet = new Set<string>();
  const blockedReasons: string[] = [];

  for (const s of sleeves) {
    if (s.fxStatus === 'missing') {
      fxAffectedSet.add(s.alloc.symbol);
      blockedReasons.push(
        `Missing historical FX series for ${s.alloc.symbol} (${s.quoteAsset} -> ${riskCfg.baseCurrency}). Combined portfolio aggregation blocked.`
      );
    }
  }

  const getFxChecked = (
    memberIdx: number,
    ts: number
  ): { rate: number | null; reason?: string } => {
    const s = sleeves[memberIdx];
    if (s.quoteAsset === riskCfg.baseCurrency) return { rate: 1 };
    if (!s.fxLookup) return { rate: null, reason: `Missing ${s.quoteAsset}/${riskCfg.baseCurrency} FX series` };
    const hit = lookupCausalFxRate(s.fxLookup.series, ts);
    if (hit.rate == null) {
      s.fxStatus = 'stale';
      s.fxDetail =
        hit.reason === 'stale'
          ? `FX ${s.fxLookup.pairLabel} stale (${Math.round((hit.ageMs ?? 0) / 3_600_000)}h old > max ${MAX_FX_STALENESS_MS / 3_600_000}h)`
          : `FX ${s.fxLookup.pairLabel} has no causal point at or before ${new Date(ts).toISOString().slice(0, 16)}`;
      return { rate: null, reason: s.fxDetail };
    }
    return { rate: s.fxLookup.inverted ? 1 / hit.rate : hit.rate };
  };

  if (blockedReasons.length > 0) {
    const helper = finalizeSharedAccountSimulation({
      sleeves,
      weightSum,
      startingCapital,
      intrabarPolicy,
      riskCfg,
      fxNotes,
      currencyWarnings,
      limitations,
    });
    return {
      sortedTs,
      immediateBlockedReport: helper.buildBlockedReport(
        blockedReasons,
        Array.from(fxAffectedSet),
        sortedTs,
        0,
        0
      ),
      stepTimestamp: (_i: number) => {},
      finalize: (_processedTs: number, _cancelled: boolean) =>
        helper.buildBlockedReport(blockedReasons, Array.from(fxAffectedSet), sortedTs, 0, 0),
    };
  }

  const entriesByTs = new Map<number, Array<{ memberIdx: number; trade: SimulatedTrade }>>();
  for (let m = 0; m < sleeves.length; m++) {
    for (const tr of sleeves[m].standaloneReport.trades) {
      const list = entriesByTs.get(tr.entryTs) || [];
      list.push({ memberIdx: m, trade: tr });
      entriesByTs.set(tr.entryTs, list);
    }
  }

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
  const acceptedTradesByMember: SimulatedTrade[][] = sleeves.map(() => []);
  const rejectedCountByMember: number[] = sleeves.map(() => 0);
  const realizedPnlByMember: number[] = sleeves.map(() => 0);
  const liveSizedCountByMember: number[] = sleeves.map(() => 0);
  const sleeveCurvePoints: EquityPoint[][] = sleeves.map(() => []);
  const sleevePeakEq = sleeves.map((s) => s.allocatedCapital);
  const portfolioRiskDecisions: RiskDecisionRecord[] = [];
  const combinedCurve: EquityPoint[] = [];

  let fullyCoveredTimestamps = 0;
  let partialTimestamps = 0;
  let runtimeBlockedReason: string | null = null;
  let runtimeBlockedSymbol: string | null = null;

  const stepTimestamp = (i: number) => {
    if (runtimeBlockedReason) return;
    const ts = sortedTs[i];
    const dayKey = Math.floor(ts / 86_400_000);
    let presentCount = 0;

    for (let m = 0; m < sleeves.length; m++) {
      const c = sleeves[m].barCloseByTs.get(ts);
      if (c != null) {
        presentCount++;
        lastCloseByMember[m] = c;
      }
    }

    if (presentCount === sleeves.length) fullyCoveredTimestamps++;
    else partialTimestamps++;

    // 1. Settle exiting positions at `ts`
    for (let k = openPositions.length - 1; k >= 0; k--) {
      const pos = openPositions[k];
      if (pos.trade.exitTs <= ts) {
        const fxCheck = getFxChecked(pos.memberIdx, pos.trade.exitTs);
        if (fxCheck.rate == null) {
          runtimeBlockedReason = fxCheck.reason || `Stale FX rate at exit for ${sleeves[pos.memberIdx].alloc.symbol}`;
          runtimeBlockedSymbol = sleeves[pos.memberIdx].alloc.symbol;
          return;
        }
        const fxExit = fxCheck.rate;
        const realizedBasePnl = pos.trade.netPnl * fxExit;
        cashBalance += realizedBasePnl;
        realizedPnlByMember[pos.memberIdx] += realizedBasePnl;
        acceptedTradesByMember[pos.memberIdx].push(
          fxExit === 1 ? pos.trade : { ...pos.trade, netPnl: realizedBasePnl }
        );
        openPositions.splice(k, 1);
      }
    }

    // 2. Mark-to-market unrealized P&L & combined exposure
    let unrealizedTotal = 0;
    let combinedNotional = 0;
    const memberUnrealized = new Array<number>(sleeves.length).fill(0);
    const memberExposureNotional = new Array<number>(sleeves.length).fill(0);
    const memberOpenPos = new Array<number>(sleeves.length).fill(0);

    for (const pos of openPositions) {
      const px = lastCloseByMember[pos.memberIdx] || pos.trade.entryPx;
      const mult = sleeves[pos.memberIdx].costModel.contractMultiplier || 1;
      const dir = pos.trade.side === 'LONG' ? 1 : -1;
      const fxCheck = getFxChecked(pos.memberIdx, ts);
      if (fxCheck.rate == null) {
        runtimeBlockedReason = fxCheck.reason || `Stale FX rate during mark-to-market for ${sleeves[pos.memberIdx].alloc.symbol}`;
        runtimeBlockedSymbol = sleeves[pos.memberIdx].alloc.symbol;
        return;
      }
      const fxNow = fxCheck.rate;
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
    const currentDdPct = peakEquity > 0 ? Math.min(100, Math.max(0, ((peakEquity - accountEquity) / peakEquity) * 100)) : 0;

    // 3. Evaluate candidate entries at `ts` using LIVE shared portfolio equity sizing
    const candidates = entriesByTs.get(ts);
    if (candidates && candidates.length > 0) {
      for (const cand of candidates) {
        const s = sleeves[cand.memberIdx];
        const fxCheck = getFxChecked(cand.memberIdx, ts);
        if (fxCheck.rate == null) {
          runtimeBlockedReason = fxCheck.reason || `Stale FX rate at entry for ${s.alloc.symbol}`;
          runtimeBlockedSymbol = s.alloc.symbol;
          return;
        }
        const fxEntry = fxCheck.rate;

        const sizingMode = s.strategy.risk.sizingMode;
        const usesLiveEquitySizing =
          sizingMode === 'pct_equity_risk' ||
          sizingMode === 'stop_distance' ||
          sizingMode === 'volatility_atr';

        const liveAllocatedEquity = Math.max(0, accountEquity) * (s.alloc.capitalWeightPct / weightSum);
        const equityScale = usesLiveEquitySizing && s.allocatedCapital > 0
          ? liveAllocatedEquity / s.allocatedCapital
          : 1;

        let desiredQty = cand.trade.qty * equityScale;
        const mult = s.costModel.contractMultiplier || 1;
        const barVol = s.barVolByTs.get(ts) ?? 0;

        if (s.costModel.maxPositionNotional != null && s.costModel.maxPositionNotional > 0) {
          const maxQtyNotional = s.costModel.maxPositionNotional / Math.max(1e-12, cand.trade.entryPx * mult);
          if (desiredQty > maxQtyNotional) desiredQty = maxQtyNotional;
        }
        if (s.costModel.maxVolumeParticipationPct != null && s.costModel.maxVolumeParticipationPct > 0 && barVol > 0) {
          const maxVolQty = barVol * (s.costModel.maxVolumeParticipationPct / 100);
          if (desiredQty > maxVolQty) desiredQty = maxVolQty;
        }

        const q = quantizeLotSize(desiredQty, s.costModel.lotStepSize, s.costModel.minLotSize);
        const liveQty = q.qty;
        const scaledTrade = liveQty > 0 ? scaleTradeForLiveEquity(cand.trade, liveQty, s.costModel) : cand.trade;

        const tradeNotional = Math.abs(scaledTrade.initialNotional * fxEntry);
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
        } else if (q.belowMin || liveQty <= 0) {
          rejectReason = `Live equity sized qty ${desiredQty.toFixed(6)} below min lot ${s.costModel.minLotSize}`;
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
          portfolioRiskDecisions.push({
            barIdx: i,
            ts,
            symbol: s.alloc.symbol,
            side: cand.trade.side,
            approved: false,
            reason: rejectReason,
            requestedQty: desiredQty,
            approvedQty: 0,
            equityAtCheck: accountEquity,
          });
          continue;
        }

        if (usesLiveEquitySizing) liveSizedCountByMember[cand.memberIdx]++;
        openPositions.push({
          memberIdx: cand.memberIdx,
          trade: scaledTrade,
          notionalInBase: tradeNotional,
          entryFxRate: fxEntry,
          entryClosePx: lastCloseByMember[cand.memberIdx] || scaledTrade.entryPx,
        });
        combinedNotional += tradeNotional;
        memberExposureNotional[cand.memberIdx] += tradeNotional;
        memberOpenPos[cand.memberIdx]++;
        portfolioRiskDecisions.push({
          barIdx: i,
          ts,
          symbol: s.alloc.symbol,
          side: scaledTrade.side,
          approved: true,
          reason: `Approved (live eq $${liveAllocatedEquity.toFixed(0)}, port exp ${projectedExposurePct.toFixed(1)}%, lev ${projectedLeverage.toFixed(2)}x)`,
          requestedQty: desiredQty,
          approvedQty: liveQty,
          equityAtCheck: accountEquity,
        });
      }
    }

    accountEquity = cashBalance + unrealizedTotal;
    if (accountEquity > peakEquity) peakEquity = accountEquity;
    const ddPct = peakEquity > 0 ? Math.min(100, Math.max(0, ((peakEquity - accountEquity) / peakEquity) * 100)) : 0;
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
      const mDd = sleevePeakEq[m] > 0 ? Math.min(100, Math.max(0, ((sleevePeakEq[m] - mEq) / sleevePeakEq[m]) * 100)) : 0;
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
  };

  const finalize = (processedTs: number, cancelled: boolean): PortfolioReport => {
    if (runtimeBlockedReason) {
      const affected = runtimeBlockedSymbol ? [runtimeBlockedSymbol] : [];
      const blocked = [runtimeBlockedReason];
      currencyWarnings.push(runtimeBlockedReason);
      const helper = finalizeSharedAccountSimulation({
        sleeves,
        weightSum,
        startingCapital,
        intrabarPolicy,
        riskCfg,
        fxNotes,
        currencyWarnings,
        limitations,
        cancelled,
      });
      return helper.buildBlockedReport(blocked, affected, sortedTs.slice(0, processedTs), fullyCoveredTimestamps, partialTimestamps);
    }

    // Close open positions on last processed timestamp
    if (openPositions.length > 0 && processedTs > 0) {
      const finalTs = sortedTs[processedTs - 1];
      for (const pos of openPositions) {
        const px = lastCloseByMember[pos.memberIdx] || pos.trade.entryPx;
        const mult = sleeves[pos.memberIdx].costModel.contractMultiplier || 1;
        const dir = pos.trade.side === 'LONG' ? 1 : -1;
        const fxCheck = getFxChecked(pos.memberIdx, finalTs);
        const fxExit = fxCheck.rate ?? pos.entryFxRate;
        const realizedBasePnl = ((px - pos.trade.entryPx) * pos.trade.qty * mult * dir - pos.trade.fees) * fxExit;
        cashBalance += realizedBasePnl;
        realizedPnlByMember[pos.memberIdx] += realizedBasePnl;
        acceptedTradesByMember[pos.memberIdx].push({
          ...pos.trade,
          exitTs: finalTs,
          exitPx: px,
          exitReason: 'end_of_test',
          netPnl: realizedBasePnl,
        });
      }
      openPositions.length = 0;
      if (combinedCurve.length > 0) {
        const last = combinedCurve[combinedCurve.length - 1];
        last.equity = cashBalance;
        last.balance = cashBalance;
        last.openPositions = 0;
        last.exposurePct = 0;
        if (cashBalance > peakEquity) peakEquity = cashBalance;
        last.drawdownPct = peakEquity > 0 ? Math.min(100, Math.max(0, ((peakEquity - cashBalance) / peakEquity) * 100)) : 0;
      }
    }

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
        fxStatus: s.fxStatus,
        fxDetail: s.fxDetail,
        liveSizedTradesCount: liveSizedCountByMember[m],
      };
    });

    const correlations = buildPairwiseCorrelations(sleeves);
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
        if (rets.length >= 5) {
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
    }

    const anyConverted = sleeves.some((s) => s.fxStatus === 'aligned');
    const fxStatus: PortfolioReport['fxStatus'] = anyConverted ? 'aligned' : 'single_currency';

    if (cancelled) {
      limitations.push(
        `Portfolio simulation cancelled after ${processedTs}/${sortedTs.length} observed timestamps; open positions closed at last processed timestamp.`
      );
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
      cancelled,
      combinedTotalsValid: true,
      blockedReasons: [],
      fxAffectedSymbols: [],
      liveDynamicSizingEnabled: true,
    };
  };

  return {
    sortedTs,
    immediateBlockedReport: null as PortfolioReport | null,
    stepTimestamp,
    finalize,
  };
}

function buildSleeveBaseMeta(
  alloc: PortfolioAllocation,
  riskCfg: PortfolioRiskConfig,
  fxRatesByPair?: Record<string, FxRatePoint[]>
) {
  const quote = inferQuoteAsset(alloc.symbol);
  if (quote === riskCfg.baseCurrency) {
    return {
      quote,
      fxLookup: null,
      fxStatus: 'base' as const,
      fxDetail: `Matches base currency (${riskCfg.baseCurrency})`,
    };
  }
  const fxLookup = resolveFxPairSeries(quote, riskCfg.baseCurrency, fxRatesByPair);
  if (fxLookup) {
    return {
      quote,
      fxLookup,
      fxStatus: 'aligned' as const,
      fxDetail: `Causal FX aligned via ${fxLookup.pairLabel}${fxLookup.inverted ? ' (inverted)' : ''}`,
    };
  }
  return {
    quote,
    fxLookup: null,
    fxStatus: 'missing' as const,
    fxDetail: `Missing FX series for ${quote} -> ${riskCfg.baseCurrency}`,
  };
}

export function runPortfolioBacktest(params: {
  allocations: PortfolioAllocation[];
  strategiesById: Record<string, StrategyDefinition>;
  barsByKey: Record<string, Bar[]>;
  startingCapital: number;
  intrabarPolicy: IntrabarPolicy;
  costModelOverrides?: Record<string, ExecutionCostModel>;
  portfolioRiskConfig?: Partial<PortfolioRiskConfig>;
  fxRatesByPair?: Record<string, FxRatePoint[]>;
}): PortfolioReport {
  const riskCfg = buildNormalizedRiskCfg(params.portfolioRiskConfig);
  const active = params.allocations.filter((a) => a.enabled && a.capitalWeightPct > 0);
  const weightSum = active.reduce((s, a) => s + a.capitalWeightPct, 0);

  const limitations: string[] = [
    'Shared-account chronological portfolio simulation evaluates sleeve candidate signals on observed closed-bar timestamps, sizes equity-based entries off live shared portfolio equity, and enforces combined exposure, leverage, position-count, daily-loss, and drawdown limits.',
    'Missing timestamps and missing cross-currency FX rates are NEVER fabricated.',
  ];
  const currencyWarnings: string[] = [];
  const fxNotes: string[] = [];

  if (active.length === 0 || weightSum <= 0) {
    return emptyPortfolioReport({
      startingCapital: params.startingCapital,
      riskCfg,
      limitations: ['Enable at least one portfolio allocation to execute portfolio research.'],
    });
  }

  const sleeves: SleevePrep[] = [];
  for (const alloc of active) {
    const strat = params.strategiesById[alloc.strategyId];
    const dataKey = `${alloc.marketType}:${alloc.symbol}:${alloc.timeframe}`;
    const rawBars = params.barsByKey[dataKey];
    if (!strat || !rawBars || rawBars.length < 10) {
      limitations.push(`Allocation ${alloc.symbol} (${alloc.timeframe}) skipped: missing strategy or < 10 bars loaded.`);
      continue;
    }
    const closedBars =
      rawBars.length > 0 && rawBars[rawBars.length - 1].isClosed === false ? rawBars.slice(0, -1) : rawBars;
    if (closedBars.length < 10) {
      limitations.push(`Allocation ${alloc.symbol} (${alloc.timeframe}) skipped: < 10 closed bars.`);
      continue;
    }

    const allocatedCap = params.startingCapital * (alloc.capitalWeightPct / weightSum);
    const costModel =
      params.costModelOverrides?.[alloc.id] || getDefaultCostModelForMarket(alloc.marketType, alloc.symbol);
    const standaloneReport = runUniversalBacktest(closedBars, strat, {
      startingCapital: allocatedCap,
      intrabarPolicy: params.intrabarPolicy,
      costModel,
      symbol: alloc.symbol,
      timeframe: alloc.timeframe,
      strategyId: strat.id,
      strategyName: strat.name,
    });

    const barCloseByTs = new Map<number, number>();
    const barVolByTs = new Map<number, number>();
    for (const b of closedBars) {
      barCloseByTs.set(b.t, b.c);
      barVolByTs.set(b.t, b.v);
    }
    const standaloneCurveByTs = new Map<number, EquityPoint>();
    for (const pt of standaloneReport.equityCurve) standaloneCurveByTs.set(pt.ts, pt);

    const fxMeta = buildSleeveBaseMeta(alloc, riskCfg, params.fxRatesByPair);
    if (fxMeta.fxStatus === 'aligned') fxNotes.push(`${alloc.symbol}: ${fxMeta.fxDetail}`);
    if (fxMeta.fxStatus === 'missing') currencyWarnings.push(`${alloc.symbol}: ${fxMeta.fxDetail}`);

    sleeves.push({
      alloc,
      strategy: strat,
      bars: closedBars,
      barCloseByTs,
      barVolByTs,
      quoteAsset: fxMeta.quote,
      allocatedCapital: allocatedCap,
      costModel,
      standaloneReport,
      standaloneCurveByTs,
      fxLookup: fxMeta.fxLookup,
      fxStatus: fxMeta.fxStatus,
      fxDetail: fxMeta.fxDetail,
    });
  }

  if (sleeves.length === 0) {
    return emptyPortfolioReport({
      startingCapital: params.startingCapital,
      riskCfg,
      limitations,
    });
  }

  const engine = createPortfolioEngine({
    sleeves,
    weightSum,
    startingCapital: params.startingCapital,
    intrabarPolicy: params.intrabarPolicy,
    riskCfg,
    fxNotes,
    currencyWarnings,
    limitations,
  });

  if (engine.immediateBlockedReport) return engine.immediateBlockedReport;
  for (let i = 0; i < engine.sortedTs.length; i++) {
    engine.stepTimestamp(i);
  }
  return engine.finalize(engine.sortedTs.length, false);
}

/**
 * Cooperative async portfolio simulator supporting worker & main-thread cancellation.
 */
export async function runPortfolioBacktestAsync(
  params: {
    allocations: PortfolioAllocation[];
    strategiesById: Record<string, StrategyDefinition>;
    barsByKey: Record<string, Bar[]>;
    startingCapital: number;
    intrabarPolicy: IntrabarPolicy;
    costModelOverrides?: Record<string, ExecutionCostModel>;
    portfolioRiskConfig?: Partial<PortfolioRiskConfig>;
    fxRatesByPair?: Record<string, FxRatePoint[]>;
  },
  hooks?: PortfolioRunHooks
): Promise<PortfolioReport> {
  const yieldNow = () => new Promise<void>((r) => setTimeout(r, 0));
  const riskCfg = buildNormalizedRiskCfg(params.portfolioRiskConfig);
  const active = params.allocations.filter((a) => a.enabled && a.capitalWeightPct > 0);
  const weightSum = active.reduce((s, a) => s + a.capitalWeightPct, 0);

  const limitations: string[] = [
    'Shared-account chronological portfolio simulation evaluates sleeve candidate signals on observed closed-bar timestamps, sizes equity-based entries off live shared portfolio equity, and enforces combined exposure, leverage, position-count, daily-loss, and drawdown limits.',
    'Missing timestamps and missing cross-currency FX rates are NEVER fabricated.',
  ];
  const currencyWarnings: string[] = [];
  const fxNotes: string[] = [];

  if (active.length === 0 || weightSum <= 0) {
    return emptyPortfolioReport({
      startingCapital: params.startingCapital,
      riskCfg,
      limitations: ['Enable at least one portfolio allocation to execute portfolio research.'],
    });
  }

  const sleeves: SleevePrep[] = [];
  let cancelled = false;

  for (let sIdx = 0; sIdx < active.length; sIdx++) {
    await yieldNow();
    if (hooks?.shouldCancel?.()) {
      cancelled = true;
      break;
    }
    const alloc = active[sIdx];
    const strat = params.strategiesById[alloc.strategyId];
    const dataKey = `${alloc.marketType}:${alloc.symbol}:${alloc.timeframe}`;
    const rawBars = params.barsByKey[dataKey];
    if (!strat || !rawBars || rawBars.length < 10) {
      limitations.push(`Allocation ${alloc.symbol} (${alloc.timeframe}) skipped: missing strategy or < 10 bars loaded.`);
      continue;
    }
    const closedBars =
      rawBars.length > 0 && rawBars[rawBars.length - 1].isClosed === false ? rawBars.slice(0, -1) : rawBars;
    if (closedBars.length < 10) {
      limitations.push(`Allocation ${alloc.symbol} (${alloc.timeframe}) skipped: < 10 closed bars.`);
      continue;
    }

    hooks?.onProgress?.(
      `Simulating sleeve ${sIdx + 1}/${active.length} (${alloc.symbol} ${alloc.timeframe})...`,
      Math.round(((sIdx + 0.2) / Math.max(1, active.length + 1)) * 60)
    );

    const allocatedCap = params.startingCapital * (alloc.capitalWeightPct / weightSum);
    const costModel =
      params.costModelOverrides?.[alloc.id] || getDefaultCostModelForMarket(alloc.marketType, alloc.symbol);
    const standaloneReport = await runUniversalBacktestAsync(
      closedBars,
      strat,
      {
        startingCapital: allocatedCap,
        intrabarPolicy: params.intrabarPolicy,
        costModel,
        symbol: alloc.symbol,
        timeframe: alloc.timeframe,
        strategyId: strat.id,
        strategyName: strat.name,
      },
      undefined,
      { shouldCancel: hooks?.shouldCancel }
    );

    if (standaloneReport.cancelled || hooks?.shouldCancel?.()) {
      cancelled = true;
      break;
    }

    const barCloseByTs = new Map<number, number>();
    const barVolByTs = new Map<number, number>();
    for (const b of closedBars) {
      barCloseByTs.set(b.t, b.c);
      barVolByTs.set(b.t, b.v);
    }
    const standaloneCurveByTs = new Map<number, EquityPoint>();
    for (const pt of standaloneReport.equityCurve) standaloneCurveByTs.set(pt.ts, pt);

    const fxMeta = buildSleeveBaseMeta(alloc, riskCfg, params.fxRatesByPair);
    if (fxMeta.fxStatus === 'aligned') fxNotes.push(`${alloc.symbol}: ${fxMeta.fxDetail}`);
    if (fxMeta.fxStatus === 'missing') currencyWarnings.push(`${alloc.symbol}: ${fxMeta.fxDetail}`);

    sleeves.push({
      alloc,
      strategy: strat,
      bars: closedBars,
      barCloseByTs,
      barVolByTs,
      quoteAsset: fxMeta.quote,
      allocatedCapital: allocatedCap,
      costModel,
      standaloneReport,
      standaloneCurveByTs,
      fxLookup: fxMeta.fxLookup,
      fxStatus: fxMeta.fxStatus,
      fxDetail: fxMeta.fxDetail,
    });
  }

  if (cancelled || sleeves.length === 0) {
    return emptyPortfolioReport({
      startingCapital: params.startingCapital,
      riskCfg,
      limitations: cancelled
        ? [...limitations, 'Portfolio simulation cancelled during sleeve preparation.']
        : limitations,
      cancelled,
    });
  }

  const engine = createPortfolioEngine({
    sleeves,
    weightSum,
    startingCapital: params.startingCapital,
    intrabarPolicy: params.intrabarPolicy,
    riskCfg,
    fxNotes,
    currencyWarnings,
    limitations,
  });

  if (engine.immediateBlockedReport) return engine.immediateBlockedReport;

  let processedTs = 0;
  for (let i = 0; i < engine.sortedTs.length; i++) {
    if (i % 180 === 0) {
      await yieldNow();
      if (hooks?.shouldCancel?.()) {
        cancelled = true;
        break;
      }
      hooks?.onProgress?.(
        `Shared-account simulation (${i}/${engine.sortedTs.length} timestamps)...`,
        60 + Math.round((i / Math.max(1, engine.sortedTs.length)) * 39)
      );
    }
    engine.stepTimestamp(i);
    processedTs++;
  }

  return engine.finalize(processedTs, cancelled);
}
