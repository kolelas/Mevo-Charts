import type { KnowledgeDomainMeta, KnowledgeSource } from './types.ts';

export const KNOWLEDGE_DOMAINS: KnowledgeDomainMeta[] = [
  {
    id: 'technical_analysis',
    code: 'A',
    label: 'Technical Analysis Foundations',
    shortLabel: 'TA Foundations',
    description:
      'Dow Theory principles, market trend regimes, support/resistance mechanics, divergence classification, and false-signal failure modes.',
  },
  {
    id: 'indicators',
    code: 'B',
    label: 'Indicators & Math Library',
    shortLabel: 'Indicators',
    description:
      'Exact formulas, parameters, warmup rules, non-repainting guarantees, and MEVO vs TradingView/textbook calculation differences across all 24 built-ins and MEVO Script v1.0.',
  },
  {
    id: 'market_structure',
    code: 'C',
    label: 'Market Structure & Liquidity',
    shortLabel: 'Structure',
    description:
      'Causal fractal pivots, HH/HL/LH/LL regimes, BOS vs CHoCH vs MSS across schools, liquidity sweeps, FVGs, Order Blocks, and compression regimes.',
  },
  {
    id: 'price_action',
    code: 'D',
    label: 'Price Action & Chart Patterns',
    shortLabel: 'Price Action',
    description:
      'Candlestick OHLC anatomy, classical continuation and reversal formations, false breakouts, volatility contractions, and multi-bar sequence context.',
  },
  {
    id: 'drawings',
    code: 'E',
    label: 'Drawing Tools & Geometry',
    shortLabel: 'Drawings',
    description:
      'Placement geometry across 58 implemented MEVO tools, linear vs logarithmic slope invariance, Fib/OTE templates, Pitchforks, and AI swing-pair anchoring.',
  },
  {
    id: 'volume_order_flow',
    code: 'F',
    label: 'Volume, AMT & Order Flow',
    shortLabel: 'Order Flow',
    description:
      'Volume provenance hierarchy, Session/Anchored VWAP, range-weighted Volume Profile, CME TPO/Initial Balance, Taker CVD, Footprint, and Binance L2 DOM sync.',
  },
  {
    id: 'quantitative_research',
    code: 'G',
    label: 'Quantitative Research & Stats',
    shortLabel: 'Quant & Stats',
    description:
      'Hypothesis tests (t-stat, p-value), skewness/excess kurtosis, OLS R², Parkinson & EWMA volatility, Z-scores, Beta-Binomial calibration, and NBER w7613 kernels.',
  },
  {
    id: 'multi_timeframe',
    code: 'H',
    label: 'Multi-Timeframe & Sessions',
    shortLabel: 'Multi-TF',
    description:
      'Top-down HTF bias vs LTF execution triggers, closed-bar anti-lookahead HTF synchronization, DST-safe session windows, and 24/7 crypto vs exchange-hour differences.',
  },
  {
    id: 'strategy_research',
    code: 'I',
    label: 'Strategy Research & Backtesting',
    shortLabel: 'Strategy',
    description:
      'Next-bar-open causal execution, realistic fee/slippage/spread/funding friction, chronological TimeSeriesSplit walk-forward OOS validation, and overfitting diagnostics.',
  },
];

/**
 * Authoritative Reference & Internal Codebase Registry.
 * - `verified_search`: Reference institution/documentation checked via live web search on 2026-12-27.
 * - `verified_mevo_source`: Verified directly against MEVO Charts repository source files.
 * - `curated_textbook_reference`: Standard primary literature cited conceptually using original synthesis only (no verbatim copying).
 */
export const KNOWLEDGE_SOURCES: KnowledgeSource[] = [
  {
    id: 'src_cme_education',
    title: 'CME Group Institute — Futures Technical Analysis & Auction Market Theory Education',
    publisherOrAuthor: 'CME Group',
    sourceUrl: 'https://www.cmegroup.com/education.html',
    domainIds: ['technical_analysis', 'market_structure', 'volume_order_flow', 'multi_timeframe'],
    category: 'exchange_spec',
    verificationStatus: 'verified_search',
    lastVerifiedDate: '2026-12-27',
    reliabilityNotes:
      'Primary exchange curriculum covering futures market structure, TPO Initial Balance, range extensions, contract rolls, and volume/open-interest confirmation.',
    usagePolicyNote: 'Original analytical summary only; no verbatim course reproduction.',
  },
  {
    id: 'src_cfa_curriculum',
    title: 'CFA Institute — Quantitative Methods, Weak-Form EMH & Technical Analysis Context',
    publisherOrAuthor: 'CFA Institute',
    sourceUrl: 'https://www.cfainstitute.org/',
    domainIds: ['technical_analysis', 'quantitative_research', 'strategy_research'],
    category: 'industry_body',
    verificationStatus: 'verified_search',
    lastVerifiedDate: '2026-12-27',
    reliabilityNotes:
      'Institutional standards for return distribution moments, hypothesis testing, multiple-testing hazards, and framing technical analysis alongside market efficiency.',
    usagePolicyNote: 'Original conceptual synthesis following academic attribution conventions.',
  },
  {
    id: 'src_cmt_bok',
    title: 'CMT Association — Chartered Market Technician Body of Knowledge',
    publisherOrAuthor: 'CMT Association',
    sourceUrl: 'https://cmtassociation.org/',
    domainIds: ['technical_analysis', 'indicators', 'price_action', 'market_structure', 'strategy_research'],
    category: 'industry_body',
    verificationStatus: 'verified_search',
    lastVerifiedDate: '2026-12-27',
    reliabilityNotes:
      'Established industry taxonomy for Dow Theory, classical chart patterns, momentum divergences, confirmation rules, and mechanical system testing.',
    usagePolicyNote: 'Original synthesis of canonical technical definitions; no proprietary question bank content.',
  },
  {
    id: 'src_tradingview_pine',
    title: 'TradingView Pine Script Reference Manual & Execution Model',
    publisherOrAuthor: 'TradingView',
    sourceUrl: 'https://www.tradingview.com/pine-script-docs/',
    domainIds: ['indicators', 'multi_timeframe', 'strategy_research'],
    category: 'platform_doc',
    verificationStatus: 'verified_search',
    lastVerifiedDate: '2026-12-27',
    reliabilityNotes:
      'Reference execution model for historical bar-close vs realtime forming bar, `ta.*` namespaces, lookahead leakage hazards, and MEVO comparison baseline.',
    usagePolicyNote: 'Synthesized platform execution semantics; highlights exact differences vs MEVO implementations.',
  },
  {
    id: 'src_binance_api',
    title: 'Binance Spot & Futures API — Klines, AggTrades & Order Book Depth Sync Specification',
    publisherOrAuthor: 'Binance Developers',
    sourceUrl: 'https://developers.binance.com/',
    domainIds: ['volume_order_flow', 'multi_timeframe'],
    category: 'exchange_spec',
    verificationStatus: 'verified_search',
    lastVerifiedDate: '2026-12-27',
    reliabilityNotes:
      'Authoritative schema specification for `/api/v3/klines` (index 9 taker buy base asset volume), `aggTrades` (`buyerIsMaker`), and Spot vs Futures `depth@100ms` sequence rules (`U`/`u`/`pu`).',
    usagePolicyNote: 'Public protocol reference aligned directly with `server/binanceArchive` and `src/engine/orderflow/*`.',
  },
  {
    id: 'src_investopedia_ta',
    title: 'Investopedia Financial Education — Technical Indicators & Charting Reference',
    publisherOrAuthor: 'Investopedia',
    sourceUrl: 'https://www.investopedia.com/',
    domainIds: ['technical_analysis', 'indicators', 'price_action', 'drawings'],
    category: 'practitioner_reference',
    verificationStatus: 'verified_search',
    lastVerifiedDate: '2026-12-27',
    reliabilityNotes:
      'Widely cited practitioner explanations for Bollinger Bands, RSI divergences, VWAP, EMA vs SMA, Fibonacci retracements, and classical patterns.',
    usagePolicyNote: 'Original summary comparing textbook descriptions against MEVO exact formulas.',
  },
  {
    id: 'src_wilder_1978',
    title: 'New Concepts in Technical Trading Systems (RSI, ATR, ADX / DMI)',
    publisherOrAuthor: 'J. Welles Wilder Jr. (1978, Trend Research)',
    sourceUrl: 'https://cmtassociation.org/development/cmt-program/curriculum/',
    domainIds: ['indicators', 'technical_analysis'],
    category: 'academic_paper',
    verificationStatus: 'curated_textbook_reference',
    lastVerifiedDate: '2026-12-27',
    reliabilityNotes:
      'Primary print source of Wilder Running Moving Average (RMA), RSI formula, True Range / ATR smoothing, and +DI/-DI/ADX directional movement system. Link points to CMT curriculum portal (original 1978 book has no free canonical PDF URL).',
    usagePolicyNote: 'Standard mathematical definitions verified directly against MEVO `calcRSI`, `calcATR`, and `calcADX`.',
  },
  {
    id: 'src_bollinger_2001',
    title: 'Bollinger on Bollinger Bands — Population σ Envelopes & Bandwidth Squeezes',
    publisherOrAuthor: 'John Bollinger (2001, McGraw-Hill)',
    sourceUrl: 'https://www.bollingerbands.com/bollinger-bands',
    domainIds: ['indicators', 'price_action'],
    category: 'practitioner_reference',
    verificationStatus: 'curated_textbook_reference',
    lastVerifiedDate: '2026-12-27',
    reliabilityNotes:
      'Primary specification for 20-period SMA ± 2 population standard deviations, walking-the-band continuation vs exhaustion, and %B / Bandwidth squeeze diagnostics.',
    usagePolicyNote: 'Original synthesis matching MEVO `calcBB`.',
  },
  {
    id: 'src_nber_w7613',
    title: 'Foundations of Technical Analysis: Computational Algorithms, Statistical Inference, and Empirical Implementation (NBER w7613)',
    publisherOrAuthor: 'Andrew W. Lo, Harry Mamaysky & Jiang Wang (2000)',
    sourceUrl: 'https://www.nber.org/papers/w7613',
    domainIds: ['quantitative_research', 'price_action', 'technical_analysis'],
    category: 'academic_paper',
    verificationStatus: 'curated_textbook_reference',
    lastVerifiedDate: '2026-12-27',
    reliabilityNotes:
      'Seminal econometric working paper formalizing Nadaraya-Watson Gaussian kernel regression for algorithmic pattern extraction and conditional vs unconditional return comparison. Note: symmetric kernel smoothing is retrospective/non-causal.',
    usagePolicyNote: 'Direct inspiration for `calcGaussianKernelSmooth` in `src/engine/quant/mathAndMl.ts` (explicitly tagged retrospective).',
  },
  {
    id: 'src_riskmetrics_parkinson',
    title: 'Parkinson High-Low Range Volatility (1980) & RiskMetrics EWMA (λ=0.94) Technical Document',
    publisherOrAuthor: 'Michael Parkinson (1980, Journal of Business); J.P. Morgan RiskMetrics (1996)',
    sourceUrl: 'https://www.msci.com/documents/10199/5915b101-4206-4ba0-aee2-3449d5c7e95a',
    domainIds: ['quantitative_research'],
    category: 'academic_paper',
    verificationStatus: 'curated_textbook_reference',
    lastVerifiedDate: '2026-12-27',
    reliabilityNotes:
      'Established range-efficiency variance estimation `ln(H/L)^2 / (4 ln 2)` and exponentially weighted variance decay `λ = 0.94`. URL references the RiskMetrics Technical Document; Parkinson (1980) is cited bibliographically.',
    usagePolicyNote: 'Implemented directly in `computeQuantStats` inside `src/engine/quant/mathAndMl.ts`.',
  },
  {
    id: 'src_lopez_prado_afml',
    title: 'Advances in Financial Machine Learning — Purged Walk-Forward & Backtest Overfitting Controls',
    publisherOrAuthor: 'Marcos López de Prado (2018, Wiley)',
    sourceUrl: 'https://www.wiley.com/en-us/Advances+in+Financial+Machine+Learning-p-9781119482086',
    domainIds: ['strategy_research', 'quantitative_research'],
    category: 'practitioner_reference',
    verificationStatus: 'curated_textbook_reference',
    lastVerifiedDate: '2026-12-27',
    reliabilityNotes:
      'Core anti-leakage practices: strict chronological splits, purge/embargo gaps between IS/OOS to eliminate overlapping forward-label leakage, next-bar-open fills, explicit friction bps, and parameter cliff rejection.',
    usagePolicyNote: 'Original methodology documentation matching `src/engine/quant/strategyResearch.ts` and `assignChronologicalSplitWithPurge`.',
  },
  {
    id: 'src_nist_ai_rmf',
    title: 'NIST AI Risk Management Framework 1.0 — Epistemic Discipline & Uncertainty Reporting',
    publisherOrAuthor: 'National Institute of Standards and Technology (NIST, 2023)',
    sourceUrl: 'https://www.nist.gov/itl/ai-risk-management-framework',
    domainIds: ['quantitative_research', 'strategy_research'],
    category: 'industry_body',
    verificationStatus: 'curated_textbook_reference',
    lastVerifiedDate: '2026-12-27',
    reliabilityNotes:
      'Governs explicit separation of facts vs estimates, small-sample caveats, refusal to invent arbitrary confidence percentages, and clear UNAVAILABLE disclosures.',
    usagePolicyNote: 'Original governance summary enforced by MEVO validation layer.',
  },
  {
    id: 'src_databento_schemas',
    title: 'Market Data Granularity Hierarchy (L0 OHLCV -> L1 Trades/TBBO -> L2 Depth -> L3 MBO)',
    publisherOrAuthor: 'Binance Public Data & Databento Market Data Schema Conventions',
    sourceUrl: 'https://github.com/binance/binance-public-data',
    domainIds: ['volume_order_flow'],
    category: 'exchange_spec',
    verificationStatus: 'curated_textbook_reference',
    lastVerifiedDate: '2026-12-27',
    reliabilityNotes:
      'Strict distinction between centralized exchange real volume, contract volume, retail broker tick volume, and L1/L2/L3 depth availability. URL references the official Binance public historical archive documentation.',
    usagePolicyNote: 'Original schema governance note aligned with `evaluateCvdWindow` and `domEngine.ts`.',
  },
  {
    id: 'src_mevo_indicators',
    title: 'MEVO Source Specification — Built-In Indicators & Canvas Rendering',
    publisherOrAuthor: 'MEVO Charts Repository',
    sourceUrl: 'file:///src/engine/indicators.ts',
    domainIds: ['indicators', 'volume_order_flow', 'market_structure'],
    category: 'mevo_codebase',
    verificationStatus: 'verified_mevo_source',
    lastVerifiedDate: '2026-12-27',
    reliabilityNotes:
      'Authoritative implementation of all 24 `IND_CATALOG` indicators, `calcBB`, `calcRSI`, `calcSessionVWAP`, `resolveAnchoredVwapAnchor`, `calcCompletedBlockPivots`, `calcVolumeProfile`, `calcTpoMarketProfile`, and Keltner overlay math.',
    usagePolicyNote: 'Verified directly against repository source files.',
  },
  {
    id: 'src_mevo_drawings',
    title: 'MEVO Source Specification — Centralized Drawing Catalog & AI Anchor Resolution',
    publisherOrAuthor: 'MEVO Charts Repository',
    sourceUrl: 'file:///src/engine/drawings/catalog.ts',
    domainIds: ['drawings', 'price_action'],
    category: 'mevo_codebase',
    verificationStatus: 'verified_mevo_source',
    lastVerifiedDate: '2026-12-27',
    reliabilityNotes:
      'Authoritative registry of all 58 implemented `DRAWING_TOOL_CATALOG` tools, `BUILTIN_FIB_TEMPLATES` (`fib_std`, `fib_ote`, `fib_ext_std`), and `swingPair` / `levelMode` resolution.',
    usagePolicyNote: 'Verified directly against `src/engine/drawings/catalog.ts` and `src/engine/ai/chatActions.ts`.',
  },
  {
    id: 'src_mevo_orderflow',
    title: 'MEVO Source Specification — CVD Provenance, Footprint & Binance L2 DOM Sync',
    publisherOrAuthor: 'MEVO Charts Repository',
    sourceUrl: 'file:///src/engine/orderflow/domEngine.ts',
    domainIds: ['volume_order_flow'],
    category: 'mevo_codebase',
    verificationStatus: 'verified_mevo_source',
    lastVerifiedDate: '2026-12-27',
    reliabilityNotes:
      'Authoritative implementation of taker-delta provenance verification, `aggTrade` `buyerIsMaker` footprint bucketing, Spot (`U <= id+1 <= u`) and Futures (`pu`) L2 resync.',
    usagePolicyNote: 'Verified directly against `src/engine/orderflow/*` and `src/engine/quant/agents.ts`.',
  },
  {
    id: 'src_mevo_quant_strategy',
    title: 'MEVO Source Specification — Quant Engine, Walk-Forward Simulator & Session Engine',
    publisherOrAuthor: 'MEVO Charts Repository',
    sourceUrl: 'file:///src/engine/quant/mathAndMl.ts',
    domainIds: ['quantitative_research', 'strategy_research', 'multi_timeframe', 'market_structure'],
    category: 'mevo_codebase',
    verificationStatus: 'verified_mevo_source',
    lastVerifiedDate: '2026-12-27',
    reliabilityNotes:
      'Authoritative code for `computeQuantStats`, `runWalkForwardResearchBacktest`, `evaluatePositionSizingAndRisk`, `computeLegExecutionCost`, `computeSessionOverlays`, and `analyzeMarketStructure`.',
    usagePolicyNote: 'Verified directly against repository source files.',
  },
  {
    id: 'src_databento_official_docs',
    title: 'Databento Market Data Documentation — Historical & Live Schemas (OHLCV, TBBO, MBP-10, MBO)',
    publisherOrAuthor: 'Databento',
    sourceUrl: 'https://databento.com/docs',
    domainIds: ['volume_order_flow', 'quantitative_research'],
    category: 'platform_doc',
    verificationStatus: 'verified_search',
    lastVerifiedDate: '2026-12-27',
    reliabilityNotes:
      'Primary market-data schema documentation defining normalized OHLCV bar aggregation, top-of-book TBBO, depth-by-price MBP-10, and order-level MBO provenance.',
    usagePolicyNote: 'Original technical summary of market-data granularity tiers.',
  },
  {
    id: 'src_quantconnect_lean',
    title: 'QuantConnect LEAN Documentation — Research Environment, Execution Realism & Alpha/Risk Framework',
    publisherOrAuthor: 'QuantConnect',
    sourceUrl: 'https://www.quantconnect.com/docs',
    domainIds: ['strategy_research', 'quantitative_research'],
    category: 'platform_doc',
    verificationStatus: 'verified_search',
    lastVerifiedDate: '2026-12-27',
    reliabilityNotes:
      'Official algorithmic backtesting documentation covering security resolution alignment, brokerage slippage/fee models, warm-up rules, and corporate actions.',
    usagePolicyNote: 'Original summary of causal simulation practices.',
  },
  {
    id: 'src_sklearn_timeseriessplit',
    title: 'scikit-learn Documentation — TimeSeriesSplit Cross-Validation for Temporal Dependencies',
    publisherOrAuthor: 'scikit-learn Developers',
    sourceUrl: 'https://scikit-learn.org/stable/modules/generated/sklearn.model_selection.TimeSeriesSplit.html',
    domainIds: ['strategy_research', 'quantitative_research'],
    category: 'platform_doc',
    verificationStatus: 'verified_search',
    lastVerifiedDate: '2026-12-27',
    reliabilityNotes:
      'Official reference for chronological expanding-window and rolling `max_train_size` + `gap` cross-validation preventing future fold leakage.',
    usagePolicyNote: 'Referenced directly for purged chronological IS/OOS fold discipline.',
  },
  {
    id: 'src_mql5_docs',
    title: 'MQL5 Documentation — Timeseries Access, SERIES_SYNCHRONIZED & MqlRates (real_volume vs tick_volume)',
    publisherOrAuthor: 'MetaQuotes / MQL5',
    sourceUrl: 'https://www.mql5.com/en/docs',
    domainIds: ['multi_timeframe', 'volume_order_flow', 'strategy_research'],
    category: 'platform_doc',
    verificationStatus: 'verified_search',
    lastVerifiedDate: '2026-12-27',
    reliabilityNotes:
      'Official multi-asset terminal reference distinguishing centralized exchange `real_volume` from OTC broker `tick_volume` and `SERIES_SYNCHRONIZED` multi-timeframe readiness.',
    usagePolicyNote: 'Original conceptual comparison aligned with MEVO multi-asset provenance.',
  },
  {
    id: 'src_alpha_vantage_docs',
    title: 'Alpha Vantage API Documentation — FX Intraday/Daily, Equities Adjusted Series & Access-Tier Limits',
    publisherOrAuthor: 'Alpha Vantage',
    sourceUrl: 'https://www.alphavantage.co/documentation/',
    domainIds: ['multi_timeframe', 'strategy_research'],
    category: 'platform_doc',
    verificationStatus: 'verified_search',
    lastVerifiedDate: '2026-12-27',
    reliabilityNotes:
      'Official API documentation describing FX/equity endpoints, free-tier request quotas, delayed/EOD cadence limits, and split/dividend adjusted conventions.',
    usagePolicyNote: 'Operational data-source documentation matching MEVO server market-data adapters.',
  },
  {
    id: 'src_bis_fx_conventions',
    title: 'Bank for International Settlements (BIS) — Global Foreign Exchange Market Conventions & OTC Liquidity',
    publisherOrAuthor: 'Bank for International Settlements (BIS)',
    sourceUrl: 'https://www.bis.org/statistics/rpfx22.htm',
    domainIds: ['multi_timeframe', 'volume_order_flow'],
    category: 'industry_body',
    verificationStatus: 'verified_search',
    lastVerifiedDate: '2026-12-27',
    reliabilityNotes:
      'Primary international reference documenting decentralized OTC spot FX structure, London/NY fixing sessions, and why consolidated global spot FX volume does not exist.',
    usagePolicyNote: 'Original summary explaining why Forex tick volume differs from exchange order flow.',
  },
  {
    id: 'src_nyse_hours_calendars',
    title: 'NYSE Market Hours, Holidays & Equity Corporate Action Settlement Conventions',
    publisherOrAuthor: 'New York Stock Exchange (ICE)',
    sourceUrl: 'https://www.nyse.com/markets/hours-calendars',
    domainIds: ['multi_timeframe', 'technical_analysis'],
    category: 'exchange_spec',
    verificationStatus: 'verified_search',
    lastVerifiedDate: '2026-12-27',
    reliabilityNotes:
      'Official exchange trading calendar defining Regular Trading Hours (09:30–16:00 ET), early closes, holidays, and overnight closing-auction gap mechanics.',
    usagePolicyNote: 'Authoritative exchange schedule reference paired with DST-safe session overlays.',
  },
];

export const KNOWLEDGE_SOURCE_MAP: Record<string, KnowledgeSource> = Object.fromEntries(
  KNOWLEDGE_SOURCES.map((s) => [s.id, s])
);
