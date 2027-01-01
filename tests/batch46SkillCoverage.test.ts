/**
 * MEVO CHARTS — Batch 4.6 Verification Suite
 * Canonical 17-Skill Registry Integrity, Knowledge Resource Traceability,
 * Full-Terminal Competency Self-Evaluation Accuracy, Router Regressions,
 * and Production Intent -> Semantic -> Router -> Tool -> Action Alignment Tests.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { interpretUserPromptDeterministic } from '../server/aiSemanticInterpreter.ts';
import {
  MEVO_CHART_TOOLS,
  VALID_MODULE_ENUM,
  classifyUserIntent,
  isActionIntent,
  isExplicitModuleNavigationRequest,
} from '../server/aiTools.ts';
import {
  doesActionRequireApproval,
  validateMevoChatAction,
} from '../src/engine/ai/chatActions.ts';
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

function runProductionRoutingPipeline(prompt: string, opts?: { isVoiceTranscript?: boolean }) {
  const rawIntent = classifyUserIntent(prompt, false);
  const semantic = interpretUserPromptDeterministic({
    prompt,
    hasAttachment: false,
    isVoiceTranscript: opts?.isVoiceTranscript,
  });
  const baseIntent =
    semantic.primaryIntent === 'follow_up_clarification' ||
    semantic.primaryIntent === 'follow_up_correction'
      ? rawIntent
      : semantic.primaryIntent;
  const isReadOnlyQuestion =
    !semantic.requiresChartMutation &&
    (semantic.primaryIntent === 'explain' || semantic.primaryIntent === 'analyze');
  const isClarificationTurn = Boolean(semantic.shouldClarify && !isReadOnlyQuestion);
  const isActionRequest = !isReadOnlyQuestion && !isClarificationTurn && isActionIntent(baseIntent);

  const plan = planSkillsForRequest({
    prompt,
    semantic,
    intent: baseIntent,
    isActionFastPath: isActionRequest,
    isVoiceTranscript: opts?.isVoiceTranscript,
    hasChartState: true,
  });

  const enforceLowConfidenceClarification = Boolean(plan.needsRoutingClarification);
  const finalIsReadOnly =
    !enforceLowConfidenceClarification &&
    !semantic.requiresChartMutation &&
    (semantic.primaryIntent === 'explain' || semantic.primaryIntent === 'analyze');
  const finalIsClarification = Boolean(
    enforceLowConfidenceClarification || (semantic.shouldClarify && !finalIsReadOnly)
  );
  const effectiveTools = resolveEffectiveSkillTools({
    plan,
    isReadOnlyQuestion: finalIsReadOnly,
    isClarificationTurn: finalIsClarification,
    isStrategyResearchTurn: baseIntent === 'script_or_strategy',
    baseIntent,
  });

  return {
    rawIntent,
    semantic,
    baseIntent,
    isReadOnlyQuestion: finalIsReadOnly,
    isClarificationTurn: finalIsClarification,
    isActionRequest,
    plan,
    effectiveTools,
  };
}

describe('Batch 4.6 — Canonical 18-Skill Registry & Integrity Validation', () => {
  it('uses one authoritative 18-skill ID list and passes full integrity + readiness validation', () => {
    assert.equal(CANONICAL_SKILL_IDS.length, 18);
    assert.equal(REQUIRED_SKILL_IDS, CANONICAL_SKILL_IDS);
    assert.equal(MEVO_AI_SKILLS.length, 18);

    const audit = validateSkillRegistryIntegrity(MEVO_AI_SKILLS, {
      readinessSpecIds: Object.keys(SKILL_CAPABILITY_READINESS_SPECS),
    });
    assert.equal(audit.ok, true, audit.errors.join('; '));
    assert.equal(audit.totalSkills, 18);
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

  it('detects a missing skill even when 17 of 18 remain, including terminal skills', () => {
    const missingTerminal = MEVO_AI_SKILLS.filter((s) => s.skillId !== 'alerts_monitoring');
    assert.equal(missingTerminal.length, 17);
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

describe('Batch 4.6 — Self-Evaluation Accuracy & Full 18-Skill Competency Coverage', () => {
  it('matches MEVO_SKILL_REGISTRY_VERSION, covers all 18 skills & declared competencyTestIds, and passes 100%', () => {
    const report = runSkillSystemSelfEvaluation();
    assert.equal(report.registryVersion, MEVO_SKILL_REGISTRY_VERSION);
    assert.equal(report.registeredSkillCount, 18);
    assert.equal(report.registryIntegrityOk, true);
    assert.equal(report.readinessCoverageOk, true);
    assert.equal(report.coverageOk, true);
    assert.equal(report.coveredPrimarySkillIds.length, 18);
    assert.deepEqual(report.uncoveredPrimarySkillIds, []);
    assert.deepEqual(report.missingDeclaredCompetencyTestIds, []);
    assert.ok(report.totalCases >= 50, `Expected >= 50 benchmark cases, got ${report.totalCases}`);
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

describe('Batch 4.6 — Production Intent, Semantic, Router & Module Tool Alignment', () => {
  it('keeps server open_module enum schema and client action validator in exact 1:1 parity', () => {
    const openModuleTool = MEVO_CHART_TOOLS.find((t) => t.name === 'open_module');
    assert.ok(openModuleTool, 'open_module tool declaration must exist');
    const schemaProps = openModuleTool.parameters.properties as { module?: { enum?: string[] } };
    const schemaEnum = schemaProps.module?.enum ?? [];
    assert.deepEqual(schemaEnum, [...VALID_MODULE_ENUM]);
    assert.equal(schemaEnum.length, 13);

    for (const mod of VALID_MODULE_ENUM) {
      const valid = validateMevoChatAction({ type: 'open_module', module: mod });
      assert.equal(valid.ok, true, `Expected module "${mod}" to validate cleanly`);
    }

    const unsupported = validateMevoChatAction({ type: 'open_module', module: 'rocketship' });
    assert.equal(unsupported.ok, false);
  });

  it('routes explicit navigation to alerts, workspace, settings, scanner, journal, calendar & Quant Lab through the full production pipeline', () => {
    const cases: Array<{ prompt: string; module: string; expectSkill?: SkillId; expectTool?: string }> = [
      { prompt: 'Open the alerts panel.', module: 'alerts', expectSkill: 'alerts_monitoring', expectTool: 'inspect_alerts' },
      {
        prompt: 'Open the alerts panel and show my workspace settings.',
        module: 'alerts',
        expectSkill: 'alerts_monitoring',
        expectTool: 'inspect_workspace_settings',
      },
      { prompt: 'Open workspace settings.', module: 'settings', expectSkill: 'workspace_settings_docking', expectTool: 'inspect_workspace_settings' },
      { prompt: 'Open the workspace manager.', module: 'workspace', expectTool: 'inspect_workspace_settings' },
      { prompt: 'Open the scanner.', module: 'scanner', expectSkill: 'market_scanner_discovery' },
      { prompt: 'Open the journal.', module: 'journal' },
      { prompt: 'Open the calendar.', module: 'calendar' },
      { prompt: 'Open Quant Lab.', module: 'quant_lab' },
    ];

    for (const tc of cases) {
      const res = runProductionRoutingPipeline(tc.prompt);
      assert.equal(res.rawIntent, 'open_module', `classifyUserIntent failed for "${tc.prompt}"`);
      assert.equal(res.semantic.primaryIntent, 'open_module', `semantic failed for "${tc.prompt}"`);
      assert.equal(res.isReadOnlyQuestion, false, `"${tc.prompt}" must not be downgraded to read-only`);
      assert.equal(res.isActionRequest, true, `"${tc.prompt}" must be an action request`);
      assert.equal(res.effectiveTools.toolMode, 'native_tools');
      assert.ok(
        res.effectiveTools.exposedToolNames.includes('open_module'),
        `open_module must be exposed for "${tc.prompt}"`
      );
      assert.ok(
        res.effectiveTools.permittedExecutionToolNames.includes('open_module'),
        `open_module must be permitted for "${tc.prompt}"`
      );
      if (tc.expectSkill) {
        assert.equal(res.plan.primarySkill.skillId, tc.expectSkill);
      }
      if (tc.expectTool) {
        assert.ok(
          res.effectiveTools.permittedExecutionToolNames.includes(tc.expectTool),
          `Expected "${tc.expectTool}" permitted for "${tc.prompt}"`
        );
      }
      assert.equal(validateMevoChatAction({ type: 'open_module', module: tc.module }).ok, true);
    }
  });

  it('keeps educational questions and read-only alert/workspace inspections strictly read-only without navigation or mutation tools', () => {
    const readOnlyCases: Array<{ prompt: string; expectedReadOnlyTool: string; forbidden: string[] }> = [
      {
        prompt: 'Explain how the alerts panel works.',
        expectedReadOnlyTool: 'inspect_alerts',
        forbidden: ['open_module', 'manage_alert', 'create_alert', 'add_indicator', 'clear_drawings'],
      },
      {
        prompt: 'Explain how workspaces and settings work.',
        expectedReadOnlyTool: 'inspect_workspace_settings',
        forbidden: ['open_module', 'manage_workspace_settings', 'add_indicator', 'clear_drawings'],
      },
      {
        prompt: 'Show my active alerts and supported alert conditions.',
        expectedReadOnlyTool: 'inspect_alerts',
        forbidden: ['open_module', 'manage_alert', 'create_alert', 'log_journal_entry'],
      },
      {
        prompt: 'Inspect my saved workspaces, chart templates, and dock module locations.',
        expectedReadOnlyTool: 'inspect_workspace_settings',
        forbidden: ['open_module', 'manage_workspace_settings', 'manage_alert', 'clear_drawings'],
      },
      {
        prompt: 'Show me my active alerts.',
        expectedReadOnlyTool: 'inspect_alerts',
        forbidden: ['open_module', 'manage_alert', 'create_alert', 'clear_drawings'],
      },
      {
        prompt: 'Show me my workspace settings.',
        expectedReadOnlyTool: 'inspect_workspace_settings',
        forbidden: ['open_module', 'manage_workspace_settings', 'clear_drawings'],
      },
      {
        prompt: 'What happens when I open the alerts panel?',
        expectedReadOnlyTool: 'inspect_alerts',
        forbidden: ['open_module', 'manage_alert', 'create_alert', 'clear_drawings'],
      },
      {
        prompt: 'What happens if I open workspace settings?',
        expectedReadOnlyTool: 'inspect_workspace_settings',
        forbidden: ['open_module', 'manage_workspace_settings', 'clear_drawings'],
      },
      {
        prompt: 'Explain how the market scanner ranks candidates without opening it.',
        expectedReadOnlyTool: 'inspect_scanner_state',
        forbidden: ['open_module', 'manage_workspace_settings', 'add_indicator'],
      },
    ];

    for (const tc of readOnlyCases) {
      const res = runProductionRoutingPipeline(tc.prompt);
      assert.equal(res.isReadOnlyQuestion, true, `"${tc.prompt}" must stay read-only`);
      assert.equal(res.isActionRequest, false, `"${tc.prompt}" must not trigger action mode`);
      assert.equal(res.effectiveTools.toolMode, 'readonly_tools');
      assert.ok(
        res.effectiveTools.permittedExecutionToolNames.includes(tc.expectedReadOnlyTool),
        `Expected read-only tool "${tc.expectedReadOnlyTool}" for "${tc.prompt}"`
      );
      for (const tool of tc.forbidden) {
        assert.equal(
          res.effectiveTools.permittedExecutionToolNames.includes(tool),
          false,
          `Forbidden tool "${tool}" must never be permitted for read-only prompt "${tc.prompt}"`
        );
      }
    }
  });

  it('rejects unsupported module navigation without fabricating a destination', () => {
    const prompt = 'Open the nonexistent rocketship module.';
    assert.equal(isExplicitModuleNavigationRequest(prompt), false);
    const res = runProductionRoutingPipeline(prompt);
    assert.notEqual(res.rawIntent, 'open_module');
    assert.notEqual(res.semantic.primaryIntent, 'open_module');
    assert.equal(res.effectiveTools.exposedToolNames.includes('open_module'), false);
    assert.equal(res.effectiveTools.permittedExecutionToolNames.includes('open_module'), false);
    assert.equal(validateMevoChatAction({ type: 'open_module', module: 'rocketship' }).ok, false);
  });

  it('preserves existing approval rules for alert/workspace mutations and auto-applied open_module', () => {
    assert.equal(
      doesActionRequireApproval({ type: 'open_module', module: 'alerts' }, { autoApply: true }),
      true
    );
    assert.equal(
      doesActionRequireApproval({ type: 'open_module', module: 'workspace' }, { autoApply: true }),
      true
    );
    assert.equal(
      doesActionRequireApproval({ type: 'open_module', module: 'settings' }, { autoApply: true }),
      true
    );
    assert.equal(
      doesActionRequireApproval(
        { type: 'manage_alert', operation: 'delete', alertId: 'a1' },
        { autoApply: true }
      ),
      true
    );
    assert.equal(
      doesActionRequireApproval(
        { type: 'manage_workspace_settings', operation: 'switch_workspace', workspaceId: 'ws1' },
        { autoApply: true }
      ),
      true
    );
  });

  it('retains Batch 4.6 router regressions, voice paraphrases, context inheritance, and clarification gating', () => {
    const auditPlan = planSkillsForRequest({
      prompt: 'Perform a quality audit checking for fabricated confidence, data gaps, and unverified claims.',
      hasChartState: true,
    });
    assert.equal(auditPlan.primarySkill.skillId, 'validation_quality_auditor');
    assert.equal(auditPlan.auditorSkill, null);
    assert.equal(auditPlan.needsRoutingClarification, false);
    assert.equal(auditPlan.planStatus, 'complete');
    assert.notEqual(auditPlan.routingConfidence, 'low');

    const discoveryPlan = planSkillsForRequest({
      prompt: 'Discover available instruments and supported market data providers for gold and indices.',
      hasChartState: true,
    });
    assert.equal(discoveryPlan.primarySkill.skillId, 'market_scanner_discovery');
    assert.ok(discoveryPlan.supportingSkills.some((s) => s.skillId === 'multi_asset_market_intelligence'));

    const voiceAlert = runProductionRoutingPipeline(
      'uh hey mevo did any of my price triggers go off earlier',
      { isVoiceTranscript: true }
    );
    assert.equal(voiceAlert.plan.primarySkill.skillId, 'alerts_monitoring');
    assert.equal(voiceAlert.effectiveTools.permittedExecutionToolNames.includes('open_module'), false);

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

    const ambiguous = planSkillsForRequest({ prompt: 'handle it', hasChartState: true });
    assert.equal(ambiguous.needsRoutingClarification, true);
    assert.equal(ambiguous.planStatus, 'clarification_required');
    assert.ok(ambiguous.activatedSkillIds.length < MEVO_AI_SKILLS.length);
  });
});
