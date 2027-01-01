/**
 * MEVO CHARTS AI — Core Charting, Series Types, Timeframes, Overlays & Multi-Chart Sync Learning
 */

import type { FeatureLearningPackage } from '../types.ts';

export const CHART_LEARNING_PACKAGE: FeatureLearningPackage = {
  id: 'learn_chart_engine_and_series',
  title: 'Chart Canvas Engine, 15 Series Types, 22 Timeframes, Overlays & Multi-Chart Sync',
  moduleId: 'chart',
  featureIds: [
    'chart.canvas_engine',
    'chart.standard_series_types',
    'chart.transformed_series_types',
    'chart.timeframes_and_resampling',
    'chart.scales_and_navigation',
    'chart.overlays_vp_sessions',
    'chart.orderflow_footprint_state',
    'chart.compare_overlay',
    'chart.symbol_selector',
    'chart.multi_chart_sync',
  ],
  skillIds: [
    'chart_intelligence',
    'chart_visualization_rendering',
    'multi_timeframe_sessions',
    'volume_order_flow',
    'multi_asset_market_intelligence',
  ],
  learningResourceIds: ['src_mevo_architecture', 'src_mevo_orderflow', 'src_binance_api_docs'],
  triggerKeywords: [
    'chart type',
    'candlestick',
    'heikin',
    'renko',
    'range bar',
    'line break',
    'kagi',
    'point and figure',
    'pnf',
    'log scale',
    'logarithmic',
    'volume profile',
    'session shading',
    'footprint',
    'orderflow',
    'order flow',
    'compare modal',
    'symbol selector',
    'multi-chart sync',
    'resample',
    'custom timeframe',
  ],
  summary:
    'Covers ChartRenderer HTML5 viewport engine, 9 standard series types + 6 brick/bar transforms (Renko, Range, Kagi, PnF, LineBreak, Heikin), 22 timeframes (including 6 resampled), Log/Auto scales, VP/Sessions/Events/Drawings overlays, Orderflow provenance tiers, CompareModal, SymbolSelectorModal, and cross-pane multi-chart sync.',
  workflowChecklist: [
    'Verify live symbol, marketType, timeframe, chartType, and scale via `inspect_chart_state` before describing chart state.',
    'Explain explicitly that transformed chart types (Renko, Range, Line Break, Kagi, Point & Figure, Heikin Ashi) alter brick/bar structure and are NOT raw OHLCV fills.',
    'Report `inspect_orderflow_state` feed provenance honestly (`live_footprint` / `synthetic_profile` / `tick_volume` / `unavailable`).',
    'Keep `CompareModal` overlay addition and `MultiChartSync` grid toggles scoped as UI controls — never fabricate AI execution for UI-only toggles.',
  ],
  parameterGuide: [
    'set_chart supports timeframe (ALL_TIMEFRAMES: 1s..1M including 2m/10m/45m/90m/2d/10d), symbol, chartType (15 series IDs), scale (linear|logarithmic), autoScale.',
    'set_overlay targets drawings | volumeProfile | sessions | events | countdown.',
  ],
  positiveExamples: [
    {
      prompt: 'Switch the chart to 4h Heikin Ashi on log scale.',
      expectedOutcome: 'Routes through set_chart(timeframe="4h", chartType="heikin", scale="logarithmic") after policy validation.',
      why: 'Explicit chart transformation + timeframe + scale command maps cleanly to set_chart.',
    },
    {
      prompt: 'Why does Renko hide timestamps cleanly on quiet ranges?',
      expectedOutcome: 'Read-only explanation referencing price-reversal brick mechanics in src/engine/chartTypes.ts without mutating chart.',
      why: 'Educational query uses learning context without altering active series.',
    },
  ],
  negativeAndFailureExamples: [
    {
      prompt: 'Add SPY inside the Compare overlay modal automatically.',
      expectedOutcome: 'Disclose honestly that CompareModal is a UI-only comparison overlay (`chart.compare_overlay`) rather than fabricating an AI compare action.',
      why: 'No native compare_symbol tool exists.',
    },
  ],
  constraintsAndLimitations: [
    'Binance Futures USD-M/COIN-M do not support native 1s WebSocket streams; 1s streams apply to Spot pairs.',
    'Custom resampled timeframes (`2m`, `10m`, `45m`, `90m`, `2d`, `10d`) aggregate client-side from lower base bars.',
  ],
  compactPromptSnippet:
    'CHART ENGINE: 15 series (9 standard + 6 transformed Heikin/Renko/Range/LineBreak/Kagi/PnF — disclose transforms vs raw OHLCV). 22 timeframes (16 native Spot, 6 resampled client-side). set_chart mutates symbol/tf/chartType/scale; set_overlay toggles drawings/volumeProfile/sessions/events/countdown. CompareModal & multi-chart sync toggles are UI-only.',
};
