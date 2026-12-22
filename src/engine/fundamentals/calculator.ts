// src/engine/fundamentals/calculator.ts
// MEVO CHARTS — Fundamental Financial Metrics & Valuation Calculators

import { CryptoFundamentals, ForexMacroFundamentals, EquityFundamentals } from './types';

/**
 * Calculates sovereign yield curve spread (10Y minus 2Y) in basis points
 */
export function calculateYieldSpreadBps(yield10y: number, yield2y: number): number {
  if (!Number.isFinite(yield10y) || !Number.isFinite(yield2y)) return 0;
  return Math.round((yield10y - yield2y) * 100);
}

/**
 * Calculates real policy interest rate (Policy rate minus YoY CPI)
 */
export function calculateRealPolicyRate(nominalRate: number, cpiYoY: number): number {
  if (!Number.isFinite(nominalRate) || !Number.isFinite(cpiYoY)) return 0;
  return parseFloat((nominalRate - cpiYoY).toFixed(2));
}

/**
 * Evaluates crypto supply overhang risk based on FDV to Market Cap ratio
 * Higher ratio (> 2.0) implies heavy future token unlock dilution pressure
 */
export function evaluateSupplyOverhang(crypto: CryptoFundamentals): {
  riskScore: 'low' | 'moderate' | 'elevated' | 'severe';
  explanation: string;
} {
  const ratio = Number.isFinite(crypto.fdvToMarketCapRatio) ? crypto.fdvToMarketCapRatio : 1;

  if (ratio <= 1.15) {
    return {
      riskScore: 'low',
      explanation: 'Minimal supply overhang. Over 85% of total supply is already in circulation, limiting future unlock dilution.'
    };
  } else if (ratio <= 1.75) {
    return {
      riskScore: 'moderate',
      explanation: 'Moderate dilution profile. Gradual ongoing emissions or staking rewards expected.'
    };
  } else if (ratio <= 3.0) {
    return {
      riskScore: 'elevated',
      explanation: 'Substantial unvested token overhang. Significant unlock tranches may create structural sell pressure.'
    };
  } else {
    return {
      riskScore: 'severe',
      explanation: 'Low-float high-FDV structure. Less than 30% of total tokens circulating; significant long-term dilution headwind.'
    };
  }
}

/**
 * Evaluates equity valuation multiple relative to growth (PEG interpretation)
 */
export function evaluateEquityValuation(equity: EquityFundamentals): {
  valuationBias: 'attractive' | 'fair' | 'premium' | 'extended' | 'unavailable';
  summary: string;
} {
  if (equity.pegRatio != null && Number.isFinite(equity.pegRatio) && equity.pegRatio > 0) {
    if (equity.pegRatio < 1.0) {
      return {
        valuationBias: 'attractive',
        summary: `PEG ratio of ${equity.pegRatio.toFixed(2)} indicates attractive valuation relative to expected earnings growth rate.`
      };
    } else if (equity.pegRatio <= 2.0) {
      return {
        valuationBias: 'fair',
        summary: `PEG ratio of ${equity.pegRatio.toFixed(2)} reflects fair market pricing inline with earnings momentum.`
      };
    } else {
      return {
        valuationBias: 'extended',
        summary: `PEG ratio of ${equity.pegRatio.toFixed(2)} is elevated, requiring sustained above-trend earnings delivery.`
      };
    }
  }

  if (equity.peRatioTtm != null && Number.isFinite(equity.peRatioTtm) && equity.peRatioTtm > 0) {
    if (equity.peRatioTtm > 35) {
      return {
        valuationBias: 'premium',
        summary: `TTM P/E of ${equity.peRatioTtm.toFixed(1)} trades at an institutional growth premium.`
      };
    } else if (equity.peRatioTtm < 15) {
      return {
        valuationBias: 'attractive',
        summary: `TTM P/E of ${equity.peRatioTtm.toFixed(1)} reflects value / cyclical discount.`
      };
    } else {
      return {
        valuationBias: 'fair',
        summary: `TTM P/E of ${equity.peRatioTtm.toFixed(1)} trades within moderate historical multiple bounds (PEG unavailable).`
      };
    }
  }

  return {
    valuationBias: 'unavailable',
    summary: 'Insufficient valuation inputs: TTM P/E and PEG ratio are unavailable for this instrument.'
  };
}
