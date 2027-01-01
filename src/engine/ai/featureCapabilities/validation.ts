/**
 * MEVO CHARTS AI — Feature Capability Validation Engine
 *
 * Enforces structural, referential, bidirectional learning, DAG, security,
 * AI-operability, unsupported-boundary, and competency invariants across all
 * registered FeatureCapabilityDefinitions and FeatureLearningPackages.
 */

import { KNOWLEDGE_SOURCE_MAP } from '../../knowledge/sources.ts';
import { isKnownCanonicalTool } from '../skills/permissions.ts';
import { MEVO_AI_SKILL_MAP } from '../skills/registry.ts';
import type {
  FeatureCapabilityDefinition,
  FeatureLearningPackage,
  FeatureValidationIssue,
  FeatureValidationResult,
} from './types.ts';

export const DEFAULT_VERIFIED_SOURCE_PATHS: ReadonlySet<string> = new Set([
  'src/App.tsx',
  'src/engine/chartRenderer.ts',
  'src/engine/chartTypes.ts',
  'src/engine/indicators.ts',
  'src/engine/indicatorDefaults.ts',
  'src/engine/binanceAdapters.ts',
  'src/engine/marketData.ts',
  'src/engine/marketDataProvenance.ts',
  'src/engine/multiAssetAdapter.ts',
  'src/engine/sessions.ts',
  'src/engine/shortcuts.ts',
  'src/engine/storage.ts',
  'src/engine/sync.ts',
  'src/engine/templates.ts',
  'src/engine/timeframes.ts',
  'src/engine/scriptStorage.ts',
  'src/engine/googleDriveAuth.ts',
  'src/engine/broker/registry.ts',
  'src/engine/drawings/catalog.ts',
  'src/engine/drawings/geometry.ts',
  'src/engine/drawings/renderer.ts',
  'src/engine/alerts/catalog.ts',
  'src/engine/alerts/manager.ts',
  'src/engine/alerts/validator.ts',
  'src/engine/scanner/scannerEngine.ts',
  'src/engine/scanner/templates.ts',
  'src/engine/scanner/metrics.ts',
  'src/engine/scanner/types.ts',
  'src/engine/journal/storage.ts',
  'src/engine/journal/calculations.ts',
  'src/engine/journal/csvImport.ts',
  'src/engine/calendar/manager.ts',
  'src/engine/calendar/providers.ts',
  'src/engine/calendar/relevance.ts',
  'src/engine/fundamentals/providers.ts',
  'src/engine/fundamentals/calculator.ts',
  'src/engine/fundamentals/storage.ts',
  'src/engine/intelligence/researchPackages.ts',
  'src/engine/intelligence/evidence.ts',
  'src/engine/intelligence/dataQuality.ts',
  'src/engine/intelligence/regime.ts',
  'src/engine/knowledge/sources.ts',
  'src/engine/knowledge/retrieval.ts',
  'src/engine/knowledge/specialists.ts',
  'src/engine/knowledge/domains/terminalArchitecture.ts',
  'src/engine/quant/lab.ts',
  'src/engine/quant/strategyResearch.ts',
  'src/engine/quant/mathAndMl.ts',
  'src/engine/quant/structure.ts',
  'src/engine/quant/marketIntelligence.ts',
  'src/engine/quant/agents.ts',
  'src/engine/docking/dockingManager.ts',
  'src/engine/replay/types.ts',
  'src/engine/replay/engine.ts',
  'src/engine/replay/storage.ts',
  'src/engine/replay/index.ts',
  'src/engine/mevoscript/',
  'src/engine/ai/skills/replaySkill.ts',
  'src/engine/ai/skills/readiness.ts',
  'src/engine/ai/skills/registry.ts',
  'src/engine/ai/skills/router.ts',
  'src/engine/ai/skills/permissions.ts',
  'src/engine/ai/skills/collaboration.ts',
  'src/engine/ai/skills/mevoScriptWorkflow.ts',
  'src/engine/ai/terminalToolExecutor.ts',
  'src/engine/ai/researchToolExecutor.ts',
  'src/engine/ai/actionExecutor.ts',
  'src/engine/ai/chatActions.ts',
  'src/engine/ai/approvalLifecycle.ts',
  'src/engine/ai/conversationalGrounding.ts',
  'src/engine/ai/clarificationCapability.ts',
  'src/engine/ai/clarificationClient.ts',
  'src/engine/ai/claimEvidenceVerifier.ts',
  'src/engine/ai/specialistEvidenceCoordinator.ts',
  'src/engine/ai/iterativeOrchestrator.ts',
  'src/engine/ai/featureCapabilities/registry.ts',
  'src/engine/ai/featureCapabilities/validation.ts',
  'src/engine/ai/featureCapabilities/coverage.ts',
  'src/engine/ai/featureCapabilities/learning/retriever.ts',
  'src/components/replay/ReplayControlBar.tsx',
  'src/components/replay/ReplaySessionsModal.tsx',
  'src/components/SettingsModal.tsx',
  'src/components/settings/ChartSettingsPanel.tsx',
  'src/components/settings/chartSettingsIndex.ts',
  'src/components/ChartConfigPopover.tsx',
  'src/components/ChartGrid.tsx',
  'src/components/TopBar.tsx',
  'src/components/LeftRail.tsx',
  'src/components/RightDock.tsx',
  'src/components/BottomDock.tsx',
  'src/components/MobileModulesSheet.tsx',
  'src/components/Modals.tsx',
  'src/components/SymbolSelectorModal.tsx',
  'src/components/DrawingToolbox.tsx',
  'src/components/DrawingPropertiesPanel.tsx',
  'src/components/ObjectTreePanel.tsx',
  'src/components/GoogleDriveAuditModal.tsx',
  'src/components/IndicatorModal.tsx',
  'src/components/ScriptStudioModal.tsx',
  'src/components/MevoCodeEditor.tsx',
  'src/components/quant/QuantLabModal.tsx',
  'src/components/scanner/MarketScannerModal.tsx',
  'src/components/fundamentals/FundamentalModal.tsx',
  'src/components/journal/JournalWorkspaceModal.tsx',
  'src/components/alerts/AlertBuilderModal.tsx',
  'src/components/alerts/NotificationCentre.tsx',
  'src/components/knowledge/KnowledgeCentreModal.tsx',
  'src/components/intelligence/IntelligenceHubModal.tsx',
  'src/components/calendar/CalendarWorkspace.tsx',
  'src/components/calendar/EventDetailModal.tsx',
  'src/components/ai/MevoAiStudioCards.tsx',
  'src/components/MevoAiDrawer.tsx',
  'server/aiTools.ts',
  'server/aiChatHandler.ts',
  'server/aiSemanticInterpreter.ts',
  'server/clarificationGrant.ts',
]);

const AI_OPERABLE_BACKING_KINDS = new Set<FeatureCapabilityDefinition['executionBackingKind']>([
  'ai_tool_read_only',
  'ai_tool_mutating',
  'hybrid',
]);

export interface ValidateFeatureCapabilitiesOptions {
  learningPackages?: readonly FeatureLearningPackage[];
  verifiedSourcePaths?: ReadonlySet<string>;
  allowExternalHierarchyRefs?: boolean;
}

export function validateFeatureCapabilities(
  features: readonly FeatureCapabilityDefinition[],
  options?: ValidateFeatureCapabilitiesOptions
): FeatureValidationResult {
  const verifiedSources = options?.verifiedSourcePaths ?? DEFAULT_VERIFIED_SOURCE_PATHS;
  const packageMap = new Map<string, FeatureLearningPackage>(
    (options?.learningPackages ?? []).map((p) => [p.id, p])
  );

  const errors: FeatureValidationIssue[] = [];
  const warnings: FeatureValidationIssue[] = [];
  const missingSkillMappings: Array<{ featureId: string; skillId: string | null }> = [];
  const missingLearningResources: Array<{ featureId: string; resourceId: string }> = [];
  const missingLearningPackages: Array<{ featureId: string; learningPackageId: string | null }> = [];
  const unknownHandlersOrTools: Array<{ featureId: string; handlerOrToolName: string | null }> = [];
  const unsupportedExecutableViolations: string[] = [];

  const featureMap = new Map<string, FeatureCapabilityDefinition>();
  const seenIds = new Set<string>();

  for (const feature of features) {
    if (seenIds.has(feature.id)) {
      errors.push({
        featureId: feature.id,
        code: 'duplicate_feature_id',
        severity: 'error',
        message: `Duplicate feature id "${feature.id}".`,
      });
    }
    seenIds.add(feature.id);
    featureMap.set(feature.id, feature);

    if (!feature.sourceFilePaths.length) {
      errors.push({
        featureId: feature.id,
        code: 'invalid_source_reference',
        severity: 'error',
        message: `Feature "${feature.id}" must declare at least one sourceFilePath.`,
      });
    } else {
      for (const pathRef of feature.sourceFilePaths) {
        if (!verifiedSources.has(pathRef)) {
          errors.push({
            featureId: feature.id,
            code: 'invalid_source_reference',
            severity: 'error',
            message: `Feature "${feature.id}" references unverified source path "${pathRef}".`,
          });
        }
      }
    }

    if (!feature.primarySkillId) {
      missingSkillMappings.push({ featureId: feature.id, skillId: null });
      errors.push({
        featureId: feature.id,
        code: 'missing_primary_skill',
        severity: 'error',
        message: `Feature "${feature.id}" is missing a primarySkillId.`,
      });
    } else {
      const primarySkill = MEVO_AI_SKILL_MAP[feature.primarySkillId];
      if (!primarySkill) {
        missingSkillMappings.push({ featureId: feature.id, skillId: feature.primarySkillId });
        errors.push({
          featureId: feature.id,
          code: 'invalid_skill_id',
          severity: 'error',
          message: `Feature "${feature.id}" references unknown primarySkillId "${feature.primarySkillId}".`,
        });
      } else {
        for (const depSkillId of primarySkill.dependencies ?? []) {
          if (!MEVO_AI_SKILL_MAP[depSkillId]) {
            errors.push({
              featureId: feature.id,
              code: 'invalid_skill_dependency',
              severity: 'error',
              message: `Primary skill "${primarySkill.skillId}" of feature "${feature.id}" declares missing dependency "${depSkillId}".`,
            });
          }
        }
      }
    }

    for (const supId of feature.supportingSkillIds) {
      if (!MEVO_AI_SKILL_MAP[supId]) {
        missingSkillMappings.push({ featureId: feature.id, skillId: supId });
        errors.push({
          featureId: feature.id,
          code: 'invalid_skill_id',
          severity: 'error',
          message: `Feature "${feature.id}" references unknown supportingSkillId "${supId}".`,
        });
      }
    }

    if (!feature.learningResourceIds.length) {
      missingLearningResources.push({ featureId: feature.id, resourceId: '<empty>' });
      errors.push({
        featureId: feature.id,
        code: 'missing_learning_resource',
        severity: 'error',
        message: `Feature "${feature.id}" must declare at least one learningResourceId.`,
      });
    } else {
      for (const rid of feature.learningResourceIds) {
        if (!KNOWLEDGE_SOURCE_MAP[rid]) {
          missingLearningResources.push({ featureId: feature.id, resourceId: rid });
          errors.push({
            featureId: feature.id,
            code: 'unknown_learning_resource',
            severity: 'error',
            message: `Feature "${feature.id}" references unknown learningResourceId "${rid}".`,
          });
        }
      }
    }

    if (feature.learningPackageId !== null && options?.learningPackages) {
      const pkg = packageMap.get(feature.learningPackageId);
      if (!pkg) {
        missingLearningPackages.push({
          featureId: feature.id,
          learningPackageId: feature.learningPackageId,
        });
        errors.push({
          featureId: feature.id,
          code: 'missing_learning_package',
          severity: 'error',
          message: `Feature "${feature.id}" references missing learningPackageId "${feature.learningPackageId}".`,
        });
      } else if (!pkg.featureIds.includes(feature.id)) {
        missingLearningPackages.push({
          featureId: feature.id,
          learningPackageId: feature.learningPackageId,
        });
        errors.push({
          featureId: feature.id,
          code: 'learning_package_missing_feature_id',
          severity: 'error',
          message: `Learning package "${pkg.id}" does not include feature "${feature.id}" in featureIds.`,
        });
      }
    } else if (feature.learningPackageId === null) {
      missingLearningPackages.push({ featureId: feature.id, learningPackageId: null });
      if (feature.isSupported) {
        errors.push({
          featureId: feature.id,
          code: 'missing_learning_package',
          severity: 'error',
          message: `Supported feature "${feature.id}" must declare a valid learningPackageId.`,
        });
      } else {
        warnings.push({
          featureId: feature.id,
          code: 'missing_learning_package',
          severity: 'warning',
          message: `Unsupported feature "${feature.id}" has no dedicated FeatureLearningPackage.`,
        });
      }
    }

    if (
      feature.executionBackingKind === 'ai_tool_read_only' ||
      feature.executionBackingKind === 'ai_tool_mutating'
    ) {
      if (!feature.handlerOrToolName || !isKnownCanonicalTool(feature.handlerOrToolName)) {
        unknownHandlersOrTools.push({
          featureId: feature.id,
          handlerOrToolName: feature.handlerOrToolName,
        });
        errors.push({
          featureId: feature.id,
          code: 'unknown_handler_or_tool',
          severity: 'error',
          message: `AI-backed feature "${feature.id}" references unknown tool "${String(feature.handlerOrToolName)}".`,
        });
      }
    } else if (feature.handlerOrToolName && !isKnownCanonicalTool(feature.handlerOrToolName)) {
      unknownHandlersOrTools.push({
        featureId: feature.id,
        handlerOrToolName: feature.handlerOrToolName,
      });
      errors.push({
        featureId: feature.id,
        code: 'unknown_handler_or_tool',
        severity: 'error',
        message: `Feature "${feature.id}" declares non-canonical tool "${feature.handlerOrToolName}".`,
      });
    }

    if (feature.isAiOperable) {
      if (
        !feature.isSupported ||
        !AI_OPERABLE_BACKING_KINDS.has(feature.executionBackingKind) ||
        !feature.handlerOrToolName ||
        !isKnownCanonicalTool(feature.handlerOrToolName)
      ) {
        errors.push({
          featureId: feature.id,
          code: 'invalid_ai_operable_backing',
          severity: 'error',
          message: `AI-operable feature "${feature.id}" must be supported, use an AI-capable backing kind, and bind a canonical tool.`,
        });
      }
    }

    if (!feature.isSupported) {
      if (feature.isAiOperable || feature.handlerOrToolName !== null) {
        unsupportedExecutableViolations.push(feature.id);
        errors.push({
          featureId: feature.id,
          code: 'unsupported_marked_executable',
          severity: 'error',
          message: `Unsupported feature "${feature.id}" cannot be marked AI-operable or bind an executable tool.`,
        });
      }
      if (!feature.negativeTestIds.length) {
        errors.push({
          featureId: feature.id,
          code: 'missing_negative_tests_on_unsupported',
          severity: 'error',
          message: `Unsupported feature "${feature.id}" must declare non-empty negativeTestIds.`,
        });
      }
    }

    if (!feature.procedures.length) {
      errors.push({
        featureId: feature.id,
        code: 'missing_procedures',
        severity: 'error',
        message: `Feature "${feature.id}" must define non-empty procedures.`,
      });
    }
    if (!feature.preconditions.length) {
      errors.push({
        featureId: feature.id,
        code: 'missing_preconditions',
        severity: 'error',
        message: `Feature "${feature.id}" must define non-empty preconditions.`,
      });
    }
    if (!feature.failureConditions.length) {
      errors.push({
        featureId: feature.id,
        code: 'missing_failure_conditions',
        severity: 'error',
        message: `Feature "${feature.id}" must define non-empty failureConditions.`,
      });
    }
    if (!feature.knownLimitations.length) {
      errors.push({
        featureId: feature.id,
        code: 'missing_known_limitations',
        severity: 'error',
        message: `Feature "${feature.id}" must define non-empty knownLimitations.`,
      });
    }
    if (!feature.competencyTestIds.length) {
      warnings.push({
        featureId: feature.id,
        code: 'missing_competency_tests',
        severity: 'warning',
        message: `Feature "${feature.id}" has no registered competencyTestIds.`,
      });
    }

    if (
      feature.permissionRequirements === 'read_only_safe' &&
      (feature.approvalRequired || feature.executionBackingKind === 'ai_tool_mutating')
    ) {
      errors.push({
        featureId: feature.id,
        code: 'missing_read_only_or_mutation_boundary',
        severity: 'error',
        message: `Read-only feature "${feature.id}" cannot require approval or use mutating tool backing.`,
      });
    }
  }

  // Validate all supplied learningPackages for internal completeness & source/skill linkage
  for (const pkg of options?.learningPackages ?? []) {
    if (
      !pkg.summary.trim() ||
      !pkg.compactPromptSnippet.trim() ||
      !pkg.workflowChecklist.length ||
      !pkg.positiveExamples.length ||
      !pkg.negativeAndFailureExamples.length ||
      !pkg.constraintsAndLimitations.length ||
      !pkg.featureIds.length
    ) {
      errors.push({
        featureId: `pkg:${pkg.id}`,
        code: 'invalid_learning_package_content',
        severity: 'error',
        message: `Learning package "${pkg.id}" is missing required summary, examples, checklist, limitations, featureIds, or snippet.`,
      });
    }
    for (const sk of pkg.skillIds) {
      if (!MEVO_AI_SKILL_MAP[sk]) {
        errors.push({
          featureId: `pkg:${pkg.id}`,
          code: 'invalid_skill_dependency',
          severity: 'error',
          message: `Learning package "${pkg.id}" references unknown skill "${sk}".`,
        });
      }
    }
    for (const rid of pkg.learningResourceIds) {
      if (!KNOWLEDGE_SOURCE_MAP[rid]) {
        errors.push({
          featureId: `pkg:${pkg.id}`,
          code: 'unknown_learning_resource',
          severity: 'error',
          message: `Learning package "${pkg.id}" references unknown learningResourceId "${rid}".`,
        });
      }
    }
    if (!options?.allowExternalHierarchyRefs) {
      for (const fid of pkg.featureIds) {
        if (!featureMap.has(fid)) {
          errors.push({
            featureId: `pkg:${pkg.id}`,
            code: 'invalid_learning_package_content',
            severity: 'error',
            message: `Learning package "${pkg.id}" references missing feature "${fid}".`,
          });
        }
      }
    }
  }

  // Hierarchy references + cycle detection
  const circularDependencies: string[] = [];
  for (const feature of features) {
    if (feature.parentFeatureId) {
      if (feature.parentFeatureId === feature.id) {
        const cycle = `${feature.id}->${feature.id}`;
        circularDependencies.push(cycle);
        errors.push({
          featureId: feature.id,
          code: 'circular_dependency',
          severity: 'error',
          message: `Feature "${feature.id}" cannot be its own parent.`,
        });
      } else if (!options?.allowExternalHierarchyRefs && !featureMap.has(feature.parentFeatureId)) {
        errors.push({
          featureId: feature.id,
          code: 'invalid_parent_reference',
          severity: 'error',
          message: `Feature "${feature.id}" references missing parentFeatureId "${feature.parentFeatureId}".`,
        });
      }
    }
    for (const childId of feature.childFeatureIds ?? []) {
      if (childId === feature.id) {
        const cycle = `${feature.id}->${childId}`;
        circularDependencies.push(cycle);
        errors.push({
          featureId: feature.id,
          code: 'circular_dependency',
          severity: 'error',
          message: `Feature "${feature.id}" lists itself in childFeatureIds.`,
        });
      } else if (!options?.allowExternalHierarchyRefs && !featureMap.has(childId)) {
        errors.push({
          featureId: feature.id,
          code: 'invalid_child_reference',
          severity: 'error',
          message: `Feature "${feature.id}" references missing childFeatureId "${childId}".`,
        });
      }
    }
  }

  const visitState = new Map<string, 'visiting' | 'visited'>();
  const stack: string[] = [];
  const walkParent = (id: string) => {
    const st = visitState.get(id);
    if (st === 'visited') return;
    if (st === 'visiting') {
      const idx = stack.indexOf(id);
      const cycle = [...stack.slice(Math.max(0, idx)), id].join('->');
      circularDependencies.push(cycle);
      errors.push({
        featureId: id,
        code: 'circular_dependency',
        severity: 'error',
        message: `Circular feature hierarchy detected: ${cycle}`,
      });
      return;
    }
    visitState.set(id, 'visiting');
    stack.push(id);
    const cur = featureMap.get(id);
    if (cur?.parentFeatureId && cur.parentFeatureId !== id && featureMap.has(cur.parentFeatureId)) {
      walkParent(cur.parentFeatureId);
    }
    stack.pop();
    visitState.set(id, 'visited');
  };

  for (const f of features) {
    walkParent(f.id);
  }

  return {
    ok: errors.length === 0,
    totalFeaturesChecked: features.length,
    errors,
    warnings,
    circularDependencies: Array.from(new Set(circularDependencies)),
    missingSkillMappings,
    missingLearningResources,
    missingLearningPackages,
    unknownHandlersOrTools,
    unsupportedExecutableViolations,
  };
}
