import type { KnowledgeEntry } from '../types.ts';

export const INDICATOR_ENTRIES: KnowledgeEntry[] = [
  {
    id: 'ind-moving-averages-suite',
    domain: 'indicators',
    specialistRoles: ['indicator_intelligence_specialist', 'technical_analysis_specialist'],
    title: 'Moving Averages Suite (EMA, SMA, WMA, HMA, KAMA) & Lag Tradeoffs',
    summary:
      'MEVO implements SMA (equal N-bar mean), EMA (recursive α=2/(N+1)), WMA (linear 1..N weights), HMA (low-lag √N WMA cascade), and KAMA (Efficiency Ratio adaptive smoothing).',
    conceptExplanation:
      'Moving averages smooth noisy close series along a strict responsiveness-vs-whipsaw frontier. SMA weights all N bars equally and drops oldest bars discontinuously; EMA gives heavier decay to recent closes; WMA weights linearly; HMA cancels lag via `2·WMA(N/2) - WMA(N)` smoothed over `floor(√N)` at the cost of slight overshoot; KAMA measures directional Efficiency Ratio (`|net change| / sum(|step changes|)`) to speed up in trends and flatten near zero in chop.',
    aliases: ['ema', 'sma', 'wma', 'hma', 'kama', 'moving average', 'hull', 'kaufman', 'lag', 'crossover'],
    keywords: ['ema', 'sma', 'wma', 'hma', 'kama', 'moving average', 'alpha', 'efficiency ratio', 'smoothing', 'crossover'],
    formula:
      'SMA: (1/N)ΣC; EMA: αC_t+(1-α)EMA_{t-1}, α=2/(N+1); WMA: ΣkC/Σk; HMA: WMA(2WMA(N/2)-WMA(N),floor(√N)); KAMA: KAMA_{t-1}+[ER(2/3-2/31)+2/31]^2(C-KAMA_{t-1})',
    defaultParameters: 'EMA(20), SMA(50), WMA(21), HMA(16), KAMA(10)',
    mevoImplementationNotes:
      'In `src/engine/indicators.ts`, `calcEMA` seeds on initial SMA over `period` bars (`null` for `i < p-1`); `calcHMA` requires `p + floor(sqrt(p))` bars; `calcKAMA` seeds at `closes[erPeriod-1]` with fast=2 (`2/3`) and slow=30 (`2/31`) constants and `SC=0` guard when path sum is zero.',
    competingConventions:
      'Some libraries seed EMA at bar 0 with `C_0`; MEVO matches TradingView `ta.ema` by seeding with an initial `SMA(p)` at bar `p-1`.',
    commonMisinterpretations: [
      'Treating a zero-lag curve like HMA as predictive rather than a phase-shifted smoother that can overshoot sharp pivots.',
      'Forgetting that EMA values on very short datasets remain sensitive to initial SMA seed transient.',
    ],
    limitations: [
      'All moving averages lag turning points and chop inside equilibrium ranges (except KAMA flattens but still trails shocks).',
    ],
    relatedEntryIds: ['vof-vwap-vs-ema', 'ta-dow-theory-regimes', 'ind-supertrend-atr'],
    relatedIndicatorIds: ['ema', 'sma', 'wma', 'hma', 'kama'],
    sourceIds: ['src_mevo_indicators', 'src_tradingview_pine', 'src_investopedia_ta'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'ind-vwap-session-and-avwap',
    domain: 'indicators',
    specialistRoles: ['indicator_intelligence_specialist', 'volume_order_flow_specialist'],
    title: 'Session VWAP (±1σ/±2σ Bands) & Anchored VWAP (AVWAP)',
    summary:
      'MEVO Session VWAP resets daily at 00:00 UTC using typical price `(H+L+C)/3` and volume-weighted population σ bands; AVWAP anchors from `swing-low` (lookback 60), `swing-high`, or custom timestamp.',
    conceptExplanation:
      'Volume-Weighted Average Price measures average traded price weighted by volume rather than equal bar time. Session VWAP resets every UTC day so institutional desks evaluate intraday execution efficiency vs cumulative fair value, surrounded by volume-weighted standard deviation envelopes (±1σ/±2σ). Anchored VWAP starts cumulative accumulation from a major structural turning point (`anchorTime` or automatic swing extreme) to map collective buyer/seller breakeven cost basis since that catalyst.',
    aliases: ['vwap', 'avwap', 'anchored vwap', 'session vwap', 'vwap bands', 'vwap standard deviation'],
    keywords: ['vwap', 'avwap', 'anchored', 'typical price', 'utc reset', 'std bands', 'fair value', 'volume weighted'],
    formula:
      'TP = (H+L+C)/3; VWAP_t = Σ_{anchor}^t(TP_i·V_i)/Σ(V_i); σ_t = sqrt(Σ V_i·(TP_i - VWAP_t)^2 / Σ V_i)',
    defaultParameters: 'VWAP: period=0 (00:00 UTC reset, ±1σ/±2σ); AVWAP: period=60, anchorMode=swing-low',
    mevoImplementationNotes:
      'In `src/engine/indicators.ts`, `calcSessionVWAP` falls back cleanly to `TP` when cumulative volume is 0. `resolveAnchoredVwapAnchor` anchors on `swing-low` across last `period=60` bars unless explicit `anchorTime` or `anchorMode="swing-high"` is supplied (returns null prior to anchor).',
    competingConventions:
      'Equity/futures platforms often anchor Session VWAP to RTH exchange open (e.g., 09:30 NY) instead of 00:00 UTC; crypto 24/7 desks standardize on 00:00 UTC.',
    commonMisinterpretations: [
      'Confusing VWAP with EMA (EMA weights bars purely by time decay; VWAP weights by volume and resets per session/anchor).',
      'Applying Session VWAP on unverified/zero-volume FX feeds where fallback degrades to cumulative unweighted typical price.',
    ],
    limitations: [
      'On very late-session bars, large prior cumulative volume slows VWAP responsiveness to sudden late-day news.',
      'Default `swing-low` AVWAP can re-anchor if a fresh lower low prints inside the trailing 60-bar lookback unless `anchorTime` is explicitly pinned.',
    ],
    relatedEntryIds: ['vof-vwap-vs-ema', 'vof-volume-provenance', 'vof-volume-profile-poc-va'],
    relatedIndicatorIds: ['vwap', 'avwap'],
    sourceIds: ['src_mevo_indicators', 'src_cme_education', 'src_investopedia_ta'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'ind-bollinger-bands',
    domain: 'indicators',
    specialistRoles: ['indicator_intelligence_specialist', 'technical_analysis_specialist'],
    title: 'Bollinger Bands (20, 2 Population σ) — Formula & MEVO Behavior',
    summary:
      'MEVO computes Bollinger Bands as `SMA(N) ± 2 · σ_pop(N)` using population variance (`÷ N`, matching John Bollinger and TradingView), not sample variance (`÷ N-1`).',
    conceptExplanation:
      'Bollinger Bands dynamically widen during high close dispersion and contract into a "Squeeze" during quiet consolidation, creating adaptive volatility envelopes around an N-period Simple Moving Average. Narrow Bandwidth often precedes volatility expansion, while rides along the upper/lower envelope indicate strong directional imbalance rather than mechanical buy/sell triggers.',
    aliases: ['bb', 'bollinger bands', 'bollinger', 'population std', 'squeeze'],
    keywords: ['bb', 'bollinger', 'standard deviation', 'population', 'sma', 'squeeze', 'bandwidth', 'upper band', 'lower band'],
    formula: 'Mid = SMA(C, N); Up/Dn = Mid ± 2 · sqrt((1/N) · Σ_{i=0}^{N-1}(C_{t-i} - Mid)^2)',
    defaultParameters: 'period=20, stdDev multiplier=2',
    mevoImplementationNotes:
      'Exact implementation in `calcBB` (`src/engine/indicators.ts`): uses population divisor `p` (`sqrt(sumSq / p)`), outputs `{ mid, up, dn }`, and returns `null` for indices `< p - 1`. Changing `period` alters both the SMA midline and the σ window.',
    competingConventions:
      'Excel `STDEV.S` or statistics packages using `N-1` Bessel correction produce ~2.6% wider bands at N=20 than MEVO/TradingView/Bollinger population `N`.',
    commonMisinterpretations: [
      'Treating a touch of the upper band as an automatic short entry.',
      'Assuming period change only moves the midline (it also alters volatility window `N`).',
    ],
    limitations: [
      'Bands react mechanically to rolling drop-off effects when an extreme bar exits the N-bar window.',
    ],
    relatedEntryIds: ['ta-bb-upper-rsi-declining', 'ind-keltner-donchian-channels'],
    relatedIndicatorIds: ['bb', 'kc', 'rsi'],
    sourceIds: ['src_mevo_indicators', 'src_bollinger_2001', 'src_tradingview_pine'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'ind-keltner-donchian-channels',
    domain: 'indicators',
    specialistRoles: ['indicator_intelligence_specialist'],
    title: 'Keltner Channels (EMA + ATR14) & Donchian Breakout Channels',
    summary:
      'MEVO Keltner Channels pair an `EMA(period)` midline with a fixed `1.5 · ATR(14)` envelope; Donchian Channels track rolling N-bar highest high, lowest low, and midpoint.',
    conceptExplanation:
      'Keltner Channels measure envelope width using True Range (`ATR`), making them sensitive to intrabar shadows and overnight/session gaps whereas Bollinger Bands react to close-to-close variance. Comparing BB inside KC reveals volatility compression ("TTM-style Squeeze"). Donchian Channels track literal N-period price extremes (`max(H)`, `min(L)`) used in classic breakout/Turtle trend systems.',
    aliases: ['kc', 'keltner', 'dc', 'donchian', 'channel squeeze', 'atr channel'],
    keywords: ['keltner', 'donchian', 'kc', 'dc', 'atr 14', 'ema', 'squeeze', 'breakout', 'highest high', 'lowest low'],
    formula: 'KC: Mid = EMA(C, N), Up/Dn = Mid ± 1.5·ATR(14); DC: Up = max(H, N), Dn = min(L, N), Mid = (Up+Dn)/2',
    defaultParameters: 'KC: period=20 (centerline EMA), ATR fixed=14, mult=1.5; DC: period=20',
    mevoImplementationNotes:
      'Important MEVO nuance verified in `src/engine/chartRenderer.ts`: changing Keltner `period` modifies `calcEMA(closes, period)` for the centerline, while envelope width uses `1.5 * calcATR(bars, 14)`! If a user expects ATR length to equal `period`, highlight this exact behavior.',
    competingConventions:
      'Modern TradingView default Keltner Channels use `2.0 * ATR(10)` or configurable ATR length, whereas MEVO uses Linda Raschke-inspired `1.5 * ATR(14)` around `EMA(N)`. Original 1960 Chester Keltner bands used SMA(10) of typical price ± SMA(10) of range.',
    commonMisinterpretations: [
      'Expecting Keltner envelope width to smooth over `period=50` when ATR remains fixed at 14.',
    ],
    limitations: [
      'Donchian upper/lower channels step sideways during consolidation and give no measure of distance until breakout occurs.',
    ],
    relatedEntryIds: ['ind-bollinger-bands', 'ind-atr-volatility'],
    relatedIndicatorIds: ['kc', 'dc', 'bb', 'atr'],
    sourceIds: ['src_mevo_indicators', 'src_tradingview_pine', 'src_investopedia_ta'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'ind-supertrend-atr',
    domain: 'indicators',
    specialistRoles: ['indicator_intelligence_specialist', 'technical_analysis_specialist'],
    title: 'Supertrend (10, 3) Trailing Ratchet & Close-Flip Rules',
    summary:
      'MEVO Supertrend builds ratcheting trailing bands from `HL2 ± 3 · ATR(period)` and flips trend polarity strictly when bar close crosses the active trailing band.',
    conceptExplanation:
      'Supertrend constructs volatility-adjusted upper and lower bands anchored around median bar price `(H+L)/2` scaled by Wilder ATR. In an uptrend, the lower trailing stop only ratchets upward or stays flat (`max` lock) until a closing price breaks below it, flipping to bearish resistance. This enforces disciplined trailing stop behavior without widening risk during pullbacks.',
    aliases: ['supertrend', 'atr trailing stop', 'trend ratchet'],
    keywords: ['supertrend', 'hl2', 'atr', 'trailing stop', 'ratchet', 'flip', 'dir'],
    formula: 'BasicUp = HL2 + 3·ATR(N); BasicDn = HL2 - 3·ATR(N); closes cross active band -> dir flip',
    defaultParameters: 'period=10, multiplier=3.0',
    mevoImplementationNotes:
      'In `src/engine/indicators.ts`, `calcSupertrend` uses multiplier fixed at `3.0` and Wilder `ATR(period)` (`null` during ATR warmup). Closed-bar flips are strictly non-repainting; live unclosed ticks can flicker near the boundary until bar close (`k.x=true`).',
    competingConventions:
      'Some platforms allow user-customizable ATR multipliers (e.g., 2.0 vs 3.0); MEVO `IND_CATALOG` exposes `period` with standard `3.0` factor.',
    commonMisinterpretations: [
      'Taking a live intra-bar flip before bar close confirmation and getting stopped on a wick.',
    ],
    limitations: [
      'Repeatedly flips and locks losses during flat high-volatility choppy ranges.',
    ],
    relatedEntryIds: ['ind-atr-volatility', 'ind-adx-dmi'],
    relatedIndicatorIds: ['supertrend', 'atr', 'adx'],
    sourceIds: ['src_mevo_indicators', 'src_tradingview_pine'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'ind-ichimoku-causal',
    domain: 'indicators',
    specialistRoles: ['indicator_intelligence_specialist', 'market_structure_specialist'],
    title: 'Ichimoku Cloud (9, 26, 52) — Causal Plotting Difference in MEVO',
    summary:
      'MEVO computes standard Tenkan(9), Kijun(26), Span A `(Tenkan+Kijun)/2`, and Span B `(H+L)/2(52)`, but plots Span A/B strictly at current causal bar index `i` (no +26 forward shift).',
    conceptExplanation:
      'Ichimoku Kinko Hyo tracks equilibrium midpoints across fast (9), medium (26), and slow (52) lookback ranges. Standard Tenkan and Kijun crossovers mirror short/medium equilibrium shifts, while the Kumo cloud (Span A vs Span B) illustrates multi-cycle trend cushion and equilibrium thickness.',
    aliases: ['ichimoku', 'ichimoku cloud', 'kumo', 'tenkan', 'kijun', 'senkou span', 'ichimoku different reading'],
    keywords: ['ichimoku', 'tenkan', 'kijun', 'span a', 'span b', 'kumo', 'forward shift', '26', 'causal'],
    formula: 'Tenkan=Mid(9), Kijun=Mid(period=26), SpanA=(Tenkan+Kijun)/2, SpanB=Mid(2·period=52)',
    defaultParameters: 'period=26 (Tenkan=9 fixed unless custom; SpanB = 2*period)',
    mevoImplementationNotes:
      'CRITICAL MEVO DIFFERENCE: Unlike TradingView/MT5 default Ichimoku which plots Senkou Span A/B +26 bars into the future, `calcIchimoku` in `src/engine/indicators.ts` intentionally plots `spanA` and `spanB` at exact causal bar index `i` to eliminate future-shift visual confusion! Therefore cloud comparisons at the rightmost candle reflect current bar equilibrium rather than a 26-bar displaced historical value.',
    competingConventions:
      'Standard Japanese/TradingView charting projects Span A/B forward by +26 periods and Chikou Span -26 backward; MEVO omits horizontal forward/backward displacement to uphold strict causal alignment.',
    commonMisinterpretations: [
      'Comparing MEVO Span A/B value at today’s bar directly against TradingView’s Kumo at today’s bar (which actually came from 26 bars earlier!).',
    ],
    limitations: [
      'Equilibrium midpoints are insensitive to distribution inside the high-low range until a 9/26/52-bar extreme rotates out.',
    ],
    relatedEntryIds: ['ind-pivots-block-aligned', 'ind-structure-smc-causal'],
    relatedIndicatorIds: ['ichimoku', 'pivots'],
    sourceIds: ['src_mevo_indicators', 'src_tradingview_pine'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'ind-pivots-block-aligned',
    domain: 'indicators',
    specialistRoles: ['indicator_intelligence_specialist', 'market_structure_specialist'],
    title: 'Floor Pivot Points (PP / R1 / S1) — Block-Aligned Non-Repainting Rule',
    summary:
      'MEVO Pivot Points compute `PP = (H+L+C)/3`, `R1 = 2·PP - L`, `S1 = 2·PP - H` over the previous completed aligned `period`-bar block rather than partial current bars.',
    conceptExplanation:
      'Floor trader pivots project symmetric support and resistance zones derived from the prior completed session’s High, Low, and Close. Keeping those levels static throughout the active session avoids shifting intraday reference benchmarks mid-bar.',
    aliases: ['pivots', 'pivot points', 'floor pivots', 'pp r1 s1', 'pivots different reading'],
    keywords: ['pivot', 'pp', 'r1', 's1', 'block', 'non-repainting', 'floor pivot', 'midnight utc'],
    formula: 'PP = (H_prev + L_prev + C_prev)/3; R1 = 2·PP - L_prev; S1 = 2·PP - H_prev',
    defaultParameters: 'period=24 (24-bar block)',
    mevoImplementationNotes:
      'CRITICAL MEVO DIFFERENCE: `calcCompletedBlockPivots` aligns fixed blocks of `period` bars starting from index 0 (`blockIndex = floor(i / period)`) and uses the prior completed block. Only on `1h` bars aligned cleanly at 00:00 UTC does `period=24` mimic UTC daily floor pivots; on `15m` or mid-day slices it uses 24-bar rolling completed blocks rather than exchange daily close.',
    competingConventions:
      'TradingView Daily Pivots explicitly group by calendar day (`00:00 UTC` or exchange session boundary) regardless of timeframe; MEVO uses deterministic `period`-bar completed blocks across any timeframe.',
    commonMisinterpretations: [
      'Expecting `period=24` Pivot Points on a `5m` chart to equal UTC daily floor pivots (on `5m`, 24 bars = 2 hours).',
    ],
    limitations: [
      'Requires at least `period + 1` bars loaded before emitting any pivot level.',
    ],
    relatedEntryIds: ['ind-ichimoku-causal', 'ta-support-resistance-polarity'],
    relatedIndicatorIds: ['pivots'],
    sourceIds: ['src_mevo_indicators', 'src_tradingview_pine', 'src_investopedia_ta'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'ind-structure-smc-causal',
    domain: 'indicators',
    specialistRoles: ['market_structure_specialist', 'indicator_intelligence_specialist'],
    title: 'MEVO Market Structure Indicator (Causal Fractal Pivots, BOS/CHoCH, FVG)',
    summary:
      'MEVO `structure` confirms swings causally only after `period` (default 3) closed right-hand bars, detects close-confirmed BOS/CHoCH flips, and tracks unmitigated 3-bar Fair Value Gaps.',
    conceptExplanation:
      'Unlike naive swing detectors that mark a high immediately when bar `i` prints a peak (repainting if bar `i+1` or `i+2` breaks higher), MEVO requires both `L=period` left bars and `R=period` right closed bars to stay strictly inside the peak/trough, and excludes any candidate whose opposing level was already breached during confirmation.',
    aliases: ['market structure indicator', 'structure indicator', 'bos choch indicator', 'fvg indicator'],
    keywords: ['structure', 'fractal pivot', 'causal', 'bos', 'choch', 'fvg', 'mitigation', 'confirmation delay'],
    formula: 'Swing confirmed at i+R iff extreme(i) unbroken across [i-L .. i+R]; BOS/CHoCH on Close cross',
    defaultParameters: 'period=3 (left/right fractal confirmation radius R=3)',
    mevoImplementationNotes:
      'Look at `analyzeMarketStructure` (`src/engine/indicators.ts`): pivot confirmation lags by `R` bars intentionally to preserve zero lookahead bias. Events emit BOS (continuation break with active trend) or CHoCH (structural flip against trend), plus 3-bar Fair Value Gaps tracked for fill/mitigation.',
    competingConventions:
      'Discretionary SMC traders sometimes label wick sweeps or 1-bar internal swings as CHoCH; MEVO defaults to causal 3-bar fractal pivots broken by closing price.',
    commonMisinterpretations: [
      'Assuming a broken wick triggers a confirmed BOS when close remains inside range.',
      'Treating the absence of a tag on the latest 1–2 candles as "no swing exists" (most recent `R` bars are still awaiting right-side confirmation).',
    ],
    limitations: [
      'Requires at least `2*R + 3` bars; higher `period` filters internal noise at the cost of delayed swing confirmation.',
    ],
    relatedEntryIds: ['ms-causal-swings-hh-hl', 'ms-bos-choch-mss', 'ms-fvg-imbalances'],
    relatedIndicatorIds: ['structure'],
    sourceIds: ['src_mevo_indicators', 'src_mevo_quant_strategy'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'ind-rsi-wilder',
    domain: 'indicators',
    specialistRoles: ['indicator_intelligence_specialist', 'technical_analysis_specialist'],
    title: 'RSI (Relative Strength Index) — Wilder RMA & Asymptotic Convergence',
    summary:
      'MEVO `rsi` implements Wilder’s 1978 RMA smoothing over positive vs negative bar-to-bar close changes, differing subtly from EMA-based RSI or short-history seeds.',
    conceptExplanation:
      'RSI scales average positive return magnitude against average total return magnitude over `[0, 100]`. Values above 70 historically indicate persistent upward closes (bullish momentum strength—not an automatic short signal), while values below 30 reflect persistent downward closes.',
    aliases: ['rsi', 'relative strength index', 'wilder rsi', 'overbought', 'oversold', 'rsi different'],
    keywords: ['rsi', 'wilder', 'rma', 'avgGain', 'avgLoss', '70', '30', 'warmup', 'convergence'],
    formula: 'RSI = 100 - 100 / (1 + AvgGain_RMA / AvgLoss_RMA); RMA_t = (RMA_{t-1}·(N-1) + x_t)/N',
    defaultParameters: 'period=14',
    mevoImplementationNotes:
      'Exact `calcRSI` rules (`src/engine/indicators.ts`): seeds initial `AvgGain`/`AvgLoss` over the first `N` differences (`bars[1..N]`), then applies Wilder RMA (`(prev*(N-1)+cur)/N`). Returns `100` if `AvgLoss === 0`, `50` if both are `0`, and `null` for `i < N`. Because RMA converges over ~5×N–10×N bars, two platforms loading different historical bar counts (e.g. 200 vs 2000 candles) can show a ~0.5–2.0 pt RSI difference even with identical math!',
    competingConventions:
      'Cutler RSI uses plain SMA instead of Wilder RMA; some scripts accidentally substitute `EMA(N)` (`α=2/(N+1)`) which responds twice as fast as Wilder RMA (`α=1/N`).',
    commonMisinterpretations: [
      'Shorting blindly at RSI > 70 during strong trend expansion.',
      'Suspiciously blaming a bug when differing visible bar history depths alter Wilder RMA seed convergence.',
    ],
    limitations: [
      'Non-linear asymptotic compression near 0 and 100 hides accelerating price moves.',
    ],
    relatedEntryIds: ['ta-bb-upper-rsi-declining', 'ta-divergences-regular-hidden', 'ind-stoch-cci-oscillators'],
    relatedIndicatorIds: ['rsi', 'stoch', 'cci', 'mfi'],
    sourceIds: ['src_wilder_1978', 'src_mevo_indicators', 'src_tradingview_pine'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'ind-macd-crossover',
    domain: 'indicators',
    specialistRoles: ['indicator_intelligence_specialist'],
    title: 'MACD (12, 26, 9) — Convergence/Divergence & Warmup Constraints',
    summary:
      'MACD subtracts `EMA(26)` from `EMA(period=12)` and compares that spread against its 9-bar EMA signal line, with histogram representing `MACD - Signal`.',
    conceptExplanation:
      'MACD transforms trend-following EMA distance into an unbounded momentum oscillator. Positive/rising histogram reflects accelerating short-over-long spread; zero-line crossovers correspond directly to the `EMA(12)/EMA(26)` trend cross; signal crossovers precede zero-line flips and catch momentum inflection earlier with greater noise.',
    aliases: ['macd', 'macd histogram', 'signal line', 'moving average convergence divergence'],
    keywords: ['macd', '12 26 9', 'signal', 'histogram', 'ema', 'momentum', 'zero line'],
    formula: 'MACD = EMA(12) - EMA(26); Signal = EMA(MACD, 9); Histogram = MACD - Signal',
    defaultParameters: 'fast=12 (editable period), slow=26, signal=9',
    mevoImplementationNotes:
      'In `calcMACD`, slow EMA (26) and signal EMA (9) wait for full warmup (`~34` bars for first signal, ~50+ for stabilization). Unbounded values scale proportionally with asset nominal price—compare normalized percent spreads (`MACD/Close`) across assets.',
    competingConventions:
      'Some equities charting software plots raw dollar MACD while quantitative desks normalize `PPO = 100 * (EMA12 - EMA26)/EMA26` for cross-asset parity.',
    commonMisinterpretations: [
      'Comparing raw MACD levels between BTC ($90,000) and ADA ($0.80).',
      'Trading every signal cross regardless of trend direction or zero-line regime.',
    ],
    limitations: [
      'Double EMA cascade lags sudden gap openings and rapid V-bottoms.',
    ],
    relatedEntryIds: ['ind-moving-averages-suite', 'ta-divergences-regular-hidden'],
    relatedIndicatorIds: ['macd', 'ema', 'rsi'],
    sourceIds: ['src_mevo_indicators', 'src_investopedia_ta', 'src_cmt_bok'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'ind-stoch-cci-oscillators',
    domain: 'indicators',
    specialistRoles: ['indicator_intelligence_specialist'],
    title: 'Stochastic Oscillator (Fast %K) & Commodity Channel Index (CCI)',
    summary:
      'MEVO Stochastic computes unsmoothed Fast `%K` (no `%D` slow line), whereas `CCI` scales Typical Price deviation from `SMA(N)` by Lambert’s constant `0.015`.',
    conceptExplanation:
      'Stochastic %K measures where the latest close finished relative to the N-bar High-Low range (`0` at exact low, `100` at exact high). CCI divides Typical Price deviation from its N-bar SMA by Mean Absolute Deviation × `0.015`, keeping stationary cycles mostly within `±100` while letting genuine impulsive breakouts expand unbounded past `±200`.',
    aliases: ['stoch', 'stochastic', 'fast %k', 'slow stochastic', 'cci', 'commodity channel index', 'stochastic different'],
    keywords: ['stoch', 'stochastic', '%k', '%d', 'cci', '0.015', 'mean deviation', 'fast stochastic'],
    formula: 'Stoch %K = 100·(C - LL_N)/(HH_N - LL_N); CCI = (TP - SMA(TP, N))/(0.015 · MeanDev(TP, N))',
    defaultParameters: 'Stoch: period=14 (Fast %K only); CCI: period=20',
    mevoImplementationNotes:
      'IMPORTANT MEVO DIFFERENCE: `calcStoch` emits raw unsmoothed Fast `%K` directly (`outputs: ["k"]`), with NO 3-bar `%K` smoothing and NO `%D` signal line! TradingView Slow Stochastic (`14, 1, 3` or `14, 3, 3`) smooths `%K`, so MEVO Stochastic appears noticeably sharper and faster. Guards zero range with `50` (`Stoch`) and `0` (`CCI`).',
    competingConventions:
      'Fast Stochastic (`%K` raw) vs Full/Slow Stochastic (`SMA(%K, 3)` + `%D`).',
    commonMisinterpretations: [
      'Wondering why MEVO Stochastic hits 0/100 faster than TradingView Slow Stochastic (missing 3-period `%K` smoothing).',
    ],
    limitations: [
      'Fast %K switches violently from 100 to 0 when a sudden wide bar wipes out older range memory.',
    ],
    relatedEntryIds: ['ind-rsi-wilder', 'ind-adx-dmi'],
    relatedIndicatorIds: ['stoch', 'cci', 'rsi'],
    sourceIds: ['src_mevo_indicators', 'src_tradingview_pine', 'src_investopedia_ta'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'ind-adx-dmi',
    domain: 'indicators',
    specialistRoles: ['indicator_intelligence_specialist', 'technical_analysis_specialist'],
    title: 'ADX & Directional Movement (+DI / -DI) — Trend Strength vs Direction',
    summary:
      'ADX measures non-directional trend intensity (Wilder smoothed `|+DI - -DI|/(+DI + -DI)`), while `+DI` vs `-DI` indicate whether bulls or bears dominate directional movement.',
    conceptExplanation:
      'ADX ignores whether price is rising or falling—an accelerating crash produces a rising ADX just like an accelerating rally! High or rising ADX (`> 25`) signals trend expansion where mean-reversion oscillators degrade; low/falling ADX (`< 20`) reflects consolidation/chop suited for range boundaries or volatility squeeze monitoring.',
    aliases: ['adx', 'dmi', '+di', '-di', 'average directional index', 'trend strength'],
    keywords: ['adx', 'dmi', '+di', '-di', 'directional movement', 'trend strength', 'chop', '25', '20', 'wilder'],
    formula: '+DI = 100·RMA(+DM)/RMA(TR); -DI = 100·RMA(-DM)/RMA(TR); DX = 100·|+DI - -DI|/(+DI + -DI); ADX = RMA(DX)',
    defaultParameters: 'period=14 (requires ~2*N = 28 bars for convergence)',
    mevoImplementationNotes:
      'In `calcADX`, both DM lines and ADX use Wilder RMA smoothing and guard zero TR / zero DI denominators cleanly.',
    competingConventions:
      'Thresholds like 20 vs 25 are rules of thumb rather than universal cutoffs; compare ADX relative to the asset’s own trailing regime.',
    commonMisinterpretations: [
      'Believing a rising ADX always means prices are going up (a sharp selloff drives ADX steeply higher while `-DI > +DI`).',
    ],
    limitations: [
      'Double Wilder smoothing (~2×N effective lag) makes ADX turn slowly after rapid V-reversals.',
    ],
    relatedEntryIds: ['ta-dow-theory-regimes', 'ind-atr-volatility', 'ta-false-signals-horizon-alignment'],
    relatedIndicatorIds: ['adx', 'atr', 'supertrend'],
    sourceIds: ['src_wilder_1978', 'src_mevo_indicators', 'src_cmt_bok'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'ind-atr-volatility',
    domain: 'indicators',
    specialistRoles: ['indicator_intelligence_specialist', 'quantitative_research_specialist'],
    title: 'ATR (Average True Range) — True Range Gaps & Volatility Normalization',
    summary:
      'Wilder ATR measures average absolute bar movement including overnight/session gaps via `max(H-L, |H-C_{prev}|, |L-C_{prev}|)`, used for stops, Keltner envelopes, and risk sizing.',
    conceptExplanation:
      'Simple bar range (`H-L`) understates volatility when price gaps up or down between closes (common in equities, FX weekends, or thin illiquid candles). True Range captures gap jumps by referencing prior close `C_{t-1}`, and Wilder RMA smooths that series into ATR in quote-currency units.',
    aliases: ['atr', 'average true range', 'true range', 'atr stop', 'volatility sizing'],
    keywords: ['atr', 'true range', 'gap', 'volatility', 'stop distance', 'position sizing', 'wilder'],
    formula: 'TR_t = max(H_t - L_t, |H_t - C_{t-1}|, |L_t - C_{t-1}|); ATR_t = (ATR_{t-1}·(N-1) + TR_t)/N',
    defaultParameters: 'period=14',
    mevoImplementationNotes:
      'Matches TradingView `ta.atr(14)` and MT5 `iATR`. Note ATR is nominal quote price units (`$`), not percentage—divide `ATR / Close` before comparing volatility across price decades or instruments.',
    competingConventions:
      'Wilder RMA (`calcATR`) vs SMA-TR (some platforms offer SMA/EMA selectable smoothing).',
    commonMisinterpretations: [
      'Comparing raw `$500` ATR on BTC at `$90k` directly to `$500` ATR at `$20k` without percentage normalization.',
    ],
    limitations: [
      'Non-directional volatility metric; spikes sharply right AFTER a shock candle rather than predicting it.',
    ],
    relatedEntryIds: ['quant-parkinson-ewma-volatility', 'ind-supertrend-atr', 'ind-keltner-donchian-channels'],
    relatedIndicatorIds: ['atr', 'supertrend', 'kc'],
    sourceIds: ['src_wilder_1978', 'src_mevo_indicators', 'src_tradingview_pine'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'ind-volume-suite-obv-mfi-cvd-delta',
    domain: 'indicators',
    specialistRoles: ['volume_order_flow_specialist', 'indicator_intelligence_specialist'],
    title: 'Volume Oscillators in MEVO: OBV, MFI, Taker CVD & Bar Delta',
    summary:
      'OBV and MFI operate on signed close direction or typical-price total volume (`IND_CATALOG`), whereas CVD and Bar Delta strictly require verified exchange taker-buy vs taker-sell provenance.',
    conceptExplanation:
      'On-Balance Volume (`OBV`) adds/subtracts total candle volume based solely on whether `C_t > C_{t-1}`, approximating accumulation/distribution when sub-bar trade flow is absent. Money Flow Index (`MFI`) acts as volume-weighted RSI over Typical Price moves. By contrast, Cumulative Volume Delta (`CVD`) and `Bar Delta` compute genuine aggressive order flow imbalance (`TakerBuy - TakerSell`) and display `delta Z-score` spikes.',
    aliases: ['obv', 'mfi', 'cvd', 'bardelta', 'bar delta', 'on balance volume', 'money flow index', 'volume oscillators'],
    keywords: ['obv', 'mfi', 'cvd', 'bardelta', 'taker buy', 'volume', 'provenance', 'z-score', 'unavailable'],
    formula: 'OBV += sign(ΔC)·V; MFI = 100 - 100/(1 + PosMF/NegMF); Delta = TakerBuy - (V - TakerBuy)',
    defaultParameters: 'OBV: cumulative (period=0); MFI: period=14; CVD: period=14 (MA); BarDelta: period=24 (Z-score)',
    mevoImplementationNotes:
      'Critical Integrity Gate: MEVO `evaluateCvdWindow` renders `cvd`/`bardelta` ONLY when bars have real verified taker provenance (`volumeProvenance` spot/futures/aggTrades); unverified CSV or synthetic bars honestly report `UNAVAILABLE` instead of fabricating delta from candle body ratios!',
    competingConventions:
      'Some retail charting tools approximate "delta" by splitting candle volume via `(C-L)/(H-L)` when tick data is missing; MEVO forbids fabricated close-ratio approximations in `cvd`/`bardelta`.',
    commonMisinterpretations: [
      'Confusing OBV sign flips (bar close up/down) with actual aggressive market-buy delta (which can be negative even on an up-close candle during passive absorption!).',
    ],
    limitations: [
      'OBV starts at `0` at the left edge of the loaded chart window, so absolute OBV values shift with scrollback depth—read slope/divergence rather than raw magnitude.',
    ],
    relatedEntryIds: ['vof-volume-provenance', 'vof-cvd-bar-delta-absorption'],
    relatedIndicatorIds: ['obv', 'mfi', 'cvd', 'bardelta'],
    sourceIds: ['src_mevo_indicators', 'src_mevo_orderflow', 'src_binance_api'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'ind-mevo-script-execution',
    domain: 'indicators',
    specialistRoles: ['indicator_intelligence_specialist', 'strategy_research_specialist'],
    title: 'MEVO Script v1.0 Execution Semantics, Warmup & Causal Guarantees',
    summary:
      'MEVO Script compiles deterministic bar-by-bar overlays and oscillators with explicit warmup guards, strict causal indexing (no future bar lookups), and Pine-comparable `ta.*` semantics.',
    conceptExplanation:
      'Custom studies in MEVO Script run cleanly inside the sandboxed compiler across loaded OHLCV bars (`close`, `open`, `high`, `low`, `volume`, `ta.*`). Like Pine Script historical evaluation, completed historical bars lock deterministically at bar close while only the active unclosed bar updates dynamically on live WebSocket ticks.',
    aliases: ['mevo script', 'custom script', 'pine script comparison', 'non repainting', 'warmup'],
    keywords: ['mevo script', 'script', 'pine script', 'non-repainting', 'causal', 'warmup', 'ta.'],
    mevoImplementationNotes:
      'Compare `docs/MEVO_SCRIPT_SPEC.md` and `src/engine/quant/pineAndScripts.ts`: future index offsets (`close[-1]` in forward direction or unguarded HTF future reads) are prohibited; `null` emits cleanly until lookback warmup completes.',
    competingConventions:
      'TradingView Pine v6 distinguishes historical vs `barstate.isrealtime` and supports `request.security(..., lookahead=barmerge.lookahead_off)` which must be explicitly checked to avoid accidental lookahead leakage.',
    commonMisinterpretations: [
      'Testing a script indicator with live candle mid-bar ticks and confusing intra-bar forming updates with historical repainting.',
    ],
    limitations: [
      'MEVO Script focuses on single-series deterministic calculation rather than multi-ticker order-execution automation.',
    ],
    relatedEntryIds: ['mtf-anti-lookahead-sync', 'strat-causal-execution-next-open'],
    sourceIds: ['src_tradingview_pine', 'src_mevo_indicators', 'src_mevo_quant_strategy'],
    lastUpdated: '2026-12-27',
  },
];
