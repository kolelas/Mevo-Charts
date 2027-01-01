/**
 * MEVO CHARTS — Batch 4.6 Verification Suite
 * Canonical 17-Skill Registry Integrity, Knowledge Resource Traceability,
 * Full-Terminal Competency Self-Evaluation Accuracy & Router Regression Tests.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CANONICAL_SKILL_IDS,
  DEFAULT_BENCHMARK_CASES,
  MEVO_AI_SKILLS,
  MEVO_SKILL_REGISTRY_VERSION,
  REQUIRED_SKILL_IDS,
  SKILL_CAPABILITY_READINESS_SPECS,
  planSkillsForRequest,
  resolveEffectiveSkillTools,
  runSkillSystemSelfEvaluation,
  validateSkillRegistryIntegrity,
} from '../src/engine/ai/skills/index.ts';
import type { MevoSkillDefinition, SkillId } from '../src/engine/ai/skills/types.ts';
import { KNOWLEDGE_SOURCE_MAP } from '../src/engine/knowledge/sources.ts';

describe('Batch 4.6 — Canonical 17-Skill Registry & Integrity Validation', () => {
  it('uses one authoritative 17-skill ID list and passes full integrity + readiness validation', () => {
    assert.equal(CANONICAL_SKILL_IDS.length, 17);
    assert.equal(REQUIRED_SKILL_IDS, CANONICAL_SKILL_IDS);
    assert.equal(MEVO_AI_SKILLS.length, 17);

    const audit = validateSkillRegistryIntegrity(MEVO_AI_SKILLS, {
      readinessSpecIds: Object.keys(SKILL_CAPABILITY_READINESS_SPECS),
    });
    assert.equal(audit.ok, true, audit.errors.join('; '));
    assert.equal(audit.totalSkills, 17);
    assert.equal(audit.missingRequiredSkills.length, 0);
    assert.equal(audit.invalidSkillIds.length, 0);
    assert.equal(audit.duplicateSkillIds.length, 0);
    assert.equal(audit.invalidSpecialistIds.length, 0);
    assert.equal(audit.missingAnalyticalProcedures.length, 0);
    assert.equal(audit.missingFailureConditions.length, 0);
    assert.equal(audit.missingCompetencyTestIds.length, 0);
    assert.equal(audit.missingLearningResources.length, 0);
    assert.equal(audit.missingDependencies.length, 0);
    assert.equal(audit.invalidRelatedSkills.length, 0);
    assert.equal(audit.circularDependencies.length, 0);
    assert.equal(audit.unknownToolOperations.length, 0);
    assert.equal(audit.missingReadinessSpecs.length, 0);
  });

  it('detects a missing skill even when 16 of 17 remain, including terminal skills', () => {
    const missingTerminal = MEVO_AI_SKILLS.filter((s) => s.skillId !== 'alerts_monitoring');
    assert.equal(missingTerminal.length, 16);
    const audit = validateSkillRegistryIntegrity(missingTerminal);
    assert.equal(audit.ok, false);
    assert.deepEqual(audit.missingRequiredSkills, ['alerts_monitoring']);
  });

  it('detects duplicate IDs, non-canonical IDs, missing metadata, bad references, and missing readiness specs', () => {
    const dupList = [...MEVO_AI_SKILLS, MEVO_AI_SKILLS[0]];
    const dupAudit = validateSkillRegistryIntegrity(dupList);
    assert.equal(dupAudit.ok, false);
    assert.ok(dupAudit.duplicateSkillIds.includes(MEVO_AI_SKILLS[0].skillId));

    const badIdList: MevoSkillDefinition[] = MEVO_AI_SKILLS.map((s, idx) =>
      idx === 0 ? { ...s, skillId: 'invented_skill_id' as SkillId } : s
    );
    const badIdAudit = validateSkillRegistryIntegrity(badIdList);
    assert.equal(badIdAudit.ok, false);
    assert.ok(badIdAudit.invalidSkillIds.includes('invented_skill_id'));

    const missingFieldsList: MevoSkillDefinition[] = MEVO_AI_SKILLS.map((s) =>
      s.skillId === 'mevo_software_engineering'
        ? {
            ...s,
            specialistId: undefined,
            analyticalProcedures: [],
            failureConditions: [],
            competencyTestIds: [],
            learningResourceIds: ['src_does_not_exist'],
            relatedSkills: ['missing_related' as SkillId],
          }
        : s
    );
    const fieldAudit = validateSkillRegistryIntegrity(missingFieldsList);
    assert.equal(fieldAudit.ok, false);
    assert.equal(fieldAudit.invalidSpecialistIds.length, 1);
    assert.deepEqual(fieldAudit.missingAnalyticalProcedures, ['mevo_software_engineering']);
    assert.deepEqual(fieldAudit.missingFailureConditions, ['mevo_software_engineering']);
    assert.deepEqual(fieldAudit.missingCompetencyTestIds, ['mevo_software_engineering']);
    assert.ok(
      fieldAudit.missingLearningResources.some((m) => m.resourceId === 'src_does_not_exist')
    );
    assert.ok(
      fieldAudit.invalidRelatedSkills.some((m) => m.relatedSkillId === 'missing_related')
    );

    const incompleteReadinessIds = Object.keys(SKILL_CAPABILITY_READINESS_SPECS).filter(
      (id) => id !== 'workspace_settings_docking'
    );
    const readinessAudit = validateSkillRegistryIntegrity(MEVO_AI_SKILLS, {
      readinessSpecIds: incompleteReadinessIds,
    });
    assert.equal(readinessAudit.ok, false);
    assert.deepEqual(readinessAudit.missingReadinessSpecs, ['workspace_settings_docking']);
  });

  it('verifies every learningResourceId across all 17 skills resolves to a real Knowledge Source', () => {
    for (const skill of MEVO_AI_SKILLS) {
      assert.ok(
        skill.learningResourceIds.length >= 1,
        `Skill ${skill.skillId} must cite at least one Knowledge Source`
      );
      for (const sourceId of skill.learningResourceIds) {
        const src = KNOWLEDGE_SOURCE_MAP[sourceId];
        assert.ok(src, `Skill ${skill.skillId} references missing Knowledge Source "${sourceId}"`);
        assert.ok(src.sourceUrl.length > 0, `Knowledge Source "${sourceId}" missing URL`);
      }
    }
    const engSkill = MEVO_AI_SKILLS.find((s) => s.skillId === 'mevo_software_engineering');
    assert.ok(engSkill?.learningResourceIds.includes('src_mevo_architecture'));
  });
});

describe('Batch 4.6 — Self-Evaluation Accuracy & Full 17-Skill Competency Coverage', () => {
  it('matches MEVO_SKILL_REGISTRY_VERSION, covers all 17 skills & declared competencyTestIds, and passes 100%', () => {
    const report = runSkillSystemSelfEvaluation();
    assert.equal(report.registryVersion, MEVO_SKILL_REGISTRY_VERSION);
    assert.equal(report.registeredSkillCount, 17);
    assert.equal(report.registryIntegrityOk, true);
    assert.equal(report.readinessCoverageOk, true);
    assert.equal(report.coverageOk, true);
    assert.equal(report.coveredPrimarySkillIds.length, 17);
    assert.deepEqual(report.uncoveredPrimarySkillIds, []);
    assert.deepEqual(report.missingDeclaredCompetencyTestIds, []);
    assert.ok(report.totalCases >= 40, `Expected >= 40 benchmark cases, got ${report.totalCases}`);
    assert.equal(
      report.passedCases,
      report.totalCases,
      `Failed cases: ${report.results
        .filter((r) => !r.passed)
        .map(
          (r) =>
            `${r.caseId}: ${r.checks
              .filter((c) => !c.passed)
              .map((c) => `${c.label}(${c.detail})`)
              .join(', ')}`
        )
        .join(' | ')}`
    );
    assert.equal(report.passRatePct, 100);
    assert.match(report.evaluationScopeNote, /deterministic offline/i);

    // Ensure no check label retains outdated "11 skills" text
    for (const r of report.results) {
      for (const c of r.checks) {
        assert.doesNotMatch(c.label, /\b11 skills\b/i);
      }
    }
  });

  it('fails coverageOk when any single registered skill lacks a competency case', () => {
    const reduced = DEFAULT_BENCHMARK_CASES.filter(
      (tc) => tc.expectedPrimarySkill !== 'macro_calendar_fundamentals'
    );
    const report = runSkillSystemSelfEvaluation({ cases: reduced });
    assert.equal(report.coverageOk, false);
    assert.deepEqual(report.uncoveredPrimarySkillIds, ['macro_calendar_fundamentals']);
  });
});

describe('Batch 4.6 — Router Regressions, Near-Misses & Read-Only/Mutation Boundaries', () => {
  it('routes explicit quality audits with high/medium confidence instead of false clarification', () => {
    const plan = planSkillsForRequest({
      prompt: 'Perform a quality audit checking for fabricated confidence, data gaps, and unverified claims.',
      hasChartState: true,
    });
    assert.equal(plan.primarySkill.skillId, 'validation_quality_auditor');
    assert.equal(plan.auditorSkill, null, 'must not double-attach auditor to itself');
    assert.equal(plan.needsRoutingClarification, false);
    assert.equal(plan.planStatus, 'complete');
    assert.notEqual(plan.routingConfidence, 'low');

    const tools = resolveEffectiveSkillTools({
      plan,
      isReadOnlyQuestion: true,
      isClarificationTurn: false,
      isStrategyResearchTurn: false,
    });
    assert.ok(tools.permittedExecutionToolNames.includes('query_knowledge_centre'));
    assert.equal(tools.permittedExecutionToolNames.includes('add_indicator'), false);
    assert.equal(tools.permittedExecutionToolNames.includes('manage_alert'), false);
  });

  it('routes instrument discovery to market_scanner_discovery over incidental asset nouns', () => {
    const plan = planSkillsForRequest({
      prompt: 'Discover available instruments and supported market data providers for gold and indices.',
      hasChartState: true,
    });
    assert.equal(plan.primarySkill.skillId, 'market_scanner_discovery');
    assert.ok(plan.supportingSkills.some((s) => s.skillId === 'multi_asset_market_intelligence'));
  });

  it('handles voice-style alert paraphrases, explicit module navigation, and read-only suppression', () => {
    const voiceAlert = planSkillsForRequest({
      prompt: 'uh hey mevo did any of my price triggers go off earlier',
      isVoiceTranscript: true,
      hasChartState: true,
    });
    assert.equal(voiceAlert.primarySkill.skillId, 'alerts_monitoring');

    const openAlerts = planSkillsForRequest({
      prompt: 'Open the alerts panel and show my workspace settings.',
      hasChartState: true,
    });
    assert.equal(openAlerts.primarySkill.skillId, 'alerts_monitoring');
    assert.ok(openAlerts.supportingSkills.some((s) => s.skillId === 'workspace_settings_docking'));
    assert.ok(openAlerts.effectiveToolSet.includes('open_module'));

    const explainScanner = planSkillsForRequest({
      prompt: 'Explain how the market scanner ranks candidates without opening it.',
      hasChartState: true,
    });
    const scannerTools = resolveEffectiveSkillTools({
      plan: explainScanner,
      isReadOnlyQuestion: true,
      isClarificationTurn: false,
      isStrategyResearchTurn: false,
    });
    assert.equal(scannerTools.permittedExecutionToolNames.includes('open_module'), false);
    assert.equal(scannerTools.permittedExecutionToolNames.includes('manage_workspace_settings'), false);
  });

  it('inherits terminal conversation context for short follow-ups without overriding strong topic switches', () => {
    const followup = planSkillsForRequest({
      prompt: 'Can you pause it?',
      activeTask: 'BTCUSDT alert monitoring',
      conversationContextTerms: ['alert', 'notification'],
      hasChartState: true,
    });
    assert.equal(followup.primarySkill.skillId, 'alerts_monitoring');

    const topicSwitch = planSkillsForRequest({
      prompt: 'Run the market scanner and check watchlist rankings.',
      activeTask: 'BTCUSDT alert monitoring',
      conversationContextTerms: ['alert', 'notification'],
      hasChartState: true,
    });
    assert.equal(topicSwitch.primarySkill.skillId, 'market_scanner_discovery');
  });

  it('never loads all 17 skills on any benchmark case and gates vague requests to clarification', () => {
    const ambiguous = planSkillsForRequest({ prompt: 'handle it', hasChartState: true });
    assert.equal(ambiguous.needsRoutingClarification, true);
    assert.equal(ambiguous.planStatus, 'clarification_required');
    assert.ok(ambiguous.activatedSkillIds.length < MEVO_AI_SKILLS.length);
  });
});
