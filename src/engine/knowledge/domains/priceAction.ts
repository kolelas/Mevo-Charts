import type { KnowledgeEntry } from '../types.ts';

export const PRICE_ACTION_ENTRIES: KnowledgeEntry[] = [
  {
    id: 'pa-candlestick-ohlc-limits',
    domain: 'price_action',
    specialistRoles: ['price_action_specialist', 'technical_analysis_specialist'],
    title: 'Candlestick OHLC Anatomy: What Candles Show vs Hide',
    summary:
      'An OHLC bar summarizes Open, High, Low, Close boundaries and wick/body balance—revealing net rejection or expansion, while hiding intra-bar execution sequence and order flow volume split.',
    conceptExplanation:
      'Wide directional bodies closing near the bar extreme (`high` for bulls, `low` for bears) reflect strong intrabar session control. Long upper or lower wicks ("rejection tails" / pin bars) indicate price probed an extreme and was pushed back before bar close, though an identical shooting-star/pin-bar shape can hide completely different intrabar paths (e.g., rally-then-dump vs dip-rally-dump). Small-body dojis/inside bars express temporary buyer-seller equilibrium.',
    aliases: ['candlestick', 'ohlc', 'pin bar', 'engulfing', 'inside bar', 'doji', 'wick rejection'],
    keywords: ['ohlc', 'candlestick', 'wick', 'body', 'rejection', 'engulfing', 'pin bar', 'inside bar', 'doji'],
    mevoImplementationNotes:
      'Pair visual candle inspection with MEVO `CalcHeikinAshi` (trend-smoothed representation) or lower-timeframe inspection / `Bar Delta` whenever verifying whether a long wick involved genuine aggressive rejection.',
    competingConventions:
      'Heikin Ashi modifies OHLC mathematically via prior averaged bars, masking exact live execution prices—never substitute Heikin Ashi prices for limit/stop placement without switching back to real candles.',
    commonMisinterpretations: [
      'Trading isolated pin bars or engulfing candles in mid-range chop detached from key support/resistance or HTF context.',
      'Assuming a candle’s Open-to-Close sequence is uniquely known from OHLC alone.',
    ],
    limitations: [
      'Standard OHLCV cannot distinguish passive limit absorption from aggressive stop execution without L1/L2 trade provenance.',
    ],
    relatedEntryIds: ['pa-context-and-sequences', 'vof-footprint-aggtrades', 'ta-support-resistance-polarity'],
    sourceIds: ['src_cmt_bok', 'src_investopedia_ta', 'src_cme_education'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'pa-classical-patterns-failure-rates',
    domain: 'price_action',
    specialistRoles: ['price_action_specialist', 'quantitative_research_specialist'],
    title: 'Classical Continuation & Reversal Patterns (Flags, Wedges, Triangles, H&S)',
    summary:
      'Classical patterns encode volatility contraction or failed trend extension (Flags, Triangles, Rising/Falling Wedges, Double Tops/Bottoms, Head & Shoulders) and carry material failure rates without volume/close confirmation.',
    conceptExplanation:
      'Continuation formations (Bull/Bear Flags, Pennants, Symmetrical/Ascending Triangles) represent temporary digestion of an impulsive leg where progressively tighter pullbacks signal absent counter-trend urgency. Reversal formations (Double Top/Bottom, Head & Shoulders, Rising/Falling Wedges) reflect decelerating thrust into opposing liquidity followed by a neckline/trendline break. In academic research (Lo, Mamaysky, Wang NBER w7613), conditional returns around automated kernel-smoothed H&S and Double Bottom structures vary heavily by market regime and asset.',
    aliases: ['chart patterns', 'head and shoulders', 'bull flag', 'wedge', 'triangle', 'double top', 'double bottom'],
    keywords: ['pattern', 'flag', 'pennant', 'triangle', 'wedge', 'head and shoulders', 'double top', 'double bottom', 'neckline'],
    mevoImplementationNotes:
      'MEVO implements dedicated geometry tools (`head_shoulders`, `triangle_pat`, `elliott_impulse`, `abcd`, `xabcd`) plus Nadaraya-Watson kernel regression (`calcGaussianKernelSmooth`) for non-subjective pattern extraction.',
    competingConventions:
      'Discretionary pattern annotators draw trendlines dynamically across wicks vs closes; algorithmic studies normalize smoothed kernel extrema to eliminate post-hoc boundary selection bias.',
    commonMisinterpretations: [
      'Calling a Double Top or Head & Shoulders "confirmed" before price closes decisively below its structural neckline.',
      'Relying on textbook "70%+ win-rate" claims without accounting for stops, transaction friction, or failed breakout traps.',
    ],
    limitations: [
      'High pattern failure rates occur during macro range-bound chop or low-liquidity sessions.',
    ],
    relatedEntryIds: ['quant-nber-w7613-kernel', 'pa-breakouts-vs-fakeouts', 'draw-advanced-patterns-waves'],
    relatedDrawingTools: ['head_shoulders', 'triangle_pat', 'abcd', 'xabcd'],
    sourceIds: ['src_nber_w7613', 'src_cmt_bok', 'src_investopedia_ta'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'pa-breakouts-vs-fakeouts',
    domain: 'price_action',
    specialistRoles: ['price_action_specialist', 'market_structure_specialist'],
    title: 'True Breakouts vs Failed Breakouts (Fakeouts & Traps)',
    summary:
      'Genuine breakouts exhibit strong range expansion, sustained close acceptance outside the boundary, and follow-through participation; failed breakouts probe outside and rapidly close back inside.',
    conceptExplanation:
      'A level breakout separates into acceptance vs rejection. Genuine breakouts typically expand from prior tight volatility compression, close near the breakout bar extreme above resistance (or below support), and defend the broken zone on any pullback (Polarity). Failed breakouts ("bull/bear traps") trigger resting breakout/stop orders briefly before immediate counter-pressure closes back inside the range—trapping late breakout chasers into covering fuel.',
    aliases: ['breakout', 'fakeout', 'failed breakout', 'bull trap', 'bear trap', 'acceptance'],
    keywords: ['breakout', 'fakeout', 'trap', 'acceptance', 'rejection', 'follow through', 'retest', 'volume'],
    mevoImplementationNotes:
      'Evaluate breakout validity using closed-bar close outside `dc` (`Donchian`) or drawn `rect`/`hline` boundary, paired with `atr` range expansion and `bardelta`/volume check where verified.',
    competingConventions:
      'Momentum breakout traders enter immediately on level breach (`Donchian`); conservative traders wait for bar close plus a successful polarity retest—trading lower entry frequency for fewer fakeouts.',
    commonMisinterpretations: [
      'Treating a thin intraday wick poke as an accepted breakout.',
    ],
    limitations: [
      'Waiting for retest confirmation frequently misses explosive trend-day breakaways that never retrace.',
    ],
    relatedEntryIds: ['ms-liquidity-sweeps-eqh-eql', 'ta-support-resistance-polarity', 'pa-compression-expansion'],
    relatedIndicatorIds: ['dc', 'atr', 'bardelta'],
    sourceIds: ['src_cmt_bok', 'src_cme_education', 'src_investopedia_ta'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'pa-compression-expansion',
    domain: 'price_action',
    specialistRoles: ['price_action_specialist', 'quantitative_research_specialist'],
    title: 'Volatility Cycles: Compression-to-Expansion Transitions',
    summary:
      'Financial volatility clusters asymmetrically: quiet, overlapping low-range compression regimes store resting order tension that resolves into rapid directional expansion (often signaled by low BB width or narrow ATR).',
    conceptExplanation:
      'Markets alternate non-linearly between tight balance (low ATR, inside bars, Bollinger inside Keltner squeeze) and impulsive discovery legs. Prolonged compression reduces realized volatility and tightens trader stops just outside range edges; once a catalyst or stop cascade triggers, expansion travels rapidly until balanced by opposing higher-timeframe liquidity.',
    aliases: ['volatility compression', 'expansion', 'squeeze', 'inside bar cluster', 'coiling'],
    keywords: ['compression', 'expansion', 'volatility cycle', 'squeeze', 'coiling', 'inside bar', 'atr', 'bandwidth'],
    mevoImplementationNotes:
      'Track volatility regimes visually via `bb` vs `kc`, normalized `atr / Close`, and the structural `compressionRatio` computed inside `analyzeMarketStructure`.',
    competingConventions:
      'Volatility compression indicates high odds of an expansion move in magnitude, NOT which direction price will break.',
    commonMisinterpretations: [
      'Guessing breakout direction before compression resolves, or over-leveraging inside slow pre-breakout chop.',
    ],
    limitations: [
      'A market can stay compressed longer than short-dated options or tight stops survive; false head-fake breaks frequently precede the real expansion leg.',
    ],
    relatedEntryIds: ['ind-bollinger-bands', 'ind-keltner-donchian-channels', 'ms-order-blocks-sd-zones'],
    relatedIndicatorIds: ['bb', 'kc', 'atr'],
    sourceIds: ['src_bollinger_2001', 'src_mevo_quant_strategy', 'src_cme_education'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'pa-context-and-sequences',
    domain: 'price_action',
    specialistRoles: ['price_action_specialist', 'multi_timeframe_specialist'],
    title: 'Multi-Bar Context & Impulse-Pullback Sequencing',
    summary:
      'Individual candles carry meaning only relative to preceding impulse legs, corrective overlap, trend maturity, and distance from structural equilibrium.',
    conceptExplanation:
      'Evaluating what is happening in price action requires comparing bar sequence mechanics: healthy trends advance in wide low-overlap impulse candles and retrace in smaller overlapping choppy candles ("weak pullback"). Conversely, deepening corrective overlap, lengthening wicks against the trend, and sharp counter-impulses warn of maturing momentum or transition into balance.',
    aliases: ['price action analysis', 'what do you see on price action', 'impulse vs correction', 'bar by bar context'],
    keywords: ['price action', 'context', 'impulse', 'pullback', 'overlap', 'sequence', 'momentum', 'trend maturity'],
    mevoImplementationNotes:
      'When asked to analyze live chart price action, MEVO AI inspects `inspect_chart_state` metrics (recent highs/lows, closed candles, swing structure, active indicators) and grounds explanations strictly in observed bar mechanics.',
    competingConventions:
      'Al Brooks bar-by-bar price action classifies every candle relative to prior 20 bars ("always in long/short"); SMC simplifies sequences into displacement + imbalance + liquidity draws.',
    commonMisinterpretations: [
      'Commenting on a single isolated bar without examining whether it sits inside a tight trading range or at the edge of an extended HTF swing.',
    ],
    limitations: [
      'Qualitative bar-by-bar reading requires discipline not to invent after-the-fact narratives that contradict objective swing counts.',
    ],
    relatedEntryIds: ['pa-candlestick-ohlc-limits', 'ms-causal-swings-hh-hl', 'mtf-top-down-bias-trigger'],
    relatedIndicatorIds: ['structure', 'atr'],
    sourceIds: ['src_cmt_bok', 'src_mevo_quant_strategy'],
    lastUpdated: '2026-12-27',
  },
];
