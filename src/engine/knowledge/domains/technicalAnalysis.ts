import type { KnowledgeEntry } from '../types.ts';

export const TECHNICAL_ANALYSIS_ENTRIES: KnowledgeEntry[] = [
  {
    id: 'ta-dow-theory-regimes',
    domain: 'technical_analysis',
    specialistRoles: ['technical_analysis_specialist', 'market_structure_specialist'],
    title: 'Dow Theory Principles & Market Trend Regimes',
    summary:
      'Price discounts observable public information, moves in primary/secondary/minor trends, requires confirmation across participation and volume, and persists until definitive structural reversal.',
    conceptExplanation:
      'Classical Dow Theory partitions trend structure into primary directional waves, secondary counter-trend corrections, and short-term minor noise. An uptrend is structurally defined by advancing swing highs and higher swing lows; a downtrend by lower swing lows and lower swing highs; and a range by overlapping equilibrium without directional expansion. Trend continuation carries higher base expectancy than picking reversals prematurely, though late-stage trends exhibit rising exhaustion and squeeze/distribution risk.',
    aliases: ['dow theory', 'trend regime', 'primary trend', 'market phases', 'trending vs ranging'],
    keywords: ['dow theory', 'trend', 'uptrend', 'downtrend', 'range', 'accumulation', 'distribution', 'regime', 'confirmation'],
    mevoImplementationNotes:
      'MEVO evaluates trend strength empirically using ADX (`adx`), causal fractal swings (`structure`), moving-average slope (`ema`, `kama`), and compression ratios in `analyzeMarketStructure`.',
    competingConventions:
      'Classical Dow Theory requires closing confirmation and volume participation across correlated averages; modern single-asset crypto execution adapts confirmation to multi-timeframe swing structure and spot/perp volume.',
    commonMisinterpretations: [
      'Equating a single sharp counter-trend candle with a primary trend reversal.',
      'Applying trend-following oscillators or moving-average crossovers inside low-ADX choppy ranges where whipsaw dominates.',
    ],
    limitations: [
      'Dow Theory definitions are inherently lagging because structural swings confirm after turning points pass.',
      'Does not forecast exact turning dates or external macro catalysts.',
    ],
    relatedEntryIds: ['ms-causal-swings-hh-hl', 'ta-horizon-alignment', 'ind-adx-dmi'],
    relatedIndicatorIds: ['adx', 'ema', 'structure'],
    sourceIds: ['src_cmt_bok', 'src_cme_education', 'src_investopedia_ta'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'ta-support-resistance-polarity',
    domain: 'technical_analysis',
    specialistRoles: ['technical_analysis_specialist', 'price_action_specialist'],
    title: 'Support, Resistance & Role Reversal (Polarity)',
    summary:
      'Support and resistance are liquidity zones—not exact single-tick lines—created by prior reaction memory, clustered stop orders, and volume nodes that often flip roles after confirmed breaks.',
    conceptExplanation:
      'Horizontal support marks price regions where demand historically absorbed selling pressure; resistance marks regions where supply overwhelmed buying pressure. The Polarity Principle observes that once a well-tested support floor closes decisively below, trapped longs seeking breakeven exits and breakout sellers frequently convert former support into overhead resistance—and vice versa for broken ceilings. Repeated tests gradually exhaust resting limit orders rather than making a barrier infinitely stronger.',
    aliases: ['support and resistance', 's/r', 'polarity flip', 'role reversal', 's/r flip', 'key levels'],
    keywords: ['support', 'resistance', 'polarity', 'retest', 'flip', 'zone', 'liquidity', 'breakeven'],
    mevoImplementationNotes:
      'MEVO supports static `hline`/`ray`/`rect` zones, block-aligned `pivots` (PP/R1/S1), and `calcVolumeProfile` High/Low Volume Nodes (HVN/LVN) for volume-verified S/R.',
    competingConventions:
      'Retail textbook views sometimes treat the 4th or 5th bounce as "stronger"; auction/order-flow practitioners treat each touch as consuming resting passive liquidity, increasing odds of an eventual break.',
    commonMisinterpretations: [
      'Expecting bounce precision to the exact pip/cent instead of accounting for wick sweeps around a zone.',
      'Ignoring whether price closed outside the level or merely wicked through it.',
    ],
    limitations: [
      'Subjective level selection introduces hindsight bias when zones are drawn only after reactions succeed.',
      'Low-liquidity off-hours wicks can distort naive horizontal boundaries.',
    ],
    relatedEntryIds: ['pa-breakouts-vs-fakeouts', 'draw-lines-channels-geometry', 'vof-volume-profile-poc-va'],
    relatedIndicatorIds: ['pivots'],
    relatedDrawingTools: ['hline', 'ray', 'rect'],
    sourceIds: ['src_cmt_bok', 'src_cme_education', 'src_investopedia_ta'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'ta-divergences-regular-hidden',
    domain: 'technical_analysis',
    specialistRoles: ['technical_analysis_specialist', 'indicator_intelligence_specialist'],
    title: 'Momentum Divergences: Regular vs Hidden Mechanics',
    summary:
      'Regular divergence warns of trend momentum deceleration (potential exhaustion/reversal), whereas hidden divergence signals continuation momentum resetting inside an intact higher-timeframe trend.',
    conceptExplanation:
      'Regular bearish divergence occurs when price prints a higher high while an oscillator (RSI, MACD) prints a lower high—showing upside rate-of-change has slowed even though nominal price advanced. Regular bullish divergence occurs when price makes a lower low while momentum prints a higher low. Conversely, Hidden Bullish Divergence occurs in an uptrend when price forms a higher low while the oscillator drops to a lower low (momentum reset without breaking structure).',
    aliases: ['rsi divergence', 'bullish divergence', 'bearish divergence', 'hidden divergence', 'momentum divergence'],
    keywords: ['divergence', 'regular', 'hidden', 'rsi', 'macd', 'momentum', 'exhaustion', 'continuation', 'higher high', 'lower high'],
    mevoImplementationNotes:
      'Evaluate divergence using closed bars in MEVO `rsi` (`calcRSI`) and `macd` (`calcMACD`) paired with causal `structure` pivots so an unclosed forming candle does not produce phantom oscillator slopes.',
    competingConventions:
      'Peak-to-peak oscillator comparison can differ slightly when using candle closes vs intrabar wicks; standard RSI uses closes while swing highs/lows use bar highs/lows.',
    commonMisinterpretations: [
      'Shorting blindly solely because of a regular bearish RSI divergence in a strong uptrend without a structural break or confirmation.',
      'Reading "RSI declining while price makes higher highs" as an automatic sell guarantee rather than deceleration.',
    ],
    limitations: [
      'In runaway parabolic trends or macro squeezes, price can print multiple consecutive bearish divergences before any meaningful pullback occurs.',
      'Bounded oscillators (`rsi`, `stoch`) naturally compress near extremes, creating apparent divergence simply from mathematical saturation.',
    ],
    relatedEntryIds: ['ta-bb-upper-rsi-declining', 'ind-rsi-wilder', 'ind-macd-crossover'],
    relatedIndicatorIds: ['rsi', 'macd', 'stoch'],
    sourceIds: ['src_wilder_1978', 'src_cmt_bok', 'src_investopedia_ta'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'ta-bb-upper-rsi-declining',
    domain: 'technical_analysis',
    specialistRoles: ['technical_analysis_specialist', 'indicator_intelligence_specialist'],
    title: 'Price Riding Upper Bollinger Band While RSI Declines',
    summary:
      'Moving along or above the upper Bollinger Band with falling RSI reflects expanding price relative to its 20-bar mean/variance paired with slowing bar-to-bar close gains (momentum deceleration, not an automatic reversal).',
    conceptExplanation:
      'Bollinger Bands (`SMA(20) ± 2·σ_pop`) measure price dispersion relative to its recent 20-bar window: if a massive impulse candle falls out of the trailing 20-bar lookback or the band expands outward slowly, smaller incremental positive closes can still keep price hugging or walking above the upper band. Meanwhile, Wilder RSI (`AvgGain / (AvgGain + AvgLoss)`) tracks the ratio of average upward close changes to downward close changes over 14 bars. If early explosive +3% candles age inside Wilder RMA smoothing and newer candles gain only +0.3% or mix in small red pullbacks, RSI declines even while price keeps grinding higher near/above the upper band.',
    aliases: [
      'price above upper bollinger band rsi declining',
      'walking the band rsi divergence',
      'bollinger band expansion momentum fading',
      'upper bb declining rsi',
    ],
    keywords: ['bollinger', 'upper band', 'rsi', 'declining', 'walking the band', 'deceleration', 'dispersion', 'squeeze', 'overbought'],
    formula: 'BB_up = SMA(20) + 2·σ_pop(20); RSI = 100 - 100 / (1 + RMA(Δ+ ,14)/RMA(Δ-, 14))',
    mevoImplementationNotes:
      'MEVO `calcBB` uses population standard deviation (`N`, not `N-1`) over closes (default 20), and `calcRSI` uses Wilder RMA (default 14). Check actual candle deltas and band width directly before concluding exhaustion.',
    competingConventions:
      'Bollinger himself stresses that upper-band tags ("walking the band") in strong trends are continuation strength rather than standalone short signals; mean-reversion traders only act when price loses upper-band traction AND breaks a micro support/structural swing.',
    commonMisinterpretations: [
      'Assuming "above Upper BB + RSI falling" guarantees an immediate top.',
      'Confusing RSI deceleration (smaller gains) with negative price trend (price can remain above upper band during slower ascent).',
    ],
    limitations: [
      'Without inspecting actual volume, higher-timeframe resistance, or a break in market structure (CHoCH/lower low), momentum deceleration alone only warns of reduced upside thrust.',
      '20-bar rolling drop-off effects can shift the upper band downward even on sideways price action.',
    ],
    relatedEntryIds: ['ind-bollinger-bands', 'ind-rsi-wilder', 'ta-divergences-regular-hidden'],
    relatedIndicatorIds: ['bb', 'rsi', 'kc'],
    sourceIds: ['src_bollinger_2001', 'src_wilder_1978', 'src_mevo_indicators', 'src_investopedia_ta'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'ta-false-signals-horizon-alignment',
    domain: 'technical_analysis',
    specialistRoles: ['technical_analysis_specialist', 'multi_timeframe_specialist'],
    title: 'False Signals, Indicator Noise & Horizon Alignment',
    summary:
      'Most failed technical signals stem from regime mismatch (mean-reversion signals in trends or trend signals in chop), single-indicator isolation, and timeframe horizon mismatch.',
    conceptExplanation:
      'No single indicator possesses structural edge across all volatility regimes. Oscillators stay pinned in overbought/oversold zones during impulsive breakouts; moving averages lag and whip during low-volatility ranges. Aligning signal type to regime (ADX/bandwidth check), requiring structural price confirmation, and matching execution timeframe to holding horizon sharply reduce unforced whipsaws.',
    aliases: ['false signals', 'whipsaw', 'signal filtering', 'timeframe mismatch', 'confirmation'],
    keywords: ['false signal', 'whipsaw', 'noise', 'regime', 'horizon', 'confirmation', 'overbought', 'oversold'],
    mevoImplementationNotes:
      'Pair directional overlays (`ema`, `supertrend`) with volatility/regime gauges (`adx`, `atr`, `bb`) and confirm entries against `structure` closed-bar swings.',
    competingConventions:
      'Discretionary traders weigh qualitative confluence; systematic researchers formalize filters in Quant Lab and test net of realistic friction out-of-sample.',
    commonMisinterpretations: [
      'Adding five correlated momentum oscillators (RSI + Stoch + CCI + MFI) and calling agreement "5x independent confirmation" (multicollinearity illusion).',
    ],
    limitations: [
      'Aggressive filtering trades fewer whipsaws for later entries and smaller capture on fast V-reversals.',
    ],
    relatedEntryIds: ['mtf-top-down-bias-trigger', 'strat-overfitting-p-hacking', 'ind-adx-dmi'],
    relatedIndicatorIds: ['adx', 'atr', 'rsi'],
    sourceIds: ['src_cmt_bok', 'src_cfa_curriculum'],
    lastUpdated: '2026-12-27',
  },
];
