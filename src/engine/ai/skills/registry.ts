/**
 * MEVO CHARTS AI — Versioned Central Skill Registry (Batch 4)
 *
 * Exposes all 18 specialized skills with schema validation, domain/intent indexes,
 * and Knowledge Source traceability.
 */

import type { KnowledgeDomainId } from '../../knowledge/types.ts';
import { KNOWLEDGE_SOURCE_MAP } from '../../knowledge/sources.ts';
import { CORE_CHART_SKILLS } from './coreChartSkills.ts';
import { isKnownCanonicalTool } from './permissions.ts';
import { QUANT_RESEARCH_SKILLS } from './quantResearchSkills.ts';
import { TERMINAL_SKILLS } from './terminalSkills.ts';
import { MARKET_REPLAY_INTELLIGENCE_SKILL } from './replaySkill.ts';
import {
  CANONICAL_SKILL_IDS,
  CANONICAL_SPECIALIST_ENGINE_IDS,
  type MevoSkillDefinition,
  type SkillCategory,
  type SkillId,
} from './types.ts';

export const MEVO_SKILL_REGISTRY_VERSION = '4.4.0';

export const REQUIRED_SKILL_IDS: readonly SkillId[] = CANONICAL_SKILL_IDS;

const CANONICAL_SKILL_ID_SET: ReadonlySet<string> = new Set<string>(CANONICAL_SKILL_IDS);
const CANONICAL_SPECIALIST_ENGINE_ID_SET: ReadonlySet<string> = new Set<string>(
  CANONICAL_SPECIALIST_ENGINE_IDS
);

export const MEVO_AI_SKILLS: readonly MevoSkillDefinition[] = [
  ...CORE_CHART_SKILLS,
  ...QUANT_RESEARCH_SKILLS,
  ...TERMINAL_SKILLS,
  MARKET_REPLAY_INTELLIGENCE_SKILL,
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

export interface SkillRegistryValidationOptions {
  /**
   * Optional list of skill IDs that have capability readiness specifications
   * (passed by `evaluation.ts` / `validateFullSkillRegistryIntegrity` to avoid
   * circular imports between `registry.ts` and `readiness.ts`).
   */
  readinessSpecIds?: readonly string[];
}

export interface SkillRegistryValidationResult {
  ok: boolean;
  totalSkills: number;
  missingRequiredSkills: SkillId[];
  invalidSkillIds: string[];
  duplicateSkillIds: string[];
  invalidSpecialistIds: Array<{ skillId: SkillId; specialistId: string | undefined }>;
  missingAnalyticalProcedures: SkillId[];
  missingFailureConditions: SkillId[];
  missingCompetencyTestIds: SkillId[];
  missingLearningResources: Array<{ skillId: SkillId; resourceId: string }>;
  missingDependencies: Array<{ skillId: SkillId; dependencyId: string }>;
  invalidRelatedSkills: Array<{ skillId: SkillId; relatedSkillId: string }>;
  circularDependencies: string[];
  unknownToolOperations: Array<{ skillId: SkillId; toolName: string }>;
  missingReadinessSpecs: SkillId[];
  errors: string[];
}

export function validateSkillRegistryIntegrity(
  skillsInput: readonly MevoSkillDefinition[] = MEVO_AI_SKILLS,
  options?: SkillRegistryValidationOptions
): SkillRegistryValidationResult {
  const seen = new Set<string>();
  const invalidSkillIds: string[] = [];
  const duplicateSkillIds: string[] = [];
  const invalidSpecialistIds: Array<{ skillId: SkillId; specialistId: string | undefined }> = [];
  const missingAnalyticalProcedures: SkillId[] = [];
  const missingFailureConditions: SkillId[] = [];
  const missingCompetencyTestIds: SkillId[] = [];
  const missingLearningResources: Array<{ skillId: SkillId; resourceId: string }> = [];
  const missingDependencies: Array<{ skillId: SkillId; dependencyId: string }> = [];
  const invalidRelatedSkills: Array<{ skillId: SkillId; relatedSkillId: string }> = [];
  const circularDependencies: string[] = [];
  const unknownToolOperations: Array<{ skillId: SkillId; toolName: string }> = [];
  const missingReadinessSpecs: SkillId[] = [];
  const errors: string[] = [];

  const localMap = new Map<string, MevoSkillDefinition>();
  for (const skill of skillsInput) {
    if (!CANONICAL_SKILL_ID_SET.has(skill.skillId)) {
      invalidSkillIds.push(String(skill.skillId));
      errors.push(`Unknown or non-canonical skillId "${String(skill.skillId)}".`);
    }
    if (seen.has(skill.skillId)) {
      duplicateSkillIds.push(skill.skillId);
      errors.push(`Duplicate skillId "${skill.skillId}".`);
    }
    seen.add(skill.skillId);
    localMap.set(skill.skillId, skill);

    if (!skill.version.trim() || !skill.name.trim() || !skill.description.trim()) {
      errors.push(`Skill "${skill.skillId}" is missing required metadata.`);
    }
    if (!skill.specialistId || !CANONICAL_SPECIALIST_ENGINE_ID_SET.has(skill.specialistId)) {
      invalidSpecialistIds.push({ skillId: skill.skillId, specialistId: skill.specialistId });
      errors.push(
        `Skill "${skill.skillId}" is missing a valid canonical specialistId (got "${String(skill.specialistId)}").`
      );
    }
    if (
      skill.supportedTasks.length === 0 ||
      skill.qualityValidationRules.length === 0 ||
      skill.evidenceRequirements.length === 0 ||
      skill.knownLimitations.length === 0 ||
      skill.knowledgeDomains.length === 0
    ) {
      errors.push(
        `Skill "${skill.skillId}" must define supportedTasks, qualityValidationRules, evidenceRequirements, knownLimitations, and knowledgeDomains.`
      );
    }
    if (!Array.isArray(skill.analyticalProcedures) || skill.analyticalProcedures.length === 0) {
      missingAnalyticalProcedures.push(skill.skillId);
      errors.push(`Skill "${skill.skillId}" must declare non-empty analyticalProcedures.`);
    }
    if (!Array.isArray(skill.failureConditions) || skill.failureConditions.length === 0) {
      missingFailureConditions.push(skill.skillId);
      errors.push(`Skill "${skill.skillId}" must declare non-empty failureConditions.`);
    }
    if (!Array.isArray(skill.competencyTestIds) || skill.competencyTestIds.length === 0) {
      missingCompetencyTestIds.push(skill.skillId);
      errors.push(`Skill "${skill.skillId}" must declare non-empty competencyTestIds.`);
    }
    if (!Array.isArray(skill.learningResourceIds) || skill.learningResourceIds.length === 0) {
      missingLearningResources.push({ skillId: skill.skillId, resourceId: '<empty>' });
      errors.push(`Skill "${skill.skillId}" must declare at least one learningResourceId.`);
    } else {
      for (const rid of skill.learningResourceIds) {
        if (!KNOWLEDGE_SOURCE_MAP[rid]) {
          missingLearningResources.push({ skillId: skill.skillId, resourceId: rid });
          errors.push(`Skill "${skill.skillId}" references unknown learningResourceId "${rid}".`);
        }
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

  // Dependency & related-skill integrity + cycle detection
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
    for (const relId of skill.relatedSkills || []) {
      if (relId === skill.skillId) {
        invalidRelatedSkills.push({ skillId: skill.skillId, relatedSkillId: relId });
        errors.push(`Skill "${skill.skillId}" should not list itself in relatedSkills.`);
      } else if (!localMap.has(relId)) {
        invalidRelatedSkills.push({ skillId: skill.skillId, relatedSkillId: relId });
        errors.push(`Skill "${skill.skillId}" references missing relatedSkill "${relId}".`);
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

  if (options?.readinessSpecIds) {
    const readinessSet = new Set<string>(options.readinessSpecIds);
    for (const skill of skillsInput) {
      if (!readinessSet.has(skill.skillId)) {
        missingReadinessSpecs.push(skill.skillId);
        errors.push(`Skill "${skill.skillId}" is missing a capability readiness spec.`);
      }
    }
  }

  return {
    ok:
      errors.length === 0 &&
      missingRequiredSkills.length === 0 &&
      invalidSkillIds.length === 0 &&
      duplicateSkillIds.length === 0 &&
      skillsInput.length === REQUIRED_SKILL_IDS.length,
    totalSkills: skillsInput.length,
    missingRequiredSkills,
    invalidSkillIds,
    duplicateSkillIds,
    invalidSpecialistIds,
    missingAnalyticalProcedures,
    missingFailureConditions,
    missingCompetencyTestIds,
    missingLearningResources,
    missingDependencies,
    invalidRelatedSkills,
    circularDependencies: Array.from(new Set(circularDependencies)),
    unknownToolOperations,
    missingReadinessSpecs,
    errors,
  };
}
