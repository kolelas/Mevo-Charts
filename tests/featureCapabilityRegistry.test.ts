/**
 * MEVO CHARTS — Batch 4.7A Feature Capability, Discovery, Validation, Coverage & Learning Suite
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MEVO_CHART_TOOLS, MEVO_CLARIFICATION_TOOLS, VALID_MODULE_ENUM } from '../server/aiTools.ts';
import { CHART_SETTINGS_INDEX } from '../src/components/settings/chartSettingsIndex.ts';
import {
  MEVO_FEATURE_CAPABILITIES,
  MEVO_FEATURE_LEARNING_PACKAGES,
  REPLAY_FEATURE_CAPABILITIES,
  REPLAY_LEARNING_PACKAGES,
  assertFeatureAiReady,
  auditFeatureCoverage,
  discoverTerminalFeatures,
  selectRelevantFeatureLearning,
  validateFeatureCapabilities,
  type FeatureCapabilityDefinition,
} from '../src/engine/ai/featureCapabilities/index.ts';
import { ALERT_CONDITION_CATALOG } from '../src/engine/alerts/catalog.ts';
import { CHART_TYPE_DOCS } from '../src/engine/chartTypes.ts';
import { DOCKABLE_MODULE_META } from '../src/engine/docking/dockingManager.ts';
import { DRAWING_TOOL_CATALOG } from '../src/engine/drawings/catalog.ts';
import { IND_CATALOG } from '../src/engine/indicators.ts';
import { KNOWLEDGE_DOMAINS } from '../src/engine/knowledge/sources.ts';
import { REPLAY_SPEED_OPTIONS } from '../src/engine/replay/types.ts';
import { BUILTIN_SCAN_TEMPLATES } from '../src/engine/scanner/templates.ts';

function cloneFeature(
  base: FeatureCapabilityDefinition,
  patch: Partial<FeatureCapabilityDefinition>
): FeatureCapabilityDefinition {
  return { ...base, ...patch };
}

describe('Batch 4.7A — Feature Capability Registry, Discovery & Validation Integrity', () => {
  it('registers >= 30 granular Replay features and passes full schema/source/DAG validation with 0 errors', () => {
    assert.ok(
      REPLAY_FEATURE_CAPABILITIES.length >= 30,
      `Expected >= 30 Replay features, got ${REPLAY_FEATURE_CAPABILITIES.length}`
    );

    const validation = validateFeatureCapabilities(MEVO_FEATURE_CAPABILITIES, {
      learningPackages: MEVO_FEATURE_LEARNING_PACKAGES,
    });
    assert.equal(validation.ok, true, validation.errors.map((e) => e.message).join(' | '));
    assert.equal(validation.errors.length, 0);
    assert.equal(validation.circularDependencies.length, 0);
    assert.equal(validation.missingSkillMappings.length, 0);
    assert.equal(validation.missingLearningResources.length, 0);
    assert.equal(validation.unknownHandlersOrTools.length, 0);
    assert.equal(validation.unsupportedExecutableViolations.length, 0);

    for (const f of REPLAY_FEATURE_CAPABILITIES) {
      assert.ok(f.sourceFilePaths.length >= 1, `${f.id} missing sourceFilePaths`);
      assert.ok(f.entrySymbols.length >= 1, `${f.id} missing entrySymbols`);
      assert.ok(f.primarySkillId, `${f.id} missing primarySkillId`);
      assert.ok(f.learningResourceIds.length >= 1, `${f.id} missing learningResourceIds`);
      assert.ok(f.learningPackageId, `${f.id} missing learningPackageId`);
      assert.ok(f.procedures.length >= 1, `${f.id} missing procedures`);
      assert.ok(f.preconditions.length >= 1, `${f.id} missing preconditions`);
      assert.ok(f.failureConditions.length >= 1, `${f.id} missing failureConditions`);
      assert.ok(f.knownLimitations.length >= 1, `${f.id} missing knownLimitations`);
      assert.ok(f.competencyTestIds.length >= 1, `${f.id} missing competencyTestIds`);
    }

    const unsupported = REPLAY_FEATURE_CAPABILITIES.find((f) => f.id === 'replay.live_broker_execution');
    assert.ok(unsupported, 'Explicit unsupported boundary replay.live_broker_execution must be registered');
    assert.equal(unsupported.isSupported, false);
    assert.equal(unsupported.isAiOperable, false);
    assert.equal(unsupported.handlerOrToolName, null);
  });

  it('discovers real codebase catalogs accurately and reports honest coverage gaps without inflated percentages', () => {
    const discovered = discoverTerminalFeatures(MEVO_FEATURE_CAPABILITIES);
    const byAdapter = (adapter: string) => discovered.filter((d) => d.sourceAdapter === adapter);

    assert.equal(byAdapter('ind_catalog').length, IND_CATALOG.length);
    assert.equal(byAdapter('chart_type_docs').length, CHART_TYPE_DOCS.length);
    assert.equal(byAdapter('drawing_tool_catalog').length, DRAWING_TOOL_CATALOG.length);
    assert.equal(byAdapter('alert_condition_catalog').length, ALERT_CONDITION_CATALOG.length);
    assert.equal(byAdapter('scanner_templates').length, BUILTIN_SCAN_TEMPLATES.length);
    assert.equal(byAdapter('chart_settings_index').length, CHART_SETTINGS_INDEX.length);
    assert.equal(byAdapter('docking_manager_meta').length, Object.keys(DOCKABLE_MODULE_META).length);
    assert.equal(byAdapter('server_valid_module_enum').length, VALID_MODULE_ENUM.length);
    assert.equal(
      byAdapter('mevo_ai_tool_declarations').length,
      MEVO_CHART_TOOLS.length + MEVO_CLARIFICATION_TOOLS.length
    );
    assert.equal(byAdapter('knowledge_domains').length, KNOWLEDGE_DOMAINS.length);
    assert.equal(byAdapter('replay_speed_options').length, REPLAY_SPEED_OPTIONS.length);

    const report = auditFeatureCoverage(MEVO_FEATURE_CAPABILITIES, {
      discoveredItems: discovered,
      learningPackages: MEVO_FEATURE_LEARNING_PACKAGES,
    });

    assert.equal(report.validation.ok, true);
    assert.equal(report.discoveredCount, discovered.length);
    assert.ok(report.uncoveredInventory.length > 0, 'Unmapped terminal sub-items must remain explicitly uncovered');
    assert.ok(report.missingLearningCount > 0, 'Terminal baseline features without deep packages must report missing learning honestly');

    const replayBreakdown = report.moduleBreakdown.find((m) => m.moduleId === 'replay');
    assert.ok(replayBreakdown);
    assert.equal(replayBreakdown.fullyCoveredCount, REPLAY_FEATURE_CAPABILITIES.length - 1);
    assert.equal(replayBreakdown.unavailableOrUnsupportedCount, 1);
    assert.equal(replayBreakdown.missingLearningCount, 0);
    assert.equal(replayBreakdown.missingSkillCount, 0);
  });

  it('rejects missing skills, unknown learning resources, unknown tools, cycles, and boundary violations', () => {
    const sample = REPLAY_FEATURE_CAPABILITIES[0];
    const readOnlySample = REPLAY_FEATURE_CAPABILITIES.find(
      (f) => f.permissionRequirements === 'read_only_safe'
    )!;
    assert.ok(readOnlySample);

    const brokenFeatures: FeatureCapabilityDefinition[] = [
      cloneFeature(sample, {
        id: 'bad.missing_skill',
        parentFeatureId: undefined,
        childFeatureIds: undefined,
        primarySkillId: 'non_existent_skill' as never,
      }),
      cloneFeature(sample, {
        id: 'bad.missing_learning',
        parentFeatureId: undefined,
        childFeatureIds: undefined,
        learningResourceIds: ['non_existent_source'],
        learningPackageId: 'non_existent_pkg',
      }),
      cloneFeature(sample, {
        id: 'bad.unknown_tool',
        parentFeatureId: undefined,
        childFeatureIds: undefined,
        executionBackingKind: 'ai_tool_read_only',
        handlerOrToolName: 'ghost_replay_tool',
        permissionRequirements: 'read_only_safe',
        approvalRequired: false,
      }),
      cloneFeature(sample, {
        id: 'bad.unverified_source',
        parentFeatureId: undefined,
        childFeatureIds: undefined,
        sourceFilePaths: ['src/nonexistent/fakeModule.ts'],
      }),
      cloneFeature(sample, {
        id: 'bad.unsupported_exec',
        parentFeatureId: undefined,
        childFeatureIds: undefined,
        isSupported: false,
        isAiOperable: true,
        handlerOrToolName: 'control_replay',
      }),
      cloneFeature(readOnlySample, {
        id: 'bad.readonly_mutating',
        parentFeatureId: undefined,
        childFeatureIds: undefined,
        permissionRequirements: 'read_only_safe',
        approvalRequired: true,
      }),
      cloneFeature(sample, {
        id: 'bad.cycle_a',
        parentFeatureId: 'bad.cycle_b',
        childFeatureIds: undefined,
      }),
      cloneFeature(sample, {
        id: 'bad.cycle_b',
        parentFeatureId: 'bad.cycle_a',
        childFeatureIds: undefined,
      }),
    ];

    const res = validateFeatureCapabilities(brokenFeatures, {
      learningPackages: REPLAY_LEARNING_PACKAGES,
    });
    assert.equal(res.ok, false);
    assert.ok(res.missingSkillMappings.some((m) => m.featureId === 'bad.missing_skill'));
    assert.ok(res.missingLearningResources.some((m) => m.featureId === 'bad.missing_learning'));
    assert.ok(res.missingLearningPackages.some((m) => m.featureId === 'bad.missing_learning'));
    assert.ok(res.unknownHandlersOrTools.some((m) => m.featureId === 'bad.unknown_tool'));
    assert.ok(res.unsupportedExecutableViolations.includes('bad.unsupported_exec'));
    assert.ok(res.circularDependencies.length >= 1);
    assert.ok(res.errors.some((e) => e.code === 'invalid_source_reference'));
    assert.ok(res.errors.some((e) => e.code === 'missing_read_only_or_mutation_boundary'));
  });

  it('enforces permanent AI-readiness quality gate across supported, unsupported, and incomplete features', () => {
    const readyFeature = REPLAY_FEATURE_CAPABILITIES.find((f) => f.id === 'replay.inspect_state')!;
    const readyGate = assertFeatureAiReady(readyFeature, {
      learningPackages: MEVO_FEATURE_LEARNING_PACKAGES,
    });
    assert.equal(readyGate.ready, true);
    assert.equal(readyGate.status, 'fully_covered');
    assert.equal(readyGate.blockingReasons.length, 0);

    const unsupported = REPLAY_FEATURE_CAPABILITIES.find((f) => f.id === 'replay.live_broker_execution')!;
    const unsupportedGate = assertFeatureAiReady(unsupported, {
      learningPackages: MEVO_FEATURE_LEARNING_PACKAGES,
    });
    assert.equal(unsupportedGate.ready, false);
    assert.equal(unsupportedGate.status, 'unavailable_or_unsupported');

    const incompleteTerminal = MEVO_FEATURE_CAPABILITIES.find((f) => f.id === 'terminal.indicators_library')!;
    const incompleteGate = assertFeatureAiReady(incompleteTerminal, {
      learningPackages: MEVO_FEATURE_LEARNING_PACKAGES,
    });
    assert.equal(incompleteGate.ready, false);
    assert.ok(incompleteGate.blockingReasons.includes('missing_learning'));
  });

  it('selects compact feature learning snippets only for relevant Replay turns without bloating unrelated prompts', () => {
    const replayLookahead = selectRelevantFeatureLearning({
      prompt: 'How does historical replay prevent look-ahead bias and handle indicator warm-up?',
      primarySkillId: 'market_replay_intelligence',
    });
    assert.ok(replayLookahead.selectedPackages.length >= 1);
    assert.ok(replayLookahead.promptBlock.includes('learn_replay_engine_and_integrity') || replayLookahead.promptBlock.includes('REPLAY ENGINE'));
    assert.ok(replayLookahead.promptBlock.length <= 560);

    const replaySpeed = selectRelevantFeatureLearning({
      prompt: 'Make it run twice as fast.',
      primarySkillId: 'market_replay_intelligence',
    });
    assert.ok(replaySpeed.selectedPackages.some((p) => p.id === 'learn_replay_ui_controls_and_shortcuts'));
    assert.ok(replaySpeed.promptBlock.length <= 560);

    const unrelatedRsi = selectRelevantFeatureLearning({
      prompt: 'Explain RSI divergence on this chart.',
      primarySkillId: 'technical_indicator_engineering',
    });
    assert.equal(unrelatedRsi.selectedPackages.length, 0);
    assert.equal(unrelatedRsi.promptBlock, '');

    const unrelatedEma = selectRelevantFeatureLearning({
      prompt: 'Add EMA 20 and MACD to the chart.',
      primarySkillId: 'technical_indicator_engineering',
    });
    assert.equal(unrelatedEma.selectedPackages.length, 0);
    assert.equal(unrelatedEma.promptBlock, '');
  });
});
