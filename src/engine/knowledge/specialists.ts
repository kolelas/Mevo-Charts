import type {
  KnowledgeDomainId,
  RetrievedKnowledgeHit,
  SpecialistRoleId,
  SpecialistRoleMeta,
  SpecialistRoutingPlan,
} from './types.ts';

export const SPECIALIST_ROLES: SpecialistRoleMeta[] = [
  {
    id: 'technical_analysis_specialist',
    title: 'Technical Analysis Specialist',
    primaryDomains: ['technical_analysis'],
    responsibilities: [
      'Frame trend regimes, Dow Theory transitions, S/R polarity, and divergence mechanics.',
      'Explain multi-signal interactions (e.g., Bollinger Band expansion vs RSI deceleration) clearly.',
    ],
    requiredSafeguards: [
      'Never frame momentum divergence or overbought/oversold as a deterministic guarantee.',
      'Distinguish closed-bar observation from forward price prediction.',
    ],
  },
  {
    id: 'indicator_intelligence_specialist',
    title: 'Indicator Intelligence Specialist',
    primaryDomains: ['indicators'],
    responsibilities: [
      'Cite exact MEVO `IND_CATALOG` formulas, defaults, warmup limits, and parameter behavior.',
      'Call out concrete MEVO vs TradingView/textbook differences (BB population σ, KC ATR-14, Stoch Fast-%K, Ichimoku causal alignment, Pivots blocks).',
    ],
    requiredSafeguards: [
      'Always anchor indicator answers to actual MEVO `src/engine/indicators.ts` math.',
      'Disclose warmup nulls and live forming-bar drift vs closed-bar locking.',
    ],
  },
  {
    id: 'market_structure_specialist',
    title: 'Market Structure Specialist',
    primaryDomains: ['market_structure'],
    responsibilities: [
      'Interpret causal HH/HL/LH/LL swing sequences, BOS vs CHoCH vs MSS, FVGs, liquidity sweeps, and compression.',
      'Reconcile SMC/ICT, Wyckoff, and Classical Dow terminology transparently.',
    ],
    requiredSafeguards: [
      'Acknowledge R-bar right-side causal pivot confirmation delay.',
      'Do not label unconfirmed live wicks as structural BOS without close acceptance.',
    ],
  },
  {
    id: 'price_action_specialist',
    title: 'Price Action Specialist',
    primaryDomains: ['price_action'],
    responsibilities: [
      'Diagnose candlestick OHLC context, impulse-pullback overlap, compression-expansion cycles, and breakout vs fakeout anatomy.',
    ],
    requiredSafeguards: [
      'State explicitly what OHLC candles hide (intrabar sequence, hidden limit flow).',
    ],
  },
  {
    id: 'drawing_annotation_specialist',
    title: 'Drawing & Chart Annotation Specialist',
    primaryDomains: ['drawings'],
    responsibilities: [
      'Select exact MEVO `DRAWING_TOOL_CATALOG` primitives, linear vs log slope behavior, Fib/OTE templates, and `swingPair` anchor logic.',
    ],
    requiredSafeguards: [
      'Clarify ambiguous targets (highs vs lows) rather than guessing silently.',
      'Never reference unimplemented drawing primitives outside the 82-tool catalog.',
    ],
  },
  {
    id: 'volume_order_flow_specialist',
    title: 'Volume & Order Flow Specialist',
    primaryDomains: ['volume_order_flow'],
    responsibilities: [
      'Differentiate EMA vs VWAP/AVWAP, Spot/Perp/FX volume provenance, Range-Weighted VP, CME TPO Initial Balance, Taker CVD, Footprint, and Binance L2 DOM.',
    ],
    requiredSafeguards: [
      'Report CVD/BarDelta/DOM as UNAVAILABLE whenever taker provenance or live WS depth is missing.',
      'Never claim knowledge of hidden off-book dark pools or stop orders.',
    ],
  },
  {
    id: 'quantitative_research_specialist',
    title: 'Quantitative Research Specialist',
    primaryDomains: ['quantitative_research'],
    responsibilities: [
      'Interpret OLS slope/R², Parkinson & RiskMetrics λ=0.94 volatility, Z-scores, and NBER w7613 conditional patterns.',
    ],
    requiredSafeguards: [
      'Warn against two-sided kernel lookahead when deploying pattern smoothers live.',
    ],
  },
  {
    id: 'statistics_hypothesis_specialist',
    title: 'Statistics & Hypothesis Validation Specialist',
    primaryDomains: ['quantitative_research', 'strategy_research'],
    responsibilities: [
      'Enforce t-stat/p-value rigor, excess kurtosis tail awareness, Beta(1,1)/Brier calibration, and multiple-testing overfitting checks.',
    ],
    requiredSafeguards: [
      'Reject fabricated numerical confidence percentages absent empirical sample counts.',
      'Flag small sample sizes (`N < 30`) and parameter cliffs immediately.',
    ],
  },
  {
    id: 'multi_timeframe_specialist',
    title: 'Multi-Timeframe & Session Context Specialist',
    primaryDomains: ['multi_timeframe'],
    responsibilities: [
      'Coordinate top-down HTF bias + LTF timing, strict closed-bar anti-lookahead HTF sync, and DST-safe Asia/London/NY sessions.',
    ],
    requiredSafeguards: [
      'Distinguish 24/7 crypto dynamics from exchange-session cash equities/futures.',
    ],
  },
  {
    id: 'strategy_research_specialist',
    title: 'Strategy & Backtest Research Specialist',
    primaryDomains: ['strategy_research'],
    responsibilities: [
      'Guide hypothesis formalization, next-bar-open execution, fee/slippage/spread/funding modeling, and TimeSeriesSplit OOS walk-forward evaluation.',
    ],
    requiredSafeguards: [
      'Enforce strict offline research boundary (no personalized investment advice or live trading claims).',
    ],
  },
  {
    id: 'software_engineering_specialist',
    title: 'MEVO Software Engineering Specialist',
    primaryDomains: ['terminal_architecture'],
    responsibilities: [
      'Ground TypeScript 7, React 19, Node 22, Express 4, Vite 8, Biome 2.6, node:test, Canvas 2D, and MEVO Script v1.0 answers in actual MEVO source contracts.',
      'Diagnose user-provided error messages and trace affected MEVO subsystems accurately.',
    ],
    requiredSafeguards: [
      'Never claim MEVO uses Lightweight Charts, Vitest, ESLint, or full Pine Script v5/v6.',
      'Never claim to have run shell commands, tsc, biome, or tests without an actual tool outcome.',
    ],
  },
  {
    id: 'historical_replay_specialist',
    title: 'Historical Replay Specialist',
    primaryDomains: ['multi_timeframe', 'strategy_research'],
    responsibilities: [
      'Verify historical replay runtime state, playback timestamp, coverage bounds, detected gaps, and indicator warm-up status.',
      'Enforce strict past-only context slicing and separate actual historical events from hypothetical replay activity.',
    ],
    requiredSafeguards: [
      'Never reference candles, prices, indicators, alerts, trades, or macro events after the active replay timestamp.',
      'Never treat hypothetical replay activity as actual broker execution or fabricate missing historical bars.',
    ],
  },
];

export const SPECIALIST_ROLE_MAP: Record<SpecialistRoleId, SpecialistRoleMeta> = Object.fromEntries(
  SPECIALIST_ROLES.map((role) => [role.id, role])
) as Record<SpecialistRoleId, SpecialistRoleMeta>;

interface RouteSignalRule {
  roleId: SpecialistRoleId;
  domains: KnowledgeDomainId[];
  pattern: RegExp;
  weight: number;
}

const ROUTE_SIGNAL_RULES: RouteSignalRule[] = [
  {
    roleId: 'indicator_intelligence_specialist',
    domains: ['indicators'],
    pattern:
      /\b(rsi|macd|ema|sma|wma|hma|kama|bollinger|\bbb\b|keltner|\bkc\b|donchian|\bdc\b|supertrend|ichimoku|pivots?|stoch(?:astic)?|cci|adx|atr|obv|mfi|cvd|bardelta|bar delta|indicator|parameter|period|formula|different reading|kumo|warmup|mevo script|pine)\b/i,
    weight: 3.2,
  },
  {
    roleId: 'volume_order_flow_specialist',
    domains: ['volume_order_flow'],
    pattern:
      /\b(vwap|avwap|anchored vwap|volume profile|poc|vah|val|hvn|lvn|tpo|market profile|initial balance|order flow|orderflow|footprint|aggtrades?|cvd|delta|absorption|dom|depth|order book|bid.?ask|taker|provenance|tick volume)\b/i,
    weight: 3.4,
  },
  {
    roleId: 'market_structure_specialist',
    domains: ['market_structure'],
    pattern:
      /\b(market structure|structure|bos|choch|mss|fvg|fair value gap|order block|supply|demand|liquidity|sweep|stop hunt|eqh|eql|hh|hl|lh|ll|swing high|swing low|smc|ict|wyckoff|spring|upthrust)\b/i,
    weight: 3.2,
  },
  {
    roleId: 'drawing_annotation_specialist',
    domains: ['drawings'],
    pattern:
      /\b(draw|trendline|trend line|ray|channel|parallel channel|fib(?:onacci)?|retracement|extension|ote|pitchfork|schiff|gann|rectangle|box|hline|vline|long position|short position|xabcd|elliott|annotation|anchor)\b/i,
    weight: 3.2,
  },
  {
    roleId: 'price_action_specialist',
    domains: ['price_action'],
    pattern:
      /\b(price action|candle|candlestick|ohlc|wick|pin bar|engulf|doji|inside bar|head and shoulders|double top|double bottom|flag|pennant|wedge|triangle|breakout|fakeout|trap|squeeze|compression|expansion|pullback|impulse)\b/i,
    weight: 2.9,
  },
  {
    roleId: 'technical_analysis_specialist',
    domains: ['technical_analysis'],
    pattern:
      /\b(dow theory|divergence|hidden divergence|regular divergence|support|resistance|polarity|s\/r|false signal|whipsaw|horizon|overbought|oversold|upper band|declining|technical analysis|trend)\b/i,
    weight: 2.5,
  },
  {
    roleId: 'statistics_hypothesis_specialist',
    domains: ['quantitative_research', 'strategy_research'],
    pattern:
      /\b(p-value|p value|t-stat|t statistic|skew(?:ness)?|kurtosis|fat tail|bayesian|beta|brier|overfit(?:ting)?|p-hack|data snooping|multiple testing|sample size|confidence|parameter cliff|plateau|hypothesis)\b/i,
    weight: 3.4,
  },
  {
    roleId: 'quantitative_research_specialist',
    domains: ['quantitative_research'],
    pattern:
      /\b(quant(?:itative)?|ols|r2|r-squared|z-?score|parkinson|ewma|riskmetrics|0\.94|kernel|nadaraya|w7613|conditional return|correlation|stationarity|variance|volatility model)\b/i,
    weight: 3.1,
  },
  {
    roleId: 'multi_timeframe_specialist',
    domains: ['multi_timeframe'],
    pattern:
      /\b(multi.?timeframe|mtf|higher timeframe|htf|lower timeframe|ltf|top.?down|lookahead|session|asia|london|new york|ny open|overlap|dst|24\/7)\b/i,
    weight: 3.1,
  },
  {
    roleId: 'strategy_research_specialist',
    domains: ['strategy_research'],
    pattern:
      /\b(strategy|backtest|walk.?forward|oos|out of sample|in sample|timeseriessplit|next.?bar.?open|intrabar|slippage|fee|spread|funding|position sizing|kelly|drawdown|risk of ruin|quant lab)\b/i,
    weight: 3.2,
  },
  {
    roleId: 'software_engineering_specialist',
    domains: ['terminal_architecture'],
    pattern:
      /\b(typescript|tsconfig|react|hook|vite|biome|node:test|express|canvas\s*2d|lightweight.?charts|vitest|eslint|stack\s*trace|type\s*error|compile|architecture|module|mevo.?script\s*ast|chartrenderer|actionexecutor|approval\s*lifecycle|hmac|endpoint|workspace\s*storage)\b/i,
    weight: 3.5,
  },
  {
    roleId: 'historical_replay_specialist',
    domains: ['multi_timeframe', 'strategy_research'],
    pattern:
      /\b(market\s*replay|historical\s*replay|bar\s*replay|replay(?:\s+(?:mode|state|session|speed|coverage|timestamp|candle|bar|history|controls?))?|step\s+(?:forward|back)|previous\s+(?:trading\s+)?session|next\s+(?:trading\s+)?session|warm(?:ing)?[\s-]*up|no[\s-]*look[\s-]*ahead|rewind)\b/i,
    weight: 3.6,
  },
];

/**
 * Canonical mapping from the MEVO AI skill architecture (`SkillId`) to Knowledge Centre
 * specialist role IDs (`SpecialistRoleId`). Ensures the Knowledge Centre specialist router
 * coordinates directly with the Skill Router instead of producing mismatched labels
 * (e.g., Strategy Research Skill paired with Indicator Intelligence Specialist).
 */
export const SKILL_TO_SPECIALIST_ROLE_MAP: Readonly<Record<string, SpecialistRoleId>> = {
  chart_intelligence: 'technical_analysis_specialist',
  technical_indicator_engineering: 'indicator_intelligence_specialist',
  market_structure_price_action: 'market_structure_specialist',
  volume_order_flow: 'volume_order_flow_specialist',
  multi_timeframe_sessions: 'multi_timeframe_specialist',
  quantitative_mathematics: 'quantitative_research_specialist',
  indicator_mevo_script_creation: 'indicator_intelligence_specialist',
  strategy_research: 'strategy_research_specialist',
  multi_asset_market_intelligence: 'multi_timeframe_specialist',
  chart_visualization_rendering: 'drawing_annotation_specialist',
  validation_quality_auditor: 'statistics_hypothesis_specialist',
  alerts_monitoring: 'technical_analysis_specialist',
  market_scanner_discovery: 'technical_analysis_specialist',
  journal_research_attribution: 'statistics_hypothesis_specialist',
  macro_calendar_fundamentals: 'quantitative_research_specialist',
  workspace_settings_docking: 'software_engineering_specialist',
  mevo_software_engineering: 'software_engineering_specialist',
  market_replay_intelligence: 'historical_replay_specialist',
};

export interface RouteSpecialistOptions {
  hasActiveIndicators?: boolean;
  activeIndicatorIds?: string[];
  primarySkillId?: string;
  supportingSkillIds?: string[];
  preferredDomains?: KnowledgeDomainId[];
}

export function routeSpecialistRoles(
  query: string,
  hits: RetrievedKnowledgeHit[] = [],
  options?: RouteSpecialistOptions
): SpecialistRoutingPlan {
  const scores = new Map<SpecialistRoleId, number>();
  const matchedDomains = new Set<KnowledgeDomainId>();

  for (const role of SPECIALIST_ROLES) {
    scores.set(role.id, 0);
  }

  for (const dom of options?.preferredDomains ?? []) {
    matchedDomains.add(dom);
  }

  for (const rule of ROUTE_SIGNAL_RULES) {
    const match = query.match(rule.pattern);
    if (match) {
      scores.set(rule.roleId, (scores.get(rule.roleId) ?? 0) + rule.weight);
      for (const dom of rule.domains) matchedDomains.add(dom);
    }
  }

  for (const hit of hits) {
    for (const roleId of hit.entry.specialistRoles) {
      const boost = Math.max(0.4, hit.normalizedScore * 2.4);
      scores.set(roleId, (scores.get(roleId) ?? 0) + boost);
    }
    matchedDomains.add(hit.entry.domain);
  }

  // Only let active-indicator context boost indicator specialist when a skill plan has NOT
  // already assigned a different primary analytical domain (e.g. strategy_research).
  const coordinatedPrimaryRoleId = options?.primarySkillId
    ? SKILL_TO_SPECIALIST_ROLE_MAP[options.primarySkillId]
    : undefined;

  if (
    options?.hasActiveIndicators &&
    (options.activeIndicatorIds?.length ?? 0) > 0 &&
    /\b(this indicator|indicator|chart|reading)\b/i.test(query)
  ) {
    const boostWeight =
      coordinatedPrimaryRoleId && coordinatedPrimaryRoleId !== 'indicator_intelligence_specialist'
        ? 0.9
        : 2.4;
    scores.set(
      'indicator_intelligence_specialist',
      (scores.get('indicator_intelligence_specialist') ?? 0) + boostWeight
    );
    matchedDomains.add('indicators');
  }

  let alignmentStatus: 'aligned' | 'supplemented' | 'fallback' = 'fallback';
  if (coordinatedPrimaryRoleId) {
    scores.set(coordinatedPrimaryRoleId, (scores.get(coordinatedPrimaryRoleId) ?? 0) + 6.0);
    alignmentStatus = 'aligned';
    for (const supSkillId of options?.supportingSkillIds ?? []) {
      const supRoleId = SKILL_TO_SPECIALIST_ROLE_MAP[supSkillId];
      if (supRoleId && supRoleId !== coordinatedPrimaryRoleId) {
        scores.set(supRoleId, (scores.get(supRoleId) ?? 0) + 2.6);
      }
    }
  }

  const ranked = [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .filter(([, s]) => s > 0);

  const primaryRoleId: SpecialistRoleId =
    coordinatedPrimaryRoleId ?? ranked[0]?.[0] ?? 'technical_analysis_specialist';

  const secondaryRoleIds = ranked
    .map(([id, s]) => ({ id, s }))
    .filter(({ id, s }) => id !== primaryRoleId && s >= 1.2)
    .slice(0, 2)
    .map(({ id }) => id);

  if (!coordinatedPrimaryRoleId && ranked.length > 0) {
    alignmentStatus = 'supplemented';
  }

  const primaryRole = SPECIALIST_ROLE_MAP[primaryRoleId];
  const secondaryRoles = secondaryRoleIds.map((id) => SPECIALIST_ROLE_MAP[id]);

  const prioritizedDomains: KnowledgeDomainId[] = [
    ...new Set<KnowledgeDomainId>([
      ...primaryRole.primaryDomains,
      ...(options?.preferredDomains ?? []),
      ...secondaryRoles.flatMap((r) => r.primaryDomains),
      ...matchedDomains,
    ]),
  ];

  const crossChecks = [
    ...new Set([
      ...primaryRole.requiredSafeguards,
      ...secondaryRoles.flatMap((r) => r.requiredSafeguards),
    ]),
  ];

  const conflictResolutionRule =
    'When external textbook conventions differ from MEVO’s live code (e.g., BB population σ, KC fixed ATR-14, Stoch Fast-%K, Ichimoku non-shifted spans, or causal 3-bar structure pivots), report both explicitly and anchor calculations strictly to MEVO source formulas; reject unverified data claims.';

  const routingReason = coordinatedPrimaryRoleId
    ? `Aligned with Skill Plan (${options?.primarySkillId}) -> ${primaryRole.title}${
        secondaryRoles.length > 0
          ? ` with cross-checks from ${secondaryRoles.map((r) => r.title).join(', ')}`
          : ''
      }.`
    : ranked.length > 0
      ? `Routed primarily to ${primaryRole.title}${
          secondaryRoles.length > 0
            ? ` with cross-checks from ${secondaryRoles.map((r) => r.title).join(', ')}`
            : ''
        }.`
      : 'Defaulted to Technical Analysis Specialist for general chart/market inquiry.';

  return {
    primaryRole,
    secondaryRoles,
    prioritizedDomains,
    crossChecks,
    conflictResolutionRule,
    routingReason,
    ...(options?.primarySkillId ? { coordinatedWithSkillId: options.primarySkillId } : {}),
    alignmentStatus,
  };
}
