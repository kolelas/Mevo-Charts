/**
 * MEVO CHARTS AI — Unified Feature Capability Registry
 */

import { REPLAY_FEATURE_CAPABILITIES } from './features/replayFeatures.ts';
import { TERMINAL_CORE_FEATURE_CAPABILITIES } from './features/terminalInventoryFeatures.ts';
import { REPLAY_LEARNING_PACKAGES } from './learning/replayLearning.ts';
import type { FeatureCapabilityDefinition, FeatureLearningPackage } from './types.ts';

export const MEVO_FEATURE_LEARNING_PACKAGES: readonly FeatureLearningPackage[] = [
  ...REPLAY_LEARNING_PACKAGES,
];

export const MEVO_FEATURE_LEARNING_PACKAGE_MAP: Readonly<Record<string, FeatureLearningPackage>> =
  Object.fromEntries(MEVO_FEATURE_LEARNING_PACKAGES.map((p) => [p.id, p]));

export const MEVO_FEATURE_CAPABILITIES: readonly FeatureCapabilityDefinition[] = [
  ...REPLAY_FEATURE_CAPABILITIES,
  ...TERMINAL_CORE_FEATURE_CAPABILITIES,
];

export const MEVO_FEATURE_CAPABILITY_MAP: Readonly<Record<string, FeatureCapabilityDefinition>> =
  Object.fromEntries(MEVO_FEATURE_CAPABILITIES.map((f) => [f.id, f]));

export function getFeatureCapabilitiesByModule(moduleId: string): FeatureCapabilityDefinition[] {
  return MEVO_FEATURE_CAPABILITIES.filter((f) => f.moduleId === moduleId);
}
