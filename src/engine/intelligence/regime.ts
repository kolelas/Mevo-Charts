// src/engine/intelligence/regime.ts
// MEVO CHARTS — Batch 10: Causal Market Regime Intelligence Engine (Zero Look-Ahead)

import { calcADX, calcATR, calcEMA, calcRSI } from '../indicators';
import { analyzeMarketStructure } from '../quant/structure';
import type { Bar, MarketType, Timeframe } from '../../types/mevo';
import type {
  MarketRegimeReport,
  MultiTimeframeRegimeEntry,
  RegimeHistoricalPerf,
  RegimeLabel,
  RegimeSnapshot,
  RegimeTransition,
} from './types';

export const REGIME_LABELS: Record<RegimeLabel, string> = {
  trending_up: 'Trending Up',
  trending_down: 'Trending Down',
  range_bound: 'Range-Bound',
  high_volatility: 'High Volatility',
  low_volatility: 'Low Volatility',
  breakout: 'Breakout',
  compression: 'Compression',
  expansion: 'Expansion',
  transition_uncertain: 'Transition / Uncertain',
  insufficient_data: 'Insufficient Data',
};

function median(vals: number[]): number | null {
  if (!vals.length) return null;
  const s = vals.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[m - 1] + s[m]) / 2 : s[m];
}

function classifySingleBar(params: {
  bar: Bar;
  idx: number;
  bars: Bar[];
  emaFast: number | null;
  emaSlow: number | null;
  adx: number | null;
  pdi: number | null;
  mdi: number | null;
  rsi: number | null;
  atr: number | null;
  atrPctSeries: (number | null)[];
}): {
  primary: RegimeLabel;
  secondary: RegimeLabel[];
  volPctile: number | null;
  realizedVolPct: number | null;
  volumeRatio: number | null;
  rangeWidthPct: number | null;
  emaSpreadPct: number | null;
  evidence: string[];
} {
  const { bar, idx, bars, emaFast, emaSlow, adx, pdi, mdi, rsi, atr, atrPctSeries } = params;
  const evidence: string[] = [];
  const secondary: RegimeLabel[] = [];

  if (idx < 30 || bar.c <= 0) {
    return {
      primary: 'insufficient_data',
      secondary: [],
      volPctile: null,
      realizedVolPct: null,
      volumeRatio: null,
      rangeWidthPct: null,
      emaSpreadPct: null,
      evidence: ['Requires >= 30 historical bars for causal regime classification.'],
    };
  }

  const atrPct = atr != null && bar.c > 0 ? (atr / bar.c) * 100 : null;
  const emaSpreadPct = emaFast != null && emaSlow != null && emaSlow > 0 ? ((emaFast - emaSlow) / emaSlow) * 100 : null;

  // Causal trailing volatility percentile (last 80 bars up to idx ONLY)
  const volStart = Math.max(0, idx - 80);
  const trailingAtrPcts: number[] = [];
  for (let j = volStart; j <= idx; j++) {
    const v = atrPctSeries[j];
    if (v != null && Number.isFinite(v)) trailingAtrPcts.push(v);
  }
  let volPctile: number | null = null;
  if (atrPct != null && trailingAtrPcts.length >= 15) {
    const below = trailingAtrPcts.filter((v) => v <= atrPct).length;
    volPctile = (below / trailingAtrPcts.length) * 100;
  }

  // Causal 20-bar realized return volatility (%)
  const retStart = Math.max(1, idx - 19);
  const rets: number[] = [];
  for (let j = retStart; j <= idx; j++) {
    const p = bars[j - 1].c;
    if (p > 0) rets.push(((bars[j].c - p) / p) * 100);
  }
  const meanR = rets.length ? rets.reduce((s, x) => s + x, 0) / rets.length : 0;
  const stdR =
    rets.length >= 5
      ? Math.sqrt(rets.reduce((s, x) => s + (x - meanR) ** 2, 0) / (rets.length - 1))
      : null;

  // Causal 20-bar volume ratio
  let volSum = 0;
  let volCnt = 0;
  for (let j = Math.max(0, idx - 20); j < idx; j++) {
    if (Number.isFinite(bars[j].v) && bars[j].v > 0) {
      volSum += bars[j].v;
      volCnt++;
    }
  }
  const avgVol = volCnt > 0 ? volSum / volCnt : 0;
  const volumeRatio = avgVol > 0 ? bar.v / avgVol : null;

  // Causal 20-bar prior range (excluding current bar for genuine breakout test)
  let priorHi = -Infinity;
  let priorLo = Infinity;
  for (let j = Math.max(0, idx - 20); j < idx; j++) {
    if (bars[j].h > priorHi) priorHi = bars[j].h;
    if (bars[j].l < priorLo) priorLo = bars[j].l;
  }
  const rangeWidthPct =
    priorHi > priorLo && bar.c > 0 ? ((priorHi - priorLo) / bar.c) * 100 : null;

  const isBreakoutUp = Number.isFinite(priorHi) && bar.c > priorHi && (volumeRatio == null || volumeRatio >= 1.2);
  const isBreakoutDn = Number.isFinite(priorLo) && bar.c < priorLo && (volumeRatio == null || volumeRatio >= 1.2);

  if (volPctile != null && volPctile >= 80) {
    secondary.push('high_volatility');
    evidence.push(`ATR% at ${volPctile.toFixed(0)}th percentile (elevated volatility).`);
  } else if (volPctile != null && volPctile <= 20) {
    secondary.push('low_volatility');
    evidence.push(`ATR% at ${volPctile.toFixed(0)}th percentile (low volatility).`);
  }

  // Detect expansion vs compression causally (comparing 5-bar ATR vs 20-bar mean ATR)
  const atr5 = atrPctSeries.slice(Math.max(0, idx - 4), idx + 1).filter((v): v is number => v != null);
  const atr20 = atrPctSeries.slice(Math.max(0, idx - 19), idx + 1).filter((v): v is number => v != null);
  if (atr5.length >= 3 && atr20.length >= 10) {
    const m5 = atr5.reduce((s, v) => s + v, 0) / atr5.length;
    const m20 = atr20.reduce((s, v) => s + v, 0) / atr20.length;
    if (m20 > 0) {
      if (m5 / m20 < 0.72) {
        secondary.push('compression');
        evidence.push(`Volatility compression ratio ${(m5 / m20).toFixed(2)} (5-bar vs 20-bar ATR%).`);
      } else if (m5 / m20 > 1.28) {
        secondary.push('expansion');
        evidence.push(`Volatility expansion ratio ${(m5 / m20).toFixed(2)} (5-bar vs 20-bar ATR%).`);
      }
    }
  }

  let primary: RegimeLabel = 'transition_uncertain';
  if (isBreakoutUp || isBreakoutDn) {
    primary = 'breakout';
    evidence.push(
      `Closed ${isBreakoutUp ? 'above 20-bar high' : 'below 20-bar low'}${volumeRatio != null ? ` on ${volumeRatio.toFixed(2)}× avg vol` : ''}.`
    );
  } else if (
    adx != null &&
    adx >= 23 &&
    emaSpreadPct != null &&
    emaSpreadPct > 0.12 &&
    (pdi == null || mdi == null || pdi >= mdi)
  ) {
    primary = 'trending_up';
    evidence.push(`ADX ${adx.toFixed(1)} ≥ 23, EMA20 above EMA50 by +${emaSpreadPct.toFixed(2)}%.`);
  } else if (
    adx != null &&
    adx >= 23 &&
    emaSpreadPct != null &&
    emaSpreadPct < -0.12 &&
    (pdi == null || mdi == null || mdi >= pdi)
  ) {
    primary = 'trending_down';
    evidence.push(`ADX ${adx.toFixed(1)} ≥ 23, EMA20 below EMA50 by ${emaSpreadPct.toFixed(2)}%.`);
  } else if (secondary.includes('compression') && (adx == null || adx < 22)) {
    primary = 'compression';
  } else if (adx != null && adx < 19 && (emaSpreadPct == null || Math.abs(emaSpreadPct) < 0.45)) {
    primary = 'range_bound';
    evidence.push(`Low directional strength (ADX ${adx.toFixed(1)} < 19) with tight EMA spread.`);
  } else if (secondary.includes('high_volatility') && secondary.includes('expansion')) {
    primary = 'expansion';
  } else if (secondary.includes('high_volatility')) {
    primary = 'high_volatility';
  } else if (secondary.includes('low_volatility')) {
    primary = 'low_volatility';
  } else {
    primary = 'transition_uncertain';
    evidence.push(`Mixed directional & volatility signals (ADX ${adx != null ? adx.toFixed(1) : 'N/A'}, RSI ${rsi != null ? rsi.toFixed(1) : 'N/A'}).`);
  }

  return {
    primary,
    secondary,
    volPctile,
    realizedVolPct: stdR,
    volumeRatio,
    rangeWidthPct,
    emaSpreadPct,
    evidence,
  };
}

export function classifyBarsRegimeSeries(bars: Bar[]) {
  const closes = bars.map((b) => b.c);
  const emaFast = calcEMA(closes, 20);
  const emaSlow = calcEMA(closes, 50);
  const rsi = calcRSI(closes, 14);
  const atr = calcATR(bars, 14);
  const adxObj = calcADX(bars, 14);
  const atrPctSeries: (number | null)[] = bars.map((b, i) =>
    atr[i] != null && b.c > 0 ? (atr[i]! / b.c) * 100 : null
  );

  const labels: RegimeLabel[] = [];
  let lastResult = classifySingleBar({
    bar: bars[0],
    idx: 0,
    bars,
    emaFast: null,
    emaSlow: null,
    adx: null,
    pdi: null,
    mdi: null,
    rsi: null,
    atr: null,
    atrPctSeries,
  });

  for (let i = 0; i < bars.length; i++) {
    const res = classifySingleBar({
      bar: bars[i],
      idx: i,
      bars,
      emaFast: emaFast[i],
      emaSlow: emaSlow[i],
      adx: adxObj.adx[i],
      pdi: adxObj.pdi[i],
      mdi: adxObj.mdi[i],
      rsi: rsi[i],
      atr: atr[i],
      atrPctSeries,
    });
    labels.push(res.primary);
    if (i === bars.length - 1) lastResult = res;
  }

  return { labels, lastResult, emaFast, emaSlow, rsi, atr, adxObj, atrPctSeries };
}

/**
 * Computes full causal Market Regime Intelligence Report across active timeframe
 * plus multi-timeframe comparison table using already-loaded historical datasets.
 */
export function computeMarketRegimeReport(params: {
  symbol: string;
  marketType: MarketType;
  timeframe: Timeframe;
  bars: Bar[];
  mtfBars?: Partial<Record<'Short-Term' | 'Intraday' | 'Medium-Term' | 'Higher-TF', { timeframe: Timeframe; bars: Bar[] }>>;
}): MarketRegimeReport {
  const { symbol, marketType, timeframe, bars, mtfBars } = params;
  const generatedAtIso = new Date().toISOString();

  if (bars.length < 35) {
    const emptySnap: RegimeSnapshot = {
      timestampMs: bars.length ? bars[bars.length - 1].t : Date.now(),
      timeframe,
      symbol,
      primaryRegime: 'insufficient_data',
      secondaryFlags: [],
      metrics: {
        close: bars.length ? bars[bars.length - 1].c : 0,
        emaFast: null,
        emaSlow: null,
        emaSpreadPct: null,
        adx: null,
        rsi: null,
        atrPct: null,
        realizedVolPct: null,
        volPercentile: null,
        volumeRatio: null,
        rangeWidthPct: null,
        structureRegime: 'INSUFFICIENT_DATA',
        sampleSize: bars.length,
      },
      evidenceSummary: [`Only ${bars.length} bar(s) loaded; minimum 35 required for causal regime analysis.`],
      limitations: ['Insufficient historical sample size.'],
      isConfirmed: false,
    };
    return {
      symbol,
      marketType,
      timeframe,
      generatedAtIso,
      current: emptySnap,
      timeline: [],
      transitions: [],
      historicalPerformance: [],
      multiTimeframe: [],
      alignmentSummary: 'Insufficient data for multi-timeframe regime alignment.',
      evidenceLimitations: ['Load additional history to unlock regime transition and historical forward-return analytics.'],
    };
  }

  const { labels, lastResult, emaFast, emaSlow, rsi, atr, adxObj } = classifyBarsRegimeSeries(bars);
  const structure = analyzeMarketStructure(bars, 3);
  const lastIdx = bars.length - 1;
  const lastBar = bars[lastIdx];
  const trailingIsClosed = lastBar.isClosed !== false;
  const atrPct = atr[lastIdx] != null && lastBar.c > 0 ? (atr[lastIdx]! / lastBar.c) * 100 : null;

  // Confirmation: regime persisted >= 2 consecutive closed bars
  const prevSame = lastIdx >= 1 && labels[lastIdx - 1] === labels[lastIdx];
  const currentConfirmed = trailingIsClosed && prevSame;

  const current: RegimeSnapshot = {
    timestampMs: lastBar.t,
    timeframe,
    symbol,
    primaryRegime: labels[lastIdx],
    secondaryFlags: lastResult.secondary,
    metrics: {
      close: lastBar.c,
      emaFast: emaFast[lastIdx],
      emaSlow: emaSlow[lastIdx],
      emaSpreadPct: lastResult.emaSpreadPct,
      adx: adxObj.adx[lastIdx],
      rsi: rsi[lastIdx],
      atrPct,
      realizedVolPct: lastResult.realizedVolPct,
      volPercentile: lastResult.volPctile,
      volumeRatio: lastResult.volumeRatio,
      rangeWidthPct: lastResult.rangeWidthPct,
      structureRegime: structure.regime,
      sampleSize: bars.length,
    },
    evidenceSummary: [
      ...lastResult.evidence,
      `Causal market structure: ${structure.regime}.`,
    ],
    limitations: [
      ...(trailingIsClosed ? [] : ['Trailing candle is still forming (provisional classification).']),
      ...(bars.length < 120 ? ['Moderate history window (<120 bars); percentile thresholds may shift with deeper history.'] : []),
      'Regime labels summarize descriptive historical conditions, not guaranteed future direction.',
    ],
    isConfirmed: currentConfirmed,
  };

  // Timeline (last 120 bars)
  const timelineStart = Math.max(30, bars.length - 120);
  const timeline = [];
  for (let i = timelineStart; i < bars.length; i++) {
    timeline.push({ timestampMs: bars[i].t, regime: labels[i], close: bars[i].c });
  }

  // Causal transitions log
  const transitions: RegimeTransition[] = [];
  for (let i = 31; i < bars.length; i++) {
    if (labels[i] !== labels[i - 1] && labels[i] !== 'insufficient_data' && labels[i - 1] !== 'insufficient_data') {
      const heldTwo = i + 1 < bars.length ? labels[i + 1] === labels[i] : false;
      const isLatestOpen = i === bars.length - 1 && !trailingIsClosed;
      transitions.push({
        id: `rt_${bars[i].t}`,
        timestampMs: bars[i].t,
        timeframe,
        previousRegime: labels[i - 1],
        newRegime: labels[i],
        isConfirmed: !isLatestOpen && heldTwo,
        supportingEvidence: [
          `Close ${bars[i].c.toPrecision(6)}`,
          `ADX ${adxObj.adx[i] != null ? adxObj.adx[i]!.toFixed(1) : 'N/A'}`,
          `RSI ${rsi[i] != null ? rsi[i]!.toFixed(1) : 'N/A'}`,
        ],
        metricsSummary: `EMA20=${emaFast[i]?.toPrecision(5) ?? '—'} · EMA50=${emaSlow[i]?.toPrecision(5) ?? '—'}`,
        limitations: isLatestOpen
          ? 'Provisional on forming bar.'
          : heldTwo
            ? 'Confirmed across >= 2 consecutive bars.'
            : 'Single-bar transition (not yet confirmed).',
      });
    }
  }
  transitions.reverse();

  // Historical 5-bar forward return distribution by regime (strictly in-sample descriptive)
  const fwdMap = new Map<RegimeLabel, number[]>();
  const HORIZON = 5;
  for (let i = 30; i < bars.length - HORIZON; i++) {
    const lbl = labels[i];
    if (lbl === 'insufficient_data') continue;
    const baseC = bars[i].c;
    if (baseC <= 0) continue;
    const fwdPct = ((bars[i + HORIZON].c - baseC) / baseC) * 100;
    const arr = fwdMap.get(lbl) || [];
    arr.push(fwdPct);
    fwdMap.set(lbl, arr);
  }
  const historicalPerformance: RegimeHistoricalPerf[] = Array.from(fwdMap.entries()).map(([regime, vals]) => {
    const avg = vals.reduce((s, v) => s + v, 0) / vals.length;
    const pos = vals.filter((v) => v > 0).length;
    const avgAbs = vals.reduce((s, v) => s + Math.abs(v), 0) / vals.length;
    return {
      regime,
      barsObserved: vals.length,
      avgForwardReturnPct: avg,
      medianForwardReturnPct: median(vals),
      winRatePositivePct: (pos / vals.length) * 100,
      avgAbsMovePct: avgAbs,
      insufficientData: vals.length < 10,
    };
  });
  historicalPerformance.sort((a, b) => b.barsObserved - a.barsObserved);

  // Multi-timeframe comparison
  const multiTimeframe: MultiTimeframeRegimeEntry[] = [];
  if (mtfBars) {
    (['Short-Term', 'Intraday', 'Medium-Term', 'Higher-TF'] as const).forEach((horizonLabel) => {
      const entry = mtfBars[horizonLabel];
      if (!entry || !entry.bars.length) return;
      if (entry.bars.length < 35) {
        multiTimeframe.push({
          horizonLabel,
          timeframe: entry.timeframe,
          availableBars: entry.bars.length,
          regime: 'insufficient_data',
          secondaryFlags: [],
          adx: null,
          atrPct: null,
          trendBias: 'insufficient',
          qualityNote: `Insufficient history (${entry.bars.length} bars).`,
        });
        return;
      }
      const m = classifyBarsRegimeSeries(entry.bars);
      const li = entry.bars.length - 1;
      const lbl = m.labels[li];
      const trendBias: MultiTimeframeRegimeEntry['trendBias'] =
        lbl === 'trending_up' || (m.lastResult.emaSpreadPct ?? 0) > 0.25
          ? 'bullish'
          : lbl === 'trending_down' || (m.lastResult.emaSpreadPct ?? 0) < -0.25
            ? 'bearish'
            : 'neutral';
      multiTimeframe.push({
        horizonLabel,
        timeframe: entry.timeframe,
        availableBars: entry.bars.length,
        regime: lbl,
        secondaryFlags: m.lastResult.secondary,
        adx: m.adxObj.adx[li],
        atrPct: m.atr[li] != null && entry.bars[li].c > 0 ? (m.atr[li]! / entry.bars[li].c) * 100 : null,
        trendBias,
        qualityNote: entry.bars.length < 80 ? 'Limited history' : 'Adequate sample',
      });
    });
  }

  const validBiases = multiTimeframe.filter((e) => e.trendBias !== 'insufficient').map((e) => e.trendBias);
  const bulls = validBiases.filter((b) => b === 'bullish').length;
  const bears = validBiases.filter((b) => b === 'bearish').length;
  const alignmentSummary =
    validBiases.length === 0
      ? 'Only active timeframe history loaded.'
      : bulls === validBiases.length
        ? `All ${validBiases.length} timeframes align BULLISH.`
        : bears === validBiases.length
          ? `All ${validBiases.length} timeframes align BEARISH.`
          : `Timeframe divergence: ${bulls} bullish / ${bears} bearish / ${validBiases.length - bulls - bears} neutral.`;

  return {
    symbol,
    marketType,
    timeframe,
    generatedAtIso,
    current,
    timeline,
    transitions: transitions.slice(0, 40),
    historicalPerformance,
    multiTimeframe,
    alignmentSummary,
    evidenceLimitations: [
      'Causal computation uses only bars at or before each evaluated timestamp (zero look-ahead).',
      'Forward-return stats are descriptive historical summaries over 5-bar windows, not predictive guarantees.',
    ],
  };
}
