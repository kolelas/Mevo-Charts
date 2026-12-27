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
  MEVO_AI_SKILLS,
  MEVO_SKILL_REGISTRY_VERSION,
  getSkillById,
} from './registry.ts';
import type {
  CompactSkillPlanSummary,
  MevoSkillDefinition,
  SkillActivationCandidate,
  SkillExecutionPlan,
  SkillExecutionStep,
  SkillId,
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
  hasChartState?: boolean;
  maxSkillPromptChars?: number;
}

const COMPOUND_SCRIPT_RE =
  /\b(mevo\s*script|mevoscript|\/\/@version=1|custom\s+indicator|write\s+(?:me\s+)?(?:an?\s+)?indicator|create\s+(?:an?\s+)?indicator|build\s+(?:an?\s+)?indicator|code\s+(?:an?\s+)?indicator|fix\s+(?:the\s+)?compile\s+error|pine\s*script)\b/i;

const STRATEGY_CREATION_OR_TEST_RE =
  /\b(strategy|backtest|walk-?forward|timeseriessplit|monte\s+carlo|quant\s+lab|profit\s+factor|sharpe|max\s+drawdown|risk\s+of\s+ruin|rule-based|mevo-strategy)\b/i;

const ORDER_FLOW_RE =
  /\b(vwap|avwap|anchored\s+vwap|volume\s+profile|poc|vah|val|tpo|market\s+profile|initial\s+balance|auction\s+market|order\s*flow|cvd|bar\s*delta|taker|footprint|aggtrades|dom|order\s*book|l2\s+depth|bid\s+wall|ask\s+wall|absorption|tick\s+volume)\b/i;

const QUANT_MATH_RE =
  /\b(p-?value|t-?stat|z-?score|ols|r-?squared|skew(?:ness)?|kurtosis|parkinson|ewma|riskmetrics|brier|bayesian|gaussian\s+kernel|nadaraya|w7613|historical\s+analogues?|signal\s+history|mfe|mae|regime)\b/i;

const STRUCTURE_PA_RE =
  /\b(market\s+structure|structural\s+levels?|bos|choch|mss|fvg|fair\s+value\s+gap|order\s+block|liquidity\s+sweep|eqh|eql|swing\s+(?:high|low)s?|smc|ict|wyckoff|spring|upthrust|candlestick|pin\s+bar|engulfing|doji|head\s+and\s+shoulders|double\s+(?:top|bottom)|wedge|triangle|flag|fakeout)\b/i;

const DRAWING_RENDER_RE =
  /\b(draw|trendlines?|ray|channel|fib|fibonacci|retracement|extension|ote|hline|vline|rectangle|box|long\s+position|short\s+position|overlay|log\s+scale|auto\s+scale|heikin|renko)\b/i;

const INDICATOR_ENGINEERING_RE =
  /\b(rsi|ema|sma|wma|hma|kama|macd|bollinger|bb|keltner|kc|donchian|dc|supertrend|ichimoku|kumo|pivot|stoch(?:astic)?|cci|adx|atr|obv|mfi|indicator|different\s+reading|tradingview|warmup|population\s+std)\b/i;

const MTF_SESSION_RE =
  /\b(multi-?timeframe|mtf|higher\s+timeframe|htf|lower\s+timeframe|ltf|top-?down|session|tokyo|asia|london|new\s+york|ny\s+open|overlap|dst|lookahead|resampl(?:e|ed))\b/i;

const MULTI_ASSET_RE =
  /\b(forex|fx|eur\/?usd|gbp\/?usd|usd\/?jpy|usd\/?zar|eur\/?zar|gbp\/?zar|aud\/?usd|stock|stocks|equit(?:y|ies)|etf|indices|index|commodit(?:y|ies)|gold|xau|oil|wti|nyse|nasdaq|jse|lse|euronext|tsx|hkex|alpha\s+vantage|frankfurter|coin-m|usd-m|dividend|split|delayed|end\s+of\s+day|eod)\b/i;

const AUDITOR_EXPLICIT_RE =
  /\b(audit|validate|verify|insufficient\s+data|repaint|lookahead|leakage|small\s+sample|overfit|confidence|provenance|unavailable)\b/i;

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
  if (DRAWING_RENDER_RE.test(normText)) {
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
    /\b(drawing|trendline|line|fib|channel|box|remove|delete|it|that)\b/i.test(normText)
  ) {
    bump('chart_visualization_rendering', 2.4, 'active_chart_drawings');
  }
  if (input.hasAttachment) {
    bump('quantitative_mathematics', 1.6, 'attached_context');
    bump('chart_intelligence', 1.2, 'attached_context');
  }

  // Specific chart intelligence fallback signal
  if (/\b(chart|what'?s happening|overview|summarize|summarise|latest bar|price|replay|journal)\b/i.test(normText)) {
    bump('chart_intelligence', 3.4, 'chart_situation_query');
  }

  // Pure action disambiguation boost: draw/overlay -> rendering; add/modify indicator -> indicator_engineering
  if (input.isActionFastPath) {
    if (DRAWING_RENDER_RE.test(normText) && !INDICATOR_ENGINEERING_RE.test(normText)) {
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

function resolveConflicts(
  candidates: SkillActivationCandidate[],
  normText: string,
  semantic?: SemanticInterpretation
): string[] {
  const conflicts: string[] = [];
  const hasExplainVsMutationCue =
    semantic?.requiresChartMutation === false &&
    candidates.some((c) => c.skillId === 'chart_visualization_rendering');

  if (hasExplainVsMutationCue) {
    conflicts.push(
      'Resolved read-only intent: suppressed chart mutation tools while retaining geometry/indicator explanation skills.'
    );
  }

  const hasScriptVsBuiltinCue =
    candidates.some((c) => c.skillId === 'indicator_mevo_script_creation') &&
    candidates.some((c) => c.skillId === 'technical_indicator_engineering');
  if (hasScriptVsBuiltinCue && COMPOUND_SCRIPT_RE.test(normText)) {
    conflicts.push(
      'Prioritized Indicator & MEVO Script Creation Skill for custom script authoring, using Technical Indicator Engineering as supporting math reference.'
    );
  }

  const hasFlowProvenanceCue =
    candidates.some((c) => c.skillId === 'volume_order_flow') &&
    candidates.some((c) => c.skillId === 'multi_asset_market_intelligence');
  if (hasFlowProvenanceCue) {
    conflicts.push(
      'Aligned Volume/Order-Flow and Multi-Asset skills so FX/Equity tick or omitted volume is never misclassified as centralized exchange taker flow.'
    );
  }

  return conflicts;
}

function buildCompactGuidanceBlock(params: {
  primarySkill: MevoSkillDefinition;
  supportingSkills: MevoSkillDefinition[];
  auditorSkill: MevoSkillDefinition | null;
  actionFastPath: boolean;
  maxChars: number;
  normalizationSummary?: string;
  conflictsResolved: string[];
}): { block: string; allocatedChars: number } {
  const { primarySkill, supportingSkills, auditorSkill, actionFastPath, maxChars } = params;

  if (actionFastPath) {
    const compact = [
      `SKILL_PLAN [${primarySkill.name} v${primarySkill.version}]:`,
      `- Core Rule: ${primarySkill.evidenceRequirements[0] || primarySkill.qualityValidationRules[0]}`,
      params.normalizationSummary ? `- Context Note: ${params.normalizationSummary}` : null,
      supportingSkills[0]
        ? `- Support (${supportingSkills[0].name}): ${supportingSkills[0].qualityValidationRules[0]}`
        : null,
    ]
      .filter((x): x is string => Boolean(x))
      .join('\n')
      .slice(0, maxChars);

    return { block: compact, allocatedChars: compact.length };
  }

  const sections: string[] = [
    `ACTIVE_SKILL_PLAN (Registry v${MEVO_SKILL_REGISTRY_VERSION}):`,
    `Primary Skill: ${primarySkill.name} (v${primarySkill.version}) — ${primarySkill.description}`,
    `Required Structure: ${primarySkill.expectedOutputStructure.join(' | ')}`,
    `Primary Safeguards: ${[...primarySkill.evidenceRequirements, ...primarySkill.qualityValidationRules].slice(0, 3).join(' ; ')}`,
  ];

  if (supportingSkills.length > 0) {
    sections.push(
      `Supporting Skills (${supportingSkills.length}): ${supportingSkills
        .map((s) => `${s.name} [${s.qualityValidationRules[0] || s.evidenceRequirements[0]}]`)
        .join(' || ')}`
    );
  }

  if (auditorSkill) {
    sections.push(
      `Quality Auditor Gate (${auditorSkill.name}): ${auditorSkill.qualityValidationRules.join(' ; ')}`
    );
  }

  if (params.normalizationSummary) {
    sections.push(`Conversational Normalization: ${params.normalizationSummary}`);
  }
  if (params.conflictsResolved.length > 0) {
    sections.push(`Conflict Resolution: ${params.conflictsResolved[0]}`);
  }

  let block = sections.join('\n');
  if (block.length > maxChars) {
    block = `${block.slice(0, Math.max(120, maxChars - 3))}...`;
  }
  return { block, allocatedChars: block.length };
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
  const primarySkill = getSkillById(primaryId);

  // Select 0..3 distinct supporting skills strictly above score threshold (never load all 11 skills)
  const maxSupporting = actionFastPath ? 1 : 3;
  const supportingSkills: MevoSkillDefinition[] = [];
  const seenSkillIds = new Set<SkillId>([primarySkill.skillId]);
  const deduplicatedSkillIds: SkillId[] = [];

  for (const cand of nonAuditorRanked) {
    if (seenSkillIds.has(cand.skillId)) {
      if (cand.skillId !== primarySkill.skillId) deduplicatedSkillIds.push(cand.skillId);
      continue;
    }
    if (cand.score < (actionFastPath ? 3.2 : 2.1)) continue;
    supportingSkills.push(getSkillById(cand.skillId));
    seenSkillIds.add(cand.skillId);
    if (supportingSkills.length >= maxSupporting) break;
  }

  // Compound explain + action: ensure both analytical skill & rendering/chart skill participate
  if (
    normalization.isCompoundExplainAndAction &&
    !seenSkillIds.has('chart_visualization_rendering') &&
    DRAWING_RENDER_RE.test(effectiveText) &&
    supportingSkills.length < maxSupporting
  ) {
    const renderSkill = getSkillById('chart_visualization_rendering');
    supportingSkills.push(renderSkill);
    seenSkillIds.add(renderSkill.skillId);
  }

  // Attach Validation & Quality Auditor for analytical/research/script/multi-asset turns
  const needsAuditor =
    primarySkill.skillId !== 'validation_quality_auditor' &&
    (!actionFastPath ||
      normalization.ambiguityReasons.length > 0 ||
      Boolean(
        input.volumeProvenance &&
          /unavailable|synthetic|tick/i.test(input.volumeProvenance)
      ));

  const auditorSkill = needsAuditor ? getSkillById('validation_quality_auditor') : null;
  if (auditorSkill) {
    seenSkillIds.add(auditorSkill.skillId);
  }

  const activatedSkills: MevoSkillDefinition[] = [
    primarySkill,
    ...supportingSkills,
    ...(auditorSkill ? [auditorSkill] : []),
  ];

  const dependencyOrder: SkillExecutionStep[] = [...activatedSkills]
    .sort((a, b) => a.priorityOrder - b.priorityOrder)
    .map((s, idx) => ({
      stepOrder: idx + 1,
      phase: s.executionPhase,
      skillId: s.skillId,
      purpose: s.supportedTasks[0] || s.description,
      requiredTools: s.requiredAnalyticalTools,
    }));

  const resolvedKnowledgeDomains: KnowledgeDomainId[] = [
    ...new Set(activatedSkills.flatMap((s) => s.knowledgeDomains)),
  ];

  const permittedToolOperations = [
    ...new Set(activatedSkills.flatMap((s) => s.permittedToolOperations)),
  ];

  const requiredContextFields = [
    ...new Set(activatedSkills.flatMap((s) => s.requiredChartContext)),
  ];

  const conflictsResolved = resolveConflicts(ranked, effectiveText, input.semantic);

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

  const { block: promptGuidanceBlock, allocatedChars } = buildCompactGuidanceBlock({
    primarySkill,
    supportingSkills,
    auditorSkill,
    actionFastPath,
    maxChars: maxSkillPromptChars,
    normalizationSummary: normNotes.join('; ') || undefined,
    conflictsResolved,
  });

  const routingReason = `Primary: ${primarySkill.name}${
    supportingSkills.length > 0
      ? ` + Support: ${supportingSkills.map((s) => s.name).join(', ')}`
      : ''
  }${auditorSkill ? ' + Validation Auditor' : ''}`;

  return {
    planId: `skillplan_${Date.now().toString(36)}_${primarySkill.skillId.slice(0, 8)}`,
    registryVersion: MEVO_SKILL_REGISTRY_VERSION,
    createdAtMs: Date.now(),
    normalization,
    primarySkill,
    supportingSkills,
    auditorSkill,
    activatedSkillIds: [...seenSkillIds],
    dependencyOrder,
    resolvedKnowledgeDomains,
    permittedToolOperations,
    requiredContextFields,
    tokenBudget: {
      actionFastPath,
      maxSkillPromptChars,
      allocatedChars,
    },
    conflictsResolved,
    deduplicatedSkillIds,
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
    routingReason: plan.routingReason,
    ...(plan.normalization.isVoiceTranscript ? { isVoiceNormalized: true } : {}),
    ...(plan.normalization.selfCorrection.detected ? { selfCorrectionApplied: true } : {}),
  };
}
