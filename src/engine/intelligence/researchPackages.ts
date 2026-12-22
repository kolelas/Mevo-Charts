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

export function importResearchPackagesJson(
  existing: ResearchPackageRecord[],
  rawJson: string
): { packages: ResearchPackageRecord[]; imported: number; skipped: number; error?: string } {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    const rawList = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed.packages)
        ? parsed.packages
        : [];
    if (!rawList.length) return { packages: existing, imported: 0, skipped: 0, error: 'No packages array found.' };
    const ids = new Set(existing.map((p) => p.id));
    const added: ResearchPackageRecord[] = [];
    let skipped = 0;
    for (const item of rawList) {
      if (!item || typeof item !== 'object' || typeof (item as Record<string, unknown>).id !== 'string') continue;
      const rec = item as ResearchPackageRecord;
      if (ids.has(rec.id)) {
        skipped++;
        continue;
      }
      ids.add(rec.id);
      added.push({ ...rec, schemaVersion: INTELLIGENCE_SCHEMA_VERSION });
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
