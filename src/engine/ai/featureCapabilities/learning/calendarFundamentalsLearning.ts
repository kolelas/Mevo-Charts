/**
 * MEVO CHARTS AI — Macro Calendar, Live USD-M Funding & Fundamentals Learning
 */

import type { FeatureLearningPackage } from '../types.ts';

export const CALENDAR_FUNDAMENTALS_LEARNING_PACKAGE: FeatureLearningPackage = {
  id: 'learn_calendar_and_fundamentals',
  title: 'Economic Calendar Workspace, Live Binance USD-M Funding & Fundamentals',
  moduleId: 'calendar',
  featureIds: [
    'calendar.economic_workspace',
    'calendar.live_usdm_funding',
    'fundamentals.terminal_snapshot',
  ],
  skillIds: ['macro_calendar_fundamentals', 'multi_asset_market_intelligence', 'validation_quality_auditor'],
  learningResourceIds: ['src_nyse_hours_calendars', 'src_binance_api_docs', 'src_alpha_vantage_docs'],
  triggerKeywords: [
    'calendar',
    'economic calendar',
    'fomc',
    'cpi',
    'nfp',
    'funding',
    'funding rate',
    'premiumindex',
    'settlement',
    'fundamentals',
    'market cap',
    'valuation',
    'earnings',
    'supply',
    'circulating',
    'p/e',
  ],
  summary:
    'Covers CalendarWorkspace, EventDetailModal, live Binance USD-M perpetual funding (`/fapi/v1/premiumIndex`), FundamentalModal valuation/supply snapshots, and strict delayed/unavailable provenance honesty.',
  workflowChecklist: [
    'Always invoke `query_calendar_funding` before stating upcoming macro dates, surprise scores, or live USD-M funding rates.',
    'Always invoke `query_fundamentals` before citing market cap, supply, valuation multiples, or financial ratios.',
    'Respect replay timestamp cutoffs so future scheduled releases never leak into active historical replay.',
    'Report missing or unconfigured external economic/fundamental fields honestly — never synthesize mock EPS or funding numbers.',
  ],
  parameterGuide: [
    'query_calendar_funding(symbol?, daysAhead?, includeFunding=true).',
    'query_fundamentals(symbol) returns stored/fetched snapshot + provenance quality badges.',
  ],
  positiveExamples: [
    {
      prompt: 'What is the current BTCUSDT perpetual funding rate and next settlement?',
      expectedOutcome: 'Calls query_calendar_funding(symbol="BTCUSDT") and reports exact 8h funding rate, mark price, and countdown.',
      why: 'Grounds funding rate in live USD-M premiumIndex query.',
    },
  ],
  negativeAndFailureExamples: [
    {
      prompt: 'What is AAPL’s perpetual futures funding rate?',
      expectedOutcome: 'Explains cleanly that equities have no perpetual funding settlement and queries fundamentals/calendar instead.',
      why: 'Cross-asset honesty prevents misapplying crypto derivatives mechanics to stocks.',
    },
  ],
  constraintsAndLimitations: [
    'Perpetual funding settlement applies strictly to crypto futures (USD-M/COIN-M), not Spot, Forex, or Equities.',
    'External equity/macro calendar feeds report unavailable/partial cleanly when offline or unconfigured.',
  ],
  compactPromptSnippet:
    'CALENDAR & FUNDAMENTALS: Query query_calendar_funding for macro catalysts & live USD-M perpetual funding; query_fundamentals for valuation/supply snapshots. Disclose unavailable/delayed feeds honestly; keep future releases out of active replay cutoffs.',
};
