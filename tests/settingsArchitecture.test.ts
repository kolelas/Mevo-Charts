import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { searchChartSettings } from '../src/components/settings/chartSettingsIndex';
import { DEFAULT_TAPE_FILTERS, sanitizeTapeFilters } from '../src/engine/orderflow/tape';
import {
  createDefaultSettings,
  deserializeChartConfig,
  resetSettingsCategory,
  resolveChartPreferences,
  serializeChartConfig,
  validateAndMigrateSettings,
} from '../src/engine/storage';
import type { ChartConfig } from '../src/types/mevo';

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

  it('indexes and searches individual chart settings with direct category metadata', () => {
    assert.deepEqual(searchChartSettings(''), []);
    assert.deepEqual(searchChartSettings('   '), []);
    assert.deepEqual(searchChartSettings('nonexistent_setting_xyz'), []);

    const watermark = searchChartSettings('watermark');
    assert.ok(watermark.length > 0);
    assert.equal(watermark[0].id, 'appearance.showWatermark');
    assert.equal(watermark[0].category, 'appearance');
    assert.equal(watermark[0].scope, 'object');

    const pdhl = searchChartSettings('pdhl');
    assert.ok(pdhl.some((e) => e.category === 'sessions' && e.id === 'sessions.keyLevels'));

    const magnet = searchChartSettings('magnet');
    assert.ok(magnet.some((e) => e.category === 'drawings' && e.scope === 'module'));

    const decimals = searchChartSettings('decimals');
    assert.ok(decimals.some((e) => e.category === 'display' && e.id === 'display.decimals'));

    const cache = searchChartSettings('cache');
    assert.ok(cache.some((e) => e.category === 'performance'));
  });

  it('preserves per-chart footprint, appearance, scale, timeAxis, and session configs independently', () => {
    const chartA: ChartConfig = deserializeChartConfig({
      id: 'c_a',
      symbol: 'BTCUSDT',
      tf: '1h',
      appearance: { bullColor: '#10B981', gridStyle: 'dashed' },
      footprintSettings: {
        mode: 'delta',
        tickMultiplier: 10,
        imbalanceRatio: 3,
        stackedRunLength: 4,
        sessionFilter: 'utc-today',
        minVolumeFilter: 5,
        colorIntensity: 80,
        showText: true,
        showPoc: true,
        showValueArea: false,
        showImbalances: true,
      },
      scaleConfig: { mode: 'log', inverted: true },
      timeAxisConfig: { timezone: 'America/New_York', rightMarginBars: 18 },
      sessionConfig: { showLondon: true, showPDHL: true },
    });

    const chartB: ChartConfig = deserializeChartConfig({
      id: 'c_b',
      symbol: 'ETHUSDT',
      tf: '15m',
      appearance: { bullColor: '#38BDF8', gridStyle: 'dotted' },
      scaleConfig: { mode: 'percent', inverted: false },
    });

    const rtA = deserializeChartConfig(serializeChartConfig(chartA));
    const rtB = deserializeChartConfig(serializeChartConfig(chartB));

    assert.equal(rtA.appearance?.gridStyle, 'dashed');
    assert.equal(rtA.footprintSettings?.mode, 'delta');
    assert.equal(rtA.footprintSettings?.tickMultiplier, 10);
    assert.equal(rtA.scaleConfig?.mode, 'log');
    assert.equal(rtA.scaleConfig?.inverted, true);
    assert.equal(rtA.timeAxisConfig?.timezone, 'America/New_York');
    assert.equal(rtA.sessionConfig?.showPDHL, true);

    assert.equal(rtB.appearance?.gridStyle, 'dotted');
    assert.equal(rtB.footprintSettings, undefined);
    assert.equal(rtB.scaleConfig?.mode, 'percent');
    assert.equal(rtB.scaleConfig?.inverted, false);
  });

  it('sanitizes corrupt or out-of-range Time & Sales filter configs safely', () => {
    assert.deepEqual(sanitizeTapeFilters(null), DEFAULT_TAPE_FILTERS);
    assert.deepEqual(sanitizeTapeFilters('bad-json'), DEFAULT_TAPE_FILTERS);

    const sanitized = sanitizeTapeFilters({
      side: 'INVALID',
      sortBy: 'random',
      minQty: -5,
      minValueUsd: Number.NaN,
      windowMs: -100,
      largeTradeMult: 999,
      minPrice: -1,
      maxPrice: 42000,
    });
    assert.equal(sanitized.side, 'ALL');
    assert.equal(sanitized.sortBy, 'time-desc');
    assert.equal(sanitized.minQty, 0);
    assert.equal(sanitized.minValueUsd, 0);
    assert.equal(sanitized.windowMs, 0);
    assert.equal(sanitized.largeTradeMult, DEFAULT_TAPE_FILTERS.largeTradeMult);
    assert.equal(sanitized.minPrice, null);
    assert.equal(sanitized.maxPrice, 42000);

    const valid = sanitizeTapeFilters({
      side: 'BUY',
      sortBy: 'value-desc',
      minQty: 1.5,
      minValueUsd: 5000,
      windowMs: 60_000,
      largeTradeMult: 6,
    });
    assert.equal(valid.side, 'BUY');
    assert.equal(valid.sortBy, 'value-desc');
    assert.equal(valid.minQty, 1.5);
    assert.equal(valid.minValueUsd, 5000);
    assert.equal(valid.windowMs, 60_000);
    assert.equal(valid.largeTradeMult, 6);
  });
});

