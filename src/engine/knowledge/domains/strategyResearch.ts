import type { KnowledgeEntry } from '../types.ts';

export const STRATEGY_RESEARCH_ENTRIES: KnowledgeEntry[] = [
  {
    id: 'strat-causal-execution-next-open',
    domain: 'strategy_research',
    specialistRoles: ['strategy_research_specialist', 'quantitative_research_specialist'],
    title: 'Causal Strategy Execution: Next-Bar-Open Fills & Conservative Intrabar Priority',
    summary:
      'MEVO Quant Lab executes signals generated on closed bar `i` strictly at bar `i+1` Open (`next-bar-open`), applying conservative stop-first resolution when both Stop-Loss and Take-Profit lie within the same candle.',
    conceptExplanation:
      'Optimistic backtests frequently enter at bar `i` Close (impossible in real life once the bar already closed) or assume price touched Take-Profit before Stop-Loss inside the same OHLC candle. MEVO enforces causal signal lag (`entry = open[i+1]` with spread+slippage friction) and pessimistic intrabar tie-breaking: if a single candle touches both stop and target without verified sub-bar tick path, stop-loss triggers first so simulated expectancy never flatters fragile rules.',
    aliases: ['next bar open', 'causal execution', 'intrabar stop priority', 'backtest assumptions', 'quant lab execution'],
    keywords: ['next-bar-open', 'causal', 'execution', 'stop priority', 'pessimistic', 'quant lab', 'backtest'],
    mevoImplementationNotes:
      'Implemented in `runWalkForwardResearchBacktest` (`src/engine/quant/strategyResearch.ts`) and `src/engine/quant/lab/costsAndRisk.ts`.',
    competingConventions:
      'Tick-replay backtesters resolve exact L1 trade order when sub-minute history is loaded; bar-level research engines default conservatively to stop-first.',
    commonMisinterpretations: [
      'Believing a Strategy Tester curve entering at signal bar Close (`close[i]`) and hitting same-bar TP reflects live execution capability.',
    ],
    limitations: [
      'MEVO performs offline analytical research simulation only—it never connects to or submits orders to live exchange/broker accounts.',
    ],
    relatedEntryIds: ['strat-friction-costs-volume-cap', 'strat-walk-forward-oos', 'mtf-anti-lookahead-sync'],
    sourceIds: ['src_mevo_quant_strategy', 'src_lopez_prado_afml', 'src_tradingview_pine'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'strat-friction-costs-volume-cap',
    domain: 'strategy_research',
    specialistRoles: ['strategy_research_specialist', 'quantitative_research_specialist'],
    title: 'Realistic Execution Friction: Fees, Spread, ATR Slippage, Carry/Funding & Volume Caps',
    summary:
      'A credible backtest models bidirectional maker/taker fees, half-spread crossing, size-and-volatility-scaled slippage, perpetual funding/borrow carry, and bar-volume participation caps.',
    conceptExplanation:
      'High-frequency or tight-stop scalping edges commonly positive on gross mid-price returns evaporate completely under realistic transaction friction. Total leg execution cost compounds fixed exchange taker fee bps + effective bid-ask half-spread + dynamic impact slippage proportional to order size relative to bar liquidity and ATR volatility, plus multi-day holding carry/funding rate. Capping fills at a fraction of candle volume prevents unrealistic illiquid fill assumptions.',
    aliases: ['slippage', 'trading fees', 'transaction costs', 'funding rate', 'spread', 'volume participation cap'],
    keywords: ['fees', 'slippage', 'spread', 'funding', 'carry', 'friction', 'liquidity cap', 'gross vs net'],
    mevoImplementationNotes:
      'Implemented in `computeLegExecutionCost` (`src/engine/quant/lab/costsAndRisk.ts`): combines fee bps, spread bps, volatility-scaled slippage bps, funding carry across hold duration, and bar-volume participation bounds.',
    competingConventions:
      'Naive tutorials ignore fees or use static 0 bps assumptions; institutional Quant Lab baselines default to realistic conservative taker friction.',
    commonMisinterpretations: [
      'Comparing gross frictionless strategy Sharpe against real net-of-cost deployment.',
    ],
    limitations: [
      'Exchange fee tiers, VIP rebates, and thin weekend order-book depth still cause real fill variance vs static model parameters.',
    ],
    relatedEntryIds: ['strat-causal-execution-next-open', 'strat-walk-forward-oos'],
    sourceIds: ['src_mevo_quant_strategy', 'src_lopez_prado_afml', 'src_cfa_curriculum'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'strat-walk-forward-oos',
    domain: 'strategy_research',
    specialistRoles: ['strategy_research_specialist', 'statistics_hypothesis_specialist'],
    title: 'Chronological TimeSeriesSplit Walk-Forward & Out-of-Sample (OOS) Decay',
    summary:
      'Strategy validation must train/select parameters strictly on earlier chronological In-Sample (IS) folds with purge gaps before evaluating untouched forward Out-of-Sample (OOS) performance.',
    conceptExplanation:
      'Standard random k-fold cross-validation leaks neighboring serial price structure between training and test sets. Strict chronological `TimeSeriesSplit` walk-forward partitions history sequentially (IS -> purge gap -> OOS), measuring OOS/IS Sharpe decay. Genuine structural edges retain reasonable positive OOS behavior across multiple market regimes, whereas curve-fitted rules collapse sharply once exposed to unseen OOS candles.',
    aliases: ['walk forward', 'out of sample', 'oos', 'in sample', 'timeseriessplit', 'purge gap'],
    keywords: ['walk-forward', 'oos', 'in-sample', 'timeseriessplit', 'purge', 'decay', 'cross-validation', 'robustness'],
    mevoImplementationNotes:
      'Direct implementation in `runWalkForwardResearchBacktest` (`src/engine/quant/strategyResearch.ts`) tracking IS vs OOS net performance, drawdown, trade counts, and regime stability.',
    competingConventions:
      'Combinatorial Purged Cross-Validation (CPCV, López de Prado) adds multi-path distribution testing beyond single-path rolling walk-forward.',
    commonMisinterpretations: [
      'Iterating 50 times on the OOS split after peeking at results—turning OOS into an indirectly fitted second In-Sample set!',
    ],
    limitations: [
      'Even genuine walk-forward edges degrade if underlying macro volatility structure shifts fundamentally out-of-sample.',
    ],
    relatedEntryIds: ['strat-overfitting-p-hacking', 'strat-causal-execution-next-open'],
    sourceIds: ['src_lopez_prado_afml', 'src_mevo_quant_strategy', 'src_cfa_curriculum'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'strat-overfitting-p-hacking',
    domain: 'strategy_research',
    specialistRoles: ['statistics_hypothesis_specialist', 'strategy_research_specialist'],
    title: 'Overfitting, Data Snooping, Multiple-Testing Bias & Parameter Cliffs',
    summary:
      'Grid-searching hundreds of indicator periods until one isolated spike ("parameter cliff") turns profitable creates pure multiple-testing noise that fails live; robust strategies display smooth parameter plateaus.',
    conceptExplanation:
      'When a researcher sweeps RSI(5..30) × EMA(10..200) × Stop(0.5..5.0), testing thousands of combinations under random noise guarantees false discoveries by sheer chance (`p-hacking` / multiple-testing bias). Diagnostics separating real signal from noise include: 1) Smooth neighborhood plateau (`EMA=19, 20, 21` all behave similarly vs isolated sharp cliff at `EMA=17`), 2) Reasonable trade sample size (`N >= 30+` trades per regime), 3) Modest rule count / degrees of freedom, and 4) Deflated Sharpe / statistical adjustment for total trials inspected.',
    aliases: ['overfitting', 'curve fitting', 'data snooping', 'p-hacking', 'parameter cliff', 'parameter plateau'],
    keywords: ['overfitting', 'curve-fitting', 'p-hacking', 'data snooping', 'multiple testing', 'cliff', 'plateau', 'sample size'],
    mevoImplementationNotes:
      'Quant Lab surfaces parameter sensitivity, trade count sufficiency, and out-of-sample shrinkage warnings explicitly.',
    competingConventions:
      'White’s Reality Check & Hansen SPA test adjust significance for the universe of strategies searched.',
    commonMisinterpretations: [
      'Celebrating a `Sharpe 4.0` equity curve built from only `9` lucky trades with `6` optimized filter thresholds.',
    ],
    limitations: [
      'Low-frequency weekly/monthly strategies take years to accumulate `N >= 30` independent observations.',
    ],
    relatedEntryIds: ['quant-hypothesis-moments-fat-tails', 'strat-walk-forward-oos'],
    sourceIds: ['src_lopez_prado_afml', 'src_cfa_curriculum', 'src_nist_ai_rmf'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'strat-risk-sizing-drawdowns',
    domain: 'strategy_research',
    specialistRoles: ['strategy_research_specialist', 'quantitative_research_specialist'],
    title: 'Position Sizing, Risk-of-Ruin Math, Max Drawdown Limits & Research Boundaries',
    summary:
      'Risk per trade (`1R`), ATR/volatility-normalized position sizing, and strict drawdown circuit rules govern survival far more than win rate alone; Kelly full-fraction variance must be cut heavily (`1/4`–`1/2` Kelly) under uncertainty.',
    conceptExplanation:
      'Loss asymmetry dictates that a `-50%` drawdown requires a `+100%` recovery just to return to breakeven. Fixed fractional risk sizing (`units = (Equity * riskFraction) / (|Entry - Stop| + friction)`) equalizes loss impact across varying ATR volatility regimes. Because theoretical Kelly (`f* = Edge / Variance`) maximizes log growth ONLY when true edge and variance are known with zero estimation error, fractional Kelly (`<= 0.25x–0.5x`) prevents catastrophic overbetting during adverse variance clusters.',
    aliases: ['position sizing', 'risk management', 'drawdown', 'kelly criterion', 'risk of ruin', '1R'],
    keywords: ['position sizing', 'risk per trade', 'drawdown', 'kelly', 'fractional kelly', 'ruin', 'stop distance', 'expectancy'],
    formula: 'Units = (Equity · Risk%) / StopDistance; RecoveryGain% = DD% / (1 - DD%)',
    mevoImplementationNotes:
      'Evaluated in `evaluatePositionSizingAndRisk` (`src/engine/quant/lab/costsAndRisk.ts`) including daily loss limits, max equity drawdown halts, and risk-normalized notional caps. Remember MEVO provides educational & research decision support ONLY—never personalized financial advice or automated live trading.',
    competingConventions:
      'Fixed-ratio vs volatility-targeted (`ATR` normalized) vs fractional Kelly sizing.',
    commonMisinterpretations: [
      'Martingale / doubling down after losses expecting recovery—guarantees eventual ruin on extended tail streaks.',
    ],
    limitations: [
      'Gap risk (`C_{gap} >> StopDistance`) can cause actual realized losses multiple times larger than planned `1R` stop size.',
    ],
    relatedEntryIds: ['ind-atr-volatility', 'draw-advanced-patterns-waves', 'quant-bayesian-brier-updating'],
    relatedDrawingTools: ['long_pos', 'short_pos'],
    sourceIds: ['src_mevo_quant_strategy', 'src_cfa_curriculum', 'src_nist_ai_rmf'],
    lastUpdated: '2026-12-27',
  },
];
