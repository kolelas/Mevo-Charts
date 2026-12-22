// src/engine/intelligence/researchPackages.ts
// MEVO CHARTS — Batch 10: Reproducible Research Packages & Institutional Markdown Reports

import { INTELLIGENCE_SCHEMA_VERSION, type ResearchPackageRecord } from './types';

export const RESEARCH_PACKAGES_KEY = 'mevo_research_packages_v1';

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

export function loadResearchPackages(): { packages: ResearchPackageRecord[]; warning: string | null } {
  const store = safeStorage();
  if (!store) return { packages: [], warning: 'localStorage unavailable.' };
  try {
    const raw = store.getItem(RESEARCH_PACKAGES_KEY);
    if (!raw) return { packages: [], warning: null };
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { packages: [], warning: 'Research package store invalid; ignored.' };
    const valid = parsed.filter((p) => p && typeof p.id === 'string' && typeof p.title === 'string') as ResearchPackageRecord[];
    return { packages: valid, warning: null };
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
): { packages: ResearchPackageRecord[]; imported: number; skipped: number; error?: string } {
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
      : parsed && typeof parsed === 'object' && Array.isArray(parsed.packages)
        ? parsed.packages
        : [];
    if (!rawList.length) return { packages: existing, imported: 0, skipped: 0, error: 'No packages array found.' };
    const ids = new Set(existing.map((p) => p.id));
    const added: ResearchPackageRecord[] = [];
    let skipped = 0;
    for (const item of rawList) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        skipped++;
        continue;
      }
      const obj = item as Record<string, unknown>;
      if (
        typeof obj.id !== 'string' ||
        !obj.id.trim() ||
        typeof obj.title !== 'string' ||
        !obj.title.trim() ||
        typeof obj.symbol !== 'string' ||
        !obj.symbol.trim()
      ) {
        skipped++;
        continue;
      }
      const rec = obj as unknown as ResearchPackageRecord;
      if (ids.has(rec.id)) {
        skipped++;
        continue;
      }
      ids.add(rec.id);
      added.push({
        ...rec,
        timeframes: Array.isArray(rec.timeframes) ? rec.timeframes : ['1h'],
        indicators: Array.isArray(rec.indicators) ? rec.indicators : [],
        replaySessionIds: Array.isArray(rec.replaySessionIds) ? rec.replaySessionIds : [],
        journalTradeIds: Array.isArray(rec.journalTradeIds) ? rec.journalTradeIds : [],
        evidenceIds: Array.isArray(rec.evidenceIds) ? rec.evidenceIds : [],
        limitations: Array.isArray(rec.limitations) ? rec.limitations : [],
        schemaVersion: INTELLIGENCE_SCHEMA_VERSION,
      });
    }
    return { packages: [...added, ...existing], imported: added.length, skipped };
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
