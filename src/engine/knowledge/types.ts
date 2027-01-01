/**
 * MEVO Charts Knowledge Centre — Core Schema & Epistemic Contracts
 *
 * Pure TypeScript definitions shared safely across Node/Express (`server/*`),
 * Vite React UI (`src/components/*`), and offline RAG benchmarks.
 */

export type KnowledgeDomainId =
  | 'technical_analysis'
  | 'indicators'
  | 'market_structure'
  | 'price_action'
  | 'drawings'
  | 'volume_order_flow'
  | 'quantitative_research'
  | 'multi_timeframe'
  | 'strategy_research'
  | 'terminal_architecture';

export interface KnowledgeDomainMeta {
  id: KnowledgeDomainId;
  code: string;
  label: string;
  shortLabel: string;
  description: string;
}

export type SpecialistRoleId =
  | 'technical_analysis_specialist'
  | 'indicator_intelligence_specialist'
  | 'market_structure_specialist'
  | 'price_action_specialist'
  | 'drawing_annotation_specialist'
  | 'volume_order_flow_specialist'
  | 'quantitative_research_specialist'
  | 'statistics_hypothesis_specialist'
  | 'multi_timeframe_specialist'
  | 'strategy_research_specialist'
  | 'software_engineering_specialist'
  | 'historical_replay_specialist';

export interface SpecialistRoleMeta {
  id: SpecialistRoleId;
  title: string;
  primaryDomains: KnowledgeDomainId[];
  responsibilities: string[];
  requiredSafeguards: string[];
}

export type SourceVerificationStatus =
  | 'verified_search'
  | 'verified_mevo_source'
  | 'curated_textbook_reference';

export type SourceCategory =
  | 'exchange_spec'
  | 'industry_body'
  | 'platform_doc'
  | 'academic_paper'
  | 'practitioner_reference'
  | 'mevo_codebase';

export interface KnowledgeSource {
  id: string;
  title: string;
  publisherOrAuthor: string;
  sourceUrl: string;
  domainIds: KnowledgeDomainId[];
  category: SourceCategory;
  verificationStatus: SourceVerificationStatus;
  lastVerifiedDate: string;
  reliabilityNotes: string;
  usagePolicyNote: string;
}

export interface KnowledgeEntry {
  id: string;
  domain: KnowledgeDomainId;
  specialistRoles: SpecialistRoleId[];
  title: string;
  summary: string;
  conceptExplanation: string;
  aliases: string[];
  keywords: string[];
  formula?: string;
  defaultParameters?: string;
  mevoImplementationNotes?: string;
  competingConventions?: string;
  commonMisinterpretations: string[];
  limitations: string[];
  relatedEntryIds: string[];
  relatedIndicatorIds?: string[];
  relatedDrawingTools?: string[];
  sourceIds: string[];
  lastUpdated: string;
}

export type EvidenceSupportLevel =
  | 'Strongly supported'
  | 'Partially supported'
  | 'Interpretative'
  | 'Unsupported or unavailable';

export type EpistemicCategory =
  | 'verified_fact'
  | 'calculation'
  | 'chart_observation'
  | 'interpretation'
  | 'unverified_hypothesis'
  | 'unavailable';

export interface RetrievedKnowledgeHit {
  entry: KnowledgeEntry;
  score: number;
  normalizedScore: number;
  matchedTerms: string[];
  expandedTerms: string[];
  sourceTitles: string[];
}

export interface SpecialistRoutingPlan {
  primaryRole: SpecialistRoleMeta;
  secondaryRoles: SpecialistRoleMeta[];
  prioritizedDomains: KnowledgeDomainId[];
  crossChecks: string[];
  conflictResolutionRule: string;
  routingReason: string;
  coordinatedWithSkillId?: string;
  alignmentStatus?: 'aligned' | 'supplemented' | 'fallback';
}

export interface EvidenceAssessment {
  level: EvidenceSupportLevel;
  basisSummary: string;
  epistemicSeparations: Array<{
    category: EpistemicCategory;
    label: string;
    detail: string;
  }>;
  gapsOrLimitations: string[];
  noFabricatedConfidenceRule: string;
}

export interface KnowledgeCitationSummary {
  entryId: string;
  title: string;
  domain: KnowledgeDomainId;
  score: number;
  sourceIds: string[];
  sourceNames: string[];
  relatedIndicatorIds?: string[];
  mevoNote?: string;
}

export interface KnowledgeRagPacket {
  query: string;
  normalizedQuery: string;
  hits: RetrievedKnowledgeHit[];
  citations: KnowledgeCitationSummary[];
  specialistPlan: SpecialistRoutingPlan;
  evidenceAssessment: EvidenceAssessment;
  promptContextBlock: string;
  cacheHit: boolean;
  totalChars: number;
}
