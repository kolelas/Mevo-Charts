import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createDefaultSettings,
  resetSettingsCategory,
  resolveChartPreferences,
  validateAndMigrateSettings,
} from '../src/engine/storage';

describe('Settings Architecture & Persistence Governance', () => {
  it('preserves valid gridStyle values across settings validation/migration', () => {
    for (const style of ['solid', 'dashed', 'dotted'] as const) {
      const base = createDefaultSettings();
      const raw = {
        ...base,
        appearance: { ...base.appearance, gridStyle: style },
      };
      const res = validateAndMigrateSettings(raw);
      assert.equal(res.recovered, false);
      assert.equal(res.settings.appearance.gridStyle, style);
    }
  });

  it('drops invalid gridStyle values safely instead of persisting corrupt data', () => {
    const base = createDefaultSettings();
    const raw = {
      ...base,
      appearance: { ...base.appearance, gridStyle: 'zigzag-invalid' },
    };
    const res = validateAndMigrateSettings(raw);
    assert.equal(res.settings.appearance.gridStyle, undefined);
  });

  it('enforces Global -> Workspace -> Per-Chart precedence in resolveChartPreferences', () => {
    const global = createDefaultSettings();
    global.appearance.bullColor = '#11AA11';
    global.appearance.gridStyle = 'solid';
    global.behaviour.defaultShowVP = true;

    const resolvedWorkspace = resolveChartPreferences(
      global,
      { showVP: false },
      { bullColor: '#22BB22', gridStyle: 'dashed' }
    );
    assert.equal(resolvedWorkspace.appearance.bullColor, '#22BB22');
    assert.equal(resolvedWorkspace.appearance.gridStyle, 'dashed');
    assert.equal(resolvedWorkspace.showVP, false);

    const resolvedChart = resolveChartPreferences(
      global,
      { showVP: false },
      { bullColor: '#22BB22', gridStyle: 'dashed' },
      {
        autoScale: false,
        logScale: true,
        viewCount: 220,
        showStructure: true,
        appearance: { bullColor: '#33CC33', gridStyle: 'dotted' },
      }
    );
    assert.equal(resolvedChart.appearance.bullColor, '#33CC33');
    assert.equal(resolvedChart.appearance.gridStyle, 'dotted');
    assert.equal(resolvedChart.autoScale, false);
    assert.equal(resolvedChart.logScale, true);
    assert.equal(resolvedChart.viewCount, 220);
    assert.equal(resolvedChart.showStructure, true);
  });

  it('resetSettingsCategory resets only the targeted category without overwriting others', () => {
    const modified = createDefaultSettings();
    modified.general.defaultSymbol = 'ETHUSDT';
    modified.appearance.bullColor = '#ABCDEF';
    modified.appearance.gridStyle = 'dotted';
    modified.behaviour.defaultViewCount = 300;

    const afterReset = resetSettingsCategory(modified, 'appearance');
    assert.equal(afterReset.appearance.bullColor, '#2EC4B6');
    assert.equal(afterReset.appearance.gridStyle, undefined);
    assert.equal(afterReset.general.defaultSymbol, 'ETHUSDT');
    assert.equal(afterReset.behaviour.defaultViewCount, 300);
  });
});
