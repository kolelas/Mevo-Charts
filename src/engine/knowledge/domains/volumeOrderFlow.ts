import type { KnowledgeEntry } from '../types.ts';

export const VOLUME_ORDER_FLOW_ENTRIES: KnowledgeEntry[] = [
  {
    id: 'vof-volume-provenance',
    domain: 'volume_order_flow',
    specialistRoles: ['volume_order_flow_specialist', 'quantitative_research_specialist'],
    title: 'Volume Provenance Hierarchy: Spot Base vs Perps Contracts vs FX Tick vs Synthetic',
    summary:
      'Volume measurements are not interchangeable: spot crypto reflects actual base/quote turnover, USD-M/COIN-M derivatives use notional or inverse contracts, retail FX shows tick counts only, and synthetic bars hold no real order flow.',
    conceptExplanation:
      'Sound order-flow interpretation depends critically on data granularity (L0 OHLCV -> L1 Trades/TBBO -> L2 Depth -> L3 MBO) and provenance. Spot centralized exchanges report verified matched base and quote volumes plus `takerBuyBaseVolume`. USD-M linear perpetuals report base contracts/USDT notional, whereas COIN-M inverse contracts express contract counts ($100/$10 units). Decentralised/FX retail feeds report tick frequency changes rather than traded shares, and CSV uploads often omit taker buyer/seller side flags.',
    aliases: ['volume provenance', 'tick volume', 'spot vs futures volume', 'data granularity', 'l1 l2 l3'],
    keywords: ['provenance', 'spot', 'futures', 'perpetual', 'coin-m', 'usd-m', 'tick volume', 'synthetic', 'l1', 'l2'],
    mevoImplementationNotes:
      'MEVO enforces strict provenance checks via `volumeProvenance` in `evaluateCvdWindow` and `domEngine.ts`: mixed units across timeframes/sources are never combined into fake CVD or delta statistics.',
    competingConventions:
      'FX traders treat tick volume as a rough proxy for institutional activity spikes (`r > 0.7` in major London/NY sessions), whereas exchange order-flow desks require true taker-classified trade volume.',
    commonMisinterpretations: [
      'Running CVD or delta imbalances on retail FX tick data or synthetic demo series as if they were true aggressive market orders.',
    ],
    limitations: [
      'Binance public feeds expose L1 `aggTrades` and L2 aggregated depth (`depth@100ms`), not L3 individual Exchange Order-ID (MBO) queues or iceberg reserve sizes.',
    ],
    relatedEntryIds: ['vof-cvd-bar-delta-absorption', 'vof-dom-l2-binance-sync', 'ind-volume-suite-obv-mfi-cvd-delta'],
    relatedIndicatorIds: ['cvd', 'bardelta', 'obv'],
    sourceIds: ['src_binance_api', 'src_databento_schemas', 'src_mevo_orderflow'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'vof-vwap-vs-ema',
    domain: 'volume_order_flow',
    specialistRoles: ['volume_order_flow_specialist', 'indicator_intelligence_specialist'],
    title: 'Difference Between EMA (Exponential Moving Average) and VWAP',
    summary:
      'EMA tracks an exponentially time-weighted moving average of closes (`α=2/(N+1)`), whereas VWAP tracks a volume-weighted cumulative fair value reset per UTC day (or anchor) surrounded by ±1σ/±2σ institutional bands.',
    conceptExplanation:
      'Though both EMA and VWAP appear as dynamic price curves on the chart, they measure fundamentally different quantities. EMA is purely time-based: every closed bar gets smoothed exponentially (`EMA_t = α·C_t + (1-α)·EMA_{t-1}`) regardless of whether 10 BTC or 10,000 BTC traded on that candle, and it rolls smoothly forever without session resets. VWAP (`Σ(TP_i · V_i) / Σ(V_i)`) weights high-volume bars dramatically heavier than quiet bars and resets back to zero accumulation every 00:00 UTC session (or from an anchored swing in `avwap`). Institutional execution desks benchmark fills against VWAP to gauge intraday fair-value slippage, while momentum traders use EMA slope for smoothed trend trajectory.',
    aliases: [
      'difference between ema and vwap',
      'ema vs vwap',
      'compare vwap and moving average',
      'vwap vs ema',
    ],
    keywords: ['ema', 'vwap', 'difference', 'volume weighted', 'exponential', 'session reset', 'institutional', 'fair value'],
    formula: 'EMA: α·C_t + (1-α)·EMA_{t-1}; VWAP: Σ(TP·V)/Σ(V) reset 00:00 UTC',
    mevoImplementationNotes:
      'In MEVO (`src/engine/indicators.ts`), `ema` defaults to `period=20` across continuous close prices (`null` for first 19 bars), whereas `vwap` uses `TP=(H+L+C)/3`, resets cleanly at 00:00 UTC, renders `±1σ/±2σ` volume-weighted std envelopes, and falls back to unweighted `TP` only if cumulative volume is zero.',
    competingConventions:
      'Equities/CME futures reset Session VWAP at Cash RTH Open (09:30 ET / 08:30 CT); MEVO standardizes continuous crypto/FX feeds on 00:00 UTC unless `avwap` anchors explicitly.',
    commonMisinterpretations: [
      'Expecting VWAP to track short afternoon bursts as sharply as an EMA(20) (high morning volume gives late-day VWAP strong cumulative inertia).',
      'Using VWAP identically to EMA on zero-volume/synthetic candles where no real volume differentiates high-conviction legs.',
    ],
    limitations: [
      'Session VWAP lacks genuine meaning if volume feed is absent or synthetic; EMA requires only valid close prices.',
    ],
    relatedEntryIds: ['ind-vwap-session-and-avwap', 'ind-moving-averages-suite', 'vof-volume-provenance'],
    relatedIndicatorIds: ['ema', 'vwap', 'avwap'],
    sourceIds: ['src_mevo_indicators', 'src_cme_education', 'src_investopedia_ta'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'vof-volume-profile-poc-va',
    domain: 'volume_order_flow',
    specialistRoles: ['volume_order_flow_specialist', 'market_structure_specialist'],
    title: 'Volume Profile (POC, VAH, VAL, HVN / LVN) & MEVO Buy/Sell Fallback Rule',
    summary:
      'MEVO distributes each bar’s volume proportionally across price bins overlapped by its `[Low, High]` range, extracting the Point of Control (POC) and 70% Value Area (`VAH/VAL`).',
    conceptExplanation:
      'Volume Profile rotates volume from the time axis onto the price axis to identify fair-value balance zones versus thin rejection corridors. The Point of Control (POC) marks the single price bucket accumulating maximum traded volume; the Value Area (70% standard one-standard-deviation proxy around POC) defines accepted value between Value Area High (`VAH`) and Value Area Low (`VAL`). High Volume Nodes (HVN) act as viscous balance magnets slowing price, whereas Low Volume Nodes (LVN) represent quick auction transitions where price slices rapidly.',
    aliases: ['volume profile', 'poc', 'vah', 'val', 'value area', 'hvn', 'lvn', 'point of control'],
    keywords: ['volume profile', 'poc', 'vah', 'val', 'value area', '70%', 'hvn', 'lvn', 'range weighted'],
    formula: 'VA expands symmetrically outward from POC bin until cumulative bin volume >= 70% of Total Profile Volume',
    mevoImplementationNotes:
      'Verified in `calcVolumeProfile` (`src/engine/indicators.ts`): uses real `buyVol` / `sellVol` where bar taker data exists; if missing inside an OHLCV candle (within the VP visualizer only), splits bar volume via deterministic directional estimate (`0.58 / 0.42` for up vs down close). Always disclose when VP directional coloring falls back to bar-direction estimates vs verified L1 taker splits!',
    competingConventions:
      'TradingView Fixed Range VP uses identical range-distribution heuristics on OHLCV bars unless tick-level volume profile is enabled.',
    commonMisinterpretations: [
      'Treating HVN/LVN boundaries derived from coarse 1D candles as exact sub-tick institutional liquidity maps.',
    ],
    limitations: [
      'L0 bar-range distribution spreads volume uniformly across each candle’s `[Low, High]` rather than showing exact tick print clusters inside the candle.',
    ],
    relatedEntryIds: ['vof-tpo-amt-initial-balance', 'vof-cvd-bar-delta-absorption'],
    relatedDrawingTools: ['anchvp'],
    sourceIds: ['src_mevo_indicators', 'src_cme_education'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'vof-tpo-amt-initial-balance',
    domain: 'volume_order_flow',
    specialistRoles: ['volume_order_flow_specialist', 'multi_timeframe_specialist'],
    title: 'Auction Market Theory & TPO Market Profile (Initial Balance & Range Extension)',
    summary:
      'Auction Market Theory frames markets as rotating balance vs imbalance around fair value; MEVO `calcTpoMarketProfile` groups time-stamped TPO letters, Initial Balance (`IB`), Single Prints, and Range Extensions.',
    conceptExplanation:
      'Market Profile assigns consecutive 30-minute period letters (`A, B, C...`) to traded price levels to track time spent rather than pure share volume. The Initial Balance (`IB`, typically first 60 minutes = periods A+B) defines early session price discovery bounds. Narrow IB often presages trend-day Range Extension (`IBH/IBL` break); wide IB favors rotational Normal/Neutral days returning toward TPO POC. Single Prints denote un-retested one-period moves signifying aggressive directional conviction.',
    aliases: ['tpo', 'market profile', 'initial balance', 'auction market theory', 'amt', 'single prints', 'range extension'],
    keywords: ['tpo', 'market profile', 'initial balance', 'ib', 'amt', 'auction market theory', 'single prints', 'poc', 'va'],
    mevoImplementationNotes:
      'MEVO implements full TPO clustering in `calcTpoMarketProfile` (`src/engine/indicators.ts`), tracking IB high/low, TPO POC, 70% TPO Value Area, poor highs/lows, and single-print trails cleanly.',
    competingConventions:
      'CME futures define IB around 08:30–09:30 CT RTH open; 24/7 crypto TPO adapts IB to the first hour of each UTC session (00:00–01:00 UTC) or London/NY open.',
    commonMisinterpretations: [
      'Assuming a poor high/low (flat multi-letter top/bottom lacking excess tail) guarantees immediate breakout reversal without checking higher-timeframe acceptance.',
    ],
    limitations: [
      'Without enough bars covering active trading periods, session TPO distribution degrades into sparse letter columns.',
    ],
    relatedEntryIds: ['vof-volume-profile-poc-va', 'ms-fvg-imbalances', 'mtf-session-cycles-dst'],
    sourceIds: ['src_cme_education', 'src_mevo_indicators'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'vof-cvd-bar-delta-absorption',
    domain: 'volume_order_flow',
    specialistRoles: ['volume_order_flow_specialist', 'market_structure_specialist'],
    title: 'Taker CVD, Bar Delta Z-Scores & Passive Limit Absorption Diagnostics',
    summary:
      'Aggressive market orders drive delta (`TakerBuy - TakerSell`); divergence between surging delta and stalled price progress signals passive limit absorption (not hidden order certainty).',
    conceptExplanation:
      'Every matched trade pairs one aggressive market/taker order with one passive resting limit order. If buyers hit the ask aggressively (+delta surge) yet candle price stalls at prior resistance and closes weak or pulls back, large resting limit offers likely absorbed aggressive demand ("passive ask absorption"). Conversely, heavy negative delta failing to break a support floor hints passive limit bid absorption. MEVO `bardelta` computes rolling Z-scores across `N=24` bars to flag statistically unusual delta spikes.',
    aliases: ['cvd', 'bar delta', 'absorption', 'delta divergence', 'aggressive vs passive'],
    keywords: ['cvd', 'delta', 'absorption', 'taker buy', 'taker sell', 'passive limit', 'z-score', 'divergence'],
    formula: 'Delta = TakerBuy - TakerSell; DeltaZ = (Delta_t - mean(Delta, 24)) / std(Delta, 24)',
    mevoImplementationNotes:
      'MEVO refuses to compute `cvd` or `bardelta` unless `evaluateCvdWindow` confirms consistent verified taker provenance (Binance `kline[9]` / `aggTrades` `buyerIsMaker`). Never report CVD/absorption readings when provenance is `UNAVAILABLE`!',
    competingConventions:
      'Tick-rule methods infer buyer-initiated trades via uptick/downtick price ticks; Binance Spot/Futures feeds expose exact exchange-recorded taker buyer flag (`!m`).',
    commonMisinterpretations: [
      'Assuming positive CVD alone must push price higher (negative price response to positive CVD often means passive ask wall absorption!).',
    ],
    limitations: [
      'CVD reflects ONLY executed aggressive taker volume on the connected venue—spot ETF flows, OTC blocks, or cross-exchange arbitrage hedges stay hidden off-feed.',
    ],
    relatedEntryIds: ['vof-volume-provenance', 'vof-footprint-aggtrades', 'ind-volume-suite-obv-mfi-cvd-delta'],
    relatedIndicatorIds: ['cvd', 'bardelta'],
    sourceIds: ['src_mevo_orderflow', 'src_binance_api', 'src_databento_schemas'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'vof-footprint-aggtrades',
    domain: 'volume_order_flow',
    specialistRoles: ['volume_order_flow_specialist'],
    title: 'Footprint Clusters (`aggTrades` `buyerIsMaker`), Diagonal Imbalances & Completeness Gates',
    summary:
      'MEVO Footprint groups verified `aggTrades` into adaptive price ticks (`resolveFootprintTickStep`), classifying taker buys (`!buyerIsMaker`) vs sells, detecting 3:1 diagonal imbalances, and tagging `complete`/`partial`/`unavailable`.',
    conceptExplanation:
      'A Footprint chart inspects inside individual candles by tabulating executed Bid-side (`taker sell`) vs Ask-side (`taker buy`) volume per price tick. Diagonal comparisons (`Ask[level] >= 3 * Bid[level - step]` when both legs are active) reveal aggressive directional auction sweeps, and 3+ consecutive stacked imbalances flag institutional drive zones.',
    aliases: ['footprint', 'aggTrades', 'buyerIsMaker', 'diagonal imbalance', 'stacked imbalance'],
    keywords: ['footprint', 'aggTrades', 'buyerIsMaker', 'diagonal', '3:1', 'imbalance', 'stacked', 'completeness'],
    mevoImplementationNotes:
      'Implemented in `src/engine/orderflow/footprint.ts`: maps `m === false` (`!buyerIsMaker`) -> Ask/Taker Buy and `m === true` -> Bid/Taker Sell. Explicitly exposes data honesty status (`complete`, `partial`, `unavailable`) if `aggTrades` backfill covers only recent bars.',
    competingConventions:
      'Standard Bid×Ask diagonal ratio threshold is `300%` (3:1) with minimum volume filter to suppress thin decimal-tick noise.',
    commonMisinterpretations: [
      'Treating a `partial` or `unavailable` footprint window as complete historical tick coverage.',
    ],
    limitations: [
      'REST `aggTrades` pagination limits restrict deep multi-week tick footprint retrieval compared to OHLCV klines.',
    ],
    relatedEntryIds: ['vof-volume-provenance', 'vof-cvd-bar-delta-absorption'],
    sourceIds: ['src_mevo_orderflow', 'src_binance_api'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'vof-dom-l2-binance-sync',
    domain: 'volume_order_flow',
    specialistRoles: ['volume_order_flow_specialist'],
    title: 'L2 DOM Liquidity Engine & Binance Depth Sequence Sync (`lastUpdateId` / `pu`)',
    summary:
      'MEVO L2 Depth maintains synchronized bid/ask walls, detects crossed-book anomalies, and honors Spot (`U <= id+1 <= u`) vs Futures (`pu === lastUpdateId`) sequence rules—without claiming fake live quotes when disconnected.',
    conceptExplanation:
      'Level 2 Order Book displays resting limit liquidity sizes aggregated by price tier (e.g., `10, 25, 50, 100 bps` cumulative depth bands). Because REST snapshots and WebSocket depth deltas race asynchronously, correct synchronization drops stale deltas before `snapshot.lastUpdateId`, validates the bridging delta cleanly, enforces contiguous `u`/`pu` sequencing afterward, and auto-resyncs on crossed books (`bestBid >= bestAsk`) or sequence gaps.',
    aliases: ['dom', 'order book', 'l2 depth', 'lastUpdateId', 'binance depth sync', 'spoofing limits'],
    keywords: ['dom', 'order book', 'l2', 'lastUpdateId', 'pu', 'crossed book', 'resync', 'depth bands', 'spoofing'],
    mevoImplementationNotes:
      'Implemented in `BinanceOrderBookEngine` (`src/engine/orderflow/domEngine.ts`). Never fabricate resting L2 liquidity when WebSocket streams are offline or running in offline mode—report DOM state as unavailable/stale.',
    competingConventions:
      'Spot WS uses `U <= lastUpdateId + 1 <= u` and `firstUpdateId === prev + 1`; Futures USD-M/COIN-M uses `U <= lastUpdateId <= u` and `pu === prev_u`.',
    commonMisinterpretations: [
      'Assuming displayed L2 limit walls cannot be canceled ("spoofed") right before price touches them.',
      'Treating resting L2 walls as containing hidden iceberg reserve sizes or off-exchange OTC dark liquidity.',
    ],
    limitations: [
      'L2 lacks individual order queue position (L3 MBO) and cannot observe resting stop-market triggers.',
    ],
    relatedEntryIds: ['vof-volume-provenance', 'ms-liquidity-sweeps-eqh-eql'],
    sourceIds: ['src_mevo_orderflow', 'src_binance_api', 'src_databento_schemas'],
    lastUpdated: '2026-12-27',
  },
];
