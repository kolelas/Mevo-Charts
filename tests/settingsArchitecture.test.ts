import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  CHART_SETTINGS_CATEGORY_ORDER,
  CHART_SETTINGS_INDEX,
  searchChartSettings,
} from '../src/components/settings/chartSettingsIndex';
import {
  ALERT_HISTORY_KEY,
  ALERT_PREFS_KEY,
  INSTITUTIONAL_ALERTS_KEY,
} from '../src/engine/alerts/storage';
import {
  resolveNewIndicatorConfig,
  sanitizeIndicatorDefaults,
} from '../src/engine/indicatorDefaults';
import { DEFAULT_TAPE_FILTERS, sanitizeTapeFilters } from '../src/engine/orderflow/tape';
import {
  DEFAULT_WATCHLIST_PREFS,
  SCANNER_FAVORITES_KEY,
  SCANNER_WATCHLISTS_KEY,
  WATCHLIST_PREFS_KEY,
  sanitizeWatchlistPrefs,
} from '../src/engine/scanner/storage';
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
  it('reconciles 100% of CHART_SETTINGS_INDEX entries and fallbacks to real anchors in ChartSettingsPanel', () => {
    const panelPath = path.resolve(process.cwd(), 'src/components/settings/ChartSettingsPanel.tsx');
    const source = fs.readFileSync(panelPath, 'utf8');
    const anchors = new Set([
      ...[...source.matchAll(/data-setting-id="([^"]+)"/g)].map((m) => m[1]),
      ...[...source.matchAll(/settingId="([^"]+)"/g)].map((m) => m[1]),
    ]);

    const seenIds = new Set<string>();
    for (const entry of CHART_SETTINGS_INDEX) {
      assert.ok(!seenIds.has(entry.id), `Duplicate setting ID in index: ${entry.id}`);
      seenIds.add(entry.id);
      assert.ok(
        anchors.has(entry.id),
        `Indexed setting "${entry.id}" has no matching data-setting-id / settingId anchor in ChartSettingsPanel.tsx`
      );
      if (entry.fallbackSettingId) {
        assert.ok(
          anchors.has(entry.fallbackSettingId),
          `Fallback anchor "${entry.fallbackSettingId}" for "${entry.id}" does not exist in ChartSettingsPanel.tsx`
        );
      }
      // Every entry must be findable by searching its own label
      const matches = searchChartSettings(entry.label);
      assert.ok(
        matches.some((m) => m.id === entry.id),
        `Searching label "${entry.label}" did not return "${entry.id}"`
      );
    }
  });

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

  it('indexes and searches individual chart settings across the 7 canonical categories', () => {
    assert.deepEqual(CHART_SETTINGS_CATEGORY_ORDER, [
      'symbol',
      'statusLine',
      'scales',
      'canvas',
      'trading',
      'alerts',
      'events',
    ]);

    const allowedScopes = new Set(['global', 'workspace', 'module', 'chart', 'object']);
    for (const entry of CHART_SETTINGS_INDEX) {
      assert.ok(allowedScopes.has(entry.scope), `Invalid scope "${entry.scope}" on ${entry.id}`);
      assert.ok(
        CHART_SETTINGS_CATEGORY_ORDER.includes(entry.category),
        `Invalid category "${entry.category}" on ${entry.id}`
      );
    }

    assert.deepEqual(searchChartSettings(''), []);
    assert.deepEqual(searchChartSettings('   '), []);
    assert.deepEqual(searchChartSettings('nonexistent_setting_xyz'), []);

    const watermark = searchChartSettings('watermark');
    assert.ok(watermark.length > 0);
    assert.equal(watermark[0].id, 'canvas.watermark');
    assert.equal(watermark[0].category, 'canvas');
    assert.equal(watermark[0].scope, 'chart');

    const pdhl = searchChartSettings('pdhl');
    assert.ok(pdhl.some((e) => e.category === 'events' && e.id === 'events.keyLevels'));

    const magnet = searchChartSettings('magnet');
    assert.ok(magnet.some((e) => e.category === 'canvas' && e.scope === 'module'));

    const decimals = searchChartSettings('decimals');
    assert.ok(decimals.some((e) => e.category === 'symbol' && e.id === 'symbol.decimals'));

    const cache = searchChartSettings('cache');
    assert.ok(cache.some((e) => e.category === 'canvas' && e.id === 'canvas.performance'));

    const bidAsk = searchChartSettings('bid ask');
    assert.ok(bidAsk.some((e) => e.category === 'trading' && e.id === 'trading.bidAskLines'));

    const alertLines = searchChartSettings('alert price lines');
    assert.ok(alertLines.some((e) => e.category === 'alerts' && e.id === 'alerts.showLines'));

    const wick = searchChartSettings('wick');
    assert.ok(wick.some((e) => e.category === 'symbol' && e.id === 'symbol.wickColors'));

    const gridStyle = searchChartSettings('grid line style');
    assert.ok(gridStyle.some((e) => e.id === 'canvas.gridStyle' && e.fallbackSettingId === 'canvas.showGrid'));
  });

  it('preserves per-chart alert, event, footprint, appearance, scale, timeAxis, and session configs independently', () => {
    const chartA: ChartConfig = deserializeChartConfig({
      id: 'c_a',
      symbol: 'BTCUSDT',
      tf: '1h',
      appearance: {
        bullColor: '#10B981',
        gridStyle: 'dashed',
        showAlertLines: false,
        showAlertMarkers: true,
        showEconomicEvents: false,
      },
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
      appearance: {
        bullColor: '#38BDF8',
        gridStyle: 'dotted',
        showAlertLines: true,
        showAlertMarkers: false,
        showEconomicEvents: true,
      },
      scaleConfig: { mode: 'percent', inverted: false },
    });

    const rtA = deserializeChartConfig(serializeChartConfig(chartA));
    const rtB = deserializeChartConfig(serializeChartConfig(chartB));

    assert.equal(rtA.appearance?.gridStyle, 'dashed');
    assert.equal(rtA.appearance?.showAlertLines, false);
    assert.equal(rtA.appearance?.showAlertMarkers, true);
    assert.equal(rtA.appearance?.showEconomicEvents, false);
    assert.equal(rtA.footprintSettings?.mode, 'delta');
    assert.equal(rtA.footprintSettings?.tickMultiplier, 10);
    assert.equal(rtA.scaleConfig?.mode, 'log');
    assert.equal(rtA.scaleConfig?.inverted, true);
    assert.equal(rtA.timeAxisConfig?.timezone, 'America/New_York');
    assert.equal(rtA.sessionConfig?.showPDHL, true);

    assert.equal(rtB.appearance?.gridStyle, 'dotted');
    assert.equal(rtB.appearance?.showAlertLines, true);
    assert.equal(rtB.appearance?.showAlertMarkers, false);
    assert.equal(rtB.appearance?.showEconomicEvents, true);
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

  it('isolates Watchlist display preferences from saved watchlists and favorites and sanitizes invalid values', () => {
    assert.notEqual(WATCHLIST_PREFS_KEY, SCANNER_WATCHLISTS_KEY);
    assert.notEqual(WATCHLIST_PREFS_KEY, SCANNER_FAVORITES_KEY);

    assert.deepEqual(sanitizeWatchlistPrefs(null), DEFAULT_WATCHLIST_PREFS);
    assert.deepEqual(sanitizeWatchlistPrefs([]), DEFAULT_WATCHLIST_PREFS);

    const cleaned = sanitizeWatchlistPrefs({
      filter: 'INVALID_QUOTE',
      favOnly: 'yes',
      sortCol: 'marketCap',
      sortDir: 99,
    });
    assert.equal(cleaned.filter, 'ALL');
    assert.equal(cleaned.favOnly, true);
    assert.equal(cleaned.sortCol, 'vol');
    assert.equal(cleaned.sortDir, -1);

    const valid = sanitizeWatchlistPrefs({
      filter: 'USDT',
      favOnly: true,
      sortCol: 'chg',
      sortDir: 1,
    });
    assert.deepEqual(valid, { filter: 'USDT', favOnly: true, sortCol: 'chg', sortDir: 1 });
  });

  it('sanitizes indicator module defaults and applies them only to new instances without altering existing ones', () => {
    const cleaned = sanitizeIndicatorDefaults({
      ema: { period: 50.4, color: '#aabbcc', width: 2.5 },
      bad1: { period: -3, color: 'not-hex', width: 99 },
      bad2: 'not-an-object',
    });
    assert.deepEqual(cleaned, { ema: { period: 50, color: '#aabbcc', width: 2.5 } });

    const existingEma = { uid: 'existing', id: 'ema', period: 20, color: '#2563EB', width: 1.4, visible: true };
    const newEma = resolveNewIndicatorConfig(
      { id: 'ema', period: 20, color: '#2563EB' },
      cleaned,
      'new_1'
    );
    assert.equal(newEma.period, 50);
    assert.equal(newEma.color, '#aabbcc');
    assert.equal(newEma.width, 2.5);
    assert.equal(existingEma.period, 20);
    assert.equal(existingEma.color, '#2563EB');

    const newVwap = resolveNewIndicatorConfig(
      { id: 'vwap', period: 0, color: '#60A5FA' },
      { vwap: { period: 14, color: '#112233', width: 2 } },
      'new_2'
    );
    assert.equal(newVwap.period, 0);
    assert.equal(newVwap.color, '#112233');
    assert.equal(newVwap.width, 2);
  });

  it('keeps Alert notification preferences storage key strictly isolated from alerts and trigger history', () => {
    assert.notEqual(ALERT_PREFS_KEY, INSTITUTIONAL_ALERTS_KEY);
    assert.notEqual(ALERT_PREFS_KEY, ALERT_HISTORY_KEY);
    assert.notEqual(INSTITUTIONAL_ALERTS_KEY, ALERT_HISTORY_KEY);
  });
});


