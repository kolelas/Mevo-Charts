/**
 * MEVO Charts — Batch 6: Scanner Filter Engine & Metric Catalog
 *
 * Evaluates nested AND/OR/NOT filter groups strictly against observed/computed
 * metrics. Missing/null fields NEVER silently coerce to 0 or match a filter rule.
 */

import type {
  FilterOperator,
  MetricFieldDef,
  ScanDefinition,
  ScanFilterGroup,
  ScanFilterRule,
  ScannerMetrics,
} from './types';

export const METRIC_CATALOG: MetricFieldDef[] = [
  // Price & Movement
  { id: 'price', label: 'Current Price', category: 'price', type: 'number', description: 'Latest observed trade/close price.' },
  { id: 'priceChangeAbs', label: 'Bar Price Change', category: 'price', type: 'number', requiresBars: true, description: 'Close minus previous bar close.' },
  { id: 'priceChangePct', label: 'Bar Change %', category: 'price', type: 'number', unit: '%', requiresBars: true, description: 'Latest bar percent return.' },
  { id: 'change24hPct', label: '24h Change %', category: 'price', type: 'number', unit: '%', description: 'Exchange 24h rolling percent change (when live ticker exists).' },
  { id: 'dailyHigh', label: '20-Bar High', category: 'price', type: 'number', requiresBars: true, description: 'Highest high over recent 20-bar session window.' },
  { id: 'dailyLow', label: '20-Bar Low', category: 'price', type: 'number', requiresBars: true, description: 'Lowest low over recent 20-bar session window.' },
  { id: 'distFromHighPct', label: 'Dist from High %', category: 'price', type: 'number', unit: '%', requiresBars: true, description: 'Percent distance below recent high.' },
  { id: 'distFromLowPct', label: 'Dist from Low %', category: 'price', type: 'number', unit: '%', requiresBars: true, description: 'Percent distance above recent low.' },
  { id: 'priceRangePct', label: 'Bar Range %', category: 'price', type: 'number', unit: '%', requiresBars: true, description: '(High - Low) / Close × 100.' },
  { id: 'distFromEma20Pct', label: 'Dist from EMA20 %', category: 'price', type: 'number', unit: '%', requiresBars: true, description: 'Percent distance from EMA(20).' },
  { id: 'distFromEma50Pct', label: 'Dist from EMA50 %', category: 'price', type: 'number', unit: '%', requiresBars: true, description: 'Percent distance from EMA(50).' },
  { id: 'distFromEma200Pct', label: 'Dist from EMA200 %', category: 'price', type: 'number', unit: '%', requiresBars: true, description: 'Percent distance from EMA(200).' },
  { id: 'distFromVwapPct', label: 'Dist from Session VWAP %', category: 'price', type: 'number', unit: '%', requiresBars: true, description: 'Percent distance from UTC session VWAP.' },
  { id: 'gapPct', label: 'Open Gap %', category: 'price', type: 'number', unit: '%', requiresBars: true, description: 'Open vs previous close gap (only meaningful where session breaks occur).' },

  // Volume & Liquidity
  { id: 'baseVolume', label: 'Base / Contract Vol', category: 'volume', type: 'number', description: 'Base asset volume (Spot/USD-M) or contracts (COIN-M).' },
  { id: 'quoteVolume', label: 'Quote Volume', category: 'volume', type: 'number', description: '24h quote volume when supplied by exchange ticker.' },
  { id: 'avgVolume20', label: 'Avg Volume (20)', category: 'volume', type: 'number', requiresBars: true, description: '20-bar mean traded volume.' },
  { id: 'relativeVolume', label: 'Relative Volume', category: 'volume', type: 'number', unit: '×', requiresBars: true, description: 'Current bar volume divided by 20-bar average.' },
  { id: 'volumeAcceleration', label: 'Volume Acceleration', category: 'volume', type: 'number', unit: '×', requiresBars: true, description: 'Recent 5-bar avg volume vs prior 20-bar avg.' },
  { id: 'volumeExpansion', label: 'Volume Expansion', category: 'volume', type: 'boolean', requiresBars: true, description: 'True when Relative Volume ≥ 1.5×.' },
  { id: 'spreadBps', label: 'Bid-Ask Spread (bps)', category: 'volume', type: 'number', unit: 'bps', requiresDepth: true, description: 'Observed top-of-book spread when L2 book is active.' },
  { id: 'topDepthTotal', label: 'L2 Depth Total', category: 'volume', type: 'number', requiresDepth: true, description: 'Total visible bid+ask book depth when synchronized.' },
  { id: 'liquidityBandScore', label: 'Liquidity Estimate', category: 'volume', type: 'number', unit: '0-100', description: 'Heuristic liquidity score from quote volume and spread.' },

  // Trend & Momentum
  { id: 'ema20SlopePct', label: 'EMA20 Slope %', category: 'trend', type: 'number', unit: '%', requiresBars: true, description: '5-bar percent change of EMA(20).' },
  { id: 'ema50SlopePct', label: 'EMA50 Slope %', category: 'trend', type: 'number', unit: '%', requiresBars: true, description: '5-bar percent change of EMA(50).' },
  { id: 'aboveEma20', label: 'Above EMA20', category: 'trend', type: 'boolean', requiresBars: true, description: 'Close > EMA(20).' },
  { id: 'aboveEma50', label: 'Above EMA50', category: 'trend', type: 'boolean', requiresBars: true, description: 'Close > EMA(50).' },
  { id: 'aboveEma200', label: 'Above EMA200', category: 'trend', type: 'boolean', requiresBars: true, description: 'Close > EMA(200).' },
  { id: 'ema20AboveEma50', label: 'EMA20 > EMA50', category: 'trend', type: 'boolean', requiresBars: true, description: 'Short trend above medium trend.' },
  { id: 'emaCrossBull', label: 'Bullish EMA Cross', category: 'trend', type: 'boolean', requiresBars: true, description: 'EMA20 crossed above EMA50 on latest closed bar.' },
  { id: 'emaCrossBear', label: 'Bearish EMA Cross', category: 'trend', type: 'boolean', requiresBars: true, description: 'EMA20 crossed below EMA50 on latest closed bar.' },
  { id: 'rsi14', label: 'RSI (14)', category: 'trend', type: 'number', requiresBars: true, description: 'Wilder RSI(14).' },
  { id: 'macdHist', label: 'MACD Histogram', category: 'trend', type: 'number', requiresBars: true, description: 'MACD(12,26,9) histogram.' },
  { id: 'roc10Pct', label: 'ROC (10) %', category: 'trend', type: 'number', unit: '%', requiresBars: true, description: '10-bar rate of change percent.' },
  { id: 'momentum10', label: 'Momentum (10)', category: 'trend', type: 'number', requiresBars: true, description: 'Close minus close[10].' },
  { id: 'adx14', label: 'ADX (14)', category: 'trend', type: 'number', requiresBars: true, description: 'Average Directional Index trend strength.' },
  { id: 'supertrendDir', label: 'Supertrend Dir', category: 'trend', type: 'number', requiresBars: true, description: '+1 bullish, -1 bearish.' },
  { id: 'mtfAligned', label: 'MTF Trend Aligned', category: 'trend', type: 'boolean', requiresMtf: true, description: 'Base and higher-timeframe EMA trends agree.' },
  { id: 'mtfConflict', label: 'MTF Trend Conflict', category: 'trend', type: 'boolean', requiresMtf: true, description: 'Base and higher-timeframe trends oppose.' },

  // Volatility
  { id: 'atr14', label: 'ATR (14)', category: 'volatility', type: 'number', requiresBars: true, description: 'Average True Range(14).' },
  { id: 'atrPct', label: 'ATR %', category: 'volatility', type: 'number', unit: '%', requiresBars: true, description: 'ATR(14) / Close × 100.' },
  { id: 'histVolAnnualPct', label: 'Realized Volatility %', category: 'volatility', type: 'number', unit: '%', requiresBars: true, description: 'Annualized log-return realized volatility.' },
  { id: 'volPercentile', label: 'Volatility Percentile', category: 'volatility', type: 'number', unit: '0-100', requiresBars: true, description: 'Causal trailing ATR% percentile.' },
  { id: 'rangeExpansionRatio', label: 'Range Expansion', category: 'volatility', type: 'number', unit: '×', requiresBars: true, description: 'Current bar range vs 20-bar mean range.' },
  { id: 'bbWidthPct', label: 'BB Width %', category: 'volatility', type: 'number', unit: '%', requiresBars: true, description: 'Bollinger Band (20,2) width %.' },
  { id: 'volExpansionFlag', label: 'Vol Expansion', category: 'volatility', type: 'boolean', requiresBars: true, description: 'Vol percentile ≥ 75 or range expansion ≥ 1.6×.' },
  { id: 'volCompressionFlag', label: 'Vol Compression', category: 'volatility', type: 'boolean', requiresBars: true, description: 'Vol percentile ≤ 25 and tight BB width.' },

  // Structure & Price Action
  { id: 'rangePositionPct', label: '20-Bar Range Pos %', category: 'structure', type: 'number', unit: '%', requiresBars: true, description: '0% = range low, 100% = range high.' },
  { id: 'isBreakoutConfirmed', label: 'Breakout (Confirmed)', category: 'structure', type: 'boolean', requiresBars: true, description: 'Closed bar broke above prior 20-bar high.' },
  { id: 'isBreakdownConfirmed', label: 'Breakdown (Confirmed)', category: 'structure', type: 'boolean', requiresBars: true, description: 'Closed bar broke below prior 20-bar low.' },
  { id: 'isBreakoutDeveloping', label: 'Breakout (Developing)', category: 'structure', type: 'boolean', requiresBars: true, description: 'Unclosed forming bar above prior 20-bar high.' },
  { id: 'isBreakdownDeveloping', label: 'Breakdown (Developing)', category: 'structure', type: 'boolean', requiresBars: true, description: 'Unclosed forming bar below prior 20-bar low.' },
  { id: 'isNewHigh20', label: 'New 20-Bar High', category: 'structure', type: 'boolean', requiresBars: true, description: 'Latest high matches/exceeds 20-bar high.' },
  { id: 'isNewLow20', label: 'New 20-Bar Low', category: 'structure', type: 'boolean', requiresBars: true, description: 'Latest low matches/under 20-bar low.' },
  { id: 'structurePattern', label: 'Swing Structure', category: 'structure', type: 'string', requiresBars: true, description: 'HH/HL, LH/LL, Mixed, or Insufficient.' },
  { id: 'distToResistancePct', label: 'Dist to Resistance %', category: 'structure', type: 'number', unit: '%', requiresBars: true, description: 'Percent distance to nearest prior swing high.' },
  { id: 'distToSupportPct', label: 'Dist to Support %', category: 'structure', type: 'number', unit: '%', requiresBars: true, description: 'Percent distance to nearest prior swing low.' },
  { id: 'displacementPct', label: 'Candle Displacement ×', category: 'structure', type: 'number', unit: '×', requiresBars: true, description: 'Body size relative to 20-bar avg body.' },
  { id: 'vwapReclaim', label: 'VWAP Reclaim', category: 'structure', type: 'boolean', requiresBars: true, description: 'Prior close below VWAP, latest close above.' },

  // Order Flow
  { id: 'cvd20', label: '20-Bar Verified CVD', category: 'orderflow', type: 'number', requiresOrderFlow: true, description: 'Cumulative taker buy-sell delta (verified klines only).' },
  { id: 'buySellImbalancePct', label: 'Buy/Sell Imbalance %', category: 'orderflow', type: 'number', unit: '%', requiresOrderFlow: true, description: '(Buy - Sell) / Total volume % on verified bars.' },
  { id: 'aggressiveTradeRatio', label: 'Aggressive Buy Ratio', category: 'orderflow', type: 'number', requiresOrderFlow: true, description: 'Buy trade count / total trades from live aggTrade buffer.' },
  { id: 'largeTradeCount', label: 'Large Trade Count', category: 'orderflow', type: 'number', requiresOrderFlow: true, description: 'Recent buffered trades ≥ 3× median trade size.' },
  { id: 'domImbalancePct', label: 'DOM Depth Imbalance %', category: 'orderflow', type: 'number', unit: '%', requiresDepth: true, description: 'Live L2 bid vs ask imbalance %.' },

  // Context
  { id: 'regime', label: 'Market Regime', category: 'context', type: 'string', description: 'Classified market regime label.' },
  { id: 'sessionUtc', label: 'UTC Session', category: 'context', type: 'string', description: 'Active UTC session bucket.' },
  { id: 'relativeStrengthPct', label: 'Relative Strength %', category: 'context', type: 'number', unit: '%', requiresBenchmark: true, description: 'Performance spread vs selected benchmark.' },
  { id: 'benchmarkCorr', label: 'Benchmark Correlation', category: 'context', type: 'number', requiresBenchmark: true, description: 'Pearson correlation vs benchmark on aligned bars.' },
  { id: 'quoteAsset', label: 'Quote Asset', category: 'context', type: 'string', description: 'Instrument quote currency (e.g. USDT, USDC, USD).' },
  { id: 'contractType', label: 'Contract Type', category: 'context', type: 'string', description: 'SPOT, PERPETUAL, CURRENT_QUARTER, SYNTHETIC.' },
  { id: 'dataStatus', label: 'Data Status', category: 'context', type: 'string', description: 'live, delayed, historical, cached, stale, disconnected, unknown, resampled, synthetic, unavailable.' },
  { id: 'dataQualityScore', label: 'Data Quality Score', category: 'context', type: 'number', unit: '0-100', description: 'Completeness & freshness score.' },
];

export function createEmptyFilterGroup(logic: 'AND' | 'OR' = 'AND'): ScanFilterGroup {
  return {
    kind: 'group',
    id: `fgrp_${Math.random().toString(36).slice(2, 8)}`,
    logic,
    items: [],
  };
}

export function createFilterRule(
  field: keyof ScannerMetrics = 'relativeVolume',
  op: FilterOperator = '>=',
  value: number | string | boolean = 1.5
): ScanFilterRule {
  return {
    kind: 'rule',
    id: `frul_${Math.random().toString(36).slice(2, 8)}`,
    field,
    op,
    value,
  };
}

function evaluateRule(
  metrics: ScannerMetrics,
  rule: ScanFilterRule
): { matched: boolean; reason: string | null } {
  const leftVal = metrics[rule.field];
  // CRITICAL: missing / unavailable data NEVER silently coerces to 0 or passes!
  if (leftVal === null || leftVal === undefined) {
    return { matched: false, reason: null };
  }
  if (typeof leftVal === 'number' && !Number.isFinite(leftVal)) {
    return { matched: false, reason: null };
  }

  if (rule.op === 'is_true') {
    const ok = leftVal === true;
    return { matched: ok, reason: ok ? `${String(rule.field)} = true` : null };
  }
  if (rule.op === 'is_false') {
    const ok = leftVal === false;
    return { matched: ok, reason: ok ? `${String(rule.field)} = false` : null };
  }

  const rightVal = rule.compareField ? metrics[rule.compareField] : rule.value;
  if (rightVal === null || rightVal === undefined) {
    return { matched: false, reason: null };
  }

  if (typeof leftVal === 'number' && typeof rightVal === 'number') {
    if (!Number.isFinite(rightVal)) return { matched: false, reason: null };
    let ok = false;
    switch (rule.op) {
      case '>':
        ok = leftVal > rightVal;
        break;
      case '>=':
        ok = leftVal >= rightVal;
        break;
      case '<':
        ok = leftVal < rightVal;
        break;
      case '<=':
        ok = leftVal <= rightVal;
        break;
      case '==':
        ok = Math.abs(leftVal - rightVal) < 1e-9;
        break;
      case '!=':
        ok = Math.abs(leftVal - rightVal) >= 1e-9;
        break;
      case 'between':
        if (rule.value2 == null || !Number.isFinite(rule.value2)) ok = false;
        else ok = leftVal >= rightVal && leftVal <= rule.value2;
        break;
      default:
        ok = false;
    }
    return {
      matched: ok,
      reason: ok
        ? `${String(rule.field)} (${leftVal.toFixed(2)}) ${rule.op} ${
            rule.compareField ? String(rule.compareField) : rightVal
          }`
        : null,
    };
  }

  const ls = String(leftVal).toLowerCase();
  const rs = String(rightVal).toLowerCase();
  let ok = false;
  switch (rule.op) {
    case '==':
      ok = ls === rs;
      break;
    case '!=':
      ok = ls !== rs;
      break;
    case 'contains':
      ok = ls.includes(rs);
      break;
    case 'starts_with':
      ok = ls.startsWith(rs);
      break;
    default:
      ok = false;
  }
  return { matched: ok, reason: ok ? `${String(rule.field)} ${rule.op} "${String(rightVal)}"` : null };
}

export function evaluateFilterGroup(
  metrics: ScannerMetrics,
  group: ScanFilterGroup
): { matched: boolean; reasons: string[] } {
  if (!group.items || group.items.length === 0) {
    return { matched: !group.negate, reasons: [] };
  }
  const isAnd = group.logic === 'AND';
  let result = isAnd;
  const reasons: string[] = [];

  for (const item of group.items) {
    const sub =
      item.kind === 'group' ? evaluateFilterGroup(metrics, item) : evaluateRule(metrics, item);
    if (sub.matched) {
      if ('reasons' in sub) reasons.push(...sub.reasons);
      else if (sub.reason) reasons.push(sub.reason);
    }

    if (isAnd && !sub.matched) {
      result = false;
    } else if (!isAnd && sub.matched) {
      result = true;
    }
  }
  const finalMatch = group.negate ? !result : result;
  return { matched: finalMatch, reasons: finalMatch ? reasons : [] };
}

export function describeFilterGroup(group: ScanFilterGroup): string {
  if (!group.items || group.items.length === 0) return 'No active filters (shows full universe)';
  const parts = group.items.map((item) => {
    if (item.kind === 'group') return `(${describeFilterGroup(item)})`;
    const meta = METRIC_CATALOG.find((m) => m.id === item.field);
    const lbl = meta?.label || String(item.field);
    if (item.op === 'is_true') return `${lbl} = TRUE`;
    if (item.op === 'is_false') return `${lbl} = FALSE`;
    if (item.op === 'between') return `${lbl} between ${item.value} and ${item.value2}`;
    const rhs = item.compareField ? String(item.compareField) : String(item.value ?? '');
    return `${lbl} ${item.op} ${rhs}`;
  });
  const body = parts.join(` ${group.logic} `);
  return group.negate ? `NOT (${body})` : body;
}

export function validateScanDefinition(def: unknown): {
  valid: boolean;
  errors: string[];
  warnings: string[];
} {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!def || typeof def !== 'object') {
    return { valid: false, errors: ['Scan definition must be an object.'], warnings };
  }
  const s = def as Partial<ScanDefinition>;
  if (!s.name || typeof s.name !== 'string' || !s.name.trim()) {
    errors.push('Scan name is required.');
  }
  if (!s.filterGroup || s.filterGroup.kind !== 'group') {
    errors.push('filterGroup must be a valid AND/OR group.');
  } else {
    const validFields = new Set<string>(METRIC_CATALOG.map((m) => m.id));
    const walk = (g: ScanFilterGroup) => {
      if (!Array.isArray(g.items)) {
        errors.push('Filter group items must be an array.');
        return;
      }
      for (const it of g.items) {
        if (it.kind === 'group') walk(it);
        else if (!validFields.has(String(it.field))) {
          errors.push(`Unknown filter field "${String(it.field)}".`);
        }
      }
    };
    walk(s.filterGroup);
  }
  if (!s.timeframe || typeof s.timeframe !== 'string') {
    errors.push('timeframe is required.');
  }
  if (!Array.isArray(s.marketTypes) || s.marketTypes.length === 0) {
    warnings.push('No marketTypes selected; scanner will default to active chart market.');
  }
  if (s.marketTypes?.includes('synthetic')) {
    warnings.push('Synthetic demo universe selected — results are NOT live exchange data.');
  }
  return { valid: errors.length === 0, errors, warnings };
}
