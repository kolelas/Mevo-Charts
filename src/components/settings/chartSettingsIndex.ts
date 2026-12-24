/**
 * MEVO Charts — Searchable Chart Settings Index
 * Maps every individual setting inside the 7-category Chart Settings menu
 * (`Symbol`, `Status Line`, `Scales and Lines`, `Canvas`, `Trading`, `Alerts`, `Events`)
 * directly to its real rendered control anchor and canonical ownership scope.
 */

import type { SettingScope } from './SettingsPrimitives';

export type ChartSettingsCategoryId =
  | 'symbol'
  | 'statusLine'
  | 'scales'
  | 'canvas'
  | 'trading'
  | 'alerts'
  | 'events';

export const CHART_SETTINGS_CATEGORY_ORDER: readonly ChartSettingsCategoryId[] = [
  'symbol',
  'statusLine',
  'scales',
  'canvas',
  'trading',
  'alerts',
  'events',
] as const;

export interface ChartSettingIndexEntry {
  id: string;
  category: ChartSettingsCategoryId;
  categoryLabel: string;
  label: string;
  desc: string;
  keywords: string;
  scope: SettingScope;
  scopeLabel?: string;
  /** Target anchor to focus if the primary control is conditionally hidden. */
  fallbackSettingId?: string;
}

export const CHART_SETTINGS_INDEX: ChartSettingIndexEntry[] = [
  // 1. Symbol
  {
    id: 'symbol.instrument',
    category: 'symbol',
    categoryLabel: 'Symbol',
    label: 'Active Instrument & Provider',
    desc: 'Switch symbol, market venue, or exchange feed for this chart.',
    keywords: 'symbol ticker market spot futures provider coinm usdm change instrument',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'symbol.compare',
    category: 'symbol',
    categoryLabel: 'Symbol',
    label: 'Compare Symbol Overlay',
    desc: 'Overlay a secondary instrument for relative comparison.',
    keywords: 'compare overlay secondary symbol ratio spread',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'symbol.chartType',
    category: 'symbol',
    categoryLabel: 'Symbol',
    label: 'Chart Series Type',
    desc: 'Candlesticks, Heikin-Ashi, OHLC Bars, Line, or Area.',
    keywords: 'candle candlestick heikin ashi bar ohlc line area series style type',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'symbol.candleOpacity',
    category: 'symbol',
    categoryLabel: 'Symbol',
    label: 'Candle Opacity',
    desc: 'Adjusts candle body and wick transparency on this chart.',
    keywords: 'opacity alpha transparency body fade candle',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'symbol.bullColor',
    category: 'symbol',
    categoryLabel: 'Symbol',
    label: 'Bullish / Up Body Color',
    desc: 'Up candle body color override for this chart.',
    keywords: 'bull bullish up green teal color candle body',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'symbol.bearColor',
    category: 'symbol',
    categoryLabel: 'Symbol',
    label: 'Bearish / Down Body Color',
    desc: 'Down candle body color override for this chart.',
    keywords: 'bear bearish down red color candle body',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'symbol.wickColors',
    category: 'symbol',
    categoryLabel: 'Symbol',
    label: 'Wick & Border Colors',
    desc: 'Override up/down candle wick and border colors on this chart.',
    keywords: 'wick border outline up down color candle shadow',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'symbol.decimals',
    category: 'symbol',
    categoryLabel: 'Symbol',
    label: 'Price Decimal Precision',
    desc: 'Automatic tick precision or fixed decimal places.',
    keywords: 'decimal decimals precision digits formatting price tick',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'symbol.timezone',
    category: 'symbol',
    categoryLabel: 'Symbol',
    label: 'Chart Timezone',
    desc: 'IANA timezone used for axis timestamps and session windows.',
    keywords: 'timezone tz utc dst new york london tokyo sydney clock',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'symbol.resamplingLabel',
    category: 'symbol',
    categoryLabel: 'Symbol',
    label: 'Resampled Timeframe Label',
    desc: 'Global toggle showing when a timeframe is resampled from base bars.',
    keywords: 'resample resampling label interval derived global',
    scope: 'global',
  },

  // 2. Status Line
  {
    id: 'statusLine.title',
    category: 'statusLine',
    categoryLabel: 'Status Line',
    label: 'Show Chart Title',
    desc: 'Displays symbol, market, timeframe, and timezone in the chart header.',
    keywords: 'title header symbol timeframe status line visibility',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'statusLine.ohlc',
    category: 'statusLine',
    categoryLabel: 'Status Line',
    label: 'Show OHLC Status Line',
    desc: 'Shows live OHLC, change, and quote readout along the chart header.',
    keywords: 'ohlc status line legend readout open high low close bar',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'statusLine.indicators',
    category: 'statusLine',
    categoryLabel: 'Status Line',
    label: 'Active Indicators & Module Defaults',
    desc: 'Configure, hide, remove indicators, or save defaults for newly added instances.',
    keywords: 'indicator ema sma rsi macd bollinger vwap period color width edit configure remove default',
    scope: 'object',
    scopeLabel: 'Indicators',
  },
  {
    id: 'statusLine.templates',
    category: 'statusLine',
    categoryLabel: 'Status Line',
    label: 'Chart Templates',
    desc: 'Save, apply, rename, import, or export indicator and style templates.',
    keywords: 'template save apply import export json default preset',
    scope: 'module',
    scopeLabel: 'Templates',
  },
  {
    id: 'statusLine.dataQuality',
    category: 'statusLine',
    categoryLabel: 'Status Line',
    label: 'Data Freshness & Quality Flags',
    desc: 'Global toggles for feed freshness badges, integrity flags, and resampling label.',
    keywords: 'data quality freshness gap latency badge global synth',
    scope: 'global',
  },

  // 3. Scales and Lines
  {
    id: 'scales.mode',
    category: 'scales',
    categoryLabel: 'Scales and Lines',
    label: 'Price Scale Mode',
    desc: 'Linear, Logarithmic, Percent, or Indexed to 100.',
    keywords: 'scale mode normal linear log logarithmic percent indexed 100',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'scales.autoScale',
    category: 'scales',
    categoryLabel: 'Scales and Lines',
    label: 'Auto-Scale, Invert & Visibility',
    desc: 'Fit visible price range automatically, invert axis, or toggle price scale.',
    keywords: 'auto scale autoscale invert flip reverse price axis visible',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'scales.manualRange',
    category: 'scales',
    categoryLabel: 'Scales and Lines',
    label: 'Manual Min / Max Range',
    desc: 'Lock explicit price scale bounds when auto-scale is disabled.',
    keywords: 'manual min max range bounds fixed price',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'scales.margins',
    category: 'scales',
    categoryLabel: 'Scales and Lines',
    label: 'Top & Bottom Margins',
    desc: 'Vertical padding percentages above and below the price series.',
    keywords: 'margin padding top bottom whitespace vertical',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'scales.timeAxis',
    category: 'scales',
    categoryLabel: 'Scales and Lines',
    label: 'Time Axis, Right Margin & Jump to Date',
    desc: 'Toggle time axis, future bars offset, visible bars, or jump to date.',
    keywords: 'time axis date jump go to latest bar spacing right margin zoom',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'scales.priceLines',
    category: 'scales',
    categoryLabel: 'Scales and Lines',
    label: 'Last Price & Previous Close Lines',
    desc: 'Toggle last price line, axis value label, and previous close reference line.',
    keywords: 'last price line label prev close previous reference',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'scales.crosshair',
    category: 'scales',
    categoryLabel: 'Scales and Lines',
    label: 'Crosshair Line Style & Sync',
    desc: 'Solid, dashed, or dotted crosshair lines and multi-chart cursor sync.',
    keywords: 'crosshair cursor line style solid dashed dotted sync',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },

  // 4. Canvas
  {
    id: 'canvas.bgColor',
    category: 'canvas',
    categoryLabel: 'Canvas',
    label: 'Canvas Background Color',
    desc: 'Custom chart plot background overriding the active theme surface.',
    keywords: 'background canvas bg dark color fill surface theme',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'canvas.showGrid',
    category: 'canvas',
    categoryLabel: 'Canvas',
    label: 'Show Grid Lines',
    desc: 'Toggles horizontal and vertical chart gridlines.',
    keywords: 'grid gridlines lines horizontal vertical background',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'canvas.gridStyle',
    category: 'canvas',
    categoryLabel: 'Canvas',
    label: 'Grid Line Style',
    desc: 'Solid, dashed, or dotted gridlines (visible when grid lines are enabled).',
    keywords: 'grid style solid dashed dotted line',
    scope: 'chart',
    scopeLabel: 'This Chart',
    fallbackSettingId: 'canvas.showGrid',
  },
  {
    id: 'canvas.watermark',
    category: 'canvas',
    categoryLabel: 'Canvas',
    label: 'Watermark & Text',
    desc: 'Displays background symbol and timeframe watermark on the canvas.',
    keywords: 'watermark symbol label background text',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'canvas.vp',
    category: 'canvas',
    categoryLabel: 'Canvas',
    label: 'Volume Profile (VP)',
    desc: 'Workspace toggle for visible-range Volume Profile overlay.',
    keywords: 'vp volume profile poc vah val overlay',
    scope: 'workspace',
  },
  {
    id: 'canvas.structure',
    category: 'canvas',
    categoryLabel: 'Canvas',
    label: 'Market Structure (BOS / CHoCH / FVG)',
    desc: 'Toggle institutional structure overlay for this chart.',
    keywords: 'smc market structure bos choch fvg order block liquidity',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'canvas.footprint',
    category: 'canvas',
    categoryLabel: 'Canvas',
    label: 'Footprint Overlay (aggTrades)',
    desc: 'Toggle on-chart bid/ask footprint clusters for this chart.',
    keywords: 'footprint cluster bid ask delta aggtrades orderflow overlay',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'canvas.drawings',
    category: 'canvas',
    categoryLabel: 'Canvas',
    label: 'Drawing Tools, Magnet & Layers',
    desc: 'Visibility, lock all, stay in draw mode, magnet snap targets, object tree, and clear.',
    keywords: 'drawing show hide lock unlock stay draw magnet snap ohlc object tree layer clear',
    scope: 'module',
    scopeLabel: 'Drawing Tools',
  },
  {
    id: 'canvas.layout',
    category: 'canvas',
    categoryLabel: 'Canvas',
    label: 'Multi-Chart Layout & Sync',
    desc: 'Switch pane grid (1–8), maximize, duplicate, or sync across charts.',
    keywords: 'layout grid split 1 2 4 6 8 maximize duplicate sync workspace pane',
    scope: 'workspace',
  },
  {
    id: 'canvas.performance',
    category: 'canvas',
    categoryLabel: 'Canvas',
    label: 'Indicator Cache & Render Timings',
    desc: 'Inspect live cache hits/misses, render latency, and clear cache.',
    keywords: 'performance cache render ms latency hits misses clear diagnostics memory',
    scope: 'global',
    scopeLabel: 'Diagnostics',
  },

  // 5. Trading
  {
    id: 'trading.bidAskLines',
    category: 'trading',
    categoryLabel: 'Trading',
    label: 'Live Bid / Ask Lines',
    desc: 'Displays live order book best bid and ask lines on this chart.',
    keywords: 'bid ask spread quote orderbook live trading line',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'trading.markers',
    category: 'trading',
    categoryLabel: 'Trading',
    label: 'Execution & Replay Trade Markers',
    desc: 'Show entry, exit, and journal markers when present on this chart.',
    keywords: 'execution trade markers arrows buy sell entry exit replay',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'trading.paperSummary',
    category: 'trading',
    categoryLabel: 'Trading',
    label: 'Paper Trading & Journal',
    desc: 'View simulated trade count and open the Journal / Paper Trading panel.',
    keywords: 'paper trading simulation journal position order pnl',
    scope: 'workspace',
  },
  {
    id: 'trading.shortcuts',
    category: 'trading',
    categoryLabel: 'Trading',
    label: 'Keyboard Shortcuts',
    desc: 'Configure global chart and navigation keybindings.',
    keywords: 'shortcut hotkey keyboard keybinding navigation',
    scope: 'global',
  },

  // 6. Alerts
  {
    id: 'alerts.showLines',
    category: 'alerts',
    categoryLabel: 'Alerts',
    label: 'Show Alert Price Lines',
    desc: 'Toggle horizontal price threshold lines for active/paused alerts on this chart.',
    keywords: 'alert alerts price line threshold active paused hide show',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'alerts.showMarkers',
    category: 'alerts',
    categoryLabel: 'Alerts',
    label: 'Show Triggered Alert Markers',
    desc: 'Toggle historical triggered alert diamond markers on this chart.',
    keywords: 'alert triggered marker history diamond pin show hide',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'alerts.manage',
    category: 'alerts',
    categoryLabel: 'Alerts',
    label: 'Alert Definitions & Notification Prefs',
    desc: 'Inspect alert counts, create an alert, or open global notification settings.',
    keywords: 'alert create manage notifications sound webhook history definitions',
    scope: 'module',
    scopeLabel: 'Alerts',
  },

  // 7. Events
  {
    id: 'events.economicPins',
    category: 'events',
    categoryLabel: 'Events',
    label: 'Economic Release Pins',
    desc: 'Per-chart override for macro calendar event markers (inherits workspace default).',
    keywords: 'economic calendar event pins macro news release override inherit',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'events.sessionLayer',
    category: 'events',
    categoryLabel: 'Events',
    label: 'Show Session Overlay Layer',
    desc: 'Master workspace toggle mirroring the SubBar Sessions button.',
    keywords: 'session overlay layer master workspace subbar toggle',
    scope: 'workspace',
  },
  {
    id: 'events.keyLevels',
    category: 'events',
    categoryLabel: 'Events',
    label: 'Session Windows & Key Levels',
    desc: 'Asia, London, New York bands, PDH/L, PWH/L, PMH/L, Opening Range, and Initial Balance.',
    keywords: 'asia london new york pdhl pwhl pmhl prior day week month opening range ib or separators',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'events.customSessions',
    category: 'events',
    categoryLabel: 'Events',
    label: 'Custom Sessions',
    desc: 'Create, toggle, or remove named trading session windows on this chart.',
    keywords: 'custom session window killzone hours add remove',
    scope: 'chart',
    scopeLabel: 'This Chart',
  },
  {
    id: 'events.calendarLink',
    category: 'events',
    categoryLabel: 'Events',
    label: 'Economic Calendar Panel',
    desc: 'Open the full macroeconomic calendar workspace in the bottom dock.',
    keywords: 'calendar macro economic news bottom dock open',
    scope: 'module',
    scopeLabel: 'Calendar',
  },
];

export function searchChartSettings(query: string): ChartSettingIndexEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const parts = q.split(/\s+/).filter(Boolean);
  const scored: Array<{ entry: ChartSettingIndexEntry; score: number }> = [];

  for (const entry of CHART_SETTINGS_INDEX) {
    const labelLower = entry.label.toLowerCase();
    const descLower = entry.desc.toLowerCase();
    const catLower = entry.categoryLabel.toLowerCase();
    const hay = `${labelLower} ${descLower} ${catLower} ${entry.keywords.toLowerCase()}`;
    if (!parts.every((p) => hay.includes(p))) continue;

    let score = 1;
    if (labelLower === q) score += 100;
    else if (labelLower.startsWith(q)) score += 60;
    else if (labelLower.includes(q)) score += 35;
    if (parts.some((p) => labelLower.includes(p))) score += 12;
    if (parts.some((p) => entry.keywords.toLowerCase().includes(p))) score += 6;
    scored.push({ entry, score });
  }

  return scored.sort((a, b) => b.score - a.score).map((x) => x.entry);
}
