/**
 * MEVO CHARTS AI — Conversation-Scoped Dialogue Context & Ambiguous Intent Resolver
 *
 * Bridges short, natural, or voice-transcribed follow-ups ("Proceed.", "Continue.",
 * "Go ahead.", "Yes.", "Do it.", "Carry on.", "The second one.", "No, make it 50.")
 * to the active conversation's actual task, pending question, options, proposal,
 * workflow stage, constraints, and live chart state.
 *
 * Security boundary:
 *   - Strictly conversation-scoped: never reads or merges state from other conversations.
 *   - Never fabricates context when no task/proposal/question exists.
 *   - Never guesses when multiple alternatives or pending actions exist.
 *   - Separates conversational confirmation from execution authorization:
 *     `canAutoAuthorizeExecution` is ALWAYS `false` for chart modifications and
 *     destructive actions so Phase 1/Phase 2 verification and approval gates remain intact.
 */

import { IND_CATALOG } from '../indicators';
import type {
  AiConversation,
  AiMessage,
  ChartConfig,
  ConversationDialogueState,
  ConversationMemoryRecord,
  DialogueAuthorizationScope,
  DialogueOptionItem,
  DialogueResolutionDecision,
} from '../../types/mevo';
import { detectStaleChartContext, resolveActiveParameterContext } from './conversationMemory';
import { normalizeConversationalPrompt } from './skills/naturalLanguage';

const DIALOGUE_STATE_TTL_MS = 30 * 60 * 1000;

const AFFIRMATIVE_CONTINUATION_RE =
  /^(?:(?:yes|yeah|yep|yup|sure|ok|okay|alright|fine|great|good|sounds\s+good|that'?s\s+fine|looks\s+good|perfect)(?:\s*[,!]?\s*|\s+))*(?:proceed|continue|go\s+ahead(?:\s+and\s+(?:proceed|continue|do\s+(?:it|that)))?|carry\s+on|keep\s+going(?:\s+from\s+there)?|do\s+it|do\s+that|go\s+for\s+it|let'?s\s+(?:do\s+(?:it|that|this)|proceed|continue|go\s+ahead)|move\s+(?:on|forward)|next(?:\s+step)?|resume(?:\s+that|\s+from\s+there|\s+where\s+we\s+left\s+off)?|(?:continue|pick\s+up|carry\s+on)\s+(?:from\s+)?where\s+we\s+left\s+off|go\s+back\s+to\s+(?:what\s+we\s+were\s+doing|the\s+(?:previous|unfinished)\s+task)|continue\s+from\s+there|follow\s+through|make\s+it\s+happen)$/i;

const RESUME_INTERRUPTED_RE =
  /\b(?:where\s+we\s+left\s+off|what\s+we\s+were\s+doing|previous\s+task|unfinished\s+task|back\s+to\s+our\s+audit|back\s+to\s+the\s+audit)\b/i;

const BARE_AFFIRMATIVE_RE =
  /^(?:yes|yeah|yep|yup|sure|ok|okay|alright|that'?s\s+fine|that'?s\s+the\s+(?:right\s+)?one|the\s+right\s+one|fine|sounds\s+good|looks\s+good|agreed|confirmed|affirmative|go)$/i;

const NEXT_STEP_RE = /^(?:next|next\s+step|what'?s\s+next|move\s+to\s+the\s+next(?:\s+step)?|continue\s+to\s+the\s+next(?:\s+step)?)$/i;

const SAME_OR_PREVIOUS_RE =
  /^(?:(?:yes|yeah|yep|yup|sure|ok|okay)\s*[,!]?\s*)?(?:(?:the\s+)?same(?:\s+one|\s+as\s+before)?|do\s+the\s+previous\s+one|use\s+the\s+previous\s+one|(?:use|apply|try|check)\s+(?:that|it|this)(?:\s+one)?|(?:do\s+)?that\s+one|the\s+previous\s+one|the\s+earlier\s+(?:one|suggestion|proposal)|repeat\s+the\s+last(?:\s+one)?)$/i;

const REPEAT_LAST_ACTION_RE =
  /^(?:do\s+(?:that|it)\s+again|repeat\s+(?:that|that\s+action|the\s+last\s+action)|run\s+(?:that|it)\s+again)$/i;

const UNDO_LAST_ACTION_RE =
  /\b(?:undo|revert|roll\s*back)\s+(?:that|the)?\s*(?:last|previous|most\s+recent)?\s*(?:change|action|edit|modification|indicator|drawing)?\b/i;

const BULK_OR_OTHER_CHART_RE =
  /\b(?:do\s+the\s+same\s+(?:for|on)\s+the\s+other\s+(?:chart|symbol|pair|tab|window|market)|apply\s+(?:that|it|this)\s+to\s+(?:all\s+of\s+them|every\s+(?:chart|indicator|one)|all\s+(?:charts|indicators)))\b/i;

const RECENT_OBJECT_REF_RE =
  /\b(?:the\s+one\s+we\s+just\s+(?:added|created|drew|put|inserted|modified|updated)|the\s+(?:last|previous)\s+(?:indicator|drawing)(?:\s+we\s+(?:added|modified|updated|drew))?|i\s+meant\s+the\s+(?:previous|last)\s+(?:indicator|drawing|one))\b/i;

const KEEP_ELSE_SAME_RE =
  /^(?:keep\s+everything\s+else\s+(?:the\s+)?same|leave\s+everything\s+else\s+(?:unchanged|the\s+same)|same\s+settings\s+otherwise)$/i;

const REJECT_OR_CANCEL_RE =
  /^(?:cancel(?:\s+that|\s+it)?|stop|abort|never\s*mind(?:\s+that)?|nevermind|forget\s+it|dismiss|no\s+thanks|skip\s+(?:it|that)|don'?t\s+(?:do\s+(?:it|that)|proceed|continue)|not\s+now)$/i;

const BARE_REJECTION_RE = /^(?:no|nope|nah|not\s+that(?:\s+one)?|wrong\s+one|reject)$/i;

const REPEAT_OR_EXPLAIN_RE =
  /^(?:(?:can\s+you\s+)?(?:repeat|explain|clarify|elaborate|restate|summarize|summarise)(?:\s+(?:that|it|again|this|more))?|what\s+do\s+you\s+mean|why|how\s+so|tell\s+me\s+more)$/i;

const RATIONALE_FOLLOWUP_RE =
  /^(?:why\s+did\s+you\s+(?:choose|pick|select|recommend|suggest|use|say)\s+(?:that|this|it|those|them)(?:\s+one)?|why\s+(?:that|this)\s+one|what\s+made\s+you\s+(?:choose|pick|recommend|suggest)\s+(?:that|this|it))$/i;

const CLARITY_FOLLOWUP_RE =
  /^(?:(?:can|could)\s+you\s+(?:make|explain|put)\s+(?:that|this|it)\s+(?:clearer|simpler|in\s+simpler\s+terms|more\s+clearly|plain(?:er|\s+english)?)|make\s+(?:that|it)\s+(?:clearer|simpler)|simplify\s+(?:that|it|this)|in\s+simpler\s+terms|more\s+simply|be\s+more\s+specific)$/i;

const COMPARE_BOTH_RE =
  /^(?:(?:yes|yeah|yep|yup|sure|ok|okay|alright|please)(?:\s*[,!]?\s*|\s+))*(?:compare\s+(?:both(?:\s+of\s+them)?|the\s+two|both\s+options|them(?:\s+both)?)|check\s+both|analyze\s+both|analyse\s+both|look\s+at\s+both|show\s+both)$/i;

const COMPARATIVE_PREVIOUS_RE =
  /\bcompare\s+(?:it|that|this(?:\s+one)?)\s+(?:with|to|against)\s+(?:the\s+)?(?:previous|last|earlier|other)\s*(?:one|option|indicator|setup|result)?\b/i;

const STRATEGY_PIVOT_RE =
  /^(?:let'?s\s+(?:take|try|use)\s+a\s+different\s+(?:approach|angle|direction|method)|try\s+a\s+different\s+(?:approach|angle)|different\s+approach|let'?s\s+approach\s+this\s+differently|switch\s+approaches?)$/i;

const MISUNDERSTANDING_RE =
  /^(?:that\s+(?:isn'?t|is\s+not|wasn'?t|was\s+not)\s+what\s+i\s+meant|no,?\s+that'?s\s+not\s+(?:it|what\s+i\s+meant)|you\s+misunderstood(?:\s+me)?|not\s+what\s+i\s+(?:meant|asked(?:\s+for)?))(?:\s*[,.:;—-]+\s*(.+))?$/i;

const REUSE_SETTINGS_RE =
  /^(?:(?:please\s+)?use\s+the\s+same\s+(?:settings?|parameters?|config(?:uration)?|setup)|keep\s+the\s+same\s+(?:settings?|parameters?)|same\s+(?:settings?|parameters?)(?:\s+as\s+before)?)$/i;

const EXPLAIN_BEFORE_ACTION_RE =
  /\b(?:explain(?:\s+that|\s+it|\s+what\s+you'?d\s+do)?\s+before\s+(?:doing|making|applying|changing)\s+(?:anything|any\s+changes?)|before\s+(?:doing|making|applying|changing)\s+(?:anything|any\s+changes?)[^.?!]{0,40}explain|without\s+(?:changing|modifying|touching|mutating)\s+(?:my\s+|the\s+)?chart|ask\s+me\s+before\s+(?:applying|making|doing)\s+(?:any\s+)?changes?|don'?t\s+(?:change|modify|touch|mutate)\s+(?:anything|my\s+chart|the\s+chart)(?:\s+yet)?)\b/i;

const CONSTRAINT_FOCUS_RE =
  /\b(?:start\s+with|focus\s+on|only(?:\s+on|\s+for|\s+the)?|limit\s+to|restrict\s+to|stick\s+to|keep\s+(?:the\s+)?focus\s+on|specifically|without\s+(?:changing|removing|touching))\s+([^.!?\n]{3,90})/i;

const OPTION_ORDINAL_MAP: Array<{ pattern: RegExp; indexFromStart?: number; fromEnd?: number; isOther?: boolean }> = [
  { pattern: /\b(?:first(?:\s+(?:one|option|choice|item|indicator|drawing|line))?|old(?:er)?\s+(?:one|line|drawing|indicator)|earlier\s+(?:one|line|drawing|indicator)|option\s*1|#1|\b1st\b)(?!\s+(?:time|bar|candle|day|week|hour|minute|step|turn|message))\b/i, indexFromStart: 0 },
  { pattern: /\b(?:second(?:\s+(?:one|option|choice|item|indicator|drawing|line))?|option\s*2|#2|\b2nd\b)(?!\s+(?:time|bar|candle|day|week|hour|minute|step|turn|message))\b/i, indexFromStart: 1 },
  { pattern: /\b(?:third(?:\s+(?:one|option|choice|item|indicator|drawing|line))?|option\s*3|#3|\b3rd\b)(?!\s+(?:time|bar|candle|day|week|hour|minute|step|turn|message))\b/i, indexFromStart: 2 },
  { pattern: /\b(?:fourth(?:\s+(?:one|option|choice|item|indicator|drawing|line))?|option\s*4|#4|\b4th\b)(?!\s+(?:time|bar|candle|day|week|hour|minute|step|turn|message))\b/i, indexFromStart: 3 },
  { pattern: /\b(?:(?:last|final|new(?:er)?|latest)\s+(?:one|option|choice|item|line|drawing)|latter)\b/i, fromEnd: 1 },
  { pattern: /\b(?:the\s+)?other(?:\s+(?:one|option|choice|item|indicator|drawing|line))?(?!\s+(?:chart|symbol|pair|tab|window|market|timeframe|panel|screen|strategy))\b/i, isOther: true },
];

const SPOKEN_PARAM_NUMBERS: Record<string, string> = {
  'two hundred': '200',
  'two-hundred': '200',
  'one hundred': '100',
  'one-hundred': '100',
  'hundred': '100',
  'fifty': '50',
  'thirty four': '34',
  'thirty-four': '34',
  'twenty one': '21',
  'twenty-one': '21',
  'twenty': '20',
  'fourteen': '14',
  'twelve': '12',
  'ten': '10',
  'nine': '9',
  'eight': '8',
  'seven': '7',
  'six': '6',
  'five': '5',
  'four': '4',
  'three': '3',
  'two': '2',
  'one': '1',
};

const SPOKEN_PARAM_NUMBER_RE = new RegExp(
  `\\b(to|use|make\\s+it|set\\s+(?:it\\s+)?to|change\\s+(?:it|that)\\s+to|switch\\s+(?:it|that)\\s+to)\\s+(${Object.keys(SPOKEN_PARAM_NUMBERS).join('|')})\\b`,
  'gi'
);

const CHART_ACTION_VERB_RE =
  /\b(?:add|put|plot|insert|enable|turn\s+on|show|draw|mark|remove|delete|clear|hide|toggle|change|update|modify|set|switch|apply|undo|revert)\b/i;

const DESTRUCTIVE_HINT_RE =
  /\b(?:remove\s+all|delete\s+all|clear\s+all|clear\s+drawings|wipe|reset\s+chart|apply\s+to\s+all)\b/i;

const EXPLANATION_TASK_RE =
  /\b(?:comparison\s+table|organi[sz]e\s+the\s+results|explain|explanation|summary|report|breakdown|walkthrough|describe|outline)\b/i;

const RESEARCH_TASK_RE =
  /\b(?:review|audit|analy[sz]e|analysis|validation|compare|comparison|research|inspect|check|evaluate|backtest|regime|structure)\b/i;

function stripEdgePunct(text: string): string {
  return text.replace(/^[,\s;:]+|[.!?,;:]+$/g, '').trim();
}

function normalizeSpokenParamWords(text: string): string {
  return text.replace(SPOKEN_PARAM_NUMBER_RE, (_full, prefix: string, word: string) => {
    const digits = SPOKEN_PARAM_NUMBERS[word.toLowerCase()];
    return digits ? `${prefix} ${digits}` : _full;
  });
}

function normalizeFollowUpText(raw: string, isVoiceTranscript?: boolean): string {
  const normalized = normalizeConversationalPrompt(raw, { isVoiceTranscript });
  let text = normalizeSpokenParamWords(normalized.normalizedPrompt.trim());
  // Strip harmless leading fillers / conversational acknowledgements for voice & typed parity
  text = text
    .replace(/^(?:(?:uh+|um+|er+|hmm+|hey|hi|well|so|actually|okay|ok|alright|yeah|yes)(?:\s*,\s*|\s+))+/i, (prefix) => {
      const stripped = text.slice(prefix.length).trim();
      if (!stripped) return prefix;
      // Preserve "actually" only if the remainder does not already read as a clear revision/action
      if (/\bactually\b/i.test(prefix) && !/^(?:change|make|set|use|go|proceed|continue|carry|keep|remove|add)/i.test(stripped)) {
        return prefix;
      }
      // Keep compound affirmations like "yeah ok go ahead and continue" intact if prefix stripped to a continuation
      return '';
    })
    .trim();
  return stripEdgePunct(text);
}

function extractNumberedOptions(text: string): DialogueOptionItem[] {
  const lines = text.split('\n');
  const options: DialogueOptionItem[] = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    const numMatch = line.match(/^(?:(\d{1,2})[.)]|[-*]\s+(?:option\s+(\d{1,2})[:.)]?))\s+(.{3,160})$/i);
    if (!numMatch) continue;
    const label = numMatch[3].trim().replace(/\s+/g, ' ');
    if (label.length < 3) continue;
    options.push({
      index: options.length,
      label,
      objectKind: 'option',
    });
  }
  return options.length >= 2 ? options.slice(0, 8) : [];
}

function extractLastQuestion(text: string): string | undefined {
  const sentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  for (let i = sentences.length - 1; i >= 0; i--) {
    if (sentences[i].endsWith('?')) {
      return sentences[i];
    }
  }
  return undefined;
}

function extractProposalAndStage(text: string): {
  proposal?: string;
  currentStage?: string;
  lastCompletedStep?: string;
  isCompleted?: boolean;
} {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  let proposal: string | undefined;
  let currentStage: string | undefined;
  let lastCompletedStep: string | undefined;
  let isCompleted = false;

  const completedMatch = cleaned.match(
    /(?:i\s+have|we\s+have|i'?ve|we'?ve)\s+completed\s+([^.!?]{4,120})/i
  );
  if (completedMatch) {
    lastCompletedStep = completedMatch[1].trim();
  }

  const nextStageMatch = cleaned.match(
    /(?:the\s+)?(?:next\s+step|remaining\s+stage|remaining\s+task|next\s+stage|next\s+phase)\s+is\s+(?:to\s+)?([^.!?]{4,140})/i
  );
  if (nextStageMatch) {
    currentStage = nextStageMatch[1].trim();
    proposal = nextStageMatch[1].trim();
  }

  const offerMatch = cleaned.match(
    /(?:i\s+can|i'?ll|i\s+will|let\s+me)\s+([^.!?]{4,140}?)(?:\s*\.\s*(?:would\s+you\s+like|shall\s+i|should\s+i|want\s+me\s+to)|[.!?]?$)/i
  );
  if (offerMatch && !proposal) {
    proposal = offerMatch[1].trim();
  }

  if (!proposal) {
    const questionOfferMatch = cleaned.match(
      /(?:would\s+you\s+like\s+(?:me\s+to|to)|shall\s+i|should\s+i|do\s+you\s+want\s+me\s+to|want\s+me\s+to)\s+([^?]{4,140})\?/i
    );
    if (questionOfferMatch) {
      proposal = questionOfferMatch[1].trim();
    }
  }

  if (
    !nextStageMatch &&
    !extractLastQuestion(text) &&
    /\b(?:all\s+stages?\s+(?:are\s+)?complete|review\s+is\s+complete|task\s+(?:is\s+)?complete|everything\s+(?:is\s+)?done|finished\s+all)\b/i.test(
      cleaned
    )
  ) {
    isCompleted = true;
  }

  return { proposal, currentStage, lastCompletedStep, isCompleted };
}

function extractPresentedChartItems(
  text: string,
  chart: ChartConfig
): DialogueOptionItem[] {
  const textLower = text.toLowerCase();
  const found: Array<{ pos: number; item: DialogueOptionItem }> = [];

  for (const ind of chart.indicators) {
    const metaName = IND_CATALOG.find((m) => m.id === ind.id)?.name || '';
    const candidates = [
      ind.scriptName?.toLowerCase(),
      ind.id.toLowerCase(),
      metaName.toLowerCase(),
    ].filter((v): v is string => Boolean(v && v.length >= 2));

    let bestPos = -1;
    for (const c of candidates) {
      const re = new RegExp(`\\b${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      const m = textLower.match(re);
      if (m && m.index !== undefined && (bestPos === -1 || m.index < bestPos)) {
        bestPos = m.index;
      }
    }
    if (bestPos !== -1) {
      found.push({
        pos: bestPos,
        item: {
          index: 0,
          label: ind.scriptName || `${ind.id.toUpperCase()}${ind.period ? ` (${ind.period})` : ''}`,
          objectUid: ind.uid,
          objectId: ind.id,
          objectKind: 'indicator',
        },
      });
    }
  }

  for (const d of chart.drawings) {
    const tokens = [d.name?.toLowerCase(), d.tool.toLowerCase()].filter(
      (v): v is string => Boolean(v && v.length >= 3)
    );
    let bestPos = -1;
    for (const tok of tokens) {
      const idx = textLower.indexOf(tok);
      if (idx !== -1 && (bestPos === -1 || idx < bestPos)) {
        bestPos = idx;
      }
    }
    if (bestPos !== -1) {
      found.push({
        pos: bestPos,
        item: {
          index: 0,
          label: d.name || `${d.tool} #${d.id}`,
          objectUid: String(d.id),
          objectId: d.tool,
          objectKind: 'drawing',
        },
      });
    }
  }

  found.sort((a, b) => a.pos - b.pos);
  return found.map((entry, idx) => ({ ...entry.item, index: idx }));
}

const KNOWN_INDICATOR_MENTIONS: ReadonlyArray<{ id: string; label: string; re: RegExp }> = [
  { id: 'rsi', label: 'RSI', re: /\brsi\b/i },
  { id: 'macd', label: 'MACD', re: /\bmacd\b/i },
  { id: 'ema', label: 'EMA', re: /\bema\b/i },
  { id: 'sma', label: 'SMA', re: /\bsma\b/i },
  { id: 'vwap', label: 'VWAP', re: /\bvwap\b/i },
  { id: 'bb', label: 'Bollinger Bands', re: /\b(?:bollinger(?:\s+bands)?|bb)\b/i },
  { id: 'atr', label: 'ATR', re: /\batr\b/i },
  { id: 'stoch', label: 'Stochastic', re: /\bstoch(?:astic)?\b/i },
  { id: 'adx', label: 'ADX', re: /\badx\b/i },
  { id: 'supertrend', label: 'Supertrend', re: /\bsupertrend\b/i },
  { id: 'obv', label: 'OBV', re: /\bobv\b/i },
  { id: 'cvd', label: 'CVD', re: /\bcvd\b/i },
  { id: 'ichimoku', label: 'Ichimoku', re: /\bichimoku\b/i },
  { id: 'cci', label: 'CCI', re: /\bcci\b/i },
  { id: 'mfi', label: 'MFI', re: /\bmfi\b/i },
  { id: 'kc', label: 'Keltner Channels', re: /\b(?:keltner(?:\s+channels?)?|kc)\b/i },
  { id: 'dc', label: 'Donchian Channels', re: /\b(?:donchian(?:\s+channels?)?|dc)\b/i },
];

/**
 * Extracts distinct indicators mentioned in the previous assistant message so follow-ups
 * like "Yes, compare both." resolve cleanly even when those indicators are not yet on the chart.
 */
function extractMentionedComparisonOptions(text: string): DialogueOptionItem[] {
  const hits: Array<{ pos: number; id: string; label: string }> = [];
  for (const spec of KNOWN_INDICATOR_MENTIONS) {
    const m = text.match(spec.re);
    if (m && m.index !== undefined) {
      hits.push({ pos: m.index, id: spec.id, label: spec.label });
    }
  }
  hits.sort((a, b) => a.pos - b.pos);
  return hits.slice(0, 4).map((h, index) => ({
    index,
    label: h.label,
    objectId: h.id,
    objectKind: 'option',
  }));
}

function extractConstraintsFromMessages(messages: readonly AiMessage[]): string[] {
  const constraints: string[] = [];
  for (const msg of messages) {
    if (msg.role !== 'user') continue;
    const m = msg.text.match(CONSTRAINT_FOCUS_RE);
    if (m?.[1]) {
      const phrase = m[0].trim().replace(/\s+/g, ' ');
      if (!constraints.some((c) => c.toLowerCase() === phrase.toLowerCase())) {
        constraints.push(phrase);
      }
    }
  }
  return constraints.slice(-6);
}

function classifyAuthorizationScope(
  proposalOrActionText: string,
  hasPendingDestructiveAction: boolean
): DialogueAuthorizationScope {
  if (hasPendingDestructiveAction || DESTRUCTIVE_HINT_RE.test(proposalOrActionText)) {
    return 'destructive_action';
  }
  if (CHART_ACTION_VERB_RE.test(proposalOrActionText)) {
    return 'chart_modification';
  }
  if (EXPLANATION_TASK_RE.test(proposalOrActionText)) {
    return 'explanation';
  }
  if (RESEARCH_TASK_RE.test(proposalOrActionText)) {
    return 'research_task';
  }
  return 'workflow_step';
}

function pickInitialActiveTask(messages: readonly AiMessage[]): string | undefined {
  const userMsgs = messages.filter((m) => m.role === 'user' && m.text.trim().length > 0);
  // Walk backwards to find the most recent substantive task-setting instruction (not a 1-2 word follow-up)
  for (let i = userMsgs.length - 1; i >= 0; i--) {
    const clean = stripEdgePunct(userMsgs[i].text.trim());
    const looksLikeShortRevision =
      /^(?:no[,\s]+|actually[,\s]+|instead[,\s]+|wait[,\s]+|make\s+it|change\s+it|set\s+it|switch\s+it)\b/i.test(
        clean
      ) && clean.split(/\s+/).length <= 8;
    const looksLikeOptionSelection =
      OPTION_ORDINAL_MAP.some((r) => r.pattern.test(clean)) && clean.split(/\s+/).length <= 8;
    if (
      clean.length >= 12 &&
      !AFFIRMATIVE_CONTINUATION_RE.test(clean) &&
      !BARE_AFFIRMATIVE_RE.test(clean) &&
      !NEXT_STEP_RE.test(clean) &&
      !SAME_OR_PREVIOUS_RE.test(clean) &&
      !REJECT_OR_CANCEL_RE.test(clean) &&
      !BARE_REJECTION_RE.test(clean) &&
      !REPEAT_OR_EXPLAIN_RE.test(clean) &&
      !CONSTRAINT_FOCUS_RE.test(clean) &&
      !looksLikeShortRevision &&
      !looksLikeOptionSelection
    ) {
      return clean.slice(0, 220);
    }
  }
  return userMsgs[0]?.text.trim().slice(0, 220);
}

/**
 * Derives structured, conversation-scoped dialogue state from the current conversation's
 * messages, memory, and live chart. Never inspects or leaks data from other conversations.
 */
export function deriveDialogueStateFromConversation(
  conversation: AiConversation,
  memory: ConversationMemoryRecord | null | undefined,
  chart: ChartConfig,
  nowMs: number = Date.now()
): ConversationDialogueState {
  const convId = conversation.id;
  const messages = conversation.messages.filter(
    (m) => !m.isContext && !m.id.startsWith('welcome') && m.text.trim().length > 0
  );
  const recentMessages = messages.slice(-12);

  const lastAssistant = [...recentMessages].reverse().find((m) => m.role === 'assistant');
  const lastUser = [...recentMessages].reverse().find((m) => m.role === 'user');
  const existingState =
    memory?.dialogueState?.conversationId === convId ? memory.dialogueState : undefined;

  const pendingActionReferences: string[] = [];
  let hasPendingDestructiveAction = false;
  for (const m of recentMessages) {
    for (const ar of m.actionResults || []) {
      if (ar.status === 'awaiting_approval') {
        pendingActionReferences.push(ar.label || ar.id);
        if (ar.destructive) hasPendingDestructiveAction = true;
      }
    }
  }

  const pendingClar =
    memory?.pendingClarification &&
    (!memory.pendingClarification.conversationId ||
      memory.pendingClarification.conversationId === convId)
      ? memory.pendingClarification
      : null;

  const lastAssistantText = lastAssistant?.text ?? '';
  const pendingQuestion = pendingClar?.question ?? extractLastQuestion(lastAssistantText);
  const numberedOptions = extractNumberedOptions(lastAssistantText);
  const pendingOptions: DialogueOptionItem[] =
    pendingClar && pendingClar.candidates.length > 0
      ? pendingClar.candidates.map((c, idx) => ({
          index: idx,
          label: c.name,
          description: c.description,
          objectUid: c.uid,
          objectId: c.id,
          objectKind: c.drawingId !== undefined ? 'drawing' : 'indicator',
        }))
      : numberedOptions;

  const { proposal, currentStage, lastCompletedStep, isCompleted } =
    extractProposalAndStage(lastAssistantText);

  // Preserve an unfinished multi-step workflow across brief off-topic Q&A turns
  let recoveredStage = currentStage;
  let recoveredCompleted = lastCompletedStep;
  let recoveredWorkflowTask: string | undefined;
  if (!recoveredStage && !isCompleted) {
    const assistantMsgs = recentMessages.filter((m) => m.role === 'assistant');
    for (let i = assistantMsgs.length - 2; i >= 0; i--) {
      const priorInfo = extractProposalAndStage(assistantMsgs[i].text);
      if (priorInfo.currentStage && !priorInfo.isCompleted) {
        recoveredStage = priorInfo.currentStage;
        recoveredCompleted = recoveredCompleted ?? priorInfo.lastCompletedStep;
        const idxInRecent = recentMessages.indexOf(assistantMsgs[i]);
        if (idxInRecent > 0) {
          recoveredWorkflowTask = pickInitialActiveTask(recentMessages.slice(0, idxInRecent));
        }
        break;
      }
    }
  }

  const presentedChartItems = extractPresentedChartItems(lastAssistantText, chart);

  const extractedConstraints = extractConstraintsFromMessages(recentMessages);
  const mergedConstraints = Array.from(
    new Set([...(existingState?.conversationConstraints || []), ...extractedConstraints])
  ).slice(-6);

  const activeTask =
    recoveredWorkflowTask ||
    pickInitialActiveTask(recentMessages) ||
    existingState?.activeTask ||
    (pendingClar?.originalInstruction ? pendingClar.originalInstruction.slice(0, 220) : undefined);

  const effectiveProposal =
    proposal ??
    (pendingOptions.length === 1
      ? pendingOptions[0].label
      : !lastAssistant
        ? existingState?.lastAssistantProposal
        : undefined);
  const effectivePendingQuestion =
    pendingQuestion ?? (!lastAssistant ? existingState?.pendingQuestion : undefined);

  let taskStatus: ConversationDialogueState['taskStatus'] = 'idle';
  if (pendingClar || pendingOptions.length >= 2 || pendingActionReferences.length > 0) {
    taskStatus = 'awaiting_decision';
  } else if (effectivePendingQuestion || effectiveProposal) {
    taskStatus = 'awaiting_decision';
  } else if (isCompleted) {
    taskStatus = 'completed';
  } else if (currentStage || lastCompletedStep || activeTask) {
    taskStatus = 'active';
  } else if (existingState?.taskStatus === 'cancelled') {
    taskStatus = 'cancelled';
  }

  const pendingDecision =
    pendingActionReferences.length > 0
      ? `Pending approval for: ${pendingActionReferences.join(', ')}`
      : pendingOptions.length >= 2
        ? `Choose among ${pendingOptions.length} presented options`
        : effectiveProposal && effectivePendingQuestion
          ? effectiveProposal
          : hasPendingDestructiveAction
            ? 'Confirmation required for destructive chart action'
            : !lastAssistant
              ? existingState?.pendingDecision
              : undefined;

  // Respect explicit TTL on existing dialogue state if proposal has aged out
  const proposalTimestampMs =
    lastAssistant && (proposal || pendingQuestion || pendingOptions.length > 0)
      ? nowMs
      : existingState?.proposalTimestampMs;
  const expiresAtMs =
    lastAssistant && (proposal || pendingQuestion || pendingOptions.length > 0)
      ? nowMs + DIALOGUE_STATE_TTL_MS
      : existingState?.expiresAtMs ??
        (proposalTimestampMs ? proposalTimestampMs + DIALOGUE_STATE_TTL_MS : undefined);

  return {
    conversationId: convId,
    taskStatus,
    activeTask,
    pendingQuestion: effectivePendingQuestion,
    pendingDecision,
    pendingOptions,
    lastUserInstruction: lastUser?.text.trim().slice(0, 220) ?? existingState?.lastUserInstruction,
    lastAssistantProposal: effectiveProposal,
    currentWorkflowStage: recoveredStage ?? existingState?.currentWorkflowStage,
    lastCompletedStep: recoveredCompleted ?? existingState?.lastCompletedStep,
    unresolvedClarification: pendingClar,
    pendingActionReferences,
    conversationConstraints: mergedConstraints,
    presentedChartItems,
    proposalTimestampMs,
    expiresAtMs,
    updatedAtMs: nowMs,
  };
}

function resolveOptionFromUtterance(
  normalizedText: string,
  options: readonly DialogueOptionItem[],
  excludeUid?: string
): { option: DialogueOptionItem | null; ambiguous: boolean } {
  if (options.length === 0) return { option: null, ambiguous: false };
  const lower = normalizedText.toLowerCase();

  // Exact or clear substring label match
  const labelMatches = options.filter(
    (opt) =>
      lower === opt.label.toLowerCase() ||
      (opt.objectId && lower === opt.objectId.toLowerCase()) ||
      (opt.label.length >= 4 && lower.includes(opt.label.toLowerCase()))
  );
  if (labelMatches.length === 1) return { option: labelMatches[0], ambiguous: false };
  if (labelMatches.length > 1) return { option: null, ambiguous: true };

  // Ordinal / positional matching
  for (const rule of OPTION_ORDINAL_MAP) {
    if (!rule.pattern.test(lower)) continue;
    if (rule.isOther) {
      if (options.length === 2) {
        if (excludeUid && options[1].objectUid === excludeUid) {
          return { option: options[0], ambiguous: false };
        }
        return { option: options[1], ambiguous: false };
      }
      return { option: null, ambiguous: true };
    }
    if (rule.fromEnd !== undefined) {
      const idx = options.length - rule.fromEnd;
      return idx >= 0 && idx < options.length
        ? { option: options[idx], ambiguous: false }
        : { option: null, ambiguous: true };
    }
    if (rule.indexFromStart !== undefined) {
      return rule.indexFromStart < options.length
        ? { option: options[rule.indexFromStart], ambiguous: false }
        : { option: null, ambiguous: true };
    }
  }

  return { option: null, ambiguous: false };
}

function extractInlineParameterRevision(text: string): Record<string, unknown> {
  const normalized = normalizeSpokenParamWords(text);
  const params: Record<string, unknown> = {};
  const periodMatch =
    normalized.match(/\b(?:make|change|set|switch|update)\s+(?:it|that(?:\s+one)?|this|the\s+\w+)?\s*(?:to\s+)?(\d{1,3})\b/i) ||
    normalized.match(/\b(?:make\s+it|set\s+(?:it\s+)?to|use)\s+(\d{1,3})\b/i) ||
    normalized.match(/\b(\d{1,3})\s+instead\b/i) ||
    normalized.match(/^(?:no[,\s]+)?(\d{1,3})$/i);
  if (periodMatch?.[1]) {
    const num = Number(periodMatch[1]);
    if (Number.isFinite(num) && num >= 1 && num <= 500) {
      params.period = num;
    }
  } else if (/\b(?:a\s+little\s+|slightly\s+)?(?:slower|longer\s+period|higher\s+period)\b/i.test(normalized)) {
    params.relativeAdjustment = { parameter: 'period', direction: 'increase' };
  } else if (/\b(?:a\s+little\s+|slightly\s+)?(?:faster|quicker|shorter\s+period|lower\s+period)\b/i.test(normalized)) {
    params.relativeAdjustment = { parameter: 'period', direction: 'decrease' };
  }
  return params;
}

const COMPARATIVE_TIMEFRAME_RE =
  /\bcompare\s+(?:it|that|this(?:\s+one)?)\s+(?:with|to|against)\s+(?:the\s+)?(1m|3m|5m|15m|30m|1h|2h|4h|6h|12h|1d|1w)(?:\s+(?:chart|timeframe|tf))?\b/i;
const DO_SAME_ON_SYMBOL_RE =
  /^(?:please\s+)?(?:do\s+the\s+same(?:\s+thing)?|apply\s+(?:that|it|the\s+same(?:\s+thing)?)|repeat\s+(?:that|the\s+same(?:\s+thing)?))\s+(?:on|for|to)\s+([A-Za-z]{2,10}(?:USDT|USD)?)$/i;
const REMOVE_WITH_LEAVE_RE =
  /^(?:please\s+)?(?:remove|delete|drop)\s+(.+?)\s*(?:,\s*)?(?:and|but)\s+(?:leave|keep|preserve)\s+(?:the\s+|my\s+)?(.+?)$/i;

function validateChartObjectExists(
  item: DialogueOptionItem,
  chart: ChartConfig
): boolean {
  if (item.objectKind === 'indicator') {
    if (item.objectUid) return chart.indicators.some((i) => i.uid === item.objectUid);
    if (item.objectId) {
      return chart.indicators.some((i) => i.id.toLowerCase() === item.objectId?.toLowerCase());
    }
  }
  if (item.objectKind === 'drawing') {
    if (item.objectUid) return chart.drawings.some((d) => String(d.id) === item.objectUid);
  }
  return true;
}

/**
 * Resolves a typed or voice-transcribed message against the active conversation's
 * structured dialogue state and live chart context.
 */
export function resolveContextualFollowUp(params: {
  userText: string;
  conversation: AiConversation;
  memory?: ConversationMemoryRecord | null;
  chart: ChartConfig;
  isVoiceTranscript?: boolean;
  nowMs?: number;
}): DialogueResolutionDecision {
  const nowMs = params.nowMs ?? Date.now();
  const raw = params.userText.trim();
  const baseState = deriveDialogueStateFromConversation(
    params.conversation,
    params.memory,
    params.chart,
    nowMs
  );

  // Enforce conversation isolation if caller passed memory from a different conversation
  if (params.memory?.conversationId && params.memory.conversationId !== params.conversation.id) {
    return {
      intent: 'ambiguous_intent',
      confidence: 'low',
      authorizationScope: 'none',
      requiresExplicitApproval: false,
      canAutoAuthorizeExecution: false,
      shouldRespondLocally: true,
      clarificationMessage:
        'I cannot reuse context from a different conversation. What would you like me to do on this chart?',
      preservedConstraints: [],
      reason: 'Cross-conversation memory isolation blocked mismatched conversationId.',
      nextDialogueState: {
        conversationId: params.conversation.id,
        taskStatus: 'idle',
        pendingOptions: [],
        pendingActionReferences: [],
        conversationConstraints: [],
        presentedChartItems: [],
        updatedAtMs: nowMs,
      },
    };
  }

  const normalized = normalizeFollowUpText(raw, params.isVoiceTranscript);
  const isExpired =
    typeof baseState.expiresAtMs === 'number' && nowMs > baseState.expiresAtMs;

  const isBareAffirmative = BARE_AFFIRMATIVE_RE.test(normalized);
  const isContinuation = AFFIRMATIVE_CONTINUATION_RE.test(normalized);
  const isResumeInterrupted = RESUME_INTERRUPTED_RE.test(normalized);
  const isNextStep = NEXT_STEP_RE.test(normalized);
  const isSameOrPrev = SAME_OR_PREVIOUS_RE.test(normalized);
  const isRepeatLastAction = REPEAT_LAST_ACTION_RE.test(normalized);
  const isUndoLast = UNDO_LAST_ACTION_RE.test(normalized);
  const isBulkOrOtherChart = BULK_OR_OTHER_CHART_RE.test(normalized);
  const isRecentObjectRef = RECENT_OBJECT_REF_RE.test(normalized);
  const isKeepElseSame = KEEP_ELSE_SAME_RE.test(normalized);
  const isCancel = REJECT_OR_CANCEL_RE.test(normalized);
  const isReject = BARE_REJECTION_RE.test(normalized);
  const isRepeatExplain = REPEAT_OR_EXPLAIN_RE.test(normalized);
  const isRationaleFollowUp = RATIONALE_FOLLOWUP_RE.test(normalized);
  const isClarityFollowUp = CLARITY_FOLLOWUP_RE.test(normalized);
  const isCompareBoth = COMPARE_BOTH_RE.test(normalized);
  const isComparativePrevious = COMPARATIVE_PREVIOUS_RE.test(normalized);
  const isStrategyPivot = STRATEGY_PIVOT_RE.test(normalized);
  const misunderstandingMatch = normalized.match(MISUNDERSTANDING_RE);
  const isReuseSettings = REUSE_SETTINGS_RE.test(normalized);
  const isExplainBeforeAction = EXPLAIN_BEFORE_ACTION_RE.test(raw);
  const staleChart = detectStaleChartContext(params.memory, params.chart);
  const lastAssistantTextForCompare =
    [...params.conversation.messages]
      .reverse()
      .find((m) => m.role === 'assistant' && !m.isContext && !m.id.startsWith('welcome'))?.text ??
    '';

  // 0. Explain-before-acting / explicit no-mutation guard ("Explain that before doing anything", "without changing my chart")
  if (isExplainBeforeAction) {
    const constraintPhrase = 'Explain first; do not modify the chart without explicit approval.';
    const mergedConstraints = Array.from(
      new Set([...baseState.conversationConstraints, constraintPhrase])
    ).slice(-6);
    const prior =
      baseState.lastAssistantProposal ||
      baseState.activeTask ||
      baseState.lastUserInstruction ||
      'the current request';
    return {
      intent: 'repeat_or_explain',
      confidence: 'high',
      authorizationScope: 'explanation',
      requiresExplicitApproval: true,
      canAutoAuthorizeExecution: false,
      shouldRespondLocally: false,
      enrichedPrompt: [
        `Read-only explanation requested before any action. Context: "${prior}".`,
        `User instruction: "${raw}".`,
        'STRICT CONSTRAINT: Do NOT add, remove, modify, or draw anything on the chart yet. Explain clearly first and ask for explicit approval before preparing chart mutations.',
      ].join(' '),
      preservedConstraints: mergedConstraints,
      reason: 'User explicitly required explanation and approval prior to any chart mutation.',
      nextDialogueState: {
        ...baseState,
        taskStatus: 'awaiting_decision',
        conversationConstraints: mergedConstraints,
        updatedAtMs: nowMs,
      },
    };
  }

  // 0a. Bulk / cross-chart ambiguous instructions ("Apply that to all of them", "Do the same for the other chart")
  if (isBulkOrOtherChart) {
    return {
      intent: 'ambiguous_intent',
      confidence: 'low',
      authorizationScope: 'chart_modification',
      requiresExplicitApproval: true,
      canAutoAuthorizeExecution: false,
      shouldRespondLocally: true,
      clarificationMessage:
        'Please specify the exact chart symbol or target indicators you want that applied to before I prepare any chart change.',
      preservedConstraints: baseState.conversationConstraints,
      reason: 'Bulk or cross-chart reference is ambiguous and cannot execute without explicit target selection.',
      nextDialogueState: baseState,
    };
  }

  // 0b. Undo last change (never misclassified as positional option "last")
  if (isUndoLast) {
    const appliedActions = params.conversation.messages
      .slice(-8)
      .flatMap((m) => (m.actionResults || []).filter((ar) => ar.status === 'applied'));
    const recentExecuted = params.memory?.executedActions?.slice(-5) || [];
    if (appliedActions.length === 0 && recentExecuted.length === 0) {
      return {
        intent: 'ambiguous_intent',
        confidence: 'low',
        authorizationScope: 'none',
        requiresExplicitApproval: false,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: true,
        clarificationMessage: 'I do not see a recent applied chart change to undo in this conversation.',
        preservedConstraints: baseState.conversationConstraints,
        reason: 'No applied action exists in this conversation to undo.',
        nextDialogueState: baseState,
      };
    }
    const lastLabel =
      appliedActions[appliedActions.length - 1]?.label ||
      recentExecuted[recentExecuted.length - 1]?.summary ||
      recentExecuted[recentExecuted.length - 1]?.toolName ||
      'the last change';
    return {
      intent: 'revise_instruction',
      confidence: 'high',
      authorizationScope: 'chart_modification',
      requiresExplicitApproval: true,
      canAutoAuthorizeExecution: false,
      shouldRespondLocally: false,
      enrichedPrompt: `User requested to undo the most recent applied change: "${lastLabel}". Validate live chart state and require explicit approval before mutating the chart.`,
      preservedConstraints: baseState.conversationConstraints,
      reason: `Bound undo request to most recent applied action ("${lastLabel}").`,
      nextDialogueState: {
        ...baseState,
        taskStatus: 'active',
        updatedAtMs: nowMs,
      },
    };
  }

  // 0c. Repeat last action ("Do that again.") — refuse to guess when multiple actions ran
  if (isRepeatLastAction) {
    const lastAssistantWithActions = [...params.conversation.messages]
      .reverse()
      .find((m) => m.role === 'assistant' && (m.actionResults || []).some((ar) => ar.status === 'applied'));
    const appliedInLastTurn = (lastAssistantWithActions?.actionResults || []).filter(
      (ar) => ar.status === 'applied'
    );
    if (appliedInLastTurn.length > 1) {
      const list = appliedInLastTurn.map((a, i) => `${i + 1}. ${a.label}`).join('\n');
      return {
        intent: 'ambiguous_intent',
        confidence: 'low',
        authorizationScope: 'none',
        requiresExplicitApproval: false,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: true,
        clarificationMessage: `Several actions ran in the previous turn. Which one would you like to repeat?\n${list}`,
        preservedConstraints: baseState.conversationConstraints,
        reason: 'Multiple recent applied actions make "do that again" ambiguous.',
        nextDialogueState: baseState,
      };
    }
    if (appliedInLastTurn.length === 1) {
      const only = appliedInLastTurn[0];
      return {
        intent: 'confirm_proposal',
        confidence: 'high',
        authorizationScope: 'chart_modification',
        requiresExplicitApproval: true,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: false,
        enrichedPrompt: `User asked to repeat the previous applied action: "${only.label}". Validate live chart state and enforce normal approval/verification gates before applying.`,
        preservedConstraints: baseState.conversationConstraints,
        reason: `Resolved repeat request to single prior applied action ("${only.label}").`,
        nextDialogueState: {
          ...baseState,
          taskStatus: 'active',
          updatedAtMs: nowMs,
        },
      };
    }
    return {
      intent: 'ambiguous_intent',
      confidence: 'low',
      authorizationScope: 'none',
      requiresExplicitApproval: false,
      canAutoAuthorizeExecution: false,
      shouldRespondLocally: true,
      clarificationMessage: 'Which previous action would you like me to repeat?',
      preservedConstraints: baseState.conversationConstraints,
      reason: 'No single prior applied action found to repeat.',
      nextDialogueState: baseState,
    };
  }

  // 0d. Recent chart object reference ("Remove the one we just added", "I meant the previous indicator")
  if (isRecentObjectRef) {
    const lastMod = params.memory?.chartRefs.lastModifiedIndicator;
    const refUid = lastMod?.uid || params.memory?.chartRefs.lastIndicatorUid;
    const refId = lastMod?.id || params.memory?.chartRefs.lastIndicatorId;
    const liveInd = params.chart.indicators.find(
      (i) => (refUid && i.uid === refUid) || (!refUid && refId && i.id.toLowerCase() === refId.toLowerCase())
    );
    if (!liveInd) {
      return {
        intent: 'ambiguous_intent',
        confidence: 'low',
        authorizationScope: 'none',
        requiresExplicitApproval: false,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: true,
        clarificationMessage:
          'I could not verify that recently referenced indicator on the active chart. Which current indicator did you mean?',
        preservedConstraints: baseState.conversationConstraints,
        reason: 'Recent indicator reference is missing or no longer exists on live chart.',
        nextDialogueState: baseState,
      };
    }
    const label =
      lastMod?.name ||
      liveInd.scriptName ||
      `${liveInd.id.toUpperCase()}${liveInd.period ? ` (${liveInd.period})` : ''}`;
    const isChartAction = CHART_ACTION_VERB_RE.test(normalized);
    return {
      intent: 'select_option',
      confidence: 'high',
      authorizationScope: isChartAction ? 'chart_modification' : 'workflow_step',
      requiresExplicitApproval: isChartAction,
      canAutoAuthorizeExecution: false,
      shouldRespondLocally: false,
      selectedOption: {
        index: 0,
        label,
        objectUid: liveInd.uid,
        objectId: liveInd.id,
        objectKind: 'indicator',
      },
      resolvedChartTarget: {
        uid: liveInd.uid,
        id: liveInd.id,
        label,
        kind: 'indicator',
      },
      enrichedPrompt: [
        `Resolved user reference "${raw}" to live chart indicator "${label}" (uid=${liveInd.uid}).`,
        baseState.activeTask ? `Active task: "${baseState.activeTask}".` : '',
        'Enforce existing approval and server verification gates before modifying the chart.',
      ]
        .filter(Boolean)
        .join(' '),
      preservedConstraints: baseState.conversationConstraints,
      reason: `Resolved recent indicator reference to live chart object "${label}".`,
      nextDialogueState: {
        ...baseState,
        taskStatus: 'active',
        updatedAtMs: nowMs,
      },
    };
  }

  // 0e. Keep everything else unchanged
  if (isKeepElseSame) {
    const prior = baseState.lastAssistantProposal || baseState.activeTask;
    if (!prior) {
      return {
        intent: 'ambiguous_intent',
        confidence: 'low',
        authorizationScope: 'none',
        requiresExplicitApproval: false,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: true,
        clarificationMessage: 'Which previous configuration or proposal should I keep unchanged?',
        preservedConstraints: [],
        reason: 'No active proposal or task to keep settings for.',
        nextDialogueState: baseState,
      };
    }
    return {
      intent: 'revise_instruction',
      confidence: 'high',
      authorizationScope: classifyAuthorizationScope(prior, false),
      requiresExplicitApproval: CHART_ACTION_VERB_RE.test(prior),
      canAutoAuthorizeExecution: false,
      shouldRespondLocally: false,
      enrichedPrompt: `Keep all parameters and constraints from "${prior}" unchanged unless explicitly revised by the user.`,
      preservedConstraints: Array.from(
        new Set([...baseState.conversationConstraints, 'keep everything else unchanged'])
      ).slice(-6),
      reason: 'User instructed to preserve all non-revised parameters of the active proposal.',
      nextDialogueState: {
        ...baseState,
        taskStatus: 'active',
        conversationConstraints: Array.from(
          new Set([...baseState.conversationConstraints, 'keep everything else unchanged'])
        ).slice(-6),
        updatedAtMs: nowMs,
      },
    };
  }

  // 0f. Comparative timeframe follow-up ("Compare that with the four-hour chart.")
  const compareTfMatch = normalized.match(COMPARATIVE_TIMEFRAME_RE);
  if (compareTfMatch?.[1]) {
    const targetTf = compareTfMatch[1].toLowerCase();
    const subject =
      params.memory?.lastInspectedObject?.label ||
      params.memory?.chartRefs.lastModifiedIndicator?.name ||
      baseState.lastAssistantProposal ||
      baseState.activeTask ||
      params.chart.symbol;
    return {
      intent: 'continue_task',
      conversationalIntent: 'comparison',
      confidence: 'high',
      authorizationScope: 'research_task',
      requiresExplicitApproval: false,
      canAutoAuthorizeExecution: false,
      shouldRespondLocally: false,
      enrichedPrompt: `Compare "${subject}" on the current ${params.chart.symbol} (${params.chart.tf}) chart with the ${targetTf} timeframe in strictly read-only mode. Do NOT switch or mutate the active chart.`,
      preservedConstraints: baseState.conversationConstraints,
      reason: `Resolved comparative timeframe follow-up against ${targetTf} while preserving subject "${subject}".`,
      nextDialogueState: {
        ...baseState,
        taskStatus: 'active',
        updatedAtMs: nowMs,
      },
    };
  }

  // 0g. Cross-symbol replay ("Do the same thing on ETH.")
  const doSameOnSymbolMatch = normalized.match(DO_SAME_ON_SYMBOL_RE);
  if (doSameOnSymbolMatch?.[1]) {
    const targetSymbol = doSameOnSymbolMatch[1].toUpperCase();
    const appliedFromMsgs = params.conversation.messages
      .slice(-8)
      .flatMap((m) => (m.actionResults || []).filter((ar) => ar.status === 'applied'));
    const recentExecuted = [...(params.memory?.executedActions || [])]
      .reverse()
      .filter((a) => a.status === 'applied');
    const lastMod = params.memory?.chartRefs.lastModifiedIndicator;
    const priorDesc =
      recentExecuted[0]?.summary ||
      appliedFromMsgs[appliedFromMsgs.length - 1]?.label ||
      (lastMod ? `${lastMod.name || lastMod.id}${lastMod.period ? ` (${lastMod.period})` : ''}` : undefined) ||
      baseState.lastAssistantProposal;
    if (!priorDesc) {
      return {
        intent: 'ambiguous_intent',
        conversationalIntent: 'clarification',
        confidence: 'low',
        authorizationScope: 'chart_modification',
        requiresExplicitApproval: true,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: true,
        clarificationMessage: `Which action or setup from this conversation would you like me to apply on ${targetSymbol}?`,
        preservedConstraints: baseState.conversationConstraints,
        reason: `No prior action or setup found to replay onto ${targetSymbol}.`,
        nextDialogueState: baseState,
      };
    }
    const activeParamCtx = resolveActiveParameterContext(params.memory, {
      conversationId: params.conversation.id,
      allowCrossSymbol: true,
      allowCrossTask: true,
      nowMs,
    });
    return {
      intent: 'continue_task',
      conversationalIntent: 'chart_mutation',
      confidence: 'high',
      authorizationScope: 'chart_modification',
      requiresExplicitApproval: true,
      canAutoAuthorizeExecution: false,
      shouldRespondLocally: false,
      inheritedParameters: activeParamCtx?.parameters,
      enrichedPrompt: `Apply the same prior setup ("${priorDesc}") targeting ${targetSymbol}. Check chart symbol context first and pass any chart mutation through standard approval and verification gates.`,
      preservedConstraints: baseState.conversationConstraints,
      reason: `Resolved cross-symbol replay onto ${targetSymbol} using prior action "${priorDesc}".`,
      nextDialogueState: {
        ...baseState,
        taskStatus: 'active',
        updatedAtMs: nowMs,
      },
    };
  }

  // 0h. Negation-protected removal ("Remove that and leave the moving average.", "Remove the old line, but leave the new one.")
  const removeLeaveMatch = normalized.match(REMOVE_WITH_LEAVE_RE);
  if (removeLeaveMatch?.[1] && removeLeaveMatch?.[2]) {
    const removeClause = removeLeaveMatch[1].trim().toLowerCase();
    const protectedTarget = removeLeaveMatch[2].trim().toLowerCase();
    const protectedConstraint = `Do not remove or modify protected target: ${protectedTarget}`;
    const mergedConstraints = Array.from(
      new Set([...baseState.conversationConstraints, protectedConstraint])
    ).slice(-6);

    const isProtectedInd = (ind: ChartConfig['indicators'][number]) => {
      const label = `${ind.id} ${ind.scriptName || ''} ${ind.period || ''}`.toLowerCase();
      if (protectedTarget.includes('moving average') && /^(?:ema|sma|wma|hma|kama)$/i.test(ind.id)) {
        return true;
      }
      return label.includes(protectedTarget) || protectedTarget.includes(ind.id.toLowerCase());
    };

    const mentionsLineOrDrawing = /\b(?:line|trendline|drawing|hline|vline|ray)\b/i.test(removeClause) ||
      /\b(?:new\s+one|old\s+one)\b/i.test(`${removeClause} ${protectedTarget}`);

    if (mentionsLineOrDrawing && params.chart.drawings.length > 0) {
      const sortedDrawings = [...params.chart.drawings].sort((a, b) => a.id - b.id);
      const protectedIds = new Set<number>();
      if (/\b(?:new(?:er)?|latest|second|last)\s+(?:one|line|drawing)\b/i.test(protectedTarget) && sortedDrawings.length >= 2) {
        protectedIds.add(sortedDrawings[sortedDrawings.length - 1].id);
      } else if (/\b(?:old(?:er)?|first|earlier)\s+(?:one|line|drawing)\b/i.test(protectedTarget) && sortedDrawings.length >= 2) {
        protectedIds.add(sortedDrawings[0].id);
      } else {
        for (const d of sortedDrawings) {
          const dLabel = `${d.tool} ${d.name || ''}`.toLowerCase();
          if (dLabel.includes(protectedTarget)) protectedIds.add(d.id);
        }
      }
      const candidates = sortedDrawings.filter((d) => !protectedIds.has(d.id));
      let chosenDrawing: ChartConfig['drawings'][number] | undefined;
      if (candidates.length === 1) {
        chosenDrawing = candidates[0];
      } else if (/\b(?:old(?:er)?|first|earlier)\b/i.test(removeClause) && candidates.length >= 1) {
        chosenDrawing = candidates[0];
      }
      if (chosenDrawing) {
        const label = chosenDrawing.name || `${chosenDrawing.tool} #${chosenDrawing.id}`;
        const chosenIdx = sortedDrawings.findIndex((d) => d.id === chosenDrawing.id);
        return {
          intent: 'select_option',
          conversationalIntent: 'drawing_operation',
          confidence: 'high',
          authorizationScope: 'destructive_action',
          requiresExplicitApproval: true,
          canAutoAuthorizeExecution: false,
          shouldRespondLocally: false,
          selectedOption: {
            index: chosenIdx >= 0 ? chosenIdx : 0,
            label,
            objectUid: String(chosenDrawing.id),
            objectId: chosenDrawing.tool,
            objectKind: 'drawing',
          },
          resolvedChartTarget: {
            uid: String(chosenDrawing.id),
            id: chosenDrawing.tool,
            label,
            kind: 'drawing',
          },
          enrichedPrompt: `Remove drawing "${label}" (drawingId=${chosenDrawing.id}) while leaving protected target "${protectedTarget}" untouched.`,
          preservedConstraints: mergedConstraints,
          reason: `Resolved removal to "${label}" while protecting "${protectedTarget}".`,
          nextDialogueState: {
            ...baseState,
            taskStatus: 'active',
            conversationConstraints: mergedConstraints,
            updatedAtMs: nowMs,
          },
        };
      }
      if (candidates.length >= 2) {
        const dList = candidates
          .map((d) => `#${d.id}: ${d.name || d.text || d.tool} (${d.tool})`)
          .join('\n');
        return {
          intent: 'ambiguous_intent',
          conversationalIntent: 'clarification',
          confidence: 'low',
          authorizationScope: 'destructive_action',
          requiresExplicitApproval: true,
          canAutoAuthorizeExecution: false,
          shouldRespondLocally: true,
          clarificationMessage: `I will leave "${protectedTarget}" untouched. Which of the remaining drawings should I remove?\n${dList}`,
          preservedConstraints: mergedConstraints,
          reason: `Multiple unprotected drawings match removal clause "${removeClause}".`,
          nextDialogueState: {
            ...baseState,
            conversationConstraints: mergedConstraints,
            updatedAtMs: nowMs,
          },
        };
      }
    }

    const unprotectedInds = params.chart.indicators.filter((ind) => !isProtectedInd(ind));
    if (unprotectedInds.length === 1 && /\b(?:that|it|other|one)\b/i.test(removeClause)) {
      const only = unprotectedInds[0];
      const label = only.scriptName || `${only.id.toUpperCase()}${only.period ? ` (${only.period})` : ''}`;
      return {
        intent: 'select_option',
        conversationalIntent: 'indicator_operation',
        confidence: 'high',
        authorizationScope: 'destructive_action',
        requiresExplicitApproval: true,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: false,
        selectedOption: {
          index: 0,
          label,
          objectUid: only.uid,
          objectId: only.id,
          objectKind: 'indicator',
        },
        resolvedChartTarget: {
          uid: only.uid,
          id: only.id,
          label,
          kind: 'indicator',
        },
        enrichedPrompt: `Remove "${label}" (uid=${only.uid}) while leaving protected "${protectedTarget}" untouched.`,
        preservedConstraints: mergedConstraints,
        reason: `Resolved negation-protected removal to "${label}" while leaving "${protectedTarget}" untouched.`,
        nextDialogueState: {
          ...baseState,
          taskStatus: 'active',
          conversationConstraints: mergedConstraints,
          updatedAtMs: nowMs,
        },
      };
    }

    const list = unprotectedInds
      .map((i, idx) => `${idx + 1}. ${i.scriptName || i.id.toUpperCase()}${i.period ? ` (${i.period})` : ''}`)
      .join('\n');
    return {
      intent: 'ambiguous_intent',
      conversationalIntent: 'clarification',
      confidence: 'low',
      authorizationScope: 'destructive_action',
      requiresExplicitApproval: true,
      canAutoAuthorizeExecution: false,
      shouldRespondLocally: true,
      clarificationMessage:
        unprotectedInds.length >= 2
          ? `I will leave "${protectedTarget}" untouched. Which of the remaining indicators did you want removed?\n${list}`
          : `I will leave "${protectedTarget}" untouched. Which specific item did you want me to remove?`,
      preservedConstraints: mergedConstraints,
      reason: `Removal target "${removeClause}" is ambiguous while "${protectedTarget}" is explicitly protected.`,
      nextDialogueState: {
        ...baseState,
        conversationConstraints: mergedConstraints,
        updatedAtMs: nowMs,
      },
    };
  }

  // 1. Rejection / Cancellation of current pending proposal or task
  if (isCancel || isReject) {
    const hasPending =
      baseState.taskStatus === 'awaiting_decision' ||
      baseState.taskStatus === 'active' ||
      Boolean(baseState.lastAssistantProposal);

    // Check for inline parameter correction: "No, make it 50" / "Not that one, use 21"
    const revisedParams = extractInlineParameterRevision(raw);
    if (Object.keys(revisedParams).length > 0 && (baseState.lastAssistantProposal || baseState.lastUserInstruction)) {
      const targetContext =
        baseState.lastAssistantProposal || baseState.activeTask || baseState.lastUserInstruction || '';
      const enriched = [
        `Conversational revision of previous proposal/instruction: "${targetContext}".`,
        baseState.conversationConstraints.length
          ? `Preserved constraints: ${baseState.conversationConstraints.join('; ')}.`
          : '',
        `User update: "${raw}". Apply the revised parameter(s) ${JSON.stringify(revisedParams)} while keeping the rest of the previous selection unchanged.`,
      ]
        .filter(Boolean)
        .join(' ');
      return {
        intent: 'revise_instruction',
        conversationalIntent: 'correction',
        confidence: 'high',
        authorizationScope: classifyAuthorizationScope(targetContext, false),
        requiresExplicitApproval: CHART_ACTION_VERB_RE.test(targetContext),
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: false,
        enrichedPrompt: enriched,
        preservedConstraints: baseState.conversationConstraints,
        revisedParameters: revisedParams,
        reason: 'User rejected only the previous parameter and provided a replacement value.',
        nextDialogueState: {
          ...baseState,
          taskStatus: 'active',
          updatedAtMs: nowMs,
        },
      };
    }

    if (hasPending) {
      return {
        intent: isCancel ? 'cancel_task' : 'reject_proposal',
        conversationalIntent: 'cancellation',
        confidence: 'high',
        authorizationScope: 'none',
        requiresExplicitApproval: false,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: true,
        clarificationMessage: isCancel
          ? 'Cancelled the current task — no chart changes were made. Let me know what you would like to do next.'
          : 'Understood, I will not proceed with that proposal. What would you like to do instead?',
        preservedConstraints: [],
        reason: isCancel ? 'Explicit task cancellation.' : 'User rejected pending proposal.',
        nextDialogueState: {
          ...baseState,
          taskStatus: 'cancelled',
          pendingQuestion: undefined,
          pendingDecision: undefined,
          pendingOptions: [],
          lastAssistantProposal: undefined,
          updatedAtMs: nowMs,
        },
      };
    }
  }

  // 2. Inline revision without explicit "no": e.g. "Actually, make it 50", "Actually, use 21 instead", "Make that one a little slower."
  const inlineRevision = extractInlineParameterRevision(raw);
  const hasOrdinalOrOtherRef = OPTION_ORDINAL_MAP.some((r) => r.pattern.test(normalized));
  const hasConcreteParam = Object.keys(inlineRevision).length > 0;
  const looksLikeRevision =
    (!hasOrdinalOrOtherRef || hasConcreteParam) &&
    (/^(?:no[,\s]+|actually[,\s]+|instead[,\s]+|wait[,\s]+|make\s+it|make\s+that|change\s+it|change\s+that|set\s+it|switch\s+it|use\s+\d)\b/i.test(
      normalized
    ) ||
      (hasConcreteParam && /\b(?:use|make|change|set|switch)\b/i.test(normalized) && raw.split(/\s+/).length <= 12) ||
      (/\bchange\s+(?:it|that)\b/i.test(normalized) && raw.split(/\s+/).length <= 6));
  if (
    looksLikeRevision &&
    (baseState.lastAssistantProposal ||
      baseState.activeTask ||
      params.memory?.chartRefs.lastModifiedIndicator ||
      params.chart.indicators.length > 0)
  ) {
    const lastMod = params.memory?.chartRefs.lastModifiedIndicator;
    const singleChartInd = params.chart.indicators.length === 1 ? params.chart.indicators[0] : undefined;
    const targetInd =
      (lastMod?.uid ? params.chart.indicators.find((i) => i.uid === lastMod.uid) : undefined) ||
      singleChartInd;

    const resolvedRevision: Record<string, unknown> = { ...inlineRevision };
    if (
      resolvedRevision.period === undefined &&
      resolvedRevision.relativeAdjustment &&
      typeof resolvedRevision.relativeAdjustment === 'object'
    ) {
      const rel = resolvedRevision.relativeAdjustment as { direction?: 'increase' | 'decrease' };
      const curPeriod = targetInd?.period ?? lastMod?.period;
      if (typeof curPeriod === 'number' && Number.isFinite(curPeriod)) {
        resolvedRevision.period =
          rel.direction === 'increase'
            ? Math.min(500, Math.max(curPeriod + 2, Math.round(curPeriod * 1.4)))
            : Math.max(2, Math.min(curPeriod - 1, Math.round(curPeriod * 0.7)));
      }
    }

    const targetsChartIndicator = Boolean(lastMod || targetInd);
    const prior =
      baseState.lastAssistantProposal ||
      lastMod?.name ||
      targetInd?.scriptName ||
      targetInd?.id.toUpperCase() ||
      baseState.activeTask ||
      '';
    if (!hasConcreteParam || (inlineRevision.relativeAdjustment && resolvedRevision.period === undefined)) {
      return {
        intent: 'revise_instruction',
        conversationalIntent: 'clarification',
        confidence: 'medium',
        authorizationScope: 'none',
        requiresExplicitApproval: false,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: true,
        clarificationMessage:
          inlineRevision.relativeAdjustment && params.chart.indicators.length >= 2 && !lastMod
            ? `Which indicator should I adjust (${params.chart.indicators.map((i) => i.scriptName || i.id.toUpperCase()).join(', ')})?`
            : `What exact parameter or period change should I apply${prior ? ` to "${prior}"` : ''}?`,
        preservedConstraints: baseState.conversationConstraints,
        reason: 'Revision phrase detected without an unambiguous target or numeric parameter.',
        nextDialogueState: baseState,
      };
    }
    const revScope =
      targetsChartIndicator || CHART_ACTION_VERB_RE.test(prior)
        ? 'chart_modification'
        : classifyAuthorizationScope(prior, false);
    return {
      intent: 'revise_instruction',
      conversationalIntent: 'correction',
      confidence: 'high',
      authorizationScope: revScope,
      requiresExplicitApproval: revScope === 'chart_modification' || revScope === 'destructive_action',
      canAutoAuthorizeExecution: false,
      shouldRespondLocally: false,
      enrichedPrompt: [
        `Revise previous instruction/proposal: "${prior}".`,
        baseState.conversationConstraints.length
          ? `Preserved constraints: ${baseState.conversationConstraints.join('; ')}.`
          : '',
        `User said: "${raw}". Replace only the specified parameter(s) ${JSON.stringify(resolvedRevision)}.`,
      ]
        .filter(Boolean)
        .join(' '),
      preservedConstraints: baseState.conversationConstraints,
      revisedParameters: resolvedRevision,
      reason: 'Concrete parameter revision bound to previous proposal/target.',
      nextDialogueState: {
        ...baseState,
        taskStatus: 'active',
        updatedAtMs: nowMs,
      },
    };
  }

  // 2b. Misunderstanding correction ("That isn't what I meant")
  if (misunderstandingMatch) {
    const remainder = misunderstandingMatch[1]?.trim();
    const prior = baseState.lastAssistantProposal || baseState.activeTask || '';
    if (remainder && remainder.length >= 4) {
      return {
        intent: 'revise_instruction',
        confidence: 'high',
        authorizationScope: 'none',
        requiresExplicitApproval: false,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: false,
        enrichedPrompt: [
          'The user clarified that the previous interpretation was not what they meant.',
          prior ? `Previous context: "${prior}".` : '',
          `Corrected intent from user: "${remainder}".`,
          'Follow the corrected intent directly and ask a focused clarifying question if anything remains ambiguous.',
        ]
          .filter(Boolean)
          .join(' '),
        preservedConstraints: baseState.conversationConstraints,
        reason: 'User flagged a misunderstanding and supplied corrected intent.',
        nextDialogueState: {
          ...baseState,
          activeTask: remainder.slice(0, 220),
          pendingOptions: [],
          lastAssistantProposal: undefined,
          taskStatus: 'active',
          updatedAtMs: nowMs,
        },
      };
    }
    return {
      intent: 'ambiguous_intent',
      confidence: 'medium',
      authorizationScope: 'none',
      requiresExplicitApproval: false,
      canAutoAuthorizeExecution: false,
      shouldRespondLocally: true,
      clarificationMessage:
        'Got it — sorry for missing the mark. What would you like me to focus on or change instead?',
      preservedConstraints: baseState.conversationConstraints,
      reason: 'User flagged a misunderstanding without specifying the replacement request.',
      nextDialogueState: {
        ...baseState,
        pendingOptions: [],
        lastAssistantProposal: undefined,
        taskStatus: 'active',
        updatedAtMs: nowMs,
      },
    };
  }

  // 2c. Strategy pivot ("Let's take a different approach.")
  if (isStrategyPivot) {
    const priorGoal = baseState.activeTask || params.chart.symbol;
    return {
      intent: 'revise_instruction',
      confidence: 'high',
      authorizationScope: 'research_task',
      requiresExplicitApproval: false,
      canAutoAuthorizeExecution: false,
      shouldRespondLocally: false,
      enrichedPrompt: [
        `User wants to pivot to a different analytical approach for: "${priorGoal}" on ${params.chart.symbol} (${params.chart.tf}).`,
        'Propose distinct alternative angles grounded in available chart telemetry without discarding the underlying goal or modifying the chart.',
      ].join(' '),
      preservedConstraints: baseState.conversationConstraints,
      reason: 'Strategy pivot preserves active goal/symbol context while inviting alternative methods.',
      nextDialogueState: {
        ...baseState,
        pendingOptions: [],
        lastAssistantProposal: undefined,
        taskStatus: 'active',
        updatedAtMs: nowMs,
      },
    };
  }

  // 2d. Reuse settings ("Use the same settings.")
  if (isReuseSettings) {
    const lastMod = params.memory?.chartRefs.lastModifiedIndicator;
    const recentExecuted = [...(params.memory?.executedActions || [])]
      .reverse()
      .find((a) => a.status === 'applied');
    const sourceDesc = lastMod
      ? `${lastMod.name || lastMod.id}${lastMod.period ? ` (period=${lastMod.period})` : ''}`
      : recentExecuted
        ? `${recentExecuted.summary || recentExecuted.toolName}`
        : baseState.lastAssistantProposal;
    if (!sourceDesc) {
      return {
        intent: 'ambiguous_intent',
        confidence: 'low',
        authorizationScope: 'none',
        requiresExplicitApproval: false,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: true,
        clarificationMessage:
          'I do not have a previous indicator or parameter set recorded in this conversation. Which settings would you like me to reuse?',
        preservedConstraints: baseState.conversationConstraints,
        reason: 'No prior settings or configuration found in conversation memory to reuse.',
        nextDialogueState: baseState,
      };
    }
    return {
      intent: 'revise_instruction',
      confidence: 'high',
      authorizationScope: 'chart_modification',
      requiresExplicitApproval: true,
      canAutoAuthorizeExecution: false,
      shouldRespondLocally: false,
      enrichedPrompt: `Reuse the exact prior settings from "${sourceDesc}" for the requested follow-up on ${params.chart.symbol} (${params.chart.tf}). Validate target compatibility and pass any chart mutation through approval and verification gates.`,
      preservedConstraints: baseState.conversationConstraints,
      reason: `Bound settings-reuse request to prior configuration ("${sourceDesc}").`,
      nextDialogueState: {
        ...baseState,
        taskStatus: 'active',
        updatedAtMs: nowMs,
      },
    };
  }

  // 2e. Named-pair comparison resolution ("Yes, compare both." -> e.g. RSI & MACD)
  if (isCompareBoth) {
    const mentioned = extractMentionedComparisonOptions(lastAssistantTextForCompare);
    const pool =
      baseState.pendingOptions.length >= 2
        ? baseState.pendingOptions
        : baseState.presentedChartItems.length >= 2
          ? baseState.presentedChartItems
          : mentioned;
    if (pool.length >= 2) {
      const pair = pool.slice(0, 2);
      const staleNote =
        staleChart.isStale && staleChart.reason
          ? ` Note: chart context changed since the previous turn (${staleChart.reason}) — evaluate against live ${params.chart.symbol} (${params.chart.tf}) data.`
          : '';
      return {
        intent: 'select_option',
        confidence: 'high',
        authorizationScope: 'research_task',
        requiresExplicitApproval: false,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: false,
        enrichedPrompt: `Compare both previously referenced options side by side on ${params.chart.symbol} (${params.chart.tf}): "${pair[0].label}" and "${pair[1].label}". Keep this comparison read-only (do not mutate the chart). Ground findings strictly in available telemetry and Knowledge Centre specs.${staleNote}`,
        preservedConstraints: baseState.conversationConstraints,
        reason: `Resolved "compare both" to pair (${pair[0].label}, ${pair[1].label}).`,
        nextDialogueState: {
          ...baseState,
          pendingOptions: [],
          taskStatus: 'active',
          updatedAtMs: nowMs,
        },
      };
    }
    return {
      intent: 'ambiguous_intent',
      confidence: 'low',
      authorizationScope: 'none',
      requiresExplicitApproval: false,
      canAutoAuthorizeExecution: false,
      shouldRespondLocally: true,
      clarificationMessage: 'Which two indicators or options would you like me to compare?',
      preservedConstraints: baseState.conversationConstraints,
      reason: 'Could not identify two prior options to compare.',
      nextDialogueState: baseState,
    };
  }

  // 2f. Comparative follow-up against previous item ("Compare it with the previous one.")
  if (isComparativePrevious) {
    const pool =
      baseState.presentedChartItems.length >= 2
        ? baseState.presentedChartItems
        : baseState.pendingOptions.length >= 2
          ? baseState.pendingOptions
          : extractMentionedComparisonOptions(lastAssistantTextForCompare);
    if (pool.length >= 2) {
      const a = pool[0];
      const b = pool[1];
      return {
        intent: 'select_option',
        confidence: 'high',
        authorizationScope: 'research_task',
        requiresExplicitApproval: false,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: false,
        enrichedPrompt: `Compare "${a.label}" against "${b.label}" side by side on ${params.chart.symbol} (${params.chart.tf}) in read-only mode, highlighting differences in signal characteristics, parameters, and limitations.`,
        preservedConstraints: baseState.conversationConstraints,
        reason: `Resolved comparative follow-up to (${a.label} vs ${b.label}).`,
        nextDialogueState: {
          ...baseState,
          taskStatus: 'active',
          updatedAtMs: nowMs,
        },
      };
    }
  }

  // 3. Repeat, explain, rationale ("Why did you choose that?"), or clarity ("Can you make that clearer?")
  if (isRepeatExplain || isRationaleFollowUp || isClarityFollowUp) {
    const prior = baseState.lastAssistantProposal || baseState.pendingQuestion || baseState.activeTask;
    if (!prior) {
      return {
        intent: 'ambiguous_intent',
        confidence: 'low',
        authorizationScope: 'none',
        requiresExplicitApproval: false,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: true,
        clarificationMessage: 'What would you like me to explain or repeat?',
        preservedConstraints: [],
        reason: 'No preceding proposal, question, or active task to explain.',
        nextDialogueState: baseState,
      };
    }
    const modeNote = isRationaleFollowUp
      ? 'Explain the concrete rationale, observed chart evidence, trade-offs, and limitations behind the previous recommendation or choice.'
      : isClarityFollowUp
        ? 'Rewrite the previous explanation in clearer, simpler, concise plain language while preserving factual accuracy.'
        : 'Explain or clarify the previous point clearly.';
    return {
      intent: 'repeat_or_explain',
      confidence: 'high',
      authorizationScope: 'explanation',
      requiresExplicitApproval: false,
      canAutoAuthorizeExecution: false,
      shouldRespondLocally: false,
      enrichedPrompt: `${modeNote} Active context: "${prior}". User message: "${raw}". Keep this response strictly read-only (do not mutate the chart).`,
      preservedConstraints: baseState.conversationConstraints,
      reason: isRationaleFollowUp
        ? 'User asked for the rationale behind the previous recommendation.'
        : isClarityFollowUp
          ? 'User asked for a clearer/simpler explanation of the previous response.'
          : 'User asked to repeat or explain the active conversational context.',
      nextDialogueState: baseState,
    };
  }

  // 4. Reference / option selection ("the second one", "the other one", "use that one", "remove the second one", "No, I meant the other line.")
  const hasPositionalRef = OPTION_ORDINAL_MAP.some((r) => r.pattern.test(normalized));
  const isChartRefCommand = hasPositionalRef && CHART_ACTION_VERB_RE.test(normalized);
  const mentionsDrawingLine = /\b(?:line|trendline|drawing|ray|hline|vline)\b/i.test(normalized);
  const liveDrawingPool: DialogueOptionItem[] =
    mentionsDrawingLine && params.chart.drawings.length >= 2
      ? [...params.chart.drawings]
          .sort((a, b) => a.id - b.id)
          .map((d, idx) => ({
            index: idx,
            label: d.name || d.text || `${d.tool.toUpperCase()} line #${d.id}`,
            objectUid: String(d.id),
            objectId: d.tool,
            objectKind: 'drawing' as const,
          }))
      : [];
  if (
    (hasPositionalRef &&
      (baseState.pendingOptions.length > 0 ||
        baseState.presentedChartItems.length > 0 ||
        liveDrawingPool.length >= 2)) ||
    (isChartRefCommand && baseState.presentedChartItems.length > 0)
  ) {
    const candidatePool =
      baseState.pendingOptions.length >= 2 && !isChartRefCommand
        ? baseState.pendingOptions
        : mentionsDrawingLine && liveDrawingPool.length >= 2 && baseState.presentedChartItems.length < 2
          ? liveDrawingPool
          : baseState.presentedChartItems.length > 0
            ? baseState.presentedChartItems
            : baseState.pendingOptions.length > 0
              ? baseState.pendingOptions
              : liveDrawingPool;
    const excludeUid = mentionsDrawingLine
      ? params.memory?.chartRefs.lastDrawingId !== undefined
        ? String(params.memory.chartRefs.lastDrawingId)
        : undefined
      : params.memory?.chartRefs.lastIndicatorUid;
    const match = resolveOptionFromUtterance(normalized, candidatePool, excludeUid);

    if (match.ambiguous || !match.option) {
      const list = candidatePool.map((o, i) => `${i + 1}. ${o.label}`).join('\n');
      return {
        intent: 'ambiguous_intent',
        confidence: 'low',
        authorizationScope: 'none',
        requiresExplicitApproval: false,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: true,
        clarificationMessage: `Which option did you mean?\n${list}`,
        preservedConstraints: baseState.conversationConstraints,
        reason: 'Positional or option reference was ambiguous against available candidates.',
        nextDialogueState: baseState,
      };
    }

    const chosen = match.option;
    if (
      (chosen.objectKind === 'indicator' || chosen.objectKind === 'drawing') &&
      !validateChartObjectExists(chosen, params.chart)
    ) {
      return {
        intent: 'ambiguous_intent',
        confidence: 'low',
        authorizationScope: 'none',
        requiresExplicitApproval: false,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: true,
        clarificationMessage: `"${chosen.label}" is no longer on the active chart. Which current item should I use instead?`,
        preservedConstraints: baseState.conversationConstraints,
        reason: 'Referenced chart object no longer exists on live chart.',
        nextDialogueState: {
          ...baseState,
          presentedChartItems: baseState.presentedChartItems.filter((i) =>
            validateChartObjectExists(i, params.chart)
          ),
          updatedAtMs: nowMs,
        },
      };
    }

    const scope = isChartRefCommand
      ? classifyAuthorizationScope(normalized, DESTRUCTIVE_HINT_RE.test(normalized))
      : classifyAuthorizationScope(chosen.label, false);

    return {
      intent: 'select_option',
      confidence: 'high',
      authorizationScope: scope,
      requiresExplicitApproval: scope === 'chart_modification' || scope === 'destructive_action',
      canAutoAuthorizeExecution: false,
      shouldRespondLocally: false,
      selectedOption: chosen,
      ...(chosen.objectKind === 'indicator' || chosen.objectKind === 'drawing'
        ? {
            resolvedChartTarget: {
              uid: chosen.objectUid,
              id: chosen.objectId,
              label: chosen.label,
              kind: chosen.objectKind,
            },
          }
        : {}),
      enrichedPrompt: [
        `Resolved user reference "${raw}" to option #${chosen.index + 1}: "${chosen.label}"${chosen.objectUid ? ` (uid=${chosen.objectUid})` : ''}.`,
        baseState.activeTask ? `Active task: "${baseState.activeTask}".` : '',
        baseState.conversationConstraints.length
          ? `Preserved constraints: ${baseState.conversationConstraints.join('; ')}.`
          : '',
        'Validate target existence and enforce existing approval safeguards before any chart modification.',
      ]
        .filter(Boolean)
        .join(' '),
      preservedConstraints: baseState.conversationConstraints,
      reason: `Resolved reference to "${chosen.label}".`,
      nextDialogueState: {
        ...baseState,
        taskStatus: 'active',
        pendingOptions: [],
        updatedAtMs: nowMs,
      },
    };
  }

  // 4b. Ambiguous demonstrative chart mutation ("Remove that one.", "Delete this indicator.") when multiple targets exist
  const isAmbiguousDemonstrativeMutation =
    /^(?:please\s+)?(?:remove|delete|drop|hide|change|modify|update|toggle)\s+(?:that|this)(?:\s+(?:one|indicator|drawing|line|item))?$/i.test(
      normalized
    );
  if (isAmbiguousDemonstrativeMutation) {
    const candidatePool =
      baseState.pendingOptions.length >= 2
        ? baseState.pendingOptions
        : baseState.presentedChartItems.length >= 2
          ? baseState.presentedChartItems
          : [];
    if (candidatePool.length >= 2) {
      const list = candidatePool.map((o, i) => `${i + 1}. ${o.label}`).join('\n');
      return {
        intent: 'ambiguous_intent',
        confidence: 'low',
        authorizationScope: 'none',
        requiresExplicitApproval: false,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: true,
        clarificationMessage: `Which item did you mean?\n${list}`,
        preservedConstraints: baseState.conversationConstraints,
        reason: 'Demonstrative reference ("that one") is ambiguous across multiple candidates.',
        nextDialogueState: baseState,
      };
    }
  }

  // 4c. Live drawing follow-up resolution ("Move that line.", "Change its colour.", "Make the other line thinner.", "Remove the old one.")
  const isDrawingActionFollowUp =
    /\b(?:move|drag|shift|reposition|change|set|make|update|modify|color|colour|thinner|thicker|wider|width|style|dashed|dotted|solid|remove|delete|drop|hide|show|lock|unlock)\b/i.test(
      normalized
    );
  const explicitlyMentionsDrawing = /\b(?:line|trendline|drawing|ray|hline|vline|rectangle|zone)\b/i.test(
    normalized
  );
  const inspectedObj = params.memory?.lastInspectedObject;
  const inspectedDrawingMatchesChart =
    inspectedObj?.kind === 'drawing' &&
    (!inspectedObj.symbol || inspectedObj.symbol.toUpperCase() === params.chart.symbol.toUpperCase()) &&
    (!inspectedObj.timeframe || inspectedObj.timeframe.toLowerCase() === params.chart.tf.toLowerCase());
  const usesPronounRef = /\b(?:it|its|that(?:\s+one)?|this(?:\s+one)?)\b/i.test(normalized);
  const asksOtherLine = /\bthe\s+other\s+(?:line|drawing|trendline|one)\b/i.test(normalized);
  const asksOldLine = /\bthe\s+(?:old(?:er)?|first|earlier)\s+(?:line|drawing|trendline|one)\b/i.test(normalized);
  const asksLatestLine = /\bthe\s+(?:new(?:er)?|latest|last)\s+(?:line|drawing|trendline)\b/i.test(normalized);

  if (
    isDrawingActionFollowUp &&
    (explicitlyMentionsDrawing || (inspectedDrawingMatchesChart && usesPronounRef))
  ) {
    const liveDrawings = [...params.chart.drawings].sort((a, b) => a.id - b.id);
    const refId =
      inspectedDrawingMatchesChart && inspectedObj?.drawingId !== undefined
        ? inspectedObj.drawingId
        : params.memory?.chartRefs.lastDrawingId;
    const formatDrawingCandidate = (d: ChartConfig['drawings'][number]) =>
      `#${d.id}: ${d.name || d.text || d.tool} (${d.tool})`;

    const resolveSingleDrawing = (
      d: ChartConfig['drawings'][number],
      reasonText: string
    ): DialogueResolutionDecision => {
      const label = d.name || d.text || `${d.tool.toUpperCase()} #${d.id}`;
      const isDestructive = DESTRUCTIVE_HINT_RE.test(normalized);
      return {
        intent: 'select_option',
        conversationalIntent: 'drawing_operation',
        confidence: 'high',
        authorizationScope: isDestructive ? 'destructive_action' : 'chart_modification',
        requiresExplicitApproval: true,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: false,
        selectedOption: {
          index: liveDrawings.findIndex((item) => item.id === d.id),
          label,
          objectUid: String(d.id),
          objectId: d.tool,
          objectKind: 'drawing',
        },
        resolvedChartTarget: {
          uid: String(d.id),
          id: d.tool,
          label,
          kind: 'drawing',
        },
        enrichedPrompt: `Apply user drawing instruction ("${raw}") to live drawing #${d.id} (${label}, tool=${d.tool}) on ${params.chart.symbol} (${params.chart.tf}). Enforce validation and approval gates before mutating.`,
        preservedConstraints: baseState.conversationConstraints,
        reason: reasonText,
        nextDialogueState: {
          ...baseState,
          taskStatus: 'active',
          updatedAtMs: nowMs,
        },
      };
    };

    if (asksOtherLine) {
      if (refId === undefined) {
        if (liveDrawings.length === 0) {
          return {
            intent: 'ambiguous_intent',
            conversationalIntent: 'clarification',
            confidence: 'low',
            authorizationScope: 'none',
            requiresExplicitApproval: false,
            canAutoAuthorizeExecution: false,
            shouldRespondLocally: true,
            clarificationMessage: 'There are no drawings on the active chart to modify.',
            preservedConstraints: baseState.conversationConstraints,
            reason: 'No drawings exist on the active chart for "the other line".',
            nextDialogueState: baseState,
          };
        }
        return {
          intent: 'ambiguous_intent',
          conversationalIntent: 'clarification',
          confidence: 'low',
          authorizationScope: 'none',
          requiresExplicitApproval: false,
          canAutoAuthorizeExecution: false,
          shouldRespondLocally: true,
          clarificationMessage: `Which drawing did you mean?\n${liveDrawings.map(formatDrawingCandidate).join('\n')}`,
          preservedConstraints: baseState.conversationConstraints,
          reason: 'No live reference drawing to exclude for "the other line".',
          nextDialogueState: baseState,
        };
      }
      const liveRef = liveDrawings.find((d) => d.id === refId);
      if (!liveRef) {
        return {
          intent: 'ambiguous_intent',
          conversationalIntent: 'clarification',
          confidence: 'low',
          authorizationScope: 'none',
          requiresExplicitApproval: false,
          canAutoAuthorizeExecution: false,
          shouldRespondLocally: true,
          clarificationMessage: `The previously referenced drawing (#${refId}) is no longer on the active chart. Which drawing should I use instead?\n${liveDrawings.map(formatDrawingCandidate).join('\n')}`,
          preservedConstraints: baseState.conversationConstraints,
          reason: `Referenced drawing #${refId} no longer exists on live chart.`,
          nextDialogueState: baseState,
        };
      }
      const others = liveDrawings.filter((d) => d.id !== refId);
      if (others.length === 1) {
        return resolveSingleDrawing(
          others[0],
          `Resolved "the other line" by excluding live drawing #${refId}.`
        );
      }
      if (others.length === 0) {
        return {
          intent: 'ambiguous_intent',
          conversationalIntent: 'clarification',
          confidence: 'low',
          authorizationScope: 'none',
          requiresExplicitApproval: false,
          canAutoAuthorizeExecution: false,
          shouldRespondLocally: true,
          clarificationMessage: `There is only one drawing on the chart (${formatDrawingCandidate(liveRef)}). Did you mean that one?`,
          preservedConstraints: baseState.conversationConstraints,
          reason: 'Only one drawing exists on the active chart.',
          nextDialogueState: baseState,
        };
      }
      return {
        intent: 'ambiguous_intent',
        conversationalIntent: 'clarification',
        confidence: 'low',
        authorizationScope: 'none',
        requiresExplicitApproval: false,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: true,
        clarificationMessage: `Multiple other drawings exist besides #${refId}. Which one did you mean?\n${others.map(formatDrawingCandidate).join('\n')}`,
        preservedConstraints: baseState.conversationConstraints,
        reason: 'Multiple remaining drawings make "the other line" ambiguous.',
        nextDialogueState: baseState,
      };
    }

    if (asksOldLine && liveDrawings.length >= 2) {
      return resolveSingleDrawing(liveDrawings[0], 'Resolved oldest drawing on the active chart.');
    }
    if (asksLatestLine && liveDrawings.length >= 1) {
      return resolveSingleDrawing(
        liveDrawings[liveDrawings.length - 1],
        'Resolved latest drawing on the active chart.'
      );
    }

    // Check explicit label collision guard (never infer ID from an ambiguous label alone)
    if (explicitlyMentionsDrawing && !usesPronounRef && liveDrawings.length >= 2) {
      const normalizedLower = normalized.toLowerCase();
      const labelMatches = liveDrawings.filter((d) => {
        const nm = (d.name || d.text || '').trim().toLowerCase();
        return nm.length >= 3 && normalizedLower.includes(nm);
      });
      if (labelMatches.length >= 2) {
        return {
          intent: 'ambiguous_intent',
          conversationalIntent: 'clarification',
          confidence: 'low',
          authorizationScope: 'none',
          requiresExplicitApproval: false,
          canAutoAuthorizeExecution: false,
          shouldRespondLocally: true,
          clarificationMessage: `Multiple drawings share that label. Which one did you mean?\n${labelMatches.map(formatDrawingCandidate).join('\n')}`,
          preservedConstraints: baseState.conversationConstraints,
          reason: 'Ambiguous drawing label matches multiple live drawings.',
          nextDialogueState: baseState,
        };
      }
      if (labelMatches.length === 1) {
        return resolveSingleDrawing(
          labelMatches[0],
          `Resolved unique live drawing label match (#${labelMatches[0].id}).`
        );
      }
    }

    // Direct pronoun/demonstrative reference to inspected/last drawing
    if (usesPronounRef || /\bthat\s+(?:line|drawing|trendline)\b/i.test(normalized)) {
      if (inspectedObj?.kind === 'drawing' && !inspectedDrawingMatchesChart) {
        return {
          intent: 'ambiguous_intent',
          conversationalIntent: 'clarification',
          confidence: 'low',
          authorizationScope: 'none',
          requiresExplicitApproval: false,
          canAutoAuthorizeExecution: false,
          shouldRespondLocally: true,
          clarificationMessage: `That referenced drawing belongs to ${inspectedObj.symbol || 'another chart'} (${inspectedObj.timeframe || ''}), not the active ${params.chart.symbol} (${params.chart.tf}) chart. Which drawing on the current chart should I use?`,
          preservedConstraints: baseState.conversationConstraints,
          reason: 'Inspected drawing symbol/timeframe does not match active chart.',
          nextDialogueState: baseState,
        };
      }
      if (refId !== undefined) {
        const liveRef = liveDrawings.find((d) => d.id === refId);
        if (!liveRef) {
          return {
            intent: 'ambiguous_intent',
            conversationalIntent: 'clarification',
            confidence: 'low',
            authorizationScope: 'none',
            requiresExplicitApproval: false,
            canAutoAuthorizeExecution: false,
            shouldRespondLocally: true,
            clarificationMessage:
              liveDrawings.length > 0
                ? `That drawing (#${refId}) is no longer on the active chart. Which drawing should I use instead?\n${liveDrawings.map(formatDrawingCandidate).join('\n')}`
                : `That drawing (#${refId}) is no longer on the active chart, and there are currently no drawings left.`,
            preservedConstraints: baseState.conversationConstraints,
            reason: `Stale drawing reference #${refId} no longer exists on live chart.`,
            nextDialogueState: baseState,
          };
        }
        return resolveSingleDrawing(liveRef, `Resolved live drawing reference #${liveRef.id}.`);
      }
      if (explicitlyMentionsDrawing) {
        return {
          intent: 'ambiguous_intent',
          conversationalIntent: 'clarification',
          confidence: 'low',
          authorizationScope: 'none',
          requiresExplicitApproval: false,
          canAutoAuthorizeExecution: false,
          shouldRespondLocally: true,
          clarificationMessage:
            liveDrawings.length > 0
              ? `Which drawing did you mean?\n${liveDrawings.map(formatDrawingCandidate).join('\n')}`
              : 'There are no drawings on the active chart to modify.',
          preservedConstraints: baseState.conversationConstraints,
          reason: 'Drawing follow-up lacks a live referenced drawing ID.',
          nextDialogueState: baseState,
        };
      }
    }
  }

  // 5. Short continuation / confirmation / next-step / same-as-before follow-ups
  if (isContinuation || isResumeInterrupted || isBareAffirmative || isNextStep || isSameOrPrev) {
    const rawCt = params.memory?.incompleteCompoundTask;
    const ctMatchesConv =
      !rawCt?.conversationId || rawCt.conversationId === params.conversation.id;
    if (rawCt && ctMatchesConv) {
      if (rawCt.status === 'cancelled') {
        return {
          intent: 'ambiguous_intent',
          conversationalIntent: 'clarification',
          confidence: 'low',
          authorizationScope: 'none',
          requiresExplicitApproval: false,
          canAutoAuthorizeExecution: false,
          shouldRespondLocally: true,
          clarificationMessage:
            'That earlier multi-step task was cancelled and will not be resumed automatically. What would you like to work on next?',
          preservedConstraints: [],
          reason: 'Cancelled compound task cannot be revived by a short continuation.',
          nextDialogueState: baseState,
        };
      }
      if (typeof rawCt.expiresAtMs === 'number' && Number.isFinite(rawCt.expiresAtMs) && nowMs > rawCt.expiresAtMs) {
        return {
          intent: 'ambiguous_intent',
          conversationalIntent: 'clarification',
          confidence: 'low',
          authorizationScope: 'none',
          requiresExplicitApproval: false,
          canAutoAuthorizeExecution: false,
          shouldRespondLocally: true,
          clarificationMessage:
            'The earlier multi-step task has expired. Please restate what you would like to run.',
          preservedConstraints: [],
          reason: 'Compound task expired past TTL.',
          nextDialogueState: baseState,
        };
      }
    }
    const activeCt =
      rawCt &&
      ctMatchesConv &&
      rawCt.status !== 'completed' &&
      rawCt.status !== 'cancelled' &&
      (!rawCt.symbol || rawCt.symbol.toUpperCase() === params.chart.symbol.toUpperCase()) &&
      (!rawCt.timeframe || rawCt.timeframe.toLowerCase() === params.chart.tf.toLowerCase()) &&
      Array.isArray(rawCt.subtasks) &&
      rawCt.subtasks.length > 0
        ? rawCt
        : null;

    // Safety gate: never interpret vague "yes"/"proceed" as approval when multiple chart actions are pending
    if (baseState.pendingActionReferences.length > 1) {
      return {
        intent: 'ambiguous_intent',
        confidence: 'low',
        authorizationScope: 'none',
        requiresExplicitApproval: true,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: true,
        clarificationMessage: `There are multiple pending actions (${baseState.pendingActionReferences.join(', ')}). Please confirm or cancel each one explicitly using its action buttons.`,
        preservedConstraints: baseState.conversationConstraints,
        reason: 'Multiple pending chart actions cannot be authorized by a vague follow-up.',
        nextDialogueState: baseState,
      };
    }

    // Multiple alternatives presented -> MUST ask which option; never arbitrarily choose one!
    if (baseState.pendingOptions.length >= 2) {
      const list = baseState.pendingOptions.map((o, i) => `${i + 1}. ${o.label}`).join('\n');
      return {
        intent: 'ambiguous_intent',
        confidence: 'low',
        authorizationScope: 'none',
        requiresExplicitApproval: false,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: true,
        clarificationMessage: `Before I proceed, which option would you like?\n${list}`,
        preservedConstraints: baseState.conversationConstraints,
        reason: 'Multiple alternatives remain unresolved; cannot guess on generic continuation.',
        nextDialogueState: baseState,
      };
    }

    // Expired pending decision
    if (isExpired && baseState.taskStatus === 'awaiting_decision') {
      return {
        intent: 'ambiguous_intent',
        confidence: 'low',
        authorizationScope: 'none',
        requiresExplicitApproval: false,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: true,
        clarificationMessage:
          'The previous proposal has expired. Please restate what you would like to proceed with.',
        preservedConstraints: [],
        reason: 'Pending decision expired past DIALOGUE_STATE_TTL_MS.',
        nextDialogueState: {
          ...baseState,
          taskStatus: 'idle',
          pendingQuestion: undefined,
          pendingDecision: undefined,
          pendingOptions: [],
          lastAssistantProposal: undefined,
          updatedAtMs: nowMs,
        },
      };
    }

    // Pending single chart action approval must still use explicit approval controls
    if (baseState.pendingActionReferences.length === 1) {
      const onlyAction = baseState.pendingActionReferences[0];
      return {
        intent: 'confirm_proposal',
        confidence: 'high',
        authorizationScope: classifyAuthorizationScope(onlyAction, true),
        requiresExplicitApproval: true,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: true,
        clarificationMessage: `Please click the Confirm button on "${onlyAction}" so it can pass execution verification safely.`,
        preservedConstraints: baseState.conversationConstraints,
        reason: 'Conversational confirmation does not bypass explicit action approval controls.',
        nextDialogueState: baseState,
      };
    }

    // Single narrowed clarification option confirmed ("Yes, that's the one.")
    if (baseState.pendingOptions.length === 1 && (isBareAffirmative || isSameOrPrev)) {
      const onlyOpt = baseState.pendingOptions[0];
      const optScope = classifyAuthorizationScope(onlyOpt.label, false);
      return {
        intent: 'select_option',
        conversationalIntent: 'clarification',
        confidence: 'high',
        authorizationScope: optScope,
        requiresExplicitApproval: optScope === 'chart_modification' || optScope === 'destructive_action',
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: false,
        selectedOption: onlyOpt,
        ...(onlyOpt.objectKind === 'indicator' || onlyOpt.objectKind === 'drawing'
          ? {
              resolvedChartTarget: {
                uid: onlyOpt.objectUid,
                id: onlyOpt.objectId,
                label: onlyOpt.label,
                kind: onlyOpt.objectKind,
              },
            }
          : {}),
        enrichedPrompt: `User confirmed the narrowed option "${onlyOpt.label}"${onlyOpt.objectUid ? ` (uid=${onlyOpt.objectUid})` : ''}. Proceed only through standard validation and approval gates.`,
        preservedConstraints: baseState.conversationConstraints,
        reason: `Confirmed single candidate option "${onlyOpt.label}".`,
        nextDialogueState: {
          ...baseState,
          taskStatus: 'active',
          pendingOptions: [],
          updatedAtMs: nowMs,
        },
      };
    }

    // Stale symbol/timeframe guard before silently reusing an old chart proposal
    if (
      (staleChart.symbolChanged || staleChart.timeframeChanged) &&
      (baseState.lastAssistantProposal || baseState.currentWorkflowStage || baseState.pendingQuestion)
    ) {
      const targetHint = baseState.lastAssistantProposal || baseState.currentWorkflowStage || baseState.activeTask;
      return {
        intent: 'ambiguous_intent',
        confidence: 'low',
        authorizationScope: 'none',
        requiresExplicitApproval: false,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: true,
        clarificationMessage: `The active chart changed since our earlier turn (${staleChart.reason}). Before continuing with "${targetHint}", would you like me to re-evaluate on ${params.chart.symbol} (${params.chart.tf}) or start fresh?`,
        preservedConstraints: baseState.conversationConstraints,
        reason: `Stale chart context detected (${staleChart.reason}); refused to silently apply old proposal to new symbol/timeframe.`,
        nextDialogueState: {
          ...baseState,
          taskStatus: 'awaiting_decision',
          updatedAtMs: nowMs,
        },
      };
    }

    // No context or already completed task -> ask honestly instead of fabricating context
    if (
      !activeCt &&
      (baseState.taskStatus === 'idle' ||
        baseState.taskStatus === 'completed' ||
        baseState.taskStatus === 'cancelled' ||
        (!baseState.activeTask && !baseState.lastAssistantProposal && !baseState.currentWorkflowStage && !baseState.pendingQuestion))
    ) {
      const msg =
        baseState.taskStatus === 'completed'
          ? 'The previous task is already complete. What would you like to work on next?'
          : 'What would you like me to proceed with?';
      return {
        intent: 'ambiguous_intent',
        confidence: 'low',
        authorizationScope: 'none',
        requiresExplicitApproval: false,
        canAutoAuthorizeExecution: false,
        shouldRespondLocally: true,
        clarificationMessage: msg,
        preservedConstraints: [],
        reason:
          baseState.taskStatus === 'completed'
            ? 'Previous task already completed.'
            : 'No active task, proposal, or pending question in this conversation.',
        nextDialogueState: baseState,
      };
    }

    // High-confidence continuation / proposal confirmation / next-step / answer to pending question
    const ctCompleted = activeCt?.subtasks?.filter((s) => s.status === 'completed') ?? [];
    const ctNextPending = activeCt?.subtasks?.find(
      (s) =>
        s.status === 'pending' ||
        s.status === 'in_progress' ||
        s.status === 'awaiting_approval' ||
        s.status === 'awaiting_clarification' ||
        s.status === 'failed'
    );
    const targetProposal =
      ctNextPending?.action ||
      baseState.lastAssistantProposal ||
      baseState.currentWorkflowStage ||
      baseState.activeTask ||
      '';
    const scope = classifyAuthorizationScope(targetProposal, false);
    const intent =
      isNextStep
        ? 'request_next_step'
        : baseState.lastAssistantProposal
          ? 'confirm_proposal'
          : baseState.pendingQuestion && isBareAffirmative
            ? 'answer_pending_question'
            : 'continue_task';

    const promptParts = [
      `User follow-up ("${raw}") resolved as intent=${intent}.`,
      activeCt
        ? `Resume active compound task: "${activeCt.taskText}".`
        : baseState.activeTask
          ? `Active task: "${baseState.activeTask}".`
          : '',
      ctCompleted.length > 0
        ? `Already completed subtasks (DO NOT repeat): ${ctCompleted.map((s) => s.action).join('; ')}.`
        : baseState.lastCompletedStep
          ? `Already completed (DO NOT repeat): "${baseState.lastCompletedStep}".`
          : '',
      ctNextPending
        ? `Next incomplete subtask: "${ctNextPending.action}" (status=${ctNextPending.status}).`
        : baseState.currentWorkflowStage
          ? `Resume at next incomplete stage: "${baseState.currentWorkflowStage}".`
          : '',
      baseState.lastAssistantProposal
        ? `Accepted proposal: "${baseState.lastAssistantProposal}".`
        : '',
      baseState.conversationConstraints.length
        ? `Preserved constraints: ${baseState.conversationConstraints.join('; ')}.`
        : '',
      scope === 'chart_modification' || scope === 'destructive_action'
        ? 'Pass any chart change through normal tool validation, approval, and server verification gates.'
        : 'Continue directly without asking the user what they meant or restarting completed steps.',
    ].filter(Boolean);

    return {
      intent,
      confidence: 'high',
      authorizationScope: scope,
      requiresExplicitApproval: scope === 'chart_modification' || scope === 'destructive_action',
      canAutoAuthorizeExecution: false,
      shouldRespondLocally: false,
      enrichedPrompt: promptParts.join(' '),
      preservedConstraints: baseState.conversationConstraints,
      reason: activeCt
        ? 'Resumed active unexpired compound task at next incomplete subtask.'
        : 'Single clear active task or proposal matched follow-up.',
      nextDialogueState: {
        ...baseState,
        taskStatus: 'active',
        updatedAtMs: nowMs,
      },
    };
  }

  // 6. Focus-narrowing constraint follow-up ("Start with the volume indicators")
  if (CONSTRAINT_FOCUS_RE.test(normalized) && baseState.activeTask) {
    const newConstraint = normalized.slice(0, 110);
    const merged = Array.from(
      new Set([...baseState.conversationConstraints, newConstraint])
    ).slice(-6);
    return {
      intent: 'revise_instruction',
      confidence: 'high',
      authorizationScope: classifyAuthorizationScope(baseState.activeTask, false),
      requiresExplicitApproval: false,
      canAutoAuthorizeExecution: false,
      shouldRespondLocally: false,
      enrichedPrompt: [
        `Continue active task: "${baseState.activeTask}".`,
        `Updated focus/constraints: ${merged.join('; ')}.`,
        `User instruction: "${raw}".`,
      ].join(' '),
      preservedConstraints: merged,
      reason: 'User narrowed or updated focus constraint within the active task.',
      nextDialogueState: {
        ...baseState,
        taskStatus: 'active',
        conversationConstraints: merged,
        updatedAtMs: nowMs,
      },
    };
  }

  // 7. Default: genuine new request
  return {
    intent: 'new_request',
    confidence: 'high',
    authorizationScope: 'none',
    requiresExplicitApproval: false,
    canAutoAuthorizeExecution: false,
    shouldRespondLocally: false,
    preservedConstraints: [],
    reason: 'Message introduces a standalone or new request.',
    nextDialogueState: {
      ...baseState,
      activeTask: raw.slice(0, 220),
      taskStatus: 'active',
      lastUserInstruction: raw.slice(0, 220),
      pendingQuestion: undefined,
      pendingDecision: undefined,
      pendingOptions: [],
      conversationConstraints: [],
      updatedAtMs: nowMs,
    },
  };
}

/**
 * Formats a compact, bounded dialogue-state summary for inclusion in Gemini context.
 */
export function formatDialogueStateForContext(
  state: ConversationDialogueState | null | undefined
): string {
  if (!state) return '';
  const parts: string[] = [];
  if (state.taskStatus !== 'idle') parts.push(`status=${state.taskStatus}`);
  if (state.activeTask) parts.push(`activeTask="${state.activeTask.slice(0, 160)}"`);
  if (state.lastCompletedStep) parts.push(`completed="${state.lastCompletedStep.slice(0, 120)}"`);
  if (state.currentWorkflowStage) parts.push(`nextStage="${state.currentWorkflowStage.slice(0, 120)}"`);
  if (state.lastAssistantProposal) parts.push(`proposal="${state.lastAssistantProposal.slice(0, 140)}"`);
  if (state.pendingQuestion) parts.push(`pendingQ="${state.pendingQuestion.slice(0, 140)}"`);
  if (state.pendingOptions.length > 0) {
    parts.push(
      `options=[${state.pendingOptions.map((o, i) => `${i + 1}:${o.label.slice(0, 48)}`).join('; ')}]`
    );
  }
  if (state.conversationConstraints.length > 0) {
    parts.push(`constraints=[${state.conversationConstraints.join('; ')}]`);
  }
  return parts.length > 0 ? `DialogueState: ${parts.join(' | ')}` : '';
}

/**
 * Bounded, relevance-preserving conversation history selector.
 * Keeps the most recent turns within `maxTurns` and ensures an earlier active-task
 * user message is retained if recent chatter would otherwise push it out of the window.
 */
export function selectRelevantHistoryMessages(
  messages: readonly AiMessage[],
  dialogueState?: ConversationDialogueState | null,
  maxTurns = 10,
  maxCharsPerMsg = 2200
): Array<{ role: 'user' | 'assistant'; text: string }> {
  const clean = messages.filter(
    (m) => !m.isContext && !m.id.startsWith('welcome') && m.status !== 'error' && m.text.trim().length > 0
  );
  const recent = clean.slice(-maxTurns);

  // Preserve the originating activeTask turn if it dropped out of the rolling tail
  let selected = recent;
  if (dialogueState?.activeTask && clean.length > maxTurns) {
    const taskNeedle = dialogueState.activeTask.slice(0, 48).toLowerCase();
    const alreadyIncluded = recent.some((m) => m.text.toLowerCase().includes(taskNeedle));
    if (!alreadyIncluded) {
      const originMsg = [...clean]
        .slice(0, clean.length - maxTurns)
        .reverse()
        .find((m) => m.role === 'user' && m.text.toLowerCase().includes(taskNeedle));
      if (originMsg) {
        selected = [originMsg, ...recent.slice(-(maxTurns - 1))];
      }
    }
  }

  return selected.map((m) => {
    const text = m.text.trim();
    if (text.length <= maxCharsPerMsg) {
      return { role: m.role, text };
    }
    const head = text.slice(0, maxCharsPerMsg - 240);
    const tail = text.slice(-180);
    return { role: m.role, text: `${head}\n[...truncated for context...]\n${tail}` };
  });
}
