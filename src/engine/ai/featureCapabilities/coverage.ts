/**
 * MEVO CHARTS AI — Honest Feature Coverage Auditor & Permanent AI-Readiness Gate
 *
 * Cross-references live codebase discovery against registered feature definitions,
 * skills, learning packages, operational bindings, and competency verification.
 * Explicitly enumerates uncovered items rather than inflating percentages.
 */

import { KNOWLEDGE_SOURCE_MAP } from '../../knowledge/sources.ts';
import { MEVO_AI_SKILL_MAP } from '../skills/registry.ts';
import { validateFeatureCapabilities, type ValidateFeatureCapabilitiesOptions } from './validation.ts';
import type {
  FeatureAiReadinessGateResult,
  FeatureCapabilityDefinition,
  FeatureCoverageReport,
  FeatureCoverageStatus,
  FeatureDiscoveryItem,
  FeatureLearningPackage,
  FeatureModuleCoverageBreakdown,
  FeatureStatusSummary,
} from './types.ts';

export function classifyFeatureStatus(
  feature: FeatureCapabilityDefinition,
  options?: {
    learningPackageMap?: ReadonlyMap<string, FeatureLearningPackage>;
  }
): { status: FeatureCoverageStatus; missingAreas: string[] } {
  if (!feature.isSupported) {
    return { status: 'unavailable_or_unsupported', missingAreas: [] };
  }

  const missingAreas: string[] = [];

  const hasValidSkills =
    Boolean(feature.primarySkillId && MEVO_AI_SKILL_MAP[feature.primarySkillId]) &&
    feature.supportingSkillIds.every((s) => Boolean(MEVO_AI_SKILL_MAP[s]));
  if (!hasValidSkills) {
    missingAreas.push('missing_skills');
  }

  const hasKnownResources =
    feature.learningResourceIds.length > 0 &&
    feature.learningResourceIds.every((rid) => Boolean(KNOWLEDGE_SOURCE_MAP[rid]));
  const hasLearningPackage = Boolean(
    feature.learningPackageId &&
      (!options?.learningPackageMap || options.learningPackageMap.has(feature.learningPackageId))
  );
  if (!hasKnownResources || !hasLearningPackage) {
    missingAreas.push('missing_learning');
  }

  const hasOperational =
    feature.procedures.length > 0 &&
    feature.preconditions.length > 0 &&
    Boolean(
      feature.executionBackingKind === 'ui_handler' ||
        feature.executionBackingKind === 'local_storage' ||
        feature.handlerOrToolName
    );
  if (!hasOperational) {
    missingAreas.push('missing_operational_integration');
  }

  const hasValidation =
    feature.validationRules.length > 0 &&
    feature.failureConditions.length > 0 &&
    feature.knownLimitations.length > 0 &&
    feature.competencyTestIds.length > 0;
  if (!hasValidation) {
    missingAreas.push('missing_validation');
  }

  if (missingAreas.length === 0) {
    return { status: 'fully_covered', missingAreas };
  }

  if (missingAreas.includes('missing_skills')) {
    return { status: 'missing_skills', missingAreas };
  }
  if (missingAreas.includes('missing_learning')) {
    return { status: 'missing_learning', missingAreas };
  }
  if (missingAreas.includes('missing_operational_integration')) {
    return { status: 'missing_operational_integration', missingAreas };
  }
  if (missingAreas.includes('missing_validation')) {
    return { status: 'missing_validation', missingAreas };
  }
  return { status: 'partially_covered', missingAreas };
}

/**
 * Permanent architectural AI-readiness gate (Batch 4.7A Part A #8):
 * A new supported feature is NOT considered "AI-ready" until it satisfies
 * skill mapping, learning package & knowledge source linkage, operational
 * contracts/safety boundaries, failure/limitation specs, and validation tests.
 */
export function assertFeatureAiReady(
  feature: FeatureCapabilityDefinition,
  options?: { learningPackages?: readonly FeatureLearningPackage[] }
): FeatureAiReadinessGateResult {
  const pkgMap = options?.learningPackages
    ? new Map(options.learningPackages.map((p) => [p.id, p]))
    : undefined;
  const { status, missingAreas } = classifyFeatureStatus(feature, {
    learningPackageMap: pkgMap,
  });

  const validation = validateFeatureCapabilities([feature], {
    ...options,
    allowExternalHierarchyRefs: true,
  });
  const blockingReasons = [...missingAreas, ...validation.errors.map((e) => e.message)];

  return {
    ready: feature.isSupported && status === 'fully_covered' && validation.ok,
    featureId: feature.id,
    status,
    blockingReasons: Array.from(new Set(blockingReasons)),
  };
}

export interface AuditFeatureCoverageOptions extends ValidateFeatureCapabilitiesOptions {
  discoveredItems?: readonly FeatureDiscoveryItem[];
}

export function auditFeatureCoverage(
  features: readonly FeatureCapabilityDefinition[],
  options?: AuditFeatureCoverageOptions
): FeatureCoverageReport {
  const learningPackages = options?.learningPackages ?? [];
  const learningPackageMap = new Map(learningPackages.map((p) => [p.id, p]));
  const validation = validateFeatureCapabilities(features, options);
  const discovered = options?.discoveredItems ?? [];

  const featureStatuses: FeatureStatusSummary[] = features.map((f) => {
    const res = classifyFeatureStatus(f, { learningPackageMap });
    return {
      featureId: f.id,
      moduleId: f.moduleId,
      name: f.name,
      surfaceType: f.surfaceType,
      status: res.status,
      missingAreas: res.missingAreas,
    };
  });

  const statusByFeatureId = new Map(featureStatuses.map((s) => [s.featureId, s]));
  const featureById = new Map(features.map((f) => [f.id, f]));

  const uncoveredInventory: FeatureCoverageReport['uncoveredInventory'] = [];
  const mappedDiscoveryCount = discovered.filter(
    (d) => d.mappedFeatureId && featureById.has(d.mappedFeatureId)
  ).length;

  for (const item of discovered) {
    if (!item.isSupported) {
      uncoveredInventory.push({
        discoveryId: item.id,
        sourceAdapter: item.sourceAdapter,
        moduleId: item.moduleId,
        name: item.name,
        surfaceType: item.surfaceType,
        reason: 'Explicitly unsupported capability or boundary.',
        isSupported: false,
      });
      continue;
    }
    if (!item.mappedFeatureId || !featureById.has(item.mappedFeatureId)) {
      uncoveredInventory.push({
        discoveryId: item.id,
        sourceAdapter: item.sourceAdapter,
        moduleId: item.moduleId,
        name: item.name,
        surfaceType: item.surfaceType,
        reason: 'Discovered in codebase, not yet mapped to a granular FeatureCapabilityDefinition.',
        isSupported: true,
      });
      continue;
    }
    const fStatus = statusByFeatureId.get(item.mappedFeatureId);
    if (fStatus && fStatus.status !== 'fully_covered') {
      uncoveredInventory.push({
        discoveryId: item.id,
        sourceAdapter: item.sourceAdapter,
        moduleId: item.moduleId,
        name: item.name,
        surfaceType: item.surfaceType,
        reason: `Mapped to "${item.mappedFeatureId}" with incomplete coverage: ${fStatus.missingAreas.join(', ') || fStatus.status}.`,
        isSupported: true,
      });
    }
  }

  // Also ensure any registered feature with incomplete status not covered by a discovery item appears honestly
  const discoveredMappedIds = new Set(
    discovered.map((d) => d.mappedFeatureId).filter((x): x is string => Boolean(x))
  );
  for (const fs of featureStatuses) {
    if (!discoveredMappedIds.has(fs.featureId) && fs.status !== 'fully_covered') {
      uncoveredInventory.push({
        discoveryId: `reg:${fs.featureId}`,
        sourceAdapter: 'registered_feature_registry',
        moduleId: fs.moduleId,
        name: fs.name,
        surfaceType: fs.surfaceType,
        reason:
          fs.status === 'unavailable_or_unsupported'
            ? 'Explicitly unsupported boundary.'
            : `Registered feature has incomplete coverage: ${fs.missingAreas.join(', ') || fs.status}.`,
        isSupported: fs.status !== 'unavailable_or_unsupported',
      });
    }
  }

  // Module breakdown combining both discovery items and registered features
  const moduleIds = Array.from(
    new Set([...discovered.map((d) => d.moduleId), ...featureStatuses.map((f) => f.moduleId)])
  ).sort();

  const moduleBreakdown: FeatureModuleCoverageBreakdown[] = moduleIds.map((moduleId) => {
    const modDisc = discovered.filter((d) => d.moduleId === moduleId);
    const modFeat = featureStatuses.filter((f) => f.moduleId === moduleId);
    return {
      moduleId,
      discoveredCount: modDisc.length,
      mappedCount:
        modDisc.length > 0
          ? modDisc.filter((d) => d.mappedFeatureId && featureById.has(d.mappedFeatureId)).length
          : modFeat.length,
      fullyCoveredCount: modFeat.filter((f) => f.status === 'fully_covered').length,
      partiallyCoveredCount: modFeat.filter((f) => f.status === 'partially_covered').length,
      missingLearningCount: modFeat.filter((f) => f.missingAreas.includes('missing_learning')).length,
      missingSkillCount: modFeat.filter((f) => f.missingAreas.includes('missing_skills')).length,
      missingOperationalIntegrationCount: modFeat.filter((f) =>
        f.missingAreas.includes('missing_operational_integration')
      ).length,
      missingValidationCount: modFeat.filter((f) => f.missingAreas.includes('missing_validation')).length,
      unavailableOrUnsupportedCount: modFeat.filter((f) => f.status === 'unavailable_or_unsupported')
        .length,
    };
  });

  const fullyCoveredCount = featureStatuses.filter((f) => f.status === 'fully_covered').length;
  const partiallyCoveredCount = featureStatuses.filter((f) => f.status === 'partially_covered').length;
  const missingLearningCount = featureStatuses.filter((f) =>
    f.missingAreas.includes('missing_learning')
  ).length;
  const missingSkillCount = featureStatuses.filter((f) =>
    f.missingAreas.includes('missing_skills')
  ).length;
  const missingOperationalIntegrationCount = featureStatuses.filter((f) =>
    f.missingAreas.includes('missing_operational_integration')
  ).length;
  const missingValidationCount = featureStatuses.filter((f) =>
    f.missingAreas.includes('missing_validation')
  ).length;
  const unavailableOrUnsupportedCount = featureStatuses.filter(
    (f) => f.status === 'unavailable_or_unsupported'
  ).length;

  const discoveredCount = discovered.length > 0 ? discovered.length : features.length;
  const mappedCount = discovered.length > 0 ? mappedDiscoveryCount : features.length;

  return {
    generatedAtMs: Date.now(),
    discoveredCount,
    mappedCount,
    fullyCoveredCount,
    partiallyCoveredCount,
    missingLearningCount,
    missingSkillCount,
    missingOperationalIntegrationCount,
    missingValidationCount,
    unavailableOrUnsupportedCount,
    moduleBreakdown,
    featureStatuses,
    uncoveredInventory,
    validation,
    honestSummaryNote: `${discoveredCount} codebase surfaces discovered; ${mappedCount} mapped to feature definitions; ${fullyCoveredCount} registered features fully covered; ${missingLearningCount} lacking granular learning packages; ${unavailableOrUnsupportedCount} explicitly unsupported.`,
  };
}
