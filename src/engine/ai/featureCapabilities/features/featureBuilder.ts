/**
 * MEVO CHARTS AI — Granular Feature Capability Builder Helper (Terminal-Wide)
 *
 * Pure `.ts` helper shared across terminal feature definition modules so every
 * capability records full codebase, skill, learning, operational, safety, and
 * test metadata cleanly without duplication or synthetic shortcuts.
 */

import type { SkillId } from '../../skills/types.ts';
import type { FeatureCapabilityDefinition, FeatureParameterSpec } from '../types.ts';

export interface TerminalFeatureSeed {
  id: string;
  name: string;
  moduleId: string;
  category: string;
  surfaceType: FeatureCapabilityDefinition['surfaceType'];
  owningComponentOrEngine: string;
  parentFeatureId?: string;
  childFeatureIds?: readonly string[];
  description: string;
  sourceFilePaths: readonly string[];
  entrySymbols: readonly string[];
  stateModelOrStore: string;
  uiEntryPoints: readonly string[];
  apiOrToolContracts: readonly string[];
  supportedOperations: readonly string[];
  primarySkillId: SkillId;
  supportingSkillIds: readonly SkillId[];
  learningResourceIds: readonly string[];
  learningPackageId: string;
  requiredChartContext?: readonly string[];
  requiredDataFields?: readonly string[];
  procedures: readonly string[];
  reasoningAndInterpretationRules: readonly string[];
  expectedOutputStructure?: readonly string[];
  executionBackingKind: FeatureCapabilityDefinition['executionBackingKind'];
  supportedParameters?: readonly FeatureParameterSpec[];
  constraints?: readonly string[];
  expectedOutputs?: readonly string[];
  preconditions: readonly string[];
  recommendedSequence?: readonly string[];
  handlerOrToolName: string | null;
  postActionVerification: string;
  permissionRequirements: FeatureCapabilityDefinition['permissionRequirements'];
  approvalRequired: boolean;
  cancellationBehavior?: string;
  duplicateAndReplayProtection?: string;
  validationRules: readonly string[];
  failureConditions: readonly string[];
  expectedErrorOutcomes?: readonly string[];
  recoveryGuidance?: readonly string[];
  unsupportedOrUnavailableCases?: readonly string[];
  knownLimitations: readonly string[];
  provenanceAndNoLookAheadRules?: readonly string[];
  securityRules?: readonly string[];
  competencyTestIds: readonly string[];
  negativeTestIds?: readonly string[];
  isAiOperable?: boolean;
  isSupported?: boolean;
}

export function buildTerminalFeature(seed: TerminalFeatureSeed): FeatureCapabilityDefinition {
  return {
    id: seed.id,
    name: seed.name,
    moduleId: seed.moduleId,
    category: seed.category,
    surfaceType: seed.surfaceType,
    version: '4.7.1',
    owningComponentOrEngine: seed.owningComponentOrEngine,
    ...(seed.parentFeatureId ? { parentFeatureId: seed.parentFeatureId } : {}),
    ...(seed.childFeatureIds ? { childFeatureIds: seed.childFeatureIds } : {}),
    description: seed.description,
    sourceFilePaths: seed.sourceFilePaths,
    entrySymbols: seed.entrySymbols,
    stateModelOrStore: seed.stateModelOrStore,
    uiEntryPoints: seed.uiEntryPoints,
    apiOrToolContracts: seed.apiOrToolContracts,
    supportedOperations: seed.supportedOperations,
    primarySkillId: seed.primarySkillId,
    supportingSkillIds: seed.supportingSkillIds,
    learningResourceIds: seed.learningResourceIds,
    learningPackageId: seed.learningPackageId,
    requiredChartContext: seed.requiredChartContext ?? ['symbol', 'timeframe', 'marketType', 'activeIndicators'],
    requiredDataFields: seed.requiredDataFields ?? ['t', 'o', 'h', 'l', 'c', 'v', 'isClosed'],
    procedures: seed.procedures,
    reasoningAndInterpretationRules: seed.reasoningAndInterpretationRules,
    expectedOutputStructure: seed.expectedOutputStructure ?? [
      'Verified Runtime State & Provenance',
      'Analytical Findings or Action Proposal',
      'Limitations & Validation Notes',
    ],
    executionBackingKind: seed.executionBackingKind,
    supportedParameters: seed.supportedParameters ?? [],
    constraints: seed.constraints ?? ['Must match real catalog schemas, bounds, and permission gates.'],
    expectedOutputs: seed.expectedOutputs ?? ['Verified inspection output, UI procedure, or confirmed action execution.'],
    preconditions: seed.preconditions,
    recommendedSequence: seed.recommendedSequence ?? (seed.handlerOrToolName ? [seed.handlerOrToolName] : ['Manual UI workflow']),
    handlerOrToolName: seed.handlerOrToolName,
    postActionVerification: seed.postActionVerification,
    permissionRequirements: seed.permissionRequirements,
    approvalRequired: seed.approvalRequired,
    cancellationBehavior:
      seed.cancellationBehavior ??
      (seed.approvalRequired
        ? 'ApprovalLifecycleController cancels pending proposals safely without altering terminal state.'
        : 'Read-only or UI action does not queue persistent approval grants.'),
    duplicateAndReplayProtection:
      seed.duplicateAndReplayProtection ??
      (seed.approvalRequired
        ? 'Protected by single-use Phase 1/2 HMAC grants and action fingerprint deduplication.'
        : 'Idempotent operation.'),
    validationRules: seed.validationRules,
    failureConditions: seed.failureConditions,
    expectedErrorOutcomes: seed.expectedErrorOutcomes ?? ['Returns explicit structured failure or unavailability reason; never fabricates completion.'],
    recoveryGuidance: seed.recoveryGuidance ?? ['Inspect live state, verify valid catalog parameters, and retry cleanly.'],
    unsupportedOrUnavailableCases: seed.unsupportedOrUnavailableCases ?? [
      'Missing feed provenance or disconnected provider surfaces as unavailable rather than synthetic values.',
    ],
    knownLimitations: seed.knownLimitations,
    provenanceAndNoLookAheadRules: seed.provenanceAndNoLookAheadRules ?? [
      'Preserve closed-bar causality, distinguish developing bar metrics, and disclose Delayed/EOD/Synthetic/Baseline provenance.',
    ],
    securityRules: seed.securityRules ?? [
      'Read-only prompts cannot authorize mutating tools; learning context grants zero execution privilege.',
    ],
    competencyTestIds: seed.competencyTestIds,
    negativeTestIds: seed.negativeTestIds ?? ['b47b_negative_boundary_suite'],
    isAiOperable:
      seed.isAiOperable ??
      (seed.executionBackingKind !== 'ui_handler' &&
        seed.executionBackingKind !== 'local_storage' &&
        seed.executionBackingKind !== 'unsupported' &&
        Boolean(seed.handlerOrToolName)),
    isSupported: seed.isSupported ?? seed.executionBackingKind !== 'unsupported',
  };
}
