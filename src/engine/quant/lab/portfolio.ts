/**
 * MEVO Charts — Multi-Instrument & Multi-Strategy Shared-Account Portfolio Engine
 *
 * Performs genuine chronological shared-account portfolio simulation across multiple
 * strategy/instrument sleeves on the union of observed closed-bar timestamps
 * without fabricating missing bars or FX rates. Evaluates causal strategy signals,
 * pending orders, intrabar SL/TP/trailing/break-even exits directly against live
 * shared-account open positions, enforces strict cross-currency FX validation
 * (blocking mixed-currency combined totals when FX is missing or stale — never
 * falling back to stale/entry rates), performs dynamic live-equity position sizing,
 * and enforces combined exposure, max concurrent positions, max leverage, daily-loss,
 * and drawdown circuit breakers.
 */

import type { Bar } from '../../../types/mevo';
import { buildPerformanceReport } from './analytics';
import {
  computeHoldingCarryCosts,
  computeLegExecutionCost,
  evaluatePositionSizingAndRisk,
  getDefaultCostModelForMarket,
  roundToTick,
} from './costsAndRisk';
import { classifySessionUtc, isSessionAllowed } from './seriesEngine';
import {
  checkBarHit,
  computeSleeveStopDist,
  computeSleeveTargetPx,
  getAtrVal,
  prepareStrategySleeveContext,
  runUniversalBacktest,
  runUniversalBacktestAsync,
  type PreparedStrategySleeve,
} from './simulator';
import type {
  CorrelationEntry,
  EquityPoint,
  ExecutionCostModel,
  IntrabarPolicy,
  PartialFillEvent,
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
  prepared: PreparedStrategySleeve;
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
  id: number;
  memberIdx: number;
  side: 'LONG' | 'SHORT';
  entryIdx: number;
  entryTs: number;
  entryPx: number;
  initialQty: number;
  remainingQty: number;
  initialNotionalQuote: number;
  stopPx: number | null;
  targetPx: number | null;
  initialRiskDist: number;
  trailAnchor: number;
  breakEvenMoved: boolean;
  firedPartials: Set<string>;
  realizedGrossQuote: number;
  totalFeesQuote: number;
  totalSlippageQuote: number;
  realizedBaseNetSoFar: number;
  totalFeesBase: number;
  totalSlippageBase: number;
  maePct: number;
  mfePct: number;
  partialFills: PartialFillEvent[];
  regimeAtEntry: SimulatedTrade['regimeAtEntry'];
  sessionAtEntry: SimulatedTrade['sessionAtEntry'];
  orderType: SimulatedTrade['orderType'];
  weightedExitNum: number;
  weightedExitDen: number;
  entryFxRate: number;
}

interface SleevePendingOrder {
  side: 'LONG' | 'SHORT';
  orderType: 'limit' | 'stop';
  triggerPrice: number;
  placedAtIdx: number;
  expiresAtIdx: number;
  stopDist: number | null;
  atrVal: number | null;
}

interface ScheduledOpenAction {
  executeAtTs: number;
  executeBarIdx: number;
  signalBarIdx: number;
  signalClose: number;
  atrVal: number | null;
  sigLong: boolean;
  sigShort: boolean;
  sigExitLong: boolean;
  sigExitShort: boolean;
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
  buildBlockedReport: (
    blockedReasons: string[],
    fxAffectedSymbols: string[],
    sortedTs: number[],
    fullyCovered: number,
    partial: number
  ) => PortfolioReport;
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
      isBlocked: () => true,
      finalize: (_processedTs: number, _cancelled: boolean) =>
        helper.buildBlockedReport(blockedReasons, Array.from(fxAffectedSet), sortedTs, 0, 0),
    };
  }

  let cashBalance = startingCapital;
  let peakEquity = startingCapital;
  let maxDdPct = 0;
  let peakLeverageUsed = 0;
  let maxMarginUtilizationPct = 0;
  let portfolioRejectedCount = 0;
  let currentDayKey = -1;
  let dailyStartEquity = startingCapital;
  let nextPositionId = 1;

  const openPositions: OpenPortfolioPosition[] = [];
  const pendingOrdersByMember: SleevePendingOrder[][] = sleeves.map(() => []);
  const scheduledOpenActions: Array<ScheduledOpenAction | null> = sleeves.map(() => null);
  const lastCloseByMember = sleeves.map((s) => s.bars[0]?.c ?? 0);
  const acceptedTradesByMember: SimulatedTrade[][] = sleeves.map(() => []);
  const rejectedCountByMember: number[] = sleeves.map(() => 0);
  const realizedPnlByMember: number[] = sleeves.map(() => 0);
  const liveSizedCountByMember: number[] = sleeves.map(() => 0);
  const sleeveCurvePoints: EquityPoint[][] = sleeves.map(() => []);
  const sleevePeakEq = sleeves.map((s) => s.allocatedCapital);
  const sleeveDailyStartEq = sleeves.map((s) => s.allocatedCapital);
  const portfolioRiskDecisions: RiskDecisionRecord[] = [];
  const combinedCurve: EquityPoint[] = [];

  let fullyCoveredTimestamps = 0;
  let partialTimestamps = 0;
  let runtimeBlockedReason: string | null = null;

  const computeLiveMtmState = (ts: number, priceOverrideByMember?: Map<number, number>): {
    ok: boolean;
    unrealizedTotal: number;
    combinedNotional: number;
    memberUnrealized: number[];
    memberExposureNotional: number[];
    memberOpenPos: number[];
  } => {
    let unrealizedTotal = 0;
    let combinedNotional = 0;
    const memberUnrealized = new Array<number>(sleeves.length).fill(0);
    const memberExposureNotional = new Array<number>(sleeves.length).fill(0);
    const memberOpenPos = new Array<number>(sleeves.length).fill(0);

    for (const pos of openPositions) {
      const px = priceOverrideByMember?.get(pos.memberIdx) ?? lastCloseByMember[pos.memberIdx] ?? pos.entryPx;
      const mult = sleeves[pos.memberIdx].costModel.contractMultiplier || 1;
      const dir = pos.side === 'LONG' ? 1 : -1;
      const fxCheck = getFxChecked(pos.memberIdx, ts);
      if (fxCheck.rate == null) {
        const sym = sleeves[pos.memberIdx].alloc.symbol;
        fxAffectedSet.add(sym);
        runtimeBlockedReason =
          fxCheck.reason || `Stale FX rate during mark-to-market for ${sym}`;
        return {
          ok: false,
          unrealizedTotal: 0,
          combinedNotional: 0,
          memberUnrealized,
          memberExposureNotional,
          memberOpenPos,
        };
      }
      const fxNow = fxCheck.rate;
      const mtmPnl = (px - pos.entryPx) * pos.remainingQty * mult * dir * fxNow;
      unrealizedTotal += mtmPnl;
      memberUnrealized[pos.memberIdx] += mtmPnl;
      const liveNotional = Math.abs(px * pos.remainingQty * mult * fxNow);
      combinedNotional += liveNotional;
      memberExposureNotional[pos.memberIdx] += liveNotional;
      memberOpenPos[pos.memberIdx]++;
    }

    return {
      ok: true,
      unrealizedTotal,
      combinedNotional,
      memberUnrealized,
      memberExposureNotional,
      memberOpenPos,
    };
  };

  const reducePortfolioPosition = (
    pos: OpenPortfolioPosition,
    closeQty: number,
    refPrice: number,
    barIdx: number,
    ts: number,
    reason: PartialFillEvent['reason'],
    isMaker: boolean,
    fxExitOverride?: number,
    extra?: { triggerPrice?: number; gapAdjusted?: boolean }
  ): { closed: boolean; fxOk: boolean } => {
    const qty = Math.min(pos.remainingQty, Math.max(0, closeQty));
    if (qty <= 0) return { closed: false, fxOk: true };

    const s = sleeves[pos.memberIdx];
    const mult = s.costModel.contractMultiplier || 1;

    let fxExit = fxExitOverride;
    if (fxExit == null) {
      const fxCheck = getFxChecked(pos.memberIdx, ts);
      if (fxCheck.rate == null) {
        fxAffectedSet.add(s.alloc.symbol);
        runtimeBlockedReason = fxCheck.reason || `Stale FX rate at exit for ${s.alloc.symbol}`;
        return { closed: false, fxOk: false };
      }
      fxExit = fxCheck.rate;
    }

    const fill = computeLegExecutionCost({
      referencePrice: refPrice,
      qty,
      action: pos.side === 'LONG' ? 'SELL' : 'BUY',
      isMaker,
      costModel: s.costModel,
    });

    const grossLegQuote =
      (pos.side === 'LONG' ? fill.execPrice - pos.entryPx : pos.entryPx - fill.execPrice) *
      qty *
      mult;
    pos.realizedGrossQuote += grossLegQuote;
    pos.totalFeesQuote += fill.totalFee;
    pos.totalSlippageQuote += fill.slippageCost;
    pos.remainingQty -= qty;
    pos.weightedExitNum += fill.execPrice * qty;
    pos.weightedExitDen += qty;

    const legNetBase = (grossLegQuote - fill.totalFee) * fxExit;
    cashBalance += legNetBase;
    realizedPnlByMember[pos.memberIdx] += legNetBase;
    pos.realizedBaseNetSoFar += legNetBase;
    pos.totalFeesBase += fill.totalFee * fxExit;
    pos.totalSlippageBase += fill.slippageCost * fxExit;

    pos.partialFills.push({
      barIdx,
      ts,
      price: fill.execPrice,
      qty,
      reason,
      fee: fill.totalFee,
      slippageCost: fill.slippageCost,
      triggerPrice: extra?.triggerPrice,
      gapAdjusted: extra?.gapAdjusted,
      requestedQty: closeQty,
      remainingQty: Math.max(0, pos.remainingQty),
      isPartialFill: pos.remainingQty > 1e-10,
    });

    if (pos.remainingQty <= 1e-10) {
      const holdMs = Math.max(0, ts - pos.entryTs);
      const carry = computeHoldingCarryCosts({
        notional: pos.initialNotionalQuote,
        holdingMs: holdMs,
        side: pos.side,
        costModel: s.costModel,
      });
      const carryBase = (carry.fundingCost + carry.borrowCost) * fxExit;
      cashBalance -= carryBase;
      realizedPnlByMember[pos.memberIdx] += -carryBase;
      pos.realizedBaseNetSoFar -= carryBase;

      const avgExitPx = pos.weightedExitDen > 0 ? pos.weightedExitNum / pos.weightedExitDen : fill.execPrice;
      const riskCashQuote = Math.max(1e-8, pos.initialRiskDist * pos.initialQty * mult);
      const netQuoteEquiv = pos.realizedGrossQuote - pos.totalFeesQuote - carry.fundingCost - carry.borrowCost;
      const initialNotionalBase = pos.initialNotionalQuote * pos.entryFxRate;

      acceptedTradesByMember[pos.memberIdx].push({
        id: pos.id,
        strategyId: s.strategy.id,
        symbol: s.alloc.symbol,
        side: pos.side,
        entryIdx: pos.entryIdx,
        exitIdx: barIdx,
        entryTs: pos.entryTs,
        exitTs: ts,
        entryPx: pos.entryPx,
        exitPx: avgExitPx,
        qty: pos.initialQty,
        initialNotional: pos.initialNotionalQuote,
        grossPnl: pos.realizedGrossQuote * fxExit,
        netPnl: pos.realizedBaseNetSoFar,
        netReturnPct: initialNotionalBase > 0 ? (pos.realizedBaseNetSoFar / initialNotionalBase) * 100 : 0,
        rMultiple: netQuoteEquiv / riskCashQuote,
        fees: pos.totalFeesBase,
        slippageCost: pos.totalSlippageBase,
        fundingCost: carry.fundingCost * fxExit,
        borrowCost: carry.borrowCost * fxExit,
        holdingBars: Math.max(1, barIdx - pos.entryIdx + 1),
        holdingHours: holdMs / 3_600_000,
        exitReason: reason,
        regimeAtEntry: pos.regimeAtEntry,
        sessionAtEntry: pos.sessionAtEntry,
        wasPartialExit: pos.partialFills.filter((f) => f.reason === 'partial_tp').length > 0,
        partialFills: pos.partialFills,
        maePct: pos.maePct,
        mfePct: pos.mfePct,
        orderType: pos.orderType,
      });
      return { closed: true, fxOk: true };
    }
    return { closed: false, fxOk: true };
  };

  const stepTimestamp = (i: number) => {
    if (runtimeBlockedReason) return;
    const ts = sortedTs[i];
    const dayKey = Math.floor(ts / 86_400_000);
    let presentCount = 0;

    const activeBarIdxByMember = new Array<number>(sleeves.length).fill(-1);
    const activeOpenPrices = new Map<number, number>();
    for (let m = 0; m < sleeves.length; m++) {
      const idx = sleeves[m].prepared.barIndexByTs.get(ts) ?? -1;
      activeBarIdxByMember[m] = idx;
      if (idx >= 0) {
        presentCount++;
        const bar = sleeves[m].bars[idx];
        lastCloseByMember[m] = bar.c;
        activeOpenPrices.set(m, bar.o);
      }
    }

    if (presentCount === sleeves.length) fullyCoveredTimestamps++;
    else partialTimestamps++;

    // 1. Initialize daily start equity at UTC day rollover using prior close / current open
    if (dayKey !== currentDayKey) {
      const rollMtm = computeLiveMtmState(ts, activeOpenPrices);
      if (!rollMtm.ok) return;
      currentDayKey = dayKey;
      dailyStartEquity = Math.max(1e-6, cashBalance + rollMtm.unrealizedTotal);
      for (let m = 0; m < sleeves.length; m++) {
        const mBal = sleeves[m].allocatedCapital + realizedPnlByMember[m];
        sleeveDailyStartEq[m] = Math.max(1e-6, mBal + rollMtm.memberUnrealized[m]);
      }
    }

    // 2. Execute scheduled open exits & reversals from prior closed bar signals
    for (let m = 0; m < sleeves.length; m++) {
      const barIdx = activeBarIdxByMember[m];
      const act = scheduledOpenActions[m];
      if (barIdx < 0 || !act || act.executeAtTs !== ts) continue;
      const s = sleeves[m];
      const bar = s.bars[barIdx];

      for (let pi = openPositions.length - 1; pi >= 0; pi--) {
        const pos = openPositions[pi];
        if (pos.memberIdx !== m) continue;
        const opp = pos.side === 'LONG' ? act.sigShort : act.sigLong;
        const ruleExit = pos.side === 'LONG' ? act.sigExitLong : act.sigExitShort;
        if (ruleExit || (opp && (s.strategy.exits.exitOnOppositeSignal || s.strategy.exits.reverseOnOppositeSignal))) {
          const res = reducePortfolioPosition(
            pos,
            pos.remainingQty,
            bar.o,
            barIdx,
            ts,
            opp && s.strategy.exits.reverseOnOppositeSignal ? 'reversal' : 'signal_exit',
            false
          );
          if (!res.fxOk) return;
          if (res.closed) openPositions.splice(pi, 1);
        }
      }
    }

    // 3. Recompute MTM equity, exposure, and risk state before evaluating new entries
    const preEntryMtm = computeLiveMtmState(ts, activeOpenPrices);
    if (!preEntryMtm.ok) return;
    let accountEquity = cashBalance + preEntryMtm.unrealizedTotal;
    let combinedNotional = preEntryMtm.combinedNotional;
    const memberExposureNotional = preEntryMtm.memberExposureNotional;
    const memberUnrealized = preEntryMtm.memberUnrealized;
    const memberOpenPos = preEntryMtm.memberOpenPos;

    const attemptPortfolioEntry = (entryParams: {
      memberIdx: number;
      side: 'LONG' | 'SHORT';
      barIdx: number;
      refPrice: number;
      barVolume: number;
      isMaker: boolean;
      stopDist: number | null;
      atrVal: number | null;
      orderType: SimulatedTrade['orderType'];
      signalBarIdx: number;
      triggerPrice?: number;
      gapAdjusted?: boolean;
    }): boolean => {
      const m = entryParams.memberIdx;
      const s = sleeves[m];
      const prep = s.prepared;
      const mult = s.costModel.contractMultiplier || 1;

      const fxCheck = getFxChecked(m, ts);
      if (fxCheck.rate == null) {
        fxAffectedSet.add(s.alloc.symbol);
        runtimeBlockedReason = fxCheck.reason || `Stale FX rate at entry for ${s.alloc.symbol}`;
        return false;
      }
      const fxEntry = fxCheck.rate;

      const dailyLossPct =
        dailyStartEquity > 0 ? Math.max(0, ((dailyStartEquity - accountEquity) / dailyStartEquity) * 100) : 0;
      const currentDdPct =
        peakEquity > 0 ? Math.min(100, Math.max(0, ((peakEquity - accountEquity) / peakEquity) * 100)) : 0;

      const liveAllocatedEquity = Math.max(0, accountEquity) * (s.alloc.capitalWeightPct / weightSum);
      const liveEqQuote = liveAllocatedEquity / fxEntry;
      const sleeveRisk =
        s.strategy.risk.sizingMode === 'fixed_cash_risk'
          ? { ...s.strategy.risk, fixedCashRisk: s.strategy.risk.fixedCashRisk / fxEntry }
          : s.strategy.risk;

      const sleeveDecision = evaluatePositionSizingAndRisk({
        barIdx: entryParams.barIdx,
        ts,
        symbol: s.alloc.symbol,
        side: entryParams.side,
        entryPrice: entryParams.refPrice,
        stopDistance: entryParams.stopDist,
        atrValue: entryParams.atrVal,
        barVolume: entryParams.barVolume,
        equity: liveEqQuote,
        peakEquity: Math.max(liveEqQuote, (sleevePeakEq[m] || s.allocatedCapital) / fxEntry),
        dailyStartEquity: Math.max(1e-6, (sleeveDailyStartEq[m] || liveAllocatedEquity) / fxEntry),
        currentOpenPositions: memberOpenPos[m],
        currentPortfolioNotional: memberExposureNotional[m] / fxEntry,
        risk: sleeveRisk,
        costModel: s.costModel,
      });

      const sizingMode = s.strategy.risk.sizingMode;
      const usesLiveEquitySizing =
        sizingMode === 'pct_equity_risk' ||
        sizingMode === 'stop_distance' ||
        sizingMode === 'volatility_atr';

      let rejectReason: string | null = null;
      if (!sleeveDecision.approved || sleeveDecision.approvedQty <= 0) {
        rejectReason = sleeveDecision.reason;
      } else {
        const tradeNotionalBase = Math.abs(entryParams.refPrice * sleeveDecision.approvedQty * mult * fxEntry);
        const projectedNotional = combinedNotional + tradeNotionalBase;
        const safeEquity = Math.max(1e-6, accountEquity);
        const projectedExposurePct = (projectedNotional / safeEquity) * 100;
        const projectedLeverage = projectedNotional / safeEquity;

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
        } else {
          const fill = computeLegExecutionCost({
            referencePrice: entryParams.refPrice,
            qty: sleeveDecision.approvedQty,
            action: entryParams.side === 'LONG' ? 'BUY' : 'SELL',
            isMaker: entryParams.isMaker,
            costModel: s.costModel,
          });
          const entryFeeBase = fill.totalFee * fxEntry;
          cashBalance -= entryFeeBase;
          realizedPnlByMember[m] -= entryFeeBase;
          accountEquity -= entryFeeBase;

          const stopPx =
            entryParams.stopDist != null && entryParams.stopDist > 0
              ? roundToTick(
                  entryParams.side === 'LONG'
                    ? fill.execPrice - entryParams.stopDist
                    : fill.execPrice + entryParams.stopDist,
                  s.costModel.tickSize
                )
              : null;
          const targetPx = computeSleeveTargetPx(
            s.strategy,
            prep.tpVal,
            s.costModel.tickSize,
            entryParams.side,
            fill.execPrice,
            entryParams.stopDist,
            entryParams.atrVal
          );
          const riskDist =
            entryParams.stopDist != null && entryParams.stopDist > 0
              ? entryParams.stopDist
              : fill.execPrice * 0.02;
          const initialNotionalQuote = fill.execPrice * sleeveDecision.approvedQty * mult;
          const execNotionalBase = initialNotionalQuote * fxEntry;

          if (usesLiveEquitySizing) liveSizedCountByMember[m]++;
          openPositions.push({
            id: nextPositionId++,
            memberIdx: m,
            side: entryParams.side,
            entryIdx: entryParams.barIdx,
            entryTs: ts,
            entryPx: fill.execPrice,
            initialQty: sleeveDecision.approvedQty,
            remainingQty: sleeveDecision.approvedQty,
            initialNotionalQuote,
            stopPx,
            targetPx,
            initialRiskDist: riskDist,
            trailAnchor: fill.execPrice,
            breakEvenMoved: false,
            firedPartials: new Set(),
            realizedGrossQuote: 0,
            totalFeesQuote: fill.totalFee,
            totalSlippageQuote: fill.slippageCost,
            realizedBaseNetSoFar: -entryFeeBase,
            totalFeesBase: entryFeeBase,
            totalSlippageBase: fill.slippageCost * fxEntry,
            maePct: 0,
            mfePct: 0,
            partialFills: [
              {
                barIdx: entryParams.barIdx,
                ts,
                price: fill.execPrice,
                qty: sleeveDecision.approvedQty,
                reason: 'entry',
                fee: fill.totalFee,
                slippageCost: fill.slippageCost,
                triggerPrice: entryParams.triggerPrice,
                gapAdjusted: entryParams.gapAdjusted,
                requestedQty: sleeveDecision.requestedQty,
                availableQty: sleeveDecision.availableQty,
                remainingQty: sleeveDecision.remainingQty,
                unfilledQty: sleeveDecision.unfilledQty,
                cancelledQty: sleeveDecision.cancelledQty,
                isPartialFill: sleeveDecision.isPartialFill,
              },
            ],
            regimeAtEntry: prep.seriesCtx.regimes[Math.max(0, entryParams.signalBarIdx)] || 'ranging',
            sessionAtEntry: classifySessionUtc(ts),
            orderType: entryParams.orderType,
            weightedExitNum: 0,
            weightedExitDen: 0,
            entryFxRate: fxEntry,
          });

          combinedNotional += execNotionalBase;
          memberExposureNotional[m] += execNotionalBase;
          memberOpenPos[m]++;
          portfolioRiskDecisions.push({
            barIdx: i,
            ts,
            symbol: s.alloc.symbol,
            side: entryParams.side,
            approved: true,
            reason: `Approved (live eq $${liveAllocatedEquity.toFixed(0)}, port exp ${projectedExposurePct.toFixed(1)}%, lev ${projectedLeverage.toFixed(2)}x)`,
            requestedQty: sleeveDecision.requestedQty,
            approvedQty: sleeveDecision.approvedQty,
            availableQty: sleeveDecision.availableQty,
            filledQty: sleeveDecision.filledQty,
            remainingQty: sleeveDecision.remainingQty,
            unfilledQty: sleeveDecision.unfilledQty,
            cancelledQty: sleeveDecision.cancelledQty,
            isPartialFill: sleeveDecision.isPartialFill,
            partialFillNote: sleeveDecision.partialFillNote,
            equityAtCheck: accountEquity,
          });
          return true;
        }
      }

      if (rejectReason) {
        portfolioRejectedCount++;
        rejectedCountByMember[m]++;
        portfolioRiskDecisions.push({
          barIdx: i,
          ts,
          symbol: s.alloc.symbol,
          side: entryParams.side,
          approved: false,
          reason: rejectReason,
          requestedQty: sleeveDecision.requestedQty,
          approvedQty: 0,
          equityAtCheck: accountEquity,
        });
      }
      return false;
    };

    const tryTriggerPendingOrder = (
      m: number,
      po: SleevePendingOrder,
      barIdx: number,
      bar: Bar
    ): 'triggered' | 'expired' | 'pending' => {
      if (barIdx > po.expiresAtIdx) return 'expired';
      const triggered =
        po.orderType === 'limit'
          ? po.side === 'LONG'
            ? bar.l <= po.triggerPrice
            : bar.h >= po.triggerPrice
          : po.side === 'LONG'
            ? bar.h >= po.triggerPrice
            : bar.l <= po.triggerPrice;
      if (!triggered) return 'pending';

      const s = sleeves[m];
      const gapFillPolicy = s.prepared.gapFillPolicy;
      let fillRef = po.triggerPrice;
      let gapAdjusted = false;
      if (gapFillPolicy === 'realistic_gap_open') {
        if (po.orderType === 'stop') {
          if (po.side === 'LONG' && bar.o > po.triggerPrice) {
            fillRef = bar.o;
            gapAdjusted = true;
          } else if (po.side === 'SHORT' && bar.o < po.triggerPrice) {
            fillRef = bar.o;
            gapAdjusted = true;
          }
        } else if (po.orderType === 'limit') {
          if (po.side === 'LONG' && bar.o < po.triggerPrice) {
            fillRef = bar.o;
            gapAdjusted = true;
          } else if (po.side === 'SHORT' && bar.o > po.triggerPrice) {
            fillRef = bar.o;
            gapAdjusted = true;
          }
        }
      }

      const memberPositions = openPositions.filter((p) => p.memberIdx === m);
      const sameSideCount = memberPositions.filter((p) => p.side === po.side).length;
      const canEnter =
        memberPositions.length < Math.max(1, s.strategy.risk.maxConcurrentPositions) &&
        (sameSideCount === 0 || s.strategy.risk.allowPyramiding);

      if (canEnter) {
        attemptPortfolioEntry({
          memberIdx: m,
          side: po.side,
          barIdx,
          refPrice: fillRef,
          barVolume: bar.v,
          isMaker: po.orderType === 'limit' && !gapAdjusted,
          stopDist: po.stopDist,
          atrVal: po.atrVal,
          orderType: po.orderType,
          signalBarIdx: po.placedAtIdx,
          triggerPrice: po.triggerPrice,
          gapAdjusted,
        });
      }
      return 'triggered';
    };

    // 3b. Evaluate pending limit/stop orders & scheduled market entries in deterministic sleeve order
    for (let m = 0; m < sleeves.length; m++) {
      const barIdx = activeBarIdxByMember[m];
      if (barIdx < 0) continue;
      const s = sleeves[m];
      const bar = s.bars[barIdx];

      const pending = pendingOrdersByMember[m];
      for (let oi = pending.length - 1; oi >= 0; oi--) {
        const res = tryTriggerPendingOrder(m, pending[oi], barIdx, bar);
        if (runtimeBlockedReason) return;
        if (res === 'expired' || res === 'triggered') {
          pending.splice(oi, 1);
        }
      }

      const act = scheduledOpenActions[m];
      if (act && act.executeAtTs === ts) {
        scheduledOpenActions[m] = null;
        const sessOk = isSessionAllowed(bar.t, s.strategy.sessionFilter);
        const regimeOk =
          !s.strategy.regimeFilter.enabled ||
          s.strategy.regimeFilter.allowedRegimes.includes(s.prepared.seriesCtx.regimes[act.signalBarIdx]);

        if (sessOk && regimeOk && act.sigLong !== act.sigShort) {
          const side: 'LONG' | 'SHORT' = act.sigLong ? 'LONG' : 'SHORT';
          const memberPositions = openPositions.filter((p) => p.memberIdx === m);
          const sameSideCount = memberPositions.filter((p) => p.side === side).length;
          const canEnter =
            memberPositions.length < Math.max(1, s.strategy.risk.maxConcurrentPositions) &&
            (sameSideCount === 0 || s.strategy.risk.allowPyramiding);

          if (canEnter) {
            if (s.strategy.orders.entryOrderType === 'market') {
              const stopDist = computeSleeveStopDist(s.strategy, s.prepared.stopVal, bar.o, act.atrVal);
              attemptPortfolioEntry({
                memberIdx: m,
                side,
                barIdx,
                refPrice: bar.o,
                barVolume: bar.v,
                isMaker: false,
                stopDist,
                atrVal: act.atrVal,
                orderType: 'market',
                signalBarIdx: act.signalBarIdx,
              });
              if (runtimeBlockedReason) return;
            } else {
              const offFrac = (s.strategy.orders.entryOffsetBps || 0) / 10_000;
              const trigPx =
                s.strategy.orders.entryOrderType === 'limit'
                  ? side === 'LONG'
                    ? act.signalClose * (1 - offFrac)
                    : act.signalClose * (1 + offFrac)
                  : side === 'LONG'
                    ? act.signalClose * (1 + offFrac)
                    : act.signalClose * (1 - offFrac);
              const roundedTrig = roundToTick(Math.max(1e-12, trigPx), s.costModel.tickSize);
              const newPo: SleevePendingOrder = {
                side,
                orderType: s.strategy.orders.entryOrderType,
                triggerPrice: roundedTrig,
                placedAtIdx: act.signalBarIdx,
                expiresAtIdx: act.signalBarIdx + Math.max(1, s.strategy.orders.orderExpiryBars || 3),
                stopDist: computeSleeveStopDist(s.strategy, s.prepared.stopVal, roundedTrig, act.atrVal),
                atrVal: act.atrVal,
              };
              const immediate = tryTriggerPendingOrder(m, newPo, barIdx, bar);
              if (runtimeBlockedReason) return;
              if (immediate === 'pending') {
                pending.push(newPo);
              }
            }
          }
        }
      }
    }

    // 4. Manage open positions intrabar ONLY for sleeves observing a closed bar at `ts`
    for (let pi = openPositions.length - 1; pi >= 0; pi--) {
      const pos = openPositions[pi];
      const m = pos.memberIdx;
      const barIdx = activeBarIdxByMember[m];
      if (barIdx < 0) continue;

      const s = sleeves[m];
      const bar = s.bars[barIdx];
      const gapFillPolicy = s.prepared.gapFillPolicy;
      const curAtr = getAtrVal(s.prepared.atrSeries, barIdx);

      const favMove =
        pos.side === 'LONG'
          ? (bar.h - pos.entryPx) / pos.entryPx
          : (pos.entryPx - bar.l) / pos.entryPx;
      const advMove =
        pos.side === 'LONG'
          ? (pos.entryPx - bar.l) / pos.entryPx
          : (bar.h - pos.entryPx) / pos.entryPx;
      if (favMove * 100 > pos.mfePct) pos.mfePct = favMove * 100;
      if (advMove * 100 > pos.maePct) pos.maePct = advMove * 100;

      const hit = checkBarHit(bar, pos.side, pos.stopPx, pos.targetPx, intrabarPolicy);
      if (hit === 'stop_loss' && pos.stopPx != null) {
        const reason: PartialFillEvent['reason'] = pos.breakEvenMoved
          ? 'break_even'
          : s.strategy.exits.trailingStopType !== 'none'
            ? 'trailing_stop'
            : 'stop_loss';
        let stopFillRef = pos.stopPx;
        let stopGap = false;
        if (gapFillPolicy === 'realistic_gap_open') {
          if (pos.side === 'LONG' && bar.o < pos.stopPx) {
            stopFillRef = bar.o;
            stopGap = true;
          } else if (pos.side === 'SHORT' && bar.o > pos.stopPx) {
            stopFillRef = bar.o;
            stopGap = true;
          }
        }
        const res = reducePortfolioPosition(pos, pos.remainingQty, stopFillRef, barIdx, ts, reason, false, undefined, {
          triggerPrice: pos.stopPx,
          gapAdjusted: stopGap,
        });
        if (!res.fxOk) return;
        openPositions.splice(pi, 1);
        continue;
      }

      if (s.strategy.exits.partialExits.length > 0 && pos.remainingQty > 0) {
        let closedFull = false;
        for (const pe of s.strategy.exits.partialExits) {
          if (pos.firedPartials.has(pe.id)) continue;
          const targetPx =
            pe.triggerType === 'rr'
              ? pos.side === 'LONG'
                ? pos.entryPx + pos.initialRiskDist * pe.triggerValue
                : pos.entryPx - pos.initialRiskDist * pe.triggerValue
              : pos.side === 'LONG'
                ? pos.entryPx * (1 + pe.triggerValue / 100)
                : pos.entryPx * (1 - pe.triggerValue / 100);
          const touched = pos.side === 'LONG' ? bar.h >= targetPx : bar.l <= targetPx;
          if (touched) {
            pos.firedPartials.add(pe.id);
            let tpRef = targetPx;
            let tpGap = false;
            if (gapFillPolicy === 'realistic_gap_open') {
              if (pos.side === 'LONG' && bar.o > targetPx) {
                tpRef = bar.o;
                tpGap = true;
              } else if (pos.side === 'SHORT' && bar.o < targetPx) {
                tpRef = bar.o;
                tpGap = true;
              }
            }
            const qtyToClose = pos.initialQty * (Math.max(1, Math.min(100, pe.closePct)) / 100);
            const res = reducePortfolioPosition(pos, qtyToClose, tpRef, barIdx, ts, 'partial_tp', !tpGap, undefined, {
              triggerPrice: targetPx,
              gapAdjusted: tpGap,
            });
            if (!res.fxOk) return;
            if (res.closed) {
              closedFull = true;
              break;
            }
          }
        }
        if (closedFull) {
          openPositions.splice(pi, 1);
          continue;
        }
      }

      if (hit === 'take_profit' && pos.targetPx != null) {
        let tpFillRef = pos.targetPx;
        let tpGap = false;
        if (gapFillPolicy === 'realistic_gap_open') {
          if (pos.side === 'LONG' && bar.o > pos.targetPx) {
            tpFillRef = bar.o;
            tpGap = true;
          } else if (pos.side === 'SHORT' && bar.o < pos.targetPx) {
            tpFillRef = bar.o;
            tpGap = true;
          }
        }
        const res = reducePortfolioPosition(pos, pos.remainingQty, tpFillRef, barIdx, ts, 'take_profit', !tpGap, undefined, {
          triggerPrice: pos.targetPx,
          gapAdjusted: tpGap,
        });
        if (!res.fxOk) return;
        openPositions.splice(pi, 1);
        continue;
      }

      if (s.strategy.exits.maxHoldBars != null && s.strategy.exits.maxHoldBars > 0) {
        const held = barIdx - pos.entryIdx + 1;
        if (held >= s.strategy.exits.maxHoldBars) {
          const res = reducePortfolioPosition(pos, pos.remainingQty, bar.c, barIdx, ts, 'time_stop', false);
          if (!res.fxOk) return;
          openPositions.splice(pi, 1);
          continue;
        }
      }

      if (s.strategy.exits.breakEvenEnabled && !pos.breakEvenMoved && pos.initialRiskDist > 0) {
        const curR =
          pos.side === 'LONG'
            ? (bar.h - pos.entryPx) / pos.initialRiskDist
            : (pos.entryPx - bar.l) / pos.initialRiskDist;
        if (curR >= s.strategy.exits.breakEvenTriggerR) {
          const off = pos.entryPx * (s.strategy.exits.breakEvenOffsetBps / 10_000);
          const bePx = pos.side === 'LONG' ? pos.entryPx + off : pos.entryPx - off;
          if (pos.side === 'LONG' && (pos.stopPx == null || bePx > pos.stopPx)) {
            pos.stopPx = roundToTick(bePx, s.costModel.tickSize);
            pos.breakEvenMoved = true;
          } else if (pos.side === 'SHORT' && (pos.stopPx == null || bePx < pos.stopPx)) {
            pos.stopPx = roundToTick(bePx, s.costModel.tickSize);
            pos.breakEvenMoved = true;
          }
        }
      }

      if (s.strategy.exits.trailingStopType !== 'none' && s.strategy.exits.trailingStopValue > 0) {
        const trailDist =
          s.strategy.exits.trailingStopType === 'fixed_pct'
            ? bar.c * (s.strategy.exits.trailingStopValue / 100)
            : curAtr != null
              ? curAtr * s.strategy.exits.trailingStopValue
              : null;
        if (trailDist != null && trailDist > 0) {
          if (pos.side === 'LONG') {
            pos.trailAnchor = Math.max(pos.trailAnchor, bar.h);
            const candidate = roundToTick(pos.trailAnchor - trailDist, s.costModel.tickSize);
            if (pos.stopPx == null || candidate > pos.stopPx) pos.stopPx = candidate;
          } else {
            pos.trailAnchor = Math.min(pos.trailAnchor, bar.l);
            const candidate = roundToTick(pos.trailAnchor + trailDist, s.costModel.tickSize);
            if (pos.stopPx == null || candidate < pos.stopPx) pos.stopPx = candidate;
          }
        }
      }
    }

    // 5. Evaluate causal closed-bar signals on each active sleeve -> schedule for its next bar open
    for (let m = 0; m < sleeves.length; m++) {
      const barIdx = activeBarIdxByMember[m];
      if (barIdx < 0) continue;
      const prep = sleeves[m].prepared;
      if (barIdx + 1 >= prep.closedBars.length) continue;
      const nextBar = prep.closedBars[barIdx + 1];
      const sigLong = prep.allowLong && prep.entryLong.evaluate(barIdx);
      const sigShort = prep.allowShort && prep.entryShort.evaluate(barIdx);
      const sigExitLong = prep.exitLong.evaluate(barIdx);
      const sigExitShort = prep.exitShort.evaluate(barIdx);

      scheduledOpenActions[m] = {
        executeAtTs: nextBar.t,
        executeBarIdx: barIdx + 1,
        signalBarIdx: barIdx,
        signalClose: prep.closedBars[barIdx].c,
        atrVal: getAtrVal(prep.atrSeries, barIdx),
        sigLong,
        sigShort,
        sigExitLong,
        sigExitShort,
      };
    }

    // 6. End-of-timestamp mark-to-market using closing prices (never fabricating OHLC)
    const endMtm = computeLiveMtmState(ts);
    if (!endMtm.ok) return;

    accountEquity = cashBalance + endMtm.unrealizedTotal;
    if (accountEquity > peakEquity) peakEquity = accountEquity;
    const ddPct = peakEquity > 0 ? Math.min(100, Math.max(0, ((peakEquity - accountEquity) / peakEquity) * 100)) : 0;
    if (ddPct > maxDdPct) maxDdPct = ddPct;

    const effLev = accountEquity > 0 ? endMtm.combinedNotional / accountEquity : 0;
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
      const mEq = mBal + endMtm.memberUnrealized[m];
      if (mEq > sleevePeakEq[m]) sleevePeakEq[m] = mEq;
      const mDd = sleevePeakEq[m] > 0 ? Math.min(100, Math.max(0, ((sleevePeakEq[m] - mEq) / sleevePeakEq[m]) * 100)) : 0;
      const mExp = mEq > 0 ? (endMtm.memberExposureNotional[m] / mEq) * 100 : 0;
      sleeveCurvePoints[m].push({
        barIdx: sleeveCurvePoints[m].length,
        ts,
        equity: mEq,
        balance: mBal,
        drawdownPct: mDd,
        exposurePct: mExp,
        openPositions: endMtm.memberOpenPos[m],
      });
    }
  };

  const finalize = (processedTs: number, cancelled: boolean): PortfolioReport => {
    if (runtimeBlockedReason) {
      const affected = Array.from(fxAffectedSet);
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

    // Close any remaining open positions on last processed timestamp with STRICT causal FX validation
    if (openPositions.length > 0 && processedTs > 0) {
      const finalTs = sortedTs[processedTs - 1];
      const finalFxByPosId = new Map<number, number>();
      const finalizeBlockedReasons: string[] = [];

      for (const pos of openPositions) {
        const fxCheck = getFxChecked(pos.memberIdx, finalTs);
        if (fxCheck.rate == null) {
          const sym = sleeves[pos.memberIdx].alloc.symbol;
          fxAffectedSet.add(sym);
          finalizeBlockedReasons.push(
            fxCheck.reason || `Missing or stale causal FX rate at final close for ${sym}.`
          );
        } else {
          finalFxByPosId.set(pos.id, fxCheck.rate);
        }
      }

      if (finalizeBlockedReasons.length > 0) {
        const uniqReasons = Array.from(new Set(finalizeBlockedReasons));
        currencyWarnings.push(...uniqReasons);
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
        return helper.buildBlockedReport(
          uniqReasons,
          Array.from(fxAffectedSet),
          sortedTs.slice(0, processedTs),
          fullyCoveredTimestamps,
          partialTimestamps
        );
      }

      for (let pi = openPositions.length - 1; pi >= 0; pi--) {
        const pos = openPositions[pi];
        const px = lastCloseByMember[pos.memberIdx] || pos.entryPx;
        const barIdx = Math.max(0, (sleeves[pos.memberIdx].prepared.barIndexByTs.get(finalTs) ?? sleeves[pos.memberIdx].bars.length - 1));
        const fxFinal = finalFxByPosId.get(pos.id)!;
        reducePortfolioPosition(pos, pos.remainingQty, px, barIdx, finalTs, 'end_of_test', false, fxFinal);
        openPositions.splice(pi, 1);
      }

      if (combinedCurve.length > 0) {
        const last = combinedCurve[combinedCurve.length - 1];
        last.equity = cashBalance;
        last.balance = cashBalance;
        last.openPositions = 0;
        last.exposurePct = 0;
        if (cashBalance > peakEquity) peakEquity = cashBalance;
        last.drawdownPct = peakEquity > 0 ? Math.min(100, Math.max(0, ((peakEquity - cashBalance) / peakEquity) * 100)) : 0;
      }
      for (let m = 0; m < sleeves.length; m++) {
        const pts = sleeveCurvePoints[m];
        if (pts.length > 0) {
          const last = pts[pts.length - 1];
          const mBal = sleeves[m].allocatedCapital + realizedPnlByMember[m];
          last.equity = mBal;
          last.balance = mBal;
          last.openPositions = 0;
          last.exposurePct = 0;
        }
      }
    }

    const finalProcessedTs = processedTs > 0 ? sortedTs[processedTs - 1] : null;
    const members: PortfolioMemberResult[] = sleeves.map((s, m) => {
      const constrainedTrades = acceptedTradesByMember[m];
      const memberBarsTotal = s.bars.length;
      const memberBarsProcessed =
        finalProcessedTs == null
          ? 0
          : processedTs >= sortedTs.length
            ? memberBarsTotal
            : s.bars.filter((b) => b.t <= finalProcessedTs).length;
      const constrainedReport = buildPerformanceReport({
        startingCapital: s.allocatedCapital,
        trades: constrainedTrades,
        equityCurve: sleeveCurvePoints[m],
        riskDecisions: portfolioRiskDecisions.filter((d) => d.symbol === s.alloc.symbol),
        intrabarPolicy,
        costModelSnapshot: s.costModel,
        riskConfigSnapshot: s.strategy.risk,
        datasetInfo:
          processedTs < sortedTs.length && finalProcessedTs != null
            ? {
                ...s.standaloneReport.datasetInfo,
                closedBarCount: memberBarsProcessed,
                endTs: finalProcessedTs,
              }
            : s.standaloneReport.datasetInfo,
        limitations: [
          ...s.standaloneReport.limitations,
          `Portfolio-constrained sleeve: ${rejectedCountByMember[m]} candidate trade(s) blocked by shared-account or live sizing limits.`,
        ],
        cancelled,
      });
      constrainedReport.barsProcessed = memberBarsProcessed;
      constrainedReport.barsTotal = memberBarsTotal;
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
        processedTs > 0
          ? `Portfolio simulation cancelled after ${processedTs}/${sortedTs.length} observed timestamps; open positions closed at last processed timestamp.`
          : 'Portfolio simulation cancelled before processing any timestamp.'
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
    isBlocked: () => Boolean(runtimeBlockedReason),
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
    'Shared-account chronological portfolio simulation evaluates sleeve strategy signals, pending orders, and intrabar exits directly against live open positions on observed closed-bar timestamps, dynamically sizes positions off live portfolio equity, and enforces combined exposure, leverage, position-count, daily-loss, and drawdown limits.',
    'Missing timestamps and missing/stale cross-currency FX rates are NEVER fabricated or fallen back to stale entry rates.',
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
    if (alloc.marketType === 'coinm') {
      limitations.push(
        `Sleeve ${alloc.symbol} (COIN-M) uses linear quote-P&L approximation (inverse contract convexity is not modeled).`
      );
    }

    const sleeveConfig = {
      startingCapital: allocatedCap,
      intrabarPolicy: params.intrabarPolicy,
      costModel,
      symbol: alloc.symbol,
      timeframe: alloc.timeframe,
      strategyId: strat.id,
      strategyName: strat.name,
    };
    const standaloneReport = runUniversalBacktest(closedBars, strat, sleeveConfig);
    const prepared = prepareStrategySleeveContext(closedBars, strat, sleeveConfig);

    const barCloseByTs = new Map<number, number>();
    for (const b of closedBars) {
      barCloseByTs.set(b.t, b.c);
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
      prepared,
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
  let processedTs = 0;
  for (let i = 0; i < engine.sortedTs.length; i++) {
    engine.stepTimestamp(i);
    processedTs++;
    if (engine.isBlocked()) break;
  }
  return engine.finalize(processedTs, false);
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
    'Shared-account chronological portfolio simulation evaluates sleeve strategy signals, pending orders, and intrabar exits directly against live open positions on observed closed-bar timestamps, dynamically sizes positions off live portfolio equity, and enforces combined exposure, leverage, position-count, daily-loss, and drawdown limits.',
    'Missing timestamps and missing/stale cross-currency FX rates are NEVER fabricated or fallen back to stale entry rates.',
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
    if (alloc.marketType === 'coinm') {
      limitations.push(
        `Sleeve ${alloc.symbol} (COIN-M) uses linear quote-P&L approximation (inverse contract convexity is not modeled).`
      );
    }
    const sleeveConfig = {
      startingCapital: allocatedCap,
      intrabarPolicy: params.intrabarPolicy,
      costModel,
      symbol: alloc.symbol,
      timeframe: alloc.timeframe,
      strategyId: strat.id,
      strategyName: strat.name,
    };
    const standaloneReport = await runUniversalBacktestAsync(
      closedBars,
      strat,
      sleeveConfig,
      undefined,
      { shouldCancel: hooks?.shouldCancel }
    );

    if (standaloneReport.cancelled || hooks?.shouldCancel?.()) {
      cancelled = true;
      break;
    }

    const prepared = prepareStrategySleeveContext(closedBars, strat, sleeveConfig);
    const barCloseByTs = new Map<number, number>();
    for (const b of closedBars) {
      barCloseByTs.set(b.t, b.c);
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
      prepared,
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
    if (i % 120 === 0) {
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
    if (engine.isBlocked()) break;
  }

  return engine.finalize(processedTs, cancelled);
}
