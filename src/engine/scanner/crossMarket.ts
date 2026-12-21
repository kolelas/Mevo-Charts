/**
 * MEVO Charts — Batch 6: Cross-Market Correlations & Market Breadth Intelligence
 *
 * Computes timestamp-aligned pairwise correlations, rolling correlations,
 * relative strength leaders/laggards, and honest breadth summaries disclosing
 * exact universe size, coverage %, and small-sample warnings.
 */

import type { Bar } from '../../types/mevo';
import { alignAndCorrelate } from './metrics';
import type {
  BreadthSummary,
  CorrelationPair,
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
  const scannedCount = rows.length;
  const withBarHistoryCount = rows.filter((r) => r.metrics.barCount >= 20).length;
  const coveragePct = totalCatalogSymbols > 0 ? Math.min(100, (scannedCount / totalCatalogSymbols) * 100) : 0;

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

  for (const row of rows) {
    const m = row.metrics;
    regimeCounts[m.regime] = (regimeCounts[m.regime] || 0) + 1;

    const chg = m.change24hPct ?? m.priceChangePct;
    if (chg != null) {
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
    if (m.atrPct != null) atrList.push(m.atrPct);
    if (m.relativeVolume != null) relVolList.push(m.relativeVolume);
    if (m.quoteVolume != null && m.quoteVolume > 0) qVols.push(m.quoteVolume);

    const qEntry = byQuote.get(m.quoteAsset) || { count: 0, adv: 0, chgTot: 0 };
    qEntry.count++;
    if (chg != null) {
      qEntry.chgTot++;
      if (chg > 0) qEntry.adv++;
    }
    byQuote.set(m.quoteAsset, qEntry);
  }

  qVols.sort((a, b) => b - a);
  const totalQVol = qVols.reduce((s, v) => s + v, 0);
  const top5QVol = qVols.slice(0, 5).reduce((s, v) => s + v, 0);
  const topVolumeSharePct = totalQVol > 0 ? (top5QVol / totalQVol) * 100 : null;

  const rankedByChg = rows
    .filter((r) => (r.metrics.change24hPct ?? r.metrics.perfLookbackPct) != null)
    .map((r) => ({
      symbol: r.metrics.symbol,
      marketType: r.metrics.marketType,
      chgPct: r.metrics.change24hPct ?? r.metrics.perfLookbackPct,
      score: r.score.overallScore,
    }))
    .sort((a, b) => (b.chgPct ?? -Infinity) - (a.chgPct ?? -Infinity));

  const warnings: string[] = [];
  if (scannedCount < 15) {
    warnings.push(`Small sample (${scannedCount} instruments) — do NOT interpret as complete market-wide breadth.`);
  }
  if (withBarHistoryCount < scannedCount * 0.5 && scannedCount > 0) {
    warnings.push(`Only ${withBarHistoryCount}/${scannedCount} instruments have ≥ 20 loaded bars for EMA/ATR/regime breadth.`);
  }
  if (rows.some((r) => r.metrics.isSynthetic)) {
    warnings.push('Breadth contains synthetic demo instruments (non-live).');
  }
  if (totalCatalogSymbols > scannedCount) {
    warnings.push(`Resource cap scanned ${scannedCount} of ${totalCatalogSymbols} catalog symbols (${coveragePct.toFixed(0)}%).`);
  }

  return {
    universeLabel,
    totalCatalogSymbols,
    scannedCount,
    withBarHistoryCount,
    coveragePct,
    advancingCount,
    decliningCount,
    unchangedCount,
    newHighsCount,
    newLowsCount,
    pctAboveEma20: ema20Tot > 0 ? (ema20Yes / ema20Tot) * 100 : null,
    pctAboveEma50: ema50Tot > 0 ? (ema50Yes / ema50Tot) * 100 : null,
    pctAboveEma200: ema200Tot > 0 ? (ema200Yes / ema200Tot) * 100 : null,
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
    completenessNote: `Computed over ${scannedCount} scanned instruments (${withBarHistoryCount} with ≥ 20 bars) from ${totalCatalogSymbols} available in catalog.`,
    warnings,
  };
}

export function computeCrossMarketCorrelations(params: {
  entries: Array<{ key: string; symbol: string; marketType: string; bars: Bar[] }>;
  lookbackBars: number;
  maxInstruments?: number;
}): CorrelationPair[] {
  const { entries, lookbackBars, maxInstruments = 10 } = params;
  const usable = entries.filter((e) => e.bars.length >= 12).slice(0, maxInstruments);
  const pairs: CorrelationPair[] = [];

  for (let i = 0; i < usable.length; i++) {
    for (let j = i + 1; j < usable.length; j++) {
      const a = usable[i];
      const b = usable[j];
      const res = alignAndCorrelate(a.bars, b.bars, lookbackBars);
      let sessionWarning: string | null = null;
      if (res.overlap < 10) sessionWarning = `Insufficient aligned overlap (${res.overlap} bars; min 10 required).`;
      else if (a.marketType !== b.marketType) {
        sessionWarning = `Cross-market pair (${a.marketType} vs ${b.marketType}) — verify trading hours/settlement.`;
      }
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
  return pairs;
}
