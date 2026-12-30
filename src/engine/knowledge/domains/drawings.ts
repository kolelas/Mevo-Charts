import type { KnowledgeEntry } from '../types.ts';

export const DRAWING_ENTRIES: KnowledgeEntry[] = [
  {
    id: 'draw-catalog-families-overview',
    domain: 'drawings',
    specialistRoles: ['drawing_annotation_specialist'],
    title: 'MEVO Drawing Catalog Architecture (82 Implemented Tools Across 8 Families)',
    summary:
      'MEVO Charts implements 82 interactive drawing primitives across Lines, Channels, Pitchforks/Gann, Fibonacci, Shapes, Patterns/Waves, Annotations/Rulers, and Volume/Risk Position tools (89 toolbox entries including 7 general controls).',
    conceptExplanation:
      'Every drawing primitive in `src/engine/drawings/catalog.ts` carries an exact coordinate anchor count, coordinate geometry model, interactive hit-testing, and serialization format. Tools span 1-anchor markers (`hline`, `vline`, `text`, `callout`, `anchored_vwap`, `anchored_vp`), 2-anchor directional vectors (`trend`, `ray`, `fib`, `fixed_range_vp`, `measure`), and 3+ anchor multi-point structures (`parallel_channel`, `pitchfork`, `fib_proj`, `head_shoulders`, `elliott_impulse`, `xabcd_pattern`).',
    aliases: ['drawing tools', 'drawing catalog', 'annotations', 'chart drawings'],
    keywords: ['drawing', 'catalog', '82', 'trendline', 'channel', 'fib', 'pitchfork', 'pattern', 'risk reward', 'anchored_vp', 'fixed_range_vp'],
    mevoImplementationNotes:
      'Verified in `src/engine/drawings/catalog.ts`, `geometry.ts`, and `renderer.ts`: all 82 catalog tools are implemented (80 geometry/rendering drawing & measure tools + `cursor` and `eraser` mode tools), plus 7 general toolbox controls (`DRAWING_TOOLBOX_ENTRIES` = 89). Do not invent unimplemented drawing primitives outside `DRAWING_TOOL_CATALOG`.',
    competingConventions:
      'Terminal layouts group Gann/Fibonacci together; TradingView separates Elliott/Harmonics—MEVO unifies all 82 under canonical tool IDs accessible both in the Left Drawing Rail and AI tool calls.',
    commonMisinterpretations: [
      'Confusing static drawing overlays (`fixed_range_vp`, `anchored_vp`, `anchored_vwap`) with live indicator study series in `IND_CATALOG`.',
    ],
    limitations: [
      'AI programmatic `add_drawing` requires explicit time/price anchors or structural `swingPair` / `levelMode` inference resolved causally against loaded chart bars.',
    ],
    relatedEntryIds: ['draw-lines-channels-geometry', 'draw-fibonacci-ote-extensions', 'draw-ai-swing-pair-anchoring'],
    relatedDrawingTools: ['trend', 'ray', 'hline', 'parallel_channel', 'fib', 'pitchfork', 'long_pos', 'short_pos', 'anchored_vwap', 'fixed_range_vp'],
    sourceIds: ['src_mevo_drawings', 'src_investopedia_ta'],
    lastUpdated: '2026-12-30',
  },
  {
    id: 'draw-lines-channels-geometry',
    domain: 'drawings',
    specialistRoles: ['drawing_annotation_specialist', 'price_action_specialist'],
    title: 'Trendlines, Rays, Extended Lines & Channels — Linear vs Log Scale Geometry',
    summary:
      'Trendlines connect 2 structural anchors in `(timestamp, price)` space; switching between linear and logarithmic price scales preserves anchor points while curving or straightening diagonal projections.',
    conceptExplanation:
      'An ascending support trendline connects two confirmed higher swing lows (`swingPair: "last_two_lows"`); a descending resistance trendline connects two confirmed lower swing highs (`"last_two_highs"`). Channels (`parallel_channel`, `disjoint_channel`, `regression_trend`) project parallel supply/demand boundaries across swinging trends. Critically, a straight diagonal line drawn on linear price scale represents constant dollar change per bar, whereas a straight diagonal on logarithmic scale represents constant percentage compound growth rate.',
    aliases: ['trendline', 'ray', 'parallel channel', 'regression channel', 'log scale trendline', 'hline'],
    keywords: ['trendline', 'ray', 'channel', 'parallel', 'regression', 'log scale', 'linear scale', 'swing lows', 'swing highs'],
    mevoImplementationNotes:
      'MEVO supports `trendline`, `ray`, `info_line`, `extended_line`, `trend_angle`, `hline`, `hray`, `vline`, `cross_line`, `parallel_channel`, `regression_trend`, `flat_channel`, and `disjoint_channel`. Anchors bind to `(time, price)` timestamps so zooming/panning keeps geometry exact.',
    competingConventions:
      'Some chartists anchor trendlines strictly on candle bodies (closes) vs extreme wicks; keep anchor selection consistent across a chart rather than cherry-picking wicks selectively.',
    commonMisinterpretations: [
      'Overfitting a diagonal line across arbitrary mid-bar closes after only 1 touch.',
      'Comparing multi-year crypto/equity linear trendline breaks without inspecting logarithmic percentage-rate slope.',
    ],
    limitations: [
      '2-point lines establish merely a candidate slope; structural reliability only improves upon a 3rd reactive touch.',
    ],
    relatedEntryIds: ['draw-ai-swing-pair-anchoring', 'ta-support-resistance-polarity', 'ms-causal-swings-hh-hl'],
    relatedDrawingTools: ['trend', 'trendline', 'ray', 'extended_line', 'parallel_channel', 'regression_trend', 'hline'],
    sourceIds: ['src_mevo_drawings', 'src_cmt_bok', 'src_investopedia_ta'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'draw-fibonacci-ote-extensions',
    domain: 'drawings',
    specialistRoles: ['drawing_annotation_specialist', 'market_structure_specialist'],
    title: 'Fibonacci Retracements, ICT OTE Zone & Trend-Based Extensions',
    summary:
      'MEVO Fib tools ship built-in presets (`fib_std`, `fib_ote` 0.618–0.786, `fib_ext_std` 1.272–2.618) measuring pullback depth and extension symmetry from structural impulse anchors.',
    conceptExplanation:
      'Fibonacci Retracement (`fib`, 2 points) partitions a completed impulse swing `[Start -> End]` into proportional pullback ratios (`0.236, 0.382, 0.5, 0.618, 0.786`). The ICT Optimal Trade Entry (`fib_ote`) template concentrates on the deep discount/premium zone (`0.618, 0.705, 0.786`). Trend-Based Fib Extension (`fib_ext`, 3 points: Origin -> Impulse Peak -> Pullback Low) projects upside/downside target symmetry (`1.0, 1.272, 1.618, 2.618`).',
    aliases: ['fibonacci', 'fib retracement', 'ote', 'optimal trade entry', 'fib extension', 'golden ratio'],
    keywords: ['fib', 'fibonacci', 'retracement', '0.618', '0.5', '0.705', '0.786', 'ote', 'extension', '1.618'],
    mevoImplementationNotes:
      'Verified in `src/engine/drawings/catalog.ts`: `BUILTIN_FIB_TEMPLATES` includes `fib_std` (0, 0.236, 0.382, 0.5, 0.618, 0.786, 1.0, 1.272, 1.618), `fib_ote` (0, 0.5, 0.618, 0.705, 0.786, 1.0), and `fib_ext_std` (0, 0.618, 1.0, 1.272, 1.618, 2.618). Supports `fib`, `fib_ext`, `fib_channel`, `fib_time`, `fib_spiral`, `fib_arc`, `fib_wedge`.',
    competingConventions:
      'Swing direction (`Low -> High` vs `High -> Low`) swaps `0%` and `100%` labels; verify whether `0.618` tracks 61.8% retracement from the peak or 38.2% pullback.',
    commonMisinterpretations: [
      'Treating 0.618 as an automatic bounce level without confluent S/R, FVG, or structure.',
    ],
    limitations: [
      'Multiple overlapping swings yield dense horizontal ratios where almost any price looks close to "some Fib level" (confirmation bias).',
    ],
    relatedEntryIds: ['draw-ai-swing-pair-anchoring', 'ms-order-blocks-sd-zones'],
    relatedDrawingTools: ['fib', 'fib_ext', 'fib_channel'],
    sourceIds: ['src_mevo_drawings', 'src_investopedia_ta'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'draw-pitchforks-and-gann',
    domain: 'drawings',
    specialistRoles: ['drawing_annotation_specialist'],
    title: 'Andrews Pitchfork, Schiff / Modified Schiff Forks & Gann Geometry',
    summary:
      'Three-point Pitchforks bisect median equilibrium paths across alternating A-B-C pivots; Schiff and Modified Schiff adjust steep slopes by translating the origin midpoint.',
    conceptExplanation:
      'Andrews Pitchfork anchors Point A at a trend origin and Points B/C at the ensuing impulse peak and retracement trough, drawing a central Median Line from A through the B-C midpoint plus parallel upper/lower tines. When Point B-C swings steeply, standard Pitchfork slopes become unrealistically vertical—Schiff adjusts A vertically halfway toward B, while Modified Schiff moves A to the exact midpoint of A-B (matching a normal channel slope).',
    aliases: ['pitchfork', 'andrews pitchfork', 'schiff', 'modified schiff', 'gann box', 'gann fan'],
    keywords: ['pitchfork', 'andrews', 'schiff', 'modified schiff', 'median line', 'gann', 'tines'],
    mevoImplementationNotes:
      'MEVO supports `pitchfork`, `schiff_pitchfork`, `mod_schiff_pitchfork`, `inside_pitchfork`, plus `gann_box`, `gann_square`, `gann_square_fixed`, and `gann_fan`.',
    competingConventions:
      'Roger Babson / Alan Andrews median-line probability heuristic posits price returns toward the median line frequently ONLY when anchored to clear alternating swing pivots.',
    commonMisinterpretations: [
      'Using Gann fixed-angle fans without calibrated price-to-bar aspect lock (zooming visually distorts naive geometric angles unless `price/bar` ratio is locked).',
    ],
    limitations: [
      '3-anchor placement sensitivity causes wide divergence if Pivot A/B/C picks even slightly different candles.',
    ],
    relatedEntryIds: ['draw-lines-channels-geometry'],
    relatedDrawingTools: ['pitchfork', 'schiff_pitchfork', 'mod_schiff_pitchfork', 'gann_fan', 'gann_box'],
    sourceIds: ['src_mevo_drawings', 'src_cmt_bok'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'draw-advanced-patterns-waves',
    domain: 'drawings',
    specialistRoles: ['drawing_annotation_specialist', 'price_action_specialist'],
    title: 'Multi-Point Harmonics, Elliott Waves, Anchored VP/VWAP & R:R Planners',
    summary:
      'MEVO includes multi-anchor XABCD/Elliott pattern templates, Anchored Volume Profile (`anchvp`), Anchored VWAP (`anchvwap`), and interactive Long/Short Risk-Reward Position boxes.',
    conceptExplanation:
      'Multi-point charting tools (`xabcd`, `cypher`, `elliott_impulse`, `elliott_corr`, `head_shoulders`, `triangle_pat`) structure multi-leg wave hypotheses cleanly on-canvas. `long_pos` and `short_pos` render entry, stop-loss, profit-target, and automatic R:R ratio callouts directly over chart bars. `anchvp` and `anchvwap` let traders pin volume-weighted fair value or node distributions from any structural inflection candle forward.',
    aliases: ['long position', 'short position', 'risk reward tool', 'elliott wave', 'harmonic pattern', 'anchored vp drawing'],
    keywords: ['xabcd', 'elliott', 'head_shoulders', 'anchvp', 'anchvwap', 'long_pos', 'short_pos', 'risk reward', 'measure'],
    mevoImplementationNotes:
      'Verify anchor counts in `DRAWING_TOOL_CATALOG`: `anchvwap` (1 point), `anchvp` (2 points start/end range), `long_pos`/`short_pos` (2–3 entry/stop/target points), `abcd` (4), `xabcd`/`cypher`/`head_shoulders` (5–7).',
    competingConventions:
      'Elliott Wave counts suffer famous subjectivity; always treat wave counts as conditional hypotheses invalidated when Wave 4 overlaps Wave 1 territory or Wave 2 breaks Wave 1 origin.',
    commonMisinterpretations: [
      'Confusing `long_pos`/`short_pos` visual planner boxes with live broker order execution (MEVO executes research planning, not live brokerage trades).',
    ],
    limitations: [
      'Multi-point pattern tools do not automatically enforce Fibonacci ratio tolerances unless checked manually.',
    ],
    relatedEntryIds: ['draw-catalog-families-overview', 'vof-volume-profile-poc-va', 'strat-risk-sizing-drawdowns'],
    relatedDrawingTools: ['long_pos', 'short_pos', 'anchvp', 'anchored_vwap', 'anchvwap', 'elliott_impulse', 'xabcd', 'xabcd_pattern'],
    sourceIds: ['src_mevo_drawings', 'src_cmt_bok'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'draw-ai-swing-pair-anchoring',
    domain: 'drawings',
    specialistRoles: ['drawing_annotation_specialist', 'market_structure_specialist'],
    title: 'Conversational AI Drawing Resolution (`swingPair`, `levelMode` & Clarification)',
    summary:
      'MEVO resolves structural drawing instructions via explicit `swingPair` (`last_two_lows`, `last_two_highs`, `latest_impulse`) and triggers clarification when target swings are ambiguous.',
    conceptExplanation:
      'When a user instructs MEVO AI to draw a trendline between the last two confirmed swing lows and explain why they matter, MEVO invokes causal swing discovery (`swingPair: "last_two_lows"`), rejects unconfirmed forming extremes, anchors the drawing object onto the chart, verifies the resulting ledger item, and combines chart observation with knowledge explanations. Conversely, if a request is underspecified (e.g., "draw a trendline" without specifying highs vs lows or support vs resistance), MEVO uses clarification-only tools (`inspect_chart_state`, `ask_clarification`) preserving the original intent until resolved.',
    aliases: ['swingPair', 'draw trendline swing lows', 'draw fib', 'ambiguous drawing request'],
    keywords: ['swingPair', 'last_two_lows', 'last_two_highs', 'latest_impulse', 'levelMode', 'clarification', 'add_drawing'],
    mevoImplementationNotes:
      'Implemented in `server/aiTools.ts` (`add_drawing` schema with `swingPair`, `levelMode`) and `src/engine/ai/chatActions.ts`. Pairs seamlessly with `MEVO_CLARIFICATION_TOOLS` for ambiguity recovery.',
    competingConventions:
      'Supports both direct price/bar coordinates and natural-language structural anchors.',
    commonMisinterpretations: [
      'Guessing "swing highs" silently when a prompt ambiguously asks for "a trendline on the chart".',
    ],
    limitations: [
      'Requires enough closed historical bars on-screen for at least two causal swings to exist.',
    ],
    relatedEntryIds: ['ms-causal-swings-hh-hl', 'draw-lines-channels-geometry'],
    relatedDrawingTools: ['trend', 'trendline', 'fib', 'hline'],
    sourceIds: ['src_mevo_drawings', 'src_mevo_indicators'],
    lastUpdated: '2026-12-27',
  },
];
