import type {
  Bar,
  CvdConfig,
  CvdPoint,
  DeltaDivergenceObs,
  FootprintBar,
  MarketType,
  NormalizedTrade,
  OrderFlowAnalyticsSummary,
  OrderFlowDataQuality,
  OrderFlowSignalItem,
  OrderFlowSignalsReport,
} from '../../types/mevo';
import { exchangeLabelForMarket } from './trades';

export const DEFAULT_CVD_CONFIG: CvdConfig = {
  resetMode: 'daily-utc',
  customResetHourUtc: 0,
  maPeriod: 14,
  anomalyZThreshold: 2.2,
};

function getSessionBucketKey(ts: number, mode: CvdConfig['resetMode'], customResetHourUtc: number): number {
  if (mode === 'none') return 0;
  if (mode === 'daily-utc') {
    return Math.floor(ts / 86_400_000);
  }
  if (mode === 'custom-session') {
    const shiftMs = Math.max(0, Math.min(23, Math.floor(customResetHourUtc))) * 3_600_000;
    return Math.floor((ts - shiftMs) / 86_400_000);
  }
  // exchange-session: transitions at 00:00 (Asia), 08:00 (London), 13:00 (New York) UTC
  const day = Math.floor(ts / 86_400_000);
  const utcHour = new Date(ts).getUTCHours();
  const sub = utcHour >= 13 ? 2 : utcHour >= 8 ? 1 : 0;
  return day * 10 + sub;
}

function findBarTradeDelta(
  sortedTrades: NormalizedTrade[],
  startIdxHint: number,
  openTime: number,
  closeTime: number
): { nextHint: number; count: number; buyVol: number; sellVol: number } {
  let idx = startIdxHint;
  while (idx < sortedTrades.length && sortedTrades[idx].eventTimeMs < openTime) {
    idx++;
  }
  let scan = idx;
  let count = 0;
  let buyVol = 0;
  let sellVol = 0;
  while (scan < sortedTrades.length && sortedTrades[scan].eventTimeMs <= closeTime) {
    const tr = sortedTrades[scan];
    if (tr.aggressorSide === 'BUY') buyVol += tr.qty;
    else sellVol += tr.qty;
    count++;
    scan++;
  }
  return { nextHint: scan, count, buyVol, sellVol };
}

/**
 * Computes institutional bar delta, Cumulative Volume Delta (CVD) across reset modes,
 * rolling z-score anomalies, delta momentum, and transparent divergence observations.
 * Never fabricates exchange delta when provenance is missing/invalid/mixed.
 */
export function computeOrderFlowAnalytics(params: {
  bars: Bar[];
  trades?: NormalizedTrade[];
  config?: Partial<CvdConfig>;
  stepMs: number;
  marketType: MarketType;
  symbol: string;
  baseQuality?: OrderFlowDataQuality;
}): OrderFlowAnalyticsSummary {
  const { bars, trades = [], stepMs, marketType, symbol, baseQuality } = params;
  const cfg: CvdConfig = {
    ...DEFAULT_CVD_CONFIG,
    ...(params.config || {}),
  };

  if (!bars.length) {
    return {
      points: [],
      latestBarDelta: null,
      latestDeltaPct: null,
      cumulativeCvd: null,
      sessionCvd: null,
      dailyCvd: null,
      buyVolumeTotal: 0,
      sellVolumeTotal: 0,
      buySharePct: null,
      divergences: [],
      anomalyIndices: [],
      quality: {
        exchange: exchangeLabelForMarket(marketType),
        marketType,
        symbol: symbol.toUpperCase(),
        dataSource: 'none',
        eventTimeMs: null,
        receiptTimeMs: baseQuality?.receiptTimeMs ?? null,
        classification: marketType === 'synthetic' ? 'synthetic' : 'unavailable',
        aggregationMethod: `cvd-reset(${cfg.resetMode})`,
        completeness: 'unavailable',
        lastUpdateMs: baseQuality?.lastUpdateMs ?? null,
        connectionState: baseQuality?.connectionState || 'incomplete',
        isSynthetic: marketType === 'synthetic',
        notes: ['No bars available for Delta & CVD computation.'],
      },
    };
  }

  const sortedTrades = trades
    .filter((t) => !t.isSynthetic || marketType === 'synthetic')
    .slice()
    .sort((a, b) => (a.eventTimeMs !== b.eventTimeMs ? a.eventTimeMs - b.eventTimeMs : a.id - b.id));

  const oldestTradeMs = sortedTrades[0]?.eventTimeMs ?? null;
  const newestTradeMs = sortedTrades[sortedTrades.length - 1]?.eventTimeMs ?? null;

  let tradeHint = 0;
  let runningCvd = 0;
  let prevBucketKey: number | null = null;
  let verifiedCount = 0;
  let tradeDerivedCount = 0;
  let klineTakerCount = 0;
  let unverifiedCount = 0;
  let buyVolumeTotal = 0;
  let sellVolumeTotal = 0;
  let hasSynthetic = marketType === 'synthetic';
  const distinctVolClasses = new Set<string>();

  const points: CvdPoint[] = [];
  const anomalyIndices: number[] = [];

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (b.volumeClass) distinctVolClasses.add(b.volumeClass);
    if (b.deltaProvenance === 'SYNTHETIC' || b.volumeClass === 'SYNTHETIC_DEMO') {
      hasSynthetic = true;
    }

    const openTime = b.openTime ?? b.t;
    const nextOpen = bars[i + 1]?.openTime ?? bars[i + 1]?.t;
    const closeTime =
      b.closeTime && b.closeTime > openTime
        ? b.closeTime
        : nextOpen && nextOpen > openTime
          ? nextOpen - 1
          : openTime + Math.max(1000, stepMs) - 1;

    const bucketKey = getSessionBucketKey(openTime, cfg.resetMode, cfg.customResetHourUtc);
    const sessionBoundary = prevBucketKey !== null && bucketKey !== prevBucketKey;
    if (sessionBoundary) {
      runningCvd = 0;
    }
    prevBucketKey = bucketKey;

    const trMatch = sortedTrades.length
      ? findBarTradeDelta(sortedTrades, tradeHint, openTime, closeTime)
      : { nextHint: tradeHint, count: 0, buyVol: 0, sellVol: 0 };
    tradeHint = trMatch.nextHint;

    const tradeWindowCoversBar =
      oldestTradeMs != null &&
      newestTradeMs != null &&
      trMatch.count > 0 &&
      oldestTradeMs <= openTime + Math.max(5_000, stepMs * 0.1) &&
      (b.isClosed === false || newestTradeMs >= closeTime - Math.max(5_000, stepMs * 0.1));

    let buyVol = 0;
    let sellVol = 0;
    let barDelta = 0;
    let totalVol = Number.isFinite(b.v) ? b.v : 0;
    let hasVerifiedDelta = false;

    if (tradeWindowCoversBar && marketType !== 'synthetic') {
      buyVol = trMatch.buyVol;
      sellVol = trMatch.sellVol;
      barDelta = buyVol - sellVol;
      totalVol = buyVol + sellVol;
      hasVerifiedDelta = true;
      tradeDerivedCount++;
    } else if (
      b.hasVerifiedTakerDelta === true &&
      b.deltaProvenance !== 'INVALID_VOLUME_RELATION' &&
      b.deltaProvenance !== 'SYNTHETIC' &&
      b.deltaProvenance !== 'ESTIMATED' &&
      Number.isFinite(b.buyVol) &&
      Number.isFinite(b.sellVol) &&
      Number.isFinite(b.delta)
    ) {
      buyVol = b.buyVol;
      sellVol = b.sellVol;
      barDelta = b.delta;
      totalVol = Math.max(0, b.v || buyVol + sellVol);
      hasVerifiedDelta = true;
      klineTakerCount++;
    } else if (marketType === 'synthetic' && b.volumeClass === 'SYNTHETIC_DEMO') {
      buyVol = b.buyVol;
      sellVol = b.sellVol;
      barDelta = b.delta;
      totalVol = Math.max(0, b.v || buyVol + sellVol);
      hasVerifiedDelta = true;
    } else {
      unverifiedCount++;
    }

    // Refuse silent mixing of COIN-M contract units with Spot/USDM base units in cumulative sums
    const mixedUnits = distinctVolClasses.size > 1 && !(distinctVolClasses.size === 2 && distinctVolClasses.has('ACTUAL_EXCHANGE_BASE') && distinctVolClasses.has('IMPORTED_FILE'));

    if (hasVerifiedDelta && !mixedUnits) {
      verifiedCount++;
      runningCvd += barDelta;
      buyVolumeTotal += buyVol;
      sellVolumeTotal += sellVol;
    }

    const deltaPct = totalVol > 0 && hasVerifiedDelta ? (barDelta / totalVol) * 100 : 0;

    // Rolling MA & Z-scores over last zLookback verified bars
    const zLookback = Math.max(6, Math.min(200, Math.round(cfg.zLookback ?? 24)));
    const zStart = Math.max(0, points.length - zLookback);
    const windowDeltas: number[] = [];
    const windowVols: number[] = [];
    for (let k = zStart; k < points.length; k++) {
      if (points[k].hasVerifiedDelta) {
        windowDeltas.push(points[k].barDelta);
        windowVols.push(points[k].totalVol);
      }
    }

    let deltaZScore: number | null = null;
    let volumeZScore: number | null = null;
    if (hasVerifiedDelta && windowDeltas.length >= 6) {
      const meanD = windowDeltas.reduce((s, x) => s + x, 0) / windowDeltas.length;
      const varD = windowDeltas.reduce((s, x) => s + (x - meanD) ** 2, 0) / windowDeltas.length;
      const stdD = Math.sqrt(varD);
      if (stdD > 1e-12) deltaZScore = (barDelta - meanD) / stdD;

      const meanV = windowVols.reduce((s, x) => s + x, 0) / windowVols.length;
      const varV = windowVols.reduce((s, x) => s + (x - meanV) ** 2, 0) / windowVols.length;
      const stdV = Math.sqrt(varV);
      if (stdV > 1e-12) volumeZScore = (totalVol - meanV) / stdV;
    }

    const isAnomaly =
      hasVerifiedDelta &&
      ((deltaZScore != null && Math.abs(deltaZScore) >= cfg.anomalyZThreshold) ||
        (volumeZScore != null && volumeZScore >= cfg.anomalyZThreshold));
    if (isAnomaly) anomalyIndices.push(i);

    const maWin = Math.max(2, cfg.maPeriod);
    let cvdMa: number | null = null;
    if (hasVerifiedDelta && !mixedUnits) {
      let sumCvd = runningCvd;
      let maCnt = 1;
      for (let k = points.length - 1; k >= Math.max(0, points.length - maWin + 1); k--) {
        if (points[k].hasVerifiedDelta) {
          sumCvd += points[k].cvd;
          maCnt++;
        }
      }
      if (maCnt >= Math.min(3, maWin)) cvdMa = sumCvd / maCnt;
    }

    const prevPt = points[points.length - 1];
    const prev2Pt = points[points.length - 3];
    const deltaMomentum =
      hasVerifiedDelta && prevPt?.hasVerifiedDelta
        ? prev2Pt?.hasVerifiedDelta
          ? (runningCvd - prev2Pt.cvd) / 3
          : barDelta - prevPt.barDelta
        : 0;

    points.push({
      t: openTime,
      barDelta: hasVerifiedDelta ? barDelta : 0,
      deltaPct,
      cvd: runningCvd,
      cvdMa,
      deltaMomentum,
      buyVol,
      sellVol,
      totalVol,
      deltaZScore,
      volumeZScore,
      isAnomaly,
      sessionBoundary,
      hasVerifiedDelta: hasVerifiedDelta && !mixedUnits,
    });
  }

  // Compute today UTC CVD & active exchange session CVD strictly from verified points
  const nowDayStart = Math.floor((bars[bars.length - 1].t || Date.now()) / 86_400_000) * 86_400_000;
  const activeExBucket = getSessionBucketKey(bars[bars.length - 1].t, 'exchange-session', 0);

  let dailyCvdSum = 0;
  let dailyVerified = 0;
  let sessionCvdSum = 0;
  let sessionVerified = 0;

  for (const pt of points) {
    if (!pt.hasVerifiedDelta) continue;
    if (pt.t >= nowDayStart) {
      dailyCvdSum += pt.barDelta;
      dailyVerified++;
    }
    if (getSessionBucketKey(pt.t, 'exchange-session', 0) === activeExBucket) {
      sessionCvdSum += pt.barDelta;
      sessionVerified++;
    }
  }

  // Detect transparent heuristic divergences on trailing bars
  const divergences: DeltaDivergenceObs[] = [];
  if (points.length >= 16 && verifiedCount >= 12) {
    const startScan = Math.max(0, points.length - 60);
    const half = Math.floor((points.length - startScan) / 2);
    if (half >= 5) {
      let idx1Hi = startScan;
      let idx1Lo = startScan;
      let idx2Hi = startScan + half;
      let idx2Lo = startScan + half;

      for (let i = startScan; i < startScan + half; i++) {
        if (bars[i].h > bars[idx1Hi].h) idx1Hi = i;
        if (bars[i].l < bars[idx1Lo].l) idx1Lo = i;
      }
      for (let i = startScan + half; i < points.length; i++) {
        if (bars[i].h > bars[idx2Hi].h) idx2Hi = i;
        if (bars[i].l < bars[idx2Lo].l) idx2Lo = i;
      }

      if (
        points[idx1Hi].hasVerifiedDelta &&
        points[idx2Hi].hasVerifiedDelta &&
        bars[idx2Hi].h > bars[idx1Hi].h * 1.0005 &&
        points[idx2Hi].cvd < points[idx1Hi].cvd
      ) {
        const pxChg = ((bars[idx2Hi].h - bars[idx1Hi].h) / (bars[idx1Hi].h || 1)) * 100;
        const cvdChg = points[idx2Hi].cvd - points[idx1Hi].cvd;
        divergences.push({
          startIndex: idx1Hi,
          endIndex: idx2Hi,
          startTimeMs: bars[idx1Hi].t,
          endTimeMs: bars[idx2Hi].t,
          kind: 'BEARISH_DIVERGENCE',
          observation: `Price made higher high (+${pxChg.toFixed(2)}%) while CVD made lower high (${cvdChg.toFixed(1)}).`,
          heuristicNote: 'Heuristic observation: negative delta divergence can fade in strong spot trends; not a reversal guarantee.',
          priceDeltaPct: pxChg,
          cvdChange: cvdChg,
        });
      }

      if (
        points[idx1Lo].hasVerifiedDelta &&
        points[idx2Lo].hasVerifiedDelta &&
        bars[idx2Lo].l < bars[idx1Lo].l * 0.9995 &&
        points[idx2Lo].cvd > points[idx1Lo].cvd
      ) {
        const pxChg = ((bars[idx2Lo].l - bars[idx1Lo].l) / (bars[idx1Lo].l || 1)) * 100;
        const cvdChg = points[idx2Lo].cvd - points[idx1Lo].cvd;
        divergences.push({
          startIndex: idx1Lo,
          endIndex: idx2Lo,
          startTimeMs: bars[idx1Lo].t,
          endTimeMs: bars[idx2Lo].t,
          kind: 'BULLISH_DIVERGENCE',
          observation: `Price made lower low (${pxChg.toFixed(2)}%) while CVD made higher low (+${cvdChg.toFixed(1)}).`,
          heuristicNote: 'Heuristic observation: bullish delta divergence shows slowing sell aggression or limit absorption; requires confirmation.',
          priceDeltaPct: pxChg,
          cvdChange: cvdChg,
        });
      }
    }
  }

  const lastPt = points[points.length - 1];
  const totBuySell = buyVolumeTotal + sellVolumeTotal;
  const buySharePct = totBuySell > 0 ? (buyVolumeTotal / totBuySell) * 100 : null;
  const mixedUnitsErr = distinctVolClasses.size > 1 && !(distinctVolClasses.size === 2 && distinctVolClasses.has('ACTUAL_EXCHANGE_BASE') && distinctVolClasses.has('IMPORTED_FILE'));

  const notes: string[] = [];
  if (mixedUnitsErr) {
    notes.push('Mixed volume classes detected across series; cumulative delta suspended for consistency.');
  }
  if (tradeDerivedCount > 0) {
    notes.push(`${tradeDerivedCount} bar(s) verified via aggTrades + ${klineTakerCount} bar(s) via kline taker volume.`);
  } else if (klineTakerCount > 0) {
    notes.push(`Derived from ${klineTakerCount} exchange klines with verified taker-buy columns.`);
  }
  if (unverifiedCount > 0) {
    notes.push(`${unverifiedCount} bar(s) lack verified taker delta and are excluded from totals.`);
  }

  const dataSource =
    hasSynthetic
      ? 'synthetic-demo'
      : tradeDerivedCount > 0 && klineTakerCount > 0
        ? 'aggTrades + exchange-kline-taker'
        : tradeDerivedCount > 0
          ? 'binance-aggTrades'
          : klineTakerCount > 0
            ? 'binance-kline-taker'
            : 'unverified-ohlcv';

  const completeness: OrderFlowDataQuality['completeness'] =
    mixedUnitsErr || verifiedCount === 0
      ? 'unavailable'
      : unverifiedCount === 0
        ? 'complete'
        : 'partial';

  return {
    points,
    latestBarDelta: lastPt?.hasVerifiedDelta ? lastPt.barDelta : null,
    latestDeltaPct: lastPt?.hasVerifiedDelta ? lastPt.deltaPct : null,
    cumulativeCvd: verifiedCount > 0 && !mixedUnitsErr ? runningCvd : null,
    sessionCvd: sessionVerified > 0 && !mixedUnitsErr ? sessionCvdSum : null,
    dailyCvd: dailyVerified > 0 && !mixedUnitsErr ? dailyCvdSum : null,
    buyVolumeTotal,
    sellVolumeTotal,
    buySharePct,
    divergences,
    anomalyIndices,
    quality: {
      exchange: baseQuality?.exchange || exchangeLabelForMarket(marketType),
      marketType,
      symbol: symbol.toUpperCase(),
      dataSource,
      eventTimeMs: bars[bars.length - 1]?.t ?? null,
      receiptTimeMs: baseQuality?.receiptTimeMs ?? null,
      classification: hasSynthetic
        ? 'synthetic'
        : baseQuality?.classification || (verifiedCount > 0 ? 'mixed' : 'unavailable'),
      aggregationMethod: `cvd-reset(${cfg.resetMode})`,
      completeness,
      lastUpdateMs: baseQuality?.lastUpdateMs ?? Date.now(),
      connectionState: baseQuality?.connectionState || (hasSynthetic ? 'synthetic' : verifiedCount > 0 ? 'historical' : 'incomplete'),
      isSynthetic: hasSynthetic,
      notes,
    },
  };
}

/**
 * Generates transparent, evidence-backed Order-Flow signals (Observations & Heuristic Signals).
 * Strict policy: never emit signals from missing, unverified, or fabricated bid/ask data.
 */
export function analyzeOrderFlowSignals(params: {
  bars: Bar[];
  footprintBars: FootprintBar[];
  cvdSummary: OrderFlowAnalyticsSummary;
}): OrderFlowSignalsReport {
  const { bars, footprintBars, cvdSummary } = params;
  const quality = cvdSummary.quality;

  if (!bars.length || quality.completeness === 'unavailable') {
    return {
      signals: [],
      quality,
      unavailableReason:
        'Order-flow signal detection requires verified taker-buy kline volume or normalized aggTrade data.',
    };
  }

  const signals: OrderFlowSignalItem[] = [];
  const barIdxByOpen = new Map<number, number>();
  bars.forEach((b, idx) => { barIdxByOpen.set(b.openTime ?? b.t, idx); });

  // 1. Imbalances, Stacked Imbalances, Absorption, Exhaustion, Acceptance / Rejection on trailing Footprint bars
  const recentFp = footprintBars.slice(-12);
  for (const fp of recentFp) {
    if (fp.coverageStatus === 'unavailable' || !fp.levels.length) continue;
    const bIdx = barIdxByOpen.get(fp.openTime) ?? -1;
    const bar = bIdx >= 0 ? bars[bIdx] : undefined;
    const cvdPt = bIdx >= 0 ? cvdSummary.points[bIdx] : undefined;

    if (fp.stackedBuyZones > 0) {
      const topBuy = fp.levels.find((l) => l.stackedBuy);
      signals.push({
        id: `stack_buy_${fp.openTime}`,
        kind: 'STACKED_BUY_IMBALANCE',
        direction: 'BULLISH',
        label: `Stacked Buy Imbalance (${fp.stackedBuyZones} zone${fp.stackedBuyZones > 1 ? 's' : ''})`,
        classification: 'OBSERVATION',
        timestampMs: fp.openTime,
        price: topBuy?.price ?? fp.pocPrice ?? bar?.c ?? 0,
        barIndex: bIdx,
        strength: Math.min(100, 60 + fp.stackedBuyZones * 15),
        ruleSummary: 'Contiguous ask-aggressor prints exceeded diagonal bid levels by threshold multiplier.',
        evidence: {
          zones: fp.stackedBuyZones,
          barDelta: Number(fp.totalDelta.toFixed(2)),
          deltaPct: `${fp.deltaPct.toFixed(1)}%`,
          coverage: fp.coverageStatus,
        },
      });
    }

    if (fp.stackedSellZones > 0) {
      const topSell = fp.levels.find((l) => l.stackedSell);
      signals.push({
        id: `stack_sell_${fp.openTime}`,
        kind: 'STACKED_SELL_IMBALANCE',
        direction: 'BEARISH',
        label: `Stacked Sell Imbalance (${fp.stackedSellZones} zone${fp.stackedSellZones > 1 ? 's' : ''})`,
        classification: 'OBSERVATION',
        timestampMs: fp.openTime,
        price: topSell?.price ?? fp.pocPrice ?? bar?.c ?? 0,
        barIndex: bIdx,
        strength: Math.min(100, 60 + fp.stackedSellZones * 15),
        ruleSummary: 'Contiguous bid-aggressor selling exceeded diagonal ask levels by threshold multiplier.',
        evidence: {
          zones: fp.stackedSellZones,
          barDelta: Number(fp.totalDelta.toFixed(2)),
          deltaPct: `${fp.deltaPct.toFixed(1)}%`,
          coverage: fp.coverageStatus,
        },
      });
    }

    if (bar) {
      const range = Math.max(1e-9, bar.h - bar.l);
      const body = Math.abs(bar.c - bar.o);
      const bodyRatio = body / range;
      const closePos = (bar.c - bar.l) / range;
      const volZ = cvdPt?.volumeZScore ?? 0;

      // Potential Absorption Heuristic: High volume/aggressive delta without commensurate price displacement or opposing close
      if (volZ >= 1.4 && Math.abs(fp.deltaPct) >= 12 && (bodyRatio < 0.32 || (fp.totalDelta < 0 && closePos > 0.6) || (fp.totalDelta > 0 && closePos < 0.4))) {
        const bullAbs = fp.totalDelta < 0 && closePos >= 0.45;
        signals.push({
          id: `absorb_${fp.openTime}`,
          kind: 'POTENTIAL_ABSORPTION',
          direction: bullAbs ? 'BULLISH' : 'BEARISH',
          label: `Potential ${bullAbs ? 'Bid' : 'Ask'} Absorption (Heuristic)`,
          classification: 'POTENTIAL_SIGNAL_HEURISTIC',
          timestampMs: fp.openTime,
          price: fp.pocPrice ?? bar.c,
          barIndex: bIdx,
          strength: Math.min(95, Math.round(55 + volZ * 12)),
          ruleSummary:
            'High aggressive delta & elevated volume failed to displace price in delta direction, suggesting possible passive limit absorption.',
          evidence: {
            volZScore: volZ.toFixed(2),
            delta: Number(fp.totalDelta.toFixed(2)),
            bodyToRange: `${(bodyRatio * 100).toFixed(0)}%`,
            closePos: `${(closePos * 100).toFixed(0)}%`,
          },
        });
      }

      // Value Acceptance vs Price Rejection at Footprint Value Area
      if (fp.vah != null && fp.val != null && fp.pocPrice != null) {
        const upperWick = (bar.h - Math.max(bar.o, bar.c)) / range;
        const lowerWick = (Math.min(bar.o, bar.c) - bar.l) / range;
        if (bar.h > fp.vah && bar.c <= fp.vah && upperWick >= 0.45) {
          signals.push({
            id: `rej_up_${fp.openTime}`,
            kind: 'PRICE_REJECTION',
            direction: 'BEARISH',
            label: 'Upper Value Area Rejection',
            classification: 'POTENTIAL_SIGNAL_HEURISTIC',
            timestampMs: fp.openTime,
            price: bar.h,
            barIndex: bIdx,
            strength: Math.round(50 + upperWick * 40),
            ruleSummary: 'Wick excursion above Footprint VAH failed to hold close above Value Area High.',
            evidence: { vah: fp.vah, poc: fp.pocPrice, upperWickPct: `${(upperWick * 100).toFixed(0)}%` },
          });
        } else if (bar.l < fp.val && bar.c >= fp.val && lowerWick >= 0.45) {
          signals.push({
            id: `rej_dn_${fp.openTime}`,
            kind: 'PRICE_REJECTION',
            direction: 'BULLISH',
            label: 'Lower Value Area Rejection',
            classification: 'POTENTIAL_SIGNAL_HEURISTIC',
            timestampMs: fp.openTime,
            price: bar.l,
            barIndex: bIdx,
            strength: Math.round(50 + lowerWick * 40),
            ruleSummary: 'Wick excursion below Footprint VAL rotated back inside Value Area by close.',
            evidence: { val: fp.val, poc: fp.pocPrice, lowerWickPct: `${(lowerWick * 100).toFixed(0)}%` },
          });
        }
      }
    }
  }

  // 2. Unusual Volume & Potential Exhaustion across verified CVD points
  const tailStart = Math.max(2, cvdSummary.points.length - 12);
  for (let i = tailStart; i < cvdSummary.points.length; i++) {
    const pt = cvdSummary.points[i];
    const bar = bars[i];
    if (!pt.hasVerifiedDelta || !bar) continue;

    if (pt.isAnomaly) {
      signals.push({
        id: `anom_${pt.t}`,
        kind: 'UNUSUAL_VOLUME',
        direction: pt.barDelta >= 0 ? 'BULLISH' : 'BEARISH',
        label: `Unusual Order Flow Spike (Z=${(pt.deltaZScore ?? pt.volumeZScore ?? 0).toFixed(1)})`,
        classification: 'OBSERVATION',
        timestampMs: pt.t,
        price: bar.c,
        barIndex: i,
        strength: Math.min(100, Math.round(55 + Math.abs(pt.deltaZScore ?? pt.volumeZScore ?? 0) * 10)),
        ruleSummary: 'Bar volume or net delta exceeded rolling 24-bar baseline Z-score threshold.',
        evidence: {
          deltaZ: pt.deltaZScore != null ? pt.deltaZScore.toFixed(2) : 'N/A',
          volumeZ: pt.volumeZScore != null ? pt.volumeZScore.toFixed(2) : 'N/A',
          barDelta: Number(pt.barDelta.toFixed(2)),
        },
      });
    }

    // Potential Exhaustion Heuristic: prior climax candle followed by waning delta momentum & stall
    const prev = cvdSummary.points[i - 1];
    const prevBar = bars[i - 1];
    if (
      prev?.hasVerifiedDelta &&
      prevBar &&
      (prev.volumeZScore ?? 0) >= 1.6 &&
      Math.sign(prev.barDelta) !== 0 &&
      Math.abs(pt.barDelta) < Math.abs(prev.barDelta) * 0.4 &&
      (pt.barDelta === 0 || Math.sign(pt.barDelta) !== Math.sign(prev.barDelta))
    ) {
      signals.push({
        id: `exh_${pt.t}`,
        kind: 'POTENTIAL_EXHAUSTION',
        direction: prev.barDelta > 0 ? 'BEARISH' : 'BULLISH',
        label: `Potential ${prev.barDelta > 0 ? 'Buy-Side' : 'Sell-Side'} Exhaustion (Heuristic)`,
        classification: 'POTENTIAL_SIGNAL_HEURISTIC',
        timestampMs: pt.t,
        price: bar.c,
        barIndex: i,
        strength: 62,
        ruleSummary:
          'Aggressive delta burst on prior candle failed to continue on follow-through bar, suggesting possible initiator exhaustion.',
        evidence: {
          prevVolZ: (prev.volumeZScore ?? 0).toFixed(2),
          prevDelta: Number(prev.barDelta.toFixed(2)),
          followDelta: Number(pt.barDelta.toFixed(2)),
        },
      });
    }
  }

  // 3. Delta Divergences
  for (const div of cvdSummary.divergences) {
    signals.push({
      id: `div_${div.startTimeMs}_${div.endTimeMs}`,
      kind: 'DELTA_PRICE_DIVERGENCE',
      direction: div.kind === 'BULLISH_DIVERGENCE' ? 'BULLISH' : 'BEARISH',
      label: div.kind === 'BULLISH_DIVERGENCE' ? 'Bullish Delta Divergence (Heuristic)' : 'Bearish Delta Divergence (Heuristic)',
      classification: 'POTENTIAL_SIGNAL_HEURISTIC',
      timestampMs: div.endTimeMs,
      price: bars[div.endIndex]?.c ?? 0,
      barIndex: div.endIndex,
      strength: 68,
      ruleSummary: `${div.observation} ${div.heuristicNote}`,
      evidence: {
        priceMovePct: `${div.priceDeltaPct.toFixed(2)}%`,
        cvdChange: Number(div.cvdChange.toFixed(2)),
      },
    });
  }

  signals.sort((a, b) => b.timestampMs - a.timestampMs || b.strength - a.strength);

  return {
    signals: signals.slice(0, 24),
    quality,
  };
}
