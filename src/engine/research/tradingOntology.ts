export interface OntologyConcept {
  id: string;
  canonicalName: string;
  category:
    | 'liquidity_structure'
    | 'candle_pattern'
    | 'chart_pattern'
    | 'indicator_condition'
    | 'volatility_regime'
    | 'strategy_family'
    | 'risk_execution'
    | 'order_flow';
  aliases: string[];
  conversationalPhrases: string[];
  abbreviations: string[];
  relatedKnowledgeIds: string[];
  summary: string;
}

export interface StrategyFamilySpec {
  id: string;
  name: string;
  coreIdea: string;
  typicalRules: string[];
  keyAssumptions: string[];
  dataRequirements: string[];
  knownLimitations: string[];
  failureModes: string[];
  relatedKnowledgeId: string;
}

export const TRADING_ONTOLOGY: OntologyConcept[] = [
  {
    id: 'bsl_sweep',
    canonicalName: 'Buy-Side Liquidity Sweep (BSL / Stop Run Above Swing High)',
    category: 'liquidity_structure',
    aliases: ['bsl swept', 'buy side liquidity sweep', 'stop run high', 'high raided', 'liquidity grab above high'],
    conversationalPhrases: [
      'price took the previous high',
      'took out the high',
      'swept the highs',
      'raided prior swing high',
      'stopped out shorts above resistance',
    ],
    abbreviations: ['BSL', 'EQH'],
    relatedKnowledgeIds: ['struct-liquidity-sweep-inducement', 'struct-bos-choch-mss'],
    summary: 'Wick or brief trade above a prior swing high or equal highs where resting buy-stops sit, followed by rejection back below the level.',
  },
  {
    id: 'ssl_sweep',
    canonicalName: 'Sell-Side Liquidity Sweep (SSL / Spring Below Swing Low)',
    category: 'liquidity_structure',
    aliases: ['ssl swept', 'sell side liquidity sweep', 'spring', 'low raided', 'stop hunt low'],
    conversationalPhrases: [
      'price took the previous low',
      'took out the low',
      'swept the lows',
      'flushed support and reclaimed',
      'liquidity was swept below support',
    ],
    abbreviations: ['SSL', 'EQL'],
    relatedKnowledgeIds: ['struct-liquidity-sweep-inducement', 'struct-wyckoff-accumulation'],
    summary: 'Sweep below prior swing low or equal lows triggering resting sell-stops, followed by reclaim inside the prior range.',
  },
  {
    id: 'market_structure_shift',
    canonicalName: 'Market Structure Shift / Change of Character (MSS / CHoCH)',
    category: 'liquidity_structure',
    aliases: ['bos', 'choch', 'mss', 'structure shift', 'change of character', 'break of structure'],
    conversationalPhrases: [
      'price broke market structure',
      'trend structure flipped',
      'broke the last lower high',
      'lost the protected higher low',
      'confirmed reversal in structure',
    ],
    abbreviations: ['BOS', 'CHoCH', 'MSS', 'HH', 'HL', 'LH', 'LL'],
    relatedKnowledgeIds: ['struct-bos-choch-mss', 'struct-swing-points-fractals'],
    summary: 'Causal break of a confirmed protected structural swing signifying trend continuation (BOS) or directional reversal (CHoCH/MSS).',
  },
  {
    id: 'fair_value_gap',
    canonicalName: 'Fair Value Gap / 3-Candle Imbalance (FVG / BISI / SIBI)',
    category: 'liquidity_structure',
    aliases: ['fair value gap', 'imbalance', 'liquidity void', 'inefficiency', 'bisi', 'sibi'],
    conversationalPhrases: [
      'left an imbalance behind',
      'three candle gap',
      'price moved too fast leaving a gap',
      'unfilled inefficiency zone',
    ],
    abbreviations: ['FVG', 'VI', 'BPR'],
    relatedKnowledgeIds: ['struct-fvg-order-blocks'],
    summary: 'Three-candle non-overlapping wick gap between bar[i-2] and bar[i] indicating rapid directional displacement.',
  },
  {
    id: 'order_block_mitigation',
    canonicalName: 'Order Block, Breaker Block & Mitigation Zone',
    category: 'liquidity_structure',
    aliases: ['order block', 'breaker block', 'mitigation block', 'supply zone', 'demand zone'],
    conversationalPhrases: [
      'last down candle before the rally',
      'last up candle before the drop',
      'failed support flipped to resistance',
      'institutional origin zone',
    ],
    abbreviations: ['OB', 'BB', 'MB', 'SD'],
    relatedKnowledgeIds: ['struct-fvg-order-blocks', 'struct-supply-demand-ote'],
    summary: 'Opposing candle prior to impulsive displacement/BOS (Order Block) or failed OB flipped in polarity after decisive close break (Breaker).',
  },
  {
    id: 'volatility_squeeze',
    canonicalName: 'Volatility Compression / Bollinger-Keltner Squeeze',
    category: 'volatility_regime',
    aliases: ['squeeze', 'compression', 'contraction', 'narrow range', 'volatility contraction'],
    conversationalPhrases: [
      'volatility is tightening',
      'bands are pinching together',
      'price is coiling tightly',
      'range is getting smaller',
      'atr compressed',
    ],
    abbreviations: ['BBW', 'TTMS', 'NR4', 'NR7'],
    relatedKnowledgeIds: ['ind-bb-kc-squeeze', 'ind-bollinger-bands'],
    summary: 'Contraction in realized volatility (Bollinger bandwidth compression or inside Keltner channels) often preceding directional expansion.',
  },
  {
    id: 'momentum_deceleration',
    canonicalName: 'Momentum Deceleration / RSI Divergence at Extreme',
    category: 'indicator_condition',
    aliases: ['bearish divergence', 'bullish divergence', 'walking the band', 'momentum exhaustion', 'decelerating rsi'],
    conversationalPhrases: [
      'momentum is slowing while price is pushing',
      'price above upper bollinger with falling rsi',
      'higher price high lower rsi high',
      'rsi is rolling over while close stretches band',
    ],
    abbreviations: ['RSI', 'DIV', 'ROC'],
    relatedKnowledgeIds: ['comp-bb-upper-declining-rsi', 'ind-rsi-wilder'],
    summary: 'Divergence between stretched price (e.g., above Upper Bollinger Band) and decelerating Wilder RSI momentum.',
  },
  {
    id: 'order_flow_delta',
    canonicalName: 'Aggressor Order Flow, Taker Delta & Volume Profile',
    category: 'order_flow',
    aliases: ['cvd', 'bar delta', 'taker buy', 'absorption', 'poc', 'value area', 'footprint'],
    conversationalPhrases: [
      'aggressive buying into resting supply',
      'high volume with no price progress',
      'high volume node',
      'point of control',
    ],
    abbreviations: ['CVD', 'POC', 'VAH', 'VAL', 'HVN', 'LVN', 'TPO', 'IB'],
    relatedKnowledgeIds: ['vol-cvd-bar-delta', 'vol-volume-profile-poc', 'vol-absorption-exhaustion'],
    summary: 'Distinguishes exchange-verified taker buy/sell aggression (aggTrades/klines) and Auction Market Theory price/volume acceptance zones.',
  },
  {
    id: 'risk_execution_metrics',
    canonicalName: 'Risk, Expectancy & Excursion Evaluation (MFE / MAE / R:R)',
    category: 'risk_execution',
    aliases: ['stop loss', 'take profit', 'break even', 'risk reward', 'mfe', 'mae', 'expectancy'],
    conversationalPhrases: [
      'how far price went in favor',
      'worst drawdown during the trade',
      'risk per trade',
      'out of sample performance',
    ],
    abbreviations: ['SL', 'TP', 'BE', 'RR', 'R:R', 'MFE', 'MAE', 'OOS', 'IS', 'WF'],
    relatedKnowledgeIds: ['strat-walk-forward-oos', 'strat-overfitting-p-hacking'],
    summary: 'Quantitative trade evaluation tracking Maximum Favorable/Adverse Excursion, R-multiple expectancy, transaction friction, and out-of-sample degradation.',
  },
];

export const STRATEGY_FAMILIES: StrategyFamilySpec[] = [
  {
    id: 'trend_following',
    name: 'Trend Following',
    coreIdea: 'Captures sustained directional moves by aligning entries with higher highs/lows, moving average crossovers, or Supertrend flips and trailing stops.',
    typicalRules: ['EMA(20) crosses above EMA(50)', 'Close > Supertrend(10,3)', 'ADX(14) > 22 regime filter', 'ATR trailing stop'],
    keyAssumptions: ['Return distributions exhibit fat tails and serial persistence during macro/momentum cycles.'],
    dataRequirements: ['Multi-month/year closed OHLCV bars across active & quiet regimes', 'Realistic slippage & funding rates for longer holds'],
    knownLimitations: ['Low win rate (typically 30–45%) with frequent small whipsaw losses during sideways ranges.'],
    failureModes: ['Mean-reverting chop ranges cause consecutive small stop-outs ("death by a thousand cuts").'],
    relatedKnowledgeId: 'strat-trend-following-mechanics',
  },
  {
    id: 'mean_reversion',
    name: 'Mean Reversion',
    coreIdea: 'Fades short-term statistical overextensions away from fair value (Bollinger Bands, VWAP bands, extreme RSI) expecting snapback toward equilibrium.',
    typicalRules: ['Close < BB Lower(20,2) and RSI(14) < 30', 'Exit on return to BB Mid / VWAP or fixed ATR stop'],
    keyAssumptions: ['Short-horizon price excursions in balanced regimes overshoot liquidity and revert toward moving mean.'],
    dataRequirements: ['Accurate intraday/swing spread & maker/taker fee assumptions', 'Strict hard stop-loss enforcement'],
    knownLimitations: ['Vulnerable to sudden regime transition into runaway trend breakout ("catching a falling knife").'],
    failureModes: ['Averaging down or running uncapped risk during structural trend breakouts causes catastrophic left-tail drawdown.'],
    relatedKnowledgeId: 'strat-mean-reversion-mechanics',
  },
  {
    id: 'breakout',
    name: 'Breakout & Compression Expansion',
    coreIdea: 'Enters when price breaks decisively out of multi-bar Donchian bounds, volatility squeezes, or horizontal triangles/ranges with participation confirmation.',
    typicalRules: ['Close > Highest(High, 20)[1]', 'Volume > 1.3x 20-bar average or Squeeze release', 'Stop below consolidation midpoint or 2*ATR'],
    keyAssumptions: ['Volatility clusters: compressed ranges release stored directional energy upon boundary breach.'],
    dataRequirements: ['Realistic gap/slippage execution modeling on breakout candles', 'Clean un-interpolated historical bars'],
    knownLimitations: ['Elevated false-breakout (liquidity sweep) rate in choppy crypto/FX sessions.'],
    failureModes: ['Chasing illiquid wick spikes at thin session boundaries without close confirmation.'],
    relatedKnowledgeId: 'strat-breakout-volatility-expansion',
  },
  {
    id: 'momentum',
    name: 'Momentum & Impulse Continuation',
    coreIdea: 'Selects bursts of directional rate-of-change and buys shallow pullbacks or continuation flags in alignment with dominant impulse.',
    typicalRules: ['ROC(10) > threshold and RSI(14) between 50–70', 'Bull flag/EMA(20) pullback reclaim', 'Partial take-profit + trailing stop'],
    keyAssumptions: ['Short-to-medium-term trend inertia continues after shallow profit-taking dips.'],
    dataRequirements: ['Verified multi-bar OHLCV & volume ratios', 'Execution lag sensitivity testing'],
    knownLimitations: ['Reversals at climax exhaustion bars erode gains rapidly if stops are too wide.'],
    failureModes: ['Entering final climax candle after multi-ATR extension just as divergence forms.'],
    relatedKnowledgeId: 'strat-momentum-continuation',
  },
  {
    id: 'range_trading',
    name: 'Range & Auction Balance Trading',
    coreIdea: 'Fades range extremes (Range High / VAH vs Range Low / VAL) strictly when trend strength ADX is low and boundaries hold.',
    typicalRules: ['ADX(14) < 20', 'Long near Support/VAL after lower-wick rejection; target Range Mid/POC'],
    keyAssumptions: ['Bracketed balance persists until external catalyst breaks the auction box.'],
    dataRequirements: ['High-precision range boundary identification & hard breakout invalidation stop'],
    knownLimitations: ['Fails immediately once compression transitions to trending expansion.'],
    failureModes: ['Refusing to take hard stop-loss outside range box during range-to-trend transition.'],
    relatedKnowledgeId: 'strat-range-volatility-regime',
  },
  {
    id: 'volatility_regime',
    name: 'Volatility Expansion / Compression Regime Strategy',
    coreIdea: 'Adapts signal type or sizing directly to compression ratio (`ATR_short / ATR_long`) and Bollinger Bandwidth percentile.',
    typicalRules: ['Enable breakout entries only when compressionRatio < 0.75 prior to break', 'Scale risk down during extreme vol spikes'],
    keyAssumptions: ['Volatility is far more persistent and forecastable than raw price direction.'],
    dataRequirements: ['Uninterrupted bar spacing so True Range and ATR are undistorted'],
    knownLimitations: ['Compression gives timing/energy context, not guaranteed breakout direction.'],
    failureModes: ['Entering prematurely inside compression before directional close leaves stops exposed to bidirectional whipsaw.'],
    relatedKnowledgeId: 'strat-range-volatility-regime',
  },
  {
    id: 'structure_based',
    name: 'Market Structure & Liquidity Sweep Strategy',
    coreIdea: 'Combines causal BOS/CHoCH structure shifts with liquidity sweeps (BSL/SSL), FVG/Order Block mitigation, and protected swing invalidation.',
    typicalRules: ['Sweep below SSL/EQL followed by bullish CHoCH/MSS', 'Entry on FVG/OB retrace inside discount (<50%)', 'Stop beyond swept swing'],
    keyAssumptions: ['Stop clusters above equal highs / below equal lows induce liquidity before genuine institutional re-pricing.'],
    dataRequirements: ['Strict non-repainting pivot lag (`i + radius`) so structure is never artificially back-fitted'],
    knownLimitations: ['Discretionary variants suffer inconsistent labeling unless break vs sweep rules are fixed cleanly.'],
    failureModes: ['Using unconfirmed/repainting pivots creates illusion of near-perfect past entries.'],
    relatedKnowledgeId: 'struct-liquidity-sweep-inducement',
  },
  {
    id: 'indicator_combination',
    name: 'Multi-Indicator Confluence & Divergence System',
    coreIdea: 'Combines uncorrelated signal families (e.g., Trend filter + Volatility envelope + Momentum oscillator) to reduce standalone false positives.',
    typicalRules: ['Trend: Close > EMA(50)', 'Setup: Close > BB Upper or pullback to EMA(20)', 'Trigger: RSI / MACD histogram inflection'],
    keyAssumptions: ['Orthogonal filters suppress random noise more than they suppress genuine signal expectancy.'],
    dataRequirements: ['Multi-parameter sensitivity checks and walk-forward validation to avoid curve-fitting'],
    knownLimitations: ['Adding too many indicators causes severe sample-size starvation and fragile overfit thresholds.'],
    failureModes: ['Post-hoc stacking of 5+ tuned thresholds onto a small sample ("p-hacking").'],
    relatedKnowledgeId: 'strat-overfitting-p-hacking',
  },
  {
    id: 'multi_timeframe',
    name: 'Multi-Timeframe (MTF) Alignment Strategy',
    coreIdea: 'Takes directional bias from closed Higher-Timeframe (HTF) bars and executes timing triggers on Lower-Timeframe (LTF) structure/indicators.',
    typicalRules: ['HTF (4h/1d) EMA(20) > EMA(50) strictly on closed HTF bar', 'LTF (15m/1h) BOS or RSI pullback long'],
    keyAssumptions: ['HTF trend regimes anchor LTF swings and reduce counter-trend noise.'],
    dataRequirements: ['Strict HTF bar-close alignment (`openTime + htfDuration <= ltfBar.closeTime`) to guarantee zero future leak'],
    knownLimitations: ['LTF signals can fire after HTF move is already partially exhausted.'],
    failureModes: ['Forward-peeking unclosed HTF high/low/close into earlier LTF bars invalidates backtests completely.'],
    relatedKnowledgeId: 'mtf-top-down-workflow',
  },
  {
    id: 'session_time',
    name: 'Session & Opening-Range Strategy',
    coreIdea: 'Targets predictable liquidity inflection windows around Tokyo, London, New York opens, and LDN/NY overlap using DST-aware IANA timestamps.',
    typicalRules: ['Allow signals only during London/NY or overlap sessions', 'Trade Opening Range / Initial Balance breakout with stop inside IB'],
    keyAssumptions: ['Institutional auction participation concentrates around regional equity/bond/FX opens.'],
    dataRequirements: ['DST-aware timezone conversion (`America/New_York`, `Europe/London`, `Asia/Tokyo`), intraday <= 1h bars'],
    knownLimitations: ['Static UTC-offset logic drifts by 1 hour across spring/fall DST transitions.'],
    failureModes: ['Trading illiquid off-hours breakouts without adjusting spread/slippage budgets.'],
    relatedKnowledgeId: 'mtf-session-time-of-day',
  },
  {
    id: 'quantitative_statistical',
    name: 'Quantitative & Statistical Model Strategy',
    coreIdea: 'Trades objective statistical anomalies (return z-scores, Bayesian posterior updates, volatility-scaled position sizing, out-of-sample calibrated signals).',
    typicalRules: ['Z-score extremes |z| >= 2.0 conditioned on stable vol regime', 'Walk-forward parameter calibration + Monte Carlo tail-risk budget'],
    keyAssumptions: ['Weak statistical edges exist conditionally, never permanently, and require transaction-cost survival checks.'],
    dataRequirements: ['Large sample size, strict chronological Train/Val/OOS splits, fee/slippage/funding accounting'],
    knownLimitations: ['Non-stationarity causes parameter drift when market microstructure or macro regimes shift.'],
    failureModes: ['Ignoring t-stat / multiple-hypothesis drag and overfitting noisy in-sample spikes.'],
    relatedKnowledgeId: 'strat-walk-forward-oos',
  },
];

export interface OntologyResolution {
  matchedConcepts: OntologyConcept[];
  matchedStrategyFamilies: StrategyFamilySpec[];
  expandedKeywords: string[];
  linkedKnowledgeEntryIds: string[];
}

/**
 * Resolves conversational trading phrasing, abbreviations, and methodology queries
 * into canonical concepts, ontology matches, expanded retrieval keywords, and Knowledge Centre IDs.
 */
export function resolveTradingOntologyQuery(query: string): OntologyResolution {
  const q = query.toLowerCase().trim();
  const matchedConcepts: OntologyConcept[] = [];
  const expanded = new Set<string>();
  const linkedIds = new Set<string>();

  for (const c of TRADING_ONTOLOGY) {
    let hit = false;
    for (const phrase of c.conversationalPhrases) {
      if (q.includes(phrase.toLowerCase())) {
        hit = true;
        break;
      }
    }
    if (!hit) {
      for (const alias of c.aliases) {
        if (q.includes(alias.toLowerCase())) {
          hit = true;
          break;
        }
      }
    }
    if (!hit) {
      for (const abbr of c.abbreviations) {
        const re = new RegExp(`\\b${abbr.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
        if (re.test(q)) {
          hit = true;
          break;
        }
      }
    }
    if (hit) {
      matchedConcepts.push(c);
      for (const a of c.aliases) expanded.add(a);
      for (const ab of c.abbreviations) expanded.add(ab.toLowerCase());
      for (const kid of c.relatedKnowledgeIds) linkedIds.add(kid);
    }
  }

  const matchedStrategyFamilies: StrategyFamilySpec[] = [];
  for (const fam of STRATEGY_FAMILIES) {
    const idTokens = fam.id.replace(/_/g, ' ');
    if (q.includes(fam.name.toLowerCase()) || q.includes(idTokens)) {
      matchedStrategyFamilies.push(fam);
      linkedIds.add(fam.relatedKnowledgeId);
      expanded.add(idTokens);
    }
  }

  return {
    matchedConcepts,
    matchedStrategyFamilies,
    expandedKeywords: [...expanded],
    linkedKnowledgeEntryIds: [...linkedIds],
  };
}
