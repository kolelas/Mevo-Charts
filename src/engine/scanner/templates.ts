/**
 * MEVO Charts — Batch 6: Built-In Scan Templates & Ranking Profiles
 *
 * All 10 templates are real, executable ScanDefinition objects connected to the
 * live filter, metrics, and ranking engine — zero static sample result tables.
 */

import type { MarketType } from '../../types/mevo';
import type { RankingProfile, RankingWeights, ScanDefinition } from './types';

export const DEFAULT_VISIBLE_COLUMNS: string[] = [
  'symbol',
  'marketType',
  'price',
  'change24hPct',
  'relativeVolume',
  'rsi14',
  'adx14',
  'atrPct',
  'regime',
  'signals',
  'score',
  'dataStatus',
];

export const DEFAULT_RANKING_WEIGHTS: RankingWeights = {
  trendStrength: 18,
  momentum: 16,
  relativeVolume: 14,
  volatilityCondition: 8,
  breakoutStrength: 12,
  liquidity: 10,
  spreadTightness: 4,
  relativeStrength: 8,
  mtfAlignment: 6,
  orderFlowConfirmation: 8,
  dataQuality: 10,
};

export const BUILTIN_RANKING_PROFILES: RankingProfile[] = [
  {
    id: 'rank_balanced',
    name: 'Balanced Opportunity',
    description: 'Weights trend, momentum, relative volume, breakout structure, liquidity, and data quality evenly.',
    weights: { ...DEFAULT_RANKING_WEIGHTS },
    preferHighVolatility: false,
    isBuiltIn: true,
  },
  {
    id: 'rank_momentum_leaders',
    name: 'Momentum & Relative Strength',
    description: 'Prioritizes strong momentum, ROC, relative strength vs benchmark, and relative volume.',
    weights: {
      trendStrength: 14,
      momentum: 28,
      relativeVolume: 18,
      volatilityCondition: 8,
      breakoutStrength: 10,
      liquidity: 8,
      spreadTightness: 2,
      relativeStrength: 20,
      mtfAlignment: 8,
      orderFlowConfirmation: 8,
      dataQuality: 8,
    },
    preferHighVolatility: true,
    isBuiltIn: true,
  },
  {
    id: 'rank_breakout_vol',
    name: 'Breakout & Expansion',
    description: 'Emphasizes confirmed breakouts, high volatility percentile, volume surge, and MTF confirmation.',
    weights: {
      trendStrength: 12,
      momentum: 12,
      relativeVolume: 22,
      volatilityCondition: 18,
      breakoutStrength: 28,
      liquidity: 8,
      spreadTightness: 2,
      relativeStrength: 8,
      mtfAlignment: 10,
      orderFlowConfirmation: 10,
      dataQuality: 10,
    },
    preferHighVolatility: true,
    isBuiltIn: true,
  },
  {
    id: 'rank_liquid_quality',
    name: 'Institutional Liquidity & Quality',
    description: 'Favors tight spreads, deep quote volume, clean data quality, and verified order flow.',
    weights: {
      trendStrength: 10,
      momentum: 8,
      relativeVolume: 10,
      volatilityCondition: 6,
      breakoutStrength: 6,
      liquidity: 28,
      spreadTightness: 18,
      relativeStrength: 6,
      mtfAlignment: 8,
      orderFlowConfirmation: 18,
      dataQuality: 24,
    },
    preferHighVolatility: false,
    isBuiltIn: true,
  },
];

const TS_BASE = '2026-01-01T00:00:00.000Z';

function tpl(partial: Omit<ScanDefinition, 'version' | 'visibleColumns' | 'isTemplate' | 'createdAt' | 'updatedAt' | 'marketTypes' | 'customSymbols' | 'maxSymbols' | 'lookbackBars' | 'loadHistoricalBars' | 'benchmarkSymbol'> & {
  marketTypes?: MarketType[];
  maxSymbols?: number;
  lookbackBars?: number;
  loadHistoricalBars?: boolean;
}): ScanDefinition {
  return {
    ...partial,
    version: 1,
    marketTypes: partial.marketTypes ?? ['spot'],
    customSymbols: [],
    maxSymbols: partial.maxSymbols ?? 40,
    lookbackBars: partial.lookbackBars ?? 24,
    loadHistoricalBars: partial.loadHistoricalBars ?? true,
    benchmarkSymbol: 'BTCUSDT',
    visibleColumns: [...DEFAULT_VISIBLE_COLUMNS],
    isTemplate: true,
    createdAt: TS_BASE,
    updatedAt: TS_BASE,
  };
}

export const BUILTIN_SCAN_TEMPLATES: ScanDefinition[] = [
  tpl({
    id: 'tpl_strongest_momentum',
    name: 'Strongest Momentum',
    description: 'Instruments with strong positive ROC(10), elevated RSI (55–80), and bullish MACD histogram.',
    category: 'momentum',
    universeMode: 'active_market',
    timeframe: '1h',
    higherTimeframe: '4h',
    filterGroup: {
      kind: 'group',
      id: 'tm1',
      logic: 'AND',
      items: [
        { kind: 'rule', id: 'tm1_1', field: 'roc10Pct', op: '>=', value: 1.5 },
        { kind: 'rule', id: 'tm1_2', field: 'rsi14', op: 'between', value: 55, value2: 82 },
        { kind: 'rule', id: 'tm1_3', field: 'macdHist', op: '>', value: 0 },
      ],
    },
    rankingProfileId: 'rank_momentum_leaders',
    rankingWeights: { ...BUILTIN_RANKING_PROFILES[1].weights },
  }),
  tpl({
    id: 'tpl_rel_vol_leaders',
    name: 'Relative Volume Leaders',
    description: 'Surfacing instruments trading at ≥ 1.5× their 20-bar mean volume with expansion confirmation.',
    category: 'volume',
    universeMode: 'active_market',
    timeframe: '1h',
    higherTimeframe: null,
    filterGroup: {
      kind: 'group',
      id: 'tm2',
      logic: 'AND',
      items: [{ kind: 'rule', id: 'tm2_1', field: 'relativeVolume', op: '>=', value: 1.5 }],
    },
    rankingProfileId: 'rank_balanced',
    rankingWeights: { ...DEFAULT_RANKING_WEIGHTS, relativeVolume: 32 },
  }),
  tpl({
    id: 'tpl_vol_expansion',
    name: 'Volatility Expansion',
    description: 'Elevated trailing ATR% percentile (≥ 70) or wide current range relative to recent 20-bar mean.',
    category: 'volatility',
    universeMode: 'active_market',
    timeframe: '1h',
    higherTimeframe: '4h',
    filterGroup: {
      kind: 'group',
      id: 'tm3',
      logic: 'OR',
      items: [
        { kind: 'rule', id: 'tm3_1', field: 'volPercentile', op: '>=', value: 70 },
        { kind: 'rule', id: 'tm3_2', field: 'rangeExpansionRatio', op: '>=', value: 1.5 },
      ],
    },
    rankingProfileId: 'rank_breakout_vol',
    rankingWeights: { ...BUILTIN_RANKING_PROFILES[2].weights },
  }),
  tpl({
    id: 'tpl_potential_breakouts',
    name: 'Potential Breakouts',
    description: 'Distinguishes confirmed closed-bar 20-bar breakouts from developing probes near range highs.',
    category: 'breakout',
    universeMode: 'active_market',
    timeframe: '1h',
    higherTimeframe: '4h',
    filterGroup: {
      kind: 'group',
      id: 'tm4',
      logic: 'OR',
      items: [
        { kind: 'rule', id: 'tm4_1', field: 'isBreakoutConfirmed', op: 'is_true' },
        { kind: 'rule', id: 'tm4_2', field: 'isBreakoutDeveloping', op: 'is_true' },
        { kind: 'rule', id: 'tm4_3', field: 'rangePositionPct', op: '>=', value: 92 },
      ],
    },
    rankingProfileId: 'rank_breakout_vol',
    rankingWeights: { ...BUILTIN_RANKING_PROFILES[2].weights },
  }),
  tpl({
    id: 'tpl_trend_continuation',
    name: 'Trend Continuation',
    description: 'Price above EMA20 & EMA50 with ADX ≥ 22 confirming active directional momentum.',
    category: 'trend',
    universeMode: 'active_market',
    timeframe: '1h',
    higherTimeframe: '4h',
    filterGroup: {
      kind: 'group',
      id: 'tm5',
      logic: 'AND',
      items: [
        { kind: 'rule', id: 'tm5_1', field: 'aboveEma20', op: 'is_true' },
        { kind: 'rule', id: 'tm5_2', field: 'ema20AboveEma50', op: 'is_true' },
        { kind: 'rule', id: 'tm5_3', field: 'adx14', op: '>=', value: 22 },
      ],
    },
    rankingProfileId: 'rank_balanced',
    rankingWeights: { ...DEFAULT_RANKING_WEIGHTS, trendStrength: 30 },
  }),
  tpl({
    id: 'tpl_range_conditions',
    name: 'Range Conditions',
    description: 'Low-ADX range-bound or volatility-compression environments suitable for mean-reversion watch.',
    category: 'range',
    universeMode: 'active_market',
    timeframe: '1h',
    higherTimeframe: null,
    filterGroup: {
      kind: 'group',
      id: 'tm6',
      logic: 'OR',
      items: [
        { kind: 'rule', id: 'tm6_1', field: 'adx14', op: '<=', value: 18 },
        { kind: 'rule', id: 'tm6_2', field: 'volCompressionFlag', op: 'is_true' },
      ],
    },
    rankingProfileId: 'rank_balanced',
    rankingWeights: { ...DEFAULT_RANKING_WEIGHTS },
  }),
  tpl({
    id: 'tpl_mean_reversion',
    name: 'Mean-Reversion Watch',
    description: 'Oversold or overbought RSI(14) extremes stretched away from EMA20.',
    category: 'range',
    universeMode: 'active_market',
    timeframe: '1h',
    higherTimeframe: null,
    filterGroup: {
      kind: 'group',
      id: 'tm7',
      logic: 'OR',
      items: [
        { kind: 'rule', id: 'tm7_1', field: 'rsi14', op: '<=', value: 32 },
        { kind: 'rule', id: 'tm7_2', field: 'rsi14', op: '>=', value: 68 },
      ],
    },
    rankingProfileId: 'rank_balanced',
    rankingWeights: { ...DEFAULT_RANKING_WEIGHTS },
  }),
  tpl({
    id: 'tpl_mtf_alignment',
    name: 'Multi-Timeframe Alignment',
    description: 'Base timeframe EMA trend strictly agrees with closed higher-timeframe (4h) EMA trend.',
    category: 'mtf',
    universeMode: 'active_market',
    timeframe: '1h',
    higherTimeframe: '4h',
    filterGroup: {
      kind: 'group',
      id: 'tm8',
      logic: 'AND',
      items: [
        { kind: 'rule', id: 'tm8_1', field: 'mtfAligned', op: 'is_true' },
        { kind: 'rule', id: 'tm8_2', field: 'adx14', op: '>=', value: 18 },
      ],
    },
    rankingProfileId: 'rank_balanced',
    rankingWeights: { ...DEFAULT_RANKING_WEIGHTS, mtfAlignment: 24 },
  }),
  tpl({
    id: 'tpl_orderflow_imbalance',
    name: 'Order-Flow Imbalance (Verified)',
    description: 'Flags instruments with verified exchange taker buy/sell imbalance ≥ 10% or ≤ -10%. Missing taker data is excluded.',
    category: 'orderflow',
    universeMode: 'active_market',
    timeframe: '1h',
    higherTimeframe: null,
    filterGroup: {
      kind: 'group',
      id: 'tm9',
      logic: 'AND',
      items: [
        { kind: 'rule', id: 'tm9_1', field: 'cvdVerified', op: 'is_true' },
        {
          kind: 'group',
          id: 'tm9_sub',
          logic: 'OR',
          items: [
            { kind: 'rule', id: 'tm9_2', field: 'buySellImbalancePct', op: '>=', value: 10 },
            { kind: 'rule', id: 'tm9_3', field: 'buySellImbalancePct', op: '<=', value: -10 },
          ],
        },
      ],
    },
    rankingProfileId: 'rank_liquid_quality',
    rankingWeights: { ...BUILTIN_RANKING_PROFILES[3].weights },
  }),
  tpl({
    id: 'tpl_leaders_laggards',
    name: 'Market Leaders & Laggards',
    description: 'Ranks the active universe against BTCUSDT benchmark by relative strength spread (no filter exclusion).',
    category: 'momentum',
    universeMode: 'active_market',
    timeframe: '1h',
    higherTimeframe: '4h',
    filterGroup: {
      kind: 'group',
      id: 'tm10',
      logic: 'AND',
      items: [],
    },
    rankingProfileId: 'rank_momentum_leaders',
    rankingWeights: { ...BUILTIN_RANKING_PROFILES[1].weights, relativeStrength: 30 },
  }),
];

export function createBlankScan(name = 'New Custom Scan'): ScanDefinition {
  const now = new Date().toISOString();
  return {
    id: `scan_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    version: 1,
    description: 'Custom multi-market filter scan.',
    category: 'custom',
    universeMode: 'active_market',
    marketTypes: ['spot'],
    customSymbols: [],
    maxSymbols: 35,
    timeframe: '1h',
    higherTimeframe: '4h',
    benchmarkSymbol: 'BTCUSDT',
    lookbackBars: 24,
    loadHistoricalBars: true,
    filterGroup: {
      kind: 'group',
      id: `f_${Math.random().toString(36).slice(2, 8)}`,
      logic: 'AND',
      items: [],
    },
    rankingProfileId: 'rank_balanced',
    rankingWeights: { ...DEFAULT_RANKING_WEIGHTS },
    visibleColumns: [...DEFAULT_VISIBLE_COLUMNS],
    isTemplate: false,
    createdAt: now,
    updatedAt: now,
  };
}
