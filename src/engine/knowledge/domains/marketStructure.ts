import type { KnowledgeEntry } from '../types.ts';

export const MARKET_STRUCTURE_ENTRIES: KnowledgeEntry[] = [
  {
    id: 'ms-causal-swings-hh-hl',
    domain: 'market_structure',
    specialistRoles: ['market_structure_specialist', 'technical_analysis_specialist'],
    title: 'Causal Swing Highs / Lows (HH / HL / LH / LL) vs Naive Pivot Labeling',
    summary:
      'A swing point cannot be known causally at peak bar `i`; it confirms only after `R` closed right-hand bars fail to breach the peak and the opposing level remains intact.',
    conceptExplanation:
      'Swing structure classifies market sequences into Higher Highs (HH) and Higher Lows (HL) for bullish regimes, or Lower Highs (LH) and Lower Lows (LL) for bearish regimes. Causal fractal detection requires `L` left bars and `R` right closed bars to establish structural validity so backtests and live alerts never peek into future candles.',
    aliases: ['hh hl lh ll', 'swing high', 'swing low', 'fractal pivot', 'swing points'],
    keywords: ['swing', 'hh', 'hl', 'lh', 'll', 'causal', 'fractal', 'pivot', 'lookahead'],
    formula: 'SwingHigh(i) valid iff H[i] == max(H[i-L .. i+R]) confirmed at close of bar i+R',
    defaultParameters: 'MEVO structure period R=3 (requires 3 right closed bars)',
    mevoImplementationNotes:
      'Implemented in `analyzeMarketStructure` (`src/engine/indicators.ts`). Candidate pivots whose opposing candle edge is violated before right-side `R` closes are excluded to prevent premature phantom swings.',
    competingConventions:
      'Williams Fractals fix `L=R=2`; institutional swing charting often adjusts `R` between `2` (internal/micro) and `5–10` (external/major structure).',
    commonMisinterpretations: [
      'Evaluating live unconfirmed candle swings inside automated strategy tests (severe lookahead bias).',
    ],
    limitations: [
      'Causal right-side confirmation always lags the absolute price turn by `R` bars.',
    ],
    relatedEntryIds: ['ind-structure-smc-causal', 'ms-bos-choch-mss', 'draw-ai-swing-pair-anchoring'],
    relatedIndicatorIds: ['structure'],
    sourceIds: ['src_mevo_indicators', 'src_cmt_bok', 'src_cme_education'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'ms-bos-choch-mss',
    domain: 'market_structure',
    specialistRoles: ['market_structure_specialist', 'technical_analysis_specialist'],
    title: 'BOS vs CHoCH vs MSS — Reconciling SMC, Wyckoff & Classical Terms',
    summary:
      'Break of Structure (BOS) denotes trend continuation beyond an aligned swing; Change of Character (CHoCH) / Market Structure Shift (MSS) marks the first structural counter-trend break; Classical Dow & Wyckoff describe equivalent concepts as failure swings and Sign of Strength/Weakness.',
    conceptExplanation:
      'Despite differing vocabularies across schools, all structural frameworks track trend persistence vs structural transition. In an uptrend (`HH/HL`), closing above the prior protected swing high prints a bullish BOS (continuation). Closing decisively below the prior structural HL prints a bearish CHoCH (ICT often labels an aggressive impulsive break accompanied by displacement/FVG an MSS). Classical Dow Theory calls this trendline/pivot failure, while Wyckoff terms the initial supply surge a Change of Behavior (CHoB) or Sign of Weakness (SOW).',
    aliases: ['bos', 'choch', 'mss', 'break of structure', 'change of character', 'market structure shift', 'smc vs classical'],
    keywords: ['bos', 'choch', 'mss', 'smc', 'ict', 'wyckoff', 'dow theory', 'continuation', 'reversal', 'displacement'],
    mevoImplementationNotes:
      'MEVO `structure` labels close-confirmed continuation breaks `BOS` and counter-trend opposing swing breaks `CHoCH`, distinguishing internal noise via `period` fractal depth.',
    competingConventions:
      '1) SMC/ICT distinguishes BOS (with-trend) from CHoCH/MSS (counter-trend). 2) Classical CMT Dow Theory calls both "swing breakouts" / "failure swings". 3) Note: some older trading groups use "BOS" for BOTH continuation and reversal—always verify whether the break aligns with or opposes the prevailing regime!',
    commonMisinterpretations: [
      'Calling every minor 1-minute pullback high a major CHoCH while higher-timeframe order flow remains intact.',
      'Treating a wick poke past a swing (liquidity sweep) without candle close as a confirmed BOS.',
    ],
    limitations: [
      'Sub-structure vs external-structure boundaries depend on swing lookback `R`; CHoCH on internal swings often triggers premature counter-trend entries.',
    ],
    relatedEntryIds: ['ms-causal-swings-hh-hl', 'ms-liquidity-sweeps-eqh-eql', 'mtf-top-down-bias-trigger'],
    relatedIndicatorIds: ['structure'],
    sourceIds: ['src_mevo_indicators', 'src_cmt_bok', 'src_cme_education'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'ms-liquidity-sweeps-eqh-eql',
    domain: 'market_structure',
    specialistRoles: ['market_structure_specialist', 'price_action_specialist', 'volume_order_flow_specialist'],
    title: 'Liquidity Sweeps, Equal Highs/Lows (EQH/EQL) & Stop-Run Reclaims',
    summary:
      'Equal highs/lows cluster passive resting stop orders; a wick excursion beyond them that closes back inside signals stop-run liquidity absorption rather than genuine breakout acceptance.',
    conceptExplanation:
      'Because breakout traders place buy stops above prominent highs and long holders place protective sell stops below prominent lows (especially flat double/triple EQH/EQL shelves), institutional flow often probes just beyond those resting clusters to fill large positions against concentrated stop liquidity. When price fails to accept outside the swept level and snaps back inside the prior range with strong close displacement, the event behaves like a Wyckoff Spring (low sweep) or Upthrust (high sweep).',
    aliases: ['liquidity sweep', 'stop hunt', 'eqh', 'eql', 'equal highs', 'equal lows', 'wyckoff spring', 'upthrust'],
    keywords: ['liquidity', 'sweep', 'eqh', 'eql', 'stop run', 'spring', 'upthrust', 'reclaim', 'wick'],
    mevoImplementationNotes:
      'Verify sweeps objectively via OHLC close recovery inside prior swing + elevated `bardelta` / volume spike when taker provenance is available; remember MEVO does not synthesize hidden resting stop maps without L2/L3 exchange feeds.',
    competingConventions:
      'Wyckoff terms these "Springs" and "UTADs"; Classical TA calls them "Bear/Bull Traps" or "Failed Breakouts"; SMC calls them "Liquidity Sweeps / Turtle Soups".',
    commonMisinterpretations: [
      'Calling every genuine breakout a "sweep" prematurely before price actually fails and closes back inside.',
      'Assuming "stop hunts" require conspiracy when clustered resting stops naturally attract market-impact fills.',
    ],
    limitations: [
      'Retail L1/L2 feeds do not show hidden resting stop-order books directly—confirmation comes after reclaim rather than before the spike.',
    ],
    relatedEntryIds: ['pa-breakouts-vs-fakeouts', 'ms-bos-choch-mss', 'vof-dom-l2-binance-sync'],
    relatedIndicatorIds: ['structure', 'bardelta'],
    sourceIds: ['src_cme_education', 'src_cmt_bok', 'src_mevo_orderflow'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'ms-fvg-imbalances',
    domain: 'market_structure',
    specialistRoles: ['market_structure_specialist', 'price_action_specialist'],
    title: 'Fair Value Gaps (FVG) / Imbalances & Mitigation Mechanics',
    summary:
      'A 3-candle Fair Value Gap forms when candle 1 high and candle 3 low fail to overlap across an expansive middle candle (bullish FVG), leaving a one-sided auction void tracked until mitigated.',
    conceptExplanation:
      'During rapid directional repricing, candle 2 expands faster than two-sided limit liquidity can participate, leaving an unoverlapping zone between candle 1 and candle 3 (`C3.low > C1.high` for bullish; `C3.high < C1.low` for bearish). Auction Market Theory interprets such zones as thin single-print / low-volume price discovery voids that market participants frequently retest ("mitigate") to check two-way interest before resuming direction.',
    aliases: ['fvg', 'fair value gap', 'imbalance', 'single prints', 'mitigation'],
    keywords: ['fvg', 'fair value gap', 'imbalance', '3 bar', 'mitigation', 'single prints', 'displacement'],
    formula: 'Bull FVG: low[i] > high[i-2]; Bear FVG: high[i] < low[i-2]',
    mevoImplementationNotes:
      'MEVO `structure` extracts unmitigated 3-bar FVGs automatically, filters flat zero-range noise, and marks mitigation as subsequent bars re-enter/fill the zone.',
    competingConventions:
      'AMT Volume/TPO literature calls the equivalent region "Low Volume Nodes (LVN) / Single Prints"; SMC emphasizes Consequent Encroachment (50% FVG midpoint) as reaction trigger.',
    commonMisinterpretations: [
      'Blindly placing limit orders on every random 1-minute FVG regardless of trend alignment or whether it has already been mitigated.',
    ],
    limitations: [
      'In strong impulsive breakouts (breakaway gaps), FVGs can remain unmitigated for weeks or months.',
    ],
    relatedEntryIds: ['ind-structure-smc-causal', 'vof-tpo-amt-initial-balance', 'ms-order-blocks-sd-zones'],
    relatedIndicatorIds: ['structure'],
    sourceIds: ['src_mevo_indicators', 'src_cme_education'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'ms-order-blocks-sd-zones',
    domain: 'market_structure',
    specialistRoles: ['market_structure_specialist', 'price_action_specialist'],
    title: 'Order Blocks, Supply/Demand Zones & Compression Diagnostics',
    summary:
      'Order Blocks and Supply/Demand zones highlight the final opposing consolidation candle/base immediately before an impulsive structural break, conditioned by volatility compression ratio.',
    conceptExplanation:
      'When price pauses briefly and then launches into a high-displacement breakout breaking opposing structure (`BOS/CHoCH`), the base immediately preceding the impulse marks the last balance zone where institutional inventory cleared before expansion. Re-testing that zone (especially when unmitigated and aligned with FVG/HTF bias) often triggers secondary reaction. In `analyzeMarketStructure`, MEVO also quantifies compression ratio (`recent range / baseline range`) to spot coiled equilibrium prior to range breaks.',
    aliases: ['order block', 'supply and demand', 'ob', 'breaker block', 'compression ratio'],
    keywords: ['order block', 'supply', 'demand', 'base', 'impulse', 'compression', 'breaker', 'mitigation'],
    mevoImplementationNotes:
      'Draw explicit Supply/Demand or Order Block bands cleanly with MEVO `rect` (`Rectangle`) or `Anchored VP` (`anchvp`), and pair with `analyzeMarketStructure` compression metrics.',
    competingConventions:
      'Classic Supply/Demand highlights "Rally-Base-Rally" or "Drop-Base-Drop" zones; SMC defines the Order Block as the last opposing candle before displacement; failed OBs become "Breaker Blocks".',
    commonMisinterpretations: [
      'Expecting an already-mitigated Order Block touched multiple times to hold forever.',
      'Drawing Supply/Demand zones unrelated to an actual structural break or imbalance.',
    ],
    limitations: [
      'Subjective selection of exact candle wick vs body boundaries makes statistical backtesting sensitive unless rules are explicitly codified.',
    ],
    relatedEntryIds: ['ms-fvg-imbalances', 'ms-bos-choch-mss', 'pa-compression-expansion'],
    relatedDrawingTools: ['rect', 'anchvp'],
    sourceIds: ['src_mevo_quant_strategy', 'src_cme_education', 'src_cmt_bok'],
    lastUpdated: '2026-12-27',
  },
];
