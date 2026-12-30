import { DRAWING_ENTRIES } from './domains/drawings.ts';
import { INDICATOR_ENTRIES } from './domains/indicators.ts';
import { MARKET_STRUCTURE_ENTRIES } from './domains/marketStructure.ts';
import { MULTI_TIMEFRAME_ENTRIES } from './domains/multiTimeframe.ts';
import { PRICE_ACTION_ENTRIES } from './domains/priceAction.ts';
import { QUANTITATIVE_RESEARCH_ENTRIES } from './domains/quantitativeResearch.ts';
import { STRATEGY_RESEARCH_ENTRIES } from './domains/strategyResearch.ts';
import { TECHNICAL_ANALYSIS_ENTRIES } from './domains/technicalAnalysis.ts';
import { TERMINAL_ARCHITECTURE_ENTRIES } from './domains/terminalArchitecture.ts';
import { VOLUME_ORDER_FLOW_ENTRIES } from './domains/volumeOrderFlow.ts';
import { KnowledgeRetriever, type RetrievalOptions } from './retrieval.ts';
import { KNOWLEDGE_DOMAINS, KNOWLEDGE_SOURCES, KNOWLEDGE_SOURCE_MAP } from './sources.ts';
import type { KnowledgeDomainId, KnowledgeEntry, KnowledgeRagPacket, RetrievedKnowledgeHit } from './types.ts';

export * from './types.ts';
export * from './sources.ts';
export * from './specialists.ts';
export * from './evidenceFramework.ts';
export * from './retrieval.ts';

export const KNOWLEDGE_BASE: KnowledgeEntry[] = [
  ...TECHNICAL_ANALYSIS_ENTRIES,
  ...INDICATOR_ENTRIES,
  ...MARKET_STRUCTURE_ENTRIES,
  ...PRICE_ACTION_ENTRIES,
  ...DRAWING_ENTRIES,
  ...VOLUME_ORDER_FLOW_ENTRIES,
  ...QUANTITATIVE_RESEARCH_ENTRIES,
  ...MULTI_TIMEFRAME_ENTRIES,
  ...STRATEGY_RESEARCH_ENTRIES,
  ...TERMINAL_ARCHITECTURE_ENTRIES,
];

export const KNOWLEDGE_ENTRY_MAP: Record<string, KnowledgeEntry> = Object.fromEntries(
  KNOWLEDGE_BASE.map((entry) => [entry.id, entry])
);

const defaultRetriever = new KnowledgeRetriever(KNOWLEDGE_BASE);

export function retrieveKnowledge(query: string, options?: RetrievalOptions): RetrievedKnowledgeHit[] {
  return defaultRetriever.search(query, options);
}

export function buildKnowledgeRagPacket(query: string, options?: RetrievalOptions): KnowledgeRagPacket {
  return defaultRetriever.buildRagPacket(query, options);
}

export function clearKnowledgeCache(): void {
  defaultRetriever.clearCache();
}

export function getKnowledgeEntriesByDomain(domainId: KnowledgeDomainId): KnowledgeEntry[] {
  return KNOWLEDGE_BASE.filter((entry) => entry.domain === domainId);
}

export function lookupIndicatorKnowledge(indicatorId: string): KnowledgeEntry[] {
  const norm = indicatorId.trim().toLowerCase();
  return KNOWLEDGE_BASE.filter((entry) =>
    entry.relatedIndicatorIds?.some((id) => id.toLowerCase() === norm)
  );
}

export function lookupDrawingKnowledge(toolId: string): KnowledgeEntry[] {
  const norm = toolId.trim().toLowerCase();
  return KNOWLEDGE_BASE.filter((entry) =>
    entry.relatedDrawingTools?.some((id) => id.toLowerCase() === norm)
  );
}

export function getKnowledgeStats(): {
  totalEntries: number;
  totalSources: number;
  totalDomains: number;
  countsByDomain: Record<KnowledgeDomainId, number>;
} {
  const counts = Object.fromEntries(KNOWLEDGE_DOMAINS.map((d) => [d.id, 0])) as Record<KnowledgeDomainId, number>;
  for (const entry of KNOWLEDGE_BASE) {
    counts[entry.domain] = (counts[entry.domain] ?? 0) + 1;
  }
  return {
    totalEntries: KNOWLEDGE_BASE.length,
    totalSources: KNOWLEDGE_SOURCES.length,
    totalDomains: KNOWLEDGE_DOMAINS.length,
    countsByDomain: counts,
  };
}

export function getSourceMetadata(sourceId: string) {
  return KNOWLEDGE_SOURCE_MAP[sourceId];
}
