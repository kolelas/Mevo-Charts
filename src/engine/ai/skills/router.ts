/**
 * MEVO CHARTS AI — Skill Router, Execution Plan Builder & Token Budgeter (Batch 4, Stages D, E & J)
 *
 * Dynamically selects ONLY the needed primary skill + 0..3 supporting skills +
 * conditional Validation & Quality Auditor (never loading all 11 skills on every turn),
 * resolves dependencies & conflicts, respects prompt token budgets, and exposes a compact
 * serializable `CompactSkillPlanSummary` resilient across quota failovers.
 */

import type { KnowledgeDomainId } from '../../knowledge/types.ts';
import type { MarketType, SemanticInterpretation } from '../../../types/mevo.ts';
import { normalizeConversationalPrompt } from './naturalLanguage.ts';
import {
  CANONICAL_MEVO_TOOL_SPECS,
  MUTATING_CHART_TOOL_NAMES,
} from './permissions.ts';
import {
  MEVO_AI_SKILLS,
  MEVO_AI_SKILL_MAP,
  MEVO_SKILL_REGISTRY_VERSION,
  getSkillById,
  resolveSkillDependencyOrder,
} from './registry.ts';
import type {
  CompactSkillPlanSummary,
  ConflictDecision,
  MevoSkillDefinition,
  SkillActivationCandidate,
  SkillExecutionPlan,
  SkillExecutionStep,
  SkillId,
  VoiceAndNlpNormalization,
} from './types.ts';

export interface SkillRoutingInput {
  prompt: string;
  semantic?: SemanticInterpretation;
  intent?: string;
  isActionFastPath?: boolean;
  isVoiceTranscript?: boolean;
  hasAttachment?: boolean;
  activeIndicatorIds?: string[];
  activeDrawingTools?: string[];
  activeSymbol?: string;
  activeMarketType?: MarketType | string;
  volumeProvenance?: string;
  sampleBars?: number;
  hasRepaintWarnings?: boolean;
  isDemoOrDelayed?: boolean;
  hasChartState?: boolean;
  maxSkillPromptChars?: number;
  maxActivatedSkills?: number;
  hardMaxSkills?: number;
  skillMap?: Readonly<Record<string, MevoSkillDefinition>>;
  requireAuditor?: boolean;
}

const COMPOUND_SCRIPT_RE =
  /\b(mevo\s*script|mevoscript|\/\/@version=1|custom\s+indicator|write\s+(?:me\s+)?(?:an?\s+)?indicator|create\s+(?:an?\s+)?indicator|build\s+(?:an?\s+)?indicator|code\s+(?:an?\s+)?indicator|fix\s+(?:the\s+)?compile\s+error|pine\s*script|script\s+studio)\b/i;

const STRATEGY_CREATION_OR_TEST_RE =
  /\b(strategy|backtest|walk-?forward|timeseriessplit|monte\s+carlo|quant\s+lab|profit\s+factor|sharpe|max\s+drawdown|risk\s+of\s+ruin|rule-based|mevo-strategy)\b/i;

const ORDER_FLOW_RE =
  /\b(vwap|avwap|anchored\s+vwap|volume\s+profile|poc|vah|val|tpo|market\s+profile|initial\s+balance|auction\s+market|order\s*flow|cvd|bar\s*delta|taker|footprint|aggtrades|dom|order\s*book|l2\s+depth|bid\s+wall|ask\s+wall|absorption|tick\s+volume)\b/i;

const QUANT_MATH_RE =
  /\b(p-?value|t-?stat|z-?score|ols|r-?squared|skew(?:ness)?|kurtosis|parkinson|ewma|riskmetrics|brier|bayesian|gaussian\s+kernel|nadaraya|w7613|historical\s+analogues?|signal\s+history|mfe|mae|regime)\b/i;

const STRUCTURE_PA_RE =
  /\b(market\s+structure|structural\s+levels?|bos|choch|mss|fvg|fair\s+value\s+gap|order\s+block|liquidity\s+sweep|eqh|eql|swing\s+(?:high|low)s?|smc|ict|wyckoff|spring|upthrust|candlestick|pin\s+bar|engulfing|doji|head\s+and\s+shoulders|double\s+(?:top|bottom)|wedge|triangle|flag|fakeout)\b/i;

const DRAWING_RENDER_RE =
  /\b(draw|drawings?|trendlines?|rays?|channels?|fib|fibonacci|retracement|extension|ote|hline|vline|rectangle|rect|box|long\s+position|short\s+position|overlay|log\s+scale|auto\s+scale|heikin|renko|support\s+line|resistance\s+line)\b/i;

const EXPLICIT_OVERLAY_ACTION_RE =
  /\b(enable|disable|turn\s+on|turn\s+off|show|hide|toggle|switch)\b.*\b(volume\s+profile|vp|sessions?|footprint|events?|drawings?|log\s*scale|auto\s*scale|linear\s+scale)\b/i;

const INDICATOR_ENGINEERING_RE =
  /\b(rsi|ema|sma|wma|hma|kama|macd|bollinger|bb|keltner|kc|donchian|dc|supertrend|ichimoku|kumo|pivot|stoch(?:astic)?|cci|adx|atr|obv|mfi|moving\s+averages?|indicator|different\s+reading|tradingview|warmup|population\s+std)\b/i;

const MTF_SESSION_RE =
  /\b(multi-?timeframe|mtf|higher\s+timeframe|htf|lower\s+timeframe|ltf|top-?down|session|tokyo|asia|london|new\s+york|ny\s+open|overlap|dst|lookahead|resampl(?:e|ed))\b/i;

const MULTI_ASSET_RE =
  /\b(forex|fx|eur\/?usd|gbp\/?usd|usd\/?jpy|usd\/?zar|eur\/?zar|gbp\/?zar|aud\/?usd|stock|stocks|equit(?:y|ies)|etf|indices|index|commodit(?:y|ies)|gold|xau|oil|wti|nyse|nasdaq|jse|lse|euronext|tsx|hkex|alpha\s+vantage|frankfurter|coin-m|usd-m|dividend|split|delayed|end\s+of\s+day|eod)\b/i;

const AUDITOR_EXPLICIT_RE =
  /\b(audit|validate|validation|verify|insufficient\s+data|repaint|lookahead|leakage|small\s+sample|overfit|overfitting|confidence|provenance|unavailable|different\s+reading|mismatch|discrepancy)\b/i;

const SET_CHART_CUE_RE =
  /\b(switch|change|set|flip|move|go)\b.*\b(symbol|pair|ticker|timeframe|tf|chart\s*type|candlestick|candles|hollow|ohlc|line\s*chart|heikin|renko|1s|1m|3m|5m|15m|30m|1h|2h|4h|6h|12h|1d|1w)\b|\b(switch|change|flip)\s+(?:to\s+)?(?:btc|eth|sol|eur\/?usd|gbp\/?usd|1m|5m|15m|1h|4h|1d|1w)\b/i;

const OPEN_MODULE_CUE_RE =
  /\b(open|launch|go\s+to|navigate\s+to|show\s+me(?:\s+the)?|switch\s+to)\b.*\b(scanner|quant\s*lab|script\s*studio|journal|calendar|fundamentals|intelligence|replay\s+sessions|indicator\s+library|knowledge\s*cent(?:re|er)|module)\b/i;

const REPLAY_CUE_RE = /\b(replay|playback|step\s+forward|step\s+back)\b/i;

const ALERT_CUE_RE = /\b(alert|notify|notification|reminder)\b/i;

const CASUAL_GREETING_RE =
  /^\s*(?:hi|hello|hey|yo|sup|good\s+(?:morning|afternoon|evening)|thanks?|thank\s+you|ok(?:ay)?|cool|got\s+it|bye)\b[\s!.,?]*$/i;

const SIMPLE_TERMINOLOGY_Q_RE =
  /^\s*(?:what\s+(?:is|are)|define|explain\s+(?:what|how)|meaning\s+of|what'?s\s+the\s+difference\s+between)\b/i;

const BUILTIN_ACTION_ALSO_REQUESTED_RE =
  /\b(add|remove|delete|toggle|hide|show|modify|update)\b.*\b(rsi|ema|sma|wma|hma|kama|macd|bollinger|bb|vwap|atr|stoch|supertrend|ichimoku|adx|cci|obv|mfi)\b/i;

function scoreSkills(
  normText: string,
  input: SkillRoutingInput,
  detectedAssetHints: MarketType[]
): SkillActivationCandidate[] {
  const ql = normText.toLowerCase();
  const scores = new Map<SkillId, { score: number; matched: string[] }>();

  const bump = (id: SkillId, amount: number, signal: string) => {
    const cur = scores.get(id) ?? { score: 0, matched: [] };
    cur.score += amount;
    if (!cur.matched.includes(signal)) cur.matched.push(signal);
    scores.set(id, cur);
  };

  for (const skill of MEVO_AI_SKILLS) {
    let conceptHits = 0;
    for (const c of skill.triggerConcepts) {
      if (ql.includes(c.toLowerCase())) {
        conceptHits++;
        if (conceptHits <= 4) {
          bump(skill.skillId, 1.4, `concept:${c}`);
        }
      }
    }
    if (input.semantic && skill.naturalLanguageIntents.includes(input.semantic.primaryIntent)) {
      bump(skill.skillId, 0.8, `intent:${input.semantic.primaryIntent}`);
    }
  }

  // Semantic primary-intent alignment boosts
  if (input.semantic?.primaryIntent === 'modify_indicator') {
    bump('technical_indicator_engineering', 4.0, 'semantic:modify_indicator');
  } else if (input.semantic?.primaryIntent === 'draw_object') {
    bump('chart_visualization_rendering', 4.0, 'semantic:draw_object');
  } else if (input.semantic?.primaryIntent === 'open_module') {
    bump('chart_intelligence', 4.0, 'semantic:open_module');
  }

  // Domain-precision multipliers
  if (COMPOUND_SCRIPT_RE.test(normText)) {
    bump('indicator_mevo_script_creation', 5.5, 'script_creation_pattern');
  }
  if (STRATEGY_CREATION_OR_TEST_RE.test(normText)) {
    bump('strategy_research', 5.0, 'strategy_research_pattern');
  }
  if (ORDER_FLOW_RE.test(normText)) {
    bump('volume_order_flow', 4.6, 'order_flow_pattern');
  }
  if (QUANT_MATH_RE.test(normText)) {
    bump('quantitative_mathematics', 4.5, 'quant_math_pattern');
  }
  if (STRUCTURE_PA_RE.test(normText)) {
    bump('market_structure_price_action', 4.4, 'structure_pa_pattern');
  }
  if (INDICATOR_ENGINEERING_RE.test(normText)) {
    bump('technical_indicator_engineering', 4.0, 'indicator_pattern');
  }
  if (DRAWING_RENDER_RE.test(normText) || EXPLICIT_OVERLAY_ACTION_RE.test(normText)) {
    bump('chart_visualization_rendering', 3.9, 'drawing_render_pattern');
  }
  if (MTF_SESSION_RE.test(normText)) {
    bump('multi_timeframe_sessions', 4.2, 'mtf_session_pattern');
  }
  if (MULTI_ASSET_RE.test(normText) || detectedAssetHints.some((h) => h !== 'spot')) {
    bump('multi_asset_market_intelligence', 4.4, 'multi_asset_pattern');
  }
  if (AUDITOR_EXPLICIT_RE.test(normText)) {
    bump('validation_quality_auditor', 3.8, 'auditor_explicit');
  }
  if (
    SET_CHART_CUE_RE.test(normText) ||
    OPEN_MODULE_CUE_RE.test(normText) ||
    REPLAY_CUE_RE.test(normText) ||
    ALERT_CUE_RE.test(normText)
  ) {
    bump('chart_intelligence', 3.6, 'chart_control_navigation_alert');
  }

  // Contextual chart boosts
  const activeMarket = String(input.activeMarketType || '').toLowerCase();
  if (
    activeMarket &&
    activeMarket !== 'spot' &&
    /\b(chart|market|volume|hours|session|data|symbol|feed)\b/i.test(normText)
  ) {
    bump('multi_asset_market_intelligence', 2.2, `active_market:${activeMarket}`);
  }
  if (
    (input.activeIndicatorIds?.length ?? 0) > 0 &&
    /\b(this|current|active|my|indicator|reading|different|it|that)\b/i.test(normText)
  ) {
    bump('technical_indicator_engineering', 2.8, 'active_chart_indicators');
  }
  if (
    (input.activeDrawingTools?.length ?? 0) > 0 &&
    /\b(drawing|drawings|trendline|line|fib|channel|box|remove|delete|it|that)\b/i.test(normText)
  ) {
    bump('chart_visualization_rendering', 2.4, 'active_chart_drawings');
  }
  if (input.hasAttachment) {
    bump('quantitative_mathematics', 1.6, 'attached_context');
    bump('chart_intelligence', 1.2, 'attached_context');
  }

  // Specific chart intelligence fallback signal
  if (
    /\b(chart|what'?s happening|overview|summarize|summarise|latest bar|price|replay|journal)\b/i.test(
      normText
    )
  ) {
    bump('chart_intelligence', 3.4, 'chart_situation_query');
  }

  // Pure action disambiguation boost: draw/overlay -> rendering; add/modify indicator -> indicator_engineering
  if (input.isActionFastPath) {
    if (
      (DRAWING_RENDER_RE.test(normText) || EXPLICIT_OVERLAY_ACTION_RE.test(normText)) &&
      !INDICATOR_ENGINEERING_RE.test(normText)
    ) {
      bump('chart_visualization_rendering', 2.4, 'fast_action_draw');
    } else if (INDICATOR_ENGINEERING_RE.test(normText)) {
      bump('technical_indicator_engineering', 2.4, 'fast_action_indicator');
    }
  }

  return [...scores.entries()]
    .map(([skillId, data]) => ({
      skillId,
      score: Number(data.score.toFixed(2)),
      matchedSignals: data.matched,
    }))
    .sort((a, b) => b.score - a.score);
}

function shouldAttachQualityAuditor(params: {
  primarySkill: MevoSkillDefinition;
  supportingSkills: MevoSkillDefinition[];
  normText: string;
  input: SkillRoutingInput;
  actionFastPath: boolean;
  ambiguityReasons: string[];
}): boolean {
  const { primarySkill, supportingSkills, normText, input, actionFastPath, ambiguityReasons } =
    params;
  if (primarySkill.skillId === 'validation_quality_auditor') return false;
  if (CASUAL_GREETING_RE.test(normText)) return false;

  // High data-integrity / provenance / ambiguity risk ALWAYS attaches auditor
  const hasProvenanceRisk = Boolean(
    input.isDemoOrDelayed ||
      input.hasRepaintWarnings ||
      (input.sampleBars != null && input.sampleBars > 0 && input.sampleBars < 30) ||
      (input.volumeProvenance && /unavailable|synthetic|tick/i.test(input.volumeProvenance))
  );
  if (hasProvenanceRisk || ambiguityReasons.length > 0 || input.hasAttachment) {
    return true;
  }

  // Explicit verification / audit / reading-mismatch requests attach auditor
  if (AUDITOR_EXPLICIT_RE.test(normText)) {
    return true;
  }

  // Straightforward fast actions without ambiguity or integrity risk skip auditor
  if (actionFastPath) {
    return false;
  }

  const activeMarket = String(input.activeMarketType || '').toLowerCase();
  if (activeMarket && activeMarket !== 'spot' && !SIMPLE_TERMINOLOGY_Q_RE.test(normText)) {
    return true;
  }

  const isSimpleTerminologyQuestion =
    SIMPLE_TERMINOLOGY_Q_RE.test(normText) &&
    !STRATEGY_CREATION_OR_TEST_RE.test(normText) &&
    !QUANT_MATH_RE.test(normText) &&
    !COMPOUND_SCRIPT_RE.test(normText) &&
    !/\b(latest|current|active|this\s+chart|on\s+(?:btc|eth|sol|eur|gbp|spy|aapl))\b/i.test(
      normText
    );
  if (isSimpleTerminologyQuestion) {
    return false;
  }

  const allSelectedIds = new Set<SkillId>([
    primarySkill.skillId,
    ...supportingSkills.map((s) => s.skillId),
  ]);

  const auditorWorthyPrimaryOrSupport: SkillId[] = [
    'quantitative_mathematics',
    'strategy_research',
    'indicator_mevo_script_creation',
    'market_structure_price_action',
    'volume_order_flow',
    'multi_timeframe_sessions',
    'multi_asset_market_intelligence',
  ];

  return auditorWorthyPrimaryOrSupport.some((id) => allSelectedIds.has(id));
}

function resolveConflictsAndTools(params: {
  activatedSkills: MevoSkillDefinition[];
  addedDependencyIds: SkillId[];
  normText: string;
  input: SkillRoutingInput;
  isCompoundExplainAndAction: boolean;
}): {
  permittedToolOperations: string[];
  deferredClarificationOperations: string[];
  suppressedOperations: string[];
  conflictDecisions: ConflictDecision[];
  conflictsResolved: string[];
} {
  const { activatedSkills, addedDependencyIds, normText, input, isCompoundExplainAndAction } =
    params;
  const activeIds = activatedSkills.map((s) => s.skillId);
  const unionOps = new Set<string>(activatedSkills.flatMap((s) => s.permittedToolOperations));
  const suppressedSet = new Set<string>();
  const conflictDecisions: ConflictDecision[] = [];

  const isClarificationMode = Boolean(
    input.semantic?.shouldClarify && input.semantic?.requiresChartMutation !== true
  );
  const isReadOnlyTurn = Boolean(
    input.semantic?.requiresChartMutation === false &&
      (input.semantic.primaryIntent === 'explain' || input.semantic.primaryIntent === 'analyze')
  );

  // 1. Clarification mode vs mutations
  if (isClarificationMode) {
    const clarAllowed = new Set(['inspect_chart_state', 'ask_clarification']);
    const suppressed = [...unionOps].filter((op) => !clarAllowed.has(op));
    for (const op of suppressed) suppressedSet.add(op);
    conflictDecisions.push({
      code: 'clarification_mode_suppression',
      description:
        'Ambiguous request routed to clarification mode: suppressed all chart mutation and research tools except inspect_chart_state and ask_clarification.',
      suppressedOperations: suppressed,
      retainedSkillIds: activeIds,
    });
  } else if (isReadOnlyTurn) {
    // 2. Read-only analytical/explain turn vs mutations
    const suppressed = [...unionOps].filter(
      (op) =>
        MUTATING_CHART_TOOL_NAMES.has(op) ||
        op === 'control_replay' ||
        op === 'open_module' ||
        op === 'create_alert' ||
        op === 'ask_clarification'
    );
    for (const op of suppressed) suppressedSet.add(op);
    if (suppressed.length > 0) {
      conflictDecisions.push({
        code: 'readonly_mutation_suppression',
        description:
          'Resolved read-only intent: suppressed chart mutation/navigation/alert tools while retaining analytical & explanation skills.',
        suppressedOperations: suppressed,
        retainedSkillIds: activeIds,
      });
    }
  }

  // 3. Custom MEVO Script authoring vs built-in indicator mutations
  const hasScriptSkill = activeIds.includes('indicator_mevo_script_creation');
  const hasIndicatorSkill = activeIds.includes('technical_indicator_engineering');
  if (hasScriptSkill && hasIndicatorSkill && COMPOUND_SCRIPT_RE.test(normText)) {
    const alsoWantsBuiltinMutation =
      BUILTIN_ACTION_ALSO_REQUESTED_RE.test(normText) &&
      !/\b(custom|mevo\s*script|mevoscript|pine\s*script|write|code)\b.*\b(ema|rsi|sma|macd|atr|bb)\b/i.test(
        normText
      );
    const suppressedBuiltinOps = alsoWantsBuiltinMutation
      ? []
      : ['add_indicator', 'modify_indicator', 'toggle_indicator', 'remove_indicator'].filter((op) =>
          unionOps.has(op)
        );
    for (const op of suppressedBuiltinOps) suppressedSet.add(op);
    conflictDecisions.push({
      code: 'script_vs_builtin_priority',
      description:
        'Prioritized Indicator & MEVO Script Creation Skill for custom script authoring, retaining Technical Indicator Engineering strictly for mathematical reference.',
      suppressedOperations: suppressedBuiltinOps,
      retainedSkillIds: ['indicator_mevo_script_creation', 'technical_indicator_engineering'],
    });
  }

  // 4. Volume / Order-Flow vs Multi-Asset provenance
  const hasFlow = activeIds.includes('volume_order_flow');
  const hasMultiAsset = activeIds.includes('multi_asset_market_intelligence');
  const activeMkt = String(input.activeMarketType || '').toLowerCase();
  if (
    (hasFlow && hasMultiAsset) ||
    (hasFlow && activeMkt && !['spot', 'usdm', 'coinm', 'csv'].includes(activeMkt))
  ) {
    conflictDecisions.push({
      code: 'orderflow_asset_provenance',
      description:
        'Aligned Volume/Order-Flow and Multi-Asset conventions so FX/Equity/Demo tick or omitted volume is never classified as centralized exchange taker flow.',
      suppressedOperations: [],
      retainedSkillIds: activeIds.filter(
        (id) => id === 'volume_order_flow' || id === 'multi_asset_market_intelligence'
      ),
    });
  }

  // 5. Unrequested navigation (`open_module`), playback (`control_replay`), or dependency-only `set_chart`
  if (!isClarificationMode && !isReadOnlyTurn) {
    const navSuppressed: string[] = [];
    if (
      unionOps.has('open_module') &&
      input.intent !== 'open_module' &&
      !OPEN_MODULE_CUE_RE.test(normText)
    ) {
      suppressedSet.add('open_module');
      navSuppressed.push('open_module');
    }
    if (unionOps.has('control_replay') && !REPLAY_CUE_RE.test(normText)) {
      suppressedSet.add('control_replay');
      navSuppressed.push('control_replay');
    }
    const chartIntelWasDependencyOnly =
      addedDependencyIds.includes('chart_intelligence') &&
      !SET_CHART_CUE_RE.test(normText) &&
      !activeIds.includes('multi_asset_market_intelligence');
    if (chartIntelWasDependencyOnly && unionOps.has('set_chart')) {
      suppressedSet.add('set_chart');
      navSuppressed.push('set_chart');
    }
    if (navSuppressed.length > 0) {
      conflictDecisions.push({
        code: 'unrequested_navigation_or_playback_suppression',
        description:
          'Suppressed unrequested workspace navigation, replay playback, or chart-switch mutations inherited from supporting context dependencies.',
        suppressedOperations: navSuppressed,
        retainedSkillIds: activeIds,
      });
    }
  }

  if (isCompoundExplainAndAction) {
    conflictDecisions.push({
      code: 'compound_explain_action_coordination',
      description:
        'Coordinated compound explain+action request so analytical skills explain causality while rendering/indicator skills handle chart operations.',
      suppressedOperations: [],
      retainedSkillIds: activeIds,
    });
  }

  const permittedToolOperations = CANONICAL_MEVO_TOOL_SPECS.map((s) => s.name).filter(
    (name) => unionOps.has(name) && !suppressedSet.has(name)
  );
  const suppressedOperations = CANONICAL_MEVO_TOOL_SPECS.map((s) => s.name).filter((name) =>
    suppressedSet.has(name)
  );

  // Compute canonical operations allowed by the original validated skill plan BEFORE
  // clarification-mode suppression (still respecting read-only, script priority, and
  // unrequested navigation/playback suppressions).
  let deferredClarificationOperations: string[] = [];
  if (isClarificationMode && !isReadOnlyTurn) {
    const deferredSuppressed = new Set<string>();
    if (hasScriptSkill && hasIndicatorSkill && COMPOUND_SCRIPT_RE.test(normText)) {
      const alsoWantsBuiltinMutation =
        BUILTIN_ACTION_ALSO_REQUESTED_RE.test(normText) &&
        !/\b(custom|mevo\s*script|mevoscript|pine\s*script|write|code)\b.*\b(ema|rsi|sma|macd|atr|bb)\b/i.test(
          normText
        );
      if (!alsoWantsBuiltinMutation) {
        for (const op of ['add_indicator', 'modify_indicator', 'toggle_indicator', 'remove_indicator']) {
          deferredSuppressed.add(op);
        }
      }
    }
    if (
      unionOps.has('open_module') &&
      input.intent !== 'open_module' &&
      !OPEN_MODULE_CUE_RE.test(normText)
    ) {
      deferredSuppressed.add('open_module');
    }
    if (unionOps.has('control_replay') && !REPLAY_CUE_RE.test(normText)) {
      deferredSuppressed.add('control_replay');
    }
    const chartIntelWasDependencyOnly =
      addedDependencyIds.includes('chart_intelligence') &&
      !SET_CHART_CUE_RE.test(normText) &&
      !activeIds.includes('multi_asset_market_intelligence');
    if (chartIntelWasDependencyOnly && unionOps.has('set_chart')) {
      deferredSuppressed.add('set_chart');
    }
    deferredClarificationOperations = CANONICAL_MEVO_TOOL_SPECS.map((s) => s.name).filter(
      (name) => unionOps.has(name) && !deferredSuppressed.has(name)
    );
  } else if (!isReadOnlyTurn) {
    deferredClarificationOperations = [...permittedToolOperations];
  }

  return {
    permittedToolOperations,
    deferredClarificationOperations,
    suppressedOperations,
    conflictDecisions,
    conflictsResolved: conflictDecisions.map((d) => d.description),
  };
}

export function computeNormalizationSummary(normalization: VoiceAndNlpNormalization): string | undefined {
  const normNotes: string[] = [];
  if (normalization.isVoiceTranscript) {
    normNotes.push('Voice transcript normalized cleanly');
  }
  if (normalization.selfCorrection.detected) {
    normNotes.push(
      `Self-correction applied ("${normalization.selfCorrection.cuePhrase}" -> "${normalization.selfCorrection.retainedClause}")`
    );
  }
  if (normalization.isCompoundExplainAndAction) {
    normNotes.push('Compound explain+action turn coordinated');
  }
  return normNotes.join('; ') || undefined;
}

export interface GuidanceBlockResult {
  block: string;
  requiredChars: number;
  renderedChars: number;
  allocatedChars: number;
  maxChars: number;
  wasTruncated: boolean;
  excludedOptionalSkillSections: SkillId[];
  sectionSizes: Record<string, number>;
}

export function buildCompactGuidanceBlock(params: {
  primarySkill: MevoSkillDefinition;
  supportingSkills: MevoSkillDefinition[];
  auditorSkill: MevoSkillDefinition | null;
  actionFastPath: boolean;
  maxChars: number;
  normalizationSummary?: string;
  conflictsResolved: string[];
}): GuidanceBlockResult {
  const { primarySkill, supportingSkills, auditorSkill, actionFastPath, maxChars } = params;
  const safeMax = Math.max(0, maxChars);

  if (actionFastPath) {
    const headerLine = `SKILL_PLAN [${primarySkill.name} v${primarySkill.version}]:`;
    const coreLine = `- Core Rule: ${primarySkill.evidenceRequirements[0] || primarySkill.qualityValidationRules[0]}`;
    const normLine = params.normalizationSummary
      ? `- Context Note: ${params.normalizationSummary}`
      : null;
    const supportLine = supportingSkills[0]
      ? `- Support (${supportingSkills[0].name}): ${supportingSkills[0].qualityValidationRules[0]}`
      : null;
    const rawLines = [headerLine, coreLine, normLine, supportLine].filter(
      (x): x is string => Boolean(x)
    );

    const fullText = rawLines.join('\n');
    const requiredChars = fullText.length;
    const wasTruncated = requiredChars > safeMax;
    const block = wasTruncated ? fullText.slice(0, safeMax) : fullText;
    const renderedChars = block.length;
    const excludedOptionalSkillSections: SkillId[] = supportingSkills
      .slice(1)
      .map((s) => s.skillId);

    return {
      block,
      requiredChars,
      renderedChars,
      allocatedChars: renderedChars,
      maxChars: safeMax,
      wasTruncated,
      excludedOptionalSkillSections,
      sectionSizes: {
        primary: headerLine.length + 1 + coreLine.length,
        normalization: normLine ? normLine.length : 0,
        supporting: supportLine ? supportLine.length : 0,
        auditor: 0,
        conflicts: 0,
      },
    };
  }

  const headerLine = `ACTIVE_SKILL_PLAN (Registry v${MEVO_SKILL_REGISTRY_VERSION}):`;
  const primaryLine = `Primary Skill: ${primarySkill.name} (v${primarySkill.version}) — ${primarySkill.description}`;
  const structureLine = `Required Structure: ${primarySkill.expectedOutputStructure.join(' | ')}`;
  const safeguardsLine = `Primary Safeguards: ${[...primarySkill.evidenceRequirements, ...primarySkill.qualityValidationRules].slice(0, 3).join(' ; ')}`;
  const sections: string[] = [headerLine, primaryLine, structureLine, safeguardsLine];

  let supportingLen = 0;
  if (supportingSkills.length > 0) {
    const line = `Supporting Skills (${supportingSkills.length}): ${supportingSkills
      .map((s) => `${s.name} [${s.qualityValidationRules[0] || s.evidenceRequirements[0]}]`)
      .join(' || ')}`;
    supportingLen = line.length;
    sections.push(line);
  }

  let auditorLen = 0;
  if (auditorSkill) {
    const line = `Quality Auditor Gate (${auditorSkill.name}): ${auditorSkill.qualityValidationRules.join(' ; ')}`;
    auditorLen = line.length;
    sections.push(line);
  }

  let normalizationLen = 0;
  if (params.normalizationSummary) {
    const line = `Conversational Normalization: ${params.normalizationSummary}`;
    normalizationLen = line.length;
    sections.push(line);
  }

  let conflictsLen = 0;
  if (params.conflictsResolved.length > 0) {
    const line = `Conflict Resolution: ${params.conflictsResolved[0]}`;
    conflictsLen = line.length;
    sections.push(line);
  }

  const fullBlock = sections.join('\n');
  const requiredChars = fullBlock.length;
  const wasTruncated = requiredChars > safeMax;
  const block = wasTruncated
    ? safeMax <= 3
      ? fullBlock.slice(0, safeMax)
      : `${fullBlock.slice(0, safeMax - 3)}...`
    : fullBlock;
  const renderedChars = block.length;

  return {
    block,
    requiredChars,
    renderedChars,
    allocatedChars: renderedChars,
    maxChars: safeMax,
    wasTruncated,
    excludedOptionalSkillSections: [],
    sectionSizes: {
      primary:
        headerLine.length +
        primaryLine.length +
        structureLine.length +
        safeguardsLine.length +
        3,
      supporting: supportingLen,
      auditor: auditorLen,
      normalization: normalizationLen,
      conflicts: conflictsLen,
    },
  };
}

export function planSkillsForRequest(input: SkillRoutingInput): SkillExecutionPlan {
  const normalization = normalizeConversationalPrompt(input.prompt, {
    isVoiceTranscript: input.isVoiceTranscript,
  });
  const effectiveText = normalization.selfCorrection.detected
    ? normalization.selfCorrection.retainedClause
    : normalization.normalizedPrompt;

  const actionFastPath = Boolean(input.isActionFastPath);
  const maxSkillPromptChars =
    input.maxSkillPromptChars ?? (actionFastPath ? 620 : 2100);

  const skillMap = input.skillMap ?? MEVO_AI_SKILL_MAP;
  const getSkill = (id: SkillId): MevoSkillDefinition =>
    skillMap[id] ?? getSkillById(id);

  const ranked = scoreSkills(effectiveText, input, normalization.detectedAssetHints);

  // Pick primary skill (avoid picking auditor as sole primary unless explicitly auditing)
  const nonAuditorRanked = ranked.filter((c) => c.skillId !== 'validation_quality_auditor');
  let primaryId: SkillId = nonAuditorRanked[0]?.skillId ?? 'chart_intelligence';
  if (
    ranked[0]?.skillId === 'validation_quality_auditor' &&
    ranked[0].score > (nonAuditorRanked[0]?.score ?? 0) + 1.5
  ) {
    primaryId = 'validation_quality_auditor';
  }
  const primarySkill = getSkill(primaryId);

  // Detect compound multi-domain requests so valid multi-step tools aren't starved on fast paths
  const isCompoundAction =
    actionFastPath &&
    ((INDICATOR_ENGINEERING_RE.test(effectiveText) &&
      (DRAWING_RENDER_RE.test(effectiveText) ||
        EXPLICIT_OVERLAY_ACTION_RE.test(effectiveText) ||
        SET_CHART_CUE_RE.test(effectiveText) ||
        COMPOUND_SCRIPT_RE.test(effectiveText))) ||
      (COMPOUND_SCRIPT_RE.test(effectiveText) && OPEN_MODULE_CUE_RE.test(effectiveText)));

  const maxDirectSupporting = actionFastPath ? (isCompoundAction ? 2 : 1) : 3;
  const supportingSkills: MevoSkillDefinition[] = [];
  const selectedIds = new Set<SkillId>([primarySkill.skillId]);
  const deduplicatedSkillIds: SkillId[] = [];

  for (const cand of nonAuditorRanked) {
    if (selectedIds.has(cand.skillId)) {
      if (cand.skillId !== primarySkill.skillId) deduplicatedSkillIds.push(cand.skillId);
      continue;
    }
    if (cand.score < (actionFastPath ? 3.2 : 2.1)) continue;
    const def = getSkill(cand.skillId);
    if (def) {
      supportingSkills.push(def);
      selectedIds.add(cand.skillId);
    }
    if (supportingSkills.length >= maxDirectSupporting) break;
  }

  // Compound explain + draw or overlay: ensure rendering skill participates without deadlock
  if (
    (normalization.isCompoundExplainAndAction || EXPLICIT_OVERLAY_ACTION_RE.test(effectiveText)) &&
    !selectedIds.has('chart_visualization_rendering') &&
    (DRAWING_RENDER_RE.test(effectiveText) || EXPLICIT_OVERLAY_ACTION_RE.test(effectiveText))
  ) {
    const renderSkill = getSkill('chart_visualization_rendering');
    if (renderSkill) {
      supportingSkills.push(renderSkill);
      selectedIds.add(renderSkill.skillId);
    }
  }

  // Deadlock prevention for explicit module navigation or chart switch paired with other actions
  if (
    (input.intent === 'open_module' || OPEN_MODULE_CUE_RE.test(effectiveText)) &&
    !selectedIds.has('chart_intelligence') &&
    !selectedIds.has('indicator_mevo_script_creation') &&
    !selectedIds.has('strategy_research')
  ) {
    const ci = getSkill('chart_intelligence');
    if (ci) {
      supportingSkills.push(ci);
      selectedIds.add(ci.skillId);
    }
  }

  // Stage 6: Context-sensitive Validation & Quality Auditor activation
  const needsAuditor =
    Boolean(input.requireAuditor) ||
    shouldAttachQualityAuditor({
      primarySkill,
      supportingSkills,
      normText: effectiveText,
      input,
      actionFastPath,
      ambiguityReasons: normalization.ambiguityReasons,
    });

  const auditorSkill = needsAuditor ? getSkill('validation_quality_auditor') : null;
  if (auditorSkill) {
    selectedIds.add(auditorSkill.skillId);
  }

  // Stage 3: Dependency-aware capacity management & deterministic DAG topological order.
  // Never drop primary skill or mandatory transitive dependencies to meet capacity.
  const mandatorySeedIds: SkillId[] = [
    primarySkill.skillId,
    ...(auditorSkill ? [auditorSkill.skillId] : []),
  ];
  const mandatoryRes = resolveSkillDependencyOrder(mandatorySeedIds, skillMap);

  const softMaxActivated = input.maxActivatedSkills ?? 5;
  const hardMaxSkills = input.hardMaxSkills;
  const prunedOptionalSkills: Array<{ skillId: SkillId; reason: string }> = [];

  let planStatus: 'complete' | 'error' | 'clarification_required' = 'complete';
  let planningError: string | undefined;
  let unsatisfiableBudget = false;

  if (mandatoryRes.circularDependencies.length > 0) {
    planStatus = 'error';
    planningError = `Circular skill dependency detected in mandatory graph: ${mandatoryRes.circularDependencies.join(', ')}`;
  } else if (mandatoryRes.missingDependencies.length > 0) {
    planStatus = 'error';
    planningError = `Missing mandatory skill dependency: ${mandatoryRes.missingDependencies.map((m) => `${m.skillId}->${m.dependencyId}`).join(', ')}`;
  } else if (hardMaxSkills !== undefined && mandatoryRes.ordered.length > hardMaxSkills) {
    planStatus = 'error';
    unsatisfiableBudget = true;
    planningError = `Unsatisfiable skill capacity budget: mandatory dependency chain (${mandatoryRes.ordered.length}) exceeds hard limit (${hardMaxSkills}).`;
  }

  // Incrementally prune optional supporting skills (lowest candidate score first) to fit capacity/budget
  const scoreMap = new Map(ranked.map((r) => [r.skillId, r.score]));
  let candidateSupporting = [...supportingSkills];

  const normalizationSummary = computeNormalizationSummary(normalization);

  const evaluateCombinedPlan = (supportingList: MevoSkillDefinition[]) => {
    const seedIds: SkillId[] = [
      primarySkill.skillId,
      ...supportingList.map((s) => s.skillId),
      ...(auditorSkill ? [auditorSkill.skillId] : []),
    ];
    return resolveSkillDependencyOrder(seedIds, skillMap);
  };

  while (candidateSupporting.length > 0) {
    const combinedRes = evaluateCombinedPlan(candidateSupporting);
    const totalCount = combinedRes.ordered.length;

    const exceedsSoftCap = totalCount > softMaxActivated;
    const exceedsHardCap = hardMaxSkills !== undefined && totalCount > hardMaxSkills;

    const combinedIds = combinedRes.ordered.map((s) => s.skillId);
    const combinedConflicts = resolveConflictsAndTools({
      activatedSkills: combinedRes.ordered,
      addedDependencyIds: combinedRes.addedDependencies.filter((id) => combinedIds.includes(id)),
      normText: effectiveText,
      input,
      isCompoundExplainAndAction: normalization.isCompoundExplainAndAction,
    });
    const combinedSupporting = combinedRes.ordered.filter(
      (s) => s.skillId !== primarySkill.skillId && s.skillId !== auditorSkill?.skillId
    );
    const guidance = buildCompactGuidanceBlock({
      primarySkill,
      supportingSkills: combinedSupporting,
      auditorSkill,
      actionFastPath,
      maxChars: maxSkillPromptChars,
      normalizationSummary,
      conflictsResolved: combinedConflicts.conflictsResolved,
    });
    const exceedsPromptBudget = guidance.requiredChars > maxSkillPromptChars;

    if (!exceedsSoftCap && !exceedsHardCap && !exceedsPromptBudget) {
      break;
    }

    // Prune lowest score optional supporting candidate first (deterministic skillId tie-break)
    candidateSupporting.sort((a, b) => {
      const diff = (scoreMap.get(a.skillId) ?? 0) - (scoreMap.get(b.skillId) ?? 0);
      return diff !== 0 ? diff : a.skillId.localeCompare(b.skillId);
    });
    const toPrune = candidateSupporting.shift()!;
    const pruneReason = exceedsHardCap
      ? `Pruned optional supporting skill "${toPrune.name}" to satisfy strict budget limit (${hardMaxSkills})`
      : exceedsPromptBudget
        ? `Pruned optional supporting skill "${toPrune.name}" to respect character budget (${maxSkillPromptChars} chars, required ${guidance.requiredChars} chars)`
        : `Pruned lowest-scoring optional supporting skill "${toPrune.name}" to fit active skill capacity limit (${softMaxActivated})`;
    prunedOptionalSkills.push({ skillId: toPrune.skillId, reason: pruneReason });
  }

  // Final graph resolution after pruning optional supporting skills
  const finalSeedIds: SkillId[] = [
    primarySkill.skillId,
    ...candidateSupporting.map((s) => s.skillId),
    ...(auditorSkill ? [auditorSkill.skillId] : []),
  ];
  const finalRes = resolveSkillDependencyOrder(finalSeedIds, skillMap);

  if (finalRes.circularDependencies.length > 0 && planStatus !== 'error') {
    planStatus = 'error';
    planningError = `Circular skill dependency detected: ${finalRes.circularDependencies.join(', ')}`;
  } else if (finalRes.missingDependencies.length > 0 && planStatus !== 'error') {
    planStatus = 'error';
    planningError = `Missing skill dependency: ${finalRes.missingDependencies.map((m) => `${m.skillId}->${m.dependencyId}`).join(', ')}`;
  } else if (
    hardMaxSkills !== undefined &&
    finalRes.ordered.length > hardMaxSkills &&
    planStatus !== 'error'
  ) {
    planStatus = 'error';
    unsatisfiableBudget = true;
    planningError = `Unsatisfiable skill capacity budget: mandatory dependency chain (${finalRes.ordered.length}) exceeds hard limit (${hardMaxSkills}).`;
  }

  // NEVER slice off mandatory dependencies!
  const finalOrderedSkills = finalRes.ordered;
  const finalSkillIds = finalOrderedSkills.map((s) => s.skillId);
  const finalSupporting = finalOrderedSkills.filter(
    (s) => s.skillId !== primarySkill.skillId && s.skillId !== auditorSkill?.skillId
  );

  const dependencyOrder: SkillExecutionStep[] = finalOrderedSkills.map((s, idx) => ({
    stepOrder: idx + 1,
    phase: s.executionPhase,
    skillId: s.skillId,
    purpose: s.supportedTasks[0] || s.description,
    requiredTools: s.requiredAnalyticalTools,
  }));

  const resolvedKnowledgeDomains: KnowledgeDomainId[] = [
    ...new Set(finalOrderedSkills.flatMap((s) => s.knowledgeDomains)),
  ];

  const conflictRes = resolveConflictsAndTools({
    activatedSkills: finalOrderedSkills,
    addedDependencyIds: finalRes.addedDependencies.filter((id) => finalSkillIds.includes(id)),
    normText: effectiveText,
    input,
    isCompoundExplainAndAction: normalization.isCompoundExplainAndAction,
  });

  const requiredContextFields = [
    ...new Set(finalOrderedSkills.flatMap((s) => s.requiredChartContext)),
  ];

  // Canonical single-source guidance build used for BOTH budget validation AND Gemini prompt injection
  const finalGuidance = buildCompactGuidanceBlock({
    primarySkill,
    supportingSkills: finalSupporting,
    auditorSkill,
    actionFastPath,
    maxChars: maxSkillPromptChars,
    normalizationSummary,
    conflictsResolved: conflictRes.conflictsResolved,
  });

  // Strict final budget gate: a plan MUST NEVER report 'complete' if the complete final guidance
  // (including normalization, self-correction, compound, auditor, and conflict sections) exceeds maxSkillPromptChars.
  if (planStatus !== 'error' && finalGuidance.requiredChars > maxSkillPromptChars) {
    planStatus = 'error';
    unsatisfiableBudget = true;
    planningError = `Unsatisfiable character budget: mandatory skill guidance (${finalGuidance.requiredChars} chars) exceeds configured limit (${maxSkillPromptChars} chars).`;
  }

  // Clarification status check
  if (planStatus === 'complete') {
    const isClarificationTurn = Boolean(
      input.semantic?.shouldClarify && !input.semantic.requiresChartMutation
    );
    if (isClarificationTurn) {
      planStatus = 'clarification_required';
    }
  }

  const promptGuidanceBlock = finalGuidance.block;

  const routingReason = `Primary: ${primarySkill.name}${
    finalSupporting.length > 0
      ? ` + Support: ${finalSupporting.map((s) => s.name).join(', ')}`
      : ''
  }${auditorSkill ? ' + Validation Auditor' : ''}`;

  return {
    planId: `skillplan_${Date.now().toString(36)}_${primarySkill.skillId.slice(0, 8)}`,
    registryVersion: MEVO_SKILL_REGISTRY_VERSION,
    createdAtMs: Date.now(),
    normalization,
    primarySkill,
    supportingSkills: finalSupporting,
    auditorSkill,
    activatedSkillIds: finalSkillIds,
    dependencyOrder,
    resolvedKnowledgeDomains,
    permittedToolOperations: conflictRes.permittedToolOperations,
    deferredClarificationOperations: conflictRes.deferredClarificationOperations,
    suppressedOperations: conflictRes.suppressedOperations,
    conflictDecisions: conflictRes.conflictDecisions,
    effectiveToolSet: conflictRes.permittedToolOperations,
    requiredContextFields,
    tokenBudget: {
      actionFastPath,
      maxSkillPromptChars,
      allocatedChars: finalGuidance.renderedChars,
      requiredChars: finalGuidance.requiredChars,
      renderedChars: finalGuidance.renderedChars,
      wasTruncated: finalGuidance.wasTruncated,
      excludedOptionalSkillSections: Array.from(
        new Set([
          ...finalGuidance.excludedOptionalSkillSections,
          ...prunedOptionalSkills.map((p) => p.skillId),
        ])
      ),
      sectionSizes: finalGuidance.sectionSizes,
    },
    conflictsResolved: conflictRes.conflictsResolved,
    deduplicatedSkillIds,
    planStatus,
    ...(planningError ? { planningError } : {}),
    ...(unsatisfiableBudget ? { unsatisfiableBudget } : {}),
    missingRequiredDependencies: finalRes.missingDependencies,
    circularDependencies: finalRes.circularDependencies,
    prunedOptionalSkills,
    routingReason,
    promptGuidanceBlock,
  };
}

export function summarizeSkillPlan(plan: SkillExecutionPlan): CompactSkillPlanSummary {
  return {
    planId: plan.planId,
    registryVersion: plan.registryVersion,
    primarySkillId: plan.primarySkill.skillId,
    primarySkillName: plan.primarySkill.name,
    supportingSkillIds: plan.supportingSkills.map((s) => s.skillId),
    auditorAttached: Boolean(plan.auditorSkill),
    resolvedKnowledgeDomains: plan.resolvedKnowledgeDomains,
    actionFastPath: plan.tokenBudget.actionFastPath,
    allocatedChars: plan.tokenBudget.allocatedChars,
    requiredChars: plan.tokenBudget.requiredChars,
    renderedChars: plan.tokenBudget.renderedChars,
    wasTruncated: plan.tokenBudget.wasTruncated,
    excludedOptionalSkillSections: plan.tokenBudget.excludedOptionalSkillSections,
    routingReason: plan.routingReason,
    ...(plan.normalization.isVoiceTranscript ? { isVoiceNormalized: true } : {}),
    ...(plan.normalization.selfCorrection.detected ? { selfCorrectionApplied: true } : {}),
    dependencyOrderIds: plan.dependencyOrder.map((d) => d.skillId),
    effectiveToolCount: plan.effectiveToolSet.length,
    suppressedOperationsCount: plan.suppressedOperations.length,
    planStatus: plan.planStatus,
    ...(plan.planningError ? { planningError: plan.planningError } : {}),
    ...(plan.unsatisfiableBudget ? { unsatisfiableBudget: plan.unsatisfiableBudget } : {}),
    prunedOptionalSkillsCount: plan.prunedOptionalSkills.length,
  };
}
