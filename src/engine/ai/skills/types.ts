/**
 * MEVO CHARTS AI — Modular Skill System Schema & Epistemic Contracts (Batch 4)
 *
 * Pure TypeScript definitions shared across Node/Express (`server/*`),
 * Vite React UI (`src/components/*`), deterministic quantitative engines,
 * and automated self-evaluation harnesses.
 */

import type { KnowledgeDomainId, EvidenceSupportLevel } from '../../knowledge/types.ts';
import type { MarketType } from '../../../types/mevo.ts';

export const CANONICAL_SKILL_IDS = [
  'chart_intelligence',
  'technical_indicator_engineering',
  'market_structure_price_action',
  'volume_order_flow',
  'multi_timeframe_sessions',
  'quantitative_mathematics',
  'indicator_mevo_script_creation',
  'strategy_research',
  'multi_asset_market_intelligence',
  'chart_visualization_rendering',
  'validation_quality_auditor',
  'alerts_monitoring',
  'market_scanner_discovery',
  'journal_research_attribution',
  'macro_calendar_fundamentals',
  'workspace_settings_docking',
  'mevo_software_engineering',
  'market_replay_intelligence',
] as const;

export type SkillId = (typeof CANONICAL_SKILL_IDS)[number];

export type SkillCategory =
  | 'chart_analysis'
  | 'indicator_and_script'
  | 'structure_and_flow'
  | 'quant_and_strategy'
  | 'multi_asset_and_sessions'
  | 'visualization'
  | 'auditor'
  | 'terminal_operations'
  | 'research_operations'
  | 'engineering_and_workspace';

export type SkillExecutionPhase =
  | 'context_acquisition'
  | 'deterministic_computation'
  | 'creation_and_compilation'
  | 'quality_audit'
  | 'synthesis';

export const CANONICAL_SPECIALIST_ENGINE_IDS = [
  'chart_intelligence_engine',
  'market_structure_engine',
  'order_flow_engine',
  'indicator_engineering_engine',
  'strategy_research_engine',
  'quantitative_math_engine',
  'chart_rendering_engine',
  'validation_quality_auditor_engine',
  'alerts_monitoring_engine',
  'scanner_discovery_engine',
  'journal_attribution_engine',
  'macro_fundamentals_engine',
  'workspace_settings_engine',
  'terminal_engineering_engine',
  'replay_intelligence_engine',
] as const;

export type SpecialistEngineId = (typeof CANONICAL_SPECIALIST_ENGINE_IDS)[number];

export interface MevoSkillDefinition {
  skillId: SkillId;
  name: string;
  version: string;
  category: SkillCategory;
  specialistId?: SpecialistEngineId;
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
  analyticalProcedures?: string[];
  expectedOutputStructure: string[];
  evidenceRequirements: string[];
  qualityValidationRules: string[];
  failureConditions?: string[];
  knownLimitations: string[];
  competencyTestIds?: string[];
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
  kind?: 'instruction_revision' | 'transcript_correction';
  cuePhrase?: string;
  discardedClause?: string;
  retainedClause: string;
}

export type CompoundSubtaskKind =
  | 'inspect'
  | 'analyze'
  | 'compare'
  | 'explain'
  | 'recommend'
  | 'draw'
  | 'chart_mutation'
  | 'approval_gate';

export interface CompoundSubtask {
  order: number;
  clause: string;
  kind: CompoundSubtaskKind;
  dependsOn: number[];
  requiresMutation: boolean;
  requiresApproval: boolean;
  readOnlyConstraint: boolean;
}

export interface VoiceAndNlpNormalization {
  originalPrompt: string;
  normalizedPrompt: string;
  isVoiceTranscript: boolean;
  strippedFillers: string[];
  expandedInformalTerms: Array<{ informal: string; canonical: string }>;
  spokenTimeframes?: string[];
  negatedTargets?: string[];
  relativeAdjustments?: Array<{
    target: string;
    parameter: string;
    direction: 'increase' | 'decrease';
  }>;
  retainedValidSubtasks?: string[];
  selfCorrection: DetectedSelfCorrection;
  hasPronounOrOrdinalReference: boolean;
  isCompoundExplainAndAction: boolean;
  compoundSubClauses: string[];
  compoundSubtasks?: CompoundSubtask[];
  hasExplicitNoMutationConstraint?: boolean;
  detectedAssetHints: MarketType[];
  ambiguityReasons: string[];
}

export interface SkillActivationCandidate {
  skillId: SkillId;
  score: number;
  matchedSignals: string[];
  scoreBreakdown?: Record<string, number>;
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
  routingConfidence?: 'high' | 'medium' | 'low';
  needsRoutingClarification?: boolean;
  routingClarificationReason?: string;
  topCandidateScores?: SkillActivationCandidate[];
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
  routingConfidence?: 'high' | 'medium' | 'low';
  needsRoutingClarification?: boolean;
  routingClarificationReason?: string;
  routingSignals?: string[];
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
  | 'unavailable'
  | 'not_executed';

export type SkillEvidenceSupportLevel = EvidenceSupportLevel | 'Not assessed';

export type SpecialistExecutionState =
  | 'configured_not_executed'
  | 'awaiting_input'
  | 'executing'
  | 'completed'
  | 'partially_completed'
  | 'partial'
  | 'validated_deterministic'
  | 'challenged'
  | 'insufficient_data'
  | 'unavailable'
  | 'failed';

export interface SpecialistCollaborationPacket {
  skillId: SkillId;
  skillName: string;
  skillVersion: string;
  specialistId?: SpecialistEngineId;
  originatingSpecialistId?: SpecialistEngineId;
  isSharedEvidence?: boolean;
  evidenceNote?: string;
  executionState?: SpecialistExecutionState;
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

export interface StatisticalAuditDetails {
  testMethod: string;
  alpha: number;
  pValue?: number;
  sampleSize?: number;
  independentObservations?: number;
  effectSize?: number;
  statistic?: number;
  interpretation: 'significant_at_alpha' | 'not_significant_at_alpha' | 'inconclusive';
  caveats: string[];
}

export interface AuditorChallengeFlag {
  code:
    | 'insufficient_sample'
    | 'high_p_value_noise'
    | 'inconclusive_statistical_evidence'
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
  userFacingLabel?: string;
  userFacingExplanation?: string;
  statisticalDetails?: StatisticalAuditDetails;
  affectedSkillIds: SkillId[];
}

export interface SpecialistConflict {
  specialists: string[];
  topic: string;
  summary: string;
  severity: 'info' | 'warning';
}

export interface StructuredEvidenceSynthesis {
  planId: string;
  primarySkillId: SkillId;
  evidenceSupportLevel: EvidenceSupportLevel;
  specialistPackets: SpecialistCollaborationPacket[];
  auditorChallenges: AuditorChallengeFlag[];
  specialistConflicts?: SpecialistConflict[];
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
  registeredSkillCount: number;
  coveredPrimarySkillIds: SkillId[];
  uncoveredPrimarySkillIds: SkillId[];
  declaredCompetencyTestIdsCovered: string[];
  missingDeclaredCompetencyTestIds: Array<{ skillId: SkillId; testId: string }>;
  registryIntegrityOk: boolean;
  readinessCoverageOk: boolean;
  coverageOk: boolean;
  totalCases: number;
  passedCases: number;
  passRatePct: number;
  evaluationScopeNote: string;
  results: SkillEvaluationCaseResult[];
}

export type CapabilityExecutionBackingKind =
  | 'deterministic_engine'
  | 'tool_backed'
  | 'compiler_backed'
  | 'simulation_backed'
  | 'feed_dependent'
  | 'guidance_and_audit';

export interface SkillCapabilityReadinessSpec {
  skillId: SkillId;
  availability: 'configured';
  executionBackingKind: CapabilityExecutionBackingKind;
  realModules: string[];
  realTools: string[];
  activationCriteria: string;
  evidenceSupportCeiling: EvidenceSupportLevel;
  validationBasis: string;
  knownGaps: string[];
}

export interface CapabilityReadinessSummaryCounts {
  configuredCount: number;
  activatedCount: number;
  executionAttemptCount: number;
  executedCount: number;
  completedCount: number;
  validatedDeterministicCount: number;
  partiallyCompletedCount: number;
  challengedCount: number;
  failedCount: number;
  unavailableCount: number;
  insufficientDataCount: number;
  awaitingInputCount: number;
  notExecutedCount: number;
  inactiveCount: number;
}

export interface RuntimeSkillToolObservation {
  toolName: string;
  kind?: 'inspect' | 'knowledge' | 'research' | 'action' | 'alert' | 'clarification' | 'fallback';
  status:
    | 'executing'
    | 'applied'
    | 'partially_applied'
    | 'inspected'
    | 'awaiting_approval'
    | 'awaiting_clarification'
    | 'unavailable'
    | 'failed'
    | 'rejected'
    | 'cancelled';
  ok?: boolean;
  summary?: string;
  timestampMs?: number;
}

export interface LiveSkillReadinessEntry {
  skillId: SkillId;
  skillName: string;
  available: boolean;
  activated: boolean;
  executionState: SpecialistExecutionState;
  executionBackingKind: CapabilityExecutionBackingKind;
  evidenceSupportLevel: SkillEvidenceSupportLevel;
  evidenceBasis?: string;
  validationStatus: SpecialistValidationStatus;
  isSharedEvidence: boolean;
  originatingSpecialistId?: SpecialistEngineId;
  toolCallsAttempted?: number;
  toolCallsSucceeded?: number;
  toolCallsFailed?: number;
  knownGaps: string[];
}

export interface CapabilityReadinessSnapshot {
  planId: string;
  requestId?: string;
  primarySkillId: SkillId;
  requestEvidenceSupportLevel?: EvidenceSupportLevel;
  routingConfidence?: 'high' | 'medium' | 'low';
  needsRoutingClarification?: boolean;
  entries: LiveSkillReadinessEntry[];
  summaryCounts: CapabilityReadinessSummaryCounts;
  summaryNote: string;
  updatedAtMs?: number;
}
