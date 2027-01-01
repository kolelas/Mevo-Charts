/**
 * MEVO CHARTS — Batch 4.7B Codebase Discovery Completeness & CI Gate Regression Tests
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MEVO_FEATURE_CAPABILITIES,
  MEVO_FEATURE_LEARNING_PACKAGES,
  auditFeatureCoverage,
  discoverTerminalFeatures,
} from '../src/engine/ai/featureCapabilities/index.ts';
import { MEVO_CHART_TOOLS, MEVO_CLARIFICATION_TOOLS, VALID_MODULE_ENUM } from '../server/aiTools.ts';
import { ALERT_CONDITION_CATALOG, DELIVERY_PROVIDERS } from '../src/engine/alerts/catalog.ts';
import { DRAWING_TOOL_CATALOG, DRAWING_TOOLBOX_ENTRIES } from '../src/engine/drawings/catalog.ts';
import { IND_CATALOG } from '../src/engine/indicators.ts';
import { BUILTIN_RANKING_PROFILES, BUILTIN_SCAN_TEMPLATES } from '../src/engine/scanner/templates.ts';

describe('Batch 4.7B — Terminal-Wide Feature Discovery Completeness', () => {
  it('covers 100% of discovered supported terminal catalogs, AI tools, modals, panels, settings & shortcuts', () => {
    const discovered = discoverTerminalFeatures(MEVO_FEATURE_CAPABILITIES);
    const report = auditFeatureCoverage(MEVO_FEATURE_CAPABILITIES, {
      discoveredItems: discovered,
      learningPackages: MEVO_FEATURE_LEARNING_PACKAGES,
    });

    assert.equal(report.validation.ok, true);
    assert.equal(report.mappedCount, report.discoveredCount);
    assert.equal(report.uncoveredInventory.filter((u) => u.isSupported).length, 0);

    // Verify exact real catalog bounds
    assert.equal(IND_CATALOG.length, 24);
    assert.equal(DRAWING_TOOL_CATALOG.length, 82);
    assert.equal(DRAWING_TOOLBOX_ENTRIES.length, 89);
    assert.equal(ALERT_CONDITION_CATALOG.length, 53);
    assert.equal(DELIVERY_PROVIDERS.length, 6);
    assert.equal(BUILTIN_SCAN_TEMPLATES.length, 10);
    assert.equal(BUILTIN_RANKING_PROFILES.length, 4);
    assert.equal(VALID_MODULE_ENUM.length, 13);
    assert.equal(MEVO_CHART_TOOLS.length + MEVO_CLARIFICATION_TOOLS.length, 40);

    // Every canonical AI tool has >= 1 resolved feature mapping
    const toolDiscoveries = discovered.filter((d) => d.sourceAdapter === 'mevo_ai_tool_declarations');
    for (const td of toolDiscoveries) {
      assert.ok(
        (td.mappedFeatureIds?.length ?? 0) >= 1 || Boolean(td.mappedFeatureId),
        `Tool ${td.handlerOrToolName} is missing feature mapping`
      );
    }

    // Open_module & control_replay preserve multi-feature mappings rather than collapsing to 1
    const openModTool = toolDiscoveries.find((d) => d.handlerOrToolName === 'open_module');
    const replayTool = toolDiscoveries.find((d) => d.handlerOrToolName === 'control_replay');
    assert.ok((openModTool?.mappedFeatureIds?.length ?? 0) >= 5);
    assert.ok((replayTool?.mappedFeatureIds?.length ?? 0) >= 10);

    // Genuine unsupported boundaries remain explicitly marked unsupported
    const unsupportedDisc = report.uncoveredInventory.filter((u) => !u.isSupported).map((u) => u.discoveryId);
    for (const expectedId of [
      'disc:replay.live_broker_execution',
      'disc:alert_delivery:webhook',
      'disc:alert_delivery:email',
      'disc:alert_delivery:telegram',
      'disc:integration:broker_connectors',
    ]) {
      assert.ok(unsupportedDisc.includes(expectedId), `Expected explicit unsupported item ${expectedId}`);
    }
  });

  it('fails the CI coverage audit immediately when a newly discovered supported catalog item has no feature registration', () => {
    const discovered = discoverTerminalFeatures(MEVO_FEATURE_CAPABILITIES);
    const simulatedWithNewFeature = [
      ...discovered,
      {
        id: 'disc:indicator:imaginary_new_indicator',
        sourceAdapter: 'ind_catalog',
        surfaceType: 'catalog_capability' as const,
        moduleId: 'indicators',
        name: 'Indicator: Imaginary New Indicator',
        sourceFilePaths: ['src/engine/indicators.ts'],
        description: 'Newly added indicator missing FeatureCapabilityDefinition and learning package.',
        handlerOrToolName: 'add_indicator',
        isSupported: true,
      },
    ];

    const report = auditFeatureCoverage(MEVO_FEATURE_CAPABILITIES, {
      discoveredItems: simulatedWithNewFeature,
      learningPackages: MEVO_FEATURE_LEARNING_PACKAGES,
    });

    const unmappedSupported = report.uncoveredInventory.filter((u) => u.isSupported);
    assert.equal(unmappedSupported.length, 1);
    assert.equal(unmappedSupported[0].discoveryId, 'disc:indicator:imaginary_new_indicator');
    assert.equal(report.mappedCount, report.discoveredCount - 1);
  });
});
