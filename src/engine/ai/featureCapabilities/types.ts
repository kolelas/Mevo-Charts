/**
 * MEVO CHARTS AI — Universal Feature Capability, Skill & Learning Architecture
 *
 * Permanent source-backed contract governing how every terminal module, modal, panel,
 * setting, catalog capability, operation, and workflow is discovered, modeled, taught
 * to AI, mapped to canonical skills/tools, validated, and honestly coverage-audited.
 */

import type { SkillId } from '../skills/types.ts';

export type FeatureSurfaceType =
  | 'application_module'
  | 'modal'
  | 'panel'
  | 'settings_section'
  | 'tab'
  | 'control'
  | 'catalog_capability'
  | 'operation'
  | 'workflow'
  | 'integration';

export type FeatureCoverageStatus =
  | 'discovered'
  | 'mapped'
  | 'partially_covered'
  | 'missing_learning'
  | 'missing_skills'
  | 'missing_operational_integration'
  | 'missing_validation'
  | 'fully_covered'
  | 'unavailable_or_unsupported';

export type FeatureExecutionBackingKind =
  | 'deterministic_engine'
  | 'ui_handler'
  | 'local_storage'
  | 'ai_tool_read_only'
  | 'ai_tool_mutating'
  | 'hybrid'
  | 'unsupported';

export interface FeatureParameterSpec {
  name: string;
  type: string;
  required: boolean;
  validValuesOrRange: string;
  unitsOrFormat?: string;
  constraints: string;
}

export interface FeatureCapabilityDefinition {
  // 1. Feature Identity
  id: string;
  name: string;
  moduleId: string;
  category: string;
  surfaceType: FeatureSurfaceType;
  version?: string;
  owningComponentOrEngine?: string;
  parentFeatureId?: string;
  childFeatureIds?: readonly string[];
  description: string;

  // 2. Actual Codebase Implementation
  sourceFilePaths: readonly string[];
  entrySymbols: readonly string[];
  stateModelOrStore: string;
  uiEntryPoints: readonly string[];
  apiOrToolContracts: readonly string[];
  supportedOperations?: readonly string[];

  // 3. AI Intelligence & Learning Coverage
  primarySkillId: SkillId | null;
  supportingSkillIds: readonly SkillId[];
  learningResourceIds: readonly string[];
  learningPackageId: string | null;
  requiredChartContext: readonly string[];
  requiredDataFields: readonly string[];
  procedures: readonly string[];
  reasoningAndInterpretationRules: readonly string[];
  expectedOutputStructure: readonly string[];

  // 4. Operational Execution Knowledge
  executionBackingKind: FeatureExecutionBackingKind;
  supportedParameters: readonly FeatureParameterSpec[];
  constraints: readonly string[];
  expectedOutputs: readonly string[];
  preconditions: readonly string[];
  recommendedSequence: readonly string[];
  handlerOrToolName: string | null;
  postActionVerification: string;
  permissionRequirements: 'read_only_safe' | 'protected_mutation' | 'clarification_safe' | 'ui_only' | 'unsupported';
  approvalRequired: boolean;
  cancellationBehavior: string;
  duplicateAndReplayProtection: string;

  // 5. Failure, Validation & Safety Model
  validationRules: readonly string[];
  failureConditions: readonly string[];
  expectedErrorOutcomes: readonly string[];
  recoveryGuidance: readonly string[];
  unsupportedOrUnavailableCases: readonly string[];
  knownLimitations: readonly string[];
  provenanceAndNoLookAheadRules: readonly string[];
  securityRules: readonly string[];

  // 6. Competency & Test Verification
  competencyTestIds: readonly string[];
  negativeTestIds: readonly string[];
  isAiOperable: boolean;
  isSupported: boolean;
}

export interface FeatureLearningExample {
  prompt: string;
  expectedOutcome: string;
  why: string;
}

export interface FeatureLearningPackage {
  id: string;
  title: string;
  moduleId: string;
  featureIds: readonly string[];
  skillIds: readonly SkillId[];
  learningResourceIds: readonly string[];
  triggerKeywords: readonly string[];
  summary: string;
  workflowChecklist: readonly string[];
  parameterGuide: readonly string[];
  positiveExamples: readonly FeatureLearningExample[];
  negativeAndFailureExamples: readonly FeatureLearningExample[];
  constraintsAndLimitations: readonly string[];
  /** Concise grounded excerpt (<= 480 chars) safe for selective AI prompt injection. */
  compactPromptSnippet: string;
}

export interface FeatureDiscoveryItem {
  id: string;
  sourceAdapter: string;
  surfaceType: FeatureSurfaceType;
  moduleId: string;
  name: string;
  sourceFilePaths: readonly string[];
  description: string;
  handlerOrToolName?: string;
  mappedFeatureId?: string;
  mappedFeatureIds?: readonly string[];
  isSupported: boolean;
}

export interface FeatureValidationIssue {
  featureId: string;
  code:
    | 'duplicate_feature_id'
    | 'invalid_source_reference'
    | 'missing_primary_skill'
    | 'invalid_skill_id'
    | 'invalid_skill_dependency'
    | 'missing_learning_resource'
    | 'unknown_learning_resource'
    | 'missing_learning_package'
    | 'learning_package_missing_feature_id'
    | 'invalid_learning_package_content'
    | 'unknown_handler_or_tool'
    | 'invalid_ai_operable_backing'
    | 'invalid_parent_reference'
    | 'invalid_child_reference'
    | 'circular_dependency'
    | 'missing_procedures'
    | 'missing_preconditions'
    | 'missing_failure_conditions'
    | 'missing_known_limitations'
    | 'missing_permission_metadata'
    | 'missing_competency_tests'
    | 'missing_negative_tests_on_unsupported'
    | 'unsupported_marked_executable'
    | 'missing_read_only_or_mutation_boundary';
  severity: 'error' | 'warning';
  message: string;
}

export interface FeatureStatusSummary {
  featureId: string;
  moduleId: string;
  name: string;
  surfaceType: FeatureSurfaceType;
  status: FeatureCoverageStatus;
  missingAreas: string[];
}

export interface FeatureModuleCoverageBreakdown {
  moduleId: string;
  discoveredCount: number;
  mappedCount: number;
  fullyCoveredCount: number;
  partiallyCoveredCount: number;
  missingLearningCount: number;
  missingSkillCount: number;
  missingOperationalIntegrationCount: number;
  missingValidationCount: number;
  unavailableOrUnsupportedCount: number;
}

export interface FeatureValidationResult {
  ok: boolean;
  totalFeaturesChecked: number;
  errors: FeatureValidationIssue[];
  warnings: FeatureValidationIssue[];
  circularDependencies: string[];
  missingSkillMappings: Array<{ featureId: string; skillId: string | null }>;
  missingLearningResources: Array<{ featureId: string; resourceId: string }>;
  missingLearningPackages: Array<{ featureId: string; learningPackageId: string | null }>;
  unknownHandlersOrTools: Array<{ featureId: string; handlerOrToolName: string | null }>;
  unsupportedExecutableViolations: string[];
}

export interface FeatureCoverageReport {
  generatedAtMs: number;
  discoveredCount: number;
  mappedCount: number;
  fullyCoveredCount: number;
  partiallyCoveredCount: number;
  missingLearningCount: number;
  missingSkillCount: number;
  missingOperationalIntegrationCount: number;
  missingValidationCount: number;
  unavailableOrUnsupportedCount: number;
  moduleBreakdown: FeatureModuleCoverageBreakdown[];
  featureStatuses: FeatureStatusSummary[];
  uncoveredInventory: Array<{
    discoveryId: string;
    sourceAdapter: string;
    moduleId: string;
    name: string;
    surfaceType: FeatureSurfaceType;
    reason: string;
    isSupported: boolean;
  }>;
  validation: FeatureValidationResult;
  honestSummaryNote: string;
}

export interface FeatureAiReadinessGateResult {
  ready: boolean;
  featureId: string;
  status: FeatureCoverageStatus;
  blockingReasons: string[];
}
