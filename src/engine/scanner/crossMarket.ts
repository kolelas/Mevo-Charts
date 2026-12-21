/**
 * MEVO Charts — Batch 6: Cross-Market Correlations & Market Breadth Intelligence
 *
 * Computes timestamp-aligned pairwise correlations, rolling correlations,
 * relative strength leaders/laggards, and honest breadth summaries excluding
 * unresolved/unavailable entries while disclosing exact numerators,
 * denominators, universe size, coverage %, and small-sample warnings.
 */

import type { Bar, Timeframe } from '../../types/mevo';
import { alignAndCorrelate } from './metrics';
import type {
  BreadthSummary,
  CorrelationPair,
  CorrelationReport,
  MarketRegimeId,
  ScannerResultRow,
} from './types';

const EMPTY_REGIME_COUNTS: Record<MarketRegimeId, number> = {
  trending_up: 0,
  trending_down: 0,
  range_bound: 0,
  high_volatility: 0,
  low_volatility: 0,
  vol_expansion: 0,
  vol_contraction: 0,
  transition: 0,
};

export function computeBreadthSummary(params: {
  rows: ScannerResultRow[];
  totalCatalogSymbols: number;
  universeLabel: string;
}): BreadthSummary {
  const { rows, totalCatalogSymbols, universeLabel } = params;
  const unresolvedRows = rows.filter(
    (r) => Boolean(r.isUnresolved) || r.metrics.dataStatus === 'unavailable'
  );
  const validRows = rows.filter(
    (r) => !r.isUnresolved && r.metrics.dataStatus !== 'unavailable'
  );

  const scannedCount = rows.length;
  const availableCount = validRows.length;
  const unresolvedCount = unresolvedRows.length;
  const withBarHistoryCount = validRows.filter((r) => r.metrics.barCount >= 20).length;
  const coveragePct =
    totalCatalogSymbols > 0
      ? Math.min(100, (availableCount / totalCatalogSymbols) * 100)
      : 0;

  let advancingCount = 0;
  let decliningCount = 0;
  let unchangedCount = 0;
  let newHighsCount = 0;
  let newLowsCount = 0;

  let ema20Yes = 0;
  let ema20Tot = 0;
  let ema50Yes = 0;
  let ema50Tot = 0;
  let ema200Yes = 0;
  let ema200Tot = 0;

  const atrList: number[] = [];
  const relVolList: number[] = [];
  const qVols: number[] = [];
  const regimeCounts: Record<MarketRegimeId, number> = { ...EMPTY_REGIME_COUNTS };
  const byQuote = new Map<string, { count: number; adv: number; chgTot: number }>();

  for (const row of validRows) {
    const m = row.metrics;
    regimeCounts[m.regime] = (regimeCounts[m.regime] || 0) + 1;

    const chg = m.change24hPct ?? m.priceChangePct;
    if (chg != null && Number.isFinite(chg)) {
      if (chg > 0.05) advancingCount++;
      else if (chg < -0.05) decliningCount++;
      else unchangedCount++;
    }

    if (m.isNewHigh20) newHighsCount++;
    if (m.isNewLow20) newLowsCount++;

    if (m.aboveEma20 != null) {
      ema20Tot++;
      if (m.aboveEma20) ema20Yes++;
    }
    if (m.aboveEma50 != null) {
      ema50Tot++;
      if (m.aboveEma50) ema50Yes++;
    }
    if (m.aboveEma200 != null) {
      ema200Tot++;
      if (m.aboveEma200) ema200Yes++;
    }
    if (m.atrPct != null && Number.isFinite(m.atrPct)) atrList.push(m.atrPct);
    if (m.relativeVolume != null && Number.isFinite(m.relativeVolume)) relVolList.push(m.relativeVolume);
    if (m.quoteVolume != null && Number.isFinite(m.quoteVolume) && m.quoteVolume > 0) {
      qVols.push(m.quoteVolume);
    }

    const qEntry = byQuote.get(m.quoteAsset) || { count: 0, adv: 0, chgTot: 0 };
    qEntry.count++;
    if (chg != null && Number.isFinite(chg)) {
      qEntry.chgTot++;
      if (chg > 0) qEntry.adv++;
    }
    byQuote.set(m.quoteAsset, qEntry);
  }

  qVols.sort((a, b) => b - a);
  const totalQVol = qVols.reduce((s, v) => s + v, 0);
  const top5QVol = qVols.slice(0, 5).reduce((s, v) => s + v, 0);
  const topVolumeSharePct = totalQVol > 0 ? (top5QVol / totalQVol) * 100 : null;

  const rankedByChg = validRows
    .filter((r) => (r.metrics.change24hPct ?? r.metrics.perfLookbackPct) != null)
    .map((r) => ({
      symbol: r.metrics.symbol,
      marketType: r.metrics.marketType,
      chgPct: r.metrics.change24hPct ?? r.metrics.perfLookbackPct,
      score: r.score.overallScore,
    }))
    .sort((a, b) => (b.chgPct ?? -Infinity) - (a.chgPct ?? -Infinity));

  const syntheticCount = validRows.filter((r) => r.metrics.isSynthetic).length;
  const csvCount = validRows.filter((r) => r.metrics.marketType === 'csv').length;
  const liveExchangeCount = Math.max(0, availableCount - syntheticCount - csvCount);

  const warnings: string[] = [];
  if (unresolvedCount > 0) {
    warnings.push(
      `Excluded ${unresolvedCount} unresolved/unavailable instrument(s) from breadth & leaderboards.`
    );
  }
  if (availableCount > 0 && availableCount < 15) {
    warnings.push(
      `Small sample (${availableCount} resolved instruments) — do NOT interpret as complete market-wide breadth.`
    );
  }
  if (withBarHistoryCount < availableCount * 0.5 && availableCount > 0) {
    warnings.push(
      `Only ${withBarHistoryCount}/${availableCount} resolved instruments have ≥ 20 loaded bars for EMA/ATR/regime breadth.`
    );
  }
  if (syntheticCount > 0) {
    warnings.push(`Breadth contains ${syntheticCount}/${availableCount} synthetic demo instrument(s) (PRNG — non-live).`);
  }
  if (csvCount > 0) {
    warnings.push(`Breadth includes ${csvCount}/${availableCount} static local CSV/JSON instrument(s).`);
  }
  if (totalCatalogSymbols > availableCount && totalCatalogSymbols > 0) {
    warnings.push(
      `Universe coverage: ${availableCount} of ${totalCatalogSymbols} catalog symbols (${coveragePct.toFixed(1)}%).`
    );
  }

  const mixParts: string[] = [];
  if (liveExchangeCount > 0) mixParts.push(`${liveExchangeCount} exchange`);
  if (syntheticCount > 0) mixParts.push(`${syntheticCount} synthetic`);
  if (csvCount > 0) mixParts.push(`${csvCount} CSV`);
  const mixSuffix = mixParts.length ? ` [${mixParts.join(', ')}]` : '';

  return {
    universeLabel,
    totalCatalogSymbols,
    scannedCount,
    availableCount,
    unresolvedCount,
    withBarHistoryCount,
    coveragePct,
    advDecSampleCount: advancingCount + decliningCount + unchangedCount,
    advancingCount,
    decliningCount,
    unchangedCount,
    newHighsCount,
    newLowsCount,
    ema20AboveCount: ema20Yes,
    ema20EligibleCount: ema20Tot,
    ema50AboveCount: ema50Yes,
    ema50EligibleCount: ema50Tot,
    ema200AboveCount: ema200Yes,
    ema200EligibleCount: ema200Tot,
    pctAboveEma20: ema20Tot > 0 ? (ema20Yes / ema20Tot) * 100 : null,
    pctAboveEma50: ema50Tot > 0 ? (ema50Yes / ema50Tot) * 100 : null,
    pctAboveEma200: ema200Tot > 0 ? (ema200Yes / ema200Tot) * 100 : null,
    atrSampleCount: atrList.length,
    relVolSampleCount: relVolList.length,
    quoteVolSampleCount: qVols.length,
    regimeCounts,
    avgAtrPct: atrList.length ? atrList.reduce((s, v) => s + v, 0) / atrList.length : null,
    avgRelVol: relVolList.length ? relVolList.reduce((s, v) => s + v, 0) / relVolList.length : null,
    topVolumeSharePct,
    leaders: rankedByChg.slice(0, 6),
    laggards: rankedByChg.slice(-6).reverse(),
    byQuoteAsset: Array.from(byQuote.entries())
      .map(([quote, st]) => ({
        quote,
        count: st.count,
        advPct: st.chgTot > 0 ? (st.adv / st.chgTot) * 100 : null,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8),
    completenessNote: `Breadth over ${availableCount} resolved instruments${mixSuffix} (${withBarHistoryCount}/${availableCount} w/ ≥ 20 bars${unresolvedCount ? `, ${unresolvedCount} unresolved excluded` : ''}) of ${totalCatalogSymbols} catalog symbols.`,
    warnings,
  };
}

export function computeCrossMarketCorrelationReport(params: {
  entries: Array<{
    key: string;
    symbol: string;
    marketType: string;
    bars: Bar[];
    isUnresolved?: boolean;
  }>;
  timeframe: Timeframe;
  lookbackBars: number;
  maxInstruments?: number;
}): CorrelationReport {
  const { entries, timeframe, lookbackBars, maxInstruments = 10 } = params;
  const minBarsRequired = 12;
  const minOverlapRequired = 10;

  const eligible: Array<{ key: string; symbol: string; marketType: string; bars: Bar[] }> = [];
  const excluded: Array<{ symbol: string; marketType: string; reason: string }> = [];

  for (const e of entries) {
    if (e.isUnresolved) {
      excluded.push({ symbol: e.symbol, marketType: e.marketType, reason: 'Unresolved / unavailable symbol' });
      continue;
    }
    if (e.bars.length < minBarsRequired) {
      excluded.push({
        symbol: e.symbol,
        marketType: e.marketType,
        reason: `Insufficient loaded bars (${e.bars.length}/${minBarsRequired} required)`,
      });
      continue;
    }
    eligible.push(e);
  }

  const usable = eligible.slice(0, maxInstruments);
  for (const extra of eligible.slice(maxInstruments)) {
    excluded.push({
      symbol: extra.symbol,
      marketType: extra.marketType,
      reason: `Outside top-${maxInstruments} correlation matrix cap`,
    });
  }

  const pairs: CorrelationPair[] = [];
  for (let i = 0; i < usable.length; i++) {
    for (let j = i + 1; j < usable.length; j++) {
      const a = usable[i];
      const b = usable[j];
      const res = alignAndCorrelate(a.bars, b.bars, lookbackBars);
      const warnParts: string[] = [];
      if (res.overlap < minOverlapRequired) {
        warnParts.push(`Insufficient aligned overlap (${res.overlap} bars; min ${minOverlapRequired} required).`);
      }
      if (a.marketType === 'synthetic' || b.marketType === 'synthetic') {
        warnParts.push('Synthetic demo series (PRNG — non-live) — correlation does not reflect real market co-movement.');
      } else if (a.marketType !== b.marketType && res.overlap >= minOverlapRequired) {
        warnParts.push(`Cross-market pair (${a.marketType} vs ${b.marketType}) — verify trading hours/settlement.`);
      }
      const sessionWarning = warnParts.length ? warnParts.join(' ') : null;
      pairs.push({
        a: a.symbol,
        b: b.symbol,
        correlation: res.correlation,
        rollingCorrelation20: res.rolling20,
        overlappingBars: res.overlap,
        sessionWarning,
      });
    }
  }

  return {
    pairs,
    universe: {
      candidateCount: entries.length,
      eligibleBarCount: eligible.length,
      includedCount: usable.length,
      included: usable.map((u) => ({
        symbol: u.symbol,
        marketType: u.marketType,
        barCount: u.bars.length,
      })),
      excluded,
      timeframe,
      lookbackBars,
      minOverlapRequired,
    },
  };
}

export function computeCrossMarketCorrelations(params: {
  entries: Array<{ key: string; symbol: string; marketType: string; bars: Bar[]; isUnresolved?: boolean }>;
  lookbackBars: number;
  maxInstruments?: number;
  timeframe?: Timeframe;
}): CorrelationPair[] {
  return computeCrossMarketCorrelationReport({
    entries: params.entries,
    timeframe: params.timeframe ?? '1h',
    lookbackBars: params.lookbackBars,
    maxInstruments: params.maxInstruments,
  }).pairs;
}
