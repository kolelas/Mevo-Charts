/**
 * MEVO Charts — Searchable Chart Settings Index
 * Indexes every individual setting inside the Chart Settings Centre so search
 * navigates directly to matching controls instead of only filtering category names.
 */

import type { SettingScope } from './SettingsPrimitives';

export type ChartSettingsCategoryId =
  | 'appearance'
  | 'symbol'
  | 'sessions'
  | 'scales'
  | 'indicators'
  | 'drawings'
  | 'interactions'
  | 'display'
  | 'layouts'
  | 'performance';

export interface ChartSettingIndexEntry {
  id: string;
  category: ChartSettingsCategoryId;
  categoryLabel: string;
  label: string;
  desc: string;
  keywords: string;
  scope: SettingScope;
  scopeLabel?: string;
}

export const CHART_SETTINGS_INDEX: ChartSettingIndexEntry[] = [
  // 1. Appearance & Style
  {
    id: 'appearance.chartType',
    category: 'appearance',
    categoryLabel: 'Appearance & Style',
    label: 'Chart Type',
    desc: 'Candlesticks, Heikin-Ashi, OHLC Bars, Line, or Area.',
    keywords: 'candle candlestick heikin ashi bar ohlc line area series style',
    scope: 'object',
    scopeLabel: 'This Chart',
  },
  {
    id: 'appearance.candleOpacity',
    category: 'appearance',
    categoryLabel: 'Appearance & Style',
    label: 'Candle Opacity',
    desc: 'Adjusts candle body and wick transparency on this pane.',
    keywords: 'opacity alpha transparency body fade candle',
    scope: 'object',
    scopeLabel: 'This Chart',
  },
  {
    id: 'appearance.bullColor',
    category: 'appearance',
    categoryLabel: 'Appearance & Style',
    label: 'Bullish / Up Color',
    desc: 'Up candle fill and border color override.',
    keywords: 'bull bullish up green teal color candle body',
    scope: 'object',
    scopeLabel: 'This Chart',
  },
  {
    id: 'appearance.bearColor',
    category: 'appearance',
    categoryLabel: 'Appearance & Style',
    label: 'Bearish / Down Color',
    desc: 'Down candle fill and border color override.',
    keywords: 'bear bearish down red color candle body',
    scope: 'object',
    scopeLabel: 'This Chart',
  },
  {
    id: 'appearance.wickColors',
    category: 'appearance',
    categoryLabel: 'Appearance & Style',
    label: 'Wick Colors',
    desc: 'Independent bullish and bearish wick color overrides.',
    keywords: 'wick shadow high low color bull bear',
    scope: 'object',
    scopeLabel: 'This Chart',
  },
  {
    id: 'appearance.bgColor',
    category: 'appearance',
    categoryLabel: 'Appearance & Style',
    label: 'Canvas Background',
    desc: 'Chart plot background color override.',
    keywords: 'background canvas bg dark color fill',
    scope: 'object',
    scopeLabel: 'This Chart',
  },
  {
    id: 'appearance.showGrid',
    category: 'appearance',
    categoryLabel: 'Appearance & Style',
    label: 'Show Grid Lines',
    desc: 'Toggles horizontal and vertical chart gridlines.',
    keywords: 'grid gridlines lines horizontal vertical background',
    scope: 'object',
    scopeLabel: 'This Chart',
  },
  {
    id: 'appearance.gridStyle',
    category: 'appearance',
    categoryLabel: 'Appearance & Style',
    label: 'Grid Line Style & Color',
    desc: 'Solid, dashed, or dotted gridlines and tint color.',
    keywords: 'grid style solid dashed dotted color',
    scope: 'object',
    scopeLabel: 'This Chart',
  },
  {
    id: 'appearance.showWatermark',
    category: 'appearance',
    categoryLabel: 'Appearance & Style',
    label: 'Watermark & Text',
    desc: 'Displays background symbol/timeframe watermark on the canvas.',
    keywords: 'watermark symbol label background text',
    scope: 'object',
    scopeLabel: 'This Chart',
  },

  // 2. Symbol & Market
  {
    id: 'symbol.instrument',
    category: 'symbol',
    categoryLabel: 'Symbol & Market',
    label: 'Active Instrument & Provider',
    desc: 'Switch symbol, market venue, or exchange feed for this chart.',
    keywords: 'symbol ticker market spot futures provider coinm usdm change',
    scope: 'object',
    scopeLabel: 'This Chart',
  },
  {
    id: 'symbol.compare',
    category: 'symbol',
    categoryLabel: 'Symbol & Market',
    label: 'Compare Symbol Overlay',
    desc: 'Overlay a secondary instrument for relative performance.',
    keywords: 'compare overlay secondary symbol ratio spread',
    scope: 'object',
    scopeLabel: 'This Chart',
  },
  {
    id: 'symbol.resamplingLabel',
    category: 'symbol',
    categoryLabel: 'Symbol & Market',
    label: 'Resampled Timeframe Label',
    desc: 'Shows when a timeframe is resampled from base bars.',
    keywords: 'resample resampling label interval derived global',
    scope: 'global',
  },

  // 3. Timeframes & Sessions
  {
    id: 'sessions.timezone',
    category: 'sessions',
    categoryLabel: 'Timeframes & Sessions',
    label: 'Chart Timezone',
    desc: 'IANA timezone used for axis timestamps and session windows.',
    keywords: 'timezone tz utc dst new york london tokyo sydney clock',
    scope: 'object',
    scopeLabel: 'This Chart',
  },
  {
    id: 'sessions.overlays',
    category: 'sessions',
    categoryLabel: 'Timeframes & Sessions',
    label: 'Session Bands (Asia / London / NY)',
    desc: 'Shade major trading sessions and open/close markers.',
    keywords: 'session asia london new york ny shade band open close marker',
    scope: 'object',
    scopeLabel: 'This Chart',
  },
  {
    id: 'sessions.keyLevels',
    category: 'sessions',
    categoryLabel: 'Timeframes & Sessions',
    label: 'Key Levels (PDHL / PWHL / PMHL / OR / IB)',
    desc: 'Prior day, week, month highs/lows, Opening Range, and Initial Balance.',
    keywords: 'pdhl pwhl pmhl prior day week month high low opening range initial balance ib or',
    scope: 'object',
    scopeLabel: 'This Chart',
  },
  {
    id: 'sessions.custom',
    category: 'sessions',
    categoryLabel: 'Timeframes & Sessions',
    label: 'Custom Sessions',
    desc: 'Create or toggle named time windows on this chart.',
    keywords: 'custom session window killzone hours add remove',
    scope: 'object',
    scopeLabel: 'This Chart',
  },

  // 4. Scales & Axes
  {
    id: 'scales.mode',
    category: 'scales',
    categoryLabel: 'Scales & Axes',
    label: 'Price Scale Mode',
    desc: 'Normal, Logarithmic, Percent, or Indexed to 100.',
    keywords: 'scale mode normal linear log logarithmic percent indexed 100',
    scope: 'object',
    scopeLabel: 'This Chart',
  },
  {
    id: 'scales.autoScale',
    category: 'scales',
    categoryLabel: 'Scales & Axes',
    label: 'Auto-Scale & Invert Axis',
    desc: 'Fit visible price range automatically or invert the price axis.',
    keywords: 'auto scale autoscale invert flip reverse price axis',
    scope: 'object',
    scopeLabel: 'This Chart',
  },
  {
    id: 'scales.manualRange',
    category: 'scales',
    categoryLabel: 'Scales & Axes',
    label: 'Manual Min / Max Range',
    desc: 'Lock explicit price scale bounds when auto-scale is off.',
    keywords: 'manual min max range bounds fixed price',
    scope: 'object',
    scopeLabel: 'This Chart',
  },
  {
    id: 'scales.margins',
    category: 'scales',
    categoryLabel: 'Scales & Axes',
    label: 'Top / Bottom & Right Margins',
    desc: 'Vertical padding percentages and future bars to the right.',
    keywords: 'margin padding top bottom right offset future bars whitespace',
    scope: 'object',
    scopeLabel: 'This Chart',
  },
  {
    id: 'scales.timeAxis',
    category: 'scales',
    categoryLabel: 'Scales & Axes',
    label: 'Time Axis & Jump to Date',
    desc: 'Toggle time axis, bar spacing, session separators, or navigate by date.',
    keywords: 'time axis date jump go to latest bar spacing separators',
    scope: 'object',
    scopeLabel: 'This Chart',
  },

  // 5. Indicators & Overlays
  {
    id: 'indicators.vp',
    category: 'indicators',
    categoryLabel: 'Indicators & Overlays',
    label: 'Volume Profile (VP)',
    desc: 'Workspace-wide toggle for visible-range Volume Profile overlay.',
    keywords: 'vp volume profile poc vah val overlay',
    scope: 'workspace',
  },
  {
    id: 'indicators.sessionsToggle',
    category: 'indicators',
    categoryLabel: 'Indicators & Overlays',
    label: 'Session Bands & Levels Overlay',
    desc: 'Workspace-wide visibility toggle for session overlays.',
    keywords: 'session bands overlay toggle workspace',
    scope: 'workspace',
  },
  {
    id: 'indicators.events',
    category: 'indicators',
    categoryLabel: 'Indicators & Overlays',
    label: 'Economic Release Pins',
    desc: 'Display macro calendar event markers along the chart timeline.',
    keywords: 'economic calendar event pins macro news release',
    scope: 'workspace',
  },
  {
    id: 'indicators.structure',
    category: 'indicators',
    categoryLabel: 'Indicators & Overlays',
    label: 'Market Structure (BOS / CHoCH / FVG)',
    desc: 'Toggle institutional structure overlay for this chart.',
    keywords: 'smc market structure bos choch fvg order block liquidity',
    scope: 'object',
    scopeLabel: 'This Chart',
  },
  {
    id: 'indicators.footprint',
    category: 'indicators',
    categoryLabel: 'Indicators & Overlays',
    label: 'Footprint Overlay (aggTrades)',
    desc: 'Toggle on-chart bid/ask footprint clusters for this chart.',
    keywords: 'footprint cluster bid ask delta aggtrades orderflow overlay',
    scope: 'object',
    scopeLabel: 'This Chart',
  },
  {
    id: 'indicators.activeList',
    category: 'indicators',
    categoryLabel: 'Indicators & Overlays',
    label: 'Active Indicators (Edit / Hide / Remove)',
    desc: 'Configure period, color, width, or visibility for attached indicators.',
    keywords: 'indicator ema sma rsi macd bollinger vwap period color width edit configure remove',
    scope: 'object',
    scopeLabel: 'This Chart',
  },
  {
    id: 'indicators.templates',
    category: 'indicators',
    categoryLabel: 'Indicators & Overlays',
    label: 'Chart Templates',
    desc: 'Save, apply, rename, import, or export chart indicator & style templates.',
    keywords: 'template save apply import export json default preset',
    scope: 'module',
    scopeLabel: 'Templates',
  },

  // 6. Drawing Tools
  {
    id: 'drawings.visibility',
    category: 'drawings',
    categoryLabel: 'Drawing Tools',
    label: 'Show Drawings & Lock All',
    desc: 'Toggle drawing visibility (workspace) or lock all annotations on this chart.',
    keywords: 'drawing show hide visible lock unlock annotations',
    scope: 'workspace',
  },
  {
    id: 'drawings.stayInDraw',
    category: 'drawings',
    categoryLabel: 'Drawing Tools',
    label: 'Stay in Draw Mode',
    desc: 'Keep the selected drawing tool active after placing an object.',
    keywords: 'stay draw mode continuous repeat tool',
    scope: 'module',
    scopeLabel: 'Drawing Tools',
  },
  {
    id: 'drawings.magnet',
    category: 'drawings',
    categoryLabel: 'Drawing Tools',
    label: 'Magnet Mode & Snap Targets',
    desc: 'Off, weak, or strong magnet snapping to OHLC, H/L, O/C, or anchors.',
    keywords: 'magnet snap ohlc high low open close anchor strong weak target',
    scope: 'module',
    scopeLabel: 'Drawing Tools',
  },
  {
    id: 'drawings.layers',
    category: 'drawings',
    categoryLabel: 'Drawing Tools',
    label: 'Object Tree & Clear Chart Drawings',
    desc: 'Inspect drawing groups or remove all drawings from this chart.',
    keywords: 'object tree layer group clear delete all drawings',
    scope: 'object',
    scopeLabel: 'This Chart',
  },

  // 7. Crosshair & Interactions
  {
    id: 'interactions.crosshair',
    category: 'interactions',
    categoryLabel: 'Crosshair & Interactions',
    label: 'Crosshair Style & Color',
    desc: 'Solid, dashed, or dotted crosshair lines and color override.',
    keywords: 'crosshair cursor line style solid dashed dotted color',
    scope: 'object',
    scopeLabel: 'This Chart',
  },
  {
    id: 'interactions.viewCount',
    category: 'interactions',
    categoryLabel: 'Crosshair & Interactions',
    label: 'Visible Bar Count & Navigation',
    desc: 'Adjust bars displayed per pane, zoom step, or keyboard shortcuts.',
    keywords: 'zoom pan visible bar count viewcount shortcut hotkey navigation',
    scope: 'object',
    scopeLabel: 'This Chart',
  },

  // 8. Price & Data Display
  {
    id: 'display.decimals',
    category: 'display',
    categoryLabel: 'Price & Data Display',
    label: 'Price Decimal Precision',
    desc: 'Automatic tick precision or fixed decimal places.',
    keywords: 'decimal decimals precision digits formatting price tick',
    scope: 'object',
    scopeLabel: 'This Chart',
  },
  {
    id: 'display.priceLines',
    category: 'display',
    categoryLabel: 'Price & Data Display',
    label: 'Last Price, Prev Close & Bid/Ask Lines',
    desc: 'Toggle reference price lines and axis value labels.',
    keywords: 'last price line label prev close previous bid ask',
    scope: 'object',
    scopeLabel: 'This Chart',
  },
  {
    id: 'display.headerStatus',
    category: 'display',
    categoryLabel: 'Price & Data Display',
    label: 'Chart Title & Status Line',
    desc: 'Show instrument header and OHLC status readout on the chart.',
    keywords: 'title header status ohlc readout legend',
    scope: 'object',
    scopeLabel: 'This Chart',
  },
  {
    id: 'display.dataQuality',
    category: 'display',
    categoryLabel: 'Price & Data Display',
    label: 'Data Freshness & Quality Flags',
    desc: 'Global toggle for feed freshness badges and integrity notices.',
    keywords: 'data quality freshness gap latency badge global',
    scope: 'global',
  },

  // 9. Layouts & Sync
  {
    id: 'layouts.grid',
    category: 'layouts',
    categoryLabel: 'Layouts & Sync',
    label: 'Chart Grid Layout & Maximize',
    desc: 'Switch between 1, 2, 4, 6, or 8 panes, duplicate, or maximize.',
    keywords: 'layout grid split 1 2 4 6 8 maximize duplicate pane',
    scope: 'workspace',
  },
  {
    id: 'layouts.sync',
    category: 'layouts',
    categoryLabel: 'Layouts & Sync',
    label: 'Multi-Chart Synchronization',
    desc: 'Link crosshair, symbol, timeframe, date range, or drawings across panes.',
    keywords: 'sync synchronize link crosshair symbol timeframe range drawings multi chart',
    scope: 'workspace',
  },

  // 10. Performance & Rendering
  {
    id: 'performance.cache',
    category: 'performance',
    categoryLabel: 'Performance & Rendering',
    label: 'Indicator Cache & Render Timings',
    desc: 'Inspect live cache hits/misses, render latency, and clear cache.',
    keywords: 'performance cache render ms latency hits misses clear diagnostics memory',
    scope: 'global',
    scopeLabel: 'Diagnostics',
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
