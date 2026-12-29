/**
 * MEVO CHARTS AI — Modular Skill System Schema & Epistemic Contracts (Batch 4)
 *
 * Pure TypeScript definitions shared across Node/Express (`server/*`),
 * Vite React UI (`src/components/*`), deterministic quantitative engines,
 * and automated self-evaluation harnesses.
 */

import type { KnowledgeDomainId, EvidenceSupportLevel } from '../../knowledge/types.ts';
import type { MarketType } from '../../../types/mevo.ts';

export type SkillId =
  | 'chart_intelligence'
  | 'technical_indicator_engineering'
  | 'market_structure_price_action'
  | 'volume_order_flow'
  | 'multi_timeframe_sessions'
  | 'quantitative_mathematics'
  | 'indicator_mevo_script_creation'
  | 'strategy_research'
  | 'multi_asset_market_intelligence'
  | 'chart_visualization_rendering'
  | 'validation_quality_auditor';

export type SkillCategory =
  | 'chart_analysis'
  | 'indicator_and_script'
  | 'structure_and_flow'
  | 'quant_and_strategy'
  | 'multi_asset_and_sessions'
  | 'visualization'
  | 'auditor';

export type SkillExecutionPhase =
  | 'context_acquisition'
  | 'deterministic_computation'
  | 'creation_and_compilation'
  | 'quality_audit'
  | 'synthesis';

export interface MevoSkillDefinition {
  skillId: SkillId;
  name: string;
  version: string;
  category: SkillCategory;
  specialistAgentName: string;
  description: string;
  supportedTasks: string[];
  triggerConcepts: string[];
  naturalLanguageIntents: string[];
  knowledgeDomains: KnowledgeDomainId[];
  requiredChartContext: string[];
  requiredMarketDataFields: string[];
  requiredAnalyticalTools: string[];
  permittedToolOperations: string[];
  expectedOutputStructure: string[];
  evidenceRequirements: string[];
  qualityValidationRules: string[];
  knownLimitations: string[];
  dependencies: SkillId[];
  relatedSkills: SkillId[];
  learningResourceIds: string[];
  executionPhase: SkillExecutionPhase;
  priorityOrder: number;
  maxPromptChars: number;
  isAuditor?: boolean;
}

export interface ConflictDecision {
  code:
    | 'readonly_mutation_suppression'
    | 'clarification_mode_suppression'
    | 'script_vs_builtin_priority'
    | 'orderflow_asset_provenance'
    | 'multi_asset_session_alignment'
    | 'unrequested_navigation_or_playback_suppression'
    | 'compound_explain_action_coordination';
  description: string;
  suppressedOperations: string[];
  retainedSkillIds: SkillId[];
}

export interface DetectedSelfCorrection {
  detected: boolean;
  cuePhrase?: string;
  discardedClause?: string;
  retainedClause: string;
}

export interface VoiceAndNlpNormalization {
  originalPrompt: string;
  normalizedPrompt: string;
  isVoiceTranscript: boolean;
  strippedFillers: string[];
  expandedInformalTerms: Array<{ informal: string; canonical: string }>;
  selfCorrection: DetectedSelfCorrection;
  hasPronounOrOrdinalReference: boolean;
  isCompoundExplainAndAction: boolean;
  compoundSubClauses: string[];
  detectedAssetHints: MarketType[];
  ambiguityReasons: string[];
}

export interface SkillActivationCandidate {
  skillId: SkillId;
  score: number;
  matchedSignals: string[];
}

export interface SkillExecutionStep {
  stepOrder: number;
  phase: SkillExecutionPhase;
  skillId: SkillId;
  purpose: string;
  requiredTools: string[];
}

export interface SkillExecutionPlan {
  planId: string;
  registryVersion: string;
  createdAtMs: number;
  normalization: VoiceAndNlpNormalization;
  primarySkill: MevoSkillDefinition;
  supportingSkills: MevoSkillDefinition[];
  auditorSkill: MevoSkillDefinition | null;
  activatedSkillIds: SkillId[];
  dependencyOrder: SkillExecutionStep[];
  resolvedKnowledgeDomains: KnowledgeDomainId[];
  permittedToolOperations: string[];
  deferredClarificationOperations?: string[];
  suppressedOperations: string[];
  conflictDecisions: ConflictDecision[];
  effectiveToolSet: string[];
  requiredContextFields: string[];
  tokenBudget: {
    actionFastPath: boolean;
    maxSkillPromptChars: number;
    allocatedChars: number;
    requiredChars: number;
    renderedChars: number;
    wasTruncated: boolean;
    excludedOptionalSkillSections: SkillId[];
    sectionSizes?: Record<string, number>;
  };
  conflictsResolved: string[];
  deduplicatedSkillIds: SkillId[];
  planStatus: 'complete' | 'error' | 'clarification_required';
  planningError?: string;
  unsatisfiableBudget?: boolean;
  missingRequiredDependencies: Array<{ skillId: SkillId; dependencyId: string }>;
  circularDependencies: string[];
  prunedOptionalSkills: Array<{ skillId: SkillId; reason: string }>;
  routingReason: string;
  promptGuidanceBlock: string;
}

export interface CompactSkillPlanSummary {
  planId: string;
  registryVersion: string;
  primarySkillId: SkillId;
  primarySkillName: string;
  supportingSkillIds: SkillId[];
  auditorAttached: boolean;
  resolvedKnowledgeDomains: KnowledgeDomainId[];
  actionFastPath: boolean;
  allocatedChars: number;
  requiredChars?: number;
  renderedChars?: number;
  wasTruncated?: boolean;
  excludedOptionalSkillSections?: SkillId[];
  routingReason: string;
  isVoiceNormalized?: boolean;
  selfCorrectionApplied?: boolean;
  dependencyOrderIds?: SkillId[];
  effectiveToolCount?: number;
  suppressedOperationsCount?: number;
  planStatus?: 'complete' | 'error' | 'clarification_required';
  planningError?: string;
  unsatisfiableBudget?: boolean;
  prunedOptionalSkillsCount?: number;
}

export type SpecialistValidationStatus =
  | 'verified'
  | 'partial'
  | 'challenged'
  | 'insufficient_data'
  | 'unavailable';

export interface SpecialistCollaborationPacket {
  skillId: SkillId;
  skillName: string;
  skillVersion: string;
  analysisPerformed: string;
  sourceEvidence: string[];
  calculationsUsed: string[];
  findings: string[];
  limitations: string[];
  missingInformation: string[];
  validationStatus: SpecialistValidationStatus;
}

export type EpistemicBucketKey =
  | 'facts'
  | 'directObservations'
  | 'calculatedMetrics'
  | 'interpretations'
  | 'hypotheses'
  | 'unavailableInformation';

export interface AuditorChallengeFlag {
  code:
    | 'insufficient_sample'
    | 'high_p_value_noise'
    | 'retrospective_kernel_lookahead'
    | 'synthetic_or_demo_data'
    | 'unavailable_order_flow'
    | 'unavailable_l2_depth'
    | 'unclosed_forming_bar'
    | 'anti_repainting_violation'
    | 'delayed_or_eod_feed'
    | 'missing_market_data'
    | 'missing_bar_gaps'
    | 'overfitting_or_cliff_risk'
    | 'contradictory_signals';
  severity: 'info' | 'warning' | 'blocker';
  summary: string;
  affectedSkillIds: SkillId[];
}

export interface StructuredEvidenceSynthesis {
  planId: string;
  primarySkillId: SkillId;
  evidenceSupportLevel: EvidenceSupportLevel;
  specialistPackets: SpecialistCollaborationPacket[];
  auditorChallenges: AuditorChallengeFlag[];
  facts: string[];
  directObservations: string[];
  calculatedMetrics: string[];
  interpretations: string[];
  hypotheses: string[];
  unavailableInformation: string[];
  methodologyNote: string;
}

export interface SkillEvaluationCaseResult {
  caseId: string;
  title: string;
  passed: boolean;
  primarySkillMatched: boolean;
  expectedPrimarySkill: SkillId;
  actualPrimarySkill: SkillId;
  budgetRespected: boolean;
  checks: Array<{ label: string; passed: boolean; detail: string }>;
}

export interface SkillSelfEvaluationReport {
  registryVersion: string;
  evaluatedAtMs: number;
  totalCases: number;
  passedCases: number;
  passRatePct: number;
  results: SkillEvaluationCaseResult[];
}
