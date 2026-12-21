/**
 * MEVO Charts — Execution Cost Model & Shared Risk / Position-Sizing Engine
 *
 * Shared cleanly between the Visual Strategy Builder preview and the Universal
 * Historical Backtesting Engine. Every cost field tracks its provenance
 * ('provider' | 'user' | 'estimated').
 */

import type { MarketType, SymbolMetadata } from '../../../types/mevo';
import type {
  ExecutionCostModel,
  RiskConfig,
  RiskDecisionRecord,
} from './types';

export function roundToTick(price: number, tickSize: number): number {
  if (!Number.isFinite(price)) return price;
  if (!Number.isFinite(tickSize) || tickSize <= 0) return price;
  return Math.round(price / tickSize) * tickSize;
}

export function quantizeLotSize(rawQty: number, stepSize: number, minLotSize: number): {
  qty: number;
  belowMin: boolean;
} {
  if (!Number.isFinite(rawQty) || rawQty <= 0) {
    return { qty: 0, belowMin: true };
  }
  const step = Number.isFinite(stepSize) && stepSize > 0 ? stepSize : 0.0001;
  const floored = Math.floor(rawQty / step) * step;
  const rounded = Number(floored.toFixed(10));
  if (rounded < minLotSize) {
    return { qty: 0, belowMin: true };
  }
  return { qty: rounded, belowMin: false };
}

/**
 * Infers market-aware default cost model while clearly disclosing provenance.
 * Provider fee tiers vary by user VIP level so exchange fees are marked 'estimated'.
 */
export function getDefaultCostModelForMarket(
  marketType: MarketType,
  symbol: string,
  meta?: SymbolMetadata
): ExecutionCostModel {
  const tick = meta?.tickSize && meta.tickSize > 0 ? meta.tickSize : inferTickSize(symbol);
  if (marketType === 'usdm') {
    return {
      id: 'cost_binance_usdm_std',
      label: 'Binance USDⓈ-M Perpetual (Est. Standard)',
      marketType,
      spreadBps: 0.8,
      commissionMakerBps: 2.0,
      commissionTakerBps: 5.0,
      slippageBps: 1.5,
      exchangeFeeBps: 0,
      fundingRateBpsPer8h: 1.0, // illustrative 0.01%/8h baseline user can override
      borrowRateAnnualPct: 0,
      contractMultiplier: 1,
      tickSize: tick,
      minLotSize: inferMinLot(symbol),
      lotStepSize: inferMinLot(symbol),
      maxPositionNotional: null,
      maxVolumeParticipationPct: 5,
      marginMode: 'cross',
      provenance: {
        spread: 'estimated',
        commission: 'estimated',
        slippage: 'estimated',
        funding: 'user',
        contractSpec: meta?.tickSize ? 'provider' : 'estimated',
      },
      notes: 'Standard public tier estimates; override with your actual fee tier and historical funding.',
    };
  }
  if (marketType === 'coinm') {
    return {
      id: 'cost_binance_coinm_std',
      label: 'Binance COIN-M Perpetual (Est. Standard)',
      marketType,
      spreadBps: 1.2,
      commissionMakerBps: 2.0,
      commissionTakerBps: 5.0,
      slippageBps: 2.0,
      exchangeFeeBps: 0,
      fundingRateBpsPer8h: 1.0,
      borrowRateAnnualPct: 0,
      contractMultiplier: 1,
      tickSize: tick,
      minLotSize: inferMinLot(symbol),
      lotStepSize: inferMinLot(symbol),
      maxPositionNotional: null,
      maxVolumeParticipationPct: 5,
      marginMode: 'cross',
      provenance: {
        spread: 'estimated',
        commission: 'estimated',
        slippage: 'estimated',
        funding: 'user',
        contractSpec: meta?.tickSize ? 'provider' : 'estimated',
      },
      notes: 'COIN-M uses inverse settlement in live trading; simulator approximates linear quote P&L unless adjusted.',
    };
  }
  if (marketType === 'synthetic') {
    return {
      id: 'cost_synthetic_demo',
      label: 'Synthetic Demo Friction Preset',
      marketType,
      spreadBps: 1.5,
      commissionMakerBps: 2.0,
      commissionTakerBps: 4.0,
      slippageBps: 2.0,
      exchangeFeeBps: 0,
      fundingRateBpsPer8h: 0,
      borrowRateAnnualPct: 0,
      contractMultiplier: 1,
      tickSize: tick,
      minLotSize: inferMinLot(symbol),
      lotStepSize: inferMinLot(symbol),
      maxPositionNotional: null,
      maxVolumeParticipationPct: 10,
      marginMode: 'spot',
      provenance: {
        spread: 'user',
        commission: 'user',
        slippage: 'user',
        funding: 'user',
        contractSpec: 'estimated',
      },
      notes: 'Non-live synthetic dataset assumptions — not representative of real exchange fills.',
    };
  }
  return {
    id: 'cost_binance_spot_std',
    label: 'Binance Spot (Est. Standard)',
    marketType,
    spreadBps: 1.0,
    commissionMakerBps: 10.0,
    commissionTakerBps: 10.0,
    slippageBps: 1.5,
    exchangeFeeBps: 0,
    fundingRateBpsPer8h: 0,
    borrowRateAnnualPct: 3.5, // margin short borrow assumption
    contractMultiplier: 1,
    tickSize: tick,
    minLotSize: inferMinLot(symbol),
    lotStepSize: inferMinLot(symbol),
    maxPositionNotional: null,
    maxVolumeParticipationPct: 5,
    marginMode: 'spot',
    provenance: {
      spread: 'estimated',
      commission: 'estimated',
      slippage: 'estimated',
      funding: 'estimated',
      contractSpec: meta?.tickSize ? 'provider' : 'estimated',
    },
    notes: 'Spot standard VIP0 fee assumption (10 bps/side). Short selling assumes margin borrow cost.',
  };
}

function inferTickSize(symbol: string): number {
  const s = symbol.toUpperCase();
  if (s.includes('BTC')) return 0.1;
  if (s.includes('ETH') || s.includes('BNB') || s.includes('SOL')) return 0.01;
  if (s.includes('DOGE') || s.includes('XRP') || s.includes('ADA')) return 0.0001;
  return 0.01;
}

function inferMinLot(symbol: string): number {
  const s = symbol.toUpperCase();
  if (s.includes('BTC')) return 0.0001;
  if (s.includes('ETH')) return 0.001;
  if (s.includes('SOL') || s.includes('BNB')) return 0.01;
  return 1;
}

export interface FillCostBreakdown {
  execPrice: number;
  commission: number;
  exchangeFee: number;
  totalFee: number;
  slippageCost: number;
}

/**
 * Computes execution price and costs for one leg (entry, partial exit, or full exit).
 * Always conservative: buys fill higher (+half spread +slippage), sells fill lower (-half spread -slippage).
 */
export function computeLegExecutionCost(params: {
  referencePrice: number;
  qty: number;
  action: 'BUY' | 'SELL';
  isMaker: boolean;
  costModel: ExecutionCostModel;
  costMultiplier?: number;
  slippageMultiplier?: number;
}): FillCostBreakdown {
  const {
    referencePrice,
    qty,
    action,
    isMaker,
    costModel,
    costMultiplier = 1,
    slippageMultiplier = 1,
  } = params;
  const mult = Math.max(0, costMultiplier);
  const sMult = Math.max(0, slippageMultiplier);
  const halfSpreadFrac = ((costModel.spreadBps * 0.5) / 10_000) * mult;
  const slipFrac = isMaker ? 0 : (costModel.slippageBps / 10_000) * sMult;
  const impactFrac = halfSpreadFrac + slipFrac;
  const rawExec =
    action === 'BUY'
      ? referencePrice * (1 + impactFrac)
      : referencePrice * (1 - impactFrac);
  const execPrice = roundToTick(Math.max(1e-12, rawExec), costModel.tickSize);
  const notional = execPrice * qty * costModel.contractMultiplier;
  const commBps = (isMaker ? costModel.commissionMakerBps : costModel.commissionTakerBps) * mult;
  const exFeeBps = costModel.exchangeFeeBps * mult;
  const commission = notional * (commBps / 10_000);
  const exchangeFee = notional * (exFeeBps / 10_000);
  const slippageCost = referencePrice * qty * costModel.contractMultiplier * impactFrac;
  return {
    execPrice,
    commission,
    exchangeFee,
    totalFee: commission + exchangeFee,
    slippageCost,
  };
}

export function computeHoldingCarryCosts(params: {
  notional: number;
  holdingMs: number;
  side: 'LONG' | 'SHORT';
  costModel: ExecutionCostModel;
  costMultiplier?: number;
  actualFundingRateBpsPer8h?: number | null;
}): { fundingCost: number; borrowCost: number } {
  const { notional, holdingMs, side, costModel, costMultiplier = 1, actualFundingRateBpsPer8h } = params;
  if (holdingMs <= 0 || notional <= 0) return { fundingCost: 0, borrowCost: 0 };
  const mult = Math.max(0, costMultiplier);
  let fundingCost = 0;
  let borrowCost = 0;

  if (costModel.marketType === 'usdm' || costModel.marketType === 'coinm') {
    const rateBps =
      actualFundingRateBpsPer8h != null && Number.isFinite(actualFundingRateBpsPer8h)
        ? actualFundingRateBpsPer8h
        : costModel.fundingRateBpsPer8h;
    const intervals8h = holdingMs / (8 * 3600_000);
    const signedFrac = (rateBps / 10_000) * mult;
    // Positive funding: longs pay, shorts receive
    fundingCost = side === 'LONG' ? notional * signedFrac * intervals8h : -notional * signedFrac * intervals8h;
  } else if (side === 'SHORT' && costModel.borrowRateAnnualPct > 0) {
    const years = holdingMs / (365 * 24 * 3600_000);
    borrowCost = notional * ((costModel.borrowRateAnnualPct / 100) * mult) * years;
  }

  return { fundingCost, borrowCost };
}

export interface RiskCheckInput {
  barIdx: number;
  ts: number;
  symbol: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  stopDistance: number | null;
  atrValue: number | null;
  barVolume: number;
  equity: number;
  peakEquity: number;
  dailyStartEquity: number;
  currentOpenPositions: number;
  currentPortfolioNotional: number;
  risk: RiskConfig;
  costModel: ExecutionCostModel;
}

export function evaluatePositionSizingAndRisk(input: RiskCheckInput): RiskDecisionRecord {
  const {
    barIdx,
    ts,
    symbol,
    side,
    entryPrice,
    stopDistance,
    atrValue,
    barVolume,
    equity,
    peakEquity,
    dailyStartEquity,
    currentOpenPositions,
    currentPortfolioNotional,
    risk,
    costModel,
  } = input;

  const reject = (reason: string, requestedQty = 0): RiskDecisionRecord => ({
    barIdx,
    ts,
    symbol,
    side,
    approved: false,
    reason,
    requestedQty,
    approvedQty: 0,
    equityAtCheck: equity,
  });

  if (!Number.isFinite(equity) || equity <= 0) {
    return reject('EQUITY_DEPLETED');
  }
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) {
    return reject('INVALID_ENTRY_PRICE');
  }

  // Max drawdown circuit breaker
  if (risk.maxDrawdownPct != null && peakEquity > 0) {
    const ddPct = ((peakEquity - equity) / peakEquity) * 100;
    if (ddPct >= risk.maxDrawdownPct) {
      return reject(`MAX_DRAWDOWN_REACHED (${ddPct.toFixed(1)}% >= ${risk.maxDrawdownPct}%)`);
    }
  }

  // Max daily loss limit
  if (risk.maxDailyLossPct != null && dailyStartEquity > 0) {
    const dayLossPct = ((dailyStartEquity - equity) / dailyStartEquity) * 100;
    if (dayLossPct >= risk.maxDailyLossPct) {
      return reject(`MAX_DAILY_LOSS_REACHED (${dayLossPct.toFixed(1)}% >= ${risk.maxDailyLossPct}%)`);
    }
  }

  // Max concurrent positions
  if (currentOpenPositions >= Math.max(1, risk.maxConcurrentPositions)) {
    return reject(`MAX_CONCURRENT_POSITIONS (${currentOpenPositions}/${risk.maxConcurrentPositions})`);
  }

  const mult = costModel.contractMultiplier || 1;
  const effLeverage = Math.max(1, risk.leverage || 1);
  let rawQty = 0;

  if (risk.sizingMode === 'fixed_qty') {
    rawQty = risk.fixedQty;
  } else if (risk.sizingMode === 'fixed_cash_risk') {
    if (stopDistance != null && stopDistance > 0) {
      rawQty = risk.fixedCashRisk / (stopDistance * mult);
    } else {
      rawQty = risk.fixedCashRisk / (entryPrice * 0.02 * mult);
    }
  } else if (risk.sizingMode === 'pct_equity_risk' || risk.sizingMode === 'stop_distance') {
    const riskCash = equity * (Math.max(0.05, risk.pctEquityRisk) / 100);
    const dist = stopDistance != null && stopDistance > 0 ? stopDistance : atrValue && atrValue > 0 ? atrValue * 1.5 : entryPrice * 0.02;
    if (dist <= 0) return reject('ZERO_RISK_DISTANCE');
    rawQty = riskCash / (dist * mult);
  } else if (risk.sizingMode === 'volatility_atr') {
    if (!atrValue || atrValue <= 0) return reject('MISSING_ATR_FOR_VOL_SIZING');
    const targetCashVol = equity * (Math.max(0.1, risk.volatilityTargetPct) / 100);
    rawQty = targetCashVol / (atrValue * mult);
  }

  const requestedQty = rawQty;
  if (!Number.isFinite(rawQty) || rawQty <= 0) {
    return reject('NON_POSITIVE_QTY', requestedQty);
  }

  // Cap by per-position exposure limit & leverage
  const maxPosNotionalByPct = equity * (Math.max(1, risk.maxPositionExposurePct) / 100) * effLeverage;
  const maxPosNotionalByCost = costModel.maxPositionNotional ?? Infinity;
  const maxPosNotional = Math.min(maxPosNotionalByPct, maxPosNotionalByCost);
  if (rawQty * entryPrice * mult > maxPosNotional) {
    rawQty = maxPosNotional / (entryPrice * mult);
  }

  // Cap by remaining portfolio exposure
  const maxPortNotional = equity * (Math.max(1, risk.maxPortfolioExposurePct) / 100) * effLeverage;
  const remainingPortNotional = Math.max(0, maxPortNotional - currentPortfolioNotional);
  if (remainingPortNotional <= 0) {
    return reject('MAX_PORTFOLIO_EXPOSURE', requestedQty);
  }
  if (rawQty * entryPrice * mult > remainingPortNotional) {
    rawQty = remainingPortNotional / (entryPrice * mult);
  }

  // Cap by bar volume participation constraint (partial fill model — OHLC volume is NOT order-book liquidity)
  let availableQty: number | undefined;
  let preLotQty = rawQty;
  let isPartialFill = false;
  let partialFillNote: string | undefined;
  if (costModel.maxVolumeParticipationPct != null && costModel.maxVolumeParticipationPct > 0 && barVolume > 0) {
    const maxVolQty = barVolume * (costModel.maxVolumeParticipationPct / 100);
    availableQty = maxVolQty;
    if (rawQty > maxVolQty) {
      preLotQty = maxVolQty;
      isPartialFill = true;
      partialFillNote = `Volume participation cap (${costModel.maxVolumeParticipationPct}% of OHLC bar vol; approximate — not order-book depth)`;
    }
  }

  // Quantize to exchange lot step and enforce min lot size
  const q = quantizeLotSize(preLotQty, costModel.lotStepSize, costModel.minLotSize);
  if (q.belowMin || q.qty <= 0) {
    const baseReject = reject(
      `BELOW_MIN_LOT (computed ${preLotQty.toFixed(6)} < min ${costModel.minLotSize})`,
      requestedQty
    );
    return {
      ...baseReject,
      availableQty,
      filledQty: 0,
      remainingQty: requestedQty,
      unfilledQty: requestedQty,
      cancelledQty: requestedQty,
      isPartialFill: false,
      partialFillNote,
    };
  }

  const unfilledQty = Math.max(0, requestedQty - q.qty);
  const wasCapped = unfilledQty > requestedQty * 0.005;

  return {
    barIdx,
    ts,
    symbol,
    side,
    approved: true,
    reason: isPartialFill ? 'PARTIAL_FILL_VOLUME_CAP' : wasCapped ? 'APPROVED_CAPPED' : 'APPROVED',
    requestedQty,
    approvedQty: q.qty,
    availableQty,
    filledQty: q.qty,
    remainingQty: unfilledQty,
    unfilledQty,
    cancelledQty: isPartialFill ? unfilledQty : 0,
    isPartialFill,
    partialFillNote,
    equityAtCheck: equity,
  };
}

export const DEFAULT_RISK_CONFIG: RiskConfig = {
  sizingMode: 'pct_equity_risk',
  fixedQty: 0.1,
  fixedCashRisk: 200,
  pctEquityRisk: 1.0,
  volatilityTargetPct: 1.5,
  maxPositionExposurePct: 100,
  maxConcurrentPositions: 1,
  maxPortfolioExposurePct: 100,
  maxDailyLossPct: 5,
  maxDrawdownPct: 25,
  leverage: 1,
  allowPyramiding: false,
};
