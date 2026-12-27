import type { Bar, MarketSessionInfo, MarketType, Timeframe } from '../../types/mevo.ts';
import { calcATR, calcBB, calcEMA, calcRSI } from '../indicators.ts';
import { identifyMarketSession } from '../quant/marketIntelligence.ts';
import { type CandlePatternDetection, detectCandlePatterns } from './candlePatterns.ts';
import { type ChartPatternDetection, detectChartPatterns } from './chartPatterns.ts';
import { type HistoricalDataStore, sharedHistoricalDataStore } from './historicalStore.ts';
import { type DetailedMarketRegime, classifyMarketRegimes } from './marketRegime.ts';
import { analyzeMarketStructureIntelligence } from './marketStructureIntel.ts';
import {
  type AggregateOutcomeSummary,
  evaluateHistoricalOutcomes,
  type SignalOutcomeEvaluation,
} from './outcomeResearch.ts';

export interface HistoricalSearchCriteria {
  candlePatternKey?: string;
  chartPatternType?: string;
  regime?: DetailedMarketRegime;
  session?: MarketSessionInfo['primarySession'];
  closeAboveBbUpper?: boolean;
  closeBelowBbLower?: boolean;
  rsiFalling?: boolean;
  rsiRising?: boolean;
  rsiMin?: number;
  rsiMax?: number;
  volumeRising?: boolean;
  minVolumeRatio?: number;
  structureEventType?: 'BOS' | 'CHoCH' | 'MSS' | 'FALSE_BREAKOUT';
  expectedDirection?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  maxResults?: number;
}

export interface HistoricalMatchExample {
  barIndex: number;
  t: number;
  isoUtc: string;
  close: number;
  similarityScore: number;
  regime: DetailedMarketRegime;
  session: MarketSessionInfo['primarySession'];
  rsi14: number | null;
  rsiSlope3: number | null;
  volumeRatio20: number | null;
  bbUpper: number | null;
  bbLower: number | null;
  candlePatterns: string[];
  structureEvents: string[];
  matchedReasons: string[];
  outcome: SignalOutcomeEvaluation | null;
}

export interface HistoricalAnalogueSearchReport {
  instrument?: string;
  timeframe?: Timeframe;
  marketType?: MarketType;
  datasetId?: string;
  dataProvenance?: string;
  similarityMethodology: string;
  totalClosedBarsScanned: number;
  totalMatchesFound: number;
  returnedExamples: HistoricalMatchExample[];
  aggregateOutcomes: AggregateOutcomeSummary;
  regimeConcentrationPct: number | null;
  dominantRegime: DetailedMarketRegime | null;
  unbiasedSamplingNote: string;
  statisticalCaveats: string[];
}

export interface CausalBarFeatureRow {
  barIndex: number;
  t: number;
  close: number;
  bbUpper: number | null;
  bbMid: number | null;
  bbLower: number | null;
  bbBandwidthPct: number | null;
  rsi14: number | null;
  rsiSlope3: number | null;
  ema20: number | null;
  ema50: number | null;
  atr14: number | null;
  volumeRatio20: number | null;
  regime: DetailedMarketRegime;
  session: MarketSessionInfo['primarySession'];
  candlePatterns: CandlePatternDetection[];
  chartPatternsEnding: ChartPatternDetection[];
  structureEvents: string[];
}

/**
 * Builds a unified causal index combining candle patterns, chart patterns, market structure,
 * indicators, volume ratios, sessions, and market regimes across every closed historical bar.
 */
export function buildCausalFeatureIndex(bars: Bar[]): CausalBarFeatureRow[] {
  const closedEnd = bars.length > 0 && bars[bars.length - 1].isClosed === false ? bars.length - 1 : bars.length;
  if (closedEnd === 0) return [];
  const slice = bars.slice(0, closedEnd);
  const closes = slice.map((b) => b.c);

  const bb = calcBB(closes, 20, 2);
  const rsi14 = calcRSI(closes, 14);
  const ema20 = calcEMA(closes, 20);
  const ema50 = calcEMA(closes, 50);
  const atr14 = calcATR(slice, 14);

  const candleScan = detectCandlePatterns(slice, { includeDevelopingTrailingBar: false });
  const chartScan = detectChartPatterns(slice, { includeDeveloping: false });
  const regimeReport = classifyMarketRegimes(slice);
  const structureReport = analyzeMarketStructureIntelligence(slice);

  const candlesByBar = new Map<number, CandlePatternDetection[]>();
  for (const c of candleScan.detections) {
    const arr = candlesByBar.get(c.endIndex);
    if (arr) arr.push(c);
    else candlesByBar.set(c.endIndex, [c]);
  }

  const chartsByBar = new Map<number, ChartPatternDetection[]>();
  for (const ch of chartScan.detections) {
    const arr = chartsByBar.get(ch.confirmedAtIndex);
    if (arr) arr.push(ch);
    else chartsByBar.set(ch.confirmedAtIndex, [ch]);
  }

  const eventsByBar = new Map<number, string[]>();
  for (const ev of structureReport.events) {
    const arr = eventsByBar.get(ev.index);
    const label = `${ev.type}_${ev.direction}`;
    if (arr) arr.push(label);
    else eventsByBar.set(ev.index, [label]);
  }

  const regimeByBar = new Map<number, DetailedMarketRegime>();
  for (const obs of regimeReport.observations) {
    regimeByBar.set(obs.barIndex, obs.regime);
  }

  const rows: CausalBarFeatureRow[] = [];
  for (let i = 0; i < closedEnd; i++) {
    let avgVol: number | null = null;
    if (i >= 5) {
      const start = Math.max(0, i - 20);
      let s = 0;
      let cnt = 0;
      for (let k = start; k < i; k++) {
        if (slice[k].v > 0) {
          s += slice[k].v;
          cnt++;
        }
      }
      if (cnt > 0) avgVol = s / cnt;
    }

    const rNow = rsi14[i] ?? null;
    const rPrev = i >= 3 ? rsi14[i - 3] ?? null : null;
    const rsiSlope3 = rNow != null && rPrev != null ? Number((rNow - rPrev).toFixed(3)) : null;
    const mid = bb.mid[i] ?? null;
    const up = bb.up[i] ?? null;
    const dn = bb.dn[i] ?? null;

    rows.push({
      barIndex: i,
      t: slice[i].t,
      close: slice[i].c,
      bbUpper: up,
      bbMid: mid,
      bbLower: dn,
      bbBandwidthPct: mid && up && dn && mid > 0 ? Number((((up - dn) / mid) * 100).toFixed(3)) : null,
      rsi14: rNow != null ? Number(rNow.toFixed(2)) : null,
      rsiSlope3,
      ema20: ema20[i] ?? null,
      ema50: ema50[i] ?? null,
      atr14: atr14[i] ?? null,
      volumeRatio20: avgVol && avgVol > 0 ? Number((slice[i].v / avgVol).toFixed(3)) : null,
      regime: regimeByBar.get(i) ?? 'sideways',
      session: identifyMarketSession(slice[i].t).primarySession,
      candlePatterns: candlesByBar.get(i) ?? [],
      chartPatternsEnding: chartsByBar.get(i) ?? [],
      structureEvents: eventsByBar.get(i) ?? [],
    });
  }
  return rows;
}

const featureIndexCache = new Map<string, { key: string; rows: CausalBarFeatureRow[] }>();
const FEATURE_INDEX_CACHE_LIMIT = 12;

export function getCachedCausalFeatureIndex(
  bars: Bar[],
  cacheId?: string
): CausalBarFeatureRow[] {
  const closedEnd = bars.length > 0 && bars[bars.length - 1].isClosed === false ? bars.length - 1 : bars.length;
  if (closedEnd === 0) return [];
  const firstTs = bars[0]?.t ?? 0;
  const lastTs = bars[closedEnd - 1]?.t ?? 0;
  const lastClose = bars[closedEnd - 1]?.c ?? 0;
  const cacheKey = `${cacheId ?? 'adhoc'}::${closedEnd}::${firstTs}::${lastTs}::${lastClose}`;
  const hit = featureIndexCache.get(cacheKey);
  if (hit) {
    // Refresh LRU position
    featureIndexCache.delete(cacheKey);
    featureIndexCache.set(cacheKey, hit);
    return hit.rows;
  }
  const rows = buildCausalFeatureIndex(bars);
  if (featureIndexCache.size >= FEATURE_INDEX_CACHE_LIMIT) {
    const oldest = featureIndexCache.keys().next().value;
    if (oldest) featureIndexCache.delete(oldest);
  }
  featureIndexCache.set(cacheKey, { key: cacheKey, rows });
  return rows;
}

export function clearFeatureIndexCache(): void {
  featureIndexCache.clear();
}

/**
 * Unbiased Historical Pattern & Condition Matcher.
 * Evaluates ALL qualifying historical occurrences (winners, failures, chop, and inconclusive)
 * and computes statistical forward outcomes without cherry-picking favorable paths.
 */
export function searchHistoricalAnalogues(
  bars: Bar[],
  criteria: HistoricalSearchCriteria,
  meta?: {
    instrument?: string;
    timeframe?: Timeframe;
    marketType?: MarketType;
    datasetId?: string;
    dataProvenance?: string;
  }
): HistoricalAnalogueSearchReport {
  const indexRows = getCachedCausalFeatureIndex(bars, meta?.datasetId);
  const closedEnd = indexRows.length;
  const maxResults = Math.max(1, Math.min(criteria.maxResults ?? 25, 100));

  const matchedRows: Array<{ row: CausalBarFeatureRow; score: number; reasons: string[] }> = [];

  for (let i = 0; i < closedEnd; i++) {
    const r = indexRows[i];
    const reasons: string[] = [];
    let checks = 0;
    let passed = 0;

    if (criteria.candlePatternKey) {
      checks++;
      if (r.candlePatterns.some((c) => c.patternKey === criteria.candlePatternKey)) {
        passed++;
        reasons.push(`candle=${criteria.candlePatternKey}`);
      } else continue;
    }
    if (criteria.chartPatternType) {
      checks++;
      if (r.chartPatternsEnding.some((ch) => ch.patternType === criteria.chartPatternType)) {
        passed++;
        reasons.push(`chartPattern=${criteria.chartPatternType}`);
      } else continue;
    }
    if (criteria.regime) {
      checks++;
      if (r.regime === criteria.regime) {
        passed++;
        reasons.push(`regime=${criteria.regime}`);
      } else continue;
    }
    if (criteria.session) {
      checks++;
      if (r.session === criteria.session) {
        passed++;
        reasons.push(`session=${criteria.session}`);
      } else continue;
    }
    if (criteria.closeAboveBbUpper) {
      checks++;
      if (r.bbUpper != null && r.close > r.bbUpper) {
        passed++;
        reasons.push('C > BB_upper');
      } else continue;
    }
    if (criteria.closeBelowBbLower) {
      checks++;
      if (r.bbLower != null && r.close < r.bbLower) {
        passed++;
        reasons.push('C < BB_lower');
      } else continue;
    }
    if (criteria.rsiFalling) {
      checks++;
      if (r.rsiSlope3 != null && r.rsiSlope3 < 0) {
        passed++;
        reasons.push(`RSI falling (${r.rsiSlope3})`);
      } else continue;
    }
    if (criteria.rsiRising) {
      checks++;
      if (r.rsiSlope3 != null && r.rsiSlope3 > 0) {
        passed++;
        reasons.push(`RSI rising (+${r.rsiSlope3})`);
      } else continue;
    }
    if (criteria.rsiMin != null) {
      checks++;
      if (r.rsi14 != null && r.rsi14 >= criteria.rsiMin) {
        passed++;
        reasons.push(`RSI >= ${criteria.rsiMin}`);
      } else continue;
    }
    if (criteria.rsiMax != null) {
      checks++;
      if (r.rsi14 != null && r.rsi14 <= criteria.rsiMax) {
        passed++;
        reasons.push(`RSI <= ${criteria.rsiMax}`);
      } else continue;
    }
    if (criteria.volumeRising) {
      checks++;
      const prevVol = i > 0 ? bars[i - 1].v : null;
      if (prevVol != null && bars[i].v > prevVol) {
        passed++;
        reasons.push(`Volume rising (${bars[i].v.toFixed(2)} > ${prevVol.toFixed(2)})`);
      } else continue;
    }
    if (criteria.minVolumeRatio != null) {
      checks++;
      if (r.volumeRatio20 != null && r.volumeRatio20 >= criteria.minVolumeRatio) {
        passed++;
        reasons.push(`VolRatio=${r.volumeRatio20}x >= ${criteria.minVolumeRatio}x`);
      } else continue;
    }
    if (criteria.structureEventType) {
      checks++;
      if (r.structureEvents.some((ev) => ev.startsWith(criteria.structureEventType!))) {
        passed++;
        reasons.push(`structure=${criteria.structureEventType}`);
      } else continue;
    }

    if (checks === 0) continue;
    matchedRows.push({
      row: r,
      score: Number((passed / checks).toFixed(3)),
      reasons,
    });
  }

  const expectedDir: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = criteria.expectedDirection ?? 'NEUTRAL';
  const { evaluations, summary } = evaluateHistoricalOutcomes(
    bars,
    matchedRows.map((m) => ({
      detectionIndex: m.row.barIndex,
      expectedDirection: expectedDir,
    }))
  );

  const evalByBar = new Map<number, SignalOutcomeEvaluation>();
  for (const e of evaluations) {
    evalByBar.set(e.detectionIndex, e);
  }

  // Regime concentration check across full matched set (unbiased across all occurrences)
  const regimeFreq = new Map<DetailedMarketRegime, number>();
  for (const m of matchedRows) {
    regimeFreq.set(m.row.regime, (regimeFreq.get(m.row.regime) ?? 0) + 1);
  }
  let dominantRegime: DetailedMarketRegime | null = null;
  let maxRegCount = 0;
  for (const [reg, cnt] of regimeFreq.entries()) {
    if (cnt > maxRegCount) {
      maxRegCount = cnt;
      dominantRegime = reg;
    }
  }
  const regimeConcentrationPct =
    matchedRows.length > 0 ? Number(((maxRegCount / matchedRows.length) * 100).toFixed(2)) : null;

  const returnedExamples: HistoricalMatchExample[] = [...matchedRows]
    .reverse() // Most recent occurrences first in detail list, while aggregate stats span 100% of matches
    .slice(0, maxResults)
    .map((m) => ({
      barIndex: m.row.barIndex,
      t: m.row.t,
      isoUtc: new Date(m.row.t).toISOString(),
      close: m.row.close,
      similarityScore: m.score,
      regime: m.row.regime,
      session: m.row.session,
      rsi14: m.row.rsi14,
      rsiSlope3: m.row.rsiSlope3,
      volumeRatio20: m.row.volumeRatio20,
      bbUpper: m.row.bbUpper != null ? Number(m.row.bbUpper.toFixed(6)) : null,
      bbLower: m.row.bbLower != null ? Number(m.row.bbLower.toFixed(6)) : null,
      candlePatterns: m.row.candlePatterns.map((c) => c.patternKey),
      structureEvents: m.row.structureEvents,
      matchedReasons: m.reasons,
      outcome: evalByBar.get(m.row.barIndex) ?? null,
    }));

  const statisticalCaveats = [...summary.caveats];
  if (regimeConcentrationPct != null && regimeConcentrationPct >= 70 && matchedRows.length >= 5) {
    statisticalCaveats.push(
      `Regime concentration: ${regimeConcentrationPct}% of matches occurred in "${dominantRegime}"; edge may not generalize across other volatility/trend regimes.`
    );
  }
  if (summary.outcomeDistribution.failed_breakout + summary.outcomeDistribution.reversal > 0) {
    statisticalCaveats.push(
      `Includes ${summary.outcomeDistribution.failed_breakout} failed breakout(s) and ${summary.outcomeDistribution.reversal} reversal(s) to prevent cherry-picked bias.`
    );
  }

  return {
    ...(meta?.instrument ? { instrument: meta.instrument } : {}),
    ...(meta?.timeframe ? { timeframe: meta.timeframe } : {}),
    ...(meta?.marketType ? { marketType: meta.marketType } : {}),
    ...(meta?.datasetId ? { datasetId: meta.datasetId } : {}),
    ...(meta?.dataProvenance ? { dataProvenance: meta.dataProvenance } : {}),
    similarityMethodology:
      'Exact causal predicate satisfaction ratio (passedCriteria / activeCriteria) over closed-bar OHLCV indicators, candle patterns, chart formations, structure events, sessions, and regimes. Forward outcomes are excluded from matching features.',
    totalClosedBarsScanned: closedEnd,
    totalMatchesFound: matchedRows.length,
    returnedExamples,
    aggregateOutcomes: summary,
    regimeConcentrationPct,
    dominantRegime,
    unbiasedSamplingNote:
      'Aggregate statistics evaluate ALL historical occurrences matching criteria (including failures, chop, and incomplete trailing horizons) without survivor or favorable selection bias.',
    statisticalCaveats,
  };
}

/**
 * Searches persisted historical datasets directly inside `HistoricalDataStore`
 * (avoiding forcing callers to manually supply a Bar[] array).
 */
export async function searchDatasetAnalogues(
  criteria: HistoricalSearchCriteria,
  query?: {
    datasetId?: string;
    marketType?: MarketType;
    symbol?: string;
    timeframe?: Timeframe;
    excludeSynthetic?: boolean;
    maxBars?: number;
    store?: HistoricalDataStore;
  }
): Promise<HistoricalAnalogueSearchReport | null> {
  const store = query?.store ?? sharedHistoricalDataStore;
  let dataset = query?.datasetId ? await store.getDataset(query.datasetId) : undefined;
  if (!dataset) {
    const candidates = await store.listDatasets({
      datasetKind: 'klines',
      marketType: query?.marketType,
      symbol: query?.symbol,
      timeframe: query?.timeframe,
      excludeSynthetic: query?.excludeSynthetic,
    });
    dataset = candidates[0];
  }
  if (!dataset) return null;

  const bars = await store.loadBars(dataset.id, { maxBars: query?.maxBars });
  if (!bars.length) return null;

  return searchHistoricalAnalogues(bars, criteria, {
    instrument: dataset.symbol,
    timeframe: dataset.timeframe,
    marketType: dataset.marketType,
    datasetId: dataset.id,
    dataProvenance: `${dataset.provenanceClass} (${dataset.source}, ${dataset.dataQualityStatus})`,
  });
}
