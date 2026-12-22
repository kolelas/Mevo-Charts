// src/engine/intelligence/evidence.ts
// MEVO CHARTS — Batch 10: Central MEVO Evidence Engine & Traceable Provenance Store

import { computeDatasetFingerprint } from '../quant/lab/storage';
import type { AdapterMeta, Bar, MarketType, Timeframe } from '../../types/mevo';
import {
  INTELLIGENCE_SCHEMA_VERSION,
  type DataQualityState,
  type EvidenceCategory,
  type EvidenceFilter,
  type EvidenceProvenance,
  type EvidenceRecord,
} from './types';

export const EVIDENCE_STORAGE_KEY = 'mevo_evidence_records_v1';
export const MAX_EVIDENCE_RECORDS = 400;

export const PROVENANCE_LABELS: Record<EvidenceProvenance, string> = {
  raw_market_data: 'Raw Market Data',
  local_historical: 'Local Historical Data',
  calculated_indicator: 'Calculated Indicator',
  derived_metric: 'Derived Analytical Metric',
  ai_interpretation: 'AI Interpretation (Draft)',
  user_observation: 'User Observation',
};

export const CATEGORY_LABELS: Record<EvidenceCategory, string> = {
  price_volume: 'Price & Volume',
  technical_indicator: 'Technical Indicator',
  market_structure: 'Market Structure',
  order_flow: 'Order Flow',
  liquidity: 'Liquidity',
  market_breadth: 'Market Breadth',
  cross_market: 'Cross-Market',
  economic_event: 'Economic Event',
  fundamental: 'Fundamental',
  strategy_backtest: 'Strategy / Backtest',
  replay_observation: 'Replay Observation',
};

function safeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    return null;
  }
  return null;
}

export function generateEvidenceId(prefix = 'evd'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function loadEvidenceRecords(): { records: EvidenceRecord[]; warning: string | null } {
  const store = safeStorage();
  if (!store) return { records: [], warning: 'Browser localStorage unavailable.' };
  try {
    const raw = store.getItem(EVIDENCE_STORAGE_KEY);
    if (!raw) return { records: [], warning: null };
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { records: [], warning: 'Evidence store malformed; not overwritten.' };
    const valid = parsed.filter(
      (r) =>
        r &&
        typeof r.id === 'string' &&
        typeof r.symbol === 'string' &&
        typeof r.provenance === 'string' &&
        typeof r.derivedResult === 'string'
    ) as EvidenceRecord[];
    return {
      records: valid,
      warning: valid.length !== parsed.length ? `Skipped ${parsed.length - valid.length} malformed evidence record(s).` : null,
    };
  } catch (err) {
    return {
      records: [],
      warning: err instanceof Error ? err.message : 'Failed to load evidence records.',
    };
  }
}

export function saveEvidenceRecords(
  records: EvidenceRecord[]
): { ok: boolean; error?: string; warning?: string; trimmedCount?: number } {
  const store = safeStorage();
  if (!store) return { ok: false, error: 'localStorage is unavailable.' };
  try {
    const trimmedCount = Math.max(0, records.length - MAX_EVIDENCE_RECORDS);
    const trimmed = records.slice(0, MAX_EVIDENCE_RECORDS);
    store.setItem(EVIDENCE_STORAGE_KEY, JSON.stringify(trimmed));
    return {
      ok: true,
      ...(trimmedCount > 0
        ? {
            trimmedCount,
            warning: `Evidence archive stores the latest ${MAX_EVIDENCE_RECORDS} records (${trimmedCount} older record(s) omitted from browser storage).`,
          }
        : {}),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Evidence storage quota error: ${err.message}` : 'Evidence storage quota error.',
    };
  }
}

export function archiveAndPruneEvidenceRecords(
  records: EvidenceRecord[],
  keepCount: number = MAX_EVIDENCE_RECORDS
): {
  kept: EvidenceRecord[];
  omittedCount: number;
  archiveJson: string;
} {
  const safeKeep = Math.max(0, Math.floor(keepCount));
  const archiveJson = exportEvidenceJson(records);
  const kept = records.slice(0, safeKeep);
  const omittedCount = Math.max(0, records.length - kept.length);
  return { kept, omittedCount, archiveJson };
}

export function buildDatasetEvidenceRecord(params: {
  category: EvidenceCategory;
  provenance: EvidenceProvenance;
  title: string;
  symbol: string;
  marketType: MarketType;
  timeframe: Timeframe;
  meta: AdapterMeta;
  bars: Bar[];
  qualityState: DataQualityState;
  calculationOrIndicator: string;
  parameters: Record<string, string | number | boolean | null>;
  rawObservations: string[];
  derivedResult: string;
  confidenceLimitations: string[];
  associatedSessionId?: string;
  associatedAiRunId?: string;
  tags?: string[];
}): EvidenceRecord {
  const {
    category,
    provenance,
    title,
    symbol,
    marketType,
    timeframe,
    meta,
    bars,
    qualityState,
    calculationOrIndicator,
    parameters,
    rawObservations,
    derivedResult,
    confidenceLimitations,
    associatedSessionId,
    associatedAiRunId,
    tags = [],
  } = params;

  const nowMs = Date.now();
  const firstTs = bars.length ? bars[0].t : nowMs;
  const lastTs = bars.length ? bars[bars.length - 1].t : nowMs;
  const fp = bars.length
    ? computeDatasetFingerprint(bars, {
        provider: meta.provider,
        marketType,
        symbol,
        timeframe,
        sourceKind:
          marketType === 'synthetic'
            ? 'synthetic'
            : marketType === 'csv'
              ? 'imported'
              : meta.wsConnected
                ? 'live'
                : 'historical',
      })
    : undefined;

  const rangeLabel = bars.length
    ? `${new Date(firstTs).toISOString().slice(0, 16).replace('T', ' ')} → ${new Date(lastTs).toISOString().slice(0, 16).replace('T', ' ')} UTC (${bars.length} bars)`
    : 'No historical bars loaded';

  return {
    id: generateEvidenceId('evd'),
    schemaVersion: INTELLIGENCE_SCHEMA_VERSION,
    category,
    provenance,
    title,
    symbol,
    marketType,
    provider: meta.provider || 'Unknown Provider',
    sourceDataset: `${meta.exchange || 'Unknown'}:${symbol}:${marketType.toUpperCase()}:${timeframe}`,
    sourceTimestampMs: lastTs,
    retrievalTimestampMs: nowMs,
    timeframe,
    historicalRangeLabel: rangeLabel,
    dataFreshnessMs: bars.length ? Math.max(0, nowMs - lastTs) : null,
    qualityState,
    calculationOrIndicator,
    parameters,
    rawObservations,
    derivedResult,
    confidenceLimitations,
    associatedSessionId,
    associatedAiRunId,
    datasetFingerprint: fp,
    tags,
    createdAt: new Date(nowMs).toISOString(),
  };
}

export function filterEvidenceRecords(
  records: EvidenceRecord[],
  filter: EvidenceFilter
): EvidenceRecord[] {
  const q = filter.search.trim().toLowerCase();
  const sym = filter.symbol.trim().toUpperCase();
  const prov = filter.provider.trim().toLowerCase();
  const fromMs = filter.dateFrom ? Date.parse(filter.dateFrom) : null;
  const toMs = filter.dateTo ? Date.parse(filter.dateTo) + 86_400_000 : null;

  return records.filter((r) => {
    if (filter.category !== 'ALL' && r.category !== filter.category) return false;
    if (filter.provenance !== 'ALL' && r.provenance !== filter.provenance) return false;
    if (sym && !r.symbol.toUpperCase().includes(sym)) return false;
    if (prov && !r.provider.toLowerCase().includes(prov)) return false;
    if (fromMs != null && Number.isFinite(fromMs) && r.sourceTimestampMs < fromMs) return false;
    if (toMs != null && Number.isFinite(toMs) && r.sourceTimestampMs > toMs) return false;
    if (q) {
      const hay = [
        r.id,
        r.title,
        r.symbol,
        r.provider,
        r.calculationOrIndicator,
        r.derivedResult,
        r.rawObservations.join(' '),
        r.tags.join(' '),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function exportEvidenceJson(records: EvidenceRecord[]): string {
  return JSON.stringify(
    {
      format: 'mevo_evidence_bundle',
      schemaVersion: INTELLIGENCE_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      count: records.length,
      records,
    },
    null,
    2
  );
}

export function exportEvidenceCsv(records: EvidenceRecord[]): string {
  const headers = [
    'id',
    'category',
    'provenance',
    'symbol',
    'marketType',
    'timeframe',
    'provider',
    'sourceTimestamp',
    'qualityState',
    'calculation',
    'derivedResult',
    'datasetFingerprint',
    'limitations',
  ];
  const esc = (v: unknown) => {
    let s = String(v ?? '');
    if (/^[\t\r ]*[=+@\t\r]|^[\t\r ]*-(?![0-9]+(?:\.[0-9]+)?$)/.test(s)) {
      s = `'${s}`;
    }
    return `"${s.replace(/"/g, '""')}"`;
  };
  const rows = records.map((r) =>
    [
      r.id,
      r.category,
      r.provenance,
      r.symbol,
      r.marketType,
      r.timeframe,
      r.provider,
      new Date(r.sourceTimestampMs).toISOString(),
      r.qualityState,
      r.calculationOrIndicator,
      r.derivedResult,
      r.datasetFingerprint || '',
      r.confidenceLimitations.join('; '),
    ]
      .map(esc)
      .join(',')
  );
  return [headers.join(','), ...rows].join('\n');
}
