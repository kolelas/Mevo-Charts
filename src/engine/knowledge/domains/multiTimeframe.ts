import type { KnowledgeEntry } from '../types.ts';

export const MULTI_TIMEFRAME_ENTRIES: KnowledgeEntry[] = [
  {
    id: 'mtf-top-down-bias-trigger',
    domain: 'multi_timeframe',
    specialistRoles: ['multi_timeframe_specialist', 'market_structure_specialist'],
    title: 'Top-Down Multi-Timeframe Workflow (HTF Bias, Mid-TF Location, LTF Execution)',
    summary:
      'Effective MTF analysis anchors directional bias and major liquidity zones on a 4x–6x higher timeframe (e.g., 1D/4H) while timing precision entries and tighter invalidation on execution timeframes (e.g., 15m/1H).',
    conceptExplanation:
      'Single-timeframe charts obscure whether a clean 15m bull flag is breaking straight into major 1D overhead supply or aligning with a fresh 4H higher-low bounce. Standard top-down framing keeps timeframe spacing ~4x–6x apart (e.g., Daily -> 4H -> 15m, or 4H -> 1H -> 5m) so the context layer provides genuine structural perspective without diluting actionable execution.',
    aliases: ['multi timeframe', 'mtf', 'top down analysis', 'htf bias', 'ltf entry', 'higher timeframe'],
    keywords: ['mtf', 'multi-timeframe', 'top-down', 'htf', 'ltf', 'bias', 'location', 'trigger', 'fractal'],
    mevoImplementationNotes:
      'MEVO supports timeframe switching across `1m`..`1W` via verified Binance archival pipelines (`server/binanceArchive`). Remember intraday session cycles vs higher-timeframe daily/weekly structure when coaching entries.',
    competingConventions:
      'Elder Triple Screen and SMC Top-Down both enforce ~4–6× timeframe stepping (`W/D/4H` for swing; `4H/1H/15m` for intraday; `1H/15m/1m` for scalps).',
    commonMisinterpretations: [
      'Stacking overly tight adjacent timeframes (`15m` vs `20m` vs `30m`) expecting independent confirmation.',
      'Reversing higher-timeframe swing bias instantly upon one opposing `5m` CHoCH.',
    ],
    limitations: [
      'Lower timeframes experience multiple internal reversals before an HTF structural swing completes.',
    ],
    relatedEntryIds: ['mtf-anti-lookahead-sync', 'ms-bos-choch-mss', 'ta-false-signals-horizon-alignment'],
    sourceIds: ['src_cmt_bok', 'src_cme_education', 'src_tradingview_pine'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'mtf-anti-lookahead-sync',
    domain: 'multi_timeframe',
    specialistRoles: ['multi_timeframe_specialist', 'strategy_research_specialist'],
    title: 'Closed-Bar HTF Alignment & Preventing Lookahead Leakage Across Timeframes',
    summary:
      'Never project an unfinished or future-closing HTF bar onto earlier LTF bars (`15m` at 10:15 must NOT read the `4H` close finalized at 12:00!). Align strictly to the latest closed HTF bar.',
    conceptExplanation:
      'The single deadliest hidden bug in multi-timeframe indicators and backtests is alignment lookahead bias: joining `15m` candle `[10:00..10:15]` to the `4H` bar keyed at `08:00` whose `Close`, `High`, and `RSI(4H)` are unknown until `12:00`! Rigorous causal synchronization exposes ONLY the prior completed HTF bar (`closeTime <= ltfBar.closeTime`) or builds an incremental intrabar rolling snapshot solely from already-closed LTF ticks.',
    aliases: ['lookahead bias', 'htf repainting', 'closed bar confirmation', 'request.security', 'mtf alignment'],
    keywords: ['lookahead', 'repainting', 'htf alignment', 'closed bar', 'request.security', 'leakage', 'synchronization'],
    mevoImplementationNotes:
      'Matches `docs/MEVO_SCRIPT_SPEC.md` and TradingView `barmerge.lookahead_off` discipline (`closeTime <= activeBarCloseTime`).',
    competingConventions:
      'Backtest platforms like TradingView default `lookahead_off` safely ONLY in newer Pine versions when indexing `[1]` inside non-offset series; misconfigured `lookahead_on` creates textbook backtest miracles that collapse immediately live.',
    commonMisinterpretations: [
      'Using current day Daily High/Low in `15m` historical backtests as if traders knew the final Daily extreme at 09:30.',
    ],
    limitations: [
      'Causal HTF lag waits until the HTF candle actually closes, delaying confirmation on structural turns.',
    ],
    relatedEntryIds: ['strat-causal-execution-next-open', 'ind-mevo-script-execution', 'mtf-top-down-bias-trigger'],
    sourceIds: ['src_tradingview_pine', 'src_lopez_prado_afml', 'src_mevo_quant_strategy'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'mtf-session-cycles-dst',
    domain: 'multi_timeframe',
    specialistRoles: ['multi_timeframe_specialist', 'volume_order_flow_specialist'],
    title: 'Global Trading Sessions (Asia, London, New York), Overlap & DST Awareness',
    summary:
      'MEVO models Asia (00:00–09:00 UTC), London (`Europe/London` 08:00–16:30 DST-safe), New York Equity/Cash (`America/New_York` 09:30–16:00 DST-safe), and the high-liquidity London-NY overlap.',
    conceptExplanation:
      'Institutional liquidity, spread tightness, and directional breakouts follow deterministic intraday participation waves tied to local cash/futures desks—which shift by 1 hour vs UTC whenever UK (`BST`) or US (`EDT`) Daylight Saving transitions occur (on non-identical dates in March/November!). Asia frequently establishes tighter balance ranges often swept or expanded at London open, followed by peak two-way volume and macro releases during the London-New York overlap.',
    aliases: ['trading sessions', 'london session', 'new york open', 'asia range', 'dst', 'london ny overlap'],
    keywords: ['session', 'asia', 'london', 'new york', 'overlap', 'dst', 'timezone', 'liquidity window'],
    mevoImplementationNotes:
      'Verified in `src/engine/sessions.ts`: `computeSessionOverlays` uses native `Intl.DateTimeFormat` for `Europe/London` and `America/New_York` so historical DST shifts remain accurate year-round without hardcoded UTC hour offsets.',
    competingConventions:
      'CME futures RTH opens at 08:30 CT (09:30 ET), matching US equity open, whereas FX spot desks track 08:00 NY fix/open alongside 08:00 London.',
    commonMisinterpretations: [
      'Hardcoding UTC `13:30` for US Cash Open year-round and drifting 1 hour off during winter EST (`14:30 UTC`).',
    ],
    limitations: [
      'Crypto trades 24/7 globally so weekend Asian/US gaps behave differently than equity market closes—liquidity drops sharply on weekends without traditional CME circuit closes.',
    ],
    relatedEntryIds: ['vof-tpo-amt-initial-balance', 'vof-vwap-vs-ema'],
    sourceIds: ['src_mevo_quant_strategy', 'src_cme_education'],
    lastUpdated: '2026-12-27',
  },
];
