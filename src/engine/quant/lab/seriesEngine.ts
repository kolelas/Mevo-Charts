/**
 * MEVO Charts — Reusable Causal Series & Condition Evaluator
 *
 * Computes built-in indicators, price-action series, sandboxed MEVO Script plot
 * outputs, strictly causal multi-timeframe (MTF) aggregations, and causal as-of
 * multi-instrument alignments. Never fabricates missing bars or reads future data.
 */

import type { Bar, Timeframe } from '../../../types/mevo';
import {
  calcADX,
  calcAnchoredVWAP,
  calcATR,
  calcBB,
  calcCCI,
  calcDonchian,
  calcEMA,
  calcHMA,
  calcKAMA,
  calcMACD,
  calcMFI,
  calcOBV,
  calcRSI,
  calcSessionVWAP,
  calcSMA,
  calcStoch,
  calcSupertrend,
  calcWMA,
} from '../../indicators';
import { compileMevoScript, executeMevoScript, hashString } from '../../mevoscript/runtime';
import { TF_MS } from '../../timeframes';
import type {
  ConditionGroup,
  IndicatorId,
  MarketRegimeLabel,
  OperandRef,
  PriceField,
  RuleCondition,
  SessionBucket,
  SessionFilterConfig,
  StrategyDefinition,
} from './types';

export const INDICATOR_OPTIONS: Array<{
  id: IndicatorId;
  label: string;
  defaultPeriod: number;
  hasMult?: boolean;
  defaultMult?: number;
  outputs: Array<{ key: string; label: string }>;
}> = [
  { id: 'ema', label: 'EMA', defaultPeriod: 20, outputs: [{ key: 'value', label: 'Value' }] },
  { id: 'sma', label: 'SMA', defaultPeriod: 50, outputs: [{ key: 'value', label: 'Value' }] },
  { id: 'wma', label: 'WMA', defaultPeriod: 21, outputs: [{ key: 'value', label: 'Value' }] },
  { id: 'hma', label: 'HMA', defaultPeriod: 16, outputs: [{ key: 'value', label: 'Value' }] },
  { id: 'kama', label: 'KAMA', defaultPeriod: 10, outputs: [{ key: 'value', label: 'Value' }] },
  { id: 'rsi', label: 'RSI', defaultPeriod: 14, outputs: [{ key: 'value', label: 'RSI' }] },
  { id: 'atr', label: 'ATR', defaultPeriod: 14, outputs: [{ key: 'value', label: 'ATR' }] },
  {
    id: 'bb',
    label: 'Bollinger Bands',
    defaultPeriod: 20,
    hasMult: true,
    defaultMult: 2,
    outputs: [
      { key: 'mid', label: 'Mid' },
      { key: 'up', label: 'Upper' },
      { key: 'dn', label: 'Lower' },
    ],
  },
  {
    id: 'kc',
    label: 'Keltner Channels',
    defaultPeriod: 20,
    hasMult: true,
    defaultMult: 1.5,
    outputs: [
      { key: 'mid', label: 'Mid' },
      { key: 'up', label: 'Upper' },
      { key: 'dn', label: 'Lower' },
    ],
  },
  {
    id: 'dc',
    label: 'Donchian Channels',
    defaultPeriod: 20,
    outputs: [
      { key: 'upper', label: 'Upper' },
      { key: 'mid', label: 'Mid' },
      { key: 'lower', label: 'Lower' },
    ],
  },
  {
    id: 'macd',
    label: 'MACD (12/26/9)',
    defaultPeriod: 12,
    outputs: [
      { key: 'macd', label: 'MACD' },
      { key: 'sig', label: 'Signal' },
      { key: 'hist', label: 'Hist' },
    ],
  },
  {
    id: 'adx',
    label: 'ADX / DMI',
    defaultPeriod: 14,
    outputs: [
      { key: 'adx', label: 'ADX' },
      { key: 'pdi', label: '+DI' },
      { key: 'mdi', label: '-DI' },
    ],
  },
  {
    id: 'supertrend',
    label: 'Supertrend',
    defaultPeriod: 10,
    hasMult: true,
    defaultMult: 3,
    outputs: [
      { key: 'st', label: 'Line' },
      { key: 'dir', label: 'Dir (+1/-1)' },
    ],
  },
  { id: 'stoch', label: 'Stochastic %K', defaultPeriod: 14, outputs: [{ key: 'value', label: '%K' }] },
  { id: 'cci', label: 'CCI', defaultPeriod: 20, outputs: [{ key: 'value', label: 'CCI' }] },
  { id: 'mfi', label: 'MFI', defaultPeriod: 14, outputs: [{ key: 'value', label: 'MFI' }] },
  { id: 'obv', label: 'OBV', defaultPeriod: 1, outputs: [{ key: 'value', label: 'OBV' }] },
  {
    id: 'vwap',
    label: 'Session VWAP',
    defaultPeriod: 0,
    outputs: [
      { key: 'vwap', label: 'VWAP' },
      { key: 'upper1', label: '+1σ' },
      { key: 'lower1', label: '-1σ' },
      { key: 'upper2', label: '+2σ' },
      { key: 'lower2', label: '-2σ' },
    ],
  },
  { id: 'avwap', label: 'Anchored VWAP (Swing)', defaultPeriod: 60, outputs: [{ key: 'value', label: 'AVWAP' }] },
  { id: 'roc', label: 'ROC %', defaultPeriod: 10, outputs: [{ key: 'value', label: 'ROC %' }] },
  { id: 'stdev', label: 'Std Dev', defaultPeriod: 20, outputs: [{ key: 'value', label: 'StDev' }] },
  { id: 'highest', label: 'Highest High', defaultPeriod: 20, outputs: [{ key: 'value', label: 'High' }] },
  { id: 'lowest', label: 'Lowest Low', defaultPeriod: 20, outputs: [{ key: 'value', label: 'Low' }] },
];

export const PRICE_FIELD_OPTIONS: Array<{ id: PriceField; label: string }> = [
  { id: 'close', label: 'Close' },
  { id: 'open', label: 'Open' },
  { id: 'high', label: 'High' },
  { id: 'low', label: 'Low' },
  { id: 'hl2', label: 'HL2' },
  { id: 'hlc3', label: 'HLC3' },
  { id: 'ohlc4', label: 'OHLC4' },
  { id: 'volume', label: 'Volume' },
  { id: 'range', label: 'Range (H-L)' },
  { id: 'body', label: 'Body |C-O|' },
  { id: 'upper_wick', label: 'Upper Wick' },
  { id: 'lower_wick', label: 'Lower Wick' },
];

export function classifySessionUtc(tsMs: number): SessionBucket {
  const d = new Date(tsMs);
  const hour = d.getUTCHours();
  // Overlap: London + NY (13:00 - 16:59 UTC)
  if (hour >= 13 && hour < 17) return 'overlap';
  if (hour >= 7 && hour < 13) return 'london';
  if (hour >= 17 && hour < 21) return 'ny';
  if (hour >= 0 && hour < 7) return 'asia';
  return 'off_hours';
}

export function isSessionAllowed(tsMs: number, filter: SessionFilterConfig): boolean {
  if (!filter.enabled) return true;
  const d = new Date(tsMs);
  const day = d.getUTCDay();
  const hour = d.getUTCHours();
  if (filter.allowedDaysUtc.length > 0 && !filter.allowedDaysUtc.includes(day)) {
    return false;
  }
  const s = filter.startHourUtc;
  const e = filter.endHourUtc;
  if (s !== e) {
    const inRange = s < e ? hour >= s && hour < e : hour >= s || hour < e;
    if (!inRange) return false;
  }
  if (filter.allowedSessions.length > 0) {
    const bucket = classifySessionUtc(tsMs);
    if (!filter.allowedSessions.includes(bucket)) return false;
  }
  return true;
}

/**
 * Strictly causal regime classification computed solely from bars [0..i].
 */
export function classifyRegimesSeries(bars: Bar[], lookback = 14): MarketRegimeLabel[] {
  const n = bars.length;
  const out: MarketRegimeLabel[] = new Array(n).fill('ranging');
  const atr = calcATR(bars, lookback);
  for (let i = lookback; i < n; i++) {
    const net = bars[i].c - bars[i - lookback].c;
    let path = 0;
    for (let j = i - lookback + 1; j <= i; j++) {
      path += Math.abs(bars[j].c - bars[j - 1].c);
    }
    const er = path > 0 ? Math.abs(net) / path : 0;
    const curAtrPct = atr[i] != null && bars[i].c > 0 ? atr[i]! / bars[i].c : 0;

    // Causal trailing ATR median over up to 60 closed bars
    const wStart = Math.max(lookback, i - 60);
    const ratios: number[] = [];
    for (let j = wStart; j <= i; j++) {
      if (atr[j] != null && bars[j].c > 0) ratios.push(atr[j]! / bars[j].c);
    }
    let medianAtrPct = curAtrPct;
    if (ratios.length >= 6) {
      ratios.sort((a, b) => a - b);
      medianAtrPct = ratios[Math.floor(ratios.length / 2)];
    }

    if (er >= 0.38) {
      out[i] = net >= 0 ? 'trending_up' : 'trending_down';
    } else if (medianAtrPct > 0 && curAtrPct >= medianAtrPct * 1.45) {
      out[i] = 'high_vol';
    } else if (medianAtrPct > 0 && curAtrPct <= medianAtrPct * 0.65) {
      out[i] = 'low_vol';
    } else {
      out[i] = 'ranging';
    }
  }
  return out;
}

function calcRollingStdev(closes: number[], p: number): (number | null)[] {
  const n = closes.length;
  const out: (number | null)[] = new Array(n).fill(null);
  if (p < 2 || n < p) return out;
  for (let i = p - 1; i < n; i++) {
    let sum = 0;
    for (let j = i - p + 1; j <= i; j++) sum += closes[j];
    const mean = sum / p;
    let sq = 0;
    for (let j = i - p + 1; j <= i; j++) sq += (closes[j] - mean) ** 2;
    out[i] = Math.sqrt(sq / p);
  }
  return out;
}

function calcROC(closes: number[], p: number): (number | null)[] {
  const n = closes.length;
  const out: (number | null)[] = new Array(n).fill(null);
  if (p < 1) return out;
  for (let i = p; i < n; i++) {
    const prev = closes[i - p];
    out[i] = prev > 0 ? ((closes[i] - prev) / prev) * 100 : null;
  }
  return out;
}

function calcHighestSeries(bars: Bar[], p: number): (number | null)[] {
  const out: (number | null)[] = new Array(bars.length).fill(null);
  if (p < 1) return out;
  for (let i = p - 1; i < bars.length; i++) {
    let hi = -Infinity;
    for (let j = i - p + 1; j <= i; j++) if (bars[j].h > hi) hi = bars[j].h;
    out[i] = hi;
  }
  return out;
}

function calcLowestSeries(bars: Bar[], p: number): (number | null)[] {
  const out: (number | null)[] = new Array(bars.length).fill(null);
  if (p < 1) return out;
  for (let i = p - 1; i < bars.length; i++) {
    let lo = Infinity;
    for (let j = i - p + 1; j <= i; j++) if (bars[j].l < lo) lo = bars[j].l;
    out[i] = lo;
  }
  return out;
}

function getPriceSeries(bars: Bar[], field: PriceField): (number | null)[] {
  return bars.map((b) => {
    switch (field) {
      case 'open':
        return b.o;
      case 'high':
        return b.h;
      case 'low':
        return b.l;
      case 'close':
        return b.c;
      case 'hl2':
        return (b.h + b.l) / 2;
      case 'hlc3':
        return (b.h + b.l + b.c) / 3;
      case 'ohlc4':
        return (b.o + b.h + b.l + b.c) / 4;
      case 'volume':
        return b.v;
      case 'range':
        return b.h - b.l;
      case 'body':
        return Math.abs(b.c - b.o);
      case 'upper_wick':
        return b.h - Math.max(b.o, b.c);
      case 'lower_wick':
        return Math.min(b.o, b.c) - b.l;
      default:
        return b.c;
    }
  });
}

function computeIndicatorSeries(
  bars: Bar[],
  id: IndicatorId,
  period: number,
  mult: number,
  output: string
): (number | null)[] {
  const closes = bars.map((b) => b.c);
  const p = Math.max(1, Math.round(period));
  switch (id) {
    case 'ema':
      return calcEMA(closes, p);
    case 'sma':
      return calcSMA(closes, p);
    case 'wma':
      return calcWMA(closes, p);
    case 'hma':
      return calcHMA(closes, Math.max(4, p));
    case 'kama':
      return calcKAMA(closes, Math.max(2, p));
    case 'rsi':
      return calcRSI(closes, Math.max(2, p));
    case 'atr':
      return calcATR(bars, p);
    case 'bb': {
      const res = calcBB(closes, Math.max(2, p), mult || 2);
      return output === 'up' ? res.up : output === 'dn' ? res.dn : res.mid;
    }
    case 'kc': {
      const mid = calcEMA(closes, p);
      const atr = calcATR(bars, 14);
      const m = mult || 1.5;
      if (output === 'up') return mid.map((v, i) => (v != null && atr[i] != null ? v + m * atr[i]! : null));
      if (output === 'dn') return mid.map((v, i) => (v != null && atr[i] != null ? v - m * atr[i]! : null));
      return mid;
    }
    case 'dc': {
      const res = calcDonchian(bars, p);
      return output === 'upper' ? res.upper : output === 'lower' ? res.lower : res.mid;
    }
    case 'macd': {
      const res = calcMACD(closes);
      return output === 'sig' ? res.sig : output === 'hist' ? res.hist : res.macd;
    }
    case 'adx': {
      const res = calcADX(bars, Math.max(2, p));
      return output === 'pdi' ? res.pdi : output === 'mdi' ? res.mdi : res.adx;
    }
    case 'supertrend': {
      const res = calcSupertrend(bars, Math.max(2, p), mult || 3);
      return output === 'dir' ? res.dir : res.st;
    }
    case 'stoch':
      return calcStoch(bars, Math.max(2, p));
    case 'cci':
      return calcCCI(bars, Math.max(2, p));
    case 'mfi':
      return calcMFI(bars, Math.max(2, p));
    case 'obv':
      return calcOBV(bars);
    case 'vwap': {
      const res = calcSessionVWAP(bars);
      if (output === 'upper1') return res.upper1;
      if (output === 'lower1') return res.lower1;
      if (output === 'upper2') return res.upper2;
      if (output === 'lower2') return res.lower2;
      return res.vwap;
    }
    case 'avwap': {
      const win = Math.max(5, p);
      const out: (number | null)[] = new Array(bars.length).fill(null);
      if (bars.length >= win) {
        let lowIdx = 0;
        let lowVal = Infinity;
        for (let i = 0; i < Math.min(win, bars.length); i++) {
          if (bars[i].l < lowVal) {
            lowVal = bars[i].l;
            lowIdx = i;
          }
        }
        const raw = calcAnchoredVWAP(bars, lowIdx);
        // Prevent look-ahead on warm-up bars [0..win-2] whose anchor low wasn't known yet
        for (let i = win - 1; i < raw.length; i++) {
          out[i] = raw[i];
        }
      }
      return out;
    }
    case 'roc':
      return calcROC(closes, p);
    case 'stdev':
      return calcRollingStdev(closes, Math.max(2, p));
    case 'highest':
      return calcHighestSeries(bars, p);
    case 'lowest':
      return calcLowestSeries(bars, p);
    default:
      return closes;
  }
}

/**
 * Resamples base closed bars into a strictly causal higher-timeframe series.
 * Returns both the HTF bars and a mapping `closedHtfIdxAtBaseBar[i]` which points
 * ONLY to the most recently **completed** HTF bar at or before base bar `i`
 * (zero look-ahead leakage into unclosed higher-timeframe bars!).
 */
function aggregateCausalHTF(baseBars: Bar[], htfTf: Timeframe): {
  htfBars: Bar[];
  closedHtfIdxAtBaseBar: number[];
} {
  const bucketMs = TF_MS[htfTf] || 0;
  if (bucketMs <= 0 || baseBars.length === 0) {
    return {
      htfBars: baseBars,
      closedHtfIdxAtBaseBar: baseBars.map((_, i) => i),
    };
  }
  const htfBars: Bar[] = [];
  const closedMap: number[] = new Array(baseBars.length).fill(-1);
  let curBucket = -1;
  let curBar: Bar | null = null;

  for (let i = 0; i < baseBars.length; i++) {
    const b = baseBars[i];
    const bucket = Math.floor(b.t / bucketMs) * bucketMs;
    if (bucket !== curBucket) {
      if (curBar) {
        htfBars.push({ ...curBar, isClosed: true });
      }
      curBucket = bucket;
      curBar = { ...b, t: bucket, isClosed: false };
    } else if (curBar) {
      curBar.h = Math.max(curBar.h, b.h);
      curBar.l = Math.min(curBar.l, b.l);
      curBar.c = b.c;
      curBar.v += b.v;
    }
    // Only expose the *previously completed* HTF bar (never the developing one!)
    closedMap[i] = htfBars.length - 1;
  }
  if (curBar) {
    htfBars.push({ ...curBar, isClosed: true });
  }
  return { htfBars, closedHtfIdxAtBaseBar: closedMap };
}

/**
 * Binary-search causal as-of alignment: for each base bar timestamp `t`, returns
 * the index of the latest secondary bar with `sec.t <= t`, or -1 if none exists.
 */
function alignCausalAsOf(baseBars: Bar[], secBars: Bar[]): number[] {
  const out: number[] = new Array(baseBars.length).fill(-1);
  let j = -1;
  for (let i = 0; i < baseBars.length; i++) {
    const t = baseBars[i].t;
    while (j + 1 < secBars.length && secBars[j + 1].t <= t) {
      j++;
    }
    out[i] = j;
  }
  return out;
}

export interface SeriesContext {
  baseBars: Bar[];
  baseTf: Timeframe;
  baseSymbol: string;
  params: Record<string, number>;
  secondaryBarsBySymbol: Record<string, Bar[]>;
  scriptSourcesById: Record<string, { name: string; source: string; inputs?: Record<string, number | string | boolean> }>;
  regimes: MarketRegimeLabel[];
  /** Shared cache to avoid recomputing identical series across optimization evaluations */
  cache: Map<string, (number | null)[]>;
  compiledScriptCache: Map<string, ReturnType<typeof compileMevoScript>>;
  htfCache: Map<string, { htfBars: Bar[]; closedHtfIdxAtBaseBar: number[] }>;
  asOfCache: Map<string, number[]>;
  scriptErrors: string[];
}

export function createSeriesContext(params: {
  bars: Bar[];
  baseTf: Timeframe;
  baseSymbol: string;
  paramMap: Record<string, number>;
  secondaryBarsBySymbol?: Record<string, Bar[]>;
  scriptSourcesById?: Record<string, { name: string; source: string; inputs?: Record<string, number | string | boolean> }>;
  sharedCache?: Map<string, (number | null)[]>;
  sharedCompiledScripts?: Map<string, ReturnType<typeof compileMevoScript>>;
}): SeriesContext {
  const regimesKey = `__regimes_${params.baseSymbol}_${params.bars.length}`;
  const cache = params.sharedCache || new Map<string, (number | null)[]>();
  const regimes = classifyRegimesSeries(params.bars, 14);
  if (!cache.has(regimesKey)) {
    // stored only for reference, keep regimes direct
  }
  return {
    baseBars: params.bars,
    baseTf: params.baseTf,
    baseSymbol: params.baseSymbol,
    params: params.paramMap,
    secondaryBarsBySymbol: params.secondaryBarsBySymbol || {},
    scriptSourcesById: params.scriptSourcesById || {},
    regimes,
    cache,
    compiledScriptCache: params.sharedCompiledScripts || new Map(),
    htfCache: new Map(),
    asOfCache: new Map(),
    scriptErrors: [],
  };
}

export function resolveParamMap(
  strategy: StrategyDefinition,
  overrides?: Record<string, number>
): Record<string, number> {
  const map: Record<string, number> = {};
  for (const p of strategy.parameters) {
    map[p.id] = overrides && overrides[p.id] != null && Number.isFinite(overrides[p.id])
      ? overrides[p.id]
      : p.value;
  }
  if (overrides) {
    for (const [k, v] of Object.entries(overrides)) {
      if (Number.isFinite(v)) map[k] = v;
    }
  }
  return map;
}

/**
 * Resolves an operand into a full aligned array over `ctx.baseBars`.
 * Note: lag `offset` is applied at read-time so cached base series are maximally reused.
 */
export function resolveOperandSeries(ctx: SeriesContext, op: OperandRef): (number | null)[] {
  const n = ctx.baseBars.length;
  if (op.kind === 'literal') {
    const val = Number.isFinite(op.literalValue) ? op.literalValue! : 0;
    const key = `lit:${val}:${n}`;
    let cached = ctx.cache.get(key);
    if (!cached) {
      cached = new Array(n).fill(val);
      ctx.cache.set(key, cached);
    }
    return cached;
  }
  if (op.kind === 'param') {
    const val = op.paramId != null && ctx.params[op.paramId] != null ? ctx.params[op.paramId] : 0;
    const key = `lit:${val}:${n}`;
    let cached = ctx.cache.get(key);
    if (!cached) {
      cached = new Array(n).fill(val);
      ctx.cache.set(key, cached);
    }
    return cached;
  }

  // Determine source dataset (primary vs secondary symbol vs MTF causal aggregation)
  const useSecondary = Boolean(op.symbol && op.symbol.toUpperCase() !== ctx.baseSymbol.toUpperCase());
  const rawBars = useSecondary ? ctx.secondaryBarsBySymbol[op.symbol!.toUpperCase()] || ctx.secondaryBarsBySymbol[op.symbol!] : ctx.baseBars;
  if (!rawBars || rawBars.length === 0) {
    return new Array(n).fill(null);
  }

  const targetTf = op.timeframe && op.timeframe !== ctx.baseTf ? op.timeframe : null;
  const htfMs = targetTf ? TF_MS[targetTf] || 0 : 0;
  const baseMs = TF_MS[ctx.baseTf] || 0;
  const useHtf = Boolean(targetTf && htfMs > baseMs);

  const rawSpan = `${rawBars[0]?.t ?? 0}-${rawBars[rawBars.length - 1]?.t ?? 0}-${rawBars.length}`;
  let evalBars = rawBars;
  let htfMap: number[] | null = null;
  if (useHtf && targetTf) {
    const hk = `${useSecondary ? op.symbol : ctx.baseSymbol}:${targetTf}:${rawSpan}`;
    let entry = ctx.htfCache.get(hk);
    if (!entry) {
      entry = aggregateCausalHTF(rawBars, targetTf);
      ctx.htfCache.set(hk, entry);
    }
    evalBars = entry.htfBars;
    htfMap = entry.closedHtfIdxAtBaseBar;
  }

  const evalSpan = `${evalBars[0]?.t ?? 0}-${evalBars[evalBars.length - 1]?.t ?? 0}-${evalBars.length}`;
  let seriesKey: string;
  let computed: (number | null)[] | undefined;

  if (op.kind === 'price') {
    const field = op.priceField || 'close';
    seriesKey = `px:${useSecondary ? op.symbol : ctx.baseSymbol}:${targetTf || ctx.baseTf}:${field}:${evalSpan}`;
    computed = ctx.cache.get(seriesKey);
    if (!computed) {
      computed = getPriceSeries(evalBars, field);
      ctx.cache.set(seriesKey, computed);
    }
  } else if (op.kind === 'indicator') {
    const indId = op.indicatorId || 'ema';
    const rawPeriod = op.periodParamId && ctx.params[op.periodParamId] != null ? ctx.params[op.periodParamId] : (op.period ?? 14);
    const rawMult = op.multParamId && ctx.params[op.multParamId] != null ? ctx.params[op.multParamId] : (op.mult ?? 2);
    const output = op.output || 'value';
    seriesKey = `ind:${useSecondary ? op.symbol : ctx.baseSymbol}:${targetTf || ctx.baseTf}:${indId}:${rawPeriod}:${rawMult}:${output}:${evalSpan}`;
    computed = ctx.cache.get(seriesKey);
    if (!computed) {
      computed = computeIndicatorSeries(evalBars, indId, rawPeriod, rawMult, output);
      ctx.cache.set(seriesKey, computed);
    }
  } else {
    // MEVO Script plot output via existing sandboxed compiler & runtime
    const scriptId = op.scriptId || '';
    const scriptDef = ctx.scriptSourcesById[scriptId];
    if (!scriptDef) {
      return new Array(n).fill(null);
    }
    const srcHash = hashString(scriptDef.source);
    const plotIdx = op.scriptPlotIdx ?? 0;
    seriesKey = `ms:${scriptId}:${srcHash}:${useSecondary ? op.symbol : ctx.baseSymbol}:${targetTf || ctx.baseTf}:${plotIdx}:${evalSpan}`;
    computed = ctx.cache.get(seriesKey);
    if (!computed) {
      let compiled = ctx.compiledScriptCache.get(srcHash);
      if (!compiled) {
        compiled = compileMevoScript(scriptDef.source);
        ctx.compiledScriptCache.set(srcHash, compiled);
      }
      if (!compiled.isValid) {
        ctx.scriptErrors.push(`MEVO Script "${scriptDef.name}" failed compile: ${compiled.diagnostics[0]?.message || 'invalid script'}`);
        computed = new Array(evalBars.length).fill(null);
      } else {
        const res = executeMevoScript(compiled, evalBars, scriptDef.inputs || {}, {
          symbol: useSecondary ? op.symbol! : ctx.baseSymbol,
          mintick: 0.01,
          pointvalue: 1,
        });
        if (!res.success || !res.plots[plotIdx]) {
          ctx.scriptErrors.push(`MEVO Script "${scriptDef.name}" plot #${plotIdx} unavailable`);
          computed = new Array(evalBars.length).fill(null);
        } else {
          computed = res.plots[plotIdx].values;
        }
      }
      ctx.cache.set(seriesKey, computed);
    }
  }

  // Project back onto baseBars timeline causally (no look-ahead)
  if (!useSecondary && !useHtf) return computed;

  const baseSpan = `${ctx.baseBars[0]?.t ?? 0}-${ctx.baseBars[n - 1]?.t ?? 0}-${n}`;
  const projKey = `proj:${seriesKey}:${ctx.baseSymbol}:${baseSpan}`;
  const cachedProj = ctx.cache.get(projKey);
  if (cachedProj) return cachedProj;

  let projected: (number | null)[] = new Array(n).fill(null);
  if (!useSecondary && useHtf && htfMap) {
    for (let i = 0; i < n; i++) {
      const hi = htfMap[i];
      projected[i] = hi >= 0 && hi < computed.length ? computed[hi] : null;
    }
  } else if (useSecondary) {
    const ak = `${op.symbol}:${rawBars.length}:${n}`;
    let asOf = ctx.asOfCache.get(ak);
    if (!asOf) {
      asOf = alignCausalAsOf(ctx.baseBars, rawBars);
      ctx.asOfCache.set(ak, asOf);
    }
    for (let i = 0; i < n; i++) {
      const si = asOf[i];
      if (si < 0) continue;
      if (useHtf && htfMap) {
        const hi = htfMap[si];
        projected[i] = hi >= 0 && hi < computed.length ? computed[hi] : null;
      } else {
        projected[i] = si < computed.length ? computed[si] : null;
      }
    }
  }
  ctx.cache.set(projKey, projected);
  return projected;
}

export interface CompiledCondition {
  evaluate: (barIdx: number) => boolean;
}

function compileRule(ctx: SeriesContext, cond: RuleCondition): CompiledCondition {
  const lSeries = resolveOperandSeries(ctx, cond.left);
  const rSeries = resolveOperandSeries(ctx, cond.right);
  const lOff = Math.max(0, Math.round(cond.left.offset ?? 0));
  const rOff = Math.max(0, Math.round(cond.right.offset ?? 0));

  return {
    evaluate: (i: number) => {
      const li = i - lOff;
      const ri = i - rOff;
      if (li < 0 || ri < 0 || li >= lSeries.length || ri >= rSeries.length) return false;
      const lv = lSeries[li];
      const rv = rSeries[ri];
      if (lv == null || !Number.isFinite(lv)) return false;

      switch (cond.op) {
        case '>':
          return rv != null && Number.isFinite(rv) && lv > rv;
        case '>=':
          return rv != null && Number.isFinite(rv) && lv >= rv;
        case '<':
          return rv != null && Number.isFinite(rv) && lv < rv;
        case '<=':
          return rv != null && Number.isFinite(rv) && lv <= rv;
        case '==':
          return rv != null && Number.isFinite(rv) && Math.abs(lv - rv) <= Math.max(1e-9, Math.abs(rv) * 1e-7);
        case '!=':
          return rv != null && Number.isFinite(rv) && Math.abs(lv - rv) > Math.max(1e-9, Math.abs(rv) * 1e-7);
        case 'crosses_above': {
          if (rv == null || !Number.isFinite(rv) || li < 1 || ri < 1) return false;
          const pl = lSeries[li - 1];
          const pr = rSeries[ri - 1];
          if (pl == null || pr == null) return false;
          return pl <= pr && lv > rv;
        }
        case 'crosses_below': {
          if (rv == null || !Number.isFinite(rv) || li < 1 || ri < 1) return false;
          const pl = lSeries[li - 1];
          const pr = rSeries[ri - 1];
          if (pl == null || pr == null) return false;
          return pl >= pr && lv < rv;
        }
        case 'rising': {
          if (li < 1) return false;
          const pl = lSeries[li - 1];
          return pl != null && lv > pl;
        }
        case 'falling': {
          if (li < 1) return false;
          const pl = lSeries[li - 1];
          return pl != null && lv < pl;
        }
        default:
          return false;
      }
    },
  };
}

export function compileConditionGroup(ctx: SeriesContext, group: ConditionGroup): CompiledCondition {
  if (!group.items || group.items.length === 0) {
    return { evaluate: () => false };
  }
  const compiled = group.items.map((item) =>
    item.kind === 'group' ? compileConditionGroup(ctx, item) : compileRule(ctx, item)
  );
  const isAnd = group.logic === 'AND';
  const neg = Boolean(group.negate);
  return {
    evaluate: (i: number) => {
      let res = isAnd ? true : false;
      for (let k = 0; k < compiled.length; k++) {
        const v = compiled[k].evaluate(i);
        if (isAnd && !v) {
          res = false;
          break;
        }
        if (!isAnd && v) {
          res = true;
          break;
        }
      }
      return neg ? !res : res;
    },
  };
}

export function collectReferencedSecondarySymbols(strategy: StrategyDefinition): string[] {
  const syms = new Set<string>();
  const walk = (g: ConditionGroup) => {
    for (const item of g.items) {
      if (item.kind === 'group') walk(item);
      else {
        if (item.left.symbol) syms.add(item.left.symbol.toUpperCase());
        if (item.right.symbol) syms.add(item.right.symbol.toUpperCase());
      }
    }
  };
  walk(strategy.entryLong);
  walk(strategy.entryShort);
  walk(strategy.exitLong);
  walk(strategy.exitShort);
  return Array.from(syms);
}

export function collectReferencedTimeframes(strategy: StrategyDefinition): Timeframe[] {
  const tfs = new Set<Timeframe>();
  const walk = (g: ConditionGroup) => {
    for (const item of g.items) {
      if (item.kind === 'group') walk(item);
      else {
        if (item.left.timeframe) tfs.add(item.left.timeframe);
        if (item.right.timeframe) tfs.add(item.right.timeframe);
      }
    }
  };
  walk(strategy.entryLong);
  walk(strategy.entryShort);
  walk(strategy.exitLong);
  walk(strategy.exitShort);
  return Array.from(tfs);
}

export function describeOperand(op: OperandRef): string {
  const lag = op.offset && op.offset > 0 ? `[${op.offset}]` : '';
  const tf = op.timeframe ? `@${op.timeframe}` : '';
  const sym = op.symbol ? `${op.symbol}:` : '';
  if (op.kind === 'literal') return String(op.literalValue ?? 0);
  if (op.kind === 'param') return `{${op.paramId || 'param'}}`;
  if (op.kind === 'price') return `${sym}${(op.priceField || 'close').toUpperCase()}${tf}${lag}`;
  if (op.kind === 'mevo_script') return `${sym}Script#${op.scriptPlotIdx ?? 0}${tf}${lag}`;
  const meta = INDICATOR_OPTIONS.find((x) => x.id === op.indicatorId);
  const p = op.periodParamId ? `{${op.periodParamId}}` : String(op.period ?? meta?.defaultPeriod ?? 14);
  const out = op.output && op.output !== 'value' ? `.${op.output}` : '';
  return `${sym}${(op.indicatorId || 'ema').toUpperCase()}(${p})${out}${tf}${lag}`;
}

export function describeConditionGroup(group: ConditionGroup): string {
  if (!group.items.length) return 'None';
  const parts = group.items.map((item) =>
    item.kind === 'group'
      ? `(${describeConditionGroup(item)})`
      : `${describeOperand(item.left)} ${item.op} ${describeOperand(item.right)}`
  );
  const joined = parts.join(` ${group.logic} `);
  return group.negate ? `NOT (${joined})` : joined;
}
