/**
 * MEVO CHARTS AI — Versioned Central Skill Registry (Batch 4)
 *
 * Exposes all 11 specialized skills with schema validation, domain/intent indexes,
 * and Knowledge Source traceability.
 */

import type { KnowledgeDomainId } from '../../knowledge/types.ts';
import { KNOWLEDGE_SOURCE_MAP } from '../../knowledge/sources.ts';
import { CORE_CHART_SKILLS } from './coreChartSkills.ts';
import { isKnownCanonicalTool } from './permissions.ts';
import { QUANT_RESEARCH_SKILLS } from './quantResearchSkills.ts';
import { TERMINAL_SKILLS } from './terminalSkills.ts';
import type { MevoSkillDefinition, SkillCategory, SkillId } from './types.ts';

export const MEVO_SKILL_REGISTRY_VERSION = '4.4.0';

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
  ...TERMINAL_SKILLS,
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

export function resolveSkillDependencyOrder(
  seedSkillIds: SkillId[],
  skillMap: Readonly<Record<string, MevoSkillDefinition>> = MEVO_AI_SKILL_MAP
): {
  ordered: MevoSkillDefinition[];
  addedDependencies: SkillId[];
  missingDependencies: Array<{ skillId: SkillId; dependencyId: string }>;
  circularDependencies: string[];
} {
  const seedSet = new Set<SkillId>(seedSkillIds);
  const visited = new Set<SkillId>();
  const visiting = new Set<SkillId>();
  const stack: SkillId[] = [];
  const ordered: MevoSkillDefinition[] = [];
  const addedDependencies: SkillId[] = [];
  const missingDependencies: Array<{ skillId: SkillId; dependencyId: string }> = [];
  const circularDependencies: string[] = [];

  const visit = (id: SkillId, isDirectSeed: boolean, callerId?: SkillId) => {
    if (visited.has(id)) return;
    if (visiting.has(id)) {
      const idx = stack.indexOf(id);
      const cycle = [...stack.slice(idx >= 0 ? idx : 0), id].join('->');
      circularDependencies.push(cycle);
      return;
    }
    const def = skillMap[id];
    if (!def) {
      if (callerId) {
        missingDependencies.push({ skillId: callerId, dependencyId: id });
      }
      return;
    }
    visiting.add(id);
    stack.push(id);
    const deps = [...def.dependencies].sort((a, b) => {
      const pa = skillMap[a]?.priorityOrder ?? 999;
      const pb = skillMap[b]?.priorityOrder ?? 999;
      return pa - pb;
    });
    for (const depId of deps) {
      visit(depId, false, id);
    }
    stack.pop();
    visiting.delete(id);
    visited.add(id);
    ordered.push(def);
    if (!isDirectSeed && !seedSet.has(id)) {
      addedDependencies.push(id);
    }
  };

  const sortedSeeds = [...seedSkillIds].sort((a, b) => {
    const pa = skillMap[a]?.priorityOrder ?? 999;
    const pb = skillMap[b]?.priorityOrder ?? 999;
    return pa - pb;
  });

  for (const id of sortedSeeds) {
    visit(id, true);
  }

  return {
    ordered,
    addedDependencies,
    missingDependencies,
    circularDependencies: Array.from(new Set(circularDependencies)),
  };
}

export interface SkillRegistryValidationResult {
  ok: boolean;
  totalSkills: number;
  missingRequiredSkills: SkillId[];
  duplicateSkillIds: string[];
  missingLearningResources: Array<{ skillId: SkillId; resourceId: string }>;
  missingDependencies: Array<{ skillId: SkillId; dependencyId: string }>;
  circularDependencies: string[];
  unknownToolOperations: Array<{ skillId: SkillId; toolName: string }>;
  errors: string[];
}

export function validateSkillRegistryIntegrity(
  skillsInput: readonly MevoSkillDefinition[] = MEVO_AI_SKILLS
): SkillRegistryValidationResult {
  const seen = new Set<string>();
  const duplicateSkillIds: string[] = [];
  const missingLearningResources: Array<{ skillId: SkillId; resourceId: string }> = [];
  const missingDependencies: Array<{ skillId: SkillId; dependencyId: string }> = [];
  const circularDependencies: string[] = [];
  const unknownToolOperations: Array<{ skillId: SkillId; toolName: string }> = [];
  const errors: string[] = [];

  const localMap = new Map<string, MevoSkillDefinition>();
  for (const skill of skillsInput) {
    if (seen.has(skill.skillId)) {
      duplicateSkillIds.push(skill.skillId);
      errors.push(`Duplicate skillId "${skill.skillId}".`);
    }
    seen.add(skill.skillId);
    localMap.set(skill.skillId, skill);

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
    for (const toolName of skill.permittedToolOperations) {
      if (!isKnownCanonicalTool(toolName)) {
        unknownToolOperations.push({ skillId: skill.skillId, toolName });
        errors.push(
          `Skill "${skill.skillId}" declares unknown tool operation "${toolName}".`
        );
      }
    }
  }

  // Dependency integrity + cycle detection
  for (const skill of skillsInput) {
    for (const depId of skill.dependencies || []) {
      if (depId === skill.skillId) {
        circularDependencies.push(`${skill.skillId}->${depId}`);
        errors.push(`Skill "${skill.skillId}" cannot depend on itself.`);
      } else if (!localMap.has(depId)) {
        missingDependencies.push({ skillId: skill.skillId, dependencyId: depId });
        errors.push(
          `Skill "${skill.skillId}" depends on missing skill "${depId}".`
        );
      }
    }
  }

  const visitState = new Map<string, 'visiting' | 'visited'>();
  const stack: string[] = [];
  const detectCycle = (id: string) => {
    const st = visitState.get(id);
    if (st === 'visited') return;
    if (st === 'visiting') {
      const idx = stack.indexOf(id);
      const cycle = [...stack.slice(idx), id].join('->');
      circularDependencies.push(cycle);
      errors.push(`Circular skill dependency detected: ${cycle}`);
      return;
    }
    visitState.set(id, 'visiting');
    stack.push(id);
    const def = localMap.get(id);
    if (def) {
      for (const dep of def.dependencies || []) {
        if (localMap.has(dep) && dep !== id) {
          detectCycle(dep);
        }
      }
    }
    stack.pop();
    visitState.set(id, 'visited');
  };

  for (const skill of skillsInput) {
    detectCycle(skill.skillId);
  }

  const missingRequiredSkills = REQUIRED_SKILL_IDS.filter((id) => !seen.has(id));
  for (const missingId of missingRequiredSkills) {
    errors.push(`Required skill "${missingId}" is missing from registry.`);
  }

  return {
    ok:
      errors.length === 0 &&
      missingRequiredSkills.length === 0 &&
      skillsInput.length >= REQUIRED_SKILL_IDS.length,
    totalSkills: skillsInput.length,
    missingRequiredSkills,
    duplicateSkillIds,
    missingLearningResources,
    missingDependencies,
    circularDependencies: Array.from(new Set(circularDependencies)),
    unknownToolOperations,
    errors,
  };
}
