// src/engine/fundamentals/types.ts
// MEVO CHARTS — Institutional Fundamental Intelligence Data Models

export type AssetClass = 'crypto' | 'forex' | 'equity' | 'commodity' | 'synthetic';

export type FundamentalProvenance =
  | 'live_verified'      // Real feed data (e.g. live funding rates, Binance premiumIndex)
  | 'verified_macro'     // Verified baseline database from central banks and official statistical offices
  | 'baseline_snapshot'  // Historical snapshot baseline (not live real-time feed)
  | 'sample_seed'        // Standard reference benchmark values
  | 'unconfigured_api'   // External API provider awaiting API credentials
  | 'synthetic';         // Algorithmic / simulated assets

export interface CryptoFundamentals {
  circulatingSupply: number;
  maxSupply?: number;
  totalSupply: number;
  marketCapUsd: number;
  fullyDilutedValuationUsd: number;
  fdvToMarketCapRatio: number;
  volume24hUsd: number;
  tvlUsd?: number;
  fundingRate8h?: number;          // e.g. 0.0001 (0.01%)
  fundingRateAnnualizedPct?: number; // e.g. 10.95%
  openInterestUsd?: number;
  issuanceInflationRatePct?: number; // annual supply inflation
  burnRate24hUsd?: number;
  stakingYieldPct?: number;
  consensusMechanism: string;      // e.g. 'Proof-of-Work', 'Proof-of-Stake'
  nextMajorEvent?: string;         // e.g. '5th Halving (Est. 2028)'
  blockHeight?: number;
  hashrateEhOrTps?: string;
}

export interface ForexMacroFundamentals {
  currency: string;
  centralBankName: string;
  policyRatePct: number;
  realInterestRatePct: number;    // Policy Rate minus CPI YoY
  cpiYoYPct: number;
  gdpGrowthYoYPct: number;
  unemploymentRatePct: number;
  tradeBalancePctGdp?: number;
  sovereignYield10yPct: number;
  sovereignYield2yPct: number;
  yieldSpread10y2yBps: number;    // (10Y - 2Y) * 100
  debtToGdpPct?: number;
  creditRating: string;           // e.g. 'AAA', 'AA+', 'BBB-', 'BB'
  lastRateDecisionDate?: string;
  nextRateDecisionDate?: string;
}

export interface EquityFundamentals {
  peRatioTtm?: number;
  forwardPe?: number;
  pegRatio?: number;
  evToEbitda?: number;
  priceToBook?: number;
  priceToSales?: number;
  epsTtm?: number;
  dividendYieldPct?: number;
  roePct?: number;
  operatingMarginPct?: number;
  debtToEquityRatio?: number;
  freeCashFlowUsd?: number;
  beta?: number;
  nextEarningsDate?: string;
  reportingQuarter?: string;
}

export interface CommoditiesFuturesFundamentals {
  promptContractCode: string;
  spotPrice?: number;
  promptFuturesPrice: number;
  basis: number;                  // Spot - Futures
  termStructure: 'contango' | 'backwardation' | 'flat';
  seasonal5yAverageDiff?: number;
  commercialNetPositioning?: number;    // Commitment of Traders (COT)
  nonCommercialNetPositioning?: number; // Speculator net positioning
  storageInventoryLevel?: string;       // e.g. '420.5M barrels (EIA)'
  inventoryVersus5yAvgPct?: number;
}

export interface SyntheticFundamentals {
  driftAnnualizedPct: number;
  volatilityAnnualizedPct: number;
  meanReversionSpeed: number;
  simulationModel: string;        // e.g. 'Geometric Brownian Motion with Jump Diffusion'
  regimeState: string;
}

export type LiveFundingProvenance =
  | 'live_verified'
  | 'cached_fresh'
  | 'stale_live'
  | 'baseline_snapshot'
  | 'unavailable';

export interface FundamentalRecord {
  symbol: string;
  assetClass: AssetClass;
  lastUpdatedMs: number;
  observationDate?: string;
  retrievalDateMs?: number | null;
  provenance: FundamentalProvenance;
  liveFundingProvenance?: LiveFundingProvenance;
  liveFundingUpdatedMs?: number | null;
  liveFundingError?: string | null;
  crypto?: CryptoFundamentals;
  forexMacro?: ForexMacroFundamentals;
  equity?: EquityFundamentals;
  commodity?: CommoditiesFuturesFundamentals;
  synthetic?: SyntheticFundamentals;
  notes?: string;
  dataSource: string;
}
