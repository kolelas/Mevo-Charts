// src/engine/intelligence/researchPackages.ts
// MEVO CHARTS — Batch 10: Reproducible Research Packages & Institutional Markdown Reports

import type { IndicatorConfig, MarketType, Timeframe } from '../../types/mevo';
import {
  INTELLIGENCE_SCHEMA_VERSION,
  type DataQualityState,
  type RegimeLabel,
  type ResearchPackageRecord,
} from './types';

export const RESEARCH_PACKAGES_KEY = 'mevo_research_packages_v1';

const VALID_PACKAGE_STATUSES = new Set(['active', 'archived']);
const VALID_MARKET_TYPES = new Set<MarketType>(['spot', 'usdm', 'coinm', 'synthetic', 'csv']);
const VALID_TIMEFRAMES = new Set<Timeframe>([
  '1s', '1m', '2m', '3m', '5m', '10m', '15m', '30m', '45m',
  '1h', '90m', '2h', '4h', '6h', '8h', '12h',
  '1d', '2d', '3d', '1w', '10d', '1mo',
]);
const VALID_QUALITY_STATES = new Set<DataQualityState>([
  'verified', 'available', 'delayed', 'stale', 'incomplete', 'unavailable', 'conflicting', 'unknown',
]);
const VALID_REGIME_LABELS = new Set<RegimeLabel>([
  'trending_up', 'trending_down', 'range_bound', 'high_volatility', 'low_volatility',
  'breakout', 'compression', 'expansion', 'transition_uncertain', 'insufficient_data',
]);
const VALID_REPRODUCIBILITY_STATUSES = new Set([
  'exact_fingerprint', 'partial_live_feed', 'metadata_only',
]);

function safeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    return null;
  }
  return null;
}

export function generatePackageId(): string {
  return `pkg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function isNonEmptyString(val: unknown): val is string {
  return typeof val === 'string' && val.trim().length > 0;
}

function isStringArray(val: unknown): val is string[] {
  return Array.isArray(val) && val.every((x) => typeof x === 'string');
}

function isValidIsoTimestamp(val: unknown): val is string {
  return isNonEmptyString(val) && Number.isFinite(Date.parse(val));
}

function validateIndicatorConfig(item: unknown): IndicatorConfig | null {
  if (!isPlainObject(item)) return null;
  if (!isNonEmptyString(item.uid) || !isNonEmptyString(item.id)) return null;
  if (typeof item.period !== 'number' || !Number.isFinite(item.period) || item.period < 0) return null;
  if (!isNonEmptyString(item.color) || typeof item.visible !== 'boolean') return null;
  const width = item.width === undefined ? 1.4 : item.width;
  if (typeof width !== 'number' || !Number.isFinite(width) || width <= 0) return null;

  let cleanParams: Record<string, number | string | boolean> | undefined;
  if (item.params !== undefined) {
    if (!isPlainObject(item.params)) return null;
    cleanParams = {};
    for (const [k, v] of Object.entries(item.params)) {
      if (typeof v !== 'string' && (typeof v !== 'number' || !Number.isFinite(v)) && typeof v !== 'boolean') {
        return null;
      }
      cleanParams[k] = v;
    }
  }

  if (item.kind !== undefined && item.kind !== 'builtin' && item.kind !== 'mevo-script') return null;
  if (item.scriptId !== undefined && typeof item.scriptId !== 'string') return null;
  if (item.scriptName !== undefined && typeof item.scriptName !== 'string') return null;
  if (item.scriptSource !== undefined && typeof item.scriptSource !== 'string') return null;
  if (item.scriptLangVersion !== undefined && typeof item.scriptLangVersion !== 'string') return null;
  if (item.scriptOverlay !== undefined && typeof item.scriptOverlay !== 'boolean') return null;

  return {
    uid: item.uid,
    id: item.id,
    period: item.period,
    color: item.color,
    width,
    visible: item.visible,
    ...(cleanParams !== undefined ? { params: cleanParams } : {}),
    ...(item.kind !== undefined ? { kind: item.kind } : {}),
    ...(item.scriptId !== undefined ? { scriptId: item.scriptId } : {}),
    ...(item.scriptName !== undefined ? { scriptName: item.scriptName } : {}),
    ...(item.scriptSource !== undefined ? { scriptSource: item.scriptSource } : {}),
    ...(item.scriptLangVersion !== undefined ? { scriptLangVersion: item.scriptLangVersion } : {}),
    ...(item.scriptOverlay !== undefined ? { scriptOverlay: item.scriptOverlay } : {}),
  };
}

export function validateResearchPackageRecord(
  raw: unknown
): { ok: true; record: ResearchPackageRecord } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'package entry must be a JSON object' };
  }

  const obj = raw;
  if (!isNonEmptyString(obj.id)) return { ok: false, error: 'missing or empty "id"' };
  if (typeof obj.schemaVersion !== 'number' || !Number.isInteger(obj.schemaVersion) || obj.schemaVersion < 1) {
    return { ok: false, error: 'invalid "schemaVersion" (must be integer >= 1)' };
  }
  if (!isNonEmptyString(obj.title)) return { ok: false, error: 'missing or empty "title"' };
  if (typeof obj.description !== 'string') return { ok: false, error: 'missing or invalid "description"' };
  if (typeof obj.status !== 'string' || !VALID_PACKAGE_STATUSES.has(obj.status)) {
    return { ok: false, error: 'invalid "status" (expected active | archived)' };
  }
  if (!isNonEmptyString(obj.symbol)) return { ok: false, error: 'missing or empty "symbol"' };
  if (!isNonEmptyString(obj.exchange)) return { ok: false, error: 'missing or empty "exchange"' };
  if (typeof obj.marketType !== 'string' || !VALID_MARKET_TYPES.has(obj.marketType as MarketType)) {
    return { ok: false, error: 'invalid "marketType"' };
  }
  if (
    !Array.isArray(obj.timeframes) ||
    obj.timeframes.length === 0 ||
    !obj.timeframes.every((tf) => typeof tf === 'string' && VALID_TIMEFRAMES.has(tf as Timeframe))
  ) {
    return { ok: false, error: 'invalid "timeframes" (must be non-empty array of supported Timeframe codes)' };
  }
  if (!isNonEmptyString(obj.historicalPeriodLabel)) {
    return { ok: false, error: 'missing or empty "historicalPeriodLabel"' };
  }
  if (!isNonEmptyString(obj.providerIdentity)) {
    return { ok: false, error: 'missing or empty "providerIdentity"' };
  }
  if (!isNonEmptyString(obj.datasetFingerprint)) {
    return { ok: false, error: 'missing or empty "datasetFingerprint"' };
  }
  if (
    typeof obj.dataQualityState !== 'string' ||
    !VALID_QUALITY_STATES.has(obj.dataQualityState as DataQualityState)
  ) {
    return { ok: false, error: 'invalid "dataQualityState"' };
  }
  if (typeof obj.dataQualitySummary !== 'string') {
    return { ok: false, error: 'missing or invalid "dataQualitySummary"' };
  }
  if (!Array.isArray(obj.indicators)) {
    return { ok: false, error: '"indicators" must be an array' };
  }
  const validatedIndicators: IndicatorConfig[] = [];
  for (let i = 0; i < obj.indicators.length; i++) {
    const ind = validateIndicatorConfig(obj.indicators[i]);
    if (!ind) {
      return { ok: false, error: `invalid indicator entry at indicators[${i}]` };
    }
    validatedIndicators.push(ind);
  }

  const optionalConfigKeys = [
    'strategyConfig',
    'backtestConfig',
    'optimizationConfig',
    'monteCarloConfig',
    'walkForwardConfig',
    'portfolioSettings',
  ] as const;
  for (const key of optionalConfigKeys) {
    if (obj[key] !== undefined && !isPlainObject(obj[key])) {
      return { ok: false, error: `invalid "${key}" (must be an object if provided)` };
    }
  }

  if (!isStringArray(obj.replaySessionIds)) {
    return { ok: false, error: '"replaySessionIds" must be an array of strings' };
  }
  if (!isStringArray(obj.journalTradeIds)) {
    return { ok: false, error: '"journalTradeIds" must be an array of strings' };
  }
  if (typeof obj.regimeSummary !== 'string') {
    return { ok: false, error: 'missing or invalid "regimeSummary"' };
  }
  if (
    typeof obj.regimePrimaryLabel !== 'string' ||
    !VALID_REGIME_LABELS.has(obj.regimePrimaryLabel as RegimeLabel)
  ) {
    return { ok: false, error: 'invalid "regimePrimaryLabel"' };
  }
  if (!isStringArray(obj.evidenceIds)) {
    return { ok: false, error: '"evidenceIds" must be an array of strings' };
  }
  if (
    typeof obj.evidenceSnapshotCount !== 'number' ||
    !Number.isInteger(obj.evidenceSnapshotCount) ||
    obj.evidenceSnapshotCount < 0
  ) {
    return { ok: false, error: 'invalid "evidenceSnapshotCount" (must be integer >= 0)' };
  }
  if (typeof obj.annotationsSummary !== 'string') {
    return { ok: false, error: 'missing or invalid "annotationsSummary"' };
  }
  if (typeof obj.aiAnalysisSummary !== 'string') {
    return { ok: false, error: 'missing or invalid "aiAnalysisSummary"' };
  }
  if (typeof obj.conclusions !== 'string') {
    return { ok: false, error: 'missing or invalid "conclusions"' };
  }
  if (!isStringArray(obj.limitations)) {
    return { ok: false, error: '"limitations" must be an array of strings' };
  }
  if (!isStringArray(obj.tags)) {
    return { ok: false, error: '"tags" must be an array of strings' };
  }
  if (
    typeof obj.reproducibilityStatus !== 'string' ||
    !VALID_REPRODUCIBILITY_STATUSES.has(obj.reproducibilityStatus)
  ) {
    return { ok: false, error: 'invalid "reproducibilityStatus"' };
  }
  if (!isValidIsoTimestamp(obj.createdAt)) {
    return { ok: false, error: 'invalid "createdAt" ISO timestamp' };
  }
  if (!isValidIsoTimestamp(obj.updatedAt)) {
    return { ok: false, error: 'invalid "updatedAt" ISO timestamp' };
  }

  return {
    ok: true,
    record: {
      id: obj.id.trim(),
      schemaVersion: INTELLIGENCE_SCHEMA_VERSION,
      title: obj.title.trim(),
      description: obj.description,
      status: obj.status as 'active' | 'archived',
      symbol: obj.symbol.trim(),
      exchange: obj.exchange.trim(),
      marketType: obj.marketType as MarketType,
      timeframes: [...(obj.timeframes as Timeframe[])],
      historicalPeriodLabel: obj.historicalPeriodLabel.trim(),
      providerIdentity: obj.providerIdentity.trim(),
      datasetFingerprint: obj.datasetFingerprint.trim(),
      dataQualityState: obj.dataQualityState as DataQualityState,
      dataQualitySummary: obj.dataQualitySummary,
      indicators: validatedIndicators,
      ...(obj.strategyConfig !== undefined ? { strategyConfig: obj.strategyConfig as Record<string, unknown> } : {}),
      ...(obj.backtestConfig !== undefined ? { backtestConfig: obj.backtestConfig as Record<string, unknown> } : {}),
      ...(obj.optimizationConfig !== undefined ? { optimizationConfig: obj.optimizationConfig as Record<string, unknown> } : {}),
      ...(obj.monteCarloConfig !== undefined ? { monteCarloConfig: obj.monteCarloConfig as Record<string, unknown> } : {}),
      ...(obj.walkForwardConfig !== undefined ? { walkForwardConfig: obj.walkForwardConfig as Record<string, unknown> } : {}),
      ...(obj.portfolioSettings !== undefined ? { portfolioSettings: obj.portfolioSettings as Record<string, unknown> } : {}),
      replaySessionIds: [...obj.replaySessionIds],
      journalTradeIds: [...obj.journalTradeIds],
      regimeSummary: obj.regimeSummary,
      regimePrimaryLabel: obj.regimePrimaryLabel as RegimeLabel,
      evidenceIds: [...obj.evidenceIds],
      evidenceSnapshotCount: obj.evidenceSnapshotCount,
      annotationsSummary: obj.annotationsSummary,
      aiAnalysisSummary: obj.aiAnalysisSummary,
      conclusions: obj.conclusions,
      limitations: [...obj.limitations],
      tags: [...obj.tags],
      reproducibilityStatus: obj.reproducibilityStatus as ResearchPackageRecord['reproducibilityStatus'],
      createdAt: obj.createdAt,
      updatedAt: obj.updatedAt,
    },
  };
}

export function loadResearchPackages(): { packages: ResearchPackageRecord[]; warning: string | null } {
  const store = safeStorage();
  if (!store) return { packages: [], warning: 'localStorage unavailable.' };
  try {
    const raw = store.getItem(RESEARCH_PACKAGES_KEY);
    if (!raw) return { packages: [], warning: null };
    const parsed = sanitizeImportedValue(JSON.parse(raw));
    if (!Array.isArray(parsed)) return { packages: [], warning: 'Research package store invalid; ignored.' };
    const valid: ResearchPackageRecord[] = [];
    for (const item of parsed) {
      const checked = validateResearchPackageRecord(item);
      if (checked.ok) valid.push(checked.record);
    }
    const dropped = parsed.length - valid.length;
    return {
      packages: valid,
      warning: dropped > 0 ? `Skipped ${dropped} malformed stored research package(s).` : null,
    };
  } catch (err) {
    return { packages: [], warning: err instanceof Error ? err.message : 'Failed to load packages.' };
  }
}

export function saveResearchPackages(packages: ResearchPackageRecord[]): { ok: boolean; error?: string } {
  const store = safeStorage();
  if (!store) return { ok: false, error: 'localStorage unavailable.' };
  try {
    store.setItem(RESEARCH_PACKAGES_KEY, JSON.stringify(packages));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Research package storage quota error.' };
  }
}

export function duplicateResearchPackage(source: ResearchPackageRecord): ResearchPackageRecord {
  const now = new Date().toISOString();
  return {
    ...JSON.parse(JSON.stringify(source)),
    id: generatePackageId(),
    title: `${source.title} (Copy)`,
    status: 'active',
    createdAt: now,
    updatedAt: now,
  };
}

export function exportResearchPackageJson(packages: ResearchPackageRecord[]): string {
  return JSON.stringify(
    {
      format: 'mevo_research_packages',
      schemaVersion: INTELLIGENCE_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      count: packages.length,
      packages,
    },
    null,
    2
  );
}

function sanitizeImportedValue(val: unknown): unknown {
  if (Array.isArray(val)) return val.map(sanitizeImportedValue);
  if (val && typeof val === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      clean[k] = sanitizeImportedValue(v);
    }
    return clean;
  }
  return val;
}

export function importResearchPackagesJson(
  existing: ResearchPackageRecord[],
  rawJson: string
): {
  packages: ResearchPackageRecord[];
  imported: number;
  skipped: number;
  validationErrors?: string[];
  error?: string;
} {
  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    return { packages: existing, imported: 0, skipped: 0, error: 'Empty research packages input.' };
  }
  if (rawJson.length > 5 * 1024 * 1024) {
    return { packages: existing, imported: 0, skipped: 0, error: 'Research package bundle exceeds the 5MB limit.' };
  }
  try {
    const parsed = sanitizeImportedValue(JSON.parse(rawJson)) as Record<string, unknown>;
    const rawList = Array.isArray(parsed)
      ? parsed
      : isPlainObject(parsed) && Array.isArray(parsed.packages)
        ? parsed.packages
        : null;
    if (!rawList) {
      return {
        packages: existing,
        imported: 0,
        skipped: 0,
        error: 'Expected a JSON array of research packages or an object with a "packages" array.',
      };
    }
    if (!rawList.length) {
      return { packages: existing, imported: 0, skipped: 0, error: 'No packages found in import payload.' };
    }
    const ids = new Set(existing.map((p) => p.id));
    const added: ResearchPackageRecord[] = [];
    const validationErrors: string[] = [];
    let skipped = 0;

    for (let i = 0; i < rawList.length; i++) {
      const checked = validateResearchPackageRecord(rawList[i]);
      if (!checked.ok) {
        skipped++;
        validationErrors.push(`Entry #${i + 1}: ${checked.error}`);
        continue;
      }
      if (ids.has(checked.record.id)) {
        skipped++;
        validationErrors.push(`Entry #${i + 1} (${checked.record.id}): duplicate package id`);
        continue;
      }
      ids.add(checked.record.id);
      added.push(checked.record);
    }

    if (added.length === 0 && validationErrors.length > 0) {
      return {
        packages: existing,
        imported: 0,
        skipped,
        validationErrors,
        error: `No valid research packages imported (${validationErrors[0]}).`,
      };
    }

    return {
      packages: [...added, ...existing],
      imported: added.length,
      skipped,
      ...(validationErrors.length > 0 ? { validationErrors } : {}),
    };
  } catch (err) {
    return {
      packages: existing,
      imported: 0,
      skipped: 0,
      error: err instanceof Error ? err.message : 'Invalid JSON file.',
    };
  }
}

export function formatResearchPackageMarkdown(pkg: ResearchPackageRecord): string {
  const lines = [
    `# ${pkg.title}`,
    `Package ID: \`${pkg.id}\` | Status: ${pkg.status.toUpperCase()} | Updated: ${pkg.updatedAt}`,
    '',
    '## 1. Research Objective',
    pkg.description || 'No description provided.',
    '',
    '## 2. Instrument & Data Provenance',
    `- **Instrument**: ${pkg.symbol} (${pkg.marketType.toUpperCase()} · ${pkg.exchange})`,
    `- **Timeframes**: ${pkg.timeframes.join(', ')}`,
    `- **Historical Period**: ${pkg.historicalPeriodLabel}`,
    `- **Provider Identity**: ${pkg.providerIdentity}`,
    `- **Dataset Fingerprint**: \`${pkg.datasetFingerprint}\``,
    `- **Reproducibility Scope**: ${pkg.reproducibilityStatus.replace(/_/g, ' ').toUpperCase()}`,
    '',
    '## 3. Data Quality Assessment',
    `- **State**: ${pkg.dataQualityState.toUpperCase()}`,
    `- **Summary**: ${pkg.dataQualitySummary}`,
    '',
    '## 4. Configuration & Regime Context',
    `- **Active Indicators**: ${pkg.indicators.filter((i) => i.visible).map((i) => `${i.id.toUpperCase()}(${i.period || 'auto'})`).join(', ') || 'None'}`,
    `- **Market Regime**: ${pkg.regimePrimaryLabel.replace(/_/g, ' ').toUpperCase()} — ${pkg.regimeSummary}`,
    `- **Linked Replay Sessions**: ${pkg.replaySessionIds.length}`,
    `- **Linked Journal Trades**: ${pkg.journalTradeIds.length}`,
    `- **Linked Evidence Records**: ${pkg.evidenceIds.length}`,
    '',
    '## 5. Findings & AI Analysis Draft',
    pkg.aiAnalysisSummary || 'No AI analysis draft attached.',
    '',
    '## 6. Research Conclusions',
    pkg.conclusions || 'Pending user review and conclusion.',
    '',
    '## 7. Known Limitations',
    ...pkg.limitations.map((l) => `- ${l}`),
  ];
  return lines.join('\n');
}
