import type {
  Bar,
  FootprintBar,
  FootprintPriceLevel,
  FootprintSettings,
  MarketType,
  NormalizedTrade,
  OrderFlowDataQuality,
} from '../../types/mevo.ts';
import { exchangeLabelForMarket } from './trades.ts';

export const DEFAULT_FOOTPRINT_SETTINGS: FootprintSettings = {
  mode: 'bid-ask',
  tickMultiplier: 1,
  imbalanceRatio: 3,
  minVolumeFilter: 0,
  minLevelImbalanceVol: 0,
  stackedRunLength: 3,
  colorIntensity: 75,
  showText: true,
  showPoc: true,
  showValueArea: true,
  showImbalances: true,
  candleWidthPx: 84,
  candleSpacingPx: 10,
  valueAreaPct: 0.7,
  sessionFilter: 'all',
};

function countDecimals(num: number): number {
  if (!Number.isFinite(num) || num <= 0) return 2;
  if (num >= 1) return 2;
  const s = num.toExponential();
  const match = /e-(\d+)/i.exec(s);
  if (match) return Math.min(8, Number(match[1]));
  const str = String(num);
  const dot = str.indexOf('.');
  return dot >= 0 ? Math.min(8, str.length - dot - 1) : 2;
}

export function inferBaseTickSize(symbol: string, pricePrecision?: number, samplePrice?: number): number {
  if (typeof pricePrecision === 'number' && Number.isFinite(pricePrecision) && pricePrecision >= 0) {
    return Math.pow(10, -Math.min(8, Math.floor(pricePrecision)));
  }
  if (typeof samplePrice === 'number' && Number.isFinite(samplePrice) && samplePrice > 0) {
    if (samplePrice >= 10_000) return 1;
    if (samplePrice >= 500) return 0.1;
    if (samplePrice >= 20) return 0.01;
    if (samplePrice >= 1) return 0.001;
    return 0.0001;
  }
  const upper = symbol.toUpperCase();
  if (/BTC/.test(upper)) return 1;
  if (/ETH/.test(upper)) return 0.1;
  if (/XRP|DOGE|ADA|TRX/.test(upper)) return 0.0001;
  return 0.01;
}

/**
 * Computes an institutional cluster step size so high-precision instruments (e.g., BTC @ 0.01)
 * never explode into thousands of empty rows unless zoomed all the way down.
 */
export function resolveFootprintTickStep(
  bars: Bar[],
  baseTick: number,
  tickMultiplier: number
): number {
  const safeBase = Number.isFinite(baseTick) && baseTick > 0 ? baseTick : 0.01;
  const mult = Math.max(1, Number.isFinite(tickMultiplier) ? tickMultiplier : 1);
  let step = safeBase * mult;

  const recent = bars.slice(-24);
  if (!recent.length) return step;
  const avgRange =
    recent.reduce((s, b) => s + Math.max(0, b.h - b.l), 0) / Math.max(1, recent.length);
  if (avgRange <= 0) return step;

  // Keep cluster levels per bar readable (around ~10-28 buckets when auto-scaling)
  const targetBuckets = 16;
  const idealMinStep = (avgRange / targetBuckets) * (mult > 1 ? Math.sqrt(mult) * 0.5 + 0.5 : 1);
  if (step < idealMinStep / 2 && mult === 1) {
    // Snap idealMinStep to a clean 1 / 2 / 5 × 10^k multiple >= safeBase
    const exp = Math.floor(Math.log10(idealMinStep));
    const pow10 = Math.pow(10, exp);
    const frac = idealMinStep / pow10;
    const nice = frac <= 1.5 ? 1 : frac <= 3.5 ? 2 : frac <= 7 ? 5 : 10;
    step = Math.max(safeBase, nice * pow10);
  }
  const decimals = countDecimals(step);
  return Number(step.toFixed(decimals));
}

export function groupPriceToTick(price: number, tickStep: number): number {
  if (!Number.isFinite(price) || !Number.isFinite(tickStep) || tickStep <= 0) return price;
  const decimals = countDecimals(tickStep);
  const snapped = Math.round(price / tickStep) * tickStep;
  return Number(snapped.toFixed(decimals));
}

interface MutableLevelBucket {
  price: number;
  bidVol: number;
  askVol: number;
  quoteSum: number;
  tradeCount: number;
}

/**
 * Builds institutional trade-derived FootprintBars anchored strictly to real normalized trades
 * (`buyerIsMaker` => SELL aggressor vs BUY aggressor). Never fabricates bid/ask splits when trades are absent.
 */
export function aggregateFootprintBars(params: {
  bars: Bar[];
  trades: NormalizedTrade[];
  settings?: Partial<FootprintSettings>;
  stepMs: number;
  marketType: MarketType;
  symbol: string;
  pricePrecision?: number;
  baseQuality?: OrderFlowDataQuality;
}): FootprintBar[] {
  const { bars, trades, stepMs, marketType, symbol, pricePrecision, baseQuality } = params;
  if (!bars.length) return [];

  const cfg: FootprintSettings = {
    ...DEFAULT_FOOTPRINT_SETTINGS,
    ...(params.settings || {}),
  };

  const todayStartUtc = Math.floor(Date.now() / 86_400_000) * 86_400_000;
  const filteredBars =
    cfg.sessionFilter === 'utc-today' ? bars.filter((b) => b.t >= todayStartUtc) : bars;
  if (!filteredBars.length) return [];

  const baseTick = inferBaseTickSize(symbol, pricePrecision, filteredBars[filteredBars.length - 1]?.c);
  const tickStep = resolveFootprintTickStep(filteredBars, baseTick, cfg.tickMultiplier);

  // Filter & ensure chronological trades
  const sortedTrades = trades
    .filter((t) => Number.isFinite(t.eventTimeMs) && Number.isFinite(t.price) && t.qty > 0 && t.qty >= cfg.minVolumeFilter)
    .slice()
    .sort((a, b) => (a.eventTimeMs !== b.eventTimeMs ? a.eventTimeMs - b.eventTimeMs : a.id - b.id));

  const oldestTradeMs = sortedTrades[0]?.eventTimeMs ?? null;
  const newestTradeMs = sortedTrades[sortedTrades.length - 1]?.eventTimeMs ?? null;

  const out: FootprintBar[] = [];
  let tradeCursor = 0;

  for (let bIdx = 0; bIdx < filteredBars.length; bIdx++) {
    const bar = filteredBars[bIdx];
    const openTime = bar.openTime ?? bar.t;
    const nextBarOpen = filteredBars[bIdx + 1]?.openTime ?? filteredBars[bIdx + 1]?.t;
    const inferredClose =
      bar.closeTime && bar.closeTime > openTime
        ? bar.closeTime
        : nextBarOpen && nextBarOpen > openTime
          ? nextBarOpen - 1
          : openTime + Math.max(1000, stepMs) - 1;

    while (tradeCursor < sortedTrades.length && sortedTrades[tradeCursor].eventTimeMs < openTime) {
      tradeCursor++;
    }

    const levelMap = new Map<number, MutableLevelBucket>();
    let totalBidVol = 0;
    let totalAskVol = 0;
    let barTradeCount = 0;
    let firstBarTradeMs: number | null = null;
    let lastBarTradeMs: number | null = null;
    let hasSyntheticTrades = false;

    let scanIdx = tradeCursor;
    while (scanIdx < sortedTrades.length && sortedTrades[scanIdx].eventTimeMs <= inferredClose) {
      const tr = sortedTrades[scanIdx];
      scanIdx++;

      if (tr.isSynthetic) hasSyntheticTrades = true;
      const lvlPrice = groupPriceToTick(tr.price, tickStep);
      let bucket = levelMap.get(lvlPrice);
      if (!bucket) {
        bucket = { price: lvlPrice, bidVol: 0, askVol: 0, quoteSum: 0, tradeCount: 0 };
        levelMap.set(lvlPrice, bucket);
      }

      if (tr.aggressorSide === 'SELL') {
        bucket.bidVol += tr.qty;
        totalBidVol += tr.qty;
      } else {
        bucket.askVol += tr.qty;
        totalAskVol += tr.qty;
      }
      bucket.quoteSum += tr.price * tr.qty;
      bucket.tradeCount += 1;
      barTradeCount += 1;

      if (firstBarTradeMs == null) firstBarTradeMs = tr.eventTimeMs;
      lastBarTradeMs = tr.eventTimeMs;
    }

    // Advance cursor cleanly for monotonic progression
    tradeCursor = scanIdx;

    // Sort price levels ascending initially to evaluate diagonal imbalances cleanly
    const ascending = Array.from(levelMap.values()).sort((a, b) => a.price - b.price);
    const totalVol = totalBidVol + totalAskVol;
    const totalDelta = totalAskVol - totalBidVol;
    const deltaPct = totalVol > 0 ? (totalDelta / totalVol) * 100 : 0;

    // Determine honest coverage status for this candle
    let coverageStatus: FootprintBar['coverageStatus'] = 'unavailable';
    const notes: string[] = [];

    if (barTradeCount > 0 && oldestTradeMs != null && newestTradeMs != null) {
      const spansStart = oldestTradeMs <= openTime + Math.max(5_000, stepMs * 0.08);
      const isLiveConnected = baseQuality?.connectionState === 'live-sync';
      const spansEnd =
        bar.isClosed === false
          ? isLiveConnected || newestTradeMs >= openTime
          : newestTradeMs >= inferredClose - Math.max(5_000, stepMs * 0.08);

      const hasCoverageGap =
        Boolean(baseQuality?.notes.some((n) => n.includes('gap'))) ||
        !spansStart ||
        !spansEnd ||
        bar.v > 0 && totalVol > 0 && Math.abs(bar.v - totalVol) / Math.max(1e-9, bar.v) > 0.35 && cfg.minVolumeFilter === 0 && bar.isClosed !== false;

      coverageStatus = hasCoverageGap ? 'partial' : 'complete';
      if (!spansStart) {
        notes.push(`Trade capture begins inside bar at ${new Date(oldestTradeMs).toISOString().slice(11, 19)} UTC.`);
      }
      if (!spansEnd) {
        notes.push(`Trade capture ends before bar close.`);
      }
      if (cfg.minVolumeFilter > 0) {
        notes.push(`Min qty filter >= ${cfg.minVolumeFilter} active.`);
      }
    } else {
      notes.push(
        sortedTrades.length === 0
          ? 'No exchange aggTrades loaded for this candle yet.'
          : 'Candle falls outside loaded aggTrade time window.'
      );
    }

    if (!ascending.length) {
      out.push({
        openTime,
        closeTime: inferredClose,
        levels: [],
        totalBidVol: 0,
        totalAskVol: 0,
        totalVol: 0,
        totalDelta: 0,
        deltaPct: 0,
        pocPrice: null,
        vah: null,
        val: null,
        barImbalancePct: 0,
        tradeCount: 0,
        stackedBuyZones: 0,
        stackedSellZones: 0,
        coverageStatus: 'unavailable',
        quality: {
          exchange: baseQuality?.exchange || exchangeLabelForMarket(marketType),
          marketType,
          symbol: symbol.toUpperCase(),
          dataSource: baseQuality?.dataSource || 'binance-aggTrades',
          eventTimeMs: null,
          receiptTimeMs: baseQuality?.receiptTimeMs ?? null,
          classification: hasSyntheticTrades ? 'synthetic' : 'unavailable',
          aggregationMethod: `tick-group(${tickStep})`,
          completeness: 'unavailable',
          lastUpdateMs: baseQuality?.lastUpdateMs ?? null,
          connectionState: baseQuality?.connectionState || 'incomplete',
          isSynthetic: marketType === 'synthetic' || hasSyntheticTrades,
          notes,
        },
      });
      continue;
    }

    // Build levels array + POC
    const barMid = (bar.h + bar.l) / 2;
    let pocIdx = 0;
    for (let i = 1; i < ascending.length; i++) {
      const curVol = ascending[i].bidVol + ascending[i].askVol;
      const bestVol = ascending[pocIdx].bidVol + ascending[pocIdx].askVol;
      if (
        curVol > bestVol ||
        (curVol === bestVol &&
          Math.abs(ascending[i].price - barMid) < Math.abs(ascending[pocIdx].price - barMid))
      ) {
        pocIdx = i;
      }
    }

    // Expand Value Area around POC cleanly
    const targetVaVol = totalVol * Math.max(0.5, Math.min(0.95, cfg.valueAreaPct));
    let vaLoIdx = pocIdx;
    let vaHiIdx = pocIdx;
    let vaVolAcc = ascending[pocIdx].bidVol + ascending[pocIdx].askVol;
    while (vaVolAcc < targetVaVol && (vaLoIdx > 0 || vaHiIdx < ascending.length - 1)) {
      const lowerVol =
        vaLoIdx > 0 ? ascending[vaLoIdx - 1].bidVol + ascending[vaLoIdx - 1].askVol : -1;
      const upperVol =
        vaHiIdx < ascending.length - 1
          ? ascending[vaHiIdx + 1].bidVol + ascending[vaHiIdx + 1].askVol
          : -1;
      if (upperVol >= lowerVol && vaHiIdx < ascending.length - 1) {
        vaHiIdx++;
        vaVolAcc += upperVol;
      } else if (vaLoIdx > 0) {
        vaLoIdx--;
        vaVolAcc += lowerVol;
      } else {
        break;
      }
    }

    const levelByPrice = new Map<number, MutableLevelBucket>();
    for (const b of ascending) levelByPrice.set(b.price, b);

    const levelsAsc: FootprintPriceLevel[] = ascending.map((b, i) => {
      const lvlTotal = b.bidVol + b.askVol;
      const lvlDelta = b.askVol - b.bidVol;
      const belowPrice = groupPriceToTick(b.price - tickStep, tickStep);
      const abovePrice = groupPriceToTick(b.price + tickStep, tickStep);
      const belowBucket = levelByPrice.get(belowPrice);
      const aboveBucket = levelByPrice.get(abovePrice);

      const bidBelow = belowBucket?.bidVol ?? 0;
      const askAbove = aboveBucket?.askVol ?? 0;

      const imbBuy =
        cfg.showImbalances &&
        b.askVol > 0 &&
        b.askVol >= cfg.minLevelImbalanceVol &&
        ((bidBelow > 0 && b.askVol >= bidBelow * cfg.imbalanceRatio) ||
          (bidBelow === 0 && cfg.minLevelImbalanceVol > 0 && b.askVol >= cfg.minLevelImbalanceVol));

      const imbSell =
        cfg.showImbalances &&
        b.bidVol > 0 &&
        b.bidVol >= cfg.minLevelImbalanceVol &&
        ((askAbove > 0 && b.bidVol >= askAbove * cfg.imbalanceRatio) ||
          (askAbove === 0 && cfg.minLevelImbalanceVol > 0 && b.bidVol >= cfg.minLevelImbalanceVol));

      return {
        price: b.price,
        bidVol: b.bidVol,
        askVol: b.askVol,
        totalVol: lvlTotal,
        delta: lvlDelta,
        deltaPct: lvlTotal > 0 ? (lvlDelta / lvlTotal) * 100 : 0,
        vwap: lvlTotal > 0 ? b.quoteSum / lvlTotal : b.price,
        tradeCount: b.tradeCount,
        imbBuy,
        imbSell,
        stackedBuy: false,
        stackedSell: false,
        isPoc: i === pocIdx,
        inValueArea: i >= vaLoIdx && i <= vaHiIdx,
      };
    });

    // Identify Stacked Imbalances (contiguous tick steps >= cfg.stackedRunLength)
    const minRun = Math.max(2, cfg.stackedRunLength);
    let stackedBuyZones = 0;
    let stackedSellZones = 0;

    let runBuyStart = -1;
    for (let i = 0; i <= levelsAsc.length; i++) {
      const isContigBuy =
        i < levelsAsc.length &&
        levelsAsc[i].imbBuy &&
        (runBuyStart === -1 ||
          Math.abs(levelsAsc[i].price - levelsAsc[i - 1].price - tickStep) <= tickStep * 0.25);

      if (isContigBuy) {
        if (runBuyStart === -1) runBuyStart = i;
      } else {
        if (runBuyStart !== -1 && i - runBuyStart >= minRun) {
          stackedBuyZones++;
          for (let k = runBuyStart; k < i; k++) levelsAsc[k].stackedBuy = true;
        }
        runBuyStart = i < levelsAsc.length && levelsAsc[i].imbBuy ? i : -1;
      }
    }

    let runSellStart = -1;
    for (let i = 0; i <= levelsAsc.length; i++) {
      const isContigSell =
        i < levelsAsc.length &&
        levelsAsc[i].imbSell &&
        (runSellStart === -1 ||
          Math.abs(levelsAsc[i].price - levelsAsc[i - 1].price - tickStep) <= tickStep * 0.25);

      if (isContigSell) {
        if (runSellStart === -1) runSellStart = i;
      } else {
        if (runSellStart !== -1 && i - runSellStart >= minRun) {
          stackedSellZones++;
          for (let k = runSellStart; k < i; k++) levelsAsc[k].stackedSell = true;
        }
        runSellStart = i < levelsAsc.length && levelsAsc[i].imbSell ? i : -1;
      }
    }

    const imbalancedLevels = levelsAsc.filter((l) => l.imbBuy || l.imbSell).length;
    const barImbalancePct = levelsAsc.length > 0 ? (imbalancedLevels / levelsAsc.length) * 100 : 0;

    // Reverse to price-descending for standard top-to-bottom ladder presentation
    const levelsDesc = levelsAsc.slice().reverse();

    out.push({
      openTime,
      closeTime: inferredClose,
      levels: levelsDesc,
      totalBidVol,
      totalAskVol,
      totalVol,
      totalDelta,
      deltaPct,
      pocPrice: levelsAsc[pocIdx]?.price ?? null,
      vah: levelsAsc[vaHiIdx]?.price ?? null,
      val: levelsAsc[vaLoIdx]?.price ?? null,
      barImbalancePct,
      tradeCount: barTradeCount,
      stackedBuyZones,
      stackedSellZones,
      coverageStatus,
      quality: {
        exchange: baseQuality?.exchange || exchangeLabelForMarket(marketType),
        marketType,
        symbol: symbol.toUpperCase(),
        dataSource: baseQuality?.dataSource || 'binance-aggTrades',
        eventTimeMs: lastBarTradeMs,
        receiptTimeMs: baseQuality?.receiptTimeMs ?? null,
        classification: hasSyntheticTrades
          ? 'synthetic'
          : bar.isClosed === false && baseQuality?.connectionState === 'live-sync'
            ? 'mixed'
            : 'historical',
        aggregationMethod: `buyerIsMaker-aggTrade / tick-group(${tickStep})`,
        completeness: coverageStatus === 'complete' ? 'complete' : 'partial',
        lastUpdateMs: baseQuality?.lastUpdateMs ?? lastBarTradeMs,
        connectionState: baseQuality?.connectionState || (coverageStatus === 'complete' ? 'historical' : 'incomplete'),
        isSynthetic: marketType === 'synthetic' || hasSyntheticTrades,
        notes,
      },
    });
  }

  return out;
}
