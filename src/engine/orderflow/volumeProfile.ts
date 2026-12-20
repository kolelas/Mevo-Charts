import type {
  Bar,
  MarketType,
  NormalizedTrade,
  OrderFlowDataQuality,
  TradeVolumeProfileResult,
  VolumeProfileBin,
  VolumeProfileScope,
} from '../../types/mevo';
import { calcVolumeProfile } from '../indicators';
import { groupPriceToTick, inferBaseTickSize, resolveFootprintTickStep } from './footprint';
import { exchangeLabelForMarket } from './trades';

/**
 * Computes institutional Volume Profile strictly separating exact trade-derived binning
 * from candle-range-weighted approximation fallback. Never mixes both methods silently.
 */
export function computeTradeVolumeProfile(params: {
  bars: Bar[];
  trades: NormalizedTrade[];
  scope: VolumeProfileScope;
  fixedStartTs?: number | null;
  fixedEndTs?: number | null;
  tickGroupMult?: number;
  valueAreaPct?: number;
  marketType: MarketType;
  symbol: string;
  pricePrecision?: number;
  baseQuality?: OrderFlowDataQuality;
}): TradeVolumeProfileResult | null {
  const {
    bars,
    trades,
    scope,
    fixedStartTs,
    fixedEndTs,
    tickGroupMult = 1,
    valueAreaPct = 0.7,
    marketType,
    symbol,
    pricePrecision,
    baseQuality,
  } = params;

  if (!bars.length) return null;

  let scopedBars = bars;
  if (scope === 'session') {
    const todayUtc = Math.floor((bars[bars.length - 1].t || Date.now()) / 86_400_000) * 86_400_000;
    const sesBars = bars.filter((b) => b.t >= todayUtc);
    if (sesBars.length) scopedBars = sesBars;
  } else if (scope === 'fixed' && fixedStartTs != null && fixedEndTs != null) {
    const loTs = Math.min(fixedStartTs, fixedEndTs);
    const hiTs = Math.max(fixedStartTs, fixedEndTs);
    const fixedBars = bars.filter((b) => b.t >= loTs && b.t <= hiTs);
    if (fixedBars.length) scopedBars = fixedBars;
  }

  const rangeStartMs = scopedBars[0].openTime ?? scopedBars[0].t;
  const lastScoped = scopedBars[scopedBars.length - 1];
  const rangeEndMs = lastScoped.closeTime && lastScoped.closeTime > lastScoped.t ? lastScoped.closeTime : lastScoped.t + 86_400_000;

  const baseTick = inferBaseTickSize(symbol, pricePrecision, lastScoped.c);
  const tickGroupSize = resolveFootprintTickStep(scopedBars, baseTick, tickGroupMult);

  // Filter strictly real/scoped trades inside target window
  const validTrades = trades
    .filter(
      (t) =>
        (!t.isSynthetic || marketType === 'synthetic') &&
        t.eventTimeMs >= rangeStartMs &&
        t.eventTimeMs <= rangeEndMs &&
        t.qty > 0
    )
    .slice()
    .sort((a, b) => (a.eventTimeMs !== b.eventTimeMs ? a.eventTimeMs - b.eventTimeMs : a.id - b.id));

  const vaTargetRatio = Math.max(0.5, Math.min(0.95, valueAreaPct));

  // Branch A: Pure Trade-Derived Volume Profile (no range approximation)
  if (validTrades.length >= 10 && marketType !== 'synthetic') {
    const map = new Map<number, { totalVolume: number; buyVolume: number; sellVolume: number }>();
    let totalVolume = 0;

    // Track cumulative checkpoints for developing VP mode
    const checkpoints: Array<{ endTs: number; barTime: number }> =
      scope === 'developing'
        ? scopedBars.slice(-24).map((b, idx, arr) => ({
            barTime: b.t,
            endTs: idx < arr.length - 1 ? arr[idx + 1].t - 1 : rangeEndMs,
          }))
        : [];
    let cpIdx = 0;
    const developingPocSeries: Array<{ t: number; poc: number; vah: number; val: number }> = [];

    const summarizeMap = (): { bins: VolumeProfileBin[]; poc: number; vah: number; val: number; vaVol: number } => {
      const prices = Array.from(map.keys()).sort((a, b) => a - b);
      const bins: VolumeProfileBin[] = prices.map((p) => {
        const d = map.get(p)!;
        return {
          low: p - tickGroupSize * 0.5,
          high: p + tickGroupSize * 0.5,
          mid: p,
          totalVolume: d.totalVolume,
          buyVolume: d.buyVolume,
          sellVolume: d.sellVolume,
        };
      });
      let pocIdx = 0;
      for (let i = 1; i < bins.length; i++) {
        if (bins[i].totalVolume > bins[pocIdx].totalVolume) pocIdx = i;
      }
      const target = totalVolume * vaTargetRatio;
      let vaLo = pocIdx;
      let vaHi = pocIdx;
      let vaVol = bins[pocIdx]?.totalVolume ?? 0;
      while (vaVol < target && (vaLo > 0 || vaHi < bins.length - 1)) {
        const dn = vaLo > 0 ? bins[vaLo - 1].totalVolume : -1;
        const up = vaHi < bins.length - 1 ? bins[vaHi + 1].totalVolume : -1;
        if (up >= dn && vaHi < bins.length - 1) {
          vaHi++;
          vaVol += bins[vaHi].totalVolume;
        } else if (vaLo > 0) {
          vaLo--;
          vaVol += bins[vaLo].totalVolume;
        } else break;
      }
      return {
        bins,
        poc: bins[pocIdx]?.mid ?? lastScoped.c,
        vah: bins[vaHi]?.high ?? lastScoped.h,
        val: bins[vaLo]?.low ?? lastScoped.l,
        vaVol,
      };
    };

    for (const tr of validTrades) {
      while (cpIdx < checkpoints.length && tr.eventTimeMs > checkpoints[cpIdx].endTs) {
        if (totalVolume > 0) {
          const snap = summarizeMap();
          developingPocSeries.push({
            t: checkpoints[cpIdx].barTime,
            poc: snap.poc,
            vah: snap.vah,
            val: snap.val,
          });
        }
        cpIdx++;
      }

      const px = groupPriceToTick(tr.price, tickGroupSize);
      let entry = map.get(px);
      if (!entry) {
        entry = { totalVolume: 0, buyVolume: 0, sellVolume: 0 };
        map.set(px, entry);
      }
      entry.totalVolume += tr.qty;
      if (tr.aggressorSide === 'BUY') entry.buyVolume += tr.qty;
      else entry.sellVolume += tr.qty;
      totalVolume += tr.qty;
    }

    const finalSnap = summarizeMap();
    if (checkpoints.length > 0 && totalVolume > 0) {
      developingPocSeries.push({
        t: checkpoints[checkpoints.length - 1].barTime,
        poc: finalSnap.poc,
        vah: finalSnap.vah,
        val: finalSnap.val,
      });
    }

    const spansFullStart = (validTrades[0].eventTimeMs ?? Infinity) <= rangeStartMs + 60_000;
    return {
      bins: finalSnap.bins,
      poc: finalSnap.poc,
      vah: finalSnap.vah,
      val: finalSnap.val,
      totalVolume,
      valueAreaVolume: finalSnap.vaVol,
      distributionMethod: 'range-weighted', // legacy compatible field kept for base VolumeProfileResult consumers
      scope,
      method: 'trade-derived',
      isApproximate: false,
      tradeCount: validTrades.length,
      valueAreaPct: vaTargetRatio,
      tickGroupSize,
      developingPocSeries,
      quality: {
        exchange: baseQuality?.exchange || exchangeLabelForMarket(marketType),
        marketType,
        symbol: symbol.toUpperCase(),
        dataSource: baseQuality?.dataSource || 'binance-aggTrades',
        eventTimeMs: validTrades[validTrades.length - 1].eventTimeMs,
        receiptTimeMs: baseQuality?.receiptTimeMs ?? Date.now(),
        classification: baseQuality?.classification || 'mixed',
        aggregationMethod: `exact-aggTrades / tick(${tickGroupSize})`,
        completeness: spansFullStart ? 'complete' : 'partial',
        lastUpdateMs: baseQuality?.lastUpdateMs ?? Date.now(),
        connectionState: baseQuality?.connectionState || 'live-sync',
        isSynthetic: false,
        notes: [
          `Derived strictly from ${validTrades.length.toLocaleString()} normalized aggTrades (no OHLC interpolation).`,
          ...(spansFullStart ? [] : ['Trade buffer begins inside requested window; earlier bars omitted from trade VP.']),
        ],
      },
    };
  }

  // Branch B: Explicit Candle-Range-Weighted Approximation (never presented as trade-derived)
  const approx = calcVolumeProfile(scopedBars, 24, vaTargetRatio);
  if (!approx) return null;

  const developingPocSeries: Array<{ t: number; poc: number; vah: number; val: number }> = [];
  if (scope === 'developing') {
    const startDev = Math.max(4, scopedBars.length - 18);
    for (let i = startDev; i <= scopedBars.length; i++) {
      const sub = calcVolumeProfile(scopedBars.slice(0, i), 20, vaTargetRatio);
      if (sub) {
        developingPocSeries.push({
          t: scopedBars[i - 1].t,
          poc: sub.poc,
          vah: sub.vah,
          val: sub.val,
        });
      }
    }
  }

  return {
    ...approx,
    scope,
    method: 'candle-range-weighted',
    isApproximate: true,
    tradeCount: 0,
    valueAreaPct: vaTargetRatio,
    tickGroupSize,
    developingPocSeries,
    quality: {
      exchange: baseQuality?.exchange || exchangeLabelForMarket(marketType),
      marketType,
      symbol: symbol.toUpperCase(),
      dataSource: marketType === 'synthetic' ? 'synthetic-ohlcv' : 'candle-ohlcv-range-approx',
      eventTimeMs: lastScoped.t,
      receiptTimeMs: baseQuality?.receiptTimeMs ?? null,
      classification: marketType === 'synthetic' ? 'synthetic' : 'historical',
      aggregationMethod: 'candle-range-weighted-approx',
      completeness: 'partial',
      lastUpdateMs: baseQuality?.lastUpdateMs ?? lastScoped.t,
      connectionState: marketType === 'synthetic' ? 'synthetic' : baseQuality?.connectionState || 'incomplete',
      isSynthetic: marketType === 'synthetic',
      notes: [
        'APPROXIMATE: Insufficient trade-level aggTrade coverage in range; profile uses candle range-weighted distribution.',
      ],
    },
  };
}
