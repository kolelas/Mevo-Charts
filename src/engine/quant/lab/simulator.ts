/**
 * MEVO Charts — Universal Historical Backtesting Engine
 *
 * Strategy-agnostic chronological simulator executing any validated StrategyDefinition
 * using causal closed-bar signals, explicit intrabar event ordering, market/limit/stop
 * pending orders, partial exits, trailing stops, break-even transitions, reversals,
 * multi-position management, execution costs, and shared risk decision logging.
 */

import type { Bar } from '../../../types/mevo';
import { calcATR } from '../../indicators';
import type { compileMevoScript } from '../../mevoscript/runtime';
import { buildPerformanceReport } from './analytics';
import {
  computeHoldingCarryCosts,
  computeLegExecutionCost,
  evaluatePositionSizingAndRisk,
  roundToTick,
} from './costsAndRisk';
import {
  classifySessionUtc,
  collectReferencedSecondarySymbols,
  collectReferencedTimeframes,
  compileConditionGroup,
  createSeriesContext,
  isSessionAllowed,
  resolveParamMap,
} from './seriesEngine';
import { computeDatasetFingerprint } from './storage';
import type {
  BacktestDatasetInfo,
  BacktestRunConfig,
  EquityPoint,
  GapFillPolicy,
  PartialFillEvent,
  PerformanceReport,
  RiskDecisionRecord,
  SimulatedTrade,
  StrategyDefinition,
} from './types';

interface OpenPosition {
  id: number;
  side: 'LONG' | 'SHORT';
  entryIdx: number;
  entryTs: number;
  entryPx: number;
  initialQty: number;
  remainingQty: number;
  initialNotional: number;
  stopPx: number | null;
  targetPx: number | null;
  initialRiskDist: number;
  trailAnchor: number;
  breakEvenMoved: boolean;
  firedPartials: Set<string>;
  realizedGross: number;
  totalFees: number;
  totalSlippage: number;
  maePct: number;
  mfePct: number;
  partialFills: PartialFillEvent[];
  regimeAtEntry: SimulatedTrade['regimeAtEntry'];
  sessionAtEntry: SimulatedTrade['sessionAtEntry'];
  orderType: SimulatedTrade['orderType'];
  weightedExitNum: number;
  weightedExitDen: number;
}

interface PendingOrder {
  side: 'LONG' | 'SHORT';
  orderType: 'limit' | 'stop';
  triggerPrice: number;
  placedAtIdx: number;
  expiresAtIdx: number;
  stopDist: number | null;
  atrVal: number | null;
}

export interface UniversalBacktestRuntimeCache {
  seriesCache?: Map<string, (number | null)[]>;
  compiledScriptCache?: Map<string, ReturnType<typeof compileMevoScript>>;
}

export interface UniversalBacktestAsyncHooks {
  shouldCancel?: () => boolean;
  onProgress?: (pct: number, barsDone: number, barsTotal: number) => void;
  yieldEveryBars?: number;
}

export interface PreparedStrategySleeve {
  closedBars: Bar[];
  barIndexByTs: Map<number, number>;
  datasetInfo: BacktestDatasetInfo;
  limitations: string[];
  gapFillPolicy: GapFillPolicy;
  paramMap: Record<string, number>;
  seriesCtx: ReturnType<typeof createSeriesContext>;
  entryLong: ReturnType<typeof compileConditionGroup>;
  entryShort: ReturnType<typeof compileConditionGroup>;
  exitLong: ReturnType<typeof compileConditionGroup>;
  exitShort: ReturnType<typeof compileConditionGroup>;
  atrSeries: (number | null)[];
  stopVal: number;
  tpVal: number;
  allowLong: boolean;
  allowShort: boolean;
}

export function getAtrVal(atrSeries: (number | null)[], i: number): number | null {
  const v = atrSeries[i];
  return v != null && Number.isFinite(v) && v > 0 ? v : null;
}

export function checkBarHit(
  bar: Bar,
  side: 'LONG' | 'SHORT',
  stopPx: number | null,
  targetPx: number | null,
  policy: BacktestRunConfig['intrabarPolicy']
): 'stop_loss' | 'take_profit' | null {
  const slHit = stopPx != null && (side === 'LONG' ? bar.l <= stopPx : bar.h >= stopPx);
  const tpHit = targetPx != null && (side === 'LONG' ? bar.h >= targetPx : bar.l <= targetPx);
  if (!slHit && !tpHit) return null;
  if (slHit && !tpHit) return 'stop_loss';
  if (tpHit && !slHit) return 'take_profit';
  if (policy === 'optimistic_tp_first') return 'take_profit';
  if (policy === 'ohlc_path_heuristic') {
    const dOpenLow = Math.abs(bar.o - bar.l);
    const dOpenHigh = Math.abs(bar.h - bar.o);
    if (side === 'LONG') {
      return dOpenLow <= dOpenHigh ? 'stop_loss' : 'take_profit';
    }
    return dOpenHigh <= dOpenLow ? 'stop_loss' : 'take_profit';
  }
  return 'stop_loss';
}

export function computeSleeveStopDist(
  strategy: StrategyDefinition,
  stopVal: number,
  entryPx: number,
  atrVal: number | null
): number | null {
  if (strategy.exits.stopLossType === 'fixed_pct' && stopVal > 0) {
    return entryPx * (stopVal / 100);
  }
  if (strategy.exits.stopLossType === 'atr_mult' && stopVal > 0 && atrVal != null) {
    return atrVal * stopVal;
  }
  return null;
}

export function computeSleeveTargetPx(
  strategy: StrategyDefinition,
  tpVal: number,
  tickSize: number,
  side: 'LONG' | 'SHORT',
  entryPx: number,
  stopDist: number | null,
  atrVal: number | null
): number | null {
  let dist: number | null = null;
  if (strategy.exits.takeProfitType === 'fixed_pct' && tpVal > 0) {
    dist = entryPx * (tpVal / 100);
  } else if (strategy.exits.takeProfitType === 'rr_mult' && tpVal > 0 && stopDist != null && stopDist > 0) {
    dist = stopDist * tpVal;
  } else if (strategy.exits.takeProfitType === 'atr_mult' && tpVal > 0 && atrVal != null) {
    dist = atrVal * tpVal;
  }
  if (dist == null || dist <= 0) return null;
  return roundToTick(side === 'LONG' ? entryPx + dist : Math.max(1e-12, entryPx - dist), tickSize);
}

export function prepareStrategySleeveContext(
  rawBars: Bar[],
  strategy: StrategyDefinition,
  config: BacktestRunConfig,
  runtimeCache?: UniversalBacktestRuntimeCache
): PreparedStrategySleeve {
  const closedBars =
    rawBars.length > 0 && rawBars[rawBars.length - 1].isClosed === false
      ? rawBars.slice(0, -1)
      : rawBars;
  const symbol = config.symbol || 'UNKNOWN';
  const timeframe = config.timeframe || '1h';
  const provider = config.provider || 'unknown';
  const providerId = config.providerId || 'unknown';
  const marketType = config.costModel.marketType;
  const sourceKind =
    config.sourceKind ||
    (marketType === 'synthetic' ? 'synthetic' : marketType === 'csv' ? 'imported' : 'unknown');
  const gapFillPolicy: GapFillPolicy = config.gapFillPolicy || 'realistic_gap_open';

  const startIdx = Math.max(0, Math.min(closedBars.length, config.startIdx ?? 0));
  const endIdx = Math.max(startIdx, Math.min(closedBars.length, config.endIdx ?? closedBars.length));
  const barsTotal = Math.max(0, endIdx - startIdx);
  const sliceBars = closedBars.slice(startIdx, endIdx);
  const missingBarCount = sliceBars.filter((b) => b.hasMissingBaseBars).length;
  const completenessPct =
    sliceBars.length > 0 ? Math.max(0, Math.min(100, ((sliceBars.length - missingBarCount) / sliceBars.length) * 100)) : 0;

  const baseDatasetInfo: BacktestDatasetInfo = {
    symbol,
    marketType,
    timeframe,
    provider,
    providerId,
    sourceKind,
    quoteAsset: config.quoteAsset,
    barCount: rawBars.length,
    closedBarCount: barsTotal,
    startTs: endIdx > startIdx ? closedBars[startIdx].t : null,
    endTs: endIdx > startIdx ? closedBars[endIdx - 1].t : null,
    missingBarCount,
    completenessPct,
    freshnessAgeMs: config.freshnessAgeMs ?? null,
    freshnessLabel:
      config.freshnessLabel ||
      (rawBars.length > 0 && rawBars[rawBars.length - 1].isClosed === false
        ? 'Live forming bar excluded (closed-bar simulation)'
        : 'Closed historical bars'),
    secondarySymbols: collectReferencedSecondarySymbols(strategy),
    secondaryTimeframes: collectReferencedTimeframes(strategy),
  };
  const datasetInfo: BacktestDatasetInfo = {
    ...baseDatasetInfo,
    dataFingerprint: config.dataFingerprint || computeDatasetFingerprint(sliceBars, baseDatasetInfo),
  };

  const limitations: string[] = [];
  const paramMap = resolveParamMap(strategy, config.paramOverrides);
  const seriesCtx = createSeriesContext({
    bars: closedBars,
    baseTf: timeframe,
    baseSymbol: symbol,
    paramMap,
    secondaryBarsBySymbol: config.secondaryBarsBySymbol,
    scriptSourcesById: config.scriptSourcesById,
    sharedCache: runtimeCache?.seriesCache,
    sharedCompiledScripts: runtimeCache?.compiledScriptCache,
  });

  const entryLong = compileConditionGroup(seriesCtx, strategy.entryLong);
  const entryShort = compileConditionGroup(seriesCtx, strategy.entryShort);
  const exitLong = compileConditionGroup(seriesCtx, strategy.exitLong);
  const exitShort = compileConditionGroup(seriesCtx, strategy.exitShort);

  if (seriesCtx.scriptErrors.length > 0) {
    limitations.push(...Array.from(new Set(seriesCtx.scriptErrors)).slice(0, 3));
  }

  const atrKey = `ind:${symbol}:${timeframe}:atr:${strategy.exits.atrPeriod || 14}:1:value:${closedBars.length}`;
  let atrSeries = seriesCtx.cache.get(atrKey);
  if (!atrSeries) {
    atrSeries = calcATR(closedBars, Math.max(2, strategy.exits.atrPeriod || 14));
    seriesCtx.cache.set(atrKey, atrSeries);
  }

  const stopVal =
    strategy.exits.stopLossParamId && paramMap[strategy.exits.stopLossParamId] != null
      ? paramMap[strategy.exits.stopLossParamId]
      : strategy.exits.stopLossValue;
  const tpVal =
    strategy.exits.takeProfitParamId && paramMap[strategy.exits.takeProfitParamId] != null
      ? paramMap[strategy.exits.takeProfitParamId]
      : strategy.exits.takeProfitValue;

  const barIndexByTs = new Map<number, number>();
  for (let i = 0; i < closedBars.length; i++) {
    barIndexByTs.set(closedBars[i].t, i);
  }

  return {
    closedBars,
    barIndexByTs,
    datasetInfo,
    limitations,
    gapFillPolicy,
    paramMap,
    seriesCtx,
    entryLong,
    entryShort,
    exitLong,
    exitShort,
    atrSeries,
    stopVal,
    tpVal,
    allowLong: strategy.directionMode === 'both' || strategy.directionMode === 'long',
    allowShort: strategy.directionMode === 'both' || strategy.directionMode === 'short',
  };
}

function createBacktestSession(
  rawBars: Bar[],
  strategy: StrategyDefinition,
  config: BacktestRunConfig,
  runtimeCache?: UniversalBacktestRuntimeCache
) {
  const closedBars =
    rawBars.length > 0 && rawBars[rawBars.length - 1].isClosed === false
      ? rawBars.slice(0, -1)
      : rawBars;

  const symbol = config.symbol || 'UNKNOWN';
  const timeframe = config.timeframe || '1h';
  const provider = config.provider || 'unknown';
  const providerId = config.providerId || 'unknown';
  const marketType = config.costModel.marketType;
  const sourceKind =
    config.sourceKind ||
    (marketType === 'synthetic' ? 'synthetic' : marketType === 'csv' ? 'imported' : 'unknown');
  const gapFillPolicy: GapFillPolicy = config.gapFillPolicy || 'realistic_gap_open';

  const startIdx = Math.max(0, Math.min(closedBars.length, config.startIdx ?? 0));
  const endIdx = Math.max(startIdx, Math.min(closedBars.length, config.endIdx ?? closedBars.length));
  const barsTotal = Math.max(0, endIdx - startIdx);
  const sliceBars = closedBars.slice(startIdx, endIdx);
  const missingBarCount = sliceBars.filter((b) => b.hasMissingBaseBars).length;
  const completenessPct =
    sliceBars.length > 0 ? Math.max(0, Math.min(100, ((sliceBars.length - missingBarCount) / sliceBars.length) * 100)) : 0;

  const baseDatasetInfo: BacktestDatasetInfo = {
    symbol,
    marketType,
    timeframe,
    provider,
    providerId,
    sourceKind,
    quoteAsset: config.quoteAsset,
    barCount: rawBars.length,
    closedBarCount: barsTotal,
    startTs: endIdx > startIdx ? closedBars[startIdx].t : null,
    endTs: endIdx > startIdx ? closedBars[endIdx - 1].t : null,
    missingBarCount,
    completenessPct,
    freshnessAgeMs: config.freshnessAgeMs ?? null,
    freshnessLabel:
      config.freshnessLabel ||
      (rawBars.length > 0 && rawBars[rawBars.length - 1].isClosed === false
        ? 'Live forming bar excluded (closed-bar simulation)'
        : 'Closed historical bars'),
    secondarySymbols: collectReferencedSecondarySymbols(strategy),
    secondaryTimeframes: collectReferencedTimeframes(strategy),
  };
  const datasetInfo: BacktestDatasetInfo = {
    ...baseDatasetInfo,
    dataFingerprint: config.dataFingerprint || computeDatasetFingerprint(sliceBars, baseDatasetInfo),
  };

  const limitations: string[] = [
    `Intrabar OHLC policy: ${config.intrabarPolicy}. Ordinary OHLC bars cannot establish true tick-level event order.`,
    `Gap fill policy: ${gapFillPolicy} (${gapFillPolicy === 'realistic_gap_open' ? 'fills gapped stops/limits/SL/TP at bar open' : 'fills at trigger price even on bar open gaps'}).`,
    `OHLC bar volume participation is an approximation — NOT actual order-book liquidity.`,
    `Cost model provenance — Spread: ${config.costModel.provenance.spread}, Commission: ${config.costModel.provenance.commission}, Slippage: ${config.costModel.provenance.slippage}, Funding: ${config.costModel.provenance.funding}.`,
  ];
  if (marketType === 'synthetic' || sourceKind === 'synthetic' || sourceKind === 'demo') {
    limitations.push('SYNTHETIC / DEMO DATA: Results do not represent real historical exchange prices or fills.');
  }
  if (sourceKind === 'unknown' || provider === 'unknown') {
    limitations.push('Data source / provider metadata was not supplied and is recorded as unknown.');
  }
  if (missingBarCount > 0) {
    limitations.push(`Dataset contains ${missingBarCount} bar(s) flagged with missing base candles; fills/indicators near gaps should be audited.`);
  }
  if (strategy.risk.leverage > 1) {
    limitations.push(`Leverage ${strategy.risk.leverage}x applied to sizing; exchange liquidation engine & ADL are not simulated.`);
  }

  if (barsTotal < 5) {
    limitations.push('Insufficient bars (< 5) in selected window to execute simulation.');
    return {
      earlyReport: buildPerformanceReport({
        startingCapital: config.startingCapital,
        trades: [],
        equityCurve: [],
        riskDecisions: [],
        intrabarPolicy: config.intrabarPolicy,
        gapFillPolicy,
        costModelSnapshot: config.costModel,
        riskConfigSnapshot: strategy.risk,
        datasetInfo,
        limitations,
        cancelled: false,
        barsProcessed: 0,
        barsTotal,
      }),
      startIdx,
      endIdx,
      barsTotal,
      stepBar: (_i: number) => {},
      finalize: (_lastIdx: number, _cancelled: boolean, _barsProcessed: number) =>
        buildPerformanceReport({
          startingCapital: config.startingCapital,
          trades: [],
          equityCurve: [],
          riskDecisions: [],
          intrabarPolicy: config.intrabarPolicy,
          gapFillPolicy,
          costModelSnapshot: config.costModel,
          riskConfigSnapshot: strategy.risk,
          datasetInfo,
          limitations,
          cancelled: false,
          barsProcessed: 0,
          barsTotal,
        }),
    };
  }

  const paramMap = resolveParamMap(strategy, config.paramOverrides);
  const seriesCtx = createSeriesContext({
    bars: closedBars,
    baseTf: timeframe,
    baseSymbol: symbol,
    paramMap,
    secondaryBarsBySymbol: config.secondaryBarsBySymbol,
    scriptSourcesById: config.scriptSourcesById,
    sharedCache: runtimeCache?.seriesCache,
    sharedCompiledScripts: runtimeCache?.compiledScriptCache,
  });

  const entryLong = compileConditionGroup(seriesCtx, strategy.entryLong);
  const entryShort = compileConditionGroup(seriesCtx, strategy.entryShort);
  const exitLong = compileConditionGroup(seriesCtx, strategy.exitLong);
  const exitShort = compileConditionGroup(seriesCtx, strategy.exitShort);

  if (seriesCtx.scriptErrors.length > 0) {
    const uniq = Array.from(new Set(seriesCtx.scriptErrors));
    limitations.push(...uniq.slice(0, 3));
  }

  const atrKey = `ind:${symbol}:${timeframe}:atr:${strategy.exits.atrPeriod || 14}:1:value:${closedBars.length}`;
  let atrSeries = seriesCtx.cache.get(atrKey);
  if (!atrSeries) {
    atrSeries = calcATR(closedBars, Math.max(2, strategy.exits.atrPeriod || 14));
    seriesCtx.cache.set(atrKey, atrSeries);
  }

  const stopVal =
    strategy.exits.stopLossParamId && paramMap[strategy.exits.stopLossParamId] != null
      ? paramMap[strategy.exits.stopLossParamId]
      : strategy.exits.stopLossValue;
  const tpVal =
    strategy.exits.takeProfitParamId && paramMap[strategy.exits.takeProfitParamId] != null
      ? paramMap[strategy.exits.takeProfitParamId]
      : strategy.exits.takeProfitValue;

  const mult = config.costModel.contractMultiplier || 1;
  const costMult = config.costMultiplier ?? 1;
  const slipMult = config.slippageMultiplier ?? 1;
  const stratId = config.strategyId || strategy.id;

  let balance = config.startingCapital;
  let peakEquity = config.startingCapital;
  let curDayKey = -1;
  let dailyStartEquity = config.startingCapital;
  let nextTradeId = 1;

  const positions: OpenPosition[] = [];
  const pendingOrders: PendingOrder[] = [];
  const trades: SimulatedTrade[] = [];
  const riskDecisions: RiskDecisionRecord[] = [];
  const equityCurve: EquityPoint[] = [];

  const allowLong = strategy.directionMode === 'both' || strategy.directionMode === 'long';
  const allowShort = strategy.directionMode === 'both' || strategy.directionMode === 'short';

  const calcPortfolioNotional = (refPx: number) =>
    positions.reduce((s, p) => s + p.remainingQty * refPx * mult, 0);

  const calcUnrealized = (refPx: number) =>
    positions.reduce((s, p) => {
      const diff = p.side === 'LONG' ? refPx - p.entryPx : p.entryPx - refPx;
      return s + diff * p.remainingQty * mult;
    }, 0);

  const computeStopDist = (entryPx: number, atrVal: number | null): number | null => {
    if (strategy.exits.stopLossType === 'fixed_pct' && stopVal > 0) {
      return entryPx * (stopVal / 100);
    }
    if (strategy.exits.stopLossType === 'atr_mult' && stopVal > 0 && atrVal != null) {
      return atrVal * stopVal;
    }
    return null;
  };

  const computeTargetPx = (side: 'LONG' | 'SHORT', entryPx: number, stopDist: number | null, atrVal: number | null): number | null => {
    let dist: number | null = null;
    if (strategy.exits.takeProfitType === 'fixed_pct' && tpVal > 0) {
      dist = entryPx * (tpVal / 100);
    } else if (strategy.exits.takeProfitType === 'rr_mult' && tpVal > 0 && stopDist != null && stopDist > 0) {
      dist = stopDist * tpVal;
    } else if (strategy.exits.takeProfitType === 'atr_mult' && tpVal > 0 && atrVal != null) {
      dist = atrVal * tpVal;
    }
    if (dist == null || dist <= 0) return null;
    return roundToTick(side === 'LONG' ? entryPx + dist : Math.max(1e-12, entryPx - dist), config.costModel.tickSize);
  };

  const openPosition = (params: {
    side: 'LONG' | 'SHORT';
    barIdx: number;
    ts: number;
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
    const eqNow = balance + calcUnrealized(params.refPrice);
    const decision = evaluatePositionSizingAndRisk({
      barIdx: params.barIdx,
      ts: params.ts,
      symbol,
      side: params.side,
      entryPrice: params.refPrice,
      stopDistance: params.stopDist,
      atrValue: params.atrVal,
      barVolume: params.barVolume,
      equity: eqNow,
      peakEquity,
      dailyStartEquity,
      currentOpenPositions: positions.length,
      currentPortfolioNotional: calcPortfolioNotional(params.refPrice),
      risk: strategy.risk,
      costModel: config.costModel,
    });
    if (!config.suppressDiagnostics) {
      riskDecisions.push(decision);
    }
    if (!decision.approved || decision.approvedQty <= 0) {
      return false;
    }

    const fill = computeLegExecutionCost({
      referencePrice: params.refPrice,
      qty: decision.approvedQty,
      action: params.side === 'LONG' ? 'BUY' : 'SELL',
      isMaker: params.isMaker,
      costModel: config.costModel,
      costMultiplier: costMult,
      slippageMultiplier: slipMult,
    });

    balance -= fill.totalFee;
    const stopPx =
      params.stopDist != null && params.stopDist > 0
        ? roundToTick(
            params.side === 'LONG'
              ? fill.execPrice - params.stopDist
              : fill.execPrice + params.stopDist,
            config.costModel.tickSize
          )
        : null;
    const targetPx = computeTargetPx(params.side, fill.execPrice, params.stopDist, params.atrVal);
    const riskDist = params.stopDist != null && params.stopDist > 0 ? params.stopDist : fill.execPrice * 0.02;

    positions.push({
      id: nextTradeId++,
      side: params.side,
      entryIdx: params.barIdx,
      entryTs: params.ts,
      entryPx: fill.execPrice,
      initialQty: decision.approvedQty,
      remainingQty: decision.approvedQty,
      initialNotional: fill.execPrice * decision.approvedQty * mult,
      stopPx,
      targetPx,
      initialRiskDist: riskDist,
      trailAnchor: fill.execPrice,
      breakEvenMoved: false,
      firedPartials: new Set(),
      realizedGross: 0,
      totalFees: fill.totalFee,
      totalSlippage: fill.slippageCost,
      maePct: 0,
      mfePct: 0,
      partialFills: [
        {
          barIdx: params.barIdx,
          ts: params.ts,
          price: fill.execPrice,
          qty: decision.approvedQty,
          reason: 'entry',
          fee: fill.totalFee,
          slippageCost: fill.slippageCost,
          triggerPrice: params.triggerPrice,
          gapAdjusted: params.gapAdjusted,
          requestedQty: decision.requestedQty,
          availableQty: decision.availableQty,
          remainingQty: decision.remainingQty,
          unfilledQty: decision.unfilledQty,
          cancelledQty: decision.cancelledQty,
          isPartialFill: decision.isPartialFill,
        },
      ],
      regimeAtEntry: seriesCtx.regimes[Math.max(0, params.signalBarIdx)] || 'ranging',
      sessionAtEntry: classifySessionUtc(params.ts),
      orderType: params.orderType,
      weightedExitNum: 0,
      weightedExitDen: 0,
    });
    return true;
  };

  const reducePosition = (
    pos: OpenPosition,
    closeQty: number,
    refPrice: number,
    barIdx: number,
    ts: number,
    reason: PartialFillEvent['reason'],
    isMaker: boolean,
    extra?: { triggerPrice?: number; gapAdjusted?: boolean }
  ): boolean => {
    const qty = Math.min(pos.remainingQty, Math.max(0, closeQty));
    if (qty <= 0) return false;

    const fill = computeLegExecutionCost({
      referencePrice: refPrice,
      qty,
      action: pos.side === 'LONG' ? 'SELL' : 'BUY',
      isMaker,
      costModel: config.costModel,
      costMultiplier: costMult,
      slippageMultiplier: slipMult,
    });

    const grossLeg =
      (pos.side === 'LONG' ? fill.execPrice - pos.entryPx : pos.entryPx - fill.execPrice) *
      qty *
      mult;
    pos.realizedGross += grossLeg;
    pos.totalFees += fill.totalFee;
    pos.totalSlippage += fill.slippageCost;
    pos.remainingQty -= qty;
    pos.weightedExitNum += fill.execPrice * qty;
    pos.weightedExitDen += qty;
    balance += grossLeg - fill.totalFee;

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
        notional: pos.initialNotional,
        holdingMs: holdMs,
        side: pos.side,
        costModel: config.costModel,
        costMultiplier: costMult,
        actualFundingRateBpsPer8h: config.useActualFundingRate,
      });
      balance -= carry.fundingCost + carry.borrowCost;
      const netPnl = pos.realizedGross - pos.totalFees - carry.fundingCost - carry.borrowCost;
      const avgExitPx = pos.weightedExitDen > 0 ? pos.weightedExitNum / pos.weightedExitDen : fill.execPrice;
      const riskCash = Math.max(1e-8, pos.initialRiskDist * pos.initialQty * mult);

      trades.push({
        id: pos.id,
        strategyId: stratId,
        symbol,
        side: pos.side,
        entryIdx: pos.entryIdx,
        exitIdx: barIdx,
        entryTs: pos.entryTs,
        exitTs: ts,
        entryPx: pos.entryPx,
        exitPx: avgExitPx,
        qty: pos.initialQty,
        initialNotional: pos.initialNotional,
        grossPnl: pos.realizedGross,
        netPnl,
        netReturnPct: pos.initialNotional > 0 ? (netPnl / pos.initialNotional) * 100 : 0,
        rMultiple: netPnl / riskCash,
        fees: pos.totalFees,
        slippageCost: pos.totalSlippage,
        fundingCost: carry.fundingCost,
        borrowCost: carry.borrowCost,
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
      return true;
    }
    return false;
  };

  const stepBar = (i: number) => {
    const bar = closedBars[i];
    const dayKey = Math.floor(bar.t / 86_400_000);
    if (dayKey !== curDayKey) {
      curDayKey = dayKey;
      dailyStartEquity = balance + calcUnrealized(bar.o);
    }

    // 1. Evaluate pending limit/stop entry orders against bar i OHLC
    if (pendingOrders.length > 0) {
      for (let oi = pendingOrders.length - 1; oi >= 0; oi--) {
        const po = pendingOrders[oi];
        if (i > po.expiresAtIdx) {
          pendingOrders.splice(oi, 1);
          continue;
        }
        let triggered = false;
        if (po.orderType === 'limit') {
          triggered = po.side === 'LONG' ? bar.l <= po.triggerPrice : bar.h >= po.triggerPrice;
        } else {
          triggered = po.side === 'LONG' ? bar.h >= po.triggerPrice : bar.l <= po.triggerPrice;
        }
        if (triggered) {
          pendingOrders.splice(oi, 1);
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
          openPosition({
            side: po.side,
            barIdx: i,
            ts: bar.t,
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
      }
    }

    // 2. Manage open positions on bar i
    const curAtr = getAtrVal(atrSeries!, i);
    for (let pi = positions.length - 1; pi >= 0; pi--) {
      const pos = positions[pi];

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

      const hit = checkBarHit(bar, pos.side, pos.stopPx, pos.targetPx, config.intrabarPolicy);
      if (hit === 'stop_loss' && pos.stopPx != null) {
        const reason: PartialFillEvent['reason'] = pos.breakEvenMoved
          ? 'break_even'
          : strategy.exits.trailingStopType !== 'none'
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
        reducePosition(pos, pos.remainingQty, stopFillRef, i, bar.t, reason, false, {
          triggerPrice: pos.stopPx,
          gapAdjusted: stopGap,
        });
        positions.splice(pi, 1);
        continue;
      }

      if (strategy.exits.partialExits.length > 0 && pos.remainingQty > 0) {
        let closedFull = false;
        for (const pe of strategy.exits.partialExits) {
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
            if (
              reducePosition(pos, qtyToClose, tpRef, i, bar.t, 'partial_tp', !tpGap, {
                triggerPrice: targetPx,
                gapAdjusted: tpGap,
              })
            ) {
              closedFull = true;
              break;
            }
          }
        }
        if (closedFull) {
          positions.splice(pi, 1);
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
        reducePosition(pos, pos.remainingQty, tpFillRef, i, bar.t, 'take_profit', !tpGap, {
          triggerPrice: pos.targetPx,
          gapAdjusted: tpGap,
        });
        positions.splice(pi, 1);
        continue;
      }

      if (strategy.exits.maxHoldBars != null && strategy.exits.maxHoldBars > 0) {
        const held = i - pos.entryIdx + 1;
        if (held >= strategy.exits.maxHoldBars) {
          reducePosition(pos, pos.remainingQty, bar.c, i, bar.t, 'time_stop', false);
          positions.splice(pi, 1);
          continue;
        }
      }

      if (strategy.exits.breakEvenEnabled && !pos.breakEvenMoved && pos.initialRiskDist > 0) {
        const curR =
          pos.side === 'LONG'
            ? (bar.h - pos.entryPx) / pos.initialRiskDist
            : (pos.entryPx - bar.l) / pos.initialRiskDist;
        if (curR >= strategy.exits.breakEvenTriggerR) {
          const off = pos.entryPx * (strategy.exits.breakEvenOffsetBps / 10_000);
          const bePx = pos.side === 'LONG' ? pos.entryPx + off : pos.entryPx - off;
          if (pos.side === 'LONG' && (pos.stopPx == null || bePx > pos.stopPx)) {
            pos.stopPx = roundToTick(bePx, config.costModel.tickSize);
            pos.breakEvenMoved = true;
          } else if (pos.side === 'SHORT' && (pos.stopPx == null || bePx < pos.stopPx)) {
            pos.stopPx = roundToTick(bePx, config.costModel.tickSize);
            pos.breakEvenMoved = true;
          }
        }
      }

      if (strategy.exits.trailingStopType !== 'none' && strategy.exits.trailingStopValue > 0) {
        const trailDist =
          strategy.exits.trailingStopType === 'fixed_pct'
            ? bar.c * (strategy.exits.trailingStopValue / 100)
            : curAtr != null
              ? curAtr * strategy.exits.trailingStopValue
              : null;
        if (trailDist != null && trailDist > 0) {
          if (pos.side === 'LONG') {
            pos.trailAnchor = Math.max(pos.trailAnchor, bar.h);
            const candidate = roundToTick(pos.trailAnchor - trailDist, config.costModel.tickSize);
            if (pos.stopPx == null || candidate > pos.stopPx) pos.stopPx = candidate;
          } else {
            pos.trailAnchor = Math.min(pos.trailAnchor, bar.l);
            const candidate = roundToTick(pos.trailAnchor + trailDist, config.costModel.tickSize);
            if (pos.stopPx == null || candidate < pos.stopPx) pos.stopPx = candidate;
          }
        }
      }
    }

    // 3. Evaluate causal signals on closed bar `i` -> execute at `i + 1` open
    if (i < endIdx - 1) {
      const nextBar = closedBars[i + 1];
      const sigLong = allowLong && entryLong.evaluate(i);
      const sigShort = allowShort && entryShort.evaluate(i);
      const sigExitLong = exitLong.evaluate(i);
      const sigExitShort = exitShort.evaluate(i);

      for (let pi = positions.length - 1; pi >= 0; pi--) {
        const pos = positions[pi];
        const opp = pos.side === 'LONG' ? sigShort : sigLong;
        const ruleExit = pos.side === 'LONG' ? sigExitLong : sigExitShort;
        if (ruleExit || (opp && (strategy.exits.exitOnOppositeSignal || strategy.exits.reverseOnOppositeSignal))) {
          reducePosition(
            pos,
            pos.remainingQty,
            nextBar.o,
            i + 1,
            nextBar.t,
            opp && strategy.exits.reverseOnOppositeSignal ? 'reversal' : 'signal_exit',
            false
          );
          positions.splice(pi, 1);
        }
      }

      const sessOk = isSessionAllowed(nextBar.t, strategy.sessionFilter);
      const regimeOk =
        !strategy.regimeFilter.enabled ||
        strategy.regimeFilter.allowedRegimes.includes(seriesCtx.regimes[i]);

      if (sessOk && regimeOk && sigLong !== sigShort) {
        const side: 'LONG' | 'SHORT' = sigLong ? 'LONG' : 'SHORT';
        const sameSideCount = positions.filter((p) => p.side === side).length;
        const canEnter =
          positions.length < Math.max(1, strategy.risk.maxConcurrentPositions) &&
          (sameSideCount === 0 || strategy.risk.allowPyramiding);

        if (canEnter) {
          if (strategy.orders.entryOrderType === 'market') {
            const stopDist = computeStopDist(nextBar.o, curAtr);
            openPosition({
              side,
              barIdx: i + 1,
              ts: nextBar.t,
              refPrice: nextBar.o,
              barVolume: nextBar.v,
              isMaker: false,
              stopDist,
              atrVal: curAtr,
              orderType: 'market',
              signalBarIdx: i,
            });
          } else {
            const offFrac = (strategy.orders.entryOffsetBps || 0) / 10_000;
            const trigPx =
              strategy.orders.entryOrderType === 'limit'
                ? side === 'LONG'
                  ? bar.c * (1 - offFrac)
                  : bar.c * (1 + offFrac)
                : side === 'LONG'
                  ? bar.c * (1 + offFrac)
                  : bar.c * (1 - offFrac);
            const roundedTrig = roundToTick(Math.max(1e-12, trigPx), config.costModel.tickSize);
            pendingOrders.push({
              side,
              orderType: strategy.orders.entryOrderType,
              triggerPrice: roundedTrig,
              placedAtIdx: i,
              expiresAtIdx: i + Math.max(1, strategy.orders.orderExpiryBars || 3),
              stopDist: computeStopDist(roundedTrig, curAtr),
              atrVal: curAtr,
            });
          }
        }
      }
    }

    // 4. Record bar equity curve point
    const unreal = calcUnrealized(bar.c);
    const equity = balance + unreal;
    if (equity > peakEquity) peakEquity = equity;
    const ddPct = peakEquity > 0 ? Math.min(100, Math.max(0, ((peakEquity - equity) / peakEquity) * 100)) : 0;
    const portNotional = calcPortfolioNotional(bar.c);
    const exposurePct = equity > 0 ? (portNotional / equity) * 100 : 0;

    equityCurve.push({
      barIdx: i,
      ts: bar.t,
      equity,
      balance,
      drawdownPct: ddPct,
      exposurePct,
      openPositions: positions.length,
    });
  };

  const finalize = (lastClosedIdx: number, cancelled: boolean, barsProcessed: number): PerformanceReport => {
    const validEndIdx = Math.max(startIdx - 1, Math.min(endIdx - 1, lastClosedIdx));
    if (positions.length > 0 && validEndIdx >= startIdx) {
      const lastBar = closedBars[validEndIdx];
      for (let pi = positions.length - 1; pi >= 0; pi--) {
        reducePosition(positions[pi], positions[pi].remainingQty, lastBar.c, validEndIdx, lastBar.t, 'end_of_test', false);
        positions.splice(pi, 1);
      }
      if (equityCurve.length > 0) {
        const lastPt = equityCurve[equityCurve.length - 1];
        lastPt.equity = balance;
        lastPt.balance = balance;
        lastPt.openPositions = 0;
        lastPt.exposurePct = 0;
        if (balance > peakEquity) peakEquity = balance;
        lastPt.drawdownPct = peakEquity > 0 ? Math.min(100, Math.max(0, ((peakEquity - balance) / peakEquity) * 100)) : 0;
      }
    }
    const finalLimitations = cancelled
      ? [
          ...limitations,
          `Backtest cancelled early after ${barsProcessed}/${barsTotal} closed bars. Partial results closed on the last processed bar.`,
        ]
      : limitations;
    const finalDatasetInfo: BacktestDatasetInfo = cancelled && validEndIdx >= startIdx
      ? {
          ...datasetInfo,
          closedBarCount: barsProcessed,
          endTs: closedBars[validEndIdx].t,
        }
      : datasetInfo;

    return buildPerformanceReport({
      startingCapital: config.startingCapital,
      trades,
      equityCurve,
      riskDecisions,
      intrabarPolicy: config.intrabarPolicy,
      gapFillPolicy,
      costModelSnapshot: config.costModel,
      riskConfigSnapshot: strategy.risk,
      datasetInfo: finalDatasetInfo,
      limitations: finalLimitations,
      cancelled,
      barsProcessed,
      barsTotal,
    });
  };

  return {
    earlyReport: null as PerformanceReport | null,
    startIdx,
    endIdx,
    barsTotal,
    stepBar,
    finalize,
  };
}

export function runUniversalBacktest(
  rawBars: Bar[],
  strategy: StrategyDefinition,
  config: BacktestRunConfig,
  runtimeCache?: UniversalBacktestRuntimeCache
): PerformanceReport {
  const session = createBacktestSession(rawBars, strategy, config, runtimeCache);
  if (session.earlyReport) return session.earlyReport;
  for (let i = session.startIdx; i < session.endIdx; i++) {
    session.stepBar(i);
  }
  return session.finalize(session.endIdx - 1, false, session.barsTotal);
}

/**
 * Cooperative async backtest executor yielding periodically to the event loop
 * so worker or main-thread cancellation messages interrupt long bar runs cleanly.
 */
export async function runUniversalBacktestAsync(
  rawBars: Bar[],
  strategy: StrategyDefinition,
  config: BacktestRunConfig,
  runtimeCache?: UniversalBacktestRuntimeCache,
  hooks?: UniversalBacktestAsyncHooks
): Promise<PerformanceReport> {
  const yieldNow = () => new Promise<void>((r) => setTimeout(r, 0));
  const session = createBacktestSession(rawBars, strategy, config, runtimeCache);
  if (session.earlyReport) return session.earlyReport;

  const yieldEvery = Math.max(30, hooks?.yieldEveryBars ?? 120);
  let lastProcessedIdx = session.startIdx - 1;
  let barsProcessed = 0;
  let cancelled = false;

  for (let i = session.startIdx; i < session.endIdx; i++) {
    if ((i - session.startIdx) % yieldEvery === 0) {
      await yieldNow();
      if (hooks?.shouldCancel?.()) {
        cancelled = true;
        break;
      }
      if (hooks?.onProgress && session.barsTotal > 0) {
        const pct = Math.min(99, Math.round(((i - session.startIdx) / session.barsTotal) * 100));
        hooks.onProgress(pct, i - session.startIdx, session.barsTotal);
      }
    }
    session.stepBar(i);
    lastProcessedIdx = i;
    barsProcessed++;
  }

  return session.finalize(lastProcessedIdx, cancelled, barsProcessed);
}
