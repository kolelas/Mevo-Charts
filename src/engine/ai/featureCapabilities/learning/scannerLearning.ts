/**
 * MEVO CHARTS AI — Market Scanner (10 Templates, 4 Ranking Profiles) & Instrument Discovery Learning
 */

import type { FeatureLearningPackage } from '../types.ts';

export const SCANNER_LEARNING_PACKAGE: FeatureLearningPackage = {
  id: 'learn_scanner_and_discovery',
  title: 'Market Scanner Engine, 10 Templates, 4 Ranking Profiles & Bounded Instrument Discovery',
  moduleId: 'scanner',
  featureIds: [
    'scanner.modal_and_inspection',
    'scanner.builtin_templates',
    'scanner.ranking_and_filters',
    'scanner.instrument_discovery',
  ],
  skillIds: ['market_scanner_discovery', 'multi_asset_market_intelligence', 'validation_quality_auditor'],
  learningResourceIds: ['src_mevo_architecture', 'src_binance_api_docs'],
  triggerKeywords: [
    'scanner',
    'market scanner',
    'scan',
    'screener',
    'template',
    'ranking profile',
    'rank_balanced',
    'discover instruments',
    'top gainers',
    'oversold',
    'breakout',
    'relative volume',
    'watchlist scan',
  ],
  summary:
    'Covers MarketScannerModal, 10 executable BUILTIN_SCAN_TEMPLATES, 4 BUILTIN_RANKING_PROFILES (`rank_balanced`, `rank_momentum_leaders`, `rank_breakout_vol`, `rank_liquid_quality`), deterministic ScannerMetrics, 40-symbol scan cap, and bounded universe discovery (`discover_instruments`).',
  workflowChecklist: [
    'Inspect saved templates/watchlists first via `inspect_scanner_state` or execute a real template/custom scan via `run_market_scanner` — never invent scanner leaderboards from memory.',
    'Report exact scanned symbol counts, timeframe, active rankingProfileId, and data-quality status badges cleanly.',
    'Respect the hard 40-symbol universe bound per scan run and verify symbol existence with `discover_instruments`.',
  ],
  parameterGuide: [
    'run_market_scanner(templateId?, marketTypes?, timeframe?, rankingProfileId?, maxSymbols<=40).',
    'discover_instruments(query?, marketType?, limit?) searches real Binance & configured multi-asset universes.',
  ],
  positiveExamples: [
    {
      prompt: 'Run the Breakout & Expansion scanner across USD-M futures on 1h.',
      expectedOutcome: 'Calls run_market_scanner with matching template/ranking profile and reports verified hits + data provenance.',
      why: 'Read-only scanner execution maps cleanly to real MarketScannerEngine metrics.',
    },
  ],
  negativeAndFailureExamples: [
    {
      prompt: 'Scan 5000 global stocks simultaneously.',
      expectedOutcome: 'Discloses 40-symbol per-scan cap and configured market universe bounds honestly.',
      why: 'Prevents unbounded network flooding and false full-market claims.',
    },
  ],
  constraintsAndLimitations: [
    'Maximum 40 symbols per scan execution (`maxSymbols <= 40`).',
    'Cross-asset Equity/FX coverage depends on configured providers and may show Delayed/EOD status.',
  ],
  compactPromptSnippet:
    'SCANNER (10 templates, 4 ranking profiles): Use inspect_scanner_state, run_market_scanner (maxSymbols <= 40), and discover_instruments. Never invent screener results or volume rankings — cite exact templateId, rankingProfileId, symbol count, and data quality.',
};
