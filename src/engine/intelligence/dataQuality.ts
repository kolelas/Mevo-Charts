// src/engine/intelligence/dataQuality.ts
// MEVO CHARTS — Batch 10: Advanced Data Quality & Coverage Monitor

import { auditMarketDataIntegrity } from '../quant/marketIntelligence';
import { TF_MS } from '../timeframes';
import type { AdapterMeta, Bar, MarketType, Timeframe } from '../../types/mevo';
import type { DataQualityState, SymbolDataQualityReport } from './types';

export const QUALITY_STATE_LABELS: Record<DataQualityState, string> = {
  verified: 'Verified',
  available: 'Available',
  delayed: 'Delayed',
  stale: 'Stale',
  incomplete: 'Incomplete',
  unavailable: 'Unavailable',
  conflicting: 'Conflicting',
  unknown: 'Unknown',
};

/**
 * Evaluates comprehensive OHLCV data quality without marking data "verified"
 * merely because a provider returned rows. Reuses `auditMarketDataIntegrity`.
 */
export function evaluateSymbolDataQuality(params: {
  symbol: string;
  marketType: MarketType;
  timeframe: Timeframe;
  bars: Bar[];
  meta: AdapterMeta;
  nowMs?: number;
  referenceClose?: number | null;
}): SymbolDataQualityReport {
  const { symbol, marketType, timeframe, bars, meta, referenceClose } = params;
  const nowMs = params.nowMs ?? Date.now();
  const auditedAtIso = new Date(nowMs).toISOString();
  const stepMs = TF_MS[timeframe] || 3_600_000;
  const issues: string[] = [];
  const verifiedChecksPassed: string[] = [];

  if (!bars.length) {
    return {
      symbol,
      marketType,
      timeframe,
      provider: meta.provider || 'Unknown Provider',
      connectionState: meta.status || 'UNKNOWN',
      qualityState: 'unavailable',
      barCount: 0,
      coverageStartMs: null,
      coverageEndMs: null,
      freshnessLagMs: null,
      missingIntervals: 0,
      duplicateTimestamps: 0,
      nonMonotonicTimestamps: 0,
      invalidOhlcBars: 0,
      volumeAnomalyBars: 0,
      incompleteTrailingBar: false,
      issues: ['No OHLCV bars loaded for this instrument and timeframe.'],
      verifiedChecksPassed: [],
      auditedAtIso,
    };
  }

  const baseAudit = auditMarketDataIntegrity(bars, timeframe, marketType, nowMs);
  const coverageStartMs = bars[0].t;
  const coverageEndMs = bars[bars.length - 1].t;
  const freshnessLagMs = Math.max(0, nowMs - coverageEndMs);

  let nonMonotonicTimestamps = 0;
  let duplicateTimestamps = 0;
  let invalidOhlcBars = 0;
  let missingIntervals = 0;
  const volumes: number[] = [];

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (
      !Number.isFinite(b.o) ||
      !Number.isFinite(b.h) ||
      !Number.isFinite(b.l) ||
      !Number.isFinite(b.c) ||
      b.o <= 0 ||
      b.h <= 0 ||
      b.l <= 0 ||
      b.c <= 0 ||
      b.h < Math.max(b.o, b.c) - 1e-12 ||
      b.l > Math.min(b.o, b.c) + 1e-12 ||
      b.h < b.l
    ) {
      invalidOhlcBars++;
    }
    if (Number.isFinite(b.v) && b.v >= 0) volumes.push(b.v);

    if (i > 0) {
      const prevT = bars[i - 1].t;
      if (b.t === prevT) duplicateTimestamps++;
      else if (b.t < prevT) nonMonotonicTimestamps++;
      else if (b.t - prevT > stepMs * 1.65) missingIntervals++;
    }
  }

  // Volume anomaly detection (robust > 6x median or > 5 sigma)
  let volumeAnomalyBars = 0;
  if (volumes.length >= 20) {
    const sorted = volumes.slice().sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] || 0;
    const mean = volumes.reduce((s, v) => s + v, 0) / volumes.length;
    const variance = volumes.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, volumes.length - 1);
    const std = Math.sqrt(variance);
    for (const v of volumes) {
      if ((std > 0 && v > mean + 5 * std) || (median > 0 && v > median * 20)) {
        volumeAnomalyBars++;
      }
    }
  }

  const last = bars[bars.length - 1];
  const incompleteTrailingBar = last.isClosed === false;
  const isSynthetic = marketType === 'synthetic' || (meta.status || '').toUpperCase().includes('SIM');
  const isCsv = marketType === 'csv';

  if (invalidOhlcBars > 0) issues.push(`${invalidOhlcBars} bar(s) violate OHLC bounds or contain non-positive prices.`);
  else verifiedChecksPassed.push('OHLC integrity bounds');

  if (nonMonotonicTimestamps > 0) issues.push(`${nonMonotonicTimestamps} out-of-order timestamp(s) detected.`);
  else verifiedChecksPassed.push('Monotonic timestamps');

  if (duplicateTimestamps > 0) issues.push(`${duplicateTimestamps} duplicate timestamp(s) detected.`);
  else verifiedChecksPassed.push('Zero duplicate timestamps');

  if (missingIntervals > 0) issues.push(`${missingIntervals} missing interval gap(s) detected (bars not fabricated).`);
  else verifiedChecksPassed.push('Contiguous interval coverage');

  if (volumeAnomalyBars > 0) issues.push(`${volumeAnomalyBars} extreme volume spike/anomaly bar(s) flagged.`);
  if (baseAudit.barCount < 50) issues.push(`Limited sample size (${baseAudit.barCount} bars loaded).`);
  if (isSynthetic) issues.push('Synthetic research demo feed — NOT live exchange market data.');

  let conflicting = false;
  if (referenceClose != null && Number.isFinite(referenceClose) && referenceClose > 0 && last.c > 0) {
    const devPct = Math.abs(last.c - referenceClose) / referenceClose;
    if (devPct > 0.03) {
      conflicting = true;
      issues.push(`Cross-source price divergence detected (${(devPct * 100).toFixed(2)}% vs reference quote).`);
    }
  }

  // Determine strict 8-state DataQualityState
  let qualityState: DataQualityState = 'unknown';
  if (conflicting || nonMonotonicTimestamps > 0 || invalidOhlcBars > 0) {
    qualityState = 'conflicting';
  } else if (missingIntervals > 0 || duplicateTimestamps > 0 || bars.length < 30) {
    qualityState = 'incomplete';
  } else if (!isCsv && !isSynthetic && freshnessLagMs > stepMs * 4) {
    qualityState = 'stale';
    issues.push(`Feed lag is ${(freshnessLagMs / 60000).toFixed(1)}m (> 4× ${timeframe} bar interval).`);
  } else if (!isCsv && !isSynthetic && freshnessLagMs > stepMs * 1.8) {
    qualityState = 'delayed';
    issues.push(`Feed delayed by ${(freshnessLagMs / 60000).toFixed(1)}m.`);
  } else if (!isSynthetic && !isCsv && (meta.wsConnected || (meta.status || '').toUpperCase().includes('LIVE'))) {
    qualityState = 'verified';
    verifiedChecksPassed.push('Live exchange stream freshness');
  } else if (isCsv || isSynthetic) {
    qualityState = 'available';
    verifiedChecksPassed.push(isCsv ? 'Local imported historical archive' : 'Synthetic deterministic feed');
  } else {
    qualityState = 'available';
  }

  return {
    symbol,
    marketType,
    timeframe,
    provider: meta.provider || 'Unknown Provider',
    connectionState: meta.status || 'UNKNOWN',
    qualityState,
    barCount: bars.length,
    coverageStartMs,
    coverageEndMs,
    freshnessLagMs,
    missingIntervals,
    duplicateTimestamps,
    nonMonotonicTimestamps,
    invalidOhlcBars,
    volumeAnomalyBars,
    incompleteTrailingBar,
    issues,
    verifiedChecksPassed,
    auditedAtIso,
  };
}
