/**
 * MEVO CHARTS AI — Skill Router, Execution Plan Builder & Token Budgeter (Batch 4, Stages D, E & J)
 *
 * Dynamically selects ONLY the needed primary skill + 0..3 supporting skills +
 * conditional Validation & Quality Auditor (never loading all 18 skills on every turn),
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
  /** Optional conversational context inherited from prior dialogue turns for follow-up routing. */
  conversationContextTerms?: string[];
  activeTask?: string;
  lastReferencedTopic?: string;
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
  /\b(multi-?timeframe|mtf|higher\s+timeframe|htf|lower\s+timeframe|ltf|top-?down|session|tokyo|asia|london|new\s+york|ny\s+open|overlap|dst|lookahead|resampl(?:e|ed))\b|\bcompare\b.*\b(?:1m|5m|15m|30m|1h|2h|4h|6h|12h|1d|1w|timeframe|chart)\b|\b(?:4h|1h|15m|1d|1w)\s+(?:chart|timeframe)\b/i;

const MULTI_ASSET_RE =
  /\b(forex|fx|eur\/?usd|gbp\/?usd|usd\/?jpy|usd\/?zar|eur\/?zar|gbp\/?zar|aud\/?usd|stock|stocks|equit(?:y|ies)|etf|indices|index|commodit(?:y|ies)|gold|xau|oil|wti|nyse|nasdaq|jse|lse|euronext|tsx|hkex|alpha\s+vantage|frankfurter|coin-m|usd-m|dividend|split|delayed|end\s+of\s+day|eod)\b/i;

const AUDITOR_EXPLICIT_RE =
  /\b(audit|validate|validation|verify|insufficient\s+data|repaint|lookahead|leakage|small\s+sample|overfit|overfitting|confidence|provenance|unavailable|different\s+reading|mismatch|discrepancy)\b/i;

const SET_CHART_CUE_RE =
  /\b(switch|change|set|flip|move|go)\b.*\b(symbol|pair|ticker|timeframe|tf|chart\s*type|candlestick|candles|hollow|ohlc|line\s*chart|heikin|renko|1s|1m|3m|5m|15m|30m|1h|2h|4h|6h|12h|1d|1w)\b|\b(switch|change|flip)\s+(?:to\s+)?(?:btc|eth|sol|eur\/?usd|gbp\/?usd|1m|5m|15m|1h|4h|1d|1w)\b/i;

const OPEN_MODULE_CUE_RE =
  /\b(?:open|launch|go\s+to|navigate\s+to|switch\s+to)\s+(?:the\s+|my\s+)?(?:(?:market\s+)?scanner|quant\s*lab|(?:mevo\s+)?script\s*studio|(?:trading\s+)?journal|(?:economic\s+|macro\s+)?calendar|fundamentals|intelligence(?:\s+hub)?|alerts?(?:\s+panel)?|workspaces?(?:\s+manager)?|(?:workspace\s+|global\s+)?settings|replay(?:\s+sessions)?|indicator\s+library|knowledge\s*cent(?:re|er))\b|\bshow\s+(?:me\s+)?(?:the\s+)?saved\s+replay\s+sessions?\b/i;

const NEGATED_OPEN_MODULE_RE =
  /\b(?:without\s+(?:opening|launching|switching\s+to|navigating\s+to)|don'?t\s+(?:open|launch|switch\s+to|navigate\s+to)|do\s+not\s+(?:open|launch|switch\s+to|navigate\s+to)|never\s+open)\b/i;

const QUESTION_ABOUT_OPEN_MODULE_RE =
  /^(?:what\s+(?:happens|would\s+happen|is|are|does)|how\s+(?:do|does|to)|explain|describe|tell\s+me\s+about|why\s+(?:do|does|is|are|would))\b/i;

function isExplicitOpenModuleCue(text: string): boolean {
  const q = text.trim();
  return (
    !NEGATED_OPEN_MODULE_RE.test(q) &&
    !QUESTION_ABOUT_OPEN_MODULE_RE.test(q) &&
    OPEN_MODULE_CUE_RE.test(q)
  );
}

const REPLAY_TOPIC_RE =
  /\b(market\s+replay|historical\s+replay|bar\s+replay|replay(?:\s+(?:mode|state|session|sessions|speed|coverage|timestamp|candle|candles|bar|bars|history|controls?|data|gaps?|markers?|status))?|playback|step\s+(?:forward|back(?:ward)?)|move\s+(?:forward|back(?:ward)?)\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:bars?|candles?)|go\s+back\s+(?:one|1)(?:\s+(?:more|bar|candle))?|(?:previous|yesterday(?:'s)?|prior|next)\s+(?:trading\s+)?session|(?:jump|go|take\s+me|seek|move)\s+(?:back\s+)?to\s+(?:the\s+)?(?:beginning|very\s+start|start|end|last\s+(?:bar|candle)|first\s+(?:bar|candle))|(?:beginning|start|end)\s+of\s+(?:the\s+)?(?:loaded\s+)?(?:history|bars?|candles?)|(?:seek|jump)\s+(?:replay\s+)?to\s+(?:\d{1,2}\s+)?(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b|warm(?:ing)?[\s-]*up|historical\s+(?:coverage|data\s+gaps?)|(?:last\s+)?confirmed\s+(?:candle|bar)|available\s+before\s+(?:this|the)\s+(?:candle|bar)|hypothetical\s+replay|no[\s-]*look[\s-]*ahead|rewind|fast[\s-]*forward|twice\s+(?:the\s+speed|as\s+fast)|half\s+(?:the\s+speed|as\s+fast)|go\s+back\s+one\s+more|pause\s+it\s+there)\b/i;

const REPLAY_CONTROL_ACTION_RE =
  /\b(?:start|stop|play|pause|resume|rewind|fast[\s-]*forward)\b.*\b(?:replay|playback)\b|\b(?:step|move|go|advance|rewind)\s+(?:forward|back(?:ward)?)\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|twenty|fifty)\s+(?:bars?|candles?)\b|\b(?:step|move|go)\s+(?:forward|back(?:ward)?)\b.*\b(?:bar|candle|replay|playback|session|one\s+more)\b|^(?:go|step|move)\s+(?:back|forward)\s+(?:one|1)(?:\s+(?:more|bar|candle))?[.!?]*$|\b(?:jump|go|take\s+me|skip|seek|move)\s+(?:back\s+)?to\s+(?:the\s+)?(?:previous|prev|prior|yesterday(?:'s)?|next)\s+(?:trading\s+)?session\b|\b(?:jump|go|take\s+me|seek|move)\s+(?:back\s+)?to\s+(?:the\s+)?(?:beginning|very\s+start|start|end|last\s+(?:bar|candle)|first\s+(?:bar|candle))(?:\s+of\s+(?:the\s+)?(?:loaded\s+)?(?:history|replay|bars?|candles?))?\b|\b(?:seek|jump)\s+(?:replay\s+)?to\s+(?:\d{4}-\d{2}-\d{2}(?:[t\s]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?z?)?|\d{10,13}|(?:\d{1,2}\s+)?(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+\d{1,2})?(?:,?\s+\d{4})?(?:\s+(?:at\s+)?\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:am|pm|utc|gmt))?)?)\b|\b(?:make|set|change)\s+(?:the\s+)?(?:replay(?:\s+speed)?|playback(?:\s+speed)?|it)\b.*\b(?:speed|twice\s+(?:the\s+speed|as\s+fast)|half\s+(?:the\s+speed|as\s+fast)|faster|slower|(?:0\.2|0\.5|1|2|5|10)\s*[x×])\b|^(?:pause|play|resume|stop)\s+(?:it|replay)(?:\s+(?:there|now))?[.!?]*$/i;

const NEGATED_REPLAY_CONTROL_RE =
  /\b(?:don'?t|do\s+not|without|never)\s+(?:start|stop|play|pause|resume|step|move|go|jump|seek|change|set)\b/i;

const QUESTION_ABOUT_REPLAY_RE =
  /^(?:what|how|why|explain|describe|are\s+there|are\s+any|is\s+replay|is\s+there|tell\s+me|compare)\b/i;

function isExplicitReplayControlCue(text: string): boolean {
  const q = text.trim();
  if (!q) return false;
  if (NEGATED_REPLAY_CONTROL_RE.test(q)) return false;
  if (QUESTION_ABOUT_REPLAY_RE.test(q)) return false;
  return REPLAY_CONTROL_ACTION_RE.test(q);
}

const ALERT_CUE_RE =
  /\b(alert|alerts|notify|notification|notifications|reminder|pause\s+alert|resume\s+alert|delete\s+alert|trigger\s+history|price\s+triggers?|triggers?\s+(?:go|went|firing|fired)|went\s+off)\b/i;

const SCANNER_DISCOVERY_RE =
  /\b(scanner|screener|market\s+scan|run\s+(?:a\s+)?scan|watchlists?|scan\s+template|ranking\s+profile|instrument\s+discovery|discover\s+(?:available\s+)?(?:instruments|symbols|tickers|assets)|available\s+instruments|supported\s+(?:tickers|symbols|assets|(?:market\s+data\s+)?providers?)|provider\s+coverage|catalog\s+search)\b/i;

const JOURNAL_HUB_RE =
  /\b(trading\s+journal|journal\s+(?:entr(?:y|ies)|trades?|notes?|stats?|analytics?)|my\s+trades|trade\s+log|r-?multiples?|attribution|log\s+(?:a\s+)?trade|record\s+(?:a\s+)?trade|intelligence\s+hub|research\s+packages?|saved\s+(?:research|packages?))\b/i;

const MACRO_CALENDAR_FUNDAMENTALS_RE =
  /\b(economic\s+calendar|calendar\s+(?:events?|health)|upcoming\s+events?|cpi|nfp|fomc|news\s+event|event\s+impact|funding\s+rate|funding\s+countdown|perpetual\s+funding|fundamentals?|valuation|p\/e|market\s+cap|fdv|supply\s+overhang|token\s+unlock|yield\s+spread|real\s+policy\s+rate|baseline\s+snapshot)\b/i;

const WORKSPACE_SETTINGS_RE =
  /\b(workspace|workspaces|save\s+workspace|load\s+workspace|chart\s+template|apply\s+template|settings|preferences|docking|dock\s+panel|undock|float\s+panel|popout|right\s+dock|bottom\s+dock)\b/i;

const SOFTWARE_ENGINEERING_RE =
  /\b(typescript|tsconfig|react\s*19?|vite\s*8?|biome|node:test|node\s+test|express\s*4?|canvas\s*2d|chartrenderer|lightweight\s+charts|vitest|eslint|prettier|stack\s*trace|type\s*error|debug|codebase|architecture|api\s+endpoint|unit\s+test|approval\s*lifecycle|hmac|mevo\s*script\s+(?:ast|compiler|lexer|parser|runtime|limits))\b/i;

const CASUAL_GREETING_RE =
  /^\s*(?:hi|hello|hey|yo|sup|good\s+(?:morning|afternoon|evening)|thanks?|thank\s+you|ok(?:ay)?|cool|got\s+it|bye)\b[\s!.,?]*$/i;

const SIMPLE_TERMINOLOGY_Q_RE =
  /^\s*(?:what\s+(?:is|are)|define|explain\s+(?:what|how)|meaning\s+of|what'?s\s+the\s+difference\s+between)\b/i;

const BUILTIN_ACTION_ALSO_REQUESTED_RE =
  /\b(add|remove|delete|toggle|hide|show|modify|update)\b.*\b(rsi|ema|sma|wma|hma|kama|macd|bollinger|bb|vwap|atr|stoch|supertrend|ichimoku|adx|cci|obv|mfi)\b/i;

// Natural paraphrased objective patterns (Batch 4.3) — avoids relying on exact technical keywords alone
const PARAPHRASED_HISTORICAL_SETUP_RE =
  /\b(?:worked\s+historically|performed\s+in\s+the\s+past|held\s+up\s+historically|tested?\s+(?:this|that|the)\s+setup|historical(?:ly)?\s+(?:results?|outcomes?|edge|track\s+record))\b/i;
const PARAPHRASED_BASELINE_COMPARE_RE =
  /\b(?:compare\s+(?:the\s+)?results?|benchmark\s+(?:against|vs)|against\s+a\s+simple\s+trend|simple\s+trend[- ]following|versus\s+(?:buy\s+and\s+hold|a\s+baseline))\b/i;
const PARAPHRASED_INDICATOR_BEHAVIOR_RE =
  /\b(?:why\s+does\s+(?:this|the)\s+indicator|behaves?\s+differently\s+(?:during|in)|sideways\s+market|choppy\s+market|flat\s+market)\b/i;
const PARAPHRASED_BREAKOUT_CONDITIONS_RE =
  /\b(?:common\s+conditions\s+before|what\s+(?:usually|typically)\s+happens?\s+before|preced(?:e|es|ed)\s+these\s+breakouts?|before\s+these\s+breakouts?)\b/i;
const PARAPHRASED_PATTERN_RELIABILITY_RE =
  /\b(?:actually\s+reliable|really\s+reliable|statistically\s+reliable|worth\s+trusting|genuinely\s+works?|just\s+(?:luck|noise|random))\b/i;
const PARAPHRASED_BUILD_INDICATOR_BEHAVIOR_RE =
  /\b(?:build|create|make|write)\s+(?:an?\s+)?indicator\s+that\s+(?:identifies|detects|spots|flags|highlights|tracks|measures)\b/i;
const PARAPHRASED_EXPLAIN_AND_MARK_RE =
  /\b(?:explain\s+what(?:'s|\s+is)\s+happening.*mark\s+it|walk\s+me\s+through.*mark\s+it|mark\s+it\s+on\s+my\s+chart|highlight\s+(?:it|this|that)\s+on\s+(?:my|the)\s+chart)\b/i;
const COMPOUND_EXPLAIN_AND_DRAW_RE =
  /\b(?:explain|what(?:'s|\s+is)\s+happening|walk\s+me\s+through|describe)\b.*\b(?:and|then)\s+(?:draw|mark|plot)\s+(?:it|this|that|them)\b/i;
const PARAPHRASED_SETUP_EFFECTIVENESS_RE =
  /\b(?:(?:whether|if)\s+(?:this|the|a)\s+(?:setup|strategy|pattern|approach|edge)\s+(?:actually\s+)?works?|does\s+(?:this|the)\s+(?:setup|strategy|pattern)\s+(?:actually\s+)?work|(?:setup|strategy|pattern|approach)\s+(?:has\s+)?worked|know\s+whether\s+(?:this|that)\s+(?:setup|strategy)\s+works?)\b/i;
const PARAPHRASED_HTF_STRUCTURE_COMPARE_RE =
  /\b(?:compare\s+(?:the\s+)?higher\s+timeframe|higher\s+timeframe\s+structure\s+(?:with|vs|against)\s+(?:the\s+)?current|bigger\s+picture\s+structure)\b/i;
const VAGUE_AMBIGUOUS_REQUEST_RE =
  /^\s*(?:(?:can\s+you\s+|please\s+)?(?:check\s+(?:this|it|that)|analy[sz]e\s+(?:it|this|that)|look\s+at\s+(?:this|that|it)|review\s+(?:this|that|it)|fix\s+(?:it|this|that)|improve\s+(?:this|it|that)|do\s+(?:this|it|that)|try\s+(?:this|it|that)|use\s+(?:this|that|it)|run\s+(?:this|it|that)|explain\s+(?:this|that|it))|what\s+do\s+you\s+think|is\s+(?:this|it|that)\s+good|help\s+me(?:\s+with\s+(?:this|it|that))?)\s*[?.!]*$/i;

function scoreSkills(
  normText: string,
  input: SkillRoutingInput,
  detectedAssetHints: MarketType[]
): SkillActivationCandidate[] {
  const ql = normText.toLowerCase();
  const scores = new Map<
    SkillId,
    { score: number; matched: string[]; breakdown: Record<string, number> }
  >();

  const bump = (id: SkillId, amount: number, signal: string, category = 'domain') => {
    const cur = scores.get(id) ?? { score: 0, matched: [], breakdown: {} };
    cur.score += amount;
    cur.breakdown[category] = Number(((cur.breakdown[category] ?? 0) + amount).toFixed(2));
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
  if (SET_CHART_CUE_RE.test(normText) || isExplicitOpenModuleCue(normText)) {
    bump('chart_intelligence', 3.6, 'chart_control_navigation_alert');
  }
  if (REPLAY_TOPIC_RE.test(normText)) {
    bump('market_replay_intelligence', 6.4, 'market_replay_pattern');
  }
  if (isExplicitReplayControlCue(normText)) {
    bump('market_replay_intelligence', 3.2, 'explicit_replay_control');
  }
  if (ALERT_CUE_RE.test(normText)) {
    bump('alerts_monitoring', 5.2, 'alerts_monitoring_pattern');
  }
  if (SCANNER_DISCOVERY_RE.test(normText)) {
    bump('market_scanner_discovery', 5.2, 'scanner_discovery_pattern');
  }
  if (/\bdiscover\s+(?:available\s+)?(?:instruments|symbols|tickers|assets)\b/i.test(normText)) {
    bump('market_scanner_discovery', 3.0, 'explicit_instrument_discovery');
  }
  if (JOURNAL_HUB_RE.test(normText)) {
    bump('journal_research_attribution', 5.4, 'journal_hub_pattern');
  }
  if (MACRO_CALENDAR_FUNDAMENTALS_RE.test(normText)) {
    bump('macro_calendar_fundamentals', 5.4, 'macro_fundamentals_pattern');
  }
  if (WORKSPACE_SETTINGS_RE.test(normText)) {
    bump('workspace_settings_docking', 5.0, 'workspace_settings_pattern');
  }
  if (SOFTWARE_ENGINEERING_RE.test(normText)) {
    bump('mevo_software_engineering', 5.8, 'software_engineering_pattern');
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
  const isVagueStandalone = VAGUE_AMBIGUOUS_REQUEST_RE.test(normText);
  if (
    !isVagueStandalone &&
    (input.activeIndicatorIds?.length ?? 0) > 0 &&
    /\b(this|current|active|my|indicator|reading|different|it|that)\b/i.test(normText)
  ) {
    bump('technical_indicator_engineering', 2.8, 'active_chart_indicators');
  }
  if (
    !isVagueStandalone &&
    (input.activeDrawingTools?.length ?? 0) > 0 &&
    /\b(drawing|drawings|trendline|line|fib|channel|box|remove|delete|it|that)\b/i.test(normText)
  ) {
    bump('chart_visualization_rendering', 2.4, 'active_chart_drawings');
  }
  if (input.hasAttachment) {
    bump('quantitative_mathematics', 1.6, 'attached_context');
    bump('chart_intelligence', 1.2, 'attached_context');
  }

  // Natural paraphrased objective signals (Batch 4.3)
  if (PARAPHRASED_HISTORICAL_SETUP_RE.test(normText)) {
    bump('strategy_research', 8.6, 'objective:historical_setup_evaluation', 'objective');
    bump('quantitative_mathematics', 3.8, 'objective:historical_setup_stats', 'objective');
    bump('validation_quality_auditor', 2.4, 'objective:historical_validation', 'objective');
  }
  if (PARAPHRASED_BASELINE_COMPARE_RE.test(normText)) {
    bump('strategy_research', 5.0, 'objective:baseline_comparison', 'objective');
    bump('quantitative_mathematics', 2.6, 'objective:comparison_metrics', 'objective');
  }
  if (PARAPHRASED_INDICATOR_BEHAVIOR_RE.test(normText)) {
    bump('technical_indicator_engineering', 4.8, 'objective:indicator_regime_behavior', 'objective');
    bump('market_structure_price_action', 2.4, 'objective:sideways_regime_context', 'objective');
  }
  if (PARAPHRASED_BREAKOUT_CONDITIONS_RE.test(normText)) {
    bump('quantitative_mathematics', 8.8, 'objective:breakout_preconditions_quant', 'objective');
    bump('market_structure_price_action', 3.4, 'objective:breakout_preconditions_structure', 'objective');
  }
  if (PARAPHRASED_PATTERN_RELIABILITY_RE.test(normText)) {
    bump('quantitative_mathematics', 5.2, 'objective:pattern_reliability_stats', 'objective');
    bump('validation_quality_auditor', 3.8, 'objective:pattern_reliability_audit', 'objective');
    bump('market_structure_price_action', 2.4, 'objective:pattern_context', 'objective');
  }
  if (PARAPHRASED_BUILD_INDICATOR_BEHAVIOR_RE.test(normText)) {
    bump('indicator_mevo_script_creation', 5.8, 'objective:build_indicator_from_behavior', 'objective');
  }
  if (PARAPHRASED_EXPLAIN_AND_MARK_RE.test(normText) || COMPOUND_EXPLAIN_AND_DRAW_RE.test(normText)) {
    bump('chart_intelligence', 5.2, 'objective:explain_chart_state', 'objective');
    bump('chart_visualization_rendering', 4.4, 'objective:mark_on_chart', 'objective');
  }
  if (PARAPHRASED_SETUP_EFFECTIVENESS_RE.test(normText)) {
    bump('strategy_research', 6.4, 'objective:setup_effectiveness_strategy', 'objective');
    bump('quantitative_mathematics', 4.2, 'objective:setup_effectiveness_quant', 'objective');
    bump('validation_quality_auditor', 2.6, 'objective:setup_effectiveness_audit', 'objective');
  }
  if (PARAPHRASED_HTF_STRUCTURE_COMPARE_RE.test(normText)) {
    bump('multi_timeframe_sessions', 5.0, 'objective:htf_comparison', 'objective');
    bump('market_structure_price_action', 3.8, 'objective:structure_comparison', 'objective');
  }

  // Specific chart intelligence fallback signal (before measuring direct vs context signal strength)
  if (
    /\b(chart|what'?s\s+happening|overview|summarize|summarise|latest\s+bar|price|journal|previous\s+move\s+started|where\s+the\s+move)\b/i.test(
      normText
    )
  ) {
    bump('chart_intelligence', 3.6, 'chart_situation_query', 'context');
  }

  // Strong explicit direct prompt overrides weak prior conversation topic so topic switches stay clean
  const directNonAuditorTop = Math.max(
    0,
    ...[...scores.entries()]
      .filter(([id]) => id !== 'validation_quality_auditor')
      .map(([, data]) => data.score)
  );
  const hasStrongDirectIntent = directNonAuditorTop >= 3.6 && !isVagueStandalone;

  // Conversation context inheritance for short follow-ups (gentle, never overrides strong direct signals)
  const convTermsText = [
    ...(input.conversationContextTerms ?? []),
    input.activeTask ?? '',
    input.lastReferencedTopic ?? '',
  ]
    .join(' ')
    .trim()
    .toLowerCase();
  if (convTermsText.length >= 3 && !hasStrongDirectIntent) {
    for (const skill of MEVO_AI_SKILLS) {
      let ctxMatches = 0;
      for (const c of skill.triggerConcepts) {
        if (c.length >= 3 && convTermsText.includes(c.toLowerCase())) {
          ctxMatches++;
          if (ctxMatches <= 2) {
            bump(skill.skillId, 1.4, `conv_context:${c}`, 'conversation');
          }
        }
      }
    }
    if (STRATEGY_CREATION_OR_TEST_RE.test(convTermsText)) {
      bump('strategy_research', 2.4, 'conv_domain:strategy', 'conversation');
    }
    if (ORDER_FLOW_RE.test(convTermsText)) {
      bump('volume_order_flow', 2.4, 'conv_domain:order_flow', 'conversation');
    }
    if (STRUCTURE_PA_RE.test(convTermsText)) {
      bump('market_structure_price_action', 2.4, 'conv_domain:structure', 'conversation');
    }
    if (INDICATOR_ENGINEERING_RE.test(convTermsText)) {
      bump('technical_indicator_engineering', 2.4, 'conv_domain:indicator', 'conversation');
    }
    if (COMPOUND_SCRIPT_RE.test(convTermsText)) {
      bump('indicator_mevo_script_creation', 2.4, 'conv_domain:script', 'conversation');
    }
    if (QUANT_MATH_RE.test(convTermsText)) {
      bump('quantitative_mathematics', 2.4, 'conv_domain:quant', 'conversation');
    }
    if (MTF_SESSION_RE.test(convTermsText)) {
      bump('multi_timeframe_sessions', 2.4, 'conv_domain:mtf', 'conversation');
    }
    if (DRAWING_RENDER_RE.test(convTermsText)) {
      bump('chart_visualization_rendering', 2.4, 'conv_domain:drawing', 'conversation');
    }
    if (MULTI_ASSET_RE.test(convTermsText)) {
      bump('multi_asset_market_intelligence', 2.4, 'conv_domain:multi_asset', 'conversation');
    }
    if (ALERT_CUE_RE.test(convTermsText)) {
      bump('alerts_monitoring', 2.4, 'conv_domain:alerts', 'conversation');
    }
    if (SCANNER_DISCOVERY_RE.test(convTermsText)) {
      bump('market_scanner_discovery', 2.4, 'conv_domain:scanner', 'conversation');
    }
    if (JOURNAL_HUB_RE.test(convTermsText)) {
      bump('journal_research_attribution', 2.4, 'conv_domain:journal', 'conversation');
    }
    if (MACRO_CALENDAR_FUNDAMENTALS_RE.test(convTermsText)) {
      bump('macro_calendar_fundamentals', 2.4, 'conv_domain:macro_calendar', 'conversation');
    }
    if (WORKSPACE_SETTINGS_RE.test(convTermsText)) {
      bump('workspace_settings_docking', 2.4, 'conv_domain:workspace', 'conversation');
    }
    if (SOFTWARE_ENGINEERING_RE.test(convTermsText)) {
      bump('mevo_software_engineering', 2.4, 'conv_domain:engineering', 'conversation');
    }
    if (REPLAY_TOPIC_RE.test(convTermsText)) {
      bump('market_replay_intelligence', 2.6, 'conv_domain:replay', 'conversation');
    }
  }



  // Pure action disambiguation boost: draw/overlay -> rendering; add/modify indicator -> indicator_engineering
  if (input.isActionFastPath) {
    if (
      (DRAWING_RENDER_RE.test(normText) || EXPLICIT_OVERLAY_ACTION_RE.test(normText)) &&
      !INDICATOR_ENGINEERING_RE.test(normText)
    ) {
      bump('chart_visualization_rendering', 2.4, 'fast_action_draw', 'fast_action');
    } else if (INDICATOR_ENGINEERING_RE.test(normText)) {
      bump('technical_indicator_engineering', 2.4, 'fast_action_indicator', 'fast_action');
    }
  }

  return [...scores.entries()]
    .map(([skillId, data]) => ({
      skillId,
      score: Number(data.score.toFixed(2)),
      matchedSignals: data.matched,
      scoreBreakdown: data.breakdown,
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
    'macro_calendar_fundamentals',
    'market_scanner_discovery',
    'journal_research_attribution',
    'market_replay_intelligence',
  ];

  return auditorWorthyPrimaryOrSupport.some((id) => allSelectedIds.has(id));
}

function resolveConflictsAndTools(params: {
  activatedSkills: MevoSkillDefinition[];
  addedDependencyIds: SkillId[];
  normText: string;
  input: SkillRoutingInput;
  isCompoundExplainAndAction: boolean;
  needsRoutingClarification?: boolean;
}): {
  permittedToolOperations: string[];
  deferredClarificationOperations: string[];
  suppressedOperations: string[];
  conflictDecisions: ConflictDecision[];
  conflictsResolved: string[];
} {
  const {
    activatedSkills,
    addedDependencyIds,
    normText,
    input,
    isCompoundExplainAndAction,
    needsRoutingClarification,
  } = params;
  const activeIds = activatedSkills.map((s) => s.skillId);
  const unionOps = new Set<string>(activatedSkills.flatMap((s) => s.permittedToolOperations));
  const suppressedSet = new Set<string>();
  const conflictDecisions: ConflictDecision[] = [];

  const isClarificationMode = Boolean(
    needsRoutingClarification ||
      (input.semantic?.shouldClarify && input.semantic?.requiresChartMutation !== true)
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
      !isExplicitOpenModuleCue(normText)
    ) {
      suppressedSet.add('open_module');
      navSuppressed.push('open_module');
    }
    if (unionOps.has('control_replay') && !isExplicitReplayControlCue(normText)) {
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
  if (needsRoutingClarification) {
    // Low-confidence routing clarification MUST NOT pre-authorize deferred chart mutations.
    deferredClarificationOperations = [];
  } else if (isClarificationMode && !isReadOnlyTurn) {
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
      !isExplicitOpenModuleCue(normText)
    ) {
      deferredSuppressed.add('open_module');
    }
    if (unionOps.has('control_replay') && !isExplicitReplayControlCue(normText)) {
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
    normNotes.push('Voice normalized');
  }
  if (normalization.selfCorrection.detected) {
    normNotes.push(
      `Self-correction (${normalization.selfCorrection.cuePhrase} -> ${normalization.selfCorrection.retainedClause.slice(0, 48)})`
    );
  }
  if (normalization.negatedTargets && normalization.negatedTargets.length > 0) {
    normNotes.push(`Protected/excluded: ${normalization.negatedTargets.slice(0, 3).join(', ')}`);
  }
  if (normalization.isCompoundExplainAndAction) {
    normNotes.push('Compound explain+action coordinated');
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

  // Analysis mode: prioritized section ordering so essential procedure, inputs/tools,
  // mandatory safety/evidence/causality rules, and auditor gate ALWAYS appear before
  // optional supporting details, normalization notes, or conflict traces.
  const headerLine = `ACTIVE_SKILL_PLAN (Registry v${MEVO_SKILL_REGISTRY_VERSION}):`;
  const primaryLine = `Primary Skill: ${primarySkill.name} (v${primarySkill.version}) — ${primarySkill.description}`;
  const procedureText = primarySkill.analyticalProcedures?.[0]
    ? `Procedure: ${primarySkill.analyticalProcedures[0]}`
    : null;
  const inputsLine = `Inputs/Tools: ${[...primarySkill.requiredChartContext.slice(0, 4), ...primarySkill.requiredAnalyticalTools.slice(0, 3)].join(', ')}`;
  const safeguardsLine = `Mandatory Rules: ${[...primarySkill.evidenceRequirements, ...primarySkill.qualityValidationRules].slice(0, 3).join(' ; ')}`;
  const structureLine = `Required Structure: ${primarySkill.expectedOutputStructure.join(' | ')}`;

  const coreLines = [headerLine, primaryLine, procedureText, inputsLine, safeguardsLine, structureLine].filter(
    (x): x is string => Boolean(x)
  );
  const sections: string[] = [...coreLines];

  let auditorLen = 0;
  if (auditorSkill) {
    const line = `Quality Auditor Gate (${auditorSkill.name}): ${auditorSkill.qualityValidationRules.join(' ; ')}`;
    auditorLen = line.length;
    sections.push(line);
  }

  let supportingLen = 0;
  const includedSupporting: MevoSkillDefinition[] = [];
  const excludedOptionalSkillSections: SkillId[] = [];
  if (supportingSkills.length > 0) {
    const currentLen = sections.join('\n').length;
    const candidateFullLine = `Supporting Skills (${supportingSkills.length}): ${supportingSkills
      .map((s) => `${s.name} [${s.qualityValidationRules[0] || s.evidenceRequirements[0]}]`)
      .join(' || ')}`;
    if (currentLen + 1 + candidateFullLine.length <= safeMax || safeMax >= 2100) {
      supportingLen = candidateFullLine.length;
      sections.push(candidateFullLine);
      includedSupporting.push(...supportingSkills);
    } else {
      // Include supporting skills in priority order that fit cleanly without ever sacrificing mandatory rules
      let runningLen = currentLen;
      const fitParts: string[] = [];
      for (const s of supportingSkills) {
        const part = `${s.name} [${s.qualityValidationRules[0] || s.evidenceRequirements[0]}]`;
        const extra = (fitParts.length === 0 ? 'Supporting Skills: '.length + 1 : ' || '.length) + part.length;
        if (runningLen + extra <= safeMax) {
          fitParts.push(part);
          runningLen += extra;
          includedSupporting.push(s);
        } else {
          excludedOptionalSkillSections.push(s.skillId);
        }
      }
      if (fitParts.length > 0) {
        const line = `Supporting Skills (${fitParts.length}): ${fitParts.join(' || ')}`;
        supportingLen = line.length;
        sections.push(line);
      }
    }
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
    excludedOptionalSkillSections,
    sectionSizes: {
      primary: coreLines.join('\n').length,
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
      (COMPOUND_SCRIPT_RE.test(effectiveText) && isExplicitOpenModuleCue(effectiveText)));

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
    (normalization.isCompoundExplainAndAction ||
      COMPOUND_EXPLAIN_AND_DRAW_RE.test(effectiveText) ||
      EXPLICIT_OVERLAY_ACTION_RE.test(effectiveText)) &&
    !selectedIds.has('chart_visualization_rendering') &&
    (DRAWING_RENDER_RE.test(effectiveText) ||
      COMPOUND_EXPLAIN_AND_DRAW_RE.test(effectiveText) ||
      EXPLICIT_OVERLAY_ACTION_RE.test(effectiveText))
  ) {
    const renderSkill = getSkill('chart_visualization_rendering');
    if (renderSkill) {
      supportingSkills.push(renderSkill);
      selectedIds.add(renderSkill.skillId);
    }
  }

  // Deadlock prevention for explicit module navigation or chart switch paired with other actions
  if (
    (input.intent === 'open_module' || isExplicitOpenModuleCue(effectiveText)) &&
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
  const candidateSupporting = [...supportingSkills];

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

  // Explainable routing confidence & ambiguity assessment (evaluated BEFORE tool/plan finalization)
  // Measure the actually selected primary skill score (including explicit validation_quality_auditor primaries)
  // so unambiguous auditor requests are never falsely downgraded to low-confidence clarification mode.
  const selectedPrimaryScore =
    primaryId === 'validation_quality_auditor'
      ? (ranked.find((c) => c.skillId === 'validation_quality_auditor')?.score ?? 0)
      : (nonAuditorRanked[0]?.score ?? 0);
  const topScore = selectedPrimaryScore;
  const secondScore =
    primaryId === 'validation_quality_auditor'
      ? (ranked.find((c) => c.skillId !== 'validation_quality_auditor')?.score ?? 0)
      : (nonAuditorRanked[1]?.score ?? 0);
  const scoreMargin = topScore - secondScore;
  const hasConversationContext = Boolean(
    input.conversationContextTerms?.some((t) => t.trim().length > 0) || input.activeTask?.trim()
  );
  const isVaguePrompt =
    VAGUE_AMBIGUOUS_REQUEST_RE.test(effectiveText) && !hasConversationContext;
  const hasConfidentSemanticIntent = Boolean(
    input.semantic &&
      input.semantic.confidence >= 0.75 &&
      !input.semantic.shouldClarify &&
      input.semantic.ambiguousReferences.length === 0 &&
      input.semantic.primaryIntent !== 'follow_up_clarification'
  );
  let routingConfidence: 'high' | 'medium' | 'low' = 'high';
  let needsRoutingClarification = false;
  let routingClarificationReason: string | undefined;

  if (
    isVaguePrompt ||
    (topScore < 2.2 &&
      !CASUAL_GREETING_RE.test(effectiveText) &&
      !actionFastPath &&
      !hasConfidentSemanticIntent)
  ) {
    routingConfidence = 'low';
    needsRoutingClarification = true;
    routingClarificationReason =
      'Request lacks sufficient domain detail or active conversation context to select a specialist confidently.';
  } else if (scoreMargin < 1.0 && topScore > 0 && secondScore >= 3.0) {
    routingConfidence = 'medium';
  } else if (topScore < 3.6 && !CASUAL_GREETING_RE.test(effectiveText)) {
    routingConfidence = 'medium';
  }

  const conflictRes = resolveConflictsAndTools({
    activatedSkills: finalOrderedSkills,
    addedDependencyIds: finalRes.addedDependencies.filter((id) => finalSkillIds.includes(id)),
    normText: effectiveText,
    input,
    isCompoundExplainAndAction:
      normalization.isCompoundExplainAndAction || COMPOUND_EXPLAIN_AND_DRAW_RE.test(effectiveText),
    needsRoutingClarification,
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

  // Clarification status check: enforce both explicit semantic clarification AND low-confidence routing clarification
  if (planStatus === 'complete') {
    const isClarificationTurn = Boolean(
      needsRoutingClarification ||
        (input.semantic?.shouldClarify && !input.semantic.requiresChartMutation)
    );
    if (isClarificationTurn) {
      planStatus = 'clarification_required';
    }
  }

  const promptGuidanceBlock = finalGuidance.block;
  const topCandidateScores = ranked.slice(0, 4);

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
    routingConfidence,
    needsRoutingClarification,
    ...(routingClarificationReason ? { routingClarificationReason } : {}),
    topCandidateScores,
    promptGuidanceBlock,
  };
}

export function summarizeSkillPlan(plan: SkillExecutionPlan): CompactSkillPlanSummary {
  const primarySignals = plan.topCandidateScores?.find(
    (c) => c.skillId === plan.primarySkill.skillId
  )?.matchedSignals;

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
    ...(plan.routingConfidence ? { routingConfidence: plan.routingConfidence } : {}),
    ...(plan.needsRoutingClarification ? { needsRoutingClarification: true } : {}),
    ...(plan.routingClarificationReason
      ? { routingClarificationReason: plan.routingClarificationReason }
      : {}),
    ...(primarySignals?.length ? { routingSignals: primarySignals.slice(0, 6) } : {}),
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
