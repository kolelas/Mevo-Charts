/**
 * MEVO CHARTS AI — Knowledge Centre (10 Domains A–J) & Intelligence Hub Learning
 */

import type { FeatureLearningPackage } from '../types.ts';

export const KNOWLEDGE_INTELLIGENCE_LEARNING_PACKAGE: FeatureLearningPackage = {
  id: 'learn_knowledge_and_intelligence_hub',
  title: 'Knowledge Centre 10 Domains, Verified Citations & Intelligence Hub Research Packages',
  moduleId: 'knowledge_centre',
  featureIds: [
    'knowledge.centre_and_domains',
    'intelligence.hub_and_packages',
  ],
  skillIds: ['validation_quality_auditor', 'multi_asset_market_intelligence', 'mevo_software_engineering'],
  learningResourceIds: ['src_mevo_architecture', 'src_cmt_bok', 'src_nist_ai_rmf'],
  triggerKeywords: [
    'knowledge centre',
    'knowledge center',
    'knowledge domain',
    'methodology',
    'citation',
    'source docs',
    'intelligence hub',
    'research package',
    'evidence package',
    'cmt',
    'afml',
    'nist',
  ],
  summary:
    'Covers KnowledgeCentreModal (10 domains A–J, curated KNOWLEDGE_SOURCES citations, injection-sanitized RAG retrieval) and IntelligenceHubModal (`mevo_intelligence_packages_v1`, cross-market evidence snapshots & data quality inspection).',
  workflowChecklist: [
    'Use `query_knowledge_centre` when grounding explanations in Domain A–J institutional methodologies or MEVO architecture docs.',
    'Use `inspect_intelligence_hub` to read persisted research packages rather than inventing saved digests.',
    'Cite only genuine `KNOWLEDGE_SOURCES` IDs/titles present in retrieval results; never fabricate external citations.',
  ],
  parameterGuide: [
    'query_knowledge_centre(query, domain?) and inspect_intelligence_hub(symbol?) are strictly read-only safe tools.',
  ],
  positiveExamples: [
    {
      prompt: 'Check the Intelligence Hub for any saved BTC research packages.',
      expectedOutcome: 'Invokes inspect_intelligence_hub(symbol="BTC") and summarizes verified stored evidence blocks & quality flags.',
      why: 'Grounds response in persisted package state rather than memory.',
    },
  ],
  negativeAndFailureExamples: [
    {
      prompt: 'Search the live web for breaking SEC press releases and add citations.',
      expectedOutcome: 'Clarifies cleanly that Knowledge Centre queries MEVO’s curated local corpus rather than live open web crawling.',
      why: 'Avoids hallucinating external links.',
    },
  ],
  constraintsAndLimitations: [
    'Curated offline Knowledge Centre corpus does not crawl live external websites.',
    'Intelligence Hub packages reflect the timestamp when they were generated.',
  ],
  compactPromptSnippet:
    'KNOWLEDGE & INTELLIGENCE HUB: Query curated 10-domain corpus via query_knowledge_centre and saved evidence snapshots via inspect_intelligence_hub. Cite only authentic KNOWLEDGE_SOURCES; disclose snapshot age and quality warnings honestly.',
};
