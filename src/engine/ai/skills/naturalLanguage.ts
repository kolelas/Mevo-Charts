/**
 * MEVO CHARTS AI — Natural Language & Voice Transcript Normalization (Batch 4, Stage H)
 *
 * Normalizes messy conversational phrasing, Web Speech API voice transcripts,
 * informal trading shorthand, self-corrections ("actually...", "wait no..."),
 * follow-up pronouns/ordinals, and combined explain+chart requests.
 */

import type { MarketType } from '../../../types/mevo.ts';
import type {
  CompoundSubtask,
  CompoundSubtaskKind,
  DetectedSelfCorrection,
  VoiceAndNlpNormalization,
} from './types.ts';

const SPOKEN_FILLERS_RE =
  /\b(?:uh+|um+|er+|ah+|you\s+know|basically|literally|sort\s+of|kind\s+of|hey\s+mevo|mevo|please)\b/gi;

const SPOKEN_NUMBER_WORDS: Record<string, string> = {
  zero: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  eleven: '11',
  twelve: '12',
  thirteen: '13',
  fourteen: '14',
  fifteen: '15',
  twenty: '20',
  'twenty one': '21',
  'twenty-one': '21',
  'twenty five': '25',
  'twenty-five': '25',
  thirty: '30',
  'thirty four': '34',
  'thirty-four': '34',
  forty: '40',
  fifty: '50',
  sixty: '60',
  hundred: '100',
  'one hundred': '100',
  'one-hundred': '100',
  'two hundred': '200',
  'two-hundred': '200',
};

const SPOKEN_TIMEFRAME_MAPPINGS: Array<{
  pattern: RegExp;
  canonical: string;
  replacement: string;
}> = [
  { pattern: /\b(?:twelve[\s-]+hours?|12[\s-]+(?:hours?|hrs?))\b/gi, canonical: '12h', replacement: '12h' },
  { pattern: /\b(?:six[\s-]+hours?|6[\s-]+(?:hours?|hrs?))\b/gi, canonical: '6h', replacement: '6h' },
  { pattern: /\b(?:four[\s-]+hours?|4[\s-]+(?:hours?|hrs?))\b/gi, canonical: '4h', replacement: '4h' },
  { pattern: /\b(?:two[\s-]+hours?|2[\s-]+(?:hours?|hrs?))\b/gi, canonical: '2h', replacement: '2h' },
  { pattern: /\b(?:one[\s-]+hour|1[\s-]+(?:hour|hr)|hourly)\b/gi, canonical: '1h', replacement: '1h' },
  { pattern: /\b(?:thirty[\s-]+minutes?|30[\s-]+(?:minutes?|mins?))\b/gi, canonical: '30m', replacement: '30m' },
  { pattern: /\b(?:fifteen[\s-]+minutes?|15[\s-]+(?:minutes?|mins?))\b/gi, canonical: '15m', replacement: '15m' },
  { pattern: /\b(?:five[\s-]+minutes?|5[\s-]+(?:minutes?|mins?))\b/gi, canonical: '5m', replacement: '5m' },
  { pattern: /\b(?:three[\s-]+minutes?|3[\s-]+(?:minutes?|mins?))\b/gi, canonical: '3m', replacement: '3m' },
  { pattern: /\b(?:one[\s-]+minute|1[\s-]+(?:minute|min))\b/gi, canonical: '1m', replacement: '1m' },
  { pattern: /\bdaily(?=\s+(?:chart|timeframe|tf|view|bars?|candles?)\b)/gi, canonical: '1d', replacement: '1d' },
  { pattern: /\bweekly(?=\s+(?:chart|timeframe|tf|view|bars?|candles?)\b)/gi, canonical: '1w', replacement: '1w' },
];

const INFORMAL_TERM_MAPPINGS: Array<{
  pattern: RegExp;
  informal: string;
  canonical: string;
  replacement: string;
}> = [
  { pattern: /\b(?:b\s+bands|bbands|b-bands|bolly(?:\s+bands?)?|bollinger\s+band)\b/gi, informal: 'b bands', canonical: 'bollinger bands', replacement: 'Bollinger Bands' },
  { pattern: /\bv\s*wop\b|\bv\s+wap\b/gi, informal: 'vwop', canonical: 'vwap', replacement: 'VWAP' },
  { pattern: /\ba\s*vwap\b|\banchored\s+v\s*wap\b/gi, informal: 'avwap', canonical: 'anchored vwap', replacement: 'Anchored VWAP' },
  { pattern: /\br\s+s\s+i\b/gi, informal: 'r s i', canonical: 'rsi', replacement: 'RSI' },
  { pattern: /\be\s+m\s+a\b/gi, informal: 'e m a', canonical: 'ema', replacement: 'EMA' },
  { pattern: /\bs\s+m\s+a\b/gi, informal: 's m a', canonical: 'sma', replacement: 'SMA' },
  { pattern: /\bw\s+m\s+a\b/gi, informal: 'w m a', canonical: 'wma', replacement: 'WMA' },
  { pattern: /\bh\s+m\s+a\b/gi, informal: 'h m a', canonical: 'hma', replacement: 'HMA' },
  { pattern: /\ba\s+t\s+r\b/gi, informal: 'a t r', canonical: 'atr', replacement: 'ATR' },
  { pattern: /\bmac\s+d\b|\bmack\s*d\b|\bm\s+a\s+c\s+d\b/gi, informal: 'mac d', canonical: 'macd', replacement: 'MACD' },
  { pattern: /\bmoving\s+av(?:g|e)\.?\b/gi, informal: 'moving avg', canonical: 'moving average', replacement: 'moving average' },
  { pattern: /\bstock\s+astic\b|\bstoch\b/gi, informal: 'stock astic', canonical: 'stochastic', replacement: 'Stochastic' },
  { pattern: /\beach\s+i\s+moku\b|\bitch\s+i\s*moku\b/gi, informal: 'each i moku', canonical: 'ichimoku', replacement: 'Ichimoku' },
  { pattern: /\bsuper\s+trend\b/gi, informal: 'super trend', canonical: 'supertrend', replacement: 'SuperTrend' },
  { pattern: /\bkelter(?:\s+channels?)?\b/gi, informal: 'kelter', canonical: 'keltner', replacement: 'Keltner' },
  { pattern: /\bdon\s+chian\b/gi, informal: 'don chian', canonical: 'donchian', replacement: 'Donchian' },
  { pattern: /\bb\s+o\s+s\b|\bbreak\s+of\s+structure\b/gi, informal: 'break of structure', canonical: 'bos', replacement: 'BOS' },
  { pattern: /\ba\s+d\s+x\b/gi, informal: 'a d x', canonical: 'adx', replacement: 'ADX' },
  { pattern: /\bc\s+c\s+i\b/gi, informal: 'c c i', canonical: 'cci', replacement: 'CCI' },
  { pattern: /\bm\s+f\s+i\b/gi, informal: 'm f i', canonical: 'mfi', replacement: 'MFI' },
  { pattern: /\bo\s+b\s+v\b/gi, informal: 'o b v', canonical: 'obv', replacement: 'OBV' },
  { pattern: /\bbar\s+delta\b/gi, informal: 'bar delta', canonical: 'bardelta', replacement: 'BarDelta' },
  { pattern: /\bfibs?\b/gi, informal: 'fibs', canonical: 'fibonacci retracement', replacement: 'Fibonacci retracement' },
  { pattern: /\btrend\s+lines?\b/gi, informal: 'trend line', canonical: 'trendline', replacement: 'trendline' },
  { pattern: /\bcandle\s+sticks?\b/gi, informal: 'candle stick', canonical: 'candlestick', replacement: 'candlestick' },
  { pattern: /\bs\s*\/\s*r\b|\bs\s*&\s*r\b/gi, informal: 's/r', canonical: 'support and resistance', replacement: 'support and resistance' },
  { pattern: /\bchock\b|\bchalk\b|\bchange\s+of\s+char(?:acter)?\b/gi, informal: 'chock', canonical: 'choch', replacement: 'CHoCH' },
  { pattern: /\bfair\s+value\s+gaps?\b/gi, informal: 'fair value gap', canonical: 'fvg', replacement: 'FVG' },
  { pattern: /\border\s+blocks?\b/gi, informal: 'order block', canonical: 'order block', replacement: 'order block' },
  { pattern: /\bpoint\s+of\s+control\b/gi, informal: 'point of control', canonical: 'poc', replacement: 'POC' },
  { pattern: /\bvalue\s+area\s+high\b/gi, informal: 'value area high', canonical: 'vah', replacement: 'VAH' },
  { pattern: /\bvalue\s+area\s+low\b/gi, informal: 'value area low', canonical: 'val', replacement: 'VAL' },
  { pattern: /\bhigh\s+time\s*frame\b/gi, informal: 'high time frame', canonical: 'htf', replacement: 'HTF' },
  { pattern: /\blow\s+time\s*frame\b/gi, informal: 'low time frame', canonical: 'ltf', replacement: 'LTF' },
  { pattern: /\bmulti\s+time\s*frame\b/gi, informal: 'multi time frame', canonical: 'mtf', replacement: 'multi-timeframe' },
  { pattern: /\bcumulative\s+(?:volume\s+)?delta\b/gi, informal: 'cumulative delta', canonical: 'cvd', replacement: 'CVD' },
  { pattern: /\bequal\s+highs?\b/gi, informal: 'equal highs', canonical: 'eqh', replacement: 'EQH' },
  { pattern: /\bequal\s+lows?\b/gi, informal: 'equal lows', canonical: 'eql', replacement: 'EQL' },
  { pattern: /\bpine\s+script\b|\bcustom\s+script\b/gi, informal: 'pine script', canonical: 'mevo script', replacement: 'MEVO Script' },
  { pattern: /\bwalk\s+forward\b/gi, informal: 'walk forward', canonical: 'walk-forward', replacement: 'walk-forward' },
  { pattern: /\blogarithmic\s+scale\b/gi, informal: 'logarithmic scale', canonical: 'log scale', replacement: 'log scale' },
  { pattern: /\bb\s+t\s+c\s+u\s+s\s+d\s+t\b|\bbtc\s+u\s+s\s+d\s+t\b/gi, informal: 'btc u s d t', canonical: 'btcusdt', replacement: 'BTCUSDT' },
  { pattern: /\be\s+t\s+h\s+u\s+s\s+d\s+t\b|\beth\s+u\s+s\s+d\s+t\b/gi, informal: 'eth u s d t', canonical: 'ethusdt', replacement: 'ETHUSDT' },
  { pattern: /\bs\s+o\s+l\s+u\s+s\s+d\s+t\b|\bsol\s+u\s+s\s+d\s+t\b/gi, informal: 'sol u s d t', canonical: 'solusdt', replacement: 'SOLUSDT' },
];

const SELF_CORRECTION_SPLIT_RE =
  /^(.*?)(?:[.,;:—-]?\s*)\b(no\s+wait|wait(?:\s+no)?|actually|scratch\s+that|never\s+mind(?:\s+that)?|i\s+mean|or\s+rather|instead\s+of\s+that)\b[\s,:;-]*(.+)$/i;

const PRONOUN_OR_ORDINAL_RE =
  /\b(it|its|that|this|those|them|the\s+first|the\s+second|the\s+third|the\s+former|the\s+latter|the\s+last\s+one|the\s+other\s+one|other\s+line|same\s+one|same\s+settings|same\s+thing|change\s+it\s+back|undo\s+that)\b/i;

const EXPLAIN_CLAUSE_RE =
  /\b(explain|why|how|what\s+is|what's|compare|difference|interpret|audit|analyze|analyse|check|review|tell\s+me)\b/i;

const ACTION_CLAUSE_RE =
  /\b(add|put|plot|enable|turn\s+on|show|draw|mark|remove|delete|hide|change|switch|set|modify|update|toggle|apply|clear|attach|write|create|build|generate)\b/i;

const ADVERBIAL_ACTUALLY_BEFORE_RE = /\b(?:is|are|was|were|be|been|being|do|does|did|can|could|will|would|should|may|might|has|have|had|that|this|which|it|they|really|not)\s*$/i;
const CORRECTION_FOLLOWS_ACTUALLY_RE = /^\s*(?:make|change|switch|use|add|remove|delete|put|show|hide|draw|plot|set|try|give|let'?s|do\s+it|no|wait|better|just|run|test|drop|skip|keep|leave|macd|rsi|ema|sma|vwap|bollinger|support|resistance|\d+)\b/i;

const NO_MUTATION_CONSTRAINT_RE =
  /\b(?:without\s+(?:changing|modifying|altering|touching|updating|editing)\s+(?:my|the|any)?\s*(?:chart|indicators?|drawings?|layout|settings?)|don'?t\s+(?:change|modify|alter|touch|edit)\s+(?:my|the|anything|any)|do\s+not\s+(?:change|modify|alter|touch|edit)\s+(?:my|the|anything|any)|no\s+chart\s+changes|read[\s-]*only|before\s+(?:doing|changing|applying|making)\s+anything|explain\s+(?:that|it|this|what(?:'s|\s+is)\s+happening)\s+before\s+(?:doing|applying|changing|making))\b/i;

const APPROVAL_GATE_CLAUSE_RE =
  /\b(?:ask\s+me\s+(?:first|before)|confirm\s+with\s+me\s+before|wait\s+for\s+(?:my\s+)?(?:approval|confirmation)|let\s+me\s+approve\s+before|before\s+applying\s+any\s+changes?)\b/i;

const STT_REPEAT_DEDUPE_RE =
  /\b(the|a|an|my|to|on|in|for|of|and|with|is|add|put|show|remove|delete|change|make|use|set|check|compare|explain|rsi|ema|sma|macd|vwap)\s+\1\b/gi;

const SPOKEN_NUMBER_PATTERN = Object.keys(SPOKEN_NUMBER_WORDS)
  .sort((a, b) => b.length - a.length)
  .map((k) => k.replace(/\s+/g, '\\s+'))
  .join('|');

const SPOKEN_BEFORE_UNIT_RE = new RegExp(
  `\\b(${SPOKEN_NUMBER_PATTERN})[\\s-]+(?=period|length|bar|bars|candle|candles|ema|sma|wma|hma|kama|rsi|atr|bb|moving\\s+average)\\b`,
  'gi'
);
const SPOKEN_AFTER_INDICATOR_RE = new RegExp(
  `\\b(ema|sma|wma|hma|kama|rsi|atr|bb|period|length|moving\\s+average|to|make\\s+it|set\\s+(?:it\\s+)?to|change\\s+(?:it|that)\\s+to|use)\\s+(${SPOKEN_NUMBER_PATTERN})\\b`,
  'gi'
);

const DROP_NEGATION_RE = /^(?:drop|skip|cancel|remove|forget|not)\s+(?:the\s+)?(.+?)[.!?]*$/i;
const PROTECTED_TARGET_LEAVE_RE =
  /\b(?:(?:and|but)\s+)?(?:leave|keep|preserve|don'?t\s+(?:remove|delete|touch)|do\s+not\s+(?:remove|delete|touch))\s+(?:the\s+|my\s+)?([^,.;!?]+?)(?=\s*(?:,|;|and\b|but\b|[.!?]|$))/gi;
const TRAILING_NOT_EXCLUSION_RE =
  /^(.+?)(?:,\s*|\s+)(?:not(?:\s+the)?|instead\s+of(?:\s+the)?|rather\s+than(?:\s+the)?)\s+([a-z0-9_/\s-]+?)[.!?]*$/i;

function normalizeNegatedTargetLabel(raw: string): string {
  return raw
    .trim()
    .replace(/^(?:the|my|a|an)\s+/i, '')
    .replace(/[.!?,;:]+$/g, '')
    .trim();
}

function reconstructReplacedTarget(discarded: string, retained: string): string | null {
  const retClean = retained.replace(/[.!?]+$/g, '').trim();
  const retWords = retClean.split(/\s+/).filter(Boolean);
  if (retWords.length === 0 || retWords.length > 3) return null;
  if (ACTION_CLAUSE_RE.test(retClean) || /^(?:make|use|set|switch|change|keep|leave|drop|skip)\b/i.test(retClean)) {
    return null;
  }

  // Replace drawing side ("Draw a resistance line" + "support" -> "Draw a support line")
  if (/\b(?:support|resistance)\b/i.test(retClean) && /\b(?:support|resistance)\b/i.test(discarded)) {
    return discarded.replace(/\b(?:support|resistance)\b/i, retClean.match(/\b(?:support|resistance)\b/i)![0]);
  }
  // Replace timeframe ("Switch to daily chart" / "Use the daily chart" + "4h" / "weekly" -> keep verb)
  if (/^(?:1s|1m|3m|5m|15m|30m|1h|2h|4h|6h|12h|1d|1w|daily|weekly)$/i.test(retClean)) {
    const replaced = discarded.replace(/\b(?:1s|1m|3m|5m|15m|30m|1h|2h|4h|6h|12h|1d|1w|daily|weekly)\b/i, retClean);
    if (replaced !== discarded) return replaced;
  }
  // Replace indicator ("Add RSI" + "MACD" -> "Add MACD")
  const indRe = /\b(?:rsi|ema|sma|wma|hma|kama|macd|vwap|atr|cci|adx|obv|mfi|stochastic|supertrend|ichimoku|bollinger bands)\b/i;
  if (indRe.test(retClean) && indRe.test(discarded)) {
    return discarded.replace(indRe, retClean);
  }
  return null;
}

export function extractNegatedTargets(text: string): string[] {
  const targets: string[] = [];
  const push = (val: string) => {
    const clean = normalizeNegatedTargetLabel(val);
    if (clean && !targets.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      targets.push(clean);
    }
  };

  for (const m of text.matchAll(PROTECTED_TARGET_LEAVE_RE)) {
    if (m[1]) push(m[1]);
  }
  const notMatch = text.match(TRAILING_NOT_EXCLUSION_RE);
  if (notMatch?.[2]) {
    push(notMatch[2]);
  }
  const dropInlineMatch = text.match(
    /\b(?:actually|no\s+wait|wait|scratch\s+that|instead)\s*[,:\s-]*((?:drop|skip|cancel|remove|forget|omit|exclude)\s+(?:the\s+)?[a-z0-9_/\s-]+?)(?=\s*(?:[,.;!?]|$))/i
  );
  if (dropInlineMatch?.[1]) {
    const innerDrop = dropInlineMatch[1].match(DROP_NEGATION_RE);
    if (innerDrop?.[1]) push(innerDrop[1]);
  }
  return targets;
}

export function extractRelativeAdjustments(
  text: string
): Array<{ target: string; parameter: string; direction: 'increase' | 'decrease' }> {
  const out: Array<{ target: string; parameter: string; direction: 'increase' | 'decrease' }> = [];
  if (/\b(?:a\s+little\s+|slightly\s+|bit\s+|much\s+)?(?:slower|longer\s+period|higher\s+period)\b/i.test(text)) {
    out.push({ target: 'referenced_indicator', parameter: 'period', direction: 'increase' });
  } else if (/\b(?:a\s+little\s+|slightly\s+|bit\s+|much\s+)?(?:faster|quicker|shorter\s+period|lower\s+period)\b/i.test(text)) {
    out.push({ target: 'referenced_indicator', parameter: 'period', direction: 'decrease' });
  }
  return out;
}

export function detectSelfCorrectionInPrompt(text: string): DetectedSelfCorrection {
  const trimmed = text.trim();

  // Pattern 1: ", no, <replacement>" (e.g., "Use 20, no, make that 50.")
  const commaNoMatch = trimmed.match(/^(.*?)(?:,\s*|\s+—\s*|\s+-\s+)no,\s*(.+)$/i);
  if (commaNoMatch && commaNoMatch[1].trim().length >= 3 && commaNoMatch[2].trim().length >= 2) {
    return {
      detected: true,
      kind: 'instruction_revision',
      cuePhrase: 'no',
      discardedClause: commaNoMatch[1].trim(),
      retainedClause: commaNoMatch[2].trim(),
    };
  }

  // Pattern 2: Standard explicit cue split ("wait", "no wait", "actually", "scratch that", "i mean", etc.)
  const m = trimmed.match(SELF_CORRECTION_SPLIT_RE);
  if (m && m[2] && m[3] && m[3].trim().length >= 2) {
    const before = m[1].trim();
    const cue = m[2].toLowerCase();
    const after = m[3].trim();
    const beforeLower = before.replace(/[,.\s—-]+$/g, '').trim().toLowerCase();

    // Do not treat bare leading "No, I meant..." as having a discarded prior clause
    const hasSubstantiveBefore =
      beforeLower.length >= 2 && !/^(?:no|yes|ok|okay|wait|sorry)$/i.test(beforeLower);

    if (hasSubstantiveBefore) {
      // Guard against inline adverbial "actually" (e.g. "is this pattern actually reliable?")
      if (cue === 'actually') {
        const beforeRaw = trimmed.slice(0, trimmed.toLowerCase().indexOf('actually'));
        const hasHardSeparator = /[.,;:—-]\s*$/.test(beforeRaw);
        const followsCopula = ADVERBIAL_ACTUALLY_BEFORE_RE.test(before);
        const startsCorrection = CORRECTION_FOLLOWS_ACTUALLY_RE.test(after);
        if (!hasHardSeparator && (followsCopula || !startsCorrection)) {
          // Check Pattern 3 below before giving up
        } else {
          // Special case: "Add RSI and MACD — actually drop MACD"
          const dropMatch = after.match(DROP_NEGATION_RE);
          if (dropMatch?.[1]) {
            const droppedTarget = normalizeNegatedTargetLabel(dropMatch[1]);
            const escaped = droppedTarget.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const cleanedBefore = before
              .replace(new RegExp(`\\s*(?:,|\\band\\b)?\\s*${escaped}\\b`, 'gi'), ' ')
              .replace(/\s{2,}/g, ' ')
              .replace(/[,.\s—-]+$/g, '')
              .trim();
            return {
              detected: true,
              kind: 'instruction_revision',
              cuePhrase: cue,
              discardedClause: after,
              retainedClause: cleanedBefore || before,
            };
          }

          const reconstructed = reconstructReplacedTarget(before, after);
          return {
            detected: true,
            kind: 'instruction_revision',
            cuePhrase: cue,
            discardedClause: before,
            retainedClause: reconstructed || after,
          };
        }
      } else {
        const cueSpan = trimmed.slice(m[1].length);
        const looksLikeTranscriptCorrection =
          /\b(?:i\s+meant?|sorry|typo|speech|transcrib)\b/i.test(cueSpan) &&
          !/\b(?:make|change|switch|set|add|remove|delete|draw|plot|instead|different)\b/i.test(after) &&
          after.split(/\s+/).length <= 4;
        const reconstructed = reconstructReplacedTarget(before, after);
        return {
          detected: true,
          kind: looksLikeTranscriptCorrection ? 'transcript_correction' : 'instruction_revision',
          cuePhrase: cue,
          discardedClause: before,
          retainedClause: reconstructed || after,
        };
      }
    }
  }

  // Pattern 3: Explicit trailing negation ("I said the daily chart, not weekly.")
  const notMatch = trimmed.match(TRAILING_NOT_EXCLUSION_RE);
  if (notMatch && notMatch[1] && notMatch[2]) {
    const kept = notMatch[1].trim();
    const negated = notMatch[2].trim();
    if (kept.length >= 4 && negated.length >= 2 && !/\b(?:whether\s+or|is|are|was|were)\s*$/i.test(kept)) {
      return {
        detected: true,
        kind: 'instruction_revision',
        cuePhrase: 'not',
        discardedClause: negated,
        retainedClause: kept,
      };
    }
  }

  return {
    detected: false,
    retainedClause: trimmed,
  };
}

function classifySubtaskKind(clause: string, hasGlobalReadOnly: boolean): CompoundSubtaskKind {
  const ql = clause.toLowerCase();
  if (APPROVAL_GATE_CLAUSE_RE.test(ql)) return 'approval_gate';
  if (/\b(?:compare|comparison|versus|\bvs\.?\b|which\s+is\s+(?:better|more\s+useful))\b/i.test(ql)) {
    return 'compare';
  }
  if (/\b(?:draw|mark|plot|sketch|highlight|connect)\b/i.test(ql) && !hasGlobalReadOnly) {
    return 'draw';
  }
  if (
    /\b(?:add|put|enable|turn\s+on|show\s+both|show\s+(?:it|them|on\s+my\s+chart)|apply|remove|delete|hide|change|update|modify|set|switch)\b/i.test(ql) &&
    !hasGlobalReadOnly
  ) {
    return 'chart_mutation';
  }
  if (/\b(?:recommend|suggest|improvements?|better\s+alternative)\b/i.test(ql)) {
    return 'recommend';
  }
  if (/\b(?:explain|walk\s+me\s+through|describe|summarize|summarise|tell\s+me|what(?:'s|\s+is)\s+happening)\b/i.test(ql)) {
    return 'explain';
  }
  if (/\b(?:find|inspect|identify|list|locate|check\s+(?:my|the|active))\b/i.test(ql)) {
    return 'inspect';
  }
  return 'analyze';
}

export function decomposeCompoundRequest(rawOrNormalized: string): CompoundSubtask[] {
  const text = rawOrNormalized.trim();
  if (!text) return [];
  const hasGlobalReadOnly = NO_MUTATION_CONSTRAINT_RE.test(text);
  const rawClauses = text
    .split(
      /\s*(?:,\s*(?=(?:then\b|and\s+(?:then|also)\b|explain\b|mark\b|draw\b|plot\b|compare\b|show\b|add\b|put\b|remove\b|identify\b|recommend\b|ask\s+me\b|without\b))|\band\s+also\b|\band\s+then\b|\bthen\b|;|\band\b(?=\s+(?:explain|draw|mark|add|put|remove|hide|show|plot|calculate|check|audit|compare|tell|identify|recommend|find|ask\s+me|review)))\s*/i
    )
    .map((s) => s.replace(/^[,.\s]+|[,.\s]+$/g, '').trim())
    .filter((s) => s.length >= 4);

  if (rawClauses.length < 2) return [];

  const subtasks: CompoundSubtask[] = [];
  for (let i = 0; i < rawClauses.length; i++) {
    const clause = rawClauses[i];
    const kind = classifySubtaskKind(clause, hasGlobalReadOnly);
    const requiresMutation = kind === 'draw' || kind === 'chart_mutation';
    const hasApprovalLater =
      i < rawClauses.length - 1 &&
      rawClauses.slice(i + 1).some((c) => APPROVAL_GATE_CLAUSE_RE.test(c));
    const hasPriorExplain = subtasks.some((s) => s.kind === 'explain' || s.kind === 'inspect' || s.kind === 'analyze');
    subtasks.push({
      order: i + 1,
      clause,
      kind,
      dependsOn: i > 0 ? [i] : [],
      requiresMutation,
      requiresApproval:
        requiresMutation &&
        (hasApprovalLater ||
          APPROVAL_GATE_CLAUSE_RE.test(text) ||
          /\bfirst\b.*\bthen\b/i.test(text) ||
          hasPriorExplain),
      readOnlyConstraint: hasGlobalReadOnly || !requiresMutation,
    });
  }
  return subtasks;
}

export function detectMultiAssetHints(text: string): MarketType[] {
  const ql = text.toLowerCase();
  const hints = new Set<MarketType>();
  if (/\b(eur\/?usd|gbp\/?usd|usd\/?jpy|aud\/?usd|usd\/?cad|usd\/?chf|nzd\/?usd|usd\/?zar|eur\/?zar|gbp\/?zar|forex|fx|pip|tick volume|frankfurter)\b/i.test(ql)) {
    hints.add('forex');
  }
  if (/\b(nyse|nasdaq|jse|lse|euronext|tsx|hkex|stock|stocks|equit(?:y|ies)|aapl|msft|nvda|tsla|npn|sbk|split|dividend)\b/i.test(ql)) {
    hints.add('equity');
  }
  if (/\b(etf|spy|qqq|iwm|vti|voo|gld|slv)\b/i.test(ql)) {
    hints.add('etf');
  }
  if (/\b(index|indices|spx|s&p\s*500|ndx|dji|ftse|dax|top40|vix)\b/i.test(ql)) {
    hints.add('index');
  }
  if (/\b(commodit(?:y|ies)|gold|silver|oil|wti|brent|xau|xag|copper|natural\s+gas)\b/i.test(ql)) {
    hints.add('commodity');
  }
  if (/\b(coin-m|coinm|inverse\s+futures|contract\s+volume)\b/i.test(ql)) {
    hints.add('coinm');
  }
  if (/\b(usd-m|usdm|perpetual|perp|funding\s+rate)\b/i.test(ql)) {
    hints.add('usdm');
  }
  if (/\b(btc|eth|sol|bnb|xrp|usdt|crypto|binance|spot)\b/i.test(ql)) {
    hints.add('spot');
  }
  return [...hints];
}

export function normalizeConversationalPrompt(
  rawPrompt: string,
  options?: { isVoiceTranscript?: boolean }
): VoiceAndNlpNormalization {
  const original = rawPrompt.trim();
  const isVoiceTranscript = Boolean(options?.isVoiceTranscript);
  const strippedFillers: string[] = [];
  const expandedInformalTerms: Array<{ informal: string; canonical: string }> = [];
  const spokenTimeframes: string[] = [];

  let working = original.replace(/\s+/g, ' ').trim();

  // 1. Strip spoken fillers FIRST so false starts like "add uh add" collapse cleanly to "add add"
  working = working.replace(SPOKEN_FILLERS_RE, (m) => {
    strippedFillers.push(m.toLowerCase());
    return ' ';
  });
  working = working.replace(/\s{2,}/g, ' ').replace(/^[,\s]+|[,\s]+$/g, '').trim();

  // 2. Deduplicate adjacent repeated words / false-start stutters without touching numbers
  let prev = '';
  while (working !== prev) {
    prev = working;
    working = working
      .replace(STT_REPEAT_DEDUPE_RE, '$1')
      .replace(/\b([a-z]+\s+(?:the|a|an|my))\s+\1\b/gi, '$1');
  }

  if (!working) {
    working = original;
  }

  // 3. Canonicalize informal / voice-transcribed financial expressions BEFORE spoken-number replacement
  for (const map of INFORMAL_TERM_MAPPINGS) {
    if (map.pattern.test(working)) {
      map.pattern.lastIndex = 0;
      expandedInformalTerms.push({ informal: map.informal, canonical: map.canonical });
      working = working.replace(map.pattern, map.replacement);
    }
  }

  // 4. Normalize spoken timeframes ("four-hour chart" -> "4h chart", "daily chart" -> "1d chart")
  for (const tfMap of SPOKEN_TIMEFRAME_MAPPINGS) {
    if (tfMap.pattern.test(working)) {
      tfMap.pattern.lastIndex = 0;
      if (!spokenTimeframes.includes(tfMap.canonical)) {
        spokenTimeframes.push(tfMap.canonical);
      }
      working = working.replace(tfMap.pattern, tfMap.replacement);
    }
  }
  // Standalone spoken daily/weekly in timeframe-contrast contexts ("not weekly", "the daily", "to weekly")
  working = working.replace(
    /\b((?:the|on|to|not|from|vs|versus|with)\s+)(daily|weekly)\b/gi,
    (_full, prefix: string, word: string) => {
      const canonical = word.toLowerCase() === 'daily' ? '1d' : '1w';
      if (!spokenTimeframes.includes(canonical)) {
        spokenTimeframes.push(canonical);
      }
      return `${prefix}${canonical}`;
    }
  );

  // 5. Replace spoken number words when preceded by indicator/period/verb cues or followed by unit cues
  working = working.replace(SPOKEN_BEFORE_UNIT_RE, (full) => {
    const key = full.trim().toLowerCase().replace(/-/g, ' ').replace(/\s+/g, ' ');
    const mapped = SPOKEN_NUMBER_WORDS[key] ?? SPOKEN_NUMBER_WORDS[full.trim().toLowerCase()];
    return mapped ? `${mapped} ` : full;
  });
  working = working.replace(SPOKEN_AFTER_INDICATOR_RE, (_full, prefix: string, numWord: string) => {
    const key = numWord.trim().toLowerCase().replace(/-/g, ' ').replace(/\s+/g, ' ');
    const n = SPOKEN_NUMBER_WORDS[key] ?? SPOKEN_NUMBER_WORDS[numWord.trim().toLowerCase()];
    return n ? `${prefix} ${n}` : _full;
  });

  const negatedTargets = extractNegatedTargets(working);
  const relativeAdjustments = extractRelativeAdjustments(working);
  const selfCorrection = detectSelfCorrectionInPrompt(working);

  // Strip protected "leave X / keep X" trailing clause from active compound decomposition
  const clauseSource = (selfCorrection.detected ? selfCorrection.retainedClause : working)
    .replace(/\s*(?:,\s*)?\b(?:and|but)\s+(?:leave|keep|preserve)\s+(?:the\s+|my\s+)?[^,.;!?]+[.!?]*$/i, '')
    .trim();

  const compoundSubtasks = decomposeCompoundRequest(clauseSource || working);
  const subClauses =
    compoundSubtasks.length >= 2
      ? compoundSubtasks.map((st) => st.clause)
      : (clauseSource || working)
          .split(/\s*(?:\band\s+also\b|\band\s+then\b|\bthen\b|;|\band\b(?=\s+(?:explain|draw|add|put|remove|hide|show|plot|calculate|check|audit|compare|tell)))\s*/i)
          .map((s) => s.trim())
          .filter((s) => s.length > 0);

  const retainedValidSubtasks =
    selfCorrection.detected && selfCorrection.retainedClause
      ? [selfCorrection.retainedClause]
      : subClauses.length >= 2
        ? subClauses
        : undefined;

  const hasExplicitNoMutationConstraint = NO_MUTATION_CONSTRAINT_RE.test(working);
  const hasExplain = EXPLAIN_CLAUSE_RE.test(working);
  const hasAction = ACTION_CLAUSE_RE.test(working);
  const isCompoundExplainAndAction =
    !hasExplicitNoMutationConstraint && hasExplain && hasAction && subClauses.length >= 2;

  const ambiguityReasons: string[] = [];
  if (PRONOUN_OR_ORDINAL_RE.test(working)) {
    ambiguityReasons.push('Contains pronoun or ordinal reference that depends on active chart or conversation memory.');
  }
  if (/^\s*(?:draw|plot|sketch)\s+(?:a\s+)?(?:trendline|line|ray)\s*$/i.test(working)) {
    ambiguityReasons.push('Trendline direction (swing highs vs swing lows) is unspecified.');
  }
  if (/^\s*(?:write|create|build|make)\s+(?:me\s+)?(?:an?\s+)?(?:custom\s+)?indicator\s*$/i.test(working)) {
    ambiguityReasons.push('Custom indicator logic/signals/inputs are not yet specified.');
  }

  return {
    originalPrompt: original,
    normalizedPrompt: working,
    isVoiceTranscript,
    strippedFillers: Array.from(new Set(strippedFillers)),
    expandedInformalTerms,
    ...(spokenTimeframes.length > 0 ? { spokenTimeframes } : {}),
    ...(negatedTargets.length > 0 ? { negatedTargets } : {}),
    ...(relativeAdjustments.length > 0 ? { relativeAdjustments } : {}),
    ...(retainedValidSubtasks && retainedValidSubtasks.length > 0 ? { retainedValidSubtasks } : {}),
    selfCorrection,
    hasPronounOrOrdinalReference: PRONOUN_OR_ORDINAL_RE.test(working),
    isCompoundExplainAndAction,
    compoundSubClauses: subClauses,
    ...(compoundSubtasks.length >= 2 ? { compoundSubtasks } : {}),
    ...(hasExplicitNoMutationConstraint ? { hasExplicitNoMutationConstraint: true } : {}),
    detectedAssetHints: detectMultiAssetHints(working),
    ambiguityReasons,
  };
}
