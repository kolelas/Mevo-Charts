import type {
  Bar,
  DataProvenanceKind,
  MarketDataProviderId,
  MarketStructureReport,
  MarketType,
  Timeframe,
} from '../../types/mevo';
import {
  calcADX,
  calcATR,
  calcBB,
  calcCCI,
  calcEMA,
  calcMACD,
  calcMFI,
  calcRSI,
  calcSessionVWAP,
  calcSMA,
  calcStoch,
  calcSupertrend,
} from '../indicators';
import { fmtPx, MarketDataAdapter, seriesKeyOf } from '../marketData';
import { marketTypeToProviderId } from '../providers';
import { analyzeMarketStructure } from '../quant/structure';
import type { WatchlistRecord } from '../scanner/types';
import { TF_MS } from '../timeframes';
import { ALERT_CONDITION_MAP, formatConditionTree } from './catalog';
import type {
  AlertConditionEvaluation,
  AlertConditionLeaf,
  AlertConditionNode,
  AlertEvalTiming,
  AlertTargetSymbol,
  AlertTriggerEvent,
  InstitutionalAlert,
} from './types';

interface SeriesCacheBucket {
  bars: Bar[];
  evalIdx: number;
  prevIdx: number;
  evalBar: Bar | null;
  isBarClosed: boolean;
  providerId: MarketDataProviderId;
  provenance: DataProvenanceKind;
  freshnessMs: number | null;
  isSyntheticData: boolean;
  unavailableReason?: string;
  closes: number[];
  volumes: number[];
  emaCache: Map<number, (number | null)[]>;
  rsiCache: Map<number, (number | null)[]>;
  atrCache: Map<number, (number | null)[]>;
  bbCache: Map<string, ReturnType<typeof calcBB>>;
  stCache: Map<string, ReturnType<typeof calcSupertrend>>;
  adxCache: Map<number, ReturnType<typeof calcADX>>;
  mfiCache: Map<number, (number | null)[]>;
  cciCache: Map<number, (number | null)[]>;
  stochCache: Map<number, (number | null)[]>;
  volSmaCache: Map<number, (number | null)[]>;
  macd?: ReturnType<typeof calcMACD>;
  vwap?: ReturnType<typeof calcSessionVWAP>;
  structureCache: Map<number, MarketStructureReport>;
}

const PRIORITY_RANK = { low: 0, medium: 1, high: 2, critical: 3 } as const;

export function getPriorityRank(p: 'low' | 'medium' | 'high' | 'critical'): number {
  return PRIORITY_RANK[p] ?? 1;
}

export function resolveAlertTargets(
  alert: InstitutionalAlert,
  watchlists: WatchlistRecord[]
): { targets: AlertTargetSymbol[]; missingWatchlist?: boolean } {
  if (alert.target.mode === 'watchlist') {
    const wl = watchlists.find((w) => w.id === alert.target.watchlistId);
    if (!wl) return { targets: [], missingWatchlist: true };
    const seen = new Set<string>();
    const targets: AlertTargetSymbol[] = [];
    for (const item of wl.items) {
      const sym = item.symbol.toUpperCase();
      const key = `${sym}:${item.marketType}`;
      if (seen.has(key)) continue;
      seen.add(key);
      targets.push({ symbol: sym, marketType: item.marketType });
    }
    return { targets };
  }

  if (alert.target.mode === 'multi_symbol') {
    const raw = alert.target.symbols && alert.target.symbols.length
      ? alert.target.symbols
      : [{ symbol: alert.target.symbol, marketType: alert.target.marketType }];
    const seen = new Set<string>();
    const targets: AlertTargetSymbol[] = [];
    for (const item of raw) {
      const sym = item.symbol.toUpperCase();
      const key = `${sym}:${item.marketType}`;
      if (seen.has(key)) continue;
      seen.add(key);
      targets.push({ symbol: sym, marketType: item.marketType });
    }
    return { targets };
  }

  return {
    targets: [{ symbol: alert.target.symbol.toUpperCase(), marketType: alert.target.marketType }],
  };
}

export function collectRequiredSeriesKeysForAlerts(
  alerts: InstitutionalAlert[],
  watchlists: WatchlistRecord[]
): Array<{ symbol: string; marketType: MarketType; tf: Timeframe }> {
  const dedup = new Map<string, { symbol: string; marketType: MarketType; tf: Timeframe }>();

  const collectLeaves = (node: AlertConditionNode, out: AlertConditionLeaf[]) => {
    if (node.kind === 'condition') out.push(node);
    else node.children.forEach((c) => { collectLeaves(c, out); });
  };

  for (const alert of alerts) {
    if (alert.status !== 'active') continue;
    const { targets } = resolveAlertTargets(alert, watchlists);
    const leaves: AlertConditionLeaf[] = [];
    collectLeaves(alert.rootGroup, leaves);

    for (const tgt of targets) {
      for (const leaf of leaves) {
        const sym = (leaf.symbol || tgt.symbol).toUpperCase();
        const mkt = leaf.marketType || tgt.marketType;
        const key = `${mkt}:${sym}:${leaf.timeframe}`;
        if (!dedup.has(key)) {
          dedup.set(key, { symbol: sym, marketType: mkt, tf: leaf.timeframe });
        }
      }
    }
  }

  return Array.from(dedup.values());
}

export class AlertEvaluationContext {
  private readonly cache = new Map<string, SeriesCacheBucket>();

  constructor(
    private readonly adapter: MarketDataAdapter,
    private readonly nowMs: number
  ) {}

  getBucket(
    symbol: string,
    marketType: MarketType,
    tf: Timeframe,
    evalTiming: AlertEvalTiming
  ): SeriesCacheBucket {
    const upperSym = symbol.toUpperCase();
    const effMkt = this.adapter.getEffectiveMarket(marketType);
    const key = `${effMkt}:${upperSym}:${tf}:${evalTiming}`;
    const cached = this.cache.get(key);
    if (cached) return cached;

    const providerId = marketTypeToProviderId(effMkt);
    if (this.adapter.mode === 'disconnected') {
      const empty: SeriesCacheBucket = {
        bars: [],
        evalIdx: -1,
        prevIdx: -1,
        evalBar: null,
        isBarClosed: false,
        providerId,
        provenance: 'unavailable',
        freshnessMs: null,
        isSyntheticData: false,
        unavailableReason: 'Market data feed is disconnected.',
        closes: [],
        volumes: [],
        emaCache: new Map(),
        rsiCache: new Map(),
        atrCache: new Map(),
        bbCache: new Map(),
        stCache: new Map(),
        adxCache: new Map(),
        mfiCache: new Map(),
        cciCache: new Map(),
        stochCache: new Map(),
        volSmaCache: new Map(),
        structureCache: new Map(),
      };
      this.cache.set(key, empty);
      return empty;
    }

    const bars = this.adapter.getBars(upperSym, tf, 600, effMkt);
    const provenance = this.adapter.resolveProvenance(bars, 'unavailable');
    const isSyntheticData = effMkt === 'synthetic' || provenance === 'synthetic-research';

    let freshnessMs: number | null = null;
    let staleReason: string | undefined;

    if (effMkt !== 'synthetic' && effMkt !== 'csv') {
      const sKey = seriesKeyOf(effMkt, upperSym, tf);
      const st = this.adapter.getSeriesState(sKey);
      if (st?.error && !bars.length) {
        staleReason = `Data error: ${st.error}`;
      } else if (st?.lastSyncMs != null) {
        freshnessMs = Math.max(0, this.nowMs - st.lastSyncMs);
        // Only treat live exchange feeds as stale when disconnected from WS and overdue beyond 5m
        if (!st.wsConnected && freshnessMs > 300_000) {
          staleReason = `Series sync is stale (${Math.round(freshnessMs / 1000)}s since last update).`;
        }
      }
    }

    let evalIdx = bars.length - 1;
    let isBarClosed = true;
    if (bars.length > 0 && evalTiming === 'closed_bar') {
      const last = bars[bars.length - 1];
      const stepMs = TF_MS[tf] ?? 60_000;
      const wallUnclosed = effMkt !== 'synthetic' && effMkt !== 'csv' && last.t + stepMs > this.nowMs;
      if (last.isClosed === false || wallUnclosed) {
        evalIdx = bars.length - 2;
        isBarClosed = true;
      }
    } else if (bars.length > 0 && evalTiming === 'intrabar') {
      const last = bars[bars.length - 1];
      isBarClosed = last.isClosed !== false;
    }

    const evalBar = evalIdx >= 0 && evalIdx < bars.length ? bars[evalIdx] : null;
    const prevIdx = evalIdx - 1;

    const bucket: SeriesCacheBucket = {
      bars,
      evalIdx,
      prevIdx,
      evalBar,
      isBarClosed,
      providerId,
      provenance,
      freshnessMs,
      isSyntheticData,
      unavailableReason: staleReason || (!bars.length ? `No OHLCV bars loaded for ${upperSym} (${tf}).` : undefined),
      closes: bars.map((b) => b.c),
      volumes: bars.map((b) => b.v),
      emaCache: new Map(),
      rsiCache: new Map(),
      atrCache: new Map(),
      bbCache: new Map(),
      stCache: new Map(),
      adxCache: new Map(),
      mfiCache: new Map(),
      cciCache: new Map(),
      stochCache: new Map(),
      volSmaCache: new Map(),
      structureCache: new Map(),
    };

    this.cache.set(key, bucket);
    return bucket;
  }

  getEma(bucket: SeriesCacheBucket, period: number): (number | null)[] {
    let hit = bucket.emaCache.get(period);
    if (!hit) {
      hit = calcEMA(bucket.closes, period);
      bucket.emaCache.set(period, hit);
    }
    return hit;
  }

  getRsi(bucket: SeriesCacheBucket, period: number): (number | null)[] {
    let hit = bucket.rsiCache.get(period);
    if (!hit) {
      hit = calcRSI(bucket.closes, period);
      bucket.rsiCache.set(period, hit);
    }
    return hit;
  }

  getAtr(bucket: SeriesCacheBucket, period: number): (number | null)[] {
    let hit = bucket.atrCache.get(period);
    if (!hit) {
      hit = calcATR(bucket.bars, period);
      bucket.atrCache.set(period, hit);
    }
    return hit;
  }

  getBb(bucket: SeriesCacheBucket, period: number, mult: number) {
    const k = `${period}:${mult}`;
    let hit = bucket.bbCache.get(k);
    if (!hit) {
      hit = calcBB(bucket.closes, period, mult);
      bucket.bbCache.set(k, hit);
    }
    return hit;
  }

  getSupertrend(bucket: SeriesCacheBucket, period: number, mult: number) {
    const k = `${period}:${mult}`;
    let hit = bucket.stCache.get(k);
    if (!hit) {
      hit = calcSupertrend(bucket.bars, period, mult);
      bucket.stCache.set(k, hit);
    }
    return hit;
  }

  getAdx(bucket: SeriesCacheBucket, period: number) {
    let hit = bucket.adxCache.get(period);
    if (!hit) {
      hit = calcADX(bucket.bars, period);
      bucket.adxCache.set(period, hit);
    }
    return hit;
  }

  getMfi(bucket: SeriesCacheBucket, period: number) {
    let hit = bucket.mfiCache.get(period);
    if (!hit) {
      hit = calcMFI(bucket.bars, period);
      bucket.mfiCache.set(period, hit);
    }
    return hit;
  }

  getCci(bucket: SeriesCacheBucket, period: number) {
    let hit = bucket.cciCache.get(period);
    if (!hit) {
      hit = calcCCI(bucket.bars, period);
      bucket.cciCache.set(period, hit);
    }
    return hit;
  }

  getStoch(bucket: SeriesCacheBucket, period: number) {
    let hit = bucket.stochCache.get(period);
    if (!hit) {
      hit = calcStoch(bucket.bars, period);
      bucket.stochCache.set(period, hit);
    }
    return hit;
  }

  getVolSma(bucket: SeriesCacheBucket, period: number) {
    let hit = bucket.volSmaCache.get(period);
    if (!hit) {
      hit = calcSMA(bucket.volumes, period);
      bucket.volSmaCache.set(period, hit);
    }
    return hit;
  }

  getMacd(bucket: SeriesCacheBucket) {
    if (!bucket.macd) bucket.macd = calcMACD(bucket.closes);
    return bucket.macd;
  }

  getVwap(bucket: SeriesCacheBucket) {
    if (!bucket.vwap) bucket.vwap = calcSessionVWAP(bucket.bars);
    return bucket.vwap;
  }

  getStructure(bucket: SeriesCacheBucket, pivotRadius: number): MarketStructureReport {
    let hit = bucket.structureCache.get(pivotRadius);
    if (!hit) {
      // Structure is strictly causal on closed bars up to evalIdx
      const slice = bucket.bars.slice(0, bucket.evalIdx + 1);
      hit = analyzeMarketStructure(slice, pivotRadius);
      bucket.structureCache.set(pivotRadius, hit);
    }
    return hit;
  }
}

function evalLeafCondition(
  ctx: AlertEvaluationContext,
  leaf: AlertConditionLeaf,
  target: AlertTargetSymbol
): AlertConditionEvaluation {
  const sym = (leaf.symbol || target.symbol).toUpperCase();
  const mkt = leaf.marketType || target.marketType;
  const meta = ALERT_CONDITION_MAP[leaf.conditionId];
  const isStructure = meta?.category === 'structure';
  // Structure triggers strictly enforce causal closed candles even if UI left intrabar
  const effectiveTiming: AlertEvalTiming = isStructure ? 'closed_bar' : leaf.evalTiming;

  const bucket = ctx.getBucket(sym, mkt, leaf.timeframe, effectiveTiming);

  const baseEval: AlertConditionEvaluation = {
    conditionId: leaf.conditionId,
    leafId: leaf.id,
    label: meta?.shortLabel || leaf.conditionId,
    symbol: sym,
    marketType: mkt,
    timeframe: leaf.timeframe,
    evalTiming: effectiveTiming,
    matched: false,
    barTimestampMs: bucket.evalBar?.t ?? null,
    isBarClosed: bucket.isBarClosed,
    providerId: bucket.providerId,
    provenance: bucket.provenance,
    freshnessMs: bucket.freshnessMs,
  };

  if (bucket.unavailableReason) {
    return { ...baseEval, unavailableReason: bucket.unavailableReason };
  }

  const minBars = meta?.minBarsRequired ?? 2;
  if (bucket.evalIdx < minBars - 1 || !bucket.evalBar) {
    return {
      ...baseEval,
      unavailableReason: `Insufficient bars for ${sym} ${leaf.timeframe} (${bucket.evalIdx + 1}/${minBars} needed).`,
    };
  }

  const i = bucket.evalIdx;
  const p = bucket.prevIdx;
  const curBar = bucket.bars[i];
  const prevBar = p >= 0 ? bucket.bars[p] : null;
  const thresh = leaf.threshold ?? meta?.defaultThreshold ?? 0;
  const period = leaf.period ?? meta?.defaultPeriod ?? 14;
  const mult = leaf.multiplier ?? meta?.defaultMultiplier ?? 2;

  switch (leaf.conditionId) {
    case 'price_above': {
      const val = curBar.c;
      return { ...baseEval, matched: val >= thresh, observedValue: val, referenceValue: thresh };
    }
    case 'price_below': {
      const val = curBar.c;
      return { ...baseEval, matched: val <= thresh, observedValue: val, referenceValue: thresh };
    }
    case 'price_cross_above': {
      if (!prevBar) return { ...baseEval, unavailableReason: 'Need previous bar for price cross.' };
      const crossed = prevBar.c <= thresh && curBar.c > thresh;
      return {
        ...baseEval,
        matched: crossed,
        observedValue: curBar.c,
        previousValue: prevBar.c,
        referenceValue: thresh,
      };
    }
    case 'price_cross_below': {
      if (!prevBar) return { ...baseEval, unavailableReason: 'Need previous bar for price cross.' };
      const crossed = prevBar.c >= thresh && curBar.c < thresh;
      return {
        ...baseEval,
        matched: crossed,
        observedValue: curBar.c,
        previousValue: prevBar.c,
        referenceValue: thresh,
      };
    }
    case 'pct_change_above':
    case 'pct_change_below': {
      const lb = Math.max(1, Math.floor(leaf.lookback ?? 1));
      if (i - lb < 0) return { ...baseEval, unavailableReason: 'Insufficient lookback bars.' };
      const baseClose = bucket.bars[i - lb].c;
      if (!baseClose || baseClose <= 0) return { ...baseEval, unavailableReason: 'Invalid zero baseline price.' };
      const pct = ((curBar.c - baseClose) / baseClose) * 100;
      const matched =
        leaf.conditionId === 'pct_change_above' ? pct >= thresh : pct <= -Math.abs(thresh);
      return { ...baseEval, matched, observedValue: Number(pct.toFixed(3)), referenceValue: thresh };
    }
    case 'new_high_n':
    case 'range_breakout_up': {
      if (i < period || !prevBar) return { ...baseEval, unavailableReason: 'Insufficient lookback bars.' };
      let priorHigh = -Infinity;
      for (let k = i - period; k < i; k++) {
        if (bucket.bars[k].h > priorHigh) priorHigh = bucket.bars[k].h;
      }
      const matched =
        leaf.conditionId === 'new_high_n'
          ? curBar.h > priorHigh && prevBar.h <= priorHigh
          : prevBar.c <= priorHigh && curBar.c > priorHigh;
      return {
        ...baseEval,
        matched,
        observedValue: leaf.conditionId === 'new_high_n' ? curBar.h : curBar.c,
        referenceValue: priorHigh,
      };
    }
    case 'new_low_n':
    case 'range_breakout_down': {
      if (i < period || !prevBar) return { ...baseEval, unavailableReason: 'Insufficient lookback bars.' };
      let priorLow = Infinity;
      for (let k = i - period; k < i; k++) {
        if (bucket.bars[k].l < priorLow) priorLow = bucket.bars[k].l;
      }
      const matched =
        leaf.conditionId === 'new_low_n'
          ? curBar.l < priorLow && prevBar.l >= priorLow
          : prevBar.c >= priorLow && curBar.c < priorLow;
      return {
        ...baseEval,
        matched,
        observedValue: leaf.conditionId === 'new_low_n' ? curBar.l : curBar.c,
        referenceValue: priorLow,
      };
    }
    case 'rsi_above':
    case 'rsi_below':
    case 'rsi_cross_above':
    case 'rsi_cross_below': {
      const rsi = ctx.getRsi(bucket, period);
      const cur = rsi[i];
      const prev = p >= 0 ? rsi[p] : null;
      if (cur == null) return { ...baseEval, unavailableReason: 'RSI warming up.' };
      if (leaf.conditionId === 'rsi_above') {
        return { ...baseEval, matched: cur >= thresh, observedValue: Number(cur.toFixed(2)), referenceValue: thresh };
      }
      if (leaf.conditionId === 'rsi_below') {
        return { ...baseEval, matched: cur <= thresh, observedValue: Number(cur.toFixed(2)), referenceValue: thresh };
      }
      if (prev == null) return { ...baseEval, unavailableReason: 'RSI cross warming up.' };
      const matched =
        leaf.conditionId === 'rsi_cross_above'
          ? prev <= thresh && cur > thresh
          : prev >= thresh && cur < thresh;
      return {
        ...baseEval,
        matched,
        observedValue: Number(cur.toFixed(2)),
        previousValue: Number(prev.toFixed(2)),
        referenceValue: thresh,
      };
    }
    case 'ema_cross_above':
    case 'ema_cross_below': {
      const fastP = leaf.fastPeriod ?? 9;
      const slowP = leaf.slowPeriod ?? 21;
      const fast = ctx.getEma(bucket, fastP);
      const slow = ctx.getEma(bucket, slowP);
      if (p < 0 || fast[i] == null || slow[i] == null || fast[p] == null || slow[p] == null) {
        return { ...baseEval, unavailableReason: 'EMA pair warming up.' };
      }
      const matched =
        leaf.conditionId === 'ema_cross_above'
          ? fast[p]! <= slow[p]! && fast[i]! > slow[i]!
          : fast[p]! >= slow[p]! && fast[i]! < slow[i]!;
      return {
        ...baseEval,
        matched,
        observedValue: Number(fast[i]!.toFixed(4)),
        referenceValue: Number(slow[i]!.toFixed(4)),
      };
    }
    case 'price_cross_above_ema':
    case 'price_cross_below_ema': {
      const ema = ctx.getEma(bucket, period);
      if (!prevBar || ema[i] == null || ema[p] == null) {
        return { ...baseEval, unavailableReason: 'EMA warming up.' };
      }
      const matched =
        leaf.conditionId === 'price_cross_above_ema'
          ? prevBar.c <= ema[p]! && curBar.c > ema[i]!
          : prevBar.c >= ema[p]! && curBar.c < ema[i]!;
      return {
        ...baseEval,
        matched,
        observedValue: curBar.c,
        referenceValue: Number(ema[i]!.toFixed(4)),
      };
    }
    case 'macd_cross_up':
    case 'macd_cross_down':
    case 'macd_hist_positive':
    case 'macd_hist_negative': {
      const macdRes = ctx.getMacd(bucket);
      const curM = macdRes.macd[i];
      const curS = macdRes.sig[i];
      const curH = macdRes.hist[i];
      const prevM = p >= 0 ? macdRes.macd[p] : null;
      const prevS = p >= 0 ? macdRes.sig[p] : null;
      if (curM == null || curS == null || curH == null) {
        return { ...baseEval, unavailableReason: 'MACD warming up.' };
      }
      if (leaf.conditionId === 'macd_hist_positive') {
        return { ...baseEval, matched: curH > 0, observedValue: Number(curH.toFixed(5)), referenceValue: 0 };
      }
      if (leaf.conditionId === 'macd_hist_negative') {
        return { ...baseEval, matched: curH < 0, observedValue: Number(curH.toFixed(5)), referenceValue: 0 };
      }
      if (prevM == null || prevS == null) {
        return { ...baseEval, unavailableReason: 'MACD cross warming up.' };
      }
      const matched =
        leaf.conditionId === 'macd_cross_up'
          ? prevM <= prevS && curM > curS
          : prevM >= prevS && curM < curS;
      return {
        ...baseEval,
        matched,
        observedValue: Number(curM.toFixed(5)),
        referenceValue: Number(curS.toFixed(5)),
      };
    }
    case 'bb_break_upper':
    case 'bb_break_lower': {
      const bb = ctx.getBb(bucket, period, mult);
      if (!prevBar || bb.up[i] == null || bb.dn[i] == null || bb.up[p] == null || bb.dn[p] == null) {
        return { ...baseEval, unavailableReason: 'Bollinger Bands warming up.' };
      }
      const matched =
        leaf.conditionId === 'bb_break_upper'
          ? prevBar.c <= bb.up[p]! && curBar.c > bb.up[i]!
          : prevBar.c >= bb.dn[p]! && curBar.c < bb.dn[i]!;
      return {
        ...baseEval,
        matched,
        observedValue: curBar.c,
        referenceValue: leaf.conditionId === 'bb_break_upper' ? bb.up[i]! : bb.dn[i]!,
      };
    }
    case 'vwap_above':
    case 'vwap_below':
    case 'vwap_cross_above':
    case 'vwap_cross_below': {
      const vw = ctx.getVwap(bucket).vwap;
      const curV = vw[i];
      const prevV = p >= 0 ? vw[p] : null;
      if (curV == null) return { ...baseEval, unavailableReason: 'Session VWAP unavailable.' };
      if (leaf.conditionId === 'vwap_above') {
        return { ...baseEval, matched: curBar.c >= curV, observedValue: curBar.c, referenceValue: curV };
      }
      if (leaf.conditionId === 'vwap_below') {
        return { ...baseEval, matched: curBar.c <= curV, observedValue: curBar.c, referenceValue: curV };
      }
      if (!prevBar || prevV == null) return { ...baseEval, unavailableReason: 'Need previous bar for VWAP cross.' };
      const matched =
        leaf.conditionId === 'vwap_cross_above'
          ? prevBar.c <= prevV && curBar.c > curV
          : prevBar.c >= prevV && curBar.c < curV;
      return { ...baseEval, matched, observedValue: curBar.c, referenceValue: curV };
    }
    case 'supertrend_flip_bull':
    case 'supertrend_flip_bear': {
      const { st, dir } = ctx.getSupertrend(bucket, period, mult);
      if (p < 0 || st[i] == null || st[p] == null) {
        return { ...baseEval, unavailableReason: 'Supertrend warming up.' };
      }
      const matched =
        leaf.conditionId === 'supertrend_flip_bull'
          ? dir[p] === -1 && dir[i] === 1
          : dir[p] === 1 && dir[i] === -1;
      return { ...baseEval, matched, observedValue: dir[i], previousValue: dir[p], referenceValue: st[i]! };
    }
    case 'adx_above': {
      const { adx } = ctx.getAdx(bucket, period);
      const val = adx[i];
      if (val == null) return { ...baseEval, unavailableReason: 'ADX warming up.' };
      return { ...baseEval, matched: val >= thresh, observedValue: Number(val.toFixed(2)), referenceValue: thresh };
    }
    case 'mfi_above':
    case 'mfi_below': {
      const mfi = ctx.getMfi(bucket, period);
      const val = mfi[i];
      if (val == null) return { ...baseEval, unavailableReason: 'MFI warming up.' };
      return {
        ...baseEval,
        matched: leaf.conditionId === 'mfi_above' ? val >= thresh : val <= thresh,
        observedValue: Number(val.toFixed(2)),
        referenceValue: thresh,
      };
    }
    case 'cci_above':
    case 'cci_below': {
      const cci = ctx.getCci(bucket, period);
      const val = cci[i];
      if (val == null) return { ...baseEval, unavailableReason: 'CCI warming up.' };
      return {
        ...baseEval,
        matched: leaf.conditionId === 'cci_above' ? val >= thresh : val <= thresh,
        observedValue: Number(val.toFixed(2)),
        referenceValue: thresh,
      };
    }
    case 'stoch_cross_up':
    case 'stoch_cross_down': {
      const st = ctx.getStoch(bucket, period);
      const cur = st[i];
      const prev = p >= 0 ? st[p] : null;
      if (cur == null || prev == null) return { ...baseEval, unavailableReason: 'Stochastic warming up.' };
      const matched =
        leaf.conditionId === 'stoch_cross_up'
          ? prev <= thresh && cur > thresh
          : prev >= thresh && cur < thresh;
      return { ...baseEval, matched, observedValue: Number(cur.toFixed(2)), previousValue: Number(prev.toFixed(2)), referenceValue: thresh };
    }
    case 'atr_above': {
      const atr = ctx.getAtr(bucket, period);
      const val = atr[i];
      if (val == null) return { ...baseEval, unavailableReason: 'ATR warming up.' };
      return { ...baseEval, matched: val >= thresh, observedValue: Number(val.toFixed(6)), referenceValue: thresh };
    }
    case 'atr_pct_above': {
      const atr = ctx.getAtr(bucket, period);
      const val = atr[i];
      if (val == null || curBar.c <= 0) return { ...baseEval, unavailableReason: 'ATR% warming up.' };
      const pct = (val / curBar.c) * 100;
      return { ...baseEval, matched: pct >= thresh, observedValue: Number(pct.toFixed(3)), referenceValue: thresh };
    }
    case 'volume_spike_mult':
    case 'rel_volume_above': {
      const smaV = ctx.getVolSma(bucket, period);
      const avgVol = smaV[i];
      if (avgVol == null || avgVol <= 0) return { ...baseEval, unavailableReason: 'Volume MA warming up.' };
      const relVol = curBar.v / avgVol;
      const reqMult = leaf.conditionId === 'volume_spike_mult' ? mult : thresh;
      return {
        ...baseEval,
        matched: relVol >= reqMult,
        observedValue: Number(relVol.toFixed(2)),
        referenceValue: reqMult,
      };
    }

    // ---- Causal Market Structure Conditions ----
    case 'bos_bullish':
    case 'bos_bearish':
    case 'choch_bullish':
    case 'choch_bearish':
    case 'mss_bullish':
    case 'mss_bearish':
    case 'liquidity_sweep_high':
    case 'liquidity_sweep_low': {
      const ms = ctx.getStructure(bucket, Math.max(2, Math.min(8, Math.floor(period || 3))));
      if (ms.regime === 'INSUFFICIENT_DATA') {
        return { ...baseEval, unavailableReason: 'Insufficient closed bars for Market Structure.' };
      }
      const evType =
        leaf.conditionId.startsWith('bos_')
          ? 'BOS'
          : leaf.conditionId.startsWith('choch_')
            ? 'CHoCH'
            : leaf.conditionId.startsWith('mss_')
              ? 'MSS'
              : 'FALSE_BREAKOUT';
      const dir =
        leaf.conditionId.endsWith('_bullish') || leaf.conditionId === 'liquidity_sweep_low'
          ? 'BULLISH'
          : 'BEARISH';
      // Matches ONLY when the structural event completes on the evaluated bar index `i`
      const hit = ms.events.find((e) => e.index === i && e.type === evType && e.direction === dir);
      return {
        ...baseEval,
        matched: Boolean(hit),
        observedValue: hit ? hit.evidence : ms.regime,
        referenceValue: hit?.level ?? null,
      };
    }
    case 'zone_breakout_resistance':
    case 'zone_breakdown_support': {
      if (!prevBar) return { ...baseEval, unavailableReason: 'Need previous bar for zone break.' };
      const ms = ctx.getStructure(bucket, Math.max(2, Math.min(8, Math.floor(period || 3))));
      if (ms.regime === 'INSUFFICIENT_DATA' || !ms.zones.length) {
        return { ...baseEval, unavailableReason: 'No confirmed swing zones available.' };
      }
      if (leaf.conditionId === 'zone_breakout_resistance') {
        const resZones = ms.zones.filter((z) => z.kind === 'RESISTANCE' || z.kind === 'LIQUIDITY');
        const hitZone = resZones.find((z) => prevBar.c <= z.high && curBar.c > z.high);
        return {
          ...baseEval,
          matched: Boolean(hitZone),
          observedValue: curBar.c,
          referenceValue: hitZone?.high ?? null,
        };
      }
      const supZones = ms.zones.filter((z) => z.kind === 'SUPPORT' || z.kind === 'LIQUIDITY');
      const hitZone = supZones.find((z) => prevBar.c >= z.low && curBar.c < z.low);
      return {
        ...baseEval,
        matched: Boolean(hitZone),
        observedValue: curBar.c,
        referenceValue: hitZone?.low ?? null,
      };
    }
    case 'fvg_bullish_created':
    case 'fvg_bearish_created': {
      const ms = ctx.getStructure(bucket, Math.max(2, Math.min(8, Math.floor(period || 3))));
      if (ms.regime === 'INSUFFICIENT_DATA') {
        return { ...baseEval, unavailableReason: 'Insufficient closed bars for FVG check.' };
      }
      const wantDir = leaf.conditionId === 'fvg_bullish_created' ? 'BULLISH' : 'BEARISH';
      // 3-candle FVG created at `i` stores `index: i - 1`
      const fvg = ms.fvgs.find((f) => f.index === i - 1 && f.direction === wantDir && !f.mitigated);
      return {
        ...baseEval,
        matched: Boolean(fvg),
        observedValue: fvg ? `${fvg.low.toFixed(4)}–${fvg.high.toFixed(4)}` : 'None',
        referenceValue: fvg?.high ?? null,
      };
    }
  }
}

function evalConditionNode(
  ctx: AlertEvaluationContext,
  node: AlertConditionNode,
  target: AlertTargetSymbol,
  snapshots: AlertConditionEvaluation[]
): boolean {
  if (node.kind === 'condition') {
    const res = evalLeafCondition(ctx, node, target);
    snapshots.push(res);
    return res.matched;
  }

  if (!node.children.length) return false;
  if (node.operator === 'AND') {
    let allMatch = true;
    for (const child of node.children) {
      if (!evalConditionNode(ctx, child, target, snapshots)) {
        allMatch = false;
      }
    }
    return allMatch;
  }
  if (node.operator === 'OR') {
    let anyMatch = false;
    for (const child of node.children) {
      if (evalConditionNode(ctx, child, target, snapshots)) {
        anyMatch = true;
      }
    }
    return anyMatch;
  }
  // NOT (negates AND of children, requiring children to be valid rather than unavailable)
  const localSnaps: AlertConditionEvaluation[] = [];
  let childAllTrue = true;
  for (const child of node.children) {
    if (!evalConditionNode(ctx, child, target, localSnaps)) {
      childAllTrue = false;
    }
  }
  snapshots.push(...localSnaps);
  if (localSnaps.some((s) => Boolean(s.unavailableReason))) {
    return false;
  }
  return !childAllTrue;
}

export interface AlertEvaluationPassOutput {
  updatedAlerts: InstitutionalAlert[];
  newEvents: AlertTriggerEvent[];
  changed: boolean;
}

export function evaluateAllAlerts(params: {
  alerts: InstitutionalAlert[];
  watchlists: WatchlistRecord[];
  adapter: MarketDataAdapter;
  nowMs?: number;
}): AlertEvaluationPassOutput {
  const { alerts, watchlists, adapter, nowMs = Date.now() } = params;
  const ctx = new AlertEvaluationContext(adapter, nowMs);
  const newEvents: AlertTriggerEvent[] = [];
  let changed = false;

  const updatedAlerts = alerts.map((alert) => {
    if (alert.status !== 'active') return alert;

    // 1) Expiration check
    if (alert.expiresAtMs != null && nowMs >= alert.expiresAtMs) {
      changed = true;
      return {
        ...alert,
        status: 'expired' as const,
        updatedAtMs: nowMs,
        lastEvaluatedAtMs: nowMs,
        lastEvalNote: 'Expired at scheduled expiration time.',
      };
    }

    const { targets, missingWatchlist } = resolveAlertTargets(alert, watchlists);
    if (missingWatchlist || !targets.length) {
      const warnMsg = missingWatchlist
        ? `Target watchlist (${alert.target.watchlistId}) not found.`
        : 'Alert has no resolved target instruments.';
      if (alert.dataQualityWarning !== warnMsg) {
        changed = true;
        return { ...alert, lastEvaluatedAtMs: nowMs, dataQualityWarning: warnMsg };
      }
      return alert;
    }

    let nextAlert = alert;
    let alertMutated = false;
    const ensureMutableAlert = () => {
      if (!alertMutated) {
        nextAlert = {
          ...alert,
          runtimeState: { ...(alert.runtimeState || {}) },
        };
        alertMutated = true;
      }
    };

    const targetWarnings: string[] = [];

    for (const target of targets) {
      if (nextAlert.status !== 'active') break;

      const tKey = `${target.symbol}:${target.marketType}`;
      const rt = nextAlert.runtimeState?.[tKey] || {};

      // Cooldown suppression check
      if (
        (nextAlert.frequency === 'cooldown' || nextAlert.frequency === 'recurring_rearm') &&
        rt.lastFiredAtMs &&
        nowMs - rt.lastFiredAtMs < Math.max(5, nextAlert.cooldownSeconds) * 1000
      ) {
        continue;
      }

      const snapshots: AlertConditionEvaluation[] = [];
      const matched = evalConditionNode(ctx, nextAlert.rootGroup, target, snapshots);

      const unavailable = snapshots.filter((s) => Boolean(s.unavailableReason));
      if (unavailable.length && snapshots.length === unavailable.length) {
        targetWarnings.push(`${target.symbol}: ${unavailable[0].unavailableReason}`);
        continue;
      }

      const primarySnap = snapshots[0];
      const evalBarTs = primarySnap?.barTimestampMs ?? 0;

      // Deduplicate repeated firing on same bar timestamp for bar-close rules
      if (evalBarTs > 0 && rt.lastFiredBarTs === evalBarTs && nextAlert.frequency === 'every_bar_close') {
        continue;
      }

      if (!matched) {
        if (
          nextAlert.frequency === 'recurring_rearm' &&
          rt.lastFiredAtMs != null &&
          rt.lastConditionBooleans?.root !== false
        ) {
          ensureMutableAlert();
          changed = true;
          nextAlert.runtimeState![tKey] = {
            ...rt,
            lastEvaluatedBarTs: evalBarTs,
            lastConditionBooleans: { ...(rt.lastConditionBooleans || {}), root: false },
          };
        }
        continue;
      }

      // Edge-rearm check for recurring_rearm: require prior false evaluation after previous trigger
      if (
        nextAlert.frequency === 'recurring_rearm' &&
        rt.lastFiredAtMs != null &&
        (rt.lastConditionBooleans?.root !== false || (evalBarTs > 0 && rt.lastFiredBarTs === evalBarTs))
      ) {
        continue;
      }

      // Prevent instant double-fire on same exact bar across rapid WS updates
      if (evalBarTs > 0 && rt.lastFiredBarTs === evalBarTs) {
        continue;
      }

      // Alert triggered!
      ensureMutableAlert();
      changed = true;
      const primaryBucket = ctx.getBucket(
        primarySnap?.symbol || target.symbol,
        primarySnap?.marketType || target.marketType,
        primarySnap?.timeframe || '1h',
        primarySnap?.evalTiming || 'closed_bar'
      );
      const trigPrice = primaryBucket.evalBar?.c ?? null;
      const summary = formatConditionTree(nextAlert.rootGroup, target.symbol);

      const nextCount = nextAlert.triggerCount + 1;
      const reachedLimit =
        nextAlert.frequency === 'once' ||
        (nextAlert.maxTriggers != null && nextAlert.maxTriggers > 0 && nextCount >= nextAlert.maxTriggers);

      nextAlert.triggerCount = nextCount;
      nextAlert.lastTriggeredAtMs = nowMs;
      nextAlert.lastTriggeredSymbol = target.symbol;
      nextAlert.lastTriggeredPrice = trigPrice;
      nextAlert.lastEvaluatedAtMs = nowMs;
      nextAlert.updatedAtMs = nowMs;
      nextAlert.dataQualityWarning = primaryBucket.isSyntheticData
        ? 'Triggered on Synthetic Research Demo data (non-live).'
        : null;
      nextAlert.lastEvalNote = `Triggered on ${target.symbol} @ ${trigPrice != null ? fmtPx(trigPrice, target.symbol) : 'N/A'}`;
      if (reachedLimit) {
        nextAlert.status = 'triggered';
      }
      nextAlert.runtimeState![tKey] = {
        ...rt,
        lastEvaluatedBarTs: evalBarTs,
        lastFiredBarTs: evalBarTs,
        lastFiredAtMs: nowMs,
        lastConditionBooleans: { ...(rt.lastConditionBooleans || {}), root: true },
      };

      newEvents.push({
        id: `evt_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        alertId: nextAlert.id,
        alertName: nextAlert.name,
        priority: nextAlert.priority,
        symbol: target.symbol,
        marketType: target.marketType,
        timeframe: primarySnap?.timeframe || '1h',
        triggerPrice: trigPrice,
        triggeredAtMs: nowMs,
        barTimestampMs: evalBarTs,
        evalTiming: primarySnap?.evalTiming || 'closed_bar',
        summary,
        note: nextAlert.note,
        providerId: primarySnap?.providerId || primaryBucket.providerId,
        provenance: primarySnap?.provenance || primaryBucket.provenance,
        freshnessMs: primarySnap?.freshnessMs ?? primaryBucket.freshnessMs,
        isSyntheticData: primaryBucket.isSyntheticData,
        conditionSnapshots: snapshots,
      });
    }

    if (targetWarnings.length > 0 && newEvents.every((e) => e.alertId !== nextAlert.id)) {
      const nextWarn = targetWarnings[0];
      if (nextAlert.dataQualityWarning !== nextWarn) {
        ensureMutableAlert();
        nextAlert.dataQualityWarning = nextWarn;
        nextAlert.lastEvaluatedAtMs = nowMs;
        changed = true;
      }
    } else if (nextAlert.dataQualityWarning && newEvents.every((e) => e.alertId !== nextAlert.id)) {
      // Clear resolved stale/offline warnings once data recovers
      ensureMutableAlert();
      nextAlert.dataQualityWarning = null;
      nextAlert.lastEvaluatedAtMs = nowMs;
      changed = true;
    }

    return nextAlert;
  });

  return {
    updatedAlerts,
    newEvents,
    changed,
  };
}
