/**
 * MEVO CHARTS AI — Unified Terminal-Wide Feature Capability Registry
 *
 * Pure `.ts` imports only (Node 22 native ESM safe for direct server import).
 */

import { ALERTS_AND_SCANNER_FEATURES } from './features/alertsAndScannerFeatures.ts';
import { CHART_AND_INDICATOR_FEATURES } from './features/chartAndIndicatorFeatures.ts';
import { DRAWING_FEATURE_CAPABILITIES } from './features/drawingFeatures.ts';
import { REPLAY_FEATURE_CAPABILITIES } from './features/replayFeatures.ts';
import { RESEARCH_WORKSPACE_FEATURES } from './features/researchWorkspaceFeatures.ts';
import { WORKSPACE_SETTINGS_AI_FEATURES } from './features/workspaceSettingsAiFeatures.ts';
import { ALL_TERMINAL_LEARNING_PACKAGES } from './learning/retriever.ts';
import type { FeatureCapabilityDefinition, FeatureLearningPackage } from './types.ts';

export const MEVO_FEATURE_LEARNING_PACKAGES: readonly FeatureLearningPackage[] =
  ALL_TERMINAL_LEARNING_PACKAGES;

export const MEVO_FEATURE_LEARNING_PACKAGE_MAP: Readonly<Record<string, FeatureLearningPackage>> =
  Object.fromEntries(MEVO_FEATURE_LEARNING_PACKAGES.map((p) => [p.id, p]));

export const MEVO_FEATURE_CAPABILITIES: readonly FeatureCapabilityDefinition[] = [
  ...REPLAY_FEATURE_CAPABILITIES,
  ...CHART_AND_INDICATOR_FEATURES,
  ...DRAWING_FEATURE_CAPABILITIES,
  ...ALERTS_AND_SCANNER_FEATURES,
  ...RESEARCH_WORKSPACE_FEATURES,
  ...WORKSPACE_SETTINGS_AI_FEATURES,
];

export const MEVO_FEATURE_CAPABILITY_MAP: Readonly<Record<string, FeatureCapabilityDefinition>> =
  Object.fromEntries(MEVO_FEATURE_CAPABILITIES.map((f) => [f.id, f]));

export function getFeatureCapabilitiesByModule(moduleId: string): FeatureCapabilityDefinition[] {
  return MEVO_FEATURE_CAPABILITIES.filter((f) => f.moduleId === moduleId);
}

export function getFeatureLearningPackageForFeature(
  featureId: string
): FeatureLearningPackage | undefined {
  const def = MEVO_FEATURE_CAPABILITY_MAP[featureId];
  if (!def?.learningPackageId) return undefined;
  return MEVO_FEATURE_LEARNING_PACKAGE_MAP[def.learningPackageId];
}
