/**
 * MEVO CHARTS AI — Versioned Central Skill Registry (Batch 4)
 *
 * Exposes all 11 specialized skills with schema validation, domain/intent indexes,
 * and Knowledge Source traceability.
 */

import type { KnowledgeDomainId } from '../../knowledge/types.ts';
import { KNOWLEDGE_SOURCE_MAP } from '../../knowledge/sources.ts';
import { CORE_CHART_SKILLS } from './coreChartSkills.ts';
import { QUANT_RESEARCH_SKILLS } from './quantResearchSkills.ts';
import type { MevoSkillDefinition, SkillCategory, SkillId } from './types.ts';

export const MEVO_SKILL_REGISTRY_VERSION = '4.0.0';

export const REQUIRED_SKILL_IDS: readonly SkillId[] = [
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
] as const;

export const MEVO_AI_SKILLS: readonly MevoSkillDefinition[] = [
  ...CORE_CHART_SKILLS,
  ...QUANT_RESEARCH_SKILLS,
].sort((a, b) => a.priorityOrder - b.priorityOrder);

export const MEVO_AI_SKILL_MAP: Readonly<Record<SkillId, MevoSkillDefinition>> = Object.fromEntries(
  MEVO_AI_SKILLS.map((skill) => [skill.skillId, skill])
) as Readonly<Record<SkillId, MevoSkillDefinition>>;

export function getSkillById(skillId: SkillId): MevoSkillDefinition {
  return MEVO_AI_SKILL_MAP[skillId];
}

export function listRegisteredSkills(): MevoSkillDefinition[] {
  return [...MEVO_AI_SKILLS];
}

export function getSkillsByCategory(category: SkillCategory): MevoSkillDefinition[] {
  return MEVO_AI_SKILLS.filter((skill) => skill.category === category);
}

export function getSkillsForKnowledgeDomain(domainId: KnowledgeDomainId): MevoSkillDefinition[] {
  return MEVO_AI_SKILLS.filter((skill) => skill.knowledgeDomains.includes(domainId));
}

export interface SkillRegistryValidationResult {
  ok: boolean;
  totalSkills: number;
  missingRequiredSkills: SkillId[];
  duplicateSkillIds: string[];
  missingLearningResources: Array<{ skillId: SkillId; resourceId: string }>;
  errors: string[];
}

export function validateSkillRegistryIntegrity(): SkillRegistryValidationResult {
  const seen = new Set<string>();
  const duplicateSkillIds: string[] = [];
  const missingLearningResources: Array<{ skillId: SkillId; resourceId: string }> = [];
  const errors: string[] = [];

  for (const skill of MEVO_AI_SKILLS) {
    if (seen.has(skill.skillId)) {
      duplicateSkillIds.push(skill.skillId);
      errors.push(`Duplicate skillId "${skill.skillId}".`);
    }
    seen.add(skill.skillId);

    if (!skill.version.trim() || !skill.name.trim() || !skill.description.trim()) {
      errors.push(`Skill "${skill.skillId}" is missing required metadata.`);
    }
    if (skill.supportedTasks.length === 0 || skill.qualityValidationRules.length === 0) {
      errors.push(`Skill "${skill.skillId}" must define supportedTasks and qualityValidationRules.`);
    }
    for (const rid of skill.learningResourceIds) {
      if (!KNOWLEDGE_SOURCE_MAP[rid]) {
        missingLearningResources.push({ skillId: skill.skillId, resourceId: rid });
        errors.push(`Skill "${skill.skillId}" references unknown learningResourceId "${rid}".`);
      }
    }
  }

  const missingRequiredSkills = REQUIRED_SKILL_IDS.filter((id) => !seen.has(id));
  for (const missingId of missingRequiredSkills) {
    errors.push(`Required skill "${missingId}" is missing from registry.`);
  }

  return {
    ok: errors.length === 0 && MEVO_AI_SKILLS.length === REQUIRED_SKILL_IDS.length,
    totalSkills: MEVO_AI_SKILLS.length,
    missingRequiredSkills,
    duplicateSkillIds,
    missingLearningResources,
    errors,
  };
}
